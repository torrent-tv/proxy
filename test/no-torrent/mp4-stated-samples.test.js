/**
 * @file The work and the memory of reading an MP4's samples follow the bytes that state them, not the number they state
 * (torrent-tv/meta#588, OpenSpec change `stated-samples`): the packet index, fragments, keyframe times and the packets of an
 * interval.
 *
 * The files are built byte by byte (`helpers/mp4-samples.js`) and most of their bytes are never written, so a stated count
 * costs nothing to build. Index memory is limited where a count could ask for all there is. No torrent boundary is imported.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { SampleRuns } from "../../services/media/container/SampleRuns.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { box, u32 } from "./helpers/mp4-file.js";
import { countedMemory, fragmentedFile, movieHead, numbersFrom, sparseFile, upTo } from "./helpers/mp4-samples.js";
import { assertProportional } from "./helpers/packet-growth.js";

/** Where the media of a file begin: past any head built here. */
const MEDIA = 2 ** 20;
const SOUND = { id: 1, kind: "audio", timescale: 48000 };
const PICTURE = { id: 1, kind: "video", timescale: 1000 };
const MEBIBYTE = 2 ** 20;

/** The blocks of a table of runs: 48 bytes a run, a first block of 4 KiB, each twice the one before up to 64 KiB. */
function blocksOf(runs) {
  let bytes = 0;
  for (let block = 4096, left = runs; left > 0; block = Math.min(65536, block * 2)) {
    bytes += block;
    left -= Math.floor(block / 48);
  }
  return bytes;
}

function containerOf(file, packetMemory = undefined) {
  return new Mp4Container({ readRange: file.readRange, fileSize: file.fileSize, packetMemory });
}

/** A container over a movie with sample tables, its track table read and at most `room` more bytes of memory to give. */
async function tablesRead(track, fileSize, room = MEBIBYTE) {
  const memory = countedMemory(), { owner, port } = memory;
  const container = containerOf(sparseFile([[0, movieHead([track])]], fileSize), port);
  await container.readTracks();
  owner.allow(memory.held + room);
  return { container, memory, owner, before: memory.held };
}

/** The same over a fragmented movie of one track. */
async function fragmentsRead(track, defaults, fragments, room = MEBIBYTE) {
  const { pieces, fileSize, moofBytes } = fragmentedFile(movieHead([track], [{ id: track.id, ...defaults }]), fragments);
  const memory = countedMemory(), { owner, port } = memory;
  const container = containerOf(sparseFile(pieces, fileSize), port);
  await container.readTracks();
  owner.allow(memory.held + room);
  return { container, memory, owner, before: memory.held, moofBytes, fileSize };
}

// ---------------------------------------------------------------------------------------------------------------
// The memory of the packet index
// ---------------------------------------------------------------------------------------------------------------

const MANY = 10_000_000;

test("ten million samples of one size in one chunk are indexed in the memory of one entry", async () => {
  const { container, memory, owner, before } = await tablesRead({ ...SOUND, times: [[MANY, 1]], size: 4, perChunk: [[1, MANY]], chunks: [MEDIA] },
    MEDIA + 4 * MANY);
  const packetsBefore = owner.packetBytes();
  const index = await container.readPacketIndex();
  assert.equal(memory.peak - before, blocksOf(1));
  assert.equal(memory.held - before, index.allocatedBytes());
  assert.equal(index.frameCountOf(1), MANY);
  // 100 s is sample 4,800,000 at 48,000 a second; a soundtrack gets one packet past its interval.
  const { packets, ranges } = index.inputFor({ trackId: 1, from: 100, to: 100.001 });
  assert.deepEqual([...packets].map(packet => packet.pts), upTo(49).map(at => (4_800_000 + at) / 48000));
  assert.deepEqual(ranges.at(-1), [MEDIA + 19_200_000, MEDIA + 19_200_000 + 49 * 4 - 1]);
  assert.equal(owner.packetBytes() - packetsBefore, 4096, "one block of packet bytes has an actual owner");
});

test("pictures with one composition offset are indexed in the memory of one entry, and their keyframes are the sync samples",
  async () => {
    const { container, memory, before } = await tablesRead({ ...PICTURE, times: [[MANY, 40]], offsets: { runs: [[MANY, 80]] },
      sync: [1, 5_000_000, MANY], size: 3, perChunk: [[1, MANY]], chunks: [MEDIA] }, MEDIA + 3 * MANY);
    const index = await container.readPacketIndex();
    assert.equal(memory.peak - before, blocksOf(1));
    assert.deepEqual(index.keyframesOf(1), [0.08, (4_999_999 * 40 + 80) / 1000, ((MANY - 1) * 40 + 80) / 1000]);
    assert.deepEqual(index.boundsOf(1), { start: 0.08, end: ((MANY - 1) * 40 + 80) / 1000 + 0.04 });
  });

test("ten million samples in 2000 chunks are indexed in the memory of the chunks", async () => {
  const { container, memory, before } = await tablesRead({ ...SOUND, times: [[MANY, 1]], size: 4, perChunk: [[1, MANY / 2000]],
    chunks: upTo(2000).map(chunk => MEDIA + chunk * 30_000) }, MEDIA + 2000 * 30_000);
  const index = await container.readPacketIndex();
  // At most one run for each entry of the time table and of the chunks, and one more.
  assert.ok(memory.peak - before <= blocksOf(2002), `${memory.peak - before} bytes`);
  assert.equal(index.frameCountOf(1), MANY);
});

test("the memory of a table is asked for once, for its entries or for its samples when those are fewer", async () => {
  // 100 samples: by the times, the offsets, the chunks and the sync samples at most 100 runs, or at most 48.
  const each = upTo(100);
  for (const [changes, runs] of [
    [{ times: each.map(at => [1, at]), sync: each.map(at => at + 1), perChunk: [[1, 1]], chunks: each.map(at => MEDIA + at * 9) }, 100],
    [{ times: [[100, 40]], offsets: { runs: upTo(50).map(at => [2, at]) }, sync: upTo(50).map(at => at * 2 + 1), perChunk: [[1, 1]],
      chunks: each.map(at => MEDIA + at * 9) }, 100],
    [{ times: upTo(90).map(at => [at ? 1 : 11, at]), perChunk: [[1, 100]], chunks: [MEDIA] }, 90],
    [{ times: [[100, 40]], offsets: { runs: upTo(90).map(at => [at ? 1 : 11, at]) }, perChunk: [[1, 100]], chunks: [MEDIA] }, 90],
    [{ times: [[100, 40]], sync: upTo(90).map(at => at + 5), perChunk: [[1, 100]], chunks: [MEDIA] }, 90]
  ]) {
    const { container, memory, before } = await tablesRead({ ...PICTURE, size: 3, ...changes }, MEDIA + 1000);
    const asked = memory.asked.length;
    const index = await container.readPacketIndex();
    assert.deepEqual(memory.asked.slice(asked), [blocksOf(runs)]);
    assert.equal(memory.held - before, index.allocatedBytes());
  }
});

test("a fragment run of ten million samples with the defaults takes the memory of one entry", async () => {
  const { container, memory, owner, before, moofBytes } = await fragmentsRead(SOUND, { duration: 1, size: 4 },
    [{ bytes: 4 * MANY, tracks: first => [{ id: 1, runs: [{ address: first, count: MANY }] }] }]);
  const packetsBefore = owner.packetBytes();
  const index = await container.readPacketIndex();
  assert.equal(memory.peak - before, moofBytes + blocksOf(1));
  assert.equal(memory.held - before, blocksOf(1), "the fragment's own bytes are given back");
  assert.equal(index.frameCountOf(1), MANY);
  assert.equal(owner.packetBytes() - packetsBefore, 4096, "only the retained packet block counts as packet memory");
});

test("a hundred fragment runs of a hundred thousand samples each take the memory of a hundred entries", async () => {
  const { container, memory, before, moofBytes } = await fragmentsRead(SOUND, { duration: 1, size: 4 },
    [{ bytes: 4 * MANY, tracks: first => [{ id: 1, runs: upTo(100).map(() => ({ address: first, count: 100_000 })) }] }]);
  const index = await container.readPacketIndex();
  assert.equal(memory.peak - before, moofBytes + blocksOf(100));
  assert.equal(index.frameCountOf(1), MANY);
});

test("the rate of a picture whose first fragment run states ten million samples is read in the memory of one entry",
  async () => {
    const { pieces, fileSize } = fragmentedFile(movieHead([{ ...PICTURE, timescale: 24000 }], [{ id: 1, size: 3 }]),
      [{ bytes: 3 * MANY, tracks: first => [{ id: 1, duration: 1001, runs: [{ address: first, count: MANY }] }] }]);
    const [picture] = await containerOf(sparseFile(pieces, fileSize), countedMemory(65536).port).readTracks();
    // The sum of as many equal doubles differs from their product in the last bits.
    assert.ok(Math.abs(picture.fps - 24000 / 1001) < 1e-6, `rate ${picture.fps}`);
  });

test("the decoder dependencies of an MP3 soundtrack take memory only around the interval that asks for them", async () => {
  const count = 1_000_000, size = 417;
  // MPEG-1 Layer III, 128 kbit/s at 44,100 Hz without a checksum: 417 bytes, of which 381 hold sound. `main_data_begin` is 100.
  const frame = Buffer.alloc(size);
  frame.set([0xff, 0xfb, 0x90, 0x64, 100 >> 1, (100 & 1) << 7]);
  const { container, memory, before } = await tablesRead({ ...SOUND, codec: ".mp3", timescale: 44100, times: [[count, 1152]], size,
    perChunk: [[1, count]], chunks: [MEDIA] }, MEDIA + size * count);
  const index = await container.readPacketIndex();
  assert.equal(memory.held - before, blocksOf(1));
  const interval = { from: (524_388.5 * 1152) / 44100, to: (524_398.5 * 1152) / 44100, trackIds: [1] };
  await index.prepareAudioDependencies(interval, async (start, end) =>
    Buffer.from(upTo(end - start + 1).map(at => frame[(start - MEDIA + at) % size])));
  const taken = memory.held - before - blocksOf(1);
  assert.ok(taken > 0 && taken <= 1024 * 8, `one page of 1024 numbers: ${taken} bytes`);
  const played = [...index.inputFor({ trackId: 1, ...interval }).packets].filter(packet => packet.pts >= interval.from && packet.pts < interval.to);
  assert.deepEqual(played.map(packet => [packet.decodeFromIndex, packet.decodeDependencyUnknown]),
    upTo(10).map(at => [524_388 + at, undefined]), "each refers to the bytes of the frame before it");
});

/** An MPEG-1 Layer III frame: 128 kbit/s at 44,100 Hz without a checksum, 417 bytes of which 381 hold sound. */
const MP3_BYTES = 417, MP3_SOUND = 381;

/** The frame that refers to the `before` bytes of sound before its own (`main_data_begin`, nine bits). */
function mp3Frame(before) {
  const frame = Buffer.alloc(MP3_BYTES);
  frame.set([0xff, 0xfb, 0x90, 0x64, before >> 1, (before & 1) << 7]);
  return frame;
}

const mp3Track = changes => ({ ...SOUND, codec: ".mp3", timescale: 44100, size: MP3_BYTES, ...changes });

test("the decoder dependencies of an interval are those of its packets and of the one before, across runs of any length", async () => {
  let asked = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const within = numbersFrom(seed);
    const inChunk = upTo(within(1, 8)).map(() => within(1, 9)), count = inChunk.reduce((sum, samples) => sum + samples, 0);
    // The first frame has no sound before it to refer to.
    const before = upTo(count).map(at => within(0, Math.min(511, at * MP3_SOUND)));
    const media = Buffer.concat(before.map(mp3Frame)), durations = upTo(count).map(() => 1152 * within(0, 3));
    let first = 0;
    const chunks = inChunk.map(samples => { first += samples; return MEDIA + (first - samples) * MP3_BYTES; });
    // Half of the soundtracks are shown out of decode order.
    const shown = upTo(count).map(() => (seed % 2 ? 0 : within(0, 6000)));
    const { container } = await tablesRead(mp3Track({ times: durations.map(ticks => [1, ticks]), chunks, offsets: { runs: shown.map(offset => [1, offset]) },
      perChunk: inChunk.map((samples, chunk) => [chunk + 1, samples]) }), MEDIA + media.length);
    const index = await container.readPacketIndex();
    let ticks = 0;
    const samples = durations.map((lasts, at) => {
      ticks += lasts;
      const begins = (ticks - lasts + shown[at]) / 44100;
      return { begins, ends: begins + lasts / 44100 };
    });
    // Every third interval begins with a frame.
    const from = seed % 3 ? within(0, count * 20) / 1000 : samples[within(0, count - 1)].begins, to = from + within(1, 200) / 1000;
    await index.prepareAudioDependencies({ from, to, trackIds: [1] }, async (start, end) => media.subarray(start - MEDIA, end - MEDIA + 1));
    const reaches = sample => sample && (sample.begins >= from || sample.ends > from);
    // A frame is decoded after the one before it, so the one before an interval is prepared too.
    const expected = samples.map((sample, at) => sample.begins < to && (reaches(sample) || (samples[at + 1]?.ends > from))
      ? [at - Math.ceil(before[at] / MP3_SOUND), undefined] : [at, true]);
    const packets = index.inputFor({ trackId: 1, from: 0, to: 1e6, mode: "copy" }).packets;
    assert.deepEqual([...packets].map(packet => [packet.decodeFromIndex, packet.decodeDependencyUnknown]), expected, `soundtrack ${seed}`);
    asked += expected.filter(([, unknown]) => !unknown).length;
    const inside = expected.filter((_, at) => samples[at].begins < to && reaches(samples[at]));
    if (!inside.length) continue;
    // A transcoder is given what the packets from the first one played need, and the one before that.
    const { packets: given } = index.inputFor({ trackId: 1, from, to });
    const played = samples.findIndex(sample => sample.begins < to && sample.ends > from);
    const selected = [samples.findIndex(sample => sample.begins < to && reaches(sample)), samples.findLastIndex(sample => sample.begins < to && reaches(sample))];
    const givenFrom = played < 0 ? selected[0] : Math.min(selected[0], Math.max(0, played - 1));
    const needed = Math.min(...expected.slice(givenFrom, selected[1] + 1).map(([depends]) => depends));
    assert.equal(given.at(0).ranges[0][0], MEDIA + needed * MP3_BYTES, `soundtrack ${seed}: the first frame given`);
  }
  assert.ok(asked > 200, `${asked} dependencies`);
});

/** An MP3 chunk of `frames` frames stated `times` times: the index, and how often its media were read. */
async function repeatedMp3(times, frames = 10) {
  const { container } = await tablesRead(mp3Track({ times: [[frames * times, 1152]], perChunk: [[1, frames]], chunks: upTo(times).map(() => MEDIA) }),
    MEDIA + frames * times * MP3_BYTES);
  const index = await container.readPacketIndex(), frame = mp3Frame(0);
  let reads = 0;
  await index.prepareAudioDependencies({ from: 0, to: 1e6, trackIds: [1] }, async (start, end) => {
    reads++;
    return frame.subarray((start - MEDIA) % MP3_BYTES, (start - MEDIA) % MP3_BYTES + end - start + 1);
  });
  return { input: index.inputFor({ trackId: 1, from: 0, to: 1e6, mode: "copy" }), reads };
}

test("an MP3 interval with more packets than bytes is refused without a read for its decoder dependencies", async () => {
  // Ten frames are 4170 bytes, two are 834.
  for (const frames of [10, 2]) {
    const { input, reads } = await repeatedMp3(418, frames);
    assert.deepEqual([input.reason, reads], ["packets-exceed-their-bytes", 0]);
  }
});

test("an MP3 interval with as many packets as bytes has the decoder dependency of each", async () => {
  const { input } = await repeatedMp3(417);
  assert.equal(input.packetCount, 4170);
  assert.equal([...input.packets].some(packet => packet.decodeDependencyUnknown), false);
});

// ---------------------------------------------------------------------------------------------------------------
// Fragment runs refused before a sample is kept
// ---------------------------------------------------------------------------------------------------------------

/** The refusal of a fragmented soundtrack, and that nothing but the fragment's own bytes was asked for. */
async function refusedFragment(defaults, fragments, reason) {
  const { container, memory, before, moofBytes, fileSize } = await fragmentsRead(SOUND, defaults, fragments);
  const asked = memory.asked.length;
  let refusal = null;
  await assert.rejects(container.readPacketIndex(), error => { refusal = error; return reason.test(error.message); });
  assert.deepEqual(memory.asked.slice(asked), [moofBytes], "a sample was kept before the refusal");
  assert.equal(memory.held, before);
  return { message: refusal.message, fileSize };
}

for (const [what, held] of [["more", 900], ["fewer", 1100]]) {
  test(`a fragment run that states ${what} samples than its fields hold is refused with both numbers before one is kept`,
    async () => {
      const { message } = await refusedFragment({ duration: 1, size: 4 }, [{ bytes: 4400, tracks: first =>
        [{ id: 1, runs: [{ address: first, count: 1000, sizes: upTo(held).map(() => 4) }] }] }], /MP4 fragment sample/);
      assert.match(message, /\b1000\b/);
      // The other number is that of the samples held or that of their bytes.
      assert.match(message, new RegExp(`\\b(${held}|${held * 4})\\b`));
    });
}

test("a fragment run that ends past the file is refused before a sample is kept", async () => {
  const { message, fileSize } = await refusedFragment({ duration: 1, size: 4 },
    [{ bytes: 4000, tracks: first => [{ id: 1, runs: [{ address: first, count: 1001 }] }] }], /MP4 fragment sample/);
  assert.match(message, new RegExp(`\\b${fileSize}\\b`));
});

test("a fragment run whose clock leaves the safe integers is refused before a sample is kept", async () => {
  await refusedFragment({ duration: 1000, size: 4 }, [{ bytes: 4000, tracks: first =>
    [{ id: 1, time: Number.MAX_SAFE_INTEGER - 999_999, runs: [{ address: first, count: 1000 }] }] }], /MP4 fragment sample/);
});

test("a fragment run on the last byte of the file and the last safe tick is read", async () => {
  const { container } = await fragmentsRead(SOUND, { duration: 1000, size: 4 }, [{ bytes: 4000, tracks: first =>
    [{ id: 1, time: Number.MAX_SAFE_INTEGER - 1_000_000, runs: [{ address: first, count: 1000 }] }] }]);
  assert.equal((await container.readPacketIndex()).frameCountOf(1), 1000);
});

for (const [what, by] of [["begins one byte before", -1], ["ends one byte after", 1]]) {
  test(`a fragment run that ${what} its media data box is refused`, async () => {
    const { container } = await fragmentsRead(SOUND, { duration: 1, size: 4 }, [
      { bytes: 4000, tracks: first => [{ id: 1, runs: [{ address: first + by, count: 1000 }] }] },
      { bytes: 4000, tracks: first => [{ id: 1, runs: [{ address: first, count: 1000 }] }] }]);
    await assert.rejects(container.readPacketIndex(), /outside its media data boxes/);
  });
}

test("a fragment run without an address follows the samples of the run before it", async () => {
  let media = 0;
  const { container } = await fragmentsRead(SOUND, { duration: 48, size: 4 }, [{ bytes: 60, tracks: first => {
    media = first;
    return [{ id: 1, runs: [{ address: first, count: 10 }, { count: 5 }] }];
  } }]);
  const { packets } = (await container.readPacketIndex()).inputFor({ trackId: 1, from: 0, to: 1 });
  assert.deepEqual([...packets].map(packet => packet.ranges[0][0] - media), upTo(15).map(at => at * 4));
});

// ---------------------------------------------------------------------------------------------------------------
// Keyframe times
// ---------------------------------------------------------------------------------------------------------------

/** `n` entries of `n` samples each; the last sample of all is a keyframe. */
function squareTable(n, entries) {
  const one = [[n * n, 1]];
  const file = sparseFile([[0, movieHead([{ ...PICTURE, times: entries === "times" ? upTo(n).map(() => [n, 1]) : one,
    ...(entries === "offsets" ? { offsets: { runs: upTo(n).map(at => [n, at]) } } : {}),
    sync: [1, n * n], size: 3, perChunk: [[1, n * n]], chunks: [MEDIA] }])]], MEDIA + 3 * n * n);
  return { file, last: (n * n - 1 + (entries === "offsets" ? n - 1 : 0)) / 1000 };
}

for (const [name, entries] of [["time", "times"], ["composition", "offsets"]]) {
  test(`keyframe times are read in time proportional to the entries of the ${name} table`, { timeout: 60_000 }, async () => {
    await assertProportional(300, {
      build: n => squareTable(n, entries),
      work: async ({ file, last }) => assert.deepEqual(await Mp4Container.readKeyframeTimes(file.readRange, file.fileSize), [0, last])
    });
  });
}

test("an entry of the sync table that names sample 0 is no keyframe", async () => {
  const timesOf = async sync => {
    const file = sparseFile([[0, movieHead([{ ...PICTURE, times: [[5, 40]], offsets: { runs: [[5, 80]] }, sync, size: 3,
      perChunk: [[1, 5]], chunks: [MEDIA] }])]], MEDIA + 15);
    return Mp4Container.readKeyframeTimes(file.readRange, file.fileSize);
  };
  assert.deepEqual(await timesOf([0, 1, 4]), [0.08, 0.2]);
  assert.equal(await timesOf([0]), null);
});

test("keyframe times are ascending and stop at the last time entry that is both stated and held", async () => {
  const timesOf = async (times, sync, stated) => {
    const file = sparseFile([[0, movieHead([{ ...PICTURE, times, offsets: { runs: [[9, 80]] }, sync, stated, size: 3, perChunk: [[1, 5]],
      chunks: [MEDIA] }])]], MEDIA + 15);
    return Mp4Container.readKeyframeTimes(file.readRange, file.fileSize);
  };
  assert.deepEqual(await timesOf([[2, 40], [3, 20]], [4, 1, 5]), [0.08, 0.18, 0.2]);
  assert.deepEqual(await timesOf([[2, 40], [3, 20]], [1, 4], { stts: 1 }), [0.08]);
  // What follows the time table is the header of the next one.
  assert.deepEqual(await timesOf([[2, 40], [3, 20]], [1, 4, 7], { stts: 9 }), [0.08, 0.18]);
});

/**
 * The keyframe times of a picture whose `type` table is a box of `length` bytes after its header. The bytes cut off are a
 * box of their own, after it or, when the table is the `last` box of the `moov`, before the tables that followed it.
 */
async function timesOfShortTable(type, length, last) {
  const head = movieHead([{ ...PICTURE, times: [[2, 40], [3, 20]], offsets: { runs: [[2, 80], [3, 120]] }, sync: [1, 4], size: 3,
    perChunk: [[1, 5]], chunks: [MEDIA] }]);
  const at = head.indexOf(type) - 4, end = at + head.readUInt32BE(at), cut = at + 8 + length;
  head.writeUInt32BE(8 + length, at);
  head.writeUInt32BE(end - cut, cut);
  head.write("free", cut + 4, "latin1");
  const moved = last ? Buffer.concat([head.subarray(0, at), head.subarray(cut), head.subarray(at, cut)]) : head;
  return (await new Mp4Container(sparseFile([[0, moved]], MEDIA + 15)).parseKeyframeIndex())?.times ?? null;
}

for (const last of [false, true]) {
  const place = last ? "at the end of the movie's box" : "before other tables";
  // A table states its count in bytes 4 to 7 and its first entry in the eight after them; at 12 bytes it holds half an entry.
  test(`a composition table without a whole entry, ${place}, moves no keyframe`, async () => {
    for (const length of [0, 4, 7, 12]) assert.deepEqual(await timesOfShortTable("ctts", length, last), [0, 0.1], `${length} bytes`);
  });

  test(`a time table without a whole entry, ${place}, gives no keyframe times`, async () => {
    for (const length of [0, 4, 7, 12]) assert.equal(await timesOfShortTable("stts", length, last), null, `${length} bytes`);
  });
}

const KEYFRAMES = 100_000;
/** Eight bytes for each time. */
const TIMES_BYTES = KEYFRAMES * 8;
/** The list gives the thread back after each 64 KiB of it. */
const SLICES = Math.floor(TIMES_BYTES / 65536);

/** A fragmented picture of one run in which every sample is a keyframe, its packet index read. */
async function keyframeRun() {
  const file = fragmentedFile(movieHead([PICTURE], [{ id: 1, duration: 40, size: 3 }]),
    [{ bytes: 3 * KEYFRAMES, tracks: first => [{ id: 1, runs: [{ address: first, count: KEYFRAMES }] }] }]);
  return sparseFile(file.pieces, file.fileSize);
}

/** How many turns of the event loop pass while `work` runs. */
async function turnsDuring(work) {
  let turns = 0, running = true;
  const turn = () => { if (running) { turns++; setImmediate(turn); } };
  setImmediate(turn);
  try { return { value: await work().catch(error => error), turns }; }
  finally { running = false; }
}

test("the keyframe times of a long fragment run are admitted at once, and other work runs while they are built",
  async () => {
    const memory = countedMemory();
    const container = containerOf(await keyframeRun(), memory.port);
    await container.readPacketIndex();
    const asked = memory.asked.length;
    const { value, turns } = await turnsDuring(() => container.parseKeyframeIndex());
    assert.deepEqual(value.times, upTo(KEYFRAMES).map(at => (at * 40) / 1000));
    assert.deepEqual(memory.asked.slice(asked), [TIMES_BYTES]);
    assert.ok(turns >= SLICES, `${turns} turns of the event loop in ${SLICES} slices`);
    assert.deepEqual((await container.parseKeyframeIndex()).times, value.times);
    assert.equal(memory.asked.length, asked + 1, "the list is built once and kept");
  });

test("keyframe times without memory for all of them end before one is built, and are read once there is", async () => {
  const memory = countedMemory(), { owner, port } = memory;
  const container = containerOf(await keyframeRun(), port);
  await container.readPacketIndex();
  const before = memory.held;
  const asked = memory.asked.length, ownerBefore = owner.held(), packetsBefore = owner.packetBytes();
  owner.allow(before + TIMES_BYTES - 1);
  const { value, turns } = await turnsDuring(() => container.parseKeyframeIndex());
  assert.ok(value instanceof IndexMemoryUnavailable, `the read ended with ${value?.message ?? "the times"}`);
  assert.equal(value.bytes, TIMES_BYTES);
  assert.ok(turns <= 1, `${turns} turns of the event loop before the refusal`);
  assert.equal(memory.held, before);
  assert.equal(owner.held(), ownerBefore);
  owner.allow(before + TIMES_BYTES);
  assert.equal((await container.parseKeyframeIndex()).times.length, KEYFRAMES);
  assert.deepEqual(memory.asked.slice(asked), [TIMES_BYTES, TIMES_BYTES], "the refused and admitted attempts are both observed");
  assert.equal(owner.held() - ownerBefore, TIMES_BYTES, "the retained keyframe times have an actual owner");
  assert.equal(owner.packetBytes(), packetsBefore, "keyframe times are declarations, not packets");
});

test("a source forgotten while its keyframe times are built ends the read and leaves nothing admitted", async () => {
  const memory = new IndexMemory({});
  memory.allow(64 * MEBIBYTE);
  const container = containerOf(await keyframeRun(), memory.forFile("source", 0));
  await container.readPacketIndex();
  const reading = assert.rejects(container.parseKeyframeIndex(), /Metadata source was forgotten during its read/);
  await new Promise(resolve => setImmediate(resolve));
  memory.forget("source");
  await reading;
  assert.equal(memory.held(), 0);
  await assert.rejects(container.parseKeyframeIndex());
  assert.equal(memory.held(), 0);
});

test("the bounds and the number of keyframes of a track are found by asking for the times of its runs", async t => {
  const { container } = await tablesRead({ ...PICTURE, times: [[MANY, 40]], size: 3, perChunk: [[1, MANY / 10]],
    chunks: upTo(10).map(chunk => MEDIA + chunk * 4 * MANY) }, MEDIA + 41 * MANY);
  const index = await container.readPacketIndex();
  const asked = t.mock.method(SampleRuns.prototype, "ptsAt");
  assert.deepEqual(index.boundsOf(1), { start: 0, end: ((MANY - 1) * 40) / 1000 + 0.04 });
  assert.equal(index.keyframeCountOf(1), MANY);
  // Ten chunks, the first and the last sample of each.
  assert.ok(asked.mock.callCount() <= 20, `${asked.mock.callCount()} times asked for`);
});

// ---------------------------------------------------------------------------------------------------------------
// The packets of an interval
// ---------------------------------------------------------------------------------------------------------------

for (const [order, offsets] of [["in", null], ["out of", { runs: upTo(2500).flatMap(() => [[1, 80], [1, 0]]) }]]) {
  test(`an interval of a track of 5000 runs ${order} time order is found without a look at each`, async t => {
    const { container } = await tablesRead({ ...PICTURE, times: [[5000, 40]], offsets, sync: upTo(500).map(at => at * 10 + 1), size: 3, perChunk: [[1, 1]],
      chunks: upTo(5000).map(at => MEDIA + at * 9) }, MEDIA + 45_000);
    const index = await container.readPacketIndex();
    index.boundsOf(1);
    const asked = t.mock.method(SampleRuns.prototype, "ptsAt");
    assert.equal(index.inputFor({ trackId: 1, from: 1, to: 2 }).kind, "result");
    assert.ok(asked.mock.callCount() < 5000, `${asked.mock.callCount()} times asked for`);
  });
}

test("sound before the start of its edit is decoded and not played, and that of a codec with a delay of its own is left to the decoder", async () => {
  const firstOf = async changes => {
    // The edit begins 312 ticks into the media and 0.1 s into the movie.
    const { container } = await tablesRead({ ...SOUND, times: [[5, 960]], size: 4, perChunk: [[1, 5]], chunks: [MEDIA],
      edits: [[100, 0xffffffff], [1000, 312]], ...changes }, MEDIA + 20);
    const [first, second] = (await container.readPacketIndex()).inputFor({ trackId: 1, from: 0, to: 1 }).packets;
    assert.equal(second.discardPaddingSeconds, undefined);
    return first;
  };
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} is not ${expected}`);
  near((await firstOf({})).discardPaddingSeconds, -312 / 48000);
  // Version 0, two channels, 312 samples of delay, 48000 Hz, no gain, one stream.
  const opus = await firstOf({ codec: "Opus", decoder: box("dOps", Buffer.from([0, 2, 312 >> 8, 312 & 255]), u32(48000), Buffer.alloc(3)) });
  near(opus.pts, 0.1 - 312 / 48000);
  assert.equal(opus.discardPaddingSeconds, undefined);
});

test("an interval of a thousand million packets in a million bytes is refused with both numbers", async () => {
  const { container } = await tablesRead({ ...SOUND, timescale: 1000, times: [[1e9, 1]], size: 1, perChunk: [[1, 1e6]],
    chunks: upTo(1000).map(() => MEDIA) }, 2e9);
  const input = (await container.readPacketIndex()).inputFor({ trackId: 1, from: 0, to: 1e6, mode: "copy" });
  assert.deepEqual([input.kind, input.reason], ["terminal", "packets-exceed-their-bytes"]);
  assert.match(input.message, /\b1000000000\b/);
  assert.match(input.message, /\b1000000\b/);
});

/** The input of all of a track of 2-byte samples: a chunk of five stated twice, then a chunk of `more` at the same bytes. */
async function repeatedChunk(kind, more) {
  const { container } = await tablesRead({ id: 1, kind, times: [[10 + more, 1]], size: 2, perChunk: [[1, 5], ...(more ? [[3, more]] : [])],
    chunks: [MEDIA, MEDIA, ...(more ? [MEDIA] : [])] }, MEDIA + 100);
  return (await container.readPacketIndex()).inputFor({ trackId: 1, from: 0, to: 1, endsWithSource: true });
}

for (const kind of ["video", "audio"]) {
  test(`a repeated ${kind} chunk with as many packets as bytes gives its packets`, async () => {
    const input = await repeatedChunk(kind, 0);
    assert.equal(input.kind, "result");
    assert.deepEqual([...input.packets].map(packet => packet.ranges[0][0] - MEDIA), [0, 2, 4, 6, 8, 0, 2, 4, 6, 8]);
  });

  test(`one ${kind} packet more than the bytes of its interval is refused with both numbers`, async () => {
    const input = await repeatedChunk(kind, 1);
    assert.deepEqual([input.kind, input.reason], ["terminal", "packets-exceed-their-bytes"]);
    assert.match(input.message, /\b11 packets\b.*\b10 bytes\b/);
  });
}

test("fragment runs at one address that state more packets than bytes are refused in the interval that asks for them",
  async () => {
    const { container } = await fragmentsRead(SOUND, { duration: 48, size: 4 },
      [{ bytes: 2000, tracks: first => [{ id: 1, runs: upTo(5).map(() => ({ address: first, count: 100 })) }] }]);
    const index = await container.readPacketIndex();
    assert.equal(index.inputFor({ trackId: 1, from: 0, to: 0.4, mode: "copy" }).packets.length, 400);
    assert.equal(index.inputFor({ trackId: 1, from: 0, to: 0.5, mode: "copy" }).reason, "packets-exceed-their-bytes");
  });

/**
 * A fragmented soundtrack of two fragments whose runs name one address: the first one sample as long as its media, the
 * second one sample of `second(headerBytes)` bytes, where `headerBytes` is the file without the first fragment's media.
 */
async function sharedAcrossFragments(second) {
  const media = 100_000;
  let address = 0;
  const made = size => fragmentedFile(movieHead([SOUND], [{ id: 1, duration: 48, size: 4 }]), [
    { bytes: media, tracks: first => { address = first; return [{ id: 1, size: media, runs: [{ address: first, count: 1 }] }]; } },
    { bytes: 0, tracks: () => [{ id: 1, size, runs: [{ address, count: 1 }] }] }]);
  // The length of a box does not depend on the values in it.
  const size = second(made(1).fileSize - media);
  const { pieces, fileSize } = made(size);
  const memory = countedMemory();
  const container = containerOf(sparseFile(pieces, fileSize), memory.port);
  await container.readTracks();
  return { container, memory, before: memory.held, fileSize, stated: media + size };
}

test("fragment runs that each lie in the file and together state one byte more than it holds are refused with both numbers",
  async () => {
    const { container, memory, before, fileSize, stated } = await sharedAcrossFragments(header => header + 1);
    assert.equal(stated, fileSize + 1);
    await assert.rejects(container.readPacketIndex(), error =>
      new RegExp(`\\b${stated}\\b`).test(error.message) && new RegExp(`\\b${fileSize}\\b`).test(error.message));
    assert.equal(memory.held, before);
  });

test("fragment runs that together state as many bytes as the file holds are read", async () => {
  const { container, fileSize, stated } = await sharedAcrossFragments(header => header);
  assert.equal(stated, fileSize);
  assert.equal((await container.readPacketIndex()).frameCountOf(1), 2);
});

test("the byte ranges of an interval are given without building its packets", async () => {
  const count = 500_000;
  const { container } = await tablesRead({ ...SOUND, times: [[count, 1]], size: 4, perChunk: [[1, count]], chunks: [MEDIA] },
    MEDIA + 4 * count, Number.POSITIVE_INFINITY);
  const index = await container.readPacketIndex();
  const before = process.memoryUsage().heapUsed;
  const input = index.inputFor({ trackId: 1, from: 0, to: 20 });
  const taken = process.memoryUsage().heapUsed - before;
  assert.deepEqual(input.ranges.at(-1), [MEDIA, MEDIA + 4 * count - 1]);
  // A packet built holds its two times at least: 16 bytes.
  assert.ok(taken < 16 * count, `${taken} bytes for ${count} packets`);
  assert.equal(input.packets.length, count);
});

test("the packets of an interval are given after its index was let go of", async () => {
  const track = { ...SOUND, times: [[1000, 1]], size: 4, perChunk: [[1, 100]], chunks: upTo(10).map(chunk => MEDIA + chunk * 500) };
  const read = async () => (await tablesRead(track, MEDIA + 5000)).container.readPacketIndex();
  const request = { trackId: 1, from: 0.001, to: 0.01 };
  const expected = [...(await read()).inputFor(request).packets];
  const index = await read();
  const input = index.inputFor(request);
  index.dispose();
  assert.deepEqual([...input.packets], expected);
  assert.ok(expected.length > 400);
});

/**
 * A fragmented movie of two soundtracks in which the second names the first fragment's media in two runs of two samples each,
 * one in each fragment: together two bytes more than the file holds, which neither run alone does.
 */
async function secondTrackExceeds() {
  const media = 100_000;
  let address = 0;
  const made = size => fragmentedFile(movieHead([SOUND, { ...SOUND, id: 2 }], [1, 2].map(id => ({ id, duration: 48, size: 4 }))), [
    { bytes: media, tracks: first => {
      address = first;
      return [{ id: 1, runs: [{ address: first, count: 1 }] }, { id: 2, size: media / 2, runs: [{ address: first, count: 2 }] }];
    } },
    { bytes: 0, tracks: () => [{ id: 2, size, runs: [{ address, count: 2 }] }] }]);
  // The length of a box does not depend on the values in it; the file is what is around the media and the media.
  const around = made(2).fileSize - media;
  const { pieces, fileSize } = made((around + 2) / 2);
  const memory = countedMemory();
  const container = containerOf(sparseFile(pieces, fileSize), memory.port);
  await container.readTracks();
  return { container, memory, before: memory.held, fileSize, stated: media + around + 2 };
}

test("every track of a fragmented movie is held against the file, each sample of its runs counted", async () => {
  const { container, memory, before, fileSize, stated } = await secondTrackExceeds();
  assert.ok(stated > fileSize);
  const refused = error => new RegExp(`\\b4 samples of ${stated} bytes in ${fileSize}\\b`).test(error.message);
  await assert.rejects(container.readPacketIndex(), refused);
  assert.equal(memory.held, before);
  // A refused file keeps nothing: it is read again from the start, and refused the same.
  await assert.rejects(container.readPacketIndex(), refused);
  assert.equal(memory.held, before);
});
