import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { validateActualTrace } from "../../contract/envelope.js";
import { handleApiSourceStatsGet } from "../../routes/api/sources/stats/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace, openingForRequest } from "../../utils/wait-trace.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { answersProblems, assertUnexpected } from "./helpers/problem-answers.js";

const sourceKey = "fixture-source";
const scope = Object.freeze({ page: "page", action: "opening", revision: 1, consumer: "viewer", generation: 2 });
const request = "stats-request";
const forwardedId = "native-forwarded-stats";
const reason = "seek-not-adopted-at-intake";
const noHeader = Symbol("absent header");
const torrent = Object.freeze({ infoHash: "fake-storage-id", files: [{ length: 10 }], done: true });
const stats = Object.freeze({ downloadSpeed: 20, fileProgress: 0.5, fileLength: 10, fileDownloaded: 5, numPeers: 1 });
const witnesses = rows => rows.filter(row => row.event === "opening-witness" && row.reason === reason);
const accepted = rows => rows.filter(row => row.event === "opening-witness" && row.row === "P1" &&
  (row.phase === "accept" || row.phase === "prepare"));

async function requestStats({ adopted = null, seekId = SEEK_A, traceOn = true, generation = "2", duplicate = false,
  forwarded = forwardedId, claimant = scope.consumer, statedConsumer = scope.consumer, source = sourceKey, endpoint = "stats",
  remoteAddress = "127.0.0.1", fail = false, abort = false } = {}) {
  const app = Fastify();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const viewers = new Viewers();
  const records = [];
  const calls = [];
  let at = 100;
  let actualRequest;
  const trace = new SourceWaitTrace({ incarnation: "proxy-stats-intake", now: () => at, emit: row => records.push(row),
    ownsContext: (req, captured, key, registration) => viewerRequests.traceOwnershipOf(captured, req, key, registration) });
  const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null }, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers) });
  viewers.sourceRegistered(scope.consumer, sourceKey);
  const viewer = viewers.get(scope.consumer);
  const select = id => assert.deepEqual(adoptSeek({ viewerRequests }, scope.consumer, { id, sourceKey, fileIndex: 0 }), { adopted: true });
  if (adopted !== null) select(adopted);
  const deps = { viewerRequests, openingForRequest, sourceRegistry: { get: () => ({ sourceType: "magnet" }) },
    torrentPool: { knownTorrent: () => torrent, async getFileStats(handle, fileIndex) {
      calls.push([handle, fileIndex]);
      entered.resolve();
      await release.promise;
      if (fail) throw new Error("fixture read failed");
      return stats;
    } } };
  await answersProblems(app);
  trace.install(app);
  app.get("/api/sources/:sourceKey/stats", (req, reply) => {
    actualRequest = req;
    return handleApiSourceStatsGet(req, reply, deps);
  });
  // This neighbouring route only establishes a different Fastify route identity.
  app.get("/api/sources/:sourceKey/files", async () => {
    entered.resolve();
    await release.promise;
    return { files: [] };
  });
  const { page, action, revision } = scope;
  const headers = traceOn ? { "x-ttv-wait-trace": page, "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
    "x-ttv-actual-context": JSON.stringify({ page, action, revision, consumer: claimant, seekId, request }) } : {};
  if (traceOn && generation !== noHeader) headers["x-ttv-opening-generation"] = duplicate ? [generation, generation] : generation;
  if (traceOn && forwarded !== noHeader) headers["x-ttv-forwarded-request-id"] = forwarded;
  try {
    const pending = app.inject({ method: "GET", url: `/api/sources/${source}/${endpoint}?${statedConsumer === null ? "" : `consumer=${statedConsumer}&`}fileIndex=0`,
      remoteAddress, headers });
    await Promise.race([entered.promise, pending.then(response => assert.fail(`route did not read: ${response.statusCode}`))]);
    assert.equal(viewer.seek?.id ?? null, adopted, "ordinary stats intake does not adopt a seek");
    const atIntake = records.slice();
    at = 110;
    if (adopted === null) select(SEEK_A);
    const beforeReply = records.slice();
    assert.deepEqual(calls, endpoint === "stats" ? [[torrent, 0]] : []);
    if (abort) actualRequest.raw.aborted = true;
    at = 120;
    release.resolve();
    const response = await pending;
    assert.equal(response.statusCode, fail ? 500 : 200);
    const body = response.json();
    const { sourceSnapshotTransport, ...ordinary } = body;
    if (!fail && endpoint === "stats") {
      assert.deepEqual(ordinary, stats);
      assert.ok(sourceSnapshotTransport.responsePreparedAtProxyMs >= sourceSnapshotTransport.requestReceivedAtProxyMs);
    } else if (fail) assertUnexpected(response);
    else assert.deepEqual(body, { files: [] });
    return { atIntake, beforeReply, records: records.slice(), ordinary };
  } finally {
    release.resolve();
    await app.close();
  }
}

test("stats before seek adoption retain only their exact attempted intake through the successful ordinary reply",
  { timeout: 5000 }, async () => {
    const observed = await requestStats();
    const ordinary = await requestStats({ traceOn: false });
    assert.deepEqual(observed.ordinary, ordinary.ordinary);
    assert.deepEqual(ordinary.records.filter(row => row.event.startsWith("opening-")), []);
    assert.ok(observed.atIntake.some(row => row.event === "identity" && row.request === request && row.transport === forwardedId && row.seekId === SEEK_A));
    assert.deepEqual(accepted(observed.records), [], "later adoption must not attach earlier stats intake");
    assert.deepEqual(observed.records.filter(row => row.scope?.action === scope.action && row.event !== "opening-witness"), [],
      "the attempted scope never creates work or a demand");
    assert.deepEqual(witnesses(observed.atIntake).map(row => [row.phase, row.at]), [["reject", 100]], "intake is observed before stats complete");
    assert.deepEqual(witnesses(observed.beforeReply).map(row => row.phase), ["reject"], "seek adoption is not a reply");
    const bracket = witnesses(observed.records);
    assert.deepEqual(bracket.map(row => [row.phase, row.at]), [["reject", 100], ["reject-reply", 120]]);
    assert.ok(bracket[0].sequence < bracket[1].sequence);
    for (const row of bracket) {
      assert.equal(validateActualTrace(row), null);
      assert.deepEqual([row.producer, row.incarnation, row.row, row.scope, row.request, row.link],
        ["proxy", "proxy-stats-intake", "P1", scope, request, request]);
    }
  });

test("only exact native stats intake can be witnessed and ordinary failure or abort never supplies a terminal witness",
  { timeout: 5000 }, async () => {
    const current = await requestStats({ adopted: SEEK_A });
    assert.deepEqual(witnesses(current.records), []);
    assert.deepEqual(accepted(current.records).map(row => [row.phase, row.scope, row.request, row.link]),
      [["accept", scope, request, request], ["prepare", scope, request, request]]);
    for (const [label, options] of [
      ["another adopted seek", { adopted: SEEK_B }], ["no requested seek", { seekId: null }],
      ["wrong source", { source: "other-source" }], ["wrong viewer", { claimant: "different-viewer" }],
      ["missing route consumer", { statedConsumer: null }], ["foreign route consumer", { statedConsumer: "other-viewer" }],
      ["files route", { endpoint: "files" }], ["non-native address", { remoteAddress: "192.0.2.1" }],
      ["missing generation", { generation: noHeader }], ["malformed generation", { generation: "{2}" }],
      ["duplicate generation", { duplicate: true }], ["missing forwarded lease", { forwarded: noHeader }],
      ["duplicate forwarded lease", { forwarded: [forwardedId, forwardedId] }]
    ]) {
      const result = await requestStats(options);
      assert.deepEqual(witnesses(result.records), [], label);
    }
    const unsuccessful = [["failed", await requestStats({ fail: true })], ["aborted", await requestStats({ abort: true })]];
    for (const [label, result] of unsuccessful) {
      assert.deepEqual(witnesses(result.atIntake).map(row => row.phase), ["reject"], `${label} reply still had exact intake`);
      assert.deepEqual(witnesses(result.records).map(row => row.phase), ["reject"], `${label} reply must not close the bracket`);
    }
  });
