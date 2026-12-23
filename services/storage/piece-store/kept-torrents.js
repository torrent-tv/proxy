/**
 * @file The torrents a previous process kept in the pool's store root, and how
 * long and how much of them stays (torrent-tv/meta#247, item 11, step 3b).
 *
 * A graceful shutdown keeps every torrent's pieces (`TorrentPool.destroyAll`
 * with `destroyStore: false`, its directory's mtime set to its last access).
 * The next process takes an inventory of them once, at start: a directory named
 * by an infohash with a `torrent.json` record is kept with its whole pieces;
 * anything else is removed, as the sweep it replaces removed everything. A kept
 * torrent added again is handed to WebTorrent with a startup bitfield of its
 * kept pieces (`bitfieldOf`), so they are not hashed again: WebTorrent stores a
 * piece only after its hash matched, and a piece file is written under its name
 * only after its last byte (`PieceDiskStore.write`).
 *
 * What is kept and not added is bounded by what already bounds the spilled
 * pieces, with no number of its own: the disk share of the spilled pieces
 * (`trimTo`, oldest last access first) and the keeping period (`expireIdle`,
 * `IDLE_KEEP_MS` from the last access recorded at close).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../../../utils/atomic-json.js";
import { logger } from "../../../utils/logger.js";
import { megabytes } from "../../../utils/units.js";
import { IDLE_KEEP_MS } from "../keep.js";
import { keptPieces } from "./piece-disk-store.js";

/** The record of a torrent, in its directory. */
const RECORD_FILE = "torrent.json";
/** Where a torrent's pieces are, in its directory (`SharedPieceStore`'s disk tier). */
const PIECES_DIR = "pieces";
/** A torrent directory's name: a v1 (40 hex) or v2 (64 hex) infohash. */
const INFOHASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** How a removal is asked for; Windows needs the retries, POSIX ignores them. */
const REMOVAL = { recursive: true, force: true, maxRetries: 10, retryDelay: 20 };

/**
 * @typedef {object} KeptTorrent
 * @property {string} infoHash
 * @property {number} pieceLength
 * @property {number} pieceCount
 * @property {number} length
 * @property {number[]} pieces - The kept pieces, sorted.
 * @property {number} bytes - What they weigh.
 * @property {number} lastAccessAt - The last access recorded at close (the directory's mtime, whole milliseconds).
 */

/**
 * A torrent's record as read from its directory, or null when it is missing or
 * does not describe a torrent of that name. Read from the disk, so checked
 * field by field before use.
 *
 * @param {string} directory
 * @param {string} infoHash - The directory's name.
 * @returns {{ infoHash: string, pieceLength: number, pieceCount: number, length: number } | null}
 */
function recordOf(directory, infoHash) {
  let record;
  try {
    record = JSON.parse(readFileSync(path.join(directory, RECORD_FILE), "utf8"));
  } catch {
    return null;
  }
  const { pieceLength, pieceCount, length } = record ?? {};
  if (record?.infoHash !== infoHash ||
      !Number.isSafeInteger(pieceLength) || pieceLength < 1 ||
      !Number.isSafeInteger(pieceCount) || pieceCount < 1 ||
      !Number.isSafeInteger(length) || length <= (pieceCount - 1) * pieceLength || length > pieceCount * pieceLength) {
    return null;
  }
  return { infoHash, pieceLength, pieceCount, length };
}

/**
 * Write a torrent's record into its directory when it has none.
 *
 * @param {string} directory - The torrent's directory, `<store root>/<infohash>`.
 * @param {{ infoHash: string, pieceLength: number, pieceCount: number, length: number }} record
 * @returns {boolean} Whether it wrote one.
 */
export function writeTorrentRecord(directory, { infoHash, pieceLength, pieceCount, length }) {
  const file = path.join(directory, RECORD_FILE);
  if (existsSync(file)) return false;
  mkdirSync(directory, { recursive: true });
  writeJsonAtomic(file, { infoHash, pieceLength, pieceCount, length });
  return true;
}

/**
 * The startup bitfield WebTorrent takes (`bitfield` of `client.add`): bit
 * `128 >> (i % 8)` of byte `i >> 3` set for each kept piece `i`, and no other.
 *
 * @param {number} pieceCount
 * @param {number[]} pieces
 * @returns {Uint8Array}
 */
export function bitfieldOf(pieceCount, pieces) {
  const bitfield = new Uint8Array(Math.ceil(pieceCount / 8));
  for (const index of pieces) {
    if (Number.isInteger(index) && index >= 0 && index < pieceCount) bitfield[index >> 3] |= 128 >> (index % 8);
  }
  return bitfield;
}

/** The kept torrents not added in this life, by infohash. */
export class KeptTorrents {
  /** @type {Map<string, KeptTorrent>} */
  #kept = new Map();
  #root;

  /**
   * @param {string} root
   * @param {KeptTorrent[]} kept
   */
  constructor(root, kept) {
    this.#root = root;
    for (const torrent of kept) this.#kept.set(torrent.infoHash, torrent);
  }

  /**
   * Read the pool's store root once: keep every torrent directory with a
   * record, with its whole pieces and its last access; remove everything else.
   *
   * @param {{ root: string }} params
   * @returns {KeptTorrents}
   */
  static inventory({ root }) {
    let entries = [];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      // No root yet: nothing was kept.
    }
    const kept = [];
    for (const entry of entries) {
      const directory = path.join(root, entry.name);
      const record = entry.isDirectory() && INFOHASH.test(entry.name) ? recordOf(directory, entry.name) : null;
      if (record === null) {
        try {
          rmSync(directory, REMOVAL);
        } catch (error) {
          logger.warn(`kept torrents: could not remove ${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      const lastLength = record.length - (record.pieceCount - 1) * record.pieceLength;
      const lengthOf = (index) => (index === record.pieceCount - 1 ? lastLength : record.pieceLength);
      const pieces = keptPieces(path.join(directory, PIECES_DIR), lengthOf).filter((index) => index < record.pieceCount);
      let lastAccessAt;
      try {
        lastAccessAt = Math.floor(statSync(directory).mtimeMs);
      } catch {
        continue;
      }
      const bytes = pieces.reduce((sum, index) => sum + lengthOf(index), 0);
      kept.push({ ...record, pieces, bytes, lastAccessAt });
    }
    const torrents = new KeptTorrents(root, kept);
    logger.info(
      `kept from before the restart: ${kept.reduce((sum, torrent) => sum + torrent.pieces.length, 0)} piece file(s), ` +
      `${megabytes(torrents.bytes)} of ${kept.length} torrent(s)`
    );
    return torrents;
  }

  /** The bytes of the kept torrents not added in this life. */
  get bytes() {
    let bytes = 0;
    for (const torrent of this.#kept.values()) bytes += torrent.bytes;
    return bytes;
  }

  /**
   * The kept record of a torrent being added, moved out of the kept set: from
   * now on its own idle timer governs it. Null for a torrent not kept.
   *
   * @param {string} infoHash
   * @returns {KeptTorrent | null}
   */
  take(infoHash) {
    const key = String(infoHash).toLowerCase();
    const torrent = this.#kept.get(key) ?? null;
    this.#kept.delete(key);
    return torrent;
  }

  /**
   * Remove kept torrents, oldest last access first, while they and the live
   * spill do not fit the spilled pieces' disk share.
   *
   * @param {number} allowanceBytes - The spilled pieces' share of the disk.
   * @param {number} liveBytes - What the live stores have spilled.
   * @returns {void}
   */
  trimTo(allowanceBytes, liveBytes) {
    if (!Number.isFinite(allowanceBytes)) return;
    const oldestFirst = [...this.#kept.values()].sort((left, right) => left.lastAccessAt - right.lastAccessAt);
    for (const torrent of oldestFirst) {
      if (liveBytes + this.bytes <= allowanceBytes) return;
      this.#remove(torrent, `${megabytes(torrent.bytes)}, over the disk share of ${megabytes(allowanceBytes)}`);
    }
  }

  /**
   * Remove every kept torrent not added within the keeping period of its last
   * access.
   *
   * @param {number} now
   * @returns {void}
   */
  expireIdle(now) {
    for (const torrent of [...this.#kept.values()]) {
      if (now - torrent.lastAccessAt >= IDLE_KEEP_MS) this.#remove(torrent, "unused for the keeping period");
    }
  }

  /**
   * @param {KeptTorrent} torrent
   * @param {string} why
   */
  #remove(torrent, why) {
    this.#kept.delete(torrent.infoHash);
    try {
      rmSync(path.join(this.#root, torrent.infoHash), REMOVAL);
    } catch (error) {
      logger.warn(`kept torrent ${torrent.infoHash.slice(0, 8)} could not be removed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    logger.info(`kept torrent ${torrent.infoHash.slice(0, 8)} removed: ${why}`);
  }
}
