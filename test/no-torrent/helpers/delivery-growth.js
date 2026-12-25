/**
 * @file How the cost of a step grows with its input: the step at size `n` and at size `16n`, timed by the processor time
 * of the test's own thread, which other work on the machine does not lengthen.
 */

import assert from "node:assert/strict";
import { GROWTH, LIMIT, timeOfArranged } from "./thread-time.js";

/** Chosen: the number of runs the least time is taken from. */
const RUNS = 5;

/**
 * @param {number} n
 * @param {(size: number) => Promise<() => Promise<() => unknown>>} shape - Given a size, answers with what arranges one
 *   run; arranging is not timed and answers with the step that is.
 */
export async function assertGrowsInProportion(n, shape) {
  const arrangeSmall = await shape(n);
  const arrangeLarge = await shape(n * GROWTH);
  // The long input goes first: the short one is then timed on compiled code, not on code still being compiled.
  let large = await timeOfArranged(arrangeLarge);
  let small = Number.POSITIVE_INFINITY;
  for (let run = 0; run < RUNS; run++) small = Math.min(small, await timeOfArranged(arrangeSmall));
  // A run below the limit settles it: the least of more runs is no larger.
  for (let run = 1; run < RUNS && large >= LIMIT * small; run++) large = Math.min(large, await timeOfArranged(arrangeLarge));
  assert.ok(large < LIMIT * small, `size ${n} took ${small.toFixed(3)} ms and size ${n * GROWTH} took ` +
    `${large.toFixed(3)} ms: ${(large / small).toFixed(0)} times as long, the limit is ${LIMIT}`);
}
