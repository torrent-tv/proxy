/**
 * @file An error the proxy did not expect, with a path of the host in its message, and what the log is judged by
 * (torrent-tv/meta#574, AC 6; OpenSpec `http-errors`).
 */

import assert from "node:assert/strict";

import { logger } from "../../../utils/logger.js";

export const SECRET = "fixture: /private/path of the host\nforged";
/** The same as a line of the log has it. */
export const SAID = "fixture: /private/path of the host\\u000aforged";

/** An error with the secret; its stack is stated, so that only a line that writes the message holds the secret. */
export const unexpected = (members) => Object.assign(new Error(SECRET), { stack: "the stack" }, members);

/** The lines of the log, of every level. */
export function linesOf(t) {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  return lines;
}

/** One line of the log has the message, escaped, at the end of its first physical line, after each of `about`. */
export function assertLogged(lines, about) {
  const said = lines.filter((line) => line.includes("fixture"));
  assert.equal(said.length, 1, lines.join("\n"));
  const [first] = said[0].split("\n");
  assert.ok(first.endsWith(SAID), said[0]);
  for (const text of about) assert.ok(first.includes(text), `${text}: ${first}`);
}

/** The log has the message, and wherever it has it the message is escaped. */
export function assertEscaped(lines) {
  const said = lines.filter((line) => line.includes("fixture"));
  assert.ok(said.length > 0, lines.join("\n"));
  for (const line of said) assert.ok(line.includes(SAID), line);
}
