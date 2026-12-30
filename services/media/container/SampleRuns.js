/**
 * @file The packet records of an MP4 track, kept as the runs its tables and fragments state them in.
 *
 * A run is samples of one size, one duration and one composition offset that lie one after another in the file, so any
 * number of them takes 48 bytes and a sample is computed when it is asked for. Within a run times never go back: what
 * looks for a time in it searches (torrent-tv/meta#588).
 */

import { firstWhere } from "./first-where.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import { PacketExcerpt } from "./PacketExcerpt.js";
import { joinRange } from "./PacketRecords.js";

const RUN_BYTES = 48;
// The blocks grow as those of `PacketRecords` do.
const FIRST_BLOCK_BYTES = 4096;
const BLOCK_BYTES = 65536;

// Where the fields of a run lie in its bytes. The first three are numbers past 32 bits.
const FIRST = 0;
const TICKS = 8;
const ADDRESS = 16;
const COMPOSITION = 24;
const SIZE = 32;
const DURATION = 36;
const KEYFRAMES = 40;
const FIRST_IS_KEYFRAME = 1;
const REST_ARE_KEYFRAMES = 2;

/** The decoder dependencies of an MP3 soundtrack are held for this many samples at once, four bytes each. */
const PAGE_SAMPLES = 1024;
const PAGE_BYTES = PAGE_SAMPLES * 4;

/**
 * @typedef {object} SampleClock - What turns the ticks of a track into its seconds.
 * @property {number} scale - Media ticks per second.
 * @property {number} mediaShift - Ticks the edit list takes off.
 * @property {number} shift - Seconds the edit list adds.
 * @property {boolean} [trimBeforeStart] - Whether sound before `shift` is decoded and not played.
 * @property {() => boolean} [hasDependencies] - Whether a sample may need the bytes of earlier ones (MP3). Asked for each
 *   sample: a fragmented file states its MPEG audio layer in the first one.
 */

/**
 * The seconds of a time in media ticks. The media start is taken off in ticks, before the division, and the empty edits
 * are added after it: a copy's cut is compared with `===`, so sync samples and packets both take this one expression.
 *
 * @param {SampleClock} clock
 * @param {number} ticks
 * @returns {number}
 */
export function secondsOf({ scale, mediaShift, shift }, ticks) {
  return (ticks - mediaShift) / scale + shift;
}

export class SampleRuns {
  #blocks = [];
  #length = 0;
  #bytes = 0;
  #prepaid = 0;
  #reserve;
  #release;
  #onDispose;
  #disposed = false;
  #clock;
  // As in `PacketRecords`: where times first go back, the last time, the longest duration.
  #descentAt = -1;
  #lastPts = -Infinity;
  #longest = 0;
  /** Per page of samples the dependency of each, one more than its number; 0 where it is not known. */
  #pages = new Map();
  // The run last asked for: neighbours are asked in turn.
  #at = 0;
  #run = 0;
  #from = 0;
  #to = 0;

  /**
   * @param {object} [memory] - As in `PacketRecords`.
   * @param {SampleClock} clock
   */
  constructor(memory = {}, clock) {
    const allocation = memory.forRecord?.(this) ?? memory;
    this.#reserve = allocation.reserve ?? (() => true);
    this.#release = allocation.release ?? (() => {});
    this.#onDispose = allocation.dispose;
    this.#clock = clock;
  }

  dispose() {
    if (this.#disposed) return;
    this.length = 0;
    this.releaseUnusedCapacity();
    this.#disposed = true;
    this.#onDispose?.();
  }

  /** As `PacketRecords.snapshot`: a run once stated is not written again. */
  snapshot() {
    const table = new SampleRuns({}, this.#clock);
    table.#blocks = this.#blocks;
    table.#pages = this.#pages;
    table.#length = this.#length;
    return table;
  }

  /** How many samples the runs hold. */
  get length() { return this.#length; }
  get allocatedBytes() { return this.#bytes; }
  get ptsAscending() { return this.#descentAt < 0; }
  get longestDuration() { return this.#longest; }

  /** Admit the memory of a whole table of at most `runs` runs before it is read. */
  reserveCapacity(runs) {
    let bytes = 0;
    for (let block = FIRST_BLOCK_BYTES, left = runs; left > 0; block = Math.min(BLOCK_BYTES, block * 2)) {
      bytes += block;
      left -= Math.floor(block / RUN_BYTES);
    }
    if (bytes && !this.#reserve(bytes)) throw new IndexMemoryUnavailable(bytes);
    this.#prepaid = bytes;
  }

  releaseUnusedCapacity() {
    if (this.#prepaid) this.#release(this.#prepaid);
    this.#prepaid = 0;
  }

  #admit(bytes) {
    const prepaid = Math.min(bytes, this.#prepaid);
    if (bytes > prepaid && !this.#reserve(bytes - prepaid)) throw new IndexMemoryUnavailable(bytes - prepaid);
    this.#prepaid -= prepaid;
    this.#bytes += bytes;
  }

  /** @param {import("./mp4-sample-table.js").SampleRun} run - Its values checked by whoever read them. */
  pushRun({ count, ticks, duration, composition, address, size, keyframe, restKeyframe }) {
    if (this.#disposed) throw new Error("Packet records were released.");
    let block = this.#blocks.at(-1);
    if (!block || block.used === block.capacity) {
      const bytes = block ? Math.min(BLOCK_BYTES, block.view.byteLength * 2) : FIRST_BLOCK_BYTES;
      this.#admit(bytes);
      block = { view: new DataView(new ArrayBuffer(bytes)), capacity: Math.floor(bytes / RUN_BYTES), used: 0, first: this.#length,
        minPts: Infinity, maxPts: -Infinity, maxEnd: -Infinity };
      this.#blocks.push(block);
    }
    const { view } = block, at = block.used * RUN_BYTES;
    view.setFloat64(at + FIRST, this.#length);
    view.setFloat64(at + TICKS, ticks);
    view.setFloat64(at + ADDRESS, address);
    view.setFloat64(at + COMPOSITION, composition);
    view.setUint32(at + SIZE, size);
    view.setUint32(at + DURATION, duration);
    view.setUint32(at + KEYFRAMES, (keyframe ? FIRST_IS_KEYFRAME : 0) | (restKeyframe ? REST_ARE_KEYFRAMES : 0));
    block.used++;
    this.#length += count;
    const first = this.#secondsOf(ticks + composition), last = this.#secondsOf(ticks + (count - 1) * duration + composition);
    const seconds = duration / this.#clock.scale;
    if (this.#descentAt < 0 && first < this.#lastPts) this.#descentAt = this.#length - count;
    this.#lastPts = last;
    this.#longest = Math.max(this.#longest, seconds);
    block.minPts = Math.min(block.minPts, first);
    block.maxPts = Math.max(block.maxPts, last);
    block.maxEnd = Math.max(block.maxEnd, last + seconds);
  }

  /** Cut back to the end of an earlier run: what was held before a fragment that failed. */
  set length(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > this.#length) throw new TypeError("Packet records may only be truncated.");
    const before = this.#bytes;
    if (value === 0) {
      // Not emptied but let go of: a snapshot may still read them.
      this.#blocks = [];
      this.#pages = new Map();
      this.#bytes = 0;
    }
    while (this.#blocks.length && this.#blocks.at(-1).first >= value) this.#bytes -= this.#blocks.pop().view.byteLength;
    const block = this.#blocks.at(-1);
    if (block) block.used = firstWhere(0, block.used, run => block.view.getFloat64(run * RUN_BYTES + FIRST) >= value);
    for (const [page, dependencies] of this.#pages) {
      if (page * PAGE_SAMPLES >= value) {
        this.#pages.delete(page);
        this.#bytes -= PAGE_BYTES;
      } else if ((page + 1) * PAGE_SAMPLES > value) dependencies.fill(0, value % PAGE_SAMPLES);
    }
    this.#length = value;
    this.#to = 0;
    if (this.#descentAt >= value) this.#descentAt = -1;
    this.#lastPts = value ? this.ptsAt(value - 1) : -Infinity;
    if (!value) this.#longest = 0;
    if (before !== this.#bytes) this.#release(before - this.#bytes);
  }

  #firstOf(at, run) { return this.#blocks[at].view.getFloat64(run * RUN_BYTES + FIRST); }
  #endOf(at, run) { return run + 1 < this.#blocks[at].used ? this.#firstOf(at, run + 1) : this.#blocks[at + 1]?.first ?? this.#length; }

  /** Stand at the run that holds a sample. */
  #seek(index) {
    if (!(index >= 0 && index < this.#length)) throw new RangeError(`No packet record ${index}.`);
    if (index >= this.#from && index < this.#to) return;
    if (index === this.#to && index > 0 && this.#run + 1 < this.#blocks[this.#at].used) this.#run++;
    else {
      this.#at = firstWhere(0, this.#blocks.length, at => this.#blocks[at].first > index) - 1;
      this.#run = firstWhere(0, this.#blocks[this.#at].used, run => this.#firstOf(this.#at, run) > index) - 1;
    }
    this.#from = this.#firstOf(this.#at, this.#run);
    this.#to = this.#endOf(this.#at, this.#run);
  }

  /** A field of the run stood at. */
  #number(field) { return this.#blocks[this.#at].view.getFloat64(this.#run * RUN_BYTES + field); }
  #integer(field) { return this.#blocks[this.#at].view.getUint32(this.#run * RUN_BYTES + field); }
  #ticksAt(index) { return this.#number(TICKS) + (index - this.#from) * this.#integer(DURATION); }

  #secondsOf(ticks) { return secondsOf(this.#clock, ticks); }

  /** The first sample of the run that holds one, and the sample after the run. */
  runStart(index) { this.#seek(index); return this.#from; }
  runEnd(index) { this.#seek(index); return this.#to; }

  ptsAt(index) {
    this.#seek(index);
    return this.#secondsOf(this.#ticksAt(index) + this.#number(COMPOSITION));
  }

  durationAt(index) {
    this.#seek(index);
    return this.#integer(DURATION) / this.#clock.scale;
  }

  keyframeAt(index) {
    this.#seek(index);
    return (this.#integer(KEYFRAMES) & (index === this.#from ? FIRST_IS_KEYFRAME : REST_ARE_KEYFRAMES)) !== 0;
  }

  at(index) {
    if (index < 0) index += this.#length;
    if (index < 0 || index >= this.#length) return undefined;
    const pts = this.ptsAt(index), duration = this.durationAt(index), size = this.#integer(SIZE);
    const start = this.#number(ADDRESS) + (index - this.#from) * size;
    const packet = { pts, keyframe: this.keyframeAt(index), ranges: [[start, start + size - 1]], duration,
      dts: this.#secondsOf(this.#ticksAt(index)) };
    const { trimBeforeStart, shift, hasDependencies } = this.#clock;
    const discardPaddingSeconds = trimBeforeStart ? -Math.min(duration, Math.max(0, shift - pts)) : 0;
    if (discardPaddingSeconds) packet.discardPaddingSeconds = discardPaddingSeconds;
    if (hasDependencies?.()) {
      const known = this.#pages.get(Math.floor(index / PAGE_SAMPLES))?.[index % PAGE_SAMPLES];
      packet.decodeFromIndex = known ? known - 1 : index;
      if (!known) packet.decodeDependencyUnknown = true;
    }
    return packet;
  }

  setDecodeFromIndex(index, first) {
    // The page keeps one more than the number.
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.#length ||
        !Number.isSafeInteger(first) || first < 0 || first > index || first >= 0xffffffff) {
      throw new TypeError("Invalid decoder dependency address.");
    }
    const page = Math.floor(index / PAGE_SAMPLES);
    if (!this.#pages.has(page)) {
      this.#admit(PAGE_BYTES);
      this.#pages.set(page, new Uint32Array(PAGE_SAMPLES));
    }
    this.#pages.get(page)[index % PAGE_SAMPLES] = first + 1;
  }

  /** The first sample that decoding `first`..`last` needs, by the dependencies known. */
  decodeStart(first, last) {
    let start = first;
    for (const [page, dependencies] of this.#pagesOf(first, last)) {
      const from = Math.max(first - page * PAGE_SAMPLES, 0), to = Math.min(last - page * PAGE_SAMPLES + 1, PAGE_SAMPLES);
      for (let at = from; at < to; at++) if (dependencies[at]) start = Math.min(start, dependencies[at] - 1);
    }
    return start;
  }

  /** The pages held that hold a dependency of one of `first`..`last`. */
  #pagesOf(first, last) {
    return [...this.#pages].filter(([page]) => page * PAGE_SAMPLES <= last && (page + 1) * PAGE_SAMPLES > first);
  }

  firstAtOrAfter(seconds) {
    if (!this.ptsAscending) throw new Error("Records whose times go back cannot be searched by time.");
    const at = firstWhere(0, this.#blocks.length, block => this.#blocks[block].maxPts >= seconds);
    if (at === this.#blocks.length) return this.#length;
    // It lies in the last run that begins before the time, or right after it.
    const run = Math.max(0, firstWhere(0, this.#blocks[at].used, run => this.ptsAt(this.#firstOf(at, run)) >= seconds) - 1);
    return firstWhere(this.#firstOf(at, run), this.#endOf(at, run), index => this.ptsAt(index) >= seconds);
  }

  /** Visit the runs, `[first, end)`, of the blocks whose presentation intervals can overlap [from, to). */
  forEachRunInTimeRange(from, to, visit) {
    for (const [at, block] of this.#blocks.entries()) {
      if (block.minPts >= to || (block.maxPts < from && block.maxEnd <= from)) continue;
      for (let run = 0; run < block.used; run++) visit(this.#firstOf(at, run), this.#endOf(at, run));
    }
  }

  /**
   * The first matching sample at exactly `seconds` in decode order, or -1. `matches` answers alike for every sample of a
   * run but its first, as `keyframeAt` does: of the samples of a run at one time, only the first two are asked.
   */
  firstAtTime(seconds, matches) {
    for (const [at, block] of this.#blocks.entries()) {
      if (seconds < block.minPts || seconds > block.maxPts) continue;
      for (let run = 0; run < block.used; run++) {
        const end = this.#endOf(at, run);
        const same = firstWhere(this.#firstOf(at, run), end, index => this.ptsAt(index) >= seconds);
        for (let index = same; index < Math.min(end, same + 2) && this.ptsAt(index) === seconds; index++) {
          if (matches(index)) return index;
        }
      }
    }
    return -1;
  }

  /** Where samples `first`..`last` lie, those that follow one another in the file as one range. */
  rangesOf(first, last) {
    const ranges = [];
    for (let index = first; index <= last; index = this.#to) {
      this.#seek(index);
      const size = this.#integer(SIZE), address = this.#number(ADDRESS), end = Math.min(this.#to, last + 1);
      joinRange(ranges, address + (index - this.#from) * size, address + (end - this.#from) * size - 1);
    }
    return ranges;
  }

  /** The bytes of samples `first`..`last` together. */
  bytesOf(first, last) {
    let bytes = 0;
    for (let index = first; index <= last; index = this.#to) {
      this.#seek(index);
      bytes += (Math.min(this.#to, last + 1) - index) * this.#integer(SIZE);
    }
    return bytes;
  }

  /** Samples `first`..`last` by runs: how many, where the first lies, the bytes of each, and the packet of one by its place in the run. */
  *runs(first = 0, last = this.#length - 1) {
    for (let index = first; index <= last;) {
      const from = index;
      this.#seek(from);
      const size = this.#integer(SIZE), address = this.#number(ADDRESS) + (from - this.#from) * size;
      index = Math.min(this.#to, last + 1);
      yield { count: index - from, address, size, at: offset => this.at(from + offset) };
    }
  }

  /** Samples `first`..`last`: this table may be let go of before they are read. */
  excerpt(first, last) { return new PacketExcerpt(this.snapshot(), first, last); }

  *[Symbol.iterator]() { for (let index = 0; index < this.#length; index++) yield this.at(index); }
}
