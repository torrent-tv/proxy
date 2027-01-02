import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { evidenceIndex, admittedEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { canonicalRecords, captureBounds } from "../../scripts/first-frame-trace/intake.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { MAX_CLOCK_COMPARISONS } from "../../scripts/first-frame-trace/physical-graph.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const CHECK = { timeout: 10000 };
const proxy = "native-window-proxy", worker = "native-window-worker", page = "native-window-page";
const epoch = "1798811230.25", workerEpoch = "1798811243.5";
const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const nonce = n => `50325dd2-fc14-4a63-84e8-${n.toString(16).padStart(12, "0")}`;
const mode = { nativeCheckpoints: true, clockWitnesses: true, subtitleProvenance: true };
const ref = r => ({ owner: r.incarnation, sequence: r.sequence, epoch: r.epoch });
const row = (sequence, data = {}, producer = "proxy", incarnation = proxy) => ({
  version: 2, producer, incarnation, sequence, at: 10000 + sequence * 10, event: "job",
  job: `job-${sequence}`, process: producer === "worker" ? "W8" : "Open", resource: "native-resource", phase: "start", ...data
});
const stream = (sequence, phase, data = {}) => ({ version: 2, producer: "proxy", incarnation: proxy, sequence, at: 10000 + sequence * 10,
  event: "stream", phase, ...(phase === "end" ? { highWater: sequence } : {}), ...data });
const loss = (sequence, owner, event = "loss") => ({ version: 2, producer: "proxy", incarnation: proxy, sequence, at: 10000 + sequence * 10,
  event, reason: event === "loss" ? "capture-gap" : "clock-discontinuity", ...(event === "loss" ? { count: 1 } : {}),
  ...(owner === undefined ? {} : { owner }) });
function mark(sequence, phase, n, data = {}, producer = "proxy", incarnation = proxy) {
  const request = { capture, checkpoint: nonce(n), page, phase, ...(phase === "sample" ? { scope: { action: "viewer-action", revision: 1,
    consumer: "viewer-native", generation: 1, seekId: "seek-native", request: "request-1" } } : {}) };
  return { version: 2, producer, incarnation, sequence, at: 10000 + sequence * 10, event: "capture-checkpoint", ...request,
    epoch: producer === "worker" ? workerEpoch : epoch, highWater: sequence,
    ...(producer === "proxy" ? { worker: { owner: worker, sequence, epoch: workerEpoch } } : {}), ...data };
}
const entriesOf = (records, role = "proxy") => records.map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } }));
const checked = rows => {
  for (const r of rows) assert.equal(validateActualTrace(r), null, JSON.stringify(r));
  return rows;
};
const noiseAfter = (start, count = 1000) => Array.from({ length: count }, (_x, i) => row(start + i));
function aperture(entries, from, through, patch = {}) {
  const startMarker = entries.find(e => e.record.sequence === from && e.record.event === "capture-checkpoint");
  return new Map([[proxy, { checkpoint: true, fromSequence: from, throughSequence: through, capture, page,
    producer: "proxy", partner: worker, epoch, startMarker, ...patch }]]);
}
const lookup = (index, record, starts) => index.audit.prefix(record, starts);
const expected = (entries, records) => records.map(r => entries.find(e => e.record === r));

test("arbitrary witnessed checkpoint prefix preserves exact original locations, query order and start descriptor isolation", CHECK, () => {
  const start = mark(31, "start", 1), a = row(32), b = row(33), end = mark(34, "end", 2);
  const laterStart = mark(40, "start", 3, { capture: "7d55e226-f34b-4dd7-b2a7-f6287ffeebff" });
  const later = row(41);
  const duplicate = { ...a };
  const rows = checked([b, duplicate, row(5), start, a, end, laterStart, later, ...noiseAfter(42)]);
  const entries = entriesOf(rows), index = evidenceIndex(entries, { audit: true, ...mode });
  const starts = aperture(entries, 31, 34);
  assert.deepEqual(lookup(index, b, starts), expected(entries, [start, duplicate, b]));
  assert.deepEqual(lookup(index, a, starts), expected(entries, [start, duplicate]));
  assert.deepEqual(lookup(index, end, starts), expected(entries, [start, duplicate, b, end]));
  assert.deepEqual(lookup(index, later, starts), [], "past exact through bound");
  assert.deepEqual(lookup(index, b, aperture(entries, 31, 32)), [], "lookups may not borrow prior through bound");
  assert.deepEqual(lookup(index, b, aperture(entries, 31, 34, { epoch: "1798811230.26" })), []);
  assert.deepEqual(lookup(index, b, aperture(entries, 31, 34, { capture: laterStart.capture })), []);
  assert.deepEqual(lookup(index, b, aperture(entries, 31, 34, { page: "other-page" })), []);
  assert.deepEqual(lookup(index, b, aperture(entries, 31, 34, { producer: "worker" })), []);
  const independent = aperture(entries, 40, 41, { capture: laterStart.capture });
  assert.deepEqual(lookup(index, later, independent), expected(entries, [laterStart, later]));
  assert.deepEqual(lookup(index, b, starts), expected(entries, [start, duplicate, b]), "a second aperture cannot retract first proof");
  assert.ok(index.audit.used < 150, "unrelated 1000-owner rows never scanned by these tiny windows");
});

test("visible later conflict retracts only subsequent prefixes; same-time disputes, gaps and regressions are not rescued", CHECK, () => {
  const start = mark(31, "start", 1), a = row(32), b = row(33), c = row(34);
  const future = { ...a, at: c.at, job: "later-conflict" };
  const rows = checked([future, c, start, a, b, ...noiseAfter(35)]);
  const entries = entriesOf(rows), index = evidenceIndex(entries, { audit: true, ...mode }), starts = aperture(entries, 31, 36);
  assert.deepEqual(lookup(index, c, starts), [], "visible dispute invalidates whole range");
  assert.deepEqual(lookup(index, b, starts), expected(entries, [start, a, b]), "earlier publication remains usable");
  assert.deepEqual(lookup(index, a, starts), expected(entries, [start, a]));
  const costs = [];
  for (const [kind, other] of [
    ["same-time-dispute", { ...a, job: "different" }],
    ["publication-regression", { ...a, at: start.at - 1 }],
    ["gap", null],
  ]) {
    const scene = entriesOf(checked([start, ...(kind === "same-time-dispute" ? [a, other] : other ? [other] : []), b, ...noiseAfter(34)]));
    const i = evidenceIndex(scene, { audit: true, ...mode }), s = aperture(scene, 31, 34);
    assert.deepEqual(lookup(i, b, s), [], kind);
    assert.deepEqual(lookup(i, start, s), expected(scene, [start]), "later failing slot cannot rewrite earlier prefix");
    costs.push(i.audit.used);
  }
  assert.ok([index.audit.used, ...costs].every(cost => cost < 100));
});

test("checkpoint rejects unnamed/self/paired interruption, duplicate nonce, mismatched capture/epoch/page/producer and interior terminal; alias loss stays exact", CHECK, () => {
  const costs = [];
  for (const bad of [loss(32), loss(32, proxy), loss(32, worker), loss(32, worker, "discontinuity"),
    mark(32, "sample", 1), mark(32, "sample", 2, { epoch: "1798811230.26" }),
    mark(32, "sample", 2, { page: "other-page" }), mark(32, "sample", 2, { capture: "7d55e226-f34b-4dd7-b2a7-f6287ffeebff" }),
    mark(32, "sample", 2, {}, "worker", proxy), mark(32, "start", 2), stream(32, "end")]) {
    const start = mark(31, "start", 1), tail = row(33);
    const entries = entriesOf(checked([start, bad, tail, ...noiseAfter(34)]));
    const index = evidenceIndex(entries, { audit: true, ...mode }), starts = aperture(entries, 31, 40);
    assert.deepEqual(lookup(index, tail, starts), [], JSON.stringify(bad));
    assert.deepEqual(lookup(index, start, starts), expected(entries, [start]));
    costs.push(index.audit.used);
  }
  const start = mark(31, "start", 1), alias = loss(32, "source-alias-a"), end = mark(33, "end", 2), suffix = row(34);
  const entries = entriesOf(checked([start, alias, end, suffix, ...noiseAfter(35)]));
  const index = evidenceIndex(entries, { audit: true, ...mode }), starts = aperture(entries, 31, 40);
  assert.deepEqual(lookup(index, suffix, starts), [], "no interior end");
  assert.deepEqual(lookup(index, end, starts), expected(entries, [start, alias, end]), "end itself remains valid, named source loss not erased");
  assert.ok([index.audit.used, ...costs].every(cost => cost < 100));
});

test("a real visible historical stream begin overrides ordinary window, but not a native checkpoint aperture", CHECK, () => {
  const beginning = stream(1, "begin"), prior = row(2), a = row(3), b = row(4);
  const entries = entriesOf(checked([b, beginning, a, prior, ...noiseAfter(5)]));
  const index = evidenceIndex(entries, { audit: true, ...mode });
  assert.deepEqual(lookup(index, b, new Map([[proxy, { fromSequence: 3 }]])), expected(entries, [beginning, prior, a, b]));
  const lateBegin = { ...beginning, at: b.at + 1 };
  const hidden = entriesOf(checked([b, lateBegin, a, prior, ...noiseAfter(5)]));
  const i = evidenceIndex(hidden, { audit: true, ...mode });
  assert.deepEqual(lookup(i, b, new Map([[proxy, { fromSequence: 3 }]])), expected(hidden, [a, b]), "a later publication cannot establish start");
  const start = mark(31, "start", 1), tail = row(32);
  const native = entriesOf(checked([beginning, prior, start, tail, ...noiseAfter(33)]));
  const n = evidenceIndex(native, { audit: true, ...mode });
  assert.deepEqual(lookup(n, tail, aperture(native, 31, 32)), expected(native, [start, tail]), "checkpoint never admits pre-aperture rows");
  assert.ok(index.audit.used < 100 && i.audit.used < 100 && n.audit.used < 100);
});

function clockTape(lengths = [4604, 4775, 5128, 5745, 6129, 6447]) {
  const v = viewer(page, { kind: "seek", setup: { route: "hls", seek: "buffered" } });
  const pFrom = 13082, wFrom = 14126;
  const pRows = Array.from({ length: 13206 }, (_, i) => row(pFrom + i));
  const wRows = Array.from({ length: 14685 }, (_, i) => row(wFrom + i, {}, "worker", worker));
  const pair = (phase, n, browserAt, pAt, wAt) => {
    const wr = mark(wFrom + wAt, phase, n, {}, "worker", worker);
    const pr = mark(pFrom + pAt, phase, n, { worker: ref(wr) });
    pRows[pAt] = pr; wRows[wAt] = wr;
    const br = v.write(browserAt, "capture-checkpoint", { capture, checkpoint: nonce(n), page, phase, worker: ref(wr), proxy: ref(pr) });
    return { wr, pr, br };
  };
  const start = pair("start", 1, 110, 0, 0);
  v.write(120, "delivery-cut", { scope: v.scope, cut: "scope-established", kind: "buffer-observed", op: "control", originAt: v.origin });
  const { action, revision, consumer, seekId } = v.scope;
  const boundaries = [];
  for (const [i, length] of lengths.entries()) {
    const request = `request-${i}`, sentAt = 130 + i * 100, receiptAt = sentAt + 50;
    const tuple = { page, action, revision, consumer, seekId, request, owner: proxy, epoch };
    const prepareSequence = pFrom + length - 1, acceptSequence = prepareSequence - 1;
    const receivedAt = row(acceptSequence).at, preparedAt = row(prepareSequence).at;
    const remote = (sequence, phase, boundaryAt) => ({ version: 2, producer: "proxy", incarnation: proxy, sequence,
      at: boundaryAt, event: "clock-witness", ...tuple, phase, boundaryAt });
    pRows[length - 2] = remote(acceptSequence, "accept", receivedAt);
    pRows[length - 1] = remote(prepareSequence, "prepare", preparedAt);
    boundaries.push(pRows[length - 1]);
    v.write(sentAt, "identity", { page, action, revision, consumer, seekId, request });
    v.write(receiptAt, "clock-witness", { ...tuple, phase: "send", boundaryAt: sentAt });
    v.write(receiptAt, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: receiptAt });
    v.write(receiptAt, "clock", { ...tuple, sentAt, receiptAt, receivedAt, preparedAt, captureStart: receivedAt,
      captureEnd: preparedAt, ageMinMs: 0, ageMaxMs: 50 });
  }
  const terminal = v.end(Math.max(800, 180 + lengths.length * 100));
  const end = pair("end", 2, terminal.at + 10, pRows.length - 1, wRows.length - 1);
  v.close();
  checked([...v.rows, ...pRows, ...wRows]);
  const entries = [...entriesOf(v.rows, "browser"), ...entriesOf([...pRows, ...wRows])];
  const locate = r => entries.find(e => e.record === r).source;
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "checkpoint-window", owners: [
      { incarnation: proxy, producer: "proxy", capture, page, fromSequence: pFrom, throughSequence: end.pr.sequence,
        start: locate(start.br), end: locate(end.br) },
      { incarnation: worker, producer: "worker", capture, page, fromSequence: wFrom, throughSequence: end.wr.sequence,
        start: locate(start.br), end: locate(end.br) },
    ] } };
  const marker = cutMarkers(actionLifecycle(entries.filter(e => e.source.role === "browser"), v.selected, { prospective: true }))
    .find(m => m.sequence === terminal.sequence);
  return { v, entries, captures, marker, boundaries, lengths, pRows, wRows, start, end };
}

test("actual R5 six repeated witnessed clock prefixes use one owner-local touched range; standard admitted entries identical", CHECK, () => {
  const t = clockTape();
  assert.equal(t.lengths.reduce((a, b) => a + b, 0), 32828);
  assert.equal(t.pRows.length, 13206);
  assert.equal(t.wRows.length, 14685);
  assert.ok(t.marker);
  const standard = admittedEvidence(evidenceIndex(t.entries, mode), t.v.selected, t.marker, t.captures);
  const remote = standard.entries.filter(e => e.record.incarnation === proxy);
  assert.deepEqual(remote, expected(t.entries, t.pRows.slice(0, 6447)), "independent exact native scope and largest clock prefix");
  assert.equal(standard.entries.some(e => e.record.incarnation === worker), false, "no current worker receipt");
  const index = evidenceIndex(t.entries, { audit: true, ...mode });
  assert.deepEqual(admittedEvidence(index, t.v.selected, t.marker, t.captures, { audit: true }), standard);
  const used = index.audit.used;
  // 6,447 slots, candidate and structural visits, materialized 32,828 rows
  // plus modest keyed witness work. Whole-owner 79,236 is not actual work.
  assert.ok(used < 65000, `owner prefix work ${used} must be proportional to touched slots and returned rows`);
  const starts = aperture(t.entries, t.start.pr.sequence, t.end.pr.sequence, { startReceipt: t.entries.find(e => e.record === t.start.br) });
  const before = index.audit.used;
  const boundary = t.boundaries.at(-1);
  assert.deepEqual(lookup(index, boundary, starts), remote);
  assert.deepEqual(lookup(index, boundary, starts), remote);
  assert.ok(index.audit.used - before < 100, "same witnessed descriptor and exact boundary reused without materializing prefix again");
  assert.equal(MAX_CLOCK_COMPARISONS, 100000);
});

test("genuinely excessive distinct materialized prefixes still hit unchanged evidence comparison guard", () => {
  const start = mark(31, "start", 1);
  const records = checked([start, ...noiseAfter(32, 5000)]);
  const index = evidenceIndex(entriesOf(records), { audit: true, ...mode });
  const starts = aperture(entriesOf(records), 31, 5031);
  assert.throws(() => {
    for (let seq = 5000; seq < 5031; seq++) lookup(index, records[seq - 31], starts);
  }, error => {
    const finding = error.diagnostics?.[0];
    return finding?.code === "limit-exceeded" && finding.field === "evidence-comparison-expansion" &&
      finding.limit === 100000 && finding.attempted > finding.limit;
  }, "true output materialization must not bypass budget");
});

test("observational paired sample retains source alias loss without granting readiness watermark; absent witness remains unknown", CHECK, () => {
  const v = viewer(page, { kind: "seek", setup: { route: "hls", seek: "buffered" } });
  const scope = { ...v.scope, request: "request-1" };
  const { page: _page, ...requestScope } = scope;
  const p = [], w = [];
  const pair = (phase, n, browserAt, pSeq, wSeq) => {
    const body = { capture, checkpoint: nonce(n), page, phase, ...(phase === "sample" ? { scope: requestScope } : {}) };
    const wr = mark(wSeq, phase, n, body, "worker", worker);
    const pr = mark(pSeq, phase, n, { ...body, worker: ref(wr) });
    p.push(pr); w.push(wr);
    const br = v.write(browserAt, "capture-checkpoint", { ...body, worker: ref(wr), proxy: ref(pr) });
    return { wr, pr, br };
  };
  const start = pair("start", 1, 110, 31, 17);
  v.write(120, "delivery-cut", { scope: v.scope, cut: "scope-established", kind: "buffer-observed", op: "control", originAt: v.origin });
  v.write(130, "identity", { page, action: v.scope.action, revision: v.scope.revision, consumer: v.scope.consumer, seekId: v.scope.seekId, request: scope.request });
  const before = v.write(140, "identity", { page, action: v.scope.action, revision: v.scope.revision, frameScope: "before" });
  const readiness = { version: 2, producer: "proxy", incarnation: proxy, sequence: 32, at: row(32).at,
    event: "readiness-observation", page, action: v.scope.action, revision: v.scope.revision,
    consumer: v.scope.consumer, seekId: v.scope.seekId, request: scope.request,
    phase: "computed", result: "unreceived-result", serviceStart: row(32).at - 1, serviceEnd: row(32).at, ready: true };
  const alias = { ...loss(18, "source-alias-a"), producer: "worker", incarnation: worker };
  p.push(readiness); w.push(alias);
  const sample = pair("sample", 2, 200, 33, 19);
  const after = v.write(210, "identity", { page, action: v.scope.action, revision: v.scope.revision, frameScope: "after" });
  v.end(220);
  p.push(...noiseAfter(34, 1000));
  for (let seq = 20; seq < 1020; seq++) w.push(row(seq, {}, "worker", worker));
  const end = pair("end", 3, 230, 1034, 1020);
  v.close();
  checked([...v.rows, ...p, ...w]);
  const entries = [...entriesOf(v.rows, "browser"), ...entriesOf([...p, ...w])];
  const locate = r => entries.find(e => e.record === r).source;
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "checkpoint-window", owners: [
      { incarnation: proxy, producer: "proxy", capture, page, fromSequence: start.pr.sequence, throughSequence: end.pr.sequence,
        start: locate(start.br), end: locate(end.br) },
      { incarnation: worker, producer: "worker", capture, page, fromSequence: start.wr.sequence, throughSequence: end.wr.sequence,
        start: locate(start.br), end: locate(end.br) },
    ] } };
  const captureDiagnostics = [];
  const bounded = captureBounds({ captures }, canonicalRecords(entries, captureDiagnostics), captureDiagnostics, { nativeCheckpoints: true, candidates: entries });
  assert.equal(bounded.has(worker), false, "named source loss still prevents retrospective completeness");
  assert.ok(captureDiagnostics.some(f => f.code === "truncated-stream" && f.source?.owner === worker && f.source?.sequence === alias.sequence));
  const markers = cutMarkers(actionLifecycle(entries.filter(e => e.source.role === "browser"), v.selected, { prospective: true }));
  const index = evidenceIndex(entries, { audit: true, ...mode }), oracle = evidenceIndex(entries, mode);
  for (const [at, observed] of [[before, false], [after, true]]) {
    const marker = markers.find(m => m.sequence === at.sequence);
    const expectedResult = admittedEvidence(oracle, v.selected, marker, captures);
    const actual = admittedEvidence(index, v.selected, marker, captures, { audit: true });
    assert.deepEqual(actual, expectedResult);
    assert.equal(actual.entries.some(e => e.record === alias), observed);
    assert.equal(actual.entries.some(e => e.record === sample.wr), observed);
    assert.equal(actual.entries.some(e => e.record === readiness), false, "sample is observation, not exact request response watermark");
  }
  const unseenStart = structuredClone(captures);
  unseenStart.proxy.owners[0].start.line += 1;
  const marker = markers.find(m => m.sequence === after.sequence);
  assert.deepEqual(admittedEvidence(index, v.selected, marker, unseenStart, { audit: true }),
    admittedEvidence(oracle, v.selected, marker, unseenStart), "cached valid prefix cannot confer authority on mismatched start locator");
  assert.ok(index.audit.used < 400, "only small actual prefix and keyed facts charged");
});

const R6_PREFIX = { timeout: 10000 };
test("R6 ten overlapping native clock endpoints admit only their exact winning prefix within unchanged budget", R6_PREFIX, () => {
  const lengths = Array.from({ length: 10 }, (_, n) => 6300 + n * 200);
  const t = clockTape(lengths), largest = lengths.at(-1);
  const standard = admittedEvidence(evidenceIndex(t.entries, mode), t.v.selected, t.marker, t.captures);
  const wanted = expected(t.entries, t.pRows.slice(0, largest));
  assert.deepEqual(standard.entries.filter(e => e.record.incarnation === proxy), wanted);
  const index = evidenceIndex(t.entries, { audit: true, ...mode });
  assert.deepEqual(admittedEvidence(index, t.v.selected, t.marker, t.captures, { audit: true }), standard);
  // 3 charged unique-slot verification visits plus one winning materialization
  // and bounded witness/endpoint lookups, not ten overlapping array copies.
  assert.ok(index.audit.used < largest * 5 + 5000, `comparison work ${index.audit.used} for ${largest} verified slots`);
  const starts = aperture(t.entries, t.start.pr.sequence, t.end.pr.sequence, { startReceipt: t.entries.find(e => e.record === t.start.br) });
  const previous = index.audit.used;
  assert.deepEqual(lookup(index, t.boundaries.at(-1), starts), wanted);
  assert.ok(index.audit.used - previous < 100, "existing explicit array API preserves exact winning materialization");
  const visibleConflict = { ...t.pRows[1], at: t.boundaries.at(-1).at, job: "later-visible-dispute" };
  checked([visibleConflict]);
  const disputed = [...t.entries, { record: visibleConflict, source: { role: "proxy", line: t.pRows.length + t.wRows.length + 1,
    owner: proxy, sequence: visibleConflict.sequence } }];
  const conflicting = evidenceIndex(disputed, { audit: true, ...mode });
  assert.deepEqual(lookup(conflicting, t.boundaries[0], starts), wanted.slice(0, lengths[0]), "earlier native prefix remains exact");
  assert.deepEqual(lookup(conflicting, t.boundaries.at(-1), starts), [], "later visible conflict retracts whole affected aperture");
  assert.equal(MAX_CLOCK_COMPARISONS, 100000);
});
