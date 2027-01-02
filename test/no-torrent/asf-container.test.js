import test from "node:test";
import assert from "node:assert/strict";
import { AsfContainer } from "../../services/media/container/AsfContainer.js";
import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { isUnavailable } from "../../services/media/container/unavailable.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { SegmentSourceRanges } from "../../services/media/SegmentSourceRanges.js";
import { segmentReading } from "../../services/media/segment-reading.js";
import { MediaReadParams } from "../../services/server/MediaReadParams.js";
import { PlaybackResolution } from "../../services/torrent/PlaybackResolution.js";
import { rangesOfZone } from "../../services/torrent/map-zones.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { mapForViewer, runsOf } from "../../services/viewer/PriorityMap.js";
import { recordingLogger } from "./helpers/logger.js";
import { settle } from "./helpers/wait.js";

test("ASF declaration allocation resumes without rereading retained objects", async () => {
  const bytes = fileOf();
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  memory.allow(80);
  let propertiesReads = 0;
  const container = new AsfContainer({ fileSize: bytes.length, packetMemory: memory.forFile("source", 0),
    readRange: async (start, end) => {
      if (start === 54) propertiesReads++;
      return bytes.subarray(start, end + 1);
    } });
  await assert.rejects(container.readTracks(), IndexMemoryUnavailable);
  assert.equal(memory.held(), 80);
  memory.allow(bytes.length);
  assert.equal((await container.readTracks()).length, 2);
  assert.equal(propertiesReads, 1);
  assert.equal(memory.held(), 80 + 54 + 55 + 54 + 20);
  assert.equal(memory.packetBytes(), 0);
  memory.forget("source");
  assert.equal(memory.held(), 0);
});

function object(guid, payload) {
  const header = Buffer.alloc(24);
  Buffer.from(guid, "hex").copy(header);
  header.writeBigUInt64LE(BigInt(24 + payload.length), 16);
  return Buffer.concat([header, payload]);
}
function stream(type, id, format) {
  const data = Buffer.alloc(54);
  Buffer.from(type, "hex").copy(data);
  data.writeUInt32LE(format.length, 40);
  data.writeUInt16LE(id, 48);
  return object("9107dcb7b7a9cf118ee600c00c205365", Buffer.concat([data, format]));
}
function fileOf(extra = [], { streaming = false, audioOnly = false, packetLength = 2048, seconds = 123 } = {}) {
  const properties = Buffer.alloc(80);
  properties.writeBigUInt64LE(BigInt(seconds * 1e7), 40);
  properties.writeBigUInt64LE(3000n, 56);
  properties.writeUInt32LE(packetLength, 68);
  properties.writeUInt32LE(packetLength, 72);
  properties.writeUInt32LE(1500000, 76);
  if (streaming) properties.writeUInt32LE(1, 64);
  const video = Buffer.alloc(55);
  video.writeUInt32LE(44, 11);
  video.writeInt32LE(1280, 15); video.writeInt32LE(720, 19);
  video.writeUInt16LE(1, 23); video.writeUInt16LE(24, 25);
  video.write("WMV3", 27);
  Buffer.from([1, 2, 3, 4]).copy(video, 51);
  const audio = Buffer.alloc(20);
  audio.writeUInt16LE(0x161, 0); audio.writeUInt16LE(2, 2);
  audio.writeUInt32LE(48000, 4); audio.writeUInt16LE(2, 16);
  const children = [object("a1dcab8c47a9cf118ee400c00c205365", properties),
    ...(audioOnly ? [] : [stream("c0ef19bc4d5bcf11a8fd00805f5c442b", 1, video)]),
    stream("409e69f84d5bcf11a8fd00805f5c442b", 2, audio), ...extra];
  const header = Buffer.alloc(30);
  Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex").copy(header);
  header.writeBigUInt64LE(BigInt(30 + children.reduce((sum, child) => sum + child.length, 0)), 16);
  header.writeUInt32LE(children.length, 24); header[28] = 1; header[29] = 2;
  return Buffer.concat([header, ...children]);
}

test("streaming audio-only ASF obtains duration from complete declared payload timing", async () => {
  const header = fileOf([], { streaming: true, audioOnly: true });
  const packet = Buffer.from([0x82, 0, 0, 0x29, 0x5d, 0, 0,
    0, 0, 0, 0, 20, 0, 0x81,
    0x82, 0, 0xb8, 0x0b, 0, 0, 1, 20, 6, 0, 2, 11, 12, 2, 21, 22]);
  packet[5] = packet.length;
  const data = Buffer.alloc(50);
  Buffer.from("3626b2758e66cf11a6d900aa0062ce6c", "hex").copy(data);
  data.writeBigUInt64LE(BigInt(data.length + packet.length), 16);
  data.writeBigUInt64LE(1n, 40);
  data[48] = 1; data[49] = 1;
  const bytes = Buffer.concat([header, data, packet]);
  const container = new AsfContainer({ fileSize: bytes.length,
    readRange: async (start, end) => bytes.subarray(start, end + 1) });
  assert.equal((await container.readMediaInfo()).durationSeconds, null);
  await container.readPacketIndex();
  const media = await container.readMediaInfo();
  assert.equal(media.startTimeSeconds, 0);
  assert.equal(Math.round(media.durationSeconds * 1000), 40);
});

test("ASF supplies declared streams, codec settings and duration excluding preroll", async () => {
  const bytes = fileOf();
  const container = await ContainerFactory.create({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });
  assert.ok(container instanceof AsfContainer);
  const tracks = await container.readTracks();
  assert.deepEqual(tracks.map(track => [track.type, track.trackNumber, track.codecId]), [["video", 1, "WMV3"], ["audio", 2, "wmav2"]]);
  assert.equal(tracks[0].width, 1280); assert.equal(tracks[0].height, 720);
  assert.equal(tracks[0].codecPrivateB64, "AQIDBA==");
  assert.equal(tracks[1].samplingFrequency, 48000);
  const info = await container.readMediaInfo();
  assert.equal(info.durationSeconds, 120);
  assert.equal(info.packetLength, 2048);
});

test("ASF resumes incomplete header reads without caching absent tracks", async () => {
  const bytes = fileOf();
  let available = 134;
  const container = new AsfContainer({ readRange: async (a, b) => b < available ? bytes.subarray(a, b + 1) : null, fileSize: bytes.length });
  await assert.rejects(container.readTracks(), isUnavailable);
  available = bytes.length;
  assert.equal((await container.readTracks()).length, 2);
});

test("ASF extended declarations supply cadence, language and bounded payload extensions", async () => {
  const language = Buffer.from("en-US\0", "utf16le");
  const list = Buffer.concat([Buffer.from([1, 0, language.length]), language]);
  const name = Buffer.from("Main picture\0", "utf16le");
  const properties = Buffer.alloc(64);
  properties.writeUInt16LE(1, 48);
  properties.writeBigUInt64LE(400000n, 52);
  properties.writeUInt16LE(1, 60);
  properties.writeUInt16LE(1, 62);
  const nameHeader = Buffer.alloc(4);
  nameHeader.writeUInt16LE(name.length, 2);
  const extension = Buffer.alloc(22);
  extension[0] = 0x54;
  extension.writeUInt16LE(2, 16);
  const extended = Buffer.concat([properties, nameHeader, name, extension]);
  const bytes = fileOf([object("7c4346a9efe0fc4bb229393ede415c85", list), object("cba5e61472c632438399a96952065b5a", extended)]);
  const container = new AsfContainer({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });
  const [track] = await container.readTracks();
  assert.equal(track.fps, 25);
  assert.equal(track.averageFrameDurationSeconds, 0.04);
  assert.equal(track.defaultDurationSeconds, undefined, "an average is not an individual packet duration");
  assert.equal(track.languageBcp47, "en-US");
  assert.equal(track.name, "Main picture");
  assert.equal(track.payloadExtensions[0].size, 2);
  extension.writeUInt32LE(1, 18);
  const invalid = fileOf([object("cba5e61472c632438399a96952065b5a", Buffer.concat([properties, nameHeader, name, extension]))]);
  const malformed = new AsfContainer({ readRange: async (a, b) => invalid.subarray(a, b + 1), fileSize: invalid.length });
  await assert.rejects(malformed.readTracks(), /extension information exceeds/);
});

test("ASF rejects an object extending beyond its declared header", async () => {
  const bytes = fileOf();
  bytes.writeBigUInt64LE(BigInt(bytes.length), 46);
  const container = new AsfContainer({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });
  await assert.rejects(container.readTracks(), /exceeds its header/);
});

// torrent-tv/meta#588, OpenSpec change `stated-index-entries`: one read of an interval's window is at most a portion,
// whatever packet length the file states, and the interval's input is the same at every portion.

const PACKET = 700;
/** Half of a picture: long enough that the fields after it lie past a portion of `SHORT` bytes. */
const FRAGMENT = 400;
/** A portion shorter than a packet. */
const SHORT = 256;
const FILM_PACKETS = 300;
/** Where the fields of a packet of the film stand: its picture's fragment, then its sound's payload and the size of its second frame. */
const PICTURE_AT = 14 + 17, SOUND_AT = PICTURE_AT + FRAGMENT, LAST_FIELD_AT = SOUND_AT + 10 + 61;

/**
 * Thirty seconds in 300 packets of 700 bytes, one sent every 100 ms and its payloads presented a preroll of 3 s later:
 * half a picture (a picture every 200 ms, a keyframe every 2 s), two sound frames of 50 ms in one compressed payload, padding.
 * `packets` is how many the Data Object says it has.
 */
function film({ streaming = false, packets = FILM_PACKETS } = {}) {
  const header = fileOf([], { packetLength: PACKET, seconds: 33, streaming });
  const data = Buffer.alloc(50 + FILM_PACKETS * PACKET);
  Buffer.from("3626b2758e66cf11a6d900aa0062ce6c", "hex").copy(data);
  data.writeBigUInt64LE(BigInt(data.length), 16);
  data.writeBigUInt64LE(BigInt(packets), 40);
  for (let number = 0; number < FILM_PACKETS; number++) {
    const packet = data.subarray(50 + number * PACKET, 50 + (number + 1) * PACKET);
    const picture = number >> 1, presented = 3000 + number * 100;
    packet.set([0x82, 0, 0, 0x11, 0x5d]);
    packet.writeUInt16LE(PACKET - (LAST_FIELD_AT + 61), 5);
    packet.writeUInt32LE(number * 100, 7);
    packet[13] = 0x82;
    packet.set([(picture % 10 ? 0 : 0x80) | 1, picture & 255], 14);
    packet.writeUInt32LE((number & 1) * FRAGMENT, 16);
    packet[20] = 8;
    packet.writeUInt32LE(2 * FRAGMENT, 21);
    packet.writeUInt32LE(3000 + picture * 200, 25);
    packet.writeUInt16LE(FRAGMENT, 29);
    packet.set([0x82, number & 255], SOUND_AT);
    packet.writeUInt32LE(presented, SOUND_AT + 2);
    packet.set([1, 50], SOUND_AT + 6);
    packet.writeUInt16LE(122, SOUND_AT + 8);
    packet[SOUND_AT + 10] = 60;
    packet[LAST_FIELD_AT] = 60;
  }
  // An object after the Data Object, longer than a packet.
  return { bytes: Buffer.concat([header, data, Buffer.alloc(2 * PACKET)]), packetsAt: header.length + 50 };
}

/**
 * The film opened with a portion, with what a segment of an interval reads and the reads made for it.
 *
 * @param {{ bytes: Buffer, packetsAt: number }} source
 * @param {number | undefined} portionBytes
 * @param {[number, number] | null} [missing] - Bytes that are not held, the last included.
 */
async function opened({ bytes, packetsAt }, portionBytes, missing = null) {
  let reads = [];
  const container = new AsfContainer({ fileSize: bytes.length, portionBytes, readRange: async (start, end) => {
    if (start >= packetsAt) reads.push([start - packetsAt, end - start + 1]);
    return missing && start <= missing[1] && end >= missing[0] ? null : bytes.subarray(start, end + 1);
  } });
  const tracks = await container.readTracks();
  await container.readMediaInfo();
  return {
    async inputOf(interval) {
      reads = [];
      const index = await container.readPacketIndex(interval ?? undefined);
      return { index, reads, input: over => new SegmentInputs({ index, tracks }).forInterval(over ?? interval) };
    }
  };
}

const MIDDLE = { from: 12, to: 14 };
/** A packet inside the window of `MIDDLE`, not one the search for its first packet reads. */
const INSIDE = 130;

for (const portion of [SHORT, PACKET - 1]) {
  test(`an ASF packet longer than a portion of ${portion} bytes is read a portion at a time`, async () => {
    const { reads } = await (await opened(film(), portion)).inputOf(MIDDLE);
    assert.equal(Math.max(...reads.map(([, length]) => length)), portion);
  });
}

test("the payloads of an ASF packet longer than a portion are passed over", async () => {
  const { reads } = await (await opened(film(), SHORT)).inputOf(MIDDLE);
  assert.ok(reads.some(([, length]) => length === SHORT), "no portion was read");
  const inPicture = reads.filter(([start]) => start % PACKET >= PICTURE_AT && start % PACKET < SOUND_AT);
  assert.deepEqual(inPicture, [], "a read begins inside a picture");
});

for (const [portion, whole] of [[PACKET, 1], [PACKET + 1, 1], [3 * PACKET, 3], [3.5 * PACKET, 3]]) {
  test(`one read of an ASF window takes ${whole} whole packets of 700 bytes where a portion is ${portion}`, async () => {
    const { reads } = await (await opened(film(), portion)).inputOf(MIDDLE);
    // The search for the window's first packet reads fields, of 4 bytes at most.
    const loads = reads.filter(([, length]) => length > 4);
    assert.ok(loads.length > 1);
    assert.deepEqual([...new Set(loads.map(([, length]) => length))], [whole * PACKET]);
    assert.equal(loads[0][0] % PACKET, 0, "a read begins inside a packet");
    assert.ok(loads.every(([start], at) => at === 0 || start === loads[at - 1][0] + whole * PACKET), "a packet is read twice or passed over");
  });
}

for (const portion of [undefined, 100 * PACKET]) {
  test(`one read of an ASF window takes at most 64 packets where a portion is ${portion ?? "not stated"}`, async () => {
    const { reads } = await (await opened(film(), portion)).inputOf(MIDDLE);
    assert.equal(Math.max(...reads.map(([, length]) => length)), 64 * PACKET);
  });
}

test("an ASF interval has the input of the whole walk at every portion", async () => {
  const source = film();
  const whole = await (await opened(source, undefined)).inputOf(null);
  for (const portion of [undefined, 1, 64, SHORT, PACKET - 1, PACKET, PACKET + 1, 3.5 * PACKET, 100 * PACKET]) {
    const container = await opened(source, portion);
    for (const interval of [{ from: 0, to: 2 }, { from: 5.5, to: 8 }, MIDDLE, { from: 27, to: 29.5 }]) {
      const { index, reads, input } = await container.inputOf(interval);
      assert.notEqual(index, whole.index);
      assert.equal(input().kind, "result");
      assert.ok(reads.every(([start, length]) => start + length <= FILM_PACKETS * PACKET), "a read goes past the packets");
      assert.deepEqual(input(), whole.input(interval), `${interval.from} s at a portion of ${portion}`);
    }
  }
});

for (const [what, from] of [["none of whose bytes is held", 0], ["whose bytes are held up to its sound", SOUND_AT]]) {
  test(`an ASF packet ${what} is said missing with the rest of the window, the same at every portion`, async () => {
    const source = film();
    const at = source.packetsAt + INSIDE * PACKET;
    const missingAt = async portion => {
      const container = await opened(source, portion, [at + from, at + PACKET - 1]);
      try { await container.inputOf(MIDDLE); } catch (error) {
        if (!isUnavailable(error)) throw error;
        return [error.start, error.end];
      }
      return null;
    };
    const today = await missingAt(undefined);
    assert.equal(today?.[0], at);
    assert.ok(today[1] >= at + PACKET, "the rest of the window is not said");
    for (const portion of [SHORT, PACKET, 3.5 * PACKET]) assert.deepEqual(await missingAt(portion), today, `a portion of ${portion}`);
  });
}

test("a field of an ASF packet longer than a portion is read by itself where the portion that begins at it is not held", async () => {
  const source = film();
  const at = source.packetsAt + INSIDE * PACKET;
  const whole = await (await opened(source, undefined)).inputOf(null);
  // Only the last sound frame's own bytes are not held: every field of the packet is.
  const { input } = await (await opened(source, SHORT, [at + LAST_FIELD_AT + 1, at + LAST_FIELD_AT + 60])).inputOf(MIDDLE);
  assert.deepEqual(input(), whole.input(MIDDLE));
});

/** What the first read of the window finds once the request is cancelled while it is under way. */
const AFTER_CANCEL = {
  "the bytes arrive": bytes => bytes,
  "the bytes are not held": () => null,
  "the read fails": () => { throw new Error("The store is closed."); }
};

for (const [form, portion] of [["shorter", 3 * PACKET], ["longer", SHORT]]) {
  for (const [what, answer] of Object.entries(AFTER_CANCEL)) {
    test(`an ASF interval cancelled during a read of packets ${form} than a portion ends without an error or a further read where ${what}`, async () => {
      const { bytes, packetsAt } = film();
      let current = true, further = 0;
      const container = new AsfContainer({ fileSize: bytes.length, portionBytes: portion, readRange: async (start, end) => {
        if (!current) further++;
        const wanted = bytes.subarray(start, end + 1);
        // The search for the window's first packet reads fields, of 4 bytes at most.
        if (!current || start < packetsAt || wanted.length <= 4) return wanted;
        current = false;
        return answer(wanted);
      } });
      await container.readMediaInfo();
      assert.equal(await container.readPacketIndex(MIDDLE, { isCurrent: () => current }), null);
      assert.equal(current, false, "the window was not read");
      assert.equal(further, 0, "a read was made for a cancelled request");
    });
  }
}

for (const portion of [PACKET, 3 * PACKET]) {
  test(`an ASF packet no longer than a portion of ${portion} bytes is said missing where only the end of a payload is not held`, async () => {
    const source = film();
    const at = source.packetsAt + INSIDE * PACKET;
    const container = await opened(source, portion, [at + LAST_FIELD_AT + 1, at + LAST_FIELD_AT + 60]);
    await assert.rejects(container.inputOf(MIDDLE), error => isUnavailable(error) && error.start === at);
  });
}

for (const [what, before] of [["the first read of a window", 0], ["the read made after one that is not held", 1]]) {
  test(`a fault in ${what} of an ASF is thrown as it is, and nothing is read after it`, async () => {
    const { bytes, packetsAt } = film();
    let reads = 0;
    const container = new AsfContainer({ fileSize: bytes.length, portionBytes: 3 * PACKET, readRange: async (start, end) => {
      if (start < packetsAt || (!reads && end - start < 4)) return bytes.subarray(start, end + 1);
      if (reads++ < before) return null;
      throw new Error("The store is closed.");
    } });
    await container.readMediaInfo();
    await assert.rejects(container.readPacketIndex(MIDDLE), /The store is closed/);
    assert.equal(reads, before + 1);
  });
}

/** The fields of a sound payload of the film: two frames of 60 bytes, 50 ms each. */
function soundPayload(number) {
  const payload = Buffer.alloc(10 + 2 * 61);
  payload.set([0x82, number & 255]);
  payload.writeUInt32LE(3000 + number * 100, 2);
  payload.set([1, 50], 6);
  payload.writeUInt16LE(2 * 61, 8);
  payload[10] = payload[71] = 60;
  return payload;
}

/**
 * The film with packet `number` (even) and the one after it stored as one packet that states twice the fixed length: a
 * whole picture of 800 bytes and the sound of both, the sound's fields past the fixed length where `pictureFirst`.
 */
function filmWithLongPacket(number, { pictureFirst, streaming }) {
  const source = film({ streaming, packets: FILM_PACKETS - 1 });
  const picture = Buffer.alloc(17 + 2 * FRAGMENT);
  picture.set([((number >> 1) % 10 ? 0 : 0x80) | 1, (number >> 1) & 255]);
  picture[6] = 8;
  picture.writeUInt32LE(2 * FRAGMENT, 7);
  picture.writeUInt32LE(3000 + number * 100, 11);
  picture.writeUInt16LE(2 * FRAGMENT, 15);
  const sound = Buffer.concat([soundPayload(number), soundPayload(number + 1)]);
  const header = Buffer.alloc(16);
  // As the film's packets, with the packet's length stated in two bytes.
  header.set([0x82, 0, 0, 0x51, 0x5d]);
  header.writeUInt16LE(2 * PACKET, 5);
  header.writeUInt16LE(2 * PACKET - header.length - picture.length - sound.length, 7);
  header.writeUInt32LE(number * 100, 9);
  header[15] = 0x83;
  const at = source.packetsAt + number * PACKET;
  source.bytes.fill(0, at, at + 2 * PACKET);
  Buffer.concat([header, ...(pictureFirst ? [picture, sound] : [sound, picture])]).copy(source.bytes, at);
  return source;
}

/** The input of an interval of a film of which nothing but the header is held, each range said missing delivered and the interval asked again. */
async function inputByDeliveries({ bytes, packetsAt }, portionBytes, interval) {
  const held = new Uint8Array(bytes.length).fill(1, 0, packetsAt);
  let stopped = null;
  const container = new AsfContainer({ fileSize: bytes.length, portionBytes, readRange: async (start, end) => {
    if (held.subarray(start, end + 1).every(Boolean)) return bytes.subarray(start, end + 1);
    stopped = [start, end];
    return null;
  } });
  for (;;) {
    try {
      await container.readMediaInfo();
      const index = await container.readPacketIndex(interval);
      return new SegmentInputs({ index, tracks: await container.readTracks() }).forInterval(interval);
    } catch (error) {
      if (!isUnavailable(error)) throw error;
      // Holding the bytes the read stopped at, each delivery adds some, so the asking ends.
      assert.ok(error.start <= stopped[0] && error.end >= stopped[1],
        `bytes ${error.start}-${error.end} are said missing where ${stopped[0]}-${stopped[1]} were needed`);
      held.fill(1, error.start, error.end + 1);
    }
  }
}

/** The film's start: no search for the window's first packet has asked for the window before it is read. */
const START = { from: 0, to: 2 };
const LAST = { from: 27, to: 29.5 };
for (const [what, interval, build] of [
  ["packets of the fixed length", START, () => film()],
  ["packets of the fixed length and no stated duration", START, () => film({ streaming: true })],
  ["a field past the fixed length", START, () => filmWithLongPacket(10, { pictureFirst: true })],
  ["a field past the fixed length and no stated duration", START, () => filmWithLongPacket(10, { pictureFirst: true, streaming: true })],
  ["a field past the fixed length in its last packet", LAST, () => filmWithLongPacket(FILM_PACKETS - 2, { pictureFirst: true })],
  ["a payload alone past the fixed length and no stated duration", START, () => filmWithLongPacket(10, { pictureFirst: false, streaming: true })]
]) {
  for (const portion of [undefined, 3 * PACKET, SHORT]) {
    test(`an ASF interval with ${what} is read from the ranges said missing alone, a portion ${portion ? `of ${portion} bytes` : "not stated"}`, async () => {
      const source = build();
      const { input } = await (await opened(source, undefined)).inputOf(interval);
      assert.equal(input().kind, "result");
      assert.deepEqual(await inputByDeliveries(source, portion, interval), input());
    });
  }
}

for (const [what, interval, number, streaming, through] of [
  ["that states no duration is said missing alone", START, 10, true, 11],
  ["is said missing through the last packet and no further where the rest of the window reaches it", LAST, 290, false, FILM_PACKETS]
]) {
  for (const portion of [3 * PACKET, SHORT]) {
    test(`a packet not held of an ASF ${what}, a portion of ${portion} bytes`, async () => {
      const source = film({ streaming });
      const at = source.packetsAt + number * PACKET;
      const container = await opened(source, portion, [at, at + PACKET - 1]);
      await assert.rejects(container.inputOf(interval), error => {
        assert.ok(isUnavailable(error), error.message);
        assert.deepEqual([error.start, error.end], [at, source.packetsAt + through * PACKET - 1]);
        return true;
      });
    });
  }
}

// torrent-tv/meta#503: the segments of an ASF film lack different bytes, so one pass of the download map names those of each.

const MAP_PIECE = 16 * 1024;

/** The download map of an ASF film of which only what opening it reads is held, as a viewer at its start orders it. */
async function mappedWithoutLaterPackets() {
  const { bytes } = film();
  const seconds = 30, each = 4;
  let heldBelow = bytes.length, furthest = 0;
  const readHeld = async (start, end) => {
    furthest = Math.max(furthest, end);
    return end < heldBelow ? bytes.subarray(start, end + 1) : null;
  };
  const containers = new ContainerOrchestrator();
  // What opening the file reads: the header and the first picture. No packet after those is held.
  const opening = { sourceKey: "asf", fileIndex: 0, fileSize: bytes.length, portionBytes: MAP_PIECE, readRange: readHeld };
  assert.equal((await containers.inspect(opening, "tracks")).kind, "result");
  assert.equal((await containers.inspect(opening, "media-info")).kind, "result");
  heldBelow = furthest + 1;
  assert.ok(heldBelow < bytes.length / 10, "only the start of the film is held");

  const published = [], passes = [];
  const reads = new MediaReadRequests({ read: (params, statement) => containers.inspect(params, statement),
    failed: (_params, _statement, error) => { throw error; } });
  const params = new MediaReadParams({
    /* test-double: {"collaborator":"the torrent store: heldFile and the probes that read through it","reason":"unsafe-external","evidence":"the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"bytes that are not held are answered null and make the read need their range"} */
    heldFile: () => ({ length: bytes.length, name: "film.wmv", offset: 0, portionBytes: MAP_PIECE, noteVideo() {}, readHeld }),
    packetMemory: () => undefined, readProbe: async () => null, probePackets: async () => null, baseUrl: () => "http://127.0.0.1:9", observeWait() {},
    reads, learnKeyframes() {}, formatOf: () => "asf", logger: recordingLogger(),
    maps: { epoch: (...a) => maps.epoch(...a), wantsInterval: (...a) => maps.wantsInterval(...a), metadata: entry => maps.metadata(entry),
      withdrawMetadata: (...a) => maps.withdrawMetadata(...a), refresh: (...a) => maps.refresh(...a) }
  });
  const timeline = new Timeline({ boundaries: Array.from({ length: Math.ceil(seconds / each) + 1 }, (_, at) => Math.min(seconds, at * each)),
    cutGrid: "uniform" });
  const played = [{ outputKey: "asf:picture", timeline, choices: [{ type: "video", index: 0, mode: "transcode" }], revision: 0,
    sizes: () => new Map(), encodeSpeed: null, linkMbps: null, target: null }];
  const resolution = new PlaybackResolution({
    paramsFor: request => params.paramsFor(request), sourceRanges: new SegmentSourceRanges({ orchestrator: containers }), segmentReading,
    playedOutputsOf: () => played, pieceLengthOf: () => MAP_PIECE, noteSegmentInput() {}, refresh: (...a) => maps.refresh(...a),
    observeWait: (_source, _event, fields) => { if (fields.process === "P4.1" && fields.phase === "end") passes.at(-1)?.push(fields); },
    logger: recordingLogger()
  });
  /* test-double: {"collaborator":"the torrent thread that is told the map","reason":"unsafe-external","evidence":"the real thread runs a torrent client, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"a map is acknowledged as applied, as the thread answers"} */
  const maps = new DownloadMaps({ publish: map => { published.push(map); return { appliedMs: 0 }; },
    resolvePlayback: map => { passes.push([]); return resolution.resolve(map); }, logger: recordingLogger() });
  const order = mapForViewer({ atSeconds: 0, durationSeconds: seconds, allowanceSeconds: 4, playing: true, viewerCount: 1, pauseSeconds: 0,
    urgentReady: true });
  await maps.playback({ sourceKey: "asf", fileIndex: 0, durationSeconds: seconds, zones: runsOf(order) });
  await settle(20);
  /** The same film's reads with all of it held, for an owner of its own. */
  const withAllHeld = async read => {
    const heldNow = heldBelow;
    heldBelow = bytes.length;
    try { return await read(); } finally { heldBelow = heldNow; }
  };
  return { published, passes, order, opening, timeline, seconds, each, withAllHeld };
}

test("one pass of the download map names the missing bytes of every segment of an ASF film none of whose later packets are held",
  { timeout: 30_000 }, async () => {
    const { published, passes, opening, timeline, seconds, each, withAllHeld } = await mappedWithoutLaterPackets();
    const segments = Array.from({ length: Math.ceil(seconds / each) }, (_, at) => at);
    assert.deepEqual(passes[0].map(pass => [pass.segment, pass.outcome]).sort(([a], [b]) => a - b),
      segments.map(segment => [segment, "source-packets-needs-ranges"]));
    // What each segment lacks is said by a container of its own over the same held bytes.
    const named = published.at(-1).zones.filter(zone => zone.requestId !== undefined).flatMap(zone => rangesOfZone(zone));
    const distinct = new Set();
    const alone = new ContainerOrchestrator();
    const { value: info } = await withAllHeld(async () => {
      await alone.inspect(opening, "tracks");
      return alone.inspect(opening, "media-info");
    });
    for (const segment of segments) {
      const source = timeline.sourceInterval(segment, segment, info.startTimeSeconds);
      const answer = await alone.inspect({ ...opening, packetInterval: { ...source, trackIds: [1] } }, "packets");
      assert.equal(answer.kind, "needs-ranges");
      distinct.add(JSON.stringify(answer.ranges));
      for (const [start, end] of answer.ranges) {
        assert.ok(named.some(([from, to]) => from <= start && to >= end), `segment ${segment}: bytes ${start}-${end} are in the map`);
      }
    }
    assert.ok(distinct.size > 1, "the segments lack different bytes");
  });

test("bytes of the film that a segment ahead lacks keep that segment's own priority, not the first asker's",
  { timeout: 30_000 }, async () => {
    const { published, order, seconds, each } = await mappedWithoutLaterPackets();
    const asked = published.at(-1).zones.filter(zone => zone.requestId !== undefined).map(zone => zone.priority);
    const last = order.at((Math.ceil(seconds / each) - 1) * each).priority;
    assert.ok(last < order.at(each).priority, "the last segment is ordered after the first one ahead");
    assert.equal(Math.min(...asked), last);
  });
