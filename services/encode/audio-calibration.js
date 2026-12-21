/** Short startup measurements of packaged audio samples, and of an opened file's audio codec. */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { AUDIO_TRANSCODE_KBPS } from "./args.js";
import { ENCODE_BENCHMARK_TIMEOUT_MS } from "./hwaccel.js";

const SAMPLE_DIRECTORY = fileURLToPath(new URL("../../assets/calibration/audio/", import.meta.url));

/**
 * One short `-benchmark` run of ffmpeg over the first audio track of `input`:
 * a packaged file (`-i <path>`, nothing on stdin) or bytes written to stdin
 * (`-f matroska -i pipe:0`, as the runs read them, `admitted-command.js`).
 * Answers the reading, or `{ failure }` naming why there is none: a spawn
 * error, a non-zero exit, no media time, no `rtime`, the timeout or a failed
 * `write`. `elapsed` is taken on `now`, in milliseconds.
 */
function measure({ ffmpegBin, input, write = null, operation, signal, spawnProcess = spawn, now = () => performance.now() }) {
  return new Promise((resolve) => {
    const startedAt = now();
    let mediaSeconds = 0;
    let text = "";
    let diagnostics = "";
    let failure = null;
    const timeout = AbortSignal.timeout(ENCODE_BENCHMARK_TIMEOUT_MS);
    let child;
    try {
      child = spawnProcess(ffmpegBin, ["-hide_banner", "-loglevel", "info", "-nostats", "-benchmark",
        ...input, "-map", "0:a:0", "-vn", "-c:a", operation,
        ...(operation === "aac" ? ["-b:a", `${AUDIO_TRANSCODE_KBPS}k`, "-ac", "2"] : []),
        "-f", "null", "-", "-progress", "pipe:1"],
      { stdio: [write ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      resolve({ failure: `ffmpeg could not be started: ${error.message}` });
      return;
    }
    child.stdout.on("data", (data) => {
      text += String(data);
      const rows = text.split("\n");
      text = rows.pop();
      for (const row of rows) {
        if (row.startsWith("out_time_us=")) {
          const value = Number(row.slice("out_time_us=".length)) / 1e6;
          if (Number.isFinite(value) && value > 0) mediaSeconds = value;
        }
      }
    });
    child.stderr.on("data", (data) => { diagnostics += String(data); });
    // A process that could not start, or was stopped, may not close: its
    // error is the answer.
    child.on("error", (error) => {
      failure ??= timeout.aborted ? `timed out after ${ENCODE_BENCHMARK_TIMEOUT_MS} ms` : `ffmpeg failed: ${error.message}`;
      resolve({ failure });
    });
    if (write) {
      // A process that ends before reading all of its input closes the pipe;
      // that is said by its exit, not thrown from the stream.
      child.stdin.on("error", () => {});
      Promise.resolve().then(() => write(child.stdin)).catch((error) => {
        failure ??= `the input could not be written: ${error.message}`;
        child.kill();
      });
    }
    child.on("close", (code) => {
      const elapsed = (now() - startedAt) / 1000;
      const runtime = diagnostics.match(/bench:.*rtime=(\d+\.(\d+))s/);
      // The reported decimal precision bounds timing uncertainty, including a
      // runtime printed as zero. This is a clock-resolution bound, not a weight.
      const processingSeconds = runtime ? Number(runtime[1]) + 10 ** -runtime[2].length : null;
      failure ??= code !== 0 ? `ffmpeg exited with code ${code}` : !(mediaSeconds > 0) ? "ffmpeg printed no media time" :
        !(processingSeconds > 0) ? "ffmpeg printed no rtime" : null;
      resolve(failure ? { failure } :
        { speed: mediaSeconds / processingSeconds, work: mediaSeconds, elapsed, processingSeconds,
          startupSeconds: Math.max(0, elapsed - processingSeconds) });
    });
  });
}

/**
 * The startup of an audio codec on this host, measured on bytes of an opened
 * file (torrent-tv/meta#239): `write(stdin)` writes a Matroska input, as a
 * packet-fed run reads it. The reading has the definition of a packaged one;
 * a failure answers `{ failure }` with its reason and no reading.
 *
 * @param {{ ffmpegBin: string, write: (stdin: import("node:stream").Writable) => Promise<void>, operation: "copy" | "aac",
 *   signal?: AbortSignal, spawn?: typeof spawn, now?: () => number }} options
 * @returns {Promise<{ speed: number, work: number, elapsed: number, processingSeconds: number, startupSeconds: number } | { failure: string }>}
 */
export function measureAudioStartup({ ffmpegBin, write, operation, signal, spawn: spawnProcess = spawn, now = () => performance.now() }) {
  return measure({ ffmpegBin, input: ["-f", "matroska", "-i", "pipe:0"], write, operation, signal, spawnProcess, now });
}

export async function benchmarkAudio({ ffmpegBin, logger, signal, sampleDirectory = SAMPLE_DIRECTORY, startupProcesses }) {
  startupProcesses?.signal.throwIfAborted();
  const samples = JSON.parse(await readFile(path.join(sampleDirectory, "manifest.json"), "utf8"));
  startupProcesses?.signal.throwIfAborted();
  const readings = [];
  const startedAt = performance.now();
  for (const sample of samples) {
    for (const operation of ["copy", "aac"]) {
      if (signal?.aborted) return readings;
      const reading = await measure({ ffmpegBin, input: ["-i", path.join(sampleDirectory, sample.file)], operation, signal,
        spawnProcess: startupProcesses?.spawn });
      startupProcesses?.signal.throwIfAborted();
      if (!reading.failure) readings.push({ ...sample, operation, ...reading });
      else logger?.warn(`audio calibration ${sample.codec}->${operation} could not be measured: ${reading.failure}`);
    }
  }
  // Each startup is listed, so a packaged value and one measured on an opened
  // file are read in one place (torrent-tv/meta#239).
  logger?.info(`audio calibration: ${readings.length} short packaged-sample measurements in ` +
    `${((performance.now() - startedAt) / 1000).toFixed(2)}s ` +
    `(${readings.map(reading => `${reading.codec}->${reading.operation} ${reading.startupSeconds.toFixed(3)}s`).join(", ")})`);
  return readings;
}

export { audioReadingFor, readingCodecOf } from "./audio-work-rate.js";
