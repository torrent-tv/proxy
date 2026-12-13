/**
 * @file How fast this machine produces one output.
 *
 * The figure every decision in the encoding layer rests on: where an encoder
 * goes and how many run are both worked out from arrivals, and an arrival is a
 * distance divided by this. There must therefore ALWAYS be an answer, and each
 * of the three that can be given is a measurement rather than a guess.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { canSustainOutput } from "../../services/encode/hwaccel.js";
import { outputSpec } from "./helpers/output-spec.js";

const PICTURE = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * @param {object[]} sessions
 * @param {{ copySpeedX?: number | null, benchmark?: object[] | null, decodeModel?: object | null }} host
 */
function costOf(sessions, host = {}) {
  const outputs = new OutputCatalog();
  sessions.forEach(({ lastAloneSpeed, ...session }, index) => {
    // What a run measured belongs to the quality component's state of the output.
    qualityStateOf(session).lastAloneSpeed = lastAloneSpeed ?? undefined;

    outputs.set(String(index), session);
  });
  return new EncodeCost({
    runsFor: () => [],
    stateFor: () => "IDLE",
    outputs,
    host: () => ({
      benchmark: host.benchmark ?? null,
      decodeModel: host.decodeModel ?? null,
      contentionPenalties: null,
      copySpeedX: host.copySpeedX ?? null,
      availability: null
    }),
    audioCostKey: () => "",
    runningEncoders: () => 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0
  });
}

test("a run on this output outranks every prediction", () => {
  // It is this machine, this material and these settings. Nothing said before
  // the fact beats something seen happening.
  const cost = costOf(
    [{ outputKey: PICTURE, spec: outputSpec(), lastAloneSpeed: 9.5 }],
    { copySpeedX: 600 }
  );
  assert.equal(cost.speedForOutput(PICTURE), 9.5);
});

test("a copied picture is priced by the startup copy measurement", () => {
  // The branch that had no figure at all until it was measured: copying neither
  // decodes nor encodes, so neither the preset benchmark nor the decode model
  // describes it, and a copied output was planned with no speed until its own
  // run had been running long enough to report one.
  const cost = costOf(
    [{ outputKey: PICTURE, spec: outputSpec(), lastAloneSpeed: null }],
    { copySpeedX: 602 }
  );
  assert.equal(cost.speedForOutput(PICTURE), 602);
});

test("the fastest reading wins where several sessions produce one output", () => {
  // Two sessions whose output parameters agree ARE one output, so what either
  // of them measured about this machine is true of the other.
  const cost = costOf([
    { outputKey: PICTURE, spec: outputSpec(), lastAloneSpeed: 4 },
    { outputKey: PICTURE, spec: outputSpec(), lastAloneSpeed: 7 }
  ]);
  assert.equal(cost.speedForOutput(PICTURE), 7);
});

test("an output absent from the live registry says nothing about what the machine is doing", () => {
  const cost = costOf([], { copySpeedX: 602 });
  assert.equal(cost.speedForOutput(PICTURE), 0, "no registered output, so nothing to say");
});

test("another output's reading is not borrowed", () => {
  // Two outputs are two different pieces of work — a picture re-encoded to 480p
  // and the same picture copied are not the same speed.
  const cost = costOf([
    { outputKey: "other", spec: outputSpec(), lastAloneSpeed: 40 }
  ]);
  assert.equal(cost.speedForOutput(PICTURE), 0);
});

// The startup speed of an output: what the host measured before any run, which
// no run reading (and so no open) has entered. The run's open is computed from
// it where no closed piece has been seen (open-measurement, design fact 9).
const BENCHMARK = [
  { preset: "fast", pixelsPerSec: 17.0e6 },
  { preset: "ultrafast", pixelsPerSec: 67.5e6 }
];
const DECODE_MODEL = { pixelTerm: 0.007742, bitrateTerm: 0, constantTerm: 0 };
const SOURCE = { megapixelsPerSecond: (1920 * 1080 * 24) / 1e6, megabitsPerSecond: 8 };
const REENCODED = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/360p";
const AUDIO = "torrent:abc:fmt=fmp4:grid=kf@0:audio-only:a=0";

test("a copied output's startup speed is the host's measured copy speed", { todo: "AC-1" }, () => {
  // A run's reading is not consulted: 9.5 here contains the open, 602 does not.
  const cost = costOf(
    [{ outputKey: PICTURE, spec: outputSpec(), lastAloneSpeed: 9.5 }],
    { copySpeedX: 602 }
  );
  assert.equal(cost.startupSpeedForOutput(PICTURE), 602);
});

test("a re-encoded output's startup speed is the benchmark's speed for its picture", { todo: "AC-1" }, () => {
  const session = {
    outputKey: REENCODED,
    spec: outputSpec({ transcodeVideo: true, width: 640, height: 360, preset: "fast" }),
    output: { encodeWidth: 640, encodeHeight: 360, outputFps: 24 },
    file: { decode: SOURCE },
    lastAloneSpeed: 9.5
  };
  const expected = canSustainOutput({
    benchmark: BENCHMARK,
    decodeModel: DECODE_MODEL,
    source: SOURCE,
    outputPixelsPerSec: 640 * 360 * 24,
    observedDecodeCostSec: null,
    concurrentCostSec: 0,
    frame: { width: 640, height: 360 }
  }).speed;
  assert.ok(expected > 0, "the fixture's benchmark yields a speed");
  const cost = costOf([session], { copySpeedX: 602, benchmark: BENCHMARK, decodeModel: DECODE_MODEL });
  assert.equal(cost.startupSpeedForOutput(REENCODED), expected);
});

test("an unknown output has no startup speed", { todo: "AC-1" }, () => {
  const cost = costOf([], { copySpeedX: 602 });
  assert.equal(cost.startupSpeedForOutput(PICTURE), 0);
});

test("an audio-only output has no startup speed, so its open is not noted", { todo: "AC-1" }, () => {
  // No startup measurement describes an audio-only output; the copy speed is the
  // picture's and must not stand in for it.
  const cost = costOf(
    [{ outputKey: AUDIO, spec: outputSpec({ audioOnly: true }), lastAloneSpeed: null }],
    { copySpeedX: 602 }
  );
  assert.equal(cost.startupSpeedForOutput(AUDIO), 0);
});
