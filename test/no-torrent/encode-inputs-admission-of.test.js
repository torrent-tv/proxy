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

import { asView } from "./helpers/packet-views.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { admitOriginalInput, copySplitOf } from "../../services/encode/OriginalInput.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { until } from "./helpers/wait.js";
import { recordingLogger } from "./helpers/logger.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { joinedWithinPieces } from "../../services/torrent/demand/pieces.js";
import { lengthOf, RANGE_COST } from "./helpers/joined-ranges.js";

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
function rig({ common = null, secondCommon = [], fileLength = FILE_LENGTH, ranges = null, twoSources = false, allowance = () => 10_000, open = null,
  wholeFile = false, capacity = () => null, grantable = null, revise = null, speedKnown = true, held = null,
  statedTo = Number.POSITIVE_INFINITY } = {}) {
  const clock = { at: 0 };
  const gate = { on: false, waiting: [] };
  const lines = [];
  let resolved = 0;
  const rangesOf = (from, to) => ranges ?? [[from * 10, to * 10 + 9], HEADER];
  // `common`: the ranges the container states of the layout, for the first source; a second source states `secondCommon`, or none when null.
  const sourceOf = (fileIndex, sourceRanges, from) => ({ sourceKey: "film", fileIndex, timeShiftSeconds: 0,
    input: { original: true, from, fileLength, ranges: sourceRanges, selections: [{ track: { type: "video" }, index: 0 }],
      ...(common && (fileIndex === 0 || secondCommon) ? { commonRanges: fileIndex === 0 ? common : secondCommon } : {}) } });
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from, to) => {
      resolved += 1;
      if (to > statedTo) return { kind: "needs-bytes" };
      return { kind: "result", sources: [sourceOf(0, rangesOf(from, to), from),
        ...(twoSources ? [sourceOf(1, [[1100, 1199]], from)] : [])] };
    },
    heldRanges: async () => held ?? [[0, fileLength - 1]],
    speedKnownOf: () => speedKnown,
    // `wholeFile` as a function says which sources are whole on disk.
    openWholeFile: wholeFile ? async source => wholeFile === true || wholeFile(source)
      ? { length: fileLength, release: async () => {}, stream: () => null } : null : null,
    readRanges: (_source, ranges) => {
      const buffers = ranges.map(([start, end]) => Buffer.alloc(end - start + 1));
      if (!gate.on) {
        clock.at += buffers.reduce((sum, buffer) => sum + buffer.length, 0);
        return Promise.resolve(buffers);
      }
      return new Promise(resolve => gate.waiting.push(() => resolve(buffers)));
    },
    reviseBudget: revise ?? (async () => inputs.allow(allowance())),
    capacity, ...(grantable === null ? {} : { grantable }), openOf: () => open, now: () => clock.at, logger: recordingLogger(line => lines.push(line)),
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
  const { copySplitAt, claimOf, ...stated } = inputs.admissionOf(picture);
  assert.deepEqual(stated, { path: null, copyBytesPerSecond: null, stretchBytes: null, prepared: [], pendingMemory: [],
    copyResource: "torrent-thread-reads" });
  assert.equal(typeof copySplitAt, "function", "the split is asked for, run by run");
  assert.equal(typeof claimOf, "function", "the claim of a stretch is asked for, run by run");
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
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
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

test("a prepared packets input has no end: the run that takes it reads packets on from its first piece", async () => {
  const packetSource = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
  }] } };
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  inputs.take(picture, 3, 3);
  await pump();
  const { prepared } = inputs.admissionOf(picture);
  assert.equal(prepared.length, 1, "the stretch asked for is held, not yet taken");
  assert.equal(prepared[0].from, 3);
  assert.equal(prepared[0].to, null, "its run reads on: no last piece is stated");
  inputs.forget(picture);
});

test("a copied input's split names the bytes copied before the answer: all its ranges but the largest", async () => {
  const rigged = rig({ common: [HEADER] });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  const admission = rigged.inputs.admissionOf(picture);
  assert.equal(admission.path, "original-copy");
  assert.deepEqual(admission.copySplitAt([{ sourceId: "film:0", first: 0, last: 9 }]),
    { headerBytes: 10, deferredBytes: 10, singleRange: false }, "the header range of ten bytes; the stretch of film is copied after the answer");
  input.release();
});

test("a stretch the common range touches is one range: all of it is copied before the answer", async () => {
  const rigged = rig({ common: [HEADER] });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:0", first: 995, last: 1009 }]),
    { headerBytes: 15, deferredBytes: 0, singleRange: true });
  input.release();
});

test("a split is not a single range while any of its sources has several", async () => {
  const rigged = rig({ common: [HEADER], twoSources: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt([
    { sourceId: "film:0", first: 0, last: 9 }, { sourceId: "film:1", first: 1100, last: 1199 }]),
  { headerBytes: 110, deferredBytes: 10, singleRange: false }, "the first source's header, the second's whole stretch");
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

test("a stretch whose deferred copy is running lists what is left of its copy and the hold its input made", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: true } });
  await withMeasuredRate(rigged);
  await withDeferredCopyRunning(rigged, 20, 40);
  rigged.clock.at += 30;
  const [stretch] = rigged.inputs.admissionOf(picture).prepared;
  const { hold, ...stated } = stretch;
  assert.deepEqual(stated, { from: 20, to: 28, copyRemainingMs: 60 }, "90 bytes of stretch at 1 byte/ms, 30 ms ago begun; the bytes it holds are the ledger's to say, not its own");
  assert.equal(typeof hold, "string");
  assert.deepEqual(rigged.inputs.memoryOf().ledger.wholes, [{ hold, bytes: 100 }], "with the header of 10 bytes the input holds 100, under the hold it names");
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

test("a request refused for memory is listed as waiting with the least it could run on, and leaves the list when memory comes", async () => {
  let allowed = 5;
  const rigged = rig({ allowance: () => allowed });
  assert.equal(rigged.inputs.take(picture, 0, 3), null);
  await pump();
  assert.deepEqual(rigged.inputs.admissionOf(picture).pendingMemory, [{ from: 0, to: 3, minimumBytes: 20 }],
    "one piece of 10 bytes and the header of 10");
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

// The container's common ranges are the same for every start; the split of a
// run is its own stretch against them (design 3.2.1). A film of 6 000 000 bytes
// whose header and index are the first 1 000 000 and whose tail is 500 000.
const LAYOUT = [[0, 999_999], [5_500_000, 5_999_999]];
const layoutRig = (options = {}) => rig({ common: LAYOUT, fileLength: 6_000_000, allowance: () => 10_000_000,
  ranges: [[0, 999_999], [2_000_000, 3_999_999], [5_500_000, 5_999_999]], ...options });
const own = (first, last) => [{ sourceId: "film:0", first, last }];

test("the split of a run in the middle of the film: the common ranges outside its stretch before the answer, the stretch after", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(own(2_000_000, 3_999_999)),
    { headerBytes: 1_500_000, deferredBytes: 2_000_000, singleRange: false });
  input.release();
});

test("the split of a run at the film's start merges the header into its stretch, which then is the largest", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(own(500_000, 2_499_999)),
    { headerBytes: 500_000, deferredBytes: 2_500_000, singleRange: false });
  input.release();
});

// The run's own bytes are a set: several entries of one source are united with
// that source's common ranges as the input the run is handed is, and the union
// is what is split (torrent-tv/meta#259).
const ranges = (...pairs) => pairs.map(([first, last]) => ({ sourceId: "film:0", first, last }));
const STRETCH_SPLIT = { headerBytes: 1_500_000, deferredBytes: 2_000_000, singleRange: false };

test("two entries that touch are the one range they make: united with the common ranges, as for one entry", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([2_000_000, 2_999_999], [3_000_000, 3_999_999])), STRETCH_SPLIT);
  input.release();
});

test("entries in any order are the same set", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([3_000_000, 3_999_999], [2_000_000, 2_999_999])), STRETCH_SPLIT);
  input.release();
});

test("an entry that is a common range itself adds nothing to the split", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([0, 999_999], [2_000_000, 3_999_999])), STRETCH_SPLIT);
  input.release();
});

test("a range named by several entries is counted once", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([2_000_000, 3_999_999], [2_000_000, 3_999_999], [5_500_000, 5_999_999])),
    STRETCH_SPLIT);
  input.release();
});

test("entries apart from each other stay two ranges: the common ranges and one of them are copied before the answer", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([2_000_000, 2_999_999], [4_000_000, 4_999_999])),
    { headerBytes: 2_500_000, deferredBytes: 1_000_000, singleRange: false });
  input.release();
});

test("entries that together join the common ranges are one range: all of it is copied before the answer", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt(ranges([1_000_000, 3_499_999], [3_500_000, 5_499_999])),
    { headerBytes: 6_000_000, deferredBytes: 0, singleRange: true });
  input.release();
});

test("the entries of each source are united with that source's own common ranges", async () => {
  const rigged = layoutRig({ twoSources: true, secondCommon: [[0, 99]] });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).copySplitAt([
    ...ranges([2_000_000, 2_999_999], [3_000_000, 3_999_999]),
    { sourceId: "film:1", first: 200, last: 299 }, { sourceId: "film:1", first: 300, last: 399 }]),
  { headerBytes: 1_500_100, deferredBytes: 2_000_200, singleRange: false });
  input.release();
});

test("a source the input does not read among several entries gives no split", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).copySplitAt([...ranges([2_000_000, 2_999_999]),
    { sourceId: "film:9", first: 0, last: 9 }]), null);
  input.release();
});

test("with no ranges to copy nothing is copied", () => {
  assert.deepEqual(copySplitOf([]), { beforeAnswerBytes: 0, deferredBytes: 0 });
});

test("one range is copied whole before the answer", () => {
  assert.deepEqual(copySplitOf([[5, 14]]), { beforeAnswerBytes: 10, deferredBytes: 0 });
});

test("of several ranges the largest is copied while the run opens, the others before the answer", () => {
  assert.deepEqual(copySplitOf([[0, 4], [10, 29], [40, 44]]), { beforeAnswerBytes: 10, deferredBytes: 20 });
  assert.deepEqual(copySplitOf([[0, 29], [40, 44], [50, 54]]), { beforeAnswerBytes: 10, deferredBytes: 30 });
});

test("with no input resolved for the output, there is no split", () => {
  const { inputs } = layoutRig();
  assert.equal(inputs.admissionOf(picture).copySplitAt(own(2_000_000, 3_999_999)), null);
});

test("an input whose sources state no common ranges has no split: the layout is not known", async () => {
  const rigged = rig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:0", first: 0, last: 9 }]), null);
  input.release();
});

test("a stretch naming a source the input does not read has no split", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:9", first: 0, last: 9 }]), null);
  input.release();
});

test("a packet input has no split: nothing is copied", async () => {
  const packetSource = { sourceKey: "film", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
  }] } };
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(100),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  inputs.take(picture, 3, 3);
  await pump();
  assert.equal(inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:0", first: 0, last: 1 }]), null);
  inputs.forget(picture);
});

test("asking for a split creates no request, reserves nothing and logs nothing", async () => {
  const rigged = layoutRig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  const before = [rigged.inputs.held(), rigged.inputs.wanted(), rigged.resolutions(), rigged.lines.length];
  rigged.inputs.admissionOf(picture).copySplitAt(own(2_000_000, 3_999_999));
  await pump();
  assert.deepEqual([rigged.inputs.held(), rigged.inputs.wanted(), rigged.resolutions(), rigged.lines.length], before);
  input.release();
});

test("an input any of whose sources states no common ranges has no split, for the others too", async () => {
  const rigged = rig({ common: [HEADER], secondCommon: null, twoSources: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:0", first: 0, last: 9 }]), null);
  input.release();
});

test("a whole file opened from disk has no split: nothing is copied", async () => {
  const rigged = rig({ common: [HEADER], wholeFile: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).path, "original-file");
  assert.equal(rigged.inputs.admissionOf(picture).copySplitAt([{ sourceId: "film:0", first: 0, last: 9 }]), null);
  input.release();
});

test("every copy reads through the torrent thread, which is the one copy resource the forecast shares", async () => {
  const rigged = rig();
  assert.equal(rigged.inputs.admissionOf(picture).copyResource, "torrent-thread-reads", "before any input");
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).copyResource, "torrent-thread-reads", "with a copied input");
  assert.equal(rigged.inputs.admissionOf({ outputKey: "other" }).copyResource, "torrent-thread-reads", "for any output");
  input.release();
});

test("the ledger states the allowance, the policy capacity and each whole reservation by the hold of the input that made it: it appears while an input is held and leaves when it is released", async () => {
  const rigged = rig({ allowance: () => 10_000, capacity: () => 5000 });
  const { ledger, admit, release } = rigged.inputs.memoryOf();
  assert.equal(typeof admit, "function", "the inputs cannot say what an admission is charged");
  assert.equal(typeof release, "function", "the inputs cannot say what a release frees");
  assert.deepEqual(ledger, { allowedBytes: 0, capacityBytes: 5000, wholes: [], parts: [], ownedFiles: [] }, "no allowance has been given yet");
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(typeof input.hold, "string", "the input names the hold it made");
  const held = rigged.inputs.memoryOf().ledger;
  assert.equal(held.allowedBytes, 10_000);
  assert.deepEqual(held.wholes, [{ hold: input.hold, bytes: 20 }], "header 10 and piece 10: no common ranges are stated, so the input is one whole reservation");
  assert.deepEqual(held.parts, []);
  assert.equal(held.wholes.reduce((sum, { bytes }) => sum + bytes, 0), rigged.inputs.held());
  input.release();
  assert.deepEqual(rigged.inputs.memoryOf().ledger.wholes, []);
});

test("a shared input's parts are stated in order with the hold that pins them, and the part its file keeps stays after the release", async () => {
  const rigged = rig({ common: [HEADER], allowance: () => 10_000 });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  await input.whole;
  const shape = ledger => ledger.parts.map(({ file, first, last, common, pins }) => ({ file, first, last, common, pins }));
  const held = rigged.inputs.memoryOf().ledger;
  assert.deepEqual(shape(held), [{ file: "film:0", first: 0, last: 9, common: false, pins: [input.hold] },
    { file: "film:0", first: 1000, last: 1009, common: true, pins: [input.hold] }]);
  assert.deepEqual(held.wholes, []);
  assert.deepEqual(held.ownedFiles, ["film:0"], "the picture reads the file");
  assert.equal(held.parts.reduce((sum, { first, last }) => sum + last - first + 1, 0), rigged.inputs.held());
  assert.match(input.hold, /^lease:/, "the lease of the shared store is the hold");
  input.release();
  assert.deepEqual(shape(rigged.inputs.memoryOf().ledger), [{ file: "film:0", first: 1000, last: 1009, common: true, pins: [] }],
    "the stretch's own range leaves, the common range of an owned file stays");
});

test("the ledger's rule is the store's: the rule frees what the real release frees", async () => {
  const rigged = rig({ common: [HEADER], allowance: () => 10_000 });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  await input.whole;
  const { ledger, release } = rigged.inputs.memoryOf();
  const before = rigged.inputs.held();
  const ruled = release(ledger, input.hold);
  input.release();
  assert.equal(ruled.freedBytes, before - rigged.inputs.held(), "10 bytes of the stretch; the common 10 stay");
  assert.equal(ruled.freedBytes, 10);
});

// A packets input holds its piece's bytes as one whole reservation, under the hold it names.
const packetSource = { sourceKey: "film", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
  track: { type: "video", codecId: "vp8", width: 64, height: 64 },
  packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
}] } };
const packetInputs = (source = packetSource) => {
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  return inputs;
};

test("a packets input is one whole reservation of its piece's bytes under the hold it names", async () => {
  const inputs = packetInputs();
  const input = await admitted(inputs, picture, 3, 3);
  assert.deepEqual(inputs.memoryOf().ledger.wholes, [{ hold: input.hold, bytes: 2 + RANGE_COST }]);
  input.release();
  assert.deepEqual(inputs.memoryOf().ledger.wholes, []);
  inputs.forget(picture);
});

test("the claim of a packets stretch is its piece's source bytes, as one whole claim", async () => {
  const inputs = packetInputs();
  assert.deepEqual(inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 0, last: 1 }], 2_000),
    { unavailable: "input-path" }, "no input has been resolved for the output yet");
  inputs.take(picture, 3, 3);
  await pump();
  assert.deepEqual(inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 0, last: 1 }], 2_000), { kind: "whole", bytes: 2_000 });
  inputs.forget(picture);
});

test("the claim of a packets stretch whose last input converted a PCM track is its piece's source bytes, as one whole claim", async () => {
  const pcm = { sourceKey: "film", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "audio", codecId: "pcm_u16le", channels: 1, sampleRate: 48_000, trackNumber: 1 },
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
  }] } };
  const inputs = packetInputs(pcm);
  inputs.take(picture, 3, 3);
  await pump();
  assert.equal(inputs.admissionOf(picture).path, "packets");
  assert.deepEqual(inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 0, last: 1 }], 2_000), { kind: "whole", bytes: 2_000 });
  inputs.forget(picture);
});

test("the claim of a copied stretch is its ranges joined with the container's common ranges, per file", async () => {
  const rigged = rig({ common: [HEADER] });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.deepEqual(rigged.inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 100, last: 149 }], 50),
    { kind: "shared", files: [{ file: "film:0", ranges: [[100, 149], [1000, 1009]], commonRanges: [[1000, 1009]] }] });
  input.release();
});

test("the claim of a copied stretch whose sources state no common ranges cannot be stated", async () => {
  const rigged = rig();
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).path, "original-copy");
  assert.deepEqual(rigged.inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 100, last: 149 }], 50), { unavailable: "common-ranges" });
  input.release();
});

test("a file read from disk is not charged: the claim names only the file that is copied, and a stretch of the disk file alone is charged 0", async () => {
  // Source `a:0` (the whole file opened from disk) and source `b:1` with the common range [0, 9]; allowance 100 bytes.
  const disk = { length: 4000, release: async () => {}, stream: () => null };
  const sourceOf = (sourceKey, fileIndex, ranges, common) => ({ sourceKey, fileIndex, timeShiftSeconds: 0,
    input: { original: true, from: 0, fileLength: 4000, ranges, selections: [{ track: { type: "video" }, index: 0 }], ...(common ? { commonRanges: common } : {}) } });
  const inputs = new EncodeInputs({ matroskaIdOf, heldRanges: async () => [[0, 3999]],
    resolve: async () => ({ kind: "result", sources: [sourceOf("a", 0, [[0, 3999]], null), sourceOf("b", 1, [[0, 9], [100, 149]], [[0, 9]])] }),
    openWholeFile: async source => source.sourceKey === "a" ? disk : null,
    readRanges: (_source, ranges) => Promise.resolve(ranges.map(([start, end]) => Buffer.alloc(end - start + 1))),
    reviseBudget: async () => inputs.allow(100), now: () => 0, changed: () => {}, failed: (_output, error) => { throw error; } });
  const input = await admitted(inputs, picture, 0, 0);
  assert.equal(inputs.admissionOf(picture).path, "original-copy", "one source is copied");
  const { claimOf } = inputs.admissionOf(picture);
  const both = claimOf([{ sourceId: "a:0", first: 0, last: 3999 }, { sourceId: "b:1", first: 100, last: 149 }], 4050);
  assert.deepEqual(both, { kind: "shared", files: [{ file: "b:1", ranges: [[0, 9], [100, 149]], commonRanges: [[0, 9]] }] });
  const { ledger, admit } = inputs.memoryOf();
  const empty = { ...ledger, wholes: [], parts: [], ownedFiles: [], allowedBytes: 100 };
  assert.equal(admit(empty, "probe", both).chargedBytes, 60, "10 + 50 bytes of b:1");
  assert.equal(admit(empty, "probe", claimOf([{ sourceId: "a:0", first: 0, last: 3999 }], 4000)).chargedBytes, 0);
  input.release();
  inputs.forget(picture);
});

test("the ledger answers as the store admits: a claim [0, 19] and [140, 209] is charged 70 bytes by the rule and reserved 70 by the real admission, and each hold the ledger names is an input's", async () => {
  // `video`'s earlier run on file f is released and its common range [0, 19] kept (f owned by `video`); allowance 100 bytes.
  const wanted = [[0, 19]];
  const rigged = rig({ common: [[0, 19]], ranges: wanted, allowance: () => 100 });
  const earlier = await admitted(rigged.inputs, picture, 0, 0);
  await earlier.whole;
  earlier.release();
  await pump();
  const shape = ledger => ledger.parts.map(({ file, first, last, common, pins }) => ({ file, first, last, common, pins }));
  const before = rigged.inputs.memoryOf();
  assert.deepEqual(shape(before.ledger), [{ file: "film:0", first: 0, last: 19, common: true, pins: [] }]);
  assert.deepEqual(before.ledger.ownedFiles, ["film:0"]);
  wanted.splice(0, wanted.length, [0, 19], [140, 209]);
  const claim = rigged.inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 140, last: 209 }], 70);
  assert.deepEqual(claim, { kind: "shared", files: [{ file: "film:0", ranges: [[0, 19], [140, 209]], commonRanges: [[0, 19]] }] });
  const ruled = before.admit(before.ledger, "probe", claim);
  assert.equal(ruled.chargedBytes, 70);
  const input = await admitted(rigged.inputs, picture, 1, 1);
  const line = rigged.lines.filter(entry => entry.startsWith("encode input selection")).at(-1);
  assert.equal(JSON.parse(line.slice(line.indexOf("{"))).reservedMemoryBytes, 70, "the real admission reserved what the rule charged");
  assert.deepEqual(rigged.inputs.memoryOf().ledger.parts.map(part => part.pins), [[input.hold], [input.hold]],
    "the parts the input pins are named by its own hold");
  input.release();
});

test("the ledger refuses a claim the store refuses: with 85 bytes, 70 more over the 20 kept do not fit and the real request waits for memory", async () => {
  const wanted = [[0, 19]];
  const rigged = rig({ common: [[0, 19]], ranges: wanted, allowance: () => 85 });
  const earlier = await admitted(rigged.inputs, picture, 0, 0);
  await earlier.whole;
  earlier.release();
  await pump();
  wanted.splice(0, wanted.length, [0, 19], [140, 209]);
  const before = rigged.inputs.memoryOf();
  const claim = rigged.inputs.admissionOf(picture).claimOf([{ sourceId: "film:0", first: 140, last: 209 }], 70);
  assert.equal(before.admit(before.ledger, "probe", claim).refused, true, "70 bytes against 85 - 20");
  assert.equal(rigged.inputs.take(picture, 1, 1), null);
  await pump();
  assert.equal(rigged.inputs.take(picture, 1, 1), null, "the request answers needs-memory");
  assert.equal(rigged.inputs.admissionOf(picture).pendingMemory.length, 1);
});

test("reading the memory creates no request, prepares nothing, reserves nothing and logs nothing", async () => {
  const { inputs, lines, resolutions } = rig();
  assert.equal(typeof inputs.memoryOf, "function", "the inputs cannot say what memory they hold");
  inputs.memoryOf();
  await pump();
  assert.equal(resolutions(), 0);
  assert.equal(inputs.held(), 0);
  assert.equal(inputs.wanted(), 0);
  assert.deepEqual(lines, []);
});

// The memory ledger the start forecast schedules on states the room the budget would grant the next ask, not what the
// last division gave: between two inputs `EncodeInputs` held and wanted 0 and was allowed 0 (torrent-tv/meta#239).
const GRANTABLE = 1024 * 1024 * 1024 - 3 * 1024 * 1024;

test("the ledger states the grantable room as the allowed bytes when the budget names it, though the last division gave 0", () => {
  const { inputs } = rig({ allowance: () => 0, grantable: () => GRANTABLE });
  assert.equal(inputs.memoryOf().ledger.allowedBytes, GRANTABLE);
});

test("the ledger states a grantable room of 0 as 0, not the bytes last allowed", () => {
  const { inputs } = rig({ grantable: () => 0 });
  inputs.allow(7);
  assert.equal(inputs.memoryOf().ledger.allowedBytes, 0);
});

test("the ledger states the bytes last allowed when the grantable room is null, not finite or not given", () => {
  for (const grantable of [null, () => null, () => Number.NaN, () => Number.POSITIVE_INFINITY]) {
    const { inputs } = rig({ grantable: grantable ?? undefined });
    inputs.allow(7);
    assert.equal(inputs.memoryOf().ledger.allowedBytes, 7, String(grantable));
  }
});

test("an admission still reads the bytes last allowed: a grantable room admits nothing", async () => {
  const absent = rig({ revise: async () => {} });
  const granted = rig({ revise: async () => {}, grantable: () => GRANTABLE });
  assert.equal(await absent.inputs.acquire(picture, 0, 0), null);
  assert.equal(await granted.inputs.acquire(picture, 0, 0), null, "refused as without a grantable room");
  assert.deepEqual(granted.inputs.admissionOf(picture).pendingMemory, absent.inputs.admissionOf(picture).pendingMemory);
  assert.equal(granted.inputs.admissionOf(picture).pendingMemory.length, 1, "it waits for memory");
  assert.equal(granted.inputs.held(), 0);
});

test("a stretch shared in the store is refused over a grantable room too: only the bytes last allowed admit it", async () => {
  const absent = rig({ common: [HEADER], revise: async () => {} });
  const granted = rig({ common: [HEADER], revise: async () => {}, grantable: () => GRANTABLE });
  assert.equal(await absent.inputs.acquire(picture, 0, 0), null);
  assert.equal(await granted.inputs.acquire(picture, 0, 0), null, "refused as without a grantable room");
  assert.deepEqual(granted.inputs.admissionOf(picture).pendingMemory, absent.inputs.admissionOf(picture).pendingMemory);
  assert.equal(granted.inputs.admissionOf(picture).pendingMemory.length, 1, "it waits for memory");
  assert.equal(granted.inputs.held(), 0);
});

test("a packet input is refused over a grantable room too: only the bytes last allowed admit it", async () => {
  const packetSource = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
  }] } };
  const inputsWith = grantable => new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => {}, ...(grantable === null ? {} : { grantable }),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  const absent = inputsWith(null);
  const granted = inputsWith(() => GRANTABLE);
  for (const inputs of [absent, granted]) {
    inputs.take(picture, 3, 3);
    await pump();
    assert.equal(inputs.take(picture, 3, 3), null, "no input is ready");
    assert.equal(inputs.held(), 0);
  }
  assert.deepEqual(granted.admissionOf(picture).pendingMemory, absent.admissionOf(picture).pendingMemory);
  assert.equal(granted.admissionOf(picture).pendingMemory.length, 1, "it waits for memory");
  absent.forget(picture);
  granted.forget(picture);
});

// torrent-tv/meta#588, OpenSpec change `joined-input-ranges`: the reservation counts each range of an input, which the
// claim of the start forecast, the bytes of the ranges joined within pieces, does not.
for (const [what, packetRanges, ranges] of [
  ["a soundtrack among a picture", [[0, 9], [1_000, 1_009], [2_000, 2_009]], 3],
  ["packets that lie together", [[0, 4_999], [5_000, 9_999]], 1]
]) {
  test(`the reservation of ${what} is its bytes and each range's cost, over the claim's bytes by one cost a claimed range at most`,
    async () => {
      const PIECE = 16_384;
      const index = new PacketIndex();
      index.declareTrack(1, { type: "audio", codecId: "ac3" });
      for (const [pts, range] of packetRanges.entries()) index.append(1, { pts, duration: 1, keyframe: true, ranges: [range] });
      index.complete(1);
      const planned = index.inputFor({ trackId: 1, from: 0, to: packetRanges.length });
      const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [{ sourceKey: "film", fileIndex: 0,
        input: { ranges: planned.ranges, tracks: [{ track: { type: "audio", codecId: "ac3", channels: 2, sampleRate: 48_000, trackNumber: 1 },
          packets: planned.packets }] } }] }),
        readRanges: async (_source, wanted) => wanted.map(([start, end]) => Buffer.alloc(end - start + 1)),
        reviseBudget: async () => inputs.allow(100_000), changed: () => {}, failed: (_output, error) => { throw error; } });
      const input = await admitted(inputs, picture, 0, 0);
      const reserved = lengthOf(planned.packetRanges) + ranges * RANGE_COST;
      assert.deepEqual(inputs.memoryOf().ledger.wholes, [{ hold: input.hold, bytes: reserved }]);
      // As `PlaybackResolution` states an input's bytes to the start forecast.
      const claim = joinedWithinPieces(planned.ranges, PIECE);
      assert.ok(reserved - lengthOf(claim) <= claim.length * RANGE_COST, `${reserved} reserved, ${lengthOf(claim)} claimed`);
      input.release();
      inputs.forget(picture);
    });
}

// ------------------------------------------- how much film an input holds (torrent-tv/meta#574)

/** What the input prepared for `from .. to` holds, as the forecast is told of it. */
async function preparedFor(rigged, from, to, output = picture) {
  assert.equal(rigged.inputs.take(output, from, to), null);
  await pump();
  const stated = rigged.inputs.admissionOf(output).prepared.map(stretch => [stretch.from, stretch.to]);
  rigged.inputs.forget(output);
  return stated;
}

test("an input of a file whole on disk reaches the last piece asked for, with no copy rate measured", async () => {
  assert.deepEqual(await preparedFor(rig({ wholeFile: true }), 3, 60), [[3, 60]]);
});

test("a file whole on disk has no stretch bound", async () => {
  const rigged = rig({ wholeFile: true });
  const input = await admitted(rigged.inputs, picture, 0, 0);
  assert.equal(rigged.inputs.admissionOf(picture).stretchBytes, Number.POSITIVE_INFINITY);
  input.release();
});

test("an input of a file whole on disk ends where the container stops stating it", async () => {
  assert.deepEqual(await preparedFor(rig({ wholeFile: true, statedTo: 5 }), 0, 60), [[0, 5]]);
});

test("a whole file's input is not said to be sized by the startup open", async () => {
  const rigged = rig({ open: { seconds: 0.1, measured: false }, wholeFile: source => source.input.from >= 50 });
  await withMeasuredRate(rigged);
  const input = await admitted(rigged.inputs, picture, 50, 60);
  assert.equal(rigged.inputs.admissionOf(picture).path, "original-file");
  assert.equal(rigged.lines.filter(line => line.includes("startup open") && line.includes("#50")).length, 0, rigged.lines.join("\n"));
  input.release();
});

// Of two files the second, 100 bytes, is whole on disk; the first is copied, 10 + 10n bytes for n pieces. A stretch
// copies no longer than the open: 200 bytes at 1 byte/ms for 0.2 s, which is 19 pieces.
const beside = (options = {}) => rig({ open: { seconds: 0.2, measured: true }, twoSources: true,
  wholeFile: source => source.fileIndex === 1, ...options });

test("only what is copied is held to the open: a file on disk beside it adds nothing and lifts no bound", async () => {
  const rigged = beside();
  const first = await admitted(rigged.inputs, picture, 0, 0);
  await first.whole;
  first.release();
  assert.deepEqual(await preparedFor(rigged, 20, 80), [[20, 38]]);
});

test("short of memory, a file on disk beside the copy takes none of it", async () => {
  let allowed = 10_000;
  const rigged = beside({ allowance: () => allowed });
  const first = await admitted(rigged.inputs, picture, 0, 0);
  await first.whole;
  first.release();
  allowed = 150;
  assert.deepEqual(await preparedFor(rigged, 20, 80), [[20, 33]], "150 bytes hold the header and 14 pieces");
});

test("while the speed is not known an input holds two pieces, one when one is left, and no more of three", async () => {
  assert.deepEqual(await preparedFor(rig({ speedKnown: false }), 0, 9), [[0, 1]]);
  assert.deepEqual(await preparedFor(rig({ speedKnown: false }), 0, 2), [[0, 1]]);
  assert.deepEqual(await preparedFor(rig({ speedKnown: false }), 3, 3), [[3, 3]]);
  assert.deepEqual(await preparedFor(rig(), 0, 9), [[0, 0]], "known: one, while no copy rate is measured");
  const rigged = rig({ speedKnown: false });
  const input = await admitted(rigged.inputs, picture, 3, 3);
  assert.equal(input.bytes, 20, "the piece and the header: nothing past the last piece asked for is copied");
  input.release();
});

test("while the speed is not known, a second piece not downloaded or not fitting in memory is not waited for", async () => {
  assert.deepEqual(await preparedFor(rig({ speedKnown: false, held: [[0, 9], HEADER] }), 0, 9), [[0, 0]]);
  assert.deepEqual(await preparedFor(rig({ speedKnown: false, allowance: () => 25 }), 0, 9), [[0, 0]], "one piece is 20 bytes, two are 30");
});

test("a speed not known does not shorten a stretch the open already makes longer", async () => {
  const rigged = rig({ speedKnown: false, open: { seconds: 0.1, measured: true } });
  await withMeasuredRate(rigged);
  assert.deepEqual(await preparedFor(rigged, 20, 40), [[20, 28]]);
});
