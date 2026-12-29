/**
 * @file Where the time of a local read goes, as the log states it
 * (torrent-tv/meta#591, OpenSpec change `fragment-read-parts`).
 *
 * The `[net-debug] sent` line states the parts of the reads of the body and
 * nothing of the hand-over to the channel or of the wait for its queue, which it
 * counts apart; it states how much the local connection had carried before the
 * answer. A fragment that is read whole before it is answered has a
 * `[fragment-file]` line of its own. Measuring changes no answer.
 *
 * The channel is a fake; the local server is a stand-in on 127.0.0.1 at a free
 * port or a fake `fetch`; a fragment is a file in a temporary directory and the
 * serving's host is a set of fakes. No peer connection, no proxy route, no
 * encoder and no torrent is started.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import diagnosticsChannel from "node:diagnostics_channel";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { SegmentServing } from "../../services/server/SegmentServing.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { forwardToLoopback, LoopbackRefusal } from "../../services/transport/loopback-forward.js";
import { logger } from "../../utils/logger.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { startLoopbackServer } from "./helpers/loopback-server.js";
import { settle, until as untilWithin } from "./helpers/wait.js";

/** Loaded per check: `utils/thread-time.js`. */
const threadTimeModule = () => import("../../utils/thread-time.js");

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 10_000;
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });

const VIEWER = `/viewers/${randomUUID()}`;
const requestOf = (requestPath) =>
  eventOf("http.request", VIEWER, { method: "GET", path: requestPath, query: "", headers: {}, bodyBytes: 0 });

const FRAGMENT_PATH = "/transcode/0123456789abcdef/segment-00001.mp4";

// ── The `sent` line ──────────────────────────────────────────────────────────

/**
 * A channel whose library queue takes each body frame and is emptied on the
 * next turn, with a call at the hand-over and one at the emptying.
 */
class QueueingChannel {
  constructor({ onHandOver = () => {}, onDrain = null } = {}) {
    this.queued = 0;
    /** @type {any[]} events sent to the browser */
    this.messages = [];
    /** @type {Buffer[]} binary body frames sent to the browser */
    this.frames = [];
    this.low = null;
    this.closed = null;
    this.message = () => {};
    this.onHandOver = onHandOver;
    this.onDrain = onDrain;
  }

  getLabel() { return "proxy"; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return this.queued; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow(callback) { this.low = callback; }
  sendMessage(message) { this.messages.push(JSON.parse(message)); }

  sendMessageBinary(frame) {
    this.frames.push(Buffer.from(frame));
    if ((frame[0] & 1) === 1) return;
    this.onHandOver();
    if (!this.onDrain) return;
    this.queued = frame.length;
    setImmediate(() => {
      this.onDrain();
      this.queued = 0;
      this.low?.();
    });
  }

  close() { this.closed?.(); }

  /** Body frames for one request: `{ done, payload }`. */
  framesOf(requestId) {
    return this.frames
      .filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === requestId)
      .map((frame) => ({ done: (frame[0] & 1) === 1, payload: frame.subarray(2 + frame[1]) }));
  }

  /** The events about one request: `{ type, data }`. */
  about(requestId) {
    return this.messages
      .filter((message) => message.causationid === requestId)
      .map((message) => ({ type: typeOf(message), data: message.data }));
  }
}

/** A handler with one open channel, and the `sent` lines it has written. */
function openChannel(t, { proxyPort = 9090, threadTime, channel = new QueueingChannel() } = {}) {
  const lines = [];
  const handler = createDataChannelHandler({
    proxyPort,
    proxyId: "p1",
    logger: recordingLogger((line) => lines.push(line)),
    threadTime
  });
  handler.handleChannel("parts-peer", channel);
  t.after(() => channel.close());
  return { channel, sent: () => lines.filter((line) => line.startsWith("[net-debug] sent ")) };
}

/** Sends one request and waits for its `sent` line. */
async function answered({ channel, sent }, requestPath = FRAGMENT_PATH) {
  const request = requestOf(requestPath);
  const before = sent().length;
  channel.message(JSON.stringify(request));
  await until(() => sent().length > before, `the sent line of ${requestPath}`);
  return { request, line: sent()[before] };
}

/** The fields the parts and their line add after `rate=`. */
const ADDED = / rate=\d+\.\dMbps read=(\[[^\]]*\]) drainTurns=(\d+) connBytes=(\d+|n\/a)$/;

/** `readMs`, the parts and the two fields after them, read out of a `sent` line. */
function partsOf(line) {
  const added = ADDED.exec(line);
  assert.ok(added, `no parts after rate= in: ${line}`);
  const [, read, drainTurns, connBytes] = added;
  const fields = Object.fromEntries(read.slice(1, -1).split(" ").map((field) => field.split("=")));
  return { readMs: Number(/ readMs=(\d+) /.exec(line)[1]), read, fields, drainTurns: Number(drainTurns), connBytes };
}

/**
 * Sources that move only when the check says so, and the thread time made of
 * them.
 */
async function fakeSources(runDelay) {
  const { createThreadTime } = await threadTimeModule();
  const at = { atMs: 0, turns: 0, idleMs: 0, cpuMs: 0, runqMs: 0 };
  const advance = (by) => {
    for (const [name, value] of Object.entries(by)) at[name] += value;
  };
  const threadTime = createThreadTime({
    now: () => at.atMs,
    loopCount: () => at.turns,
    loopIdle: () => at.idleMs,
    cpuMs: () => at.cpuMs,
    runDelay: runDelay ?? (() => at.runqMs)
  });
  return { advance, threadTime };
}

/**
 * A `fetch` whose body hands out one chunk per read, the sources moving by
 * `by` while it does. A read with no chunk ends the body.
 */
function fetchThatReads(t, advance, reads) {
  t.mock.method(globalThis, "fetch", async () => {
    let next = 0;
    const body = new ReadableStream({
      pull(controller) {
        const { chunk, by = {} } = reads[next];
        next += 1;
        advance(by);
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      }
    }, { highWaterMark: 0 });
    return new Response(body, { status: 200, headers: { "content-type": "video/mp4" } });
  });
}

/** Three chunks and the end of the body, each read moving the sources by its own amounts. */
const THREE_CHUNKS = [
  { chunk: new Uint8Array(100), by: { atMs: 10, turns: 3, cpuMs: 2, runqMs: 1, idleMs: 4 } },
  { chunk: new Uint8Array(200), by: { atMs: 5, cpuMs: 1 } },
  { chunk: new Uint8Array(300), by: { atMs: 8, turns: 1, cpuMs: 3, runqMs: 2, idleMs: 1 } },
  { by: { atMs: 4, turns: 1, cpuMs: 1, runqMs: 1, idleMs: 1 } }
];

/** What the sources do while a chunk is handed over: far more than during any read. */
const HAND_OVER = { atMs: 1000, turns: 50, cpuMs: 100, runqMs: 100, idleMs: 100 };

/** What they do while the channel's queue is emptied; 7 turns of it. */
const DRAIN = { atMs: 2000, turns: 7, cpuMs: 200, runqMs: 200, idleMs: 200 };

test("the sent line has the parts of the reads alone and the turns of the queue waits, after the fields it had",
  { timeout: BOUND }, async (t) => {
    const { advance, threadTime } = await fakeSources();
    fetchThatReads(t, advance, THREE_CHUNKS);
    const channel = new QueueingChannel({ onHandOver: () => advance(HAND_OVER), onDrain: () => advance(DRAIN) });
    const opened = openChannel(t, { threadTime, channel });

    const { request, line } = await answered(opened);

    assert.match(line, new RegExp(
      `^\\[net-debug\\] sent ${FRAGMENT_PATH.replaceAll(".", "\\.")} requestId=${request.id} bytes=600 ` +
      "fetchMs=\\d+ ttfbMs=\\d+ sendMs=\\d+ chunks=3 msgBytes=asread maxBuffered=0 bufferedAtEnd=0 " +
      "readMs=27 chanMs=\\d+ drainMs=\\d+ rate=\\d+\\.\\dMbps " +
      "read=\\[reads=4 waited=3 turns=5 cpuMs=7\\.0 runqMs=4\\.0 idleMs=6\\.0 restMs=10\\.0\\] " +
      // 7 turns in each of the 3 waits; no part of the hand-over's 50.
      "drainTurns=21 connBytes=n/a$"
    ));
    assert.equal(opened.channel.framesOf(request.id).at(-1).done, true);
  });

test("each sent line has the parts of its own answer and nothing of the answer before it",
  { timeout: BOUND }, async (t) => {
    const { advance, threadTime } = await fakeSources();
    fetchThatReads(t, advance, THREE_CHUNKS);
    const opened = openChannel(t, { threadTime, channel: new QueueingChannel({ onDrain: () => advance(DRAIN) }) });

    const first = partsOf((await answered(opened)).line);
    const second = partsOf((await answered(opened)).line);

    assert.deepEqual([second.read, second.drainTurns, second.readMs], [first.read, first.drainTurns, first.readMs]);
    assert.equal(second.drainTurns, 21);
  });

test("an empty body has one read, the one that ends it, and no queue wait",
  { timeout: BOUND }, async (t) => {
    const { advance, threadTime } = await fakeSources();
    fetchThatReads(t, advance, [{ by: { atMs: 6, turns: 2, cpuMs: 1, idleMs: 3 } }]);
    const opened = openChannel(t, { threadTime, channel: new QueueingChannel({ onDrain: () => advance(DRAIN) }) });

    const { line } = await answered(opened);

    assert.match(line, / chunks=0 /);
    const { read, drainTurns, readMs } = partsOf(line);
    assert.equal(read, "[reads=1 waited=1 turns=2 cpuMs=1.0 runqMs=0.0 idleMs=3.0 restMs=2.0]");
    assert.equal(drainTurns, 0);
    assert.equal(readMs, 6);
  });

test("an answer read from a real local server has a read for each chunk and one for the end, and its times add up to readMs",
  { timeout: BOUND }, async (t) => {
    const body = Buffer.alloc(3 * 1024 * 1024, 9);
    const server = await startLoopbackServer((_request, res) => res.end(body));
    t.after(() => server.close());
    const opened = openChannel(t, { proxyPort: server.port });

    const { request, line } = await answered(opened);

    const { fields, readMs, drainTurns } = partsOf(line);
    assert.equal(Number(fields.reads), Number(/ chunks=(\d+) /.exec(line)[1]) + 1);
    assert.equal(drainTurns, 0, "a queue that is always empty is not waited for");
    const times = [fields.cpuMs, fields.runqMs === "n/a" ? 0 : fields.runqMs, fields.idleMs, fields.restMs].map(Number);
    assert.ok(times.every(Number.isFinite), line);
    // `readMs` is rounded to a millisecond and each part to a tenth.
    assert.ok(Math.abs(times.reduce((sum, time) => sum + time, 0) - readMs) <= 0.5 + 4 * 0.05, line);
    assert.deepEqual(Buffer.concat(opened.channel.framesOf(request.id).map(({ payload }) => payload)), body);
  });

// ── The bytes a connection had carried ───────────────────────────────────────

/**
 * A request to the port with the fields every call needs, and the list of what
 * its `onConnection` was told.
 */
function call(port, requestId, overrides = {}) {
  const told = [];
  const answer = forwardToLoopback({
    port,
    requestId,
    method: "GET",
    path: "/healthz",
    query: "",
    headers: {},
    body: null,
    signal: new AbortController().signal,
    onConnection: (bytesBefore) => told.push(bytesBefore),
    ...overrides
  });
  return { told, answer };
}

/** What undici publishes when it sends the headers of a call, for a connection that has read `bytesRead`. */
function headersSent(requestId, bytesRead) {
  diagnosticsChannel.channel("undici:client:sendHeaders").publish({
    request: {},
    headers: `GET /healthz HTTP/1.1\r\nhost: 127.0.0.1:1\r\nx-ttv-forwarded-request-id: ${requestId}\r\n`,
    socket: { bytesRead }
  });
}

/** A `fetch` whose every call waits until the check settles it. */
function heldFetch(t) {
  const held = [];
  t.mock.method(globalThis, "fetch", () => new Promise((resolve, reject) => held.push({ resolve, reject })));
  return held;
}

test("the first answer of a connection is reported 0 bytes and the next the bytes carried before it",
  { timeout: BOUND }, async (t) => {
    const written = [];
    const server = await startLoopbackServer((_request, res) => {
      written.push(res.socket.bytesWritten);
      res.end(Buffer.alloc(100_000, 1));
    });
    t.after(() => server.close());

    const first = call(server.port, "carried-1");
    await (await first.answer).arrayBuffer();
    // The connection is free for the next call a few turns after its body ends.
    await settle(5);
    const second = call(server.port, "carried-2");
    await (await second.answer).arrayBuffer();

    assert.equal(server.connections(), 1, "the second call did not use the connection of the first");
    assert.deepEqual([first.told, second.told], [[0], [written[1]]]);
    assert.ok(written[1] > 100_000);
  });

test("the sent lines of two answers over one connection state 0 bytes and then the bytes carried before",
  { timeout: BOUND }, async (t) => {
    const written = [];
    const server = await startLoopbackServer((_request, res) => {
      written.push(res.socket.bytesWritten);
      res.end(Buffer.alloc(100_000, 1));
    });
    t.after(() => server.close());
    const opened = openChannel(t, { proxyPort: server.port });

    const first = partsOf((await answered(opened)).line);
    await settle(5);
    const second = partsOf((await answered(opened)).line);

    assert.equal(server.connections(), 1, "the second answer did not use the connection of the first");
    assert.deepEqual([first.connBytes, second.connBytes], ["0", String(written[1])]);
  });

test("two calls in flight at once are each told the bytes of their own connection",
  { timeout: BOUND }, async (t) => {
    const held = heldFetch(t);
    // One id is the beginning of the other.
    const one = call(1, "two-1");
    const other = call(1, "two-10");

    headersSent("two-10", 700);
    headersSent("two-1", 300);
    held.forEach(({ resolve }) => resolve(new Response("ok")));
    await Promise.all([one.answer, other.answer]);

    assert.deepEqual([one.told, other.told], [[300], [700]]);
  });

for (const [what, settleCall] of [
  ["answered", ({ resolve }) => resolve(new Response("ok"))],
  ["failed before its headers", ({ reject }) => reject(new TypeError("fetch failed"))],
  ["aborted", ({ reject }) => reject(new DOMException("This operation was aborted", "AbortError"))]
]) {
  test(`a call that is ${what} is told nothing more once fetch has settled`,
    { timeout: BOUND }, async (t) => {
      const held = heldFetch(t);
      const requestId = `settled-${what}`;
      const forwarded = call(1, requestId);

      headersSent(requestId, 500);
      settleCall(held[0]);
      await forwarded.answer.catch(() => {});
      headersSent(requestId, 900);

      assert.deepEqual(forwarded.told, [500]);
    });
}

test("a call that settles leaves in the calls in flight a later one of the same id",
  { timeout: BOUND }, async (t) => {
    const held = heldFetch(t);
    const earlier = call(1, "same-1");
    const later = call(1, "same-1");

    held[0].resolve(new Response("ok"));
    await earlier.answer;
    headersSent("same-1", 400);
    held[1].resolve(new Response("ok"));
    await later.answer;

    assert.deepEqual([earlier.told, later.told], [[], [400]]);
  });

test("after a call whose connection the server drops, a later call is told its own bytes and the dropped one nothing more",
  { timeout: BOUND }, async (t) => {
    const server = await startLoopbackServer((request, res) => {
      if (request.url === "/api/drop") res.socket.destroy();
      else res.end("ok");
    });
    t.after(() => server.close());

    const dropped = call(server.port, "dropped-1", { path: "/api/drop" });
    await assert.rejects(dropped.answer);
    const toldBefore = dropped.told.length;
    headersSent("dropped-1", 900);
    const later = call(server.port, "dropped-2");
    await (await later.answer).arrayBuffer();

    assert.equal(dropped.told.length, toldBefore);
    assert.deepEqual(later.told, [0]);
  });

test("after a call aborted while the server holds it, nothing of it is left in the calls in flight",
  { timeout: BOUND }, async (t) => {
    const controller = new AbortController();
    const server = await startLoopbackServer(() => controller.abort());
    t.after(() => server.close());

    const aborted = call(server.port, "aborted-1", { signal: controller.signal });
    await assert.rejects(aborted.answer);
    headersSent("aborted-1", 900);

    assert.deepEqual(aborted.told, [0]);
  });

test("a refused call is told nothing, and a later call with another id is told its own bytes",
  { timeout: BOUND }, async (t) => {
    const server = await startLoopbackServer();
    t.after(() => server.close());

    const refused = call(server.port, "refused-1", { path: "/media" });
    await assert.rejects(refused.answer, LoopbackRefusal);
    headersSent("refused-1", 900);
    const later = call(server.port, "refused-2");
    await (await later.answer).arrayBuffer();

    assert.deepEqual([refused.told, later.told], [[], [0]]);
  });

test("an onConnection that throws leaves the answer whole", { timeout: BOUND }, async (t) => {
  const server = await startLoopbackServer((_request, res) => res.end("segment bytes"));
  t.after(() => server.close());
  let calls = 0;

  const { answer } = call(server.port, "throwing-1", {
    onConnection: () => {
      calls += 1;
      throw new Error("fixture: the callback throws");
    }
  });

  assert.equal(await (await answer).text(), "segment bytes");
  // A throw that reaches undici's channel is rethrown on a later turn and fails this check.
  await settle(2);
  assert.equal(calls, 1);
});

// ── The `[fragment-file]` line ───────────────────────────────────────────────

const OUTPUT_ID = "0123456789abcdef";
const FRAGMENT = Buffer.alloc(1000, 5);
/** A fragment the fake format finds short of a track: the verdict of `fmp4.judgeTracks` that removes a piece. */
const SHORT = Buffer.alloc(1000, 6);

/** The bytes the fake format answers a fragment with: fewer than the file holds. */
const prepared = (fragment) => fragment.subarray(16);

/** A format whose fragments are read whole and rewritten before they are answered. */
const REWRITING_FORMAT = {
  initFileName: "init.mp4",
  needsSegmentRewrite: true,
  initContentType: "video/mp4",
  segmentContentType: "video/mp4",
  isSegmentFileName: (name) => /^segment-\d{5}\.mp4$/.test(name),
  segmentIndexFromName: (name) => Number(/^segment-(\d{5})\.mp4$/.exec(name)?.[1] ?? -1),
  segmentFileName: (index) => `segment-${String(index).padStart(5, "0")}.mp4`,
  prepareSegmentBytes: prepared,
  judgeTracks(raw) {
    if (!raw.equals(SHORT)) return null;
    return { whole: false, serve: false, fragmentTracks: 1, sessionTracks: 2, ownTracks: 2, because: "fixture" };
  }
};

/** A directory holding `files`, by name. */
async function directoryWith(t, files) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fragment-file-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(directory, name), bytes);
  return directory;
}

/** A serving of one output whose files are in `directory`, over a host of fakes. */
function servingOf(directory, { format = REWRITING_FORMAT, closed = true, available = closed, onRead = () => {}, threadTime } = {}) {
  const output = {
    id: OUTPUT_ID,
    outputKey: "fragment-file",
    segmentFormat: format,
    timeline: { boundaries: [0, 4, 8] },
    useSyntheticPlaylist: false
  };
  return new SegmentServing({
    threadTime,
    outputs: { get: (id) => (id === OUTPUT_ID ? output : null), touch() {} },
    segmentStore: {
      pathOfName: (_key, name) => {
        const candidate = path.join(directory, name);
        return available && existsSync(candidate) ? candidate : null;
      },
      readSegmentBytes: (_key, _index, filePath) => {
        onRead();
        return available ? readFile(filePath) : null;
      },
      pathFor: () => directory,
      isClosed: () => closed,
      initOf: () => Buffer.from("init"),
      forget() {}
    },
    cushion: { reportCushionFor() {} },
    coldStarts: { noteSegmentServed: () => null },
    encodeRuns: {
      noteRunProducedSegment() {},
      noteWanted() {},
      hasFailed: () => false,
      isWaitingForInput: () => false,
      isLive: () => false,
      liveRunsOf: () => [],
      earliestStartOf: () => 0,
      progressOf: () => null
    },
    encodeOrchestrator: { rankAt: () => ({ rank: 1, topRank: 1 }) },
    outputTimes: {
      segmentStartTime: () => 4,
      publishedStartTime: () => 4,
      segmentIndexForTime: () => 0,
      noteRunLanding() {},
      noteIndexAccuracy() {},
      notePlaylistDisagreement() {}
    },
    viewerSecondsOn: () => 0,
    runStartTimeFor: () => 0,
    buildMasterPlaylist: () => "#EXTM3U\n"
  });
}

/** The `[fragment-file]` lines written from now to the end of the check. */
function fragmentLines(t) {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) {
    t.mock.method(logger, level, (line) => lines.push(line));
  }
  return () => lines.filter((line) => line.startsWith("[fragment-file]"));
}

const FRAGMENT_LINE =
  /^\[fragment-file\] transcode (\S+) (\S+) bytes=(\d+) lookMs=(\d+(?:\.\d)?) look=(\[[^\]]*\]) readMs=(\d+(?:\.\d)?) read=(\[[^\]]*\])$/;

function fragmentLineOf(line) {
  const fields = FRAGMENT_LINE.exec(line);
  assert.ok(fields, `not the fragment's line: ${line}`);
  const [, output, fileName, bytes, lookMs, look, readMs, read] = fields;
  return { output, fileName, bytes: Number(bytes), lookMs: Number(lookMs), look, readMs: Number(readMs), read };
}

async function bodyOf(answer) {
  const chunks = [];
  for await (const chunk of answer.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * Four readings, one before and one after the check that the file is there, one
 * before and one after its read; the sources move between the two pairs too.
 */
function scriptedThreadTime() {
  const readings = [
    { atMs: 1000, turns: 10, idleMs: 100, cpuMs: 50, runqMs: 5 },
    { atMs: 1020, turns: 12, idleMs: 104, cpuMs: 53, runqMs: 6 },
    { atMs: 1520, turns: 112, idleMs: 204, cpuMs: 153, runqMs: 106 },
    { atMs: 1580, turns: 117, idleMs: 234, cpuMs: 163, runqMs: 108 }
  ];
  let taken = 0;
  const current = () => readings[Math.min(taken, readings.length - 1)];
  return {
    read() {
      const reading = { ...current() };
      taken += 1;
      return reading;
    },
    turns: () => current().turns
  };
}

test("a made fragment has one line, before its body is read, with the body's length and the parts of the check and of the read",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { "segment-00001.mp4": FRAGMENT });
    const serving = servingOf(directory, { threadTime: scriptedThreadTime() });
    const lines = fragmentLines(t);

    const answer = await serving.getFileStream(OUTPUT_ID, "segment-00001.mp4");

    assert.equal(lines().length, 1);
    const body = await bodyOf(answer);
    assert.deepEqual(body, prepared(FRAGMENT), "the measurement changed the answer");
    assert.equal(answer.contentType, "video/mp4");
    assert.deepEqual(fragmentLineOf(lines()[0]), {
      output: OUTPUT_ID,
      fileName: "segment-00001.mp4",
      bytes: body.length,
      lookMs: 20,
      look: "[reads=1 waited=1 turns=2 cpuMs=3.0 runqMs=1.0 idleMs=4.0 restMs=12.0]",
      readMs: 60,
      read: "[reads=1 waited=1 turns=5 cpuMs=10.0 runqMs=2.0 idleMs=30.0 restMs=18.0]"
    });
  });

test("a serving given no thread time states the parts from the thread's own sources",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { "segment-00001.mp4": FRAGMENT });
    const serving = servingOf(directory);
    const lines = fragmentLines(t);

    (await serving.getFileStream(OUTPUT_ID, "segment-00001.mp4")).stream.destroy();

    assert.equal(lines().length, 1);
    const { look, read } = fragmentLineOf(lines()[0]);
    for (const parts of [look, read]) {
      assert.match(parts, /^\[reads=1 waited=[01] turns=\d+ cpuMs=\d+\.\d runqMs=(\d+\.\d|n\/a) idleMs=\d+\.\d restMs=-?\d+\.\d\]$/);
    }
  });

test("each answered fragment has its own line, the same fragment answered again included",
  { timeout: BOUND }, async (t) => {
    const directory = await directoryWith(t, { "segment-00001.mp4": FRAGMENT, "segment-00002.mp4": FRAGMENT });
    const serving = servingOf(directory);
    const lines = fragmentLines(t);

    const asked = ["segment-00001.mp4", "segment-00002.mp4", "segment-00001.mp4"];
    for (const fileName of asked) {
      (await serving.getFileStream(OUTPUT_ID, fileName)).stream.destroy();
    }

    assert.deepEqual(lines().map((line) => fragmentLineOf(line).fileName), asked);
  });

for (const { what, fileName, files = {}, asDirectory, serving = {}, kind } of [
  { what: "a playlist on disk", fileName: "index.m3u8", files: { "index.m3u8": "#EXTM3U\n" }, kind: "file" },
  { what: "the index of variants", fileName: "master.m3u8", kind: "file" },
  { what: "the init", fileName: "init.mp4", kind: "file" },
  { what: "a fragment that is not made", fileName: "segment-00001.mp4", kind: "warming-up" },
  {
    what: "a fragment its encoder has not closed",
    fileName: "segment-00001.mp4",
    files: { "segment-00001.mp4": FRAGMENT },
    serving: { closed: false, format: { ...REWRITING_FORMAT, explicitTimesMuxerArgs: () => [] } },
    kind: "warming-up"
  },
  {
    what: "a fragment short of a track",
    fileName: "segment-00001.mp4",
    files: { "segment-00001.mp4": SHORT },
    kind: "warming-up"
  },
  { what: "a fragment whose read fails", fileName: "segment-00001.mp4", asDirectory: true, kind: "failed" },
  {
    what: "a fragment streamed from disk as it is sent",
    fileName: "segment-00001.mp4",
    files: { "segment-00001.mp4": FRAGMENT },
    serving: { format: { ...REWRITING_FORMAT, needsSegmentRewrite: false } },
    kind: "file"
  }
]) {
  test(`${what} has no line, where a fragment read whole beside it has one`,
    { timeout: BOUND }, async (t) => {
      const directory = await directoryWith(t, files);
      // A directory passes the check that the file is there and cannot be read.
      if (asDirectory) await mkdir(path.join(directory, fileName));
      const beside = await directoryWith(t, { "segment-00002.mp4": FRAGMENT });
      const lines = fragmentLines(t);

      const answer = await servingOf(directory, serving).getFileStream(OUTPUT_ID, fileName);
      assert.equal(answer.kind, kind);
      if (answer.stream) await bodyOf(answer);
      (await servingOf(beside).getFileStream(OUTPUT_ID, "segment-00002.mp4")).stream.destroy();

      assert.deepEqual(lines().map((line) => fragmentLineOf(line).fileName), ["segment-00002.mp4"]);
    });
}

// ── A source that fails ──────────────────────────────────────────────────────

/** The answer's status, headers and body are what the local server gave, and it ended. */
function assertArrivedWhole(channel, requestId, body) {
  const events = channel.about(requestId);
  assert.deepEqual(events.map(({ type }) => type), ["http.response"]);
  assert.equal(events[0].data.status, 200);
  assert.equal(events[0].data.headers["content-type"], "video/mp4");
  const frames = channel.framesOf(requestId);
  assert.deepEqual(frames.map(({ done }) => done), [...frames.slice(1).map(() => false), true]);
  assert.deepEqual(Buffer.concat(frames.map(({ payload }) => payload)), body);
}

/** A thread time whose run delay reads a schedstat through `fs`; every other source is the real one. */
async function threadTimeReading(fs) {
  const { createRunDelay, createThreadTime } = await threadTimeModule();
  return createThreadTime({ runDelay: createRunDelay(fs) });
}

const failure = (code) => Object.assign(new Error(`${code}: fixture`), { code });

test("a scheduler's file whose read throws leaves the answer whole and its line with runqMs=n/a",
  { timeout: BOUND }, async (t) => {
    const body = Buffer.alloc(3 * 1024 * 1024, 3);
    const server = await startLoopbackServer((_request, res) => {
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(body);
    });
    t.after(() => server.close());
    let reads = 0;
    const threadTime = await threadTimeReading({
      openSync: () => 7,
      readSync() {
        reads += 1;
        throw failure("EIO");
      }
    });
    const opened = openChannel(t, { proxyPort: server.port, threadTime });

    const { request, line } = await answered(opened);

    assertArrivedWhole(opened.channel, request.id, body);
    const { fields } = partsOf(line);
    assert.equal(fields.runqMs, "n/a");
    for (const name of ["cpuMs", "idleMs", "restMs"]) assert.ok(Number.isFinite(Number(fields[name])), line);
    assert.equal(reads, 1);
  });

test("a scheduler's file that stops being readable during a send leaves the answer whole and the sum n/a",
  { timeout: BOUND }, async (t) => {
    let reads = 0;
    const threadTime = await threadTimeReading({
      openSync: () => 7,
      readSync(_fd, buffer) {
        reads += 1;
        if (reads > 2) throw failure("EIO");
        return buffer.write("12 3000000 4\n");
      }
    });
    fetchThatReads(t, () => {}, THREE_CHUNKS);
    const opened = openChannel(t, { threadTime });

    const { request, line } = await answered(opened);

    assertArrivedWhole(opened.channel, request.id, Buffer.alloc(600));
    assert.equal(partsOf(line).fields.runqMs, "n/a");
    assert.equal(reads, 3);
  });

for (const [what, open, text] of [
  ["a missing file", () => { throw failure("ENOENT"); }, ""],
  ["a file that cannot be read", () => 7, failure("EACCES")],
  ["a malformed file", () => 7, "none\n"],
  ["a kernel that does not count", () => 7, "0 0 0\n"]
]) {
  test(`with ${what}, two answers arrive whole with runqMs=n/a and the file is tried once`,
    { timeout: BOUND }, async (t) => {
      let opens = 0;
      let reads = 0;
      const threadTime = await threadTimeReading({
        openSync() {
          opens += 1;
          return open();
        },
        readSync(_fd, buffer) {
          reads += 1;
          if (text instanceof Error) throw text;
          return buffer.write(text);
        }
      });
      fetchThatReads(t, () => {}, THREE_CHUNKS);
      const opened = openChannel(t, { threadTime });

      for (let answer = 0; answer < 2; answer += 1) {
        const { request, line } = await answered(opened);
        assertArrivedWhole(opened.channel, request.id, Buffer.alloc(600));
        assert.equal(partsOf(line).fields.runqMs, "n/a");
      }

      assert.equal(opens, 1);
      assert.ok(reads <= 1, `the file was read ${reads} times`);
    });
}

test("a media file on disk without a store-authorized path never reaches whole-read preparation", { timeout: BOUND }, async t => {
  const directory = await directoryWith(t, { "segment-00001.mp4": FRAGMENT });
  let reads = 0;
  const serving = servingOf(directory, { available: false, onRead() { reads++; } });
  const lines = fragmentLines(t);
  const answer = await serving.getFileStream(OUTPUT_ID, "segment-00001.mp4");
  assert.equal(answer.kind, "warming-up");
  assert.deepEqual(lines(), []);
  assert.equal(reads, 0);
});
