/**
 * @file Whether the times a container states for a file can be counted.
 *
 * The proxy states every cut to six decimals and FFmpeg takes a time in
 * microseconds (`AV_TIME_BASE`), and whole microseconds are exact in a double
 * only up to 2^53. No smaller bound follows from a file's bytes: one sample may
 * last any time, and a still picture for hours is a valid film.
 */

import { Statement } from "../../utils/own-words.js";

const LARGEST_COUNTABLE_SECONDS = 2 ** 53 / 1e6;

/** Seconds as a plain decimal: no exponent and no separators. */
const plainSeconds = (seconds) => seconds.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 6 });

/**
 * Refuse a file whose start, length or end is past the countable range. An
 * absent start or length counts as 0.
 *
 * @param {{ startTimeSeconds?: number | null, durationSeconds?: number | null } | null | undefined} info
 *   What the file's container states.
 * @param {number} fileSize - The size of the file in bytes.
 * @throws {Statement} Naming the stated times, the largest countable one and the size of the file.
 */
export function assertCountableTimes(info, fileSize) {
  const start = info?.startTimeSeconds ?? 0;
  const length = info?.durationSeconds ?? 0;
  if ([start, length, start + length].every((time) => Math.abs(time) <= LARGEST_COUNTABLE_SECONDS)) return;
  throw new Statement(`the file states a length of ${plainSeconds(length)} s from a start of ${plainSeconds(start)} s, ` +
    `past the largest countable time of ${plainSeconds(LARGEST_COUNTABLE_SECONDS)} s; the file holds ${fileSize} bytes`);
}
