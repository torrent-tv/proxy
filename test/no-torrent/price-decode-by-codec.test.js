/**
 * @file A source's decode is priced with its own codec family's terms, at its picture's own rate (torrent-tv/meta#540,
 * OpenSpec change `price-decode-by-codec`).
 *
 * Media info comes from the real playback planner. The decode terms are the ones the Home Assistant host measured at startup
 * on 2027-01-01 17:41:49 UTC (`/data/host-calibration.json`, `decodeCost`, `measuredAt` 1798825309516). No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { ENCODE_RUN_STATE } from "../../services/encode/encode-run-state.js";
import { decodeCostModelFrom, decodeSpeedFor } from "../../services/encode/hwaccel.js";
import { contentOf, LocalObservations } from "../../services/encode/LocalObservations.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { QualityOffer } from "../../services/encode/quality/QualityOffer.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { PICTURE_RATE_SOURCE, SourceFile, sourceDecodeCharacteristics } from "../../services/media/SourceFile.js";
import { AudioTrack } from "../../services/media/tracks/AudioTrack.js";
import { VideoTrack } from "../../services/media/tracks/VideoTrack.js";
import { escapeLogLine, UNSAFE_CHARACTER } from "../../utils/log-line.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputSpec } from "./helpers/output-spec.js";
import { plannedMedia } from "./helpers/planned-media.js";

const FAMILIES = {
  h264: { pixelTerm: 0.004003705572868247, bitrateTerm: 0.009605494412734627, constantTerm: 0 },
  hevc: { pixelTerm: 0.00741496757666798, bitrateTerm: 0.03582860155784645, constantTerm: 0 },
  hevc10: { pixelTerm: 0.007771965627293959, bitrateTerm: 0.03682089903218755, constantTerm: 0 },
  mpeg4: { pixelTerm: 0.001448453839857396, bitrateTerm: 0.006533904645134682, constantTerm: 0 },
  mpeg2: { pixelTerm: 0.0016564790505439776, bitrateTerm: 0.0049737623280343216, constantTerm: 0 },
  av1: { pixelTerm: 0.0038512303164627715, bitrateTerm: 0.024060798854781934, constantTerm: 0.023604878475877777 }
};
const MODEL = decodeCostModelFrom(FAMILIES);

/** What these terms price a source at, in seconds of work per second of film. */
const priceOf = (terms, megapixels, megabits) => terms.pixelTerm * megapixels + terms.bitrateTerm * megabits + terms.constantTerm;

const DURATION_SECONDS = 5400;
const NTSC_FILM_FPS = 24000 / 1001;

/** The two sources of the proposal's table. */
const HEVC_MEGAPIXELS = (1920 * 1080 * NTSC_FILM_FPS) / 1e6;
const HEVC_MEGABITS = 5;
const XVID_MEGAPIXELS = (720 * 400 * 25) / 1e6;
const XVID_MEGABITS = 1.14;

const HEVC_OWN_SEC = priceOf(FAMILIES.hevc10, HEVC_MEGAPIXELS, HEVC_MEGABITS);
const HEVC_H264_SEC = priceOf(FAMILIES.h264, HEVC_MEGAPIXELS, HEVC_MEGABITS);
const XVID_OWN_SEC = priceOf(FAMILIES.mpeg4, XVID_MEGAPIXELS, XVID_MEGABITS);
const XVID_H264_SEC = priceOf(FAMILIES.h264, XVID_MEGAPIXELS, XVID_MEGABITS);

const mediaOf = (kbps, format = "matroska") => ({ format, durationSeconds: DURATION_SECONDS, startTimeSeconds: 0, bitrateKbps: kbps });

function videoTrack(codecId, { width = 1920, height = 1080, fps = NTSC_FILM_FPS, bitDepth = null, bitrateKbps = null } = {}) {
  return new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId, width, height, fps, bitDepth, bitrateKbps });
}

const soundtrack = (index, bitrateKbps) =>
  new AudioTrack({ trackNumber: 2 + index, declaredIndex: index, codecId: "A_AC3", bitrateKbps });

/** The proposal's 10-bit HEVC film. */
const hevcFilm = (options = {}) => plannedMedia({ tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10 })],
  media: mediaOf(HEVC_MEGABITS * 1000), ...options });

/** The same picture and rate, coded as H.264 with 8 bits. */
const h264Film = (options = {}) => plannedMedia({ tracks: [videoTrack("V_MPEG4/ISO/AVC", { bitDepth: 8 })],
  media: mediaOf(HEVC_MEGABITS * 1000), ...options });

// ---------------------------------------------------------------------------
// AVI bytes
// ---------------------------------------------------------------------------

function chunk(id, payload) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(payload.length);
  return Buffer.concat([Buffer.from(id, "latin1"), size, payload, Buffer.alloc(payload.length % 2)]);
}

const list = (type, children) => chunk("LIST", Buffer.concat([Buffer.from(type, "latin1"), ...children]));

/** The tracks the real reader states for an AVI with one picture stream whose bitmap header says 24 bits a pixel. */
async function aviTracks(fourcc, { width = 720, height = 400, fps = 25 } = {}) {
  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(1_000_000 / fps, 0);
  avih.writeUInt32LE(DURATION_SECONDS * fps, 16);
  const strh = Buffer.alloc(56);
  strh.write("vids", 0, "latin1");
  strh.write(fourcc, 4, "latin1");
  strh.writeUInt32LE(1, 20); // dwScale
  strh.writeUInt32LE(fps, 24); // dwRate
  const strf = Buffer.alloc(40); // BITMAPINFOHEADER
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(width, 4);
  strf.writeInt32LE(height, 8);
  strf.writeUInt16LE(1, 12);
  strf.writeUInt16LE(24, 14); // biBitCount
  strf.write(fourcc, 16, "latin1");
  const riff = Buffer.concat([Buffer.from("AVI ", "latin1"),
    list("hdrl", [chunk("avih", avih), list("strl", [chunk("strh", strh), chunk("strf", strf)])]),
    list("movi", [])]);
  const bytes = chunk("RIFF", riff);
  const container = new AviContainer({ fileSize: bytes.length,
    readRange: async (start, end) => bytes.subarray(start, Math.min(end + 1, bytes.length)) });
  return container.readTracks();
}

const xvidFilm = async (options = {}) => plannedMedia({ tracks: await aviTracks("XVID"),
  media: mediaOf(XVID_MEGABITS * 1000, "avi"), ...options });

const div3Film = async () => plannedMedia({ tracks: await aviTracks("DIV3"), media: mediaOf(XVID_MEGABITS * 1000, "avi") });

// ---------------------------------------------------------------------------
// The machine
// ---------------------------------------------------------------------------

/** A mode that spends `costSec` seconds of work on a second of this frame, whatever the size asked. */
const mode = (preset, { width, height, fps }, costSec) =>
  ({ preset, pixelsPerSec: (width * height * fps) / costSec, interpolationError: null });

/* test-double: {"collaborator":"host calibration and encode runs","reason":"unavailable-dependency","evidence":"The startup calibration and every run are ffmpeg processes on the Home Assistant host, over a torrent file.","preserves":"The real EncodeCost and OutputCatalog arithmetic on the decode terms that host measured and on stated encode and run readings."} */
function machine({ benchmark, decodeModel = MODEL, runs = [], state = ENCODE_RUN_STATE.IDLE }) {
  const outputs = new OutputCatalog();
  const cost = new EncodeCost({
    outputs,
    host: () => ({ benchmark, decodeModel, contentionPenalties: null, availability: { known: true, share: 1 }, encoderKind: "software" }),
    runningEncoders: () => runs.length,
    encodersRunningNow: () => runs.length,
    torrentCostSecFor: () => 0,
    runsFor: () => runs,
    stateFor: () => state
  });
  const offer = new QualityOffer({ encodeCost: cost, outputs, stateFor: () => state });
  return { cost, offer };
}

/** The first offer of a film, as the plan carries it. */
const offeredTo = (offer) => ({ predictOfferedHeights: (mediaInfo) => offer.predictOfferedHeights(mediaInfo) });

/** A rung the admission prices: 426x240 at 24 frames a second, its encode taking 0.05 s per second. */
const RUNG = { width: 426, height: 240, fps: 24 };
const RUNG_ENCODE_SEC = 0.05;
const RUNG_BENCHMARK = [mode("ultrafast", RUNG, RUNG_ENCODE_SEC)];
const rung = () => outputSpec({ transcodeVideo: true, ...RUNG, preset: "ultrafast" });

/** What the admission charges a second of decoding of this file at: its price of the rung less the rung's encode. */
function admittedDecodeSec(file, decodeModel = MODEL) {
  return machine({ benchmark: RUNG_BENCHMARK, decodeModel }).cost.loadForCandidate(rung(), file).costSec - RUNG_ENCODE_SEC;
}

function assertSeconds(actual, expected, what) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} s per second, expected ${expected}`);
}

/**
 * Encode times for the offer of the 10-bit HEVC film: at 1280x720 the encode leaves the decode exactly midway between the
 * two prices to spare, so 720p holds realtime at the H.264 price and not at the hevc10 one.
 */
const HEVC_OFFER_BENCHMARK = [mode("ultrafast", { width: 1280, height: 720, fps: 24 }, 1 - (HEVC_OWN_SEC + HEVC_H264_SEC) / 2)];
/** The same for the XviD film at its own size: 400p holds realtime at the mpeg4 price and not at the H.264 one. */
const XVID_OFFER_BENCHMARK = [mode("ultrafast", { width: 720, height: 400, fps: 25 }, 1 - (XVID_OWN_SEC + XVID_H264_SEC) / 2)];

// ---------------------------------------------------------------------------
// AC-1: every path prices with the source's own family
// ---------------------------------------------------------------------------

test("decodeSpeedFor prices the 10-bit HEVC source of the proposal at 0.5705 s per second", async () => {
  const { offerInfo } = await hevcFilm();
  assert.equal((1 / decodeSpeedFor(MODEL, sourceDecodeCharacteristics(offerInfo))).toFixed(4), "0.5705");
});

test("decodeSpeedFor prices the XviD source of the proposal at 0.0179 s per second", async () => {
  const { offerInfo } = await xvidFilm();
  assert.equal((1 / decodeSpeedFor(MODEL, sourceDecodeCharacteristics(offerInfo))).toFixed(4), "0.0179");
});

for (const [codecId, codec, family, bitDepth] of [
  ["V_MPEGH/ISO/HEVC", "hevc", "hevc", 8],
  ["V_MPEG2", "mpeg2video", "mpeg2", null],
  ["V_AV1", "av1", "av1", null]
]) {
  test(`the admission prices a ${codec} session with the ${family} terms`, async () => {
    const { file } = await plannedMedia({ tracks: [videoTrack(codecId, { bitDepth })], media: mediaOf(HEVC_MEGABITS * 1000) });
    assertSeconds(admittedDecodeSec(file), priceOf(FAMILIES[family], HEVC_MEGAPIXELS, HEVC_MEGABITS), codec);
  });
}

test("the admission prices a 10-bit HEVC session with the hevc10 terms", async () => {
  const { file } = await hevcFilm();
  assertSeconds(admittedDecodeSec(file), HEVC_OWN_SEC, "10-bit HEVC");
});

test("the admission prices an XviD session with the mpeg4 terms", async () => {
  const { file } = await xvidFilm();
  assertSeconds(admittedDecodeSec(file), XVID_OWN_SEC, "XviD");
});

test("the first offer of a 10-bit HEVC file leaves out the height only the H.264 price would hold", async () => {
  const { offer } = machine({ benchmark: HEVC_OFFER_BENCHMARK });
  const { plan } = await hevcFilm(offeredTo(offer));
  assert.deepEqual(plan.offeredHeights, { copy: [1080, 540, 480, 360, 240], transcode: [540, 480, 360, 240] });
});

test("the first offer of an XviD file holds the height the H.264 price would leave out", async () => {
  const { offer } = machine({ benchmark: XVID_OFFER_BENCHMARK });
  const { plan } = await xvidFilm(offeredTo(offer));
  assert.deepEqual(plan.offeredHeights.transcode, [400, 360, 240]);
});

/** A 480p re-encode of a session's file. */
function session480(file) {
  return {
    spec: outputSpec({ transcodeVideo: true, width: 854, height: 480, fps: 24, preset: "ultrafast" }),
    file,
    output: { encodeWidth: 854, encodeHeight: 480, outputFps: 24 }
  };
}

test("the live offer of a 10-bit HEVC session leaves out the height only the H.264 price would hold", async () => {
  const { file } = await hevcFilm();
  const { offer } = machine({ benchmark: HEVC_OFFER_BENCHMARK });
  assert.deepEqual(offer.offeredHeights(session480(file)), [540, 480, 360, 240]);
});

test("the speed predicted for an output of a 10-bit HEVC file is priced with the hevc10 terms", async () => {
  const { file } = await hevcFilm();
  const { cost } = machine({ benchmark: [mode("ultrafast", { width: 854, height: 480, fps: 24 }, 0.25)] });
  const session = session480(file);
  cost.notePredictionFor(session);
  const speed = qualityStateOf(session).predictedSpeedWhenOffered;
  assert.ok(Math.abs(speed - 1 / (HEVC_OWN_SEC + 0.25)) < 1e-9, `predicted ${speed}x`);
});

test("the price of another preset of a 10-bit HEVC output uses the hevc10 terms", async () => {
  const { file } = await hevcFilm();
  const { cost } = machine({ benchmark: [mode("veryfast", { width: 854, height: 480, fps: 24 }, 0.25)] });
  const speed = cost.presetSpeedOf(session480(file), "veryfast", { segmentSeconds: 4 }).processing;
  assert.ok(Math.abs(speed - 1 / (HEVC_OWN_SEC + 0.25)) < 1e-9, `priced ${speed}x`);
});

/** Two modes at the rung: the better one takes 0.25 s per second, the cheaper one 0.05. */
const TWO_MODES = [mode("veryfast", RUNG, 0.25), mode("ultrafast", RUNG, RUNG_ENCODE_SEC)];

/** The budget's choice for a session's file: 426x240 asked for, 1.5x demanded. */
function choiceFor(file, { decodeModel = MODEL, observedDecodeCostSec = null, source = file.decode } = {}) {
  const { cost } = machine({ benchmark: TWO_MODES, decodeModel });
  return cost.chooseEncodeBudget({ transcodeVideo: true, targetWidth: RUNG.width, targetHeight: RUNG.height,
    sourceWidth: file.width, sourceHeight: file.height, outputFps: RUNG.fps, source, requiredSpeed: 1.5, observedDecodeCostSec });
}

test("the preset of a 10-bit HEVC session is chosen at the hevc10 price", async () => {
  const { file } = await hevcFilm();
  // veryfast holds 2.01x at the H.264 price of this source and 1.22x at the hevc10 one; ultrafast 1.61x at the latter.
  assert.equal(choiceFor(file).preset, "ultrafast");
});

test("an H.264 source costs what the H.264 terms say in the admission and in the first offer", async () => {
  const { offer } = machine({ benchmark: HEVC_OFFER_BENCHMARK });
  const { plan, file } = await h264Film(offeredTo(offer));
  assertSeconds(admittedDecodeSec(file), HEVC_H264_SEC, "H.264");
  assert.deepEqual(plan.offeredHeights.transcode, [720, 540, 480, 360, 240]);
});

test("a decode cost learned from the file's encoder wins over the model in the first offer", async () => {
  const learnedSec = 0.8;
  const frame = { width: 640, height: 360, fps: 24 };
  const encodeSec = (frame.width * frame.height * frame.fps) / HEVC_OFFER_BENCHMARK[0].pixelsPerSec;
  const run = { isAlive: true, speedReading: { speed: 1 / (learnedSec + encodeSec) } };
  const { cost, offer } = machine({ benchmark: HEVC_OFFER_BENCHMARK, runs: [run], state: ENCODE_RUN_STATE.PRODUCING });
  const { file } = await hevcFilm();
  await cost.learnFrom({ id: "learning", spec: outputSpec({ transcodeVideo: true, ...frame, preset: "ultrafast" }), file,
    output: { encodeWidth: frame.width, encodeHeight: frame.height, outputFps: frame.fps, softwarePreset: "ultrafast" } }, run);
  assertSeconds(cost.decodeCostFor(file.key).costSec, learnedSec, "learned");
  const { plan } = await hevcFilm(offeredTo(offer));
  assert.deepEqual(plan.offeredHeights.transcode, [360, 240]);
});

test("a decode cost measured on the file wins over the model in the preset choice", async () => {
  const { file } = await hevcFilm();
  assert.equal(choiceFor(file, { observedDecodeCostSec: 0.1 }).preset, "veryfast");
});

/** The size an output is opened at below: 480 lines of the 1920x1080 picture. */
const OPENED = { width: 852, height: 480, fps: 24 };

/**
 * Two modes at that size. With the better one the HEVC film holds 1.19x at the H.264 price and 0.86x at the hevc10 one;
 * with the cheaper one it holds 1.61x at the hevc10 price.
 */
const OPENED_BENCHMARK = [
  mode("veryfast", OPENED, 1 - (HEVC_OWN_SEC + HEVC_H264_SEC) / 2),
  mode("ultrafast", OPENED, 0.05)
];

/* test-double: {"collaborator":"host calibration, host load reading, encode plan and the server's source media read","reason":"unavailable-dependency","evidence":"The calibration and every encode run are ffmpeg processes on the Home Assistant host, and the media read takes its bytes from a torrent.","preserves":"The real OutputOpening, output format decision, EncodeCost and EncodeAdmission, on the media info the real planner made."} */
async function openedPicture(t, planned, { exactSize }) {
  const { manager, cleanup } = managerWithOwnStore({
    planless: true,
    availability: WHOLE_MACHINE,
    ffmpegBin: "/nonexistent/ffmpeg",
    videoEncoder: { kind: "software", name: "libx264" },
    softwarePresetBenchmark: OPENED_BENCHMARK,
    decodeCostModel: MODEL,
    getCachedMediaInfo: () => planned.sessionInfo,
    readSourceMedia: async () => planned.sessionInfo
  });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const { output } = await manager.opening.open({ sourceKey: "source", fileIndex: 0, fileName: "film.mkv",
    transcodeVideo: true, targetWidth: 854, targetHeight: 480, exactSize });
  const { width, height, preset } = output.spec.video.encode;
  return { width, height, preset };
}

for (const [asked, exactSize] of [["a size left to the machine", false], ["an exact size", true]]) {
  test(`an output of a 10-bit HEVC file opened at ${asked} gets the preset of the hevc10 price`, async (t) => {
    assert.deepEqual(await openedPicture(t, await hevcFilm(), { exactSize }), { width: 852, height: 480, preset: "ultrafast" });
  });
}

// ---------------------------------------------------------------------------
// AC-2: a session's file states the codec and depth of its track
// ---------------------------------------------------------------------------

for (const [codecId, codec, bitDepth] of [
  ["V_MPEGH/ISO/HEVC", "hevc", 10],
  ["V_MPEG4/ISO/ASP", "mpeg4", null],
  ["V_MPEG2", "mpeg2video", null],
  ["V_AV1", "av1", null]
]) {
  test(`a session of a ${codec} file knows its codec and depth`, async () => {
    const { file } = await plannedMedia({ tracks: [videoTrack(codecId, { bitDepth })], media: mediaOf(5000) });
    assert.deepEqual([file.decode.codec, file.decode.bitDepth], [codec, bitDepth]);
    const content = contentOf(file);
    assert.deepEqual([content.codec, content.bitDepth], [codec, bitDepth]);
  });
}

const PICTURE_FACTS = ["width", "height", "fps", "bitrateKbps", "videoBitrateKbps", "audioTracks", "codec", "bitDepth"];
const pictureFactsOf = (info) => Object.fromEntries(PICTURE_FACTS.map((key) => [key, info[key]]));

const ratedFilm = () => plannedMedia({
  tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10, bitrateKbps: 7603 }), soundtrack(0, 640)],
  media: mediaOf(8570)
});

test("the planner gives a session the picture facts it gives the first offer", async () => {
  const { offerInfo, sessionInfo } = await ratedFilm();
  assert.deepEqual(pictureFactsOf(sessionInfo), pictureFactsOf(offerInfo));
});

test("the session's media info names the codecs of the tracks the output carries", async () => {
  const { sessionInfo } = await ratedFilm();
  assert.deepEqual([sessionInfo.videoCodec, sessionInfo.audioCodec], ["hevc", "ac3"]);
});

test("a speed observed on a session's file is kept and given back", async () => {
  const { file } = await hevcFilm();
  const observations = new LocalObservations({
    fingerprint: { ffmpeg: "8.1.2", x264: "core 164", cpu: "test", threads: 4, devices: {} },
    filePath: ""
  });
  const spec = outputSpec({ transcodeVideo: true, width: 854, height: 480, preset: "veryfast" });
  observations.noteEncode({ spec, content: contentOf(file), aloneSpeedX: 1.7, segmentKbps: null });
  assert.equal(observations.slowestAloneSpeed(spec, contentOf(file)), 1.7);
});

// ---------------------------------------------------------------------------
// AC-3: the decode is priced on the picture's rate
// ---------------------------------------------------------------------------

/** The HEVC film with this picture track rate, these soundtracks' rates and this file rate. */
const ratedBy = ({ trackKbps = null, audioKbps = [], fileKbps = 8570, fileLength = 100 }) => plannedMedia({
  tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10, bitrateKbps: trackKbps }),
    ...audioKbps.map((kbps, index) => soundtrack(index, kbps))],
  media: mediaOf(fileKbps),
  fileLength
});

/** The rate the decode is priced at, in the offer and in the session. */
const pricedRates = ({ offerInfo, file }) =>
  [sourceDecodeCharacteristics(offerInfo).megabitsPerSecond, file.decode.megabitsPerSecond];

test("a picture track that states its rate is priced at it", async () => {
  const planned = await ratedBy({ trackKbps: 7603, audioKbps: [640] });
  assert.deepEqual(pricedRates(planned), [7.603, 7.603]);
  assertSeconds(admittedDecodeSec(planned.file), priceOf(FAMILIES.hevc10, HEVC_MEGAPIXELS, 7.603), "on the track's rate");
});

test("reading the file is still priced on the whole file's rate", async () => {
  const { file } = await ratedBy({ trackKbps: 7603, audioKbps: [640] });
  assert.equal(file.megabitsPerSecond, 8.57);
});

test("without a track rate the decode is priced at the file's rate minus every soundtrack's", async () => {
  assert.deepEqual(pricedRates(await ratedBy({ audioKbps: [768, 199] })), [7.603, 7.603]);
});

test("with a soundtrack that states no rate the decode is priced at the whole file's rate", async () => {
  assert.deepEqual(pricedRates(await ratedBy({ audioKbps: [768, null] })), [8.57, 8.57]);
});

test("with no rate but the file's the decode is priced at the whole file's rate", async () => {
  assert.deepEqual(pricedRates(await ratedBy({})), [8.57, 8.57]);
});

test("a track rate prices the decode of a file that states no rate of its own", async () => {
  const { file, sessionInfo } = await ratedBy({ trackKbps: 7603, fileKbps: null, fileLength: 0 });
  assert.equal(sessionInfo.bitrateKbps, null);
  assert.deepEqual(file.missingDecode, []);
  assert.equal(file.decode?.megabitsPerSecond, 7.603);
});

test("with neither rate the bitrate is named missing and the decode has no figures", async () => {
  const { file } = await ratedBy({ fileKbps: null, fileLength: 0 });
  assert.deepEqual(file.missingDecode, ["bitrate"]);
  assert.equal(file.decode, null);
});

// ---------------------------------------------------------------------------
// AC-4: what was not measured is priced with the H.264 terms
// ---------------------------------------------------------------------------

test("a DivX 3 AVI is priced with the H.264 terms in the offer and in the session", async () => {
  const { offerInfo, file } = await div3Film();
  assert.equal(offerInfo.codec, "div3");
  assertSeconds(1 / decodeSpeedFor(MODEL, sourceDecodeCharacteristics(offerInfo)), XVID_H264_SEC, "offer");
  assertSeconds(admittedDecodeSec(file), XVID_H264_SEC, "session");
});

for (const codec of ["msmpeg4v3", ""]) {
  test(`a source whose codec is "${codec}" is priced with the H.264 terms`, () => {
    const source = { megapixelsPerSecond: XVID_MEGAPIXELS, megabitsPerSecond: XVID_MEGABITS, codec, bitDepth: null };
    assertSeconds(1 / decodeSpeedFor(MODEL, source), XVID_H264_SEC, "price");
  });
}

const WITHOUT_HEVC = decodeCostModelFrom({ h264: FAMILIES.h264, mpeg4: FAMILIES.mpeg4 });

test("an HEVC source of a model with no HEVC family is priced with the H.264 terms", async () => {
  const { file } = await hevcFilm();
  assertSeconds(admittedDecodeSec(file, WITHOUT_HEVC), HEVC_H264_SEC, "no hevc10 family");
});

test("10-bit AV1, which was not measured, is priced with the H.264 terms", async () => {
  const { file } = await plannedMedia({ tracks: [videoTrack("V_AV1", { bitDepth: 10 })], media: mediaOf(HEVC_MEGABITS * 1000) });
  assertSeconds(admittedDecodeSec(file), HEVC_H264_SEC, "10-bit AV1");
});

test("a model with no families prices every source with its own top-level terms", async () => {
  const { file } = await xvidFilm();
  assertSeconds(admittedDecodeSec(file, FAMILIES.mpeg2), priceOf(FAMILIES.mpeg2, XVID_MEGAPIXELS, XVID_MEGABITS), "flat model");
});

test("decodeSpeedFor has no figure without a model, a pixel rate, a bitrate or a positive cost", () => {
  const source = { megapixelsPerSecond: XVID_MEGAPIXELS, megabitsPerSecond: XVID_MEGABITS, codec: "mpeg4", bitDepth: null };
  const nothing = { pixelTerm: 0, bitrateTerm: 0, constantTerm: 0 };
  assert.deepEqual([
    decodeSpeedFor(null, source),
    decodeSpeedFor(MODEL, { ...source, megapixelsPerSecond: 0 }),
    decodeSpeedFor(MODEL, { ...source, megabitsPerSecond: -1 }),
    decodeSpeedFor(MODEL, { ...source, megabitsPerSecond: Number.NaN }),
    decodeSpeedFor(nothing, source)
  ], [null, null, null, null, null]);
});

// ---------------------------------------------------------------------------
// AC-5: the encode-choice line names the family
// ---------------------------------------------------------------------------

/** The encode-choice line of the budget's choice for this file. */
function choiceLineFor(t, file, options) {
  const lines = [];
  /* test-double: {"collaborator":"proxy logger","reason":"uncontrolled-nondeterminism","evidence":"utils/logger.js holds back a line equal to one it wrote shortly before, by the wall clock, and writes to the console only.","preserves":"The whole message EncodeCost composes; only where it is delivered differs."} */
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  choiceFor(file, options);
  const choices = lines.filter((line) => line.startsWith("encode choice: "));
  assert.equal(choices.length, 1, "one encode-choice line");
  return choices[0];
}

/** What the line says after the figures the startup model priced, up to the next part of the line. */
function namedFamilyOf(line) {
  const named = / Mbit\/s(; decode family [^;]*)?; machine /.exec(line);
  assert.ok(named, line);
  return named[1] ?? null;
}

test("the encode-choice line of an XviD source names the mpeg4 family and no depth", async (t) => {
  const { file } = await xvidFilm();
  assert.match(choiceLineFor(t, file),
    /; decoding priced from the startup model at 7\.20 Mpx\/s and 1\.14 Mbit\/s; decode family mpeg4 for mpeg4; machine 100% to spare; /);
});

test("the encode-choice line of a 10-bit HEVC source names hevc10, the codec and the depth", async (t) => {
  const { file } = await hevcFilm();
  assert.equal(namedFamilyOf(choiceLineFor(t, file)), "; decode family hevc10 for hevc 10-bit");
});

test("the encode-choice line of an 8-bit H.264 source names h264 and the depth", async (t) => {
  const { file } = await h264Film();
  assert.equal(namedFamilyOf(choiceLineFor(t, file)), "; decode family h264 for h264 8-bit");
});

test("the encode-choice line of a DivX 3 source says h264 priced it", async (t) => {
  const { file } = await div3Film();
  assert.equal(namedFamilyOf(choiceLineFor(t, file)), "; decode family h264 for div3");
});

test("the encode-choice line of a family the model lacks says h264 priced it", async (t) => {
  const { file } = await hevcFilm();
  assert.equal(namedFamilyOf(choiceLineFor(t, file, { decodeModel: WITHOUT_HEVC })), "; decode family h264 for hevc 10-bit");
});

test("the encode-choice line of a model with no families says h264", async (t) => {
  const { file } = await xvidFilm();
  assert.equal(namedFamilyOf(choiceLineFor(t, file, { decodeModel: FAMILIES.mpeg2 })), "; decode family h264 for mpeg4");
});

test("the encode-choice line writes a source with no codec name as unnamed codec", async (t) => {
  const { file } = await xvidFilm();
  const source = { megapixelsPerSecond: XVID_MEGAPIXELS, megabitsPerSecond: XVID_MEGABITS, codec: "", bitDepth: null };
  assert.equal(namedFamilyOf(choiceLineFor(t, file, { source })), "; decode family h264 for unnamed codec");
});

test("the encode-choice line writes a line break of a codec name escaped and stays one line", async (t) => {
  const codec = "ab\ncd";
  const { file } = await plannedMedia({ tracks: [videoTrack(codec)], media: mediaOf(HEVC_MEGABITS * 1000) });
  const line = choiceLineFor(t, file);
  assert.equal(line.match(UNSAFE_CHARACTER), null, line);
  assert.equal(namedFamilyOf(line), `; decode family h264 for ${escapeLogLine(codec)}`);
});

test("the encode-choice line names no family when decoding was measured on the file", async (t) => {
  const { file } = await hevcFilm();
  const line = choiceLineFor(t, file, { observedDecodeCostSec: 0.1 });
  assert.match(line, /; decoding 0\.1000 s per second, measured on this file; machine /);
  assert.doesNotMatch(line, /decode family/);
});

test("the encode-choice line names no family when decoding is unpriced", async (t) => {
  const { file } = await hevcFilm();
  const line = choiceLineFor(t, file, { decodeModel: null });
  assert.match(line, /; decoding unpriced: /);
  assert.doesNotMatch(line, /decode family/);
});

// ---------------------------------------------------------------------------
// AC-6: an AVI states no sample depth from its bitmap header
// ---------------------------------------------------------------------------

test("an AVI XviD track whose bitmap header says 24 bits a pixel states no sample depth", async () => {
  const [track] = await aviTracks("XVID");
  assert.equal(track.bitDepth, null);
});

test("an AVI HEVC track is priced as hevc, not as 10-bit", async () => {
  const tracks = await aviTracks("HEVC", { width: 1920, height: 1080, fps: 25 });
  const { offerInfo, file } = await plannedMedia({ tracks, media: mediaOf(HEVC_MEGABITS * 1000, "avi") });
  assert.equal(offerInfo.bitDepth, null);
  assertSeconds(admittedDecodeSec(file), priceOf(FAMILIES.hevc, (1920 * 1080 * 25) / 1e6, HEVC_MEGABITS), "AVI HEVC");
});

// ---------------------------------------------------------------------------
// AC-8: an observed speed applies only to a source of the same size and picture rate
// ---------------------------------------------------------------------------

const OBSERVING_FINGERPRINT = { ffmpeg: "8.1.2", x264: "core 164", cpu: "test", threads: 4, devices: {} };

/** The session's media info with the codec and depth the same plan states in its offer (AC-2). */
const observedInfoOf = ({ sessionInfo, offerInfo }) => ({ ...sessionInfo, codec: offerInfo.codec, bitDepth: offerInfo.bitDepth });

/** The 10-bit HEVC 1080p film at this picture rate, its track stating its own rate. */
async function filmAt(fps) {
  const planned = await plannedMedia({
    tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10, fps, bitrateKbps: HEVC_MEGABITS * 1000 })],
    media: mediaOf(HEVC_MEGABITS * 1000 + 640)
  });
  return new SourceFile({ sourceKey: "source", fileIndex: 0, name: "film.mkv" }).learn(observedInfoOf(planned));
}

const OBSERVED_RUNG = { width: 426, height: 240, fps: 30 };

/** What the admission charges the rung for this file, on a host that has seen these observations. */
function admittedCostWith(observations, file) {
  const outputs = new OutputCatalog();
  /* test-double: {"collaborator":"host calibration and encode runs","reason":"unavailable-dependency","evidence":"The startup calibration and every run are ffmpeg processes on the Home Assistant host, over a torrent file.","preserves":"The real EncodeCost and LocalObservations, asked for an observed speed as the wiring asks them."} */
  const cost = new EncodeCost({
    outputs,
    host: () => ({ benchmark: [mode("ultrafast", OBSERVED_RUNG, RUNG_ENCODE_SEC)], decodeModel: MODEL, contentionPenalties: null,
      availability: { known: true, share: 1 }, encoderKind: "software",
      observedAloneSpeed: (session) => observations.slowestAloneSpeed(session.spec, contentOf(session.file)) }),
    runningEncoders: () => 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0,
    runsFor: () => [],
    stateFor: () => ENCODE_RUN_STATE.IDLE
  });
  return cost.loadForCandidate(observedRung(), file).costSec;
}

const observedRung = () => outputSpec({ transcodeVideo: true, ...OBSERVED_RUNG, preset: "ultrafast" });

/** A speed unlike any the model predicts for these films: 2.5 s of work per second of film. */
const OBSERVED_SPEED = 0.4;

function observedOn(file) {
  const observations = new LocalObservations({ fingerprint: OBSERVING_FINGERPRINT, filePath: "" });
  observations.noteEncode({ spec: observedRung(), content: contentOf(file), aloneSpeedX: OBSERVED_SPEED, segmentKbps: null });
  return observations;
}

const nothingObserved = () => new LocalObservations({ fingerprint: OBSERVING_FINGERPRINT, filePath: "" });

for (const [seen, priced] of [[30, 60], [60, 30]]) {
  test(`a speed seen on a ${seen} fps film leaves the admission of a ${priced} fps one unchanged`, async () => {
    const [seenFilm, pricedFilm] = [await filmAt(seen), await filmAt(priced)];
    assertSeconds(admittedCostWith(observedOn(seenFilm), pricedFilm), admittedCostWith(nothingObserved(), pricedFilm),
      `${priced} fps after ${seen} fps`);
  });
}

for (const fps of [30, 60]) {
  test(`a speed seen on a ${fps} fps film prices another ${fps} fps film of its size and bitrate`, async () => {
    const observations = observedOn(await filmAt(fps));
    assertSeconds(admittedCostWith(observations, await filmAt(fps)), 1 / OBSERVED_SPEED, `${fps} fps`);
  });
}

const SEGMENT_BYTES = 500_000;

/**
 * An encode of this film ends in the real wiring of the outputs with a measured speed and one closed segment; returns what
 * was kept on disk.
 */
async function keptAfterEncodeOf(t, planned) {
  const sessionInfo = observedInfoOf(planned);
  /* test-double: {"collaborator":"host calibration, host load reading, encode plan and the server's source media read","reason":"unavailable-dependency","evidence":"The calibration and every encode run are ffmpeg processes on the Home Assistant host, and the media read takes its bytes from a torrent.","preserves":"The real wireOutputs, OutputOpening, segment store and LocalObservations, on the media info the real planner made."} */
  const { manager, root, cleanup } = managerWithOwnStore({
    planless: true,
    availability: WHOLE_MACHINE,
    ffmpegBin: "/nonexistent/ffmpeg",
    videoEncoder: { kind: "software", name: "libx264" },
    softwarePresetBenchmark: OPENED_BENCHMARK,
    decodeCostModel: MODEL,
    calibration: { fingerprint: OBSERVING_FINGERPRINT, kinds: () => [], modesFor: () => OPENED_BENCHMARK },
    getCachedMediaInfo: () => sessionInfo,
    readSourceMedia: async () => sessionInfo
  });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const { output } = await manager.opening.open({ sourceKey: "source", fileIndex: 0, fileName: "film.mkv",
    transcodeVideo: true, targetWidth: 854, targetHeight: 480, exactSize: true });
  await mkdir(manager.segmentStore.directoryFor(output.outputKey, fmp4Format), { recursive: true });
  manager.segmentStore.publish(output.outputKey, "making-0-00000.mp4", fmp4Format, { bytes: Buffer.alloc(SEGMENT_BYTES) });
  qualityStateOf(output).lastAloneSpeed = OBSERVED_SPEED;
  /* test-double: {"collaborator":"EncodeRun","reason":"unavailable-dependency","evidence":"A run is an ffmpeg process over a torrent file.","preserves":"The ending of a run, as EncodeRuns is told of it."} */
  const run = {};
  manager.encodeRuns.noteRunEnded(output, run, { run: { state: ENCODE_RUN_STATE.IDLE }, from: 0, to: 0,
    ending: ENCODE_EXIT.STOPPED, because: "stopped" });
  const kept = JSON.parse(await readFile(path.join(root, "local-observations.json"), "utf8")).entries;
  return { speeds: Object.values(kept.speed).flat(), rates: Object.values(kept.rates).flat() };
}

/** A 10-bit HEVC film with one soundtrack of this rate; the track states no rate of its own. */
const filmWithSoundtrack = (audioKbps) => plannedMedia({
  tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10 }), soundtrack(0, audioKbps)],
  media: mediaOf(8570)
});

test("an encode of a file whose picture rate is the file's bound files no speed, and files its output rates",
  async (t) => {
    const planned = await filmWithSoundtrack(null);
    assert.equal(new SourceFile({ sourceKey: "source", fileIndex: 0, name: "film.mkv" })
      .learn(observedInfoOf(planned)).pictureRate.source, PICTURE_RATE_SOURCE.FILE_BOUND);
    const { speeds, rates } = await keptAfterEncodeOf(t, planned);
    assert.equal(rates.length, 1, "the output rates are filed");
    assert.deepEqual(speeds, []);
  });

test("an encode of a file whose track states its rate files the speed", async (t) => {
  const planned = await plannedMedia({
    tracks: [videoTrack("V_MPEGH/ISO/HEVC", { bitDepth: 10, bitrateKbps: 7603 }), soundtrack(0, null)],
    media: mediaOf(8570)
  });
  const { speeds, rates } = await keptAfterEncodeOf(t, planned);
  assert.deepEqual(speeds.map((reading) => reading.speedX), [OBSERVED_SPEED]);
  assert.equal(rates.length, 1);
});
