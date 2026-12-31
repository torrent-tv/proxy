/**
 * @file What the torrent thread owns and the main thread reads: the files held
 * whole, what they weigh, what the spilled pieces weigh and what the pieces ask
 * of memory. The torrent thread is their only writer, in a replicated store, and
 * the main thread keeps no copy that it changes itself (torrent-tv/meta#574, AC
 * 7; OpenSpec `torrent-facts`).
 *
 * The fault this holds: a file that the torrent thread had removed was still
 * whole on the main thread, which then answered from a file that was gone.
 *
 * The files are real files under the system temp directory, the threads two ends
 * of a `MessageChannel`. No torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

import { createMergeableStore } from "tinybase/min/mergeable-store";
import { createCustomSynchronizer } from "tinybase/min/synchronizers";

import { MAX_WHOLE_FILES_BYTES } from "../../contract/bounds.js";
import { validateFact } from "../../contract/validators.js";
import { CompletedFiles } from "../../services/storage/files/CompletedFiles.js";
import * as stores from "../../services/storage/piece-store/shared-piece-store.js";
import { openCompletedInputFile } from "../../services/torrent/worker/completed-input-file.js";
import { createTorrentFacts } from "../../services/torrent/worker/torrent-facts.js";
import { droppedLines, typeOf } from "./helpers/contract-events.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";
import { spoiledData, threadEvent, threadSample } from "./helpers/inside-events.js";
import { joinedThreads } from "./helpers/joined-threads.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { linesOf, unexpected } from "./helpers/unexpected-error.js";
import { settle, until } from "./helpers/wait.js";

const BOUND = { timeout: 10_000 };
const HASH = "e62576f738aed82a5b68997264e9f8f3590a5b6b";
const SOURCE = { sourceKey: `torrent:${HASH}` };
const BYTES = Buffer.from("0123456789");
const factsIn = (messages) => messages.filter((message) => typeOf(message) === "thread.sync").length;

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "torrent-facts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  return root;
}

/** Whole files on the torrent thread, joined to the main thread as `worker.js` joins them. */
async function wholeFiles(t, { run, options } = {}) {
  const root = await temporary(t);
  let clock = 0;
  let joined = null;
  const files = new CompletedFiles({ root, idleTtlMs: 1_000, now: () => clock, onChange: () => { joined?.facts.changed(); } });
  joined = await joinedThreads(t, { run, options, readings: { wholeFiles: () => files.servable(), wholeFileBytes: () => files.bytes } });
  const keep = (fileIndex, bytes = BYTES) => files.keep({ infoHash: HASH, fileIndex, length: bytes.length, name: `film ${fileIndex}.mkv`, open: () => Readable.from([bytes]) });
  const seen = (fileIndex) => joined.pool.wholeFiles.get(`${HASH}/${fileIndex}`);
  return { ...joined, root, files, keep, seen, pass: (ms) => { clock += ms; } };
}

test("a file kept whole is on the main thread's list with its place, length and name", { ...BOUND }, async (t) => {
  const { keep, seen, pool, root } = await wholeFiles(t);
  assert.equal(seen(2), undefined);
  assert.equal(pool.wholeFileBytes, 0);
  await keep(2);
  await until(() => seen(2) !== undefined, "the file");
  assert.deepEqual(seen(2), { path: path.join(root, HASH, "2"), length: 10, name: "film 2.mkv" });
  assert.equal(pool.wholeFileBytes, 10);
  assert.equal(pool.wholeFiles.get("constructor"), undefined);
});

for (const [why, remove] of [
  ["idle", async ({ files, pass }) => { pass(1_000); await files.expireIdle(); }],
  ["over a smaller allowance", ({ files }) => files.allow(0)],
  ["forgotten with its torrent", ({ files }) => files.forget(HASH)],
  ["removed for a newer one", async ({ files, keep }) => { await files.allow(BYTES.length); await keep(3); }]
]) {
  test(`a file that is ${why} leaves the main thread's list without a question`, { ...BOUND }, async (t) => {
    const side = await wholeFiles(t);
    await side.keep(2);
    await until(() => side.seen(2) !== undefined, "the file");
    const asked = side.sent.length - factsIn(side.sent);
    await remove(side);
    await until(() => side.seen(2) === undefined, "the file to leave the list");
    await until(() => side.pool.wholeFileBytes === side.files.bytes, "the weight");
    assert.equal(side.sent.length - factsIn(side.sent), asked, "the main thread asked nothing");
    assert.equal(side.seen(3) !== undefined, why === "removed for a newer one");
  });
}

test("a file leaves the main thread's list before it leaves the disk, and returns when it could not be removed", { ...BOUND }, async (t) => {
  const { keep, seen, files, root } = await wholeFiles(t);
  await keep(2);
  await until(() => seen(2) !== undefined, "the file");
  const refused = Promise.withResolvers();
  const removal = t.mock.method(fs, "rm", () => refused.promise);
  const allowed = files.allow(0);
  await until(() => seen(2) === undefined, "the file to leave the list");
  assert.deepEqual(await fs.readFile(path.join(root, HASH, "2")), BYTES, "it is still on the disk");
  refused.reject(Object.assign(new Error("busy"), { code: "EBUSY" }));
  await allowed;
  removal.mock.restore();
  await until(() => seen(2) !== undefined, "the file to return");
});

test("a file that is to go once its reader has finished is off the list at once, and its weight when it is gone", { ...BOUND }, async (t) => {
  const { keep, seen, files, pool } = await wholeFiles(t);
  await keep(2);
  await until(() => seen(2) !== undefined, "the file");
  const lease = files.acquire(HASH, 2);
  await files.forget(HASH);
  await until(() => seen(2) === undefined, "the file to leave the list");
  assert.equal(pool.wholeFileBytes, 10, "the reader still holds it");
  await lease.release();
  await until(() => pool.wholeFileBytes === 0, "the weight");
});

/** What an earlier life of the proxy left: the bytes of file 2 of a torrent, and the text of its manifest. */
async function leftOver(root, { bytes = BYTES, manifest, hash = HASH }) {
  await fs.mkdir(path.join(root, hash));
  await fs.writeFile(path.join(root, hash, "2"), bytes);
  if (manifest !== undefined) await fs.writeFile(path.join(root, hash, "manifest.json"), manifest);
}
const OTHER_HASH = "0123456789abcdef0123456789abcdef01234567";
const GOOD_MANIFEST = JSON.stringify({ 2: { length: 10, name: "film 2.mkv" } });

test("files of an earlier life are on the list once they are taken up", { ...BOUND }, async (t) => {
  const { files, seen, root } = await wholeFiles(t);
  await leftOver(root, { manifest: GOOD_MANIFEST });
  assert.equal(await files.adopt(() => null), 1);
  await until(() => seen(2) !== undefined, "the file");
  assert.deepEqual(seen(2), { path: path.join(root, HASH, "2"), length: 10, name: "film 2.mkv" });
});

for (const [what, bytes] of [["empty", Buffer.alloc(0)], ["short", BYTES.subarray(0, 9)], ["longer", Buffer.concat([BYTES, BYTES])]]) {
  test(`a file of an earlier life that is ${what} is no whole file: it is removed with a line, and no other one`, { ...BOUND }, async (t) => {
    const lines = linesOf(t);
    const { root, files, keep, seen, pool } = await wholeFiles(t);
    // As `keep` leaves it, and then the power is cut before the bytes are on the disk.
    const before = new CompletedFiles({ root });
    for (const fileIndex of [2, 3]) await before.keep({ infoHash: HASH, fileIndex, length: 10, name: `film ${fileIndex}.mkv`, open: () => Readable.from([BYTES]) });
    await fs.writeFile(path.join(root, HASH, "2"), bytes);
    assert.equal(await files.adopt(() => null), 1);
    await until(() => seen(3) !== undefined, "the good one");
    await settle(5);
    assert.deepEqual([seen(2), files.peek(HASH, 2), files.bytes, pool.wholeFileBytes], [undefined, null, 10, 10]);
    await assert.rejects(fs.stat(path.join(root, HASH, "2")), { code: "ENOENT" });
    const said = lines.filter((line) => line.startsWith("whole files:") && line.includes(`${HASH}/2`));
    assert.equal(said.length, 1, lines.join("\n"));
    for (const length of [bytes.length, 10]) assert.match(said[0], new RegExp(`\\b${length}\\b`), "both lengths");
    await keep(2);
    await until(() => seen(2)?.length === 10, "the file, once the torrent has brought it again");
  });
}

test("an empty file whose manifest says that it is empty is whole", { ...BOUND }, async (t) => {
  const { root, files } = await wholeFiles(t);
  await leftOver(root, { bytes: Buffer.alloc(0), manifest: JSON.stringify({ 2: { length: 0, name: "film 2.nfo" } }) });
  assert.equal(await files.adopt(() => null), 1);
  assert.equal(files.peek(HASH, 2)?.length, 0);
});

test("a file whose length no manifest says is off the list and stays on the disk", { ...BOUND }, async (t) => {
  const { root } = await wholeFiles(t);
  await leftOver(root, { hash: OTHER_HASH, manifest: GOOD_MANIFEST });
  const name = "film.mkv";
  const entries = [null, 10, "10", [], {}, { name }, ...["10", null, -10, 10.5, [10]].map((length) => ({ length, name }))];
  const wrong = [];
  for (const manifest of [undefined, "", "{", "null", "[]", '[0,0,{"length":10,"name":"film.mkv"}]', "5", '"2"', "{}", JSON.stringify({ 3: { length: 10, name } }), ...entries.map((entry) => JSON.stringify({ 2: entry }))]) {
    await leftOver(root, { manifest });
    const files = new CompletedFiles({ root });
    await files.adopt(() => null);
    const bytes = await fs.readFile(path.join(root, HASH, "2"), "utf8").catch(({ code }) => code);
    const found = [files.peek(HASH, 2), ...files.servable().keys(), bytes];
    if (JSON.stringify(found) !== JSON.stringify([null, `${OTHER_HASH}/2`, String(BYTES)])) wrong.push(`${manifest ?? "no manifest"}: ${JSON.stringify(found)}`);
    await fs.rm(path.join(root, HASH), { recursive: true, force: true });
  }
  t.assert.deepEqual(wrong, []);
});

test("a wrong entry of a manifest is wrong for its own file alone", { ...BOUND }, async (t) => {
  for (const wrong of [null, { length: -1, name: "film.mkv" }]) {
    const { root, files } = await wholeFiles(t);
    await leftOver(root, { manifest: JSON.stringify({ 1: wrong, 2: { length: 10, name: "film 2.mkv" } }) });
    assert.equal(await files.adopt(() => null), 1, JSON.stringify(wrong));
  }
});

test("a name that is no text does not keep the other files of an earlier life from the list", { ...BOUND }, async (t) => {
  const { root, files } = await wholeFiles(t);
  await leftOver(root, { manifest: JSON.stringify({ 2: { length: 10, name: { toString: 1 } } }) });
  await leftOver(root, { hash: OTHER_HASH, manifest: GOOD_MANIFEST });
  await files.adopt(() => null);
  assert.equal(files.peek(OTHER_HASH, 2)?.name, "film 2.mkv");
  for (const { name } of files.servable().values()) assert.equal(typeof name, "string");
});

test("a file without a manifest is on the list once its torrent says the same length, and in the next life by itself", { ...BOUND }, async (t) => {
  const { root, files, seen, pool } = await wholeFiles(t);
  await leftOver(root, {});
  await leftOver(root, { hash: OTHER_HASH, manifest: GOOD_MANIFEST });
  await files.adopt(() => null);
  await until(() => pool.wholeFileBytes === 20, "the weight of both", { limitMs: 2_000 });
  const lease = files.acquire(OTHER_HASH, 2);
  const asked = [];
  assert.equal(await files.adopt((infoHash, fileIndex) => { asked.push(fileIndex); return infoHash === HASH ? 10 : null; }), 1, "the one that was not on it");
  assert.deepEqual(asked, [2, 2], "by its number");
  await until(() => seen(2) !== undefined, "the file", { limitMs: 2_000 });
  assert.equal(seen(2).length, 10);
  assert.equal(files.bytes, 20);
  await lease.release();
  assert.notEqual(files.peek(OTHER_HASH, 2), null);
  const next = new CompletedFiles({ root });
  assert.equal(await next.adopt(() => null), 2);
});

test("a file without a manifest whose torrent says another length is removed", { ...BOUND }, async (t) => {
  const { root, files, seen } = await wholeFiles(t);
  await leftOver(root, {});
  await files.adopt(() => null);
  assert.equal(await files.adopt(() => 11), 0);
  assert.equal(seen(2), undefined);
  await assert.rejects(fs.stat(path.join(root, HASH, "2")), { code: "ENOENT" });
});

test("a file without a manifest gives way to the one that is kept from the torrent", { ...BOUND }, async (t) => {
  const { root, files, keep, seen } = await wholeFiles(t);
  await leftOver(root, { bytes: Buffer.from("abc") });
  await files.adopt(() => null);
  assert.notEqual(await keep(2), null);
  await until(() => seen(2)?.length === 10, "the file", { limitMs: 2_000 });
  assert.deepEqual(await fs.readFile(seen(2).path), BYTES);
});

/** Whether file `fileIndex` of a torrent is on the disk. */
const isOnDisk = (root, fileIndex, hash = HASH) => fs.stat(path.join(root, hash, String(fileIndex))).then(() => true, () => false);

test("a file whose length is not confirmed weighs as a listed one, and nothing says that it is held", { ...BOUND }, async (t) => {
  const { root, files, seen, pool, keep } = await wholeFiles(t);
  await leftOver(root, { bytes: Buffer.from("abc") });
  await files.adopt(() => null);
  await until(() => pool.wholeFileBytes === 3, "the weight", { limitMs: 2_000 });
  assert.deepEqual([files.bytes, files.find(HASH, 2), files.acquire(HASH, 2), files.heldByTorrent().get(HASH), seen(2)], [3, null, null, undefined, undefined]);
  await keep(2);
  assert.equal(files.bytes, 10, "the one that is kept in its place weighs alone");
  await files.forget(HASH);
  assert.equal(files.bytes, 0);
});

test("a file whose length is not confirmed goes after the idle time from the start, whoever asks for it", { ...BOUND }, async (t) => {
  const { root, files, pass, pool } = await wholeFiles(t);
  pass(5_000);
  await leftOver(root, {});
  await files.adopt(() => null);
  pass(999);
  files.find(HASH, 2);
  files.acquire(HASH, 2);
  await files.adopt(() => null);
  assert.deepEqual(await files.expireIdle(), { bytes: 10, removed: 0 });
  pass(1);
  assert.deepEqual(await files.expireIdle(), { bytes: 0, removed: 1 });
  await until(() => pool.wholeFileBytes === 0, "the weight", { limitMs: 2_000 });
  await assert.rejects(fs.stat(path.join(root, HASH)), { code: "ENOENT" }, "nothing of its torrent is left");
});

test("the idle time of a file begins anew when its torrent confirms its length", { ...BOUND }, async (t) => {
  const { root, files, pass } = await wholeFiles(t);
  await leftOver(root, {});
  await files.adopt(() => null);
  pass(900);
  await files.adopt(() => 10);
  pass(999);
  assert.deepEqual(await files.expireIdle(), { bytes: 10, removed: 0 });
  assert.notEqual(files.peek(HASH, 2), null);
  pass(1);
  assert.deepEqual(await files.expireIdle(), { bytes: 0, removed: 1 });
  assert.equal(await isOnDisk(root, 2), false);
});

test("a file whose length is not confirmed goes before the listed ones when room is needed", { ...BOUND }, async (t) => {
  for (const [need, hash] of [["a smaller allowance", HASH], ["a newer file", HASH], ["a smaller allowance", OTHER_HASH], ["a newer file", OTHER_HASH]]) {
    // The directory of either torrent may be the first that is read at the start.
    const { root, files, keep } = await wholeFiles(t);
    const listed = hash === HASH ? OTHER_HASH : HASH;
    await leftOver(root, { hash });
    await leftOver(root, { hash: listed, manifest: GOOD_MANIFEST });
    await files.adopt(() => null);
    await files.allow(20);
    assert.equal(await isOnDisk(root, 2, hash), true, `${need}: there is room for both`);
    if (need === "a newer file") assert.notEqual(await keep(3), null, "it takes the place");
    else assert.deepEqual(await files.allow(10), { bytes: 10, removed: 1 });
    assert.deepEqual([await isOnDisk(root, 2, hash), await isOnDisk(root, 2, listed)], [false, true], need);
    assert.notEqual(files.peek(listed, 2), null);
    assert.equal(files.bytes, need === "a newer file" ? 20 : 10);
  }
});

test("what whole files weigh is what is on the disk when a listed one goes and one beside it is not confirmed", { ...BOUND }, async (t) => {
  const { root, files } = await wholeFiles(t);
  await leftOver(root, { manifest: JSON.stringify({ 3: { length: 10, name: "film 3.mkv" } }) });
  await fs.writeFile(path.join(root, HASH, "3"), BYTES);
  await files.adopt(() => null);
  await fs.rm(path.join(root, HASH, "3"));
  await files.acquire(HASH, 3).release({ isGone: true });
  assert.equal(files.peek(HASH, 3), null);
  assert.equal(files.bytes, await isOnDisk(root, 2) ? 10 : 0);
});

const aboutFile = (lines, fileIndex = 2) => lines.filter((line) => line.startsWith("whole files:") && line.includes(`${HASH}/${fileIndex}`));

test("a listed file whose torrent says another length than its manifest leaves the list and the disk", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { root, files, seen, pool, keep } = await wholeFiles(t);
  for (const hash of [HASH, OTHER_HASH]) await leftOver(root, { hash, manifest: GOOD_MANIFEST });
  assert.equal(await files.adopt(() => null), 2);
  await until(() => seen(2) !== undefined, "the file");
  assert.equal(await files.adopt((infoHash) => (infoHash === HASH ? 12 : null)), 0);
  await until(() => seen(2) === undefined && pool.wholeFileBytes === 10, "the file to leave the list", { limitMs: 2_000 });
  assert.equal(await isOnDisk(root, 2), false);
  assert.notEqual(files.peek(OTHER_HASH, 2), null, "the one of the torrent that said nothing stays");
  assert.equal(aboutFile(lines).length, 1, lines.join("\n"));
  for (const length of [10, 12]) assert.match(aboutFile(lines)[0], new RegExp(`\\b${length}\\b`), "both lengths");
  assert.equal((await keep(2, Buffer.from("0123456789ab")))?.length, 12, "it is kept again at its length");
});

test("a listed file of another length than its torrent's is off the list while two responses read it, and goes after the second", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { root, files, seen, keep } = await wholeFiles(t);
  await leftOver(root, { manifest: GOOD_MANIFEST });
  await files.adopt(() => null);
  await until(() => seen(2) !== undefined, "the file");
  const [first, second] = [files.acquire(HASH, 2), files.acquire(HASH, 2)];
  for (let time = 1; time <= 2; time += 1) assert.equal(await files.adopt(() => 12), 0);
  await until(() => seen(2) === undefined, "the file to leave the list", { limitMs: 2_000 });
  assert.deepEqual([files.bytes, await isOnDisk(root, 2)], [10, true]);
  assert.equal(await files.adopt(() => 10), 0, "no other word brings it back");
  assert.equal(files.peek(HASH, 2), null);
  assert.equal((await first.release()).bytes, 10);
  assert.equal(await isOnDisk(root, 2), true, "the second reads on");
  assert.equal(await keep(2, Buffer.from("0123456789ab")), null, "no other is kept over one that is read");
  await second.release();
  assert.deepEqual([files.bytes, await isOnDisk(root, 2), aboutFile(lines).length], [0, false, 1]);
  assert.equal((await keep(2, Buffer.from("0123456789ab")))?.length, 12, "it is kept again at its length");
});

test("a listed file of another length than the one it is to be kept at gives way to that one", { ...BOUND }, async (t) => {
  linesOf(t);
  const { files, keep, seen } = await wholeFiles(t);
  await keep(2);
  const longer = Buffer.from("0123456789ab");
  assert.equal((await keep(2, longer))?.length, 12);
  await until(() => seen(2)?.length === 12, "the file", { limitMs: 2_000 });
  assert.deepEqual(await fs.readFile(seen(2).path), longer);
  assert.equal(files.bytes, 12);
});

test("the torrent's word counts before the manifest's when a file is taken up", { ...BOUND }, async (t) => {
  linesOf(t);
  for (const [stated, isTaken] of [[12, 0], [10, 1]]) {
    const { root, files } = await wholeFiles(t);
    await leftOver(root, { manifest: JSON.stringify({ 2: { length: 22 - stated, name: "film.mkv" } }) });
    assert.equal(await files.adopt(() => stated), isTaken);
    assert.equal(await isOnDisk(root, 2), isTaken === 1);
  }
});

test("a manifest of more than 256 000 bytes is not read, and its files wait for their torrent", { ...BOUND }, async (t) => {
  for (const [bytes, isRead] of [[256_000, 1], [256_001, 0]]) {
    const { root, files } = await wholeFiles(t);
    await leftOver(root, { manifest: GOOD_MANIFEST.padEnd(bytes) });
    assert.equal(await files.adopt(() => null), isRead, `${bytes} bytes`);
    assert.deepEqual([files.peek(HASH, 2) !== null, files.bytes, await isOnDisk(root, 2)], [isRead === 1, 10, true]);
    assert.equal(await files.adopt(() => 10), 1 - isRead);
  }
});

test("a file that waits for its torrent waits in the next life too, whatever is kept beside it", { ...BOUND }, async (t) => {
  const { root, files, keep } = await wholeFiles(t);
  await leftOver(root, {});
  await files.adopt(() => null);
  await keep(3);
  const next = new CompletedFiles({ root });
  assert.equal(await next.adopt(() => null), 1);
  assert.deepEqual([next.peek(HASH, 2), next.peek(HASH, 3)?.name, next.bytes], [null, "film 3.mkv", 20]);
});

test("only a file named as `keep` names it is taken up", { ...BOUND }, async (t) => {
  const { root, files } = await wholeFiles(t);
  const names = ["02", "2x", "2.5", "2.mkv", "-2", "9007199254740993", "x"];
  await leftOver(root, { manifest: JSON.stringify(Object.fromEntries(["2", ...names].map((name) => [name, { length: 10, name }]))) });
  for (const name of names) await fs.writeFile(path.join(root, HASH, name), BYTES);
  await fs.mkdir(path.join(root, HASH, "4"));
  assert.equal(await files.adopt(() => null), 1);
  assert.deepEqual([[...files.servable()].map(([key, file]) => [key, file.path]), files.bytes], [[[`${HASH}/2`, path.join(root, HASH, "2")]], 10]);
});

test("a name of the manifest that is no text, or no text that another thread can read, is the file's number", { ...BOUND }, async (t) => {
  for (const [name, expected] of [[7, "2"], [undefined, "2"], ["\ud800", "2"], ["film.mkv", "film.mkv"]]) {
    const { root, files } = await wholeFiles(t);
    await leftOver(root, { manifest: JSON.stringify({ 2: { length: 10, name } }) });
    await files.adopt(() => null);
    assert.equal(files.peek(HASH, 2)?.name, expected);
  }
});

/** The name `keep` gives to file 3 of the torrent, and the operations on its directory that a check holds. */
function heldDirectory(t, root, isBeforeItsFile) {
  const directory = path.join(root, HASH);
  const [letRemove, removed, made, named] = Array.from({ length: 4 }, () => Promise.withResolvers());
  const { rm, mkdir, open, rename } = fs;
  let isAsked = false;
  let isRemoving = false;
  t.mock.method(fs, "rm", async (place, ...rest) => {
    if (place !== directory) return rm(place, ...rest);
    isRemoving = true;
    await letRemove.promise;
    await rm(place, ...rest);
    removed.resolve();
  });
  t.mock.method(fs, "mkdir", async (...given) => { isAsked = true; await mkdir(...given); made.resolve(); });
  t.mock.method(fs, "open", async (...given) => { if (isBeforeItsFile) await removed.promise; return open(...given); });
  t.mock.method(fs, "rename", async (...given) => { await rename(...given); if (path.basename(given[1]) === "3") named.resolve(); });
  return { isRemoving: () => isRemoving, letRemove: letRemove.resolve, isAsked: () => isAsked, reached: isBeforeItsFile ? made.promise : named.promise };
}

for (const [way, prepare] of [
  ["its torrent says another length", async ({ files, keep }) => { await keep(2); return () => files.adopt((_hash, fileIndex) => (fileIndex === 2 ? 12 : null)); }],
  ["its last reader has ended", async ({ files, keep }) => {
    await keep(2);
    const lease = files.acquire(HASH, 2);
    await files.adopt(() => 12);
    return () => lease.release();
  }],
  ["the start finds it cut short", async ({ root }) => {
    await leftOver(root, { bytes: BYTES.subarray(4), manifest: GOOD_MANIFEST });
    const next = new CompletedFiles({ root });
    return { files: next, begin: () => next.adopt(() => null) };
  }]
]) for (const isBeforeItsFile of [true, false]) {
  test(`a file that is kept while the last one of its torrent goes because ${way} stays: the directory goes ${isBeforeItsFile ? "before its file is there" : "after it has its name"}`, { ...BOUND }, async (t) => {
    linesOf(t);
    const side = await wholeFiles(t);
    // A new life for the start: `adopt` reads the directory once.
    if (way !== "the start finds it cut short") await side.files.adopt(() => null);
    const prepared = await prepare(side);
    const { files, begin } = typeof prepared === "function" ? { files: side.files, begin: prepared } : prepared;
    const held = heldDirectory(t, side.root, isBeforeItsFile);
    const going = begin();
    await until(held.isRemoving, "the directory to go", { limitMs: 2_000 });
    const keeping = files.keep({ infoHash: HASH, fileIndex: 3, length: 10, name: "film 3.mkv", open: () => Readable.from([BYTES]) });
    // One that does not wait for the removal has asked for its directory by now; it is let on to where the removal hurts.
    await settle(2);
    if (held.isAsked()) await held.reached;
    held.letRemove();
    assert.notEqual(await keeping, null, "it is kept");
    await going;
    assert.deepEqual([[...files.servable().keys()], await isOnDisk(side.root, 3), files.bytes], [[`${HASH}/3`], true, 10]);
  });
}

test("the start is done when the directory of a torrent with no file left has gone", { ...BOUND }, async (t) => {
  linesOf(t);
  const { root, files } = await wholeFiles(t);
  await leftOver(root, { bytes: BYTES.subarray(4), manifest: GOOD_MANIFEST });
  const held = heldDirectory(t, root, false);
  let isDone = false;
  const adopting = files.adopt(() => null).then(() => { isDone = true; });
  await until(held.isRemoving, "the directory to go", { limitMs: 2_000 });
  await settle(2);
  assert.equal(isDone, false);
  held.letRemove();
  await adopting;
  assert.deepEqual(await fs.readdir(root), []);
});

test("a reader's release and the removal after it end while another file is being kept", { ...BOUND }, async (t) => {
  linesOf(t);
  const { root, files, keep, seen } = await wholeFiles(t);
  await files.adopt(() => null);
  await keep(2);
  const more = Promise.withResolvers();
  const begun = Promise.withResolvers();
  const keeping = files.keep({ infoHash: HASH, fileIndex: 3, length: 10, name: "film 3.mkv", open: () => Readable.from((async function* () { yield BYTES.subarray(0, 4); begun.resolve(); await more.promise; yield BYTES.subarray(4); })()) });
  await begun.promise;
  assert.deepEqual(await files.acquire(HASH, 2).release(), { bytes: 10, removed: 0 });
  const lease = files.acquire(HASH, 2);
  await files.adopt((_hash, fileIndex) => (fileIndex === 2 ? 12 : null));
  assert.deepEqual(await lease.release(), { bytes: 0, removed: 0 });
  assert.equal(await isOnDisk(root, 2), false);
  more.resolve();
  assert.notEqual(await keeping, null);
  await until(() => seen(3) !== undefined, "the file", { limitMs: 2_000 });
  assert.equal(await isOnDisk(root, 3), true);
});

test("while a file is being removed no length confirms it, and another file of a wrong length is off the list before its turn", { ...BOUND }, async (t) => {
  linesOf(t);
  const { root, files, seen } = await wholeFiles(t);
  await leftOver(root, {});
  for (const name of ["3", "4"]) await fs.writeFile(path.join(root, HASH, name), BYTES);
  await files.adopt(() => null);
  const { rm } = fs;
  const [letRemove, begun] = [Promise.withResolvers(), Promise.withResolvers()];
  t.mock.method(fs, "rm", async (place, ...rest) => {
    if (path.dirname(place) !== path.join(root, HASH)) return rm(place, ...rest);
    begun.resolve();
    await letRemove.promise;
    return rm(place, ...rest);
  });
  const trimmed = files.allow(0);
  await begun.promise;
  assert.equal(await files.adopt(() => 10), 2, "the two that are not being removed");
  await until(() => seen(3) && seen(4), "both", { limitMs: 2_000 });
  const wrong = files.adopt(() => 12);
  await until(() => seen(3) === undefined, "the file to leave the list", { limitMs: 2_000 });
  assert.notEqual(seen(4), undefined, "its turn has not come");
  letRemove.resolve();
  // File 4 has gone by the time that its length is compared.
  assert.equal(await wrong, 0);
  await trimmed;
  assert.deepEqual([[...files.servable()], files.bytes, await isOnDisk(root, 3)], [[], 0, false]);
});

test("a length that comes while the files of an earlier life are still being read is compared with them", { ...BOUND }, async (t) => {
  const { root, files } = await wholeFiles(t);
  await leftOver(root, {});
  assert.deepEqual(await Promise.all([files.adopt(() => null), files.adopt(() => 10)]), [0, 1]);
});

for (const isWritten of [true, false]) {
  test(`a file that is ${isWritten ? "kept" : "being kept"} while an earlier life's one of its name is looked at is the one on the list`, { ...BOUND }, async (t) => {
    const { root, files, seen } = await wholeFiles(t);
    await leftOver(root, { bytes: Buffer.from("abc") });
    const [looking, letLook, begun, more] = Array.from({ length: 4 }, () => Promise.withResolvers());
    const { stat } = fs;
    t.mock.method(fs, "stat", async (place, ...rest) => {
      if (path.basename(place) !== "2") return stat(place, ...rest);
      looking.resolve();
      await letLook.promise;
      return stat(place, ...rest);
    });
    const adopting = files.adopt(() => null);
    await looking.promise;
    const keeping = files.keep({ infoHash: HASH, fileIndex: 2, length: 10, name: "film 2.mkv", open: () => Readable.from((async function* () { begun.resolve(); await more.promise; yield BYTES; })()) });
    await begun.promise;
    if (isWritten) { more.resolve(); await keeping; }
    letLook.resolve();
    assert.equal(await adopting, 0);
    more.resolve();
    assert.notEqual(await keeping, null);
    await until(() => seen(2)?.length === 10, "the file", { limitMs: 2_000 });
    assert.deepEqual([files.bytes, seen(2).name], [10, "film 2.mkv"]);
  });
}

test("a lease is given back once, and what goes with it is counted", { ...BOUND }, async (t) => {
  const { files, keep } = await wholeFiles(t);
  await keep(2);
  const [first, second] = [files.acquire(HASH, 2), files.acquire(HASH, 2)];
  await files.allow(0);
  for (let time = 1; time <= 2; time += 1) assert.deepEqual(await first.release(), { bytes: 10, removed: 0 }, "the second still reads it");
  assert.deepEqual(await second.release(), { bytes: 0, removed: 1 }, "it did not fit any more");
});

test("the descriptor of a file of another length, or whose length cannot be read, is closed before the file is let go", { ...BOUND }, async (t) => {
  for (const [stat, isGone] of [[async () => ({ size: 9 }), true], [async () => { throw Object.assign(new Error("i/o error"), { code: "EIO" }); }, false]]) {
    const done = [];
    const opening = t.mock.method(fs, "open", async () => ({ stat, close: async () => { await settle(); done.push("closed"); } }));
    syncBuiltinESMExports();
    try {
      assert.equal(await openCompletedInputFile({ path: "/nowhere", length: 10 }, async (why) => { done.push(why); }), null);
    } finally { opening.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(done, ["closed", { isGone }]);
  }
});

test("two readers that find a file gone are one removal and one line", { ...BOUND }, async (t) => {
  const { files, seen, removals } = await leasedFiles(t);
  const [first, second] = [files.acquire(HASH, 2), files.acquire(HASH, 2)];
  await fs.rm(seen(2).path);
  const counted = await Promise.all([first, second].map((lease) => lease.release({ isGone: true })));
  assert.equal(counted[0].removed + counted[1].removed, 1);
  assert.equal(removals().length, 1);
});

test("a directory with a line break in its name is one line of the log", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { root, files } = await wholeFiles(t);
  const hash = "forged\nline";
  await leftOver(root, { hash, bytes: Buffer.from("abc"), manifest: GOOD_MANIFEST });
  await fs.writeFile(path.join(root, hash, "3"), BYTES);
  await fs.writeFile(path.join(root, hash, "manifest.json"), JSON.stringify({ 2: { length: 10 }, 3: { length: 10 } }));
  await files.adopt(() => null);
  const lease = files.acquire(hash, 3);
  await fs.rm(path.join(root, hash, "3"));
  await lease.release({ isGone: true });
  const said = lines.filter((line) => line.startsWith("whole files:"));
  assert.equal(said.length, 2, lines.join("\n"));
  for (const line of said) assert.doesNotMatch(line, /\n/);
});

/** What `keep` does with its files, in order; `flush` is done in place of the flush. */
function keepingOf(t, flush = (sync) => sync()) {
  const done = [];
  const { open, rename } = fs;
  t.mock.method(fs, "open", async (...given) => {
    const handle = await open(...given);
    const { write } = handle;
    handle.write = async (...bytes) => { done.push("write"); return write.apply(handle, bytes); };
    for (const name of ["sync", "datasync"]) {
      const sync = handle[name].bind(handle);
      handle[name] = async () => { done.push("flush"); await flush(sync); await settle(2); done.push("flushed"); };
    }
    return handle;
  });
  t.mock.method(fs, "rename", async (...given) => { done.push("rename"); return rename(...given); });
  return done;
}

test("a file is flushed to the disk after its last byte and before it has its name", { ...BOUND }, async (t) => {
  const { files } = await wholeFiles(t);
  const done = keepingOf(t);
  await files.keep({ infoHash: HASH, fileIndex: 2, length: 10, name: "film.mkv", open: () => Readable.from([BYTES.subarray(0, 4), BYTES.subarray(4)]) });
  assert.deepEqual(done, ["write", "write", "flush", "flushed", "rename"]);
});

test("a file that cannot be flushed is not kept and leaves nothing on the disk", { ...BOUND }, async (t) => {
  const { root, files, keep } = await wholeFiles(t);
  let isRefused = true;
  const done = keepingOf(t, async (sync) => { if (isRefused) throw Object.assign(new Error("i/o error"), { code: "EIO" }); await sync(); });
  assert.equal(await keep(2), null);
  assert.deepEqual([done.includes("rename"), files.peek(HASH, 2), files.bytes], [false, null, 0]);
  assert.deepEqual(await fs.readdir(root), [], "neither its name nor a part of it");
  isRefused = false;
  assert.notEqual(await keep(2), null, "the next time is a new one");
});

test("a held file answers for itself, whatever letters the hash has, and one that is not held is not asked for", { ...BOUND }, async (t) => {
  const { keep, seen, pool, sent } = await wholeFiles(t);
  await keep(2);
  await until(() => seen(2) !== undefined, "the file");
  await settle(5);
  const before = sent.length;
  for (const sourceKey of [SOURCE.sourceKey, `torrent:${HASH.toUpperCase()}`]) {
    assert.deepEqual(await pool.heldRangesOf({ sourceKey }, 2), [[0, 9]]);
    assert.equal(String(await pool.readHeldOf({ sourceKey }, 2, 2, 5)), "2345");
  }
  assert.equal(await pool.acquireWholeFile({ ...SOURCE, fileIndex: 3 }), null);
  assert.equal(sent.length, before, "nothing is asked");
});

test("the main thread can look a file up and cannot change the list", { ...BOUND }, async (t) => {
  const { keep, seen, pool } = await wholeFiles(t);
  await keep(2);
  await until(() => seen(2) !== undefined, "the file");
  const { wholeFiles: list } = pool;
  for (const name of ["set", "delete", "clear"]) assert.equal(list[name], undefined, name);
  try { list.get = () => undefined; } catch { /* frozen */ }
  try { pool.wholeFileBytes = 7; } catch { /* no setter */ }
  await settle(2);
  assert.notEqual(seen(2), undefined);
  assert.equal(pool.wholeFileBytes, 10);
});

/** A file on the list that is as good as gone from the disk, and a torrent thread that has its pieces. */
async function goneFile(t, spoil = (place) => fs.rm(place)) {
  const lines = linesOf(t);
  const asked = [];
  const side = await wholeFiles(t, { run: ({ type, data }) => {
    asked.push(type);
    if (type === "thread.read-held") return { bytes: new Uint8Array(BYTES.subarray(data.start, data.end + 1)) };
    if (type === "thread.read-held-ranges") return { buffers: data.ranges.map(([start, end]) => new Uint8Array(BYTES.subarray(start, end + 1))) };
    return type === "thread.acquire-whole-file" ? null : true;
  } });
  await side.keep(2);
  await until(() => side.seen(2) !== undefined, "the file");
  await spoil(side.seen(2).path);
  return { ...side, asked, lines };
}

for (const [what, spoil, why] of [["has just gone", undefined, /\(ENOENT\)/], ["was cut short", (place) => fs.truncate(place, 4), /\(it does not have these bytes\)/]]) {
  test(`bytes of a file that ${what} are read from the torrent, in the same call`, { ...BOUND }, async (t) => {
    const { pool, asked, lines } = await goneFile(t, spoil);
    assert.equal(String(await pool.readHeldOf(SOURCE, 2, 2, 5)), "2345");
    assert.deepEqual((await pool.readHeldRangesOf(SOURCE, 2, [[0, 1], [8, 9]], 4)).map(String), ["01", "89"]);
    assert.deepEqual(asked, ["thread.read-held", "thread.read-held-ranges"]);
    const said = lines.filter((line) => line.startsWith('whole files: "film 2.mkv" could not be read'));
    assert.equal(said.length, 2, lines.join("\n"));
    for (const line of said) assert.match(line, why);
  });
}

test("a file that is gone when it is asked for is no whole file, and the list stays the torrent thread's", { ...BOUND }, async (t) => {
  const { pool, asked, seen } = await goneFile(t);
  assert.equal(await pool.acquireWholeFile({ ...SOURCE, fileIndex: 2 }), null);
  assert.deepEqual(asked, ["thread.acquire-whole-file"]);
  assert.notEqual(seen(2), undefined, "only its owner takes it off");
});

/**
 * A torrent thread that gives leases of its files as `worker.js` does. `released`: what each release of the main thread
 * said beside the file it is of. `removals()`: the lines of the log about the file that went. `questions()`: the questions of the main thread, by their kind.
 */
async function leasedFiles(t) {
  const lines = linesOf(t);
  const leases = new Map();
  const released = [];
  const asked = [];
  const side = await wholeFiles(t, { run: async ({ id, type, data }) => {
    asked.push(type);
    if (type === "thread.acquire-whole-file") {
      const lease = side.files.acquire(HASH, data.fileIndex);
      if (!lease) return null;
      leases.set(id, lease);
      return { token: id, path: lease.path, length: lease.length, name: lease.name };
    }
    if (type === "thread.release-whole-file") {
      const { token, ...rest } = data;
      released.push(rest);
      await leases.get(token)?.release(rest);
      return true;
    }
    if (type === "thread.held-ranges") return { ranges: side.files.peek(HASH, data.fileIndex) ? [[0, 9]] : [] };
    return { bytes: null };
  } });
  await side.keep(2);
  await until(() => side.seen(2) !== undefined, "the file");
  const removals = () => lines.filter((line) => line.startsWith("whole files:") && line.includes(`${HASH}/2`));
  return { ...side, released, removals, questions: () => asked.splice(0), acquire: () => side.pool.acquireWholeFile({ ...SOURCE, fileIndex: 2 }) };
}

/** What makes a listed file as good as gone, and the length that is left of it. */
const SPOILT = [
  ["something else deleted", (place) => fs.rm(place), null],
  ["was emptied", (place) => fs.truncate(place, 0), 0],
  ["was cut short", (place) => fs.truncate(place, 9), 9],
  ["became longer", (place) => fs.appendFile(place, BYTES), 20]
];

for (const [what, spoil, left] of SPOILT) {
  test(`a file that ${what} leaves the list with the first read that finds it so`, { ...BOUND }, async (t) => {
    const { root, files, seen, pool, keep, acquire, released, removals, questions } = await leasedFiles(t);
    await spoil(seen(2).path);
    for (let fragment = 1; fragment <= 5; fragment += 1) assert.equal(await acquire(), null);
    assert.deepEqual(released, [{ isGone: true }]);
    assert.deepEqual(questions(), ["thread.acquire-whole-file", "thread.release-whole-file"], "the next fragments ask nothing");
    assert.deepEqual([seen(2), files.peek(HASH, 2), pool.wholeFileBytes], [undefined, null, 0]);
    assert.equal(await isOnDisk(root, 2), false, "what is left of it is removed");
    assert.equal(removals().length, 1, "one line");
    if (left === null) assert.doesNotMatch(removals()[0], /\bnull\b/);
    else for (const length of [left, 10]) assert.match(removals()[0], new RegExp(`\\b${length}\\b`), "both lengths");
    assert.deepEqual(await pool.heldRangesOf(SOURCE, 2), [], "and nothing says that it is held");
    assert.equal(await pool.readHeldOf(SOURCE, 2, 0, 9), null);
    assert.notEqual(await keep(2), null);
    await until(() => seen(2) !== undefined, "the file, once the torrent has brought it again");
    assert.deepEqual(await fs.readFile(seen(2).path), BYTES);
  });

  test(`a file that ${what} while another response reads it is off the list at once, and its weight when that one ends`, { ...BOUND }, async (t) => {
    const { root, seen, pool, acquire, files } = await leasedFiles(t);
    const reading = await acquire();
    await spoil(seen(2).path);
    assert.equal(await acquire(), null);
    await until(() => seen(2) === undefined, "the file to leave the list", { limitMs: 2_000 });
    assert.equal(files.bytes, 10);
    if (left !== 0) assert.equal(Buffer.concat(await reading.stream(2, 5, () => {}).toArray()).toString(), "2345", "it reads on");
    await reading.release();
    await until(() => pool.wholeFileBytes === 0, "the weight", { limitMs: 2_000 });
    assert.equal(await isOnDisk(root, 2), false);
  });
}

for (const [why, spoil] of [
  ["no descriptor is free", (t) => {
    const refusal = t.mock.method(fs, "open", async () => { throw Object.assign(new Error("too many open files"), { code: "EMFILE" }); });
    syncBuiltinESMExports();
    return () => { refusal.mock.restore(); syncBuiltinESMExports(); };
  }],
  ["its length cannot be read", (t) => {
    const refusal = t.mock.method(fs, "open", async () => ({ stat: async () => { throw Object.assign(new Error("i/o error"), { code: "EIO" }); }, close: async () => {} }));
    syncBuiltinESMExports();
    return () => { refusal.mock.restore(); syncBuiltinESMExports(); };
  }],
  ["its name leads in a circle", async (_t, place) => {
    await fs.rename(place, `${place}.aside`);
    await fs.symlink(place, place);
    return async () => { await fs.rm(place); await fs.rename(`${place}.aside`, place); };
  }]
]) {
  test(`a file that cannot be opened because ${why} stays on the list`, { ...BOUND }, async (t) => {
    const { seen, pool, acquire, released } = await leasedFiles(t);
    const restore = await spoil(t, seen(2).path);
    try {
      assert.equal(await acquire(), null);
    } finally { await restore(); }
    await settle(5);
    assert.deepEqual(released, [{}]);
    assert.notEqual(seen(2), undefined);
    assert.deepEqual(await pool.heldRangesOf(SOURCE, 2), [[0, 9]]);
    const file = await acquire();
    assert.equal(file?.length, 10, "and is read again");
    await file.release();
  });
}

for (const [what, spoil] of SPOILT) {
  test(`the torrent thread looks itself at a file that ${what}`, { ...BOUND }, async (t) => {
    const { files, seen } = await leasedFiles(t);
    assert.equal((await files.acquire(HASH, 2).release({ isGone: true })).removed, 0);
    assert.notEqual(files.peek(HASH, 2), null, "it is there");
    const looks = ["stat", "lstat", "access", "open"].map((name) => t.mock.method(fs, name, async () => { throw Object.assign(new Error("i/o error"), { code: "EIO" }); }));
    assert.equal((await files.acquire(HASH, 2).release({ isGone: true })).removed, 0);
    for (const look of looks) look.mock.restore();
    assert.notEqual(files.peek(HASH, 2), null, "that nobody can say is not that it is gone");
    await fs.writeFile(seen(2).path, Buffer.alloc(10));
    assert.equal((await files.acquire(HASH, 2).release({ isGone: true })).removed, 0);
    assert.notEqual(files.peek(HASH, 2), null, "a file of the recorded length stays");
    await spoil(seen(2).path);
    assert.equal((await files.acquire(HASH, 2).release()).removed, 0);
    assert.notEqual(files.peek(HASH, 2), null, "nobody said that it is gone");
    assert.equal((await files.acquire(HASH, 2).release({ isGone: true })).removed, 1, "so that the viewers are told what this proxy holds");
    assert.equal(files.peek(HASH, 2), null);
  });
}

test("an answer never comes before the facts that changed before it", { ...BOUND }, async (t) => {
  const now = { spilled: 5, claim: { held: 6, wanted: 7 }, whole: 8 };
  let facts;
  const joined = await joinedThreads(t, {
    readings: { spilledBytes: () => now.spilled, memoryClaim: () => now.claim, wholeFileBytes: () => now.whole },
    run: ({ data: { bytes } }) => { Object.assign(now, { spilled: bytes, claim: { held: bytes, wanted: bytes + 1 }, whole: bytes }); facts.changed(); return true; }
  });
  ({ facts } = joined);
  const { pool } = joined;
  await until(() => pool.spilledBytes === 5, "the first facts");
  assert.deepEqual([pool.memoryClaim, pool.wholeFileBytes], [{ held: 6, wanted: 7 }, 8]);
  await pool.allowSpillBytes(100);
  assert.equal(pool.spilledBytes, 100);
  await pool.allowMemoryBytes(200);
  assert.deepEqual(pool.memoryClaim, { held: 200, wanted: 201 });
  await pool.allowWholeFileBytes(300);
  assert.equal(pool.wholeFileBytes, 300);
});

test("what is told to go by the facts is told after them", { ...BOUND }, async (t) => {
  let spilled = 0;
  const { pool, facts, responder, said } = await joinedThreads(t, { readings: { spilledBytes: () => spilled } });
  await until(() => factsIn(said) > 1, "the first synchronization");
  await settle(10);
  for (const [kind, data, about] of [
    ["result", { result: true }, { causationid: randomUUID() }], ["error", { error: "gone" }, { causationid: randomUUID() }],
    ["file-complete", { ...SOURCE, fileIndex: 2 }], ["holdings-changed", {}]
  ]) {
    const before = said.length;
    spilled += 1;
    facts.changed();
    responder.say(`thread.${kind}`, data, about);
    await settle();
    assert.deepEqual(said.slice(before).map(typeOf), ["thread.sync", `thread.${kind}`]);
    await until(() => pool.spilledBytes === spilled, "the number");
    assert.equal(said.length, before + 2, `${kind}: and not once more at the end of the turn`);
  }
});

/** The torrent thread with one number, and the files the main thread was told of with the number that it had then. */
async function announcing(t, options) {
  const told = [];
  let spilled = 0;
  const side = await joinedThreads(t, {
    ...options, readings: { spilledBytes: () => spilled },
    options: { onPiecesArrived: ({ fileIndexes: [fileIndex] }) => { told.push([fileIndex, side.pool.spilledBytes]); } }
  });
  await until(() => factsIn(side.said) > 1, "the first synchronization");
  await settle(10);
  const change = () => { spilled += 1; side.facts.changed(); return spilled; };
  const announce = () => { side.responder.say("thread.file-complete", { ...SOURCE, fileIndex: change() }); };
  return { ...side, told, change, announce, spilled: () => spilled };
}
/** Between two changes of one turn: more microtasks than the library needs to send one (`tinybase` 10.1.0). */
const DISTANCES = Array.from({ length: 16 }, (_, distance) => distance);

for (const count of [2, 3, 7]) {
  test(`${count} changes of one turn, each announced: no announcement comes before its change, at any distance`, { ...BOUND }, async (t) => {
    const { told, announce, spilled, said } = await announcing(t);
    for (const distance of DISTANCES) {
      const first = spilled() + 1;
      const before = said.length;
      for (let at = 0; at < count; at += 1) {
        announce();
        for (let turn = 0; turn < distance; turn += 1) await null;
      }
      await settle();
      const announced = said.slice(before).filter((message) => typeOf(message) === "thread.file-complete").map(({ data }) => data.fileIndex);
      assert.deepEqual(announced, Array.from({ length: count }, (_, at) => first + at), `distance ${distance}: each in its turn of the event loop and in order`);
      await until(() => told.at(-1)?.[0] === spilled(), "the last announcement", { limitMs: 2_000 });
      assert.deepEqual(told.splice(0).filter(([fileIndex, known]) => known < fileIndex), [], `distance ${distance}: told of a change that is not there`);
    }
  });
}

test("answers to questions that waited for one thing never come before what each of them changed", { ...BOUND }, async (t) => {
  const now = { spill: 0, memory: 0, whole: 0 };
  let facts;
  let begun = 0;
  let distance = 0;
  let all = Promise.withResolvers();
  const joined = await joinedThreads(t, {
    readings: { spilledBytes: () => now.spill, memoryClaim: () => ({ held: now.memory, wanted: 0 }), wholeFileBytes: () => now.whole },
    run: async ({ type, data: { bytes } }) => {
      const place = begun % 3;
      begun += 1;
      if (place === 2) all.resolve();
      await all.promise;
      // The next change comes this many microtasks after the last: before its answer, with it or after it.
      for (let turn = 0; turn < place * distance; turn += 1) await null;
      now[type.slice("thread.".length).split("-")[0]] = bytes;
      facts.changed();
      return true;
    }
  });
  ({ facts } = joined);
  const { pool } = joined;
  await settle(10);
  for (distance of DISTANCES) {
    const bytes = distance + 1;
    all = Promise.withResolvers();
    assert.deepEqual(await Promise.all([
      pool.allowSpillBytes(bytes).then(() => pool.spilledBytes), pool.allowWholeFileBytes(bytes).then(() => pool.wholeFileBytes),
      pool.allowMemoryBytes(bytes).then(() => pool.memoryClaim.held)
    ]), [bytes, bytes, bytes], `distance ${distance}`);
  }
});

test("what waits for the facts keeps its order, and a fragment does not wait", { ...BOUND }, async (t) => {
  linesOf(t);
  const { responder, change, announce, said } = await announcing(t);
  const before = said.length;
  announce();
  change();
  const kinds = ["result", "source-forgotten", "file-complete", "pieces-changed", "error", "holdings-changed"];
  for (const kind of kinds) {
    const { data, causationid } = threadSample(kind);
    responder.say(`thread.${kind}`, data, { causationid });
  }
  const { data, causationid } = threadSample("fragment");
  responder.say("thread.fragment", data, { causationid });
  assert.equal(typeOf(said.at(-1)), "thread.fragment", "it is posted in the call");
  await settle();
  const order = said.slice(before).map(typeOf).filter((type) => type !== "thread.sync" && type !== "thread.fragment");
  assert.deepEqual(order, ["file-complete", ...kinds].map((kind) => `thread.${kind}`));
});

test("nothing waits when no fact does", { ...BOUND }, async (t) => {
  const { responder, announce, said } = await announcing(t);
  const isPostedInTheCall = (what) => {
    const before = said.length;
    responder.say("thread.holdings-changed");
    assert.deepEqual(said.slice(before).map(typeOf), ["thread.holdings-changed"], what);
  };
  isPostedInTheCall("before any change");
  for (let at = 0; at < 3; at += 1) announce();
  await settle();
  isPostedInTheCall("after what waited is gone");
});

for (const [which, isRefused] of [["the first", 1], ["the second", 2], ["every", 0]]) {
  test(`${which} message of the facts that the port does not take keeps no announcement`, { ...BOUND }, async (t) => {
    linesOf(t);
    let isRefusing = false;
    let facts = 0;
    const { announce, said, responder } = await announcing(t, { refuses: (message) => {
      if (!isRefusing || typeOf(message) !== "thread.sync") return false;
      facts += 1;
      return isRefused === 0 || facts === isRefused;
    } });
    isRefusing = true;
    const before = said.length;
    for (let at = 0; at < 3; at += 1) announce();
    await settle(2);
    assert.ok(facts >= isRefused && facts > 0);
    assert.deepEqual(said.slice(before).filter((message) => typeOf(message) === "thread.file-complete").map(({ data }) => data.fileIndex), [1, 2, 3]);
    assert.deepEqual(said.slice(before).map(typeOf).filter((type) => type === "thread.error"), [], "no question is told of it");
    responder.say("thread.holdings-changed");
    assert.equal(typeOf(said.at(-1)), "thread.holdings-changed", "nothing waits for it later");
  });
}

test("a message that waited and that the port does not take is one line, and those behind it are sent", { ...BOUND }, async (t) => {
  linesOf(t);
  let refused = 0;
  const { announce, said, warned } = await announcing(t, { refuses: ({ data }) => {
    if (data.fileIndex !== 2) return false;
    refused += 1;
    throw unexpected();
  } });
  for (let at = 0; at < 4; at += 1) announce();
  await settle(2);
  assert.equal(refused, 1);
  assert.deepEqual(said.filter((message) => typeOf(message) === "thread.file-complete").map(({ data }) => data.fileIndex), [1, 3, 4]);
  assert.equal(said.filter((message) => typeOf(message) === "thread.error").length, 0);
  const lines = warned.filter((line) => line.includes("fixture"));
  assert.equal(lines.length, 1, warned.join("\n"));
  assert.doesNotMatch(lines[0], /\n/);
});

test("the memory of an answer that waits goes with it, and is not copied", { ...BOUND }, async (t) => {
  let spilled = 0;
  let facts;
  const read = [];
  const joined = await joinedThreads(t, { readings: { spilledBytes: () => spilled }, run: async () => {
    await settle();
    const bytes = new Uint8Array(BYTES);
    read.push(bytes);
    for (let change = 1; change <= 2; change += 1) { spilled += 1; facts.changed(); facts.flush(); }
    return { bytes };
  } });
  ({ facts } = joined);
  await settle(10);
  assert.equal(String(await joined.pool.readHeldOf(SOURCE, 2, 0, 9)), String(BYTES));
  assert.deepEqual(read.map((bytes) => bytes.byteLength), [0]);
});

test("`flush` says that facts wait for as long as they do", { ...BOUND }, async () => {
  let spilled = 0;
  const sent = [];
  const facts = createTorrentFacts({
    readings: { wholeFiles: () => new Map(), wholeFileBytes: () => 0, spilledBytes: () => spilled, memoryClaim: () => ({ held: 0, wanted: 0 }) },
    send: (message) => { sent.push(message); }, log: () => {}
  });
  await settle(2);
  assert.equal(facts.flush(), null);
  const before = sent.length;
  const change = () => { spilled += 1; facts.changed(); return facts.flush(); };
  change();
  const waits = change();
  assert.deepEqual([sent.length - before, waits === null, facts.flush() === null], [1, false, false], "the second waits, also for who changed nothing");
  await waits;
  assert.deepEqual([sent.length - before, facts.flush()], [2, null]);
});

test("an answer that waits for the facts and cannot be sent ends its question with an error", { ...BOUND }, async (t) => {
  linesOf(t);
  let spilled = 0;
  let facts;
  const joined = await joinedThreads(t, { readings: { spilledBytes: () => spilled }, run: async () => { spilled += 1; facts.changed(); return { bytes: () => {} }; } });
  ({ facts } = joined);
  await settle(10);
  const answers = await Promise.allSettled([1, 2, 3].map(() => joined.pool.readHeldOf(SOURCE, 2, 0, 3)));
  assert.deepEqual(answers.map(({ status }) => status), ["rejected", "rejected", "rejected"]);
  assert.equal(joined.said.filter((message) => typeOf(message) === "thread.error").length, 3);
});

test("a file is on the list when the main thread is told that it is complete", { ...BOUND }, async (t) => {
  const told = Promise.withResolvers();
  const side = await wholeFiles(t, { options: { onPiecesArrived: (event) => { told.resolve({ event, file: side.seen(2) }); } } });
  await side.keep(2);
  side.responder.say("thread.file-complete", { ...SOURCE, fileIndex: 2 });
  const { event, file } = await told.promise;
  assert.deepEqual(event, { ...SOURCE, fileIndexes: [2], reason: "file-complete" });
  assert.equal(file?.length, 10);
});

test("a number is fresh when it changes, many changes of one turn are one message, and what did not change is none", { ...BOUND }, async (t) => {
  let spilled = 0;
  const { pool, facts, said, sent } = await joinedThreads(t, { readings: { spilledBytes: () => spilled, wholeFileBytes: () => 2 * spilled, memoryClaim: () => ({ held: spilled, wanted: 7 }) } });
  await until(() => factsIn(said) > 1, "the first synchronization");
  await settle(10);
  const [before, asked] = [said.length, sent.length];
  for (let change = 1; change <= 100; change += 1) { spilled = change; facts.changed(); }
  await settle(2);
  assert.equal(said.length - before, 1, "at the end of the turn, by no timer");
  await until(() => pool.spilledBytes === 100, "the number");
  facts.changed();
  await settle(5);
  assert.deepEqual([pool.wholeFileBytes, pool.memoryClaim], [200, { held: 100, wanted: 7 }]);
  assert.deepEqual([said.length - before, sent.length - asked], [1, 0], "of all the facts that changed");
});

test("each half of the claim on memory is said when it alone changes", { ...BOUND }, async (t) => {
  let claim = { held: 1, wanted: 2 };
  const { pool, facts } = await joinedThreads(t, { readings: { memoryClaim: () => claim } });
  for (claim of [{ held: 1, wanted: 2 }, { held: 3, wanted: 2 }, { held: 3, wanted: 4 }]) {
    facts.changed();
    await until(() => pool.memoryClaim.held === claim.held && pool.memoryClaim.wanted === claim.wanted, JSON.stringify(claim), { limitMs: 2_000 });
  }
});

test("a file that takes the place of another in one turn is on the list, under a key of its own or the same", { ...BOUND }, async (t) => {
  const file = (name, length) => ({ path: `/tmp/${name}`, length, name });
  let files = new Map([[`${HASH}/1`, file("one", 1)]]);
  const { pool, facts } = await joinedThreads(t, { readings: { wholeFiles: () => files } });
  const seen = (index) => pool.wholeFiles.get(`${HASH}/${index}`);
  await until(() => seen(1) !== undefined, "the first");
  files = new Map([[`${HASH}/2`, file("two", 2)]]);
  facts.changed();
  await until(() => seen(2) !== undefined, "the second", { limitMs: 2_000 });
  assert.equal(seen(1), undefined);
  files = new Map([[`${HASH}/2`, file("two again", 3)]]);
  facts.changed();
  await until(() => seen(2).length === 3, "the one of the same key", { limitMs: 2_000 });
});

/** What the text of the list weighs as the store sends it: JSON text inside JSON text. */
const listBytes = (files) => Buffer.byteLength(JSON.stringify(JSON.stringify(Object.fromEntries(files)))) - 2;

test("the list is as long as its bound allows, without a gap, and a file that is wanted comes onto it", { ...BOUND }, async (t) => {
  const entry = (index, letters) => [`${HASH}/${index}`, { path: `/tmp/${index}`, length: 1, name: `"${"\u20ac".repeat(letters)}"` }];
  // Wanted longest ago: a small file, then one that does not fit, then those that do.
  let files = new Map([entry(0, 1), entry(1, 40_000), ...Array.from({ length: 1_500 }, (_, index) => entry(index + 2, 50))]);
  const { pool, facts, warned, said } = await joinedThreads(t, { readings: { wholeFiles: () => files } });
  const listed = () => [...files].filter(([key]) => pool.wholeFiles.get(key) !== undefined);
  await until(() => listed().length > 0, "the list");
  const kept = listed();
  assert.deepEqual(kept.map(([key]) => key), [...files.keys()].slice(-kept.length), "the most recently wanted, all of them");
  assert.ok(listBytes(kept) <= MAX_WHOLE_FILES_BYTES, `${listBytes(kept)} bytes`);
  assert.ok(listBytes([...files].slice(-kept.length - 1)) >= MAX_WHOLE_FILES_BYTES, "and there is no place for the next");
  await settle(10);
  // The newest is wanted again after another one of the list: the list is the same.
  const before = said.length;
  files = new Map([...[...files].slice(0, -2), [...files].at(-1), [...files].at(-2)]);
  facts.changed();
  await settle(10);
  assert.equal(said.length, before, "the same files are not sent again");
  const [small, ...others] = files;
  files = new Map([...others, small]);
  facts.changed();
  await until(() => pool.wholeFiles.get(small[0]) !== undefined, "the file that is wanted now", { limitMs: 2_000 });
  assert.equal(warned.filter((line) => line.includes("left out")).length, 1, "as many are left out as before");
});

test("the torrent thread counts what it says of its facts, and begins anew with each report", { ...BOUND }, async (t) => {
  let spilled = 0;
  const { pool, facts, said } = await joinedThreads(t, { readings: { spilledBytes: () => spilled } });
  await until(() => factsIn(said) > 1, "the first synchronization");
  await settle(10);
  const bytesOf = (messages) => messages.reduce((sum, { data }) => sum + Buffer.byteLength(JSON.stringify(data)), 0);
  assert.equal(facts.report(), `[sync] sent type=thread.sync messages=${said.length} bytes=${bytesOf(said)}`, "the start as well");
  assert.equal(facts.report(), null, "nothing was said since");
  const before = said.length;
  for (spilled of [1, 20, 300]) {
    facts.changed();
    await until(() => pool.spilledBytes === spilled, "the number");
  }
  assert.equal(facts.report(), `[sync] sent type=thread.sync messages=3 bytes=${bytesOf(said.slice(before))}`);
  assert.equal(facts.report(), null);
});

test("more files than one message takes: the most recently wanted are on the list, one line says so, and the numbers go on", { ...BOUND }, async (t) => {
  // The marks that JSON escapes twice on the way, and letters of three bytes.
  const file = (index) => ({ path: `/tmp/torrent-tv-files/${HASH}/${index}`, length: 1, name: `"\\"${"\u20ac".repeat(50)}` });
  const files = new Map(Array.from({ length: 3_000 }, (_, index) => [`${HASH}/${index}`, file(index)]));
  let spilled = 0;
  const { pool, facts, warned } = await joinedThreads(t, { readings: { wholeFiles: () => files, spilledBytes: () => spilled } });
  const seen = (index) => pool.wholeFiles.get(`${HASH}/${index}`);
  await until(() => seen(2_999) !== undefined, "the list");
  const first = Array.from(files.keys()).findIndex((key) => pool.wholeFiles.get(key) !== undefined);
  assert.ok(first > 0 && 3_000 - first >= 400, `the list begins at ${first}`);
  for (let index = first; index < 3_000; index += 1) assert.notEqual(seen(index), undefined);
  spilled = 7;
  facts.changed();
  await until(() => pool.spilledBytes === 7, "the number");
  assert.equal(warned.filter((line) => line.includes("left out")).length, 1, warned.join("\n"));
  assert.ok(warned.some((line) => line.includes(`files=${first} of=3000`)), warned.join("\n"));
  files.clear();
  facts.changed();
  await until(() => seen(2_999) === undefined, "the empty list");
});

/**
 * A main thread whose torrent thread writes one number as a text beside a good list: a store of TinyBase itself, which
 * refuses nothing.
 */
async function wrongFacts(spilledBytes = "5") {
  const subject = "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6";
  const store = createMergeableStore(subject);
  store.setValues({ wholeFiles: { [`${HASH}/2`]: { path: "/gone", length: 10, name: "film.mkv" } }, spilledBytes });
  let told = 0;
  const { worker, pool, sent } = await fakePool(() => {}, { onHoldingsChanged: () => { told += 1; } });
  let take;
  const post = worker.postMessage;
  worker.postMessage = (message) => {
    post(message);
    if (typeOf(message) === "thread.sync") setImmediate(() => take("other", ...message.data));
  };
  const synchronizer = createCustomSynchronizer(store, (_to, requestId, message, body) => {
    setImmediate(() => { worker.emit("message", threadEvent("sync", [requestId, message, body], { subject })); });
  }, (receive) => { take = receive; }, () => {}, 1);
  await synchronizer.startAutoSave();
  return { pool, worker, sent, store, told: () => told, end: () => synchronizer.destroy() };
}

test("a fact of another form ends the list and nothing else: the files are read from the torrent", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { pool, worker, sent, told, end } = await wrongFacts();
  const refused = () => lines.some((line) => /^\[sync\] refused type=thread\.sync .*fact=spilledBytes reason=schema$/.test(line));
  await until(refused, "the refusal", { limitMs: 2_000 });
  await end();
  assert.equal(pool.wholeFiles.get(`${HASH}/2`), undefined);
  assert.equal(pool.spilledBytes, 0);
  worker.emit("message", threadEvent("holdings-changed", {}));
  assert.equal(told(), 1, "every other message is still taken");
  void pool.readHeldOf(SOURCE, 2, 0, 3).catch(() => {});
  assert.equal(typeOf(sent.at(-1)), "thread.read-held");
});

test("a fact of another form ends a list that the main thread already has", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { pool, store, end } = await wrongFacts(5);
  await until(() => pool.wholeFiles.get(`${HASH}/2`) !== undefined && pool.spilledBytes === 5, "the good facts", { limitMs: 2_000 });
  store.setValue("spilledBytes", "6");
  await until(() => lines.some((line) => line.startsWith("[sync] refused type=thread.sync ")), "the refusal", { limitMs: 2_000 });
  await end();
  assert.equal(pool.wholeFiles.get(`${HASH}/2`), undefined);
  assert.equal(pool.spilledBytes, 0);
});

test("each fact has one form, and a wrong field of it is refused at that field", () => {
  const facts = {
    wholeFiles: { [`${HASH}/2`]: { path: "/tmp/2", length: 10, name: "film.mkv" } },
    wholeFileBytes: 10, spilledBytes: 0, memoryClaim: { held: 1, wanted: 2 }
  };
  const place = `/data/${HASH}~12`;
  for (const [fact, value] of Object.entries(facts)) {
    assert.equal(validateFact("thread.sync", fact, value), null, fact);
    if (typeof value === "number") {
      for (const wrong of ["5", -1, 0.5, 2 ** 53, null, {}]) assert.equal(validateFact("thread.sync", fact, wrong)?.path, "", `${fact}: ${wrong}`);
      continue;
    }
    for (const { what, path: pointer, data } of spoiledData({ data: fact === "wholeFiles" ? value[`${HASH}/2`] : value })) {
      const wrong = fact === "wholeFiles" ? { [`${HASH}/2`]: data } : data;
      const at = pointer.replace("/data", fact === "wholeFiles" ? place.slice("/data".length) : "");
      assert.equal(validateFact("thread.sync", fact, wrong)?.path, at, `${fact}: ${what}`);
    }
  }
  assert.equal(validateFact("thread.sync", "wholeFiles", {}), null, "no file");
  assert.equal(validateFact("thread.sync", "wholeFiles", [])?.path, "");
  assert.equal(validateFact("thread.sync", "heldBytes", 1)?.keyword, "additionalProperties", "there is no other");
});

test("a message of the store in a wrong form is one line on each side and is answered to nobody", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { pool, responder, said, warned } = await joinedThreads(t, { readings: { spilledBytes: () => 5 } });
  await until(() => pool.spilledBytes === 5, "the first facts");
  await settle(5);
  const before = said.length;
  await responder.receive(threadEvent("sync", { a: 1 }, { source: "/threads/main", subject: "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6" }));
  assert.deepEqual([said.length, droppedLines(warned).length], [before, 1]);
  await responder.receive(threadEvent("sync", ["a", 1, ""], { source: "/threads/main" }));
  assert.deepEqual([said.length, droppedLines(warned).length], [before, 2], "without the name of a store");
  await responder.receive(threadEvent("sync", ["a", 1, ""], { source: "/threads/main", subject: "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6", causationid: randomUUID() }));
  assert.deepEqual([said.length, droppedLines(warned).length], [before, 3], "as an answer to something");
  responder.say("thread.sync", { a: 1 }, { subject: "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6" });
  await until(() => droppedLines(lines).length === 1, "the line");
  assert.equal(pool.spilledBytes, 5, "and the facts stay");
});

test("nothing that the main thread sends changes a fact of the torrent thread", { ...BOUND }, async (t) => {
  linesOf(t);
  let spilled = 5;
  const { pool, facts, said } = await joinedThreads(t, { readings: { spilledBytes: () => spilled } });
  await until(() => pool.spilledBytes === 5, "the first facts");
  const { subject } = said.find((message) => typeOf(message) === "thread.sync");
  facts.receive({ type: "thread.sync", source: "/threads/main", subject, data: ["aaaa", 3, [[{}], [{ spilledBytes: [9, "Zzzzzzzzzzzzzzzz"] }], 1]] });
  await settle(5);
  assert.equal(pool.spilledBytes, 5);
  spilled = 6;
  facts.changed();
  await until(() => pool.spilledBytes === 6, "the owner's next number");
});

test("whatever changes what the piece stores hold, ask or have spilled is said in the turn in which it changes", { ...BOUND }, async (t) => {
  const PIECE = 1_024;
  const directory = await temporary(t);
  // Each look at the clock is a millisecond later, so that a write has a duration.
  let clock = Date.now();
  t.mock.method(Date, "now", () => { clock += 1; return clock; });
  const numbers = () => JSON.stringify([stores.memoryClaim(), stores.spilledBytes()]);
  let isSaid = false;
  t.after(stores.onStoresChanged(() => { isSaid = true; }));
  // At the end of each turn, as `torrent-facts.js` reads them: numbers that are new were said.
  let known = numbers();
  let during = "";
  const met = new Set();
  const unsaid = new Set();
  const look = () => {
    const now = numbers();
    if (now !== known) (isSaid ? met : unsaid).add(during);
    known = now;
    isSaid = false;
  };
  let isOver = false;
  t.after(() => { isOver = true; });
  setImmediate(function turn() { look(); if (!isOver) setImmediate(turn); });
  const step = async (what, act, isDone = () => true) => {
    await settle(2);
    during = what;
    await act();
    await until(isDone, what);
    await settle(2);
  };
  const make = (name) => new stores.SharedPieceStore(PIECE, { length: PIECE * 64, memoryBytes: PIECE * 4, path: path.join(directory, name), name });
  const put = (store, index) => new Promise((resolve, reject) => { store.put(index, Buffer.alloc(PIECE, index), (error) => (error ? reject(error) : resolve())); });
  let first;
  let second;
  let letGo;
  await step("a new store", () => { first = make("first"); });
  await step("a piece", () => put(first, 0));
  await step("a spill", () => Promise.all(Array.from({ length: 11 }, (_, index) => put(first, index + 1))), () => first.spilledBytes > 0);
  await step("a spilled piece that is read again", () => {
    const spilled = Array.from({ length: 12 }, (_, index) => index).find((index) => first.locationOf(index) === "disk");
    return first.reside(spilled);
  });
  // The room for what comes in while a piece is written follows from the rate; the piece itself goes straight to disk.
  first.protectRange("one", 30, 33);
  await step("a piece after a long pause", async () => { clock += 5_000; await put(first, 12); });
  first.releaseProtection("one");
  await step("two read windows", () => { first.protectRange("one", 0, 9); first.protectRange("other", 20, 29); });
  await step("the end of one of them", () => { first.releaseProtection("other"); });
  await step("its end", () => { first.releaseProtection("one"); });
  await step("held pieces", () => { for (let index = 0; index < 40; index += 1) first.pin(index); });
  await step("their release", () => { for (let index = 0; index < 40; index += 1) first.unpin(index); });
  await step("pieces held at once", () => { letGo = first.holdAvailable(Array.from({ length: 12 }, (_, index) => index)); });
  await step("their release at once", () => { letGo(); });
  await step("a smaller share of memory", () => { first.reviseGrowthCeiling(2 * PIECE); });
  await step("another store", async () => { second = make("second"); for (let index = 0; index < 12; index += 1) await put(second, index); }, () => second.spilledBytes > 0);
  assert.equal(stores.spilledBytes(), first.spilledBytes + second.spilledBytes);
  await step("a smaller share of the disk", () => { first.reviseSpillCeiling(PIECE); }, () => first.spilledBytes <= PIECE);
  await step("the end of a store", () => new Promise((resolve) => { second.close(resolve); }));
  await step("a store that is removed", () => new Promise((resolve) => { first.destroy(resolve); }));
  assert.deepEqual([...unsaid], [], "changed and was not said");
  assert.equal(numbers(), JSON.stringify([{ held: 0, wanted: 0 }, 0]));
  for (const what of ["a new store", "a piece", "a spill", "a spilled piece that is read again", "a piece after a long pause", "two read windows", "the end of one of them", "held pieces", "their release", "pieces held at once", "their release at once", "a smaller share of memory", "another store",
    "a smaller share of the disk", "the end of a store", "a store that is removed"]) assert.ok(met.has(what), `${what} changes the numbers: ${[...met]}`);
});

test("the files that can be served are listed from the one that was wanted longest ago", { ...BOUND }, async (t) => {
  const { files, keep } = await wholeFiles(t);
  for (const index of [1, 2, 3]) await keep(index);
  files.find(HASH, 1);
  files.peek(HASH, 2);
  assert.deepEqual([...files.servable().keys()], [2, 3, 1].map((index) => `${HASH}/${index}`));
  const lease = files.acquire(HASH, 3);
  await files.forget(HASH);
  assert.deepEqual([...files.servable()], [], "none that is to go");
  await lease.release();
});

test("the torrent thread's own list is the only one: nothing outside it writes whole files", () => {
  for (const file of [...jsFilesUnder("services"), ...jsFilesUnder("routes"), "server.js"]) {
    assert.doesNotMatch(codeOf(sourceOf(file)), /\bwholeFiles\??\s*\.\s*(?:set|delete|clear)\s*\(/, file);
  }
  const worker = codeOf(sourceOf(["services/torrent/worker", "worker.js"].join("/")));
  assert.match(worker, /createTorrentFacts\s*\(/);
  assert.match(worker, /onStoresChanged\s*\(/);
});

test("the torrent thread writes what it said of its facts with its report of each minute", () => {
  const worker = codeOf(sourceOf(["services/torrent/worker", "worker.js"].join("/")));
  const [, minute] = worker.match(/setInterval\(\(\) => \{((?:(?!setInterval)[\s\S])*?)\}, STORE_REPORT_INTERVAL_MS\)/);
  assert.ok(/\bfacts\.report\s*\(\)/.test(minute), "the report of the minute does not ask for it");
  assert.equal([...worker.matchAll(/\bfacts\.report\s*\(/g)].length, 1);
});

test("the torrent thread hands on that a file is gone, and takes up again what an earlier life left once a torrent says its lengths", () => {
  const worker = codeOf(sourceOf(["services/torrent/worker", "worker.js"].join("/")));
  const [release] = worker.match(/case Command\.RELEASE_WHOLE_FILE:[\s\S]*?(?=\n {4}case )/);
  assert.match(release, /\.release\([\s\S]*\bisGone\b/);
  assert.ok([...worker.matchAll(/completedFiles\.adopt\(/g)].length >= 2, "`adopt` is called at the start alone");
});
