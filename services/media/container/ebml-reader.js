/**
 * @file Minimal EBML reader — the encoding Matroska/WebM are built from.
 *
 * Only what a keyframe index needs: walk elements, read unsigned integers,
 * descend into containers. Deliberately not a general EBML implementation.
 *
 * Why not the `ebml` npm package (MIT, otherwise fine): its decoder is a
 * *stream* decoder — it must be fed the file from byte zero. We read two small
 * ranges out of a multi-gigabyte torrent-backed file and never the whole thing,
 * so a parser that starts mid-file is exactly what we need and exactly what it
 * cannot do (verified 2026-08-02: feeding it the Cues range throws
 * "Unrepresentable length"). The element encoding itself is small enough to
 * implement directly, so we do — the shape follows the Matroska specification
 * and the same logic those libraries implement.
 */

/**
 * A variable-length integer, as EBML encodes both element ids and sizes.
 *
 * The first set bit of the leading byte marks the width: `1xxxxxxx` is one
 * byte, `01xxxxxx` two, and so on up to eight. For a SIZE the marker bit is
 * removed and the remainder is the value; for an ID the bytes are kept intact,
 * because the id *is* those bytes (that is how `0x1C53BB6B` identifies Cues).
 *
 * @param {Buffer} buffer
 * @param {number} offset
 * @param {boolean} keepMarker - True for ids, false for sizes.
 * @returns {{ value: number, length: number } | null} Null when truncated or malformed.
 */
export function readVint(buffer, offset, keepMarker) {
  if (offset >= buffer.length) {
    return null;
  }
  const first = buffer[offset];
  if (first === 0) {
    return null; // No marker bit in the first byte: not a valid vint start.
  }
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    length += 1;
    mask >>= 1;
  }
  if (length > 8 || offset + length > buffer.length) {
    return null;
  }
  let value = keepMarker ? first : first & (mask - 1);
  for (let index = 1; index < length; index += 1) {
    // Values beyond 2^53 cannot be represented exactly; sizes and positions in
    // real files stay far below that, so plain arithmetic is safe here.
    value = value * 256 + buffer[offset + index];
  }
  return { value, length };
}

/**
 * An element of a buffer: its id, the offset of its payload, the size it states,
 * and one past the last byte of the payload that lies inside what holds the
 * element — less than the stated size reaches where that runs past it.
 *
 * @typedef {{ id: number, dataOffset: number, size: number, limit: number }} BufferElement
 */

/**
 * Iterate the elements directly inside `buffer`, without descending.
 *
 * An element whose payload runs past `end` is still yielded (its header is
 * intact and the caller may only need the id), but iteration stops after it.
 *
 * @param {Buffer} buffer
 * @param {number} [start=0]
 * @param {number} [end=buffer.length]
 * @yields {BufferElement}
 */
export function* iterateElements(buffer, start = 0, end = buffer.length) {
  const held = Math.min(end, buffer.length);
  let offset = start;
  while (offset < end) {
    const id = readVint(buffer, offset, true);
    if (!id) {
      return;
    }
    const size = readVint(buffer, offset + id.length, false);
    if (!size) {
      return;
    }
    const dataOffset = offset + id.length + size.length;
    yield { id: id.value, dataOffset, size: size.value, limit: Math.min(held, dataOffset + size.value) };
    if (dataOffset + size.value > end) {
      return; // Truncated payload — nothing dependable follows it.
    }
    offset = dataOffset + size.value;
  }
}

/** The most bytes an integer has (RFC 8794 §7.1, §7.2). */
const MAX_INTEGER_BYTES = 8;

/**
 * Whether an element can be read as an integer: of at most eight bytes, all of
 * them before `limit`.
 *
 * @param {{ dataOffset: number, size: number | null }} element
 * @param {number} limit - One past the last byte that is the element's to have.
 * @returns {boolean}
 */
export function statesInteger({ dataOffset, size }, limit) {
  return size !== null && size <= MAX_INTEGER_BYTES && dataOffset + size <= limit;
}

/**
 * Read an EBML unsigned integer payload (big-endian, variable width).
 *
 * @param {Buffer} buffer
 * @param {{ dataOffset: number, size: number, limit: number }} element
 * @returns {number | null} Null where the element is no integer ({@link statesInteger}).
 */
export function readUint(buffer, element) {
  if (!statesInteger(element, element.limit)) {
    return null;
  }
  let value = 0;
  for (let at = element.dataOffset; at < element.limit; at += 1) {
    value = value * 256 + buffer[at];
  }
  return value;
}

/**
 * An EBML float, which RFC 9559 §11.3.3 allows to be 4 or 8 bytes, big-endian
 * IEEE 754, and 0 bytes for the value zero.
 *
 * Needed because Matroska writes `Duration` as a float, not as an integer:
 * reading it with {@link readUint} yields the bit pattern rather than the
 * number. Any other size, or one that runs past what holds the element, is
 * malformed and answered with null rather than a guess.
 *
 * @param {Buffer} buffer
 * @param {{ dataOffset: number, size: number, limit: number }} element
 * @returns {number | null}
 */
export function readFloat(buffer, { dataOffset, size, limit }) {
  if (dataOffset + size > limit) {
    return null;
  }
  if (size === 0) {
    return 0;
  }
  if (size === 4) {
    return buffer.readFloatBE(dataOffset);
  }
  if (size === 8) {
    return buffer.readDoubleBE(dataOffset);
  }
  return null;
}
