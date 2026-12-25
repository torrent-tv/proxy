/**
 * @file The worked example of joint service observations (torrent-tv/meta#263, design section 9): a film of 40 s in
 * two required tracks, `video` pieces of 1,000,000 bytes and `audio` pieces of 100,000 bytes, three page reports and
 * two stretches of time between them, each with its own observations. Plain values; nothing here reaches a torrent.
 */

import { rateSummaryOf } from "../../../services/viewer/playback-readiness.js";
import { releasedDemandOf, stream } from "./request-demand.js";
import { unboundedMemory } from "./memory-facts.js";
import { COPY_RESOURCE } from "./run-facts.js";

/** The page clock's epoch of every report of the example. */
export const EPOCH = 1_700_000_000_000;

/** The reports: sent on the page's clock, received on the proxy's. */
export const CUTS = Object.freeze([
  Object.freeze({ clockEpoch: EPOCH, sentAt: 10_000, receivedAt: 510_000 }),
  Object.freeze({ clockEpoch: EPOCH, sentAt: 20_000, receivedAt: 520_050 }),
  Object.freeze({ clockEpoch: EPOCH, sentAt: 30_000, receivedAt: 530_020 })
]);

/** The services of the interval after the first report: what design section 9 calls window 1. */
export const OLDER = Object.freeze({ videoSpeed: 2, audioSpeed: 1, linkBitsPerSecond: 4e6, videoMs: 100, audioMs: 10 });
/** The services of the interval after the second report: window 2. */
export const NEWER = Object.freeze({ videoSpeed: 1, audioSpeed: 2.5, linkBitsPerSecond: 8e6, videoMs: 200, audioMs: 20 });

/** When each observation of the two intervals finished: proxy times of the encoders, page times of the others. */
const WHEN = [
  { video: 515_000, audio: 514_000, linkCompletedAt: 12_000, linkReadAt: 520_050, videoFragment: 15_000, audioFragment: 16_000 },
  { video: 525_000, audio: 524_000, linkCompletedAt: 22_000, linkReadAt: 530_020, videoFragment: 25_000, audioFragment: 26_000 }
];
/** The page's snapshot its samples' ages are counted from: the last report. */
const PAGE_SNAPSHOT = 30_000;
const SCOPE = Object.freeze(["video", "audio"]);

/** A reading of an encoder that made 4 s of film at `speed`, beside the encoders of `scope`. */
export function encoderReading(at, speed, scope = SCOPE) {
  return { at, speed, workSeconds: 4, workingSeconds: 4 / speed, scopeOutputs: [...scope] };
}

/** A reading of the viewer's link: the proxy read it at `at`, the page's transfer ended at `completedAt`. */
export function linkReading(at, bitsPerSecond, completedAt, clockEpoch = EPOCH) {
  return { at, value: bitsPerSecond, capture: { clockEpoch, completedAt, validity: "valid" } };
}

/**
 * One fragment the page processed for `ms` milliseconds, buffered at the page time `bufferedAt`: the parse and the one
 * append span those milliseconds without a gap.
 */
export function pageSample(fragmentId, bytes, bufferedAt, ms) {
  const age = PAGE_SNAPSHOT - bufferedAt;
  return { sample: { fragmentId, fragmentSequence: 0, partIndex: null, bytes,
    eventAgesMs: { loadEnd: age + ms, parseStart: age + ms, parseEnd: age + ms / 2, bufferingEnd: age } },
  append: { fragmentId, ageMs: age, executeMs: ms / 2 } };
}

const appendsOf = list => ({ media: { samples: list.map(item => item.append) } });

/** The input with the demand every stream has released, and the page's forward limit, which the forecast reads. */
function withDemand(input, forwardLimitSeconds) {
  const requestDemand = releasedDemandOf(input);
  return { ...input, requestDemand: { ...requestDemand,
    report: { ...requestDemand.report, forwardLimitSeconds } } };
}

/**
 * The forecast's input and the observations of the worked example.
 *
 * @param {object} [facts]
 * @param {object} [facts.older] - The services of the older interval.
 * @param {object} [facts.newer] - The services of the newer interval.
 * @param {number} [facts.audioPieces] - The soundtrack's pieces of 4 s; 10 by default.
 * @param {Array<{ start: number, end: number }> | null} [facts.held] - What the page holds of both tracks, in seconds.
 * @param {Array<{ start: number, end: number }> | null} [facts.soundtrackHeld] - What the page holds of the soundtrack
 *   alone, in seconds.
 * @param {Array<{ bufferedAt: number, ms: number }> | null} [facts.soundtrackFragments] - The soundtrack's processed
 *   fragments in place of one per interval: when each was buffered, on the page's clock, and its processing.
 * @param {string[]} [facts.scope] - The running set of the encoder readings and of each track's rate.
 * @param {number} [facts.lookaheadSeconds] - The near window, in seconds.
 * @param {number | null} [facts.forwardLimitSeconds] - The page's forward limit; null keeps the tail gated.
 * @returns {{ input: object, observations: object }}
 */
export function workedExample({ older = OLDER, newer = NEWER, audioPieces = 10, held = null, soundtrackHeld = null,
  soundtrackFragments = null, scope = SCOPE, lookaheadSeconds = 120, forwardLimitSeconds = null } = {}) {
  const windows = [older, newer];
  const video = windows.map((window, index) => pageSample(`video-${index}`, 1_000_000, WHEN[index].videoFragment, window.videoMs));
  const audio = (soundtrackFragments ?? windows.map((window, index) => ({ bufferedAt: WHEN[index].audioFragment,
    ms: window.audioMs }))).map(({ bufferedAt, ms }, index) => pageSample(`audio-${index}`, 100_000, bufferedAt, ms));
  const browserAppends = { video: appendsOf(video), audio: appendsOf(audio) };
  const readings = {
    video: windows.map((window, index) => encoderReading(WHEN[index].video, window.videoSpeed, scope)),
    audio: windows.map((window, index) => encoderReading(WHEN[index].audio, window.audioSpeed, scope))
  };
  const link = windows.map((window, index) =>
    linkReading(WHEN[index].linkReadAt, window.linkBitsPerSecond, WHEN[index].linkCompletedAt));
  const track = (id, bytes, pieces, samples, ranges) => ({ id, sourceIds: ["source"], processedSeconds: 0,
    bitsPerMediaSecond: bytes * 8 / 4, readings: rateSummaryOf(readings[id]), readingScope: { outputs: [...scope] },
    processor: { costSecondsPerSecond: 0.5 }, openSeconds: 0,
    runs: [{ start: 0, end: 40, state: "producing", openingRemainingSeconds: 0, copyRemainingSeconds: 0, hold: null }],
    input: { path: "original-file", copySplitAt: null, copyBytesPerSecond: null, stretchBytes: null, prepared: [],
      pendingMemory: [], copyResource: COPY_RESOURCE, claimOf: () => ({ kind: "shared", files: [] }) },
    segments: Array.from({ length: pieces }, (_, index) => ({ index, startSeconds: index * 4, endSeconds: index * 4 + 4 })),
    readySegmentIndices: [], segmentSizesBytes: new Map(), ...(ranges ? { clientRanges: ranges.map(range => ({ ...range })) } : {}),
    fragmentService: { snapshotAt: PAGE_SNAPSHOT, media: { samples: samples.map(item => item.sample) } }, browserAppends });
  const input = withDemand({
    now: 530_020, positionSeconds: 0, durationSeconds: 40, bufferedAheadSeconds: 0, bufferLimitSeconds: 600,
    reserveSeconds: 0, lookaheadSeconds, requiredAudio: true,
    sources: [{ id: "source", complete: true }],
    tracks: [track("video", 1_000_000, 10, video, held),
      track("audio", 100_000, audioPieces, audio, soundtrackHeld ?? held)],
    resources: { processor: { capacityShare: 1, capacityKnown: true, background: { outputs: [], costSecondsPerSecond: 0 },
      penalties: [0, 1].map(others => ({ others, penalty: 1, measured: false })) }, memory: unboundedMemory() },
    linkReadings: rateSummaryOf(link)
  }, forwardLimitSeconds);
  return { input, observations: { cuts: [...CUTS],
    tracks: new Map([["video", readings.video], ["audio", readings.audio]]), sources: new Map(), link } };
}

/**
 * The worked example's input with both first pieces made, the picture's wholly received and being parsed, and the
 * soundtrack's, requested earlier, with 50,000 of its 100,000 bytes received: the picture's enters the page's queue
 * behind the soundtrack's, which is still on the link.
 */
export function pictureBeingParsed(input) {
  const [video, audio] = input.tracks;
  for (const [track, bytes] of [[video, 1_000_000], [audio, 100_000]]) {
    track.readySegmentIndices = [0];
    track.segmentSizesBytes = new Map([[0, bytes]]);
  }
  const [, sound] = input.requestDemand.report.open;
  sound.receivedBytes = 50_000;
  sound.releasedAgeMs = 2000;
  input.requestDemand.report.open = [sound];
  input.requestDemand.report.streams.video = stream("PARSING", 0);
  return input;
}
