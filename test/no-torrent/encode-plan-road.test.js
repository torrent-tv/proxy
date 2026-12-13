/**
 * @file A plan whose inputs have not changed keeps the runs it started
 * (torrent-tv/meta#478).
 *
 * The plan priced a start, or a move, as reaching the film's end, while the
 * executor gave a copied-input run one stretch (usually one segment). The next
 * plan priced the run that existed with its true road, so moving or stopping
 * it always scored better, and the decision was taken again on the next run.
 * Field 2026-12-12 19:03:27 and 2026-12-13 04:00:00: three one-segment runs
 * stopped or moved 172-525 ms after they started, every fourth plan, 0
 * segments made.
 *
 * What is checked is the plan alone (`planEncoders`) over the two logged
 * states, given `roadFrom(at)`, the last number a run started at `at` can
 * reach. Nothing here reaches a torrent or an encoder; the runs are plain
 * objects and the state is data copied from the logs named below.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";

// The windows of the video output at 2026-12-12 19:03:25.723 UTC, proxy 2.107.123
// (`encode-plan move on …`, proxy.log line 1197237): `#0..#548` behind the
// viewer (`withinSeconds: null`), the rest finite.
const WINDOWS_2026_12_12 = [
  { from: 0, to: 548, priority: 1, withinSeconds: null, urgent: false, behind: true },
  { from: 549, to: 550, priority: 100, withinSeconds: 0, urgent: true, behind: false },
  { from: 551, to: 551, priority: 99, withinSeconds: 7, urgent: false, behind: false },
  { from: 552, to: 554, priority: 98, withinSeconds: 14, urgent: false, behind: false },
  { from: 555, to: 560, priority: 97, withinSeconds: 29, urgent: false, behind: false },
  { from: 561, to: 569, priority: 96, withinSeconds: 60, urgent: false, behind: false },
  { from: 570, to: 590, priority: 95, withinSeconds: 125, urgent: false, behind: false },
  { from: 591, to: 630, priority: 94, withinSeconds: 253, urgent: false, behind: false },
  { from: 631, to: 712, priority: 93, withinSeconds: 514, urgent: false, behind: false },
  { from: 713, to: 876, priority: 92, withinSeconds: 1022, urgent: false, behind: false }
];

// The windows at 2026-12-13 03:59:58.927 UTC, proxy 2.107.127 (census log line
// 393239): `#0..#1` behind, the rest finite.
const WINDOWS_2026_12_13 = [
  { from: 0, to: 1, priority: 1, withinSeconds: null, urgent: false, behind: true },
  { from: 2, to: 3, priority: 100, withinSeconds: 0, urgent: true, behind: false },
  { from: 4, to: 4, priority: 99, withinSeconds: 5, urgent: false, behind: false },
  { from: 5, to: 8, priority: 98, withinSeconds: 12, urgent: false, behind: false },
  { from: 9, to: 14, priority: 97, withinSeconds: 32, urgent: false, behind: false },
  { from: 15, to: 26, priority: 96, withinSeconds: 60, urgent: false, behind: false },
  { from: 27, to: 50, priority: 95, withinSeconds: 126, urgent: false, behind: false },
  { from: 51, to: 95, priority: 94, withinSeconds: 253, urgent: false, behind: false },
  { from: 96, to: 175, priority: 93, withinSeconds: 512, urgent: false, behind: false },
  { from: 176, to: 353, priority: 92, withinSeconds: 1025, urgent: false, behind: false },
  { from: 354, to: 694, priority: 91, withinSeconds: 2046, urgent: false, behind: false },
  { from: 695, to: 876, priority: 90, withinSeconds: 4095, urgent: false, behind: false }
];

// What a second and a third encoder cost the first, measured by the 12-12
// process (proxy.log line 960960: 3.08x beside 1, 3.76x beside 2). The census
// log holds no such line; the same figures are assumed for 12-13 (research note
// "Replay inputs").
const penaltyFor = (others) => (others <= 0 ? 1 : others === 1 ? 3.08 : 3.76);

// The clock is a number the test owns; a run's age is `now - startedAt`.
const NOW = 1_000_000;

/**
 * The state logged just before each stop: three one-segment runs, each
 * claiming its own number, one `ms` older than the next.
 */
const STATES = [
  { date: "2026-12-12 19:03:27.931", windows: WINDOWS_2026_12_12, ready: [283, 713], first: 714,
    ages: [525, 372, 172], speedX: 6.68, firstByteWaitSec: 0.45 },
  { date: "2026-12-13 04:00:00.214", windows: WINDOWS_2026_12_13, ready: [2, 152], first: 153,
    ages: [234, 178, 108], speedX: 39.23, firstByteWaitSec: 0.23 }
];

const SEGMENT_COUNT = 877;

/** A one-segment copied-input run, as the executor makes it. */
function oneSegmentRun(from, startedAt) {
  return { id: `#${from}`, from, to: from, head: from, fixedEnd: true, speedX: 0, startedAt };
}

/** The coverage map: the ready numbers and one claim per live run. */
function coverageOf(state, runs) {
  const coverage = new CoverageMap({ segmentCount: SEGMENT_COUNT });
  const ready = [];
  for (let index = state.ready[0]; index <= state.ready[1]; index += 1) ready.push(index);
  coverage.setReady(ready);
  for (const run of runs) coverage.claim(run, run.from, run.to);
  return coverage;
}

/** What the plan is given besides its runs, coverage and clock. */
function termsOf(state, roadFromTerm) {
  return {
    windows: state.windows,
    maxRuns: 3,
    segmentSeconds: 4,
    killCostSec: 0.07,
    firstByteWaitSec: state.firstByteWaitSec,
    refetchSecPerFilmSecond: 0,
    contentionPenaltyFor: penaltyFor,
    speedX: state.speedX,
    ...roadFromTerm
  };
}

/** The three logged runs at `NOW + advancedMs`. */
function loggedRuns(state) {
  return state.ages.map((age, offset) => oneSegmentRun(state.first + offset, NOW - age));
}

/** Plan the logged state again with `now` advanced, given what `roadFrom` is. */
function planLogged(state, advancedMs, roadFromTerm) {
  const runs = loggedRuns(state);
  return { runs, actions: planEncoders({
    coverage: coverageOf(state, runs),
    runs,
    now: NOW + advancedMs,
    ...termsOf(state, roadFromTerm)
  }) };
}

/** `stop #714, move #0..#282, keep #716`: the shape of an answer, for a failure message. */
function describe(actions, runs) {
  return actions.map((action) => {
    const which = action.run ? `[#${runs.indexOf(action.run) >= 0 ? action.run.from : "?"}]` : "";
    return `${action.type}${which}${action.from === undefined ? "" : ` #${action.from}..#${action.to}`}`;
  }).join(", ");
}

/** Whether the plan holds the three runs still: every one kept, nothing stopped or moved. */
function holdsStill({ runs, actions }) {
  const kept = actions.filter((action) => action.type === "keep").map((action) => action.run);
  const disturbed = actions.filter((action) => action.type === "stop" || action.type === "move");
  return disturbed.length === 0 && runs.every((run) => kept.includes(run));
}

const ADVANCED_MS = [0, 50, 100, 300, 1000, 5000];

for (const state of STATES) {
  test(`consecutive plans with unchanged inputs keep the three runs, logged state of ${state.date}`,
    { todo: "AC-2" }, () => {
      for (const advanced of ADVANCED_MS) {
        const answer = planLogged(state, advanced, { roadFrom: (at) => at });
        assert.ok(holdsStill(answer),
          `with ${advanced}ms more, the plan said: ${describe(answer.actions, answer.runs)}`);
      }
    });

  test(`the same logged state of ${state.date} without a road is the fault: a run is stopped or moved`, () => {
    // The control of the test above: with `roadFrom` absent every start is
    // priced as reaching the film's end, as before the change, and the plan
    // takes a run away from where it stands.
    const answer = planLogged(state, 0, {});
    assert.equal(holdsStill(answer), false, `the plan said: ${describe(answer.actions, answer.runs)}`);
  });

  test(`a road that is not a number prices a start at its own number, logged state of ${state.date}`,
    { todo: "AC-2" }, () => {
      for (const unknown of [undefined, Number.NaN, "far"]) {
        const answer = planLogged(state, 300, { roadFrom: () => unknown });
        assert.ok(holdsStill(answer), `for ${String(unknown)} the plan said: ${describe(answer.actions, answer.runs)}`);
      }
    });

  test(`a road before the start is taken as the start itself, logged state of ${state.date}`,
    { todo: "AC-2" }, () => {
      // max(at, roadFrom(at)): an answer below `at` reaches nothing past `at`.
      const answer = planLogged(state, 300, { roadFrom: () => 0 });
      assert.ok(holdsStill(answer), `the plan said: ${describe(answer.actions, answer.runs)}`);
    });

  test(`a road of +Infinity prices a start as before the change, logged state of ${state.date}`, () => {
    const absent = planLogged(state, 300, {});
    const unbounded = planLogged(state, 300, { roadFrom: () => Number.POSITIVE_INFINITY });
    const shape = ({ runs, actions }) => actions.map((action) => ({ type: action.type, from: action.from,
      to: action.to, run: action.run ? runs.indexOf(action.run) : null, because: action.because }));
    assert.deepEqual(shape(unbounded), shape(absent));
  });

  test(`a closed loop makes the film instead of cycling, logged state of ${state.date}`,
    { todo: "AC-2" }, () => {
      // Every start is made as the executor makes it: a one-segment run that
      // writes its segment and ends `firstByteWaitSec + 4 / speedX` seconds
      // after it starts. Plans come 70 ms apart, the logged spacing.
      const PLANS = 16;
      const SPACING_MS = 70;
      const endsAfterMs = (state.firstByteWaitSec + 4 / state.speedX) * 1000;
      const ready = [];
      for (let index = state.ready[0]; index <= state.ready[1]; index += 1) ready.push(index);
      const coverage = new CoverageMap({ segmentCount: SEGMENT_COUNT });
      coverage.setReady(ready);
      let runs = [];
      const written = [];
      const disturbed = [];
      for (let plan = 0; plan < PLANS; plan += 1) {
        const now = NOW + plan * SPACING_MS;
        for (const run of runs.filter((live) => now - live.startedAt >= endsAfterMs)) {
          coverage.markReady(run.from);
          coverage.release(run);
          written.push(run.from);
        }
        runs = runs.filter((live) => now - live.startedAt < endsAfterMs);
        const actions = planEncoders({ coverage, runs, now, ...termsOf(state, { roadFrom: (at) => at }) });
        for (const action of actions) {
          if (action.type === "stop" || action.type === "move") {
            disturbed.push(`plan ${plan}: ${action.type} of #${action.run.from}`);
          } else if (action.type === "start") {
            const run = oneSegmentRun(action.from, now);
            runs.push(run);
            coverage.claim(run, run.from, run.to);
          }
        }
      }
      assert.deepEqual(disturbed, [], "a run was taken away before it made its segment");
      assert.ok(written.length >= 1, `${PLANS} plans wrote ${written.length} segments`);
    });
}

test("a start is priced to its own stretch: it carries the road it is given, cut at the stretch's end", { todo: "AC-2" }, () => {
  // #0..#1 are wanted and unmade, #2 is ready: the stretch from #0 ends at #1,
  // however far the input could reach (200).
  const coverage = new CoverageMap({ segmentCount: 10 });
  coverage.markReady(2);
  const actions = planEncoders({
    coverage,
    windows: [{ from: 0, to: 1, priority: 100, withinSeconds: 0 }],
    runs: [],
    maxRuns: 1,
    segmentSeconds: 4,
    killCostSec: 0.07,
    firstByteWaitSec: 0.5,
    speedX: 2,
    now: NOW,
    roadFrom: () => 200
  });
  const starts = actions.filter((action) => action.type === "start");
  assert.deepEqual(starts.map((action) => ({ from: action.from, to: action.to, road: action.road })),
    [{ from: 0, to: 1, road: 1 }]);
});

test("a start whose input reaches less than its stretch carries that road", { todo: "AC-2" }, () => {
  const coverage = new CoverageMap({ segmentCount: 10 });
  const actions = planEncoders({
    coverage,
    windows: [{ from: 0, to: 9, priority: 100, withinSeconds: 0 }],
    runs: [],
    maxRuns: 1,
    segmentSeconds: 4,
    killCostSec: 0.07,
    firstByteWaitSec: 0.5,
    speedX: 2,
    now: NOW,
    roadFrom: (at) => at + 2
  });
  const starts = actions.filter((action) => action.type === "start");
  assert.deepEqual(starts.map((action) => ({ from: action.from, to: action.to, road: action.road })),
    [{ from: 0, to: 9, road: 2 }]);
});

test("a start with no road given carries an unbounded one", { todo: "AC-2" }, () => {
  // `+Infinity` is the road of an input that is not one copied stretch.
  const coverage = new CoverageMap({ segmentCount: 10 });
  const actions = planEncoders({
    coverage,
    windows: [{ from: 0, to: 9, priority: 100, withinSeconds: 0 }],
    runs: [],
    maxRuns: 1,
    segmentSeconds: 4,
    killCostSec: 0.07,
    firstByteWaitSec: 0.5,
    speedX: 2,
    now: NOW
  });
  const starts = actions.filter((action) => action.type === "start");
  assert.deepEqual(starts.map((action) => ({ to: action.to, road: action.road })),
    [{ to: 9, road: Number.POSITIVE_INFINITY }]);
});

// ------------------------------------------------- the road in every place it is priced
//
// A small film wanted from #0: #0..#9 now, #10..#30 within a minute, #31..#60
// within five. One encoder takes four seconds of film per second of its own
// speed; a piece is four seconds.

const SMALL_FILM = [
  { from: 0, to: 9, priority: 100, withinSeconds: 0 },
  { from: 10, to: 30, priority: 90, withinSeconds: 60 },
  { from: 31, to: 60, priority: 80, withinSeconds: 300 }
];

/** Plan the small film: `ready` is #0..#`readyEnd`, each live run is `[from, to]` and `fixedEnd`, brand new. */
function planSmallFilm({ ready = -1, live = [], maxRuns, firstByteWaitSec, roadFrom, speedX = 1, segmentCount = 100 }) {
  const runs = live.map(([from, to], index) => ({ id: `r${index}`, from, to, head: from, fixedEnd: true, speedX: 0, startedAt: NOW }));
  const coverage = new CoverageMap({ segmentCount });
  coverage.setReady(Array.from({ length: ready + 1 }, (_, index) => index));
  for (const run of runs) coverage.claim(run, run.from, run.to);
  const actions = planEncoders({ coverage, windows: SMALL_FILM, runs, maxRuns, segmentSeconds: 4, killCostSec: 0.07,
    firstByteWaitSec, speedX, now: NOW, contentionPenaltyFor: penaltyFor, roadFrom });
  return actions.map((action) => ({ type: action.type, run: action.run ? runs.indexOf(action.run) : undefined,
    from: action.from, to: action.to, road: action.road }));
}

test("a road below the start is the start: a start is still placed there", { todo: "AC-2" }, () => {
  // max(at, roadFrom(at)): an answer of 0 for #3 reaches #3 and no more.
  assert.deepEqual(planSmallFilm({ ready: 2, maxRuns: 1, firstByteWaitSec: 0.12, roadFrom: () => 0 }),
    [{ type: "start", run: undefined, from: 3, to: 99, road: 3 }]);
});

test("a fresh encoder is priced to its road when the arrangements are enumerated: a run on made film is moved, not stopped and replaced", { todo: "AC-2" }, () => {
  assert.deepEqual(planSmallFilm({ ready: 2, live: [[0, 0]], maxRuns: 2, firstByteWaitSec: 0.12, roadFrom: (at) => at }),
    [{ type: "move", run: 0, from: 3, to: 99, road: 3 }]);
});

test("a start placed earlier in the same pass is priced to its road when the next gap is looked for", { todo: "AC-2" }, () => {
  assert.deepEqual(planSmallFilm({ ready: 8, live: [[0, 0], [1, 1]], maxRuns: 2, firstByteWaitSec: 0.12, roadFrom: (at) => at }),
    [{ type: "move", run: 0, from: 9, to: 9, road: 9 }, { type: "move", run: 1, from: 10, to: 99, road: 10 }]);
});

test("a run moved away from its head is priced to the road of the place it is moved to", { todo: "AC-2" }, () => {
  assert.deepEqual(planSmallFilm({ live: [[3, 3], [4, 4]], maxRuns: 2, firstByteWaitSec: 0.12, roadFrom: (at) => at + 2 }),
    [{ type: "move", run: 1, from: 0, to: 2, road: 2 }, { type: "keep", run: 0, from: 3, to: 3, road: undefined }]);
});

test("a run standing on made film is offered the gap in front of it with that gap's road", { todo: "AC-2" }, () => {
  // Left where it stands, #0 is made and the run is free to be kept; the two
  // starts are priced to #5 and #33, two numbers past each start.
  assert.deepEqual(planSmallFilm({ ready: 2, live: [[0, 0]], maxRuns: 3, firstByteWaitSec: 1.09, roadFrom: (at) => at + 2 }),
    [{ type: "start", run: undefined, from: 3, to: 30, road: 5 }, { type: "start", run: undefined, from: 31, to: 99, road: 33 },
      { type: "keep", run: 0, from: 0, to: 0, road: undefined }]);
});

test("a stretch with no end is cut by the road alone", { todo: "AC-2" }, () => {
  // No segment count is known, so the stretch from #0 has no end (`to` -1).
  assert.deepEqual(planSmallFilm({ maxRuns: 1, firstByteWaitSec: 0.12, roadFrom: (at) => at + 2, segmentCount: 0 })
    .map((action) => ({ type: action.type, from: action.from, road: action.road })),
  [{ type: "start", from: 0, road: 2 }]);
});

// ------------------------------------------- a move made from a keep carries its road
//
// Spec requirement 1: "Every `start` and `move` action SHALL carry that road as
// `road`" (that road: the last number a start at `from` can reach, `roadFrom`
// cut at the stretch's end). The final pass of `planEncoders` turns a `keep`
// whose road reaches the next placed start into a `move` of the run to `from`
// #0..#(next start - 1); that move is a `move` action and so carries the road
// of a start at its `from`. One live run `{ from: 0, to: -1, head: 0 }` with no
// `fixedEnd`, `maxRuns` 2, windows #0..#9 and #50..#59, no segment count.

/** Plan the reproduction of a move made from a keep; the `move` actions as plain data. */
function planMoveFromKeep(roadFrom) {
  const run = { id: "r0", from: 0, to: -1, head: 0, speedX: 0, startedAt: 0 };
  const coverage = new CoverageMap({ segmentCount: 0 });
  coverage.claim(run, 0, -1);
  const actions = planEncoders({
    coverage,
    windows: [
      { from: 0, to: 9, priority: 100, withinSeconds: 0 },
      { from: 50, to: 59, priority: 100, withinSeconds: 0 }
    ],
    runs: [run],
    maxRuns: 2,
    segmentSeconds: 4,
    killCostSec: 0.07,
    firstByteWaitSec: 0.12,
    speedX: 40,
    now: NOW,
    contentionPenaltyFor: penaltyFor,
    roadFrom
  });
  return actions
    .filter((action) => action.type === "move")
    .map((action) => ({ type: action.type, from: action.from, to: action.to, road: action.road }));
}

test("a move made from a keep carries its road: +Infinity with no roadFrom, spec requirement 1", { todo: "AC-2" }, () => {
  // The move of the run to #0..#49 is priced like a start at #0: no `roadFrom`
  // is an input that is not one copied stretch, `+Infinity`.
  assert.deepEqual(planMoveFromKeep(undefined), [
    { type: "move", from: 0, to: 49, road: Number.POSITIVE_INFINITY }
  ]);
});

test("a move made from a keep carries its road: the road of a start at its `from` with roadFrom (at) => at, spec requirement 1", { todo: "AC-2" }, () => {
  // Every `move` the plan returns carries `roadFrom(from)` = `from`.
  // (A plan that keeps the run, as it may when its road reaches only #0, has no
  // such move and the loop checks nothing; the case below forces one.)
  for (const action of planMoveFromKeep((at) => at)) {
    assert.equal(action.road, action.from, `${action.type} #${action.from}..#${action.to} carries road ${action.road}`);
  }
});

test("a move made from a keep carries its road: #2 where roadFrom answers `at + 2`, spec requirement 1", { todo: "AC-2" }, () => {
  // The move to #0..#49 is priced like a start at #0, whose stretch has no end:
  // road = roadFrom(0) = 2.
  assert.deepEqual(planMoveFromKeep((at) => at + 2), [
    { type: "move", from: 0, to: 49, road: 2 }
  ]);
});
