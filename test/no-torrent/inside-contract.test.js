/**
 * @file The document of the contract also describes the messages inside the
 * programs: those of the proxy's two threads, with the answer to each question,
 * those of the server and its cache worker, and the page's own events
 * (torrent-tv/meta#574, AC 2.1, 2.2 and 7; OpenSpec `message-contract` and
 * `thread-messages`). And the plain TinyBase store that the page keeps its facts
 * in comes from the one importer of TinyBase (constraint 2).
 *
 * Reads files and calls checks. No thread, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { PREFIX } from "./helpers/contract-events.js";
import { ANSWERS, CACHE, CACHE_THREAD, FROM_MAIN, FROM_TORRENT, MAIN_THREAD, PAGE, TORRENT_THREAD, cacheSample, pageKeyOf, spoiledData, spoiledEnvelopes, threadSample } from "./helpers/inside-events.js";
import { sourceOf } from "./helpers/source-text.js";

const KINDS = { ...FROM_MAIN, ...FROM_TORRENT };
const inside = () => import("../../contract/inside.js");
const validators = () => import("../../contract/validators-inside.js");
const document = () => JSON.parse(sourceOf("contract/asyncapi.json"));

/** What a side of the thread gives for a message that the other one sent. */
const sideOf = (kind) => ({ source: kind in FROM_MAIN ? MAIN_THREAD : TORRENT_THREAD, types: [`thread.${kind}`] });

test("the channel of the proxy's threads has each kind that is sent and no other", async () => {
  const { messages } = document().channels.torrentThread;
  const { Command, Event } = await import("../../services/torrent/worker/protocol.js");
  const kinds = Object.keys(KINDS).map((kind) => `thread.${kind}`).sort();
  assert.deepEqual(Object.keys(messages).filter((key) => key !== "thread.sync").sort(), kinds);
  assert.deepEqual([...Object.values(Command), ...Object.values(Event)].filter((kind) => kind !== "thread.sync").sort(), kinds, "protocol.js names the same");
});

test("a message of each thread kind is read, and one with a wrong field or attribute is refused at that field", async (t) => {
  const { readObject } = await inside();
  const wrong = [];
  for (const [kind, sample] of Object.entries(KINDS)) {
    const event = threadSample(kind);
    const read = readObject(event, sideOf(kind));
    if (!read.event) wrong.push(`${kind}: ${JSON.stringify(read)}`);
    const spoiled = [...spoiledData(sample).map(({ what, path, data }) => ({ what: `${kind}: ${what}`, path, event: { ...event, data } })), ...spoiledEnvelopes(kind)];
    for (const { what, path, event: bad } of spoiled) {
      const refusal = readObject(bad, sideOf(kind));
      if (refusal.reason !== "schema" || refusal.path !== path || refusal.type !== `thread.${kind}`) wrong.push(`${what}: ${JSON.stringify(refusal)}`);
    }
  }
  t.assert.deepEqual(wrong, []);
});

test("a reader that lets a file go says that it is gone, or nothing", async () => {
  const { readObject } = await inside();
  const event = threadSample("release-whole-file");
  assert.equal(readObject({ ...event, data: { ...event.data, isGone: false } }, sideOf("release-whole-file")).path, "/data/isGone");
});

test("each field that may be left out may be left out", async (t) => {
  const { readObject, validateAnswer } = await inside();
  const { validateEvent } = await validators();
  const without = ({ data, optional = [] }) => optional.map((pointer) => {
    const holder = { data: structuredClone(data) };
    const keys = pointer.slice(1).split("/");
    delete keys.slice(0, -1).reduce((inner, key) => inner[key], holder)[keys.at(-1)];
    return { pointer, data: holder.data };
  });
  const wrong = [];
  for (const [kind, sample] of Object.entries(KINDS)) {
    for (const { pointer, data } of without(sample)) if (!readObject({ ...threadSample(kind), data }, sideOf(kind)).event) wrong.push(`${kind} ${pointer}`);
  }
  for (const [kind, sample] of Object.entries(ANSWERS)) for (const { pointer, data } of without(sample)) if (validateAnswer(kind, data)) wrong.push(`answer to ${kind} ${pointer}`);
  for (const [name, sample] of Object.entries(PAGE)) for (const { pointer, data } of without(sample)) if (validateEvent(pageKeyOf(name), { type: name, data })) wrong.push(`${name} ${pointer}`);
  t.assert.deepEqual(wrong, []);
});

test("the answer to each question has its own form", async (t) => {
  const { validateAnswer } = await inside();
  const questions = Object.keys(FROM_MAIN).filter((kind) => kind !== "fragment-done");
  assert.deepEqual(Object.keys(ANSWERS).sort(), questions.sort(), "the table of this check has an answer for each question");
  const wrong = [];
  for (const [kind, sample] of Object.entries(ANSWERS)) {
    const error = validateAnswer(kind, structuredClone(sample.data));
    if (error) wrong.push(`${kind}: ${JSON.stringify(error)}`);
    for (const { what, path, data } of spoiledData(sample)) {
      const refusal = validateAnswer(kind, data);
      if (refusal === null || `/data${refusal.path}` !== path) wrong.push(`${kind}: ${what}: ${JSON.stringify(refusal)}`);
    }
  }
  t.assert.deepEqual(wrong, []);
  assert.notEqual(validateAnswer("list-files", []), null, "a question that nobody asks has no answer");
});

test("an answer that has nothing to say is accepted in the form the torrent thread gives it", async () => {
  const { readObject, validateAnswer } = await inside();
  const { sourceCapture, forecastMs, ...figures } = ANSWERS["file-stats"].data;
  const nothing = {
    "read-held": [{ bytes: null }], "read-held-ranges": [{ buffers: null }], "acquire-whole-file": [null], "held-ranges": [{ ranges: [] }], "held-torrents": [{ held: [{ infoHash: "e6", progress: null, bytes: 1, wholeFiles: [] }] }],
    "file-stats": [{ pending: true, sourceCapture }, { sourceCapture, supply: null, forecastMs },
      { ...figures, knownPeers: null, queuedPeers: null, trackerSeeders: null, trackerLeechers: null, secondsToFirstPeer: null, secondsWaitingForFirstPeer: null, fileProgress: null, fileDownloaded: null, fileLength: null, supply: null, sourceCapture }],
    "priority-map": [true, { appliedMs: null, receivedAt: 1, repliedAt: 2 }]
  };
  for (const [kind, answers] of Object.entries(nothing)) for (const answer of answers) assert.equal(validateAnswer(kind, answer), null, `${kind}: ${JSON.stringify(answer)}`);
  assert.notEqual(validateAnswer("priority-map", false), null, "`true` is the only word for a map that nobody waits for");
  assert.notEqual(validateAnswer("file-stats", { pending: false, sourceCapture }), null, "`pending` is said only of figures that are awaited");
  for (const data of ["a text", [], 1]) {
    const event = { ...cacheSample("cache.result"), data };
    assert.equal(readObject(event, { source: CACHE_THREAD, types: ["cache.result"] }).path, "/data", `an answer of the cache's thread that is ${JSON.stringify(data)}`);
  }
});

test("a time without an end and a range without a limit cross the threads as they are", async () => {
  const { readObject } = await inside();
  const event = threadSample("priority-map");
  event.data.zones[0].deadlineAt = Number.POSITIVE_INFINITY;
  assert.ok(readObject(structuredClone(event), sideOf("priority-map")).event);
  event.data.zones[0].byteEnd = Number.POSITIVE_INFINITY;
  assert.equal(readObject(structuredClone(event), sideOf("priority-map")).path, "/data/zones/0/byteEnd", "and a place in a file has one");
  assert.ok(readObject({ ...threadSample("read-range"), data: { ...FROM_MAIN["read-range"].data, start: null, end: null } }, sideOf("read-range")).event, "the whole file");
  assert.ok(readObject({ ...threadSample("file-stats"), data: { ...FROM_MAIN["file-stats"].data, fileIndex: null } }, sideOf("file-stats")).event, "of no file");
});

test("a place in a file, an index and a length are whole numbers that are not negative", async () => {
  const { readObject, validateAnswer } = await inside();
  for (const [kind, ...fields] of [["file-stats", "fileIndex"], ["read-range", "fileIndex", "start", "end"], ["read-held", "start", "end"], ["read-held-ranges", "maxBytes"], ["fragment", "pieceIndex", "offset", "length"]]) {
    const event = threadSample(kind);
    for (const field of fields) for (const value of [-1, 0.5, 2 ** 53]) {
      assert.equal(readObject({ ...event, data: { ...event.data, [field]: value } }, sideOf(kind)).path, `/data/${field}`, `${kind}: ${field} ${value}`);
    }
    for (const field of fields) assert.ok(readObject({ ...event, data: { ...event.data, [field]: 2 ** 53 - 1 } }, sideOf(kind)).event, `${kind}: the largest ${field}`);
  }
  const { data: figures } = ANSWERS["file-stats"];
  for (const field of ["fileDownloaded", "fileLength", "fileOffset", "resumeNeededBytes", "resumeDownloadedBytes", "resumeAnchorByteStart", "headerBytes", "headerDownloadedBytes"]) {
    for (const value of [-1, 0.5, 2 ** 53]) assert.equal(validateAnswer("file-stats", { ...figures, [field]: value })?.path, `/${field}`, `${field} ${value}`);
  }
});

test("a trace record of the torrent thread crosses whole, and is not mixed with a process of the older trace", async () => {
  const { readObject } = await inside();
  const read = (data) => readObject({ ...threadSample("wait-trace"), data }, sideOf("wait-trace"));
  const { data } = FROM_TORRENT["wait-trace"];
  assert.ok(read({ record: { event: "stream", phase: "begin" } }).event);
  assert.ok(read({ ...data, startedAt: 1.5, outcome: "ready", fileIndex: 2 }).event, "with the fields of that process");
  assert.equal(read({ ...data, record: {} }).reason, "schema");
  assert.equal(read({ record: 7 }).path, "/data/record");
});

/** What a side of the cache's port gives for a message that the other one sent. */
const cacheSideOf = (type) => ({ source: CACHE[type].answers ? CACHE_THREAD : MAIN_THREAD, types: [type] });

test("the channel of the server's cache worker has its three requests and their answer, in the one envelope of the document", () => {
  const { channels, components } = document();
  assert.deepEqual(Object.keys(channels.cacheWorker.messages).sort(), Object.keys(CACHE).sort());
  assert.deepEqual(Object.keys(components.schemas).filter((name) => components.schemas[name].properties?.specversion), ["envelope"]);
  const kinds = [components, ...Object.values(channels)].flatMap(({ messages }) => Object.keys(messages));
  assert.deepEqual(kinds.filter((key) => key.startsWith("slot.")), [], "the handover between two versions of the server keeps its own form");
});

test("a message of the cache worker is read, and one with a wrong field, attribute or sender is refused at that place", async () => {
  const { readObject, writeObject } = await inside();
  const wrong = [];
  for (const [type, sample] of Object.entries(CACHE)) {
    const event = cacheSample(type);
    const { source, data, causationid } = event;
    const side = cacheSideOf(type);
    for (const valid of [event, writeObject(type, source, data, { causationid })]) {
      const read = readObject(valid, side);
      if (read.event?.type !== type) wrong.push(`${type}: ${JSON.stringify(read)}`);
    }
    const spoiled = [...spoiledData(sample).map((bad) => ({ ...bad, event: { ...event, data: bad.data } })), ...spoiledEnvelopes(type, () => cacheSample(type))];
    for (const { what, path, event: bad } of spoiled) {
      const refusal = readObject(bad, side);
      if (refusal.reason !== "schema" || refusal.path !== path || refusal.type !== type) wrong.push(`${type}: ${what}: ${JSON.stringify(refusal)}`);
    }
    for (const sender of [MAIN_THREAD, CACHE_THREAD, TORRENT_THREAD].filter((name) => name !== source)) {
      const refusal = readObject({ ...event, source: sender }, side);
      if (refusal.reason !== "source" || refusal.path !== "/source") wrong.push(`${type} from ${sender}: ${JSON.stringify(refusal)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("the cache keeps any JSON value, for a time that is a number, and answers with a result or an error", async () => {
  const { readObject } = await inside();
  const pathOf = (type, data) => {
    const { event, path } = readObject({ ...cacheSample(type), data }, cacheSideOf(type));
    return event ? null : path;
  };
  const { data: set } = CACHE["cache.set"];
  const { data: get } = CACHE["cache.get"];
  for (const value of [null, false, 0, "", "text", [], {}]) {
    assert.equal(pathOf("cache.set", { ...set, value }), null, `kept: ${JSON.stringify(value)}`);
    assert.equal(pathOf("cache.result", { result: value }), null, `given back: ${JSON.stringify(value)}`);
  }
  for (const ttlMs of [0, -1, 0.5]) assert.equal(pathOf("cache.set", { ...set, ttlMs }), null, `for ${ttlMs} ms`);
  for (const none of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(pathOf("cache.set", { ...set, ttlMs: none }), "/data/ttlMs", String(none));
    assert.equal(pathOf("cache.set", { ...set, now: none }), "/data/now", String(none));
    assert.equal(pathOf("cache.get", { ...get, now: none }), "/data/now", String(none));
  }
  assert.equal(pathOf("cache.get", { ...get, key: "" }), "/data/key");
  assert.equal(pathOf("cache.set", { ...set, key: "" }), "/data/key");
  assert.equal(pathOf("cache.result", {}), null, "nothing is held");
  for (const error of ["SQLITE_FULL", "e".repeat(256)]) assert.equal(pathOf("cache.result", { error }), null, error);
  for (const error of [7, null, "", "e".repeat(257)]) assert.equal(pathOf("cache.result", { error }), "/data/error", String(error));
  assert.equal(pathOf("cache.result", { result: true, error: "SQLITE_FULL" }), "/data", "never both");
});

test("the channel of the page has each event of the page's registry under its own name", () => {
  const { channels, components } = document();
  assert.equal(Object.keys(PAGE).length, 50);
  assert.deepEqual(Object.keys(channels.page.messages).sort(), Object.keys(PAGE).map(pageKeyOf).sort());
  for (const name of Object.keys(PAGE)) assert.equal(components.messages[pageKeyOf(name)].name, name);
});

test("a page event is read as its name and its detail, and one with a wrong field is refused at that field", async () => {
  const { validateEvent } = await validators();
  const wrong = [];
  for (const [name, sample] of Object.entries(PAGE)) {
    const error = validateEvent(pageKeyOf(name), { type: name, data: structuredClone(sample.data) });
    if (error) wrong.push(`${name}: ${JSON.stringify(error)}`);
    for (const { what, path, data } of spoiledData(sample)) {
      const refusal = validateEvent(pageKeyOf(name), { type: name, data });
      if (refusal?.path !== path) wrong.push(`${name}: ${what}: ${JSON.stringify(refusal)}`);
    }
    if (validateEvent(pageKeyOf(name), { type: `${name}S`, data: sample.data })?.path !== "/type") wrong.push(`${name}: another name`);
  }
  assert.deepEqual(wrong, []);
});

test("a page event without a value has the form the page gives it", async () => {
  const { validateEvent } = await validators();
  const { data: opened } = PAGE["LOADING:PROCESS_MAGNET"];
  const nothing = {
    "APP:SIGNAL": { ask: "APP:PLAY_AWAITS_FORECAST", answer: false },
    "LOADING:PROCESS_MAGNET": { ...opened, currentTime: null, fileIndex: null },
    "MEDIA_INFO:CHAPTERS": null,
    "MEDIA_INFO:SELECTED": { selection: 1, names: [], category: null },
    "PLAYER:BUFFER": { bufferedAhead: 0, fillSpanMs: 0, remainingSeconds: null, fillRate: null },
    "PLAYER:FRAME_SAMPLE": { ...PAGE["PLAYER:FRAME_SAMPLE"].data, audioDecodedBytes: null },
    "PLAYER:PLAY_PERMISSION": { ...PAGE["PLAYER:PLAY_PERMISSION"].data, reason: null },
    "PLAYER:POSITION_CHANGED": { currentTime: 0, duration: Number.NaN },
    "PLAYER:SET_PANEL": { panel: null },
    "PROXY:MEASURED": { downloadStats: null, transcodeProgress: null, playbackReadiness: null }
  };
  for (const [name, data] of Object.entries(nothing)) assert.equal(validateEvent(pageKeyOf(name), { type: name, data }), null, name);
  assert.equal(validateEvent(pageKeyOf("PLAYER:SET_PANEL"), { type: "PLAYER:SET_PANEL", data: { panel: "queue" } }).path, "/data/panel");
  const asked = (data) => validateEvent(pageKeyOf("APP:SIGNAL"), { type: "APP:SIGNAL", data })?.path;
  assert.equal(asked({ ask: "PLAYER:READY", answer: false }), "/data/ask", "the only question there is");
  assert.equal(asked({ ask: "APP:PLAY_AWAITS_FORECAST" }), "/data/answer");
});

test("the checks of the messages inside the programs are a file of their own, which the page does not load", async () => {
  const { validateEvent } = await import("../../contract/validators.js");
  const own = await validators();
  for (const key of ["thread.read-held", "cache.get", pageKeyOf("PLAYER:READY")]) {
    assert.deepEqual(validateEvent(key, {}), { path: "/type", keyword: "enum" }, `${key} is not in validators.js`);
    assert.notDeepEqual(own.validateEvent(key, {}), { path: "/type", keyword: "enum" }, `${key} is in validators-inside.js`);
  }
  assert.deepEqual(own.validateEvent("link.ping", {}), { path: "/type", keyword: "enum" });
  const imports = /(?:from|import)\s*\(?\s*["']\.\/(?:validators-)?inside\.js["']/;
  for (const file of ["envelope.js", "replica.js", "bounds.js", "problem.js"]) assert.doesNotMatch(sourceOf(`contract/${file}`), imports, file);
});

test("a message inside the programs is written as an event and not as text", async () => {
  const { readObject, writeObject } = await inside();
  const data = { bytes: new Uint8Array(4) };
  const event = writeObject("thread.result", TORRENT_THREAD, { result: data }, { causationid: "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6" });
  const { id, ...rest } = event;
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(rest, { specversion: "1.0", source: TORRENT_THREAD, type: `${PREFIX}thread.result`, causationid: "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6", data: { result: data } });
  assert.equal(event.data.result, data, "the data itself, not a copy");
  const read = readObject(event, sideOf("result"));
  assert.equal(read.event.data.result.bytes, data.bytes);
  assert.deepEqual({ ...read.event }, { ...event, type: "thread.result" });
  assert.deepEqual(Object.keys(writeObject("thread.held-torrents", MAIN_THREAD, {})).sort(), ["data", "id", "source", "specversion", "type"]);
  assert.notEqual(writeObject("thread.held-torrents", MAIN_THREAD, {}).id, writeObject("thread.held-torrents", MAIN_THREAD, {}).id);
});

test("a message of an unknown type, of a foreign sender or of no form is refused with its reason", async () => {
  const { readObject } = await inside();
  const side = { source: MAIN_THREAD, types: ["thread.read-held"] };
  const event = threadSample("read-held");
  for (const [message, refusal] of [
    [undefined, { reason: "json", type: "", path: "" }],
    [null, { reason: "json", type: "", path: "" }],
    ["thread.read-held", { reason: "json", type: "", path: "" }],
    [[event], { reason: "json", type: "", path: "" }],
    [{ command: "read-held", id: 7, params: event.data }, { reason: "type", type: "", path: "/type" }],
    [{ ...event, type: "thread.read-held" }, { reason: "type", type: "thread.read-held", path: "/type" }],
    [{ ...event, type: "another.webauth.thread.read-held" }, { reason: "type", type: "another.webauth.thread.read-held", path: "/type" }],
    [{ ...event, type: `${PREFIX}thread.list-files` }, { reason: "type", type: `${PREFIX}thread.list-files`, path: "/type" }],
    [threadSample("held-ranges"), { reason: "type", type: `${PREFIX}thread.held-ranges`, path: "/type" }],
    [{ ...event, source: TORRENT_THREAD }, { reason: "source", type: "thread.read-held", path: "/source" }],
    [{ ...event, source: undefined }, { reason: "source", type: "thread.read-held", path: "/source" }]
  ]) assert.deepEqual(readObject(message, side), refusal, JSON.stringify(message));
});

test("contract/replica.js gives TinyBase's plain store as it is, without merging", async () => {
  const { createStore } = await import("../../contract/replica.js");
  const store = createStore();
  assert.equal(store.isMergeable(), false);
  const seen = [];
  store.addValueListener("state", (_store, name, value) => { seen.push([name, value]); });
  store.setValue("state", "PLAYING").setValue("state", "PLAYING").setValue("state", "PAUSED");
  store.setRow("files", "2", { name: "film.mkv" });
  assert.deepEqual(seen, [["state", "PLAYING"], ["state", "PAUSED"]]);
  assert.deepEqual(JSON.parse(store.getJson()), [{ files: { 2: { name: "film.mkv" } } }, { state: "PAUSED" }]);
  assert.notEqual(createStore(), store);
});
