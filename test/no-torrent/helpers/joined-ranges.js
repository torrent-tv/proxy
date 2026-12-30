/**
 * What an input's byte ranges are and cost: the oracle for the unions of the proxy, none of which it uses.
 */

/**
 * The bytes a range apart costs in memory, planned and admitted: the smallest measured (OpenSpec change
 * `joined-input-ranges`, `design.md`, "What a range costs"). A gap no longer than this is read with the ranges beside it, and
 * each range of an input is reserved as this many bytes on top of the bytes read.
 */
export const RANGE_COST = 458;

/**
 * What a list of byte ranges is when those closer than `reach` are one, found by marking every byte.
 *
 * `reach` is how far after the last byte of one range the next may begin and still be one with it: a gap of fewer than
 * `reach` bytes is filled, and 1 fills none.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, in any order.
 * @param {number} reach
 * @returns {Array<[number, number]>}
 */
export function joinedByBytes(ranges, reach) {
  const marked = new Uint8Array(ranges.reduce((past, [, end]) => Math.max(past, end + 1), 0));
  for (const [start, end] of ranges) marked.fill(1, start, end + 1);
  const joined = [];
  let unmarked = 0;
  for (let byte = 0; byte < marked.length; byte++) {
    if (!marked[byte]) { unmarked++; continue; }
    if (joined.length && unmarked < reach) joined.at(-1)[1] = byte;
    else joined.push([byte, byte]);
    unmarked = 0;
  }
  return joined;
}

/**
 * The ranges of an input: those a gap of no more than a range's cost apart are one. By comparison of their ends, for the
 * offsets of whole files, where a mark for each byte is too much.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, in any order.
 * @returns {Array<[number, number]>}
 */
export function joinedByCost(ranges) {
  const joined = [];
  for (const [start, end] of ranges.toSorted((one, other) => one[0] - other[0])) {
    if (joined.length && start - joined.at(-1)[1] - 1 <= RANGE_COST) joined.at(-1)[1] = Math.max(joined.at(-1)[1], end);
    else joined.push([start, end]);
  }
  return joined;
}

/** The bytes of a list of ranges that share none. */
export const lengthOf = ranges => ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);
