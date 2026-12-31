/**
 * @file A run's open is measured from a speed that does not contain it
 * (torrent-tv/meta#481).
 *
 * The open of a copied input is the time to the run's first piece less that
 * piece's encoding at a speed. A speed read from the run's start contains the
 * open, and the difference is 0 by algebra. What is checked: a speed reading
 * says whether it starts at a closed piece (`fromClosedPiece`), the output's
 * window keeps that, `openSpeedOf` picks the run's, then the output's, then
 * the host's startup speed, and the real `EncodeRuns` notes the open that
 * results and says which speed it used.
 *
 * Nothing here reaches a torrent or an encoder: the run's process is
 * `fakeProcess`, handed to `EncodeRuns` where it spawns, the clock is the
 * test's (`Date` is stood and moved by hand), resolution, held ranges and reads
 * are fakes, and the output's pieces are one-byte files the test writes.
 */

import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import * as runOpen from "../../services/encode/run-open.js";
import { RunCosts } from "../../services/encode/run-costs.js";
import { SpeedReadings } from "../../services/encode/SpeedReadings.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { KeyframeTable } from "../../services/media/container/KeyframeTable.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { fakeProcess, measureSpeed, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

// ----------------------------------------------------- a reading's statement

test("every reading of a run is taken from a closed piece, the first piece of the run giving none", () => {
  const clock = { at: 1_000_000 };
  const run = startRunOn({ outputKey: "reading-flag" }, { producing: false, clock });
  const readings = [];
  run.onSpeedMeasured = (reading) => readings.push(reading);
  measureSpeed(run, 10, clock);
  // Three names are said and a piece is published when the next is named: two are published, and the first is the run's first piece.
  assert.deepEqual(readings.map(({ fromClosedPiece, speed }) => [fromClosedPiece, speed]), [[true, 10]],
    "one reading, from the second published piece; the first piece's was not told");
  assert.equal(run.speedReading.fromClosedPiece, true, "the run's newest reading says so too");
});

test("the output's window keeps what a reading says of its baseline", () => {
  const output = {};
  const window = new SpeedReadings(120);
  window.note(output, { speed: 12, at: 1000, fromClosedPiece: true });
  window.note(output, { speed: 3, at: 2000, fromClosedPiece: false });
  assert.deepEqual(window.windowOf(output).map(({ speed, fromClosedPiece }) => [speed, fromClosedPiece]),
    [[12, true], [3, false]]);
});

// ---------------------------------------------------------- the choice of speed

/** @param {object} [parts] */
const choose = (parts) => runOpen.openSpeedOf({ runReading: null, outputReadings: [], startupSpeed: 0, ...parts });
const closed = (speed) => ({ speed, at: 1, fromClosedPiece: true });
const fromStart = (speed) => ({ speed, at: 2, fromClosedPiece: false });

test("a reading the run took between two closed pieces is its speed, before the output's and the host's", () => {
  assert.equal(typeof runOpen.openSpeedOf, "function", "run-open.js exports no openSpeedOf");
  assert.deepEqual(choose({ runReading: closed(10), outputReadings: [closed(12)], startupSpeed: 20 }),
    { speed: 10, source: "run" });
});

test("the output's newest reading from a closed piece is used, not a newer one from a run's start", () => {
  assert.equal(typeof runOpen.openSpeedOf, "function", "run-open.js exports no openSpeedOf");
  const window = [closed(8), closed(12), fromStart(3)];
  assert.deepEqual(choose({ runReading: fromStart(3), outputReadings: window, startupSpeed: 20 }),
    { speed: 12, source: "output" });
});

test("the host's startup speed is used when no reading came from a closed piece", () => {
  assert.equal(typeof runOpen.openSpeedOf, "function", "run-open.js exports no openSpeedOf");
  assert.deepEqual(choose({ runReading: fromStart(3), outputReadings: [fromStart(3)], startupSpeed: 20 }),
    { speed: 20, source: "startup" });
});

test("with no speed at all there is no choice", () => {
  assert.equal(typeof runOpen.openSpeedOf, "function", "run-open.js exports no openSpeedOf");
  assert.equal(choose({ runReading: fromStart(3), outputReadings: [fromStart(3)], startupSpeed: 0 }), null);
  assert.equal(choose({ startupSpeed: Number.NaN }), null);
  assert.equal(choose({ runReading: null, outputReadings: [], startupSpeed: undefined }), null);
});

test("a reading with no speed, or that does not say it came from a closed piece, is not used", () => {
  assert.equal(typeof runOpen.openSpeedOf, "function", "run-open.js exports no openSpeedOf");
  assert.deepEqual(choose({ runReading: { speed: 0, at: 3, fromClosedPiece: true }, outputReadings: [closed(12)] }),
    { speed: 12, source: "output" });
  assert.deepEqual(choose({ runReading: { speed: 9, at: 3 }, outputReadings: [{ speed: 7, at: 1 }], startupSpeed: 20 }),
    { speed: 20, source: "startup" });
  assert.deepEqual(choose({ outputReadings: [closed(12), { speed: 0, at: 5, fromClosedPiece: true }] }),
    { speed: 12, source: "output" });
});

// ------------------------------------------------------- the open EncodeRuns notes

const OUTPUT_KEY = "open-measured:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const HEADER = [5000, 5009];
const START_MS = 1_800_000_000_000;

/**
 * The real `EncodeRuns` on an output copying its picture, whose runs spawn
 * `fakeProcess` and whose `Date` stands until the test moves it. The output's
 * pieces are `pieceSeconds` long.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ pieceSeconds: number, startupSpeed?: number }} params - The host's startup speed for the output; absent, none is measured.
 */
async function rig(t, { pieceSeconds, startupSpeed, packets = false }) {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(line); });
  t.mock.method(logger, "warn", (line) => { lines.push(`WARN ${line}`); });
  const children = [];
  t.mock.method(childProcess, "spawn", () => { const child = fakeProcess(); children.push(child); return child; });
  syncBuiltinESMExports();
  t.mock.timers.enable({ apis: ["Date"], now: START_MS });
  const pieces = 20;
  const times = Array.from({ length: pieces + 1 }, (_, index) => index * pieceSeconds);
  const stretchOf = (from, to) => ({ kind: "result", sources: [{ sourceKey: "source-1", fileIndex: 0, timeShiftSeconds: 0,
    input: { original: true, demuxer: "matroska", from: times[from], fileLength: 6000, ranges: [[from * 10, to * 10 + 9], HEADER],
      selections: [{ track: { type: "video" }, index: 0 }] } }] });
  // Stretches are sized from a copy rate and an open (`RunCosts`): one byte
  // per millisecond and an open of 100 s, so a run is given as many pieces as
  // it is asked for. They are the admission's own; the open this test checks
  // is the one `EncodeRuns` notes to the orchestrator.
  const copy = { at: 0 };
  const costs = new RunCosts();
  const inputs = new EncodeInputs({ matroskaIdOf,
    openOf: (asked) => costs.openOf(asked.outputKey),
    resolve: async (_output, from, to) => stretchOf(from, to),
    heldRanges: async () => [[0, 4999], HEADER],
    now: () => copy.at,
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => {
      copy.at += end - start + 1;
      return Buffer.alloc(end - start + 1);
    }),
    reviseBudget: async () => inputs.allow(100_000),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  // No program is there: a run that is built cannot start an encoder.
  const { manager, root } = managerWithOwnStore({ planless: true, encodeInputs: packets ? fakeEncodeInputs() : inputs, ffmpegBin: "/nonexistent/ttv-481/no-encoder" });
  const session = outputOn(manager, {
    id: "4810000000000005",
    key: OUTPUT_KEY,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
    timeline: new Timeline({ boundaries: times, cutGrid: "keyframe" }),
    keyframes: new KeyframeTable().learn({ times: times.slice(0, -1), format: "matroska" }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "open.mkv" }).learn({ durationSeconds: times[pieces] }),
    // A format that judges nothing: the pieces are published as they are named.
    segmentFormat: { ...fmp4Format, id: "unjudged", mediaRangeSteps: undefined, needsSegmentRewrite: false },
    segmentCount: pieces
  });
  t.after(async () => {
    t.mock.timers.reset();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    inputs.forget(session);
    await manager.lifecycle.disposeAll();
    await rm(root, { recursive: true, force: true });
  });
  manager.encodeOrchestrator.setSegmentCount(OUTPUT_KEY, pieces);
  manager.encodeOrchestrator.notePriorityMap(OUTPUT_KEY, [{ from: 5, to: 19, priority: 1, withinSeconds: 0 }]);
  // What the host measured at startup, as the one function that says it.
  if (startupSpeed !== undefined) manager.encodeCost.startupSpeedForOutput = () => startupSpeed;
  inputs.take(session, 0, 0, 0);
  await turns();
  inputs.take(session, 0, 0, 0).release();
  await turns();
  costs.noteOpen(OUTPUT_KEY, 100);
  const noted = t.mock.method(manager.encodeOrchestrator, "noteOpen");
  let token = 0;
  return {
    lines,
    /** The most the output's open can have been, and forgetting what is known of its opens. */
    openAtMost: () => manager.encodeOrchestrator.openAtMostOf(OUTPUT_KEY),
    forgetOpens: () => manager.encodeOrchestrator.forgetOpens(OUTPUT_KEY),
    /** The opens the orchestrator was told, in order. */
    opens: () => noted.mock.calls.map((call) => call.arguments[1]),
    /** The speed readings the output's runs have told `EncodeRuns`, oldest first. */
    readings: () => manager.encodeRuns.speedReadingsOf(session),
    /** The line a run logged about its open. */
    openLine: () => lines.find((line) => /encode input of run #\d+\.\.#\d+ on .*: (opened in|open not measured)/.test(line)),
    openLines: () => lines.filter((line) => /encode input of run #\d+\.\.#\d+ on .*: (opened in|open not measured)/.test(line)),
    /**
     * A run of #from..#to whose pieces are named `afterMs` apart, each the
     * first after its predecessor; it exits 100 ms after the last. The input
     * opens in the time before the first name less its piece's encoding.
     */
    async run(from, to, afterMs, { reading = null } = {}) {
      if (!packets) assert.equal(inputs.take(session, from, to, from), null, "preparation is never synchronous");
      await turns();
      const made = manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, from, to, "a check asked for it");
      assert.ok(made.refused === undefined, `no run #${from}..#${to} was built`);
      token += 1;
      const child = children.at(-1);
      afterMs.forEach((wait, step) => {
        t.mock.timers.tick(wait);
        const name = `making-${from}r${token}-${String(from + step).padStart(5, "0")}.mp4`;
        writeFileSync(`${session.dirPath}/${name}`, "x");
        child.stdio[3].write(`${name}\n`);
      });
      // A reading told as the run tells one, for a run this rig's input cannot carry to a second piece.
      if (reading !== null) (made.run ?? made).onSpeedMeasured(reading);
      t.mock.timers.tick(100);
      child.exit(0);
      await turns();
      return made;
    }
  };
}

test("a one-piece run after a measured open yields that open, not 0", async (t) => {
  // Opens in 1.0 s, then 0.4 s of work for 8 s of film; the host's startup speed is 20x.
  const { run, opens } = await rig(t, { pieceSeconds: 8, startupSpeed: 20 });
  await run(5, 5, [1400]);
  assert.equal(opens().length, 1, `the open was noted ${opens().length} time(s)`);
  assert.ok(Math.abs(opens()[0] - 1.0) < 0.001, `noted an open of ${opens()[0]}s`);
});

test("the reading of a run's second piece states the set of outputs that ran since its first piece closed", async (t) => {
  // The set of running outputs is compared at each reading and a reading that states none is a rate of no
  // set, which the forecast never summarizes. The first piece's close is where the set is first marked,
  // though that piece gives no reading itself.
  const { run, readings } = await rig(t, { pieceSeconds: 4, startupSpeed: 20 });
  await run(5, 6, [1400, 400]);
  assert.ok(readings().length > 0, "the run's second piece gave a reading");
  assert.ok(Array.isArray(readings().at(-1).scopeOutputs), `scopeOutputs ${JSON.stringify(readings().at(-1).scopeOutputs)}`);
});

test("a two-piece run uses its own reading between the pieces", async (t) => {
  // Opens in 1.0 s; #5 and #6 of 4 s each close 1.4 s and 1.8 s in: 10x between them.
  const { run, opens } = await rig(t, { pieceSeconds: 4, startupSpeed: 20 });
  await run(5, 6, [1400, 400]);
  assert.equal(opens().length, 1);
  assert.ok(Math.abs(opens()[0] - 1.0) < 0.001, `noted an open of ${opens()[0]}s`);
});

test("another run of the output supplies the reading a one-piece run lacks", async (t) => {
  // An earlier run of the output read 12x between its pieces; this run's own
  // reading is its first, 6 s of film over its 2.0 s to the first piece: 3x.
  const { run, opens } = await rig(t, { pieceSeconds: 6, startupSpeed: 20 });
  await run(5, 6, [500, 500]);
  await run(9, 9, [2000]);
  assert.equal(opens().length, 2);
  assert.ok(Math.abs(opens()[0]) < 0.001, `the earlier run, whose open really is 0 (0.5 s to the piece, 6 s at 12x), noted ${opens()[0]}s`);
  assert.ok(Math.abs(opens()[1] - 1.5) < 0.001, `noted an open of ${opens()[1]}s: 2.0 s less 6 s at 12x`);
});

test("with no speed at all no open is noted", async (t) => {
  const { run, opens } = await rig(t, { pieceSeconds: 8, startupSpeed: 0 });
  await run(5, 5, [1400]);
  assert.deepEqual(opens(), [], "an open was noted from the run's own first reading");
});

test("an output the host measured no startup speed for is no different", async (t) => {
  const { run, opens } = await rig(t, { pieceSeconds: 8 });
  await run(5, 5, [1400]);
  assert.deepEqual(opens(), []);
});

// --------------------------------------------------------- the line says which speed

test("the open line names the host's startup speed", async (t) => {
  const { run, openLine } = await rig(t, { pieceSeconds: 8, startupSpeed: 20 });
  await run(5, 5, [1400]);
  assert.match(openLine() ?? "no line", /: opened in 1\.00s \(first piece named at 1400ms, 8\.000s of film at 20\.00x, speed of this host at startup\)$/);
});

test("the open line names the run's own speed", async (t) => {
  const { run, openLine } = await rig(t, { pieceSeconds: 4, startupSpeed: 20 });
  await run(5, 6, [1400, 400]);
  assert.match(openLine() ?? "no line", /: opened in 1\.00s \(first piece named at 1400ms, 4\.000s of film at 10\.00x, speed measured by this run between two closed pieces\)$/);
});

test("the open line names the output's speed", async (t) => {
  const { run, openLines } = await rig(t, { pieceSeconds: 6, startupSpeed: 20 });
  await run(5, 6, [500, 500]);
  await run(9, 9, [2000]);
  assert.match(openLines().at(-1) ?? "no line", /: opened in 1\.50s \(first piece named at 2000ms, 6\.000s of film at 12\.00x, speed of this output between two closed pieces\)$/);
});

test("without a speed the line says none was measured at startup either", async (t) => {
  const { run, openLine } = await rig(t, { pieceSeconds: 8, startupSpeed: 0 });
  await run(5, 5, [1400]);
  assert.match(openLine() ?? "no line", /: open not measured \(first piece named at 1400ms, 8\.000s of film, no speed measured between two closed pieces and none at startup\)$/);
});

// ----------------------------------------- the open noted at a reading, and the most it can have been (#574)

test("an open the first reading could not give is noted at a later one, once, and nothing is said before", async (t) => {
  // #5 closes 1.4 s in, #6 8 s after it: at 1x the piece's 8 s are more than 1.4 s. #7 0.1 s after that: 80x.
  const { run, opens, openLines } = await rig(t, { pieceSeconds: 8, startupSpeed: 20 });
  await run(5, 8, [1400, 8000, 100, 100]);
  assert.equal(opens().length, 1, `the open was noted ${opens().length} time(s)`);
  assert.ok(Math.abs(opens()[0] - 1.3) < 0.001, `noted an open of ${opens()[0]}s`);
  assert.equal(openLines().length, 1, openLines().join("\n"));
});

test("the most an open can have been is the latest run's time to its first piece, until the opens are forgotten", async (t) => {
  const { run, openAtMost, forgetOpens } = await rig(t, { pieceSeconds: 8 });
  assert.equal(openAtMost(), null);
  await run(5, 5, [1400]);
  await run(9, 9, [2000]);
  assert.equal(openAtMost(), 2);
  forgetOpens();
  assert.equal(openAtMost(), null);
});

// A run fed packet by packet takes an input only when it is ready (`next-packet-input.js`), so its time to the first
// piece holds no wait for one: it is never less than its open (torrent-tv/meta#574). What it is noted as, the open or
// the most it can have been, is not stated here; it is not less than the time less the piece.
const openKnown = (opens, openAtMost) => opens().at(-1) ?? openAtMost();

test("a run fed packet by packet knows its open from its first reading between closed pieces", async (t) => {
  // 1.4 s to the first piece of 4 s of film, at 10x: 0.4 s of it is the piece.
  const { run, opens, openAtMost } = await rig(t, { pieceSeconds: 4, startupSpeed: 20, packets: true });
  await run(5, 5, [1400], { reading: { speed: 10, at: START_MS + 1400, fromClosedPiece: true } });
  assert.ok(openKnown(opens, openAtMost) >= 0.999, `known of the open: ${openKnown(opens, openAtMost)}`);
});

test("a run fed packet by packet that read no speed knows its open at its end", async (t) => {
  // 1.4 s to the first piece of 4 s of film, at the host's 20x: 0.2 s of it is the piece.
  const { run, opens, openAtMost } = await rig(t, { pieceSeconds: 4, startupSpeed: 20, packets: true });
  await run(5, 5, [1400]);
  assert.ok(openKnown(opens, openAtMost) >= 1.199, `known of the open: ${openKnown(opens, openAtMost)}`);
});

test("a run fed packet by packet whose first piece takes longer than its time says the most its open was, once, at its end", async (t) => {
  // 1.4 s to the first piece of 4 s of film, read at 0.5x: the piece alone would take 8 s.
  const { run, opens, openAtMost, lines } = await rig(t, { pieceSeconds: 4, startupSpeed: 20, packets: true });
  const made = await run(5, 5, [1400], { reading: { speed: 0.5, at: START_MS + 1400, fromClosedPiece: true } });
  assert.equal(opens().length, 0, "no open can be derived");
  assert.ok(Math.abs(openAtMost() - 1.4) < 0.001, `the most the open can have been: ${openAtMost()}`);
  const said = lines.filter((line) => /fed packet by packet, opened in at most 1\.40s/.test(line));
  assert.equal(said.length, 1, `of #${(made.run ?? made).from}: said ${said.length} time(s)`);
});
