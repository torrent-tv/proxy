import assert from "node:assert/strict";
import test from "node:test";
import { matroskaClosingSyncAt, readMatroskaPackets, walkMatroskaPackets } from "../../services/media/container/matroska-packets.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { ElementReader } from "../../services/media/container/ebml-stream.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { element as matroskaElement } from "./helpers/matroska-file.js";
import { simpleBlock } from "./helpers/matroska-blocks.js";
import { assertLinear } from "./helpers/matroska-growth.js";
import { RANGE_COST } from "./helpers/joined-ranges.js";

test("a memory shortage inside a laced block rolls back every frame before retry", async () => {
  const owner = new IndexMemory({});
  owner.allow(Infinity);
  const records = new PacketRecords(owner.forFile("source", 0));
  // Records up to one short of a full block: the lace's first frame fits, its
  // second needs a block the allowance refuses.
  const filler = { pts: -1, duration: 0.02, ranges: [[0, 0]] };
  records.push(filler);
  const first = records.allocatedBytes;
  while (records.allocatedBytes === first) records.push(filler);
  const previousLength = records.length - 2;
  records.length = previousLength;
  const refusedAt = owner.held();
  assert.equal(previousLength, 55);
  assert.equal(records.allocatedBytes, 8192);
  const before = [owner.held(), owner.packetBytes()];
  owner.allow(refusedAt);
  const prefix = new Array(55).fill([-1, [[0, 0]]]);
  const timesAndRanges = ({ pts, ranges }) => [pts, ranges];
  const bytes = cluster([element(0xa3, Buffer.from([0x81, 0, 0, 0x84, 2, 1, 2, 3]))]);
  const over = { ...params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02 }]),
    state: { packets: new Map([[1, records]]), at: 0 } };
  await assert.rejects(readMatroskaPackets(over), error => error instanceof IndexMemoryUnavailable && error.bytes === 8192);
  assert.equal(records.length, previousLength, "no frames of the refused lace remain");
  assert.equal(owner.held(), refusedAt);
  assert.equal(records.allocatedBytes, 8192);
  assert.deepEqual(records.slice(0, previousLength).map(timesAndRanges), prefix);
  const refused = [owner.held(), owner.packetBytes()];
  owner.allow(16384);
  await readMatroskaPackets(over);
  assert.equal(records.length, previousLength + 3);
  assert.equal(records.length, 58);
  assert.deepEqual(records.slice(previousLength).map(packet => packet.pts), [0, 0.02, 0.04]);
  assert.deepEqual(records.slice(0, previousLength).map(timesAndRanges), prefix);
  assert.deepEqual(records.slice(previousLength).map(packet => packet.ranges),
    [bytes.length - 3, bytes.length - 2, bytes.length - 1].map(at => [[at, at]]));
  assert.equal(owner.held(), records.allocatedBytes);
  assert.deepEqual(before, [8192, 8192], "one payload and one address block are held before the read");
  assert.deepEqual(refused, [8192, 8192], "no allocation from the refused lace is held");
  assert.deepEqual([owner.held(), owner.packetBytes()], [16384, 16384], "all retried frames are held");
  records.dispose();
  assert.deepEqual([owner.held(), owner.packetBytes()], [0, 0]);
});

test("an EBML header needs only its own bytes, independently of its body", async () => {
  const bytes = Buffer.from([0xe7, 0x81, 0]);
  const reader = new ElementReader({ fileSize: bytes.length, read: async (a, b) => {
    if (b >= 2) throw new BytesUnavailable(a, b, 0);
    return bytes.subarray(a, b + 1);
  } });
  const header = await reader.header(0, bytes.length);
  assert.deepEqual(header, { id: 0xe7, at: 0, dataOffset: 2, size: 1, end: 3 });
  await assert.rejects(reader.data(header), BytesUnavailable);
});

test("a missing part of a cluster is asked for up to the cluster's end and never past it", async () => {
  const first = cluster([element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 11]))]);
  const bytes = Buffer.concat([first, cluster([element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 22]))])]);
  const frameAt = first.length - 1;
  const over = params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.04, reorderDepth: 0 }]);
  over.interval = { from: 0, to: 0.04, trackIds: [1] };
  over.readRange = async (a, b) => {
    if (b >= frameAt && a <= frameAt) throw new BytesUnavailable(a, b, 0);
    return bytes.subarray(a, b + 1);
  };
  const refused = await readMatroskaPackets(over).then(() => null, error => error);
  assert.ok(refused instanceof BytesUnavailable);
  assert.ok(refused.end < first.length, "nothing past the first cluster is asked for");
  over.readRange = async (a, b) => bytes.subarray(a, b + 1);
  const index = await readMatroskaPackets(over);
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 0.04 }).packets.at(0).ranges, [[frameAt, frameAt]]);
});

// This file writes the ONE-byte size on purpose: the reader is checked against it.
const element = (id, data) => matroskaElement(id, data, { sizeWidth: 1 });

function cluster(blocks) {
  return element(0x1f43b675, Buffer.concat([element(0xe7, Buffer.from([0])), ...blocks]));
}

function params(bytes, tracks) {
  return { readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length,
    layout: { firstClusterAt: 0, segmentEnd: bytes.length, secondsPerTick: 0.001 }, tracks, endSeconds: 1 };
}

test("packets no further apart than a range's cost are stated as one range, and those further apart as two", async () => {
  const block = (at, value) => element(0xa3, Buffer.from([0x81, 0, at, 0x80, value]));
  // Two blocks of one byte each, then one after more empty elements than a range costs.
  const empty = Array.from({ length: Math.ceil(RANGE_COST / 100) }, () => element(0xec, Buffer.alloc(100)));
  const bytes = matroskaElement(0x1f43b675,
    Buffer.concat([element(0xe7, Buffer.from([0])), block(0, 11), block(20, 22), ...empty, block(40, 33)]));
  const index = await readMatroskaPackets(params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02 }]));
  const input = index.inputFor({ trackId: 1, from: 0, to: 0.06 });
  const packets = [...input.packets].map(packet => packet.ranges[0]);
  assert.equal(packets.length, 3);
  assert.deepEqual(input.ranges, [[packets[0][0], packets[1][1]], packets[2]]);
});

for (const [name, lace, lengths] of [
  ["Xiph", Buffer.from([0x81, 0, 0, 0x82, 2, 2, 3]), [2, 3, 4]],
  ["fixed", Buffer.from([0x81, 0, 0, 0x84, 2]), [3, 3, 3]],
  ["EBML", Buffer.from([0x81, 0, 0, 0x86, 2, 0x82, 0xc0]), [2, 3, 4]]
]) {
  test(`Matroska ${name} lacing indexes separate frame addresses and timestamps`, async () => {
    const payload = Buffer.concat([lace, ...lengths.map((length, position) => Buffer.alloc(length, position + 1))]);
    const bytes = cluster([element(0xa3, payload)]);
    const input = await readMatroskaPackets(params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02,
      seekPrerollSeconds: 0.08, codecDelaySeconds: 0.01 }]));
    const result = input.inputFor({ trackId: 1, from: 0, to: 0.04 });
    assert.equal(result.kind, "result");
    assert.deepEqual([...result.packets].map(packet => packet.pts), [-0.01, 0.01, 0.03]);
    assert.deepEqual([...result.packets].map(packet => packet.ranges.map(([a, b]) => [...bytes.subarray(a, b + 1)])),
      lengths.map((length, position) => [Array(length).fill(position + 1)]));
  });
}

test("a BlockGroup reference prevents treating its block as a random-access frame", async () => {
  const key = element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 11]));
  const predicted = element(0xa0, Buffer.concat([
    element(0xa1, Buffer.from([0x81, 0, 40, 0, 22])),
    element(0xfb, Buffer.from([0xd8])), element(0x9b, Buffer.from([40]))
  ]));
  const bytes = cluster([key, predicted]);
  const index = await readMatroskaPackets(params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.04 }]));
  const input = index.inputFor({ trackId: 1, from: 0.04, to: 0.08 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => packet.keyframe), [true, false]);
  assert.equal(input.decodeFrom, 0);
});

test("laced block discard padding is distributed across the affected beginning or ending frames", async () => {
  for (const seconds of [0.03, -0.03]) {
    const padding = Buffer.alloc(8);
    padding.writeBigInt64BE(BigInt(Math.round(seconds * 1e9)));
    const bytes = cluster([element(0xa0, Buffer.concat([
      element(0xa1, Buffer.from([0x81, 0, 0, 0x84, 2, 1, 2, 3])),
      element(0x75a2, padding)
    ]))]);
    const index = await readMatroskaPackets(params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02 }]));
    const input = index.inputFor({ trackId: 1, from: 0, to: 0.06 });
    assert.equal(input.kind, "result");
    assert.deepEqual([...input.packets].map(packet => packet.discardPaddingSeconds ?? 0),
      seconds > 0 ? [0, 0.01, 0.02] : [-0.02, -0.01, 0]);
  }
});

test("missing block headers request their actual bytes and malformed lacing is terminal", async () => {
  const bytes = cluster([element(0xa3, Buffer.from([0x81, 0, 0, 0x84, 2, 1, 2]))]);
  const over = params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02 }]);
  await assert.rejects(readMatroskaPackets({ ...over, readRange: async (a, b) => {
    if (b >= 12) throw new BytesUnavailable(a, b, 0);
    return bytes.subarray(a, b + 1);
  } }), BytesUnavailable);
  await assert.rejects(readMatroskaPackets(over), /fixed lace/);
});

test("Matroska resumes inside a Cluster without repeating completed block headers", async () => {
  const first = element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 11]));
  const second = element(0xa3, Buffer.from([0x81, 0, 40, 0, 22]));
  const bytes = cluster([first, second]);
  const secondAt = bytes.length - second.length;
  const state = {};
  let available = secondAt + 2;
  const requested = [];
  const over = { ...params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.04 }]), state,
    readRange: async (a, b) => {
      requested.push(a);
      if (b >= available) throw new BytesUnavailable(a, b, 0);
      return bytes.subarray(a, b + 1);
    } };
  // A cluster not all downloaded is asked for to its end, and nothing in it is
  // recorded until it is: the walk stays at the block it reached.
  const refused = await readMatroskaPackets(over).then(() => null, error => error);
  assert.ok(refused instanceof BytesUnavailable);
  assert.equal(refused.end, bytes.length - 1);
  const cursor = state.cluster.cursor;
  assert.ok(cursor <= secondAt);
  requested.length = 0;
  available = bytes.length;
  const index = await readMatroskaPackets(over);
  assert.ok(requested.every(at => at >= cursor));
  assert.deepEqual([...index.inputFor({ trackId: 1, from: 0, to: 0.08 }).packets].map(packet => packet.pts), [0, 0.04]);
});

test("derived packet durations are corrected when a later indexed packet has an earlier presentation time", async () => {
  const blocks = [[1, 0], [2, 0], [2, 100], [1, 40], [2, 50], [1, 80]].map(([track, time]) =>
    element(0xa3, Buffer.from([0x80 | track, time >> 8, time & 255, 0x80, 11])));
  const state = {};
  const over = { ...params(cluster(blocks), [
    { trackNumber: 1, type: "video", defaultDurationSeconds: 0.04, reorderDepth: 0 },
    { trackNumber: 2, type: "subtitle" }
  ]), state };
  await readMatroskaPackets({ ...over, interval: { from: 0, to: 0.04, trackIds: [1] } });
  assert.equal(state.packets.get(2).durationAt(0), 0.1);
  await readMatroskaPackets({ ...over, interval: { from: 0, to: 0.08, trackIds: [1] } });
  assert.equal(state.packets.get(2).durationAt(0), 0.05);
});

test("Matroska admits an interval after codec-bounded lookahead without reading the next cluster", async () => {
  const blocks = [0, 120, 40, 80, 160, 200].map((time, position) =>
    element(0xa3, Buffer.from([0x81, time >> 8, time & 255, position === 0 ? 0x80 : 0, position])));
  const bytes = cluster(blocks);
  const unavailableAt = bytes.length - blocks.at(-1).length;
  const over = params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.04, reorderDepth: 1 }]);
  over.interval = { from: 0, to: 0.08, trackIds: [1] };
  over.readRange = async (a, b) => {
    if (b >= unavailableAt) throw new BytesUnavailable(a, b, 0);
    return bytes.subarray(a, b + 1);
  };
  // The rest of the cluster is asked for before the interval is admitted: its
  // headers are read a portion at a time (torrent-tv/meta#178).
  await assert.rejects(readMatroskaPackets(over), BytesUnavailable);
  await assert.rejects(readMatroskaPackets({ ...over, state: {}, tracks: [{ ...over.tracks[0], reorderDepth: undefined }] }), BytesUnavailable);
  const whole = Buffer.concat([bytes, cluster([element(0xa3, Buffer.from([0x81, 1, 0, 0x80, 9]))])]);
  over.readRange = async (a, b) => {
    if (b >= bytes.length) throw new BytesUnavailable(a, b, 0);
    return whole.subarray(a, b + 1);
  };
  over.fileSize = whole.length;
  over.layout = { ...over.layout, segmentEnd: whole.length };
  over.state = {};
  const index = await readMatroskaPackets({ ...over, endSeconds: null });
  const input = index.inputFor({ trackId: 1, from: 0, to: 0.08 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => packet.pts), [0, 0.12, 0.04]);
  assert.equal(index.inputFor({ trackId: 1, from: 0.08, to: 0.2 }).kind, "needs-index");
});

// A track's end is stated only by its own blocks (torrent-tv/meta#239, design 13).

/** The audio track's last-piece input from a complete index of `blocks`, in a file whose segment declares 1 s. */
async function lastAudioPiece(blocks) {
  const index = await readMatroskaPackets(params(cluster(blocks), [{ trackNumber: 1, type: "audio" }]));
  return index.inputFor({ trackId: 1, from: 0.02, to: 1, endsWithSource: true });
}

test("a Matroska audio track whose last block states no duration gives the last piece no source end", async () => {
  const input = await lastAudioPiece([element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 11])), element(0xa3, Buffer.from([0x81, 0, 40, 0x80, 22]))]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, undefined, "the segment's declared 1 s was given as the end of the track");
});

test("a Matroska audio track whose last block states its duration ends the last piece at that block's end", async () => {
  const stated = element(0xa0, Buffer.concat([element(0xa1, Buffer.from([0x81, 0, 40, 0, 22])), element(0x9b, Buffer.from([20]))]));
  const input = await lastAudioPiece([element(0xa3, Buffer.from([0x81, 0, 0, 0x80, 11])), stated]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, 0.04 + 0.02);
});

// Blocks of a declared track the walk does not record (torrent-tv/meta#582).

/** Tracks 1 to `count`, the walk asked for the first alone. */
function declaredTracks(count) {
  return Array.from({ length: count }, (_, place) => ({
    trackNumber: place + 1, type: "audio", codecId: "A_AC3", defaultDurationSeconds: 0.04
  }));
}

/** A block of one byte of the track `track`. */
const blockOf = (track) => simpleBlock({ track, trackBytes: 3, relative: 0, payload: 1 });

test("the blocks of a declared track that is not recorded are stepped over", async () => {
  const bytes = cluster([blockOf(3), blockOf(1), blockOf(2), blockOf(1)]);
  const state = {};
  const outcome = await walkMatroskaPackets({ ...params(bytes, declaredTracks(3)), trackIds: [1], state });
  assert.equal(outcome, "end");
  assert.deepEqual([...state.packets.keys()], [1]);
  assert.equal(state.packets.get(1).length, 2);
});

test("a block of a track the file does not declare stops the walk", async () => {
  const bytes = cluster([blockOf(1), blockOf(4)]);
  await assert.rejects(walkMatroskaPackets({ ...params(bytes, declaredTracks(3)), trackIds: [1], state: {} }),
    /names an undeclared media track/);
});

test("sixteen times as many blocks and tracks take less than 64 times as long to walk past", async () => {
  await assertLinear(2000, async (count) => {
    const block = blockOf(count);
    const bytes = matroskaElement(0x1f43b675, Buffer.concat([matroskaElement(0xe7, Buffer.from([0])), ...Array.from({ length: count }, () => block)]));
    const over = { ...params(bytes, declaredTracks(count)), trackIds: [1] };
    return async () => async () => {
      assert.equal(await walkMatroskaPackets({ ...over, state: {} }), "end");
    };
  });
});

test("a Timestamp or a BlockDuration longer than eight bytes stops the walk", async () => {
  const track = [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.04 }];
  const longer = Buffer.concat([Buffer.alloc(8), Buffer.from([1])]);
  const block = Buffer.from([0x81, 0, 0, 0x80, 11]);
  const files = {
    Timestamp: element(0x1f43b675, Buffer.concat([element(0xe7, longer), element(0xa3, block)])),
    BlockDuration: cluster([element(0xa0, Buffer.concat([element(0xa1, block), element(0x9b, longer)]))])
  };
  for (const [name, bytes] of Object.entries(files)) {
    await assert.rejects(walkMatroskaPackets({ ...params(bytes, track), state: {} }),
      { message: `Matroska ${name} has an invalid integer size.` });
  }
});

test("a Timestamp and a BlockDuration of eight bytes are read", async () => {
  const eight = Buffer.concat([Buffer.alloc(7), Buffer.from([100])]);
  const block = element(0xa0, Buffer.concat([element(0xa1, Buffer.from([0x81, 0, 0, 0x80, 11])), element(0x9b, eight)]));
  const state = {};
  const bytes = element(0x1f43b675, Buffer.concat([element(0xe7, eight), block]));
  await walkMatroskaPackets({ ...params(bytes, [{ trackNumber: 1, type: "video" }]), state });
  assert.deepEqual(state.packets.get(1).slice(0).map(({ pts, duration }) => [pts, duration]), [[0.1, 0.1]]);
});

test("the direct Matroska packet reader settles copy coverage past a missing exact closing sync", { timeout: 5000 }, async () => {
  const groups = [[[0, true], [500, false], [1000, false], [1250, false]], [[1500, false]], [[1750, false]]];
  const clusters = groups.map(group => cluster(group.map(([time, sync], position) =>
    element(0xa3, Buffer.from([0x81, time >> 8, time & 255, sync ? 0x80 : 0, position + 1])))));
  const bytes = Buffer.concat(clusters);
  const proofEnd = clusters[0].length + clusters[1].length;
  const reads = [];
  const over = { ...params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.25, reorderDepth: 1 }]),
    state: {}, interval: { from: 0, to: 1, trackIds: [1], modes: { 1: "copy" } },
    readRange: async (start, end) => {
      reads.push([start, end]);
      if (end >= proofEnd) throw new BytesUnavailable(start, end, 0);
      return bytes.subarray(start, end + 1);
    } };
  const request = { trackId: 1, from: 0, to: 1, mode: "copy" };
  const first = await readMatroskaPackets(over);
  const second = await readMatroskaPackets(over);
  assert.deepEqual([first.kindFor(request), first.inputFor(request).kind,
    second.kindFor(request), second.inputFor(request).kind], ["terminal", "terminal", "terminal", "terminal"],
    "the direct reader must publish actual coverage rather than repeat a needs-index answer");
  assert.equal(second.inputFor(request).reason, "video-copy-cut-is-not-a-keyframe");
  assert.deepEqual([1.125, 1.25, 1.375].map(to => second.kindFor({ ...request, to })),
    ["terminal", "needs-index", "needs-index"], "the actual reordered tail frontier is 1.25");
  assert.equal(second.isComplete(), false);
  assert.ok(reads.some(([, end]) => end >= clusters[0].length));
  assert.ok(reads.every(([, end]) => end < proofEnd));
});

test("a direct Matroska copied soundtrack does not require a closing video sync", { timeout: 5000 }, async () => {
  const blocks = [[0, true], [500, false], [1000, false]].map(([time, sync]) =>
    element(0xa3, Buffer.from([0x81, time >> 8, time & 255, sync ? 0x80 : 0, 1])));
  const first = cluster(blocks);
  const bytes = Buffer.concat([first, cluster([element(0xa3, Buffer.from([0x81, 5, 0, 0x80, 2]))])]);
  const index = await readMatroskaPackets({ ...params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.5 }]),
    interval: { from: 0, to: 1, trackIds: [1], modes: { 1: "copy" } }, readRange: async (start, end) => {
      if (end >= first.length) throw new BytesUnavailable(start, end, 0);
      return bytes.subarray(start, end + 1);
    } });
  const request = { trackId: 1, from: 0, to: 1, mode: "copy" };
  assert.equal(index.kindFor(request), "result");
  assert.equal(index.inputFor(request).packets.length, 2);
  assert.equal(index.isComplete(), false);
});

test("a closing sync search does bounded work as packets arrive and keeps a found sync", t => {
  const packets = new PacketRecords();
  const search = matroskaClosingSyncAt(1);
  const inspect = t.mock.method(packets, "ptsAt");
  const add = (pts, keyframe = false) => packets.push({ pts, keyframe, duration: 0.25, ranges: [[packets.length, packets.length]] });
  add(0, true);
  assert.equal(search(packets), false);
  for (let position = 0; position < 128; position++) {
    add(1 + (position % 2));
    assert.equal(search(packets), false);
  }
  assert.ok(inspect.mock.callCount() < 256, "a growing decode prefix is not scanned again for each appended packet");
  add(1, true);
  assert.equal(search(packets), true);
  assert.equal(search(packets), true);
  add(2);
  assert.equal(search(packets), true);
});

test("a closing sync lookup discards stale positive and negative proofs after packet table changes", () => {
  const search = matroskaClosingSyncAt(1);
  const make = keyframe => {
    const table = new PacketRecords();
    table.push({ pts: 0, keyframe: true, duration: 0.25, ranges: [[0, 0]] });
    table.push({ pts: 1.25, keyframe: false, duration: 0.25, ranges: [[1, 1]] });
    table.push({ pts: 1, keyframe, duration: 0.25, ranges: [[2, 2]] });
    return table;
  };
  const yes = make(true);
  const no = make(false);
  assert.equal(search(yes), true);
  assert.equal(search(no), false, "an equally long replacement table lacks that sync");
  assert.equal(search(yes), true, "the previous negative proof belonged to a different table");
  yes.length = 2;
  yes.push({ pts: 1, keyframe: false, duration: 0.25, ranges: [[2, 2]] });
  const afterPositive = search(yes);
  no.length = 2;
  no.push({ pts: 1, keyframe: true, duration: 0.25, ranges: [[2, 2]] });
  const afterNegative = search(no);
  assert.deepEqual([afterPositive, afterNegative], [false, true], "rollback and regrowth replace the examined suffix even at the same length");
});

test("a closing sync lookup resumes only at exact times and restarts for a different cut", () => {
  const table = new PacketRecords();
  const search = matroskaClosingSyncAt(1);
  const add = (pts, keyframe = false) => table.push({ pts, keyframe, duration: 0.25, ranges: [[table.length, table.length]] });
  add(0, true);
  add(1);
  assert.equal(search(table), false);
  add(1 + 1e-6, true);
  assert.equal(search(table), false, "a nearly equal appended sync is not the closing sync");
  assert.equal(matroskaClosingSyncAt(1 + 1e-6)(table), true, "a different cut has its own proof");
  assert.equal(matroskaClosingSyncAt(1)(table), false, "the previous cut must be searched again");
  add(1, true);
  assert.equal(matroskaClosingSyncAt(1)(table), true);
  table.length = 0;
  add(0, true);
  add(1);
  add(1.25);
  add(1);
  assert.equal(search(table), false, "a cleared and equally long rebuilt table cannot inherit a found sync");
});

test("a copied soundtrack does not change the direct Matroska video transcode stop", { timeout: 5000 }, async () => {
  const blocks = [0, 500, 1000].flatMap(time => [1, 2].map(track =>
    element(0xa3, Buffer.from([0x80 | track, time >> 8, time & 255, time === 0 ? 0x80 : 0, track]))));
  const first = cluster(blocks);
  const bytes = Buffer.concat([first, cluster([element(0xa3, Buffer.from([0x81, 5, 0, 0x80, 1]))])]);
  const index = await readMatroskaPackets({ ...params(bytes, [
    { trackNumber: 1, type: "video", defaultDurationSeconds: 0.5, reorderDepth: 0 },
    { trackNumber: 2, type: "audio", defaultDurationSeconds: 0.5 }]),
    interval: { from: 0, to: 1, trackIds: [1, 2], modes: { 1: "transcode", 2: "copy" } },
    readRange: async (start, end) => {
      if (end >= first.length) throw new BytesUnavailable(start, end, 0);
      return bytes.subarray(start, end + 1);
    } });
  assert.equal(index.inputFor({ trackId: 1, from: 0, to: 1, mode: "transcode" }).kind, "result");
  assert.equal(index.inputFor({ trackId: 2, from: 0, to: 1, mode: "copy" }).kind, "result");
  assert.equal(index.isComplete(), false);
});

/** Actual EBML bytes whose next cluster can remain unavailable between walks. */
function interruptedDirectWalk(groups, { from = 0, to = 1 } = {}) {
  let identity = 0;
  const clusters = groups.map(group => cluster(group.map(([time, sync]) =>
    element(0xa3, Buffer.from([0x81, time >> 8, time & 255, sync ? 0x80 : 0, ++identity & 255])))));
  const bytes = Buffer.concat(clusters);
  const boundaries = [0];
  for (const data of clusters) boundaries.push(boundaries.at(-1) + data.length);
  const reads = [];
  let available = 0;
  const over = { ...params(bytes, [{ trackNumber: 1, type: "video", defaultDurationSeconds: 0.25, reorderDepth: 1 }]),
    state: {}, interval: { from, to, trackIds: [1], modes: { 1: "copy" } },
    readRange: async (start, end) => {
      reads.push([start, end]);
      if (end >= available) throw new BytesUnavailable(start, end, 0);
      return bytes.subarray(start, end + 1);
    } };
  return { over, reads, bytes, boundaries,
    hold(count) { available = boundaries[count]; reads.length = 0; },
    answer() { return readMatroskaPackets(over); } };
}

for (const { name, groups, from, to, reason } of [
  { name: "no decode start", groups: [[[0, false], [500, false]], [[1000, true], [1250, false]], [[1500, false]]],
    from: 0, to: 1, reason: "video-interval-has-no-decode-start" },
  { name: "no packets in the interval", groups: [[[0, true]], [[1000, true], [1250, false]], [[1500, false]]],
    from: 0.5, to: 0.75, reason: "track-has-no-packets-in-interval" }
]) {
  test(`the direct Matroska walk settles a copy with ${name} once the opening absence is covered`,
    { timeout: 5000 }, async () => {
      const walk = interruptedDirectWalk(groups, { from, to });
      const request = { trackId: 1, from, to, mode: "copy" };
      walk.hold(1);
      await assert.rejects(walk.answer(), BytesUnavailable);
      assert.ok(walk.reads.some(([, end]) => end >= walk.boundaries[1]));
      walk.hold(2);
      const settled = await walk.answer();
      assert.ok(walk.reads.some(([, end]) => end >= walk.boundaries[1]));
      assert.ok(walk.reads.every(([, end]) => end < walk.boundaries[2]));
      walk.reads.length = 0;
      const repeated = await walk.answer();
      assert.equal(walk.reads.length, 0);
      const answers = [settled, repeated].map(index => [index.kindFor(request), index.inputFor(request).kind,
        index.inputFor(request).reason]);
      assert.deepEqual(answers, Array.from({ length: 2 }, () => ["terminal", "terminal", reason]));
      assert.equal(settled.isComplete(), false);
    });
}

test("interrupted direct Matroska copy walks inspect packets in proportion to newly held clusters",
  { timeout: 15000 }, async t => {
    let inspected = 0;
    const ptsAt = PacketRecords.prototype.ptsAt;
    PacketRecords.prototype.ptsAt = function (position) { inspected++; return ptsAt.call(this, position); };
    t.after(() => { PacketRecords.prototype.ptsAt = ptsAt; });
    const growth = [];
    const request = { trackId: 1, from: 0, to: 1, mode: "copy" };
    for (const size of [16, 64, 256]) {
      const groups = [[[0, true], [500, false], [1250, false], [1000, false]], [[1001, true]],
        ...Array.from({ length: size }, () => [[1000, false]]), [[1000, true]], [[1500, false]], [[1750, false]]];
      const walk = interruptedDirectWalk(groups);
      inspected = 0;
      for (let held = 1; held <= size + 2; held++) {
        walk.hold(held);
        await assert.rejects(walk.answer(), BytesUnavailable);
        assert.ok(walk.reads.some(([, end]) => end >= walk.boundaries[held]));
        if (held > 1) assert.ok(walk.reads.every(([start]) => start >= walk.boundaries[held - 1]),
          "already recorded clusters are not read again");
      }
      walk.hold(size + 3);
      const result = await walk.answer();
      growth.push(inspected);
      assert.equal(result.kindFor(request), "result");
      const admitted = result.inputFor(request);
      assert.equal(admitted.kind, "result");
      assert.deepEqual([...admitted.packets].map(packet => walk.bytes[packet.ranges[0][0]]),
        Array.from({ length: size + 5 }, (_, n) => (n + 1) & 255));
      assert.ok(walk.reads.every(([, end]) => end < walk.boundaries[size + 3]));
      walk.reads.length = 0;
      assert.equal((await walk.answer()).kindFor(request), "result");
      assert.equal(walk.reads.length, 0);
      walk.over.interval = { ...walk.over.interval, to: 1.5 };
      await assert.rejects(walk.answer(), BytesUnavailable);
      walk.hold(size + 5);
      assert.equal((await walk.answer()).kindFor({ ...request, to: 1.5 }), "terminal");
    }
    t.diagnostic(`PTS inspections at 16, 64, 256 appended records: ${growth.join(", ")}`);
    assert.ok(growth[1] <= 8 * growth[0] && growth[2] <= 8 * growth[1],
      `PTS inspections at 16, 64, 256 appended records: ${growth.join(", ")}; fourfold input growth must stay below eightfold work`);
  });
