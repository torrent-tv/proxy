/**
 * @file An encoder that has made its last piece takes no place while its process is still there (torrent-tv/meta#574,
 * AC 5.14): nobody else's work is stopped for a start, the start is ordered at once, and the order names the pieces it makes.
 *
 * Field 2026-12-31, proxy 2.121.2, two viewers of one film, three encoders allowed: three times within 40 s one that had made
 * nothing was stopped so that another could begin where an ended one had left off, about a second before that one's process
 * was gone. The three states are the logged ones: the windows, the runs and the costs as the plan's lines print them, the
 * pieces made as the lines `#… written by the encoder` name them (179, 185 and 207, the counts the plan was given).
 *
 * The plan is asked directly, through the real `EncodeOrchestrator` and `EncodeRuns` over fake processes, and every second
 * while an output is played (`support/plan-over-time.js`). Nothing here reaches a torrent or an encoder.
 */

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { Writable } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { CoverageMap } from "../../services/encode/CoverageMap.js";
import { planEncoders } from "../../services/encode/EncodePlan.js";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { playOver } from "./support/plan-over-time.js";

const PIECES = 691, PIECE_SECONDS = 10.417, SPEED_X = 154.37, MAX_RUNS = 3;
const NOW = 10_000_000;

const numbersOf = (...spans) => spans.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, offset) => from + offset));
/** `[from, to, priority, withinSeconds]`, as the map says it: 100 is waited for now, and what is behind the viewers has no time. */
const windowsOf = (...spans) => spans.map(([from, to, priority, withinSeconds]) =>
  ({ from, to, priority, withinSeconds, urgent: priority === 100, behind: withinSeconds === null }));

/**
 * `runs`: the ended one, the one that has made nothing, and the third; `roadEnd`: the last piece of the input prepared for the
 * next start, which is what the encoder started there was given.
 */
const LOGGED = [
  { at: "05:26:29", firstByteWaitSec: 6.22, killCostSec: 0.70, roadEnd: 211,
    ready: numbersOf([0, 65], [190, 208], [382, 399], [518, 593]),
    ended: { from: 203, to: 208, head: 209, speedX: 6.43, ageSec: 15.84 },
    young: { from: 596, to: 599, head: 596, speedX: 0, ageSec: 7.93 },
    third: { from: 590, to: 595, head: 594, speedX: 6.43, ageSec: 20.94 },
    windows: windowsOf([0, 192, 1, null], [193, 193, 100, 0], [194, 194, 99, 7], [195, 195, 98, 18], [196, 199, 97, 28], [200, 205, 96, 70],
      [206, 217, 95, 132], [218, 242, 94, 257], [243, 291, 93, 518], [292, 389, 92, 1028], [390, 577, 91, 2049], [578, 578, 100, 0],
      [579, 579, 99, 10], [580, 580, 98, 20], [581, 583, 97, 31], [584, 589, 96, 62], [590, 602, 95, 124], [603, 626, 94, 260],
      [627, 675, 93, 510], [676, 690, 92, 1020]) },
  { at: "05:26:39", firstByteWaitSec: 6.84, killCostSec: 0.78, roadEnd: 224,
    ready: numbersOf([0, 65], [190, 211], [382, 399], [518, 596]),
    ended: { from: 209, to: 211, head: 212, speedX: 7.41, ageSec: 9.89 },
    young: { from: 598, to: 603, head: 598, speedX: 0, ageSec: 2.52 },
    third: { from: 597, to: 597, head: 597, speedX: 0, ageSec: 6.67 },
    windows: windowsOf([0, 193, 1, null], [194, 194, 100, 0], [195, 195, 99, 8], [196, 196, 98, 18], [197, 199, 97, 29], [200, 206, 96, 60],
      [207, 218, 95, 133], [219, 242, 94, 258], [243, 292, 93, 508], [293, 390, 92, 1029], [391, 577, 91, 2049], [578, 579, 100, 0],
      [580, 580, 99, 11], [581, 581, 98, 22], [582, 584, 97, 32], [585, 590, 96, 63], [591, 603, 95, 126], [604, 627, 94, 261],
      [628, 676, 93, 511], [677, 690, 92, 1022]) },
  { at: "05:27:08", firstByteWaitSec: 7.64, killCostSec: 0.85, roadEnd: 227,
    ready: numbersOf([0, 65], [190, 224], [382, 399], [518, 605]),
    ended: { from: 212, to: 224, head: 225, speedX: 7.25, ageSec: 28.74 },
    young: { from: 611, to: 619, head: 611, speedX: 0, ageSec: 4.86 },
    third: { from: 603, to: 610, head: 606, speedX: 3.41, ageSec: 17.84 },
    windows: windowsOf([0, 195, 1, null], [196, 197, 100, 0], [198, 198, 99, 10], [199, 199, 98, 20], [200, 202, 97, 31], [203, 208, 96, 62],
      [209, 221, 95, 125], [222, 245, 94, 260], [246, 294, 93, 510], [295, 393, 92, 1020], [394, 580, 91, 2052], [581, 582, 100, 0],
      [583, 584, 98, 12], [585, 587, 97, 33], [588, 593, 96, 65], [594, 605, 95, 127], [606, 630, 94, 252], [631, 679, 93, 512],
      [680, 690, 92, 1023]) }
];

/** A run on a stretch of the file, which ends at `to`, as `EncodeRuns` states it. */
const runOf = ({ ageSec, ...run }) => ({ ...run, fixedEnd: true, startedAt: NOW - ageSec * 1000 });

/** What the plan orders in a logged state for these runs. */
function planFor({ windows, ready, roadEnd, ended, firstByteWaitSec, killCostSec, speedX = SPEED_X }, runs) {
  const coverage = new CoverageMap({ segmentCount: PIECES });
  coverage.setReady(ready);
  for (const run of runs) coverage.claim(run, run.from, run.to);
  return planEncoders({ coverage, windows, runs, maxRuns: MAX_RUNS, startOf: index => index * PIECE_SECONDS, speedX,
    firstByteWaitSec, killCostSec, now: NOW, contentionPenaltyFor: others => others > 0 ? 1.98 : 1,
    // Past the start the state is about an input holds one piece, the least there is.
    roadFrom: at => at === ended.head ? roadEnd : at });
}

const ordersIn = actions => actions.filter(({ type }) => type === "start" || type === "move");
const takenIn = actions => actions.filter(({ type }) => type === "stop" || type === "move").map(({ run }) => run);
const said = actions => actions.map(({ type, run, from, to, road }) =>
  `${type}${run ? ` [#${run.from}..#${run.to} at #${run.head}]` : ""} #${from}..#${to} road ${road}`).join(", ");

for (const state of LOGGED) {
  test(`an encoder is started in the place of an ended one, and nobody is stopped for it: ${state.at}`, () => {
    const [ended, young, third] = [state.ended, state.young, state.third].map(runOf);
    const actions = planFor(state, [third, ended, young]);
    assert.ok(!takenIn(actions).includes(young), `the one at #${young.from} has made nothing: ${said(actions)}`);
    assert.ok(!takenIn(actions).includes(third), `the one at #${third.head} is at work: ${said(actions)}`);
    // Two are at work and three are allowed, so the next piece of the viewer behind waits for nobody.
    assert.deepEqual(ordersIn(actions).map(({ from }) => from), [ended.head], said(actions));
  });

  test(`the order names the pieces the encoder makes, and not those of the ended one: ${state.at}`, () => {
    const actions = planFor(state, [state.third, state.ended, state.young].map(runOf));
    const order = ordersIn(actions).find(({ from }) => from === state.ended.head);
    assert.ok(order, said(actions));
    assert.equal(order.road, state.roadEnd, `the input prepared for it ends there: ${said(actions)}`);
    assert.ok(order.to >= order.road, `it is ordered no less than it makes: ${said(actions)}`);
  });

  test(`with the ended one's place taken no fourth is started and none is stopped: ${state.at}`, () => {
    const [ended, young, third] = [state.ended, state.young, state.third].map(runOf);
    const next = runOf({ from: ended.head, to: state.roadEnd, head: ended.head, speedX: 0, ageSec: 0.5 });
    const actions = planFor(state, [third, ended, young, next]);
    assert.deepEqual(takenIn(actions).filter(run => run !== ended), [], said(actions));
    assert.deepEqual(ordersIn(actions), [], `three are at work: ${said(actions)}`);
  });
}

test("a run fed piece by piece whose input goes on has not ended between two pieces, and keeps its place", () => {
  const [state] = LOGGED;
  // Its input has been given #208 and is about to be given #209: its last piece is #381.
  const between = { ...runOf(state.ended), fixedEnd: false, orderedTo: 381 };
  const actions = planFor(state, [state.third, state.young].map(runOf).concat(between));
  assert.deepEqual(ordersIn(actions), [], `three are at work, and one of them goes to #209: ${said(actions)}`);
  assert.deepEqual(takenIn(actions), [], said(actions));
});

test("a run fed piece by piece that has made the last piece of its input takes no place", () => {
  const [state] = LOGGED;
  const [young, third] = [state.young, state.third].map(runOf);
  const ended = { ...runOf(state.ended), fixedEnd: false, orderedTo: state.ended.to };
  const actions = planFor(state, [third, ended, young]);
  assert.deepEqual(takenIn(actions).filter(run => run !== ended), [], said(actions));
  assert.deepEqual(ordersIn(actions).map(({ from }) => from), [ended.head], said(actions));
});

test("the speed an ended one measured is still known, where nothing else has measured any", () => {
  // The two others have closed no two pieces, and the host has no figure: without a speed one encoder is placed in all.
  const state = { ...LOGGED[1], speedX: 0 };
  const [ended, young, third] = [state.ended, state.young, state.third].map(runOf);
  const actions = planFor(state, [third, ended, young]);
  assert.deepEqual(takenIn(actions), [], said(actions));
  assert.deepEqual(ordersIn(actions).map(({ from }) => from), [ended.head], said(actions));
});

const OUTPUT_KEY = "ended-run:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * An output on the real `EncodeOrchestrator`, whose starts the real `EncodeRuns` makes; no program is there for one that is started.
 *
 * @param {object} t
 * @param {{ windows: object[], ready: number[], firstByteWaitSec: number, killCostSec: number }} state - `ready` is read at each plan.
 * @param {object} [inputs] - What differs in the input owner.
 * @returns {{ manager: object, lines: string[], working: (run: object) => { run: object, child: object } }} `working` puts a real run over a
 *   fake process to work on the output.
 */
function outputOver(t, state, inputs = {}) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  const { manager, cleanup } = managerWithOwnStore({ planless: true, ffmpegBin: "/nonexistent/ttv-574/no-encoder",
    // A start is fed piece by piece here, so its road is the film's rest.
    encodeInputs: { ...fakeEncodeInputs(), roadFrom: () => Infinity, withdrawUnplaced() {}, ...inputs } });
  outputOn(manager, { id: "5740000000000012", key: OUTPUT_KEY, spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }), segmentCount: PIECES,
    timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS), cutGrid: "keyframe" }) });
  t.after(async () => {
    // A start that found no program says so within these turns; before it has, the cleanup waits 2 s for it to end.
    for (let turn = 0; turn < 8; turn += 1) await setImmediate();
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  manager.segmentStore.provenNumbers = () => state.ready;
  const { encodeOrchestrator } = manager;
  Object.assign(encodeOrchestrator, { maxRunsFor: () => MAX_RUNS, startingSpeedFor: () => SPEED_X, admission: null });
  encodeOrchestrator.setSegmentCount(OUTPUT_KEY, PIECES);
  encodeOrchestrator.noteStartupCosts({ firstByteWaitSec: state.firstByteWaitSec, killCostSec: state.killCostSec });
  encodeOrchestrator.notePriorityMap(OUTPUT_KEY, state.windows);
  const working = ({ from, to, head, ageSec }) => {
    const child = fakeProcess();
    const clock = { at: Date.now() - ageSec * 1000 };
    const run = new EncodeRun({ address: OUTPUT_KEY, encoder: { name: "libx264", kind: "software" }, from, to, buildArgs: () => [],
      spawn: () => child, logger: silentLogger, lastSegmentIndex: () => PIECES - 1, now: () => clock.at, because: "the log has it at work" });
    run.fixedEnd = true;
    for (let index = from; index < head; index += 1) run.noteProduced(index);
    clock.at = Date.now();
    encodeOrchestrator.adopt(OUTPUT_KEY, run);
    return { run, child };
  };
  return { manager, lines, working };
}

/**
 * A logged state on that output.
 *
 * @returns {{ plan: () => void, atWork: () => object[], orders: () => { from: number, to: number }[], planLines: () => string[], ended: object, young: object, third: object,
 *   allow: (places: number) => void, nobodyWatches: () => void, atWorkByOutput: () => [string, number][] }} `ended`, `young` and `third` hold the `run` and its `child`; `allow` sets what
 *   the whole machine has room for, never below what is said to run on the output.
 */
function onEncodeRuns(t, state) {
  const { manager: { encodeOrchestrator }, lines, working } = outputOver(t, state);
  const [ended, young, third] = [state.ended, state.young, state.third].map(working);
  const planLines = () => lines.filter(line => line.startsWith("encode-plan on "));
  return { ended, young, third,
    atWorkByOutput: () => [...encodeOrchestrator.liveRunsByAddress()],
    nobodyWatches: () => encodeOrchestrator.notePriorityMap(OUTPUT_KEY, []),
    plan: () => encodeOrchestrator.reconcile(),
    atWork: () => encodeOrchestrator.runsOn(OUTPUT_KEY).filter(run => run.isAlive && run !== ended.run),
    planLines,
    orders: () => planLines().flatMap(line =>
      [...line.matchAll(/(?:start|move) #(\d+)\.\.#(\d+)/g)].map(([, from, to]) => ({ from: Number(from), to: Number(to) }))),
    allow: places => { encodeOrchestrator.admission = { placesFor: (_address, running) => ({ runs: Math.max(places, running), because: "the machine" }) }; } };
}

for (const state of LOGGED) {
  test(`EncodeRuns starts the next encoder beside the ended one's process, and nobody is stopped for it: ${state.at}`, t => {
    const { ended, young, third, plan, atWork, orders, planLines } = onEncodeRuns(t, state);
    const same = when => {
      assert.deepEqual([young.child.signals, third.child.signals], [[], []], `${when}: nobody at work is stopped`);
      assert.deepEqual(atWork().map(({ from }) => from).sort((left, right) => left - right),
        [ended.run.head, third.run.from, young.run.from].sort((left, right) => left - right), when);
    };
    assert.equal(ended.run.isAlive, true, "the ended one's process is still there");
    plan();
    same("with the ended one's process still there");
    assert.ok(planLines().at(-1).endsWith(" maxRuns=3 live=2 ended=1]"), `the line tells the ended one from those at work: ${planLines().at(-1)}`);
    const started = atWork().find(({ from }) => from === ended.run.head);
    const order = orders().find(({ from }) => from === ended.run.head);
    assert.equal(order.to, started.orderedTo, "the order names the last piece the encoder goes to");
    assert.ok(started.orderedTo >= started.from, `it makes #${started.from}..#${started.orderedTo}`);
    plan();
    same("planned again before that process is gone");
    ended.child.exit(0);
    plan();
    same("with that process gone");
  });
}

test("where the whole machine has room for two, the place of an ended one is not given to a third", t => {
  const { ended, plan, atWork, allow } = onEncodeRuns(t, LOGGED[0]);
  // Two are at work beside it. The more urgent #209 may take the place of #596 here, no place being free: a rule of its own.
  allow(2);
  for (const when of ["with the ended one's process still there", "with that process gone"]) {
    plan();
    assert.equal(atWork().length, 2, when);
    ended.child.exit(0);
  }
});

test("an ended one whose process does not end is stopped when nobody watches the output", t => {
  const { ended, plan, nobodyWatches } = onEncodeRuns(t, LOGGED[0]);
  plan();
  assert.deepEqual(ended.child.signals, [], "while somebody watches it is left to end by itself");
  nobodyWatches();
  plan();
  assert.deepEqual(ended.child.signals, ["SIGTERM"]);
});

/**
 * An encoder the plan ordered from #10 to the film's end, fed piece by piece by the real `EncodeRuns`, whose process is a fake that stays.
 * Viewers wait for #10, #11 and #12.
 *
 * @param {object} t
 * @param {{ places: number, inputs?: object, stdin?: object }} options - The encoders allowed, what differs in the input owner, and what the
 *   process reads its input from.
 */
function fedPieceByPiece(t, { places, inputs, stdin }) {
  const children = [];
  t.mock.method(childProcess, "spawn", () => {
    children.push(Object.assign(fakeProcess(), stdin ? { stdin } : {}));
    return children.at(-1);
  });
  syncBuiltinESMExports();
  const state = { ready: numbersOf([0, 9]), firstByteWaitSec: 6.22, killCostSec: 0.70,
    windows: windowsOf([0, 9, 1, null], [10, 12, 100, 0], [13, 20, 98, 10], [21, PIECES - 1, 90, 94]) };
  const { manager, working, lines } = outputOver(t, state, inputs);
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const { encodeOrchestrator } = manager;
  encodeOrchestrator.maxRunsFor = () => 1;
  encodeOrchestrator.reconcile();
  encodeOrchestrator.maxRunsFor = () => places;
  const [run] = encodeOrchestrator.runsOn(OUTPUT_KEY);
  assert.deepEqual({ from: run.from, orderedTo: run.orderedTo }, { from: 10, orderedTo: PIECES - 1 });
  const [child] = children;
  return { run, child, working, encodeOrchestrator, encodeRuns: manager.encodeRuns, lines,
    makes: (maker, index) => {
      maker.noteProduced(index);
      state.ready = [...state.ready, index];
    },
    until: async what => {
      for (let turn = 0; turn < 50 && !what(); turn += 1) await setImmediate();
      assert.ok(what(), "the fixture must come to it");
      assert.equal(run.isAlive, true, "its process is still there");
    },
    /** The others at work once the plan is made: where each was started and the last piece it goes to. */
    othersAfterPlan: () => {
      encodeOrchestrator.reconcile();
      return encodeOrchestrator.runsOn(OUTPUT_KEY).filter(other => other.isAlive && other !== run).map(({ from, orderedTo }) => [from, orderedTo]);
    } };
}

/** Its input was closed after #10, because another held #11; that one has made #11 and is gone. */
async function closedBeforeAnother(t, places) {
  const fed = fedPieceByPiece(t, { places });
  const other = fed.working({ from: 11, to: 11, head: 11, ageSec: 5 });
  await fed.until(() => fed.child.stdin.writableEnded);
  fed.makes(other.run, 11);
  other.child.exit(0);
  return fed;
}

test("one whose input was closed before a piece another held is not counted on for what comes after, with that other gone", { timeout: 10_000 }, async t => {
  // Two are allowed. It still makes #10, and was ordered to the film's end; nobody else makes #12.
  const { child, othersAfterPlan } = await closedBeforeAnother(t, 2);
  assert.deepEqual(othersAfterPlan(), [[12, PIECES - 1]]);
  assert.deepEqual(child.signals, [], "it goes on with #10");
});

test("one whose input was closed before a piece another held takes no place after its last piece, with that other gone", { timeout: 10_000 }, async t => {
  const { run, child, makes, othersAfterPlan } = await closedBeforeAnother(t, 1);
  makes(run, 10);
  assert.deepEqual(othersAfterPlan(), [[12, PIECES - 1]], "the only place is free, and so is the film it was ordered to make");
  assert.deepEqual(child.signals, [], "it is left to end by itself");
});

test("one whose input could not be written keeps its place until its process is gone", { timeout: 10_000 }, async t => {
  // The input of #10 breaks off behind what the encoder needed for #10. Its end was not stated: it was ordered to the film's.
  const { take, ...rest } = fakeEncodeInputs();
  const breaksOff = async function* () {
    yield Buffer.alloc(1);
    throw new Error("the piece is no longer held");
  };
  const { run, child, makes, until, othersAfterPlan } = fedPieceByPiece(t, { places: 1,
    inputs: { ...rest, roadFrom: () => Infinity, take: (output, index) => ({ ...take(output, index), ...(index === 10 ? { stream: breaksOff } : {}) }) } });
  await until(() => child.stdin.destroyed);
  makes(run, 10);
  assert.deepEqual(othersAfterPlan(), [], "its place is taken");
  child.exit(1);
  assert.deepEqual(othersAfterPlan(), [[11, PIECES - 1]], "its place is free");
});

test("one that has made the piece it was given while the next is on its way keeps its place", { timeout: 10_000 }, async t => {
  // The process takes what is written when it reads on; `reads` lets it.
  const unread = [];
  const stdin = new Writable({ write(_chunk, _encoding, callback) { unread.push(callback); } });
  const { take, ...rest } = fakeEncodeInputs();
  const { run, child, makes, until, othersAfterPlan } = fedPieceByPiece(t, { places: 1, stdin,
    inputs: { ...rest, roadFrom: () => Infinity, take: (...asked) => ({ ...take(...asked), stream: async function* () { yield Buffer.alloc(1); } }) } });
  await until(() => unread.length === 1);
  unread[0]();
  await until(() => unread.length === 2);
  assert.equal(run.to, 11, "#11 is being written to it");
  for (const index of [10, 11]) makes(run, index);
  assert.deepEqual(othersAfterPlan(), [], "it goes on with #12");
  assert.deepEqual(child.signals, []);
});

/**
 * An encoder at #10 that has read none of its input yet. The test lets the input of #10 through: with nothing to give after it `closes` it, and
 * otherwise `gives11`, of which it reads nothing. `asked` says how many plans were asked for since it was read last.
 */
function closedByHand(t) {
  const { take, ...rest } = fakeEncodeInputs();
  let letThrough;
  const through = new Promise(resolve => { letThrough = resolve; });
  const held = async function* () {
    await through;
    yield Buffer.alloc(1);
  };
  const unread = async function* () {
    await new Promise(() => {});
    yield Buffer.alloc(1);
  };
  const fed = fedPieceByPiece(t, { places: 1,
    inputs: { ...rest, roadFrom: () => Infinity, take: (output, index) => ({ ...take(output, index), stream: index === 10 ? held : unread }) } });
  let plans = 0;
  fed.encodeRuns.planEncodersSoon = () => { plans += 1; };
  return { ...fed,
    asked: () => {
      const since = plans;
      plans = 0;
      return since;
    },
    gives11: async () => {
      letThrough();
      await fed.until(() => fed.run.to === 11);
    },
    closes: async () => {
      assert.equal(fed.child.stdin.writableEnded, false);
      letThrough();
      await fed.until(() => fed.child.stdin.writableEnded);
      assert.equal(fed.run.to, 10, "no other piece was given to it");
    } };
}

test("a plan is asked for when the input closes, where nothing said at the last piece that it was the last", { timeout: 10_000 }, async t => {
  const { run, working, makes, asked, closes } = closedByHand(t);
  // Another has made #11 and is gone, so there is nothing to give it after #10; that is found when its input is asked for.
  const other = working({ from: 11, to: 11, head: 11, ageSec: 5 });
  makes(other.run, 11);
  other.child.exit(0);
  makes(run, 10);
  assert.equal(asked(), 0, "as far as is known it goes on");
  await closes();
  assert.equal(asked(), 1);
});

test("a plan is asked for at the last piece before another's, and again when the input closes with that other gone", { timeout: 10_000 }, async t => {
  const { run, working, makes, asked, closes } = closedByHand(t);
  const other = working({ from: 11, to: 11, head: 11, ageSec: 5 });
  makes(run, 10);
  assert.equal(asked(), 1);
  // With that one gone it counts as going on again, until its input closes.
  makes(other.run, 11);
  other.child.exit(0);
  await closes();
  assert.equal(asked(), 1);
});

test("no second plan is asked for when the input closes with that other still there", { timeout: 10_000 }, async t => {
  const { run, working, makes, asked, closes } = closedByHand(t);
  working({ from: 11, to: 11, head: 11, ageSec: 5 });
  makes(run, 10);
  assert.equal(asked(), 1);
  await closes();
  assert.equal(asked(), 0);
});

test("one that goes on where another held its road, and ends further on, asks for a plan there too", { timeout: 10_000 }, async t => {
  const { run, working, makes, asked, gives11 } = closedByHand(t);
  const other = working({ from: 11, to: 11, head: 11, ageSec: 5 });
  working({ from: 12, to: 12, head: 12, ageSec: 5 });
  makes(run, 10);
  assert.equal(asked(), 1);
  // That one is gone and has made nothing, so #11 is given; the one behind it holds #12.
  other.child.exit(1);
  await gives11();
  makes(run, 11);
  assert.equal(asked(), 1);
});

test("the machine counts for an output those at work, and not an ended one", t => {
  const { ended, atWorkByOutput } = onEncodeRuns(t, LOGGED[0]);
  assert.equal(ended.run.isAlive, true, "its process is still there");
  assert.deepEqual(atWorkByOutput(), [[OUTPUT_KEY, 2]]);
});

test("with nobody but an ended one there, the log says that nobody makes the piece waited for", { timeout: 10_000 }, async t => {
  const { run, makes, encodeOrchestrator, lines, othersAfterPlan } = await closedBeforeAnother(t, 1);
  makes(run, 10);
  encodeOrchestrator.admission = { placesFor: () => ({ runs: 0, because: "the machine" }) };
  assert.deepEqual(othersAfterPlan(), [], "the machine has room for none");
  assert.ok(lines.some(line => line.startsWith(`encode: #12 of ${OUTPUT_KEY} is wanted and NO ENCODER IS MAKING IT`)), lines.join("\n"));
});

/** One allowed, and one that has made #10..#12 whose process is still there. A viewer waits for #13, which is made, as all up to #19 is. */
const besideAnEndedOne = t => {
  const { manager: { encodeOrchestrator }, working } = outputOver(t, { ready: numbersOf([0, 19]), firstByteWaitSec: 6.22, killCostSec: 0.70,
    windows: windowsOf([0, 12, 1, null], [13, 13, 100, 0], [14, 24, 98, 10], [25, PIECES - 1, 90, 125]) });
  encodeOrchestrator.maxRunsFor = () => 1;
  return { encodeOrchestrator, working, ended: working({ from: 10, to: 12, head: 13, ageSec: 20 }) };
};

test("a start is not held back for an ended one, which makes nothing more urgent", t => {
  const { encodeOrchestrator, ended } = besideAnEndedOne(t);
  encodeOrchestrator.reconcile();
  const started = encodeOrchestrator.runsOn(OUTPUT_KEY).filter(run => run !== ended.run).map(({ from }) => from);
  assert.equal(ended.run.isAlive, true, "its process is still there");
  assert.deepEqual(started, [20]);
});

test("an encoder at work is not paused for an ended one, which makes nothing more urgent", t => {
  const { encodeOrchestrator, working } = besideAnEndedOne(t);
  const { child } = working({ from: 20, to: 40, head: 20, ageSec: 2 });
  encodeOrchestrator.reconcile();
  assert.deepEqual(child.signals, []);
});

for (const beside of ["with an encoder at work beside it", "alone"]) {
  test(`an ended one that was paused is let go, for a stopped process cannot end: ${beside}`, t => {
    const { encodeOrchestrator, working, ended } = besideAnEndedOne(t);
    if (beside !== "alone") working({ from: 20, to: 40, head: 20, ageSec: 2 });
    ended.run.pause("it was behind another before it ended");
    assert.equal(ended.run.isSuspended, true);
    encodeOrchestrator.shareTheMachine();
    assert.deepEqual(ended.child.signals, ["SIGSTOP", "SIGCONT"]);
  });
}

test("behind a more urgent encoder one at work is paused and stays so, and an ended one is not paused", t => {
  const { encodeOrchestrator, working } = besideAnEndedOne(t);
  working({ from: 20, to: 24, head: 20, ageSec: 2 });
  const [ended, atWork] = [{ from: 25, to: 29, head: 30 }, { from: 40, to: 50, head: 40 }].map(run => working({ ...run, ageSec: 20 }));
  for (const when of ["at once", "and when asked again"]) {
    encodeOrchestrator.shareTheMachine();
    assert.deepEqual({ atWork: atWork.child.signals, ended: ended.child.signals }, { atWork: ["SIGSTOP"], ended: [] }, when);
  }
});

/** Stretches of four pieces that nobody has made yet, from the one the viewer waits for on; the rest of the film is made. */
const STRETCHES = [[10, 13], [20, 23], [30, 33], [40, 43], [50, 53], [60, 63]];
const OTHER_OUTPUT_KEY = "ended-run:fmt=fmp4:grid=kf@0:audio-only:a=0/0/aac";

/**
 * Outputs planned as production plans them, with a viewer on each who waits for #10 unless said otherwise: nothing here asks for a plan but `begin`. Every encoder is
 * started by the real `EncodeRuns` over a fake process that stays until it is told to end, or `exit` ends it.
 *
 * @param {object} t
 * @param {{ places?: number, keys?: string[], stretches?: number[][], watching?: number[] }} [options] - The encoders allowed on each output, the
 *   outputs, what nobody has made yet, and the piece each viewer waits for.
 */
async function wired(t, { places = 1, keys = [OUTPUT_KEY], stretches = STRETCHES, watching = [10] } = {}) {
  const children = [];
  t.mock.method(childProcess, "spawn", () => {
    children.push(fakeProcess());
    return children.at(-1);
  });
  syncBuiltinESMExports();
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  const { manager, cleanup } = managerWithOwnStore({ encodeInputs: { ...fakeEncodeInputs(), roadFrom: () => Infinity, withdrawUnplaced() {} } });
  const { encodeOrchestrator, encodeRuns } = manager;
  const settled = async () => { for (let turn = 0; turn < 8; turn += 1) await setImmediate(); };
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    await settled();
    cleanup();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const unmade = numbersOf(...stretches);
  const ready = new Map(keys.map(key => [key, numbersOf([0, PIECES - 1]).filter(index => !unmade.includes(index))]));
  manager.segmentStore.provenNumbers = key => ready.get(key) ?? [];
  Object.assign(encodeOrchestrator, { maxRunsFor: () => places, startingSpeedFor: () => SPEED_X, admission: null });
  encodeOrchestrator.noteStartupCosts({ firstByteWaitSec: 6.22, killCostSec: 0.70 });
  let plans = 0;
  const reconcile = encodeOrchestrator.reconcile.bind(encodeOrchestrator);
  encodeOrchestrator.reconcile = () => { plans += 1; reconcile(); };
  for (const [number, key] of keys.entries()) {
    const session = outputOn(manager, { id: `574000000000002${number}`, key, spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }), segmentCount: PIECES,
      file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "video.mkv" }).learn({ durationSeconds: PIECES * PIECE_SECONDS }),
      timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS), cutGrid: "keyframe" }) });
    for (const segment of watching) {
      manager.viewers.of(session, `viewer-at-${segment}`).position = { segment, seconds: segment * PIECE_SECONDS, at: Date.now() };
    }
  }
  /** Every encoder started, with its process. @type {{ key: string, run: object, child: object }[]} */
  const started = [];
  const make = encodeOrchestrator.makeRun;
  encodeOrchestrator.makeRun = order => {
    const run = make(order);
    if (run?.refused === undefined) started.push({ key: order.address, run, child: children.at(-1) });
    return run;
  };
  return { started, settled, lines,
    plansMade: () => plans,
    begin: async () => { encodeRuns.planEncodersSoon(); await settled(); },
    /** The encoder makes these pieces, one after the other: each is in the store when the run is told of it. */
    makes: async ({ key, run }, ...pieces) => {
      for (const piece of pieces) {
        ready.set(key, [...ready.get(key), piece]);
        run.noteProduced(piece);
        await settled();
      }
    } };
}

const stretchesOf = started => started.map(({ run }) => [run.from, run.orderedTo]);
/** What each was told to end by; a pause for a more urgent one is not an end. */
const stopsOf = (...encoders) => encoders.map(({ child }) => child.signals.filter(signal => signal !== "SIGSTOP" && signal !== "SIGCONT"));

test("an encoder that makes its last piece has the next one started, with its own process still there and nobody else asking", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t);
  await begin();
  assert.deepEqual(stretchesOf(started), [STRETCHES[0]]);
  await makes(started[0], 10, 11, 12);
  assert.deepEqual(stretchesOf(started), [STRETCHES[0]], "it still has #13 to make");
  await makes(started[0], 13);
  assert.equal(started[0].run.isAlive, true, "its process is still there");
  assert.deepEqual(stretchesOf(started), STRETCHES.slice(0, 2));
});

test("the last piece asks for one plan, also when the run is told of it again", { timeout: 10_000 }, async t => {
  const { started, begin, makes, settled, plansMade } = await wired(t);
  await begin();
  await makes(started[0], 10);
  const before = plansMade();
  await makes(started[0], 11, 12);
  assert.equal(plansMade() - before, 0, "pieces before the last change nothing the plan decides by");
  await makes(started[0], 13);
  assert.equal(plansMade() - before, 1);
  // A piece that is served is told to its run each time.
  started[0].run.noteProduced(13);
  await settled();
  assert.equal(plansMade() - before, 1);
});

test("an ended one whose process is still there is stopped when one started later has made its first piece, and not before", { timeout: 10_000 }, async t => {
  const { started, begin, makes, lines } = await wired(t);
  await begin();
  await makes(started[0], 10, 11, 12, 13);
  await begin();
  const [ended, next] = started;
  assert.equal(next?.run.from, 20, "the fixture must start the next one");
  assert.deepEqual(stopsOf(ended), [[]], "the next one has made nothing yet");
  next.run.noteProduced(22);
  assert.deepEqual(stopsOf(ended), [[]], "it is told of a piece further on, and its own first is still to come");
  await makes(next, 20);
  assert.deepEqual(stopsOf(ended, next), [["SIGTERM"], []]);
  await makes(next, 21);
  assert.deepEqual(stopsOf(ended), [["SIGTERM"]], "it is told once");
  assert.ok(lines.some(line => line.startsWith("encode-run stopped #10..#13 ") &&
    line.includes(": it has made its last piece, and #20, started after it, has made its first")), lines.join("\n"));
});

test("processes that do not end after their last piece do not add up while somebody watches", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t);
  for (const [number, [from, to]] of STRETCHES.entries()) {
    await begin();
    assert.equal(started[number]?.run.from, from, "the fixture must start the next one");
    await makes(started[number], ...numbersOf([from, to]));
  }
  assert.deepEqual(stopsOf(...started), [...STRETCHES.slice(1).map(() => ["SIGTERM"]), []]);
});

test("an ended one whose process ends by itself before the next one's first piece gets no signal", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t);
  await begin();
  await makes(started[0], 10, 11, 12, 13);
  await begin();
  started[0].child.exit(0);
  await makes(started[1], 20);
  assert.deepEqual(stopsOf(...started), [[], []]);
});

test("an encoder that has not ended is not stopped for the first piece of one started later", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t, { places: 2 });
  await begin();
  assert.equal(started.length, 2, "the fixture must start two");
  const [first, second] = started;
  // The first has made nothing, then all but its last piece.
  await makes(second, second.run.from);
  await makes(first, ...numbersOf([first.run.from, first.run.orderedTo - 1]));
  assert.deepEqual(stopsOf(first, second), [[], []]);
});

test("an ended one is not stopped by its own last piece where one started later is at work already", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t, { places: 2, stretches: [[10, 10], [20, 23], [30, 33]], watching: [10, 20] });
  await begin();
  assert.deepEqual(stretchesOf(started), [[10, 10], [20, 23]]);
  const [first, second] = started;
  await makes(second, 20);
  await makes(first, 10);
  assert.equal(first.run.head, first.run.orderedTo + 1, "it has ended");
  assert.deepEqual(stopsOf(first), [[]], "its process has had no time to end");
  await makes(second, 21, 22, 23);
  assert.deepEqual(stopsOf(first), [[]], "the later one had made its first piece before");
  assert.equal(started[2]?.run.from, 30, "the fixture must start a third");
  await makes(started[2], 30);
  assert.deepEqual(stopsOf(first, second), [["SIGTERM"], ["SIGTERM"]], "both have ended, and a later one has made its first piece since");
});

test("an ended one is not stopped for the first piece of one started before it", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t, { places: 2 });
  await begin();
  const [first, second] = started;
  await makes(second, ...numbersOf([second.run.from, second.run.orderedTo]));
  await makes(first, first.run.from);
  assert.deepEqual(stopsOf(second), [[]]);
});

test("an ended one is not stopped for the first piece of a later one on another output", { timeout: 10_000 }, async t => {
  const { started, begin, makes } = await wired(t, { keys: [OUTPUT_KEY, OTHER_OUTPUT_KEY] });
  await begin();
  const ended = started.find(({ key }) => key === OUTPUT_KEY), other = started.find(({ key }) => key === OTHER_OUTPUT_KEY);
  assert.ok(started.indexOf(other) > started.indexOf(ended), "the fixture must start the other output's later");
  await makes(ended, ...numbersOf([ended.run.from, ended.run.orderedTo]));
  await makes(other, other.run.from);
  assert.deepEqual(stopsOf(ended), [[]]);
});

/** From the last piece an encoder published to the end of its process, seconds: 1.15, 1.32 and 0.98 in the three logged states. */
const ENDED_STAYS_SEC = 1.1;
const evenly = (length, end) => Array.from({ length: end / length + 1 }, (_, index) => index * length);

const LAYOUTS = [
  { name: "one viewer", viewers: [34] },
  { name: "two viewers near each other", viewers: [2, 45] },
  { name: "two viewers far from each other", viewers: [2, 163] },
  { name: "a viewer and a paused one far from them", viewers: [2, 163], paused: [1] }
];

for (const { name, ...layout } of LAYOUTS) {
  test(`no encoder loses its place to one that has ended while a film is played: ${name}`, () => {
    const broken = [];
    for (const [pieces, end] of [[4, 240], [10, 400]]) for (const road of [2, 4, Infinity]) for (const speedX of [1.6, 5]) {
      for (const firstByteWaitSec of [1, 6.89]) for (const maxRuns of [1, 2, 3]) {
        const { lostToEnded, thrownAway, idle, unmade } = playOver({ ...layout, boundaries: evenly(pieces, end), road, speedX, firstByteWaitSec, maxRuns,
          endedStaysSec: ENDED_STAYS_SEC });
        const lost = { "stopped for an ended one": lostToEnded, "stopped before the first piece": thrownAway, "nobody at work while a viewer waits": idle,
          "never made": unmade };
        for (const [what, { length }] of Object.entries(lost)) {
          if (length > 0) broken.push(`pieces of ${pieces} s, input of ${road}, ${speedX}x, first piece ${firstByteWaitSec} s, ${maxRuns} encoders: ${length} ${what}`);
        }
      }
    }
    assert.deepEqual(broken, []);
  });
}
