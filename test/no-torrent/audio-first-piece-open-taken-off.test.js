/**
 * @file The first piece of an audio-only run gives a speed reading with the
 * run's open taken off (torrent-tv/meta#247, OpenSpec change
 * `speed-readings-without-open`).
 *
 * An audio-only output's open is measured apart from its runs: the host's audio
 * reading of the codec and operation (`startupSeconds`), the open the forecast
 * adds for it. Field 2026-12-22, JUX142: all 107 audio runs made one piece; their
 * first pieces took 0.177 to 1.007 s of the run's own work (median 0.281 s) for 4 s
 * of film, and the host's `mp3->copy` reading was 0.152 s. With that open taken
 * off the median piece keeps 0.129 s: 31.01x.
 *
 * The real manager wires the real `EncodeRuns`, `EncodeCost` and forecast; the
 * encoder's process is `fakeProcess`, `Date` is stood and moved by the check, the
 * audio calibration is stated, and the run's input is a stub. Nothing here reaches
 * a torrent or an encoder.
 */

import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { fakeProcess } from "./helpers/encode-run.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { OUTPUT_KEY, pollForecast } from "./support/viewer-forecast.js";

const KEY = "audio-open:fmt=fmp4:grid=kf@0:audio-only:a=0/copy";
const START_MS = 1_800_000_000_000;
const PIECES = 6;
const PIECE_SECONDS = 4;

/** The host's reading of `mp3->copy` at the proxy start of the field run. */
const MP3_COPY = { codec: "mp3", operation: "copy", file: "mp3.mp3", bytes: 64_000, durationSeconds: 4, channels: 2,
  samplingFrequency: 48_000, speed: 100, work: 4, elapsed: 0.2, processingSeconds: 0.048, startupSeconds: 0.152 };
const MP3_TRACK = { fileIndex: 0, sourceTrackIndex: 0, codec: "mp3", channels: 2, samplingFrequency: 48_000 };

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/**
 * The real manager with an audio-only `mp3` copy output on a host whose audio calibration is
 * `audioCalibration`; `run(ms)` makes a run of #0 whose piece is named closed `ms` after it was made.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ audioCalibration: object[], audioOnly?: boolean }} params
 */
async function theOutput(t, { audioCalibration, audioOnly = true }) {
  const lines = [];
  t.mock.method(logger, "info", (line) => { lines.push(String(line)); });
  t.mock.method(logger, "warn", (line) => { lines.push(`WARN ${line}`); });
  const children = [];
  t.mock.method(childProcess, "spawn", (_program, _args, options) => { const child = fakeProcess(); child.options = options; children.push(child); return child; });
  syncBuiltinESMExports();
  t.mock.timers.enable({ apis: ["Date"], now: START_MS });
  const { manager, root } = managerWithOwnStore({ planless: true, availability: WHOLE_MACHINE, ffmpegBin: "/nonexistent/ttv-247/no-encoder",
    audioCalibration, getCachedAudioTracks: () => [MP3_TRACK] });
  const times = Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS);
  const session = outputOn(manager, {
    id: "2470000000000011",
    key: KEY,
    audioOnly,
    spec: outputSpec({ audioOnly, transcodeAudio: false, cutGrid: "keyframe" }),
    timeline: new Timeline({ boundaries: times, cutGrid: "keyframe" }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "sound.mkv" }).learn({ durationSeconds: times[PIECES] }),
    // A format that judges nothing: the pieces are published as they are named.
    segmentFormat: { ...fmp4Format, id: "unjudged", readMediaRanges: undefined, needsSegmentRewrite: false },
    segmentCount: PIECES
  });
  t.after(async () => {
    t.mock.timers.reset();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await manager.lifecycle.disposeAll();
    await rm(root, { recursive: true, force: true });
  });
  manager.encodeOrchestrator.setSegmentCount(KEY, PIECES);
  // The run's input is one complete packet input, as in `audio-open-from-file.test.js`.
  manager.encodeInputs.take = (_output, index) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"),
    originSeconds: index * PIECE_SECONDS, bytes: 1, tracks: [], release() {}, stream: async function* () { yield Buffer.from("x"); } });
  return {
    manager, session, lines,
    /** A run of #0 whose only piece is named closed `ms` after the run was made. */
    async run(ms) {
      const made = manager.encodeRuns.makeRunOrRefusal(KEY, 0, 0, "a check asked for it");
      assert.equal(made.refused, undefined, `the run was refused: ${made.refused}`);
      // The plan, which this manager does not run, is what registers a run with its output.
      manager.encodeOrchestrator.adopt(KEY, made);
      await turns();
      // The encoder is the process with the fourth channel for its closed pieces; a host with no audio
      // reading for the codec also spawns a measurement of its startup.
      const child = children.find((spawned) => spawned.options?.stdio?.length === 4);
      assert.ok(child, "the run spawned no encoder");
      t.mock.timers.tick(ms);
      const name = "making-0r1-00000.mp4";
      writeFileSync(`${session.dirPath}/${name}`, "x");
      child.stdio[3].write(`${name}\n`);
      await turns();
      // A picture's last piece is published when the encoder ends.
      if (!audioOnly) { t.mock.timers.tick(100); child.exit(0); await turns(); }
      return made;
    },
    readings: () => manager.encodeRuns.speedReadingsOf(session),
    firstPieceLines: () => lines.filter((line) => line.includes("first piece"))
  };
}

test("a one-piece run named closed after 0.281 s gives one reading of 31.01x with the host's 0.152 s open taken off", async (t) => {
  const { run, readings } = await theOutput(t, { audioCalibration: [MP3_COPY] });
  const made = await run(281);
  assert.equal(readings().length, 1, "one reading");
  assert.ok(Math.abs(readings()[0].speed - 4 / 0.129) < 1e-6, `speed ${readings()[0].speed}`);
  assert.equal(readings()[0].workSeconds, 4);
  assert.equal(made.speedReading.openTakenOffSeconds, 0.152, "the run's reading says how much open was taken off");
  assert.equal(made.speedReading.fromClosedPiece, false, "its baseline is the run's start");
});

test("the audio first piece's line gives the film, the work and the open taken off, and does not say the open is included", async (t) => {
  const { run, firstPieceLines } = await theOutput(t, { audioCalibration: [MP3_COPY] });
  await run(281);
  const lines = firstPieceLines();
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /first piece 31\.01x — 4\.000s of film over 0\.281s of its own work less the run's open of 0\.152s; /);
  assert.ok(!lines[0].includes("the run's open included"), lines[0]);
});

test("the audio cost is learned from that reading: 0.129 s of work for 4 s of film", async (t) => {
  const { manager, session, run } = await theOutput(t, { audioCalibration: [MP3_COPY] });
  assert.equal(manager.encodeCost.audioVersionFor(session), 0, "nothing is learned before a run");
  await run(281);
  assert.equal(manager.encodeCost.audioVersionFor(session), 1, "filed as the audio cost");
  const priced = manager.encodeCost.loadOfOutput(KEY).costSec;
  assert.ok(Math.abs(priced - 0.129 / 4) < 1e-9, `priced at ${priced} s of work per second of film`);
});

test("a first piece closed exactly when the open ends gives no reading and the line of a picture's first piece", async (t) => {
  const { run, readings, firstPieceLines } = await theOutput(t, { audioCalibration: [MP3_COPY] });
  await run(152);
  assert.deepEqual(readings(), [], "no working time is left after the open");
  const lines = firstPieceLines();
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /first piece after 0\.152s of its own work, the run's open included; /);
});

test("a first piece with no audio reading for its codec gives no reading and the line of a picture's first piece", async (t) => {
  const { run, readings, firstPieceLines } = await theOutput(t, { audioCalibration: [] });
  await run(281);
  assert.deepEqual(readings(), []);
  const lines = firstPieceLines();
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /first piece after 0\.281s of its own work, the run's open included; /);
});

test("a first piece closed with an open of 0 s keeps its whole working time as the reading", async (t) => {
  const { run, readings } = await theOutput(t, { audioCalibration: [{ ...MP3_COPY, startupSeconds: 0 }] });
  const made = await run(281);
  assert.equal(readings().length, 1, "one reading");
  assert.ok(Math.abs(readings()[0].speed - 4 / 0.281) < 1e-6, `speed ${readings()[0].speed}`);
  assert.equal(made.speedReading.openTakenOffSeconds, 0);
});

test("a negative open is no open: the first piece gives no reading and the line of a picture's first piece", async (t) => {
  const { run, readings, firstPieceLines } = await theOutput(t, { audioCalibration: [{ ...MP3_COPY, startupSeconds: -0.1 }] });
  await run(281);
  assert.deepEqual(readings(), []);
  assert.match(firstPieceLines()[0], /first piece after 0\.281s of its own work, the run's open included; /);
});

test("a picture output's first piece takes no audio open off: no reading and its line", async (t) => {
  const { run, readings, firstPieceLines } = await theOutput(t, { audioCalibration: [MP3_COPY], audioOnly: false });
  await run(281);
  assert.deepEqual(readings(), []);
  const lines = firstPieceLines();
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /first piece after 0\.281s of its own work, the run's open included; /);
});

/**
 * The start forecast of the audio-only `mp3` copy output, with the host's audio reading and, when `reading` is
 * given, the encoder's speed reading `reading` for it, taken in the running set of the output alone.
 */
async function audioForecast(t, reading) {
  return pollForecast(t, { audioOnly: true, segments: 6, pieceSeconds: PIECE_SECONDS, open: null,
    wiring: { audioCalibration: [MP3_COPY], getCachedAudioTracks: () => [MP3_TRACK] },
    beforePolls: async ({ manager, session }) => {
      session.spec = outputSpec({ audioOnly: true, transcodeAudio: false, cutGrid: "keyframe" });
      delete manager.encodeCost.projectedSpeedOf;
      manager.encodeRuns.speedReadingsOf = () => reading === null ? [] : [{ speed: reading, at: START_MS - 1000, workSeconds: 4,
        workingSeconds: 4 / reading, fromClosedPiece: false, openTakenOffSeconds: 0.152, scopeOutputs: [OUTPUT_KEY],
        captureOwner: "proxy-encoder", captureClock: "performance", captureClockEpoch: performance.timeOrigin,
        captureStartedAtMonotonic: 1, captureCompletedAtMonotonic: 2 }];
    } });
}

test("a start forecast of the output with that reading has a finite delay that the reading gives", async (t) => {
  const withReading = await audioForecast(t, 4 / 0.129);
  const without = await audioForecast(t, null);
  assert.ok(Number.isFinite(withReading.delaySeconds), JSON.stringify(withReading));
  assert.notEqual(withReading.delaySeconds, without.delaySeconds,
    `delay ${withReading.delaySeconds} s with the reading, ${without.delaySeconds} s without it (${without.reason})`);
});

test("with no audio reading for the codec the forecast answers run-open-unavailable, as before", async (t) => {
  const forecast = await pollForecast(t, { audioOnly: true, segments: 6, pieceSeconds: PIECE_SECONDS, open: null,
    wiring: { audioCalibration: [], getCachedAudioTracks: () => [MP3_TRACK] } });
  assert.equal(forecast.reason, "run-open-unavailable");
  assert.equal(forecast.delaySeconds, null);
});
