/**
 * @file The conversions between bytes and pieces that `demand/pieces.js` owns:
 * a half-open range to pieces, the file bytes a piece holds, and the scalar
 * conversions of the read path.
 *
 * Pieces are 16 bytes long. Ends named `byteEnd` are inclusive, ends named
 * `end` are half-open.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as pieces from "../../services/torrent/demand/pieces.js";

const PIECE = 16;

/** @param {string} name @returns {Function} */
function exported(name) {
  assert.equal(typeof pieces[name], "function", `pieces.js exports ${name}`);
  return pieces[name];
}

test("a half-open range gives the pieces of the same range with an inclusive end", { todo: "AC-2" }, () => {
  const halfOpen = exported("piecesOfHalfOpen");
  for (const [fileOffset, byteStart, byteEnd] of [[0, 0, 16], [0, 0, 17], [10, 0, 22], [10, 5, 6], [32, 0, 32], [7, -5, 40]]) {
    assert.deepEqual(
      halfOpen({ fileOffset, byteStart, byteEnd, pieceLength: PIECE }),
      pieces.piecesOf({ fileOffset, byteStart, byteEnd: byteEnd - 1, pieceLength: PIECE }),
      `[${byteStart}, ${byteEnd}) at file offset ${fileOffset}`
    );
  }
});

test("a half-open range ending exactly on a piece boundary does not reach the next piece", { todo: "AC-2" }, () => {
  const halfOpen = exported("piecesOfHalfOpen");
  assert.deepEqual(halfOpen({ fileOffset: 10, byteStart: 0, byteEnd: 22, pieceLength: PIECE }), { from: 0, to: 1 });
});

test("an empty or reversed half-open range, or a bad geometry, gives null", { todo: "AC-2" }, () => {
  const halfOpen = exported("piecesOfHalfOpen");
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 5, byteEnd: 5, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 5, byteEnd: 4, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: 8, pieceLength: 0 }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: 8, pieceLength: Number.NaN }), null);
  assert.equal(halfOpen({ fileOffset: -1, byteStart: 0, byteEnd: 8, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: Number.POSITIVE_INFINITY, pieceLength: PIECE }), null);
});

test("a piece span is clipped at the start of the file", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  // The file is torrent bytes 10..39.
  assert.deepEqual(span({ index: 0, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 0, end: 6 });
});

test("a piece span inside the file is the whole piece, relative to the file", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  assert.deepEqual(span({ index: 1, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 6, end: 22 });
});

test("a piece span is clipped at the end of the file", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  assert.deepEqual(span({ index: 2, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 22, end: 30 });
});

test("a piece span of a file that is the whole torrent is the span of the piece in the torrent", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  // A 40 byte torrent: the last piece holds 8 bytes.
  assert.deepEqual(span({ index: 2, fileOffset: 0, fileLength: 40, pieceLength: PIECE }), { start: 32, end: 40 });
});

test("a piece before, after or only touching the file has no span", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  assert.equal(span({ index: 0, fileOffset: 32, fileLength: 8, pieceLength: PIECE }), null);
  assert.equal(span({ index: 1, fileOffset: 32, fileLength: 8, pieceLength: PIECE }), null, "piece 1 ends where the file starts");
  assert.equal(span({ index: 3, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), null);
});

test("a piece span of bad input is null", { todo: "AC-2" }, () => {
  const span = exported("pieceSpanInFile");
  const good = { index: 1, fileOffset: 10, fileLength: 30, pieceLength: PIECE };
  assert.notEqual(span(good), null);
  for (const bad of [{ index: -1 }, { index: 1.5 }, { fileOffset: -1 }, { fileLength: 0 }, { pieceLength: 0 }]) {
    assert.equal(span({ ...good, ...bad }), null, JSON.stringify(bad));
  }
});

test("the byte just before a piece boundary is in the earlier piece and the boundary byte in the next", { todo: "AC-2" }, () => {
  const pieceAt = exported("pieceAt");
  assert.equal(pieceAt(0, PIECE), 0);
  assert.equal(pieceAt(PIECE - 1, PIECE), 0);
  assert.equal(pieceAt(PIECE, PIECE), 1);
});

test("a piece starts where the previous one ends, exclusive", { todo: "AC-2" }, () => {
  const pieceStart = exported("pieceStart");
  const pieceEnd = exported("pieceEnd");
  assert.equal(pieceStart(3, PIECE), 48);
  assert.equal(pieceEnd(0, PIECE), 16);
  for (const index of [0, 1, 7]) {
    assert.equal(pieceEnd(index, PIECE), pieceStart(index + 1, PIECE));
  }
});
