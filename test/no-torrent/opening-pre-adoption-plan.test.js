import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import * as contract from "../../contract/envelope.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { assertProblem } from "./helpers/problem-answers.js";

const sourceKey = "fixture-source";
const scope = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 2 });
const request = "plan-request";
const attempt = "opening-attempt";
const reason = "seek-not-adopted-at-intake";
const atoms = ["P2", "P3", "P4", "P4.1", "P5", "X1"];
const plan = Object.freeze({ mode: "hls", expectedVideos: [{ index: 0, codec: "h264" }] });
const noHeader = Symbol("absent");

async function requestPlan({ adopted = null, adoptDuring = true, traced = true, generation = "2", duplicates = false,
  lease = request, claimant = scope.consumer, source = sourceKey, error = false } = {}) {
  const app = Fastify();
  const viewers = new Viewers();
  const records = [];
  const invoked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const calls = [];
  let tick = 100;
  const trace = new SourceWaitTrace({ incarnation: "proxy-plan-intake", now: () => tick, emit: row => records.push(row),
    ownsContext: (req, selected, key, registrationViewer) => viewerRequests.traceOwnershipOf(selected, req, key, registrationViewer) });
  const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null }, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers) });
  viewers.sourceRegistered(scope.consumer, sourceKey);
  const view = viewers.get(scope.consumer);
  const select = id => assert.deepEqual(adoptSeek({ viewerRequests }, scope.consumer, { id, sourceKey, fileIndex: 0 }), { adopted: true });
  if (adopted !== null) select(adopted);
  trace.install(app);
  app.post("/api/playback-plan", (req, reply) => handleApiPlaybackPlanPost(req, reply, { viewers, viewerRequests,
    associateWaitTrace: trace.associate.bind(trace), playbackPlanner: { async getPlan(params) {
      calls.push(params);
      invoked.resolve();
      await release.promise;
      if (error) throw Object.assign(new Error("source unavailable"), { code: "SOURCE_NOT_FOUND" });
      return plan;
    } } }));
  const { page, action, revision } = scope;
  const header = { page, action, revision, consumer: claimant, seekId: SEEK_A, request };
  const headers = traced ? { "x-ttv-wait-trace": page, "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
    "x-ttv-actual-context": JSON.stringify(header) } : {};
  if (traced && lease !== noHeader) headers["x-ttv-forwarded-request-id"] = lease;
  if (traced && generation !== noHeader) headers["x-ttv-opening-generation"] = duplicates ? [generation, generation] : generation;
  let response;
  try {
    const pending = app.inject({ method: "POST", url: "/api/playback-plan", remoteAddress: "127.0.0.1", headers,
      payload: { sourceKey: source, fileIndex: 0, consumerId: scope.consumer } });
    await Promise.race([invoked.promise, pending.then(result => assert.fail(`the real route did not read the plan: ${result.statusCode}`))]);
    assert.equal(view.seek?.id ?? null, adopted, "ordinary plan intake does not adopt a viewer's seek");
    const atIntake = records.slice();
    tick = 110;
    if (adoptDuring && adopted === null) select(SEEK_A);
    const beforeReply = records.slice();
    assert.equal(viewers.get(scope.consumer), view);
    tick = 120;
    release.resolve();
    response = await pending;
    assert.equal(response.statusCode, error ? 404 : 200);
    if (error) assertProblem(response.json(), 404, { detail: "source unavailable" });
    else assert.deepEqual(response.json(), plan);
    assert.deepEqual(calls, [{ sourceKey: source, fileIndex: 0, userAgent: "" }]);
    assert.equal(view.seek?.id ?? null, adoptDuring && adopted === null ? SEEK_A : adopted,
      "only the real viewer store chooses a seek");
    return { atIntake, beforeReply, records: records.slice(), body: response.json(), calls };
  } finally {
    release.resolve();
    await app.close();
  }
}

const negative = rows => rows.filter(row => row.event === "opening-witness" && row.reason === reason);
const positive = rows => rows.filter(row => row.event === "opening-witness" && row.row === "P3" &&
  (row.phase === "accept" || row.phase === "prepare"));

test("a real plan request takes a negative intake witness to its actual reply, never a later positive scope", { timeout: 5000 }, async () => {
  const result = await requestPlan();
  const untraced = await requestPlan({ traced: false });
  assert.deepEqual([result.body, result.calls], [untraced.body, untraced.calls]);
  assert.deepEqual(untraced.records.filter(row => row.event.startsWith("opening-")), []);
  assert.ok(result.atIntake.some(row => row.event === "identity" && row.consumer === scope.consumer &&
    row.request === request && row.transport === request && row.seekId === SEEK_A),
  "the legacy intake matches the actual forwarded owner and upcoming seek");
  assert.deepEqual(positive(result.records), [], "adoption during a held reply cannot supply an intake owner");
  assert.deepEqual(result.records.filter(row => row.scope?.action === scope.action && row.event !== "opening-witness"), [],
    "an attempted diagnostic scope is never owner work or an attachment");
  assert.deepEqual(negative(result.atIntake).map(row => [row.phase, row.at]), [["reject", 100]],
    "record the negative fact before the ordinary plan is released");
  assert.deepEqual(negative(result.beforeReply).map(row => row.phase), ["reject"], "adoption is not a response");
  const bracket = negative(result.records);
  assert.deepEqual(bracket.map(row => [row.phase, row.at]), [["reject", 100], ["reject-reply", 120]]);
  assert.ok(bracket[0].sequence < bracket[1].sequence);
  for (const row of bracket) {
    assert.equal(contract.validateActualTrace(row), null);
    assert.deepEqual([row.producer, row.incarnation, row.row, row.scope, row.request, row.link],
      ["proxy", "proxy-plan-intake", "P3", scope, request, request]);
  }
});

test("current plan ownership stays positive, and only a valid trace carrier or successful reply can close a negative bracket", { timeout: 5000 }, async () => {
  const control = await requestPlan({ adopted: SEEK_A });
  assert.deepEqual(negative(control.records), []);
  for (const [label, opts] of [["another adopted seek", { adopted: SEEK_B }], ["malformed generation", { generation: "{2}" }],
    ["duplicate generation", { duplicates: true }], ["missing generation", { generation: noHeader }],
    ["missing forwarded identity", { lease: noHeader }], ["foreign viewer", { claimant: "not-the-viewer" }],
    ["different source", { source: "other-source" }]]) {
    const result = await requestPlan(opts);
    assert.deepEqual(negative(result.records), [], label);
  }
  const failed = await requestPlan({ error: true });
  assert.ok(negative(failed.records).every(row => row.phase !== "reject-reply"), "an error is not an ordinary successful reply");
  assert.deepEqual(positive(control.records).map(row => [row.phase, row.scope, row.request, row.link]),
    [["accept", scope, request, request], ["prepare", scope, request, request]],
    "the real same-seek route still emits its ordinary positive proof");
});

const b = (sequence, at, event, fields) => ({ version: 2, producer: "browser", incarnation: scope.page, sequence, at, event, ...fields });
const p = (sequence, at, event, fields) => ({ version: 2, producer: "proxy", incarnation: "proxy-skewed", sequence, at, event, ...fields });
const location = { row: "P3", scope, request, link: request };
const browserLocation = { ...location, row: "A12", attempt };
const begin = p(1, 90000, "stream", { phase: "begin" });
const rejection = p(2, 90010, "opening-witness", { ...location, phase: "reject", reason });
const rejectedReply = p(3, 90020, "opening-witness", { ...location, phase: "reject-reply", reason });
const browser = [
  b(1, 100, "stream", { phase: "begin" }),
  b(2, 100, "input", { page: scope.page, input: "gesture", kind: "open", phase: "begin", originAt: 100 }),
  b(3, 100, "action", { page: scope.page, action: scope.action, revision: scope.revision, phase: "begin", originAt: 100 }),
  b(4, 100, "identity", { page: scope.page, action: scope.action, revision: scope.revision, input: "gesture" }),
  b(5, 100, "opening-cut", { scope, attempt, kind: "intent", originAt: 100 }),
  b(6, 102, "opening-cut", { scope, attempt, kind: "early", originAt: 100 }),
  b(7, 107, "opening-witness", { ...browserLocation, phase: "send" }),
  b(8, 107, "opening-cut", { scope, attempt, request, link: request, kind: "first-dispatch", originAt: 100 }),
  b(9, 125, "opening-witness", { ...browserLocation, phase: "receipt" }),
  b(10, 126, "opening-witness", { ...browserLocation, phase: "adopt" }),
  b(11, 126, "opening-cut", { scope, attempt, request, link: request, kind: "plan", originAt: 100 })
];

function replay(proxy, page = browser, expectedAtomIds = atoms) {
  assert.equal(typeof contract.reconstructOpeningCut, "function", "the shared contract reconstructs the exact plan cut");
  return contract.reconstructOpeningCut([...proxy, ...page], { page: scope.page, action: scope.action, revision: scope.revision,
    attempt, kind: "plan", expectedAtomIds });
}

test("the exact proxy rejection bracket certifies only six current ownership unknowns, with no fabricated work", () => {
  const tape = [begin, rejection, rejectedReply];
  for (const row of [...tape, ...browser]) assert.equal(contract.validateActualTrace(row), null, `${row.event} ${row.phase ?? row.kind} is valid causal evidence`);
  const cut = replay(tape);
  assert.equal(cut.coverage, true);
  assert.deepEqual(cut.gaps, []);
  for (const id of atoms) {
    const row = cut.rows[id];
    assert.deepEqual([row.state, row.reason], ["unknown", reason], id);
    assert.deepEqual(row.operations, [], id);
  }
  const unrelated = replay(tape, browser, [...atoms, "W4"]);
  assert.equal(unrelated.coverage, false, "the negative bracket does not excuse a different physical owner entirely");
  assert.notDeepEqual([unrelated.rows.W4?.state, unrelated.rows.W4?.reason], ["unknown", reason]);
});

test("missing, cross-scope or ambiguous negative brackets cannot excuse an ordinary missing producer", () => {
  assert.equal(contract.validateActualTrace(rejectedReply), null, "the negative terminal witness is available for rejection tests");
  const valid = [begin, rejection, rejectedReply];
  assert.equal(replay(valid).coverage, true, "the exact pair is distinguishable from the broken cases");
  const wrongAttempt = browser.map(row => row.phase === "adopt" ? { ...row, attempt: "other-attempt" } : row);
  const cases = [
    ["no proxy reply", [begin, rejection]], ["no proxy intake", [begin, { ...rejectedReply, sequence: 2 }]],
    ["wrong request", [begin, rejection, { ...rejectedReply, request: "other-request" }]],
    ["wrong locator", [begin, rejection, { ...rejectedReply, link: "other-link" }]],
    ["wrong scope", [begin, rejection, { ...rejectedReply, scope: { ...scope, generation: 3 } }]],
    ["wrong owner", [begin, rejection, { ...rejectedReply, producer: "worker" }]],
    ["wrong stream", [begin, rejection, { ...rejectedReply, incarnation: "other-proxy" }]],
    ["duplicate terminal", [...valid, { ...rejectedReply, sequence: 4, at: 90021 }]],
    ["conflicting ordinary positive", [...valid, p(4, 90021, "opening-witness", { ...location, phase: "accept" }),
      p(5, 90022, "opening-witness", { ...location, phase: "prepare" })]],
    ["wrong browser attempt", valid, wrongAttempt], ["browser-only ordinary cut", []]
  ];
  for (const [label, proxy, page] of cases) {
    const result = replay(proxy, page);
    assert.equal(result.coverage, false, label);
    assert.ok(result.gaps.length > 0, label);
    assert.ok(atoms.every(id => result.rows[id]?.reason !== reason), label);
  }
});

const selectedPlan = { row: "P3", op: "ordinary-plan", resource: "plan-resource" };
const retryWait = { row: "PlanWait", op: "current-wait", resource: "plan-resource" };
const waiterEdge = "current-wait-edge";
const retry = { ...retryWait, edge: waiterEdge, request, link: request, reason: "resource-changed" };
const scopedLink = { scope, request };

function ordinaryPlan({ withWait = true, other = [], route = "P3" } = {}) {
  const events = [begin, p(2, 90001, "opening-witness", { ...location, row: route, phase: "accept" }),
    p(3, 90002, "opening-op", { ...selectedPlan, phase: "start" }),
    p(4, 90003, "opening-link", { ...selectedPlan, ...scopedLink, edge: "plan-owner", phase: "attach" })];
  if (withWait) events.push(
    p(5, 90004, "opening-op", { ...retryWait, phase: "start" }),
    p(6, 90005, "opening-link", { ...retryWait, ...scopedLink, edge: waiterEdge, phase: "attach" }),
    p(7, 90006, "opening-op", { ...retryWait, phase: "suspend", reason: "pending-result" }),
    p(8, 90007, "opening-retry", { ...retry, phase: "wake" }),
    p(9, 90008, "opening-retry", { ...retry, phase: "dispatch" }),
    p(10, 90009, "opening-op", { ...retryWait, phase: "end", outcome: "success" }),
    p(11, 90010, "opening-link", { ...retryWait, ...scopedLink, edge: waiterEdge, phase: "satisfy" }));
  events.push(...other,
    p(12, 90011, "opening-op", { ...selectedPlan, phase: "end", outcome: "success" }),
    p(13, 90012, "opening-link", { ...selectedPlan, ...scopedLink, edge: "plan-owner", phase: "satisfy" }),
    p(14, 90013, "opening-witness", { ...location, row: route, phase: "prepare" }));
  return events.map((row, i) => ({ ...row, sequence: i + 1, at: 90000 + i }));
}

const parse = { row: "A1", op: "actual-input-parse", resource: "browser-input" };
const parseLink = { ...parse, scope, attempt, edge: "actual-input-edge" };
const browserWithParse = [...browser.slice(0, 5),
  b(6, 101, "opening-op", { ...parse, phase: "start" }),
  b(7, 101, "opening-link", { ...parseLink, phase: "attach" }),
  b(8, 102, "opening-op", { ...parse, phase: "end", outcome: "success" }),
  b(9, 102, "opening-link", { ...parseLink, phase: "satisfy" }),
  ...browser.slice(5).map(row => ({ ...row, sequence: row.sequence + 4 }))];

function assertValidTape(rows) {
  for (const row of rows) assert.equal(contract.validateActualTrace(row), null, `${row.event} ${row.row ?? row.kind ?? row.phase} is valid shaped evidence`);
}

function selectedWait(tape, page = browserWithParse) {
  assertValidTape([...tape, ...page]);
  return replay(tape, page, ["PlanWait"]);
}

function assertSelectedWait(result) {
  assert.equal(result.coverage, true, "the exact sole selected PlanWait is complete");
  const wait = result.rows.PlanWait;
  assert.equal(wait.state, "completed");
  assert.ok(wait.operations.some(operation => operation.op === retryWait.op && operation.resource === retryWait.resource));
  assert.ok(wait.ownerFacts.some(fact => fact.event === "opening-retry" && fact.phase === "dispatch" &&
    fact.op === retryWait.op && fact.request === request && fact.edge === waiterEdge));
}

test("the selected PlanWait requires its actual plan route bracket even when another route has the same locator", () => {
  assertSelectedWait(selectedWait(ordinaryPlan()));
  const wrongRow = selectedWait(ordinaryPlan({ route: "A4" }));
  assert.equal(wrongRow.coverage, false, "a registration bracket is not the selected plan bracket");
  assert.ok(wrongRow.gaps.length > 0);
  assert.ok(!wrongRow.rows.PlanWait?.ownerFacts.some(fact => fact.op === retryWait.op && fact.phase === "dispatch"));
});

function otherRead({ op = "other-physical-read", edge = "other-edge", resource = retryWait.resource, invalid = false } = {}) {
  const physical = { row: "P2", op, resource };
  const link = { ...physical, edge, ...scopedLink };
  return [
    p(1, 90010, "opening-op", { ...physical, phase: "start" }),
    p(2, 90010, "opening-link", { ...link, phase: "attach" }),
    ...(invalid ? [p(3, 90010, "opening-retry", { ...physical, edge, request, link: request, phase: "dispatch", reason: "resource-changed" })] : []),
    p(4, 90010, "opening-op", { ...physical, phase: "end", outcome: "success" }),
    p(5, 90010, "opening-link", { ...link, phase: "satisfy" })
  ];
}

test("another row reusing a selected PlanWait operation or edge invalidates only the selected evidence", () => {
  assertSelectedWait(selectedWait(ordinaryPlan()));
  for (const [label, conflict] of [["same operation", { op: retryWait.op }], ["same edge", { edge: waiterEdge }]]) {
    const result = selectedWait(ordinaryPlan({ other: otherRead(conflict) }));
    assert.equal(result.coverage, false, label);
    assert.ok(result.gaps.length > 0, label);
    assert.ok(!result.rows.PlanWait?.ownerFacts.some(fact => fact.op === retryWait.op && fact.phase === "dispatch"), label);
  }
});

test("an unrelated invalid retry does not spoil a browser-only cut or the exact selected PlanWait", () => {
  const normal = ordinaryPlan();
  assertSelectedWait(selectedWait(normal));
  const unrelated = ordinaryPlan({ other: otherRead({ invalid: true, resource: "distinct-resource" }) });
  assertSelectedWait(selectedWait(unrelated));
  const local = replay([], browserWithParse, ["A1"]);
  const paired = replay(unrelated, browserWithParse, ["A1"]);
  assert.equal(local.coverage, true);
  assert.equal(local.rows.A1.state, "completed");
  assert.equal(paired.coverage, true);
  assert.deepEqual(paired.rows.A1, local.rows.A1, "unrequested malformed owner causality does not change actual parse proof");
  const missingSequence = normal.filter(row => row.sequence !== 3);
  assertValidTape(missingSequence);
  const gapped = replay(missingSequence, browserWithParse, ["A1"]);
  assert.equal(gapped.coverage, true, "a missing unrequested proxy-prefix event cannot invalidate actual browser parse proof");
  assert.deepEqual(gapped.rows.A1, local.rows.A1);
  assert.ok(gapped.rows.A1.ownerFacts.every(fact => fact.producer === "browser"), "browser-only proof must not use the incomplete remote prefix");
  assert.deepEqual(Object.keys(gapped.rows), ["A1"]);
});

test("contradictory selected positive and negative outcomes are ambiguous despite complete ordinary owner facts", () => {
  const normal = ordinaryPlan({ withWait: false });
  assertValidTape([...normal, ...browserWithParse, rejection, rejectedReply]);
  const positiveCut = replay(normal, browserWithParse, ["P3", "A1"]);
  assert.equal(positiveCut.coverage, true);
  assert.equal(positiveCut.rows.P3.state, "completed");
  assert.ok(positiveCut.rows.P3.ownerFacts.some(fact => fact.op === selectedPlan.op && fact.phase === "end" && fact.outcome === "success"));
  assert.equal(replay([begin, rejection, rejectedReply]).coverage, true, "the exact negative pair independently explains only its own unknowns");
  const withNegative = (start, end) => [normal[0], start, ...normal.slice(1, -1), end, normal.at(-1)]
    .map((row, i) => ({ ...row, sequence: i + 1, at: 90000 + i }));
  const conflict = withNegative(rejection, rejectedReply);
  assertValidTape(conflict);
  const disputed = replay(conflict, browserWithParse, ["P3", "A1"]);
  assert.equal(disputed.coverage, false, "a full independent ordinary plan cannot mask contradictory same-request rejection");
  assert.ok(disputed.gaps.length > 0);
  assert.notEqual(disputed.rows.P3?.reason, reason);
  assert.deepEqual(disputed.rows.A1, positiveCut.rows.A1, "an independent input fact survives the contradictory plan bracket");
  const anotherRequest = row => ({ ...row, request: "other-rejected-plan", link: "other-rejected-plan" });
  const distinct = replay(withNegative(anotherRequest(rejection), anotherRequest(rejectedReply)), browserWithParse, ["P3", "A1"]);
  assert.equal(distinct.coverage, true, "a different request's negative outcome cannot mute the actual positive bracket");
  assert.equal(distinct.rows.P3.state, "completed");
});

test("an earlier successful plan cannot supply the later selected plan request without its own matching bracket", () => {
  assertSelectedWait(selectedWait(ordinaryPlan()));
  const earlierRequest = "earlier-plan-request";
  const earlierLink = "earlier-plan-wire";
  const earlier = row => ({ ...row, ...(row.request ? { request: earlierRequest } : {}), ...(row.link ? { link: earlierLink } : {}) });
  const previous = ordinaryPlan().map(earlier);
  const before = [...browserWithParse.slice(0, 10), ...browserWithParse.slice(10, -1)
    .map((row, i) => ({ ...earlier(row), sequence: 11 + i, at: [103, 103, 120, 121][i] }))];
  const historicalCut = [...before, { ...earlier(browserWithParse.at(-1)), sequence: before.length + 1, at: 122 }];
  assertValidTape([...previous, ...historicalCut]);
  const historical = replay(previous, historicalCut, ["PlanWait"]);
  assert.equal(historical.coverage, true, "the genuine earlier owner's retry and plan were observable in their own cut");
  assert.ok(historical.rows.PlanWait.ownerFacts.some(fact => fact.op === retryWait.op && fact.phase === "dispatch" && fact.request === earlierRequest));
  const later = [...before, ...browserWithParse.slice(10).filter(row => row.kind !== "first-dispatch")
    .map((row, i) => ({ ...row, sequence: before.length + 1 + i, at: row.at + 20 }))];
  assertValidTape([...previous, ...later]);
  const selected = replay(previous, later, ["PlanWait"]);
  assert.equal(selected.cut.request, request);
  assert.equal(selected.coverage, false, "another answered plan in the same scope/attempt is not the missing selected bracket");
  assert.ok(selected.gaps.length > 0);
});
