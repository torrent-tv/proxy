import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle, cutMarkers } from "../../scripts/first-frame-trace/action.js";
import { admittedEvidence, evidenceIndex, markerEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { createIndexedAdmission } from "../../scripts/first-frame-trace/indexed-admission.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

// Proposed normalized private adapter input; this is intentionally NOT a
// claim that the currently published contract parser accepts the new event.
const mode = { clockWitnesses: true };
const seen = (entries, record) => entries.some(entry => entry.record.incarnation === record.incarnation && entry.record.sequence === record.sequence);
const asEntries = rows => rows.flatMap(([role, records]) => records.map((record, i) => ({ record,
  source: { role, line: i + 1, owner: record.incarnation, sequence: record.sequence } })));
function fixture({ interruption, where = "after-send", wrongRole = false } = {}) {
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
  if (interruption && where === "after-send") v.write(3100.5, interruption.event, interruption.fields);
  const receipt = v.write(3101, "clock-witness", { ...tuple, phase: "receipt", boundaryAt: 3100 });
  v.write(3102, "identity", { page, action, revision, consumer, request: "other-request" });
  if (interruption && where === "after-receipt") v.write(3102.5, interruption.event, interruption.fields);
  const clock = v.write(3103, "clock", { ...tuple, sentAt: 100, receiptAt: 3100, receivedAt: 100000, preparedAt: 102000,
    captureStart: 100000, captureEnd: 102000, ageMinMs: 0, ageMaxMs: 3000 });
  v.end(3500);
  v.close();
  if (wrongRole) {
    // Separate native slot, not a conflicting copy of the legitimate prepare.
    const extra = { ...prepare, producer: "worker", incarnation: "worker-claimant", sequence: 2 };
    proxy.push({ version: 2, producer: "worker", incarnation: extra.incarnation, sequence: 1, at: 99000, event: "stream", phase: "begin" },
      extra, { version: 2, producer: "worker", incarnation: extra.incarnation, sequence: 3, at: 102021, event: "stream", phase: "end", highWater: 3 });
  }
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: owner }, ...(wrongRole ? [{ incarnation: "worker-claimant" }] : [])] } };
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


function completedAge(t, cut) {
  return cut.operations.some(op => op.key === "Age" && op.identity.request === t.clock.request && op.state === "completed");
}
function directBounds(t) {
  // Retrospective physical projection may independently receive the remote
  // entries, so a denied admission alone must not mask a false numeric bound.
  const entries = asEntries([["browser", t.v.rows.filter(row => row.sequence <= t.clock.sequence)],
    ["proxy", t.proxy.filter(row => row.incarnation !== t.tail.incarnation || row.sequence <= t.prepare.sequence)]]);
  const lifecycle = actionLifecycle(entries, t.v.selected, { prospective: true });
  const graph = buildPhysical(entries, { scope: lifecycle.scope, prospective: true, audit: true, ...mode });
  return bounds(graph, t.end);
}
function denied(t) {
  const cut = atClock(t, inspect(t));
  assert.equal(remote(cut).length, 0, "interrupted or ambiguous quartet cannot admit the remote prefix");
  assert.ok(!completedAge(t, cut));
  assert.deepEqual(directBounds(t), { min: null, max: null });
}
function accepted(t) {
  const cut = atClock(t, inspect(t));
  assert.ok(seen(cut.entries, t.prepare));
  assert.ok(completedAge(t, cut));
  assert.deepEqual(directBounds(t), { min: 2100, max: 3100 });
}

test("browser-published interruptions naming the clock proxy invalidate only that quartet", { timeout: 10000 }, () => {
  const base = fixture();
  accepted(base);
  const variants = [
    { event: "discontinuity", fields: { reason: "clock-discontinuity" } },
    { event: "loss", fields: { reason: "capture-gap", count: 1 } }
  ];
  for (const interruption of variants) for (const where of ["after-send", "after-receipt"]) {
    const unrelated = fixture({ where, interruption: { ...interruption, fields: { ...interruption.fields, owner: "unrelated-owner" } } });
    accepted(unrelated);
    const affected = fixture({ where, interruption: { ...interruption, fields: { ...interruption.fields, owner: base.prepare.owner } } });
    denied(affected);
  }
  accepted(base);
});

test("same tuple/phase wrong-role assertion at another native slot cannot certify a clock", { timeout: 10000 }, () => {
  accepted(fixture());
  const t = fixture({ wrongRole: true });
  denied(t);
});
