/**
 * @file A shared store with one writer: what its reader takes, what ends the
 * replica, and what the writer leaves out (torrent-tv/meta#574, AC 2.3, OpenSpec
 * change `message-contract`, spec `message-contract`).
 *
 * `contract/replica.js` at both ends, or the library itself as a hostile peer
 * at one, over a line in memory (`helpers/contract-stores.js`). Contents are
 * compared on `getMergeableContent()`. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { BAD_FACTS, BAD_SECTIONS, BAD_STATES, BAD_TRACKS, GOOD } from "./helpers/contract-bad-facts.js";
import { inLine } from "./helpers/contract-events.js";
import { contractReplica, DAY_MS, link, quiet, rawReader, rawWriter } from "./helpers/contract-stores.js";
import { fullReport, LARGEST_REPORT_BYTES, reportOf, reportOfBytes } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
const SOURCE = "/viewers/7d1c1f0e-0f3b-4f5e-9a53-0a4c2f4be001";
const RESERVED_BYTES = 4_096;

const contentOf = (store) => structuredClone(store.getMergeableContent());
const cueOf = (text = "line") => ({ start: 1, end: 2.5, text });

/** What a check leaves open is ended in the reverse order, so that a reader is closed after its connections. */
const endings = new WeakMap();
function atEnd(t, end) {
  if (!endings.has(t)) {
    const stack = [];
    endings.set(t, stack);
    t.after(() => { while (stack.length > 0) stack.pop()(); });
  }
  endings.get(t).push(end);
}

/** A writer with the lines it logged. */
async function writerOf(type, options = {}) {
  const { createWriter } = await contractReplica();
  const lines = [];
  const writer = createWriter({ type, log: (line) => { lines.push(line); }, ...options });
  const methods = ["set", "setRecord", "together", "attach", "receive", "detach"].map((name) => [name, (...args) => writer[name](...args)]);
  return { type, lines, id: writer.id, store: writer.store, ...Object.fromEntries(methods) };
}

/** A reader with everything it reported; `t` closes it. */
async function readerOf(t, type, options = {}) {
  const { createReader } = await contractReplica();
  const seen = { lines: [], changes: [], refused: [], replaced: [], synchronized: [] };
  const reader = createReader({
    type,
    log: (line) => { seen.lines.push(line); },
    onChange: (names) => { seen.changes.push([...names].sort()); },
    onRefused: (refusal) => { seen.refused.push(refusal); },
    onReplaced: (subject) => { seen.replaced.push(subject); },
    onSynchronized: (connection) => { seen.synchronized.push(connection); },
    ...options
  });
  atEnd(t, () => reader.close());
  return { reader, ...seen };
}

/** A line that ends with the check, so that no question of the library is left waiting. */
function linked(t, ...args) {
  const line = link(...args);
  atEnd(t, line.end);
  return line;
}

/** The row that `setRecord` takes: its one cell. */
const record = (cue) => ({ cue });

const linesWith = (lines, start) => lines.filter((line) => line.startsWith(start));

// The writer and its reader.

test("a reader gets the facts written before and after it came, in values and in tables (AC 4.1)", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("material.sync");
  let line;
  const arrived = [];
  const { reader, changes, synchronized, lines, refused } = await readerOf(t, "material.sync", {
    subject: writer.id,
    onSynchronized: (connection) => { synchronized.push(connection); arrived.push(...line.toReader); }
  });
  assert.equal(writer.set("track", { clusters: 1, cut: false }), true);
  assert.equal(writer.setRecord("cues", 1, record(cueOf("one"))), true);
  line = linked(t, writer, reader, { source: SOURCE });
  await quiet(line);
  assert.equal(reader.synchronized, true);
  assert.equal(reader.subject, writer.id);
  assert.deepEqual(synchronized, [line.readerEnd]);
  assert.deepEqual(changes, [["cues/1", "track"]]);

  writer.setRecord("cues", 2, record(cueOf("two")));
  writer.setRecord("cues", 1, record({ withdrawn: true }));
  await quiet(line);

  assert.deepEqual(changes.slice(1), [["cues/2"], ["cues/1"]]);
  assert.deepEqual(reader.replica.getCell("cues", "2", "cue"), cueOf("two"));
  assert.deepEqual(reader.replica.getCell("cues", "1", "cue"), { withdrawn: true });
  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
  assert.deepEqual(refused, []);
  assert.equal(linesWith(lines, "[sync] first").length, 1);
  assert.ok(arrived.length > 1, "the first synchronization took several messages");
  const bytes = arrived.reduce((sum, message) => sum + message.bytes, 0);
  assert.match(linesWith(lines, "[sync] first")[0], new RegExp(`^\\[sync\\] first store=${writer.id} type=material\\.sync ms=[\\d.]+ messages=${arrived.length} bytes=${bytes} rows=1$`));
});

test("a store without a fact is synchronized too, and every message of both sides names the store", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  const { reader, synchronized } = await readerOf(t, "viewer.sync");
  const subjects = new Set();
  const note = (take) => (end, event) => { subjects.add(event.subject); take(end, event); };
  const line = linked(t, { ...writer, receive: note(writer.receive) }, {
    connected: (end) => reader.connected(end),
    receive: note((end, event) => reader.receive(end, event)),
    disconnected: (end) => reader.disconnected(end)
  });
  await quiet(line);
  assert.deepEqual(synchronized, [line.readerEnd]);
  assert.deepEqual([...subjects], [writer.id]);
  assert.ok(line.toWriter.length > 0);
});

test("neither the writer's store nor the replica has a method that writes", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  const { reader } = await readerOf(t, "viewer.sync");
  await quiet(linked(t, writer, reader));
  const WRITES = /^(set|del|apply|merge|transaction|startTransaction|finishTransaction|doRollback|addRow|use|callListener|createStore)/;
  for (const store of [writer.store, reader.replica]) {
    assert.equal(typeof store.getMergeableContent, "function");
    const names = new Set();
    for (let at = store; at && at !== Object.prototype; at = Object.getPrototypeOf(at)) {
      for (const name of Reflect.ownKeys(at)) names.add(String(name));
    }
    assert.deepEqual([...names].filter((name) => WRITES.test(name)), []);
    assert.equal(store.__, undefined, "the library's own door to the encoded content");
  }
});

test("a reader that missed changes ends equal to the writer (AC 4.1)", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("material.sync");
  const { reader, changes, synchronized, lines } = await readerOf(t, "material.sync", { subject: writer.id });
  writer.set("track", { clusters: 1, cut: false });
  for (let key = 1; key <= 50; key += 1) writer.setRecord("cues", key, record(cueOf(`cue ${key}`)));
  const first = linked(t, writer, reader);
  await quiet(first);
  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
  first.end();
  const before = changes.length;

  writer.set("track", { clusters: 2, cut: true });
  writer.setRecord("cues", 7, record({ withdrawn: true }));
  writer.setRecord("cues", 51, record(cueOf("new")));
  assert.notDeepEqual(contentOf(reader.replica), contentOf(writer.store));
  const second = linked(t, writer, reader);
  await quiet(second);

  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
  assert.deepEqual(changes.slice(before).flat().sort(), ["cues/51", "cues/7", "track"], "only what was missed is a change");
  assert.deepEqual(synchronized, [first.readerEnd, second.readerEnd]);
  assert.equal(linesWith(lines, "[sync] first").length, 1, "the second is not a first synchronization");
});

test("a reader that missed nothing is synchronized again without a change", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  writer.set("paused", true);
  const { reader, changes, synchronized } = await readerOf(t, "viewer.sync");
  const first = linked(t, writer, reader);
  await quiet(first);
  first.end();
  const second = linked(t, writer, reader);
  await quiet(second);
  assert.deepEqual(changes, [["paused"]]);
  assert.deepEqual(synchronized, [first.readerEnd, second.readerEnd]);
});

test("a connection that was detached is sent nothing more", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  const { reader } = await readerOf(t, "viewer.sync");
  const [gone, open] = [linked(t, writer, reader), linked(t, writer, reader)];
  await quiet(gone, open);
  let sent = 0;
  gone.writerEnd.send = () => { sent += 1; };
  gone.end();
  writer.set("paused", true);
  await quiet(gone, open);
  assert.equal(sent, 0);
  assert.equal(reader.replica.getValue("paused"), true, "the open one got the change");
});

test("a message that comes from a connection after its end is not read", { timeout: BOUND }, async (t) => {
  const { reader, replaced } = await readerOf(t, "viewer.sync");
  const [writer, late] = [await writerOf("viewer.sync"), await writerOf("viewer.sync")];
  writer.set("paused", true);
  const line = linked(t, writer, reader);
  await quiet(line);
  line.end();
  const event = { specversion: "1.0", id: randomUUID(), source: SOURCE, type: "viewer.sync" };
  reader.receive(line.readerEnd, { ...event, subject: writer.id, data: line.toReader.at(-1).data });
  reader.receive(line.readerEnd, { ...event, subject: late.id, data: [null, 1, ""] });
  assert.equal(reader.synchronized, false);
  assert.equal(reader.subject, writer.id);
  assert.equal(reader.replica.getValue("paused"), true);
  assert.deepEqual(replaced, []);
});

test("a reader made for one store asks for it although the writer has attached before, and reads no other on the same connection", { timeout: BOUND }, async (t) => {
  const [writer, other] = [await writerOf("material.sync"), await writerOf("material.sync")];
  writer.setRecord("cues", 1, record(cueOf("its own")));
  other.setRecord("cues", 1, record(cueOf("another track")));
  const { reader, replaced, synchronized } = await readerOf(t, "material.sync", { subject: writer.id });
  let isListening = false;
  const line = linked(t, writer, {
    connected() {},
    receive: (end, event) => { if (isListening) reader.receive(end, event); },
    disconnected: (end) => reader.disconnected(end)
  });
  await quiet(line);
  isListening = true;
  reader.connected(line.readerEnd);
  await quiet(line);
  assert.deepEqual(synchronized, [line.readerEnd]);

  reader.receive(line.readerEnd, { specversion: "1.0", id: randomUUID(), source: SOURCE, type: "material.sync", subject: other.id, data: [null, 1, ""] });
  await quiet(line);
  assert.equal(reader.subject, writer.id);
  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
  assert.deepEqual(replaced, []);
});

// Only the writer changes its store.

/**
 * Every message type of the library and two it does not have, each with every
 * body that crosses between a writer a day ahead and its reader, in values and
 * in tables, and with some that never do.
 */
async function hostileMessages(type) {
  const donor = await rawWriter({ type, now: () => Date.now() + DAY_MS });
  const write = (paused, text) => donor.store
    .setValue("paused", paused).setValue("foreign", text).setCell("cues", "1", "cue", cueOf(text)).setCell("extras", "1", "x", text);
  write(true, "first");
  const reader = await rawReader({ type });
  const line = link(donor, reader);
  await quiet(line);
  write(false, "hostile");
  await quiet(line);
  line.end();
  const again = link(donor, reader);
  await quiet(again);
  again.end();
  const crossed = [line, again].flatMap(({ toReader, toWriter }) => [...toReader, ...toWriter]).map(({ data }) => data[2]);
  const rowHashes = donor.store.getMergeableRowHashes({ cues: 0, extras: 0 });
  const cellHashes = donor.store.getMergeableCellHashes({ cues: { 1: 0 }, extras: { 1: 0 } });
  const bodies = [...crossed, rowHashes, cellHashes, null, {}, [], [{}, {}], [[{}], [{}], 1], "x", 7];
  return [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((message) => bodies.flatMap((body) => [[null, message, body], ["q", message, body]]));
}

test("no message of a reader, of any type the library has, changes the writer's store", { timeout: BOUND }, async (t) => {
  for (const type of ["viewer.sync", "material.sync"]) {
    const writer = await writerOf(type);
    if (type === "viewer.sync") writer.set("paused", true);
    else writer.setRecord("cues", 1, record(cueOf("the writer's")));
    const reader = await rawReader({ type });
    const line = linked(t, writer, reader);
    await quiet(line);
    const before = contentOf(writer.store);
    const answered = line.toReader.length;

    for (const data of await hostileMessages(type)) line.inject(data);
    await quiet(line);

    assert.deepEqual(contentOf(writer.store), before);
    assert.ok(line.toReader.length > answered, "the writer did take the questions among them");
    const later = await rawReader({ type });
    const other = linked(t, writer, later);
    await quiet(other);
    assert.deepEqual(contentOf(later.replica), before, "a reader that comes later sees nothing of them");
  }
});

test("the same messages do change a store that loads what it is sent", { timeout: BOUND }, async (t) => {
  const writer = await rawWriter({ type: "viewer.sync", sync: true });
  writer.store.setValue("paused", true);
  const line = linked(t, writer, await rawReader({ type: "viewer.sync", offers: true }));
  await quiet(line);
  for (const data of await hostileMessages("viewer.sync")) line.inject(data);
  await quiet(line);
  assert.equal(writer.store.getValue("paused"), false);
  assert.equal(writer.store.getCell("extras", "1", "x"), "hostile");
});

test("a reader that offers a newer content of its own does not change the writer's store", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  writer.set("paused", true);
  const before = contentOf(writer.store);
  const reader = await rawReader({ type: "viewer.sync", offers: true });
  reader.replica.setValue("foreign", 1).setCell("extras", "1", "x", 1);
  const line = linked(t, writer, reader);
  await quiet(line);
  reader.replica.setValue("paused", false);
  await quiet(line);
  assert.ok(line.toWriter.some(({ data }) => data[1] === 3), "the reader did send its change");
  assert.deepEqual(contentOf(writer.store), before);
});

// The writer leaves out what a reader would refuse.

test("a cue of 8193 bytes is left out and logged, one of 8192 is written, and later ones reach the reader", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("material.sync");
  const { reader, refused } = await readerOf(t, "material.sync", { subject: writer.id });
  const line = linked(t, writer, reader);
  await quiet(line);
  assert.equal(writer.setRecord("cues", 1, record(cueOf("a".repeat(8_193)))), false);
  assert.equal(writer.setRecord("cues", 2, record(cueOf(`${"é".repeat(4_096)}a`))), false, "8193 bytes in 4097 characters");
  assert.deepEqual(writer.lines, [
    "[sync] left out type=material.sync fact=cues/1 reason=size",
    "[sync] left out type=material.sync fact=cues/2 reason=size"
  ]);
  assert.equal(writer.setRecord("cues", 3, record(cueOf("é".repeat(4_096)))), true);
  assert.equal(writer.setRecord("cues", 4, record(cueOf("later"))), true);
  await quiet(line);
  assert.deepEqual(reader.replica.getRowIds("cues").sort(), ["3", "4"]);
  assert.deepEqual(refused, []);
  assert.equal(writer.lines.length, 2);
});

/** Each good value of a fact is written; each bad one is left out with its reason, and the store is as it was. */
async function assertBounds(cases) {
  for (const [type, fact, good, bad] of cases) {
    const writer = await writerOf(type);
    for (const value of good) {
      assert.equal(writer.set(fact, value), true, `${fact} ${JSON.stringify(value)}`);
      assert.deepEqual(writer.store.getValue(fact), value);
    }
    const before = contentOf(writer.store);
    for (const [reason, values] of Object.entries(bad)) {
      for (const value of values) {
        writer.lines.length = 0;
        assert.equal(writer.set(fact, value), false, `${fact} ${JSON.stringify(value)}`);
        assert.deepEqual(writer.lines, [`[sync] left out type=${type} fact=${fact} reason=${reason}`], JSON.stringify(value));
      }
    }
    assert.deepEqual(contentOf(writer.store), before);
  }
}

test("each fact is written within its bounds and left out beyond them, with the reason", { timeout: BOUND }, async () => {
  const id = randomUUID();
  const long = "k".repeat(256);
  const cases = [
    ["viewer.sync", "file", [{ sourceKey: long, fileIndex: 0 }], { size: [{ sourceKey: `${long}k`, fileIndex: 0 }], schema: [{ sourceKey: "", fileIndex: 0 }, { sourceKey: "k", fileIndex: -1 }, { sourceKey: "k", fileIndex: 0.5 }, { sourceKey: "k" }, { fileIndex: 0 }] }],
    ["viewer.sync", "seek", [{ id, positionSeconds: 0 }, { id, positionSeconds: 0.5 }], { schema: [{ id, positionSeconds: -1 }, { id, positionSeconds: Number.NaN }, { id, positionSeconds: Number.POSITIVE_INFINITY }, { id: "1", positionSeconds: 0 }, { id, positionSeconds: 0, by: 1 }, { id }, { positionSeconds: 0 }, {}, 7] }],
    ["viewer.sync", "paused", [true, false], { schema: ["true", 1, {}] }],
    ["viewing.sync", "viewing", [id], { schema: ["x", id.toUpperCase().replace(/^./, "A"), 1] }],
    ["viewing.sync", "seekAnswer", [{ id, adopted: true }, { id, adopted: false, reason: "failed" }], { schema: [{ id, adopted: false, reason: "superseded" }, { id, adopted: false, reason: "Failed" }, { id }, { adopted: true }, { id, adopted: 1 }, { id, adopted: false, reason: "" }] }],
    ["viewing.sync", "material", [{ tracks: {} }, { chapters: id, tracks: { 0: id, 12: id } }], { schema: [{ chapters: id }, { tracks: { 0: "x" } }, { tracks: { x: id } }, { chapters: 1, tracks: {} }] }]
  ];
  await assertBounds(cases);
});

test("what is known of a track is written as it is described, and left out in any other form (AC 4.1)", { timeout: BOUND }, async () => {
  const long = "k".repeat(256);
  await assertBounds([["material.sync", "track", [
    { clusters: 0, cut: true }, { clusters: 7, cut: false, detectedLanguage: { code: "fr", name: "French" } },
    { clusters: 7, cut: false, detectedLanguage: { code: long, name: long } }
  ], {
    schema: BAD_TRACKS.filter(({ reason }) => reason === "schema").map(({ track }) => track),
    size: BAD_TRACKS.filter(({ reason }) => reason === "size").map(({ track }) => track)
  }]]);
});

test("a file's state and chapters are written as they are described, and left out in any other form (AC 4.1)", { timeout: BOUND }, async () => {
  await assertBounds([["material.sync", "state", [
    ...["pending", "available", "absent", "unsupported", "error"].map((state) => ({ state, complete: state !== "pending" })),
    { state: "error", complete: true, reason: "k".repeat(256) }
  ], {
    schema: BAD_STATES.filter(({ reason }) => reason === "schema").map(({ state }) => state),
    size: BAD_STATES.filter(({ reason }) => reason === "size").map(({ state }) => state)
  }]]);
  const writer = await writerOf("material.sync");
  const least = { id: "1", order: 0, startSeconds: 0, type: "chapter", title: "" };
  const good = [least, { ...least, id: "2", parentId: "1", order: 1, startSeconds: 1.5, endSeconds: 2, displayEndSeconds: 3, title: "é".repeat(4096) },
    ...["opening", "ending", "credits", "post-credits"].map((type) => ({ ...least, type })), { withdrawn: true }];
  good.forEach((chapter, key) => {
    assert.equal(writer.setRecord("chapters", key, { chapter }), true, writer.lines.at(-1));
    assert.deepEqual(writer.store.getCell("chapters", String(key), "chapter"), chapter);
  });
  const before = contentOf(writer.store);
  for (const { what, section, reason } of BAD_SECTIONS) {
    writer.lines.length = 0;
    assert.equal(writer.setRecord("chapters", 0, { chapter: section }), false, what);
    assert.deepEqual(writer.lines, [`[sync] left out type=material.sync fact=chapters/0 reason=${reason}`], what);
  }
  assert.deepEqual(contentOf(writer.store), before);
});

test("what a page says of itself is written within its bounds and left out beyond them, with the reason (AC 3.2)", { timeout: BOUND }, async () => {
  const id = randomUUID();
  const report = (over = {}) => reportOf(id, 3, over);
  const without = (field) => { const { [field]: _left, ...rest } = report(); return rest; };
  const long = "k".repeat(256);
  await assertBounds([
    ["viewer.sync", "picture", [{ mode: "auto" }, { mode: "manual", height: 1 }, { mode: "manual", height: 1080, visible: { width: 1, height: 1 } }], {
      schema: [{}, { mode: "max" }, { mode: "auto", height: 0 }, { mode: "auto", height: 720.5 }, { mode: "auto", height: null },
        { mode: "auto", visible: { width: 0, height: 1 } }, { mode: "auto", visible: { width: 1 } }, { mode: "auto", visible: { width: 1, height: 1.5 } },
        { mode: "auto", visible: { width: 1, height: 1, by: 1 } }, { mode: "auto", by: 1 }]
    }],
    ["viewer.sync", "subtitles", [{ off: true }, { fileIndex: 0, trackIndex: 0 }, { fileIndex: 3, trackIndex: null }], {
      schema: [{}, { off: false }, { off: true, fileIndex: 0, trackIndex: 0 }, { fileIndex: 0 }, { trackIndex: 0 }, { fileIndex: -1, trackIndex: 0 },
        { fileIndex: 0, trackIndex: 0.5 }, { fileIndex: 0, trackIndex: -1 }, { fileIndex: 0, trackIndex: 0, language: "en" }]
    }],
    ["viewer.sync", "report", [report(), report({ playing: true, waiting: false, positionSeconds: 0 }), report({ sessionId: long }), fullReport(id),
      report({ requestDemand: { available: false, reason: "no-player" } }), report({ requestDemand: { available: false, reason: "http-transport" } })], {
      size: [report({ sessionId: `${long}k` })],
      schema: [...["seekId", "positionSeconds", "playing", "waiting"].map(without), report({ seekId: "1" }), report({ positionSeconds: -1 }),
        report({ positionSeconds: Number.NaN }), report({ playing: 1 }), report({ sessionId: "" }), report({ onScreen: "yes" }), report({ bufferedAheadSec: "12" }),
        report({ bufferedRanges: { video: [{ start: 0 }] } }), report({ bufferedRanges: { subtitle: [] } }), report({ captureClockEpoch: null }),
        report({ requestDemand: { available: false, reason: "made-up" } }), report({ requestDemand: { ...fullReport(id).requestDemand, epoch: "page" } })]
    }]
  ]);
});

test("the soundtrack is written for a track from 0 with either answer, and left out in any other form (AC 3.6)", { timeout: BOUND }, async () => {
  const soundtrack = (over = {}) => ({ trackIndex: 1, browserPlays: true, ...over });
  await assertBounds([
    ["viewer.sync", "soundtrack", [soundtrack({ trackIndex: 0 }), soundtrack({ trackIndex: 7, browserPlays: false })], {
      schema: [{}, { trackIndex: 1 }, { browserPlays: true }, soundtrack({ trackIndex: -1 }), soundtrack({ trackIndex: 0.5 }), soundtrack({ trackIndex: "1" }),
        soundtrack({ trackIndex: null }), soundtrack({ browserPlays: "yes" }), soundtrack({ browserPlays: null }), soundtrack({ language: "eng" }), 1]
    }]
  ]);
});

test("the advice and the sessions are written within their bounds and left out beyond them, with the reason (AC 4.1)", { timeout: BOUND }, async () => {
  const long = "k".repeat(256);
  const advice = (over = {}) => ({ sessionId: "s", requestedHeight: 720, requestedUrgent: true, ...over });
  const without = (field) => { const { [field]: _left, ...rest } = advice(); return rest; };
  const verdicts = ["fits", "estimated to fit", "does not fit", "no safe bound", "no measurement"];
  const ids = (count) => Array.from({ length: count }, (_, index) => `session-${index}`);
  await assertBounds([
    ["viewing.sync", "advice", [advice(), advice({ sessionId: long, requestedHeight: 0, requestedUrgent: false }), advice({ minimumBufferSeconds: 0 }),
      advice({ minimumBufferSeconds: 4.5 }), ...verdicts.map((verdict) => advice({ servingVerdict: { verdict } }))], {
      size: [advice({ sessionId: `${long}k` })],
      schema: [...["sessionId", "requestedHeight", "requestedUrgent"].map(without), advice({ sessionId: "" }), advice({ sessionId: 7 }),
        advice({ requestedHeight: -1 }), advice({ requestedHeight: 720.5 }), advice({ requestedHeight: null }), advice({ requestedUrgent: 1 }),
        advice({ minimumBufferSeconds: null }), advice({ minimumBufferSeconds: -1 }), advice({ servingVerdict: null }), advice({ servingVerdict: "fits" }),
        advice({ servingVerdict: {} }), advice({ servingVerdict: { verdict: "FITS" } }), advice({ servingVerdict: { verdict: "fits", linkMbps: 8 } }), advice({ by: 1 }), {}]
    }],
    ["viewing.sync", "sessions", [[], ["s"], [long], ids(64)], {
      size: [ids(65), [`${long}k`]],
      schema: [[""], ["s", 7], [null], "s", {}]
    }]
  ]);
});

test("the largest report we have seen fits beside every other fact, and a reader gets it whole (AC 3.2)", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  const { reader, refused } = await readerOf(t, "viewer.sync");
  const line = linked(t, writer, reader);
  const id = randomUUID();
  const report = reportOfBytes(id, LARGEST_REPORT_BYTES);
  const facts = { file: { sourceKey: "k".repeat(256), fileIndex: 7 }, seek: { id, positionSeconds: 3.5 }, paused: false,
    picture: { mode: "manual", height: 1080, visible: { width: 3840, height: 2160 } }, subtitles: { fileIndex: 7, trackIndex: 3 }, report };
  for (const [fact, value] of Object.entries(facts)) assert.equal(writer.set(fact, value), true, `${fact}: ${writer.lines}`);
  await quiet(line);
  assert.deepEqual({ ...reader.replica.getValues() }, facts);
  // It is replaced on a connection that stays, as a page does each second.
  const later = { ...report, positionSeconds: 4.5 };
  assert.equal(writer.set("report", later), true);
  await quiet(line);
  assert.deepEqual(reader.replica.getValue("report"), later);
  assert.deepEqual([writer.lines, refused], [[], []]);
});

const SAMPLES = 128, RANGES = 256, REQUESTS = 64;
for (const [name, bound, listOf] of [
  ...["appendService", "fragmentService"].flatMap((service) => ["video", "audio"].flatMap((track) => ["init", "media"].map((kind) =>
    [`${service}.${track}.${kind}.samples`, SAMPLES, (report) => report[service][track][kind].samples]))),
  ...["video", "audio", "media"].map((track) => [`bufferedRanges.${track}`, RANGES, (report) => report.bufferedRanges[track]]),
  ...["open", "closed"].map((list) => [`requestDemand.${list}`, REQUESTS, (report) => report.requestDemand[list]])
]) {
  test(`a report with ${bound} entries in ${name} is written, one with ${bound + 1} is left out in one line, and the report before it stays (AC 3.2)`, { timeout: BOUND }, async (t) => {
    const writer = await writerOf("viewer.sync");
    const { reader, refused } = await readerOf(t, "viewer.sync");
    const line = linked(t, writer, reader);
    const withEntries = (count) => {
      const report = fullReport(SEEK_A);
      const list = listOf(report);
      while (list.length < count) list.push(structuredClone(list[0]));
      return report;
    };
    const most = withEntries(bound);
    assert.equal(writer.set("report", most), true, writer.lines.join());
    assert.equal(writer.set("report", withEntries(bound + 1)), false);
    assert.deepEqual(writer.lines, ["[sync] left out type=viewer.sync fact=report reason=size"]);
    await quiet(line);
    assert.deepEqual(reader.replica.getValue("report"), most);
    assert.deepEqual(refused, []);
  });
}

for (const field of ["generation", "captureRevision", "captureEpoch", "captureEpochStartedAtBrowser", "appendEpochStartedAt", "consumerId", "qualityMode",
  "playingHeight", "visiblePicture", "linkMbps", "linkSampleMbps", "linkSampleRevision"]) {
  test(`a report with ${field}, a field of the old form, is not written (AC 3.1)`, { timeout: BOUND }, async () => {
    const writer = await writerOf("viewer.sync");
    const report = fullReport(SEEK_A);
    assert.equal(writer.set("report", report), true, writer.lines.join());
    assert.equal(writer.set("report", { ...report, [field]: 1 }), false);
    assert.deepEqual(writer.lines, ["[sync] left out type=viewer.sync fact=report reason=schema"]);
    assert.deepEqual(writer.store.getValue("report"), report);
  });
}

test("a fact or a table that the store's type does not have is left out as foreign", { timeout: BOUND }, async () => {
  const cases = [
    ["viewer.sync", (writer) => writer.set("seekAnswer", { id: randomUUID(), adopted: true }), "seekAnswer"],
    ["viewer.sync", (writer) => writer.set("constructor", 1), "constructor"],
    ["viewer.sync", (writer) => writer.setRecord("cues", 1, record(cueOf())), "cues"],
    ["material.sync", (writer) => writer.set("cues", 1), "cues"],
    ["material.sync", (writer) => writer.set("cues/", record(cueOf())), "cues/"],
    ["material.sync", (writer) => writer.setRecord("track", 1, record(cueOf())), "track"]
  ];
  for (const [type, write, fact] of cases) {
    const writer = await writerOf(type);
    const before = contentOf(writer.store);
    assert.equal(write(writer), false, fact);
    assert.deepEqual(contentOf(writer.store), before);
    assert.deepEqual(writer.lines, [`[sync] left out type=${type} fact=${fact} reason=foreign`]);
  }
});

test("a record with a key that is no safe integer, or of a wrong shape, is left out as schema", { timeout: BOUND }, async () => {
  const writer = await writerOf("material.sync");
  const before = contentOf(writer.store);
  for (const key of [1.5, 2 ** 53, Number.NaN, "x"]) {
    assert.equal(writer.setRecord("cues", key, record(cueOf())), false, String(key));
  }
  for (const cue of [{ start: 1, end: 2 }, { start: -1, end: 2, text: "" }, { withdrawn: false }, { withdrawn: true, text: "" }]) {
    assert.equal(writer.setRecord("cues", 1, record(cue)), false, JSON.stringify(cue));
  }
  assert.deepEqual(contentOf(writer.store), before);
  assert.deepEqual(writer.lines, ["cues/1.5", "cues/9007199254740992", "cues/NaN", "cues/x", ...Array(4).fill("cues/1")]
    .map((fact) => `[sync] left out type=material.sync fact=${fact} reason=schema`));

  assert.equal(writer.setRecord("cues", 1, cueOf()), false, "a record is the row, not its cell");
  assert.deepEqual(contentOf(writer.store), before);
});

test("the name of a fact is escaped and cut to 64 characters in a line, and - when it is empty", { timeout: BOUND }, async (t) => {
  const name = `a\nb c${"x".repeat(100)}`;
  const written = `a\\u000ab\\u0020c${"x".repeat(59)}`;
  const writer = await writerOf("viewer.sync");
  assert.equal(writer.set(name, 1), false);
  assert.equal(writer.set("", 1), false);
  assert.deepEqual(writer.lines, [written, "-"].map((fact) => `[sync] left out type=viewer.sync fact=${fact} reason=foreign`));

  const hostile = await rawWriter({ type: "viewer.sync" });
  hostile.store.setValue(name, 1);
  const { reader, refused, lines } = await readerOf(t, "viewer.sync");
  await quiet(linked(t, hostile, reader, { source: SOURCE }));
  assert.deepEqual(refused.map(({ fact }) => fact), [name], "the callback gets the name as it is");
  assert.deepEqual(linesWith(lines, "[sync] refused"), [`[sync] refused type=viewer.sync source=${SOURCE} fact=${written} reason=foreign`]);
});

test("record 10001 is left out as size, a record already there is still written, and the reader takes all 10000", { timeout: BOUND }, async (t) => {
  const { MAX_RECORDS } = await contractReplica();
  assert.equal(MAX_RECORDS, 10_000);
  const writer = await writerOf("material.sync");
  for (let key = 1; key <= MAX_RECORDS; key += 1) assert.equal(writer.setRecord("cues", key, record(cueOf())), true);
  assert.equal(writer.setRecord("cues", MAX_RECORDS + 1, record(cueOf())), false);
  assert.deepEqual(writer.lines, [`[sync] left out type=material.sync fact=cues/${MAX_RECORDS + 1} reason=size`]);
  assert.equal(writer.setRecord("cues", 1, record({ withdrawn: true })), true);
  const { reader, refused } = await readerOf(t, "material.sync", { subject: writer.id });
  const line = linked(t, writer, reader);
  await quiet(line);
  assert.equal(reader.replica.getRowCount("cues"), MAX_RECORDS);
  writer.setRecord("cues", 2, record({ withdrawn: true }));
  await quiet(line);
  assert.deepEqual(refused, [], "a record already there is no record more");
  assert.deepEqual(reader.replica.getCell("cues", "2", "cue"), { withdrawn: true });
});

for (const { what, letter } of [{ what: "plain cues", letter: "a" }, { what: "cues of quotes, each four bytes once in the message", letter: '"' }]) {
  test(`the first answer of a store stays under the framed limit: ${what}`, { timeout: BOUND }, async (t) => {
    const { MAX_FRAMED_EVENT_BYTES } = await import("../../contract/envelope.js");
    const { MAX_RECORDS } = await contractReplica();
    const writer = await writerOf("material.sync");
    const cue = cueOf(letter.repeat(8_000));
    let written = 0;
    while (written < MAX_RECORDS && writer.setRecord("cues", written + 1, record(cue))) written += 1;
    assert.deepEqual(writer.lines, [`[sync] left out type=material.sync fact=cues/${written + 1} reason=size`]);
    const { reader, refused } = await readerOf(t, "material.sync", { subject: writer.id });
    const line = linked(t, writer, reader);
    await quiet(line);
    const answer = Math.max(...line.toReader.map(({ bytes }) => bytes));
    const oneRecord = answer / written;
    assert.ok(answer <= MAX_FRAMED_EVENT_BYTES, `${answer} bytes`);
    assert.ok(answer + oneRecord > MAX_FRAMED_EVENT_BYTES - RESERVED_BYTES, `${answer} bytes: a record that fitted was left out`);
    assert.equal(reader.replica.getRowCount("cues"), written);
    assert.deepEqual(refused, []);
    assert.equal(writer.setRecord("cues", 1, record(cue)), true, "the same record again takes no more room");
  });
}

test("a store filled to its last byte still has room for its values and the envelope in the first answer (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { MAX_FRAMED_EVENT_BYTES } = await import("../../contract/envelope.js");
  const writer = await writerOf("material.sync");
  assert.equal(writer.set("track", { clusters: Number.MAX_SAFE_INTEGER, cut: false,
    detectedLanguage: { code: "ü".repeat(256), name: "ü".repeat(256) } }), true);
  let key = 0;
  // Each text half as long as the last once no more of that length fits, down to an empty one.
  for (let length = 8_192; length >= 1; length = Math.floor(length / 2)) {
    while (writer.setRecord("cues", key + 1, record(cueOf("a".repeat(length))))) key += 1;
  }
  assert.equal(writer.setRecord("cues", key + 1, record(cueOf(""))), false);
  const { reader, refused } = await readerOf(t, "material.sync", { subject: writer.id });
  const line = linked(t, writer, reader);
  await quiet(line);
  const answer = Math.max(...line.toReader.map(({ bytes }) => bytes));
  assert.ok(answer <= MAX_FRAMED_EVENT_BYTES, `${answer} bytes`);
  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
  assert.deepEqual(refused, []);
});

test("a store that is not sent in frames keeps its first answer under the bound of one message", { timeout: BOUND }, async (t) => {
  const { MAX_MESSAGE_BYTES } = await import("../../contract/envelope.js");
  const writer = await writerOf("viewing.sync");
  const materialOf = (count) => ({ tracks: Object.fromEntries(Array.from({ length: count }, (_, track) => [String(track), randomUUID()])) });
  let [fits, over] = [0, 10_000];
  while (over - fits > 1) {
    const count = Math.floor((fits + over) / 2);
    if (writer.set("material", materialOf(count))) fits = count;
    else over = count;
  }
  assert.ok(linesWith(writer.lines, "[sync] left out").every((line) => line === "[sync] left out type=viewing.sync fact=material reason=size"));
  assert.equal(writer.set("material", materialOf(fits)), true, "a value in place of one as long takes no more room");
  const { reader, refused } = await readerOf(t, "viewing.sync");
  const line = linked(t, writer, reader);
  await quiet(line);
  const answer = Math.max(...line.toReader.map(({ bytes }) => bytes));
  assert.ok(answer <= MAX_MESSAGE_BYTES, `${answer} bytes`);
  assert.ok(answer > MAX_MESSAGE_BYTES - RESERVED_BYTES - 100, `${answer} bytes: tracks that fitted were left out`);
  assert.equal(Object.keys(reader.replica.getValue("material").tracks).length, fits);
  assert.deepEqual(refused, []);
});

// A bad fact ends the replica.

for (const { what, type, reason, fact, spoil, tamper, carried, todo } of BAD_FACTS) {
  for (const phase of ["in the first synchronization", "after it"]) {
    test(`${type}: ${what} ${phase} is refused as ${reason}`, { timeout: BOUND, todo }, async (t) => {
      const clock = { offset: 0 };
      const writer = Object.assign(await rawWriter({ type, now: () => Date.now() + clock.offset }), { clock });
      GOOD[type](writer.store);
      let changesWithoutReplica = 0;
      const { reader, refused, lines } = await readerOf(t, type, {
        ...(type === "material.sync" ? { subject: writer.id } : {}),
        onChange: () => { if (reader.replica === null) changesWithoutReplica += 1; }
      });
      let spoiled = false;
      const options = { source: SOURCE, tamper: (data) => (spoiled && tamper ? tamper(data) : data) };
      if (phase !== "after it") {
        spoiled = true;
        spoil(writer);
      }
      const connections = [linked(t, writer, reader, options), linked(t, writer, reader, options)];
      await quiet(...connections);
      if (phase === "after it") {
        assert.equal(reader.synchronized, true, "the replica counts as synchronized before the bad fact");
        assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
        spoiled = true;
        spoil(writer);
        await quiet(...connections);
      }

      assert.ok(connections.some(carried), "the bad fact did cross");
      assert.equal(reader.replica, null);
      assert.equal(reader.synchronized, false);
      assert.equal(changesWithoutReplica, 0, "no change is reported of a replica that is gone");
      assert.equal(refused.length, 1);
      assert.equal(refused[0].type, type);
      assert.equal(refused[0].subject, writer.id);
      assert.equal(refused[0].source, SOURCE);
      assert.equal(refused[0].reason, reason);
      if (typeof fact === "string") assert.equal(refused[0].fact, fact);
      else assert.match(refused[0].fact, fact);
      assert.deepEqual(linesWith(lines, "[sync] refused"), [
        `[sync] refused type=${type} source=${SOURCE} fact=${inLine(refused[0].fact)} reason=${reason}`
      ]);
      const closes = type === "material.sync" ? 0 : 1;
      assert.deepEqual(connections.map((line) => line.closedByReader), [closes, closes]);

      if (type === "material.sync") {
        const asked = connections.reduce((sum, line) => sum + line.toWriter.length, 0);
        writer.store.setValue("track", { clusters: 9, cut: false });
        const next = linked(t, writer, reader, options);
        await quiet(...connections, next);
        assert.equal(next.toWriter.length + connections.reduce((sum, line) => sum + line.toWriter.length, 0), asked, "the reader asked for the refused store again");
        assert.equal(reader.replica, null);
        assert.equal(refused.length, 1);
      }
    });
  }
}

test("no question of a dropped or replaced replica, a closed connection or a closed reader is left waiting", { timeout: BOUND }, async (t) => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const { tamper } = BAD_FACTS.find(({ what }) => what.includes("its stamps no stamps"));
  const before = timers();
  // Refused in the middle of the first synchronization: its question got no answer the library takes.
  const bad = await rawWriter({ type: "viewer.sync" });
  bad.store.setValue("paused", true);
  const first = await readerOf(t, "viewer.sync");
  const refused = linked(t, bad, first.reader, { tamper });
  await quiet(refused);
  assert.equal(first.refused.length, 1);
  // Closed while its question waits.
  const second = await readerOf(t, "viewer.sync");
  const unanswered = linked(t, bad, second.reader, { holdQuestions: true });
  await quiet(unanswered);
  unanswered.end();
  await quiet(refused, unanswered);
  assert.equal(timers(), before);
  // Replaced while its question waits, its connection still open.
  const third = await readerOf(t, "viewer.sync");
  const old = linked(t, bad, third.reader, { holdQuestions: true });
  await quiet(old);
  assert.ok(timers() > before, "a question that waits holds a timer");
  const next = linked(t, await writerOf("viewer.sync"), third.reader);
  await quiet(old, next);
  assert.equal(third.replaced.length, 1);
  assert.equal(timers(), before);
  // The reader closed while its question waits.
  const fourth = await readerOf(t, "viewer.sync");
  await quiet(linked(t, bad, fourth.reader, { holdQuestions: true }));
  assert.ok(timers() > before);
  fourth.reader.close();
  await quiet(old, next);
  assert.equal(timers(), before);
});

test("a change stamped 89 days ahead is taken", { timeout: BOUND }, async (t) => {
  const writer = await rawWriter({ type: "viewer.sync", now: () => Date.now() + 89 * DAY_MS });
  writer.store.setValue("paused", true);
  const { reader, refused } = await readerOf(t, "viewer.sync");
  const line = linked(t, writer, reader);
  await quiet(line);
  writer.store.setValue("paused", false);
  await quiet(line);
  assert.equal(reader.replica.getValue("paused"), false);
  assert.deepEqual(refused, []);
});

test("a record that arrives twice, in a change and in an answer, is not refused", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("material.sync");
  writer.setRecord("cues", 1, record(cueOf("one")));
  const { reader, refused } = await readerOf(t, "material.sync", { subject: writer.id });
  const line = linked(t, writer, reader, { holdQuestions: true });
  await quiet(line);
  writer.setRecord("cues", 2, record(cueOf("twice")));
  await quiet(line);
  line.release();
  await quiet(line);
  const holding = (message) => line.toReader.filter(({ data }) => data[1] === message && JSON.stringify(data).includes("twice"));
  assert.ok(holding(3).length > 0 && holding(0).length > 0, "the record came in a change and in an answer");

  // And again once synchronized: over a second connection, and the very same message.
  const second = linked(t, writer, reader);
  await quiet(line, second);
  writer.setRecord("cues", 3, record(cueOf("both")));
  await quiet(line, second);
  const again = second.toReader.findLast(({ data }) => data[1] === 3);
  reader.receive(second.readerEnd, { specversion: "1.0", id: randomUUID(), source: SOURCE, type: "material.sync", subject: writer.id, data: again.data });
  await quiet(line, second);

  assert.deepEqual(refused, []);
  assert.deepEqual(contentOf(reader.replica), contentOf(writer.store));
});

for (const phase of ["during the first synchronization", "after it"]) {
  test(`an onChange that throws ${phase} costs one line and nothing else`, { timeout: BOUND }, async (t) => {
    const writer = await writerOf("viewer.sync");
    writer.set("paused", true);
    const calls = [];
    const failing = phase === "after it" ? 2 : 1;
    const { reader, refused, lines } = await readerOf(t, "viewer.sync", {
      onChange: (names) => {
        calls.push([...names]);
        if (calls.length === failing) throw new Error("fixture callback failed");
      }
    });
    const line = linked(t, writer, reader);
    await quiet(line);
    for (const paused of [false, true]) {
      writer.set("paused", paused);
      await quiet(line);
    }
    assert.deepEqual(calls, [["paused"], ["paused"], ["paused"]]);
    assert.equal(reader.replica.getValue("paused"), true);
    assert.equal(line.closedByReader, 0);
    assert.deepEqual(refused, []);
    const failed = linesWith(lines, "[sync] onChange failed");
    assert.equal(failed.length, 1);
    assert.match(failed[0], /^\[sync\] onChange failed type=viewer\.sync error=.*fixture callback failed/);
  });
}

// One change is one call.

for (const order of [["seek", "report"], ["report", "seek"]]) {
  test(`seek and report changed together are one call of onChange, with ${order[0]} written first in the store's life`, { timeout: BOUND }, async (t) => {
    const writer = await writerOf("viewer.sync");
    const { reader, changes } = await readerOf(t, "viewer.sync");
    const line = linked(t, writer, reader);
    await quiet(line);
    const valueOf = { seek: (at) => ({ id: randomUUID(), positionSeconds: at }), report: (at) => reportOf(randomUUID(), at) };
    for (const fact of order) {
      writer.set(fact, valueOf[fact](1));
      await quiet(line);
    }
    assert.deepEqual(changes, [[order[0]], [order[1]]]);

    for (const [at, written] of [[2, ["seek", "report"]], [3, ["report", "seek"]]]) {
      changes.length = 0;
      writer.together(() => { for (const fact of written) writer.set(fact, valueOf[fact](at)); });
      await quiet(line);
      assert.deepEqual(changes, [["report", "seek"]]);
      assert.deepEqual([reader.replica.getValue("seek").positionSeconds, reader.replica.getValue("report").positionSeconds], [at, at]);
    }
  });
}

test("a value and records changed together are one call that names each (AC 4.1)", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("material.sync");
  const { reader, changes } = await readerOf(t, "material.sync", { subject: writer.id });
  const line = linked(t, writer, reader);
  await quiet(line);
  writer.together(() => {
    writer.setRecord("cues", 4, record(cueOf()));
    writer.set("track", { clusters: 3, cut: false });
    writer.setRecord("cues", 5, record(cueOf()));
  });
  await quiet(line);
  assert.deepEqual(changes, [["cues/4", "cues/5", "track"]]);
});

// A new store replaces the old one.

test("a new store on the newest connection replaces the old one and nothing of the old is left", { timeout: BOUND }, async (t) => {
  const { reader, replaced, lines, synchronized } = await readerOf(t, "viewer.sync");
  // The gone writer's clock was ahead, so its values would win a merge.
  const gone = await writerOf("viewer.sync", { now: () => Date.now() + DAY_MS });
  gone.set("paused", true);
  gone.set("file", { sourceKey: "old", fileIndex: 0 });
  const first = linked(t, gone, reader, { source: SOURCE });
  await quiet(first);
  assert.equal(reader.subject, gone.id);
  assert.deepEqual(replaced, [], "the first store replaces nothing");
  const fresh = await writerOf("viewer.sync");
  fresh.set("paused", false);
  const second = linked(t, fresh, reader, { source: SOURCE });
  await quiet(first, second);

  assert.equal(reader.subject, fresh.id);
  assert.deepEqual(contentOf(reader.replica), contentOf(fresh.store));
  assert.deepEqual(replaced, [fresh.id]);
  assert.deepEqual(linesWith(lines, "[sync] replaced"), [`[sync] replaced type=viewer.sync source=${SOURCE}`]);
  assert.deepEqual(synchronized, [first.readerEnd, second.readerEnd]);
  assert.deepEqual(linesWith(lines, "[sync] first").map((line) => line.split(" ")[2]), [`store=${gone.id}`, `store=${fresh.id}`], "each store has a first synchronization");

  gone.set("paused", true);
  await quiet(first, second);
  assert.deepEqual(contentOf(reader.replica), contentOf(fresh.store), "a message of the replaced store changes nothing");
});

test("an unknown store on an older connection waits until the newer one has closed", { timeout: BOUND }, async (t) => {
  const { reader, replaced, refused } = await readerOf(t, "viewer.sync");
  const current = await writerOf("viewer.sync");
  current.set("paused", true);
  const late = await writerOf("viewer.sync");
  late.set("paused", false);
  const silent = { type: "viewer.sync", id: late.id, attach() {}, receive: (end, event) => late.receive(end, event), detach: (end) => late.detach(end) };
  const older = linked(t, silent, reader);
  const newer = linked(t, current, reader);
  await quiet(older, newer);
  assert.equal(reader.subject, current.id);

  late.attach(older.writerEnd);
  await quiet(older, newer);
  assert.ok(older.toReader.length > 0, "the late store did speak");
  assert.equal(reader.subject, current.id);
  assert.deepEqual(contentOf(reader.replica), contentOf(current.store));
  assert.deepEqual(replaced, []);

  newer.end();
  await quiet(older, newer);
  assert.equal(reader.subject, late.id);
  assert.deepEqual(contentOf(reader.replica), contentOf(late.store));
  assert.deepEqual(replaced, [late.id]);
  assert.deepEqual(refused, []);
});

test("a store that waited on an older connection is forgotten once that connection brings the current one", { timeout: BOUND }, async (t) => {
  const { reader, replaced } = await readerOf(t, "viewer.sync");
  const [current, gone] = [await writerOf("viewer.sync"), await writerOf("viewer.sync")];
  current.set("paused", true);
  const [older, newer] = [linked(t, current, reader), linked(t, current, reader)];
  await quiet(older, newer);
  reader.receive(older.readerEnd, { specversion: "1.0", id: randomUUID(), source: SOURCE, type: "viewer.sync", subject: gone.id, data: [null, 1, ""] });
  current.set("paused", false);
  await quiet(older, newer);
  newer.end();
  await quiet(older);
  assert.equal(reader.subject, current.id);
  assert.equal(reader.replica.getValue("paused"), false);
  assert.deepEqual(replaced, []);
});

// Whether the replica is synchronized.

test("synchronized is false once the only open connection has closed, and the replica can still be read", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  writer.set("paused", true);
  const { reader, lines } = await readerOf(t, "viewer.sync");
  assert.equal(reader.synchronized, false);
  const only = linked(t, writer, reader);
  await quiet(only);
  assert.equal(reader.synchronized, true);

  only.end();
  assert.equal(reader.synchronized, false);
  assert.equal(reader.replica.getValue("paused"), true);
  assert.equal(reader.subject, writer.id);

  const next = linked(t, writer, reader);
  assert.equal(reader.synchronized, false, "a new connection has synchronized nothing yet");
  await quiet(next);
  assert.equal(reader.synchronized, true);
  assert.equal(linesWith(lines, "[sync] first").length, 1);
});

for (const older of ["synchronized", "still waiting for its answer"]) {
  test(`when the newest connection closes, synchronized is that of the older open one: ${older}`, { timeout: BOUND }, async (t) => {
    const waits = older !== "synchronized";
    const writer = await writerOf("viewer.sync");
    writer.set("paused", true);
    const { reader, synchronized } = await readerOf(t, "viewer.sync");
    const first = linked(t, writer, reader, { holdQuestions: waits });
    await quiet(first);
    assert.equal(reader.synchronized, !waits);
    const newest = linked(t, writer, reader, { holdQuestions: true });
    await quiet(first, newest);
    assert.equal(reader.synchronized, false, "the newest connection waits for its answer");
    newest.release();
    await quiet(first, newest);
    assert.equal(reader.synchronized, true);

    newest.end();
    await quiet(first);
    assert.equal(reader.synchronized, !waits);
    assert.equal(reader.replica.getValue("paused"), true);

    first.release();
    await quiet(first);
    assert.equal(reader.synchronized, true);
    assert.deepEqual(synchronized, waits ? [newest.readerEnd, first.readerEnd] : [first.readerEnd, newest.readerEnd]);
  });
}

test("the close of an older connection leaves synchronized as the newest has it", { timeout: BOUND }, async (t) => {
  const writer = await writerOf("viewer.sync");
  const { reader } = await readerOf(t, "viewer.sync");
  const older = linked(t, writer, reader);
  const newest = linked(t, writer, reader);
  await quiet(older, newest);
  older.end();
  assert.equal(reader.synchronized, true);
  newest.end();
  assert.equal(reader.synchronized, false);
});

// The sender in the lines.

/** The most characters of a `source` in a line: `/proxies/` and a proxy id of 200 characters, the length `log-lines` gives an id. */
const LOGGED_SOURCE_CHARACTERS = "/proxies/".length + 200;
const LONGEST_PROXY_SOURCE = `/proxies/${"p".repeat(200)}`;

/** Each `source` and what a line holds of it. */
const LOGGED_SOURCES = [
  [LONGEST_PROXY_SOURCE, LONGEST_PROXY_SOURCE],
  [`${LONGEST_PROXY_SOURCE}q`, LONGEST_PROXY_SOURCE],
  [`/viewers/a\nb c${"x".repeat(250_000)}`, `/viewers/a\\u000ab\\u0020c${"x".repeat(LOGGED_SOURCE_CHARACTERS - "/viewers/a\nb c".length)}`]
];

test("the line of a refusal holds at most 209 characters of the source, as one word", { timeout: BOUND }, async (t) => {
  for (const [source, written] of LOGGED_SOURCES) {
    const hostile = await rawWriter({ type: "viewer.sync" });
    hostile.store.setValue("foreign", 1);
    const { reader, lines } = await readerOf(t, "viewer.sync");
    await quiet(linked(t, hostile, reader, { source }));
    assert.deepEqual(linesWith(lines, "[sync] refused"), [`[sync] refused type=viewer.sync source=${written} fact=foreign reason=foreign`]);
  }
});

test("the line of a replaced store holds at most 209 characters of the source, as one word", { timeout: BOUND }, async (t) => {
  for (const [source, written] of LOGGED_SOURCES) {
    const [gone, fresh] = [await writerOf("viewer.sync"), await writerOf("viewer.sync")];
    const { reader, lines } = await readerOf(t, "viewer.sync");
    const first = linked(t, gone, reader, { source: SOURCE });
    await quiet(first);
    await quiet(first, linked(t, fresh, reader, { source }));
    assert.deepEqual(linesWith(lines, "[sync] replaced"), [`[sync] replaced type=viewer.sync source=${written}`]);
  }
});
