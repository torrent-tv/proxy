import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { focusedEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";
import { subtitleGate } from "./fixtures/first-frame-trace/causal/subtitle-gate.js";

const versions = { proxy: "2.123.11", contract: "0.21.0", server: "0.79.13", addon: "0.110.12" };
const timeout = 10000;
const seen = (loc, record) => loc?.owner === record.incarnation && loc.sequence === record.sequence;
function check(tape, rows = tape.v.rows, prospective = false, capabilities = {}) {
  const entries = rows.map((record, i) => {
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    return { record, source: { role: record.producer, line: i + 1, owner: record.incarnation, sequence: record.sequence } };
  });
  const lifecycle = actionLifecycle(entries, tape.v.selected, { prospective });
  const facts = buildPhysical(entries, { scope: lifecycle.scope, prospective });
  return projectOperations(entries, tape.v.selected, lifecycle, facts, focusedEvidence(entries, tape.v.selected), { producerVersions: versions, ...capabilities });
}
function gateTape({ sameRevision = false, wake = false, foreign = {}, competing = false, replaced = false, stale = false, early = false, lateConflict = null, repeat = false, foreignRepeat = false } = {}) {
  const v = viewer("gate-r5-page", { setup: { route: "hls" } });
  const common = { page: v.scope.page, action: v.scope.action, consumer: v.scope.consumer, seekId: "native-seek" };
  const old = { ...common, revision: 3 };
  const current = { ...common, revision: 4 };
  const original = sameRevision ? current : old;
  const observe = (at, phase, scope, fields) => v.write(at, "readiness-observation", { ...scope, phase, ...fields });
  const request = (at, id, scope) => {
    v.write(at, "identity", { ...scope, request: id });
    return observe(at, "requested", scope, { request: id, requestedAt: at });
  };
  v.write(101, "action", { ...v.intent, revision: 2, phase: "revise" });
  v.write(102, "action", { ...v.intent, revision: 3, phase: "revise" });
  v.write(104, "action", { ...v.intent, revision: 4, phase: "revise" });
  request(105, "request-37", current);
  observe(106, "received", current, { request: "request-37", requestedAt: 105, receivedAt: 106, outcome: "accepted" });
  const wait = observe(107, "evaluated", current, { request: "request-37", gate: "start", verdict: "wait", reason: "minimum-safe-delay", evaluatedAt: 107 });
  const timer = observe(108, "scheduled", { ...original, ...foreign }, { gate: "start", dueAt: 120, reason: "stated-delay" });
  const repeated = repeat ? observe(108.5, "evaluated", current, { request: foreignRepeat ? "different-request" : "request-37", gate: "start", verdict: "wait", reason: "minimum-safe-delay", evaluatedAt: 108.5 }) : null;
  if (competing) observe(109, "scheduled", original, { gate: "start", dueAt: 120, reason: "stated-delay" });
  if (replaced) observe(110, "ended", original, { gate: "start", outcome: "superseded" });
  const woken = wake ? observe(115, "woken", original, { gate: "start", reason: "buffer-grown" }) : null;
  const sent = early || wake ? 116 : 121;
  const next = request(sent, "request-40", current);
  if (lateConflict === "ended") observe(sent + 0.5, "ended", original, { gate: "start", outcome: "superseded" });
  if (lateConflict === "scheduled") observe(sent + 0.5, "scheduled", original, { gate: "start", dueAt: sent + 10, reason: "stated-delay" });
  observe(sent + 1, "received", current, { request: "request-40", requestedAt: sent, receivedAt: sent + 1, outcome: "accepted" });
  observe(sent + 2, "evaluated", current, { request: "request-40", gate: "start", verdict: "ready", reason: "trajectory-safe-now", evaluatedAt: sent + 2 });
  const released = observe(sent + 3, "released", current, { request: stale ? "request-37" : "request-40", gate: "start", outcome: "released" });
  v.end(150, "success", { revision: 4 });
  v.close();
  return { v, timer, wait, repeated, next, released, woken };
}
const matched = (result, tape) => result.operations.some(operation => operation.key === "C1.6" &&
  operation.evidence.some(loc => seen(loc, tape.timer)) && operation.evidence.some(loc => seen(loc, tape.next)));
for (const wake of [false, true]) {
  test(`one original gate timer may witness the exact next current-revision ask ${wake ? "after native wake" : "after cadence due"}`, { timeout }, () => {
    const tape = gateTape({ wake });
    const result = check(tape);
    assert.ok(matched(result, tape), "exact original native timer and next current request are both evidence");
    assert.ok(!result.diagnostics.some(d => d.row === "C1.6" && d.code === "missing-operation" && d.identity?.revision === 4));
    assert.ok(result.operations.filter(o => o.key === "C1.6").every(o => o.service === null && o.work === null),
      "a gate cadence observation is not physical service");
    const prefix = check(tape, tape.v.rows.filter(r => r.sequence < tape.next.sequence), true);
    assert.ok(!matched(prefix, tape), "future actual request cannot certify previous cut");
  });
}
test("a same-revision timer remains tied to its exact actual next request", { timeout }, () => {
  const tape = gateTape({ sameRevision: true });
  assert.ok(matched(check(tape), tape));
});
test("different seek/consumer, retired or ambiguous old timer cannot satisfy a new revision", { timeout }, () => {
  for (const options of [{ foreign: { seekId: "another-seek" } }, { foreign: { consumer: "another-consumer" } },
    { competing: true }, { replaced: true }, { stale: true }, { early: true }]) {
    const tape = gateTape(options);
    assert.ok(!matched(check(tape), tape), JSON.stringify(options));
  }
});

test("retirement or a competing schedule after the next ask invalidates cross-revision timer evidence", { timeout }, () => {
  for (const lateConflict of ["ended", "scheduled"]) {
    const tape = gateTape({ lateConflict });
    assert.ok(!matched(check(tape), tape), lateConflict);
  }
});

const R6_GATE = { timeout };
test("R6 repeated equivalent current waits discharge one actual carried gate cadence after its exact successor releases", R6_GATE, () => {
  const t = gateTape({ repeat: true }), result = check(t);
  assert.ok(matched(result, t));
  assert.ok(!result.diagnostics.some(d => d.row === "C1.6" && d.code === "missing-operation" && d.identity?.revision === 4));
  const cadence = result.operations.find(o => o.key === "C1.6" && o.evidence.some(loc => seen(loc, t.timer)));
  assert.ok(cadence.evidence.some(loc => seen(loc, t.repeated)), "exact latest equivalent wait witnesses same cadence");
  assert.deepEqual([cadence.work, cadence.service], [null, null]);
  assert.ok(!matched(check(t, t.v.rows.filter(r => r.sequence < t.next.sequence), true), t));
  for (const options of [{ repeat: true, competing: true }, { repeat: true, replaced: true }, { repeat: true, stale: true }]) {
    const other = gateTape(options); assert.ok(!matched(check(other), other));
  }
  const foreign = gateTape({ repeat: true, foreignRepeat: true });
  const foreignResult = check(foreign);
  assert.ok(!foreignResult.operations.some(o => o.key === "C1.6" && o.evidence.some(loc => seen(loc, foreign.timer)) && o.evidence.some(loc => seen(loc, foreign.repeated))),
    "different request must not be associated with actual timer");
});


test("R6 chosen subtitle with media pending then exact readiness before media-ready release has no local C3/SubVeto obligation", R6_GATE, () => {
  const t = subtitleGate(), result = check(t, t.rows, false, { subtitleProvenance: true });
  for (const key of ["C3", "SubVeto"]) {
    assert.ok(!result.diagnostics.some(row => row.code === "missing-operation" && row.row === key));
    const excluded = result.operations.find(op => op.key === key && op.applicability === "excluded");
    assert.ok(excluded, key); assert.deepEqual([excluded.work, excluded.service], [null, null]);
    assert.ok(excluded.evidence.some(loc => seen(loc, t.ready.evaluated)) || excluded.evidence.some(loc => seen(loc, t.ready.computed)));
  }
  for (const key of ["SubPackets", "SubCues", "SubDelivery"]) assert.ok(result.operations.some(op => op.key === key && op.applicability === "required"));
  for (const options of [{ pendingAtMediaReady: true }, { unknownAtMediaReady: true }, { foreignTrack: true }, { missingReceipt: true }, { veto: true }]) {
    const other = subtitleGate(options), negative = check(other, other.rows, false, { subtitleProvenance: true });
    for (const key of ["C3", "SubVeto"]) assert.ok(!negative.operations.some(op => op.key === key && op.applicability === "excluded"), JSON.stringify(options));
    if (options.unknownAtMediaReady) assert.ok(negative.diagnostics.some(row => row.code === "missing-operation" && row.row === "SubVeto"));
  }
});
