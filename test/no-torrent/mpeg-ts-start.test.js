/**
 * @file A transport stream with other bytes before its first packet is read from where the packets begin
 * (torrent-tv/meta#588, AC 24, OpenSpec change `transport-stream-start`).
 *
 * The streams are built byte by byte (`helpers/mpeg-ts-film.js`). What a stream behind other bytes gives is compared
 * with what the same stream gives alone. No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { admitInput } from "../../services/encode/AdmittedInput.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { AsfContainer } from "../../services/media/container/AsfContainer.js";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { FfprobeContainer } from "../../services/media/container/FfprobeContainer.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { MpegPsContainer } from "../../services/media/container/MpegPsContainer.js";
import { MpegTsContainer } from "../../services/media/container/MpegTsContainer.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { logger } from "../../utils/logger.js";
import { uncountedReserve } from "./helpers/admitted-input.js";
import { VIDEO_PID, transportPacket } from "./helpers/mpeg-ts-file.js";
import { filmPackets, inPacketsOf, noise } from "./helpers/mpeg-ts-film.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const WIDTHS = [188, 192, 204];
/** The sync position of the last start looked at, plus one. */
const REACH = 65_536;
/** The ten packets of the last start and the header of the tenth. */
const SEARCHED = 67_377;
/** Ten packets of 204 bytes: what a stream at byte 0 is found by. */
const FIRST_READ = 2040;
const PORTION = 4096;

const packets = filmPackets();
const probe = async () => { throw new Error("These checks probe nothing."); };

/**
 * A file of `bytes` with every read recorded; `held()` says how many of its first bytes have arrived.
 */
function fileOf(bytes, { held = () => bytes.length, portionBytes } = {}) {
  const reads = [];
  return {
    reads, fileSize: bytes.length, portionBytes, probe,
    readRange: async (start, end) => {
      reads.push([start, end]);
      return end < held() ? bytes.subarray(start, end + 1) : null;
    }
  };
}

const containerOf = (bytes) => ContainerFactory.create(fileOf(bytes));

/** Everything the proxy reads out of a transport stream, every byte address `front` bytes lower. */
async function readingOf(bytes, front = 0) {
  const container = await containerOf(bytes);
  assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
  const tracks = await container.readTracks();
  const before = await container.readMediaInfo();
  const index = await container.readPacketIndex();
  const moved = (ranges) => ranges.map(([start, end]) => [start - front, end - front]);
  return {
    tracks: tracks.map((track) => [track.type, track.codecId, track.trackNumber]),
    before,
    after: await container.readMediaInfo(),
    inputs: tracks.map(({ trackNumber }) => {
      const { start, end } = index.boundsOf(trackNumber);
      const input = index.inputFor({ trackId: trackNumber, from: start, to: end });
      return {
        ranges: moved(input.ranges),
        packets: [...input.packets].map(({ pts, dts, duration, keyframe, ranges }) =>
          ({ pts, dts, duration, keyframe, ranges: moved(ranges) }))
      };
    })
  };
}

const claimAtByte0 = Buffer.concat([Buffer.from([0x47, 0x40, 0x00, 0x10]), Buffer.alloc(96)]);
const FRONTS = [
  ["1 zero byte", Buffer.alloc(1)],
  ["100 zero bytes", Buffer.alloc(100)],
  ["187 bytes, the rest of a packet", noise(187)],
  ["188 bytes", noise(188)],
  ["1,000 bytes", noise(1000)],
  ["100 bytes that begin as a packet", claimAtByte0]
];

for (const width of WIDTHS) {
  const alone = inPacketsOf(width, packets);
  for (const [name, front] of FRONTS) {
    test(`${width} bytes a packet behind ${name}: the tracks, times and packets of the stream alone`, async () => {
      const expected = await readingOf(alone);
      assert.equal(expected.tracks.length, 2);
      assert.ok(expected.after.durationSeconds > 0);
      assert.ok(expected.inputs.every((input) => input.packets.length > 0));
      assert.deepEqual(await readingOf(Buffer.concat([front, alone]), front.length), expected);
    });
  }
}

test("MPEG-2 video behind other bytes: its facts and packets are those of the stream alone", async () => {
  const alone = inPacketsOf(188, filmPackets("mpeg2"));
  const factsOf = async (bytes) => {
    const container = await containerOf(bytes);
    const tracks = await container.readTracks();
    await container.readMediaInfo();
    const { width, height, fps } = tracks.find((track) => track.type === "video");
    return { width, height, fps };
  };
  const expected = await readingOf(alone);
  const behind = Buffer.concat([noise(100), alone]);
  assert.deepEqual(await readingOf(behind, 100), expected);
  assert.deepEqual(await factsOf(behind), await factsOf(alone));
  assert.equal((await factsOf(behind)).width, 720);
});

/** The bytes the encoder is given for the piece from 0.4 s to 1.2 s of the film. */
async function pieceOf(bytes) {
  const container = await containerOf(bytes);
  const tracks = await container.readTracks();
  const index = await container.readPacketIndex();
  const from = index.boundsOf(tracks[0].trackNumber).start + 0.4;
  const input = new SegmentInputs({ index, tracks }).forInterval({ from, to: from + 0.8, mode: "transcode" });
  assert.equal(input.kind, "result", JSON.stringify(input));
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "film", fileIndex: 0, input }],
    reserve: async () => uncountedReserve(),
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => bytes.subarray(start, end + 1)) });
  assert.equal(admitted.kind, "result", JSON.stringify(admitted));
  const chunks = [];
  for await (const chunk of admitted.stream()) chunks.push(Buffer.from(chunk));
  admitted.release();
  return Buffer.concat(chunks);
}

for (const width of WIDTHS) {
  test(`${width} bytes a packet: the encoder's input of a piece is that of the stream alone`, async () => {
    const alone = inPacketsOf(width, packets);
    const expected = await pieceOf(alone);
    assert.ok(expected.length > 1000);
    assert.ok(expected.equals(await pieceOf(Buffer.concat([noise(1000), alone]))));
  });
}

for (const width of [188, 192]) {
  test(`${width} bytes a packet: a stream cut inside its first packet is read from the second`, async () => {
    const whole = inPacketsOf(width, packets);
    const expected = await readingOf(whole.subarray(width));
    assert.deepEqual(await readingOf(whole.subarray(100), width - 100), expected);
  });
}

/** `count` null packets (PID 0x1FFF), which a stream may hold in a row with one counter. */
const nullPackets = (count) => Array.from({ length: count }, () => transportPacket(0x1fff, Buffer.alloc(184), 0, false));

for (const [name, count] of [["0x47 twice at 188 bytes and then not", 2], ["nine packets and then none", 9]]) {
  test(`${name}: the stream begins at the later start`, async () => {
    const alone = inPacketsOf(188, packets);
    const front = Buffer.concat([...nullPackets(count), Buffer.alloc(50)]);
    assert.deepEqual(await readingOf(Buffer.concat([front, alone]), front.length), await readingOf(alone));
  });
}

for (const [name, front] of [["one byte before a portion's end", PORTION - 1], ["where a portion begins", PORTION],
  ["where the first read ends", FIRST_READ], ["after two portions", 2 * PORTION + 100]]) {
  test(`a start ${name} is found, with no read longer than a portion`, async () => {
    const bytes = Buffer.concat([noise(front), inPacketsOf(188, packets)]);
    const file = fileOf(bytes, { portionBytes: PORTION });
    const container = await ContainerFactory.create(file);
    assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
    assert.ok(file.reads.every(([start, end]) => end - start + 1 <= PORTION), JSON.stringify(file.reads));
    assert.equal((await container.readTracks()).length, 2);
  });
}

for (const width of WIDTHS) {
  const sync = width === 192 ? 4 : 0;
  test(`${width} bytes a packet: a sync byte at 65,535 is the last one looked for`, async () => {
    const container = await containerOf(Buffer.concat([Buffer.alloc(REACH - 1 - sync), inPacketsOf(width, packets)]));
    assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
    assert.equal((await container.readTracks()).length, 2);
  });

  test(`${width} bytes a packet: a sync byte at 65,536 is not looked for`, async () => {
    const container = await containerOf(Buffer.concat([Buffer.alloc(REACH - sync), inPacketsOf(width, packets)]));
    assert.ok(container instanceof FfprobeContainer, `read by ${container?.constructor.name}`);
  });
}

test("a file with no start is read once, up to the last start's tenth packet", async () => {
  const bytes = Buffer.alloc(1 << 20);
  const file = fileOf(bytes, { portionBytes: PORTION });
  assert.ok(await ContainerFactory.create(file) instanceof FfprobeContainer);
  // The first read is the 16 bytes every reader is asked on; the search goes on from them.
  assert.ok(file.reads.length > 1, "the file is searched");
  assert.ok(file.reads.every(([start, end], at) => start === (at === 0 ? 0 : file.reads[at - 1][1] + 1) && end - start + 1 <= PORTION),
    JSON.stringify(file.reads));
  const last = file.reads.at(-1)[1];
  assert.ok(last >= REACH - 1 && last < SEARCHED, `the last byte read is ${last}`);
});

test("bytes that have not arrived are said as such, and the stream is found when they have", async () => {
  const bytes = Buffer.concat([noise(3000), inPacketsOf(188, packets)]);
  let held = 1000;
  const file = fileOf(bytes, { held: () => held });
  await assert.rejects(ContainerFactory.create(file), (error) => error instanceof BytesUnavailable && error.start < SEARCHED);
  held = bytes.length;
  assert.ok(await ContainerFactory.create(file) instanceof MpegTsContainer);
});

test("a start is taken while the bytes after its portion have not arrived", async () => {
  const front = 3000;
  const bytes = Buffer.concat([noise(front), inPacketsOf(188, packets)]);
  const file = fileOf(bytes, { portionBytes: PORTION, held: () => front + FIRST_READ + PORTION });
  assert.ok(await ContainerFactory.create(file) instanceof MpegTsContainer);
});

test("a stream at byte 0 is taken with its first 2,040 bytes alone", async () => {
  const file = fileOf(inPacketsOf(204, packets), { held: () => FIRST_READ });
  assert.ok(await ContainerFactory.create(file) instanceof MpegTsContainer);
  assert.deepEqual(file.reads, [[0, 15], [16, FIRST_READ - 1]]);
});

/** A WAV file of 16-bit mono sound at 48 kHz around `samples`. */
function wavOf(samples) {
  const header = Buffer.from("RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\xbb\0\0\0\x77\x01\0\x02\0\x10\0data\0\0\0\0", "latin1");
  header.writeUInt32LE(header.length - 8 + samples.length, 4);
  header.writeUInt32LE(samples.length, header.length - 4);
  return Buffer.concat([header, samples]);
}

/** A file that begins as `FLAC` and then holds `unit` over and over, past every byte that is searched. */
const flacOf = (unit) => Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(96),
  ...Array.from({ length: Math.ceil((2 * SEARCHED) / unit.length) }, () => unit)]);

/** `length` zero bytes that begin with `header`. */
const bytesBeginning = (header, length = 188) => {
  const bytes = Buffer.alloc(length);
  bytes.set(header);
  return bytes;
};

const NOT_STREAMS = [
  // A tone whose period is 94 bytes: the same two bytes stand every 188.
  ["repeating sound", wavOf(Buffer.concat(Array.from({ length: 3000 }, () => bytesBeginning([0x47, 0x00, 0x11, 0x10], 94))))],
  ["a repeat of four packets", flacOf(Buffer.concat([1, 2, 3, 4].map((pid) => bytesBeginning([0x47, 0x00, pid, 0x10]))))],
  ["a transport error in each packet", flacOf(bytesBeginning([0x47, 0x80, 0x11, 0x20, 183]))],
  ["adaptation_field_control 00", flacOf(bytesBeginning([0x47, 0x1f, 0xff, 0x00]))],
  ["adaptation_field_control 10 with a length of 182", flacOf(bytesBeginning([0x47, 0x00, 0x11, 0x20, 182]))],
  ["0x47 alone", flacOf(Buffer.alloc(188, 0x47))],
  ["nine packets", Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(96), ...nullPackets(9), Buffer.alloc(100_000)])],
  ["fewer than ten packets behind other bytes", Buffer.concat([noise(100), ...packets.slice(0, 9)])],
  ["fewer than ten packets that end the file behind 188 bytes", Buffer.concat([noise(188), ...packets.slice(0, 9)])],
  ["nine packets from byte 0 and ten bytes more", Buffer.concat([...nullPackets(9), Buffer.alloc(10)])],
  ["a tenth packet without its sync byte", Buffer.concat([noise(100), ...nullPackets(9),
    bytesBeginning([0x46, 0x1f, 0xff, 0x10]), Buffer.alloc(100_000)])],
  // Each of these repeats one packet with one counter; none of them states a discontinuity.
  ["a payload that reads as a discontinuity flag", flacOf(bytesBeginning([0x47, 0x00, 0x11, 0x10, 0x01, 0x80]))],
  ["an empty adaptation field before a byte of 0x80", flacOf(bytesBeginning([0x47, 0x00, 0x11, 0x30, 0x00, 0x80]))],
  ["an adaptation field with other flags", flacOf(bytesBeginning([0x47, 0x00, 0x11, 0x30, 0x07, 0x50]))]
];

for (const [name, bytes] of NOT_STREAMS) {
  test(`${name} is no transport stream`, async () => {
    const container = await containerOf(bytes);
    assert.ok(container instanceof FfprobeContainer, `read by ${container?.constructor.name}`);
  });
}

for (const [name, bytes] of [
  ["a picture that begins GIF89a", Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(2000)])],
  ["repeating bytes from byte 0", Buffer.concat(Array.from({ length: 1000 }, () => bytesBeginning([0x47, 0x00, 0x11, 0x10])))]
]) {
  test(`${name} has a 0x47 at byte 0 and is no transport stream`, async () => {
    const container = await containerOf(bytes);
    assert.ok(container instanceof FfprobeContainer, `read by ${container?.constructor.name}`);
  });
}

const OTHER_HEADS = [
  [MatroskaContainer, Buffer.from([0x1a, 0x45, 0xdf, 0xa3])],
  [Mp4Container, Buffer.from("\0\0\0\x10ftypisom\0\0\0\0", "latin1")],
  [AviContainer, Buffer.from("RIFF\0\0\0\0AVI LIST", "latin1")],
  [AsfContainer, Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex")],
  [MpegPsContainer, Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0])]
];

for (const [Reader, head] of OTHER_HEADS) {
  test(`a file that ${Reader.name} takes by its head stays its own with a transport stream behind`, async () => {
    const front = Buffer.alloc(100);
    front.set(head);
    const container = await containerOf(Buffer.concat([front, inPacketsOf(188, packets)]));
    assert.ok(container instanceof Reader, `read by ${container?.constructor.name}`);
  });
}

test("the log names the byte the packets begin at, and nothing new for a stream at byte 0", async (t) => {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  const read = async (label, bytes) => {
    await new ContainerOrchestrator().inspect({ sourceKey: label, fileIndex: 0, fileSize: bytes.length, label,
      readRange: fileOf(bytes).readRange }, "tracks");
  };
  await read("film.ts", Buffer.concat([noise(100), inPacketsOf(188, packets)]));
  await read("film.m2ts", Buffer.concat([noise(100), inPacketsOf(192, packets)]));
  await read("plain.ts", inPacketsOf(188, packets));
  assert.deepEqual(lines.filter((line) => line.startsWith("container: ")), [
    'container: mpegts for "film.ts", packets from byte 100',
    'container: mpegts for "film.m2ts", packets from byte 100',
    'container: mpegts for "plain.ts"'
  ]);
});

/** The PID of packets that belong to no stream of the film. */
const OTHER_PID = 0x0301;
/** A packet with a payload of zeros. */
const counted = (pid, counter) => transportPacket(pid, Buffer.alloc(184), counter, false);

/** A packet of an adaptation field alone, which does not count (ISO/IEC 13818-1 §2.4.3.3). */
function withoutPayload(pid, counter) {
  const packet = Buffer.alloc(188, 0xff);
  packet.set([0x47, pid >> 8, pid & 0xff, 0x20 | counter, 183, 0x00]);
  return packet;
}

/** A packet whose adaptation field sets `discontinuity_indicator`, so that any counter may follow. */
function discontinuous(pid, counter) {
  const packet = Buffer.alloc(188);
  packet.set([0x47, pid >> 8, pid & 0xff, 0x30 | counter, 1, 0x80]);
  return packet;
}

/** The line the orchestrator logs for the container it chose for these bytes. */
async function lineOf(t, bytes) {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  await new ContainerOrchestrator().inspect({ sourceKey: "film", fileIndex: 0, fileSize: bytes.length, label: "film.ts",
    readRange: fileOf(bytes).readRange }, "tracks");
  return lines.find((line) => line.startsWith("container: "));
}

for (const [name, first] of [
  ["a packet sent twice", [0, 1, 1, 2].map((counter) => counted(OTHER_PID, counter))],
  ["a counter that goes from 15 to 0", [14, 15, 0, 1].map((counter) => counted(OTHER_PID, counter))],
  ["packets without payload that keep the counter", [counted(OTHER_PID, 3), withoutPayload(OTHER_PID, 3),
    withoutPayload(OTHER_PID, 3), counted(OTHER_PID, 4)]],
  ["null packets of one counter", nullPackets(3)],
  ["a counter that jumps where a discontinuity is stated", [counted(OTHER_PID, 0), discontinuous(OTHER_PID, 9)]]
]) {
  test(`a stream that begins with ${name} is read from byte 0`, async (t) => {
    assert.equal(await lineOf(t, Buffer.concat([...first, ...packets])), 'container: mpegts for "film.ts"');
  });
}

// A recording that was cut: its first packets are not whole in sequence.
for (const [name, damaged, start] of [
  ["a transport error", () => {
    const bytes = Buffer.from(inPacketsOf(188, packets));
    // The first association table and map table; the stream sends both again later.
    bytes[1] |= 0x80;
    bytes[188 + 1] |= 0x80;
    return bytes;
  }, 2 * 188],
  ["a counter jump", () => Buffer.concat([counted(VIDEO_PID, 9), counted(VIDEO_PID, 15), ...packets]), 188]
]) {
  test(`a recording whose first packets carry ${name} is read from the next ten good packets`, async (t) => {
    const bytes = damaged();
    assert.equal(await lineOf(t, bytes), `container: mpegts for "film.ts", packets from byte ${start}`);
    const reading = await readingOf(bytes, start);
    assert.equal(reading.tracks.length, 2);
    assert.ok(reading.inputs.every((input) => input.packets.length > 0));
    assert.deepEqual(reading, await readingOf(bytes.subarray(start)));
  });
}

for (const cut of [1, 4]) {
  test(`192 bytes a packet: a stream cut ${cut} bytes into its arrival time is read from the second packet`, async (t) => {
    const whole = inPacketsOf(192, packets);
    assert.equal(await lineOf(t, whole.subarray(cut)), `container: mpegts for "film.ts", packets from byte ${192 - cut}`);
    assert.deepEqual(await readingOf(whole.subarray(cut), 192 - cut), await readingOf(whole.subarray(192)));
  });
}

test("192 bytes a packet: three packets from byte 0 are a stream whose tracks are read", async () => {
  const container = await containerOf(inPacketsOf(192, packets.slice(0, 3)));
  assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
  assert.equal((await container.readTracks()).length, 2);
});

test("192 bytes a packet: one packet that fills the file is a stream", async () => {
  assert.ok(await containerOf(inPacketsOf(192, packets.slice(0, 1))) instanceof MpegTsContainer);
});

test("192 bytes a packet: ten packets behind other bytes are a stream", async () => {
  const container = await containerOf(Buffer.concat([noise(100), inPacketsOf(192, packets.slice(0, 10))]));
  assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
  assert.equal((await container.readTracks()).length, 2);
});

test("the flags of the last start's tenth packet are read", async () => {
  // Ten packets of 204 bytes whose last one, alone, says that its counter may jump.
  const first = [...packets.slice(0, 2), counted(OTHER_PID, 0), ...nullPackets(6), discontinuous(OTHER_PID, 5)];
  const container = await containerOf(Buffer.concat([Buffer.alloc(REACH - 1), inPacketsOf(204, [...first, ...packets])]));
  assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
});

test("a file of 0x47 bytes alone is read up to the searched part and is no transport stream", async () => {
  const file = fileOf(Buffer.alloc(1 << 20, 0x47));
  assert.ok(await ContainerFactory.create(file) instanceof FfprobeContainer);
  assert.ok(file.reads.at(-1)[1] < SEARCHED, JSON.stringify(file.reads));
  assert.equal(await ContainerFactory.create({ ...file, probe: undefined }), null);
});

test("a portion stated as 0 bytes is no bound", async () => {
  const bytes = Buffer.concat([noise(3000), inPacketsOf(188, packets)]);
  assert.ok(await ContainerFactory.create(fileOf(bytes, { portionBytes: 0 })) instanceof MpegTsContainer);
});

test("a transport stream behind other bytes counts as read by a native reader", async () => {
  const container = await containerOf(Buffer.concat([noise(100), inPacketsOf(188, packets)]));
  assert.equal(ContainerFactory.isNative(container), true);
});

/** The tracks, media facts and packet count a container gives. */
async function factsOf(container) {
  const tracks = await container.readTracks();
  await container.readMediaInfo();
  const index = await container.readPacketIndex();
  return { media: await container.readMediaInfo(), tracks: tracks.map(({ trackNumber }) => index.frameCountOf(trackNumber)) };
}

test("the start is looked for once: no later read begins before it", async () => {
  const front = 3000;
  const bytes = Buffer.concat([noise(front), inPacketsOf(188, packets)]);
  const file = fileOf(bytes);
  const container = await ContainerFactory.create(file);
  const made = file.reads.length;
  await factsOf(container);
  assert.ok(file.reads.slice(made).every(([start]) => start >= front), JSON.stringify(file.reads.slice(made, made + 5)));
});

test("a container built without a start finds it once, in reads no longer than a portion", async () => {
  const front = 6000;
  const bytes = Buffer.concat([noise(front), inPacketsOf(188, packets)]);
  const file = fileOf(bytes, { portionBytes: PORTION });
  const container = new MpegTsContainer(file);
  assert.equal(container.packetStart, undefined);
  await container.readTracks();
  const made = file.reads.length;
  const facts = await factsOf(container);
  assert.deepEqual(facts, await factsOf(await containerOf(bytes)));
  assert.ok(file.reads.every(([start, end]) => end - start + 1 <= PORTION), JSON.stringify(file.reads.slice(0, 5)));
  assert.ok(file.reads.slice(made).every(([start]) => start >= front), JSON.stringify(file.reads.slice(made, made + 5)));
});

test("a container built without a start over no transport stream says its packets are not found", async () => {
  await assert.rejects(new MpegTsContainer(fileOf(noise(3000))).readTracks(), { message: "MPEG-TS packets are not found." });
});

test("a stream whose first packets hold at 188 and at 204 bytes is read as 188 bytes a packet", async () => {
  const first = nullPackets(10);
  // In the payloads of these null packets, the header of a null packet at every 204th byte.
  for (let at = 1; at < 10; at++) first[at].set([0x47, 0x1f, 0xff, 0x10], 16 * at);
  const container = await containerOf(Buffer.concat([...first, ...packets]));
  assert.equal((await container.readTracks()).length, 2);
});
