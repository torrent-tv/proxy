/**
 * @file A request sent straight to the HTTP server is judged by the same promises as one of a data channel
 * (torrent-tv/meta#588, OpenSpec change `body-by-free-memory`, spec `request-body-room`, "A direct request follows the
 * same rule").
 *
 * The server is a bare Fastify on 127.0.0.1 at a free port with one route of the check, and the client a raw socket,
 * so that a body can stop half-way. The room is a stand-in. No route of the proxy, no torrent.
 */

import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import Fastify from "fastify";

import { JUDGED_BYTES, roomFor } from "./helpers/body-room.js";
import { settle, turnsUntil } from "./helpers/wait.js";

/** Loaded per check: the modules under test. */
const hookModule = () => import("../../services/server/direct-body-room.js");
const addressModule = () => import("../../utils/loopback-address.js");

/** A backstop only: it ends a wait whose event never comes. */
const BOUND = 10_000;
const FORWARDED = { "x-ttv-forwarded-request-id": "r1" };

/** A listening server with the hook over `bodyRoom`; `ran` holds the length of each body the route got. */
async function startServer(t, bodyRoom, { route = () => "done", beforeHook } = {}) {
  const { installDirectBodyRoom } = await hookModule();
  const app = Fastify({ forceCloseConnections: true });
  t.after(() => app.close());
  const ran = [];
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => { done(null, body); });
  if (beforeHook) app.addHook("onRequest", beforeHook);
  installDirectBodyRoom(app, { bodyRoom });
  app.route({
    method: ["GET", "POST"], url: "/api/x",
    handler: async (req) => { ran.push(req.body?.length ?? 0); return route(); }
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  return { app, ran, port: app.server.address().port };
}

/** A raw client: it sends the head of a request at once and keeps what comes back. */
function connect(t, port, { method = "POST", target = "/api/x", headers = {} } = {}) {
  const socket = net.connect(port, "127.0.0.1");
  t.after(() => socket.destroy());
  const client = { socket, text: "", closed: false };
  socket.on("data", (chunk) => { client.text += chunk; });
  socket.on("error", () => {});
  socket.on("close", () => { client.closed = true; });
  const lines = Object.entries({ host: "127.0.0.1", "content-type": "application/octet-stream", ...headers })
    .map(([name, value]) => `${name}: ${value}\r\n`);
  socket.write(`${method} ${target} HTTP/1.1\r\n${lines.join("")}\r\n`);
  return client;
}

/** The answer a client got: its status, its headers and its JSON. */
function answerOf({ text }) {
  const [head, body] = text.split("\r\n\r\n");
  const [first, ...headers] = head.toLowerCase().split("\r\n");
  return { status: Number(first.split(" ")[1]), headers, json: JSON.parse(body) };
}

/** Whether a judged body stated now is taken. */
async function takesAnother(t, port, bodyRoom) {
  const asked = bodyRoom.bodies.length;
  const held = bodyRoom.held();
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  await turnsUntil(() => bodyRoom.bodies.length > asked, "the question for room");
  const isTaken = bodyRoom.held() > held;
  client.socket.destroy();
  await turnsUntil(() => bodyRoom.held() === held, "the promise given back");
  return isTaken;
}

test("a body without room is answered 409 with the outcome and the reason before it is sent, and no route runs",
  { timeout: BOUND }, async (t) => {
    const { ran, port } = await startServer(t, roomFor({ bodies: 0 }));
    const client = connect(t, port, { headers: { "content-length": 50_000_000 } });
    client.socket.write("a");
    await turnsUntil(() => client.closed, "the end of the connection");
    const { status, headers, json } = answerOf(client);
    assert.equal(status, 409);
    assert.ok(headers.includes("connection: close"), headers.join("\n"));
    assert.deepEqual([json.outcome, json.reason, json.figures], ["no-capacity", "memory", null]);
    assert.doesNotMatch(json.error, /\d/);
    assert.deepEqual(ran, []);
  });

test("a body with room reaches the route, and the room was asked with its length and who asks",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1 });
    const { ran, port } = await startServer(t, bodyRoom);
    const client = connect(t, port, { target: "/api/x?a=1", headers: { "content-length": JUDGED_BYTES } });
    client.socket.write(Buffer.alloc(JUDGED_BYTES, 97));
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
    assert.deepEqual(ran, [JUDGED_BYTES]);
    assert.deepEqual(bodyRoom.bodies, [{ bytes: JUDGED_BYTES, what: "direct POST /api/x" }]);
  });

test("a body of no stated length is answered 411, and no route runs", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor();
  const { ran, port } = await startServer(t, bodyRoom);
  const client = connect(t, port, { headers: { "transfer-encoding": "chunked" } });
  await turnsUntil(() => client.closed, "the end of the connection");
  const { status, headers, json } = answerOf(client);
  assert.deepEqual([status, json], [411, { error: "The length of the body must be stated." }]);
  assert.ok(headers.includes("connection: close"), headers.join("\n"));
  assert.deepEqual([ran, bodyRoom.bodies], [[], []]);
});

test("a request without a body is not asked for", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 0 });
  const { ran, port } = await startServer(t, bodyRoom);
  for (const request of [{ method: "GET" }, { headers: { "content-length": 0 } }]) {
    const client = connect(t, port, request);
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
  }
  assert.deepEqual([ran, bodyRoom.bodies], [[0, 0], []]);
});

// Every end.

test("an answered request gives its room back, and holds it until then", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1 });
  let finish;
  const { ran, port } = await startServer(t, bodyRoom, { route: () => new Promise((resolve) => { finish = resolve; }) });
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  client.socket.write(Buffer.alloc(JUDGED_BYTES, 97));
  await turnsUntil(() => ran.length === 1, "the route");
  assert.equal(await takesAnother(t, port, bodyRoom), false);
  assert.equal(await takesAnother(t, port, bodyRoom), false, "a refused body gives nothing back");
  finish("done");
  await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");
  assert.equal(await takesAnother(t, port, bodyRoom), true);
});

test("a client gone in the middle of its body gives its room back", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1 });
  const { ran, port } = await startServer(t, bodyRoom);
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  client.socket.write("a");
  await turnsUntil(() => bodyRoom.held() === 1, "the promise");
  assert.equal(await takesAnother(t, port, bodyRoom), false);
  client.socket.destroy();
  await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");
  assert.equal(await takesAnother(t, port, bodyRoom), true);
  assert.deepEqual(ran, []);
});

test("a client gone before the room is asked leaves no promise behind", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1 });
  let client;
  const { port } = await startServer(t, bodyRoom, {
    // A hook before this one holds the request until its connection has gone.
    beforeHook: async (_req, reply) => {
      client.socket.destroy();
      await turnsUntil(() => reply.raw.destroyed, "the loss of the connection");
    }
  });
  client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  await turnsUntil(() => bodyRoom.bodies.length === 1, "the question for room");
  await settle(5);
  assert.equal(bodyRoom.held(), 0);
});

test("a body that stops ends with its connection when its time has passed, and gives its room back then",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1, arrivalMs: 50 });
    const { ran, port } = await startServer(t, bodyRoom);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write("a");
    await turnsUntil(() => bodyRoom.held() === 1, "the promise");
    t.mock.timers.tick(49);
    await settle(20);
    assert.deepEqual([client.closed, bodyRoom.held()], [false, 1]);
    t.mock.timers.tick(1);
    await turnsUntil(() => client.closed && bodyRoom.held() === 0, "the end of the connection and the promise given back");
    assert.deepEqual([ran, client.text], [[], ""]);
  });

test("the wait for a body does not hold the process", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1, arrivalMs: 12_345 });
  const { port } = await startServer(t, bodyRoom);
  const timers = t.mock.method(globalThis, "setTimeout");
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  await turnsUntil(() => bodyRoom.held() === 1, "the promise");
  const waits = timers.mock.calls.filter(({ arguments: [, delay] }) => delay === 12_345).map(({ result }) => result.hasRef());
  assert.deepEqual(waits, [false]);
  client.socket.destroy();
  await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");
});

test("a request whose body is here is answered however long its route takes", { timeout: BOUND },
  async (t) => {
    let finish;
    const { ran, port } = await startServer(t, roomFor({ bodies: 1, arrivalMs: 50 }), {
      route: () => new Promise((resolve) => { finish = resolve; })
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write(Buffer.alloc(JUDGED_BYTES, 97));
    await turnsUntil(() => ran.length === 1, "the route");
    t.mock.timers.tick(51);
    await settle(20);
    finish("done");
    await turnsUntil(() => client.closed || client.text.endsWith("done"), "the end of the request");
    assert.match(client.text, /^HTTP\/1\.1 200 /);
  });

test("the time of a body does not end a request that was read whole, nor touch it once it is answered",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1, arrivalMs: 50 });
    let raw, finish;
    const { ran, port } = await startServer(t, bodyRoom, {
      beforeHook: async (req) => { raw = req.raw; },
      route: () => new Promise((resolve) => { finish = resolve; })
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    /** How often the request is destroyed when its time passes. */
    const destroyedByTime = () => {
      const destroy = t.mock.method(raw, "destroy");
      t.mock.timers.tick(51);
      destroy.mock.restore();
      return destroy.mock.callCount();
    };
    /** Sends a whole body and waits until its route runs. */
    const send = async (count) => {
      const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
      client.socket.write(Buffer.alloc(JUDGED_BYTES, 97));
      await turnsUntil(() => ran.length === count, "the route");
    };
    await send(1);
    assert.equal(destroyedByTime(), 0, "while its route runs");
    finish("done");
    await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");

    await send(2);
    finish("done");
    await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");
    // A timer still set would now take the body for one that has not arrived.
    raw.complete = false;
    assert.equal(destroyedByTime(), 0, "after its answer");
  });

// Who is direct.

for (const [what, remoteAddress, headers, asked] of [
  ["a request the data channel forwarded", "127.0.0.1", FORWARDED, 0],
  ["a request of this machine that was not forwarded", "127.0.0.1", {}, 1],
  ["a request of the network that says it was forwarded", "192.0.2.1", FORWARDED, 1]
]) {
  test(`${what} is ${asked ? "judged" : "not judged a second time"}`, { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 0 });
    const { app, ran } = await startServer(t, bodyRoom);
    const answer = await app.inject({
      method: "POST", url: "/api/x", remoteAddress, payload: Buffer.alloc(JUDGED_BYTES, 97),
      headers: { "content-type": "application/octet-stream", ...headers }
    });
    assert.deepEqual([answer.statusCode, bodyRoom.bodies.length, ran.length], asked ? [409, 1, 0] : [200, 0, 1]);
  });
}

test("a loopback address is one of three forms, and nothing else is", async () => {
  const { isLoopbackAddress } = await addressModule();
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(isLoopbackAddress(address), true, address);
  for (const address of ["192.0.2.1", "::ffff:192.0.2.1", "", undefined]) {
    assert.equal(isLoopbackAddress(address), false, String(address));
  }
});
