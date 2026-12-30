/**
 * @file When the samples of one track are shown, as columns of numbers: 16 bytes for a sample and no object for any. The
 * number of samples is what a file states, so a list of objects would take the heap by it (torrent-tv/meta#588).
 */

/**
 * How many samples, or boxes, of a piece are read between two places where its reader may hand the thread back. Chosen: the
 * sample table states a sample in at most 16 bytes, so it is 64 KiB of table, the batch the encoder's input is written by
 * (`INPUT_WRITE_BATCH_BYTES`). A piece with fewer of each is read in one stretch.
 */
export const STEP = 4096;

const FIRST_ROOM = 1024;
const LONGEST_TICKS = 0xffffffff;

export class SampleTimes {
  /** Start of each sample from the first one's, in ticks. */
  #offsets;
  count = 0;
  /** The longest duration of all. */
  longest = 0;
  #origin = 0n;
  #sinceKeyframe = 0;
  #fragment = null;
  #fragmentFrom = 0;

  /** @param {number} [room] - How many samples there will be, where it is known. */
  constructor(room = FIRST_ROOM) {
    this.#offsets = new Float64Array(room);
    /** Duration of each sample, in ticks. */
    this.durations = new Uint32Array(room);
    /** The frame each sample gives the range it lies in, in ticks. */
    this.frames = new Uint32Array(room);
  }

  /**
   * @param {bigint} start
   * @param {number} duration
   * @param {number} frame
   */
  add(start, duration, frame) {
    if (this.count === this.durations.length) this.#grow();
    if (this.count === 0) this.#origin = start;
    const offset = Number(start - this.#origin);
    if (!Number.isSafeInteger(offset) || !(duration <= LONGEST_TICKS)) throw new RangeError("A sample lies outside the clock of its piece.");
    this.#offsets[this.count] = offset;
    this.durations[this.count] = duration;
    this.frames[this.count] = frame;
    this.count += 1;
    if (duration > this.longest) this.longest = duration;
  }

  /**
   * A sample whose frame is Gecko's: the longest since the last keyframe, in decode order, as it stands where the
   * sample's fragment ends.
   */
  addPicture(start, duration, keyframe, fragment) {
    if (fragment !== this.#fragment) {
      this.#endFragment();
      this.#fragment = fragment;
    }
    if (keyframe || duration > this.#sinceKeyframe) this.#sinceKeyframe = duration;
    this.add(start, duration, 0);
  }

  /** The longest since the last keyframe at the end of the piece. */
  longestAtEnd() {
    this.#endFragment();
    return this.#sinceKeyframe;
  }

  /** @param {number} sample @returns {bigint} */
  startOf(sample) {
    return this.#origin + BigInt(this.#offsets[sample]);
  }

  /** The numbers of the samples in the order they are shown; those of one time stay in decode order. */
  inPresentationOrder() {
    return orderOf(this.#offsets, this.count);
  }

  #endFragment() {
    this.frames.fill(this.#sinceKeyframe, this.#fragmentFrom, this.count);
    this.#fragmentFrom = this.count;
  }

  #grow() {
    const room = this.count * 2;
    const grown = column => { const wider = new column.constructor(room); wider.set(column); return wider; };
    this.#offsets = grown(this.#offsets);
    this.durations = grown(this.durations);
    this.frames = grown(this.frames);
  }
}

/**
 * The numbers 0 to `count - 1` in the ascending order of their keys, equal keys in the order of the numbers: a merge sort
 * that stops where the thread may be handed back, which the sort of the language cannot.
 *
 * @param {Float64Array} keys
 * @param {number} count
 * @returns {Generator<undefined, Uint32Array>}
 */
export function* orderOf(keys, count) {
  let from = new Uint32Array(count), into = new Uint32Array(count), moved = 0;
  for (let at = 0; at < count; at++) from[at] = at;
  for (let width = 1; width < count; width *= 2) {
    let changed = false;
    for (let left = 0; left < count; left += 2 * width) {
      const middle = Math.min(left + width, count), end = Math.min(left + 2 * width, count);
      if (middle === end || keys[from[middle - 1]] <= keys[from[middle]]) {
        into.set(from.subarray(left, end), left);
        if (++moved % STEP === 0 && count >= STEP) yield;
        continue;
      }
      changed = true;
      let one = left, two = middle;
      for (let at = left; at < end; at++) {
        into[at] = two === end || (one < middle && keys[from[one]] <= keys[from[two]]) ? from[one++] : from[two++];
        if (++moved % STEP === 0 && count >= STEP) yield;
      }
    }
    if (changed) [from, into] = [into, from];
  }
  return from;
}
