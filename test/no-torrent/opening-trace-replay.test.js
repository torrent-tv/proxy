import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import * as contract from "../../contract/envelope.js";

const scope = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 3 });
const request = "plan-request";
const attempt = "attempt-2";
const proxy = { producer: "proxy", incarnation: "proxy-restart-2" };
const browser = { producer: "browser", incarnation: scope.page };
const worker = { producer: "worker", incarnation: "worker-restart-3" };
const relay = { producer: "relay", incarnation: "relay-restart-4" };
const plan = { row: "P3", op: "plan-op", resource: "file-resource" };

function record(owner, sequence, at, event, fields) {
  return { version: 2, ...owner, sequence, at, event, ...fields };
}

function valid(value) {
  assert.equal(contract.validateActualTrace(value), null, `${value.event} must admit the stated ${value.row ?? value.kind ?? value.phase} fact`);
}

function invalid(value, reason) {
  assert.ok(contract.validateActualTrace(value)?.reason, reason);
}

function openingWork(extra) {
  return record(proxy, 2, 28, "opening-work", { row: "P2", op: "read", resource: "file0",
    unit: "bytes", provenance: "measured", ...extra });
}

test("a measured partial read keeps known bytes distinct from unknown total and remaining", () => {
  const partial = openingWork({ done: 12, reason: "workload-unknown" });
  valid(partial);
  valid(openingWork({ total: 0, done: 0, remaining: 0 }));
  valid(openingWork({ total: 16, done: 12, remaining: 4, activeMs: 7, sampleStart: 21, sampleEnd: 28 }));
  invalid({ ...partial, reason: undefined }, "partial measurement without a reason");
  invalid(openingWork({ total: 16, done: 12, remaining: 0 }), "incompatible remaining amount");
  invalid(openingWork({ total: 0, done: 1, remaining: 0 }), "done exceeds total");
  invalid(openingWork({ done: Number.POSITIVE_INFINITY, reason: "workload-unknown" }), "infinite completed quantity");
  invalid(openingWork({ done: -1, reason: "workload-unknown" }), "negative completed quantity");
  invalid(openingWork({ done: 0.5, reason: "workload-unknown" }), "fractional byte");
  invalid(openingWork({ done: 12, reason: "workload-unknown", activeMs: 8, sampleStart: 28, sampleEnd: 21 }), "inverted active sample");
});

test("unknown first-peer arrival cannot contain a duration, quantity or rate derived from peer count", () => {
  const unknown = record(worker, 4, 600, "opening-work", { row: "W3", op: "wire", resource: "source-life",
    unit: "ms", provenance: "unavailable", reason: "first-peer-pending" });
  valid(unknown);
  for (const patch of [{ remaining: 0 }, { done: 0 }, { total: 1 }, { activeMs: 0 }, { sampleStart: 0 }, { rate: 3 }]) {
    invalid({ ...unknown, ...patch }, `unavailable first-peer fact with ${Object.keys(patch)[0]}`);
  }
});

test("a range is a bounded normalized half-open interval for exactly one owner file", () => {
  const range = record(proxy, 2, 28, "opening-range", { row: "P2", op: "read", resource: "file-life",
    file: "file-1", kind: "completed", intervals: [[0, 1], [4, 12]] });
  valid(range);
  valid({ ...range, intervals: [[0, 1]] });
  valid({ ...range, intervals: Array.from({ length: 32 }, (_, i) => [i * 3, i * 3 + 1]) });
  for (const intervals of [[[1, 1]], [[2, 1]], [[-1, 1]], [[0, 1.5]], [[4, 9], [0, 3]], [[0, 8], [4, 12]],
    [[0, 4], [4, 12]], [[0, Number.MAX_SAFE_INTEGER + 1]], Array.from({ length: 33 }, (_, i) => [i * 3, i * 3 + 1])]) {
    invalid({ ...range, intervals }, `not one normalized range record: ${JSON.stringify(intervals)}`);
  }
  invalid({ ...range, ...browser }, "browser cannot claim owner read bytes");
  invalid({ ...range, file: "https://private.invalid/video" }, "a file alias is not a URL");
});

test("cache evidence distinguishes pending join from owner-returned, kind-matched results", () => {
  const base = record(proxy, 3, 29, "opening-cache", { row: "P5", op: "keyframe-read", resource: "file-life",
    kind: "keyframes", cache: "hit", proof: "answer-returned", file: "file0", statement: "keyframes" });
  valid(base);
  valid({ ...base, cache: "joined", proof: "pending-promise" });
  valid({ ...base, cache: "miss", proof: "absent" });
  valid({ ...base, cache: "unknown", proof: "unobserved", reason: "before-opt-in" });
  invalid({ ...base, ...browser }, "browser cannot certify proxy cache");
  invalid({ ...base, proof: "pending-promise" }, "a promise is not a result");
  invalid({ ...base, proof: "all-files-held" }, "held file is not a returned keyframe table");
  invalid({ ...base, cache: "joined" }, "a returned table is not a pending join");
  invalid({ ...base, cache: "unknown", proof: "unobserved" }, "unknown needs its reason");
});

test("opening records enforce event ownership without exposing routing data", () => {
  const signal = record(relay, 2, 9000, "opening-witness", { row: "Signal", phase: "signal-forward", link: "nonce" });
  valid(record(relay, 1, 8999, "stream", { phase: "begin" }));
  valid(signal);
  valid(record(worker, 2, 99, "opening-op", { row: "W3", op: "wire", resource: "source",
    phase: "suspend", reason: "first-peer-pending" }));
  invalid({ ...signal, sdp: "private-sdp" }, "does not log SDP");
  invalid({ ...signal, sessionId: "private-session" }, "does not log session IDs");
  invalid({ ...signal, link: "a".repeat(129) }, "opaque nonce too long");
  invalid({ ...signal, sequence: 0 }, "sequence zero");
  invalid({ ...signal, event: "opening-op", row: "P4" }, "relay is not the map owner");
  const remote = record(browser, 4, 100, "opening-state", { row: "P2", scope, attempt: "attempt-2",
    state: "blocked", reason: "file-not-chosen" });
  invalid({ ...remote, state: "completed" }, "browser cannot declare remote read completed");
  invalid({ ...remote, state: "held" }, "browser cannot declare a remote read held");
  invalid({ ...remote, row: "P2-typo" }, "exact allowlisted row names");
  invalid(record(proxy, 4, 100, "opening-cut", { scope, attempt, kind: "early", originAt: 100 }), "only browser snapshots");
  const large = "z".repeat(128);
  const extended = record(proxy, 2, 101, "opening-link", {
    row: "P4.1", op: large, resource: large, edge: large, phase: "attach", scope: {
      page: large, action: large, revision: 1, generation: large, consumer: large
    }, request: large, attempt: large, peer: large, file: large, output: large, selection: large
  });
  assert.ok(new TextEncoder().encode(JSON.stringify(extended)).length > 1900);
  assert.equal(contract.validateActualTrace(extended)?.reason, "size");
});

test("a timer arm carries its real due mark, while a resource wake cannot claim a scheduled deadline", () => {
  const timer = record(browser, 3, 1000, "opening-retry", { row: "FilesRetry", op: "retry", resource: "source",
    phase: "arm", reason: "retry-timer", scheduledAt: 1000, dueAt: 3000, delayMs: 2000, attempt });
  valid(timer);
  valid(record(browser, 4, 3200, "opening-retry", { row: "FilesRetry", op: "retry", resource: "source", phase: "wake", reason: "retry-timer", attempt }));
  valid(record(browser, 5, 3210, "opening-retry", { row: "FilesRetry", op: "retry", resource: "source",
    phase: "dispatch", reason: "retry-timer", attempt: "attempt-3", request: "files-next", link: "replaced-attempt" }));
  invalid({ ...timer, dueAt: 3200 }, "wake is not due");
  invalid({ ...timer, dueAt: 999 }, "deadline before schedule");
  const external = record(proxy, 2, 3400, "opening-retry", { row: "PlanWait", op: "next", resource: "file",
    phase: "wake", reason: "resource-changed" });
  valid(external);
  invalid({ ...external, dueAt: 3400 }, "a resource subscription has no timer");
});

function cutFixture() {
  const input = { page: scope.page, input: "gesture", kind: "open", phase: "begin", originAt: 100 };
  const b = (seq, at, event, fields) => record(browser, seq, at, event, fields);
  const p = (seq, at, event, fields) => record(proxy, seq, at, event, fields);
  const witness = { row: "P3", scope, request, link: "wire-link" };
  const browserWitness = { ...witness, row: "A12", attempt };
  const cut = { scope, attempt, originAt: 100 };
  return [
    b(1, 100, "stream", { phase: "begin" }),
    b(2, 100, "input", input),
    b(3, 100, "action", { page: scope.page, action: scope.action, revision: scope.revision, phase: "begin", originAt: 100 }),
    b(4, 100, "identity", { page: scope.page, action: scope.action, revision: scope.revision, input: "gesture" }),
    b(5, 100, "opening-cut", { ...cut, kind: "intent" }),
    b(6, 105, "opening-op", { row: "A2", op: "connection", resource: "peer-resource", phase: "demand" }),
    b(7, 105, "opening-link", { row: "A2", op: "connection", resource: "peer-resource", phase: "attach", edge: "browser-waiter", scope, attempt }),
    b(8, 106, "opening-cut", { ...cut, kind: "early" }),
    b(9, 109, "opening-witness", { ...browserWitness, phase: "send" }),
    b(10, 109, "opening-cut", { ...cut, kind: "first-dispatch", request, link: "wire-link" }),
    p(1, 990000, "stream", { phase: "begin" }),
    p(2, 990010, "opening-witness", { ...witness, phase: "accept" }),
    p(3, 990012, "opening-op", { ...plan, phase: "start" }),
    p(4, 990012, "opening-link", { ...plan, phase: "attach", edge: "plan-waiter", scope, request }),
    p(5, 990019, "opening-op", { ...plan, phase: "end", outcome: "success" }),
    p(6, 990019, "opening-link", { ...plan, phase: "satisfy", edge: "plan-waiter", scope, request }),
    p(7, 990020, "opening-witness", { ...witness, phase: "prepare" }),
    b(11, 120, "opening-witness", { ...browserWitness, phase: "receipt" }),
    b(12, 121, "opening-witness", { ...browserWitness, phase: "adopt" }),
    b(13, 121, "opening-cut", { ...cut, kind: "plan", request, link: "wire-link" })
  ];
}

function replay(records, kind, expectedAtomIds, selector = {}) {
  valid(records.find(row => row.event === "opening-cut"));
  assert.equal(typeof contract.reconstructOpeningCut, "function", "the shared contract exports prefix reconstruction");
  return contract.reconstructOpeningCut(records, { page: scope.page, action: scope.action, revision: scope.revision,
    attempt, kind, expectedAtomIds, ...selector });
}

test("the early cut stays live, preserves origin and earns no credit for a later plan or codec result", () => {
  const rows = cutFixture();
  const after = record(browser, 14, 122, "opening-state", { row: "A15", scope, attempt, state: "active", reason: "not-reached" });
  const result = replay([...rows, after], "early", ["A2", "P3", "A15"]);
  assert.equal(result.cut.sequence, 8);
  assert.equal(result.cut.originAt, 100);
  assert.notEqual(result.rows.P3?.state, "completed");
  assert.notEqual(result.rows.A15?.state, "active");
  assert.doesNotMatch(JSON.stringify(result.rows), /plan-op/);
  const reversed = [after, ...rows, rows[1], rows[7]].reverse();
  assert.deepEqual(replay(reversed, "early", ["A2", "P3", "A15"]), result);
});

test("an admitted plan joins only its exact contiguous owner prefix despite skewed clocks", () => {
  const records = cutFixture();
  const late = record(proxy, 8, 990021, "opening-op", { row: "P4", op: "future-map", resource: plan.resource, phase: "end", outcome: "success" });
  const result = replay([...records, late], "plan", ["P3"]);
  assert.equal(result.cut.sequence, 13);
  assert.equal(result.coverage, true);
  assert.equal(result.rows.P3.state, "completed");
  const planEnd = records.find(row => row.op === plan.op && row.phase === "end");
  assert.ok(result.rows.P3.ownerFacts.some(row => row.sequence === planEnd.sequence &&
    row.incarnation === planEnd.incarnation && row.op === plan.op && row.phase === "end"));
  assert.ok(!result.rows.P3.browserFacts.some(row => row.incarnation === planEnd.incarnation && row.sequence === planEnd.sequence),
    "the browser receives the plan, not the proxy's physical service record");
  const physical = result.rows.P3.operations.find(row => row.owner === proxy.incarnation && row.op === plan.op);
  assert.equal(physical?.resource, plan.resource);
  assert.ok(physical.records.some(row => row.phase === "end" && row.outcome === "success"));
  assert.doesNotMatch(JSON.stringify(result.rows), /future-map/);
  const withoutProducer = records.filter(row => row.incarnation !== proxy.incarnation);
  assert.equal(replay(withoutProducer, "plan", ["P3"]).coverage, false, "browser adopt alone is not proxy proof");
});

test("a missing or conflicting owner sequence cannot produce exact coverage", () => {
  const rows = cutFixture();
  const end = rows.find(row => row.event === "opening-op" && row.op === plan.op && row.phase === "end");
  const alternatives = [
    rows.filter(row => row !== end),
    [...rows, { ...end, outcome: "failed" }],
    rows.map(row => row === end ? { ...proxy, version: 2, at: row.at, sequence: row.sequence, event: "loss", reason: "overflow" } : row),
    rows.map(row => row === end ? { ...proxy, version: 2, at: row.at, sequence: row.sequence, event: "discontinuity", reason: "restart" } : row)
  ];
  for (const tape of alternatives) {
    const result = replay(tape, "plan", ["P3"]);
    assert.equal(result.coverage, false);
    assert.ok(result.gaps.length > 0);
  }
});

test("same-looking request identifiers cannot smuggle a different generation, attempt or owner into the cut", () => {
  const rows = cutFixture();
  assert.equal(replay(rows, "plan", ["P3"]).coverage, true);
  const foreignGeneration = rows.map(row => row.producer === "proxy" && row.scope ? { ...row, scope: { ...row.scope, generation: 4 } } : row);
  assert.equal(replay(foreignGeneration, "plan", ["P3"]).coverage, false);
  const foreignOwner = rows.map(row => row.producer === "proxy" && row.phase === "prepare" ? { ...row, incarnation: "older-proxy" } : row);
  assert.equal(replay(foreignOwner, "plan", ["P3"]).coverage, false);
  assert.equal(replay(rows, "plan", ["P3"], { attempt: "attempt-1" }).coverage, false);
});

test("a blanket remote unknown or forged held claim does not satisfy applicable coverage", () => {
  const rows = cutFixture();
  const augment = state => rows.map(row => row.sequence === 8 && row.producer === "browser"
    ? record(browser, row.sequence, row.at, "opening-state", { state, row: "P2", scope, attempt, reason: "workload-unknown" })
    : row);
  for (const state of ["unknown", "held"]) {
    const result = replay(augment(state), "plan", ["P2"]);
    assert.equal(result.coverage, false);
    assert.notEqual(result.rows.P2?.state, "held");
    assert.ok(result.gaps.length > 0);
  }
});

test("the browser may name a held-up read before file choice without inventing a remote operation", () => {
  const b = (seq, event, fields) => record(browser, seq, 100 + seq, event, fields);
  const records = cutFixture().slice(0, 5);
  records.push(
    b(6, "opening-op", { row: "A7", op: "playlist", resource: "input-source", phase: "start", role: "external" }),
    b(7, "opening-link", { row: "A7", op: "playlist", resource: "input-source", edge: "input-waiter", phase: "attach", scope, attempt }),
    b(8, "opening-op", { row: "A7", op: "playlist", resource: "input-source", phase: "suspend", role: "external", reason: "external-choice" }),
    b(9, "opening-state", { row: "P2", scope, attempt, state: "not-released", reason: "file-not-chosen" }),
    b(10, "opening-cut", { scope, attempt, originAt: 100, kind: "early" })
  );
  const result = replay(records, "early", ["P2"]);
  assert.equal(result.coverage, true);
  assert.equal(result.rows.P2.state, "not-released");
  assert.equal(result.rows.P2.reason, "file-not-chosen");
  assert.deepEqual(result.rows.P2.ownerFacts, []);
  assert.deepEqual(result.rows.P2.operations, []);
  assert.ok(result.rows.P2.browserFacts.some(row => row.event === "opening-state" && row.reason === "file-not-chosen"));
});

const provisional = Object.freeze({ ...scope, action: "open-input", revision: 0 });
const provisionalAttempt = "pre-file-attempt";
const fileScope = Object.freeze({ ...scope, action: "file-action", generation: 4 });
const fileAttempt = "file-attempt";
const channel = Object.freeze({ row: "A2.2m", op: "media-open", resource: "media-lifetime", peer: "media-peer" });
const parsed = Object.freeze({ row: "A1", op: "parse-input", resource: "source-lifetime" });
const b = (sequence, at, event, fields) => record(browser, sequence, at, event, fields);

function preFileTape() {
  return [
    b(1, 70, "stream", { phase: "begin" }),
    b(2, 80, "opening-op", { ...channel, phase: "start" }),
    b(3, 100, "input", { page: provisional.page, input: provisional.action, kind: "open", phase: "begin", originAt: 100 }),
    b(4, 100, "opening-cut", { scope: provisional, attempt: provisionalAttempt, kind: "intent", originAt: 100 }),
    b(5, 101, "opening-link", { ...channel, edge: "input-channel", phase: "attach", scope: provisional, attempt: provisionalAttempt }),
    b(6, 102, "opening-cut", { scope: provisional, attempt: provisionalAttempt, kind: "early", originAt: 100 })
  ];
}

function replayLiteral(records, selected, currentAttempt, expectedAtomIds, kind = "early") {
  assert.equal(typeof contract.reconstructOpeningCut, "function", "the shared contract exports prefix reconstruction");
  const { page, action, revision } = selected;
  return contract.reconstructOpeningCut(records, { page, action, revision, attempt: currentAttempt, kind, expectedAtomIds });
}

test("a before-file early cut belongs to its exact accepted input without a frame action", () => {
  const tape = preFileTape();
  for (const event of tape) valid(event);
  const selected = replayLiteral(tape, provisional, provisionalAttempt, [channel.row]);
  assert.equal(selected.cut?.sequence, 6);
  assert.equal(selected.cut.originAt, 100);
  assert.equal(selected.coverage, true);
  assert.ok(selected.rows[channel.row].browserFacts.some(event => event.event === "opening-link" && event.edge === "input-channel"));
  const [physical] = selected.rows[channel.row].operations;
  assert.equal(physical.owner, browser.incarnation);
  assert.equal(physical.op, channel.op);
  assert.equal(physical.resource, channel.resource);
  assert.deepEqual(physical.records.filter(event => event.event === "opening-op" && event.phase === "start"), [tape[1]]);
});

test("a before-file early cut cannot substitute a lookalike for its same-page input start", () => {
  const tape = preFileTape();
  for (const event of tape) valid(event);
  const accepted = tape[2];
  const renamed = { ...provisional, action: "another-input" };
  const revised = { ...provisional, revision: 1 };
  const foreign = { ...browser, incarnation: "other-page" };
  const withScope = next => tape.map(event => event.scope ? { ...event, scope: next } : event);
  const withOrigin = tape.map(event => event.event === "opening-cut" ? { ...event, originAt: 99 } : event);
  const replaceInput = replacement => tape.map(event => event === accepted ? replacement : event);
  const identity = b(3, 100, "identity", { page: provisional.page, action: provisional.action, revision: 0, input: provisional.action });
  const foreignInput = record(foreign, 2, 100, "input", {
    page: foreign.incarnation, input: provisional.action, kind: "open", phase: "begin", originAt: 100
  });
  const alternatives = [
    ["input ID", withScope(renamed), renamed, "early"],
    ["revision", withScope(revised), revised, "early"],
    ["input origin", withOrigin, provisional, "early"],
    ["mere identity link", replaceInput(identity), provisional, "early"],
    ["input from another page", [...replaceInput(identity), record(foreign, 1, 90, "stream", { phase: "begin" }), foreignInput], provisional, "early"],
    ["input first recorded after the cut", [...replaceInput(identity), { ...accepted, at: 103, sequence: 7 }], provisional, "early"],
    ["an unproved direct branch", tape.map(event => event.sequence === 6 ? { ...event, kind: "no-plan" } : event), provisional, "no-plan"]
  ];
  for (const [label, records, selector, kind] of alternatives) {
    for (const event of records) valid(event);
    const result = replayLiteral(records, selector, provisionalAttempt, [channel.row], kind);
    assert.equal(result.coverage, false, label);
  }
});

function fileAdoptionTape() {
  return [
    ...preFileTape(),
    b(7, 103, "opening-op", { ...parsed, phase: "start" }),
    b(8, 103, "opening-link", { ...parsed, edge: "input-parse", phase: "attach", scope: provisional, attempt: provisionalAttempt }),
    b(9, 108, "opening-op", { ...parsed, phase: "end", outcome: "success" }),
    b(10, 108, "opening-link", { ...parsed, edge: "input-parse", phase: "satisfy", scope: provisional, attempt: provisionalAttempt }),
    b(11, 120, "input", { page: fileScope.page, input: "file-choice", kind: "playlist", phase: "begin", originAt: 120 }),
    b(12, 120, "action", { page: fileScope.page, action: fileScope.action, revision: fileScope.revision, phase: "begin", kind: "playlist", originAt: 120 }),
    b(13, 120, "identity", { page: fileScope.page, action: fileScope.action, revision: fileScope.revision, input: "file-choice" }),
    b(14, 121, "opening-link", { ...channel, edge: "file-channel", phase: "attach", scope: fileScope, attempt: fileAttempt }),
    b(15, 121, "opening-link", { ...parsed, edge: "file-parse", phase: "retain", scope: fileScope, attempt: fileAttempt, reason: "already-held" }),
    b(16, 122, "opening-cut", { scope: fileScope, attempt: fileAttempt, kind: "early", originAt: 120 })
  ];
}

test("a later file action adopts the original live channel and completed parse without restarting either", () => {
  const tape = fileAdoptionTape();
  for (const event of tape) valid(event);
  const result = replayLiteral(tape, fileScope, fileAttempt, [channel.row, parsed.row]);
  assert.equal(result.cut?.sequence, 16);
  assert.equal(result.cut.originAt, 120);
  assert.equal(result.coverage, true);
  for (const [fact, start, link] of [[channel, tape[1], tape[13]], [parsed, tape[6], tape[14]]]) {
    const row = result.rows[fact.row];
    assert.equal(row.operations.length, 1, fact.row);
    const [physical] = row.operations;
    assert.equal(physical.owner, browser.incarnation, fact.row);
    assert.equal(physical.op, fact.op, fact.row);
    assert.equal(physical.resource, fact.resource, fact.row);
    assert.deepEqual(physical.records.filter(event => event.event === "opening-op" && event.phase === "start"), [start]);
    assert.ok(row.browserFacts.some(event => event.event === "opening-link" && event.edge === link.edge && event.attempt === fileAttempt), fact.row);
  }
  assert.ok(result.rows[parsed.row].browserFacts.some(event =>
    event.event === "opening-op" && event.op === parsed.op && event.sequence === 9 && event.outcome === "success"));
});

test("a later file action cannot credit historical parse completion without exact timely adoption", () => {
  const tape = fileAdoptionTape();
  for (const event of tape) valid(event);
  const retain = tape[14];
  const cut = tape[15];
  const held = b(15, retain.at, "opening-state", { ...parsed, scope: fileScope, attempt: fileAttempt, state: "held", reason: "already-held" });
  const replaceRetain = next => tape.map(event => event === retain ? next : event);
  const alternatives = [
    ["held claim alone", replaceRetain(held)],
    ["old attempt", replaceRetain({ ...retain, attempt: provisionalAttempt })],
    ["old generation", replaceRetain({ ...retain, scope: { ...fileScope, generation: provisional.generation } })],
    ["old revision", replaceRetain({ ...retain, scope: { ...fileScope, revision: 0 } })],
    ["wrong consumer", replaceRetain({ ...retain, scope: { ...fileScope, consumer: "another-viewer" } })],
    ["wrong physical operation", replaceRetain({ ...retain, op: "different-parse" })],
    ["different holder", replaceRetain({ ...retain, resource: "another-source-lifetime" })],
    ["retain after the cut", [...replaceRetain(held), { ...retain, sequence: 17, at: 123 }]]
  ];
  for (const [label, records] of alternatives) {
    for (const event of records) valid(event);
    const result = replayLiteral(records, fileScope, fileAttempt, [channel.row, parsed.row]);
    assert.equal(result.cut?.sequence, cut.sequence, label);
    assert.equal(result.coverage, false, label);
    assert.ok(result.rows[channel.row].operations.some(operation => operation.op === channel.op), label);
    assert.ok(!result.rows[parsed.row]?.browserFacts.some(event =>
      event.event === "opening-op" && event.op === parsed.op && event.sequence === 9), label);
  }
});

const selectedBrowserIds = Object.freeze(["A1", "A2.2m"]);
const selectedParse = Object.freeze({ row: "A1", op: "selected-parse", resource: "input-bytes" });

function selectedPlanTape() {
  const localMedia = { row: "A2.2m", peer: "selected-peer" };
  return cutFixture().flatMap(event => {
    if (event.producer !== "browser" || event.sequence < 6) return [event];
    const shifted = { ...event, sequence: event.sequence + 4 };
    if (event.sequence === 6) return [
      b(6, 101, "opening-op", { ...selectedParse, phase: "start" }),
      b(7, 101, "opening-link", { ...selectedParse, phase: "attach", edge: "selected-parse-edge", scope, attempt }),
      b(8, 102, "opening-op", { ...selectedParse, phase: "end", outcome: "success" }),
      b(9, 102, "opening-link", { ...selectedParse, phase: "satisfy", edge: "selected-parse-edge", scope, attempt }),
      { ...shifted, ...localMedia, phase: "start" }
    ];
    if (event.sequence === 7) return [{ ...shifted, ...localMedia }];
    return [shifted];
  });
}

function selectedPlanReplay(tape, expectedAtomIds = selectedBrowserIds) {
  return replay(tape, "plan", expectedAtomIds);
}

function selectedBrowserRows(result) {
  return selectedBrowserIds.map(id => result.rows[id]);
}

test("a selected plan view preserves independently proved browser rows without remote tape", () => {
  const tape = selectedPlanTape();
  for (const event of tape) valid(event);
  const localTape = tape.filter(event => event.producer === "browser");
  const paired = selectedPlanReplay(tape);
  const local = selectedPlanReplay(localTape);

  assert.equal(paired.cut.sequence, 17);
  assert.equal(paired.coverage, true);
  assert.equal(local.cut.sequence, paired.cut.sequence);
  assert.equal(local.coverage, true, "unrequested remote owner tape cannot block the exact browser view");
  assert.deepEqual(Object.keys(local.rows).sort(), [...selectedBrowserIds].sort());
  assert.deepEqual(selectedBrowserRows(local), selectedBrowserRows(paired));
  assert.equal(local.rows.A1.state, "completed");
  assert.ok(local.rows.A1.browserFacts.some(event =>
    event.incarnation === browser.incarnation && event.op === selectedParse.op && event.sequence === 8 && event.outcome === "success"));
  assert.ok(local.rows["A2.2m"].browserFacts.some(event =>
    event.incarnation === browser.incarnation && event.op === "connection" && event.sequence === 11 && event.attempt === attempt));
});

test("a selected plan view reports an absent proxy bracket when P3 is requested without changing browser rows", () => {
  const tape = selectedPlanTape();
  const localTape = tape.filter(event => event.producer === "browser");
  const expectedAtomIds = [...selectedBrowserIds, "P3"];
  const paired = selectedPlanReplay(tape, expectedAtomIds);
  const local = selectedPlanReplay(localTape, expectedAtomIds);

  assert.equal(paired.coverage, true);
  assert.equal(paired.rows.P3.state, "completed");
  assert.ok(paired.rows.P3.ownerFacts.some(event =>
    event.incarnation === proxy.incarnation && event.op === plan.op && event.sequence === 5 && event.outcome === "success"));
  assert.equal(local.coverage, false);
  assert.ok(local.gaps.some(gap => gap.reason === "missing-bracket"), "requested P3 still needs the missing proxy bracket");
  assert.notEqual(local.rows.P3.state, "completed");
  assert.deepEqual(local.rows.P3.ownerFacts, []);
  assert.deepEqual(selectedBrowserRows(local), selectedBrowserRows(paired));
});

test("a selected plan view cannot use absent remote tape to excuse missing or foreign browser proof", () => {
  const localTape = selectedPlanTape().filter(event => event.producer === "browser");
  const alter = (pick, change) => localTape.map(event => pick(event) ? change(event) : event);
  const alternatives = [
    ["receipt for a different attempt", alter(event => event.phase === "receipt", event => ({ ...event, attempt: "earlier-attempt" }))],
    ["adopt for another generation", alter(event => event.phase === "adopt", event => ({ ...event, scope: { ...scope, generation: 4 } }))],
    ["broken browser record sequence", localTape.filter(event => event.sequence !== 15)],
    ["parse links for a different attempt", alter(event => event.event === "opening-link" && event.row === selectedParse.row,
      event => ({ ...event, attempt: "earlier-attempt" }))]
  ];
  for (const [label, tape] of alternatives) {
    for (const event of tape) valid(event);
    assert.equal(selectedPlanReplay(tape).coverage, false, label);
  }
});

function signalLeaseTape(detached) {
  const signal = { row: "Signal", op: "signal-offer", resource: "signal-resource", peer: "signal-peer" };
  const nonce = "signal-nonce";
  const signalLink = { ...signal, edge: "signal-lease", scope, attempt };
  const signalWitness = { ...signal, link: nonce };
  const base = cutFixture().flatMap(event => {
    if (event.producer === "browser" && event.sequence === 9) return [
      b(9, 107, "opening-op", { ...signal, phase: "start" }),
      b(10, 107, "opening-link", { ...signalLink, phase: "attach" }),
      b(11, 108, "opening-witness", { ...signalWitness, attempt, phase: "signal-accept" }),
      ...(detached ? [b(12, 108, "opening-link", { ...signalLink, phase: "detach" })] :
        [b(12, 108, "opening-op", { ...signal, phase: "end", outcome: "success" })]),
      { ...event, sequence: event.sequence + 4 }
    ];
    if (event.producer === "browser" && event.sequence > 9) return [{ ...event, sequence: event.sequence + 4 }];
    if (event.producer === "proxy" && event.sequence === 1) return [event,
      record(proxy, 2, 990001, "opening-witness", { ...signalWitness, phase: "signal-accept" }),
      record(proxy, 3, 990002, "opening-witness", { ...signalWitness, phase: "signal-answer" })];
    if (event.producer === "proxy") return [{ ...event, sequence: event.sequence + 2 }];
    return [event];
  });
  return [...base,
    record(relay, 1, 9000, "stream", { phase: "begin" }),
    record(relay, 2, 9001, "opening-witness", { ...signalWitness, phase: "signal-forward" }),
    record(relay, 3, 9002, "opening-witness", { ...signalWitness, phase: "signal-answer" })];
}

for (const detached of [false, true]) {
  test(`a ${detached ? "detached" : "live"} exact Signal lease ${detached ? "excludes" : "joins"} its owner witnesses at the plan cut`, async () => {
    const tape = signalLeaseTape(detached);
    const lease = tape.filter(event => event.event === "opening-link" && event.edge === "signal-lease");
    const accepted = tape.find(event => event.producer === "browser" && event.phase === "signal-accept");
    const cut = tape.find(event => event.event === "opening-cut" && event.kind === "plan");
    assert.equal(lease[0].phase, "attach");
    assert.equal(lease.length, detached ? 2 : 1);
    if (detached) assert.equal(lease[1].phase, "detach");
    assert.ok(accepted.sequence < cut.sequence);
    for (const event of tape) valid(event);
    const { reconstructOpeningCut } = await import("../../contract/opening-trace-replay.js");
    const result = reconstructOpeningCut(tape, { page: scope.page, action: scope.action, revision: scope.revision,
      attempt, kind: "plan", expectedAtomIds: ["P3", "Signal"] });
    assert.equal(result.cut.sequence, cut.sequence);
    assert.equal(result.rows.P3.state, "completed", "the current plan retains its independent proof");
    assert.ok(result.rows.P3.ownerFacts.some(event => event.op === plan.op && event.phase === "end"));
    const witnesses = result.rows.Signal?.ownerFacts ?? [];
    for (const owner of ["relay", "proxy"]) {
      assert.equal(witnesses.some(event => event.producer === owner && event.link === "signal-nonce"), !detached, owner);
    }
  });
}

async function validatedTape(...tapes) {
  for (const tape of tapes) for (const event of tape) valid(event);
  return (await import("../../contract/opening-trace-replay.js")).reconstructOpeningCut;
}

function proofPlan(reconstruct, tape, expectedAtomIds = ["P3"]) {
  return reconstruct(tape, { page: scope.page, action: scope.action, revision: scope.revision, attempt,
    kind: "plan", expectedAtomIds });
}

function beforePrepare(...ownerRecords) {
  return cutFixture().flatMap(event => event.producer === "proxy" && event.phase === "prepare"
    ? [...ownerRecords, { ...event, sequence: event.sequence + ownerRecords.length }]
    : [event]);
}

const atPrepare = (sequence, event, fields) => record(proxy, sequence, 990020, event, fields);

function containsOwnerProof(result, row, matches) {
  const facts = result.rows[row];
  return Boolean(facts && (facts.ownerFacts.some(matches) || facts.operations.some(operation => operation.records.some(matches))));
}

test("independent opening proof: equal nonces do not bridge differing proxy owner epochs", async () => {
  const sameEpoch = cutFixture().map(event => event.producer === "proxy" && event.event === "opening-witness"
    ? { ...event, epoch: "current-clock" } : event);
  const accept = sameEpoch.find(event => event.producer === "proxy" && event.phase === "accept");
  const prepare = sameEpoch.find(event => event.producer === "proxy" && event.phase === "prepare");
  const wrongEpoch = sameEpoch.map(event => event === accept ? { ...event, epoch: "retired-clock" } : event);
  const earlier = { ...proxy, incarnation: "earlier-proxy-incarnation" };
  const splitIncarnation = [
    ...sameEpoch.map(event => event === accept ? { ...event, link: "other-plan-wire" } : event),
    record(earlier, 1, 120, "stream", { phase: "begin" }),
    { ...accept, ...earlier, at: 124 }
  ];
  const reconstruct = await validatedTape([accept, prepare], sameEpoch, wrongEpoch, splitIncarnation);
  const selected = proofPlan(reconstruct, sameEpoch);
  assert.equal(selected.coverage, true);
  assert.ok(containsOwnerProof(selected, "P3", event => event.op === plan.op && event.phase === "end"));
  for (const [label, tape] of [["different clock epoch", wrongEpoch], ["different owner incarnation", splitIncarnation]]) {
    const result = proofPlan(reconstruct, tape);
    assert.equal(result.cut.sequence, selected.cut.sequence, label);
    assert.equal(result.coverage, false, label);
    assert.ok(!containsOwnerProof(result, "P3", event => event.op === plan.op && event.phase === "end"), label);
  }
});

test("independent opening proof: a same-row operation belongs only on the captured side of prepare", async () => {
  const otherPlan = { ...plan, op: "independent-plan-work" };
  const link = { ...otherPlan, edge: "other-plan-waiter", scope, request };
  const before = [
    atPrepare(7, "opening-op", { ...otherPlan, phase: "start" }),
    atPrepare(8, "opening-link", { ...link, phase: "attach" }),
    atPrepare(9, "opening-op", { ...otherPlan, phase: "end", outcome: "success" }),
    atPrepare(10, "opening-link", { ...link, phase: "satisfy" })
  ];
  const early = beforePrepare(...before);
  const late = [...cutFixture(), ...before.map(event => ({ ...event, sequence: event.sequence + 1 }))];
  const reconstruct = await validatedTape(before, early, late);
  const inCut = proofPlan(reconstruct, early);
  const notInCut = proofPlan(reconstruct, late);
  assert.equal(inCut.coverage, true);
  assert.equal(notInCut.coverage, true, "the already prepared plan is independently complete");
  assert.ok(inCut.rows.P3.ownerFacts.some(event => event.op === otherPlan.op && event.phase === "end"));
  assert.ok(inCut.rows.P3.operations.some(operation => operation.op === otherPlan.op));
  assert.ok(!containsOwnerProof(notInCut, "P3", event => event.op === otherPlan.op));
  assert.ok(notInCut.rows.P3.operations.every(operation => operation.op !== otherPlan.op));
  assert.ok(containsOwnerProof(notInCut, "P3", event => event.op === plan.op && event.phase === "end"));
});

test("independent opening proof: a resource-driven retry dispatch needs its prior exact wake", async () => {
  const wait = { row: "PlanWait", op: "resource-retry", resource: "plan-resource" };
  const edge = "plan-retry-edge";
  const retry = { ...wait, reason: "resource-changed", edge, request, link: "pending-plan-read" };
  const begin = [
    atPrepare(7, "opening-op", { ...wait, phase: "start" }),
    atPrepare(8, "opening-link", { ...wait, edge, phase: "attach", scope, request }),
    atPrepare(9, "opening-op", { ...wait, phase: "suspend", reason: "pending-result" })
  ];
  const wake = atPrepare(10, "opening-retry", { ...retry, phase: "wake" });
  const dispatch = atPrepare(11, "opening-retry", { ...retry, phase: "dispatch" });
  const actual = beforePrepare(...begin, wake, dispatch);
  const omit = event => {
    const { link, edge, request, ...physical } = event;
    return physical;
  };
  const omitted = [
    beforePrepare(...begin, omit(wake), dispatch),
    beforePrepare(...begin, wake, omit(dispatch))
  ];
  const alternatives = [
    ["wake absent without a missing sequence", beforePrepare(...begin, { ...dispatch, sequence: 10 })],
    ["wake belongs to another resource", beforePrepare(...begin, { ...wake, op: "other-retry", resource: "other-plan-resource" }, dispatch)],
    ["wake recorded after dispatch", beforePrepare(...begin, { ...dispatch, sequence: 10 }, { ...wake, sequence: 11 })],
    ...["link", "edge", "request"].map(field =>
      [`wake has a conflicting pending ${field}`, beforePrepare(...begin, { ...wake, [field]: `other-${field}` }, dispatch)])
  ];
  const reconstruct = await validatedTape([wake, dispatch], actual, ...omitted, ...alternatives.map(([, tape]) => tape));
  const acceptedDispatch = event => event.event === "opening-retry" && event.phase === "dispatch" && event.op === wait.op;
  for (const tape of [actual, ...omitted]) {
    const selected = proofPlan(reconstruct, tape, ["P3", wait.row]);
    assert.equal(selected.coverage, true, "omitted optional identities do not fabricate disagreement");
    assert.ok(containsOwnerProof(selected, wait.row, acceptedDispatch));
  }
  for (const [label, tape] of alternatives) {
    const result = proofPlan(reconstruct, tape, ["P3", wait.row]);
    assert.ok(!containsOwnerProof(result, wait.row, acceptedDispatch), label);
    if (label.startsWith("wake has a conflicting")) assert.ok(result.gaps.some(gap => gap.reason === "invalid-retry"), label);
    assert.ok(containsOwnerProof(result, "P3", event => event.op === plan.op && event.phase === "end"), label);
  }
});

test("contents retry dispatch preserves the prior pending identity while starting a new request and attempt", async () => {
  const wait = { row: "FilesRetry", op: "files-retry", resource: "listed-source" };
  const pending = { ...wait, reason: "retry-timer", request: "pending-files", attempt: "attempt-1",
    link: "pending-files-link", edge: "pending-files-edge" };
  const replacement = { ...pending, request: "replacement-files", attempt };
  const arm = b(12, 107, "opening-retry", { ...pending, phase: "arm", scheduledAt: 107, dueAt: 2107, delayMs: 2000 });
  const wake = b(13, 2110, "opening-retry", { ...pending, phase: "wake" });
  const dispatch = b(14, 2111, "opening-retry", { ...replacement, phase: "dispatch" });
  const tapeWith = result => cutFixture().flatMap(event => {
    if (event.producer !== "browser" || event.sequence < 9) return [event];
    const shifted = { ...event, sequence: event.sequence + 6, at: event.at + 2100 };
    return event.sequence === 9 ? [
      b(9, 107, "opening-op", { ...wait, phase: "start" }),
      b(10, 107, "opening-link", { ...wait, phase: "attach", scope, edge: pending.edge,
        request: pending.request, attempt: pending.attempt }),
      b(11, 107, "opening-op", { ...wait, phase: "suspend", reason: "contents-pending" }),
      arm, wake, result, shifted
    ] : [shifted];
  });
  const actual = tapeWith(dispatch);
  const alternatives = [
    ["self-link", tapeWith({ ...dispatch, link: replacement.request })],
    ["different pending edge", tapeWith({ ...dispatch, edge: "other-pending-edge" })]
  ];
  const reconstruct = await validatedTape([arm, wake, dispatch], actual, ...alternatives.map(([, tape]) => tape));
  const selected = proofPlan(reconstruct, actual, ["P3", wait.row]);
  const isDispatch = event => event.event === "opening-retry" && event.phase === "dispatch" && event.op === wait.op;
  assert.ok(selected.rows[wait.row].browserFacts.some(event => isDispatch(event) && event.link === pending.link &&
    event.edge === pending.edge && event.request === replacement.request && event.attempt === replacement.attempt),
  "a different new request and attempt can legitimately dispatch after their exact old pending timer wake");
  assert.ok(!selected.gaps.some(gap => gap.reason === "invalid-retry"));
  for (const [label, tape] of alternatives) {
    const result = proofPlan(reconstruct, tape, ["P3", wait.row]);
    assert.ok(result.gaps.some(gap => gap.reason === "invalid-retry"), label);
    assert.ok(!result.rows[wait.row]?.browserFacts.some(isDispatch), label);
    assert.equal(result.rows.P3.state, "completed", label);
  }
});

test("a contents retry must name the original request when no prior link was recorded", async () => {
  const retry = { row: "FilesRetry", op: "pending-contents", resource: "listed-source" };
  const original = "contents-first-request";
  const originalAttempt = "attempt-1";
  const replacement = "contents-next-request";
  const reason = "retry-timer";
  const arm = b(12, 107, "opening-retry", { ...retry, reason, phase: "arm", request: original,
    attempt: originalAttempt, scheduledAt: 107, dueAt: 2107, delayMs: 2000 });
  const wake = b(13, 2110, "opening-retry", { ...retry, reason, phase: "wake", attempt: originalAttempt });
  const dispatch = b(14, 2111, "opening-retry", { ...retry, reason, phase: "dispatch", request: replacement,
    attempt, link: original });
  const withRetry = next => cutFixture().flatMap(event => {
    if (event.producer !== "browser" || event.sequence < 9) return [event];
    const shifted = { ...event, sequence: event.sequence + 6, at: event.at + 2100 };
    if (event.sequence !== 9) return [shifted];
    return [
      b(9, 107, "opening-op", { ...retry, phase: "start" }),
      b(10, 107, "opening-link", { ...retry, phase: "attach", scope, request: original,
        attempt: originalAttempt, edge: "first-contents-demand" }),
      b(11, 107, "opening-op", { ...retry, phase: "suspend", reason: "contents-pending" }),
      arm, wake, next, shifted
    ];
  });
  const actual = withRetry(dispatch);
  const unrelated = withRetry({ ...dispatch, link: "unrelated-contents-request" });
  const reconstruct = await validatedTape([arm, wake, dispatch], actual, unrelated);
  const accepted = proofPlan(reconstruct, actual, ["P3", retry.row]);
  const rejected = proofPlan(reconstruct, unrelated, ["P3", retry.row]);
  const actualDispatch = event => event.event === "opening-retry" && event.op === retry.op && event.phase === "dispatch";
  assert.deepEqual(accepted.rows[retry.row].browserFacts.filter(actualDispatch), [dispatch]);
  assert.ok(!accepted.gaps.some(gap => gap.reason === "invalid-retry"));
  assert.equal(accepted.rows.P3.state, "completed");
  assert.ok(rejected.gaps.some(gap => gap.reason === "invalid-retry"), "an unrelated locator is not the old pending request");
  assert.ok(!rejected.rows[retry.row]?.browserFacts.some(actualDispatch));
  assert.equal(rejected.rows.P3.state, "completed", "the independent plan proof is unchanged");
});

test("independent opening proof: a current retain does not itself prove a returned cache hit", async () => {
  const table = { row: "P5", op: "current-table-answer", resource: "table-lifetime" };
  const file = "chosen-file";
  const hit = atPrepare(7, "opening-cache", { ...table, file, statement: "keyframes",
    kind: "keyframes", cache: "hit", proof: "answer-returned" });
  const retain = atPrepare(8, "opening-link", { ...table, file, edge: "current-table-retain", phase: "retain",
    scope, request, reason: "already-held" });
  const historicalDemand = { ...table, file, edge: "earlier-table-demand", request: "earlier-table-request",
    scope: { ...scope, generation: scope.generation - 1 } };
  const earlier = [
    atPrepare(7, "opening-op", { ...table, file, statement: "keyframes", phase: "start" }),
    atPrepare(8, "opening-link", { ...historicalDemand, phase: "attach" }),
    atPrepare(9, "opening-op", { ...table, file, statement: "keyframes", phase: "end", outcome: "success" }),
    atPrepare(10, "opening-link", { ...historicalDemand, phase: "satisfy" })
  ];
  const currentRetain = { ...retain, sequence: 12 };
  const actual = beforePrepare(...earlier, { ...hit, sequence: 11 }, currentRetain);
  const alternatives = [
    ["same physical read already succeeded only for the earlier demand",
      beforePrepare(...earlier, { ...currentRetain, sequence: 11 })],
    ["current retain alone", beforePrepare({ ...retain, sequence: 7 })],
    ["answer for a different operation on the same file", beforePrepare({ ...hit, op: "old-table-answer" }, retain)],
    ["answer occurred after prepare", [...beforePrepare({ ...retain, sequence: 7 }), { ...hit, sequence: 9 }]]
  ];
  const reconstruct = await validatedTape([hit, retain], actual, ...alternatives.map(([, tape]) => tape));
  const provedHit = event => event.event === "opening-cache" && event.cache === "hit" && event.op === table.op;
  const selected = proofPlan(reconstruct, actual, ["P3", table.row]);
  assert.equal(selected.coverage, true);
  assert.equal(selected.rows[table.row].state, "held");
  assert.ok(containsOwnerProof(selected, table.row, provedHit));
  for (const [label, tape] of alternatives) {
    const result = proofPlan(reconstruct, tape, ["P3", table.row]);
    assert.equal(result.coverage, false, label);
    assert.ok(!["held", "completed"].includes(result.rows[table.row]?.state), label);
    assert.ok(!containsOwnerProof(result, table.row, provedHit), label);
  }
});

test("a successful direct cut requires its exact adopted locator and direct branch row", async () => {
  for (const [row, otherRow] of [["Webseed", "A17"], ["A17", "Webseed"]]) {
    const direct = { row, op: "direct-playback", resource: "direct-file-live" };
    const demand = { ...direct, edge: "direct-demand", scope, request: "direct-request", attempt };
    const witness = b(10, 112, "opening-witness", { ...direct, scope, request: demand.request,
      attempt, link: "accepted-direct", phase: "adopt" });
    const cut = b(11, 112, "opening-cut", { scope, attempt, originAt: 100, kind: "no-plan",
      request: demand.request, link: witness.link });
    const prefix = [
      ...cutFixture().slice(0, 5),
      b(6, 105, "opening-op", { ...direct, phase: "start" }),
      b(7, 105, "opening-link", { ...demand, phase: "attach" }),
      b(8, 111, "opening-op", { ...direct, phase: "end", outcome: "success" }),
      b(9, 111, "opening-link", { ...demand, phase: "satisfy" })
    ];
    const actual = [...prefix, witness, cut];
    const alternatives = [
      ["different cut locator", [...prefix, witness, { ...cut, link: "unrelated-direct" }]],
      ["witness from the other direct row", [...prefix, { ...witness, row: otherRow }, cut]]
    ];
    const reconstruct = await validatedTape([witness, cut], actual, ...alternatives.map(([, tape]) => tape));
    const select = tape => reconstruct(tape, { page: scope.page, action: scope.action, revision: scope.revision,
      attempt, kind: "no-plan", expectedAtomIds: [row] });
    assert.equal(select(actual).coverage, true, row);
    for (const [label, tape] of alternatives) assert.equal(select(tape).coverage, false, `${row}: ${label}`);
  }
});

const directBypassRows = ["P2", "P3", "P4", "P4.1", "P5", "X1"];

function webseedChoice(sequence, at) {
  const direct = { row: "Webseed", op: "native-webseed", resource: "direct-media" };
  const link = { ...direct, scope, attempt, request: direct.op, edge: "current-webseed-demand" };
  return [
    b(sequence, at, "opening-op", { ...direct, phase: "start" }),
    b(sequence + 1, at, "opening-link", { ...link, phase: "attach" }),
    b(sequence + 2, at + 2, "opening-op", { ...direct, phase: "end", outcome: "success" }),
    b(sequence + 3, at + 2, "opening-link", { ...link, phase: "satisfy" }),
    b(sequence + 4, at + 3, "opening-witness", { ...direct, scope, attempt, phase: "adopt", request: direct.op, link: direct.op }),
    b(sequence + 5, at + 3, "opening-cut", { scope, attempt, originAt: 100, kind: "no-plan", link: direct.op })
  ];
}

function replayWebseed(reconstruct, tape) {
  return reconstruct(tape, { page: scope.page, action: scope.action, revision: scope.revision, attempt,
    kind: "no-plan", expectedAtomIds: ["Webseed", ...directBypassRows] });
}

function assertUnreleasedDirectRows(result, rows, native) {
  const attached = native.find(event => event.event === "opening-link" && event.phase === "attach");
  const ended = native.find(event => event.event === "opening-op" && event.phase === "end");
  const adopted = native.find(event => event.event === "opening-witness" && event.phase === "adopt");
  assert.equal(result.cut.link, adopted.link);
  for (const id of rows) {
    const state = result.rows[id];
    assert.deepEqual([state?.state, state?.reason], ["off-path", "route-not-used"], id);
    assert.deepEqual(state.operations, [], id);
    const evidence = [...state.ownerFacts, ...state.browserFacts];
    assert.ok(evidence.every(fact => native.some(event => isDeepStrictEqual(fact, event))),
      `${id}: only actual selected Webseed evidence may establish this bypass`);
    for (const proof of [attached, ended, adopted]) {
      assert.ok(evidence.some(fact => isDeepStrictEqual(fact, proof)), `${id}: missing actual ${proof.phase} proof`);
    }
    assert.ok(!evidence.some(fact => fact.event === "opening-work"), id);
    for (const amount of [state.done, state.total, state.remaining]) assert.ok(!Number.isFinite(amount), id);
  }
}

test("a proven direct-only Webseed cut marks unused proxy work off-path without inventing work", async () => {
  const native = webseedChoice(6, 105);
  const actual = [...cutFixture().slice(0, 5), ...native];
  const reconstruct = await validatedTape([native.at(-1)], actual);
  const selected = replayWebseed(reconstruct, actual);
  assert.equal(selected.coverage, true);
  assert.equal(selected.cut.link, "native-webseed");
  assert.equal(selected.rows.Webseed.state, "completed");
  assertUnreleasedDirectRows(selected, directBypassRows, native);

  const failed = actual.map(event => {
    if (event.row !== "Webseed") return event;
    if (event.event === "opening-op" && event.phase === "end") return { ...event, outcome: "failed" };
    if (event.event === "opening-link" && event.phase === "satisfy") return { ...event, phase: "detach" };
    return event;
  });
  for (const event of failed) valid(event);
  const notSelected = replayWebseed(reconstruct, failed);
  assert.equal(notSelected.coverage, false, "adopt alone cannot make a failed native attempt successful");
  assert.ok(directBypassRows.every(id => notSelected.rows[id]?.state !== "off-path"));
});

test("a direct cut preserves an independently settled competing proxy plan", async () => {
  const competing = cutFixture().filter(event => event.phase !== "adopt" && event.kind !== "plan").map(event =>
    event.producer === "proxy" && event.row === "P3" && ["opening-op", "opening-link"].includes(event.event)
      ? { ...event, role: "competing" } : event);
  const native = webseedChoice(12, 123);
  const actual = [...competing, ...native];
  const reconstruct = await validatedTape([native.at(-1)], actual);
  const selected = replayWebseed(reconstruct, actual);
  assert.equal(selected.coverage, true);
  assert.equal(selected.rows.Webseed.state, "completed");
  const independent = selected.rows.P3;
  assert.equal(independent.state, "completed", "choosing direct playback does not erase the separately answered plan");
  assert.ok(independent.operations.some(operation => operation.op === plan.op && operation.owner === proxy.incarnation));
  assert.ok(independent.ownerFacts.some(event => event.event === "opening-op" && event.op === plan.op &&
    event.resource === plan.resource && event.phase === "end" && event.outcome === "success"));
  assert.ok(independent.ownerFacts.some(event => event.event === "opening-link" && event.op === plan.op &&
    event.resource === plan.resource && event.phase === "satisfy" && event.request === request));
  assertUnreleasedDirectRows(selected, directBypassRows.filter(id => id !== "P3"), native);
});

test("independent opening proof: explicit overflow inside a contiguous live prefix makes it incomplete", async () => {
  const inside = atPrepare(7, "loss", { reason: "overflow", count: 1 });
  const after = { ...inside, sequence: 8 };
  const healthy = [...cutFixture(), after];
  const affected = beforePrepare(inside);
  const prepare = healthy.find(event => event.producer === "proxy" && event.phase === "prepare");
  const reconstruct = await validatedTape([inside, prepare], healthy, affected);
  const selected = proofPlan(reconstruct, healthy);
  assert.equal(selected.coverage, true);
  assert.equal(selected.rows.P3.state, "completed");
  const result = proofPlan(reconstruct, affected);
  assert.equal(result.cut.sequence, selected.cut.sequence);
  assert.equal(result.coverage, false);
  assert.ok(result.gaps.length > 0);
});

test("independent opening proof: retained metadata limits the exact current worker view without inventing work", async () => {
  const source = { row: "P1", op: "held-metadata-lookup", resource: "current-source-lifetime" };
  const returned = atPrepare(7, "opening-cache", { ...source, kind: "metadata", cache: "hit", proof: "metadata-accepted" });
  const adopted = atPrepare(8, "opening-link", { ...source, edge: "current-metadata-retain", phase: "retain",
    scope, request, reason: "already-held" });
  const actual = beforePrepare(returned, adopted);
  const stale = beforePrepare(returned, { ...adopted, scope: { ...scope, generation: scope.generation - 1 } });
  const pending = beforePrepare({ ...returned, cache: "joined", proof: "pending-promise" }, adopted);
  const reconstruct = await validatedTape([returned, adopted], actual, stale, pending);
  const otherWorkerRows = ["W2", "W3", "W5"];
  const expected = ["P3", "P1", "W4", ...otherWorkerRows];
  const selected = proofPlan(reconstruct, actual, expected);
  assert.equal(selected.coverage, true);
  assert.equal(selected.rows.W4.state, "held");
  assert.ok(containsOwnerProof(selected, "P1", event => event.op === source.op && event.proof === "metadata-accepted"));
  for (const row of otherWorkerRows) {
    assert.equal(selected.rows[row].state, "unknown", row);
    assert.equal(selected.rows[row].reason, "no-snapshot", row);
  }
  for (const row of [...otherWorkerRows, "W4"]) {
    assert.deepEqual(selected.rows[row].operations, [], row);
    const facts = [...selected.rows[row].ownerFacts, ...selected.rows[row].browserFacts];
    assert.ok(facts.every(event => event.producer !== "worker" && event.event !== "opening-work"), row);
  }
  for (const [label, tape] of [["different generation", stale], ["pending rather than accepted metadata", pending]]) {
    const result = proofPlan(reconstruct, tape, expected);
    assert.equal(result.coverage, false, label);
    assert.notEqual(result.rows.W4?.state, "held", label);
    assert.ok(result.gaps.length > 0, label);
  }
});

const dispositionRows = [
  ["P4", "not-released", "not-reached"],
  ["P4.1", "not-released", "not-reached"],
  ["X1", "inapplicable", "skipped-native"]
];

function branchTape(row, state, reason) {
  const branch = { row, op: `branch-${row.replace(".", "-")}`, resource: "selected-file-life", file: "chosen-file" };
  return [
    atPrepare(7, "opening-op", { ...branch, phase: "milestone", mark: "branch-selected" }),
    atPrepare(8, "opening-state", { ...branch, scope, request, state, reason })
  ];
}

const exactRecord = expected => seen => isDeepStrictEqual(seen, expected);

for (const [row, state, reason] of dispositionRows) {
  test(`current proof precedence: ${row} selects only its exact in-bracket no-work disposition`, async () => {
    const [branch, observed] = branchTape(row, state, reason);
    const earlier = { ...proxy, incarnation: "previous-proxy-owner" };
    const exact = beforePrepare(branch, observed);
    const beforeAccept = cutFixture().flatMap(event => event.producer !== "proxy" || event.sequence < 2 ? [event]
      : [
          ...(event.phase === "accept" ? [
            { ...branch, sequence: 2, at: 990005 }, { ...observed, sequence: 3, at: 990006 }
          ] : []),
          { ...event, sequence: event.sequence + 2 }
        ]);
    const negatives = [
      ["no branch marker", beforePrepare({ ...observed, sequence: 7 })],
      ["another operation", beforePrepare({ ...branch, op: "other-branch" }, observed)],
      ["another resource", beforePrepare({ ...branch, resource: "other-file-life" }, observed)],
      ["another owner incarnation", [
        ...beforePrepare({ ...observed, sequence: 7 }),
        record(earlier, 1, 200, "stream", { phase: "begin" }),
        { ...branch, ...earlier, sequence: 2, at: 201 }
      ]],
      ["another owner milestone", beforePrepare({ ...branch, mark: "service-start" }, observed)],
      ["marker follows state", beforePrepare({ ...observed, sequence: 7 }, { ...branch, sequence: 8 })],
      ["stale generation", beforePrepare(branch, { ...observed, scope: { ...scope, generation: scope.generation - 1 } })],
      ["another request", beforePrepare(branch, { ...observed, request: "other-plan-request" })],
      ["both records before accept", beforeAccept],
      ["both records after prepare", [...cutFixture(), { ...branch, sequence: 8 }, { ...observed, sequence: 9 }]]
    ];
    const reconstruct = await validatedTape([branch, observed], exact, ...negatives.map(([, tape]) => tape));
    const selected = proofPlan(reconstruct, exact, ["P3", row]);
    assert.equal(selected.coverage, true);
    assert.deepEqual([selected.rows[row].state, selected.rows[row].reason], [state, reason]);
    assert.ok(containsOwnerProof(selected, row, exactRecord(branch)), "the actual branch remains evidence");
    assert.ok(containsOwnerProof(selected, row, exactRecord(observed)), "the exact request's decision remains evidence");
    assert.ok(selected.rows[row].operations.every(op => op.records.every(event =>
      event.event !== "opening-link" && event.event !== "opening-work" && event.phase !== "end")),
    "the logical branch must not count as a physical request, service sample or completion");
    for (const [label, tape] of negatives) {
      const result = proofPlan(reconstruct, tape, ["P3", row]);
      assert.equal(result.cut.sequence, selected.cut.sequence, label);
      assert.equal(result.rows.P3.state, "completed", label);
      assert.equal(result.coverage, false, label);
      assert.notEqual(result.rows[row]?.state, state, label);
    }
  });

  test(`current proof precedence: ${row} keeps later exact physical work above the earlier branch`, async () => {
    const [branch, observed] = branchTape(row, state, reason);
    const dimensions = row === "X1" ? { statement: "probe-streams", lane: "probe" }
      : { output: "chosen-output", mapRevision: 4, pass: 2, ...(row === "P4.1" ? { segment: 0 } : {}) };
    const physical = { row, op: `actual-${row.replace(".", "-")}`, resource: branch.resource, file: branch.file, ...dimensions };
    const link = { row, op: physical.op, resource: physical.resource, file: physical.file,
      ...(row === "X1" ? {} : dimensions), edge: "actual-current-demand", scope, request };
    const start = atPrepare(9, "opening-op", { ...physical, phase: "start" });
    const attach = atPrepare(10, "opening-link", { ...link, phase: "attach" });
    const proof = row === "P4"
      ? atPrepare(11, "opening-op", { ...physical, phase: "milestone", mark: "publish-full" })
      : row === "P4.1"
        ? atPrepare(11, "opening-range", { row, op: physical.op, resource: physical.resource, file: physical.file,
          mapRevision: 4, pass: 2, segment: 0, kind: "raw-map", intervals: [[16, 24]] })
        : atPrepare(11, "opening-op", { ...physical, phase: "milestone", mark: "service-end" });
    const end = atPrepare(12, "opening-op", { ...physical, phase: "end", outcome: "success" });
    const satisfy = atPrepare(13, "opening-link", { ...link, phase: "satisfy" });
    const actual = beforePrepare(branch, observed, start, attach, proof, end, satisfy);
    const other = beforePrepare(branch, observed, start, { ...attach, request: "other-plan-request" },
      proof, end, { ...satisfy, request: "other-plan-request" });
    const replay = await validatedTape([start, attach, proof, end, satisfy], actual, other);
    const current = proofPlan(replay, actual, ["P3", row]);
    assert.equal(current.coverage, true);
    assert.equal(current.rows[row].state, "completed");
    assert.ok(current.rows[row].operations.some(op =>
      op.op === physical.op && op.resource === physical.resource && op.records.some(exactRecord(end))));
    assert.ok(containsOwnerProof(current, row, exactRecord(branch)), "the prior branch still exists in the exact prefix");
    assert.ok(containsOwnerProof(current, row, exactRecord(observed)), "the earlier scoped state is historical evidence");
    const unrelated = proofPlan(replay, other, ["P3", row]);
    assert.deepEqual([unrelated.rows[row].state, unrelated.rows[row].reason], [state, reason]);
    assert.ok(!unrelated.rows[row].operations.some(op => op.op === physical.op),
      "a real operation on the same file cannot replace the disposition of another request");
  });
}

function workerWaitTape(row, reason, mark) {
  const w = (sequence, event, fields) => record(worker, sequence, sequence * 10, event, fields);
  const target = { row, op: `physical-${row}`, resource: "worker-source-life" };
  const handoff = { scope, request, link: "accepted-add-command", resource: target.resource };
  const proxyIpc = phase => ({ ...handoff, row: "P1", op: "add-client-op", phase });
  const workerIpc = phase => ({ ...handoff, row: "W1", op: "add-worker-op", phase });
  const proxyTape = beforePrepare(atPrepare(7, "opening-witness", proxyIpc("ipc-send")),
    atPrepare(8, "opening-witness", proxyIpc("ipc-receipt")));
  const demand = { ...target, scope, request, edge: "current-worker-demand" };
  const pending = w(6, "opening-state", { ...target, scope, request, state: "blocked", reason });
  const initial = [
    w(1, "stream", { phase: "begin" }),
    w(2, "opening-witness", workerIpc("ipc-accept")),
    w(3, "opening-op", { ...target, phase: "start" }),
    w(4, "opening-link", { ...demand, phase: "attach" }),
    w(5, "opening-op", { ...target, phase: "suspend", reason }),
    pending
  ];
  const actual = [
    w(7, "opening-op", { ...target, phase: "milestone", mark }),
    w(8, "opening-op", { ...target, phase: "end", outcome: "success" }),
    w(9, "opening-link", { ...demand, phase: "satisfy" })
  ];
  const reply = seq => w(seq, "opening-witness", workerIpc("ipc-reply"));
  const stale = { ...scope, generation: scope.generation - 1 };
  const anotherDemand = { ...target, op: "other-worker-demand" };
  const other = { ...anotherDemand, scope: stale, request, edge: "stale-worker-demand" };
  return {
    proxyTape, pending, actual,
    completed: [...proxyTape, ...initial, ...actual, reply(10)],
    controls: [
      ["no terminal at the cut", [...proxyTape, ...initial, reply(7)]],
      ["terminal after the exact IPC reply", [
        ...proxyTape, ...initial, reply(7), ...actual.map(event => ({ ...event, sequence: event.sequence + 1, at: event.at + 10 }))
      ]],
      ["terminal has another operation", [
        ...proxyTape, ...initial, ...actual.slice(0, 2).map(event => ({ ...event, op: "unattached-worker-op" })), reply(9)
      ]],
      ["terminal has another source lifetime", [
        ...proxyTape, ...initial, ...actual.slice(0, 2).map(event => ({ ...event, resource: "retired-source-life" })), reply(9)
      ]],
      ["newer completed operation belongs to a stale demand", [
        ...proxyTape, ...initial, w(7, "opening-op", { ...anotherDemand, phase: "start" }),
        w(8, "opening-link", { ...other, phase: "attach" }),
        w(9, "opening-op", { ...anotherDemand, phase: "milestone", mark }),
        w(10, "opening-op", { ...anotherDemand, phase: "end", outcome: "success" }),
        w(11, "opening-link", { ...other, phase: "satisfy" }), reply(12)
      ]]
    ]
  };
}

for (const [row, reason, mark] of [
  ["W3", "first-peer-pending", "wire-first"],
  ["W4", "metadata-pending", "metadata-ready"]
]) {
  test(`current proof precedence: ${row} terminal supersedes only the same exact worker wait`, async () => {
    const { proxyTape, pending, actual, completed, controls } = workerWaitTape(row, reason, mark);
    const ipcSend = proxyTape.find(event => event.phase === "ipc-send");
    const reconstruct = await validatedTape([ipcSend, pending, ...actual], completed, ...controls.map(([, tape]) => tape));
    const selected = proofPlan(reconstruct, completed, ["P3", row]);
    assert.equal(selected.coverage, true);
    assert.equal(selected.rows[row].state, "completed");
    assert.ok(containsOwnerProof(selected, row, exactRecord(pending)), "the original logical wait remains evidence");
    assert.ok(selected.rows[row].operations.some(op =>
      op.op === pending.op && op.resource === pending.resource && op.records.some(exactRecord(actual[1]))),
    "completion belongs to the exact original physical operation");
    for (const [label, tape] of controls) {
      const result = proofPlan(reconstruct, tape, ["P3", row]);
      assert.equal(result.cut.sequence, selected.cut.sequence, label);
      assert.deepEqual([result.rows[row]?.state, result.rows[row]?.reason], ["blocked", reason], label);
      assert.ok(containsOwnerProof(result, row, exactRecord(pending)), label);
    }
  });
}

for (const [row, state, reason] of [
  ["W3", "unknown", "no-snapshot"],
  ["W5", "inapplicable", "skipped-native"]
]) {
  test(`current proof precedence: ${row} keeps an exact scoped disposition above its skipped logical operation`, async () => {
    const { proxyTape, completed } = workerWaitTape("W3", "first-peer-pending", "wire-first");
    const ipc = completed.filter(event => event.producer === "worker" && event.sequence < 3);
    const target = { row, op: `skipped-${row}`, resource: "worker-source-life" };
    const w = (sequence, event, fields) => record(worker, sequence, sequence * 10, event, fields);
    const logical = [
      w(3, "opening-op", { ...target, phase: "demand" }),
      w(4, "opening-link", { ...target, scope, request, phase: "attach", edge: "exact-worker-demand" }),
      w(5, "opening-op", { ...target, phase: "milestone", mark: "branch-selected", reason }),
      w(6, "opening-op", { ...target, phase: "end", outcome: "skipped", reason })
    ];
    const disposition = w(7, "opening-state", { ...target, scope, request, state, reason });
    const included = [...proxyTape, ...ipc, ...logical, disposition, {
      ...completed.find(event => event.phase === "ipc-reply"), sequence: 8, at: 80
    }];
    const stale = included.map(event => event === disposition
      ? { ...event, scope: { ...scope, generation: scope.generation - 1 } } : event);
    const reconstruct = await validatedTape([disposition, ...logical], included, stale);
    const exact = proofPlan(reconstruct, included, ["P3", row]);
    assert.equal(exact.coverage, true);
    assert.deepEqual([exact.rows[row].state, exact.rows[row].reason], [state, reason]);
    assert.ok(containsOwnerProof(exact, row, exactRecord(disposition)));
    assert.ok(exact.rows[row].operations.every(op => op.records.every(event =>
      event.event !== "opening-work" && event.outcome !== "success")), "a skipped step earns no physical service credit");
    const unrelated = proofPlan(reconstruct, stale, ["P3", row]);
    assert.ok(!containsOwnerProof(unrelated, row, exactRecord(stale.find(event => event.event === "opening-state"))),
      "the explicit disposition has no credit on a retired demand");
  });
}
