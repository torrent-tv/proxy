/**
 * @file The one account of how long a copy still takes.
 *
 * `EncodeInputs` states it for a stretch held and not yet taken by a run, and
 * the start forecast states it for the input of a live run, from the same
 * fields of an original input: written once, so the two cannot disagree.
 */

/**
 * Milliseconds the copy deferred past an input's answer still takes. None once
 * it has settled, and none for an input that deferred nothing (a packet input
 * has no copy fields at all); null while no copy rate is measured.
 *
 * @param {{ copySettled?: boolean, deferredBytes?: number, deferredStartedAt?: number | null }} input
 * @param {number | null} bytesPerMs - The measured copy rate.
 * @param {number} at - Now, on the clock the input's copy began on.
 * @returns {number | null}
 */
export function copyRemainingMs(input, bytesPerMs, at) {
  if (input.copySettled !== false) return 0;
  if (!(bytesPerMs > 0)) return null;
  return Math.max(0, input.deferredBytes / bytesPerMs - (at - input.deferredStartedAt));
}
