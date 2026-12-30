/**
 * @file A body on a data channel arrives only while there is room for it, is promised its memory when it is whole, and
 * every end of its request gives that back (torrent-tv/meta#588, OpenSpec changes `body-by-free-memory` and
 * `body-promised-when-whole`, specs `request-body-room` and `link-messages`).
 *
 * The handler is the real one; the channels are fakes and the proxy's own HTTP server is a stand-in on 127.0.0.1 at a
 * free port. The room is a stand-in too, for one body at a time, except where a check says that it is the real rule.
 * No peer connection, no route, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createReader, createWriter } from "../../contract/replica.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { viewerRelationsFor } from "../../services/viewer/choices.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { createViewerStores } from "../../services/viewer/ViewerStores.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { JUDGED_BYTES, MESSAGE_BYTES, roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf, typeOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { cutOffAfter, startLoopbackServer } from "./helpers/loopback-server.js";
import { NO_MATERIAL } from "./helpers/no-material.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";
import { settle, turnsUntil, until as untilWithin } from "./helpers/wait.js";
import { createWire, openPage } from "./support/viewer-page.js";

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
  /** What the channel has not sent yet, in bytes. */
  queued = 0;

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
  bufferedAmount() { return this.queued; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow(callback) { this.drained = callback; }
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

const ALIVE = { bytesSent: 0, bytesReceived: 0 };

/**
 * A handler over a room, forwarding to a stand-in server that answers by `respond`; `open` makes a channel of a
 * connection, and `snapshotOf` is what the transport knows of one.
 */
async function startHandler(t, { bodyRoom = roomFor({ bodies: 1 }), respond, snapshotOf = () => ALIVE, stores } = {}) {
  const server = await startLoopbackServer(respond);
  t.after(() => server.close());
  const lines = [];
  const handler = createDataChannelHandler({
    proxyPort: server.port, proxyId: "p1", logger: recordingLogger((line) => { lines.push(line); }), bodyRoom,
    getTransportSnapshot: snapshotOf,
    onStoreEvent: stores?.receive,
    onStoreClosed: stores?.disconnected
  });
  const open = (session = "abcdefgh-session") => {
    const channel = new FakeChannel();
    handler.handleChannel(session, channel);
    t.after(() => channel.close());
    return channel;
  };
  return { server, bodyRoom, open, lines, handler };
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

/** What ends a request before its last frame. `status`: the answer the page gets, null for none. */
const EARLY_ENDS = [
  ["is cancelled by the page between two frames", {
    before: part, end: ({ channel, id }) => channel.say(cancelOf(id)), status: null
  }],
  ["is cancelled by the page before its first frame", {
    before: () => {}, end: ({ channel, id }) => channel.say(cancelOf(id)), status: null
  }],
  ["has more bytes than stated", {
    before: part, end: ({ channel, id }) => channel.message(frameOf(id, BODY, 0)), status: 400
  }],
  ["has its last frame too early", {
    before: part, end: ({ channel, id }) => channel.message(frameOf(id, null, 1)), status: 400
  }],
  ["loses its channel while the body arrives", {
    before: part, end: ({ channel }) => channel.close(), status: null
  }]
];

for (const [what, { before, end, status }] of EARLY_ENDS) {
  test(`a request that ${what} keeps no other body out until then, and has nothing to give back`,
    { timeout: BOUND }, async (t) => {
      const { server, bodyRoom, open } = await startHandler(t);
      const channel = open();
      const request = requestOf();
      const scene = { channel, id: request.id };
      channel.say(request);
      before(scene);
      assert.equal(takesAnother(open), true, "while the body arrives");
      end(scene);
      assert.deepEqual([bodyRoom.bodies, bodyRoom.held(), bodyRoom.givenBack()], [[], 0, 0]);
      assert.equal(takesAnother(open), true);
      assert.deepEqual(channel.answerTo(request.id).statuses, status === null ? [] : [status]);
      assert.equal(server.connections(), 0);
    });
}

/** A local server that keeps each answer until the check gives it. */
function keptAnswers() {
  const answers = [];
  return { respond: (request, res) => { answers.push((answer) => answer(request, res)); }, answers };
}
const stored = (_request, res) => { res.end("stored"); };

/** What ends a request whose body is here. `status` as above. */
const LATE_ENDS = [
  ["is answered", { end: ({ give }) => give(stored), status: 200 }],
  ["is cancelled by the page while it runs", { end: ({ channel, id }) => channel.say(cancelOf(id)), status: null }],
  ["loses its channel while it runs", { end: ({ channel }) => channel.close(), status: null }],
  ["has an answer that breaks off", { end: ({ give }) => give(cutOffAfter(10, 100)), status: 200 }],
  ["has an answer that cannot be sent", {
    end({ channel, give }) {
      channel.sendMessage = () => { throw new Error("fixture: the channel takes nothing"); };
      give(stored);
    },
    status: null
  }]
];

for (const [what, { end, status }] of LATE_ENDS) {
  test(`a request that ${what} gives its room back, and holds it from its last frame until then`, { timeout: BOUND },
    async (t) => {
      const { respond, answers } = keptAnswers();
      const { server, bodyRoom, open } = await startHandler(t, { respond });
      const channel = open();
      const request = requestOf();
      channel.say(request);
      sendBody(channel, request.id);
      assert.equal(takesAnother(open), false, "from the last frame");
      assert.equal(takesAnother(open), false, "a refused body gives nothing back");
      await until(() => server.requests.length === 1, "the request at the local server");
      assert.equal(takesAnother(open), false, "while the request runs");
      end({ channel, id: request.id, give: answers[0] });
      await until(() => bodyRoom.held() === 0, "the promise given back");
      assert.equal(bodyRoom.givenBack(), 1);
      assert.equal(takesAnother(open), true);
      assert.deepEqual(channel.answerTo(request.id).statuses, status === null ? [] : [status]);
    });
}

test("a body is promised its memory before it is joined, and one that cannot be joined gives it back",
  { timeout: BOUND }, async (t) => {
    const { bodyRoom, open } = await startHandler(t);
    const channel = open();
    const request = requestOf();
    channel.say(request);
    part({ channel, id: request.id });
    const last = frameOf(request.id, BODY.subarray(1_000), 1);
    const heldAtJoin = [];
    const join = t.mock.method(Buffer, "concat", () => {
      heldAtJoin.push(bodyRoom.held());
      throw new RangeError("fixture: no memory");
    });
    try { channel.message(last); } finally { join.mock.restore(); }
    assert.deepEqual(heldAtJoin, [1]);
    await until(() => bodyRoom.held() === 0, "the promise given back");
    assert.equal(takesAnother(open), true);
    assert.deepEqual(channel.answerTo(request.id).statuses, []);
  });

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

test("a body that has not arrived in its time is answered then, not before, and keeps no other body out meanwhile",
  { timeout: BOUND }, async (t) => {
    const { bodyRoom, open } = await startHandler(t);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    part({ channel, id: request.id });
    t.mock.timers.tick(BODY_WAIT_MS - 1);
    assert.equal(takesAnother(open), true);
    assert.deepEqual(channel.answerTo(request.id).statuses, []);
    t.mock.timers.tick(1);
    assert.deepEqual(channel.answerTo(request.id).statuses, [408]);
    assert.deepEqual([bodyRoom.held(), bodyRoom.givenBack()], [0, 0]);
  });

test("a body that has not arrived in its time has a line that says how many of its bytes are here", { timeout: BOUND },
  async (t) => {
    const { open, lines } = await startHandler(t);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    part({ channel, id: request.id });
    t.mock.timers.tick(BODY_WAIT_MS);
    assert.deepEqual(lines.filter((line) => line.includes("stale partial")),
      [`[dc] Session abcdefgh: dropped stale partial request ${request.id.slice(0, 8)} (1000B)`]);
  });

test("a frame that brings no byte of the body is not kept until the body is joined", { timeout: BOUND }, async (t) => {
  const { server, open } = await startHandler(t);
  const channel = open();
  const request = requestOf();
  channel.say(request);
  const frames = [null, BODY.subarray(0, 1_000), null, BODY.subarray(1_000)]
    .map((payload, at) => frameOf(request.id, payload, at === 3 ? 1 : 0));
  const concat = Buffer.concat;
  const joined = [];
  const join = t.mock.method(Buffer, "concat", (parts, ...rest) => {
    joined.push(parts.map(({ length }) => length));
    return concat.call(Buffer, parts, ...rest);
  });
  try { for (const frame of frames) channel.message(frame); } finally { join.mock.restore(); }
  assert.deepEqual(joined, [[1_000, JUDGED_BYTES - 1_000]]);
  await until(() => server.requests.length === 1, "the request at the local server");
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

test("a channel that closes ends its own requests and not those of another channel of its connection",
  { timeout: BOUND }, async (t) => {
    const { respond, answers } = keptAnswers();
    const { server, bodyRoom, open } = await startHandler(t, { bodyRoom: roomFor(), respond });
    const [closing, staying] = [open(), open()];
    const [first, second] = [requestOf(), requestOf()];
    closing.say(first);
    sendBody(closing, first.id);
    await until(() => server.requests.length === 1, "the first request at the local server");
    staying.say(second);
    sendBody(staying, second.id);
    await until(() => server.requests.length === 2, "the second request at the local server");
    closing.close();
    await until(() => bodyRoom.held() < 2, "the promise of the closed channel given back");
    answers[1](stored);
    await until(() => staying.answerTo(second.id).ended, "the answer on the other channel");
    assert.equal(staying.answerTo(second.id).text, "stored");
    assert.deepEqual(closing.answerTo(first.id).statuses, []);
  });

for (const [what, arrive] of [["whose body is arriving", part], ["that runs", run]]) {
  test(`a request ${what} is not open once its channel has closed`, { timeout: BOUND }, async (t) => {
    const { server, open, handler } = await startHandler(t, { respond: silent });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    await arrive({ channel, id: request.id, server });
    assert.equal(handler.isRequestOpen(request.id), true);
    channel.close();
    assert.equal(handler.isRequestOpen(request.id), false);
  });
}

test("a request whose body does not have the stated size is no longer open", { timeout: BOUND }, async (t) => {
  const { open, handler } = await startHandler(t);
  const channel = open();
  const request = requestOf();
  channel.say(request);
  assert.equal(handler.isRequestOpen(request.id), true);
  channel.message(frameOf(request.id, BODY.subarray(0, 1_000), 1));
  assert.deepEqual(channel.answerTo(request.id).statuses, [400]);
  assert.equal(handler.isRequestOpen(request.id), false);
});

// A connection that is gone without a close event of its channels.

/** `TRANSPORT_HEARTBEAT_MS`, and how many of them in a row may find no transport: `TRANSPORT_UNKNOWN_HEARTBEATS`. */
const HEARTBEAT_MS = 5_000;
const UNKNOWN_HEARTBEATS = 3;
const LOST = "abcdefgh-lost";
const KEPT = "ijklmnop-kept";

/**
 * A handler whose clock is held and whose local server sends the first bytes of each answer. `answering` brings a
 * request to where its answer waits for a channel that sends nothing; `lose` makes the transport forget `LOST`; `pass`
 * lets time pass.
 */
async function startLosing(t) {
  const known = new Set([LOST, KEPT]);
  const finishes = new Map();
  const { bodyRoom, open, handler } = await startHandler(t, {
    bodyRoom: roomFor(),
    respond: ({ url }, res) => { res.write("first"); finishes.set(url, () => res.end("last")); },
    snapshotOf: (session) => (known.has(session) ? ALIVE : null)
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const answering = async (channel, path = "/api/sources") => {
    channel.queued = 1;
    const request = requestOf({ path });
    channel.say(request);
    sendBody(channel, request.id);
    await turnsUntil(() => channel.answerTo(request.id).text === "first", "the first bytes of the answer");
    return request.id;
  };
  /** One second at a time: a clock moved at once gives every reading of that stretch the same moment. */
  const pass = (ms) => {
    for (let left = ms; left > 0; left -= 1_000) t.mock.timers.tick(Math.min(left, 1_000));
  };
  return { bodyRoom, open, handler, answering, finishes, pass, lose: () => { known.delete(LOST); } };
}

for (const [what, channels] of [["one channel", 1], ["two channels", 2]]) {
  test(`a connection of ${what} that the transport no longer knows gives the room of its requests back, not before`,
    { timeout: BOUND }, async (t) => {
      const { bodyRoom, open, answering, lose, pass } = await startLosing(t);
      const opened = Array.from({ length: channels }, () => open(LOST));
      for (const channel of opened) await answering(channel);
      pass(HEARTBEAT_MS);
      lose();
      pass(UNKNOWN_HEARTBEATS * HEARTBEAT_MS - 1);
      await settle(20);
      assert.equal(bodyRoom.held(), channels, "a reading less is a gap");
      pass(1);
      await turnsUntil(() => bodyRoom.held() === 0, "the promises given back");
      assert.equal(bodyRoom.givenBack(), channels);
    });
}

test("a body that was arriving on a connection that is gone is dropped, and its time brings no answer",
  { timeout: BOUND }, async (t) => {
    const { bodyRoom, open, lose, pass } = await startLosing(t);
    const channel = open(LOST);
    lose();
    pass((UNKNOWN_HEARTBEATS - 1) * HEARTBEAT_MS);
    const request = requestOf();
    channel.say(request);
    part({ channel, id: request.id });
    pass(HEARTBEAT_MS + BODY_WAIT_MS);
    channel.message(frameOf(request.id, BODY.subarray(1_000), 1));
    assert.deepEqual([channel.answerTo(request.id).statuses, bodyRoom.bodies], [[], []]);
  });

test("a connection that is gone ends no request of another connection", { timeout: BOUND },
  async (t) => {
    const { bodyRoom, open, answering, finishes, lose, pass } = await startLosing(t);
    const [lost, kept] = [open(LOST), open(KEPT)];
    await answering(lost, "/api/lost");
    const id = await answering(kept, "/api/kept");
    lose();
    pass(UNKNOWN_HEARTBEATS * HEARTBEAT_MS);
    await turnsUntil(() => bodyRoom.held() < 2, "the promise of the lost connection given back");
    kept.queued = 0;
    kept.drained();
    finishes.get("/api/kept")();
    await turnsUntil(() => kept.answerTo(id).ended, "the answer of the other connection");
    assert.equal(kept.answerTo(id).text, "firstlast");
  });

test("a request of a connection that is gone is not open, its body here or not", { timeout: BOUND }, async (t) => {
  const { open, answering, lose, pass, handler } = await startLosing(t);
  const channel = open(LOST);
  const running = await answering(channel);
  const arriving = requestOf();
  channel.say(arriving);
  part({ channel, id: arriving.id });
  const openNow = () => [running, arriving.id].map((id) => handler.isRequestOpen(id));
  assert.deepEqual(openNow(), [true, true]);
  lose();
  pass(UNKNOWN_HEARTBEATS * HEARTBEAT_MS);
  assert.deepEqual(openNow(), [false, false]);
});

test("a close event that comes after its connection was found gone gives nothing back twice",
  { timeout: BOUND }, async (t) => {
    const { bodyRoom, open, answering, lose, pass } = await startLosing(t);
    const channel = open(LOST);
    await answering(channel);
    lose();
    pass(UNKNOWN_HEARTBEATS * HEARTBEAT_MS);
    await turnsUntil(() => bodyRoom.held() === 0, "the promise given back before the close event");
    channel.close();
    await settle(20);
    assert.equal(bodyRoom.givenBack(), 1);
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
    const asked = [{ bytes: JUDGED_BYTES, what: "Session abcdefgh: POST /api/a\\u000ab" }];
    assert.deepEqual([bodyRoom.stated, bodyRoom.bodies], [asked, []]);
    sendBody(channel, request.id);
    assert.deepEqual([bodyRoom.stated, bodyRoom.bodies], [asked, asked]);
  });

// The refusal.

/** The body of an answer that says there is no memory. */
const NO_MEMORY = {
  type: "tag:webauth.courses,2026:no-capacity", title: "This proxy has no capacity for this now", status: 409, detail: "This proxy has no memory for this request now.",
  reason: "memory", figures: null
};

test("a body without room is answered 409 with the problem and the reason, and no figure of the proxy",
  { timeout: BOUND }, async (t) => {
    const { server, open } = await startHandler(t, { bodyRoom: roomFor({ bodies: 0 }) });
    const channel = open();
    const request = requestOf();
    channel.say(request);
    const { statuses, type, ended, text } = channel.answerTo(request.id);
    assert.deepEqual([statuses, type, ended], [[409], "application/problem+json", true]);
    assert.deepEqual(JSON.parse(text), NO_MEMORY);
    sendBody(channel, request.id);
    await settle(5);
    assert.deepEqual(channel.answerTo(request.id).statuses, [409], "the frames that come later are ignored");
    assert.equal(server.connections(), 0);
  });

for (const [when, arrives, refuse] of [
  ["while it arrives", () => false, () => {}],
  ["when it is whole", () => true, ({ channel, id, bodyRoom }) => {
    bodyRoom.take(JUDGED_BYTES, "another");
    channel.message(frameOf(id, BODY.subarray(1_000), 1));
  }]
]) {
  test(`a body refused ${when} has one answer, 409 with the reason, is not forwarded, and its id may be used again`,
    { timeout: BOUND }, async (t) => {
      const { server, bodyRoom, open } = await startHandler(t, { bodyRoom: roomFor({ bodies: 1, arrives }) });
      t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
      const channel = open();
      const request = requestOf();
      channel.say(request);
      assert.deepEqual(channel.answerTo(request.id).statuses, []);
      part({ channel, id: request.id });
      refuse({ channel, id: request.id, bodyRoom });
      const { statuses, type, ended, text } = channel.answerTo(request.id);
      assert.deepEqual([statuses, type, ended], [[409], "application/problem+json", true]);
      assert.deepEqual(JSON.parse(text), NO_MEMORY);
      assert.equal(bodyRoom.givenBack(), 0);

      sendBody(channel, request.id);
      t.mock.timers.tick(BODY_WAIT_MS);
      await settle(5);
      assert.deepEqual(channel.answerTo(request.id).statuses, [409], "neither later frames nor the time answer again");
      assert.equal(server.connections(), 0);

      channel.say({ ...request, data: { ...request.data, method: "GET", bodyBytes: 0 } });
      await turnsUntil(() => channel.answerTo(request.id).statuses.length === 2, "the answer of the local server");
      assert.deepEqual(channel.answerTo(request.id).statuses, [409, 200]);
    });
}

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

for (const [when, arrives, refuse] of [
  ["while it arrives", () => false, () => {}],
  ["when it is whole", () => true, ({ channel, id, bodyRoom }) => {
    bodyRoom.take(JUDGED_BYTES, "another");
    channel.message(frameOf(id, BODY.subarray(1_000), 1));
  }]
]) {
  test(`a request whose body is refused ${when} is no longer open, and no entry is made for it`,
    { timeout: BOUND }, async (t) => {
      const { bodyRoom, open, handler } = await startHandler(t, { bodyRoom: roomFor({ bodies: 1, arrives }) });
      const viewers = new Viewers();
      const viewerId = VIEWER.slice("/viewers/".length);
      viewers.present(viewerId);
      const { noteGivenOutput, givenOutputOf } = viewerRelationsFor(viewers, { isRequestOpen: handler.isRequestOpen });
      const channel = open();
      const request = requestOf();
      channel.say(request);
      assert.equal(handler.isRequestOpen(request.id), true);
      noteGivenOutput(viewerId, "picture", 720, 1, "output", request.id);
      part({ channel, id: request.id });
      refuse({ channel, id: request.id, bodyRoom });
      assert.deepEqual(channel.answerTo(request.id).statuses, [409]);
      assert.equal(handler.isRequestOpen(request.id), false);
      noteGivenOutput(viewerId, "picture", 720, 2, "output", request.id);
      assert.deepEqual([1, 2].map((segment) => givenOutputOf(viewerId, "picture", 720, segment)), ["output", ""],
        "the entry made while the request was open is there; none is made after the refusal");
    });
}

// With the real rule.

/** The real `BodyRoom` over a stated free memory, a number or a function that reads it. */
async function realRoom(free) {
  const { BodyRoom } = await import("../../services/transport/body-room.js");
  return new BodyRoom({ freeBytes: typeof free === "function" ? free : () => free, logger: recordingLogger() });
}

test("by the real rule the first of two bodies to be whole is taken and the other refused, and taken after the answer",
  { timeout: BOUND }, async (t) => {
    const { respond, answers } = keptAnswers();
    const { server, open } = await startHandler(t, { bodyRoom: await realRoom(2 * NEED - 1), respond });
    const [slow, quick] = [open(), open()].map((channel) => ({ channel, id: "" }));
    const send = (scene) => {
      const request = requestOf();
      scene.id = request.id;
      scene.channel.say(request);
      part(scene);
    };
    const finish = ({ channel, id }) => channel.message(frameOf(id, BODY.subarray(1_000), 1));
    const statusesOf = ({ channel, id }) => channel.answerTo(id).statuses;
    send(slow);
    send(quick);
    finish(quick);
    finish(slow);
    assert.deepEqual([statusesOf(slow), statusesOf(quick)], [[409], []]);
    await until(() => answers.length === 1, "the request at the local server");
    answers[0](stored);
    await until(() => quick.channel.answerTo(quick.id).ended, "the answer");
    await settle(5);

    send(slow);
    finish(slow);
    await until(() => answers.length === 2, "the second request at the local server");
    answers[1](stored);
    await until(() => slow.channel.answerTo(slow.id).ended, "the second answer");
    assert.deepEqual([statusesOf(slow), statusesOf(quick)], [[200], [200]]);
    assert.deepEqual(server.requests.map(({ body }) => body.equals(BODY)), [true, true]);
  });

test("by the real rule a body is refused when as many of its bytes as one message has are here and the memory has fallen",
  { timeout: BOUND }, async (t) => {
    let free = NEED;
    const { open } = await startHandler(t, { bodyRoom: await realRoom(() => free) });
    const channel = open();
    const { id, ...request } = requestOf();
    channel.say({ id, ...request });
    free -= 1;
    channel.message(frameOf(id, BODY.subarray(0, MESSAGE_BYTES - 1), 0));
    channel.message(frameOf(id, null, 0));
    assert.deepEqual(channel.answerTo(id).statuses, [], "the bytes of the body count, not those of its frames");
    channel.message(frameOf(id, BODY.subarray(0, 1), 0));
    assert.deepEqual(channel.answerTo(id).statuses, [409]);
  });

const SHORT_OF_MEMORY = [["nothing is free", 0, false], ["another body was promised all of it", NEED, true]];

/** A handler over the real rule with `free` bytes; `promised`: with a body that holds all of them. */
async function startShort(t, { free, promised, ...options }) {
  const bodyRoom = await realRoom(free);
  const started = await startHandler(t, {
    bodyRoom, respond: ({ url }, res) => { if (url !== "/api/sources") res.end("ok"); }, ...options
  });
  const channel = started.open();
  if (promised) {
    const other = requestOf();
    channel.say(other);
    await run({ channel, id: other.id, server: started.server });
  }
  assert.equal(takesAnother(started.open), false);
  return { ...started, channel };
}

for (const [what, free, promised] of SHORT_OF_MEMORY) {
  test(`a seek and a report of the viewer's store reach it while ${what}, with no room asked`, { timeout: BOUND }, async (t) => {
    const viewers = new Viewers();
    const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null, touch() {} },
      viewerPlaybackState: new ViewerPlaybackState(), invalidateWaits() {}, planEncodersSoon() {} });
    const reported = [];
    const stores = createViewerStores({ createReader, createWriter, log: () => {}, now: Date.now, sessionsOf: () => [], material: NO_MATERIAL, intents: {
      adoptSeek: (viewerId, change) => viewerRequests.adoptSeek(viewerId, change), picture() {}, subtitles() {},
      report: (_viewerId, report) => { reported.push(report.seekId); } } });
    const { open, bodyRoom } = await startShort(t, { free, promised, stores });
    const channel = open();
    const asked = t.mock.method(bodyRoom, "expect");
    // The connection is that of one viewer, the one whose requests it has carried.
    const page = openPage(VIEWER.slice("/viewers/".length));
    const wire = createWire();
    const end = page.connect((text) => wire.carry(() => channel.message(text)));
    channel.sendMessage = (text) => { wire.carry(() => end.take(text)); };
    page.say({ file: { sourceKey: "torrent:abc", fileIndex: 0 }, seek: { id: SEEK_A, positionSeconds: 100 } });
    await wire.quiet();
    assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
    assert.equal(viewers.get(page.viewerId).seek.id, SEEK_A);
    page.say({ report: reportOf(SEEK_A, 130) });
    await wire.quiet();
    assert.deepEqual([reported, asked.mock.callCount()], [[SEEK_A], 0]);
  });

  test(`a small body of an existing route reaches the local server while ${what}`, { timeout: BOUND }, async (t) => {
    const { server, channel } = await startShort(t, { free, promised });
    const sent = [["/api/playback-plan", 105], ["/api/client-logs", 59_960]];
    for (const [path, bodyBytes] of sent) {
      const request = requestOf({ path, bodyBytes });
      channel.say(request);
      channel.message(frameOf(request.id, BODY.subarray(0, bodyBytes), 1));
      await until(() => channel.answerTo(request.id).ended, `the answer to ${path}`);
      assert.deepEqual(channel.answerTo(request.id).statuses, [200]);
    }
    assert.deepEqual(server.requests.slice(promised ? 1 : 0).map(({ url, body }) => [url, body.length]), sent);
  });
}
