/**
 * @file Builders for the browser's request demand (torrent-tv/meta#259): the
 * `requestDemand` of a net report, the `requestDemand` input of the forecast,
 * and a wrapper that gives the forecast fixtures written before that input
 * existed an all-released demand, so their results do not change.
 *
 * Pure values only; nothing here starts a torrent.
 */

import { forecastRate, predictPlaybackReadiness } from "../../../services/viewer/playback-readiness.js";
import { fixtureClaimOf, unboundedMemory } from "./memory-facts.js";
import { COPY_RESOURCE } from "./run-facts.js";

/** The page's capture of the report: valid, one epoch, the current viewing. */
export const CAPTURE = Object.freeze({ validity: "valid", epoch: "page-one", generation: 0, revision: 1 });

/** The link of the stated scenarios: 80 bit/s, so 10 bytes take 1 s alone. */
export const LINK_80_BPS = Object.freeze({ finish: (bits, startAt) => startAt + bits / 80 });

/** A segment's file name as the proxy's fMP4 format names it. */
export function segmentPath(sessionId, index, query = "") {
  return `/transcode/${sessionId}/segment-${String(index).padStart(5, "0")}.mp4${query}`;
}

export function initPath(sessionId) { return `/transcode/${sessionId}/init.mp4`; }
export function playlistPath(sessionId) { return `/transcode/${sessionId}/index.m3u8`; }

/** An open or closed request as the page reports it (the `Request` of the wire contract). */
export function request(path, { method = "GET", attempt = 1, link = "media", releasedAgeMs = 1000,
  receivedBytes = 0, outcome, closedAgeMs } = {}) {
  const entry = { id: `${method} ${path} #${attempt}`, path, method, link, attempt, releasedAgeMs, receivedBytes };
  if (outcome) Object.assign(entry, { outcome, closedAgeMs: closedAgeMs ?? 0 });
  return entry;
}

/** What the page left out of its lists: nothing. */
export const NO_CUT = Object.freeze({ open: 0, closed: 0 });

/** A page's `requestDemand`; every field a scenario does not name is the idle default (nothing cut). */
export function demandReport({ open = [], closed = [], streams = {}, forwardLimitSeconds = 30,
  cut = NO_CUT, epoch = "page-one", snapshotAt = 1_000_000 } = {}) {
  return { available: true, epoch, snapshotAt, forwardLimitSeconds,
    streams: { video: null, audio: null, ...streams }, open, closed, cut: { ...cut } };
}

export function stream(state, sn = null, releasedAgeMs = null) { return { state, sn, releasedAgeMs }; }

/** The proxy's facts of an output that the demand reads: a retained init, no playlist bytes. */
export function outputFacts(sessionId, overrides = {}) {
  return { sessionId, initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 },
    playlistBytes: 0, ...overrides };
}

/** The player's seek tolerance and the report's time error, in seconds (the spec states both). */
const SEEK_TOLERANCE_SECONDS = 0.25;
const REPORTED_ERROR_SECONDS = 3e-6;

/**
 * What the forecast counts as held of a track, in seconds: the page's reported
 * ranges widened by the report's error (a range starting within the seek
 * tolerance after the position starts at the position), or, when the track
 * reports none, the buffered seconds ahead of the position.
 */
function heldRangesOf(track, positionSeconds, bufferedAheadSeconds) {
  if (!Array.isArray(track.clientRanges)) {
    return [{ start: positionSeconds, end: positionSeconds + bufferedAheadSeconds }];
  }
  return track.clientRanges.filter(range => range.end > range.start).map(range => {
    const reportedStart = range.start;
    let start = Math.max(0, reportedStart - REPORTED_ERROR_SECONDS);
    if (reportedStart > positionSeconds && reportedStart <= positionSeconds + SEEK_TOLERANCE_SECONDS) start = positionSeconds;
    return { start, end: range.end + REPORTED_ERROR_SECONDS };
  });
}

/**
 * The first segment of a track the forecast does not count as held: the one
 * its stream asks for next. A segment is held when it is past (ended before
 * the position, beyond the seek tolerance) or when its part still ahead lies
 * inside the held ranges. A segment ending at or before the position is never
 * the one asked for (hls.js asks for the fragment that contains the position). A segment without placed ranges (`mediaRanges`) is read by its
 * nominal bounds.
 */
export function nextRequiredIndex(track, positionSeconds, bufferedAheadSeconds) {
  const held = heldRangesOf(track, positionSeconds, bufferedAheadSeconds);
  const inside = (start, end) => held.some(range => range.start <= start && range.end >= end);
  const clock = Number.isFinite(track.clockOffsetSeconds) ? track.clockOffsetSeconds : 0;
  const placedRanges = segment => segment.mediaRanges?.ranges?.length > 0
    ? segment.mediaRanges.ranges.map(range => ({ start: Number(range.start) / Number(segment.mediaRanges.timescale) + clock,
      end: Number(range.end) / Number(segment.mediaRanges.timescale) + clock }))
    : [{ start: segment.startSeconds, end: segment.endSeconds }];
  // hls.js asks for the fragment that contains the position: a piece ending at or before it (within the
  // seek tolerance, or earlier) is not asked for, whatever the page holds.
  const segment = (Array.isArray(track.segments) ? track.segments : []).find(candidate =>
    candidate.endSeconds > positionSeconds && !placedRanges(candidate).every(range => range.end <= positionSeconds ||
      inside(Math.max(range.start, positionSeconds), range.end)));
  return segment ? segment.index : null;
}

/**
 * The forecast's `requestDemand` for a fixture in which every stream has its
 * next required fragment's request open since long before the snapshot, no
 * forward limit is stated (the whole tail stays gated, as before), and every
 * init is retained.
 */
export function releasedDemandOf(input) {
  const tracks = Array.isArray(input.tracks) ? input.tracks : [];
  const streams = {};
  const open = [];
  const outputs = tracks.map(track => outputFacts(`session-${track.id}`));
  tracks.forEach((track, index) => {
    const next = nextRequiredIndex(track, input.positionSeconds ?? 0, input.bufferedAheadSeconds ?? 0);
    if (next === null) return;
    const name = track.id === "audio" ? "audio" : "video";
    streams[name] = stream("FRAG_LOADING", next, 1000);
    open.push(request(segmentPath(outputs[index].sessionId, next)));
  });
  return { capture: CAPTURE, report: demandReport({ open, streams, forwardLimitSeconds: null, cut: { open: 0, closed: 0 } }),
    receivedAtAgeMs: 0, outputs };
}

/**
 * The resource facts of a fixture written before the forecast shared the
 * processor, the copy service and memory (torrent-tv/meta#257), where it states
 * none: capacity share 1, penalty 1 for every count, no background run, memory
 * without bound, the one copy resource, and for each track
 * - the scope of its readings: every track of the fixture that has readings
 *   (they were measured with the viewer's tracks running and nothing else), and
 * - the cost that gives, alone, the speed of its readings (`1 / speed`), so a
 *   track left running alone after the other ends is made at the speed the
 *   fixture states, as it was when each track had its own curve.
 * What a fixture states itself (`resources`, a track's `readingScope`,
 * `processor`, `input.copyResource`, `input.claimOf`, a run's or prepared stretch's `hold`) is kept.
 * A fixture that states no memory has none bound and nothing held ({@link unboundedMemory});
 * its input claims what its own `copySplitAt` says ({@link fixtureClaimOf}) and its runs and
 * prepared stretches name no hold.
 *
 * @param {object} input
 * @returns {object}
 */
export function withResourceFacts(input) {
  const tracks = Array.isArray(input.tracks) ? input.tracks : [];
  const named = tracks.map((track, index) => String(track.id ?? index));
  const speedOf = track => track.readings === undefined || track.readings === null ? null
    : forecastRate(track.readings, input.now, 0, "piece");
  const measured = named.filter((_, index) => speedOf(tracks[index]) !== null);
  return { ...input,
    resources: input.resources ?? {
      processor: { capacityShare: 1, capacityKnown: true, background: { outputs: [], costSecondsPerSecond: 0 },
        penalties: Array.from({ length: Math.max(1, tracks.length) }, (_, others) => ({ others, penalty: 1, measured: false })) },
      memory: unboundedMemory() },
    tracks: tracks.map((track, index) => {
      const speed = speedOf(track);
      return { ...track,
        readingScope: track.readingScope !== undefined ? track.readingScope
          : speed === null ? null : { outputs: measured },
        processor: track.processor ?? { costSecondsPerSecond: speed > 0 ? 1 / speed : null },
        ...(track.input ? { input: { ...track.input, copyResource: track.input.copyResource ?? COPY_RESOURCE,
          claimOf: track.input.claimOf ?? fixtureClaimOf(track.input),
          prepared: (track.input.prepared ?? []).map(stretch => ({ hold: null, ...stretch })),
          pendingMemory: (track.input.pendingMemory ?? []) } } : {}),
        ...(Array.isArray(track.runs) ? { runs: track.runs.map(run => ({ hold: null, ...run })) } : {}) };
    }) };
}

/**
 * `predictPlaybackReadiness` for a fixture that states no demand or resource
 * facts: it gets the all-released demand and the resource facts above.
 */
export function predictWithReleasedDemand(input = {}) {
  const stated = withResourceFacts(input);
  return predictPlaybackReadiness(input.requestDemand === undefined
    ? { ...stated, requestDemand: releasedDemandOf(stated) } : stated);
}
