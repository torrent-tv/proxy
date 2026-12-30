/**
 * @file Reading one piece of a torrent out of the files it has already been
 * assembled into.
 *
 * THE KEYSTONE OF KEEPING WHOLE FILES AT ALL. Without it a whole file is a
 * second copy of bytes the piece store is also holding, and neither copy can be
 * dropped: the store cannot drop its own because it is what every piece read
 * goes to, and the file cannot be dropped because it is what a torrent-free read
 * goes to. With it the store has a place to fall back to, so
 *
 *   1. the spilled copy of a whole file is redundant and can go — the film stops
 *      being on the disk twice, which on the field host of 2026-09-11 was
 *      1417 MB of segments plus 1424 MB of spilled pieces for one episode;
 *   2. the torrent can be destroyed with its store and added again later
 *      without fetching a byte: what it verifies, it reads from here.
 *
 * A piece is a byte range of the torrent, and the torrent's files are laid end
 * to end in that same space — so a piece belongs to one file, or straddles the
 * boundary between two. Both cases are the same walk.
 */

import fs from "node:fs/promises";

/**
 * Read one piece out of whole files, or answer null.
 *
 * Null when any part of the piece is in a file this proxy does not hold whole:
 * a piece half read is worse than a piece not read, because the layer above
 * would hash it and mark the piece bad.
 *
 * @param {object} params
 * @param {number} params.index - The piece.
 * @param {number} params.pieceLength - Every piece but the last is this long.
 * @param {number} params.length - What the whole torrent weighs.
 * @param {Array<{ offset: number, length: number }>} params.files - The
 *   torrent's files in order, as it lays them out.
 * @param {(fileIndex: number) => { path: string, length: number } | null} params.wholeFileAt
 * @param {(params: { index: number, fileOffset: number, fileLength: number, pieceLength: number }) => { start: number, end: number } | null} params.pieceSpan
 *   - Where the piece lies in the torrent, half-open (`pieceSpanInFile` of
 *   `torrent/demand/pieces.js`, which storage cannot import, so the caller passes it).
 *   Null when the piece is not in the torrent.
 * @returns {Promise<Buffer | null>}
 */
export async function pieceFromWholeFiles({ index, pieceLength, length, files, wholeFileAt, pieceSpan }) {
  const found = partsOfPiece({ index, pieceLength, length, files, wholeFileAt, pieceSpan });
  if (!found) {
    return null;
  }
  // Taken only when every part is held: most pieces of a new torrent are not,
  // and a buffer per piece blocked the thread (torrent-tv/meta#588).
  const piece = Buffer.allocUnsafe(found.length);
  for (const { path, at, count, position } of found.parts) {
    let handle = null;
    try {
      handle = await fs.open(path, "r");
      const { bytesRead } = await handle.read(piece, at, count, position);
      if (bytesRead !== count) {
        return null;
      }
    } catch {
      return null;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
  return piece;
}

/**
 * Where the bytes of one piece are in whole files, or null when any of them is
 * not there. The files lie end to end in order, so the first one of the piece is
 * found by halving the list and the others follow it; no other file is read.
 */
function partsOfPiece({ index, pieceLength, length, files, wholeFileAt, pieceSpan }) {
  if (!Array.isArray(files) || files.length === 0 || !(pieceLength > 0)) {
    return null;
  }
  const span = pieceSpan({ index, fileOffset: 0, fileLength: length, pieceLength });
  if (!span) {
    return null;
  }
  const startOf = (file) => Number(file?.offset ?? 0);
  const endOf = (file) => startOf(file) + Number(file?.length ?? 0);
  // The first file that ends after the piece begins.
  let low = 0;
  let high = files.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (endOf(files[middle]) > span.start) high = middle;
    else low = middle + 1;
  }
  const parts = [];
  let covered = 0;
  for (let fileIndex = low; fileIndex < files.length; fileIndex += 1) {
    const file = files[fileIndex];
    const fileStart = startOf(file);
    if (fileStart >= span.end) break;
    const from = Math.max(span.start, fileStart);
    const count = Math.min(span.end, endOf(file)) - from;
    if (count <= 0) continue;
    const whole = wholeFileAt(fileIndex);
    if (!whole) {
      // Part of this piece is in a file this proxy does not hold whole.
      return null;
    }
    parts.push({ path: whole.path, at: from - span.start, count, position: from - fileStart });
    covered += count;
  }
  return covered === span.end - span.start ? { length: covered, parts } : null;
}

/**
 * Whether every byte of one piece is in files this proxy holds whole.
 *
 * Asked before dropping a spilled copy, and answered without reading anything.
 *
 * @param {object} params
 * @param {number} params.index
 * @param {number} params.pieceLength
 * @param {number} params.length
 * @param {Array<{ offset: number, length: number }>} params.files
 * @param {(fileIndex: number) => { path: string, length: number } | null} params.wholeFileAt
 * @param {(params: { index: number, fileOffset: number, fileLength: number, pieceLength: number }) => { start: number, end: number } | null} params.pieceSpan
 *   - Where the piece lies in the torrent, half-open (`pieceSpanInFile` of
 *   `torrent/demand/pieces.js`, which storage cannot import, so the caller passes it).
 *   Null when the piece is not in the torrent.
 * @returns {boolean}
 */
export function pieceIsInWholeFiles({ index, pieceLength, length, files, wholeFileAt, pieceSpan }) {
  return partsOfPiece({ index, pieceLength, length, files, wholeFileAt, pieceSpan }) !== null;
}
