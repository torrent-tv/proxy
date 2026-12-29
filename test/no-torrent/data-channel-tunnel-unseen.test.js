/**
 * @file A viewer's `link.tunnel-unseen` on a data channel reaches the tunnel client as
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
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { KEEPALIVE_MS, startBench } from "./helpers/tunnel-bench.js";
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
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1", onTunnelUnseen });
  const channel = new FakeDataChannel("proxy-control");
  handler.handleChannel(sessionId, channel);
  return { handler, channel };
}

const VIEWER = `/viewers/${randomUUID()}`;
const hint = JSON.stringify(eventOf("link.tunnel-unseen", VIEWER));

test("a link.tunnel-unseen event calls the callback with the session tag and nothing else, and is answered by no message", { timeout: BOUND }, (t) => {
  const calls = [];
  const { channel } = openChannel((...args) => { calls.push(args); });
  t.after(() => channel.close());

  channel.message(hint);

  assert.deepEqual(calls, [["abcdefgh"]]);
  assert.deepEqual(channel.messages, []);
  assert.deepEqual(channel.frames, []);
});

test("only a valid link.tunnel-unseen event is a hint; its old form, one that carries something and every other message start nothing", { timeout: BOUND }, (t) => {
  const calls = [];
  const { channel } = openChannel((...args) => { calls.push(args); });
  t.after(() => channel.close());

  channel.message(JSON.stringify(eventOf("link.tunnel-unseen", VIEWER, { consumerId: "viewer-1" })));
  channel.message(JSON.stringify({ type: "tunnel-unseen" }));
  channel.message(JSON.stringify({ type: ["tunnel-unseen"] }));
  channel.message(JSON.stringify(eventOf("Link.Tunnel-Unseen", VIEWER)));
  channel.message(JSON.stringify({ type: 7 }));
  channel.message(JSON.stringify("tunnel-unseen"));
  channel.message(JSON.stringify(eventOf("link.tunnel-seen", VIEWER)));
  channel.message("tunnel-unseen");
  assert.deepEqual(calls, []);

  channel.message(hint);
  assert.deepEqual(calls, [["abcdefgh"]]);
  assert.deepEqual(channel.messages, []);
});

test("a thousand hints from a thousand channels are all handed on and answered by no message, and their viewer is gone with the last of the channels (AC 3.2)", { timeout: BOUND }, () => {
  const calls = [];
  const present = [];
  const gone = [];
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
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
  const viewerId = VIEWER.slice("/viewers/".length);
  assert.deepEqual(present, channels.map(() => viewerId));
  assert.deepEqual(gone, [{ consumerId: viewerId, reason: "the connection closed" }]);
  assert.equal(channels.every((channel) => channel.messages.length === 0 && channel.frames.length === 0), true);
});

test("a viewer's hint on a data channel starts a ping on the tunnel at once, with the session tag in the log", { timeout: BOUND }, async (t) => {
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

test("a viewer's hint on a data channel that the server does not answer replaces the tunnel one keepalive interval after the hint, the deadline of a first ping", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  const { channel } = openChannel((tag) => bench.client.verify(tag));
  t.after(() => channel.close());

  channel.message(hint);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(first.pings, 1, "a keepalive ping was needed: the hint did not start one");
  assert.deepEqual(bench.events, ["accept:0", "accept:1", "close:0:1006"]);
});

test("replacing the tunnel leaves an open data channel, its in-flight request and its viewer untouched", { timeout: BOUND }, async (t) => {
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
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerPresent: (consumerId) => { present.push(consumerId); },
    onViewerGone: (consumerId, reason) => { gone.push({ consumerId, reason }); },
    onTunnelUnseen: (tag) => bench.client.verify(tag)
  });
  const channel = new FakeDataChannel("proxy");
  handler.handleChannel("viewer-session", channel);
  const held = eventOf("http.request", VIEWER, { method: "GET", path: "/healthz", query: "", headers: {}, bodyBytes: 0 });
  channel.message(JSON.stringify(held));
  const response = await requested;

  channel.message(hint);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(channel.closeNotices, 0, "the channel was closed by the replacement");
  assert.deepEqual(gone, [], "the viewer was released by the replacement");
  response.writeHead(200, { "content-type": "text/plain" });
  response.end("held-media");
  await until(() => channel.frames.some((frame) => (frame[0] & 1) === 1), "the end of the held request's answer");

  assert.equal(channel.messages.find((message) => message.causationid === held.id && typeOf(message) === "http.response")?.data.status, 200);
  const viewerId = VIEWER.slice("/viewers/".length);
  assert.deepEqual(present, [viewerId]);
  assert.deepEqual(gone, []);
  channel.close();
  assert.deepEqual(gone, [{ consumerId: viewerId, reason: "the connection closed" }], "the viewer was not tracked on the channel through the replacement");
});
