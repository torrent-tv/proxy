/**
 * @file The input admission answers how far a start's run would be given
 * input, without preparing anything (torrent-tv/meta#478).
 *
 * The plan prices a start as reaching `roadFrom(at)`. A run is made only from
 * a prepared input and, for an original input, ends at the stretch that was
 * prepared; so the road is the end of that stretch, `at` when none is
 * prepared (the least any original input is admitted with), and unbounded for
 * a packet input, whose run grows past its first piece.
 *
 * Nothing here reaches a torrent or an encoder: resolution, held ranges and
 * reads are fakes, and the runs are fake processes.
 */

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { logger } from "../../utils/logger.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

// Segment k of an original file is the ten bytes at 10k; the header and index
// are ten bytes at 5000 that every stretch needs once (the file of
// `encode-inputs.test.js`).
const HEADER = [5000, 5009];
const stretchOf = (from, to) => ({ kind: "result", sources: [{ sourceKey: "film", fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, from, fileLength: 6000, ranges: [[from * 10, to * 10 + 9], HEADER],
    selections: [{ track: { type: "video" }, index: 0 }] } }] });
// A packet input: not one copied stretch.
const packetInput = { kind: "result", sources: [{ sourceKey: "film", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
  track: { type: "video", codecId: "vp8", width: 64, height: 64 },
  packets: [{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }]
}] } }] };

const picture = { outputKey: "picture" };

/** EncodeInputs over that file; `resolveFrom` answers what each start's input is. */
function inputsOver({ resolveFrom = (from, to) => stretchOf(from, to) } = {}) {
  const lines = [], resolved = [];
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from, to) => { resolved.push([from, to]); return resolveFrom(from, to); },
    heldRanges: async () => [[0, 4999], HEADER],
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.alloc(end - start + 1)),
    reviseBudget: async () => inputs.allow(100_000),
    changed: () => {}, failed: (_output, error) => { throw error; },
    log: line => lines.push(line)
  });
  return { inputs, lines, resolved };
}

/** Prepare the input keyed at `from`, for the piece `serves`, and leave it held. */
async function prepared(inputs, from, to, serves) {
  assert.equal(inputs.take(picture, from, to, serves), null, "preparation is never synchronous");
  await turns();
}

test("a prepared stretch answers its end", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver();
  await prepared(inputs, 154, 160, 160);
  assert.equal(inputs.roadFrom?.(picture, 154), 160);
  inputs.forget(picture);
});

test("a stretch prepared from the keyframe before answers its end", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver();
  await prepared(inputs, 153, 160, 160);
  assert.equal(inputs.roadFrom?.(picture, 154), 160);
  inputs.forget(picture);
});

test("a stretch answers for its first and its last number and not past it", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver();
  await prepared(inputs, 154, 160, 160);
  assert.deepEqual([154, 160, 161].map((at) => inputs.roadFrom?.(picture, at)), [160, 160, 161]);
  inputs.forget(picture);
});

test("a stretch prepared from the keyframe before that ends before the start answers the start", { todo: "AC-R" }, async () => {
  // Field 2026-11-09: the input keyed at #187 held #187..#187; for #188 it
  // reaches nothing.
  const { inputs } = inputsOver();
  await prepared(inputs, 153, 160, 153);
  assert.equal(inputs.roadFrom?.(picture, 154), 154);
  inputs.forget(picture);
});

test("nothing prepared at the start answers the start itself", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver();
  await prepared(inputs, 200, 205, 205);
  assert.equal(inputs.roadFrom?.(picture, 154), 154);
  inputs.forget(picture);
});

test("an input still waiting for bytes answers the start itself", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver({ resolveFrom: (from, to) => from === 154
    ? { kind: "needs-bytes", sourceKey: "film", fileIndex: 0, ranges: [[1540, 1549]] } : stretchOf(from, to) });
  await prepared(inputs, 200, 205, 205);
  await prepared(inputs, 154, 160, 160);
  assert.equal(inputs.roadFrom?.(picture, 154), 154);
  inputs.forget(picture);
});

test("an output nothing was resolved for answers the start itself", { todo: "AC-R" }, () => {
  const { inputs } = inputsOver();
  assert.equal(inputs.roadFrom?.(picture, 154), 154);
});

test("a packet input is unbounded", { todo: "AC-R" }, async () => {
  const { inputs } = inputsOver({ resolveFrom: () => packetInput });
  await prepared(inputs, 154, 154, 154);
  assert.equal(inputs.readsOriginal(picture), false, "the fixture must read a packet input");
  assert.equal(inputs.roadFrom?.(picture, 154), Number.POSITIVE_INFINITY);
  inputs.forget(picture);
});

test("asking the road creates no request, starts no preparation, reserves nothing and logs nothing", { todo: "AC-R" }, async () => {
  const { inputs, lines, resolved } = inputsOver();
  await prepared(inputs, 200, 205, 205);
  const before = { held: inputs.held(), wanted: inputs.wanted(), required: inputs.required(),
    lines: [...lines], resolved: resolved.length };
  const answers = [154, 200, 205, 206].map((at) => inputs.roadFrom?.(picture, at));
  await turns();
  assert.deepEqual(answers, [154, 205, 205, 206]);
  assert.deepEqual({ held: inputs.held(), wanted: inputs.wanted(), required: inputs.required(),
    lines, resolved: resolved.length }, before);
  inputs.forget(picture);
});

// ----------------------------------------------------------------- EncodeRuns

const OUTPUT_KEY = "road-of-a-start:fmt=fmp4:grid=uniform:video-only:v=0/copy";
const SESSION_ID = "4780000000000154";

test("a road asked of an address no session serves is unbounded", { todo: "AC-R" }, () => {
  const asked = [];
  const runs = new EncodeRuns({ outputs: new Map(), encodeInputs: { roadFrom: (...args) => { asked.push(args); return 160; } } });
  assert.equal(runs.roadFromAt?.("nobody", 154), Number.POSITIVE_INFINITY);
  assert.deepEqual(asked, []);
});

test("a road asked where no input admission is wired is unbounded", { todo: "AC-R" }, () => {
  const session = { outputKey: OUTPUT_KEY };
  const runs = new EncodeRuns({ outputs: new Map([[SESSION_ID, session]]) });
  assert.equal(runs.roadFromAt?.(OUTPUT_KEY, 154), Number.POSITIVE_INFINITY);
});

test("a road is the admission's answer for the session that serves the address", { todo: "AC-R" }, () => {
  const session = { outputKey: OUTPUT_KEY };
  const asked = [];
  const runs = new EncodeRuns({ outputs: new Map([["other", { outputKey: "other-output" }], [SESSION_ID, session]]),
    encodeInputs: { roadFrom: (output, at) => { asked.push([output, at]); return 160; } } });
  assert.equal(runs.roadFromAt?.(OUTPUT_KEY, 154), 160);
  assert.deepEqual(asked, [[session, 154]]);
});

test("an unbounded answer of the admission stays unbounded", { todo: "AC-R" }, () => {
  const session = { outputKey: OUTPUT_KEY };
  const runs = new EncodeRuns({ outputs: new Map([[SESSION_ID, session]]),
    encodeInputs: { roadFrom: () => Number.POSITIVE_INFINITY } });
  assert.equal(runs.roadFromAt?.(OUTPUT_KEY, 154), Number.POSITIVE_INFINITY);
});

/**
 * An output whose input admission answers 160 for #154, and whose longer input
 * #157..#160 failed and is retried alone.
 *
 * @param {import("node:test").TestContext} t
 */
async function withAFailedLongerInput(t) {
  mock.method(logger, "info", () => {});
  mock.method(logger, "warn", () => {});
  t.after(() => mock.restoreAll());
  const { manager, root } = managerWithOwnStore({ planless: true,
    encodeInputs: { ...fakeEncodeInputs(), roadFrom: () => 160 },
    // No program is there: nothing here can start an encoder.
    ffmpegBin: "/nonexistent/ttv-478/no-encoder" });
  const session = outputOn(manager, {
    id: SESSION_ID,
    key: OUTPUT_KEY,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "uniform" }),
    timeline: new Timeline({ boundaries: Array.from({ length: 201 }, (_, index) => index * 4), cutGrid: "uniform" }),
    segmentCount: 200
  });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    await rm(root, { recursive: true, force: true });
  });
  const child = fakeProcess();
  const run = new EncodeRun({ address: OUTPUT_KEY, encoder: { name: "libx264", kind: "software" }, from: 157, to: 160,
    buildArgs: () => [], spawn: () => child, logger: silentLogger, lastSegmentIndex: () => 199,
    because: "a check asked for it",
    onEnded: ended => manager.encodeRuns.noteRunEnded(session, run, ended) });
  run.admittedInputKeys = new Map([157, 158, 159, 160].map((index) => [index, "input-157-160"]));
  manager.encodeOrchestrator.adopt(OUTPUT_KEY, run);
  child.exit(1);
  return manager;
}

test("a failed longer input bounds the road to the number before it", { todo: "AC-R", timeout: 10_000 }, async (t) => {
  const manager = await withAFailedLongerInput(t);
  assert.equal(manager.encodeRuns.roadFromAt?.(OUTPUT_KEY, 154), 156);
});

test("a road from the failed piece itself is that piece", { todo: "AC-R", timeout: 10_000 }, async (t) => {
  const manager = await withAFailedLongerInput(t);
  assert.equal(manager.encodeRuns.roadFromAt?.(OUTPUT_KEY, 157), 157);
});

test("a road from after the failed piece is not bounded by it", { todo: "AC-R", timeout: 10_000 }, async (t) => {
  const manager = await withAFailedLongerInput(t);
  assert.equal(manager.encodeRuns.roadFromAt?.(OUTPUT_KEY, 158), 160);
});
