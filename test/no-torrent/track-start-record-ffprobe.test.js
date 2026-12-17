/**
 * @file Where each stream the packet probe reports starts, and the timeline
 * start that follows from the picture's (torrent-tv/meta#502, OpenSpec change
 * `track-start-record`, AC-9).
 *
 * The probe is a fake that answers the records `ffprobe` prints; no process
 * starts. A test marked `todo` fails on `origin/main` for the reason its AC
 * names; one with no marker passes there and says what it keeps unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";

/** The streams statement of a file with a picture (stream 0) and a sound (stream 1). */
function records({ format = "0.000000", video = "0.000000", audio = "0.000000", duration = "5.000000" }) {
  return [
    { kind: "stream", index: "0", codec_type: "video", codec_name: "vp8", width: "64", height: "64", r_frame_rate: "10/1", has_b_frames: "0", start_time: video },
    { kind: "stream", index: "1", codec_type: "audio", codec_name: "mp3", sample_rate: "48000", channels: "2", start_time: audio },
    { kind: "format", format_name: "other", start_time: format, duration }
  ];
}

async function open(starts) {
  return ContainerFactory.create({ fileSize: 30, readRange: async (a, b) => Buffer.alloc(b - a + 1),
    probe: async () => ({ kind: "result", value: records(starts) }) });
}

const entryOf = (info, type) => {
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  return info.trackStarts.find((entry) => entry.type === type);
};

test("a probed file whose picture starts at 0.12 s starts its timeline there, from the probe's stream start", { todo: "AC-9" }, async () => {
  const container = await open({ video: "0.120000" });
  const info = await container.readMediaInfo();
  assert.equal(container.formatName, "ffprobe");
  assert.equal(info.startTimeSeconds, 0.12);
  assert.equal(info.startTimeSource, "probe-stream");
});

test("a probed file whose picture starts at 0.12 s records the picture there and the sound at 0", { todo: "AC-9" }, async () => {
  const info = await (await open({ video: "0.120000" })).readMediaInfo();
  assert.deepEqual(entryOf(info, "video"), { trackNumber: 1, type: "video", startSeconds: 0.12, source: "probe-stream" });
  assert.deepEqual(entryOf(info, "audio"), { trackNumber: 2, type: "audio", startSeconds: 0, source: "probe-stream" });
});

test("a probed file whose streams all start at the format's start keeps that start", async () => {
  const info = await (await open({ format: "0.080000", video: "0.080000", audio: "0.080000" })).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0.08);
});

test("a probed file whose streams all start at the format's start records each stream there", { todo: "AC-9" }, async () => {
  const info = await (await open({ format: "0.080000", video: "0.080000", audio: "0.080000" })).readMediaInfo();
  assert.deepEqual(entryOf(info, "video"), { trackNumber: 1, type: "video", startSeconds: 0.08, source: "probe-stream" });
  assert.equal(info.startTimeSeconds, 0.08);
});

test("a probed file whose picture states no start keeps the format's start", async () => {
  const info = await (await open({ format: "0.050000", video: "N/A", audio: "0.050000" })).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0.05);
});

test("a probed file whose picture states no start has no picture entry, and never an entry of 0", { todo: "AC-9" }, async () => {
  const info = await (await open({ format: "0.050000", video: "N/A", audio: "0.050000" })).readMediaInfo();
  assert.equal(entryOf(info, "video"), undefined);
  assert.deepEqual(entryOf(info, "audio"), { trackNumber: 2, type: "audio", startSeconds: 0.05, source: "probe-stream" });
});

test("a probed file whose picture starts at 0.53 s counts its duration from the picture's start", { todo: "AC-9" }, async () => {
  const info = await (await open({ video: "0.530000", audio: "0.000000", duration: "2.490000" })).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0.53);
  assert.equal(info.durationSeconds, 2.49 - 0.53);
});

test("a probed file whose format starts before its picture counts its duration from the probe's end of file", { todo: "AC-9" }, async () => {
  // The probe's end of the file is format.start_time + format.duration = 0.25 + 2.5; the picture starts at 0.5 s.
  const info = await (await open({ format: "0.250000", audio: "0.250000", video: "0.500000", duration: "2.500000" })).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0.5);
  assert.equal(info.durationSeconds, 0.25 + 2.5 - 0.5);
});
