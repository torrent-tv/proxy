import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import * as contract from "../../contract/envelope.js";
import * as channel from "../../services/torrent/worker/channel.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { handleApiClientLogsPost } from "../../routes/api/client-logs/post.js";
import { actualTraceStream } from "./helpers/actual-trace-stream.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";

const context = (page, seekId = SEEK_A) => ({ page, action: "frame-1", revision: 1, consumer: page,
  seekId, request: "r1" });

function replay(rows) {
  assert.equal(typeof contract.reconstructActualTrace, "function", "the shared package exposes actual stream reconstruction");
  return contract.reconstructActualTrace(rows);
}

function validate(row) {
  assert.equal(typeof contract.validateActualTrace, "function", "the shared package validates actual event records");
  return contract.validateActualTrace(row);
}

test("shared operation identity survives opposite arrival order, duplicate delivery and a restarted worker", () => {
  const rows = actualTraceStream();
  const result = replay([...rows].reverse().concat(structuredClone(rows)));
  assert.deepEqual(result.reasons, []);
  assert.equal(result.complete, true);
  assert.deepEqual(result.jobs.map(({ owner, job, dependants }) => [owner, job,
    dependants.map(({ page, action }) => [page, action])]).sort(), [
    ["worker-a", "op-1", [["page-b", "frame-1"]]], ["worker-b", "op-1", [["page-a", "frame-1"]]]
  ]);
});

test("an unknown job owner is ambiguous even with one temporally adjacent operation", () => {
  const rows = actualTraceStream();
  delete rows.find(row => row.event === "dependency").jobOwner;
  const result = replay(rows);
  assert.equal(result.complete, false);
  assert.ok(result.reasons.includes("missing-identity"));
});

test("replay distinguishes a missing beginning, an internal gap, a truncated tail and conflicting evidence", () => {
  const rows = actualTraceStream();
  const worker = rows.filter(row => row.incarnation === "worker-a");
  for (const [omit, reason] of [[worker[0], "missing-begin"], [worker[2], "sequence-gap"], [worker.at(-1), "missing-end"]]) {
    const result = replay(rows.filter(row => row !== omit));
    assert.equal(result.complete, false);
    assert.ok(result.reasons.includes(reason), reason);
  }
  const result = replay([...rows, { ...worker[1], at: worker[1].at + 1 }]);
  assert.equal(result.complete, false);
  assert.ok(result.reasons.includes("conflicting-duplicate"));
});

test("the common reader accepts terminal outcomes and rejects missing, malformed and unbounded identities", () => {
  const rows = actualTraceStream();
  for (const row of rows) assert.equal(validate(row), null, JSON.stringify(row));
  const terminal = rows.find(row => row.event === "action" && row.phase === "end");
  for (const outcome of ["success", "failed", "cancelled", "superseded", "timeout", "no-frame"]) {
    assert.equal(validate({ ...terminal, outcome }), null, outcome);
  }
  for (const patch of [{ outcome: "truncated" }, { sequence: -1 }, { sequence: 0.5 },
    { sequence: Number.MAX_SAFE_INTEGER + 1 }, { at: Infinity }, { incarnation: "" },
    { action: null }, { action: "a".repeat(2001) }, { page: "https://user:pass@private.example" },
    { filename: "private.mkv" }]) {
    assert.ok(validate({ ...terminal, ...patch })?.reason, JSON.stringify(patch));
  }
});

function requestHooks(emit, options = {}) {
  const hooks = {};
  const trace = new SourceWaitTrace({ emit, now: () => 13, ...options });
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  return { trace, hooks };
}

async function startRequest(hooks, scope, operation) {
  const req = { method: "GET", id: "r1", url: "/api/sources/source/files?credential=private-secret",
    headers: { "x-ttv-wait-trace": scope.page, "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": operation,
      "x-ttv-actual-context": JSON.stringify(scope) }, raw: { socket: { remoteAddress: "127.0.0.1" } } };
  const raw = new EventEmitter();
  await hooks.onRequest(req, { raw, statusCode: 200 });
  return { req, raw };
}

test("proxy hooks bind reused request names to the originating seek without logging private addresses", async () => {
  const rows = [];
  const { trace, hooks } = requestHooks(row => rows.push(row));
  for (const [page, seekId] of [["page-a", SEEK_A], ["page-b", null], ["page-a", SEEK_B]]) {
    const scope = context(page, seekId);
    const { req, raw } = await startRequest(hooks, scope, "b1");
    trace.associate(req, "source");
    raw.emit("finish");
  }
  assert.doesNotMatch(JSON.stringify(rows), /credential|private-secret/);
  const edges = rows.filter(row => row.version === 2 && row.event === "identity" && row.request === "r1");
  for (const [page, seekId] of [["page-a", SEEK_A], ["page-a", SEEK_B], ["page-b", null]]) {
    assert.ok(edges.some(row => row.page === page && row.action === "frame-1" && row.seekId === seekId &&
      row.consumer === page && row.revision === 1), "explicit request relation for " + page + "/" + seekId);
  }
  const lines = [];
  const actual = rows.filter(row => row.version === 2);
  for (const row of actual) assert.equal(validate(row), null);
  // The client sink is a browser boundary. Proxy evidence is validated above,
  // but is written by the proxy logger, not impersonated as browser rows.
  const browserRows = actualTraceStream().filter(row => row.producer === "browser");
  const messages = browserRows.map(row => "[wait-trace] " + JSON.stringify(row));
  await handleApiClientLogsPost({ body: { lines: messages.map(msg => ({ msg })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, saved) { lines.push(...saved); } } });
  assert.deepEqual(lines.map(line => JSON.parse(line.split("[wait-trace] ")[1])), browserRows);
});

test("a registration without an actual context has the record that its handler was reached", async () => {
  const rows = [];
  const { hooks } = requestHooks(row => rows.push(row));
  const req = { method: "POST", id: "r1", url: "/api/sources", body: { sourceType: "magnet", source: "opaque-fixture" },
    headers: { "x-ttv-wait-trace": "page-a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1" } };
  await hooks.onRequest(req, { raw: new EventEmitter(), statusCode: 200 });
  await hooks.preHandler(req);
  assert.deepEqual(rows.filter(row => row.event === "http-handler").map(row => [row.wait, row.operation]), [["page-a", "b1"]]);
});

test("worker source acquisition joins late demand once, detaches one action and reports a retained hit", { timeout: 5000 }, async () => {
  const records = [];
  const result = { infoHash: "fixture", files: [] };
  const pending = Promise.withResolvers();
  let calls = 0;
  assert.equal(typeof channel.createSourceAddJobs, "function", "the worker source-add owner exposes its fake acquisition boundary");
  const owner = channel.createSourceAddJobs({ incarnation: "worker", now: () => 7, emit: row => records.push(row),
    acquire: () => { calls++; return pending.promise; } });
  const first = owner.add("source", context("page-a"));
  const second = owner.add("source", context("page-b"));
  owner.detach("source", context("page-a"));
  pending.resolve(result);
  assert.deepEqual(await Promise.all([first, second]), [result, result]);
  assert.equal(await owner.add("source", context("page-b", SEEK_B)), result);
  assert.equal(calls, 1);
  const starts = records.filter(row => row.event === "job" && row.process === "W1" && row.phase === "start");
  assert.equal(starts.length, 1);
  const job = starts[0].job;
  assert.ok(job && job !== "W1" && job !== starts[0].resource);
  const deps = records.filter(row => row.event === "dependency" && row.job === job);
  assert.deepEqual(deps.filter(row => row.phase === "attach").slice(0, 2).map(row => row.page).sort(), ["page-a", "page-b"]);
  assert.deepEqual(deps.filter(row => row.phase === "detach").map(row => row.page), ["page-a"]);
  assert.ok(records.some(row => row.job === job && row.phase === "end" && row.outcome === "success"));
  assert.ok(records.some(row => row.cache === "hit"));
  owner.close();
});

test("a worker exit records a discontinuity and an interrupted job even when its pending read answers later", { timeout: 5000 }, async () => {
  const records = [];
  const read = Promise.withResolvers();
  assert.equal(typeof channel.createSourceAddJobs, "function", "worker interruption must be observable at its fake acquisition boundary");
  const owner = channel.createSourceAddJobs({ incarnation: "old-worker", now: () => 0, emit: row => records.push(row),
    acquire: () => read.promise });
  const old = owner.add("source", context("page-a")).catch(() => undefined);
  owner.close();
  read.resolve({ files: [] });
  await old;
  assert.ok(records.some(row => row.event === "loss" && row.reason === "worker-restart"));
  const job = records.find(row => row.event === "job" && row.phase === "start");
  assert.ok(job);
  assert.ok(!records.some(row => row.job === job.job && row.phase === "end" && row.outcome === "success"));
});

test("the same encode run serves simultaneous source demands and retains its other viewer when one leaves", async () => {
  const records = [];
  const outputId = "output-1";
  const owners = new Map(["page-a", "page-b"].map(id => [id, { id }]));
  const { trace, hooks } = requestHooks(row => records.push(row), {
    ownsContext: (_request, actual) => ({ viewer: owners.get(actual.consumer), sourceKey: "source", fileIndex: 0, outputId })
  });
  const a = context("page-a");
  const b = context("page-b");
  for (const scope of [a, b]) {
    const { req } = await startRequest(hooks, scope, "b1");
    trace.associate(req, "source");
  }
  const run = { process: "F2.v", phase: "begin", runToken: "run-7", outputId, fileIndex: 0, segment: 0 };
  trace.source("source", "process", run);
  trace.source("source", "process", run);
  assert.equal(typeof trace.detach, "function", "a leaving viewer can retire its own trace demand");
  trace.detach("source", a);
  trace.source("source", "process", { ...run, phase: "end", outcome: "piece-closed" });
  const starts = records.filter(row => row.event === "job" && row.process === run.process && row.phase === "start");
  assert.equal(starts.length, 1);
  const { job, incarnation } = starts[0];
  const edges = records.filter(row => row.event === "dependency" && row.jobOwner === incarnation && row.job === job);
  assert.deepEqual(edges.filter(row => row.phase === "attach").map(row => row.page).sort(), [a.page, b.page]);
  assert.deepEqual(edges.filter(row => row.phase === "detach").map(row => row.page), [a.page]);
  assert.ok(edges.some(row => row.phase === "satisfy" && row.page === b.page));
  assert.ok(!edges.some(row => row.phase === "satisfy" && row.page === a.page));
});

test("the contract distinguishes job quantities and their provenance from external waits", () => {
  const job = actualTraceStream().find(row => row.event === "job" && row.phase === "start");
  for (const phase of ["demand", "queue", "eligible", "start", "suspend", "resume", "end"]) {
    assert.equal(validate({ ...job, phase, ...(phase === "end" ? { outcome: "failed" } : {}) }), null);
  }
  const measured = { event: "quantity", version: 2, producer: "worker", incarnation: "w", at: 9, sequence: 2,
    job: "op-1", unit: "bytes", total: 10, done: 6, remaining: 4, activeMs: 5, sampleStart: 3, sampleEnd: 8 };
  for (const provenance of ["measured", "derived", "projected"]) assert.equal(validate({ ...measured, provenance }), null);
  for (const patch of [{ unit: "" }, { remaining: -1 }, { sampleStart: 9 }, { activeMs: -1 }, { provenance: "estimated" }]) {
    assert.ok(validate({ ...measured, provenance: "measured", ...patch })?.reason);
  }
  const { total, done, remaining, activeMs, sampleStart, sampleEnd, ...unknown } = measured;
  assert.equal(validate({ ...unknown, provenance: "unavailable", reason: "not-observed" }), null);
  assert.ok(validate({ ...unknown, provenance: "unavailable" })?.reason);
  assert.equal(validate({ ...unknown, provenance: "inapplicable" }), null);
});
