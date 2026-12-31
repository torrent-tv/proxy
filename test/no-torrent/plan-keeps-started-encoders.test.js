/**
 * @file An encoder makes the first piece it was started for (torrent-tv/meta#574, AC 5.12): while nobody seeks, the
 * plan neither stops nor moves one that has made nothing, unless a more urgent piece has come to be waited for that
 * nobody goes to. An encoder with no end may be started again at its own piece to get one.
 *
 * The plan is made again every second while time passes over plain objects (`support/plan-over-time.js`, `thrownAway`),
 * and a run on a packet input states the end the real `EncodeRuns` states (`support/packet-runs.js`). Nothing here
 * reaches a torrent or an encoder.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { endsBeforeNext } from "./support/packet-runs.js";
import { playOver } from "./support/plan-over-time.js";

/** The film's rest: an encoder whose input is not cut works to the end the plan orders. */
const WHOLE_INPUT = Infinity;

/** Pieces of `length` seconds up to `end`. */
const evenly = (length, end) => Array.from({ length: end / length + 1 }, (_, index) => index * length);

/** Pieces cut at key frames: 1 s to 20 s long, in the same order again and again. */
function unevenly(end) {
  const lengths = [1, 10, 2, 20, 5, 8, 12];
  const boundaries = [0];
  while (boundaries.at(-1) < end) boundaries.push(Math.min(end, boundaries.at(-1) + lengths[(boundaries.length - 1) % lengths.length]));
  return boundaries;
}

const said = ({ thrownAway }) => thrownAway.map(({ at, piece }) => `#${piece} at ${at} s`).join(", ");

const EXAMPLES = [
  { name: "one started behind the end another was ordered to work to, for a paused viewer", viewers: [2, 163], paused: [1], maxRuns: 2,
    road: WHOLE_INPUT, speedX: 1.6, firstByteWaitSec: 5 },
  { name: "one started behind the end another was ordered to work to, for two who play", viewers: [2, 45], maxRuns: 3,
    road: WHOLE_INPUT, speedX: 1.2, firstByteWaitSec: 1 },
  { name: "one started ahead of the only viewer", viewers: [34], maxRuns: 2, road: 4, speedX: 1.2, firstByteWaitSec: 6.89 },
  { name: "one started further along the road of another, for the only viewer", viewers: [34], maxRuns: 3, road: WHOLE_INPUT, speedX: 1.2,
    firstByteWaitSec: 0.2, penalty: 1 }
];

for (const { name, ...setting } of EXAMPLES) {
  test(`an encoder makes its first piece: ${name}`, t => {
    const played = playOver({ boundaries: evenly(4, 400), endsBeforeNext: endsBeforeNext(t), ...setting });
    assert.deepEqual(played.thrownAway, [], `taken away before the first piece: ${said(played)}`);
    assert.deepEqual(played.unmade, [], "every piece in front of a viewer is made");
  });
}

// The film is only as long as the grid needs for the file to run in seconds.
const LAYOUTS = [
  { name: "one viewer", viewers: [34], end: 400, encoders: [2, 3], penalties: [1, 1.98] },
  { name: "two viewers near each other", viewers: [2, 45], end: 240, encoders: [1, 2, 3], penalties: [1.98] },
  { name: "two viewers far from each other", viewers: [2, 163], end: 240, encoders: [1, 2, 3], penalties: [1.98] },
  { name: "a viewer and a paused one near them", viewers: [2, 45], paused: [1], end: 240, encoders: [1, 2, 3], penalties: [1.98] },
  { name: "a viewer and a paused one far from them", viewers: [2, 163], paused: [1], end: 240, encoders: [1, 2, 3], penalties: [1.98] }
];

function* settingsOf({ end, encoders, penalties }) {
  for (const [pieces, boundaries] of [["4 s", evenly(4, end)], ["10 s", evenly(10, end)], ["1 s to 20 s", unevenly(end)]]) {
    for (const road of [2, 4, WHOLE_INPUT]) {
      for (const speedX of [1.2, 1.6, 5]) {
        for (const firstByteWaitSec of [1, 6.89]) {
          for (const maxRuns of encoders) for (const penalty of penalties) yield { pieces, boundaries, road, speedX, firstByteWaitSec, maxRuns, penalty };
        }
      }
    }
  }
}

for (const { name, viewers, paused, ...grid } of LAYOUTS) {
  test(`while nobody seeks every encoder makes its first piece: ${name}`, t => {
    const broken = [];
    const stated = endsBeforeNext(t);
    for (const { pieces, ...setting } of settingsOf(grid)) {
      const played = playOver({ viewers, paused, endsBeforeNext: stated, ...setting });
      if (played.thrownAway.length === 0) continue;
      broken.push(`pieces of ${pieces}, input of ${setting.road}, ${setting.speedX}x, first piece ${setting.firstByteWaitSec} s, ` +
        `${setting.maxRuns} encoders, penalty ${setting.penalty}: ${said(played)}`);
    }
    assert.deepEqual(broken, [], "encoders taken away before their first piece");
  });
}
