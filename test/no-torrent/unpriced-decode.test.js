/**
 * @file One answer for a re-encode whose decoding cannot be priced
 * (torrent-tv/meta#520, OpenSpec change `source-picture-rate`).
 *
 * Field 2026-12-19: `canSustainOutput` answered `sustainable: true` for a calibrated
 * host that could not price the decode of the source, so the format choice picked an
 * output the admission then refused on every path, with a reason that named an encoding
 * cost instead of the missing fact. Unknown capacity is not capacity: a calibrated host
 * with an unpriced decode and no observation answers `sustainable: false` and says why.
 *
 * The functions are given plain values; the host and the machine admission are fakes.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { canSustainOutput } from "../../services/encode/hwaccel.js";
import { decideOutputFormat } from "../../services/encode/quality/output-format.js";
import { AudioOutput, CutGrid, OutputSpec, VideoOutput } from "../../services/encode/output/OutputSpec.js";
import * as sourceFile from "../../services/media/SourceFile.js";

const NO_MODEL_REASON = "this machine has no measurement of decoding";
const UNKNOWN_SOURCE_REASON = "the source's decoding cost is unknown";

/** The MPEG-2 decode model this host measured at startup (field log, 2026-12-19). */
const MPEG2_DECODE_MODEL = { pixelTerm: 0.001439, bitrateTerm: 0.005817, constantTerm: 0 };
const FILM = { megapixelsPerSecond: (720 * 480 * (24000 / 1001)) / 1e6, megabitsPerSecond: 7.603 };
const FRAME = { width: 360, height: 240 };
const OUTPUT_PIXELS_PER_SEC = FRAME.width * FRAME.height * 24;
/** A host that encodes that frame at twenty times realtime. */
const BENCHMARK = [{
  preset: "ultrafast",
  pixelsPerSec: OUTPUT_PIXELS_PER_SEC * 20,
  bySize: [{ ...FRAME, pixelsPerSec: OUTPUT_PIXELS_PER_SEC * 20 }],
  interpolationError: null
}];

const sustain = (params) => canSustainOutput({ benchmark: BENCHMARK, outputPixelsPerSec: OUTPUT_PIXELS_PER_SEC, frame: FRAME, ...params });

// ---------------------------------------------------------------------------
// canSustainOutput
// ---------------------------------------------------------------------------

test("a calibrated host with no decode model refuses a re-encode and says it has no measurement of decoding", { todo: "AC-6" }, () => {
  assert.deepEqual(sustain({ decodeModel: null, source: FILM }),
    { speed: null, sustainable: false, unpriced: NO_MODEL_REASON });
});

test("a calibrated host with a model and a source that states no frame rate refuses and names it", { todo: "AC-6" }, () => {
  assert.deepEqual(sustain({ decodeModel: MPEG2_DECODE_MODEL, source: null, missingDecode: ["frame rate"] }),
    { speed: null, sustainable: false, unpriced: `${UNKNOWN_SOURCE_REASON}: it states no frame rate` });
});

test("every missing fact of the source is named, joined with a comma", { todo: "AC-6" }, () => {
  assert.equal(sustain({ decodeModel: MPEG2_DECODE_MODEL, source: null, missingDecode: ["size", "frame rate", "bitrate"] }).unpriced,
    `${UNKNOWN_SOURCE_REASON}: it states no size, frame rate, bitrate`);
});

test("a source with no decode figures and no names missing says only that its decoding cost is unknown", { todo: "AC-6" }, () => {
  for (const missingDecode of [undefined, []]) {
    assert.equal(sustain({ decodeModel: MPEG2_DECODE_MODEL, source: null, missingDecode }).unpriced, UNKNOWN_SOURCE_REASON);
  }
});

test("with no decode model the missing model is the reason, whatever the source lacks", { todo: "AC-6" }, () => {
  assert.equal(sustain({ decodeModel: null, source: null, missingDecode: ["frame rate"] }).unpriced, NO_MODEL_REASON);
});

test("a host that was never calibrated still judges nothing, whatever the source lacks", () => {
  assert.deepEqual(canSustainOutput({ benchmark: null, decodeModel: null, source: null, missingDecode: ["frame rate"],
    outputPixelsPerSec: OUTPUT_PIXELS_PER_SEC }), { speed: null, sustainable: true });
});

test("a host calibrated with no mode that qualified refuses without an unpriced reason", () => {
  assert.deepEqual(canSustainOutput({ benchmark: [], decodeModel: null, source: null, missingDecode: ["frame rate"],
    outputPixelsPerSec: OUTPUT_PIXELS_PER_SEC }), { speed: null, sustainable: false });
});

test("an observation of the source's own decode prices a re-encode whatever the model and the source lack", () => {
  const answer = sustain({ decodeModel: null, source: null, missingDecode: ["frame rate"], observedDecodeCostSec: 0.1 });
  assert.equal(answer.sustainable, true);
  assert.ok(Math.abs(answer.speed - 1 / (0.1 + 1 / 20)) < 1e-9, `priced ${answer.speed}x`);
  assert.equal("unpriced" in answer, false);
});

test("a decode that the model prices gives a speed and no unpriced reason", () => {
  const answer = sustain({ decodeModel: MPEG2_DECODE_MODEL, source: FILM });
  assert.equal(answer.sustainable, true);
  assert.ok(answer.speed > 0);
  assert.equal("unpriced" in answer, false);
});

// ---------------------------------------------------------------------------
// decideOutputFormat
// ---------------------------------------------------------------------------

const SOFTWARE = { kind: "software", name: "libx264" };

/**
 * An output asked for of a 720x480 source on a calibrated host with the MPEG-2 decode model.
 * The machine admission is a fake that admits everything and counts the questions.
 *
 * @param {{ decode: object | null, missingDecode?: string[], benchmark?: unknown, decodeModel?: object | null, mode?: "auto" | "manual", exact?: boolean }} how
 */
function decide({ decode, missingDecode = [], benchmark = BENCHMARK, decodeModel = MPEG2_DECODE_MODEL, mode = "manual", exact = true }) {
  const admissionAsked = [];
  const decided = decideOutputFormat({
    encodesPicture: true,
    exact,
    target: { width: 426, height: 240 },
    source: { width: 720, height: 480, megabitsPerSecond: 7.603, pictureKbps: 7603, decode, missingDecode },
    fps: 24,
    encoder: SOFTWARE,
    benchmark,
    cost: { decodeModel, observedDecodeCostSec: null, requiredSpeed: null },
    chooseBudget: () => null,
    machineAdmission: (spec) => { admissionAsked.push(spec); return { admitted: true, reason: "", speedX: 2 }; },
    tonemap: false,
    specWith: (encode) => new OutputSpec({
      sourceKey: "torrent:abc",
      segmentFormatId: "fmp4",
      grid: new CutGrid({ kind: "uniform", fileIndex: 0 }),
      video: new VideoOutput({ fileIndex: 0, encode }),
      audio: new AudioOutput({ fileIndex: 0, trackIndex: 0, transcode: true })
    }),
    serving: { mode, linkMbps: null, keys: [], readyAt: () => false }
  });
  return { decided, admissionAsked };
}

test("a source with no frame rate is refused for it, bound to the machine, and the machine admission is not asked", { todo: "AC-6" }, () => {
  const { decided, admissionAsked } = decide({ decode: null, missingDecode: ["frame rate"] });
  assert.equal(decided.spec, null);
  assert.equal(decided.unavailable.reason, `${UNKNOWN_SOURCE_REASON}: it states no frame rate`);
  assert.equal(decided.unavailable.bound, "machine");
  assert.equal(admissionAsked.length, 0, "no output is priced, so none is put to the admission");
});

test("a source with no frame rate is refused for it at every size AUTO would try", { todo: "AC-6" }, () => {
  const { decided, admissionAsked } = decide({ decode: null, missingDecode: ["frame rate"], mode: "auto", exact: false });
  assert.equal(decided.spec, null);
  assert.equal(decided.unavailable.reason, `${UNKNOWN_SOURCE_REASON}: it states no frame rate`);
  assert.equal(decided.unavailable.bound, "machine");
  assert.equal(admissionAsked.length, 0);
});

test("a host with no decode model refuses every output with the missing measurement as the reason", { todo: "AC-6" }, () => {
  const { decided, admissionAsked } = decide({ decode: FILM, decodeModel: null });
  assert.equal(decided.spec, null);
  assert.equal(decided.unavailable.reason, NO_MODEL_REASON);
  assert.equal(decided.unavailable.bound, "machine");
  assert.equal(admissionAsked.length, 0);
});

test("a source whose decoding the model prices is given its output, and the machine admission is asked", () => {
  const { decided, admissionAsked } = decide({ decode: FILM });
  assert.equal(decided.unavailable, null);
  assert.deepEqual([decided.spec.video.encode.width, decided.spec.video.encode.height], [FRAME.width, FRAME.height]);
  assert.ok(admissionAsked.length > 0);
});

test("a host that was never calibrated gives the output of a source whose frame rate is unstated", () => {
  const { decided } = decide({ decode: null, missingDecode: ["frame rate"], benchmark: null });
  assert.equal(decided.unavailable, null);
  assert.equal(decided.spec.video.encode.width, FRAME.width);
});

// ---------------------------------------------------------------------------
// missingDecodeInputs
// ---------------------------------------------------------------------------

const STATED = { width: 720, height: 480, fps: 24000 / 1001, bitrateKbps: 7603, codec: "mpeg2video" };

test("a source that states its size, frame rate and bitrate misses no decode input", { todo: "AC-6" }, () => {
  assert.deepEqual(sourceFile.missingDecodeInputs(STATED), []);
});

test("each decode input a source does not state is named", { todo: "AC-6" }, () => {
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, width: null }), ["size"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, height: 0 }), ["size"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, fps: null }), ["frame rate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, bitrateKbps: null }), ["bitrate"]);
});

test("a value that is not greater than 0 is not stated", { todo: "AC-6" }, () => {
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, fps: 0 }), ["frame rate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, fps: -24 }), ["frame rate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, bitrateKbps: 0 }), ["bitrate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, width: Number.NaN }), ["size"]);
});

test("the missing inputs are named in the order size, frame rate, bitrate", { todo: "AC-6" }, () => {
  assert.deepEqual(sourceFile.missingDecodeInputs({ codec: "mpeg2video" }), ["size", "frame rate", "bitrate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs(null), ["size", "frame rate", "bitrate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, height: null, bitrateKbps: null }), ["size", "bitrate"]);
  assert.deepEqual(sourceFile.missingDecodeInputs({ ...STATED, fps: null, bitrateKbps: null }), ["frame rate", "bitrate"]);
});

test("the decode characteristics of a source are null exactly when a decode input is missing", { todo: "AC-6" }, () => {
  const fields = ["width", "height", "fps", "bitrateKbps"];
  for (let missing = 0; missing < 2 ** fields.length; missing++) {
    const info = { ...STATED };
    fields.forEach((field, at) => { if (missing & (1 << at)) info[field] = null; });
    assert.equal(sourceFile.sourceDecodeCharacteristics(info) === null, sourceFile.missingDecodeInputs(info).length > 0,
      `with ${JSON.stringify(info)}`);
  }
});
