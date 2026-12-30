import assert from "node:assert/strict";
import { test } from "node:test";
import { reconstructOpeningCut, validateActualTrace } from "../../contract/envelope.js";

const scope = Object.freeze({ page: "page", action: "opening", revision: 1, consumer: "viewer", generation: 2 });
const registrationScope = Object.freeze({ ...scope, revision: 0 });
const attempt = "opening-attempt";
const registrationRequest = "registration-request";
const statsRequest = "stats-request";
const planRequest = "plan-request";
const reason = "seek-not-adopted-at-intake";
const workerRows = ["W2", "W3", "W4", "W5"];
const fileRows = ["P2", "P3", "P4", "P4.1", "P5", "X1"];

const event = (event, fields) => ({ event, ...fields });
function stream(producer, incarnation, firstAt, events) {
  return [event("stream", { phase: "begin" }), ...events].map((fields, i) => ({ version: 2, producer, incarnation,
    sequence: i + 1, at: firstAt + i, ...fields }));
}
const browser = events => stream("browser", scope.page, 100, events);
const proxy = events => stream("proxy", "proxy-incarnation", 4000, events);
const actionOrigin = value => [
  event("input", { page: value.page, input: "gesture", kind: "open", phase: "begin", originAt: 100 }),
  event("action", { page: value.page, action: value.action, revision: value.revision, phase: "begin", originAt: 100 }),
  event("identity", { page: value.page, action: value.action, revision: value.revision, input: "gesture" })
];
const mark = (kind, value, request) => event("opening-cut", { kind, scope: value, originAt: 100, attempt,
  ...(request === undefined ? {} : { request, link: request }) });
const operation = (row, op) => ({ row, op, resource: `${op}-resource` });
const op = (operation, phase, fields = {}) => event("opening-op", { ...operation, phase, ...fields });
const edge = (operation, request, phase, value = scope, fields = {}) => event("opening-link", {
  ...operation, edge: `${operation.op}-edge`, phase, scope: value, request, attempt, ...fields
});
const wire = (row, phase, request, value = scope, fields = {}) => event("opening-witness", {
  row, phase, scope: value, request, link: request, ...fields
});

const registration = operation("A4", "source-registration");
function registrationTape({ active = true, dispatch = true, retire = false, edgeScope = registrationScope, witness = registration } = {}) {
  return browser([...actionOrigin(registrationScope), mark("intent", registrationScope),
    ...(active ? [op(registration, "demand"), edge(registration, registrationRequest, "attach", edgeScope),
      ...(dispatch ? [op(registration, "dispatch")] : []),
      ...(retire ? [op(registration, "discard", { outcome: "cancelled" }), edge(registration, registrationRequest, "detach", edgeScope)] : [])] : []),
    wire("A4", "send", registrationRequest, registrationScope, { ...witness, attempt }),
    mark("first-dispatch", registrationScope, registrationRequest),
    wire("A4", "receipt", registrationRequest, registrationScope, { ...registration, attempt })]);
}
const registrationIntake = proxy([wire("A4", "accept", registrationRequest, registrationScope, { resource: "registered-source" })]);

const plan = operation("A12", "opening-plan");
const wait = operation("PlanWait", "opening-plan-wait");
const stats = operation("A11", "download-stats");
function statsTape({ planDemand = true, planWait = true, waitRequest = planRequest, waitScope = scope,
  waitAttempt = attempt, replace = false, settled = false, progressKind = "first-progress", adoptAttempt = attempt } = {}) {
  return browser([...actionOrigin(scope),
    ...(planDemand ? [op(plan, "demand"), edge(plan, planRequest, "attach")] : []),
    ...(planWait ? [op(wait, "suspend"), edge(wait, waitRequest, "attach", waitScope, { attempt: waitAttempt })] : []),
    ...(replace ? [op(wait, "discard", { outcome: "cancelled" }), edge(wait, waitRequest, "detach", waitScope, { attempt: waitAttempt })] : []),
    ...(settled ? [op(plan, "end", { outcome: "success" }), edge(plan, planRequest, "satisfy")] : []),
    op(stats, "demand"), edge(stats, statsRequest, "attach"), op(stats, "dispatch"),
    wire("A11", "send", statsRequest, scope, { ...stats, attempt }), mark("first-dispatch", scope, statsRequest),
    ...(planDemand && !settled ? [op(plan, "dispatch"), wire("A12", "send", planRequest, scope, { ...plan, attempt })] : []),
    wire("A11", "receipt", statsRequest, scope, { ...stats, attempt }),
    wire("A11", "adopt", statsRequest, scope, { ...stats, attempt: adoptAttempt }),
    mark(progressKind, scope, statsRequest),
    ...(planDemand && !settled ? [wire("A12", "receipt", planRequest, scope, { ...plan, attempt }),
      wire("A12", "adopt", planRequest, scope, { ...plan, attempt })] : [])]);
}
const rejectedStats = (phase, fields = {}) => wire("P1", phase, statsRequest, scope, { reason, ...fields });
const intake = rejectedStats("reject");
const reply = rejectedStats("reject-reply");
const ordinaryStats = phase => wire("P1", phase, statsRequest, scope, { resource: "stats-source" });
const statsBracket = proxy([intake, reply]);
const selected = (page, owner, kind, expectedAtomIds) => {
  const marker = page.find(row => row.event === "opening-cut" && row.kind === kind);
  assert.ok(marker, `literal ${kind} fixture marker`);
  return reconstructOpeningCut([...page, ...owner], { page: marker.scope.page, action: marker.scope.action, revision: marker.scope.revision,
    attempt: marker.attempt, kind, sequence: marker.sequence, expectedAtomIds });
};
const facts = (result, side) => Object.values(result.rows).flatMap(row => row[side]);
const gap = (result, reason) => result.gaps.some(entry => entry.reason === reason);
const assertUnknown = (result, rows, reason) => {
  for (const id of rows) {
    const row = result.rows[id];
    assert.deepEqual([row.state, row.reason, row.operations], ["unknown", reason, []], id);
    assert.ok(row.browserFacts.every(fact => fact.producer === "browser"), `${id}: remote observations are not browser knowledge`);
    assert.ok([...row.ownerFacts, ...row.browserFacts].every(fact => fact.event !== "opening-work"), `${id}: no numeric work was made up`);
  }
};

function assertValidTape(...tapes) {
  for (const record of tapes.flat()) {
    assert.equal(validateActualTrace(record), null, `${record.producer} ${record.event} ${record.row ?? record.kind ?? record.phase}`);
  }
}

test("an intent proves time, but only current registration dispatch supports unknown worker snapshots", () => {
  const tape = registrationTape();
  assertValidTape(tape, registrationIntake);
  const origin = selected(tape, registrationIntake, "intent", workerRows);
  assert.equal(origin.cut.originAt, 100);
  assert.equal(origin.coverage, false, "intent is the input origin, not an observation of these worker rows");
  assertUnknown(origin, workerRows, "not-observed");
  const result = selected(tape, registrationIntake, "first-dispatch", workerRows);
  assert.equal(result.coverage, true, "actual scoped registration has started but gives no worker snapshot");
  assert.deepEqual(result.gaps, []);
  assertUnknown(result, workerRows, "no-snapshot");
  for (const options of [{ active: false }, { dispatch: false }, { retire: true },
    { edgeScope: { ...registrationScope, generation: 3 } }, { witness: operation("A4", "some-other-registration") }]) {
    const changed = registrationTape(options);
    assertValidTape(changed);
    const absent = selected(changed, registrationIntake, "first-dispatch", workerRows);
    assert.equal(absent.coverage, false, JSON.stringify(options));
    assertUnknown(absent, workerRows, "not-observed");
  }
  const noIntake = selected(tape, [], "first-dispatch", workerRows);
  assert.equal(noIntake.coverage, false, "the local operation cannot manufacture a missing proxy intake");
  assert.ok(gap(noIntake, "missing-bracket"));
});

test("selected stats dispatch admits exact intake without importing its future reply", () => {
  const page = statsTape();
  assertValidTape(page);
  const result = selected(page, statsBracket, "first-dispatch", fileRows);
  assert.equal(result.coverage, true, "exact stats intake and same-request pending plan explain the six file rows");
  assert.deepEqual(result.gaps, []);
  assertUnknown(result, fileRows, "dependency-pending");
  assert.ok(facts(result, "ownerFacts").some(row => row.producer === "proxy" && row.phase === "reject" && row.request === statsRequest));
  assert.ok(facts(result, "ownerFacts").every(row => row.phase !== "reject-reply"));
  assert.deepEqual(selected(page, proxy([intake]), "first-dispatch", fileRows), result,
    "a first-dispatch cut cannot depend on a reply even when the full tape contains one");
  for (const invalid of [[], proxy([reply]), proxy([intake, intake, reply]),
    proxy([rejectedStats("reject", { scope: { ...scope, generation: 3 } })]), proxy([rejectedStats("reject", { row: "P3" })]),
    proxy([intake, ordinaryStats("accept")])]) {
    const missing = selected(page, invalid, "first-dispatch", fileRows);
    assert.equal(missing.coverage, false, "a missing, unrelated or contradictory proxy intake cannot certify dispatch");
    assert.ok(gap(missing, "missing-bracket") || gap(missing, "ambiguous-join"));
  }
});

test("selected first progress uses only the exact stats terminal and the current plan dependency", () => {
  const page = statsTape();
  assertValidTape(page);
  const result = selected(page, statsBracket, "first-progress", fileRows);
  assert.equal(result.coverage, true, "the exact successful stats bracket and pending plan account for every selected file row");
  assertUnknown(result, fileRows, "dependency-pending");
  assert.deepEqual(new Set(facts(result, "ownerFacts").filter(row => row.producer === "proxy").map(row => row.phase)),
    new Set(["reject", "reject-reply"]));
  const localOnly = selected(page, [], "first-progress", fileRows);
  assert.equal(localOnly.coverage, false, "local plan work cannot establish the missing selected proxy bracket");
  assert.ok(gap(localOnly, "missing-bracket"));
  assertUnknown(localOnly, fileRows, "dependency-pending");
  const wrongTerminal = fields => proxy([intake, rejectedStats("reject-reply", fields)]);
  for (const [label, invalid] of [
    ["missing intake", proxy([reply])], ["missing reply", proxy([intake])], ["duplicate reply", proxy([intake, reply, reply])],
    ["wrong row", wrongTerminal({ row: "P3" })], ["wrong request", wrongTerminal({ request: planRequest, link: planRequest })],
    ["wrong locator", wrongTerminal({ link: planRequest })], ["wrong owner", wrongTerminal({ producer: "worker" })],
    ["wrong stream", wrongTerminal({ incarnation: "other-proxy" })], ["wrong generation", wrongTerminal({ scope: { ...scope, generation: "2" } })],
    ["wrong consumer", wrongTerminal({ scope: { ...scope, consumer: "other-viewer" } })],
    ["wrong revision", wrongTerminal({ scope: { ...scope, revision: 2 } })],
    ["wrong epoch", proxy([rejectedStats("reject", { epoch: "a" }), rejectedStats("reject-reply", { epoch: "b" })])],
    ["contrary positive", proxy([intake, ordinaryStats("accept"), ordinaryStats("prepare"), reply])]
  ]) {
    assert.equal(selected(page, invalid, "first-progress", fileRows).coverage, false, label);
  }
  assert.equal(selected(statsTape({ adoptAttempt: "other-attempt" }), statsBracket, "first-progress", fileRows).coverage, false,
    "the selected attempt must actually adopt its reply");
  assert.equal(selected(statsTape({ progressKind: "plan" }), statsBracket, "plan", fileRows).coverage, false,
    "an A11 negative result must not act as a plan bracket");
  for (const options of [{ planDemand: false }, { planWait: false }, { waitRequest: "older-plan" },
    { waitScope: { ...scope, revision: 0 } }, { waitAttempt: "other-attempt" }, { replace: true }, { settled: true }]) {
    const without = statsTape(options);
    assertValidTape(without);
    const absent = selected(without, statsBracket, "first-progress", fileRows);
    assert.equal(absent.coverage, false, JSON.stringify(options));
    assertUnknown(absent, fileRows, "not-observed");
  }
});

test("actual current file work wins over the pending plan unknown while remaining rows stay unknown", () => {
    const read = operation("P2", "file-probe");
    const tape = proxy([ordinaryStats("accept"), op(read, "start"),
      event("opening-link", { ...read, edge: "proxy-file-edge", phase: "attach", scope, request: statsRequest }),
      op(read, "end", { outcome: "success" }),
      event("opening-link", { ...read, edge: "proxy-file-edge", phase: "satisfy", scope, request: statsRequest }), ordinaryStats("prepare")]);
    const page = statsTape();
    assertValidTape(page, tape);
    const result = selected(page, tape, "first-progress", fileRows);
    assert.equal(result.rows.P2.state, "completed", "the admitted exact owner shows actual file work");
    assert.equal(result.rows.P2.operations.length, 1);
    assert.equal(result.rows.P2.operations[0].op, read.op);
    assert.equal(result.coverage, true, "only the other rows need the pending plan unknown");
    assertUnknown(result, fileRows.slice(1), "dependency-pending");
  });

test("selected registration first-dispatch requires an A4 intake rather than another typed request", () => {
  const page = registrationTape();
  assert.equal(selected(page, registrationIntake, "first-dispatch", workerRows).coverage, true,
    "the same registration dispatch and exact A4 intake still certify its scoped unknowns");
  const wrongRow = proxy([wire("P1", "accept", registrationRequest, registrationScope, { resource: "registered-source" })]);
  assertValidTape(page, wrongRow);
  const result = selected(page, wrongRow, "first-dispatch", workerRows);
  assert.equal(result.coverage, false, "an exact P1 locator cannot replace the selected A4 intake");
  assert.ok(gap(result, "missing-bracket"));
  for (const id of workerRows) {
    assert.equal(result.rows[id].state, "unknown");
    assert.deepEqual(result.rows[id].operations, [], `${id}: no physical worker operation is certified`);
  }
});

function reverseOwnAttach(page, target, phase) {
  const marker = page.findIndex(row => row.event === "opening-op" && row.op === target.op && row.phase === phase);
  const link = page.findIndex(row => row.event === "opening-link" && row.op === target.op && row.phase === "attach");
  assert.ok(marker >= 0 && link > marker, `literal ${target.row} operation precedes its attach`);
  return page.map((row, i) => i === marker ? { ...page[link], sequence: row.sequence, at: row.at } :
    i === link ? { ...page[marker], sequence: row.sequence, at: row.at } : row);
}

for (const [label, reversed] of [["A12 demand", [plan]], ["PlanWait suspension", [wait]], ["both pending operations", [plan, wait]]]) {
  test(`pending plan evidence cannot use ${label} markers out of their own attachment order`, () => {
    const normal = statsTape();
    for (const kind of ["first-dispatch", "first-progress"]) {
      const control = selected(normal, statsBracket, kind, fileRows);
      assert.equal(control.coverage, true, `${kind}: correct own demand/suspend order`);
      assertUnknown(control, fileRows, "dependency-pending");
    }
    const changed = reversed.reduce((page, target) => reverseOwnAttach(page, target, target.row === "A12" ? "demand" : "suspend"), normal);
    assertValidTape(changed, statsBracket);
    const cuts = ["first-dispatch", "first-progress"].map(kind => selected(changed, statsBracket, kind, fileRows));
    for (const result of cuts) {
      assert.equal(result.coverage, false, `${result.cut.kind}: ${label} cannot be a pending proof after a reversed attachment`);
      assertUnknown(result, fileRows, "not-observed");
    }
  });
}

function planSend(page, change) {
  const record = page.find(row => row.event === "opening-witness" && row.row === "A12" && row.phase === "send");
  assert.ok(record, "literal pending A12 send exists");
  const replaced = page.flatMap(row => row === record ? change(row) : [row]);
  return replaced.map((row, i) => ({ ...row, sequence: i + 1 }));
}

for (const [label, change] of [["missing send", () => []], ["foreign attempt", row => [{ ...row, attempt: "other-attempt" }]]]) {
  test(`a dispatched A12 without its exact send cannot explain pending file work: ${label}`, () => {
    const normal = statsTape();
    const first = normal.find(row => row.event === "opening-cut" && row.kind === "first-dispatch");
    assert.ok(normal.filter(row => row.sequence < first.sequence).every(row => row.row !== "A12" ||
      row.phase !== "dispatch" && row.phase !== "send"), "the original first-dispatch literally predates plan dispatch");
    const early = selected(normal, statsBracket, "first-dispatch", fileRows);
    assert.equal(early.coverage, true, "a genuinely undispatched local plan demand needs no later send");
    assertUnknown(early, fileRows, "dependency-pending");
    const progress = selected(normal, statsBracket, "first-progress", fileRows);
    assert.equal(progress.coverage, true, "the later dispatched plan has its exact send");
    assertUnknown(progress, fileRows, "dependency-pending");
    const physicalMismatch = planSend(normal, row => [{ ...row, op: "other-plan", resource: "other-plan-resource" }]);
    assert.equal(selected(physicalMismatch, statsBracket, "first-progress", fileRows).coverage, false,
      "a merely matching request locator is not a physical A12 send");
    const changed = planSend(normal, change);
    assertValidTape(changed, statsBracket);
    const incomplete = selected(changed, statsBracket, "first-progress", fileRows);
    assert.equal(incomplete.coverage, false, `${label}: physical dispatch needs the same operation and attempt's actual send`);
    assertUnknown(incomplete, fileRows, "not-observed");
  });
}

test("a selected positive P3 plan rejects a contradictory P1 bracket only on the same locator", () => {
  const page = browser([...actionOrigin(scope), op(plan, "demand"), edge(plan, planRequest, "attach"), op(plan, "dispatch"),
    wire("A12", "send", planRequest, scope, { ...plan, attempt }),
    wire("A12", "receipt", planRequest, scope, { ...plan, attempt }),
    wire("A12", "adopt", planRequest, scope, { ...plan, attempt }), mark("plan", scope, planRequest)]);
  const read = operation("P3", "actual-plan-work");
  const planOwnerEdge = phase => event("opening-link", { ...read, phase, edge: "proxy-plan-edge", scope, request: planRequest });
  const opposite = (phase, request) => wire("P1", phase, request, scope, { reason });
  function owner(conflict) {
    return proxy([wire("P3", "accept", planRequest, scope, { resource: read.resource }),
      ...(conflict ? [opposite("reject", conflict)] : []),
      op(read, "start"), planOwnerEdge("attach"), op(read, "end", { outcome: "success" }), planOwnerEdge("satisfy"),
      ...(conflict ? [opposite("reject-reply", conflict)] : []),
      wire("P3", "prepare", planRequest, scope, { resource: read.resource })]);
  }
  for (const other of [undefined, "independent-stats-request"]) {
    const facts = owner(other);
    assertValidTape(page, facts);
    const control = selected(page, facts, "plan", ["P3"]);
    assert.equal(control.coverage, true, "genuine positive plan work remains independent of unrelated negative P1 locator");
    assert.equal(control.rows.P3.state, "completed");
    assert.equal(control.rows.P3.operations[0].op, read.op);
  }
  const contradictory = owner(planRequest);
  assertValidTape(contradictory);
  const result = selected(page, contradictory, "plan", ["P3"]);
  assert.equal(result.coverage, false, "a complete negative P1 pair on the exact selected plan locator contradicts its positive bracket");
  assert.ok(gap(result, "ambiguous-join"));
});

test("a registration cannot borrow an own demand marker emitted after its attachment", () => {
  const normal = registrationTape();
  const control = selected(normal, registrationIntake, "first-dispatch", workerRows);
  assert.equal(control.coverage, true, "the actual registration demand precedes its own scoped attach");
  assertUnknown(control, workerRows, "no-snapshot");
  const changed = reverseOwnAttach(normal, registration, "demand");
  assertValidTape(changed, registrationIntake);
  const result = selected(changed, registrationIntake, "first-dispatch", workerRows);
  assert.equal(result.coverage, false, "an A4 attachment cannot borrow its own later demand");
  assertUnknown(result, workerRows, "not-observed");
});

test("a pending plan's exact send must follow its own actual dispatch", () => {
  const normal = statsTape();
  assert.equal(selected(normal, statsBracket, "first-dispatch", fileRows).coverage, true,
    "an undispatched local plan remains sufficient at the earlier cut");
  assert.equal(selected(normal, statsBracket, "first-progress", fileRows).coverage, true,
    "a physically dispatched A12 is witnessed afterward at the later cut");
  const dispatch = normal.findIndex(row => row.event === "opening-op" && row.op === plan.op && row.phase === "dispatch");
  const send = normal.findIndex(row => row.event === "opening-witness" && row.op === plan.op && row.phase === "send");
  assert.ok(dispatch >= 0 && send > dispatch, "literal producer records dispatch before its exact send");
  const changed = normal.map((row, i) => i === dispatch ? { ...normal[send], sequence: row.sequence, at: row.at } :
    i === send ? { ...normal[dispatch], sequence: row.sequence, at: row.at } : row);
  assertValidTape(changed, statsBracket);
  const result = selected(changed, statsBracket, "first-progress", fileRows);
  assert.equal(result.coverage, false, "an A12 send preceding its physical dispatch cannot certify current pending work");
  assertUnknown(result, fileRows, "not-observed");
});

function reverseOrderedRecords(page, first, second) {
  assert.ok(first >= 0 && second > first, "literal control records have the required order");
  return page.map((row, i) => i === first ? { ...page[second], sequence: row.sequence, at: row.at } :
    i === second ? { ...page[first], sequence: row.sequence, at: row.at } : row);
}

test("a registration cannot physically dispatch before attaching its exact demand", () => {
  const normal = registrationTape();
  const control = selected(normal, registrationIntake, "first-dispatch", workerRows);
  assert.equal(control.coverage, true, "actual A4 dispatch follows its own attach");
  assertUnknown(control, workerRows, "no-snapshot");
  const link = normal.findIndex(row => row.event === "opening-link" && row.op === registration.op && row.phase === "attach");
  const dispatch = normal.findIndex(row => row.event === "opening-op" && row.op === registration.op && row.phase === "dispatch");
  const changed = reverseOrderedRecords(normal, link, dispatch);
  assertValidTape(changed, registrationIntake);
  const result = selected(changed, registrationIntake, "first-dispatch", workerRows);
  assert.equal(result.coverage, false, "an A4 dispatch before its own attachment cannot explain current worker work");
  assertUnknown(result, workerRows, "not-observed");
});

test("a registration's exact send must follow its own physical dispatch", () => {
  const normal = registrationTape();
  const control = selected(normal, registrationIntake, "first-dispatch", workerRows);
  assert.equal(control.coverage, true, "actual registration send follows physical dispatch");
  assertUnknown(control, workerRows, "no-snapshot");
  const dispatch = normal.findIndex(row => row.event === "opening-op" && row.op === registration.op && row.phase === "dispatch");
  const send = normal.findIndex(row => row.event === "opening-witness" && row.op === registration.op && row.phase === "send");
  const changed = reverseOrderedRecords(normal, dispatch, send);
  assertValidTape(changed, registrationIntake);
  const result = selected(changed, registrationIntake, "first-dispatch", workerRows);
  assert.equal(result.coverage, false, "an A4 send before its physical dispatch cannot explain current worker work");
  assertUnknown(result, workerRows, "not-observed");
});

test("a pending plan cannot physically dispatch before attaching its own demand", () => {
  const normal = statsTape();
  const control = selected(normal, statsBracket, "first-progress", fileRows);
  assert.equal(control.coverage, true, "the dispatched A12 has already attached its exact demand");
  assertUnknown(control, fileRows, "dependency-pending");
  const link = normal.findIndex(row => row.event === "opening-link" && row.op === plan.op && row.phase === "attach");
  const dispatch = normal.findIndex(row => row.event === "opening-op" && row.op === plan.op && row.phase === "dispatch");
  const changed = reverseOrderedRecords(normal, link, dispatch);
  assertValidTape(changed, statsBracket);
  const result = selected(changed, statsBracket, "first-progress", fileRows);
  assert.equal(result.coverage, false, "an A12 dispatch before its own attachment cannot explain current file work");
  assertUnknown(result, fileRows, "not-observed");
});
