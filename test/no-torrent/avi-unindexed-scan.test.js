/**
 * @file An AVI with no index: where the scan of its chunks stops for an asked
 * interval, and what it takes in proportion to the streams and chunks the file
 * states (torrent-tv/meta#582). The files are built byte by byte; nothing here
 * reaches a torrent.
 */

import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { AviContainer } from "../../services/media/container/AviContainer.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { firstFailingLength } from "./helpers/argument-limit.js";
import { bitsToBytes, mpeg4Configuration } from "./helpers/codec-headers.js";
import { assertProportional } from "./helpers/packet-growth.js";

/** A RIFF chunk: id, little-endian size, body, and the pad byte an odd body takes. */
function riff(id, body) {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
}

const list = (type, parts) => riff("LIST", Buffer.concat([Buffer.from(type, "latin1"), ...parts]));

/** A PCM soundtrack of `length` units of 10 ms; its samples are of `sampleSize` bytes, or vary when that is 0. */
function soundStream({ length = 0, sampleSize = 4 } = {}) {
  const strh = Buffer.alloc(56);
  strh.write("auds", 0, "latin1");
  strh.writeUInt32LE(1, 20);
  strh.writeUInt32LE(100, 24);
  strh.writeUInt32LE(length, 32);
  strh.writeUInt32LE(sampleSize, 44);
  const strf = Buffer.alloc(16);
  strf.writeUInt16LE(1, 0);
  strf.writeUInt16LE(2, 2);
  strf.writeUInt32LE(100, 4);
  strf.writeUInt32LE(400, 8);
  strf.writeUInt16LE(4, 12);
  return list("strl", [riff("strh", strh), riff("strf", strf)]);
}

/** A whole AVI with no `idx1`: the given stream lists and `movi` chunks. */
function aviOf(streams, chunks = []) {
  return riff("RIFF", Buffer.concat([Buffer.from("AVI ", "latin1"),
    list("hdrl", [riff("avih", Buffer.alloc(56)), ...streams]), list("movi", chunks)]));
}

const containerOf = bytes => new AviContainer({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });

/** Twenty rounds of a 0.1 s chunk of stream 0 and a 0.2 s chunk of stream 1. */
const twoSoundtracks = () => aviOf([soundStream(), soundStream()],
  Array.from({ length: 20 }, () => [riff("00wb", Buffer.alloc(40)), riff("01wb", Buffer.alloc(80))]).flat());

const counts = index => [index.frameCountOf(0), index.frameCountOf(1)];

test("the scan of an AVI with no index stops at the chunk that covers the asked streams, and goes on for others asked later", async () => {
  const container = containerOf(twoSoundtracks());
  assert.deepEqual(counts(await container.readPacketIndex({ from: 0, to: 0.95, trackIds: [1] })), [5, 5]);
  assert.deepEqual(counts(await container.readPacketIndex({ from: 0, to: 0.95, trackIds: [0] })), [10, 9]);
});

test("the scan of an AVI with no index stops at the chunk that covers every stream when none is named", async () => {
  const container = containerOf(twoSoundtracks());
  assert.deepEqual(counts(await container.readPacketIndex({ from: 0, to: 0.95 })), [10, 9]);
});

test("asking whether an AVI scan has read enough builds no list of packets", async t => {
  const container = containerOf(twoSoundtracks());
  const lists = mock.method(PacketRecords.prototype, "slice");
  t.after(() => lists.mock.restore());
  await container.readPacketIndex({ from: 0, to: 0.95 });
  assert.equal(lists.mock.callCount(), 0);
});

test("n chunks of an AVI of n streams with no index are scanned in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(400, {
      build: n => {
        const stream = soundStream();
        const chunk = riff("00wb", Buffer.alloc(4));
        return aviOf(Array.from({ length: n }, () => stream), Array.from({ length: n }, () => chunk));
      },
      prepare: async bytes => {
        const container = containerOf(bytes);
        await container.readTracks();
        // Looks for an index and finds none, so that what is timed is the scan.
        assert.equal(await container.supportsOriginalSourceRanges(), false);
        return container;
      },
      work: async (container, n) => {
        const index = await container.readPacketIndex({ from: 0, to: 1_000_000, trackIds: [0] });
        assert.equal(index.frameCountOf(0), n);
      }
    });
  });

/** An Xvid video of 25 pictures a second. */
function videoStream() {
  const strh = Buffer.alloc(56);
  strh.write("vidsXVID", 0, "latin1");
  strh.writeUInt32LE(1, 20);
  strh.writeUInt32LE(25, 24);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.write("XVID", 16, "latin1");
  return list("strl", [riff("strh", strh), riff("strf", strf)]);
}

/** `vop_coding_type` of MPEG-4 Visual (ISO/IEC 14496-2, Table 6-20). */
const VOP = { I: 0, P: 1, B: 2 };

/**
 * A VOP header whose `modulo_time_base` counts `seconds` on from the clock of its reference picture, at a clock of 25 a
 * second; one that is not coded makes the picture before it last longer.
 */
const vop = (type, seconds, coded = 1) => Buffer.concat([Buffer.from([0, 0, 1, 0xb6]),
  bitsToBytes([[type, 2], ...Array.from({ length: seconds }, () => [1, 1]), [0, 1], [1, 1], [0, 5], [1, 1], [coded, 1]])]);

/** A group of pictures whose clock starts at zero again. */
const GROUP_AT_ZERO = Buffer.concat([Buffer.from([0, 0, 1, 0xb3]), bitsToBytes([[0, 5], [0, 6], [1, 1], [0, 6]])]);

test("n pictures of an AVI with no index, their times going back around a covered interval and their last one held longer, are scanned in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(400, {
      build: n => aviOf([videoStream()], [
        // Reference pictures of 0, 50, 51 and again 0 s cover 51 s; B pictures of 5 s and 20 s follow.
        Buffer.concat([mpeg4Configuration({ resolution: 25 }), vop(VOP.I, 0)]), vop(VOP.P, 50), vop(VOP.P, 1),
        Buffer.concat([GROUP_AT_ZERO, vop(VOP.P, 0)]),
        ...Array.from({ length: n }, (_, at) => [vop(VOP.B, at % 2 ? 5 : 20), vop(VOP.B, 0, 0)]).flat()
      ].map(picture => riff("00dc", picture))),
      prepare: async bytes => {
        const container = containerOf(bytes);
        await container.readTracks();
        assert.equal(await container.supportsOriginalSourceRanges(), false);
        return container;
      },
      work: async (container, n) => {
        const index = await container.readPacketIndex({ from: 10, to: 11 });
        assert.equal(index.frameCountOf(0), n + 4);
      }
    });
  });

test("the length of an AVI is that of its longest stream whose header states one", async () => {
  const container = containerOf(aviOf([soundStream({ length: 10, sampleSize: 0 }), soundStream({ length: 500 }),
    soundStream({ length: 30, sampleSize: 0 }), soundStream({ length: 20, sampleSize: 0 })]));
  assert.equal((await container.readMediaInfo()).durationSeconds, 30 * (1 / 100));
});

test("the length of an AVI that states more streams than a call takes arguments is that of its longest",
  { timeout: 60_000 }, async () => {
    const count = firstFailingLength();
    const short = soundStream({ length: 10, sampleSize: 0 });
    const streams = Array.from({ length: count }, () => short);
    streams[count >> 1] = soundStream({ length: 700, sampleSize: 0 });
    const info = await containerOf(aviOf(streams)).readMediaInfo();
    assert.equal(info.durationSeconds, 700 * (1 / 100));
  });
