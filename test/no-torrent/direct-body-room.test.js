/**
 * @file A request sent straight to the HTTP server is judged by the same promises, at the same moments, as one of a
 * data channel (torrent-tv/meta#588, OpenSpec changes `body-by-free-memory` and `body-promised-when-whole`, spec `request-body-room`, "A direct request follows the
 * same rule").
 *
 * The server is a bare Fastify on 127.0.0.1 at a free port with one route of the check, and the client a raw socket,
 * so that a body can stop half-way. The room is a stand-in. No route of the proxy, no torrent.
 */

import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import Fastify from "fastify";

import { JUDGED_BYTES, roomFor } from "./helpers/body-room.js";
import { settle, turnsUntil } from "./helpers/wait.js";
import { answersProblems, assertProblem } from "./helpers/problem-answers.js";

/** Loaded per check: the modules under test. */
const hookModule = () => import("../../services/server/direct-body-room.js");
const addressModule = () => import("../../utils/loopback-address.js");

/** A backstop only: it ends a wait whose event never comes. */
const BOUND = 10_000;
const BODY = Buffer.alloc(JUDGED_BYTES, 97);
/** Longer than what the server holds of a body that nobody reads. */
const UNREAD = Buffer.alloc(400_000, 97);
const FORWARDED = { "x-ttv-forwarded-request-id": "r1" };

/** A listening server with the hook over `bodyRoom`; `ran` holds the length of each body the route got. */
async function startServer(t, bodyRoom, { route = () => "done", beforeHook, afterHook, beforeAnswer, types = "*" } = {}) {
  const { installDirectBodyRoom } = await hookModule();
  const app = Fastify({ forceCloseConnections: true });
  t.after(() => app.close());
  const ran = [];
  app.addContentTypeParser(types, { parseAs: "buffer" }, (_req, body, done) => { done(null, body); });
  if (beforeHook) app.addHook("onRequest", beforeHook);
  await answersProblems(app);
  installDirectBodyRoom(app, { bodyRoom });
  if (afterHook) app.addHook("preParsing", afterHook);
  if (beforeAnswer) app.addHook("onSend", beforeAnswer);
  app.route({
    method: ["GET", "POST"], url: "/api/x",
    handler: async (req) => { ran.push(req.body?.length ?? 0); return route(); }
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  return { app, ran, port: app.server.address().port };
}

/** A raw client: it sends the head of a request at once and keeps what comes back. */
function connect(t, port, { method = "POST", target = "/api/x", headers = {}, allowHalfOpen = false } = {}) {
  const socket = net.connect({ port, host: "127.0.0.1", allowHalfOpen });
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

/** Whether a judged body sent now is taken: its route runs. Its client then goes. */
async function takesAnother(t, { ran, port }, bodyRoom) {
  const [before, held] = [ran.length, bodyRoom.held()];
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  client.socket.write(BODY);
  await turnsUntil(() => ran.length > before || client.closed, "the route or a refusal");
  const isTaken = ran.length > before;
  client.socket.destroy();
  await turnsUntil(() => bodyRoom.held() === held, "the promise given back");
  return isTaken;
}

/** How often the room was asked, for a body that is on its way or for a promise. */
const askedOf = ({ stated, bodies }) => stated.length + bodies.length;

/** The lengths of what is joined from now on. */
function watchJoins(t) {
  const joined = [];
  const concat = Buffer.concat;
  t.mock.method(Buffer, "concat", (...args) => {
    const whole = concat.apply(Buffer, args);
    joined.push(whole.length);
    return whole;
  });
  return joined;
}

test("a body without room is answered 409 with the problem and the reason before it is sent, and no route runs",
  { timeout: BOUND }, async (t) => {
    const { ran, port } = await startServer(t, roomFor({ bodies: 0 }));
    const client = connect(t, port, { headers: { "content-length": 50_000_000 } });
    client.socket.write("a");
    await turnsUntil(() => client.closed, "the end of the connection");
    const { status, headers, json } = answerOf(client);
    assert.equal(status, 409);
    assert.ok(headers.includes("connection: close"), headers.join("\n"));
    assertProblem(json, 409, { name: "no-capacity", reason: "memory", figures: null });
    assert.doesNotMatch(json.detail, /\d/);
    assert.deepEqual(ran, []);
  });

test("a body with room reaches the route, and the room was asked with its length and who asks, and told of its bytes",
  { timeout: BOUND }, async (t) => {
    let here = 0;
    const bodyRoom = roomFor({ bodies: 1, arrives: (bytes) => { here += bytes; return true; } });
    const { ran, port } = await startServer(t, bodyRoom);
    const joined = watchJoins(t);
    const client = connect(t, port, { target: "/api/x?a=1", headers: { "content-length": JUDGED_BYTES } });
    client.socket.write(BODY);
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
    assert.deepEqual(ran, [JUDGED_BYTES]);
    assert.ok(joined.includes(JUDGED_BYTES), "the join of a body is seen");
    const asked = [{ bytes: JUDGED_BYTES, what: "direct POST /api/x" }];
    assert.deepEqual([bodyRoom.stated, bodyRoom.bodies, here], [asked, asked, JUDGED_BYTES]);
  });

/** A body refused after its length was accepted: the answer, and that nothing was joined, run or promised to it. */
async function assertRefused(client, { ran, joined }) {
  await turnsUntil(() => client.closed || ran.length > 0, "the end of the connection");
  assert.deepEqual(ran, []);
  const { status, headers, json } = answerOf(client);
  assert.equal(status, 409);
  assertProblem(json, 409, { name: "no-capacity", reason: "memory", figures: null });
  assert.ok(headers.includes("connection: close"), headers.join("\n"));
  await settle(5);
  assert.deepEqual([ran, joined], [[], []]);
}

for (const [rest, sent] of [["the rest is not sent", 1_000], ["the rest is sent too", JUDGED_BYTES]]) {
  test(`a body refused while it arrives is answered 409, is not joined and runs no route, when ${rest}`,
    { timeout: BOUND }, async (t) => {
      let told = 0;
      const bodyRoom = roomFor({ arrives: () => { told += 1; return false; } });
      // The rest of the body has time to arrive before the answer ends the connection.
      const { ran, port } = await startServer(t, bodyRoom, { beforeAnswer: () => settle(20) });
      const joined = watchJoins(t);
      const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
      client.socket.write(BODY.subarray(0, sent));
      await assertRefused(client, { ran, joined });
      assert.deepEqual([told, bodyRoom.bodies], [1, []], "nothing is asked for a refused body");
    });
}

test("a body refused when it is whole is answered 409, is not joined and runs no route",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1 });
    const { ran, port } = await startServer(t, bodyRoom);
    const joined = watchJoins(t);
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write(BODY.subarray(1));
    await turnsUntil(() => askedOf(bodyRoom) === 1, "the question for room");
    bodyRoom.take(JUDGED_BYTES, "another");
    client.socket.write(BODY.subarray(0, 1));
    await assertRefused(client, { ran, joined });
    assert.deepEqual([bodyRoom.held(), bodyRoom.givenBack()], [1, 0]);
  });

test("a body of no stated length is answered 411, and no route runs", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor();
  const { ran, port } = await startServer(t, bodyRoom);
  const client = connect(t, port, { headers: { "transfer-encoding": "chunked" } });
  await turnsUntil(() => client.closed, "the end of the connection");
  const { status, headers, json } = answerOf(client);
  assert.equal(status, 411);
  assertProblem(json, 411, { detail: "The length of the body must be stated." });
  assert.ok(headers.includes("connection: close"), headers.join("\n"));
  assert.deepEqual([ran, askedOf(bodyRoom)], [[], 0]);
});

test("a request without a body is not asked for", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 0 });
  const { ran, port } = await startServer(t, bodyRoom);
  for (const request of [{ method: "GET" }, { headers: { "content-length": 0 } }]) {
    const client = connect(t, port, request);
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
  }
  assert.deepEqual([ran, askedOf(bodyRoom)], [[0, 0], 0]);
});

// An answer that ends before the body was read.

for (const [what, status, { head = {}, options = {} }] of [
  ["for its unknown type of content", 415, { options: { types: "text/x-known" } }],
  ["by a route that takes no body", 200, { head: { method: "GET" } }]
]) {
  test(`a request answered before its body was read, ${what}, leaves its connection to the next one`,
    { timeout: BOUND }, async (t) => {
      const bodyRoom = roomFor();
      const { port } = await startServer(t, bodyRoom, options);
      const client = connect(t, port, { ...head, headers: { "content-length": UNREAD.length } });
      client.socket.write(UNREAD);
      const statuses = () => [...client.text.matchAll(/HTTP\/1\.1 (\d+) /g)].map(([, code]) => Number(code));
      await turnsUntil(() => statuses().length === 1, "the first answer");
      assert.deepEqual(statuses(), [status]);
      client.socket.write("GET /api/x HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n");
      await turnsUntil(() => statuses().length === 2, "the answer to the next request on the same connection");
      assert.deepEqual([statuses(), client.closed], [[status, 200], false]);
      assert.deepEqual([bodyRoom.stated.length, bodyRoom.bodies, bodyRoom.held()], [1, [], 0]);
    });
}

test("a request answered before its body was read, the rest of which is never sent, ends with its connection in its time",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ arrivalMs: 50 });
    const { port } = await startServer(t, bodyRoom, { types: "text/x-known" });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const client = connect(t, port, { headers: { "content-length": UNREAD.length } });
    client.socket.write("a");
    await turnsUntil(() => client.text.startsWith("HTTP/1.1 415 "), "the answer");
    t.mock.timers.tick(49);
    await settle(20);
    assert.equal(client.closed, false, "the body still has time");
    t.mock.timers.tick(1);
    await turnsUntil(() => client.closed, "the end of the connection");
  });

// Every end.

test("an answered request gives its room back, and holds it until then", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1 });
  let finish;
  const server = await startServer(t, bodyRoom, { route: () => new Promise((resolve) => { finish = resolve; }) });
  const client = connect(t, server.port, { headers: { "content-length": JUDGED_BYTES } });
  client.socket.write(BODY);
  await turnsUntil(() => server.ran.length === 1, "the route");
  assert.equal(await takesAnother(t, server, bodyRoom), false);
  assert.equal(await takesAnother(t, server, bodyRoom), false, "a refused body gives nothing back");
  finish("done");
  await turnsUntil(() => bodyRoom.held() === 0, "the promise given back");
  assert.equal(bodyRoom.givenBack(), 1);
  assert.equal(await takesAnother(t, server, bodyRoom), true);
});

test("a client gone in the middle of its body kept no other body out, and has nothing to give back",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1 });
    const replies = [];
    const server = await startServer(t, bodyRoom, { beforeHook: async (_req, reply) => { replies.push(reply.raw); } });
    const client = connect(t, server.port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write("a");
    await turnsUntil(() => askedOf(bodyRoom) === 1, "the question for room");
    assert.equal(await takesAnother(t, server, bodyRoom), true);
    client.socket.destroy();
    await turnsUntil(() => replies[0].destroyed, "the loss of the connection");
    await settle(5);
    assert.deepEqual([server.ran, bodyRoom.held(), bodyRoom.givenBack()], [[JUDGED_BYTES], 0, 1]);
  });

test("a client gone before the room is asked leaves no promise and no wait behind", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1, arrivalMs: 12_345 });
  let client;
  const { ran, port } = await startServer(t, bodyRoom, {
    // A hook before this one holds the request until its connection has gone.
    beforeHook: async (_req, reply) => {
      client.socket.destroy();
      await turnsUntil(() => reply.raw.destroyed, "the loss of the connection");
    }
  });
  const timers = t.mock.method(globalThis, "setTimeout");
  client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  await turnsUntil(() => askedOf(bodyRoom) === 1, "the question for room");
  await settle(5);
  const waits = timers.mock.calls.filter(({ arguments: [, delay] }) => delay === 12_345).length;
  assert.deepEqual([bodyRoom.held(), waits, ran], [0, 0, []]);
});

test("a body that stops ends with its connection when its time has passed, and was promised nothing",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1, arrivalMs: 50 });
    const { ran, port } = await startServer(t, bodyRoom);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write("a");
    await turnsUntil(() => askedOf(bodyRoom) === 1, "the question for room");
    t.mock.timers.tick(49);
    await settle(20);
    assert.deepEqual([client.closed, bodyRoom.bodies], [false, []]);
    t.mock.timers.tick(1);
    await turnsUntil(() => client.closed, "the end of the connection");
    assert.deepEqual([ran, client.text], [[], ""]);
  });

test("the wait for a body does not hold the process", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ bodies: 1, arrivalMs: 12_345 });
  const { port } = await startServer(t, bodyRoom);
  const timers = t.mock.method(globalThis, "setTimeout");
  const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
  await turnsUntil(() => askedOf(bodyRoom) === 1, "the question for room");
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
    client.socket.write(BODY);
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
      client.socket.write(BODY);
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

// Nothing of a request outlives it.

v8.setFlagsFromString("--expose-gc");
/** A full collection, without a flag on the command line. */
const collectGarbage = vm.runInNewContext("gc");
/** CHOSEN, not measured: how many collections an object is given to go. */
const COLLECTIONS = 10;
/** CHOSEN: a time of a body that no check comes near, so that whatever its timer holds is still held. */
const FAR_OFF = 600_000;

/** Whether what `ref` points to can be collected. Each look is in a turn of its own, or the last one keeps it. */
async function isCollected(ref) {
  for (let collection = 0; collection < COLLECTIONS; collection += 1) {
    await settle();
    collectGarbage();
    if (ref.deref() === undefined) return true;
  }
  return false;
}

/**
 * The server of `startServer` that keeps, of each request, only weak references to the stream handed to Fastify and to
 * the request of Node, and the ends of the request and of its answer. `gone` comes when the first connection closes.
 */
async function startWatched(t, options = {}) {
  const requests = [];
  const server = await startServer(t, roomFor({ bodies: 1, arrivalMs: FAR_OFF, ...options.room }), {
    ...options,
    afterHook: async (req, reply, payload) => {
      requests.push({
        handed: new WeakRef(payload),
        request: new WeakRef(req.raw),
        ended: new Promise((resolve) => { req.raw.once("end", () => resolve()); }),
        answered: new Promise((resolve) => { reply.raw.once("close", () => resolve()); })
      });
    }
  });
  const gone = new Promise((resolve) => {
    server.app.server.once("connection", (socket) => { socket.once("close", () => resolve()); });
  });
  return { ...server, requests, gone };
}

/** Both objects of a request, asked one after the other. */
async function assertLetGo({ handed, request }) {
  assert.equal(await isCollected(handed), true, "the stream handed to Fastify");
  assert.equal(await isCollected(request), true, "the request of Node");
}

test("the request of a sender that leaves before its body is whole can be collected",
  { timeout: BOUND }, async (t) => {
    const { port, requests, gone } = await startWatched(t);
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write("a");
    await turnsUntil(() => requests.length === 1, "the reading of the body");
    client.socket.destroy();
    await gone;
    await assertLetGo(requests[0]);
  });

test("a request refused while it arrives can be collected while its sender still has the connection",
  { timeout: BOUND }, async (t) => {
    const { port, requests, gone } = await startWatched(t, { room: { arrives: () => false } });
    // This sender does not end its side when the proxy ends the other.
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES }, allowHalfOpen: true });
    await turnsUntil(() => requests.length === 1, "the reading of the body");
    client.socket.write("a");
    await gone;
    await turnsUntil(() => client.text.startsWith("HTTP/1.1 409 "), "the refusal");
    assert.equal(client.socket.destroyed, false, "the sender still has its connection");
    await assertLetGo(requests[0]);
    client.socket.destroy();
  });

test("a request answered 415 before its body was whole can be collected once the rest is read, its connection kept",
  { timeout: BOUND }, async (t) => {
    const { port, requests } = await startWatched(t, { types: "text/x-known" });
    const client = connect(t, port, { headers: { "content-length": UNREAD.length } });
    client.socket.write("a");
    await turnsUntil(() => client.text.startsWith("HTTP/1.1 415 "), "the answer");
    await requests[0].answered;
    client.socket.write(UNREAD.subarray(1));
    await requests[0].ended;
    await assertLetGo(requests[0]);
    assert.equal(client.closed, false);
  });

test("an answered request with a body its sender leaves without sending can be collected",
  { timeout: BOUND }, async (t) => {
    const { port, requests, gone } = await startWatched(t);
    const client = connect(t, port, { method: "GET", headers: { "content-length": JUDGED_BYTES } });
    client.socket.write("a");
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
    client.socket.destroy();
    await gone;
    await assertLetGo(requests[0]);
  });

test("an answered request whose body was whole can be collected, its connection kept",
  { timeout: BOUND }, async (t) => {
    const { port, requests } = await startWatched(t);
    const client = connect(t, port, { headers: { "content-length": JUDGED_BYTES } });
    client.socket.write(BODY);
    await turnsUntil(() => client.text.endsWith("done"), "the answer of the route");
    await requests[0].answered;
    await assertLetGo(requests[0]);
    assert.equal(client.closed, false);
  });

test("a kept connection collects no listeners over its requests", { timeout: BOUND }, async (t) => {
  const { app, port, requests } = await startWatched(t, { types: "text/x-known", room: { bodies: Infinity } });
  let kept;
  app.server.on("connection", (socket) => { kept = socket; });
  const socket = net.connect(port, "127.0.0.1");
  t.after(() => socket.destroy());
  let text = "";
  socket.on("data", (chunk) => { text += chunk; });
  const answers = () => [...text.matchAll(/HTTP\/1\.1 (\d+) /g)].map(([, code]) => Number(code));
  const listeners = () => Object.fromEntries(kept.eventNames().map((name) => [name, kept.listenerCount(name)]));
  /** One request of each kind: taken whole; answered 415, and a route that takes no body, each before the rest. */
  const round = async () => {
    for (const [method, type, first] of [
      ["POST", "text/x-known", JUDGED_BYTES], ["POST", "application/octet-stream", 1], ["GET", "text/x-known", 1]
    ]) {
      const [asked, got] = [requests.length, answers().length];
      socket.write(`${method} /api/x HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: ${type}\r\n` +
        `content-length: ${JUDGED_BYTES}\r\n\r\n`);
      socket.write(BODY.subarray(0, first));
      await turnsUntil(() => answers().length > got, "the answer");
      socket.write(BODY.subarray(first));
      await turnsUntil(() => requests.length > asked, "the request");
      await Promise.all([requests[asked].answered, requests[asked].ended]);
      await settle(5);
    }
  };
  await round();
  const afterOne = listeners();
  // CHOSEN: three more rounds are enough to show a listener left by each request.
  for (let more = 0; more < 3; more += 1) await round();
  assert.deepEqual(listeners(), afterOne);
  assert.deepEqual(answers(), Array(4).fill([200, 415, 200]).flat());
});

/**
 * CHOSEN: a length the hook's stream takes whole with nobody reading it, yet longer than the 65 536 bytes it holds
 * before it makes its writer wait, so that the end of the body waits for a reader.
 */
const WAITING = 100_000;

test("a body nobody had read when its connection was lost is promised nothing and runs no route",
  { timeout: BOUND }, async (t) => {
    const bodyRoom = roomFor({ bodies: 1 });
    let isWaiting, isPassedOn = false;
    const { ran, port } = await startServer(t, bodyRoom, {
      // A hook after this one holds the request until its connection has gone.
      afterHook: async (req, reply, handed) => {
        await turnsUntil(() => handed.writableEnded, "the whole body in the stream");
        isWaiting = !handed.writableFinished;
        // From this side: a server that reads nothing more may not learn that its sender has gone.
        req.raw.socket.destroy();
        await turnsUntil(() => reply.raw.destroyed, "the loss of the connection");
        await settle(5);
        isPassedOn = true;
      }
    });
    const client = connect(t, port, { headers: { "content-length": WAITING } });
    client.socket.write(BODY.subarray(0, WAITING));
    await turnsUntil(() => isPassedOn, "the reading of the body by Fastify");
    await settle(20);
    assert.equal(isWaiting, true, "the end of the body waited for a reader");
    assert.deepEqual([bodyRoom.bodies, bodyRoom.held(), ran], [[], 0, []]);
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
      method: "POST", url: "/api/x", remoteAddress, payload: BODY,
      headers: { "content-type": "application/octet-stream", ...headers }
    });
    assert.deepEqual([answer.statusCode, askedOf(bodyRoom), ran.length], asked ? [409, 1, 0] : [200, 0, 1]);
  });
}

test("a loopback address is one of three forms, and nothing else is", async () => {
  const { isLoopbackAddress } = await addressModule();
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(isLoopbackAddress(address), true, address);
  for (const address of ["192.0.2.1", "::ffff:192.0.2.1", "", undefined]) {
    assert.equal(isLoopbackAddress(address), false, String(address));
  }
});
