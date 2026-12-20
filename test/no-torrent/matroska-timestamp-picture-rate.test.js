/**
 * @file A Matroska video track that states no rate has one measured from the timestamps of its first blocks
 * (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, AC-12).
 *
 * Block timestamps are presentation times stored in decode order (RFC 9559 §10.2), so a stream with B-pictures lists
 * them out of order, and a window read in decode order lacks the pictures of its last anchor that are shown before
 * it. Each file is built byte by byte (`helpers/matroska-file.js`, `helpers/matroska-blocks.js`): times are the true
 * times of the frames rounded to one tick of the Segment, as a muxer writes them, and the rate read must be within
 * `rate × tick / span` of the true one, `span` being the stretch of time the blocks read cover. No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { blocksAt, cluster, decodeOrderTimes, groupedBlock, simpleBlock } from "./helpers/matroska-blocks.js";
import { ID, buildMatroska, element, readerOver, uintElement, unknownSizeElement } from "./helpers/matroska-file.js";
import { audioEntry, videoEntry } from "./helpers/matroska-tracks.js";
import { hevcConfigurationRecord } from "./helpers/nal-streams.js";

const MS = 0.001;
/** The rates of the AC: a film, PAL, NTSC video and 60 Hz NTSC. */
const RATES = [[24000 / 1001, "23.976"], [25, "25"], [30000 / 1001, "29.97"], [60000 / 1001, "59.94"]];

/**
 * The picture track after `readTracks()` and `readMediaInfo()` of a file, the container and the reads made.
 *
 * @param {Buffer} file
 */
async function measured(file) {
  const { read, reads } = readerOver(file);
  const container = new MatroskaContainer({ fileSize: file.length, readRange: read });
  await container.readTracks();
  const info = await container.readMediaInfo();
  const video = (await container.readTracks()).find((track) => track.type === "video");
  return { container, video, info, reads };
}

/** A file with a picture track that states nothing but its codec, a soundtrack and these Clusters. */
function fileOf(clusters, { codecId = "V_MPEG2", picture = {}, timestampScaleNs } = {}) {
  return buildMatroska({
    tracks: [videoEntry({ number: 1, codecId, ...picture }), audioEntry({ number: 2 })],
    clusters,
    cues: null,
    ...(timestampScaleNs === undefined ? {} : { timestampScaleNs })
  });
}

/** The rate is within `rate × tick / span` of the true one, `span` taken from the distinct times the reader had. */
function assertWithinTick(actual, { rate, tickSeconds, times }) {
  const span = (Math.max(...times) - Math.min(...times)) * tickSeconds;
  const bound = (rate * tickSeconds) / span;
  assert.ok(typeof actual === "number" && Math.abs(actual - rate) <= bound * (1 + 1e-9), `rate ${actual} is ${Math.abs(actual - rate)} from ${rate}, the bound is ${bound}`);
}

/** Picture blocks, with a soundtrack block (at its own 32 ms steps) after every fourth one. */
function withSoundtrack(blocks, base) {
  return blocks.flatMap((block, at) => (at % 4 === 3 ? [block, simpleBlock({ track: 2, relative: Math.floor(at / 4) * 32 - base })] : [block]));
}

// ---------------------------------------------------------------------------
// The rate of the stream, with and without B-pictures
// ---------------------------------------------------------------------------

for (const [rate, label] of RATES) {
  for (const count of [12, 48, 120]) {
    for (const bFrames of [true, false]) {
      test(`a V_MPEG2 track that states nothing reads ${label} fps from ${count} blocks ${bFrames ? "in decode order with B-pictures" : "in display order"}`, async () => {
          const { window, rest } = decodeOrderTimes({ rate, tickSeconds: MS, count, bFrames });
          const { file } = fileOf([
            cluster({ ticks: 0, blocks: withSoundtrack(blocksAt(window), 0) }),
            cluster({ ticks: Math.min(...rest), blocks: blocksAt(rest, { base: Math.min(...rest) }) })
          ]);
          const { video } = await measured(file);
          assertWithinTick(video.fps, { rate, tickSeconds: MS, times: window });
          assert.equal(video.fpsSource, "frame timestamps");
        });
    }
  }
}

test("a track that states nothing reads its rate in a Cluster whose time is not zero", async () => {
  const { window } = decodeOrderTimes({ rate: 25, tickSeconds: MS, count: 24, bFrames: true });
  const { file } = fileOf([cluster({ ticks: 600_000, blocks: blocksAt(window.map((time) => time + 600_000), { base: 600_000 }) })]);
  assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times: window });
});

test("a video track's rate reads the same from SimpleBlock and BlockGroup blocks", async () => {
  const { window } = decodeOrderTimes({ rate: 25, tickSeconds: MS, count: 24, bFrames: false });
  for (const grouped of [false, true]) {
    const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(window, { grouped }) })], { codecId: "V_VP9" });
    assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times: window });
  }
});

test("soundtrack blocks of the Cluster do not count as picture times", async () => {
  const times = Array.from({ length: 12 }, (_, at) => at * 40);
  const blocks = times.flatMap((time, at) => [simpleBlock({ track: 1, relative: time, key: at === 0 }), simpleBlock({ track: 2, relative: time + 7 })]);
  const { file } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9" });
  assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times });
});

// ---------------------------------------------------------------------------
// How many blocks the reader needs: 2G + 2 distinct times
// ---------------------------------------------------------------------------

/** The two Clusters of a stream whose first holds `first` blocks of `times` in decode order. */
function twoClusters(times, first) {
  const rest = times.slice(first);
  return [
    cluster({ ticks: 0, blocks: blocksAt(times.slice(0, first)) }),
    cluster({ ticks: Math.min(...rest), blocks: blocksAt(rest, { base: Math.min(...rest) }) })
  ];
}

/**
 * Whether any read reached into the blocks of the Cluster that begins at `clusterAt`: past its header (an ID and a
 * four-byte size) and its Timestamp (at most seven bytes), and into the first block.
 */
const readInto = (reads, clusterAt) => reads.some(({ end }) => end >= clusterAt + 16);

test("I0 and P3 alone in the first Cluster make the reader read the next one, and the rate is the stream's", async () => {
  const { window, rest } = decodeOrderTimes({ rate: 24000 / 1001, tickSeconds: MS, count: 8, bFrames: true });
  const times = [...window, ...rest];
  const { file, clusterAt } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt(times.slice(0, 2)) }),
    cluster({ ticks: 0, blocks: blocksAt(times.slice(2, 10)) })
  ]);
  const { video, reads } = await measured(file);
  assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
  assertWithinTick(video.fps, { rate: 24000 / 1001, tickSeconds: MS, times: times.slice(0, 10) });
  assert.equal(video.fpsSource, "frame timestamps");
});

for (const codecId of ["V_VP8", "V_VP9", "V_AV1"]) {
  test(`two times of a ${codecId} track suffice: its second Cluster is not read`, async () => {
    const { file, clusterAt } = fileOf(twoClusters([0, 42, 83, 125], 2), { codecId });
    const { video, reads } = await measured(file);
    assertWithinTick(video.fps, { rate: 1 / 0.042, tickSeconds: MS, times: [0, 42] });
    assert.equal(readInto(reads, clusterAt[1]), false, "no block of the second Cluster was read");
  });
}

test("one time of a VP9 track is not enough: its second Cluster is read", async () => {
  const { file, clusterAt } = fileOf(twoClusters([0, 40, 80, 120], 1), { codecId: "V_VP9" });
  const { video, reads } = await measured(file);
  assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: [0, 40, 80, 120] });
});

/** A track whose SPS or VPS states no fixed rate and holds back two pictures (`reorderDepth` 2). */
const REORDERING = [
  ["H.264", { codecId: "V_MPEG4/ISO/AVC", picture: { codecPrivate: avcConfiguration({ fixedRate: false, reorder: 2 }) } }],
  ["HEVC", { codecId: "V_MPEGH/ISO/HEVC", picture: { codecPrivate: hevcConfigurationRecord({ reorder: 2 }) } }]
];
const DISPLAY_TIMES = Array.from({ length: 12 }, (_, at) => at * 40);

for (const [name, track] of REORDERING) {
  test(`an ${name} track holding back two pictures is read from six times and does not read the next Cluster`, async () => {
    const { file, clusterAt } = fileOf(twoClusters(DISPLAY_TIMES, 6), track);
    const { video, reads } = await measured(file);
    assert.equal(video.reorderDepth, 2);
    assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: DISPLAY_TIMES.slice(0, 6) });
    assert.equal(readInto(reads, clusterAt[1]), false, "no block of the second Cluster was read");
  });

  test(`an ${name} track holding back two pictures is not read from five times: the next Cluster is read`, async () => {
    const { file, clusterAt } = fileOf(twoClusters(DISPLAY_TIMES, 5), track);
    const { video, reads } = await measured(file);
    assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
    assert.equal(video.fpsSource, "frame timestamps");
  });
}

for (const codecId of ["V_MPEG4/ISO/AVC", "V_MPEGH/ISO/HEVC"]) {
  test(`a ${codecId} track with no configuration holds back no known depth: it needs four times, three are not enough`, async () => {
    const { file, clusterAt } = fileOf(twoClusters(DISPLAY_TIMES, 3), { codecId });
    const { video, reads } = await measured(file);
    assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
    assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: DISPLAY_TIMES });
  });
}

test("a track of a codec whose B-pictures are not references needs four times: three are not enough", async () => {
  const { file, clusterAt } = fileOf(twoClusters(DISPLAY_TIMES, 3));
  const { video, reads } = await measured(file);
  assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: DISPLAY_TIMES });
});

test("a track of a codec whose B-pictures are not references reads four times and no more", async () => {
  const { file, clusterAt } = fileOf(twoClusters(DISPLAY_TIMES, 4));
  const { video, reads } = await measured(file);
  assert.equal(readInto(reads, clusterAt[1]), false, "no block of the second Cluster was read");
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: DISPLAY_TIMES.slice(0, 4) });
});

// ---------------------------------------------------------------------------
// Block forms and clocks
// ---------------------------------------------------------------------------

for (const kind of ["xiph", "fixed", "ebml"]) {
  test(`blocks of three ${kind}-laced frames each count three frames of the step to the next block`, async () => {
    const times = [0, 120, 240, 360];
    const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(times, { lace: { kind, frames: 3 } }) })], { codecId: "V_VP9" });
    assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times });
  });
}

test("a hold between two blocks counts as the frames it spans", async () => {
  const times = [0, 40, 80, 120, 400, 440, 480];
  const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(times) })], { codecId: "V_VP9" });
  assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times });
});

test("a Cluster of unknown size that ends where the next Cluster begins is read on into that Cluster", async () => {
  const { window, rest } = decodeOrderTimes({ rate: 25, tickSeconds: MS, count: 8, bFrames: true });
  const times = [...window, ...rest];
  const { file, clusterAt } = fileOf([
    { ...cluster({ ticks: 0, blocks: blocksAt(times.slice(0, 2)) }), unknownSize: true },
    cluster({ ticks: 0, blocks: blocksAt(times.slice(2, 10)) })
  ]);
  const { video, reads } = await measured(file);
  assert.ok(readInto(reads, clusterAt[1]), "the second Cluster was read");
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times: times.slice(0, 10) });
});

test("a Cluster of unknown size holding enough blocks gives the rate", async () => {
  const { window, rest } = decodeOrderTimes({ rate: 25, tickSeconds: MS, count: 24, bFrames: true });
  const { file } = fileOf([
    { ...cluster({ ticks: 0, blocks: blocksAt(window) }), unknownSize: true },
    cluster({ ticks: Math.min(...rest), blocks: blocksAt(rest, { base: Math.min(...rest) }) })
  ]);
  assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds: MS, times: window });
});

test("a TimestampScale of 100000 ns gives the rate in ticks of 0.1 ms", async () => {
  const tickSeconds = 1e-4;
  const { window, rest } = decodeOrderTimes({ rate: 24000 / 1001, tickSeconds, count: 48, bFrames: true });
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt(window) }),
    cluster({ ticks: Math.min(...rest), blocks: blocksAt(rest, { base: Math.min(...rest) }) })
  ], { timestampScaleNs: 100_000 });
  assertWithinTick((await measured(file)).video.fps, { rate: 24000 / 1001, tickSeconds, times: window });
});

test("a TrackTimestampScale of 2 doubles the ticks of the track's block times", async () => {
  const tickSeconds = 2 * MS;
  const { window } = decodeOrderTimes({ rate: 25, tickSeconds, count: 24, bFrames: true });
  const segmentTicks = window.map((time) => time * 2);
  const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(segmentTicks, { scale: 2 }) })], { picture: { trackTimestampScale: 2 } });
  assertWithinTick((await measured(file)).video.fps, { rate: 25, tickSeconds, times: window });
});

// ---------------------------------------------------------------------------
// The steps between times, and the frames a step spans
// ---------------------------------------------------------------------------

/** The rate of a VP9 track (two times suffice) whose first Cluster holds blocks at these times (ticks of 1 ms). */
async function vp9Rate(times, options = {}) {
  const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(times, options) })], { codecId: "V_VP9", picture: options.picture });
  return (await measured(file)).video.fps;
}

const near = (actual, expected) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `rate ${actual}, wanted ${expected}`);

test("times 0, 40 and 120 ms read the lower median step, 40: 3 frames over 0.12 s", async () => {
  near(await vp9Rate([0, 40, 120]), 3 / 0.12);
});

test("times 0, 80 and 120 ms, steps 80 and 40 in that order, read the lower median step, 40: 3 frames over 0.12 s", async () => {
  near(await vp9Rate([0, 80, 120]), 3 / 0.12);
});

test("blocks listed out of order count the steps of the sorted times: 120, 0, 40", async () => {
  near(await vp9Rate([120, 0, 40]), 3 / 0.12);
});

test("a step shorter than half the usual one counts the frame its earlier block holds, and does not set the step", async () => {
  // Steps 40, 40, 10, 40, 40: the lower median is 40; the 10 ms step counts one frame: 5 frames over 0.17 s.
  near(await vp9Rate([0, 40, 80, 90, 130, 170]), 5 / 0.17);
});

test("a step counts the frames of its earlier block, not of the later one: 3, 3, 3, 1, 1 frames, 11 over 0.44 s", async () => {
  const frames = [3, 3, 3, 1, 1, 1];
  const times = [0, 120, 240, 360, 400, 440];
  const blocks = times.map((time, at) => simpleBlock({ relative: time, key: at === 0, lace: frames[at] > 1 ? { kind: "fixed", frames: frames[at] } : null }));
  const { file } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9" });
  near((await measured(file)).video.fps, 11 / 0.44);
});

test("two blocks at one time count once", async () => {
  near(await vp9Rate([0, 40, 40, 80]), 25);
});

test("a flagged block is one frame: discardable (0x01) and invisible (0x08) blocks are not laced", async () => {
  const times = [0, 40, 80, 120];
  for (const flags of [0x01, 0x08, 0x09]) near(await vp9Rate(times, { flags, fill: 5 }), 25);
});

test("a BlockGroup whose Block follows another element, a ReferenceBlock, is read", async () => {
  const times = [0, 40, 80, 120];
  const blocks = times.map((time, at) => groupedBlock({ relative: time, key: at === 0 }, { before: [element(0xfb, Buffer.from([0x81]))] }));
  const { file } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9" });
  near((await measured(file)).video.fps, 25);
});

test("a track number of eight bytes and laced blocks: the frame count after a header of eleven bytes is read", async () => {
  const number = 2 ** 50;
  const times = [0, 120, 240, 360];
  const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(times, { track: number, trackBytes: 8, lace: { kind: "xiph", frames: 3 } }) })],
    { codecId: "V_VP9", picture: { number } });
  near((await measured(file)).video.fps, 25);
});

test("only block headers are read: no read spans a block of 4000 bytes", async () => {
  const times = [0, 40, 80, 120];
  const { file } = fileOf([cluster({ ticks: 0, blocks: blocksAt(times, { payload: 4000 }) })], { codecId: "V_VP9" });
  const { video, reads } = await measured(file);
  near(video.fps, 25);
  const longest = Math.max(...reads.map(({ start, end }) => end - start + 1));
  assert.ok(longest < 4000, `a read of ${longest} bytes`);
});

test("a time that is not a finite number is not a time: the rate is none or finite and positive", async () => {
  // A TrackTimestampScale of 1e308 puts the blocks at relative ticks 2 and 3 beyond the range of a double.
  const { file } = fileOf([cluster({ ticks: 0, blocks: [0, 1, 2, 3].map((tick) => simpleBlock({ relative: tick, key: tick === 0 })) })],
    { codecId: "V_VP9", picture: { trackTimestampScale: 1e308 } });
  const { fps } = (await measured(file)).video;
  assert.ok(fps === null || (Number.isFinite(fps) && fps > 0), `the rate is ${fps}`);
});

// ---------------------------------------------------------------------------
// Several Clusters
// ---------------------------------------------------------------------------

test("a Cluster's Timestamp and its blocks' relative times add: the times of two Clusters are placed on one line", async () => {
  // Times 0, 40, 80 and 610, 650 ms: steps 40, 40, 530, 40; the lower median is 40 and 530 spans 13 frames: 16 frames over 0.65 s.
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt([0, 40, 80]) }),
    cluster({ ticks: 610, blocks: blocksAt([610, 650], { base: 610 }) })
  ]);
  near((await measured(file)).video.fps, 16 / 0.65);
});

test("the blocks of every Cluster read count, not only the last one's: one time in each of two Clusters", async () => {
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt([0]) }),
    cluster({ ticks: 40, blocks: blocksAt([40], { base: 40 }) })
  ], { codecId: "V_VP9" });
  near((await measured(file)).video.fps, 25);
});

test("an element between two Clusters is passed over to the next Cluster", async () => {
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt([0]) }),
    { raw: element(ID.VOID, Buffer.alloc(10)) },
    cluster({ ticks: 40, blocks: blocksAt([40], { base: 40 }) })
  ], { codecId: "V_VP9", cues: null });
  near((await measured(file)).video.fps, 25);
});

test("an element of unknown size after a Cluster is not a Cluster: its contents give no times", async () => {
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: blocksAt([0]) }),
    { raw: unknownSizeElement(ID.CUES, cluster({ ticks: 40, blocks: blocksAt([40], { base: 40 }) }).data) }
  ], { codecId: "V_VP9", cues: null });
  assert.equal((await measured(file)).video.fps, null);
});

test("a Cluster of unknown size is read to the next Cluster, which is the next one read, and not the one after it", async () => {
  const { file } = fileOf([
    { ...cluster({ ticks: 0, blocks: blocksAt([0]) }), unknownSize: true },
    cluster({ ticks: 40, blocks: blocksAt([40], { base: 40 }) }),
    cluster({ ticks: 80, blocks: blocksAt([80], { base: 80 }) })
  ], { codecId: "V_VP9" });
  near((await measured(file)).video.fps, 25);
});

// ---------------------------------------------------------------------------
// Bytes that have not arrived, and a damaged Cluster
// ---------------------------------------------------------------------------

test("a block of the first Cluster that has not arrived throws BytesUnavailable, keeps no rate, and a later ask reads it", async () => {
  const times = Array.from({ length: 12 }, (_, at) => at * 40);
  // Picture and soundtrack blocks alternate, so the reading that finds each track's first block stops after the second block.
  const blocks = times.flatMap((time, at) => [simpleBlock({ track: 1, relative: time, key: at === 0 }), simpleBlock({ track: 2, relative: time })]);
  const { file, clusterAt } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9" });
  const thirdBlockAt = clusterAt[0] + 8 + uintElement(ID.TIMESTAMP, 0).length + blocks[0].length + blocks[1].length;
  let heldUntil = thirdBlockAt + 3;
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => {
    if (end >= heldUntil) throw new BytesUnavailable(start, end, Math.max(0, heldUntil - start));
    return file.subarray(start, end + 1);
  } });
  const tracks = await container.readTracks();
  await assert.rejects(container.readMediaInfo(), BytesUnavailable);
  assert.equal(tracks.find((track) => track.type === "video").fps, null, "a reading cut short left no rate");
  assert.ok(!container.mediaInfo, "an answer read without the blocks was kept");
  heldUntil = file.length;
  await container.readMediaInfo();
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times });
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a first Cluster whose blocks precede its Timestamp gives no rate, and readMediaInfo resolves", async () => {
  const blocks = blocksAt([0, 40, 80, 120]);
  const damaged = { ticks: 0, data: Buffer.concat([...blocks, uintElement(ID.TIMESTAMP, 0)]) };
  const { file } = fileOf([damaged], { codecId: "V_VP9" });
  const { video } = await measured(file);
  assert.equal(video.fps, null);
});

test("a first Cluster whose Timestamp is wider than eight bytes gives no rate, and readMediaInfo resolves", async () => {
  const data = Buffer.concat([element(ID.TIMESTAMP, Buffer.alloc(9)), ...blocksAt([0, 40, 80, 120])]);
  const { file } = fileOf([{ ticks: 0, data }], { codecId: "V_VP9" });
  const { video } = await measured(file);
  assert.equal(video.fps, null);
});

test("a first Cluster whose Timestamp is exactly eight bytes wide is read", async () => {
  const data = Buffer.concat([element(ID.TIMESTAMP, Buffer.alloc(8)), ...blocksAt([0, 40, 80, 120])]);
  const { file } = fileOf([{ ticks: 0, data }], { codecId: "V_VP9" });
  near((await measured(file)).video.fps, 25);
});

test("a Cluster that holds an element of unknown size is damaged: it gives no times, however many blocks precede that element", async () => {
  const data = Buffer.concat([uintElement(ID.TIMESTAMP, 0), ...blocksAt([0, 40, 80, 120]), unknownSizeElement(ID.SIMPLE_BLOCK, Buffer.alloc(8))]);
  const { file } = fileOf([{ ticks: 0, data }], { codecId: "V_VP9" });
  assert.equal((await measured(file)).video.fps, null);
});

test("a read that fails in another way than by an unarrived byte gives no rate, and readMediaInfo resolves", async () => {
  const times = Array.from({ length: 12 }, (_, at) => at * 40);
  const blocks = times.flatMap((time, at) => [simpleBlock({ track: 1, relative: time, key: at === 0 }), simpleBlock({ track: 2, relative: time })]);
  const { file, clusterAt } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9" });
  const thirdBlockAt = clusterAt[0] + 8 + uintElement(ID.TIMESTAMP, 0).length + blocks[0].length + blocks[1].length;
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => {
    if (end >= thirdBlockAt + 3) throw new Error("the disk failed");
    return file.subarray(start, end + 1);
  } });
  await container.readTracks();
  await container.readMediaInfo();
  assert.equal((await container.readTracks()).find((track) => track.type === "video").fps, null);
});

// ---------------------------------------------------------------------------
// What is not read
// ---------------------------------------------------------------------------

test("readTracks alone leaves the rate null and reads no block of any Cluster", async () => {
  const { window } = decodeOrderTimes({ rate: 25, tickSeconds: MS, count: 24, bFrames: false });
  const { file, clusterAt } = fileOf([cluster({ ticks: 0, blocks: blocksAt(window) })], { codecId: "V_VP9" });
  const { read, reads } = readerOver(file);
  const container = new MatroskaContainer({ fileSize: file.length, readRange: read });
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.equal(video.fps, null);
  assert.equal(readInto(reads, clusterAt[0]), false, "a block of the first Cluster was read");
});

test("a track that states its rate reads no block of the picture beyond the first, and keeps its rate", async () => {
  const times = Array.from({ length: 24 }, (_, at) => at * 41);
  const blocks = times.flatMap((time, at) => [simpleBlock({ track: 1, relative: time, key: at === 0, payload: 64 }), simpleBlock({ track: 2, relative: time, payload: 64 })]);
  const { file, clusterAt } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9", picture: { defaultDuration: 40_000_000 } });
  const { video, reads } = await measured(file);
  const secondPictureBlockAt = clusterAt[0] + 8 + uintElement(ID.TIMESTAMP, 0).length + blocks[0].length + blocks[1].length;
  assert.ok(reads.every(({ end }) => end < secondPictureBlockAt), `a read went on to ${Math.max(...reads.map(({ end }) => end))}, the second block is at ${secondPictureBlockAt}`);
  assert.equal(video.fps, 1e9 / 40_000_000);
});

// ---------------------------------------------------------------------------
// A track scale that is not a scale: no times, and no Cluster read for them
// ---------------------------------------------------------------------------

for (const [name, trackTimestampScale] of [["0", 0], ["NaN", Number.NaN], ["Infinity", Number.POSITIVE_INFINITY], ["-Infinity", Number.NEGATIVE_INFINITY], ["-1", -1]]) {
  test(`a TrackTimestampScale of ${name} gives no rate from timestamps, and no block beyond the start-time reading is read`, { todo: "AC-12" }, async () => {
    const times = Array.from({ length: 12 }, (_, at) => at * 40);
    // Picture and soundtrack blocks alternate: the start-time reading ends after the second block, so a read that
    // reaches the third block is the rate reader's.
    const blocks = times.flatMap((time, at) => [simpleBlock({ track: 1, relative: time, key: at === 0 }), simpleBlock({ track: 2, relative: time })]);
    const { file, clusterAt } = fileOf([cluster({ ticks: 0, blocks })], { codecId: "V_VP9", picture: { trackTimestampScale } });
    const { video, reads } = await measured(file);
    const thirdBlockAt = clusterAt[0] + 8 + uintElement(ID.TIMESTAMP, 0).length + blocks[0].length + blocks[1].length;
    assert.equal(video.fps, null);
    assert.ok(reads.every(({ end }) => end < thirdBlockAt), `a read went on to ${Math.max(...reads.map(({ end }) => end))}, the third block is at ${thirdBlockAt}`);
  });
}

// ---------------------------------------------------------------------------
// A whole file with fewer than 2G + 2 distinct times gives no timestamp rate
// ---------------------------------------------------------------------------

/** A block of the picture track at each of `times`, `copies` times over. */
const repeated = (times, copies = 3) => blocksAt(times.flatMap((time) => Array.from({ length: copies }, () => time)));

test("a track that needs four times and whose whole file holds three distinct ones gives no rate", { todo: "AC-12" }, async () => {
  const { file } = fileOf([cluster({ ticks: 0, blocks: repeated([0, 40, 80]) })]);
  const { video } = await measured(file);
  assert.equal(video.fps, null);
  assert.notEqual(video.fpsSource, "frame timestamps");
});

test("the three distinct times of the whole file may lie in two Clusters: no rate either", { todo: "AC-12" }, async () => {
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: repeated([0, 40]) }),
    cluster({ ticks: 80, blocks: blocksAt([80, 80], { base: 80 }) })
  ]);
  assert.equal((await measured(file)).video.fps, null);
});

for (const [name, track] of REORDERING) {
  test(`an ${name} track holding back two pictures, whose whole file holds five distinct times, gives no rate`, { todo: "AC-12" }, async () => {
    const { file } = fileOf([cluster({ ticks: 0, blocks: repeated(DISPLAY_TIMES.slice(0, 5), 2) })], track);
    const { video } = await measured(file);
    assert.equal(video.reorderDepth, 2);
    assert.equal(video.fps, null);
  });
}

test("a track that needs four times and whose whole file holds exactly four distinct ones, each in many blocks, gives the rate", async () => {
  const times = [0, 40, 80, 120];
  const { file } = fileOf([
    cluster({ ticks: 0, blocks: repeated(times.slice(0, 2), 1000) }),
    cluster({ ticks: 80, blocks: blocksAt(times.slice(2).flatMap((time) => Array.from({ length: 1000 }, () => time)), { base: 80 }) })
  ]);
  const { video } = await measured(file);
  assertWithinTick(video.fps, { rate: 25, tickSeconds: MS, times });
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a VP9 track whose whole file holds one distinct time, in many blocks, gives no rate", async () => {
  const { file } = fileOf([cluster({ ticks: 0, blocks: repeated([0], 1000) })], { codecId: "V_VP9" });
  assert.equal((await measured(file)).video.fps, null);
});

// The reader keeps a map from each distinct time to its frame count (design, "Matroska, the first Cluster"). The
// module does not expose what it holds (`blockTimesOf` is private), so these two tests assert only the result of a
// read over many blocks at few distinct times.
test("many blocks at three distinct times, in three Clusters, give no rate to a track that needs four", { todo: "AC-12", timeout: 30_000 }, async () => {
  const { file } = fileOf([0, 40, 80].map((time) => cluster({ ticks: time, blocks: blocksAt(Array.from({ length: 5000 }, () => time), { base: time }) })));
  assert.equal((await measured(file)).video.fps, null);
});
