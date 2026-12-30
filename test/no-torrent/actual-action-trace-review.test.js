import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import * as contract from "../../contract/envelope.js";
import { handleApiClientLogsPost } from "../../routes/api/client-logs/post.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { handleTranscodeVariantFileGet } from "../../routes/transcode/variant-file/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { createViewerStores } from "../../services/viewer/ViewerStores.js";
import { createReader, createWriter } from "../../contract/replica.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import * as channel from "../../services/torrent/worker/channel.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { read, write } from "../../contract/envelope.js";
import { adoptSeek, SEEK_A, SEEK_B, SEEK_C } from "./helpers/viewer-seeks.js";
import { createWire, openPage } from "./support/viewer-page.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { NO_MATERIAL } from "./helpers/no-material.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { checkedReply } from "./helpers/problem-answers.js";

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
    page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch",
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

function context(page, consumer, seekId, request = "request-1") {
  return { page, action: "frame-a", revision: 1, consumer, seekId, request };
}

function recorder({ viewers, outputs, planned = () => {}, now = () => 40 }) {
  let adopted = () => {};
  const viewerRequests = new ViewerRequests({ viewers, outputs, viewerPlaybackState: new ViewerPlaybackState(),
    invalidateWaits() {}, planEncodersSoon: () => planned(), onSeekAdopted: () => adopted() });
  const records = [];
  const hooks = {};
  const trace = new SourceWaitTrace({ now, emit: value => records.push(value),
    ownsContext: (req, scope, sourceKey, registrationViewer) =>
      viewerRequests.traceOwnershipOf(scope, req, sourceKey, registrationViewer) });
  trace.outputOf = id => outputs.get(id);
  trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  adopted = () => trace.pruneViewers(viewers);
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

test("the real adoption of a seek answers the same with and without tracing, and only the request after it is a demand", async () => {
  const play = async enabled => {
    const viewers = new Viewers();
    const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
    const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
    putViewer(viewers, picture, "viewer-a");
    const { viewerRequests, trace, records, hooks } = recorder({ viewers, outputs });
    adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_A, positionSeconds: 10, sourceKey: "source" });
    let resolutions = 0;
    const segment = async name => {
      const req = request("/transcode/picture-a/v/720/segment-00005.mp4", undefined,
        enabled ? context("page-a", "viewer-a", SEEK_B, name) : null,
        { params: { sessionId: picture.id, height: "720", fileName: "segment-00005.mp4" }, query: { consumer: "viewer-a" } });
      req.method = "GET";
      const res = checkedReply(reply());
      await before(hooks, req, res);
      await handleTranscodeVariantFileGet(req, res, { viewerRequests, serving: {},
        renditions: { resolveVariantFile: async () => { resolutions++; return { sessionId: null }; } } });
      await after(hooks, req, res);
      return res.statusCode;
    };
    const crossed = await segment("crossed");
    const crossedDemands = trace.contexts("source").map(value => value.request);
    const answer = adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_B, positionSeconds: 120, sourceKey: "source" });
    const current = await segment("request-1");
    const viewer = viewers.get("viewer-a");
    return { result: { answer, seek: viewer.seek?.id, position: viewer.position?.seconds, resolutions, statuses: [crossed, current] },
      crossedDemands, demands: trace.contexts("source").map(value => value.request), records };
  };
  const off = await play(false);
  const on = await play(true);
  assert.deepEqual(on.result, off.result);
  assert.deepEqual(on.result, { answer: { adopted: true }, seek: SEEK_B, position: 120, resolutions: 2, statuses: [404, 404] });
  assert.equal(off.records.length, 0);
  assert.deepEqual(on.records.filter(value => value.event === "identity" && value.request !== undefined)
    .map(value => [value.request, value.seekId]), [["crossed", SEEK_B], ["request-1", SEEK_B]]);
  assert.deepEqual([on.crossedDemands, on.demands], [[], ["request-1"]]);
});

test("deferred source registration after viewer replacement cannot bind its action to the new viewer", { timeout: 5000 }, async () => {
  const open = async replace => {
    const viewers = new Viewers();
    viewers.present("viewer-a");
    const { trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const pending = Promise.withResolvers();
    const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a" },
      context("page-a", "viewer-a", null));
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
      context("page-" + index, consumer, null, "request-" + index),
      { query: { sourceKey: "source", fileIndex: index, consumer } });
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
  const traced = owner.add("source", context("page-a", "viewer-a", null));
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

test("a request cannot attribute evidence to another present consumer", async () => {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
  for (const name of ["viewer-a", "viewer-b"]) putViewer(viewers, picture, name);
  const { viewerRequests, records, hooks } = recorder({ viewers, outputs });
  adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_A, sourceKey: "source" });
  adoptSeek({ viewerRequests }, "viewer-b", { id: SEEK_B, sourceKey: "source" });
  for (const [consumer, page, seekId] of [["viewer-b", "forged", SEEK_B], ["viewer-a", "authentic", SEEK_A]]) {
    const req = request("/api/playback-plan", { sourceKey: "source", fileIndex: 0, consumerId: "viewer-a" },
      context(page, consumer, seekId));
    const res = reply();
    await before(hooks, req, res);
    await handleApiPlaybackPlanPost(req, res, { viewers, playbackPlanner: { getPlan: async () => ({ mode: "direct" }) } });
    await after(hooks, req, res);
    assert.equal(res.statusCode, 200, "the observation cannot reject the real request");
  }
  assert.deepEqual([viewers.get("viewer-a").seek.id, viewers.get("viewer-b").seek.id], [SEEK_A, SEEK_B]);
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
  active = [context("page-a", "viewer-a", SEEK_A)];
  const second = pool.getTorrent("magnet", magnet);
  // The source key is derived by a local parse and promise continuation, not
  // a network or timer. Drain that turn before resolving the fake acquisition.
  await new Promise(resolve => setImmediate(resolve));
  const retained = { infoHash: hash, files: [] };
  pending.resolve(retained);
  assert.equal(await first, retained);
  assert.equal(await second, retained);
  active = [context("page-b", "viewer-b", SEEK_B)];
  assert.equal(await pool.getTorrent("magnet", magnet), retained);
  assert.equal(calls.length, 1, "late and cached viewers do not create another acquisition");
  assert.deepEqual(demands.map(value => [value.key, value.contexts]), [[sourceKey, [context("page-a", "viewer-a", SEEK_A)]]]);
  assert.deepEqual(cached, [{ key: sourceKey, contexts: [context("page-b", "viewer-b", SEEK_B)] }]);
});

test("the worker acquisition owner records a retained whole source without inventing a job", () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires a source-add owner");
  let acquisitions = 0;
  const records = [];
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 60,
    emit: value => records.push(value), acquire: () => { acquisitions++; } });
  assert.equal(typeof owner.cache, "function", "the actual retained-source branch reaches the cache owner");
  owner.cache("source", [context("page-a", "viewer-a", SEEK_A)]);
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
    page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch",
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
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A };
  assertIncomplete([...completedAction, ...stream([{ ...identity, action: "missing-action" }], "proxy", "proxy-a")]);
  assertIncomplete([...completedAction, ...stream([{ ...identity, input: "missing-input" }], "proxy", "proxy-a")]);
  assert.equal(reading([...completedAction, ...stream([started, dependent, ended,
    { ...dependent, phase: "satisfy" }])]).complete, true);
});

test("clock replay joins explicit request identities and rejects stale observations in the same epoch", () => {
  const start = { ...action, phase: "begin" };
  const end = { ...action, phase: "end", outcome: "success" };
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A };
  const clock = { event: "clock", page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 };
  const make = events => stream(events, "browser", "page-a");
  assert.equal(reading(make([start, identity, clock, end])).complete, true);
  assertIncomplete(make([start, identity, { ...clock, seekId: SEEK_B }, end]));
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

test("real viewer ownership rejects what contradicts the adopted seek's selection and owns a left seek without file or output", async () => {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const otherPicture = { id: "picture-b", outputKey: "output-b", file: { sourceKey: "source", fileIndex: 1 } };
  putViewer(viewers, picture, "viewer-a");
  const outputs = { get: id => [picture, otherPicture].find(value => value.id === id), touch() {} };
  const { viewerRequests, trace, hooks } = recorder({ viewers, outputs });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "AC-2 requires trusted viewer ownership");
  adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_A, sourceKey: "source" });
  const scope = context("page-a", "viewer-a", SEEK_A);
  const valid = request("/api/sources/stats?sourceKey=source", undefined, scope,
    { query: { consumer: "viewer-a", fileIndex: 0, sourceKey: "source" } });
  const otherFile = { ...valid, query: { ...valid.query, fileIndex: 1 } };
  const otherOutput = { ...valid, params: { sessionId: otherPicture.id }, query: { consumer: "viewer-a" } };
  assert.ok(viewerRequests.traceOwnershipOf(scope, valid, "source"));
  assert.equal(viewerRequests.traceOwnershipOf(scope, valid, "other-source"), null);
  assert.equal(viewerRequests.traceOwnershipOf(scope, otherFile, "source"), null);
  assert.equal(viewerRequests.traceOwnershipOf(scope, otherOutput, "source"), null);
  const owned = { viewer: viewers.get("viewer-a"), sourceKey: "source", fileIndex: null, outputId: null };
  for (const seekId of [SEEK_B, null]) {
    for (const req of [valid, otherFile, otherOutput]) {
      assert.deepEqual(viewerRequests.traceOwnershipOf({ ...scope, seekId }, req, "source"), owned, String(seekId));
    }
  }
  const left = { ...scope, seekId: SEEK_B };
  assert.equal(viewerRequests.traceOwnershipOf(left, { ...valid, query: { ...valid.query, consumer: "viewer-b" } }, "source"), null);
  const res = reply();
  const late = request("/api/sources/stats?sourceKey=source", undefined, left, { query: valid.query });
  await before(hooks, late, res);
  await after(hooks, late, res);
  assert.deepEqual(trace.contexts("source"), []);
  viewers.hasGone("viewer-a");
  assert.equal(viewerRequests.traceOwnershipOf(left, valid, "source"), null);
});

test("equal source identity cannot excuse replacement of the registration viewer", () => {
  const viewers = new Viewers();
  const { viewerRequests } = recorder({ viewers, outputs: { get: () => null } });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "AC-2 requires actual owner capture");
  const scope = context("page-a", "viewer-a", null);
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
    const scope = context("page-" + i, consumer, null, "request-" + i);
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer } });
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
  const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
  const { viewerRequests, trace, hooks } = recorder({ viewers, outputs });
  putViewer(viewers, picture, "viewer-a");
  adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_B, sourceKey: "source" });
  for (const [name, seekId] of [["frame-b", SEEK_B], ["frame-a", SEEK_A], ["frame-none", null]]) {
    const scope = { ...context("page-a", "viewer-a", seekId, "request-" + name), action: name };
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer: "viewer-a" } });
    const res = reply();
    await before(hooks, req, res);
    trace.associate(req, "source");
    await after(hooks, req, res);
  }
  assert.equal(typeof trace.contexts, "function", "AC-2 exposes actual active demands");
  assert.deepEqual(trace.contexts("source").map(value => value.action), ["frame-b"]);
});

test("retained worker metadata and later encode work survive departure of another action", { timeout: 5000 }, async () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires the actual worker owner");
  const events = [];
  const pending = Promise.withResolvers();
  const worker = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => events.push(value),
    acquire: () => pending.promise });
  const acquired = worker.add("source", context("page-a", "viewer-a", null));
  worker.forget("source");
  pending.resolve({ files: [] });
  await acquired;
  const terminal = events.find(value => value.event === "job" && value.phase === "end");
  assert.equal(terminal?.outcome, "cancelled");

  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const { trace, hooks, records } = recorder({ viewers, outputs: { get: id => id === picture.id ? picture : null } });
  const contexts = ["a", "b"].map(id => context("page-" + id, "viewer-" + id, null));
  for (const scope of contexts) {
    putViewer(viewers, picture, scope.consumer);
    const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
      { query: { sourceKey: "source", fileIndex: 0, consumer: scope.consumer } });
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
  const traced = context("page-a", "viewer-a", null);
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

test("a playback plan for the adopted seek's file is read as any request, with identical traced and untraced outcomes", async () => {
  const go = async traced => {
    const viewers = new Viewers(); viewers.selectsFile("viewer-a", "source", 0);
    const { viewerRequests, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    adoptSeek({ viewerRequests }, "viewer-a", { id: SEEK_A, sourceKey: "source", fileIndex: 1 });
    const scope = traced ? context("page-a", "viewer-a", SEEK_A) : null;
    const req = request("/api/playback-plan", { sourceKey: "source", fileIndex: 1, consumerId: "viewer-a" }, scope);
    const res = reply();
    await before(hooks, req, res);
    await handleApiPlaybackPlanPost(req, res, { viewers, playbackPlanner: { getPlan: async params => ({ ...params, mode: "direct" }) } });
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
    viewers.selectsFile("viewer-a", "source", 0);
    const { trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const bad = { valueOf: null, toString: null };
    const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a", fileIndex: bad },
      traced ? context("page-a", "viewer-a", null) : null);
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
  const second = owner.add("source", context("page-a", "viewer-a", null));
  pending.resolve({ files: [] }); await Promise.all([first, second]);
  assert.ok(events.some(value => value.event === "loss" && value.reason === "late-attach"));
  assert.equal(events.some(value => value.event === "job" && value.phase === "start" && value.at !== 10), false);
});

test("retained cache resource eviction produces explicit evidence loss before identity reuse", () => {
  assert.equal(typeof channel.createSourceAddJobs, "function", "AC-2 requires actual source-add owner");
  const events = [];
  const owner = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => events.push(value), acquire: () => { throw Error("cache hit"); } });
  const scope = context("page-a", "viewer-a", null);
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
  const req = request("/api/sources/stats", undefined, context("page-a", "viewer-a", null), { query: { sourceKey: "source", fileIndex: 0 } });
  const res = reply(); await before(hooks, req, res); trace.associate(req, "source"); await after(hooks, req, res);
  trace.source("source", "process", { process: "F2.v", phase: "begin", runToken: 1, fileIndex: 0, outputId: "picture-a" });
  assert.ok(events.some(value => value.event === "job" && value.phase === "start"));
  now = 31 * 60_000;
  trace.has("source");
  assert.deepEqual(detached, [["source", "frame-a"]]);
  assert.ok(events.some(value => value.event === "loss" && value.reason === "expired"));
  assert.equal(events.some(value => value.event === "job" && value.phase === "end"), false);
});

test("reused request names cannot join clock evidence to a different seek and frame revision", () => {
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A };
  const start = { ...action, phase: "begin" };
  const revised = { ...action, phase: "revise", revision: 2 };
  const end = { ...action, phase: "end", revision: 2, outcome: "success" };
  const clock = { event: "clock", page: "page-a", action: "frame-a", request: "request-1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 };
  const make = events => stream(events, "browser", "page-a");
  const second = { ...clock, revision: 2, seekId: SEEK_B, receivedAt: 120, captureStart: 125, captureEnd: 130, preparedAt: 135, sentAt: 3020, receiptAt: 3050 };
  assert.equal(reading(make([start, identity, clock, revised, { ...identity, revision: 2, seekId: SEEK_B }, second, end])).complete, true);
  assertIncomplete(make([start, identity, clock, revised, { ...identity, revision: 2, seekId: SEEK_B }, { ...second, seekId: null }, end]));
  assertIncomplete(make([start, identity, clock, revised, second, end]));
});

test("bounded source demand eviction notifies worker and explicitly records lost evidence", async () => {
  const events = []; const dropped = []; const hooks = {};
  const trace = new SourceWaitTrace({ now: () => 10, emit: value => events.push(value),
    ownsContext: (_req, scope) => ({ viewer: { id: scope.consumer }, sourceKey: "source", fileIndex: 0, outputId: "picture-a" }) });
  trace.onDetach = (_source, scope) => dropped.push(scope.consumer);
  trace.install({ addHook: (name, hook) => { hooks[name] = hook; } });
  for (let i = 0; i < 65; i++) {
    const scope = context("page-" + i, "viewer-" + i, null);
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
  viewers.selectsFile("viewer-a", "source", 0);
  const { viewerRequests } = recorder({ viewers, outputs: { get: () => null } });
  assert.equal(typeof viewerRequests.traceOwnershipOf, "function", "trusted owner port is required");
  const scope = context("page-a", "viewer-a", null);
  const bad = { valueOf: null, toString: null };
  const req = request("/api/sources/stats", { consumerId: "viewer-a", fileIndex: bad }, scope, { query: { sourceKey: "source" } });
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

// The seek of a trace: specs/first-frame-action-trace/spec.md of the change viewer-intents.

/** The records of the trace itself, without the stream's own. */
const traced = records => records.filter(value => value.version === 2 && value.event !== "stream");
const pagesOf = (records, phase) => records.filter(value => value.event === "dependency" && value.phase === phase).map(value => value.page);

/** A request of the page for the stats of the source, through the trace's hooks. */
async function ask(hooks, scope, { fileIndex = 0 } = {}) {
  const req = request("/api/sources/stats?sourceKey=source", undefined, scope,
    { query: { sourceKey: "source", fileIndex, consumer: scope.consumer } });
  const res = reply();
  await before(hooks, req, res);
  await after(hooks, req, res);
}

/** A request for the plan of a file, answered by the real route. */
async function plan(viewers, hooks, scope, fileIndex) {
  const req = request("/api/playback-plan", { sourceKey: "source", fileIndex, consumerId: "viewer-a" }, scope);
  const res = reply();
  await before(hooks, req, res);
  await handleApiPlaybackPlanPost(req, res, { viewers, playbackPlanner: { getPlan: async params => ({ ...params, mode: "direct" }) } });
  await after(hooks, req, res);
  return [res.statusCode, res.value];
}

/** One picture of the file, with the viewers named on it. */
function scene(names, options = {}) {
  const viewers = new Viewers();
  const picture = { id: "picture-a", outputKey: "output-a", file: { sourceKey: "source", fileIndex: 0 } };
  const outputs = { get: id => id === picture.id ? picture : null, touch() {} };
  for (const name of names) putViewer(viewers, picture, name);
  return { viewers, picture, ...recorder({ viewers, outputs, ...options }) };
}

/** The page of viewer-a and the proxy's stores of it, adopting by `viewerRequests`, after what the page first says. */
async function openSeeks(t, viewerRequests, facts) {
  const wire = createWire();
  const stores = createViewerStores({ createReader, createWriter, log: () => {}, now: Date.now, sessionsOf: () => [], material: NO_MATERIAL, intents: {
    adoptSeek: (viewerId, change) => viewerRequests.adoptSeek(viewerId, change), picture() {}, report() {}, subtitles() {} } });
  const page = openPage("viewer-a");
  let isOpen = true;
  let pageEnd = null;
  const connection = {
    send: ({ type, subject, data }) => {
      const { text } = write(type, "/proxies/p1", data, { subject });
      wire.carry(() => { if (isOpen) pageEnd.take(text); });
    },
    close: () => {}
  };
  t.after(() => { isOpen = false; pageEnd?.end(); stores.disconnected(connection); });
  page.say(facts);
  pageEnd = page.connect(text => wire.carry(() => {
    const { event } = read(text, { source: "/viewers/", types: ["viewer.sync", "viewing.sync"] });
    if (isOpen && event) stores.receive(connection, event);
  }));
  await wire.quiet();
  return { page, wire };
}

const seek = ({ viewerRequests }, consumer, id, fileIndex = 0) =>
  adoptSeek({ viewerRequests }, consumer, { id, sourceKey: "source", fileIndex });
const run = picture => ({ process: "F2.v", runToken: 1, outputId: picture.id, fileIndex: 0 });

test("a context with generation, without a seek or with a number for one is refused once and the request is answered as without it", async () => {
  const go = async scope => {
    const viewers = new Viewers();
    viewers.selectsSource("viewer-a", "source");
    const { records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    return { answer: await plan(viewers, hooks, scope, 0), records: traced(records) };
  };
  const whole = context("page-a", "viewer-a", SEEK_A);
  const { seekId, ...without } = whole;
  const without_it = await go(null);
  for (const [what, scope] of [["a generation", { ...without, generation: 1 }], ["a generation beside the seek", { ...whole, generation: 1 }],
    ["no seek", without], ["a number", { ...whole, seekId: 1 }]]) {
    const got = await go(scope);
    assert.deepEqual(got.records.map(value => [value.event, value.reason]), [["loss", "invalid-context"]], what);
    assert.deepEqual(got.answer, without_it.answer, what);
  }
  for (const id of [SEEK_A, null]) {
    const got = await go({ ...whole, seekId: id });
    assert.equal(got.records.some(value => value.event === "loss"), false);
    assert.deepEqual(got.records.filter(value => value.request !== undefined).map(value => value.seekId), [id]);
  }
});

test("a record names a seek by its id or by null, never by a generation or a number", () => {
  const identity = row(2, { event: "identity", page: "page-a", action: "frame-a", request: "request-1" });
  const clock = row(2, { producer: "browser", incarnation: "page-a", event: "clock", page: "page-a", action: "frame-a",
    request: "request-1", revision: 1, seekId: SEEK_A, owner: "proxy-a", epoch: "proxy-epoch", receivedAt: 100, captureStart: 105,
    captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 });
  for (const value of [identity, { ...identity, seekId: SEEK_A }, { ...identity, seekId: null }, clock, { ...clock, seekId: null }]) {
    assert.equal(contract.validateActualTrace(value), null, JSON.stringify(value));
  }
  const { seekId, ...unnamed } = clock;
  const { request: _request, ...bare } = identity;
  for (const value of [{ ...identity, generation: 1 }, { ...identity, seekId: 1 }, { ...bare, seekId: SEEK_A },
    { ...bare, relation: "seekId", value: SEEK_A }, { ...bare, relation: "generation", value: 1 }, unnamed,
    { ...clock, generation: 1 }, { ...clock, seekId: 1 }]) {
    assert.ok(contract.validateActualTrace(value)?.reason, JSON.stringify(value));
  }
});

test("a request of the adopted seek states it and attaches its action to the running job of the viewer's output", async () => {
  const world = scene(["viewer-a", "viewer-b"]);
  const { picture, trace, records, hooks } = world;
  seek(world, "viewer-a", SEEK_A);
  await ask(hooks, context("page-b", "viewer-b", null, "other"));
  trace.source("source", "process", { ...run(picture), phase: "begin" });
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "current"));
  assert.deepEqual(records.filter(value => value.event === "identity" && value.request === "current").map(value => value.seekId), [SEEK_A]);
  const job = records.find(value => value.event === "job" && value.phase === "start");
  assert.deepEqual(records.filter(value => value.event === "dependency" && value.job === job.job && value.phase === "attach")
    .map(value => value.page), ["page-b", "page-a"]);
});

test("an action asked under the adopted seek takes over from the one the same page made before it, and not from another page's", async () => {
  const world = scene(["viewer-a"]);
  const { trace, hooks } = world;
  const dropped = [];
  trace.onDetach = (_source, value) => dropped.push(value.action);
  await ask(hooks, { ...context("page-a", "viewer-a", null, "first"), action: "frame-before" });
  await ask(hooks, { ...context("page-n", "viewer-a", null, "elsewhere"), action: "frame-elsewhere" });
  seek(world, "viewer-a", SEEK_A);
  assert.deepEqual(trace.contexts("source").map(value => value.action), ["frame-before", "frame-elsewhere"]);
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "current"));
  assert.deepEqual(trace.contexts("source").map(value => value.action), ["frame-elsewhere", "frame-a"]);
  assert.deepEqual(dropped, ["frame-before"]);
});

test("a request of a left seek, or of none, has its identity alone and leaves the demand of the adopted seek", async () => {
  const world = scene(["viewer-a"]);
  const { viewers, picture, trace, records, hooks } = world;
  seek(world, "viewer-a", SEEK_A);
  seek(world, "viewer-a", SEEK_B);
  await ask(hooks, { ...context("page-a", "viewer-a", SEEK_B, "current"), action: "frame-b" });
  trace.source("source", "process", { ...run(picture), phase: "begin" });
  assert.deepEqual(trace.contexts("source").map(value => [value.action, value.seekId]), [["frame-b", SEEK_B]]);
  const from = records.length;
  await ask(hooks, { ...context("page-a", "viewer-a", SEEK_A, "old"), action: "frame-old" });
  await ask(hooks, { ...context("page-a", "viewer-a", null, "none"), action: "frame-none" });
  await ask(hooks, { ...context("page-a", "viewer-a", SEEK_A, "again"), action: "frame-b" });
  const req = request("/api/sources", { sourceType: "magnet", source: "opaque-fixture", consumerId: "viewer-a" },
    context("page-a", "viewer-a", SEEK_A, "registration"));
  const res = reply();
  await before(hooks, req, res);
  await handleApiSourcesPost(req, res, { viewers, sourceRegistry: { upsert: async () => "source" },
    associateWaitTrace: (...args) => trace.associate(...args) });
  await after(hooks, req, res);
  assert.deepEqual(traced(records.slice(from)).map(value => [value.event, value.request, value.seekId]),
    [["identity", "old", SEEK_A], ["identity", "none", null], ["identity", "again", SEEK_A], ["identity", "registration", SEEK_A]]);
  assert.deepEqual(trace.contexts("source").map(value => [value.action, value.seekId]), [["frame-b", SEEK_B]]);
});

test("a request that overtakes the adoption of its seek has its identity alone, and the next one is a demand", async () => {
  const go = async enabled => {
    const viewers = new Viewers();
    viewers.present("viewer-a");
    viewers.selectsSource("viewer-a", "source");
    const { viewerRequests, trace, records, hooks } = recorder({ viewers, outputs: { get: () => null } });
    seek({ viewerRequests }, "viewer-a", SEEK_A);
    const early = await plan(viewers, hooks, enabled ? context("page-a", "viewer-a", SEEK_B, "early") : null, 1);
    const atFirst = { records: traced(records).map(value => [value.event, value.request, value.seekId]), demands: trace.contexts("source") };
    seek({ viewerRequests }, "viewer-a", SEEK_B, 1);
    const late = await plan(viewers, hooks, enabled ? context("page-a", "viewer-a", SEEK_B, "late") : null, 1);
    const viewer = viewers.get("viewer-a");
    return { result: { early, late, file: viewer.source.selectedFileIndex, seek: viewer.seek.id }, atFirst, trace, records };
  };
  const off = await go(false);
  const on = await go(true);
  assert.deepEqual(on.result, off.result);
  assert.deepEqual(on.atFirst, { records: [["identity", "early", SEEK_B]], demands: [] });
  assert.deepEqual(on.trace.contexts("source").map(value => [value.request, value.seekId]), [["late", SEEK_B]]);
  assert.ok(on.records.some(value => value.event === "identity" && value.action === "frame-a" && value.file === 1));
});

test("an adopted seek detaches the action of the left one before the encoders are planned, from the proxy's job and the worker's acquisition", { timeout: 5000 }, async () => {
  const workerRecords = [];
  const pending = Promise.withResolvers();
  const worker = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => workerRecords.push(value),
    acquire: () => pending.promise });
  let atPlanning = null;
  let records = [];
  const world = scene(["viewer-a", "viewer-b"], {
    planned: () => { atPlanning = [pagesOf(records, "detach"), pagesOf(workerRecords, "detach")]; }
  });
  const { picture, trace, hooks } = world;
  records = world.records;
  trace.onDetach = (source, value) => worker.detach(source, value);
  seek(world, "viewer-a", SEEK_A);
  seek(world, "viewer-b", SEEK_C);
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "a"));
  await ask(hooks, context("page-b", "viewer-b", SEEK_C, "b"));
  const acquired = worker.add("source", trace.contexts("source"));
  trace.source("source", "process", { ...run(picture), phase: "begin" });
  atPlanning = null;
  seek(world, "viewer-a", SEEK_B);
  assert.deepEqual(atPlanning, [["page-a"], ["page-a"]]);
  pending.resolve({ files: [] });
  await acquired;
  trace.source("source", "process", { ...run(picture), phase: "end", outcome: "ready" });
  for (const observed of [records, workerRecords]) {
    assert.deepEqual(observed.filter(value => value.event === "job" && value.phase === "end").map(value => value.outcome), ["success"]);
    assert.deepEqual(pagesOf(observed, "satisfy"), ["page-b"]);
  }
  worker.close();
});

test("a seek is answered as adopted when the trace of the one that was left fails, and the loss is recorded", { timeout: 5000 }, async t => {
  const world = scene(["viewer-a"]);
  const { viewers, trace, records, hooks, viewerRequests } = world;
  trace.onDetach = () => { throw Error("the worker port failed"); };
  const { page, wire } = await openSeeks(t, viewerRequests, { file: { sourceKey: "source", fileIndex: 0 }, seek: { id: SEEK_A, positionSeconds: 1 } });
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  await ask(hooks, context("page-a", "viewer-a", SEEK_A));
  assert.equal(trace.contexts("source").length, 1);
  page.say({ seek: { id: SEEK_B, positionSeconds: 2 } });
  await wire.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
  assert.equal(viewers.get("viewer-a").seek.id, SEEK_B);
  assert.ok(records.some(value => value.event === "loss" && value.reason === "unavailable"));
});

for (const [adopted, which, remaining] of [[SEEK_A, "the same seek", ["page-n", "page-a"]], [SEEK_B, "another seek", ["page-n"]]]) {
  test(`before the first seek both a request without one and a request with one are demands, and the adoption of ${which} leaves ${remaining.join(" and ")}`, { timeout: 5000 }, async () => {
    const viewers = new Viewers();
    viewers.present("viewer-a");
    viewers.selectsSource("viewer-a", "source");
    const { viewerRequests, trace, hooks } = recorder({ viewers, outputs: { get: () => null } });
    const workerRecords = [];
    const pending = Promise.withResolvers();
    const worker = channel.createSourceAddJobs({ incarnation: "worker-a", now: () => 10, emit: value => workerRecords.push(value),
      acquire: () => pending.promise });
    trace.onDetach = (source, value) => worker.detach(source, value);
    await ask(hooks, context("page-n", "viewer-a", null, "n"));
    await ask(hooks, context("page-a", "viewer-a", SEEK_A, "a"));
    assert.deepEqual(trace.contexts("source").map(value => value.page), ["page-n", "page-a"]);
    const acquired = worker.add("source", trace.contexts("source"));
    seek({ viewerRequests }, "viewer-a", adopted);
    assert.deepEqual(trace.contexts("source").map(value => value.page), remaining);
    pending.resolve({ files: [] });
    await acquired;
    assert.deepEqual(pagesOf(workerRecords, "satisfy"), remaining);
    worker.close();
  });
}

const demandsOf = trace => trace.contexts("source").map(value => value.action);
/** The names of the actions the trace detaches from now on. */
function detachedBy(trace) {
  const dropped = [];
  trace.onDetach = (_source, value) => dropped.push(value.action);
  return dropped;
}

test("before the first seek a demand of a seek stays when the viewers change", async () => {
  const { viewers, trace, hooks } = scene(["viewer-a"]);
  const dropped = detachedBy(trace);
  await ask(hooks, context("page-a", "viewer-a", SEEK_A));
  trace.pruneViewers(viewers);
  assert.deepEqual([demandsOf(trace), dropped], [["frame-a"], []]);
});

test("before the first seek a later action of a page detaches no earlier one", async () => {
  const { trace, hooks } = scene(["viewer-a"]);
  const dropped = detachedBy(trace);
  await ask(hooks, { ...context("page-a", "viewer-a", null, "first"), action: "frame-before" });
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "second"));
  assert.deepEqual([demandsOf(trace), dropped], [["frame-before", "frame-a"], []]);
});

test("an action of the adopted seek does not take over from another viewer's action under the same page name", async () => {
  const world = scene(["viewer-a", "viewer-b"]);
  const { trace, hooks } = world;
  const dropped = detachedBy(trace);
  seek(world, "viewer-a", SEEK_A);
  await ask(hooks, { ...context("page-a", "viewer-b", null, "other"), action: "frame-b" });
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "current"));
  assert.deepEqual([demandsOf(trace), dropped], [["frame-b", "frame-a"], []]);
});

test("two actions of a page under the adopted seek are both demands", async () => {
  const world = scene(["viewer-a"]);
  const { trace, hooks } = world;
  const dropped = detachedBy(trace);
  seek(world, "viewer-a", SEEK_A);
  await ask(hooks, { ...context("page-a", "viewer-a", SEEK_A, "first"), action: "frame-before" });
  await ask(hooks, context("page-a", "viewer-a", SEEK_A, "second"));
  assert.deepEqual([demandsOf(trace), dropped], [["frame-before", "frame-a"], []]);
});

test("an action asked before the first seek and again under it is not detached by its own request", async () => {
  const world = scene(["viewer-a"]);
  const { picture, trace, records, hooks } = world;
  const dropped = detachedBy(trace);
  await ask(hooks, context("page-a", "viewer-a", null, "first"));
  trace.source("source", "process", { ...run(picture), phase: "begin" });
  seek(world, "viewer-a", SEEK_A);
  await ask(hooks, { ...context("page-a", "viewer-a", SEEK_A, "second"), revision: 2 });
  assert.deepEqual([demandsOf(trace), dropped, pagesOf(records, "detach")], [["frame-a"], [], []]);
});

for (const [what, change] of [
  ["has gone", viewers => viewers.hasGone("viewer-a")],
  ["is on another source", viewers => viewers.selectsSource("viewer-a", "replacement")],
  ["was replaced by another of the same name", viewers => { viewers.hasGone("viewer-a"); viewers.selectsSource("viewer-a", "source"); }],
  ["chose another file", viewers => viewers.selectsFile("viewer-a", "source", 1)]
]) {
  test(`the demand of a viewer who ${what} is detached, with no loss of evidence`, async () => {
    const { viewers, trace, records, hooks } = scene(["viewer-a"]);
    const dropped = detachedBy(trace);
    await ask(hooks, context("page-a", "viewer-a", null));
    assert.deepEqual(demandsOf(trace), ["frame-a"]);
    change(viewers);
    trace.pruneViewers(viewers);
    assert.deepEqual([demandsOf(trace), dropped], [[], ["frame-a"]]);
    assert.equal(records.some(value => value.event === "loss"), false);
  });
}

test("a clock joins the request of its name only under the same seek, null counted as one", () => {
  const identity = { event: "identity", page: "page-a", action: "frame-a", request: "request-1", revision: 1 };
  const clock = { event: "clock", page: "page-a", action: "frame-a", request: "request-1", revision: 1, owner: "proxy-a", epoch: "proxy-epoch",
    receivedAt: 100, captureStart: 105, captureEnd: 110, preparedAt: 115, sentAt: 3000, receiptAt: 3030, ageMinMs: 5, ageMaxMs: 25 };
  for (const [stated, clocked, reasons] of [[SEEK_A, SEEK_A, []], [null, null, []], [undefined, null, []],
    [SEEK_A, SEEK_B, ["missing-identity"]], [SEEK_A, null, ["missing-identity"]], [null, SEEK_A, ["missing-identity"]],
    [undefined, SEEK_A, ["missing-identity"]]]) {
    const named = stated === undefined ? identity : { ...identity, seekId: stated };
    const result = reading(stream([{ ...action, phase: "begin" }, named, { ...clock, seekId: clocked },
      { ...action, phase: "end", outcome: "success" }], "browser", "page-a"));
    assert.deepEqual(result.reasons, reasons, `${stated} and ${clocked}`);
  }
});

test("the composed proxy tells of each seek it adopts from the store once, with the viewer already at it", { timeout: 5000 }, async t => {
  const told = [];
  let manager;
  const own = managerWithOwnStore({ planless: true,
    onSeekAdopted: () => told.push(manager.viewers.get("viewer-a")?.seek?.id ?? null) });
  manager = own.manager;
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    own.cleanup();
  });
  const file = { sourceKey: "source", fileIndex: 0 };
  const { page, wire } = await openSeeks(t, manager.viewerRequests, { file, seek: { id: SEEK_A, positionSeconds: 1 } });
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  page.say({ paused: true });
  await wire.quiet();
  page.say({ seek: { id: SEEK_B, positionSeconds: 2 } });
  await wire.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
  assert.deepEqual(told, [SEEK_A, SEEK_B]);
});

test("the proxy's server hands the trace's pruning to the adoption of a seek", () => {
  assert.match(codeOf(sourceOf("server.js")), /\bonSeekAdopted\s*:[^,\n]*\bwaitTrace\.pruneViewers\(viewers\)/);
});

function handoffAction(action, revision, seekId, consumer = "viewer-a") {
  return { ...context("page-a", consumer, seekId, `${action}-request`), action, revision };
}

async function startHandoff({ currentFile = 0 } = {}) {
  let now = 40;
  const world = scene(["viewer-a"], { now: () => now });
  const a = handoffAction("frame-a", 1, SEEK_A);
  const b = handoffAction("frame-b", 3, SEEK_B);
  seek(world, a.consumer, SEEK_A);
  await ask(world.hooks, a);
  const owner = world.records.find(value => value.event === "identity" && value.source && value.action === a.action);
  assert.ok(owner, "A really made the source observable");
  now = 41;
  seek(world, b.consumer, SEEK_B, currentFile);
  assert.deepEqual(world.trace.contexts("source"), [], "A was pruned before the run callback");
  return { ...world, a, b, owner, at: value => { now = value; } };
}

function actionTape(page, specs) {
  return stream(specs.flatMap(([action, revision, originAt, outcome]) => [
    { event: "action", page, action, revision, originAt, phase: "begin" },
    { event: "action", page, action, revision, originAt, phase: "end", outcome }
  ]), "browser", page);
}

for (const [process, result, terminal, resolution] of [
  ["F1.v", "ready", "success", "satisfy"],
  ["F1.a", "failed", "failed", "detach"],
  ["F2.v", "stopped", "cancelled", "detach"]
]) {
  test(`${process} keeps its actual start through zero demand and ${terminal} for only the joined seek`,
    { timeout: 5000 }, async () => {
      const { a, b, owner, at, hooks, records, picture, trace } = await startHandoff();
      const fields = { ...run(picture), process };
      at(42);
      trace.source("source", "process", { ...fields, phase: "begin" });
      at(43);
      trace.source("source", "process", { ...fields, phase: "begin" });
      assert.deepEqual(records.filter(value => value.event === "dependency"), [],
        "an owner-only begin cannot attach to a retired action");
      at(44);
      await ask(hooks, b);
      assert.deepEqual(demandsOf(trace), [b.action]);
      assert.deepEqual(pagesOf(records, "satisfy"), [], "joining a run cannot end or satisfy it");
      at(45);
      trace.source("source", "process", { ...fields, phase: "end", outcome: result, segment: 0, bytes: 8 });
      at(46);
      trace.source("source", "process", { ...fields, phase: "end", outcome: result });
      trace.close();

      const typed = records.filter(value => value.version === 2);
      for (const value of typed) assert.equal(contract.validateActualTrace(value), null, value.event);
      const projection = reading([...typed, ...actionTape(a.page, [[a.action, a.revision, 1, "superseded"],
        [b.action, b.revision, 3, "success"]])]);
      const lifecycle = projection.jobs.filter(value => value.process === process);
      assert.equal(lifecycle.length, 1, `${process}: the owner emitted and replayed exactly one real start despite zero demand`);
      const [job] = lifecycle;
      assert.deepEqual(job.events.map(event => [event.phase, event.at, event.outcome]),
        [["start", 42, undefined], ["end", 45, terminal]]);
      const links = typed.filter(value => value.event === "work-link" && value.job === job.job);
      for (const [relation, value] of [["source", owner.source], ["file", 0], ["output", job.resource], ["run", "run-1"]]) {
        assert.ok(links.some(link => link.relation === relation && link.value === value), relation);
      }
      const edges = typed.filter(value => value.event === "dependency" && value.job === job.job);
      assert.deepEqual(edges.map(edge => [edge.jobOwner, edge.page, edge.action, edge.revision, edge.phase, edge.at]),
        [[job.owner, b.page, b.action, b.revision, "attach", 44],
          [job.owner, b.page, b.action, b.revision, resolution, 45]]);
      assert.ok(job.events[0].sequence < edges[0].sequence && edges[0].sequence < job.events[1].sequence &&
        job.events[1].sequence < edges[1].sequence, "the actual terminal precedes resolution");
      assert.deepEqual(projection.reasons, []);
      assert.equal(projection.complete, true);
    });
}

test("a source without a witnessed begin never fabricates a job for a later seek",
  { timeout: 5000 }, async () => {
    for (const mode of ["unobserved source", "legacy-only source", "missed callback", "expiry", "eviction", "different token"]) {
      const world = ["expiry", "eviction", "different token"].includes(mode) ?
        await startHandoff() : scene(["viewer-a"]);
      const { hooks, records, picture, trace } = world;
      const fields = { ...run(picture), process: "F1.v" };
      if (mode === "legacy-only source") trace.remember("source", { wait: "legacy", attempt: 1 });
      if (mode === "missed callback") await ask(hooks, handoffAction("before", 1, null));
      if (mode !== "missed callback") trace.source("source", "process", { ...fields, phase: "begin" });
      if (mode === "expiry") world.at(40 + 30 * 60_000 + 1);
      if (mode === "eviction") {
        for (let index = 0; index < 64; index++) trace.remember(`other-source-${index}`, { wait: "legacy", attempt: 1 });
      }
      seek(world, "viewer-a", SEEK_B);
      await ask(hooks, handoffAction("after", 3, SEEK_B));
      const token = mode === "different token" ? 2 : fields.runToken;
      trace.source("source", "process", { ...fields, runToken: token, phase: "end", outcome: "ready" });
      assert.deepEqual(pagesOf(records, "satisfy"), [], mode);
      const expectedLoss = mode === "expiry" ? ["expired", "late-attach"] :
        mode === "eviction" ? ["evicted", "late-attach"] : ["late-attach"];
      assert.ok(traced(records).some(value => value.event === "loss" && expectedLoss.includes(value.reason)), mode);
      const starts = traced(records).filter(value => value.event === "job" && value.phase === "start");
      assert.equal(starts.length, ["expiry", "eviction", "different token"].includes(mode) ? 1 : 0,
        `${mode}: only a begin while the real source lifetime was observed can yield a start`);
      if (mode === "different token") trace.source("source", "process", { ...fields, phase: "end", outcome: "stopped" });
      trace.close();
    }
  });

test("a source job through zero demand does not attach to a wrong file, output or viewer",
  { timeout: 5000 }, async () => {
    for (const wrong of ["file", "output", "consumer"]) {
      const fileIndex = wrong === "file" ? 1 : 0;
      const world = await startHandoff({ currentFile: fileIndex });
      const { records, picture, trace, viewers, hooks } = world;
      const fields = { ...run(picture), process: "F1.v", ...(wrong === "output" ? { outputId: "different-output" } : {}) };
      trace.source("source", "process", { ...fields, phase: "begin" });
      const consumer = wrong === "consumer" ? "viewer-b" : "viewer-a";
      if (wrong === "consumer") {
        viewers.selectsFile(consumer, "source", 0);
        seek(world, consumer, SEEK_B);
      }
      await ask(hooks, handoffAction("unrelated", 3, SEEK_B, consumer), { fileIndex });
      assert.deepEqual(demandsOf(trace), ["unrelated"], wrong);
      trace.source("source", "process", { ...fields, phase: "end", outcome: "ready" });
      trace.close();
      assert.deepEqual(traced(records).filter(value => value.event === "dependency"), [], wrong);
      assert.deepEqual(traced(records).filter(value => value.event === "job").map(value => value.phase),
        ["start", "end"], `${wrong}: the actual run is measured but never attributed to the wrong demand`);
    }
  });

test("owner-only starts obey the existing active-job bound when there is no viewer demand",
  { timeout: 5000 }, async () => {
    const { records, picture, trace } = await startHandoff();
    function edge(runToken, phase) {
      trace.source("source", "process", { ...run(picture), process: "F1.v", runToken, phase, outcome: "ready" });
    }
    for (let runToken = 1; runToken <= 129; runToken++) edge(runToken, "begin");
    const starts = traced(records).filter(value => value.event === "job" && value.phase === "start");
    assert.equal(starts.length, 128, "real owner-only starts must be kept up to the existing capacity, no more");
    assert.equal(traced(records).filter(value => value.event === "loss" && value.reason === "capacity").length, 1);
    assert.deepEqual(traced(records).filter(value => value.event === "dependency"), []);
    for (let runToken = 1; runToken <= 129; runToken++) edge(runToken, "end");
    trace.close();
  });
