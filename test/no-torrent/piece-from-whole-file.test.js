/**
 * @file A piece read out of the files it was assembled into.
 *
 * Without this a whole file is a second copy of bytes the piece store also
 * holds, and neither copy can be dropped. With it the spilled copy is a
 * duplicate and can go — one episode on the field host of 2026-09-11 was
 * 1417 MB of segments beside 1424 MB of spilled pieces — and a torrent can be
 * destroyed and added again without fetching a byte.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pieceFromWholeFiles, pieceIsInWholeFiles } from "../../services/storage/files/piece-from-whole-file.js";
import * as pieces from "../../services/torrent/demand/pieces.js";

const PIECE = 16;

/** The piece geometry the torrent component hands storage; storage does not import it. */
const pieceSpan = pieces.pieceSpanInFile;

/**
 * Two files laid end to end, as a torrent lays them out, with a piece straddling
 * the boundary between them.
 *
 * @returns {Promise<{ root: string, files: object[], length: number, bytes: Buffer }>}
 */
async function twoFiles() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "piece-of-whole-"));
  const first = Buffer.alloc(20, 1);
  const second = Buffer.alloc(24, 2);
  await fs.writeFile(path.join(root, "0"), first);
  await fs.writeFile(path.join(root, "1"), second);
  return {
    root,
    files: [
      { offset: 0, length: first.length },
      { offset: first.length, length: second.length }
    ],
    length: first.length + second.length,
    bytes: Buffer.concat([first, second])
  };
}

/**
 * @param {string} root
 * @param {number[]} whole - Which file indexes this proxy holds whole.
 * @returns {(fileIndex: number) => { path: string, length: number } | null}
 */
const holds = (root, whole) => (fileIndex) =>
  whole.includes(fileIndex) ? { path: path.join(root, String(fileIndex)), length: 0 } : null;

test("a piece inside one file comes back byte for byte", async () => {
  const { root, files, length, bytes } = await twoFiles();
  try {
    const piece = await pieceFromWholeFiles({
      index: 0,
      pieceLength: PIECE,
      length,
      files,
      wholeFileAt: holds(root, [0, 1]), pieceSpan
    });
    assert.deepEqual(piece, bytes.subarray(0, PIECE));
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("a piece straddling two files is stitched from both", async () => {
  const { root, files, length, bytes } = await twoFiles();
  try {
    // Piece 1 covers bytes 16..31: four from the first file, twelve from the
    // second.
    const piece = await pieceFromWholeFiles({
      index: 1,
      pieceLength: PIECE,
      length,
      files,
      wholeFileAt: holds(root, [0, 1]), pieceSpan
    });
    assert.deepEqual(piece, bytes.subarray(PIECE, PIECE * 2));
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("the last piece is read to the end of the torrent and no further", async () => {
  const { root, files, length, bytes } = await twoFiles();
  try {
    // 44 bytes in pieces of 16: the last piece is 12 long.
    const piece = await pieceFromWholeFiles({
      index: 2,
      pieceLength: PIECE,
      length,
      files,
      wholeFileAt: holds(root, [0, 1]), pieceSpan
    });
    assert.equal(piece.length, 12);
    assert.deepEqual(piece, bytes.subarray(32));
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("a piece any part of which is not held whole is refused, not half read", async () => {
  const { root, files, length } = await twoFiles();
  try {
    // Only the first file is here; piece 1 straddles both. Half a piece is
    // worse than none: the layer above would hash it and mark it bad.
    const piece = await pieceFromWholeFiles({
      index: 1,
      pieceLength: PIECE,
      length,
      files,
      wholeFileAt: holds(root, [0]), pieceSpan
    });
    assert.equal(piece, null);
    assert.equal(
      pieceIsInWholeFiles({ index: 1, pieceLength: PIECE, length, files, wholeFileAt: holds(root, [0]), pieceSpan }),
      false
    );
    // And one wholly inside the file that IS held is both readable and known to
    // be a duplicate of what is on the spill.
    assert.equal(
      pieceIsInWholeFiles({ index: 0, pieceLength: PIECE, length, files, wholeFileAt: holds(root, [0]), pieceSpan }),
      true
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("the span of a piece comes from the function the caller passes, asked for the whole torrent", async () => {
  const { root, files, length, bytes } = await twoFiles();
  try {
    const asked = [];
    // A span of the first 8 bytes of piece 0: the piece read is what the span says.
    const narrow = request => {
      asked.push(request);
      return { start: 0, end: 8 };
    };
    const args = { index: 0, pieceLength: PIECE, length, files, wholeFileAt: holds(root, [0, 1]), pieceSpan: narrow };
    assert.deepEqual(await pieceFromWholeFiles(args), bytes.subarray(0, 8));
    assert.equal(pieceIsInWholeFiles(args), true);
    assert.deepEqual(asked[0], { index: 0, fileOffset: 0, fileLength: length, pieceLength: PIECE });
    assert.equal(asked.length, 2);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("a piece the span function does not place in the torrent is not read and not known", async () => {
  const { root, files, length } = await twoFiles();
  try {
    const args = { index: 0, pieceLength: PIECE, length, files, wholeFileAt: holds(root, [0, 1]), pieceSpan: () => null };
    assert.equal(await pieceFromWholeFiles(args), null);
    assert.equal(pieceIsInWholeFiles(args), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

/**
 * A torrent of files of the lengths given, each holding bytes of its own, all on disk; `missing` are the indexes this
 * proxy does not hold whole. A file of zero length is never held.
 */
async function manyFiles(lengths, missing = []) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "piece-of-many-"));
  const parts = lengths.map((length, index) => Buffer.alloc(length, index + 1));
  let offset = 0;
  const files = lengths.map((length) => {
    const file = { offset, length };
    offset += length;
    return file;
  });
  await Promise.all(parts.map((part, index) => fs.writeFile(path.join(root, String(index)), part)));
  const held = lengths.map((length, index) => (length > 0 && !missing.includes(index) ? index : -1));
  return { root, files, length: offset, bytes: Buffer.concat(parts), wholeFileAt: holds(root, held) };
}

/** Three, zero, 30, zero, zero, 5, 60, zero, 2 and 11 bytes: a piece lies in one file, over two and over many. */
const UNEVEN = [3, 0, 30, 0, 0, 5, 60, 0, 2, 11, 0];

test("every piece of files of uneven and zero length comes back byte for byte", async () => {
  const { root, files, length, bytes, wholeFileAt } = await manyFiles(UNEVEN);
  try {
    for (let index = 0; index < Math.ceil(length / PIECE); index += 1) {
      const args = { index, pieceLength: PIECE, length, files, wholeFileAt, pieceSpan };
      assert.equal(pieceIsInWholeFiles(args), true, `piece ${index}`);
      assert.deepEqual(await pieceFromWholeFiles(args), bytes.subarray(index * PIECE, (index + 1) * PIECE), `piece ${index}`);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("a piece over many files with one in the middle not held is refused, and its neighbours are not", async () => {
  // Bytes 0..2 are file 0, 3..32 file 2, 33..37 file 5: piece 2 (32..47) lies over files 2, 5 and 6.
  const { root, files, length, wholeFileAt } = await manyFiles(UNEVEN, [5]);
  try {
    const answers = [];
    for (let index = 0; index < 4; index += 1) {
      const args = { index, pieceLength: PIECE, length, files, wholeFileAt, pieceSpan };
      const piece = await pieceFromWholeFiles(args);
      assert.equal(pieceIsInWholeFiles(args), piece !== null);
      answers.push(piece !== null);
    }
    assert.deepEqual(answers, [true, true, false, true]);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("a piece the files do not reach to the end of is not held", async () => {
  const { root, files, length, wholeFileAt } = await manyFiles([10, 10]);
  try {
    const args = { index: 1, pieceLength: PIECE, length: length + PIECE, files, wholeFileAt, pieceSpan };
    assert.equal(pieceIsInWholeFiles(args), false);
    assert.equal(await pieceFromWholeFiles(args), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});

test("no buffer is taken for a piece of a file that is not held", async () => {
  const bytes = Number.MAX_SAFE_INTEGER;
  const args = { index: 0, pieceLength: bytes, length: bytes, files: [{ offset: 0, length: bytes }],
    wholeFileAt: () => null, pieceSpan };
  assert.equal(await pieceFromWholeFiles(args), null);
});

/** The entries of the file list read while every piece of `count` files of one piece each is looked for. */
async function entriesRead(count, look, wholeFileAt = () => null) {
  let reads = 0;
  const files = new Proxy(Array.from({ length: count }, (_, index) => ({ offset: index * PIECE, length: PIECE })), {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    }
  });
  for (let index = 0; index < count; index += 1) {
    await look({ index, pieceLength: PIECE, length: count * PIECE, files, wholeFileAt, pieceSpan });
  }
  return reads;
}

for (const [name, look] of Object.entries({ pieceIsInWholeFiles, pieceFromWholeFiles })) {
  test(`${name}: 16 times the pieces and files read less than 64 times the entries of the file list`, async () => {
      const few = await entriesRead(64, look);
      const many = await entriesRead(1024, look);
      assert.ok(few > 0);
      assert.ok(many < 64 * few, `${few} entries read for 64 pieces and files, ${many} for 1024`);
    });
}

for (const [name, look] of Object.entries({ pieceIsInWholeFiles, pieceFromWholeFiles })) {
  test(`${name}: no file after those of the piece is read from the list`, async () => {
    const few = await entriesRead(64, look, () => ({ path: os.devNull }));
    const many = await entriesRead(1024, look, () => ({ path: os.devNull }));
    assert.ok(many < 64 * few, `${few} entries read for 64 held pieces and files, ${many} for 1024`);
  });
}

for (const [name, break_] of Object.entries({
  "is shorter on disk than the torrent says": (root) => fs.truncate(path.join(root, "1"), 5),
  "cannot be opened": (root) => fs.rm(path.join(root, "1"))
})) {
  test(`a piece of a held file that ${name} is refused`, async () => {
    const { root, files, length } = await twoFiles();
    try {
      await break_(root);
      const args = { index: 1, pieceLength: PIECE, length, files, wholeFileAt: holds(root, [0, 1]), pieceSpan };
      assert.equal(await pieceFromWholeFiles(args), null);
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
    }
  });
}
