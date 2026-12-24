/** Text normalization shared by container readers. */

/**
 * Strip only terminal NUL padding. Scan from the end so work is bounded by the
 * length of the input even when a file contains a long internal NUL run.
 *
 * @param {string} value
 * @returns {string}
 */
export function stripTrailingNuls(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) end--;
  return value.slice(0, end);
}
