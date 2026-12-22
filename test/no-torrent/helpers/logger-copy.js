/**
 * @file What a check of the logger needs: a copy of the module of its own, the
 * console and the clock it writes with, replaced for the length of one test
 * (torrent-tv/meta#239, log-repeat-counts-written and log-text-escaped).
 *
 * The logger keeps its repeat table, its file and its forwarder in variables of
 * the module, so a test that shares the module shares them with every test
 * before it. A copy is the same file loaded under another query, which is what
 * a worker thread's own copy is: its own table, its own forwarder.
 */

let copies = 0;

/**
 * The colour chalk puts around a line (`ESC [ <numbers> m`) and nothing else:
 * any other sequence in a line is what a check of the logger looks for.
 */
const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/**
 * A copy of `utils/logger.js` with no history.
 *
 * @returns {Promise<typeof import("../../../utils/logger.js")>}
 */
export function loggerCopy() {
  copies += 1;
  return import(`../../../utils/logger.js?copy=${copies}`);
}

/**
 * What reaches the console while the test runs, in order, without the colour
 * the logger puts around a line (and with every other sequence kept): the console method it came through, and the text.
 *
 * @param {import("node:test").TestContext} t
 * @returns {Array<{ method: "log" | "warn" | "error", text: string }>}
 */
export function consoleOf(t) {
  const lines = [];
  for (const method of ["log", "warn", "error"]) {
    t.mock.method(console, method, text => { lines.push({ method, text: String(text).replace(COLOUR, "") }); });
  }
  return lines;
}

/**
 * The clock `Date.now` reads, in milliseconds, moved by the test. The logger's
 * repeat rule reads no other clock: the time it prints is read apart from it.
 *
 * @param {import("node:test").TestContext} t
 * @param {number} start
 * @returns {{ at: number }}
 */
export function clockAt(t, start) {
  const clock = { at: start };
  t.mock.method(Date, "now", () => clock.at);
  return clock;
}
