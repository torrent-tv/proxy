/**
 * @file The lines of a text track as one store for all viewers of the file (torrent-tv/meta#574, AC 4.1, OpenSpec change
 * `cues-stores`, `services/viewer/MaterialStores.js`): what is written of a change, what a page that was away gets, the bounds
 * of a track, and a page that reads the lines while it seeks.
 *
 * Real stores and replicas, over a line in memory (`support/material-scene.js`) or over the proxy's own channel handler
 * (`support/viewer-intents-scene.js`). No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { chapterResult } from "../../services/media/container/chapters.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { trackCuesOf } from "./support/cue-readers.js";
import { factsOf, materialScene } from "./support/material-scene.js";
import { intentsScene } from "./support/viewer-intents-scene.js";
import { HeldDataChannel, recordsOf } from "./support/viewer-page.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
const FILE = { sourceKey: "torrent:abc", fileIndex: 0 };
const TRACK = 2;
const LABEL = "file=torrent::0 track=2";
/** The bounds of the contract (`contract/replica.js`, `contract/envelope.js`). */
const MAX_RECORDS = 10_000, MAX_TEXT_BYTES = 8_192, MAX_STORE_BYTES = 4_194_304;

const cue = (n, over = {}) => ({ start: n, end: n + 0.5, text: `line ${n}`, ...over });
/** The lines with these numbers. */
const linesOf = (...numbers) => new Map(numbers.map((n) => [n, cue(n)]));
const upTo = (count) => linesOf(...Array.from({ length: count }, (_, at) => at + 1));
const change = (cues, over = {}) => ({ cues, clusters: 1, detectedLanguage: null, from: "walk", ...over });
const cuesOf = (replica) => recordsOf(replica, "cues", "cue");
const trackOf = (replica) => ({ ...replica.getValue("track") });
const takenBack = (store) => Object.entries(store.getTable("cues")).filter(([, row]) => row.cue.withdrawn).map(([n]) => Number(n));

/** A scene with a page on a connection, and `says`, which hands on what a track has now. */
async function sceneOf(t, options) {
  const scene = await materialScene(t, options);
  const page = scene.page(FILE);
  const line = page.connect();
  return { ...scene, page, newPage: () => scene.page(FILE), pageOf: scene.page, line, says: (cues, over) => scene.materials.cues(FILE, TRACK, change(cues, over)) };
}
const assertEqualToStore = (scene, page) => assert.deepEqual(factsOf(page.material.track(TRACK)), factsOf(scene.storeOf(FILE, TRACK)));

// What is written.

test("the first lines of a track make its store, which is attached before it is named, beside those of other tracks and the chapters (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const elsewhere = scene.pageOf({ ...FILE, fileIndex: 1 });
  elsewhere.connect();
  scene.materials.chapters(FILE, chapterResult("absent"));
  scene.says(linesOf(1, 2), { clusters: 3 });
  scene.materials.cues(FILE, 0, change(linesOf(1)));
  await scene.quiet();
  const names = scene.materials.namesOf(FILE);
  assert.deepEqual(Object.keys(names.tracks).sort(), ["0", "2"]);
  assert.equal(new Set([names.chapters, ...Object.values(names.tracks)]).size, 3);
  assert.deepEqual(scene.named.map(({ attached }) => attached), [[1], [1, 1], [1, 1, 1]]);
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [[1, cue(1)], [2, cue(2)]]);
  assert.deepEqual(trackOf(scene.storeOf(FILE, TRACK)), { clusters: 3, cut: false });
  assertEqualToStore(scene, scene.page);
  assert.deepEqual(elsewhere.material.names, { tracks: {} });
});

test("the language that the text reads as is written, and left out while there is none (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1));
  await scene.quiet();
  assert.equal("detectedLanguage" in trackOf(scene.page.material.track(TRACK)), false);
  scene.says(linesOf(1, 2), { detectedLanguage: { code: "fr", name: "French" } });
  await scene.quiet();
  assert.deepEqual(trackOf(scene.page.material.track(TRACK)), { clusters: 1, cut: false, detectedLanguage: { code: "fr", name: "French" } });
});

test("lines and the track are one change for the page, and then only what differs (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1, 2, 3));
  await scene.quiet();
  const { changes } = scene.page.material;
  assert.deepEqual(changes.map((facts) => [...facts].sort()), [["cues/1", "cues/2", "cues/3", "track"]]);
  const next = linesOf(1, 2, 4);
  next.set(1, cue(1, { end: 1.7 }));
  scene.says(next, { clusters: 2 });
  await scene.quiet();
  assert.deepEqual(changes.slice(1).map((facts) => [...facts].sort()), [["cues/1", "cues/3", "cues/4", "track"]]);
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [...next]);
  assert.deepEqual(takenBack(scene.page.material.track(TRACK)), [3]);
});

test("a pass that only read a cluster more writes the count and no line (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1));
  await scene.quiet();
  scene.says(linesOf(1), { clusters: 2 });
  await scene.quiet();
  assert.deepEqual(scene.page.material.changes.slice(1), [["track"]]);
  assert.equal(trackOf(scene.page.material.track(TRACK)).clusters, 2);
});

test("a line taken back and found again has its record again (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  for (const numbers of [[1, 2], [1], [1, 2]]) {
    scene.says(linesOf(...numbers));
    await scene.quiet();
    assert.deepEqual([...cuesOf(scene.page.material.track(TRACK)).keys()], numbers);
  }
  assert.equal(scene.storeOf(FILE, TRACK).getRowCount("cues"), 2);
});

// A page that was away.

test("lines found, given their end and taken back while the page is away are on it after it is back (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1, 2, 3));
  await scene.quiet();
  scene.line.end();
  const next = linesOf(1, 2, 4);
  next.set(2, cue(2, { end: 2.9 }));
  scene.says(next, { clusters: 4 });
  await scene.quiet();
  assert.equal(cuesOf(scene.page.material.track(TRACK)).size, 3);
  assert.equal(cuesOf(scene.page.material.track(TRACK)).has(4), false, "it is away");
  scene.page.connect();
  await scene.quiet();
  assertEqualToStore(scene, scene.page);
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [...next]);
});

test("a restarted proxy whose clock is 10 minutes behind has another store with each of its lines once (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1, 2, 3));
  await scene.quiet();
  const before = scene.materials.namesOf(FILE).tracks[TRACK];
  scene.line.end();
  const { materials } = await materialScene(t, { now: () => Date.now() - 600_000 });
  // The new process read the file in another order, and so numbered the lines otherwise.
  const anew = new Map([[1, cue(3)], [2, cue(1)]]);
  materials.cues(FILE, TRACK, change(anew));
  scene.page.connect(materials);
  await scene.quiet();
  assert.notEqual(scene.page.material.names.tracks[TRACK], before);
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [...anew]);
  anew.set(3, cue(2));
  anew.set(1, cue(3, { end: 3.9 }));
  materials.cues(FILE, TRACK, change(anew));
  await scene.quiet();
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [...anew]);
});

test("a forgotten source has no store of its tracks any more, and its next reading makes another (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1, 2));
  await scene.quiet();
  const before = scene.materials.namesOf(FILE).tracks[TRACK];
  scene.materials.forget(FILE.sourceKey);
  await scene.quiet();
  assert.deepEqual(scene.page.material.names, { tracks: {} });
  scene.says(linesOf(1));
  await scene.quiet();
  assert.notEqual(scene.page.material.names.tracks[TRACK], before);
  assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [[1, cue(1)]]);
});

// The bounds of a track.

const cutLines = (scene) => scene.said("[material] cut");

test("of 10 001 lines the 10 000 found first are written, the track says it is cut, and one line says so (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(upTo(MAX_RECORDS));
  await scene.quiet();
  assert.equal(trackOf(scene.page.material.track(TRACK)).cut, false, "as many as there may be are not cut");
  assert.deepEqual(cutLines(scene), []);
  scene.says(upTo(MAX_RECORDS + 1));
  await scene.quiet();
  const shown = cuesOf(scene.page.material.track(TRACK));
  assert.equal(shown.size, MAX_RECORDS);
  assert.equal(shown.has(MAX_RECORDS + 1), false);
  assert.equal(trackOf(scene.page.material.track(TRACK)).cut, true);
  assert.equal(cutLines(scene).length, 1);
  assert.match(cutLines(scene)[0], new RegExp(`^\\[material\\] cut ${LABEL} records=10000 bytes=\\d+ left=1$`));
  assert.deepEqual(scene.said("[sync] left out"), []);

  const next = upTo(MAX_RECORDS + 2);
  next.delete(5);
  next.set(6, cue(6, { end: 6.9 }));
  scene.says(next);
  await scene.quiet();
  assert.deepEqual(takenBack(scene.page.material.track(TRACK)), [5], "a line is taken back from a cut track");
  assert.equal(cuesOf(scene.page.material.track(TRACK)).get(6).end, 6.9);
  assert.equal(cuesOf(scene.page.material.track(TRACK)).size, MAX_RECORDS - 1, "a record taken back is still a record");
  assert.equal(trackOf(scene.page.material.track(TRACK)).cut, true);
  assert.equal(cutLines(scene).length, 1);
  assertEqualToStore(scene, scene.page);
});

test("15 000 lines at once give 10 000 records, and no line of the log for each one left out (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(upTo(MAX_RECORDS + 5_000));
  await scene.quiet();
  assert.equal(cuesOf(scene.page.material.track(TRACK)).size, MAX_RECORDS);
  assert.match(cutLines(scene).join("\n"), /^.* left=5000$/);
  assert.deepEqual(scene.said("[sync] left out"), []);
});

for (const [what, text, isWritten] of [
  ["8 192 bytes", "a".repeat(MAX_TEXT_BYTES), true],
  ["8 193 bytes", "a".repeat(MAX_TEXT_BYTES + 1), false],
  ["8 193 bytes in 4 097 characters", `${"é".repeat(MAX_TEXT_BYTES / 2)}a`, false]
]) {
  test(`a line of ${what} is ${isWritten ? "written" : "left out, and the lines around it are not"} (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await sceneOf(t);
    const lines = linesOf(1, 2, 3);
    lines.set(2, cue(2, { text }));
    scene.says(lines);
    await scene.quiet();
    assert.deepEqual([...cuesOf(scene.page.material.track(TRACK)).keys()], isWritten ? [1, 2, 3] : [1, 3]);
    assert.equal(trackOf(scene.page.material.track(TRACK)).cut, !isWritten);
    assert.equal(cutLines(scene).length, isWritten ? 0 : 1);
    assert.deepEqual(scene.said("[sync] left out"), []);
    // The track stays cut, and what is found next is still written.
    lines.delete(2);
    lines.set(4, cue(4));
    scene.says(lines);
    await scene.quiet();
    assert.equal(cuesOf(scene.page.material.track(TRACK)).has(4), true);
    assert.equal(trackOf(scene.page.material.track(TRACK)).cut, !isWritten);
    assert.equal(cutLines(scene).length, isWritten ? 0 : 1);
  });
}

test("a track that would pass 4 194 304 bytes shows the lines found before that, and those are still changed and taken back (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const long = "a".repeat(8_000);
  const count = Math.ceil(MAX_STORE_BYTES / 8_000) + 50;
  const lines = new Map([...upTo(count)].map(([n, line]) => [n, { ...line, text: long }]));
  scene.says(lines);
  await scene.quiet();
  const shown = cuesOf(scene.page.material.track(TRACK));
  assert.ok(shown.size > 400 && shown.size < count - 40, `${shown.size} lines of ${count}`);
  assert.deepEqual([...shown.keys()], Array.from({ length: shown.size }, (_, at) => at + 1), "those found first, without a gap");
  assert.equal(scene.said("[sync] left out").length, 1, "one line was refused, and no other tried");
  assert.equal(cutLines(scene).length, 1);
  assert.equal(trackOf(scene.page.material.track(TRACK)).cut, true);

  lines.delete(3);
  lines.set(4, { ...lines.get(4), end: 4.9 });
  scene.says(lines);
  await scene.quiet();
  assert.deepEqual(takenBack(scene.page.material.track(TRACK)), [3]);
  assert.equal(cuesOf(scene.page.material.track(TRACK)).get(4).end, 4.9);
  assert.equal(cutLines(scene).length, 1);
});

// Lines that the contract refuses, and lines around the film's beginning (review of 2026-12-30).

const leftOut = (scene) => scene.said("[sync] left out");

test("a line that the contract refuses for its content is left out alone, with its line in the log, and those after it are written (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const lines = upTo(500);
  for (const n of [1, 250]) lines.set(n, cue(n, { end: Number.NaN }));
  scene.says(lines);
  await scene.quiet();
  const shown = cuesOf(scene.page.material.track(TRACK));
  assert.equal(shown.size, 498);
  assert.deepEqual([1, 250].map((n) => shown.has(n)), [false, false]);
  assert.deepEqual(leftOut(scene), [1, 250].map((n) => `[sync] left out type=material.sync fact=cues/${n} reason=schema`));
  assert.match(scene.said("[material] cues").at(-1), / new=498 changed=0 withdrawn=0 records=498 /);
  assert.deepEqual([trackOf(scene.page.material.track(TRACK)).cut, cutLines(scene)], [false, []], "it is not left out for its size");
  const said = scene.lines.length;
  scene.says(lines);
  await scene.quiet();
  assert.equal(scene.lines.length, said, "the next pass, which hands it over again, says and writes nothing");
  scene.says(new Map([...lines, [501, cue(501)]]));
  await scene.quiet();
  assert.equal(cuesOf(scene.page.material.track(TRACK)).has(501), true, "nor does it end what is found next");
  lines.set(1, cue(1));
  scene.says(lines);
  await scene.quiet();
  assert.equal(cuesOf(scene.page.material.track(TRACK)).has(1), true, "and it is written once it holds what it may");
});

for (const [what, over, said] of [
  ["for its content is said once", { end: Number.NaN }, ["schema"]],
  ["for its size", { text: "a".repeat(MAX_TEXT_BYTES + 1) }, ["size", "size"]]
]) {
  test(`a change of a line that is refused ${what} leaves the line as it was, does not cut the track and ends no new line (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await sceneOf(t);
    const lines = linesOf(1, 2);
    scene.says(lines);
    await scene.quiet();
    lines.set(1, cue(1, over));
    for (const n of [3, 4]) {
      lines.set(n, cue(n));
      scene.says(lines);
      await scene.quiet();
    }
    assert.deepEqual([...cuesOf(scene.page.material.track(TRACK))], [1, 2, 3, 4].map((n) => [n, cue(n)]));
    assert.deepEqual([trackOf(scene.page.material.track(TRACK)).cut, cutLines(scene)], [false, []]);
    assert.deepEqual(leftOut(scene), said.map((reason) => `[sync] left out type=material.sync fact=cues/1 reason=${reason}`));
  });
}

test("a line refused for its content does not keep a track from filling, and a full track takes no line after it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const long = "a".repeat(8_000);
  const lines = new Map([...upTo(600)].map(([n, line]) => [n, { ...line, text: long }]));
  lines.set(1, cue(1, { end: Number.NaN }));
  lines.set(601, cue(601));
  scene.says(lines);
  await scene.quiet();
  const shown = [...cuesOf(scene.page.material.track(TRACK)).keys()];
  assert.ok(shown.length > 400 && shown.length < 599, `${shown.length} lines`);
  assert.deepEqual(shown, Array.from({ length: shown.length }, (_, at) => at + 2), "those found first, and no short one after them");
  assert.deepEqual(leftOut(scene).map((line) => line.replace(/^.* reason=/, "")), ["schema", "size"]);
});

/** Lines of the file as its readers state them, each its start, its end and its text, through their owner to a page. */
async function readScene(t) {
  const scene = await sceneOf(t);
  const file = { ...FILE, name: "film.mkv" };
  const track = { trackNumber: 7, declaredIndex: TRACK, codecId: "S_TEXT/UTF8", language: "eng", languageSource: "language" };
  const { trackCues } = await trackCuesOf((...given) => { scene.materials.cues(...given); });
  const reading = trackCues.readingOf(FILE.sourceKey);
  const raw = (lines) => lines.map(([startSeconds, endSeconds, text]) => ({ startSeconds, endSeconds, text }));
  return { ...scene,
    walk: async (lines) => { trackCues.walked(reading, file, track, raw(lines), 1, 1); await scene.quiet(); },
    packets: async (lines) => { trackCues.packets(reading, file, track, raw(lines)); await scene.quiet(); },
    shown: () => [...cuesOf(scene.page.material.track(TRACK)).values()].map(({ start, end, text }) => [start, end, text])
      .sort(([one], [other]) => one - other),
    records: () => scene.storeOf(FILE, TRACK).getRowCount("cues") };
}

for (const order of [["walk", "packets"], ["packets", "walk"]]) {
  test(`${order.join(" before ")}: a line that begins before 0 and ends after it is shown from 0, once, and one that ends at or before 0 is not (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await readScene(t);
    const film = [[-3, -1, "gone"], [-2, 0, "ends at 0"], [-1, 0.001, "just seen"], [-0.04, 1, "begins before"], [0, 1.5, "begins at 0"], [2, 3, "later"]];
    const expected = [[0, 0.001, "just seen"], [0, 1, "begins before"], [0, 1.5, "begins at 0"], [2, 3, "later"]];
    const byTime = (lines) => [...lines].sort(([, one], [, other]) => one - other);
    for (const read of order) {
      await scene[read](film);
      assert.deepEqual(byTime(scene.shown()), expected, `after the ${read}`);
    }
    assert.equal(scene.records(), 4, "no line has a second record");
  });
}

test("a line that begins before 0 without an end is shown from 0 until the next one, and gets the end that the other read states (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await readScene(t);
  await scene.walk([[-0.04, null, "open"], [2, 3, "next"]]);
  assert.deepEqual(scene.shown(), [[0, 2, "open"], [2, 3, "next"]]);
  await scene.packets([[-0.04, 1, "open"]]);
  assert.deepEqual(scene.shown(), [[0, 1, "open"], [2, 3, "next"]]);
  assert.equal(scene.records(), 2);
});

test("of 500 lines the first of which begins before 0 all are shown, and the track is not cut (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await readScene(t);
  await scene.walk(Array.from({ length: 500 }, (_, at) => [at === 0 ? -0.04 : at, at + 0.5, `line ${at}`]));
  assert.equal(scene.shown().length, 500);
  assert.equal(trackOf(scene.page.material.track(TRACK)).cut, false);
  assert.deepEqual([...cutLines(scene), ...leftOut(scene)], []);
});

test("a page that comes to a cut track gets all of it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(upTo(MAX_RECORDS + 1));
  await scene.quiet();
  const other = scene.newPage();
  other.connect();
  await scene.quiet();
  assertEqualToStore(scene, other);
  assert.equal(cuesOf(other.material.track(TRACK)).size, MAX_RECORDS);
});

test("one more line of sixteen times as many takes less than 64 times as long to write (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { materials } = await materialScene(t);
  let runs = 0;
  await assertGrowsInProportion(500, async (size) => {
    const held = upTo(size);
    const more = upTo(size + 1);
    return async () => {
      const file = { ...FILE, fileIndex: runs++ };
      materials.cues(file, TRACK, change(held));
      return () => { materials.cues(file, TRACK, change(more, { clusters: 2 })); };
    };
  });
});

// The log.

test("each change is one line with what was written of it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.says(linesOf(1, 2, 3), { clusters: 3 });
  const next = linesOf(1, 2, 4, 5);
  next.set(1, cue(1, { end: 1.9 }));
  scene.says(next, { clusters: 3, from: "packets" });
  const said = scene.said("[material] cues");
  assert.equal(said.length, 2);
  assert.match(said[0], new RegExp(`^\\[material\\] cues ${LABEL} new=3 changed=0 withdrawn=0 records=3 clusters=3\\S* from=walk$`));
  assert.match(said[1], new RegExp(`^\\[material\\] cues ${LABEL} new=2 changed=1 withdrawn=1 records=\\d clusters=3\\S* from=packets$`));
});

// Over the proxy's own channel.

/** A viewer who has seeked in the file, on a channel, with the answer read. */
async function watching(t) {
  const scene = await intentsScene(t, { material: {} });
  const page = scene.page();
  page.say({ file: FILE, seek: { id: SEEK_A, positionSeconds: 100 } });
  const channel = scene.join(page);
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  return { scene, page, channel };
}
const replicaOf = (page) => page.material.track(TRACK);

test("3 000 lines of 60 characters are on the page whole, for a viewer who was there and for one who comes (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { scene, page } = await watching(t);
  const lines = new Map([...upTo(3_000)].map(([n, line]) => [n, { ...line, text: `${n} `.padEnd(60, "ж") }]));
  scene.materials.cues(FILE, TRACK, change(lines));
  await scene.quiet();
  assert.deepEqual([...cuesOf(replicaOf(page))], [...lines]);
  assert.deepEqual(trackOf(replicaOf(page)), { clusters: 1, cut: false });
  const other = scene.page();
  other.say({ file: FILE, seek: { id: SEEK_B, positionSeconds: 5 } });
  scene.join(other);
  await scene.quiet();
  assert.deepEqual([...cuesOf(replicaOf(other))], [...lines]);
});

for (const [what, lines, shown] of [
  ["10 001 lines", upTo(MAX_RECORDS + 1), MAX_RECORDS],
  ["a line above 8 192 bytes", new Map([[1, cue(1)], [2, cue(2, { text: "a".repeat(MAX_TEXT_BYTES + 1) })], [3, cue(3)]]), 2]
]) {
  test(`after ${what} the next seek of the viewer is adopted on the same connection, and new lines still come (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { scene, page, channel } = await watching(t);
    scene.materials.cues(FILE, TRACK, change(lines));
    await scene.quiet();
    assert.equal(cuesOf(replicaOf(page)).size, shown);
    assert.equal(trackOf(replicaOf(page)).cut, true);
    page.say({ seek: { id: SEEK_B, positionSeconds: 5 } });
    await scene.quiet();
    assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
    assert.equal(channel.isOpen(), true);
    assert.deepEqual(page.lines.filter((line) => line.startsWith("[sync] refused")), []);
    const next = new Map(lines);
    next.set(1, cue(1, { end: 1.9 }));
    scene.materials.cues(FILE, TRACK, change(next, { clusters: 2 }));
    await scene.quiet();
    assert.deepEqual([cuesOf(replicaOf(page)).get(1).end, trackOf(replicaOf(page)).clusters], [1.9, 2]);
  });
}

test("lines that change while every connection of the viewer is closed are on the page after it is back (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { scene, page, channel } = await watching(t);
  scene.materials.cues(FILE, TRACK, change(linesOf(1, 2, 3)));
  await scene.quiet();
  channel.close();
  await scene.quiet();
  const next = linesOf(1, 3, 4);
  next.set(3, cue(3, { end: 3.9 }));
  scene.materials.cues(FILE, TRACK, change(next));
  await scene.quiet();
  assert.equal(cuesOf(replicaOf(page)).has(4), false);
  scene.join(page);
  await scene.quiet();
  assert.deepEqual([...cuesOf(replicaOf(page))], [...next]);
  assert.deepEqual(takenBack(replicaOf(page)), [2]);
});

test("fifty questions of a viewer's page for a track of 3 MB, over a link that takes nothing: two wait, and are answered in their order (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { scene, page } = await watching(t);
  scene.materials.cues(FILE, TRACK, change(new Map([...upTo(3_000)].map(([n, line]) => [n, { ...line, text: `${n} `.padEnd(1_000, "x") }]))));
  const channel = scene.open("proxy", randomUUID(), new HeldDataChannel("proxy"));
  // Another connection of the viewer, on which nothing is read: it is named by its first event.
  channel.message(JSON.stringify(eventOf("viewer.sync", page.source, ["q", 1, ""], { subject: page.store })));
  const texts = async () => {
    for (let before = -1; before !== channel.texts.length + channel.frames.length;) {
      before = channel.texts.length + channel.frames.length;
      channel.drain();
      await scene.quiet();
    }
  };
  await texts();
  channel.texts.length = channel.frames.length = 0;
  channel.hold();
  const subject = scene.materials.namesOf(FILE).tracks[TRACK];
  for (let n = 1; n <= 50; n += 1) channel.message(JSON.stringify(eventOf("material.sync", page.source, [`q${n}`, 4, {}], { subject })));
  await scene.quiet();
  assert.deepEqual([channel.texts.filter((event) => typeOf(event) === "material.sync"), channel.frames], [[], []]);
  await texts();
  const events = [];
  let parts = [];
  for (const frame of channel.frames) {
    parts.push(frame.subarray(2 + frame[1]));
    if ((frame[0] & 1) === 0) continue;
    events.push(JSON.parse(Buffer.concat(parts).toString("utf8")));
    parts = [];
  }
  assert.deepEqual(events.map(({ data }) => data[0]), ["q1", "q2"]);
  assert.equal(scene.said("[sync] left out").length, 48);
});

test("a viewer's page over a link that takes one message at a time has every line, though lines are found meanwhile (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await intentsScene(t, { material: {} });
  const lines = upTo(3_000);
  scene.materials.cues(FILE, TRACK, change(lines));
  const page = scene.page();
  page.say({ file: FILE, seek: { id: SEEK_A, positionSeconds: 100 } });
  const channel = scene.join(page, scene.open("proxy", randomUUID(), new HeldDataChannel("proxy")));
  for (let step = 1; step <= 40; step += 1) {
    await scene.quiet();
    lines.set(3_000 + step, cue(3_000 + step));
    lines.delete(step);
    scene.materials.cues(FILE, TRACK, change(lines, { clusters: 1 + step }));
    channel.drain();
  }
  await scene.quiet();
  while (channel.bufferedAmount() > 0) {
    channel.drain();
    await scene.quiet();
  }
  assert.deepEqual([...cuesOf(replicaOf(page))], [...lines]);
  assert.equal(trackOf(replicaOf(page)).clusters, 41);
});

test("the server hands the lines of the tracks on to the stores of the files (AC 4.1)", () => {
  const server = codeOf(sourceOf("server.js"));
  const [, stores] = /const (\w+) = createMaterialStores\(/.exec(server) ?? [];
  const at = server.indexOf("createTrackCues({");
  assert.ok(at >= 0 && stores, "both owners are made in the server");
  assert.match(server.slice(at, at + 400), new RegExp(`\\b${stores}\\.cues\\b`));
  for (const bound of ["MAX_RECORDS", "MAX_TEXT_BYTES"]) assert.match(server, new RegExp(`\\b${bound}\\b`), "the bounds are those of the contract");
});
