/**
 * @file A relayed request the proxy refuses is named in its log with the reason (torrent-tv/meta#591, OpenSpec change
 * `relayed-refusals-logged`, spec `loopback-forward`).
 *
 * The handler is the real one; the channel is a fake, the logger collects, and the local server is a stand-in on
 * 127.0.0.1 at a free port. No peer connection, no proxy route and no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf, typeOf } from "./helpers/contract-events.js";
import { startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, until } from "./helpers/wait.js";

/** A backstop only. */
const BOUND = 20_000;
/** `PARTIAL_REQUEST_TTL_MS`. */
const BODY_WAIT_MS = 60_000;
const VIEWER = `/viewers/${randomUUID()}`;
const PATH_REFUSED = "400: Invalid request path.";
const SIZE_REFUSED = "400: Request body size mismatch.";

class FakeChannel {
  constructor() {
    this.messages = [];
    this.frames = [];
  }

  getLabel() { return "proxy"; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow() {}
  sendMessage(text) { this.messages.push(JSON.parse(text)); }
  sendMessageBinary(frame) { this.frames.push(Buffer.from(frame)); }
  close() { this.closed?.(); this.closed = null; }
  say(event) { this.message(JSON.stringify(event)); }

  statusesOf(id) {
    return this.messages
      .filter((event) => typeOf(event) === "http.response" && event.causationid === id)
      .map(({ data }) => data.status);
  }

  ended(id) {
    return this.frames.some((frame) => frame.toString("ascii", 2, 2 + frame[1]) === id && (frame[0] & 1) === 1);
  }
}

const requestOf = (data = {}) =>
  eventOf("http.request", VIEWER, { method: "GET", path: "/healthz", query: "", headers: {}, bodyBytes: 0, ...data });
const postOf = (bodyBytes, data = {}) => requestOf({ method: "POST", path: "/api/sources", bodyBytes, ...data });

/** A handler on one open channel; `lines` holds what was logged, `warnings()` the warning lines. */
async function openChannel(t, { respond, session = "abcdefgh-session", port, withLogger = true } = {}) {
  const server = await startLoopbackServer(respond);
  t.after(() => server.close());
  const lines = [];
  const at = (level) => (line) => { lines.push({ level, line }); };
  const handler = createDataChannelHandler({
    proxyPort: port ?? server.port, proxyId: "p1", bodyRoom: roomFor(),
    ...(withLogger ? { logger: { info: at("info"), warn: at("warn"), error: at("error") } } : {})
  });
  const channel = new FakeChannel();
  handler.handleChannel(session, channel);
  t.after(() => channel.close());
  const warnings = () => lines.filter(({ level }) => level === "warn").map(({ line }) => line);
  return { server, channel, lines, warnings };
}

// A path outside the browser routes.

const REFUSED_PATHS = [
  ["a path", { path: "/media" }, "GET /media"],
  ["a path and a query", { path: "/media", query: "url=x" }, "GET /media?url=x"],
  ["a query written in the path", { path: "/media?url=x" }, "GET /media?url=x"],
  ["another method", { method: "DELETE", path: "/encode-input/1/0" }, "DELETE /encode-input/1/0"]
];

for (const [what, data, named] of REFUSED_PATHS) {
  test(`a request refused for ${what} writes one warning line with its method, path, status and reason`,
    { timeout: BOUND }, async (t) => {
      const { channel, warnings } = await openChannel(t);
      const request = requestOf(data);
      channel.say(request);
      assert.deepEqual(channel.statusesOf(request.id), [400]);
      assert.deepEqual(warnings(), [`[dc] Session abcdefgh: ${named} → ${PATH_REFUSED}`]);
    });
}

test("a refused request whose body has a stated size writes its line, and its frames add none",
  { timeout: BOUND }, async (t) => {
    const { channel, warnings } = await openChannel(t);
    const request = postOf(10, { path: "/media" });
    channel.say(request);
    channel.message(frameOf(request.id, Buffer.alloc(11), 1));
    assert.deepEqual(warnings(), [`[dc] Session abcdefgh: POST /media → ${PATH_REFUSED}`]);
  });

test("control characters of a refused path, query and session are escaped, and the line is one line",
  { timeout: BOUND }, async (t) => {
    const { channel, warnings } = await openChannel(t, { session: "ab\ncdefgh-session" });
    channel.say(requestOf({ path: "/media\nx\u001b", query: "a=1\r\nb=2" }));
    assert.deepEqual(warnings(), [
      `[dc] Session ab\\u000acdefg: GET /media\\u000ax\\u001b?a=1\\u000d\\u000ab=2 → ${PATH_REFUSED}`
    ]);
  });

test("the same request refused twice writes two lines of the same text", { timeout: BOUND },
  async (t) => {
    const { channel, warnings } = await openChannel(t);
    channel.say(requestOf({ path: "/media" }));
    channel.say(requestOf({ path: "/media" }));
    const line = `[dc] Session abcdefgh: GET /media → ${PATH_REFUSED}`;
    assert.deepEqual(warnings(), [line, line]);
  });

// A body that is not the stated size. Each entry: the frames as [bytes, last], and the bytes the line says came.

const WRONG_SIZES = [
  ["one frame with one byte too many", [[11, true]], 11],
  ["a frame that is not the last one and passes the size", [[11, false]], 11],
  ["two frames that together pass the size", [[6, false], [6, false]], 12],
  ["a last frame one byte too early", [[9, true]], 9],
  ["an empty last frame after part of the body", [[4, false], [0, true]], 4],
  ["an empty last frame and no other", [[0, true]], 0]
];

for (const [what, frames, received] of WRONG_SIZES) {
  test(`a body refused for ${what} writes one warning line with both sizes`, { timeout: BOUND },
    async (t) => {
      const { channel, warnings } = await openChannel(t);
      const request = postOf(10);
      channel.say(request);
      for (const [bytes, last] of frames) channel.message(frameOf(request.id, Buffer.alloc(bytes), last ? 1 : 0));
      channel.message(frameOf(request.id, Buffer.alloc(1), 1));
      assert.deepEqual(channel.statusesOf(request.id), [400]);
      assert.deepEqual(warnings(),
        [`[dc] Session abcdefgh: POST /api/sources → ${SIZE_REFUSED} (${received}B of 10B)`]);
    });
}

test("the line of a body of another size has the query and escapes control characters",
  { timeout: BOUND }, async (t) => {
    const { channel, warnings } = await openChannel(t, { session: "ab\ncdefgh-session" });
    const request = postOf(10, { path: "/api/a\nb", query: "a=1\nc" });
    channel.say(request);
    channel.message(frameOf(request.id, Buffer.alloc(9), 1));
    assert.deepEqual(warnings(), [
      `[dc] Session ab\\u000acdefg: POST /api/a\\u000ab?a=1\\u000ac → ${SIZE_REFUSED} (9B of 10B)`
    ]);
  });

test("the same body size refused twice writes two lines of the same text", { timeout: BOUND },
  async (t) => {
    const { channel, warnings } = await openChannel(t);
    for (let time = 0; time < 2; time += 1) {
      const request = postOf(10);
      channel.say(request);
      channel.message(frameOf(request.id, Buffer.alloc(9), 1));
    }
    const line = `[dc] Session abcdefgh: POST /api/sources → ${SIZE_REFUSED} (9B of 10B)`;
    assert.deepEqual(warnings(), [line, line]);
  });

// What keeps its lines.

test("a served request with a body of the stated size writes no warning", { timeout: BOUND }, async (t) => {
  const { channel, warnings } = await openChannel(t);
  const request = postOf(10);
  channel.say(request);
  channel.message(frameOf(request.id, Buffer.alloc(10), 1));
  await until(() => channel.ended(request.id), "the answer", { limitMs: 3_000 });
  assert.deepEqual(channel.statusesOf(request.id), [200]);
  assert.deepEqual(warnings(), []);
});

test("a route's own 400 writes its information line and no warning", { timeout: BOUND }, async (t) => {
  const { channel, lines, warnings } = await openChannel(t, {
    respond: (_request, res) => { res.writeHead(400); res.end("no"); }
  });
  const request = requestOf();
  channel.say(request);
  await until(() => channel.ended(request.id), "the answer", { limitMs: 3_000 });
  assert.equal(lines.filter(({ level, line }) => level === "info" && line === "[dc] GET /healthz → 400").length, 1);
  assert.deepEqual(warnings(), []);
});

test("a body that did not arrive in its time writes its own line and no other refusal line", { timeout: BOUND },
  async (t) => {
    const { channel, lines, warnings } = await openChannel(t);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    const request = postOf(10);
    channel.say(request);
    t.mock.timers.tick(BODY_WAIT_MS);
    assert.deepEqual(channel.statusesOf(request.id), [408]);
    assert.deepEqual(lines.filter(({ line }) => line.includes(request.id.slice(0, 8))).map(({ line }) => line),
      [`[dc] Session abcdefgh: dropped stale partial request ${request.id.slice(0, 8)} (0B)`]);
    assert.deepEqual(warnings(), []);
  });

test("a call that fails writes its error line as its only warning", { timeout: BOUND }, async (t) => {
  const gone = await startLoopbackServer();
  await gone.close();
  const { channel, warnings } = await openChannel(t, { port: gone.port });
  const request = requestOf();
  channel.say(request);
  await until(() => channel.ended(request.id), "the answer", { limitMs: 3_000 });
  assert.deepEqual(channel.statusesOf(request.id), [502]);
  assert.equal(warnings().length, 1);
  assert.ok(warnings()[0].startsWith(`[dc] GET /healthz requestId=${request.id} → error: `), warnings()[0]);
});

test("the id of a request still open writes the dropped-message line and no refusal line", { timeout: BOUND },
  async (t) => {
    const { channel, warnings } = await openChannel(t);
    const request = postOf(10);
    channel.say(request);
    channel.say(request);
    await settle(5);
    assert.equal(warnings().length, 1);
    assert.match(warnings()[0], /^\[contract\] dropped .*reason=duplicate/);
  });

test("without a logger both refusals are still answered 400", { timeout: BOUND }, async (t) => {
  const { channel } = await openChannel(t, { withLogger: false });
  const outside = requestOf({ path: "/media" });
  channel.say(outside);
  const short = postOf(10);
  channel.say(short);
  channel.message(frameOf(short.id, Buffer.alloc(9), 1));
  assert.deepEqual([channel.statusesOf(outside.id), channel.statusesOf(short.id)], [[400], [400]]);
});
