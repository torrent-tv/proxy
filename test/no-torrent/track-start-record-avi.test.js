/**
 * @file Where an AVI stream's first frame is, and the timeline start that
 * follows from the picture's (torrent-tv/meta#502, OpenSpec change
 * `track-start-record`, AC-7).
 *
 * The AVI states each stream's `dwStart`; the packet index (`idx1`) starts each
 * stream's clock there, with the rule that a start over 3600 s is 0. A test
 * marked `todo` fails on `origin/main` for the reason its AC names; one with no
 * marker passes there and says what it keeps unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { AviContainer } from "../../services/media/container/AviContainer.js";

/** A RIFF chunk: id, little-endian size, body, and the pad byte an odd body takes. */
function riff(id, body) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from(id, "latin1"), size, body, Buffer.alloc(body.length & 1)]);
}

const list = (type, ...parts) => riff("LIST", Buffer.concat([Buffer.from(type, "latin1"), ...parts]));

function streamHeader({ type, scale, rate, start, length, sampleSize = 0 }) {
  const strh = Buffer.alloc(56);
  strh.write(type, 0, "latin1");
  strh.writeUInt32LE(scale, 20);
  strh.writeUInt32LE(rate, 24);
  strh.writeUInt32LE(start, 28);
  strh.writeUInt32LE(length, 32);
  strh.writeUInt32LE(sampleSize, 44);
  return strh;
}

const bitmap = () => {
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(64, 4);
  strf.writeInt32LE(48, 8);
  strf.write("MJPG", 16, "latin1");
  return strf;
};

const wave = () => {
  const strf = Buffer.alloc(16);
  strf.writeUInt16LE(0x55, 0);
  strf.writeUInt16LE(2, 2);
  strf.writeUInt32LE(48_000, 4);
  strf.writeUInt32LE(16_000, 8);
  strf.writeUInt16LE(1152, 12);
  return strf;
};

const FRAMES = 10;

/**
 * An indexed AVI of ten picture frames (1/25 s each, every one a keyframe) and
 * ten MP3 frames (1152 samples at 48000), interleaved, with `idx1`.
 *
 * @param {{ videoStart: number | null, audioStart: number, videoSampleSize?: number }} starts - `dwStart` of each stream; no picture stream for a null `videoStart`; `dwSampleSize` of the picture stream.
 */
function avi({ videoStart, audioStart, videoSampleSize = 0 }) {
  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(40_000, 0);
  avih.writeUInt32LE(FRAMES, 16);
  const declared = [];
  if (videoStart !== null) declared.push(["00dc", list("strl", riff("strh", streamHeader({ type: "vids", scale: 1, rate: 25, start: videoStart, length: FRAMES, sampleSize: videoSampleSize })), riff("strf", bitmap()))]);
  const audioId = `0${declared.length}wb`;
  declared.push([audioId, list("strl", riff("strh", streamHeader({ type: "auds", scale: 1152, rate: 48_000, start: audioStart, length: FRAMES })), riff("strf", wave()))]);
  const hdrl = list("hdrl", riff("avih", avih), ...declared.map(([, stream]) => stream));
  const chunks = [];
  const entries = [];
  let offset = 4;
  for (let frame = 0; frame < FRAMES; frame++) {
    for (const [id] of declared) {
      const flags = 0x10;
      const chunk = riff(id, Buffer.alloc(4, frame + 1));
      const entry = Buffer.alloc(16);
      entry.write(id, 0, "latin1");
      entry.writeUInt32LE(flags, 4);
      entry.writeUInt32LE(offset, 8);
      entry.writeUInt32LE(4, 12);
      entries.push(entry);
      chunks.push(chunk);
      offset += chunk.length;
    }
  }
  const movi = list("movi", ...chunks);
  const body = Buffer.concat([Buffer.from("AVI ", "latin1"), hdrl, movi, riff("idx1", Buffer.concat(entries))]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from("RIFF", "latin1"), size, body]);
}

async function open(file) {
  return new AviContainer({ fileSize: file.length, readRange: async (start, end) => file.subarray(start, end + 1) });
}

const entryOf = (info, type) => {
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  return info.trackStarts.find((entry) => entry.type === type);
};

test("an AVI whose picture has dwStart 2 at 1/25 records the picture at 0.08 s from its stream header", { todo: "AC-7" }, async () => {
  const info = await (await open(avi({ videoStart: 2, audioStart: 0 }))).readMediaInfo();
  assert.deepEqual(entryOf(info, "video"), { trackNumber: 0, type: "video", startSeconds: 2 * (1 / 25), source: "stream-header" });
  assert.deepEqual(entryOf(info, "audio"), { trackNumber: 1, type: "audio", startSeconds: 0, source: "stream-header" });
});

test("an AVI starts its timeline at its picture's start, which is the first picture packet's time in the index", { todo: "AC-7" }, async () => {
  const container = await open(avi({ videoStart: 2, audioStart: 0 }));
  const info = await container.readMediaInfo();
  const keyframes = await container.readKeyframeIndex();
  assert.equal(keyframes.times[0], 2 * (1 / 25));
  assert.equal(info.startTimeSeconds, keyframes.times[0]);
  assert.equal(info.startTimeSource, "stream-header");
});

test("an AVI whose audio alone is delayed starts its timeline at 0 and records the audio's own start", async () => {
  const info = await (await open(avi({ videoStart: 0, audioStart: 3 }))).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0);
});

test("an AVI whose audio alone is delayed records the audio at its start and the picture at 0", { todo: "AC-7" }, async () => {
  const info = await (await open(avi({ videoStart: 0, audioStart: 3 }))).readMediaInfo();
  assert.equal(entryOf(info, "video").startSeconds, 0);
  const audio = entryOf(info, "audio");
  assert.ok(Math.abs(audio.startSeconds - 3 * (1152 / 48_000)) < 1e-9, `audio was at ${audio.startSeconds}`);
  assert.equal(audio.source, "stream-header");
});

test("an AVI whose picture stream has a sample size records the picture at the first picture time the index states", { todo: "AC-7" }, async () => {
  // The media info's picture start and the index's first keyframe are one number, whatever the sample size does to the index's clock.
  const container = await open(avi({ videoStart: 2, audioStart: 0, videoSampleSize: 2 }));
  const info = await container.readMediaInfo();
  const first = (await container.readKeyframeIndex()).times[0];
  assert.equal(entryOf(info, "video").startSeconds, first, "the picture entry is not the first keyframe time");
  assert.equal(info.startTimeSeconds, first, "the timeline start is not the first keyframe time");
});

test("an AVI whose picture starts past 3600 s starts at 0 in the media info and in the index", async () => {
  // The index treats such a start as 0 (FFmpeg's rule); passes on origin/main.
  const container = await open(avi({ videoStart: 3601 * 25, audioStart: 0 }));
  const info = await container.readMediaInfo();
  assert.equal(info.startTimeSeconds, 0);
  assert.equal((await container.readKeyframeIndex()).times[0], 0);
});

test("an AVI whose picture starts past 3600 s records the picture at 0, as the index does", { todo: "AC-7" }, async () => {
  const info = await (await open(avi({ videoStart: 3601 * 25, audioStart: 0 }))).readMediaInfo();
  assert.deepEqual(entryOf(info, "video"), { trackNumber: 0, type: "video", startSeconds: 0, source: "stream-header" });
});

test("an AVI whose picture starts at exactly 3600 s keeps that start in the media info and in the index", { todo: "AC-7" }, async () => {
  const container = await open(avi({ videoStart: 3600 * 25, audioStart: 0 }));
  const info = await container.readMediaInfo();
  assert.equal(entryOf(info, "video").startSeconds, 3600);
  assert.equal(info.startTimeSeconds, 3600);
  assert.equal((await container.readKeyframeIndex()).times[0], 3600);
});

test("an AVI whose streams all start at 0 keeps its timeline at 0", async () => {
  const container = await open(avi({ videoStart: 0, audioStart: 0 }));
  const info = await container.readMediaInfo();
  assert.equal(info.startTimeSeconds, 0);
  assert.equal((await container.readKeyframeIndex()).times[0], 0);
});

test("an AVI with no picture starts its timeline at 0, whatever its sound's start", async () => {
  const info = await (await open(avi({ videoStart: null, audioStart: 3 }))).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0);
});
