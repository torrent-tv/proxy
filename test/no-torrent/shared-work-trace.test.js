import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { createActualTrace, MAX_ACTUAL_TRACE_BYTES, reconstructActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { DemandRegister } from "../../services/torrent/demand/DemandRegister.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { PriorityOrchestrator } from "../../services/viewer/PriorityOrchestrator.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { tracePieceStorePut } from "../../services/torrent/worker/trace-piece-store-put.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

function stream(producer, incarnation) {
  let now = 0;
  const rows = [];
  const trace = createActualTrace({ producer, incarnation, now: () => now,
    emit: record => rows.push(JSON.parse(JSON.stringify(record))) });
  return {
    rows,
    at(time, event, fields, captureAt) {
      now = time;
      trace.write(event, fields, captureAt);
    },
    close() { trace.close(); }
  };
}

function work(rows) {
  const result = reconstructActualTrace(rows);
  assert.ok(Array.isArray(result.work), "the shared reader exposes validated work observations");
  return result.work;
}

function job(stream, at, name, process, phase, extra = {}) {
  stream.at(at, "job", { job: name, process, phase, resource: "processor",
    ...(phase === "end" ? { outcome: "success" } : {}), ...extra });
}

function sample(stream, at, options) {
  stream.at(at, "work-service", {
    provenance: "measured", model: "effective", calibration: "observed-counter",
    scope: "running", unit: "bytes", total: 8, done: 8, remaining: 0,
    activeMs: 2, blockedMs: 0, kind: "download", resource: "wire", ...options
  });
}

function countMissing(rows) {
  const demands = new Map();
  const readable = new Set();
  for (const row of rows.filter(row => row.event === "work-range")) {
    const base = row.coordinate === "piece" ? 8 * row.piece : 0;
    const bytes = Array.from({ length: row.to - row.from }, (_, offset) => base + row.from + offset);
    if (row.phase === "demand-add") demands.set(row.demand, bytes);
    if (row.phase === "demand-remove") demands.delete(row.demand);
    if (row.phase === "readable") for (const byte of bytes) readable.add(byte);
  }
  return new Set([...demands.values()].flat().filter(byte => !readable.has(byte))).size;
}

test("shared demand, readable coverage and physical attempts have separate byte counts", () => {
  const owner = stream("worker", "worker");
  job(owner, 0, "windows", "W7", "start");
  job(owner, 0, "piece-zero", "W8", "start");
  const range = (at, phase, from, to, fields, job = "piece-zero") => owner.at(at, "work-range",
    { job, source: "film", phase, from, to, ...fields });
  const piece = { piece: 0, coordinate: "piece" };
  const file = { file: 0, coordinate: "file" };
  range(1, "demand-add", 0, 8, { ...file, demand: "picture" }, "windows");
  range(2, "demand-add", 4, 12, { ...file, demand: "sound" }, "windows");
  range(3, "selected", 0, 8, file, "windows");
  range(4, "requested", 0, 8, { ...piece, attempt: "first" });
  range(5, "failed", 0, 8, { ...piece, attempt: "first" });
  range(6, "requested", 0, 8, { ...piece, attempt: "retry" });
  range(7, "requested", 0, 8, { ...piece, attempt: "duplicate" });
  range(8, "cancelled", 0, 8, { ...piece, attempt: "duplicate" });
  range(9, "arrived", 0, 8, { ...piece, attempt: "retry" });
  range(10, "verified", 0, 8, piece);
  job(owner, 10, "piece-zero", "W8", "end");
  job(owner, 10, "store", "W9", "start");
  range(11, "written", 0, 8, piece, "store");
  job(owner, 11, "store", "W9", "end");
  job(owner, 12, "residence", "W9", "start");
  range(12, "readable", 0, 8, piece, "residence");
  range(13, "demand-remove", 0, 8, { ...file, demand: "picture" }, "windows");
  range(14, "retained", 0, 8, piece, "residence");
  job(owner, 14, "residence", "W9", "end");
  job(owner, 15, "windows", "W7", "end");
  owner.close();

  const rows = work(owner.rows);
  assert.deepEqual([2, 10, 11, 12, 13, 14].map(at =>
    countMissing(rows.filter(row => row.at <= at))), [12, 12, 12, 4, 4, 4]);
  const attempts = rows.filter(row => row.attempt);
  assert.deepEqual(attempts.map(row => [row.attempt, row.phase]), [
    ["first", "requested"], ["first", "failed"], ["retry", "requested"],
    ["duplicate", "requested"], ["duplicate", "cancelled"], ["retry", "arrived"]
  ]);
  const traffic = phase => attempts.filter(row => row.phase === phase)
    .reduce((sum, row) => sum + row.to - row.from, 0);
  assert.equal(traffic("requested"), 24);
  assert.equal(traffic("arrived"), 8);
});

test("two jobs can reference one delivery sample across producer incarnations", () => {
  const worker = stream("worker", "worker");
  job(worker, 0, "delivery-job", "W8", "start");
  sample(worker, 2, { job: "delivery-job", sample: "delivery", sampleStart: 0, sampleEnd: 2 });
  job(worker, 2, "delivery-job", "W8", "end");
  worker.close();

  const proxy = stream("proxy", "proxy");
  const outputs = [["picture", "P8.v"], ["sound", "P8.a"]];
  for (const [name, process] of outputs) {
    job(proxy, 11, name, process, "start");
    proxy.at(11, "work-link", { job: name, relation: "sample", value: "delivery", sampleOwner: "worker" });
  }
  for (const [name, process] of outputs) {
    job(proxy, 12, name, process, "end");
  }
  proxy.close();

  const observation = worker.rows.find(row => row.event === "work-service");
  const delivery = [...proxy.rows, ...worker.rows.toReversed(), observation].filter(Boolean);
  const rows = work(delivery);
  assert.equal(reconstructActualTrace(delivery).complete, true);
  assert.deepEqual(rows.filter(row => row.event === "work-service").map(row =>
    [row.incarnation, row.sample, row.sampleStart, row.sampleEnd, row.done]), [["worker", "delivery", 0, 2, 8]]);
  assert.deepEqual(rows.filter(row => row.relation === "sample").map(row =>
    [row.job, row.sampleOwner, row.value]), [["picture", "worker", "delivery"], ["sound", "worker", "delivery"]]);
});

test("a fake store callback exposes a write result without making the piece readable", () => {
  const rows = [];
  const clock = { at: 0 };
  const jobs = createSourceAddJobs({ incarnation: "worker", now: () => clock.at, emit: row => rows.push(row) });
  jobs.observeDemand("film", null, false,
    [{ page: "page", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request" }], "film");
  const store = { put(_piece, _bytes, callback) { this.finish = callback; } };
  const observe = (process, phase) => phase === "begin" ? jobs.work("film", process, "piece-store") : undefined;
  assert.equal(tracePieceStorePut(store, observe, () => clock.at), true);

  const callbacks = [];
  store.put(3, Buffer.alloc(4), error => callbacks.push(error));
  clock.at = 2;
  store.finish(null);
  store.put(4, Buffer.alloc(2), error => callbacks.push(error));
  const error = new Error("private/path failed");
  clock.at = 3;
  store.finish(error);
  jobs.close();
  assert.deepEqual(callbacks, [null, error]);

  const ranges = rows.filter(row => row.event === "work-range");
  assert.deepEqual(ranges.map(row => [row.piece, row.phase, row.from, row.to]), [
    [3, "written", 0, 4], [4, "write-failed", 0, 2]
  ]);
  assert.equal(JSON.stringify(ranges).includes(error.message), false);
});

function proxyTrace(enabled) {
  const rows = [];
  const clock = { at: 0 };
  const trace = new SourceWaitTrace({ incarnation: "proxy", now: () => clock.at,
    emit: row => { if (row.version === 2) rows.push(JSON.parse(JSON.stringify(row))); } });
  if (enabled) {
    const viewer = { outputs: new Set(["picture", "sound"]) };
    trace.remember("film", { wait: "wait", attempt: 1, actual: {
      page: "page", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request"
    }, scope: { viewer, fileIndex: 0 } });
  }
  return { trace, rows, clock };
}

test("withdrawing a registered window removes that demand and leaves the overlap owned", { timeout: 5000 }, async () => {
  const { trace, rows } = proxyTrace(true);
  const register = new DemandRegister();
  register.state({ claimant: "picture", fileIndex: 0, byteStart: 0, byteEnd: 5, urgency: 1 });
  const start = (boundary, resource) => trace.source("film", "work", { boundary, resource });
  const initial = start("W7", "priority-map");
  assert.ok(initial?.job, "the existing demand needs a trace job when observation starts");
  const { observeDownloadWork } = await import("../../services/torrent/worker/download-work.js");
  let first = true;
  observeDownloadWork({}, { register, selection: {} }, (...args) => {
    if (!first) return start(...args);
    first = false;
    return initial;
  });
  register.state({ claimant: "sound", fileIndex: 0, byteStart: 3, byteEnd: 8, urgency: 1 });
  assert.equal(register.withdraw("picture"), true);
  assert.equal(register.withdraw("picture"), false);
  assert.deepEqual(register.windows().map(window => window.claimant), ["sound"]);
  trace.close();
  const ranges = rows.filter(row => row.event === "work-range");
  assert.deepEqual(ranges.map(row => [row.phase, row.file, row.from, row.to]),
    [["demand-add", 0, 0, 6], ["demand-add", 0, 3, 9], ["demand-remove", 0, 0, 6]]);
  assert.ok(ranges[0].demand && ranges[1].demand);
  assert.notEqual(ranges[0].demand, ranges[1].demand);
  assert.equal(ranges[2].demand, ranges[0].demand);
});

test("expiry detaches one worker subscription exactly once", () => {
  const { trace, rows, clock } = proxyTrace(true);
  const detached = [];
  const pool = new WorkerTorrentPool({ traceSource: key => trace.current(key)?.resource }, {
    traceDemand(key, contexts, detach) { detached.push([key, contexts[0].action, detach]); }
  });
  trace.onDetach = (key, context, opening) => pool.detachTrace(key, context, opening);
  clock.at = 30 * 60_000 + 1; // One millisecond past SOURCE_CONTEXT_TTL_MS.
  assert.deepEqual(trace.contexts("film"), []);
  trace.close();
  assert.equal(detached.length, 1);
  assert.deepEqual(detached[0], ["film", "open", true]);
  assert.deepEqual(rows.filter(row => row.event === "loss").map(row => row.reason), ["expired"]);
});

function linkedJobs(rows, job) {
  const jobs = new Set([job]);
  for (const id of jobs) {
    for (const row of rows) {
      if (row.relation !== "envelope") continue;
      if (row.job === id) jobs.add(row.relatedJob);
      if (row.relatedJob === id) jobs.add(row.job);
    }
  }
  return jobs;
}

test("a posted priority map identifies its viewer action and output across byte resolution", { timeout: 5000 }, async () => {
  const { trace, rows } = proxyTrace(true);
  trace.remember("film", { wait: "other", attempt: 1, actual: {
    page: "other-page", action: "other-action", revision: 1, consumer: "other-viewer", seekId: null, request: "other-request"
  }, scope: { viewer: { outputs: new Set(["sound"]) }, fileIndex: 0 } });
  const observeWait = trace.source.bind(trace);
  const posted = [];
  const pool = new WorkerTorrentPool({ observeWait }, {
    setPriorityMap(params) { posted.push(structuredClone(params)); return { appliedMs: 0 }; }
  });
  const maps = new DownloadMaps({ observeWait, publish: map => pool.setPriorityMap(map),
    resolvePlayback: async () => [{ byteStart: 0, byteEnd: 7, priority: 1 }] });
  const viewer = { id: "viewer", isPresent: () => true, playing: true, positionSeconds: () => 0 };
  const output = { id: "picture", outputKey: "picture", file: { sourceKey: "film", fileIndex: 0, durationSeconds: 8 } };
  const pending = [];
  const priority = new PriorityOrchestrator({ observeWait, viewers: { forOutput: () => new Map([[viewer.id, viewer]]) },
    publish: map => pending.push(maps.playback(map)) });
  priority.publishFor({ sessionGroups: [[output]], now: 0 });
  await Promise.all(pending);
  trace.close();
  assert.equal(posted.length, 1);
  assert.ok(posted[0].mapWork?.relatedJob);
  assert.equal(posted[0].mapWork.relatedJobOwner, "proxy");
  const jobs = linkedJobs(rows, posted[0].mapWork.relatedJob);
  const attached = rows.filter(row => jobs.has(row.job) && row.event === "dependency" && row.phase === "attach");
  assert.deepEqual([...new Set(attached.map(row => row.action))], ["open"]);
  assert.ok(rows.some(row => jobs.has(row.job) && row.relation === "output" && row.value));
});

async function downloadObservation() {
  const rows = [];
  const jobs = createSourceAddJobs({ incarnation: "worker", now: () => 0, emit: row => rows.push(row) });
  const context = { page: "page", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request" };
  const register = new DemandRegister();
  const selection = {};
  const torrent = { pieceLength: 8, files: [{ offset: 0, length: 8 }] };
  const start = (...args) => jobs.work("film", ...args);
  assert.equal(typeof jobs.work, "function", "worker jobs expose observed download work");
  const { observeDownloadWork } = await import("../../services/torrent/worker/download-work.js");
  const attach = alias => {
    jobs.observeDemand("film", null, false, [context], alias);
    observeDownloadWork(torrent, { register, selection }, start);
  };
  attach("first");
  const state = (claimant, byteStart) => register.state({ claimant, fileIndex: 0, byteStart, byteEnd: 7, urgency: 1 });
  state("picture", 0);
  return { rows, register, selection, state, attach, detach: () => jobs.detach("film", context), close: () => jobs.close() };
}

test("clearing demand removes each live window once", { timeout: 5000 }, async () => {
  const { rows, register, state, close } = await downloadObservation();
  state("sound", 4);
  register.clear();
  register.clear();
  close();
  const demands = phase => rows.filter(row => row.phase === phase).map(row => row.demand).sort();
  assert.equal(new Set(demands("demand-add")).size, 2);
  assert.deepEqual(demands("demand-remove"), demands("demand-add"));
  assert.equal(countMissing(rows), 0);
});

test("selection identifies both overlapping demands across register revisions", { timeout: 5000 }, async () => {
  const { rows, selection, state, close } = await downloadObservation();
  state("sound", 4);
  selection.observeSelection(0, 0);
  close();
  const selected = rows.filter(row => row.phase === "selected");
  assert.ok(selected.length);
  const additions = rows.filter(row => row.phase === "demand-add");
  assert.equal(additions.length, 2);
  const jobs = new Set(selected.flatMap(row => [...linkedJobs(rows, row.job)]));
  const links = rows.filter(row => jobs.has(row.job) && row.relation === "resource").map(row => row.value);
  for (const add of additions) {
    assert.ok(jobs.has(add.job) || selected.some(row => row.demand === add.demand) ||
      rows.some(row => row.job === add.job && row.relation === "resource" && links.includes(row.value)),
    "selection must identify every contributing demand, including the earlier revision");
  }
});

test("reattachment uses the new source alias for worker selection", { timeout: 5000 }, async () => {
  const { rows, selection, detach, attach, close } = await downloadObservation();
  detach();
  attach("next");
  selection.observeSelection(0, 0);
  close();
  assert.deepEqual(rows.filter(row => row.phase === "selected").map(row => row.source), ["next"]);
});

test("reattachment snapshots windows changed during a gap once and pairs their removal", { timeout: 5000 }, async () => {
  const { rows, register, state, detach, attach, close } = await downloadObservation();
  detach();
  state("picture", 4);
  const cut = rows.length;
  attach("next");
  attach("next");
  register.withdraw("picture");
  close();
  const ranges = rows.slice(cut).filter(row => row.event === "work-range");
  assert.deepEqual(ranges.map(row => [row.phase, row.source, row.from, row.to]),
    [["demand-add", "next", 4, 8], ["demand-remove", "next", 4, 8]]);
  assert.ok(ranges[0].demand);
  assert.equal(ranges[0].demand, ranges[1].demand);
});

function reconcile(enabled) {
  const { trace, rows } = proxyTrace(enabled);
  const decisions = [];
  const file = { sourceKey: "film", fileIndex: 0 };
  const picture = { id: "picture", outputKey: "picture", file, timeline: { segmentCount: 4 } };
  const sound = { ...picture, id: "sound", outputKey: "sound", spec: { carries: "audio-only" } };
  const host = {
    outputs: new Map([["picture", picture], ["sound", sound]]),
    priority: {
      publishFor: ({ sessionGroups }) => decisions.push(["publish", [...sessionGroups].flat().map(output => output.id)]),
      mapForOutput: () => []
    },
    encodeOrchestrator: {
      setSegmentCount: (output, count) => decisions.push(["segments", output, count]),
      notePriorityMap: (output, map) => decisions.push(["map", output, map]),
      reconcile: () => decisions.push(["reconcile"])
    },
    observeWait: trace.source.bind(trace)
  };
  new EncodeRuns(host).planEncodersNow();
  trace.close();
  return { decisions, rows };
}

test("a picture and sound reconcile pass is one job and preserves scheduling decisions", () => {
  const disabled = reconcile(false);
  const enabled = reconcile(true);
  assert.deepEqual(disabled.rows, []);
  assert.deepEqual(enabled.decisions, disabled.decisions);
  assert.equal(enabled.decisions.filter(([decision]) => decision === "reconcile").length, 1);

  const labels = enabled.rows.filter(row => row.event === "work-link" && row.relation === "label" &&
    ["P7.v", "P7.a"].includes(row.value));
  assert.deepEqual(labels.map(row => row.value).sort(), ["P7.a", "P7.v"]);
  assert.equal(new Set(labels.map(row => row.job)).size, 1);
  const sharedJob = labels[0].job;
  assert.equal(enabled.rows.filter(row => row.event === "job" && row.job === sharedJob && row.phase === "start").length, 1);
  const reconcileSamples = enabled.rows.filter(row => row.event === "work-service" && row.kind === "reconcile");
  assert.equal(reconcileSamples.length, 1);
});

const INPUT = Buffer.from("head-films");
async function prepareInput(enabled) {
  const { trace, rows, clock } = proxyTrace(enabled);
  const deferred = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const output = { id: "picture", outputKey: "picture", file: { sourceKey: "film", fileIndex: 0 } };
  const source = { sourceKey: "film", fileIndex: 0,
    input: { original: true, fileLength: INPUT.length, ranges: [[0, 3], [5, 9]], selections: [] } };
  const reads = [];
  const inputs = new EncodeInputs({
    matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges(_source, ranges) {
      reads.push(ranges);
      const data = ranges.map(([from, to]) => INPUT.subarray(from, to + 1));
      return ranges[0][0] === 0 ? Promise.resolve(data) : deferred.promise.then(() => data);
    },
    reviseBudget: async () => inputs.allow(INPUT.length),
    changed: () => ready.resolve(),
    failed: (_output, error) => ready.reject(error),
    observeWait: trace.source.bind(trace), now: () => clock.at
  });
  assert.equal(inputs.take(output, 0, 0), null);
  await ready.promise;
  const admitted = inputs.take(output, 0, 0);
  assert.equal(admitted?.kind, "result");
  const retained = admitted.read(0, 0, 3).bytes.toString();
  assert.equal(retained, "head");
  const prefix = rows.slice();
  clock.at = 5;
  deferred.resolve();
  assert.equal(await admitted.whole, true);
  const whole = admitted.read(0, 5, 9).bytes.toString();
  admitted.release();
  trace.close();
  return { reads, retained, whole, rows, prefix };
}

test("real input preparation preserves partial deferred work and its read decisions with tracing enabled", { timeout: 5000 }, async () => {
  const { rows, prefix, ...enabled } = await prepareInput(true);
  const { rows: disabledRows, prefix: _prefix, ...disabled } = await prepareInput(false);
  assert.deepEqual(enabled, disabled);
  assert.deepEqual(disabledRows, []);
  const samples = rows.filter(row => row.event === "work-service");
  assert.ok(samples.some(row => row.kind === "header-copy" && row.done === 4), "header copy is measured on the actual input path");
  assert.ok(samples.some(row => row.kind === "stretch-copy" && row.done === 5 && row.remaining === 0),
    "the actual deferred copy reports completion");
  assert.equal(prefix.some(row => row.event === "work-service" && row.kind === "stretch-copy" && row.done === 5), false);
});

test("deferred input does not turn an unresolved reader promise into measured active copy time", { timeout: 5000 }, async () => {
  const { rows, prefix } = await prepareInput(true);
  const copies = rows.filter(row => row.event === "work-service" && row.kind === "stretch-copy");
  assert.ok(copies.some(row => row.sampleStart === 0 && row.sampleEnd === 5),
    "record the observed deferred-copy interval");
  assert.equal(copies.some(row => row.sampleStart === 0 && row.sampleEnd === 5 &&
    row.activeMs === 5 && row.blockedMs === 0 && row.provenance === "measured"), false,
  "promise duration alone does not distinguish service from waiting");
  assert.equal(prefix.some(row => row.event === "work-service" && row.kind === "stretch-copy" && row.done === 5), false);
});

test("two admitted outputs reuse one allocation until the last release", { timeout: 5000 }, async () => {
  const { trace, rows, clock } = proxyTrace(true);
  const file = { sourceKey: "film", fileIndex: 0 };
  const source = { ...file, input: { original: true, fileLength: INPUT.length,
    ranges: [[0, INPUT.length - 1]], commonRanges: [], selections: [] } };
  const inputs = new EncodeInputs({
    matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => [INPUT], reviseBudget: async () => inputs.allow(INPUT.length),
    changed() {}, failed: (_output, error) => { throw error; },
    observeWait: trace.source.bind(trace), now: () => clock.at
  });
  const picture = await inputs.acquire({ id: "picture", outputKey: "picture", file }, 0, 0);
  assert.equal(await picture.whole, true);
  clock.at = 1;
  const sound = await inputs.acquire({ id: "sound", outputKey: "sound", file, spec: { carries: "audio-only" } }, 0, 0);
  assert.equal(await sound.whole, true);
  assert.equal(sound.sharedBytes, INPUT.length);
  clock.at = 2;
  await picture.release();
  assert.equal(inputs.held(), INPUT.length);
  clock.at = 3;
  await sound.release();
  assert.equal(inputs.held(), 0);
  trace.close();
  const claims = rows.filter(row => row.event === "work-claim" && row.resource === "input-memory" && row.amount === INPUT.length);
  assert.deepEqual(claims.map(row => [row.at, row.phase]), [
    [0, "requested"], [0, "granted"], [1, "reused"], [2, "withdrawn"], [3, "withdrawn"], [3, "released"]
  ]);
  assert.equal(new Set(claims.map(row => row.claim)).size, 1);
  assert.deepEqual([0, 1, 2, 3].map(at => heldAfter(claims, at)), [INPUT.length, INPUT.length, INPUT.length, 0]);
});

test("a shared allowance queried for refused input never increases held memory", { timeout: 5000 }, async () => {
  const { trace, rows, clock } = proxyTrace(true);
  const file = { sourceKey: "film", fileIndex: 0 };
  const inputs = new EncodeInputs({
    matroskaIdOf, resolve: async output => ({ kind: "result", sources: [{
      ...file, fileIndex: output.file.fileIndex, input: { original: true, fileLength: INPUT.length,
        ranges: [[0, INPUT.length - 1]], commonRanges: [], selections: [] }
    }] }),
    readRanges: async () => [INPUT], reviseBudget: async () => inputs.allow(INPUT.length),
    changed() {}, failed: (_output, error) => { throw error; },
    observeWait: trace.source.bind(trace), now: () => clock.at
  });
  const picture = await inputs.acquire({ id: "picture", outputKey: "picture", file }, 0, 0);
  assert.equal(await picture.whole, true);
  clock.at = 1;
  const other = { id: "sound", outputKey: "sound", file: { ...file, fileIndex: 1 } };
  const sound = await inputs.acquire(other, 0, 0);
  assert.equal(sound, null);
  const held = inputs.held();
  assert.equal(held, INPUT.length);
  inputs.retain(other, []);
  clock.at = 2;
  await picture.release();
  trace.close();
  const memory = rows.filter(row => row.event === "work-claim" && row.kind === "memory");
  assert.ok(memory.some(row => row.phase === "refused" && row.amount === INPUT.length));
  assert.deepEqual(memory.filter(row => row.phase === "granted").map(row => row.amount), [INPUT.length]);
  assert.deepEqual([0, 1, 2].map(at => heldAfter(memory, at)), [held, held, 0]);
});

function audioRun(t, competitors = []) {
  const { trace, rows, clock } = proxyTrace(true);
  const child = fakeProcess({ exitsWhenKilled: false });
  t.mock.method(childProcess, "spawn", () => child);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.method(Date, "now", () => clock.at + 1);
  t.mock.method(performance, "now", () => clock.at);
  const output = {
    id: "sound", outputKey: "sound", output: {},
    spec: { carries: "audio-only", transcodesAudio: false, audio: { trackIndex: 0 } },
    file: { sourceKey: "film", fileIndex: 0, durationSeconds: 8, media: { audioCodec: "aac" } },
    timeline: new Timeline({ boundaries: [0, 4, 8], cutGrid: "keyframe" }),
    segmentFormat: { ...fmp4Format, id: "unjudged", readMediaRanges: undefined }
  };
  const input = { original: true, fingerprint: "sound", to: 1, release() {},
    sources: [{ fileIndex: 0, timeShiftSeconds: 0, input: { demuxer: "matroska",
      selections: [{ index: 0, track: { type: "audio" } }] } }] };
  const store = { initOf: () => null, directoryFor: () => ".", publish: (_key, name) => fmp4Format.servedNameOf(name) };
  const running = [...competitors];
  const runs = new EncodeRuns({
    runningOutputs: () => [...running],
    outputs: new Map([["sound", output]]), observeWait: trace.source.bind(trace),
    encodeInputs: { retain() {}, take: () => input, failureOf: () => null },
    encodeOrchestrator: { runsOn: () => [], wantedSegmentsOn: () => [] },
    outputTimes: { segmentStartTime: (session, index) => session.timeline.publishedStartOf(index) },
    invalidateWaits() {}, productionFailed() {},
    segmentFiles: store,
    logger: silentLogger, localBaseUrl: "http://127.0.0.1", servesAudioSeparately: () => true,
    videoEncoder: { kind: "software", name: "libx264" }, ffmpegBin: "/nonexistent/ttv-598/no-encoder"
  });
  const run = runs.makeRunOrRefusal("sound", 0, 1, "shared work measurement");
  assert.equal(run.refused, undefined, run.refused);
  assert.equal(run.process, child);
  running.push(run.address);
  clock.at = 1000;
  child.stdio[3].write("making-0r1-00000.mp4\n");
  assert.equal(run.lastError, "");
  return { trace, rows, clock, run, child, store, running };
}

test("first output keeps the missing device observation and its opening interval", t => {
  const { trace, rows } = audioRun(t);
  trace.close();
  const opening = rows.filter(row => row.event === "work-service" && row.kind === "open");
  assert.deepEqual(opening.map(row => [row.provenance, row.reason, row.sampleStart, row.sampleEnd, row.activeMs]),
    [["unavailable", "device-unavailable", 0, 1000, undefined]]);
});

test("only a successfully published sound segment records measured service", t => {
  const { trace, rows, clock, run, store } = audioRun(t);
  clock.at = 2000;
  store.publish = () => null;
  assert.throws(() => run.onClosed("making-0r1-00001.mp4", null), /could not be stored/);
  trace.close();
  const published = rows.filter(row => row.event === "work-service" && row.kind === "publication");
  assert.deepEqual(published.map(row => [row.provenance, row.unit, row.done, row.reason]),
    [["measured", "segments", 1, undefined], ["unavailable", undefined, undefined, "unavailable"]]);
  assert.deepEqual(published.map(sample => rows.find(row => row.job === sample.job &&
    row.event === "job" && row.phase === "end")?.outcome), ["success", "failed"]);
});

test("paused time between two closed pieces is excluded from measured processing", t => {
  const { trace, rows, clock, run, child } = audioRun(t);
  clock.at = 1500;
  assert.equal(run.pause("other work"), true);
  clock.at = 3500;
  assert.equal(run.resume("ready"), true);
  clock.at = 4000;
  child.stdio[3].write("making-0r1-00001.mp4\n");
  assert.equal(run.speedReading?.workingSeconds, 1);
  trace.close();
  const membership = rows.filter(row => row.event === "work-member" && row.resource === "encoder");
  assert.deepEqual(membership.map(row => [row.at, row.phase]), [[0, "join"], [1500, "leave"], [3500, "join"]]);
  const service = rows.filter(row => row.event === "work-service" && row.kind === "processing");
  assert.deepEqual(service.map(row => [row.sampleStart, row.sampleEnd, row.reason, row.activeMs, row.blockedMs, row.done]),
    [[1500, 3500, "paused", undefined, undefined, undefined], [1000, 4000, undefined, 1000, 2000, 4]]);
});

test("a processing sample exposes an untraced competitor or records unavailable scope", t => {
  const { trace, rows, clock, child } = audioRun(t, ["private-other-output"]);
  clock.at = 4000;
  child.stdio[3].write("making-0r1-00001.mp4\n");
  trace.close();
  const sample = rows.find(row => row.kind === "processing" && row.sampleStart === 1000 && row.sampleEnd === 4000);
  assert.ok(sample);
  assert.equal(JSON.stringify(rows).includes("private-other-output"), false);
  if (sample.provenance === "unavailable") assert.ok(sample.reason);
  else assert.equal(membersAfter(rows.filter(row => row.scope === sample.scope), 1000).length, 2);
});

test("a processing interval with a changed running set has no measured scope", t => {
  const { trace, rows, clock, child, running } = audioRun(t);
  clock.at = 2000;
  running.push("private-other-output");
  clock.at = 4000;
  child.stdio[3].write("making-0r1-00001.mp4\n");
  trace.close();
  const sample = rows.find(row => row.kind === "processing" && row.sampleStart === 1000 && row.sampleEnd === 4000);
  assert.equal(sample?.provenance, "unavailable");
  assert.ok(sample.reason);
});

test("overlapping pause and starvation retain both reasons and one membership gap", t => {
  const { trace, rows, clock, run, child } = audioRun(t);
  clock.at = 1500;
  run.inputWaitBegins();
  clock.at = 2000;
  assert.equal(run.pause("other work"), true);
  clock.at = 2500;
  run.inputWaitEnds();
  clock.at = 3500;
  assert.equal(run.resume("ready"), true);
  clock.at = 4000;
  child.stdio[3].write("making-0r1-00001.mp4\n");
  trace.close();
  const members = rows.filter(row => row.event === "work-member" && row.resource === "encoder");
  assert.deepEqual(members.map(row => [row.at, row.phase]), [[0, "join"], [1500, "leave"], [3500, "join"]]);
  const service = rows.filter(row => row.event === "work-service" && row.kind === "processing");
  assert.deepEqual(service.filter(row => row.reason).map(row => [row.reason, row.sampleStart, row.sampleEnd]).sort(),
    [["paused", 2000, 3500], ["starved", 1500, 2500]]);
  assert.deepEqual(service.filter(row => !row.reason).map(row => [row.activeMs, row.blockedMs]), [[1000, 2000]]);
});

function heldAfter(rows, at) {
  const held = new Map();
  for (const row of rows.filter(row => row.event === "work-claim" && row.at <= at)) {
    if (["granted", "held"].includes(row.phase)) held.set(row.claim, row.amount);
    if (row.phase === "released") held.delete(row.claim);
  }
  return [...held.values()].reduce((sum, amount) => sum + amount, 0);
}

function membersAfter(rows, at) {
  const members = new Map();
  for (const row of rows.filter(row => row.event === "work-member" && row.at <= at)) {
    const key = [row.resource, row.kind, row.job].join("/");
    if (row.phase === "join") members.set(key, true);
    if (row.phase === "leave") members.delete(key);
  }
  return [...members.keys()].sort();
}

for (const shared of [false, true]) {
  test(`claims and active membership change at the release edge (shared copy: ${shared})`, () => {
    const owner = stream("proxy", "proxy");
    const soundCopy = shared ? "picture-copy" : "sound-copy";
    const memory = (at, phase, name, edgeJob, extra = {}) => owner.at(at, "work-claim",
      { job: edgeJob, claim: name, resource: "memory", kind: "memory", phase, ...extra });
    const member = (at, phase, kind, producerJob, resource) => owner.at(at, "work-member",
      { job: producerJob, resource, scope: "copying", kind, phase });
    job(owner, 0, "picture", "Stretch", "start");
    job(owner, 0, "sound", "Stretch", "start");
    memory(0, "requested", "input", "picture", { amount: 8, unit: "bytes" });
    owner.at(1, "work-claim", { job: "sound", claim: "rejected-slot", resource: "video-device",
      kind: "slot", phase: "refused", reason: "capacity" });
    owner.at(2, "work-claim", { job: "sound", claim: "unknown-slot", resource: "video-device",
      kind: "slot", phase: "unknown", reason: "slot-unavailable" });
    memory(3, "granted", "input", "picture", { amount: 8, unit: "bytes" });
    member(3, "join", "active", "picture", "picture-copy");
    memory(4, "reused", "input", "sound", { amount: 8, unit: "bytes" });
    member(4, "join", "active", "sound", soundCopy);
    if (shared) member(4, "join", "competing", "sound", "picture-copy");
    sample(owner, 5, { sample: "partial", job: "picture", kind: "stretch-copy", resource: "picture-copy",
      scope: "copying", sampleStart: 0, sampleEnd: 5, activeMs: 2, blockedMs: 3, done: 2, remaining: 6 });
    memory(6, "withdrawn", "input", "picture", { reason: "unavailable" });
    member(6, "leave", "active", "picture", "picture-copy");
    job(owner, 6, "picture", "Stretch", "end", { outcome: "cancelled", reason: "stopped" });
    member(7, "leave", "active", "sound", soundCopy);
    if (shared) member(7, "leave", "competing", "sound", "picture-copy");
    memory(7, "released", "input", "sound", { amount: 8, unit: "bytes" });
    job(owner, 7, "sound", "Stretch", "end");
    job(owner, 8, "restart", "Stretch", "start");
    owner.at(8, "work-link", { job: "restart", relation: "predecessor", relatedJobOwner: "proxy", relatedJob: "picture" });
    job(owner, 9, "restart", "Stretch", "end");
    owner.close();

    const rows = work(owner.rows);
    assert.equal(reconstructActualTrace(owner.rows).complete, true);
    assert.deepEqual([2, 3, 4, 6, 7].map(at => heldAfter(rows, at)), [0, 8, 8, 8, 0]);
    assert.deepEqual(membersAfter(rows, 2), []);
    const soundMembers = shared ? ["picture-copy/active/sound", "picture-copy/competing/sound"] : ["sound-copy/active/sound"];
    assert.deepEqual(membersAfter(rows, 4), ["picture-copy/active/picture", ...soundMembers].sort());
    assert.deepEqual(membersAfter(rows, 6), soundMembers);
    assert.deepEqual(membersAfter(rows, 7), []);
    const partial = rows.find(row => row.sample === "partial");
    assert.deepEqual([partial.total, partial.done, partial.remaining, partial.activeMs, partial.blockedMs], [8, 2, 6, 2, 3]);
    assert.deepEqual(rows.filter(row => row.kind === "slot").map(row => [row.phase, row.reason, row.amount]),
      [["refused", "capacity", undefined], ["unknown", "slot-unavailable", undefined]]);
    assert.deepEqual(rows.filter(row => row.relation === "predecessor").map(row => [row.job, row.relatedJob]), [["restart", "picture"]]);
  });
}

for (const copyEnd of [4000, 9000]) {
  test(`only the union of opening and deferred copy delays production (copy ends at ${copyEnd} ms)`, () => {
    const owner = stream("proxy", "proxy");
    const opening = { sample: "opening", job: "run", kind: "open",
      resource: "encoder", sampleStart: 2000, sampleEnd: 7000, activeMs: 5000, unit: "seconds", total: 5, done: 5 };
    const copy = { sample: "deferred", job: "run", kind: "stretch-copy",
      resource: "copy", sampleStart: 2000, sampleEnd: copyEnd, activeMs: copyEnd - 2000 };
    job(owner, 2000, "run", "Open", "start");
    for (const observation of [opening, copy].sort((a, b) => a.sampleEnd - b.sampleEnd)) {
      sample(owner, observation.sampleEnd, observation);
    }
    const firstProcessing = copyEnd === 4000 ? 7000 : 9000;
    const finished = firstProcessing + 1000;
    sample(owner, finished, { sample: "processing", job: "run", kind: "processing",
      resource: "encoder", sampleStart: firstProcessing, sampleEnd: finished, activeMs: 1000,
      total: 1, done: 1, unit: "seconds", output: "picture", path: "encode", codec: "h264", configuration: "software" });
    job(owner, finished, "run", "Open", "end");
    owner.close();

    const service = work(owner.rows).filter(row => row.event === "work-service");
    const waiting = new Set();
    for (const row of service.filter(row => ["open", "stretch-copy"].includes(row.kind))) {
      for (let ms = row.sampleStart; ms < row.sampleEnd; ms++) waiting.add(ms);
    }
    const processing = service.find(row => row.kind === "processing");
    assert.equal(2000 + waiting.size, processing.sampleStart);
    assert.equal(2000 + waiting.size + processing.activeMs, copyEnd === 4000 ? 8000 : 10_000);
  });
}

test("effective processing samples retain changing contention and exclude stopped time from service", () => {
  const owner = stream("proxy", "proxy");
  job(owner, 0, "picture", "F2.v", "start");
  job(owner, 0, "sound", "F2.a", "start");
  const member = (at, phase, producerJob) => owner.at(at, "work-member",
    { job: producerJob, resource: "encoder", scope: "running", kind: "active", phase });
  const rate = (id, from, to, done) => sample(owner, to, { job: "picture", sample: id, kind: "processing",
    resource: "encoder", sampleStart: from, sampleEnd: to, activeMs: to - from, total: done,
    done, unit: "seconds", output: "picture", path: "encode", codec: "h264", configuration: "software" });
  member(0, "join", "picture");
  member(0, "join", "sound");
  rate("contended", 0, 1000, 1);
  member(1000, "leave", "sound");
  job(owner, 1000, "sound", "F2.a", "end", { outcome: "cancelled", reason: "stopped" });
  rate("alone", 1000, 4000, 9);
  job(owner, 4000, "picture", "F2.v", "suspend", { reason: "starved" });
  member(4000, "leave", "picture");
  owner.at(6000, "work-service", { job: "picture", sample: "starvation", resource: "encoder",
    kind: "processing", provenance: "unavailable", reason: "not-measured", sampleStart: 4000, sampleEnd: 6000 });
  job(owner, 6000, "picture", "F2.v", "end", { outcome: "cancelled", reason: "stopped" });
  owner.close();

  const rows = work(owner.rows);
  const effective = rows.filter(row => row.event === "work-service" && row.model === "effective");
  assert.deepEqual(effective.map(row => [row.done, row.activeMs, row.scope]), [[1, 1000, "running"], [9, 3000, "running"]]);
  const seconds = effective.reduce((sum, row) => sum + row.done, 0);
  const elapsed = effective.reduce((sum, row) => sum + row.activeMs / 1000, 0);
  assert.equal(seconds / elapsed, 2.5);
  assert.deepEqual(membersAfter(rows, 0), ["encoder/active/picture", "encoder/active/sound"]);
  assert.deepEqual(membersAfter(rows, 1000), ["encoder/active/picture"]);
  assert.deepEqual(membersAfter(rows, 4000), []);
  const gap = rows.find(row => row.sample === "starvation");
  assert.deepEqual([gap.reason, gap.sampleStart, gap.sampleEnd, gap.activeMs], ["not-measured", 4000, 6000, undefined]);
  assert.deepEqual(owner.rows.filter(row => row.job === "picture" && row.reason && row.event === "job")
    .map(row => [row.phase, row.reason]), [["suspend", "starved"], ["end", "stopped"]]);
});

test("a cut preserves action origin and a missing interval without a future publication rate", () => {
  const browser = stream("browser", "page");
  const open = { page: "page", action: "open", revision: 1, originAt: 100, kind: "open" };
  const seek = { page: "page", action: "seek", revision: 2, originAt: 300, kind: "seek" };
  browser.at(100, "action", { ...open, phase: "begin" });
  browser.at(200, "action", { ...open, phase: "end", outcome: "success", endedAt: 190 }, 190);
  browser.at(300, "action", { ...seek, phase: "begin" });
  browser.at(500, "action", { ...seek, phase: "end", outcome: "success", endedAt: 420 }, 420);
  browser.close();

  const proxy = stream("proxy", "proxy");
  for (const [action, start] of [[open, 6], [seek, 40]]) {
    const id = action.action;
    const edge = { page: action.page, action: id, revision: action.revision, jobOwner: "proxy", job: id };
    job(proxy, start, id, "P11.v", "start");
    proxy.at(start, "dependency", { ...edge, phase: "attach" });
    proxy.at(start + 2, "work-service", { job: id, sample: `${id}-gap`, resource: "disk",
      kind: "publication", provenance: "unavailable", reason: "device-unavailable",
      sampleStart: start, sampleEnd: start + 2 });
    proxy.at(start + 3, "work-link", { job: id, relation: "segment", value: id === "open" ? 0 : 4 });
    sample(proxy, start + 5, { job: id, sample: `${id}-publication`, kind: "publication", resource: "disk",
      sampleStart: start + 3, sampleEnd: start + 5 });
    job(proxy, start + 5, id, "P11.v", "end");
    proxy.at(start + 5, "dependency", { ...edge, phase: "satisfy" });
  }
  proxy.close();

  const browserCut = browser.rows.filter(row => (row.observedAt ?? row.at) <= 450);
  const proxyCut = proxy.rows.filter(row => (row.observedAt ?? row.at) <= 44);
  const prefix = [...browserCut, ...proxyCut];
  const before = work(prefix);
  assert.equal(reconstructActualTrace(prefix).complete, false);
  assert.deepEqual(before.filter(row => row.job === "seek" && row.event === "work-service")
    .map(row => [row.sample, row.sampleStart, row.sampleEnd, row.reason, row.activeMs]),
    [["seek-gap", 40, 42, "device-unavailable", undefined]]);
  const seekBefore = [...reconstructActualTrace(prefix).actions.values()].find(action => action.action === "seek");
  assert.deepEqual(seekBefore.events.map(row => [row.phase, row.originAt]), [["begin", 300]]);
  const full = reconstructActualTrace([...browser.rows, ...proxy.rows]);
  assert.equal(full.complete, true);
  assert.deepEqual(full.work.filter(row => row.kind === "publication" && row.provenance === "measured")
    .map(row => [row.job, row.sampleEnd]), [["open", 11], ["seek", 45]]);
  const seekAfter = [...full.actions.values()].find(action => action.action === "seek");
  assert.deepEqual(seekAfter.events.map(row => [row.phase, row.originAt]), [["begin", 300], ["end", 300]]);
});

test("work records apply range, quantity, size and privacy validation", () => {
  const base = { version: 2, producer: "worker", incarnation: "worker", sequence: 2, at: 4 };
  const range = { ...base, event: "work-range", job: "piece", source: "film", piece: 0,
    coordinate: "piece", from: 0, to: 1, phase: "requested", attempt: "first" };
  assert.equal(validateActualTrace(range), null);
  for (const patch of [{ to: 0 }, { from: -1 }, { to: 1.5 }, { piece: undefined }, { file: 0 },
    { attempt: undefined }, { source: "/private/media.mkv" }, { peer: "10.0.0.1" }, { source: "x".repeat(129) }]) {
    assert.ok(validateActualTrace({ ...range, ...patch })?.reason, JSON.stringify(patch));
  }
  const unavailable = { ...base, event: "work-service", sample: "missing", resource: "wire", kind: "download",
    sampleStart: 0, sampleEnd: 4, provenance: "unavailable", reason: "device-unavailable" };
  assert.equal(validateActualTrace(unavailable), null);
  for (const patch of [{ activeMs: 0 }, { sampleStart: 5 }, { reason: null }, { reason: "private/path" }]) {
    assert.ok(validateActualTrace({ ...unavailable, ...patch })?.reason, JSON.stringify(patch));
  }

  const owner = stream("worker", "worker");
  owner.at(4, "work-range", { ...range, source: "/private/media.mkv" });
  owner.close();
  assert.equal(owner.rows.some(row => row.event === "loss"), true);
  assert.ok(owner.rows.every(row => Buffer.byteLength(JSON.stringify(row)) <= MAX_ACTUAL_TRACE_BYTES));
  assert.equal(JSON.stringify(owner.rows).includes("/private/media.mkv"), false);
});

test("work replay reports missing cross-owner references and conflicting sequence records", () => {
  const proxy = stream("proxy", "proxy");
  job(proxy, 0, "open", "Open", "start");
  proxy.at(1, "work-link", { job: "open", relation: "sample", value: "missing", sampleOwner: "worker" });
  job(proxy, 2, "open", "Open", "end");
  proxy.close();

  const rows = work(proxy.rows);
  const link = rows.find(row => row.relation === "sample");
  assert.deepEqual([link?.sampleOwner, link?.value], ["worker", "missing"]);
  assert.equal(reconstructActualTrace(proxy.rows).complete, false);
  const worker = stream("worker", "worker");
  sample(worker, 2, { sample: "missing", sampleStart: 0, sampleEnd: 2 });
  worker.close();
  const full = [...proxy.rows, ...worker.rows];
  assert.equal(reconstructActualTrace(full).complete, true);
  assert.equal(reconstructActualTrace([...full, { ...link, value: "conflict" }]).complete, false);
});
