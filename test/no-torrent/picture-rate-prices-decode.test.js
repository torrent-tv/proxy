/**
 * @file The Laputa shape is priced (torrent-tv/meta#520, OpenSpec changes
 * `source-picture-rate` and `picture-rate-from-timing`).
 *
 * Field 2026-12-19: an MPEG-2 film of 720x480 in a Matroska file, 7603 kbps, on a
 * host that had measured its MPEG-2 decoding at startup, was refused with "no output
 * suits this viewer — the output has no measured encoding cost". The track states
 * its picture rate as `DefaultDuration` 41708333 ns and nothing else, the reader
 * gave it no rate, so decoding had no price and no re-encode of it had one.
 *
 * The chain under test, each link the real one: the Matroska bytes through
 * `readTracks`, `playbackDeclarations`, `sourceDecodeCharacteristics`, and the
 * candidate's price from `EncodeCost.loadForCandidate` on a fake calibrated host.
 * The bytes are built here; no ffmpeg, no torrent.
 *
 * Part 2 (AC-17): the same track with no `DefaultDuration` gets its rate from the
 * timestamps of the blocks of its first Cluster, through the real orchestrator's
 * `readPlaybackDeclarations`, and is priced the same.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { playbackDeclarations } from "../../services/media/playback-declarations.js";
import { SourceFile, sourceDecodeCharacteristics } from "../../services/media/SourceFile.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { blocksAt, cluster, decodeOrderTimes, simpleBlock } from "./helpers/matroska-blocks.js";
import { buildMatroska } from "./helpers/matroska-file.js";
import { audioEntry, tracksOf, videoEntry } from "./helpers/matroska-tracks.js";
import { outputSpec } from "./helpers/output-spec.js";

const WIDTH = 720;
const HEIGHT = 480;
const FILM_NANOSECONDS = 41_708_333;
const FILM_FPS = 1e9 / FILM_NANOSECONDS;
const BITRATE_KBPS = 7603;

/** The MPEG-2 decode model this host measured at startup (field log, 2026-12-19). */
const MPEG2_DECODE_MODEL = { pixelTerm: 0.001439, bitrateTerm: 0.005817, constantTerm: 0 };

/** The output asked for: 360x240 at 24 frames a second, libx264 at its fastest setting. */
const OUTPUT = { width: 360, height: 240, fps: 24 };
const OUTPUT_PIXELS_PER_SEC = OUTPUT.width * OUTPUT.height * OUTPUT.fps;
/** The host encodes that size at twenty times realtime. */
const ENCODE_SPEED = 20;
const BENCHMARK = [{
  preset: "ultrafast",
  pixelsPerSec: OUTPUT_PIXELS_PER_SEC * ENCODE_SPEED,
  bySize: [{ width: OUTPUT.width, height: OUTPUT.height, pixelsPerSec: OUTPUT_PIXELS_PER_SEC * ENCODE_SPEED }],
  interpolationError: null
}];

/** The file as the plan declares it, read from bytes of the Laputa shape; `entries` replace the picture's. */
async function declared(videoOptions = { defaultDuration: FILM_NANOSECONDS }) {
  const tracks = await tracksOf(
    videoEntry({ codecId: "V_MPEG2", width: WIDTH, height: HEIGHT, ...videoOptions }),
    audioEntry({ codecId: "A_AC3" })
  );
  return playbackDeclarations({ tracks, media: { format: "matroska", durationSeconds: 5400, bitrateKbps: BITRATE_KBPS } });
}

/** What the plan stores about the picture, and what a session reads back of it. */
function mediaInfoOf(facts) {
  return { width: facts.videoWidth, height: facts.videoHeight, fps: facts.fps, bitrateKbps: facts.bitrateKbps, codec: facts.videoCodec };
}

function fileOf(facts) {
  const file = new SourceFile({ sourceKey: "laputa", fileIndex: 0, name: "Laputa_the_Castle_in_the_Sky.mkv" });
  file.media = mediaInfoOf(facts);
  return file;
}

function costOnCalibratedHost() {
  return new EncodeCost({
    outputs: { familyOf: () => [], outputsOn: () => [], values: () => [], variantHeightOf: () => 0 },
    host: () => ({ benchmark: BENCHMARK, decodeModel: MPEG2_DECODE_MODEL, contentionPenalties: null,
      availability: { known: true, share: 1 }, encoderKind: "software" }),
    runningEncoders: () => 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0,
    runsFor: () => [],
    stateFor: () => "IDLE"
  });
}

const candidate = () => outputSpec({ transcodeVideo: true, ...OUTPUT, preset: "ultrafast" });

test("the plan declares the picture rate of an MPEG-2 track that states only DefaultDuration", async () => {
  const facts = await declared();
  assert.equal(facts.videoCodec, "mpeg2video");
  assert.deepEqual([facts.videoWidth, facts.videoHeight, facts.bitrateKbps], [WIDTH, HEIGHT, BITRATE_KBPS]);
  assert.ok(Math.abs(facts.fps - FILM_FPS) < 1e-9, `fps was ${facts.fps}`);
});

test("the Laputa shape states what decoding it costs per second, in the units the fitted model takes", async () => {
  const source = sourceDecodeCharacteristics(mediaInfoOf(await declared()));
  assert.notEqual(source, null, "a decode cost exists");
  // Float arithmetic: the rate is 1e9 / ns here and 1 / (ns / 1e9) in the reader.
  assert.ok(Math.abs(source.megapixelsPerSecond - (WIDTH * HEIGHT * FILM_FPS) / 1e6) < 1e-9, `Mpx/s was ${source.megapixelsPerSecond}`);
  assert.equal(source.megabitsPerSecond, BITRATE_KBPS / 1000);
  assert.equal(source.codec, "mpeg2video");
});

test("a 360x240 libx264 candidate of the Laputa shape costs the decode of its source plus its encode", async () => {
  const facts = await declared();
  const load = costOnCalibratedHost().loadForCandidate(candidate(), fileOf(facts));
  assert.ok(load.costSec > 0, `costSec was ${load.costSec}`);
  const decodeSec = MPEG2_DECODE_MODEL.pixelTerm * ((WIDTH * HEIGHT * facts.fps) / 1e6)
    + MPEG2_DECODE_MODEL.bitrateTerm * (BITRATE_KBPS / 1000);
  assert.ok(Math.abs(load.costSec - (decodeSec + 1 / ENCODE_SPEED)) < 1e-9, `costSec was ${load.costSec}`);
});

test("the same candidate of a file that states no rate has no cost", async () => {
  const facts = await declared({});
  assert.equal(facts.fps, null);
  assert.equal(costOnCalibratedHost().loadForCandidate(candidate(), fileOf(facts)).costSec, null);
});

// ---------------------------------------------------------------------------
// AC-17: no DefaultDuration, so the rate is read from the first blocks
// ---------------------------------------------------------------------------

const FILM_TRUE_FPS = 24000 / 1001;
const FIRST_CLUSTER_BLOCKS = 48;
const TICK_SECONDS = 0.001;

/**
 * The Laputa shape with no `DefaultDuration` and no `CodecPrivate`: 720x480 MPEG-2 and an AC-3 track, a Segment of 5400 s,
 * and a first Cluster of 48 picture blocks in decode order with B-pictures (the last anchor's in the next Cluster), a
 * soundtrack block after every fourth.
 */
function laputaWithoutDefaultDuration() {
  const { window, rest } = decodeOrderTimes({ rate: FILM_TRUE_FPS, tickSeconds: TICK_SECONDS, count: FIRST_CLUSTER_BLOCKS, bFrames: true });
  const picture = blocksAt(window);
  const blocks = picture.flatMap((block, at) => (at % 4 === 3 ? [block, simpleBlock({ track: 2, relative: Math.floor(at / 4) * 32 })] : [block]));
  return {
    window,
    file: buildMatroska({
      tracks: [videoEntry({ codecId: "V_MPEG2", width: WIDTH, height: HEIGHT }), audioEntry({ codecId: "A_AC3" })],
      clusters: [cluster({ ticks: 0, blocks }), cluster({ ticks: Math.min(...rest), blocks: blocksAt(rest, { base: Math.min(...rest) }) })],
      cues: null,
      durationTicks: 5_400_000
    }).file
  };
}

/** What the plan declares for these bytes, read as the plan reads them: tracks, media info, then the declarations. */
async function declaredFrom(file) {
  const params = { sourceKey: "laputa", fileIndex: 0, fileSize: file.length, label: "Laputa_the_Castle_in_the_Sky.mkv",
    readRange: async (start, end) => file.subarray(start, end + 1) };
  const result = await readPlaybackDeclarations(new ContainerOrchestrator(), params, { info() {} });
  assert.equal(result.kind, "result", JSON.stringify(result));
  return playbackDeclarations({ ...result.value, media: { ...result.value.media, bitrateKbps: BITRATE_KBPS } });
}

test("the plan declares the picture rate of the Laputa shape from its first blocks, within a tick of the true one", { todo: "AC-17" }, async () => {
  const { file, window } = laputaWithoutDefaultDuration();
  const facts = await declaredFrom(file);
  const span = (Math.max(...window) - Math.min(...window)) * TICK_SECONDS;
  assert.ok(Math.abs(facts.fps - FILM_TRUE_FPS) <= (FILM_TRUE_FPS * TICK_SECONDS) / span, `fps was ${facts.fps}`);
  assert.equal(facts.video.fpsSource, "frame timestamps");
});

test("a 360x240 libx264 candidate of the Laputa shape with no DefaultDuration costs the decode of its source plus its encode", { todo: "AC-17" }, async () => {
  const facts = await declaredFrom(laputaWithoutDefaultDuration().file);
  assert.deepEqual([facts.videoWidth, facts.videoHeight, facts.bitrateKbps], [WIDTH, HEIGHT, BITRATE_KBPS]);
  const source = sourceDecodeCharacteristics(mediaInfoOf(facts));
  assert.notEqual(source, null, "a decode cost exists");
  const load = costOnCalibratedHost().loadForCandidate(candidate(), fileOf(facts));
  assert.ok(load.costSec > 0, `costSec was ${load.costSec}`);
  const decodeSec = MPEG2_DECODE_MODEL.pixelTerm * ((WIDTH * HEIGHT * facts.fps) / 1e6) + MPEG2_DECODE_MODEL.bitrateTerm * (BITRATE_KBPS / 1000);
  assert.ok(Math.abs(load.costSec - (decodeSec + 1 / ENCODE_SPEED)) < 1e-9, `costSec was ${load.costSec}`);
});
