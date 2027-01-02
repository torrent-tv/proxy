/**
 * @file Two runs of copied AAC meet at a cut (torrent-tv/meta#634, OpenSpec change `copied-sound-run-start`). The sound of
 * a piece is stated as its fragment states it, in samples of 48 kHz; the comparison of neighbouring pieces is the real one.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { judgeNeighbors } from "../../services/encode/piece-completeness.js";

const FRAME = 1024n;
/** In samples, the starts of the packets stated at 7.999667 s and at 7.978667 s. */
const AT_CUT = 383_984n, BEFORE_CUT = 382_976n;

const piece = (start, end) => ({ tracks: [{ kind: "soun", timescale: 48_000n, productionFrame: FRAME,
  ranges: [{ start, end, frame: FRAME }] }] });

/** The piece from 4 s whose last packet is the one stated at 7.999667 s. */
const first = piece(192_000n, AT_CUT + FRAME);

test("a run that begins with the packet stated at 7.999667 s continues the piece that ends with it (AC-F1.4)", () => {
  assert.equal(judgeNeighbors(first, piece(AT_CUT, 576_000n)).whole, true);
});

test("a run that begins one packet earlier is refused as two frames repeated (AC-F1.4)", () => {
  assert.deepEqual(judgeNeighbors(first, piece(BEFORE_CUT, 576_000n), { rightIndex: 2 }),
    { whole: false, reason: "neighbor-discontinuity-soun", residual: "-97536000", clock: "2304000000" });
});
