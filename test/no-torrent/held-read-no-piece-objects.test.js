/**
 * @file The worker's held-bytes read path converts bytes to pieces with the
 * scalar helpers of `demand/pieces.js` and allocates no span or range object
 * per piece.
 *
 * A runtime allocation count is not measurable without a torrent, so this
 * READS the three files as text. Imports nothing from `services/`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, sourceOf } from "./helpers/source-text.js";

const FILES = [
  "services/torrent/worker/held-bytes.js",
  "services/torrent/worker/held-file-bytes.js",
  "services/torrent/worker/piece-reader.js"
];
const OBJECT_FORMS = /\b(pieceSpanInFile|piecesOf|piecesOfHalfOpen)\s*\(/;

test("the held-bytes read path imports its piece conversion from demand/pieces.js", { todo: "AC-2" }, () => {
  for (const file of FILES) {
    assert.match(codeOf(sourceOf(file)), /from\s+["']\.\.\/demand\/pieces\.js["']/, file);
  }
});

test("the held-bytes read path calls no function that returns a span or range object", () => {
  for (const file of FILES) {
    const lines = codeOf(sourceOf(file)).split("\n");
    const hit = lines.findIndex(line => OBJECT_FORMS.test(line));
    assert.equal(hit, -1, `${file}:${hit + 1}: ${lines[hit]?.trim()}`);
  }
});
