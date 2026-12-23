/**
 * @file The torrents a previous process kept are taken up at start, trusted by their kept pieces, and bounded by the
 * disk share and the keeping period (torrent-tv/meta#247, item 11, step 3b; OpenSpec change `keep-stores-over-restart`).
 *
 * At start the pool takes an inventory of its store root (`KeptTorrents.inventory`): a directory named by an infohash
 * with a `torrent.json` record keeps its whole pieces; anything else goes. A kept torrent added again is handed to
 * WebTorrent with a startup bitfield of exactly its kept pieces (`bitfieldOf`), so they are not hashed again. Kept
 * bytes nobody added count against the spilled pieces' disk share, oldest last access going first, and go after the
 * keeping period from the last access recorded at close.
 *
 * SOURCE-LEVEL where nothing can run here: the torrent pool and the torrent thread construct a WebTorrent client,
 * which the refuse-torrent guard makes throw (as `dials-against-limit.test.js` says), so what they hand WebTorrent and
 * when they call the inventory is read in their source. The inventory runs on a real directory. No torrent client,
 * worker or swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { logger } from "../../utils/logger.js";
import { IDLE_KEEP_MS } from "../../services/storage/keep.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";

const KEPT_TORRENTS = "../../services/storage/piece-store/kept-torrents.js";
const POOL = ["services", "torrent", "torrent-pool.js"].join("/");
const WORKER = ["services", "torrent", "worker", "worker.js"].join("/");
const PIECE = 1024;
const HOUR = 60 * 60 * 1000;
const FIRST = "aaaaaaaa89ef0123abcd89ef0123abcd89ef0123";
const SECOND = "bbbbbbbb89ef0123abcd89ef0123abcd89ef0123";
const THIRD = "cccccccc89ef0123abcd89ef0123abcd89ef0123";
const V2 = "dddddddd89ef0123abcd89ef0123abcd89ef0123abcd89ef0123abcd89ef0123";

/** The module under test, imported by each check, so that while it is not written each check fails on its own. */
async function keptTorrents() {
  return import(KEPT_TORRENTS);
}

/** A store root of this test's own, removed after it. */
function storeRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-kept-torrents-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  return root;
}

/**
 * A torrent directory as a previous process left it: its record, its whole pieces and its last access.
 *
 * @param {string} root
 * @param {{ infoHash: string, pieceCount?: number, pieces?: number[], lastAccessAt?: number, record?: boolean }} torrent
 */
function leftBehind(root, { infoHash, pieceCount = 16, pieces = [0, 1, 2], lastAccessAt = Date.now(), record = true }) {
  const dir = path.join(root, infoHash);
  mkdirSync(path.join(dir, "pieces"), { recursive: true });
  if (record) {
    writeFileSync(path.join(dir, "torrent.json"),
      JSON.stringify({ infoHash, pieceLength: PIECE, pieceCount, length: PIECE * pieceCount }));
  }
  for (const index of pieces) writeFileSync(path.join(dir, "pieces", `${index}.piece`), Buffer.alloc(PIECE, index));
  const at = new Date(lastAccessAt);
  utimesSync(dir, at, at);
  return dir;
}

/** The lines the proxy's logger is given during a test. */
function captureLines(t) {
  const lines = [];
  for (const level of ["info", "warn"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  return lines;
}

/** The text between the brace opened at `open` and the one that closes it. */
function braced(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && --depth === 0) return text.slice(open + 1, at);
  }
  throw new Error("unbalanced braces");
}

/** The set bits of a bitfield, most significant bit of byte 0 first (WebTorrent's `bitfield` order). */
function setBits(bitfield) {
  const bits = [];
  for (let index = 0; index < bitfield.length * 8; index += 1) {
    if (bitfield[index >> 3] & (128 >> (index % 8))) bits.push(index);
  }
  return bits;
}

// The inventory (AC-44, AC-53).

test("the inventory keeps a torrent directory with a record, with its whole pieces and its last access", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const lastAccessAt = Date.now() - 5 * 60 * 1000;
  leftBehind(root, { infoHash: FIRST, pieces: [0, 3, 15], lastAccessAt });
  writeFileSync(path.join(root, FIRST, "pieces", "4.piece"), Buffer.alloc(PIECE - 1));
  const kept = KeptTorrents.inventory({ root });
  assert.equal(kept.bytes, 3 * PIECE);
  const record = kept.take(FIRST);
  assert.deepEqual(record.pieces, [0, 3, 15], "the piece of the wrong length is not kept");
  assert.equal(record.pieceCount, 16);
  assert.equal(record.pieceLength, PIECE);
  assert.ok(Math.abs(record.lastAccessAt - lastAccessAt) < 1000, `last access ${record.lastAccessAt} against ${lastAccessAt}`);
});

test("the inventory keeps a torrent named by a 64-hex infohash", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: V2 });
  assert.deepEqual(KeptTorrents.inventory({ root }).take(V2)?.pieces, [0, 1, 2]);
});

test("the inventory removes a torrent directory with no record, a directory not named by an infohash and a loose file",
  async (t) => {
    const { KeptTorrents } = await keptTorrents();
    const root = storeRoot(t);
    leftBehind(root, { infoHash: FIRST });
    leftBehind(root, { infoHash: SECOND, record: false });
    leftBehind(root, { infoHash: "film - aaaaaaaa" });
    leftBehind(root, { infoHash: FIRST.slice(1) });
    writeFileSync(path.join(root, "stray.bin"), "x");
    const kept = KeptTorrents.inventory({ root });
    assert.deepEqual(readdirSync(root), [FIRST]);
    assert.equal(kept.take(SECOND), null, "a torrent with no record is added with no bitfield");
    assert.equal(kept.bytes, 3 * PIECE);
  });

test("the inventory says once what it kept", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const lines = captureLines(t);
  leftBehind(root, { infoHash: FIRST, pieces: [0, 1] });
  leftBehind(root, { infoHash: SECOND, pieces: [5] });
  KeptTorrents.inventory({ root });
  const said = lines.filter((line) => line.startsWith("kept from before the restart:"));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.match(said[0], /^kept from before the restart: 3 piece file\(s\), \d+(\.\d+)? ?MB of 2 torrent\(s\)$/);
});

test("an empty or missing store root keeps nothing", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  assert.equal(KeptTorrents.inventory({ root }).bytes, 0);
  assert.equal(KeptTorrents.inventory({ root: path.join(root, "missing") }).bytes, 0);
});

test("a kept torrent taken for its add leaves the kept set", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST });
  leftBehind(root, { infoHash: SECOND, pieces: [7] });
  const kept = KeptTorrents.inventory({ root });
  assert.equal(kept.bytes, 4 * PIECE);
  assert.ok(kept.take(FIRST));
  assert.equal(kept.bytes, PIECE, "only the torrent not added counts");
  assert.equal(kept.take(FIRST), null, "taken once");
  assert.equal(kept.take(THIRD), null, "never kept");
});

test("the inventory removes a torrent directory whose record names another torrent", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const dir = leftBehind(root, { infoHash: FIRST });
  writeFileSync(path.join(dir, "torrent.json"),
    JSON.stringify({ infoHash: SECOND, pieceLength: PIECE, pieceCount: 16, length: PIECE * 16 }));
  assert.equal(KeptTorrents.inventory({ root }).bytes, 0);
  assert.deepEqual(readdirSync(root), []);
});

test("the inventory keeps no piece numbered past the torrent's last", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST, pieceCount: 4, pieces: [0, 4, 5] });
  assert.deepEqual(KeptTorrents.inventory({ root }).take(FIRST)?.pieces, [0]);
});

test("a kept torrent is taken by its infohash in either case", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST });
  assert.equal(KeptTorrents.inventory({ root }).take(FIRST.toUpperCase())?.infoHash, FIRST);
});

// The record and the bitfield (AC-53).

test("a torrent's record is written once, when it is absent", async (t) => {
  const { writeTorrentRecord, KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const dir = path.join(root, FIRST);
  const record = { infoHash: FIRST, pieceLength: PIECE, pieceCount: 9, length: PIECE * 8 + 100 };
  assert.equal(writeTorrentRecord(dir, record), true);
  assert.equal(writeTorrentRecord(dir, { ...record, pieceCount: 1 }), false, "a record already there is kept");
  mkdirSync(path.join(dir, "pieces"));
  writeFileSync(path.join(dir, "pieces", "8.piece"), Buffer.alloc(100));
  assert.deepEqual(KeptTorrents.inventory({ root }).take(FIRST)?.pieces, [8], "the last piece at its own length");
});

for (const pieceCount of [1, 8, 9, 16, 17]) {
  test(`the bitfield of ${pieceCount} piece(s) is ceil(${pieceCount}/8) bytes`, async () => {
    const { bitfieldOf } = await keptTorrents();
    const bitfield = bitfieldOf(pieceCount, []);
    assert.ok(bitfield instanceof Uint8Array);
    assert.equal(bitfield.length, Math.ceil(pieceCount / 8));
    assert.deepEqual(setBits(bitfield), []);
  });
}

test("the bitfield sets exactly the kept pieces, most significant bit first", async () => {
  const { bitfieldOf } = await keptTorrents();
  const bitfield = bitfieldOf(17, [0, 7, 8, 16]);
  assert.deepEqual([...bitfield], [0b1000_0001, 0b1000_0000, 0b1000_0000]);
  assert.deepEqual(setBits(bitfield), [0, 7, 8, 16]);
});

test("the bitfield sets no bit for a piece the torrent does not have", async () => {
  const { bitfieldOf } = await keptTorrents();
  const bitfield = bitfieldOf(9, [9, 15, -1, 1.5]);
  assert.equal(bitfield.length, 2);
  assert.deepEqual(setBits(bitfield), []);
});

test("every client.add of the torrent pool hands WebTorrent the kept bitfield", () => {
  const code = codeOf(sourceOf(POOL));
  const adds = [...code.matchAll(/this\.client\.add\(\s*\w+\s*,\s*\{/g)].map((match) => braced(code, match.index + match[0].length - 1));
  assert.equal(adds.length, 2, "the ordinary add and the replacement add");
  for (const options of adds) assert.match(options, /\bbitfield\b/, options);
});

test("the torrent pool takes the inventory at start instead of sweeping its root, and records a ready torrent",
  () => {
    const code = codeOf(sourceOf(POOL));
    assert.match(code, /KeptTorrents\.inventory\(/);
    assert.match(code, /writeTorrentRecord\(/);
    assert.match(code, /kept piece\(s\) taken as verified, ready /, "the ready line names the kept pieces");
    assert.match(code, /\?\s*kept\.pieces\.length\s*:/, "and counts them when WebTorrent took the bitfield");
  });

test("the torrent pool keeps every torrent's store when it is destroyed at close, with its last access", () => {
  const code = codeOf(sourceOf(POOL));
  const at = code.indexOf("async destroyAll() {");
  assert.notEqual(at, -1);
  const body = braced(code, at + "async destroyAll() ".length);
  assert.doesNotMatch(body, /destroyStore\s*:\s*true/);
  assert.match(body, /destroyStore\s*:\s*false/);
  assert.match(body, /utimes(Sync)?\(/, "the last access is recorded on the torrent's directory");
});

// The bounds (AC-45).

test("over the disk share, kept torrents go oldest last access first until the share holds", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const lines = captureLines(t);
  const now = Date.now();
  leftBehind(root, { infoHash: SECOND, lastAccessAt: now - 2 * HOUR });
  leftBehind(root, { infoHash: FIRST, lastAccessAt: now - 3 * HOUR });
  leftBehind(root, { infoHash: THIRD, lastAccessAt: now - HOUR });
  const kept = KeptTorrents.inventory({ root });
  const live = 10 * PIECE;
  // Room for the live spill and four and a half kept pieces: two of the three kept torrents (three pieces each) go.
  kept.trimTo(live + 4.5 * PIECE, live);
  assert.deepEqual(readdirSync(root), [THIRD]);
  assert.equal(kept.bytes, 3 * PIECE);
  const removed = lines.filter((line) => line.startsWith("kept torrent "));
  assert.equal(removed.length, 2, lines.join("\n"));
  assert.match(removed[0], /^kept torrent aaaaaaaa removed: \d+(\.\d+)? ?MB, over the disk share of \d+(\.\d+)? ?MB$/);
  assert.match(removed[1], /^kept torrent bbbbbbbb removed: /);
});

test("within the disk share no kept torrent goes", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST });
  const kept = KeptTorrents.inventory({ root });
  kept.trimTo(10 * PIECE + 3 * PIECE, 10 * PIECE);
  assert.deepEqual(readdirSync(root), [FIRST], "exactly at the share");
});

test("with no disk share known no kept torrent goes", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST });
  const kept = KeptTorrents.inventory({ root });
  kept.trimTo(Number.NaN, 0);
  assert.deepEqual(readdirSync(root), [FIRST]);
});

test("a kept torrent not added within the keeping period of its last access goes on the idle pass", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  const lines = captureLines(t);
  const now = Date.now();
  leftBehind(root, { infoHash: FIRST, lastAccessAt: now - IDLE_KEEP_MS });
  leftBehind(root, { infoHash: SECOND, lastAccessAt: now - IDLE_KEEP_MS + 60_000 });
  const kept = KeptTorrents.inventory({ root });
  // The pass reads the given clock, not the inventory's time.
  const lastAccessOfFirst = Math.floor(statSync(path.join(root, FIRST)).mtimeMs);
  kept.expireIdle(lastAccessOfFirst + IDLE_KEEP_MS);
  assert.deepEqual(readdirSync(root), [SECOND]);
  assert.deepEqual(lines.filter((line) => line.startsWith("kept torrent ")),
    ["kept torrent aaaaaaaa removed: unused for the keeping period"]);
});

test("a kept torrent that was added is not removed by the idle pass", async (t) => {
  const { KeptTorrents } = await keptTorrents();
  const root = storeRoot(t);
  leftBehind(root, { infoHash: FIRST, lastAccessAt: Date.now() - 2 * IDLE_KEEP_MS });
  const kept = KeptTorrents.inventory({ root });
  assert.ok(kept.take(FIRST));
  kept.expireIdle(Date.now());
  assert.ok(existsSync(path.join(root, FIRST)), "its own idle timer governs it from its add");
});

test("the torrent thread counts kept bytes against the spilled pieces' share, trims them first, and expires them on its pass",
  () => {
    const code = codeOf(sourceOf(WORKER));
    const at = code.indexOf("case Command.SPILL_ALLOWANCE: {");
    assert.notEqual(at, -1);
    const spill = braced(code, at + "case Command.SPILL_ALLOWANCE: ".length);
    const trim = spill.search(/\.trimTo\(/);
    const revise = spill.search(/reviseSpillBudgets\(/);
    assert.notEqual(trim, -1, "kept torrents are trimmed to the share");
    assert.ok(trim < revise, "before any live store is revised");
    assert.match(spill, /\.trimTo\(\s*allowance\s*,[^;]*\bspilledBytes\b/, "against the share less what the live stores have spilled");
    assert.match(spill, /return\s*\[[^\]]*\bkeptTorrents\.bytes\b[^\]]*\]/, "and their bytes are in the figure the reply carries");
    const pass = code.indexOf("async function keepWholeFiles() {");
    assert.notEqual(pass, -1);
    assert.match(braced(code, pass + "async function keepWholeFiles() ".length), /\bkeptTorrents\.expireIdle\(/);
  });
