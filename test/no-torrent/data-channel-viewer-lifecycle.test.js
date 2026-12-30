import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 5_000;

const VIEWER = `/viewers/${randomUUID()}`;
/** A request of the page as an event; `cancelOf` ends the one of that id. */
const requestOf = (path, over = {}) =>
  eventOf("http.request", VIEWER, { method: "GET", path, query: "", headers: {}, bodyBytes: 0, ...over });
const cancelOf = (id) => eventOf("http.cancel", VIEWER, {}, { causationid: id });

class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.closed = null;
  }

  getLabel() {
    return this.label;
  }

  onMessage(callback) {
    this.message = callback;
  }

  onClosed(callback) {
    this.closed = callback;
  }

  onError() {}

  sendMessage(message) {
    this.messages.push(message);
  }

  close() {
    this.closed?.();
  }
}

/**
 * A global setTimeout whose time moves only when the check moves it. When the
 * check ends, every handle it gave out goes on real timers.
 *
 * undici keeps its request timeouts on one clock per module: the first of them
 * calls the global setTimeout, and every later one refreshes that handle
 * (undici lib/util/timers.js, refreshTimeout). A handle from node:test's mocked
 * timers does nothing on refresh(), so they move that clock one step only.
 */
function manualClock(t) {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let now = 0;
  let real = false;
  const armed = new Set();
  class Handle {
    constructor(callback, delay, args) {
      Object.assign(this, { callback, delay, args, timer: null });
      this.refresh();
    }

    refresh() {
      realClearTimeout(this.timer);
      if (real) {
        this.timer = realSetTimeout(this.callback, this.delay, ...this.args).unref();
      } else {
        this.due = now + this.delay;
        armed.add(this);
      }
      return this;
    }

    unref() {
      return this;
    }
  }
  t.mock.method(globalThis, "setTimeout", (callback, delay = 0, ...args) => new Handle(callback, delay, args));
  t.mock.method(globalThis, "clearTimeout", (timer) => {
    if (!(timer instanceof Handle)) return realClearTimeout(timer);
    armed.delete(timer);
    realClearTimeout(timer.timer);
  });
  // undici keeps this handle as its clock for the rest of the process.
  t.after(() => {
    real = true;
    for (const handle of armed) handle.refresh();
    armed.clear();
  });
  const earliest = () => [...armed].reduce((first, handle) => (!first || handle.due < first.due ? handle : first), null);
  return {
    armed: () => armed.size,
    advance(ms) {
      const until = now + ms;
      for (let next = earliest(); next && next.due <= until; next = earliest()) {
        armed.delete(next);
        now = next.due;
        next.callback(...next.args);
      }
      now = until;
    }
  };
}

// First in this file: once any request has put undici's clock on a real timer,
// no check in this process can move it.
test("a response held past undici's default five-minute timeouts still reaches the browser", { timeout: BOUND }, async (t) => {
  // undici's default for both the headers and the body wait. Its clock moves in
  // half-second steps and a timeout starts counting on the step after it is
  // armed, so two seconds more passes either default.
  const pastDefault = 300_000 + 2_000;
  const clock = manualClock(t);
  let arrived;
  const held = new Promise((resolve) => { arrived = resolve; });
  // A synthetic HTTP route only; no proxy or torrent client is started.
  const server = createServer((_request, response) => arrived(response));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const channel = new FakeDataChannel("proxy");
  const handler = createDataChannelHandler({ proxyPort: server.address().port, proxyId: "p1" });
  handler.handleChannel("held-peer", channel);
  t.after(async () => {
    channel.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const events = [];
  let recheck = () => {};
  const record = (event) => { events.push(event); recheck(); };
  channel.sendMessage = (text) => {
    const message = JSON.parse(text);
    if (typeOf(message)) record({ type: typeOf(message), status: message.data.status, reason: message.data.reason });
  };
  channel.sendMessageBinary = frame =>
    record(frame[0] === 1 ? { type: "done" } : { type: "body", bytes: Buffer.from(frame.subarray(2 + frame[1])) });
  // The first message of one of `types`, once the channel has carried it.
  const first = (...types) => new Promise((resolve) => {
    recheck = () => {
      const event = events.find(candidate => types.includes(candidate.type));
      if (event) resolve(event);
    };
    recheck();
  });

  channel.message(JSON.stringify(requestOf("/stream")));
  const response = await held;
  assert.ok(clock.armed() > 0, "undici's clock is on this check's setTimeout");

  clock.advance(pastDefault);
  response.writeHead(200, { "content-type": "video/mp4" });
  response.write("first-");
  const started = await first("http.response");
  assert.equal(started.status, 200, "the headers wait ended the request");

  clock.advance(pastDefault);
  response.end("rest");
  const ended = await first("done", "http.cancel");
  assert.equal(ended.type, "done", `the body wait ended the request: ${ended.reason}`);
  const body = Buffer.concat(events.filter(event => event.type === "body").map(event => event.bytes));
  assert.equal(body.toString(), "first-rest");
});

test("the loopback dispatcher forwards a real HTTP response through the channel", { timeout: BOUND }, async (t) => {
  // A synthetic HTTP response only; no proxy or torrent client is started.
  const server = createServer((_request, response) => response.end("held-media"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const channel = new FakeDataChannel("proxy");
  const handler = createDataChannelHandler({ proxyPort: server.address().port, proxyId: "p1" });
  handler.handleChannel("loopback-peer", channel);
  t.after(async () => {
    channel.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const chunks = [];
  let finish, failed;
  const completed = new Promise((resolve, reject) => { finish = resolve; failed = reject; });
  const send = channel.sendMessage.bind(channel);
  channel.sendMessage = message => {
    send(message);
    const parsed = JSON.parse(message);
    if (typeOf(parsed) === "http.cancel") failed(new Error(parsed.data.reason));
  };
  channel.sendMessageBinary = frame => {
    if (frame[0] === 1) finish();
    else chunks.push(frame.subarray(2 + frame[1]));
  };
  channel.message(JSON.stringify(requestOf("/healthz")));
  await completed;
  assert.equal(channel.messages.map(message => JSON.parse(message)).find(message => typeOf(message) === "http.response").data.status, 200);
  assert.equal(Buffer.concat(chunks).toString(), "held-media");
});

test("the loopback request carries its data-channel request ID", { timeout: BOUND }, async (t) => {
  let received;
  const server = createServer((request, response) => {
    received = request.headers["x-ttv-forwarded-request-id"];
    response.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const channel = new FakeDataChannel("proxy");
  const handler = createDataChannelHandler({ proxyPort: server.address().port, proxyId: "p1" });
  handler.handleChannel("request-id-peer", channel);
  t.after(async () => {
    channel.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const completed = new Promise((resolve) => {
    const send = channel.sendMessage.bind(channel);
    channel.sendMessage = message => {
      send(message);
      if (typeOf(JSON.parse(message)) === "http.response") resolve();
    };
  });
  const request = requestOf("/healthz", { headers: { "x-ttv-forwarded-request-id": "untrusted-value" } });
  channel.message(JSON.stringify(request));
  await completed;
  assert.equal(received, request.id);
});

test("chapter changes reach only the requested file and stop after channel closure", (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1" });
  const selected = new FakeDataChannel("proxy");
  const other = new FakeDataChannel("proxy");
  selected.sendMessageBinary = () => {};
  other.sendMessageBinary = () => {};
  handler.handleChannel("chapter-peer", selected);
  handler.handleChannel("other-peer", other);
  t.after(() => { selected.close(); other.close(); });
  selected.message(JSON.stringify(requestOf("/api/sources/source/chapters", { query: "fileIndex=1" })));
  other.message(JSON.stringify(requestOf("/api/sources/source/chapters")));
  const notices = (channel) => channel.messages.filter((message) => JSON.parse(message).type === "chapters-changed");
  handler.publishChaptersChanged({ sourceKey: "source", fileIndex: 0, revision: 1 });
  assert.equal(notices(other).length, 0);
  handler.publishChaptersChanged({ sourceKey: "source", fileIndex: 1, revision: 2 });
  assert.equal(notices(selected).length, 1);
  assert.equal(notices(other).length, 0);
  selected.close();
  handler.publishChaptersChanged({ sourceKey: "source", fileIndex: 1, revision: 3 });
  assert.equal(notices(selected).length, 1);
});

test("cancellation releases a response stalled on a full outgoing channel", { timeout: BOUND }, async (t) => {
  let cancelled;
  let reachedQueue;
  const released = new Promise((resolve) => { cancelled = resolve; });
  const queued = new Promise((resolve) => { reachedQueue = resolve; });
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(1024)); },
    cancel() { cancelled(); }
  })));
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1" });
  const channel = new FakeDataChannel("proxy");
  channel.sendMessageBinary = () => {};
  channel.bufferedAmount = () => { reachedQueue(); return 16 * 1024 * 1024; };
  handler.handleChannel("queue-peer", channel);
  t.after(() => channel.close());
  const request = requestOf("/healthz");
  channel.message(JSON.stringify(request));
  await queued;
  channel.message(JSON.stringify(cancelOf(request.id)));
  await released;
  assert.equal(channel.messages.some((message) => typeOf(JSON.parse(message)) === "http.cancel"), false);
});

test("cancelling a browser request aborts its local HTTP wait", { timeout: BOUND }, async (t) => {
  let receivedSignal;
  let requestEnded;
  const ended = new Promise((resolve) => { requestEnded = resolve; });
  t.mock.method(globalThis, "fetch", (_url, options) => {
    receivedSignal = options.signal;
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        reject(new DOMException("Cancelled", "AbortError"));
        requestEnded();
      }, { once: true });
    });
  });
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1" });
  const channel = new FakeDataChannel("proxy");
  handler.handleChannel("cancel-peer", channel);
  t.after(() => channel.close());
  const request = requestOf("/healthz");
  channel.message(JSON.stringify(request));
  assert.equal(receivedSignal?.aborted, false);
  channel.message(JSON.stringify(cancelOf(request.id)));
  await ended;
  assert.equal(receivedSignal.aborted, true);
});

test("a different channel cannot cancel another connection's request", (t) => {
  let receivedSignal;
  t.mock.method(globalThis, "fetch", (_url, options) => {
    receivedSignal = options.signal;
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("Closed", "AbortError")), { once: true });
    });
  });
  const handler = createDataChannelHandler({ proxyPort: 9090, proxyId: "p1" });
  const channel = new FakeDataChannel("proxy");
  const other = new FakeDataChannel("proxy");
  handler.handleChannel("one-peer", channel);
  handler.handleChannel("other-peer", other);
  t.after(() => { channel.close(); other.close(); });
  const request = requestOf("/healthz");
  channel.message(JSON.stringify(request));
  other.message(JSON.stringify(cancelOf(request.id)));
  assert.equal(receivedSignal?.aborted, false);
  channel.close();
  assert.equal(receivedSignal.aborted, true);
});

test("a viewer remains present until every data channel on the connection closes", () => {
  const gone = [];
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerGone: (consumerId, reason) => gone.push({ consumerId, reason })
  });
  const media = new FakeDataChannel("proxy");
  const control = new FakeDataChannel("proxy-control");
  const probe = new FakeDataChannel("proxy-fast");

  handler.handleChannel("peer-session", media);
  handler.handleChannel("peer-session", control);
  handler.handleChannel("peer-session", probe);
  control.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));

  control.close();
  assert.deepEqual(gone, [], "closing the control channel alone does not release the viewer");

  media.close();
  assert.deepEqual(gone, [], "the viewer remains while the probe channel is still open");

  probe.close();
  assert.deepEqual(gone, [
    { consumerId: "viewer-1", reason: "the connection closed" }
  ]);
});

test("a closing connection does not release a viewer already named on its replacement", () => {
  const gone = [];
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onViewerGone: (consumerId, reason) => gone.push({ consumerId, reason })
  });
  const oldControl = new FakeDataChannel("proxy-control");
  const oldMedia = new FakeDataChannel("proxy");
  const newControl = new FakeDataChannel("proxy-control");
  const newMedia = new FakeDataChannel("proxy");

  handler.handleChannel("old-peer", oldControl);
  handler.handleChannel("old-peer", oldMedia);
  oldControl.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  handler.handleChannel("new-peer", newControl);
  handler.handleChannel("new-peer", newMedia);
  newControl.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));

  oldControl.close();
  oldMedia.close();
  assert.deepEqual(gone, [], "the old connection no longer owns the viewer");

  newControl.close();
  assert.deepEqual(gone, [], "the replacement still has its media channel");
  newMedia.close();
  assert.deepEqual(gone, [
    { consumerId: "viewer-1", reason: "the connection closed" }
  ]);
});

/**
 * A page on an old connection that raises a trial connection beside it, the
 * way it does when the old one stops delivering.
 */
function trialBeside(gone) {
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    viewersWantingCues: () => ["viewer-1"],
    onViewerGone: (consumerId, reason) => gone.push({ consumerId, reason })
  });
  const old = { control: new FakeDataChannel("proxy-control"), media: new FakeDataChannel("proxy") };
  const trial = { control: new FakeDataChannel("proxy-control"), media: new FakeDataChannel("proxy") };
  handler.handleChannel("old-peer", old.control);
  handler.handleChannel("old-peer", old.media);
  old.control.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  handler.handleChannel("trial-peer", trial.control);
  handler.handleChannel("trial-peer", trial.media);
  trial.control.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  const cuesOn = (channel) => channel.messages.filter((message) => message.includes("subtitle-cues")).length;
  const push = () =>
    handler.publishSubtitleCues({
      sourceKey: "torrent:abc",
      fileIndex: 0,
      trackIndex: 0,
      cues: [{ start: 1, end: 2, text: "line" }],
      language: "en",
      detectedLanguage: null,
      cursor: 1
    });
  return { old, trial, cuesOn, push };
}

test("closing a trial connection keeps the viewer and their cues on the old one", () => {
  // The old connection delivered again before the trial was adopted, so the
  // page closes the trial. The viewer never left.
  const gone = [];
  const { old, trial, cuesOn, push } = trialBeside(gone);
  trial.control.close();
  trial.media.close();
  assert.deepEqual(gone, [], "the viewer is still on the old connection");
  push();
  assert.equal(cuesOn(old.control), 1, "cues reach the channel the viewer named themselves on");
  old.control.close();
  old.media.close();
  assert.deepEqual(gone, [{ consumerId: "viewer-1", reason: "the connection closed" }]);
});

test("after a trial connection is adopted, cues go to it and the old one's close releases nobody", () => {
  const gone = [];
  const { old, trial, cuesOn, push } = trialBeside(gone);
  push();
  assert.equal(cuesOn(trial.control), 1, "the newest connection carrying the viewer is used");
  assert.equal(cuesOn(old.control), 0);
  old.control.close();
  old.media.close();
  assert.deepEqual(gone, []);
  push();
  assert.equal(cuesOn(trial.control), 2);
});

test("a viewer whose newest channel closed is reached on the older connection", () => {
  const gone = [];
  const { old, trial, cuesOn, push } = trialBeside(gone);
  trial.control.close();
  push();
  assert.equal(cuesOn(old.control), 1);
  assert.deepEqual(gone, [], "the trial connection still has its media channel");
});

test("a connection the transport no longer knows is not probed any more, though no channel said it closed", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  let alive = true;
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    getTransportSnapshot: () => (alive ? { bytesSent: 0, bytesReceived: 0 } : null),
    onViewerGone: () => {}
  });
  const channels = ["proxy", "proxy-control", "proxy-fast"].map((label) => new FakeDataChannel(label));
  for (const channel of channels) {
    handler.handleChannel("trial-peer", channel);
  }
  const probes = () =>
    channels.reduce((sum, channel) => sum + channel.messages.filter((message) => typeOf(JSON.parse(message)) === "link.probe").length, 0);
  t.mock.timers.tick(2_000);
  assert.ok(probes() > 0, "an open connection is probed");

  // Field 2026-10-04: the peer connection closed 70 ms after its channels
  // opened, and none of them reported `onClosed`.
  alive = false;
  const advance = (ms) => {
    // Second by second: the watcher compares the clock between its own ticks,
    // and one long jump lands every tick on the same instant.
    for (let elapsed = 0; elapsed < ms; elapsed += 1_000) t.mock.timers.tick(1_000);
  };
  advance(30_000);
  const afterGone = probes();
  advance(30_000);
  assert.equal(probes(), afterGone, "nothing is sent on a connection that is gone");
});

test("a live chapter notification send failure is logged at warn or error", (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const failures = [];
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    logger: {
      info() {},
      warn: (line) => failures.push(line),
      error: (line) => failures.push(line)
    }
  });
  const channel = new FakeDataChannel("proxy");
  const send = channel.sendMessage.bind(channel);
  let notificationAttempted = false;
  channel.sendMessage = (message) => {
    if (JSON.parse(message).type === "chapters-changed") {
      notificationAttempted = true;
      throw new Error("fixture notification send failed");
    }
    send(message);
  };
  channel.sendMessageBinary = () => {};
  handler.handleChannel("chapter-peer", channel);
  t.after(() => channel.close());
  channel.message(JSON.stringify(requestOf("/api/sources/source/chapters", { query: "fileIndex=1" })));

  handler.publishChaptersChanged({ sourceKey: "source", fileIndex: 1, revision: 1 });

  assert.equal(notificationAttempted, true, "the active subscriber receives a send attempt");
  assert.equal(failures.length, 1, "the native notification failure is reported once");
  assert.match(failures[0], /chapter/i);
  assert.match(failures[0], /fixture notification send failed/);
});

test("actual context membership and duplicate header names are checked before loopback normalization", { timeout: BOUND }, async (t) => {
  const seen = [];
  const server = createServer((request, response) => { seen.push(request.headers["x-ttv-actual-context"]); response.end("ok"); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const channel = new FakeDataChannel("proxy");
  channel.sendMessageBinary = () => {};
  const handler = createDataChannelHandler({ proxyPort: server.address().port, proxyId: "p1" });
  handler.handleChannel("context-peer", channel);
  t.after(async () => {
    channel.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const consumer = VIEWER.slice("/viewers/".length);
  const local = JSON.stringify({ page: "page-a", action: "frame-a", revision: 1, consumer, seekId: randomUUID(), request: "request-1" });
  const foreign = JSON.stringify({ page: "page-b", action: "frame-b", revision: 1, consumer: "viewer-b", seekId: null, request: "request-2" });
  for (const headers of [
    { "X-Ttv-Actual-Context": local },
    { "X-Ttv-Actual-Context": foreign },
    { "x-ttv-actual-context": local, "X-Ttv-Actual-Context": foreign }
  ]) {
    const done = Promise.withResolvers();
    channel.sendMessage = message => { if (typeOf(JSON.parse(message)) === "http.response") done.resolve(JSON.parse(message).data.status); };
    channel.message(JSON.stringify(requestOf("/healthz", { headers })));
    assert.equal(await done.promise, 200, "observation headers do not fail playback");
  }
  assert.deepEqual(seen, [local, undefined, undefined]);
});

test("native opening generation crosses only its exact trusted context without changing the request", { timeout: BOUND }, async (t) => {
  const seen = new Map();
  const server = createServer((request, response) => {
    const values = name => request.rawHeaders.flatMap((header, index) =>
      index % 2 === 0 && header.toLowerCase() === name ? [request.rawHeaders[index + 1]] : []);
    seen.set(request.headers["x-ttv-forwarded-request-id"], {
      method: request.method, url: request.url, marker: request.headers["x-fixture-ordinary"],
      actual: values("x-ttv-actual-context"), generation: values("x-ttv-opening-generation")
    });
    response.setHeader("x-fixture-result", "unchanged");
    response.end("fixture source list");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const warnings = [];
  const handler = createDataChannelHandler({ proxyPort: server.address().port, proxyId: "p1",
    logger: { info() {}, warn: line => warnings.push(line), error() {} } });
  const channel = new FakeDataChannel("proxy");
  const otherChannel = new FakeDataChannel("proxy");
  const otherConsumer = randomUUID();
  handler.handleChannel("opening-context-peer", channel);
  handler.handleChannel("other-context-peer", otherChannel);
  t.after(async () => {
    channel.close(); otherChannel.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const consumer = VIEWER.slice("/viewers/".length);
  const local = JSON.stringify({ page: "page-a", action: "frame-a", revision: 1, consumer, seekId: randomUUID(), request: "request-1" });
  const noSeek = JSON.stringify({ ...JSON.parse(local), seekId: null });
  const foreign = JSON.stringify({ ...JSON.parse(local), consumer: otherConsumer });
  // This is a real other connection's accepted sender, not just invented viewer text.
  otherChannel.message(JSON.stringify(eventOf("link.ping", `/viewers/${otherConsumer}`)));
  assert.ok(otherChannel.messages.some(message => typeOf(JSON.parse(message)) === "link.echo"));
  const path = "/api/sources/fixture/files";
  const query = `consumerId=${consumer}`;
  const ordinary = { "x-fixture-ordinary": "keep-this", "x-ttv-forwarded-request-id": "untrusted-header" };
  const wait = { "x-ttv-wait-trace": "page-a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1" };
  const actual = { ...wait, "x-ttv-actual-context": local };
  const gen = value => ({ ...actual, "x-ttv-opening-generation": value });

  async function send(headers) {
    const request = requestOf(path, { query, headers: { ...ordinary, ...headers } });
    const done = Promise.withResolvers();
    const chunks = [];
    let response, ended;
    channel.sendMessage = text => {
      const event = JSON.parse(text);
      if (event.causationid !== request.id) return;
      if (typeOf(event) === "http.response") response = event;
      if (typeOf(event) === "http.cancel") done.reject(new Error(event.data.reason));
    };
    channel.sendMessageBinary = frame => {
      const frameId = Buffer.from(frame.subarray(2, 2 + frame[1])).toString("ascii");
      if (frameId !== request.id) { done.reject(new Error("unexpected response frame identity")); return; }
      if (frame[0] === 1) { ended = frameId; done.resolve(); }
      else chunks.push(Buffer.from(frame.subarray(2 + frame[1])));
    };
    channel.message(JSON.stringify(request));
    await done.promise;
    assert.equal(response?.data.status, 200);
    assert.equal(response?.data.headers["x-fixture-result"], "unchanged");
    assert.equal(ended, request.id);
    assert.equal(Buffer.concat(chunks).toString(), "fixture source list");
    const received = seen.get(request.id);
    assert.ok(received, "only the actual native request id may name the loopback request");
    assert.deepEqual([received.method, received.url, received.marker], ["GET", `${path}?${query}`, "keep-this"]);
    return received;
  }

  const cases = [
    ["opt-out", {}, [], []],
    ["null no-seek generation zero", { ...wait, "X-Ttv-Actual-Context": noSeek, "X-Ttv-Opening-Generation": "0" }, [noSeek], ["0"]],
    ["numeric generation", gen("7"), [local], ["7"]],
    ["opaque numeric generation", gen('"7"'), [local], ['"7"']],
    ["maximum ordinal", gen("9007199254740991"), [local], ["9007199254740991"]],
    ["maximum opaque generation", gen(JSON.stringify("g".repeat(128))), [local], [JSON.stringify("g".repeat(128))]],
    ["missing generation", actual, [local], []],
    ...["{", "", "null", "true", "[]", "[7]", '{"generation":7}', "-1", "7.5", "9007199254740992",
      "7e0", "-0", " 7 ", String.raw`"\u0067"`, '""', '"invalid space"', JSON.stringify("g".repeat(129)), "7, 7"]
      .map(value => [`malformed or noncanonical generation ${value}`, gen(value), [local], []]),
    ["duplicate case-folded generation", { ...gen("7"), "X-Ttv-Opening-Generation": "7" }, [local], []],
    ["conflicting case-folded generation", { ...gen("7"), "X-Ttv-Opening-Generation": '"7"' }, [local], []],
    ["standalone generation", { ...wait, "x-ttv-opening-generation": "7" }, [], []],
    ["malformed strict context", { ...gen("7"), "x-ttv-actual-context": "{" }, [], []],
    ["obsolete generation context", { ...gen("7"), "x-ttv-actual-context":
      JSON.stringify({ page: "page-a", action: "frame-a", revision: 1, consumer, generation: 7, request: "request-1" }) }, [], []],
    ["legacy context extended with generation", { ...gen("7"), "x-ttv-actual-context":
      JSON.stringify({ ...JSON.parse(local), generation: 7 }) }, [], []],
    ["duplicate strict context", { ...gen("7"), "X-Ttv-Actual-Context": local }, [], []],
    ["foreign live connection consumer", { ...gen("7"), "x-ttv-actual-context": foreign }, [], []]
  ];
  const results = [];
  for (const [label, headers, expectedActual, expectedGeneration] of cases) {
    results.push({ label, expectedActual, expectedGeneration, received: await send(headers) });
  }

  // A true array is not a string-valued header in the native message contract.
  // An encoded array string above is valid as a header and cannot refuse HTTP.
  const arrayRequest = requestOf(path, { query, headers: { ...ordinary, ...gen(["7", "7"]) } });
  const priorWarnings = warnings.length;
  channel.message(JSON.stringify(arrayRequest));
  assert.ok(warnings.slice(priorWarnings).some(line => line.includes("[contract] dropped") && line.includes("reason=schema")));
  assert.equal(handler.isRequestOpen(arrayRequest.id), false);
  const recovered = await send(actual);
  assert.deepEqual([recovered.actual, recovered.generation], [[local], []]);
  assert.equal(seen.has(arrayRequest.id), false);
  assert.equal(seen.size, cases.length + 1, "one ordinary loopback request per admitted event and none for the refused event");

  for (const { label, received, expectedActual, expectedGeneration } of results) {
    assert.deepEqual(received.actual, expectedActual, `${label}: preserve only the valid strict #574 context`);
    assert.deepEqual(received.generation, expectedGeneration, `${label}: only the valid bound diagnostic generation may cross native loopback`);
  }
});

test("a viewer whose naming channel closed is reached on the channel of the same connection their next event comes on (AC 3.2)", () => {
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    viewersWantingCues: () => ["viewer-1"]
  });
  const control = new FakeDataChannel("proxy-control"), media = new FakeDataChannel("proxy");
  handler.handleChannel("peer", control);
  handler.handleChannel("peer", media);
  const said = (channel) => channel.messages.filter((message) => message.includes("subtitle-cues")).length;
  const tell = () => handler.publishSubtitleCues({ sourceKey: "torrent:abc", fileIndex: 0, trackIndex: 0,
    cues: [{ start: 1, end: 2, text: "line" }], language: "en", detectedLanguage: null, cursor: 1 });
  control.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  media.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  tell();
  assert.deepEqual([said(control), said(media)], [1, 0], "the channel that named them");
  control.close();
  media.message(JSON.stringify(eventOf("link.ping", "/viewers/viewer-1")));
  tell();
  assert.deepEqual([said(control), said(media)], [1, 1]);
});
