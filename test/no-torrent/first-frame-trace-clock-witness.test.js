import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer, crossClock } from "./fixtures/first-frame-trace/causal/tapes.js";

// Proposed normalized private adapter input; this is intentionally NOT a
// claim that the currently published contract parser accepts the new event.
const mode = { clockWitnesses: true };
const seen = (entries, record) => entries.some(entry => entry.record.incarnation === record.incarnation && entry.record.sequence === record.sequence);
const asEntries = rows => rows.flatMap(([role, records]) => records.map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
function fixture({ lateConflict = false } = {}) {
  const v = viewer("witness-page");
  const owner = "native-clock-proxy";
  const proxy = [];
  const write = (at, event, fields) => {
    const record = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields };
    proxy.push(record);
    return record;
  };
  const { page, action, revision, consumer, seekId } = v.scope;
  const tuple = { page, action, revision, consumer, seekId, request: "exact-clock-request", owner, epoch: "1798738331066.056" };
  const dep = { page, action, revision, jobOwner: owner, job: "read" };
  write(99000, "stream", { phase: "begin" });
  const accept = write(100010, "clock-witness", { ...tuple, phase: "accept", boundaryAt: 100000 });
  write(100500, "job", { job: "read", process: "Open", resource: "input", phase: "start" });
  write(100501, "dependency", { ...dep, phase: "attach" });
  const end = write(102000, "job", { job: "read", process: "Open", resource: "input", phase: "end", outcome: "success" });
  write(102001, "dependency", { ...dep, phase: "satisfy" });
  const prepare = write(102020, "clock-witness", { ...tuple, phase: "prepare", boundaryAt: 102000 });
  const tail = write(102021, "job", { job: "unrelated", process: "Open", resource: "extra", phase: "start" });
  write(102022, "stream", { phase: "end", highWater: proxy.length + 1 });
  v.write(101, "identity", { page, action, revision, consumer, seekId, request: tuple.request });
  const send = v.write(3100, "clock-witness", { ...tuple, phase: "send", boundaryAt: 100 });
  const receipt = v.write(3101, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: 3100 });
  v.write(3102, "identity", { page, action, revision, consumer, request: "other-request" });
  const clock = v.write(3103, "clock", { ...tuple, sentAt: 100, receiptAt: 3100, receivedAt: 100000, preparedAt: 102000,
    captureStart: 100000, captureEnd: 102000, ageMinMs: 0, ageMaxMs: 3000 });
  v.end(3500);
  v.close();
  if (lateConflict) v.rows.push({ ...send, boundaryAt: 101, observedAt: 3400 });
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: owner }] } };
  return { v, proxy, captures, send, receipt, accept, prepare, clock, end, tail };
}
function inspect(t, modify = entries => entries) {
  for (const record of [...t.v.rows, ...t.proxy].filter(row => !["clock", "clock-witness"].includes(row.event)))
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  const entries = modify(asEntries([["browser", t.v.rows], ["proxy", t.proxy]]));
  const index = evidenceIndex(entries, { audit: true, ...mode });
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, t.v.scope.page), t.v.selected, { prospective: true }));
  const cursor = createIndexedAdmission(index, t.v.selected, t.captures);
  return markers.map(marker => {
    const batch = admittedEvidence(index, t.v.selected, marker, t.captures, { audit: true });
    cursor.advance(marker);
    assert.deepEqual(cursor.materialize(), batch);
    const lifecycle = actionLifecycle(batch.entries, t.v.selected, { prospective: true });
    const graph = buildPhysical(batch.entries, { scope: lifecycle.scope, prospective: true, audit: true, ...mode });
    const operations = projectOperations(batch.entries, t.v.selected, lifecycle, graph, [],
      { marker, producerVersions: { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null }, audit: true, ...mode }).operations;
    return { marker, ...batch, graph, operations };
  });
}
const atClock = (t, cuts) => cuts.find(cut => cut.marker.sequence === t.clock.sequence);
const remote = cut => cut.entries.filter(entry => entry.source.role === "proxy");
const bounds = (graph, record) => graph.physical.nodes.find(node => node.id === JSON.stringify([record.incarnation, record.sequence]))?.bounds;

test("dedicated quartet is available only at actual clock publication and admits exact proxy prepare slot", { timeout: 10000 }, () => {
  const t = fixture();
  const cuts = inspect(t);
  for (const cut of cuts.filter(cut => cut.marker.sequence < t.clock.sequence)) assert.equal(remote(cut).length, 0);
  const proof = atClock(t, cuts);
  assert.deepEqual(remote(proof).map(entry => entry.record), t.proxy.slice(0, t.prepare.sequence));
  assert.ok([t.send, t.receipt, t.accept, t.prepare, t.clock].every(record => seen(proof.entries, record)));
  assert.ok(!seen(proof.entries, t.tail));
  // Offset limits: 100-100000 and 3100-102000. The end at
  // 102000 can correspond to browser 2100..3100, not publication 102020.
  assert.deepEqual(bounds(proof.graph, t.end), { min: 2100, max: 3100 });
  const age = proof.operations.find(op => op.key === "Age" && op.identity.request === t.clock.request);
  assert.equal(age?.state, "completed");
  assert.ok([t.send, t.receipt, t.accept, t.prepare, t.clock].every(record =>
    age.evidence.some(loc => loc.owner === record.incarnation && loc.sequence === record.sequence)));
  const repeated = inspect(t, entries => entries.concat(entries.find(entry => entry.record === t.receipt)));
  assert.deepEqual(remote(atClock(t, repeated)), remote(proof));
});

test("incomplete or conflicting dedicated witnesses cannot substitute ordinary marks or future assertions", { timeout: 10000 }, () => {
  const t = fixture();
  const variants = [
    ...[t.send, t.receipt, t.accept, t.prepare].map(record => entries => entries.filter(entry => entry.record !== record)),
    ...[
      [t.send, { consumer: "foreign-consumer" }], [t.receipt, { seekId: "foreign-seek" }],
      [t.accept, { epoch: "foreign-epoch" }], [t.prepare, { owner: "alias" }],
      [t.prepare, { boundaryAt: 102001 }], [t.send, { boundaryAt: 3101 }],
      [t.receipt, { request: "foreign-request" }], [t.accept, { revision: 2 }]
    ].map(([record, patch]) => entries => entries.map(entry => entry.record === record ? { ...entry, record: { ...record, ...patch } } : entry)),
    entries => entries.map(entry => entry.record === t.tail ? { ...entry, record: { ...t.prepare, sequence: t.tail.sequence, at: t.tail.at } } : entry),
    entries => entries.filter(entry => entry.record !== t.clock)
  ];
  for (const modify of variants) {
    for (const cut of inspect(t, modify)) {
      assert.equal(remote(cut).length, 0);
      assert.ok(!cut.operations.some(op => op.key === "Age" && op.identity.request === t.clock.request && op.state === "completed"));
    }
  }
  const conflicted = fixture({ lateConflict: true });
  const cuts = inspect(conflicted);
  assert.ok(seen(atClock(conflicted, cuts).entries, conflicted.prepare));
  assert.equal(remote(cuts.at(-1)).length, 0, "later disputed browser witness retracts remote prefix");
});

test("explicit dedicated mode never treats legacy opening witness marks as a positive quartet", { timeout: 10000 }, () => {
  const t = crossClock();
  const entries = asEntries([["browser", t.browser], ["proxy", t.proxy]]);
  for (const { record } of entries) assert.equal(validateActualTrace(record), null);
  const lifecycle = actionLifecycle(entries, t.v.selected);
  const legacy = buildPhysical(entries, { scope: lifecycle.scope, audit: true });
  assert.deepEqual(bounds(legacy, t.farEnd), { min: 2100, max: 3100 });
  const dedicated = buildPhysical(entries, { scope: lifecycle.scope, audit: true, ...mode });
  assert.deepEqual(bounds(dedicated, t.farEnd), { min: null, max: null });
});
