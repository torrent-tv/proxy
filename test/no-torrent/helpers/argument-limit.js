/**
 * @file How many values a call takes as arguments on the running Node, found
 * by trying, never written down: the limit is the call stack, so it differs
 * between Node versions and between callers at different depths
 * (torrent-tv/meta#239, growing-lists-not-spread).
 */

/**
 * The first power of two for which `Math.max(0, ...list)` throws `RangeError`.
 * It is found by doubling a list of that length until the call fails, so every
 * length of at least this many values fails for the caller of this function,
 * and for any caller deeper in the stack.
 *
 * @returns {number}
 */
export function firstFailingLength() {
  for (let length = 1; ; length *= 2) {
    const list = new Array(length).fill(0);
    try {
      Math.max(0, ...list);
    } catch (error) {
      if (error instanceof RangeError) return length;
      throw error;
    }
  }
}

/**
 * Twice `firstFailingLength`: a list long enough that the same call throws at
 * any stack depth the code under test can have. It is built in memory, so a
 * check with this many values stays fast.
 *
 * @returns {number}
 */
export function pastTheArgumentLimit() {
  return 2 * firstFailingLength();
}
