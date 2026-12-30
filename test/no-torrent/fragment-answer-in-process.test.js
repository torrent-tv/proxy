/**
 * @file A made fragment reaches the channel without the local connection
 * (torrent-tv/meta#591, OpenSpec change `fragment-answer-in-process`).
 *
 * A relayed `GET` under `/transcode/` is answered by the web server's own
 * in-process call, with the status, headers, body and effect of a cancellation
 * of the same request over a connection; every other relayed request keeps the
 * connection. A body enters the channel's queue in messages of at most 64 KiB.
 * The address and the headers of a request are the same in both ways, and the
 * bytes of an answer made in process are not copied.
 *
 * The web server is a small real Fastify with fake routes, listening on
 * 127.0.0.1 at a free port so that its connections can be counted. The channel
 * is a fake. No peer connection, no proxy route, no encoder and no torrent is
 * started.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";

import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import Fastify from "fastify";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { installDirectBodyRoom } from "../../services/server/direct-body-room.js";
import { installForwardedResponseLog } from "../../services/server/forwarded-response-log.js";
import { forwardToLoopback, LoopbackRefusal } from "../../services/transport/loopback-forward.js";
import { createThreadTime } from "../../utils/thread-time.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { settle } from "./helpers/wait.js";
import { answersProblems } from "./helpers/problem-answers.js";

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 10_000;

/** The size of one message's payload at most, as the specification states it. */
const MESSAGE_BYTES = 64 * 1024;

const VIEWER = `/viewers/${randomUUID()}`;
const requestOf = (requestPath, over = {}) =>
  eventOf("http.request", VIEWER, { method: "GET", path: requestPath, query: "", headers: {}, bodyBytes: 0, ...over });
const cancelOf = (id) => eventOf("http.cancel", VIEWER, {}, { causationid: id });

const FRAGMENT_PATH = "/transcode/s/v/1080/segment-00001.mp4";

/** `bytes` bytes that differ from one place to the next, so a misplaced message shows. */
const patterned = (bytes) => Buffer.alloc(bytes, Buffer.from(Array.from({ length: 251 }, (_, at) => at)));

/** A channel whose library queue is empty, or holds each body frame until the check drains it. */
class Channel {
  constructor({ holds = false } = {}) {
    this.holds = holds;
    this.queued = 0;
    /** @type {any[]} events sent to the browser */
    this.messages = [];
    /** @type {Buffer[]} binary body frames sent to the browser */
    this.frames = [];
    this.watchers = new Set();
    this.low = null;
    this.closed = null;
    this.message = () => {};
  }

  getLabel() { return "proxy"; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return this.queued; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow(callback) { this.low = callback; }

  sendMessage(message) {
    this.messages.push(JSON.parse(message));
    this.changed();
  }

  sendMessageBinary(frame) {
    this.frames.push(Buffer.from(frame));
    if (this.holds && (frame[0] & 1) === 0) this.queued += frame.length;
    this.changed();
  }

  /** usrsctp takes everything; the library says its queue is empty. */
  drain() {
    this.queued = 0;
    this.low?.();
  }

  changed() {
    for (const look of [...this.watchers]) look();
  }

  /** Resolves once `check` holds, asked again at each thing handed to the channel. */
  until(check) {
    return new Promise((resolve) => {
      const look = () => {
        if (!check()) return;
        this.watchers.delete(look);
        resolve();
      };
      this.watchers.add(look);
      look();
    });
  }

  close() { this.closed?.(); }

  /** The events about one request: `{ type, data }`. */
  about(requestId) {
    return this.messages
      .filter((message) => message.causationid === requestId)
      .map((message) => ({ type: typeOf(message), data: message.data }));
  }

  /** Body frames for one request: `{ done, payload }`. */
  framesOf(requestId) {
    return this.frames
      .filter((frame) => frame.toString("ascii", 2, 2 + frame[1]) === requestId)
      .map((frame) => ({ done: (frame[0] & 1) === 1, payload: frame.subarray(2 + frame[1]) }));
  }

  bodyOf(requestId) {
    return Buffer.concat(this.framesOf(requestId).map(({ payload }) => payload));
  }

  /** Resolves once the browser has been told how the request ended. */
  ended(requestId) {
    return this.until(() =>
      this.about(requestId).some(({ type }) => type === "http.cancel") ||
      this.framesOf(requestId).some(({ done }) => done));
  }
}

/**
 * A web server with the plugins and request hooks the proxy's own has, in the same order, and the routes of the check.
 * `callInProcess` is its own in-process call, each use of it recorded.
 */
async function webServer(t, routes) {
  const app = Fastify();
  new SourceWaitTrace({ emit: () => {} }).install(app);
  await app.register(fastifyHelmet, { crossOriginResourcePolicy: { policy: "cross-origin" } });
  await app.register(fastifyCors, { origin: true });
  await answersProblems(app);
  installForwardedResponseLog(app, { logger: recordingLogger(() => {}) });
  installDirectBodyRoom(app, { bodyRoom: roomFor() });
  routes(app);
  let connections = 0;
  app.server.on("connection", () => { connections += 1; });
  await app.listen({ port: 0, host: "127.0.0.1" });
  t.after(async () => {
    app.server.closeAllConnections();
    await app.close();
  });
  const calls = [];
  return {
    app,
    port: app.server.address().port,
    connections: () => connections,
    calls,
    callInProcess: (options) => {
      calls.push(options);
      return app.inject(options);
    }
  };
}

/** A handler with one open channel, and the `sent` lines it has written. */
function openChannel(t, { port = 9090, callInProcess, channel = new Channel(), threadTime } = {}) {
  const lines = [];
  const handler = createDataChannelHandler({
    proxyPort: port,
    proxyId: "p1",
    callInProcess,
    threadTime,
    logger: recordingLogger((line) => lines.push(line))
  });
  handler.handleChannel("in-process-peer", channel);
  t.after(() => channel.close());
  return { channel, sent: () => lines.filter((line) => line.startsWith("[net-debug] sent ")) };
}

/** Sends one request and waits until the browser has been told how it ended. */
async function answered(channel, requestPath, over) {
  const request = requestOf(requestPath, over);
  channel.message(JSON.stringify(request));
  await channel.ended(request.id);
  return request;
}

/** The status, the headers and the whole body the browser was given. */
function answerOf(channel, requestId) {
  const [response] = channel.about(requestId);
  return { status: response.data.status, headers: response.data.headers, body: channel.bodyOf(requestId) };
}

/** One call of the forwarder to `web`, with its in-process call given. */
function forward(web, overrides = {}) {
  return forwardToLoopback({
    port: web.port,
    requestId: "in-process-1",
    method: "GET",
    path: FRAGMENT_PATH,
    query: "",
    headers: {},
    body: null,
    signal: new AbortController().signal,
    callInProcess: web.callInProcess,
    ...overrides
  });
}

/** Reads a forwarded answer's body to its end. */
const drained = (answer) => new Response(answer.body).arrayBuffer();

/**
 * A route whose answer is a stream that has given 100 bytes and stays open, with
 * what the route and the server see of it.
 */
function openStreamRoute(app, routePath = FRAGMENT_PATH) {
  const stream = new PassThrough();
  const entered = Promise.withResolvers();
  const streamClosed = Promise.withResolvers();
  const responseClosed = Promise.withResolvers();
  app.get(routePath, (_request, reply) => {
    stream.once("close", streamClosed.resolve);
    reply.raw.once("close", responseClosed.resolve);
    stream.write(Buffer.alloc(100, 1));
    entered.resolve();
    return reply.type("video/mp4").send(stream);
  });
  return { stream, entered: entered.promise, streamClosed: streamClosed.promise, responseClosed: responseClosed.promise };
}

// ── AC-1: in process, with what a connection would have given ────────────────

test("a relayed GET under /transcode/ opens no connection, and the route sees the request id, the local host and the loopback address",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => {
      app.get(FRAGMENT_PATH, (request) => ({
        url: request.url,
        requestId: request.headers["x-ttv-forwarded-request-id"],
        host: request.headers.host,
        ip: request.ip
      }));
    });
    const { channel } = openChannel(t, web);

    const request = await answered(channel, FRAGMENT_PATH, { query: "a=1", headers: { host: "viewer.example.test" } });

    assert.equal(web.connections(), 0);
    assert.deepEqual(JSON.parse(channel.bodyOf(request.id).toString("utf8")),
      { url: `${FRAGMENT_PATH}?a=1`, requestId: request.id, host: `127.0.0.1:${web.port}`, ip: "127.0.0.1" });
  });

test("headers of the page under the proxy's names, in any spelling, leave the route the proxy's host and the request id",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => {
      app.get(FRAGMENT_PATH, (request) => ({
        requestId: request.headers["x-ttv-forwarded-request-id"],
        host: request.headers.host
      }));
    });
    const { channel } = openChannel(t, web);

    // Each name twice: as the proxy writes it and in another spelling.
    const request = await answered(channel, FRAGMENT_PATH, { headers: {
      host: "first.example.test",
      Host: "second.example.test",
      "x-ttv-forwarded-request-id": "first-of-the-page",
      "X-Ttv-Forwarded-Request-Id": "second-of-the-page"
    } });

    assert.equal(web.connections(), 0);
    assert.deepEqual(JSON.parse(channel.bodyOf(request.id).toString("utf8")),
      { requestId: request.id, host: `127.0.0.1:${web.port}` });
  });

test("the headers of the page about a connection or about framing do not reach the route in process",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (request) => request.headers));
    const { channel } = openChannel(t, web);
    const aboutTheCall = {
      Connection: "x-a",
      "x-a": "1",
      "Proxy-Connection": "keep-alive",
      "Keep-Alive": "timeout=1",
      TE: "trailers",
      "Transfer-Encoding": "chunked",
      Upgrade: "websocket",
      "Content-Length": "5",
      Trailer: "x-b",
      Expect: "100-continue"
    };

    const request = await answered(channel, FRAGMENT_PATH, { headers: {
      ...aboutTheCall, range: "bytes=0-9", Host: "viewer.example.test", "X-Ttv-Forwarded-Request-Id": "of-the-page"
    } });

    assert.equal(web.connections(), 0);
    const seen = JSON.parse(channel.bodyOf(request.id).toString("utf8"));
    assert.deepEqual(Object.keys(aboutTheCall).filter((name) => name.toLowerCase() in seen), []);
    assert.equal(seen.range, "bytes=0-9");
    assert.equal(seen.host, `127.0.0.1:${web.port}`);
    assert.equal(seen["x-ttv-forwarded-request-id"], request.id);
  });

test("a call with no headers given is answered in process",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));

    const answer = await forward(web, { headers: undefined });

    assert.equal(web.calls.length, 1);
    assert.equal(answer.status, 200);
    await drained(answer);
  });

test("with an empty query the route's address has no question mark",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (request) => request.url));

    const answer = await forward(web, { query: "" });

    assert.equal(new TextDecoder().decode(await drained(answer)), FRAGMENT_PATH);
    assert.equal(web.connections(), 0);
    // The server's call drops a bare `?` before the route, so what it was asked is read too.
    assert.equal(web.calls[0].url, FRAGMENT_PATH);
  });

test("the status, the headers and the body of a relayed GET under /transcode/ are those of the same request over a connection",
  { timeout: BOUND }, async (t) => {
    const body = patterned(200_000);
    const web = await webServer(t, (app) => {
      app.get(FRAGMENT_PATH, (_request, reply) => reply
        .code(206)
        .header("content-range", `bytes 0-${body.length - 1}/${body.length}`)
        .type("video/mp4")
        .send(Readable.from([body])));
    });
    const inProcess = openChannel(t, web).channel;
    const overConnection = openChannel(t, { port: web.port }).channel;

    const first = answerOf(inProcess, (await answered(inProcess, FRAGMENT_PATH)).id);
    assert.equal(web.connections(), 0);
    const second = answerOf(overConnection, (await answered(overConnection, FRAGMENT_PATH)).id);

    // `keep-alive` describes the connection; `date` is the clock's, and both have one.
    const compared = ({ "keep-alive": _keepAlive, date, ...headers }) => {
      assert.ok(date, "an answer without a date");
      return headers;
    };
    assert.equal(first.status, second.status);
    assert.deepEqual(compared(first.headers), compared(second.headers));
    assert.ok(first.body.equals(second.body) && first.body.equals(body), "the body differs");
  });

test("the command line gives the handler the web server's own in-process call",
  { timeout: BOUND }, () => {
    const code = codeOf(sourceOf(["bin", "cli.js"].join("/")));
    const from = code.indexOf("createDataChannelHandler({");
    assert.ok(from >= 0, "the call was not found");
    let depth = 0;
    let to = code.indexOf("{", from);
    for (; to < code.length; to += 1) {
      if (code[to] === "{") depth += 1;
      else if (code[to] === "}" && --depth === 0) break;
    }

    // The whole request, to the app the started server returned, and nothing beside it.
    assert.match(code.slice(from, to), /\bcallInProcess:\s*\(?\s*(\w+)\s*\)?\s*=>\s*started\.app\.inject\(\s*\1\s*\)\s*[,\n}]/);
  });

// ── AC-2: what keeps the connection ──────────────────────────────────────────

for (const { what, method, requestPath, hasSentLine = false } of [
  { what: "a GET of /stream", method: "GET", requestPath: "/stream", hasSentLine: true },
  { what: "a GET under /api/", method: "GET", requestPath: "/api/sources", hasSentLine: true },
  { what: "a GET of /health", method: "GET", requestPath: "/health" },
  { what: "a GET of /healthz", method: "GET", requestPath: "/healthz" },
  { what: "a POST under /transcode/", method: "POST", requestPath: "/transcode/s/file" },
  { what: "a HEAD under /transcode/", method: "HEAD", requestPath: "/transcode/s/file" }
]) {
  test(`${what} goes over a connection, beside a GET under /transcode/ that does not`,
    { timeout: BOUND }, async (t) => {
      const web = await webServer(t, (app) => {
        app.route({ method: ["GET", "POST"], url: requestPath, handler: () => "ok" });
        app.get(FRAGMENT_PATH, () => "ok");
      });
      const { channel, sent } = openChannel(t, web);

      const request = await answered(channel, requestPath, { method });

      assert.equal(channel.about(request.id)[0].data.status, 200);
      assert.equal(web.connections(), 1);
      assert.equal(web.calls.length, 0);
      if (hasSentLine) assert.match(sent()[0], / connBytes=\d+$/);
      // The in-process call is wired: without this, "not used" says nothing.
      await answered(channel, FRAGMENT_PATH);
      assert.equal(web.calls.length, 1);
      assert.equal(web.connections(), 1);
    });
}

test("a GET with a body under /transcode/ is not given to the in-process call, beside a GET without one that is",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));

    // `fetch` refuses a GET with a body, as it did before there was an in-process call.
    await assert.rejects(forward(web, { body: Buffer.from("x") }), TypeError);

    assert.equal(web.calls.length, 0);
    await drained(await forward(web));
    assert.equal(web.calls.length, 1);
  });

test("without an in-process call a GET under /transcode/ goes over a connection", { timeout: BOUND }, async (t) => {
  const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));
  const { channel, sent } = openChannel(t, { port: web.port });

  const request = await answered(channel, FRAGMENT_PATH);

  assert.equal(channel.bodyOf(request.id).toString("utf8"), "ok");
  assert.equal(web.connections(), 1);
  assert.match(sent()[0], / connBytes=\d+$/);
});

// ── AC-3: the refusals come first ────────────────────────────────────────────

test("a refused path is refused before the in-process call",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));

    await assert.rejects(forward(web, { path: "/transcode/../media" }),
      (error) => error instanceof LoopbackRefusal && error.message === "Invalid request path.");

    assert.equal(web.calls.length, 0);
    // The in-process call is wired: an allowed request does reach it.
    await drained(await forward(web));
    assert.equal(web.calls.length, 1);
  });

// ── AC-4: cancellation ───────────────────────────────────────────────────────

test("a request cancelled before the call rejects as aborted and the route is not called",
  { timeout: BOUND }, async (t) => {
    let entered = 0;
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => {
      entered += 1;
      return "ok";
    }));
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(forward(web, { signal: controller.signal }), { name: "AbortError" });
    // An error thrown outside the call would surface on a later turn and fail this check.
    await settle(5);
    assert.equal(entered, 0);

    // The same forwarder with a live signal is answered in process.
    await drained(await forward(web));
    assert.equal(entered, 1);
    assert.equal(web.connections(), 0);
  });

test("a request cancelled while the route holds it closes the route's response and sends nothing",
  { timeout: BOUND }, async (t) => {
    const entered = Promise.withResolvers();
    const closed = Promise.withResolvers();
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) => {
      reply.raw.once("close", closed.resolve);
      entered.resolve();
      return new Promise(() => {});
    }));
    const { channel } = openChannel(t, web);
    const request = requestOf(FRAGMENT_PATH);
    channel.message(JSON.stringify(request));
    await entered.promise;
    assert.equal(web.connections(), 0);

    channel.message(JSON.stringify(cancelOf(request.id)));
    await closed.promise;
    await settle(5);

    assert.deepEqual(channel.about(request.id), []);
    assert.deepEqual(channel.framesOf(request.id), []);
  });

test("a held route that returns nothing after the cancellation closed its response sends nothing",
  { timeout: BOUND }, async (t) => {
    const entered = Promise.withResolvers();
    const returned = Promise.withResolvers();
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, async (_request, reply) => {
      const closed = new Promise((resolve) => reply.raw.once("close", resolve));
      entered.resolve();
      await closed;
      returned.resolve();
    }));
    const { channel } = openChannel(t, web);
    const request = requestOf(FRAGMENT_PATH);
    channel.message(JSON.stringify(request));
    await entered.promise;
    assert.equal(web.connections(), 0);

    channel.message(JSON.stringify(cancelOf(request.id)));
    await returned.promise;
    // Fastify ends the closed response on a later turn; an error outside a call would fail this check.
    await settle(5);

    assert.deepEqual(channel.about(request.id), []);
    assert.deepEqual(channel.framesOf(request.id), []);
  });

test("a request cancelled while its body is sent closes the response, destroys the route's stream and sends no further frame",
  { timeout: BOUND }, async (t) => {
    let route;
    const web = await webServer(t, (app) => { route = openStreamRoute(app); });
    const { channel } = openChannel(t, { ...web, channel: new Channel({ holds: true }) });
    const request = requestOf(FRAGMENT_PATH);
    channel.message(JSON.stringify(request));
    await channel.until(() => channel.framesOf(request.id).length === 1);
    assert.equal(web.connections(), 0);

    channel.message(JSON.stringify(cancelOf(request.id)));
    await Promise.all([route.streamClosed, route.responseClosed]);
    channel.drain();
    await settle(5);

    assert.equal(route.stream.destroyed, true);
    assert.equal(channel.framesOf(request.id).length, 1);
    assert.deepEqual(channel.about(request.id).map(({ type }) => type), ["http.response"]);
  });

for (const { what, failing, isIt, events } of [
  {
    what: "a body frame",
    failing: "sendMessageBinary",
    isIt: (frame) => (frame[0] & 1) === 0,
    events: ["http.response", "http.cancel"]
  },
  {
    what: "the status",
    failing: "sendMessage",
    isIt: (message) => typeOf(JSON.parse(message)) === "http.response",
    events: ["http.response"]
  }
]) {
  test(`when sending ${what} fails, the body that is cancelled closes the response and destroys the route's stream`,
    { timeout: BOUND }, async (t) => {
      let route;
      const web = await webServer(t, (app) => { route = openStreamRoute(app); });
      const channel = new Channel();
      const send = channel[failing].bind(channel);
      let hasFailed = false;
      channel[failing] = (message) => {
        if (!hasFailed && isIt(message)) {
          hasFailed = true;
          throw new Error("fixture: the send failed");
        }
        send(message);
      };
      openChannel(t, { ...web, channel });
      const request = requestOf(FRAGMENT_PATH);

      channel.message(JSON.stringify(request));
      await route.entered;
      assert.equal(web.connections(), 0);
      await Promise.all([route.streamClosed, route.responseClosed]);
      await settle(5);

      assert.equal(route.stream.destroyed, true);
      assert.deepEqual(channel.about(request.id).map(({ type }) => type), events);
      // The frames there are belong to the answer that says the send failed.
      assert.equal(channel.bodyOf(request.id).includes(Buffer.alloc(100, 1)), false);
    });
}

// ── AC-5: what fails ─────────────────────────────────────────────────────────

test("a route's stream that breaks after some bytes ends in one cancellation and no last frame",
  { timeout: BOUND }, async (t) => {
    let route;
    const web = await webServer(t, (app) => { route = openStreamRoute(app); });
    const { channel } = openChannel(t, web);
    const request = requestOf(FRAGMENT_PATH);
    channel.message(JSON.stringify(request));
    await channel.until(() => channel.framesOf(request.id).length === 1);
    assert.equal(web.connections(), 0);

    route.stream.destroy(new Error("fixture: the stream broke"));
    await channel.ended(request.id);
    await settle(5);

    assert.deepEqual(channel.about(request.id).map(({ type }) => type), ["http.response", "http.cancel"]);
    assert.deepEqual(channel.framesOf(request.id).map(({ done }) => done), [false]);
    assert.deepEqual(channel.bodyOf(request.id), Buffer.alloc(100, 1));
  });

test("a route that throws is answered 500 in process",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => { throw new Error("fixture: the route throws"); }));
    const { channel } = openChannel(t, web);

    const request = await answered(channel, FRAGMENT_PATH);

    assert.equal(web.connections(), 0);
    assert.equal(channel.about(request.id)[0].data.status, 500);
    assert.equal(channel.framesOf(request.id).at(-1).done, true);
  });

test("a server that is closing is answered 502",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));
    await web.app.close();
    const { channel } = openChannel(t, web);

    const request = await answered(channel, FRAGMENT_PATH);

    assert.equal(web.calls.length, 1);
    assert.equal(channel.about(request.id)[0].data.status, 502);
  });

// ── AC-6: the body in bounded messages ───────────────────────────────────────

/** A `fetch` whose body gives `chunks`, each in one read. */
function fetchOf(t, ...chunks) {
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    }
  })));
}

test("a body of 14 720 457 bytes read in one piece is 225 messages of at most 64 KiB, one for each emptying of the queue",
  { timeout: BOUND }, async (t) => {
    const body = patterned(14_720_457);
    fetchOf(t, body);
    const channel = new Channel({ holds: true });
    openChannel(t, { channel });
    const request = requestOf("/healthz");
    channel.message(JSON.stringify(request));

    for (let message = 1; message <= 225; message += 1) {
      await channel.until(() => channel.framesOf(request.id).length >= message);
      await settle();
      const frames = channel.framesOf(request.id);
      assert.ok(frames.at(-1).payload.length <= MESSAGE_BYTES, `a message of ${frames.at(-1).payload.length} bytes`);
      assert.equal(frames.length, message, "a message was handed over before the queue was empty");
      channel.drain();
    }
    await channel.ended(request.id);

    const frames = channel.framesOf(request.id);
    assert.equal(frames.length, 226, "225 messages and the last frame");
    assert.equal(frames.at(-1).payload.length, 0);
    assert.ok(channel.bodyOf(request.id).equals(body), "the bytes differ");
  });

test("a piece of exactly 64 KiB is one message", { timeout: BOUND }, async (t) => {
  const body = patterned(MESSAGE_BYTES);
  fetchOf(t, body);
  const { channel } = openChannel(t);

  const request = await answered(channel, "/healthz");

  assert.deepEqual(channel.framesOf(request.id).map(({ payload }) => payload.length), [MESSAGE_BYTES, 0]);
  assert.ok(channel.bodyOf(request.id).equals(body), "the bytes differ");
});

test("a piece one byte over 64 KiB is two messages",
  { timeout: BOUND }, async (t) => {
    const body = patterned(MESSAGE_BYTES + 1);
    fetchOf(t, body);
    const { channel } = openChannel(t);

    const request = await answered(channel, "/healthz");

    const messages = channel.framesOf(request.id).filter(({ done }) => !done);
    assert.equal(messages.length, 2);
    assert.ok(messages.every(({ payload }) => payload.length <= MESSAGE_BYTES));
    assert.ok(channel.bodyOf(request.id).equals(body), "the bytes differ");
  });

test("a body read in pieces of several sizes is sent whole, in order, in messages of at most 64 KiB",
  { timeout: BOUND }, async (t) => {
    const body = patterned(100_000 + 10 + MESSAGE_BYTES);
    fetchOf(t, body.subarray(0, 100_000), body.subarray(100_000, 100_010), body.subarray(100_010));
    const { channel } = openChannel(t);

    const request = await answered(channel, "/healthz");

    const sizes = channel.framesOf(request.id).map(({ payload }) => payload.length);
    assert.ok(sizes.every((size) => size <= MESSAGE_BYTES), `messages of ${sizes.join(", ")} bytes`);
    assert.ok(channel.bodyOf(request.id).equals(body), "the bytes differ");
  });

test("a request cancelled between two messages of one piece sends no further message",
  { timeout: BOUND }, async (t) => {
    const released = Promise.withResolvers();
    t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(3 * MESSAGE_BYTES)); },
      cancel() { released.resolve(); }
    })));
    const channel = new Channel({ holds: true });
    openChannel(t, { channel });
    const request = requestOf("/healthz");
    channel.message(JSON.stringify(request));
    await channel.until(() => channel.framesOf(request.id).length === 1);
    assert.equal(channel.framesOf(request.id)[0].payload.length, MESSAGE_BYTES);

    channel.message(JSON.stringify(cancelOf(request.id)));
    await released.promise;
    channel.drain();
    await settle(5);

    assert.equal(channel.framesOf(request.id).length, 1);
  });

test("the sent line of a body of several messages counts them all, keeps the highest queue and adds up the waits",
  { timeout: BOUND }, async (t) => {
    fetchOf(t, patterned(3 * MESSAGE_BYTES));
    // A clock and a count of the loop's turns that move only where the check moves them.
    let clock = 1_000;
    let turns = 0;
    t.mock.method(performance, "now", () => clock);
    const threadTime = createThreadTime({
      now: () => clock, loopCount: () => turns, loopIdle: () => 0, cpuMs: () => 0, runDelay: () => null
    });
    const sends = [3, 5, 7];
    const waits = [{ ms: 11, turns: 2, then: 5_000 }, { ms: 13, turns: 4, then: 300 }, { ms: 17, turns: 8, then: 0 }];
    const channel = new Channel({ holds: true });
    // What is queued already when each message is handed over: 100, 5000, 300.
    channel.queued = 100;
    const send = channel.sendMessageBinary.bind(channel);
    let handed = 0;
    channel.sendMessageBinary = (frame) => {
      if ((frame[0] & 1) === 0) clock += sends[handed++] ?? 0;
      send(frame);
    };
    const { sent } = openChannel(t, { channel, threadTime });
    const request = requestOf("/healthz");
    channel.message(JSON.stringify(request));

    const messages = () => channel.framesOf(request.id).filter(({ done }) => !done).length;
    const isEnded = () => channel.framesOf(request.id).some(({ done }) => done);
    for (const [at, wait] of waits.entries()) {
      await channel.until(() => messages() > at || isEnded());
      if (isEnded()) break;
      await settle();
      clock += wait.ms;
      turns += wait.turns;
      channel.drain();
      // Queued by somebody else before the loop goes on.
      channel.queued = wait.then;
    }
    await channel.ended(request.id);

    const [line] = sent();
    const figure = (name) => new RegExp(` ${name}=(\\d+) `).exec(line)?.[1];
    assert.deepEqual(
      Object.fromEntries(["chunks", "maxBuffered", "chanMs", "drainMs", "drainTurns"].map((name) => [name, figure(name)])),
      { chunks: "3", maxBuffered: "5000", chanMs: "15", drainMs: "41", drainTurns: "14" }, line);
  });

// ── AC-7 and AC-8: what the viewer's fragment costs ──────────────────────────

const WHOLE_FRAGMENT = patterned(14_720_457);
const fragmentRoute = (app) => app.get(FRAGMENT_PATH, (_request, reply) =>
  reply.type("video/mp4").send(Readable.from([WHOLE_FRAGMENT])));

/** The loop turns the reads of the body took, and what the connection had carried. */
function readCostOf(line) {
  return { turns: Number(/ read=\[[^\]]* turns=(\d+) /.exec(line)[1]), connBytes: / connBytes=(\S+)$/.exec(line)[1] };
}

test("a made fragment of 14 720 457 bytes is read in no turn of the event loop and crosses no connection",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, fragmentRoute);
    const { channel, sent } = openChannel(t, web);

    const request = await answered(channel, FRAGMENT_PATH);

    assert.deepEqual(readCostOf(sent()[0]), { turns: 0, connBytes: "n/a" });
    assert.match(sent()[0], / bytes=14720457 /);
    assert.ok(channel.bodyOf(request.id).equals(WHOLE_FRAGMENT), "the bytes differ");
  });

test("the same fragment over a connection takes turns of the event loop and states the bytes carried",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, fragmentRoute);
    const { channel, sent } = openChannel(t, { port: web.port });

    await answered(channel, FRAGMENT_PATH);

    const { turns, connBytes } = readCostOf(sent()[0]);
    assert.ok(turns > 0, sent()[0]);
    assert.match(connBytes, /^\d+$/);
  });

test("an answer made in process leaves no watch of a connection behind for its request id",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, () => "ok"));
    const requestId = randomUUID();
    const told = [];

    await drained(await forward(web, { requestId, onConnection: (bytes) => told.push(bytes) }));
    assert.equal(web.calls.length, 1);
    await drained(await forward(web, { requestId, callInProcess: undefined }));

    assert.equal(web.connections(), 1);
    assert.deepEqual(told, []);
  });

for (const status of [204, 304]) {
  test(`the forwarder gives no body for an answer ${status} made in process`,
    { timeout: BOUND }, async (t) => {
      const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) => reply.code(status).send()));

      const answer = await forward(web);

      assert.equal(web.calls.length, 1);
      assert.equal(answer.status, status);
      assert.equal(answer.body, null);
    });
}

for (const status of [204, 304]) {
  test(`an answer ${status} has no body: the last frame follows the status`,
    { timeout: BOUND }, async (t) => {
      const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) => reply.code(status).send()));
      const { channel } = openChannel(t, web);

      const request = await answered(channel, FRAGMENT_PATH);

      assert.equal(web.connections(), 0);
      assert.deepEqual(channel.about(request.id).map(({ type, data }) => [type, data.status]), [["http.response", status]]);
      assert.deepEqual(channel.framesOf(request.id).map(({ done, payload }) => [done, payload.length]), [[true, 0]]);
    });
}

// ── What the two ways of one request are compared by ─────────────────────────

/** A route under `/transcode/` or any other that tells what it was given. */
const tellsTheRequest = (app, url) => app.get(url, (request) => ({
  url: request.url, params: request.params, query: request.query
}));

/** The status, the headers, whether there is a body and its bytes, of one forwarded answer. */
async function seenOf(answer) {
  // `keep-alive` and `connection` describe the connection; `date` is the clock's.
  const headers = [...answer.headers].filter(([name]) => !["keep-alive", "connection", "date"].includes(name));
  return {
    status: answer.status,
    headers,
    hasBody: answer.body !== null,
    body: Buffer.from(await drained(answer)).toString("latin1")
  };
}

/** The same request forwarded both ways: `[in process, over a connection]`. */
async function bothWays(web, over) {
  const inProcess = await seenOf(await forward(web, over));
  assert.equal(web.connections(), 0, "the first of the two crossed a connection");
  const overConnection = await seenOf(await forward(web, { ...over, callInProcess: undefined }));
  assert.equal(web.connections(), 1);
  return [inProcess, overConnection];
}

// ── AC-10: one address, judged, chosen by and given on ───────────────────────

for (const { requestPath, resolved } of [
  { requestPath: "/transcode/%2e%2e/api/sources", resolved: "/api/sources" },
  { requestPath: "/transcode/%2E%2e/stream", resolved: "/stream" },
  { requestPath: "/transcode/s/%2e%2e/%2E%2E/health", resolved: "/health" }
]) {
  test(`${requestPath} resolves outside /transcode/ and goes over a connection, to ${resolved}`,
    { timeout: BOUND }, async (t) => {
      const web = await webServer(t, (app) => tellsTheRequest(app, resolved));

      const answer = await seenOf(await forward(web, { path: requestPath }));

      assert.equal(web.calls.length, 0);
      assert.equal(web.connections(), 1);
      assert.equal(answer.status, 200);
      assert.equal(JSON.parse(answer.body).url, resolved);
    });
}

test("a path under /transcode/ that resolves to a route outside the browser set is refused and reaches the server in neither way",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => tellsTheRequest(app, "/media"));

    for (const requestPath of ["/transcode/%2e%2e/media", "/transcode/s/%2E%2E/%2e%2e/media"]) {
      await assert.rejects(forward(web, { path: requestPath }), LoopbackRefusal);
    }

    assert.equal(web.calls.length, 0);
    assert.equal(web.connections(), 0);
  });

/** Both ways give the route the same request, and the in-process call is asked for the resolved address. */
function sameRequest(options, rows) {
  for (const { what, requestPath, query = "", resolved, status = 200 } of rows) {
    test(`the route gets one address either way: ${what}`, options, async (t) => {
      const web = await webServer(t, (app) => tellsTheRequest(app, "/transcode/*"));

      const [inProcess, overConnection] = await bothWays(web, { path: requestPath, query });

      assert.equal(inProcess.status, status);
      assert.equal(overConnection.status, status);
      assert.equal(inProcess.body, overConnection.body);
      assert.equal(web.calls[0].url, resolved);
    });
  }
}

sameRequest({ timeout: BOUND }, [
  { what: "a path that leaves /transcode/ and comes back", requestPath: "/transcode/s/%2e%2e/%2e%2e/transcode/s/a.mp4",
    resolved: "/transcode/s/a.mp4" },
  { what: "an encoded dot segment inside /transcode/", requestPath: "/transcode/s/v/%2e%2e/a.mp4",
    resolved: "/transcode/s/a.mp4" },
  { what: "a backslash", requestPath: "/transcode/s\\a.mp4", resolved: "/transcode/s/a.mp4" },
  { what: "a tab in the path", requestPath: "/transcode/s/a\tb.mp4", resolved: "/transcode/s/ab.mp4" },
  { what: "a line feed in the path", requestPath: "/transcode/s/a\nb.mp4", resolved: "/transcode/s/ab.mp4" },
  { what: "a space at the end without a query", requestPath: "/transcode/s/a.mp4 ", resolved: "/transcode/s/a.mp4" },
  { what: "a space at the end of the path with a query", requestPath: "/transcode/s/a.mp4 ", query: "a=1",
    resolved: "/transcode/s/a.mp4%20?a=1" },
  { what: "a number sign in the path", requestPath: "/transcode/s/a#b.mp4", query: "a=1", resolved: "/transcode/s/a" },
  { what: "a number sign in the query", requestPath: "/transcode/s/a.mp4", query: "a=1#b=2",
    resolved: "/transcode/s/a.mp4?a=1" },
  { what: "a tab and a quote in the query", requestPath: "/transcode/s/a.mp4", query: "a=\t\"",
    resolved: "/transcode/s/a.mp4?a=%22" },
  { what: "a letter outside ASCII", requestPath: "/transcode/s/é.mp4", resolved: "/transcode/s/%C3%A9.mp4" }
]);

sameRequest({ timeout: BOUND }, [
  { what: "an encoded slash", requestPath: "/transcode/s/a%2Fb.mp4", resolved: "/transcode/s/a%2Fb.mp4" },
  { what: "an encoded percent sign", requestPath: "/transcode/s/%252e/a.mp4", resolved: "/transcode/s/%252e/a.mp4" },
  { what: "a semicolon", requestPath: "/transcode/s/a;b.mp4", resolved: "/transcode/s/a;b.mp4" },
  { what: "an escape that is not valid", requestPath: "/transcode/s/%zz.mp4", resolved: "/transcode/s/%zz.mp4", status: 400 }
]);

// ── AC-11: one set of headers, checked before either way ─────────────────────

/** A header HTTP does not allow is answered 502 and the server is called in neither way. */
function refusedHeader(options, requestPaths, rows) {
  for (const requestPath of requestPaths) {
    for (const { what, headers } of rows) {
      test(`${what} is answered 502 on ${requestPath}, and the server is not called`, options, async (t) => {
        let entered = 0;
        const web = await webServer(t, (app) => app.get(requestPath, () => {
          entered += 1;
          return "ok";
        }));
        const { channel } = openChannel(t, web);

        const request = await answered(channel, requestPath, { headers });

        assert.equal(channel.about(request.id)[0].data.status, 502);
        assert.equal(entered, 0);
        assert.equal(web.calls.length, 0);
        assert.equal(web.connections(), 0);
      });
    }
  }
}

const NOT_ALLOWED_BY_EVERY_CHECK = [
  { what: "a header name with a space", headers: { "x a": "1" } },
  { what: "an empty header name", headers: { "": "1" } },
  { what: "a header value with a line feed inside", headers: { "x-a": "1\n2" } },
  { what: "a header value with a character above 255", headers: { "x-a": "1Ā2" } }
];
const NOT_ALLOWED_CONTROLS = [
  { what: "a header value with the character 1", headers: { "x-a": "1\u00012" } },
  { what: "a header value with the character 127", headers: { "x-a": "1\u007f2" } }
];

refusedHeader({ timeout: BOUND }, [FRAGMENT_PATH], NOT_ALLOWED_BY_EVERY_CHECK);
refusedHeader({ timeout: BOUND }, ["/api/sources"], NOT_ALLOWED_BY_EVERY_CHECK);
refusedHeader({ timeout: BOUND }, [FRAGMENT_PATH], NOT_ALLOWED_CONTROLS);
refusedHeader({ timeout: BOUND }, ["/api/sources"], NOT_ALLOWED_CONTROLS);

/** What the route is given of the page's headers, the same either way. */
async function headersSeen(t, headers, names) {
  const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (request) =>
    Object.fromEntries(names.map((name) => [name, request.headers[name] ?? null]))));
  const [inProcess, overConnection] = await bothWays(web, { headers });
  return [JSON.parse(Buffer.from(inProcess.body, "latin1").toString("utf8")),
    JSON.parse(Buffer.from(overConnection.body, "latin1").toString("utf8"))];
}

test("a tab inside a header value and the characters 128 to 255 reach the route unchanged either way",
  { timeout: BOUND }, async (t) => {
    const high = Array.from({ length: 128 }, (_, at) => String.fromCharCode(128 + at)).join("");
    const headers = { "x-tab": "a\tb", "x-high": `a${high}b` };

    const [inProcess, overConnection] = await headersSeen(t, headers, ["x-tab", "x-high"]);

    assert.deepEqual(inProcess, headers);
    assert.deepEqual(overConnection, headers);
  });

test("white space around a header value is gone either way",
  { timeout: BOUND }, async (t) => {
    const [inProcess, overConnection] = await headersSeen(t, { "x-a": " \t a b \t " }, ["x-a"]);

    assert.deepEqual(inProcess, { "x-a": "a b" });
    assert.deepEqual(overConnection, { "x-a": "a b" });
  });

test("the values of one header name in two spellings are joined either way",
  { timeout: BOUND }, async (t) => {
    const [inProcess, overConnection] = await headersSeen(t, { Range: "bytes=0-1", range: "bytes=2-3" }, ["range"]);

    assert.deepEqual(inProcess, { range: "bytes=0-1, bytes=2-3" });
    assert.deepEqual(overConnection, { range: "bytes=0-1, bytes=2-3" });
  });

// ── AC-12: the body is held once ─────────────────────────────────────────────

/** `web`'s in-process call, with the stream of its answer kept for the check. */
function keepingStream(web) {
  const kept = {};
  return {
    kept,
    callInProcess: async (options) => {
      const answer = await web.callInProcess(options);
      const stream = answer.stream();
      kept.stream = stream;
      answer.stream = () => stream;
      return answer;
    }
  };
}

for (const { what, send } of [
  { what: "a stream of one buffer", send: (reply, body) => reply.send(Readable.from([body])) },
  { what: "a buffer", send: (reply, body) => reply.send(body) }
]) {
  test(`the first read of an answer that is ${what} gives the route's own memory`,
    { timeout: BOUND }, async (t) => {
      const body = patterned(1_000_000);
      const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) =>
        send(reply.type("video/mp4"), body)));

      const reader = (await forward(web)).body.getReader();
      const { value } = await reader.read();

      assert.equal(value.buffer, body.buffer, "the bytes were copied");
      assert.equal(value.byteOffset, body.byteOffset);
      assert.equal(value.byteLength, body.byteLength);
    });
}

test("nothing of an answer is read from the route before the body is asked for it",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => { openStreamRoute(app); });
    const { kept, callInProcess } = keepingStream(web);

    const answer = await forward(web, { callInProcess });
    await settle(5);

    assert.equal(kept.stream.readableDidRead, false);
    await answer.body.cancel();
  });

test("a route that can give without end makes no more chunks while nothing is read",
  { timeout: BOUND }, async (t) => {
    let made = 0;
    const source = new Readable({
      read() {
        made += 1;
        // A bound of the check itself: a reader that never stops must not take all memory.
        this.push(made <= 1_000 ? Buffer.alloc(MESSAGE_BYTES) : null);
      }
    });
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) => reply.send(source)));

    const answer = await forward(web);
    await settle(20);
    const atRest = made;
    await settle(20);

    assert.equal(made, atRest);
    assert.ok(atRest < 10, `${atRest} chunks made with nothing read`);
    await answer.body.cancel();
  });

test("a body cancelled before its first read closes the route's response and destroys its stream",
  { timeout: BOUND }, async (t) => {
    let route;
    const web = await webServer(t, (app) => { route = openStreamRoute(app); });

    const answer = await forward(web);
    await answer.body.cancel();
    await Promise.all([route.streamClosed, route.responseClosed]);

    assert.equal(web.calls.length, 1);
    assert.equal(route.stream.destroyed, true);
  });

test("a body cancelled while a read waits ends the read and the cancellation without waiting for the route",
  { timeout: BOUND }, async (t) => {
    let route;
    const web = await webServer(t, (app) => { route = openStreamRoute(app); });
    const reader = (await forward(web)).body.getReader();
    await reader.read();
    const waiting = reader.read();
    await settle(5);

    await reader.cancel();
    await Promise.all([waiting.catch(() => {}), route.streamClosed, route.responseClosed]);

    assert.equal(web.calls.length, 1);
    assert.equal(route.stream.destroyed, true);
  });

test("a request cancelled between the answer and the first read rejects that read and leaves no uncaught error",
  { timeout: BOUND }, async (t) => {
    let route;
    const web = await webServer(t, (app) => { route = openStreamRoute(app); });
    const controller = new AbortController();
    const answer = await forward(web, { signal: controller.signal });

    controller.abort();
    // An error with no listener would surface on a later turn and fail this check.
    await route.responseClosed;
    await settle(5);

    await assert.rejects(answer.body.getReader().read());
    assert.equal(web.calls.length, 1);
  });

for (const { what, chunks } of [
  { what: "several chunks arrive in order", chunks: [patterned(100_000), Buffer.alloc(10, 7), patterned(MESSAGE_BYTES)] },
  { what: "an empty body is read as empty", chunks: [] }
]) {
  test(`in process ${what}`, { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) =>
      reply.send(Readable.from(chunks, { objectMode: false }))));

    const body = Buffer.from(await drained(await forward(web)));

    assert.equal(web.connections(), 0);
    assert.ok(body.equals(Buffer.concat(chunks)), "the bytes differ");
  });
}

test("a route's stream that breaks before its first byte is answered 500 in process",
  { timeout: BOUND }, async (t) => {
    const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, (_request, reply) =>
      reply.send(new Readable({ read() { this.destroy(new Error("fixture: broke at once")); } }))));

    const answer = await forward(web);

    assert.equal(web.connections(), 0);
    assert.equal(answer.status, 500);
    await drained(answer);
  });

// ── AC-13: one answer either way ─────────────────────────────────────────────

/** The answer of `route` is the same in process as over a connection. */
function sameAnswer(options, rows) {
  for (const { what, status, hasBody, route } of rows) {
    test(`${what} is answered the same either way`, options, async (t) => {
      const web = await webServer(t, (app) => app.get(FRAGMENT_PATH, route));

      const [inProcess, overConnection] = await bothWays(web);

      assert.equal(overConnection.status, status);
      assert.equal(overConnection.hasBody, hasBody);
      assert.deepEqual(inProcess, overConnection);
    });
  }
}

sameAnswer({ timeout: BOUND }, [
  { what: "a 205", status: 205, hasBody: false, route: (_request, reply) => reply.code(205).send() },
  { what: "two Set-Cookie values", status: 200, hasBody: true,
    route: (_request, reply) => reply.header("set-cookie", "a=1").header("set-cookie", "b=2").send("ok") },
  { what: "a header the route states twice", status: 200, hasBody: true,
    route: (_request, reply) => reply.header("x-a", ["1", "2"]).send("ok") }
]);

sameAnswer({ timeout: BOUND }, [
  { what: "a 204", status: 204, hasBody: false, route: (_request, reply) => reply.code(204).send() },
  { what: "a 304", status: 304, hasBody: false, route: (_request, reply) => reply.code(304).send() },
  { what: "a 302 with a location", status: 302, hasBody: true,
    route: (_request, reply) => reply.code(302).header("location", "/transcode/s/other.mp4").send() },
  { what: "a 416 with a body", status: 416, hasBody: true,
    route: (_request, reply) => reply.code(416).header("content-range", "bytes */10").type("application/problem+json").send("out of range") }
]);
