/**
 * @file A viewer's `tunnel-unseen` on a data channel reaches the tunnel client as
 * a hint, and replacing the tunnel leaves the channel and its request alone
 * (torrent-tv/meta#541, AC-6, AC-7 and AC-8 of the proxy change
 * `reconnect-dead-tunnel`).
 *
 * The data-channel handler is the real one with a fake channel, as in
 * `data-channel-viewer-lifecycle.test.js`. Where the tunnel matters it is wired
 * to the real tunnel client the way `bin/cli.js` wires it
 * (`onTunnelUnseen: (tag) => client.verify(tag)`), against a real `ws` registry
 * on 127.0.0.1 and a clock the check moves. No peer connection, proxy server or
 * torrent exists: the local HTTP server is a synthetic route on 127.0.0.1.
 */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { startBench } from "./helpers/tunnel-bench.js";
import { until } from "./helpers/wait.js";

/** A backstop only: a check that never gets its event fails here and names what it waited for. */
const BOUND = 10_000;

class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.frames = [];
    this.closeNotices = 0;
  }

  getLabel() { return this.label; }

  onMessage(callback) { this.message = callback; }

  onClosed(callback) {
    this.closed = () => { this.closeNotices += 1; callback(); };
  }

  onError() {}

  bufferedAmount() { return 0; }

  setBufferedAmountLowThreshold() {}

  onBufferedAmountLow() {}

  sendMessage(message) { this.messages.push(JSON.parse(message)); }

  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }

  close() { this.closed?.(); }
}

/** A handler that hands every hint to `onTunnelUnseen`, with one open channel under `sessionId`. */
function openChannel(onTunnelUnseen, sessionId = "abcdefgh-session") {
  const handler = createDataChannelHandler({ proxyPort: 9090, onLog: () => {}, onTunnelUnseen });
  const channel = new FakeDataChannel("proxy-control");
  handler.handleChannel(sessionId, channel);
  return { handler, channel };
}

const hint = JSON.stringify({ type: "tunnel-unseen" });

test("a tunnel-unseen message calls the callback with the session tag and nothing else, and is answered by no message", { todo: "AC-6", timeout: BOUND }, (t) => {
  const calls = [];
  const { channel } = openChannel((...args) => { calls.push(args); });
  t.after(() => channel.close());

  channel.message(hint);

  assert.deepEqual(calls, [["abcdefgh"]]);
  assert.deepEqual(channel.messages, []);
  assert.deepEqual(channel.frames, []);
});

test("only a message whose type is exactly tunnel-unseen is a hint, whatever else it carries; every other message is ignored as before", { todo: "AC-7", timeout: BOUND }, (t) => {
  const calls = [];
  const { channel } = openChannel((...args) => { calls.push(args); });
  t.after(() => channel.close());

  channel.message(JSON.stringify({ type: "tunnel-unseen", consumerId: "viewer-1", anything: { deep: [1, 2, 3] } }));
  channel.message(JSON.stringify({ type: ["tunnel-unseen"] }));
  channel.message(JSON.stringify({ type: "Tunnel-Unseen" }));
  channel.message(JSON.stringify({ type: 7 }));
  channel.message(JSON.stringify("tunnel-unseen"));
  channel.message(JSON.stringify({ type: "tunnel-seen" }));
  channel.message("tunnel-unseen");
  channel.message(hint);

  assert.deepEqual(calls, [["abcdefgh"], ["abcdefgh"]]);
  assert.deepEqual(channel.messages, []);
});

test("a thousand hints from a thousand channels are all handed on, make no viewer present or gone, and are answered by no message", { todo: "AC-7", timeout: BOUND }, () => {
  const calls = [];
  const present = [];
  const gone = [];
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    onLog: () => {},
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerPresent: (consumerId) => { present.push(consumerId); },
    onViewerGone: (consumerId, reason) => { gone.push({ consumerId, reason }); },
    onTunnelUnseen: (...args) => { calls.push(args); }
  });
  const channels = [];
  for (let session = 0; session < 1_000; session += 1) {
    const channel = new FakeDataChannel("proxy-control");
    handler.handleChannel(`${String(session).padStart(8, "0")}-session`, channel);
    channel.message(hint);
    channels.push(channel);
  }
  for (const channel of channels) {
    channel.close();
  }

  assert.equal(calls.length, 1_000);
  assert.deepEqual(calls[999], ["00000999"]);
  assert.deepEqual(present, []);
  assert.deepEqual(gone, []);
  assert.equal(channels.every((channel) => channel.messages.length === 0 && channel.frames.length === 0), true);
});

test("a viewer's hint on a data channel starts a ping on the tunnel at once, with the session tag in the log", { todo: "AC-6", timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, replyMs: 12 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  const { channel } = openChannel((tag) => bench.client.verify(tag));
  t.after(() => channel.close());

  channel.message(hint);
  await bench.pinged(first, 1);
  await bench.echoed(first, 1);

  assert.equal(bench.accepted.length, 1);
  assert.deepEqual(
    bench.linesMatching(/^Tunnel: a viewer says/),
    ["Tunnel: a viewer says the server does not list this proxy (session abcdefgh); pinging now"]
  );
});

test("a viewer's hint on a data channel that the server does not answer replaces the tunnel after the deadline, before the next keepalive", { todo: "AC-6", timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  const { channel } = openChannel((tag) => bench.client.verify(tag));
  t.after(() => channel.close());

  channel.message(hint);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(first.pings, 1, "a keepalive ping was needed: the hint did not start one");
  assert.equal(bench.clock.now() < 40 + 30_000, true);
  assert.deepEqual(bench.events, ["accept:0", "accept:1", "close:0:1006"]);
});

test("replacing the tunnel leaves an open data channel, its in-flight request and its viewer untouched", { todo: "AC-8", timeout: BOUND }, async (t) => {
  // A synthetic local route that holds its response until the check has replaced the tunnel.
  let arrived;
  const requested = new Promise((resolve) => { arrived = resolve; });
  const route = createServer((_request, response) => { arrived(response); });
  await new Promise((resolve) => { route.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    route.closeAllConnections();
    await new Promise((resolve) => { route.close(resolve); });
  });
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  const present = [];
  const gone = [];
  const handler = createDataChannelHandler({
    proxyPort: route.address().port,
    onLog: () => {},
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerPresent: (consumerId) => { present.push(consumerId); },
    onViewerGone: (consumerId, reason) => { gone.push({ consumerId, reason }); },
    onTunnelUnseen: (tag) => bench.client.verify(tag)
  });
  const channel = new FakeDataChannel("proxy");
  handler.handleChannel("viewer-session", channel);
  channel.message(JSON.stringify({ type: "viewer", consumerId: "viewer-1" }));
  channel.message(JSON.stringify({ type: "request", requestId: "held", method: "GET", path: "/healthz" }));
  const response = await requested;

  channel.message(hint);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(channel.closeNotices, 0, "the channel was closed by the replacement");
  assert.deepEqual(gone, [], "the viewer was released by the replacement");
  response.writeHead(200, { "content-type": "text/plain" });
  response.end("held-media");
  await until(() => channel.frames.some((frame) => (frame[0] & 1) === 1), "the end of the held request's answer");

  assert.equal(channel.messages.find((message) => message.requestId === "held" && message.type === "response-start")?.status, 200);
  assert.deepEqual(present, ["viewer-1"]);
  assert.deepEqual(gone, []);
  channel.close();
  assert.deepEqual(gone, [{ consumerId: "viewer-1", reason: "the connection closed" }], "the viewer was not tracked on the channel through the replacement");
});
