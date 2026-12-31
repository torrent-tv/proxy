/**
 * @file What one viewer gets from the encoders an output is allowed
 * (torrent-tv/meta#574, AC 5.12). A second encoder was started for the piece
 * past the first one's input although one started at that input's end would be
 * in time; both then worked slower, and the viewer waited longer than with one
 * encoder. And where fewer encoders are allowed than run, the one the viewer
 * waited for was stopped.
 *
 * Asked by the result, over time: what the viewer waits in all. Nothing here
 * starts a process or reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { mapForViewer } from "../../services/viewer/PriorityMap.js";
import { ALLOWANCE_SECONDS, FIRST_BYTE_WAIT_SEC, KILL_COST_SEC, playOver } from "./support/plan-over-time.js";

const NOW = 1_000_000;
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);
const evenly = length => range(0, 400 / length).map(index => index * length);
/** Pieces of 1 s to 20 s, as a film cut at its keyframes has them. */
const UNEVEN = [1, 10, 2, 20, 5, 8, 12];
const unevenly = range(0, 48).reduce((starts, index) => [...starts, starts.at(-1) + UNEVEN[index % UNEVEN.length]], [0]);

// ------------------------------------------------------------------ one plan

/** The plan for one viewer at second `at`, as `type #piece`; an encoder is `{ from, head, to, ageSec }`. */
function planned({ boundaries, at, made, runs, maxRuns, road, speedX, penalty, firstByteWaitSec = FIRST_BYTE_WAIT_SEC }) {
  const segmentCount = boundaries.length - 1;
  const timeline = new Timeline({ boundaries, cutGrid: "keyframe" });
  const coverage = new CoverageMap({ segmentCount });
  coverage.setReady(made);
  const live = runs.map(({ from, head = from, to = -1, ageSec, fixedEnd = to >= from }) => ({ from, head, to, speedX: head - from >= 2 ? speedX : 0,
    startedAt: NOW - ageSec * 1000, fixedEnd }));
  for (const run of live) coverage.claim(run, run.head, run.to);
  const windows = timeline.inSegments(mapForViewer({ atSeconds: at, durationSeconds: boundaries.at(-1), allowanceSeconds: ALLOWANCE_SECONDS, viewerCount: 1 }), segmentCount);
  return planEncoders({ coverage, windows, runs: live, maxRuns, startOf: index => timeline.publishedStartOf(index), speedX, firstByteWaitSec,
    killCostSec: KILL_COST_SEC, now: NOW, contentionPenaltyFor: others => others > 0 ? penalty : 1,
    roadFrom: from => Number.isFinite(road) ? Math.min(segmentCount - 1, from + road - 1) : Infinity })
    .map(({ type, from, run }) => `${type} #${from ?? run.head}`);
}

test("no second encoder is started for the piece past an input where one started at its end is in time", () => {
  // The viewer is in #1, at 4 s. The encoder is on #2, the last piece of its input, and ends in 3.3 s at the latest. #3 is due in 8 s
  // and has its first piece after 5 s at the most, or 3.3 s, once the other has ended. Beside it #2 would take up to 10.3 s.
  for (const speedX of [1.6, 2.5]) {
    for (const penalty of [1.98, 3.08]) {
      for (const firstByteWaitSec of [1, 5]) {
        assert.deepEqual(planned({ boundaries: evenly(4), at: 4, made: [0, 1], runs: [{ from: 0, head: 2, to: 2, ageSec: 20 }], maxRuns: 2, road: 3, speedX, penalty,
          firstByteWaitSec }), ["keep #2"], JSON.stringify({ speedX, penalty, firstByteWaitSec }));
      }
    }
  }
});

test("a second encoder is started where one started at the input's end would be late", () => {
  // The viewer waits for #2, which is made in 0.25 s, and needs #3 4 s after it. A start takes 5 s, and beside another costs nothing.
  assert.deepEqual(planned({ boundaries: evenly(4), at: 8, made: [0, 1], runs: [{ from: 2, to: 2, ageSec: 4.75 }], maxRuns: 2, road: 1, speedX: 1.6, penalty: 1 }).sort(),
    ["keep #2", "start #3"]);
});

test("an encoder on the piece a viewer waits for is not started again to end sooner", () => {
  // The viewer waits for #10. Its encoder has worked on it for `ageSec`, beside another at 1.2 / 1.98 of a second of film a second, so
  // the piece is made in 16.5 s less that. Started again with an end before #11, for a third encoder to begin there, it takes 16.8 s.
  for (const ageSec of [6, 9, 12]) {
    const actions = planned({ boundaries: evenly(10), at: 100, made: [...range(0, 9), ...range(20, 30)], maxRuns: 3, road: Infinity, speedX: 1.2, penalty: 1.98,
      runs: [{ from: 10, to: 19, ageSec, fixedEnd: false }, { from: 31, ageSec: 4 }] });
    assert.ok(actions.includes("keep #10"), `after ${ageSec} s: ${actions}`);
  }
});

test("an encoder that goes to the film's end ahead of the viewer is stopped for the one they wait for", () => {
  // The viewer went back to #13, whose encoder is 5 s old. The one they left is on #20 or #30 and goes to the film's end. It slows the
  // first, and to end before it the first would be started again. Played on, the viewer waits 1.5 s with one, and 26 s to 107 s with both.
  for (const [from, head] of [[18, 20], [28, 30]]) {
    for (const penalty of [1.98, 3.08]) {
      const actions = planned({ boundaries: evenly(10), at: 134, made: range(from, head - 1), maxRuns: 2, road: Infinity, speedX: 1.6, penalty,
        runs: [{ from: 13, ageSec: 5 }, { from, head, ageSec: 20 }] });
      assert.deepEqual(actions, [`stop #${head}`, "keep #13"], JSON.stringify({ head, penalty }));
    }
  }
});

// ----------------------------------------------------------------- over time

/** The clock's step in `playOver`, seconds: two waits within it are the same. */
const STEP = 0.25;
const waitOf = settings => {
  const played = playOver({ viewers: [2], ...settings });
  assert.deepEqual(played.unmade, [], `every piece is made: ${JSON.stringify(settings, (key, value) => key === "boundaries" ? undefined : value)}`);
  return played.totalWait[0];
};

/**
 * What one viewer waited over 400 s of film with two encoders allowed, seconds, at 7eb851a6, before viewers were served in
 * turn: `[piece length, pieces of an input, ...]`, then for a second encoder at 1, 1.98 and 3.08 the waits at 1.2x and 1.6x.
 */
const BEFORE = [
  [4, 1, [4.75, 4.75], [34.75, 8.75], [209.75, 122.25]],
  [4, 3, [6.25, 5.25], [7.25, 5.25], [24.75, 6]],
  [4, 4, [6.25, 5.25], [6.25, 5.25], [7, 5.25]],
  [4, Infinity, [6.25, 5.25], [6.25, 5.25], [6.25, 5.25]],
  [10, 1, [8.25, 6], [15.5, 11.25], [134.75, 18.25]],
  [10, 3, [17, 12.75], [8.5, 6], [9, 6]],
  [10, 4, [17, 12.75], [8.5, 6], [8.5, 6]],
  [10, Infinity, [8.25, 6], [8.5, 6], [8.5, 6]],
].flatMap(([length, road, ...waits]) => [1, 1.98, 3.08].flatMap((penalty, row) => [1.2, 1.6].map((speedX, column) =>
  ({ length, road, penalty, speedX, before: waits[row][column] }))));

for (const length of [4, 10]) {
  test(`one viewer waits no longer with two encoders allowed than before, pieces of ${length} s`, () => {
    const longer = [];
    for (const { before, length: _, ...settings } of BEFORE.filter(row => row.length === length)) {
      const now = waitOf({ ...settings, boundaries: evenly(length), maxRuns: 2 });
      if (now > before + STEP) longer.push(`road ${settings.road}, ${settings.speedX}x, a second costs ${settings.penalty}: ${now} s, before ${before} s`);
    }
    assert.deepEqual(longer, []);
  });
}

for (const [grid, boundaries, longest] of [["4 s", evenly(4), 4], ["10 s", evenly(10), 10], ["1 s to 20 s", unevenly, 20]]) {
  test(`leave to run more encoders does not lengthen one viewer's wait, pieces of ${grid}`, () => {
    const longer = [];
    for (const road of [1, 2, 3, 4, Infinity]) {
      for (const speedX of [1.2, 1.6, 2.5]) {
        for (const firstByteWaitSec of [1, 5]) {
          const one = waitOf({ boundaries, maxRuns: 1, road, speedX, firstByteWaitSec });
          for (const penalty of [1.3, 1.98, 3.08]) {
            // With three the plan may be wrong by the piece in the making, of which it does not know how much is made.
            for (const [maxRuns, more] of [[2, STEP], [3, longest / speedX]]) {
              const several = waitOf({ boundaries, maxRuns, road, speedX, firstByteWaitSec, penalty });
              if (several > one + more) longer.push(`${maxRuns} allowed, road ${road}, ${speedX}x, a start ${firstByteWaitSec} s, another costs ${penalty}: ${several} s, with one ${one} s`);
            }
          }
        }
      }
    }
    assert.deepEqual(longer, []);
  });
}

test("one viewer's encoders are not stopped before their first piece, at an input of two or three pieces", () => {
  const stopped = [];
  for (const [grid, boundaries] of [["4 s", evenly(4)], ["10 s", evenly(10)], ["1 s to 20 s", unevenly]]) {
    for (const road of [2, 3]) {
      for (const speedX of [1.2, 1.6, 2.5]) {
        for (const firstByteWaitSec of [1, 5]) {
          for (const penalty of [1.98, 3.08]) {
            const { thrownAway } = playOver({ boundaries, viewers: [2], maxRuns: 2, road, speedX, firstByteWaitSec, penalty });
            if (thrownAway.length > 0) stopped.push(`pieces of ${grid}, road ${road}, ${speedX}x, a start ${firstByteWaitSec} s, a second costs ${penalty}: ${thrownAway.length}`);
          }
        }
      }
    }
  }
  assert.deepEqual(stopped, []);
});

/** The longest wait measured of two viewers and one encoder at f4136eba, seconds; before, some waited for the whole run. */
const LONGEST_IN_TURN = 33;

test("two viewers and one encoder wait no longer than they did when served in turn", () => {
  for (const boundaries of [evenly(4), evenly(10), unevenly]) {
    for (const road of [1, 2, 4, Infinity]) {
      for (const speedX of [1.2, 1.6]) {
        for (const viewers of [[2, 45], [2, 163], [305, 2]]) {
          const played = playOver({ boundaries, viewers, maxRuns: 1, road, speedX });
          const state = JSON.stringify({ pieces: boundaries.slice(1, 3), road, speedX, viewers });
          assert.deepEqual(played.unmade, [], state);
          assert.ok(Math.max(...played.longestWait) <= LONGEST_IN_TURN, `${played.longestWait} s: ${state}`);
        }
      }
    }
  }
});

// ------------------------------------------------------ fewer allowed than run

/** Two endless encoders that have made nothing; the viewer is 4 s into the piece of the second, and one is allowed. */
const DROPPED = [[2, 3], [1, 3], [0, 3], [1, 2]].flatMap(([other, waited]) => [0, 1, 2].flatMap(ageSec => [1.6, 2.5].map(speedX =>
  ({ speedX, waited, at: waited * 10 + 4, runs: [{ from: other, ageSec: 0 }, { from: waited, ageSec }] }))));

test("where the limit drops, the encoder the viewer waits for stays", () => {
  for (const { waited, ...state } of DROPPED) {
    const actions = planned({ ...state, boundaries: evenly(10).slice(0, 5), made: [], maxRuns: 1, road: Infinity, penalty: 1 });
    assert.deepEqual(actions.filter(action => !action.startsWith("stop")), [`keep #${waited}`], JSON.stringify(state));
  }
});

test("where the limit drops, the viewer waits for the rest of the piece and no new start", () => {
  for (const { at, runs, speedX } of DROPPED) {
    const played = playOver({ boundaries: evenly(10).slice(0, 5), viewers: [at], maxRuns: 1, road: Infinity, speedX, penalty: 1, running: runs });
    const rest = Math.max(FIRST_BYTE_WAIT_SEC, 10 / speedX) - runs[1].ageSec;
    assert.ok(played.longestWait[0] <= rest + STEP, `${played.longestWait[0]} s where the piece is made in ${rest} s: ${JSON.stringify({ at, runs, speedX })}`);
  }
});
