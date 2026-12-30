/**
 * @file FFmpeg's own files, for the search of a transport stream's first packet (torrent-tv/meta#588, AC 24, OpenSpec
 * change `transport-stream-start`): its transport streams are read from behind other bytes, and its files of the formats
 * that go to ffprobe still go there. All inputs are synthetic lavfi sources. No torrent classes, clients or URLs.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import ffmpegBin from "ffmpeg-static";

import { ContainerFactory } from "../../services/media/container/ContainerFactory.js";
import { FfprobeContainer } from "../../services/media/container/FfprobeContainer.js";
import { MpegTsContainer } from "../../services/media/container/MpegTsContainer.js";
import { noise } from "./helpers/mpeg-ts-film.js";

const PICTURE = ["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=25"];
const SOUND = ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"];
const BOTH = [...PICTURE, ...SOUND];
/** A size and layout that the DV and GXF writers accept. */
const TAPE = ["-s", "720x576", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le"];

/** The bytes FFmpeg writes for these sources and options. */
async function written(t, args) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "torrent-tv-ts-start-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "media.bin");
  const run = spawnSync(ffmpegBin, ["-hide_banner", "-loglevel", "error", ...args, file], { windowsHide: true, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return fs.readFile(file);
}

const containerOf = (bytes) => ContainerFactory.create({ fileSize: bytes.length,
  readRange: async (start, end) => bytes.subarray(start, end + 1), probe: async () => { throw new Error("Nothing is probed here."); } });

/** The tracks, the times and every packet of a transport stream, byte addresses `front` bytes lower. */
async function readingOf(bytes, front = 0) {
  const container = await containerOf(bytes);
  assert.ok(container instanceof MpegTsContainer, `read by ${container?.constructor.name}`);
  const tracks = await container.readTracks();
  const index = await container.readPacketIndex();
  return {
    info: await container.readMediaInfo(),
    tracks: tracks.map(({ trackNumber, type, codecId }) => {
      const { start, end } = index.boundsOf(trackNumber);
      const input = index.inputFor({ trackId: trackNumber, from: start, to: end });
      return { type, codecId, packets: [...input.packets].map(({ pts, dts, duration, keyframe, ranges }) =>
        ({ pts, dts, duration, keyframe, ranges: ranges.map(([a, b]) => [a - front, b - front]) })) };
    })
  };
}

for (const [width, mode] of [[188, []], [192, ["-mpegts_m2ts_mode", "1"]]]) {
  test(`FFmpeg's stream of ${width} bytes a packet behind 1,000 bytes reads as alone`, async (t) => {
    const bytes = await written(t, [...BOTH, "-t", "2", "-c:v", "libx264", "-c:a", "ac3", ...mode, "-f", "mpegts"]);
    const expected = await readingOf(bytes);
    assert.equal(expected.tracks.length, 2);
    assert.deepEqual(await readingOf(Buffer.concat([noise(1000), bytes]), 1000), expected);
  });
}

const PROBED = [
  ["ogg", BOTH, ["-c:v", "libtheora", "-c:a", "libvorbis"]], ["flv", BOTH, ["-c:v", "libx264", "-c:a", "aac"]],
  ["mxf", BOTH, ["-c:v", "mpeg2video", "-c:a", "pcm_s16le"]], ["rm", BOTH, ["-c:v", "rv10", "-c:a", "ac3"]],
  ["mpeg2video", PICTURE, ["-c:v", "mpeg2video"]], ["adts", SOUND, ["-c:a", "aac"]], ["latm", SOUND, ["-c:a", "aac"]],
  ["ac3", SOUND, []], ["eac3", SOUND, []], ["dts", SOUND, ["-ac", "2", "-strict", "-2", "-c:a", "dca"]],
  ["flac", SOUND, []], ["mp3", SOUND, []], ["wav", SOUND, []], ["w64", SOUND, []], ["spdif", SOUND, ["-c:a", "ac3"]],
  ["truehd", SOUND, ["-ac", "2", "-strict", "-2", "-c:a", "truehd"]], ["mlp", SOUND, ["-ac", "2", "-strict", "-2", "-c:a", "mlp"]],
  ["m4v", PICTURE, ["-c:v", "mpeg4"]], ["obu", PICTURE, ["-c:v", "libaom-av1", "-cpu-used", "8"]], ["aiff", SOUND, []],
  ["au", SOUND, []], ["caf", SOUND, []], ["voc", SOUND, ["-ar", "8000", "-c:a", "pcm_u8"]], ["h264", PICTURE, ["-c:v", "libx264"]],
  ["hevc", PICTURE, ["-c:v", "libx265", "-x265-params", "pools=1:frame-threads=1:wpp=0:log-level=error"]],
  ["ivf", PICTURE, ["-c:v", "libvpx-vp9"]], ["nut", BOTH, ["-c:v", "libx264", "-c:a", "aac"]],
  ["wtv", BOTH, ["-c:v", "mpeg2video", "-c:a", "mp2"]], ["gxf", BOTH, [...TAPE, "-c:v", "mpeg2video", "-ac", "1"]],
  ["dv", BOTH, [...TAPE, "-c:v", "dvvideo", "-ac", "2"]], ["tta", SOUND, []], ["wv", SOUND, []]
];

for (const [format, sources, options] of PROBED) {
  test(`FFmpeg's ${format} file still goes to ffprobe`, async (t) => {
    const bytes = await written(t, [...sources, "-t", "2", "-threads", "1", ...options, "-f", format]);
    const container = await containerOf(bytes);
    assert.ok(container instanceof FfprobeContainer, `read by ${container?.constructor.name}`);
  });
}
