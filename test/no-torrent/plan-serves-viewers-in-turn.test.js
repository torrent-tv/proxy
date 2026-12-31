/**
 * @file Viewers who wait at different places of one output, with fewer
 * encoders allowed than places (torrent-tv/meta#574, AC 5.12). The plan placed
 * no encoder at all, or started one and stopped it before its first piece, by
 * turns, and nobody got a piece.
 *
 * Asked here by its result: every piece a viewer comes to is made, a viewer's
 * wait is bounded, no encoder is stopped before its first piece unless a
 * viewer has moved or a more urgent piece has come to be waited for, and of
 * encoders that cover each other one stays.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";
import { ALLOWANCE_SECONDS, FIRST_BYTE_WAIT_SEC, KILL_COST_SEC, PLAN_SECONDS, SHARED_PENALTY, playOver } from "./support/plan-over-time.js";

const NOW = 1_000_000;
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);
const penaltyFor = others => others > 0 ? SHARED_PENALTY : 1;

// ------------------------------------------------------------------ one plan
//
// 61 pieces of 10 s, one encoder allowed. One viewer has watched to #24 and
// waits for #25, the other for #30: both pieces have the highest rank and the
// same time.

const PIECES = 61;
const PIECE_SECONDS = 10;
const TWO_WAIT = [[24, 25, 100, 0], [26, 27, 99, 11], [28, 28, 98, 31], [29, 30, 100, 0], [31, 32, 99, 10], [33, 35, 98, 30],
  [36, 41, 97, 60], [42, 54, 96, 120], [55, 60, 95, 250]]
  .map(([from, to, priority, withinSeconds]) => ({ from, to, priority, withinSeconds, behind: false }));
const MADE = [...range(0, 24), 29];

function plan({ made = MADE, runs = [], windows = TWO_WAIT, road = 4, ...rest }) {
  const coverage = new CoverageMap({ segmentCount: PIECES });
  coverage.setReady(made);
  for (const run of runs) coverage.claim(run, run.head, run.to);
  return planEncoders({ coverage, windows, runs, maxRuns: 1, startOf: index => Math.min(index, PIECES) * PIECE_SECONDS, speedX: 1.6,
    firstByteWaitSec: FIRST_BYTE_WAIT_SEC, killCostSec: KILL_COST_SEC, now: NOW, contentionPenaltyFor: penaltyFor,
    roadFrom: at => Math.min(PIECES - 1, at + road - 1), ...rest });
}

const said = actions => actions.map(({ type, from, run }) => `${type} #${from ?? run.head}`);

/** What the host may have measured: the speed, and a start to its first piece. */
const HOSTS = [1, 1.2, 1.6, 2.5, 4, 12, 154.22].flatMap(speedX => [1, 5, 6.89].map(firstByteWaitSec => ({ speedX, firstByteWaitSec })));

test("of two viewers who wait alike the one earlier in the film is served first", () => {
  for (const road of [1, 2, 4]) {
    for (const host of HOSTS) assert.deepEqual(said(plan({ road, ...host })), ["start #25"], JSON.stringify({ road, ...host }));
  }
});

test("the one who still waits is served when the first has their pieces", () => {
  const windows = TWO_WAIT.map(span => span.from === 24 ? { ...span, from: 25 } : span);
  for (const road of [1, 2, 4]) {
    for (const host of HOSTS) {
      const actions = plan({ road, windows, made: [...MADE, ...range(25, 25 + road - 1)], ...host });
      assert.deepEqual(said(actions), ["start #30"], JSON.stringify({ road, ...host }));
    }
  }
});

test("an encoder that has made nothing yet is left to make its first piece, at either viewer", () => {
  for (const from of [25, 30]) {
    for (const road of [1, 2, 4]) {
      for (const host of HOSTS) {
        for (const age of [0, 0.5, host.firstByteWaitSec]) {
          const run = { from, to: from + road - 1, head: from, speedX: 0, startedAt: NOW - age * 1000, fixedEnd: true };
          assert.deepEqual(said(plan({ road, runs: [run], ...host })), [`keep #${from}`], JSON.stringify({ road, age, ...host }));
        }
      }
    }
  }
});

test("of encoders that cover each other one stays", () => {
  // Both stand on made film and go to the film's end; nothing is made from #3.
  const windows = [{ from: 0, to: PIECES - 1, priority: 100, withinSeconds: 0, behind: false }];
  for (const heads of [[0, 1], [0, 2], [1, 2], [0, 1, 2]]) {
    for (const speedX of [0, 1, 100]) {
      for (const [to, fixedEnd] of [[PIECES - 1, true], [-1, false]]) {
        const runs = heads.map(head => ({ from: speedX > 0 ? head - 1 : head, to, head, speedX, startedAt: NOW - 60_000, fixedEnd }));
        const actions = plan({ made: range(0, 2), windows, runs, maxRuns: heads.length });
        const left = actions.filter(({ type }) => type !== "stop").map(({ from, to: end }) => ({ from, end }));
        const name = `${heads} at ${speedX}x: ${said(actions)}`;
        assert.ok(left.some(({ from, end }) => from <= 3 && (end < from || end >= 3)), `somebody goes on to #3; ${name}`);
        assert.equal(left.length, 1, `and one is enough; ${name}`);
      }
    }
  }
});

/** An encoder that has worked for a minute since `from` and stands at `head`; `to` -1 goes to the film's end. */
const working = (from, head, to = -1) => ({ from, head, to, speedX: head > from ? 1.6 : 0, startedAt: NOW - 60_000, fixedEnd: to >= from });
/** Windows as `[from, to, priority, withinSeconds]`. */
const wanted = spans => spans.map(([from, to, priority, withinSeconds]) => ({ from, to, priority, withinSeconds, behind: withinSeconds === null }));

test("an encoder's turn lasts to the end of its input, or for as much film as is urgent there", () => {
  // #25 and #30 are waited for alike. Urgent at the second viewer are #29 and #30, 20 s.
  assert.deepEqual(said(plan({ made: [...range(0, 24), ...range(27, 29)], runs: [working(27, 30, 33)] })), ["keep #30"],
    "30 s are made, and the input ends at #33: the other viewer is next then");
  assert.deepEqual(said(plan({ road: Infinity, runs: [working(29, 30)] })), ["keep #30"], "10 s of the 20 s are made");
  assert.deepEqual(said(plan({ made: [...MADE, 28], road: Infinity, runs: [working(28, 30)] })), ["move #25"],
    "20 s are made, and nothing else would end the turn");
});

test("a turn is not cut short by a piece of the same rank needed a little sooner", () => {
  // The second viewer is 5 s further from theirs: #30 is needed in 15 s, #25 in 10 s.
  const windows = TWO_WAIT.map(span => span.from === 29 ? { ...span, withinSeconds: 5 } : span);
  assert.deepEqual(said(plan({ windows })), ["start #25"]);
  assert.deepEqual(said(plan({ windows, runs: [working(29, 30, 32)] })), ["keep #30"]);
});

test("a viewer who is stopped comes before a turn at a piece that is far off", () => {
  // One viewer waits for #10. The other is at #25 and has film up to #30, which is needed in 40 s.
  const windows = wanted([[10, 11, 100, 0], [12, 13, 99, 10], [14, 24, 98, 30], [25, 26, 100, 0], [27, 28, 99, 10], [29, 40, 98, 30]]);
  const made = [...range(0, 9), ...range(25, 29)];
  assert.deepEqual(said(plan({ made, windows, runs: [working(29, 30, 32)] })), ["move #10"]);
  assert.deepEqual(said(plan({ made, windows, speedX: 0, runs: [{ ...working(29, 30, 32), speedX: 0 }] })), ["move #10"], "no speed is known");
});

test("an encoder on its way to a viewer serves them where another put there would come no sooner", () => {
  // At 1x the encoder makes #28 in 10 s, for the viewer at #27, and #30 in 30 s, for the other one. Put at #30 after
  // #28, an encoder has #30 in 10 + 0.3 s and its start: the measured first piece, and no less than the piece's 10 s.
  const windows = wanted([[27, 28, 100, 0], [29, 29, 99, 20], [30, 31, 100, 0], [32, 33, 99, 20], [34, 60, 98, 40]]);
  const state = { made: range(0, 27), windows, runs: [{ ...working(26, 28), speedX: 1 }], speedX: 1, maxRuns: 2, road: Infinity };
  assert.deepEqual(said(plan({ ...state, firstByteWaitSec: 35 })), ["keep #28"], "45.3 s");
  assert.deepEqual(said(plan({ ...state, firstByteWaitSec: 22 })), ["keep #28"], "32.3 s");
  assert.deepEqual(said(plan({ ...state, firstByteWaitSec: 5 })), ["move #28", "start #30"], "20.3 s: one is put there");
  // Nobody waits for #28, whose first piece is due by now. #29 comes in 10 s either way, and left alone nothing is lost.
  assert.deepEqual(said(plan({ made: range(0, 27), windows: wanted([[0, 28, 1, null], [29, 30, 100, 0], [31, 60, 99, 20]]),
    runs: [working(28, 28)], speedX: 1, killCostSec: 0, road: Infinity })), ["keep #28"]);
});

test("what two viewers wait is added up, not counted once for both", () => {
  // At 1.6x the encoder at #25 has it in 6.25 s and #27 in 18.75 s, and a viewer is stopped at each: 25 s. A second one
  // would have #27 in 18.1 s and make #25 take 9.4 s: 27.5 s.
  const windows = wanted([[25, 25, 100, 0], [26, 26, 99, 10], [27, 28, 100, 0], [29, 60, 99, 20]]);
  assert.deepEqual(said(plan({ made: range(0, 24), windows, runs: [working(24, 25)], maxRuns: 2, road: Infinity, firstByteWaitSec: 15,
    contentionPenaltyFor: others => others > 0 ? 1.5 : 1 })), ["keep #25"]);
});

// The waits named below are what the viewers have in all when the state is played on, from this plan and from the other one.

test("an encoder is started where it shortens the other viewer's wait, though the longer wait stays as it is", () => {
  // One viewer is at #6, the other at #9; #1 to #4 are made. With one encoder for #5 to #7 they wait 52 s in all, with a third 40 s.
  const windows = wanted([[0, 4, 1, null], [5, 6, 100, 0], [7, 7, 99, 10], [8, 9, 100, 0], [10, 11, 99, 10]]);
  assert.deepEqual(said(plan({ made: range(1, 4), windows, maxRuns: 3 })), ["start #5", "start #6", "start #8"]);
});

test("what one viewer waits does not excuse the pieces of the next", () => {
  // The viewer at #0 waits longest for #1. The one at #6 gets two encoders, 29 s in all; with the third at #2 it is 39 s.
  const windows = wanted([[0, 0, 100, 0], [1, 2, 99, 10], [3, 4, 98, 30], [5, 6, 100, 0], [7, 8, 99, 10], [9, 11, 98, 30]]);
  assert.deepEqual(said(plan({ made: [8], windows, maxRuns: 3, road: 2 })), ["start #0", "start #5", "start #6"]);
});

test("one encoder that comes to the second viewer no later than another put there after it serves both", () => {
  // The viewers are at #8 and at #11, and #7 and #8 are made. One encoder at #9 keeps them 19 s; beside a second one it is 27 s.
  const windows = wanted([[0, 6, 1, null], [7, 8, 100, 0], [9, 9, 99, 10], [10, 11, 100, 0]]);
  assert.deepEqual(said(plan({ made: [7, 8], windows, maxRuns: 2, road: Infinity })), ["start #9"]);
});

test("an encoder that has made nothing yet stays for a piece its new road would not reach", () => {
  // The viewer is at #56, whose encoder has made 4 s of it, and the film ends with #60. From #57 an input of two pieces ends at #58, and #60 would be
  // begun anew: 12 s of waiting, not 6 s.
  const windows = wanted([[0, 54, 1, null], [55, 56, 100, 0], [57, 58, 99, 10], [59, 60, 98, 30]]);
  assert.deepEqual(said(plan({ made: range(0, 55), windows, maxRuns: 2, road: 2,
    runs: [{ ...working(54, 56, 56), startedAt: NOW - 30_000 }, { ...working(60, 60, 60), startedAt: NOW - 6000 }] })),
    ["keep #56", "keep #60"]);
});

test("a moved encoder reaches as far as its new input, and the one after it stays", () => {
  // The viewers are at #53 and #56, and the film ends with #60. An encoder has worked on #56 for 6 s. Begun anew at #58 it leaves #56 to
  // the one before it, and they wait 53 s in all, not 33 s.
  const windows = wanted([[0, 51, 1, null], [52, 53, 100, 0], [54, 54, 99, 10], [55, 56, 100, 0], [57, 58, 99, 10], [59, 60, 98, 30]]);
  const runs = [{ ...working(59, 59, 60), startedAt: NOW }, { ...working(54, 54, 57), startedAt: NOW - 6000 }, { ...working(56, 56, 59), startedAt: NOW - 6000 }];
  assert.deepEqual(said(plan({ made: range(0, 48), windows, maxRuns: 3, runs })), ["move #52", "move #55", "keep #56"]);
});

test("an encoder that has made nothing yet does not leave a viewer's piece for one before it", () => {
  // Both viewers are where their film is made or in the making; #4 is needed in 10 s.
  const windows = wanted([[0, 1, 1, null], [2, 3, 100, 0], [4, 4, 99, 10], [5, 6, 100, 0], [7, 8, 99, 10], [9, 11, 98, 30]]);
  assert.deepEqual(said(plan({ made: [1, 2, 3], windows, road: 2, runs: [{ ...working(5, 5, 6), startedAt: NOW - 6000 }] })), ["keep #5"]);
});

test("an encoder that goes to the film's end gets an end where the other viewer waits, and still makes its first piece", () => {
  // The viewers are at #57 and #59, and the film ends with #60. The encoder on #57 is 6 s old; ended at #58, with one started at #56 and one
  // at #59, it leaves them 30 s of waiting in all. Taken back to #56 instead it leaves them 40 s.
  const windows = wanted([[0, 55, 1, null], [56, 59, 100, 0], [60, 60, 99, 10]]);
  // It is so whether no end is stated for it or it was ordered to work to #60.
  for (const stated of [{}, { to: 60, fixedEnd: false }]) {
    const actions = plan({ made: range(0, 48), windows, maxRuns: 3, road: Infinity, runs: [{ ...working(57, 57), ...stated, startedAt: NOW - 6000 }] });
    assert.deepEqual(said(actions).sort(), ["move #57", "start #56", "start #59"], JSON.stringify(stated));
  }
});

test("an encoder started before the piece a viewer waits for leaves the one beside it alone", () => {
  // The viewer is at #8, whose encoder is 6 s old, and #7 is wanted beside it. Taken back to #7 it makes them wait 13 s, not 1 s.
  const windows = wanted([[0, 6, 1, null], [7, 8, 100, 0], [9, 10, 99, 10], [11, 60, 98, 30]]);
  const actions = plan({ made: range(1, 4), windows, maxRuns: 2, road: 2, runs: [{ ...working(8, 8, 9), startedAt: NOW - 6000 }] });
  assert.deepEqual(said(actions).sort(), ["keep #8", "start #7"]);
});

test("in a film whose number of pieces is not known a road past the wanted film is counted by its seconds", () => {
  // The viewer waits for #1, whose encoder opens its input for 24 s. The other is about to finish #3, and nobody wants what it makes. A piece
  // takes 12 s beside another: with a road to #4 it is done before the first has begun, with one to #6 it slows it.
  for (const [end, expected] of [[4, ["keep #1", "keep #3"]], [6, ["keep #1", "stop #3"]]]) {
    const runs = [{ ...working(1, 1, 1), startedAt: NOW }, { ...working(2, 3, end), startedAt: NOW - 60_000 }];
    const coverage = new CoverageMap({ segmentCount: 0 });
    coverage.setReady([0, 2]);
    for (const run of runs) coverage.claim(run, run.head, run.to);
    assert.deepEqual(said(plan({ coverage, windows: wanted([[1, 1, 100, 0]]), maxRuns: 2, runs, firstByteWaitSec: 30 })).sort(), expected, `to #${end}`);
  }
});

test("an encoder that has made nothing yet leaves for a viewer who is stopped", () => {
  assert.deepEqual(said(plan({ runs: [{ ...working(40, 40, 43), startedAt: NOW }] })), ["move #25"], "nobody needs #40 yet");
  const windows = wanted([[0, 29, 1, null], [30, 31, 100, 0], [32, 60, 99, 20]]);
  assert.deepEqual(said(plan({ made: [], windows, road: 10, runs: [{ ...working(27, 27, 36), startedAt: NOW }] })), ["move #30"],
    "nobody waits for #27, and #30 would come after three pieces");
});

test("what an encoder that has made nothing yet leaves for is more urgent than its own piece, by rank and then by time", () => {
  const fresh = (...places) => places.map(at => ({ ...working(at, at, at), startedAt: NOW }));
  const moves = actions => actions.map(({ type, run, from }) => `${type} #${run.head}${type === "move" ? ` to #${from}` : ""}`).sort();
  // #25, #30 and #31 are all needed in 10 s, and #31 ranks below the two the viewers wait for.
  assert.deepEqual(moves(plan({ road: 1, maxRuns: 2, runs: fresh(30, 31) })), ["keep #30", "move #31 to #25"]);
  // The second viewer waits for #29 now. For the one at #30 that is more urgent, and #25 is not.
  assert.deepEqual(moves(plan({ made: range(0, 24), road: 1, maxRuns: 2, runs: fresh(30, 33) })), ["move #30 to #29", "move #33 to #25"]);
});

test("of two that have made nothing yet, the one whose piece the other goes to leaves for another viewer", () => {
  const windows = wanted([[25, 26, 100, 0], [27, 29, 99, 20], [30, 31, 100, 0], [32, 60, 99, 20]]);
  const runs = [26, 27].map(from => ({ ...working(from, from, from + 3), startedAt: NOW }));
  const actions = said(plan({ made: range(0, 24), windows, maxRuns: 3, runs, speedX: 5, killCostSec: 0,
    contentionPenaltyFor: others => others > 0 ? 3.08 : 1 }));
  assert.ok(actions.includes("keep #26"), `the one at #26 goes on through #27; ${actions}`);
});

test("an encoder that has made nothing yet is not started again to end its road sooner", () => {
  // Its input reaches past #30. One put at #30 would write what this one goes on to.
  assert.deepEqual(said(plan({ road: 10, maxRuns: 2, runs: [{ ...working(25, 25, 34), startedAt: NOW }] })), ["keep #25"]);
});

test("a road ends before the next encoder's", () => {
  const roads = actions => actions.map(({ type, from, road }) => `${type} #${from}..#${road}`);
  const state = { made: range(0, 24), maxRuns: 2, road: 10 };
  assert.deepEqual(roads(plan(state)), ["start #25..#28", "start #29..#38"]);
  assert.deepEqual(roads(plan({ ...state, runs: [working(24, 25)] })), ["move #25..#28", "start #29..#38"], "a running one is begun again with an end");
});

test("the machine's limit binds encoders that have made nothing yet, and the first viewer keeps theirs", () => {
  const fresh = [[25, 28], [30, 33], [40, 43]].map(([from, to]) => ({ ...working(from, from, to), startedAt: NOW - 1000 }));
  assert.deepEqual(said(plan({ runs: fresh.slice(0, 2) })), ["stop #30", "keep #25"]);
  assert.deepEqual(said(plan({ runs: fresh })), ["stop #40", "stop #30", "keep #25"]);
  // Where an input holds one piece, the one at #40 put at #26 would leave the piece the viewer waits for to nobody.
  const windows = wanted([[0, 24, 1, null], [25, 28, 100, 0], [29, 60, 99, 40]]);
  assert.deepEqual(said(plan({ made: range(0, 24), windows, road: 1, runs: [25, 40].map(from => ({ ...working(from, from, from), startedAt: NOW })) })),
    ["stop #40", "keep #25"]);
});

test("encoders ahead of the one a stopped viewer waits for are stopped where they slow it down", () => {
  // Three stand on #25, #26 and #27 and go four pieces, or to the film's end; the viewer is stopped at #25. Beside another each works
  // 3.08 times slower, and the first makes all three pieces.
  const windows = wanted([[0, 24, 1, null], [25, 28, 100, 0], [29, 60, 99, 40]]);
  for (const road of [4, Infinity]) {
    const runs = [25, 26, 27].map(from => working(from, from, road === 4 ? from + 3 : -1));
    const actions = plan({ made: range(0, 24), windows, maxRuns: 2, road, runs, contentionPenaltyFor: others => others > 0 ? 3.08 : 1 });
    assert.deepEqual(said(actions).filter(action => !action.startsWith("stop")), ["keep #25"], `road ${road}`);
  }
});

// ------------------------------------------------------------------ over time

const evenly = length => range(0, Math.ceil(600 / length)).map(index => index * length);
/**
 * Pieces of 1 s to 20 s, as a film cut at its keyframes has them. No longest wait is asked of them: a window states
 * the time of its first piece alone, so the piece a viewer waits for can read as due by the length of the one before
 * it, and which of two viewers is stopped cannot be read off the windows.
 */
const UNEVEN = [1, 10, 2, 20, 5, 8, 12];
const unevenly = range(0, 73).reduce((starts, index) => [...starts, starts.at(-1) + UNEVEN[index % UNEVEN.length]], [0]);
const GRIDS = [["4 s", evenly(4), 4], ["10 s", evenly(10), 10], ["1 s to 20 s", unevenly, null]];
const ROADS = [[1, "one piece"], [4, "four pieces"], [Infinity, "the film's rest"]];
const SPEEDS = [1.2, 1.6, 5];

/**
 * The longest a viewer waits for a piece of `length` seconds beside one other
 * viewer: the encoder at work ends what it was started for, or makes what is
 * as urgent for the one it serves (the map's urgent seconds and the piece on
 * either side of them), and is then put where they wait and makes the piece.
 */
function longestTurn({ length, road, speedX, others = 0 }) {
  const inForce = speedX / penaltyFor(others);
  const start = Math.max(FIRST_BYTE_WAIT_SEC, FIRST_BYTE_WAIT_SEC - length / speedX + length / inForce, length / inForce);
  const more = Number.isFinite(road) ? road - 1 : Math.ceil(ALLOWANCE_SECONDS / length) + 1;
  return start + more * length / inForce + KILL_COST_SEC + start + 2 * PLAN_SECONDS;
}

/** What is wrong with an output played over time; empty where nothing is. */
function faultsOf(played, bound = Infinity) {
  const faults = [];
  if (played.unmade.length > 0) faults.push(`${played.unmade.length} pieces never made`);
  if (played.idle.length > 0) faults.push(`${played.idle.length} plans leave a waiting viewer without an encoder`);
  if (played.thrownAway.length > 0) faults.push(`${played.thrownAway.length} encoders stopped before their first piece`);
  if (Math.max(...played.longestWait) > bound) faults.push(`a wait of ${played.longestWait} s where ${bound.toFixed(1)} s is the most`);
  return faults;
}

for (const [grid, boundaries, length] of GRIDS) {
  for (const [road, reach] of ROADS) {
    test(`two viewers and one encoder get their pieces in turn: pieces of ${grid}, an input of ${reach}`, () => {
      const faults = [];
      for (const speedX of SPEEDS) {
        for (const viewers of [[2, 45], [2, 163], [2, 305], [305, 2]]) {
          const played = playOver({ boundaries, viewers, maxRuns: 1, road, speedX });
          const bound = length === null ? Infinity : longestTurn({ length, road, speedX });
          faults.push(...faultsOf(played, bound).map(fault => `viewers at ${viewers} s, ${speedX}x: ${fault}`));
        }
      }
      assert.deepEqual(faults, []);
    });
  }
}

/** What an encoder's input holds while no speed is known: one piece, the two a reading needs, or a film whole on disk. */
const UNMEASURED_ROADS = [[1, "one piece"], [2, "two pieces"], [Infinity, "the film's rest"]];

for (const [grid, boundaries, length] of GRIDS) {
  for (const [road, reach] of UNMEASURED_ROADS) {
    test(`two viewers and one encoder get their pieces in turn before a speed is known: pieces of ${grid}, an input of ${reach}`, () => {
      const faults = [];
      for (const speedX of SPEEDS) {
        for (const viewers of [[2, 45], [2, 163], [2, 305], [305, 2]]) {
          const played = playOver({ boundaries, viewers, maxRuns: 1, road, speedX, speedKnown: false });
          // With no speed nothing says which of the two waits longer, so one may be passed over once.
          const bound = length === null ? Infinity : 2 * longestTurn({ length, road, speedX });
          faults.push(...faultsOf(played, bound).map(fault => `viewers at ${viewers} s, ${speedX}x: ${fault}`));
        }
      }
      assert.deepEqual(faults, []);
    });
  }
}

test("a viewer who moves is served where they land, and the other one goes on", () => {
  const faults = [];
  for (const [grid, boundaries, length] of GRIDS.slice(0, 2)) {
    for (const [road] of ROADS) {
      for (const speedX of SPEEDS) {
        const played = playOver({ boundaries, viewers: [2, 305], maxRuns: 1, road, speedX, seeks: [{ at: 60, viewer: 1, to: 450 }, { at: 62, viewer: 1, to: 163 }] });
        // A seek may take the encoder from the other viewer once more.
        const bound = 2 * longestTurn({ length, road, speedX });
        faults.push(...faultsOf(played, bound).map(fault => `pieces of ${grid}, road ${road}, ${speedX}x: ${fault}`));
      }
    }
  }
  assert.deepEqual(faults, []);
});

for (const [grid, boundaries] of GRIDS) {
  test(`one viewer and two encoders: none is stopped before its first piece, pieces of ${grid}`, () => {
    const faults = [];
    for (const road of [1, 4]) {
      for (const speedX of SPEEDS) {
        const played = playOver({ boundaries, viewers: [2], maxRuns: 2, road, speedX });
        faults.push(...faultsOf(played).map(fault => `road ${road}, ${speedX}x: ${fault}`));
      }
    }
    assert.deepEqual(faults, []);
  });
}

test("one viewer and one encoder are served as before", () => {
  for (const [grid, boundaries] of GRIDS) {
    for (const [road] of ROADS) {
      for (const speedX of SPEEDS) {
        assert.deepEqual(faultsOf(playOver({ boundaries, viewers: [2], maxRuns: 1, road, speedX })), [], `pieces of ${grid}, road ${road}, ${speedX}x`);
      }
    }
  }
});
