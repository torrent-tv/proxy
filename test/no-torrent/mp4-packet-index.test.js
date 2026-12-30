import test from "node:test";
import assert from "node:assert/strict";
import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { isUnavailable } from "../../services/media/container/unavailable.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { assertProportional } from "./helpers/packet-growth.js";

test("a declared MP4 table requests its complete memory instead of reparsing one block at a time", async () => {
  // A stated size for each sample is a run of its own: 48 bytes each. Samples of one size are one run.
  const sizes = Array.from({ length: 10000 }, (_, index) => 1 + index % 2);
  const { bytes } = fileOf({ sizes });
  let held = 0, allowed = Infinity;
  const container = new Mp4Container({ fileSize: 1000000,
    readRange: async (a, b) => bytes.subarray(a, b + 1),
    packetMemory: { reserve(bytes) { if (held + bytes > allowed) return false; held += bytes; return true; },
      release(bytes) { held -= bytes; } } });
  const tracks = await container.readTracks();
  assert.equal(tracks[0].fps, 1, "sample timing supplies cadence when codec settings omit it");
  assert.equal(await container.readTracks(), tracks);
  const declarations = held;
  allowed = declarations;
  await assert.rejects(container.readPacketIndex(), error => error instanceof IndexMemoryUnavailable && error.bytes >= 10000 * 48);
  assert.equal(held, declarations);
  allowed = Infinity;
  const index = await container.readPacketIndex();
  const input = index.inputFor({ trackId: tracks[0].trackNumber, from: 0, to: 10000 });
  assert.equal(input.packets.length, 10000);
  assert.equal(held - declarations, index.allocatedBytes());
});

function fileOf({ brokenCount = false, uniformCount = 0, sizes = null } = {}) {
  const tkhd = fullBox("tkhd", Buffer.concat([u32(0, 0, 1, 0, 4000), Buffer.alloc(60)]));
  const mdhd = fullBox("mdhd", Buffer.concat([u32(0, 0, 1000, 4000), Buffer.alloc(4)]));
  const hdlr = fullBox("hdlr", Buffer.concat([u32(0), Buffer.from("vide"), Buffer.alloc(12)]));
  const stsd = fullBox("stsd", Buffer.concat([u32(1), box("avc1", Buffer.alloc(78))]));
  const count = uniformCount || sizes?.length || 4;
  const stts = fullBox("stts", u32(1, brokenCount ? 3 : count, 1000));
  const ctts = fullBox("ctts", u32(4, 1, 0, 1, 1000, 1, -1000, 1, 0));
  // Signed composition offsets are version 1, with decode order PTS 0,2,1,3.
  ctts[8] = 1;
  const stsz = fullBox("stsz", uniformCount ? u32(1, count) : u32(0, count, ...(sizes ?? [10, 20, 15, 25])));
  const stsc = fullBox("stsc", u32(1, 1, count, 1));
  const stss = fullBox("stss", u32(2, 1, 4));
  const moovAt = start => box("moov", box("trak", Buffer.concat([tkhd, box("mdia", Buffer.concat([
    mdhd, hdlr, box("minf", box("stbl", Buffer.concat([stsd, stts, ...(uniformCount || sizes ? [] : [ctts]), stsz, stsc, stss, fullBox("stco", u32(1, start))])))
  ]))])));
  const ftyp = box("ftyp", Buffer.concat([Buffer.from("isom"), u32(0), Buffer.from("isom")]));
  const draft = moovAt(0);
  const start = ftyp.length + draft.length + 8;
  return { bytes: Buffer.concat([ftyp, moovAt(start), box("mdat", Buffer.alloc(70))]), start };
}

test("a compact MP4 table cannot expand billions of samples before index admission", async () => {
  const { bytes } = fileOf({ uniformCount: 1000000000 });
  let reservations = 0;
  const container = new Mp4Container({ fileSize: 2000000000,
    readRange: async (a, b) => bytes.subarray(a, b + 1),
    packetMemory: { reserve: () => { reservations++; return false; } } });
  await assert.rejects(container.readPacketIndex(), { name: "IndexMemoryUnavailable" });
  assert.equal(reservations, 1);
  assert.equal(container.packetIndexBytes(), 0);
});

test("MP4 packet index uses real sample sizes, composition times and decode order", async () => {
  const { bytes, start } = fileOf();
  const container = new Mp4Container({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });
  const index = await container.readPacketIndex();
  const input = index.inputFor({ trackId: 1, from: 1, to: 2 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => packet.pts), [0, 2, 1]);
  assert.deepEqual(input.packetRanges.at(-1), [start, start + 44]);
  assert.equal(await container.readPacketIndex(), index);
});

test("MP4 missing table bytes do not become a cached packet index", async () => {
  const { bytes } = fileOf();
  let available = false;
  const container = new Mp4Container({ readRange: async (a, b) => available ? bytes.subarray(a, b + 1) : null, fileSize: bytes.length });
  await assert.rejects(container.readPacketIndex(), isUnavailable);
  assert.equal(container.packetIndex, undefined);
  available = true;
  assert.ok(await container.readPacketIndex());
});

test("MP4 packet index refuses inconsistent timing instead of inventing packets", async () => {
  const { bytes } = fileOf({ brokenCount: true });
  const container = new Mp4Container({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });
  await assert.rejects(container.readPacketIndex(), /timing count differs/);
});

/** A soundtrack `trak` of one `hdlr` type, its sample table empty when `tables` is set. */
function soundTrak(id, { handler = "soun", tables = false } = {}) {
  const tkhd = fullBox("tkhd", Buffer.concat([u32(0, 0, id, 0, 0), Buffer.alloc(60)]));
  const mdhd = fullBox("mdhd", Buffer.concat([u32(0, 0, 1000, 0), Buffer.alloc(4)]));
  const hdlr = fullBox("hdlr", Buffer.concat([u32(0), Buffer.from(handler), Buffer.alloc(12)]));
  const empty = type => fullBox(type, u32(0));
  const stbl = tables ? [box("minf", box("stbl", fullBox("stsd", u32(0)), empty("stts"), empty("stsc"),
    fullBox("stsz", u32(0, 0)), empty("stco")))] : [];
  return box("trak", tkhd, box("mdia", mdhd, hdlr, ...stbl));
}

/** A whole file of the given `trak` boxes, fragmented with no fragment when `defaults` names track ids. */
function movieOfTraks(traks, defaults = null) {
  const mvex = defaults ? [box("mvex", Buffer.concat(defaults.map(id => fullBox("trex", u32(id, 1, 100, 2, 0)))))] : [];
  const ftyp = box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isom"));
  return Buffer.concat([ftyp, box("moov", Buffer.concat(traks), ...mvex)]);
}

const containerOf = bytes => new Mp4Container({ readRange: async (a, b) => bytes.subarray(a, b + 1), fileSize: bytes.length });

test("a leading empty edit keeps the first MP4 copy segment on exact packet keyframes", async () => {
  // Two groups of 120 frames at 3003 video ticks per frame give two 4.004 s segments.
  const container = containerOf(movieFile({ movieTimescale: 1000, movieDuration: 8041, tracks: [
    { id: 1, kind: "video", timescale: 90000, durations: [[240, 3003]], sync: [1, 121],
      offsets: { version: 0, runs: [[240, 2970]] }, edits: [[33, -1], [8008, 2970]] }
  ] }));
  const { startTimeSeconds: startTime, durationSeconds } = await container.readMediaInfo();
  const { times } = await container.parseKeyframeIndex();
  const index = await container.readPacketIndex();
  const grid = computeCutGrid({ useKeyframeGrid: true, durationSeconds, segDur: 4, keyframeTimes: times, startTime });
  const timeline = new Timeline({ boundaries: grid.boundaries, sourceTimes: grid.sourceTimes, cutGrid: "keyframe" });
  const interval = timeline.sourceInterval(0, 0, startTime);
  const copy = index.inputFor({ trackId: 1, mode: "copy", ...interval });
  assert.equal(copy.kind, "result", [copy.reason, copy.message].join(" "));
  assert.deepEqual(times, [0.033, 4.037]);
  assert.deepEqual(times, index.keyframesOf(1));
  assert.deepEqual(interval, { from: 0.033, to: 4.037 });
  const early = index.inputFor({ trackId: 1, mode: "copy", from: interval.from, to: 4.004 });
  assert.equal(early.reason, "video-copy-cut-is-not-a-keyframe");
});

test("unequal leading empty edits preserve sub-millisecond MP4 keyframes exactly", async () => {
  const container = containerOf(movieFile({ movieVersion: 1, movieTimescale: 1000, movieDuration: 621, tracks: [
    { id: 1, kind: "video", timescale: 90000, durations: [[2, 3003]], sync: [1, 2],
      offsets: { version: 0, runs: [[2, 48015]] }, edits: [[10, -1], [23, -1], [588, 1111]] }
  ] }));
  const { times } = await container.parseKeyframeIndex();
  const index = await container.readPacketIndex();
  assert.deepEqual(times, [0.5541555555555556, 0.5875222222222223]);
  assert.deepEqual(times, index.keyframesOf(1));
});

test("the sync times of a movie without a timescale keep the media start of the edit and leave out its empty edit", async () => {
  const container = containerOf(movieFile({ movieTimescale: 0, tracks: [
    { id: 1, kind: "video", timescale: 90000, durations: [[4, 3000]], sync: [1, 4], edits: [[33, -1], [400, 9000]],
      offsets: { version: 0, runs: [[4, 9000]] } }
  ] }));
  assert.deepEqual((await container.parseKeyframeIndex()).times, [0, 0.1]);
  await assert.rejects(container.readPacketIndex(), /empty edit requires a movie timescale/);
});

const oneToN = n => Array.from({ length: n }, (_, place) => place + 1);

for (const [shape, defaults] of [["a movie with sample tables", null], ["a fragmented movie", [1]]]) {
  test(`two tracks of one number in ${shape} are refused as one declared twice`, async () => {
    const bytes = movieOfTraks([soundTrak(1, { tables: true }), soundTrak(1, { tables: true })], defaults);
    await assert.rejects(containerOf(bytes).readPacketIndex(), /Packet track 1 was already declared/);
  });
}

test("a fragmented movie with a track that declares no picture, sound or text is refused as incomplete", async () => {
  const bytes = movieOfTraks([soundTrak(1), soundTrak(2, { handler: "meta" })], [1, 2]);
  await assert.rejects(containerOf(bytes).readPacketIndex(), /MP4 fragment track settings are incomplete/);
});

test("a movie with sample tables leaves out a track that declares no picture, sound or text", async () => {
  const bytes = movieOfTraks([soundTrak(2, { handler: "meta", tables: true }), soundTrak(1, { tables: true })]);
  const index = await containerOf(bytes).readPacketIndex();
  assert.equal(index.frameCountOf(1), 0);
  assert.throws(() => index.frameCountOf(2), /Packet track 2 is not declared/);
});

/** A container that has read its track table, the one thing the timed reading does not measure. */
async function containerWithTracks(bytes) {
  const container = containerOf(bytes);
  await container.readTracks();
  return container;
}

test("n tracks of a fragmented movie are matched to their declarations in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(4000, {
      // Four bytes after the movie end the reading at the first thing after the tracks are matched.
      build: n => containerWithTracks(Buffer.concat([movieOfTraks(oneToN(n).map(id => soundTrak(id)), oneToN(n)), Buffer.alloc(4)])),
      work: container => assert.rejects(container.readPacketIndex(), /ends inside a fragment box header/)
    });
  });

test("n tracks of a movie with sample tables are looked up among n declarations in time proportional to n",
  { timeout: 90_000 }, async () => {
    await assertProportional(2000, {
      // `n` tracks that declare nothing, then `n` soundtracks of which the first has no sample table.
      build: n => containerWithTracks(movieOfTraks([...oneToN(n).map(id => soundTrak(n + id, { handler: "meta" })),
        ...oneToN(n).map(id => soundTrak(id))])),
      work: container => assert.rejects(container.readPacketIndex(), /MP4 track sample table is absent/)
    });
  });

test("an MP4 sound track that begins within its media: each packet has its times less the edit, and what it has before the beginning is discarded, in seconds", async () => {
  const container = containerOf(movieFile({ movieTimescale: 600, movieDuration: 1500, tracks: [
    { id: 1, kind: "audio", timescale: 1000, durations: [[4, 1000]], edits: [[1500, 1500]] }
  ] }));
  const index = await container.readPacketIndex();
  const { packets } = index.inputFor({ trackId: 1, from: 0, to: 2.5 });
  assert.deepEqual([...packets].map(({ pts, dts, duration, discardPaddingSeconds = 0 }) => [pts, dts, duration, discardPaddingSeconds]),
    [[-1.5, -1.5, 1, -1], [-0.5, -0.5, 1, -0.5], [0.5, 0.5, 1, 0], [1.5, 1.5, 1, 0]]);
});
