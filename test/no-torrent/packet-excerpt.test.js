/**
 * @file The packets of an interval are a view of the table that states them: they are made one at a time when asked for, and
 * are read as they were planned after the table was let go of (torrent-tv/meta#588, OpenSpec change
 * `packet-by-packet-input`, "The packets of an interval are a view"). Tables built by the test; no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { PacketRecordsChain } from "../../services/media/container/PacketRecordsChain.js";
import { SampleRuns } from "../../services/media/container/SampleRuns.js";
import { countedMemory, upTo } from "./helpers/mp4-samples.js";
import { indexOf, RATE, SOUND_TABLES, soundPacket } from "./helpers/packet-tables.js";

/** An interval of four seconds that begins and ends inside a packet: the packets FIRST..LAST. */
const FIRST = 24_000, LAST = FIRST + 4 * RATE;
const FOUR_SECONDS = { trackId: 1, from: (FIRST + 0.5) / RATE, to: (LAST + 0.5) / RATE };

/** How many packets the tables make from now on. A chain asks its parts, so each packet is counted once. */
function countMade(t) {
  const counted = { made: 0 };
  for (const { prototype } of [SampleRuns, PacketRecords]) {
    const { at } = prototype;
    prototype.at = function (place) { counted.made++; return at.call(this, place); };
    t.after(() => { prototype.at = at; });
  }
  return counted;
}

const withoutDecodeTime = ({ dts: _dts, ...packet }) => packet;

for (const [kind, tableOf] of Object.entries(SOUND_TABLES)) {
  test(`an interval of 192 000 packets is planned without making one: ${kind}`, t => {
    const memory = countedMemory(), { owner } = memory;
    const { table, parts } = tableOf(LAST + 1000, memory.port);
    const index = indexOf(table);
    const allocated = parts.reduce((bytes, part) => bytes + part.allocatedBytes, 0);
    const before = [owner.held(), owner.packetBytes()];
    const asked = memory.asked.length, counted = countMade(t);
    for (const [mode, last] of [["copy", LAST], ["transcode", LAST + 1]]) {
      const input = index.inputFor({ ...FOUR_SECONDS, mode });
      assert.deepEqual([input.kind, input.packetCount, input.packets.length], ["result", last - FIRST + 1, last - FIRST + 1]);
      assert.deepEqual([input.ranges, input.packetRanges], Array(2).fill([[soundPacket(FIRST).ranges[0][0], soundPacket(last).ranges[0][0]]]));
      assert.equal(counted.made, 0, `${mode}: packets made in planning`);
    }
    assert.equal(memory.asked.length, asked, "the index memory is asked for nothing");
    assert.ok(asked > 0 && allocated > 0, "construction requests real storage");
    assert.deepEqual(before, [allocated, allocated], "construction holds the constituent tables in the owner");
    assert.deepEqual([owner.held(), owner.packetBytes()], before, "planning does not change those holds");
  });

  test(`a packet of an interval is made when it is asked for, by its place or in turn: ${kind}`, t => {
    const first = 2000, count = 3000, last = first + count - 1;
    const { packets } = indexOf(tableOf(6000).table)
      .inputFor({ trackId: 1, from: (first + 0.5) / RATE, to: (last + 0.5) / RATE, mode: "copy" });
    const counted = countMade(t);
    for (const place of [0, 1, 1500, count - 1]) {
      counted.made = 0;
      assert.deepEqual(withoutDecodeTime(packets.at(place)), soundPacket(first + place));
      assert.equal(counted.made, 1, `packets made for the one at ${place}`);
    }
    assert.equal(packets.at(count), undefined, "the table goes on, the interval does not");
    const before = packets.at(-1);
    assert.ok(!before || before.pts >= first / RATE, "nor does it begin before its first packet");
    counted.made = 0;
    let place = 0;
    for (const packet of packets) {
      assert.deepEqual(withoutDecodeTime(packet), soundPacket(first + place));
      if (++place === 3) break;
    }
    assert.ok(counted.made <= 4, `${counted.made} packets made for a reader that stopped at the third`);
    assert.deepEqual([...packets].map(withoutDecodeTime), upTo(count).map(at => soundPacket(first + at)));
  });

  test(`the packets of an interval are read as they were planned after the table was let go of: ${kind}`, () => {
    const interval = { trackId: 1, from: 100.5 / RATE, to: 900.5 / RATE, mode: "copy" };
    const { table, parts } = tableOf(1000), index = indexOf(table);
    const { packets } = index.inputFor(interval);
    index.dispose();
    for (const part of parts) part.dispose();
    assert.deepEqual([packets.length, packets.at(801)], [801, undefined]);
    assert.deepEqual([...packets].map(withoutDecodeTime), upTo(801).map(at => soundPacket(100 + at)));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The table goes on, or is cut back, while a view of it is held
// ---------------------------------------------------------------------------------------------------------------

/** Packet `at` of a table that states other facts at the same place. */
const otherPacket = at => ({ ...soundPacket(at), duration: 5, ranges: [[9_000_000 + at, 9_000_000 + at]] });
const runFrom = (first, count, { address = soundPacket(first).ranges[0][0], duration = 1 } = {}) =>
  ({ count, ticks: first, duration, composition: 0, address, size: 1, keyframe: true, restKeyframe: true });

/** An empty table of each kind, how packets are added to it, and how the same places are filled with other packets. */
const GROWING = {
  "runs of an MP4": () => {
    const table = new SampleRuns({}, { scale: RATE, mediaShift: 0, shift: 0 });
    return { table, add: (first, end) => { for (let at = first; at < end; at++) table.pushRun(runFrom(at, 1)); },
      addOther: (first, end) => { for (let at = first; at < end; at++) table.pushRun(runFrom(at, 1, { address: 9_000_000 + at, duration: 5 })); } };
  },
  "single records": () => {
    const table = new PacketRecords();
    return { table, add: (first, end) => { for (let at = first; at < end; at++) table.push(soundPacket(at)); },
      addOther: (first, end) => { for (let at = first; at < end; at++) table.push(otherPacket(at)); } };
  }
};

for (const [kind, tableOf] of Object.entries(GROWING)) {
  for (const [what, change] of [
    // The first blocks hold 85 runs, or 56 records and 512 addresses: what follows takes new ones.
    ["the table went on", ({ add }) => add(300, 3000)],
    ["the packets after them were cut off and stated again", ({ table, addOther }) => { table.length = 250; addOther(250, 3000); }],
    ["the table was emptied and filled with others", ({ table, addOther }) => { table.length = 0; addOther(0, 3000); }]
  ]) test(`the packets of an interval stay as planned when ${what}: ${kind}`, () => {
    const growing = tableOf();
    growing.add(0, 300);
    const { packets } = indexOfUnfinished(growing.table).inputFor({ trackId: 1, from: 20.5 / RATE, to: 249.5 / RATE, mode: "copy" });
    change(growing);
    assert.equal(packets.length, 230);
    assert.equal(packets.at(230), undefined);
    assert.deepEqual([...packets].map(withoutDecodeTime), upTo(230).map(at => soundPacket(20 + at)));
  });
}

/** An index over a table whose reading goes on. */
function indexOfUnfinished(table) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "pcm_u8" });
  index.sharePackets(1, table);
  index.coverThrough(1, 1);
  return index;
}

test("the packets of joined readings stay as planned when the last reading goes on", () => {
  const parts = [new PacketRecords(), new PacketRecords()];
  for (const at of upTo(300)) parts[at < 100 ? 0 : 1].push(soundPacket(at));
  const { packets } = indexOfUnfinished(new PacketRecordsChain(parts)).inputFor({ trackId: 1, from: 20.5 / RATE, to: 249.5 / RATE, mode: "copy" });
  for (let at = 300; at < 3000; at++) parts[1].push(soundPacket(at));
  for (const part of parts) part.dispose();
  assert.equal(packets.length, 230);
  assert.deepEqual([...packets].map(withoutDecodeTime), upTo(230).map(at => soundPacket(20 + at)));
});

// ---------------------------------------------------------------------------------------------------------------
// By runs
// ---------------------------------------------------------------------------------------------------------------

/** Three runs that do not adjoin: samples 0-4, 5-8 and 9-14, of 2, 3 and 4 bytes. */
const RUNS = [{ count: 5, address: 100, size: 2 }, { count: 4, address: 200, size: 3 }, { count: 6, address: 300, size: 4 }];

function threeRuns() {
  const table = new SampleRuns({}, { scale: 10, mediaShift: 0, shift: 0 });
  let ticks = 0;
  for (const run of RUNS) {
    table.pushRun({ ...run, ticks, duration: 10, composition: 0, keyframe: true, restKeyframe: true });
    ticks += run.count * 10;
  }
  return table;
}

const statedRuns = runs => [...runs].map(({ count, address, size }) => ({ count, address, size }));

test("the packets of an interval that begins and ends inside a run are given by the runs they lie in", () => {
  const { packets } = indexOf(threeRuns()).inputFor({ trackId: 1, from: 2.5, to: 11.5, mode: "copy" });
  assert.deepEqual(statedRuns(packets.runs()), [{ count: 3, address: 104, size: 2 }, { count: 4, address: 200, size: 3 }, { count: 3, address: 300, size: 4 }]);
  assert.deepEqual([...packets.runs()].flatMap(run => upTo(run.count).map(offset => run.at(offset))), [...packets]);
  const inside = indexOf(threeRuns()).inputFor({ trackId: 1, from: 6.5, to: 7.5, mode: "copy" }).packets;
  assert.deepEqual(statedRuns(inside.runs()), [{ count: 2, address: 203, size: 3 }]);
});

test("a table of runs gives all its samples by runs", () => {
  assert.deepEqual(statedRuns(threeRuns().runs()), RUNS);
});

test("each packet of single records is a run of its own", () => {
  for (const kind of ["single records", "joined readings of a Matroska track"]) {
    const { packets } = indexOf(SOUND_TABLES[kind](30).table).inputFor({ trackId: 1, from: 5.5 / RATE, to: 20.5 / RATE, mode: "copy" });
    const runs = [...packets.runs()];
    assert.deepEqual(runs.map(({ count, address }) => [count, address]), upTo(16).map(at => [1, soundPacket(5 + at).ranges[0][0]]), kind);
    assert.deepEqual(runs.map(run => run.at(0)), [...packets], kind);
  }
});

/** Per kind of table a view over packets of unequal sizes, some of two ranges. */
const UNEQUAL = {
  "runs of an MP4": () => indexOf(threeRuns()).inputFor({ trackId: 1, from: 2.5, to: 11.5, mode: "copy" }).packets,
  "single records": () => unequalRecords(0, 2000).excerpt(3, 1500),
  "joined readings of a Matroska track": () =>
    new PacketRecordsChain([unequalRecords(0, 700), unequalRecords(700, 1300), unequalRecords(1300, 2000)]).excerpt(3, 1500)
};

function unequalRecords(first, end) {
  const records = new PacketRecords();
  for (let at = first; at < end; at++) {
    const start = at * 100;
    records.push({ ...soundPacket(at), ranges: [[start, start + at % 7], ...(at % 3 ? [] : [[start + 50, start + 50 + at % 5]])] });
  }
  return records;
}

for (const [kind, viewOf] of Object.entries(UNEQUAL)) {
  test(`the bytes of a stretch of a view are those of its packets, with none made: ${kind}`, t => {
    const view = viewOf(), last = view.length - 1;
    const sizes = [...view].map(packet => packet.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0));
    const counted = countMade(t);
    for (const [first, to] of [[0, last], [0, 0], [last, last], [1, last - 1], [2, 4], [5, 5]]) {
      assert.equal(view.bytesOf(first, to), sizes.slice(first, to + 1).reduce((sum, size) => sum + size, 0), `${first}..${to}`);
    }
    assert.equal(counted.made, 0);
  });
}

test("an interval without text has a view of no packets", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "subtitle" });
  index.coverThrough(1, 4);
  const { packets, packetCount } = index.inputFor({ trackId: 1, from: 2, to: 4 });
  assert.deepEqual([packetCount, packets.length, packets.at(0), [...packets], [...packets.runs()]], [0, 0, undefined, [], []]);
});
