/**
 * @file Whether a torrent's stated lengths and its piece hashes agree.
 *
 * The number of pieces every list and walk is made from is the stated length
 * divided by the stated piece length. A torrent that holds one hash for each of
 * those pieces cannot state more of them than its own metadata has room for, so
 * this is asked once, before anything is built (torrent-tv/meta#588).
 */

import { pieceCount } from "../services/torrent/demand/pieces.js";

/** BEP 3: `pieces` is one 20-byte SHA-1 after another. */
const HASH_BYTES = 20;

/** BEP 3: a request names its block by a 32-bit offset, so no byte of a piece past this can be asked for. */
const LONGEST_PIECE_BYTES = 2 ** 32;

const isLength = (value) => Number.isSafeInteger(value) && value >= 0;

/** A stated number as text. A torrent may hold bytes of any length in its place, and those are not repeated. */
const said = (value) => (typeof value === "number" ? String(value) : "a length that is not a number");

/**
 * What a parsed torrent states that its hashes do not bear out.
 *
 * @param {{ info?: { pieces?: unknown }, files?: Array<{ length: unknown }>, length?: unknown, pieceLength?: unknown }} parsed
 *   A torrent as `parse-torrent` returns it.
 * @returns {string | null} The disagreement, to follow the words "The torrent"; null when there is none.
 */
export function statedPiecesDisagreement({ info, files, length, pieceLength }) {
  if (!info || !Array.isArray(files)) return "holds no list of files and no piece hashes";

  const wrong = files.find((file) => !isLength(file.length));
  if (wrong) return `states a file of ${said(wrong.length)} bytes, which is not a whole number from 0 to ${Number.MAX_SAFE_INTEGER}`;
  if (!isLength(length)) return `states ${said(length)} bytes, which is more than ${Number.MAX_SAFE_INTEGER}`;

  const stated = `states ${length} bytes in pieces of ${said(pieceLength)}`;
  if (!Number.isInteger(pieceLength) || pieceLength < 1 || pieceLength > LONGEST_PIECE_BYTES) {
    return `${stated}, which is not a whole number from 1 to ${LONGEST_PIECE_BYTES}`;
  }

  const count = pieceCount(length, pieceLength);
  const counted = `${stated}, which is ${count} pieces, and holds`;
  if (!(info.pieces instanceof Uint8Array)) return `${counted} no piece hashes`;
  const held = info.pieces.length / HASH_BYTES;
  if (!Number.isInteger(held)) return `${counted} ${info.pieces.length} bytes of piece hashes, which are ${HASH_BYTES} bytes each`;
  return held === count ? null : `${counted} ${held} piece hashes`;
}
