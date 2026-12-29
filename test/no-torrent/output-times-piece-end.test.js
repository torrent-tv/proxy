/**
 * @file Where the piece a viewer is in ends: by the table the player was given,
 * and over the outputs that viewer takes (torrent-tv/meta#588, OpenSpec change
 * `subtitle-window-pieces`). Plain tables; no output is opened.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Timeline } from "../../services/encode/output/Timeline.js";
import { OutputTimes } from "../../services/encode/OutputTimes.js";
import * as positions from "../../services/viewer/positions.js";

const cutAt = (boundaries, published = null) => ({ timeline: new Timeline({ boundaries, published, cutGrid: "keyframe" }) });

function pieceEndAt(output, seconds) {
  const times = new OutputTimes({ segmentDurationSec: 4 });
  assert.equal(typeof times.pieceEndAt, "function", "the output's times do not state where a piece ends");
  return times.pieceEndAt(output, seconds);
}

for (const [where, seconds, end] of [
  ["at the start", 0, 10],
  ["inside a piece", 13.5, 21],
  ["just before a cut", 9.999, 10],
  ["at a cut, which begins the next piece", 10, 21],
  ["inside the last piece", 22, 25],
  ["at the end of the film, in the last piece", 25, 25],
  ["past the end of the film, in the last piece", 90, 25]
]) {
  test(`the end of the piece ${where}`, () => {
    assert.equal(pieceEndAt(cutAt([0, 10, 21, 25]), seconds), end);
  });
}

test("the end of a piece is the one the player was told, not the corrected one", () => {
  assert.equal(pieceEndAt(cutAt([0, 8, 21, 25], [0, 10, 21, 25]), 9), 10);
});

test("a film of one piece ends with it", () => {
  assert.equal(pieceEndAt(cutAt([0, 6]), 3), 6);
});

test("an output without a table has no piece to end", () => {
  assert.equal(pieceEndAt(cutAt([]), 9), null);
  assert.equal(pieceEndAt(cutAt([0]), 9), null, "a table of a start alone");
});

/** The end for a viewer of the outputs `watched`, at 3 s of file 0 of `source`; `ends` is where the piece of each output ends. */
function pieceEndFor(watched, ends) {
  const outputs = new Map([
    ["picture", { id: "picture", file: { sourceKey: "source", fileIndex: 0 } }],
    ["step", { id: "step", file: { sourceKey: "source", fileIndex: 0 } }],
    ["other-file", { id: "other-file", file: { sourceKey: "source", fileIndex: 1 } }],
    ["other-source", { id: "other-source", file: { sourceKey: "another", fileIndex: 0 } }]
  ]);
  assert.equal(typeof positions.pieceEndFor, "function", "the positions do not state where a viewer's piece ends");
  return positions.pieceEndFor({ viewer: { id: "viewer", outputs: new Set(watched) }, outputs, sourceKey: "source", fileIndex: 0,
    seconds: 3, pieceEndAt: (output, seconds) => {
      assert.equal(seconds, 3);
      return ends[output.id] ?? null;
    } });
}

for (const [viewer, watched, ends, end] of [
  ["without an output has no piece", [], { picture: 10 }, null],
  ["is in the piece of their own output only", ["picture"], { picture: 10, step: 12 }, 10],
  ["of two outputs is in a piece to the later end", ["picture", "step"], { picture: 12, step: 10 }, 12],
  ["of two outputs, the later one second, is in a piece to the later end", ["picture", "step"], { picture: 10, step: 12 }, 12],
  ["of an output of another file has no piece in this one", ["other-file"], { "other-file": 10 }, null],
  ["of an output of another source has no piece in this one", ["other-source"], { "other-source": 10 }, null],
  ["of an output without a table has no piece", ["picture"], {}, null],
  ["of two outputs, one without a table, is in the piece of the other", ["picture", "step"], { step: 10 }, 10],
  ["of an output that is gone has no piece", ["gone"], { gone: 10 }, null]
]) {
  test(`a viewer ${viewer}`, () => {
    assert.equal(pieceEndFor(watched, ends), end);
  });
}
