import assert from "node:assert/strict";
import { test } from "node:test";
import { createActualTrace, reconstructActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { DemandRegister } from "../../services/torrent/demand/DemandRegister.js";
import { Urgency } from "../../services/torrent/demand/Urgency.js";
import { SwarmSelection } from "../../services/torrent/download/SwarmSelection.js";
import { applyObservedMap, observeDownloadWork, observeStats } from "../../services/torrent/worker/download-work.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { tracePieceStorePut } from "../../services/torrent/worker/trace-piece-store-put.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { PriorityOrchestrator } from "../../services/viewer/PriorityOrchestrator.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";

const sourceKey = "shared-source";
const source = "source-alias";

function capture(rows) {
  return row => rows.push(JSON.parse(JSON.stringify(row)));
}

function context(action) {
  return { page: `page-${action}`, action, revision: 1, consumer: `viewer-${action}`, seekId: null, request: `request-${action}` };
}

function workAt(rows, cut) {
  return reconstructActualTrace(rows.filter(row => (row.observedAt ?? row.at) <= cut)).work;
}

function workerSource() {
  const rows = [];
  const clock = { at: 0 };
  const jobs = createSourceAddJobs({ incarnation: "worker", now: () => clock.at, emit: capture(rows) });
  const actions = ["picture", "sound", "unrelated"].map(context);
  const attach = () => jobs.observeDemand(sourceKey, null, false, actions, source);
  attach();
  return { rows, clock, attach, detach: () => actions.forEach(action => jobs.detach(sourceKey, action)),
    work: (...args) => jobs.work(sourceKey, ...args), close: () => jobs.close() };
}

function workerSelection(worker) {
  const held = new Set();
  const items = [];
  const register = new DemandRegister();
  const torrent = {
    pieceLength: 8, length: 26, files: [{ offset: 0, length: 16 }, { offset: 16, length: 10 }],
    bitfield: { get: piece => held.has(piece) },
    _selections: { _items: items },
    select(from, to, priority) { items.push({ from, to, priority }); },
    deselect(from, to) {
      const index = items.findIndex(item => item.from === from && item.to === to);
      if (index !== -1) items.splice(index, 1);
    }
  };
  const selection = new SwarmSelection({ torrent, register, findStore: () => ({
    locationOf: piece => held.has(piece) ? "memory" : "missing"
  }) });
  const observe = () => observeDownloadWork(torrent, { register, selection }, worker.work, source);
  const state = (claimant, fileIndex, from, to) => register.state({
    claimant, fileIndex, byteStart: from, byteEnd: to - 1, urgency: Urgency.NEAR
  });
  observe();
  return { register, selection, held, observe, state };
}

function demandedBytes(rows, file) {
  const live = new Map();
  for (const row of rows) {
    if (row.coordinate !== "file" || row.file !== file) continue;
    if (row.phase === "demand-add") {
      live.set(row.demand, Array.from({ length: row.to - row.from }, (_, offset) => row.from + offset));
    } else if (row.phase === "demand-remove") live.delete(row.demand);
  }
  return [...new Set([...live.values()].flat())].sort((left, right) => left - right);
}

function range(from, to) {
  return Array.from({ length: to - from }, (_, offset) => from + offset);
}

test("the priority forwarder passes the original W7 job unchanged through byte resolution", { timeout: 1000 }, async () => {
  const worker = workerSource();
  const swarm = workerSelection(worker);
  const rows = [];
  const trace = new SourceWaitTrace({ incarnation: "proxy", now: () => 0, emit: row => {
    if (row.version === 2) rows.push(JSON.parse(JSON.stringify(row)));
  } });
  const file = { sourceKey, fileIndex: 0, durationSeconds: 12 };
  const output = { id: "picture", outputKey: "picture", file };
  const viewer = { id: "viewer-picture", isPresent: () => true, playing: true, positionSeconds: () => 0 };
  trace.remember(sourceKey, { wait: "picture-wait", attempt: 1, actual: context("picture"),
    scope: { viewer: { ...viewer, outputs: new Set([output.id]) }, fileIndex: 0 } });
  trace.remember(sourceKey, { wait: "unrelated-wait", attempt: 1, actual: context("unrelated"),
    scope: { viewer: { outputs: new Set(["other-output"]) }, fileIndex: 0 } });
  const observeWait = trace.source.bind(trace);
  const posted = [];
  const original = [];
  const pool = new WorkerTorrentPool({ observeWait }, {
    setPriorityMap(params) {
      posted.push(structuredClone(params));
      const work = worker.work("W7", "priority-map");
      applyObservedMap(swarm.register, work, () => {
        for (const zone of params.zones) swarm.state(viewer.id, params.fileIndex, zone.byteStart, zone.byteEnd + 1);
        swarm.selection.reconcile();
      });
      work.end();
      return { appliedMs: 0 };
    }
  });
  const maps = new DownloadMaps({ observeWait, publish: map => pool.setPriorityMap(map),
    clock: () => 0, resolvePlayback: async () => [{ byteStart: 0, byteEnd: 7, priority: 1 }] });
  const pending = [];
  const priority = new PriorityOrchestrator({ observeWait, viewers: { forOutput: () => new Map([[viewer.id, viewer]]) },
    publish: map => {
      original.push(map.priorityWork);
      pending.push(maps.playback(map));
    } });
  priority.publishFor({ sessionGroups: [[output]], now: 0 });
  await Promise.all(pending);
  trace.close();
  worker.close();

  assert.equal(posted.length, 1);
  assert.ok(original[0]?.job, "the map builder provides its W7 identity");
  assert.deepEqual(rows.filter(row => row.job === original[0].job && row.event === "dependency" && row.phase === "attach")
    .map(row => row.action), ["picture"]);
  assert.deepEqual(swarm.selection.statedRanges().map(({ from, to }) => [from, to]), [[0, 0]]);
  assert.deepEqual(posted[0].mapWork, { relatedJob: original[0].job, relatedJobOwner: original[0].owner },
    "the IPC forwarder must not substitute its own W7 job");
});

test("reattaching the same alias does not silently keep demands withdrawn while unobserved", () => {
  const worker = workerSource();
  const { register, selection, state, observe } = workerSelection(worker);
  state("picture", 0, 0, 8);
  state("sound", 0, 4, 12);
  state("unrelated", 1, 8, 10);
  selection.reconcile();
  worker.clock.at = 1;
  assert.deepEqual(demandedBytes(workAt(worker.rows, 1), 0), range(0, 12));
  assert.deepEqual(demandedBytes(workAt(worker.rows, 1), 1), range(8, 10));

  worker.detach();
  worker.clock.at = 2;
  register.withdraw("picture");
  register.withdraw("unrelated");
  selection.reconcile();
  assert.deepEqual(selection.statedRanges().map(({ from, to }) => [from, to]), [[0, 1]]);
  worker.clock.at = 3;
  worker.attach();
  observe();
  selection.reconcile();
  worker.close();

  assert.deepEqual(register.unionFor(0, Urgency.NEAR), [{ byteStart: 4, byteEnd: 11 }]);
  const gap = worker.rows.filter(row => (row.observedAt ?? row.at) >= 2);
  if (!gap.some(row => row.event === "loss")) {
    const current = workAt(worker.rows, 3);
    assert.deepEqual(demandedBytes(current, 0), range(4, 12),
      "a same-alias observation gap requires a live [4,12) rebaseline or explicit loss, not the stale [0,12)");
    assert.deepEqual(demandedBytes(current, 1), []);
    assert.ok(current.some(row => row.phase === "deselected" && row.coordinate === "file" &&
      row.file === 1 && row.from === 8 && row.to === 10),
    "the now-empty unrelated selection also needs a rebaseline if the observation gap is not recorded");
  }
});

test("deselecting a shared range changes selection but not window ownership", () => {
  const worker = workerSource();
  const { register, selection, state } = workerSelection(worker);
  state("picture", 0, 0, 8);
  state("sound", 0, 4, 12);
  state("unrelated", 1, 8, 10);
  selection.reconcile();
  assert.deepEqual(selection.statedRanges().map(({ from, to }) => [from, to]), [[0, 1], [3, 3]]);

  worker.clock.at = 1;
  selection.releaseAll();
  assert.deepEqual(selection.statedRanges(), []);
  assert.deepEqual(register.unionFor(0, Urgency.NEAR), [{ byteStart: 0, byteEnd: 11 }]);
  worker.close();

  const before = workAt(worker.rows, 0);
  const after = workAt(worker.rows, 1);
  const held = before.filter(row => row.phase === "selected" && row.coordinate === "file");
  const released = after.filter(row => row.phase === "deselected" && row.coordinate === "file");
  assert.deepEqual(held.map(row => [row.file, row.from, row.to]), [[0, 0, 16], [1, 8, 10]]);
  assert.deepEqual(released.map(row => [row.file, row.from, row.to]), [[0, 0, 16], [1, 8, 10]],
    "selection withdrawal has its own edge without implying demand or residency withdrawal");
  assert.deepEqual(demandedBytes(after, 0), range(0, 12));
  const job = held[0].job;
  const scope = before.filter(row => row.job === job && row.relation === "envelope").map(row => row.relatedJob);
  const intersecting = before.filter(row => row.phase === "demand-add" && scope.includes(row.job));
  assert.deepEqual(intersecting.map(row => [row.file, row.from, row.to]).sort((a, b) => a[1] - b[1]), [[0, 0, 8], [0, 4, 12]]);
});

test("file statistics do not treat a pending store write as readable bytes", () => {
  const worker = workerSource();
  const completed = [];
  const pending = [];
  const store = { put(_piece, _bytes, done) { pending.push(done); } };
  const fileStats = (revision, location) => {
    const stats = worker.work("W10", "file-stats");
    observeStats(stats, revision, 0, { fileLength: 8, residence: [{ start: 0, end: 8, location }] });
  };
  const observeWrite = (process, phase) => phase === "begin" ? worker.work(process, "piece-store") : undefined;
  assert.equal(tracePieceStorePut(store, observeWrite, () => worker.clock.at), true);

  store.put(0, Buffer.alloc(8), error => completed.push(error));
  worker.clock.at = 1;
  fileStats(10, "writing");
  worker.clock.at = 2;
  const fault = new Error("/private/media.mkv write failed");
  pending.shift()(fault);
  fileStats(11, "missing");
  worker.clock.at = 3;
  store.put(0, Buffer.alloc(8), error => completed.push(error));
  worker.clock.at = 4;
  pending.shift()(null);
  fileStats(12, "memory");
  worker.close();

  assert.deepEqual(completed, [fault, null]);
  const full = workAt(worker.rows, 4);
  assert.deepEqual(full.filter(row => row.coordinate === "piece").map(row => [row.phase, row.at]), [
    ["write-failed", 2], ["written", 4]
  ]);
  assert.deepEqual(full.filter(row => row.phase === "readable" && row.at === 4).map(row => [row.file, row.from, row.to]), [[0, 0, 8]]);
  assert.equal(JSON.stringify(worker.rows).includes(fault.message), false);
  assert.deepEqual(workAt(worker.rows, 1).filter(row => row.phase === "readable"), [],
    "a W10 cut during the store write must not credit [0,8) as readable");
});

test("FILE_STATS keeps projected arrival ranges and capture age separate from physical traffic", () => {
  const worker = workerSource();
  const forecastRanges = [{ from: 0, to: 8, availableAt: 1_000_000 }, { from: 8, to: 10, availableAt: 1_000_040 }];
  const stats = { fileLength: 10, residence: [{ start: 0, end: 10, location: "missing" }] };
  worker.clock.at = 1;
  const first = worker.work("W10", "file-stats");
  worker.clock.at = 4;
  observeStats(first, 10, 0, stats, { plannedBytes: 10 }, null,
    { forecastRequested: true, forecastStart: 2, forecastEnd: 3, forecastAgeMs: 1, forecastRanges });
  worker.clock.at = 5;
  const repeat = worker.work("W10", "file-stats");
  worker.clock.at = 8;
  observeStats(repeat, 11, 0, stats, { plannedBytes: 10 }, null,
    { forecastRequested: true, forecastStart: 6, forecastEnd: 7, forecastAgeMs: 5, forecastRanges });
  worker.clock.at = 9;
  const unavailable = worker.work("W10", "file-stats");
  worker.clock.at = 12;
  observeStats(unavailable, 12, 0, stats, null, null,
    { forecastRequested: true, forecastStart: 10, forecastEnd: 11, forecastRanges: [] });
  worker.close();

  const early = workAt(worker.rows, 4);
  const all = workAt(worker.rows, 12);
  const arrivals = rows => rows.filter(row => row.phase === "arrival-projected").map(row =>
    [row.job, row.coordinate, row.file, row.from, row.to, row.availableAt]);
  const projected = job => forecastRanges.map(({ from, to, availableAt }) => [job, "file", 0, from, to, availableAt]);
  assert.deepEqual(arrivals(early), projected(first.job), "the first capture must retain each projected arrival range");
  assert.deepEqual(arrivals(all), [...projected(first.job), ...projected(repeat.job)]);
  assert.deepEqual(all.filter(row => row.relation === "resource" && row.value.startsWith("capture-"))
    .map(row => [row.job, row.value]), [[first.job, "capture-10"], [repeat.job, "capture-11"], [unavailable.job, "capture-12"]]);
  const captures = all.filter(row => row.event === "work-service" && row.kind === "availability");
  assert.deepEqual(captures.map(row => [row.job, row.provenance, row.sampleStart, row.sampleEnd, row.ageMs]), [
    [first.job, "projected", 2, 3, 1], [repeat.job, "projected", 6, 7, 5], [unavailable.job, "unavailable", 10, 11, undefined]
  ]);
  assert.ok(captures.at(-1).reason);
  assert.equal(all.some(row => row.attempt), false, "repeated W10 captures do not request or arrive any block");
  const rates = all.filter(row => row.event === "work-service" && row.kind === "download");
  assert.deepEqual(rates.map(row => [row.job, row.provenance]), [
    [first.job, "unavailable"], [repeat.job, "unavailable"], [unavailable.job, "unavailable"]
  ]);
  assert.ok(rates.every(row => row.reason && row.done === undefined));
});

const envelope = { version: 2, producer: "worker", incarnation: "worker", sequence: 2, at: 5 };
const block = { event: "work-range", job: "piece", source, coordinate: "piece", piece: 0,
  phase: "requested", from: 0, to: 8, attempt: "first" };
const claim = { event: "work-claim", job: "piece", claim: "piece-store", resource: "disk",
  kind: "storage", phase: "granted", amount: 8, unit: "bytes" };
const member = { event: "work-member", job: "piece", resource: "swarm", scope: "competing",
  kind: "competing", phase: "join" };
const service = { event: "work-service", job: "piece", resource: "swarm", sample: "sample", kind: "download",
  provenance: "measured", model: "effective", calibration: "observed-counter", scope: "competing",
  sampleStart: 0, sampleEnd: 5, unit: "bytes", total: 8, done: 3, remaining: 5, activeMs: 2, blockedMs: 3 };

test("the browser cannot produce backend physical work records", () => {
  for (const fields of [block, claim, member, service]) {
    assert.equal(validateActualTrace({ ...envelope, ...fields }), null);
    const browser = { ...envelope, ...fields, producer: "browser", incarnation: "browser" };
    assert.ok(validateActualTrace(browser)?.reason, `browser cannot own ${fields.event}`);
  }
});

test("the primary work job belongs to the emitter but related jobs and samples can be foreign", () => {
  const related = { ...envelope, event: "work-link", job: block.job, relation: "envelope",
    relatedJobOwner: "proxy", relatedJob: "purpose" };
  assert.equal(validateActualTrace(related), null);
  const sample = { ...envelope, event: "work-link", job: block.job, relation: "sample",
    sampleOwner: "proxy", value: "sample" };
  assert.equal(validateActualTrace(sample), null);
  for (const fields of [block, claim, member, service, related, sample]) {
    assert.ok(validateActualTrace({ ...envelope, ...fields, jobOwner: "proxy" })?.reason,
      `the emitter cannot use a foreign primary job on ${fields.event}`);
  }
});

test("known service work is conserved even when the sample stops partway through", () => {
  assert.equal(validateActualTrace({ ...envelope, ...service }), null);
  for (const patch of [{ remaining: 6 }, { remaining: 4 }, { done: 9, remaining: 0 }]) {
    assert.ok(validateActualTrace({ ...envelope, ...service, ...patch })?.reason,
      "done plus remaining must equal total without an overrun");
  }
});

test("service active and blocked time cannot exceed the observed interval", () => {
  assert.equal(validateActualTrace({ ...envelope, ...service }), null);
  assert.equal(validateActualTrace({ ...envelope, ...service, blockedMs: 0 }), null);
  for (const patch of [{ activeMs: 6, blockedMs: 0 }, { activeMs: 3 }, { activeMs: 0, blockedMs: 6 }]) {
    assert.ok(validateActualTrace({ ...envelope, ...service, ...patch })?.reason,
      "active and blocked time do not fit inside [0,5]");
  }
});

function attemptStream(observations) {
  let now = 0;
  const rows = [];
  const trace = createActualTrace({ producer: "worker", incarnation: "worker", now: () => now,
    emit: capture(rows) });
  trace.write("job", { job: "piece", process: "W8", resource: "swarm", phase: "start" });
  for (const patch of observations) {
    now++;
    const { event, ...fields } = block;
    trace.write(event, { ...fields, ...patch });
  }
  now++;
  trace.write("job", { job: "piece", process: "W8", resource: "swarm", phase: "end", outcome: "success" });
  trace.close();
  return rows;
}

test("an attempt row cannot terminate a block that was never requested", () => {
  for (const phase of ["arrived", "failed", "cancelled"]) {
    const result = reconstructActualTrace(attemptStream([{ phase }]));
    assert.equal(result.complete, false, `${phase} without a request must invalidate replay`);
  }
});

test("a second distinct request cannot reuse an outstanding attempt identity", () => {
  const rows = attemptStream([{}, { to: 4 }, { phase: "failed" }]);
  assert.equal(reconstructActualTrace(rows).complete, false, "conflicting requests reused one physical attempt identity");
});

test("the cut retains an outstanding request and a partial arrival cannot exceed it", () => {
  const rows = attemptStream([{ from: 2, to: 6 }, { phase: "arrived", from: 2, to: 4 }]);
  const prefix = reconstructActualTrace(rows.filter(row => row.at <= 1));
  const openWithoutAttempt = reconstructActualTrace(rows.filter(row => row.at < 1));
  assert.deepEqual(prefix.work.map(row => [row.phase, row.from, row.to]), [["requested", 2, 6]]);
  assert.deepEqual(prefix.reasons.toSorted(), openWithoutAttempt.reasons.toSorted(),
    "an outstanding request at the cut is not malformed evidence");
  assert.equal(reconstructActualTrace(rows).complete, true, "an in-range partial arrival is valid");
  const validArrival = { phase: "arrived", from: 2, to: 4 };
  for (const patch of [{ from: 1 }, { to: 7 }, { source: "different-source" }, { piece: 1 }]) {
    const wrong = attemptStream([{ from: 2, to: 6 }, { ...validArrival, ...patch }]);
    assert.equal(reconstructActualTrace(wrong).complete, false, "arrival is outside the accepted request");
  }
});

test("exact repeated delivery is idempotent but a second terminal event conflicts", () => {
  const rows = attemptStream([{}, { phase: "failed" }]);
  const terminal = rows.find(row => row.event === "work-range" && row.phase === "failed");
  const duplicate = reconstructActualTrace([...rows, structuredClone(terminal)]);
  assert.equal(duplicate.complete, true);
  assert.equal(duplicate.work.filter(row => row.phase === "failed").length, 1);
  for (const phase of ["failed", "arrived", "cancelled"]) {
    const second = attemptStream([{}, { phase: "failed" }, { phase }]);
    assert.equal(reconstructActualTrace(second).complete, false,
      `a distinct ${phase} event cannot terminate the same physical attempt twice`);
  }
});
