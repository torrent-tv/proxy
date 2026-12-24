/**
 * @file What the data channel forwards to the proxy's own HTTP server, and what
 * the browser is told when it does not (torrent-tv/meta#281).
 *
 * A request from the browser becomes a call to 127.0.0.1, where some routes
 * trust the caller. Paths outside the browser's route set and bodies over the
 * cap never reach the local server; the browser gets a status with a problem body
 * (torrent-tv/meta#574). An answer that breaks off half-way is cancelled, never complete:
 * a done frame would make a cut-off segment look whole.
 *
 * The channel is a fake and the local server a stand-in on 127.0.0.1 at a free
 * port; no peer connection, no proxy route and no torrent is started.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { cutOffAfter, startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, until as untilWithin } from "./helpers/wait.js";

/** A bound short enough that a missing behaviour fails the test quickly. */
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });

const MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024;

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
  const handler = createDataChannelHandler({ proxyPort: server.port, proxyId: "p1" });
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

test("a body announced one byte over the cap is answered 413 and never reaches the local server", async (t) => {
  const server = await startLoopbackServer();
  t.after(() => server.close());
  const channel = openChannel(t, server);

  const request = requestOf({ method: "POST", path: "/api/x", headers: { "content-type": "text/plain" }, bodyBytes: MAX_REQUEST_BODY_BYTES + 1 });
  channel.message(JSON.stringify(request));
  await until(ended(channel, request.id), "the answer to the oversized body");
  await settle(5);

  assertRefused(channel, request.id, 413, "Request body too large.");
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
