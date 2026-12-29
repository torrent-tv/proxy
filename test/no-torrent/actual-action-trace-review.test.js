import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import * as contract from "../../contract/envelope.js";
import { handleApiClientLogsPost } from "../../routes/api/client-logs/post.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { handleTranscodeVariantFileGet } from "../../routes/transcode/variant-file/get.js";
import { handleApiTranscodeSessionSeekPost } from "../../routes/api/transcode-sessions/seek/post.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { acceptsGeneration } from "../../services/viewer/choices.js";
import * as channel from "../../services/torrent/worker/channel.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";

function reading(records) {
  assert.equal(typeof contract.reconstructActualTrace, "function", "AC-3 requires actual lifecycle reconstruction");
  return contract.reconstructActualTrace(records);
}

function row(sequence, values) {
  return { version: 2, producer: "worker", incarnation: "worker-a", sequence, at: sequence, ...values };
}

function stream(events, producer = "worker", incarnation = "worker-a") {
  const records = [{ event: "stream", phase: "begin" }, ...events, { event: "stream", phase: "end", highWater: events.length + 2 }];
  return records.map((value, index) => row(index + 1, { ...value, producer, incarnation }));
}

function assertIncomplete(records) {
  const value = reading(records);
  assert.equal(value.complete, false, "closed stream boundaries are not a substitute for a complete action or job");
  assert.ok(value.reasons.length > 0, "name the missing or contradictory evidence");
}

const job = { event: "job", job: "job-1", process: "W1", resource: "source-1" };
const dependent = { event: "dependency", jobOwner: "worker-a", job: "job-1", page: "page-a", action: "frame-a", phase: "attach" };
const action = { event: "action", page: "page-a", action: "frame-a", originAt: 1, revision: 1 };
const completedAction = stream([{ ...action, phase: "begin" }, { ...action, phase: "end", outcome: "success" }], "browser", "page-a");

test("replay requires a terminal job and a real dependent action even inside closed producer streams", () => {
  assertIncomplete([...completedAction, ...stream([{ ...job, phase: "start" }, dependent])]);
  assertIncomplete(stream([{ ...job, phase: "start" }, dependent, { ...job, phase: "end", outcome: "success" }]));
  assert.equal(reading([...completedAction, ...stream([{ ...job, phase: "start" }, dependent,
    { ...job, phase: "end", outcome: "success" }, { ...dependent, phase: "satisfy" }])]).complete, true);
});

test("lifecycle reconstruction rejects regressing revisions and contradictory terminal outcomes", () => {
  assertIncomplete(stream([{ ...action, phase: "begin" }, { ...action, revision: 2, phase: "revise" },
    { ...action, phase: "end", outcome: "success" }], "browser", "page-a"));
  assertIncomplete(stream([{ ...action, phase: "begin" }, { ...action, phase: "end", outcome: "failed" },
    { ...action, phase: "end", outcome: "success" }], "browser", "page-a"));
  assertIncomplete(stream([{ ...job, phase: "start" }, { ...job, phase: "end", outcome: "failed" },
    { ...job, phase: "end", outcome: "success" }]));
});

test("measured clock evidence needs same-clock brackets and correct derived age bounds", () => {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-3 requires actual clock record validation");
  const clock = row(3, { producer: "browser", incarnation: "page-a", event: "clock",
    page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115,
    sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 });
  assert.equal(contract.validateActualTrace(clock), null, "independent clock origins are valid");
  assert.equal(contract.validateActualTrace({ ...clock, receivedAt: 900100, captureStart: 900105,
    captureEnd: 900110, preparedAt: 900115, sentAt: 3, receiptAt: 33 }), null, "offsets do not decide age");
  for (const patch of [
    { receivedAt: 110 }, { captureStart: 111 }, { preparedAt: 109 }, { receiptAt: 2999 },
    { captureEnd: undefined }, { ageMinMs: 6 }, { ageMaxMs: 24 }
  ]) assert.ok(contract.validateActualTrace({ ...clock, ...patch })?.reason, JSON.stringify(patch));
});

test("the actual log sink refuses raw private addresses and filename-like identity values", async () => {
  const base = row(2, { producer: "browser", incarnation: "page-a", event: "identity", page: "page-a", action: "frame-a", request: "request-1" });
  const records = [{ ...base, page: "192.168.1.10" }, { ...base, source: "private-video.mp4" }, base];
  const logs = [];
  await handleApiClientLogsPost({ body: { lines: records.map(record => ({ msg: "[wait-trace] " + JSON.stringify(record) })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, lines) { logs.push(...lines); } } });
  assert.equal(logs.length, 3);
  assert.doesNotMatch(logs.join("\n"), /192\.168\.1\.10|private-video\.mp4/);
  assert.match(logs[0], /loss/);
  assert.match(logs[1], /loss/);
  assert.deepEqual(JSON.parse(logs[2].split("[wait-trace] ")[1]), base);
});

function context(page, consumer, generation, request = "request-1") {
  return { page, action: "frame-a", revision: 1, consumer, generation, request };
}

function recorder({ viewers, outputs }) {
  const viewerRequests = new ViewerRequests({ viewers, outputs, viewerPlaybackState: new ViewerPlaybackState(),
    acceptsGeneration: (consumer, generation) => acceptsGeneration(viewers, consumer, generation),
    invalidateWaits() {}, planEncodersSoon() {} });
  const records = [];
  const hooks = {};
  const trace = new SourceWaitTrace({ now: () => 40, emit: value => records.push(value),
    ownsContext: (req, scope, sourceKey, registrationViewer) =>
      viewerRequests.traceOwnershipOf(scope, req, sourceKey, registrationViewer) });
  trace.outputOf = id => outputs.get(id);
  trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  return { viewerRequests, trace, records, hooks };
}

function putViewer(viewers, output, consumer) {
  viewers.selectsFile(consumer, output.file.sourceKey, output.file.fileIndex);
  viewers.of(output, consumer);
}

function request(url, body, scope, { params = {}, query = {} } = {}) {
  return { method: "POST", url, id: scope?.request ?? "off", body, params, query,
    headers: scope ? { "x-ttv-wait-trace": scope.page, "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1",
      "x-ttv-actual-context": JSON.stringify(scope) } : {} };
}

function reply() {
  return { statusCode: 200, raw: new EventEmitter(), code(status) { this.statusCode = status; return this; },
    send(value) { this.value = value; return this; } };
}

async function before(hooks, req, res) {
  await hooks.onRequest(req, res);
  await hooks.preHandler(req, res);
}

async function after(hooks, req, res) {
  await hooks.preSerialization(req, res, res.value);
  res.raw.emit("finish");
  await hooks.onSend(req, res, res.value);
}

test("the real seek route adopts a raised generation with the same behavior with and without tracing", async () => {
  const play = async enabled => {
    const viewers = new Viewers();
    const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
    const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
    putViewer(viewers, picture, "viewer-a");
    const { viewerRequests, records, hooks } = recorder({ viewers, outputs });
    assert.equal(viewerRequests.acceptsRequest("viewer-a", 2), true, "the request can cross the seek");
    const crossed = request("/transcode/picture-a/v/720/segment-00005.mp4", undefined,
      enabled ? context("page-a", "viewer-a", 2, "crossed") : null, { params: { sessionId: picture.id, height: "720", fileName: "segment-00005.mp4" },
        query: { consumer: "viewer-a", generation: "2" } });
    crossed.method = "GET";
    const crossedReply = reply();
    let resolutions = 0;
    await before(hooks, crossed, crossedReply);
    await handleTranscodeVariantFileGet(crossed, crossedReply, { viewerRequests, serving: {},
      renditions: { resolveVariantFile: async () => { resolutions++; return { sessionId: null }; } } });
    await after(hooks, crossed, crossedReply);
    const req = request("/api/transcode-sessions/picture-a/seek", { positionSeconds: 120, consumerId: "viewer-a", generation: 2 },
      enabled ? context("page-a", "viewer-a", 2) : null, { params: { sessionId: picture.id } });
    const res = reply();
    await before(hooks, req, res);
    await handleApiTranscodeSessionSeekPost(req, res, { viewerRequests });
    await after(hooks, req, res);
    const viewer = viewers.get("viewer-a");
    return { result: { status: res.statusCode, generation: viewer.assignments.generation, position: viewer.position?.seconds, resolutions, crossedStatus: crossedReply.statusCode }, records };
  };
  const off = await play(false);
  const on = await play(true);
  assert.deepEqual(on.result, off.result);
  assert.deepEqual(on.result, { status: 204, generation: 2, position: 120, resolutions: 1, crossedStatus: 404 });
  assert.equal(off.records.length, 0);
  assert.ok(on.records.some(value => value.event === "identity" && value.generation === 2 && value.request === "request-1"));
  assert.ok(on.records.some(value => value.event === "identity" && value.generation === 2 && value.request === "crossed"));
});

test("deferred source registration after viewer replacement cannot bind its action to the new viewer", { timeout: 5000 }, async () => {
  const open = async replace => {
    const viewers = new Viewers();
    viewers.present("viewer-a");
    const { trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const pending = Promise.withResolvers();
    const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a" },
      context("page-a", "viewer-a", 0));
    const res = reply();
    await before(hooks, req, res);
    const read = handleApiSourcesPost(req, res, { viewers, sourceRegistry: { upsert: () => pending.promise },
      associateWaitTrace: (...args) => trace.associate(...args) });
    if (replace) {
      viewers.hasGone("viewer-a");
      viewers.selectsSource("viewer-a", "replacement");
    }
    pending.resolve("initial-source");
    await read;
    await after(hooks, req, res);
    assert.equal(res.value?.sourceKey, "initial-source", "actual response remains unchanged");
    return { selected: viewers.get("viewer-a").source.sourceKey, records };
  };
  const current = await open(false);
  const replaced = await open(true);
  assert.equal(current.selected, "initial-source");
  assert.equal(replaced.selected, "replacement");
  const bindings = values => values.filter(value => value.event === "identity" && value.page === "page-a" && value.source !== undefined);
  assert.ok(bindings(current.records).length > 0, "a legitimate source response explicitly binds its earlier action");
  assert.deepEqual(bindings(replaced.records), [], "a late response cannot attach old work to the replacement");
  assert.ok(replaced.records.some(value => value.event === "loss" || value.event === "discontinuity"), "invalidated evidence is explicit");
});

test("same-source output runs attach only their actual viewer and a failed run does not satisfy a demand", async () => {
  const viewers = new Viewers();
  const pictures = [0, 1].map(fileIndex => ({ id: "picture-" + fileIndex, outputKey: "output-" + fileIndex, file: { sourceKey: "source", fileIndex } }));
  const outputs = { get: id => pictures.find(output => output.id === id) };
  const { trace, records, hooks } = recorder({ viewers, outputs });
  for (const [index, output] of pictures.entries()) {
    const consumer = "viewer-" + index;
    putViewer(viewers, output, consumer);
    const req = request("/api/sources/stats?sourceKey=source", undefined,
      context("page-" + index, consumer, 0, "request-" + index),
      { query: { sourceKey: "source", fileIndex: index, consumer, generation: 0 } });
    const res = reply();
    await before(hooks, req, res);
    trace.associate(req, "source");
    await after(hooks, req, res);
  }
  for (const [index, output] of pictures.entries()) {
    const fields = { runToken: index + 1, outputId: output.id, output: output.outputKey, fileIndex: index };
    trace.source("source", "process", { ...fields, process: "F1.v", phase: "begin" });
    trace.source("source", "process", { ...fields, process: "F1.v", phase: "end", outcome: "ready" });
    trace.source("source", "process", { ...fields, process: "F2.v", phase: "begin" });
    trace.source("source", "process", { ...fields, process: "F2.v", phase: "end", outcome: index ? "piece-closed" : "failed" });
  }
  const starts = records.filter(value => value.event === "job" && value.phase === "start");
  assert.equal(starts.length, 4);
  for (const [index, started] of starts.entries()) {
    const attached = records.filter(value => value.event === "dependency" && value.phase === "attach" && value.job === started.job);
    assert.deepEqual(attached.map(value => value.page), ["page-" + Math.floor(index / 2)]);
  }
  const failed = records.find(value => value.event === "job" && value.phase === "end" && value.outcome === "failed");
  assert.ok(failed, "failed work is not success");
  assert.equal(records.some(value => value.event === "dependency" && value.job === failed.job && value.phase === "satisfy"), false);
});

test("a traced demand joining an already-running untraced worker acquisition does not fabricate its origin", { timeout: 5000 }, async () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires a shared worker acquisition owner");
  let now = 10;
  const records = [];
  let acquisitions = 0;
  const pending = Promise.withResolvers();
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => now, emit: value => records.push(value),
    acquire: () => { acquisitions++; return pending.promise; } });
  const untraced = owner.add("source", null);
  now = 100;
  const traced = owner.add("source", context("page-a", "viewer-a", 0));
  now = 150;
  pending.resolve({ files: [] });
  const values = await Promise.all([untraced, traced]);
  assert.equal(values[0], values[1]);
  assert.equal(acquisitions, 1);
  const start = records.find(value => value.event === "job" && value.phase === "start");
  assert.ok(start?.at === 10 || records.some(value => value.event === "loss" && value.reason === "late-attach"),
    "earlier service is captured or explicitly unavailable, never represented as a new start");
  owner.close();
});

test("an actual seek cannot attribute evidence to another present consumer", async () => {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
  for (const name of ["viewer-a", "viewer-b"]) putViewer(viewers, picture, name);
  const { viewerRequests, records, hooks } = recorder({ viewers, outputs });
  for (const [consumer, page, generation] of [["viewer-b", "forged", 1], ["viewer-a", "authentic", 2]]) {
    const req = request("/api/transcode-sessions/picture-a/seek", { positionSeconds: 120, consumerId: "viewer-a", generation },
      context(page, consumer, generation), { params: { sessionId: picture.id } });
    const res = reply();
    await before(hooks, req, res);
    await handleApiTranscodeSessionSeekPost(req, res, { viewerRequests });
    await after(hooks, req, res);
    assert.equal(res.statusCode, 204, "the observation cannot reject the real request");
  }
  assert.equal(viewers.get("viewer-a").assignments.generation, 2);
  assert.equal(viewers.get("viewer-b").assignments.generation, 0);
  const evidence = records.filter(value => value.event === "identity" && value.request === "request-1");
  assert.deepEqual(evidence.map(value => value.page), ["authentic"]);
});


test("the real worker pool sends late context to pending work and observes a retained handle without reacquisition", { timeout: 5000 }, async () => {
  const hash = "0123456789012345678901234567890123456789";
  const magnet = `magnet:?xt=urn:btih:${hash}`;
  const sourceKey = `torrent:${hash}`;
  const pending = Promise.withResolvers();
  const firstCalled = Promise.withResolvers();
  const calls = [];
  const demands = [];
  const cached = [];
  let active = [];
  const fakeClient = { getTorrent: details => { calls.push(details); firstCalled.resolve(); return pending.promise; },
    traceDemand: async (key, contexts, detach) => { demands.push({ key, contexts, detach }); } };
  const pool = new WorkerTorrentPool({ actualContexts: () => active,
    onActualCache: (key, contexts) => cached.push({ key, contexts }) }, fakeClient);
  const first = pool.getTorrent("magnet", magnet);
  await firstCalled.promise;
  active = [context("page-a", "viewer-a", 1)];
  const second = pool.getTorrent("magnet", magnet);
  // The source key is derived by a local parse and promise continuation, not
  // a network or timer. Drain that turn before resolving the fake acquisition.
  await new Promise(resolve => setImmediate(resolve));
  const retained = { infoHash: hash, files: [] };
  pending.resolve(retained);
  assert.equal(await first, retained);
  assert.equal(await second, retained);
  active = [context("page-b", "viewer-b", 2)];
  assert.equal(await pool.getTorrent("magnet", magnet), retained);
  assert.equal(calls.length, 1, "late and cached viewers do not create another acquisition");
  assert.deepEqual(demands.map(value => [value.key, value.contexts]), [[sourceKey, [context("page-a", "viewer-a", 1)]]]);
  assert.deepEqual(cached, [{ key: sourceKey, contexts: [context("page-b", "viewer-b", 2)] }]);
});

test("the worker acquisition owner records a retained whole source without inventing a job", () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires a source-add owner");
  let acquisitions = 0;
  const records = [];
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 60,
    emit: value => records.push(value), acquire: () => { acquisitions++; } });
  assert.equal(typeof owner.cache, "function", "the actual retained-source branch reaches the cache owner");
  owner.cache("source", [context("page-a", "viewer-a", 1)]);
  assert.equal(acquisitions, 0);
  assert.equal(records.some(value => value.event === "job" && value.phase === "start"), false);
  assert.ok(records.some(value => value.event === "cache" && value.cache === "hit" && value.page === "page-a"));
  owner.close();
});

test("input terminal evidence has a real outcome and never predates its origin", () => {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-1 requires the common record reader");
  const input = row(2, { producer: "browser", incarnation: "page-a", event: "input", page: "page-a",
    input: "input-1", originAt: 1, endedAt: 2, kind: "open", phase: "end", outcome: "success" });
  assert.equal(contract.validateActualTrace(input), null);
  for (const patch of [{ outcome: "truncated" }, { endedAt: 0 }]) assert.ok(contract.validateActualTrace({ ...input, ...patch })?.reason);
});

test("invalid but arithmetically consistent age and unknown clock epochs cannot become measured evidence", () => {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-3 requires the common clock reader");
  const clock = row(3, { producer: "browser", incarnation: "page-a", event: "clock",
    page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115,
    sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 });
  assert.equal(contract.validateActualTrace(clock), null);
  for (const patch of [
    { captureStart: 111, ageMaxMs: 19 },
    { receivedAt: 106, ageMaxMs: 31 },
    { receiptAt: 3008, ageMaxMs: 3 },
    { receivedAt: -100, captureStart: -95, captureEnd: -90, preparedAt: -85 },
    { epoch: "unknown" }
  ]) assert.ok(contract.validateActualTrace({ ...clock, ...patch })?.reason, JSON.stringify(patch));
});

test("complete lifecycle evidence requires valid job and action transitions", () => {
  const started = { ...job, phase: "start" };
  const ended = { ...job, phase: "end", outcome: "success" };
  for (const events of [
    [started, started, ended],
    [{ ...job, phase: "suspend" }, started, ended],
    [started, { ...job, phase: "suspend" }, { ...job, phase: "suspend" }, ended],
    [started, { ...job, phase: "resume" }, ended],
    [ended, started]
  ]) assertIncomplete(stream(events));
  assertIncomplete(stream([{ ...action, phase: "begin" }, { ...action, phase: "revise" },
    { ...action, phase: "end", outcome: "success" }], "browser", "page-a"));
  assert.equal(reading(stream([started, { ...job, phase: "suspend" }, { ...job, phase: "resume" }, ended])).complete, true);
});

test("dependent work has one ordering owner and no dangling or invalid relations", () => {
  const started = { ...job, phase: "start" };
  const ended = { ...job, phase: "end", outcome: "success" };
  const bad = [
    [started, dependent, dependent, ended],
    [started, ended, dependent],
    [started, { ...dependent, phase: "detach" }, ended],
    [started, dependent, { ...dependent, phase: "satisfy" }, ended],
    [started, dependent, { ...ended, outcome: "failed" }, { ...dependent, phase: "satisfy" }]
  ];
  for (const events of bad) assertIncomplete([...completedAction, ...stream(events)]);
  assertIncomplete([...completedAction, ...stream([started, ended]), ...stream([dependent], "proxy", "proxy-a")]);
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1 };
  assertIncomplete([...completedAction, ...stream([{ ...identity, action: "missing-action" }], "proxy", "proxy-a")]);
  assertIncomplete([...completedAction, ...stream([{ ...identity, input: "missing-input" }], "proxy", "proxy-a")]);
  assert.equal(reading([...completedAction, ...stream([started, dependent, ended,
    { ...dependent, phase: "satisfy" }])]).complete, true);
});

test("clock replay joins explicit request identities and rejects stale observations in the same epoch", () => {
  const start = { ...action, phase: "begin" };
  const end = { ...action, phase: "end", outcome: "success" };
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1 };
  const clock = { event: "clock", page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 };
  const make = events => stream(events, "browser", "page-a");
  assert.equal(reading(make([start, identity, clock, end])).complete, true);
  assertIncomplete(make([start, clock, end]));
  assertIncomplete(make([start, identity, clock, { ...clock, receivedAt: 90, captureStart: 95, captureEnd: 100, preparedAt: 105 }, end]));
  assertIncomplete(make([start, identity, clock, { ...clock, sentAt: 2990, receiptAt: 3020 }, end]));
});

test("browser trace sink refuses forged emitter/page and malformed trace markers", async () => {
  const canonical = row(2, { producer: "browser", incarnation: "page-a", event: "identity",
    page: "page-a", action: "frame-a", request: "request-1" });
  const lines = [];
  const serialized = JSON.stringify(canonical);
  const messages = ["[wait-trace] " + JSON.stringify({ ...canonical, producer: "proxy" }),
    "[wait-trace] " + JSON.stringify({ ...canonical, page: "other-page" }),
    "[wait-trace]\t" + serialized, " [wait-trace] " + serialized, "[wait-trace] " + serialized];
  await handleApiClientLogsPost({ body: { lines: messages.map(msg => ({ msg })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, saved) { lines.push(...saved); } } });
  assert.equal(lines.length, messages.length);
  for (const value of lines.slice(0, 4)) assert.match(value, /loss/);
  assert.deepEqual(JSON.parse(lines[4].split("[wait-trace] ")[1]), canonical);
});

test("real viewer ownership rejects contradictory route identity, expired generation and selected file claims", () => {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const otherPicture = { id: "picture-b", outputKey: "output-b", file: { sourceKey: "source", fileIndex: 1 } };
  putViewer(viewers, picture, "viewer-a");
  const outputs = { get: id => [picture, otherPicture].find(value => value.id === id) };
  const { viewerRequests } = recorder({ viewers, outputs });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "AC-2 requires trusted viewer ownership");
  viewers.get("viewer-a").assignments.statedGeneration(3, 0);
  const scope = context("page-a", "viewer-a", 3);
  const valid = request("/api/sources/stats?sourceKey=source", undefined, scope,
    { query: { consumer: "viewer-a", generation: "3", fileIndex: 0, sourceKey: "source" } });
  assert.ok(viewerRequests.traceOwnershipOf(scope, valid, "source"));
  assert.equal(viewerRequests.traceOwnershipOf(scope, valid, "other-source"), null);
  assert.equal(viewerRequests.traceOwnershipOf(scope, { ...valid, query: { ...valid.query, generation: "4" } }, "source"), null);
  assert.equal(viewerRequests.traceOwnershipOf(scope, { ...valid, query: { ...valid.query, fileIndex: 1 } }, "source"), null);
  assert.equal(viewerRequests.traceOwnershipOf({ ...scope, generation: 0 }, { ...valid, query: { ...valid.query, generation: "0" } }, "source"), null);
  assert.equal(viewerRequests.traceOwnershipOf(scope, { ...valid, params: { sessionId: otherPicture.id }, query: { consumer: "viewer-a", generation: "3" } }, "source"), null);
});

test("equal source identity cannot excuse replacement of the registration viewer", () => {
  const viewers = new Viewers();
  const { viewerRequests } = recorder({ viewers, outputs: { get: () => null } });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "AC-2 requires actual owner capture");
  const scope = context("page-a", "viewer-a", 0);
  const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a" }, scope);
  const original = viewers.selectsSource("viewer-a", "source");
  assert.ok(viewerRequests.traceOwnershipOf(scope, req, "source", original));
  viewers.hasGone("viewer-a");
  const newer = viewers.selectsSource("viewer-a", "source");
  assert.notEqual(original, newer);
  assert.equal(viewerRequests.traceOwnershipOf(scope, req, "source", original), null);
});

test("same-file different-output runs, wrong selected file and repeated completion retain exact demand", async () => {
  const viewers = new Viewers();
  const pictures = [0, 1].map(i => ({ id: "picture-" + i, outputKey: "output-" + i, file: { sourceKey: "source", fileIndex: 0 } }));
  const outputs = { get: id => pictures.find(output => output.id === id) };
  const { trace, hooks, records } = recorder({ viewers, outputs });
  for (const [i, output] of pictures.entries()) {
    const consumer = "viewer-" + i;
    putViewer(viewers, output, consumer);
    const scope = context("page-" + i, consumer, 0, "request-" + i);
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer, generation: 0 } });
    const res = reply();
    await before(hooks, req, res);
    trace.associate(req, "source");
    await after(hooks, req, res);
  }
  const run = { process: "F2.v", runToken: 1, outputId: pictures[0].id, fileIndex: 0 };
  trace.source("source", "process", { ...run, phase: "begin" });
  trace.source("source", "process", { ...run, phase: "end", outcome: "piece-closed" });
  trace.source("source", "process", { ...run, phase: "begin" });
  trace.source("source", "process", { ...run, phase: "end", outcome: "piece-closed" });
  const wrongFile = { ...run, runToken: 2, fileIndex: 1 };
  trace.source("source", "process", { ...wrongFile, phase: "begin" });
  const missingOwner = { process: "F2.v", runToken: 3, phase: "begin" };
  trace.source("source", "process", missingOwner);
  const starts = records.filter(value => value.event === "job" && value.phase === "start");
  assert.equal(starts.length, 2, "completed work does not restart and unscoped observation is not a new job");
  const attached = token => records.filter(value => value.event === "dependency" && value.job === token.job && value.phase === "attach").map(value => value.page);
  assert.deepEqual(attached(starts[0]), ["page-0"]);
  assert.deepEqual(attached(starts[1]), []);
  assert.ok(records.some(value => value.event === "loss" && value.reason === "missing-identity"));
});

test("a crossed retired request cannot replace current action demand", async () => {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const outputs = { get: id => id === picture.id ? picture : null };
  const { trace, hooks } = recorder({ viewers, outputs });
  putViewer(viewers, picture, "viewer-a");
  for (const generation of [2, 1]) {
    const scope = { ...context("page-a", "viewer-a", generation, "request-" + generation), action: "frame-" + generation };
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer: "viewer-a", generation } });
    const res = reply();
    await before(hooks, req, res);
    trace.associate(req, "source");
    await after(hooks, req, res);
  }
  assert.equal(typeof trace.contexts, "function", "AC-2 exposes actual active demands");
  assert.deepEqual(trace.contexts("source").map(value => value.action), ["frame-2"]);
});

test("retained worker metadata and later encode work survive departure of another action", { timeout: 5000 }, async () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires the actual worker owner");
  const events = [];
  const pending = Promise.withResolvers();
  const worker = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => events.push(value),
    acquire: () => pending.promise });
  const acquired = worker.add("source", context("page-a", "viewer-a", 0));
  worker.forget("source");
  pending.resolve({ files: [] });
  await acquired;
  const terminal = events.find(value => value.event === "job" && value.phase === "end");
  assert.equal(terminal?.outcome, "cancelled");

  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const { trace, hooks, records } = recorder({ viewers, outputs: { get: id => id === picture.id ? picture : null } });
  const contexts = ["a", "b"].map(id => context("page-" + id, "viewer-" + id, 0));
  for (const scope of contexts) {
    putViewer(viewers, picture, scope.consumer);
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer: scope.consumer, generation: 0 } });
    const res = reply();
    await before(hooks, req, res);
    trace.associate(req, "source");
    await after(hooks, req, res);
  }
  trace.detach("source", contexts[0]);
  trace.source("source", "process", { process: "F2.v", phase: "begin", runToken: 1, outputId: picture.id, fileIndex: 0 });
  const start = records.find(value => value.event === "job" && value.phase === "start");
  assert.ok(start);
  assert.deepEqual(records.filter(value => value.event === "dependency" && value.job === start.job && value.phase === "attach").map(value => value.page), ["page-b"]);
});

test("initial traced pool acquisition and failed diagnostic callbacks preserve the actual handle", { timeout: 5000 }, async () => {
  const hash = "0123456789012345678901234567890123456789";
  const magnet = `magnet:?xt=urn:btih:${hash}`;
  const traced = context("page-a", "viewer-a", 0);
  const retained = { infoHash: hash, files: [] };
  const pending = Promise.withResolvers();
  const firstCalled = Promise.withResolvers();
  const calls = [];
  const pool = new WorkerTorrentPool({ actualContexts: () => [traced], onActualCache: () => { throw Error("diagnostic only"); } },
    { getTorrent: info => { calls.push(info); firstCalled.resolve(); return pending.promise; },
      traceDemand: () => { throw Error("diagnostic only"); } });
  const first = pool.getTorrent("magnet", magnet);
  await firstCalled.promise;
  const late = pool.getTorrent("magnet", magnet);
  await new Promise(resolve => setImmediate(resolve));
  pending.resolve(retained);
  assert.equal(await first, retained);
  assert.equal(await late, retained);
  assert.equal(await pool.getTorrent("magnet", magnet), retained);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].actualContexts, [traced]);
  const brokenContext = new WorkerTorrentPool({ actualContexts: () => { throw Error("diagnostic only"); } },
    { getTorrent: async () => retained });
  assert.equal(await brokenContext.getTorrent("magnet", magnet), retained);
});

test("a closed stream cannot hide unmatched demands, duplicate endpoints, orphan quantities or forged browser actions", () => {
  const started = { ...job, phase: "start" };
  for (const outcome of ["success", "failed"]) assertIncomplete([...completedAction,
    ...stream([started, dependent, { ...job, phase: "end", outcome }])]);
  assertIncomplete(stream([{ event: "stream", phase: "end", highWater: 2 }]));
  assertIncomplete(stream([{ event: "quantity", job: "missing-job", unit: "bytes", provenance: "inapplicable" }]));
  assertIncomplete(stream([{ event: "cache", page: "missing-page", action: "missing-action", resource: "source-1", cache: "hit" }]));
  assertIncomplete(stream([{ ...action, phase: "begin" }, { ...action, phase: "end", outcome: "success" }]));
  assert.equal(reading([...completedAction, ...stream([started, dependent, { ...job, phase: "end", outcome: "failed" },
    { ...dependent, phase: "detach" }])]).complete, true);
});

test("controlled process and unit vocabulary cannot leak private semantic tokens", async () => {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-4 requires common validation");
  const normal = row(2, { producer: "browser", incarnation: "page-a", ...job, phase: "start" });
  const values = [{ ...normal, process: "192.168.1.2" }, { ...normal, process: "secret.mp4" },
    row(2, { producer: "browser", incarnation: "page-a", event: "quantity", job: job.job, unit: "private.mkv",
      total: 10, done: 5, remaining: 5, activeMs: 2, sampleStart: 1, sampleEnd: 3, provenance: "measured" })];
  for (const value of values) assert.ok(contract.validateActualTrace(value)?.reason);
  const logs = [];
  await handleApiClientLogsPost({ body: { lines: values.map(value => ({ msg: "[wait-trace] " + JSON.stringify(value) })) } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, saved) { logs.push(...saved); } } });
  assert.doesNotMatch(logs.join("\n"), /192\.168\.1\.2|secret\.mp4|private\.mkv/);
});

test("ordinary log text cannot carry an embedded forged trace marker", async () => {
  const forged = row(2, { event: "identity", page: "page-a", action: "frame-a", request: "request-1" });
  const logs = [];
  await handleApiClientLogsPost({ body: { lines: [{ msg: "irrelevant [wait-trace] " + JSON.stringify(forged) }] } },
    { code() { return this; }, send() {} }, { clientLogs: { write(_session, saved) { logs.push(...saved); } } });
  assert.doesNotMatch(logs.join("\n"), /\[wait-trace\] \{/);
});

test("same-source playback plan chooses a different file with identical traced and untraced outcomes", async () => {
  const go = async traced => {
    const viewers = new Viewers(); viewers.selectsFile("viewer-a", "source", 0);
    const { trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const scope = traced ? context("page-a", "viewer-a", 0) : null;
    const req = request("/api/playback-plan", { sourceKey: "source", fileIndex: 1, consumerId: "viewer-a" }, scope);
    const res = reply();
    await before(hooks, req, res);
    await handleApiPlaybackPlanPost(req, res, { viewers, playbackPlanner: { getPlan: async params => ({ ...params, mode: "direct" }) },
      associateWaitTrace: (...args) => trace.associate(...args) });
    await after(hooks, req, res);
    return { result: { status: res.statusCode, value: res.value, selected: viewers.get("viewer-a").source.selectedFileIndex }, records };
  };
  const off = await go(false); const on = await go(true);
  assert.deepEqual(on.result, off.result);
  assert.equal(on.result.selected, 1);
  assert.ok(on.records.some(value => value.event === "identity" && value.request === "request-1"));
  assert.ok(on.records.some(value => value.event === "identity" && value.file === 1));
});

test("malformed diagnostic fields cannot turn successful source registration into a failed response", async () => {
  const go = async traced => {
    const viewers = new Viewers();
    const { trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const bad = { valueOf: null, toString: null };
    const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a", generation: bad, fileIndex: bad },
      traced ? context("page-a", "viewer-a", 0) : null);
    const res = reply();
    await before(hooks, req, res);
    await handleApiSourcesPost(req, res, { viewers, sourceRegistry: { upsert: async () => "source" }, associateWaitTrace: (...args) => trace.associate(...args) });
    await after(hooks, req, res);
    return { result: [res.statusCode, res.value, viewers.get("viewer-a").source.sourceKey], records };
  };
  const off = await go(false);
  const on = await go(true);
  assert.deepEqual(on.result, off.result);
  assert.ok(on.records.some(value => value.event === "loss"));
});

test("late worker trace attachment reports missing origin without manufacturing a new start", { timeout: 5000 }, async () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires actual source-add owner");
  const events = []; const pending = Promise.withResolvers(); let now = 10;
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => now, emit: value => events.push(value), acquire: () => pending.promise });
  const first = owner.add("source", null);
  now = 100;
  const second = owner.add("source", context("page-a", "viewer-a", 0));
  pending.resolve({ files: [] }); await Promise.all([first, second]);
  assert.ok(events.some(value => value.event === "loss" && value.reason === "late-attach"));
  assert.equal(events.some(value => value.event === "job" && value.phase === "start" && value.at !== 10), false);
});

test("retained cache resource eviction produces explicit evidence loss before identity reuse", () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires actual source-add owner");
  const events = [];
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => events.push(value), acquire: () => { throw Error("cache hit"); } });
  const scope = context("page-a", "viewer-a", 0);
  for (let i = 0; i < 201; i++) owner.cache("source-" + i, [scope]);
  owner.cache("source-0", [scope]);
  const first = events.find(value => value.event === "cache");
  const last = events.filter(value => value.event === "cache").at(-1);
  assert.ok(first && last);
  assert.ok(first.resource === last.resource || events.some(value => value.event === "loss"));
});

test("trace expiry retires demand through the worker port without inventing encode cancellation", async () => {
  let now = 0;
  const events = [];const detached = []; const hooks = {};
  const trace = new SourceWaitTrace({ now: () => now, emit: value => events.push(value),
    ownsContext: () => ({ viewer: { id: "viewer-a" }, sourceKey: "source", fileIndex: 0, outputId: "picture-a" }) });
  trace.onDetach = (source, scope) => detached.push([source, scope.action]);
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  const req = request("/api/sources/stats", undefined, context("page-a", "viewer-a", 0), { query: { sourceKey: "source", fileIndex: 0 } });
  const res = reply(); await before(hooks, req, res); trace.associate(req, "source"); await after(hooks, req, res);
  trace.source("source", "process", { process: "F2.v", phase: "begin", runToken: 1, fileIndex: 0, outputId: "picture-a" });
  assert.ok(events.some(value => value.event === "job" && value.phase === "start"));
  now = 31 * 60_000;
  trace.has("source");
  assert.deepEqual(detached, [["source", "frame-a"]]);
  assert.ok(events.some(value => value.event === "loss" && value.reason === "expired"));
  assert.equal(events.some(value => value.event === "job" && value.phase === "end"), false);
});

test("reused request names cannot join clock evidence to a different generation and frame revision", () => {
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1 };
  const start = { ...action, phase: "begin" };
  const revised = { ...action, phase: "revise", revision: 2 };
  const end = { ...action, phase: "end", revision: 2, outcome: "success" };
  const clock = { event: "clock", page: "page-a", action: "frame-a", request: "request-1", revision: 1, generation: 1, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 };
  const make = events => stream(events, "browser", "page-a");
  const second = { ...clock, revision: 2, generation: 2, receivedAt: 120, captureStart: 125, captureEnd: 130, preparedAt: 135, sentAt: 3020, receiptAt: 3050 };
  assert.equal(reading(make([start, identity, clock, revised, { ...identity, revision: 2, generation: 2 }, second, end])).complete, true);
  assertIncomplete(make([start, identity, clock, revised, second, end]));
});

test("bounded source demand eviction notifies worker and explicitly records lost evidence", async () => {
  const events = []; const dropped = []; const hooks = {};
  const trace = new SourceWaitTrace({ now: () => 10, emit: value => events.push(value),
    ownsContext: (_req, scope) => ({ viewer: { id: scope.consumer }, sourceKey: "source", fileIndex: 0, outputId: "picture-a" }) });
  trace.onDetach = (_source, scope) => dropped.push(scope.consumer);
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  for (let i = 0; i < 65; i++) {
    const scope = context("page-" + i, "viewer-" + i, 0);
    const req = request("/api/sources/stats", undefined, scope, { query: { sourceKey: "source", fileIndex: 0 } });
    const res = reply(); await before(hooks, req, res); trace.associate(req, "source"); await after(hooks, req, res);
  }
  assert.equal(typeof trace.contexts, "function", "AC-2 requires active observation demand");
  assert.equal(trace.contexts("source").length, 64);
  assert.deepEqual(dropped, ["viewer-0"]);
  assert.ok(events.some(value => value.event === "loss" && value.reason === "evicted"));
});

test("semantic values, scoped clocks and nested job references reject absent or private evidence", () => {
  assert.equal(typeof contract.validateActualTrace, "function", "shared record validator is required");
  const quantity = row(2, { event: "quantity", job: "job-1", provenance: "measured", total: 10, done: 5, remaining: 5,
    activeMs: 2, sampleStart: 1, sampleEnd: 3 });
  assert.ok(contract.validateActualTrace(quantity)?.reason);
  assert.ok(contract.validateActualTrace(row(2, { event: "quantity", job: "job-1", provenance: "inapplicable", unit: "private.mkv" }))?.reason);
  assert.ok(contract.validateActualTrace(row(2, { event: "loss", reason: "private.mkv" }))?.reason);
  const clock = row(2, { producer: "browser", incarnation: "page-a", event: "clock", page: "page-a",
    action: "frame-a", request: "request-1", owner: "proxy-a", epoch: "proxy-epoch", reason: "unavailable" });
  assert.ok(contract.validateActualTrace(clock)?.reason);
  const started = { ...job, phase: "start" };
  const ended = { ...job, phase: "end", outcome: "success" };
  assertIncomplete(stream([{ ...started, predecessor: "missing-job" }, ended]));
  assertIncomplete([...completedAction, ...stream([started, ended,
    { event: "identity", page: "page-a", action: "frame-a", parent: "missing-job" }])]);
});

test("malformed ownership scalars and thrown observation callbacks are independently isolated", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("viewer-a", "source");
  const { viewerRequests } = recorder({ viewers, outputs: { get: () => null } });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "trusted owner port is required");
  const scope = context("page-a", "viewer-a", 0);
  const bad = { valueOf: null, toString: null };
  const req = request("/api/sources/stats", { consumerId: "viewer-a", generation: bad }, scope, { query: { sourceKey: "source" } });
  assert.equal(viewerRequests.traceOwnershipOf(scope, req, "source"), null);
  const records = []; const hooks = {};
  const trace = new SourceWaitTrace({ now: () => 10, emit: value => records.push(value), ownsContext: () => { throw Error("observer failed"); } });
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  const input = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a" }, scope);
  const res = reply(); await before(hooks, input, res);
  await handleApiSourcesPost(input, res, { viewers, sourceRegistry: { upsert: async () => "source" }, associateWaitTrace: (...args) => trace.associate(...args) });
  await after(hooks, input, res);
  assert.deepEqual(res.value, { sourceKey: "source", playbackMapVersion: 1 });
  assert.ok(records.some(value => value.event === "loss" && value.reason === "invalid-context"));
});

test("cache evidence belongs only to the proxy or worker, not a browser forging retained work", () => {
  assert.equal(typeof contract.validateActualTrace, "function", "AC-2 requires controlled owner validation");
  const cached = { event: "cache", page: "page-a", action: "frame-a", resource: "source-1", cache: "hit" };
  for (const [producer, incarnation] of [["proxy", "proxy-a"], ["worker", "worker-a"]]) {
    const records = stream([cached], producer, incarnation);
    assert.equal(contract.validateActualTrace(records[1]), null);
    assert.equal(reading([...completedAction, ...records]).complete, true);
  }
  const forged = stream([{ ...action, phase: "begin" }, cached, { ...action, phase: "end", outcome: "success" }], "browser", "page-a");
  assert.ok(contract.validateActualTrace(forged[2])?.reason);
  assertIncomplete(forged);
});

test("explicit retry preserves the same action origin and previous failed revision outcomes without reopening a completed action", () => {
  const first = { ...action, revision: 0, phase: "begin" };
  const retry = { ...action, revision: 1, phase: "revise", kind: "retry" };
  const successful = { ...action, revision: 1, phase: "end", outcome: "success" };
  const terminal = outcome => ({ ...action, revision: 0, phase: "end", outcome });
  const make = events => stream(events, "browser", "page-a");
  for (const outcome of ["failed", "timeout", "no-frame"]) {
    const result = reading(make([first, terminal(outcome), retry, successful]));
    assert.equal(result.complete, true, outcome);
    assert.deepEqual(result.actions[0].events.filter(value => value.phase === "end").map(value => [value.revision, value.outcome]),
      [[0, outcome], [1, "success"]]);
    assert.ok(result.actions[0].events.every(value => value.originAt === first.originAt));
  }
  for (const outcome of ["success", "cancelled", "superseded"]) assertIncomplete(make([first, terminal(outcome), retry, successful]));
  assertIncomplete(make([first, terminal("timeout"), { ...retry, kind: "reconnect" }, successful]));
  assertIncomplete(make([first, terminal("timeout"), { ...retry, revision: 0 }, { ...successful, revision: 0 }]));
  assertIncomplete(make([first, terminal("timeout"), retry, terminal("failed"), successful]));
  assertIncomplete(make([first, terminal("timeout"), retry, terminal("failed")]));
  assertIncomplete(make([first, terminal("timeout"), terminal("timeout"), retry, successful]));
  assertIncomplete(make([first, terminal("timeout"), { ...retry, originAt: first.originAt + 1 }, successful]));
});
