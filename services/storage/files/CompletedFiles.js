/**
 * @file Files this proxy has downloaded whole, kept as files.
 *
 * A torrent is a way of GETTING bytes. Once every byte of a file is here, the
 * torrent has nothing left to do for it: the file is a file, and reading it is
 * an ordinary read of an ordinary file — no piece store, no memory ceiling, no
 * eviction, no revival from a spill, and nothing that can refuse a read for
 * want of memory.
 *
 * WHY THIS EXISTS AT ALL, in the words it was asked for (2026-09-11): as soon
 * as a torrent is fully downloaded, downloading stops, the torrent is deleted,
 * and the artefacts — what was downloaded — stay for as long as they are
 * wanted.
 *
 * WHERE THEY LIVE, and it is not beside the torrent's own store. Destroying a
 * torrent with `destroyStore` removes that directory whole, which is exactly
 * what the instruction above ends with — so a file kept inside it would be
 * deleted by the very act it is meant to survive.
 *
 * WHAT IS HERE IS ADOPTED AT STARTUP, for the same reason the piece store
 * adopts its own directory: a proxy that has restarted has these files and must
 * not fetch them again. A file whose size is not the one its manifest or its
 * torrent states is removed: what was written last can be lost with the power. A
 * file that no manifest states the length of is held and served to nobody until
 * its torrent has stated it.
 */

import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { writeJsonAtomic } from "../../../utils/atomic-json.js";
import { escapeLogLine } from "../../../utils/log-line.js";
import { logger } from "../../../utils/logger.js";
import { IDLE_KEEP_MS } from "../keep.js";

/**
 * Where whole files live.
 *
 * Beside the torrents' own directories and not inside them: destroying a
 * torrent with its store removes that directory whole, and these files exist to
 * survive exactly that.
 *
 * @returns {string}
 */
export function completedFilesRoot() {
  return path.join(os.tmpdir(), "torrent-tv-files");
}

/** How a removal is asked for; Windows needs the retries, POSIX ignores them. */
const REMOVAL = { force: true, maxRetries: 10, retryDelay: 20 };

/**
 * The largest manifest that is read, in bytes. Chosen: the list of whole files that the main thread gets takes as many
 * for all torrents together (`MAX_WHOLE_FILES_BYTES` of `contract/bounds.js`). The files of a larger one wait for their
 * torrent, as those without a manifest.
 */
const MAX_MANIFEST_BYTES = 256_000;

/** Whether a value read from JSON has named fields: a text and a list have a `length` of their own. */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What a manifest says of its files. It is a file on a disk that others write to
 * too, so nothing in it is believed for its place there.
 *
 * @param {string} file
 * @returns {Promise<Map<string, { length: number, name: string | null }>>} By file index; without what has not its form.
 */
async function readManifest(file) {
  const stated = new Map();
  try {
    if ((await fs.stat(file)).size > MAX_MANIFEST_BYTES) return stated;
    const manifest = JSON.parse(await fs.readFile(file, "utf8"));
    if (!isRecord(manifest)) return stated;
    for (const [index, entry] of Object.entries(manifest)) {
      if (!isRecord(entry) || !Number.isSafeInteger(entry.length) || entry.length < 0) continue;
      stated.set(index, { length: entry.length, name: typeof entry.name === "string" && entry.name.isWellFormed() ? entry.name : null });
    }
  } catch {
    // None, or none that can be read: its files wait for their torrent.
  }
  return stated;
}

/** Whether another live process may still own an interrupted-write file. */
function writerIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** What a file weighs on the disk: null when there is none, undefined when that cannot be said. */
async function sizeOnDisk(file) {
  try {
    return (await fs.stat(file)).size;
  } catch (error) {
    return error?.code === "ENOENT" ? null : undefined;
  }
}

function sayWrongLength(key, length, expected) {
  logger.warn(`whole files: removing ${escapeLogLine(key)}: it has ${length} byte(s) of ${expected}, so it is not whole; the torrent answers for it`);
}

/**
 * One directory of whole files, keyed by the torrent they came from.
 */
export class CompletedFiles {
  #root;

  /** `${infoHash}/${fileIndex}` → what is held. @type {Map<string, { path: string, length: number, name: string }>} */
  #held = new Map();

  /** Assemblies in flight, so two passes cannot write one file at once. @type {Set<string>} */
  #writing = new Set();
  /** Bytes promised to assemblies that have not yet become held files. @type {Map<string, number>} */
  #reservations = new Map();
  /** Serialize allowance changes and admission decisions. @type {Promise<unknown>} */
  #admission = Promise.resolve();
  #readers = new Map();
  #removeAfterRead = new Set();
  #removing = new Set();
  /**
   * Files on the disk whose length nobody has stated yet, and with `true` those whose torrent has stated another. They
   * weigh and age as the others, and nobody is given them.
   *
   * @type {Map<string, boolean>}
   */
  #unconfirmed = new Map();
  /** The reading of what an earlier life left, which is done once. @type {Promise<number> | null} */
  #leftOver = null;
  /** Last access time for idle expiry. @type {Map<string, number>} */
  #lastUsedAt = new Map();
  /** @type {() => number} */
  #now;
  #idleTtlMs;

  /**
   * What this store may hold, handed to it by the owner of the disk.
   *
   * It had NO BOUND AT ALL until 2026-09-14 — a 2.8 GB film kept whole on a
   * host whose disk is often a 32 GB card, with nothing to say when to stop.
   * The torrent pool's own "disk cap" did not cover it either: that counted
   * WebTorrent's downloaded bitfield, so a piece held purely in MEMORY told
   * against a ceiling called disk, and the bytes here told against nothing.
   *
   * Null until the owner has divided anything, and null does not license
   * growth: it is what a store that has not yet been told looks like, and the
   * first revision is a minute away.
   *
   * @type {number | null}
   */
  #allowanceBytes = null;

  /** When each held file was last asked for, the one wanted longest ago first. @type {Map<string, number>} */
  #lastRead = new Map();
  /** Told that what `peek` finds or what `bytes` weighs has changed. @type {() => void} */
  #onChange;
  /** Monotonic access order, so reads in the same clock tick remain ordered. */
  #accessOrder = 0;

  /**
   * @param {object} params
   * @param {string} params.root - Where whole files live. Outside any torrent's
   *   own store directory, which is removed with the torrent.
   * @param {number} [params.idleTtlMs] - How long an unread file may remain.
   * @param {() => number} [params.now]
   * @param {() => void} [params.onChange] - Called when what `peek` finds or
   *   what `bytes` weighs has changed.
   */
  constructor({ root, idleTtlMs = IDLE_KEEP_MS, now = Date.now, onChange = () => undefined }) {
    this.#root = root;
    this.#idleTtlMs = Math.max(0, Number(idleTtlMs) || 0);
    this.#now = now;
    this.#onChange = onChange;
  }

  /** Where these files live, for logging. */
  get root() {
    return this.#root;
  }

  /** How many whole files are held. */
  get size() {
    return this.#held.size;
  }

  /** What they weigh. */
  get bytes() {
    let total = 0;
    for (const file of this.#held.values()) {
      total += file.length;
    }
    return total;
  }

  /**
   * Every file held whole, by torrent: what this proxy can serve without any
   * swarm. Read without counting as a read, so asking does not keep a file.
   *
   * @returns {Map<string, { fileIndexes: number[], bytes: number }>} Infohash → its files.
   */
  heldByTorrent() {
    const byTorrent = new Map();
    for (const [key, file] of this.#held) {
      if (this.#unconfirmed.has(key)) continue;
      const slash = key.lastIndexOf("/");
      const infoHash = key.slice(0, slash);
      const entry = byTorrent.get(infoHash) ?? { fileIndexes: [], bytes: 0 };
      entry.fileIndexes.push(Number(key.slice(slash + 1)));
      entry.bytes += file.length;
      byTorrent.set(infoHash, entry);
    }
    return byTorrent;
  }

  /**
   * @param {string} infoHash
   * @param {number} fileIndex
   * @returns {string}
   */
  #keyOf(infoHash, fileIndex) {
    return `${String(infoHash)}/${fileIndex}`;
  }

  /**
   * The whole file for this torrent and index, or null.
   *
   * @param {string} infoHash
   * @param {number} fileIndex
   * @returns {{ path: string, length: number, name: string } | null}
   */
  find(infoHash, fileIndex) {
    const file = this.peek(infoHash, fileIndex);
    if (file) this.#touch(this.#keyOf(infoHash, fileIndex));
    return file;
  }

  /**
   * Look up a file for bookkeeping without extending its idle period.
   *
   * @param {string} infoHash
   * @param {number} fileIndex
   * @returns {{ path: string, length: number, name: string } | null}
   */
  peek(infoHash, fileIndex) {
    const key = this.#keyOf(infoHash, fileIndex);
    return this.#isServable(key) ? this.#held.get(key) ?? null : null;
  }

  #isServable(key) {
    return !this.#removeAfterRead.has(key) && !this.#removing.has(key) && !this.#unconfirmed.has(key);
  }

  /**
   * Compare a held file with the length its torrent states, which decides over
   * what the manifest said: a file of another length is removed, and one that
   * waited for this is whole from now on.
   *
   * @param {string} key
   * @param {number} length
   * @returns {Promise<boolean>} Whether it is servable now and was not before.
   */
  async #settle(key, length) {
    const file = this.#held.get(key);
    if (!file || this.#removing.has(key) || this.#unconfirmed.get(key) === true) return false;
    if (file.length !== length) {
      this.#unconfirmed.set(key, true);
      sayWrongLength(key, file.length, length);
      // Off the list at once; the removal waits its turn.
      this.#onChange();
      await this.#withAdmission(() => this.#remove(key));
      return false;
    }
    if (!this.#unconfirmed.delete(key)) return false;
    // Somebody has just opened its torrent, so its idle period starts anew, as that of a file newly kept.
    this.#touch(key);
    this.#onChange();
    await this.#writeManifest(key.slice(0, key.lastIndexOf("/")));
    return true;
  }

  /**
   * Every file `peek` finds, the one wanted longest ago first. Asking does not
   * extend an idle period.
   *
   * @returns {Map<string, { path: string, length: number, name: string }>} By `<infoHash>/<fileIndex>`.
   */
  servable() {
    const files = new Map();
    for (const key of this.#lastRead.keys()) {
      if (this.#isServable(key)) files.set(key, this.#held.get(key));
    }
    return files;
  }

  /** Mark a file as more recently wanted than every earlier access. */
  #touch(key) {
    this.#lastRead.delete(key);
    this.#lastRead.set(key, ++this.#accessOrder);
    this.#lastUsedAt.set(key, this.#now());
  }

  /** Remove reusable whole files that have had no access for their idle period. */
  async expireIdle(now = this.#now()) {
    return this.#withAdmission(async () => {
      let removed = 0;
      for (const [key, lastUsedAt] of this.#lastUsedAt) {
        if (now - lastUsedAt < this.#idleTtlMs || this.#readers.has(key) || this.#writing.has(key)) continue;
        if (await this.#remove(key)) removed += 1;
      }
      return { bytes: this.bytes, removed };
    });
  }

  /**
   * Pin a completed file against eviction until all its offset reads finish.
   * A reader that found no file, or one of another length, says so with `isGone`
   * as it lets go. This store looks itself before the file goes off the list.
   */
  acquire(infoHash, fileIndex) {
    const key = this.#keyOf(infoHash, fileIndex);
    const file = this.find(infoHash, fileIndex);
    if (!file) return null;
    this.#readers.set(key, (this.#readers.get(key) ?? 0) + 1);
    let released = false;
    return { ...file, release: async ({ isGone = false } = {}) => {
      if (released) return { bytes: this.bytes, removed: 0 };
      released = true;
      const size = isGone ? await sizeOnDisk(file.path) : file.length;
      const isDropped = size !== undefined && size !== file.length && this.#held.get(key) === file && this.#isServable(key);
      if (isDropped) {
        if (size === null) logger.info(`whole files: ${escapeLogLine(key)} is gone from the disk, and not by this proxy; the torrent answers for it`);
        else sayWrongLength(key, size, file.length);
        this.#removeAfterRead.add(key);
        this.#onChange();
      }
      const remaining = this.#readers.get(key) - 1;
      if (remaining) this.#readers.set(key, remaining);
      else {
        this.#readers.delete(key);
        if (!this.#removeAfterRead.has(key)) this.#touch(key);
      }
      return this.#withAdmission(async () => {
        if (!this.#readers.has(key) && this.#removeAfterRead.delete(key)) await this.#remove(key);
        const removed = await this.#trimToAllowance();
        return { bytes: this.bytes, removed: removed + (isDropped ? 1 : 0) };
      });
    } };
  }

  /**
   * Say how much disk these files may take between them.
   *
   * Over the share, the longest-unread whole file goes — never one being
   * written, and never the one just asked for. Losing a whole file is not
   * losing data: the torrent can fetch it again, and until it does the read
   * falls back to the pieces, which is what `piece-from-whole-file` exists for.
   *
   * @param {number} bytes
   * @returns {{ bytes: number, removed: number }} What is held after, and how
   *   many files went.
   */
  async allow(bytes) {
    return this.#withAdmission(async () => {
      this.#allowanceBytes = Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
      const removed = await this.#trimToAllowance();
      return { bytes: this.bytes, removed };
    });
  }

  /**
   * Run one storage decision at a time. A removal is one too: the last file of a
   * torrent takes the directory with it, and a file that is kept meanwhile
   * would go with that. An action never waits for another admission, and the
   * writing of a file is not one, so nothing here waits for it.
   *
   * @param {() => Promise<unknown> | unknown} action
   */
  #withAdmission(action) {
    const result = this.#admission.then(action, action);
    this.#admission = result.catch(() => undefined);
    return result;
  }

  /** Include bytes currently being assembled when enforcing the allowance. */
  #reservedBytes() {
    let total = 0;
    for (const length of this.#reservations.values()) total += length;
    return total;
  }

  /** Remove eligible unused files until held and reserved bytes fit. */
  async #trimToAllowance() {
    let removed = 0;
    if (this.#allowanceBytes === null) return removed;
    while (this.bytes + this.#reservedBytes() > this.#allowanceBytes) {
      const victim = this.#longestUnread();
      if (!victim) break;
      if (!await this.#remove(victim)) break;
      removed += 1;
    }
    return removed;
  }

  /**
   * Whether there is room for a file of this size.
   *
   * Asked BEFORE one is assembled, because assembling it and then removing it
   * is the same bytes written for nothing.
   *
   * @param {number} length
   * @returns {boolean}
   */
  hasRoomFor(length) {
    if (this.#allowanceBytes === null) {
      return true;
    }
    return this.bytes + this.#reservedBytes() + Math.max(0, Number(length) || 0) <= this.#allowanceBytes;
  }

  /**
   * The key of the whole file nobody has wanted for longest, or null. One whose
   * length nobody has stated goes before all others: it serves nobody.
   *
   * @returns {string | null}
   */
  #longestUnread() {
    let oldest = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const key of this.#held.keys()) {
      if (this.#writing.has(key) || this.#readers.has(key) || this.#removing.has(key)) {
        continue;
      }
      const at = this.#unconfirmed.has(key) ? -1 : this.#lastRead.get(key) ?? 0;
      if (at < oldestAt) {
        oldest = key;
        oldestAt = at;
      }
    }
    return oldest;
  }

  /**
   * Take one whole file off the disk.
   *
   * @param {string} key
   * @returns {Promise<boolean>} Whether the file was removed.
   */
  async #remove(key) {
    if (this.#removing.has(key)) return false;
    if (this.#readers.has(key)) {
      this.#removeAfterRead.add(key);
      this.#onChange();
      return false;
    }
    const file = this.#held.get(key);
    if (!file) return true;
    this.#removing.add(key);
    // Before the file leaves the disk, so that nobody is sent to a file that is gone.
    this.#onChange();
    try {
      await fs.rm(file.path, REMOVAL);
    } catch {
      this.#removing.delete(key);
      this.#onChange();
      return false;
    }
    this.#held.delete(key);
    this.#unconfirmed.delete(key);
    this.#lastRead.delete(key);
    this.#lastUsedAt.delete(key);
    this.#removing.delete(key);
    this.#onChange();
    const infoHash = key.slice(0, key.lastIndexOf("/"));
    await this.#writeManifest(infoHash);
    return true;
  }

  /**
   * Take up whole files a previous life of this proxy left here. The first call
   * reads the directory; what comes into it later is what `keep` writes, so a
   * further call only compares what is held with the lengths it brings.
   *
   * @param {(infoHash: string, fileIndex: number) => number | null} lengthOf -
   *   What the torrent says this file weighs, or null when it is not known; then
   *   its manifest is asked. A file of another size is removed, and one that
   *   neither knows waits for a call that knows it, its idle period long.
   * @returns {Promise<number>} How many can be served that could not be before.
   */
  async adopt(lengthOf) {
    if (!this.#leftOver) {
      this.#leftOver = this.#takeLeftOver(lengthOf);
      return this.#leftOver;
    }
    await this.#leftOver;
    let adopted = 0;
    for (const key of [...this.#held.keys()]) {
      const slash = key.lastIndexOf("/");
      const length = lengthOf(key.slice(0, slash), Number(key.slice(slash + 1)));
      if (length !== null && await this.#settle(key, length)) adopted += 1;
    }
    return adopted;
  }

  /** @param {(infoHash: string, fileIndex: number) => number | null} lengthOf @returns {Promise<number>} */
  async #takeLeftOver(lengthOf) {
    let adopted = 0;
    let torrents = [];
    try {
      torrents = await fs.readdir(this.#root, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of torrents) {
      if (!entry.isDirectory()) {
        continue;
      }
      const infoHash = entry.name;
      let files = [];
      try {
        files = await fs.readdir(path.join(this.#root, infoHash), { withFileTypes: true });
      } catch {
        continue;
      }
      const manifest = await readManifest(path.join(this.#root, infoHash, "manifest.json"));
      for (const held of files) {
        const ownedPartial = held.isFile() && /^\d+\.partial-(\d+)-[0-9a-f-]+$/i.exec(held.name);
        const legacyPartial = held.isFile() && /^\d+\.partial$/.test(held.name);
        if (ownedPartial && !writerIsAlive(Number(ownedPartial[1]))) {
          await fs.rm(path.join(this.#root, infoHash, held.name), REMOVAL).catch(() => undefined);
          continue;
        }
        if (legacyPartial) {
          const partial = path.join(this.#root, infoHash, held.name);
          try {
            const { mtimeMs } = await fs.stat(partial);
            if (this.#now() - mtimeMs >= this.#idleTtlMs) await fs.rm(partial, REMOVAL);
          } catch {
            // Gone between listing and inspection, or still open on Windows.
          }
          continue;
        }
        if (ownedPartial) continue;
        const fileIndex = Number(held.name);
        // The name that `keep` gives, and no other that begins with a number.
        if (!held.isFile() || !Number.isSafeInteger(fileIndex) || String(fileIndex) !== held.name || fileIndex < 0) {
          continue;
        }
        const where = path.join(this.#root, infoHash, held.name);
        try {
          const { size } = await fs.stat(where);
          const key = this.#keyOf(infoHash, fileIndex);
          // Kept by this life since the directory was listed.
          if (this.#held.has(key) || this.#writing.has(key)) continue;
          const stated = manifest.get(held.name);
          const expected = lengthOf(infoHash, fileIndex) ?? stated?.length ?? null;
          if (expected !== null && size !== expected) {
            sayWrongLength(key, size, expected);
            await fs.rm(where, REMOVAL);
            continue;
          }
          this.#held.set(key, { path: where, length: size, name: stated?.name ?? held.name });
          if (expected === null) this.#unconfirmed.set(key, false);
          else adopted += 1;
          this.#touch(key);
          this.#onChange();
        } catch {
          // Gone between the listing and the reading: not ours to worry about.
        }
      }
      await this.#withAdmission(() => this.#pruneTorrentDirectory(infoHash));
    }
    return adopted;
  }

  /**
   * Write one whole file out of whatever the torrent can read it from.
   *
   * Written under a name nothing serves and renamed when it is closed, so a
   * process killed halfway leaves no file that looks complete. The rename is
   * the one moment at which the file becomes servable, which is also why
   * nothing has to be locked against readers.
   *
   * @param {object} params
   * @param {string} params.infoHash
   * @param {number} params.fileIndex
   * @param {number} params.length - What the torrent says the file weighs.
   * @param {string} params.name - What the torrent calls it. Kept because the
   *   torrent is what is about to be deleted, and a file with no name can only
   *   be served as a number.
   * @param {() => NodeJS.ReadableStream} params.open - The torrent's own read of
   *   the whole file.
   * @returns {Promise<{ path: string, length: number } | null>} Null when
   *   another pass is already writing it, or when what was read does not weigh
   *   what the torrent said.
   */
  async keep({ infoHash, fileIndex, length, name, open }) {
    const key = this.#keyOf(infoHash, fileIndex);
    if (this.#held.has(key)) await this.#settle(key, length);
    if (this.#held.has(key) && !this.#removing.has(key)) {
      return this.peek(infoHash, fileIndex);
    }
    if (this.#removing.has(key)) return null;
    if (this.#writing.has(key)) {
      return null;
    }
    this.#writing.add(key);
    const admitted = await this.#withAdmission(async () => {
      if (this.#held.has(key)) return false;
      if (this.#allowanceBytes !== null && length > this.#allowanceBytes) return false;
      while (this.#allowanceBytes !== null &&
        this.bytes + this.#reservedBytes() + length > this.#allowanceBytes) {
        const victim = this.#longestUnread();
        if (!victim) return false;
        if (!await this.#remove(victim)) return false;
      }
      this.#reservations.set(key, length);
      return true;
    });
    if (!admitted) {
      await this.#withAdmission(() => { this.#writing.delete(key); });
      return null;
    }
    const directory = path.join(this.#root, String(infoHash));
    const where = path.join(directory, String(fileIndex));
    const partial = `${where}.partial-${process.pid}-${randomUUID()}`;
    try {
      await fs.mkdir(directory, { recursive: true });
      const source = open();
      const handle = await fs.open(partial, "wx");
      let written = 0;
      try {
        for await (const chunk of source) {
          if (written + chunk.length > length) {
            throw new Error("Whole-file read exceeded its declared length");
          }
          await handle.write(chunk);
          written += chunk.length;
        }
        // The rename below can reach the disk before the bytes do, and after a power cut the name that says "whole" would
        // be on an empty file. The flush runs on a thread of libuv's pool and not on this one.
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (written !== length) {
        // The read ended early — the data went away mid-write, which over a
        // torrent is ordinary. What must not happen is a short file under a
        // name that says it is whole.
        await fs.rm(partial, REMOVAL);
        return null;
      }
      await fs.rename(partial, where);
      const file = { path: where, length, name: String(name ?? fileIndex) };
      await this.#withAdmission(async () => {
        this.#reservations.delete(key);
        this.#held.set(key, file);
        this.#touch(key);
        this.#onChange();
        this.#writing.delete(key);
        await this.#trimToAllowance();
        await this.#writeManifest(infoHash);
      });
      return this.#held.get(key) ?? null;
    } catch {
      await fs.rm(partial, REMOVAL).catch(() => undefined);
      return null;
    } finally {
      await this.#withAdmission(async () => {
        this.#reservations.delete(key);
        this.#writing.delete(key);
        await this.#trimToAllowance();
        await this.#pruneTorrentDirectory(infoHash);
      });
    }
  }

  /**
   * Write down what each file of one torrent is called and weighs.
   *
   * The torrent is what is about to be deleted, and it is the only thing that
   * knows either. A number on disk is enough to serve the bytes and not enough
   * to say what they are.
   *
   * @param {string} infoHash
   * @returns {Promise<void>}
   */
  async #writeManifest(infoHash) {
    const named = {};
    for (const [key, file] of this.#held) {
      // Written for one that waits for its torrent, its size here would pass for its length at the next start.
      if (key.startsWith(`${infoHash}/`) && !this.#unconfirmed.has(key)) {
        named[key.slice(infoHash.length + 1)] = { length: file.length, name: file.name };
      }
    }
    const directory = path.join(this.#root, String(infoHash));
    if (![...this.#held.keys()].some(key => key.startsWith(`${infoHash}/`)) && ![...this.#writing].some(key => key.startsWith(`${infoHash}/`))) {
      await fs.rm(directory, { ...REMOVAL, recursive: true }).catch(() => undefined);
      return;
    }
    try {
      writeJsonAtomic(path.join(directory, "manifest.json"), named);
    } catch {
      // The manifest is a convenience for the next start; a failed write is not a failed keep.
    }
  }

  /** Remove an empty or partial-only directory discovered during startup. */
  async #pruneTorrentDirectory(infoHash) {
    if ([...this.#held.keys()].some(key => key.startsWith(`${infoHash}/`)) ||
        [...this.#writing].some(key => key.startsWith(`${infoHash}/`))) return;
    const directory = path.join(this.#root, String(infoHash));
    let names = [];
    try { names = await fs.readdir(directory); } catch { return; }
    if (names.every(name => name === "manifest.json")) {
      await fs.rm(directory, { ...REMOVAL, recursive: true }).catch(() => undefined);
    }
  }

  /**
   * Forget and remove every whole file of one torrent.
   *
   * @param {string} infoHash
   * @returns {Promise<void>}
   */
  async forget(infoHash) {
    for (const key of [...this.#held.keys()]) {
      if (key.startsWith(`${infoHash}/`)) {
        await this.#remove(key);
      }
    }
    if (![...this.#held.keys()].some(key => key.startsWith(`${infoHash}/`)) &&
        ![...this.#writing].some(key => key.startsWith(`${infoHash}/`))) {
      await fs.rm(path.join(this.#root, String(infoHash)), { ...REMOVAL, recursive: true }).catch(() => undefined);
    }
  }
}
