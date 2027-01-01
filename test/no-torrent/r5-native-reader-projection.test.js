import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { DemandRegister } from "../../services/torrent/demand/DemandRegister.js";
import { Urgency } from "../../services/torrent/demand/Urgency.js";
import { applyObservedMap, observeDownloadWork, observeMapProjection, pauseDownloadWork } from "../../services/torrent/worker/download-work.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { MediaReadParams } from "../../services/server/MediaReadParams.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { settle } from "./helpers/wait.js";

const CHECK = { timeout: 5000 };
const source = "native-reader-source";
const address = { sourceKey: source, fileIndex: 0 };
const actor = { page: "page-a", action: "action-a", revision: 1, consumer: "viewer-a", seekId: null, request: "request-a" };
const bytes = (first = 10, last = 19) => ({ kind: "needs-ranges", ranges: [[first, last]] });
const gaps = rows => rows.filter(r => r.event === "loss" && r.reason === "capture-gap");
const ownsSidecar = row => Object.hasOwn(row, "mapDemands");
const explicitEmpty = row => ownsSidecar(row) && Array.isArray(row.mapDemands) && row.mapDemands.length === 0;
const noSidecar = row => !ownsSidecar(row);
const logger = { info() {}, warn() {}, error() {} };

function scene(t, { traced = true, resolvePlayback = async () => [], resolveDemands, fileWanted = () => true, applyReply } = {}) {
  const rows = [], proxyRows = [], posted = [], applied = [];
  const trace = new SourceWaitTrace({ incarnation: "native-reader-proxy", now: () => 10, emit: r => proxyRows.push(r) });
  const worker = createSourceAddJobs({ incarnation: "native-reader-worker", now: () => 10, emit: r => rows.push(r) });
  const register = new DemandRegister();
  const torrent = { pieceLength: 8, files: [{ offset: 0, length: 128 }, { offset: 128, length: 128 }] };
  let active = traced;
  const observeWorker = () => observeDownloadWork(torrent, { register, selection: {} }, (...args) => active && worker.work(source, ...args), "native-reader-alias",
    window => window.claimant.startsWith("merged-"));
  if (traced) {
    trace.remember(source, { wait: "outer-wait", attempt: 1, actual: actor, scope: { fileIndex: 0, viewer: { outputs: new Set() } } });
    worker.observeDemand(source, null, false, [actor], "native-reader-alias");
    observeWorker();
  }
  const observeWait = trace.source.bind(trace);
  const apply = params => {
    const work = active ? worker.work(source, "W7", "priority-map") : undefined;
    if (work && params.mapWork) work.write("work-link", { relation: "envelope", ...params.mapWork });
    const projection = { fileIndex: params.fileIndex, purposes: params.mapDemands };
    if (params.observeOnly) {
      if (work) { observeMapProjection(torrent, work, projection); work.end(); }
      return true;
    }
    const result = () => {
      applied.push({ file: params.fileIndex, zones: structuredClone(params.zones) });
      const keep = new Set();
      for (const [i, zone] of params.zones.entries()) {
        const claimant = `${zone.downloadOnly ? "reader" : "merged"}-${params.fileIndex}-${i}`;
        keep.add(claimant);
        register.state({ claimant, fileIndex: params.fileIndex, byteStart: zone.byteStart, byteEnd: zone.byteEnd, urgency: Urgency.NEAR,
          requestId: zone.requestId });
      }
      for (const window of register.windows()) if (window.fileIndex === params.fileIndex && !keep.has(window.claimant)) register.withdraw(window.claimant);
    };
    applyObservedMap(register, work, result, projection);
    work?.end();
    return { appliedMs: 1 };
  };
  const pool = new WorkerTorrentPool({ observeWait }, { async setPriorityMap(params) {
    posted.push(structuredClone(params));
    if (applyReply) {
      const answer = await applyReply(params, posted.length);
      if (answer !== undefined) return answer;
    }
    return apply(params);
  } });
  const maps = new DownloadMaps({ publish: map => pool.setPriorityMap(map), observeWait, resolvePlayback, resolveDemands,
    fileWanted, logger, now: () => 10, clock: () => 10 });
  const readOwner = new MediaReadParams({
    heldFile: (_source, fileIndex) => torrent.files[fileIndex], packetMemory: () => ({}), observeWait,
    reads: { revision: () => 1, memoryRevision: () => 1, record: () => false }, maps, logger,
    learnKeyframes() {}, formatOf: () => null
  });
  const params = async (extra = {}) => readOwner.paramsFor({ ...address, ...extra });
  const read = async (extra = {}, result = bytes(), statement = "tracks") => {
    const owner = await params(extra);
    const revision = owner.onReadStart();
    await owner.onReadResult(statement, result, revision);
  };
  const pause = () => { pauseDownloadWork(torrent); active = false; };
  const reattach = () => { active = true; observeWorker(); };
  t.after(() => {
    trace.close(); worker.close();
    for (const r of [...rows, ...proxyRows].filter(row => row.version === 2)) assert.equal(validateActualTrace(r), null, JSON.stringify(r));
  });
  return { maps, read, params, rows, proxyRows, posted, applied, register, pause, reattach, torrent };
}

test("initial actual MediaReadParams owner:file publishes observed empty projected purposes with real native reader range; trace off leaves wire physical shape identical", CHECK, async t => {
  const traced = scene(t), quiet = scene(t, { traced: false });
  for (const s of [traced, quiet]) {
    await s.read({ requestId: "native-a" }, bytes(), "tracks");
    await s.read({ requestId: "native-a" }, bytes(), "tracks"); // same exact physical map
    await s.read({ fileIndex: 1, requestId: "native-b" }, bytes(30, 39), "media-info");
  }
  assert.equal(traced.posted.length, 2);
  assert.equal(quiet.posted.length, 2);
  assert.deepEqual(traced.applied, quiet.applied);
  assert.deepEqual(traced.applied.map(row => [row.file, row.zones.map(z => [z.byteStart, z.byteEnd, z.downloadOnly])]),
    [[0, [[10, 19, true]]], [1, [[30, 39, true]]]]);
  assert.ok(traced.posted.every(explicitEmpty), "positive native-only projection must not be encoded as omission");
  assert.ok(quiet.posted.every(noSidecar), "without a current trace no new diagnostic sidecar");
  assert.equal(gaps(traced.rows).length, 0, "real worker applies no projected demand, not unavailable projection");
  const reads = traced.rows.filter(r => r.event === "work-range" && r.phase === "demand-add");
  assert.deepEqual(reads.map(r => [r.file, r.from, r.to]), [[0, 10, 20], [1, 30, 40]],
    "real register records only actual native windows");
  assert.ok(traced.posted.every(row => !Object.hasOwn(row, "mapWork")), "native metadata cannot manufacture a projected viewer work owner");
  assert.deepEqual(quiet.rows, []);
});

test("unknown owner, encode/preparation and overlapping different-owner reads keep projected purposes unavailable", async t => {
  const unwanted = scene(t, { fileWanted: () => false });
  await unwanted.read({ requestId: "unwanted" }, bytes());
  assert.ok(unwanted.posted.every(row => noSidecar(row) && row.zones.length === 0));
  assert.deepEqual(unwanted.rows.filter(r => r.event === "work-range"), []);
  const noOwner = scene(t);
  await noOwner.maps.metadata({ ...address, statement: "raw", result: bytes() });
  assert.ok(noOwner.posted.every(noSidecar));
  assert.ok(gaps(noOwner.rows).length);
  const encode = scene(t);
  const abort = new AbortController();
  await encode.read({ requestId: "encode-request", readPriority: { requestId: "encode-request", rank: 20 }, signal: abort.signal });
  assert.ok(encode.posted.every(noSidecar));
  assert.ok(gaps(encode.rows).length);
  abort.abort();
  await settle();
  assert.ok(encode.posted.every(noSidecar));
  const overlap = scene(t);
  await overlap.maps.metadata({ ...address, statement: "unknown", result: bytes(20, 29) });
  await overlap.read({ requestId: "reader" }, bytes(10, 19));
  assert.ok(overlap.posted.every(noSidecar), "a known owner cannot make an overlapping unknown read empty");
  assert.ok(gaps(overlap.rows).length);
});

test("native viewer zone and forget with retained preparation cannot masquerade as reader-only", async t => {
  const s = scene(t);
  await s.maps.native({ ...address, zones: [{ byteStart: 50, byteEnd: 59, priority: 100 }] });
  await s.read({ requestId: "reader" }, bytes());
  await s.maps.forget(source, 0, { keepPreparation: true });
  assert.ok(s.posted.every(noSidecar));
  assert.ok(gaps(s.rows).length);
  assert.ok(gaps(s.proxyRows).length, "native preparation trace gap remains present");
});

test("externally pending geometry retains omitted sidecar until exact applied projection; unknown and owner-confirmed withdrawal are distinct", async t => {
  const promise = Promise.withResolvers(), reached = Promise.withResolvers();
  const purpose = { owner: "purpose-owner", job: "purpose-a" };
  const demand = { ...purpose, ranges: [{ from: 50, to: 60 }] };
  const s = scene(t, {
    resolvePlayback: map => { reached.resolve(map); return promise.promise; },
    resolveDemands: (_source, _file, purposes, windows) => windows.length && purposes[0].job === purpose.job ? { demands: [demand] } : {}
  });
  const playback = s.maps.playback({ ...address, durationSeconds: 10, zones: [{ from: 0, to: 4, priority: 100 }], mapPurposes: [purpose] });
  const conversion = await reached.promise;
  assert.equal(conversion.isCurrent(), true);
  await s.read({ requestId: "metadata" }, bytes());
  const first = s.posted[0];
  assert.ok(first && noSidecar(first), "post before geometry resolves is genuinely unavailable");
  assert.ok(gaps(s.rows).length);
  promise.resolve([{ from: 0, to: 4, byteStart: 50, byteEnd: 59, priority: 100 }]);
  await playback;
  const prior = structuredClone(first);
  assert.deepEqual(s.posted.at(-1).mapDemands, [demand]);
  assert.deepEqual(s.posted[0], prior, "later geometry cannot backdate the pending physical payload");
  await s.maps.observePurposes({ ...address, mapPurposes: undefined });
  await settle();
  assert.ok(noSidecar(s.posted.at(-1)));
  await s.maps.observePurposes({ ...address, mapPurposes: [] });
  await settle();
  assert.deepEqual(s.posted.at(-1).mapDemands, []);
  assert.equal(s.posted.at(-1).observeOnly, true);
  assert.ok(s.rows.filter(r => r.event === "work-range" && r.phase === "demand-add").some(r => r.from === 50 && r.to === 60));
});

test("pending and failed refresh, external zero playback, and stale epoch after retire do not create an inferred empty sidecar", async t => {
  const blocked = Promise.withResolvers(), reached = Promise.withResolvers();
  const s = scene(t, { resolvePlayback: map => { reached.resolve(map); return blocked.promise; } });
  await s.read({ requestId: "first" }, bytes());
  const count = s.posted.length;
  const original = await s.params({ requestId: "stale" });
  const old = original.onReadStart();
  const refresh = s.maps.refresh(source, 0);
  await reached.promise;
  await s.read({ requestId: "during-refresh" }, bytes(21, 29), "media-info");
  assert.ok(s.posted.slice(count).every(noSidecar));
  s.maps.retire(source);
  blocked.reject(new Error("fake resolver refused"));
  await assert.rejects(refresh);
  const after = s.posted.length;
  await original.onReadResult("stale", bytes(60, 69), old);
  assert.equal(s.posted.length, after, "actual onReadResult epoch prevents revival of retired map");
  const zero = scene(t);
  await zero.maps.playback({ ...address, durationSeconds: 0, zones: [], mapPurposes: undefined });
  await zero.read({ requestId: "metadata" }, bytes());
  assert.ok(zero.posted.every(noSidecar), "external no-geometry publication does not prove no owner");
});

test("unapplied physical map is not retrospective proof; genuine pause/re-attachment remains a source gap", async t => {
  for (const answer of [{ appliedMs: null }, "throw"]) {
    const s = scene(t, { applyReply: async (params, count) => {
      assert.equal(count, 1, "no automatic additional physical publication from failed first map");
      if (answer === "throw") throw new Error("fake map application failed");
      return answer;
    } });
    if (answer === "throw") await assert.rejects(s.read({ requestId: "first" }, bytes()));
    else await s.read({ requestId: "first" }, bytes());
    assert.equal(s.applied.length, 0);
    assert.deepEqual(s.rows.filter(r => r.event === "work-range"), []);
    assert.ok(!s.posted.some(row => row.observeOnly && explicitEmpty(row)), "unapplied map cannot establish observation-only native evidence");
  }
  const s = scene(t);
  await s.read({ requestId: "first" }, bytes());
  s.pause();
  s.register.state({ claimant: "reader-paused", fileIndex: 0, byteStart: 60, byteEnd: 69, urgency: Urgency.NEAR });
  s.reattach();
  assert.ok(gaps(s.rows).length, "reattachment cannot erase real unavailable observation");
});

test("same physical shape under a newer unknown owner generation cannot reuse native-only sidecar or invent a new application", CHECK, async t => {
  const waiting = Promise.withResolvers(), reached = Promise.withResolvers();
  const s = scene(t, { applyReply: async (params, count) => {
    if (count === 1) { reached.resolve(structuredClone(params)); await waiting.promise; }
    return undefined;
  } });
  const first = s.read({ requestId: "first" }, bytes());
  const original = await reached.promise;
  await s.maps.observePurposes({ ...address, mapPurposes: undefined });
  // An unrelated external owner may change evidence without changing geometry.
  await s.maps.observePurposes({ ...address, mapPurposes: [{ owner: "unknown-owner", job: "pending-purpose" }] });
  await s.maps.observePurposes({ ...address, mapPurposes: undefined });
  waiting.resolve();
  await first;
  await settle();
  assert.ok(explicitEmpty(original), "physical publication was queued for independently observed reader");
  assert.deepEqual(s.posted[0], original, "queued physical payload remains exactly the original observed generation");
  assert.equal(s.applied.length, 1, "a sidecar is not another physical map");
  assert.ok(s.posted.slice(1).length >= 1 && s.posted.slice(1).every(row => row.observeOnly && noSidecar(row)),
    "latest unknown owner remains omission even when the raw shape returns");
  assert.ok(gaps(s.rows).length, "the newer unknown generation remains explicitly unavailable");
});

test("external unchanged playback invalidates earlier inferred empty projection immediately even if resolver never completes successfully", CHECK, async t => {
  const blocked = Promise.withResolvers(), reached = Promise.withResolvers();
  const s = scene(t, { resolvePlayback: map => { reached.resolve(map); return blocked.promise; } });
  await s.read({ requestId: "reader" }, bytes());
  const original = structuredClone(s.posted[0]);
  const pending = s.maps.playback({ ...address, durationSeconds: 0, zones: [], mapPurposes: undefined });
  // Install rejection handling before assertions so a protected failure
  // cannot leave an outstanding rejection in the test runtime.
  const refused = assert.rejects(pending, /fake unresolved geometry/);
  const conversion = await reached.promise;
  assert.equal(conversion.isCurrent(), true);
  await settle();
  const during = s.posted.slice(1).map(row => structuredClone(row));
  blocked.reject(new Error("fake unresolved geometry"));
  await refused;
  await settle();
  assert.ok(explicitEmpty(original), "initial native physical application has exact known-empty evidence");
  assert.equal(during.length, 1, "unknown owner must retract prior inference before resolver settles, without another callback");
  assert.ok(during[0].observeOnly && noSidecar(during[0]), "retraction is omission, not affirmed empty");
  assert.deepEqual(s.posted.slice(1), during, "resolver failure cannot add a second or stale proof");
  assert.deepEqual(s.posted[0], original, "already applied physical payload is immutable");
  assert.equal(s.applied.length, 1, "only attribution changes, not physical instructions");
  assert.ok(gaps(s.rows).length, "worker independently records unavailable newer projection");
});

test("two same-shape unresolved playback owners cannot drop the only native-empty retraction when the first becomes stale", CHECK, async t => {
  const b = Promise.withResolvers(), c = Promise.withResolvers();
  const conversions = [];
  const s = scene(t, { resolvePlayback: map => {
    conversions.push(map);
    return conversions.length === 1 ? b.promise : c.promise;
  } });
  await s.read({ requestId: "reader" }, bytes());
  const original = structuredClone(s.posted[0]);
  const external = { ...address, durationSeconds: 0, zones: [], mapPurposes: undefined };
  // Both external generations begin in the same JavaScript turn. Do not
  // await a callback between them: B's queued observation is not yet posted.
  const first = s.maps.playback(external);
  const latest = s.maps.playback(external);
  const refused = assert.rejects(latest, /latest unresolved geometry/);
  const currentness = conversions.map(map => map.isCurrent());
  await settle();
  const during = s.posted.slice(1).map(row => structuredClone(row));
  b.resolve([]);
  await first;
  c.reject(new Error("latest unresolved geometry"));
  await refused;
  await settle();
  assert.deepEqual(currentness, [false, true], "first resolver is stale, latest is still current");
  assert.ok(explicitEmpty(original));
  assert.equal(during.length, 1, "superseding B must not lose necessary current omission before either resolver finishes");
  assert.ok(during[0].observeOnly && noSidecar(during[0]), "only current unknown attribution can retract native-only inference");
  assert.deepEqual(s.posted.slice(1), during, "stale B success and C rejection cannot post another proof");
  assert.deepEqual(s.posted[0], original, "physical native proof remains immutable");
  assert.equal(s.applied.length, 1, "no physical reapplication");
  assert.ok(gaps(s.rows).length, "real worker sees unavailable newer projection");
});
