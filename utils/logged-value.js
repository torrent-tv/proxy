/**
 * @file A value from outside as a log line may carry it, cut to a bounded length: what the calibration file says
 * (`services/encode/HostCalibrationStore.js`) and the fields of a web address that is left
 * (`services/torrent/torrent-pool.js`).
 */

/**
 * The most characters one value takes in a log line. Marked as chosen: the owner
 * set no limit. It must hold whole every value a real host writes to the
 * calibration file (the longest of the test fixture host, its x264 version text
 * and its machine model, are 24 characters each in their logged form) and bound
 * each value; a line holds as many values as that file has parts, families or
 * presets, and the log is bounded only by its own rotation.
 */
export const LOGGED_VALUE_MAX = 128;

/**
 * A value as a log line may carry it: its JSON text when that has at most
 * `LOGGED_VALUE_MAX` characters, else the JSON text of the longest prefix of the
 * value (of its JSON text, for a value that is not a string) with `...` after it
 * that fits. Quotes escape a line feed, a carriage return and a C0 control
 * character; DEL, the C1 range and U+2028/U+2029 are written as they are. A
 * value JSON cannot write (`undefined`) is `missing`.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function logged(value) {
  const whole = JSON.stringify(value);
  if (whole === undefined) {
    return "missing";
  }
  if (whole.length <= LOGGED_VALUE_MAX) {
    return whole;
  }
  const text = typeof value === "string" ? value : whole;
  let kept = Math.min(text.length, LOGGED_VALUE_MAX);
  while (kept > 0 && JSON.stringify(`${text.slice(0, kept)}...`).length > LOGGED_VALUE_MAX) {
    kept -= 1;
  }
  return JSON.stringify(`${text.slice(0, kept)}...`);
}
