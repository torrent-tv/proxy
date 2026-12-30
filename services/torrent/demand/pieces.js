/**
 * @file The one place bytes become piece numbers.
 *
 * Everything else counts in bytes. A piece is what the protocol hashes and what
 * memory is allocated in, and nothing outside these functions should have to
 * know its length. Before 2026-09-02 the division was done in three places —
 * the memory allowance, the reader's window, the eviction ceiling — each
 * rounding down on its own, and the rounding was where a real failure lived:
 * with 16 MiB pieces a 64 MB allowance is four places while two readers asking
 * for 96 MB each want six, and the shortage was invisible because both figures
 * had already been floored.
 *
 * Pure arithmetic: numbers, and in `bytesOfPiece` the lengths and offsets a
 * torrent states. No client, nothing to stub.
 *
 * Conventions. A byte offset is torrent-absolute unless its name says it is
 * relative to a file. A piece index is an integer. An end named `byteEnd` is
 * inclusive, except in `piecesOfHalfOpen`, whose `byteEnd` is one past the last
 * byte; an end named `end` is half-open, `[start, end)`. Each caller keeps
 * the convention of its own data and picks the function that matches it. The
 * functions taking an object return null for bad geometry; the scalars
 * (`pieceAt`, `pieceStart`, `pieceEnd`, `pieceCount`) check nothing and
 * allocate nothing: the held-bytes read path calls the first three once per
 * piece, and every caller has already checked the piece length.
 */

/**
 * The pieces that hold a byte range of a file.
 *
 * Inclusive at both ends, because a byte range that ends inside a piece still
 * needs that whole piece: the protocol delivers and verifies nothing smaller.
 *
 * @param {object} params
 * @param {number} params.fileOffset - Where the file starts within the torrent.
 * @param {number} params.byteStart - First byte wanted, relative to the file.
 * @param {number} params.byteEnd - Last byte wanted, relative to the file.
 * @param {number} params.pieceLength
 * @returns {{ from: number, to: number } | null} Null when the range is not a
 *   range, or the piece length is not usable.
 */
export function piecesOf({ fileOffset, byteStart, byteEnd, pieceLength }) {
  if (!Number.isFinite(pieceLength) || pieceLength <= 0) {
    return null;
  }
  if (!Number.isFinite(fileOffset) || fileOffset < 0) {
    return null;
  }
  if (!Number.isFinite(byteStart) || !Number.isFinite(byteEnd) || byteEnd < byteStart) {
    return null;
  }
  return {
    from: Math.floor((fileOffset + Math.max(0, byteStart)) / pieceLength),
    to: Math.floor((fileOffset + byteEnd) / pieceLength)
  };
}

/**
 * The pieces that hold a half-open byte range of a file.
 *
 * The same answer as `piecesOf` with `byteEnd - 1`: a range that ends exactly on
 * a piece boundary does not reach the next piece.
 *
 * @param {object} params
 * @param {number} params.fileOffset - Where the file starts within the torrent.
 * @param {number} params.byteStart - First byte wanted, relative to the file.
 * @param {number} params.byteEnd - One past the last byte wanted, relative to the file.
 * @param {number} params.pieceLength
 * @returns {{ from: number, to: number } | null} Inclusive piece indexes. Null
 *   when the range is empty or not a range, or the geometry is not usable.
 */
export function piecesOfHalfOpen({ fileOffset, byteStart, byteEnd, pieceLength }) {
  if (!Number.isFinite(byteStart) || !Number.isFinite(byteEnd) || byteEnd <= Math.max(0, byteStart)) {
    return null;
  }
  return piecesOf({ fileOffset, byteStart, byteEnd: byteEnd - 1, pieceLength });
}

/**
 * The part of one piece that lies inside a file.
 *
 * The first piece of a file usually starts before it and the last usually ends
 * after it, and the last piece of the torrent is shorter than the rest; the
 * span is what is left once both are cut away. With `fileOffset: 0` and the
 * torrent length as `fileLength` it is the span of a piece within the torrent.
 *
 * @param {object} params
 * @param {number} params.index - Piece index within the torrent.
 * @param {number} params.fileOffset - Where the file starts within the torrent.
 * @param {number} params.fileLength
 * @param {number} params.pieceLength
 * @returns {{ start: number, end: number } | null} Half-open, relative to the
 *   file. Null for bad geometry and for a piece that does not touch the file.
 */
export function pieceSpanInFile({ index, fileOffset, fileLength, pieceLength }) {
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }
  if (!Number.isFinite(pieceLength) || pieceLength <= 0) {
    return null;
  }
  if (!Number.isFinite(fileOffset) || fileOffset < 0 || !Number.isFinite(fileLength) || fileLength <= 0) {
    return null;
  }
  const start = Math.max(fileOffset, pieceStart(index, pieceLength));
  const end = Math.min(fileOffset + fileLength, pieceEnd(index, pieceLength));
  if (end <= start) {
    return null;
  }
  return { start: start - fileOffset, end: end - fileOffset };
}

/**
 * The piece that holds a byte.
 *
 * @param {number} byte - Torrent-absolute.
 * @param {number} pieceLength - Positive; not checked.
 * @returns {number}
 */
export function pieceAt(byte, pieceLength) {
  return Math.floor(byte / pieceLength);
}

/**
 * The first byte of a piece.
 *
 * @param {number} index
 * @param {number} pieceLength - Positive; not checked.
 * @returns {number} Torrent-absolute.
 */
export function pieceStart(index, pieceLength) {
  return index * pieceLength;
}

/**
 * One past the last byte of a piece, which is the first byte of the next one.
 * The last piece of a torrent can be shorter; the caller clips to the length.
 *
 * @param {number} index
 * @param {number} pieceLength - Positive; not checked.
 * @returns {number} Torrent-absolute, exclusive.
 */
export function pieceEnd(index, pieceLength) {
  return (index + 1) * pieceLength;
}

/**
 * How many pieces a torrent of a length has; the last can be shorter.
 *
 * @param {number} length - Bytes of the whole torrent.
 * @param {number} pieceLength - Positive; not checked.
 * @returns {number} 0 for a length of 0.
 */
export function pieceCount(length, pieceLength) {
  return Math.ceil(length / pieceLength);
}

/**
 * The bytes of one piece, as each file it covers counts them: what a reader
 * waiting for named bytes compares against, so a piece of another part of the
 * file wakes nobody (torrent-tv/meta#178).
 *
 * Files lie in the torrent in index order, so their last bytes do not decrease,
 * empty files included: the first file the piece reaches is found by halving,
 * and no file beyond the piece is read.
 *
 * @param {object} torrent - `pieceLength`, `length` and `files`, each file with
 *   its `offset` in the torrent and its `length`.
 * @param {number} piece
 * @returns {Array<{ fileIndex: number, start: number, end: number }>} Inclusive,
 *   relative to each file, in file-index order.
 */
export function bytesOfPiece(torrent, piece) {
  const pieceLength = Number(torrent.pieceLength);
  const length = Number(torrent.length);
  if (!(pieceLength > 0) || !(length > 0)) return [];
  const start = pieceStart(piece, pieceLength);
  const end = Math.min(length, pieceEnd(piece, pieceLength)) - 1;
  const files = torrent.files ?? [];
  let first = 0;
  let past = files.length;
  while (first < past) {
    const middle = Math.floor((first + past) / 2);
    if (files[middle].offset + files[middle].length - 1 < start) first = middle + 1;
    else past = middle;
  }
  const arrived = [];
  for (let fileIndex = first; fileIndex < files.length && files[fileIndex].offset <= end; fileIndex++) {
    const file = files[fileIndex];
    const from = Math.max(start, file.offset), to = Math.min(end, file.offset + file.length - 1);
    if (to >= from) arrived.push({ fileIndex, start: from - file.offset, end: to - file.offset });
  }
  return arrived;
}

/**
 * How many pieces a number of bytes needs, at worst.
 *
 * At worst, because a range of one byte can still straddle two pieces. Used
 * where a budget in bytes has to be turned into places, and rounding the other
 * way would promise room that is not there.
 *
 * @param {number} bytes
 * @param {number} pieceLength
 * @returns {number}
 */
export function piecesNeededFor(bytes, pieceLength) {
  if (!Number.isFinite(pieceLength) || pieceLength <= 0 || !Number.isFinite(bytes) || bytes <= 0) {
    return 0;
  }
  return Math.ceil(bytes / pieceLength) + 1;
}

/**
 * How many whole pieces fit in a number of bytes.
 *
 * The other direction, and it rounds DOWN: a budget buys only the places it can
 * pay for in full.
 *
 * @param {number} bytes
 * @param {number} pieceLength
 * @returns {number}
 */
export function piecesWithin(bytes, pieceLength) {
  if (!Number.isFinite(pieceLength) || pieceLength <= 0 || !Number.isFinite(bytes) || bytes <= 0) {
    return 0;
  }
  return Math.floor(bytes / pieceLength);
}

/**
 * Split a byte range into a few ranges, nearest to a point first.
 *
 * For the gap behind the playhead. WebTorrent walks a selection from its start
 * upwards — `for (piece = next.from + next.offset; piece <= next.to; piece++)` —
 * so one claim over everything behind the viewer would be fetched from the
 * beginning of the file, which is the end furthest from where a backward seek
 * would land. Split, and the part nearest the playhead is stated first.
 *
 * @param {object} params
 * @param {number} params.byteStart - First byte of the gap.
 * @param {number} params.byteEnd - Last byte of the gap, nearest the playhead.
 * @param {number} params.parts - How many ranges to split into.
 * @returns {Array<{ byteStart: number, byteEnd: number }>} Nearest first.
 */
export function nearestFirst({ byteStart, byteEnd, parts }) {
  if (!Number.isFinite(byteStart) || !Number.isFinite(byteEnd) || byteEnd < byteStart) {
    return [];
  }
  const count = Number.isInteger(parts) && parts > 0 ? parts : 1;
  const total = byteEnd - byteStart + 1;
  const each = Math.ceil(total / count);
  const ranges = [];
  for (let end = byteEnd; end >= byteStart; end -= each) {
    ranges.push({ byteStart: Math.max(byteStart, end - each + 1), byteEnd: end });
  }
  return ranges;
}

/**
 * Byte ranges joined wherever the gap between two of them is shorter than a
 * piece: the pieces they hold are the same, and there are fewer of them.
 *
 * A gap shorter than a piece cannot hold a whole piece, so every piece it
 * touches is touched by a range beside it. The soundtrack of an AVI read from
 * its own packets is a range for each packet that lies more than
 * `RANGE_COST_BYTES` from the next, interleaved with the picture's
 * bytes: field 2026-10-10 (torrent-tv/meta#166), a map of 350 191 zones took
 * 20.8 s to reach the torrent thread and grew its heap to 818 MB, for pieces of
 * 4 MiB that the whole soundtrack touches anyway.
 *
 * @param {Array<[number, number]>} ranges - Inclusive byte ranges in ascending order.
 * @param {number} pieceLength
 * @returns {Array<[number, number]>} The same ranges when the piece length is not usable.
 */
export function joinedWithinPieces(ranges, pieceLength) {
  if (!Number.isFinite(pieceLength) || pieceLength <= 0) return ranges;
  const joined = [];
  for (const [start, end] of ranges) {
    const previous = joined.at(-1);
    if (previous && start >= previous[0] && start - previous[1] - 1 < pieceLength) previous[1] = Math.max(previous[1], end);
    else joined.push([start, end]);
  }
  return joined;
}
