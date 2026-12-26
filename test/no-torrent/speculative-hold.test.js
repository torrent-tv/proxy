/**
 * @file The download gives way to the encoder a viewer needs first
 * (torrent-tv/meta#180, phase 5): what nobody needs yet is held back while
 * that encoder is short of the processor, and only where the swarm gives more
 * than its film needs.
 *
 * The wiring is real; the encoder's shortfall, the swarm's rate and the film
 * are given, so nothing encodes and nothing downloads.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { Output } from "../../services/encode/output/Output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { demandReport, request, segmentPath, stream } from "./support/request-demand.js";
import { priceByProjection } from "./support/viewer-forecast.js";

function wired(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "speculative-hold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const told = [];
  // An open of 0 s, stated: an open nobody measured is unknown to the forecast.
  const parts = managerWithOwnStore({
    startStopCost: { firstByteWaitSec: 0 },
    availability: WHOLE_MACHINE,
    segmentStore: new SegmentStore({ root }),
    setSpeculativeHold: (held, because) => { told.push({ held, because }); }
  }).manager;
  t.after(() => clearInterval(parts.cleanupTimer));
  // A film of 4 GB over 8000 s: 0.5 MB per second of film.
  // The outputs that exist keep their real shape (the forecast prices them by their spec); only their file is this film.
  const film = { key: "film", lengthBytes: 4e9, durationSeconds: 8000 };
  const real = parts.outputs.outputsOn.bind(parts.outputs);
  parts.outputs.outputsOn = address => { const own = real(address); return own.length > 0 ? [Object.create(own[0], { file: { value: film } })] : [{ file: film }]; };
  return { parts, told };
}

const SHORT = { address: "picture", speed: { middle: 1.0, scatter: 0.1 }, seconds: 5 };

function viewerReading(actionId, positionSeconds, requestedSegment = 0) {
  const at = performance.timeOrigin + performance.now();
  const capture = { owner: "browser", clock: "performance", clockEpoch: performance.timeOrigin,
    startedAt: at, completedAt: at, actionId, generation: null, revision: 1,
    epoch: "speculative-hold", epochStartedAt: performance.timeOrigin, validity: "valid", unknownReason: null };
  return { linkMbps: 100, linkSampleMbps: 100, linkSampleMeasuredAt: Date.now(), positionSeconds,
    bufferedAheadSec: 0, linkCapture: capture, bufferCapture: capture,
    // The page reports its request demand: the request for the next fragment is open.
    requestDemand: demandReport({ epoch: capture.epoch, snapshotAt: at,
      streams: { video: stream("FRAG_LOADING", requestedSegment, 1000) },
      open: [request(segmentPath(actionId, requestedSegment))] }),
    requestDemandReceivedAt: Date.now() };
}

test("short of the processor with a viewer waiting, and a swarm faster than the film: held", (t) => {
  const { parts, told } = wired(t);
  parts.encodeOrchestrator.processorShortfall = () => ({ ...SHORT, need: Number.POSITIVE_INFINITY });
  parts.hostLoad.swarmRate = () => 10e6;
  parts.applySpeculativeHold();
  assert.equal(told.length, 1);
  assert.equal(told[0].held, true);
  assert.match(told[0].because, /made 1\.00x \(scatter 0\.10\) over 5s with a viewer waiting; the swarm gives 10\.00 MB\/s, more than the 0\.55 MB\/s its film needs at 1\.10x/);
  parts.applySpeculativeHold();
  assert.equal(told.length, 1, "told only when it changes");
  parts.encodeOrchestrator.processorShortfall = () => null;
  parts.applySpeculativeHold();
  assert.deepEqual(told.map(({ held }) => held), [true, false]);
});

test("a swarm no faster than the film at the speed its deadlines need: not held", (t) => {
  const { parts, told } = wired(t);
  parts.encodeOrchestrator.processorShortfall = () => ({ ...SHORT, need: 1.5 });
  // 0.5 MB per film second at 1.5x needs 0.75 MB/s.
  parts.hostLoad.swarmRate = () => 0.7e6;
  parts.applySpeculativeHold();
  assert.equal(told.length, 0, "nothing was held, so nothing is said");
  parts.hostLoad.swarmRate = () => 0.8e6;
  parts.applySpeculativeHold();
  assert.equal(told.at(-1).held, true);
  assert.match(told.at(-1).because, /needing 1\.50x; the swarm gives 0\.80 MB\/s, more than the 0\.75 MB\/s its film needs at 1\.50x/);
});

test("an unmeasured swarm or film holds nothing back", (t) => {
  const { parts, told } = wired(t);
  parts.encodeOrchestrator.processorShortfall = () => ({ ...SHORT, need: Number.POSITIVE_INFINITY });
  parts.hostLoad.swarmRate = () => null;
  parts.applySpeculativeHold();
  parts.hostLoad.swarmRate = () => 10e6;
  parts.outputs.outputsOn = () => [];
  parts.applySpeculativeHold();
  assert.equal(told.length, 0);
});

test("the start forecast's wait is said in why the download was held", (t) => {
  const { parts, told } = wired(t);
  parts.encodeOrchestrator.processorShortfall = () => ({ ...SHORT, need: Number.POSITIVE_INFINITY, waitedFor: 1501 });
  parts.hostLoad.swarmRate = () => 10e6;
  parts.applySpeculativeHold();
  assert.equal(told.at(-1).held, true);
  assert.match(told.at(-1).because, /over 5s with a viewer waiting for its #1501 by the start forecast; the swarm gives/);
});

/**
 * A session shaped like a live one, with no encoder behind it and nothing of it
 * on disk (its directory is one that does not exist), registered on the manager.
 *
 * @param {object} parts
 * @param {{ id: string, key: string, dirPath: string }} params
 * @returns {object}
 */
function surfaceOutput(parts, { id, key, dirPath }) {
  return outputOn(parts, {
    id,
    key,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false }),
    dirPath,
    file: new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv" })
      .learn({ width: 1920, height: 1080, durationSeconds: 40 }),
    timeline: new Timeline({ boundaries: Array.from({ length: 11 }, (_, index) => index * 4), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false,
    transcodeAudio: true,
    audioTrackIndex: 0,
    audioSourceTrackIndex: 0,
    segmentCount: 10,
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 }
  });
}

test("a viewer the start forecast holds for an encoder's piece is told to whoever shares the processor", async (t) => {
  const { parts } = wired(t);
  const OUTPUT = "surface:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
  const session = surfaceOutput(parts, { id: "aaaaaaaabbbbcccc", key: OUTPUT, dirPath: path.join(os.tmpdir(), "speculative-hold-does-not-exist") });
  parts.segmentStore.keepInit(OUTPUT, Buffer.alloc(100, 1));
  // A viewer at the start over a fast link; nothing is made; the encoder is
  // predicted at 0.5x and each piece reads its own 10 MB of a file still
  // downloading at 50 MB/s.
  const viewer = { linkReading: () => viewerReading(session.id, 0), linkTransfers: () => [], progressAnswerBytes: () => null };
  parts.viewers.get = () => viewer;
  parts.encodeCost.projectedSpeedOf = () => 0.5;
  priceByProjection(parts);
  parts.sourceInputsFor = (_output, index) => [{ sourceId: "torrent:abc:0", ranges: [{ start: index * 1e7, end: (index + 1) * 1e7 }] }];
  let complete = false;
  let sourceRevision = 0;
  parts.getSourceStats = async () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: ++sourceRevision, validity: "valid", unknownReason: null };
    return { fileAvailable: complete, downloadSpeed: 50e6, fileOffset: 0, fileLength: 1e8,
      pieceLength: 1 << 20, sourceCapture: capture,
      downloadForecast: { measuredAt: Date.now(), global: true,
        ranges: [{ start: 0, end: 1e8, availableAt: complete ? Date.now() : Date.now() + 200 }],
        capture: { ...capture, startedAt: performance.now(), completedAt: performance.now() } } };
  };
  const waits = [];
  parts.encodeOrchestrator.noteViewerWaiting = (viewer, wait) => { waits.push({ viewer, wait }); };
  const held = (await parts.viewerRequests.getSessionProgress(session.id, "viewer-one")).playbackReadiness.holdingBy;
  assert.equal(held.kind, "production");
  assert.deepEqual(waits.at(-1), { viewer: "viewer-one", wait: { address: OUTPUT, index: held.segment } });
  // The whole file is here: the forecast waits for no encoder's input, and
  // what holds the viewer, if anything, is no production.
  complete = true;
  const after = (await parts.viewerRequests.getSessionProgress(session.id, "viewer-one")).playbackReadiness.holdingBy;
  assert.notEqual(after?.kind, "production");
  assert.deepEqual(waits.at(-1), { viewer: "viewer-one", wait: null });
});

test("the start forecast includes an unread segment ending within the seek tolerance", async (t) => {
  const { parts } = wired(t);
  const outputKey = "surface:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
  const session = surfaceOutput(parts, { id: "bbbbbbbbccccdddd", key: outputKey, dirPath: path.join(os.tmpdir(), "speculative-hold-boundary-does-not-exist") });
  parts.segmentStore.keepInit(outputKey, Buffer.alloc(100, 1));
  const viewer = { linkReading: () => viewerReading(session.id, 8.033, 2), linkTransfers: () => [], progressAnswerBytes: () => null };
  parts.viewers.get = () => viewer;
  parts.encodeCost.projectedSpeedOf = () => 0.5;
  priceByProjection(parts);
  parts.sourceInputsFor = (_output, index) => [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * 1e7, end: (index + 1) * 1e7 }] }];
  parts.getSourceStats = async () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: true, downloadSpeed: 50e6, fileOffset: 0, fileLength: 1e8,
      pieceLength: 1 << 20, sourceCapture: capture,
      downloadForecast: { measuredAt: Date.now(), global: true,
        ranges: [{ start: 0, end: 1e8, availableAt: Date.now() }],
        capture: { ...capture, startedAt: performance.now(), completedAt: performance.now() } } };
  };

  const readiness = (await parts.viewerRequests.getSessionProgress(session.id, "viewer-one")).playbackReadiness;

  assert.ok(readiness.delaySeconds > 16,
    "the missing segment ending just before the seek position must be encoded before the target segment");
  assert.equal(readiness.firstRequiredSegmentsSeconds, null,
    "the partial continuity delay must not be reported as the full first-frame estimate");
});
