import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import * as calibration from "../../services/encode/audio-calibration.js";
import { audioReadingFor, benchmarkAudio } from "../../services/encode/audio-calibration.js";
import { ENCODE_BENCHMARK_TIMEOUT_MS } from "../../services/encode/hwaccel.js";
import { measurementProcesses } from "./support/measurement-processes.js";

const readings = [
  { codec: "ac3", operation: "aac", channels: 2, samplingFrequency: 48000, speed: 120 },
  { codec: "aac", operation: "copy", channels: 2, samplingFrequency: 48000, speed: 200,
    bytes: 64000, durationSeconds: 4 }
];

test("audio processing uses codec and sample work instead of a video-copy rate", () => {
  assert.equal(audioReadingFor(readings, { codec: "ac3", transcode: true, channels: 6,
    samplingFrequency: 48000 }).speed, 40);
  assert.equal(audioReadingFor(readings, { codec: "ac3", transcode: true, channels: 2,
    samplingFrequency: 24000 }).speed, 240);
  assert.equal(audioReadingFor(readings, { codec: "dts", transcode: true }), null);
});

test("copying uses encoded byte work when the source declares its bitrate", () => {
  assert.equal(audioReadingFor(readings, { codec: "aac", transcode: false, bitrateKbps: 256 }).speed, 100);
  assert.equal(audioReadingFor(readings, { codec: "aac", transcode: false }).speed, 200);
  assert.equal(audioReadingFor(readings, { codec: "aac", transcode: true }), null);
});

// The startup of a codec measured on an opened file: its input is written to the process's stdin (torrent-tv/meta#239, design 11).

/** The bytes a measurement is fed. */
const INPUT = Buffer.from("the matroska input of piece #0");

const turns = async (count = 4) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/**
 * Start `measureAudioStartup` on the check's runner and clock; the process it spawns is returned with the promise.
 *
 * @param {object} [options] - Over the defaults: `operation` aac, `write` the input then the end.
 * @returns {Promise<{ measured: Promise<object | null>, child: object | undefined, processes: object }>}
 */
async function measuring(options = {}) {
  assert.equal(typeof calibration.measureAudioStartup, "function", "audio-calibration.js exports no measureAudioStartup");
  const processes = measurementProcesses();
  const measured = calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "aac",
    write: async stdin => { stdin.end(INPUT); }, spawn: processes.spawn, now: processes.now, ...options });
  await turns();
  return { measured, child: processes.children[0], processes };
}

const pair = (args, flag, value) => args.some((arg, place) => arg === flag && args[place + 1] === value);

test("a measurement on an opened file is one process reading matroska from stdin, with -benchmark and the operation",
  { timeout: 10_000 }, async () => {
    const { measured, child, processes } = await measuring();
    assert.equal(processes.children.length, 1);
    assert.equal(child.program, "/nonexistent/ttv-239/ffmpeg");
    assert.ok(pair(child.args, "-f", "matroska") && pair(child.args, "-i", "pipe:0"), child.args.join(" "));
    assert.ok(child.args.includes("-benchmark"), child.args.join(" "));
    assert.ok(pair(child.args, "-c:a", "aac"), child.args.join(" "));
    assert.equal(child.options.stdio?.[0], "pipe");
    await child.stdinFinished;
    assert.deepEqual(child.received(), INPUT, "stdin did not receive exactly what was written");
    child.finish({ atMs: 450 });
    await measured;
  });

test("a copy measured on an opened file copies the sound", { timeout: 10_000 }, async () => {
  const { measured, child } = await measuring({ operation: "copy" });
  assert.ok(pair(child.args, "-c:a", "copy"), child.args.join(" "));
  assert.equal(child.args.includes("-b:a"), false, child.args.join(" "));
  await child.stdinFinished;
  child.finish({ atMs: 450 });
  await measured;
});

test("a measurement that prints 4 s of media and rtime=0.050s and exits 0 at 450 ms reads a startup of 0.450 s less 0.051 s",
  { timeout: 10_000 }, async () => {
    const { measured, child } = await measuring();
    await child.stdinFinished;
    child.finish({ atMs: 450, outTimeUs: 4_000_000, rtime: "0.050", code: 0 });
    // The printed runtime plus its decimal resolution bounds the processing time.
    const processingSeconds = 0.050 + 0.001;
    assert.deepEqual(await measured, { speed: 4 / processingSeconds, work: 4, elapsed: 0.45, processingSeconds,
      startupSeconds: 0.45 - processingSeconds });
  });

for (const [failure, end] of [
  ["a non-zero exit", ({ child }) => child.finish({ atMs: 450, code: 1 })],
  ["no media time", ({ child }) => child.finish({ atMs: 450, outTimeUs: null })],
  ["no rtime", ({ child }) => child.finish({ atMs: 450, rtime: null })],
  ["a program that cannot be started", ({ child }) => child.failToStart()],
  ["a cancelled measurement", ({ cancel }) => cancel.abort()]
]) {
  test(`${failure} is no reading`, { timeout: 10_000 }, async () => {
    const cancel = new AbortController();
    const { measured, child } = await measuring({ signal: cancel.signal });
    await child.stdinFinished;
    end({ child, cancel });
    const result = await measured;
    assert.equal(Number.isFinite(result?.startupSeconds), false, JSON.stringify(result));
  });
}

test("a write that fails is no reading", { timeout: 10_000 }, async () => {
  const { measured } = await measuring({ write: async () => { throw new Error("the input was released"); } });
  const result = await measured;
  assert.equal(Number.isFinite(result?.startupSeconds), false, JSON.stringify(result));
});

test("the start summary lists the startup of each packaged reading", { timeout: 10_000 }, async t => {
  const sampleDirectory = await mkdtemp(path.join(os.tmpdir(), "ttv-239-samples-"));
  t.after(() => rm(sampleDirectory, { recursive: true, force: true }));
  await writeFile(path.join(sampleDirectory, "manifest.json"), JSON.stringify([{ codec: "aac", file: "aac.m4a", durationSeconds: 4,
    channels: 2, samplingFrequency: 48_000, bytes: 66_060 }]));
  const processes = measurementProcesses();
  // Each process answers at once; a runtime of 9 s is longer than any elapsed time here, so each startup is 0.
  const answering = (...args) => {
    const child = processes.spawn(...args);
    process.nextTick(() => child.finish({ atMs: 0, rtime: "9.000" }));
    return child;
  };
  const infos = [];
  const readings = await benchmarkAudio({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", sampleDirectory,
    logger: { info: line => infos.push(line), warn: () => {} },
    startupProcesses: { signal: new AbortController().signal, spawn: answering } });
  assert.equal(readings.length, 2);
  const summary = infos.find(line => line.startsWith("audio calibration: 2 short packaged-sample measurements in "));
  assert.ok(summary, infos.join("\n"));
  for (const reading of readings) {
    assert.ok(summary.includes(`${reading.codec}->${reading.operation} ${reading.startupSeconds.toFixed(3)}s`), summary);
  }
});

// The reasons of a measurement that gives no reading, and the parts of it a check does not state (torrent-tv/meta#239, design 11 item 1).

test("a runner that cannot be asked to spawn answers a failure naming why", { timeout: 10_000 }, async () => {
  const measured = await calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "aac",
    write: async () => {}, spawn: () => { throw new Error("spawn EACCES"); } });
  assert.match(measured.failure, /could not be started.*spawn EACCES/);
});

test("a measurement that outlasts its timeout is a failure that says it timed out", { timeout: 10_000 }, async t => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  const { measured, child } = await measuring();
  await child.stdinFinished;
  timeout.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  assert.equal((await measured).failure, `timed out after ${ENCODE_BENCHMARK_TIMEOUT_MS} ms`);
});

test("a cancelled measurement is a failure that does not say it timed out", { timeout: 10_000 }, async () => {
  const cancel = new AbortController();
  const { measured, child } = await measuring({ signal: cancel.signal });
  await child.stdinFinished;
  cancel.abort();
  const cancelled = await measured;
  assert.ok(cancelled.failure, JSON.stringify(cancelled));
  assert.doesNotMatch(cancelled.failure, /timed out/);
});

test("a process that closes its input before reading it all is said by its exit, not thrown from the stream", { timeout: 10_000 }, async () => {
  const { measured, child } = await measuring({ write: async stdin => { stdin.destroy(Object.assign(new Error("write EPIPE"), { code: "EPIPE" })); } });
  await turns();
  child.finish({ atMs: 450, code: 1 });
  assert.match((await measured).failure, /\b1\b/);
});

test("a write that fails gives its own reason, and a process that cannot be stopped after it does not replace it", { timeout: 10_000 }, async () => {
  const { measured } = await measuring({ write: async () => { throw new Error("the input was released"); } });
  assert.match((await measured).failure, /the input could not be written: the input was released/);
  // Node says "error" when a process could not be killed; the reason of the write stays the first.
  const processes = measurementProcesses();
  const second = calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "aac", now: processes.now,
    write: async () => { throw new Error("the input was released"); },
    spawn: (...args) => {
      const child = processes.spawn(...args);
      const kill = child.kill;
      child.kill = () => { child.emit("error", new Error("kill EPERM")); return kill(); };
      return child;
    } });
  assert.match((await second).failure, /the input could not be written: the input was released/);
});

for (const [missing, ending, reason] of [
  ["media time", { outTimeUs: null }, /media time/],
  ["rtime", { rtime: null }, /rtime/],
  ["a non-zero exit", { code: 3 }, /\b3\b/]
]) {
  test(`a measurement with ${missing} missing says which in its failure`, { timeout: 10_000 }, async () => {
    const { measured, child } = await measuring();
    await child.stdinFinished;
    child.finish({ atMs: 450, ...ending });
    assert.match((await measured).failure, reason);
  });
}

test("a measurement with no runner and no clock stated starts its program, which cannot be started, and reads the real clock", { timeout: 10_000 }, async () => {
  const missingProgram = await calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "copy",
    write: async stdin => { stdin.end(INPUT); } });
  assert.match(missingProgram.failure, /ENOENT/);
  const processes = measurementProcesses();
  const measured = calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "aac",
    write: async stdin => { stdin.end(INPUT); }, spawn: processes.spawn });
  await turns();
  await processes.children[0].stdinFinished;
  processes.children[0].finish({ atMs: 450 });
  const { elapsed } = await measured;
  assert.ok(elapsed > 0 && elapsed < 5, `the real clock gave ${elapsed} s`);
});

test("elapsed is taken from the clock at the spawn, not from zero", { timeout: 10_000 }, async () => {
  const processes = measurementProcesses();
  processes.clock.at = 100;
  const measured = calibration.measureAudioStartup({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", operation: "aac", now: processes.now,
    write: async stdin => { stdin.end(INPUT); }, spawn: processes.spawn });
  await turns();
  await processes.children[0].stdinFinished;
  processes.children[0].finish({ atMs: 550 });
  assert.equal((await measured).elapsed, 0.45);
});

test("a packaged sample is read from its path with nothing on stdin, and a sample that cannot be measured is warned with its reason", { timeout: 10_000 }, async t => {
  const sampleDirectory = await mkdtemp(path.join(os.tmpdir(), "ttv-239-samples-"));
  t.after(() => rm(sampleDirectory, { recursive: true, force: true }));
  await writeFile(path.join(sampleDirectory, "manifest.json"), JSON.stringify([{ codec: "aac", file: "aac.m4a", durationSeconds: 4,
    channels: 2, samplingFrequency: 48_000, bytes: 66_060 }]));
  const processes = measurementProcesses();
  const failing = (...args) => {
    const child = processes.spawn(...args);
    process.nextTick(() => child.finish({ atMs: 0, code: 1 }));
    return child;
  };
  const warnings = [];
  const readings = await benchmarkAudio({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", sampleDirectory,
    logger: { info: () => {}, warn: line => warnings.push(line) },
    startupProcesses: { signal: new AbortController().signal, spawn: failing } });
  assert.deepEqual(readings, []);
  assert.equal(processes.children[0].options.stdio[0], "ignore");
  assert.ok(pair(processes.children[0].args, "-i", path.join(sampleDirectory, "aac.m4a")), processes.children[0].args.join(" "));
  assert.equal(processes.children[0].args.includes("pipe:0"), false);
  assert.deepEqual(warnings, ["audio calibration aac->copy could not be measured: ffmpeg exited with code 1",
    "audio calibration aac->aac could not be measured: ffmpeg exited with code 1"]);
});

test("the start summary lists the readings in one comma-separated list after the time", { timeout: 10_000 }, async t => {
  const sampleDirectory = await mkdtemp(path.join(os.tmpdir(), "ttv-239-samples-"));
  t.after(() => rm(sampleDirectory, { recursive: true, force: true }));
  await writeFile(path.join(sampleDirectory, "manifest.json"), JSON.stringify([{ codec: "aac", file: "aac.m4a", durationSeconds: 4,
    channels: 2, samplingFrequency: 48_000, bytes: 66_060 }]));
  const processes = measurementProcesses();
  const answering = (...args) => {
    const child = processes.spawn(...args);
    process.nextTick(() => child.finish({ atMs: 0, rtime: "9.000" }));
    return child;
  };
  const infos = [];
  await benchmarkAudio({ ffmpegBin: "/nonexistent/ttv-239/ffmpeg", sampleDirectory, logger: { info: line => infos.push(line), warn: () => {} },
    startupProcesses: { signal: new AbortController().signal, spawn: answering } });
  assert.match(infos.find(line => line.startsWith("audio calibration: 2 ")), / in \d+\.\d\ds \(aac->copy 0\.000s, aac->aac 0\.000s\)$/);
});

// How `audioReadingFor` prices a reading measured on an opened file, which states only what its track stated (design 11 item 2).

const MEASURED = { codec: "wmapro", operation: "aac", bytes: 100, durationSeconds: 4, speed: 50, startupSeconds: 0.4 };

for (const [stated, fields] of [["no channels and no sampling frequency", {}], ["channels only", { channels: 2 }],
  ["a sampling frequency only", { samplingFrequency: 48_000 }]]) {
  test(`a reading that states ${stated} keeps its speed for a track that states both`, () => {
    const read = audioReadingFor([{ ...MEASURED, ...fields }], { codec: "wmapro", transcode: true, channels: 6, samplingFrequency: 24_000 });
    assert.equal(read.speed, 50);
    assert.equal(read.basis, "measured-reference");
  });
}

test("a copy reading of no bytes keeps its speed for a track that states a bitrate", () => {
  const read = audioReadingFor([{ ...MEASURED, operation: "copy", bytes: 0 }], { codec: "wmapro", transcode: false, bitrateKbps: 256 });
  assert.equal(read.speed, 50);
  assert.equal(read.basis, "measured-reference");
});

test("every PCM layout is read as one pcm, and an unstated codec as none", () => {
  assert.equal(calibration.readingCodecOf("pcm_s16le"), "pcm");
  assert.equal(calibration.readingCodecOf("pcm_f32le"), "pcm");
  assert.equal(calibration.readingCodecOf("aac"), "aac");
  assert.equal(calibration.readingCodecOf(undefined), "");
  assert.equal(calibration.readingCodecOf(null), "");
  const read = audioReadingFor([{ ...MEASURED, codec: "pcm", operation: "copy" }], { codec: "pcm_s24le", transcode: false });
  assert.equal(read?.codec, "pcm");
});
