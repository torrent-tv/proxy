/**
 * @file What the checks of a Matroska reader's cost share (torrent-tv/meta#582): the time of one operation at `n` and at
 * `16n`, and a seeded source of chance for the files a check generates.
 */

import assert from "node:assert/strict";
import { GROWTH, LIMIT, timeOfArranged } from "./thread-time.js";

export { GROWTH };

/** Chosen: how many measurements at `n` the least time is taken from. */
const SMALL_RUNS = 3;
/**
 * Chosen: how many measurements at `16n` at most. The first ones are of code still being compiled, and their time was
 * measured to fall over up to 10 ("The time test" of the change's `test-plan.md`).
 */
const LARGE_RUNS = 10;

/**
 * The processor time of one operation at `n` and at `16n`, each the least of several measurements, must differ less
 * than 64 times.
 *
 * @param {number} n
 * @param {(size: number) => Promise<() => Promise<() => unknown>>} prepare - Builds the input of one size and answers
 *   with `fresh`, which makes whatever one run needs, unmeasured, and answers with the operation that is measured.
 * @param {{ large?: number }} [options] - `large`: the size compared with `n`, `16n` when it is not given: for a number
 *   the file states, where the bytes stay the same.
 */
export async function assertLinear(n, prepare, { large: largeSize = GROWTH * n } = {}) {
  const large = await prepare(largeSize);
  const small = await prepare(n);
  // The large input goes first: the small one is then timed on compiled code, not on code still being compiled.
  let atLarge = await timeOfArranged(large);
  let atSmall = Number.POSITIVE_INFINITY;
  for (let run = 0; run < SMALL_RUNS; run += 1) atSmall = Math.min(atSmall, await timeOfArranged(small));
  // A measurement below the limit settles it: the least of more is no larger.
  for (let run = 1; run < LARGE_RUNS && atLarge >= LIMIT * atSmall; run += 1) {
    atLarge = Math.min(atLarge, await timeOfArranged(large));
  }
  assert.ok(atLarge < LIMIT * atSmall,
    `${largeSize / n} times the input took ${(atLarge / atSmall).toFixed(0)} times as long: ` +
    `${atSmall.toFixed(3)} ms at ${n}, ${atLarge.toFixed(3)} ms at ${largeSize}`);
}

/**
 * The bytes one operation reads at `n` and at `16n` must differ less than 64 times.
 *
 * @param {number} n
 * @param {(size: number) => Promise<number>} bytesReadAt
 */
export async function assertLinearReads(n, bytesReadAt) {
  const atSmall = await bytesReadAt(n);
  const atLarge = await bytesReadAt(GROWTH * n);
  assert.ok(atLarge < LIMIT * atSmall,
    `${GROWTH} times the input read ${(atLarge / atSmall).toFixed(0)} times the bytes: ${atSmall} at ${n}, ${atLarge} at ${GROWTH * n}`);
}

/**
 * The sum of the lengths of the reads that `heldOver` and `readerOver` of `matroska-file.js` record.
 *
 * @param {Array<{ start: number, end: number }>} reads
 * @returns {number}
 */
export function bytesRead(reads) {
  return reads.reduce((sum, { start, end }) => sum + end - start + 1, 0);
}

/** Mulberry32: the same seed gives the same numbers in every run. */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same items in an order drawn from `random`. */
export function shuffled(items, random) {
  const order = [...items];
  for (let at = order.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [order[at], order[other]] = [order[other], order[at]];
  }
  return order;
}
