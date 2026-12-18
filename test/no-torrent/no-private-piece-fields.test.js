/**
 * @file No source file reads WebTorrent's private piece interval of a file.
 *
 * `_startPiece` and `_endPiece` are computed from the file's own offset and
 * length by `demand/pieces.js`. The search is the one of the issue: any
 * `*.js` under `services/` or `utils/`, comments included.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jsFilesUnder } from "./helpers/source-text.js";

const PRIVATE_FIELD = /_startPiece|_endPiece/;

/**
 * @param {Array<{ file: string, text: string }>} sources
 * @returns {string[]} `file:line: text` of each match
 */
function privateFieldUses(sources) {
  return sources.flatMap(({ file, text }) =>
    text.split("\n").flatMap((line, index) => (PRIVATE_FIELD.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : []))
  );
}

test("the search finds the private fields in text that names them", () => {
  assert.equal(privateFieldUses([{ file: "a.js", text: "ok\nconst s = file._startPiece;\n// _endPiece" }]).length, 2);
  assert.deepEqual(privateFieldUses([{ file: "a.js", text: "const start = piecesOf(x).from;" }]), []);
});

test("no file under services or utils names _startPiece or _endPiece", { todo: "AC-3" }, () => {
  const sources = [...jsFilesUnder("services"), ...jsFilesUnder("utils")].map(file => ({ file, text: readFileSync(file, "utf8") }));
  assert.ok(sources.length > 0);
  assert.deepEqual(privateFieldUses(sources), []);
});
