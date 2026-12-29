import assert from "node:assert/strict";
import test from "node:test";
import { readMatroskaPackets, walkMatroskaPackets } from "../../services/media/container/matroska-packets.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { ElementReader } from "../../services/media/container/ebml-stream.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { element as matroskaElement } from "./helpers/matroska-file.js";
import { simpleBlock } from "./helpers/matroska-blocks.js";
import { assertLinear } from "./helpers/matroska-growth.js";

test("a memory shortage inside a laced block rolls back every frame before retry", async () => {
  let allowance = Infinity, held = 0;
  const records = new PacketRecords({ reserve: bytes => {
    if (held + bytes > allowance) return false;
    held += bytes;
    return true;
  }, release: bytes => { held -= bytes; } });
  // Records up to one short of a full block: the lace's first frame fits, its
  // second needs a block the allowance refuses.
  const filler = { pts: -1, duration: 0.02, ranges: [[0, 0]] };
  records.push(filler);
  const first = records.allocatedBytes;
  while (records.allocatedBytes === first) records.push(filler);
  const previousLength = records.length - 2;
  records.length = previousLength;
  allowance = held;
  const refusedAt = held;
  const bytes = cluster([element(0xa3, Buffer.from([0x81, 0, 0, 0x84, 2, 1, 2, 3]))]);
  const over = { ...params(bytes, [{ trackNumber: 1, type: "audio", defaultDurationSeconds: 0.02 }]),
    state: { packets: new Map([[1, records]]), at: 0 } };
  await assert.rejects(readMatroskaPackets(over), IndexMemoryUnavailable);
  assert.equal(records.length, previousLength);
  assert.equal(held, refusedAt);
  allowance += 65536;
  await readMatroskaPackets(over);
  assert.equal(records.length, previousLength + 3);
  assert.deepEqual(records.slice(previousLength).map(packet => packet.pts), [0, 0.02, 0.04]);
  assert.equal(held, records.allocatedBytes);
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
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 0.04 }).packets[0].ranges, [[frameAt, frameAt]]);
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
    assert.deepEqual(result.packets.map(packet => packet.pts), [-0.01, 0.01, 0.03]);
    assert.deepEqual(result.packets.map(packet => packet.ranges.map(([a, b]) => [...bytes.subarray(a, b + 1)])),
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
  assert.deepEqual(input.packets.map(packet => packet.keyframe), [true, false]);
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
    assert.deepEqual(input.packets.map(packet => packet.discardPaddingSeconds ?? 0),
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
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 0.08 }).packets.map(packet => packet.pts), [0, 0.04]);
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
  assert.deepEqual(input.packets.map(packet => packet.pts), [0, 0.12, 0.04]);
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
