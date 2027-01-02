/**
 * @file Container orchestrator — application layer over Container domain.
 *
 * Holds ONE Container per file (key sourceKey:fileIndex), and every reader of a
 * file's statements — the track table, the media info, the keyframe table, the
 * subtitle plan and the cue walk — goes through that one. The subtitle walk used
 * to build a second container over the same file with readers of its own, which
 * read the head and the Cues table a second time under a different rule for a
 * read that had not arrived (`research/subtitles-never-appear-2026-10-01.md`).
 *
 * What is kept, and what is not: a container is kept once the bytes have said
 * what format they are (including "none this proxy knows"); a head that has not
 * arrived throws `BytesUnavailable` and leaves nothing behind, so the next ask
 * reads again. Delegates format detection to ContainerFactory. Transport-
 * agnostic — takes readRange, knows nothing about torrents or HTTP.
 */

import { ContainerFactory } from "./container/ContainerFactory.js";
import { assertCountableTimes } from "./countable-times.js";
import { BytesUnavailable, isUnavailable, missingRangesOf, strictReader } from "./container/unavailable.js";
import { OSHASH_EDGE_BYTES, hasOshash, oshash } from "./oshash.js";
import { IndexMemoryUnavailable } from "./container/memory-unavailable.js";
import { OutsideReadableEdges } from "./container/work-tags.js";
import { ChapterUnsupported } from "./container/chapters.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { openingRead } from "../../utils/opening-owner.js";
import { isStated } from "../../utils/own-words.js";
import { observeDispatchedRead, openingReadOf, openingStrictRead } from "./opening-read-scope.js";

/**
 * How much of a file's head its track table lives in.
 *
 * A fact of the FORMATS, not of the torrent: Matroska puts its Tracks element
 * in the head and MP4's `moov` is there or pointed to from there. Whoever
 * fetches bytes before asking is told this figure rather than choosing one.
 */
export const CONTAINER_HEAD_BYTES = 256 * 1024;

/** Higher urgency, earlier served time, then the smaller source interval. */
function compareReadPriority(left, right) {
  const leftRanked = Number.isFinite(left.readPriority?.rank) && left.readPriority.rank > 0;
  const rightRanked = Number.isFinite(right.readPriority?.rank) && right.readPriority.rank > 0;
  if (leftRanked !== rightRanked) return rightRanked - leftRanked;
  if (!leftRanked) return left.sequence - right.sequence;
  const leftRank = left.readPriority.rank;
  const rightRank = right.readPriority.rank;
  if (leftRank !== rightRank) return rightRank - leftRank;
  const leftServes = Number.isFinite(left.readPriority?.serves) ? left.readPriority.serves : Number.POSITIVE_INFINITY;
  const rightServes = Number.isFinite(right.readPriority?.serves) ? right.readPriority.serves : Number.POSITIVE_INFINITY;
  if (leftServes !== rightServes) return leftServes - rightServes;
  const leftSpan = Number.isFinite(left.readPriority?.from) && Number.isFinite(left.readPriority?.to)
    ? Math.max(0, left.readPriority.to - left.readPriority.from) : Number.POSITIVE_INFINITY;
  const rightSpan = Number.isFinite(right.readPriority?.from) && Number.isFinite(right.readPriority?.to)
    ? Math.max(0, right.readPriority.to - right.readPriority.from) : Number.POSITIVE_INFINITY;
  if (leftSpan !== rightSpan) return leftSpan - rightSpan;
  const leftFrom = Number.isFinite(left.readPriority?.from) ? left.readPriority.from : Number.POSITIVE_INFINITY;
  const rightFrom = Number.isFinite(right.readPriority?.from) ? right.readPriority.from : Number.POSITIVE_INFINITY;
  return leftFrom - rightFrom || left.sequence - right.sequence;
}

/**
 * The size of the file and its OpenSubtitles hash, from the two edges. Nothing
 * partial is kept: an edge that has not arrived is named instead.
 *
 * Both edges are read at once and both missing ones named in one answer. Read
 * one after the other, a cold start asked the swarm for the file's last piece
 * only once its first had arrived: on Home Assistant the last piece, which
 * also holds a Matroska file's Cues, came 2.4 s after the first and the start
 * waited for it (r66, torrent-tv/meta#178).
 *
 * @param {{ readRange: (start: number, end: number) => Promise<Buffer | null>, fileSize: number }} params
 * @returns {Promise<{ hash: string, size: number } | { missing: Array<[number, number]> } | null>}
 *   `null` for a file too short to have one.
 */
async function readFingerprint({ readRange, fileSize, sourceKey, fileIndex }) {
  if (!hasOshash(fileSize)) return null;
  const read = strictReader(readRange, fileSize,
    openingReadOf(sourceKey, fileIndex) ? openingStrictRead(sourceKey, fileIndex) : undefined);
  const reads = await Promise.allSettled([read(0, OSHASH_EDGE_BYTES - 1), read(fileSize - OSHASH_EDGE_BYTES, fileSize - 1)]);
  const failed = reads.find(reading => reading.status === "rejected" && !isUnavailable(reading.reason));
  if (failed) throw failed.reason;
  const missing = reads.filter(reading => reading.status === "rejected").map(reading => [reading.reason.start, reading.reason.end]);
  if (missing.length) return { missing };
  return { hash: oshash(fileSize, reads[0].value, reads[1].value), size: fileSize };
}

/**
 * Which bytes of a file a reading of what it states about the work may ask the
 * swarm for: the pieces that hold its first and last bytes. Those are fetched
 * when a file is opened anyway — its OpenSubtitles hash is read from both
 * edges (`readFingerprint`) and its container head from the first — so a
 * reading that stays inside them costs no download (torrent-tv/meta#139).
 *
 * Where the file lies in the torrent is what decides which pieces those are;
 * without it, the first and the last piece length of the file are taken, which
 * is never more than one piece beyond them at each end.
 *
 * @param {{ fileSize: number, fileOffset?: number, portionBytes?: number }} params
 * @returns {(start: number, end: number) => boolean}
 */
export function edgesOf({ fileSize, fileOffset, portionBytes }) {
  const piece = Number.isFinite(portionBytes) && portionBytes > 0 ? portionBytes : CONTAINER_HEAD_BYTES;
  const offset = Number.isInteger(fileOffset) && fileOffset >= 0 ? fileOffset : null;
  const headEnd = offset === null ? piece : (Math.floor(offset / piece) + 1) * piece - offset;
  const tailStart = offset === null ? fileSize - piece : Math.floor((offset + fileSize - 1) / piece) * piece - offset;
  return (start, end) => end < headEnd || start >= tailStart;
}

/**
 * One log line's worth of what a reading of work tags found: which fields the
 * file states, not their values, and whether something was left outside the
 * edges — the two things a field check counts.
 *
 * @param {{ kind: string, value?: object, reason?: string }} result
 * @returns {string}
 */
export function describeWorkTags(result) {
  if (result.kind !== "result" || !result.value) return `none (${result.reason ?? result.kind})`;
  const tags = result.value;
  const stated = Object.entries(tags)
    .filter(([key, value]) => key !== "outsideEdges" && (Array.isArray(value) ? value.length > 0 : value && typeof value === "object" ? Object.keys(value).length > 0 : value !== null))
    .map(([key, value]) => (key === "externalIds" ? `ids:${Object.keys(value).join("+")}` : key));
  return `${stated.length ? stated.join(" ") : "nothing stated"}${tags.outsideEdges ? " (some elements lie outside the edges and are not held)" : ""}`;
}

export class ContainerOrchestrator {
  #reads = new Map();
  #lifetimes = new Map();
  #containerOperations = new WeakMap();
  #observedContainers;
  #nativeAnswers;
  #activityEpoch = 0;
  #activeReads = 0;
  #readSequence = 0;
  /** The turn of the files short of metadata memory: whether a read has it, and what takes it next, in the order they came. */
  #shortTurn = { isTaken: false, waiting: new Set() };
  /** Containers (one per file) whose track starts were already logged. */
  #loggedStarts = new WeakSet();
  /** The `ctts` entries (one per track) already logged as negative. */
  #loggedOffsets = new WeakSet();
  /** The subtitle tracks (an entry per track) whose unused index was already logged. */
  #loggedIndexes = new WeakSet();
  /** The refusals (one per track) of a subtitle track that is not read, already logged. */
  #loggedRefusals = new WeakSet();

  activity() { return { epoch: this.#activityEpoch, active: this.#activeReads > 0 }; }
  constructor() {
    /** @type {Map<string, import("./container/Container.js").Container|null>} */
    this.cache = new Map();
    /** @type {Map<string, Promise<import("./container/Container.js").Container|null>>} */
    this.pending = new Map();
    /**
     * What each file's container declares, once it has said it.
     *
     * The track table is asked for the audio menu, the subtitle defaults and
     * the video facts of one file; the container keeps its own reading, and
     * this keeps the answer so the question costs nothing the second time.
     *
     * @type {Map<string, import("./tracks/index.js").ContainerTrack[]>}
     */
    this.tracks = new Map();
  }

  /**
   * The container already built for a file, if any — without reading anything.
   *
   * `undefined` means none has been built yet; `null` means the bytes were read
   * and are no format this proxy knows.
   *
   * @param {string} sourceKey
   * @param {number} fileIndex
   * @returns {import("./container/Container.js").Container | null | undefined}
   */
  known(sourceKey, fileIndex) {
    return this.cache.get(`${sourceKey}:${fileIndex}`);
  }

  packetIndexBytes() {
    return [...new Set(this.cache.values())].reduce((bytes, container) => bytes + (container?.packetIndexBytes?.() ?? 0), 0);
  }

  #lifetimeOf(key) {
    let lifetime = this.#lifetimes.get(key);
    if (!lifetime) this.#lifetimes.set(key, lifetime = {});
    return lifetime;
  }

  #observeContainer(container, { sourceKey, fileIndex, lifetime }, observeRead) {
    if (this.#observedContainers?.has(container)) return;
    if (!this.#observedContainers) this.#observedContainers = new WeakSet();
    this.#observedContainers.add(container);
    container.observeReads?.(observeRead ?? openingStrictRead(sourceKey, fileIndex, lifetime));
    // Both callbacks name the file lifetime, never the request which enabled
    // them. Their actual scopes come from each subsequently dispatched read.
    container.observeProbe?.(() => openingReadOf(sourceKey, fileIndex, lifetime));
  }

  /** Only accepted answers from the same current native container can rule out a probe. */
  observeNativeDeclarations(params, tracks, initialMedia, packets, media, defer) {
    const { openingTrace, openingContext, openingIsCurrent, signal } = params;
    const key = `${params.sourceKey}:${params.fileIndex}`;
    const accepted = this.#nativeAnswers?.get(tracks);
    if (!accepted || accepted.statement !== "tracks" || accepted.context !== openingContext ||
        accepted.port !== openingTrace || accepted.lifetime !== this.#lifetimes.get(key)) return;
    const matches = (answer, statement) => {
      const owner = this.#nativeAnswers.get(answer);
      return owner?.statement === statement && owner.container === accepted.container && owner.lifetime === accepted.lifetime &&
        owner.context === openingContext && owner.port === openingTrace;
    };
    if (!matches(initialMedia, "media-info") || !matches(media, "media-info") || packets && !matches(packets, "packets")) return;
    const record = () => {
      if (openingIsCurrent?.() !== true || signal?.aborted || params.isCurrent?.() === false ||
          this.#lifetimes.get(key) !== accepted.lifetime || this.cache.get(key) !== accepted.container) return;
      const branch = openingRead(openingTrace, "X1", accepted.lifetime, { lane: "probe" });
      branch?.mark("milestone", { mark: "branch-selected", reason: "skipped-native" });
      branch?.state(openingContext, "inapplicable", "skipped-native");
      branch?.finish("skipped", "skipped-native");
    };
    if (defer) defer(record);
    else record();
  }

  /** Read one statement without converting missing bytes into an empty answer. */
  async inspect(params, statement = "tracks") {
    if (!["container", "tracks", "media-info", "keyframes", "packets", "source-navigation", "source-ranges", "fingerprint", "work-tags", "cover", "chapters"].includes(statement)) {
      throw new TypeError(`Unknown media statement: ${statement}`);
    }
    const key = `${params.sourceKey}:${params.fileIndex}`;
    const lifetime = this.#lifetimeOf(key);
    const isCurrent = () => this.#lifetimes.get(key) === lifetime && params.isCurrent?.() !== false && params.signal?.aborted !== true;
    // Reads of one file run one after another, ordered by playback-map urgency
    // and then by interval size, so speculative extensions cannot sit ahead of
    // an exact interval the viewer needs. Told to whoever asked, apart from
    // the read itself, because the two call for different remedies
    // (torrent-tv/meta#166, #ttv-245).
    // A statement answered from what was already read reads and parses
    // nothing, so it is answered beside the queue and holds nobody up: the
    // picture's first input of an AVI waited about 4 s behind the sound's
    // table of the whole film it does not use (r38, torrent-tv/meta#178).
    const aside = this.#answersWithoutReading(key, statement, params.packetInterval);
    // Chapter discovery can walk a whole file when the format has no chapter
    // index. Keep it serial with other chapter reads, but out of the queue used
    // to prepare playback inputs for this file.
    const queueKey = statement === "chapters" ? `${key}:chapters` : key;
    const askedAt = performance.now();
    const port = params.openingTrace;
    const label = port ? traceStatement(statement) : null;
    const lane = port ? statement === "chapters" ? "chapters" : "file" : null;
    const currentTrace = port ? () => isCurrent() && params.openingIsCurrent?.() !== false : undefined;
    const details = port ? { lane, ...(label ? { statement: label } : {}),
      ...(params.openingRole ? { role: params.openingRole } : {}) } : undefined;
    const operation = port && openingRead(port, "P2", lifetime, details);
    const lock = port && !aside ? openingRead(port, "ReadQueue", lifetime, details) : null;
    operation?.mark("demand");
    const attach = port ? op => {
      if (!op) return;
      op.attach(params.openingContext, params.signal, currentTrace);
      for (const edge of params.openingEdges ?? []) op.attach(edge.context, params.signal,
        () => currentTrace() && edge.isCurrent());
    } : undefined;
    attach?.(operation);
    const perform = async () => {
      if (!isCurrent()) return { result: { kind: "terminal", reason: "request-obsolete", requestId: params.requestId } };
      const startedAt = performance.now();
      const revision = params.onReadStart?.(statement);
      // The hint used to choose a lane says nothing about the actual answer.
      // It may be evicted before dispatch, or filled by the read ahead of us.
      const trace = port ? { port, operation, lifetime, sourceKey: params.sourceKey, fileIndex: params.fileIndex,
        context: params.openingContext, edges: params.openingEdges, signal: params.signal, isCurrent: currentTrace,
        attach, role: params.openingRole } : null;
      const input = { ...params, isCurrent };
      const result = await (trace ? observeDispatchedRead(trace, () => this.#inspectRead(input, statement, operation))
        : this.#inspectRead(input, statement));
      const endedAt = performance.now();
      if (operation) {
        if (!currentTrace()) operation.finish("superseded", "stale-result", "discard");
        else if (result.kind === "result") operation.finish("success");
        else if (result.kind === "needs-ranges" || result.kind === "needs-memory") {
          if (result.kind === "needs-ranges") operation.range("missing", result.ranges);
          operation.finish("pending", result.kind === "needs-ranges" ? "source-ranges-missing" : "memory-blocked");
        } else operation.finish("failed", "invalid-result");
      }
      params.onTimed?.(statement, startedAt - askedAt, endedAt - startedAt);
      params.onObserved?.({ statement, askedAt, startedAt, endedAt, queuedMs: startedAt - askedAt,
        readMs: endedAt - startedAt, cached: aside, result: result.kind, reason: result.reason, ranges: result.ranges });
      return { result, revision };
    };
    const reading = aside ? Promise.resolve().then(perform) : this.#queueRead(queueKey, { params, isCurrent, perform, lock,
      takesTurn: () => this.#takesTurn(key, statement, params.packetMemory) });
    let observed;
    try {
      observed = await reading;
    } catch (error) {
      operation?.finish("failed", "invalid-result");
      throw error;
    }
    const { result, revision } = observed;
    if (!isCurrent()) {
      operation?.finish("cancelled", "stale-result", "discard");
      return { kind: "terminal", reason: "request-obsolete", requestId: params.requestId };
    }
    if (result.kind === "needs-ranges") params.onNeedsRanges?.(result);
    if (statement === "tracks" && result.kind === "result") params.onTracks?.(result.value);
    await params.onReadResult?.(statement, result, revision);
    return result;
  }

  /** Run one media read at a time per file, in the map's order of urgency. */
  #queueRead(key, { params, isCurrent, perform, lock, takesTurn }) {
    let queue = this.#reads.get(key);
    // `pending` holds what waits. `order` holds it from the last to be served to
    // the first once `sorted`; a read that joins is put at its end, and the next
    // take sorts again, which finds the earlier order in place. A withdrawn read
    // stays in `order` until `#dropWithdrawn`, a take that reaches it or a sort
    // removes it.
    if (!queue) this.#reads.set(key, queue = { active: false, pending: new Set(), order: [], sorted: true });
    return new Promise((resolve, reject) => {
      const entry = { params, isCurrent, perform, takesTurn, resolve, reject, lock, readPriority: params.readPriority,
        sequence: this.#readSequence++, started: false, abort: null };
      const cancel = () => {
        if (entry.started) return;
        if (!queue.pending.delete(entry)) return;
        this.#dropWithdrawn(queue);
        lock?.finish("cancelled", "stale-result", "discard");
        params.signal?.removeEventListener("abort", entry.abort);
        resolve({ result: { kind: "terminal", reason: "request-obsolete", requestId: params.requestId } });
        this.#drainReadQueue(key, queue);
      };
      entry.abort = cancel;
      queue.pending.add(entry);
      lock?.attach(params.openingContext, params.signal, () => isCurrent() && params.openingIsCurrent?.() !== false);
      const predecessor = lock && queue.activeLock?.sameStream(params.openingTrace) ? queue.activeLock.id : null;
      lock?.mark("queue", { count: queue.pending.size, ...(queue.active ? { reason: "lock-occupied" } : {}),
        ...(predecessor ? { predecessor } : {}) });
      queue.order.push(entry);
      queue.sorted = false;
      if (params.signal?.aborted) cancel();
      else params.signal?.addEventListener("abort", cancel, { once: true });
      this.#drainReadQueue(key, queue);
    });
  }

  /**
   * Drop the withdrawn reads from `order` when they are more than the waiting
   * ones; called after a withdrawal and after a waiting read is taken out of
   * `pending`. Otherwise they would be held while another read is made. The
   * filter keeps the places of the others, so `sorted` stands.
   */
  #dropWithdrawn(queue) {
    if (queue.order.length > 2 * queue.pending.size) {
      queue.order = queue.order.filter(waiting => queue.pending.has(waiting));
    }
  }

  #drainReadQueue(key, queue) {
    if (queue.active) return;
    while (queue.pending.size > 0) {
      if (!queue.sorted) {
        queue.order = queue.order.filter(waiting => queue.pending.has(waiting));
        queue.order.sort((left, right) => compareReadPriority(right, left));
        queue.sorted = true;
      }
      const entry = queue.order.pop();
      // A withdrawn read still in the order is passed over here.
      if (!queue.pending.delete(entry)) continue;
      this.#dropWithdrawn(queue);
      entry.params.signal?.removeEventListener("abort", entry.abort);
      if (!entry.isCurrent()) {
        entry.lock?.finish("cancelled", "stale-result", "discard");
        entry.resolve({ result: { kind: "terminal", reason: "request-obsolete", requestId: entry.params.requestId } });
        continue;
      }
      entry.started = true;
      queue.active = true;
      queue.activeLock = entry.lock;
      entry.lock?.mark("acquire");
      Promise.resolve().then(() => this.#performInTurn(entry)).then(entry.resolve, entry.reject).finally(() => {
        entry.lock?.mark("release");
        entry.lock?.finish("no-change");
        queue.active = false;
        queue.activeLock = null;
        if (queue.pending.size === 0 && this.#reads.get(key) === queue) this.#reads.delete(key);
        else this.#drainReadQueue(key, queue);
      });
      return;
    }
    if (this.#reads.get(key) === queue) this.#reads.delete(key);
  }

  /**
   * Make one read, in its turn when it takes one. Two files that each reserve, leave the event loop, are refused the next
   * bytes and give the first back would refuse each other, and each release would wake the other, without end; in its turn
   * a read is refused only by what others keep (torrent-tv/meta#503).
   *
   * The turn ends with the read, however it ends. Bytes that have not arrived end it as well: a read answers
   * `needs-ranges` and is made again when they come, so no turn lasts while the swarm is waited for.
   */
  async #performInTurn({ params, perform, takesTurn }) {
    // Counted as one read by the memory of indexes, which then tells its releases from those of others.
    const read = () => params.packetMemory?.reading ? params.packetMemory.reading(perform) : perform();
    if (!takesTurn()) return read();
    // Withdrawn while it waited: it has no turn to end, and `perform` answers that it is obsolete, without reading.
    if (!await this.#takeTurn(params.signal)) return perform();
    try {
      return await read();
    } finally {
      const [next] = this.#shortTurn.waiting;
      if (next) next();
      else this.#shortTurn.isTaken = false;
    }
  }

  /**
   * Whether a read takes a turn: its file is short of memory and its container gives back what it had reserved when it is
   * refused, which a file without a container yet is taken to do. A walk for chapters reserves once, at its end, and may
   * cover the whole file, so nothing waits for it.
   */
  #takesTurn(key, statement, memory) {
    if (statement === "chapters" || memory?.isShort?.() !== true) return false;
    const container = this.cache.get(key);
    return container === undefined || container?.givesBackRefused === true;
  }

  /** Resolves with true once the turn is this read's, which then has to end it, or with false when `signal` withdraws the read first. */
  #takeTurn(signal) {
    const turn = this.#shortTurn;
    if (signal?.aborted) return false;
    if (!turn.isTaken) return turn.isTaken = true;
    return new Promise(resolve => {
      const leave = isMine => {
        turn.waiting.delete(take);
        signal?.removeEventListener("abort", withdraw);
        resolve(isMine);
      };
      const take = () => leave(true), withdraw = () => leave(false);
      turn.waiting.add(take);
      signal?.addEventListener("abort", withdraw, { once: true });
    });
  }

  #cancelQueuedReads(key) {
    const queue = this.#reads.get(key);
    if (!queue) return;
    const waiting = [...queue.pending];
    queue.pending.clear();
    queue.order = [];
    for (const entry of waiting) {
      entry.lock?.finish("cancelled", "stale-result", "discard");
      entry.params.signal?.removeEventListener("abort", entry.abort);
      entry.resolve({ result: { kind: "terminal", reason: "request-obsolete", requestId: entry.params.requestId } });
    }
    if (this.#reads.get(key) === queue) this.#reads.delete(key);
  }

  /** Whether a statement of this file is answered from what was already read: its track table kept here, or the container's word. */
  #answersWithoutReading(key, statement, interval) {
    if (statement === "tracks" && this.tracks.has(key)) return true;
    return this.cache.get(key)?.answersWithoutReading?.(statement, interval ?? null) === true;
  }

  /**
   * Say, once per file, where its tracks start when any of them starts after 0
   * — the line that shows in the field whether the timeline start was read from
   * the tracks (torrent-tv/meta#502). The file is its container: one is cached
   * per file, however many media-info objects it builds.
   */
  #logTrackStarts(container, info, requestId, fileIndex) {
    const starts = info?.trackStarts;
    if (!starts?.some((entry) => entry.startSeconds > 0) || this.#loggedStarts.has(container)) return;
    this.#loggedStarts.add(container);
    const tracks = starts.map((entry) => `${entry.type} #${entry.trackNumber} ${entry.startSeconds.toFixed(6)}s (${entry.source})`);
    logger.info(`media request=${requestId} file ${fileIndex} (${info.format}): timeline starts at ` +
      `${(info.startTimeSeconds ?? 0).toFixed(6)}s from ${info.startTimeSource ?? "earlier-rule"}; track starts ${tracks.join(", ")}`);
  }

  /**
   * Say, once per track, that a version 0 `ctts` holds negative composition
   * offsets (torrent-tv/meta#504): the line that shows in the field that the
   * file's offsets were read signed. The container records each track once,
   * whichever reading meets its table first.
   */
  #logNegativeOffsets(container) {
    for (const entry of container.negativeCompositionOffsets?.values() ?? []) {
      if (this.#loggedOffsets.has(entry)) continue;
      this.#loggedOffsets.add(entry);
      // The label is a torrent's file name: untrusted, escaped for a log line.
      const label = JSON.stringify(String(container.label)).slice(1, -1);
      logger.info(`${container.formatName} "${label}": ctts version 0 holds negative composition offsets ` +
        `(smallest ${entry.smallest} ticks at ${entry.timescale}); read signed, as ffmpeg reads them`);
    }
  }

  /**
   * Say, once per track, that a subtitle's index is not used and why
   * (torrent-tv/meta#261): its packets are then read from the first cluster,
   * which may take minutes, and the line tells that from a slow download.
   */
  #logRefusedIndexes(container) {
    for (const entry of container.refusedSubtitleIndexes?.values() ?? []) {
      if (this.#loggedIndexes.has(entry)) continue;
      this.#loggedIndexes.add(entry);
      // The label is a torrent's file name: untrusted, escaped for a log line.
      const label = JSON.stringify(String(container.label)).slice(1, -1);
      logger.info(`${container.formatName} "${label}": Cues not used for subtitle track ${entry.trackNumber}: ` +
        `${entry.reason}; read from the first cluster`);
    }
  }

  /**
   * Say how much of its index an OpenDML AVI holds, when that first covers an interval and when it is whole
   * (torrent-tv/meta#503): whether the film started from the first parts, and when a seek stopped waiting for the others.
   */
  #logIndexNotes(container) {
    for (const { parts, total, bytes, seconds, durationSeconds, askedMs } of container.takeIndexNotes?.() ?? []) {
      // The label is a torrent's file name: untrusted, escaped for a log line.
      const label = JSON.stringify(String(container.label)).slice(1, -1);
      const said = number => number === null ? "an unknown number of" : String(Number(number.toFixed(3)));
      logger.info(`AVI "${label}": index holds ${parts} of ${total} parts, ${bytes} bytes, covers ${said(seconds)} s of ${said(durationSeconds)} s, ` +
        `${Math.round(askedMs)}ms after it was first asked for`);
    }
  }

  /**
   * Say, once per track, that a track of the file is refused by itself and what was found (torrent-tv/meta#588): the film
   * plays and the track stays in the list and gives no cues, and the line tells that from cues still being read.
   */
  #logRefusedTracks(container, index) {
    for (const refusal of index?.refusals?.() ?? []) {
      if (!refusal.message || this.#loggedRefusals.has(refusal)) continue;
      this.#loggedRefusals.add(refusal);
      // The label is a torrent's file name: untrusted, escaped for a log line.
      const label = JSON.stringify(String(container.label)).slice(1, -1);
      logger.info(`${container.formatName} "${label}": ${refusal.message}`);
    }
  }

  async #inspectRead(params, statement, operation) {
    const requestId = params.requestId ?? `${params.sourceKey}:${params.fileIndex}:${statement}`;
    this.#activityEpoch++;
    this.#activeReads++;
    let container = null;
    try {
      if (statement === "fingerprint") {
        operation?.mark("start");
        // A fact about the bytes at the two ends of the file, whatever the format.
        const value = await readFingerprint(params);
        if (value?.missing) {
          logger.info(`media request=${requestId} needs bytes=${value.missing.map(([start, end]) => `${start}-${end}`).join(",")}`);
          return { kind: "needs-ranges", ranges: value.missing, requestId };
        }
        return value ? { kind: "result", value, requestId } : { kind: "terminal", reason: "file-too-short", requestId };
      }
      // Tracks in the orchestrator's own table are an exact held statement;
      // even a read that went through the queue may take this branch.
      const key = `${params.sourceKey}:${params.fileIndex}`;
      const heldTracks = statement === "tracks" ? this.tracks.get(key) : null;
      if (!heldTracks) operation?.mark("start");
      container = await this.containerFor(params);
      if (!container) {
        const result = { kind: "terminal", reason: "format-not-supported", requestId };
        logger.info(`media request=${requestId} terminal=${result.reason}`);
        return result;
      }
      if (params.openingTrace) {
        const current = openingReadOf(params.sourceKey, params.fileIndex);
        if (current && this.#lifetimes.get(key) === current.lifetime && this.cache.get(key) === container) {
          this.#observeContainer(container, current);
        }
      }
      let value;
      if (statement === "container") {
        value = container;
      } else if (statement === "tracks") {
        value = this.tracks.get(key);
        if (operation && value && params.isCurrent?.() !== false && params.openingIsCurrent?.() !== false) {
          operation.cache("statement", "hit", "answer-returned");
        }
        if (!value) {
          value = await container.readTracks();
          if (!Array.isArray(value)) throw new Error("Container did not return a track table.");
          if (params.isCurrent?.() === false) return { kind: "terminal", reason: "request-obsolete", requestId };
          this.tracks.set(key, value);
        }
      } else if (statement === "media-info") {
        value = await container.readMediaInfo();
        // Every container answers here, so the one check of its times is here.
        assertCountableTimes(value, container.fileSize);
        this.#logTrackStarts(container, value, requestId, params.fileIndex);
        this.#logNegativeOffsets(container);
      } else if (statement === "keyframes") {
        value = await container.readKeyframeIndex();
      } else if (statement === "work-tags" || statement === "cover") {
        value = await (statement === "cover" ? container.readCover(edgesOf(params)) : container.readWorkTags(edgesOf(params)));
        if (value === null) return { kind: "terminal", reason: statement === "cover" ? "no-cover" : "format-states-nothing", requestId };
      } else if (statement === "source-navigation") {
        value = await container.supportsOriginalSourceRanges?.(params.packetInterval ?? null) === true;
      } else if (statement === "source-ranges") {
        if (typeof container.readSourceRanges !== "function") return { kind: "terminal", reason: "source-range-index-not-supported", requestId };
        value = await container.readSourceRanges(params.packetInterval);
        if (value.kind !== "result") return { ...value, requestId };
      } else if (statement === "packets") {
        try {
          value = await container.readPacketIndex(params.packetInterval, { isCurrent: params.isCurrent, signal: params.signal, account: params.walkAccount });
        } finally {
          // Said while the read still waits for bytes, not after it.
          this.#logRefusedIndexes(container);
        }
        if (value === null) return { kind: "terminal", reason: "request-obsolete", requestId };
        this.#logNegativeOffsets(container);
        this.#logRefusedTracks(container, value);
        const readRange = (start, end) => container.readRange(start, end, { signal: params.signal });
        await value?.prepareAudioDependencies?.(params.packetInterval, readRange);
      } else if (statement === "chapters") {
        value = await container.readChapters({ read: params.readHeld ?? params.readRange,
          isCurrent: params.isCurrent,
          ranges: params.heldRanges ? await params.heldRanges() : undefined });
        if (params.isCurrent?.() === false) return { kind: "terminal", reason: "request-obsolete", requestId };
        params.acceptChapterResult?.(value);
        if (!value.complete && value.pending) return { kind: "needs-ranges", ranges: [[value.pending.start, value.pending.end]], value, requestId };
      } else {
        throw new TypeError(`Unknown media statement: ${statement}`);
      }
      const result = { kind: "result", value, requestId };
      if (params.openingTrace && params.openingContext &&
          (statement === "tracks" || statement === "media-info" || statement === "packets") &&
          ContainerFactory.isNative(container) && this.cache.get(key) === container) {
        this.#nativeAnswers ??= new WeakMap();
        this.#nativeAnswers.set(result, { statement, container, lifetime: this.#lifetimes.get(key),
          context: params.openingContext, port: params.openingTrace });
      }
      return result;
    } catch (error) {
      if (params.isCurrent?.() === false) return { kind: "terminal", reason: "request-obsolete", requestId };
      if (error instanceof ChapterUnsupported) return { kind: "terminal", reason: "chapter-not-supported", chapterReason: error.message, requestId };
      if (error instanceof IndexMemoryUnavailable) {
        const memory = params.packetMemory?.refusalOf?.(error.bytes);
        const result = { kind: "needs-memory", bytes: error.bytes, requestId, ...(memory ? { memory } : {}) };
        logger.info(`media request=${requestId} needs memory=${error.bytes}`);
        return result;
      }
      if (error instanceof OutsideReadableEdges) {
        // Not a fault and not "not here yet": the bytes lie where this reading
        // may not ask for them. Asked again, it reads them once they are held.
        return { kind: "terminal", reason: "outside-edges", requestId };
      }
      if (isUnavailable(error)) {
        const ranges = missingRangesOf(error);
        const result = { kind: "needs-ranges", ranges, requestId, ...(error.passive ? { passive: true } : {}),
          ...(error.isIndex ? { isIndex: true } : {}), ...(error.readAhead ? { readAhead: error.readAhead } : {}) };
        logger.info(`media request=${requestId} needs ` + (ranges.length === 1 ? `bytes=${error.start}-${error.end}`
          : `${ranges.length} ranges of ${ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0)} bytes, ${ranges[0][0]}-${ranges.at(-1)[1]}`));
        return result;
      }
      const message = error?.message ?? String(error);
      logger.warn(`media request=${escapeLogLine(requestId)} terminal=media-read-failed: ${escapeLogLine(message)}`);
      // Only what a reader says of the file goes with the result; of any other error the code alone does.
      return { kind: "terminal", reason: "media-read-failed", requestId,
        ...(isStated(error) ? { message } : { isUnexpected: true }) };
    } finally {
      // Said also of a read that still waits for bytes: it may have read the last part of an index for a later interval.
      if (container) this.#logIndexNotes(container);
      this.#activeReads--;
      this.#activityEpoch++;
    }
  }

  /**
   * The file's one container, built on first ask.
   *
   * @param {object} params
   * @param {string} params.sourceKey
   * @param {number} params.fileIndex
   * @param {(start:number,end:number)=>Promise<Buffer|null>} params.readRange
   * @param {number} params.fileSize
   * @param {string} [params.label]
   * @param {number} [params.portionBytes]
   * @returns {Promise<import("./container/Container.js").Container|null>}
   * @throws {import("./container/unavailable.js").BytesUnavailable} While the
   *   head has not arrived. Nothing is kept for it.
   */
  async containerFor({ sourceKey, fileIndex, readRange, fileSize, label = "", portionBytes, probe, packetMemory }) {
    const key = `${sourceKey}:${fileIndex}`;
    const lifetime = this.#lifetimeOf(key);
    const current = openingReadOf(sourceKey, fileIndex, lifetime);
    if (this.cache.has(key)) {
      const kept = this.cache.get(key);
      if (kept && current) {
        this.#observeContainer(kept, current);
        if (current.isCurrent()) current.operation?.cache("container", "hit", "returned-container");
      }
      return kept;
    }
    const pending = this.pending.get(key);
    if (pending) {
      const shared = this.#containerOperations.get(pending);
      if (shared?.sameStream(current?.port)) {
        shared.cache("container", "joined", "pending-promise");
        current.attach?.(shared);
      } else current?.operation?.cache("container", "unknown", "unobserved", { reason: "before-opt-in" });
      return pending;
    }
    const operation = current && openingRead(current.port, "P2", lifetime, { lane: "file" });
    current?.attach?.(operation);
    operation?.cache("container", "miss", "absent");
    operation?.mark("start");
    const params = { readRange, fileSize, label, portionBytes, probe, packetMemory };
    const observeRead = current && openingStrictRead(sourceKey, fileIndex, lifetime);
    const p = (current ? observeDispatchedRead({ ...current, operation },
      () => ContainerFactory.create({ ...params, observeRead })) : ContainerFactory.create(params))
      .then((c) => {
        if (this.pending.get(key) !== p) throw new Error("Container request was withdrawn.");
        this.cache.set(key, c);
        if (c && current) this.#observeContainer(c, current, observeRead);
        operation?.finish(c ? "success" : "failed", c ? undefined : "unsupported");
        const from = c?.packetStart ? `, packets from byte ${c.packetStart}` : "";
        if (c) logger.info(`container: ${c.formatName} for "${label}"${from}`);
        else logger.info(`container: unknown for "${label}"`);
        return c;
      })
      .catch((e) => {
        if (this.pending.get(key) !== p) operation?.finish("superseded", "stale-result", "discard");
        else operation?.finish(isUnavailable(e) ? "pending" : "failed", isUnavailable(e) ? "source-ranges-missing" : "invalid-result");
        if (!isUnavailable(e)) {
          logger.warn(`container: failed for "${escapeLogLine(label)}": ${escapeLogLine(e?.message ?? e)}`);
        }
        throw e;
      })
      .finally(() => {
        if (this.pending.get(key) === p) this.pending.delete(key);
      });
    this.pending.set(key, p);
    if (operation) this.#containerOperations.set(p, operation);
    return p;
  }

  /** A direct-index read bypasses the file's queue, not its retained strict reader. */
  observeDirectRead({ sourceKey, fileIndex, openingTrace, openingContext, openingRole, openingEdges }, operation, isCurrent, read) {
    if (!openingTrace) return read();
    const key = `${sourceKey}:${fileIndex}`;
    const lifetime = this.#lifetimeOf(key);
    const container = this.cache.get(key);
    if (container) this.#observeContainer(container, { sourceKey, fileIndex, lifetime });
    return observeDispatchedRead({ port: openingTrace, context: openingContext, role: openingRole, edges: openingEdges,
      lifetime, sourceKey, fileIndex, operation, isCurrent }, read);
  }

  /**
   * The same, answering null rather than throwing while the head is not here —
   * for the callers whose own answer to "not yet" is "nothing yet".
   *
   * @param {object} params - same as containerFor
   * @returns {Promise<import("./container/Container.js").Container|null>}
   */
  async getContainer(params) {
    const result = await this.inspect(params, "container");
    return result.kind === "result" ? result.value : null;
  }

  /**
   * @param {object} params - same as containerFor
   * @returns {Promise<import("./tracks/index.js").ContainerTrack[]>} Empty while
   *   the bytes have not arrived; that empty answer is not kept.
   */
  async getTracks(params) {
    const result = await this.inspect(params, "tracks");
    return result.kind === "result" ? result.value : [];
  }

  /**
   * What the file declares about itself as a whole — format, duration, and
   * where its own timeline begins.
   *
   * A `null` field means the container does not declare it, which is a final
   * answer about the container. A null RESULT means the bytes have not arrived,
   * or the format is unknown; neither is kept here.
   *
   * @param {object} params - same as containerFor
   * @returns {Promise<import("./container/Container.js").ContainerMediaInfo|null>}
   */
  async getMediaInfo(params) {
    const result = await this.inspect(params, "media-info");
    return result.kind === "result" ? result.value : null;
  }

  /**
   * @param {object} params - same as containerFor
   * @returns {Promise<{times:number[],tolerance:number}|null>} Null where the
   *   file has no usable index, or is of no known format.
   * @throws {import("./container/unavailable.js").BytesUnavailable} While the
   *   bytes the index needs have not arrived — so that the keyframe table does
   *   not record "no keyframes" for a file whose index is still downloading.
   */
  async getKeyframeIndex(params) {
    const result = await this.inspect(params, "keyframes");
    if (result.kind === "needs-memory") throw new IndexMemoryUnavailable(result.bytes);
    if (result.kind === "needs-ranges") {
      const [[start, end]] = result.ranges;
      throw new BytesUnavailable(start, end, 0, result.ranges);
    }
    return result.kind === "result" ? result.value : null;
  }

  forget(sourceKey, fileIndex) {
    const prefix = `${sourceKey}:`;
    for (const key of this.#lifetimes.keys()) {
      if (fileIndex === undefined ? key.startsWith(prefix) : key === `${sourceKey}:${fileIndex}`) {
        this.#lifetimes.delete(key);
        this.#cancelQueuedReads(key);
        this.#cancelQueuedReads(`${key}:chapters`);
      }
    }
    if (fileIndex === undefined) {
      for (const k of [...this.cache.keys()]) if (k.startsWith(`${sourceKey}:`)) this.cache.delete(k);
      for (const k of [...this.pending.keys()]) if (k.startsWith(`${sourceKey}:`)) this.pending.delete(k);
      for (const k of [...this.tracks.keys()]) if (k.startsWith(`${sourceKey}:`)) this.tracks.delete(k);
      return;
    }
    this.cache.delete(`${sourceKey}:${fileIndex}`);
    this.pending.delete(`${sourceKey}:${fileIndex}`);
    this.tracks.delete(`${sourceKey}:${fileIndex}`);
  }
}

function traceStatement(statement) {
  if (statement === "source-ranges" || statement === "source-navigation") return "segment-ranges";
  if (statement === "work-tags" || statement === "cover") return "metadata";
  return statement === "container" ? null : statement;
}

export const containerOrchestrator = new ContainerOrchestrator();
