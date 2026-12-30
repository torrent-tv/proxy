/**
 * @file The memory report walks the mappings for a new height only, and its
 * readings do not overlap (torrent-tv/meta#591, OpenSpec change
 * `memory-mappings-on-growth`).
 *
 * The walk of `/proc/self/smaps` runs on the main thread and is diagnostics
 * only. It is due when anonymous memory is, by the step that earns a line, above
 * the most that was broken down before, and otherwise once in the quiet
 * interval.
 *
 * The clock is mocked and every read of `/proc` the check is about is a fake;
 * no torrent is started. The namespace import keeps a missing export a failing
 * case instead of a failure to load the file.
 */

import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";

import * as memoryReport from "../../services/storage/memory-report.js";
import { settle } from "./helpers/wait.js";

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 5_000;

const MiB = 1024 * 1024;
const INTERVAL_MS = 1_000;
const STEP = 25 * MiB;
const QUIET_MS = 60_000;

// ── `mappingsAreDue` (AC-1) ──────────────────────────────────────────────────

/** A breakdown at 600 MiB, one second ago. */
const due = (over) => memoryReport.mappingsAreDue({
  anonymousBytes: 600 * MiB,
  sinceWalkMs: INTERVAL_MS,
  mostBrokenDownBytes: 600 * MiB,
  changeBytes: STEP,
  quietMs: QUIET_MS,
  ...over
});

test("memory that fell, or rose back to a height already broken down, does not call for the mappings",
  () => {
    assert.equal(due({ anonymousBytes: 600 * MiB }), false);
    assert.equal(due({ anonymousBytes: 500 * MiB }), false);
    assert.equal(due({ anonymousBytes: 100 * MiB }), false, "a fall of any size");
  });

test("a height one step above the most broken down calls for the mappings, and one byte less does not",
  () => {
    assert.equal(due({ anonymousBytes: 625 * MiB }), true);
    assert.equal(due({ anonymousBytes: 625 * MiB - 1 }), false);
  });

test("the quiet interval passed calls for the mappings, and one millisecond less does not",
  () => {
    assert.equal(due({ anonymousBytes: 500 * MiB, sinceWalkMs: QUIET_MS }), true);
    assert.equal(due({ anonymousBytes: 500 * MiB, sinceWalkMs: QUIET_MS - 1 }), false);
  });

test("a figure that is not finite calls for the mappings", () => {
  for (const unknown of [null, undefined, Number.NaN]) {
    assert.equal(due({ anonymousBytes: unknown }), true, `anonymousBytes ${unknown}`);
    assert.equal(due({ mostBrokenDownBytes: unknown }), true, `mostBrokenDownBytes ${unknown}`);
  }
  assert.equal(due({ mostBrokenDownBytes: Number.NEGATIVE_INFINITY }), true);
});

// ── The report itself ────────────────────────────────────────────────────────

/**
 * A report over a mocked clock and a fake `/proc`: `anonymousBytes` is what the
 * next reading of the rollup finds (null: the rollup does not state it), and
 * `rollups` counts the readings begun.
 *
 * @param {object} t - The test context.
 * @param {{ rollup?: () => Promise<void> }} [options] - `rollup` is awaited by
 *   each reading of the rollup before it answers.
 */
function reportOver(t, { rollup = async () => {}, anonymousBytes = 600 * MiB } = {}) {
  const state = { anonymousBytes, rollups: 0, walks: 0, lines: [], failLines: 0 };
  const original = fsPromises.readFile;
  const mocked = t.mock.method(fsPromises, "readFile", async (file, ...rest) => {
    if (file === "/proc/self/smaps_rollup") {
      state.rollups += 1;
      const found = state.anonymousBytes;
      await rollup();
      return found === null ? "" : `Anonymous: ${found / 1024} kB\n`;
    }
    if (file === "/proc/self/smaps") {
      state.walks += 1;
      return "7f0000000000-7f0000040000 rw-p 00000000 00:00 0\nRss: 256 kB\n";
    }
    return original(file, ...rest);
  });
  syncBuiltinESMExports();

  // Resident memory moves by more than a step at every reading, so every
  // reading writes its line.
  const usage = process.memoryUsage();
  let reading = 0;
  t.mock.method(process, "memoryUsage", () => {
    reading += 1;
    return { ...usage, rss: (reading % 2 === 0 ? 400 : 300) * MiB };
  });
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: new Date("2026-12-26T00:00:00Z") });

  const report = memoryReport.startMemoryReport({
    logger: {
      info(line) {
        if (state.failLines > 0) {
          state.failLines -= 1;
          throw new Error("fixture: the line cannot be written");
        }
        state.lines.push(line);
      },
      warn() {},
      error() {}
    },
    intervalMs: INTERVAL_MS
  });
  t.after(() => {
    report.stop();
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  return state;
}

/** Lets one interval pass and everything it began run. */
async function passInterval(t) {
  t.mock.timers.tick(INTERVAL_MS);
  await settle(2);
}

/** For each anonymous figure in turn, one interval: true where its line has the mappings. */
async function walkedAt(t, state, figures) {
  const walked = [];
  for (const figure of figures) {
    state.anonymousBytes = figure;
    const before = state.lines.length;
    await passInterval(t);
    assert.equal(state.lines.length, before + 1, "one line for each reading");
    walked.push(state.lines.at(-1).includes("mappings=["));
  }
  return walked;
}

/** A report whose first reading, at 600 MiB, has been written with the mappings. */
async function reportAt600(t) {
  const state = reportOver(t);
  await settle(2);
  assert.equal(state.lines.length, 1);
  assert.ok(state.lines[0].includes("mappings=["), "the first reading breaks the memory down");
  return state;
}

test("memory that swings below a height already broken down is written without reading the mappings",
  { timeout: BOUND }, async (t) => {
    const state = await reportAt600(t);

    const walked = await walkedAt(t, state, [500 * MiB, 600 * MiB, 500 * MiB, 600 * MiB]);

    assert.deepEqual(walked, [false, false, false, false]);
    assert.equal(state.walks, 1);
  });

test("the next line after a rise to a new height has the mappings",
  { timeout: BOUND }, async (t) => {
    const state = await reportAt600(t);

    const walked = await walkedAt(t, state, [500 * MiB, 624 * MiB, 625 * MiB, 600 * MiB]);

    assert.deepEqual(walked, [false, false, true, false]);
  });

test("the quiet interval brings the mappings again and does not lower the height broken down",
  { timeout: BOUND }, async (t) => {
    const state = await reportAt600(t);
    const beforeQuiet = QUIET_MS / INTERVAL_MS - 1;

    const quiet = await walkedAt(t, state, new Array(beforeQuiet).fill(600 * MiB));
    assert.deepEqual(quiet, new Array(beforeQuiet).fill(false));
    const walked = await walkedAt(t, state, [500 * MiB, 600 * MiB, 625 * MiB]);

    assert.deepEqual(walked, [true, false, true]);
  });

test("a first figure that is not known is not taken for 0 nor kept as the height broken down",
  { timeout: BOUND }, async (t) => {
    const state = reportOver(t, { anonymousBytes: null });
    await settle(2);
    assert.ok(state.lines[0].includes("mappings=["), "the first reading breaks the memory down");

    // Both below one step above 0.
    const walked = await walkedAt(t, state, [10 * MiB, 10 * MiB]);

    assert.deepEqual(walked, [true, false]);
  });

// ── Readings do not overlap (AC-2) ───────────────────────────────────────────

/** Reads of the rollup that wait until the check lets them go. */
function heldRollup() {
  const waiting = [];
  return {
    rollup: () => new Promise((resolve) => waiting.push(resolve)),
    release: () => { for (const resolve of waiting.splice(0)) resolve(); }
  };
}

test("while a reading waits, passing intervals begin none, and the next interval after it does",
  { timeout: BOUND }, async (t) => {
    const held = heldRollup();
    const state = reportOver(t, { rollup: held.rollup });
    await settle(2);
    assert.equal(state.rollups, 1);

    for (let interval = 0; interval < 3; interval += 1) await passInterval(t);
    assert.equal(state.rollups, 1, "a reading began while the one before it was waiting");
    assert.equal(state.lines.length, 0);

    held.release();
    await settle(2);
    assert.equal(state.lines.length, 1);
    assert.equal(state.rollups, 1, "no reading is made up for the intervals that passed");
    await passInterval(t);
    assert.equal(state.rollups, 2);
    held.release();
    await settle(2);
  });

test("a reading that throws does not stop the series",
  { timeout: BOUND }, async (t) => {
    const held = heldRollup();
    const state = reportOver(t, { rollup: held.rollup });
    state.failLines = 1;
    await settle(2);
    await passInterval(t);
    assert.equal(state.rollups, 1, "a reading began while the one before it was waiting");

    held.release();
    await settle(2);
    assert.equal(state.lines.length, 0, "the line of the first reading could not be written");
    await passInterval(t);
    assert.equal(state.rollups, 2);
    held.release();
    await settle(2);
    assert.equal(state.lines.length, 1);
  });
