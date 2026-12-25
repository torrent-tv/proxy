/**
 * @file Two questions asked of a scan over text a stranger wrote (torrent-tv/meta#581): does its time grow in
 * proportion to the text, and does it answer what the expression it replaces answered.
 */

import assert from "node:assert/strict";

/** How much longer the second text is. */
export const GROWTH = 16;

/** The geometric mean of 16, which linear work gives, and 256, which quadratic work gives. */
const LIMIT = 64;

/** Chosen: how many times each size is measured; the least time is taken. */
const RUNS = 3;

/** Chosen: how long a run at `n` lasts at least, far above the microsecond steps of `process.threadCpuUsage()`. */
const MEASURED_MS = 2;

/** Milliseconds of processor time this thread spends on the calls; what else runs on the machine is not counted. */
function timed(operation, calls) {
  const from = process.threadCpuUsage();
  for (let call = 0; call < calls; call += 1) operation();
  const { user, system } = process.threadCpuUsage(from);
  return (user + system) / 1000;
}

/**
 * The time of one operation at `n` and at `16n`, each the least of several runs, must differ less than 64 times.
 * Both sizes are called the same number of times, as many as make a run at `n` long enough to be read.
 *
 * @param {number} n
 * @param {(size: number) => () => unknown} prepare - Builds the text of one size and gives the operation over it.
 */
export function assertLinear(n, prepare) {
  const small = prepare(n);
  const large = prepare(GROWTH * n);
  let calls = 1;
  while (timed(small, calls) < MEASURED_MS) calls *= 2;
  let atSmall = Number.POSITIVE_INFINITY;
  let atLarge = Number.POSITIVE_INFINITY;
  for (let run = 0; run < RUNS; run += 1) {
    atSmall = Math.min(atSmall, timed(small, calls));
    atLarge = Math.min(atLarge, timed(large, calls));
  }
  assert.ok(atLarge < LIMIT * atSmall,
    `${GROWTH} times the text took ${(atLarge / atSmall).toFixed(0)} times as long: ${atSmall.toFixed(2)} ms at ${n}, ` +
    `${atLarge.toFixed(2)} ms at ${GROWTH * n}, ${calls} calls each`);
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
