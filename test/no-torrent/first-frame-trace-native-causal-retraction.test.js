import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { reconstructOpeningCut } from "../../contract/opening-trace-replay.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { focusedEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const versions = { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null };
const seen = (evidence, record) => evidence.some(loc => loc.owner === record.incarnation && loc.sequence === record.sequence);
function tape({ conflict, phase = "attach" } = {}) {
  const v = viewer("retraction-page");
  const { page, action, consumer } = v.scope;
  const first = { page, action, consumer, revision: 1, generation: 1 };
  const next = { ...first, revision: 2, generation: 2 };
  const op = { row: "A4", op: "connection", resource: "connection-life" };
  const old = { ...op, scope: first, attempt: "old-attempt", edge: "old-demand", request: "old-request" };
  const current = { ...op, scope: next, attempt: "current-attempt", edge: "current-demand", request: "current-request" };
  v.write(110, "opening-op", { ...op, phase: "start" });
  v.write(110, "opening-link", { ...old, phase: "attach" });
  const end = v.write(120, "opening-op", { ...op, phase: "end", outcome: "success" });
  v.write(120, "opening-link", { ...old, phase: "satisfy" });
  v.write(130, "action", { ...v.intent, revision: 2, phase: "revise" });
  const attach = v.write(131, "opening-link", { ...current, phase: "attach" });
  const foreign = conflict ? v.write(132, "opening-link", { ...current, ...conflict(current), phase }) : null;
  const foreignRetain = conflict && phase === "attach" ?
    v.write(132.5, "opening-link", { ...current, ...conflict(current), phase: "retain", reason: "already-held" }) : null;
  const keep = v.write(133, "opening-link", { ...current, phase: "retain", reason: "already-held" });
  const cut = v.write(134, "opening-cut", { scope: next, attempt: current.attempt, kind: "early", originAt: v.origin });
  const detach = conflict ? null : v.write(135, "opening-link", { ...current, phase: "detach" });
  const later = v.write(136, "opening-cut", { scope: next, attempt: current.attempt, kind: "early", originAt: v.origin });
  v.end(150, "failed", { revision: 2 });
  v.close();
  return { v, current, end, attach, foreign, foreignRetain, keep, cut, detach, later };
}
function inspect(t, cut, prospective = true) {
  const rows = prospective ? t.v.rows.filter(row => row.sequence <= cut.sequence) : t.v.rows;
  const input = rows.map((record, line) => {
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    return { record, source: { role: "browser", line: line + 1, owner: record.incarnation, sequence: record.sequence } };
  });
  const lifecycle = actionLifecycle(input, t.v.selected, { prospective });
  const graph = buildPhysical(input, { scope: lifecycle.scope, prospective, audit: true });
  const operations = projectOperations(input, t.v.selected, lifecycle, graph, focusedEvidence(input, t.v.selected),
    { producerVersions: versions, audit: true }).operations.filter(op => op.key === "A4" && op.identity.revision === 2);
  const physical = graph.physical.jobs.find(job => job.job === t.current.op);
  return { physical, operations, diagnostics: graph.diagnostics };
}
function proof(t, cut) {
  return reconstructOpeningCut(t.v.rows, { page: t.v.scope.page, action: t.v.scope.action,
    revision: 2, attempt: t.current.attempt, kind: "early", sequence: cut.sequence, expectedAtomIds: ["A4"] });
}
function demand(check, t) {
  return check.physical.demandHistory.find(row => seen(row.evidence, t.attach));
}
const cached = check => check.operations.some(op => op.state === "cached");

test("exact retained demand retracts on detach without rewriting earlier cut or physical work", { timeout: 10000 }, () => {
  const t = tape();
  assert.equal(proof(t, t.cut).rows.A4.state, "held");
  const withdrawn = proof(t, t.later).rows.A4;
  assert.deepEqual([withdrawn.state, withdrawn.reason], ["unknown", "not-observed"]);
  const witness = withdrawn.operations.find(op => op.op === t.current.op);
  assert.ok([t.attach, t.keep, t.detach].every(record => witness.records.some(row => row.sequence === record.sequence)));
  const prior = inspect(t, t.cut);
  assert.ok(cached(prior));
  assert.ok(seen(demand(prior, t).evidence, t.keep));
  for (const [cut, prospective] of [[t.later, true], [t.later, false]]) {
    const after = inspect(t, cut, prospective);
    assert.ok(!cached(after), JSON.stringify(after.operations));
    assert.ok(after.operations.some(op => op.state === "cancelled"));
    assert.deepEqual(after.physical.intervals, prior.physical.intervals);
    assert.equal(after.physical.state, "completed");
    assert.ok(seen(after.physical.evidence, t.end));
    const history = demand(after, t);
    assert.ok(history && seen(history.evidence, t.keep) && seen(history.evidence, t.detach));
    assert.ok(!after.physical.dependants.some(identity => identity.revision === 2));
    assert.ok(after.operations.every(op => op.service === null && op.work === null));
  }
  assert.deepEqual(inspect(t, t.cut), prior);
});

test("a conflicting edge identity cannot replace accepted pending demand or authorize retention", { timeout: 10000 }, () => {
  const variants = [
    { conflict: () => ({ attempt: "foreign-attempt" }) },
    { conflict: () => ({ request: "foreign-request" }) },
    { conflict: current => ({ scope: { ...current.scope, revision: 1, generation: 1 } }) },
    { conflict: () => ({ attempt: "foreign-attempt" }), phase: "detach" },
    { conflict: () => ({ request: "foreign-request" }), phase: "satisfy" }
  ];
  const tapes = variants.map(options => tape(options));
  for (const t of tapes) {
    for (const record of t.v.rows) assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    const contract = proof(t, t.cut);
    assert.notEqual(contract.rows.A4.state, "held");
  }
  for (const t of tapes) {
    const before = inspect(t, t.attach);
    const pending = demand(before, t);
    assert.ok(!cached(before));
    assert.ok(!cached(inspect(t, t.cut)), "conflicting edge ID cannot certify cache at later cut");
    if (t.foreignRetain) assert.ok(!cached(inspect(t, t.foreignRetain)), "foreign attachment cannot authorize its own retention");
    const after = inspect(t, t.foreign);
    const accepted = demand(after, t);
    if (pending) assert.deepEqual(accepted, pending, "foreign record must not mutate accepted pending demand");
    assert.ok(!cached(after));
    const final = inspect(t, t.cut);
    const currentHistory = final.physical.demandHistory.filter(row => row.identity.revision === 2);
    assert.ok(currentHistory.every(row => row.identity.attempt === t.current.attempt &&
      row.identity.request === t.current.request && seen(row.evidence, t.attach) && !seen(row.evidence, t.foreign)),
      JSON.stringify(currentHistory));
    assert.ok(final.physical.demandHistory.every(row => !seen(row.evidence, t.foreign) &&
      (!t.foreignRetain || !seen(row.evidence, t.foreignRetain))), "foreign edge cannot become physical demand history");
  }
});
