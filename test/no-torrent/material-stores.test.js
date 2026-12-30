/**
 * @file The chapters of a file as one store for all its viewers (torrent-tv/meta#574, AC 4.1, OpenSpec change
 * `chapters-store`, `services/viewer/MaterialStores.js`): what is written of a result, who is attached and when it is
 * named, what a page that was away gets, and what is left when the source is forgotten.
 *
 * Real stores and replicas over a line in memory (`support/material-scene.js`). No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import v8 from "node:v8";
import vm from "node:vm";

import { CHAPTER_LIMITS, chapterResult } from "../../services/media/container/chapters.js";
import { createViewerIntents } from "../../services/server/viewer-intents.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { createWriter } from "../../contract/replica.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";
import { settle, until } from "./helpers/wait.js";
import { factsOf, materialScene } from "./support/material-scene.js";
import { serverJoins } from "./support/server-joins.js";
import { recordsOf } from "./support/viewer-page.js";

v8.setFlagsFromString("--expose-gc");
const collect = vm.runInNewContext("gc");

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 30_000;
const FILE = { sourceKey: "torrent:abc", fileIndex: 1 };
const NEXT = { ...FILE, fileIndex: 2 };

/** A section as `navigationSections` makes it, of which the page reads a part. */
const sectionOf = (order, over = {}) => ({ id: `e:${order}`, uid: String(order), parentId: null, order, startSeconds: order * 10, endSeconds: null,
  displayEndSeconds: null, endSource: "navigation", titles: [{ text: `Part ${order}`, languages: ["eng"], countries: [] }], type: "chapter",
  classification: "unclassified", confidence: "declared", automaticSkipAllowed: false, ...over });
const available = (...sections) => chapterResult("available", { sections });
const parts = (count) => available(...Array.from({ length: count }, (_, order) => sectionOf(order)));
/** The same section as the store has it. */
const recordOf = (order, over = {}) => ({ id: `e:${order}`, order, startSeconds: order * 10, type: "chapter", title: `Part ${order}`, ...over });
const chaptersOf = (replica) => recordsOf(replica, "chapters", "chapter");
const stateOf = (replica) => replica?.getValue("state");

// What is written of a result.

test("the first result makes the store, which is attached to each connection of the file before it is named, and every page has it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const [one, other, elsewhere] = [scene.page(FILE), scene.page(FILE), scene.page(NEXT)];
  one.connect();
  one.connect();
  other.connect();
  elsewhere.connect();
  assert.deepEqual(scene.materials.namesOf(FILE), { tracks: {} }, "no store before the first result");
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  const { chapters: id } = scene.materials.namesOf(FILE);
  assert.deepEqual(scene.named, [{ file: FILE, names: { chapters: id, tracks: {} }, attached: [3] }]);
  for (const page of [one, other]) {
    assert.deepEqual(stateOf(page.material.chapters), { state: "available", complete: true });
    assert.deepEqual([...chaptersOf(page.material.chapters)], [[0, recordOf(0)], [1, recordOf(1)]]);
  }
  assert.equal(elsewhere.material.chapters, null, "another file has no store by it");
  assert.deepEqual(scene.materials.namesOf(NEXT), { tracks: {} });
});

for (const [what, over, expected] of [
  ["what it does not have is left out", {}, {}],
  ["a parent and both ends are kept", { parentId: "e:0", endSeconds: 4.5, displayEndSeconds: 6 }, { parentId: "e:0", endSeconds: 4.5, displayEndSeconds: 6 }],
  ["an end at zero is an end", { startSeconds: 0, endSeconds: 0, displayEndSeconds: 0 }, { startSeconds: 0, endSeconds: 0, displayEndSeconds: 0 }],
  ["its type is kept", { type: "post-credits" }, { type: "post-credits" }],
  ["its title is the first that is not blank, trimmed", { titles: [{ text: "" }, { text: " \t" }, { text: "  Opening \n" }, { text: "Начало" }] }, { title: "Opening" }],
  ["blank titles make an empty one", { titles: [{ text: " " }] }, { title: "" }],
  ["no titles make an empty one", { titles: [] }, { title: "" }]
]) {
  test(`a section is written with what the page reads of it: ${what} (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await materialScene(t);
    scene.materials.chapters(FILE, available(sectionOf(3, over)));
    assert.deepEqual([...chaptersOf(scene.storeOf(FILE))], [[0, recordOf(3, expected)]], "its key is its place in the list");
  });
}

for (const [what, result, expected] of [
  ["a reading that waits has no reason", chapterResult("pending", { reason: "later" }), { state: "pending", complete: false }],
  ["a file without chapters", chapterResult("absent"), { state: "absent", complete: true }],
  ["what cannot be read says why", chapterResult("unsupported", { reason: "ordered-edition-playback" }), { state: "unsupported", complete: true, reason: "ordered-edition-playback" }],
  ["a reason is cut to 256 characters", chapterResult("error", { reason: "k".repeat(300) }), { state: "error", complete: true, reason: "k".repeat(256) }],
  ["a reason is cut between characters and not inside one", chapterResult("error", { reason: `${"k".repeat(255)}😀😀` }),
    { state: "error", complete: true, reason: `${"k".repeat(255)}😀` }],
  ["a failure without a text has no reason", chapterResult("error", { reason: "" }), { state: "error", complete: true }]
]) {
  test(`the state of the reading is written: ${what} (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await materialScene(t);
    scene.materials.chapters(FILE, result);
    assert.deepEqual(stateOf(scene.storeOf(FILE)), expected);
    assert.equal(scene.storeOf(FILE).getRowCount("chapters"), 0);
  });
}

test("a result equal to the store writes nothing: no message, no line, no name (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const line = scene.page(FILE).connect();
  scene.materials.chapters(FILE, parts(3));
  await scene.quiet();
  const before = [line.sent.length, scene.lines.length, scene.named.length];
  scene.materials.chapters(FILE, parts(3));
  await scene.quiet();
  assert.deepEqual([line.sent.length, scene.lines.length, scene.named.length], before);
});

test("a result is one change for the page: its state and all its chapters, and then only what differs (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const page = scene.page(FILE);
  page.connect();
  scene.materials.chapters(FILE, chapterResult("pending"));
  await scene.quiet();
  page.material.changes.length = 0;
  scene.materials.chapters(FILE, parts(3));
  await scene.quiet();
  assert.deepEqual(page.material.changes.map((facts) => facts.sort()), [["chapters/0", "chapters/1", "chapters/2", "state"]]);
  scene.materials.chapters(FILE, available(sectionOf(0), sectionOf(1, { displayEndSeconds: 19 }), sectionOf(2)));
  await scene.quiet();
  assert.deepEqual(page.material.changes.slice(1), [["chapters/1"]]);
  assert.equal(scene.named.length, 1, "the file has the same store");
});

test("of a shorter list the records at the end are withdrawn, and a longer one writes them again (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const page = scene.page(FILE);
  page.connect();
  scene.materials.chapters(FILE, parts(5));
  await scene.quiet();
  scene.materials.chapters(FILE, parts(3));
  await scene.quiet();
  for (const key of ["3", "4"]) assert.deepEqual(page.material.chapters.getCell("chapters", key, "chapter"), { withdrawn: true });
  assert.deepEqual([...chaptersOf(page.material.chapters).keys()], [0, 1, 2]);
  const { length } = scene.lines;
  scene.materials.chapters(FILE, parts(3));
  assert.equal(scene.lines.length, length, "what is withdrawn is not withdrawn again");
  scene.materials.chapters(FILE, parts(4));
  await scene.quiet();
  assert.deepEqual([...chaptersOf(page.material.chapters).keys()], [0, 1, 2, 3]);
});

test("as many chapters as a file may have, one with the longest title, reach the page whole (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const page = scene.page(FILE);
  page.connect();
  const result = parts(CHAPTER_LIMITS.entries);
  result.sections[7].titles = [{ text: "é".repeat(CHAPTER_LIMITS.textBytes / 2) }];
  scene.materials.chapters(FILE, result);
  await scene.quiet();
  assert.equal(chaptersOf(page.material.chapters).size, 4_096);
  assert.equal(chaptersOf(page.material.chapters).get(7).title.length, 4_096);
  assert.deepEqual(scene.said("[sync] left out"), []);
});

// Pages that come, go and return.

test("chapters read while the page is away are on it after it is back, those taken back too (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const page = scene.page(FILE);
  for (const [result, count] of [[chapterResult("pending"), 0], [parts(5), 5], [parts(2), 2]]) {
    const line = page.connect();
    await scene.quiet();
    line.end();
    scene.materials.chapters(FILE, result);
    await scene.quiet();
    page.connect();
    await scene.quiet();
    assert.deepEqual(factsOf(page.material.chapters), factsOf(scene.storeOf(FILE)));
    assert.equal(chaptersOf(page.material.chapters).size, count);
  }
  assert.equal(scene.named.length, 1);
});

test("a restarted proxy whose clock is 10 minutes behind has another store, and the page has only its records (AC 4.1)", { timeout: BOUND }, async (t) => {
  const before = await materialScene(t);
  const after = await materialScene(t, { now: () => Date.now() - 600_000 });
  const page = before.page(FILE);
  const line = page.connect();
  before.materials.chapters(FILE, parts(5));
  await before.quiet();
  assert.equal(chaptersOf(page.material.chapters).size, 5);
  line.end();
  after.materials.chapters(FILE, available(sectionOf(0, { titles: [{ text: "Anew" }] })));
  assert.notEqual(after.materials.namesOf(FILE).chapters, before.materials.namesOf(FILE).chapters);
  page.connect(after.materials);
  await before.quiet();
  await after.quiet();
  assert.deepEqual([...chaptersOf(page.material.chapters)], [[0, recordOf(0, { title: "Anew" })]]);
  after.materials.chapters(FILE, parts(2));
  await before.quiet();
  await after.quiet();
  assert.deepEqual([...chaptersOf(page.material.chapters)], [[0, recordOf(0)], [1, recordOf(1)]], "and a change after it");
});

test("one of two viewers leaves: the store goes on for the other, and the one who left is sent nothing (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const [one, other] = [scene.page(FILE), scene.page(FILE)];
  const [left] = [one.connect(), other.connect()];
  scene.materials.chapters(FILE, parts(1));
  await scene.quiet();
  scene.materials.detach(FILE, left.connection);
  const { length } = left.sent;
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  assert.equal(left.sent.length, length);
  assert.equal(chaptersOf(other.material.chapters).size, 2);
});

test("one of two viewers of a file without a store leaves: the other has the store that comes (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const [one, other] = [scene.page(FILE), scene.page(FILE)];
  const [left] = [one.connect(), other.connect()];
  scene.materials.detach(FILE, left.connection);
  scene.materials.chapters(FILE, parts(1));
  await scene.quiet();
  assert.equal(chaptersOf(other.material.chapters).size, 1);
});

test("a connection let go of forgets the events of each store that still wait on it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const [left, stays] = [scene.page(FILE).connect(), scene.page(FILE).connect()];
  scene.materials.chapters(FILE, parts(1));
  assert.deepEqual(left.forgotten, []);
  scene.materials.detach(FILE, left.connection);
  assert.deepEqual([left.forgotten, stays.forgotten], [[scene.materials.namesOf(FILE).chapters], []]);
});

test("a connection attached twice is attached once, and one never attached can be detached (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  const { connection } = scene.page(FILE).connect();
  scene.materials.attach(FILE, connection);
  scene.materials.chapters(FILE, parts(1));
  scene.materials.attach(FILE, connection);
  const { connections } = scene.writers.get(scene.materials.namesOf(FILE).chapters);
  assert.deepEqual(connections, [connection]);
  scene.materials.detach(FILE, { send() {}, forget() {}, close() {} });
  scene.materials.detach(NEXT, connection);
  assert.deepEqual(connections, [connection]);
  scene.materials.detach(FILE, connection);
  assert.deepEqual(connections, []);
});

test("a question is answered on a connection attached to the store it names, and on no other (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  scene.materials.chapters(FILE, parts(1));
  scene.materials.chapters(NEXT, parts(1));
  const { chapters: subject } = scene.materials.namesOf(FILE);
  const connectionOf = (...files) => {
    const connection = { answers: [], forget() {}, send: ({ data }) => { if (data[1] === 0) connection.answers.push(data[0]); }, close() {} };
    for (const file of files) scene.materials.attach(file, connection);
    t.after(() => { for (const file of files) scene.materials.detach(file, connection); });
    return connection;
  };
  const [reader, elsewhere, stranger] = [connectionOf(FILE), connectionOf(NEXT), connectionOf()];
  const ask = (connection, id, of = subject) => scene.materials.receive(connection, { type: "material.sync", source: "/viewers/v", subject: of, data: [id, 1, ""] });
  // The library answers once it has started on the connection, which it does in a promise.
  await scene.quiet();
  ask(elsewhere, "not of this file");
  ask(stranger, "of no file");
  ask(reader, "of an unknown store", randomUUID());
  ask(reader, "of its file");
  await scene.quiet();
  assert.deepEqual([reader.answers, elsewhere.answers, stranger.answers], [["of its file"], [], []]);
});

// The end of a source.

test("a forgotten source: its stores are let go of and named no more, a viewer who stays gets the next one, and another source is left alone (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  // The key of the other source begins with that of the forgotten one.
  const longer = { ...FILE, sourceKey: `${FILE.sourceKey}d` };
  const [page, other] = [scene.page(FILE), scene.page(longer)];
  const line = page.connect();
  other.connect();
  for (const file of [FILE, NEXT, longer]) scene.materials.chapters(file, parts(2));
  await scene.quiet();
  const [first, kept] = [FILE, longer].map((file) => scene.materials.namesOf(file).chapters);
  scene.named.length = 0;
  scene.materials.forget(FILE.sourceKey);
  assert.deepEqual(scene.named, [{ file: FILE, names: { tracks: {} }, attached: [] }], "the file nobody is in is not named");
  assert.deepEqual([FILE, NEXT].map((file) => scene.materials.namesOf(file)), [{ tracks: {} }, { tracks: {} }]);
  assert.deepEqual(scene.writers.get(first).connections, []);
  assert.equal(scene.materials.namesOf(longer).chapters, kept);

  scene.materials.chapters(FILE, parts(3));
  await scene.quiet();
  const { chapters: second } = scene.materials.namesOf(FILE);
  assert.notEqual(second, first);
  assert.deepEqual(scene.writers.get(second).connections, [line.connection]);
  assert.equal(chaptersOf(page.material.chapters).size, 3);
});

test("nothing keeps the stores of a forgotten source (AC 4.1)", { timeout: BOUND }, async () => {
  const { createMaterialStores } = await import("../../services/viewer/MaterialStores.js");
  const made = [];
  const materials = createMaterialStores({ log: () => {}, now: Date.now, onNamed: () => {}, createWriter: (options) => {
    const writer = createWriter(options);
    made.push(new WeakRef(writer));
    return writer;
  } });
  const connection = { send() {}, forget() {}, close() {} };
  materials.attach(FILE, connection);
  materials.chapters(FILE, parts(1));
  materials.chapters(NEXT, parts(1));
  await settle(3);
  materials.forget(FILE.sourceKey);
  const held = () => made.filter((writer) => writer.deref() !== undefined).length;
  // A reference read in this turn keeps its object until the next one, so each collection has a turn of its own.
  await until(async () => {
    await settle();
    collect();
    return held() === 0;
  }, "the stores to be collected", { limitMs: 5_000 });
  assert.equal(made.length, 2);
  materials.detach(FILE, connection);
});

// Lines.

test("each written result is one line with the state, the count and the reason (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  for (const result of [chapterResult("pending"), parts(3), parts(5)]) scene.materials.chapters(FILE, result);
  scene.materials.chapters(NEXT, chapterResult("error", { reason: "chapter-data" }));
  assert.deepEqual(scene.said("[material] chapters"), [
    "[material] chapters file=torrent::1 state=pending complete=false records=0 reason=-",
    "[material] chapters file=torrent::1 state=available complete=true records=3 reason=-",
    "[material] chapters file=torrent::1 state=available complete=true records=5 reason=-",
    "[material] chapters file=torrent::2 state=error complete=true records=0 reason=chapter-data"
  ]);
});

test("a reason that comes from the file cannot begin a line of its own (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await materialScene(t);
  scene.materials.chapters(FILE, chapterResult("error", { reason: "bad\n[material] forged" }));
  assert.equal(scene.lines.length, 1);
  assert.equal(scene.lines[0].includes("\n"), false);
});

// What `server.js` joins: its own statements, run over fakes at the edge (`support/server-joins.js`).

const ofSource = (fileIndex, sourceKey = "src") => ({ sourceKey, fileIndex });
const found = { kind: "result", value: parts(1) };
/** Asks for the chapters of a file, as a report of playback does, and answers the read that the containers were asked for. */
async function chapterReadOf(joins, fileIndex, sourceKey = "src") {
  const count = joins.chapterReads.length;
  joins.viewerIntents.readsChapters(sourceKey, fileIndex);
  await until(() => joins.chapterReads.length > count, "the containers to be asked");
  const params = joins.chapterReads.at(-1);
  return { params, answer: (result = found) => params.onReadResult("chapters", result) };
}

test("the server's report of playback reads that file, its result makes that file's store, and the viewers' stores are told of it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t);
  joins.selects("v1", "src", 1);
  const { params, answer } = await chapterReadOf(joins, 1);
  assert.deepEqual([params.sourceKey, params.fileIndex], ["src", 1]);
  await answer();
  assert.ok(joins.materialStores.namesOf(ofSource(1)).chapters);
  assert.equal(joins.materialStores.namesOf(ofSource(0)).chapters, undefined);
  assert.deepEqual(joins.told, ["src:1"]);
  assert.equal(joins.viewerStores.parts.material, joins.materialStores, "the viewers' stores attach to these");
});

test("the server gives a reading up only when no present viewer of the source has the file selected or on screen (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t);
  joins.selects("v1", "src", 1);
  joins.selects("elsewhere", "other", 1);
  await chapterReadOf(joins, 1);
  joins.viewersChanged();
  joins.selects("v1", "src", 0);
  joins.viewers.visibleFiles("v1", "src", [1]);
  joins.viewersChanged();
  assert.deepEqual(joins.withdrawn, [], "selected, then on screen");
  joins.viewers.visibleFiles("v1", "src", []);
  joins.viewersChanged();
  assert.deepEqual(joins.withdrawn, ["src:1"]);
});

test("the server's forgetting of a source ends its stores and its readings, so none makes a store anew, and leaves another source (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t);
  await (await chapterReadOf(joins, 0)).answer();
  const waiting = await chapterReadOf(joins, 1);
  await (await chapterReadOf(joins, 0, "other")).answer();
  joins.onSourceForgotten({ sourceKey: "src" });
  await waiting.answer();
  assert.deepEqual([0, 1].map((fileIndex) => joins.materialStores.namesOf(ofSource(fileIndex))), [{ tracks: {} }, { tracks: {} }]);
  assert.ok(joins.materialStores.namesOf(ofSource(0, "other")).chapters);
});

/** A viewer whose seeks and reports go through the shipped intents into the server's own joins. */
function viewerIn(joins, viewerId) {
  const { viewers } = joins;
  viewers.present(viewerId);
  const intents = createViewerIntents({ ...joins.viewerIntents, viewerRequests: { adoptSeek(_viewerId, { file }) {
    viewers.selectsFile(viewerId, file.sourceKey, file.fileIndex);
    return { adopted: true };
  } } });
  return {
    selects: (fileIndex) => { intents.adoptSeek(viewerId, { file: ofSource(fileIndex), seek: { id: SEEK_A, positionSeconds: 5 } }, Date.now()); },
    async plays(times = 1) {
      for (let time = 0; time < times; time += 1) {
        intents.report(viewerId, reportOf(SEEK_A, 5 + time, { playing: true }), Date.now());
        await settle(3);
      }
    }
  };
}
/** The containers fail the first `count` chapter reads. */
const failing = (count) => ({ chapterRead: (order) => { if (order <= count) throw new Error("no head"); } });

test("chapters whose reading failed are read again once a viewer selects the file and plays it, and by no report before that, with all bytes here (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t, failing(2));
  const [one, other] = ["v1", "v2"].map((viewerId) => viewerIn(joins, viewerId));
  one.selects(1);
  await one.plays(3);
  assert.deepEqual([joins.chapterReads.length, joins.chapterStateOf("src", 1)], [1, "error"], "a report that follows does not read it again");
  one.selects(0);
  one.selects(1);
  await settle(3);
  assert.equal(joins.chapterReads.length, 1, "nor does the selection itself");
  await one.plays(3);
  assert.deepEqual([joins.chapterReads.filter(({ fileIndex }) => fileIndex === 1).length, joins.chapterStateOf("src", 1)], [2, "error"],
    "selected again: one more reading, which fails too");
  other.selects(1);
  await other.plays(3);
  const reads = joins.chapterReads.filter(({ fileIndex }) => fileIndex === 1);
  assert.equal(reads.length, 3, "another viewer selects it");
  await reads[2].onReadResult("chapters", found);
  assert.equal(joins.chapterStateOf("src", 1), "available");
});

test("a failed reading of chapters is one line of the log, whatever its message holds (AC 6)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t, { chapterRead: () => { throw new Error("no \"head\"\nforged\u0085"); } });
  const viewer = viewerIn(joins, "v1");
  viewer.selects(1);
  await viewer.plays(3);
  assert.deepEqual(joins.warnings, ['chapter request failed: no "head"\\u000aforged\\u0085']);
});

test("a selection made while a reading runs that then fails does not begin it again, the first reading or a later one; one made after it does (AC 4.1)", { timeout: BOUND }, async (t) => {
  /** Ends the reading that runs as a failed one. */
  let fails;
  const joins = serverJoins(t, { chapterRead: () => new Promise((_resolve, reject) => { fails = () => reject(new Error("no head")); }) });
  const viewers = ["v1", "v2", "v3"].map((viewerId) => viewerIn(joins, viewerId));
  const [one, ...others] = viewers;
  one.selects(1);
  await one.plays();
  for (const [at, other] of others.entries()) {
    assert.equal(joins.chapterReads.length, at + 1, "a reading runs");
    other.selects(1);
    fails();
    await settle(3);
    for (const viewer of viewers.slice(0, at + 2)) await viewer.plays(3);
    assert.deepEqual([joins.chapterReads.length, joins.chapterStateOf("src", 1)], [at + 1, "error"]);
    one.selects(0);
    one.selects(1);
    await one.plays();
  }
  assert.equal(joins.chapterReads.length, 3);
  fails();
  await settle(3);
});

test("of two files whose reading failed only the one that a viewer selects is read again (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t, failing(3));
  const [one, other, third] = ["v1", "v2", "v3"].map((viewerId) => viewerIn(joins, viewerId));
  one.selects(1);
  await one.plays();
  other.selects(0);
  await other.plays();
  third.selects(0);
  await one.plays();
  await other.plays();
  assert.deepEqual(joins.chapterReads.map(({ fileIndex }) => fileIndex), [1, 0, 0]);
});

test("a file whose chapters are read or are being read is not read again when it is selected, and one that nobody has played is not read (AC 4.1)", { timeout: BOUND }, async (t) => {
  const joins = serverJoins(t);
  const [one, other] = ["v1", "v2"].map((viewerId) => viewerIn(joins, viewerId));
  one.selects(1);
  await settle(3);
  assert.equal(joins.chapterReads.length, 0, "no report says that it plays");
  await one.plays(3);
  assert.equal(joins.chapterReads.length, 1, "the reading has not said anything yet");
  await joins.chapterReads[0].onReadResult("chapters", { kind: "needs-ranges", ranges: [[16, 31]] });
  other.selects(1);
  await other.plays();
  assert.deepEqual([joins.chapterReads.length, joins.chapterStateOf("src", 1)], [1, "pending"], "it waits for its bytes");
  await joins.chapterReads[0].onReadResult("chapters", found);
  viewerIn(joins, "v3").selects(1);
  await one.plays();
  assert.deepEqual([joins.chapterReads.length, joins.chapterStateOf("src", 1)], [1, "available"]);
});

// And read as text.

test("the server hands the intents the reading of chapters, and forgets the stores of a source after its readers (AC 4.1)", () => {
  const server = codeOf(sourceOf("server.js"));
  const [, stores] = /const (\w+) = createMaterialStores\(/.exec(server) ?? [];
  assert.ok(stores, "the stores are made in the server");
  const forgetting = server.slice(server.indexOf("onSourceForgotten"), server.indexOf("onPiecesArrived"));
  const [readers, forgotten] = ["chapters", stores].map((name) => forgetting.indexOf(`${name}.forget(sourceKey)`));
  assert.ok(readers >= 0 && forgotten > readers, "a reader that ends writes to no store made anew");
  assert.match(server.slice(server.indexOf("createViewerIntents({"), server.indexOf("createViewerStores({")), /\breadsChapters\b/);
  assert.match(server, /viewerChanges\.on\("change"[\s\S]*?\breleaseUnwanted\(/);
});
