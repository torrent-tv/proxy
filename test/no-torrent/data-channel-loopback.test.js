/**
 * @file What the data channel forwards to the proxy's own HTTP server, and what
 * the browser is told when it does not (torrent-tv/meta#281).
 *
 * A request from the browser becomes a call to 127.0.0.1, where some routes
 * trust the caller. Paths outside the browser's route set never reach the local
 * server; the browser gets a status with a problem body (torrent-tv/meta#574). An answer that breaks off half-way is cancelled, never complete:
 * a done frame would make a cut-off segment look whole.
 *
 * The channel is a fake and the local server a stand-in on 127.0.0.1 at a free
 * port; no peer connection, no proxy route and no torrent is started.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { cutOffAfter, startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, until as untilWithin } from "./helpers/wait.js";

/** A bound short enough that a missing behaviour fails the test quickly. */
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });

const VIEWER = `/viewers/${randomUUID()}`;
const requestOf = (data) =>
  eventOf("http.request", VIEWER, { method: "GET", path: "/healthz", query: "", headers: {}, bodyBytes: 0, ...data });

/** A data channel whose library queue is always empty. */
class FakeChannel {
  constructor(label) {
    this.label = label;
    /** @type {any[]} events sent to the browser */
    this.messages = [];
    /** @type {Buffer[]} binary body frames sent to the browser */
    this.frames = [];
    this.message = () => {};
    this.closed = null;
  }

  getLabel() { return this.label; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow() {}
  sendMessage(message) { this.messages.push(JSON.parse(message)); }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }
  close() { this.closed?.(); }

  /** The events about one request: `{ type, data }`. */
  about(requestId) {
    return this.messages
      .filter((message) => message.causationid === requestId)
      .map((message) => ({ type: typeOf(message), data: message.data }));
  }

  /** Body frames for one request: `{ done, payload }`. */
  framesOf(requestId) {
    return this.frames
      .filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === requestId)
      .map((frame) => ({ done: (frame[0] & 1) === 1, payload: frame.subarray(2 + frame[1]) }));
  }
}

/** A handler forwarding to `server`, with one open channel. */
function openChannel(t, server) {
  const handler = createDataChannelHandler({ proxyPort: server.port, proxyId: "p1", bodyRoom: roomFor() });
  const channel = new FakeChannel("proxy");
  handler.handleChannel("loopback-peer", channel);
  t.after(() => channel.close());
  return channel;
}

/** True once the browser has been told how `requestId` ended. */
function ended(channel, requestId) {
  return () =>
    channel.about(requestId).some((message) => message.type === "http.cancel") ||
    channel.framesOf(requestId).some((frame) => frame.done);
}

/** The one answer to a refused request: a status and its problem body, and no byte of the local server. */
function assertRefused(channel, requestId, status, detail) {
  const [response, ...more] = channel.about(requestId);
  assert.deepEqual(more, []);
  assert.equal(response.type, "http.response");
  assert.equal(response.data.status, status);
  assert.match(response.data.headers["content-type"], /^application\/problem\+json/);
  const problem = JSON.parse(Buffer.concat(channel.framesOf(requestId).map(({ payload }) => payload)).toString("utf8"));
  assert.equal(problem.status, status);
  assert.equal(problem.detail, detail);
}

test("a data-channel request for /encode-input/1/0 is answered 400 and never reaches the local server", async (t) => {
  const server = await startLoopbackServer();
  t.after(() => server.close());
  const channel = openChannel(t, server);

  const request = requestOf({ path: "/encode-input/1/0" });
  channel.message(JSON.stringify(request));
  await until(ended(channel, request.id), "the answer to /encode-input/1/0");
  await settle(5);

  assertRefused(channel, request.id, 400, "Invalid request path.");
  assert.equal(server.connections(), 0);
});

test("a data-channel request for /media with a query is answered 400 and never reaches the local server", async (t) => {
  const server = await startLoopbackServer();
  t.after(() => server.close());
  const channel = openChannel(t, server);

  const request = requestOf({ path: "/media?url=x" });
  channel.message(JSON.stringify(request));
  await until(ended(channel, request.id), "the answer to /media");
  await settle(5);

  assertRefused(channel, request.id, 400, "Invalid request path.");
  assert.equal(server.connections(), 0);
});

test("an answer whose body breaks off half-way ends in a cancellation and no done frame", async (t) => {
  const server = await startLoopbackServer(cutOffAfter(1000, 5000));
  t.after(() => server.close());
  const channel = openChannel(t, server);

  const request = requestOf({ path: "/stream" });
  channel.message(JSON.stringify(request));
  await until(ended(channel, request.id), "the end of the cut-off answer");
  await settle(5);

  const control = channel.about(request.id);
  assert.deepEqual(control.map(({ type }) => type), ["http.response", "http.cancel"]);
  assert.equal(control[0].data.status, 200);
  const frames = channel.framesOf(request.id);
  assert.equal(frames.some((frame) => frame.done), false, "a done frame was sent for a cut-off body");
  assert.equal(frames.reduce((sum, frame) => sum + frame.payload.length, 0), 1000);
});

test("an allowed data-channel request reaches the local server with its host and request id, and completes", async (t) => {
  const server = await startLoopbackServer((_request, res) => res.end("ok"));
  t.after(() => server.close());
  const channel = openChannel(t, server);

  const request = requestOf({ path: "/api/sources", query: "a=1", headers: { host: "viewer.example.test" } });
  channel.message(JSON.stringify(request));
  await until(ended(channel, request.id), "the answer to /api/sources");

  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].url, "/api/sources?a=1");
  assert.equal(server.requests[0].headers.host, `127.0.0.1:${server.port}`);
  assert.equal(server.requests[0].headers["x-ttv-forwarded-request-id"], request.id);
  assert.deepEqual(channel.about(request.id).map(({ type, data }) => [type, data.status]), [["http.response", 200]]);
  const frames = channel.framesOf(request.id);
  assert.equal(frames.at(-1).done, true);
  assert.equal(Buffer.concat(frames.map((frame) => frame.payload)).toString("utf8"), "ok");
});

const captureToken = Buffer.alloc(32, 75).toString("base64url");
const captureRequest = { capture: "6d55e226-f34b-4dd7-b2a7-f6287ffeebff", checkpoint: "50325dd2-fc14-4a63-84e8-66f391b42774", page: "page-a", phase: "start" };
const captureReceipt = { ...captureRequest, worker: { owner: "worker-checkpoint-a", sequence: 17, epoch: "1798811243.5" }, proxy: { owner: "proxy-checkpoint-a", sequence: 31, epoch: "1798811230.25" } };
const captureHeaders = {
  "x-ttv-actual-context": JSON.stringify({ page: "page-a", action: "frame-a", revision: 1, consumer: VIEWER.slice("/viewers/".length), seekId: "seek-a", request: "request-a" }),
  "x-ttv-opening-generation": "0"
};

async function captureBridge(t) {
  const { default: Fastify } = await import("fastify");
  const { answersProblems } = await import("./helpers/problem-answers.js");
  const { SourceWaitTrace } = await import("../../utils/wait-trace.js");
  const { installTraceCheckpointRoute } = await import("../../routes/api/trace-checkpoint/post.js");
  const rows = [], forwarded = [], calls = [], logs = [];
  const logger = { info: line => logs.push(line), warn: line => logs.push(line), error: line => logs.push(line) };
  const app = Fastify({ logger: { level: "trace", stream: { write: line => logs.push(line) } } });
  t.after(() => app.close());
  await answersProblems(app);
  const trace = new SourceWaitTrace({ incarnation: "proxy-checkpoint-a", emit: row => rows.push(row) });
  t.after(() => trace.close());
  trace.install(app);
  await installTraceCheckpointRoute(app, { traceCaptureControl: {
    async checkpoint(body) {
      calls.push(body);
      return body.token === captureToken ? captureReceipt : undefined;
    }
  } });
  app.get("/api/sources", () => ({ normal: true }));
  await app.ready();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, "http://127.0.0.1:9090");
    forwarded.push(target.pathname);
    const answer = await app.inject({ method: options.method, url: target.pathname + target.search,
      headers: Object.fromEntries(options.headers), payload: options.body });
    return new Response(answer.body, { status: answer.statusCode, headers: answer.headers });
  });
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1", bodyRoom: roomFor(), logger, openingTrace: trace.openingTrace });
  const channel = new FakeChannel("proxy-control");
  handler.handleChannel("checkpoint-peer", channel);
  t.after(() => channel.close());
  const send = async (data, body) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const event = requestOf({ ...data, bodyBytes: payload.length });
    channel.message(JSON.stringify(event));
    if (payload.length) {
      const wire = Buffer.from(event.id, "ascii");
      channel.message(Buffer.concat([Buffer.from([1, wire.length]), wire, payload]));
    }
    await until(ended(channel, event.id), "finished checkpoint transport answer");
    const result = channel.about(event.id)[0];
    const response = Buffer.concat(channel.framesOf(event.id).map(frame => frame.payload)).toString("utf8");
    return { status: result.data.status, response, wire: event.id };
  };
  return { rows, forwarded, calls, logs, trace, send };
}

const checkpointRequestOf = headers => ({ method: "POST", path: "/api/trace-checkpoint", headers: { "content-type": "application/json", ...headers } });
const checkpointBody = token => ({ token, request: captureRequest });

for (const [kind, headers] of [
  ["valid", captureHeaders],
  ["malformed", { "x-ttv-actual-context": captureToken, "x-ttv-opening-generation": "bad" }],
  ["mixed case", { "X-TtV-Actual-Context": captureHeaders["x-ttv-actual-context"], "X-TtV-Opening-Generation": "0" }],
  ["duplicate spelling", { ...captureHeaders, "X-TTV-ACTUAL-CONTEXT": captureToken, "X-TTV-OPENING-GENERATION": "0" }],
  ["generation alone", { "X-TTV-OPENING-GENERATION": "0" }],
  ["legacy trace", { "X-TTV-WAIT-TRACE": "page-a", "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "0" }]
]) {
  test(`checkpoint data-channel guard denies ${kind} trace metadata before native observation or forwarding`, { timeout: 5000 }, async t => {
    const s = await captureBridge(t);
    const answer = await s.send(checkpointRequestOf(headers), checkpointBody(captureToken));
    assert.equal(s.rows.length, 0, "no trace intake, delivery or loss can be created");
    assert.equal(s.trace.sources.size, 0);
    assert.deepEqual(s.forwarded, [], "refused before loopback transport");
    assert.deepEqual(s.calls, [], "no operator credential can be presented");
    assert.ok(answer.status >= 400 && answer.status < 500);
    assert.equal(answer.response.includes(captureToken), false);
    assert.equal(s.logs.join("").includes(captureToken), false);
  });
}

test("checkpoint clean data-channel request still reaches authenticated route, and ordinary HTTP remains traced", { timeout: 5000 }, async t => {
  const s = await captureBridge(t);
  const allowed = await s.send(checkpointRequestOf({}), checkpointBody(captureToken));
  assert.equal(allowed.status, 200);
  assert.deepEqual(JSON.parse(allowed.response), captureReceipt);
  assert.deepEqual(s.calls, [checkpointBody(captureToken)]);
  const denied = await s.send(checkpointRequestOf({}), checkpointBody(Buffer.alloc(32, 76).toString("base64url")));
  assert.equal(denied.status, 404);
  assert.deepEqual(s.forwarded, ["/api/trace-checkpoint", "/api/trace-checkpoint"]);
  assert.deepEqual(s.rows, []);
  const ordinary = await s.send({ path: "/api/sources", headers: captureHeaders });
  assert.equal(ordinary.status, 200);
  assert.deepEqual(JSON.parse(ordinary.response), { normal: true });
  assert.ok(s.rows.some(row => row.event === "delivery-edge" && row.wire === ordinary.wire), "ordinary native HTTP delivery remains observable");
  assert.equal(s.logs.join("").includes(captureToken), false);
});
