/**
 * Predict whether the viewer can start from the current position without
 * exhausting the continuous media already available for the required tracks.
 *
 * This module contains the playback decision's only model. Its inputs are
 * measurements and physical limits: mapped whole-piece arrivals, encoded
 * media and encoder rate, segment sizes and client-link rate, existing
 * continuous media, and measured supply interruptions. Exact scheduling is
 * limited to the configured near window; the remaining duration is priced by
 * aggregate work per source and track. Each service integral extends its latest
 * measured rate until the next observation. The forecast is conditional on
 * these measured services continuing. Browser storage
 * capacity is not an admission condition. There are no fitted weights or
 * rate multipliers, and no search over candidate start times.
 *
 * Whether media is continuous is decided in exact time ({@link ./media-time.js}):
 * the ticks the served pieces declare, the binary fractions the page reports,
 * and the rule by which every browser this player runs on joins buffered
 * ranges. Seconds are used for rates, schedules and the answer.
 */

import {
  add,
  compare,
  contains,
  contiguousEnd,
  earliest,
  fromSeconds,
  latest,
  mediaTime,
  nearest,
  REPORTED_TIME_ERROR,
  rescale,
  addRange as addMediaRange,
  commonTimescale,
  subtract,
  toSeconds,
  ZERO
} from "./media-time.js";
import { browserProcessingOf } from "./browser-processing.js";
import { scheduleLink } from "./link-schedule.js";
import { demandJobsOf, inReleaseOrder, jobCountsOf, LINK_ID, loaderFragmentOf, sizeOf } from "./request-demand.js";

// Match the media element's allowance around a seek target. A fragment's
// timestamps can extend slightly beyond its nominal playlist boundary.
export const PLAYER_SEEK_TOLERANCE_SECONDS = 0.25;

/**
 * Choose a point for a supported completion-time distribution under absolute
 * relative error. For positive completions, minimizing E[|x - T| / T] is a
 * weighted-median problem with mass p/T. A distribution mixing immediate and
 * positive completion has no point under this loss definition.
 *
 * This summarizes an already-supported probability distribution; it does not
 * fit one from completed whole waits or supply missing service observations.
 *
 * @param {Array<{ completionSeconds: number, probability: number }>} support
 * @returns {{ pointSeconds: number | null, immediateProbability: number, supportCount: number } | null}
 */
export function completionPointUnderRelativeLoss(support) {
  if (!Array.isArray(support) || support.length === 0 || support.some(sample =>
    !Number.isFinite(sample?.completionSeconds) || sample.completionSeconds < 0 ||
    !Number.isFinite(sample?.probability) || sample.probability < 0)) return null;
  const positiveMass = support.filter(sample => sample.probability > 0);
  const totalProbability = positiveMass.reduce((sum, sample) => sum + sample.probability, 0);
  if (!(totalProbability > 0) || !Number.isFinite(totalProbability)) return null;
  const immediateProbability = positiveMass.filter(sample => sample.completionSeconds === 0)
    .reduce((sum, sample) => sum + sample.probability, 0) / totalProbability;
  const positive = positiveMass.filter(sample => sample.completionSeconds > 0);
  if (positive.length === 0) return { pointSeconds: 0, immediateProbability: 1, supportCount: positiveMass.length };
  if (immediateProbability > 0) {
    return { pointSeconds: null, immediateProbability, supportCount: positiveMass.length };
  }
  const weighted = positive.map(sample => ({ seconds: sample.completionSeconds,
    weight: sample.probability / sample.completionSeconds })).sort((left, right) => left.seconds - right.seconds);
  const totalWeight = weighted.reduce((sum, sample) => sum + sample.weight, 0);
  if (!(totalWeight > 0) || !Number.isFinite(totalWeight)) return null;
  let cumulativeWeight = 0;
  for (const sample of weighted) {
    cumulativeWeight += sample.weight;
    if (cumulativeWeight * 2 >= totalWeight) {
      return { pointSeconds: sample.seconds, immediateProbability: 0, supportCount: positiveMass.length };
    }
  }
  return null;
}

/**
 * @param {number} segmentEndSeconds
 * @param {number} positionSeconds
 * @returns {boolean}
 */
export function endsWithinPlayerSeekTolerance(segmentEndSeconds, positionSeconds) {
  return Number.isFinite(segmentEndSeconds) && Number.isFinite(positionSeconds) &&
    segmentEndSeconds <= positionSeconds &&
    positionSeconds - segmentEndSeconds <= PLAYER_SEEK_TOLERANCE_SECONDS;
}

/**
 * The mean rate predicted over a horizon by the integral of the measured rate.
 * Polling does not change the last measured service rate.
 *
 * @param {Array<{ at: number, value: number }>} readings
 * @param {number} now
 * @param {number} horizonSeconds
 * @returns {number | null}
 */
export function forecastRate(readings, now = Date.now(), horizonSeconds = 0, weighting = "last") {
  const curve = rateCurve(readings, now, weighting);
  if (!curve) {
    return null;
  }
  const horizon = Number.isFinite(horizonSeconds) ? Math.max(0, horizonSeconds) : 0;
  return horizon > 0 ? curve.workBy(horizon) / horizon : curve.rateAt(0);
}

/**
 * The summary the forecast reads, of a window of readings taken in any order:
 * ordered by when each was taken, readings taken in the same millisecond kept
 * apart. Null for no reading.
 *
 * @param {Array<{ at: number, speed?: number, value?: number, workSeconds?: number, workingSeconds?: number }>} readings
 * @returns {object | null}
 */
export function rateSummaryOf(readings) {
  const ordered = (Array.isArray(readings) ? readings : [])
    .map(reading => ({ at: reading?.at, value: reading?.value ?? reading?.speed,
      workSeconds: reading?.workSeconds, workingSeconds: reading?.workingSeconds }))
    .filter(reading => Number.isFinite(reading.at) && Number.isFinite(reading.value) && reading.value >= 0)
    .sort((left, right) => left.at - right.at);
  return ordered.length > 0 ? summarizeRate(ordered) : null;
}

/**
 * Every measurement of one session, summarised as it arrives: the same
 * summary {@link RateTrend} gives over its horizon, kept in O(1).
 *
 * The rest of the film is priced at this mean, and the near window at the
 * recent one. Compared on field download readings (24 runs of 10-22 minutes,
 * 0.4-13 MB/s, torrent-tv/meta#239,
 * `research/coarse-tail-forecast-2026-10-26.md`), the mean since the start
 * had the smallest worst-case error for the next 3-10 minutes (p90 34-44 %
 * against 39-57 % for the 120 s mean) at a slightly larger typical error, and
 * a slope through recent readings was the worst predictor at every horizon of
 * 3 minutes or more.
 */
export class SessionRate {
  #count = 0;
  #first = null;
  #last = null;
  #sum = 0;
  #inverseSum = 0;
  #zero = false;
  #weighted = 0;
  #capture = null;

  add(at, value, capture = null) {
    if (!Number.isFinite(at) || !Number.isFinite(value) || value < 0 || at <= (this.#last?.at ?? Number.NEGATIVE_INFINITY)) {
      return false;
    }
    if (this.#last) this.#weighted += this.#last.value * (at - this.#last.at);
    this.#first ??= { at, value };
    this.#last = { at, value };
    this.#capture = mergeCaptureSummary(this.#capture, capture);
    this.#count += 1;
    this.#sum += value;
    if (value > 0) this.#inverseSum += 1 / value;
    else this.#zero = true;
    return true;
  }

  snapshot() {
    if (!this.#last) return null;
    const spanMs = this.#last.at - this.#first.at;
    return {
      count: this.#count,
      lastAt: this.#last.at,
      lastValue: this.#last.value,
      meanValue: this.#sum / this.#count,
      harmonicValue: this.#zero ? 0 : this.#count / this.#inverseSum,
      timeWeightedValue: spanMs > 0 ? this.#weighted / spanMs : this.#last.value,
      spanSeconds: spanMs / 1000
    };
  }

  captureSnapshot() {
    return this.#capture ? { ...this.#capture } : null;
  }
}

/**
 * Measurements over the output's existing look-ahead horizon. The oldest
 * boundary sample is retained until another sample replaces it, so a repeated
 * report never changes the history or invents a new measurement.
 */
export class RateTrend {
  #readings = [];
  #horizonMs;

  constructor(horizonSeconds = Number.POSITIVE_INFINITY) {
    this.#horizonMs = Math.max(0, horizonSeconds) * 1000;
  }

  add(at, value, capture = null) {
    if (!Number.isFinite(at) || !Number.isFinite(value) || value < 0 ||
      at <= (this.#readings.at(-1)?.at ?? Number.NEGATIVE_INFINITY)) {
      return false;
    }
    this.#readings.push({ at, value, capture: capture ? { ...capture } : null });
    const cutoff = at - this.#horizonMs;
    while (this.#readings.length > 1 && this.#readings[1].at <= cutoff) {
      this.#readings.shift();
    }
    return true;
  }

  snapshot() {
    if (this.#readings.length === 0) {
      return null;
    }
    return summarizeRate(this.#readings);
  }

  captureSnapshot() {
    return this.#readings.map(reading => reading.capture ? { ...reading.capture } : null);
  }
}

function mergeCaptureSummary(previous, capture) {
  if (!capture || capture.validity !== "valid" || !Number.isFinite(capture.clockEpoch) ||
      !Number.isFinite(capture.startedAt) || !Number.isFinite(capture.completedAt) ||
      capture.completedAt < capture.startedAt) return { validity: "unknown", unknownReason: "missing-rate-capture" };
  if (!previous) return { ...capture };
  if (previous.validity !== "valid" || previous.clockEpoch !== capture.clockEpoch) {
    return { validity: "invalid", unknownReason: "rate-capture-epoch-mismatch" };
  }
  return { ...previous, startedAt: Math.min(previous.startedAt, capture.startedAt),
    completedAt: Math.max(previous.completedAt, capture.completedAt), revision: capture.revision };
}

/**
 * @param {object} input
 * @param {number} input.positionSeconds
 * @param {number} input.durationSeconds
 * @param {number} input.bufferedAheadSeconds
 * @param {number} input.bufferLimitSeconds
 * @param {number} input.reserveSeconds - Measured source-stall coverage, in media seconds.
 * @param {number} input.lookaheadSeconds
 * @param {number} input.now
 * @param {boolean} [input.requiredAudio]
 * @param {Array<{ id: string, serviceKey?: string, complete: boolean, fileOffset?: number,
 *   fileLength?: number, bytesPerMediaSecond?: number, pieceLength?: number, downloadRateReadings?: object,
 *   tailRateReadings?: object,
 *   downloadForecast?: { ranges: Array<{ start: number, end: number, availableAt: number | null }> } }>} input.sources
 * @param {Array<{ id: string, sourceIds: string[], processedSeconds: number, durationSeconds?: number,
 *   segmentCount?: number,
 *   bitsPerMediaSecond: number, readings: Array<{ at: number, value: number }>,
 *   clockOffsetSeconds?: number, clientRanges?: Array<{ start: number, end: number }>,
 *   appendService?: object, fragmentService?: object, browserAppends?: object | null,
 *   segments: Array<{ index: number, startSeconds: number, endSeconds: number,
 *     sourceInputs?: Array<{ sourceId: string, ranges: Array<{ start: number, end: number }> }>,
 *     mediaRanges?: { timescale: bigint | null, ranges: Array<{ start: bigint, end: bigint, frame: bigint }> } }>,
 *   tailSegments?: Array<{ index: number, startSeconds: number, endSeconds: number,
 *     sourceInputs?: Array<{ sourceId: string, ranges: Array<{ start: number, end: number }> }> }>,
 *   readySegmentIndices: number[], segmentSizesBytes: Map<number, number> | object }>} input.tracks
 *   `mediaRanges` are a read piece's ranges on its served timeline, in ticks;
 *   `clockOffsetSeconds` is the `timestampOffset` the page's player applied to
 *   that track; `clientRanges` are what the page reports holding, in seconds;
 *   `fragmentService` is the page's fragment samples of that track and
 *   `browserAppends` its whole append report, from which the browser's
 *   processing is measured ({@link ./browser-processing.js}): one rate for the
 *   page, over the fragments of every track together, and one queue for it.
 * @param {Array<{ at: number, value: number }>} input.linkReadings - Bits/s.
 * @returns {object}
 */
export function predictPlaybackReadiness(input = {}) {
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  // WHAT IS BEHIND THE VIEWER IS NOT PLANNED AGAIN. The forecast runs on every
  // progress poll of a waiting viewer, and it converted every piece of the film
  // to exact time before dropping those already played: 5.1 s of the proxy's
  // main thread at once after a seek back on Home Assistant, every second of
  // which FFmpeg's input and the page's pieces waited (torrent-tv/meta#178).
  // Kept are the pieces still to play, the first piece (where the track
  // starts), the read piece nearest before them (what an unread piece is placed
  // by) and read pieces inside what the page reports holding (their frames).
  //
  // THE NEAR WINDOW AND THE SUFFIX. The look-ahead is scheduled with exact
  // segment times and source ranges when known. Missing range metadata is priced
  // from aggregate file density and measured download service without claiming
  // an address or byte. Beyond the look-ahead, {@link scheduleTail} checks
  // mapped source-piece deadlines and estimates unmapped source, encoder and
  // delivery work from aggregate service.
  const lookahead = finiteNonNegative(input.lookaheadSeconds);
  const horizonEnd = lookahead > 0 ? finiteNonNegative(input.positionSeconds) + lookahead : Number.POSITIVE_INFINITY;
  const tracks = (Array.isArray(input.tracks) ? input.tracks : []).map((track) => {
    if (!Array.isArray(track.segments)) return track;
    const tailProfileProvided = Array.isArray(track.tailSegments);
    return { ...track, segmentCount: track.segmentCount ?? track.segments.length,
      tailProfileProvided,
      // Keep exact future source maps separately from the bounded near-window
      // schedule. Tail source work can then be checked at the segment
      // deadlines without treating the whole suffix as one final deadline.
      tailSegments: (Array.isArray(track.tailSegments) ? track.tailSegments : track.segments)
        .filter(segment => isPiece(segment) && segment.startSeconds >= horizonEnd),
      segments: piecesThatMatter(track, finiteNonNegative(input.positionSeconds), horizonEnd) };
  });
  const duration = finiteNonNegative(input.durationSeconds);
  // Each track's served ticks are placed on the clock the page reports by the
  // offset its player applied (`timestampOffset`).
  const clocks = tracks.map((track) =>
    Number.isFinite(track.clockOffsetSeconds) ? fromSeconds(track.clockOffsetSeconds) : ZERO);
  const reported = tracks.map((track) => Array.isArray(track.clientRanges)
    ? track.clientRanges.filter((range) => Number.isFinite(range?.start) && Number.isFinite(range?.end) &&
      range.end > range.start).map((range) => ({ start: fromSeconds(range.start), end: fromSeconds(range.end) }))
    : null);
  // One timescale in which every time of this forecast is a whole number of
  // ticks, so that adding and comparing never seek a common denominator. A
  // track's pieces give it the same timescale while they are the same pieces.
  const unit = commonTimescale([
    fromSeconds(finiteNonNegative(input.positionSeconds)), fromSeconds(duration),
    fromSeconds(finiteNonNegative(input.bufferedAheadSeconds)), REPORTED_TIME_ERROR, ...clocks,
    ...reported.flatMap((ranges) => (ranges ?? []).flatMap(({ start, end }) => [start, end])),
    ...tracks.map((track) => mediaTime(0n, timescaleOfPieces(track)))
  ]);
  const zero = mediaTime(0n, unit);
  const segmentsOf = tracks.map((track, trackIndex) => placedPieces(track, rescale(clocks[trackIndex], unit), unit));
  const origin = latest(zero, ...segmentsOf.map((segments) =>
    segments.find(({ index }) => index === 0)?.ranges?.[0]?.start ?? zero));
  const at = latest(origin, rescale(fromSeconds(finiteNonNegative(input.positionSeconds)), unit));
  const position = toSeconds(at);
  const remaining = Math.max(0, duration - position);
  const measuredRanges = reported.map((ranges, trackIndex) => ranges ?
    heldRanges(ranges, segmentsOf[trackIndex], unit, at) : null);
  const measured = measuredRanges.length > 0 && measuredRanges.every(Boolean);
  const heldEnd = measured ? earliest(...measuredRanges.map((ranges) => contiguousEnd(ranges, at))) : null;
  // The figure reported back is what the page said it holds; the widening by
  // the report's error only decides whether a piece is already there.
  const buffered = measured
    ? secondsAhead(subtract(heldEnd, rescale(REPORTED_TIME_ERROR, unit)), at)
    : finiteNonNegative(input.bufferedAheadSeconds);
  const reserve = Math.min(remaining, finiteNonNegative(input.reserveSeconds));
  const sources = new Map((Array.isArray(input.sources) ? input.sources : [])
    .filter((source) => typeof source?.id === "string")
    .map((source) => [source.id, source]));
  if (!(duration > 0) || tracks.length === 0) {
    return result(false, null, buffered, reserve, null, "incomplete-state", 0);
  }
  const requiredTracks = input.requiredAudio === true ? 2 : 1;
  if (tracks.length < requiredTracks) {
    return result(false, null, buffered, reserve, null, "separate-audio-not-observed", 0);
  }
  if (measured ? compare(heldEnd, rescale(fromSeconds(duration), unit)) >= 0 : remaining <= buffered) {
    return result(true, 0, buffered, reserve, 0, "client-buffer-covers-end", 0);
  }
  if (tracks.some((track) => !Array.isArray(track.segments) || track.segments.length === 0)) {
    return result(false, null, buffered, reserve, null, "timeline-unavailable", 0);
  }

  // The page's processing is one service for both tracks: its rate is measured
  // over the fragments of every output track together, from the page's whole
  // append report, so the time the picture's and the soundtrack's processing
  // overlapped counts once and a time they did not counts as it happened.
  const pageSamples = [];
  for (const track of tracks) {
    const samples = track.fragmentService?.media?.samples;
    if (Array.isArray(samples)) for (const sample of samples) pageSamples.push(sample);
  }
  const pageProcessing = browserProcessingOf({ media: { samples: pageSamples } },
    tracks.find((track) => track.browserAppends)?.browserAppends ?? null);

  const trackState = tracks.map((track, trackIndex) => ({
    track,
    clientRanges: measuredRanges[trackIndex] ??
      [{ start: at, end: add(at, measured ? nearest(fromSeconds(buffered), unit) :
        rescale(fromSeconds(buffered), unit)), frame: zero }],
    ready: new Set(Array.isArray(track.readySegmentIndices) ? track.readySegmentIndices : []),
    // Film made over active processing time, summed over the readings retained.
    // Point-only legacy readings retain their equal-work harmonic summary.
    // The last reading alone is one piece's content and machine — a
    // first piece of credits read 6.49x and started a cold AVI on 2.4 s of
    // buffer that the next piece, at 0.57x, did not hold (torrent-tv/meta#178).
    curve: rateCurve(track.readings, now, "piece"),
    bitsPerMediaSecond: averageBitsPerMediaSecond(track, track.segments,
      new Set(Array.isArray(track.readySegmentIndices) ? track.readySegmentIndices : [])),
    segments: segmentsOf[trackIndex]
      .filter((segment) => isPiece(segment) &&
        segment.endSeconds >= position - PLAYER_SEEK_TOLERANCE_SECONDS && segment.startSeconds < horizonEnd)
      .sort((left, right) => left.startSeconds - right.startSeconds || left.index - right.index),
    // The pieces after the near window, as the playlist cuts them, and the
    // offset the page's player placed them by.
    tail: [],
    tailStartSeconds: horizonEnd,
    durationSeconds: Number.isFinite(track.durationSeconds) ? track.durationSeconds : duration,
    segmentCount: Number.isSafeInteger(track.segmentCount) ? track.segmentCount
      : Math.max(0, ...track.segments.map(segment => segment.index + 1)),
    clockSeconds: Number.isFinite(track.clockOffsetSeconds) ? track.clockOffsetSeconds : 0,
    // The page's processing of this track's fragments: the page's joint rate
    // in seconds per byte, with the track's own used fragments, when the track
    // has a used fragment of its own and the page is measured; else why it is
    // unmeasured, and nothing is charged for it.
    browser: measuredProcessing(browserProcessingOf(track.fragmentService ?? null, track.browserAppends ?? null),
      pageProcessing)
  }));
  const missingFirstGeometry = trackState.slice(0, requiredTracks).some(({ segments }) => {
    const first = segments.find(segment => segment.endSeconds > position);
    return first && first.ranges.length === 0;
  });
  if (missingFirstGeometry) {
    return result(false, null, buffered, reserve, null, "first-required-media-ranges-unavailable", 0);
  }
  for (const state of trackState) {
    state.tailEndSeconds = Number.isFinite(horizonEnd) && horizonEnd < duration
      ? Math.min(duration, state.durationSeconds + state.clockSeconds) : null;
    const endIndex = state.segments.reduce((last, segment) => segment.startSeconds < horizonEnd
      ? Math.max(last, segment.index) : last, -1);
    state.tailSegmentCount = Math.max(0, state.segmentCount - endIndex - 1);
    const readyTail = [...state.ready].reduce((count, index) => count + Number(index > endIndex), 0);
    state.tailWorkFraction = state.tailSegmentCount > 0
      ? Math.max(0, 1 - Math.min(state.tailSegmentCount, readyTail) / state.tailSegmentCount)
      : 0;
  }
  // A file can declare a duration longer than its last packet. The HLS VOD
  // playlist still has a final numbered piece, but its made fragment ends at
  // the output's actual last frame. Waiting for the declaration then asks the
  // source for media after EOF. The final piece and the browser's contiguous
  // held range together are positive evidence of the terminal output: require
  // both on every track the viewer must play.
  const finishedOutputHeld = measured && trackState.slice(0, requiredTracks).every((state, index) => {
    const count = Number(state.track.segmentCount);
    if (!Number.isSafeInteger(count) || count <= 0 || !state.ready.has(count - 1)) return false;
    const last = state.segments.find(segment => segment.index === count - 1);
    if (!Array.isArray(last?.ranges) || last.ranges.length === 0) return false;
    const heldEnd = contiguousEnd(measuredRanges[index], at);
    if (!heldEnd) return false;
    const outputEnd = latest(...last.ranges.map(range => range.end));
    return compare(heldEnd, outputEnd) >= 0;
  });
  if (finishedOutputHeld) {
    return result(true, 0, buffered, reserve, 0, "client-buffer-covers-end", 0);
  }
  if (trackState.some(({ segments }) => segments.length === 0)) {
    return result(false, null, buffered, reserve, null, "timeline-unavailable", 0);
  }
  const sourceState = new Map();
  // A torrent has one download service, even when required media lives in separate files.
  const sourceServices = new Map();
  for (const [id, source] of sources) {
    const serviceKey = typeof source.serviceKey === "string" ? source.serviceKey : id;
    let service = sourceServices.get(serviceKey);
    if (!service) {
      // Bytes over time across the readings the trend keeps: the last 5 s of a
      // swarm moved between 0.97 and 5.8 MB/s and was carried to the end of the
      // film each time (torrent-tv/meta#178).
      service = { rate: rateCurve(source.downloadRateReadings, now, "time"),
        // The rest of the film at the mean since the session began (`SessionRate`).
        tailRate: rateCurve(source.tailRateReadings ?? source.downloadRateReadings, now, "time"), finish: 0 };
      sourceServices.set(serviceKey, service);
    }
    sourceState.set(id, { source, service });
  }
  const sourceUseCounts = new Map();
  for (const { track } of trackState) {
    for (const sourceId of new Set([...(track.sourceIds ?? []),
      ...(track.segments ?? []).flatMap(segment => (segment.sourceInputs ?? []).map(item => item.sourceId))])) {
      sourceUseCounts.set(sourceId, (sourceUseCounts.get(sourceId) ?? 0) + 1);
    }
  }
  const link = rateCurve(input.linkReadings, now);
  let unknownReason = null;
  let unavailableSource = null;
  if (!link) {
    return result(false, null, buffered, reserve, null, "link-rate-unavailable", 0);
  }

  let preparedSegments = trackState.reduce((sum, { ready }) => sum + ready.size, 0);
  const jobs = [];

  // WHICH FRAGMENT EACH STREAM LOADS is the page's fact (torrent-tv/meta#259, design section 5): the loader of the
  // page's player owns it whenever the page names one, and the forecast's own test of what the page holds
  // ({@link pieceHeld}), a second reading of it on another clock, names it only for a stream the page names none
  // for. The held test's reading is always made, to be said beside the loader's.
  const outputs = Array.isArray(input.requestDemand?.outputs) ? input.requestDemand.outputs : [];
  const heldTestPieces = trackState.map(state => heldTestPieceOf(state, at, position));
  const heldTestShortBy = trackState.map((state, trackIndex) => shortByOf(heldTestPieces[trackIndex], reported[trackIndex]));
  const loaders = loaderFragmentOf({
    report: input.requestDemand?.report,
    generation: input.requestDemand?.capture?.generation ?? null,
    tracks: trackState.map((state, trackIndex) => ({ outputIndex: trackIndex, sessionId: outputs[trackIndex]?.sessionId,
      audioTrackIndex: outputs[trackIndex]?.audioTrackIndex ?? null, segmentFormat: outputs[trackIndex]?.segmentFormat,
      heldTestIndex: heldTestPieces[trackIndex]?.index ?? null }))
  });
  // The loader asks in order and holds one request: a fragment of its stream below the one it names is on the
  // page. It is no job, and its served ranges join what the page holds, as a held piece's do, so no hole stands
  // where the page's range ends short of the piece's served end (0.104 s at segment 4 in the field). A piece
  // ending within the player's seek tolerance of the position is still priced, as hls.js asks for it. The page's
  // ranges must agree with the loader: a passed piece still ahead of the position joins only when a range the
  // page reported overlaps its served range, and the first one the page holds none of contradicts the loader,
  // which is said and not read as held. A fragment the forecast does not place (behind the near window, or not
  // in the playlist) is said too.
  const loaded = trackState.map((state, trackIndex) => {
    const loader = loaders[trackIndex];
    const named = loader.source === "page" ? loader.index : null;
    if (named === null) return { loader, named, passed: new Set() };
    const said = { segment: named, state: loader.state, sn: loader.sn };
    const placed = [...state.segments, ...(Array.isArray(state.track.tailSegments) ? state.track.tailSegments : [])];
    if (!placed.some(piece => piece.index === named)) {
      return { loader: { unavailable: { detail: "loader-fragment-unknown", ...said } }, named: null, passed: new Set() };
    }
    const pageRanges = reported[trackIndex] ?? state.clientRanges;
    const passed = [];
    for (const piece of state.segments) {
      if (piece.index >= named || endsWithinPlayerSeekTolerance(piece.endSeconds, position)) continue;
      const end = piece.ranges.length > 0 ? latest(...piece.ranges.map(range => range.end)) : null;
      if (end !== null && compare(end, at) > 0 && !piece.ranges.some(range => pageRanges.some(held =>
        compare(held.start, range.end) < 0 && compare(range.start, held.end) < 0))) {
        return { loader: { unavailable: { detail: "loader-ahead-of-page", ...said, segment: piece.index,
          pageSn: loader.sn, openIndex: loader.openIndex } }, named: null, passed: new Set() };
      }
      passed.push(piece);
    }
    state.clientRanges = state.clientRanges.map(range => ({ ...range }));
    for (const piece of passed) for (const range of piece.ranges) addMediaRange(state.clientRanges, range);
    return { loader, named, passed: new Set(passed.map(piece => piece.index)) };
  });
  const loaderNames = loaded.map(({ named }) => named);
  const passed = loaded.map(item => item.passed);

  for (let trackIndex = 0; trackIndex < trackState.length; trackIndex += 1) {
    const state = trackState[trackIndex];
    const { track, segments } = state;
    const processingCoverage = numericCoverage((Array.isArray(track.processingRanges) ? track.processingRanges : [])
      .filter(range => Number.isFinite(range?.start) && Number.isFinite(range?.end) && range.end > range.start));
    const measuredBitsPerMediaSecond = state.bitsPerMediaSecond;
    const trackSources = Array.isArray(track.sourceIds) ? track.sourceIds : [];
    for (const segment of segments) {
      // Media the page already holds is not transferred again; the fragment its loader names is, whatever the
      // held test says of it.
      if (passed[trackIndex].has(segment.index) ||
          pieceHeld(segment, state.clientRanges, at, position) && segment.index !== loaderNames[trackIndex]) {
        continue;
      }
      const exactBytes = sizeOf(track.segmentSizesBytes, segment.index);
      const segmentSeconds = segment.endSeconds - segment.startSeconds;
      // HLS fetches the complete file when any required part is absent.
      const sizeBits = exactBytes > 0
        ? exactBytes * 8
        : measuredBitsPerMediaSecond * segmentSeconds;
      if (!(sizeBits > 0)) {
        unknownReason ??= "segment-size-unavailable";
      }

      const produced = state.ready.has(segment.index);
      // Attribute unfinished work to the actual run interval. A global
      // position from another run must not erase a missing earlier segment.
      const workStart = segment.startSeconds;
      const remainingProcessing = uncoveredIntervals({ start: workStart, end: segment.endSeconds }, processingCoverage);
      const encodeWork = produced ? 0 : remainingProcessing.reduce((sum, part) => sum + part.end - part.start, 0);

      let sourceByteIntervals = NO_SOURCE_BYTES;
      const estimatedSourceBytes = new Map();
      if (!produced && encodeWork > 0) {
        // Each source the piece reads, in order and once: the track's own, then
        // those its inputs name. Gathered with loops and no copies, because
        // this runs for every piece still to play on every poll of a waiting
        // viewer, and the sets and filtered lists it built were a quarter of
        // the forecast's time on a two-hour film (torrent-tv/meta#178).
        const exactInputs = Array.isArray(segment.sourceInputs) ? segment.sourceInputs : null;
        const count = trackSources.length + (exactInputs?.length ?? 0);
        for (let place = 0; place < count; place += 1) {
          const sourceId = place < trackSources.length ? trackSources[place]
            : exactInputs[place - trackSources.length]?.sourceId;
          if (namedBefore(sourceId, place, trackSources, exactInputs)) continue;
          const source = sourceState.get(sourceId);
          if (!source) {
            unknownReason ??= "source-measurement-unavailable";
          } else if (source.source.complete !== true) {
            const ranges = exactInputs ? inputRangesOf(exactInputs, sourceId) : null;
            if (ranges === null && exactInputs === null) {
              const estimate = estimateUnmappedSourceBytes(source.source, segmentSeconds, input.durationSeconds);
              if (estimate !== null) {
                const bytes = estimate / Math.max(1, sourceUseCounts.get(sourceId) ?? 1);
                estimatedSourceBytes.set(sourceId, bytes);
              } else if (unknownReason === null) {
                unknownReason = "source-input-ranges-unavailable";
                unavailableSource = { sourceId, trackId: track.id, segmentIndex: segment.index, phase: "near" };
              }
            } else if (ranges === null) {
              unknownReason ??= "source-input-ranges-unavailable";
              unavailableSource ??= { sourceId, trackId: track.id, segmentIndex: segment.index, phase: "near" };
            } else {
              if (sourceByteIntervals === NO_SOURCE_BYTES) sourceByteIntervals = new Map();
              sourceByteIntervals.set(sourceId, ranges);
            }
          }
        }
      }
      if (!produced && encodeWork > 0 && !state.curve) {
        unknownReason ??= "encode-rate-unavailable";
      }
      jobs.push({
        copyBytes: produced || encodeWork === 0 ? 0 : sourceBytesOf(segment, estimatedSourceBytes),
        trackIndex,
        track,
        segment,
        ahead: Math.max(0, segment.startSeconds - position),
        sizeBits,
        encodeWork,
        sourceByteIntervals,
        estimatedSourceBytes,
        produced
      });
    }
  }

  preparedSegments = trackState.reduce((sum, { ready }) => sum + ready.size, 0);

  if (unknownReason) {
    return { ...result(false, null, buffered, reserve, null, unknownReason, preparedSegments),
      ...(unavailableSource ? { unavailableSource } : {}) };
  }
  for (const { track, curve } of trackState) {
    if (jobs.some((job) => job.track === track && !job.produced) && !curve) {
      return result(false, null, buffered, reserve, null, "encode-rate-unavailable", preparedSegments);
    }
  }

  jobs.sort((left, right) => left.segment.startSeconds - right.segment.startSeconds ||
    left.segment.endSeconds - right.segment.endSeconds || left.trackIndex - right.trackIndex);

  // Each resource has one service integral and one queue. Production is
  // scheduled in media order, independently of browser storage capacity.
  // The earliest legal start is the supremum of completion lateness against
  // presentation deadlines, not a search over guessed delay candidates.
  const sourceByteService = new Map();
  for (const [id, { source }] of sourceState) {
    sourceByteService.set(id, Array.isArray(source.residence) ? source.residence
      .filter(({ location, start, end }) => location !== "missing" && Number.isFinite(start) && Number.isFinite(end) && end > start)
      .map(({ start, end }) => ({ start, end, begin: 0, finish: 0 })) : []);
    if (source.downloadForecast) {
      for (const range of source.downloadForecast.ranges ?? []) {
        if (!Number.isFinite(range?.availableAt) || !Number.isSafeInteger(range.start) ||
          !Number.isSafeInteger(range.end) || range.start < 0 || range.end <= range.start) continue;
        // A forecast time already past says nothing of when the bytes come:
        // held bytes are in the residence, and missing ones are estimated
        // below. Read as an arrival at zero, a piece forecast to come and
        // still missing counted as held (torrent-tv/meta#178).
        if (range.availableAt <= now) continue;
        const arrival = (range.availableAt - now) / 1000;
        // The entire protocol piece becomes readable after verification;
        // bytes inside it never arrive proportionally to their file address.
        sourceByteService.get(id).push({ start: range.start, end: range.end, begin: arrival, finish: arrival, planned: true });
      }
    }
  }
  const trackFinish = trackState.map(() => 0);
  // WHERE A RUN STARTS, AND WHAT IT COSTS. One schedule per actual run, the
  // longest path of a small dependency graph: its admission, the copy before
  // the answer, then the opening beside the copy of the rest of its stretch,
  // then its first piece. Every term is a measured quantity or unknown, and an
  // unknown is said (`unavailableRun`), never replaced by 0.
  //
  // A live run is charged what remains of its opening and its copy. A prepared
  // stretch, admitted and not yet taken by a run, spawns when its piece's
  // input is here: its opening overlaps the copy that remains. Any other piece
  // begins a run of its own, admitted when the piece before it is made and its
  // bytes are held, then copied and opened as the input's path says. Its
  // stretch is the pieces after it whose bytes are held at its admission, as
  // many as the stretch bound holds (`EncodeInputs.targetInputBytes`); the
  // memory room left at that admission is shared allocation between outputs,
  // which this does not model (audit 7.4), so the bound is the target within
  // capacity. Charged once at the first start only, a cold AVI made of runs of
  // one to five pieces was forecast as one run (torrent-tv/meta#178).
  const runFacts = trackState.map(({ track }) => runFactsOf(track));
  const runCursors = trackState.map(() => ({ prepared: null, terms: null }));
  const sourceByteCoverage = new Map([...sourceByteService].map(([id, ranges]) => [id, numericCoverage(ranges)]));
  const sourceArrivals = new Map([...sourceByteService].map(([id, ranges]) => [id, indexedArrivals(ranges)]));
  // WHEN EACH PIECE'S SOURCE BYTES ARRIVE, for every piece before any run is
  // scheduled: the stretch a run is given is the pieces whose bytes are held
  // when it is admitted, so a run's admission reads the arrivals after it.
  for (const job of jobs) {
    const { segment, sourceByteIntervals, estimatedSourceBytes } = job;
    let sourceArrivalAt = 0;
    const plan = { finish: 0 };
    for (const [sourceId, ranges] of sourceByteIntervals) {
      const source = sourceState.get(sourceId);
      if (!source) {
        return result(false, null, buffered, reserve, null, "source-measurement-unavailable", preparedSegments);
      }
      for (const interval of ranges) {
        const missing = uncoveredIntervals(interval, sourceByteCoverage.get(sourceId) ?? []);
        if (missing.length === 0) {
          sourceArrivalAt = Math.max(sourceArrivalAt, latestArrival(interval, sourceArrivals.get(sourceId), plan));
          continue;
        }

        // Explicit piece arrivals remain authoritative. For still-unmapped
        // pieces, project only the media-order demand from the torrent's latest
        // measured download service; no supplier or positive rate means no
        // estimated arrival.
        const { source: facts, service: sourceService } = source;
        const { rate } = sourceService;
        if (!rate || !(rate.rateAt(0) > 0) || !Number.isSafeInteger(facts.pieceLength) ||
            facts.pieceLength <= 0 || !Number.isSafeInteger(facts.fileOffset) ||
            !Number.isSafeInteger(facts.fileLength) || facts.fileLength <= 0) {
          return { ...result(false, null, buffered, reserve, null,
            rate ? "service-not-advancing" : "download-rate-unavailable", preparedSegments),
          unavailableSource: { sourceId, segmentIndex: segment.index, range: interval, missing } };
        }
        const estimatedPieces = sourcePiecesFor(missing, facts);
        let finish = Math.max(sourceService.finish, sourceArrivalAt);
        const service = sourceByteService.get(sourceId) ?? [];
        for (const pieceRange of estimatedPieces) {
          const stillMissing = uncoveredIntervals(pieceRange, sourceByteCoverage.get(sourceId) ?? []);
          for (const part of stillMissing) {
            finish = rate.finish(part.end - part.start, finish);
            const arrival = { start: part.start, end: part.end, begin: finish, finish };
            service.push(arrival);
            sourceArrivalAt = Math.max(sourceArrivalAt, finish);
            // Joined in place, as the whole list would join: pieces arrive in
            // media order, so each one extends the end. Sorting the whole list
            // again after every piece was most of the forecast's time.
            sourceByteCoverage.set(sourceId, withCoverage(sourceByteCoverage.get(sourceId) ?? [], arrival));
            sourceArrivals.set(sourceId, withArrival(sourceArrivals.get(sourceId) ?? [], arrival));
          }
        }
        sourceService.finish = finish;
      }
    }
    for (const [sourceId, bytes] of estimatedSourceBytes) {
      if (!(bytes > 0)) continue;
      const source = sourceState.get(sourceId);
      if (!source) {
        return result(false, null, buffered, reserve, null, "source-measurement-unavailable", preparedSegments);
      }
      const { service } = source;
      if (!service.rate || !(service.rate.rateAt(0) > 0)) {
        return { ...result(false, null, buffered, reserve, null,
          service.rate ? "service-not-advancing" : "download-rate-unavailable", preparedSegments),
        unavailableSource: { sourceId, segmentIndex: segment.index, estimatedBytes: bytes } };
      }
      service.finish = service.rate.finish(bytes, Math.max(service.finish, sourceArrivalAt));
      sourceArrivalAt = Math.max(sourceArrivalAt, service.finish);
    }
    job.sourceArrivalAt = sourceArrivalAt;
    job.sourcePlanned = sourceArrivalAt > 0 && plan.finish >= sourceArrivalAt;
  }
  const transferJobs = [];
  const completions = [];
  const productions = [];
  for (let position = 0; position < jobs.length; position += 1) {
    const job = jobs[position];
    const { track, trackIndex, segment, sizeBits, encodeWork, sourceArrivalAt } = job;
    const processing = trackState[trackIndex].curve;
    let terms = NO_RUN_TERMS;
    let productionStartAt = Math.max(trackFinish[trackIndex], sourceArrivalAt);
    if (!job.produced && encodeWork > 0) {
      const scheduled = startOfRun({ jobs, position, facts: runFacts[trackIndex], cursor: runCursors[trackIndex],
        trackFinish: trackFinish[trackIndex], trackPieces: trackState[trackIndex].segments,
        rangesOf: piece => pieceSourceRanges(piece, track.sourceIds, sourceState, duration) });
      if (scheduled.reason) {
        return { ...result(false, null, buffered, reserve, null, scheduled.reason, preparedSegments),
          unavailableRun: { trackId: track.id, segmentIndex: segment.index,
            ...(scheduled.term ? { term: scheduled.term } : {}) } };
      }
      ({ productionStartAt, terms } = scheduled);
    }
    const producedAt = job.produced || encodeWork === 0 ? 0 : processing.finish(encodeWork, productionStartAt);
    trackFinish[trackIndex] = Math.max(trackFinish[trackIndex], producedAt);
    productions.push({ at: producedAt, trackIndex, segment, requiresSource: sourceArrivalAt > 0, sourceArrivalAt,
      sourcePlanned: job.sourcePlanned, runState: terms.state, runAdmissionAt: terms.admissionAt,
      runHeaderCopySeconds: terms.headerCopySeconds, runOpenSeconds: terms.openSeconds,
      runStretchCopySeconds: terms.stretchCopySeconds, productionStartAt, encodeWork });
    const browser = trackState[trackIndex].browser;
    const measured = Number.isFinite(browser.secondsPerByte);
    transferJobs.push({ trackIndex, segment, sizeBits, readyAt: producedAt, sourceArrivalAt,
      sourcePlanned: job.sourcePlanned, measured, browserSeconds: measured ? sizeBits / 8 * browser.secondsPerByte : 0 });
  }
  // WHAT THE PAGE ASKED FOR, and when (torrent-tv/meta#259). A fragment is not link
  // work before the page released its request: the stream asks only once its
  // previous fragment is buffered and only below the forward limit. Production
  // being ready is not a release, so a release the page did not report, or a
  // size the proxy does not know, is said and never taken as zero.
  const demand = demandJobsOf({
    report: input.requestDemand?.report,
    capture: input.requestDemand?.capture,
    receivedAtAgeMs: input.requestDemand?.receivedAtAgeMs ?? 0,
    generation: input.requestDemand?.capture?.generation ?? null,
    positionSeconds: finiteNonNegative(input.positionSeconds),
    tracks: trackState.map((state, trackIndex) => {
      const output = outputs[trackIndex] ?? {};
      const facts = output.initFacts ?? null;
      const first = productions.find(item => item.trackIndex === trackIndex);
      return { id: state.track.id ?? trackIndex, outputIndex: trackIndex, sessionId: output.sessionId,
        audioTrackIndex: output.audioTrackIndex ?? null, segmentFormat: output.segmentFormat,
        // An init that does not exist yet is readable when the run opens or when its first piece is
        // made: said by production when the proxy did not say.
        initFacts: facts && first && !Number.isFinite(facts.readyAtSeconds)
          ? { ...facts, readyAtSeconds: facts.alternative === "run-open" ? first.productionStartAt : first.at } : facts,
        playlistBytes: output.playlistBytes ?? null, segmentSizesBytes: state.track.segmentSizesBytes,
        // The pieces after the near window too: the stream's next request can be one of them.
        segments: [...state.track.segments, ...(state.track.tailSegments ?? [])],
        clientRanges: state.track.clientRanges ?? null,
        loader: loaded[trackIndex].loader, heldTestIndex: heldTestPieces[trackIndex]?.index ?? null,
        bitsPerMediaSecond: state.bitsPerMediaSecond,
        forwardSeconds: secondsAhead(contiguousEnd(state.clientRanges, at), at) };
    })
  });
  if (demand.unavailable) {
    const { reason, ...named } = demand.unavailable;
    return { ...result(false, null, buffered, reserve, null, reason, preparedSegments),
      ...(Object.keys(named).length > 0 ? { unavailableDemand: named } : {}) };
  }
  // The fragment taken for each stream, who named it, and how far the page's range fell short of the one the held
  // test lacks: the measurement of why the two readings differ.
  const required = trackState.map((state, trackIndex) => {
    const loader = loaded[trackIndex].loader;
    const heldTestIndex = heldTestPieces[trackIndex]?.index ?? null;
    return { track: state.track.id ?? trackIndex, index: loader.index, source: loader.source, state: loader.state,
      sn: loader.sn, heldTestIndex,
      heldShortBySeconds: loader.source === "page" && heldTestIndex !== null && heldTestIndex < loader.index
        ? heldTestShortBy[trackIndex] : null };
  });
  const { jobs: linkJobs, anchors, classes } = linkJobsOf(transferJobs, trackState, demand);
  // The tail joins the same schedule per stream where a release fact justifies it.
  const hasTail = trackState.some(({ tailEndSeconds }) => Number.isFinite(tailEndSeconds));
  const tailWork = hasTail ? tailWorkOf({ trackState, runFacts, sourceState, duration, trackFinish, position, buffered }) : null;
  const tailMerge = tailWork && !tailWork.reason ? tailMergeOf(tailWork, { classes, anchors, position,
    forwardLimitSeconds: input.requestDemand?.report?.forwardLimitSeconds ?? null }) : [];
  for (const row of tailMerge) {
    if (!(row.mergedBits > 0)) continue;
    const trackId = row.state.track.id ?? row.trackIndex;
    const measured = Number.isFinite(row.state.browser.secondsPerByte);
    linkJobs.push({ id: `tail ${trackId}`, kind: "tail", stream: trackId, track: trackId, trackIndex: row.trackIndex,
      order: linkJobs.length, sizeBits: row.mergedBits, readyAt: row.productionStart,
      ...anchors.get(row.trackIndex), measured,
      browserSeconds: measured ? row.mergedBits / 8 * row.state.browser.secondsPerByte : 0, linkId: LINK_ID });
  }
  // A transfer waits only for work that is ready on its own stream and for
  // bytes already being served by the shared link. A video piece whose encode
  // is still running cannot reserve link time ahead of a ready audio piece, and
  // one the page has not released does not hold the link at all. Each stream
  // remains ordered; the single link remains shared. A fragment is in the page
  // once the page has processed it, and its stream asks for the next one only
  // then. The page processes one fragment at a time, for both streams.
  const { transfers, pageFreeAt } = scheduleLink(linkJobs, link);
  const transferFinish = transfers.reduce((finish, transfer) => Math.max(finish, transfer.deliveryAt), 0);
  const tailDoneAt = transfers.reduce((done, transfer) => transfer.kind === "tail"
    ? Math.max(done, transfer.completionAt) : done, 0);
  for (const transfer of transfers) {
    if (transfer.kind !== "media") continue;
    const { trackIndex, segment, deliveryAt, completionAt, browserSeconds, sourceArrivalAt, sourcePlanned } = transfer;
    completions.push({ at: completionAt, deliveryAt, browserSeconds, trackIndex, segment, sourceArrivalAt,
      sourcePlanned });
  }

  const constraints = [];
  // WHICH CONSTRAINT HOLDS THE START, said with the answer: the delay is the
  // largest of thousands, and the log could only say that some term was
  // positive while the picture stood for 17 s (torrent-tv/meta#178).
  let holding = null;
  const constrain = (value, kind, trackIndex, segment, atSeconds, aheadSeconds, requiresSource,
    sourceArrivalAt = 0, sourcePlanned = false) => {
    constraints.push(value);
    if (value > 0 && (holding === null || value > holding.value)) {
      holding = { value, kind, trackIndex, segment, atSeconds, aheadSeconds, requiresSource, sourceArrivalAt,
        sourcePlanned };
    }
  };
  const end = rescale(fromSeconds(duration), unit);
  for (let trackIndex = 0; trackIndex < trackState.length; trackIndex += 1) {
    const state = trackState[trackIndex];
    const delivered = state.clientRanges.map((range) => ({ ...range }));
    const prepared = state.clientRanges.map((range) => ({ ...range }));
    const lastRange = state.segments.at(-1).ranges.at(-1);
    const trackEnd = lastRange ? earliest(end, lastRange.end) : end;
    // What the page holds without a gap from the viewer only changes when a
    // piece is added to it, so the end after one piece is the end before the
    // next.
    let after = contiguousEnd(delivered, at);
    for (const completion of completions.filter((item) => item.trackIndex === trackIndex)) {
      const before = after;
      const ranges = compare(before, at) === 0
        ? withSeekStartTolerance(completion.segment.ranges, at, unit) : completion.segment.ranges;
      for (const range of ranges) addMediaRange(delivered, range);
      after = contiguousEnd(delivered, at);
      const ahead = secondsAhead(earliest(before, trackEnd), at);
      constrain(completion.at - ahead, "delivery", trackIndex, completion.segment.index, completion.at, ahead, false,
        completion.sourceArrivalAt, completion.sourcePlanned);
      const beyond = completion.segment.ranges.filter(({ start }) => compare(start, before) > 0);
      if (compare(after, before) <= 0 && beyond.length > 0) {
        // A timestamp hole cannot be repaired by waiting longer. Keep it
        // distinct from an unavailable rate or a slow but finite service.
        // Said with the track and both edges: the refusals of
        // torrent-tv/meta#105 could not be told apart afterwards.
        return { ...result(false, null, buffered, reserve, null, 'media-continuity-unavailable', preparedSegments),
          discontinuity: { trackId: state.track.id ?? trackIndex, segmentIndex: completion.segment.index,
            contiguousEndSeconds: toSeconds(before),
            rangeStartSeconds: toSeconds(earliest(...beyond.map(({ start }) => start))) } };
      }
    }
    if (compare(after, trackEnd) < 0) {
      // Everything this track still needs has been delivered in the schedule
      // and its media still stops short of the end: a hole between ranges
      // already held, which no arrival crosses.
      const next = delivered.find(({ start }) => compare(start, after) > 0);
      return { ...result(false, null, buffered, reserve, null, 'media-continuity-unavailable', preparedSegments),
        discontinuity: { trackId: state.track.id ?? trackIndex, segmentIndex: null,
          contiguousEndSeconds: toSeconds(after), rangeStartSeconds: next ? toSeconds(next.start) : null,
          trackEndSeconds: toSeconds(trackEnd) } };
    }
    for (const production of productions.filter((item) => item.trackIndex === trackIndex)) {
      const before = contiguousEnd(prepared, at);
      const ranges = compare(before, at) === 0
        ? withSeekStartTolerance(production.segment.ranges, at, unit) : production.segment.ranges;
      for (const range of ranges) addMediaRange(prepared, range);
      // Supply interruption coverage is stock held by the proxy as well as
      // the browser. It is not a browser buffer-size admission rule.
      // The reserve is bounded by what is left of the track, not of the window.
      const left = state.tailEndSeconds === null ? secondsAhead(trackEnd, before)
        : Math.max(0, state.tailEndSeconds - toSeconds(before));
      const ahead = Math.max(0, secondsAhead(before, at) - Math.min(reserve, left) * Number(production.requiresSource));
      constrain(production.at - ahead, "production", trackIndex, production.segment.index, production.at, ahead,
        production.requiresSource, production.sourceArrivalAt, production.sourcePlanned);
    }
  }
  const tailStock = [];
  const tailCushionStock = [];
  let tailUnmappedSources = new Set();
  let tailUnmappedTracks = new Set();
  if (trackState.some(({ tailEndSeconds }) => Number.isFinite(tailEndSeconds))) {
    const stop = scheduleTail({ trackState, sourceState, sourceByteCoverage, sourceArrivals, tailWork, tailMerge,
      tailDoneAt, link, position, reserve, transferFinish, pageFreeAt, constrain, duration, stock: tailStock,
      cushionStock: tailCushionStock });
    if (stop?.reason) {
      return { ...result(false, null, buffered, reserve, null, stop.reason, preparedSegments),
        ...(stop.unavailableSource ? { unavailableSource: stop.unavailableSource } : {}),
        ...(stop.unavailableRun ? { unavailableRun: stop.unavailableRun } : {}) };
    }
    tailUnmappedSources = stop?.unmappedSources ?? tailUnmappedSources;
    tailUnmappedTracks = stop?.unmappedTracks ?? tailUnmappedTracks;
  }
  const firstRequiredStages = trackState.slice(0, requiredTracks).map((state, trackIndex) => {
    // The page's processing of the fragment, or why it is not stated: the
    // track has no usable sample, so the fragment's completion is unknown.
    const unmeasuredProcessing = Number.isFinite(state.browser.secondsPerByte) ? {}
      : { browserProcessingReason: state.browser.reason };
    const first = state.segments.find(segment => segment.endSeconds > position);
    if (!first) return { track: state.track.id ?? trackIndex, segment: null, alreadyBuffered: true,
      sourceArrivalSeconds: 0, runAdmissionSeconds: null, runOpenSeconds: 0, productionStartSeconds: 0,
      productionCompleteSeconds: 0, deliveryCompleteSeconds: 0, browserLoadToParseSeconds: 0,
      appendRequestToAckSeconds: 0, browserProcessingSeconds: 0, completionSeconds: 0 };
    if (!Array.isArray(first.ranges) || first.ranges.length === 0) return {
      track: state.track.id ?? trackIndex,
      segment: first.index,
      alreadyBuffered: null,
      mediaRangesReason: "first-required-media-ranges-unavailable",
      sourceArrivalSeconds: null,
      runAdmissionSeconds: null,
      runOpenSeconds: null,
      productionStartSeconds: null,
      productionCompleteSeconds: null,
      deliveryCompleteSeconds: null,
      browserLoadToParseSeconds: null,
      browserLoadToParseReason: "fragment-load-to-parse-distribution-unavailable",
      appendRequestToAckSeconds: null,
      appendRequestToAckReason: "append-request-to-ack-distribution-unavailable",
      browserProcessingSeconds: null,
      ...unmeasuredProcessing,
      completionSeconds: null
    };
    if (first.ranges.every(range => contains(state.clientRanges, range.start, range.end))) {
      return { track: state.track.id ?? trackIndex, segment: first.index, alreadyBuffered: true,
        sourceArrivalSeconds: 0, runAdmissionSeconds: null, runOpenSeconds: 0, productionStartSeconds: 0,
        productionCompleteSeconds: 0, deliveryCompleteSeconds: 0, browserLoadToParseSeconds: 0,
        appendRequestToAckSeconds: 0, browserProcessingSeconds: 0, completionSeconds: 0 };
    }
    const completion = completions.find(item => item.trackIndex === trackIndex && item.segment.index === first.index);
    // HLS playlists for these generated outputs use MEDIA-SEQUENCE:0, so a
    // complete media fragment's HLS sequence number is the output segment
    // index. Keep matched browser observations as evidence only: their recent
    // completed-work spans are not a future-service distribution.
    const samplesForFirstSegment = (kind) => (service) => {
      const samples = service?.[kind]?.samples;
      return Array.isArray(samples) ? samples.filter(sample => sample.fragmentSequence === first.index &&
        sample.partIndex === null) : [];
    };
    const observedBrowserWork = {
      evidenceOnly: true,
      fragmentLoadToParse: samplesForFirstSegment("media")(state.track.fragmentService).map(sample => ({
        bytes: sample.bytes,
        elapsedMs: sample.elapsedMs,
        parseElapsedMs: sample.parseElapsedMs ?? null,
        bufferingElapsedMs: sample.bufferingElapsedMs ?? null,
        ageMs: sample.ageMs,
        bufferingAgeMs: sample.bufferingAgeMs ?? null,
        eventAgesMs: sample.eventAgesMs ?? null
      })),
      appendRequestToAck: samplesForFirstSegment("media")(state.track.appendService).map(sample => ({
        bytes: sample.bytes,
        elapsedMs: sample.elapsedMs,
        ageMs: sample.ageMs
      }))
    };
    const observedBrowserWorkField = observedBrowserWork.fragmentLoadToParse.length > 0 ||
      observedBrowserWork.appendRequestToAck.length > 0 ? { observedBrowserWork } : {};
    if (!completion) return { track: state.track.id ?? trackIndex, segment: first.index, alreadyBuffered: false,
      sourceArrivalSeconds: null, runAdmissionSeconds: null, runOpenSeconds: null, productionStartSeconds: null,
      productionCompleteSeconds: null, deliveryCompleteSeconds: null, browserLoadToParseSeconds: null,
      browserLoadToParseReason: "fragment-load-to-parse-distribution-unavailable",
      appendRequestToAckSeconds: null, appendRequestToAckReason: "append-request-to-ack-distribution-unavailable",
      browserProcessingSeconds: null, ...unmeasuredProcessing, completionSeconds: null, ...observedBrowserWorkField };
    const production = productions.find(item => item.trackIndex === trackIndex && item.segment.index === first.index);
    return { track: state.track.id ?? trackIndex, segment: first.index, alreadyBuffered: false,
      sourceArrivalSeconds: production?.sourceArrivalAt ?? 0,
      runState: production?.runState ?? null,
      runAdmissionSeconds: production?.runAdmissionAt ?? null,
      runHeaderCopySeconds: production?.runHeaderCopySeconds ?? null,
      runOpenSeconds: production?.runOpenSeconds ?? 0,
      runStretchCopySeconds: production?.runStretchCopySeconds ?? null,
      productionStartSeconds: production?.productionStartAt ?? null,
      productionCompleteSeconds: production?.at ?? null,
      deliveryCompleteSeconds: completion.deliveryAt,
      browserLoadToParseSeconds: null,
      browserLoadToParseReason: "fragment-load-to-parse-distribution-unavailable",
      appendRequestToAckSeconds: null,
      appendRequestToAckReason: "append-request-to-ack-distribution-unavailable",
      // Measured: delivery plus the page's processing of this fragment's bytes.
      ...(Number.isFinite(state.browser.secondsPerByte)
        ? { browserProcessingSeconds: completion.browserSeconds, completionSeconds: completion.at }
        : { browserProcessingSeconds: null, ...unmeasuredProcessing, completionSeconds: null }),
      ...observedBrowserWorkField };
  });
  const firstRequiredTrackSeconds = firstRequiredStages.map(stage => stage.completionSeconds);
  const firstRequiredSegmentsSeconds = firstRequiredTrackSeconds.every(Number.isFinite)
    ? Math.max(0, ...firstRequiredTrackSeconds) : null;
  const delay = Math.max(0, ...constraints);
  if (tailUnmappedSources.size > 0 || tailUnmappedTracks.size > 0) {
    return { ...result(false, null, buffered, reserve, null, "tail-source-addresses-unavailable", preparedSegments),
      diagnosticDelaySeconds: Number.isFinite(delay) ? delay : null,
      unavailableTailSources: [...tailUnmappedSources].sort(),
      unavailableTailTracks: [...tailUnmappedTracks].sort(),
      tail: tailStock,
      firstRequiredSegmentsSeconds,
      firstRequiredStages };
  }
  // THE STOCK THE START ASKS FOR HAS TO FIT. Starting without a stop while the
  // source comes slower than the film plays means holding, at the start, what
  // is already here and everything that arrives before it. Where that is more
  // than the disk room left after other active playback stock is reserved,
  // some of it would be given up before the viewer reached it, so no wait
  // makes the start safe:
  // Despicable Me 3 BDRemux at 1.4 MB/s asked for about 36 GB against a 29.5 GB
  // share (Home Assistant 2026-10-26, torrent-tv/meta#239). Said as such, and
  // the viewer keeps waiting rather than starting into stops.
  const storageBytes = Number(input.sourceStorageBytes);
  const tailParts = tailCushionStock.filter(part => !part.skipped);
  const cushionBytes = Number.isFinite(delay) && tailParts.length > 0
    ? tailParts.reduce((sum, part) => sum + Math.max(0, part.totalBytes - part.missingBytes) +
      Math.max(0, part.missingBytes - (part.planned ? (part.finish > delay ? part.missingBytes : 0)
        : part.bytesPerSecond * Math.max(0, part.finish - delay))), 0)
    : null;
  if (Number.isFinite(delay) && Number.isFinite(storageBytes) && storageBytes >= 0 && tailParts.length > 0) {
    if (cushionBytes > storageBytes) {
      return { ...result(false, null, buffered, reserve, null, "cushion-exceeds-storage", preparedSegments),
        cushionBytes, storageBytes, tail: tailStock };
    }
  }
  const originReady = trackState.every(({ clientRanges }) => compare(contiguousEnd(clientRanges, at), at) > 0);
  const ready = delay === 0 && originReady;
  const forecast = result(ready, Number.isFinite(delay) ? delay : null, buffered, reserve,
    Math.max(0, reserve - buffered), ready ? 'trajectory-safe-now' :
      Number.isFinite(delay) ? 'minimum-safe-delay' : 'service-not-advancing', preparedSegments);
  const holdingProduction = holding?.kind === "production" ? productions.find(item =>
    item.trackIndex === holding.trackIndex && item.segment.index === holding.segment) : undefined;
  return { ...forecast, measuredAt: now, predictedStartAt: Number.isFinite(delay) ? now + delay * 1000 : null,
    ...(cushionBytes === null ? {} : { cushionBytes }),
    // What the page's requests and the tail made of the link, said in the readiness line.
    demand: demandSummaryOf(demand, linkJobs, tailMerge, required),
    firstRequiredSegmentsSeconds,
    firstRequiredStages,
    // Each track's measured processing rate and the fragments it rests on, or
    // why it is unmeasured: said in the readiness line.
    browserProcessing: trackState.map(({ track, browser }, trackIndex) => Number.isFinite(browser.secondsPerByte)
      ? { track: track.id ?? trackIndex, secondsPerByte: browser.secondsPerByte, fragments: browser.fragments }
      : { track: track.id ?? trackIndex, reason: browser.reason }),
    // The run that makes the piece holding the start, and what it charged.
    ...(holdingProduction?.runState ? { holdingRun: { state: holdingProduction.runState,
      admissionSeconds: holdingProduction.runAdmissionAt, headerCopySeconds: holdingProduction.runHeaderCopySeconds,
      openSeconds: holdingProduction.runOpenSeconds, stretchCopySeconds: holdingProduction.runStretchCopySeconds } } : {}),
    // What the rest of the film weighs per source, at what rate it comes and
    // when, or why a source has none: said in the readiness line.
    tail: tailStock,
    // The piece whose `kind` — its production, or its delivery to the page —
    // comes `atSeconds` from now while the media before it lasts
    // `aheadSeconds`: the difference is the delay.
    holdingBy: ready ? null : holding === null ? (originReady ? null : { kind: "position-not-held" })
      : { kind: holding.kind, track: tracks[holding.trackIndex]?.id ?? holding.trackIndex,
        segment: holding.segment, atSeconds: holding.atSeconds, aheadSeconds: holding.aheadSeconds,
        requiresSource: holding.requiresSource,
        // When its input's last bytes come, and whether the torrent thread's
        // queues say so rather than the source's measured service.
        ...(holding.sourceArrivalAt > 0 ? { sourceArrivalSeconds: holding.sourceArrivalAt,
          sourcePlanned: holding.sourcePlanned } : {}) },
    preparedUntilSeconds: Math.min(duration, ...trackState.map((state, index) => {
      const ranges = state.clientRanges.map((range) => ({ ...range }));
      for (const item of productions.filter((item) => item.trackIndex === index && item.at <= delay)) {
        for (const range of item.segment.ranges) addMediaRange(ranges, range);
      }
      return toSeconds(contiguousEnd(ranges, at));
    })) };

}

/**
 * The link's jobs of the near window: the page's other traffic and each
 * stream's init and playlist as {@link demandJobsOf} made them, then every
 * stream's fragments in order. The first fragment of a stream has the release
 * the page reported for the stream's next request; each next one is chained
 * after the previous, because hls.js asks for a stream's next fragment only once
 * the previous is buffered. A stream gated by the page's forward limit is not
 * asked for until playback advances: its fragments are priced after every job
 * that is not.
 *
 * The fragment the page's loader names is the stream's first job and takes the
 * request's remaining size (`loaderFragmentOf` of `request-demand.js`); the
 * fragments below it are not work, and the forecast's own test of what the page
 * holds decides the others. The jobs are numbered in the order the page released
 * them, ties by the order given ({@link inReleaseOrder}).
 *
 * @param {object[]} transferJobs - The near window's fragments the page lacks, in schedule order.
 * @param {object[]} trackState
 * @param {ReturnType<typeof demandJobsOf>} demand
 * @returns {{ jobs: object[], anchors: Map<number, object>, classes: Map<string, string> }} The jobs; for each
 *   track the release its tail job takes (chained after the track's last near fragment, or the release of the
 *   request the track's stream has made when it has no near fragment); and each track's release class.
 */
function linkJobsOf(transferJobs, trackState, demand) {
  const others = demand.jobs.filter(job => job.kind !== "media" || job.competing).map((job, order) => ({ ...job, order }));
  const required = new Map(demand.jobs.filter(job => job.kind === "media" && !job.competing)
    .map(job => [job.stream, job]));
  const classes = new Map(demand.streams.map(fact => [fact.track, fact.class]));
  const lastNear = new Map();
  const media = transferJobs.map((job, index) => {
    const trackId = trackState[job.trackIndex].track.id ?? job.trackIndex;
    const before = lastNear.get(job.trackIndex) ?? null;
    const gated = classes.get(trackId) === "gated";
    const asked = gated ? undefined : required.get(trackId);
    const requested = asked?.segment === job.segment.index;
    const id = requested ? asked.id : `media ${trackId} #${job.segment.index}`;
    lastNear.set(job.trackIndex, id);
    // Without a request for any fragment of the stream the page holds all it needs by its own reading.
    const release = gated ? { kind: "gated" } : before !== null ? { kind: "chained", after: before }
      : asked ? asked.release : { kind: "chained", at: 0 };
    return { ...job, ...(requested ? { sizeBits: asked.sizeBits, delivered: asked.delivered } : {}),
      ...(before === null && asked ? { after: asked.after, completeAfter: asked.completeAfter } : {}),
      release, id, kind: "media", stream: trackId, track: trackId, order: others.length + index, linkId: LINK_ID };
  });
  const anchors = new Map();
  trackState.forEach((state, trackIndex) => {
    const trackId = state.track.id ?? trackIndex;
    const asked = required.get(trackId);
    if (lastNear.has(trackIndex)) anchors.set(trackIndex, { release: { kind: "chained", after: lastNear.get(trackIndex) } });
    else if (asked && classes.get(trackId) !== "gated") {
      anchors.set(trackIndex, { release: asked.release, after: asked.after, completeAfter: asked.completeAfter });
    }
  });
  return { jobs: inReleaseOrder([...others, ...media]), anchors, classes };
}

/** The classes of release that put a stream's tail on the schedule: the page has asked, or asks at once. */
const MERGEABLE = new Set(["released", "chained", "now", "dependency", "completed"]);

/**
 * Which of each track's tail is on the schedule and which is gated.
 *
 * The tail media before `position + forwardLimitSeconds` is asked for by the
 * stream as it plays through the near window, so it joins the schedule as one
 * job chained after that stream's last near fragment. What lies at or beyond
 * that second is not asked for until playback advances, and a stream with no
 * release fact (no release to chain after, or a gated stream) or no limit
 * stated merges nothing: it keeps the fluid bound after the schedule's last
 * delivery, and is named.
 *
 * @param {{ tailStart: number, rows: object[] }} work - {@link tailWorkOf}
 * @param {{ classes: Map<string, string>, anchors: Map<number, object>, position: number,
 *   forwardLimitSeconds: number | null }} facts
 * @returns {object[]} The work's rows with `mergedBits`, `mergedUntil`, `gatedBits` and `gatedFrom`.
 */
function tailMergeOf(work, { classes, anchors, position, forwardLimitSeconds }) {
  return work.rows.map(row => {
    const bitsPerSecond = Math.max(0, row.state.bitsPerMediaSecond);
    const merges = Number.isFinite(forwardLimitSeconds) && forwardLimitSeconds > 0 &&
      anchors.has(row.trackIndex) && MERGEABLE.has(classes.get(row.state.track.id ?? row.trackIndex));
    const until = merges ? Math.min(position + forwardLimitSeconds, row.end) : null;
    const mergedBits = merges ? bitsPerSecond * Math.max(0, until - row.deliveryStartSeconds) : 0;
    const gatedFrom = mergedBits > 0 ? Math.max(work.tailStart, until) : work.tailStart;
    const gatedBits = bitsPerSecond * Math.max(0, row.end - Math.max(row.deliveryStartSeconds, mergedBits > 0 ? until : 0));
    return { ...row, mergedBits, mergedUntil: mergedBits > 0 ? until : null, gatedBits,
      gatedFrom: gatedBits > 0 ? gatedFrom : null };
  });
}

/**
 * What the forecast's `demand` field says: jobs per release class, the init
 * alternative and size per track, the demand not yet asked for (named, with its
 * media second), what is not modelled, and where the tail joins the schedule.
 */
function demandSummaryOf(demand, linkJobs, tailMerge, required) {
  const named = new Set(demand.summary.futureDemand.map(({ track }) => track));
  const merged = tailMerge.map(row => row.mergedUntil).filter(Number.isFinite);
  const gated = tailMerge.map(row => row.gatedFrom).filter(Number.isFinite);
  return {
    jobs: jobCountsOf(linkJobs, demand.summary.jobs.open),
    linkId: LINK_ID,
    init: demand.summary.init,
    futureDemand: [...demand.summary.futureDemand, ...tailMerge.filter(row => Number.isFinite(row.gatedFrom) &&
      !named.has(row.state.track.id ?? row.trackIndex)).map(row => ({ kind: "playback-gated-release",
      track: row.state.track.id ?? row.trackIndex, fromSeconds: row.gatedFrom }))],
    unmodeled: demand.summary.unmodeled,
    tail: { mergedUntilSeconds: merged.length > 0 ? Math.max(...merged) : null,
      gatedFromSeconds: gated.length > 0 ? Math.min(...gated) : null },
    report: demand.summary.report,
    required,
    overlap: demand.summary.overlap
  };
}

/**
 * Whether the page already holds a piece: every range of the piece still ahead
 * of the viewer lies inside what the page holds. A piece that ends within the
 * player's seek tolerance of the position is checked whole, from its own start,
 * and a piece with no ranges is not held. The forecast's one test of "held",
 * used by the schedule and by the fragment a stream asks for next.
 *
 * @param {{ endSeconds: number, ranges: import("./media-time.js").MediaRange[] }} piece - Placed on the page's clock;
 *   `endSeconds` is the playlist's own bound, which the seek tolerance is measured from.
 * @param {import("./media-time.js").MediaRange[]} clientRanges - What the page holds, as `heldRanges` reads it.
 * @param {import("./media-time.js").MediaTime} at - The position.
 * @param {number} position - The position in seconds.
 * @returns {boolean}
 */
function pieceHeld(piece, clientRanges, at, position) {
  const boundaryPrerequisite = endsWithinPlayerSeekTolerance(piece.endSeconds, position);
  for (const range of piece.ranges) {
    const requiredStart = boundaryPrerequisite ? range.start : latest(range.start, at);
    if ((boundaryPrerequisite || compare(range.end, at) > 0) && !contains(clientRanges, requiredStart, range.end)) {
      return false;
    }
  }
  return piece.ranges.length > 0;
}

/**
 * The fragment the forecast's own test names for a track's stream: the first piece, near the viewer
 * or past the near window, that its test ({@link pieceHeld}) does not count as held and that hls.js can ask for.
 * It is the stream's next fragment only where the page names none (`loaderFragmentOf` of `request-demand.js`);
 * it is always made, to be said beside the page's. hls.js takes the fragment that
 * contains the position and skips one that ends at or before it, so a piece
 * ending within the seek tolerance of the position is skipped here, while the
 * schedule still prices it (`fragment-finders.ts` of hls.js 1.7.5). A piece past
 * the near window has no served ranges placed yet and is read by its nominal
 * bounds shifted by the page's clock, in seconds ({@link fromSeconds}, never
 * rescaled: its denominators are not in the forecast's timescale); its seek
 * tolerance is measured from its nominal end, the playlist's own bound. A
 * fragment's served timestamps differ from its nominal bounds, so the page's
 * ranges are never compared with the nominal bounds where the piece's own are
 * known. Null when the page holds the rest.
 *
 * @param {{ track: object, segments: object[], clientRanges: object[], clockSeconds: number }} state
 * @param {import("./media-time.js").MediaTime} at
 * @param {number} position - Seconds.
 * @returns {object | null} The piece, with the ranges it is read by.
 */
function heldTestPieceOf(state, at, position) {
  const placed = seconds => fromSeconds(Math.max(0, seconds + state.clockSeconds));
  const zero = mediaTime(0n, 1n);
  const tail = (Array.isArray(state.track.tailSegments) ? state.track.tailSegments : [])
    .filter(segment => Number.isFinite(segment?.startSeconds) && Number.isFinite(segment?.endSeconds))
    .sort((left, right) => left.startSeconds - right.startSeconds || left.index - right.index)
    .map(segment => ({ ...segment, ranges: [{ start: placed(segment.startSeconds), end: placed(segment.endSeconds),
      frame: zero }] }));
  return [...state.segments, ...tail].find(piece => !endsWithinPlayerSeekTolerance(piece.endSeconds, position) &&
    !pieceHeld(piece, state.clientRanges, at, position)) ?? null;
}

/**
 * How far the page's range that contains the start of a piece ends short of the piece's served end, in seconds:
 * the measurement of why the held test counts as missing a fragment the page's loader has passed. The ranges are
 * the ones the page reported, without the report's error. Null when the page reports none or no range contains
 * the piece's start.
 *
 * @param {{ ranges: import("./media-time.js").MediaRange[] } | null} piece
 * @param {Array<{ start: object, end: object }> | null} reportedRanges
 * @returns {number | null}
 */
function shortByOf(piece, reportedRanges) {
  if (!piece || !Array.isArray(reportedRanges) || piece.ranges.length === 0) return null;
  const start = earliest(...piece.ranges.map(range => range.start));
  const end = latest(...piece.ranges.map(range => range.end));
  const range = reportedRanges.find(item => compare(item.start, start) <= 0 && compare(start, item.end) <= 0);
  return range ? Math.max(0, toSeconds(subtract(end, range.end))) : null;
}

/**
 * A track's processing: the page's rate over this track's own used fragments,
 * or why the track is unmeasured. The rate of one track is not used for
 * another's bytes unless the page's samples measured them together.
 *
 * @param {object} own - {@link browserProcessingOf} of the track's own fragments.
 * @param {object} page - {@link browserProcessingOf} of every track's fragments together.
 */
function measuredProcessing(own, page) {
  return Number.isFinite(own.secondsPerByte) && Number.isFinite(page.secondsPerByte)
    ? { secondsPerByte: page.secondsPerByte, fragments: own.fragments }
    : { reason: own.reason ?? page.reason };
}

/** A playlist piece with an index and a positive span in seconds. */
function isPiece(segment) {
  return Number.isInteger(segment?.index) && Number.isFinite(segment?.startSeconds) &&
    Number.isFinite(segment?.endSeconds) && segment.endSeconds > segment.startSeconds;
}

/**
 * Schedule exact tail source ranges at the deadlines of the output pieces that
 * need them. A source piece used by multiple tracks is assigned to its earliest
 * deadline once. When a tail range is absent, the aggregate density estimate
 * remains in force and is labelled as an unmapped estimate in `stock`.
 *
 * @returns {{ reason: string, unavailableSource?: object } | null}
 */
function scheduleTailSourceRanges({ trackState, sourceState, sourceByteCoverage, sourceArrivals,
  position, reserve, constrain, stock, cushionStock }) {
  const pieceRequests = new Map();
  const unmappedSources = new Set();
  const unmappedTracks = new Set();
  const referencedSources = new Set();
  const completeSources = new Set();

  for (let trackIndex = 0; trackIndex < trackState.length; trackIndex += 1) {
    const state = trackState[trackIndex];
    if (!(state.tailSegmentCount > 0)) continue;
    const tailSegments = (Array.isArray(state.track.tailSegments) ? state.track.tailSegments : [])
      .filter(segment => segment.startSeconds < state.tailEndSeconds);
    const tailSources = new Set(state.track.sourceIds ?? []);
    for (const segment of tailSegments) {
      for (const input of segment.sourceInputs ?? []) {
        if (typeof input?.sourceId === "string") tailSources.add(input.sourceId);
      }
    }
    if (state.track.tailProfileProvided === true) {
      for (const sourceId of tailSources) referencedSources.add(sourceId);
    }
    const readyTailCount = [...state.ready].reduce((count, index) => count + Number(index >= state.segmentCount - state.tailSegmentCount), 0);
    const unfinishedTailCount = Math.max(0, state.tailSegmentCount - readyTailCount);
    if (state.track.tailProfileProvided !== true) continue;
    if (unfinishedTailCount > 0 && tailSources.size === 0) {
      unmappedTracks.add(state.track.id ?? `track-${trackIndex}`);
    }
    if (tailSegments.filter(segment => !state.ready.has(segment.index)).length < unfinishedTailCount && tailSources.size > 0) {
      for (const sourceId of tailSources) {
        if (sourceState.get(sourceId)?.source.complete !== true) unmappedSources.add(sourceId);
      }
    }

    for (const segment of tailSegments) {
      if (state.ready.has(segment.index)) continue;
      const exactInputs = Array.isArray(segment.sourceInputs) ? segment.sourceInputs : null;
      for (const sourceId of tailSources) {
        const source = sourceState.get(sourceId);
        if (!source) return { reason: "source-measurement-unavailable",
          unavailableSource: { sourceId, trackId: state.track.id, segmentIndex: segment.index, phase: "tail" } };
        if (source.source.complete === true) {
          if (!completeSources.has(sourceId)) stock?.push({ sourceId, skipped: "complete" });
          completeSources.add(sourceId);
          continue;
        }
        const ranges = exactInputs === null ? null : inputRangesOf(exactInputs, sourceId);
        if (ranges === null || ranges.some(range => range.end > source.source.fileLength) ||
            !Number.isSafeInteger(source.source.pieceLength) || source.source.pieceLength <= 0 ||
            !Number.isSafeInteger(source.source.fileOffset) || !Number.isSafeInteger(source.source.fileLength) ||
            source.source.fileLength <= 0) {
          unmappedSources.add(sourceId);
          continue;
        }
        let requests = pieceRequests.get(sourceId);
        if (!requests) {
          requests = new Map();
          pieceRequests.set(sourceId, requests);
        }
        for (const range of ranges) {
          for (const piece of sourcePiecesFor([range], source.source)) {
            const first = Math.floor((source.source.fileOffset + piece.start) / source.source.pieceLength);
            const last = Math.ceil((source.source.fileOffset + piece.end) / source.source.pieceLength) - 1;
            for (let pieceIndex = first; pieceIndex <= last; pieceIndex += 1) {
              const start = Math.max(0, pieceIndex * source.source.pieceLength - source.source.fileOffset);
              const end = Math.min(source.source.fileLength, (pieceIndex + 1) * source.source.pieceLength - source.source.fileOffset);
              if (!(end > start)) continue;
              const current = requests.get(pieceIndex);
              const deadlineSeconds = segment.endSeconds;
              if (!current || deadlineSeconds < current.deadlineSeconds) {
                requests.set(pieceIndex, { sourceId, pieceIndex, start, end, deadlineSeconds,
                  trackIndex, segmentIndex: segment.index, addressed: true });
              }
            }
          }
        }
      }
    }
  }

  // A partially mapped source falls back as a whole to density estimation so
  // exact pieces and guessed bytes cannot both charge the same suffix work.
  for (const sourceId of unmappedSources) pieceRequests.delete(sourceId);
  const requests = [...pieceRequests.values()].flatMap(byPiece => [...byPiece.values()])
    .sort((left, right) => left.deadlineSeconds - right.deadlineSeconds ||
      left.sourceId.localeCompare(right.sourceId) || left.pieceIndex - right.pieceIndex);
  let tailLatestArrival = 0;
  const stockBySource = new Map();
  for (const request of requests) {
    const source = sourceState.get(request.sourceId);
    const { service } = source;
    const piece = { start: request.start, end: request.end };
    const coverage = sourceByteCoverage.get(request.sourceId) ?? [];
    const missing = uncoveredIntervals(piece, coverage);
    const heldRanges = numericCoverage((Array.isArray(source.source.residence) ? source.source.residence : [])
      .filter(range => range?.location !== "missing" &&
      Number.isFinite(range?.start) && Number.isFinite(range?.end) && range.end > range.start));
    const heldBytes = heldRanges.reduce((sum, range) => sum + Math.max(0,
      Math.min(piece.end, range.end) - Math.max(piece.start, range.start)), 0);
    const plan = { finish: 0 };
    let arrivalAt = latestArrival(piece, sourceArrivals.get(request.sourceId), plan);
    let sourcePlanned = arrivalAt > 0 && plan.finish >= arrivalAt;
    const rate = service.tailRate ?? service.rate;
    if (missing.length > 0) {
      if (!rate || !(rate.rateAt(0) > 0)) return { reason: rate ? "service-not-advancing" : "download-rate-unavailable",
        unavailableSource: { sourceId: request.sourceId, pieceIndex: request.pieceIndex,
          estimatedBytes: missing.reduce((sum, range) => sum + range.end - range.start, 0), phase: "tail" } };
      const missingBytes = missing.reduce((sum, range) => sum + range.end - range.start, 0);
      arrivalAt = rate.finish(missingBytes, Math.max(service.finish, arrivalAt));
      sourcePlanned = arrivalAt > 0 && plan.finish >= arrivalAt;
      service.finish = arrivalAt;
      const arrival = { start: piece.start, end: piece.end, begin: arrivalAt, finish: arrivalAt };
      sourceByteCoverage.set(request.sourceId, withCoverage(coverage, arrival));
      sourceArrivals.set(request.sourceId, withArrival(sourceArrivals.get(request.sourceId) ?? [], arrival));
    } else {
      service.finish = Math.max(service.finish, arrivalAt);
    }
    tailLatestArrival = Math.max(tailLatestArrival, arrivalAt);
    const ahead = Math.max(0, request.deadlineSeconds - position);
    constrain(arrivalAt - Math.max(0, ahead - reserve), "source", request.trackIndex, request.segmentIndex,
      arrivalAt, ahead, true, arrivalAt, sourcePlanned);
    const pieceStock = { sourceId: request.sourceId, pieceIndex: request.pieceIndex,
      start: request.start, end: request.end, deadlineSeconds: request.deadlineSeconds,
      addressed: true, totalBytes: request.end - request.start,
      missingBytes: Math.max(0, request.end - request.start - heldBytes),
      planned: missing.length === 0 && sourcePlanned,
      bytesPerSecond: rate?.rateAt(0) ?? 0, finish: arrivalAt };
    cushionStock?.push(pieceStock);
    let sourceStock = stockBySource.get(request.sourceId);
    if (!sourceStock) {
      sourceStock = { sourceId: request.sourceId, addressed: true, uniquePieces: 0,
        start: request.start, end: request.end, earliestDeadlineSeconds: request.deadlineSeconds,
        latestDeadlineSeconds: request.deadlineSeconds, totalBytes: 0, missingBytes: 0,
        bytesPerSecond: pieceStock.bytesPerSecond, finish: 0 };
      stockBySource.set(request.sourceId, sourceStock);
    }
    sourceStock.uniquePieces += 1;
    sourceStock.start = Math.min(sourceStock.start, request.start);
    sourceStock.end = Math.max(sourceStock.end, request.end);
    sourceStock.earliestDeadlineSeconds = Math.min(sourceStock.earliestDeadlineSeconds, request.deadlineSeconds);
    sourceStock.latestDeadlineSeconds = Math.max(sourceStock.latestDeadlineSeconds, request.deadlineSeconds);
    sourceStock.totalBytes += pieceStock.totalBytes;
    sourceStock.missingBytes += pieceStock.missingBytes;
    sourceStock.finish = Math.max(sourceStock.finish, arrivalAt);
  }

  stock?.push(...stockBySource.values());

  return { latestArrival: tailLatestArrival, referencedSources, unmappedSources, unmappedTracks };
}

/**
 * What each track's tail costs to produce and weighs to transfer, before any of
 * it is transferred: when its production starts and ends and its bits from the
 * first media second the page lacks. Read before the transfers are scheduled so
 * that the tail's merged part can join the same schedule.
 *
 * @returns {{ tailStart: number, rows: object[], latestTrackFinish: number, earliestTrackStart: number }
 *   | { reason: string, unavailableRun?: object } | null} Null when the tail starts nowhere.
 */
function tailWorkOf({ trackState, runFacts, sourceState, duration, trackFinish, position, buffered }) {
  const tailStart = Math.max(position, ...trackState.map(state => state.tailStartSeconds));
  if (!Number.isFinite(tailStart)) return null;
  const rows = [];
  let latestTrackFinish = 0;
  let earliestTrackStart = Number.POSITIVE_INFINITY;
  for (let trackIndex = 0; trackIndex < trackState.length; trackIndex += 1) {
    const state = trackState[trackIndex];
    const end = state.tailEndSeconds;
    const seconds = Math.max(0, end - tailStart);
    if (!(seconds > 0)) continue;
    const track = state.track;
    const segment = state.segments.at(-1) ?? { index: 0 };
    const remaining = seconds * state.tailWorkFraction;
    const work = Math.max(0, remaining - numericCoverage((track.processingRanges ?? [])
      .filter(range => Number.isFinite(range?.start) && Number.isFinite(range?.end))
      .map(range => ({ start: Math.max(tailStart, range.start), end: Math.min(end, range.end) }))
      .filter(range => range.end > range.start)).reduce((sum, range) => sum + range.end - range.start, 0));
    const processing = state.curve;
    if (work > 0 && !processing) return { reason: "encode-rate-unavailable" };
    let productionStart = trackFinish[trackIndex];
    if (work > 0) {
      const cost = tailRunsCost({ state, facts: runFacts[trackIndex], sourceState, duration, tailStart, trackFinish: productionStart });
      if (cost.reason) {
        return { reason: cost.reason, unavailableRun: { trackId: track.id, segmentIndex: cost.segmentIndex,
          ...(cost.term ? { term: cost.term } : {}) } };
      }
      productionStart = cost.productionStartAt;
    }
    const finishedAt = work > 0 ? processing.finish(work, productionStart) : trackFinish[trackIndex];
    if (work > 0) earliestTrackStart = Math.min(earliestTrackStart, productionStart);
    latestTrackFinish = Math.max(latestTrackFinish, finishedAt);
    const deliveryStartSeconds = Math.max(tailStart, position + buffered);
    rows.push({ trackIndex, state, end, segmentIndex: segment.index, productionStart, finishedAt,
      deliveryStartSeconds, bits: Math.max(0, state.bitsPerMediaSecond) * Math.max(0, end - deliveryStartSeconds) });
  }
  return { tailStart, rows, latestTrackFinish, earliestTrackStart };
}

/**
 * Estimate the suffix after the exact near window. Mapped tail source ranges
 * receive individual piece deadlines; missing ranges retain the aggregate
 * density estimate, which is explicitly unaddressed. Processing and delivery
 * remain duration-level estimates. The schedule is conditional on measured
 * services continuing and does not claim exact frame timing.
 *
 * @returns {{ reason: string, unavailableSource?: object, unavailableRun?: object } | null} Why there is no answer, or null.
 */
function scheduleTail({ trackState, sourceState, sourceByteCoverage, sourceArrivals, tailWork, tailMerge, tailDoneAt,
  link, position, reserve, transferFinish, pageFreeAt, constrain, duration, stock = null, cushionStock = null }) {
  if (!tailWork) return null;
  const { tailStart } = tailWork;
  const exactSources = scheduleTailSourceRanges({ trackState, sourceState, sourceByteCoverage, sourceArrivals,
    position, reserve, constrain, stock, cushionStock });
  if (exactSources?.reason) return exactSources;
  let sourceArrivalAt = exactSources?.latestArrival ?? 0;
  const sourceDurations = new Map();
  for (const state of trackState) {
    const seconds = Math.max(0, state.tailEndSeconds - tailStart) * state.tailWorkFraction;
    if (!(seconds > 0)) {
      stock?.push({ track: state.track.id, skipped: "no-work", tailStart, tailEnd: state.tailEndSeconds,
        workFraction: state.tailWorkFraction, tailSegments: state.tailSegmentCount });
      continue;
    }
    const sourceIds = new Set([...(state.track.sourceIds ?? []), ...(state.track.tailSegments ?? [])
      .filter(segment => segment.startSeconds < state.tailEndSeconds)
      .flatMap(segment => (segment.sourceInputs ?? []).map(item => item.sourceId))]);
    for (const sourceId of sourceIds) {
      if (exactSources?.referencedSources.has(sourceId) && !exactSources.unmappedSources.has(sourceId)) continue;
      sourceDurations.set(sourceId, Math.max(sourceDurations.get(sourceId) ?? 0, seconds));
    }
  }

  for (const [sourceId, seconds] of sourceDurations) {
    const source = sourceState.get(sourceId);
    if (!source) return { reason: "source-measurement-unavailable" };
    if (source.source.complete === true) {
      stock?.push({ sourceId, skipped: "complete" });
      continue;
    }
    // Held means on this proxy now, in the bytes of the film after the near
    // window: the window's own bytes are counted above, and its planned
    // arrivals counted again as held took 117 s of film off a 90-minute tail.
    // Where those bytes begin is placed by the density the tail is priced at.
    // Neither the torrent thread's plan nor the bytes the window reads are
    // that place: both can reach the end of the file — a copied Matroska file
    // reads its index there — and the whole of Despicable Me 3 then counted
    // as held (Home Assistant 2026-10-26, torrent-tv/meta#239).
    const fileLength = Number(source.source.fileLength);
    const windowEnd = fileLength > 0 && duration > 0
      ? Math.min(fileLength, Math.max(0, fileLength * tailStart / duration)) : 0;
    const bytes = estimateUnmappedSourceBytes(source.source, seconds, duration,
      heldBeyond(source.source.residence, windowEnd), windowEnd);
    if (bytes === null) return { reason: "source-measurement-unavailable",
      unavailableSource: { sourceId, phase: "tail" } };
    if (!(bytes > 0)) {
      stock?.push({ sourceId, skipped: "held", seconds, windowEnd });
      continue;
    }
    const { service } = source;
    const rate = service.tailRate ?? service.rate;
    if (!rate || !(rate.rateAt(0) > 0)) {
      return { reason: rate ? "service-not-advancing" : "download-rate-unavailable",
        unavailableSource: { sourceId, estimatedBytes: bytes, phase: "tail" } };
    }
    service.finish = rate.finish(bytes, service.finish);
    sourceArrivalAt = Math.max(sourceArrivalAt, service.finish);
    // What this stretch weighs and what it still lacks: the stock the start
    // asks to hold is read from these once the start's delay is known.
    const sourceStock = { sourceId, seconds, windowEnd, addressed: false, estimatedAddress: "file-density",
      totalBytes: estimateUnmappedSourceBytes(source.source, seconds, duration, []) ?? bytes,
      missingBytes: bytes, bytesPerSecond: rate.rateAt(0), finish: service.finish };
    stock?.push(sourceStock);
    cushionStock?.push(sourceStock);
    const state = trackState.find(candidate => candidate.track.sourceIds?.includes(sourceId));
    const index = state?.segments.at(-1)?.index ?? 0;
    const ahead = Math.max(0, (state?.tailEndSeconds ?? tailStart) - position);
    constrain(service.finish - Math.max(0, ahead - reserve), "source", trackState.indexOf(state), index,
      service.finish, ahead, true, service.finish, false);
  }

  if (tailWork.reason) return { reason: tailWork.reason, ...(tailWork.unavailableRun ? { unavailableRun: tailWork.unavailableRun } : {}) };
  for (const { trackIndex, end, segmentIndex, finishedAt } of tailWork.rows) {
    const ahead = Math.max(0, end - position);
    constrain(finishedAt - Math.max(0, ahead - reserve), "production", trackIndex, segmentIndex,
      finishedAt, ahead, sourceArrivalAt > 0, sourceArrivalAt, false);
  }

  const outputBits = tailMerge.reduce((sum, row) => sum + row.mergedBits + row.gatedBits, 0);
  if (outputBits > 0) {
    const end = Math.max(...trackState.map(state => state.tailEndSeconds));
    // Production and transfer are tandem services. Starting the link only
    // after the last track finishes charges both complete workloads in series.
    // The fluid suffix is bounded by the later service completion, with the
    // link queue beginning no earlier than the first produced output. What the
    // schedule carries as tail jobs (`tailMerge`, up to the page's forward
    // limit) is done at the last of their completions; the rest is gated, not
    // asked for until playback advances, and follows the schedule's last delivery.
    const deliveryStart = Math.max(transferFinish, Number.isFinite(tailWork.earliestTrackStart) ? tailWork.earliestTrackStart : 0);
    const gatedBits = tailMerge.reduce((sum, row) => sum + row.gatedBits, 0);
    const deliveryAt = link.finish(gatedBits, deliveryStart);
    // A stream's transfers and the page's processing of them alternate (the
    // next fragment is asked for once the last is buffered), so a measured
    // track is not in the page before its own bits at the full link rate plus
    // its own processing. The page processes every track's suffix on one
    // queue: not before the near window's processing is done nor before the
    // suffix's first delivery, and it takes the sum of every track's
    // processing.
    const measuredBits = tailMerge.filter(({ state }) => Number.isFinite(state.browser.secondsPerByte));
    const trackDoneAt = measuredBits.reduce((latest, { state, gatedBits: bits }) =>
      Math.max(latest, link.finish(bits, deliveryStart) + bits / 8 * state.browser.secondsPerByte), 0);
    const pageDoneAt = measuredBits.length === 0 ? 0 : measuredBits.reduce((done, { state, gatedBits: bits }) =>
      done + bits / 8 * state.browser.secondsPerByte, Math.max(deliveryStart, pageFreeAt));
    const completedAt = Math.max(tailWork.latestTrackFinish, deliveryAt, trackDoneAt, pageDoneAt, tailDoneAt);
    const ahead = Math.max(0, end - position);
    constrain(completedAt - Math.max(0, ahead - reserve), "delivery", 0,
      trackState[0]?.segments.at(-1)?.index ?? 0, completedAt, ahead, false, sourceArrivalAt, false);
  }
  return { unmappedSources: exactSources?.unmappedSources ?? new Set(),
    unmappedTracks: exactSources?.unmappedTracks ?? new Set() };
}

/** The terms of a piece that starts no run: nothing was charged. */
const NO_RUN_TERMS = Object.freeze({ state: null, admissionAt: null, headerCopySeconds: null, openSeconds: 0,
  stretchCopySeconds: null });

/** The copy of a run cannot be split: the container's layout is not known. */
const NO_COPY_SPLIT = Object.freeze({ reason: "copy-service-unavailable", term: "header-bytes" });

const INPUT_PATHS = new Set(["packets", "original-copy", "original-file"]);

/**
 * What a track states of its runs and of its output's input, checked where it
 * enters: a term that is not a usable number is unknown (null), never 0.
 *
 * @param {object} track
 * @returns {{ openSeconds: number | null, runs: object[], input: object }}
 */
function runFactsOf(track) {
  const input = track.input ?? {};
  const known = value => Number.isFinite(value) && value >= 0 ? value : null;
  const positive = value => Number.isFinite(value) && value > 0 ? value : null;
  const spans = list => (Array.isArray(list) ? list : []).filter(span => Number.isFinite(span?.start) && span.end > span.start);
  return { openSeconds: known(track.openSeconds), runs: spans(track.runs),
    input: { path: INPUT_PATHS.has(input.path) ? input.path : null,
      copySplitAt: typeof input.copySplitAt === "function" ? input.copySplitAt : null,
      copyBytesPerSecond: positive(input.copyBytesPerSecond), stretchBytes: positive(input.stretchBytes),
      prepared: spans(input.prepared), pendingMemory: spans(input.pendingMemory) } };
}

/**
 * The bytes of the original file a piece's run copies: the ranges its source
 * inputs name, or the estimate where they are not mapped.
 *
 * @param {{ sourceInputs?: Array<{ ranges: Array<{ start: number, end: number }> }> }} segment
 * @param {Map<string, number>} estimatedSourceBytes
 * @returns {number}
 */
function sourceBytesOf(segment, estimatedSourceBytes) {
  let bytes = 0;
  if (Array.isArray(segment.sourceInputs)) {
    for (const input of segment.sourceInputs) {
      for (const range of Array.isArray(input?.ranges) ? input.ranges : []) {
        if (Number.isFinite(range?.start) && Number.isFinite(range?.end)) bytes += Math.max(0, range.end - range.start);
      }
    }
  } else {
    for (const estimated of estimatedSourceBytes.values()) bytes += estimated;
  }
  return bytes;
}

/**
 * The bytes of each source a piece reads, inclusive: every range its source
 * inputs name, as stated, or, where none are mapped, the range its media times
 * give at the file's density. Never reduced to one range: the ranges registered
 * for a piece include the container's common ranges, whose hull is the whole
 * file (torrent-tv/meta#259). Used to ask where a run's stretch lies, never as
 * bytes held or arrived.
 *
 * @param {object} piece
 * @param {string[]} sourceIds - The track's sources.
 * @param {Map<string, { source: object }>} sourceState
 * @param {number} duration
 * @returns {Map<string, Array<[number, number]>>}
 */
function pieceSourceRanges(piece, sourceIds, sourceState, duration) {
  const ranges = new Map();
  const add = (sourceId, first, last) => {
    const known = ranges.get(sourceId);
    if (known) known.push([first, last]);
    else ranges.set(sourceId, [[first, last]]);
  };
  if (Array.isArray(piece.sourceInputs)) {
    for (const input of piece.sourceInputs) {
      for (const range of Array.isArray(input?.ranges) ? input.ranges : []) {
        if (Number.isFinite(range?.start) && Number.isFinite(range?.end) && range.end > range.start) {
          add(input.sourceId, range.start, range.end - 1);
        }
      }
    }
  } else {
    for (const sourceId of sourceIds ?? []) {
      const source = sourceState.get(sourceId)?.source;
      const range = source ? estimatedSourceRange(source, piece.startSeconds, piece.endSeconds, duration) : null;
      if (range) add(sourceId, range.first, range.last);
    }
  }
  return ranges;
}

/**
 * How the copy of a run over these pieces divides at its answer, asked of the
 * input for the run's own bytes, or null where that is not known. One entry
 * for each range of each piece: the input unites them with the container's
 * common ranges, which it owns (design section 7).
 *
 * @param {{ copySplitAt: Function }} input
 * @param {object[]} pieces - The run's pieces and those its stretch passes over.
 * @param {(piece: object) => Map<string, Array<[number, number]>>} rangesOf
 * @returns {{ headerBytes: number, deferredBytes: number } | null}
 */
function splitOfRun(input, pieces, rangesOf) {
  const entries = [];
  for (const piece of pieces) {
    for (const [sourceId, ranges] of rangesOf(piece)) {
      for (const [first, last] of ranges) entries.push({ sourceId, first, last });
    }
  }
  if (entries.length === 0) return null;
  const split = input.copySplitAt(entries);
  return Number.isFinite(split?.headerBytes) && Number.isFinite(split?.deferredBytes) ? split : null;
}

/**
 * When the run that makes a piece starts to produce it, and what that run
 * charged: the answer for a piece of a live run, a prepared stretch, or a run
 * to be admitted, or the reason it cannot be said.
 *
 * @param {object} params
 * @param {object[]} params.jobs - Every piece still to make, in media order.
 * @param {number} params.position - The piece's place in `jobs`.
 * @param {ReturnType<typeof runFactsOf>} params.facts - Its track's runs and input.
 * @param {{ prepared: object | null, terms: object | null }} params.cursor - The prepared stretch the track last used.
 * @param {number} params.trackFinish - When the track's previous piece is made.
 * @param {(piece: object) => Map<string, Array<[number, number]>>} params.rangesOf - The bytes of each source a piece reads.
 * @param {object[]} params.trackPieces - The track's pieces of the near window, those the page holds and those made included.
 * @returns {{ productionStartAt: number, terms: object } | { reason: string, term?: string }}
 */
function startOfRun({ jobs, position, facts, cursor, trackFinish, rangesOf, trackPieces }) {
  const job = jobs[position];
  const { input, openSeconds } = facts;
  const at = job.segment.startSeconds;
  const holds = span => at >= span.start && at < span.end;
  const free = Math.max(trackFinish, job.sourceArrivalAt);
  // A later piece of a run already scheduled: it pays nothing more.
  if (job.stretch) return { productionStartAt: free, terms: job.stretch };
  const live = facts.runs.find(holds);
  if (live) {
    if (live.state === "stopped") return { reason: "encoder-run-stopped" };
    if (!Number.isFinite(live.openingRemainingSeconds)) return { reason: "run-open-unavailable" };
    if (!Number.isFinite(live.copyRemainingSeconds)) return { reason: "copy-service-unavailable" };
    return { productionStartAt: Math.max(free, live.openingRemainingSeconds, live.copyRemainingSeconds),
      terms: { state: "live", admissionAt: null, headerCopySeconds: 0, openSeconds: live.openingRemainingSeconds,
        stretchCopySeconds: live.copyRemainingSeconds } };
  }
  const prepared = input.prepared.find(holds);
  if (prepared) {
    if (cursor.prepared === prepared) return { productionStartAt: free, terms: cursor.terms };
    if (openSeconds === null) return { reason: "run-open-unavailable" };
    if (!Number.isFinite(prepared.copyRemainingSeconds)) return { reason: "copy-service-unavailable" };
    const terms = { state: "prepared", admissionAt: null, headerCopySeconds: 0, openSeconds,
      stretchCopySeconds: prepared.copyRemainingSeconds };
    cursor.prepared = prepared;
    cursor.terms = terms;
    // The run spawns once its piece's input is here; the opening and the copy
    // that remains run side by side.
    return { productionStartAt: Math.max(free + openSeconds, prepared.copyRemainingSeconds), terms };
  }
  if (input.pendingMemory.some(holds)) return { reason: "encoder-memory-admission-pending" };
  if (input.path === null) return { reason: "encoder-input-path-unknown" };
  if (openSeconds === null) return { reason: "run-open-unavailable" };
  const copied = input.path === "original-copy";
  if (copied && input.copyBytesPerSecond === null) return { reason: "copy-service-unavailable" };
  if (copied && input.copySplitAt === null) return NO_COPY_SPLIT;
  // A new run, admitted when its piece's bytes are held and the track is free.
  // Its stretch: the pieces after it whose bytes are held by then, within the
  // stretch bound; a packet run has no end, and with no bound known the run
  // holds one piece, as `EncodeInputs` gives it.
  const admitAt = free;
  const terms = { state: "new", admissionAt: admitAt, headerCopySeconds: 0, openSeconds, stretchCopySeconds: 0 };
  const limit = input.path === "packets" ? Number.POSITIVE_INFINITY : input.stretchBytes;
  let stretchBytes = job.copyBytes;
  const pieces = [job.segment];
  for (let next = position + 1; limit !== null && next < jobs.length; next += 1) {
    const candidate = jobs[next];
    if (candidate.trackIndex !== job.trackIndex || candidate.produced || candidate.encodeWork === 0) continue;
    const start = candidate.segment.startSeconds;
    const placed = span => start >= span.start && start < span.end;
    if (candidate.sourceArrivalAt > admitAt || stretchBytes + candidate.copyBytes > limit ||
      facts.runs.some(placed) || input.prepared.some(placed) || input.pendingMemory.some(placed)) break;
    candidate.stretch = terms;
    stretchBytes += candidate.copyBytes;
    pieces.push(candidate.segment);
  }
  if (copied) {
    // Every range but the largest is copied before the answer; the largest, the
    // stretch of film, while the run opens: split for this run's own bytes,
    // which the container's common ranges can touch or leave out.
    const split = splitOfRun(input, [...pieces, ...passedOver(pieces, trackPieces)], rangesOf);
    if (!split) return NO_COPY_SPLIT;
    terms.headerCopySeconds = split.headerBytes / input.copyBytesPerSecond;
    terms.stretchCopySeconds = split.deferredBytes / input.copyBytesPerSecond;
  }
  return { productionStartAt: admitAt + terms.headerCopySeconds + Math.max(openSeconds, terms.stretchCopySeconds), terms };
}

/**
 * The pieces a run's stretch passes over: those of `candidates` between the
 * run's first piece and its last that the run does not hold itself. In the
 * tail they are pieces made, with no work, or held by a live run; the near
 * window's run stops at a live piece still to make, so there they are only
 * made or with no work. The stretch is one range, so their bytes are the run's. `candidates`
 * is sorted by start, so only the range between the run's first and last
 * piece is scanned.
 *
 * @param {object[]} pieces - The run's pieces, in media order.
 * @param {object[] | undefined} candidates - The track's pieces, in media order.
 * @returns {object[]}
 */
function passedOver(pieces, candidates) {
  if (pieces.length < 2 || !candidates) return [];
  const from = pieces[0].startSeconds;
  const to = pieces.at(-1).startSeconds;
  let low = 0;
  let high = candidates.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (candidates[middle].startSeconds > from) high = middle;
    else low = middle + 1;
  }
  const passed = [];
  for (let at = low; at < candidates.length && candidates[at].startSeconds < to; at += 1) {
    if (!pieces.includes(candidates[at])) passed.push(candidates[at]);
  }
  return passed;
}

/**
 * When a track's tail is made ready to be encoded: after its previous
 * production, each run the tail needs, one after another, is admitted, copies
 * what is copied before its answer, and opens beside the copy of the rest of
 * its stretch. The runs are those a run of the near window would be: a piece
 * inside a live run is made by it, the others are cut into stretches by the
 * stretch bound (one piece each where none is known; a packet run has no end).
 *
 * @param {object} params
 * @param {object} params.state - The track's forecast state.
 * @param {ReturnType<typeof runFactsOf>} params.facts
 * @param {Map<string, { source: object }>} params.sourceState
 * @param {number} params.duration
 * @param {number} params.tailStart
 * @param {number} params.trackFinish - When the track's previous piece is made.
 * @returns {{ productionStartAt: number } | { reason: string, term?: string, segmentIndex: number | null }}
 */
function tailRunsCost({ state, facts, sourceState, duration, tailStart, trackFinish }) {
  const { input, openSeconds } = facts;
  const pieces = (state.track.tailSegments ?? []).filter(piece => piece.startSeconds < state.tailEndSeconds &&
    !state.ready.has(piece.index));
  const holds = (span, at) => at >= span.start && at < span.end;
  const first = pieces[0]?.startSeconds ?? tailStart - state.clockSeconds;
  const segmentIndex = pieces[0]?.index ?? null;
  const live = facts.runs.find(span => holds(span, first));
  let startAt = trackFinish;
  if (live) {
    if (live.state === "stopped") return { reason: "encoder-run-stopped", segmentIndex };
    if (!Number.isFinite(live.openingRemainingSeconds)) return { reason: "run-open-unavailable", segmentIndex };
    if (!Number.isFinite(live.copyRemainingSeconds)) return { reason: "copy-service-unavailable", segmentIndex };
    startAt = Math.max(startAt, live.openingRemainingSeconds, live.copyRemainingSeconds);
  }
  const outside = pieces.length > 0 ? pieces.filter(piece => !facts.runs.some(span => holds(span, piece.startSeconds)))
    : live ? [] : [{ startSeconds: first, endSeconds: state.tailEndSeconds, sourceInputs: null }];
  if (outside.length === 0) return { productionStartAt: startAt };
  if (input.path === null) return { reason: "encoder-input-path-unknown", segmentIndex };
  if (openSeconds === null) return { reason: "run-open-unavailable", segmentIndex };
  const copied = input.path === "original-copy";
  if (copied && input.copyBytesPerSecond === null) return { reason: "copy-service-unavailable", segmentIndex };
  if (copied && input.copySplitAt === null) return { ...NO_COPY_SPLIT, segmentIndex };
  // Bytes each piece copies: those its source inputs name; where none are
  // mapped, the file's density over the piece, shared by the pieces.
  const mapped = outside.map(piece => sourceBytesOf(piece, NO_SOURCE_BYTES));
  let bytes = mapped;
  if (input.path !== "packets" && mapped.every(value => value === 0)) {
    const seconds = Math.max(0, state.tailEndSeconds - tailStart) * state.tailWorkFraction;
    const estimated = (state.track.sourceIds ?? []).reduce((sum, sourceId) => sum +
      (sourceState.has(sourceId) ? estimateUnmappedSourceBytes(sourceState.get(sourceId).source, seconds, duration, []) ?? 0 : 0), 0);
    bytes = outside.map(() => estimated / outside.length);
  }
  const limit = input.path === "packets" ? Number.POSITIVE_INFINITY : input.stretchBytes;
  const runs = [];
  outside.forEach((piece, place) => {
    const current = runs.at(-1);
    if (current && limit !== null && current.bytes + bytes[place] <= limit) {
      current.bytes += bytes[place];
      current.pieces.push(piece);
    } else runs.push({ bytes: bytes[place], pieces: [piece] });
  });
  const rangesOf = piece => pieceSourceRanges(piece, state.track.sourceIds, sourceState, duration);
  for (const run of runs) {
    let header = 0;
    let stretch = 0;
    if (copied) {
      // Where the run lies decides which of the container's common ranges its
      // own range touches: asked for the run's own bytes, as a run of the near
      // window is. A run of unmapped pieces takes its range from the file's
      // density over its media times.
      const split = splitOfRun(input, [...run.pieces, ...passedOver(run.pieces, state.track.tailSegments)], rangesOf);
      if (!split) return { ...NO_COPY_SPLIT, segmentIndex: run.pieces[0].index ?? segmentIndex };
      header = split.headerBytes / input.copyBytesPerSecond;
      stretch = split.deferredBytes / input.copyBytesPerSecond;
    }
    startAt += header + Math.max(openSeconds, stretch);
  }
  return { productionStartAt: startAt };
}

/**
 * Seconds from `from` to `to`, or zero when `to` is not later.
 *
 * @param {import("./media-time.js").MediaTime} to
 * @param {import("./media-time.js").MediaTime} from
 * @returns {number}
 */
function secondsAhead(to, from) {
  return compare(to, from) > 0 ? toSeconds(subtract(to, from)) : 0;
}

/**
 * Served ranges of a piece on the page's clock, in the forecast's timescale.
 * Media Source drops coded frames that start before `appendWindowStart`, zero
 * unless a page sets it, so nothing before zero is held; a range is cut there.
 *
 * @param {{ timescale: bigint | null, ranges: Array<{ start: bigint, end: bigint, frame: bigint }> }
 *   | undefined | null} served
 * @param {import("./media-time.js").MediaTime} clock - In `unit`.
 * @param {bigint} unit
 * @returns {import("./media-time.js").MediaRange[] | undefined}
 */
function playerRanges(served, clock, unit) {
  if (served === undefined || served === null) {
    return undefined;
  }
  if (!served.timescale || !Array.isArray(served.ranges)) {
    // A piece whose coverage could not be read is not known to hold nothing.
    return undefined;
  }
  const zero = mediaTime(0n, unit);
  return joinedPiece(served).map(({ start, end, frame }) => ({
    start: latest(zero, add(rescale(start, unit), clock)),
    end: add(rescale(end, unit), clock),
    frame: rescale(frame, unit)
  })).filter(({ start, end }) => compare(end, start) > 0);
}

/**
 * A piece's intervals joined by the rule a browser applies to them. A piece is
 * appended whole, and joining is unchanged by moving every interval by one
 * clock offset, so this is done once per served piece, in its own ticks, and
 * kept with it.
 *
 * @type {WeakMap<object, import("./media-time.js").MediaRange[]>}
 */
const joinedPieces = new WeakMap();

function joinedPiece(served) {
  let joined = joinedPieces.get(served);
  if (!joined) {
    joined = [];
    for (const { start, end, frame } of served.ranges) {
      addMediaRange(joined, {
        start: mediaTime(start, served.timescale),
        end: mediaTime(end, served.timescale),
        frame: mediaTime(frame, served.timescale)
      });
    }
    joinedPieces.set(served, joined);
  }
  return joined;
}

/**
 * What the page reports holding, as every exact time the report can denote:
 * each edge widened by {@link REPORTED_TIME_ERROR}.
 *
 * The page does not report the frames behind a range, but what it holds is
 * pieces this proxy served. Gecko gives a merged interval the largest fuzz of
 * its parts (`Interval::Span`), so a held range is allowed at least the largest
 * `frame` of the read pieces lying inside it; a range holding none is allowed
 * nothing of its own and joins a neighbour only on the neighbour's allowance.
 *
 * @param {Array<{ start: import("./media-time.js").MediaTime, end: import("./media-time.js").MediaTime }>}
 *   ranges - As reported, converted exactly.
 * @param {Array<{ ranges?: import("./media-time.js").MediaRange[] }>} segments - The
 *   track's pieces on the page's clock.
 * @param {bigint} unit
 * @returns {import("./media-time.js").MediaRange[]}
 */
function heldRanges(ranges, segments, unit, position) {
  const pieces = segments.flatMap((segment) => segment.ranges ?? []);
  const zero = mediaTime(0n, unit);
  const error = rescale(REPORTED_TIME_ERROR, unit);
  const startTolerance = add(position, rescale(fromSeconds(PLAYER_SEEK_TOLERANCE_SECONDS), unit));
  const held = [];
  for (const range of ranges) {
    const reportedStart = rescale(range.start, unit);
    let start = latest(zero, subtract(reportedStart, error));
    if (compare(reportedStart, position) > 0 && compare(reportedStart, startTolerance) <= 0) {
      start = position;
    }
    const end = add(rescale(range.end, unit), error);
    const inside = pieces.filter((piece) => contains([{ start, end }], piece.start, piece.end));
    addMediaRange(held, { start, end, frame: latest(zero, ...inside.map(({ frame }) => frame)) });
  }
  return held;
}

/**
 * Include the first arriving range when its start is within the media
 * element's allowance for a seek target. This does not bridge later gaps.
 *
 * @param {import("./media-time.js").MediaRange[]} ranges
 * @param {import("./media-time.js").MediaTime} position
 * @param {bigint} unit
 * @returns {import("./media-time.js").MediaRange[]}
 */
function withSeekStartTolerance(ranges, position, unit) {
  const first = ranges.reduce((earliestRange, range) =>
    !earliestRange || compare(range.start, earliestRange.start) < 0 ? range : earliestRange, null);
  const toleranceEnd = add(position, rescale(fromSeconds(PLAYER_SEEK_TOLERANCE_SECONDS), unit));
  if (!first || compare(first.start, position) <= 0 || compare(first.start, toleranceEnd) > 0) {
    return ranges;
  }
  return ranges.map((range) => range === first ? { ...range, start: position } : range);
}

/**
 * The pieces of a track this forecast places in exact time: those still to
 * play (ending within the player's seek tolerance of `position`) that start
 * before `horizonEnd`, the first piece, every piece that has been read and
 * every piece that is made. A piece ending just before a seek target is kept
 * as a prerequisite because its media timestamps can extend past its nominal
 * playlist boundary. A piece that is none of these changes no near-window
 * answer: its source map may still contribute an intermediate tail deadline.
 * Its media ranges are not placed in the exact browser-time schedule, it is
 * not where the track starts, no unread near-window piece is placed by it
 * (only read pieces are), it lends no frame to what the page holds, and it has
 * no size to measure the output's rate by.
 *
 * @param {{ segments: object[], readySegmentIndices?: number[] }} track
 * @param {number} position - Seconds.
 * @param {number} [horizonEnd] - Seconds: where the near window ends.
 * @returns {object[]}
 */
function piecesThatMatter(track, position, horizonEnd = Number.POSITIVE_INFINITY) {
  const made = new Set(Array.isArray(track.readySegmentIndices) ? track.readySegmentIndices : []);
  const kept = track.segments.filter((segment) => segment?.index === 0 || segment?.mediaRanges !== undefined ||
    made.has(segment?.index) || (!(Number.isFinite(segment?.endSeconds) &&
      segment.endSeconds < position - PLAYER_SEEK_TOLERANCE_SECONDS) &&
      !(Number.isFinite(segment?.startSeconds) && segment.startSeconds >= horizonEnd)));
  return kept.length === track.segments.length ? track.segments : kept;
}

/**
 * The exact times of a piece's playlist edges, converted once per piece and
 * kept with it: the playlist's cut times do not change between polls, and
 * converting them again on every one was a fifth of the forecast's time.
 *
 * @type {WeakMap<object, { startSeconds: number, endSeconds: number, start: import("./media-time.js").MediaTime | null, end: import("./media-time.js").MediaTime | null }>}
 */
const exactBounds = new WeakMap();

function exactTimesOf(segment) {
  let bounds = exactBounds.get(segment);
  if (!bounds || bounds.startSeconds !== segment.startSeconds || bounds.endSeconds !== segment.endSeconds) {
    bounds = {
      startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds,
      start: Number.isFinite(segment.startSeconds) ? fromSeconds(segment.startSeconds) : null,
      end: Number.isFinite(segment.endSeconds) ? fromSeconds(segment.endSeconds) : null
    };
    exactBounds.set(segment, bounds);
  }
  return bounds;
}

/** The exact edges a piece carries from the forecast, or converts once. */
function timesOf(segment) {
  return segment.exact ?? exactTimesOf(segment);
}

/**
 * WHAT A TRACK'S PIECES GIVE THE FORECAST'S TIME, KEPT BETWEEN POLLS while
 * they are the same pieces. The forecast runs on every poll of a waiting
 * viewer, and gathering the edges of every remaining piece for the timescale,
 * then placing each on the page's clock, was about 3 s of the proxy's main
 * thread in r35's first 15 minutes on Home Assistant (torrent-tv/meta#178).
 * `track.geometry` is kept by whoever keeps the pieces; without it nothing is
 * kept, and the answer is the same either way: a placement is reused only for
 * pieces with the same edges and read ranges, the same timescale and the same
 * clock offset, so no time is rounded for the reuse. Only the times are kept: a
 * piece whose torrent inputs were told again is a new object with the same
 * times, and it is read with its inputs of this poll. In r37 most polls placed
 * every piece again, the MPEG-TS output having no read ranges to keep them by.
 *
 * @param {{ segments?: object[], geometry?: object }} track
 * @returns {bigint} The least timescale holding every edge and every served tick of its pieces.
 */
function timescaleOfPieces(track) {
  const segments = Array.isArray(track.segments) ? track.segments : [];
  const geometry = track.geometry;
  const changed = geometry ? piecesChanged(geometry.pieces, segments) : null;
  if (geometry && changed === null) return geometry.timescale;
  if (geometry) geometry.reason = changed;
  const distinct = new Set();
  for (const segment of segments) {
    if (segment.mediaRanges?.timescale) distinct.add(segment.mediaRanges.timescale);
    const { start, end } = exactTimesOf(segment);
    if (start) distinct.add(start.timescale);
    if (end) distinct.add(end.timescale);
  }
  const timescale = commonTimescale([...distinct].map((value) => mediaTime(0n, value)));
  if (geometry) {
    geometry.pieces = segments.map((segment) => ({ index: segment.index, startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds, mediaRanges: segment.mediaRanges }));
    geometry.timescale = timescale;
    geometry.placed = null;
  }
  return timescale;
}

/**
 * A track's pieces on the page's clock in `unit`: read pieces at their served
 * ranges, the others placed between them. The times are reused while the
 * pieces are those {@link timescaleOfPieces} last took and `unit` and `clock`
 * are the same; everything else of a piece is this poll's.
 *
 * @param {{ segments?: object[], geometry?: object }} track
 * @param {import("./media-time.js").MediaTime} clock - In `unit`.
 * @param {bigint} unit
 */
function placedPieces(track, clock, unit) {
  const geometry = track.geometry;
  const segments = Array.isArray(track.segments) ? track.segments : [];
  let times = geometry?.placed && geometry.placedUnit === unit && geometry.placedClock === clock.ticks ? geometry.placed : null;
  if (geometry) geometry.reason = times ? "kept" : !geometry.placed ? geometry.reason ?? "first" : geometry.placedUnit !== unit ? "timescale" : "clock";
  if (!times) {
    times = predictedMediaSegments(segments.map((segment) => ({
      ...segment, exact: exactTimesOf(segment), ranges: playerRanges(segment.mediaRanges, clock, unit)
    })), unit).map(({ exact, ranges }) => ({ exact, ranges }));
    if (geometry) Object.assign(geometry, { placed: times, placedUnit: unit, placedClock: clock.ticks });
  }
  return segments.map((segment, index) => ({ ...segment, exact: times[index].exact, ranges: times[index].ranges }));
}

/**
 * How `segments` differ from the pieces `kept` recorded, by the first field
 * their times come from that differs, or null when they are the same pieces.
 *
 * @returns {"first" | "count" | "index" | "edges" | "read ranges" | null}
 */
function piecesChanged(kept, segments) {
  if (!Array.isArray(kept)) return "first";
  if (kept.length !== segments.length) return "count";
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index], was = kept[index];
    if (segment.index !== was.index) return "index";
    if (segment.startSeconds !== was.startSeconds || segment.endSeconds !== was.endSeconds) return "edges";
    if (segment.mediaRanges !== was.mediaRanges) return "read ranges";
  }
  return null;
}

/**
 * `coverage` (sorted, joined; this forecast's own list) with `range` added in
 * place, as `numericCoverage` of the whole list would give it: found by halves,
 * joined with every neighbour it reaches or touches. Bytes held further on —
 * a piece of the file read for another viewer — sit after the place pieces are
 * added in media order, so adding only at the end did not hold.
 */
function withCoverage(coverage, range) {
  let low = 0, high = coverage.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (coverage[middle].end < range.start) low = middle + 1;
    else high = middle;
  }
  const joined = { start: range.start, end: range.end };
  let last = low;
  while (last < coverage.length && coverage[last].start <= joined.end) {
    joined.start = Math.min(joined.start, coverage[last].start);
    joined.end = Math.max(joined.end, coverage[last].end);
    last += 1;
  }
  coverage.splice(low, last - low, joined);
  return coverage;
}

/**
 * `arrivals` (this forecast's own list) with `range` indexed in place, as
 * `indexedArrivals` of every range added would give it: after the entries of
 * its start and end, with the largest end repaired up to the first entry that
 * already reaches it. The planned pieces sit near the file end, so tail pieces
 * land before them; indexing the whole list again for each was quadratic.
 */
export function withArrival(arrivals, range) {
  if (!(range.finish > 0)) return arrivals;
  let low = 0, high = arrivals.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const entry = arrivals[middle];
    if (entry.start < range.start || (entry.start === range.start && entry.end <= range.end)) low = middle + 1;
    else high = middle;
  }
  arrivals.splice(low, 0, { ...range, maximumEnd: Math.max(arrivals[low - 1]?.maximumEnd ?? 0, range.end) });
  for (let index = low + 1; index < arrivals.length && arrivals[index].maximumEnd < range.end; index++) {
    arrivals[index].maximumEnd = range.end;
  }
  return arrivals;
}

/** Coverage is joined once per resource, independently of arrival times. */
function numericCoverage(ranges) {
  const joined = [];
  for (const range of [...ranges].sort((left, right) => left.start - right.start || left.end - right.end)) {
    const previous = joined.at(-1);
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else joined.push({ start: range.start, end: range.end });
  }
  return joined;
}

/**
 * Bytes of a source per second of media: the one stated, else the file's length
 * over the film's duration; 0 when neither is known.
 *
 * @param {{ bytesPerMediaSecond?: number, fileLength?: number }} source
 * @param {number} durationSeconds
 * @returns {number}
 */
function sourceDensityOf(source, durationSeconds) {
  const fileLength = Number(source.fileLength);
  return Number(source.bytesPerMediaSecond) > 0 ? Number(source.bytesPerMediaSecond)
    : fileLength > 0 && durationSeconds > 0 ? fileLength / durationSeconds : 0;
}

/**
 * The range of a source that media seconds `fromSeconds` to `toSeconds` lie in
 * at the density the tail is priced at, inclusive. It places a run's stretch to
 * tell which of the container's common ranges it touches; the bytes in it are
 * not held, arrived or asked for.
 *
 * @param {{ bytesPerMediaSecond?: number, fileLength?: number }} source
 * @param {number} fromSeconds
 * @param {number} toSeconds
 * @param {number} durationSeconds
 * @returns {{ first: number, last: number } | null}
 */
function estimatedSourceRange(source, fromSeconds, toSeconds, durationSeconds) {
  const density = sourceDensityOf(source, durationSeconds);
  if (!(density > 0) || !(toSeconds > fromSeconds)) return null;
  const fileLength = Number(source.fileLength);
  const first = Math.floor(density * Math.max(0, fromSeconds));
  const last = Math.min(fileLength > 0 ? fileLength : Number.POSITIVE_INFINITY, Math.ceil(density * toSeconds)) - 1;
  return last >= first ? { first, last } : null;
}

/**
 * Estimate download work without claiming an address or held byte. The whole
 * file's measured density, reduced by the held fraction, prices unresolved
 * intervals and the aggregate suffix.
 */
function estimateUnmappedSourceBytes(source, mediaSeconds, durationSeconds, coverage = null, from = 0) {
  const fileLength = Number(source.fileLength);
  const density = sourceDensityOf(source, durationSeconds);
  if (!(density > 0) || !(mediaSeconds > 0)) return null;
  const heldRanges = coverage ?? source.residence;
  if (!(fileLength > 0) || !Array.isArray(heldRanges)) return density * mediaSeconds;
  const held = numericCoverage(heldRanges.filter(range =>
    range?.location !== "missing" && Number.isFinite(range?.start) && Number.isFinite(range?.end) &&
    range.end > range.start));
  const heldBytes = held.reduce((sum, range) => sum + range.end - range.start, 0);
  const span = Math.max(0, fileLength - Math.max(0, from));
  return span > 0 ? density * mediaSeconds * Math.max(0, Math.min(1, (span - heldBytes) / span)) : 0;
}

/** The held ranges past `from`, cut at it. */
function heldBeyond(ranges, from) {
  return (Array.isArray(ranges) ? ranges : [])
    .filter(range => range?.location !== "missing" && Number.isFinite(range?.start) && range.end > from)
    .map(range => ({ start: Math.max(from, range.start), end: range.end }));
}

/** Already held bytes have no arrival delay. Index future arrivals once. */
export function indexedArrivals(ranges) {
  let maximumEnd = 0;
  return ranges.filter(range => range.finish > 0)
    .sort((left, right) => left.start - right.start || left.end - right.end)
    .map(range => ({ ...range, maximumEnd: maximumEnd = Math.max(maximumEnd, range.end) }));
}

/**
 * When the last of an interval's bytes arrives, by the arrivals indexed; with
 * `plan`, the latest of those the torrent thread's queues gave is kept in it.
 *
 * @param {{ start: number, end: number }} interval
 * @param {Array<{ start: number, end: number, finish: number, maximumEnd: number, planned?: boolean }>} [ranges]
 * @param {{ finish: number } | null} [plan]
 * @returns {number}
 */
export function latestArrival(interval, ranges = [], plan = null) {
  let low = 0, high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle].maximumEnd <= interval.start) low = middle + 1;
    else high = middle;
  }
  let finish = 0;
  for (let index = low; index < ranges.length && ranges[index].start < interval.end; index++) {
    if (ranges[index].end > interval.start) {
      finish = Math.max(finish, ranges[index].finish);
      if (plan && ranges[index].planned) plan.finish = Math.max(plan.finish, ranges[index].finish);
    }
  }
  return finish;
}

/** A piece that reads no source byte still to arrive; never written to. */
const NO_SOURCE_BYTES = new Map();

/**
 * Whether the source named at `place` of a piece's sources — the track's own,
 * then those its inputs name — was named at an earlier place.
 */
function namedBefore(sourceId, place, trackSources, exactInputs) {
  for (let earlier = 0; earlier < place; earlier += 1) {
    const named = earlier < trackSources.length ? trackSources[earlier]
      : exactInputs[earlier - trackSources.length]?.sourceId;
    if (named === sourceId) return true;
  }
  return false;
}

/**
 * The byte ranges a piece reads of one source, in the order its inputs state
 * them, or null when an input of that source states none or one that is not a
 * non-empty run of whole bytes.
 */
function inputRangesOf(exactInputs, sourceId) {
  let ranges = null;
  for (const input of exactInputs) {
    if (input?.sourceId !== sourceId) continue;
    if (!Array.isArray(input.ranges) || input.ranges.length === 0) return null;
    for (const range of input.ranges) {
      if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
          range.start < 0 || range.end <= range.start) return null;
    }
    ranges = ranges === null ? input.ranges : ranges.concat(input.ranges);
  }
  return ranges;
}

/** Exact gaps in sorted disjoint numeric coverage, without per-range splitting. */
function uncoveredIntervals(interval, served) {
  let low = 0, high = served.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (served[middle].end <= interval.start) low = middle + 1;
    else high = middle;
  }
  const missing = [];
  let cursor = interval.start;
  for (let index = low; index < served.length && cursor < interval.end; index++) {
    const held = served[index];
    if (held.start >= interval.end) break;
    if (held.start > cursor) missing.push({ start: cursor, end: held.start });
    cursor = Math.max(cursor, held.end);
  }
  if (cursor < interval.end) missing.push({ start: cursor, end: interval.end });
  return missing;
}

/** Expand missing file bytes to the whole torrent pieces the reader must hold. */
function sourcePiecesFor(ranges, source) {
  const pieces = [];
  for (const range of ranges) {
    if (!(range.end > range.start)) continue;
    const first = Math.floor((source.fileOffset + range.start) / source.pieceLength);
    const last = Math.ceil((source.fileOffset + range.end) / source.pieceLength) - 1;
    for (let index = first; index <= last; index += 1) {
      const start = Math.max(0, index * source.pieceLength - source.fileOffset);
      const end = Math.min(source.fileLength, (index + 1) * source.pieceLength - source.fileOffset);
      if (end > start) pieces.push({ start, end });
    }
  }
  return numericCoverage(pieces);
}

/**
 * Ranges for pieces not read yet, placed in the clock of the pieces that were.
 * A cut time of the playlist is mapped linearly between the nearest measured
 * pieces around it, exactly, so neighbouring predictions share their boundary
 * and meet the measured pieces at their own edges. A predicted time is put on
 * the forecast's nearest tick; a measured edge is already one, so the
 * prediction still meets it exactly. A prediction says nothing about the frames
 * inside it, so its `frame` is zero.
 */
function predictedMediaSegments(segments, unit) {
  const zero = mediaTime(0n, unit);
  // In order of index, searched by halves: each unread piece looked through
  // every read one for its neighbours, a cost of pieces times read pieces.
  const anchors = segments.filter(({ ranges }) => ranges?.length > 0)
    .sort((left, right) => left.index - right.index);
  const firstAfter = (index) => {
    let low = 0, high = anchors.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (anchors[middle].index <= index) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return segments.map((segment) => {
    if (segment.ranges !== undefined) return segment;
    const times = timesOf(segment);
    if (anchors.length === 0) {
      return { ...segment, ranges: [{ start: rescale(times.start, unit), end: rescale(times.end, unit), frame: zero }] };
    }
    const after = firstAfter(segment.index);
    let before = after - 1;
    while (before >= 0 && anchors[before].index >= segment.index) before -= 1;
    const previous = before >= 0 ? anchors[before] : undefined;
    const next = anchors[after];
    const nominalLeft = previous ? timesOf(previous).end : timesOf(next).start;
    const actualLeft = previous?.ranges.at(-1).end ?? next.ranges[0].start;
    const nominalRight = next ? timesOf(next).start : nominalLeft;
    const actualRight = next?.ranges[0].start ?? actualLeft;
    const nominalSpan = subtract(nominalRight, nominalLeft);
    // `nearest(actualLeft + fromLeft * (actualRight - actualLeft) / nominalSpan)`
    // in ticks of `unit`, as one fraction: both actual edges are already whole
    // ticks of it, so only the scaled part is rounded, and no common
    // denominator is sought for every piece (most of the forecast's time).
    const actualSpan = actualRight.ticks - actualLeft.ticks;
    const place = (time) => {
      const fromLeft = subtract(time, nominalLeft);
      const [numerator, denominator] = nominalSpan.ticks > 0n
        ? [fromLeft.ticks * nominalSpan.timescale * actualSpan, fromLeft.timescale * nominalSpan.ticks]
        : [fromLeft.ticks * unit, fromLeft.timescale];
      return { ticks: actualLeft.ticks + roundedHalfUp(numerator, denominator), timescale: unit };
    };
    return { ...segment, ranges: [{ start: place(times.start), end: place(times.end), frame: zero }] };
  });
}

/** `numerator / denominator` to the nearest whole number, halves up, as `nearest` rounds; `denominator` positive. */
function roundedHalfUp(numerator, denominator) {
  const quotient = numerator / denominator;
  const floor = numerator - quotient * denominator < 0n ? quotient - 1n : quotient;
  return 2n * (numerator - floor * denominator) >= denominator ? floor + 1n : floor;
}

/**
 * @param {*} readings - A summary (`RateTrend.snapshot`) or the readings themselves.
 * @param {number} now
 * @param {"last" | "piece" | "time"} [weighting] - Which rate the readings
 *   stand for: the last one; work per working time where each reading is one
 *   piece of film; or quantity per wall time where each reading holds until
 *   the next.
 */
function rateCurve(readings, now, weighting = "last") {
  if (readings && Number.isFinite(readings.count) && readings.count > 0 &&
    Number.isFinite(readings.lastAt) && Number.isFinite(readings.lastValue) &&
    Number.isFinite(readings.meanValue) && Number.isFinite(readings.spanSeconds)) {
    return rateCurveFrom(readings, weighting);
  }
  const ordered = (Array.isArray(readings) ? readings : [])
    .filter((reading) => Number.isFinite(reading?.at) && Number.isFinite(reading?.value) && reading.value >= 0)
    .filter((reading) => reading.at <= now)
    .sort((left, right) => left.at - right.at)
    .filter((reading, index, all) => index === 0 || reading.at !== all[index - 1].at);
  if (ordered.length === 0) {
    return null;
  }

  return rateCurveFrom(summarizeRate(ordered), weighting);
}

function summarizeRate(readings) {
  const latest = readings.at(-1);
  const workKnown = readings.every(reading => Number.isFinite(reading.workSeconds) && reading.workSeconds > 0 &&
    Number.isFinite(reading.workingSeconds) && reading.workingSeconds > 0);
  const workSeconds = workKnown ? readings.reduce((sum, reading) => sum + reading.workSeconds, 0) : null;
  const workingSeconds = workKnown ? readings.reduce((sum, reading) => sum + reading.workingSeconds, 0) : null;
  let weighted = 0;
  for (let index = 0; index + 1 < readings.length; index += 1) {
    weighted += readings[index].value * (readings[index + 1].at - readings[index].at);
  }
  const spanMs = latest.at - readings[0].at;
  return {
    count: readings.length,
    lastAt: latest.at,
    lastValue: latest.value,
    meanValue: readings.reduce((sum, reading) => sum + reading.value, 0) / readings.length,
    // Equal-work summary for legacy readings without measured work quantities.
    harmonicValue: readings.some(reading => !(reading.value > 0)) ? 0
      : readings.length / readings.reduce((sum, reading) => sum + 1 / reading.value, 0),
    // Each reading holding until the next: quantity over the span.
    timeWeightedValue: spanMs > 0 ? weighted / spanMs : latest.value,
    spanSeconds: spanMs / 1000,
    ...(workKnown ? { workSeconds, workingSeconds, workRateValue: workSeconds / workingSeconds } : {})
  };
}

function rateCurveFrom(summary, weighting = "last") {
  // Conditional projection of the measured service. No exponential
  // relaxation, smoothing time, slope extrapolation or guessed recovery.
  // A new measurement changes the integral; polling does not change its rate.
  const value = weighting === "piece" && Number.isFinite(summary.workRateValue) ? summary.workRateValue
    : weighting === "piece" && Number.isFinite(summary.harmonicValue) ? summary.harmonicValue
    : weighting === "time" && Number.isFinite(summary.timeWeightedValue) ? summary.timeWeightedValue
      : summary.lastValue;
  const rate = Math.max(0, value);
  const workBy = (seconds) => rate * Math.max(0, seconds);
  return {
    rateAt: () => rate,
    workBy,
    finish: (work, startAt) => {
      const start = Math.max(0, startAt);
      return start + (work > 0 ? work / rate : 0);
    }
  };
}

function averageBitsPerMediaSecond(track, segments, ready) {
  let bits = 0;
  let mediaSeconds = 0;
  for (const segment of segments) {
    if (!ready.has(segment.index)) {
      continue;
    }
    const bytes = sizeOf(track.segmentSizesBytes, segment.index);
    const seconds = segment.endSeconds - segment.startSeconds;
    if (bytes > 0 && seconds > 0) {
      bits += bytes * 8;
      mediaSeconds += seconds;
    }
  }
  if (mediaSeconds > 0) {
    return bits / mediaSeconds;
  }
  return finiteNonNegative(track.bitsPerMediaSecond);
}

function finiteNonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function result(ready, delaySeconds, bufferedSeconds, reserveSeconds, neededSeconds, reason, preparedSegments,
  bufferedAtStartSeconds = null) {
  return {
    version: 1,
    ready,
    delaySeconds,
    bufferedSeconds,
    reserveSeconds,
    neededSeconds,
    reason,
    preparedSegments,
    bufferedAtStartSeconds
  };
}
