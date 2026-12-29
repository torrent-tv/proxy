/**
 * @file A body on a data channel is taken only while there is room for it, and every end of its request gives the room
 * back (torrent-tv/meta#588, OpenSpec change `body-by-free-memory`, specs `request-body-room` and `link-messages`).
 *
 * The handler is the real one; the channels are fakes and the proxy's own HTTP server is a stand-in on 127.0.0.1 at a
 * free port. The room is a stand-in too, for one body at a time, except where a check says that it is the real rule.
 * No peer connection, no route, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { JUDGED_BYTES, roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf, typeOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { cutOffAfter, startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, turnsUntil, until as untilWithin } from "./helpers/wait.js";

/** A backstop only. */
const BOUND = 20_000;
/** A bound short enough that a missing behaviour fails the test quickly. */
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });
const VIEWER = `/viewers/${randomUUID()}`;
/** `PARTIAL_REQUEST_TTL_MS`. */
const BODY_WAIT_MS = 60_000;
/** The need of a body of `JUDGED_BYTES` by the real rule. */
const NEED = 39_550_403;
const BODY = Buffer.alloc(JUDGED_BYTES, 97);

class FakeChannel {
  constructor() {
    /** @type {any[]} */
    this.messages = [];
    /** @type {Buffer[]} */
    this.frames = [];
  }

  getLabel() { return "proxy"; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  sendMessage(text) { this.messages.push(JSON.parse(text)); }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }
  close() { this.closed?.(); this.closed = null; }
  say(event) { this.message(JSON.stringify(event)); }

  /** The answer to a request: its statuses, its type of content and its body, and whether its last frame came. */
  answerTo(id) {
    const responses = this.messages.filter((event) => typeOf(event) === "http.response" && event.causationid === id);
    const frames = this.frames.filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === id);
    return {
      statuses: responses.map(({ data }) => data.status),
      type: responses[0]?.data.headers["content-type"],
      ended: frames.some((frame) => (frame[0] & 1) === 1),
      text: frames.map((frame) => frame.toString("utf8", 2 + frame[1])).join("")
    };
  }
}

const requestOf = (data = {}) =>
  eventOf("http.request", VIEWER, { method: "POST", path: "/api/sources", query: "", headers: {}, bodyBytes: JUDGED_BYTES, ...data });
const cancelOf = (id) => eventOf("http.cancel", VIEWER, {}, { causationid: id });

/** A handler over a room, forwarding to a stand-in server that answers by `respond`; `open` makes a channel. */
async function startHandler(t, { bodyRoom = roomFor({ bodies: 1 }), respond } = {}) {
  const server = await startLoopbackServer(respond);
  t.after(() => server.close());
  const handler = createDataChannelHandler({
    proxyPort: server.port, proxyId: "p1", logger: recordingLogger(), bodyRoom,
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 })
  });
  const open = () => {
    const channel = new FakeChannel();
    handler.handleChannel("abcdefgh-session", channel);
    t.after(() => channel.close());
    return channel;
  };
  return { server, bodyRoom, open };
}

/** Whether a judged body stated now is taken; the request of a taken one is cancelled at once. */
function takesAnother(open) {
  const channel = open();
  const request = requestOf();
  channel.say(request);
  const { statuses } = channel.answerTo(request.id);
  channel.say(cancelOf(request.id));
  assert.ok(statuses.length === 0 || (statuses.length === 1 && statuses[0] === 409), String(statuses));
  return statuses.length === 0;
}

// Every end.

/** A local server that never answers. */
const silent = () => {};
/** The whole body in two frames, the second one last. */
function sendBody(channel, id) {
  channel.message(frameOf(id, BODY.subarray(0, 1_000), 0));
  channel.message(frameOf(id, BODY.subarray(1_000), 1));
}
/** Sends the body and waits until the request runs: the local server has it. */
async function run({ channel, id, server }) {
  sendBody(channel, id);
  await until(() => server.requests.length === 1, "the request at the local server");
}
const part = ({ channel, id }) => channel.message(frameOf(id, BODY.subarray(0, 1_000), 0));

/**
 * What a request ends by: `before` brings it to where it still holds its promise, `end` ends it. `status`: the answer
 * the page gets, null for none.
 */
const ENDS = [
  ["is answered", {
    respond: (_request, res) => { res.end("stored"); }, before: part, status: 200,
    end: ({ channel, id }) => channel.message(frameOf(id, BODY.subarray(1_000), 1))
  }],
  ["is cancelled by the page between two frames", {
    before: part, end: ({ channel, id }) => channel.say(cancelOf(id)), status: null
  }],
  ["is cancelled by the page before its first frame", {
    before: () => {}, end: ({ channel, id }) => channel.say(cancelOf(id)), status: null
  }],
  ["is cancelled by the page while it runs", {
    respond: silent, before: run, end: ({ channel, id }) => channel.say(cancelOf(id)), status: null
  }],
  ["has more bytes than stated", {
    before: part, end: ({ channel, id }) => channel.message(frameOf(id, BODY, 0)), status: 400
  }],
  ["has its last frame too early", {
    before: part, end: ({ channel, id }) => channel.message(frameOf(id, null, 1)), status: 400
  }],
  ["loses its channel while the body arrives", {
    before: part, end: ({ channel }) => channel.close(), status: null
  }],
  ["loses its channel while it runs", {
    respond: silent, before: run, end: ({ channel }) => channel.close(), status: null
  }],
  ["has an answer that breaks off", {
    respond: cutOffAfter(10, 100), before: part, status: 200,
    end: ({ channel, id }) => channel.message(frameOf(id, BODY.subarray(1_000), 1))
  }],
  ["has an answer that cannot be sent", {
    respond: (_request, res) => { res.end("stored"); }, before: part, status: null,
    end({ channel, id }) {
      channel.sendMessage = () => { throw new Error("fixture: the channel takes nothing"); };
      channel.message(frameOf(id, BODY.subarray(1_000), 1));
    }
  }],
  ["has a body that cannot be joined", {
    before: part, status: null,
    end({ channel, id, t }) {
      const last = frameOf(id, BODY.subarray(1_000), 1);
      const join = t.mock.method(Buffer, "concat", () => { throw new RangeError("fixture: no memory"); });
      try { channel.message(last); } finally { join.mock.restore(); }
    }
  }]
];

for (const [what, { respond, before, end, status }] of ENDS) {
  test(`a request that ${what} gives its room back, and holds it until then`, { timeout: BOUND }, async (t) => {
    const { server, bodyRoom, open } = await startHandler(t, { respond });
    const channel = open();
    const request = requestOf();
    const scene = { t, channel, server, id: request.id };
    channel.say(request);
    await before(scene);
    assert.equal(takesAnother(open), false, "while the request goes on");
    assert.equal(takesAnother(open), false, "a refused body gives nothing back");
    await end(scene);
    await until(() => bodyRoom.held() === 0, "the promise given back");
    assert.equal(takesAnother(open), true);
    assert.deepEqual(channel.answerTo(request.id).statuses, status === null ? [] : [status]);
  });
}

test("a request whose local server cannot be reached gives its room back, and holds it until then",
  { timeout: BOUND }, async (t) => {
    let fail;
    t.mock.method(globalThis, "fetch", () => new Promise((_resolve, reject) => { fail = reject; }));
    const { bodyRoom, open } = await startHandler(t);
    const channel = open();
    const request = requestOf();
    channel.say(request);
    sendBody(channel, request.id);
    await until(() => fail, "the call of the local server");
    assert.equal(takesAnother(open), false);
    fail(new Error("fixture: connection refused"));
    await until(() => bodyRoom.held() === 0, "the promise given back");
    assert.equal(takesAnother(open), true);
    assert.deepEqual(channel.answerTo(request.id).statuses, [502]);
  });

test("a request that is being answered holds its room until the last byte of the answer",
  { timeout: BOUND }, async (t) => {
    let finish;
    const { bodyRoom, open } = await startHandler(t, {
      respond: (_request, res) => { res.write("first"); finish = () => res.end("last"); }
    });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    sendBody(channel, request.id);
    await until(() => channel.answerTo(request.id).text === "first", "the first bytes of the answer");
    assert.equal(takesAnother(open), false);
    finish();
    await until(() => bodyRoom.held() === 0, "the promise given back");
    assert.deepEqual(channel.answerTo(request.id), { statuses: [200], type: undefined, ended: true, text: "firstlast" });
  });

test("a body that has not arrived in its time gives its room back then, not before", { timeout: BOUND },
  async (t) => {
    const { open } = await startHandler(t);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    part({ channel, id: request.id });
    t.mock.timers.tick(BODY_WAIT_MS - 1);
    assert.equal(takesAnother(open), false);
    t.mock.timers.tick(1);
    assert.equal(takesAnother(open), true);
    assert.deepEqual(channel.answerTo(request.id).statuses, [408]);
  });

test("a request that ended by the rest of its body does not end again when its time has passed",
  { timeout: BOUND }, async (t) => {
    const { server, open } = await startHandler(t, { respond: silent });
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    sendBody(channel, request.id);
    await turnsUntil(() => server.requests.length === 1, "the request at the local server");
    t.mock.timers.tick(BODY_WAIT_MS);
    assert.equal(takesAnother(open), false, "the request still runs");
    assert.deepEqual(channel.answerTo(request.id).statuses, []);
  });

// What asks.

test("the room is asked with the stated length and with who asks, escaped, and only for a request that can run",
  { timeout: BOUND }, async (t) => {
    const { bodyRoom, open } = await startHandler(t, { bodyRoom: roomFor() });
    const channel = open();
    const request = requestOf({ path: "/api/a\nb", query: "a=1" });
    channel.say(request);
    channel.say({ ...request, data: { ...request.data, bodyBytes: JUDGED_BYTES + 1 } });
    channel.say(requestOf({ path: "/media" }));
    assert.deepEqual(bodyRoom.bodies, [{ bytes: JUDGED_BYTES, what: "Session abcdefgh: POST /api/a\\u000ab" }]);
    assert.equal(bodyRoom.held(), 1);
  });

// The refusal.

test("a body without room is answered 409 with the outcome and the reason, and no figure of the proxy",
  { timeout: BOUND }, async (t) => {
    const { server, open } = await startHandler(t, { bodyRoom: roomFor({ bodies: 0 }) });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    const { statuses, type, ended, text } = channel.answerTo(request.id);
    assert.deepEqual([statuses, type, ended], [[409], "application/problem+json", true]);
    assert.deepEqual(JSON.parse(text), {
      type: "about:blank", title: "Conflict", status: 409, detail: "This proxy has no memory for this request now.",
      outcome: "no-capacity", reason: "memory", figures: null
    });
    sendBody(channel, request.id);
    await settle(5);
    assert.deepEqual(channel.answerTo(request.id).statuses, [409], "the frames that come later are ignored");
    assert.equal(server.connections(), 0);
  });

test("the id of a refused request may be used again", { timeout: BOUND }, async (t) => {
  const { server, open } = await startHandler(t, { bodyRoom: roomFor({ bodies: 0 }) });
  const channel = open();
  const request = requestOf();
  channel.say(request);
  assert.deepEqual(channel.answerTo(request.id).statuses, [409]);
  channel.say({ ...request, data: { ...request.data, method: "GET", bodyBytes: 0 } });
  await until(() => channel.answerTo(request.id).statuses.length === 2, "the answer of the local server");
  assert.deepEqual(channel.answerTo(request.id).statuses, [409, 200]);
  assert.equal(server.requests.length, 1);
});

// With the real rule.

/** The real `BodyRoom` over a stated free memory. */
async function realRoom(free) {
  const { BodyRoom } = await import("../../services/transport/body-room.js");
  return new BodyRoom({ freeBytes: () => free, logger: recordingLogger() });
}

test("by the real rule one body of all the free memory is taken, the next is refused, and taken after the answer",
  { timeout: BOUND }, async (t) => {
    const { server, open } = await startHandler(t, { bodyRoom: await realRoom(NEED) });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    assert.equal(takesAnother(open), false);
    sendBody(channel, request.id);
    await until(() => channel.answerTo(request.id).ended, "the answer");
    await settle(5);
    assert.deepEqual(server.requests[0].body.equals(BODY), true);
    assert.equal(takesAnother(open), true);
  });

for (const [what, free, promised] of [["nothing is free", 0, false], ["another body was promised all of it", NEED, true]]) {
  test(`a seek and a viewer report reach the local server while ${what}`, { timeout: BOUND }, async (t) => {
    const { server, open } = await startHandler(t, { bodyRoom: await realRoom(free) });
    const channel = open();
    if (promised) channel.say(requestOf());
    assert.equal(takesAnother(open), false);
    for (const [path, bodyBytes] of [["/api/seek", 105], ["/api/report", 59_960]]) {
      const request = requestOf({ path, bodyBytes });
      channel.say(request);
      channel.message(frameOf(request.id, BODY.subarray(0, bodyBytes), 1));
      await until(() => channel.answerTo(request.id).ended, `the answer to ${path}`);
      assert.deepEqual(channel.answerTo(request.id).statuses, [200]);
    }
    assert.deepEqual(server.requests.map(({ url, body }) => [url, body.length]), [["/api/seek", 105], ["/api/report", 59_960]]);
  });
}
