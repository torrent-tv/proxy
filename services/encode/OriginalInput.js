import { createHash } from "node:crypto";
import { pipeline, Transform } from "node:stream";

/** Retain complete original byte ranges under the encoder's input allowance.
 * The available-only reader acquires complete pieces atomically before copying;
 * owned buffers then outlive torrent eviction without keeping duplicate pins.
 *
 * THE RUN STARTS ONCE WHAT FFMPEG OPENS WITH IS COPIED. Each source's largest
 * range — the stretch of film — is copied after the rest, and the answer comes
 * back before it: FFmpeg's start and its reads of the header and the index then
 * overlap that copy, and a read inside the stretch waits for it. Field
 * 2026-10-12, after a seek back: 126.5 MB copied in 16.3 s before the encoder
 * was started, then 10.1 s of its own open, and the viewer stood 33 s
 * (torrent-tv/meta#178). `whole` settles when everything is copied — true — or
 * when the copy failed or the input was released first — false.
 */
export async function admitOriginalInput({ sources, reserve, readRanges, work, observeCopy, now = Date.now, storage = null, files = new Map() }) {
  const bytes = originalInputBytes(sources);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError("Original input requires complete finite byte ranges.");
  const releaseBudget = storage ? storage.release : await reserve(bytes);
  if (typeof releaseBudget !== "function") return releaseBudget?.kind === "terminal" ? releaseBudget : { kind: "needs-memory", bytes };
  const held = new Map();
  const hash = createHash("sha256");
  let retained = false;
  // How long the copy itself took, apart from any wait for memory or bytes
  // before it: the figure a run's stretch is sized from, read where the copy is.
  let copyMs = 0;
  let diskBytes = 0;
  // When the first stretch's copy was asked for, and whether the whole copy has
  // settled: read by the start forecast to say what is left of the copy.
  let deferredStartedAt = null;
  let copySettled = false;
  // Per source, the range copied after the answer: its position in the
  // source's ranges, and the copy's promise once it has begun.
  const later = [];
  let released = false;
  const residentCopies = work && !storage ? new Set() : null;
  const withdrawCopies = () => {
    if (!residentCopies) return;
    for (const copy of residentCopies) copy.residence("withdrawn");
    residentCopies.clear();
  };
  const retainCopy = copy => {
    if (!copy) return;
    copy.residence("readable");
    residentCopies.add(copy);
  };
  const read = async (source, ranges, deferred = false, noteCopy) => {
    if (files.has(source.fileIndex)) return ranges.map(() => true);
    if (storage) return await storage.copy(source, ranges, deferred) ? ranges.map(() => true) : null;
    const copyWork = work?.copy(source, ranges, deferred);
    const startedAt = now();
    const finishRead = observeCopy?.(copyWork?.work);
    let complete = false;
    try {
      const buffers = await readRanges(source, ranges, bytes);
      copyMs += Math.max(0, now() - startedAt);
      if (buffers === null) return null;
      if (!Array.isArray(buffers) || buffers.length !== ranges.length || buffers.some((buffer, index) =>
        !Buffer.isBuffer(buffer) || buffer.length !== ranges[index][1] - ranges[index][0] + 1)) {
        throw new Error("Original input reader returned incomplete ranges.");
      }
      complete = true;
      if (copyWork) noteCopy(copyWork);
      return buffers;
    } finally {
      copyWork?.finish(complete);
      finishRead?.();
    }
  };
  try {
    for (const source of sources) {
      const { ranges } = source.input;
      const deferred = !files.has(source.fileIndex) && ranges.length > 1 ? largestRangeOf(ranges) : -1;
      const first = ranges.filter((_, index) => index !== deferred);
      let copy;
      const buffers = await read(source, first, false, observed => { copy = observed; });
      if (buffers === null) return { kind: "needs-bytes", sourceKey: source.sourceKey, fileIndex: source.fileIndex, ranges };
      // THE INPUT IS NAMED BY WHAT IT IS, NOT BY ITS BYTES. Every source is a
      // torrent whose pieces are verified before they are stored, and a read
      // gives every byte or none, so the same source, file, ranges and
      // selections are the same bytes. Hashing the bytes as well took 13.45 s
      // of 180 s of the main thread on a Matroska film whose picture and sound
      // copy the same ~30 MB a piece (torrent-tv/meta#178).
      hash.update(JSON.stringify([source.sourceKey, source.fileIndex, ranges, source.input.selections]));
      // What it answers otherwise than it is stored is a part of what it is.
      if (source.input.edits?.length) hash.update(digestOf(source.input.edits));
      const entry = { source, buffers: ranges.map((_, index) => index === deferred ? null : buffers[index - (deferred >= 0 && index > deferred ? 1 : 0)]) };
      held.set(source.fileIndex, entry);
      retainCopy(copy);
      if (deferred >= 0) later.push({ entry, position: deferred });
    }
    let runReleased = false, owners = 1, finishClose;
    const closed = new Promise(resolve => { finishClose = resolve; });
    let failed = false;
    let observeHttpWait;
    retained = true;
    // ONE READ FOR THE STRETCH. Copied a torrent piece per read (2.97.12), a
    // stretch took 33.1 s for 83.9 MB on the field's AVI against 126.5 MB in
    // 16.3 s as one read beside another copy (torrent-tv/meta#178): each read
    // waits its turn on two busy threads, and the stretch paid that once per
    // piece. A release therefore discards the stretch when its read returns.
    const copyLater = job => {
      deferredStartedAt ??= now();
      let copy;
      return read(job.entry.source, [job.entry.source.input.ranges[job.position]], true, observed => { copy = observed; }).then(buffers => {
        job.settled = true;
        if (buffers === null) { failed = true; return false; }
        if (released) return false;
        job.entry.buffers[job.position] = buffers[0];
        retainCopy(copy);
        return true;
      }, () => { job.settled = true; failed = true; return false; });
    };
    // The stretches, one source after another: they share one reader, and the
    // first source's stretch is the one FFmpeg reaches first.
    const whole = (async () => {
      try {
        for (const job of later) {
          if (released) return false;
          job.copy = job.copy ?? copyLater(job);
          if (!await job.copy) return false;
        }
        return !released;
      } finally {
        copySettled = true;
      }
    })();
    // A read of a stretch waits for its copy, which begins at once for the
    // stretch asked for even when another is still being copied before it.
    // What FFmpeg asked of this input, for the run's own account of where its
    // time went: field 2026-10-08, a run took 6-9 s for a piece FFmpeg makes in
    // 1.6 s from a file, and nothing said whether it was waiting on its input.
    const reads = { count: 0, bytes: 0, firstAt: 0, lastAt: 0 };
    // Each answer FFmpeg was sent, in order: where it began, where its range
    // ended, what was handed to the system before the connection closed, and
    // whether all of it was (torrent-tv/meta#177).
    /** @type {{ fileIndex: number, start: number, end: number, written: number, handedOver: boolean, at: number }[]} */
    const answers = [];
    // When FFmpeg's reads waited for a stretch still being copied.
    /** @type {{ from: number, to: number | null }[]} */
    const waits = [];
    const answer = (entry, position, start, stop, answeringHttp = false) => {
      const now = Date.now();
      reads.count += 1;
      reads.bytes += stop - start + 1;
      reads.firstAt ||= now;
      reads.lastAt = now;
      const [from] = entry.source.input.ranges[position];
      const edits = editsWithin(entry.source.input.edits, start, stop);
      const file = files.get(entry.source.fileIndex);
      if (file) {
        // Packet learning reads only an already-owned memory copy; disk has no
        // such copy. Its ordinary container reader already reads this file.
        if (!answeringHttp) return null;
        const stream = file.stream(start, stop, bytes => { diskBytes += bytes; });
        return stream ? { length: file.length, end: stop, size: stop - start + 1, stream: edits ? editedStream(stream, edits) : stream } : null;
      }
      if (storage) {
        const held = storage.slices(entry.source, start, stop, answeringHttp);
        if (!held) return null;
        // The shared bytes, in which other inputs state other edits, stay as they are. An HTTP answer takes them in parts, so
        // none is copied for the few that differ.
        const chunks = edits ? answeringHttp ? edits.ofAll(held.buffers) : [...edits.ofAll(held.buffers)] : held.buffers;
        return { length: entry.source.input.fileLength, end: stop, size: stop - start + 1,
          ...(answeringHttp && chunks.length !== 1 ? { chunks } : { bytes: joined(chunks) }), release: held.release };
      }
      const stored = [entry.buffers[position].subarray(start - from, stop - from + 1)];
      return { length: entry.source.input.fileLength, end: stop, bytes: joined(edits ? [...edits.ofAll(stored)] : stored) };
    };
    const drop = () => {
      owners--;
      if (owners || released) return;
      released = true;
      held.clear();
      withdrawCopies();
      releaseBudget();
      void Promise.all([whole, ...[...files.values()].map(file => file.release())]).then(finishClose);
    };
    return {
      kind: "result", original: true, sources, bytes, fingerprint: hash.digest("hex"),
      // The hold its memory is named by in the memory ledger: the lease of the shared store, else its reservation's.
      hold: storage ? storage.id : releaseBudget.hold ?? null,
      // What the copy took so far; final once `whole` has settled.
      get copyMs() { return storage ? storage.stats.copyMs : copyMs; },
      get copiedBytes() { return storage ? storage.stats.copiedBytes : bytes; },
      get sharedBytes() { return storage ? storage.stats.sharedBytes : 0; },
      get diskBytes() { return diskBytes; },
      // Whether a file is read where it lies whole on the disk, and the bytes
      // of the input that are not: those alone are read through FFmpeg's cache.
      wholeOnDisk: fileIndex => files.has(fileIndex),
      bytesNotOnDisk: originalInputBytes(sources.filter(source => !files.has(source.fileIndex))),
      whole,
      // When the first stretch's copy began, in `now()` milliseconds; null where
      // no range was deferred. The copy settles once `whole` has.
      get deferredStartedAt() { return deferredStartedAt; },
      get copySettled() { return copySettled; },
      // Bytes of the stretches still to be copied when the answer was given.
      deferredBytes: later.reduce((sum, job) => {
        const [first, last] = job.entry.source.input.ranges[job.position];
        return sum + last - first + 1;
      }, 0),
      copyFailed: () => failed,
      // No track's own end: the container names the bytes an interval needs,
      // not where each track stops. The final piece is judged by the input
      // reaching the end of the file instead (`piece-completeness.js`).
      tracks: sources.flatMap(source => (source.input.selections ?? []).map(selection => ({ track: selection.track }))),
      heldUntil(fileIndex, start) {
        if (released) return null;
        const entry = held.get(fileIndex);
        if (!entry || files.has(fileIndex)) return null;
        const range = entry.source.input.ranges.find(([first, last]) => first <= start && last >= start);
        return range ? Math.min(range[1] + 1, storage?.endOf(entry.source, start) ?? range[1] + 1) : null;
      },
      observeHttpWaits(begin) { observeHttpWait = begin; },
      /**
       * The answer to a read from `start`, or null when it lies outside what
       * the run holds. Inside a stretch still being copied the answer is a
       * promise of the same, settled once the stretch is copied. The HTTP
       * caller's optional `watchClose` only bounds the diagnostic read wait.
       */
      read(fileIndex, start, end, partial = false, watchClose) {
        if (released) return null;
        const entry = held.get(fileIndex);
        if (!entry) return null;
        const { ranges, fileLength } = entry.source.input;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= fileLength) return null;
        let stop = Math.min(end, fileLength - 1);
        const position = ranges.findIndex(([from, to]) => from <= start && (partial ? start : stop) <= to);
        if (position < 0) return null;
        // All bytes of a file whole on the disk are there, so an answer runs on to where it was asked to. Ended with its range, it
        // ended the run where FFmpeg read on to the next range instead of asking for it: 13 of 100 runs of an AVI whose index is
        // in parts made one picture and exit 0 (FFmpeg 6.0, developer's Mac, 2027-01-02).
        if (!files.has(fileIndex)) stop = Math.min(stop, ranges[position][1]);
        if (entry.buffers[position] !== null) return answer(entry, position, start, stop, partial);
        const wait = { from: Date.now(), to: null };
        waits.push(wait);
        const job = later.find(candidate => candidate.entry === entry && candidate.position === position);
        // This read awaits the whole deferred lease, even when the slice
        // asked for is already resident in the shared store.
        const finishWait = watchClose && observeHttpWait && job && !job.settled
          ? observeHttpWait(entry.source) : undefined;
        const unwatch = finishWait && watchClose(() => finishWait("cancelled", "closed"));
        const copy = job ? (job.copy ??= copyLater(job)) : Promise.resolve(false);
        return copy.then(ok => {
          wait.to = Date.now();
          unwatch?.();
          if (released) finishWait?.("cancelled", "stopped");
          else if (!ok) finishWait?.("failed", "unavailable");
          else finishWait?.("success");
          return ok && !released ? answer(entry, position, start, stop, partial) : null;
        });
      },
      /**
       * Wall-clock milliseconds FFmpeg's reads spent waiting for a stretch to
       * be copied before `until`. A run's open is measured from its first piece,
       * and this wait is the copy's, not the open's: counted in, the stretch
       * sized from the open would grow by its own copy time.
       */
      waitedBefore(until) {
        return waits.reduce((sum, wait) => sum + Math.max(0, Math.min(wait.to ?? until, until) - wait.from), 0);
      },
      lengthOf: fileIndex => held.get(fileIndex)?.source.input.fileLength ?? null,
      reads: () => ({ ...reads, answers: describeAnswers(answers) }),
      noteAnswer(answer) {
        if (!released) answers.push({ ...answer, at: Date.now() });
      },
      /** Packet learning can finish after the FFmpeg run that supplied it. */
      retain() {
        if (released || runReleased) return null;
        owners++;
        let dropped = false;
        return () => { if (!dropped) { dropped = true; drop(); } };
      },
      release() {
        if (!runReleased) { runReleased = true; drop(); }
        return closed;
      }
    };
  } finally {
    if (!retained) {
      withdrawCopies();
      releaseBudget();
    }
  }
}

/** Bytes copied at a time where edits lie: what a file's stream gives at once. */
const EDITED_BLOCK_BYTES = 64 * 1024;

/** The digest of a list of edits. Successive inputs of a file share one list, which may be of every stream's every super index. */
const digests = new WeakMap();
function digestOf(edits) {
  let digest = digests.get(edits);
  if (!digest) {
    const hash = createHash("sha256");
    for (const { start, bytes } of edits) hash.update(`${start}:${bytes.length}:`).update(bytes);
    digests.set(edits, digest = hash.digest("hex"));
  }
  return digest;
}

/** The edits that lie in an answer, found by halving; null where none does. */
function editsWithin(edits, start, stop) {
  if (!edits?.length) return null;
  let first = 0;
  for (let end = edits.length; first < end;) {
    const middle = Math.floor((first + end) / 2);
    if (edits[middle].start + edits[middle].bytes.length > start) end = middle;
    else first = middle + 1;
  }
  return first < edits.length && edits[first].start <= stop ? new EditedBytes(edits, first, start) : null;
}

/** An answer's bytes, given in order, with edits in place of what is stored there. The bytes given stay as they are. */
class EditedBytes {
  #edits;
  /** The next edit that ends after what was given so far. */
  #next;
  #at;

  /**
   * @param {ReadonlyArray<{ start: number, bytes: Buffer }>} edits - Ascending and apart.
   * @param {number} next
   * @param {number} at - Where in the file the answer begins.
   */
  constructor(edits, next, at) {
    this.#edits = edits;
    this.#next = next;
    this.#at = at;
  }

  *ofAll(buffers) { for (const buffer of buffers) yield* this.of(buffer); }

  /** The next bytes: their own memory where no edit falls, and a copy of the stretch, a block at most, where some do. */
  *of(buffer) {
    const edits = this.#edits, begin = this.#at;
    this.#at += buffer.length;
    let reached = 0;
    while (reached < buffer.length && this.#next < edits.length && edits[this.#next].start < this.#at) {
      const from = Math.max(reached, edits[this.#next].start - begin);
      if (from > reached) yield buffer.subarray(reached, from);
      const block = Buffer.from(buffer.subarray(from, from + EDITED_BLOCK_BYTES));
      let changed = 0;
      for (; this.#next < edits.length; this.#next++) {
        const { start, bytes } = edits[this.#next], place = start - begin - from;
        if (place >= block.length) break;
        bytes.copy(block, Math.max(0, place), Math.max(0, -place));
        changed = Math.min(block.length, place + bytes.length);
        // The rest of it lies in the next bytes.
        if (place + bytes.length > block.length) break;
      }
      yield block.subarray(0, changed);
      reached = from + changed;
    }
    if (reached < buffer.length) yield reached ? buffer.subarray(reached) : buffer;
  }
}

const joined = chunks => chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);

/** A stream of a file with edits in place of what is stored there; destroyed, it ends the file's own. */
function editedStream(stream, edits) {
  const edited = new Transform({ transform(chunk, _encoding, done) {
    for (const part of edits.of(chunk)) this.push(part);
    done();
  } });
  // An error of either reaches the reader as the edited stream's own.
  pipeline(stream, edited, () => {});
  return edited;
}

/**
 * The place of the range an input defers past its answer: the largest, the
 * first of equal ones. The stretch of film is that range when the input has
 * several.
 *
 * @param {Array<[number, number]>} ranges - One source's inclusive, disjoint ranges.
 * @returns {number}
 */
function largestRangeOf(ranges) {
  return ranges.reduce((best, range, index) =>
    range[1] - range[0] > ranges[best][1] - ranges[best][0] ? index : best, 0);
}

/**
 * How one source's copy divides at the answer: with several ranges the largest
 * is copied while the run opens and the rest before the answer; with one range
 * all of it is copied before. `admitOriginalInput` and the start forecast take
 * the rule from here, so it has one owner.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, disjoint.
 * @returns {{ beforeAnswerBytes: number, deferredBytes: number }}
 */
export function copySplitOf(ranges) {
  const total = ranges.reduce((sum, [first, last]) => sum + last - first + 1, 0);
  const deferred = deferredRangeOf(ranges);
  if (!deferred) return { beforeAnswerBytes: total, deferredBytes: 0 };
  const [first, last] = deferred;
  return { beforeAnswerBytes: total - (last - first + 1), deferredBytes: last - first + 1 };
}

/**
 * The range of one source copied after the answer ({@link copySplitOf}): its
 * largest when it has several, none when it has one.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, disjoint.
 * @returns {[number, number] | null}
 */
export function deferredRangeOf(ranges) {
  return ranges.length < 2 ? null : ranges[largestRangeOf(ranges)];
}

/** The bytes an original input of these sources holds once copied. */
export function originalInputBytes(sources) {
  return sources.reduce((total, source) => total + source.input.ranges
    .reduce((sum, [start, end]) => sum + end - start + 1, 0), 0);
}

/**
 * The shape of FFmpeg's reads of one input, from the answers it was sent:
 * how much was handed to the system (at most what FFmpeg read), how many
 * connections closed before all of an answer was handed over, what share began
 * at or after the end of the previous one (a forward read), the largest jump
 * back, and the bytes written again that an earlier answer had already
 * written. Per file, since two files are read independently.
 *
 * @param {{ fileIndex: number, start: number, end: number, written: number, handedOver: boolean, at: number }[]} answers
 * @returns {{ count: number, written: number, unfinished: number, forwardShare: number | null, largestBackBytes: number, rewritten: number, list: object[] }}
 */
export function describeAnswers(answers) {
  let written = 0, unfinished = 0, forward = 0, largestBackBytes = 0, rewritten = 0;
  const reachedOf = new Map();
  const coveredOf = new Map();
  for (const answer of answers) {
    written += answer.written;
    if (!answer.handedOver) unfinished += 1;
    const reached = reachedOf.get(answer.fileIndex);
    if (reached === undefined || answer.start >= reached) forward += 1;
    else largestBackBytes = Math.max(largestBackBytes, reached - answer.start);
    // Bytes actually taken by this answer, as a range from its start.
    const takenEnd = answer.start + Math.max(0, answer.written) - 1;
    const covered = coveredOf.get(answer.fileIndex) ?? [];
    for (const [from, to] of covered) {
      const overlap = Math.min(to, takenEnd) - Math.max(from, answer.start) + 1;
      if (overlap > 0) rewritten += overlap;
    }
    if (takenEnd >= answer.start) covered.push([answer.start, takenEnd]);
    coveredOf.set(answer.fileIndex, covered);
    reachedOf.set(answer.fileIndex, Math.max(reached ?? 0, takenEnd + 1));
  }
  return { count: answers.length, written, unfinished,
    forwardShare: answers.length ? forward / answers.length : null, largestBackBytes, rewritten, list: answers };
}
