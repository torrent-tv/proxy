/**
 * @file The one union of inclusive byte ranges, the one lookup among them, and what
 * is left of one without others.
 *
 * `[0, 9]` and `[10, 19]` touch and are one run of twenty bytes; `[0, 9]` and
 * `[11, 19]` leave byte 10 out and stay two. Pure, with no imports, so the
 * layers that may import no other `utils/` file (`torrent/demand/`,
 * `media/container/`) can take this one (`biome.json`).
 */

/**
 * What a separate range costs in memory, planned and admitted, so what the gap between two ranges of an encoder's input
 * may be at most to be read with them: the smallest cost measured on Node 24.23.0 (Apple M5 Pro, 2026-12-30: 458 to 624
 * bytes a range; OpenSpec change `joined-input-ranges`, `design.md`, "What a range costs").
 */
export const RANGE_COST_BYTES = 458;

/**
 * @param {Array<[number, number]>} ranges - Inclusive, in any order. Left unchanged.
 * @param {number} [reach] - How far after the end of one the next may begin and still be merged with it: 1, where they touch.
 * @returns {Array<[number, number]>} New tuples, ascending, those within reach of one another and overlapping ones merged.
 */
export function unionInclusive(ranges, reach = 1) {
  const sorted = [...ranges].sort((left, right) => left[0] - right[0]);
  const merged = [];
  for (const [start, end] of sorted) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1] + reach) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/**
 * The same union of ranges given one at a time. No more of them are held than
 * twice the union of those given so far: ranges that ascend are merged as they
 * come, and a list that one went back in is merged whole each time it has
 * doubled.
 */
export class RangeUnion {
  #reach;
  #ranges = [];
  #ascending = true;
  /** How many there were when the list was last merged whole. */
  #merged = 0;

  /** @param {number} [reach] - As of `unionInclusive`. */
  constructor(reach = 1) { this.#reach = reach; }

  add(start, end) {
    const previous = this.#ranges.at(-1);
    if (previous && start >= previous[0] && start <= previous[1] + this.#reach) {
      previous[1] = Math.max(previous[1], end);
      return;
    }
    if (previous && start < previous[0]) this.#ascending = false;
    this.#ranges.push([start, end]);
    if (!this.#ascending && this.#ranges.length > 2 * this.#merged) this.#merge();
  }

  /** @returns {Array<[number, number]>} Ascending, none within reach of another. */
  list() {
    if (!this.#ascending) this.#merge();
    return this.#ranges;
  }

  #merge() {
    this.#ranges = unionInclusive(this.#ranges, this.#reach);
    this.#merged = this.#ranges.length;
    this.#ascending = true;
  }
}

/**
 * The same union for objects whose start and end sit under named keys.
 *
 * @template {string} S
 * @template {string} E
 * @param {Array<Record<S | E, number>>} items - Inclusive, in any order. Left unchanged.
 * @param {S} startKey
 * @param {E} endKey
 * @returns {Array<Record<S | E, number>>} New objects holding those two keys only.
 */
export function unionInclusiveBy(items, startKey, endKey) {
  const sorted = [...items].sort((left, right) => left[startKey] - right[startKey]);
  const merged = [];
  for (const item of sorted) {
    const previous = merged.at(-1);
    if (previous && item[startKey] <= previous[endKey] + 1) previous[endKey] = Math.max(previous[endKey], item[endKey]);
    else merged.push({ [startKey]: item[startKey], [endKey]: item[endKey] });
  }
  return merged;
}

/**
 * A list in the order `runEndFrom` reads, whatever order it comes in and
 * however its ranges overlap. Each one ends where the furthest of those that
 * begin no later ends; ranges that only touch are not joined.
 *
 * @param {Array<[number, number]>} ranges - Inclusive. Left unchanged.
 * @returns {Array<[number, number]>}
 */
export function byFurthestEnd(ranges) {
  let furthest = Number.NEGATIVE_INFINITY;
  return [...ranges].sort((left, right) => left[0] - right[0]).map(([start, end]) => {
    furthest = Math.max(furthest, end);
    return [start, furthest];
  });
}

/**
 * How far one range reaches from a position, found by halving the list.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, ascending and apart, or
 *   put in order by `byFurthestEnd`.
 * @param {number} start
 * @returns {number} One past the last byte, or `start` where no range holds it.
 */
export function runEndFrom(ranges, start) {
  const at = rangeAt(ranges, start);
  return at < 0 ? start : Math.max(start, ranges[at][1] + 1);
}

/**
 * The last range that begins at a position or before it, found by halving the list.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, ascending.
 * @param {number} start
 * @returns {number} Its place in the list, -1 where every range begins later.
 */
export function rangeAt(ranges, start) {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle][0] <= start) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * What is left of some ranges without others.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, in any order. Left unchanged.
 * @param {Array<[number, number]>} taken - Inclusive, in any order. Left unchanged.
 * @returns {Array<[number, number]>} New tuples, ascending.
 */
export function subtractInclusive(ranges, taken) {
  const holes = unionInclusive(taken);
  const left = [];
  let next = 0;
  for (const [first, end] of unionInclusive(ranges)) {
    let start = first;
    while (next < holes.length && holes[next][1] < start) next++;
    // A hole may reach into the next range too, so it is passed only once it ends before one.
    for (let hole = next; hole < holes.length && holes[hole][0] <= end; hole++) {
      if (holes[hole][0] > start) left.push([start, holes[hole][0] - 1]);
      start = holes[hole][1] + 1;
    }
    if (start <= end) left.push([start, end]);
  }
  return left;
}
