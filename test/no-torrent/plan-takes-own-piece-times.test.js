/**
 * @file The plan of the encoders takes the times of the output's own pieces
 * (torrent-tv/meta#574, AC 5.9). It counted every piece as 4 s. The pieces of
 * a film cut at its keyframes are longer: on Home Assistant, 2026-12-30, 691
 * pieces over 01:59:54. The time at which a piece nobody makes counts as made
 * then came before that piece's deadline, the piece was never late, and the
 * plan placed no encoder.
 *
 * `planEncoders` is told where each piece begins, `startOf(index)` in seconds
 * of the film, up to the end of the last piece. `segmentSeconds` is given here
 * as the proxy gives it, 4 s, and must decide nothing beside it. The last
 * tests ask the same of the wired manager, whose outputs have timelines.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fakeProcess, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";

const NOW = 1_000_000;
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);

/** Where each piece begins, from the pieces' lengths; past the film, its end. */
function startsFrom(lengths) {
  const starts = [0];
  for (const length of lengths) starts.push(starts.at(-1) + length);
  return index => starts[Math.min(Math.max(index, 0), starts.length - 1)];
}

/** An encoder that has been working for a minute, and stands at `head`. */
const runAt = (head, speedX) => ({ from: head === 0 ? -1 : 0, to: -1, head, speedX, startedAt: NOW - 60_000 });

/**
 * The plan of one output.
 *
 * @param {object} state
 * @param {number[]} state.lengths - Seconds of the film each piece holds.
 * @param {number[]} [state.missing] - The pieces not made; absent, none is made.
 * @param {object[]} state.windows
 * @returns {string[]} The actions, as `start #425..#690`.
 */
function planned({ lengths, missing = null, windows, runs = [], ...rest }) {
  const coverage = new CoverageMap({ segmentCount: lengths.length });
  if (missing) coverage.setReady(range(0, lengths.length - 1).filter(index => !missing.includes(index)));
  for (const run of runs) coverage.claim(run, run.head, run.to);
  return planEncoders({ coverage, windows, runs, maxRuns: 1, segmentSeconds: 4, startOf: startsFrom(lengths), speedX: 1, now: NOW, ...rest })
    .map(action => `${action.type} #${action.from ?? action.run.head}..#${action.to ?? "?"}`);
}

/** Where the plan puts encoders: a start, or a running encoder moved. */
const placedAt = actions => actions.filter(action => /^(start|move) /.test(action)).map(action => Number(/#(\d+)/.exec(action)[1]));

// --------------------------------------------------------------- the field's log
//
// `encode-plan` state of the reopened film, 2026-12-30, proxy-tail.log line
// 26879: the windows as printed, three encoders allowed, a start and a stop as
// measured there, no encoder running.

const FIELD_WINDOWS = [[0, 0, 0], [1, 1, 10], [2, 2, 20], [3, 5, 31], [6, 11, 62], [12, 24, 125], [25, 48, 260], [49, 97, 510],
  [98, 196, 1020], [197, 392, 2052], [393, 690, 4093]]
  .map(([from, to, withinSeconds], index) => ({ from, to, priority: 100 - index, withinSeconds, urgent: index === 0, behind: false }));
const FIELD_PIECES = 691;
const FIELD_SECONDS = 7194;

/** The pieces' lengths as those windows state them: between two windows' first pieces lie the seconds between their times. */
const FIELD_LENGTHS = FIELD_WINDOWS.flatMap(({ from, withinSeconds }, index) => {
  const next = FIELD_WINDOWS[index + 1] ?? { from: FIELD_PIECES, withinSeconds: FIELD_SECONDS };
  return range(from, next.from - 1).map(() => (next.withinSeconds - withinSeconds) / (next.from - from));
});

/** The logged plan: a start's input reaches one piece, as an output that has measured nothing is given. */
const fieldPlan = (missing, penalty) => planned({ lengths: FIELD_LENGTHS, missing, windows: FIELD_WINDOWS, maxRuns: 3, speedX: 154.22,
  firstByteWaitSec: 7.57, killCostSec: 0.43, contentionPenaltyFor: others => others > 0 ? penalty : 1, roadFrom: at => at });

for (const penalty of [1, 1.98]) {
  test(`the field's picture, 442 of 691 pieces made, is given an encoder at #425 (a second encoder costs ${penalty}x)`, () => {
    const missing = [...range(425, 435), ...range(453, 690)];
    assert.equal(FIELD_PIECES - missing.length, 442);
    assert.equal(placedAt(fieldPlan(missing, penalty))[0], 425);
  });

  test(`the field's soundtrack, 217 of 691 pieces made, keeps its encoder at #217 (a second encoder costs ${penalty}x)`, () => {
    assert.deepEqual(fieldPlan(range(217, 690), penalty), ["start #217..#690"]);
  });
}

// ------------------------------------------------------ a piece nobody makes

test("a piece nobody makes is later than every deadline, whatever the pieces' lengths and the speeds", () => {
  const film = 100;
  const grids = { "4 s": range(1, film).map(() => 4), "10.4 s": range(1, film).map(() => 10.4), "0.5 s": range(1, film).map(() => 0.5),
    "short then long": range(1, film).map(index => index <= 90 ? 1 : 60), "long then short": range(1, film).map(index => index <= 10 ? 60 : 1) };
  const unplaced = [];
  for (const [grid, lengths] of Object.entries(grids)) {
    const seconds = lengths.reduce((sum, length) => sum + length, 0);
    // The last three pieces are missing, so a start of one piece leaves two that nobody makes. They are due when
    // the viewer at the start reaches them, and later than that.
    for (const within of [0, seconds, 10 * seconds]) {
      for (const speedX of [0.57, 1, 154.22]) {
        for (const [road, roadFrom] of [["one piece", at => at], ["the film's end", () => Number.POSITIVE_INFINITY]]) {
          const starts = placedAt(planned({ lengths, missing: range(film - 3, film - 1), speedX, roadFrom, firstByteWaitSec: 1, killCostSec: 0.3,
            windows: [{ from: 0, to: film - 1, priority: 100, withinSeconds: within, behind: false }] }));
          if (starts[0] !== film - 3) unplaced.push(`${grid}, stated ${within} s ahead, ${speedX}x, road to ${road}`);
        }
      }
    }
  }
  assert.deepEqual(unplaced, [], "every one of these pieces is given an encoder");
});

// --------------------------------- each time the plan computes, pieces of unequal length

test("an encoder reaches a piece after the film between them, not after a count of pieces", () => {
  // #0..#9 hold 20 s each: at 1x the encoder at #0 needs 200 s to get past them, and #10 is due in 60 s.
  assert.deepEqual(placedAt(planned({ lengths: range(0, 99).map(index => index < 10 ? 20 : 1), runs: [runAt(0, 1)], maxRuns: 2,
    windows: [{ from: 10, to: 10, priority: 100, withinSeconds: 60, behind: false }] })), [10]);
  // #0..#9 hold 1 s each: it is there after 11 s, and #10 is due in 30 s.
  assert.deepEqual(placedAt(planned({ lengths: range(0, 99).map(index => index < 11 ? 1 : 20), runs: [runAt(0, 1)], maxRuns: 2,
    windows: [{ from: 10, to: 10, priority: 100, withinSeconds: 30, behind: false }] })), []);
});

test("a piece is due when the film before it has been watched, not after a count of pieces", () => {
  // Watched from #0: #0..#4 hold 20 s each and are made, #5..#10 hold 1 s. The encoder at #5, at 0.1x, makes #10 in 60 s;
  // the viewer is there after 105 s.
  const lengths = range(0, 10).map(index => index < 5 ? 20 : 1);
  const state = { lengths, missing: range(5, 10), runs: [runAt(5, 0.1)], maxRuns: 2 };
  assert.deepEqual(placedAt(planned({ ...state, windows: [{ from: 0, to: 10, priority: 100, withinSeconds: 0, behind: false }] })), []);
  // Watched from #4, whose 20 s end 40 s before the encoder makes #10: it is late.
  assert.notDeepEqual(placedAt(planned({ ...state, windows: [{ from: 4, to: 10, priority: 100, withinSeconds: 0, behind: false }] })), []);
});

test("made film is fetched again at the price of its seconds, not of a count of pieces", () => {
  // The encoder at #0 is fast; #1..#9 are made and hold 40 s each, and a second of film costs a second to fetch again.
  // #10 is due in 100 s; 360 s of made film lie before it.
  const long = { lengths: range(0, 99).map(index => index > 0 && index < 10 ? 40 : 1), missing: [0, ...range(10, 99)], runs: [runAt(0, 100)],
    maxRuns: 2, refetchSecPerFilmSecond: 1, windows: [{ from: 10, to: 10, priority: 100, withinSeconds: 100, behind: false }] };
  assert.deepEqual(placedAt(planned(long)), [10]);
  // The same pieces at 0.5 s each: 4.5 s of made film, and #10 is due in 20 s.
  assert.deepEqual(placedAt(planned({ ...long, lengths: range(0, 99).map(index => index > 0 && index < 10 ? 0.5 : 40),
    windows: [{ from: 10, to: 10, priority: 100, withinSeconds: 20, behind: false }] })), []);
});

test("two encoders share a stretch by its film, not by its number of pieces", () => {
  // #0..#49 hold 2 s each and #50..#99 18 s each: the 1000 s are halved inside #72.
  const lengths = range(0, 99).map(index => index < 50 ? 2 : 18);
  const [first, second, ...others] = placedAt(planned({ lengths, maxRuns: 2, speedX: 4, firstByteWaitSec: 0.9,
    windows: [{ from: 0, to: 99, priority: 100, withinSeconds: 0, behind: false }] }));
  assert.deepEqual([first, others], [0, []]);
  const at = startsFrom(lengths);
  assert.ok(Math.abs(at(second) - (at(100) - at(second))) <= 2 * 18, `the second begins at #${second}, ${at(second)} s into 1000 s`);
});

// ------------------------------------------- whole decisions, each over its times

/**
 * Plans as they come out, for states in which a time taken from the wrong piece, a count of pieces or a nominal
 * length changes what is decided. `road` is how far a start's input reaches: the film's end, or so many pieces
 * past the start.
 */
const DECISIONS = [
  ["a start, its wait and a kept encoder counted over pieces of 1 s and 20 s", "start 0..0 | start 3..5 | keep 0:1..2", {
    lengths: [1, 20, 1, 20, 1, 1], ready: [],
    windows: [[0, 5, 20]],
    runs: [{ head: 1, speedX: 4, ageSec: 0.5, from: 0, to: 2, fixedEnd: true }],
    maxRuns: 3, speedX: 1, firstByteWaitSec: 5, killCostSec: 0,
    refetchSecPerFilmSecond: 0.25, secondCosts: 2, road: Infinity }],
  // The viewer is at #3. The encoder closes #4 to #6 sooner than one started among them would.
  ["a second encoder is not bought where the one on the stretch gets there, its pieces unequal", "start 3..3 | keep 0:4..6", {
    lengths: [10, 1, 1, 1, 10, 1, 10, 10], ready: [0, 2],
    windows: [[3, 7, 0]],
    runs: [{ head: 4, speedX: 2, ageSec: 22, from: 0, to: 6, fixedEnd: true }],
    maxRuns: 3, speedX: 1, firstByteWaitSec: 20, killCostSec: 0,
    refetchSecPerFilmSecond: 1, secondCosts: 2, road: 2 }],
  // At a quarter of that speed #6 would come 40 s after #5. Played on, the viewer waits 40 s in all; with #4 to #6 left to one, 61 s.
  ["a stretch is shared where the one on it would be late, its pieces unequal", "move 0:4..5 | start 3..3 | start 6..7", {
    lengths: [10, 1, 1, 1, 10, 1, 10, 10], ready: [0, 2],
    windows: [[3, 7, 0]],
    runs: [{ head: 4, speedX: 0.5, ageSec: 26.5, from: 0, to: 6, fixedEnd: true }],
    maxRuns: 3, speedX: 1, firstByteWaitSec: 20, killCostSec: 0,
    refetchSecPerFilmSecond: 1, secondCosts: 2, road: 2 }],
  ["an encoder standing before made film is stopped for one placed past it", "stop 0:.. | start 1..2", {
    lengths: [10, 10, 10], ready: [0],
    windows: [[1, 2, 20]],
    runs: [{ head: 0, speedX: 1, ageSec: 2, from: 0 }],
    maxRuns: 3, speedX: 1, firstByteWaitSec: 5, killCostSec: 1,
    refetchSecPerFilmSecond: 0.25, secondCosts: 1, road: Infinity }],
  // The viewer is in #6, which is made, and #7 is due in 4 s. Moved to #7 the encoder owes 1 s for its end and 10 s for the piece;
  // left on #6 it makes 4 s of film again and fetches it again, 1 s each, and then the same piece. #4 is wanted in 1000 s, and a
  // second encoder would slow #7.
  ["a moved encoder owes the piece it moves to, less than the made film before it", "move 0:7..9", {
    lengths: [4, 4, 4, 40, 4, 4, 4, 40, 40, 40], ready: [2, 6],
    windows: [[6, 9, 0], [4, 5, 1000], [1, 3, null]],
    runs: [{ head: 6, speedX: 4, ageSec: 0.5, from: 6 }],
    maxRuns: 3, speedX: 128, firstByteWaitSec: 5, killCostSec: 1,
    refetchSecPerFilmSecond: 0.25, secondCosts: 2, road: 0 }],
  ["the widest stretch to share is the one with the most film", "start 2..4 | start 6..7 | start 8..8", {
    lengths: [18, 18, 2, 2, 2, 18, 2, 2, 18], ready: [0, 1, 5],
    windows: [[0, 3, 60], [4, 8, 1000]],
    runs: [],
    maxRuns: 3, speedX: 0.5, firstByteWaitSec: 20, killCostSec: 0,
    refetchSecPerFilmSecond: 0.25, secondCosts: 1, road: 2 }],
  ["made film passed over is paid for by its seconds", "move 0:2..2", {
    lengths: [40, 40, 40], ready: [1],
    windows: [[1, 2, 0]],
    runs: [{ head: 1, speedX: 4, ageSec: 2, from: 0 }],
    maxRuns: 1, speedX: 1, firstByteWaitSec: 20, killCostSec: 5,
    refetchSecPerFilmSecond: 0.25, secondCosts: 2, road: 2 }],
  ["where two claims of the map tie, what is fetched again decides over seconds", "move 0:2..5", {
    lengths: [4, 40, 4, 4, 40, 40, 4, 40], ready: [1, 6, 7],
    windows: [[2, 7, null]],
    runs: [{ head: 7, speedX: 4, ageSec: 60, from: 7 }],
    maxRuns: 2, speedX: 0, firstByteWaitSec: 1, killCostSec: 0,
    refetchSecPerFilmSecond: 0.25, secondCosts: 2, road: 0 }],
  ["a piece nobody reaches is later than a slow encoder reaches it, over pieces of 20 s", "start 0..0", {
    lengths: [20, 20, 20], ready: [1],
    windows: [[0, 2, 0]],
    runs: [],
    maxRuns: 1, speedX: 0.125, firstByteWaitSec: 20, killCostSec: 5,
    refetchSecPerFilmSecond: 0.25, secondCosts: 1, road: Infinity }],
  // The one at #1 has made nothing and its first piece is due by now; the viewer at #0 is stopped 2.5 s whatever becomes of
  // it. Moved to #2 it was thrown away, and #1 came after 5 s instead of at once (torrent-tv/meta#574).
  ["an encoder about to make the next piece is not taken past it for the end of the stretch", "start 0..0 | keep 0:1..1", {
    lengths: [10, 10, 4], ready: [],
    windows: [[0, 2, 0]],
    runs: [{ head: 1, speedX: 4, ageSec: 2, from: 1, to: 1, fixedEnd: true }],
    maxRuns: 2, speedX: 0, firstByteWaitSec: 1, killCostSec: 1,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 2 }],
  ["a second encoder begins no further than the end of the stretch", "start 0..0 | start 2..2 | keep 0:1..1", {
    lengths: [10, 10, 4], ready: [],
    windows: [[0, 2, 0]],
    runs: [{ head: 1, speedX: 4, ageSec: 2, from: 1, to: 1, fixedEnd: true }],
    maxRuns: 3, speedX: 0, firstByteWaitSec: 1, killCostSec: 1,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 2 }],
  ["an encoder behind the wanted film is left, the film from it being counted", "keep 0:1..-1", {
    lengths: [1, 20, 1, 1], ready: [],
    windows: [[2, 3, null]],
    runs: [{ head: 1, speedX: 0.5, ageSec: 2, from: 0 }],
    maxRuns: 2, speedX: 4, firstByteWaitSec: 1, killCostSec: 0,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 0 }],
  // Only #2 is missing. The second encoder is on it and closes it in 0.25 s; the first would be started anew for it, 20 s.
  ["of two encoders the one on the only missing piece stays", "stop 0:.. | keep 1:2..3", {
    lengths: [10, 2, 1, 2, 1], ready: [0, 1, 3, 4],
    windows: [[0, 2, 20], [3, 4, 60]],
    runs: [{ head: 1, speedX: 4, ageSec: 2, from: 0, to: 2, fixedEnd: true }, { head: 2, speedX: 0.5, ageSec: 0.5, from: 0, to: 3, fixedEnd: true }],
    maxRuns: 1, speedX: 128, firstByteWaitSec: 20, killCostSec: 0,
    refetchSecPerFilmSecond: 1, secondCosts: 1, road: Infinity }],
  // #0 to #2 and #4 to #6 are 30 s each. Played on, the viewer waits 285 s in all; with one encoder at #0 and one at #6, 425 s.
  ["of two stretches of equal film the earlier is shared", "start 0..1 | start 2..2", {
    lengths: [10, 10, 10, 10, 10, 10, 10, 10, 10], ready: [3],
    windows: [[0, 5, 5], [6, 8, 1000]],
    runs: [],
    maxRuns: 3, speedX: 0.1, firstByteWaitSec: 5, killCostSec: 0,
    refetchSecPerFilmSecond: 0, secondCosts: 1.5, road: 2 }],
  ["the film's times are not rounded to whole seconds", "start 0..1 | start 2..2", {
    lengths: [40, 0.5, 0.5], ready: [],
    windows: [[0, 2, 200]],
    runs: [],
    maxRuns: 3, speedX: 1, firstByteWaitSec: 20, killCostSec: 0,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: Infinity }],
  ["equal pieces of 10.4 s are equal film", "start 0..2", {
    lengths: [10.4, 10.4, 10.4], ready: [],
    windows: [[0, 2, 60]],
    runs: [],
    maxRuns: 2, speedX: 0.57, firstByteWaitSec: 0, killCostSec: 0.4,
    refetchSecPerFilmSecond: 0, secondCosts: 1.5, road: Infinity }],
  // #3 is due after 5 s and the 41 s of film before it. The input ends at #2, 20.4 s from now, and one started then has #3 in time.
  ["the piece past an input's end is due after the seconds of the film before it", "start 0..3", {
    lengths: [20, 20, 1, 20], ready: [],
    windows: [[0, 3, 5]],
    runs: [],
    maxRuns: 2, speedX: 128, firstByteWaitSec: 20, killCostSec: 1,
    refetchSecPerFilmSecond: 0, secondCosts: 2, road: 2 }],
  // The same with 3 s before it: #3 is due in 8 s, and one started when the input ends has it after 40 s.
  ["the piece past an input's end gets its own encoder where the film before it is short", "start 0..2 | start 3..3", {
    lengths: [1, 1, 1, 20], ready: [],
    windows: [[0, 3, 5]],
    runs: [],
    maxRuns: 2, speedX: 128, firstByteWaitSec: 20, killCostSec: 1,
    refetchSecPerFilmSecond: 0, secondCosts: 2, road: 2 }],
  ["never-made is above the longest wanted piece, the last one", "start 0..0 | start 1..2", {
    lengths: [1, 1, 20], ready: [],
    windows: [[0, 0, 0], [1, 2, 200]],
    runs: [],
    maxRuns: 2, speedX: 0.5, firstByteWaitSec: 0, killCostSec: 5,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 0 }],
  ["never-made counts the film up to the end of the last wanted piece", "start 0..0 | start 1..2", {
    lengths: [40, 4, 40, 40], ready: [3],
    windows: [[0, 0, 60], [1, 3, 1000]],
    runs: [],
    maxRuns: 3, speedX: 0.125, firstByteWaitSec: 0, killCostSec: 5,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 0 }],
  ["never-made is later than the deadline of the last wanted piece too", "start 1..1 | start 6..8", {
    lengths: [20, 4, 4, 2, 10, 4, 1, 4, 1], ready: [2, 3, 4, 5],
    windows: [[1, 3, 20], [4, 8, 1000]],
    runs: [],
    maxRuns: 2, speedX: 0.125, firstByteWaitSec: 0, killCostSec: 5,
    refetchSecPerFilmSecond: 0, secondCosts: 1, road: 0 }],
];

for (const [name, expected, state] of DECISIONS) {
  test(name, () => {
    const { lengths, ready, windows, road, secondCosts, ...rest } = state;
    const coverage = new CoverageMap({ segmentCount: lengths.length });
    coverage.setReady(ready);
    const runs = state.runs.map(({ ageSec, ...run }) => ({ from: 0, to: -1, fixedEnd: false, ...run, startedAt: NOW - ageSec * 1000 }));
    for (const run of runs) coverage.claim(run, run.head, run.to >= 0 ? run.to : Number.POSITIVE_INFINITY);
    const actions = planEncoders({ ...rest, coverage, runs, startOf: startsFrom(lengths), now: NOW,
      windows: windows.map(([from, to, withinSeconds], index) => ({ from, to, priority: 100 - index, withinSeconds })),
      contentionPenaltyFor: others => others > 0 ? secondCosts : 1, roadFrom: at => at + road });
    assert.equal(actions.map(action => `${action.type} ${action.run ? `${runs.indexOf(action.run)}:` : ""}${action.from ?? ""}..${action.to ?? ""}`)
      .join(" | "), expected);
  });
}

// ------------------------------------------------------------- the wired manager

const KEY = "own-piece-times:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const SOUND = "own-piece-times:fmt=fmp4:grid=kf@0:audio-only:a=0/1/copy";

/** A manager with an output for each key, all cut at the same `lengths`. */
function wired(t, lengths, keys = [KEY]) {
  const { manager, cleanup } = managerWithOwnStore({ encodeInputs: null });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const starts = startsFrom(lengths);
  const boundaries = lengths.length === 0 ? [] : range(0, lengths.length).map(starts);
  const outputs = keys.map((key, index) => outputOn(manager, { id: `574000000000000${index}`, key, audioOnly: key === SOUND,
    timeline: new Timeline({ boundaries, cutGrid: "keyframe" }), segmentCount: lengths.length }));
  return { manager, outputs, orchestrator: manager.encodeOrchestrator };
}

test("the speed an encoder's deadlines ask for is counted over its own pieces", t => {
  // #0 holds 1 s and the rest 10 s. The viewer is at #0 in 8 s, so #1 is due in 9 s: 10 s of film in 9 s.
  const { orchestrator, outputs: [output] } = wired(t, [1, ...range(1, 9).map(() => 10)]);
  orchestrator.setSegmentCount(KEY, 10);
  orchestrator.notePriorityMap(KEY, [{ from: 0, to: 9, priority: 100, withinSeconds: 8, urgent: true, behind: false }]);
  const run = startRunOn(output, { from: 1, to: 5, producing: false });
  orchestrator.adopt(KEY, run);
  for (const second of [1, 2, 3]) orchestrator.noteRunSeconds(new Map([[run.process.pid, { cores: 2, speed: 0.9 }]]), second * 1000);
  const short = orchestrator.processorShortfall();
  assert.ok(short, "0.9x is less than its deadlines ask for");
  assert.ok(Math.abs(short.need - 10 / 9) < 1e-9, `it needs ${short.need}x`);
});

test("the film an encoder has left to make is counted over its own pieces", t => {
  // One piece of 10 s left, at 0.15 of a core for a second of film: 1.5 CPU-s, more than the leader's scatter of 1 core.
  // The piece after it holds 1 s.
  const { manager, orchestrator, outputs: [picture, sound] } = wired(t, range(0, 9).map(index => index === 6 ? 1 : 10), [KEY, SOUND]);
  manager.processor.freeCores = () => 0;
  manager.processor.otherCores = () => 0;
  orchestrator.setSegmentCount(KEY, 10);
  orchestrator.setSegmentCount(SOUND, 10);
  orchestrator.notePriorityMap(SOUND, [{ from: 0, to: 9, priority: 90, withinSeconds: 60, urgent: false, behind: false }]);
  const less = startRunOn(sound, { from: 5, to: 5, producing: false, process: fakeProcess({ pid: 22 }) });
  orchestrator.adopt(SOUND, less);
  for (const second of [1, 2, 3]) orchestrator.noteRunSeconds(new Map([[22, { cores: 0.15, speed: 1 }]]), second * 1000);
  orchestrator.notePriorityMap(KEY, [{ from: 0, to: 9, priority: 100, withinSeconds: 0, urgent: true, behind: false }]);
  const leader = startRunOn(picture, { from: 1, to: 5, producing: false, process: fakeProcess({ pid: 11 }) });
  orchestrator.adopt(KEY, leader);
  [2, 3, 4].forEach((cores, index) => orchestrator.noteRunSeconds(new Map([[11, { cores, speed: 0.5 }]]), (4 + index) * 1000));
  assert.equal(less.isSuspended, true, "it stays paused behind the leader");
});

test("the manager's plan counts the film over the output's own pieces", t => {
  // #0..#9 hold 20 s: at 1x the encoder at #0 needs 200 s to get past them, and #10 is due in 60 s.
  const { orchestrator, outputs: [output] } = wired(t, range(0, 19).map(index => index < 10 ? 20 : 1));
  const starts = [];
  orchestrator.maxRunsFor = () => 2;
  orchestrator.startingSpeedFor = () => 1;
  orchestrator.makeRun = ({ from }) => { starts.push(from); return { refused: "stated by the check" }; };
  orchestrator.setSegmentCount(KEY, 20);
  orchestrator.notePriorityMap(KEY, [{ from: 10, to: 10, priority: 100, withinSeconds: 60, urgent: false, behind: false }]);
  orchestrator.adopt(KEY, startRunOn(output, { from: 0, to: 19, producing: false }));
  orchestrator.reconcile();
  assert.equal(starts[0], 10);
});

test("an output cut into no pieces yet is stated no deadline, and the plan places nothing on it", async t => {
  const { manager, orchestrator, outputs: [output] } = wired(t, []);
  manager.viewers.of(output, "viewer").moveTo(0, Date.now());
  manager.encodeRuns.planEncodersNow();
  assert.deepEqual(orchestrator.wantedSegmentsOn(KEY), []);
  assert.deepEqual(orchestrator.runsOn(KEY), []);
});
