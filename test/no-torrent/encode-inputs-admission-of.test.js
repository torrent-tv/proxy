/**
 * @file What `EncodeInputs.admissionOf` tells the start forecast of an output's
 * input: the path it takes (packets, a copy, a whole file on disk), what is
 * copied before the answer, the copy rate, the stretch bound, the stretches
 * already prepared with what is left of their copy, and the requests waiting
 * for memory (torrent-tv/meta#256). It only reads.
 *
 * Storage is a fake and the clock is the test's own; nothing here reaches a
 * torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { admitOriginalInput } from "../../services/encode/OriginalInput.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { until } from "./helpers/wait.js";

// A file whose segment k is the ten bytes at 10k and whose header and index are
// ten bytes at 1000: a stretch of n segments holds 10 + 10n bytes, and its
// largest range is the stretch of film.
const HEADER = [1000, 1009];
const FILE_LENGTH = 2000;
const picture = { outputKey: "picture" };

/**
 * EncodeInputs over that file. The clock is the test's: a read that is not
 * gated moves it one millisecond per byte, so the measured copy rate is 1
 * byte/ms; a gated read waits until the test lets it go.
 */
function rig({ singleRange = false, twoSources = false, allowance = () => 10_000, open = null, wholeFile = false, capacity = () => null } = {}) {
  const clock = { at: 0 };
  const gate = { on: false, waiting: [] };
  const lines = [];
  let resolved = 0;
  const rangesOf = (from, to) => singleRange ? [[from * 10, to * 10 + 9]] : [[from * 10, to * 10 + 9], HEADER];
  const sourceOf = (fileIndex, ranges, from) => ({ sourceKey: "film", fileIndex, timeShiftSeconds: 0,
    input: { original: true, from, fileLength: FILE_LENGTH, ranges, selections: [{ track: { type: "video" }, index: 0 }] } });
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from, to) => {
      resolved += 1;
      return { kind: "result", sources: [sourceOf(0, rangesOf(from, to), from),
        ...(twoSources ? [sourceOf(1, [[1100, 1199]], from)] : [])] };
    },
    heldRanges: async () => [[0, FILE_LENGTH - 1]],
    openWholeFile: wholeFile ? async () => ({ length: FILE_LENGTH, release: async () => {}, stream: () => null }) : null,
    readRanges: (_source, ranges) => {
      const buffers = ranges.map(([start, end]) => Buffer.alloc(end - start + 1));
      if (!gate.on) {
        clock.at += buffers.reduce((sum, buffer) => sum + buffer.length, 0);
        return Promise.resolve(buffers);
      }
      return new Promise(resolve => gate.waiting.push(() => resolve(buffers)));
    },
    reviseBudget: async () => inputs.allow(allowance()),
    capacity, openOf: () => open, now: () => clock.at, log: line => lines.push(line),
    changed: () => {}, failed: (_output, error) => { throw error; }
  });
  return { inputs, clock, gate, lines, resolutions: () => resolved };
}

const pump = async () => { for (let turn = 0; turn < 12; turn++) await setImmediate(); };

/** Prepare an input and take it once it is ready. */
async function admitted(inputs, output, from, to) {
  assert.equal(inputs.take(output, from, to), null, "preparation is never synchronous");
  await pump();
  return inputs.take(output, from, to);
}

/** Admit the first piece (header and stretch, 20 bytes at 1 byte/ms) so a copy rate is measured. */
async function withMeasuredRate(rigged) {
  const first = await admitted(rigged.inputs, picture, 0, 0);
  await first.whole;
  first.release();
}

/** Prepare a stretch, answered once its header is copied and not yet taken by a run, with its stretch copy held back. */
async function withDeferredCopyRunning(rigged, from, to) {
  rigged.gate.on = true;
  assert.equal(rigged.inputs.take(picture, from, to), null);
  await until(() => rigged.gate.waiting.length > 0, "the header read");
  rigged.gate.waiting.shift()();
  await until(() => rigged.gate.waiting.length > 0, "the stretch's read, asked for once the answer is given");
}

test("an output with no resolved input reports no path, no figure and no stretch, and lists nothing", () => {
  const { inputs } = rig();
  assert.deepEqual(inputs.admissionOf(picture), { path: null, headerBytes: null, singleRange: null,
    copyBytesPerSecond: null, stretchBytes: null, prepared: [], pendingMemory: [] });
});

test("reading the admission creates no request, prepares nothing, reserves nothing and logs nothing", async () => {
  const { inputs, lines, resolutions } = rig();
  inputs.admissionOf(picture);
  await pump();
  assert.equal(resolutions(), 0, "no input was resolved");
  assert.equal(inputs.held(), 0);
  assert.equal(inputs.wanted(), 0);
  assert.deepEqual(lines, []);
});

test("a packet input is a packet path with no copy", async () => {
  const packetSource = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: [{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }]
  }] } };
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(100),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  inputs.take(picture, 3, 3);
  await pump();
  const admission = inputs.admissionOf(picture);
  assert.equal(admission.path, "packets");
  assert.equal(admission.copyBytesPerSecond, null);
  inputs.forget(picture);
});

test("a prepared packets input has no end: the run that takes it reads packets on from its first piece", { todo: "AC-2" }, async () => {
  const packetSource = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: [{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }]
  }] } };
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(100),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  inputs.take(picture, 3, 3);
  await pump();
  const { prepared } = inputs.admissionOf(picture);
  assert.equal(prepared.length, 1, "the stretch asked for is held, not yet taken");
  assert.equal(prepared[0].from, 3);
  assert.equal(prepared[0].to, null, "its run reads on: no last piece is stated");
  inputs.forget(picture);
});

test("a copied input with several ranges names the bytes copied before the answer: all but the largest", async () => {
  const rigged = rig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  const admission = rigged.inputs.admissionOf(picture);
  assert.equal(admission.path, "original-copy");
  assert.equal(admission.singleRange, false);
  assert.equal(admission.headerBytes, 10, "the header range of ten bytes; the stretch of film is copied after the answer");
  input.release();
});

test("a copied input with one range per source has no deferral and no header", async () => {
  const rigged = rig({ singleRange: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  const admission = rigged.inputs.admissionOf(picture);
  assert.equal(admission.path, "original-copy");
  assert.equal(admission.singleRange, true);
  assert.equal(admission.headerBytes, 0);
  input.release();
});

test("a copied input is not a single range while any of its sources has several", async () => {
  const rigged = rig({ twoSources: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  const admission = rigged.inputs.admissionOf(picture);
  assert.equal(admission.singleRange, false);
  assert.equal(admission.headerBytes, 10, "the header of the first source; the second has one range, its stretch");
  input.release();
});

test("a whole file opened from disk is a file path: nothing is copied", async () => {
  const rigged = rig({ wholeFile: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).path, "original-file");
  input.release();
});

test("the copy rate is the measured median in bytes per second, null until a copy is measured", async () => {
  const rigged = rig();
  assert.equal(rigged.inputs.admissionOf(picture).copyBytesPerSecond, null);
  await withMeasuredRate(rigged);
  assert.equal(rigged.inputs.admissionOf(picture).copyBytesPerSecond, 1000, "20 bytes in 20 ms");
});

test("the stretch bound is the target input bytes: the copy rate times the open, within memory capacity", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true } });
  assert.equal(rigged.inputs.admissionOf(picture).stretchBytes, null, "no copy rate yet");
  await withMeasuredRate(rigged);
  assert.equal(rigged.inputs.admissionOf(picture).stretchBytes, rigged.inputs.targetInputBytes(picture));
  assert.equal(rigged.inputs.admissionOf(picture).stretchBytes, 100, "1 byte/ms for 0.1 s");
});

test("the stretch bound never exceeds the memory encoder inputs may hold", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true }, capacity: () => 60 });
  await withMeasuredRate(rigged);
  assert.equal(rigged.inputs.admissionOf(picture).stretchBytes, 60, "100 bytes by the copy, 60 by memory");
});

test("a stretch whose deferred copy is running lists what is left of its copy", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true } });
  await withMeasuredRate(rigged);
  await withDeferredCopyRunning(rigged, 20, 40);
  rigged.clock.at += 30;
  assert.deepEqual(rigged.inputs.admissionOf(picture).prepared, [{ from: 20, to: 28, copyRemainingMs: 60 }],
    "90 bytes of stretch at 1 byte/ms, 30 ms ago begun");
  rigged.inputs.forget(picture);
});

test("a copy that has taken longer than its measured time has nothing left, not a negative time", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true } });
  await withMeasuredRate(rigged);
  await withDeferredCopyRunning(rigged, 20, 40);
  rigged.clock.at += 90;
  assert.equal(rigged.inputs.admissionOf(picture).prepared[0].copyRemainingMs, 0, "exactly at its measured time");
  rigged.clock.at += 500;
  assert.equal(rigged.inputs.admissionOf(picture).prepared[0].copyRemainingMs, 0, "past it");
  rigged.inputs.forget(picture);
});

test("a settled copy has nothing left", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true } });
  await withMeasuredRate(rigged);
  await withDeferredCopyRunning(rigged, 20, 40);
  rigged.gate.waiting.shift()();
  await pump();
  assert.equal(rigged.inputs.admissionOf(picture).prepared[0].copyRemainingMs, 0);
  rigged.inputs.forget(picture);
});

test("a copy with no measured rate has an unknown time left, not zero", async () => {
  const rigged = rig();
  await withDeferredCopyRunning(rigged, 0, 0);
  const [stretch] = rigged.inputs.admissionOf(picture).prepared;
  assert.deepEqual([stretch.from, stretch.to], [0, 0]);
  assert.equal(stretch.copyRemainingMs, null);
  rigged.inputs.forget(picture);
});

test("a stretch of another output is not listed", async () => {
  const rigged = rig();
  assert.equal(rigged.inputs.take(picture, 0, 0), null);
  await pump();
  assert.equal(rigged.inputs.admissionOf(picture).prepared.length, 1);
  assert.deepEqual(rigged.inputs.admissionOf({ outputKey: "other" }).prepared, []);
  rigged.inputs.forget(picture);
});

test("a request refused for memory is listed as waiting, and leaves the list when memory comes", async () => {
  let allowed = 5;
  const rigged = rig({ allowance: () => allowed });
  assert.equal(rigged.inputs.take(picture, 0, 3), null);
  await pump();
  assert.deepEqual(rigged.inputs.admissionOf(picture).pendingMemory, [{ from: 0, to: 3 }]);
  assert.deepEqual(rigged.inputs.admissionOf(picture).prepared, [], "it is not a prepared stretch");
  allowed = 10_000;
  rigged.inputs.allow(allowed);
  await pump();
  const admission = rigged.inputs.admissionOf(picture);
  assert.deepEqual(admission.pendingMemory, []);
  assert.equal(admission.prepared.length, 1, "prepared once memory came");
  rigged.inputs.take(picture, 0, 3)?.release();
});

test("the deferred copy begins when the answer is given and is settled when everything is copied", async () => {
  const waiting = [];
  const sources = [{ sourceKey: "film", fileIndex: 0, timeShiftSeconds: 0,
    input: { original: true, fileLength: FILE_LENGTH, ranges: [[0, 9], [100, 399]], selections: [] } }];
  let at = 1_000;
  const input = await admitOriginalInput({ sources, now: () => at, reserve: async () => () => {},
    readRanges: (_source, ranges) => {
      const buffers = ranges.map(([start, end]) => Buffer.alloc(end - start + 1));
      if (ranges[0][0] === 0) return Promise.resolve(buffers);
      return new Promise(resolve => waiting.push(() => resolve(buffers)));
    } });
  assert.equal(input.deferredStartedAt, 1_000, "the stretch's read was asked for when the answer was given");
  assert.equal(input.copySettled, false);
  at = 1_700;
  waiting.shift()();
  await input.whole;
  assert.equal(input.copySettled, true);
  input.release();
});

test("an input with no deferred range has no deferred start, and its copy is settled", async () => {
  const sources = [{ sourceKey: "film", fileIndex: 0, timeShiftSeconds: 0,
    input: { original: true, fileLength: FILE_LENGTH, ranges: [[0, 99]], selections: [] } }];
  const input = await admitOriginalInput({ sources, reserve: async () => () => {},
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.alloc(end - start + 1)) });
  assert.equal(input.deferredStartedAt, null);
  await input.whole;
  assert.equal(input.copySettled, true);
  input.release();
});
