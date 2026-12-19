/**
 * @file What the host-calibration checks share: fake startup measurements that
 * log the lines the real ones log, a clock, a recording logger, and a way to
 * run `measureHost` with the real `HostCalibrationStore` on a temporary
 * directory. Nothing here runs ffmpeg or touches a torrent; the one place that
 * is written is the directory a check hands in.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeJsonAtomic } from "../../../utils/atomic-json.js";
import { measureHost } from "../../../services/encode/measure-host.js";

/** The codec families `CALIBRATION_SETS` of `services/encode/hwaccel.js` lists. */
export const FAMILIES = Object.freeze(["h264", "hevc", "hevc10", "mpeg4", "mpeg2", "av1"]);

export const SOFTWARE = Object.freeze({ kind: "software", name: "libx264" });
export const VAAPI = Object.freeze({ kind: "vaapi", name: "h264_vaapi", device: "/dev/dri/renderD128" });

export const FILE_NAME = "host-calibration.json";

export const FINGERPRINT = Object.freeze({
  ffmpeg: "8.1.3",
  x264: "core 164 r3108 31e19f9",
  cpu: "Cortex-A72",
  machine: "Raspberry Pi 4 Model B",
  platform: "linux arm64",
  threads: 4,
  boundCores: null,
  devices: Object.freeze({ vaapi: Object.freeze({ model: "0x8086:0x9a49", driver: "i915 (kernel 6.6.31)" }) })
});

/** A fingerprint that differs from `FINGERPRINT` in the named fields only. */
export function fingerprintWith(changes = {}, deviceChanges = null) {
  return {
    ...FINGERPRINT,
    ...changes,
    devices: deviceChanges ? { vaapi: { ...FINGERPRINT.devices.vaapi, ...deviceChanges } } : FINGERPRINT.devices
  };
}

/** A decode model the way `benchmarkDecodeCost` returns it: every family, and the H.264 terms spread beside them. */
export function decodeModelOf({ pixel = 0.003536 } = {}) {
  const families = {};
  for (const [index, family] of FAMILIES.entries()) {
    families[family] = { pixelTerm: pixel * (1 + index / 10), bitrateTerm: 0.001, constantTerm: 0.01 };
  }
  return { families, ...families.h264 };
}

const readingsOf = (pixelsPerSec) => [
  { width: 256, height: 144, pixelsPerSec: pixelsPerSec * 1.25 },
  { width: 640, height: 360, pixelsPerSec },
  { width: 1280, height: 720, pixelsPerSec: pixelsPerSec * 0.5 }
];

/** The modes of a software calibration: `fast` reads `fast` pixels a second at 640x360. */
export function softwareModes({ fast = 8.0e6, error = 0.02 } = {}) {
  return [
    {
      preset: "superfast",
      pixelsPerSec: fast * 3.5,
      bySize: readingsOf(fast * 3.5),
      interpolationError: 0.01,
      segmentKbps: { averageKbps: 900, peakKbps: 1800 }
    },
    {
      preset: "fast",
      pixelsPerSec: fast,
      bySize: readingsOf(fast),
      interpolationError: error,
      segmentKbps: { averageKbps: 1100, peakKbps: 2100 }
    }
  ];
}

/** The one mode of a device whose speed was read without an interpolation error and with no segments measured. */
export function deviceModes({ speed = 40e6 } = {}) {
  return [{ preset: "h264_vaapi", pixelsPerSec: speed, bySize: readingsOf(speed), interpolationError: null, segmentKbps: null }];
}

export function calibrationOf(kind, options = {}) {
  return {
    assessmentComplete: true,
    refused: [],
    modes: kind === "software" ? softwareModes(options) : deviceModes(options)
  };
}

/** A clock a check moves by hand. */
export function clockAt(start = Date.UTC(2026, 11, 19, 12, 0, 0)) {
  let current = start;
  return {
    now: () => current,
    set(value) { current = value; },
    advance(milliseconds) { current += milliseconds; }
  };
}

/** The ISO text of a time as a pattern that allows the milliseconds to be written or left out. */
export function isoPattern(milliseconds) {
  return new Date(milliseconds).toISOString().replace(/\./g, "\\.").replace(/\\\.000Z$/, "(?:\\.000)?Z");
}

/** A logger that keeps every line with its level. */
export function recording() {
  const lines = [];
  return {
    lines,
    logger: { info: (line) => lines.push({ level: "info", line }), warn: (line) => lines.push({ level: "warn", line }) },
    all: () => lines.map(({ line }) => line),
    warnings: () => lines.filter(({ level }) => level === "warn").map(({ line }) => line)
  };
}

/** A temporary directory removed when the check ends. */
export function stateDirectory(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ttv-host-calibration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  return dir;
}

export const fileIn = (dir) => path.join(dir, FILE_NAME);
export const readText = (dir) => readFileSync(fileIn(dir), "utf8");
export const readFile = (dir) => JSON.parse(readText(dir));
export const fileExists = (dir) => existsSync(fileIn(dir));
export const writeText = (dir, text) => writeFileSync(fileIn(dir), text);

/** Read the file, let `change` edit the parsed value, and write it back. */
export function editFile(dir, change) {
  const file = readFile(dir);
  change(file);
  writeText(dir, JSON.stringify(file));
}

/**
 * Fake startup measures. Each records `[name, firstArgument]` in `calls`, and the
 * two kept ones log the lines the real ones log, so a check can see that a
 * restored start did not run them.
 *
 * @param {object} [options]
 * @param {object} [options.detected] - The encoder detection returns.
 * @param {object} [options.fingerprint] - What `readHostFingerprint` returns.
 * @param {object | null | (() => object | null)} [options.decodeModel]
 * @param {Record<string, object | (() => object)>} [options.calibrations] - By encoder kind.
 * @param {(args: object) => void} [options.onDecode] - Runs inside the decode benchmark.
 * @param {(args: object) => void} [options.onCalibrate] - Runs inside each calibration.
 */
export function hostMeasures({
  detected = SOFTWARE,
  fingerprint = FINGERPRINT,
  decodeModel = decodeModelOf(),
  calibrations = {},
  onDecode = null,
  onCalibrate = null
} = {}) {
  const calls = [];
  const resolve = (value) => (typeof value === "function" ? value() : value);
  const measures = {
    detectVideoEncoder: async (args) => {
      calls.push(["detectVideoEncoder", args]);
      return detected;
    },
    readHostFingerprint: async (args) => {
      calls.push(["readHostFingerprint", args]);
      return fingerprint;
    },
    benchmarkDecodeCost: async (args) => {
      calls.push(["benchmarkDecodeCost", args]);
      await onDecode?.(args);
      const model = resolve(decodeModel);
      if (model) {
        args.logger.info(`hwaccel: decode cost measured for ${Object.keys(model.families).join(", ")} (in 0.1s)`);
      }
      return model;
    },
    benchmarkContention: async (args) => {
      calls.push(["benchmarkContention", args]);
      return [1.5];
    },
    calibrateEncoder: async (args) => {
      calls.push(["calibrateEncoder", args]);
      await onCalibrate?.(args);
      const result = resolve(calibrations[args.encoder.kind] ?? calibrationOf(args.encoder.kind));
      for (const mode of result.modes) {
        args.logger.info(`calibration: ${args.encoder.name} "${mode.preset}" ${mode.bySize.map((one) => `${one.width}x${one.height}`).join(" ")}`);
      }
      return result;
    },
    softwareDescriptor: () => SOFTWARE,
    benchmarkCopySpeed: async (args) => {
      calls.push(["benchmarkCopySpeed", args]);
      return 3;
    },
    benchmarkAudio: async (args) => {
      calls.push(["benchmarkAudio", args]);
      return [{ codec: "aac" }];
    },
    measureStartAndStop: async (args) => {
      calls.push(["measureStartAndStop", args]);
      return { startSec: 1, stopSec: 1 };
    },
    detectTonemapSupport: async (args) => {
      calls.push(["detectTonemapSupport", args]);
      return true;
    }
  };
  return { calls, measures };
}

/** The sections a run measured: `decodeCost` and `calibration:<kind>`, in the order they ran. */
export function measuredSections(calls) {
  return calls
    .filter(([name]) => name === "benchmarkDecodeCost" || name === "calibrateEncoder")
    .map(([name, args]) => (name === "benchmarkDecodeCost" ? "decodeCost" : `calibration:${args.encoder.kind}`));
}

/** The names of the measures a run called, in order. */
export const namesOf = (calls) => calls.map(([name]) => name);

/**
 * Prepare one start of the proxy: the real store on `dir`, fake measures, and a
 * recording logger. `start()` runs `measureHost`.
 *
 * @param {object} options
 * @param {string} options.dir - The state directory ("" for none).
 * @param {string} [options.version]
 * @param {ReturnType<typeof clockAt>} [options.clock]
 * @param {ReturnType<typeof recording>} [options.log]
 * @param {(file: string, value: unknown) => void} [options.writeJson]
 * @param {object} [options.startupProcesses]
 */
export async function prepare({
  dir,
  version = "2.108.16",
  clock = clockAt(),
  log = recording(),
  writeJson = writeJsonAtomic,
  startupProcesses = undefined,
  ...fakes
}) {
  const { HostCalibrationStore } = await import("../../../services/encode/HostCalibrationStore.js");
  const { calls, measures } = hostMeasures(fakes);
  const store = new HostCalibrationStore({
    filePath: dir === "" ? "" : fileIn(dir),
    version,
    writeJson,
    now: clock.now,
    logger: log.logger
  });
  return {
    calls,
    log,
    store,
    clock,
    start: () => measureHost({
      ffmpegBin: "ffmpeg",
      processorCores: 4,
      logger: log.logger,
      transcode: true,
      measures,
      startupProcesses,
      hostCalibrationStore: store
    })
  };
}

/** Run one start to its end. */
export async function runStart(options) {
  const run = await prepare(options);
  const host = await run.start();
  return { host, calls: run.calls, log: run.log, store: run.store };
}

/** Load the store's module; a check that needs only its exports. */
export const loadStoreModule = () => import("../../../services/encode/HostCalibrationStore.js");
