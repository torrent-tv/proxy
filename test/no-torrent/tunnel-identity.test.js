/**
 * @file The tunnel client proves the proxy's identity when the server asks
 * (torrent-tv/meta#475, AC-6 and AC-8), against a fake server socket on
 * 127.0.0.1.
 *
 * The fake server verifies as the real server does: the proof is Ed25519 over
 * `torrent-tv proxy tunnel v1\n<nonce>\n<host>` with the host taken from the
 * `Host` header of the request, the key rebuilt from the raw public key.
 */

import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import test from "node:test";
import { WebSocketServer } from "ws";

import { createTunnelClient } from "../../services/transport/tunnel-client.js";
import { fakeTiming } from "./helpers/tunnel-bench.js";
import { tunnelLogOptions } from "./helpers/tunnel-log-options.js";
import { until as untilWithin } from "./helpers/wait.js";

/** A bound short enough that a missing behaviour fails the test quickly. */
const until = (check, what) => untilWithin(check, what, { limitMs: 3000 });

/** An identity as the client takes it: `{ publicKey, sign }`, the private key kept in the closure. */
function makeIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "jwk" }).x;
  return {
    privateKey,
    publicKey: raw,
    id: `k1-${createHash("sha256").update(Buffer.from(raw, "base64url")).digest("hex")}`,
    sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64url")
  };
}

const proofVerifies = (proof, nonce, host) => verify(
  null,
  Buffer.from(`torrent-tv proxy tunnel v1\n${nonce}\n${host}`, "utf8"),
  createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: proof.publicKey }, format: "jwk" }),
  Buffer.from(proof.signature, "base64url")
);

/**
 * A fake server socket: records, per connection, the request headers and every
 * message received, and hands each new connection to `onConnection`.
 */
async function startServer(onConnection = () => {}) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => { server.on("listening", resolve); });
  const connections = [];
  server.on("connection", (socket, request) => {
    const connection = { socket, host: request.headers.host, headers: request.headers, received: [], index: connections.length };
    connections.push(connection);
    socket.on("message", (data) => { connection.received.push(JSON.parse(data.toString())); });
    onConnection(connection);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    connections,
    close: () => new Promise((resolve) => {
      for (const client of server.clients) {
        client.terminate();
      }
      server.close(() => resolve());
    })
  };
}

/** Every proxy-to-server message of one connection of the given type. */
const ofType = (connection, type) => connection.received.filter((message) => message.type === type);

/** Waits until the server has the proxy's reply to an `rtt-probe`: everything sent before it has arrived too. */
async function roundTrip(connection) {
  const before = ofType(connection, "rtt-echo").length;
  connection.socket.send(JSON.stringify({ type: "rtt-probe", sentAt: 1 }));
  await until(() => ofType(connection, "rtt-echo").length > before, "the proxy's echo of a probe");
}

function startClient(t, server, options = {}) {
  const lines = [];
  const client = createTunnelClient({
    serverUrl: server.url,
    proxyId: options.identity?.id ?? "legacy-id",
    token: "t",
    ...tunnelLogOptions(lines),
    connectionLifetimeMs: 60_000,
    // This fake server answers no ping, which the real one does: a clock no check moves keeps the ping the
    // client sends after its proof from being judged unanswered while the check reads what was sent.
    timing: fakeTiming(),
    ...options
  });
  t.after(async () => {
    await client.disconnect();
    await server.close();
  });
  client.connect();
  return { client, lines };
}

test("the client answers an identity challenge with a proof the server accepts for that nonce and host", async (t) => {
  const identity = makeIdentity();
  const nonce = Buffer.from("a nonce of thirty-two bytes....!").toString("base64url");
  const server = await startServer((connection) => {
    connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce }));
  });
  startClient(t, server, { identity });

  await until(() => server.connections[0]?.received.some((message) => message.type === "identity-proof"), "the identity proof");

  const [proof] = ofType(server.connections[0], "identity-proof");
  assert.deepEqual(Object.keys(proof).sort(), ["publicKey", "signature", "type"]);
  assert.equal(proof.publicKey, identity.publicKey);
  assert.equal(server.connections[0].host, `127.0.0.1:${server.port}`);
  assert.equal(proofVerifies(proof, nonce, server.connections[0].host), true);
  assert.equal(server.connections[0].headers["x-proxy-id"], identity.id);
});

test("the proof is bound to the nonce and the server's host: neither another nonce nor another host verifies", async (t) => {
  const identity = makeIdentity();
  const server = await startServer((connection) => {
    connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce: "nonce-one" }));
  });
  startClient(t, server, { identity });

  await until(() => server.connections[0]?.received.some((message) => message.type === "identity-proof"), "the identity proof");

  const [proof] = ofType(server.connections[0], "identity-proof");
  assert.equal(proofVerifies(proof, "nonce-one", `127.0.0.1:${server.port}`), true);
  assert.equal(proofVerifies(proof, "nonce-two", `127.0.0.1:${server.port}`), false);
  assert.equal(proofVerifies(proof, "nonce-one", "127.0.0.1"), false, "the port is part of the host");
  assert.equal(proofVerifies(proof, "nonce-one", "other.example:443"), false);
});

test("the client runs its connect actions again after the proof, so what the server dropped before it is repeated", async (t) => {
  const identity = makeIdentity();
  const server = await startServer((connection) => {
    connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce: "n" }));
  });
  let connects = 0;
  const holder = {};
  const started = startClient(t, server, {
    identity,
    onConnect: () => {
      connects += 1;
      // What bin/cli.js does on connect: report the endpoint over the tunnel.
      holder.client?.sendEndpoint({ externalIp: null, externalPort: 1, protocol: "tcp" });
    }
  });
  holder.client = started.client;

  await until(() => ofType(server.connections[0] ?? { received: [] }, "proxy-endpoint").length === 2, "the endpoint sent twice");

  assert.equal(connects, 2);
  assert.deepEqual(
    server.connections[0].received.map((message) => message.type).filter((type) => type !== "ping"),
    ["proxy-endpoint", "identity-proof", "proxy-endpoint"],
    "the second report follows the proof"
  );
});

test("against a server that sends no challenge the client connects once, sends no proof and does not wait", async (t) => {
  const identity = makeIdentity();
  const server = await startServer();
  let connects = 0;
  startClient(t, server, { identity, onConnect: () => { connects += 1; } });

  await until(() => connects === 1, "the connect action");
  await until(() => server.connections.length === 1, "the connection");
  await roundTrip(server.connections[0]);

  assert.equal(connects, 1);
  assert.deepEqual(ofType(server.connections[0], "identity-proof"), []);
  assert.equal(server.connections[0].headers["x-proxy-id"], identity.id);
});

test("a challenge without a string nonce is ignored and logged: no proof, no second connect action", async (t) => {
  const identity = makeIdentity();
  const server = await startServer((connection) => {
    connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce: 42 }));
    connection.socket.send(JSON.stringify({ type: "identity-challenge" }));
  });
  let connects = 0;
  const { lines } = startClient(t, server, { identity, onConnect: () => { connects += 1; } });

  await until(() => server.connections.length === 1, "the connection");
  await roundTrip(server.connections[0]);

  assert.deepEqual(ofType(server.connections[0], "identity-proof"), []);
  assert.equal(connects, 1);
  assert.ok(lines.some((line) => /identity/i.test(line) && /nonce|ignored/i.test(line)), lines.join("\n"));
});

test("a proof goes back on the connection its challenge arrived on, even when a newer connection exists", async (t) => {
  const identity = makeIdentity();
  const server = await startServer((connection) => {
    if (connection.index === 0) {
      // The old server: it asks the proxy to move and sends no challenge yet.
      connection.socket.send(JSON.stringify({ type: "server-moving" }));
    } else {
      // The newer connection is now the one the client calls its own; the
      // older one is challenged after it, and must be answered itself.
      server.connections[0].socket.send(JSON.stringify({ type: "identity-challenge", nonce: "old-nonce" }));
      connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce: "successor-nonce" }));
    }
  });
  startClient(t, server, { identity });

  await until(() => server.connections[0]?.received.some((message) => message.type === "identity-proof")
    && server.connections[1]?.received.some((message) => message.type === "identity-proof"), "a proof on each connection");

  assert.equal(server.connections.length, 2);
  assert.equal(ofType(server.connections[0], "identity-proof").length, 1);
  assert.equal(ofType(server.connections[1], "identity-proof").length, 1);
  assert.equal(proofVerifies(ofType(server.connections[0], "identity-proof")[0], "old-nonce", server.connections[0].host), true);
  assert.equal(proofVerifies(ofType(server.connections[1], "identity-proof")[0], "successor-nonce", server.connections[1].host), true);
});

test("the private key appears in no tunnel message, header or log line of a connect with a challenge", async (t) => {
  const identity = makeIdentity();
  const server = await startServer((connection) => {
    connection.socket.send(JSON.stringify({ type: "identity-challenge", nonce: "n" }));
  });
  const holder = {};
  const started = startClient(t, server, {
    identity,
    baseUrl: "http://203.0.113.5:8080",
    onConnect: () => { holder.client?.sendEndpoint({ externalIp: null, externalPort: 1, protocol: "tcp" }); }
  });
  holder.client = started.client;

  await until(() => ofType(server.connections[0] ?? { received: [] }, "proxy-endpoint").length === 2, "the whole connect");
  await roundTrip(server.connections[0]);

  const pem = identity.privateKey.export({ type: "pkcs8", format: "pem" });
  const body = pem.replace(/-----[A-Z ]+-----|\s/g, "");
  const secret = Buffer.from(createPrivateKey(pem).export({ format: "jwk" }).d, "base64url");
  const everything = [
    JSON.stringify(server.connections[0].received),
    JSON.stringify(server.connections[0].headers),
    started.lines.join("\n")
  ].join("\n");

  assert.ok(everything.includes(identity.publicKey), "the capture holds the proof, so the check can fail");
  assert.ok(started.lines.some((line) => line.includes("Tunnel: identity proof sent")), started.lines.join("\n"));
  assert.equal(everything.includes(body), false, "the PEM body");
  assert.equal(everything.includes(secret.toString("base64url")), false, "the raw key in base64url");
  assert.equal(everything.includes(secret.toString("base64")), false, "the raw key in base64");
  assert.equal(everything.includes(secret.toString("hex")), false, "the raw key in hex");
});
