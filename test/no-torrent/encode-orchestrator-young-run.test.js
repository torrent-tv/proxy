/**
 * @file A run that has written nothing yet is kept while the plan's inputs
 * stand, and says why when it is stopped (torrent-tv/meta#478).
 *
 * Field 2026-12-12 and 2026-12-13: runs of one segment were stopped 172-525 ms
 * after they started, before the 1.09 s the host measured to a first piece
 * (`a start costs 1.09s to a first piece`, proxy.log 18:21:23.878), with the
 * windows, the ready count, `maxRuns`, the speed and the costs unchanged.
 *
 * What is checked is the real `EncodeOrchestrator` and `planEncoders` over a
 * fake run, a fake clock handed to the orchestrator and a fixed disk coverage. Nothing here reaches a torrent or
 * an encoder.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeOrchestrator } from "../../services/encode/EncodeOrchestrator.js";
import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { penaltiesFrom } from "../../services/encode/contention.js";

const PICTURE = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const SEGMENT_COUNT = 877;
const SEGMENT_SECONDS = 4;
const START_MS = 1_000_000;
// One plan every 70 ms, the logged spacing of consecutive plans (research note,
// reading 18).
const SPACING_MS = 70;
// What a start costs to a first piece on the field host (issue fact 5).
const FIRST_BYTE_SEC = 1.09;
const KILL_SEC = 0.07;
const SPEED_X = 6.68;

// The windows of the video output at 2026-12-12 19:03:25.723 UTC (proxy.log
// line 1197237).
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

// The windows at 2026-12-13 03:59:58.927 UTC (census log line 393239).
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

/** Segment numbers `from`..`to` inclusive. */
const numbersOf = (from, to) => Array.from({ length: to - from + 1 }, (_, offset) => from + offset);

/** The clock the orchestrator is given; the test moves it. */
const clock = { at: START_MS };

/**
 * A copied-input run as the executor makes it: one segment, `fixedEnd`, no
 * speed reading yet. It writes its segment `writesAfterMs` after it starts.
 */
class FakeRun {
  fixedEnd = true;
  originalInput = true;
  speedX = 0;
  isStopping = false;
  state = "RUNNING";
  makingTag = null;
  progress = null;
  stops = [];
  writtenAt = null;

  constructor({ address, from, startedAt, writesAfterMs, onEnded }) {
    this.id = `#${from}`;
    this.address = address;
    this.from = from;
    this.to = from;
    this.head = from;
    this.startedAt = startedAt;
    this.writesAfterMs = writesAfterMs;
    this.isAlive = true;
    this.onEnded = onEnded;
  }

  noteProduced() {}

  /** The plan's stop: the run ends and tells whoever built it. */
  stop(because) {
    this.stops.push(because);
    this.#end(ENCODE_EXIT.STOPPED, because);
  }

  /** The clock has passed the time of its first segment: it writes and completes. */
  writeIfDue(now) {
    if (!this.isAlive || now - this.startedAt < this.writesAfterMs) return false;
    this.head = this.from + 1;
    this.writtenAt = now;
    this.#end(ENCODE_EXIT.COMPLETE, "it reached the end of its stretch");
    return true;
  }

  #end(ending, because) {
    this.isAlive = false;
    this.onEnded({ address: this.address, run: this, ending, because, code: null, signal: null,
      from: this.from, to: this.to, reached: this.head - 1, livedMs: clock.at - this.startedAt,
      firstOutputMs: this.writtenAt === null ? null : FIRST_BYTE_SEC * 1000, normal: ending === ENCODE_EXIT.COMPLETE,
      lastError: "", provenName: null });
  }
}

/**
 * An orchestrator over one output, on a fake clock: `windows` are wanted,
 * `ready` is what the disk holds, and every run it makes is a `FakeRun` that
 * writes its segment `FIRST_BYTE_SEC` plus one piece at `SPEED_X` after it
 * starts.
 *
 * @param {object} [options]
 */
function orchestratorOver({ windows = WINDOWS_2026_12_12, ready = numbersOf(283, 713), maxRuns = 3,
  roadFrom = (address, at) => (address === PICTURE ? at : Number.POSITIVE_INFINITY), withRoad = true } = {}) {
  clock.at = START_MS;
  const lines = [];
  const runs = [];
  const state = { speedX: SPEED_X, ready, maxRuns };
  const piece = () => (SEGMENT_SECONDS / state.speedX) * 1000;
  const logger = { info: (line) => lines.push(line), warn: (line) => lines.push(line) };
  const made = new EncodeOrchestrator({
    maxRunsFor: () => state.maxRuns,
    segmentSeconds: SEGMENT_SECONDS,
    refetchSecPerFilmSecond: () => 0,
    startingSpeedFor: () => state.speedX,
    // 3.08x beside one other encoder, 3.76x beside two (proxy.log line 960960).
    contentionPenalties: penaltiesFrom(SPEED_X, [{ others: 1, speed: SPEED_X / 3.08 }, { others: 2, speed: SPEED_X / 3.76 }]),
    segmentCoverage: { provenNumbers: () => state.ready, announce() {}, clearUpAfter() {}, filesHeld: () => -1 },
    now: () => clock.at,
    ...(withRoad ? { roadFrom } : {}),
    logger,
    makeRun: ({ address, from }) => {
      const run = new FakeRun({ address, from, startedAt: clock.at,
        writesAfterMs: FIRST_BYTE_SEC * 1000 + piece(), onEnded: (ended) => made.noteEnded(ended) });
      runs.push(run);
      return run;
    }
  });
  made.setSegmentCount(PICTURE, SEGMENT_COUNT);
  made.noteStartupCosts({ firstByteWaitSec: FIRST_BYTE_SEC, killCostSec: KILL_SEC });
  made.notePriorityMap(PICTURE, windows);
  /** One plan, `SPACING_MS` after the last: runs whose time has come write first. */
  const plan = () => {
    clock.at += SPACING_MS;
    for (const run of runs) {
      if (run.writeIfDue(clock.at)) made.noteProduced(PICTURE, run.from);
    }
    made.reconcile();
  };
  return { made, lines, runs, state, plan };
}

const stoppedBeforeWriting = (runs) => runs.filter((run) => run.stops.length > 0 && run.writtenAt === null);

for (const [date, windows, ready] of [
  ["2026-12-12", WINDOWS_2026_12_12, numbersOf(283, 713)],
  ["2026-12-13", WINDOWS_2026_12_13, numbersOf(2, 152)]
]) {
  test(`no run is stopped or moved before it writes its segment while the inputs stand, windows of ${date}`,
    { timeout: 20_000 }, () => {
      const { runs, plan } = orchestratorOver({ windows, ready });
      const started = new Set();
      // Until every run that was started has written its segment, or one of
      // them is taken away before it did.
      for (let planned = 0; planned < 200; planned += 1) {
        plan();
        for (const run of runs) started.add(run);
        const firstThree = [...started].slice(0, 3);
        if (stoppedBeforeWriting(runs).length > 0 ||
          (firstThree.length === 3 && firstThree.every((run) => run.writtenAt !== null))) break;
      }
      assert.deepEqual(stoppedBeforeWriting(runs).map((run) => `${run.id}: ${run.stops.join("; ")}`), []);
      const firstThree = [...started].slice(0, 3);
      assert.ok(firstThree.length === 3 && firstThree.every((run) => run.writtenAt !== null),
        `only ${firstThree.filter((run) => run.writtenAt !== null).length} of the first ${firstThree.length} runs wrote`);
    });
}

test("a run stopped because its number is no longer wanted says the windows changed", { timeout: 20_000 }, () => {
  const { made, runs, plan } = orchestratorOver({ maxRuns: 1 });
  plan();
  assert.equal(runs.length, 1, "the fixture must start one run");
  // 200 ms after it started: two more plans of 70 ms, then the rest.
  plan();
  plan();
  clock.at += 200 - 2 * SPACING_MS;
  assert.equal(clock.at - runs[0].startedAt, 200);
  // Nobody wants its number any more: what is wanted (#300..#400) is on disk.
  made.notePriorityMap(PICTURE, [{ from: 300, to: 400, priority: 100, withinSeconds: 0, urgent: true, behind: false }]);
  made.reconcile();
  assert.equal(runs[0].stops.length, 1, "the plan must stop it");
  assert.ok(runs[0].stops[0].endsWith("it wrote nothing in 200ms, and the plan's inputs since it started are changed: windows"),
    runs[0].stops[0]);
});

test("the plan line prints each start with the road it was priced to", () => {
  const { lines, plan } = orchestratorOver({ windows: WINDOWS_2026_12_13, ready: numbersOf(2, 153), maxRuns: 1 });
  plan();
  const said = lines.filter((line) => line.startsWith(`encode-plan on ${PICTURE}: `));
  assert.ok(said.some((line) => line.includes("start #154..#876 road #154")), said.join("\n"));
});

test("the plan line prints road end for a start whose road is unbounded", () => {
  const { lines, plan } = orchestratorOver({ windows: WINDOWS_2026_12_13, ready: numbersOf(2, 153), maxRuns: 1,
    withRoad: false });
  plan();
  const said = lines.filter((line) => line.startsWith(`encode-plan on ${PICTURE}: `));
  assert.ok(said.some((line) => line.includes("start #154..#876 road end")), said.join("\n"));
});

/** What viewers standing at each of these numbers want: one encoder each, none of them on another's way. */
const waitedAt = (...numbers) => numbers.map((from) =>
  ({ from, to: from + 10, priority: 100, withinSeconds: 0, urgent: true, behind: false }));

test("only a start and a move carry a road in the plan line", () => {
  // Three viewers get an encoder each, two of them lose theirs with the limit, and the last one's moves with its viewer.
  const { made, lines, state, plan } = orchestratorOver({ windows: waitedAt(20, 120, 220), withRoad: false });
  plan();
  state.maxRuns = 1;
  plan();
  made.notePriorityMap(PICTURE, waitedAt(800));
  plan();
  const said = lines.filter((line) => line.startsWith(`encode-plan on ${PICTURE}: `)).join("\n");
  for (const action of ["start", "stop", "keep", "move"]) assert.match(said, new RegExp(`\\b${action} #`), `the fixture must say a ${action}`);
  assert.doesNotMatch(said, /(?:stop|keep) #\S+ road/);
  assert.equal(said.match(/(?:start|move) #/g).length, said.match(/(?:start|move) #\d+\.\.#\d+ road (?:#\d+|end)/g)?.length, said);
});

test("a run the plan stopped with every input unchanged says so", () => {
  // One encoder is allowed, and one adopted from elsewhere has the piece sooner: the plan keeps that one.
  const { made, runs, plan } = orchestratorOver({ windows: waitedAt(20), maxRuns: 1 });
  plan();
  assert.equal(runs.length, 1, "the fixture must start one run");
  const adopted = new FakeRun({ address: PICTURE, from: 18, startedAt: START_MS - 60_000, writesAfterMs: 1e9,
    onEnded: (ended) => made.noteEnded(ended) });
  Object.assign(adopted, { to: SEGMENT_COUNT - 1, head: 20, speedX: SPEED_X });
  made.adopt(PICTURE, adopted);
  plan();
  assert.equal(runs[0].stops.length, 1, "the plan must stop it");
  assert.match(runs[0].stops[0], /; it wrote nothing in \d+ms, and the plan's inputs since it started are unchanged$/);
});

test("a run the plan did not start says so when it is stopped", () => {
  const { made, runs, plan } = orchestratorOver();
  plan();
  made.notePriorityMap(PICTURE, []);
  // A run adopted from elsewhere: built outside the plan, nothing written.
  const adopted = new FakeRun({ address: PICTURE, from: 600, startedAt: clock.at, writesAfterMs: 1e9,
    onEnded: (ended) => made.noteEnded(ended) });
  made.adopt(PICTURE, adopted);
  made.reconcile();
  assert.equal(adopted.stops.length, 1);
  assert.ok(adopted.stops[0].endsWith("; it wrote nothing, and the plan did not start it"), adopted.stops[0]);
  assert.ok(runs.every((run) => run.stops.every((reason) => !reason.includes("the plan did not start it"))));
});

test("a run that has written something is stopped with no mention of writing nothing", () => {
  const { made } = orchestratorOver();
  const adopted = new FakeRun({ address: PICTURE, from: 600, startedAt: clock.at, writesAfterMs: 1e9,
    onEnded: (ended) => made.noteEnded(ended) });
  adopted.head = 601;
  made.adopt(PICTURE, adopted);
  made.notePriorityMap(PICTURE, []);
  made.reconcile();
  assert.equal(adopted.stops.length, 1);
  assert.ok(!adopted.stops[0].includes("it wrote nothing"), adopted.stops[0]);
});

test("a run stopped after the ready set changed names it", { timeout: 20_000 }, () => {
  const { runs, state, plan } = orchestratorOver({ maxRuns: 1 });
  plan();
  assert.equal(runs.length, 1, "the fixture must start one run");
  // Everything wanted is now on disk: nothing is left to make.
  state.ready = numbersOf(0, SEGMENT_COUNT - 1);
  plan();
  assert.equal(runs[0].stops.length, 1, "the plan must stop it");
  assert.match(runs[0].stops[0], /the plan's inputs since it started are changed: ready 431→877$/);
});

test("a run stopped after the machine afforded fewer encoders names it", { timeout: 20_000 }, () => {
  const { runs, state, plan } = orchestratorOver({ windows: waitedAt(20, 120, 220) });
  plan();
  assert.equal(runs.length, 3, "the fixture must start three runs");
  state.maxRuns = 1;
  plan();
  const stopped = runs.filter((run) => run.stops.length > 0);
  assert.ok(stopped.length > 0, "the plan must stop a run");
  for (const run of stopped) assert.match(run.stops[0], /are changed: maxRuns 3→1$/);
});

test("a run stopped after the speed and the start cost changed names each", { timeout: 20_000 }, () => {
  const { made, runs, state, plan } = orchestratorOver({ maxRuns: 1 });
  plan();
  assert.equal(runs.length, 1, "the fixture must start one run");
  state.speedX = 3;
  made.noteStartupCosts({ firstByteWaitSec: 2, killCostSec: 0.5 });
  made.notePriorityMap(PICTURE, []);
  made.reconcile();
  assert.equal(runs[0].stops.length, 1, "the plan must stop it");
  const reason = runs[0].stops[0];
  for (const named of [/windows/, /speed 6\.68x→3(\.\d+)?x/, /firstByte 1\.09s→2(\.\d+)?s/, /kill 0\.07s→0\.5\d*s/]) {
    assert.match(reason, named);
  }
});
