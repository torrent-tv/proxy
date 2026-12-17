/**
 * @file Where a Matroska track's first block is, and the timeline start that
 * follows from the picture's (torrent-tv/meta#502, OpenSpec change
 * `track-start-record`, AC-6).
 *
 * The files have no Cues, so the encode input reads them as packets: the
 * route on which segment #0 of such a file is refused on `origin/main`.
 * A test marked `todo` fails there for the reason its AC names; one with no
 * marker passes there and says what it keeps unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { ID, buildMatroska, element, idBytes, trackEntry, uintElement } from "./helpers/matroska-file.js";

const VIDEO = 1;
const AUDIO = 2;
const DEFAULT_DURATION = 0x23e383;
const CODEC_DELAY = 0x56aa;
const TIMESTAMP_SCALE = 0x23314f;

/** A SimpleBlock of one track at `relative` ticks of the cluster's clock. */
function block(track, relative, key) {
  const header = Buffer.from([0x80 | track, 0, 0, key ? 0x80 : 0]);
  header.writeInt16BE(relative, 1);
  return element(ID.SIMPLE_BLOCK, Buffer.concat([header, Buffer.alloc(4, track)]));
}

/** @param {number} ticks @param {Buffer[]} blocks */
const cluster = (ticks, blocks) => ({ ticks, data: Buffer.concat([uintElement(ID.TIMESTAMP, ticks), ...blocks]) });

/** A track entry with a default duration, as the muxers write them, and the more elements it is given. */
function track(number, type, codecId, nanoseconds, more = []) {
  const entry = trackEntry({ number, type, codecId });
  return element(ID.TRACK_ENTRY, Buffer.concat([entry.subarray(5), uintElement(DEFAULT_DURATION, nanoseconds), ...more]));
}

/**
 * A film of 15.083 s on a 1 ms clock, no Cues. Its first Cluster holds the
 * blocks `first`; the next clusters hold a picture keyframe each at 5 s, 10 s.
 */
function film(first, { later = true, durationTicks = 15083, audio = track(AUDIO, 2, "A_AC3", 32_000_000), extra = [] } = {}) {
  const clusters = [cluster(first.ticks ?? 0, first.blocks)];
  if (later) clusters.push(
    cluster(5000, [block(VIDEO, 0, true), block(AUDIO, 0, true)]),
    cluster(10000, [block(VIDEO, 0, true), block(AUDIO, 0, true)]),
    cluster(14000, [block(VIDEO, 0, false), block(AUDIO, 0, true)]));
  return buildMatroska({ tracks: [track(VIDEO, 1, "V_VP8", 40_000_000), audio, ...extra],
    clusters, cues: null, durationTicks }).file;
}

/** The sound's block leads the first Cluster; the picture's first block follows 83 ticks later. */
const audioFirst = () => film({ blocks: [block(AUDIO, 0, true), block(VIDEO, 83, true), block(AUDIO, 32, true), block(VIDEO, 123, false)] });

/** The table the container states; a missing table fails with that as its reason. */
function tableOf(info) {
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  return info.trackStarts;
}

async function open(file) {
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => file.subarray(start, end + 1) });
  const tracks = await container.readTracks();
  tracks.find((one) => one.type === "video").reorderDepth = 0;
  return container;
}

/** Segment #0 as the encode input resolves it for a file read as packets. */
async function segmentZero(container, startTime) {
  const info = await container.readMediaInfo();
  const index = await container.readPacketIndex();
  const start = startTime ?? info.startTimeSeconds;
  const grid = computeCutGrid({ useKeyframeGrid: true, durationSeconds: info.durationSeconds, segDur: 4,
    keyframeTimes: index.keyframesOf(VIDEO), startTime: start });
  const interval = new Timeline({ boundaries: grid.boundaries, sourceTimes: grid.sourceTimes, cutGrid: "keyframe" }).sourceInterval(0, 0, start);
  return { index, info, grid, interval };
}

test("Matroska records each track's first block of the first Cluster: audio at 0, picture 83 ms later", { todo: "AC-6" }, async () => {
  const trackStarts = tableOf(await (await open(audioFirst())).readMediaInfo());
  assert.equal(trackStarts.length, 2);
  const video = trackStarts.find((entry) => entry.type === "video");
  const audio = trackStarts.find((entry) => entry.type === "audio");
  assert.deepEqual({ ...video, startSeconds: undefined }, { trackNumber: VIDEO, type: "video", startSeconds: undefined, source: "first-block" });
  assert.ok(Math.abs(video.startSeconds - 0.083) < 1e-9, `picture was at ${video.startSeconds}`);
  assert.deepEqual(audio, { trackNumber: AUDIO, type: "audio", startSeconds: 0, source: "first-block" });
});

test("a Matroska file starts its timeline at its picture's first block, not at the first Cluster's timestamp", { todo: "AC-6" }, async () => {
  const info = await (await open(audioFirst())).readMediaInfo();
  assert.ok(Math.abs(info.startTimeSeconds - 0.083) < 1e-9, `start was ${info.startTimeSeconds}`);
  assert.equal(info.startTimeSource, "first-block");
  assert.ok(Math.abs(info.durationSeconds - (15.083 - 0.083)) < 1e-9, `duration was ${info.durationSeconds}`);
});

test("segment #0 of a Matroska file read as packets is accepted, as a copy, from the picture's first keyframe", { todo: "AC-6" }, async () => {
  const container = await open(audioFirst());
  const { index, interval, info } = await segmentZero(container);
  const input = index.inputFor({ trackId: VIDEO, ...interval, mode: "copy" });
  assert.equal(input.kind, "result", `refused: ${input.reason ?? ""} ${input.message ?? ""}`);
  assert.equal(input.packets[0].pts, interval.from);
  assert.equal(input.packets[0].keyframe, true);
  assert.equal(info.startTimeSeconds, index.boundsOf(VIDEO).start);
});

test("a grid that begins at the first Cluster's timestamp is refused for the same file", async () => {
  // The refusal the start removes; passes on origin/main, where the start is 0.
  const container = await open(audioFirst());
  const { index, interval } = await segmentZero(container, 0);
  const input = index.inputFor({ trackId: VIDEO, ...interval, mode: "copy" });
  assert.equal(input.kind, "terminal");
  assert.equal(input.reason, "video-interval-has-no-decode-start");
});

test("a Matroska file whose first block is the picture's starts at the first Cluster's timestamp", async () => {
  const file = film({ ticks: 130, blocks: [block(VIDEO, 0, true), block(AUDIO, 0, true)] }, { later: false });
  const info = await (await open(file)).readMediaInfo();
  assert.ok(Math.abs(info.startTimeSeconds - 0.13) < 1e-9, `start was ${info.startTimeSeconds}`);
});

test("a Matroska file whose first block is the picture's records both tracks at the first Cluster's timestamp", { todo: "AC-6" }, async () => {
  const file = film({ ticks: 130, blocks: [block(VIDEO, 0, true), block(AUDIO, 0, true)] }, { later: false });
  const info = await (await open(file)).readMediaInfo();
  assert.equal(tableOf(info).length, 2);
  for (const entry of info.trackStarts) {
    assert.ok(Math.abs(entry.startSeconds - 0.13) < 1e-9, `${entry.type} was at ${entry.startSeconds}`);
    assert.equal(entry.source, "first-block");
  }
  assert.equal(info.startTimeSource, "first-block");
});

test("a picture absent from the first Cluster leaves the start at the first Cluster's timestamp", async () => {
  const info = await (await open(film({ ticks: 130, blocks: [block(AUDIO, 0, true), block(AUDIO, 32, true)] }))).readMediaInfo();
  assert.ok(Math.abs(info.startTimeSeconds - 0.13) < 1e-9, `start was ${info.startTimeSeconds}`);
});

test("a picture absent from the first Cluster has no entry, and never an entry of 0", { todo: "AC-6" }, async () => {
  const info = await (await open(film({ ticks: 130, blocks: [block(AUDIO, 0, true), block(AUDIO, 32, true)] }))).readMediaInfo();
  assert.equal(tableOf(info).length, 1);
  assert.deepEqual({ ...info.trackStarts[0], startSeconds: undefined }, { trackNumber: AUDIO, type: "audio", startSeconds: undefined, source: "first-block" });
  assert.ok(Math.abs(info.trackStarts[0].startSeconds - 0.13) < 1e-9, `sound was at ${info.trackStarts[0].startSeconds}`);
});

test("a soundtrack with a codec delay is recorded at its first block's time less the delay, as the packet index stamps it", { todo: "AC-6" }, async () => {
  const delayed = track(AUDIO, 2, "A_AC3", 32_000_000, [uintElement(CODEC_DELAY, 6_500_000)]);
  const container = await open(film({ blocks: [block(AUDIO, 0, true), block(VIDEO, 83, true), block(AUDIO, 32, true), block(VIDEO, 123, false)] }, { audio: delayed }));
  const info = await container.readMediaInfo();
  const index = await container.readPacketIndex();
  const audio = tableOf(info).find((entry) => entry.type === "audio");
  assert.ok(Math.abs(audio.startSeconds - -0.0065) < 1e-9, `audio was at ${audio.startSeconds}`);
  assert.equal(audio.startSeconds, index.boundsOf(AUDIO).start);
});

test("a track with a timestamp scale records its first block at the scaled relative time, as the packet index stamps it", { todo: "AC-6" }, async () => {
  const scale = Buffer.alloc(8);
  scale.writeDoubleBE(2);
  const scaled = track(VIDEO, 1, "V_VP8", 40_000_000, [element(TIMESTAMP_SCALE, scale)]);
  const file = buildMatroska({ tracks: [scaled, track(AUDIO, 2, "A_AC3", 32_000_000)], cues: null, durationTicks: 15083,
    clusters: [cluster(0, [block(AUDIO, 0, true), block(VIDEO, 42, true), block(VIDEO, 62, false)])] }).file;
  const container = await open(file);
  const info = await container.readMediaInfo();
  const index = await container.readPacketIndex();
  const video = tableOf(info).find((entry) => entry.type === "video");
  assert.ok(Math.abs(video.startSeconds - 0.084) < 1e-9, `picture was at ${video.startSeconds}`);
  assert.equal(video.startSeconds, index.boundsOf(VIDEO).start);
});

test("a block of a second soundtrack stands for neither the picture nor the first soundtrack", { todo: "AC-6" }, async () => {
  const second = track(3, 2, "A_AC3", 32_000_000);
  const file = film({ blocks: [block(3, 0, true), block(AUDIO, 10, true), block(VIDEO, 83, true), block(VIDEO, 123, false)] }, { extra: [second] });
  const info = await (await open(file)).readMediaInfo();
  const video = tableOf(info).find((entry) => entry.type === "video");
  assert.ok(Math.abs(video.startSeconds - 0.083) < 1e-9, `picture was at ${video.startSeconds}`);
  const sounds = tableOf(info).filter((entry) => entry.type === "audio");
  assert.deepEqual(sounds.map((entry) => entry.trackNumber), [AUDIO]);
  assert.ok(Math.abs(sounds[0].startSeconds - 0.01) < 1e-9, `sound was at ${sounds[0].startSeconds}`);
});

test("a Matroska file whose first Cluster's blocks have not arrived throws BytesUnavailable, caches nothing, and answers once they are held", { todo: "AC-6" }, async () => {
  const blocks = [block(AUDIO, 0, true), block(VIDEO, 83, true), block(AUDIO, 32, true), block(VIDEO, 123, false)];
  const file = film({ blocks });
  // Where the first Cluster's parts lie: its header (id and a four-byte size), its Timestamp, then the blocks.
  const clusterAt = file.indexOf(idBytes(ID.CLUSTER));
  const afterTimestamp = clusterAt + idBytes(ID.CLUSTER).length + 4 + uintElement(ID.TIMESTAMP, 0).length;
  const afterAudioBlock = afterTimestamp + blocks[0].length;
  const pictureBlockHeader = idBytes(ID.SIMPLE_BLOCK).length + 4;
  let heldUntil = afterTimestamp;
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => {
    if (end >= heldUntil) throw new BytesUnavailable(start, end, Math.max(0, heldUntil - start));
    return file.subarray(start, end + 1);
  } });
  await container.readTracks();
  // Nothing of the first Cluster after its Timestamp, then the sound's block but only the element header of the picture's.
  for (const until of [afterTimestamp, afterAudioBlock + pictureBlockHeader]) {
    heldUntil = until;
    await assert.rejects(container.readMediaInfo(), BytesUnavailable, `answered with the bytes held only to ${until}`);
    assert.ok(!container.mediaInfo, "an answer read without the first blocks was kept");
  }
  heldUntil = file.length;
  const info = await container.readMediaInfo();
  const trackStarts = tableOf(info);
  assert.equal(trackStarts.length, 2);
  const video = trackStarts.find((entry) => entry.type === "video");
  assert.ok(Math.abs(video.startSeconds - 0.083) < 1e-9, `picture was at ${video.startSeconds}`);
  assert.deepEqual({ ...video, startSeconds: undefined }, { trackNumber: VIDEO, type: "video", startSeconds: undefined, source: "first-block" });
  assert.deepEqual(trackStarts.find((entry) => entry.type === "audio"), { trackNumber: AUDIO, type: "audio", startSeconds: 0, source: "first-block" });
  assert.ok(Math.abs(info.startTimeSeconds - 0.083) < 1e-9, `start was ${info.startTimeSeconds}`);
});

test("a picture whose timestamp scale is not a finite number has no entry, and the start stays at the first Cluster's timestamp", { todo: "AC-6" }, async () => {
  for (const factor of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const scale = Buffer.alloc(8);
    scale.writeDoubleBE(factor);
    const broken = track(VIDEO, 1, "V_VP8", 40_000_000, [element(TIMESTAMP_SCALE, scale)]);
    const file = buildMatroska({ tracks: [broken, track(AUDIO, 2, "A_AC3", 32_000_000)], cues: null, durationTicks: 15083,
      clusters: [cluster(130, [block(AUDIO, 0, true), block(VIDEO, 83, true), block(AUDIO, 32, true), block(VIDEO, 123, false)])] }).file;
    const info = await (await open(file)).readMediaInfo();
    const trackStarts = tableOf(info);
    assert.equal(trackStarts.find((entry) => entry.type === "video"), undefined, `a picture entry was recorded for scale ${factor}: ${JSON.stringify(trackStarts)}`);
    const audio = trackStarts.find((entry) => entry.type === "audio");
    assert.ok(Math.abs(audio?.startSeconds - 0.13) < 1e-9, `the sound entry was ${JSON.stringify(audio)} for scale ${factor}`);
    assert.ok(Math.abs(info.startTimeSeconds - 0.13) < 1e-9, `start was ${info.startTimeSeconds} for scale ${factor}`);
  }
});
