/**
 * @file Builders for the browser's request demand (torrent-tv/meta#259): the
 * `requestDemand` of a net report, the `requestDemand` input of the forecast,
 * and a wrapper that gives the forecast fixtures written before that input
 * existed an all-released demand, so their results do not change.
 *
 * Pure values only; nothing here starts a torrent.
 */

import { predictPlaybackReadiness } from "../../../services/viewer/playback-readiness.js";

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
export const NO_CUT = Object.freeze({ open: 0, closed: 0, identity: false });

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
  return { capture: CAPTURE, report: demandReport({ open, streams, forwardLimitSeconds: null }),
    receivedAtAgeMs: 0, outputs };
}

/** `predictPlaybackReadiness` for a fixture that states no demand: it gets the all-released one. */
export function predictWithReleasedDemand(input = {}) {
  return predictPlaybackReadiness(input.requestDemand === undefined
    ? { ...input, requestDemand: releasedDemandOf(input) } : input);
}
