import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { openingForRequest, SourceWaitTrace } from "../../utils/wait-trace.js";
import { answersProblems } from "./helpers/problem-answers.js";

const CHECK = { timeout: 5000 };
const token = Buffer.alloc(32, 99).toString("base64url"); // deterministic fake-only credential
const request = { capture: "6d55e226-f34b-4dd7-b2a7-f6287ffeebff", checkpoint: "50325dd2-fc14-4a63-84e8-66f391b42774", page: "page-a", phase: "start" };
const receipt = { ...request, worker: { owner: "worker-checkpoint-a", sequence: 17, epoch: "1798811243.5" }, proxy: { owner: "proxy-checkpoint-a", sequence: 31, epoch: "1798811230.25" } };

async function routeScene(t) {
  const logs = [], rows = [], calls = [];
  const app = Fastify({ logger: { level: "trace", stream: { write: text => logs.push(text) } } });
  t.after(() => app.close());
  await answersProblems(app);
  const trace = new SourceWaitTrace({ incarnation: "proxy-checkpoint-a", emit: row => rows.push(row) });
  trace.install(app);
  let response = () => receipt;
  const traceCaptureControl = { async checkpoint(body, options) { calls.push({ body, options }); return response(); }, close() {} };
  const { installTraceCheckpointRoute } = await import("../../routes/api/trace-checkpoint/post.js");
  await installTraceCheckpointRoute(app, { traceCaptureControl });
  app.get("/ordinary", () => ({ normal: true }));
  await app.ready();
  return { app, logs, rows, calls, trace, respond: fn => { response = fn; } };
}
function denial(result) {
  assert.ok(result.statusCode >= 400 && result.statusCode < 500, "bounded refusal, no success or raw crash");
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(result.body.includes(token), false, "credential must not be echoed");
}

test("fixed proxy route passes only exact body to control, never logs token, and excludes its own trace admission", CHECK, async t => {
  const s = await routeScene(t);
  const body = { token, request };
  const post = (url = "/api/trace-checkpoint", payload = body, headers = {}) => s.app.inject({ method: "POST", url, payload, headers });
  const good = await post();
  assert.equal(good.statusCode, 200);
  assert.equal(good.headers["cache-control"], "no-store");
  assert.deepEqual(good.json(), receipt);
  assert.deepEqual(s.calls[0].body, body);
  assert.ok(s.calls[0].options.signal instanceof AbortSignal);
  for (const [url, payload, headers] of [
    ["/api/trace-checkpoint?other=1", body, {}],
    ["/api/trace-checkpoint", { ...body, extra: true }, {}],
    ["/api/trace-checkpoint", body, { "x-ttv-actual-context": token }],
    ["/api/trace-checkpoint", body, { "x-ttv-opening-generation": "0" }],
    ["/api/trace-checkpoint", body, { "x-ttv-wait-trace": "page-a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1", "x-ttv-actual-context": token }],
    ["/api/trace-checkpoint", `{"token":"${token}","token":"${token}","request":${JSON.stringify(request)}}`, { "content-type": "application/json" }],
    ["/api/trace-checkpoint", `{"token":"${token}",`, { "content-type": "application/json" }],
    ["/api/trace-checkpoint", JSON.stringify(body) + " ".repeat(2048), { "content-type": "application/json" }],
    ["/api/trace-checkpoint", JSON.stringify(body), { "content-type": "text/plain" }]
  ]) denial(await post(url, payload, headers));
  assert.equal(s.calls.length, 1, "parser, query and trace-header refusals occur before control");
  assert.deepEqual(s.rows, [], "diagnostic route cannot seed trace identity/loss or ordinary HTTP work");
  assert.equal(s.trace.sources.size, 0);
  s.respond(() => undefined);
  denial(await post());
  s.respond(() => { throw new Error(`fake internal failure: ${token}`); });
  const failed = await post();
  assert.ok(failed.statusCode >= 400);
  assert.equal(failed.headers["cache-control"], "no-store");
  assert.equal(failed.body.includes(token), false);
  assert.equal(s.logs.join("").includes(token), false);
  assert.equal((await s.app.inject({ method: "GET", url: "/api/trace-checkpoint" })).statusCode, 404);
  assert.equal((await post("/api/trace-checkpoint/extra")).statusCode, 404);
  assert.deepEqual((await s.app.inject({ url: "/ordinary" })).json(), { normal: true });
  const ordinary = await s.app.inject({ url: "/ordinary", headers: { "x-ttv-wait-trace": "page-a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1" } });
  assert.equal(ordinary.statusCode, 200);
  assert.ok(s.rows.some(row => row.event === "http-start"), "ordinary tracing still works");
});

const source = "source-a";
const action = { page: "page-a", action: "frame-a", revision: 1, consumer: "viewer-a", seekId: "seek-a", request: 0 };
const scope = { action: action.action, revision: action.revision, consumer: action.consumer, generation: 0, seekId: action.seekId, request: action.request };

function observed(t) {
  const rows = [];
  let now = 100;
  const viewer = { source: { sourceKey: source, selectedFileIndex: 0 }, seek: { id: action.seekId }, isPresent: () => true };
  const trace = new SourceWaitTrace({ incarnation: "proxy-checkpoint-a", now: () => now, emit: row => rows.push(row) });
  t.after(() => trace.close());
  const admit = ({ actual = action, generation = 0, sourceKey = source, selected = 0, view = viewer } = {}) => {
    const { seekId: _seek, ...opening } = actual;
    const context = { actual: Object.freeze({ ...actual }), opening: Object.freeze({ ...opening, generation }),
      scope: { sourceKey, fileIndex: selected, viewer: view }, openingGeneration: generation };
    trace.remember(sourceKey, context);
    const req = { method: "GET", url: `/api/sources/${sourceKey}/stats` };
    trace.acceptOpening(req, context, sourceKey);
    const witness = openingForRequest(req);
    if (selected !== null) assert.ok(witness?.isDemandCurrent(), "test fixture has an independently admitted demand");
    context.closed = true; // normal answered request, adopted demand remains
    return context;
  };
  const lookup = (candidate = scope, page = action.page) => trace.checkpointDemandOf(page, candidate);
  return { trace, rows, viewer, admit, lookup, expireClock: () => { now += 30 * 60_000 + 1; } };
}

test("checkpoint demand lookup retains only exact independently admitted current request without refreshing TTL or changing physical state", t => {
  const s = observed(t);
  assert.equal(typeof s.trace.checkpointDemandOf, "function");
  assert.equal(s.lookup(), undefined, "no invented demand");
  s.admit();
  const entry = s.trace.sources.get(source);
  const before = { seen: entry.seen, demands: [...entry.demands.entries()], rows: s.rows.length };
  const current = s.lookup();
  assert.equal(typeof current, "function");
  assert.equal(current(), true, "normally answered real admitted request remains usable");
  for (const patch of [{ action: "other" }, { revision: 2 }, { consumer: "other" }, { generation: "0" }, { request: "0" }, { seekId: "other" }]) assert.equal(s.lookup({ ...scope, ...patch }), undefined);
  assert.equal(s.lookup(scope, "other-page"), undefined);
  assert.equal(entry.seen, before.seen);
  assert.deepEqual([...entry.demands.entries()], before.demands);
  assert.equal(s.rows.length, before.rows);
  s.expireClock();
  assert.equal(s.lookup(), undefined);
  assert.equal(current(), false);
  assert.equal(s.trace.sources.get(source), entry, "read-only expiry check cannot retire physical source");
  assert.equal(entry.seen, before.seen);
  assert.equal(s.rows.length, before.rows);
});

test("sample authority refuses stale viewer selection, replaced demands, ambiguous source and unbound file", t => {
  for (const reason of ["seek", "file", "retire", "generation", "revision", "ambiguous", "unbound"]) {
    const s = observed(t);
    if (reason === "unbound") {
      s.admit({ selected: null });
      assert.equal(s.lookup(), undefined, reason);
      continue;
    }
    const old = s.admit();
    const current = s.lookup();
    assert.equal(current(), true, reason);
    if (reason === "seek") s.viewer.seek = { id: "seek-b" };
    if (reason === "file") s.viewer.source.selectedFileIndex = 1;
    if (reason === "retire") s.trace.detach(source, old);
    if (reason === "generation") s.admit({ generation: 1 });
    if (reason === "revision") s.admit({ actual: { ...action, revision: 2 } });
    if (reason === "ambiguous") s.admit({ sourceKey: "source-b", view: { ...s.viewer, source: { sourceKey: "source-b", selectedFileIndex: 0 } } });
    assert.equal(s.lookup(), undefined, reason);
    assert.equal(current(), false, `${reason}: previously captured witness is no longer authoritative`);
    if (reason === "retire") {
      s.admit();
      assert.equal(s.lookup()(), true);
      assert.equal(current(), false, "same textual demand after A→B→A does not restore old authority");
    }
  }
});

test("native lifecycle snapshot advances through real worker incarnations including same-owner recurrence", t => {
  const s = observed(t);
  const initial = s.trace.checkpointLifecycle();
  assert.equal(initial.state, "unobserved");
  assert.equal(initial.workerOwner, null);
  const begin = owner => ({ version: 2, producer: "worker", incarnation: owner, sequence: 1, at: 10, event: "stream", phase: "begin" });
  s.trace.worker(begin("owner-a"));
  const a = s.trace.checkpointLifecycle();
  assert.equal(a.state, "active");
  assert.equal(a.workerOwner, "owner-a");
  assert.equal(a.proxyOwner, "proxy-checkpoint-a");
  assert.equal(a.generation, initial.generation + 1);
  s.trace.workerEnded();
  const ended = s.trace.checkpointLifecycle();
  assert.equal(ended.state, "invalid");
  assert.ok(ended.generation > a.generation);
  s.trace.worker(begin("owner-b"));
  s.trace.worker(begin("owner-a"));
  const renewed = s.trace.checkpointLifecycle();
  assert.equal(renewed.workerOwner, a.workerOwner);
  assert.ok(renewed.generation > a.generation);
  s.trace.close();
  const closed = s.trace.checkpointLifecycle();
  assert.equal(closed.state, "closed");
  assert.ok(closed.generation > renewed.generation);
});


test("ordinary admission and native worker observation remain valid independently of control", t => {
  const s = observed(t);
  s.admit();
  assert.equal(s.trace.sources.get(source).demands.size, 1);
  s.trace.worker({ version: 2, producer: "worker", incarnation: "owner-a", sequence: 1, at: 10, event: "stream", phase: "begin" });
  assert.equal(s.rows.at(-1).incarnation, "owner-a");
  assert.equal(s.trace.workerIncarnation, "owner-a");
});
