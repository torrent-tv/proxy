/**
 * @file The startup host measurements (torrent-tv/meta#280, design.md §6.5 B):
 * fake measures, so no ffmpeg runs.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calibrateEncoder } from "../../services/encode/calibration.js";
import { measureHost } from "../../services/encode/measure-host.js";
import {
  FINGERPRINT,
  SOFTWARE,
  VAAPI,
  decodeModelOf,
  deviceModes,
  fingerprintWith,
  hostMeasures,
  namesOf,
  softwareModes
} from "./helpers/host-calibration.js";

const software = { kind: "software", name: "libx264" };
const device = { kind: "vaapi", name: "h264_vaapi" };

function fakes({ detected = software, calibrations = {} } = {}) {
  const calls = [];
  const note = (name, value) => async (...args) => { calls.push([name, args[0]]); return typeof value === "function" ? value(args[0]) : value; };
  const measures = {
    detectVideoEncoder: note("detectVideoEncoder", detected),
    benchmarkDecodeCost: note("benchmarkDecodeCost", { model: "decode" }),
    benchmarkContention: note("benchmarkContention", [1.5]),
    readHostFingerprint: note("readHostFingerprint", "fingerprint"),
    calibrateEncoder: note("calibrateEncoder", args => calibrations[args.encoder.kind] ?? { assessmentComplete: true, modes: [{ id: "m" }] }),
    softwareDescriptor: () => software,
    benchmarkCopySpeed: note("benchmarkCopySpeed", 3),
    benchmarkAudio: note("benchmarkAudio", [{ codec: "aac" }]),
    measureStartAndStop: note("measureStartAndStop", { startSec: 1, stopSec: 1 }),
    detectTonemapSupport: note("detectTonemapSupport", true)
  };
  return { calls, measures };
}

const base = { ffmpegBin: "ffmpeg", processorCores: 4 };

test("the measures run in the order the startup ran them, the fingerprint read before the decode benchmark", async () => {
  const { calls, measures } = fakes();
  await measureHost({ ...base, logger: { warn() {}, info() {} }, transcode: true, measures });
  assert.deepEqual(calls.map(([name]) => name), ["detectVideoEncoder", "readHostFingerprint", "benchmarkDecodeCost",
    "benchmarkContention", "calibrateEncoder", "benchmarkCopySpeed", "benchmarkAudio", "measureStartAndStop", "detectTonemapSupport"]);
});

test("PINNING: measureHost without a store returns the keys and values it always returned", async () => {
  const { measures } = fakes();
  const host = await measureHost({ ...base, logger: { warn() {}, info() {} }, transcode: true, measures });
  assert.deepEqual(Object.keys(host).sort(), ["audioCalibration", "calibration", "contentionPenalties", "copySpeedX",
    "decodeCostModel", "startStopCost", "tonemapSupported", "videoEncoder"]);
  assert.equal(host.videoEncoder, software);
  assert.deepEqual(host.decodeCostModel, { model: "decode" });
  assert.deepEqual(host.contentionPenalties, [1.5]);
  assert.equal(host.copySpeedX, 3);
  assert.deepEqual(host.audioCalibration, [{ codec: "aac" }]);
  assert.deepEqual(host.startStopCost, { startSec: 1, stopSec: 1 });
  assert.equal(host.tonemapSupported, true);
});

test("a device is calibrated and then software too", async () => {
  const { calls, measures } = fakes({ detected: device });
  await measureHost({ ...base, logger: { warn() {}, info() {} }, transcode: true, measures });
  const kinds = calls.filter(([name]) => name === "calibrateEncoder").map(([, args]) => args.encoder.kind);
  assert.deepEqual(kinds, ["vaapi", "software"]);
});

test("a device none of whose modes passed falls back to software and says so", async () => {
  const warnings = [];
  const { measures } = fakes({ detected: device, calibrations: { vaapi: { assessmentComplete: true, modes: [] } } });
  const host = await measureHost({ ...base, logger: { warn: line => warnings.push(line), info() {} }, transcode: true, measures });
  assert.equal(host.videoEncoder, software);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^calibration: h264_vaapi passed detection but .*; encoding in software instead$/);
});

test("without transcode nothing is measured", async () => {
  const { calls, measures } = fakes();
  const host = await measureHost({ ...base, logger: { warn() {}, info() {} }, transcode: false, measures });
  assert.deepEqual(calls, []);
  assert.deepEqual({ ...host }, { videoEncoder: null, decodeCostModel: null, contentionPenalties: null, calibration: null,
    copySpeedX: null, audioCalibration: [], startStopCost: null, tonemapSupported: false });
});

test("host measurement aborts before starting the next stage", async () => {
  const cancellation = new AbortController();
  const { calls, measures } = fakes({
    detected: () => {
      cancellation.abort();
      return software;
    }
  });
  const startupProcesses = {
    signal: cancellation.signal,
    spawn: () => assert.fail("fake measurements do not spawn a program")
  };

  const result = await measureHost({
    ...base,
    logger: { warn() {}, info() {} },
    transcode: true,
    measures,
    startupProcesses
  }).catch((error) => {
    assert.equal(error, cancellation.signal.reason);
    return null;
  });
  assert.equal(result ?? null, null);
  assert.deepEqual(calls.map(([name]) => name), ["detectVideoEncoder"]);
});

test("canceled calibration releases its transferred raw frames without reporting a reading", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ttv-canceled-calibration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const rawPath = join(directory, "frames.yuv");
  writeFileSync(rawPath, "fake raw frames");
  const cancellation = new AbortController();
  const messages = [];
  const startupProcesses = {
    signal: cancellation.signal,
    spawn: () => assert.fail("fake calibration does not spawn a program")
  };

  const result = await calibrateEncoder({
    ffmpegBin: base.ffmpegBin,
    encoder: software,
    logger: { warn() {}, info: (message) => messages.push(message) },
    frames: [{ width: 256, height: 144 }],
    startupProcesses,
    measure: {
      check: async () => ({ ok: true, segmentKbps: null }),
      rawFrames: async () => rawPath,
      speed: async () => {
        cancellation.abort();
        return 2;
      }
    }
  }).catch((error) => {
    assert.equal(error, cancellation.signal.reason);
    return null;
  });

  assert.equal(result?.assessmentComplete ?? false, false);
  assert.equal(existsSync(directory), false);
  assert.equal(messages.some((message) => /Mpx\/s|mode\(s\) usable/.test(message)), false);
});

// --- Calibration records between starts (torrent-tv/meta#524) --------------
//
// `measureHost` is handed a store (`hostCalibrationStore`) that owns the file.
// The store here is a fake with the interface of design.md section 6, so these
// checks are about what `measureHost` asks it and does with the answer.

const LOGGER = { warn() {}, info() {} };

/** The arguments every measure was given before this change, whichever way the kept ones went. */
function assertArgumentsAsBefore(calls, { encoder = SOFTWARE, processorCores = 4, logger = LOGGER, skip = [] } = {}) {
  const first = (name) => (skip.includes(name) ? undefined : calls.find(([called]) => called === name)?.[1]);
  const expectArguments = (name, expected) => {
    if (!skip.includes(name)) assert.deepEqual(first(name), expected, name);
  };
  expectArguments("detectVideoEncoder", { ffmpegBin: "ffmpeg", logger, startupProcesses: undefined });
  expectArguments("benchmarkDecodeCost", { ffmpegBin: "ffmpeg", logger, processorCores, startupProcesses: undefined });
  expectArguments("benchmarkContention", { ffmpegBin: "ffmpeg", logger, startupProcesses: undefined });
  expectArguments("readHostFingerprint", { ffmpegBin: "ffmpeg", encoder, processorCores, startupProcesses: undefined });
  expectArguments("calibrateEncoder", { ffmpegBin: "ffmpeg", encoder, logger, processorCores, startupProcesses: undefined });
  expectArguments("benchmarkCopySpeed", { ffmpegBin: "ffmpeg", logger, startupProcesses: undefined });
  expectArguments("benchmarkAudio", { ffmpegBin: "ffmpeg", logger, startupProcesses: undefined });
  expectArguments("measureStartAndStop", { ffmpegBin: "ffmpeg", encoder, logger, startupProcesses: undefined });
  expectArguments("detectTonemapSupport", { ffmpegBin: "ffmpeg", logger, startupProcesses: undefined });
}

test("PINNING: without a store every measure is given the arguments it was given before", async () => {
  const { calls, measures } = hostMeasures();
  await measureHost({ ...base, logger: LOGGER, transcode: true, measures });
  assertArgumentsAsBefore(calls);
});

test("PINNING: with a store that holds nothing every measure is given the arguments it was given before", async () => {
  const { calls, measures } = hostMeasures();
  await measureHost({ ...base, logger: LOGGER, transcode: true, measures, hostCalibrationStore: storeHolding({}).store });
  assertArgumentsAsBefore(calls);
});

test("PINNING: with a store that holds both kept sections every other measure is given the arguments it was given before", async () => {
  const { calls, measures } = hostMeasures();
  const { store } = storeHolding({ decodeCost: restored(decodeModelOf().families), "calibration:software": restored(softwareModes()) });
  await measureHost({ ...base, logger: LOGGER, transcode: true, measures, hostCalibrationStore: store });
  for (const name of ["benchmarkContention", "benchmarkCopySpeed", "benchmarkAudio", "measureStartAndStop", "detectTonemapSupport", "readHostFingerprint"]) {
    assert.ok(calls.some(([called]) => called === name), `${name} was not called`);
  }
  assertArgumentsAsBefore(calls, { skip: ["benchmarkDecodeCost", "calibrateEncoder"] });
});

/** The answer of `restore` for a section that holds a record. */
const restored = (results) => ({ results, record: { proxyVersion: "2.108.16", measuredAt: Date.UTC(2026, 11, 19, 12), measuredSeconds: 1.5, parts: {}, results } });

/** A store that answers from `holding` and notes every question and every save, in order, with the measures' own order. */
function storeHolding(holding, timeline = []) {
  const asked = [];
  const saved = [];
  const store = {
    restore(section, parts) {
      asked.push([section, parts]);
      timeline.push(`restore:${section}`);
      return holding[section] ?? { reason: `there is no file x` };
    },
    save(section, entry) {
      saved.push([section, entry]);
      timeline.push(`save:${section}`);
    }
  };
  return { store, asked, saved, timeline };
}

/** The `[section, argument]` pair the store was asked or told about for `section`; fails by saying it never was. */
function forSection(list, section, what) {
  const found = list.find(([name]) => name === section);
  assert.ok(found, `the store was never ${what} ${section}; it was ${what}: ${JSON.stringify(list.map(([name]) => name))}`);
  return found;
}

/** Run `measureHost` with fake measures and a fake store, recording one timeline of both. */
async function runWithStore({ holding = {}, ...options } = {}) {
  const timeline = [];
  const { calls, measures } = hostMeasures(options);
  for (const name of Object.keys(measures).filter((key) => key !== "softwareDescriptor")) {
    const measure = measures[name];
    measures[name] = (...args) => {
      timeline.push(name);
      return measure(...args);
    };
  }
  const held = storeHolding(holding, timeline);
  const host = await measureHost({ ...base, logger: LOGGER, transcode: true, measures, hostCalibrationStore: held.store, startupProcesses: options.startupProcesses });
  return { host, calls, ...held };
}

test("with a store the startup runs in the order of the design: each kept section asked, measured, then saved", async () => {
  const { timeline } = await runWithStore();
  assert.deepEqual(timeline, ["detectVideoEncoder", "readHostFingerprint", "restore:decodeCost", "benchmarkDecodeCost", "save:decodeCost",
    "benchmarkContention", "restore:calibration:software", "calibrateEncoder", "save:calibration:software",
    "benchmarkCopySpeed", "benchmarkAudio", "measureStartAndStop", "detectTonemapSupport"]);
});

test("with a store a device host asks, measures and saves the device calibration and then the software calibration", async () => {
  const { timeline } = await runWithStore({ detected: VAAPI });
  assert.deepEqual(timeline.slice(1, 12), ["readHostFingerprint", "restore:decodeCost", "benchmarkDecodeCost", "save:decodeCost",
    "benchmarkContention", "restore:calibration:vaapi", "calibrateEncoder", "save:calibration:vaapi",
    "restore:calibration:software", "calibrateEncoder", "save:calibration:software"]);
});

test("a decode model the store holds is returned and benchmarkDecodeCost does not run", async () => {
  const { host, calls } = await runWithStore({ holding: { decodeCost: restored(decodeModelOf().families) }, decodeModel: null });
  assert.equal(namesOf(calls).includes("benchmarkDecodeCost"), false);
  assert.deepEqual(host.decodeCostModel, decodeModelOf());
});

test("a software calibration the store holds is used and calibrateEncoder does not run for it", async () => {
  const { host, calls } = await runWithStore({ holding: { "calibration:software": restored(softwareModes()) } });
  assert.equal(calls.filter(([name]) => name === "calibrateEncoder").length, 0);
  assert.deepEqual(host.calibration.modesFor("software"), softwareModes());
  assert.deepEqual(host.calibration.kinds(), ["software"]);
  assert.equal(host.calibration.fingerprint, FINGERPRINT);
});

test("a device calibration the store holds is used while the software calibration it does not hold is measured", async () => {
  const { host, calls } = await runWithStore({ detected: VAAPI, holding: { "calibration:vaapi": restored(deviceModes()) } });
  assert.deepEqual(calls.filter(([name]) => name === "calibrateEncoder").map(([, args]) => args.encoder.kind), ["software"]);
  assert.deepEqual(host.calibration.modesFor("vaapi"), deviceModes());
  assert.deepEqual(host.calibration.kinds().sort(), ["software", "vaapi"]);
});

test("sections the store held are neither measured nor saved again", async () => {
  const { saved, calls } = await runWithStore({ holding: { decodeCost: restored(decodeModelOf().families), "calibration:software": restored(softwareModes()) } });
  assert.deepEqual(calls.filter(([name]) => name === "benchmarkDecodeCost" || name === "calibrateEncoder"), []);
  assert.deepEqual(saved, []);
});

test("a measured decode cost is saved with its parts, its families and the seconds it took", async () => {
  const { saved } = await runWithStore();
  const [section, entry] = forSection(saved, "decodeCost", "told to save");
  assert.equal(section, "decodeCost");
  assert.deepEqual(entry.results, decodeModelOf().families);
  assert.ok(Number.isFinite(entry.measuredSeconds) && entry.measuredSeconds >= 0);
  assert.deepEqual(entry.parts, { ffmpeg: "8.1.3", cpu: "Cortex-A72", machine: "Raspberry Pi 4 Model B", platform: "linux arm64", threads: 4 });
});

test("a measured calibration is saved with its parts, its modes and the seconds it took", async () => {
  const { saved } = await runWithStore();
  const [, entry] = forSection(saved, "calibration:software", "told to save");
  assert.deepEqual(entry.results, softwareModes());
  assert.ok(Number.isFinite(entry.measuredSeconds) && entry.measuredSeconds >= 0);
  assert.deepEqual(entry.parts, {
    ffmpeg: "8.1.3", encoder: "libx264", x264: "core 164 r3108 31e19f9", cpu: "Cortex-A72",
    machine: "Raspberry Pi 4 Model B", platform: "linux arm64", threads: 4
  });
});

test("a measured device calibration is asked for and saved with the device's parts", async () => {
  const { asked, saved } = await runWithStore({ detected: VAAPI });
  const parts = { ffmpeg: "8.1.3", encoder: "h264_vaapi", device: "0x8086:0x9a49", driver: "i915 (kernel 6.6.31)" };
  assert.deepEqual(forSection(asked, "calibration:vaapi", "asked for")[1], parts);
  assert.deepEqual(forSection(saved, "calibration:vaapi", "told to save")[1].parts, parts);
  assert.deepEqual(forSection(saved, "calibration:vaapi", "told to save")[1].results, deviceModes());
});

test("the software calibration of a device host is asked for with the software encoder's name", async () => {
  const { asked } = await runWithStore({ detected: VAAPI });
  assert.equal(forSection(asked, "calibration:software", "asked for")[1].encoder, "libx264");
});

test("the cores a process is bound to are asked for with the decode cost and the software calibration, not the device's", async () => {
  const { asked } = await runWithStore({ detected: VAAPI, fingerprint: fingerprintWith({ boundCores: 1.5 }) });
  const partsOf = (section) => forSection(asked, section, "asked for")[1];
  assert.equal(partsOf("decodeCost").bound, 1.5);
  assert.equal(partsOf("calibration:software").bound, 1.5);
  assert.equal(Object.hasOwn(partsOf("calibration:vaapi"), "bound"), false);
});

test("a host that is not bound to cores is asked for with no bound part", async () => {
  const { asked } = await runWithStore({ fingerprint: fingerprintWith({ boundCores: null }) });
  assert.equal(Object.hasOwn(forSection(asked, "decodeCost", "asked for")[1], "bound"), false);
});

test("a measurement that was aborted is not saved, what finished before it is", async () => {
  const cancellation = new AbortController();
  const startupProcesses = { signal: cancellation.signal, spawn: () => assert.fail("fake measurements do not spawn a program") };
  const timeline = [];
  const { calls, measures } = hostMeasures({ onCalibrate: () => cancellation.abort() });
  const held = storeHolding({}, timeline);
  await assert.rejects(
    measureHost({ ...base, logger: LOGGER, transcode: true, measures, startupProcesses, hostCalibrationStore: held.store }),
    (error) => error === cancellation.signal.reason
  );
  assert.deepEqual(held.saved.map(([section]) => section), ["decodeCost"]);
  assert.equal(calls.filter(([name]) => name === "calibrateEncoder").length, 1);
});

test("a decode benchmark that was aborted is not saved", async () => {
  const cancellation = new AbortController();
  const startupProcesses = { signal: cancellation.signal, spawn: () => assert.fail("fake measurements do not spawn a program") };
  const { measures } = hostMeasures({ onDecode: () => cancellation.abort() });
  const held = storeHolding({});
  await assert.rejects(
    measureHost({ ...base, logger: LOGGER, transcode: true, measures, startupProcesses, hostCalibrationStore: held.store }),
    (error) => error === cancellation.signal.reason
  );
  assert.deepEqual(held.saved, []);
  assert.deepEqual(held.asked.map(([section]) => section), ["decodeCost"], "the store was asked about the decode cost before the abort");
});

test("PINNING: without transcode the store is neither asked nor written", async () => {
  const { measures } = hostMeasures();
  const held = storeHolding({});
  await measureHost({ ...base, logger: LOGGER, transcode: false, measures, hostCalibrationStore: held.store });
  assert.deepEqual(held.asked, []);
  assert.deepEqual(held.saved, []);
});

// --- A store that throws does not stop the start (AC-4) ----------------------
//
// "The start SHALL NOT fail because of the file" (spec, "A file that cannot be
// trusted is never used"): whatever the store throws, the start goes on as it
// would without a store.

/** A store whose `restore` and `save` throw what they are told to, and answer "no record" and nothing otherwise. */
function throwingStore({ restore, save }) {
  const fail = (thrown) => {
    throw thrown;
  };
  return {
    restore: () => (restore === undefined ? { reason: "there is no file x" } : fail(restore)),
    save: () => (save === undefined ? undefined : fail(save))
  };
}

const FAILING_STORES = [
  { name: "restore throws an error", failing: { restore: new Error("restore blew up") }, message: "restore blew up", warnings: 2 },
  { name: "save throws an error", failing: { save: new Error("save blew up") }, message: "save blew up", warnings: 2 },
  { name: "restore and save both throw", failing: { restore: new Error("restore blew up"), save: new Error("save blew up") }, message: "restore blew up", warnings: 2 },
  { name: "restore throws a value that is not an error", failing: { restore: "a plain text" }, message: "a plain text", warnings: 2 }
];

for (const { name, failing, message, warnings } of FAILING_STORES) {
  test(`when ${name} the start logs a warn line holding the message for each failed call`, { todo: "AC-4" }, async () => {
    const lines = [];
    const { measures } = hostMeasures();
    await measureHost({
      ...base, logger: { info() {}, warn: (line) => lines.push(line) }, transcode: true, measures, hostCalibrationStore: throwingStore(failing)
    });
    const reported = lines.filter((line) => line.startsWith("host calibration: ") && line.includes(message));
    assert.ok(reported.length >= warnings, `${reported.length} warn lines hold ${JSON.stringify(message)}; the warnings are ${JSON.stringify(lines)}`);
  });

  test(`when ${name} the start measures in the order of a start without a store`, { todo: "AC-4" }, async () => {
    const plain = hostMeasures();
    await measureHost({ ...base, logger: LOGGER, transcode: true, measures: plain.measures });
    const withStore = hostMeasures();
    await measureHost({ ...base, logger: LOGGER, transcode: true, measures: withStore.measures, hostCalibrationStore: throwingStore(failing) });
    assert.deepEqual(namesOf(withStore.calls), namesOf(plain.calls));
  });

  test(`when ${name} the start returns the keys and values of a start without a store`, { todo: "AC-4" }, async () => {
    const expected = await measureHost({ ...base, logger: LOGGER, transcode: true, measures: hostMeasures().measures });
    const host = await measureHost({ ...base, logger: LOGGER, transcode: true, measures: hostMeasures().measures, hostCalibrationStore: throwingStore(failing) });
    assert.deepEqual(Object.keys(host), Object.keys(expected));
    assert.deepEqual({ ...host, calibration: null }, { ...expected, calibration: null });
    assert.deepEqual(host.calibration.kinds(), expected.calibration.kinds());
    assert.deepEqual(host.calibration.modesFor("software"), expected.calibration.modesFor("software"));
    assert.equal(host.calibration.fingerprint, expected.calibration.fingerprint);
  });
}

test("a measurement that throws is not hidden by a store that throws: the start fails with the measurement's error", async () => {
  const { measures } = hostMeasures({ decodeModel: () => { throw new Error("ffmpeg died"); } });
  await assert.rejects(
    measureHost({ ...base, logger: LOGGER, transcode: true, measures, hostCalibrationStore: throwingStore({ save: new Error("save blew up") }) }),
    /ffmpeg died/
  );
});
