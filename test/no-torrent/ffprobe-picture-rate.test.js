/**
 * @file The `ffprobe` reader states a picture's rate from `r_frame_rate`, or, when that is `0/0`, from
 * `avg_frame_rate`, which the probe now asks for (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`,
 * AC-15).
 *
 * The probe's answer is a list of records as `probePackets` parses them; the process that would produce it is a fake.
 * No ffprobe, no torrent.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { probePackets } from "../../services/media/probe-packets.js";

/** The picture track a container reading these stream records gives. */
async function pictureOf(video) {
  const records = [
    { kind: "stream", index: "0", codec_type: "video", codec_name: "vp8", width: "64", height: "64", has_b_frames: "0", ...video },
    { kind: "format", format_name: "other", start_time: "0", duration: "0.2" }
  ];
  const bytes = Buffer.alloc(30);
  const container = await ContainerFactory.create({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1),
    probe: async () => ({ kind: "result", value: records }) });
  return (await container.readTracks()).find((track) => track.type === "video");
}

test("a stream whose r_frame_rate is 0/0 takes its rate from avg_frame_rate", { todo: "AC-15" }, async () => {
  const video = await pictureOf({ r_frame_rate: "0/0", avg_frame_rate: "24000/1001" });
  assert.equal(video.fps, 24000 / 1001);
  assert.equal(video.fpsSource, "ffprobe");
});

test("a stream whose r_frame_rate states a rate keeps it over avg_frame_rate", { todo: "AC-15" }, async () => {
  const video = await pictureOf({ r_frame_rate: "25/1", avg_frame_rate: "24000/1001" });
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "ffprobe");
});

test("a stream with r_frame_rate and no avg_frame_rate reads r_frame_rate", async () => {
  assert.equal((await pictureOf({ r_frame_rate: "10/1" })).fps, 10);
});

test("a stream whose r_frame_rate and avg_frame_rate are both 0/0 states no rate", async () => {
  const video = await pictureOf({ r_frame_rate: "0/0", avg_frame_rate: "0/0" });
  assert.equal(video.fps, null);
});

test("a stream whose r_frame_rate is absent and avg_frame_rate is 0/0 states no rate", async () => {
  assert.equal((await pictureOf({ avg_frame_rate: "0/0" })).fps, null);
});

test("a stream with an avg_frame_rate that has a zero numerator or a zero denominator states no rate", async () => {
  assert.equal((await pictureOf({ r_frame_rate: "0/0", avg_frame_rate: "0/1" })).fps, null);
  assert.equal((await pictureOf({ r_frame_rate: "0/0", avg_frame_rate: "30/0" })).fps, null);
});

test("a stream that states no rate has no rate source", { todo: "AC-15" }, async () => {
  assert.equal((await pictureOf({ r_frame_rate: "0/0", avg_frame_rate: "0/0" })).fpsSource, null);
});

test("the streams probe asks ffprobe for avg_frame_rate beside r_frame_rate", { todo: "AC-15" }, async () => {
  const calls = [];
  const spawnProcess = (binary, args) => {
    calls.push({ binary, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.end();
      child.stderr.end();
      child.emit("close", 0);
    });
    return child;
  };
  await probePackets({ url: "http://127.0.0.1:9/none", statement: "streams", ffprobeBin: "ffprobe-chosen", spawnProcess });
  assert.equal(calls.length, 1);
  const entries = calls[0].args[calls[0].args.indexOf("-show_entries") + 1];
  const streamFields = /^stream=([^:]*)/.exec(entries)[1].split(",");
  assert.ok(streamFields.includes("r_frame_rate"), `the stream fields were ${streamFields}`);
  assert.ok(streamFields.includes("avg_frame_rate"), `the stream fields were ${streamFields}`);
});
