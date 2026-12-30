/**
 * @file A value from outside in a log line (`utils/logged-value.js`), where the calibration file and the address of a
 * torrent never bring it: no value at all, and a long value that is not a text.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { logged, LOGGED_VALUE_MAX } from "../../utils/logged-value.js";

test("a value JSON cannot write is missing", () => {
  assert.equal(logged(undefined), "missing");
});

test("a long value that is no text is the beginning of its JSON text", () => {
  // The dots and the two quotes take five characters.
  assert.equal(logged(Array(LOGGED_VALUE_MAX).fill(7)), `"[${"7,".repeat(61)}..."`);
});
