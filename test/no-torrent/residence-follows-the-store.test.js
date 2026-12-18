/**
 * @file Residence of a file and the held ranges of a file agree: both are what
 * the piece store reports, and the library bitfield is not a second authority.
 *
 * One fake torrent goes to both. Pieces are 16 bytes; the torrent is 52 bytes,
 * so its last piece holds 4. File 0 is bytes 0..31, file 1 is bytes 32..51.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as pool from "../../services/torrent/torrent-pool.js";
import { heldRangesOf } from "../../services/torrent/worker/held-bytes.js";

const FILES = [
  { offset: 0, length: 32 },
  { offset: 32, length: 20 }
];

/**
 * @param {Array<"disk" | "ram" | "missing">} [locations] - One per piece; omitted: no store.
 * @returns {object}
 */
function torrentOf(locations) {
  return {
    pieceLength: 16,
    lastPieceLength: 4,
    files: FILES,
    bitfield: { get: () => true },
    pieces: [{ missing: 0 }, { missing: 0 }, { missing: 0 }, { missing: 0 }],
    store: locations ? { protectedRanges: () => [], locationOf: index => locations[index] } : undefined
  };
}

/** @param {object} torrent @param {object} file @returns {Array<{ start: number, end: number, location: string }>} */
function residence(torrent, file) {
  assert.equal(typeof pool.residenceOf, "function", "torrent-pool.js exports residenceOf");
  return pool.residenceOf(torrent, file);
}

test("a complete bitfield without a store is not held: residence says missing and no range is held", { todo: "AC-1" }, () => {
  const torrent = torrentOf();
  assert.deepEqual(residence(torrent, FILES[0]), [{ start: 0, end: 32, location: "missing" }]);
  assert.deepEqual(heldRangesOf(torrent, 0), []);
});

test("a store with a missing location for every piece is not held, whatever the bitfield says", { todo: "AC-1" }, () => {
  const torrent = torrentOf(["missing", "missing", "missing", "missing"]);
  assert.deepEqual(residence(torrent, FILES[0]), [{ start: 0, end: 32, location: "missing" }]);
  assert.deepEqual(heldRangesOf(torrent, 0), []);
});

test("a disk piece and a ram piece are held in both and keep their locations apart", { todo: "AC-1" }, () => {
  const torrent = torrentOf(["disk", "ram", "missing", "missing"]);
  assert.deepEqual(residence(torrent, FILES[0]), [
    { start: 0, end: 16, location: "disk" },
    { start: 16, end: 32, location: "ram" }
  ]);
  assert.deepEqual(heldRangesOf(torrent, 0), [[0, 31]]);
});

test("neighbouring pieces at the same location are one residence range ending at the file length", { todo: "AC-1" }, () => {
  const torrent = torrentOf(["disk", "disk", "missing", "missing"]);
  assert.deepEqual(residence(torrent, FILES[0]), [{ start: 0, end: 32, location: "disk" }]);
});

test("a file starting on a piece boundary and ending inside the short last piece is clipped to the file", { todo: "AC-1" }, () => {
  const torrent = torrentOf(["disk", "disk", "missing", "disk"]);
  assert.deepEqual(residence(torrent, FILES[1]), [
    { start: 0, end: 16, location: "missing" },
    { start: 16, end: 20, location: "disk" }
  ]);
  assert.deepEqual(heldRangesOf(torrent, 1), [[16, 19]]);
});

test("a file one byte longer than a piece boundary reports the piece that holds its last byte", { todo: "AC-1" }, () => {
  const torrent = torrentOf(["disk", "ram", "missing", "missing"]);
  assert.deepEqual(residence(torrent, { offset: 0, length: 17 }), [
    { start: 0, end: 16, location: "disk" },
    { start: 16, end: 17, location: "ram" }
  ]);
});
