/**
 * @file `TorrentPool`'s interface, served from the worker thread.
 *
 * The routes, the planner, the health report and the session manager all reach
 * for a torrent pool and use it the same handful of ways. Rather than rewrite
 * every one of them to thread a `sourceKey` through and await what used to be
 * immediate, this presents the shape they already expect and does the thread
 * hop behind it. Swapping the implementation is then a one-line change at
 * construction, and the call sites are untouched — which is what keeps a change
 * of this size reviewable.
 *
 * Source handles retain their derived identity across calls:
 *
 *  - **`getTorrent` needs a `sourceKey`.** Torrent objects cannot cross a
 *    thread, so the worker keys them. Callers that have one pass it; the rest
 *    get one derived from the source itself, so the identity stays stable
 *    across calls for the same torrent.
 */

import { TorrentWorkerClient } from "./client.js";
import { deriveSourceKey } from "../../../utils/torrent-source-key.js";

/**
 * A torrent pool whose work happens on another thread.
 *
 * See `protocol.js` for why: the torrent was taking ~85% of the main thread and
 * everything owed to a viewer queued behind it.
 */
export class WorkerTorrentPool {
  #client;
  /** Stand-ins by source key, so repeat calls return the same object. */
  #torrents = new Map();
  #pending = new Map();
  #observed;
  #isWaitTraced;
  #actualContexts;
  #onActualCache;

  /**
   * @param {ConstructorParameters<typeof TorrentWorkerClient>[0] & {
   *   onObserved?: (fields: object) => void, isWaitTraced?: (sourceKey: string) => boolean
   * }} [options]
   * @param {object | null} [client] - The worker interface; tests supply a fake.
   */
  constructor(options = {}, client = null) {
    this.#observed = options.onObserved;
    this.#isWaitTraced = options.isWaitTraced ?? (() => false);
    this.#actualContexts = options.actualContexts ?? (() => []);
    this.#onActualCache = options.onActualCache;
    this.#client = client ?? new TorrentWorkerClient({ ...options, onSourceForgotten: event => {
      this.forget(event.sourceKey);
      options.onSourceForgotten?.(event);
    } });
  }

  #contextsOf(sourceKey) {
    try { return this.#actualContexts(sourceKey) ?? []; } catch { return []; }
  }

  #observeDemand(sourceKey, contexts, detach = false) {
    try {
      this.#client.traceDemand?.(sourceKey, contexts, detach)?.catch(() => {});
    } catch { /* Diagnostics cannot alter the acquisition. */ }
  }

  /**
   * Load (or join) a torrent and return a stand-in for it.
   *
   * @param {"magnet" | "torrent"} sourceType
   * @param {string} source
   * @returns {Promise<object>}
   */
  async getTorrent(sourceType, source, options = {}) {
    const startedAt = performance.now();
    const sourceKey = await deriveSourceKey(sourceType, source);
    const observed = outcome => this.#observed?.({ sourceKey, startedAt, endedAt: performance.now(), outcome });
    const existing = this.#torrents.get(sourceKey);
    if (existing) {
      const contexts = this.#contextsOf(sourceKey);
      if (contexts.length) {
        try { this.#onActualCache?.(sourceKey, contexts); } catch { /* Observation-only. */ }
      }
      observed("cached");
      return existing;
    }
    const joined = this.#pending.get(sourceKey);
    if (joined) {
      const contexts = this.#contextsOf(sourceKey);
      if (contexts.length) this.#observeDemand(sourceKey, contexts);
      return joined.finally(() => observed("joined"));
    }
    const actualContexts = this.#contextsOf(sourceKey);
    const pending = this.#client.getTorrent({ sourceKey, sourceType, source,
      trace: options.trace === true || this.#isWaitTraced(sourceKey), ...(actualContexts.length ? { actualContexts } : {}) }).then(torrent => {
      if (this.#pending.get(sourceKey) !== pending) {
        const error = new Error("Source was forgotten while its metadata was being read.");
        error.code = "SOURCE_FORGOTTEN";
        throw error;
      }
      this.#torrents.set(sourceKey, torrent);
      return torrent;
    }).finally(() => {
      observed(this.#torrents.has(sourceKey) ? "ready" : "error");
      if (this.#pending.get(sourceKey) === pending) this.#pending.delete(sourceKey);
    });
    this.#pending.set(sourceKey, pending);
    return pending;
  }

  detachTrace(sourceKey, context) {
    this.#observeDemand(sourceKey, [context], true);
  }

  forget(sourceKey) {
    this.#torrents.delete(sourceKey);
    this.#pending.delete(sourceKey);
  }

  /** Return an existing handle without adding, reviving, or waiting for it. */
  knownTorrent(sourceKey) {
    return this.#torrents.get(sourceKey) ?? null;
  }

  /**
   * Claim a file for reading; the returned function releases it.
   *
   * Synchronous by design — see the file header.
   *
   * @param {object} torrent - A stand-in from {@link getTorrent}.
   * @param {number} fileIndex
   * @returns {() => void}
   */
  /** What the spilled pieces weigh on the torrent thread, as last revised. */
  get spilledBytes() {
    return this.#client.spilledBytes;
  }

  /**
   * Say how much disk those spilled pieces may take between them.
   *
   * @param {number} bytes
   * @returns {Promise<number>} What they hold now.
   */
  allowSpillBytes(bytes) {
    return this.#client.allowSpillBytes(bytes);
  }

  get memoryClaim() {
    return this.#client.memoryClaim ?? { held: 0, wanted: 0 };
  }

  allowMemoryBytes(bytes) {
    return this.#client.allowMemoryBytes(bytes);
  }

  get wholeFileBytes() {
    return this.#client.wholeFileBytes ?? 0;
  }

  /** Completed files announced by the worker, shared with the HTTP reader. */
  get wholeFiles() {
    return this.#client.wholeFiles;
  }

  get wholeFileRequiredBytes() { return this.#client.wholeFileRequiredBytes ?? 0; }

  acquireWholeFile(source) { return this.#client.acquireWholeFile(source); }

  allowWholeFileBytes(bytes) {
    return this.#client.allowWholeFileBytes(bytes);
  }

  /**
   * Bytes every torrent here has moved.
   *
   * @returns {Promise<{ downloaded: number, uploaded: number }>}
   */
  async getTorrentTotals() {
    return this.#client.getTorrentTotals();
  }

  /**
   * Live download figures for the progress display.
   *
   * @param {object} torrent
   * @param {number | null} [fileIndex]
   * @returns {Promise<object | null>}
   */
  async getFileStats(torrent, fileIndex = null, { forecast = false } = {}) {
    const sourceKey = torrent?.sourceKey;
    if (!sourceKey) {
      return null;
    }
    return this.#client.getFileStats({
      sourceKey,
      fileIndex,
      forecast
    });
  }

  /**
   * Hand the download the priority map for one file.
   *
   * The map is republished whenever it changes, so a call that fails costs a
   * moment rather than correctness — which is why the caller lets it go rather
   * than retrying.
   *
   * @param {{ sourceKey: string, fileIndex: number, durationSeconds: number, zones: object[] }} params
   * @returns {Promise<void>}
   */
  /**
   * How fast the torrents may download in all, Infinity for no limit.
   *
   * @param {number} bytesPerSecond
   * @param {string} [because]
   * @returns {Promise<void>}
   */
  async setDownloadRate(bytesPerSecond, because = "") {
    return this.#client.setDownloadRate(bytesPerSecond, because);
  }

  /**
   * Whether the speculative levels are held back for the encoders.
   *
   * @param {boolean} held
   * @param {string} [because]
   * @returns {Promise<void>}
   */
  async setSpeculativeHold(held, because = "") {
    return this.#client.setSpeculativeHold(held, because);
  }

  async setPriorityMap({ sourceKey, fileIndex, durationSeconds, zones, postedAt }) {
    if (!sourceKey) {
      return;
    }
    return this.#client.setPriorityMap({ sourceKey, fileIndex, durationSeconds, zones, postedAt });
  }

  /**
   * One byte range of one file, as bytes, on THIS thread.
   *
   * What the media layer is built from: a container takes `readRange(start,
   * end)` and nothing else, so with this it can be parsed here instead of in
   * the torrent thread. It used to be parsed there for one stated reason —
   * "the main thread cannot open a read stream on one of its files", which is
   * true of WebTorrent's own API and not of the bytes: the pieces live in
   * shared memory and this read is the same one that serves every segment,
   * so it waits for what has not arrived and steers the swarm toward it.
   *
   * **It COPIES, deliberately.** The zero-copy path — positions across the
   * channel, the piece pinned until the far side says it is done — exists for
   * 10 MB segments on the critical path, where the copy was measured at
   * 18.84 ms. A container header is 64-256 KB and read once per file, about
   * 0.12 ms, against a parse of 0.8 s and a swarm wait of up to a minute. The
   * pinning protocol would buy nothing and is not on this path.
   *
   * @param {object} torrent
   * @param {number} fileIndex
   * @param {number} start - First byte, inclusive.
   * @param {number} end - Last byte, inclusive.
   * @returns {Promise<Buffer | null>} Null when the read failed or was cut
   *   short, which a container reads as "this file does not say".
   */
  /**
   * The byte ranges of one file the torrent holds WHOLE.
   *
   * What the subtitle walk decides from: it may read only what is already
   * downloaded, and a list taken once per pass replaces a question per cluster.
   *
   * @param {object} torrent
   * @param {number} fileIndex
   * @returns {Promise<Array<[number, number]>>}
   */
  async heldRangesOf(torrent, fileIndex) {
    const sourceKey = torrent?.sourceKey;
    return sourceKey ? this.#client.heldRanges({ sourceKey, fileIndex }) : [];
  }

  /**
   * Bytes of a range the torrent already holds, never fetched.
   *
   * Not `readRangeOf`: that one declares demand and steers the swarm, which is
   * right for a viewer waiting on a segment and wrong for a walk that must pull
   * nothing the viewer is not waiting for.
   *
   * @param {object} torrent
   * @param {number} fileIndex
   * @param {number} start
   * @param {number} end - Inclusive.
   * @returns {Promise<Buffer | null>}
   */
  async readHeldOf(torrent, fileIndex, start, end) {
    const sourceKey = torrent?.sourceKey;
    return sourceKey ? this.#client.readHeld({ sourceKey, fileIndex, start, end }) : null;
  }

  async readHeldRangesOf(torrent, fileIndex, ranges, maxBytes) {
    const sourceKey = torrent?.sourceKey;
    return sourceKey ? this.#client.readHeldRanges({ sourceKey, fileIndex, ranges, maxBytes }) : null;
  }

  async readRangeOf(torrent, fileIndex, start, end) {
    const sourceKey = torrent?.sourceKey;
    if (!sourceKey || !(end >= start) || !(start >= 0)) {
      return null;
    }
    const stream = this.#client.createReadStream({ sourceKey, fileIndex, start, end });
    const chunks = [];
    let total = 0;
    try {
      const reader = stream.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        chunks.push(Buffer.from(value));
        total += value.length;
      }
    } catch {
      return null;
    }
    return total > 0 ? Buffer.concat(chunks, total) : null;
  }

  /**
   * Which films this proxy holds right now, and how much of each.
   *
   * What content affinity is decided from: a viewer of a film somebody here is
   * already downloading costs this proxy the encode and nothing else, while the
   * same viewer sent anywhere else starts the download from nothing.
   *
   * @returns {Promise<{ infoHash: string, progress: number, bytes: number }[]>}
   */
  /** A processor profile of the torrent thread, as JSON text (`TorrentWorkerClient.cpuProfile`). */
  async cpuProfile(seconds) {
    return this.#client.cpuProfile(seconds);
  }

  async heldTorrents() {
    const answer = await this.#client.heldTorrents();
    return Array.isArray(answer?.held) ? answer.held : [];
  }

  /**
   * Shut the torrent client down and stop the thread.
   *
   * @returns {Promise<void>}
   */
  async destroyAll() {
    this.#torrents.clear();
    this.#pending.clear();
    await this.#client.destroyAll();
  }
}
