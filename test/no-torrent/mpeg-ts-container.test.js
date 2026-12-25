import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { MpegTsContainer, mpegSectionCrc } from "../../services/media/container/MpegTsContainer.js";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { readMpegTsPackets } from "../../services/media/container/mpeg-ts-packets.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { videoPes, VIDEO_PID } from "./helpers/mpeg-ts-file.js";
import { assertProportional } from "./helpers/packet-growth.js";

function section(bytes) {
  const header = Buffer.from(bytes);
  const length = header.length + 4 - 3;
  header[1] = 0xb0 | (length >> 8);
  header[2] = length & 255;
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(mpegSectionCrc(header));
  return Buffer.concat([header, crc]);
}

function packet(pid, payload, counter = 0, start = true) {
  const bytes = Buffer.alloc(188, 0xff);
  bytes.set([0x47, (start ? 0x40 : 0) | (pid >> 8), pid & 255, 0x10 | counter]);
  if (start) bytes[4] = 0;
  payload.copy(bytes, start ? 5 : 4);
  return bytes;
}

function tables({ extended = false } = {}) {
  const pat = section([0, 0, 0, 0, 1, 0xc1, 0, 0, 0, 1, 0xe1, 0]);
  const streams = [0x1b, 0xe1, 1, 0xf0, 0, 0x0f, 0xe1, 2, 0xf0, 6, 0x0a, 4, 101, 110, 103, 0];
  if (extended) {
    for (let index = 0; index < 31; index++) streams.push(0x03, 0xe2, index, 0xf0, 0);
  }
  const pmt = section([2, 0, 0, 0, 1, 0xc1, 0, 0, 0xe1, 1, 0xf0, 0, ...streams]);
  const parts = [packet(0, pat), packet(0x100, pmt.subarray(0, 183))];
  if (pmt.length > 183) parts.push(packet(0x100, pmt.subarray(183), 1, false));
  parts.push(packet(0x1fff, Buffer.alloc(0)));
  return parts;
}

const reader = bytes => ({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });

test("MPEG section CRC matches the independent standard check value", () => {
  assert.equal(mpegSectionCrc(Buffer.from("123456789")), 0x0376e6e7);
});

for (const width of [188, 192, 204]) {
  test(`transport packets of ${width} bytes declare video and language-tagged audio`, async () => {
    const bytes = Buffer.concat(tables().map(raw => width === 192
      ? Buffer.concat([Buffer.alloc(4), raw])
      : width === 204 ? Buffer.concat([raw, Buffer.alloc(16)]) : raw));
    const container = await ContainerFactory.create(reader(bytes));
    assert.ok(container instanceof MpegTsContainer);
    const tracks = await container.readTracks();
    assert.deepEqual(tracks.map(track => [track.type, track.codecId, track.trackNumber, track.language]),
      [["video", "h264", 257, ""], ["audio", "aac", 258, "eng"]]);
  });
}

test("a program section crossing packets is assembled before tracks are published", async () => {
  const bytes = Buffer.concat(tables({ extended: true }));
  const container = new MpegTsContainer(reader(bytes));
  assert.equal((await container.readTracks()).length, 33);
});

test("a missing program packet states its exact range and continues after availability changes", async () => {
  const bytes = Buffer.concat(tables());
  let missing = true;
  const container = new MpegTsContainer({ fileSize: bytes.length, readRange: async (start, end) =>
    missing && start === 188 && end === 375 ? null : bytes.subarray(start, end + 1) });
  await assert.rejects(container.readTracks(), error => error instanceof BytesUnavailable && error.start === 188 && error.end === 375);
  missing = false;
  assert.equal((await container.readTracks()).length, 2);
});

test("damaged program bytes are rejected by their CRC", async () => {
  const bytes = Buffer.concat(tables());
  bytes[188 + 20] ^= 1;
  await assert.rejects(new MpegTsContainer(reader(bytes)).readTracks(), /CRC/);
});

// torrent-tv/meta#582: which PIDs carry a program table, and which programs still miss one, follow every program
// association table as it is read.

/** A program association section: `[program, table PID]` entries, as section `number` of `last + 1`. */
const association = (entries, number = 0, last = 0) => section([0, 0, 0, 0, 1, 0xc1, number, last,
  ...entries.flatMap(([program, pid]) => [program >> 8, program & 255, 0xe0 | (pid >> 8), pid & 255])]);

/** The table of `program`, declaring one stream on each of `pids`: AAC sound, or what `streamType` states. */
const programTable = (program, pids, streamType = 0x0f) => section([2, 0, 0, program >> 8, program & 255, 0xc1, 0, 0, 0xe1, 1, 0xf0, 0,
  ...pids.flatMap(pid => [streamType, 0xe0 | (pid >> 8), pid & 255, 0xf0, 0])]);

/** Cuts sections into packets, counting each PID's continuity counter on. */
function sectionPackets() {
  const counters = new Map();
  return (pid, bytes) => {
    const packets = [];
    for (let at = 0; at < bytes.length;) {
      const counter = counters.get(pid) ?? 0;
      counters.set(pid, (counter + 1) & 15);
      const start = at === 0;
      packets.push(packet(pid, bytes.subarray(at, at + (start ? 183 : 184)), counter, start));
      at += start ? 183 : 184;
    }
    return Buffer.concat(packets);
  };
}

const trackNumbers = async bytes => (await new MpegTsContainer(reader(bytes)).readTracks()).map(track => track.trackNumber);

test("a later program association table that moves a program makes only its new PID carry the program's table", async () => {
  const of = sectionPackets();
  const bytes = Buffer.concat([
    of(0, association([[1, 0x100], [2, 0x200]])),
    of(0x200, programTable(2, [0x222])),
    of(0, association([[1, 0x300], [2, 0x200]])),
    of(0x100, programTable(1, [0x111])),
    of(0x300, programTable(1, [0x333]))
  ]);
  assert.deepEqual(await trackNumbers(bytes), [0x333, 0x222]);
});

test("a PID that lost one of its two programs still carries the other's table, and a repeated table changes nothing", async () => {
  const of = sectionPackets();
  const bytes = Buffer.concat([
    of(0, association([[1, 0x100], [2, 0x100]])),
    of(0, association([[1, 0x100], [2, 0x100]])),
    of(0, association([[1, 0x300], [2, 0x100]])),
    of(0x100, programTable(2, [0x222])),
    of(0x300, programTable(1, [0x333]))
  ]);
  assert.deepEqual(await trackNumbers(bytes), [0x333, 0x222]);
});

test("a PID no program is left on carries no table, however often it was stated", async () => {
  const of = sectionPackets();
  const bytes = Buffer.concat([
    of(0, association([[1, 0x100]])),
    of(0, association([[1, 0x100]])),
    of(0, association([[1, 0x300]])),
    of(0x100, programTable(1, [0x111])),
    of(0x300, programTable(1, [0x333]))
  ]);
  assert.deepEqual(await trackNumbers(bytes), [0x333]);
});

test("a PID both of its programs moved away from carries no table", async () => {
  const of = sectionPackets();
  const bytes = Buffer.concat([
    of(0, association([[1, 0x100], [2, 0x100]])),
    of(0, association([[1, 0x300], [2, 0x400]])),
    of(0x100, programTable(1, [0x111])),
    of(0x400, programTable(2, [0x222])),
    of(0x300, programTable(1, [0x333]))
  ]);
  assert.deepEqual(await trackNumbers(bytes), [0x333, 0x222]);
});

/** The tracks, and the number of the last whole packet read for them. */
async function readUpTo(bytes) {
  let last = null;
  const container = new MpegTsContainer({ fileSize: bytes.length, readRange: async (start, end) => {
    if (end - start === 187) last = start / 188;
    return bytes.subarray(start, end + 1);
  } });
  return { tracks: (await container.readTracks()).map(track => track.trackNumber), last };
}

test("the tracks are complete at the first table of the last program, not at a second table of another", async () => {
  const of = sectionPackets();
  const bytes = Buffer.concat([
    of(0, association([[1, 0x100], [2, 0x200]])),
    of(0x100, programTable(1, [0x111])),
    of(0x100, programTable(1, [0x112])),
    of(0x100, programTable(1, [0x113])),
    of(0x200, programTable(2, [0x222])),
    of(0x200, programTable(2, [0x223]))
  ]);
  assert.deepEqual(await readUpTo(bytes), { tracks: [0x113, 0x222], last: 4 });
});

test("a program that a later association section or table adds is waited for", async () => {
  const sections = sectionPackets();
  const twoSections = Buffer.concat([
    sections(0, association([[1, 0x100]], 0, 1)),
    sections(0x100, programTable(1, [0x111])),
    sections(0, association([[2, 0x200]], 1, 1)),
    sections(0x200, programTable(2, [0x222])),
    sections(0x200, programTable(2, [0x223]))
  ]);
  assert.deepEqual(await readUpTo(twoSections), { tracks: [0x111, 0x222], last: 3 });
  const of = sectionPackets();
  const added = Buffer.concat([
    of(0, association([[1, 0x100]])),
    of(0, association([[1, 0x100], [2, 0x200]])),
    of(0x100, programTable(1, [0x111])),
    of(0x200, programTable(2, [0x222])),
    of(0x200, programTable(2, [0x223]))
  ]);
  assert.deepEqual(await readUpTo(added), { tracks: [0x111, 0x222], last: 3 });
});

/** Programs of one association section: its 1024 bytes hold 12 of header and CRC, then four a program. */
const PROGRAMS_PER_SECTION = 253;
const tablePid = place => 0x20 + place % 4000;

/** The association sections of `n` programs, the last section number stated as `extra` past the last one sent. */
function manyPrograms(of, n, extra = 0) {
  const sections = Math.ceil(n / PROGRAMS_PER_SECTION);
  return Array.from({ length: sections }, (_, number) => of(0, association(
    Array.from({ length: Math.min(PROGRAMS_PER_SECTION, n - number * PROGRAMS_PER_SECTION) },
      (_, at) => [number * PROGRAMS_PER_SECTION + at + 1, tablePid(number * PROGRAMS_PER_SECTION + at)]),
    number, sections - 1 + extra)));
}

test("n packets among the tables of n programs are passed over in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(1000, {
      // One association section never arrives, so no program table is complete and every packet is only sorted by PID.
      build: n => Buffer.concat([...manyPrograms(sectionPackets(), n, 1),
        ...Array.from({ length: n }, () => packet(0x1ffe, Buffer.alloc(0)))]),
      work: bytes => assert.rejects(new MpegTsContainer(reader(bytes)).readTracks(), /ends before its program tables are complete/)
    });
  });

test("the tables of n programs, one a packet, are read in time proportional to n", { timeout: 90_000 }, async () => {
  await assertProportional(1000, {
    build: n => {
      const of = sectionPackets();
      return Buffer.concat([...manyPrograms(of, n),
        ...Array.from({ length: n }, (_, place) => of(tablePid(place), programTable(place + 1, place === n - 1 ? [0x1001] : [])))]);
    },
    work: async bytes => assert.equal((await new MpegTsContainer(reader(bytes)).readTracks()).length, 1)
  });
});

// torrent-tv/meta#582: the reading of an interval stops at the packet that covers it, and asking whether it has
// builds no answer.

/** Twenty MPEG Layer II frames of 24 ms, one a PES packet of three transport packets. */
function soundPackets() {
  const frame = Buffer.alloc(384);
  frame.set([0xff, 0xfd, 0x84, 0x00]);
  return Buffer.concat(Array.from({ length: 20 }, (_, at) => videoPes(frame, { pts: at * 2160 }, at * 3)).flat());
}

/** Reads the soundtrack's first 239 ms, going on from `state`. */
async function readSound({ trackIds, state = {} } = {}) {
  const bytes = soundPackets();
  const tracks = [{ trackNumber: VIDEO_PID, type: "audio", codecId: "mp2" }];
  const index = await readMpegTsPackets({ readRange: reader(bytes).readRange, fileSize: bytes.length,
    layout: { width: 188, sync: 0 }, tracks, state, interval: { from: 0, to: 0.239, trackIds } });
  return { index, state };
}

test("the reading of a transport stream interval stops at the packet that completes the frame covering it", async () => {
  const { index, state } = await readSound();
  assert.equal(state.offset, 30 * 188);
  assert.equal(index.frameCountOf(VIDEO_PID), 10);
});

test("asking whether a transport stream has been read far enough builds no list of packets", async t => {
  const lists = mock.method(PacketRecords.prototype, "slice");
  t.after(() => lists.mock.restore());
  await readSound();
  assert.equal(lists.mock.callCount(), 0);
});

test("a transport stream interval that names its track twice stops at the same packet", async () => {
  const { state } = await readSound({ trackIds: [VIDEO_PID, VIDEO_PID] });
  assert.equal(state.offset, 30 * 188);
});

test("a transport stream interval that asks for no sound and no picture reads no packet, and a later one for the sound does", async () => {
  const { state } = await readSound({ trackIds: [VIDEO_PID + 1] });
  assert.equal(state.offset, 0);
  await readSound({ trackIds: [VIDEO_PID], state });
  assert.equal(state.offset, 30 * 188);
});

test("a transport stream asked for no interval is read to its end", async () => {
  const bytes = soundPackets();
  const index = await readMpegTsPackets({ readRange: reader(bytes).readRange, fileSize: bytes.length,
    layout: { width: 188, sync: 0 }, tracks: [{ trackNumber: VIDEO_PID, type: "audio", codecId: "mp2" }], state: {} });
  assert.equal(index.frameCountOf(VIDEO_PID), 20);
});

/** `picture_coding_type` of MPEG-2 video (ISO/IEC 13818-2, Table 6-12). */
const PICTURE = { I: 1, P: 2, B: 3 };

/** An MPEG-2 picture of one transport packet, shown at `seconds`. */
const pictureAt = (type, seconds, counter) =>
  videoPes(Buffer.from([0, 0, 1, 0, 0, type << 3, 0xff, 0xff, 0xff, 0xff]), { pts: seconds * 90_000 }, counter)[0];

test("n pictures of a transport stream whose times go back around a covered interval are read in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(400, {
      // The third reference picture proves that everything before 50 s has been read; B pictures of 5 s and 20 s follow.
      build: n => Buffer.concat([pictureAt(PICTURE.I, 0, 0), pictureAt(PICTURE.P, 50, 1), pictureAt(PICTURE.P, 51, 2),
        ...Array.from({ length: n }, (_, at) => pictureAt(PICTURE.B, at % 2 ? 5 : 20, at + 3))]),
      work: async (bytes, n) => {
        const index = await readMpegTsPackets({ readRange: reader(bytes).readRange, fileSize: bytes.length,
          layout: { width: 188, sync: 0 }, tracks: [{ trackNumber: VIDEO_PID, type: "video", codecId: "mpeg2video", fps: 25 }],
          state: {}, interval: { from: 10, to: 11 } });
        assert.equal(index.frameCountOf(VIDEO_PID), n + 3);
      }
    });
  });

/** Stream declarations of one program table: its section has 1024 bytes at most, 16 of header and CRC, then five a stream. */
const STREAMS_PER_TABLE = 201;

test("n packets of a transport stream that declares one PID n times are read in time proportional to n",
  { timeout: 90_000 }, async () => {
    const SOUND = 0x1001, REPEATED = 0x1002, PRIVATE_DATA = 0x06;
    await assertProportional(400, {
      build: n => {
        const of = sectionPackets(), programs = Math.ceil(n / STREAMS_PER_TABLE);
        return Buffer.concat([...manyPrograms(of, programs + 1),
          of(tablePid(0), programTable(1, [SOUND])),
          ...Array.from({ length: programs }, (_, at) => of(tablePid(at + 1), programTable(at + 2,
            Array.from({ length: Math.min(STREAMS_PER_TABLE, n - at * STREAMS_PER_TABLE) }, () => REPEATED), PRIVATE_DATA))),
          ...Array.from({ length: n }, () => packet(0x1ffe, Buffer.alloc(0)))]);
      },
      work: async (bytes, n) => {
        const container = new MpegTsContainer(reader(bytes));
        assert.equal((await container.readTracks()).length, n + 1);
        // The soundtrack has no packet, so the interval is asked about after every packet of the file.
        assert.equal((await container.readPacketIndex({ from: 0, to: 1 })).frameCountOf(SOUND), 0);
      }
    });
  });
