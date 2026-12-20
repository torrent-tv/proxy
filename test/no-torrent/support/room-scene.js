/**
 * @file The scene of the room checks (torrent-tv/meta#539, AC-20 and AC-22): the real manager and the real forecast for a film of twelve
 * pieces of 60 s whose ten-piece tail is the stock the start holds, the machine budget's room S and another output's reserve R stated.
 * Nothing here reaches a torrent. Used by `no-disk-figure.test.js` and `progress-start-refusal.test.js`.
 */

import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { handleApiTranscodeSessionsProgressGet } from "../../../routes/api/transcode-sessions/progress/get.js";
import { Output } from "../../../services/encode/output/Output.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../../services/media/SourceFile.js";
import { logger } from "../../../utils/logger.js";
import { managerWithOwnStore } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { outputSpec } from "../helpers/output-spec.js";
import { NOW, OUTPUT_KEY, SESSION_ID, admission, priceByProjection } from "./viewer-forecast.js";
import { fixtureClaimOf, unboundedMemory } from "./memory-facts.js";

/** The pieces of the film, 60 s each: the near window is two of them, the other ten are the tail the start holds. */
export const PIECES = 12;
export const TAIL_PIECES = 10;

/** The disk capacity of the machine budget, S. */
export const S = 15_192_837_465;
/** The stock another output reserves, R. */
export const R = 4_091_827_364;
/** The disk room left for this output, S - R. */
export const ROOM = S - R;
/** A source piece of a film whose stock C = TAIL_PIECES x this exceeds the room S - R (12 345 678 910 against 11 101 010 101). */
export const BIG_PIECE_BYTES = 1_234_567_891;
/** A film whose stock fits the room by far (1 000 000 170). */
export const SMALL_PIECE_BYTES = 100_000_017;

export const OTHER_OUTPUT = "other:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * A waiting viewer of a film of twelve pieces of 60 s, the machine budget's disk capacity S and another output's reserve R stated. The
 * source answers at once and downloads at 50 MB/s, so the start forecast holds the ten tail pieces, `TAIL_PIECES * pieceBytes` bytes.
 * Nothing here reaches a torrent: the source, the encoder's readings and the runs are plain values.
 *
 * @param {object} t - The test context.
 * @param {object} params
 * @param {number} params.pieceBytes - Bytes each piece reads from the source.
 * @returns {{ manager: object, session: object, viewer: object, report: (fields?: object) => void, ask: (query?: object) => Promise<{ status: number, body: object }> }}
 *   `ask` is the progress route answering on this manager; `report` is the page's report of the viewer, `fields` overriding.
 */
export function waitingViewer(t, { pieceBytes }) {
  const previousNow = Date.now;
  const previousInfo = logger.info;
  Date.now = () => NOW;
  logger.info = () => {};
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true, startStopCost: null, observeWait: () => {} });
  t.after(() => { Date.now = previousNow; logger.info = previousInfo; cleanup(); });
  const fileLength = PIECES * pieceBytes;
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv", length: fileLength })
    .learn({ width: 1920, height: 1080, durationSeconds: PIECES * 60, bitrateKbps: 20_000 });
  const session = outputOn(manager, {
    id: SESSION_ID,
    key: OUTPUT_KEY,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false, audioOnly: false }),
    dirPath: path.join(os.tmpdir(), "no-disk-figure-unused"),
    file,
    timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * 60), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false,
    transcodeAudio: true,
    audioTrackIndex: 0,
    audioSourceTrackIndex: 0,
    segmentCount: PIECES,
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 }
  });
  // The output's init is retained with its size, as the forecast needs it (torrent-tv/meta#259).
  store.keepInit(session.outputKey, Buffer.alloc(100, 1));
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  const captureAt = performance.timeOrigin + performance.now();
  let captureRevision = 0;
  /** What the page says: waiting at the start; `fields` overrides, and each report is a new capture of the buffer. */
  const report = (fields = {}) => viewer.report({ linkMbps: 1_000_000, linkSampleMbps: 1_000_000, linkSampleAt: captureAt,
    linkSampleAgeMs: 0, linkSampleStartedAtBrowser: captureAt, linkSampleCompletedAtBrowser: captureAt,
    linkSampleActionId: session.id, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
    linkSampleRevision: captureRevision + 1, captureClockEpoch: performance.timeOrigin, captureEpoch: String(performance.timeOrigin),
    captureEpochStartedAtBrowser: performance.timeOrigin, captureRevision: ++captureRevision,
    captureStartedAtBrowser: captureAt, captureCompletedAtBrowser: captureAt, generation: 0,
    appendSessionId: session.id, positionSeconds: 0, bufferedAheadSec: 0, bufferLimitSeconds: 30,
    waiting: true, playing: false,
    // The page's request demand: the request for fragment 0 is open, released 1 s before the snapshot.
    appendEpoch: String(performance.timeOrigin),
    requestDemand: { available: true, epoch: String(performance.timeOrigin), snapshotAt: captureAt,
      forwardLimitSeconds: 30, streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: null },
      open: [{ id: `GET /transcode/${session.id}/segment-00000.mp4 #1`, path: `/transcode/${session.id}/segment-00000.mp4`,
        method: "GET", link: "media", attempt: 1, releasedAgeMs: 1000, receivedBytes: 0 }],
      closed: [], cut: { open: 0, closed: 0, identity: false } },
    ...fields });
  report();
  manager.lookaheadSeconds = 120;
  manager.segmentDurationSec = 60;
  manager.encodeCost.projectedSpeedOf = () => 2;
  priceByProjection(manager);
  manager.processor.availability = () => ({ share: 1, forEncoders: 1, known: true });
  manager.encodeInputs.memoryOf = () => unboundedMemory();
  manager.encodeOrchestrator.openOf = () => ({ measured: true, seconds: 0 });
  // The proxy's disk: S in all, of which another output's stock reserves R.
  manager.machineBudget.storageBytes = () => S;
  manager.playbackStorageDemand.note(OTHER_OUTPUT, "other-viewer", R);
  manager.encodeInputs.admissionOf = () => { const stated = admission(); return { ...stated, claimOf: fixtureClaimOf(stated) }; };
  manager.encodeRuns.liveRunsOf = () => [];
  manager.encodeRuns.speedReadingsOf = () => [0, 1].map(place => ({ speed: 1, at: NOW - 1000 * (1 - place), scopeOutputs: [OUTPUT_KEY],
    captureOwner: "proxy-encoder", captureClock: "performance", captureClockEpoch: performance.timeOrigin,
    captureStartedAtMonotonic: 1, captureCompletedAtMonotonic: 2 }));
  manager.sourceInputsFor = (_output, index) => [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * pieceBytes, end: (index + 1) * pieceBytes }] }];
  manager.getSourceStats = async () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: false, downloadSpeed: 50_000_000, fileOffset: 0, fileLength, pieceLength: pieceBytes,
      sourceCapture: capture, residence: [{ start: 0, end: fileLength, location: "memory" }],
      downloadForecast: { measuredAt: NOW, ranges: [], capture } };
  };
  /** One progress request through the route: its status and its body. */
  const ask = async (query = { consumer: "viewer" }) => {
    let body;
    let status = 200;
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: session.id }, query },
      { send(value) { body = value; return value; }, code(value) { status = value; return this; } }, manager);
    return { status, body };
  };
  return { manager, session, viewer, report, ask };
}

/** The film whose stock does not fit the room, and the one whose stock does. */
export const DOES_NOT_FIT = { pieceBytes: BIG_PIECE_BYTES, stock: TAIL_PIECES * BIG_PIECE_BYTES };
export const FITS = { pieceBytes: SMALL_PIECE_BYTES, stock: TAIL_PIECES * SMALL_PIECE_BYTES };

/** The numbers none of the proxy's outgoing objects may carry, for the film whose stock is `stock`. */
export const numbersOf = stock => ({ S, "S - R": ROOM, R, C: stock });
