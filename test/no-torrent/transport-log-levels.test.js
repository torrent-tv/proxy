import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { createTunnelClient } from "../../services/transport/tunnel-client.js";

// The same bound used by tunnel-identity.test.js for a loopback exchange.
const LOOPBACK_TIMEOUT_MS = 3_000;

function captureLogs(onLine = () => {}) {
  const lines = [];
  const atLevel = (level) => (message) => {
    lines.push({ level, message });
    onLine(message);
  };
  const logger = { info: atLevel("info"), warn: atLevel("warn"), error: atLevel("error") };
  return { lines, options: { logger } };
}

function assertFailureLevel(lines, pattern) {
  const levels = lines.filter(({ message }) => pattern.test(message)).map(({ level }) => level);
  assert.equal(levels.length, 1, `expected one line matching ${pattern}`);
  assert.match(levels[0], /^(warn|error)$/);
}

test("a rejected tunnel handshake is logged at warn or error", {
  timeout: LOOPBACK_TIMEOUT_MS
}, async (t) => {
  // A local HTTP server rejects the upgrade. There is no remote registry.
  const server = createServer((_request, reply) => reply.writeHead(403).end());
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  let client;
  t.after(async () => {
    await client?.disconnect();
    await new Promise((resolve) => server.close(resolve));
  });
  await listening;

  const pattern = /Tunnel WebSocket error:.*403/;
  const { promise: reported, resolve: report } = Promise.withResolvers();
  const { lines, options } = captureLogs((message) => {
    if (pattern.test(message)) report();
  });
  client = createTunnelClient({
    serverUrl: `http://127.0.0.1:${server.address().port}`,
    proxyId: "test-proxy",
    token: "test-token",
    ...options
  });
  client.connect();
  await reported;
  assertFailureLevel(lines, pattern);
});

function attachChannel(t, options, onSend = () => {}, onBinary = () => {}) {
  let onError;
  let onClosed;
  let onMessage;
  const channel = {
    getLabel: () => "proxy",
    onMessage(callback) { onMessage = callback; },
    onClosed(callback) { onClosed = callback; },
    onError(callback) { onError = callback; },
    sendMessage(message) { onSend(JSON.parse(message)); },
    sendMessageBinary: onBinary
  };
  const handler = createDataChannelHandler(options);
  handler.handleChannel("log-test", channel);
  t.after(() => onClosed());
  return {
    fail: (error) => onError(error),
    receive: (message) => onMessage(JSON.stringify(message))
  };
}

test("a data-channel error is logged at warn or error", (t) => {
  const { lines, options } = captureLogs();
  const channel = attachChannel(t, options);
  channel.fail("fixture transport failure");
  assertFailureLevel(lines, /channel error: fixture transport failure/);
});

async function openPendingResponse(t) {
  const { promise: reading, resolve: startRead } = Promise.withResolvers();
  const { promise: body, reject: failBody } = Promise.withResolvers();
  const { promise: released, resolve: releaseLock } = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async () => ({
    status: 200,
    headers: new Headers(),
    body: {
      getReader: () => ({
        read() {
          startRead();
          return body;
        },
        async cancel() {},
        releaseLock
      })
    }
  }));
  const requestId = "body-logs";
  const path = "/api/video-response";
  const messages = [];
  const { lines, options } = captureLogs();
  const channel = attachChannel(t, options, (message) => messages.push(message));
  channel.receive({ type: "request", requestId, method: "GET", path });
  await reading;
  assert.equal(messages[0]?.type, "response-start");
  assert.equal(messages[0]?.requestId, requestId);
  return {
    requestId, path, messages, lines, released, failBody,
    cancel: () => channel.receive({ type: "request-cancel", requestId })
  };
}

test("a body transfer failure after response headers is logged with its request context", {
  timeout: LOOPBACK_TIMEOUT_MS
}, async (t) => {
  const { requestId, path, messages, lines, released, failBody } = await openPendingResponse(t);
  const error = "fixture upstream body read failed";
  failBody(new Error(error));
  await released;
  assert.deepEqual(messages.slice(1), [{ type: "response-error", requestId, error }]);
  const failures = lines.filter(({ message }) => message.includes(error));
  assert.equal(failures.length, 1, "the failed body transfer is logged once");
  assert.match(failures[0].level, /^(warn|error)$/);
  assert.ok(failures[0].message.includes(path));
  assert.ok(failures[0].message.includes(requestId));
});

test("viewer cancellation during a body read produces no transport failure", {
  timeout: LOOPBACK_TIMEOUT_MS
}, async (t) => {
  const { messages, lines, released, failBody, cancel } = await openPendingResponse(t);
  cancel();
  failBody(new Error("fixture cancelled body read"));
  await released;
  assert.equal(messages.some(({ type }) => type === "response-error"), false);
  assert.deepEqual(lines.filter(({ level }) => level === "warn" || level === "error"), []);
});

for (const { label, hasBody, final } of [
  { label: "a body frame", hasBody: true, final: false },
  { label: "the final frame after a body", hasBody: true, final: true },
  { label: "the final frame without a body", hasBody: false, final: true }
]) {
  test(`failure to send ${label} is reported as a failed transfer`, {
    timeout: LOOPBACK_TIMEOUT_MS
  }, async (t) => {
    const requestId = "failed-send";
    const path = "/api/video-response";
    const error = "fixture frame send failed";
    const messages = [];
    const { lines, options } = captureLogs();
    const { promise: settled, resolve: settle } = Promise.withResolvers();
    const reads = [{ value: Buffer.from("body"), done: false }, { done: true }];
    t.mock.method(globalThis, "fetch", async () => ({
      status: 200,
      headers: new Headers(),
      body: hasBody ? { getReader: () => ({ read: async () => reads.shift(), releaseLock: settle }) } : null
    }));
    const channel = attachChannel(t, options, (message) => messages.push(message), (frame) => {
      if (Boolean(frame[0] & 1) !== final) return;
      if (!hasBody) settle();
      throw new Error(error);
    });

    channel.receive({ type: "request", requestId, method: "GET", path });
    await settled;
    assert.deepEqual(messages.map(({ type }) => type), ["response-start", "response-error"]);
    assert.equal(messages[1].requestId, requestId);
    const failures = lines.filter(({ level }) => level === "warn" || level === "error");
    assert.equal(failures.length, 1);
    for (const context of [path, requestId, error]) assert.ok(failures[0].message.includes(context));
    assert.equal(lines.some(({ message }) => message.includes(`[net-debug] sent ${path}`)), false);
  });
}

test("a failed loopback request before headers logs its escaped context on one line", {
  timeout: LOOPBACK_TIMEOUT_MS
}, async (t) => {
  const method = "POST\rmethod-context";
  const path = "/api/preheaders-path\tpath-tail";
  const query = "preheaders-query=hello\u2028query-tail";
  const requestId = "preheaders-id\nrequest-tail";
  const error = "fixture loopback failed\u001bmessage-tail";
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error(error); });
  const { promise: replied, resolve: reply } = Promise.withResolvers();
  const { lines, options } = captureLogs();
  const channel = attachChannel(t, options, reply);
  channel.receive({ type: "request", method, path, query, requestId });

  assert.deepEqual(await replied, { type: "response-error", requestId, error });
  assert.equal(fetch.mock.callCount(), 1);
  const failures = lines.filter(({ level }) => level === "warn" || level === "error");
  assert.equal(failures.length, 1);
  for (const context of [method, path, query, requestId, error]) {
    for (const part of context.split(/[\p{Cc}\p{Zl}\p{Zp}]/u)) {
      assert.ok(failures[0].message.includes(part));
    }
  }
  for (const { message } of lines) assert.doesNotMatch(message, /[\p{Cc}\p{Zl}\p{Zp}]/u);
});

test("stopping a tunnel while its socket is connecting does not log a failure", {
  timeout: LOOPBACK_TIMEOUT_MS
}, async (t) => {
  const server = createServer();
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await listening;
  const { lines, options } = captureLogs();
  const client = createTunnelClient({
    serverUrl: `http://127.0.0.1:${server.address().port}`,
    proxyId: "test-proxy",
    token: "test-token",
    ...options
  });
  client.connect();
  await client.disconnect();

  assert.ok(lines.some(({ message }) => message.includes("this proxy is stopping")));
  assert.deepEqual(lines.filter(({ level }) => level === "warn" || level === "error"), []);
});

test("opening a data channel is logged at info", (t) => {
  const { lines, options } = captureLogs();
  attachChannel(t, options);
  assert.deepEqual(lines.filter(({ message }) => message.includes("channel open")), [
    { level: "info", message: "[dc] Session log-test: channel open" }
  ]);
});
