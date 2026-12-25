/**
 * @file Whether the work of a container reader grows in proportion to its input
 * (torrent-tv/meta#582, OpenSpec change `linear-packet-reading`, "The time
 * test"): the same work at size `n` and at `16 n`, the least processor time of
 * several runs of each, and a ratio below 64, the geometric mean of 16 (linear)
 * and 256 (quadratic).
 *
 * The time is this thread's processor time, not the wall clock: on a loaded
 * machine the wall clock of linear work measured 64 to 96 times at `16 n`.
 */

import assert from "node:assert/strict";
import { GROWTH, LIMIT, timeOfArranged } from "./thread-time.js";

/** Chosen: how many measurements of the small input the least time is taken from. */
const SMALL_RUNS = 3;
/**
 * Chosen: how many measurements of the large input at most. More than the 9 over which the time of linear code was
 * measured to fall while it was still being compiled ("The time test" of the change's `test-plan.md`).
 */
const LARGE_RUNS = 10;

/** What arranges one run at `size`; the input is built here, once. */
async function runsOf(size, { build, prepare = built => built, work }) {
  const built = await build(size);
  return async () => {
    const prepared = await prepare(built, size);
    return () => work(prepared, size);
  };
}

/**
 * @param {number} n - The smaller size.
 * @param {object} steps
 * @param {(size: number) => unknown} steps.build - The input of one size, built once and not timed.
 * @param {(built: unknown, size: number) => unknown} [steps.prepare] - What one run consumes, made again for each run and not timed.
 * @param {(prepared: unknown, size: number) => unknown} steps.work - What is timed.
 */
export async function assertProportional(n, steps) {
  const arrangeLarge = await runsOf(GROWTH * n, steps);
  const arrangeSmall = await runsOf(n, steps);
  // The large input goes first: the small one is then timed on compiled code, not on code still being compiled.
  let large = await timeOfArranged(arrangeLarge);
  let small = Number.POSITIVE_INFINITY;
  for (let run = 0; run < SMALL_RUNS; run++) small = Math.min(small, await timeOfArranged(arrangeSmall));
  // A run below the limit settles it: the least of more runs is no larger.
  for (let run = 1; run < LARGE_RUNS && large >= LIMIT * small; run++) large = Math.min(large, await timeOfArranged(arrangeLarge));
  assert.ok(large < LIMIT * small, `${n}: ${small.toFixed(2)} ms; ${GROWTH * n}: ${large.toFixed(2)} ms; ` +
    `ratio ${(large / small).toFixed(0)}, required below ${LIMIT}`);
}
