import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { reconstructDeliveryCut } from "../../contract/envelope.js";
import { nativeDelivery } from "../../services/transport/delivery-observation.js";
import {
  assertNative, atom, browserCut, context, cut, deliveryPoint, deliveryScope, epoch, known, nativeRecord, openingScope, proxyOwner, recordKey,
  replay, scope, tape, target, typedRequest as admit, unavailable, unknown
} from "./helpers/forecast-prediction-fixtures.js";

function proxyTape() {
  const f = tape();
  const write = f.stream("proxy", proxyOwner, 0);
  return { ...f, write };
}
function opening(write, id, options = {}) {
  const { startAt = 100, endAt = 3100, attachedAt = startAt, chosen = scope, row = "Merge",
    alias = id, phase = "satisfy", outcome = "success", dimensions = {}, clock = epoch, acquireAt } = options;
  const op = `op-${id}`;
  const edge = `edge-${id}`;
  const fields = { row, op, resource: "native-file-lane", file: "native-file-a", output: "output-a",
    mapRevision: 4, pass: 1, segment: 0, ...dimensions };
  const link = { ...fields, edge, scope: openingScope(chosen), request: chosen.request };
  const attach = write(attachedAt, "opening-link", { ...link, phase: "attach" });
  const bind = write(attachedAt, "prediction-bind", { target: alias, epoch: clock, scope: chosen,
    actual: { kind: "opening", row, op, edge } });
  if (acquireAt !== undefined) write(acquireAt, "opening-op", { ...fields, phase: "acquire" });
  const start = write(startAt, "opening-op", { ...fields, phase: "start" });
  const end = write(endAt, "opening-op", { ...fields, phase: outcome === "cancelled" ? "discard" : "end", outcome });
  const terminal = write(endAt, "opening-link", { ...link, phase });
  return { attach, bind, start, end, terminal, op };
}

function openingScene(options = {}) {
  const f = proxyTape();
  const physicalScope = { ...scope, request: "range-request", seekId: "seek-a" };
  const forecastScope = { ...physicalScope, request: scope.request };
  admit(f.write, 20, physicalScope);
  admit(f.write, 30, forecastScope);
  const a = atom("merge", { binding: target("merge") });
  const prediction = cut(f.write, "cut-a", [a], { scope: forecastScope });
  const operation = opening(f.write, "merge", { chosen: physicalScope, ...options });
  return { ...f, operation, forecastScope, physicalScope, prediction };
}
const reportAtom = (records, selector) => replay(records, selector).cuts[0].atoms[0];
const omit = (records, row) => records.filter(value => value !== row);
const replace = (records, row, patch) => records.map(value => value === row ? { ...value, ...patch } : value);
const interval = (actual, expected) => assert.deepEqual(actual, expected);

test("opening completion uses the linked demand request, not the forecast calculation request", () => {
  const f = openingScene();
  const selected = reportAtom(f.records, { cut: "cut-a", owner: proxyOwner });
  assert.equal(selected.binding, "matched");
  assert.deepEqual(selected.actualKey, ["opening", "proxy", proxyOwner, f.operation.op]);
  assert.equal(selected.actualOutcome, "success");
  interval(selected.attribution.totalMs, [1000, 1000]);
  const noBind = reportAtom(omit(f.records, f.operation.bind));
  assert.equal(noBind.binding, "unmapped", "an identical row and segment cannot replace the physical alias");
  assert.equal(noBind.actualKey, null);
});

test("opening work cannot satisfy another edge, revision, request or native dimension", () => {
  const f = openingScene();
  const { attach, bind, terminal } = f.operation;
  assert.equal(reportAtom(f.records).binding, "matched", "control has the typed request and satisfied link");
  const variants = [
    replace(f.records, terminal, { edge: "someone-elses-edge" }),
    replace(f.records, terminal, { scope: { ...terminal.scope, consumer: "another-viewer" } }),
    replace(f.records, terminal, { scope: { ...terminal.scope, revision: 2 } }),
    replace(f.records, terminal, { scope: { ...terminal.scope, generation: "7" } }),
    replace(f.records, terminal, { request: f.forecastScope.request }),
    replace(f.records, terminal, { output: "different-output" }),
    replace(f.records, terminal, { segment: 1 }),
    replace(f.records, terminal, { phase: "retain" }),
    replace(f.records, bind, { scope: { ...bind.scope, seekId: "other-seek" } }),
    replace(f.records, bind, { scope: { ...bind.scope, attempt: "unsupported-attempt" } }),
    omit(f.records, attach)
  ];
  for (const records of variants) {
    const row = reportAtom(records);
    assert.ok(row.binding !== "matched" || row.actualOutcome !== "success", "an unrelated observation cannot prove success");
    assert.equal(row.attribution.totalMs, null);
  }
});

function jobScene() {
  const f = proxyTape();
  const { generation: _generation, ...jobScope } = scope;
  admit(f.write, 20, jobScope);
  cut(f.write, "job-cut", [atom("job-atom", { operation: "header-copy", binding: target("header-target") })], { scope: jobScope });
  const job = { job: "header-native", process: "Header", resource: "native-header", jobOwner: proxyOwner };
  const demand = { page: scope.page, action: scope.action, revision: scope.revision, job: job.job,
    jobOwner: proxyOwner, relation: "demand" };
  f.write(80, "job", { ...job, phase: "begin" });
  f.write(90, "dependency", { ...demand, phase: "attach" });
  f.write(95, "prediction-bind", { target: "header-target", epoch, scope: jobScope, actual: { kind: "job", job: job.job } });
  f.write(100, "job", { ...job, phase: "start" });
  for (const [relation, value] of [["file", 0], ["track", 0], ["output", "native-output"], ["run", "native-run"], ["segment", 0]]) {
    f.write(100, "work-link", { job: job.job, jobOwner: proxyOwner, relation, value });
  }
  const end = f.write(2600, "job", { ...job, phase: "end", outcome: "success" });
  const satisfy = f.write(2600, "dependency", { ...demand, phase: "satisfy" });
  return { ...f, job, end, satisfy };
}

test("a completed job needs its exact owner and admitted action demand", () => {
  const { records, job, satisfy } = jobScene();
  const row = reportAtom(records);
  assert.deepEqual(row.actualKey, ["job", "proxy", proxyOwner, job.job]);
  interval(row.attribution.totalMs, [500, 500]);
  for (const patch of [{ jobOwner: "other-worker" }, { revision: 2 }, { phase: "detach" }]) {
    const mismatch = reportAtom(replace(records, satisfy, patch));
    assert.ok(mismatch.binding !== "matched" || mismatch.actualOutcome !== "success");
    assert.equal(mismatch.attribution.totalMs, null);
  }
});

function deliveryScene(options = {}) {
  const { mark = 112, markPublication = 116, actualScope = scope, transport = "rtc", peer = {},
    bindTransfer = false, acceptancePredecessor, includeFinal = true, cancelBeforeFinal = false,
    contradictFinal, semanticPredecessor = false, directBeginScope = deliveryScope(actualScope),
    secondDirectBegin = false, lateDirectBegin = false, omitEofSize = false } = options;
  const f = proxyTape();
  const browser = f.stream("browser", scope.page, 10);
  const clock = { ...context(), owner: proxyOwner, epoch };
  admit(f.write, 1000);
  if (actualScope !== scope) admit(f.write, 1000, actualScope);
  admit(browser, 100, scope, "browser");
  if (actualScope !== scope) admit(browser, 100, actualScope, "browser");
  cut(f.write, "delivery-cut", [atom("report-delivery", {
    operation: "delivery", binding: target("delivered-target", "browser", scope.page),
    release: known(1001), start: known(1001), finish: known(1005), floorAt: 1001,
    resource: { state: "known", lane: "shared-link", policy: "shared" }, service: { state: "known", durationMs: 4 }
  })], { at: 1002, captureAt: 1001, originAt: 1001 });
  const rtc = transport === "rtc";
  const request = actualScope.request;
  const shared = { scope: deliveryScope(actualScope), request };
  const loader = { ...shared, op: "native-fragment", item: "segment-item-a", stream: "main", player: "player-a",
    selection: "quality-a", track: "track-a", output: "browser-output", sn: 0, level: 0, cc: 0, attempt: 0 };
  const browserPath = { ...shared, op: loader.op, direction: "down", traffic: "media",
    ...(rtc ? { wire: "body-wire", association: "browser-association-native", lane: "browser-media-lane" } : {}) };
  const flow = { ...loader, ...browserPath, row: "Drain" };
  const remote = { ...shared, row: "Drain", op: "proxy-transfer", direction: "down", traffic: "media",
    wire: "body-wire", association: "association-paired-test", lane: "proxy-media-lane" };
  const down = { ...shared, row: "HTTP", op: "direct-invocation" };
  let body;
  let header;
  let sent;
  let done;
  let receiptEdge;
  let arrived;
  let acceptedCount;
  let directBegin;
  if (rtc) browser(102, "delivery-edge", { ...flow, kind: "request-dispatch", phase: "dispatch", direction: "up" });
  const start = browser(103, "delivery-edge", { ...flow, row: "B7.v", phase: "dispatch", kind: "fragment" });
  if (rtc) {
    f.write(1003, "delivery-edge", { ...remote, kind: "request-intake", phase: "receive", direction: "up" });
    f.write(1004, "delivery-edge", { ...remote, kind: "native-send", phase: "dispatch", frameKind: "header",
      status: 200, sizeBytes: 31 });
    const { frameKind = "body", ...claim } = peer;
    const { row: _row, ...proxyCounter } = remote;
    f.write(1005, "delivery-counter", { ...proxyCounter, layer: "application-attempted",
      counter: "attempted-down", mark: "first", bytes: 0 });
    f.write(1005, "delivery-counter", { ...proxyCounter, layer: "application-attempted",
      counter: "attempted-down", mark: "sample", bytes: 41 });
    sent = f.write(1006, "delivery-edge", { ...remote, kind: "native-send", phase: "dispatch", sizeBytes: 41,
      ...(frameKind === null ? {} : { frameKind }), ...claim });
    f.write(1007, "delivery-counter", { ...proxyCounter, layer: "application-admitted",
      counter: "admitted-down", mark: "first", bytes: 0 });
    f.write(1007, "delivery-counter", { ...proxyCounter, layer: "application-admitted",
      counter: "admitted-down", mark: "sample", bytes: 41 });
    f.write(1007, "delivery-edge", { ...remote, kind: "native-send", phase: "observe", sizeBytes: 41, frameKind: "body" });
    done = f.write(1008, "delivery-edge", { ...remote, kind: "done-marker", phase: "dispatch" });
    if (contradictFinal) f.write(1009, "delivery-edge", { ...remote, kind: "done-marker", phase: "discard",
      outcome: contradictFinal, reason: contradictFinal === "failed" ? "transport-lost" : "aborted" });
    const counter = (at, layer, id, bytes, phase) => browser(at, "delivery-counter", {
      ...browserPath, layer, counter: id, mark: phase, bytes, ...(phase === "terminal" ? { totalBytes: bytes } : {})
    });
    counter(104, "application-received", "application-down", 0, "first");
    counter(105, "application-received", "application-down", 31, "sample");
    header = browser(105, "delivery-edge", { ...flow, kind: "response-receive", phase: "receive",
      frameKind: "header", status: 200, sizeBytes: 31 });
    counter(106, "body-received", "payload-down", 0, "first");
    counter(108, "body-received", "payload-down", 17, "sample");
    counter(108, "application-received", "application-down", 72, "sample");
    body = browser(108, "delivery-edge", { ...flow, kind: "response-receive", phase: "receive",
      frameKind: "body", sizeBytes: 41, predecessor: deliveryPoint(sent) });
    if (cancelBeforeFinal) browser(109, "delivery-edge", { ...flow, kind: "transfer-cancelled", phase: "discard",
      direction: "up", outcome: "cancelled", reason: "aborted" });
    counter(mark, "application-received", "application-down", 79, "terminal");
    arrived = counter(mark, "body-received", "payload-down", 17, "terminal");
    if (includeFinal) {
      receiptEdge = browser(mark, "delivery-edge", { ...flow, kind: "done-marker", phase: "receive",
        sizeBytes: 17, predecessor: deliveryPoint(done) });
    }
    acceptedCount = counter(markPublication, "body-accepted", "accepted-down", 17, "terminal");
  } else {
    const begin = { ...down, scope: directBeginScope, kind: "direct-http", phase: "begin", startedAt: 1003 };
    if (!lateDirectBegin) directBegin = f.write(1003, "delivery-edge", begin);
    if (secondDirectBegin) f.write(1003, "delivery-edge", { ...begin, op: "another-direct-invocation" });
    done = f.write(1008, "delivery-edge", { ...down, op: "direct-local-eof", kind: "local-eof", phase: "end",
      ...(omitEofSize ? {} : { sizeBytes: 17 }),
      status: 200, outcome: "success", startedAt: 1003, endedAt: 1008 });
    if (lateDirectBegin) directBegin = f.write(1008, "delivery-edge", begin);
    f.write(1008, "delivery-edge", { ...down, kind: "direct-http", phase: "end", status: 200, outcome: "success" });
    receiptEdge = browser(mark, "delivery-edge", { ...flow, kind: "response-receive", phase: "receive",
      status: 200, sizeBytes: 17, predecessor: deliveryPoint(done) });
  }
  f.write(1011, "clock-witness", { ...clock, phase: "accept", boundaryAt: 1000 });
  f.write(1011, "clock-witness", { ...clock, phase: "prepare", boundaryAt: 1010 });
  const predecessor = acceptancePredecessor === "body" ? body : acceptancePredecessor === "generic" ? start :
    acceptancePredecessor === "final" || !rtc ? receiptEdge : undefined;
  const before = f.records.findLast(row => row.producer === "browser");
  browser(markPublication, "prediction-bind", { scope: actualScope, epoch: "1770000001000", target: "delivered-target",
    actual: { kind: "delivery", row: bindTransfer ? "Drain" : "B7.v", op: loader.op, phase: "end",
      sequence: before.sequence + (bindTransfer ? 2 : 3) } });
  const acceptance = browser(markPublication, "delivery-edge", { ...flow, phase: "end", kind: "transfer-accepted",
    outcome: "success", sizeBytes: 17, ...(predecessor ? { predecessor: deliveryPoint(predecessor) } : {}),
    startedAt: 102, endedAt: mark });
  const { direction: _direction, traffic: _traffic, ...semantic } = flow;
  const end = browser(markPublication, "delivery-edge", { ...semantic, row: "B7.v", phase: "end", kind: "body-validated",
    outcome: "success", sizeBytes: 17, ...(semanticPredecessor || !rtc ? { predecessor: deliveryPoint(acceptance) } : {}),
    startedAt: 103, endedAt: mark });
  browser(Math.max(markPublication, 121), "clock-witness", { ...clock, phase: "send", boundaryAt: 100 });
  const receipt = browser(Math.max(markPublication, 121), "clock-witness", { ...clock, phase: "receipt", boundaryAt: 120 });
  const numeric = browser(Math.max(markPublication, 122), "clock", { ...clock, receivedAt: 1000, captureStart: 1002,
    captureEnd: 1005, preparedAt: 1010, sentAt: 100, receiptAt: 120, ageMinMs: 5, ageMaxMs: 18 });
  return { ...f, browser, start, end, receipt, numeric, acceptance, receiptEdge, done, body, sent, header, arrived, acceptedCount, directBegin };
}

test("delivery admits the exact predecessor and terminal sequence, not a nearby same-segment leg", () => {
  const f = deliveryScene({ semanticPredecessor: true });
  const result = reportAtom(f.records);
  assert.equal(result.binding, "matched");
  assert.deepEqual(result.actualKey?.slice(0, 4), ["delivery", "browser", scope.page, f.end.op]);
  for (const patch of [
    { predecessor: { ...deliveryPoint(f.acceptance), sequence: f.acceptance.sequence - 1 } },
    { predecessor: { ...deliveryPoint(f.acceptance), phase: "dispatch" } },
    { output: "another-output" },
    { track: "another-track" },
    { sn: 1 },
    { request: "unadmitted-request" },
    { scope: { ...f.end.scope, generation: "7" } }
  ]) {
    assert.notEqual(reportAtom(replace(f.records, f.end, patch)).binding, "matched");
  }
  const relabelled = { ...f.end, sequence: f.numeric.sequence + 1, at: f.numeric.at };
  assert.notEqual(reportAtom([...omit(f.records, f.end), relabelled]).binding, "matched");
});

test("two native request clocks give signed interval error at the admitted mark, not log publication", () => {
  const f = deliveryScene();
  const r = reportAtom(f.records, { producer: "proxy", owner: proxyOwner });
  assert.equal(r.binding, "matched");
  // Browser minus proxy offset is [-900,-890]. Browser mark 112 is
  // therefore proxy [1002,1012]; the saved point was 1005.
  assert.deepEqual(r.attribution, { state: "unallocated", totalMs: [-3, 7], inheritedMs: null, localMs: null, unallocatedMs: [-3, 7] });
});

test("outside, missing, mixed and contradictory witness clocks retain the actual but do not produce error numbers", () => {
  const f = deliveryScene();
  const outside = deliveryScene({ mark: 130, markPublication: 131 });
  assert.equal(reportAtom(f.records).binding, "matched");
  for (const [records, reason] of [
    [outside.records, "outside-bracket"],
    [omit(f.records, f.receipt), "missing-bracket"],
    [replace(f.records, f.receipt, { epoch: "1770000000001" }), "missing-bracket"],
    [replace(f.records, f.receipt, { consumer: "other-viewer" }), "missing-bracket"],
    [replace(f.records, f.receipt, { request: "other-request" }), "missing-bracket"],
    [replace(f.records, f.receipt, { boundaryAt: 119 }), "missing-bracket"],
    [[...f.records, { ...f.receipt, boundaryAt: 119 }], "clock-discontinuity"]
  ]) {
    const report = replay(records);
    const selected = report.cuts[0];
    const row = selected.atoms[0];
    assert.equal(row.binding, "matched");
    assert.equal(row.actualOutcome, "success");
    assert.deepEqual([row.attribution.totalMs, row.attribution.localMs, row.attribution.inheritedMs], [null, null, null]);
    const reasons = [row.reason, ...report.diagnostics.map(d => d.reason)];
    assert.ok(reasons.includes(reason) || reason === "clock-discontinuity" && reasons.includes("missing-bracket"));
    assert.deepEqual(selected.earliestLocal, []);
  }
});

test("same stream with a changed epoch does not make monotonic marks comparable", () => {
  const f = openingScene();
  const row = reportAtom(replace(f.records, f.operation.bind, { epoch: "1770000000001" }));
  assert.equal(row.binding, "matched");
  assert.equal(row.actualOutcome, "success");
  assert.equal(row.attribution.totalMs, null);
});

function serialScene(policy = "serial") {
  const f = proxyTape();
  admit(f.write, 20);
  const fixed = atom("serial-a", { binding: target("serial-a") });
  const downstream = atom("serial-b", { binding: target("serial-b"), release: known(2100), start: known(2100),
    finish: known(5100), service: { state: "known", durationMs: 3000 },
    predecessors: { state: "known", atoms: ["serial-a"] },
    resource: { state: "known", lane: "lane-a", policy, ...(policy === "serial" ? { predecessor: "serial-a" } : {}) }
  });
  const prediction = cut(f.write, "serial-cut", [fixed, downstream]);
  // Explicit native lane grant, separately observed from service start.
  opening(f.write, "serial-a", { startAt: 120, attachedAt: 101, acquireAt: 110, endAt: 3100 });
  opening(f.write, "serial-b", { startAt: 3200, attachedAt: 3100, endAt: 7100 });
  return { ...f, prediction };
}

test("serial attribution holds the original service duration and separates the earlier error", () => {
  const f = serialScene();
  const selected = replay(f.records).cuts[0];
  const [a, b] = selected.atoms;
  assert.deepEqual(a.attribution, { state: "allocated", totalMs: [1000, 1000], inheritedMs: [10, 10],
    localMs: [990, 990], unallocatedMs: null });
  // Actual B starts at 3200, but its captured predecessors and lane
  // release it at 3100. The counterfactual is 3100+3000, not 3200+3000.
  assert.deepEqual(b.attribution, { state: "allocated", totalMs: [2000, 2000], inheritedMs: [1000, 1000],
    localMs: [1000, 1000], unallocatedMs: null });
  assert.equal(selected.earliestLocal.length, 1);
  const [earliest] = selected.earliestLocal;
  assert.ok(earliest === 1 || earliest?.ordinal === 1 || JSON.stringify(earliest).includes("serial-a"),
    "the first local error belongs to serial-a");
});

test("a later physical start cannot fill a missing lane release or shared service model", () => {
  const f = serialScene();
  const shared = serialScene("shared");
  const unresolved = replace(f.records, f.prediction.rows[1],
    { resource: unknown("missing-resource") });
  for (const rows of [unresolved, shared.records]) {
    const selected = replay(rows).cuts[0].atoms[1];
    assert.equal(selected.binding, "matched");
    assert.deepEqual(selected.attribution, { state: "unallocated", totalMs: [2000, 2000], inheritedMs: null,
      localMs: null, unallocatedMs: [2000, 2000] });
  }
});

test("changing later outcomes cannot add evidence to an immutable or unmapped capture", () => {
  const f = openingScene();
  const capture = f.records.slice(0, f.records.indexOf(f.operation.attach));
  const before = replay(capture).cuts[0];
  const after = replay(f.records).cuts[0];
  assert.deepEqual(after.header, before.header);
  assert.deepEqual(after.atoms[0].prediction, before.atoms[0].prediction);
  assert.equal(before.atoms[0].binding, "unmapped");
  assert.equal(after.atoms[0].binding, "matched");
  const noAlias = replace(f.records, f.prediction.rows[0], { binding: { state: "unmapped", reason: "missing-identity" } });
  assert.equal(reportAtom(noAlias).binding, "unmapped");
});

test("conflicting duplicate stream slots never turn a cut into first-or-last wins", () => {
  const f = openingScene();
  const row = f.prediction.rows[0];
  const duplicate = Object.fromEntries(Object.entries(row).reverse());
  assert.deepEqual(replay([...f.records, duplicate]), replay(f.records));
  const conflict = { ...row, finish: known(2300) };
  for (const records of [[conflict, ...f.records], [...f.records, conflict]]) {
    const result = replay(records);
    assert.equal(result.cuts[0].completeness, "conflicted");
    assert.equal(result.counts.completeCuts, 0);
    assert.equal(result.counts.matchedAtoms, 0);
  }
});

test("a seal cannot hide missing ordinals, a dependency cycle or an orphan transaction", () => {
  const f = proxyTape();
  admit(f.write, 20);
  const a = unavailable("a", "metadata");
  const b = unavailable("b", "report");
  const prediction = cut(f.write, "integrity-cut", [a, b]);
  assert.equal(replay(f.records).cuts[0].completeness, "complete", "unknown facts are still captured facts");
  assert.equal(replay(omit(f.records, prediction.rows[0])).cuts[0].completeness, "incomplete");
  const { version, producer, incarnation, sequence, at } = prediction.rows[0];
  const withLoss = [...omit(f.records, prediction.rows[0]),
    { version, producer, incarnation, sequence, at, event: "loss", reason: "overflow", count: 1 }];
  assert.equal(replay(withLoss).cuts[0].completeness, "incomplete");
  const duplicateOrdinal = replace(f.records, prediction.rows[1], { ordinal: 1 });
  assert.notEqual(replay(duplicateOrdinal).cuts[0].completeness, "complete");
  const cycle = replace(replace(f.records, prediction.rows[0], { predecessors: { state: "known", atoms: ["b"] } }),
    prediction.rows[1], { predecessors: { state: "known", atoms: ["a"] } });
  assert.notEqual(replay(cycle).cuts[0].completeness, "complete");
  const orphan = replay([prediction.seal]).cuts[0];
  assert.equal(orphan.header, null);
  assert.equal(orphan.completeness, "incomplete");
});

test("retained polls resolve to the original result, but independent cuts share only the actual execution", () => {
  const f = proxyTape();
  const a = atom("merge", { binding: target("merge") });
  const pollScope = { ...scope, request: "poll-request" };
  admit(f.write, 22);
  cut(f.write, "continuity", [a], { kind: "proxy-continuity", result: "result-one" });
  admit(f.write, 72, pollScope);
  f.write(73, "prediction-reference", { kind: "proxy-continuity", state: "running", scope: pollScope, result: "result-one" });
  f.write(74, "prediction-reference", { kind: "proxy-continuity", state: "retained", scope: pollScope, result: "result-one" });
  f.write(75, "prediction-reference", { kind: "proxy-continuity", state: "retained", scope: pollScope, result: "missing-result" });
  cut(f.write, "startup-new", [{ ...a, finish: known(2300) }], { at: 80, captureAt: 79, originAt: 78 });
  opening(f.write, "merge");
  const result = replay(f.records);
  assert.equal(result.counts.cuts, 2);
  assert.equal(result.counts.matchedAtoms, 2);
  assert.equal(result.counts.distinctActuals, 1);
  assert.equal(result.counts.retainedReferences, 1);
  assert.equal(result.counts.runningReferences, 1);
  assert.equal(result.counts.unresolvedReferences, 1);
  for (const reference of result.references.filter(row => row.state !== "unresolved-origin")) {
    assert.deepEqual(reference.originCut, ["proxy", proxyOwner, "continuity"]);
  }
  assert.equal(result.cuts.find(c => c.key[2] === "continuity").header.originAt, 55);
  cut(f.write, "competing-origin", [a], { kind: "proxy-continuity", result: "result-one", at: 3200,
    captureAt: 3199, originAt: 3198 });
  const conflicted = replay(f.records);
  assert.ok(conflicted.references.every(row => row.originCut === null && row.state === "unresolved-origin"));
});

test("a competing alias never wins by time or stream order", () => {
  const f = openingScene();
  const first = reportAtom(f.records);
  assert.equal(first.binding, "matched");
  opening(f.write, "another-merge", { alias: "merge", chosen: f.physicalScope, startAt: 3200, endAt: 3500 });
  const row = reportAtom(f.records.slice().reverse());
  assert.equal(row.binding, "ambiguous");
  assert.equal(row.actualKey, null);
});

function frameScene(options = {}) {
  const f = tape();
  const { chosen = { page: scope.page, action: scope.action, revision: scope.revision }, before, ...patch } = options;
  const browser = f.stream("browser", chosen.page, 1);
  const core = { page: chosen.page, action: chosen.action, revision: chosen.revision };
  const frameScope = { ...core, seekId: chosen.seekId ?? null,
    ...(chosen.consumer === undefined ? {} : { consumer: chosen.consumer }) };
  browser(1, "action", { ...core, phase: "begin", originAt: 1, kind: "open" });
  before?.(browser);
  const prediction = browserCut(browser, "original-frame-cut", { scope: chosen, ...patch });
  return { ...f, browser, core, frameScope, prediction };
}
function confirmed(f, frameAt = 120) {
  return f.browser(145, "frame-observation", { ...f.frameScope, phase: "confirmed",
    frameAt, confirmedAt: 140, mediaTime: 0.25, presentedFrames: 2 });
}
function display(f, at, phase, patch = {}) {
  return f.browser(at, "display-observation", { ...f.frameScope, phase, forecastRevision: 1, overlaySequence: 4, ...patch });
}
function fullDisplayRows(value) {
  if (!value || typeof value !== "object") return [];
  if (value.event === "display-observation") return [value];
  return Object.values(value).flatMap(fullDisplayRows);
}

test("browser frame attribution uses canonical frame time and the original action origin", () => {
  const f = frameScene();
  const frame = confirmed(f);
  f.browser(145, "action", { ...f.core, phase: "end", originAt: 1, endedAt: 120, outcome: "success" });
  const result = replay(f.records).cuts[0];
  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.frame, { record: recordKey(frame), frameAt: 120, confirmedAt: 140, elapsedMs: 110, errorMs: [20, 20] });
  assert.equal(replay(replace(f.records, frame, { revision: 2 })).cuts[0].frame, null);
  assert.equal(replay(replace(f.records, frame, { frameAt: 60 })).cuts[0].frame, null, "equal time is not a pre-frame prediction");
});

test("a bounded-only browser endpoint reports an error interval without a fabricated display point", () => {
  const f = frameScene({ endpoint: { earliestAt: 90, latestAt: 130 } });
  confirmed(f);
  const selected = replay(f.records).cuts[0];
  assert.equal(selected.header.endpoint.pointAt, undefined);
  interval(selected.frame.errorMs, [-10, 30]);
  assert.deepEqual(selected.display, []);
});

test("overlay evidence stays with its original revision and overlay sequence without becoming paint proof", () => {
  const f = frameScene();
  const rendered = display(f, 80, "rendered", {
    rawSeconds: 0.02, label: "0.020 seconds until playback", deadline: 100, visible: true, paintObserved: false
  });
  const miss = display(f, 105, "miss", { deadline: 100, reason: "expired" });
  const cleared = display(f, 106, "cleared", { overlaySequence: 5, reason: "replaced" });
  display(f, 108, "unshown", { forecastRevision: 2, reason: "not-observed" });
  display(f, 109, "unshown", { revision: 2, reason: "not-observed" });
  confirmed(f);
  const selected = replay(f.records).cuts[0];
  assert.deepEqual(selected.display.map(fullDisplayRows), [[rendered, miss], [cleared]]);
  const mismatch = { ...rendered, deadline: 101 };
  const changedReport = replay(replace(f.records, rendered, { deadline: mismatch.deadline }));
  const changed = changedReport.cuts[0];
  assert.equal(changed.header.endpoint.pointAt, 100);
  interval(changed.frame.errorMs, [20, 20]);
  assert.deepEqual(changed.display.map(fullDisplayRows), [[mismatch, miss], [cleared]]);
  assert.ok(changedReport.diagnostics.some(row => row.reason === "scope-mismatch" &&
    JSON.stringify(row.record) === JSON.stringify(recordKey(rendered))));
});

test("cancellation, no-frame and absent terminal stay distinct from successful or zero-duration work", () => {
  for (const [outcome, disposition] of [["cancelled", "cancelled"], ["no-frame", "no-frame"], [null, "censored"]]) {
    const f = frameScene({ state: "unknown", reason: "model-unavailable", endpoint: {} });
    if (outcome) f.browser(90, "action", { ...f.core, phase: "end", originAt: 1, endedAt: 90, outcome });
    const result = replay(f.records).cuts[0];
    assert.equal(result.completeness, "complete");
    assert.equal(result.disposition, disposition);
    assert.equal(result.frame, null);
    assert.equal(result.atoms.length, 8);
    assert.ok(result.atoms.every(row => row.attribution.totalMs === null));
  }
  const f = openingScene();
  const cancelled = replace(replace(f.records, f.operation.end, { phase: "discard", outcome: "cancelled" }),
    f.operation.terminal, { phase: "detach", reason: "stale-result" });
  const row = reportAtom(cancelled);
  assert.equal(row.actualOutcome, "cancelled");
  assert.equal(row.attribution.totalMs, null);
});

test("every declared atom can arrive while a producer sequence slot inside the capture is missing", () => {
  const f = proxyTape();
  admit(f.write, 20);
  const header = f.write(61, "prediction-cut", { phase: "begin", cut: "occasion", kind: "proxy-startup", scope,
    epoch, captureAt: 60, originAt: 55, atoms: 1, state: "known" });
  const unrelated = f.write(61, "identity", context({ ...scope, request: "unrelated" }));
  const predicted = f.write(61, "prediction-atom", { cut: header.cut, ordinal: 1, ...atom("work") });
  f.write(61, "prediction-cut", { phase: "seal", cut: header.cut, atoms: 1, state: "complete" });
  const after = f.write(62, "identity", context({ ...scope, request: "after-seal" }));
  f.write(63, "identity", context({ ...scope, request: "later" }));
  assert.equal(replay(f.records).cuts[0].completeness, "complete");
  assert.equal(replay(omit(f.records, after)).cuts[0].completeness, "complete");
  const incomplete = replay(omit(f.records, unrelated)).cuts[0];
  assert.deepEqual(incomplete.atoms.map(row => row.prediction), [predicted]);
  assert.equal(incomplete.completeness, "incomplete");
});

test("typed request admission after a structurally whole proxy cut cannot admit that cut", () => {
  for (const late of [false, true]) {
    const f = proxyTape();
    if (!late) admit(f.write, 20);
    const original = cut(f.write, "native-cut", [atom("native")]);
    if (late) admit(f.write, 80);
    const report = replay(f.records);
    assert.ok(f.records.includes(original.rows[0]) && f.records.includes(original.seal));
    assert.equal(report.counts.completeCuts, late ? 0 : 1);
  }
});

test("a retained alias does not cross an independently admitted action or demand", () => {
  const f = proxyTape();
  admit(f.write, 20);
  cut(f.write, "origin", [atom("original")], { kind: "proxy-continuity", result: "same-result" });
  const polls = [{}, { action: "other-action" }, { revision: 2 }, { consumer: "another-viewer" },
    { seekId: "another-seek" }, { generation: "7" }].map((patch, i) => {
    const chosen = { ...scope, request: `poll-${i}`, ...patch };
    admit(f.write, 70 + 2 * i, chosen);
    return f.write(71 + 2 * i, "prediction-reference", { kind: "proxy-continuity", state: "retained", scope: chosen,
      result: "same-result" });
  });
  const report = replay(f.records);
  assert.equal(report.counts.completeCuts, 1);
  assert.equal(report.counts.retainedReferences, 1);
  assert.equal(report.counts.unresolvedReferences, polls.length - 1);
  for (const [i, poll] of polls.entries()) {
    const actual = report.references.find(row => JSON.stringify(row.record) === JSON.stringify(recordKey(poll)));
    assert.deepEqual([actual?.state, actual?.originCut], i === 0
      ? ["retained", ["proxy", proxyOwner, "origin"]] : ["unresolved-origin", null]);
  }
});

test("a new pre-frame revision supersedes its predecessor without double-counting the physical frame", () => {
  const f = frameScene();
  const newer = browserCut(f.browser, "new-frame-cut", { at: 85, captureAt: 80, originAt: 80, forecastRevision: 2,
    endpoint: { earliestAt: 110, latestAt: 110, pointAt: 110 } });
  const frame = confirmed(f);
  const report = replay(f.records);
  const old = report.cuts.find(row => row.key[2] === f.prediction.header.cut);
  const current = report.cuts.find(row => row.key[2] === newer.header.cut);
  assert.equal(old.disposition, "superseded");
  assert.deepEqual(old.header, f.prediction.header);
  assert.equal(current.disposition, "completed");
  assert.deepEqual(current.frame, { record: recordKey(frame), frameAt: 120, confirmedAt: 140, elapsedMs: 110, errorMs: [10, 10] });
  assert.equal(report.counts.distinctActuals, 1);
});

test("eight distinct browser atom IDs do not fill a missing required browser operation", () => {
  const f = frameScene();
  assert.equal(replay(f.records).cuts[0].completeness, "complete");
  const permission = f.prediction.rows.find(row => row.operation === "permission");
  const invalid = replace(f.records, permission, { operation: "report" });
  const report = replay(invalid);
  assert.equal(report.counts.completeCuts, 0);
  assert.equal(report.cuts[0].header.atoms, 8);
});

test("calculation scope and actual scope must agree even when both native demands are independently valid", () => {
  for (const [label, patch] of [["different seek", { seekId: "seek-b" }], ["typed generation", { generation: "7" }]]) {
    const f = proxyTape();
    const calculation = { ...scope, seekId: "seek-a" };
    const exact = { ...calculation, request: "linked-demand" };
    const other = { ...exact, ...patch };
    admit(f.write, 10, calculation);
    admit(f.write, 20, other);
    cut(f.write, "projected", [atom("merge", { binding: target("merge") })], { scope: calculation });
    cut(f.write, "actual-scope-control", [atom("merge", { binding: target("merge") })],
      { at: 80, captureAt: 79, originAt: 78, scope: other });
    opening(f.write, "merge", { chosen: other });
    assert.equal(reportAtom(f.records, { cut: "actual-scope-control" }).binding, "matched");
    const result = reportAtom(f.records, { cut: "projected" });
    assert.equal(result.binding, "unmapped", label);
    assert.equal(result.actualKey, null, label);
  }
});

test("one delivery terminal sequence cannot win over a contradictory native outcome on the same operation", () => {
  const f = deliveryScene();
  assert.equal(reportAtom(f.records).binding, "matched");
  const contradictory = f.browser(123, "delivery-edge", { ...f.end, at: 123, sequence: f.numeric.sequence + 1,
    outcome: "failed", reason: "failed" });
  const row = reportAtom(f.records);
  assert.notEqual(row.binding, "matched");
  assert.equal(row.actualKey, null);
  assert.equal(row.attribution.totalMs, null);
  assert.notEqual(contradictory.sequence, f.end.sequence);
});

test("an opaque alias cannot refer to different physical operations under separate admitted demands", () => {
  const f = openingScene();
  const foreign = { ...f.physicalScope, action: "foreign-action", revision: 2, request: "foreign-demand" };
  admit(f.write, 3110, foreign);
  cut(f.write, "foreign-cut", [atom("merge", { binding: target("merge") })],
    { at: 3120, captureAt: 3119, originAt: 3118, scope: foreign });
  const firstTape = f.records.slice();
  assert.equal(reportAtom(firstTape, { cut: "cut-a" }).binding, "matched");
  const other = opening(f.write, "foreign-merge", { chosen: foreign, alias: "merge", startAt: 3200, endAt: 3500 });
  assert.equal(reportAtom(omit(f.records, f.operation.bind), { cut: "foreign-cut" }).binding, "matched");
  assert.notEqual(other.op, f.operation.op);
  const report = replay(f.records);
  assert.deepEqual(report.cuts.map(row => [row.atoms[0].binding, row.atoms[0].actualKey]),
    [["ambiguous", null], ["ambiguous", null]]);
});

test("a perfect clock quartet for the calculation request cannot time another admitted request", () => {
  assert.deepEqual(reportAtom(deliveryScene().records).attribution.totalMs, [-3, 7]);
  const f = deliveryScene({ actualScope: { ...scope, request: "another-admitted-request" } });
  const row = reportAtom(f.records);
  assert.equal(row.binding, "matched");
  assert.equal(row.actualOutcome, "success");
  assert.deepEqual(row.actualKey?.slice(0, 4), ["delivery", "browser", scope.page, f.end.op]);
  assert.equal(row.reason, "missing-bracket");
  assert.deepEqual(row.attribution, { state: "unavailable", totalMs: null, inheritedMs: null, localMs: null, unallocatedMs: null });
});

test("successful physical Merge retains an exact stale detach as a separate demand outcome", () => {
  const f = proxyTape();
  const detached = { ...scope, action: "another-action", revision: 2, request: "cancelled-demand" };
  admit(f.write, 10);
  admit(f.write, 20, detached);
  const predicted = atom("merge", { binding: target("same-merge") });
  cut(f.write, "a-satisfied", [predicted]);
  cut(f.write, "b-detached", [predicted], { at: 71, captureAt: 70, originAt: 65, scope: detached });
  const dimensions = { row: "Merge", op: "shared-native", resource: "file-lane", file: "shared-file",
    output: "shared-output", mapRevision: 4, pass: 1, segment: 0 };
  const attached = [scope, detached].map((chosen, i) => {
    const link = { ...dimensions, edge: `edge-${i}`, scope: openingScope(chosen), request: chosen.request };
    f.write(80 + 2 * i, "opening-link", { ...link, phase: "attach" });
    f.write(81 + 2 * i, "prediction-bind", { scope: chosen, epoch, target: "same-merge",
      actual: { kind: "opening", row: dimensions.row, op: dimensions.op, edge: link.edge } });
    return link;
  });
  f.write(90, "opening-op", { ...dimensions, phase: "acquire" });
  f.write(100, "opening-op", { ...dimensions, phase: "start" });
  f.write(3100, "opening-op", { ...dimensions, phase: "end", outcome: "success" });
  f.write(3100, "opening-link", { ...attached[0], phase: "satisfy" });
  const detach = f.write(3100, "opening-link", { ...attached[1], phase: "detach", reason: "stale-result" });
  const report = replay(f.records);
  const [yes, no] = report.cuts.map(row => row.atoms[0]);
  const key = ["opening", "proxy", proxyOwner, dimensions.op];
  assert.deepEqual([yes.binding, yes.actualOutcome, yes.actualKey], ["matched", "success", key]);
  assert.deepEqual(yes.attribution.totalMs, [1000, 1000]);
  assert.deepEqual([no.binding, no.actualOutcome, no.actualKey], ["matched", "cancelled", key]);
  assert.equal(no.attribution.totalMs, null);
  assert.equal(no.attribution.localMs, null);
  assert.deepEqual(report.cuts[1].earliestLocal, []);
  assert.equal(report.counts.distinctActuals, 1);
  assert.deepEqual(report.actuals.map(row => row.key), [key]);
  assert.equal(reportAtom(omit(f.records, detach), { cut: "b-detached" }).binding, "unmapped",
    "physical end without the demand's terminal link does not prove a detachment");
});

function causalInputs({ floor = 3500, lane = "native-file-lane", hasDependency = true, dependencyGrant = true } = {}) {
  const f = proxyTape();
  admit(f.write, 20);
  cut(f.write, "three-inputs", [
    atom("dependency", { binding: target("dependency"), resource: { state: "known", lane: "other-lane", policy: "serial" } }),
    atom("occupant", { binding: target("occupant"), finish: known(3100),
      service: { state: "known", durationMs: 3000 } }),
    atom("dependent", { binding: target("dependent"), floorAt: floor, release: known(floor), start: known(floor),
      finish: known(floor + 1000), service: { state: "known", durationMs: 1000 },
      predecessors: { state: "known", atoms: ["dependency"] },
      resource: { state: "known", lane: "lane-a", policy: "serial", predecessor: "occupant" } })
  ]);
  if (hasDependency) {
    // Events interleave in one native stream; the dependency and occupant are different physical lanes.
    const fields = { row: "Merge", op: "dependency-op", resource: "dependency-lane",
      file: "dependency-file", segment: 0 };
    const link = { ...fields, edge: "dependency-edge", scope: openingScope(), request: scope.request };
    f.write(90, "opening-link", { ...link, phase: "attach" });
    f.write(91, "prediction-bind", { target: "dependency", epoch, scope,
      actual: { kind: "opening", row: fields.row, op: fields.op, edge: link.edge } });
    if (dependencyGrant) f.write(100, "opening-op", { ...fields, phase: "acquire" });
    f.write(110, "opening-op", { ...fields, phase: "start" });
    opening(f.write, "occupant", { startAt: 1150, attachedAt: 1000, acquireAt: 1100, endAt: 4100 });
    f.write(5100, "opening-op", { ...fields, phase: "end", outcome: "success" });
    f.write(5100, "opening-link", { ...link, phase: "satisfy" });
  } else {
    opening(f.write, "occupant", { startAt: 1150, attachedAt: 1000, acquireAt: 1100, endAt: 4100 });
  }
  opening(f.write, "dependent", { attachedAt: 5600, startAt: 5800, endAt: 7500, dimensions: { resource: lane } });
  return f;
}

test("actual dependency, original floor and native lane custody are independent attribution inputs", () => {
  for (const [name, options, expected] of [
    ["dependency wins over lane and floor", {}, { state: "allocated", totalMs: [3000, 3000],
      inheritedMs: [1600, 1600], localMs: [1400, 1400], unallocatedMs: null }],
    ["original not-before floor wins", { floor: 5500 }, { state: "allocated", totalMs: [1000, 1000],
      inheritedMs: [0, 0], localMs: [1000, 1000], unallocatedMs: null }],
    ["observed occupant on another native lane", { lane: "different-native-lane" }, null],
    ["required predecessor has no actual", { hasDependency: false }, null]
  ]) {
    const [dependency, occupant, dependent] = replay(causalInputs(options).records).cuts[0].atoms;
    assert.equal(dependency.binding, options.hasDependency === false ? "unmapped" : "matched", name);
    assert.equal(occupant.binding, "matched", name);
    assert.equal(dependent.binding, "matched", name);
    assert.deepEqual(dependent.attribution, expected ?? { state: "unallocated", totalMs: [3000, 3000],
      inheritedMs: null, localMs: null, unallocatedMs: [3000, 3000] }, name);
  }
});

test("earliest local error is not attributed past a causally unresolved matched prerequisite", () => {
  const result = replay(causalInputs({ dependencyGrant: false }).records).cuts[0];
  const [dependency, occupant, dependent] = result.atoms;
  assert.equal(dependency.binding, "matched");
  assert.equal(dependency.attribution.state, "unallocated");
  assert.deepEqual(dependency.attribution.totalMs, [3000, 3000]);
  assert.deepEqual(occupant.attribution.localMs, [0, 0], "the unrelated native prior occupant has no local error");
  assert.deepEqual(dependent.attribution.localMs, [1400, 1400], "the downstream split itself is still provable");
  assert.deepEqual(result.earliestLocal, []);
});

test("a matched native job needs a prior lane grant, serial policy and contemporaneous service sample", () => {
  const sample = { id: "rate-a", scope: "scope-a", validity: "valid", owner: proxyOwner, epoch,
    startedAt: 10, completedAt: 55 };
  for (const [name, grant, policy, evidence, allocated] of [
    ["serial with independent grant", 110, "serial", sample, true],
    ["actual start alone", undefined, "serial", sample, false],
    ["parallel with independent grant", 110, "parallel", sample, false],
    ["sample becomes available after capture", 110, "serial", { ...sample, completedAt: 65 }, false]
  ]) {
    const f = proxyTape();
    admit(f.write, 20);
    cut(f.write, "sampled", [atom("service", { binding: target("service"),
      resource: { state: "known", lane: "forecast-lane", policy },
      work: { state: "known", amount: 4, unit: "input-ranges" },
      service: { state: "known", rate: 2, unit: "input-ranges", sample: evidence } })]);
    opening(f.write, "service", { attachedAt: 101, startAt: 120, acquireAt: grant, endAt: 3100 });
    const row = reportAtom(f.records);
    assert.equal(row.binding, "matched", name);
    assert.deepEqual(row.attribution, allocated
      ? { state: "allocated", totalMs: [1000, 1000], inheritedMs: [10, 10], localMs: [990, 990], unallocatedMs: null }
      : { state: "unallocated", totalMs: [1000, 1000], inheritedMs: null, localMs: null, unallocatedMs: [1000, 1000] }, name);
  }
});

test("an early running reference resolves to the later unique cut without making an early retained reference valid",
  () => {
    const f = proxyTape();
    admit(f.write, 20);
    const poll = (at, request, state) => {
      const chosen = { ...scope, request };
      admit(f.write, at, chosen);
      return f.write(at, "prediction-reference", { kind: "proxy-continuity", state, scope: chosen, result: "same-run" });
    };
    const early = [poll(33, "in-flight", "running"), poll(38, "premature-retained", "retained")];
    const pendingRecords = f.records.slice();
    const prediction = cut(f.write, "original", [atom("original")], { kind: "proxy-continuity", result: "same-run" });
    const retained = poll(71, "after-original", "retained");
    const originCut = ["proxy", proxyOwner, prediction.header.cut];
    const pending = replay(pendingRecords);
    assert.equal(pending.counts.cuts, 0);
    assert.deepEqual(pending.references.map(row => [row.state, row.originCut]),
      Array(2).fill(["unresolved-origin", null]));
    const report = replay(f.records);
    assert.deepEqual(report.cuts.map(row => row.header), [prediction.header]);
    assert.deepEqual(report.references, [
      { record: recordKey(early[0]), state: "running", originCut },
      { record: recordKey(early[1]), state: "unresolved-origin", originCut: null },
      { record: recordKey(retained), state: "retained", originCut }
    ]);
  });

function withNativeOrder(records, order) {
  const sequences = order.map(row => row.sequence).sort((a, b) => a - b);
  return records.map(row => {
    const i = order.indexOf(row);
    return i < 0 ? row : { ...row, sequence: sequences[i] };
  });
}

test("a native opening or job demand cannot be satisfied before the owner's exact completion sequence",
  () => {
    const nativeOpening = openingScene({ attachedAt: 3100, startAt: 3100 });
    const { attach, bind, start, end, terminal } = nativeOpening.operation;
    assert.deepEqual([attach.at, bind.at, start.at, end.at, terminal.at], Array(5).fill(3100));
    const job = jobScene();
    assert.equal(job.end.at, job.satisfy.at);
    const contradictory = [
      ["opening satisfy before end", withNativeOrder(nativeOpening.records, [terminal, end])],
      ["opening attach after physical end", withNativeOrder(nativeOpening.records, [start, end, attach, bind, terminal])],
      ["opening bind before attach", withNativeOrder(nativeOpening.records, [bind, attach])],
      ["job satisfy before end", withNativeOrder(job.records, [job.satisfy, job.end])]
    ];
    const early = openingScene();
    const detached = { ...early.operation.terminal, phase: "detach", reason: "stale-result", at: early.operation.start.at + 1 };
    const earlyDetach = withNativeOrder(early.records.map(row => row === early.operation.terminal ? detached : row),
      [detached, early.operation.end]);
    for (const [, rows] of contradictory) assertNative(rows);
    assertNative(earlyDetach);

    const valid = reportAtom(nativeOpening.records);
    assert.deepEqual([valid.binding, valid.actualOutcome, valid.attribution.totalMs], ["matched", "success", [1000, 1000]]);
    const jobControl = reportAtom(job.records);
    assert.deepEqual([jobControl.binding, jobControl.actualOutcome, jobControl.attribution.totalMs],
      ["matched", "success", [500, 500]]);
    for (const [label, rows] of contradictory) {
      const row = reportAtom(rows);
      assert.ok(row.binding !== "matched" || row.actualOutcome !== "success", label);
      assert.equal(row.attribution.totalMs, null, label);
    }
    const row = reportAtom(earlyDetach);
    assert.deepEqual([row.binding, row.actualOutcome, row.attribution.totalMs], ["matched", "cancelled", null]);
  });

test("a truly late prerequisite leaves a known dependent total without inherited or local attribution",
  () => {
    const f = causalInputs();
    const cases = [
      ["prerequisite before dependent start", 5100, { state: "allocated", totalMs: [3000, 3000],
        inheritedMs: [1600, 1600], localMs: [1400, 1400], unallocatedMs: null }],
      ["prerequisite after start", 7000, null],
      ["prerequisite after finish", 8500, null]
    ].map(([label, dependencyEnd, expected]) => {
      // Preserve the work identities and each native chain. Moving the independent
      // lane's acquire and start with its end keeps its own service exactly priced.
      const marks = { acquire: dependencyEnd - 2000, start: dependencyEnd - 1990,
        end: dependencyEnd, satisfy: dependencyEnd };
      const records = f.records.map(row => row.op === "dependency-op" && Object.hasOwn(marks, row.phase)
        ? { ...row, at: marks[row.phase] } : row)
        .sort((a, b) => a.at - b.at || a.sequence - b.sequence)
        .map((row, i) => ({ ...row, sequence: i + 1 }));
      assertNative(records);
      return { label, records, expected };
    });
    for (const { label, records, expected } of cases) {
      const result = replay(records).cuts[0];
      const [dependency, occupant, dependent] = result.atoms;
      assert.ok(result.atoms.every(row => row.binding === "matched" && row.actualOutcome === "success"), label);
      assert.deepEqual(dependency.attribution.localMs, [0, 0], label);
      assert.deepEqual(occupant.attribution.localMs, [0, 0], label);
      assert.deepEqual(dependent.attribution, expected ?? { state: "unallocated", totalMs: [3000, 3000],
        inheritedMs: null, localMs: null, unallocatedMs: [3000, 3000] }, label);
      assert.equal(result.earliestLocal.length, expected ? 1 : 0, label);
    }
  });

test("a browser body receipt must cite the proxy's exact native body dispatch to prove the transfer", () => {
  const control = deliveryScene({ bindTransfer: true });
  const badPeers = [
    ["successful native return observation", { phase: "observe" }],
    ["dispatch for a header, not a body", { frameKind: "header" }],
    ["dispatch for another traffic class", { traffic: "init" }],
    ["failed native send", { kind: "native-ambiguous", phase: "discard", frameKind: null,
      outcome: "failed", reason: "transport-lost" }]
  ].map(([label, peer]) => {
    const f = deliveryScene({ bindTransfer: true, peer });
    for (const key of ["scope", "request", "wire"]) assert.deepEqual(f.sent[key], f.body[key], label);
    assert.notEqual(f.sent.association, f.body.association, label);
    assert.deepEqual(f.body.predecessor, deliveryPoint(f.sent), label);
    assertNative(f.records);
    return { label, records: f.records };
  });
  const matched = reportAtom(control.records);
  assert.deepEqual([matched.binding, matched.actualOutcome, matched.actualKey?.slice(0, 4), matched.attribution.totalMs],
    ["matched", "success", ["delivery", "browser", scope.page, control.acceptance.op], [-3, 7]]);
  for (const { label, records } of badPeers) {
    const rejected = reportAtom(records);
    assert.ok(rejected.binding !== "matched" || rejected.actualOutcome !== "success", label);
    assert.equal(rejected.attribution.totalMs, null, label);
  }
});

test("a foreign seek or consumer disposition neither cancels the scoped cut nor contradicts its frame", () => {
  const chosen = { page: scope.page, action: scope.action, revision: scope.revision, seekId: "seek-a", consumer: scope.consumer };
  const select = { page: chosen.page, action: chosen.action, seekId: chosen.seekId, consumer: chosen.consumer };
  const disposition = (f, patch = {}) => f.browser(90, "frame-observation",
    { ...f.frameScope, phase: "disposition", outcome: "cancelled", reason: "cancelled", ...patch });
  for (const patch of [{ seekId: "seek-b" }, { consumer: "another-consumer" }]) {
    const f = frameScene({ chosen });
    disposition(f, patch);
    const waiting = replay(f.records, select).cuts[0];
    assert.deepEqual([waiting.disposition, waiting.frame], ["censored", null]);
    const frame = confirmed(f);
    const observed = replay(f.records, select).cuts[0];
    assert.equal(observed.disposition, "completed");
    assert.deepEqual(observed.frame?.record, recordKey(frame));
  }
  const exact = frameScene({ chosen });
  disposition(exact);
  const cancelled = replay(exact.records, select).cuts[0];
  assert.deepEqual([cancelled.disposition, cancelled.frame], ["cancelled", null]);
});

test("RTC acceptance requires the exact successful final marker, not a local root or partial body", () => {
  const valid = deliveryScene({ bindTransfer: true });
  const explicit = deliveryScene({ bindTransfer: true, acceptancePredecessor: "final" });
  const { predecessor: _predecessor, ...withoutPointer } = valid.receiptEdge;
  const inferred = valid.records.map(row => row === valid.receiptEdge ? withoutPointer : row);
  const variants = [
    ["peerless final receipt", replace(inferred, valid.done, { kind: "native-send", phase: "observe" })],
    ["final receipt points to an unproved proxy sequence", replace(valid.records, valid.receiptEdge,
      { predecessor: { ...deliveryPoint(valid.done), sequence: valid.done.sequence - 1 } })],
    ["missing final despite accepted bytes", deliveryScene({ bindTransfer: true, includeFinal: false }).records],
    ["exact partial receipt used as terminal proof", deliveryScene({ bindTransfer: true, acceptancePredecessor: "body" }).records],
    ["generic loader dispatch used as terminal proof", deliveryScene({ bindTransfer: true, acceptancePredecessor: "generic" }).records],
    ...["failed", "cancelled"].map(outcome => [`final dispatch contradicts exact native ${outcome}`,
      deliveryScene({ bindTransfer: true, contradictFinal: outcome }).records]),
    ["final acceptance after exact receiver cancellation", deliveryScene({ bindTransfer: true, cancelBeforeFinal: true }).records]
  ];
  for (const [, records] of variants) assertNative(records);
  for (const records of [valid.records, explicit.records, inferred]) {
    const row = reportAtom(records);
    assert.deepEqual([row.binding, row.actualOutcome, row.actualKey?.slice(0, 4), row.attribution.totalMs],
      ["matched", "success", ["delivery", "browser", scope.page, valid.acceptance.op], [-3, 7]]);
  }
  for (const [label, records] of variants) {
    const row = reportAtom(records);
    assert.ok(row.binding !== "matched" || row.actualOutcome !== "success", label);
    assert.equal(row.attribution.totalMs, null, label);
  }
});

test("native body acceptance agrees with the owner header and byte boundaries, separately from direct HTTP", () => {
  const native = deliveryScene();
  const direct = deliveryScene({ transport: "direct", bindTransfer: true });
  const bad = [
    ["native header is not a successful response", replace(native.records, native.header, { status: 503 })],
    ["native final observed fewer bytes", replace(native.records, native.receiptEdge, { sizeBytes: 16 })],
    ["native accepted payload disagrees with final", replace(native.records, native.acceptance, { sizeBytes: 16 })],
    ["native received counter disagrees with payload", replace(native.records, native.arrived, { bytes: 16, totalBytes: 16 })],
    ["native accepted counter disagrees with payload", replace(native.records, native.acceptedCount, { bytes: 16, totalBytes: 16 })],
    ["loader completion byte length is unrelated", replace(native.records, native.end, { sizeBytes: 16 })],
    ["direct HTTP status disagrees with exact EOF", replace(direct.records, direct.receiptEdge, { status: 206 })],
    ["direct HTTP length disagrees with exact EOF", replace(direct.records, direct.receiptEdge, { sizeBytes: 16 })]
  ];
  for (const [, records] of bad) assertNative(records);
  for (const f of [native, direct]) {
    const row = reportAtom(f.records);
    assert.deepEqual([row.binding, row.actualOutcome, row.attribution.totalMs], ["matched", "success", [-3, 7]]);
  }
  for (const [label, records] of bad) {
    const row = reportAtom(records);
    assert.notEqual(row.actualOutcome, "success", label);
    assert.equal(row.attribution.totalMs, null, label);
  }
});

// Proxy rows are from the guarded paired producer's fake channel on ddab32d6.
// Browser rows are emitted by DeliveryTrace/observeDeliveryRequest on 553c6e3a
// using the same actual encoded header/body/final lengths. Only the test's
// stream envelope, typed custody, cut, binding and clock bracket are added.
const savedNativeRtc = readFileSync(new URL("./fixtures/forecast-native-rtc.ndjson", import.meta.url), "utf8")
  .trim().split("\n").map(line => JSON.parse(line));

function nativeRtcScene({ semantic = false, missingFinal = false, competingAcceptance = false, otherDispatch = false } = {}) {
  const f = tape();
  const proxyRows = savedNativeRtc.filter(row => row.producer === "proxy");
  const browserRows = savedNativeRtc.filter(row => row.producer === "browser");
  const { incarnation: owner, request, scope: scoped } = proxyRows[0];
  const { page } = scoped;
  const chosen = { ...scoped, request };
  const proxy = f.stream("proxy", owner, 8997);
  const browser = f.stream("browser", page, 98);
  const write = (target, row) => {
    const { version: _version, producer: _producer, incarnation: _incarnation, sequence: _sequence, at, event, ...fields } = row;
    return target(at, event, fields);
  };
  admit(proxy, 8998, chosen);
  admit(browser, 99, chosen, "browser");
  browser(101, "input", { page, input: "saved-open", phase: "begin", kind: "open", originAt: 101 });
  browser(101, "action", { page, action: chosen.action, revision: chosen.revision, phase: "begin", originAt: 101 });
  browser(101, "identity", { page, action: chosen.action, revision: chosen.revision, input: "saved-open" });
  cut(proxy, "saved-native", [atom("native-actual", {
    operation: "delivery", binding: target("saved-native-target", "browser", page),
    resource: { state: "known", lane: "shared-link", policy: "shared" },
    service: { state: "known", durationMs: 7 }, release: known(8999), start: known(8999), floorAt: 8999, finish: known(9006)
  })], { at: 9000, captureAt: 8999, originAt: 8999, scope: chosen });
  for (const row of proxyRows) write(proxy, row);
  if (otherDispatch) {
    const dispatch = browserRows.find(row => row.kind === "request-dispatch");
    const request = "independent-browser-request";
    admit(browser, 101, { ...chosen, request }, "browser");
    write(browser, { ...dispatch, request, op: "independent-browser-op", wire: "independent-browser-wire",
      item: "independent-browser-item" });
  }
  for (const row of browserRows) {
    if (missingFinal && row.kind === "done-marker") continue;
    if (row.kind === (semantic ? "body-validated" : "transfer-accepted")) {
      if (competingAcceptance) write(browser, browserRows.find(value => value.kind === "transfer-accepted"));
      const sequence = f.records.findLast(value => value.producer === "browser").sequence + 2;
      browser(row.at, "prediction-bind", { scope: chosen, epoch: "1770000001000", target: "saved-native-target",
        actual: { kind: "delivery", row: row.row, op: row.op, phase: row.phase, sequence } });
    }
    write(browser, row);
  }
  const clock = { ...context(chosen), owner, epoch };
  proxy(9012, "clock-witness", { ...clock, phase: "accept", boundaryAt: 9001 });
  proxy(9012, "clock-witness", { ...clock, phase: "prepare", boundaryAt: 9011 });
  browser(121, "clock-witness", { ...clock, phase: "send", boundaryAt: 100 });
  browser(121, "clock-witness", { ...clock, phase: "receipt", boundaryAt: 120 });
  browser(122, "clock", { ...clock, receivedAt: 9001, captureStart: 9003, captureEnd: 9006,
    preparedAt: 9011, sentAt: 100, receiptAt: 120, ageMinMs: 5, ageMaxMs: 18 });
  const get = kind => f.records.find(row => row.producer === "browser" && row.kind === kind);
  const transfer = get("transfer-accepted");
  const loader = get("body-validated");
  const finalReceipt = get("done-marker");
  const locator = get("body-accepted");
  const competitor = () => {
    const contender = f.stream("proxy", "second-native-sender", 8997);
    admit(contender, 8998, chosen);
    for (const row of proxyRows) write(contender, { ...row, op: `other-${row.op}`, association: "other-proxy-association",
      lane: "other-proxy-lane", ...(row.counter ? { counter: `other-${row.counter}` } : {}) });
  };
  return { ...f, chosen, transfer, loader, finalReceipt, locator, competitor };
}

function assertNativeOutcome(records, native, expected) {
  const report = replay(records);
  const [row] = report.cuts[0].atoms;
  const [actual] = report.actuals;
  assert.deepEqual([row.binding, row.actualOutcome, row.actualKey?.slice(0, 4), row.attribution.totalMs, report.counts.distinctActuals],
    ["matched", "success", ["delivery", "browser", native.incarnation, native.op], expected, 1]);
  assert.deepEqual(actual.key, row.actualKey.slice(0, 4));
  assert.deepEqual(row.actualKey.slice(4), [native.phase, native.sequence]);
  assert.ok(actual.records.some(record => record[0] === native.producer &&
    record[1] === native.incarnation && record[2] === native.sequence));
}

function assertNoNativeOutcome(variants) {
  for (const [label, records, expectedBinding = "unmapped"] of variants) {
    const row = reportAtom(records);
    assert.deepEqual([row.binding, row.actualOutcome, row.actualKey, row.attribution.totalMs],
      [expectedBinding, null, null, null], label);
  }
}

function assertUnprovedNativeOutcome(records) {
  const report = replay(records);
  const [cut] = report.cuts;
  const [row] = cut.atoms;
  assert.equal(cut.completeness, "complete");
  assert.notEqual(row.binding, "matched");
  assert.deepEqual([row.actualOutcome, row.actualKey, row.attribution.totalMs, report.counts.distinctActuals],
    [null, null, null, 0]);
}

test("the saved RTC owners prove one Drain acceptance without equating their local association or lane aliases", () => {
  const f = nativeRtcScene();
  const conflicting = nativeRtcScene();
  conflicting.competitor();
  const intake = f.records.find(row => row.kind === "request-intake");
  const { wire, association, lane, sizeBytes, item } = f.transfer;
  assert.deepEqual([intake.scope, intake.request, intake.wire, intake.traffic],
    [f.transfer.scope, f.transfer.request, wire, f.transfer.traffic]);
  assert.notEqual(intake.association, association);
  assert.notEqual(intake.lane, lane);
  assert.notEqual(intake.op, f.transfer.op);
  assert.equal(f.transfer.predecessor, undefined);
  // The released delivery reporter reads only native records. This saved
  // tape has no explicit sequence pointers to remap when compacted.
  const sequences = new Map();
  const nativeOnly = f.records.filter(row => !row.event.startsWith("prediction-")).map(row => {
    const sequence = (sequences.get(row.incarnation) ?? 0) + 1;
    sequences.set(row.incarnation, sequence);
    return { ...row, sequence };
  });
  const selected = reconstructDeliveryCut(nativeOnly, { ...f.locator.scope, cut: f.locator.cut });
  assert.equal(selected.items.find(row => row.item === item)?.transfer.acceptedBytes, sizeBytes, JSON.stringify(selected.gaps));
  assert.ok(selected.physical.lanePairs.some(pair => pair.browser.association === association &&
    pair.browser.lane === lane && pair.proxy.association === intake.association && pair.proxy.lane === intake.lane));
  const variants = [
    ["two complete native senders", conflicting.records],
    ["proxy native sender on another wire", f.records.map(row => row.producer === "proxy" && row.wire === wire ?
      { ...row, wire: "other-native-wire" } : row)],
    ["native acceptance changes local endpoint", replace(f.records, f.transfer, { lane: "other-browser-lane" }), "ambiguous"]
  ];
  for (const [, records] of variants) assertNative(records);
  assertNativeOutcome(f.records, f.transfer, [-3, 7]);
  assertNoNativeOutcome(variants);
});

test("native RTC intake rejects an explicit pointer to a different admitted browser dispatch", () => {
  const f = nativeRtcScene({ otherDispatch: true });
  const intake = f.records.find(row => row.kind === "request-intake");
  const dispatches = f.records.filter(row => row.producer === "browser" && row.kind === "request-dispatch");
  const exact = dispatches.find(row => row.request === intake.request);
  const other = dispatches.find(row => row.request !== intake.request);
  assert.equal(intake.predecessor, undefined);
  assert.deepEqual([exact.scope, exact.wire, exact.traffic, exact.direction],
    [intake.scope, intake.wire, intake.traffic, intake.direction]);
  assert.notDeepEqual(deliveryPoint(other), deliveryPoint(exact));
  const matching = replace(f.records, intake, { predecessor: deliveryPoint(exact) });
  const contradictory = replace(f.records, intake, { predecessor: deliveryPoint(other) });
  for (const records of [f.records, matching, contradictory]) assertNative(records);
  assertUnprovedNativeOutcome(contradictory);
  assertNativeOutcome(f.records, f.transfer, [-3, 7]);
  assertNativeOutcome(matching, f.transfer, [-3, 7]);
});

test("the saved semantic HLS body terminal uses only its unique earlier native Drain acceptance", () => {
  const f = nativeRtcScene({ semantic: true });
  const { loader, transfer } = f;
  for (const key of ["incarnation", "op", "scope", "request", "wire", "association", "lane", "sizeBytes"]) {
    assert.deepEqual(loader[key], transfer[key], key);
  }
  assert.deepEqual([loader.traffic, loader.predecessor, loader.endedAt], [undefined, undefined, undefined]);
  assert.ok(loader.sequence > transfer.sequence);
  assert.ok(loader.at > transfer.at);
  const variants = [
    ["explicit conflicting semantic traffic", replace(f.records, loader, { traffic: "init" })],
    ["explicit predecessor points to receipt instead of acceptance",
      replace(f.records, loader, { predecessor: deliveryPoint(f.finalReceipt) })],
    ["competing exact local acceptance", nativeRtcScene({ semantic: true, competingAcceptance: true }).records],
    ["foreign acceptance association", replace(f.records, transfer, { association: "other-browser-association" }), "ambiguous"],
    ["acceptance without native final", nativeRtcScene({ semantic: true, missingFinal: true }).records],
    ["semantic body size disagrees with proven acceptance", replace(f.records, loader, { sizeBytes: loader.sizeBytes - 1 })]
  ];
  for (const [, records] of variants) assertNative(records);
  assertNativeOutcome(f.records, loader, [-1, 9]);
  assertNoNativeOutcome(variants);
});

test("a saved direct HTTP receipt proves an independent exact EOF only with a unique earlier enclosing begin", () => {
  const direct = variations => deliveryScene({ transport: "direct", bindTransfer: true, ...variations });
  const f = direct();
  assert.notEqual(f.directBegin.op, f.done.op);
  assert.deepEqual([f.directBegin.incarnation, f.directBegin.request, f.directBegin.scope, f.directBegin.startedAt],
    [f.done.incarnation, f.done.request, f.done.scope, f.done.startedAt]);
  assert.deepEqual(f.receiptEdge.predecessor, deliveryPoint(f.done));
  assert.deepEqual([f.receiptEdge.status, f.receiptEdge.sizeBytes], [f.done.status, f.done.sizeBytes]);
  const variants = [
    ["two exact earlier direct begins", direct({ secondDirectBegin: true }).records],
    ["earlier begin in another seek scope", direct({ directBeginScope: { ...deliveryScope(), seekId: "other-seek" } }).records],
    ["enclosing begin after local EOF", direct({ lateDirectBegin: true }).records],
    ["actual local EOF includes status but no exact byte size", direct({ omitEofSize: true }).records]
  ];
  for (const [, records] of variants) assertNative(records);
  assertNativeOutcome(f.records, f.acceptance, [-3, 7]);
  assertNoNativeOutcome(variants);
});

test("direct HTTP rejects a proven EOF contradicted by its separate exact envelope status", () => {
  const f = deliveryScene({ transport: "direct", bindTransfer: true });
  const terminal = f.records.find(row => row.kind === "direct-http" && row.phase === "end");
  for (const key of ["producer", "incarnation", "op", "scope", "request"]) {
    assert.deepEqual(terminal[key], f.directBegin[key], key);
  }
  assert.notEqual(terminal.op, f.done.op);
  assert.equal(terminal.sizeBytes, undefined);
  assert.deepEqual([terminal.status, f.done.status, f.receiptEdge.status], [200, 200, 200]);
  assert.deepEqual(f.receiptEdge.predecessor, deliveryPoint(f.done));
  const contradictory = replace(f.records, terminal, { status: 206 });
  assertNative(f.records);
  assertNative(contradictory);
  assertUnprovedNativeOutcome(contradictory);
  assertNativeOutcome(f.records, f.acceptance, [-3, 7]);
});

test("an admitted incomplete continuity origin identifies both polls without proving completed work", () => {
  const f = proxyTape();
  const originalScope = { ...scope, request: "computing-original" };
  admit(f.write, 20, originalScope);
  const [unclaimedIdentity, unclaimedWitness] = f.records.slice(1);
  const poll = (at, request, state) => {
    const chosen = { ...scope, request };
    admit(f.write, at, chosen);
    return f.write(at, "prediction-reference", { kind: "proxy-continuity", state, scope: chosen, result: "overflow-result" });
  };
  const running = poll(30, "running-poll", "running");
  const earlyRetained = poll(33, "early-retained", "retained");
  const pending = f.records.slice();
  const begin = f.write(61, "prediction-cut", { phase: "begin", cut: "incomplete-continuity", kind: "proxy-continuity",
    scope: originalScope, epoch, captureAt: 60, originAt: 55, atoms: 0, state: "unknown", reason: "overflow", result: "overflow-result" });
  f.write(61, "loss", { reason: "overflow", count: 1 });
  f.write(61, "prediction-cut", { phase: "seal", cut: begin.cut, atoms: 0, state: "incomplete", reason: "overflow" });
  const retained = poll(71, "after-original", "retained");
  const originCut = ["proxy", proxyOwner, begin.cut];
  const noOrigin = rows => {
    const report = replay(rows);
    assert.ok(report.references.length > 0);
    assert.ok(report.references.every(row => row.originCut === null && row.state === "unresolved-origin"));
  };
  assertNative(f.records);
  noOrigin(pending);
  noOrigin(omit(f.records, begin));
  const unrelated = "different-calculation";
  noOrigin(replace(replace(f.records, unclaimedIdentity, { request: unrelated }), unclaimedWitness,
    { request: unrelated, link: unrelated }));
  const report = replay(f.records);
  assert.deepEqual(report.references, [
    { record: recordKey(running), state: "running", originCut },
    { record: recordKey(earlyRetained), state: "unresolved-origin", originCut: null },
    { record: recordKey(retained), state: "retained", originCut }
  ]);
  assert.deepEqual(report.cuts.map(row => [row.header, row.completeness, row.atoms]), [[begin, "incomplete", []]]);
  assert.deepEqual([report.counts.completeCuts, report.counts.matchedAtoms, report.counts.distinctActuals], [0, 0, 0]);
  noOrigin([...f.records, { ...begin, cut: "competing-overflow-cut" }]);
  cut(f.write, "competing-complete-cut", [atom("later-atom")], { kind: "proxy-continuity", result: begin.result,
    scope: originalScope, at: 80, captureAt: 79, originAt: 78 });
  noOrigin(f.records);
});

test("missing browser demand custody cannot choose between competing typed opening claims", () => {
  const exact = { ...scope, request: "exact-open", seekId: "seek-first" };
  const variations = [
    null,
    { ...exact, request: "competing-seek-open", seekId: "seek-second" },
    { ...exact, request: "competing-consumer-open", consumer: "another-consumer" }
  ].map(competing => [competing, ["frame", "cancel"].map(outcome => {
    const f = frameScene({ before(write) {
      admit(write, 15, exact, "browser");
      if (competing) admit(write, 16, competing, "browser");
    } });
    const exactFrame = { ...f.core, consumer: exact.consumer, seekId: exact.seekId };
    const observation = outcome === "frame"
      ? confirmed({ ...f, frameScope: exactFrame })
      : f.browser(90, "frame-observation", { ...exactFrame, phase: "disposition", outcome: "cancelled", reason: "cancelled" });
    assertNative(f.records);
    return { outcome, observation, records: f.records };
  })]);
  for (const [competing, cases] of variations) {
    for (const { outcome, observation, records } of cases) {
      const row = replay(records).cuts[0];
      if (competing) {
        assert.deepEqual([row.disposition, row.frame], ["censored", null], outcome);
      } else if (outcome === "cancel") {
        assert.deepEqual([row.disposition, row.frame], ["cancelled", null]);
      } else {
        assert.deepEqual([row.disposition, row.frame?.record, row.frame?.errorMs],
          ["completed", recordKey(observation), [20, 20]]);
      }
    }
  }
});

test("only the opening witness request's exact typed seek and consumer establish browser generation and attempt",
  () => {
    const chosen = { ...scope, request: "forecast-computation", seekId: "seek-first", attempt: "browser-attempt" };
    for (const [label, typedPatch] of [
      ["exact independently admitted opening request", {}],
      ["opening request identity belongs to a foreign seek", { seekId: "seek-second" }],
      ["opening request identity belongs to a foreign consumer", { consumer: "other-viewer" }]
    ]) {
      for (const outcome of ["frame", "cancel"]) {
        const f = frameScene({ chosen, before(write) {
          const opening = { ...chosen, request: "physical-opening" };
          write(12, "identity", context(chosen));
          write(13, "identity", context({ ...opening, ...typedPatch }));
          write(14, "opening-witness", { row: "A2", phase: "send", link: opening.request, attempt: opening.attempt,
            scope: openingScope(opening), request: opening.request });
        } });
        const observed = outcome === "frame"
          ? confirmed(f)
          : f.browser(90, "frame-observation", { ...f.frameScope, phase: "disposition", outcome: "cancelled", reason: "cancelled" });
        assertNative(f.records);
        const row = replay(f.records).cuts[0];
        if (Object.keys(typedPatch).length) {
          assert.deepEqual([row.disposition, row.frame], ["censored", null], label);
        } else if (outcome === "cancel") {
          assert.deepEqual([row.disposition, row.frame], ["cancelled", null], label);
        } else {
          assert.deepEqual([row.disposition, row.frame?.record, row.frame?.errorMs],
            ["completed", recordKey(observed), [20, 20]], label);
        }
      }
    }
  });

test("physical work can finish before the dependent, but only ordered demand satisfaction makes it available", () => {
  const f = causalInputs();
  const physical = f.records.find(row => row.op === "dependency-op" && row.phase === "end");
  const dependency = f.records.find(row => row.op === physical.op && row.phase === "satisfy");
  const dependentStart = f.records.find(row => row.op === "op-dependent" && row.phase === "start");
  const cases = [
    ["demand after physical end and before dependent start", 5300, false, false, [1800, 1200]],
    ["same scheduled mark, demand precedes dependent start", dependentStart.at, false, false, [2300, 700]],
    ["same scheduled mark, demand succeeds dependent start", dependentStart.at, true, false, null],
    ["demand satisfied after dependent start", 7000, false, false, null],
    ["demand satisfied after dependent finish", 8500, false, false, null],
    ["demand detached before dependent start", 5300, false, true, null]
  ].map(([label, at, afterStart, detached, split]) => {
    const records = f.records.map(row => row === dependency
      ? { ...row, at, ...(detached ? { phase: "detach", reason: "stale-result" } : {}) } : row)
      .sort((a, b) => a.at - b.at || order(a) - order(b))
      .map((row, i) => ({ ...row, sequence: i + 1 }));
    function order(row) { return row.sequence === dependency.sequence && afterStart ? dependentStart.sequence + 0.5 : row.sequence; }
    assertNative(records);
    return { label, records, detached, split };
  });
  const distinctPhysical = ["opening", "proxy", proxyOwner, physical.op];
  for (const { label, records, detached, split } of cases) {
    const report = replay(records);
    const [work, occupant, dependent] = report.cuts[0].atoms;
    assert.deepEqual([work.binding, work.actualKey, work.actualOutcome, work.attribution.totalMs],
      ["matched", distinctPhysical, detached ? "cancelled" : "success", detached ? null : [3000, 3000]], label);
    assert.ok(report.actuals.some(row => JSON.stringify(row.key) === JSON.stringify(distinctPhysical)), label);
    assert.equal(occupant.binding, "matched", label);
    assert.deepEqual([dependent.binding, dependent.actualOutcome], ["matched", "success"], label);
    if (split) {
      const [inherited, local] = split;
      assert.deepEqual(dependent.attribution, { state: "allocated", totalMs: [3000, 3000],
        inheritedMs: [inherited, inherited], localMs: [local, local], unallocatedMs: null }, label);
    } else {
      assert.deepEqual(dependent.attribution, { state: "unallocated", totalMs: [3000, 3000],
        inheritedMs: null, localMs: null, unallocatedMs: [3000, 3000] }, label);
      assert.ok(!report.cuts[0].earliestLocal.some(row => row === 3 || row?.ordinal === 3 ||
        JSON.stringify(row).includes("dependent")), label);
    }
  }
});

test("native job dependencies may omit relation but still require a demand attached before the exact end", () => {
  const f = jobScene();
  const attach = f.records.find(row => row.event === "dependency" && row.phase === "attach");
  const bind = f.records.find(row => row.event === "prediction-bind");
  const nativeOrder = (explicit, order) => {
    const ordered = [...f.records.filter(row => ![attach, bind, f.end, f.satisfy].includes(row)), ...order];
    return ordered.map((row, index) => {
      const sequence = index + 1;
      const at = [attach, bind].includes(row) ? f.end.at : row.at;
      if (row.event !== "dependency") return { ...row, sequence, at };
      const { relation: _relation, ...native } = row;
      return { ...native, sequence, at, ...(explicit ? { relation: explicit } : {}) };
    });
  };
  const valid = [attach, bind, f.end, f.satisfy];
  const native = nativeOrder(null, valid);
  const variants = [
    ["physical end precedes equal-mark attach", nativeOrder(null, [f.end, attach, bind, f.satisfy])],
    ["explicit non-demand predecessor", nativeOrder("predecessor", valid)],
    ["explicit non-demand envelope", nativeOrder("envelope", valid)]
  ];
  for (const [, records] of variants) assertNative(records);
  for (const records of [native, nativeOrder("demand", valid)]) {
    const row = reportAtom(records);
    assert.deepEqual([row.binding, row.actualOutcome, row.actualKey, row.attribution.totalMs],
      ["matched", "success", ["job", "proxy", proxyOwner, f.job.job], [500, 500]]);
  }
  for (const [label, records] of variants) {
    const row = reportAtom(records);
    assert.ok(row.binding !== "matched" || row.actualOutcome !== "success", label);
    assert.equal(row.attribution.totalMs, null, label);
  }
});

function wideFrameEvidence(size) {
  const f = tape();
  const write = f.stream("browser", scope.page, 1);
  const action = { page: scope.page, action: "shared-frame-action", revision: 1 };
  write(1, "action", { ...action, phase: "begin", originAt: 1, kind: "seek" });
  const expected = new Map();
  for (let i = 0; i < size; i += 1) {
    const chosen = { ...action, consumer: `viewer-${i}`, seekId: `seek-${i}` };
    admit(write, 2, { ...chosen, request: `request-${i}`, generation: i + 1 }, "browser");
  }
  for (let i = 0; i < size; i += 1) {
    const cut = `demand-${i}`;
    const chosen = { ...action, consumer: `viewer-${i}`, seekId: `seek-${i}` };
    browserCut(write, cut, { scope: chosen, forecastRevision: i + 1 });
    expected.set(cut, { chosen });
  }
  for (const [i, expectedCut] of [...expected.values()].entries()) {
    const { chosen } = expectedCut;
    for (const phase of ["intent", "report-scheduled", "report-dispatched", "hold", "permission", "callback", "candidate", "media-event"]) {
      write(90, "frame-observation", { ...chosen, phase });
    }
    const observation = i % 3 === 0
      ? write(140, "frame-observation", { ...chosen, phase: "confirmed",
        frameAt: 122, confirmedAt: 140, mediaTime: 0.25, presentedFrames: 2 })
      : i % 3 === 1 ? write(140, "frame-observation", { ...chosen, phase: "disposition",
        outcome: "cancelled", reason: "cancelled" }) : null;
    expectedCut.observation = observation;
    expectedCut.outcome = i % 3 === 0 ? ["completed", null, [22, 22]] :
      [i % 3 === 1 ? "cancelled" : "censored", null, null];
  }
  // The native stream can emit multiple independent scoped observations;
  // their saved producer order still follows its own publication clock.
  const shaped = f.records.sort((a, b) => a.at - b.at || a.sequence - b.sequence);
  for (const [i, row] of shaped.entries()) row.sequence = i + 1;
  for (const { observation, outcome } of expected.values()) {
    if (outcome[0] === "completed") outcome[1] = recordKey(observation);
  }
  return { records: shaped, expected, action: action.action };
}

function meteredFrameReplay(records, action) {
  let reads = 0;
  let visits = 0;
  const instrumented = records.map(row => row.event === "frame-observation" ? new Proxy(row, {
    get(target, key, receiver) {
      if (key === "action" || key === "consumer" || key === "seekId") reads += 1;
      return Reflect.get(target, key, receiver);
    }
  }) : row);
  const methods = ["every", "filter", "find", "findLast", "findIndex", "some", "forEach", "map", "flatMap"];
  const originals = methods.map(name => [name, Object.getOwnPropertyDescriptor(Array.prototype, name)]);
  try {
    for (const [name, descriptor] of originals) {
      Object.defineProperty(Array.prototype, name, { ...descriptor, value(callback, thisArg) {
        if (typeof callback !== "function") return descriptor.value.call(this, callback, thisArg);
        return descriptor.value.call(this, (value, index, list) => {
          // Count visits even when admitted rows were shallow-copied.
          if (value?.event === "frame-observation" && value.action === action) visits += 1;
          return callback.call(thisArg, value, index, list);
        });
      } });
    }
    const result = replay(instrumented);
    return { result, reads, visits };
  } finally {
    for (const [name, descriptor] of originals) Object.defineProperty(Array.prototype, name, descriptor);
  }
}

test("scoped frame replay does not rescan all action observations for every distinct demand cut",
  { timeout: 5000 }, () => {
    for (const size of [192, 768]) {
      const { records, expected, action } = wideFrameEvidence(size);
      assertNative(records);
      assert.ok(records.length < 50_000);
      assert.ok(Buffer.byteLength(JSON.stringify(records)) < 24 * 1024 * 1024);
      const { result, reads, visits } = meteredFrameReplay(records, action);
      const observations = records.filter(row => row.event === "frame-observation").length;
      const budget = 32 * (records.length + expected.size);
      assert.ok(reads >= observations || visits >= observations, "measure actual evidence inspections");
      assert.ok(reads + visits <= budget,
        `${reads + visits} evidence inspections exceed ${budget} for ${records.length} saved rows and ${expected.size} cuts`);
      assert.ok(budget < expected.size * observations, "the deterministic budget excludes a whole-action scan per cut");
      assert.deepEqual([result.counts.completeCuts, result.counts.distinctActuals], [size, Math.ceil(size / 3)]);
      for (const cut of result.cuts) {
        const { outcome } = expected.get(cut.key[2]);
        assert.deepEqual([cut.disposition, cut.frame?.record ?? null, cut.frame?.errorMs ?? null], outcome, cut.key[2]);
        assert.ok(cut.atoms.every(row => row.attribution.totalMs === null), "the endpoint is not a local service");
      }
    }
  });

function addNativeSenderObservations(f, emit) {
  const { done } = f;
  let at = done.at - 0.5;
  const rows = [];
  const stream = { write(event, details) {
    rows.push(nativeRecord(done.producer, done.incarnation, done.sequence + rows.length, at, event, details));
  } };
  const sender = nativeDelivery({ deliveryForwarding: true, now: () => at, stream },
    context(), scope.generation, done.wire, done.association, done.lane, done.traffic);
  emit(sender, () => { at += 0.25; });
  assert.ok(rows.length > 0);
  for (const row of rows) {
    for (const key of ["producer", "incarnation", "request", "scope", "wire", "association", "lane", "traffic", "direction"]) {
      assert.deepEqual(row[key], done[key], `same native ${key}`);
    }
    assert.notEqual(row.op, done.op, "the native observer assigned an independent operation identity");
    assert.ok(row.at > f.sent.at && row.at < done.at);
  }

  // Insert before the original final dispatch, moving its sequence and exact
  // cross-owner reference together without dropping any native observation.
  const shift = sequence => sequence >= done.sequence ? sequence + rows.length : sequence;
  const records = f.records.map(row => ({
    ...row,
    sequence: row.producer === done.producer && row.incarnation === done.incarnation ? shift(row.sequence) : row.sequence,
    ...(row.predecessor?.owner === done.incarnation
      ? { predecessor: { ...row.predecessor, sequence: shift(row.predecessor.sequence) } } : {})
  }));
  const shifted = row => records[f.records.indexOf(row)];
  assert.deepEqual(shifted(f.body).predecessor, deliveryPoint(shifted(f.sent)));
  assert.deepEqual(shifted(f.receiptEdge).predecessor, deliveryPoint(shifted(done)));
  assert.deepEqual(shifted(f.acceptance).predecessor, deliveryPoint(shifted(f.receiptEdge)));
  records.splice(f.records.indexOf(done), 0, ...rows);
  assertNative(records);
  return { records, rows };
}

const readerWait = sender => sender.read({ length: 1 }, false, sender.now() - 0.5);
const backpressure = (sender, advance) => {
  const release = sender.beginWait();
  advance();
  release();
};

for (const [label, emit, edges] of [
  ["reader-wait", readerWait, [["reader-wait", "end"]]],
  ["backpressure and low-water", backpressure, [["backpressure", "block"], ["low-water", "release"]]]
]) {
  test(`native RTC transfer preserves its exact actual and error with same-wire ${label}`, () => {
    const f = deliveryScene({ bindTransfer: true, acceptancePredecessor: "final" });
    const mixed = addNativeSenderObservations(f, emit);
    assert.deepEqual(mixed.rows.filter(row => row.event === "delivery-edge").map(row => [row.kind, row.phase]), edges);
    const [control, observed] = [f.records, mixed.records].map(records => replay(records).cuts[0]);
    const [candidate] = observed.atoms;
    const [original] = control.atoms;
    assert.deepEqual([control.completeness, original.binding, original.actualOutcome, original.actualKey?.slice(0, 4),
      original.attribution.totalMs], ["complete", "matched", "success", ["delivery", "browser", scope.page, f.acceptance.op], [-3, 7]]);
    assert.deepEqual([observed.completeness, candidate.binding, candidate.actualOutcome, candidate.actualKey,
      candidate.attribution.totalMs], ["complete", "matched", "success", original.actualKey, original.attribution.totalMs]);
  });
}

test("native RTC transfer rejects an independent same-wire sender with exact native body and final dispatches", () => {
  const f = deliveryScene({ bindTransfer: true, acceptancePredecessor: "final" });
  const mixed = addNativeSenderObservations(f, (sender, advance) => {
    sender.send(f.sent.sizeBytes, () => 0, () => true, false);
    advance();
    sender.send(7, () => 0, () => true, true);
  });
  const body = mixed.rows.find(row => row.kind === "native-send" && row.phase === "dispatch");
  const final = mixed.rows.find(row => row.kind === "done-marker" && row.phase === "dispatch");
  assert.deepEqual([body.frameKind, body.sizeBytes, body.op], ["body", f.sent.sizeBytes, final.op]);
  assert.ok(mixed.rows.some(row => row.op === final.op && row.kind === "done-marker" &&
    row.phase === "end" && row.outcome === "success"));
  assert.equal(reportAtom(f.records).binding, "matched");
  const observed = replay(mixed.records).cuts[0];
  const [candidate] = observed.atoms;
  assert.deepEqual([observed.completeness, candidate.binding, candidate.actualOutcome, candidate.attribution.totalMs],
    ["complete", "unmapped", null, null]);
});

test("native RTC transfer stays unmapped when a final contradicted by its own sender also has same-wire telemetry", () => {
  const f = deliveryScene({ bindTransfer: true, acceptancePredecessor: "final", contradictFinal: "failed" });
  const mixed = addNativeSenderObservations(f, readerWait);
  assert.ok(mixed.rows.some(row => row.kind === "reader-wait" && row.outcome === "success"));
  assert.ok(mixed.records.some(row => row.op === f.done.op && row.kind === "done-marker" &&
    row.phase === "discard" && row.outcome === "failed"));
  const observed = replay(mixed.records).cuts[0];
  const [candidate] = observed.atoms;
  assert.deepEqual([observed.completeness, candidate.binding, candidate.actualOutcome, candidate.attribution.totalMs],
    ["complete", "unmapped", null, null]);
});

test("native RTC transfer rejects its own failed final even when the discard declares init traffic", () => {
  const options = { bindTransfer: true, acceptancePredecessor: "final" };
  const control = deliveryScene(options);
  const observed = deliveryScene({ ...options, contradictFinal: "failed" });
  const telemetry = addNativeSenderObservations(observed, readerWait);
  const discard = telemetry.records.find(row => row.kind === "done-marker" && row.phase === "discard" && row.outcome === "failed");
  const final = telemetry.records.find(row => row.kind === "done-marker" && row.phase === "dispatch");
  for (const key of ["producer", "incarnation", "op", "scope", "request", "wire", "association", "lane", "direction", "traffic"]) {
    assert.deepEqual(discard[key], final[key], key);
  }
  assert.equal(discard.traffic, "media");
  assert.ok(telemetry.rows.some(row => row.kind === "reader-wait" && row.op !== final.op));
  const contradictory = replace(telemetry.records, discard, { traffic: "init" });
  for (const records of [control.records, telemetry.records, contradictory]) assertNative(records);
  assertUnprovedNativeOutcome(contradictory);
  assertNativeOutcome(control.records, control.acceptance, [-3, 7]);
  assertUnprovedNativeOutcome(telemetry.records);
});

test("equal-mark job attach after terminal stays unmapped despite the exact pre-end binding", () => {
  const f = jobScene();
  const attach = f.records.find(row => row.event === "dependency" && row.phase === "attach");
  const bind = f.records.find(row => row.event === "prediction-bind");
  const lifecycle = [attach, bind, f.end, f.satisfy];
  const prefix = f.records.filter(row => !lifecycle.includes(row));
  const orderings = [lifecycle, [bind, f.end, attach, f.satisfy]].map(order => {
    const records = [...prefix, ...order].map((row, i) => {
      const sequence = i + 1;
      const at = lifecycle.includes(row) ? f.end.at : row.at;
      if (row.event !== "dependency") return { ...row, sequence, at };
      const { relation: _relation, ...native } = row;
      return { ...native, sequence, at };
    });
    assertNative(records);
    assert.deepEqual(records.slice(-4).map(row => row.at), Array(4).fill(f.end.at));
    return records;
  });
  const [positive, late] = orderings.map(records => reportAtom(records));
  assert.deepEqual([positive.binding, positive.actualKey, positive.actualOutcome, positive.attribution.totalMs],
    ["matched", ["job", "proxy", proxyOwner, f.job.job], "success", [500, 500]]);
  assert.deepEqual([late.binding, late.reason, late.actualKey, late.actualOutcome, late.attribution.totalMs],
    ["unmapped", "scope-mismatch", null, null, null]);
});

for (const disposition of ["completed", "cancelled"]) {
  test(`same-sequence typed seek dispute censors an otherwise ${disposition} browser cut without losing capture`,
    () => {
      const exact = { ...scope, request: "typed-request", seekId: "seek-first" };
      const action = { page: exact.page, action: exact.action, revision: exact.revision };
      const f = tape();
      const write = f.stream("browser", exact.page, 1);
      write(1, "action", { ...action, phase: "begin", originAt: 1, kind: "seek" });
      const claim = write(15, "identity", context(exact));
      const alternative = { ...claim, seekId: "seek-second" };
      const captured = browserCut(write, "missing-scope", { scope: action });
      const frameScope = { ...action, consumer: exact.consumer, seekId: exact.seekId };
      const outcome = disposition === "completed" ? confirmed({ browser: write, frameScope })
        : write(90, "frame-observation", { ...frameScope, phase: "disposition", outcome: "cancelled", reason: "cancelled" });
      assert.deepEqual(recordKey(alternative), recordKey(claim));
      assert.ok(claim.sequence < captured.header.sequence && captured.seal.sequence < outcome.sequence);
      const disputed = [...f.records, alternative];
      assertNative(disputed);
      const [control, contested] = [f.records, disputed].map(records => replay(records).cuts[0]);
      const frame = disposition === "completed" ? recordKey(outcome) : null;
      assert.deepEqual([control.completeness, control.disposition, control.frame?.record ?? null], ["complete", disposition, frame]);
      assert.deepEqual([contested.completeness, contested.disposition, contested.frame], ["complete", "censored", null]);
    });
}
