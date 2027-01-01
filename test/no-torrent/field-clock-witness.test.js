import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import Fastify from "fastify";
import { validateActualTrace } from "../../contract/envelope.js";
import { handleApiSourceFilesGet } from "../../routes/api/sources/files/get.js";
import { handleApiSourceStatsGet } from "../../routes/api/sources/stats/get.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace, openingForRequest } from "../../utils/wait-trace.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

const OWNER = "25106343-40b6-4c54-9a7a-fbef5b313535";
const SOURCE = "fixture-source";
const VIEWER = "viewer";
const scoped = Object.freeze({ page: "page", action: "frame-1", revision: 3, consumer: VIEWER, seekId: SEEK_A, request: "request-6" });
const metadata = scope => ({ ...scope, owner: OWNER, epoch: String(performance.timeOrigin) });
const headers = scope => ({
  "x-ttv-wait-trace": "page",
  "x-ttv-wait-attempt": "1",
  "x-ttv-wait-operation": "b1",
  "x-ttv-actual-context": JSON.stringify(scope),
  "x-ttv-opening-generation": "2"
});

function clockWitness(producer, phase) {
  return { version: 2, producer, incarnation: producer === "browser" ? scoped.page : OWNER,
    sequence: 10, at: 100, event: "clock-witness", ...metadata(scoped), phase, boundaryAt: 90 };
}

test("clock witnesses admit only exact owner-local boundaries and scoped request identities", () => {
  for (const [producer, phase] of [["browser", "send"], ["browser", "receipt"], ["proxy", "accept"], ["proxy", "prepare"]]) {
    const row = clockWitness(producer, phase);
    assert.equal(validateActualTrace(row), null, "AC-2: a native exact clock witness must be accepted");
    assert.equal(validateActualTrace({ ...row, boundaryAt: row.at }), null);
    assert.equal(validateActualTrace({ ...row, boundaryAt: 0 }), null);
    for (const patch of [
      { consumer: undefined }, { seekId: undefined }, { request: undefined }, { revision: -1 },
      { owner: "unknown" }, { owner: "magnet:private" }, { epoch: "unknown" }, { epoch: undefined },
      { incarnation: "unrelated" }, { boundaryAt: -1 }, { boundaryAt: Infinity },
      { boundaryAt: row.at + 0.001 }, { boundaryAt: undefined }, { private: "private-name.mkv" },
      { phase: producer === "browser" ? "accept" : "send" }, { producer: "worker" }
    ]) assert.ok(validateActualTrace({ ...row, ...patch })?.reason, JSON.stringify(patch));
  }
});

test("positive clock records retain the exact consumer without invalidating the legacy record", () => {
  const { consumer, ...context } = scoped;
  const legacy = { version: 2, producer: "browser", incarnation: scoped.page, sequence: 10, at: 30,
    event: "clock", ...context, owner: OWNER, epoch: String(performance.timeOrigin), sentAt: 10, receiptAt: 30,
    receivedAt: 100, captureStart: 101, captureEnd: 102, preparedAt: 103, ageMinMs: 1, ageMaxMs: 19 };
  assert.equal(validateActualTrace(legacy), null, "legacy clock records remain parseable");
  assert.equal(validateActualTrace({ ...legacy, consumer }), null, "new clock evidence names exact consumer");
  assert.ok(validateActualTrace({ ...legacy, consumer: "magnet:private" })?.reason);
});

async function scene(t) {
  const app = Fastify();
  t.after(() => app.close());
  let tick = 100;
  t.mock.method(performance, "now", () => ++tick);
  const viewers = new Viewers();
  const viewer = withSeek(viewers.selectsFile(VIEWER, SOURCE, 0));
  const output = { id: "output", file: { sourceKey: SOURCE, fileIndex: 0 } };
  const requests = new ViewerRequests({ viewers, outputs: { get: id => id === output.id ? output : null },
    viewerPlaybackState: new ViewerPlaybackState(), planEncodersSoon() {} });
  requests.getSessionProgress = async () => ({ sessionId: output.id, seekId: viewer.seek.id,
    playbackReadiness: { snapshotClockEpoch: performance.timeOrigin + 1, snapshotAtProxyMs: 15, delayStatedAtProxyMs: null } });
  requests.noteProgressAnswer = () => {};
  const records = [];
  const trace = new SourceWaitTrace({ incarnation: OWNER, now: () => performance.now(), emit: row => records.push(row),
    ownsContext: (req, actual, sourceKey, registration) => requests.traceOwnershipOf(actual, req, sourceKey, registration) });
  trace.install(app);
  const torrent = { name: "fixture", infoHash: "fixture", files: [{ path: "fixture.mkv", length: 100 }], done: true };
  const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin + 1,
    startedAt: 12, completedAt: 19, revision: 3, validity: "valid", unknownReason: null };
  const pool = { getTorrent: async () => torrent, knownTorrent: () => torrent,
    getFileStats: async () => ({ downloadSpeed: 10, fileProgress: 0.5, fileLength: 100, fileDownloaded: 50, numPeers: 1, sourceCapture: capture }) };
  const deps = { viewers, viewerRequests: requests, openingForRequest, torrentPool: pool,
    sourceRegistry: { get: key => key === SOURCE ? { sourceType: "magnet", source: "unused" } : null } };
  app.get("/api/sources/:sourceKey/files", (req, reply) => handleApiSourceFilesGet(req, reply, deps));
  app.get("/api/sources/:sourceKey/stats", (req, reply) => handleApiSourceStatsGet(req, reply, deps));
  app.get("/api/transcode-sessions/:sessionId/progress", (req, reply) => handleApiTranscodeSessionsProgressGet(req, reply, deps));
  return { records, pool, viewer, async get(kind, scope = scoped, supplied = headers(scope)) {
    const query = new URLSearchParams({ frameAction: scope.action, frameRevision: String(scope.revision), frameRequest: "6" });
    if (kind === "files") query.set("consumerId", VIEWER);
    else query.set("consumer", VIEWER);
    if (kind === "stats") query.set("fileIndex", "0");
    const path = kind === "progress" ? "/api/transcode-sessions/output/progress" : `/api/sources/${SOURCE}/${kind}`;
    const response = await app.inject({ method: "GET", url: `${path}?${query}`, headers: supplied });
    assert.ok([200, 202].includes(response.statusCode), response.body);
    const body = response.json();
    return { body, timing: body.snapshotTransport ?? body.sourceSnapshotTransport };
  } };
}

function assertPair(records, context, timing) {
  assert.deepEqual(timing.traceClock, metadata(context), "AC-2: transport uses the exact accepted request and native identity");
  const pair = records.filter(row => row.event === "clock-witness" && row.request === context.request);
  assert.deepEqual(pair.map(row => row.phase), ["accept", "prepare"], "exactly one pair per accepted request");
  assert.deepEqual(pair.map(row => row.boundaryAt), [timing.requestReceivedAtProxyMs, timing.responsePreparedAtProxyMs]);
  for (const row of pair) {
    assert.equal(validateActualTrace(row), null);
    assert.deepEqual(Object.fromEntries(Object.keys(metadata(context)).map(key => [key, row[key]])), metadata(context));
    assert.deepEqual([row.producer, row.incarnation], ["proxy", OWNER]);
    assert.ok(row.at >= row.boundaryAt);
  }
  assert.ok(pair[0].sequence < pair[1].sequence);
}

for (const kind of ["files", "stats", "progress"]) {
  test(`the real ${kind} route returns the native request clock and exact captured boundary pair`,
    { timeout: 5000 }, async t => {
      const fixture = await scene(t);
      const first = await fixture.get(kind);
      if (kind !== "progress") {
        const ordinary = fixture.records.filter(row => row.event === "opening-witness" && row.request === scoped.request);
        assert.deepEqual(ordinary.map(row => row.phase), ["accept", "prepare"]);
        assert.notEqual(ordinary[0].at, first.timing.requestReceivedAtProxyMs);
        assert.notEqual(ordinary[1].at, first.timing.responsePreparedAtProxyMs);
      }
      if (kind !== "files") assert.notEqual(first.timing.snapshotClockEpoch, first.timing.clockEpoch,
        "an incompatible worker epoch is not overwritten by native transport evidence");
      assertPair(fixture.records, scoped, first.timing);
      fixture.viewer.seek = { ...fixture.viewer.seek, id: SEEK_B };
      const replacement = { ...scoped, seekId: SEEK_B, revision: 4, request: "request-7" };
      const second = await fixture.get(kind, replacement);
      assertPair(fixture.records, replacement, second.timing);
      assertPair(fixture.records, scoped, first.timing);
    });
}

test("a pending real stats response binds its own accepted timing without inventing capture bounds",
  { timeout: 5000 }, async t => {
    const fixture = await scene(t);
    fixture.pool.knownTorrent = () => null;
    const pending = await fixture.get("stats");
    assert.equal(pending.body.pending, true);
    assertPair(fixture.records, scoped, pending.timing);
    assert.equal(pending.timing.snapshotStartedAtProxyMs, null);
    assert.equal(pending.timing.snapshotCompletedAtProxyMs, null);
    assert.equal(pending.timing.snapshotClockEpoch, null);
  });

test("an accepted in-flight stats request retains its clock identity across a newer seek",
  { timeout: 5000 }, async t => {
    const fixture = await scene(t);
    const originalStats = fixture.pool.getFileStats;
    const entered = Promise.withResolvers();
    const held = Promise.withResolvers();
    fixture.pool.getFileStats = async (...args) => {
      entered.resolve();
      await held.promise;
      return originalStats(...args);
    };
    const first = fixture.get("stats");
    await Promise.race([entered.promise, first.then(() => assert.fail("request returned before the fake stats boundary"))]);
    fixture.viewer.seek = { ...fixture.viewer.seek, id: SEEK_B };
    fixture.pool.getFileStats = originalStats;
    const replacement = { ...scoped, seekId: SEEK_B, revision: 4, request: "request-7" };
    let second;
    try { second = await fixture.get("stats", replacement); } finally { held.resolve(); }
    const original = await first;
    assertPair(fixture.records, scoped, original.timing);
    assertPair(fixture.records, replacement, second.timing);
  });

test("trace off, invalid context and rejected owner leave ordinary timing free of trace identity", { timeout: 5000 }, async t => {
  const fixture = await scene(t);
  for (const supplied of [{}, { ...headers(scoped), "x-ttv-actual-context": "{bad" },
    headers({ ...scoped, consumer: "different-viewer" }),
    { ...headers(scoped), "x-ttv-actual-context": [JSON.stringify(scoped), JSON.stringify(scoped)] }]) {
    const { timing } = await fixture.get("stats", scoped, supplied);
    assert.ok(timing, "ordinary timing remains available");
    assert.equal(Object.hasOwn(timing, "traceClock"), false);
  }
  assert.deepEqual(fixture.records.filter(row => row.event === "clock-witness"), []);
});
