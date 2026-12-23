/**
 * @file A torrent's pieces are kept over a graceful restart, and only whole ones are taken up again
 * (torrent-tv/meta#247, item 11, step 3b; OpenSpec change `keep-stores-over-restart`).
 *
 * WebTorrent puts a piece into the store only after its hash matched, so a piece file of the piece's exact length,
 * written under its final name only after its last byte, is a piece the torrent had verified. At close the store
 * writes the pieces it holds in memory to its disk tier, because those are the pieces nearest the readers.
 *
 * Real stores in a temporary directory; a disk tier whose writes the test releases, where a write must be held. No
 * torrent client, worker or swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { logger } from "../../utils/logger.js";
// A namespace, so a check of a function not written yet fails alone instead of failing the file at import.
import * as pieceDisk from "../../services/storage/piece-store/piece-disk-store.js";
import { SharedPieceStore } from "../../services/storage/piece-store/shared-piece-store.js";
import { settle, until, within } from "./helpers/wait.js";

const PIECE = 1024;
const INFOHASH = "0123abcd89ef0123abcd89ef0123abcd89ef0123";
/** BACKSTOP: only a regression that never calls back reaches it. */
const CLOSE_LIMIT_MS = 10_000;

/** A directory of this test's own, removed after it. */
function scratch(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ttv-kept-pieces-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  return dir;
}

/**
 * A disk tier that writes only when the test lets it: each write waits in `pending` until released.
 * The shape of `PieceDiskStore` that `SharedPieceStore` uses (as `piece-store-slow-disk.test.js` holds it).
 */
function heldDisk() {
  const stored = new Set();
  /** @type {Array<{ index: number, release: () => void }>} */
  const pending = [];
  return {
    pending,
    written: [],
    get size() { return stored.size; },
    get bytes() { return stored.size * PIECE; },
    get path() { return "."; },
    get allowanceBytes() { return null; },
    reviseAllowance() { return null; },
    stats() { return { pieces: stored.size, bytes: stored.size * PIECE, allowanceBytes: null, evictions: 0 }; },
    has: (index) => stored.has(index),
    forget: (index) => stored.delete(index),
    write(index) {
      return new Promise((resolve) => {
        pending.push({ index, release: () => { stored.add(index); this.written.push(index); resolve(); } });
      });
    },
    async read(index, target) { target.fill(index % 251); return target.length; },
    async close() {},
    async destroy() { stored.clear(); }
  };
}

/** Releases every write the held disk is waiting on, and any that start meanwhile. */
async function releaseAll(disk) {
  while (disk.pending.length > 0) {
    for (const write of disk.pending.splice(0)) write.release();
    await settle(2);
  }
}

/** @returns {Promise<void>} */
const put = (store, index) => new Promise((resolve, reject) => {
  store.put(index, Buffer.alloc(PIECE, index % 251), (error) => (error ? reject(error) : resolve()));
});

/** A store as WebTorrent builds one for the torrent `INFOHASH` (`webtorrent/lib/torrent.js`, the store's options). */
function torrentStore(torrentPath, options = {}) {
  return new SharedPieceStore(PIECE, {
    path: torrentPath,
    name: `film - ${INFOHASH.slice(0, 8)}`,
    torrent: { infoHash: INFOHASH },
    length: PIECE * 64,
    memoryBytes: PIECE * 8,
    ...options
  });
}

/** Closes a store; resolves with what its callback was given. */
const closeStore = (store) => new Promise((resolve) => store.close((error) => resolve(error ?? null)));

test("a piece being written has no file under its final name, only a .part file", async (t) => {
  const directory = scratch(t);
  let kill;
  const killed = new Promise((_, reject) => { kill = reject; });
  killed.catch(() => {});
  const open = fsPromises.open;
  t.mock.method(fsPromises, "open", async (...args) => {
    const handle = await open(...args);
    let calls = 0;
    return {
      // The first half reaches the disk; the rest never comes, as when the process is killed mid-write.
      write: async (bytes, offset, length, position) => {
        calls += 1;
        if (calls > 1) return killed;
        return handle.write(bytes, offset, Math.floor(length / 2), position);
      },
      close: () => handle.close()
    };
  });
  const store = new pieceDisk.PieceDiskStore({ directory, name: "pieces", lengthOf: () => PIECE });
  const writing = store.write(5, Buffer.alloc(PIECE, 5));
  writing.catch(() => {});
  const pieces = path.join(directory, "pieces");
  await until(() => existsSync(pieces) && readdirSync(pieces).length > 0, "the write to begin");
  assert.deepEqual(readdirSync(pieces), ["5.piece.part"]);
  t.mock.restoreAll();
  kill(new Error("killed"));
  await writing.catch(() => {});
});

test("PINNING: a whole piece is written under its final name and leaves no .part file", async (t) => {
  const directory = scratch(t);
  const store = new pieceDisk.PieceDiskStore({ directory, name: "pieces", lengthOf: () => PIECE });
  await store.write(2, Buffer.alloc(PIECE, 2));
  assert.deepEqual(readdirSync(path.join(directory, "pieces")), ["2.piece"]);
  await store.close();
});

test("adoption removes a .part file a killed write left and does not count its piece", async (t) => {
  const directory = scratch(t);
  const pieces = path.join(directory, "pieces");
  mkdirSync(pieces, { recursive: true });
  writeFileSync(path.join(pieces, "5.piece.part"), Buffer.alloc(PIECE / 2, 5));
  writeFileSync(path.join(pieces, "6.piece"), Buffer.alloc(PIECE, 6));
  const store = new pieceDisk.PieceDiskStore({ directory, name: "pieces", lengthOf: () => PIECE });
  assert.equal(store.has(5), false);
  assert.equal(store.has(6), true);
  assert.deepEqual(readdirSync(pieces).sort(), ["6.piece"]);
  await store.close();
});

test("a .piece file of the wrong length is not adopted", async (t) => {
  const directory = scratch(t);
  const pieces = path.join(directory, "pieces");
  mkdirSync(pieces, { recursive: true });
  writeFileSync(path.join(pieces, "3.piece"), Buffer.alloc(PIECE - 1, 3));
  writeFileSync(path.join(pieces, "4.piece"), Buffer.alloc(PIECE + 1, 4));
  writeFileSync(path.join(pieces, "7.piece"), Buffer.alloc(PIECE, 7));
  const store = new pieceDisk.PieceDiskStore({ directory, name: "pieces", lengthOf: () => PIECE });
  assert.equal(store.has(3), false, "one byte short");
  assert.equal(store.has(4), false, "one byte over");
  assert.equal(store.has(7), true);
  assert.equal(store.bytes, PIECE, "only the whole piece is held");
  await store.close();
});

test("a store built over a torrent's directory takes up only its whole pieces", async (t) => {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  const torrentPath = path.join(scratch(t), "webtorrent", INFOHASH);
  const pieces = path.join(torrentPath, "pieces");
  mkdirSync(pieces, { recursive: true });
  writeFileSync(path.join(pieces, "2.piece"), Buffer.alloc(PIECE, 2));
  writeFileSync(path.join(pieces, "5.piece"), Buffer.alloc(PIECE - 1, 5));
  await within(closeStore(torrentStore(torrentPath)), CLOSE_LIMIT_MS, "close to call back");
  assert.match(lines.find((line) => line.startsWith("piece store ")) ?? "", / kept 1 piece\(s\), /);
});

test("a file not named exactly as a piece is not adopted as one", (t) => {
  const pieces = path.join(scratch(t), "pieces");
  mkdirSync(pieces, { recursive: true });
  for (const name of ["07.piece", "+8.piece", "9x.piece"]) writeFileSync(path.join(pieces, name), Buffer.alloc(PIECE));
  assert.deepEqual(pieceDisk.keptPieces(pieces, () => PIECE), []);
});

test("a write that fails leaves no .part file behind", async (t) => {
  const directory = scratch(t);
  const store = new pieceDisk.PieceDiskStore({ directory, name: "pieces", lengthOf: () => PIECE });
  // A directory under the piece's own name: the rename onto it fails after the last byte is written.
  mkdirSync(path.join(directory, "pieces", "3.piece"), { recursive: true });
  await assert.rejects(store.write(3, Buffer.alloc(PIECE, 3)));
  assert.deepEqual(readdirSync(path.join(directory, "pieces")), ["3.piece"]);
  assert.equal(store.has(3), false);
  await store.close();
});

test("the last piece is adopted at its own, shorter length", async (t) => {
  const directory = scratch(t);
  const pieces = path.join(directory, "pieces");
  mkdirSync(pieces, { recursive: true });
  // Nine pieces, the last one 100 bytes long.
  const lengthOf = (index) => (index === 8 ? 100 : PIECE);
  writeFileSync(path.join(pieces, "8.piece"), Buffer.alloc(100, 8));
  writeFileSync(path.join(pieces, "0.piece"), Buffer.alloc(100, 0));
  assert.deepEqual(pieceDisk.keptPieces(pieces, lengthOf), [8]);
});

test("the kept pieces of a directory are exactly its whole pieces, and its .part files go", async (t) => {
  const pieces = path.join(scratch(t), "pieces");
  mkdirSync(pieces, { recursive: true });
  for (const index of [0, 2, 9]) writeFileSync(path.join(pieces, `${index}.piece`), Buffer.alloc(PIECE, index));
  writeFileSync(path.join(pieces, "3.piece"), Buffer.alloc(PIECE - 1, 3));
  writeFileSync(path.join(pieces, "4.piece.part"), Buffer.alloc(PIECE, 4));
  writeFileSync(path.join(pieces, "notes.txt"), "not a piece");
  assert.deepEqual(pieceDisk.keptPieces(pieces, () => PIECE), [0, 2, 9]);
  assert.equal(existsSync(path.join(pieces, "4.piece.part")), false);
});

test("an empty or missing directory keeps no piece", (t) => {
  const dir = scratch(t);
  assert.deepEqual(pieceDisk.keptPieces(path.join(dir, "missing"), () => PIECE), []);
  mkdirSync(path.join(dir, "empty"));
  assert.deepEqual(pieceDisk.keptPieces(path.join(dir, "empty"), () => PIECE), []);
});

test("close writes every piece resident in memory to the disk before it calls back", async (t) => {
  const torrentPath = path.join(scratch(t), "webtorrent", INFOHASH);
  const store = torrentStore(torrentPath);
  for (const index of [0, 1, 2]) await put(store, index);
  assert.equal(await within(closeStore(store), CLOSE_LIMIT_MS, "close to call back"), null);
  const pieces = path.join(torrentPath, "pieces");
  assert.deepEqual((existsSync(pieces) ? readdirSync(pieces) : []).sort(), ["0.piece", "1.piece", "2.piece"]);
  for (const name of readdirSync(pieces)) assert.equal(statSync(path.join(pieces, name)).size, PIECE, name);
});

test("close calls back only after the writes of the resident pieces have settled", async (t) => {
  const disk = heldDisk();
  const store = torrentStore(path.join(scratch(t), INFOHASH), { disk });
  for (const index of [0, 1, 2]) await put(store, index);
  let calledBack = false;
  const closed = closeStore(store).then((error) => { calledBack = true; return error; });
  await settle(5);
  assert.equal(calledBack, false, "called back with writes still pending");
  assert.deepEqual(disk.pending.map((write) => write.index).sort(), [0, 1, 2], "each resident piece is being written");
  await releaseAll(disk);
  assert.equal(await within(closed, CLOSE_LIMIT_MS, "close to call back"), null);
  assert.deepEqual([...disk.written].sort(), [0, 1, 2]);
});

test("close waits for a spill to the disk that was already under way", async (t) => {
  const disk = heldDisk();
  // Two pieces fit in memory; the third and fourth push earlier ones out to the disk.
  const store = torrentStore(path.join(scratch(t), INFOHASH), { disk, memoryBytes: PIECE * 2 });
  for (const index of [0, 1]) await put(store, index);
  // A put still waiting for room when the store closes is refused; that refusal is not what this checks.
  const arriving = [put(store, 2), put(store, 3)].map((putting) => putting.catch(() => {}));
  await settle(5);
  assert.ok(disk.pending.length > 0, "no spill is under way");
  const spills = disk.pending.splice(0);
  let calledBack = false;
  const closed = closeStore(store).then((error) => { calledBack = true; return error; });
  // The writes the close itself starts finish; only the spill stays held.
  await releaseAll(disk);
  await settle(5);
  assert.equal(calledBack, false, "called back before the spill settled");
  for (const spill of spills) spill.release();
  await releaseAll(disk);
  await within(closed, CLOSE_LIMIT_MS, "close to call back");
  await Promise.allSettled(arriving);
});

test("close logs how many pieces the torrent keeps and how many it wrote from memory", async (t) => {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  const torrentPath = path.join(scratch(t), "webtorrent", INFOHASH);
  const store = torrentStore(torrentPath);
  for (const index of [0, 1, 2]) await put(store, index);
  await within(closeStore(store), CLOSE_LIMIT_MS, "close to call back");
  const closedLines = lines.filter((line) => line.startsWith("piece store "));
  assert.equal(closedLines.length, 1, lines.join("\n"));
  assert.match(closedLines[0], /^piece store 0123abcd closed: kept 3 piece\(s\), 3 written from memory in \d+ ms$/);
});
