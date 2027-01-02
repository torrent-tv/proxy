import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { focusedEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const versions = { proxy: "2.123.11", contract: "0.21.0", server: "0.79.13", addon: "0.110.12" };
const timeout = 10000;
const seen = (loc, record) => loc?.owner === record.incarnation && loc.sequence === record.sequence;
const entries = rows => rows.map((record, index) => {
  assert.equal(validateActualTrace(record), null, JSON.stringify(record));
  return { record, source: { role: record.producer, line: index + 1, owner: record.incarnation, sequence: record.sequence } };
});
function evaluate(rows, selected, prospective = false) {
  const input = entries(rows);
  const lifecycle = actionLifecycle(input, selected, { prospective });
  const graph = buildPhysical(input, { scope: lifecycle.scope, prospective });
  const projected = projectOperations(input, selected, lifecycle, graph, focusedEvidence(input, selected), { producerVersions: versions });
  return { graph, operations: projected.operations, diagnostics: [...graph.diagnostics, ...projected.diagnostics] };
}
const openingScope = (v, revision = v.scope.revision) => {
  const { seekId: _seekId, ...scope } = v.scope;
  return { ...scope, revision };
};
const findings = (result, row) => result.diagnostics.filter(d => seen(d.source, row));
const orderOrBegin = d => d.code === "invalid-order" || d.code === "missing-dependency" ||
  d.code === "missing-operation" && d.field === "begin";
function noWork(result, op) {
  const job = result.graph.physical.jobs.find(j => j.job === op.op);
  assert.ok(job, op.op);
  assert.deepEqual([job.intervals, job.work, job.service], [[], null, null]);
  assert.ok(!["executing", "completed"].includes(job.state), "diagnostic disposition is not executed physical service");
  assert.ok(result.operations.filter(o => o.identity.op === op.op).every(o => o.work === null && o.service === null));
}
function makeView() {
  const v = viewer("opening-r5-page", { setup: { inputKind: "torrent", source: "retained", connection: "reused" } });
  const scope = openingScope(v);
  return { v, scope };
}
function disposition({ row = "A4", reason = "already-held", endReason, marker = true, wrongEdge = false, wrongRow = false } = {}) {
  const { v, scope } = makeView();
  const op = { row: wrongRow ? "A1" : row, op: "retained-branch", resource: "held-source" };
  const link = { ...op, scope, attempt: "opening-attempt", edge: "native-edge", role: "required" };
  v.write(110, "identity", { page: scope.page, action: scope.action, revision: 1, source: "known-source", file: 0 });
  v.write(111, "opening-link", { ...link, phase: "attach" });
  if (marker) v.write(112, "opening-op", { ...op, phase: "milestone", mark: "branch-selected", reason });
  const end = v.write(113, "opening-op", { ...op, phase: "end", outcome: "success",
    ...(endReason ? { reason: endReason } : {}) });
  const satisfy = v.write(114, "opening-link", { ...link, ...(wrongEdge ? { edge: "foreign-edge" } : {}), phase: "satisfy" });
  if (row === "A9") v.write(115, "opening-state", { ...op, scope, attempt: link.attempt, state: "inapplicable", reason });
  v.end(150, "failed");
  v.close();
  return { v, op, end, satisfy };
}
for (const [row, reason, endReason] of [["A4", "already-held", undefined], ["A9", "not-required", "not-required"], ["A0.0", "route-not-used", "route-not-used"]]) {
  test(`${row} exact native no-work disposition settles only its attached edge`, { timeout }, () => {
    const tape = disposition({ row, reason, endReason });
    const check = evaluate(tape.v.rows, tape.v.selected);
    noWork(check, tape.op);
    assert.ok(!findings(check, tape.end).some(orderOrBegin), "exact branch terminal must not look like missing execution");
    assert.ok(!findings(check, tape.satisfy).some(orderOrBegin), "attached no-work edge may settle without fabricated execution");
  });
}
test("a naked terminal, wrong row, or unrelated attachment cannot certify a no-work disposition", { timeout }, () => {
  for (const options of [{ marker: false }, { wrongRow: true }, { wrongEdge: true }]) {
    const tape = disposition(options);
    const check = evaluate(tape.v.rows, tape.v.selected);
    assert.ok([...findings(check, tape.end), ...findings(check, tape.satisfy)].some(orderOrBegin));
  }
});
function retiredInput({ duplicate = false, foreign = false } = {}) {
  const { v, scope } = makeView();
  const op = { row: "A0.1", op: "input-reader", resource: "input-device" };
  const link = { ...op, scope, attempt: "input-attempt", edge: "input-edge" };
  v.write(110, "opening-op", { ...op, phase: "start" });
  v.write(111, "opening-link", { ...link, phase: "attach" });
  v.write(112, "opening-op", { ...op, phase: "end", outcome: "success" });
  const satisfy = v.write(113, "opening-link", { ...link, phase: "satisfy" });
  v.end(130, "failed");
  const detach = v.write(131, "opening-link", { ...link, ...(foreign ? { edge: "foreign-edge" } : {}), phase: "detach" });
  const second = duplicate ? v.write(132, "opening-link", { ...link, phase: "detach" }) : null;
  v.close();
  return { v, op, satisfy, detach, second };
}
test("the exact original satisfied input edge can retire once without undoing completed work", { timeout }, () => {
  const tape = retiredInput({ duplicate: true });
  const check = evaluate(tape.v.rows, tape.v.selected);
  assert.ok(!findings(check, tape.satisfy).some(orderOrBegin));
  assert.ok(!findings(check, tape.detach).some(orderOrBegin), "the first real retirement is not an unsatisfied detach");
  assert.ok(findings(check, tape.second).some(orderOrBegin), "a repeated retirement remains invalid");
  const job = check.graph.physical.jobs.find(j => j.job === tape.op.op);
  assert.ok(job.intervals.some(i => i.state === "executing" && i.start === 110 && i.end === 112));
  const negative = retiredInput({ foreign: true });
  assert.ok(findings(evaluate(negative.v.rows, negative.v.selected), negative.detach).some(orderOrBegin));
});
function suspended(row, producer = "browser", initial = true) {
  const { v, scope } = makeView();
  const records = [];
  const write = producer === "browser" ? v.write : (at, event, fields) => {
    const record = { version: 2, producer, incarnation: "native-proxy", sequence: records.length + 1, at, event, ...fields };
    records.push(record);
    return record;
  };
  if (producer !== "browser") write(900, "stream", { phase: "begin" });
  const base = producer === "browser" ? 110 : 910;
  const op = { row, op: "waiting-operation", resource: "waiting-resource" };
  const link = { ...op, scope, ...(producer === "browser" ? { attempt: "attempt" } : { request: "request-1" }), edge: "wait-edge", role: "required" };
  write(base, "opening-link", { ...link, phase: "attach" });
  if (initial) write(base + 1, "opening-op", { ...op, phase: "suspend", reason: row === "P2" ? "source-ranges-missing" : "source-pending" });
  const end = write(base + 2, "opening-op", { ...op, phase: "end", outcome: "superseded", reason: "stale-result" });
  write(base + 3, "opening-link", { ...link, phase: "detach" });
  v.end(150, "failed");
  v.close();
  if (producer !== "browser") write(950, "stream", { phase: "end", highWater: records.length + 1 });
  return { v, end, op, rows: [...v.rows, ...records] };
}
for (const row of ["A4", "A6", "A12", "PlanWait", "P2"]) {
  test(`${row} a genuine suspended wait closes on exact supersession without claiming execution`, { timeout }, () => {
    const tape = suspended(row, row === "P2" ? "proxy" : "browser");
    const result = evaluate(tape.rows, tape.v.selected);
    const op = result.operations.find(o => o.identity.op === tape.op.op);
    assert.ok(op, row);
    assert.ok(!result.diagnostics.some(d => d.row === row && d.code === "missing-operation" && d.field === "begin" && seen(d.source, tape.end)),
      "a scoped suspend is the actual beginning of a wait");
    assert.notEqual(op.reason, "missing-operation-begin");
    assert.equal(op.service, null);
    const negative = suspended(row, row === "P2" ? "proxy" : "browser", false);
    assert.ok(findings(evaluate(negative.rows, negative.v.selected), negative.end).some(orderOrBegin));
  });
}
function remoteDisposition(row, variant, valid = true) {
  const { v, scope } = makeView();
  const records = [];
  const write = (at, event, fields) => {
    const record = { version: 2, producer: "proxy", incarnation: "native-proxy", sequence: records.length + 1, at, event, ...fields };
    records.push(record);
    return record;
  };
  write(900, "stream", { phase: "begin" });
  const op = { row, op: "remote-disposition", resource: "resource" };
  const link = { ...op, scope, edge: "remote-edge", role: "required", request: "request-1" };
  write(910, "opening-link", { ...link, phase: "attach" });
  let outcome = "success", reason;
  if (variant === "cache") {
    if (valid) write(911, "opening-cache", { ...op, kind: row === "P3" ? "container" : "keyframes", cache: "hit", proof: row === "P3" ? "returned-container" : "answer-returned" });
  } else if (variant === "pending") {
    outcome = "pending"; reason = "dependency-pending";
    if (valid) write(911, "opening-state", { ...op, scope, request: link.request, state: "blocked", reason, output: "output", segment: 4 });
  } else {
    outcome = variant === "no-change" ? "no-change" : "skipped";
    reason = variant === "no-change" ? "no-change" : row === "X1" ? "skipped-native" : "not-reached";
    if (valid) write(911, "opening-op", { ...op, phase: "milestone", mark: variant === "no-change" ? "no-change" : "branch-selected", reason });
  }
  const end = write(912, "opening-op", { ...op, phase: "end", outcome, ...(reason ? { reason } : {}), ...(variant === "pending" ? { output: "output", segment: 4 } : {}) });
  const satisfy = variant === "cache" ? write(913, "opening-link", { ...link, phase: "satisfy" }) : null;
  write(950, "stream", { phase: "end", highWater: records.length + 1 });
  v.end(150, "failed");
  v.close();
  return { v, op, end, satisfy, rows: [...v.rows, ...records] };
}
for (const [row, variant] of [["P3", "cache"], ["P5", "cache"], ["P4", "no-change"], ["P4.1", "skipped"], ["X1", "skipped"], ["P4.2", "pending"], ["P4.2", "no-change"]]) {
  test(`${row} exact ${variant} observation is a disposition rather than invented physical work`, { timeout }, () => {
    const tape = remoteDisposition(row, variant);
    const check = evaluate(tape.rows, tape.v.selected);
    noWork(check, tape.op);
    assert.ok(!findings(check, tape.end).some(orderOrBegin), "exact observed disposition is not missing execution");
    if (tape.satisfy) assert.ok(!findings(check, tape.satisfy).some(orderOrBegin));
    const negative = remoteDisposition(row, variant, false);
    assert.ok(findings(evaluate(negative.rows, negative.v.selected), negative.end).some(orderOrBegin), "naked terminal cannot establish a disposition");
  });
}

function immutableInput({ changeInput = false, changeSource = false, conflict = false } = {}) {
  const v = viewer("input-r5-page", { setup: { inputKind: "torrent", source: "cold", connection: "new" }, deferred: true });
  const first = openingScope(v);
  for (const [row, opName, at] of [["A0.1", "read-file", 104], ["A1", "install-source", 107]]) {
    const op = { row, op: opName, resource: row === "A0.1" ? v.gesture.input : "source-identity" };
    const link = { ...op, scope: first, attempt: "input-attempt", edge: opName + "-edge" };
    v.write(at, "opening-op", { ...op, phase: "start" });
    v.write(at, "opening-link", { ...link, phase: "attach" });
    v.write(at + 1, "opening-op", { ...op, phase: "end", outcome: "success" });
    v.write(at + 1, "opening-link", { ...link, phase: "satisfy" });
  }
  v.write(110, "identity", { page: first.page, action: first.action, revision: 1, source: "source-identity", file: 0 });
  v.write(111, "input", { ...v.gesture, phase: "end", outcome: "success", endedAt: 111 });
  v.write(112, "opening-cut", { scope: first, attempt: "input-attempt", kind: "early", originAt: v.origin });
  if (conflict) v.write(113, "opening-link", { row: "A0.1", op: "foreign-read-file", resource: "foreign-input",
    scope: { ...first, action: "foreign-action" }, attempt: "foreign-attempt", edge: "read-file-edge", phase: "attach" });
  v.write(120, "action", { ...v.intent, revision: 2, phase: "revise" });
  v.write(121, "identity", { page: first.page, action: first.action, revision: 2,
    input: changeInput ? "replacement-input" : v.gesture.input, source: changeSource ? "replacement-source" : "source-identity", file: 0 });
  v.end(150, "success", { revision: 2 });
  v.close();
  return v;
}
test("a continued revision does not require the exact immutable input and installed source to execute a second time", { timeout }, () => {
  const v = immutableInput();
  const report = evaluate(v.rows, v.selected);
  for (const [key, name] of [["A0.1", "read-file"], ["A1", "install-source"]]) {
    const original = v.rows.find(r => r.event === "opening-op" && r.op === name && r.phase === "end");
    assert.ok(report.operations.some(o => o.key === key && o.evidence.some(loc => seen(loc, original))),
      "original immutable work must stay attributable");
    assert.ok(!report.diagnostics.some(d => d.code === "missing-operation" && d.row === key && d.identity?.revision === 2),
      "the same actual adopted input/source is not a fresh execution obligation");
  }
  for (const controls of [{ changeInput: true }, { changeSource: true }]) {
    const other = immutableInput(controls);
    const negative = evaluate(other.rows, other.selected);
    assert.ok(negative.diagnostics.some(d => d.code === "missing-operation" &&
      ["A0.1", "A1"].includes(d.row) && d.identity?.revision === 2), "changed identity cannot inherit earlier work");
  }
  assert.ok(report.diagnostics.some(d => d.row === "A2" && d.code === "missing-operation"),
    "same action cannot prove a current transport");
});

test("a conflicting native input edge retracts its original association instead of certifying the next revision", { timeout }, () => {
  const v = immutableInput({ conflict: true });
  const result = evaluate(v.rows, v.selected);
  const satisfied = v.rows.find(r => r.event === "opening-link" && r.op === "read-file" && r.phase === "satisfy");
  assert.equal(result.graph.openingDemand([{ owner: satisfied.incarnation, sequence: satisfied.sequence }]), "conflicted");
  assert.ok(result.diagnostics.some(d => d.code === "missing-operation" && d.row === "A0.1" &&
    d.identity?.revision === 2), "raw attach/end/satisfy records cannot override the conflicting physical association");
});

const R6_HELD_SOURCE = { timeout };
function heldSourceAcrossActions({ changeFile = false, changeSource = false, retain = true, held = true, second = null, reusedRegistration = null } = {}) {
  const v = viewer("r6-held-source-page", { setup: { inputKind: "torrent", source: "retained", connection: "reused" } });
  const first = openingScope(v), bridge = { ...first, revision: 2 };
  const original = { row: "A1", op: "original-native-parse", resource: "parse-resource-alias" };
  const previous = { ...original, scope: first, attempt: "parse-attempt", edge: "parse-original" };
  v.write(101, "opening-op", { ...original, phase: "start" });
  v.write(102, "opening-link", { ...previous, phase: "attach" });
  const parsed = v.write(103, "opening-op", { ...original, phase: "end", outcome: "success" });
  v.write(104, "opening-link", { ...previous, phase: "satisfy" });
  const historicalA4 = { row: "A4", op: "historical-registration", resource: "historical-registration-resource" };
  if (reusedRegistration) {
    const old = { ...historicalA4, scope: first, attempt: "historical-registration-attempt", edge: "historical-registration-demand", role: "required" };
    v.write(105, "opening-link", { ...old, phase: "attach" });
    v.write(105, "opening-op", { ...historicalA4, phase: "dispatch" });
    v.write(105, "opening-op", { ...historicalA4, phase: "end", outcome: "success" });
    v.write(105, "opening-link", { ...old, phase: "satisfy" });
  }
  v.write(105, "identity", { page: first.page, action: first.action, revision: 1, source: "native-source", file: 0 });
  v.write(106, "action", { ...v.intent, revision: 2, phase: "revise" });
  const retained = { ...original, scope: bridge, attempt: "parse-attempt", edge: "prior-native-retain" };
  v.write(107, "opening-link", { ...retained, phase: "attach" });
  const kept = retain ? v.write(108, "opening-link", { ...retained, phase: "retain" }) : null;
  v.write(109, "identity", { page: first.page, action: first.action, revision: 2, source: "native-source", file: 0 });
  v.write(110, "opening-cut", { scope: bridge, attempt: retained.attempt, kind: "early", originAt: v.origin });
  v.end(111, "success", { revision: 2 });
  const next = { ...first, action: "next-native-seek", revision: 1 }, originAt = 120;
  const selection = { page: next.page, action: next.action, kind: "seek", setup: { route: "hls", seek: "unbuffered", source: "retained", connection: "reused" } };
  v.write(originAt, "input", { page: next.page, input: "next-native-gesture", kind: "seek", phase: "begin", originAt });
  v.write(originAt, "action", { page: next.page, action: next.action, revision: 1, kind: "seek", phase: "begin", originAt });
  v.write(originAt, "identity", { page: next.page, action: next.action, revision: 1, input: "next-native-gesture", consumer: next.consumer });
  const identity = v.write(121, "identity", { page: next.page, action: next.action, revision: 1,
    source: changeSource ? "different-native-source" : "native-source", file: changeFile ? 1 : 0 });
  const op = { row: "A4", op: "current-registration", resource: "registration-resource" };
  const link = { ...op, scope: next, attempt: "next-attempt", edge: "current-registration-demand", role: "required" };
  let reusedAttach, reusedKeep;
  if (reusedRegistration) {
    const acquired = { ...link, ...historicalA4, edge: "current-retained-registration-demand",
      ...(reusedRegistration === "wrong-resource" ? { resource: "different-registration-resource" } : {}) };
    reusedAttach = v.write(122, "opening-link", { ...acquired, phase: "attach" });
    reusedKeep = v.write(122, "opening-link", { ...acquired, phase: "retain" });
  }
  if (!held) v.write(122, "opening-op", { ...op, phase: "start" });
  const attach = v.write(123, "opening-link", { ...link, phase: "attach" });
  if (held) v.write(124, "opening-op", { ...op, phase: "milestone", mark: "branch-selected", reason: "already-held" });
  v.write(125, "opening-op", { ...op, phase: "end", outcome: "success" });
  const satisfied = v.write(126, "opening-link", { ...link, phase: "satisfy" });
  const cut = v.write(127, "opening-cut", { scope: next, attempt: link.attempt, kind: "early", originAt });
  let secondAttach, secondSatisfied;
  if (second) {
    const other = { row: "A4", op: "second-registration", resource: "second-registration-resource" };
    const otherLink = { ...link, ...other, edge: "second-registration-demand", ...(second === "attempt" ? { attempt: "different-attempt" } : {}) };
    if (second === "fresh") v.write(128, "opening-op", { ...other, phase: "start" });
    secondAttach = v.write(129, "opening-link", { ...otherLink, phase: "attach" });
    if (second !== "fresh") v.write(130, "opening-op", { ...other, phase: "milestone", mark: "branch-selected", reason: "already-held" });
    v.write(131, "opening-op", { ...other, phase: "end", outcome: "success" });
    secondSatisfied = v.write(132, "opening-link", { ...otherLink, phase: "satisfy" });
  }
  v.write(150, "action", { page: next.page, action: next.action, revision: 1, phase: "end", originAt, endedAt: 150, outcome: "success" });
  v.close();
  return { v, selection, parsed, kept, identity, attach, satisfied, cut, secondAttach, secondSatisfied, reusedAttach, reusedKeep };
}
test("R6 current already-held A4 for exact same selected source and file does not require another A1 parse", R6_HELD_SOURCE, () => {
  const t = heldSourceAcrossActions();
  const result = evaluate(t.v.rows, t.selection);
  assert.equal(result.graph.openingDemand([{ owner: t.kept.incarnation, sequence: t.kept.sequence }]), "retained");
  assert.equal(result.graph.operationFacts([{ owner: t.attach.incarnation, sequence: t.attach.sequence }]).disposition, "held");
  assert.ok(!result.diagnostics.some(row => row.code === "missing-operation" && row.row === "A1" && row.identity?.action === t.selection.action));
  const current = result.operations.find(row => row.key === "A1" && row.identity.action === t.selection.action);
  assert.ok(current && (current.applicability === "excluded" || current.state === "cached"));
  for (const witness of [t.parsed, t.kept, t.identity, t.satisfied]) assert.ok(current.evidence.some(loc => seen(loc, witness)));
  assert.deepEqual([current.work, current.service], [null, null]);
  const repeated = heldSourceAcrossActions({ second: "equivalent" });
  const early = evaluate(repeated.v.rows.filter(row => row.sequence <= repeated.cut.sequence), repeated.selection, true);
  assert.ok(early.operations.some(row => row.key === "A1" && row.identity.action === repeated.selection.action && (row.applicability === "excluded" || row.state === "cached")));
  const both = evaluate(repeated.v.rows, repeated.selection);
  for (const member of [repeated.attach, repeated.secondAttach]) assert.equal(both.graph.operationFacts([{ owner: member.incarnation, sequence: member.sequence }]).disposition, "held");
  assert.ok(!both.diagnostics.some(row => row.code === "missing-operation" && row.row === "A1" && row.identity?.action === repeated.selection.action));
  const equivalent = both.operations.find(row => row.key === "A1" && row.identity.action === repeated.selection.action);
  assert.ok(equivalent && (equivalent.applicability === "excluded" || equivalent.state === "cached"));
  for (const member of [repeated.parsed, repeated.kept, repeated.identity, ...repeated.v.rows.filter(row => ["current-registration", "second-registration"].includes(row.op))]) assert.ok(equivalent.evidence.some(loc => seen(loc, member)), member.op + ":" + member.phase);
  assert.deepEqual([equivalent.work, equivalent.service], [null, null]);
  const mixed = heldSourceAcrossActions({ reusedRegistration: "accepted", second: "equivalent" });
  const joined = evaluate(mixed.v.rows, mixed.selection);
  assert.equal(joined.graph.openingDemand([{ owner: mixed.reusedKeep.incarnation, sequence: mixed.reusedKeep.sequence }]), "retained");
  assert.ok(!joined.diagnostics.some(row => row.code === "missing-operation" && row.row === "A1" && row.identity?.action === mixed.selection.action));
  const heldA1 = joined.operations.find(row => row.key === "A1" && row.identity.action === mixed.selection.action);
  assert.ok(heldA1 && (heldA1.applicability === "excluded" || heldA1.state === "cached"));
  for (const member of [mixed.parsed, mixed.kept, mixed.identity, ...mixed.v.rows.filter(row => ["historical-registration", "current-registration", "second-registration"].includes(row.op))]) assert.ok(heldA1.evidence.some(loc => seen(loc, member)), member.op + ":" + member.phase);
  assert.deepEqual([heldA1.work, heldA1.service], [null, null]);
  const invalid = heldSourceAcrossActions({ reusedRegistration: "wrong-resource", second: "equivalent" });
  const rejected = evaluate(invalid.v.rows, invalid.selection);
  assert.notEqual(rejected.graph.openingDemand([{ owner: invalid.reusedKeep.incarnation, sequence: invalid.reusedKeep.sequence }]), "retained");
  assert.ok(rejected.diagnostics.some(row => row.row === "A1" && row.code === "missing-operation"));
  for (const options of [{ changeFile: true }, { changeSource: true }, { retain: false }, { held: false }, { second: "fresh" }, { second: "attempt" }]) {
    const other = heldSourceAcrossActions(options), negative = evaluate(other.v.rows, other.selection);
    assert.ok(negative.diagnostics.some(row => row.row === "A1" && row.code === "missing-operation"), JSON.stringify(options));
  }
});
