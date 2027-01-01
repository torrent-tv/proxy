import assert from "node:assert/strict";
import path from "node:path";
import { performance } from "node:perf_hooks";
import Fastify from "fastify";
import { handleApiTranscodeSessionsProgressGet } from "../../../routes/api/transcode-sessions/progress/get.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { Output } from "../../../services/encode/output/Output.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../../services/media/SourceFile.js";
import { logger } from "../../../utils/logger.js";
import { openingForRequest, SourceWaitTrace } from "../../../utils/wait-trace.js";
import { SEEK_A, withSeek } from "../helpers/viewer-seeks.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { outputSpec } from "../helpers/output-spec.js";
import { captureOf, linkSampleOf, reportOf } from "../helpers/viewer-reports.js";
import { browserServices, NOW } from "./forecast-state-scene.js";
import { priceByProjection } from "./viewer-forecast.js";

export const OWNER = "proxy-prediction-owner";
export const ACTION = Object.freeze({ page: "page", action: "seek-first", revision: 1, consumer: "viewer", seekId: SEEK_A });
function modelScene(t, held) {
  let elapsed = 0;
  t.mock.method(Date, "now", () => NOW + elapsed);
  t.mock.method(performance, "now", () => 1_000_000 + elapsed);
  const { manager, store, root, cleanup } = managerWithOwnStore({ planless: true, ffmpegBin: null,
    startStopCost: { firstByteWaitSec: 0 }, availability: WHOLE_MACHINE });
  t.after(() => {
    clearInterval(manager.cleanupTimer);
    clearInterval(manager.budgetTimer);
    cleanup();
  });
  const sourceKey = "torrent:abc";
  const session = outputOn(manager, {
    id: "aaaaaaaabbbbcccc", key: "state:fmt=fmp4:grid=kf@0:video-only:v=0/copy",
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false }), dirPath: path.join(root, "film"),
    file: new SourceFile({ sourceKey, fileIndex: 0, name: "video.mkv", length: 1e8 })
      .learn({ width: 1920, height: 1080, durationSeconds: 40, bitrateKbps: 20_000 }),
    timeline: new Timeline({ boundaries: Array.from({ length: 11 }, (_, i) => 4 * i), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false, transcodeAudio: true, audioTrackIndex: 0, audioSourceTrackIndex: 0, segmentCount: 10,
    progress: { state: "running", processedSeconds: 4, startPositionSeconds: 0 }
  });
  store.keepInit(session.outputKey, Buffer.alloc(100, 1));
  const viewer = withSeek(manager.viewers.selectsFile("viewer", sourceKey, 0));
  manager.viewers.of(session, "viewer");
  manager.encodeCost.projectedSpeedOf = () => 0.5;
  priceByProjection(manager);
  manager.sourceInputsFor = (_output, index) => [{ sourceId: `${sourceKey}:0`,
    ranges: [{ start: index * 1e7, end: (index + 1) * 1e7 }] }];
  const at = performance.timeOrigin + performance.now();
  viewer.linkSample(linkSampleOf(100), Date.now());
  viewer.report({ ...reportOf(SEEK_A, 0), ...captureOf({ startedAt: at, completedAt: at }), sessionId: session.id,
    bufferedAheadSec: 0, bufferLimitSeconds: 30, appendEpoch: String(performance.timeOrigin), appendSnapshotAt: at,
    ...browserServices(), requestDemand: { available: true, snapshotAt: at, forwardLimitSeconds: 30,
      streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: null },
      open: [{ id: `GET /transcode/${session.id}/segment-00000.mp4 #1`, path: `/transcode/${session.id}/segment-00000.mp4`,
        method: "GET", link: "media", attempt: 1, releasedAgeMs: 1000, receivedBytes: 0 }], closed: [], cut: { open: 0, closed: 0 } }
  }, Date.now(), Date.now());
  const release = Promise.withResolvers();
  const gate = { held, release: release.resolve };
  t.after(gate.release);
  manager.getSourceStats = async () => {
    if (gate.held) await release.promise;
    const mark = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt: mark, completedAt: mark, revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: false, downloadSpeed: 50e6, fileOffset: 0, fileLength: 1e8, pieceLength: 1 << 20,
      sourceCapture: capture, downloadForecast: { measuredAt: Date.now(), ranges: [], plannedBytes: 0, capture } };
  };
  const forecasts = [];
  const note = manager.forecastDiagnostics.note.bind(manager.forecastDiagnostics);
  manager.forecastDiagnostics.note = (...args) => { forecasts.push(args); return note(...args); };
  const lines = [];
  t.mock.method(logger, "info", line => lines.push(line));
  return { manager, session, viewer, forecasts, gate, lines, advance: ms => { elapsed += ms; } };
}

export async function progressScene(t, { held = false, onRecord = null, onAdmitted = null, enableTimers = true } = {}) {
  if (enableTimers) t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const scene = modelScene(t, held);
  const app = Fastify();
  t.after(() => app.close());
  const rows = [];
  const { viewerRequests } = scene.manager;
  const trace = new SourceWaitTrace({ incarnation: OWNER, emit: row => { onRecord?.(row); rows.push(row); },
    ownsContext: (req, scope, source, registration) => viewerRequests.traceOwnershipOf(scope, req, source, registration) });
  trace.install(app);
  app.get("/api/transcode-sessions/:sessionId/progress", (req, reply) =>
    handleApiTranscodeSessionsProgressGet(req, reply, { viewerRequests, openingForRequest }));
  const demands = new Map();
  app.get("/api/sources/:sourceKey/files", req => {
    const observation = openingForRequest(req);
    if (observation) {
      demands.set(observation.openingContext.request, observation);
      onAdmitted?.(observation);
    }
    return { admitted: Boolean(observation) };
  });
  await app.ready();
  const headersOf = (request, scope, generation) => ({ "x-ttv-actual-context": JSON.stringify({ ...scope, request }),
    "x-ttv-opening-generation": String(generation) });
  async function ask(request, scope = ACTION, generation = 7) {
    const url = `/api/transcode-sessions/${scene.session.id}/progress?consumer=${scope.consumer}`;
    const headers = request === null ? {} : headersOf(request, scope, generation);
    const response = await app.inject({ method: "GET", url, headers });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().playbackReadiness;
  }
  const diagnostic = () => {
    const prefix = `playback readiness ${scene.session.id} consumer=viewer `;
    const line = scene.lines.findLast(line => line.startsWith(prefix));
    assert.ok(line, "the real forecast reports its calculated model facts");
    return JSON.parse(line.slice(prefix.length));
  };
  async function admit(request, scope = ACTION, generation = 7) {
    const source = encodeURIComponent(scene.session.file.sourceKey);
    const response = await app.inject({ method: "GET", url: `/api/sources/${source}/files?consumerId=${scope.consumer}`,
      headers: headersOf(request, scope, generation) });
    assert.ok(response.json().admitted, response.body);
    const observation = demands.get(request);
    assert.ok(observation?.isDemandCurrent(), "a real accepted source request owns continuing demand");
    return observation;
  }
  return { ...scene, ask, admit, rows, trace, diagnostic };
}

export const beginnings = (rows, kind) => rows.filter(row => row.event === "prediction-cut" && row.phase === "begin" && row.kind === kind);
export const atomsOf = (rows, cut) => rows.filter(row => row.event === "prediction-atom" && row.cut === cut);
export const references = rows => rows.filter(row => row.event === "prediction-reference");
export const readiness = rows => rows.filter(row => row.event === "readiness-observation");
