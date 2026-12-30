import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { validateActualTrace } from "../../contract/envelope.js";
import { handleApiSourceStatsGet } from "../../routes/api/sources/stats/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace, openingForRequest } from "../../utils/wait-trace.js";
import { adoptSeek, SEEK_A } from "./helpers/viewer-seeks.js";
import { assertProblem } from "./helpers/problem-answers.js";

const owned = "fixture-owned-source";
const foreign = "fixture-other-source";
const missing = "fixture-absent-source";
const scope = Object.freeze({ page: "page", action: "opening", revision: 1, consumer: "viewer", generation: 2 });
const request = "stats-request";
const forwardedId = "forwarded-stats-lease";
const reason = "seek-not-adopted-at-intake";
const sources = new Map([[owned, { length: 10, downloaded: 3 }], [foreign, { length: 20, downloaded: 14 }]]);

function statsFor(source) {
  const { length, downloaded } = sources.get(source);
  return { downloadSpeed: 20, fileProgress: downloaded / length, fileLength: length, fileDownloaded: downloaded, numPeers: 1 };
}

async function requestStats({ pathSource, querySource, adopted, traceOn, routeConsumer = scope.consumer, ignoredConsumerId = null }) {
  const app = Fastify();
  const viewers = new Viewers();
  const records = [];
  const calls = [];
  let at = 100;
  const trace = new SourceWaitTrace({ incarnation: "proxy-path-stats", now: () => at, emit: row => records.push(row),
    ownsContext: (req, captured, key, registration) => viewerRequests.traceOwnershipOf(captured, req, key, registration) });
  const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null }, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers) });
  viewers.sourceRegistered(scope.consumer, owned);
  if (adopted) assert.deepEqual(adoptSeek({ viewerRequests }, scope.consumer, { id: SEEK_A, sourceKey: owned, fileIndex: 0 }),
    { adopted: true });
  trace.install(app);
  app.get("/api/sources/:sourceKey/stats", (req, reply) => handleApiSourceStatsGet(req, reply, {
    viewerRequests, openingForRequest,
    sourceRegistry: { get: key => {
      calls.push(["registry", key]);
      return sources.has(key) ? { sourceType: "magnet" } : null;
    } },
    torrentPool: {
      knownTorrent: key => {
        calls.push(["lookup", key]);
        return sources.has(key) ? { fixtureSource: key, infoHash: "fake-storage-id", files: [{ length: sources.get(key).length }], done: true } : null;
      },
      getFileStats: async (handle, fileIndex) => {
        calls.push(["read", handle.fixtureSource, fileIndex]);
        at = 120;
        return statsFor(handle.fixtureSource);
      }
    }
  }));
  const { page, action, revision } = scope;
  const headers = traceOn ? { "x-ttv-wait-trace": page, "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
    "x-ttv-actual-context": JSON.stringify({ page, action, revision, consumer: scope.consumer, seekId: SEEK_A, request }),
    "x-ttv-opening-generation": "2", "x-ttv-forwarded-request-id": forwardedId } : {};
  const query = new URLSearchParams({ fileIndex: "0", sourceKey: querySource });
  if (routeConsumer !== null) query.set("consumer", routeConsumer);
  if (ignoredConsumerId !== null) query.set("consumerId", ignoredConsumerId);
  try {
    const response = await app.inject({ method: "GET", url: `/api/sources/${pathSource}/stats?${query}`,
      remoteAddress: "127.0.0.1", headers });
    const { sourceSnapshotTransport, ...body } = response.json();
    if (sources.has(pathSource)) {
      assert.equal(response.statusCode, 200);
      assert.deepEqual(body, statsFor(pathSource), "the ordinary route reads the path source, never the ignored query value");
      assert.ok(sourceSnapshotTransport.responsePreparedAtProxyMs >= sourceSnapshotTransport.requestReceivedAtProxyMs);
      assert.deepEqual(calls, [["registry", pathSource], ["lookup", pathSource], ["read", pathSource, 0]]);
    } else {
      assert.equal(response.statusCode, 404);
      assertProblem(body, 404, { detail: "Source key was not found." });
      assert.deepEqual(calls, [["registry", pathSource]]);
    }
    assert.equal(viewers.get(scope.consumer).source.sourceKey, owned, "statistics never replace the viewer's registered source");
    assert.equal(viewers.get(scope.consumer).seek?.id ?? null, adopted ? SEEK_A : null, "statistics never adopt a seek");
    return { status: response.statusCode, body, calls, records: records.slice() };
  } finally {
    await app.close();
  }
}

async function compare(options) {
  const traced = await requestStats({ ...options, traceOn: true });
  const ordinary = await requestStats({ ...options, traceOn: false });
  assert.deepEqual([traced.status, traced.body, traced.calls], [ordinary.status, ordinary.body, ordinary.calls]);
  assert.deepEqual(ordinary.records.filter(row => row.event.startsWith("opening-")), [], "trace off creates no opening evidence");
  return traced.records;
}

const p1 = rows => rows.filter(row => row.event === "opening-witness" && row.row === "P1");

for (const adopted of [false, true]) {
  const state = adopted ? "after seek adoption" : "before seek adoption";
  test(`a registered foreign stats path cannot borrow the query source ${state}`, { timeout: 5000 }, async () => {
    const traced = await compare({ pathSource: foreign, querySource: owned, adopted });
    assert.deepEqual(p1(traced), [], "the wrong registered path must create neither attempted intake nor accepted P1 ownership");
    assert.deepEqual(traced.filter(row => row.event.startsWith("opening-") && row.scope?.action === scope.action), [],
      "the wrong registered path cannot attach the claimed opening's work");
  });
  test(`a missing stats path cannot borrow the query source ${state}`, { timeout: 5000 }, async () => {
    const traced = await compare({ pathSource: missing, querySource: owned, adopted });
    assert.deepEqual(p1(traced), [], "a missing path must create no P1 intake or ownership, even on an ordinary 404");
  });
  test(`the owned stats path ignores a conflicting query source ${state}`, { timeout: 5000 }, async () => {
    const traced = await compare({ pathSource: owned, querySource: foreign, adopted });
    const bracket = p1(traced);
    assert.deepEqual(bracket.map(row => [row.phase, row.reason ?? null]), adopted ? [["accept", null], ["prepare", null]] :
      [["reject", reason], ["reject-reply", reason]], "the actual owned path keeps its correct typed bracket");
    assert.ok(bracket[0].sequence < bracket[1].sequence);
    for (const row of bracket) {
      assert.equal(validateActualTrace(row), null);
      assert.deepEqual([row.producer, row.incarnation, row.scope, row.request, row.link],
        ["proxy", "proxy-path-stats", scope, request, request]);
    }
  });
}

for (const [label, routeConsumer] of [["foreign", "other-viewer"], ["missing", null]]) {
  test(`an adopted seek does not authenticate a ${label} route consumer through the ignored consumerId`,
    { timeout: 5000 }, async () => {
      const options = { pathSource: owned, querySource: owned, routeConsumer, ignoredConsumerId: scope.consumer };
      const before = await compare({ ...options, adopted: false });
      assert.deepEqual(p1(before), [], "even pending seek evidence needs the viewer named in the actual stats route");
      const after = await compare({ ...options, adopted: true });
      assert.deepEqual(p1(after), [], "a valid header and adopted seek cannot borrow the ignored consumerId for positive P1 ownership");
      assert.deepEqual(after.filter(row => row.event.startsWith("opening-") && row.scope?.action === scope.action), [],
        "the actual wrong or missing consumer cannot attach the claimed opening's work");
    });
}

for (const adopted of [false, true]) {
  const state = adopted ? "after seek adoption" : "before seek adoption";
  test(`the actual route consumer keeps ownership when the ignored consumerId disagrees ${state}`,
    { timeout: 5000 }, async () => {
      const traced = await compare({ pathSource: owned, querySource: owned, routeConsumer: scope.consumer,
        ignoredConsumerId: "other-viewer", adopted });
      const bracket = p1(traced);
      assert.deepEqual(bracket.map(row => [row.phase, row.reason ?? null]), adopted ? [["accept", null], ["prepare", null]] :
        [["reject", reason], ["reject-reply", reason]], "the actual route consumer, not consumerId, keeps the correct typed bracket");
      for (const row of bracket) {
        assert.equal(validateActualTrace(row), null);
        assert.deepEqual([row.producer, row.incarnation, row.scope, row.request, row.link],
          ["proxy", "proxy-path-stats", scope, request, request]);
      }
    });
}
