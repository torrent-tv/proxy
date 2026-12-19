/**
 * @file A speed reading of a run built by `EncodeRuns` carries the set of
 * outputs running when it was taken, or none when that set changed since the
 * run's previous reading (torrent-tv/meta#257).
 *
 * The real `EncodeRuns`, `EncodeOrchestrator` and `EncodeInputs` are wired by
 * the manager helper as in `run-is-told-where-its-pieces-end.test.js`;
 * resolution, held ranges and reads are fakes and the encoder path names no
 * program, so a run that is built cannot open one. The run announces its
 * readings by the callback `EncodeRuns` gave it. Nothing here reaches a torrent.
 */

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { KeyframeTable } from "../../services/media/container/KeyframeTable.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const SESSION_ID = "2570000000000257";
const OUTPUT_KEY = "scope:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const OTHER_KEY = "scope:fmt=fmp4:grid=kf@0:audio-only:a=0/copy";
const PIECES = 264;
const TIMES = Array.from({ length: PIECES + 1 }, (_, index) => index * 4);
const HEADER = [5000, 5009];
const stretchOf = (from, to) => ({ kind: "result", sources: [{ sourceKey: "source-1", fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, from: TIMES[from], fileLength: 6000, ranges: [[from * 10, to * 10 + 9], HEADER],
    selections: [{ track: { type: "video" }, index: 0 }] } }] });

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/** A run built by the real `EncodeRuns` beside another that runs, and the output it belongs to. */
async function aRunBuiltByEncodeRuns(t) {
  mock.method(logger, "info", () => {});
  mock.method(logger, "warn", () => {});
  t.after(() => mock.restoreAll());
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from, to) => stretchOf(from, to),
    heldRanges: async () => [[0, 4999], HEADER],
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.alloc(end - start + 1)),
    reviseBudget: async () => inputs.allow(100_000),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  const { manager, root } = managerWithOwnStore({ planless: true, encodeInputs: inputs, ffmpegBin: "/nonexistent/ttv-257/no-encoder" });
  const session = outputOn(manager, {
    id: SESSION_ID,
    key: OUTPUT_KEY,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
    timeline: new Timeline({ boundaries: TIMES, cutGrid: "keyframe" }),
    keyframes: new KeyframeTable().learn({ times: TIMES.slice(0, -1), format: "matroska" }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "scope.mkv" }).learn({ durationSeconds: TIMES[PIECES] }),
    segmentCount: PIECES
  });
  t.after(async () => {
    inputs.forget(session);
    await manager.lifecycle.disposeAll();
    await rm(root, { recursive: true, force: true });
  });
  manager.encodeOrchestrator.setSegmentCount(OUTPUT_KEY, PIECES);
  manager.encodeOrchestrator.notePriorityMap(OUTPUT_KEY, [{ from: 187, to: 263, priority: 1, withinSeconds: 0 }]);
  const making = new EncodeRun({ address: OUTPUT_KEY, encoder: { name: "libx264", kind: "software" }, from: 187, to: 187,
    buildArgs: () => [], spawn: () => fakeProcess(), logger: silentLogger, lastSegmentIndex: () => PIECES - 1,
    because: "the piece before is being made" });
  manager.encodeOrchestrator.adopt(OUTPUT_KEY, making);
  assert.equal(inputs.take(session, 187, 263, 187), null, "preparation is never synchronous");
  await turns();
  manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, 188, 263, "a check asked for it");
  await turns();
  const made = manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, 188, 263, "a check asked for it");
  const run = made.refused === undefined ? made : null;
  assert.ok(run && run.from === 188, `the run built is ${run ? `#${run.from}..#${run.to}` : "none"}`);
  return { run, session, manager };
}

test("a reading carries the outputs running when it was taken when they are the same as at the run's previous reading", { timeout: 10_000, todo: "AC-3" }, async (t) => {
  const { run, session, manager } = await aRunBuiltByEncodeRuns(t);
  assert.equal(typeof manager.encodeOrchestrator.runningOutputs, "function", "the orchestrator cannot say which outputs are running");
  run.onSpeedMeasured({ speed: 2, at: 1000 });
  run.onSpeedMeasured({ speed: 2, at: 2000 });
  const running = manager.encodeOrchestrator.runningOutputs();
  assert.ok(running.includes(OUTPUT_KEY), "the output of the run is running");
  const [, second] = manager.encodeRuns.speedReadingsOf(session);
  assert.deepEqual([...second.scopeOutputs].sort(), [...running].sort());
});

test("a reading carries no scope when an output started running since the run's previous reading, and carries one again after", { timeout: 10_000, todo: "AC-3" }, async (t) => {
  const { run, session, manager } = await aRunBuiltByEncodeRuns(t);
  assert.equal(typeof manager.encodeOrchestrator.runningOutputs, "function", "the orchestrator cannot say which outputs are running");
  run.onSpeedMeasured({ speed: 2, at: 1000 });
  manager.encodeOrchestrator.adopt(OTHER_KEY, { id: "sound", from: 0, to: 99, head: 0, speedX: 1, isAlive: true, isSuspended: false, stop() {} });
  run.onSpeedMeasured({ speed: 2, at: 2000 });
  run.onSpeedMeasured({ speed: 2, at: 3000 });
  const [, changed, settled] = manager.encodeRuns.speedReadingsOf(session);
  assert.equal(changed.scopeOutputs, null, "the soundtrack's run began between the two readings");
  assert.deepEqual([...settled.scopeOutputs].sort(), [...manager.encodeOrchestrator.runningOutputs()].sort(),
    "from then on the set is the same at each reading");
  assert.ok(settled.scopeOutputs.includes(OTHER_KEY));
});
