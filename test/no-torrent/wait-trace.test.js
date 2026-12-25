import assert from "node:assert/strict";
import { test } from "node:test";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { tracePieceStorePut } from "../../services/torrent/worker/trace-piece-store-put.js";
import { beginSwarmLifecycleTrace, noteSwarmDiscovery, noteSwarmMetadata, noteSwarmPeer } from "../../services/torrent/worker/trace-swarm-lifecycle.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";

test("source observations expire and do not claim a request caused shared work", () => {
  let now = 0;
  const events = [];
  const trace = new SourceWaitTrace({ now: () => now, emit: value => events.push(value) });
  trace.remember("source", { wait: "wait", attempt: 2, operation: "b10" });
  now = 100;
  trace.source("source", "container-read", { queuedMs: 30, readMs: 70 });
  assert.equal(events[0].operation, null);
  assert.equal(events[0].at, 100);
  assert.equal(events[0].wait, "wait");
  trace.process("source", "P2", "begin", { at: 110, requestId: "read-1" });
  trace.process("source", "P2", "end", { at: 200, startedAt: 110, endedAt: 200, requestId: "read-1" });
  assert.deepEqual(events.slice(1).map(event => [event.process, event.phase, event.at]), [
    ["P2", "begin", 110], ["P2", "end", 200]
  ]);
  now = 30 * 60_000 + 1;
  trace.source("source", "container-read");
  assert.equal(events.length, 3);
});

test("untraced requests produce no events; traced finish is recorded once", async () => {
  let now = 10;
  const hooks = {};
  const events = [];
  const listeners = {};
  const trace = new SourceWaitTrace({ now: () => now, emit: value => events.push(value) });
  trace.install({ addHook: (name, fn) => { hooks[name] = fn; } });
  const reply = { statusCode: 200, raw: { once: (name, fn) => { listeners[name] = fn; }, writableFinished: true } };
  await hooks.onRequest({ headers: {} }, reply);
  assert.equal(events.length, 0);
  const req = { method: "POST", url: "/api/playback-plan", headers: { "x-ttv-wait-trace": "a",
    "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1", "x-ttv-wait-process": "A12" },
  body: { sourceKey: "source" } };
  await hooks.onRequest(req, reply);
  await hooks.preHandler(req);
  now = 100;
  await hooks.onSend(req, reply, "bytes");
  listeners.finish();
  listeners.close();
  assert.equal(events.filter(event => event.event === "http-end").length, 1);
  assert.equal(events.at(-1).duration, 90);
  assert.equal(events.at(-1).operation, "b1");
  assert.equal(events.find(event => event.event === "http-start").process, "P3");
  assert.equal(events.find(event => event.event === "http-end").phase, "end");
  const progressRequest = { method: "GET", url: "/api/transcode-sessions/session-1/progress?consumer=viewer",
    headers: { "x-ttv-wait-trace": "a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b2",
      "x-ttv-wait-process": "S2.1" } };
  await hooks.onRequest(progressRequest, reply);
  assert.equal(events.filter(event => event.event === "http-start").at(-1).process, "P14");
});

test("W9 records the exact piece-store write duration and preserves callback results", () => {
  let now = 20;
  const events = [];
  const originalResult = { accepted: true };
  const store = { put(index, bytes, callback) {
    assert.equal(index, 7);
    assert.equal(bytes.byteLength, 12);
    this.complete = callback;
    return originalResult;
  } };
  const trace = (process, phase, fields) => events.push({ process, phase, ...fields });
  assert.equal(tracePieceStorePut(store, trace, () => now), true);
  const callbackResults = [];
  assert.equal(store.put(7, new Uint8Array(12), error => callbackResults.push(error)), originalResult);
  now = 24.5;
  store.complete(null);
  assert.deepEqual(callbackResults, [null]);
  assert.deepEqual(events.map(event => [event.process, event.phase, event.piece, event.durationMs]), [
    ["W9", "begin", 7, undefined], ["W9", "end", 7, 4.5]
  ]);
});

test("W9 can attach after the store appears, remains single-wrapped, and records failures", () => {
  let now = 5;
  const events = [];
  const trace = (process, phase, fields) => events.push({ process, phase, ...fields });
  const late = {};
  assert.equal(tracePieceStorePut(late, trace, () => now), false);
  late.put = function (_index, _bytes, callback) { this.complete = callback; };
  assert.equal(tracePieceStorePut(late, trace, () => now), true);
  assert.equal(tracePieceStorePut(late, trace, () => now), false);
  late.put(3, new Uint8Array(4), () => {});
  now = 8;
  late.complete(new Error("disk write failed"));
  assert.deepEqual(events.map(event => [event.phase, event.durationMs, event.outcome]), [
    ["begin", undefined, undefined], ["end", 3, "error"]
  ]);
});

test("W3 and W4 measure first-peer and magnet-metadata waits on the worker clock", () => {
  let now = 10;
  const events = [];
  const timing = { addedAtMonotonic: 5, firstPeerAtMonotonic: null, peerWaitStartedAt: null, metadataWaitStartedAt: null };
  const trace = (process, phase, fields) => events.push({ process, phase, ...fields });
  beginSwarmLifecycleTrace(timing, trace, false, () => now);
  noteSwarmDiscovery(timing, trace, now);
  now = 30;
  noteSwarmPeer(timing, trace, false, () => now);
  now = 47;
  noteSwarmMetadata(timing, trace, 4, () => now);
  assert.deepEqual(events.map(event => [event.process, event.phase, event.durationMs]), [
    ["W3", "begin", undefined], ["W3", "end", 20], ["W4", "begin", undefined], ["W4", "end", 17]
  ]);
});

/** A function giving the process a traced request of this address is recorded under. */
async function processNamer() {
  const hooks = {};
  let named;
  const trace = new SourceWaitTrace({ now: () => 0, emit: (event) => { named = event.process; } });
  trace.install({ addHook: (name, fn) => { hooks[name] = fn; } });
  const reply = { statusCode: 200, raw: { once: () => {}, writableFinished: true } };
  const headers = { "x-ttv-wait-trace": "a", "x-ttv-wait-attempt": "1", "x-ttv-wait-operation": "b1" };
  return (url) => {
    // The hook's body runs when it is called; nothing in it waits.
    hooks.onRequest({ method: "GET", url, headers }, reply);
    return named;
  };
}

/** What named a media address before `/transcode/` was found once and the ending looked for after it. */
function transcodeProcessByExpression(path) {
  if (/\/transcode\/.*\.m3u8(?:\?|$)/.test(path)) return "P12";
  if (/\/transcode\/.*(?:init|\.mp4)(?:\?|$)/.test(path)) return "P12";
  if (/\/transcode\/.*(?:\.m4s|\.ts)(?:\?|$)/.test(path)) return "P12";
  return null;
}

test("a media address is one with `/transcode/` and, later on its line, an ending that closes it or precedes `?`", async () => {
  const processOf = await processNamer();
  for (const url of ["/transcode/a.m3u8", "/x/transcode/a.m3u8?t=1", "/transcode/.mp4", "/transcode/init", "/transcode/v-init?x",
    "/transcode/a.m4s", "/transcode/.ts", "/transcode/x?u=a.ts", "/transcode/a.ts?b?c", "/transcode/a?b.ts?c",
    "/transcode/\n/transcode/a.ts", "/a\n/transcode/a.ts"]) {
    assert.equal(processOf(url), "P12", JSON.stringify(url));
  }
  for (const url of ["/transcode/", "/transcode/a", "/transcode/a.m3u8x", "/transcode/a.ts/y", "/transcode/a.mp4.bak", "/transcode/ts",
    "/transcode/ats", "/transcode/am4s", "/transcode/amp4", "/transcode/am3u8",
    "/transcode.ts", "/a.ts/transcode/", "transcode/a.ts", "/transcodeinit", "/transcode/\n.ts", "/transcode/a.ts\n"]) {
    assert.equal(processOf(url), null, JSON.stringify(url));
  }
});

test("media addresses are named as the expressions before the scan named them", async () => {
  const processOf = await processNamer();
  forGeneratedTexts(5824, ["/transcode/", "/transcode/", "/", "transcode", ".m3u8", "m3u8", "init", ".mp4", "mp4", ".m4s", ".ts", ".", "?", "a",
    "\n", "\r", "\u2028", "\u2029"], (text) => {
    for (const url of [`/${text}`, `/transcode/${text}`]) {
      assert.equal(processOf(url), transcodeProcessByExpression(url), JSON.stringify(url));
    }
  });
});

test("an address of many `/transcode/` is named in linear time", async () => {
  const processOf = await processNamer();
  assertLinear(250, (size) => {
    const url = "/transcode/".repeat(size);
    return () => processOf(url);
  });
});
