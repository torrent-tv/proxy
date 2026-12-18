/**
 * @file The downloaded bytes of one file, counted from the pieces it spans.
 *
 * A fake torrent is a plain object: `pieceLength`, `lastPieceLength`, a
 * `bitfield` of verified pieces and `pieces` (an in-progress piece has
 * `missing`, a deselected one is null). It carries no `_startPiece` or
 * `_endPiece`: the count comes from the file's own offset and length.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as pool from "../../services/torrent/torrent-pool.js";

const PIECE = 16;

/**
 * @param {object} params
 * @param {number} params.length - Torrent length in bytes.
 * @param {number[]} params.held - Verified piece indexes.
 * @param {Record<number, number>} [params.missing] - In-progress pieces: index to missing bytes.
 * @returns {object}
 */
function torrentOf({ length, held, missing = {} }) {
  const count = Math.ceil(length / PIECE);
  return {
    pieceLength: PIECE,
    lastPieceLength: length - (count - 1) * PIECE,
    bitfield: { get: index => held.includes(index) },
    pieces: Array.from({ length: count }, (_, index) => (index in missing ? { missing: missing[index] } : held.includes(index) ? { missing: 0 } : null))
  };
}

/** @param {object} torrent @param {{ offset: number, length: number }} file @returns {number} */
function downloaded(torrent, file) {
  assert.equal(typeof pool.fileDownloadedBytes, "function", "torrent-pool.js exports fileDownloadedBytes");
  return pool.fileDownloadedBytes(torrent, file);
}

test("a file ending exactly on a piece boundary with every piece held is downloaded in full", { todo: "AC-1" }, () => {
  const torrent = torrentOf({ length: 64, held: [1, 2] });
  assert.equal(downloaded(torrent, { offset: 16, length: 32 }), 32);
});

test("a file ending on a piece boundary with its first piece missing counts only the later pieces", { todo: "AC-1" }, () => {
  const torrent = torrentOf({ length: 64, held: [2] });
  assert.equal(downloaded(torrent, { offset: 16, length: 32 }), 16);
});

test("a file starting and ending inside pieces drops the foreign head and tail bytes", { todo: "AC-1" }, () => {
  // Bytes 10..39: 6 of piece 0, all of piece 1, 8 of piece 2.
  const torrent = torrentOf({ length: 64, held: [0, 1, 2] });
  assert.equal(downloaded(torrent, { offset: 10, length: 30 }), 30);
});

test("a file ending at the end of a short last piece is downloaded in full", { todo: "AC-1" }, () => {
  // 56 bytes: the last piece holds 8.
  const torrent = torrentOf({ length: 56, held: [2, 3] });
  assert.equal(downloaded(torrent, { offset: 32, length: 24 }), 24);
});

test("a partly downloaded boundary piece adds its downloaded bytes to the file", { todo: "AC-1" }, () => {
  const torrent = torrentOf({ length: 64, held: [1], missing: { 2: 4 } });
  assert.equal(downloaded(torrent, { offset: 16, length: 32 }), 28);
});

test("a file inside one partly downloaded piece never counts a negative number", { todo: "AC-1" }, () => {
  // File bytes 4..11 of piece 0, whose last 10 bytes are still missing.
  const torrent = torrentOf({ length: 64, held: [], missing: { 0: 10 } });
  const bytes = downloaded(torrent, { offset: 4, length: 8 });
  assert.ok(bytes >= 0, `got ${bytes}`);
  assert.ok(bytes <= 8, `got ${bytes}`);
});

test("a deselected null piece counts zero and does not stop the other pieces", { todo: "AC-1" }, () => {
  const torrent = torrentOf({ length: 64, held: [1] });
  assert.equal(torrent.pieces[0], null);
  assert.equal(downloaded(torrent, { offset: 0, length: 32 }), 16);
});

test("a torrent without bitfield or pieces, or no file, counts zero", { todo: "AC-1" }, () => {
  const torrent = torrentOf({ length: 64, held: [0, 1] });
  const file = { offset: 0, length: 32 };
  assert.equal(downloaded({ ...torrent, bitfield: undefined }, file), 0);
  assert.equal(downloaded({ ...torrent, pieces: undefined }, file), 0);
  assert.equal(downloaded(torrent, undefined), 0);
});
