/**
 * @file The view of a `moov` through which its readers read numbers: a number that ends at the last byte is read, one that
 * ends past it is refused as damage of the file, and an offset that no file can state stays a fault of the program
 * (torrent-tv/meta#574, OpenSpec change `mp4-cut-size-table`).
 */

import assert from "node:assert/strict";
import test from "node:test";
import { movieBytes } from "../../services/media/container/mp4-movie-bytes.js";
import { isStated } from "../../utils/own-words.js";

/** Bytes that differ, the first with its high bit set, so that a signed and an unsigned reading differ. */
const BYTES = Buffer.from(Array.from({ length: 16 }, (_, at) => 0xf0 - at * 7));

/** Every read of a number that the view covers, with the bytes it takes. */
const READS = [
  ["readUInt16BE", 2], ["readInt16BE", 2], ["readUInt32BE", 4], ["readInt32BE", 4], ["readBigUInt64BE", 8],
  ["readBigInt64BE", 8], ["readDoubleBE", 8], ...[1, 2, 3, 4, 5, 6].map(width => ["readUIntBE", width, width])
];

for (const [name, width, ...rest] of READS) {
  const what = rest.length ? `${name} of ${width} bytes` : name;

  test(`${what} reads a number that ends at the last byte, as a Buffer does`, () => {
    const at = BYTES.length - width;
    assert.equal(movieBytes(BYTES)[name](at, ...rest), BYTES[name](at, ...rest));
  });

  test(`${what} refuses a number that ends one byte past the last with a statement`, () => {
    const view = movieBytes(BYTES.subarray(0, 12));
    // The bytes after the view are there in memory: the end of the view decides.
    assert.throws(() => view[name](12 - width + 1, ...rest),
      error => isStated(error) && /\b13\b/.test(error.message) && /\b12\b/.test(error.message));
  });

  test(`${what} leaves a negative, a NaN and a non-number offset to Node's own error`, () => {
    for (const at of [-1, Number.NaN, "0", null, {}]) {
      assert.throws(() => movieBytes(BYTES)[name](at, ...rest),
        error => !isStated(error) && error.code?.startsWith("ERR_"), `offset ${JSON.stringify(at) ?? at}`);
    }
  });
}

test("a text as an offset, whose sum with the width reads as a number past the end, stays a fault of the program", () => {
  assert.throws(() => movieBytes(BYTES).readUInt32BE("2"), error => !isStated(error) && error.code === "ERR_INVALID_ARG_TYPE");
});

test("the view reads the same memory, and neither the bytes given nor a part cut out of the view changes", () => {
  const bytes = Buffer.from(BYTES), view = movieBytes(bytes);
  bytes[0] = 1;
  assert.equal(view[0], 1);
  assert.equal(view.length, bytes.length);
  for (const plain of [bytes, view.subarray(0, 4)]) {
    assert.throws(() => plain.readUInt32BE(plain.length), error => !isStated(error) && error.code === "ERR_OUT_OF_RANGE");
  }
});
