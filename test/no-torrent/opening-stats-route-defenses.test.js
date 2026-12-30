import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { handleApiSourceStatsGet } from "../../routes/api/sources/stats/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace, openingForRequest } from "../../utils/wait-trace.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";

const source = "fixture-source";
const foreign = "fixture-foreign-source";

async function requestStats(method, traceOn, { pathSource = source, adopted = null } = {}) {
  const viewers = new Viewers();
  const records = [];
  const calls = [];
  const trace = new SourceWaitTrace({ incarnation: "stats-method-proxy", now: () => 100, emit: row => records.push(row),
    ownsContext: (req, captured, key, registered) => viewerRequests.traceOwnershipOf(captured, req, key, registered) });
  const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null }, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers) });
  viewers.sourceRegistered("viewer", source);
  if (adopted !== null) assert.deepEqual(adoptSeek({ viewerRequests }, "viewer", { id: adopted, sourceKey: source, fileIndex: 0 }), { adopted: true });
  const app = Fastify();
  trace.install(app);
  app.get("/api/sources/:sourceKey/stats", (req, reply) => handleApiSourceStatsGet(req, reply, {
    viewerRequests, openingForRequest, sourceRegistry: { get: () => ({ sourceType: "magnet" }) },
    torrentPool: { knownTorrent: () => ({ infoHash: "fake-storage", files: [{ length: 10 }], done: true }),
      getFileStats: async (_, index) => {
        calls.push(index);
        return { downloadSpeed: 10, fileProgress: 0.5, fileLength: 10, fileDownloaded: 5, numPeers: 1 };
      } }
  }));
  const headers = traceOn ? { "x-ttv-wait-trace": "page", "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
    "x-ttv-opening-generation": "2", "x-ttv-forwarded-request-id": "forwarded-stats-lease",
    "x-ttv-actual-context": JSON.stringify({ page: "page", action: "opening", revision: 1, consumer: "viewer", seekId: SEEK_A,
      request: "stats-request" }) } : {};
  try {
    const response = await app.inject({ method, url: `/api/sources/${pathSource}/stats?consumer=viewer&fileIndex=0`, remoteAddress: "127.0.0.1", headers });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(calls, [0]);
    return { status: response.statusCode, bodySize: response.payload.length, calls, pathDemand: trace.has(pathSource),
      sourceIdentities: records.filter(row => row.event === "identity" && row.source !== undefined),
      requestIdentities: records.filter(row => row.event === "identity" && row.request === "stats-request"),
      witnesses: records.filter(row => row.event === "opening-witness" && row.row === "P1") };
  } finally {
    await app.close();
  }
}

test("Fastify's automatic HEAD stats route cannot certify an attempted-only GET stats intake", { timeout: 5000 }, async () => {
  const traced = await requestStats("HEAD", true);
  const ordinary = await requestStats("HEAD", false);
  assert.deepEqual([traced.status, traced.bodySize, traced.calls], [ordinary.status, ordinary.bodySize, ordinary.calls]);
  assert.equal(traced.bodySize, 0);
  assert.deepEqual(ordinary.witnesses, []);
  const get = await requestStats("GET", true);
  assert.deepEqual(get.witnesses.map(row => [row.phase, row.reason]),
    [["reject", "seek-not-adopted-at-intake"], ["reject-reply", "seek-not-adopted-at-intake"]], "the exact GET control still has its negative pair");
  assert.deepEqual(traced.witnesses, [], "a successful HEAD response cannot produce the typed P1 stats intake or reply witness");
});


test("an adopted stats request cannot attach even a legacy demand to the wrong route source", { timeout: 5000 }, async () => {
  const current = await requestStats("GET", true, { adopted: SEEK_A });
  assert.equal(current.pathDemand, true, "the same actual route source retains its exact demand");
  assert.equal(current.sourceIdentities.length, 1);
  const unowned = await requestStats("GET", true, { pathSource: foreign, adopted: SEEK_A });
  assert.deepEqual(unowned.witnesses, []);
  assert.equal(unowned.pathDemand, false, "the wrong route source cannot acquire a legacy source demand");
  assert.deepEqual(unowned.sourceIdentities, [], "the wrong route source cannot acquire a legacy source identity");
});

test("a left seek can remain identifiable only on its own actual stats route source", { timeout: 5000 }, async () => {
  const ownedLeft = await requestStats("GET", true, { adopted: SEEK_B });
  assert.deepEqual(ownedLeft.witnesses, []);
  assert.equal(ownedLeft.pathDemand, false, "the left seek acquires no current demand");
  assert.deepEqual(ownedLeft.requestIdentities.map(row => row.request), ["stats-request"],
    "the exact owned source can still identify a left seek without conferring current ownership");
  const foreignLeft = await requestStats("GET", true, { pathSource: foreign, adopted: SEEK_B });
  assert.deepEqual(foreignLeft.witnesses, []);
  assert.equal(foreignLeft.pathDemand, false);
  assert.deepEqual(foreignLeft.sourceIdentities, []);
  assert.deepEqual(foreignLeft.requestIdentities, [], "a left seek cannot borrow an actual request identity from the wrong route source");
});
