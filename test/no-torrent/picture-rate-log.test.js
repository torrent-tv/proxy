/**
 * @file The field log shows the picture rate and how decoding was priced
 * (torrent-tv/meta#520, OpenSpec changes `source-picture-rate` and `picture-rate-from-timing`, AC-7 as amended by AC-16).
 *
 * Field 2026-12-19: the plan line did not say what the picture was, so a refusal of an
 * MPEG-2 file could not be told from a file that states no frame rate; and the
 * encode-choice line said `decoding from the startup model` although nothing had been
 * priced. Both lines are read here from a recording logger, the planner and the cost
 * given fakes at their edges.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { AudioTrack } from "../../services/media/tracks/AudioTrack.js";
import { VideoTrack } from "../../services/media/tracks/VideoTrack.js";
import { logger } from "../../utils/logger.js";

/** Every line `logger.info` is given while the test runs. */
function recordInfo(t) {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  return lines;
}

// ---------------------------------------------------------------------------
// The plan line
// ---------------------------------------------------------------------------

const MEDIA = { format: "matroska", durationSeconds: 5400, startTimeSeconds: 0, bitrateKbps: 7603 };
const AC3 = new AudioTrack({ trackNumber: 2, declaredIndex: 0, codecId: "A_AC3" });

/** The plan line the planner logs for a file with these tracks. */
async function planLineOf(t, tracks) {
  const lines = recordInfo(t);
  const planner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9090",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film.mkv", length: 100 }] }) },
    declaredTracksOf: async () => tracks,
    readDeclarations: async () => ({ kind: "result", value: { tracks, media: MEDIA } }) });
  await planner.getPlan({ sourceKey: "source", fileIndex: 0 });
  const plan = lines.filter((line) => line.startsWith("plan "));
  assert.equal(plan.length, 1, "one plan line");
  return plan[0];
}

test("the plan line of an MPEG-2 file ends with its picture size, rate and where the rate came from", { todo: "AC-16" }, async (t) => {
  const picture = new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_MPEG2", width: 720, height: 480, fps: 24000 / 1001 });
  picture.fpsSource = "container header";
  assert.match(await planLineOf(t, [picture, AC3]), / mpeg2video\/ac3 picture 720x480 at 23\.976 fps \(container header\)$/);
});

test("the plan line names every source a rate can come from", { todo: "AC-16" }, async (t) => {
  for (const source of ["codec header", "container header", "frame count", "frame timestamps", "ffprobe"]) {
    const picture = new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_MPEG2", width: 720, height: 480, fps: 25 });
    picture.fpsSource = source;
    assert.match(await planLineOf(t, [picture, AC3]), new RegExp(` picture 720x480 at 25\\.000 fps \\(${source}\\)$`));
  }
});

test("the plan line of a declaration that carries no rate ends with the picture size alone", { todo: "AC-16" }, async (t) => {
  const picture = new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_MPEG2", width: 720, height: 480, fps: null });
  const line = await planLineOf(t, [picture, AC3]);
  assert.match(line, / mpeg2video\/ac3 picture 720x480$/);
  assert.doesNotMatch(line, /frame rate/);
});

test("the plan line of a file with no video track names no picture", async (t) => {
  const line = await planLineOf(t, [AC3]);
  assert.match(line, / -\/ac3$/);
  assert.doesNotMatch(line, /picture/);
});

test("the plan line keeps its text before the codecs", async (t) => {
  const picture = new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_MPEG2", width: 720, height: 480, fps: 25 });
  assert.match(await planLineOf(t, [picture, AC3]), /^plan source:0 torrent-ready=\d+ms probe=\d+ms total=\d+ms mpeg2video\/ac3/);
});

// ---------------------------------------------------------------------------
// The encode-choice line
// ---------------------------------------------------------------------------

const FRAME = { width: 360, height: 240 };
const FPS = 24;
const PIXELS_PER_SEC = FRAME.width * FRAME.height * FPS;
/** A host that encodes that frame at twenty times realtime. */
const BENCHMARK = [{ preset: "ultrafast", pixelsPerSec: PIXELS_PER_SEC * 20, bySize: [{ ...FRAME, pixelsPerSec: PIXELS_PER_SEC * 20 }],
  interpolationError: null }];
const MPEG2_DECODE_MODEL = { pixelTerm: 0.001439, bitrateTerm: 0.005817, constantTerm: 0 };
/** 720x480 at 24000/1001 frames a second, 7.603 Mbit/s. */
const FILM = { megapixelsPerSecond: (720 * 480 * (24000 / 1001)) / 1e6, megabitsPerSecond: 7.603 };

/** The encode-choice line for a 720x480 source asked for a box of 426x240. */
function encodeChoiceLineOf(t, { decodeModel, source, observedDecodeCostSec = null }) {
  const lines = recordInfo(t);
  const cost = new EncodeCost({
    outputs: { familyOf: () => [], outputsOn: () => [], values: () => [], variantHeightOf: () => 0 },
    host: () => ({ benchmark: BENCHMARK, decodeModel, contentionPenalties: null,
      availability: { known: true, share: 1 }, encoderKind: "software" }),
    runningEncoders: () => 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0,
    runsFor: () => [],
    stateFor: () => "IDLE"
  });
  const choice = cost.chooseEncodeBudget({ transcodeVideo: true, targetWidth: 426, targetHeight: 240, sourceWidth: 720, sourceHeight: 480,
    outputFps: FPS, source, requiredSpeed: 1, observedDecodeCostSec });
  assert.deepEqual([choice.width, choice.height, choice.preset], [FRAME.width, FRAME.height, "ultrafast"]);
  const logged = lines.filter((line) => line.startsWith("encode choice: "));
  assert.equal(logged.length, 1, "one encode-choice line");
  return logged[0];
}

test("the encode-choice line says how much decoding the startup model priced", (t) => {
  const line = encodeChoiceLineOf(t, { decodeModel: MPEG2_DECODE_MODEL, source: FILM });
  assert.match(line, /; decoding priced from the startup model at 8\.29 Mpx\/s and 7\.60 Mbit\/s; /);
  assert.match(line, /priced 360x240 ultrafast=\d+\.\d\dx/, "the speed it priced");
});

test("the encode-choice line says decoding is unpriced, and why, when the host has no decode model", (t) => {
  const line = encodeChoiceLineOf(t, { decodeModel: null, source: FILM });
  assert.match(line, /; decoding unpriced: this machine has no measurement of decoding; /);
  assert.match(line, /priced 360x240 ultrafast=unpriced/);
  assert.doesNotMatch(line, /from the startup model/);
});

test("the encode-choice line says decoding is unpriced, and why, when the source has no decode figures", (t) => {
  const line = encodeChoiceLineOf(t, { decodeModel: MPEG2_DECODE_MODEL, source: null });
  assert.match(line, /; decoding unpriced: the source's decoding cost is unknown/);
  assert.doesNotMatch(line, /from the startup model/);
});

test("the encode-choice line keeps its measured form when the file's own decode was observed", (t) => {
  const line = encodeChoiceLineOf(t, { decodeModel: MPEG2_DECODE_MODEL, source: FILM, observedDecodeCostSec: 0.25 });
  assert.match(line, /; decoding 0\.2500 s per second, measured on this file; /);
  assert.doesNotMatch(line, /startup model|unpriced: /);
});
