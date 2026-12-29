import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { performance } from "node:perf_hooks";
import { handleApiSourceFilesGet } from "../../routes/api/sources/files/get.js";
import { handleApiSourceStatsGet } from "../../routes/api/sources/stats/get.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { activeFrameReason } from "../../services/server/frame-forecast.js";
import { logger } from "../../utils/logger.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { waitingViewerScene } from "./support/forecast-state-scene.js";

const SOURCE = "torrent:abc";
const CONSUMER = "viewer";
const endpoint = "first-advancing-audio-ready-frame";
const fields = (request = "0", revision = "0", action = "frame-1") =>
  ({ frameAction: action, frameRevision: revision, frameRequest: request });

/** A known source with two video files and a sidecar, all plain values. */
function sourceScene(t, { selected = true } = {}) {
  const viewers = new Viewers();
  const viewer = selected ? viewers.selectsFile(CONSUMER, SOURCE, 1) : viewers.selectsSource(CONSUMER, SOURCE);
  withSeek(viewer);
  const playbackState = new ViewerPlaybackState();
  const viewerRequests = new ViewerRequests({ viewers, viewerPlaybackState: playbackState });
  const torrent = { name: "Series", infoHash: "abc", files: [
    { path: "Series/01.mkv", length: 100 }, { path: "Series/02.mkv", length: 200 },
    { path: "Series/02.srt", length: 8 } ], uploaded: 0, uploadSpeed: 0, done: true };
  const sample = {
    downloadSpeed: 120, fileProgress: 0.5, fileLength: 200, fileDownloaded: 100,
    headerBytes: 20, headerDownloadedBytes: 10, numPeers: 1, fileAvailable: false,
    sourceCapture: { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt: 12, completedAt: 19, revision: 3, validity: "valid", unknownReason: null }
  };
  let now = 10;
  t.mock.method(performance, "now", () => ++now);
  const deps = { viewers, viewerRequests, sourceRegistry: { get: key => key === SOURCE ? { sourceType: "magnet", source: "unused" } : null },
    torrentPool: { getTorrent: async () => torrent, knownTorrent: () => torrent,
      getFileStats: async () => { now = Math.max(now, 20); return sample; } } };
  return { viewer, viewers, playbackState, deps, sample, torrent,
    files: async (scope = fields()) => {
      const reply = fastifyReply();
      await handleApiSourceFilesGet({ params: { sourceKey: SOURCE }, query: { consumerId: CONSUMER, ...scope } }, reply, deps);
      return reply;
    },
    stats: async (scope = fields("1"), fileIndex = "1") => {
      const reply = fastifyReply();
      await handleApiSourceStatsGet({ params: { sourceKey: SOURCE }, query: { consumer: CONSUMER, fileIndex, ...scope } }, reply, deps);
      return reply;
    }
  };
}

/** Check the public reference and no proxy-owned full-frame point. */
function scoped(forecast, { phase, request = 0, revision = 0, action = "frame-1", fileIndex = 1, seekId = SEEK_A, state }) {
  assert.ok(forecast, `AC-1: the scoped ${phase} reply must contain frameForecast`);
  assert.equal(forecast.endpoint, endpoint);
  assert.deepEqual(forecast.action, { id: action, revision });
  assert.equal(forecast.requestRevision, request);
  assert.equal(forecast.sourceKey, SOURCE);
  assert.equal(forecast.fileIndex, fileIndex);
  assert.equal(forecast.seekId, seekId);
  assert.equal(forecast.phase, phase);
  if (state !== undefined) assert.equal(forecast.state, state);
  assert.ok(["available", "unknown"].includes(forecast.state));
  if (forecast.state === "unknown") assert.ok(typeof forecast.reason === "string" && forecast.reason.length > 0);
  else assert.equal(forecast.reason, null);
  assert.equal(forecast.pointMs, null, "AC-3: the proxy cannot claim a complete browser frame point");
}

function selectedFile(body) {
  return body.files.find(file => file.fileIndex === 1);
}

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

test("the file list identifies the selected video's frame action but says its proxy contribution is unknown",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const reply = await scene.files();
    assert.equal(reply.status, 200);
    scoped(selectedFile(reply.body).frameForecast, { phase: "file", state: "unknown" });
    assert.equal(reply.body.files.find(file => file.kind === "subtitle").frameForecast, undefined);
    assert.notEqual(reply.body.files.find(file => file.fileIndex === 0).frameForecast?.state, "available");
    assert.equal(scene.viewer.source.selectedFileIndex, 1);
  });

test("request receipt, file capture and response preparation retain their ordered proxy marks",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const reply = await scene.files();
    const marks = reply.body.sourceSnapshotTransport;
    assert.ok(marks, "AC-2: a file snapshot requires its own capture transport marks");
    assert.equal(marks.clockEpoch, performance.timeOrigin);
    assert.equal(marks.snapshotClockEpoch, performance.timeOrigin);
    const { requestReceivedAtProxyMs: receive, snapshotStartedAtProxyMs: start,
      snapshotCompletedAtProxyMs: end, responsePreparedAtProxyMs: prepare } = marks;
    assert.ok([receive, start, end, prepare].every(Number.isFinite));
    assert.ok(receive <= start && start <= end && end <= prepare);
  });

test("scoped statistics name missing evidence with no known source or with pending worker results",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const { torrentPool } = scene.deps;
    torrentPool.knownTorrent = () => null;
    let reply = await scene.stats(fields("1"));
    assert.equal(reply.status, 202);
    assert.equal(reply.body.pending, true);
    scoped(reply.body.frameForecast, { phase: "source", request: 1, state: "unknown" });
    torrentPool.knownTorrent = () => scene.torrent;
    torrentPool.getFileStats = async () => ({ pending: true });
    reply = await scene.stats(fields("2"));
    assert.equal(reply.status, 202);
    scoped(reply.body.frameForecast, { phase: "source", request: 2, state: "unknown" });
  });

test("the populated worker reply keeps the action scope and original capture, not a new serialization clock",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const reply = await scene.stats(fields("5", "2", "frame-19"));
    assert.equal(reply.status, 200);
    scoped(reply.body.frameForecast, { phase: "source", request: 5, revision: 2, action: "frame-19" });
    assert.equal(reply.body.downloadSpeed, 120);
    assert.deepEqual(reply.body.sourceCapture, scene.sample.sourceCapture);
    const marks = reply.body.sourceSnapshotTransport;
    assert.equal(marks.snapshotClockEpoch, scene.sample.sourceCapture.clockEpoch);
    assert.equal(marks.snapshotStartedAtProxyMs, 12);
    assert.equal(marks.snapshotCompletedAtProxyMs, 19);
    assert.ok(marks.requestReceivedAtProxyMs <= 12 && marks.responsePreparedAtProxyMs >= 19);
  });

test("an invalid worker capture keeps its missing boundaries unknown even after a valid answer",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const known = await scene.stats(fields("7"));
    scoped(known.body.frameForecast, { phase: "source", request: 7 });
    scene.sample.sourceCapture = { ...scene.sample.sourceCapture, validity: "unknown", unknownReason: "worker-clock-unavailable" };
    const missing = await scene.stats(fields("8"));
    scoped(missing.body.frameForecast, { phase: "source", request: 8, state: "unknown" });
    assert.equal(missing.body.sourceSnapshotTransport.snapshotStartedAtProxyMs, null);
    assert.equal(missing.body.sourceSnapshotTransport.snapshotCompletedAtProxyMs, null);
    // The body still carries the actual worker's stated scope, not an invented capture.
    assert.deepEqual(missing.body.sourceCapture, scene.sample.sourceCapture);
  });

test("unscoped discovery does not select a video and malformed frame fields cannot make evidence available",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t, { selected: false });
    const listing = await scene.files({});
    assert.equal(scene.viewer.source.selectedFileIndex, null);
    assert.ok(listing.body.files.every(file => file.frameForecast?.state !== "available"));
    scene.viewers.selectsFile(CONSUMER, SOURCE, 1);
    const valid = await scene.stats(fields(String(Number.MAX_SAFE_INTEGER), "0"));
    scoped(valid.body.frameForecast, { phase: "source", request: Number.MAX_SAFE_INTEGER });
    for (const patch of [
      { frameAction: "other-1" }, { frameAction: "frame-" }, { frameRevision: "-1" }, { frameRevision: "1.5" },
      { frameRevision: String(Number.MAX_SAFE_INTEGER + 1) }, { frameRequest: "1e2" }, { frameRequest: "" },
      { frameRequest: String(Number.MAX_SAFE_INTEGER + 1) }
    ]) {
      const malformed = await scene.stats({ ...fields("3"), ...patch });
      assert.equal(malformed.body.frameForecast, undefined, JSON.stringify(patch));
      assert.equal(malformed.body.frameForecast?.pointMs ?? null, null);
    }
  });

test("a metadata request that outlives its viewer cannot supply forecast evidence to the replacement",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const before = await scene.files();
    scoped(selectedFile(before.body).frameForecast, { phase: "file", state: "unknown" });
    const entered = deferred();
    const result = deferred();
    scene.deps.torrentPool.getTorrent = () => { entered.resolve(); return result.promise; };
    const old = scene.files(fields("1"));
    await entered.promise;
    scene.viewers.hasGone(CONSUMER);
    const replacement = scene.viewers.selectsFile(CONSUMER, SOURCE, 1);
    result.resolve(scene.torrent);
    const late = await old;
    assert.notEqual(replacement, scene.viewer);
    assert.equal(scene.playbackState.waitCount(replacement), 0);
    if (late.status === 200) assert.equal(selectedFile(late.body).frameForecast, undefined);
  });

test("a statistics request that outlives its viewer cannot supply forecast evidence to the replacement",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const before = await scene.stats(fields("1"));
    scoped(before.body.frameForecast, { phase: "source", request: 1 });
    const entered = deferred();
    const result = deferred();
    scene.deps.torrentPool.getFileStats = () => { entered.resolve(); return result.promise; };
    const old = scene.stats(fields("2"));
    await entered.promise;
    scene.viewers.hasGone(CONSUMER);
    const replacement = scene.viewers.selectsFile(CONSUMER, SOURCE, 1);
    result.resolve(scene.sample);
    const late = await old;
    assert.notEqual(replacement, scene.viewer);
    assert.equal(scene.playbackState.waitCount(replacement), 0);
    if (late.status === 200) assert.equal(late.body.frameForecast, undefined);
  });

function activeRoute(scene, request = "4", scope = {}) {
  const reply = fastifyReply();
  return handleApiTranscodeSessionsProgressGet({ params: { sessionId: scene.session.id },
    query: { consumer: CONSUMER, ...fields(request), ...scope } }, reply, scene.manager).then(() => reply);
}

test("active progress keeps the action, reports duplicate request order, and does not price the browser frame",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const first = await activeRoute(scene);
    assert.equal(first.status, 200);
    assert.ok(first.body.playbackReadiness.delaySeconds > 0, "the component delay has a real finite value");
    scoped(first.body.frameForecast, { phase: "active", request: 4, fileIndex: 0 });
    scene.advance(1000);
    const duplicate = await activeRoute(scene);
    scoped(duplicate.body.frameForecast, { phase: "active", request: 4, fileIndex: 0 });
    assert.equal(duplicate.body.frameForecast.pointMs, null);
  });

test("a newer progress stub explicitly reports missing evidence while the statistics read is in flight",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true, held: true });
    const old = activeRoute(scene, "7");
    await scene.settle();
    assert.equal(scene.gate.calls.length, 1);
    const stub = await scene.outcome(activeRoute(scene, "8"));
    scene.gate.release();
    const completed = await old;
    assert.equal(stub.pending, undefined, "the later request does not wait for the other forecast");
    assert.equal(stub.value.body.playbackReadiness.reason, "forecast-running");
    scoped(stub.value.body.frameForecast, { phase: "active", request: 8, fileIndex: 0, state: "unknown" });
    assert.equal(stub.value.body.snapshotTransport.snapshotAtProxyMs, null);
    scoped(completed.body.frameForecast, { phase: "active", request: 7, fileIndex: 0 });
  });

test("retained progress states the time of its remaining delay without claiming a new snapshot",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const first = await activeRoute(scene, "4");
    scoped(first.body.frameForecast, { phase: "active", request: 4, fileIndex: 0 });
    const original = first.body.snapshotTransport;
    assert.equal(scene.viewer.progressAnswerBytes(), first.bytes);
    assert.ok(Number.isFinite(original.snapshotAtProxyMs));
    assert.ok(Number.isFinite(original.delayStatedAtProxyMs));
    scene.advance(1000);
    const retained = await activeRoute(scene, "5");
    scoped(retained.body.frameForecast, { phase: "active", request: 5, fileIndex: 0 });
    assert.ok(retained.body.playbackReadiness.stored, "the second answer is kept");
    const marks = retained.body.snapshotTransport;
    assert.equal(marks.snapshotAtProxyMs, null);
    assert.ok(marks.delayStatedAtProxyMs > original.delayStatedAtProxyMs);
    assert.ok(marks.delayStatedAtProxyMs <= marks.responsePreparedAtProxyMs);
    assert.equal(scene.viewer.progressAnswerBytes(), retained.bytes);
  });

test("a seek during a scoped progress read: the answer names the seek it was asked under and has no frame reference",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const before = await activeRoute(scene);
    scoped(before.body.frameForecast, { phase: "active", request: 4, fileIndex: 0 });
    scene.gate.held = true;
    scene.advance(60_000);
    const pending = activeRoute(scene, "5");
    await scene.settle();
    assert.ok(scene.gate.pending.length > 0, "the next request is reading new statistics");
    withSeek(scene.viewer, SEEK_B);
    scene.gate.release();
    const left = await pending;
    assert.equal(left.status, 200);
    assert.equal(left.body.seekId, SEEK_A);
    assert.equal(left.body.frameForecast, undefined);
  });

test("a cancelled metadata request sends no scoped answer and removes its subscription",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    const before = await scene.files();
    scoped(selectedFile(before.body).frameForecast, { phase: "file", state: "unknown" });
    const never = deferred();
    scene.deps.torrentPool.getTorrent = () => never.promise;
    const reply = fastifyReply();
    reply.raw = new EventEmitter();
    const pending = handleApiSourceFilesGet({ params: { sourceKey: SOURCE }, query: { consumerId: CONSUMER, ...fields("9") } }, reply, scene.deps);
    assert.equal(reply.raw.listenerCount("close"), 1);
    reply.raw.emit("close");
    await pending;
    assert.equal(reply.text, undefined);
    assert.equal(reply.raw.listenerCount("close"), 0);
  });


test("one selected file retains its frame reference from the file list through source stats and active progress",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const facts = { name: "Film", infoHash: "abc", files: [{ path: "video.mkv", length: 100_000_000 }],
      uploadSpeed: 0, uploaded: 0, done: true };
    const arrived = deferred();
    const entered = deferred();
    const deps = { viewers: scene.manager.viewers, viewerRequests: scene.manager.viewerRequests,
      sourceRegistry: { get: () => ({ sourceType: "magnet", source: "unused" }) },
      torrentPool: { getTorrent: async () => facts, knownTorrent: () => facts,
        getFileStats: () => { entered.resolve(); return arrived.promise; } } };
    const list = fastifyReply();
    await handleApiSourceFilesGet({ params: { sourceKey: SOURCE }, query: { consumerId: CONSUMER, ...fields("1") } }, list, deps);
    scoped(list.body.files[0].frameForecast, { phase: "file", request: 1, fileIndex: 0, state: "unknown" });
    const stat = fastifyReply();
    const pending = handleApiSourceStatsGet({ params: { sourceKey: SOURCE },
      query: { consumer: CONSUMER, fileIndex: "0", ...fields("2") } }, stat, deps);
    await entered.promise;
    const progress = await activeRoute(scene, "3");
    arrived.resolve({ downloadSpeed: 1_000_000, fileLength: 100_000_000, fileProgress: 0.5,
      fileDownloaded: 50_000_000, headerBytes: 20, headerDownloadedBytes: 10, numPeers: 1 });
    await pending;
    scoped(progress.body.frameForecast, { phase: "active", request: 3, fileIndex: 0 });
    scoped(stat.body.frameForecast, { phase: "source", request: 2, fileIndex: 0 });
  });

test("a scoped progress read whose output disappears produces no frame forecast",
  { timeout: 5000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true, held: true });
    const pending = activeRoute(scene, "2");
    await scene.settle();
    const told = await activeRoute(scene, "3");
    await scene.manager.lifecycle.disposeSession(scene.session.id);
    scene.gate.release();
    const lost = await pending;
    scoped(told.body.frameForecast, { phase: "active", request: 3, fileIndex: 0, state: "unknown" });
    assert.equal(lost.status, 404);
    assert.equal(lost.body.frameForecast, undefined);
    assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 0);
  });


test("a finite continuity estimate needs its version, stated time and remaining delay", () => {
  const valid = { version: 1, delayStatedAtProxyMs: 200, ready: false, delaySeconds: 2 };
  assert.equal(activeFrameReason(valid, false), null);
  for (const patch of [{ version: 2 }, { delayStatedAtProxyMs: undefined }, { delaySeconds: null }, { delaySeconds: -1 }]) {
    assert.equal(activeFrameReason({ ...valid, ...patch }, false), "readiness-measurement-unavailable");
  }
  assert.equal(activeFrameReason({ ...valid, ready: true, delaySeconds: null }, false), null);
});

test("failed output and unresolved required subtitles preclude a proxy contribution", () => {
  const valid = { version: 1, delayStatedAtProxyMs: 200, ready: false, delaySeconds: 2 };
  assert.equal(activeFrameReason(valid, true), "output-failed");
  assert.equal(activeFrameReason({ ...valid, subtitles: { ready: false, unknown: "subtitle-source-arrival-unknown" } }, false),
    "subtitle-source-arrival-unknown");
  assert.equal(activeFrameReason({ ...valid, subtitles: { ready: false } }, false), "subtitle-finish-unavailable");
  assert.equal(activeFrameReason({ ...valid, subtitles: { ready: false, finishSeconds: 1 } }, false), null);
});

const sourceProjection = { sourceKey: SOURCE, fileIndex: 1, phase: "source", reason: "source-readiness-unavailable" };
function forecastAccess(scene) {
  return {
    capture: (request = "0") => scene.deps.viewerRequests.frameScopeOf(CONSUMER, fields(request)),
    reply: (scope, projection = sourceProjection) => scene.deps.viewerRequests.frameForecastFor(scope, projection)
  };
}

test("a source-phase scope names the viewer's adopted seek, and none before the first", { timeout: 5000 }, t => {
  const scene = sourceScene(t);
  const access = forecastAccess(scene);
  withSeek(scene.viewer, SEEK_B);
  scoped(access.reply(access.capture()), { phase: "source", seekId: SEEK_B, state: "unknown" });
  scene.viewer.seek = null;
  scoped(access.reply(access.capture()), { phase: "source", seekId: null, state: "unknown" });
});

test("a scope captured before the first seek is not of that seek", { timeout: 5000 }, t => {
  const scene = sourceScene(t);
  const access = forecastAccess(scene);
  scene.viewer.seek = null;
  const old = access.capture();
  withSeek(scene.viewer, SEEK_A);
  assert.equal(access.reply(old), undefined);
  scoped(access.reply(access.capture()), { phase: "source", seekId: SEEK_A, state: "unknown" });
});

test("a later seek, file selection, source replacement or absent viewer invalidates a held scope", { timeout: 5000 }, t => {
  const scene = sourceScene(t);
  const access = forecastAccess(scene);
  const oldSeek = access.capture();
  withSeek(scene.viewer, SEEK_B);
  assert.equal(access.reply(oldSeek), undefined);
  const oldFile = access.capture();
  scene.viewers.selectsFile(CONSUMER, SOURCE, 0);
  assert.equal(access.reply(oldFile), undefined);
  scene.viewers.selectsFile(CONSUMER, SOURCE, 1);
  const oldSource = access.capture();
  scene.viewers.selectsFile(CONSUMER, "torrent:other", 1);
  scene.viewers.selectsFile(CONSUMER, SOURCE, 1);
  assert.equal(access.reply(oldSource), undefined);
  const oldViewer = access.capture();
  scene.viewer.gone = true;
  assert.equal(access.reply(oldViewer), undefined);
});

test("the scope cannot refer to a different source or make another file available", { timeout: 5000 }, t => {
  const scene = sourceScene(t);
  const access = forecastAccess(scene);
  assert.equal(access.reply(access.capture(), { ...sourceProjection, sourceKey: "torrent:other" }), undefined);
  const other = access.reply(access.capture(), { ...sourceProjection, fileIndex: 0, reason: null });
  assert.equal(other.state, "unknown");
  assert.equal(other.reason, "file-selection-unavailable");
});

test("an active reference names the adopted seek", { timeout: 5000 }, t => {
  const scene = waitingViewerScene(t, { fixedClock: true });
  withSeek(scene.viewer, SEEK_B);
  const requests = scene.manager.viewerRequests;
  const scope = requests.frameScopeOf(CONSUMER, fields());
  scoped(requests.frameForecastFor(scope, { sourceKey: SOURCE, fileIndex: 0, phase: "active", reason: null }),
    { phase: "active", fileIndex: 0, seekId: SEEK_B, state: "available" });
});

test("reordered source answers and duplicates do not move the logged selected contribution backwards", { timeout: 5000 }, t => {
  const scene = sourceScene(t);
  const access = forecastAccess(scene);
  const records = [];
  t.mock.method(logger, "info", message => records.push(message));
  const late = access.capture("1");
  access.reply(access.capture("3"), { ...sourceProjection, reason: "source-stats-pending" });
  access.reply(late);
  access.reply(access.capture("4"), { ...sourceProjection, reason: "source-stats-pending" });
  assert.equal(records.filter(line => line.includes("[frame-forecast]")).length, 1);
});

test("a worker capture requires a valid owner, clock, revision and ordered boundaries", { timeout: 5000 }, async t => {
  const scene = sourceScene(t);
  const original = scene.sample.sourceCapture;
  for (const change of [{ owner: "browser" }, { clock: "wall" }, { clockEpoch: null }, { revision: 1.5 }, { completedAt: 11 }]) {
    scene.sample.sourceCapture = { ...original, ...change };
    const reply = await scene.stats();
    assert.equal(reply.body.sourceSnapshotTransport.snapshotStartedAtProxyMs, null, JSON.stringify(change));
    assert.equal(reply.body.sourceSnapshotTransport.snapshotCompletedAtProxyMs, null);
  }
});

const terminalInput = { kind: "terminal", reason: "source-input-exceeds-memory-capacity", message: "one piece is larger than memory" };

for (const track of ["picture", "soundtrack"]) {
  test(`a terminal ${track} input reported during a pending progress read invalidates the first-frame contribution`,
    { timeout: 5000 }, async t => {
      const scene = waitingViewerScene(t, { fixedClock: true, held: true, soundtrack: track === "soundtrack" });
      const output = track === "picture" ? scene.session : scene.manager.renditions.playbackAudioOutputFor(scene.session, CONSUMER);
      assert.ok(output);
      assert.notEqual(scene.manager.encodeRuns.wireStateOf(output), "failed");
      const pending = activeRoute(scene, "7");
      await scene.settle();
      assert.ok(scene.gate.pending.length > 0, "the forecast is reading source statistics before the failure");
      const previous = scene.manager.encodeInputs.failureOf.bind(scene.manager.encodeInputs);
      t.mock.method(scene.manager.encodeInputs, "failureOf", candidate => candidate === output ? terminalInput : previous(candidate));
      assert.equal(scene.manager.encodeRuns.wireStateOf(output), "failed", "the encoding owner now reports terminal failure");
      scene.gate.release();
      const reply = await pending;
      assert.equal(reply.status, 200);
      assert.equal(reply.body.state, "failed", "the response must reflect the current required output failure");
      scoped(reply.body.frameForecast, { phase: "active", request: 7, fileIndex: 0, state: "unknown" });
      assert.equal(reply.body.frameForecast.reason, "output-failed");
      assert.equal(reply.body.warmupPercent, null);
      assert.equal(reply.body.warmupRemainingSeconds, null);
      assert.match(reply.body.error, /one piece is larger than memory/);
    });
}

test("a source registered in place of another ends the seek of the one before: progress names no seek until one in the new source (AC 3.2)",
  { timeout: 5000 }, async t => {
    const scene = sourceScene(t);
    withSeek(scene.viewers.selectsFile(CONSUMER, "torrent:before", 1));
    scene.viewers.sourceRegistered(CONSUMER, SOURCE);
    let reply = await scene.stats(fields("1"));
    assert.equal(reply.body.frameForecast.seekId ?? null, null);
    withSeek(scene.viewers.selectsFile(CONSUMER, SOURCE, 1), SEEK_B);
    reply = await scene.stats(fields("2"));
    assert.equal(reply.body.frameForecast.seekId, SEEK_B);
  });

test("a source registered again keeps the seek in it (AC 3.2)", { timeout: 5000 }, async t => {
  const scene = sourceScene(t);
  scene.viewers.sourceRegistered(CONSUMER, SOURCE);
  const reply = await scene.stats(fields("1"));
  assert.equal(reply.body.frameForecast.seekId, SEEK_A);
});
