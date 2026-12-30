/**
 * @file What the proxy takes from a page and sends to it on a data channel: the
 * events of the message contract, checked before anything uses them
 * (torrent-tv/meta#574, AC 2.2, OpenSpec change `message-contract`, specs
 * `link-messages`, `delivery-probe-report` and `message-contract`).
 *
 * The handler is the real one; the channels are fakes and the proxy's own HTTP
 * server is a stand-in on 127.0.0.1. No peer connection, no route, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";
import test from "node:test";

import { PROBE_INTERVAL_MS } from "../../services/transport/delivery-probe.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { JUDGED_BYTES, roomFor } from "./helpers/body-room.js";
import { droppedLines, eventOf, frameOf, PREFIX, sampleOf, typeOf, UUID, wrongFields } from "./helpers/contract-events.js";
import { jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { eventsSentBy } from "./helpers/contract-senders.js";
import { cutOffAfter, startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, until as untilWithin } from "./helpers/wait.js";

/** A backstop only. */
const BOUND = 20_000;
/** A bound short enough that a missing behaviour fails the test quickly. */
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });
const VIEWER = `/viewers/${randomUUID()}`;
/** `PARTIAL_REQUEST_TTL_MS` of the handler. */
const BODY_WAIT_MS = 60_000;
const INBOUND = ["link.ping", "link.report", "link.sample", "link.tunnel-unseen", "http.request", "http.cancel"];

class FakeChannel {
  constructor(label) {
    this.label = label;
    /** @type {string[]} */
    this.texts = [];
    /** @type {Buffer[]} */
    this.frames = [];
  }

  getLabel() { return this.label; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  sendMessage(text) { this.texts.push(text); }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }
  close() { this.closed?.(); this.closed = null; }

  /** An event of the page, or any message as an object. */
  say(message) { this.message(JSON.stringify(message)); }

  /** The events of a type the page got. */
  events(type) { return this.texts.map((text) => JSON.parse(text)).filter((message) => typeOf(message) === type); }

  /** The answer to a request: its status, headers and body, and whether its last frame came. */
  answerTo(id) {
    const responses = this.events("http.response").filter((event) => event.causationid === id);
    const frames = this.frames.filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === id);
    return {
      responses,
      ended: frames.some((frame) => (frame[0] & 1) === 1),
      body: Buffer.concat(frames.map((frame) => frame.subarray(2 + frame[1])))
    };
  }
}

/** A handler, everything it told its callbacks and its log, and a way to open channels on it. */
function startHandler(t, options = {}) {
  const seen = { lines: [], present: [], hints: [], stores: [], closed: [], cancelled: [], ended: [], samples: [] };
  const write = (level) => (line) => { seen.lines.push(line); if (line.startsWith("[contract]")) assert.equal(level, "warn", line); };
  const handler = createDataChannelHandler({
    proxyPort: 9,
    proxyId: "p1",
    logger: { info: write("info"), warn: write("warn"), error: write("error") },
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerPresent: (consumerId) => { seen.present.push(consumerId); },
    onTunnelUnseen: (tag) => { seen.hints.push(tag); },
    bodyRoom: roomFor(),
    onStoreEvent: (connection, event) => { seen.stores.push({ connection, event }); },
    onStoreClosed: (connection) => { seen.closed.push(connection); },
    onRequestCancelled: (viewerId, requestId) => { seen.cancelled.push([viewerId, requestId]); },
    onLinkSample: (viewerId, sample) => { seen.samples.push([viewerId, sample]); },
    closeConnection: (sessionId) => { seen.ended.push(sessionId); },
    ...options
  });
  const open = (label = "proxy", sessionId = "abcdefgh-session") => {
    const channel = new FakeChannel(label);
    handler.handleChannel(sessionId, channel);
    t.after(() => channel.close());
    return channel;
  };
  return { ...seen, handler, open };
}

const STORE_TYPES = ["viewer.sync", "viewing.sync", "material.sync"];
/** An event of a store: the library's message, a question for the other side's clock. */
const storeEvent = (type, source = VIEWER) => eventOf(type, source, ["question", 1, ""], { subject: randomUUID() });

/** The proxy's own HTTP server as a stand-in, a handler forwarding to it and one channel. */
async function startServed(t, respond, options = {}) {
  const server = await startLoopbackServer(respond);
  t.after(() => server.close());
  const proxy = startHandler(t, { proxyPort: server.port, ...options });
  return { server, ...proxy, channel: proxy.open() };
}

const requestOf = (data = {}, source = VIEWER) =>
  eventOf("http.request", source, { method: "GET", path: "/healthz", query: "", headers: {}, bodyBytes: 0, ...data });
const cancelOf = (id, source = VIEWER) => eventOf("http.cancel", source, {}, { causationid: id });
const answered = (channel, id) => until(() => channel.answerTo(id).ended, `the last frame of the answer to ${id}`);

/** A ping is answered: the handler is alive and has handled everything before it. */
function assertAnswersPing(channel, source = VIEWER) {
  const ping = eventOf("link.ping", source);
  channel.say(ping);
  assert.equal(channel.events("link.echo").at(-1)?.causationid, ping.id, "the next valid message is handled");
}

// Each bad message.

/** Bad messages that are not one wrong field of one type: the message, and the type, reason and path of its line. */
const BAD_MESSAGES = [
  ["broken JSON", "{", "- reason=json path=-"],
  ["no object", "null", "- reason=json path=-"],
  ["an unknown type", JSON.stringify(eventOf("link.pong", VIEWER)), `${PREFIX}link.pong reason=type path=/type`],
  ["a type of the contract the proxy does not take", JSON.stringify(sampleOf("link.probe", VIEWER)), `${PREFIX}link.probe reason=type path=/type`],
  ["a sender of another kind", JSON.stringify(eventOf("link.ping", `/servers/${randomUUID()}`)), "link.ping reason=source path=/source"],
  ["an id that is no UUID", JSON.stringify(eventOf("link.ping", VIEWER, {}, { id: "1" })), "link.ping reason=schema path=/id"],
  ["a text above the bound", JSON.stringify(requestOf({ query: "q".repeat(262_144) })), "- reason=size path=-"]
];
for (const old of [
  { type: "request", requestId: "r", method: "GET", path: "/healthz" },
  { type: "request-start", requestId: "r", method: "GET", path: "/healthz", bodyBytes: 0 },
  { type: "request-cancel", requestId: "r" },
  { type: "ping", id: "1" },
  { type: "probe-echo", seen: { proxy: 1 }, report: { pending: 1 } },
  { type: "tunnel-unseen" },
  { type: "viewer", consumerId: "viewer-1" }
]) {
  BAD_MESSAGES.push([`the old form of ${old.type}`, JSON.stringify(old), `${old.type} reason=type path=/type`]);
}

for (const [what, text, said] of BAD_MESSAGES) {
  test(`a page's message that is ${what} is dropped with one line and does nothing`, { timeout: BOUND }, (t) => {
    const fetches = t.mock.method(globalThis, "fetch", async () => new Response("ok"));
    const { lines, present, hints, open } = startHandler(t);
    const channel = open();
    channel.message(text);
    assert.deepEqual(droppedLines(lines), [`[contract] dropped type=${said} from=abcdefgh`]);
    assert.deepEqual([channel.texts, channel.frames, present, hints], [[], [], [], []]);
    assert.equal(fetches.mock.callCount(), 0);
    assert.equal(lines.some((line) => line.startsWith("[dc-far]")), false);
    assertAnswersPing(channel);
  });
}

for (const type of INBOUND) {
  test(`${type} with one wrong field is dropped with the field's path and does nothing, whichever field it is`, { timeout: BOUND }, (t) => {
    const fetches = t.mock.method(globalThis, "fetch", async () => new Response("ok"));
    for (const { what, path, event } of wrongFields(type)) {
      const { lines, present, hints, samples, open } = startHandler(t);
      const channel = open();
      channel.say(event);
      assert.deepEqual(droppedLines(lines), [`[contract] dropped type=${type} reason=schema path=${path.slice(0, 64)} from=abcdefgh`], what);
      assert.deepEqual([channel.texts, channel.frames, present, hints, samples], [[], [], [], [], []], what);
      assert.equal(lines.some((line) => line.startsWith("[dc-far]")), false, what);
      assertAnswersPing(channel);
      channel.close();
    }
    assert.equal(fetches.mock.callCount(), 0);
  });
}

// Who sends.

test("the first valid event fixes the sender for every channel of the peer connection, and for no other", { timeout: BOUND }, (t) => {
  const { lines, hints, open } = startHandler(t);
  const control = open("proxy-control");
  const media = open("proxy");
  const other = `/viewers/${randomUUID()}`;
  // A bad event of another sender fixes nothing.
  control.say(eventOf("link.ping", other, { added: 1 }));
  assertAnswersPing(control);

  media.say(eventOf("link.tunnel-unseen", other));
  assert.deepEqual(hints, []);
  assert.equal(droppedLines(lines).at(-1), "[contract] dropped type=link.tunnel-unseen reason=source path=/source from=abcdefgh");
  assertAnswersPing(media);
  assert.equal(droppedLines(lines).length, 2);

  assertAnswersPing(open("proxy", "ijklmnop-session"), other);
});

for (const type of [...INBOUND, ...STORE_TYPES]) {
  test(`${type} names the viewer of its connection when it is the first valid message, once (AC 3.2)`, { timeout: BOUND }, (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response("ok"));
    const { present, open } = startHandler(t);
    const source = "/viewers/a%20b";
    const first = STORE_TYPES.includes(type) ? storeEvent(type, source) : sampleOf(type, source);
    const channel = open("proxy-control");
    channel.say({ ...first, data: "wrong" });
    assert.deepEqual(present, [], "a message that is dropped names nobody");
    channel.say(first);
    assert.deepEqual(present, ["a b"]);
    assertAnswersPing(channel, source);
    assertAnswersPing(open("proxy"), source);
    assert.deepEqual(present, ["a b"], "said once for the peer connection");
  });
}

// The stores.

test("a store's events are handed on with the connection of their channel, which answers there and is told closed once (AC 3.2, AC 4.1)", { timeout: BOUND }, (t) => {
  const { stores, closed, lines, open } = startHandler(t);
  const [one, other] = [open("proxy"), open("proxy-control")];
  const events = STORE_TYPES.map((type) => storeEvent(type));
  for (const event of events) one.say(event);
  other.say(events[0]);
  assert.deepEqual(stores.map(({ event }) => [event.type, event.source, event.subject, event.data]),
    [...events, events[0]].map(({ type, source, subject, data }) => [type.slice(PREFIX.length), source, subject, data]));
  const [first, second, also, third] = stores.map(({ connection }) => connection);
  assert.deepEqual([first === second, first === also], [true, true], "one connection for a channel");
  assert.notEqual(first, third);
  const subject = randomUUID();
  first.send({ type: "viewing.sync", subject, data: events[1].data });
  assert.equal(one.events("viewing.sync").length, 1);
  const [sent] = one.events("viewing.sync");
  assert.deepEqual([sent.source, sent.subject, sent.data], ["/proxies/p1", subject, events[1].data]);
  assert.deepEqual(other.texts, []);
  one.close();
  assert.deepEqual(closed, [first]);
  other.close();
  assert.deepEqual(closed, [first, third]);
  assert.deepEqual(droppedLines(lines), []);
});

test("a store that ends its connection ends the whole peer connection of that viewer, and no other (AC 3.2)", { timeout: BOUND }, (t) => {
  const { stores, ended, open } = startHandler(t);
  open("proxy", "one-session").say(storeEvent("viewer.sync"));
  open("proxy", "other-session").say(storeEvent("viewer.sync", `/viewers/${randomUUID()}`));
  assert.deepEqual(ended, []);
  stores[0].connection.close();
  assert.deepEqual(ended, ["one-session"]);
});

test("a peer connection that has gone leaves no sender behind for the next of the same name", { timeout: BOUND }, (t) => {
  const { open } = startHandler(t);
  const first = open();
  assertAnswersPing(first);
  first.close();
  assertAnswersPing(open(), `/viewers/${randomUUID()}`);
});

test("the proxy's own source is its id, escaped", { timeout: BOUND }, (t) => {
  const { open } = startHandler(t, { proxyId: "k1/a b" });
  const channel = open();
  channel.say(eventOf("link.ping", VIEWER));
  assert.equal(channel.events("link.echo")[0]?.source, "/proxies/k1%2Fa%20b");
});

// A flood.

test("1 000 bad messages of 1 000 types on two channels write 20 lines and, when the connection has gone, how many more", { timeout: BOUND }, (t) => {
  const { lines, open } = startHandler(t);
  const channels = [open("proxy"), open("proxy-control")];
  for (let index = 0; index < 1_000; index += 1) channels[index % 2].say({ type: `t${index}` });
  assert.equal(droppedLines(lines).length, 20);
  channels[0].close();
  assert.equal(droppedLines(lines).length, 20, "one channel is still open");
  channels[1].close();
  assert.deepEqual(droppedLines(lines).slice(20), ["[contract] dropped more=980 from=abcdefgh"]);
});

test("a channel opened later on the same connection has no lines of its own", { timeout: BOUND }, (t) => {
  const { lines, open } = startHandler(t);
  const first = open("proxy");
  for (let index = 0; index < 20; index += 1) first.message("{");
  const second = open("proxy-control");
  first.close();
  second.message("{");
  assert.equal(droppedLines(lines).length, 20);
  second.close();
  assert.equal(droppedLines(lines).at(-1), "[contract] dropped more=1 from=abcdefgh");
});

// Probes and pings.

test("a page that says nothing gets one numbered probe on every channel each 500 ms", { timeout: BOUND }, (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const { open } = startHandler(t);
  const channels = ["proxy", "proxy-control", "proxy-fast"].map((label) => open(label));
  assert.equal(PROBE_INTERVAL_MS, 500);
  for (let tick = 0; tick < 3; tick += 1) t.mock.timers.tick(500);
  for (const channel of channels) {
    const probes = channel.events("link.probe");
    assert.deepEqual(probes.map(({ data }) => data), [
      { seq: 1, sentAt: 1_000_500 }, { seq: 2, sentAt: 1_001_000 }, { seq: 3, sentAt: 1_001_500 }
    ]);
    assert.ok(probes.every((probe) => probe.source === "/proxies/p1" && UUID.test(probe.id) && !("causationid" in probe) && !("subject" in probe)));
    assert.deepEqual(channel.texts, channels[0].texts, "one event goes to every channel of a tick");
  }
  assert.equal(new Set(channels[0].events("link.probe").map(({ id }) => id)).size, 3);
  assertAnswersPing(channels[0]);
  t.mock.timers.tick(500);
  assert.equal(channels[0].events("link.probe").length, 4, "and goes on once the page has spoken");
});

test("two pings are answered by two echoes on their channel, each with the id of its ping", { timeout: BOUND }, (t) => {
  const { open } = startHandler(t);
  const [asking, other] = [open("proxy-control"), open("proxy")];
  const pings = [eventOf("link.ping", VIEWER), eventOf("link.ping", VIEWER)];
  for (const ping of pings) asking.say(ping);
  const echoes = asking.events("link.echo");
  assert.deepEqual(echoes.map(({ causationid }) => causationid), pings.map(({ id }) => id));
  assert.ok(echoes.every(({ source, id }) => source === "/proxies/p1" && UUID.test(id)));
  assert.deepEqual(other.texts, []);
});

// Reports.

test("a report's numbers are taken, a null keeps the last, and a report with one wrong number changes none of them", { timeout: BOUND }, (t) => {
  // The probe's line is written every five seconds and prints the page's numbers.
  const REPORT_INTERVAL_MS = 5_000;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const { lines, open } = startHandler(t);
  const channel = open();
  const numbers = (report) => {
    channel.say(eventOf("link.report", VIEWER, {
      seen: {}, seenAt: {}, sentAt: Date.now(),
      report: { visibility: "?", loopLagMs: 0, handlerMaxMs: 0, transportBytesReceived: 0, channels: {}, pending: 0, ...report }
    }));
    lines.length = 0;
    for (let at = 0; at < REPORT_INTERVAL_MS; at += PROBE_INTERVAL_MS) t.mock.timers.tick(PROBE_INTERVAL_MS);
    const said = lines.findLast((line) => line.startsWith("[dc-probe]"));
    return said.match(/\b(?:peerBytes|peerLoopLag|peerWaiting)=\S+/g) ?? [];
  };
  const known = ["peerBytes=still", "peerLoopLag=7ms", "peerWaiting=2"];
  const first = { loopLagMs: 7, pending: 2, transportBytesReceived: 100 };
  assert.deepEqual(numbers(first), ["peerBytes=advancing", ...known.slice(1)]);

  assert.deepEqual(numbers({ ...first, transportBytesReceived: null }), known, "null keeps the last value");
  assert.deepEqual(numbers(first), known, "so the same value again is no advance");
  for (const field of ["pending", "transportBytesReceived", "loopLagMs"]) {
    for (const wrong of [undefined, -1, "9"]) {
      // The other two numbers are new and right: they are not taken either.
      assert.deepEqual(numbers({ loopLagMs: 9, pending: 9, transportBytesReceived: 900, [field]: wrong }), known, `${field}=${wrong}`);
    }
  }
  assert.deepEqual(numbers({ loopLagMs: 0, pending: 0, transportBytesReceived: 0 }), ["peerBytes=still", "peerLoopLag=0ms", "peerWaiting=0"], "zero is a number");
});

test("each link sample is told once with its sender, whatever channel it came on, and is answered by nothing (AC 3.2)", { timeout: BOUND }, (t) => {
  const { samples, lines, open } = startHandler(t);
  const media = open("proxy"), control = open("proxy-control");
  const other = open("proxy", "ijklmnop-session");
  const [first, second, third] = [20, 40, 60].map((mbps) => ({ mbps, medianMbps: null, startedAt: 1, completedAt: 2, clockEpoch: 0 }));
  media.say(eventOf("link.sample", "/viewers/a%20b", first));
  // The same facts again are a sample of their own.
  control.say(eventOf("link.sample", "/viewers/a%20b", second));
  control.say(eventOf("link.sample", "/viewers/a%20b", second));
  other.say(eventOf("link.sample", VIEWER, third));
  assert.deepEqual(samples, [["a b", first], ["a b", second], ["a b", second], [VIEWER.slice("/viewers/".length), third]]);
  assert.deepEqual([media.texts, control.texts, other.texts], [[], [], []]);
  assert.deepEqual(droppedLines(lines), []);
});

test("a report with a wrong number is one line with the path of the field", { timeout: BOUND }, (t) => {
  for (const field of ["pending", "transportBytesReceived", "loopLagMs"]) {
    for (const wrong of [undefined, -1, "9"]) {
      const { lines, open } = startHandler(t);
      const report = sampleOf("link.report", VIEWER);
      report.data.report[field] = wrong;
      open().say(report);
      assert.deepEqual(droppedLines(lines), [`[contract] dropped type=link.report reason=schema path=/data/report/${field} from=abcdefgh`]);
    }
  }
});

// Requests.

test("a request without a body starts at once and is answered by one event and frames under its id", { timeout: BOUND }, async (t) => {
  const { server, channel } = await startServed(t, (_request, res) => { res.writeHead(206, { "x-made": "here" }); res.end("bytes"); });
  const request = requestOf({ path: "/api/sources", query: "a=1", headers: { accept: "x/y" } });
  channel.say(request);
  await answered(channel, request.id);
  const { responses, body } = channel.answerTo(request.id);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].source, "/proxies/p1");
  assert.equal(responses[0].data.status, 206);
  assert.equal(responses[0].data.headers["x-made"], "here");
  assert.equal(body.toString(), "bytes");
  assert.deepEqual(channel.frames.map((frame) => frame[0]), [...channel.frames.slice(1).map(() => 0), 1], "only the last frame has bit 0");
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].url, "/api/sources?a=1");
  assert.equal(server.requests[0].headers.accept, "x/y");
  assert.equal(server.requests[0].headers["x-ttv-forwarded-request-id"], request.id);
});

/** Ten bytes that are no UTF-8, so that a body carried as text would arrive changed. */
const BODY = Buffer.from([0, 0xff, 0xfe, 0x80, 1, 2, 3, 0xc3, 0x28, 9]);

for (const [what, parts] of [
  ["one last frame", [[BODY, 1]]],
  ["two frames", [[BODY.subarray(0, 4), 0], [BODY.subarray(4), 1]]],
  ["a frame and an empty last one", [[BODY, 0], [null, 1]]]
]) {
  test(`a POST whose ten bytes come in ${what} reaches the local server once, with that body, when they are all there`, { timeout: BOUND }, async (t) => {
    const { server, channel } = await startServed(t, (_request, res) => { res.writeHead(201, { "x-made": "here" }); res.end("stored"); });
    const request = requestOf({ method: "POST", path: "/api/sources", bodyBytes: BODY.length });
    channel.say(request);
    for (const [bytes, flags] of parts) {
      await settle(5);
      assert.equal(server.connections(), 0, "nothing starts before the last frame");
      channel.message(frameOf(request.id, bytes, flags));
    }
    await answered(channel, request.id);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, "POST");
    assert.deepEqual(server.requests[0].body, BODY);
    const { responses, body } = channel.answerTo(request.id);
    assert.deepEqual(responses.map(({ data }) => [data.status, data.headers["x-made"]]), [[201, "here"]]);
    assert.equal(body.toString(), "stored");
  });
}

const duplicateLine = "[contract] dropped type=http.request reason=duplicate path=/id from=abcdefgh";

test("a request with the id of one still running is dropped, and the first is answered as if it had not come", { timeout: BOUND }, async (t) => {
  let answer;
  const { server, lines, channel } = await startServed(t, (_request, res) => { answer = () => res.end("first"); });
  const request = requestOf({ path: "/api/first" });
  channel.say(request);
  await until(() => answer, "the first request at the local server");
  channel.say({ ...request, data: { ...request.data, path: "/api/second" } });
  channel.say({ ...request, data: { ...request.data, method: "POST", bodyBytes: 3 } });
  assert.deepEqual(droppedLines(lines), [duplicateLine, duplicateLine]);
  answer();
  await answered(channel, request.id);
  await settle(5);
  assert.deepEqual(server.requests.map(({ url }) => url), ["/api/first"]);
  assert.equal(channel.answerTo(request.id).responses.length, 1);
  assert.equal(channel.answerTo(request.id).body.toString(), "first");
  assert.deepEqual(channel.events("http.cancel"), []);
});

test("a request with the id of one still receiving its body is dropped, and the body goes on", { timeout: BOUND }, async (t) => {
  const { server, lines, channel } = await startServed(t);
  const request = requestOf({ method: "POST", path: "/api/first", bodyBytes: BODY.length });
  channel.say(request);
  channel.message(frameOf(request.id, BODY.subarray(0, 4), 0));
  channel.say({ ...request, data: { ...request.data, path: "/api/second" } });
  channel.say({ ...request, data: { ...request.data, path: "/api/third", method: "GET", bodyBytes: 0 } });
  assert.deepEqual(droppedLines(lines), [duplicateLine, duplicateLine]);
  channel.message(frameOf(request.id, BODY.subarray(4), 1));
  await answered(channel, request.id);
  await settle(5);
  assert.deepEqual(server.requests.map(({ url }) => url), ["/api/first"]);
  assert.deepEqual(server.requests[0].body, BODY);
  assert.equal(channel.answerTo(request.id).responses.length, 1);
});

test("a frame that is none is dropped with one line, and the request it names goes on", { timeout: BOUND }, async (t) => {
  const { server, lines, channel } = await startServed(t);
  const request = requestOf({ method: "POST", path: "/api/sources", bodyBytes: BODY.length });
  channel.say(request);
  const whole = frameOf(request.id, BODY, 1);
  const bad = [Buffer.alloc(0), Buffer.from([1]), whole.subarray(0, 20), ...[2, 3, 4, 129].map((flags) => frameOf(request.id, BODY, flags))];
  for (const frame of bad) channel.message(frame);
  assert.deepEqual(droppedLines(lines), bad.map(() => "[contract] dropped type=- reason=frame path=- from=abcdefgh"));
  channel.message(whole);
  await answered(channel, request.id);
  assert.deepEqual(server.requests.map(({ body }) => body), [BODY]);
});

test("a well-formed frame of a request nobody knows is ignored without a line", { timeout: BOUND }, (t) => {
  const { lines, open } = startHandler(t);
  const channel = open();
  channel.message(frameOf(randomUUID(), BODY, 0));
  channel.message(frameOf(randomUUID(), null, 1));
  assert.deepEqual(droppedLines(lines), []);
  assert.deepEqual([channel.texts, channel.frames], [[], []]);
  assertAnswersPing(channel);
});

// Failures before a status.

/** One answer with a problem body, whole, and nothing else about the request. */
function assertProblem(channel, id, status, detail) {
  const { responses, body, ended } = channel.answerTo(id);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].data.status, status);
  assert.match(responses[0].data.headers["content-type"], /^application\/problem\+json/);
  assert.equal(ended, true, "the problem body is ended");
  assert.deepEqual(JSON.parse(body.toString("utf8")), { type: "about:blank", title: STATUS_CODES[status], status, detail });
  assert.deepEqual(channel.events("http.cancel"), []);
}

test("a path that is no browser route is answered 400 and no connection is opened", { timeout: BOUND }, async (t) => {
  const { server, lines, channel } = await startServed(t);
  for (const path of ["/encode-input/1/0", "/media", "/api/../media", "api/sources", ""]) {
    const request = requestOf({ path });
    channel.say(request);
    await answered(channel, request.id);
    assertProblem(channel, request.id, 400, "Invalid request path.");
  }
  assert.equal(server.connections(), 0);
  assert.deepEqual(droppedLines(lines), [], "a bad path is answered, not dropped");
});

for (const [what, bodyBytes, parts] of [
  ["fewer bytes than announced", 11, [[BODY, 1]]],
  ["no byte of those announced", 1, [[null, 1]]],
  ["more bytes than announced", 9, [[BODY, 1]]],
  ["more bytes than announced before the last frame", 9, [[BODY, 0]]]
]) {
  test(`a body with ${what} is answered 400 and does not reach the local server`, { timeout: BOUND }, async (t) => {
    const { server, channel } = await startServed(t);
    const request = requestOf({ method: "POST", path: "/api/sources", bodyBytes });
    channel.say(request);
    for (const [bytes, flags] of parts) channel.message(frameOf(request.id, bytes, flags));
    await answered(channel, request.id);
    assertProblem(channel, request.id, 400, "Request body size mismatch.");
    channel.message(frameOf(request.id, BODY, 1));
    await settle(5);
    assert.equal(channel.answerTo(request.id).responses.length, 1, "a later frame of it is ignored");
    assert.equal(server.connections(), 0);
  });
}

test("a body that has not arrived in its time is answered 408, not before", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const fetches = t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const { open } = startHandler(t);
  const channel = open();
  const request = requestOf({ method: "POST", path: "/api/sources", bodyBytes: BODY.length });
  channel.say(request);
  channel.message(frameOf(request.id, BODY.subarray(0, 4), 0));
  t.mock.timers.tick(BODY_WAIT_MS - 1);
  await settle(5);
  assert.deepEqual(channel.answerTo(request.id).responses, []);
  t.mock.timers.tick(1);
  await settle(5);
  assertProblem(channel, request.id, 408, "Request body not received.");
  channel.message(frameOf(request.id, BODY.subarray(4), 1));
  await settle(5);
  assertProblem(channel, request.id, 408, "Request body not received.");
  assert.equal(fetches.mock.callCount(), 0, "the rest of the body comes too late");
});

test("a local server that cannot be reached is answered 502, and the error's message is in the log alone", { timeout: BOUND }, async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("fixture: connection\nrefused"); });
  const { lines, open } = startHandler(t);
  const channel = open();
  const request = requestOf();
  channel.say(request);
  await answered(channel, request.id);
  assertProblem(channel, request.id, 502, "The proxy's own server did not answer.");
  assert.equal(lines.filter((line) => String(line.line ?? line).endsWith("→ error: fixture: connection\\u000arefused")).length, 1);
});

test("a request that was answered, or that failed, is forgotten: its id may be used again", { timeout: BOUND }, async (t) => {
  const { lines, channel } = await startServed(t, undefined, { bodyRoom: roomFor({ bodies: 0 }) });
  const id = randomUUID();
  const wrong = [
    { path: "/media" },
    { method: "POST", path: "/api/sources", bodyBytes: JUDGED_BYTES }
  ];
  for (const [index, data] of wrong.entries()) {
    channel.say({ ...requestOf(data), id });
    await until(() => channel.answerTo(id).responses.length === index + 1, "the answer to the failed request");
    await settle(5);
  }
  for (const count of [3, 4]) {
    channel.say({ ...requestOf({ path: "/api/sources" }), id });
    assert.deepEqual(droppedLines(lines), []);
    await until(() => channel.answerTo(id).responses.length === count, "the answer of the local server");
    await settle(5);
    assert.equal(channel.answerTo(id).responses.at(-1).data.status, 200);
  }
});

// Cancellations.

test("a cancellation between two frames of a body ends the request without an answer", { timeout: BOUND }, async (t) => {
  const { server, lines, channel } = await startServed(t);
  // A second request of the same shape is not cancelled: it is answered, so the first would have been.
  const [left, kept] = ["/api/left", "/api/kept"].map((path) => requestOf({ method: "POST", path, bodyBytes: BODY.length }));
  for (const request of [left, kept]) {
    channel.say(request);
    channel.message(frameOf(request.id, BODY.subarray(0, 4), 0));
  }
  channel.say(cancelOf(left.id));
  for (const request of [left, kept]) channel.message(frameOf(request.id, BODY.subarray(4), 1));
  await answered(channel, kept.id);
  await settle(5);
  assert.deepEqual(server.requests.map(({ url }) => url), ["/api/kept"]);
  assert.deepEqual(channel.answerTo(left.id), { responses: [], ended: false, body: Buffer.alloc(0) });
  assert.equal(channel.texts.length, 1, "only the answer to the other request");
  assert.deepEqual(droppedLines(lines), []);
});

test("a cancellation of a running request aborts it and is answered by nothing", { timeout: BOUND }, async (t) => {
  let signal;
  t.mock.method(globalThis, "fetch", (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); });
  });
  const { lines, open } = startHandler(t);
  const channel = open();
  const request = requestOf();
  channel.say(request);
  assert.equal(signal?.aborted, false);
  channel.say(cancelOf(request.id));
  await settle(5);
  assert.equal(signal.aborted, true);
  assert.deepEqual([channel.texts, channel.frames], [[], []]);
  assert.deepEqual(droppedLines(lines), []);
});

test("a cancellation of a request nobody knows is ignored without a line", { timeout: BOUND }, (t) => {
  const { lines, open } = startHandler(t);
  const channel = open();
  channel.say(cancelOf(randomUUID()));
  assert.deepEqual([channel.texts, channel.frames, droppedLines(lines)], [[], [], []]);
  assertAnswersPing(channel);
});

test("a request is open from its arrival until its answer, its cancellation or the end of its channel, and no unknown one is (AC 3.2)", { timeout: BOUND }, async (t) => {
  const answers = [];
  const { handler, channel } = await startServed(t, (_request, res) => { answers.push(() => res.end("done")); });
  const arrives = async (event) => {
    channel.say(event);
    const count = answers.length + 1;
    await until(() => answers.length === count, "the request at the local server");
    assert.equal(handler.isRequestOpen(event.id), true);
    return event.id;
  };
  assert.equal(handler.isRequestOpen(randomUUID()), false);
  const finished = await arrives(requestOf());
  answers[0]();
  await answered(channel, finished);
  await until(() => !handler.isRequestOpen(finished), "the answered request to be over");
  const cancelled = await arrives(requestOf());
  const left = await arrives(requestOf());
  channel.say(cancelOf(cancelled));
  assert.equal(handler.isRequestOpen(cancelled), false, "at once, before its answer has ended");
  assert.equal(handler.isRequestOpen(left), true, "another request goes on");
  channel.close();
  assert.equal(handler.isRequestOpen(left), false);
});

test("every cancellation is told with its sender: of a running request, of one answered whole and of one nobody knows (AC 3.2)", { timeout: BOUND }, async (t) => {
  let answer;
  const { cancelled, channel } = await startServed(t, (_request, res) => { answer = () => res.end("done"); });
  const [finished, running] = [requestOf(), requestOf()];
  channel.say(finished);
  await until(() => answer, "the request at the local server");
  answer();
  await answered(channel, finished.id);
  assert.deepEqual(cancelled, [], "an answer is no cancellation");
  channel.say(running);
  const unknown = randomUUID();
  for (const id of [finished.id, running.id, unknown]) channel.say(cancelOf(id));
  const viewerId = VIEWER.slice("/viewers/".length);
  assert.deepEqual(cancelled, [finished.id, running.id, unknown].map((id) => [viewerId, id]));
});

test("an answer that breaks off after its status ends in one cancellation with the error, and no last frame", { timeout: BOUND }, async (t) => {
  const { channel } = await startServed(t, cutOffAfter(1_000, 5_000));
  const request = requestOf({ path: "/stream" });
  channel.say(request);
  await until(() => channel.events("http.cancel").length > 0, "the cancellation of the cut-off answer");
  await settle(5);
  const [cancel, ...more] = channel.events("http.cancel");
  assert.deepEqual(more, []);
  assert.equal(cancel.causationid, request.id);
  assert.equal(cancel.source, "/proxies/p1");
  assert.equal(typeof cancel.data.reason, "string");
  assert.notEqual(cancel.data.reason, "");
  const { responses, ended, body } = channel.answerTo(request.id);
  assert.deepEqual(responses.map(({ data }) => data.status), [200]);
  assert.equal(ended, false, "a last frame was sent for a cut-off body");
  assert.equal(body.length, 1_000);
});

// What the code sends (AC 2.1): the check of the document reads the same list.

test("the proxy sends the link, identity, HTTP and store kinds through write and holds no old name of them", () => {
  const files = [...jsFilesUnder("services"), ...jsFilesUnder("bin")].map((file) => sourceOf(file));
  const sent = new Set(files.flatMap((source) => eventsSentBy(source).types));
  assert.deepEqual([...sent].sort(), ["http.cancel", "http.response", "identity.proof", "link.echo", "link.ping", "link.probe", "material.sync",
    "proxy.sync", "server.sync", "viewer.sync", "viewing.sync"]);
  const OLD = /\btype:\s*["'](?:pong|probe|ping|response-start|response-error|identity-proof|rtt-echo)["']/;
  assert.deepEqual(files.flatMap((source) => source.match(OLD) ?? []), []);
  assert.equal(PREFIX, "courses.webauth.");
});

test("no message the proxy sends has a form of its own: lines, chapters, advice and ended sessions are facts of its stores (AC 4.1)", () => {
  const OWN = /\btype:\s*["'](?:subtitle-cues|chapters-changed|viewing-advice|session-gone)["']/;
  assert.deepEqual([...jsFilesUnder("services"), ...jsFilesUnder("bin")].filter((file) => OWN.test(sourceOf(file))), []);
});
