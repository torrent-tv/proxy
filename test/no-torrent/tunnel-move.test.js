/**
 * @file A server being replaced says in its store that it is leaving, and the
 * move leaves no moment in which the tunnel is missing or a reply goes to the
 * wrong server.
 *
 * During a server release the old instance writes `leaving`. The proxy
 * opens a second connection, which reaches the new instance, and keeps the
 * first until the old instance closes it. A browser that was signalling
 * through the old instance is known only there, so every reply to a request
 * that arrived on the old connection must go back over it.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { WebSocketServer } from "ws";

import { createTunnelClient } from "../../services/transport/tunnel-client.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { answerOf, byId, offerOf } from "./helpers/offers.js";
import { proxyStores, serve, serverProcess } from "./helpers/server-process.js";
import { tunnelLogOptions } from "./helpers/tunnel-log-options.js";
import { until } from "./helpers/wait.js";

/**
 * A tunnel endpoint that keeps every connection it accepted, with what arrived
 * on each and the headers it was opened with. `refuse` turns away upgrades
 * while it returns true, which is what a server instance that is leaving does.
 *
 * @param {{ refuse?: () => boolean, processes?: object[] }} [options] - `processes`: the server process of each
 *   connection in turn, which attaches its stores to it.
 */
async function startRegistry({ refuse = () => false, processes = [] } = {}) {
  /** @type {{ socket: import("ws").WebSocket, headers: import("node:http").IncomingHttpHeaders, received: any[] }[]} */
  const accepted = [];
  const server = new WebSocketServer({
    port: 0,
    verifyClient: (_info, done) => {
      if (refuse()) {
        done(false, 503);
        return;
      }
      done(true);
    }
  });
  await new Promise((resolve) => { server.on("listening", resolve); });
  server.on("connection", (socket, req) => {
    const entry = { socket, headers: req.headers, received: [] };
    const process = processes[accepted.length];
    const served = process ? serve(process, socket) : null;
    accepted.push(entry);
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      entry.received.push(message);
      served?.receive(message);
    });
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    accepted,
    close: () => new Promise((resolve) => {
      for (const { socket } of accepted) {
        socket.terminate();
      }
      server.close(() => resolve());
    })
  };
}

/** Two server processes and the proxy's stores of them, wired to a client as the entry point wires them. */
async function movingScene(t) {
  const processes = [serverProcess(t), serverProcess(t)];
  assert.equal(processes[0].leaving(false), true, "the server cannot say whether it is leaving");
  const holder = {};
  const { stores } = await proxyStores({
    onLeaving: (connections) => holder.client.moveFrom(connections),
    // The proxy's WebRTC manager, which has the answer of each offer at once.
    takeOffer: (offer) => answerOf(offer.id),
    offerGone: () => {}
  });
  const options = {
    onStoreEvent: (connection, event) => { stores.receive(connection, event); },
    onStoreClosed: (connection) => { stores.disconnected(connection); }
  };
  return { processes, stores, holder, options };
}

test("a move opens a second connection and answers each request where it arrived", async (t) => {
  const { processes, stores, holder, options } = await movingScene(t);
  const registry = await startRegistry({ processes });
  /** @type {string[]} */
  const lines = [];
  /** @type {ReturnType<typeof createTunnelClient>} */
  let client;
  client = createTunnelClient({
    serverUrl: registry.url,
    proxyId: "p1",
    token: "t",
    baseUrl: "http://192.168.1.5:9090",
    ...tunnelLogOptions(lines),
    ...options,
    onCanServeRequest: () => ({ copy: [1080], transcode: [] }),
    connectionLifetimeMs: 60_000
  });
  holder.client = client;
  t.after(async () => {
    client.disconnect();
    await registry.close();
  });

  client.connect();
  await until(() => registry.accepted.length === 1 && registry.accepted[0].socket.readyState === 1, "the first connection");
  const [old] = registry.accepted;
  assert.equal(old.headers["x-proxy-base-url"], "http://192.168.1.5:9090");
  assert.equal(old.headers["x-proxy-follows-moves"], "1");

  // A page starts to connect through the old server, then the old server is
  // replaced.
  const offer = offerOf();
  const answerAt = (process) => process.fact("answers")?.[offer.id]?.description.sdp;
  processes[0].writer.set("offers", byId([offer]));
  await until(() => answerAt(processes[0]) === "answer-sdp", "the answer at the old server");
  processes[0].leaving(true);
  await until(() => registry.accepted.length === 2 && registry.accepted[1].socket.readyState === 1, "the second connection");
  const fresh = registry.accepted[1];

  // Both open now. A late request on the old connection is answered there.
  old.socket.send(JSON.stringify({ type: "can-serve-request", requestId: "h-old", mediaInfo: {} }));
  fresh.socket.send(JSON.stringify({ type: "can-serve-request", requestId: "h-new", mediaInfo: {} }));
  await until(() => old.received.some((m) => m.requestId === "h-old"), "the old answer");
  await until(() => fresh.received.some((m) => m.requestId === "h-new"), "the new answer");
  assert.equal(fresh.received.some((m) => m.requestId === "h-old"), false);
  assert.equal(old.received.some((m) => m.requestId === "h-new"), false);

  // The page's offer reaches the successor too, and both servers get what the peer says next.
  processes[1].writer.set("offers", byId([offer]));
  await until(() => answerAt(processes[1]) === "answer-sdp", "the answer at the successor");
  stores.setAnswer(offer.id, answerOf(offer.id, "grown"));
  await until(() => answerAt(processes[0]) === "grown" && answerAt(processes[1]) === "grown", "the grown answer at both servers");

  // So is a probe of the old server.
  const probe = eventOf("link.probe", processes[0].source, { sentAt: 1234 });
  old.socket.send(JSON.stringify(probe));
  const isEcho = (message) => typeOf(message) === "link.echo" && message.causationid === probe.id;
  await until(() => [old, fresh].some(({ received }) => received.some(isEcho)), "the echo");
  assert.equal(old.received.some(isEcho), true, "the echo went to the other server");

  // The old server finishes and closes. Nothing is reconnected: the tunnel
  // never went down.
  old.socket.close(1000, "moved");
  await until(() => lines.some((line) => line.includes("Tunnel handed over")), "the handover");
  assert.equal(lines.filter((line) => line.includes("Reconnecting in")).length, 0, lines.join("\n"));
  assert.equal(registry.accepted.length, 2);
});

test("the first connection carries no display name and keeps the other identifying headers", async (t) => {
  const registry = await startRegistry();
  const client = createTunnelClient({
    serverUrl: registry.url,
    proxyId: "p1",
    token: "t",
    baseUrl: "http://192.168.1.5:9090",
    connectionLifetimeMs: 60_000
  });
  t.after(async () => {
    client.disconnect();
    await registry.close();
  });

  client.connect();
  await until(() => registry.accepted.length === 1, "the first connection");
  const { headers } = registry.accepted[0];

  assert.equal("x-proxy-name" in headers, false, `x-proxy-name arrived as ${JSON.stringify(headers["x-proxy-name"])}`);
  assert.equal(headers["x-proxy-id"], "p1");
  assert.equal(headers["x-proxy-token"], "t");
  assert.equal(headers["x-proxy-base-url"], "http://192.168.1.5:9090");
  assert.equal(headers["x-proxy-follows-moves"], "1");
});

test("the connection opened after leaving carries no display name either", async (t) => {
  const { processes, holder, options } = await movingScene(t);
  const registry = await startRegistry({ processes });
  const client = createTunnelClient({
    serverUrl: registry.url,
    proxyId: "p1",
    token: "t",
    baseUrl: "http://192.168.1.5:9090",
    connectionLifetimeMs: 60_000,
    ...options
  });
  holder.client = client;
  t.after(async () => {
    client.disconnect();
    await registry.close();
  });

  client.connect();
  await until(() => registry.accepted.length === 1 && registry.accepted[0].socket.readyState === 1, "the first connection");
  processes[0].leaving(true);
  await until(() => registry.accepted.length === 2, "the renewal connection");

  assert.equal("x-proxy-name" in registry.accepted[1].headers, false);
  assert.equal(registry.accepted[1].headers["x-proxy-id"], "p1");
});

test("a move whose new connection is refused keeps the old one carrying the tunnel", async (t) => {
  let refusing = false;
  const { processes, stores, holder, options } = await movingScene(t);
  const registry = await startRegistry({ refuse: () => refusing, processes });
  /** @type {string[]} */
  const lines = [];
  const client = createTunnelClient({
    serverUrl: registry.url,
    proxyId: "p2",
    token: "t",
    ...tunnelLogOptions(lines),
    ...options,
    connectionLifetimeMs: 60_000
  });
  holder.client = client;
  t.after(async () => {
    client.disconnect();
    await registry.close();
  });

  client.connect();
  await until(() => registry.accepted.length === 1 && registry.accepted[0].socket.readyState === 1, "the first connection");

  refusing = true;
  processes[0].leaving(true);
  await until(() => lines.some((line) => line.includes("while the previous one is still open")), "the refused move");

  // The old connection still answers, and it is what the proxy speaks on.
  stores.setEndpoint({ externalIp: null, externalPort: 9090, protocol: "TCP" });
  await until(() => processes[0].fact("endpoint")?.externalPort === 9090, "the endpoint over the old connection");
  assert.equal(lines.filter((line) => line.includes("Tunnel disconnected")).length, 0, lines.join("\n"));
});

test("the server's round-trip probe is echoed at once on the connection it came by", async (t) => {
  const registry = await startRegistry();
  const client = createTunnelClient({ serverUrl: registry.url, proxyId: "p3", token: "t", connectionLifetimeMs: 60_000 });
  t.after(async () => {
    client.disconnect();
    await registry.close();
  });
  client.connect();
  await until(() => registry.accepted.length === 1 && registry.accepted[0].socket.readyState === 1, "the connection");
  const [server] = registry.accepted;
  const probe = eventOf("link.probe", "/servers/0b0f3a52-6d43-4d7c-9a53-0a4c2f4be574", { sentAt: 1234 });
  server.socket.send(JSON.stringify(probe));
  await until(() => server.received.some((m) => typeOf(m) === "link.echo" && m.data.sentAt === 1234 && m.causationid === probe.id), "the echo");
});

test("a proxy that is stopping says so, not that a replacement carries its tunnel", async (t) => {
  // r48 (torrent-tv/meta#178): the add-on was restarted, its log said the
  // tunnel was handed over, and viewers found no proxy at all.
  const registry = await startRegistry();
  /** @type {string[]} */
  const lines = [];
  const client = createTunnelClient({ serverUrl: registry.url, proxyId: "p1", token: "t",
    ...tunnelLogOptions(lines), connectionLifetimeMs: 60_000 });
  t.after(() => registry.close());
  client.connect();
  await until(() => registry.accepted.length === 1 && registry.accepted[0].socket.readyState === 1, "the connection");
  client.disconnect();
  await until(() => lines.some((line) => line.startsWith("Tunnel closed")), "the closing line");
  assert.ok(lines.some((line) => line.includes("this proxy is stopping")));
  assert.equal(lines.some((line) => line.includes("handed over")), false);
});
