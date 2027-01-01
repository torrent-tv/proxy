import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createActualTrace, reconstructActualTrace } from "../../contract/envelope.js";
import { DemandRegister } from "../../services/torrent/demand/DemandRegister.js";
import { Urgency } from "../../services/torrent/demand/Urgency.js";
import { SwarmSelection } from "../../services/torrent/download/SwarmSelection.js";
import { PlaybackProjection } from "../../services/torrent/PlaybackProjection.js";
import { applyObservedMap, linkDownloadDemands, observeDownloadWork, observeStats } from "../../services/torrent/worker/download-work.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { tracePieceStorePut } from "../../services/torrent/worker/trace-piece-store-put.js";
import { installWireRequestTiming, observeDownloadVerification } from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { startWork } from "../../utils/work-trace.js";

const source = "shared-source";
const resource = "swarm";
const piece = { coordinate: "piece", piece: 0 };
const file = { coordinate: "file", file: 0 };

function workerTrace() {
  const rows = [];
  const clock = { at: 0 };
  const now = () => clock.at;
  const trace = createActualTrace({ producer: "worker", incarnation: "source-worker", now,
    emit: row => rows.push(structuredClone(row)) });
  return { rows, clock, now, close: () => trace.close(),
    start: (process, resource) => startWork(trace, now, source, process, resource) };
}

function sourceWorkerTrace() {
  const rows = [];
  const clock = { at: 0 };
  const now = () => clock.at;
  const jobs = createSourceAddJobs({ incarnation: "source-worker", now, emit: row => rows.push(structuredClone(row)) });
  jobs.observeDemand(source, null, false,
    [{ page: "watch", action: "open", revision: 1, consumer: "viewer", seekId: null, request: "request" }], source);
  return { rows, clock, now, close: () => jobs.close(),
    start: (process, resource) => jobs.work(source, process, resource) };
}

test("FILE_STATS retains exact fractional availability on the captured file", () => {
  const worker = workerTrace();
  const arrivals = [{ from: 0, to: 4, availableAt: 1_798_684_800_000.375 },
    { from: 4, to: 8, availableAt: 1_798_684_800_010 }];
  const observe = (revision, file, forecastRanges, start, end) => {
    worker.clock.at = start;
    const job = worker.start("W10", "file-stats");
    worker.clock.at = end;
    observeStats(job, revision, file, { fileLength: 8 }, { plannedBytes: 8 }, null,
      { forecastRequested: true, forecastStart: start, forecastEnd: end, forecastRanges });
    return job.job;
  };
  const first = observe(41, 1, arrivals, 1, 3);
  const second = observe(42, 0, [{ from: 0, to: 8, availableAt: 1_798_684_800_004.25 }], 5, 8);
  worker.close();

  const before = reconstructActualTrace(worker.rows.filter(row => row.at <= 3));
  const observed = before.work.filter(row => row.phase === "arrival-projected");
  assert.deepEqual(observed.map(row => [row.job, row.coordinate, row.file, row.from, row.to, row.availableAt]),
    arrivals.map(({ from, to, availableAt }) => [first, "file", 1, from, to, availableAt]));
  assert.deepEqual(before.work.filter(row => row.relation === "resource").map(row => [row.job, row.value]),
    [[first, "capture-41"]]);
  const all = reconstructActualTrace(worker.rows);
  assert.equal(all.complete, true, all.reasons.join(", "));
  assert.deepEqual(all.work.filter(row => row.kind === "availability").map(row =>
    [row.job, row.provenance, row.sampleStart, row.sampleEnd]), [[first, "projected", 1, 3], [second, "projected", 5, 8]]);
  assert.deepEqual(all.work.filter(row => row.job === second && row.phase === "arrival-projected")
    .map(row => [row.file, row.availableAt]), [[0, 1_798_684_800_004.25]]);
});

function writeFixture() {
  const worker = workerTrace();
  const store = {
    put(_piece, _bytes, callback) { this.complete = callback; },
    locationOf: () => "missing"
  };
  tracePieceStorePut(store, (process, phase) => phase === "begin" ? worker.start(process, "piece-store") : undefined, worker.now);
  store.put(0, Buffer.alloc(8), () => {});
  const pending = reconstructActualTrace(worker.rows);
  worker.clock.at = 20;
  store.complete(null);
  worker.close();
  return { pending, complete: reconstructActualTrace(worker.rows) };
}

test("a pending store callback does not prove active storage membership", () => {
  const { pending } = writeFixture();
  assert.ok(pending.jobs.some(job => job.process === "W9"), "the put must be observable while pending");
  assert.equal(pending.work.some(row => row.event === "work-member" && row.kind === "active" && row.phase === "join"), false,
    "an unresolved put does not show when storage actually begins writing");
});

test("a delayed store success proves written bytes but not active write time", () => {
  const { pending, complete } = writeFixture();
  assert.equal(pending.work.some(row => row.phase === "written" || row.phase === "readable"), false);
  assert.equal(complete.complete, true, complete.reasons.join(", "));
  assert.deepEqual(complete.work.filter(row => row.phase === "written").map(row =>
    [row.piece, row.from, row.to, row.at]), [[0, 0, 8, 20]]);
  assert.equal(complete.work.some(row => row.phase === "readable"), false, "a callback is not a read");
  const samples = complete.work.filter(row => row.kind === "storage-write");
  assert.deepEqual(samples.map(row => [row.provenance, row.reason, row.sampleStart, row.sampleEnd]),
    [["unavailable", "not-observed", 0, 20]], "the unavailable storage service spans the put and successful callback");
  assert.ok(samples.every(row => row.activeMs === undefined && row.blockedMs === undefined),
    "a 20 ms delay supplies neither the active nor blocked storage service duration");
});

function fakeWire() {
  return {
    requests: [],
    request(piece, offset, length, callback) {
      this.requests.push({ piece, offset, length, callback });
    },
    reply(error, bytes) {
      this.requests.shift().callback(error, bytes);
    }
  };
}

test("synchronous dispatch does not leave a cut with silently absent selection", () => {
  const worker = workerTrace();
  const register = new DemandRegister();
  const wire = fakeWire();
  const { beforeSelect, prefix, complete } = selectionFixture(true, { worker, register, wire });
  const selected = read => read.work.filter(row => row.phase === "selected");
  assert.equal(beforeSelect.some(row => row.phase === "selected"), false,
    "selection was not yet accepted when select was entered");
  assert.deepEqual(selected(prefix).map(row => [row.coordinate, row.file, row.from, row.to, row.at]),
    [["file", 0, 0, 8, 2]], "the owner's selection is observable when the ask is issued");
  assertSelectionLink(prefix, selected(prefix)[0]);
  assert.deepEqual(selected(complete), selected(prefix), "a successful select must not record the same edge twice");
});

function selectionFixture(observeBeforeAsk, {
  worker = workerTrace(), register = new DemandRegister(), wire = fakeWire()
} = {}) {
  let beforeSelect;
  const torrent = {
    pieceLength: 8, length: 8, files: [{ offset: 0, length: 8 }],
    wires: [wire],
    _selections: { _items: [] },
    select(from, to, priority) {
      beforeSelect = worker.rows.slice();
      if (observeBeforeAsk) this._selections._items.push({ from, to, priority });
      else this._selections = undefined;
      worker.clock.at = 2;
      wire.request(from, 0, 8, () => {});
      worker.clock.at = 3;
      if (!observeBeforeAsk) this._selections = { _items: [{ from, to, priority }] };
    }
  };
  const selection = new SwarmSelection({ torrent, register, findStore: () => ({ locationOf: () => "missing" }) });
  observeDownloadWork(torrent, { register, selection }, worker.start, source);
  register.state({ claimant: "viewer", fileIndex: 0, byteStart: 0, byteEnd: 7, urgency: Urgency.NEAR });
  installWireRequestTiming(wire, (piece, from, bytes) => {
    const job = worker.start("W8", resource);
    linkDownloadDemands(torrent, job, piece, from, from + bytes);
    job.range("requested", "piece", piece, from, from + bytes, { attempt: job.job });
    return () => {
      job.range("cancelled", "piece", piece, from, from + bytes, { attempt: job.job });
      job.end("cancelled");
    };
  }, worker.now);
  worker.clock.at = 1;
  assert.equal(selection.reconcile().stated, 1);
  worker.clock.at = 4;
  wire.reply(new Error("request was cancelled"));
  worker.close();

  const asked = worker.rows.find(row => row.phase === "requested");
  assert.ok(asked, "select issued a real fake-wire request");
  return { beforeSelect,
    prefix: reconstructActualTrace(worker.rows.filter(row => row.sequence <= asked.sequence)),
    complete: reconstructActualTrace(worker.rows) };
}

function assertSelectionLink(prefix, selection) {
  const asked = prefix.work.find(row => row.phase === "requested");
  assert.ok(asked, "the W8 ask stays in the replay cut");
  assert.ok(prefix.work.some(row => row.job === asked.job && row.relation === "envelope" &&
    row.relatedJobOwner === selection.incarnation && row.relatedJob === selection.job),
  "the W8 ask links to its exact W7 selection owner and job");
}

function recordSet({ producer = "worker", process = "W8", coordinate = piece, outcome = "before", phase = "arrived" } = {}) {
  const base = { version: 2, producer, incarnation: "source-owner" };
  const job = { event: "job", job: "request", process, resource };
  const block = { event: "work-range", job: job.job, source, from: 0, to: 8, attempt: "attempt", ...coordinate };
  const records = [
    { event: "stream", phase: "begin", at: 0 },
    { ...job, phase: "start", at: 0 },
    { ...block, phase: "requested", at: 1 }
  ];
  const answer = { ...block, phase, at: 5 };
  if (outcome === "before") records.push(answer);
  records.push({ ...job, phase: "end", outcome: "success", at: 5 });
  if (outcome === "after") records.push(answer);
  records.push({ event: "stream", phase: "end", at: 5 });
  return records.map((row, i) => ({ ...base, ...row, sequence: i + 1,
    ...(row.event === "stream" && row.phase === "end" ? { highWater: i + 1 } : {}) }));
}

for (const [name, fields] of [
  ["proxy producer", { producer: "proxy" }],
  ["W9 job", { process: "W9" }],
  ["file coordinate", { coordinate: file }]
]) {
  test(`a ${name} cannot own W8 piece attempts`, () => {
    const read = reconstructActualTrace(recordSet(fields));
    assert.equal(read.complete, false, `accepted physical block request and arrival from the wrong ${name}`);
    assert.equal(read.work.some(row => row.attempt === "attempt"), false,
      "an observation with no physical authority cannot contribute traffic");
  });
}

for (const [name, bad] of [
  ["proxy verification", { producer: "proxy", process: "W8", coordinate: piece, phase: "verified" }],
  ["file-coordinate verification", { producer: "worker", process: "W8", coordinate: file, phase: "verified" }],
  ["W8 write", { producer: "worker", process: "W8", coordinate: piece, phase: "written" }],
  ["file-coordinate write", { producer: "worker", process: "W9", coordinate: file, phase: "written" }],
  ["W7 readability", { producer: "worker", process: "W7", coordinate: file, phase: "readable" }],
  ["piece-coordinate FILE_STATS readability", { producer: "worker", process: "W10", coordinate: piece, phase: "readable" }],
  ["withdrawal", { producer: "worker", process: "W8", coordinate: piece, phase: "withdrawn" }]
]) {
  test(`the reader rejects ${name} without the authority of its physical boundary`, () => {
    const records = recordSet({ ...bad, outcome: "missing" });
    const { attempt: _, ...range } = records[2];
    records[2] = { ...range, phase: bad.phase };
    const read = reconstructActualTrace(records);
    assert.equal(read.complete, false, `the reader accepted ${bad.process} ${bad.phase} from ${bad.producer}`);
    assert.equal(read.work.some(row => row.phase === bad.phase), false);
  });
}

test("the same live attempt stays outstanding in its prefix but fails without a terminal outcome", () => {
  const rows = recordSet({ outcome: "missing" });
  const empty = reconstructActualTrace(rows.slice(0, 2));
  const live = reconstructActualTrace(rows.slice(0, 3));
  assert.deepEqual(live.reasons.toSorted(), empty.reasons.toSorted(), "an outstanding request is valid at a live cut");
  assert.deepEqual(live.work.map(row => [row.phase, row.piece, row.from, row.to]), [["requested", 0, 0, 8]]);
  const terminal = reconstructActualTrace(rows);
  assert.equal(terminal.complete, false, "a terminal W8 job cannot leave its attempt unresolved");
  assert.deepEqual(terminal.work.map(row => row.phase), ["requested"]);
});

test("a W8 outcome after its terminal sequence cannot close the attempt", () => {
  const correct = recordSet();
  const result = correct.find(row => row.phase === "arrived");
  const delivery = [...correct.toReversed(), structuredClone(result)];
  const read = reconstructActualTrace(delivery);
  assert.equal(read.complete, true, read.reasons.join(", "));
  assert.deepEqual(read.work.map(row => row.phase), ["requested", "arrived"], "exact redelivery is not another arrival");

  const late = reconstructActualTrace(recordSet({ outcome: "after" }));
  assert.equal(late.complete, false, "equal clock times cannot move a late outcome before the terminal sequence");
  assert.deepEqual(late.work.map(row => row.phase), ["requested"]);
});

function quantitySet(patch = {}) {
  const base = { version: 2, producer: "proxy", incarnation: "input-proxy" };
  const job = { event: "job", job: "stretch", process: "Stretch", resource: "original-copy" };
  const quantity = { event: "quantity", job: job.job, unit: "seconds", total: 4, provenance: "measured", sampleStart: 1 };
  return [
    { event: "stream", phase: "begin", at: 0 },
    { ...job, phase: "start", at: 0 },
    { ...quantity, at: 4, done: 1.25, remaining: 2.75, activeMs: 2, sampleEnd: 3, ...patch },
    { ...quantity, at: 7, done: 4, remaining: 0, activeMs: 4, sampleEnd: 6 },
    { ...job, phase: "end", outcome: "success", at: 7 },
    { event: "stream", phase: "end", highWater: 6, at: 8 }
  ].map((row, i) => ({ ...base, sequence: i + 1, ...row }));
}

for (const [name, patch] of [
  ["nonconserving progress", { remaining: 3 }],
  ["progress beyond the known total", { done: 5, remaining: 0 }],
  ["active time larger than the bracket", { activeMs: 3 }],
  ["a bracket ending in the future", { sampleEnd: 5 }]
]) {
  test(`a quantity cannot retain ${name}`, () => {
    const read = reconstructActualTrace(quantitySet(patch));
    assert.equal(read.complete, false, `reader accepted ${name}`);
    assert.deepEqual(read.quantities.map(row => row.done), [4], "only the later valid quantity may be retained");
  });
}

test("a cut exposes ordered retained quantities separately from rates and future progress", () => {
  const rows = quantitySet();
  const early = reconstructActualTrace(rows.slice(0, 3));
  assert.deepEqual(early.quantities, [rows[2]], "no future completion value belongs to the earlier cut");
  assert.equal(early.work.some(row => row.event === "work-service"), false);
  const full = reconstructActualTrace([...rows.toReversed(), structuredClone(rows[2])]);
  assert.equal(full.complete, true, full.reasons.join(", "));
  assert.deepEqual(full.quantities, rows.slice(2, 4), "quantity observations use owner sequence, not delivery order");
  assert.equal(full.work.some(row => row.event === "work-service"), false);
});

test("pre-merge purposes retain raw byte ownership instead of the packed selection", () => {
  const projection = new PlaybackProjection();
  const outputs = ["picture", "sound"].map(outputKey => ({
    outputKey, grid: [0, 1, 2], readyRevision: 0, ready: () => new Map()
  }));
  projection.update({ zones: [{ from: 0, to: 2, priority: 50, urgent: true }], outputs });
  projection.setRanges("picture", 0, [[0, 11]], [[0, 5], [10, 11]]);
  projection.setRanges("picture", 1, [[20, 23]], [[20, 23]]);
  projection.setRanges("sound", 0, [[24, 27]], [[24, 27]]);
  projection.setRanges("sound", 1, [[4, 9]], [[4, 9]]);
  const packed = projection.windows();
  const purpose = (job, outputKey, start) => ({
    job, owner: "page-proxy", outputKey, map: { on: from => ({ priority: from === start ? 50 : 0 }) }
  });
  const observed = projection.demandRangesOf([
    purpose("picture-purpose", "picture", 0), purpose("sound-purpose", "sound", 1)
  ], packed, 32);
  assert.deepEqual(observed, { demands: [
    { owner: "page-proxy", job: "picture-purpose", ranges: [{ from: 0, to: 6 }, { from: 10, to: 12 }] },
    { owner: "page-proxy", job: "sound-purpose", ranges: [{ from: 4, to: 10 }] }
  ], reason: undefined });

  const worker = workerTrace();
  const register = new DemandRegister();
  const torrent = { pieceLength: 8, files: [{ offset: 0, length: 32 }] };
  observeDownloadWork(torrent, { register, selection: {} }, worker.start, source);
  const mapJob = worker.start("W7", "priority-map");
  applyObservedMap(register, mapJob, () => {}, { fileIndex: 0, purposes: observed.demands });
  mapJob.end();
  const request = worker.start("W8", resource);
  // Piece 1 offsets [1,4) intersect sound at byte 9 and picture at 10–11.
  linkDownloadDemands(torrent, request, 1, 1, 4);
  request.range("requested", "piece", 1, 1, 4, { attempt: request.job });
  request.range("cancelled", "piece", 1, 1, 4, { attempt: request.job });
  request.end("cancelled");
  worker.close();

  const rows = worker.rows;
  const links = rows.filter(row => row.job === request.job && row.relation === "envelope");
  const linked = rows.filter(row => links.some(link => link.relatedJob === row.job) && row.phase === "demand-add");
  assert.deepEqual(linked.map(row => [row.from, row.to]), [[10, 12], [4, 10]],
    "the wire attempt cannot borrow picture's disjoint [0,6) merely because the scheduler packed it");
  const owners = linked.map(range => rows.find(row => row.job === range.job && row.relatedJobOwner === "page-proxy")?.relatedJob);
  assert.deepEqual(owners, ["picture-purpose", "sound-purpose"]);
});

test("the fake wire retry establishes verification before put completion and later readability", () => {
  const worker = workerTrace();
  let stored = false;
  const store = {
    put(_piece, _bytes, callback) { this.complete = () => { stored = true; callback(null); }; },
    locationOf: () => stored ? "memory" : "missing"
  };
  const torrent = { store };
  tracePieceStorePut(store, (process, phase) => phase === "begin" ? worker.start(process, "piece-store") : undefined, worker.now);
  const verification = observeDownloadVerification(torrent, (piece, bytes, attempt) => {
    const verify = worker.start("W8", "piece-verification");
    verify.relate("predecessor", attempt);
    verify.range("verified", "piece", piece, 0, bytes);
    verify.end();
  });
  verification.attach(store);
  const wire = fakeWire();
  assert.equal(installWireRequestTiming(wire, (piece, from, length) => {
    const job = worker.start("W8", resource);
    job.range("requested", "piece", piece, from, from + length, { attempt: job.job });
    const finish = (phase, bytes) => {
      job.range(phase, "piece", piece, from, from + (bytes ?? length), { attempt: job.job });
      job.end(phase === "arrived" ? "success" : phase);
    };
    finish.deliver = (callback, owner, args) => verification.deliver(piece, job, callback, owner, args);
    return finish;
  }, worker.now), true);

  wire.request(0, 0, 8, () => {});
  worker.clock.at = 2;
  wire.reply(new Error("fake first delivery failed"));
  worker.clock.at = 3;
  wire.request(0, 0, 8, (_error, bytes) => store.put(0, bytes, () => {}));
  worker.clock.at = 4;
  wire.reply(null, Buffer.alloc(8));
  const pending = reconstructActualTrace(worker.rows);
  const edges = rows => rows.filter(row => row.coordinate === "piece" || row.phase === "readable").map(row => row.phase);
  assert.deepEqual(edges(pending.work), ["requested", "failed", "requested", "arrived", "verified"]);
  const firstAsk = pending.work.find(row => row.phase === "requested");
  const retry = pending.work.find(row => row.phase === "arrived");
  assert.notEqual(firstAsk.attempt, retry.attempt);
  const verify = pending.work.find(row => row.phase === "verified");
  assert.equal(pending.work.find(row => row.job === verify.job && row.relation === "predecessor")?.relatedJob, retry.job);

  worker.clock.at = 7;
  store.complete();
  worker.clock.at = 8;
  const capture = worker.start("W10", "file-stats");
  observeStats(capture, 1, 0, { fileLength: 8, residence: [{ start: 0, end: 8, location: store.locationOf(0) }] });
  worker.close();
  const full = reconstructActualTrace(worker.rows);
  assert.equal(full.complete, true, full.reasons.join(", "));
  assert.deepEqual(edges(full.work), ["requested", "failed", "requested", "arrived", "verified", "written", "readable"]);
});

test("a synchronous ask without visible selection retains uncertainty, not selection", () => {
  const worker = sourceWorkerTrace();
  const { prefix, complete } = selectionFixture(false, { worker });
  assert.equal(prefix.work.some(row => row.phase === "selected"), false,
    "the synchronous ask does not make intended selection authoritative");
  const gaps = prefix.work.filter(row => row.event === "work-service" && row.kind === "availability");
  assert.deepEqual(gaps.map(row => [row.provenance, row.reason, row.sampleStart, row.sampleEnd]),
    [["unavailable", "not-observed", 1, 2]], "the ask cut retains the bounded selection gap");
  assert.equal(prefix.jobs.find(job => job.job === gaps[0].job)?.process, "W7",
    "the uncertainty belongs to the in-flight selection");
  assertSelectionLink(prefix, gaps[0]);
  assert.deepEqual(worker.rows.filter(row => row.event === "loss").map(row => [row.owner, row.reason, row.at]),
    [[source, "unavailable", 2]], "the real worker gap is recorded at the unwitnessed ask");
  assert.deepEqual(complete.reasons, ["unavailable"], "later selection cannot erase the earlier loss");
  assert.deepEqual(complete.work.filter(row => row.phase === "selected").map(row =>
    [row.coordinate, row.file, row.from, row.to, row.at]), [["file", 0, 0, 8, 3]],
  "only the later successful select proves selection, without backdating");
});

function rangeRecordSet({ phase, ...fields }) {
  const records = recordSet({ ...fields, outcome: "missing" });
  const { attempt: _, ...range } = records[2];
  records[2] = { ...range, phase };
  return records;
}

for (const [name, fields] of [
  ["proxy W9 piece write", { producer: "proxy", process: "W9", coordinate: piece, phase: "written" }],
  ["proxy W7 file residence", { producer: "proxy", process: "W7", coordinate: file, phase: "readable" }],
  ["proxy Stretch piece residence", { producer: "proxy", process: "Stretch", coordinate: piece, phase: "readable" }]
]) {
  test(`replay rejects a ${name} without range authority`, () => {
    const read = reconstructActualTrace(rangeRecordSet(fields));
    assert.equal(read.work.some(row => row.phase === fields.phase), false, `replay retained a ${name}`);
    assert.equal(read.complete, false, `replay accepted a ${name}`);
  });
}

test("replay retains proxy Stretch file residence as proxy input-copy evidence", () => {
  const read = reconstructActualTrace(rangeRecordSet({ producer: "proxy", process: "Stretch", coordinate: file, phase: "readable" }));
  assert.equal(read.complete, true, `valid proxy Stretch file residency: ${read.reasons.join(", ")}`);
  assert.deepEqual(read.work.map(row =>
    [row.producer, row.job, row.phase, row.coordinate, row.file, row.from, row.to]),
  [["proxy", "request", "readable", "file", 0, 0, 8]]);
});

test("a new W8 ask after its terminal sequence is not retained", () => {
  const rows = recordSet();
  const ask = rows[2];
  const terminal = rows.at(-2);
  const end = rows.at(-1);
  const late = { ...ask, sequence: end.sequence, at: terminal.at, attempt: "late", from: 8, to: 16 };
  const read = reconstructActualTrace([...rows.slice(0, -1), late,
    { ...end, sequence: end.sequence + 1, highWater: end.highWater + 1 }]);
  assert.deepEqual(read.work.filter(row => row.phase === "requested").map(row => [row.attempt, row.from, row.to]),
    [["attempt", 0, 8]], "a distinct request at the job's terminal clock time still cannot follow its terminal sequence");
  assert.equal(read.complete, false, "a new ask after the terminal sequence invalidates the stream");
});

function nativeRetirementFixture() {
  const worker = sourceWorkerTrace();
  const register = new DemandRegister();
  const ready = new Set();
  const items = [{ from: 0, to: 0, offset: 0, isStreamSelection: true }];
  const deselects = [];
  const torrent = Object.assign(new EventEmitter(), {
    pieceLength: 8, length: 26, files: [{ offset: 0, length: 26 }], ready: true, destroyed: false, wires: [],
    bitfield: { get: index => ready.has(index) },
    _selections: {
      _items: items,
      get length() { return items.length; },
      * [Symbol.iterator]() {
        for (let index = 0; index < items.length; index++) {
          const item = items[index];
          item.remove = () => items.splice(index--, 1);
          yield item;
          delete item.remove;
        }
      }
    },
    select(from, to, priority) { items.push({ from, to, offset: 0, priority, isStreamSelection: false }); },
    deselect(from, to) {
      const index = items.findIndex(item => !item.isStreamSelection && item.from === from && item.to === to);
      if (index >= 0) items.splice(index, 1);
      deselects.push([from, to, index >= 0]);
    },
    _updateInterest() {},
    _gcSelections() {
      // The native list advances an item's effective start in place, then
      // deletes it once the last selected piece is also held.
      for (const item of this._selections) {
        const old = item.offset;
        while (item.from + item.offset < item.to && this.bitfield.get(item.from + item.offset)) item.offset++;
        if (item.offset !== old) item.notify?.();
        if (item.from + item.offset !== item.to || !this.bitfield.get(item.to)) continue;
        item.remove();
        item.notify?.();
        this._updateInterest();
      }
      if (!this._selections.length) this.emit("idle");
    }
  });
  const store = { locationOf: index => ready.has(index) ? "memory" : "missing" };
  const selection = new SwarmSelection({ torrent, register, findStore: () => store });
  observeDownloadWork(torrent, { register, selection }, worker.start, source);
  const capture = () => ({ at: worker.clock.at, sequence: worker.rows.at(-1)?.sequence,
    native: items.filter(item => !item.isStreamSelection).map(({ from, offset, to }) => [from + offset, to]),
    demand: register.unionFor(0, Urgency.NEAR) });
  worker.clock.at = 1;
  register.state({ claimant: "viewer", fileIndex: 0, byteStart: 8, byteEnd: 25, urgency: Urgency.NEAR });
  assert.deepEqual(selection.reconcile(), { stated: 1, withdrawn: 0 });
  const before = capture();
  worker.clock.at = 3;
  ready.add(1);
  ready.add(2);
  torrent._gcSelections();
  const prefix = capture();
  worker.clock.at = 5;
  ready.add(3);
  torrent._gcSelections();
  const tail = capture();
  worker.clock.at = 7;
  assert.deepEqual(selection.reconcile(), { stated: 0, withdrawn: 1 });
  const after = capture();
  worker.close();
  return { rows: worker.rows, before, prefix, tail, after, deselects, items };
}

function workAtNativeCut(rows, cut) {
  return reconstructActualTrace(rows.filter(row => row.sequence <= cut.sequence));
}

function assertNativeRetirement(rows, prior, next, from, to) {
  const cut = workAtNativeCut(rows, next);
  const retired = cut.work.filter(row => row.phase === "deselected" && row.sequence > prior.sequence);
  if (retired.length) {
    assert.deepEqual(retired.map(row => [row.producer, row.coordinate, row.file, row.from, row.to, row.at]),
      [["worker", "file", 0, from, to, next.at]], "only the actually retired bytes leave selection at this cut");
    assert.equal(cut.jobs.find(job => job.job === retired[0].job)?.process, "W7");
    return;
  }
  const uncertainty = cut.work.filter(row => row.event === "work-service" && row.kind === "availability" &&
    row.provenance === "unavailable" && row.reason && row.sequence > prior.sequence &&
    row.sampleStart >= prior.at && row.sampleStart <= next.at && row.sampleEnd === next.at &&
    cut.jobs.some(job => job.job === row.job && job.process === "W7"));
  assert.ok(uncertainty.length > 0, "native retirement needs an exact deselection or bounded W7 uncertainty at this cut");
}

test("native selection garbage collection retires the advanced prefix at its observation cut", () => {
  const { rows, before, prefix } = nativeRetirementFixture();
  assert.deepEqual(before.native, [[1, 3]]);
  assert.deepEqual(prefix.native, [[3, 3]]);
  const initial = workAtNativeCut(rows, before);
  assert.deepEqual(initial.work.filter(row => row.phase === "selected").map(row =>
    [row.coordinate, row.file, row.from, row.to]), [["file", 0, 8, 26]], "only the non-stream selection is observed");
  assert.equal(initial.work.some(row => row.phase === "deselected"), false, "retirement is not backdated");
  assertNativeRetirement(rows, before, prefix, 8, 24);
});

test("native selection garbage collection retires the last partial piece without a later duplicate", () => {
  const { rows, before, prefix, tail, after, deselects, items } = nativeRetirementFixture();
  assert.deepEqual(prefix.native, [[3, 3]]);
  assert.deepEqual(tail.native, []);
  assert.deepEqual(after.native, []);
  assert.deepEqual(deselects, [[1, 3, false]], "the later withdraw command found no active range");
  assert.deepEqual(items.map(item => [item.from, item.to, item.isStreamSelection]), [[0, 0, true]]);
  assertNativeRetirement(rows, prefix, tail, 24, 26);
  const live = workAtNativeCut(rows, tail).work;
  const completed = reconstructActualTrace(rows).work;
  const deselected = records => records.filter(row => row.phase === "deselected");
  assert.deepEqual(deselected(completed), deselected(live), "a no-op deselect does not stand in for native retirement");
  assert.deepEqual([before.demand, prefix.demand, tail.demand, after.demand],
    Array.from({ length: 4 }, () => [{ byteStart: 8, byteEnd: 25 }]));
  assert.deepEqual(completed.filter(row => ["demand-add", "demand-remove", "readable", "withdrawn", "retained"].includes(row.phase))
    .map(row => [row.phase, row.file, row.from, row.to]), [["demand-add", 0, 8, 26]],
  "selected coverage is neither demand nor storage residency");
});

for (const [description, ranges] of [
  ["dates only on another file", []],
  ["an unknown file arrival date", [{ from: 0, to: 8, availableAt: null }]]
]) {
  test(`FILE_STATS does not project ${description} onto a missing file`, () => {
    const worker = sourceWorkerTrace();
    const forecast = { plannedBytes: 16, arrivals: new Map([[0, 1_798_684_800_010]]) };
    const residence = [{ start: 0, end: 8, location: "missing" }];
    const observe = (revision, forecastRequested, forecastRanges) => {
      worker.clock.at = revision;
      const job = worker.start("W10", "file-stats");
      worker.clock.at += 5;
      observeStats(job, revision, 2, { fileLength: 8 }, forecast, null,
        { forecastRequested, forecastStart: revision + 1, forecastEnd: revision + 4,
          forecastAgeMs: 2.5, forecastRanges, residence });
      return job.job;
    };
    const missing = observe(11, true, ranges);
    const availableAt = 1_798_684_800_020.375;
    const valid = observe(21, true, [{ from: 0, to: 8, availableAt }]);
    const unrequested = observe(31, false, []);
    worker.close();
    const read = reconstructActualTrace(worker.rows);
    assert.equal(read.complete, true, read.reasons.join(", "));
    assert.deepEqual(read.work.filter(row => row.phase === "arrival-projected").map(row =>
      [row.job, row.file, row.from, row.to, row.availableAt]), [[valid, 2, 0, 8, availableAt]]);
    assert.deepEqual(read.work.filter(row => row.job === missing &&
      (row.relation === "file" || row.relation === "resource")).map(row => [row.relation, row.value]),
    [["file", 2], ["resource", "capture-11"]]);
    const service = job => read.work.filter(row => row.job === job && row.kind === "availability");
    assert.deepEqual(service(valid).map(row => [row.provenance, row.sampleStart, row.sampleEnd, row.ageMs]),
      [["projected", 22, 25, 2.5]]);
    assert.deepEqual(service(unrequested).map(row => [row.provenance, row.sampleStart, row.sampleEnd]),
      [["inapplicable", 32, 35]]);
    assert.deepEqual(service(missing).map(row => [row.provenance, row.sampleStart, row.sampleEnd, row.ageMs]),
      [["unavailable", 12, 15, undefined]], "an aggregate forecast is not a usable per-file plan");
    assert.ok(service(missing)[0].reason, "the unavailable per-file forecast keeps its reason");
  });
}

for (const phase of ["selected", "deselected"]) {
  for (const [authority, fields] of [
    ["proxy producer", { producer: "proxy", process: "W7", coordinate: file }],
    ["worker W8 job", { producer: "worker", process: "W8", coordinate: file }],
    ["piece coordinate", { producer: "worker", process: "W7", coordinate: piece }]
  ]) {
    test(`replay rejects a ${phase} range with ${authority}`, () => {
      const valid = reconstructActualTrace(rangeRecordSet({ phase, process: "W7", coordinate: file }));
      assert.equal(valid.complete, true, valid.reasons.join(", "));
      assert.deepEqual(valid.work.map(row => [row.producer, row.phase, row.coordinate, row.file, row.from, row.to]),
        [["worker", phase, "file", 0, 0, 8]]);
      const invalid = reconstructActualTrace(rangeRecordSet({ phase, ...fields }));
      assert.equal(invalid.work.some(row => row.phase === phase), false, "invalid physical ownership cannot return selected coverage");
      assert.equal(invalid.complete, false, "the ignored physical assertion must leave a replay reason");
    });
  }
}

function selectionConflictRecords(conflict = {}) {
  const envelope = { version: 2, producer: "worker", incarnation: "worker-owner" };
  const job = (id, phase, extra = {}) => ({ event: "job", job: id, process: "W7", resource: "swarm", phase,
    ...(phase === "end" ? { outcome: "success" } : {}), ...extra });
  const range = (id, from, to) => ({ event: "work-range", job: id, source, phase: "selected", ...file, from, to });
  const quantity = (id, done, at) => ({ event: "quantity", job: id, provenance: "measured", unit: "bytes",
    total: 8, done, remaining: 8 - done, activeMs: 0, sampleStart: at, sampleEnd: at });
  return [
    { event: "stream", phase: "begin" },
    job("contested", "start"),
    { event: "work-link", job: "contested", relation: "source", value: source },
    range("contested", 0, 8),
    quantity("contested", 4, 4),
    job("independent", "start"),
    range("independent", 16, 24),
    quantity("independent", 8, 7),
    job("independent", "end"),
    job("contested", "end", conflict),
    { event: "stream", phase: "end", highWater: 11 }
  ].map((row, index) => ({ ...envelope, ...row, sequence: index + 1, at: index }));
}

for (const [authority, conflict] of [
  ["process", { process: "W9" }],
  ["resource", { resource: "file-stats" }]
]) {
  for (const order of ["forward", "reverse"]) test(`replay quarantines work and quantities with conflicting lifecycle ${authority} in ${order} delivery order`, () => {
    const validRows = selectionConflictRecords();
    const valid = reconstructActualTrace([...validRows.toReversed(), structuredClone(validRows[3]), structuredClone(validRows[4])]);
    assert.equal(valid.complete, true, valid.reasons.join(", "));
    assert.deepEqual(valid.work.map(row => [row.job, row.event]),
      [["contested", "work-link"], ["contested", "work-range"], ["independent", "work-range"]]);
    assert.deepEqual(valid.quantities.map(row => [row.job, row.done]), [["contested", 4], ["independent", 8]]);

    const rows = selectionConflictRecords();
    const conflictingDuplicate = { ...rows[9], ...conflict };
    const live = reconstructActualTrace(rows.slice(0, 9));
    assert.deepEqual(live.work, valid.work, "the live cut before a conflict retains observed work");
    assert.deepEqual(live.quantities, valid.quantities, "the live cut cannot see later lifecycle records");
    {
      const delivery = order === "forward" ? [...rows, conflictingDuplicate] : [conflictingDuplicate, ...rows.toReversed()];
      const read = reconstructActualTrace(delivery);
      assert.equal(read.complete, false, order);
      assert.deepEqual({
        work: read.work.map(row => [row.job, row.event, row.from, row.to]),
        quantities: read.quantities.map(row => [row.job, row.done])
      }, { work: [["independent", "work-range", 16, 24]], quantities: [["independent", 8]] }, order);
      assert.ok(read.reasons.includes("conflicting-job"), "the conflict must remain explicit");
    }
  });
}

test("W9 failed callback retains a single failed write but never its private disk error", () => {
  const worker = sourceWorkerTrace();
  const legacy = [];
  const callbacks = [];
  const locator = "fake-private-locator-w9";
  const callbackError = Object.assign(new Error(`write failed at /fictional/${locator}`),
    { code: `fake-private-code-${locator}-${"x".repeat(1024)}`, path: `/fictional/${locator}` });
  const store = { put(_piece, _bytes, callback) { this.complete = callback; }, locationOf: () => "missing" };
  const trace = (process, phase, fields) => {
    legacy.push({ process, phase, ...fields });
    return phase === "begin" ? worker.start(process, "piece-store") : undefined;
  };
  assert.equal(tracePieceStorePut(store, trace, worker.now), true);
  worker.clock.at = 1;
  store.put(4, Buffer.alloc(8), error => callbacks.push(error));
  assert.deepEqual(callbacks, []);
  worker.clock.at = 3;
  store.complete(callbackError);
  store.complete(null);
  worker.close();

  assert.equal(callbacks.length, 1);
  assert.equal(callbacks[0], callbackError, "the original error object still reaches the caller");
  assert.deepEqual(legacy.map(row => [row.process, row.phase, row.piece, row.bytes, row.durationMs, row.outcome]),
    [["W9", "begin", 4, 8, undefined, undefined], ["W9", "end", 4, 8, 2, "error"]]);
  const read = reconstructActualTrace(worker.rows);
  assert.equal(read.complete, true, read.reasons.join(", "));
  assert.deepEqual(read.work.filter(row => row.event === "work-range").map(row => [row.phase, row.piece, row.from, row.to]),
    [["write-failed", 4, 0, 8]], "a failed callback cannot add written bytes or residency");
  assert.equal(read.work.some(row => row.kind === "availability" && row.provenance !== "unavailable"), false);
  assert.equal(JSON.stringify(worker.rows).includes(locator), false, "typed W9 output must omit the synthetic disk locator");
  assert.equal(JSON.stringify(legacy).includes(locator), false, "raw legacy W9 output must omit the synthetic disk locator");
});

test("partial publication attributes only resolved active raw ranges, then the next exact snapshot adds future bytes", () => {
  const projection = new PlaybackProjection();
  const output = { outputKey: "picture", grid: [0, 1, 2], readyRevision: 0, ready: () => new Map() };
  const zones = [{ from: 0, to: 1, priority: 50, urgent: true, deadlineAt: 1000 },
    { from: 1, to: 2, priority: 10, deadlineAt: 5000 }];
  projection.update({ zones, outputs: [output] });
  projection.setRanges("picture", 0, [[0, 11]], [[0, 5], [10, 11]]);
  assert.deepEqual(projection.unresolved().map(row => row.index), [1]);
  const partial = projection.windows();
  const before = structuredClone(partial);
  assert.deepEqual(partial.map(row => [row.byteStart, row.byteEnd]), [[0, 11]]);
  const purpose = { job: "picture-purpose", owner: "page-proxy", outputKey: "picture",
    map: { on: () => ({ priority: 50 }) } };

  const worker = sourceWorkerTrace();
  const register = new DemandRegister();
  const torrent = { pieceLength: 8, files: [{ offset: 0, length: 32 }], _selections: { _items: [] } };
  observeDownloadWork(torrent, { register, selection: {} }, worker.start, source);
  function publish(windows) {
    const evidence = projection.demandRangesOf([purpose], windows, 32);
    const map = worker.start("W7", "priority-map");
    if (evidence.reason) map.gap(evidence.reason);
    applyObservedMap(register, map, () => {}, { fileIndex: 0, purposes: evidence.demands });
    map.end();
    return evidence;
  }
  const first = publish(partial);
  assert.deepEqual(first, { demands: [{ job: purpose.job, owner: purpose.owner, ranges: [{ from: 0, to: 6 }, { from: 10, to: 12 }] }], reason: undefined });
  assert.equal(projection.windows(), partial);
  assert.deepEqual(partial, before, "observation cannot alter the physical priority, deadline or standing windows");
  assert.deepEqual(projection.unresolved().map(row => row.index), [1], "the observational port cannot resolve future segments");
  const earlyRows = worker.rows.slice();
  assert.ok(!earlyRows.some(row => row.event === "loss"));
  function claims(rows) {
    return rows.filter(row => row.phase === "demand-add").map(row => {
      const exact = rows.find(link => link.job === row.job && link.relation === "envelope" && link.relatedJobOwner === purpose.owner);
      return [exact?.relatedJob, exact?.relatedJobOwner, row.from, row.to];
    });
  }
  assert.deepEqual(claims(earlyRows), [[purpose.job, purpose.owner, 0, 6], [purpose.job, purpose.owner, 10, 12]]);
  const gap = worker.start("W8", resource);
  linkDownloadDemands(torrent, gap, 0, 6, 8);
  linkDownloadDemands(torrent, gap, 1, 0, 2);
  assert.ok(!worker.rows.some(row => row.job === gap.job && row.relation === "envelope"), "scheduler-only joined gap does not own wire work");
  gap.end("cancelled");

  projection.setRanges("picture", 1, [[20, 23]], [[20, 23]]);
  assert.equal(projection.demandRangesOf([purpose], partial, 32), undefined, "dirty old snapshot cannot be made current by observation");
  const full = projection.windows();
  assert.notEqual(full, partial);
  assert.equal(projection.demandRangesOf([purpose], partial, 32), undefined);
  const expanded = publish(full);
  assert.deepEqual(expanded, { demands: [{ job: purpose.job, owner: purpose.owner,
    ranges: [{ from: 0, to: 6 }, { from: 10, to: 12 }, { from: 20, to: 24 }] }], reason: undefined });
  assert.deepEqual(projection.unresolved(), []);
  assert.equal(projection.windows(), full);
  worker.close();
  assert.deepEqual(claims(worker.rows), [...claims(earlyRows), [purpose.job, purpose.owner, 20, 24]]);
  assert.ok(!worker.rows.some(row => row.event === "loss"));
});
