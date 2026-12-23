/**
 * @file A speed reading covers only film between two closed pieces of one run
 * (torrent-tv/meta#247, OpenSpec change `speed-readings-without-open`).
 *
 * Field 2026-12-22, JUX142 on the Home Assistant host: the encoder ran 1.53 to
 * 3.41x between its pieces, and the `first speed reading` values (0.77 to 1.17x)
 * contained each run's open, which the forecast also adds as its own term and
 * `EncodeCost.learnFrom` filed into learned costs: the open was counted twice.
 * The piece a run closes first is no reading. Here a real `EncodeRun` over a
 * fake process and a clock the check moves closes #0 at 3.750 s of its own
 * work and #1 at 5.750 s, and the readers (`EncodeCost`, `openSpeedOf`) are the
 * real ones. Nothing here reaches a torrent or an encoder.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { SoftwareEncoder } from "../../services/encode/SoftwareEncoder.js";
import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { runStateOf } from "../../services/encode/encode-run-state.js";
import { openSpeedOf } from "../../services/encode/run-open.js";
import { logger } from "../../utils/logger.js";
import { fakeProcess } from "./helpers/encode-run.js";
import { outputSpec } from "./helpers/output-spec.js";

const ADDRESS = "torrent:247a:fmt=fmp4:grid=kf@0:video-only:v=0/enc/libx264/854x480@24/veryfast/none/vbv=-";
const FIRST_CLOSED_AFTER_MS = 3750;
const SECOND_CLOSED_AFTER_MS = 2000;

/**
 * A run of 4 s pieces whose pieces are named closed `steps[n]` ms of own work after the one before (the first, after
 * the run was made); each `close` names the next one. The run is in `session.runs`.
 *
 * @param {{ info: (line: string) => void, warn: (line: string) => void }} [logger]
 * @param {{ steps?: number[], endOf?: (index: number) => number }} [what] - `endOf` is where a piece ends on the timeline.
 */
function theRun(logger = { info() {}, warn() {} }, { steps = [FIRST_CLOSED_AFTER_MS, SECOND_CLOSED_AFTER_MS],
  endOf = (index) => (index + 1) * 4 } = {}) {
  const clock = { at: 1000 };
  const child = fakeProcess();
  const readings = [];
  const session = {
    id: "247a000011112222", outputKey: ADDRESS, state: "ready",
    spec: outputSpec({ transcodeVideo: true }),
    file: { key: "torrent:247a:0", name: "film.mkv" },
    output: { encodeWidth: 854, encodeHeight: 480, outputFps: 24, softwarePreset: "veryfast" },
    runs: new Set()
  };
  const run = new EncodeRun({
    address: ADDRESS, encoder: new SoftwareEncoder(), from: 0, to: steps.length - 1, startSeconds: 0,
    buildArgs: () => [], spawn: () => child, logger,
    now: () => clock.at, monotonicNow: () => clock.at, publishesAlone: true,
    indexOfName: (name) => Number(/(\d+)\.mp4$/.exec(name)?.[1]),
    pieceEndSeconds: endOf,
    onSpeedMeasured: (reading) => readings.push(reading),
    onClosed: (name) => name
  });
  session.runs.add(run);
  let next = 0;
  return {
    run, session, readings, clock,
    /** The input read waits for the swarm for `ms`: time that is not the run's work. */
    idle(ms) {
      run.inputWaitBegins();
      clock.at += ms;
      run.inputWaitEnds();
    },
    /** The encoder names the next piece closed after its share of own work. */
    close() {
      clock.at += steps[next];
      child.stdio[3].write(`making-0-${String(next).padStart(5, "0")}.mp4\n`);
      next += 1;
    }
  };
}

/**
 * The real `EncodeCost` for a re-encoded picture on a host that prices it, so that a reading
 * `learnFrom` is given makes it write its `prediction` and `decodes at` lines.
 */
function costOfTheRun(session) {
  const framePixelsPerSecond = 854 * 480 * 24;
  qualityStateOf(session).predictedSpeedWhenOffered = 1.5;
  qualityStateOf(session).predictedMode = "fast";
  return new EncodeCost({
    outputs: { familyOf: () => [], outputsOn: () => [session], variantHeightOf: () => 0 },
    host: () => ({
      encoderKind: "software",
      benchmark: [{ preset: "veryfast", pixelsPerSec: framePixelsPerSecond * 20, interpolationError: null,
        bySize: [{ width: 854, height: 480, pixelsPerSec: framePixelsPerSecond * 20 }] }],
      decodeModel: null,
      contentionPenalties: null,
      availability: { known: true, share: 1 }
    }),
    runningEncoders: () => 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0,
    runsFor: (owner) => [...(owner.runs ?? [])],
    stateFor: (owner) => runStateOf(owner.runs)
  });
}

/** What `learnFrom` says in the log while `learning` runs. */
async function linesWritten(t, learning) {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  await learning();
  return lines;
}

// ------------------------------------------------------------- AC-11

test("the first piece a run closes gives no speed reading and tells nobody a speed", () => {
  const field = theRun();
  field.close();
  assert.equal(field.run.speedReading, null, "3.750 s of work for 4 s of film contain the run's open");
  assert.equal(field.run.speedX, 0);
  assert.deepEqual(field.readings, []);
});

test("the second piece gives the one reading: 4 s of film over 2.000 s of work, 2.00x, told once for #1", () => {
  const field = theRun();
  field.close();
  field.close();
  assert.equal(field.readings.length, 1, "told once");
  const [reading] = field.readings;
  assert.equal(reading.speed, 2);
  assert.equal(reading.workSeconds, 4);
  assert.equal(reading.workingSeconds, 2);
  assert.equal(reading.at, 1000 + FIRST_CLOSED_AFTER_MS + SECOND_CLOSED_AFTER_MS, "taken when #1 was named closed");
  assert.equal(reading.fromClosedPiece, true);
  assert.equal(field.run.speedReading.speed, 2);
});

test("the first piece's line says the run's open is in it and does not call it a speed reading", () => {
  const lines = [];
  const field = theRun({ info: (line) => lines.push(line), warn: (line) => lines.push(line) });
  field.close();
  const said = lines.filter((line) => line.includes("the run's open included"));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.ok(!lines.some((line) => line.includes("speed reading")), lines.join("\n"));
  field.close();
  assert.equal(lines.filter((line) => line.includes("the run's open included")).length, 1, "said once for the run");
  assert.ok(!lines.some((line) => line.includes("speed reading")), "and nothing about #1 is called a speed reading either");
});

// ------------------------------------------------------------- AC-12

test("the output's latest speed reading is none after the first piece and 2.00x after the second", () => {
  const field = theRun();
  const cost = costOfTheRun(field.session);
  field.close();
  assert.equal(cost.latestSpeedReadingOf(field.session), null, "the first piece is no reading of the output");
  field.close();
  assert.equal(cost.latestSpeedReadingOf(field.session)?.speed, 2);
});

test("learning from the run after its first piece writes no `prediction` and no `decodes at` line", async (t) => {
  const field = theRun();
  const cost = costOfTheRun(field.session);
  field.close();
  const lines = await linesWritten(t, () => cost.learnFrom(field.session, field.run));
  assert.deepEqual(lines.filter((line) => line.startsWith("prediction ") || line.includes(" decodes at ")), [], lines.join("\n"));
});

test("learning from the run after each of its two pieces writes one `prediction` and one `decodes at` line, both for 2.00x", async (t) => {
  const field = theRun();
  const cost = costOfTheRun(field.session);
  const lines = await linesWritten(t, async () => {
    field.close();
    await cost.learnFrom(field.session, field.run);
    field.close();
    await cost.learnFrom(field.session, field.run);
  });
  const predictions = lines.filter((line) => line.startsWith("prediction "));
  const decodes = lines.filter((line) => line.includes(" decodes at "));
  assert.equal(predictions.length, 1, lines.join("\n"));
  assert.match(predictions[0], /measured 2\.00x/);
  assert.equal(decodes.length, 1, lines.join("\n"));
  assert.match(decodes[0], /at 2\.00x, preset veryfast/);
});

test("the run's own reading is the speed of its open: 2.00x from the run", () => {
  const field = theRun();
  field.close();
  field.close();
  assert.deepEqual(openSpeedOf({ runReading: field.run.speedReading, outputReadings: field.readings, startupSpeed: 20 }),
    { speed: 2, source: "run" });
});

// ------------------------------------------------------------- AC-15

/** A run whose #0 has no known end and whose #1 and #2 are named closed at 5.750 s and 7.750 s of its own work. */
const unknownEndOfTheFirst = { steps: [3750, 2000, 2000], endOf: (index) => (index === 0 ? Number.NaN : (index + 1) * 4) };

/** The first-piece line of a picture's run. */
const isFirstPieceLine = (line) => line.includes("the run's open included");

test("a first piece with no known end gives no reading and no first-piece line", () => {
  const lines = [];
  const field = theRun({ info: (line) => lines.push(line), warn: (line) => lines.push(line) }, unknownEndOfTheFirst);
  field.close();
  assert.equal(field.run.speedReading, null);
  assert.deepEqual(field.readings, []);
  assert.deepEqual(lines.filter(isFirstPieceLine), [], "the run has had no first piece");
});

test("the piece after a first piece of unknown end has the run's start as baseline: it is the first piece, with its line and no reading", () => {
  const lines = [];
  const field = theRun({ info: (line) => lines.push(line), warn: (line) => lines.push(line) }, unknownEndOfTheFirst);
  field.close();
  field.close();
  assert.equal(field.run.speedReading, null, "8 s of film over 5.750 s contain the run's open");
  assert.deepEqual(field.readings, []);
  const said = lines.filter(isFirstPieceLine);
  assert.equal(said.length, 1, lines.join("\n"));
  assert.match(said[0], /first piece after 5\.750s of its own work, the run's open included; 8\.000s of film; /);
});

test("the piece after that gives the reading: 4 s of film over 2.000 s, 2.00x, the only one", () => {
  const field = theRun(undefined, unknownEndOfTheFirst);
  field.close();
  field.close();
  field.close();
  assert.deepEqual(field.readings.map((reading) => reading.speed), [2]);
  assert.equal(field.readings[0].workSeconds, 4);
  assert.equal(field.readings[0].workingSeconds, 2);
});

test("a first piece closed with no working time since the run's start gives no reading and no first-piece line", () => {
  const lines = [];
  const field = theRun({ info: (line) => lines.push(line), warn: (line) => lines.push(line) }, { steps: [0, 2000, 2000] });
  field.idle(3000);
  field.close();
  assert.equal(field.run.speedReading, null);
  assert.deepEqual(field.readings, []);
  assert.deepEqual(lines.filter(isFirstPieceLine), []);
});

test("the piece after a first piece with no working time is the run's first piece: its line and no reading, and the next gives 2.00x", () => {
  const lines = [];
  const field = theRun({ info: (line) => lines.push(line), warn: (line) => lines.push(line) }, { steps: [0, 2000, 2000] });
  field.idle(3000);
  field.close();
  field.close();
  assert.equal(field.run.speedReading, null, "8 s of film over 2.000 s of work since the run's start contain the run's open");
  assert.equal(lines.filter(isFirstPieceLine).length, 1, lines.join("\n"));
  field.close();
  assert.deepEqual(field.readings.map((reading) => reading.speed), [2]);
});
