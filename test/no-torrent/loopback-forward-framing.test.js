/**
 * @file The proxy states the framing of a relayed call itself, and its host and request id have its own values
 * (torrent-tv/meta#591, OpenSpec change `relayed-call-framing`, spec `loopback-forward`).
 *
 * The local server is a stand-in on 127.0.0.1 at a free port and the data channel is a fake; no peer connection, no
 * proxy route and no torrent is started. Every wait for a call is bounded, so a call that stays pending fails.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { forwardToLoopback } from "../../services/transport/loopback-forward.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf, typeOf } from "./helpers/contract-events.js";
import { startLoopbackServer } from "./helpers/loopback-server.js";
import { until, within } from "./helpers/wait.js";

/** A bound short enough that a call that stays pending fails the test quickly. */
const LIMIT_MS = 3_000;
/** A backstop only. */
const BOUND = 20_000;
const BODY = JSON.stringify({ fileIndex: 3 });

/** Forwards one request with `headers` to a stand-in server, and gives the status and what the server read. */
async function relay(t, { method = "POST", headers, body = method === "POST" ? BODY : null, ...rest } = {}) {
  const server = await startLoopbackServer();
  t.after(() => server.close());
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await within(forwardToLoopback({
    port: server.port, requestId: "req-1", method, path: "/api/sources", query: "", headers, body,
    signal: controller.signal, ...rest
  }), LIMIT_MS, "the answer of the local server");
  await within(response.arrayBuffer(), LIMIT_MS, "the body of the answer");
  assert.equal(server.requests.length, 1);
  return { server, status: response.status, received: server.requests[0] };
}

/** Asserts that the local server read the whole body, framed by its true length. */
function assertWholeBody(received, body = BODY) {
  assert.equal(received.body.toString("utf8"), body);
  assert.equal(received.headers["content-length"], String(Buffer.byteLength(body)));
  assert.equal(received.headers["transfer-encoding"], undefined);
}

// A stated length that is not the body's.

const STATED_LENGTHS = [
  ["smaller than its body", "Content-Length", "3"],
  ["larger than its body", "content-length", String(BODY.length + 40)],
  ["that is no number", "CONTENT-LENGTH", "many"]
];

for (const [what, name, value] of STATED_LENGTHS) {
  test(`a relayed POST that states a length ${what} reaches the local server whole, with its true length`,
    { timeout: BOUND }, async (t) => {
      const { status, received } = await relay(t, { headers: { [name]: value } });
      assert.equal(status, 200);
      assertWholeBody(received);
    });
}

test("a relayed POST that states a length in two spellings reaches the local server with its true length only",
  { timeout: BOUND }, async (t) => {
    const { status, received } = await relay(t, { headers: { "content-length": "3", "Content-Length": "4" } });
    assert.equal(status, 200);
    assertWholeBody(received);
  });

test("a relayed GET that states a length is answered and reaches the local server without a length or a body",
  { timeout: BOUND }, async (t) => {
    const { status, received } = await relay(t, { method: "GET", headers: { "Content-Length": "5" } });
    assert.equal(status, 200);
    assert.equal(received.headers["content-length"], undefined);
    assert.equal(received.body.length, 0);
  });

/** A data channel that keeps what the page is told. */
class FakeChannel {
  constructor() {
    this.messages = [];
    this.frames = [];
  }

  getLabel() { return "proxy"; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow() {}
  sendMessage(text) { this.messages.push(JSON.parse(text)); }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }
  close() { this.closed?.(); this.closed = null; }
}

for (const [what, length] of [["smaller", "3"], ["larger", String(BODY.length + 40)]]) {
  test(`the answer to a relayed POST that states a ${what} length than its body reaches the page`,
    { timeout: BOUND }, async (t) => {
      const server = await startLoopbackServer((_request, res) => res.end("stored"));
      t.after(() => server.close());
      const handler = createDataChannelHandler({ proxyPort: server.port, proxyId: "p1", bodyRoom: roomFor() });
      const channel = new FakeChannel();
      handler.handleChannel("abcdefgh-session", channel);
      t.after(() => channel.close());
      const request = eventOf("http.request", `/viewers/${randomUUID()}`, {
        method: "POST", path: "/api/sources", query: "", headers: { "content-length": length }, bodyBytes: BODY.length
      });
      channel.message(JSON.stringify(request));
      channel.message(frameOf(request.id, Buffer.from(BODY), 1));
      const frames = () => channel.frames.filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === request.id);
      await until(() => frames().some((frame) => (frame[0] & 1) === 1), "the end of the answer", { limitMs: LIMIT_MS });
      const statuses = channel.messages
        .filter((message) => typeOf(message) === "http.response" && message.causationid === request.id)
        .map((message) => message.data.status);
      assert.deepEqual(statuses, [200]);
      assert.equal(frames().map((frame) => frame.toString("utf8", 2 + frame[1])).join(""), "stored");
      assert.equal(server.requests[0].body.toString("utf8"), BODY);
    });
}

// Headers about a connection, a transfer or a continuation. `name` is the lower-case name the server would see.

const ABOUT_THE_HOP = [
  ["Proxy-Connection", "keep-alive"],
  ["KEEP-ALIVE", "timeout=5"],
  ["Te", "trailers"],
  ["Transfer-Encoding", "chunked"],
  ["Upgrade", "websocket"],
  ["Trailer", "x-checksum"],
  ["Expect", "100-continue"]
];

for (const [name, value] of ABOUT_THE_HOP) {
  test(`a relayed request that states ${name} is answered as if it had not stated it`,
    { timeout: BOUND }, async (t) => {
      const { status, received } = await relay(t, { headers: { [name]: value } });
      assert.equal(status, 200);
      assert.equal(received.headers[name.toLowerCase()], undefined);
      assertWholeBody(received);
    });
}

test("a relayed request's Connection does not decide the local connection",
  { timeout: BOUND }, async (t) => {
    const { status, received } = await relay(t, { headers: { Connection: "close" } });
    assert.equal(status, 200);
    assert.notEqual(received.headers.connection, "close");
    assertWholeBody(received);
  });

// Listed names.

test("a header that Connection names does not reach the local server", { timeout: BOUND }, async (t) => {
  const { status, received } = await relay(t, { headers: { Connection: "x-a", "x-a": "1", "x-kept": "2" } });
  assert.equal(status, 200);
  assert.equal(received.headers["x-a"], undefined);
  assert.notEqual(received.headers.connection, "x-a");
  assert.equal(received.headers["x-kept"], "2");
});

test("every name of a Connection list is left out, whatever its spaces and letter case",
  { timeout: BOUND }, async (t) => {
    const { status, received } = await relay(t, {
      headers: { CONNECTION: " close , X-A,x-b ", "x-a": "1", "X-B": "2", "x-c": "3" }
    });
    assert.equal(status, 200);
    assert.deepEqual(["x-a", "x-b", "x-c"].map((name) => received.headers[name]), [undefined, undefined, "3"]);
  });

test("the names of two spellings of Connection are all left out", { timeout: BOUND }, async (t) => {
  const { status, received } = await relay(t, {
    headers: { connection: "x-a", Connection: "x-b", "x-a": "1", "x-b": "2" }
  });
  assert.equal(status, 200);
  assert.deepEqual(["x-a", "x-b"].map((name) => received.headers[name]), [undefined, undefined]);
});

test("a Content-Type that Connection names is left out", { timeout: BOUND }, async (t) => {
  const { status, received } = await relay(t, {
    headers: { Connection: "Content-Type", "Content-Type": "application/json" }
  });
  assert.equal(status, 200);
  assert.equal(received.headers["content-type"], undefined);
});

test("the proxy's host and request id are there when Connection names them",
  { timeout: BOUND }, async (t) => {
    const { server, status, received } = await relay(t, {
      headers: { Connection: "host, x-ttv-forwarded-request-id" }
    });
    assert.equal(status, 200);
    assert.equal(received.headers.host, `127.0.0.1:${server.port}`);
    assert.equal(received.headers["x-ttv-forwarded-request-id"], "req-1");
  });

// The proxy's own names in another spelling.

const OWN_ID_NAMES = [
  ["the request id's name in other letter case", { "X-TTV-Forwarded-Request-Id": "other" }],
  ["the request id's name in two spellings",
    { "x-ttv-forwarded-request-id": "a", "X-Ttv-Forwarded-Request-ID": "b" }],
];

const OWN_HOST_NAMES = [
  ["the host's name in other letter case", { Host: "viewer.example.test" }],
  ["the host's name in two spellings", { host: "viewer.example.test", HOST: "other.example.test" }]
];

/** Asserts that the local server gets the proxy's host and request id whatever `headers` state. */
async function assertOwnValues(t, headers) {
  const { server, status, received } = await relay(t, { headers });
  assert.equal(status, 200);
  assert.equal(received.headers.host, `127.0.0.1:${server.port}`);
  assert.equal(received.headers["x-ttv-forwarded-request-id"], "req-1");
}

for (const [what, headers] of OWN_ID_NAMES) {
  test(`with ${what} stated by the page, the local server gets the proxy's values only`,
    { timeout: BOUND }, (t) => assertOwnValues(t, headers));
}

for (const [what, headers] of OWN_HOST_NAMES) {
  test(`with ${what} stated by the page, the local server gets the proxy's values only`,
    { timeout: BOUND }, (t) => assertOwnValues(t, headers));
}

test("the caller is told of the connection when the page spells the request id's name in other letter case",
  { timeout: BOUND }, async (t) => {
    const told = [];
    await relay(t, {
      headers: { "X-TTV-Forwarded-Request-Id": "other" }, onConnection: (bytesBefore) => told.push(bytesBefore)
    });
    assert.deepEqual(told, [0]);
  });

// Headers about the request.

test("headers about the request reach the local server unchanged", { timeout: BOUND }, async (t) => {
  const headers = {
    "Content-Type": "application/json",
    Range: "bytes=0-99",
    "x-ttv-wait-trace": "{\"id\":\"a, b\"}",
    "X-Client-Session": "session-1",
    "x-content-length-hint": "7",
    "x-te": "1",
    "x-upgrade-id": "2"
  };
  const { status, received } = await relay(t, { headers });
  assert.equal(status, 200);
  for (const [name, value] of Object.entries(headers)) assert.equal(received.headers[name.toLowerCase()], value, name);
  assertWholeBody(received);
});

test("a relayed request without headers reaches the local server with the proxy's host and request id",
  { timeout: BOUND }, async (t) => {
    const { server, status, received } = await relay(t, { headers: undefined });
    assert.equal(status, 200);
    assert.equal(received.headers.host, `127.0.0.1:${server.port}`);
    assert.equal(received.headers["x-ttv-forwarded-request-id"], "req-1");
    assertWholeBody(received);
  });
