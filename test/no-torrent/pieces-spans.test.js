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
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";

const PIECE = 16;

/** @param {string} name @returns {Function} */
function exported(name) {
  assert.equal(typeof pieces[name], "function", `pieces.js exports ${name}`);
  return pieces[name];
}

test("a half-open range gives the pieces of the same range with an inclusive end", () => {
  const halfOpen = exported("piecesOfHalfOpen");
  for (const [fileOffset, byteStart, byteEnd] of [[0, 0, 16], [0, 0, 17], [10, 0, 22], [10, 5, 6], [32, 0, 32], [7, -5, 40]]) {
    assert.deepEqual(
      halfOpen({ fileOffset, byteStart, byteEnd, pieceLength: PIECE }),
      pieces.piecesOf({ fileOffset, byteStart, byteEnd: byteEnd - 1, pieceLength: PIECE }),
      `[${byteStart}, ${byteEnd}) at file offset ${fileOffset}`
    );
  }
});

test("a half-open range ending exactly on a piece boundary does not reach the next piece", () => {
  const halfOpen = exported("piecesOfHalfOpen");
  assert.deepEqual(halfOpen({ fileOffset: 10, byteStart: 0, byteEnd: 22, pieceLength: PIECE }), { from: 0, to: 1 });
});

test("an empty or reversed half-open range, or a bad geometry, gives null", () => {
  const halfOpen = exported("piecesOfHalfOpen");
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 5, byteEnd: 5, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 5, byteEnd: 4, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: 8, pieceLength: 0 }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: 8, pieceLength: Number.NaN }), null);
  assert.equal(halfOpen({ fileOffset: -1, byteStart: 0, byteEnd: 8, pieceLength: PIECE }), null);
  assert.equal(halfOpen({ fileOffset: 0, byteStart: 0, byteEnd: Number.POSITIVE_INFINITY, pieceLength: PIECE }), null);
});

test("a piece span is clipped at the start of the file", () => {
  const span = exported("pieceSpanInFile");
  // The file is torrent bytes 10..39.
  assert.deepEqual(span({ index: 0, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 0, end: 6 });
});

test("a piece span inside the file is the whole piece, relative to the file", () => {
  const span = exported("pieceSpanInFile");
  assert.deepEqual(span({ index: 1, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 6, end: 22 });
});

test("a piece span is clipped at the end of the file", () => {
  const span = exported("pieceSpanInFile");
  assert.deepEqual(span({ index: 2, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), { start: 22, end: 30 });
});

test("a piece span of a file that is the whole torrent is the span of the piece in the torrent", () => {
  const span = exported("pieceSpanInFile");
  // A 40 byte torrent: the last piece holds 8 bytes.
  assert.deepEqual(span({ index: 2, fileOffset: 0, fileLength: 40, pieceLength: PIECE }), { start: 32, end: 40 });
});

test("a piece before, after or only touching the file has no span", () => {
  const span = exported("pieceSpanInFile");
  assert.equal(span({ index: 0, fileOffset: 32, fileLength: 8, pieceLength: PIECE }), null);
  assert.equal(span({ index: 1, fileOffset: 32, fileLength: 8, pieceLength: PIECE }), null, "piece 1 ends where the file starts");
  assert.equal(span({ index: 3, fileOffset: 10, fileLength: 30, pieceLength: PIECE }), null);
});

test("a piece span of bad input is null", () => {
  const span = exported("pieceSpanInFile");
  const good = { index: 1, fileOffset: 10, fileLength: 30, pieceLength: PIECE };
  assert.notEqual(span(good), null);
  for (const bad of [{ index: -1 }, { index: 1.5 }, { fileOffset: -1 }, { fileLength: 0 }, { pieceLength: 0 }]) {
    assert.equal(span({ ...good, ...bad }), null, JSON.stringify(bad));
  }
});

test("the byte just before a piece boundary is in the earlier piece and the boundary byte in the next", () => {
  const pieceAt = exported("pieceAt");
  assert.equal(pieceAt(0, PIECE), 0);
  assert.equal(pieceAt(PIECE - 1, PIECE), 0);
  assert.equal(pieceAt(PIECE, PIECE), 1);
});

test("a piece starts where the previous one ends, exclusive", () => {
  const pieceStart = exported("pieceStart");
  const pieceEnd = exported("pieceEnd");
  assert.equal(pieceStart(3, PIECE), 48);
  assert.equal(pieceEnd(0, PIECE), 16);
  for (const index of [0, 1, 7]) {
    assert.equal(pieceEnd(index, PIECE), pieceStart(index + 1, PIECE));
  }
});

/** The files of a torrent in index order, one after another, as a torrent lays them out. */
function torrentOf(pieceLength, lengths) {
  let length = 0;
  const files = lengths.map(size => {
    const file = { offset: length, length: size };
    length += size;
    return file;
  });
  return { pieceLength, length, files };
}

/** The bytes of a piece by the rule of `2a9c2e02`: every file of the torrent is looked at. */
function scanningBytesOfPiece(torrent, piece) {
  const pieceLength = Number(torrent.pieceLength);
  const length = Number(torrent.length);
  if (!(pieceLength > 0) || !(length > 0)) return [];
  const start = pieces.pieceStart(piece, pieceLength);
  const end = Math.min(length, pieces.pieceEnd(piece, pieceLength)) - 1;
  const arrived = [];
  (torrent.files ?? []).forEach((file, fileIndex) => {
    const from = Math.max(start, file.offset), to = Math.min(end, file.offset + file.length - 1);
    if (to >= from) arrived.push({ fileIndex, start: from - file.offset, end: to - file.offset });
  });
  return arrived;
}

function bytesOfPiece(torrent, piece) {
  assert.equal(typeof pieces.bytesOfPiece, "function", "pieces.js does not say which bytes of which files a piece holds");
  return pieces.bytesOfPiece(torrent, piece);
}

test("a piece over several small and empty files names the bytes of each file that has any", () => {
  const torrent = torrentOf(10, [0, 4, 0, 0, 3, 8, 0, 25, 0]);
  assert.deepEqual(bytesOfPiece(torrent, 0),
    [{ fileIndex: 1, start: 0, end: 3 }, { fileIndex: 4, start: 0, end: 2 }, { fileIndex: 5, start: 0, end: 2 }]);
  assert.deepEqual(bytesOfPiece(torrent, 1), [{ fileIndex: 5, start: 3, end: 7 }, { fileIndex: 7, start: 0, end: 4 }]);
  assert.deepEqual(bytesOfPiece(torrent, 2), [{ fileIndex: 7, start: 5, end: 14 }]);
  assert.deepEqual(bytesOfPiece(torrent, 3), [{ fileIndex: 7, start: 15, end: 24 }]);
  assert.deepEqual(bytesOfPiece(torrent, 4), []);
});

test("a piece of a torrent without a usable geometry or without files names nothing", () => {
  const files = torrentOf(10, [30]).files;
  for (const torrent of [{ pieceLength: 0, length: 30, files }, { length: 30, files }, { pieceLength: 10, length: 0, files },
    { pieceLength: 10, files }, { pieceLength: 10, length: 30 }, { pieceLength: 10, length: 30, files: [] }]) {
    assert.deepEqual(bytesOfPiece(torrent, 0), [], JSON.stringify(torrent));
  }
});

test("generated torrents name the same bytes of each piece as a look at every file does", () => {
  let value = 1;
  const below = limit => {
    value = (value * 48271) % 2147483647;
    return value % limit;
  };
  for (let run = 0; run < 500; run++) {
    const pieceLength = 1 + below(16);
    // Empty, smaller than a piece, exactly a piece and over several pieces.
    const lengths = Array.from({ length: below(30) },
      () => [0, below(pieceLength), pieceLength, pieceLength * (1 + below(4)) + below(pieceLength)][below(4)]);
    const torrent = torrentOf(pieceLength, lengths);
    for (let piece = -1; piece <= Math.ceil(torrent.length / pieceLength) + 1; piece++) {
      assert.deepEqual(bytesOfPiece(torrent, piece), scanningBytesOfPiece(torrent, piece),
        `piece ${piece} of ${pieceLength} bytes over files of ${lengths.join(",")}`);
    }
  }
});

test("naming the files of every arrived piece takes time in proportion to the files", async () => {
  await assertGrowsInProportion(1000, async size => {
    const torrent = torrentOf(16, Array.from({ length: size }, () => 16));
    return async () => () => {
      for (let piece = 0; piece < size; piece++) assert.equal(bytesOfPiece(torrent, piece).length, 1);
    };
  });
});
