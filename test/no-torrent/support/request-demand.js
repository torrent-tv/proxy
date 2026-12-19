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

/** A page's `requestDemand`; every field a scenario does not name is the idle default. */
export function demandReport({ open = [], closed = [], streams = {}, forwardLimitSeconds = 30,
  truncated = false, epoch = "page-one", snapshotAt = 1_000_000 } = {}) {
  return { available: true, epoch, snapshotAt, forwardLimitSeconds,
    streams: { video: null, audio: null, ...streams }, open, closed, truncated };
}

export function stream(state, sn = null, releasedAgeMs = null) { return { state, sn, releasedAgeMs }; }

/** The proxy's facts of an output that the demand reads: a retained init, no playlist bytes. */
export function outputFacts(sessionId, overrides = {}) {
  return { sessionId, initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 },
    playlistBytes: 0, ...overrides };
}

/**
 * The first segment of a track the page does not hold and has not played: the
 * one its stream asks for next.
 */
function nextRequiredIndex(track, positionSeconds) {
  const held = track.clientRanges ?? [];
  const segment = (Array.isArray(track.segments) ? track.segments : []).find(({ startSeconds, endSeconds }) => endSeconds > positionSeconds &&
    !held.some(range => range.start <= startSeconds && range.end >= endSeconds));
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
    const next = nextRequiredIndex(track, input.positionSeconds ?? 0);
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
