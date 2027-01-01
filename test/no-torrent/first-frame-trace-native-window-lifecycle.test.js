import assert from "node:assert/strict";
import { test } from "node:test";
import { readCaptureCheckpointReceipt, readCaptureCheckpointRef, matchesCaptureCheckpointReceipt, validateActualTrace } from "../../contract/actual-trace.js";
import * as intake from "../../scripts/first-frame-trace/intake.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer, crossClock } from "./fixtures/first-frame-trace/causal/tapes.js";

const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const nonces = ["50325dd2-fc14-4a63-84e8-66f391b42774", "60325dd2-fc14-4a63-84e8-66f391b42774",
  "70325dd2-fc14-4a63-84e8-66f391b42774", "80325dd2-fc14-4a63-84e8-66f391b42774"];
const proxyOwner = "checkpoint-proxy", workerOwner = "checkpoint-worker";
const versions = { proxy: "2.123.9", contract: "0.20.0", server: "0.79.9", addon: null };
const mode = { nativeCheckpoints: true, clockWitnesses: true, subtitleProvenance: true };
const ref = row => ({ owner: row.incarnation, sequence: row.sequence, epoch: row.epoch });
const key = row => JSON.stringify([row.incarnation, row.sequence]);
function tape({ barrier = null } = {}) {
  const v = viewer("checkpoint-page", { kind: "seek", setup: { route: "hls", seek: "buffered" } });
  const { page, action, revision, consumer, generation, seekId } = v.scope;
  const scope = { action, revision, consumer, generation, seekId, request: 0 };
  const proxy = [], worker = [];
  const write = (rows, producer, incarnation, base, at, event, fields) => {
    const row = { version: 2, producer, incarnation, sequence: base + rows.length, at, event, ...fields };
    rows.push(row); return row;
  };
  const p = (at, event, fields) => write(proxy, "proxy", proxyOwner, 31, at, event, fields);
  const w = (at, event, fields) => write(worker, "worker", workerOwner, 17, at, event, fields);
  function pair(phase, nonce, browserAt, proxyAt, workerAt, extra = {}) {
    const body = { capture, checkpoint: nonces[nonce], page, phase, ...(phase === "sample" ? { scope: { ...scope, ...extra } } : {}) };
    const wr = w(workerAt, "capture-checkpoint", { ...body, epoch: "1798811243.5", highWater: 17 + worker.length });
    const pr = p(proxyAt, "capture-checkpoint", { ...body, epoch: "1798811230.25", highWater: 31 + proxy.length, worker: ref(wr) });
    const br = v.write(browserAt, "capture-checkpoint", { ...body, worker: ref(wr), proxy: ref(pr) });
    return { wr, pr, br, body };
  }
  const start = pair("start", 0, 110, 50000, 90000);
  v.write(120, "delivery-cut", { scope: v.scope, cut: "scope-established", kind: "buffer-observed", op: "unrelated", originAt: v.origin });
  v.write(125, "identity", { page, action, revision, consumer, seekId, request: 0 });
  const before = v.write(150, "identity", { page, action, revision, frameScope: "before-sample" });
  const pJob = p(50010, "job", { job: "proxy-work", process: "Open", resource: "proxy-resource", phase: "start" });
  const wJob = w(90010, "job", { job: "worker-work", process: "W8", resource: "worker-resource", phase: "start" });
  const scopedObservation = p(50011, "readiness-observation", { page, action, revision, consumer, seekId, request: 0,
    phase: "computed", result: "unreceived-result", serviceStart: 50010, serviceEnd: 50011, ready: true });
  const sample = pair("sample", 1, 200, 50020, 90020);
  const after = v.write(210, "identity", { page, action, revision, frameScope: "after-sample" });
  const unchanged = v.write(220, "identity", { page, action, revision, frameScope: "unchanged" });
  // The actual decoder allows each record, but native stream authority
  // cannot survive a genuine end or revive a retired action.
  let actionEnd;
  if (barrier === "stream-end") v.write(250, "stream", { phase: "end", highWater: v.rows.length + 1 });
  if (barrier === "action-end") actionEnd = v.end(250);
  const suffix = w(90030, "job", { job: "suffix-worker", process: "W8", resource: "tail-resource", phase: "start" });
  const suffixProxy = p(50030, "job", { job: "suffix-proxy", process: "Open", resource: "tail-resource", phase: "start" });
  const second = pair("sample", 2, 300, 50040, 90040);
  const afterSecond = v.write(310, "identity", { page, action, revision, frameScope: "after-second" });
  actionEnd ??= v.end(350);
  const end = pair("end", 3, 400, 50050, 90050);
  v.close();
  const entries = [["browser", v.rows], ["proxy", [...proxy, ...worker]]].flatMap(([role, rows]) => rows.map((record, i) => ({ record,
    source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
  const source = row => entries.find(entry => entry.record === row).source;
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "checkpoint-window", owners: [
      { incarnation: proxyOwner, producer: "proxy", capture, page, fromSequence: start.pr.sequence, throughSequence: end.pr.sequence,
        start: source(start.br), end: source(end.br) },
      { incarnation: workerOwner, producer: "worker", capture, page, fromSequence: start.wr.sequence, throughSequence: end.wr.sequence,
        start: source(start.br), end: source(end.br) }
    ] } };
  for (const { record } of entries) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  for (const pair of [start, sample, second, end]) {
    assert.deepEqual(readCaptureCheckpointReceipt({ ...pair.body, proxy: ref(pair.pr), worker: ref(pair.wr) }),
      { ...pair.body, proxy: ref(pair.pr), worker: ref(pair.wr) });
    assert.deepEqual(readCaptureCheckpointRef(ref(pair.wr)), ref(pair.wr));
    assert.ok(matchesCaptureCheckpointReceipt(pair.br, pair.pr, pair.wr));
  }
  const scenario = { version: 1, producerVersions: versions, captures, actions: [v.selected] };
  return { v, proxy, worker, entries, captures, scenario, start, sample, second, end, before, after, unchanged, afterSecond,
    pJob, wJob, scopedObservation, suffix, suffixProxy, actionEnd };
}
const remote = entries => entries.filter(entry => entry.source.role === "proxy");
function expectedPrefix(t, marker = t.sample) {
  // Native declarations are paired but the two owner-local sequences are
  // independent. A sample is not a request-response watermark.
  return remote(t.entries).filter(({ record }) =>
    record !== t.scopedObservation && (record.incarnation === proxyOwner ?
      record.sequence <= marker.pr.sequence : record.sequence <= marker.wr.sequence));
}
function inspectCuts(t, entries = t.entries, captures = t.captures) {
  const index = evidenceIndex(entries, { audit: true, ...mode });
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, t.v.scope.page), t.v.selected, { prospective: true }));
  const cursor = createIndexedAdmission(index, t.v.selected, captures);
  return markers.map(marker => {
    const batch = admittedEvidence(index, t.v.selected, marker, captures, { audit: true });
    const delta = cursor.advance(marker);
    assert.deepEqual(cursor.materialize(), batch);
    return { marker, ...batch, delta };
  });
}
const markerAt = (cuts, row) => cuts.find(cut => cut.marker.sequence === row.sequence);

function priorGood(t, cuts) {
  const receipt = markerAt(cuts, t.sample.br);
  const prior = markerAt(cuts, t.after);
  assert.deepEqual(remote(receipt.entries), expectedPrefix(t), "first receipt publication grants exact native aperture");
  assert.deepEqual(remote(prior.entries), expectedPrefix(t), "first valid active receipt admits its exact aperture");
  return prior;
}
function noNewPrefix(t, cuts) {
  const prior = priorGood(t, cuts);
  const earlierSlots = new Set(remote(prior.entries).map(entry => key(entry.record)));
  for (const later of [markerAt(cuts, t.second.br), markerAt(cuts, t.afterSecond)]) {
    assert.ok(later);
    assert.ok(remote(later.entries).every(entry => earlierSlots.has(key(entry.record))),
      "a sample after an actual lifecycle barrier cannot extend either paired native aperture");
    assert.ok(!remote(later.entries).some(entry => [t.suffix, t.suffixProxy, t.second.wr, t.second.pr].includes(entry.record)));
  }
  assert.deepEqual(remote(prior.entries), expectedPrefix(t), "later forbidden sample cannot rewrite earlier cut");
}

test("browser stream end cannot authorize a subsequent exact checkpoint sample", { timeout: 10000 }, () => {
  const active = tape(), baseline = inspectCuts(active);
  priorGood(active, baseline);
  assert.deepEqual(remote(markerAt(baseline, active.afterSecond).entries), expectedPrefix(active, active.second),
    "two active structurally exact samples are independently valid");
  const t = tape({ barrier: "stream-end" });
  // A repeated begin at this contiguous native slot is already refused by
  // the actual decoder; the independently valid end is the material case.
  const ended = t.v.rows.find(row => row.event === "stream" && row.phase === "end" && row.at === 250);
  const { highWater: _highWater, ...mark } = ended;
  assert.notEqual(validateActualTrace({ ...mark, phase: "begin" }), null);
  noNewPrefix(t, inspectCuts(t));
});

test("checkpoint sample cannot extend a retired action using its formerly valid request while unscoped capture end remains valid", { timeout: 10000 }, () => {
  const t = tape({ barrier: "action-end" });
  const result = inspectCuts(t);
  const terminal = markerAt(result, t.actionEnd);
  assert.ok(terminal);
  assert.deepEqual(remote(terminal.entries), expectedPrefix(t), "the genuine earlier active sample remains at the terminal");
  const diagnostics = [];
  const records = intake.canonicalRecords(t.entries, diagnostics);
  const bounds = intake.captureBounds(t.scenario, records, diagnostics, { nativeCheckpoints: true, candidates: t.entries });
  for (const ownerId of [proxyOwner, workerOwner]) assert.equal(bounds.get(ownerId)?.mode, "checkpoint-window",
    "the separate unscoped end receipt still proves the retrospective native window");
  noNewPrefix(t, result);
});

test("legacy ordinary clock projection retains its pre-checkpoint exact interval", () => {
  const t = crossClock();
  const entries = [["browser", t.browser], ["proxy", t.proxy]].flatMap(([role, rows]) => rows.map((record, i) => ({ record,
    source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
  const graph = buildPhysical(entries, { scope: t.v.scope, audit: true });
  assert.deepEqual(graph.physical.nodes.find(node => node.id === key(t.farEnd))?.bounds, { min: 2100, max: 3100 });
});
