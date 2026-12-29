/**
 * @file A Matroska video track that states no rate takes it from the `Tags` statistics mkvmerge writes: the frames the
 * track holds over its duration (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, AC-11).
 *
 * Fixtures are built byte by byte: a track table with `TrackUID`s and a `Tags` element after the Clusters, read through
 * `readTracks()`. No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { blocksAt, cluster } from "./helpers/matroska-blocks.js";
import { ID, buildMatroska, element, invalidIntegers } from "./helpers/matroska-file.js";
import { audioEntry, videoEntry } from "./helpers/matroska-tracks.js";

const ID_TAGS = 0x1254c367;
const VIDEO_UID = Buffer.from("9f3a51c2d4e6b708", "hex");
const AUDIO_UID = Buffer.from("e1d2c3b4a5968778", "hex");
const OTHER_UID = Buffer.from("0123456789abcdef", "hex");

const simpleTag = (name, value) => element(0x67c8, Buffer.concat([element(0x45a3, Buffer.from(name)), element(0x4487, Buffer.from(value))]));

/**
 * mkvmerge's statistics tag for one track: `Targets` naming the track by `TagTrackUID`, then the tags it states.
 *
 * @param {Buffer} uid
 * @param {Record<string, string>} tags
 */
const statistics = (uid, tags) => element(0x7373, Buffer.concat([
  element(0x63c0, Buffer.concat([element(0x68ca, Buffer.from([50])), element(0x63c5, uid)])),
  ...Object.entries(tags).map(([name, value]) => simpleTag(name, value))
]));

/**
 * The picture track `readTracks()` reads from a file whose video track is `picture` and whose `Tags` hold `tags`.
 *
 * @param {Buffer[]} tags - `Tag` elements.
 * @param {object} [options]
 * @param {object} [options.picture] - Options of `videoEntry`.
 * @param {Buffer[]} [options.fields] - Elements behind those of the picture's `TrackEntry`.
 */
async function pictureOf(tags, { picture = {}, fields = [] } = {}) {
  const { file } = buildMatroska({
    tracks: [
      element(ID.TRACK_ENTRY, Buffer.concat([videoEntry({ number: 1, codecId: "V_MPEG2", uid: VIDEO_UID, ...picture }).subarray(5), ...fields])),
      audioEntry({ number: 2, uid: AUDIO_UID })
    ],
    clusters: [{ ticks: 0, data: element(ID.TIMESTAMP, Buffer.from([0])) }],
    cues: null,
    trailingElements: [{ id: ID_TAGS, bytes: element(ID_TAGS, Buffer.concat(tags)) }]
  });
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => file.subarray(start, end + 1) });
  const tracks = await container.readTracks();
  return { video: tracks.find((track) => track.type === "video"), audio: tracks.find((track) => track.type === "audio") };
}

const near = (actual, expected) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `rate ${actual}, wanted ${expected}`);

const FRAMES = { NUMBER_OF_FRAMES: "2400", DURATION: "00:01:40.100000000" };

test("a track that states no rate takes the frames of its statistics over their duration", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, FRAMES)]);
  near(video.fps, 2400 / 100.1);
  assert.equal(video.fpsSource, "frame count");
});

test("the duration's hours and minutes count: 90000 frames in 01:02:30 are 24 a second", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "90000", DURATION: "01:02:30.000000000" })]);
  near(video.fps, 24);
});

test("a statistics tag with a bit rate gives the rate and the frame count both", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, { BPS: "4812345", NUMBER_OF_BYTES: "123", ...FRAMES })]);
  assert.equal(video.bitrateKbps, 4812.345);
  near(video.fps, 2400 / 100.1);
});

test("the statistics of another track's UID give this track no rate", async () => {
  const { video } = await pictureOf([statistics(OTHER_UID, FRAMES)]);
  assert.equal(video.fps, null);
});

test("the statistics of the soundtrack's UID give the picture no rate and the soundtrack none", async () => {
  const { video, audio } = await pictureOf([statistics(AUDIO_UID, FRAMES)]);
  assert.equal(video.fps, null);
  assert.equal(audio.fps ?? null, null);
});

for (const [name, tags] of [
  ["a zero frame count", { NUMBER_OF_FRAMES: "0", DURATION: "00:01:40.100000000" }],
  ["a zero duration", { NUMBER_OF_FRAMES: "2400", DURATION: "00:00:00.000000000" }],
  ["no frame count", { DURATION: "00:01:40.100000000" }],
  ["no duration", { NUMBER_OF_FRAMES: "2400" }],
  ["a frame count that is not a number", { NUMBER_OF_FRAMES: "many", DURATION: "00:01:40.100000000" }],
  ["a negative frame count", { NUMBER_OF_FRAMES: "-2400", DURATION: "00:01:40.100000000" }],
  ["a duration that is not a time", { NUMBER_OF_FRAMES: "2400", DURATION: "long" }],
  ["a duration with letters in its minutes", { NUMBER_OF_FRAMES: "2400", DURATION: "00:xx:40.100000000" }],
  ["a frame count with a fraction", { NUMBER_OF_FRAMES: "2400.5", DURATION: "00:01:40.100000000" }],
  ["a frame count written in hexadecimal", { NUMBER_OF_FRAMES: "0x960", DURATION: "00:01:40.100000000" }],
  ["a frame count written with an exponent", { NUMBER_OF_FRAMES: "1e3", DURATION: "00:01:40.100000000" }],
  ["a duration with text before the time", { NUMBER_OF_FRAMES: "2400", DURATION: "about 00:01:40.100000000" }],
  ["a duration with text after the time", { NUMBER_OF_FRAMES: "2400", DURATION: "00:01:40.100000000 s" }]
]) {
  test(`${name} gives no rate`, async () => {
    const { video } = await pictureOf([statistics(VIDEO_UID, tags)]);
    assert.equal(video.fps, null);
  });
}

test("a file with no statistics tag gives no rate", async () => {
  const { video } = await pictureOf([]);
  assert.equal(video.fps, null);
});

test("DefaultDuration wins over the statistics", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "2400", DURATION: "00:01:40.000000000" })], { picture: { defaultDuration: 40_000_000 } });
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("a codec header's rate wins over the statistics", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, FRAMES)], { picture: { codecId: "V_MPEG4/ISO/AVC", codecPrivate: avcConfiguration() } });
  assert.equal(video.fps, 25, "the SPS fixes 25 frames a second");
  assert.equal(video.fpsSource, "codec header");
});

// ---------------------------------------------------------------------------
// Tag text is untrusted: a value that overflows is no rate
// ---------------------------------------------------------------------------

const DURATION = "00:01:40.100000000";

/**
 * The picture track after `readTracks()` and `readMediaInfo()` of a file whose blocks are at 25 frames a second, `before`
 * being what stands in their Cluster ahead of its Timestamp.
 */
async function measuredWith(tags, { before = [] } = {}) {
  const { data, ...blocks } = cluster({ ticks: 0, blocks: blocksAt([0, 40, 80, 120]) });
  const { file } = buildMatroska({
    tracks: [videoEntry({ number: 1, codecId: "V_VP9", uid: VIDEO_UID }), audioEntry({ number: 2, uid: AUDIO_UID })],
    clusters: [{ ...blocks, data: Buffer.concat([...before, data]) }],
    cues: null,
    trailingElements: [{ id: ID_TAGS, bytes: element(ID_TAGS, Buffer.concat(tags)) }]
  });
  const container = new MatroskaContainer({ fileSize: file.length, readRange: async (start, end) => file.subarray(start, end + 1) });
  await container.readTracks();
  await container.readMediaInfo();
  return (await container.readTracks()).find((track) => track.type === "video");
}

for (const [name, frames] of [
  ["309 digits, which are Infinity as a Number", "9".repeat(309)],
  ["more digits than a double holds", "1".repeat(400)],
  ["Number.MAX_SAFE_INTEGER + 1", String(Number.MAX_SAFE_INTEGER + 1)]
]) {
  test(`a frame count of ${name} gives no rate`, async () => {
    const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: frames, DURATION })]);
    assert.equal(video.fps, null);
  });
}

test("a frame count of Number.MAX_SAFE_INTEGER is a count: its rate is finite and positive", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: String(Number.MAX_SAFE_INTEGER), DURATION })]);
  near(video.fps, Number.MAX_SAFE_INTEGER / 100.1);
});

for (const [name, duration] of [
  ["hours of 309 digits, which are Infinity as a Number", `${"9".repeat(309)}:00:00.000000000`],
  ["hours of 400 digits", `${"1".repeat(400)}:00:00.000000000`]
]) {
  test(`a duration of ${name} gives no rate`, async () => {
    const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "2400", DURATION: duration })]);
    assert.equal(video.fps, null);
  });
}

test("a duration of a fraction of zeros with a last digit, which is 0 as a Number, gives no rate", async () => {
  const { video } = await pictureOf([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "2400", DURATION: `00:00:00.${"0".repeat(400)}1` })]);
  assert.equal(video.fps, null);
});

test("a frame count of Infinity leaves the later source its turn: the block times give the rate, not Infinity", async () => {
  const video = await measuredWith([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "9".repeat(309), DURATION })]);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a duration that overflows leaves the later source its turn: the block times give the rate, not zero", async () => {
  const video = await measuredWith([statistics(VIDEO_UID, { NUMBER_OF_FRAMES: "2400", DURATION: `${"9".repeat(309)}:00:00.000000000` })]);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a track whose TrackUID is no integer takes no statistics", async () => {
  for (const [form, uid] of Object.entries(invalidIntegers(0x73c5, VIDEO_UID))) {
    const { video } = await pictureOf([statistics(VIDEO_UID, { BPS: "8000", ...FRAMES })], { picture: { uid: null }, fields: [uid] });
    assert.deepEqual([video.fps, video.bitrateKbps ?? null], [null, null], form);
  }
});

test("a Cluster with a Timestamp that is no integer gives no rate from its block times", async () => {
  const longer = invalidIntegers(ID.TIMESTAMP, Buffer.from([1]))["nine bytes"];
  near((await measuredWith([])).fps, 25);
  assert.equal((await measuredWith([], { before: [longer] })).fps, null);
});
