/**
 * @file A viewer's connections and the stores of the file they are in (torrent-tv/meta#574, AC 4.1, OpenSpec change
 * `chapters-store`, `services/viewer/ViewerStores.js`): a store is attached before it is named, the names stand before the
 * answer to the seek, and another file, another page store or a departure lets go of them.
 *
 * Pages and proxy with everything between them real (`support/viewer-intents-scene.js`). No torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { chapterResult } from "../../services/media/container/chapters.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B, SEEK_C } from "./helpers/viewer-seeks.js";
import { FILE, intentsScene } from "./support/viewer-intents-scene.js";
import { recordsOf } from "./support/viewer-page.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 30_000;
const NEXT = { ...FILE, fileIndex: 1 };
const parts = (count) => chapterResult("available", { sections: Array.from({ length: count }, (_, order) =>
  ({ id: `e:${order}`, parentId: null, order, startSeconds: order, endSeconds: null, displayEndSeconds: null, titles: [{ text: `Part ${order}` }], type: "chapter" })) });
const titlesOn = (page) => [...recordsOf(page.material.chapters, "chapters", "chapter").values()].map(({ title }) => title);

const sceneOf = (t, material = {}) => intentsScene(t, { material });

/** A page that has seeked in a file, on a channel, answered. */
async function answered(scene, { file = FILE, viewerId } = {}) {
  const page = scene.page(viewerId);
  page.say({ file, seek: { id: SEEK_A, positionSeconds: 100 } });
  const channel = scene.join(page);
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  return { page, channel };
}
const seeks = (page, id, file = FILE) => page.say({ file, seek: { id, positionSeconds: 5 } });

/** The steps of `written` with one of these names, in their order. */
const stepsOf = (scene, ...names) => scene.written.filter(([what, type]) => names.includes(`${what} ${type}`));

// The names.

test("a seek in a file without a store: the page is told that there is none, before the answer to the seek (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const { page } = await answered(scene);
  assert.deepEqual(page.material.names, { tracks: {} });
  assert.deepEqual(stepsOf(scene, "set viewing.sync").map(([, , , fact]) => fact), ["viewing", "sessions", "material", "seekAnswer"]);
});

test("a seek in a file whose chapters are read: the store is attached, then named, then the seek is answered (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(2));
  const { page } = await answered(scene);
  const { chapters: id } = scene.materials.namesOf(FILE);
  assert.deepEqual(stepsOf(scene, "attach material.sync", "set viewing.sync").map(([what, , , fact]) => (what === "attach" ? what : fact)),
    ["viewing", "sessions", "attach", "material", "seekAnswer"]);
  assert.deepEqual(page.material.names, { chapters: id, tracks: {} });
  assert.deepEqual(titlesOn(page), ["Part 0", "Part 1"]);
});

test("a store made while they watch is attached to each connection of each viewer of the file, then named to them, and to nobody else (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const [one, other, elsewhere] = [await answered(scene), await answered(scene), await answered(scene, { file: NEXT })];
  scene.join(one.page);
  await scene.quiet();
  scene.written.length = 0;
  scene.materials.chapters(FILE, parts(1));
  await scene.quiet();
  assert.deepEqual(stepsOf(scene, "attach material.sync", "set viewing.sync").map(([what, , , fact]) => (what === "attach" ? what : fact)),
    ["attach", "attach", "attach", "material", "material"]);
  assert.deepEqual([one, other, elsewhere].map(({ page }) => titlesOn(page)), [["Part 0"], ["Part 0"], []]);
  assert.deepEqual(elsewhere.page.material.names, { tracks: {} });
});

test("a refused seek in another file leaves the viewer with the stores of the file they are in (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const { page } = await answered(scene);
  t.mock.method(scene.manager.viewerRequests, "adoptSeek", () => { throw new Error("no place"); });
  seeks(page, SEEK_B, NEXT);
  await scene.quiet();
  assert.equal(page.read.seekAnswer.adopted, false);
  scene.materials.chapters(NEXT, parts(3));
  scene.materials.chapters(FILE, parts(1));
  await scene.quiet();
  assert.deepEqual(titlesOn(page), ["Part 0"]);
});

test("a seek in the same file, a report or a pause attaches nothing anew and lets go of nothing (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const { page } = await answered(scene);
  scene.written.length = 0;
  seeks(page, SEEK_B);
  await scene.quiet();
  page.say({ paused: true, report: reportOf(SEEK_B, 6) });
  await scene.quiet();
  assert.deepEqual(stepsOf(scene, "attach material.sync", "detach material.sync"), []);
  assert.deepEqual(titlesOn(page), ["Part 0"]);
});

// Another file.

test("a seek in another file: no connection gets anything more of the first file's stores, and the second's are named (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  scene.materials.chapters(NEXT, parts(3));
  const { page, channel } = await answered(scene);
  const second = scene.join(page);
  await scene.quiet();
  const [before, after] = [FILE, NEXT].map((file) => scene.materials.namesOf(file).chapters);
  seeks(page, SEEK_B, NEXT);
  await scene.quiet();
  assert.deepEqual(page.material.names, { chapters: after, tracks: {} });
  assert.equal(titlesOn(page).length, 3);
  const heard = () => [channel, second].flatMap(({ texts }) => texts).filter(({ subject }) => subject === before).length;
  const count = heard();
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  assert.equal(heard(), count);
  assert.equal(stepsOf(scene, "detach material.sync").filter(([, , id]) => id === before).length, 2);
});

test("each connection of a viewer who moves to another file is attached to its stores, so either may close (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(NEXT, parts(3));
  const { page, channel } = await answered(scene);
  scene.join(page);
  await scene.quiet();
  seeks(page, SEEK_B, NEXT);
  await scene.quiet();
  channel.close();
  await scene.quiet();
  scene.materials.chapters(NEXT, parts(2));
  await scene.quiet();
  assert.equal(titlesOn(page).length, 2);
});

test("the same file number of another source is another file (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  const other = { ...FILE, sourceKey: "torrent:def" };
  scene.materials.chapters(FILE, parts(1));
  const { page } = await answered(scene);
  seeks(page, SEEK_B, other);
  await scene.quiet();
  assert.deepEqual(page.material.names, { tracks: {} });
  scene.materials.chapters(other, parts(2));
  await scene.quiet();
  assert.equal(titlesOn(page).length, 2);
});

test("a page that begins again is let go of from the file's stores until its seek, and has them again after it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const { page } = await answered(scene);
  scene.written.length = 0;
  page.begins();
  page.say({ file: FILE });
  await scene.quiet();
  assert.deepEqual(stepsOf(scene, "attach material.sync", "detach material.sync").map(([what]) => what), ["detach"]);
  assert.deepEqual(stepsOf(scene, "set viewing.sync").map(([, , , fact]) => fact), ["viewing", "sessions"], "nothing is said of a file they have not seeked in");
  seeks(page, SEEK_A);
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  assert.deepEqual(titlesOn(page), ["Part 0", "Part 1"]);
});

// Connections.

test("a second connection of a viewer in a file is attached to its stores before the one that names them, and carries on when the first closes (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const { page, channel } = await answered(scene);
  scene.written.length = 0;
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(stepsOf(scene, "attach material.sync", "attach viewing.sync").map(([, type]) => type), ["material.sync", "viewing.sync"]);
  channel.close();
  await scene.quiet();
  assert.equal(stepsOf(scene, "detach material.sync").length, 1);
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  assert.deepEqual(titlesOn(page), ["Part 0", "Part 1"]);
});

test("chapters read while every connection of the viewer is closed are on the page after it is back (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, chapterResult("pending"));
  const { page, channel } = await answered(scene);
  assert.deepEqual(page.material.chapters.getValue("state"), { state: "pending", complete: false });
  channel.close();
  await scene.quiet();
  assert.deepEqual(scene.gone, [page.viewerId]);
  assert.equal(stepsOf(scene, "detach material.sync").length, 1, "nothing is left attached");
  scene.materials.chapters(FILE, parts(4));
  await scene.quiet();
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(page.material.chapters.getValue("state"), { state: "available", complete: true });
  assert.equal(titlesOn(page).length, 4);
});

test("a viewer let go of while a channel is open is let go of from the file's stores (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const { page } = await answered(scene);
  scene.stores.viewerHasGone(page.viewerId);
  assert.equal(stepsOf(scene, "detach material.sync").length, 1);
});

test("a page that returns to a restarted proxy whose clock is 10 minutes behind has that one's chapters and none of before (AC 4.1)", { timeout: BOUND }, async (t) => {
  const before = await sceneOf(t);
  before.materials.chapters(FILE, parts(5));
  const { page, channel } = await answered(before);
  assert.equal(titlesOn(page).length, 5);
  channel.close();
  await before.quiet();
  const after = await sceneOf(t, { now: () => Date.now() - 600_000 });
  after.join(page);
  await after.quiet();
  assert.deepEqual(page.material.names, { tracks: {} }, "at first the new process has read nothing");
  after.materials.chapters(FILE, parts(2));
  await after.quiet();
  assert.deepEqual(page.material.names, after.materials.namesOf(FILE));
  assert.deepEqual(titlesOn(page), ["Part 0", "Part 1"]);
});

test("a source forgotten under a viewer and read again: the names are the store's, none, and another store's (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const { page } = await answered(scene);
  const before = page.material.names.chapters;
  assert.ok(before);
  scene.materials.forget(FILE.sourceKey);
  await scene.quiet();
  assert.deepEqual(page.material.names, { tracks: {} });
  scene.materials.chapters(FILE, parts(2));
  await scene.quiet();
  assert.notEqual(page.material.names.chapters, before);
  assert.equal(titlesOn(page).length, 2);
});

// Questions of a page.

const askOf = (page, subject, id, type = "material.sync") => eventOf(type, page.source, [id, 1, ""], { subject });
const answersTo = (channel, id) => channel.texts.filter((event) => typeOf(event) === "material.sync" && event.data[0] === id && event.data[1] === 0).length;

test("a question to a store of another file or to an unknown one is not answered and changes nobody's facts (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  scene.materials.chapters(NEXT, parts(1));
  const [one, other] = [await answered(scene), await answered(scene, { file: NEXT })];
  // Another connection of the viewer, on which the check asks in the page's place.
  const channel = scene.open();
  channel.message(JSON.stringify(askOf(one.page, randomUUID(), "hello", "viewing.sync")));
  await scene.quiet();
  scene.written.length = 0;
  for (const [subject, id, expected] of [
    [scene.materials.namesOf(FILE).chapters, "own", 1],
    [scene.materials.namesOf(NEXT).chapters, "another", 0],
    [randomUUID(), "unknown", 0]
  ]) {
    channel.message(JSON.stringify(askOf(one.page, subject, id)));
    await scene.quiet();
    assert.equal(answersTo(channel, id), expected, id);
  }
  assert.deepEqual(scene.written, []);
  assert.deepEqual([one, other].map(({ page }) => titlesOn(page).length), [1, 1]);
  assert.equal(channel.isOpen(), true);
});

test("a question that is the first event of a connection takes the connection in and says nothing of the viewer's file (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  scene.materials.chapters(FILE, parts(1));
  const page = scene.page();
  const channel = scene.open();
  channel.message(JSON.stringify(askOf(page, scene.materials.namesOf(FILE).chapters, "first")));
  await scene.quiet();
  assert.deepEqual([answersTo(channel, "first"), stepsOf(scene, "attach material.sync").length], [0, 0]);
  page.say({ file: FILE, seek: { id: SEEK_C, positionSeconds: 0 } });
  scene.join(page, channel);
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_C, adopted: true });
  assert.deepEqual(titlesOn(page), ["Part 0"]);
});
