/**
 * @file The startup of an audio codec no packaged sample has is measured on
 * the opened file, ahead of the viewer's wait (torrent-tv/meta#239).
 *
 * Field 2026-12-21, `c0930.com_chijyo0073.wmv`: the sound is WMA Pro
 * transcoded to AAC, no packaged reading has `wmapro`, and 1 006 of 1 007
 * `playback readiness` lines of the viewer said `run-open-unavailable` for the
 * audio output during 30 minutes.
 *
 * The real manager builds a packet-fed run of an audio-only output. The run's
 * encoder path names no program, so the run cannot start one; the measurement
 * runs on the runner and clock this check states. Nothing here reaches a
 * torrent: the source, the input and the readings are plain values.
 */

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { audioReadingFor } from "../../services/encode/audio-calibration.js";
import { AudioReadings } from "../../services/encode/AudioReadings.js";
import { shareAdmittedInput } from "../../services/encode/shared-admitted-input.js";
import { logger } from "../../utils/logger.js";
import { outputSpec } from "./helpers/output-spec.js";
import { measurementProcesses } from "./support/measurement-processes.js";
import { AUDIO_KEY, OUTPUT_KEY, pollForecast } from "./support/viewer-forecast.js";

/** The packaged readings of the host: AAC only, as a host without a WMA sample has them. */
const PACKAGED = ["copy", "aac"].map(operation => ({ codec: "aac", operation, file: "aac.m4a", bytes: 64_000, durationSeconds: 4,
  channels: 2, samplingFrequency: 48_000, speed: 200, work: 4, elapsed: 0.07, processingSeconds: 0.02, startupSeconds: 0.05 }));

/** The bytes of the first admitted input of the run, piece #0. */
const INPUT = Buffer.from("the matroska input of piece #0, as the run writes it to its stdin");

/** The measurement's process exits 450 ms after it was spawned, on the check's clock. */
const EXIT_MS = 450;

/** `startupSeconds` of a process that ran 450 ms and printed `rtime=0.050s`: the elapsed time less the printed runtime and its decimal resolution. */
const STARTUP = EXIT_MS / 1000 - (0.050 + 0.001);

/** The logger's own info, given back after a check that builds two scenes. */
const INFO = logger.info;

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/**
 * A waiting viewer of an audio-only output whose sound is `codec`, on a host
 * with `audioCalibration`; `steps` runs once the outputs are built and before
 * the viewer asks.
 *
 * @param {object} t
 * @param {object} [scene]
 * @returns {Promise<{ forecast: object, processes: object, manager: object, lines: string[], warnings: string[] }>}
 */
async function openedFile(t, { codec = "wmapro", audioCalibration = PACKAGED, audio = null, audioOnly = true, segments = 1, releases = [],
  holdInput = false, steps = async () => {} } = {}) {
  const warnings = [];
  mock.method(logger, "warn", line => warnings.push(line));
  t.after(() => mock.restoreAll());
  const processes = measurementProcesses();
  // A process whose stdin takes nothing until `resumeInput()`: its input is being written while the run's own write has ended.
  const held = [];
  const spawn = !holdInput ? processes.spawn : (...args) => {
    const child = processes.spawn(...args);
    const write = child.stdin._write;
    child.stdin._write = (chunk, encoding, done) => { held.push(() => write.call(child.stdin, chunk, encoding, done)); };
    return child;
  };
  const resumeInput = () => { for (const resume of held.splice(0)) resume(); };
  const lines = [];
  let manager = null;
  const forecast = await pollForecast(t, { audioOnly, segments, open: null, lines, audio,
    wiring: {
      // No program is there: a run that is built cannot start an encoder.
      ffmpegBin: "/nonexistent/ttv-239/no-encoder",
      audioCalibration,
      getCachedAudioTracks: () => [{ fileIndex: 0, sourceTrackIndex: 0, codec, channels: 2, samplingFrequency: 48_000 }],
      audioMeasurement: { spawn, now: processes.now }
    },
    beforePolls: async parts => {
      manager = parts.manager;
      // Every input the runs take is one complete packet input of `INPUT`.
      manager.encodeInputs.take = (_output, index) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"),
        originSeconds: index, bytes: INPUT.length, tracks: [], release() { releases.push(index); }, stream: async function* () { yield INPUT; } });
      await steps({ manager, processes, resumeInput, session: parts.session });
    } });
  // Each scene gives back the info it found, and hooks run in the order they were added: a second scene would leave the first one's.
  t.after(() => { logger.info = INFO; });
  return { forecast, processes, manager, lines, warnings };
}

/** Build the run of `address` from piece #0 and let it start; the run is returned. */
async function spawnRun(manager, address = OUTPUT_KEY, piece = 0) {
  const made = manager.encodeRuns.makeRunOrRefusal(address, piece, piece, "a check asked for it");
  assert.equal(made.refused, undefined, `the run of ${address} was refused: ${made.refused}`);
  await turns();
  return made;
}

const measurementLines = lines => lines.filter(line => line.startsWith("audio calibration: "));

test("the first packet-fed run of a codec no reading has spawns one measurement process, fed from stdin with the run's input",
  { timeout: 10_000 }, async t => {
    let child = null;
    await openedFile(t, { steps: async ({ manager, processes }) => {
      await spawnRun(manager);
      assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
      child = processes.children[0];
      await child.stdinFinished;
    } });
    const args = child.args;
    const pair = (flag, value) => args.some((arg, place) => arg === flag && args[place + 1] === value);
    assert.ok(pair("-f", "matroska") && pair("-i", "pipe:0"), `the input is not matroska on stdin: ${args.join(" ")}`);
    assert.ok(args.includes("-benchmark"), args.join(" "));
    assert.ok(pair("-c:a", "aac"), `the operation is not aac: ${args.join(" ")}`);
    assert.equal(child.options.stdio?.[0], "pipe", "the process's stdin is not a pipe");
    assert.deepEqual(child.received(), INPUT, "the process's stdin did not receive exactly the run's input");
  });

test("a measured startup becomes the host's reading of the codec, and the output's forecast has a delay",
  { timeout: 10_000 }, async t => {
    let readings = null;
    const { forecast } = await openedFile(t, { steps: async ({ manager, processes }) => {
      await spawnRun(manager);
      assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
      await processes.children[0].stdinFinished;
      processes.children[0].finish({ atMs: EXIT_MS });
      await turns();
      assert.equal(typeof manager.audioReadings?.readingsOf, "function", "the manager has no owner of the host's audio readings");
      readings = manager.audioReadings.readingsOf();
    } });
    const measured = readings.find(reading => reading.codec === "wmapro" && reading.operation === "aac");
    assert.equal(measured?.startupSeconds, STARTUP, JSON.stringify(measured));
    const read = audioReadingFor(readings, { codec: "wmapro", transcode: true, channels: 2, samplingFrequency: 48_000 });
    assert.equal(read?.basis, "measured-reference", JSON.stringify(read));
    assert.equal(read.startupSeconds, STARTUP);
    assert.notEqual(forecast.reason, "run-open-unavailable", JSON.stringify(forecast));
    assert.ok(Number.isFinite(forecast.delaySeconds), JSON.stringify(forecast));
  });

test("the open of the output is the measured startup: its forecast equals the forecast with a packaged reading of that startup",
  { timeout: 10_000 }, async t => {
    const { forecast: measured } = await openedFile(t, { steps: async ({ manager, processes }) => {
      await spawnRun(manager);
      assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
      await processes.children[0].stdinFinished;
      processes.children[0].finish({ atMs: EXIT_MS });
      await turns();
    } });
    const packaged = { codec: "wmapro", operation: "aac", bytes: INPUT.length, durationSeconds: 4, channels: 2, samplingFrequency: 48_000,
      speed: 4 / (0.050 + 0.001), work: 4, elapsed: EXIT_MS / 1000, processingSeconds: 0.050 + 0.001, startupSeconds: STARTUP };
    const { forecast: stated } = await openedFile(t, { audioCalibration: [...PACKAGED, packaged],
      steps: async ({ manager }) => { await spawnRun(manager); } });
    assert.ok(Number.isFinite(stated.delaySeconds), JSON.stringify(stated));
    assert.equal(measured.delaySeconds, stated.delaySeconds, JSON.stringify(measured));
  });

test("while the measurement runs the open is unknown and the forecast says run-open-unavailable",
  { timeout: 10_000 }, async t => {
    const { forecast } = await openedFile(t, { steps: async ({ manager, processes }) => {
      await spawnRun(manager);
      assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
      await processes.children[0].stdinFinished;
    } });
    assert.equal(forecast.reason, "run-open-unavailable");
    assert.equal(forecast.delaySeconds, null);
    assert.equal(forecast.unavailableRun?.trackId, OUTPUT_KEY);
  });

test("a measurement that exits with code 1 leaves no reading, the open unknown, one warning, and is not tried again",
  { timeout: 10_000 }, async t => {
    let readings = null, built = null;
    const { forecast, processes, warnings } = await openedFile(t, { steps: async ({ manager, processes }) => {
      await spawnRun(manager);
      assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
      await processes.children[0].stdinFinished;
      processes.children[0].finish({ atMs: EXIT_MS, code: 1 });
      await turns();
      assert.equal(typeof manager.audioReadings?.readingsOf, "function", "the manager has no owner of the host's audio readings");
      readings = manager.audioReadings.readingsOf();
      // A later run of the same codec and operation, once the failure is said.
      built = await spawnRun(manager);
    } });
    assert.ok(built, "the later run was not built");
    assert.equal(readings.some(reading => reading.codec === "wmapro"), false, JSON.stringify(readings));
    assert.equal(forecast.reason, "run-open-unavailable");
    assert.equal(forecast.delaySeconds, null);
    assert.equal(measurementLines(warnings).length, 1, measurementLines(warnings).join("\n"));
    assert.equal(processes.children.length, 1, "a failed measurement was tried again");
  });

test("a second output of the same codec and operation, spawned while the measurement runs, spawns no second process",
  { timeout: 10_000 }, async t => {
    const { processes } = await openedFile(t, { audio: {}, steps: async ({ manager, processes }) => {
      await spawnRun(manager, OUTPUT_KEY);
      await spawnRun(manager, AUDIO_KEY);
      assert.ok(processes.children.length > 0, "no measurement process was spawned for the first run");
    } });
    assert.equal(processes.children.length, 1);
  });

test("a second run of the output after a measurement succeeded spawns no second process", { timeout: 10_000 }, async t => {
  const { processes } = await openedFile(t, { steps: async ({ manager, processes }) => {
    await spawnRun(manager);
    assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
    await processes.children[0].stdinFinished;
    processes.children[0].finish({ atMs: EXIT_MS });
    await turns();
    await spawnRun(manager);
  } });
  assert.equal(processes.children.length, 1);
});

test("a codec with a packaged reading is not measured and opens at the packaged startup", { timeout: 10_000 }, async t => {
  const { forecast, processes } = await openedFile(t, { codec: "aac", steps: async ({ manager }) => { await spawnRun(manager); } });
  assert.equal(processes.children.length, 0);
  assert.notEqual(forecast.reason, "run-open-unavailable", JSON.stringify(forecast));
  assert.ok(Number.isFinite(forecast.delaySeconds), JSON.stringify(forecast));
});

test("a measured startup is said once, at info, with the file, the piece, the startup and the speed", { timeout: 10_000 }, async t => {
  const { lines } = await openedFile(t, { steps: async ({ manager, processes }) => {
    await spawnRun(manager);
    assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
    await processes.children[0].stdinFinished;
    processes.children[0].finish({ atMs: EXIT_MS });
    await turns();
    await spawnRun(manager);
  } });
  // Speed: the 4 s of `out_time_us` over the 0.051 s of processing, 78.43x.
  assert.deepEqual(measurementLines(lines),
    ['audio calibration: wmapro->aac measured on the opened file "video.mkv" piece #0: startup 0.399s, speed 78.4x']);
});

test("a failed measurement is said once, at warn, with the file, the piece and a reason naming the exit code", { timeout: 10_000 }, async t => {
  const { warnings } = await openedFile(t, { steps: async ({ manager, processes }) => {
    await spawnRun(manager);
    assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
    await processes.children[0].stdinFinished;
    processes.children[0].finish({ atMs: EXIT_MS, code: 1 });
    await turns();
  } });
  const said = measurementLines(warnings);
  assert.equal(said.length, 1, said.join("\n"));
  const prefix = 'audio calibration: wmapro->aac could not be measured on the opened file "video.mkv" piece #0: ';
  assert.ok(said[0].startsWith(prefix), said[0]);
  assert.match(said[0].slice(prefix.length), /\b1\b/, "the reason does not name the exit code");
});

// What the run, the host and the readings do with the input and the numbers around the measurement (torrent-tv/meta#239, design 11 items 2 and 3).

test("the measurement process is the host's program and the piece named is the run's first", { timeout: 10_000 }, async t => {
  const { lines, processes } = await openedFile(t, { segments: 5, steps: async ({ manager, processes }) => {
    await spawnRun(manager, OUTPUT_KEY, 2);
    assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
    await processes.children[0].stdinFinished;
    processes.children[0].finish({ atMs: EXIT_MS });
    await turns();
  } });
  assert.equal(processes.children[0].program, "/nonexistent/ttv-239/no-encoder");
  assert.match(measurementLines(lines).join("\n"), /on the opened file "video\.mkv" piece #2: /);
});

test("a run of a picture asks for no measurement of a sound", { timeout: 10_000 }, async t => {
  const asked = [];
  const { processes } = await openedFile(t, { audioOnly: false, steps: async ({ manager }) => {
    manager.audioReadings.measureFrom = (...args) => { asked.push(args); return Promise.resolve(); };
    await spawnRun(manager);
  } });
  assert.equal(asked.length, 0);
  assert.equal(processes.children.length, 0);
});

test("the input of a run whose codec has a reading is released once", { timeout: 10_000 }, async t => {
  const releases = [];
  await openedFile(t, { codec: "aac", releases, steps: async ({ manager }) => { await spawnRun(manager); } });
  assert.deepEqual(releases, [0]);
});

test("the input of a run is released once, and not before the measurement has written it", { timeout: 10_000 }, async t => {
  const releases = [];
  await openedFile(t, { releases, holdInput: true, steps: async ({ manager, processes, resumeInput }) => {
    await spawnRun(manager);
    assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
    // The run's own write ended at once: no encoder is there to read it.
    assert.deepEqual(releases, [], "the input was released while the measurement had not written it");
    resumeInput();
    await processes.children[0].stdinFinished;
    await turns();
    assert.deepEqual(releases, [0]);
    processes.children[0].finish({ atMs: EXIT_MS });
    await turns();
    assert.deepEqual(releases, [0]);
  } });
});

test("the cost of an audio output that has measured nothing of its own is priced by the measured startup's reading", { timeout: 10_000 }, async t => {
  let cost = null;
  await openedFile(t, { steps: async ({ manager, processes, session }) => {
    session.lastAloneSpeed = null;
    await spawnRun(manager);
    await processes.children[0].stdinFinished;
    processes.children[0].finish({ atMs: EXIT_MS });
    await turns();
    cost = manager.encodeCost.loadOfOutput(OUTPUT_KEY);
  } });
  // The reading's speed is the 4 s of media over the printed runtime and its resolution, and the cost is its inverse.
  const processingSeconds = 0.050 + 0.001;
  assert.equal(cost?.costSec, 1 / (4 / processingSeconds), JSON.stringify(cost));
});

test("a copied sound's bit rate comes from the measured reading: the forecast equals that with a packaged reading of the same bytes, and not of others",
  { timeout: 10_000 }, async t => {
    const copied = async (audioCalibration, measure) => (await openedFile(t, { audioCalibration, segments: 3,
      steps: async ({ manager, processes, session }) => {
        session.spec = outputSpec({ audioOnly: true, transcodeAudio: false });
        await spawnRun(manager);
        if (measure) await endMeasurement(processes.children[0]);
      } })).forecast;
    const packagedCopy = bytes => ({ codec: "wmapro", operation: "copy", bytes, durationSeconds: 4, channels: 2, samplingFrequency: 48_000,
      speed: 4 / (0.050 + 0.001), work: 4, elapsed: EXIT_MS / 1000, processingSeconds: 0.050 + 0.001, startupSeconds: STARTUP });
    const measured = await copied(PACKAGED, true);
    const stated = await copied([...PACKAGED, packagedCopy(INPUT.length)], false);
    const other = await copied([...PACKAGED, packagedCopy(INPUT.length * 1000)], false);
    assert.ok(Number.isFinite(stated.delaySeconds), JSON.stringify(stated));
    assert.equal(measured.delaySeconds, stated.delaySeconds);
    assert.notEqual(other.delaySeconds, stated.delaySeconds, "the forecast does not read the reading's bytes");
  });

/** An output of `audioCodec` whose audio is copied or transcoded, as the host's readings are asked to measure it. */
const outputOf = ({ transcode = true, audioCodec = undefined } = {}) => ({ file: { name: "video.mkv", media: audioCodec ? { audioCodec } : undefined },
  spec: { carries: "audio-only", audio: { transcode } } });

/** An admitted input that counts the calls of its `release`, and says whether it was let go of at all. */
function countedInput() {
  const input = { kind: "result", releases: 0, released: false, fingerprint: "0".repeat(64), originSeconds: 0, bytes: INPUT.length, tracks: [],
    release() { input.releases += 1; input.released = true; }, stream: async function* () { yield INPUT; } };
  return input;
}

/** The host's readings on a fake runner and clock, with the lines they say. */
function readingsOn({ audioDescriptionOf = () => ({ codec: "wmapro", channels: 2, samplingFrequency: 48_000 }), ffmpegBin = () => "/nonexistent/ttv-239/ffmpeg" } = {}) {
  const processes = measurementProcesses();
  const infos = [], warnings = [];
  const readings = new AudioReadings({ packaged: PACKAGED, logger: { info: line => infos.push(line), warn: line => warnings.push(line) },
    ffmpegBin, spawn: processes.spawn, now: processes.now, audioDescriptionOf });
  return { readings, processes, infos, warnings };
}

/** Let the process of `child` end as the measurement of 4 s that took 450 ms. */
async function endMeasurement(child) {
  await child.stdinFinished;
  child.finish({ atMs: EXIT_MS });
  await turns();
}

test("a copy is measured as a copy, filed as a copy and said as a copy", { timeout: 10_000 }, async () => {
  const { readings, processes, infos } = readingsOn();
  const input = countedInput();
  void readings.measureFrom(outputOf({ transcode: false }), input, 0);
  await turns();
  assert.ok(processes.children[0].args.some((arg, place) => arg === "-c:a" && processes.children[0].args[place + 1] === "copy"), processes.children[0].args.join(" "));
  await endMeasurement(processes.children[0]);
  assert.equal(readings.readingsOf().find(reading => reading.codec === "wmapro")?.operation, "copy");
  assert.match(infos.join("\n"), /audio calibration: wmapro->copy measured on the opened file "video\.mkv" piece #0: /);
});

test("the reading of a measurement states what was written, the measured media, and the track's channels and sampling frequency", { timeout: 10_000 }, async () => {
  const { readings, processes } = readingsOn();
  void readings.measureFrom(outputOf(), countedInput(), 0);
  await turns();
  await endMeasurement(processes.children[0]);
  const reading = readings.readingsOf().find(each => each.codec === "wmapro");
  assert.equal(reading.bytes, INPUT.length);
  assert.equal(reading.durationSeconds, 4);
  assert.equal(reading.channels, 2);
  assert.equal(reading.samplingFrequency, 48_000);
  assert.equal(reading.work, 4);
});

test("a dimension the track does not state is left out of its reading", { timeout: 10_000 }, async () => {
  const { readings, processes } = readingsOn({ audioDescriptionOf: () => ({ codec: "wmapro", channels: 0, samplingFrequency: 0 }) });
  void readings.measureFrom(outputOf(), countedInput(), 0);
  await turns();
  await endMeasurement(processes.children[0]);
  const reading = readings.readingsOf().find(each => each.codec === "wmapro");
  assert.equal("channels" in reading, false, JSON.stringify(reading));
  assert.equal("samplingFrequency" in reading, false, JSON.stringify(reading));
});

test("the codec is the file's own when the track description names none, and an output with no codec at all is not measured", { timeout: 10_000 }, async () => {
  const fromFile = readingsOn({ audioDescriptionOf: () => null });
  void fromFile.readings.measureFrom(outputOf({ audioCodec: "wmapro" }), countedInput(), 0);
  await turns();
  assert.equal(fromFile.processes.children.length, 1);
  await endMeasurement(fromFile.processes.children[0]);
  assert.equal(fromFile.readings.readingsOf().some(reading => reading.codec === "wmapro"), true);
  const none = readingsOn({ audioDescriptionOf: () => null });
  const input = countedInput();
  await none.readings.measureFrom(outputOf(), input, 0);
  assert.equal(none.processes.children.length, 0);
  assert.equal(input.released, true);
});

test("every ask of the same codec and operation is answered by the same measurement, and its input is released", { timeout: 10_000 }, async () => {
  const { readings, processes } = readingsOn();
  const first = countedInput(), second = countedInput();
  const measured = readings.measureFrom(outputOf(), first, 0);
  const again = readings.measureFrom(outputOf(), second, 1);
  assert.equal(again, measured);
  assert.equal(second.released, true, "the input of the second ask was not released");
  await turns();
  assert.equal(processes.children.length, 1);
  await endMeasurement(processes.children[0]);
  await measured;
  assert.equal(first.released, true);
  const later = countedInput();
  await readings.measureFrom(outputOf(), later, 2);
  assert.equal(later.released, true, "the input of an ask after the measurement was not released");
  assert.equal(processes.children.length, 1);
});

test("the input of a measurement is released when it fails, and the reason of a failure that is thrown is said", { timeout: 10_000 }, async () => {
  const { readings, warnings } = readingsOn({ ffmpegBin: () => { throw new Error("no program is configured"); } });
  const input = countedInput();
  await readings.measureFrom(outputOf(), input, 0);
  assert.equal(input.released, true);
  assert.equal(warnings.length, 1, warnings.join("\n"));
  assert.match(warnings[0], /could not be measured on the opened file "video\.mkv" piece #0: no program is configured$/);
  assert.equal(readings.readingsOf().some(reading => reading.codec === "wmapro"), false);
});

test("the input of a measurement is released when it succeeds, and the packaged readings come first", { timeout: 10_000 }, async () => {
  const { readings, processes } = readingsOn();
  const input = countedInput();
  const measured = readings.measureFrom(outputOf(), input, 3);
  await turns();
  await endMeasurement(processes.children[0]);
  await measured;
  assert.equal(input.released, true);
  assert.deepEqual(readings.readingsOf().map(reading => reading.codec), ["aac", "aac", "wmapro"]);
});

test("a codec with a packaged reading is measured on nothing and its input is released", { timeout: 10_000 }, async () => {
  const { readings, processes } = readingsOn({ audioDescriptionOf: () => ({ codec: "aac" }) });
  const input = countedInput();
  await readings.measureFrom(outputOf(), input, 0);
  assert.equal(processes.children.length, 0);
  assert.equal(input.released, true);
});

test("an input shared by two readers is released when the later of them lets go, once", () => {
  const input = countedInput();
  const [first, second] = shareAdmittedInput(input, 2);
  assert.equal(input.releases, 0);
  first.release();
  assert.equal(input.releases, 0, "released while a reader held it");
  first.release();
  assert.equal(input.releases, 0, "a reader that lets go twice let go for the other");
  second.release();
  assert.equal(input.releases, 1);
  second.release();
  assert.equal(input.releases, 1);
});

test("a shared input is released whichever reader ends last", () => {
  const input = countedInput();
  const [first, second] = shareAdmittedInput(input, 2);
  second.release();
  assert.equal(input.releases, 0);
  first.release();
  assert.equal(input.releases, 1);
});

test("a view of a shared input reads as the input does", () => {
  const input = countedInput();
  const [view] = shareAdmittedInput(input, 2);
  assert.equal(view.kind, "result");
  assert.equal(view.bytes, INPUT.length);
  assert.equal(view.fingerprint, input.fingerprint);
  assert.equal(typeof view.stream, "function");
});
