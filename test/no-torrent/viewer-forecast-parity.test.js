import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import os from "node:os";
import { performance } from "node:perf_hooks";

import { SourceFile } from "../../services/media/SourceFile.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { Output } from "../../services/encode/output/Output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { readFileSync } from "node:fs";
import { fastifyReply } from "./support/fastify-reply.js";
import { priceByProjection } from "./support/viewer-forecast.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { PriorityOrchestrator } from "../../services/viewer/PriorityOrchestrator.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { PlaybackResolution } from "../../services/torrent/PlaybackResolution.js";
import { segmentReading } from "../../services/media/segment-reading.js";
import { logger } from "../../utils/logger.js";
import { forecastOpeningWork } from "../../services/viewer/playback-readiness.js";
import { observeOpeningWork } from "../../services/viewer/observe-opening-work.js";

const SESSION_ID = "aaaaaaaabbbbcccc";

/** A session shaped like a live one, registered on the manager; nothing of it is on disk. */
function fakeSession(manager, { id = SESSION_ID, outputKey = "parity:fmt=fmp4:grid=kf@0:video-only:v=0/copy",
  audioOnly = false, audioSeparate = false, sourceFileIndex = 0, encodeHeight = 0 } = {}) {
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: sourceFileIndex, name: "video.mkv", length: 100_000_000 })
    .learn({ width: 1920, height: 1080, durationSeconds: 40, bitrateKbps: 20_000 });
  return outputOn(manager, {
    id,
    key: outputKey,
    spec: outputSpec({ sourceKey: file.sourceKey, fileIndex: sourceFileIndex, cutGrid: "keyframe", audioSeparate,
      audioOnly, transcodeVideo: encodeHeight > 0, height: encodeHeight }),
    dirPath: path.join(os.tmpdir(), "viewer-forecast-parity-unused"),
    file,
    timeline: new Timeline({ boundaries: Array.from({ length: 11 }, (_, index) => index * 4), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    audioOnly,
    transcodeVideo: encodeHeight > 0,
    transcodeAudio: true,
    audioTrackIndex: 0,
    audioSourceTrackIndex: 0,
    segmentCount: 10,
    progress: { state: "running", processedSeconds: 4, startPositionSeconds: 0 }
  });
}

async function forecastProjection(t, { lookaheadSeconds = 120, missingMapAt = null, capture = null, storageBytes = null } = {}) {
  const previousNow = Date.now;
  Date.now = () => 1_800_000_000_000;
  // An open of 0 s, stated: an open nobody measured is unknown to the forecast.
  const { manager, store, cleanup } = managerWithOwnStore({ startStopCost: { firstByteWaitSec: 0 }, availability: WHOLE_MACHINE });
  t.after(() => { Date.now = previousNow; cleanup(); });
  manager.lookaheadSeconds = lookaheadSeconds;
  const session = fakeSession(manager);
  // The output's init is retained with its size, as the forecast needs it (torrent-tv/meta#259).
  store.keepInit(session.outputKey, Buffer.alloc(100, 1));
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  const captureAt = performance.timeOrigin + performance.now();
  viewer.report({ linkMbps: 100, linkSampleMbps: 100, linkSampleAt: captureAt,
    linkSampleAgeMs: 0, linkSampleStartedAtBrowser: captureAt, linkSampleCompletedAtBrowser: captureAt,
    linkSampleActionId: session.id, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
    linkSampleRevision: 1, captureClockEpoch: performance.timeOrigin, captureEpoch: String(performance.timeOrigin),
    captureEpochStartedAtBrowser: performance.timeOrigin, captureRevision: 1,
    captureStartedAtBrowser: captureAt, captureCompletedAtBrowser: captureAt, generation: 0,
    appendSessionId: session.id, positionSeconds: 0, bufferedAheadSec: 0, bufferLimitSeconds: 30,
    waiting: true, playing: false,
    // The page's request demand: the request for fragment 0 is open, released 1 s before the snapshot.
    appendEpoch: String(performance.timeOrigin),
    requestDemand: { available: true, epoch: String(performance.timeOrigin), snapshotAt: captureAt,
      forwardLimitSeconds: 30, streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: null },
      open: [{ id: `GET /transcode/${session.id}/segment-00000.mp4 #1`,
        path: `/transcode/${session.id}/segment-00000.mp4`, method: "GET", link: "media", attempt: 1,
        releasedAgeMs: 1000, receivedBytes: 0 }], closed: [], cut: { open: 0, closed: 0 } } });
  manager.encodeCost.projectedSpeedOf = () => 0.5;
  priceByProjection(manager);
  if (storageBytes !== null) manager.machineBudget.storageBytes = () => storageBytes;
  manager.sourceInputsFor = (_output, index) => index === missingMapAt ? null : [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * 10_000_000, end: (index + 1) * 10_000_000 }] }];
  manager.getSourceStats = async () => {
    const startedAt = performance.now();
    return { fileAvailable: false, downloadSpeed: 50_000_000,
      fileOffset: 0, fileLength: 100_000_000, pieceLength: 1 << 20,
      sourceCapture: { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
        startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null },
      downloadForecast: { ranges: [], capture: { owner: "torrent-worker", clock: "performance",
        clockEpoch: performance.timeOrigin, startedAt, completedAt: performance.now(), revision: 1,
        validity: "valid", unknownReason: null } } };
  };

  const reply = fastifyReply();
  await handleApiTranscodeSessionsProgressGet({ params: { sessionId: session.id }, query: { consumer: "viewer" } },
    reply, manager);
  const progress = reply.body;
  if (capture) capture.progress = progress;
  const readiness = progress.playbackReadiness;
  return {
    progress: {
      sessionId: progress.sessionId,
      state: progress.state,
      minimumBufferSeconds: progress.minimumBufferSeconds,
      processedSeconds: progress.processedSeconds,
      inputBytes: progress.inputBytes,
      startPositionSeconds: progress.startPositionSeconds,
      totalSeconds: progress.totalSeconds,
      percent: progress.percent,
      remainingSeconds: progress.remainingSeconds,
      segmentDurationSec: progress.segmentDurationSec,
      outputMbps: progress.outputMbps,
      requestedHeight: progress.requestedHeight,
      requestedUrgent: progress.requestedUrgent,
      error: progress.error
    },
    playbackReadiness: {
      ready: readiness.ready,
      reason: readiness.reason,
      delaySeconds: readiness.delaySeconds,
      firstRequiredSegmentsSeconds: readiness.firstRequiredSegmentsSeconds,
      // `stage` was added after the recording (torrent-tv/meta#257 round 3, design 4.7.9): it is left out here and asserted by its own test.
      holdingBy: readiness.holdingBy && (({ stage, ...recordedFields }) => recordedFields)(readiness.holdingBy)
    }
  };
}

test("forecast and HTTP progress fields match the recorded pre-refactor result", async t => {
  const projection = await forecastProjection(t);
  assert.deepEqual(projection, {
    // Captured by running origin/main 08dc188 (before this refactor) against
    // this same route, fake clock and input sequence. It is an output fixture,
    // not a second implementation of the forecast equations.
    progress: {
      sessionId: "aaaaaaaabbbbcccc",
      state: "starting",
      minimumBufferSeconds: 4,
      processedSeconds: 0,
      inputBytes: 0,
      startPositionSeconds: 0,
      totalSeconds: 40,
      percent: 0,
      remainingSeconds: 40,
      segmentDurationSec: 4,
      outputMbps: null,
      requestedHeight: 0,
      requestedUrgent: false,
      error: ""
    },
    playbackReadiness: {
      ready: false,
      reason: "minimum-safe-delay",
      delaySeconds: 48.209715200000005,
      firstRequiredSegmentsSeconds: null,
      holdingBy: {
        kind: "production",
        track: "parity:fmt=fmp4:grid=kf@0:video-only:v=0/copy",
        segment: 9,
        atSeconds: 80.2097152,
        aheadSeconds: 32,
        requiresSource: true,
        sourceArrivalSeconds: 1.9999999999999998,
        sourcePlanned: false
      }
    }
  });
});

test("the recorded hold of the parity film is a hold of the near window: piece 9 of a film inside the 120 s look-ahead", async t => {
  const capture = {};
  await forecastProjection(t, { capture });
  assert.equal(capture.progress.playbackReadiness.holdingBy.stage, "window");
});

test("the progress response and its forecast carry no wait estimate key", async t => {
  const capture = {};
  await forecastProjection(t, { capture });
  const { progress } = capture;
  assert.ok(progress.playbackReadiness, "the first-frame wait comes from playbackReadiness");
  assert.equal(Object.hasOwn(progress, "waitEstimate"), false, "no waitEstimate on the progress response");
  assert.equal(Object.hasOwn(progress.playbackReadiness, "waitEstimate"), false,
    "no waitEstimate key on the forecast, not even null");
});

test("no wait estimate is assigned anywhere in ViewerRequests", () => {
  const source = readFileSync(new URL("../../services/server/ViewerRequests.js", import.meta.url), "utf8");
  assert.equal(/waitEstimate/.test(source), false);
});

test("the live ViewerRequests forecast publishes the wait when the source maps of the tail are not known", async t => {
  // The output's geometry reads a 120 s near window, so a forecast with an 8 s look-ahead gets a tail profile that lists
  // no piece. The rest of the film after 8 s is priced by the file's density; its source at 50 MB/s is far faster than
  // the encoder at 0.5x, which holds the start: the delay is the 44.2097152 s that the removed `diagnosticDelaySeconds`
  // gave for this film.
  // The room is ten times the film's 100 MB, so the stock the density prices fits it.
  const projection = await forecastProjection(t, { lookaheadSeconds: 8, missingMapAt: 4, storageBytes: 1_000_000_000 });
  assert.equal(projection.playbackReadiness.reason, "minimum-safe-delay");
  assert.ok(Math.abs(projection.playbackReadiness.delaySeconds - 44.2097152) < 1e-9, `${projection.playbackReadiness.delaySeconds}`);
  assert.equal(Object.hasOwn(projection.playbackReadiness, "unavailableTailSources"), false);
});

test("a disposed session's pending progress request cannot create viewer or geometry state", async t => {
  const { manager, cleanup } = managerWithOwnStore();
  t.after(cleanup);
  const session = fakeSession(manager);
  const other = fakeSession(manager, { id: "bbbbbbbbccccdddd", outputKey: "other-output" });
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  manager.viewers.of(other, "viewer");
  let resolveQuality;
  let qualityStarted;
  const started = new Promise(resolve => { qualityStarted = resolve; });
  const quality = new Promise(resolve => { resolveQuality = resolve; });
  manager.quality.observedStreamMbps = () => { qualityStarted(); return quality; };

  const pending = manager.viewerRequests.getSessionProgress(session.id, "viewer");
  await started;
  await manager.lifecycle.disposeSession(session.id);
  resolveQuality(5);
  assert.equal(await pending, null);

  assert.equal(manager.outputs.get(session.id), undefined);
  assert.equal(manager.viewers.get("viewer"), viewer, "the viewer is still live on the other output");
  assert.equal(manager.viewerPlaybackState.viewerCount(), 0);
  assert.equal(manager.outputForecastGeometry.size(), 0);
});

test("a late separate-audio answer cannot restore geometry after that output is disposed", async t => {
  const { manager, cleanup } = managerWithOwnStore();
  t.after(cleanup);
  const session = fakeSession(manager);
  const audio = fakeSession(manager, { id: "bbbbbbbbccccdddd", outputKey: "audio-output" });
  manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  manager.viewers.of(audio, "viewer");
  manager.renditions.servesAudioSeparately = () => true;
  manager.renditions.playbackAudioOutputFor = () => audio;
  manager.getSourceStats = async () => {
    const startedAt = performance.now();
    return { fileAvailable: true, downloadSpeed: 10_000_000,
      fileOffset: 0, fileLength: 100_000_000, pieceLength: 1 << 20,
      sourceCapture: { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
        startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null } };
  };
  let resolveAudioQuality;
  let audioQualityStarted;
  const started = new Promise(resolve => { audioQualityStarted = resolve; });
  const audioQuality = new Promise(resolve => { resolveAudioQuality = resolve; });
  manager.quality.observedStreamMbps = output => output === audio
    ? (audioQualityStarted(), audioQuality)
    : 5;

  const pending = manager.viewerRequests.getSessionProgress(session.id, "viewer");
  await started;
  assert.equal(manager.viewerPlaybackState.viewerCount(), 1);
  assert.equal(manager.outputForecastGeometry.size(), 2);
  await manager.lifecycle.disposeSession(audio.id);
  assert.equal(manager.outputForecastGeometry.size(), 1);
  resolveAudioQuality(2);
  const progress = await pending;

  assert.ok(progress, "the video session remains live");
  assert.equal(manager.outputs.get(audio.id), undefined);
  assert.equal(manager.viewerPlaybackState.viewerCount(), 1);
  assert.equal(manager.outputForecastGeometry.size(), 1);
  assert.equal(manager.outputForecastGeometry.get(audio), null);
});

test("a pending answer cannot recreate an old variant after the viewer selects another live variant", async t => {
  const { manager, cleanup } = managerWithOwnStore();
  t.after(cleanup);
  const base = fakeSession(manager);
  const oldVariant = fakeSession(manager, { id: "bbbbbbbbccccdddd", outputKey: "old-variant" });
  const newVariant = fakeSession(manager, { id: "ccccccccddddeeee", outputKey: "new-variant" });
  manager.viewers.of(base, "viewer");
  const viewer = manager.viewers.of(oldVariant, "viewer");
  manager.viewers.of(newVariant, "viewer");
  viewer.activeVariantId = oldVariant.id;

  let resolveQuality;
  let qualityStarted;
  const started = new Promise(resolve => { qualityStarted = resolve; });
  const quality = new Promise(resolve => { resolveQuality = resolve; });
  manager.quality.observedStreamMbps = () => { qualityStarted(); return quality; };

  const pending = manager.viewerRequests.getSessionProgress(base.id, "viewer");
  await started;
  viewer.activeVariantId = newVariant.id;
  assert.equal(await manager.lifecycle.viewerLeaves(oldVariant, "viewer"), true);
  assert.equal(manager.outputs.get(oldVariant.id), oldVariant, "other viewers can still use the old variant");
  resolveQuality(5);

  assert.equal(await pending, null);
  assert.equal(manager.viewerPlaybackState.viewerCount(), 0);
  assert.equal(manager.outputForecastGeometry.get(oldVariant), null);
});

test("a seek that replaces the forecast generation cancels its pending source snapshot", async t => {
  const { manager, cleanup } = managerWithOwnStore();
  t.after(cleanup);
  const session = fakeSession(manager);
  const viewer = manager.viewers.of(session, "viewer");

  let resolveStats;
  let statsStarted;
  const started = new Promise(resolve => { statsStarted = resolve; });
  const stats = new Promise(resolve => { resolveStats = resolve; });
  manager.getSourceStats = () => { statsStarted(); return stats; };

  const pending = manager.viewerRequests.getSessionProgress(session.id, "viewer", 0);
  await started;
  viewer.assignments.statedGeneration(1, Date.now());
  resolveStats({ fileAvailable: false, downloadSpeed: 10_000_000, fileOffset: 0,
    fileLength: 100_000_000, pieceLength: 1 << 20 });

  assert.deepEqual(await pending, { superseded: true }, "a response assembled for the old seek cannot become current");
});

test("a seek that happens during the initial rate lookup cancels the progress response", async t => {
  const { manager, cleanup } = managerWithOwnStore();
  t.after(cleanup);
  const session = fakeSession(manager);
  const viewer = manager.viewers.of(session, "viewer");

  let resolveRate;
  let rateStarted;
  const started = new Promise(resolve => { rateStarted = resolve; });
  const rate = new Promise(resolve => { resolveRate = resolve; });
  manager.quality.observedStreamMbps = () => { rateStarted(); return rate; };

  const pending = manager.viewerRequests.getSessionProgress(session.id, "viewer", 0);
  await started;
  viewer.assignments.statedGeneration(1, Date.now());
  resolveRate(5);

  assert.deepEqual(await pending, { superseded: true }, "a pre-seek request cannot be restamped with the new generation");
});

const MERGE_CLOCK_STEP_MS = 10;
// The waiting route uses the same backstop as the neighboring opening tests.
const PROGRESS_BOUND_MS = 10_000;

function openingRangeMerges(t, { secondRangesKnown = true, compatibleRanges = true,
  actualDemand = false, separateAudio = false, audioGeometryKnown = true, audioOutputKnown = true, multipleOutputs = false } = {}) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true, ffmpegBin: null });
  t.after(cleanup);
  const session = fakeSession(manager, { audioSeparate: separateAudio, encodeHeight: actualDemand ? 720 : 0 });
  const primer = actualDemand ? fakeSession(manager, {
    id: "ddddddddeeeeffff", outputKey: "opening-primer", encodeHeight: 480, audioSeparate: separateAudio
  }) : null;
  const intermediate = multipleOutputs ? fakeSession(manager, {
    id: "5555555566666666", outputKey: "opening-intermediate", encodeHeight: 540
  }) : null;
  const audio = separateAudio ? fakeSession(manager, {
    id: "1111111122223333", outputKey: "opening-soundtrack", audioOnly: true, sourceFileIndex: 1
  }) : null;
  if (audio) {
    if (!audioGeometryKnown) audio.timeline = null;
    t.mock.method(manager.renditions, "servesAudioSeparately", output => output === session);
    t.mock.method(manager.renditions, "playbackAudioOutputFor", () => audioOutputKnown ? audio : null);
  }
  const { sourceKey, fileIndex } = session.file;
  const { timeline } = session;
  const generation = 0;
  const waitId = `${sourceKey}:${fileIndex}:${generation}`;
  const rawRanges = [[100, 109], [140, 149]];
  const rangeInputs = new Map([
    [String(timeline.publishedStartOf(0)), { ranges: actualDemand ? [[0, 9]] : rawRanges, method: "source-range-cache" }],
    [String(timeline.publishedStartOf(1)),
      secondRangesKnown ? { ranges: compatibleRanges ? rawRanges : rawRanges.map(range => [...range]), method: "source-range-cache" } : null]
  ]);
  const trackList = [{ type: "video", trackNumber: 1, declaredIndex: 0 }];
  const turns = [];
  const zoneBegins = [];
  const zoneEnds = [];
  const ownerEdges = [];
  const cacheLookups = [];
  const registered = [];
  const registrations = [];
  const sourceInputs = new Map();
  const reads = [];
  const sourceReadAttempts = [];
  const readiness = [];
  let tick = 0;
  let duringTurn;
  let duringSourceRead;
  let playedOutputs = [session];
  let pieceLength = 16;
  let clockStep = MERGE_CLOCK_STEP_MS;
  const workRequests = [];
  let transformWork = records => records;
  const resolution = new PlaybackResolution({
    paramsFor: async request => request,
    sourceRanges: {
      tracksOf: async () => ({ kind: "result", trackList }),
      shiftOf: async () => ({ kind: "result", shift: 0 }),
      navigable: async () => ({ kind: "result", value: false }),
      keyOf: (_source, _file, interval) => String(interval.from),
      cached: key => { cacheLookups.push(key); return rangeInputs.get(key); },
      resolve: async ({ rangesKey }) => {
        reads.push(rangesKey);
        sourceReadAttempts.push({ key: rangesKey, zone: zoneBegins.at(-1) });
        if (duringSourceRead) return duringSourceRead(rangesKey);
        return { kind: "needs-source" };
      }
    },
    segmentReading,
    playedOutputsOf: () => playedOutputs.map(output => ({
      outputKey: output.outputKey, timeline, choices: [{ type: "video", index: 0, mode: actualDemand ? "transcode" : "copy" }], revision: 0,
      sizes: () => new Map()
    })),
    pieceLengthOf: () => pieceLength,
    noteSegmentInput: (source, file, output, index, ranges) => {
      registered.push(index);
      registrations.push({ output, index, ranges });
      sourceInputs.set(JSON.stringify([output, index]), [{ sourceId: `${source}:${file}`,
        ranges: ranges.map(([start, end]) => ({ start, end: end + 1 })) }]);
    },
    refresh: async () => {},
    observeWait: (_source, _event, fields) => {
      if (fields.phase === "begin") zoneBegins.push(fields);
      if (fields.phase === "end") zoneEnds.push(fields);
    },
    observeOpeningWork: (records, timing) => {
      observeOpeningWork(records, timing, event => {
        ownerEdges.push({ records, event, work: event.startupWork,
          begun: [...zoneBegins], ended: [...zoneEnds], registered: [...registrations],
          turns: turns.length, cacheLookups: [...cacheLookups], reads: [...reads] });
      });
    },
    log: () => {},
    warn: () => {},
    clock: () => {
      const reading = tick;
      tick += clockStep;
      return reading;
    },
    turns: () => async () => {
      turns.push([...registered]);
      await duringTurn?.(turns.length);
    }
  });
  manager.startupWorkOf = request => {
    workRequests.push(request);
    return transformWork(resolution.startupWorkOf(request));
  };
  manager.sourceInputsFor = (output, index) => sourceInputs.get(JSON.stringify([output.outputKey, index])) ?? null;
  manager.getSourceStats = async () => ({
    fileAvailable: false, fileOffset: 0, fileLength: session.file.length, pieceLength: 16
  });
  const readinessPrefix = `playback readiness ${session.id} consumer=`;
  t.mock.method(logger, "info", line => {
    if (typeof line !== "string" || !line.startsWith(readinessPrefix)) return;
    const jsonAt = line.indexOf(" {", readinessPrefix.length);
    readiness.push({ consumer: line.slice(readinessPrefix.length, jsonAt), value: JSON.parse(line.slice(jsonAt + 1)) });
  });
  function recordWait(consumerId, watched = session) {
    const viewerToken = manager.viewers.get(consumerId);
    manager.viewerRequests.noteWaitFileSnapshot({
      consumerId, generation, sourceKey, fileIndex, fileName: watched.file.name, fileLength: watched.file.length, viewerToken
    });
    return manager.viewerPlaybackState.getWait(viewerToken, waitId);
  }
  function opening(consumerId, neededIndex, watched = session) {
    // Place the waiting viewer inside the required segment rather than on its cut.
    const positionSeconds = (timeline.publishedStartOf(neededIndex) + timeline.publishedStartOf(neededIndex + 1)) / 2;
    manager.viewers.selectsFile(consumerId, sourceKey, fileIndex, Date.now(), { positionSeconds, wantsToPlay: true });
    const viewer = manager.viewers.of(watched, consumerId);
    const wait = recordWait(consumerId, watched);
    return {
      consumerId, generation, waitId, outputKey: watched.outputKey, actionId: wait.openingId,
      from: timeline.publishedStartOf(0), to: timeline.publishedStartOf(2),
      isCurrent: () => manager.viewerPlaybackState.getWait(viewer, waitId) === wait,
      replaceWait() {
        manager.viewerPlaybackState.deleteWait(viewer, waitId);
        recordWait(consumerId);
      },
      seek() { viewer.assignments.statedGeneration(generation + 1, Date.now()); },
      setPaused(paused) { viewer.pausedAt = paused ? Date.now() : null; }
    };
  }
  async function progress(consumer) {
    let body;
    const reply = {
      code() { return this; },
      type() { return this; },
      send(value) { body = typeof value === "string" ? JSON.parse(value) : value; }
    };
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: session.id }, query: { consumer, generation } },
      reply, manager);
    const forecast = body?.playbackReadiness;
    assert.ok(forecast, "a waiting viewer receives playback readiness through progress");
    assert.equal(forecast.delaySeconds, null, "there is no kept numeric delay that can answer the next request");
    return forecast;
  }
  function loggedWork(consumer) {
    const work = readiness.findLast(line => line.consumer === consumer)?.value.startupWork;
    assert.ok(work, "the readiness calculation reports opening work");
    return work;
  }
  function run(map, onTurn) {
    duringTurn = onTurn;
    return resolution.resolve(map);
  }
  function map(openingDemands, { revision = 1, isCurrent = () => true } = {}) {
    return {
      sourceKey, fileIndex, revision, isCurrent, openingDemands,
      zones: [{ from: timeline.publishedStartOf(0), to: timeline.publishedStartOf(2),
        priority: 100, urgent: true, deadlineAt: Date.now() }]
    };
  }
  const maps = new DownloadMaps({ publish: () => {}, resolvePlayback: map => resolution.resolve(map) });
  let publication;
  let published;
  const priorities = new PriorityOrchestrator({
    viewers: manager.viewers,
    allowanceFor: () => 8,
    openingFor: (output, viewer) => manager.viewerPlaybackState.openingFor(viewer, output.file),
    publish: map => { published = map; publication = maps.playback(map); }
  });
  async function publish(output, onTurn) {
    playedOutputs = Array.isArray(output) ? output : [output];
    duringTurn = onTurn;
    publication = null;
    priorities.publishFor({ sessionGroups: [playedOutputs] });
    assert.ok(publication, "a real demand change publishes a download map");
    const map = published;
    await publication;
    return map;
  }
  async function withdraw() {
    publication = null;
    priorities.publishFor({ sessionGroups: [] });
    assert.ok(publication, "the real orchestrator withdraws the obsolete file map");
    await publication;
  }
  function ownedWork(opening, index, options = {}) {
    const { consumerId, generation, waitId, actionId, outputKey } = opening;
    return resolution.startupWorkOf({ consumerId, generation, waitId, actionId, sourceKey, fileIndex, outputKey, segmentIndex: index, ...options });
  }
  return { opening, map, run, progress, loggedWork, readiness, turns, zoneBegins, zoneEnds, ownerEdges, cacheLookups, registered, registrations, reads, sourceReadAttempts,
    session, primer, intermediate, audio, publish, withdraw, ownedWork, workRequests,
    transformWork: transform => { transformWork = transform; }, setClockStep: step => { clockStep = step; },
    withClockReading(reading, inspect) { const before = tick; tick = reading; try { return inspect(); } finally { tick = before; } },
    replaceRanges(index, ranges) { rangeInputs.set(String(timeline.publishedStartOf(index)), { ranges, method: "source-range-cache" }); },
    onSourceRead(hook) { duringSourceRead = hook; },
    forget: () => { resolution.forget(sourceKey); sourceInputs.clear(); }, setPieceLength: length => { pieceLength = length; } };
}

function rangeWork(work) {
  return work.atoms.find(atom => atom.id.split("/", 1)[0] === "P4.1");
}

test("progress prices a real opening using a measured merge of the same raw range list in a distinct output", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, separateAudio: true });
  const prior = rig.opening("primer", 1, rig.primer);
  const first = await rig.publish(rig.primer);
  assert.ok(first.openingDemands.length > 0, "the owner supplies the previous action's opening demand");
  assert.ok(first.openingDemands.every(demand => demand.from >= 4), "the previous segment is not opening demand");
  const viewer = rig.opening("viewer", 1);
  let pendingLineAt = -1;
  await rig.publish(rig.session, async () => {
    await rig.progress(viewer.consumerId);
    const work = rig.loggedWork(viewer.consumerId);
    const atom = work.atoms.find(one => one.id.includes(rig.session.outputKey) && one.state === "scheduled");
    if (!atom) return;
    pendingLineAt = rig.readiness.findLastIndex(line => line.consumer === viewer.consumerId);
    assert.equal(atom.actionId, viewer.actionId, "the current opening remains the pending work's identity");
    assert.equal(atom.remainingWork.amount, 2, "the merge holds the same two raw ranges");
    assert.equal(atom.finishSeconds - atom.startsAt, MERGE_CLOCK_STEP_MS / 1000);
    assert.notEqual(atom.serviceCapture.actionId, viewer.actionId, "the measurement does not masquerade as the pending action");
    assert.ok(JSON.stringify(atom.serviceCapture).includes(rig.primer.outputKey), "the earlier measured output remains identifiable");
    assert.ok(JSON.stringify(atom.serviceCapture).includes(prior.consumerId), "the original opening remains identifiable");
    const sound = work.atoms.find(one => one.id.includes(rig.audio.outputKey));
    assert.ok(sound, "the independent required soundtrack's missing observation is explicit");
    assert.equal(sound.finishSeconds, null);
    assert.ok(work.unknownAtoms.includes(sound.id));
    assert.equal(work.finishSeconds, null);
    assert.ok(work.unknownAtoms.includes("A2.4.3"));
  });
  assert.ok(pendingLineAt >= 0, "the actual PriorityOrchestrator and DownloadMaps path exposes priced opening work");
  // A later zone in the same pass can already report the withdrawal. Compare
  // with the observed pending line, not with the end of the entire pass.
  await rig.progress(viewer.consumerId);
  const finalLineAt = rig.readiness.findLastIndex(line => line.consumer === viewer.consumerId);
  assert.ok(finalLineAt > pendingLineAt, "withdrawing the pending merge produces a new readiness log");
  assert.ok(!rig.loggedWork(viewer.consumerId).atoms.some(one => one.state === "scheduled" &&
    one.id.includes(rig.session.outputKey)));
});

test("an unresolved required opening merge is observable before its own turn, and gains compatible service only after the actual earlier merge", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true });
  const prior = rig.opening("primer", 1, rig.primer);
  rig.opening("intermediate", 1, rig.intermediate);
  const viewer = rig.opening("viewer", 1);
  const merged = output => rig.registrations.some(one => one.output === output.outputKey && one.index === 1);
  let beforeAnyMerge = false;
  let betweenOtherMerges = false;
  let afterViewerMerge = false;
  const publication = await rig.publish([rig.primer, rig.intermediate, rig.session], async () => {
    const readsBefore = rig.reads.length;
    if (!merged(rig.primer) && !merged(rig.intermediate) && !merged(rig.session)) {
      beforeAnyMerge = true;
      const records = rig.ownedWork(viewer, 1);
      assert.equal(records.length, 1, "already queued work is visible even before another output's first merge");
      assert.equal(records[0].remainingWork.amount, 2);
      assert.equal(records[0].service, null, "a not-yet-completed operation cannot supply a rate");
      await rig.progress(viewer.consumerId);
      assert.equal(rangeWork(rig.loggedWork(viewer.consumerId)).state, "unknown-service");
    }
    if (merged(rig.primer) && !merged(rig.intermediate) && !merged(rig.session)) {
      betweenOtherMerges = true;
      const records = rig.ownedWork(viewer, 1);
      assert.equal(records.length, 1);
      const [record] = records;
      assert.equal(record.actionId, viewer.actionId);
      assert.equal(record.observation.outputKey, rig.session.outputKey);
      assert.equal(record.service.capture.actionId, prior.actionId);
      assert.equal(record.service.capture.outputKey, rig.primer.outputKey);
      assert.equal(record.service.capture.inputRangeCount, 2);
      await rig.progress(viewer.consumerId);
      const atom = rangeWork(rig.loggedWork(viewer.consumerId));
      assert.equal(atom.state, "scheduled", "the viewer can price its queued merge during another output's existing turn");
      assert.equal(atom.finishSeconds - atom.startsAt, MERGE_CLOCK_STEP_MS / 1000);
    }
    if (merged(rig.session)) {
      afterViewerMerge = true;
      assert.deepEqual(rig.ownedWork(viewer, 1), [], "completed work disappears while the pass continues");
    }
    assert.equal(rig.reads.length, readsBefore, "snapshotting the opening did not initiate a range read");
  });
  assert.ok(publication.openingDemands.every(demand => demand.from >= 4), "no earlier position was injected into the real map");
  assert.ok(beforeAnyMerge && betweenOtherMerges && afterViewerMerge, "all three states were exercised at existing turns");
  assert.deepEqual(rig.registrations.filter(one => one.index === 1).map(one => one.output),
    [rig.primer.outputKey, rig.intermediate.outputKey, rig.session.outputKey], "all three distinct merges really occur in the claimed order");
  assert.equal(rig.turns.length, rig.zoneBegins.length, "one existing yield per actual zone, no extra observation delays");
  assert.deepEqual(rig.ownedWork(viewer, 1), [], "no record survives the finished map");
});

for (const replacement of ["map", "seek"]) {
  test(`a queued opening record becomes obsolete before its own turn on a real ${replacement} replacement`, { timeout: PROGRESS_BOUND_MS }, async t => {
    const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true });
    rig.opening("primer", 1, rig.primer);
    rig.opening("intermediate", 1, rig.intermediate);
    const viewer = rig.opening("viewer", 1);
    let replaced = false;
    await rig.publish([rig.primer, rig.intermediate, rig.session], async () => {
      if (replaced || !rig.registrations.some(one => one.output === rig.primer.outputKey && one.index === 1) ||
        rig.registrations.some(one => one.output === rig.intermediate.outputKey && one.index === 1)) return;
      replaced = true;
      assert.equal(rig.ownedWork(viewer, 1).length, 1, "the queued record is current before replacement");
      if (replacement === "map") await rig.withdraw();
      else viewer.seek();
      assert.deepEqual(rig.ownedWork(viewer, 1), [], `the old action is withdrawn on ${replacement}`);
    });
    assert.ok(replaced, `the ${replacement} happened during an earlier output's actual yield`);
    if (replacement === "map") assert.ok(!rig.registrations.some(one => one.output === rig.session.outputKey && one.index === 1), "a withdrawn map never registers the old pending segment");
    assert.deepEqual(rig.ownedWork(viewer, 1), []);
  });
}

test("a merge pins the cached array and compatible sample across its own existing turn", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  const prior = rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let replacementTurn = null;
  await rig.publish(rig.session, async () => {
    if (replacementTurn !== null || rig.registrations.some(one => one.output === rig.session.outputKey && one.index === 1)) return;
    const [before] = rig.ownedWork(viewer, 1);
    if (!before?.service) return;
    replacementTurn = rig.zoneBegins.length;
    assert.equal(before.remainingWork.amount, 2);
    assert.equal(before.service.capture.actionId, prior.actionId);
    rig.replaceRanges(1, [[1000, 1009], [1040, 1049], [1080, 1089]]);
    const [after] = rig.ownedWork(viewer, 1);
    assert.deepEqual(after.remainingWork, before.remainingWork);
    assert.equal(after.service.capture.outputKey, before.service.capture.outputKey);
    assert.equal(after.service.capture.completedAt, before.service.capture.completedAt);
    assert.equal(after.service.rate, before.service.rate);
  });
  assert.notEqual(replacementTurn, null, "the cache changed while its previously measured merge was queued");
  assert.equal(rig.zoneBegins[replacementTurn].outputKey, rig.session.outputKey);
  assert.equal(rig.zoneBegins[replacementTurn].segment, 1, "the next actual zone was the pinned merge, not earlier work");
  assert.deepEqual(rig.registrations.find(one => one.output === rig.session.outputKey && one.index === 1)?.ranges,
    [[100, 109], [140, 149]], "the range array the opening priced is the one the resolver merged");
});

test("an in-flight unresolved read is not retroactively made measurable by a cache entry", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, secondRangesKnown: false });
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  rig.onSourceRead(async key => {
    if (key !== "4") return { kind: "needs-source" };
    observed = true;
    rig.replaceRanges(1, [[100, 109], [140, 149]]);
    assert.ok(rig.ownedWork(viewer, 1).every(record => record.remainingWork.amount === null && record.service === null),
      "the active read has not returned a raw array to merge, even though its cache now holds one");
    await rig.progress(viewer.consumerId);
    const atom = rangeWork(rig.loggedWork(viewer.consumerId));
    assert.equal(atom.state, "unknown-work");
    assert.equal(atom.finishSeconds, null);
    return { kind: "needs-source" };
  });
  let afterAttempt = false;
  await rig.publish(rig.session, async () => {
    if (!observed) return;
    afterAttempt = true;
    assert.deepEqual(rig.ownedWork(viewer, 1), [], "an attempted unresolved read is no longer on the current pass's queue");
  });
  assert.ok(observed && afterAttempt, "the unresolved operation and a later actual turn were observed");
  assert.ok(!rig.registrations.some(one => one.output === rig.session.outputKey && one.index === 1));
});

test("an attempted unresolved operation cannot reappear when an opening becomes eligible again in the same pass", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true, secondRangesKnown: false });
  rig.opening("primer", 1, rig.primer);
  rig.opening("intermediate", 1, rig.intermediate);
  const viewer = rig.opening("viewer", 1);
  const began = output => rig.zoneBegins.some(zone => zone.outputKey === output.outputKey && zone.segment === 1);
  let paused = false;
  let resumed = false;
  await rig.publish([rig.primer, rig.intermediate, rig.session], async () => {
    if (!paused && !began(rig.primer) && !began(rig.session)) {
      assert.equal(rig.ownedWork(viewer, 1).length, 1, "the current opening is queued before pausing");
      viewer.setPaused(true);
      paused = true;
      assert.deepEqual(rig.ownedWork(viewer, 1), []);
    }
    if (paused && !resumed && began(rig.session)) {
      viewer.setPaused(false);
      resumed = true;
      assert.ok(rig.sourceReadAttempts.some(attempt => attempt.zone?.outputKey === rig.session.outputKey && attempt.zone.segment === 1),
        "the viewer’s actual unresolved source read was attempted");
      assert.deepEqual(rig.ownedWork(viewer, 1), [], "current eligibility cannot resurrect work this pass has already attempted");
    }
  });
  assert.ok(paused && resumed, "eligibility changed twice within one real file map revision");
  assert.ok(!rig.registrations.some(one => one.output === rig.session.outputKey && one.index === 1));
});

// AC 2–4 owner-edge regression: no browser progress is requested between
// the existing resolver turns. Observe the actual pending operation with the
// normal opening scheduler before its registration and P4.1 end. Run in CI
// only. Distinct actions retain their identities, unrelated later segments and
// absent/incompatible evidence never become numeric opening work.
test("the owner schedules its required merge before registration even when no progress request overlaps", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  const prior = rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const initialEdges = rig.ownerEdges.filter(edge => edge.records.some(record => record.actionId === prior.actionId));
  assert.equal(initialEdges.length, 1, "one required opening, not its later segments");
  const initial = rangeWork(initialEdges[0].work);
  assert.equal(initial.state, "unknown-service", "the first merge cannot measure itself");
  assert.equal(initial.finishSeconds, null);
  const viewer = rig.opening("viewer", 1);
  const map = await rig.publish(rig.session);
  const demand = map.openingDemands.find(one => one.actionId === viewer.actionId);
  assert.equal(demand.firstSegmentIndex, 1, "real opening demand names the required segment");
  const edges = rig.ownerEdges.filter(edge => edge.records.some(record => record.actionId === viewer.actionId));
  assert.equal(edges.length, 1, "only the required operation is observed");
  const [edge] = edges;
  const [record] = edge.records;
  const atom = rangeWork(edge.work);
  assert.equal(record.observation.outputKey, rig.session.outputKey);
  assert.equal(record.observation.segmentIndex, 1);
  assert.equal(record.actionId, viewer.actionId);
  assert.equal(atom.actionId, viewer.actionId);
  assert.equal(atom.serviceCapture.actionId, prior.actionId);
  assert.equal(atom.serviceCapture.outputKey, rig.primer.outputKey);
  assert.equal(atom.state, "scheduled");
  assert.equal(atom.finishSeconds - atom.startsAt, MERGE_CLOCK_STEP_MS / 1000);
  assert.deepEqual(edge.work, forecastOpeningWork(edge.records), "the production observer runs the same scheduler as progress");
  assert.equal(edge.work.finishSeconds, null, "other opening atoms are still unknown, this is not a first-frame forecast");
  const same = one => one.outputKey === rig.session.outputKey && one.segment === 1;
  assert.ok(!edge.ended.some(same), "the callback occurs before the matching P4.1 end");
  assert.ok(!edge.registered.some(one => one.output === rig.session.outputKey && one.index === 1), "the ranges have not been registered yet");
  const completed = rig.zoneEnds.find(same);
  assert.ok(completed, "the exact observed operation subsequently completes");
  assert.equal(edge.event.resolutionId, completed.resolutionId, "the production log names the actual observed P4.1 operation");
  assert.ok(Number.isFinite(edge.event.observedAt) && edge.event.observedAt < completed.endedAt, "the observation is stamped before the end");
  assert.equal(rig.turns.length, rig.zoneBegins.length, "observation adds no turns");
  assert.ok(!edge.reads.includes("4"), "observation did not start a source read for the known required interval");
  assert.equal(edge.cacheLookups.filter(key => key === "4").length,
    initialEdges[0].cacheLookups.filter(key => key === "4").length + 1,
    "the second actual operation only looks up its own pinned ranges, not another list");
  assert.deepEqual(rig.ownedWork(viewer, 1), [], "no record remains after the merge");
  assert.equal(rig.readiness.length, 0, "no progress request was needed to observe the numeric atom");
});

for (const replacement of ["map", "seek"]) {
  test(`the owner does not schedule an opening superseded by ${replacement} before its merge`, { timeout: PROGRESS_BOUND_MS }, async t => {
    const rig = openingRangeMerges(t, { actualDemand: true });
    rig.opening("primer", 1, rig.primer);
    await rig.publish(rig.primer);
    const viewer = rig.opening("viewer", 1);
    let replaced = false;
    await rig.publish(rig.session, async () => {
      if (replaced || !rig.ownedWork(viewer, 1)[0]?.service) return;
      replaced = true;
      if (replacement === "map") await rig.withdraw();
      else viewer.seek();
    });
    assert.ok(replaced, "the opening was replaced while its pending merge still had compatible service");
    assert.ok(!rig.ownerEdges.some(edge => edge.records.some(record => record.actionId === viewer.actionId)), "no obsolete action reaches the scheduler");
  });
}

test("the owner edge cannot price required work without compatible measured service", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, compatibleRanges: false });
  rig.opening("primer", 0, rig.primer);
  await rig.publish(rig.primer);
  // The target has a different range array from earlier work. Explicitly
  // retire any previous same-array sample from its own source lifetime.
  rig.forget();
  const viewer = rig.opening("viewer", 1);
  await rig.publish(rig.session);
  const edges = rig.ownerEdges.filter(edge => edge.records.some(record => record.actionId === viewer.actionId));
  assert.equal(edges.length, 1);
  const atom = rangeWork(edges[0].work);
  assert.equal(atom.state, "unknown-service");
  assert.equal(atom.finishSeconds, null);
  assert.equal(edges[0].work.finishSeconds, null);
  assert.deepEqual(rig.ownedWork(viewer, 1), []);
});

test("the owner does not schedule an unresolved read which never returns a range array", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, secondRangesKnown: false });
  const viewer = rig.opening("viewer", 1);
  await rig.publish(rig.session);
  assert.ok(rig.sourceReadAttempts.some(attempt => attempt.zone?.outputKey === rig.session.outputKey && attempt.zone.segment === 1),
    "the required source read was really attempted");
  assert.ok(!rig.ownerEdges.some(edge => edge.records.some(record => record.actionId === viewer.actionId)),
    "no actual pending synchronous merge exists in this pass");
  assert.deepEqual(rig.ownedWork(viewer, 1), []);
});

test("a required soundtrack without a timeline remains unknown without inventing a segment", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, separateAudio: true, audioGeometryKnown: false });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    await rig.progress(viewer.consumerId);
    const work = rig.loggedWork(viewer.consumerId);
    if (!work.atoms.some(one => one.id.includes(rig.session.outputKey) && one.state === "scheduled")) return;
    observed = true;
    const audio = work.atoms.find(one => one.id.includes(rig.audio.outputKey));
    assert.ok(audio, "the unknown track is explicitly represented");
    assert.equal(audio.finishSeconds, null);
    assert.ok(work.unknownAtoms.includes(audio.id));
    const identity = JSON.parse(audio.id.slice(audio.id.indexOf("/") + 1));
    assert.ok(identity.at(-1) == null, "no segment index is manufactured for the missing timeline");
  });
  assert.equal(observed, true);
});

test("progress cannot price a merge with a distinct but equal raw array", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { compatibleRanges: false });
  const viewer = rig.opening("viewer", 1);
  await rig.run(rig.map([viewer]), async turn => {
    if (turn !== 2) return;
    await rig.progress(viewer.consumerId);
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "unknown-service");
  });
});

test("a previous merge cannot supply service after the source lifetime ends", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  rig.forget();
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    await rig.progress(viewer.consumerId);
    const atom = rangeWork(rig.loggedWork(viewer.consumerId));
    if (atom?.state !== "unknown-service") return;
    observed = true;
  });
  assert.equal(observed, true);
});

test("a previous merge cannot supply service at a different piece length", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  rig.setPieceLength(32);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    await rig.progress(viewer.consumerId);
    const atom = rangeWork(rig.loggedWork(viewer.consumerId));
    if (atom?.state !== "unknown-service") return;
    observed = true;
  });
  assert.equal(observed, true);
});

test("progress knows the first merge's work but has no completed merge for its service", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 0);
  await rig.run(rig.map([viewer]), async turn => {
    if (turn !== 1) return;
    await rig.progress(viewer.consumerId);
    const work = rig.loggedWork(viewer.consumerId);
    assert.equal(rangeWork(work)?.state, "unknown-service");
    assert.equal(work.finishSeconds, null);
    assert.deepEqual(rig.reads, [], "observing the work starts no range read");
  });
});

test("progress reports unknown work when the required segment has no ranges to merge", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { secondRangesKnown: false });
  const viewer = rig.opening("viewer", 1);
  await rig.run(rig.map([viewer]), async turn => {
    if (turn !== 2) return;
    await rig.progress(viewer.consumerId);
    const work = rig.loggedWork(viewer.consumerId);
    assert.equal(rangeWork(work)?.state, "unknown-work");
    assert.equal(work.finishSeconds, null);
    assert.deepEqual(rig.reads, [], "the pending snapshot did not fetch the unknown ranges");
  });
});

test("progress does not give a viewer work from somebody else's opening with the same wait identifier", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 1);
  const other = rig.opening("other-viewer", 1);
  const otherDemand = { ...other, to: (other.to + other.from) / 2 };
  await rig.run(rig.map([viewer, otherDemand]), async turn => {
    if (turn !== 2) return;
    await rig.progress(viewer.consumerId);
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "scheduled");
    await rig.progress(other.consumerId);
    assert.notEqual(rangeWork(rig.loggedWork(other.consumerId))?.state, "scheduled");
  });
});

test("progress withdraws a pending measurement when the opening wait is replaced", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 1);
  await rig.run(rig.map([viewer]), async turn => {
    if (turn !== 2) return;
    await rig.progress(viewer.consumerId);
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "scheduled");
    viewer.replaceWait();
    await rig.progress(viewer.consumerId);
    assert.notEqual(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "scheduled");
  });
});

test("progress withdraws a pending measurement when its map revision is replaced during the yield", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 1);
  const revision = 1;
  let currentRevision = revision;
  await rig.run(rig.map([viewer], { revision, isCurrent: () => revision === currentRevision }), async turn => {
    if (turn !== 2) return;
    await rig.progress(viewer.consumerId);
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "scheduled");
    currentRevision += 1;
    await rig.progress(viewer.consumerId);
    assert.notEqual(rangeWork(rig.loggedWork(viewer.consumerId))?.state, "scheduled");
  });
  assert.deepEqual(rig.registered, [0], "the replacement prevents registering the old pending segment");
});

test("progress adds no merge work for a later segment or for a cached required segment", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 0);
  await rig.run(rig.map([viewer]), async turn => {
    await rig.progress(viewer.consumerId);
    const atom = rangeWork(rig.loggedWork(viewer.consumerId));
    if (turn === 1) {
      assert.equal(atom?.state, "unknown-service");
      return;
    }
    assert.ok(!atom || atom.state === "complete", "the required segment is already merged and the later segment is nonblocking");
  });
  await rig.run(rig.map([viewer]), () => assert.fail("cached segments do not require a resolution turn"));
  assert.deepEqual(rig.turns, [[], [0]]);
});

test("the owner binds a prior same-pass measurement to the actual current operation and keeps separate immutable identities", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true });
  const prior = rig.opening("primer", 1, rig.primer);
  rig.opening("intermediate", 1, rig.intermediate);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish([rig.primer, rig.intermediate, rig.session], async () => {
    const [record] = rig.ownedWork(viewer, 1);
    if (!record?.service || observed) return;
    if (record.service.capture.outputKey !== rig.primer.outputKey) return;
    observed = true;
    const { service, operationId, id, actionId, remainingWork, observation } = record;
    assert.ok(typeof operationId === "string" && operationId.length > 0);
    assert.deepEqual(service.appliesTo, { id, actionId, operationId, ...remainingWork });
    assert.ok(typeof service.rateKey === "string" && service.rateKey.length > 0);
    assert.ok(typeof service.capture.id === "string" && service.capture.id.length > 0);
    const priorEdge = rig.ownerEdges.find(edge => edge.records.some(one => one.actionId === prior.actionId));
    const priorRecord = priorEdge?.records.find(one => one.actionId === prior.actionId);
    assert.ok(typeof priorRecord?.operationId === "string" && priorRecord.operationId.length > 0);
    assert.notEqual(priorRecord.operationId, operationId);
    assert.equal(service.capture.outputKey, priorRecord.observation.outputKey);
    assert.equal(service.capture.actionId, prior.actionId);
    assert.equal(service.capture.pass, observation.pass);
    assert.equal(service.capture.revision, observation.revision);
    assert.equal(service.rate, service.capture.inputRangeCount * 1000 / (service.capture.completedAt - service.capture.startedAt));
    const [again] = rig.ownedWork(viewer, 1);
    assert.equal(again.operationId, operationId);
    assert.equal(again.service.rateKey, service.rateKey);
    assert.equal(again.service.capture.id, service.capture.id);
    assert.ok(again.service.capture.ageMs >= service.capture.ageMs);
  });
  assert.equal(observed, true);
});

test("two distinct measured merges supply distinct immutable capture identities", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true });
  const primer = rig.opening("primer", 1, rig.primer);
  const intermediate = rig.opening("intermediate", 1, rig.intermediate);
  const viewer = rig.opening("viewer", 1);
  await rig.publish([rig.primer, rig.intermediate, rig.session]);
  const records = [primer, intermediate, viewer].map(opening =>
    rig.ownerEdges.flatMap(edge => edge.records).find(record => record.actionId === opening.actionId));
  const [first, second, current] = records;
  assert.ok(first && second?.service && current?.service, "both prior measurements came from actual operations");
  assert.deepEqual(rig.registrations.filter(one => one.index === 1).map(one => one.output),
    [rig.primer.outputKey, rig.intermediate.outputKey, rig.session.outputKey]);
  const firstCapture = second.service.capture;
  const secondCapture = current.service.capture;
  assert.equal(firstCapture.outputKey, rig.primer.outputKey);
  assert.equal(secondCapture.outputKey, rig.intermediate.outputKey);
  assert.notEqual(firstCapture.completedAt, secondCapture.completedAt);
  for (const capture of [firstCapture, secondCapture]) assert.ok(typeof capture.id === "string" && capture.id.length > 0);
  assert.notEqual(firstCapture.id, secondCapture.id, "distinct actual measurements cannot be aliased");
  assert.equal(firstCapture.operationId, first.operationId);
  assert.equal(secondCapture.operationId, second.operationId);
  assert.notEqual(current.operationId, secondCapture.operationId);
});

test("a valid queued operation cannot be looked up using a different consumer, generation, wait or action", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, multipleOutputs: true });
  rig.opening("primer", 1, rig.primer);
  rig.opening("intermediate", 1, rig.intermediate);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish([rig.primer, rig.intermediate, rig.session], async () => {
    if (observed || !rig.registrations.some(one => one.output === rig.primer.outputKey && one.index === 1) ||
      rig.registrations.some(one => one.output === rig.intermediate.outputKey && one.index === 1)) return;
    observed = true;
    const valid = rig.ownedWork(viewer, 1);
    assert.equal(valid.length, 1);
    assert.ok(valid[0].service, "a genuinely queued numeric record is still live");
    for (const mismatch of [{ consumerId: "other-viewer" }, { generation: viewer.generation + 1 },
      { waitId: "other-wait" }, { actionId: "other-action" }]) {
      assert.deepEqual(rig.ownedWork(viewer, 1, mismatch), [], JSON.stringify(mismatch));
    }
    const after = rig.ownedWork(viewer, 1);
    assert.equal(after.length, 1, "wrong queries do not withdraw valid work");
    assert.ok(typeof valid[0].operationId === "string" && valid[0].operationId.length > 0);
    assert.equal(after[0].operationId, valid[0].operationId);
  });
  assert.equal(observed, true, "all mismatches were tested before the current operation's turn");
});

test("the owner-edge diagnostic carries the actual current operation whether service is measured or unknown", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  const primer = rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  await rig.publish(rig.session);
  const unknown = rig.ownerEdges.find(edge => edge.records.some(record => record.actionId === primer.actionId));
  const known = rig.ownerEdges.find(edge => edge.records.some(record => record.actionId === viewer.actionId));
  assert.ok(unknown && known);
  assert.equal(rangeWork(unknown.work).state, "unknown-service");
  assert.equal(rangeWork(known.work).state, "scheduled");
  for (const edge of [unknown, known]) {
    const [record] = edge.records;
    assert.ok(typeof record.operationId === "string" && record.operationId.length > 0);
    const diagnostic = edge.event.openingWorkObservations?.find(one => one.id === record.id && one.actionId === record.actionId);
    assert.ok(diagnostic, "the owner-edge diagnostic names the matching record");
    assert.equal(diagnostic.operationId, record.operationId);
    const completed = rig.zoneEnds.find(one => one.outputKey === record.observation.outputKey &&
      one.segment === record.observation.segmentIndex);
    assert.ok(completed);
    assert.equal(edge.event.resolutionId, completed.resolutionId);
    assert.ok(edge.event.observedAt < completed.endedAt);
  }
  assert.equal(known.records[0].service.capture.operationId, unknown.records[0].operationId);
  assert.notEqual(known.records[0].service.capture.operationId, known.records[0].operationId);
});

test("required-input fallback is owner-issued and never returned by the live-only lookup", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t);
  const viewer = rig.opening("viewer", 1);
  const missing = { includeUnknown: true, sourceKey: null, fileIndex: null, outputKey: null, trackIndex: 0 };
  const [first] = rig.ownedWork(viewer, null, missing);
  const [second] = rig.ownedWork(viewer, null, { ...missing, trackIndex: 1 });
  assert.ok(first && second, "each unresolved required input has its own owner-issued record");
  assert.notEqual(first.id, second.id);
  for (const record of [first, second]) {
    assert.equal(record.actionId, viewer.actionId);
    assert.equal(record.remainingWork.amount, null);
    assert.equal(record.service, null);
  }
  assert.deepEqual(rig.ownedWork(viewer, null, { ...missing, includeUnknown: false }), []);
  const [knownGeometry] = rig.ownedWork(viewer, 1, { includeUnknown: true, trackIndex: 0 });
  assert.ok(knownGeometry, "a known required input without a map is also explicitly unknown");
  assert.equal(knownGeometry.remainingWork.amount, null);
  assert.deepEqual(rig.ownedWork(viewer, 1), []);
  assert.deepEqual(rig.reads, []);
  assert.deepEqual(rig.turns, []);
});

test("progress asks the owner for the soundtrack despite its missing timeline beside measured video", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, separateAudio: true, audioGeometryKnown: false });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    if (observed || !rig.ownedWork(viewer, 1)[0]?.service) return;
    observed = true;
    const from = rig.workRequests.length;
    await rig.progress(viewer.consumerId);
    const requests = rig.workRequests.slice(from);
    assert.ok(requests.some(request => request.outputKey === rig.session.outputKey && request.includeUnknown === true));
    const sound = requests.find(request => request.outputKey === rig.audio.outputKey);
    assert.ok(sound, "the owner receives the required soundtrack even without segment geometry");
    assert.equal(sound.segmentIndex, null);
    assert.equal(sound.includeUnknown, true);
    assert.notEqual(sound.trackIndex, requests.find(request => request.outputKey === rig.session.outputKey).trackIndex);
  });
  assert.equal(observed, true);
});

test("progress logs a changed current operation or immutable capture at the same rate but not age alone", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    if (observed || !rig.ownedWork(viewer, 1)[0]?.service) return;
    observed = true;
    let operation = "current-operation-1";
    let captureId = "immutable-capture-1";
    let age = 10;
    rig.transformWork(records => records.map(record => record.service ? {
      ...record, operationId: operation,
      service: { ...record.service, rateKey: "scope-a",
        appliesTo: { id: record.id, actionId: record.actionId, operationId: operation, ...record.remainingWork },
        capture: { ...record.service.capture, id: captureId, ageMs: age } }
    } : record));
    await rig.progress(viewer.consumerId);
    const count = () => rig.readiness.filter(line => line.consumer === viewer.consumerId).length;
    const first = count();
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId)).state, "scheduled");
    age += 10;
    await rig.progress(viewer.consumerId);
    assert.equal(count(), first);
    operation = "current-operation-2";
    await rig.progress(viewer.consumerId);
    assert.equal(count(), first + 1);
    captureId = "immutable-capture-2";
    await rig.progress(viewer.consumerId);
    assert.equal(count(), first + 2);
    assert.equal(rangeWork(rig.loggedWork(viewer.consumerId)).serviceCapture.id, captureId);
  });
  assert.equal(observed, true);
});

test("progress asks the owner for an unresolved audio output without inventing its source or segment", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true, separateAudio: true, audioOutputKnown: false });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    if (observed || !rig.ownedWork(viewer, 1)[0]?.service) return;
    observed = true;
    const from = rig.workRequests.length;
    await rig.progress(viewer.consumerId);
    const unknown = rig.workRequests.slice(from).find(request => request.outputKey === null);
    assert.ok(unknown, "required missing output is sent to its owner");
    assert.equal(unknown.sourceKey, null);
    assert.equal(unknown.segmentIndex, null);
    assert.equal(unknown.includeUnknown, true);
    assert.equal(typeof unknown.trackIndex, "number");
    const work = rig.loggedWork(viewer.consumerId);
    assert.ok(work.atoms.some(atom => atom.state === "scheduled" && atom.id.includes(rig.session.outputKey)));
    assert.ok(work.atoms.some(atom => atom.state === "unknown-work" && atom.id.startsWith("P4.1/")));
    assert.equal(work.finishSeconds, null);
  });
  assert.equal(observed, true);
});

test("the owner refuses a previously measured sample when its age is negative or nonfinite", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    if (observed) return;
    const [valid] = rig.ownedWork(viewer, 1);
    if (!valid?.service) return;
    observed = true;
    for (const reading of [valid.service.capture.completedAt - 1, Infinity, NaN]) {
      const [invalid] = rig.withClockReading(reading, () => rig.ownedWork(viewer, 1));
      assert.equal(invalid.service, null);
      assert.deepEqual(invalid.remainingWork, valid.remainingWork);
    }
    assert.ok(valid.service.appliesTo, "the owner binds only the compatible sample");
  });
  assert.equal(observed, true);
});

test("a zero-duration merge cannot become measured service for another operation", { timeout: PROGRESS_BOUND_MS }, async t => {
  const rig = openingRangeMerges(t, { actualDemand: true });
  rig.setClockStep(0);
  rig.opening("primer", 1, rig.primer);
  await rig.publish(rig.primer);
  rig.setClockStep(MERGE_CLOCK_STEP_MS);
  const viewer = rig.opening("viewer", 1);
  let observed = false;
  await rig.publish(rig.session, async () => {
    const [record] = rig.ownedWork(viewer, 1);
    if (record?.remainingWork.amount !== 2) return;
    observed = true;
    assert.equal(record.service, null);
  });
  assert.equal(observed, true);
});
