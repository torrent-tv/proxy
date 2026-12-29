import assert from "node:assert/strict";
import { test } from "node:test";
import * as contract from "../../contract/envelope.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { VideoTrack } from "../../services/media/tracks/VideoTrack.js";
import { settle } from "./helpers/wait.js";

const scope = Object.freeze({ page: "retry-page", action: "open", revision: 1, consumer: "viewer", generation: 1 });
const request = "current-file-request";
const file = { sourceKey: "fixture-source", fileIndex: 0 };
const context = Object.freeze({ ...scope, request });
const link = "request-on-wire";
const owner = "repeat-owner";
const attempt = "opening-attempt";
const missing = { kind: "needs-ranges", ranges: [[8, 15]] };
const waitingForMemory = { kind: "needs-memory", bytes: 65536 };
const ready = { kind: "result", value: { tracks: [new VideoTrack({ trackNumber: 1, declaredIndex: 0,
  codecId: "V_MPEG4/ISO/AVC", width: 64, height: 64, fps: 24 })], media: { format: "matroska", durationSeconds: 4 } } };

function recording(enabled) {
  const rows = [];
  let tick = 5;
  const now = () => tick;
  const stream = enabled ? contract.createActualTrace({ producer: "proxy", incarnation: owner, now,
    emit: row => rows.push(row) }) : null;
  const witness = { row: "P3", scope, request, link };
  stream?.write("opening-witness", { ...witness, phase: "accept" });
  return { rows, now, at: value => { tick = value; }, prepared: () => stream?.write("opening-witness", { ...witness, phase: "prepare" }),
    diagnostic: stream ? { openingTrace: { stream, now }, openingContext: context, openingIsCurrent: () => true } : {} };
}

function declarationGates(length) {
  return Array.from({ length }, () => ({ entered: Promise.withResolvers(), answer: Promise.withResolvers() }));
}

async function planScene(enabled, cancel = false) {
  const tape = recording(enabled);
  const gates = declarationGates(4);
  const reads = [];
  let sourceChanged;
  let subscriptionsRemoved = 0;
  const product = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9090",
    sourceRegistry: { get: key => key === file.sourceKey ? { source: "fixture", sourceType: "fake" } : null },
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film.mkv", length: 64 }] }) },
    subscribeSource: (sourceKey, fileIndex, listener) => {
      assert.deepEqual({ sourceKey, fileIndex }, file);
      assert.equal(sourceChanged, undefined, "one real subscription precedes the reads");
      sourceChanged = listener;
      return () => { sourceChanged = undefined; subscriptionsRemoved++; };
    },
    readDeclarations: ({ sourceKey, fileIndex }) => {
      assert.deepEqual({ sourceKey, fileIndex }, file);
      assert.equal(typeof sourceChanged, "function", "the planner subscribed before reading");
      const slot = gates[reads.length];
      reads.push(tape.now());
      slot.entered.resolve();
      return slot.answer.promise;
    } });
  const controller = new AbortController();
  tape.at(10);
  const plan = product.getReadyPlan({ ...file, ...tape.diagnostic }, { signal: controller.signal });
  await gates[0].entered.promise;
  if (cancel) {
    const rejected = assert.rejects(plan, { name: "AbortError" });
    const queued = sourceChanged;
    tape.at(20);
    queued({ kind: "bytes-changed" });
    await settle();
    assert.deepEqual(reads, [10], "the event cannot re-enter an unfinished read");
    tape.at(21);
    controller.abort();
    await rejected;
    assert.equal(subscriptionsRemoved, 1);
    tape.at(22);
    queued({ kind: "bytes-changed" });
    gates[0].answer.resolve(missing);
    await settle();
    return { rows: tape.rows, reads, subscriptionsRemoved };
  }
  tape.at(18);
  sourceChanged({ kind: "bytes-changed" });
  tape.at(19);
  sourceChanged({ kind: "bytes-changed" });
  await settle();
  assert.deepEqual(reads, [10], "notifications coalesce while the original read is still running");
  let returned;
  const answer = plan.then(value => { returned = value; return value; });
  for (const [index, time] of [[1, 20], [2, 30], [3, 40]]) {
    assert.deepEqual(reads, [10, 20, 30].slice(0, index));
    assert.equal(returned, undefined, "no pending plan was admitted");
    tape.at(time);
    if (index === 1) gates[0].answer.resolve(missing);
    else sourceChanged({ kind: "bytes-changed" });
    await gates[index].entered.promise;
    gates[index].answer.resolve(index < 3 ? missing : ready);
    await settle();
  }
  const result = await answer;
  tape.prepared();
  assert.equal(subscriptionsRemoved, 1);
  assert.deepEqual([result.pending, result.mode, result.videoCodec, result.durationSeconds], [undefined, "direct", "h264", 4]);
  assert.deepEqual(reads, [10, 20, 30, 40]);
  return { rows: tape.rows, reads, result };
}

async function readScene(enabled) {
  const tape = recording(enabled);
  const gates = declarationGates(3);
  const reads = [];
  const delivered = [];
  const input = { ...file, requestId: request, fileSize: 64, ...tape.diagnostic };
  const pending = new MediaReadRequests({ read: async (params, statement) => {
    assert.equal(params, input);
    assert.equal(statement, "packets");
    const slot = gates[reads.length];
    const revision = pending.revision(file.sourceKey, file.fileIndex);
    const memoryRevision = pending.memoryRevision();
    reads.push(tape.now());
    slot.entered.resolve();
    const result = await slot.answer.promise;
    pending.record(params, statement, result, revision, memoryRevision);
  } });
  pending.subscribe(file.sourceKey, file.fileIndex, result => delivered.push(result.kind));
  tape.at(10);
  pending.record(input, "packets", missing);
  tape.at(15);
  pending.memoryChanged();
  pending.bytesChanged(file.sourceKey, 1);
  await settle();
  assert.deepEqual(reads, [], "a pending range does not wake for another file or memory");
  for (const [index, time, result] of [[0, 20, missing], [1, 30, waitingForMemory], [2, 40, { kind: "result", value: [1, 2] }]]) {
    tape.at(time);
    if (index < 2) pending.bytesChanged(file.sourceKey, file.fileIndex);
    else pending.memoryChanged();
    await gates[index].entered.promise;
    gates[index].answer.resolve(result);
    await settle();
    if (index === 1) {
      tape.at(35);
      pending.bytesChanged(file.sourceKey, file.fileIndex);
      await settle();
      assert.deepEqual(reads, [20, 30], "a range arrival does not wake the request once it is waiting for memory");
    }
  }
  tape.prepared();
  assert.deepEqual(reads, [20, 30, 40]);
  assert.deepEqual(delivered, ["bytes-changed", "bytes-changed", "bytes-changed", "result"]);
  return { rows: tape.rows, reads, delivered };
}

function browserBracket() {
  const b = (sequence, at, event, fields) => ({ version: 2, producer: "browser", incarnation: scope.page,
    sequence, at, event, ...fields });
  const cut = { scope, attempt, originAt: 100 };
  const witness = { row: "A12", scope, attempt, request, link };
  return [
    b(1, 100, "stream", { phase: "begin" }),
    b(2, 100, "input", { page: scope.page, input: "gesture", kind: "open", phase: "begin", originAt: 100 }),
    b(3, 100, "action", { page: scope.page, action: scope.action, revision: scope.revision, phase: "begin", originAt: 100 }),
    b(4, 100, "identity", { page: scope.page, action: scope.action, revision: scope.revision, input: "gesture" }),
    b(5, 100, "opening-cut", { ...cut, kind: "intent" }),
    b(6, 105, "opening-witness", { ...witness, phase: "send" }),
    b(7, 105, "opening-cut", { ...cut, kind: "first-dispatch", request, link }),
    b(8, 150, "opening-witness", { ...witness, phase: "receipt" }),
    b(9, 151, "opening-witness", { ...witness, phase: "adopt" }),
    b(10, 151, "opening-cut", { ...cut, kind: "plan", request, link })
  ];
}

function checkRetryCycles(rows, row, wakeTimes) {
  const retries = rows.filter(fact => fact.row === row && fact.event === "opening-retry");
  const dispatch = retries.filter(fact => fact.phase === "dispatch");
  const wake = retries.filter(fact => fact.phase === "wake");
  assert.deepEqual(dispatch.map(fact => fact.at), [20, 30, 40], "each real retry dispatch is visible exactly once");
  assert.deepEqual(wake.map(fact => fact.at), wakeTimes, "real callback times survive coalescing and deferred dispatch");
  assert.equal(new Set(dispatch.map(fact => fact.op)).size, 3, "a still-pending result must not reuse a dispatched retry operation");
  assert.equal(new Set(dispatch.map(fact => fact.resource)).size, 1, "all three cycles waited for the same real file operation");
  for (const [index, fact] of dispatch.entries()) {
    const signal = wake[index];
    assert.equal(signal.op, fact.op);
    assert.equal(signal.resource, fact.resource);
    assert.ok(signal.sequence < fact.sequence, "the wake must precede the actual recheck");
    assert.ok(rows.some(event => event.event === "opening-link" && event.row === row && event.op === fact.op &&
      event.resource === fact.resource && event.phase === "attach" && event.request === request &&
      Object.entries(scope).every(([key, value]) => event.scope?.[key] === value)), "the exact authenticated demand owns the cycle");
    assert.ok(rows.some(event => event.row === row && event.op === fact.op && event.sequence > fact.sequence &&
      event.phase === "end" && event.outcome === (index < 2 ? "pending" : "success")), "pending rechecks finish without claiming success");
  }
  assert.ok(retries.every(fact => fact.scheduledAt === undefined && fact.dueAt === undefined && fact.delayMs === undefined),
    "real callbacks do not invent deadlines");
  assert.equal(typeof contract.reconstructOpeningCut, "function");
  assert.ok(rows.every(fact => fact.event !== "loss"), "all emitted owner facts must pass the shared schema");
  const replayOptions = { ...scope, attempt, kind: "plan", expectedAtomIds: [row] };
  const replay = records => contract.reconstructOpeningCut([...browserBracket(), ...records], replayOptions);
  const admitted = replay(rows);
  assert.deepEqual(admitted.gaps, [], JSON.stringify(admitted.gaps));
  assert.equal(admitted.coverage, true);
  assert.deepEqual(admitted.rows[row].ownerFacts.filter(fact => fact.event === "opening-retry" && fact.phase === "dispatch")
    .map(fact => fact.op), dispatch.map(fact => fact.op), "replay keeps the three exact physically consumed cycles");

  const firstDispatch = rows.indexOf(dispatch[0]);
  const reused = [...rows.slice(0, firstDispatch + 1), { ...wake[0], at: dispatch[0].at }, ...rows.slice(firstDispatch + 1)]
    .map((fact, index) => ({ ...fact, sequence: index + 1 }));
  assert.ok(replay(reused).gaps.some(gap => gap.reason === "invalid-retry"),
    "an extra wake on the already-dispatched operation must not become a new cycle in replay");
}

test("two still-pending playback preparation rechecks keep their distinct real retry cycles", { timeout: 5000 }, async () => {
  const untraced = await planScene(false);
  const traced = await planScene(true);
  assert.deepEqual(traced.reads, untraced.reads);
  assert.deepEqual(traced.result, untraced.result);
  assert.deepEqual(untraced.rows, []);
  checkRetryCycles(traced.rows, "PlanWait", [18, 30, 40]);
});

test("aborting an in-flight plan after a queued notification cannot dispatch a retry", { timeout: 5000 }, async () => {
  const untraced = await planScene(false, true);
  const traced = await planScene(true, true);
  assert.deepEqual(traced.reads, [10]);
  assert.deepEqual(traced.reads, untraced.reads);
  assert.equal(traced.subscriptionsRemoved, untraced.subscriptionsRemoved);
  const wait = traced.rows.filter(fact => fact.row === "PlanWait");
  const cancelled = wait.find(fact => ["end", "discard"].includes(fact.phase) &&
    ["cancelled", "superseded"].includes(fact.outcome));
  assert.ok(cancelled, "the actual withdrawn plan wait closes without claiming readiness");
  assert.ok(wait.some(fact => fact.event === "opening-link" && fact.phase === "attach" && fact.op === cancelled.op &&
    fact.resource === cancelled.resource && fact.request === request), "the terminal belongs to the withdrawn request");
  assert.ok(!wait.some(fact => fact.event === "opening-retry" && fact.phase === "dispatch"));
  assert.ok(!wait.some(fact => fact.phase === "end" && fact.outcome === "success"));
});

test("pending byte and memory rechecks cannot reuse the preceding file-read retry operation", { timeout: 5000 }, async () => {
  const untraced = await readScene(false);
  const traced = await readScene(true);
  assert.deepEqual(traced.reads, untraced.reads);
  assert.deepEqual(traced.delivered, untraced.delivered);
  assert.deepEqual(untraced.rows, []);
  checkRetryCycles(traced.rows, "P2", [20, 30, 40]);
});
