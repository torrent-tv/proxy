/**
 * @file A run fed packet by packet states where it was ordered to end, and the plan counts it that far
 * (torrent-tv/meta#574, AC 5.12).
 *
 * Such a run is given one piece and the next as it goes on, so its `to` is the piece it was given last; the end the
 * plan ordered is `orderedTo`. The real `EncodeRuns` is wired by the manager helper over a packet input that is a fake,
 * and the encoder path names no program, so nothing can be started. Nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { mapForViewer, mergeMaps } from "../../services/viewer/PriorityMap.js";
import { PIECES, packetRunsOver } from "./support/packet-runs.js";

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, offset) => from + offset);

test("a run on a packet input states the end it was ordered, beside the one piece it was given", { timeout: 10_000 }, t => {
  const { start } = packetRunsOver(t);
  const run = start(10, 20);
  assert.equal(run.refused, undefined);
  assert.deepEqual({ from: run.from, to: run.to, fixedEnd: run.fixedEnd, orderedTo: run.orderedTo }, { from: 10, to: 10, fixedEnd: false, orderedTo: 20 });
});

test("a run on a packet input ordered to make one piece asks for no input past it", { timeout: 10_000 }, t => {
  const { asked, start } = packetRunsOver(t);
  assert.equal(start(10, 10).orderedTo, 10);
  assert.deepEqual([...new Set(asked)], [10], "one ordered to #20 asks for #11 at once");
  start(30, 40);
  assert.deepEqual([...new Set(asked)], [10, 30, 31]);
});

test("a run on a packet input states the piece before another live run on its road as its end", { timeout: 10_000 }, t => {
  // It is given no input another live run holds, so it ends there whatever it was ordered at its start.
  const { start, beside } = packetRunsOver(t);
  const run = start(10, 20);
  beside(18);
  assert.equal(run.orderedTo, 17);
  beside(15);
  assert.equal(run.orderedTo, 14, "the nearest one");
});

test("a run on a packet input states the end it was ordered again once the other run on its road is gone", { timeout: 10_000 }, t => {
  const { start, beside } = packetRunsOver(t);
  const run = start(10, 20);
  const [far, near] = [beside(18), beside(15)];
  near.end();
  assert.equal(run.orderedTo, 17, "the one at #18 is still at work");
  far.end();
  assert.equal(run.orderedTo, 20);
});

test("a run on a packet input keeps the end it was ordered beside a live run that is not on its road", { timeout: 10_000 }, t => {
  const { start, beside } = packetRunsOver(t);
  const run = start(10, 20);
  beside(5);
  beside(21);
  assert.equal(run.orderedTo, 20);
});

test("a run on a packet input ends at its own piece where another live run holds the next one", { timeout: 10_000 }, t => {
  for (const [from, to] of [[11, 11], [5, 15]]) {
    const { asked, start, beside } = packetRunsOver(t);
    beside(from, to);
    assert.equal(start(10, 20).orderedTo, 10, `#${from}..#${to}`);
    assert.deepEqual(asked, [10], `no input is asked for past it: #${from}..#${to}`);
  }
});

test("a run on a packet input asks for the last piece it may make", { timeout: 10_000 }, t => {
  const { asked, start, beside } = packetRunsOver(t);
  beside(12);
  start(10, 20);
  assert.deepEqual(asked, [10, 11]);
});

test("a run on a packet input is not held to a piece it has passed", { timeout: 10_000 }, t => {
  const { start, beside } = packetRunsOver(t);
  const run = start(10, 20);
  beside(12);
  assert.equal(run.orderedTo, 11);
  // The inputs of #11, #12 and #13 are written.
  run.to = 13;
  assert.equal(run.orderedTo, 20);
});

test("a run on a packet input goes on where another run held its road at the start and is gone", { timeout: 10_000 }, async t => {
  const { asked, start, beside } = packetRunsOver(t);
  const other = beside(12);
  start(10, 20);
  other.end();
  // The inputs of #10 and #11 are empty, so #12 is asked for within a few turns.
  for (let turn = 0; turn < 8; turn += 1) await setImmediate();
  assert.deepEqual(asked.slice(0, 3), [10, 11, 12]);
});

test("the plan counts a run to the end it was ordered, and without bound where no end is stated", () => {
  // A viewer waits for #30 and no speed is known: an encoder that goes there is kept, any other is put there.
  const windows = [{ from: 0, to: 29, priority: 1, withinSeconds: null, behind: true }, { from: 30, to: 59, priority: 100, withinSeconds: 0, behind: false }];
  for (const [stated, answer] of [
    [{ to: 27, fixedEnd: false, orderedTo: 30 }, "keep #27"],
    [{ to: 27, fixedEnd: false, orderedTo: 29 }, "move #30"],
    [{ to: 27, fixedEnd: false }, "move #30"],
    [{ to: 30, fixedEnd: false }, "keep #27"],
    [{ to: 27, fixedEnd: false, orderedTo: -1 }, "keep #27"],
    [{ to: 27, fixedEnd: true, orderedTo: 30 }, "move #30"],
    [{ to: 30, fixedEnd: true }, "keep #27"],
    [{ to: 27 }, "keep #27"]
  ]) {
    const coverage = new CoverageMap({ segmentCount: PIECES });
    coverage.setReady(range(0, 26));
    const run = { from: 27, head: 27, speedX: 0, startedAt: 1_000_000, ...stated };
    coverage.claim(run, 27, 27);
    const actions = planEncoders({ coverage, windows, runs: [run], maxRuns: 1, startOf: index => Math.min(index, PIECES) * 4, speedX: 0,
      firstByteWaitSec: 5, killCostSec: 0.3, now: 1_002_000, contentionPenaltyFor: () => 1, roadFrom: () => Infinity });
    assert.deepEqual(actions.map(({ type, from }) => `${type} #${from}`), [answer], JSON.stringify(stated));
  }
});

test("an encoder past the end another was ordered to work to is not taken for one the other makes up for", () => {
  // Pieces of 4 s. One viewer plays #9, the other has paused at #40 for 50 s with their urgent film made. The encoder at
  // #14 was ordered to work to #39; the one at #44 was started 2 s ago and has made nothing.
  const [pieces, now] = [100, 1_050_000];
  const timeline = new Timeline({ boundaries: range(0, pieces).map(index => index * 4), cutGrid: "uniform" });
  const viewer = { durationSeconds: pieces * 4, allowanceSeconds: 8, viewerCount: 2 };
  const windows = timeline.inSegments(mergeMaps([mapForViewer({ ...viewer, atSeconds: 39.75 }),
    mapForViewer({ ...viewer, atSeconds: 163, playing: false, pauseSeconds: 50, urgentReady: true })]), pieces);
  const coverage = new CoverageMap({ segmentCount: pieces });
  coverage.setReady([...range(0, 13), ...range(40, 43)]);
  const runs = [{ from: 0, head: 14, to: 14, orderedTo: 39, fixedEnd: false, speedX: 1.6, startedAt: 1_000_000 },
    { from: 44, head: 44, to: 44, orderedTo: 99, fixedEnd: false, speedX: 0, startedAt: now - 2000 }];
  for (const run of runs) coverage.claim(run, run.head, run.orderedTo);
  const actions = planEncoders({ coverage, windows, runs, maxRuns: 2, startOf: index => timeline.publishedStartOf(index), speedX: 1.6, firstByteWaitSec: 5,
    killCostSec: 0.3, now, contentionPenaltyFor: others => others > 0 ? 1.98 : 1, roadFrom: () => Infinity });
  assert.deepEqual(actions.map(({ type, from, run }) => `${type} #${from ?? run.head}`), ["keep #14", "keep #44"]);
});

// Pieces of 1 s to 20 s, cut at key frames.
const UNEVEN = range(0, 28).reduce((starts, index) => [...starts, starts.at(-1) + [1, 10, 2, 20, 5, 8, 12][index % 7]], [0]);
const EVEN = range(0, PIECES).map(index => index * 4);

for (const { name, boundaries, made, windows, runs, penalty, firstByteWaitSec, answer } of [
  { name: "one started at #25 makes no more than #25, and #22 is needed 12 s before it", boundaries: EVEN, penalty: 1.3, firstByteWaitSec: 1,
    made: [...range(0, 3), 7, ...range(11, 17), 21, 26, 27],
    windows: [[0, 6, 1, null], [7, 9, 100, 0], [10, 13, 99, 11], [14, 15, 98, 27], [16, 18, 100, 0], [19, 22, 99, 8], [23, 30, 98, 24], [31, 46, 97, 56], [47, 59, 96, 120]],
    runs: [[7, 8, 10, 9.5], [18, 18, 20, 4.5]], answer: ["keep #18", "keep #8", "start #22"] },
  { name: "one moved to #13 ends at #16, and #19 is still made by the one there", boundaries: UNEVEN, penalty: 1.3, firstByteWaitSec: 1,
    made: [...range(4, 11), 17, 18, 22, 23],
    windows: [[0, 9, 1, null], [10, 11, 100, 0], [12, 13, 99, 11], [14, 17, 98, 31], [18, 24, 97, 64], [25, 28, 96, 122]],
    runs: [[10, 12, 16, 40], [17, 19, 21, 40], [22, 24, 28, 30.75]], answer: ["keep #12", "keep #19", "move #13"] },
  { name: "one started at #11 ends there, and #16 is still made by the one there", boundaries: UNEVEN, penalty: 1.98, firstByteWaitSec: 6.89,
    made: [...range(0, 9), ...range(12, 15), ...range(20, 23)],
    windows: [[0, 8, 1, null], [9, 10, 100, 0], [11, 11, 99, 20], [12, 15, 98, 25], [16, 24, 97, 56], [25, 28, 96, 136]],
    runs: [[3, 10, 14, 108], [15, 16, 19, 21]], answer: ["keep #10", "keep #16", "start #11"] }
]) {
  test(`a start or a move is counted no further than the end it is ordered: ${name}`, () => {
    const now = 1_200_000;
    const segmentCount = boundaries.length - 1;
    const timeline = new Timeline({ boundaries, cutGrid: "keyframe" });
    const coverage = new CoverageMap({ segmentCount });
    coverage.setReady(made);
    const live = runs.map(([from, head, orderedTo, ageSec]) => ({ from, head, to: head, orderedTo, fixedEnd: false, speedX: head - from >= 2 ? 1 : 0,
      startedAt: now - ageSec * 1000 }));
    // A run that was kept claims the piece it was given last.
    for (const run of live) coverage.claim(run, run.head, run.to);
    const actions = planEncoders({ coverage, runs: live, maxRuns: 3, startOf: index => timeline.publishedStartOf(index), speedX: 1, firstByteWaitSec,
      windows: windows.map(([from, to, priority, withinSeconds]) => ({ from, to, priority, withinSeconds, behind: withinSeconds === null })),
      killCostSec: 0.3, now, contentionPenaltyFor: others => others > 0 ? penalty : 1, roadFrom: () => Infinity });
    assert.deepEqual(actions.map(({ type, from, run }) => `${type} #${from ?? run.head}`).sort(), answer);
  });
}
