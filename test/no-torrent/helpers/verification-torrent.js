/**
 * @file What WebTorrent 2.8.5 does when it verifies the pieces of a torrent, copied onto a plain object over a store
 * that lives in memory. No torrent client, peer or disk is involved: the store answers in microtasks, and a piece is
 * judged by the SHA-1 of the bytes the store gives, as in the library. The copied lines of `lib/torrent.js` are named
 * beside each method.
 */

import { createHash } from "node:crypto";
import parallelLimit from "run-parallel-limit";

/** `lib/torrent.js`, FILESYSTEM_CONCURRENCY. */
const FILESYSTEM_CONCURRENCY = 2;

const PIECE_BYTES = 16;

const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");

/** The right bytes of one piece, different for every index. */
export const bytesOfPiece = (index) => Buffer.alloc(PIECE_BYTES, index + 1);

/**
 * Give `torrent` the pieces, the store and the verification methods of the library.
 *
 * @param {object} torrent - A plain object or a torrent stand-in.
 * @param {object} facts
 * @param {number} facts.pieces - How many pieces the torrent has.
 * @param {number[]} [facts.held] - Pieces the store holds with the right bytes.
 * @param {number[]} [facts.wrong] - Pieces the store holds with other bytes.
 * @param {number[]} [facts.gone] - Pieces the store lists and then refuses to read.
 * @param {() => void} [facts.onList] - Runs when the store is asked what it holds.
 * @param {() => void} [facts.onRead] - Runs at each read.
 * @param {boolean} [facts.lists] - False for a store that cannot say what it holds.
 * @returns {{ reads: number[], unverified: number[], listings: () => number }}
 */
export function giveVerification(torrent, { pieces, held = [], wrong = [], gone = [], onList, onRead, lists = true }) {
  const reads = [];
  const unverified = [];
  let listings = 0;
  const bytes = new Map([
    ...held.map((index) => [index, bytesOfPiece(index)]),
    ...wrong.map((index) => [index, Buffer.alloc(PIECE_BYTES, 0xff)])
  ]);
  const store = {
    protectedRanges: () => [],
    get(index, options, callback) {
      reads.push(index);
      onRead?.();
      const found = gone.includes(index) ? undefined : bytes.get(index);
      queueMicrotask(() => (found ? callback(null, found) : callback(new Error(`Piece ${index} is not in the store.`))));
    }
  };
  if (lists) {
    store.heldPieces = () => {
      listings += 1;
      onList?.();
      return [...bytes.keys(), ...gone].sort((a, b) => a - b);
    };
  }
  const bits = new Set();
  Object.assign(torrent, {
    // The library wraps the given store in stores of its own, each holding the next one as `store`.
    store: { store, get: (...args) => store.get(...args) },
    pieces: Array.from({ length: pieces }, () => ({ length: PIECE_BYTES })),
    lastPieceLength: PIECE_BYTES,
    _hashes: Array.from({ length: pieces }, (_, index) => sha1(bytesOfPiece(index))),
    _hasStartupBitfield: false,
    bitfield: { get: (index) => bits.has(index), set: (index, value) => (value ? bits.add(index) : bits.delete(index)) },

    // `lib/torrent.js`, `_verifyPiece`
    _verifyPiece(index, callback) {
      if (this.destroyed) return callback(new Error("torrent is destroyed"));
      this.store.get(index, {}, (error, found) => {
        if (this.destroyed) return callback(new Error("torrent is destroyed"));
        if (error) return queueMicrotask(() => callback(null, false));
        callback(null, sha1(found) === this._hashes[index]);
      });
    },
    // `lib/torrent.js:805`
    _verifyPiecesUsingHash(list, callback) {
      parallelLimit(list.map((piece, index) => (next) => {
        const target = Number.isInteger(piece) ? piece : index;
        this._verifyPiece(target, (error, isVerified) => {
          if (error) return next(error);
          if (isVerified) this._markVerified(target);
          else this._markUnverified(target);
          next(null);
        });
      }), FILESYSTEM_CONCURRENCY, callback);
    },
    // `lib/torrent.js:827`
    _verifyPieces(callback) {
      if (this._hasStartupBitfield) return this._verifyPiecesUsingBitfield(callback);
      this._verifyPiecesUsingHash(this.pieces, callback);
    },
    _markVerified(index) {
      this.pieces[index] = null;
      this.bitfield.set(index, true);
    },
    _markUnverified(index) {
      unverified.push(index);
      this.pieces[index] = { length: PIECE_BYTES };
      this.bitfield.set(index, false);
    }
  });
  return { reads, unverified, listings: () => listings };
}

/** The indexes of the pieces whose bit is set. */
export const verifiedPieces = (torrent) =>
  torrent._hashes.map((_, index) => index).filter((index) => torrent.bitfield.get(index));
