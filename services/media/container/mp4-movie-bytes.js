/**
 * @file The bytes of a `moov` as its readers read them: no number that a `read...BE` method takes is read past
 * the last byte that is there (torrent-tv/meta#574). A single byte read by its index (`moov[at]`) is not compared: past
 * the end it is `undefined`, as in any `Buffer`.
 *
 * The file says where a number lies: by the end a box states, by the count of a table, by the size of the box before it.
 * The `moov` may hold fewer bytes than that. Node answers such a read with a `RangeError`, which counts as a fault of the
 * program and not of the file, so the end is compared here, once for every reader.
 */

import { Statement } from "../../../utils/own-words.js";

/** An offset that is negative or no number is a fault of the program: it passes, and Node refuses it with its own error. */
function assertHeld(bytes, at, width) {
  if (typeof at === "number" && at + width > bytes.length) {
    throw new Statement(`MP4 moov is truncated: a field ends at byte ${at + width}, ${bytes.length} held.`);
  }
}

/** Never constructed: {@link movieBytes} makes a view. A part cut out of it (`subarray`) is a plain `Buffer`. */
class MovieBytes extends Buffer {
  readUInt16BE(at) { assertHeld(this, at, 2); return super.readUInt16BE(at); }
  readInt16BE(at) { assertHeld(this, at, 2); return super.readInt16BE(at); }
  readUIntBE(at, width) { assertHeld(this, at, width); return super.readUIntBE(at, width); }
  readUInt32BE(at) { assertHeld(this, at, 4); return super.readUInt32BE(at); }
  readInt32BE(at) { assertHeld(this, at, 4); return super.readInt32BE(at); }
  readBigUInt64BE(at) { assertHeld(this, at, 8); return super.readBigUInt64BE(at); }
  readBigInt64BE(at) { assertHeld(this, at, 8); return super.readBigInt64BE(at); }
  readDoubleBE(at) { assertHeld(this, at, 8); return super.readDoubleBE(at); }
}

/**
 * @param {Buffer} moov - The bytes of the box that are there; left as they are.
 * @returns {Buffer} A view of the same memory, whose reads of a number past its end are refused with a `Statement`.
 */
export function movieBytes(moov) {
  return Object.setPrototypeOf(moov.subarray(), MovieBytes.prototype);
}
