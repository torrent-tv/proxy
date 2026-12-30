import test from "node:test";
import assert from "node:assert/strict";
import { readAsfPackets, readAsfWindow } from "../../services/media/container/asf-packets.js";
import { strictReader, isUnavailable } from "../../services/media/container/unavailable.js";
import { assertProportional } from "./helpers/packet-growth.js";

function uint(value, width) { const result = Buffer.alloc(width); result.writeUIntLE(value, 0, width); return result; }
function packet({ stream = 1, number = 0, offset = 0, size = 4, pts = 0, data, compressed = false }) {
  const replica = compressed ? Buffer.from([20]) : Buffer.concat([uint(size, 4), uint(pts, 4)]);
  const payload = Buffer.concat([Buffer.from([0x80 | stream, number]), uint(offset, 4), Buffer.from([replica.length]), replica, uint(data.length, 2), data]);
  const header = Buffer.concat([Buffer.from([0x82, 0, 0, 0x29, 0x5d, 0, 0]), uint(pts, 4), uint(20, 2), Buffer.from([0x81])]);
  header[5] = header.length + payload.length;
  return { bytes: Buffer.concat([header, payload]), payloadAt: header.length + payload.length - data.length };
}
function file(packets) {
  const head = Buffer.concat([Buffer.from("3626b2758e66cf11a6d900aa0062ce6c", "hex"), Buffer.alloc(8), Buffer.alloc(16), Buffer.alloc(8), Buffer.from([1, 1])]);
  const bytes = Buffer.concat([head, ...packets.map(packet => packet.bytes)]);
  bytes.writeBigUInt64LE(BigInt(bytes.length), 16);
  bytes.writeBigUInt64LE(BigInt(packets.length), 40);
  return { bytes, info: { dataOffset: 0, packetLength: 100, prerollSeconds: 0, durationSeconds: 1 } };
}

test("ASF fragmented media objects yield exact disjoint payload ranges without reading their bodies", async () => {
  const first = packet({ data: Buffer.from("ab") });
  const second = packet({ offset: 2, data: Buffer.from("cd") });
  const { bytes, info } = file([first, second]);
  const payloads = [[50 + first.payloadAt, 51 + first.payloadAt],
    [50 + first.bytes.length + second.payloadAt, 51 + first.bytes.length + second.payloadAt]];
  const index = await readAsfPackets({ info, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "video" }],
    readRange: async (a, b) => {
      assert.ok(payloads.every(([start, end]) => b < start || a > end), "Indexing must not read frame payloads.");
      return bytes.subarray(a, b + 1);
    } });
  const input = index.inputFor({ trackId: 1, from: 0, to: 0.5 });
  assert.equal(input.kind, "result");
  assert.deepEqual(input.packets.at(0).ranges, payloads);
  assert.equal(index.boundsOf(1).end, 1);
});

test("ASF compressed payloads separate frames and preserve their declared time delta", async () => {
  const packed = packet({ stream: 2, offset: 0, compressed: true, data: Buffer.from([2, 11, 12, 3, 21, 22, 23]) });
  const { bytes, info } = file([packed]);
  const index = await readAsfPackets({ info, fileSize: bytes.length, tracks: [{ trackNumber: 2, type: "audio" }],
    readRange: async (a, b) => bytes.subarray(a, b + 1) });
  const input = index.inputFor({ trackId: 2, from: 0, to: 0.03 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => packet.pts), [0, 0.02]);
  assert.deepEqual([...input.packets].map(packet => Buffer.concat(packet.ranges.map(([a, b]) => bytes.subarray(a, b + 1)))),
    [Buffer.from([11, 12]), Buffer.from([21, 22, 23])]);
});

test("ASF first-picture metadata stops before an unavailable later packet", async () => {
  const first = packet({ size: 4, pts: 40, data: Buffer.from("abcd") });
  const second = packet({ number: 1, pts: 80, data: Buffer.from("efgh") });
  const { bytes, info } = file([first, second]);
  const result = await readAsfPackets({ info, fileSize: bytes.length, firstPicture: true,
    tracks: [{ trackNumber: 1, type: "video" }],
    readRange: strictReader(async (a, b) => b < 50 + first.bytes.length ? bytes.subarray(a, b + 1) : null, bytes.length) });
  assert.deepEqual(result, { startTimeSeconds: 0.04 });
});

test("ASF resumes at the unfinished packet and rolls back its partial compressed frames", async () => {
  const first = packet({ size: 4, data: Buffer.from("abcd") });
  const second = packet({ number: 1, offset: 40, compressed: true, data: Buffer.from([2, 11, 12, 2, 21, 22]) });
  const { bytes, info } = file([first, second]);
  const secondAt = 50 + first.bytes.length;
  let available = secondAt + second.payloadAt + 3;
  const requested = [];
  const readRange = strictReader(async (a, b) => {
    requested.push(a);
    return b < available ? bytes.subarray(a, b + 1) : null;
  }, bytes.length);
  const state = {};
  const params = { readRange, state, info, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "video" }] };
  await assert.rejects(readAsfPackets(params), isUnavailable);
  assert.equal(state.at, secondAt);
  assert.equal(state.frames.get(1).length, 1);
  requested.length = 0;
  available = bytes.length;
  const index = await readAsfPackets(params);
  assert.ok(requested.every(at => at >= secondAt), "Completed packet headers must not be read again.");
  assert.deepEqual([...index.inputFor({ trackId: 1, from: 0, to: 0.1 }).packets].map(packet => packet.pts), [0, 0.04, 0.06]);
});

test("ASF refuses a missing fragment instead of returning an incomplete decoder input", async () => {
  const { bytes, info } = file([packet({ data: Buffer.from("ab") }), packet({ offset: 3, data: Buffer.from("cd") })]);
  await assert.rejects(readAsfPackets({ info, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "video" }],
    readRange: async (a, b) => bytes.subarray(a, b + 1) }), /fragments are incomplete/);
  await assert.rejects(readAsfPackets({ info, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "video" }],
    readRange: strictReader(async () => null, bytes.length) }), isUnavailable);
});

// A track's end is stated only by its own records (torrent-tv/meta#239, design 13). Field 2026-12-21: the last WMA Pro packets
// state no duration, and the container's declared 3164.243 s was taken as the end of the sound.

/** The audio track's last-piece input from an index of `packets`, in a file whose container declares 1 s. */
async function lastAudioPiece(packets, track = {}) {
  const { bytes, info } = file(packets);
  const index = await readAsfPackets({ info, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "audio", ...track }],
    readRange: async (a, b) => bytes.subarray(a, b + 1) });
  return index.inputFor({ trackId: 1, from: 0.02, to: 1, endsWithSource: true });
}

test("an ASF audio track whose last record states no duration gives the last piece no source end", async () => {
  const input = await lastAudioPiece([packet({ size: 2, pts: 0, data: Buffer.from("ab") }),
    packet({ number: 1, size: 2, pts: 40, data: Buffer.from("cd") })]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, undefined, "the container's declared 1 s was given as the end of the track");
});

test("an ASF audio track whose last record states its duration ends the last piece at that record's end", async () => {
  // A compressed payload states each frame's duration, 20 ms: the frames are at 0 and 0.02 s.
  const input = await lastAudioPiece([packet({ compressed: true, data: Buffer.from([2, 11, 12, 3, 21, 22, 23]) })]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, 0.02 + 0.02);
});

test("an ASF audio track with a default duration ends the last piece at its last record plus that duration", async () => {
  const input = await lastAudioPiece([packet({ size: 2, pts: 0, data: Buffer.from("ab") }),
    packet({ number: 1, size: 2, pts: 40, data: Buffer.from("cd") })], { defaultDurationSeconds: 0.04 });
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, 0.04 + 0.04);
});

test("an ASF audio track whose earlier records state no duration and whose last record states one ends the last piece at that record's end", async () => {
  // The record at 0 s has none and takes the next record's time; the compressed payload states 20 ms for its frames at 40 and 60 ms.
  const input = await lastAudioPiece([packet({ size: 2, pts: 0, data: Buffer.from("ab") }),
    packet({ number: 1, offset: 40, compressed: true, data: Buffer.from([2, 11, 12, 3, 21, 22, 23]) })]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, 0.06 + 0.02);
});

/**
 * The last piece's input from a window of the Data Object that reaches the file's end, the packets of `packets` all as long.
 *
 * @param {object[]} packets - Equal in length, the first sent at 0.
 * @returns {Promise<object>}
 */
async function lastAudioPieceOfWindow(packets) {
  const { bytes, info } = file(packets);
  const length = packets[0].bytes.length;
  assert.ok(packets.every(({ bytes: each }) => each.length === length), "a window reads packets of one length");
  const { index } = await readAsfWindow({ readRange: async (a, b) => bytes.subarray(a, b + 1),
    data: { start: 50, end: bytes.length, count: packets.length, length },
    tracks: [{ trackNumber: 1, type: "audio" }], requested: [{ trackNumber: 1, type: "audio" }],
    info, first: 0, interval: { from: 0.02, to: 1 }, sentFrom: 0 });
  return index.inputFor({ trackId: 1, from: 0.02, to: 1, endsWithSource: true });
}

test("a window that reaches the end of an ASF file whose last audio record states no duration gives the last piece no source end", async () => {
  const input = await lastAudioPieceOfWindow([packet({ size: 2, pts: 0, data: Buffer.from("ab") }),
    packet({ number: 1, size: 2, pts: 40, data: Buffer.from("cd") })]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, undefined, "the container's declared 1 s was given as the end of the track");
});

test("a window that reaches the end of an ASF file whose last audio record states its duration ends the last piece at that record's end", async () => {
  const input = await lastAudioPieceOfWindow([packet({ number: 0, offset: 0, compressed: true, data: Buffer.from([2, 11, 12, 3, 21, 22, 23]) }),
    packet({ number: 1, offset: 40, compressed: true, data: Buffer.from([2, 11, 12, 3, 21, 22, 23]) })]);
  assert.equal(input.kind, "result");
  assert.equal(input.sourceEndSeconds, 0.06 + 0.02);
});

test("a window of an ASF file read with no portion stated takes its packets in one read", async () => {
  const packets = [0, 1, 2].map(number => packet({ number, size: 2, pts: number * 40, data: Buffer.from("ab") }));
  const { bytes, info } = file(packets);
  const reads = [], tracks = [{ trackNumber: 1, type: "audio" }];
  await readAsfWindow({ readRange: async (a, b) => { reads.push([a, b]); return bytes.subarray(a, b + 1); },
    data: { start: 50, end: bytes.length, count: packets.length, length: packets[0].bytes.length },
    tracks, requested: tracks, info, first: 0, interval: { from: 0.02, to: 1 }, sentFrom: 0 });
  assert.deepEqual(reads, [[50, bytes.length - 1]]);
});

// torrent-tv/meta#582: a packet that throws leaves what was assembled before it, and reading many fragments of one
// object takes time in proportion to their number.

/** One data packet of several payloads, each a whole or a fragment of a media object. */
function packetOfPayloads(payloads) {
  const bodies = payloads.map(({ stream, number = 0, offset = 0, size = 4, data }) => Buffer.concat([
    Buffer.from([0x80 | stream, number]), uint(offset, 4), Buffer.from([8]), uint(size, 4), uint(0, 4),
    uint(data.length, 2), data]));
  const header = Buffer.concat([Buffer.from([0x82, 0, 0, 0x29, 0x5d, 0, 0]), uint(0, 4), uint(20, 2),
    Buffer.from([0x80 | payloads.length])]);
  const body = Buffer.concat(bodies);
  header[5] = header.length + body.length;
  return { bytes: Buffer.concat([header, body]) };
}

const threeStreams = () => [{ trackNumber: 1, type: "video" }, { trackNumber: 2, type: "audio" }, { trackNumber: 3, type: "audio" }];

/**
 * Two objects begun; a packet that completes one, begins two and adds to one; the rest. `bad` is the same file with
 * the middle packet's last payload naming an undeclared stream, so every length is the same.
 */
function interruptedObjects(bad) {
  const begin = packetOfPayloads([{ stream: 1, data: Buffer.from("ab") }, { stream: 2, data: Buffer.from("ef") }]);
  const middle = packetOfPayloads([{ stream: 1, offset: 2, data: Buffer.from("cd") }, { stream: 3, data: Buffer.from("ij") },
    { stream: 2, offset: 2, data: Buffer.from("g") }, { stream: bad ? 9 : 1, number: 1, data: Buffer.from("m") }]);
  const end = packetOfPayloads([{ stream: 2, offset: 3, data: Buffer.from("h") }, { stream: 3, offset: 2, data: Buffer.from("kl") },
    { stream: 1, number: 1, offset: 1, data: Buffer.from("nop") }]);
  return file([begin, middle, end]);
}

const assembled = state => [...state.assembling].map(([id, object]) => [id, object.received, object.ranges.map(range => [...range])]);

test("a packet that throws leaves every object being assembled as it was, in the same order, and no frame of its own", async () => {
  const { bytes, info } = interruptedObjects(true);
  const state = {};
  const params = { info, state, fileSize: bytes.length, tracks: threeStreams(),
    readRange: async (a, b) => bytes.subarray(a, b + 1) };
  await assert.rejects(readAsfPackets(params), /names an undeclared stream/);
  // The first payload's data: after the 50 bytes of the Data Object's header, 14 of the packet's and 17 of the payload's.
  const firstAt = 50 + 14 + 17;
  // The first packet: its 14 bytes of header and two payloads of 17 and 2.
  assert.equal(state.at, 50 + 14 + 2 * 19);
  assert.equal(state.packets, 1);
  assert.deepEqual(assembled(state).map(([id, received]) => [id, received]), [[1, 2], [2, 2]]);
  assert.deepEqual(assembled(state)[0][2], [[firstAt, firstAt + 1]]);
  assert.equal(assembled(state)[1][2].length, 1);
  assert.deepEqual([1, 2, 3].map(id => state.frames.get(id).length), [0, 0, 0]);
});

test("a reading that goes on after a packet that threw indexes what a reading that never threw does", async () => {
  const broken = interruptedObjects(true), whole = interruptedObjects(false);
  const state = {};
  const reading = (bytes, info) => ({ info, tracks: threeStreams(), fileSize: bytes.length,
    readRange: async (a, b) => bytes.subarray(a, b + 1) });
  await assert.rejects(readAsfPackets({ ...reading(broken.bytes, broken.info), state }));
  const resumed = await readAsfPackets({ ...reading(whole.bytes, whole.info), state });
  const once = await readAsfPackets(reading(whole.bytes, whole.info));
  for (const [id, frames] of [[1, 2], [2, 1], [3, 1]]) {
    assert.equal(resumed.frameCountOf(id), frames, `track ${id}`);
    assert.deepEqual([...resumed.inputFor({ trackId: id, from: 0, to: 1 }).packets],
      [...once.inputFor({ trackId: id, from: 0, to: 1 }).packets], `track ${id}`);
  }
});

/** One object of `n` fragments of one byte, a fragment a packet, then a packet naming an undeclared stream. */
function fragmentsThenBadPacket(n) {
  const packets = Array.from({ length: n }, (_, offset) => packet({ size: n + 1, offset, data: Buffer.from("a") }));
  packets.push(packet({ stream: 9, data: Buffer.from("a") }));
  return file(packets);
}

test("one media object of n fragments is read, and restored after a packet that throws, in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(4000, {
      build: fragmentsThenBadPacket,
      work: async ({ bytes, info }, n) => {
        const state = {};
        await assert.rejects(readAsfPackets({ info, state, fileSize: bytes.length, tracks: [{ trackNumber: 1, type: "video" }],
          readRange: async (a, b) => bytes.subarray(a, b + 1) }), /names an undeclared stream/);
        assert.equal(state.assembling.get(1).ranges.length, n);
        assert.equal(state.assembling.get(1).received, n);
      }
    });
  });
