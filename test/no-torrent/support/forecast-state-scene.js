/**
 * @file A waiting viewer on a picture output, asking for progress, with the source statistics held by the check
 * and the clock moved by the check (torrent-tv/meta#539). The real manager answers with the real forecast; the
 * source, the encoder and the browser's report are plain values, so nothing here reaches a torrent. The film is
 * the one of `viewer-forecast-parity.test.js` (ten pieces of 4 s, an encoder at 0.5x): a viewer at its start is
 * told "not ready" with a stated wait of about 48 s.
 */

import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { SourceFile } from "../../../services/media/SourceFile.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { Output } from "../../../services/encode/output/Output.js";
import { logger } from "../../../utils/logger.js";
import { handleApiTranscodeSessionsProgressGet } from "../../../routes/api/transcode-sessions/progress/get.js";
import { handleApiTranscodeSessionNetReportPost } from "../../../routes/api/transcode-sessions/net-report/post.js";
import { outputSpec } from "../helpers/output-spec.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { fastifyReply } from "./fastify-reply.js";
import { priceByProjection } from "./viewer-forecast.js";

export const SESSION_ID = "aaaaaaaabbbbcccc";
export const NOW = 1_800_000_000_000;

/**
 * The page's append and fragment-parse services as a report carries them, in the shape `Viewer.report` keeps: per track
 * (`video`, `audio`) and kind (`init`, `media`) the totals and the recent samples. The one video fragment was loaded and
 * parsed `age` ms ago and is still being buffered (its buffering events are null, so the forecast measures no page
 * processing from it and the film's numbers stay what they were); the ages of one sample are relative to the report, so
 * they grow together with the clock. `bytes` is its size. The totals do not change: a report must not take the services back.
 *
 * @param {{ age?: number, bytes?: number, buffered?: boolean }} [facts] - `buffered`: the fragment is also buffered, so the
 *   forecast measures the page's processing from it
 * @returns {{ appendService: object, fragmentService: object }}
 */
export function browserServices({ age = 1_000, bytes = 250, buffered = false } = {}) {
  const none = { bytes: 0, elapsedMs: 0, operations: 0, samples: [] };
  const tracks = media => ({ video: { init: { ...none }, media }, audio: { init: { ...none }, media: { ...none } } });
  const sample = { bytes, elapsedMs: 20, fragmentId: "fragment-0", fragmentSequence: 0, partIndex: null, fragmentStartSeconds: 0 };
  // The fragment came at the scene's 100 Mbit/s: its bytes are on the link for that long before `loadEnd`.
  const events = { loadStart: age + 80, loadFirstByte: age + 40 + bytes * 8 / 100_000, loadEnd: age + 40,
    parseStart: age + 40, parseEnd: age + 30,
    bufferingStart: buffered ? age + 30 : null, bufferingEnd: buffered ? age + 10 : null };
  return {
    appendService: tracks({ bytes: 250, elapsedMs: 20, operations: 1, samples: [{ ...sample, ageMs: age + 12, executeMs: 4 }] }),
    fragmentService: tracks({ bytes: 250, elapsedMs: 20, operations: 1, samples: [{ ...sample, ageMs: age, parseElapsedMs: 5,
      bufferingElapsedMs: buffered ? 5 : null, bufferingAgeMs: buffered ? age + 10 : null, eventAgesMs: events }] })
  };
}

/**
 * @param {object} t - The test context.
 * @param {object} [facts]
 * @param {number} [facts.speed] - The encoder's projected speed; 0.5 states a wait, a fast one with 30 s buffered releases.
 * @param {number} [facts.lookaheadSeconds]
 * @param {number | null} [facts.missingMapAt] - The piece whose source addresses are unknown: the source is priced by the
 *   file's density and the result states its wait.
 * @param {number} [facts.pieces] - The film's pieces of 4 s, over 10 MB of the source each. A film of more than 30 of them
 *   has a tail after the 120 s the geometry of the output reads as the near window.
 * @param {number | null} [facts.storageBytes] - The proxy's room for source bytes. Unset, the room is unmeasured, which
 *   the forecast reads as 0, so a film priced by its density does not fit.
 * @param {boolean} [facts.held] - Whether `getSourceStats` waits for `gate.release()`.
 * @param {boolean} [facts.soundtrack] - A soundtrack delivered as an output of its own.
 * @param {boolean} [facts.fixedClock] - The monotonic clock starts at one fixed value, so that two scenes asked the same
 *   way see the same times and their inputs and answers can be compared leaf by leaf.
 * @param {Function | null} [facts.observeWait] - Receives what the proxy says of its waits.
 * @returns {object}
 */
export function waitingViewerScene(t, { speed = 0.5, lookaheadSeconds = 120, missingMapAt = null, held = false,
  soundtrack = false, fixedClock = false, pieces = 10, storageBytes = null, observeWait = null } = {}) {
  const fileBytes = pieces * 10_000_000;
  const realDate = Date.now;
  const realNow = fixedClock ? () => 1_000_000 : performance.now.bind(performance);
  const clock = { offsetMs: 0 };
  Date.now = () => NOW + clock.offsetMs;
  t.mock.method(performance, "now", () => realNow() + clock.offsetMs);
  const lines = [];
  const realInfo = logger.info;
  logger.info = message => { lines.push(String(message)); };
  const { manager, store, cleanup } = managerWithOwnStore({ startStopCost: { firstByteWaitSec: 0 }, availability: WHOLE_MACHINE,
    ...(observeWait ? { observeWait } : {}) });
  t.after(() => { Date.now = realDate; logger.info = realInfo; cleanup(); });
  manager.lookaheadSeconds = lookaheadSeconds;
  if (storageBytes !== null) manager.machineBudget.storageBytes = () => storageBytes;
  const sessionOn = (id, key) => outputOn(manager, {
    id, key,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false }),
    dirPath: path.join(os.tmpdir(), "forecast-state-unused"),
    file: new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv", length: fileBytes })
      .learn({ width: 1920, height: 1080, durationSeconds: pieces * 4, bitrateKbps: 20_000 }),
    timeline: new Timeline({ boundaries: Array.from({ length: pieces + 1 }, (_, index) => index * 4), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false, transcodeAudio: true, audioTrackIndex: 0, audioSourceTrackIndex: 0, segmentCount: pieces,
    progress: { state: "running", processedSeconds: 4, startPositionSeconds: 0 }
  });
  const session = sessionOn(SESSION_ID, "state:fmt=fmp4:grid=kf@0:video-only:v=0/copy");
  store.keepInit(session.outputKey, Buffer.alloc(100, 1));
  if (soundtrack) {
    const audio = sessionOn("bbbbbbbbccccdddd", "state:fmt=fmp4:grid=kf@0:audio-only:a=0/copy");
    store.keepInit(audio.outputKey, Buffer.alloc(100, 1));
    manager.renditions.servesAudioSeparately = () => true;
    manager.renditions.playbackAudioOutputFor = () => audio;
    manager.renditions.soundtrackOf = () => ({ trackIndex: 0 });
  }
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  const speeds = { current: speed };
  manager.encodeCost.projectedSpeedOf = () => speeds.current;
  priceByProjection(manager);
  manager.sourceInputsFor = (_output, index) => index === missingMapAt ? null : [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * 10_000_000, end: (index + 1) * 10_000_000 }] }];

  // The source statistics: counted, and held until released when the check says so.
  const gate = { calls: [], held, downloadSpeed: 50_000_000, deliveringPeers: undefined, fileAvailable: false, ranges: [], plannedBytes: 0, pending: [] };
  const statistics = () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: gate.fileAvailable, downloadSpeed: gate.downloadSpeed, deliveringPeers: gate.deliveringPeers, fileOffset: 0, fileLength: fileBytes,
      pieceLength: 1 << 20, sourceCapture: capture,
      downloadForecast: { measuredAt: Date.now(), ranges: gate.ranges.map(range => ({ ...range })), plannedBytes: gate.plannedBytes,
        capture: { ...capture } } };
  };
  /** Answers the held calls: all of them, or the one at `index` of the calls made so far. */
  gate.release = index => {
    if (index === undefined) { for (const release of gate.pending.splice(0)) release.answer(); return; }
    const found = gate.pending.findIndex(entry => entry.index === index);
    if (found >= 0) gate.pending.splice(found, 1)[0].answer();
  };
  /** Rejects the held calls the way a closed worker channel does: all of them, or the one at `index`. */
  gate.fail = (index, error = new Error("the torrent worker channel closed")) => {
    const entries = index === undefined ? gate.pending.splice(0) : gate.pending.splice(gate.pending.findIndex(entry => entry.index === index), 1);
    for (const entry of entries) entry.fail(error);
  };
  manager.getSourceStats = (...args) => {
    gate.calls.push(args);
    if (!gate.held) return Promise.resolve(statistics());
    const index = gate.calls.length - 1;
    return new Promise((resolve, reject) => gate.pending.push({ index, answer: () => resolve(statistics()), fail: reject }));
  };

  // The start forecast is counted by what the host does once per forecast it makes: `noteForecast`.
  const forecasts = [];
  const note = manager.forecastDiagnostics.note.bind(manager.forecastDiagnostics);
  manager.forecastDiagnostics.note = (...args) => { forecasts.push(args); return note(...args); };

  const captureAt = () => performance.timeOrigin + performance.now();
  let revision = 0;
  /** What the page says in a report: `fields.capture` is the buffer's capture (a new revision is a new capture). */
  const reportBody = (fields = {}, { link = 100 } = {}) => {
    revision += 1;
    const at = captureAt();
    const capture = fields.capture ?? { revision: 1, at: scene.capturedAt };
    const { capture: _capture, ...rest } = fields;
    return ({ linkMbps: link, linkSampleMbps: link, linkSampleAt: at - 1,
      linkSampleAgeMs: 0, linkSampleStartedAtBrowser: at - 2, linkSampleCompletedAtBrowser: at - 1,
      linkSampleActionId: session.id, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
      linkSampleRevision: revision, captureClockEpoch: performance.timeOrigin,
      captureEpoch: String(performance.timeOrigin), captureEpochStartedAtBrowser: performance.timeOrigin,
      captureRevision: capture.revision, captureStartedAtBrowser: capture.at, captureCompletedAtBrowser: at,
      generation: 0, appendSessionId: session.id, positionSeconds: 0, bufferedAheadSec: 0, bufferLimitSeconds: 30,
      waiting: true, playing: false, appendEpoch: String(performance.timeOrigin),
      appendEpochStartedAt: performance.timeOrigin, appendSnapshotAt: at, ...browserServices(),
      requestDemand: { available: true, epoch: String(performance.timeOrigin), snapshotAt: at,
        forwardLimitSeconds: 30, streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: null },
        open: [{ id: `GET /transcode/${session.id}/segment-00000.mp4 #1`,
          path: `/transcode/${session.id}/segment-00000.mp4`, method: "GET", link: "media", attempt: 1,
          releasedAgeMs: 1000, receivedBytes: 0 }], closed: [], cut: { open: 0, closed: 0 } },
      ...rest });
  };
  /** A report of the viewer, given to the viewer itself, as the page makes it. */
  const report = (fields = {}, options = {}) => viewer.report(reportBody(fields, options), options.now ?? Date.now());
  /** Whether the viewer's chosen subtitle has been read; the check changes it. */
  const subtitle = { ready: true };
  manager.subtitleReadyFor = () => subtitle.ready;
  t.after(() => gate.release());
  const scene = {
    subtitle,
    manager, session, viewer, gate, lines, forecasts, clock, store, report,
    /** The encoder's projected speed from now on; the forecast reads it on each run. */
    setSpeed(value) { speeds.current = value; },
    /** The first `count` pieces are made and in the store. */
    made(count) {
      scene.madeSizes(new Map(Array.from({ length: count }, (_, index) => [index, 100])));
    },
    /** The pieces the encoder has made are these (piece index to bytes): a piece may be lost or change its size. */
    madeSizes(sizes) {
      const sizesOf = store.sizesOf.bind(store);
      store.sizesOf = key => key === session.outputKey ? sizes : sizesOf(key);
    },
    capturedAt: performance.timeOrigin + performance.now(),
    /** Time passes, on the wall clock and on the monotonic one. */
    advance(ms) { clock.offsetMs += ms; },
    /** One progress request, through the manager. */
    ask(consumerId = "viewer", generation = undefined) {
      return manager.viewerRequests.getSessionProgress(session.id, consumerId,
        generation === undefined ? Number.NaN : generation);
    },
    /** One progress request, through the route; resolves to what the route sent, its status and the length of its body in bytes. */
    async route(consumerId = "viewer", generation = undefined) {
      const reply = fastifyReply();
      await handleApiTranscodeSessionsProgressGet({ params: { sessionId: session.id },
        query: { consumer: consumerId, ...(generation === undefined ? {} : { generation }) } }, reply, manager);
      return { status: reply.status, body: reply.body, bytes: reply.bytes };
    },
    /** A report through the route the page posts it to, as the proxy takes it in; resolves to the status. */
    async netReport(fields = {}) {
      let status;
      await handleApiTranscodeSessionNetReportPost({ params: { sessionId: session.id },
        body: { consumerId: "viewer", ...reportBody(fields) } },
      // The dependencies server.js gives the route; the transition out of waiting must be wired below them.
      { code(value) { status = value; return this; }, send() { return this; } },
      { outputs: manager.outputs, viewers: manager.viewers, renditions: manager.renditions, quality: manager.quality });
      return status;
    },
    linesMatching: pattern => lines.filter(line => pattern.test(line)),
    /** Lets every promise that can settle without a timer settle. */
    async settle() { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve)); },
    /** The promise's outcome if it settles after the pending work has run, else `{ pending: true }`. */
    async outcome(promise) {
      const waiting = Symbol("pending");
      const seen = await Promise.race([promise.then(value => ({ value }), error => ({ error })),
        scene.settle().then(() => waiting)]);
      return seen === waiting ? { pending: true } : seen;
    }
  };
  report();
  return scene;
}
