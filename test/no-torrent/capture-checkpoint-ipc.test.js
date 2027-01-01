import assert from "node:assert/strict";
import { test } from "node:test";
import { readObject, validateAnswer, writeObject } from "../../contract/inside.js";
import { readCaptureCheckpointRequest, validateActualTrace } from "../../contract/envelope.js";
import { Command, Event, MAIN_THREAD } from "../../services/torrent/worker/protocol.js";
import { createResponder } from "../../services/torrent/worker/responder.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";
import { ANSWERS, answerTo, threadEvent } from "./helpers/inside-events.js";
import { typeOf } from "./helpers/contract-events.js";
import { settle } from "./helpers/wait.js";

const COMMAND = "thread.trace-checkpoint";
const workerOwner = "worker-checkpoint-a";
const proxyOwner = "proxy-checkpoint-a";
const epoch = "1798811243.5";
const request = { capture: "6d55e226-f34b-4dd7-b2a7-f6287ffeebff", checkpoint: "50325dd2-fc14-4a63-84e8-66f391b42774", page: "page-a", phase: "sample",
  scope: { action: "frame-a", revision: 0, consumer: "viewer-a", generation: 0, seekId: null, request: 0 } };
const next = { ...request, checkpoint: "60863270-d48f-4fa2-8430-c213357adf11" };
const marker = (fields = request, sequence = 2) => ({ ...fields, version: 2, producer: "worker", incarnation: workerOwner, event: "capture-checkpoint", sequence, highWater: sequence, at: 405, epoch });
const begin = { version: 2, producer: "worker", incarnation: workerOwner, event: "stream", sequence: 1, at: 400, phase: "begin" };
const ref = row => ({ owner: row.incarnation, sequence: row.sequence, epoch: row.epoch });
const without = (row, key) => Object.fromEntries(Object.entries(row).filter(([field]) => field !== key));
const CHECK = { timeout: 5000 };

function watch(promise) {
  const result = { done: false };
  result.wait = Promise.resolve(promise).then(value => { result.value = value; result.done = true; }, error => { result.error = error; result.done = true; });
  return result;
}
function refused(outcome) {
  assert.equal(outcome.done, true, "the refusal resolves the transaction");
  assert.ok(outcome.error || outcome.value == null, "refusal does not publish a success receipt");
}

test("the real inside message and answer checks admit exact checkpoint data only", () => {
  assert.equal(Command.TRACE_CHECKPOINT, COMMAND);
  for (const data of [request, { ...without(request, "scope"), phase: "start" }, { ...without(request, "scope"), phase: "end" }]) {
    assert.deepEqual(readCaptureCheckpointRequest(data), data);
    const event = writeObject(COMMAND, MAIN_THREAD, data);
    assert.ok(readObject(event, { source: MAIN_THREAD, types: [COMMAND] }).event);
    assert.equal(validateAnswer("trace-checkpoint", marker(data)), null);
  }
  const check = data => readObject(writeObject(COMMAND, MAIN_THREAD, data), { source: MAIN_THREAD, types: [COMMAND] });
  for (const bad of [without(request, "capture"), without(request, "checkpoint"), without(request, "scope"),
    { ...request, phase: "bad" }, { ...request, phase: "end" }, { ...request, scope: without(request.scope, "request") },
    { ...request, scope: { ...request.scope, generation: false } }, { ...request, sourceKey: "source" },
    { ...request, owner: workerOwner }, { ...request, highWater: 2 }, { ...request, credential: "secret" }]) assert.ok(check(bad).reason);
  for (const data of [true, false, {}, ref(marker()), { ...marker(), producer: "proxy" }, without(marker(), "highWater"),
    { ...marker(), proxy: ref(marker()) }, { ...marker(), scope: without(request.scope, "generation") }]) assert.ok(validateAnswer("trace-checkpoint", data));
  assert.ok(readObject(writeObject(COMMAND, MAIN_THREAD, request, { causationid: crypto.randomUUID() }), { source: MAIN_THREAD, types: [COMMAND] }).reason);
  assert.ok(readObject(writeObject(COMMAND, MAIN_THREAD, request, { subject: "unexpected" }), { source: MAIN_THREAD, types: [COMMAND] }).reason);
});

test("worker owner sends the exact locally allocated marker by ordinary WAIT_TRACE and ordinary correlated RESULT", CHECK, async () => {
  const sent = [];
  let now = 400;
  let respond;
  let ran = 0;
  const jobs = createSourceAddJobs({ incarnation: workerOwner, now: () => now, emit: record => respond.say(Event.WAIT_TRACE, { record }) });
  respond = createResponder({ port: { postMessage: row => sent.push(structuredClone(row)) }, run: event => {
    ran++;
    assert.equal(event.type, COMMAND);
    const row = jobs.checkpoint(event.data);
    if (!row) throw new Error("checkpoint unavailable");
    return row;
  }, facts: { receive() {}, flush() {} }, fragmentDone() {}, warn() {} });
  const first = writeObject(COMMAND, MAIN_THREAD, request);
  await respond.receive(first);
  await settle();
  assert.equal(ran, 1);
  assert.deepEqual(sent.map(typeOf), [Event.WAIT_TRACE, Event.WAIT_TRACE, Event.RESULT]);
  assert.deepEqual(sent[0].data.record, begin);
  const row = sent[1].data.record;
  assert.deepEqual(row, { ...marker(), epoch: String(performance.timeOrigin), at: 400 });
  assert.equal(validateActualTrace(row), null);
  assert.equal(sent[2].causationid, first.id);
  assert.deepEqual(sent[2].data.result, row);
  now = 401;
  const second = writeObject(COMMAND, MAIN_THREAD, next);
  await respond.receive(second);
  await settle();
  assert.deepEqual(sent.slice(3).map(typeOf), [Event.WAIT_TRACE, Event.RESULT]);
  assert.deepEqual(sent[3].data.record, { ...marker(next, 3), epoch: String(performance.timeOrigin), at: 401 });
  assert.deepEqual(sent[4].data.result, sent[3].data.record);
  assert.equal(sent[4].causationid, second.id);
  jobs.close();
  assert.equal(sent.at(-1).data.record.phase, "end");
  const after = writeObject(COMMAND, MAIN_THREAD, next);
  await respond.receive(after);
  await settle();
  assert.equal(typeOf(sent.at(-1)), Event.ERROR);
  assert.equal(sent.at(-1).causationid, after.id);
  assert.equal(sent.filter(row => row.data.record?.event === "capture-checkpoint").length, 2);
});

test("worker local sink failure or failed opening cannot return a positive checkpoint marker", () => {
  for (const failSequence of [1, 2]) {
    const attempted = [], accepted = [];
    const jobs = createSourceAddJobs({ incarnation: workerOwner, now: () => 400, emit: row => {
      attempted.push(row.sequence);
      if (row.sequence === failSequence) throw new Error("sink refused native row");
      accepted.push(row);
    } });
    assert.ok(jobs.checkpoint(request) == null);
    assert.ok(attempted.includes(failSequence));
    assert.ok(!accepted.some(row => row.sequence === failSequence));
    const after = jobs.checkpoint(next);
    if (after) assert.ok(after.sequence > failSequence);
    jobs.close();
    assert.ok(jobs.checkpoint(next) == null);
    assert.equal(accepted.filter(row => row.event === "stream" && row.phase === "end").length, 1);
  }
});

async function scene({ knownWorker = true, failSink = () => false } = {}) {
  let trace;
  let generation = 1;
  let now = 90;
  const rows = [];
  const workerPort = await fakePool(() => trace.workerEnded(), { onWaitTrace: data => trace.worker(data.record) });
  trace = new SourceWaitTrace({ incarnation: proxyOwner, now: () => now, emit: row => {
    if (failSink(row)) throw new Error("native sink refused");
    rows.push(structuredClone(row));
  }, captureWorkerCheckpoint: (input, options) => workerPort.pool.captureCheckpoint(input, options) });
  assert.equal(typeof trace.captureCheckpoint, "function");
  assert.equal(typeof workerPort.pool.captureCheckpoint, "function");
  const emit = row => workerPort.worker.emit("message", threadEvent("wait-trace", { record: row }));
  if (knownWorker) emit(begin);
  const start = (input = request, options = {}) => {
    const initial = generation;
    const before = workerPort.sent.length;
    const abort = new AbortController();
    const outcome = watch(trace.captureCheckpoint(input, { isCurrent: () => generation === initial, signal: abort.signal, ...options }));
    const question = workerPort.sent[before];
    return { outcome, abort, question,
      reply: row => { assert.ok(question); workerPort.worker.emit("message", answerTo(question, "result", { result: row })); } };
  };
  return { ...workerPort, rows, trace, start, emit, change: () => { generation++; }, time: at => { now = at; },
    proxies: () => rows.filter(row => row.producer === "proxy" && row.event === "capture-checkpoint") };
}

for (const eventFirst of [true, false]) test(`proxy requires both actual forwarded worker marker and real Caller result (${eventFirst ? "event" : "reply"} first)`, CHECK, async () => {
  const s = await scene({ knownWorker: eventFirst });
  const t = s.start();
  assert.equal(typeOf(t.question), COMMAND);
  assert.deepEqual(t.question.data, request);
  const row = marker();
  if (eventFirst) s.emit(row);
  else t.reply(row);
  await settle();
  assert.equal(t.outcome.done, false);
  assert.deepEqual(s.proxies(), []);
  if (eventFirst) t.reply(structuredClone(row));
  else { s.emit(begin); s.emit(structuredClone(row)); }
  s.time(91);
  await t.outcome.wait;
  assert.equal(t.outcome.error, undefined);
  const [p] = s.proxies();
  assert.equal(s.proxies().length, 1);
  assert.deepEqual(s.rows.filter(r => r.event === "capture-checkpoint" && r.producer === "worker"), [row]);
  assert.deepEqual(p, { ...request, version: 2, producer: "proxy", incarnation: proxyOwner, sequence: 2, highWater: 2,
    at: p.at, event: "capture-checkpoint", epoch: String(performance.timeOrigin), worker: ref(row) });
  assert.ok(p.at === 90 || p.at === 91, "actual local publication time");
  assert.deepEqual(t.outcome.value, { ...request, worker: ref(row), proxy: ref(p) });
  assert.equal(s.rows.some(r => r.producer === "browser"), false);
  assert.deepEqual(s.sent.map(typeOf), [COMMAND]);
  s.emit({ ...without(begin, "phase"), sequence: 3, event: "loss", reason: "capture-gap", count: 1 });
  assert.equal(s.rows.at(-1).sequence, 3);
});

test("checkpoint correlation refuses wrong native identity, duplicate evidence, sink loss, stale generation and owner retirement", CHECK, async () => {
  for (const [label, act, options] of [
    ["full record mismatch", (s, t) => { s.emit(marker()); t.reply({ ...marker(), at: 406 }); }],
    ["scope mismatch numeric/string", (s, t) => { s.emit(marker()); t.reply(marker({ ...request, scope: { ...request.scope, request: "0" } })); }],
    ["wrong worker owner", (s, t) => { const r = { ...marker(), incarnation: "other-worker" }; s.emit(r); t.reply(r); }],
    ["duplicate forwarded evidence", (s, t) => { s.emit(marker()); s.emit(marker()); t.reply(marker()); }],
    ["worker sink refuses", (s, t) => { s.emit(marker()); t.reply(marker()); }, { failSink: r => r.producer === "worker" && r.event === "capture-checkpoint" }],
    ["proxy sink refuses", (s, t) => { s.emit(marker()); t.reply(marker()); }, { failSink: r => r.producer === "proxy" && r.event === "capture-checkpoint" } ],
    ["stale monotone lease", (s, t) => { s.emit(marker()); s.change(); s.change(); t.reply(marker()); }],
    ["worker reset", (s, t) => { s.emit(marker()); s.trace.workerEnded(); t.reply(marker()); }],
    ["worker reset before first begin", (s, t) => { s.trace.workerEnded(); s.emit(begin); s.emit(marker()); t.reply(marker()); }, { knownWorker: false }],
    ["worker stream end", (s, t) => { s.emit(marker()); s.emit({ ...begin, sequence: 3, phase: "end", highWater: 3 }); t.reply(marker()); }],
    ["proxy close", (s, t) => { s.emit(marker()); s.trace.close(); t.reply(marker()); }],
    ["invalid reply shape", (s, t) => { s.emit(marker()); t.reply(ref(marker())); }]
  ]) {
    const s = await scene(options);
    const t = s.start();
    act(s, t);
    await settle();
    if (!t.outcome.done) t.abort.abort();
    await t.outcome.wait;
    refused(t.outcome);
    assert.deepEqual(s.proxies(), [], label);
    assert.equal(s.sent.some(row => typeOf(row) === "thread.cancel-read"), false);
  }
});

test("one bounded pending checkpoint ignores late IPC after abort or deadline and leaves later ordinary calls intact", CHECK, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const deadline of [false, true]) {
    const s = await scene();
    const first = s.start();
    const parallel = s.start(next);
    await settle();
    await parallel.outcome.wait;
    refused(parallel.outcome);
    assert.equal(s.sent.length, 1, "capacity refuses before posting");
    if (deadline) t.mock.timers.tick(6000);
    else first.abort.abort();
    await first.outcome.wait;
    refused(first.outcome);
    const fresh = s.start(next);
    assert.equal(typeOf(fresh.question), COMMAND);
    s.emit(marker());
    first.reply(marker());
    // A malformed late answer still has a valid transport envelope. If the
    // cancelled Caller entry remains, its answer validator would log refusal.
    const warned = t.mock.method(console, "warn", () => {});
    first.reply({ result: "not a marker" });
    assert.equal(warned.mock.calls.length, 0, "cancelled Caller slot is absent");
    warned.mock.restore();
    await settle();
    assert.equal(fresh.outcome.done, false, "late previous event and reply cannot settle fresh question");
    assert.deepEqual(s.proxies(), []);
    s.emit(marker(next, 3));
    fresh.reply(marker(next, 3));
    await fresh.outcome.wait;
    assert.equal(fresh.outcome.error, undefined);
    assert.equal(fresh.outcome.value.checkpoint, next.checkpoint);
    const ordinary = s.pool.getTorrentTotals();
    const question = s.sent.at(-1);
    assert.equal(typeOf(question), "thread.torrent-totals");
    s.worker.emit("message", answerTo(question, "result", { result: ANSWERS["torrent-totals"].data }));
    assert.deepEqual(await ordinary, ANSWERS["torrent-totals"].data);
    assert.deepEqual(s.sent.map(typeOf), [COMMAND, COMMAND, "thread.torrent-totals"]);
  }
});


test("ordinary worker result and native trace forwarding remain separate from any checkpoint", CHECK, async () => {
  const heard = [];
  const { pool, worker, sent } = await fakePool(() => {}, { onWaitTrace: data => heard.push(data.record) });
  const promise = pool.getTorrentTotals();
  const question = sent.at(-1);
  assert.equal(typeOf(question), "thread.torrent-totals");
  worker.emit("message", threadEvent("wait-trace", { record: begin }));
  worker.emit("message", answerTo(question, "result", { result: ANSWERS["torrent-totals"].data }));
  assert.deepEqual(await promise, ANSWERS["torrent-totals"].data);
  assert.deepEqual(heard, [begin]);
  assert.equal(sent.length, 1);
});
