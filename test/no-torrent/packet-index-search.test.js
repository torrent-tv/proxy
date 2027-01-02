import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { blockSeconds } from "../../services/media/container/matroska-clusters.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { PacketRecordsChain } from "../../services/media/container/PacketRecordsChain.js";
import { SampleRuns } from "../../services/media/container/SampleRuns.js";
import { RangeUnion } from "../../utils/byte-ranges.js";

// No file, no torrent: packet facts only.
//
// An interval of records in time order is found by search rather than by
// reading every record (torrent-tv/meta#166: a two-hour soundtrack read in full
// for each of two thousand intervals stopped the proxy's main thread). The
// search must choose exactly what the rule chooses over every record.

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * The packets the rule selects for a copy of sound, read from every record: those that start before `to` and either start
 * at `from` or later, or reach past it while the packet after them has not started by `from`.
 */
function selectedByRule(packets, from, to) {
  const nextHasStarted = (packet, next) => next !== undefined && next.pts >= packet.pts && next.pts <= from;
  return packets.map((packet, index) => ({ packet, index }))
    .filter(({ packet, index }) => packet.pts < to &&
      (packet.pts >= from || (packet.pts + packet.duration > from && !nextHasStarted(packet, packets[index + 1]))))
    .map(({ index }) => index);
}

test("an audio interval is found by search and holds exactly the packets the rule selects", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = numbers(seed);
    const index = new PacketIndex();
    index.declareTrack(1, { type: "audio", codecId: "ac3" });
    const packets = [];
    let pts = random() * 2;
    for (let at = 0; at < 400; at++) {
      // Gaps, equal times, and now and then a packet far longer than the rest.
      const duration = random() < 0.03 ? 1 + random() * 5 : random() * 0.05;
      packets.push({ pts, duration, keyframe: true, ranges: [[at * 10, at * 10 + 9]] });
      index.append(1, packets.at(-1));
      pts += random() < 0.1 ? 0 : random() * 0.06;
    }
    index.complete(1);
    for (let probe = 0; probe < 60; probe++) {
      const from = random() * pts;
      const to = from + 0.01 + random() * 3;
      const expected = selectedByRule(packets, from, to);
      const input = index.inputFor({ trackId: 1, from, to, mode: "copy" });
      if (!expected.length) {
        assert.notEqual(input.kind, "result", `seed ${seed}: [${from}, ${to}) holds nothing`);
        continue;
      }
      assert.equal(input.kind, "result", `seed ${seed}: [${from}, ${to})`);
      assert.deepEqual([...input.packets].map(packet => packet.ranges[0][0] / 10),
        Array.from({ length: expected.at(-1) - expected[0] + 1 }, (_, offset) => expected[0] + offset),
        `seed ${seed}: [${from}, ${to})`);
    }
  }
});

test("records whose times go back use block bounds and retain exact interval inputs", () => {
  const records = new PacketRecords();
  for (const pts of [0, 1, 2]) records.push({ pts, duration: 1, ranges: [[0, 0]] });
  assert.equal(records.ptsAscending, true);
  assert.equal(records.firstAtOrAfter(1.5), 2);
  records.push({ pts: 1.5, duration: 4, ranges: [[0, 0]] });
  assert.equal(records.ptsAscending, false);
  assert.throws(() => records.firstAtOrAfter(1), /cannot be searched/);
  assert.equal(records.longestDuration, 4);
  // Removing the record that went back restores the order of what is left.
  records.length = 3;
  assert.equal(records.ptsAscending, true);
  records.push({ pts: 3, duration: 1, ranges: [[0, 0]] });
  assert.equal(records.ptsAscending, true);
  records.setDuration(0, 9);
  assert.equal(records.longestDuration, 9, "a longer duration set later widens the search");

  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "ac3" });
  for (const pts of [0, 2, 1, 3]) index.append(1, { pts, duration: 0.5, keyframe: true, ranges: [[pts * 10, pts * 10 + 9]] });
  index.complete(1);
  const input = index.inputFor({ trackId: 1, from: 0.9, to: 1.6, mode: "copy" });
  assert.deepEqual([...input.packets].map(packet => packet.pts), [1], "reordered records retain decode order");
});

test("time bounds remain a safe superset after duration changes and truncation", () => {
  const records = new PacketRecords();
  for (let group = 0; group < 1000; group++) {
    for (const offset of [0, 3, 1, 2]) {
      records.push({ pts: group * 4 + offset, duration: 0.5, ranges: [[records.length, records.length]] });
    }
  }
  records.setDuration(4, 5);
  const actual = [];
  records.forEachInTimeRange(3.5, 8, index => actual.push(index));
  const expected = Array.from({ length: records.length }, (_, index) => index)
    .filter(index => records.ptsAt(index) < 8 &&
      (records.ptsAt(index) >= 3.5 || records.ptsAt(index) + records.durationAt(index) > 3.5));
  assert.deepEqual(actual, expected);
  assert.equal(records.someAtTime(7, index => records.ptsAt(index) === 7), true);

  records.length = 2500;
  const afterTruncate = [];
  records.forEachInTimeRange(2490, 2500, index => afterTruncate.push(index));
  const afterExpected = Array.from({ length: records.length }, (_, index) => index)
    .filter(index => records.ptsAt(index) < 2500 &&
      (records.ptsAt(index) >= 2490 || records.ptsAt(index) + records.durationAt(index) > 2490));
  assert.deepEqual(afterTruncate, afterExpected);
  const removed = [];
  records.forEachInTimeRange(2500, 2504, index => removed.push(index));
  assert.deepEqual(removed, []);
});

test("a narrow interval reads fewer timestamp entries than the reordered table contains", () => {
  const records = new PacketRecords();
  const order = [0, 3, 1, 2];
  for (let group = 0; group < 3000; group++) {
    for (const offset of order) {
      records.push({ pts: (group * 4 + offset) / 24, duration: 1 / 24, keyframe: true,
        ranges: [[records.length, records.length]] });
    }
  }
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  index.sharePackets(1, records);
  index.complete(1);
  index.boundsOf(1);
  const ordered = Array.from({ length: records.length }, (_, position) => records.ptsAt(position));
  let reads = 0;
  const ptsAt = records.ptsAt.bind(records);
  records.ptsAt = position => { reads++; return ptsAt(position); };

  const from = 6000 / 24, to = 6010 / 24;
  const result = index.inputFor({ trackId: 1, from, to, mode: "copy" });
  const selected = ordered.flatMap((pts, position) =>
    pts < to && (pts >= from || pts + records.durationAt(position) > from) ? [position] : []);
  assert.equal(result.kind, "result");
  assert.deepEqual([...result.packets].map(packet => packet.pts),
    ordered.slice(selected[0], selected.at(-1) + 1));
  assert.ok(reads < records.length, `${reads} timestamp reads for ${records.length} records`);
});

test("an interval of records in time order is found without reading those before it", () => {
  const records = new PacketRecords();
  for (let at = 0; at < 12_000; at++) {
    records.push({ pts: at / 24, duration: 1 / 24, keyframe: true, ranges: [[at, at]] });
  }
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  index.sharePackets(1, records);
  index.complete(1);
  let reads = 0;
  const ptsAt = records.ptsAt.bind(records);
  records.ptsAt = position => { reads++; return ptsAt(position); };
  const before = 6000;
  assert.equal(index.kindFor({ trackId: 1, from: before / 24, to: (before + 10) / 24, mode: "copy" }), "result");
  assert.ok(reads < before, `${reads} timestamp reads, ${before} records before the interval`);
});

test("decoding a stretch of records begins at the earliest record that one of them depends on", () => {
  const records = new PacketRecords();
  [0, 0, 1, 0, 4].forEach((decodeFromIndex, at) => records.push({ pts: at, duration: 1, keyframe: true, ranges: [[at * 10, at * 10 + 9]], decodeFromIndex }));
  records.push({ pts: 5, duration: 1, keyframe: true, ranges: [[50, 59]] });
  assert.deepEqual([[1, 1], [2, 2], [2, 3], [4, 5], [5, 5]].map(([first, last]) => records.decodeStart(first, last)), [0, 1, 0, 4, 5]);
});

const TABLES = {
  "single records": packets => recordsWith(packets),
  // The second table begins in the middle of what adjoins.
  "joined readings": packets => new PacketRecordsChain([recordsWith(packets.slice(0, 2)), recordsWith(packets.slice(2))]),
  "runs of samples": packets => {
    const table = new SampleRuns({}, { scale: 1, mediaShift: 0, shift: 0 });
    for (const [at, { ranges: [[start, end]] }] of packets.entries()) {
      table.pushRun({ count: 1, ticks: at, duration: 1, composition: 0, address: start, size: end - start + 1, keyframe: true, restKeyframe: true });
    }
    return table;
  }
};

const packetsAt = ranges => ranges.map((range, pts) => ({ pts, duration: 1, keyframe: true, ranges: [range] }));

for (const [kind, tableOf] of Object.entries(TABLES)) test(`packets that adjoin in the file leave one range, and those apart keep theirs: ${kind}`, () => {
  // One byte is left out after 29; one after 56; 50 lies before what was read last.
  const ranges = [[10, 14], [15, 19], [20, 24], [25, 29], [31, 34], [70, 74], [50, 54], [55, 56], [58, 59]];
  const table = tableOf(packetsAt(ranges));
  assert.deepEqual(table.rangesOf(0, 3), [[10, 29]]);
  assert.deepEqual(table.rangesOf(1, 4), [[15, 29], [31, 34]]);
  assert.deepEqual(table.rangesOf(4, 6), [[31, 34], [50, 54], [70, 74]]);
  assert.deepEqual(table.rangesOf(6, 8), [[50, 56], [58, 59]]);
  assert.deepEqual(table.rangesOf(2, 2), [[20, 24]]);
  assert.deepEqual([...table].map(packet => packet.ranges[0]), ranges, "the table keeps the range of each packet");
});

// The owner of a union lists it once: listed after each table or run added, a union of ranges that go back in the file is
// sorted whole every time.
for (const [kind, tableOf] of Object.entries(TABLES)) {
  test(`ranges added to a union given are not listed by the table: ${kind}`, t => {
    const table = tableOf(packetsAt([[5_000, 5_009], [3_000, 3_009], [1_000, 1_009], [0, 9]]));
    const listed = t.mock.method(RangeUnion.prototype, "list");
    const union = new RangeUnion();
    assert.equal(table.rangesOf(0, 3, union), undefined);
    assert.equal(listed.mock.callCount(), 0);
    assert.deepEqual(union.list(), [[0, 9], [1_000, 1_009], [3_000, 3_009], [5_000, 5_009]]);
    listed.mock.resetCalls();
    assert.deepEqual(table.rangesOf(0, 3), [[0, 9], [1_000, 1_009], [3_000, 3_009], [5_000, 5_009]]);
    assert.equal(listed.mock.callCount(), 1, "without a union, the list is made once, whatever the parts");
  });
}

test("the parts of one packet that adjoin the packets around them are joined with them", () => {
  const table = recordsWith([{ pts: 0, duration: 1, ranges: [[0, 9], [20, 29]] }, { pts: 1, duration: 1, ranges: [[30, 39], [40, 49], [60, 69]] },
    { pts: 2, duration: 1, ranges: [[70, 79]] }]);
  assert.deepEqual(table.rangesOf(0, 2), [[0, 9], [20, 49], [60, 79]]);
});

function recordsWith(packets) {
  const records = new PacketRecords();
  for (const packet of packets) records.push(packet);
  return records;
}

test("an interval without text asks for no bytes, those of its codec included", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "subtitle", codecRanges: [[5, 9]] });
  index.coverThrough(1, 4);
  const input = index.inputFor({ trackId: 1, from: 2, to: 4 });
  assert.deepEqual([input.kind, input.packetCount, input.ranges], ["result", 0, []]);
});

test("the decode start is read where a record states a hash, a stream or both before it", () => {
  const stated = [{ expectedHash: "a".repeat(64) }, { streamId: 7 }, { expectedHash: "b".repeat(64), streamId: 7 }];
  for (const facts of stated) {
    const records = new PacketRecords();
    for (let at = 0; at < 6; at++) {
      records.push({ pts: at, duration: 1, ranges: [[at, at]], ...facts, ...(at === 4 ? { decodeFromIndex: 2 } : {}) });
    }
    assert.equal(records.decodeStart(4, 5), 2, Object.keys(facts).join());
    assert.equal(records.decodeStart(3, 3), 3, `no dependency stated: ${Object.keys(facts).join()}`);
  }
});

test("a dependency of a later reading on an earlier one bounds the decode start of the stretches that hold it", () => {
  const readingOf = first => {
    const records = new PacketRecords();
    for (let at = 0; at < 4; at++) records.push({ pts: first + at, duration: 1, ranges: [[first + at, first + at]], decodeFromIndex: at });
    return records;
  };
  const chain = new PacketRecordsChain([readingOf(0), readingOf(4)]);
  chain.setDecodeFromIndex(6, 1);
  for (const [first, last, start] of [[5, 7, 1], [6, 6, 1], [6, 7, 1], [5, 6, 1], [4, 5, 4], [7, 7, 7]]) {
    assert.equal(chain.decodeStart(first, last), start, `${first}..${last}`);
  }
  assert.equal(chain.excerpt(4, 7).at(2).decodeFromIndex, 1);
});

// torrent-tv/meta#588, OpenSpec change `joined-input-ranges`: the ranges of an interval are joined as they are gathered.

/**
 * Chosen between two measurements on Node 24.23.0: the planning below ran in 8 MiB of old space with the ranges joined as
 * they are added, and ran out of 20 MiB where a list held a range for each packet until all of them were merged.
 */
const HEAP_MEBIBYTES = 16;

test("packets that lie in turn in two parts of a file are planned as two ranges, with no list of one for each",
  { timeout: 120_000 }, () => {
    const script = `
      import { PacketIndex } from ${JSON.stringify(new URL("../../services/media/container/PacketIndex.js", import.meta.url).href)};
      const PACKETS = 192_000, FAR = 1_000_000_000;
      const index = new PacketIndex();
      index.declareTrack(1, { type: "audio", codecId: "ac3" });
      // A byte for each packet, one byte apart within its part.
      for (let number = 0; number < PACKETS; number++) {
        const at = (number % 2) * FAR + Math.floor(number / 2) * 2;
        index.append(1, { pts: number, duration: 1, keyframe: true, ranges: [[at, at]] });
      }
      index.complete(1);
      process.stdout.write(JSON.stringify(index.inputFor({ trackId: 1, from: 0, to: PACKETS }).ranges));
    `;
    const run = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MEBIBYTES}`, "--input-type=module", "--eval", script],
      { encoding: "utf8", windowsHide: true, timeout: 90_000 });
    assert.equal(run.status, 0, run.stderr.split("\n").find(line => line.includes("heap")) ?? run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [[0, 191_998], [1_000_000_000, 1_000_191_998]]);
  });

// torrent-tv/meta#634, OpenSpec change `copied-sound-run-start`: a packet of copied sound ends where the next one starts.

/**
 * Where AAC packet `number` is stated to start. Matroska states a block's time in whole milliseconds, and the track's
 * `CodecDelay`, 1024 samples cut to whole nanoseconds, is taken off it (`blockSeconds`).
 */
function aacStart(number, sampleRate, { delayed = true, rounded = true } = {}) {
  const milliseconds = number * 1024 / sampleRate * 1000;
  return blockSeconds(0, rounded ? Math.round(milliseconds) : milliseconds,
    { codecDelaySeconds: delayed ? Math.floor(1024e9 / sampleRate) / 1e9 : 0 }, 0.001);
}

/** A track of `count` such packets, packet `n` in the bytes `10n` to `10n + 9`. */
function aacTrack(count, sampleRate, options) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "A_AAC" });
  for (let number = 0; number < count; number++) {
    index.append(1, { pts: aacStart(number, sampleRate, options), duration: 1024 / sampleRate, keyframe: true,
      ranges: [[number * 10, number * 10 + 9]] });
  }
  index.complete(1);
  return index;
}

/** The numbers of the first and the last packet of an answer over such a track. */
const firstAndLast = ({ ranges }) => [ranges[0][0] / 10, (ranges.at(-1)[1] + 1) / 10 - 1];

test("copied sound asked for from 8 s begins with the packet stated at 7.999667 s (AC-F1.1)", () => {
  const index = aacTrack(600, 48_000);
  assert.deepEqual([375, 376].map(number => aacStart(number, 48_000).toFixed(6)), ["7.978667", "7.999667"]);
  const request = { trackId: 1, from: 8, to: 12, mode: "copy" };
  const answer = index.inputFor(request);
  assert.equal(answer.kind, "result");
  assert.equal(index.kindFor(request), "result");
  assert.equal(firstAndLast(answer)[0], 376);
  assert.equal(answer.decodeFrom, aacStart(376, 48_000));
  assert.equal(answer.packets.at(0).pts, aacStart(376, 48_000));
});

test("a packet is not taken when the next one starts exactly at the interval's start (AC-F1.1)", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  for (const [position, pts] of [0.75, 1, 2].entries()) {
    index.append(1, { pts, duration: 0.5, keyframe: true, ranges: [[position * 10, position * 10 + 9]] });
  }
  index.complete(1);
  const answer = index.inputFor({ trackId: 1, from: 1, to: 2, mode: "copy" });
  assert.deepEqual([...answer.packets].map(packet => packet.pts), [1]);
});

test("re-encoded sound asked for from 8 s is selected as before, with its decoder's packet in front (AC-F1.1)", () => {
  const answer = aacTrack(600, 48_000).inputFor({ trackId: 1, from: 8, to: 12, mode: "transcode" });
  assert.equal(firstAndLast(answer)[0], 374);
});

test("copied sound asked for from inside a packet keeps that packet (AC-F1.2)", () => {
  const answer = aacTrack(600, 48_000).inputFor({ trackId: 1, from: 7.99, to: 12, mode: "copy" });
  assert.equal(firstAndLast(answer)[0], 375);
});

test("the last packet of a track is kept when the cut divides it (AC-F1.2)", () => {
  const index = aacTrack(376, 48_000);
  const answer = index.inputFor({ trackId: 1, from: 7.99, to: 12, mode: "copy" });
  assert.deepEqual(firstAndLast(answer), [375, 375]);
});

test("the only packet of a track is kept when the cut divides it (AC-F1.2)", () => {
  const index = aacTrack(1, 48_000, { delayed: false });
  const answer = index.inputFor({ trackId: 1, from: 0.01, to: 1, mode: "copy" });
  assert.equal(answer.kind, "result");
  assert.deepEqual(firstAndLast(answer), [0, 0]);
});

test("a record that goes back in time does not end the packet before it (AC-F1.2)", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "ac3" });
  index.append(1, { pts: 0.9, duration: 0.5, keyframe: true, ranges: [[0, 9]] });
  index.append(1, { pts: 0.5, duration: 0.1, keyframe: true, ranges: [[10, 19]] });
  index.complete(1);
  const answer = index.inputFor({ trackId: 1, from: 1, to: 2, mode: "copy" });
  assert.deepEqual([...answer.packets].map(packet => packet.pts), [0.9]);
});

/** The grids of the change's table of films, by the length of a piece in seconds. */
const CUT_GRIDS = [["every 4 s", 4], ["every 4.004 s", 4.004], ["101 frames at 24000/1001", 101 * 1001 / 24000],
  ["103 frames at 25 fps", 103 / 25]];

/**
 * Over ten minutes of such sound, cut in whole milliseconds as a keyframe's time is stated, how many cuts of each grid leave two packets in both neighbouring intervals, and how many
 * leave a packet in neither. The film's two ends count as cuts of the second kind: nothing that plays after 0 may lie
 * before the first interval's first packet.
 */
function faultyCuts(sampleRate, options) {
  const count = Math.ceil(600 * sampleRate / 1024);
  const index = aacTrack(count, sampleRate, options);
  return CUT_GRIDS.map(([grid, step]) => {
    const cut = number => blockSeconds(0, Math.round(number * step * 1000), undefined, 0.001);
    let previous = null, repeated = 0, lost = 0;
    for (let piece = 0; piece * step < 600; piece++) {
      const [first, last] = firstAndLast(index.inputFor({ trackId: 1, from: cut(piece), to: cut(piece + 1), mode: "copy" }));
      if (previous === null) lost += aacStart(first, sampleRate, options) > 0 ? 1 : 0;
      else if (first < previous) repeated++;
      else if (first > previous + 1) lost++;
      previous = last;
    }
    if (previous !== count - 1) lost++;
    return { grid, repeated, lost };
  });
}

const NO_FAULTY_CUT = CUT_GRIDS.map(([grid]) => ({ grid, repeated: 0, lost: 0 }));

for (const sampleRate of [48_000, 44_100]) {
  test(`no cut repeats two packets or loses one: AAC ${sampleRate} Hz with CodecDelay, starts in whole milliseconds (AC-F1.3)`,
    () => {
      assert.deepEqual(faultyCuts(sampleRate), NO_FAULTY_CUT);
    });
}

for (const [sampleRate, what, options] of [48_000, 44_100].flatMap(sampleRate => [
  [sampleRate, "without CodecDelay, starts in whole milliseconds", { delayed: false }],
  [sampleRate, "with CodecDelay, exact starts", { rounded: false }],
  [sampleRate, "without CodecDelay, exact starts", { delayed: false, rounded: false }]
])) {
  test(`no cut repeats two packets or loses one: AAC ${sampleRate} Hz ${what} (AC-F1.3)`, () => {
    assert.deepEqual(faultyCuts(sampleRate, options), NO_FAULTY_CUT);
  });
}
