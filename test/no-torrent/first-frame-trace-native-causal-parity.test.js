import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { reconstructDeliveryCut } from "../../contract/delivery-trace-replay.js";
import { reconstructOpeningCut } from "../../contract/opening-trace-replay.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { focusedEvidence } from "../../scripts/first-frame-trace/evidence.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { point, transferParse, viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const timeout = 10000;
const versions = { proxy: "2.123.4", contract: "0.18.1", server: "0.79.7", addon: null };
const slot = row => JSON.stringify([row.incarnation, row.sequence]);
const seen = (evidence, row) => evidence.some(loc => loc.owner === row.incarnation && loc.sequence === row.sequence);
const edged = (model, from, to) => model.physical.edges.find(edge => edge.kind === "dependency" && edge.from === slot(from) && edge.to === slot(to));
const errorsAt = (model, row) => model.diagnostics.filter(finding => finding.source && seen([finding.source], row));
const rowsOf = tape => [...tape.browser, ...(tape.proxy ?? [])];
function entries(rows) {
  const roleLines = new Map();
  return rows.map(record => {
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    const role = record.producer === "worker" ? "proxy" : record.producer;
    const line = (roleLines.get(role) ?? 0) + 1;
    roleLines.set(role, line);
    return { record, source: { role, line, owner: record.incarnation, sequence: record.sequence } };
  });
}
function model(rows, selected, prospective = false) {
  const input = entries(rows);
  const lifecycle = actionLifecycle(input, selected, { prospective });
  const graph = buildPhysical(input, { scope: lifecycle.scope, prospective, audit: true });
  const focused = focusedEvidence(input, selected);
  const operations = projectOperations(input, selected, lifecycle, graph, focused, { producerVersions: versions, audit: true });
  return { ...graph, operations: operations.operations, operationDiagnostics: operations.diagnostics };
}
function changed(rows, target, patch) {
  return rows.map(row => row === target ? { ...row, ...patch } : row);
}
function remove(rows, target) {
  return rows.filter(row => row !== target);
}

function nativeParse() {
  const tape = transferParse({ seek: true });
  const body = tape.browser.find(row => row.kind === "body-validated" && row.row === "B7.v");
  assert.ok(body && body.attempt === 2);
  tape.parse.predecessor = point(body);
  delete tape.parse.attempt;
  delete tape.parsed.attempt;
  delete tape.parsed.predecessor;
  const cut = tape.browser.find(row => row.event === "delivery-cut" && row.kind === "parsed");
  return { ...tape, body, cut, rows: rowsOf(tape) };
}

test("native omitted parse attempt and absent result pointer bind only the exact uniquely witnessed body and dispatch", { timeout }, () => {
  const tape = nativeParse();
  const proof = reconstructDeliveryCut(tape.rows, { ...tape.cut.scope, cut: tape.cut.cut });
  const parsed = proof.rows["B8.v"].operations.find(op => op.op === tape.parsed.op);
  assert.equal(parsed?.state, "completed");
  assert.ok(seen(parsed.evidence, tape.parse) && seen(parsed.evidence, tape.parsed) && seen(parsed.predecessors, tape.body),
    "released contract retains the exact native body, dispatch and outcome");
  const check = rows => model(rows, tape.v.selected);
  const controls = [
    ["wrong request", changed(tape.rows, tape.parse, { request: "other-request" })],
    ["wrong explicit attempt", changed(tape.rows, tape.parse, { attempt: 9 })],
    ["wrong scope", changed(tape.rows, tape.parse, { scope: { ...tape.parse.scope, revision: 3 } })],
    ["wrong chunk", changed(tape.rows, tape.parsed, { chunk: "other-chunk" })],
    ["missing body", remove(tape.rows, tape.body)],
    ["wrong result pointer", changed(tape.rows, tape.parsed, { predecessor: point(tape.body) })]
  ];
  for (const [label, rows] of controls) assert.ok(!edged(check(rows), tape.parse, tape.parsed), label);
  const exact = check(tape.rows);
  const bodyEdge = edged(exact, tape.body, tape.parse);
  const resultEdge = edged(exact, tape.parse, tape.parsed);
  assert.ok(bodyEdge && seen(bodyEdge.evidence, tape.body) && seen(bodyEdge.evidence, tape.parse));
  assert.ok(resultEdge && seen(resultEdge.evidence, tape.parse) && seen(resultEdge.evidence, tape.parsed));
  assert.ok(!errorsAt(exact, tape.parsed).some(row => row.code === "missing-dependency"));
  const prefix = check(tape.rows.filter(row => row.incarnation !== tape.parsed.incarnation || row.sequence < tape.parsed.sequence));
  assert.ok(!edged(prefix, tape.parse, tape.parsed));
  const duplicate = { ...tape.parse, sequence: tape.parsed.sequence, at: tape.parse.at };
  const laterResult = { ...tape.parsed, sequence: tape.parsed.sequence + 1 };
  const ambiguous = tape.rows.filter(row => row.incarnation !== tape.parsed.incarnation || row.sequence < tape.parsed.sequence)
    .concat([duplicate, laterResult]);
  assert.ok(!edged(check(ambiguous), tape.parse, laterResult), "two exact earlier dispatches are ambiguous");
});

function bufferTape({ retire = false, change = {} } = {}) {
  const v = viewer("buffer-lifetime-page", { kind: "seek", setup: { route: "hls", seek: "unbuffered" } });
  const scope = v.scope;
  const physical = { player: "player", selection: "selection", buffer: "native-buffer", trackType: "audio" };
  const created = v.edge(110, "B9", "native-create", "buffer-created", "end", { ...physical, outcome: "success" });
  const next = { ...scope, revision: 2, generation: 2, seekId: "next-seek" };
  v.write(120, "action", { ...v.intent, revision: 2, phase: "revise" });
  if (retire) v.edge(121, "B9", "retired-buffer", "buffer-retired", "end", { scope: next, ...physical, outcome: "success" });
  const attached = v.edge(130, "B9", "new-member", "buffer-attached", "end",
    { scope: next, ...physical, item: "new-item", stream: "alt-audio", track: "audio-track", outcome: "success", predecessor: point(created), ...change });
  const cut = v.write(131, "delivery-cut", { scope: next, cut: "current-buffer", kind: "buffer-observed",
    originAt: v.origin, op: attached.op, item: attached.item, player: attached.player, selection: attached.selection });
  v.end(150, "failed", { revision: 2 });
  v.close();
  return { v, created, attached, cut, rows: v.rows };
}

test("ordinary native buffer membership crosses revision only with its witnessed live physical lifetime", { timeout }, () => {
  const tape = bufferTape();
  const proof = reconstructDeliveryCut(tape.rows, { ...tape.cut.scope, cut: tape.cut.cut });
  const membership = proof.rows.B9.operations.find(op => op.op === tape.attached.op);
  assert.ok(membership?.predecessors.some(row => row.owner === tape.created.incarnation && row.sequence === tape.created.sequence));
  for (const options of [{ retire: true }, { change: { selection: "other-selection" } }, { change: { buffer: "other-buffer" } },
    { change: { trackType: "video" } }]) {
    const negative = bufferTape(options);
    assert.ok(!edged(model(negative.rows, negative.v.selected), negative.created, negative.attached));
  }
  assert.ok(!edged(model(remove(tape.rows, tape.created), tape.v.selected), tape.created, tape.attached));
  const result = model(tape.rows, tape.v.selected);
  const edge = edged(result, tape.created, tape.attached);
  assert.ok(edge && seen(edge.evidence, tape.created) && seen(edge.evidence, tape.attached));
  const attachment = result.physical.jobs.find(job => job.evidence.some(loc => seen([loc], tape.attached)));
  assert.equal(attachment?.work, null);
  assert.equal(attachment?.service, null);
  const retained = bufferTape({ change: { reason: "retained-page" } });
  assert.ok(!edged(model(retained.rows, retained.v.selected), retained.created, retained.attached),
    "bare creation cannot authorize current retained item");
});

function openingScope(v, revision = 1, generation = 1) {
  return { page: v.scope.page, action: v.scope.action, revision, generation, consumer: v.scope.consumer };
}

function routeTape({ direct = true, branch = true } = {}) {
  const v = viewer("route-page", { setup: { route: "webseed" } });
  const scope = openingScope(v);
  const attempt = "route-attempt";
  const bypass = { row: "A2.4.1", op: "unused-native-route", resource: "native-route" };
  const linked = { ...bypass, scope, attempt, edge: "route-demand" };
  if (branch) v.write(110, "opening-op", { ...bypass, phase: "milestone", mark: "branch-selected", reason: "route-not-used" });
  const end = v.write(111, "opening-op", { ...bypass, phase: "end", outcome: "success", reason: "route-not-used" });
  v.write(112, "opening-link", { ...linked, phase: "attach" });
  v.write(113, "opening-link", { ...linked, phase: "retain", reason: "already-held" });
  v.write(114, "opening-state", { ...bypass, scope, attempt, state: "inapplicable", reason: "route-not-used" });
  const chosen = { row: "Webseed", op: "chosen-route", resource: "direct-media" };
  const demand = { ...chosen, scope, attempt, edge: "selected-route", request: chosen.op };
  if (direct) {
    v.write(120, "opening-op", { ...chosen, phase: "start" });
    v.write(120, "opening-link", { ...demand, phase: "attach" });
    v.write(122, "opening-op", { ...chosen, phase: "end", outcome: "success" });
    v.write(122, "opening-link", { ...demand, phase: "satisfy" });
    v.write(123, "opening-witness", { ...chosen, scope, attempt, request: chosen.op, link: chosen.op, phase: "adopt" });
  }
  const cut = v.write(124, "opening-cut", { scope, attempt, originAt: v.origin, kind: "no-plan", link: chosen.op });
  v.end(150, "failed");
  v.close();
  return { v, end, cut, bypass, rows: v.rows };
}

test("an explicit selected-route no-work disposition is not an invalid lifecycle or fabricated completed service", { timeout }, () => {
  const tape = routeTape();
  const proof = reconstructOpeningCut(tape.rows, { page: tape.v.scope.page, action: tape.v.scope.action,
    revision: 1, attempt: tape.cut.attempt, kind: "no-plan", sequence: tape.cut.sequence, expectedAtomIds: ["A2.4.1", "Webseed"] });
  assert.equal(proof.rows["A2.4.1"].state, "inapplicable");
  for (const options of [{ direct: false }, { branch: false }]) entries(routeTape(options).rows);
  const result = model(tape.rows, tape.v.selected);
  const noWork = result.physical.jobs.find(job => job.job === tape.bypass.op);
  assert.ok(noWork);
  assert.deepEqual([noWork.intervals, noWork.work, noWork.service], [[], null, null]);
  assert.ok(!["completed", "executing"].includes(noWork.state));
  assert.ok(!errorsAt(result, tape.end).some(row => row.code === "invalid-order"));
  assert.ok(result.operations.some(op => op.key === "A2.4.1" && op.applicability === "excluded" && op.work === null && op.service === null));
  const beforeRoute = model(tape.rows.filter(row => row.sequence < tape.cut.sequence - 4), tape.v.selected, true);
  assert.ok(!beforeRoute.operations.some(op => op.key === "A2.4.1" && op.applicability === "excluded"),
    "future selected route cannot authorize prior skip");
  for (const options of [{ direct: false }, { branch: false }]) {
    const negative = routeTape(options);
    const checked = model(negative.rows, negative.v.selected);
    assert.ok(!checked.operations.some(op => op.key === "A2.4.1" && op.applicability === "excluded"));
    assert.ok(checked.operations.filter(op => op.key === "A2.4.1").every(op => op.service === null));
  }
});

function retainTape({ retained = true, priorOutcome = "success", stale = false, row = "A4", second = null } = {}) {
  const v = viewer("retain-page", row === "A2" ? { setup: { route: "hls", connection: "reused", source: "retained" } } : {});
  const first = openingScope(v);
  const next = openingScope(v, 2, 2);
  const op = { row, op: "connection", resource: "connection-life" };
  const old = { ...op, scope: first, attempt: "old-attempt", edge: "old-demand" };
  const current = { ...op, scope: next, attempt: "new-attempt", edge: "new-demand" };
  v.write(110, "opening-op", { ...op, phase: "start" });
  v.write(110, "opening-link", { ...old, phase: "attach" });
  v.write(120, "opening-op", { ...op, phase: "end", outcome: priorOutcome });
  v.write(120, "opening-link", { ...old, phase: priorOutcome === "success" ? "satisfy" : "detach" });
  v.write(130, "action", { ...v.intent, revision: 2, phase: "revise" });
  const attach = second ? null : v.write(131, "opening-link", { ...current, phase: "attach" });
  const keep = retained ? v.write(132, "opening-link", { ...current, ...(stale ? { attempt: "wrong-attempt" } : {}), phase: "retain", reason: "already-held" }) : null;
  const cut = v.write(133, "opening-cut", { scope: next, attempt: current.attempt, kind: "early", originAt: v.origin });
  let otherKeep;
  if (second) {
    const other = { ...current, edge: "second-demand", ...(second === "attempt" ? { attempt: "different-attempt" } : {}),
      ...(second === "invalid" ? { resource: "unacquired-connection-life" } : {}) };
    otherKeep = v.write(135, "opening-link", { ...other, phase: "retain", reason: "already-held" });
  }
  v.end(150, row === "A2" ? "success" : "failed", { revision: 2 });
  v.close();
  return { v, op, attach, keep, otherKeep, cut, rows: v.rows };
}

test("post-completion attach then exact retain establishes a distinct cached demand without new physical work", { timeout }, () => {
  const tape = retainTape();
  const proof = reconstructOpeningCut(tape.rows, { page: tape.v.scope.page, action: tape.v.scope.action,
    revision: 2, attempt: tape.cut.attempt, kind: "early", sequence: tape.cut.sequence, expectedAtomIds: ["A4"] });
  assert.equal(proof.rows.A4.state, "held");
  const proofOperation = proof.rows.A4.operations.find(op => op.op === tape.op.op);
  assert.ok(proofOperation?.records.some(row => row.sequence === tape.attach.sequence) &&
    proofOperation.records.some(row => row.sequence === tape.keep.sequence), "contract sees distinct current retained demand");
  for (const options of [{ retained: false }, { priorOutcome: "failed" }, { stale: true }]) entries(retainTape(options).rows);
  const checked = model(tape.rows, tape.v.selected);
  const physical = checked.physical.jobs.find(job => job.job === tape.op.op);
  const current = physical.demandHistory.find(demand => demand.identity.revision === 2);
  assert.ok(current && seen(current.evidence, tape.attach) && seen(current.evidence, tape.keep));
  assert.ok(!errorsAt(checked, tape.attach).some(row => row.code === "invalid-order"));
  assert.ok(!errorsAt(checked, tape.keep).some(row => row.code === "invalid-order"));
  assert.deepEqual(physical.intervals.map(span => [span.start, span.end]), [[110, 120]]);
  assert.ok(checked.operations.some(op => op.key === "A4" && op.identity.revision === 2 && op.state === "cached" && op.service === null));
  const pending = model(tape.rows.filter(row => row.sequence < tape.keep.sequence), tape.v.selected, true);
  assert.ok(!pending.operations.some(op => op.key === "A4" && op.identity.revision === 2 && op.state === "cached"),
    "post-completion attach alone has no future retain authority");
  for (const options of [{ retained: false }, { priorOutcome: "failed" }, { stale: true }]) {
    const negative = retainTape(options);
    const result = model(negative.rows, negative.v.selected);
    assert.ok(!result.operations.some(op => op.key === "A4" && op.identity.revision === 2 && op.state === "cached"));
  }
});

function terminalTape({ lateEnd = true, lateSatisfy = true, required = false } = {}) {
  const v = viewer("terminal-page");
  const op = { job: "request", process: "request", resource: "request-transport" };
  const link = { job: op.job, jobOwner: v.incarnation, page: v.scope.page, action: v.scope.action, revision: 1 };
  v.write(110, "job", { ...op, phase: "start" });
  v.write(110, "dependency", { ...link, phase: "attach" });
  const end = lateEnd ? null : v.write(120, "job", { ...op, phase: "end", outcome: "success" });
  const before = !lateSatisfy ? v.write(121, "dependency", { ...link, phase: "satisfy" }) : null;
  if (required) v.write(125, "identity", { page: v.scope.page, action: v.scope.action, revision: 1, request: op.job });
  const terminal = v.end(130);
  const completed = end ?? v.write(140, "job", { ...op, phase: "end", outcome: "success" });
  const satisfied = before ?? v.write(141, "dependency", { ...link, phase: "satisfy" });
  v.close();
  return { v, completed, terminal, satisfied, rows: v.rows };
}

test("post-terminal owner-local work and late-only satisfaction never manufacture a backward causal path", { timeout }, () => {
  const early = terminalTape({ lateEnd: false, lateSatisfy: false, required: true });
  const edge = edged(model(early.rows, early.v.selected), early.completed, early.terminal);
  assert.ok(edge && seen(edge.evidence, early.satisfied));
  const late = terminalTape();
  const checked = model(late.rows, late.v.selected);
  assert.ok(checked.physical.jobs.some(job => job.job === "request" && job.state === "completed" &&
    seen(job.evidence, late.completed) && seen(job.evidence, late.satisfied)));
  assert.ok(!edged(checked, late.completed, late.terminal));
  assert.ok(!errorsAt(checked, late.satisfied).some(row => row.code === "invalid-order" && row.edge?.to === slot(late.terminal)));
  const lateOnly = terminalTape({ lateEnd: false, lateSatisfy: true });
  assert.ok(!edged(model(lateOnly.rows, lateOnly.v.selected), lateOnly.completed, lateOnly.terminal));
  const contradicted = terminalTape({ lateEnd: true, lateSatisfy: false, required: true });
  const uncertain = model(contradicted.rows, contradicted.v.selected);
  assert.ok(!edged(uncertain, contradicted.completed, contradicted.terminal));
  assert.ok(errorsAt(uncertain, contradicted.satisfied).some(row => ["missing-dependency", "invalid-order"].includes(row.code)),
    "independently witnessed impossible earlier satisfy remains a real diagnostic");
});

const R6_RETAIN = { timeout };
test("R6 exact acquired retained A2 transport satisfies current required connection without duplicate acquisition", R6_RETAIN, () => {
  const t = retainTape({ row: "A2" });
  const run = (fixture, rows = fixture.rows, prospective = false) => {
    const input = entries(rows), life = actionLifecycle(input, fixture.v.selected, { prospective });
    const graph = buildPhysical(input, { scope: life.scope, prospective, audit: true });
    const result = projectOperations(input, fixture.v.selected, life, graph, focusedEvidence(input, fixture.v.selected),
      { producerVersions: { ...versions, contract: "0.23.0" }, audit: true });
    return { ...result, graph };
  };
  const checked = run(t);
  assert.equal(checked.graph.openingDemand([{ owner: t.keep.incarnation, sequence: t.keep.sequence }]), "retained");
  assert.ok(!checked.diagnostics.some(row => row.code === "missing-operation" && row.row === "A2" && row.identity?.revision === 2));
  const current = checked.operations.find(row => row.key === "A2" && row.identity.revision === 2 && seen(row.evidence, t.keep));
  assert.equal(current?.state, "cached"); assert.equal(current.applicability, "required");
  assert.deepEqual([current.work, current.service], [null, null]);
  const original = t.rows.find(row => row.row === "A2" && row.event === "opening-op" && row.phase === "end");
  assert.ok(seen(current.evidence, original));
  const repeated = retainTape({ row: "A2", second: "equivalent" });
  const firstOnly = run(repeated, repeated.rows.filter(row => row.sequence <= repeated.cut.sequence), true);
  assert.ok(firstOnly.operations.some(row => row.key === "A2" && row.identity.revision === 2 && row.state === "cached" && seen(row.evidence, repeated.keep)));
  const both = run(repeated);
  for (const member of [repeated.keep, repeated.otherKeep]) assert.equal(both.graph.openingDemand([{ owner: member.incarnation, sequence: member.sequence }]), "retained");
  assert.ok(!both.diagnostics.some(row => row.code === "missing-operation" && row.row === "A2" && row.identity?.revision === 2));
  const equivalent = both.operations.filter(row => row.key === "A2" && row.identity.revision === 2 && row.state === "cached");
  for (const member of [repeated.keep, repeated.otherKeep, ...repeated.rows.filter(row => row.event === "opening-op" && row.op === repeated.op.op)]) assert.ok(equivalent.some(row => seen(row.evidence, member)));
  assert.ok(equivalent.length && equivalent.every(row => row.work === null && row.service === null));
  for (const second of ["attempt", "invalid"]) {
    const other = retainTape({ row: "A2", second }), negative = run(other);
    if (second === "invalid") assert.notEqual(negative.graph.openingDemand([{ owner: other.otherKeep.incarnation, sequence: other.otherKeep.sequence }]), "retained");
    assert.ok(negative.diagnostics.some(row => row.code === "missing-operation" && row.row === "A2" && row.identity?.revision === 2), second);
  }
  const before = run(t, t.rows.filter(row => row.sequence < t.keep.sequence), true);
  assert.ok(!before.operations.some(row => row.key === "A2" && row.identity.revision === 2 && row.state === "cached"));
  for (const options of [{ retained: false }, { priorOutcome: "failed" }, { stale: true }]) {
    const other = retainTape({ row: "A2", ...options }), negative = run(other);
    assert.ok(!negative.operations.some(row => row.key === "A2" && row.identity.revision === 2 && row.state === "cached"), JSON.stringify(options));
    if (other.keep) assert.notEqual(negative.graph.openingDemand([{ owner: other.keep.incarnation, sequence: other.keep.sequence }]), "retained");
  }
});
