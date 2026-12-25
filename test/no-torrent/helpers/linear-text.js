/**
 * @file Two questions asked of a scan over text a stranger wrote (torrent-tv/meta#581): does its time grow in
 * proportion to the text, and does it answer what the expression it replaces answered.
 */

import assert from "node:assert/strict";
import { GROWTH, LIMIT, timeOf } from "./thread-time.js";

export { GROWTH };

/** Chosen: how many times each size is measured; the least time is taken. */
const RUNS = 3;

/**
 * The time of one operation at `n` and at `16n`, each the least of several runs, must differ less than 64 times.
 *
 * @param {number} n
 * @param {(size: number) => () => unknown} prepare - Builds the text of one size and gives the operation over it.
 */
export function assertLinear(n, prepare) {
  const small = prepare(n);
  const large = prepare(GROWTH * n);
  let atSmall = Number.POSITIVE_INFINITY;
  let atLarge = Number.POSITIVE_INFINITY;
  for (let run = 0; run < RUNS; run += 1) {
    // The long text goes first: the short one is then timed on compiled code, not on code still being compiled.
    atLarge = Math.min(atLarge, timeOf(large));
    atSmall = Math.min(atSmall, timeOf(small));
  }
  assert.ok(atLarge < LIMIT * atSmall,
    `${GROWTH} times the text took ${(atLarge / atSmall).toFixed(0)} times as long: ${atSmall.toFixed(4)} ms at ${n}, ` +
    `${atLarge.toFixed(4)} ms at ${GROWTH * n}`);
}

/** Mulberry32: the same seed gives the same texts in every run. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Calls `check` with many short texts joined from the parts of `alphabet`.
 *
 * @param {number} seed
 * @param {string[]} alphabet
 * @param {(text: string) => void} check
 */
export function forGeneratedTexts(seed, alphabet, check) {
  const random = seeded(seed);
  for (let round = 0; round < 20_000; round += 1) {
    let text = "";
    for (let part = Math.floor(random() * 13); part > 0; part -= 1) {
      text += alphabet[Math.floor(random() * alphabet.length)];
    }
    check(text);
  }
}
