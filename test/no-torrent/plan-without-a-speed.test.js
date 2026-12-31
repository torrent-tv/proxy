/**
 * @file The plan of the encoders on an output whose speed nothing has measured
 * (torrent-tv/meta#574, AC 5.10). The host measures its copy speed once, when
 * the proxy starts, and that can fail. At a speed of 0 the plan placed no
 * encoder and stopped a running one, and only a run could measure a speed.
 *
 * No speed is stated for the unknown one: nothing here expects an arrival. A
 * viewer waits for a piece where the windows state a time for it. A piece is
 * being made where it lies on a running encoder's road.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";

const NOW = 1_000_000;
const PIECES = 100;
const PIECE_SECONDS = 10;
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);

/** The whole film wanted by one viewer at its start. */
const FROM_THE_START = [{ from: 0, to: PIECES - 1, priority: 100, withinSeconds: 0, behind: false }];

/** An encoder started two seconds ago that has made nothing and measured nothing. */
const newRun = (from, to) => ({ from, to, head: from, speedX: 0, startedAt: NOW - 2000, fixedEnd: to >= from });

/**
 * The plan of an output of 100 pieces of 10 s, three encoders allowed and
 * costing each other nothing: whatever holds the plan to one encoder is not
 * the machine.
 */
function plan({ made = [], runs = [], ...rest }) {
  const coverage = new CoverageMap({ segmentCount: PIECES });
  coverage.setReady(made);
  for (const run of runs) coverage.claim(run, run.from, run.to);
  return planEncoders({ coverage, runs, windows: FROM_THE_START, maxRuns: 3, startOf: index => Math.min(index, PIECES) * PIECE_SECONDS,
    speedX: 0, firstByteWaitSec: 6.89, killCostSec: 0.32, now: NOW, roadFrom: at => at, ...rest });
}

const said = actions => actions.map(action => action.type === "stop" ? "stop" : `${action.type} #${action.from}..#${action.to}`);

/** The encoders there are once the plan is carried out: where each stands and where it ends. */
const encodersAfter = actions => actions.filter(({ type }) => ["start", "move", "keep"].includes(type)).map(({ from, to }) => ({ from, to }));

// ------------------------------------------------------------- one encoder is placed

test("a viewer who waits for a piece nobody makes gets one encoder at that piece", () => {
  assert.deepEqual(said(plan({})), ["start #0..#99"], "nothing is made");
  assert.deepEqual(said(plan({ made: [...range(0, 41), ...range(60, 70)] })), ["start #42..#59"],
    "the first piece that is not made, to the end of what is not made there");
  assert.deepEqual(said(plan({ made: range(0, 98) })), ["start #99..#99"], "the film's last piece");
});

test("one encoder is placed whatever its input reaches and whatever a start costs", () => {
  for (const roadFrom of [at => at, at => at + 3, () => Number.POSITIVE_INFINITY]) {
    for (const costs of [{ firstByteWaitSec: 0, killCostSec: 0 }, { firstByteWaitSec: 6.89, killCostSec: 0.32 }]) {
      for (const refetchSecPerFilmSecond of [0, 0.5]) {
        assert.deepEqual(said(plan({ made: range(0, 9), roadFrom, ...costs, refetchSecPerFilmSecond })), ["start #10..#99"]);
      }
    }
  }
  assert.equal(plan({ made: range(0, 9), roadFrom: at => at + 3 })[0].road, 13, "the start states how far its input reaches");
});

test("of several pieces waited for, the one due soonest is made first", () => {
  const windows = [{ from: 10, to: 19, priority: 90, withinSeconds: 60, behind: false },
    { from: 40, to: 49, priority: 100, withinSeconds: 0, behind: false }];
  const actions = plan({ windows });
  assert.deepEqual(actions.map(({ type, from }) => [type, from]), [["start", 40]]);
});

// ---------------------------------------------- none beside it before a speed is known

test("an encoder making the piece waited for is left to make it, and none is started beside it", () => {
  for (const [name, run, made] of [["with an end", newRun(10, 13), range(0, 9)], ["to the film's end", newRun(10, -1), range(0, 9)],
    ["past its first piece", { ...newRun(10, 13), head: 11 }, range(0, 10)]]) {
    const actions = plan({ made, runs: [run] });
    assert.deepEqual(actions.map(({ type, run: kept }) => [type, kept === run]), [["keep", true]], name);
  }
});

test("a viewer who moves gets one encoder where they wait, and the one they left does not go on beside it", () => {
  const windows = [{ from: 0, to: 49, priority: 1, withinSeconds: null, behind: true },
    { from: 50, to: 99, priority: 100, withinSeconds: 0, behind: false }];
  const encoders = encodersAfter(plan({ runs: [newRun(0, 3)], windows }));
  assert.deepEqual(encoders.map(({ from }) => from), [50]);
});

// --------------------------------------------------------------------- none is placed

test("an output nobody waits for gets no encoder", () => {
  assert.deepEqual(plan({ windows: [] }), [], "nobody watches it");
  assert.deepEqual(plan({ windows: [{ from: 0, to: 99, priority: 1, withinSeconds: null, behind: true }] }), [],
    "no time is stated for any piece");
  assert.deepEqual(plan({ made: range(0, 99) }), [], "every piece is made");
  assert.deepEqual(plan({ made: range(50, 99), windows: [{ from: 0, to: 49, priority: 1, withinSeconds: null, behind: true },
    { from: 50, to: 99, priority: 100, withinSeconds: 0, behind: false }] }), [], "every piece a time is stated for is made");
});

test("a machine that holds no encoder more is given none", () => {
  assert.deepEqual(plan({ maxRuns: 0 }), []);
});

test("a start the pause rule would pause at once is held, not made", () => {
  const actions = plan({ holdStart: from => `#${from} waits behind the picture` });
  assert.deepEqual(actions.map(({ type, from, because }) => [type, from, because]), [["hold", 0, "#0 waits behind the picture"]]);
});

// ------------------------------------------------------------------- a speed is known

test("the plan goes by the run's own speed as soon as it has one", () => {
  // #20 is due in 60 s. At 1x the encoder at #1 is there after 200 s, at 100x after 2 s.
  const windows = [{ from: 20, to: 20, priority: 100, withinSeconds: 60, behind: false }];
  const standing = speedX => encodersAfter(plan({ made: [0], windows, runs: [{ ...newRun(0, -1), head: 1, speedX }] })).map(({ from }) => from);
  assert.deepEqual(standing(0), [1], "not known: the encoder is left to go there");
  assert.deepEqual(standing(1), [20], "too slow: one is put there");
  assert.deepEqual(standing(100), [1], "fast enough");
});

test("a stated speed and the same speed measured by the run decide alike", () => {
  for (const speed of [0.57, 1, 154.22]) {
    const run = { ...newRun(0, -1), startedAt: NOW - 60_000 };
    const windows = [{ from: 0, to: 99, priority: 100, withinSeconds: 30, behind: false }];
    assert.deepEqual(said(plan({ windows, runs: [{ ...run, speedX: speed }] })), said(plan({ windows, runs: [run], speedX: speed })), `${speed}x`);
  }
});

// ----------------------------------------------------------- which of running encoders

/** What the plan does with each of `runs`, by its place in the list, and what it places anew. */
const done = (actions, runs) => actions.map(({ type, run, from, to }) => type === "stop" ? [type, runs.indexOf(run)]
  : [type, ...(run ? [runs.indexOf(run)] : []), from, to]);

test("an encoder kept stands where it is and goes to its own end, its last piece included", () => {
  const run = newRun(10, 13);
  assert.deepEqual(done(plan({ made: range(0, 12), runs: [run] }), [run]), [["keep", 0, 10, 13]]);
});

test("of two encoders on whose road the piece lies, the one nearest to it is kept and the other stopped", () => {
  const far = newRun(0, -1), near = newRun(5, -1);
  for (const runs of [[far, near], [near, far]]) {
    assert.deepEqual(done(plan({ made: range(0, 9), runs }), [far, near]), [["stop", 0], ["keep", 1, 5, -1]]);
  }
});

test("an encoder past the piece waited for is moved back to it, a pause rule notwithstanding", () => {
  const run = newRun(50, -1);
  for (const rest of [{}, { holdStart: () => "held" }]) {
    assert.deepEqual(done(plan({ runs: [run], ...rest }), [run]), [["move", 0, 0, 99]]);
  }
});

test("of two encoders neither of which gets there, one is moved and the other stopped", () => {
  const runs = [newRun(50, -1), newRun(70, -1)];
  const actions = plan({ runs });
  assert.deepEqual(actions.map(({ type }) => type), ["stop", "move"]);
  assert.notEqual(actions[0].run, actions[1].run);
});

test("a running encoder is stopped where nobody waits, or the machine holds none", () => {
  for (const rest of [{ windows: [] }, { windows: [{ ...FROM_THE_START[0], withinSeconds: null, behind: true }] }, { maxRuns: 0 }]) {
    const run = newRun(0, -1);
    assert.deepEqual(done(plan({ runs: [run], ...rest }), [run]), [["stop", 0]]);
  }
});
