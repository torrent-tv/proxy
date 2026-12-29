import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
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
