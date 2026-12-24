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
const MAX_BODY = 32 * 1024 * 1024;
/** `PARTIAL_REQUEST_TTL_MS` of the handler. */
const BODY_WAIT_MS = 60_000;
const INBOUND = ["link.ping", "link.report", "link.tunnel-unseen", "http.request", "http.cancel"];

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
  const seen = { lines: [], present: [], hints: [] };
  const write = (level) => (line) => { seen.lines.push(line); if (line.startsWith("[contract]")) assert.equal(level, "warn", line); };
  const handler = createDataChannelHandler({
    proxyPort: 9,
    proxyId: "p1",
    logger: { info: write("info"), warn: write("warn"), error: write("error") },
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerPresent: (consumerId) => { seen.present.push(consumerId); },
    onTunnelUnseen: (tag) => { seen.hints.push(tag); },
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

/** The proxy's own HTTP server as a stand-in, a handler forwarding to it and one channel. */
async function startServed(t, respond) {
  const server = await startLoopbackServer(respond);
  t.after(() => server.close());
  const proxy = startHandler(t, { proxyPort: server.port });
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
  { type: "tunnel-unseen" }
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
      const { lines, present, hints, open } = startHandler(t);
      const channel = open();
      channel.say(event);
      assert.deepEqual(droppedLines(lines), [`[contract] dropped type=${type} reason=schema path=${path.slice(0, 64)} from=abcdefgh`], what);
      assert.deepEqual([channel.texts, channel.frames, present, hints], [[], [], [], []], what);
      assert.equal(lines.some((line) => line.startsWith("[dc-far]")), false, what);
      assertAnswersPing(channel);
      channel.close();
    }
    assert.equal(fetches.mock.callCount(), 0);
  });
}

test("a viewer's name still comes in its old form, and one without a name names nobody", { timeout: BOUND }, (t) => {
  const { lines, present, open } = startHandler(t);
  const channel = open("proxy-control");
  channel.say({ type: "viewer", consumerId: "viewer-1" });
  channel.say({ type: "viewer" });
  assert.deepEqual(present, ["viewer-1"]);
  assert.deepEqual(droppedLines(lines), []);
  assertAnswersPing(channel);
});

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

test("a body announced one byte above 32 MiB is answered 413 at once; one of 32 MiB is waited for", { timeout: BOUND }, async (t) => {
  const { server, channel } = await startServed(t);
  const [over, fits] = [MAX_BODY + 1, MAX_BODY].map((bodyBytes) => requestOf({ method: "POST", path: "/api/sources", bodyBytes }));
  channel.say(fits);
  channel.say(over);
  await answered(channel, over.id);
  assertProblem(channel, over.id, 413, "Request body too large.");
  await settle(5);
  assert.deepEqual(channel.answerTo(fits.id).responses, []);
  assert.equal(server.connections(), 0);
});

test("a local server that cannot be reached is answered 502 with the error's message", { timeout: BOUND }, async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("fixture: connection refused"); });
  const { open } = startHandler(t);
  const channel = open();
  const request = requestOf();
  channel.say(request);
  await answered(channel, request.id);
  assertProblem(channel, request.id, 502, "fixture: connection refused");
});

test("a request that was answered, or that failed, is forgotten: its id may be used again", { timeout: BOUND }, async (t) => {
  const { lines, channel } = await startServed(t);
  const id = randomUUID();
  const wrong = [
    { path: "/media" },
    { method: "POST", path: "/api/sources", bodyBytes: MAX_BODY + 1 }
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

test("the proxy sends the link, identity and HTTP kinds through write and holds no old name of them", () => {
  const files = [...jsFilesUnder("services"), ...jsFilesUnder("bin")].map((file) => sourceOf(file));
  const sent = new Set(files.flatMap((source) => eventsSentBy(source).types));
  assert.deepEqual([...sent].sort(), ["http.cancel", "http.response", "identity.proof", "link.echo", "link.ping", "link.probe"]);
  const OLD = /\btype:\s*["'](?:pong|probe|ping|response-start|response-error|identity-proof|rtt-echo)["']/;
  assert.deepEqual(files.flatMap((source) => source.match(OLD) ?? []), []);
  assert.equal(PREFIX, "courses.webauth.");
});
