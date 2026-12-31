import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { MAX_ACTUAL_TRACE_BYTES, OPENING_MAX_INTERVALS_PER_RECORD } from "../../contract/actual-trace.js";
import * as contract from "../../contract/envelope.js";
import { handleApiClientLogsPost } from "../../routes/api/client-logs/post.js";
import * as channel from "../../services/torrent/worker/channel.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { actualTraceStream } from "./helpers/actual-trace-stream.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";

const rows = actualTraceStream();
const action = rows.find(row => row.event === "action" && row.phase === "end");
const job = rows.find(row => row.event === "job" && row.phase === "end");
const context = page => ({ page, action: "frame-1", revision: 1, consumer: page, seekId: SEEK_A, request: "r1" });

function validate(record) {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-4 requires a shared actual-record reader");
  return contract.validateActualTrace(record);
}

function replay(records) {
  assert.equal(typeof contract.reconstructActualTrace, "function", "AC-3 requires a shared actual-stream reader");
  return contract.reconstructActualTrace(records);
}

function assertIncomplete(records, reason) {
  const result = replay(records);
  assert.equal(result.complete, false);
  assert.ok(result.reasons.includes(reason), reason);
}

test("actual record identity and aggregate serialization have independent limits", () => {
  assert.equal(validate({ ...action, action: "a".repeat(128) }), null);
  for (const patch of [{ action: "a".repeat(129) }, { page: "magnet:opaque" }, { sequence: 0 }]) {
    assert.ok(validate({ ...action, ...patch })?.reason);
  }
  const id = "a".repeat(128);
  const record = { version: 2, producer: "browser", incarnation: id, sequence: 2, at: 3,
    event: "identity", page: id, action: id, input: id, source: id, file: id, output: id, overlay: id,
    overlaySequence: id, wait: id, attempt: id, consumer: id, seekId: id, request: id, transport: id,
    frameScope: id, parent: id, child: id };
  assert.ok(new TextEncoder().encode(JSON.stringify(record)).length > 2000);
  assert.equal(validate(record)?.reason, "size");
});

test("terminal records reject invalid chronology, stream high-water and fictitious outcomes", () => {
  const end = rows.find(row => row.event === "stream" && row.phase === "end");
  assert.equal(validate({ ...action, endedAt: action.originAt }), null);
  assert.ok(validate({ ...action, endedAt: action.originAt - 1 })?.reason);
  assert.ok(validate({ ...job, outcome: "truncated" })?.reason);
  assert.ok(validate({ ...end, highWater: end.sequence + 1 })?.reason);
});

test("external waits have no fabricated service quantity and age needs ordered bounds and a clock owner", () => {
  const quantity = { version: 2, producer: "worker", incarnation: "worker-a", sequence: 2, at: 9,
    event: "quantity", job: "op-1", unit: "bytes", total: 10, done: 6, remaining: 4, activeMs: 5,
    sampleStart: 3, sampleEnd: 8, provenance: "inapplicable" };
  assert.ok(validate(quantity)?.reason);
  const clock = { version: 2, producer: "browser", incarnation: "page-a", sequence: 3, at: 15,
    event: "clock", page: "page-a", action: "frame-1", request: "r1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 102, captureEnd: 105, preparedAt: 109, sentAt: 5, receiptAt: 15,
    ageMinMs: 4, ageMaxMs: 8 };
  assert.equal(validate(clock), null);
  for (const patch of [{ ageMaxMs: 3 }, { owner: undefined }, { epoch: undefined }]) {
    assert.ok(validate({ ...clock, ...patch })?.reason);
  }
});

test("explicit loss or clock discontinuity invalidates an otherwise complete stream", () => {
  const stream = [
    { version: 2, producer: "worker", incarnation: "worker", sequence: 1, at: 10, event: "stream", phase: "begin" },
    { version: 2, producer: "worker", incarnation: "worker", sequence: 2, at: 20, event: "loss", reason: "evicted" },
    { version: 2, producer: "worker", incarnation: "worker", sequence: 3, at: 30, event: "stream", phase: "end", highWater: 3 }
  ];
  assertIncomplete(stream, "evicted");
  assertIncomplete([stream[0], { ...stream[1], event: "discontinuity", reason: "worker-restart" }, stream[2]], "worker-restart");
  assertIncomplete([{ ...stream[0], at: 31 }, stream[2]], "clock-discontinuity");
  assertIncomplete([stream[0], { ...stream[1], producer: "proxy" }, stream[2]], "clock-discontinuity");
});

test("a complete enclosing stream cannot hide an incomplete action or a changed origin", () => {
  const pageRows = rows.filter(row => row.incarnation === "page-a");
  const start = pageRows.find(row => row.event === "action" && row.phase === "begin");
  const end = pageRows.find(row => row.event === "action" && row.phase === "end");
  const streamEnd = pageRows.at(-1);
  assertIncomplete([pageRows[0], start, { ...streamEnd, sequence: 3, highWater: 3 }], "incomplete-action");
  assertIncomplete([pageRows[0], start, { ...end, originAt: start.originAt + 1 }, streamEnd], "conflicting-action-origin");
});

test("canonical earlier frame capture and later observation remain distinct in chronological evidence", () => {
  assert.equal(typeof contract.createActualTrace, "function", "AC-1 requires the shared actual emitter");
  let now = 100;
  const emitted = [];
  const emitter = contract.createActualTrace({ producer: "browser", incarnation: "page", now: () => now, emit: value => emitted.push(value) });
  emitter.write("action", { page: "page", action: "frame", revision: 1, originAt: 100, phase: "begin" });
  now = 200;
  emitter.write("identity", { page: "page", action: "frame", request: "r1" });
  now = 240;
  emitter.write("action", { page: "page", action: "frame", revision: 1, originAt: 100, phase: "end", outcome: "success", endedAt: 180 }, 180);
  emitter.close();
  const terminal = emitted.find(row => row.event === "action" && row.phase === "end");
  assert.equal(terminal?.at, 180);
  assert.equal(terminal?.observedAt, 240);
  assert.equal(replay(emitted).complete, true);
});

test("a future claimed capture timestamp is invalid and a disabled emitter establishes no stream", () => {
  assert.equal(typeof contract.createActualTrace, "function", "AC-3 requires the shared actual emitter");
  const emitted = [];
  const emitter = contract.createActualTrace({ producer: "browser", incarnation: "page", now: () => 100, emit: value => emitted.push(value) });
  emitter.write("action", { page: "page", action: "frame", revision: 1, originAt: 100, phase: "end", outcome: "success", endedAt: 200, observedAt: 300 }, 200);
  assert.ok(emitted.some(row => row.event === "loss"));
  const silent = [];
  const disabled = contract.createActualTrace({ producer: "proxy", emit: value => silent.push(value) });
  disabled.close();
  assert.deepEqual(silent, []);
});

test("worker success satisfies the remaining viewer, not the detached viewer", { timeout: 5000 }, async () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires a shared worker acquisition owner");
  const records = [];
  const pending = Promise.withResolvers();
  const owner = channel.createSourceAddJobs({ incarnation: "worker", now: () => 10, emit: value => records.push(value), acquire: () => pending.promise });
  const a = owner.add("source", context("page-a"));
  const b = owner.add("source", context("page-b"));
  owner.detach("source", context("page-a"));
  pending.resolve({ files: [] });
  await Promise.all([a, b]);
  const start = records.find(row => row.event === "job" && row.phase === "start");
  assert.ok(start);
  assert.deepEqual(records.filter(row => row.event === "dependency" && row.job === start.job && row.phase === "satisfy").map(row => row.page), ["page-b"]);
  owner.close();
});

test("request ownership and context validation reject untrusted attribution independently of the wait headers", async () => {
  const records = [];
  const hooks = {};
  const trace = new SourceWaitTrace({ emit: value => records.push(value), now: () => 20,
    ownsContext: (_request, scope) => scope.page !== "foreign" });
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  for (const supplied of [
    JSON.stringify(context("foreign")), JSON.stringify({ ...context("valid"), private: "secret" }),
    JSON.stringify({ ...context("valid"), request: "a".repeat(2048) }), "{broken",
    JSON.stringify(context("valid"))
  ]) {
    const req = { method: "GET", id: "r1", url: "/api/sources/source/files",
      headers: { "x-ttv-wait-trace": "page", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1",
        "x-ttv-actual-context": supplied }, raw: { socket: { remoteAddress: "127.0.0.1" } } };
    const raw = new EventEmitter();
    await hooks.onRequest(req, { raw, statusCode: 200 });
    trace.associate(req, "source");
    raw.emit("finish");
  }
  const identities = records.filter(row => row.version === 2 && row.event === "identity" && row.request !== undefined);
  assert.deepEqual(identities.map(row => row.page), ["valid"]);
  assert.ok(records.some(row => row.event === "loss" && row.reason === "invalid-context"));
});

test("the client log sink reports rejected private and oversized records without echoing them", async () => {
  const input = [{ ...action, filename: "private-secret.mkv" },
    { ...action, action: "a".repeat(2500), filename: "oversize-secret.mkv" }, action];
  const logs = [];
  await handleApiClientLogsPost({ body: { lines: input.map(record => ({ msg: "[wait-trace] " + JSON.stringify(record) })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, saved) { logs.push(...saved); } } });
  assert.equal(logs.length, input.length);
  assert.match(logs[0], /\[wait-trace-loss\] reason=invalid-record/);
  assert.match(logs[1], /\[wait-trace-loss\] reason=size/);
  assert.doesNotMatch(logs.join("\n"), /private-secret|oversize-secret|a{2000}/);
  assert.deepEqual(JSON.parse(logs[2].split("[wait-trace] ")[1]), action);
});

test("same-tick attachment and detachment follow owner sequence rather than reversed arrival", () => {
  const fixture = actualTraceStream().map(row => row.incarnation === "worker-a" ? { ...row, at: 900000 } : row).reverse();
  const result = replay(fixture);
  assert.equal(result.complete, true);
  const job = result.jobs.find(item => item.owner === "worker-a" && item.job === "op-1");
  assert.deepEqual(job?.dependants.map(item => item.page), ["page-b"]);
});

test("the browser log sink preserves a new cut but will not admit a forged remote success", { timeout: 5000 }, async () => {
  const scope = { page: "page-a", action: "frame-1", revision: 1, consumer: "viewer", generation: 3 };
  const cut = { version: 2, producer: "browser", incarnation: "page-a", sequence: 3, at: 100,
    event: "opening-cut", scope, attempt: "attempt", kind: "early", originAt: 98 };
  const forged = { version: 2, producer: "browser", incarnation: "page-a", sequence: 4, at: 101, event: "opening-state",
    row: "P2", scope, attempt: "attempt", state: "held", reason: "already-held" };
  const stored = [];
  await handleApiClientLogsPost({ body: { lines: [cut, forged].map(row => ({ msg: "[wait-trace] " + JSON.stringify(row) })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, lines) { stored.push(...lines); } } });
  assert.equal(stored.length, 2);
  assert.equal(stored[0].includes("[wait-trace-loss]"), false, "the valid early marker survives the existing sink");
  assert.deepEqual(JSON.parse(stored[0].split("[wait-trace] ")[1]), cut);
  assert.match(stored[1], /\[wait-trace-loss\]/);
});

const readinessAction = { version: 2, producer: "browser", incarnation: "page", page: "page",
  action: "seek", revision: 1, kind: "seek", originAt: 30 };
const readinessRow = { version: 2, producer: "proxy", incarnation: "proxy", page: "page", action: "seek",
  revision: 1, seekId: SEEK_A, event: "readiness-observation", sequence: 2, request: "request-a",
  phase: "computed", result: "calculation", at: 110, delayOrigin: 100, delaySeconds: 2, serviceStart: 100, serviceEnd: 110 };

test("readiness observations admit scoped evidence and reject forged owners, times and private data", () => {
  assert.equal(validate(readinessRow), null);
  for (const change of [
    { producer: "browser" },
    { serviceStart: 111 },
    { serviceEnd: 111 },
    { delayOrigin: 111 },
    { result: "https://private.example/show" },
    { path: "/media/private.mkv" },
    { request: undefined }
  ]) {
    assert.ok(validate({ ...readinessRow, ...change }), JSON.stringify(change));
  }
});

test("readiness replay keeps request and reused-result identities across reordering and repeated delivery", () => {
  const running = { version: 2, producer: "proxy", incarnation: "proxy", page: "page", action: "seek",
    revision: 1, seekId: SEEK_A, event: "readiness-observation", sequence: 2, request: "request-b",
    phase: "running", result: "calculation", at: 105 };
  const computed = { ...readinessRow, sequence: 3 };
  const retained = { ...running, sequence: 4, phase: "retained", request: "request-c", at: 210, delayOrigin: 210, delaySeconds: 1.89 };
  const fixture = [
    { version: 2, producer: "browser", incarnation: "page", sequence: 1, at: 30, event: "stream", phase: "begin" },
    { ...readinessAction, sequence: 2, at: 30, event: "action", phase: "begin" },
    { ...readinessAction, sequence: 3, at: 55, event: "action", phase: "end", outcome: "no-frame" },
    { version: 2, producer: "browser", incarnation: "page", sequence: 4, at: 56, event: "stream", phase: "end", highWater: 4 },
    { version: 2, producer: "proxy", incarnation: "proxy", sequence: 1, at: 100, event: "stream", phase: "begin" },
    running, computed, retained,
    { version: 2, producer: "proxy", incarnation: "proxy", sequence: 5, at: 211, event: "stream", phase: "end", highWater: 5 }
  ];
  const reversed = replay([computed, retained, ...fixture.toReversed()]);
  assert.deepEqual(reversed.observations?.filter(row => row.event === "readiness-observation"),
    [running, computed, retained]);
  const conflict = replay([...fixture, { ...retained, result: "wrong-calculation" }]);
  assert.ok(conflict.reasons.includes("conflicting-duplicate"));
  assert.deepEqual(conflict.observations?.filter(row => row.event === "readiness-observation"), [running, computed]);
});

test("subtitle evidence keeps packet ranges bounded and omits unavailable service", () => {
  const { delayOrigin, delaySeconds, result, serviceStart, serviceEnd, ...envelope } = readinessRow;
  const missing = { ...envelope, event: "subtitle-observation", phase: "missing", track: 1, selection: "selection",
    packets: 1, ranges: [[20, 30]] };
  assert.equal(validate(missing), null);
  assert.ok(validate({ ...missing, ranges: [[30, 20]] }));
  const manyRanges = Array.from({ length: MAX_ACTUAL_TRACE_BYTES }, (_, i) => [2 * i, 2 * i + 1]);
  assert.ok(validate({ ...missing, packets: manyRanges.length, ranges: manyRanges }));
  assert.ok(validate({ ...missing, serviceStart }));
  assert.ok(validate({ ...missing, serviceEnd, cueText: "private media content" }));
});

test("a retained reply without its request, action or original result cannot complete replay", () => {
  const { serviceStart, serviceEnd, ...retained } = { ...readinessRow, phase: "retained" };
  assert.equal(validate(retained), null, "the reader must admit a locally valid retained observation");
  const stream = [
    { version: 2, producer: "proxy", incarnation: "proxy", sequence: 1, at: 100, event: "stream", phase: "begin" },
    retained,
    { version: 2, producer: "proxy", incarnation: "proxy", sequence: 3, at: 120, event: "stream", phase: "end", highWater: 3 }
  ];
  assert.equal(replay(stream).complete, false, "closing the proxy stream supplies none of the absent causal witnesses");
});

const observationScope = { version: 2, sequence: 2, at: 110, page: "page", action: "seek", revision: 1, seekId: SEEK_A };
const browserObservation = { ...observationScope, producer: "browser", incarnation: "page" };

test("a confirmed frame requires the witnessed frame and confirmation marks", () => {
  const phase = { ...browserObservation, event: "frame-observation", phase: "confirmed" };
  assert.equal(validate({ ...phase, frameAt: 100, confirmedAt: 110, mediaTime: 5, presentedFrames: 2 }), null);
  assert.ok(validate(phase), "a phase name alone cannot confirm a frame");
});

test("a rendered estimate requires visible numeric text and its revision", () => {
  const phase = { ...browserObservation, event: "display-observation", phase: "rendered" };
  assert.equal(validate({ ...phase, label: "2 s", rawSeconds: 2, visible: true, forecastRevision: 1,
    deadline: 2110, overlaySequence: "overlay-a", paintObserved: false }), null);
  assert.ok(validate(phase), "a phase name alone cannot witness a rendered estimate");
  assert.ok(validate({ ...phase, label: "", rawSeconds: 2, visible: true, forecastRevision: 1,
    deadline: 2110, overlaySequence: "overlay-a", paintObserved: false }), "empty text cannot witness a rendered estimate");
});

test("a published subtitle observation requires accepted cues with a revision", () => {
  const phase = { ...observationScope, producer: "proxy", incarnation: "proxy", request: "request-a",
    event: "subtitle-observation", phase: "published", track: 1, selection: "selection" };
  assert.equal(validate({ ...phase, cues: 2, cueRevision: 1 }), null);
  assert.ok(validate(phase), "a phase name alone cannot witness cue publication");
  assert.ok(validate({ ...phase, cues: 0, cueRevision: 1 }), "no cues were published");
});

test("the subtitle wire accepts exact packet ordinals within the bounded observation", () => {
  const many = Array.from({ length: MAX_ACTUAL_TRACE_BYTES }, (_, ordinal) => ordinal);
  const list = { ...observationScope, producer: "proxy", incarnation: "proxy", request: "request-a",
    event: "subtitle-observation", phase: "list", track: 1, selection: "selection",
    packets: 2, ranges: [[20, 40]], packetIds: [6, 7] };
  assert.equal(validate(list), null);
  assert.ok(validate({ ...list, packetIds: [-1, 7] }));
  assert.ok(validate({ ...list, packets: many.length, packetIds: many }));
});

function retainedReadinessStream() {
  const action = { ...readinessAction, event: "action" };
  const proxy = { version: 2, producer: "proxy", incarnation: "proxy" };
  const identity = { ...proxy, event: "identity", page: action.page, action: action.action,
    revision: action.revision, seekId: SEEK_A };
  const { serviceStart, serviceEnd, ...retained } = readinessRow;
  return [
    { version: 2, producer: "browser", incarnation: "page", sequence: 1, at: 30, event: "stream", phase: "begin" },
    { ...action, sequence: 2, at: 30, phase: "begin" },
    { ...action, sequence: 3, at: 320, phase: "end", outcome: "no-frame" },
    { version: 2, producer: "browser", incarnation: "page", sequence: 4, at: 321, event: "stream", phase: "end", highWater: 4 },
    { ...proxy, sequence: 1, at: 98, event: "stream", phase: "begin" },
    { ...identity, sequence: 2, at: 99, request: "request-a" },
    { ...readinessRow, sequence: 3 },
    { ...identity, sequence: 4, at: 209, request: "request-b" },
    { ...retained, sequence: 5, at: 210, phase: "retained", request: "request-b", delayOrigin: 210, delaySeconds: 1.89 },
    { ...proxy, sequence: 6, at: 211, event: "stream", phase: "end", highWater: 6 }
  ];
}

test("retained readiness replay requires the exact action and revision", () => {
  const fixture = retainedReadinessStream();
  assert.deepEqual(replay(fixture).reasons, []);
  for (const change of [{ action: "other-seek" }, { revision: 2 }]) {
    const records = fixture.map(row => row.event === "action" ? { ...row, ...change } : row);
    assert.deepEqual(replay(records).reasons, ["missing-identity"], JSON.stringify(change));
  }
});

test("retained readiness replay requires its own request identity", () => {
  const fixture = retainedReadinessStream();
  assert.deepEqual(replay(fixture).reasons, []);
  const records = fixture.map(row => row.event === "identity" && row.request === "request-b"
    ? { ...row, request: "other-request" } : row);
  assert.deepEqual(replay(records).reasons, ["missing-identity"]);
});

test("retained readiness replay requires the original computed result", () => {
  const fixture = retainedReadinessStream();
  assert.deepEqual(replay(fixture).reasons, []);
  const records = fixture.map(row => row.event === "readiness-observation" && row.phase === "retained"
    ? { ...row, result: "other-calculation" } : row);
  assert.deepEqual(replay(records).reasons, ["missing-readiness-result"]);
});

test("retained readiness replay resolves the positive fallback verdict after source read failure", () => {
  const fixture = retainedReadinessStream();
  const records = fixture.map(row => {
    if (row.event !== "readiness-observation" || row.phase !== "computed") return row;
    const { serviceStart, serviceEnd, ...origin } = row;
    return { ...origin, phase: "failed", ready: false, reason: "source-read-failed", subtitle: { state: "off" } };
  });
  assert.equal(validate(records.find(row => row.phase === "failed")), null);
  assert.deepEqual(replay(records).reasons, []);
});

test("retained readiness cannot reuse a failed read without a fallback verdict", () => {
  const records = retainedReadinessStream().map(row => {
    if (row.event !== "readiness-observation" || row.phase !== "computed") return row;
    const { serviceStart, serviceEnd, delayOrigin, delaySeconds, ...origin } = row;
    return { ...origin, phase: "failed", reason: "source-read-failed" };
  });
  assert.equal(validate(records.find(row => row.phase === "failed")), null);
  assert.deepEqual(replay(records).reasons, ["missing-readiness-result"]);
});

const renderedEstimate = { ...browserObservation, event: "display-observation", phase: "rendered", label: "2 s",
  rawSeconds: 2, visible: true, forecastRevision: 1, deadline: 2110, overlaySequence: "overlay-a", paintObserved: false };

test("a rendered estimate requires its label even with complete timing", () => {
  assert.equal(validate(renderedEstimate), null);
  const { label, ...unlabelled } = renderedEstimate;
  assert.ok(validate(unlabelled)?.reason);
});

test("a rendered estimate requires its forecast revision even with visible numeric text", () => {
  assert.equal(validate(renderedEstimate), null);
  const { forecastRevision, ...unrevisioned } = renderedEstimate;
  assert.ok(validate(unrevisioned)?.reason);
});

test("a published subtitle observation requires the revision of its accepted cues", () => {
  const record = { ...observationScope, producer: "proxy", incarnation: "proxy", request: "request-a",
    event: "subtitle-observation", phase: "published", track: 1, selection: "selection", cues: 2, cueRevision: 1 };
  assert.equal(validate(record), null);
  const { cueRevision, ...unrevisioned } = record;
  assert.ok(validate(unrevisioned)?.reason);
});

test("the subtitle packet identifier count has a limit below the record byte limit", () => {
  const packetIds = Array.from({ length: OPENING_MAX_INTERVALS_PER_RECORD }, (_, ordinal) => ordinal);
  const list = { ...observationScope, producer: "proxy", incarnation: "proxy", request: "request-a",
    event: "subtitle-observation", phase: "list", track: 1, selection: "selection",
    packets: packetIds.length, ranges: [[20, 40]], packetIds };
  assert.equal(validate(list), null);
  const oversized = { ...list, packets: packetIds.length + 1, packetIds: [...packetIds, packetIds.length] };
  assert.ok(new TextEncoder().encode(JSON.stringify(oversized)).length < MAX_ACTUAL_TRACE_BYTES);
  assert.ok(validate(oversized)?.reason);
});
