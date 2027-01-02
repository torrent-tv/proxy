/**
 * @file `SampleRuns`, the packet records of an MP4 track kept as runs, answers as a list of its samples does, across its
 * blocks and after it was cut back (torrent-tv/meta#588, OpenSpec change `stated-samples`, "Packets as runs").
 *
 * A file large enough to fill several blocks is slow to build for each case, so the table is filled directly.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { RetainedBytes } from "../../services/media/container/RetainedBytes.js";
import { SampleRuns } from "../../services/media/container/SampleRuns.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { countedMemory, numbersFrom, upTo } from "./helpers/mp4-samples.js";

const CLOCK = { scale: 1000, mediaShift: 500, shift: 0.25 };
/** The first block holds 85 runs of 48 bytes, the second 170. */
const THREE_BLOCKS = 300;

/** Runs one after another in time, some of them shown earlier or later than decoded; all in steps of 10 ms, so that times recur. */
function generated(within, runs, { ordered = false } = {}) {
  let ticks = 0, address = 1000;
  return upTo(runs).map(() => {
    const run = { count: within(1, 5), ticks, duration: within(0, 4) * 10, composition: ordered ? 0 : within(-6, 6) * 10, address: address += within(0, 9),
      size: within(1, 20), keyframe: within(0, 1) === 1, restKeyframe: within(0, 3) === 0 };
    ticks += run.count * run.duration;
    address += run.count * run.size;
    return run;
  });
}

const samplesOf = (runs, { mediaShift, shift, scale } = CLOCK) => runs.flatMap(run => upTo(run.count).map(at => ({
  pts: (run.ticks + at * run.duration + run.composition - mediaShift) / scale + shift,
  keyframe: at ? run.restKeyframe : run.keyframe,
  ranges: [[run.address + at * run.size, run.address + (at + 1) * run.size - 1]],
  duration: run.duration / scale,
  dts: (run.ticks + at * run.duration - mediaShift) / scale + shift
})));

function tableOf(runs, memory = {}, clock = CLOCK) {
  const table = new SampleRuns(memory, clock);
  for (const run of runs) table.pushRun(run);
  return table;
}

/** Every answer of the table against the list of its samples, asked in and out of order. */
function assertAnswers(table, runs, within) {
  const samples = samplesOf(runs), starts = [0];
  for (const { count } of runs.slice(0, -1)) starts.push(starts.at(-1) + count);
  assert.equal(table.length, samples.length);
  assert.deepEqual([...table], samples);
  assert.equal(table.at(samples.length), undefined);
  assert.deepEqual(table.at(-1), samples.at(-1));
  for (let ask = 0; ask < 20; ask++) {
    const at = within(0, samples.length - 1);
    assert.deepEqual(table.at(at), samples[at]);
    const run = starts.findLastIndex(start => start <= at);
    assert.deepEqual([table.runStart(at), table.runEnd(at)], [starts[run], starts[run] + runs[run].count]);
    const to = within(at, Math.min(samples.length - 1, at + 30)), part = table.excerpt(at, to);
    assert.deepEqual([...part], samples.slice(at, to + 1));
    // The bytes of the samples, each stated once and ascending.
    assert.deepEqual(table.rangesOf(at, to).flatMap(([first, last]) => upTo(last - first + 1).map(byte => first + byte)),
      [...new Set(samples.slice(at, to + 1).flatMap(({ ranges: [[first, last]] }) => upTo(last - first + 1).map(byte => first + byte)))]
        .sort((left, right) => left - right));
    const from = samples[at].pts, until = from + within(0, 200) / 1000, seen = new Set();
    table.forEachRunInTimeRange(from, until, (first, end) => { for (let index = first; index < end; index++) seen.add(index); });
    samples.forEach(({ pts, duration }, index) => {
      if (pts < until && (pts >= from || pts + duration > from)) assert.ok(seen.has(index), `sample ${index} of ${from}..${until}`);
    });
    for (const seconds of [from, from + 0.0005]) {
      assert.equal(table.firstAtTime(seconds, index => table.keyframeAt(index)),
        samples.findIndex(({ pts, keyframe }) => pts === seconds && keyframe), `keyframe at ${seconds}`);
    }
  }
  const ascending = samples.every(({ pts }, at) => at === 0 || pts >= samples[at - 1].pts);
  assert.equal(table.ptsAscending, ascending);
  assert.ok(table.longestDuration >= Math.max(...samples.map(({ duration }) => duration)));
  if (!ascending) { assert.throws(() => table.firstAtOrAfter(0), /cannot be searched by time/); return; }
  for (const { pts } of [...upTo(20).map(() => samples[within(0, samples.length - 1)]), samples[0], samples.at(-1)]) {
    for (const seconds of [pts, pts - 0.0005, pts + 0.0005]) {
      const expected = samples.findIndex(sample => sample.pts >= seconds);
      assert.equal(table.firstAtOrAfter(seconds), expected < 0 ? samples.length : expected);
    }
  }
}

for (const ordered of [true, false]) {
  test(`a table of runs ${ordered ? "in" : "out of"} time order answers as the list of its samples, cut back and filled again`, () => {
    for (let seed = 1; seed <= 60; seed++) {
      const within = numbersFrom(seed), memory = countedMemory();
      const runs = generated(within, within(1, THREE_BLOCKS), { ordered });
      const table = tableOf(runs, memory.port);
      assertAnswers(table, runs, within);
      const kept = runs.slice(0, within(1, runs.length));
      table.length = samplesOf(kept).length;
      assert.equal(memory.held, table.allocatedBytes);
      assertAnswers(table, kept, within);
      const again = [...kept, ...runs.slice(kept.length).map(run => ({ ...run, size: run.size + 1 }))];
      for (const run of again.slice(kept.length)) table.pushRun(run);
      assertAnswers(table, again, within);
      table.dispose();
      assert.equal(memory.held, 0);
    }
  });
}

test("the keyframe at a time is the first in decode order, inside a run that holds the time twice and in runs that go back in time", () => {
  const run = (ticks, count, duration, keyframe, restKeyframe) =>
    ({ count, ticks: ticks + 500, duration, composition: 0, address: 0, size: 5, keyframe, restKeyframe });
  // Samples 0-2 at 1.25 s, 3-5 at 2.25, 2.29 and 2.33 s, 6-8 at 1.25 s, 9-10 at 2.29 and 2.33 s, 11 at 1.25 s, 12-13 at 3.25 s.
  const table = tableOf([run(1000, 3, 0, false, true), run(2000, 3, 40, false, false), run(1000, 3, 0, true, true),
    run(2040, 2, 40, true, false), run(1000, 1, 40, true, false), run(3000, 2, 0, false, false)]);
  const keyframeAt = seconds => table.firstAtTime(seconds, index => table.keyframeAt(index));
  assert.deepEqual([1.25, 2.25, 2.29, 2.33, 3.25, 1.3].map(keyframeAt), [1, -1, 9, -1, -1, -1]);
  assert.deepEqual([1.25, 2.29, 3.25, 1.3].map(seconds => table.firstAtTime(seconds, () => true)), [0, 4, 12, -1]);
  assert.equal(table.firstAtTime(1.25, () => false), -1);
});

test("a sample at a time is found without a look at the blocks that do not hold the time", t => {
  const table = tableOf(generated(numbersFrom(1), 5000, { ordered: true })), first = table.ptsAt(0);
  const asked = t.mock.method(table, "ptsAt");
  assert.equal(table.firstAtTime(first, () => true), 0);
  assert.equal(table.firstAtTime(first - 1, () => true), -1);
  table.firstAtTime(first, () => false);
  assert.ok(asked.mock.callCount() < 5000, `${asked.mock.callCount()} times asked for, 5000 runs`);
});

test("a table cut back right after the run whose time goes back still cannot be searched by time", () => {
  const run = ticks => ({ count: 3, ticks, duration: 40, composition: 0, address: 0, size: 5, keyframe: true, restKeyframe: true });
  const table = tableOf([run(0), run(1000), run(500), run(2000)]);
  table.length = 9;
  assert.equal(table.ptsAscending, false);
  table.length = 6;
  assert.equal(table.ptsAscending, true);
});

test("a table emptied and filled again answers of its new runs only", () => {
  const within = numbersFrom(1), table = tableOf([{ ...generated(within, 1)[0], count: 9, duration: 1000 }]);
  assert.equal(table.at(5).duration, 1);
  table.length = 0;
  assert.deepEqual([table.length, table.at(0), table.longestDuration], [0, undefined, 0]);
  const again = generated(within, 20);
  for (const run of again) table.pushRun(run);
  assert.deepEqual(table.at(5), samplesOf(again)[5]);
  assertAnswers(table, again, within);
});

test("a table takes a block of 4 KiB for its first runs and each next twice the last, to 64 KiB", () => {
  const memory = countedMemory();
  tableOf(generated(numbersFrom(1), 5000), memory.port);
  // 85, 170, 341, 682 and 1365 runs of 48 bytes, then 1365 a block.
  assert.deepEqual(memory.asked, [4096, 8192, 16384, 32768, 65536, 65536, 65536]);
});

test("the memory of a whole table is asked for at once and what is not used is given back", () => {
  for (const [runs, bytes] of [[1, 4096], [85, 4096], [86, 12_288], [255, 12_288], [256, 28_672], [2643, 126_976], [2644, 192_512]]) {
    const memory = countedMemory(), table = new SampleRuns(memory.port, CLOCK);
    table.reserveCapacity(runs);
    assert.deepEqual(memory.asked, [bytes], `${runs} runs`);
    for (const run of generated(numbersFrom(1), runs)) table.pushRun(run);
    assert.deepEqual([memory.asked.length, memory.held, table.allocatedBytes], [1, bytes, bytes], `${runs} runs`);
    table.releaseUnusedCapacity();
    assert.equal(memory.held, bytes);
  }
  const memory = countedMemory(), table = new SampleRuns(memory.port, CLOCK);
  table.reserveCapacity(5000);
  table.pushRun(generated(numbersFrom(1), 1)[0]);
  table.releaseUnusedCapacity();
  assert.equal(memory.held, 4096);
  table.releaseUnusedCapacity();
  assert.equal(memory.held, 4096);
});

test("a run that no memory is left for is refused and leaves the table as it was", async () => {
  const memory = countedMemory(4096), runs = generated(numbersFrom(1), 86);
  const { owner } = memory;
  const table = tableOf(runs.slice(0, 85), memory.port);
  assert.throws(() => table.pushRun(runs[85]), error => error instanceof IndexMemoryUnavailable && error.bytes === 8192);
  assert.throws(() => new SampleRuns(memory.port, CLOCK).reserveCapacity(86), error => error instanceof IndexMemoryUnavailable && error.bytes === 12_288);
  assert.deepEqual([memory.held, table.allocatedBytes], [4096, 4096]);
  assertAnswers(table, runs.slice(0, 85), numbersFrom(2));
  assert.deepEqual(memory.asked, [4096, 8192, 12288], "both denied reservations remain in the attempt trace");
  assert.deepEqual([owner.held(), owner.packetBytes(), owner.required()], [4096, 4096, 16384],
    "denied growth raises required bytes without being held");
  owner.allow(12288);
  table.pushRun(runs[85]);
  assertAnswers(table, runs, numbersFrom(2));
  assert.deepEqual([owner.held(), owner.packetBytes()], [12288, 12288]);
  table.dispose();
  assert.deepEqual([owner.held(), owner.packetBytes()], [0, 0]);

  const competingMemory = countedMemory(4096);
  const { owner: competingOwner, port } = competingMemory;
  const packets = tableOf(runs.slice(0, 1), port), declaration = new RetainedBytes(port);
  const payload = Buffer.alloc(4096);
  let reads = 0;
  const read = async () => { reads++; return payload; };
  await assert.rejects(declaration.read(4096, read), error => error instanceof IndexMemoryUnavailable && error.bytes === 4096);
  assert.equal(reads, 0, "the refused declaration never starts reading");
  assert.deepEqual(competingMemory.asked, [4096, 4096]);
  assert.equal(competingMemory.peak, 4096);
  assert.deepEqual([competingOwner.held(), competingOwner.packetBytes()], [4096, 4096]);
  packets.dispose();
  assert.equal(await declaration.read(4096, read), payload);
  assert.equal(reads, 1);
  assert.deepEqual(competingMemory.asked, [4096, 4096, 4096]);
  assert.deepEqual([competingOwner.held(), competingOwner.packetBytes()], [4096, 0], "the declaration uses the released space");
  competingOwner.forget("source");
  assert.deepEqual([competingOwner.held(), competingOwner.packetBytes(), competingOwner.required()], [0, 0, 0]);
  await assert.rejects(declaration.read(4096, read), /Metadata allocation is no longer available/);
  assert.equal(reads, 1);
});

test("a table let go of takes no run", () => {
  const [run] = generated(numbersFrom(1), 1), table = tableOf([run]);
  table.dispose();
  assert.throws(() => table.pushRun(run), /were released/);
});

// ---------------------------------------------------------------------------------------------------------------
// Decoder dependencies
// ---------------------------------------------------------------------------------------------------------------

const MP3 = { ...CLOCK, hasDependencies: () => true };
const steady = count => [{ count, ticks: 0, duration: 26, composition: 0, address: 0, size: 417, keyframe: true, restKeyframe: true }];
const dependencyOf = ({ decodeFromIndex, decodeDependencyUnknown }) => [decodeFromIndex, decodeDependencyUnknown];

test("the dependencies of samples are held by pages of 1024, and an excerpt reads them under the numbers of the whole table", () => {
  const memory = countedMemory(), table = tableOf(steady(5000), memory.port, MP3);
  for (const at of [0, 1023, 1024, 3000]) table.setDecodeFromIndex(at, Math.max(0, at - 2));
  // One page for the first 1024 samples, one for the next, one for that of sample 3000; four bytes a sample.
  assert.deepEqual(memory.asked, [4096, 4096, 4096, 4096]);
  assert.equal(table.allocatedBytes, 4 * 4096);
  assert.deepEqual([0, 1, 1023, 1024, 3000, 4000].map(at => dependencyOf(table.at(at))),
    [[0, undefined], [1, true], [1021, undefined], [1022, undefined], [2998, undefined], [4000, true]]);
  const part = table.excerpt(1023, 3001);
  table.setDecodeFromIndex(1024, 0);
  assert.deepEqual([0, 1, 2, 1977, 1978].map(at => dependencyOf(part.at(at))),
    [[1021, undefined], [0, undefined], [1025, true], [2998, undefined], [3001, true]], "one set later is seen");
  table.dispose();
  assert.equal(memory.held, 0);
});

test("decoding begins at the earliest sample that one of those asked for depends on", () => {
  const table = tableOf(steady(5000), {}, MP3);
  for (const [at, first] of [[100, 90], [1023, 1000], [1024, 1010], [2047, 2000], [2048, 2040], [4000, 10]]) table.setDecodeFromIndex(at, first);
  for (const [first, last, start] of [[100, 100, 90], [101, 1022, 101], [99, 99, 99], [99, 100, 90], [1001, 1023, 1000],
    [1023, 1024, 1000], [1024, 1024, 1010], [1024, 2046, 1010], [1025, 2047, 1025], [2046, 2047, 2000], [2048, 2048, 2040], [2049, 3999, 2049],
    [3999, 4000, 10], [4001, 4999, 4001]]) {
    assert.equal(table.decodeStart(first, last), start, `${first}..${last}`);
  }
});

test("a table cut back forgets the dependencies of the samples it lost", () => {
  const memory = countedMemory(), table = tableOf([...steady(1500), ...steady(3500)], memory.port, MP3);
  for (const at of [1499, 1500, 3000]) table.setDecodeFromIndex(at, at - 1);
  table.length = 1500;
  assert.equal(memory.held, 2 * 4096);
  for (const run of steady(3500)) table.pushRun(run);
  assert.deepEqual([1499, 1500, 3000].map(at => dependencyOf(table.at(at))), [[1498, undefined], [1500, true], [3000, true]]);
});

test("a dependency of no sample, on a later sample or on one past 32 bits is refused", () => {
  const table = tableOf(steady(10), {}, MP3), long = tableOf(steady(2 ** 33), {}, MP3);
  for (const [at, first] of [[-1, 0], [10, 0], [1.5, 0], [5, 6], [5, -1], [5, 0.5]]) {
    assert.throws(() => table.setDecodeFromIndex(at, first), TypeError, `${at} on ${first}`);
  }
  assert.throws(() => long.setDecodeFromIndex(2 ** 32, 2 ** 32 - 1), TypeError);
  long.setDecodeFromIndex(2 ** 32, 2 ** 32 - 2);
  assert.deepEqual(dependencyOf(long.at(2 ** 32)), [2 ** 32 - 2, undefined]);
  assert.equal(long.firstAtOrAfter(long.ptsAt(2 ** 32)), 2 ** 32);
});

test("a sample outside the table is an error", () => {
  const table = tableOf(steady(10));
  for (const at of [-1, 10, Number.NaN]) assert.throws(() => table.ptsAt(at), RangeError);
});
