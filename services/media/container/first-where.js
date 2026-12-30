/**
 * @file The one binary search over packet and sample numbers (torrent-tv/meta#588).
 */

/**
 * The first of `low`..`high - 1` that `holds` is true of, `high` when none is.
 *
 * @param {number} low
 * @param {number} high - Exclusive.
 * @param {(at: number) => boolean} holds - False up to some number and true from it on.
 * @returns {number}
 */
export function firstWhere(low, high, holds) {
  while (low < high) {
    // A sample number can be past the 32 bits a shift works on.
    const middle = Math.floor((low + high) / 2);
    if (holds(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}
