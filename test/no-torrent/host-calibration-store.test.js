/**
 * @file The calibration the proxy keeps between starts (torrent-tv/meta#524,
 * `openspec/changes/persist-calibration`): the decode cost model and each
 * encoder kind's calibration are kept as records in `host-calibration.json` of
 * the state directory, reused on the same build and host, measured again on
 * another build or host, and never kept when incomplete or when the file cannot
 * be trusted.
 *
 * `measureHost` runs here with fake measures and the real `HostCalibrationStore`
 * on a temporary directory, with an injected clock and a recording logger. No
 * ffmpeg runs and no torrent starts; the files written are in the directory each
 * check is given.
 *
 * Checks marked PINNING pass before and after the change.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import os from "node:os";
import { writeJsonAtomic } from "../../utils/atomic-json.js";
import { configurationKeyOf, readHostFingerprint } from "../../services/encode/fingerprint.js";
import {
  FILE_NAME,
  FINGERPRINT,
  SOFTWARE,
  VAAPI,
  calibrationOf,
  clockAt,
  decodeModelOf,
  deviceModes,
  editFile,
  fileExists,
  fileIn,
  fingerprintWith,
  isoPattern,
  loadStoreModule,
  measuredSections,
  namesOf,
  prepare,
  readFile,
  readText,
  recording,
  runStart,
  softwareModes,
  stateDirectory,
  writeText
} from "./helpers/host-calibration.js";

const V15 = "2.108.15";
const V16 = "2.108.16";
const V17 = "2.108.17";
const DECODE = "decodeCost";
const SOFTWARE_SECTION = "calibration:software";
const VAAPI_SECTION = "calibration:vaapi";

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const startsWithLine = (lines, prefix) => lines.some((line) => line.startsWith(prefix));
const lineStarting = (lines, prefix) => lines.find((line) => line.startsWith(prefix));

/** An fs whose rename dies, as a process killed between the two steps does. */
const killedBeforeRename = { renameSync() { throw new Error("killed before the rename"); } };

// --- A calibrated start leaves records (AC-1) ------------------------------

test("a calibrated start leaves one record of the decode cost and one of the software calibration", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { sections } = readFile(dir);
  assert.deepEqual(Object.keys(sections).sort(), [SOFTWARE_SECTION, DECODE]);
  assert.equal(sections[DECODE].length, 1);
  assert.equal(sections[SOFTWARE_SECTION].length, 1);
});

test("every record holds the proxy version, the time of the clock, a duration, parts and results", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  await runStart({ dir, version: V16, clock });
  for (const [section, [record]] of Object.entries(readFile(dir).sections)) {
    assert.equal(record.proxyVersion, V16, section);
    assert.equal(record.measuredAt, clock.now(), section);
    assert.ok(Number.isFinite(record.measuredSeconds) && record.measuredSeconds >= 0, `${section}: the duration is a finite number of seconds`);
    assert.equal(typeof record.parts, "object", section);
    assert.notEqual(record.results, undefined, section);
  }
});

test("the records hold the results that were measured", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { sections } = readFile(dir);
  assert.deepEqual(sections[DECODE][0].results, decodeModelOf().families);
  assert.deepEqual(sections[SOFTWARE_SECTION][0].results, softwareModes());
});

test("each record holds the parts of its section and no others", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { sections } = readFile(dir);
  assert.deepEqual(sections[DECODE][0].parts, {
    ffmpeg: "8.1.3", cpu: "Cortex-A72", machine: "Raspberry Pi 4 Model B", platform: "linux arm64", threads: 4
  });
  assert.deepEqual(sections[SOFTWARE_SECTION][0].parts, {
    ffmpeg: "8.1.3", encoder: "libx264", x264: "core 164 r3108 31e19f9", cpu: "Cortex-A72",
    machine: "Raspberry Pi 4 Model B", platform: "linux arm64", threads: 4
  });
});

test("the cores a process is bound to are a part of the decode cost and of the software calibration only where they bind", { todo: "AC-3" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, detected: VAAPI, fingerprint: fingerprintWith({ boundCores: 1.5 }) });
  const { sections } = readFile(dir);
  assert.equal(sections[DECODE][0].parts.bound, 1.5);
  assert.equal(sections[SOFTWARE_SECTION][0].parts.bound, 1.5);
  assert.equal(Object.hasOwn(sections[VAAPI_SECTION][0].parts, "bound"), false);
});

test("the file holds no raw reading: no section for contention, copy speed, audio, start and stop or tone mapping", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const file = readFile(dir);
  assert.deepEqual(Object.keys(file), ["sections"]);
  assert.deepEqual(Object.keys(file.sections).sort(), [SOFTWARE_SECTION, DECODE]);
});

test("a second start of the same build calls neither benchmarkDecodeCost nor calibrateEncoder and calls every other measure", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const second = await runStart({ dir });
  assert.deepEqual(namesOf(second.calls), ["detectVideoEncoder", "readHostFingerprint", "benchmarkContention",
    "benchmarkCopySpeed", "benchmarkAudio", "measureStartAndStop", "detectTonemapSupport"]);
});

test("a second start of the same build returns the decode cost model and the calibration of the first", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  const first = await runStart({ dir });
  const second = await runStart({ dir });
  assert.deepEqual(measuredSections(second.calls), [], "the second start measured instead of restoring");
  assert.deepEqual(second.host.decodeCostModel, first.host.decodeCostModel);
  assert.deepEqual(second.host.calibration.kinds(), first.host.calibration.kinds());
  assert.deepEqual(second.host.calibration.modesFor("software"), first.host.calibration.modesFor("software"));
  assert.deepEqual(second.host.calibration.fingerprint, first.host.calibration.fingerprint);
});

test("a second start returns every other value as the first did", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  const first = await runStart({ dir });
  const second = await runStart({ dir });
  assert.deepEqual(measuredSections(second.calls), [], "the second start measured instead of restoring");
  assert.deepEqual({ ...second.host, calibration: null }, { ...first.host, calibration: null });
});

test("a second start of the same build appends nothing: the file is the same bytes", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const before = readText(dir);
  await runStart({ dir });
  assert.equal(readText(dir), before);
});

test("a device host keeps the device calibration and the software calibration beside the decode cost", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, detected: VAAPI });
  const { sections } = readFile(dir);
  assert.deepEqual(Object.keys(sections).sort(), [VAAPI_SECTION, SOFTWARE_SECTION, DECODE].sort());
  assert.deepEqual(sections[VAAPI_SECTION][0].parts, {
    ffmpeg: "8.1.3", encoder: "h264_vaapi", device: "0x8086:0x9a49", driver: "i915 (kernel 6.6.31)"
  });
  assert.deepEqual(sections[VAAPI_SECTION][0].results, deviceModes());
});

test("a second start of a device host calls no calibration and returns both calibrations", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  const first = await runStart({ dir, detected: VAAPI });
  const second = await runStart({ dir, detected: VAAPI });
  assert.deepEqual(measuredSections(second.calls), []);
  assert.deepEqual(second.host.calibration.kinds().sort(), ["software", "vaapi"]);
  assert.deepEqual(second.host.calibration.modesFor("vaapi"), first.host.calibration.modesFor("vaapi"));
  assert.deepEqual(second.host.calibration.modesFor("software"), first.host.calibration.modesFor("software"));
});

// --- Another build measures again (AC-2) -----------------------------------

test("a start of another proxy version measures the decode cost and each calibration again", { todo: "AC-2" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  const second = await runStart({ dir, version: V17 });
  assert.deepEqual(measuredSections(second.calls), [DECODE, SOFTWARE_SECTION]);
});

test("a start of another proxy version appends a record and leaves the earlier one as it was", { todo: "AC-2" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  const before = readFile(dir);
  await runStart({ dir, version: V17, decodeModel: decodeModelOf({ pixel: 0.004117 }), calibrations: { software: calibrationOf("software", { fast: 10.1e6 }) } });
  const after = readFile(dir);
  for (const section of [DECODE, SOFTWARE_SECTION]) {
    assert.equal(after.sections[section].length, 2, section);
    assert.deepEqual(after.sections[section][0], before.sections[section][0], section);
    assert.equal(after.sections[section][1].proxyVersion, V17, section);
  }
});

test("back on the earlier build nothing is measured and the earlier record is used", { todo: "AC-2" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  await runStart({ dir, version: V17, decodeModel: decodeModelOf({ pixel: 0.004117 }), calibrations: { software: calibrationOf("software", { fast: 10.1e6 }) } });
  const back = await runStart({ dir, version: V16 });
  assert.deepEqual(measuredSections(back.calls), []);
  assert.deepEqual(back.host.decodeCostModel, decodeModelOf());
  assert.deepEqual(back.host.calibration.modesFor("software"), softwareModes());
});

test("of several records of the build and the host the newest is used", { todo: "AC-2" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  editFile(dir, (file) => {
    const [record] = file.sections[DECODE];
    file.sections[DECODE].push({ ...record, measuredAt: record.measuredAt + 1000, results: decodeModelOf({ pixel: 0.005 }).families });
  });
  const second = await runStart({ dir, version: V16 });
  assert.deepEqual(second.host.decodeCostModel, decodeModelOf({ pixel: 0.005 }));
});

test("a newer record of the build made on another host does not hide the record that fits this host", { todo: "AC-2" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  await runStart({ dir, version: V16, fingerprint: fingerprintWith({ cpu: "Cortex-A76" }), decodeModel: decodeModelOf({ pixel: 0.002 }) });
  const back = await runStart({ dir, version: V16 });
  assert.deepEqual(measuredSections(back.calls), []);
  assert.deepEqual(back.host.decodeCostModel, decodeModelOf());
});

// --- What the fingerprint covers (AC-3) ------------------------------------

const ALL_THREE = [DECODE, SOFTWARE_SECTION, VAAPI_SECTION];
const CPU_SECTIONS = [DECODE, SOFTWARE_SECTION];
const PART_ROWS = [
  ["ffmpeg", fingerprintWith({ ffmpeg: "8.1.4" }), ALL_THREE],
  ["x264", fingerprintWith({ x264: "core 165" }), [SOFTWARE_SECTION]],
  ["cpu", fingerprintWith({ cpu: "Cortex-A76" }), CPU_SECTIONS],
  ["machine", fingerprintWith({ machine: "Raspberry Pi 5 Model B" }), CPU_SECTIONS],
  ["platform", fingerprintWith({ platform: "linux amd64" }), CPU_SECTIONS],
  ["threads", fingerprintWith({ threads: 8 }), CPU_SECTIONS],
  ["device", fingerprintWith({}, { model: "0x8086:0x4680" }), [VAAPI_SECTION]],
  ["driver", fingerprintWith({}, { driver: "i915 (kernel 6.8.0)" }), [VAAPI_SECTION]]
];

for (const [part, changed, expected] of PART_ROWS) {
  test(`when the ${part} alone changes exactly ${expected.join(" and ")} are measured again`, { todo: "AC-3" }, async (t) => {
    const dir = stateDirectory(t);
    await runStart({ dir, detected: VAAPI });
    const second = await runStart({ dir, detected: VAAPI, fingerprint: changed });
    assert.deepEqual(measuredSections(second.calls).sort(), [...expected].sort());
  });
}

const BOUND_ROWS = [
  ["from none to 1.5", null, 1.5],
  ["from 1.5 to 2", 1.5, 2],
  ["from 1.5 to none", 1.5, null]
];

for (const [name, before, after] of BOUND_ROWS) {
  test(`when the cores the process may use change ${name} the decode cost and the software calibration are measured again and the device calibration is not`, { todo: "AC-3" }, async (t) => {
    const dir = stateDirectory(t);
    await runStart({ dir, detected: VAAPI, fingerprint: fingerprintWith({ boundCores: before }) });
    const second = await runStart({ dir, detected: VAAPI, fingerprint: fingerprintWith({ boundCores: after }) });
    assert.deepEqual(measuredSections(second.calls).sort(), [...CPU_SECTIONS].sort());
  });
}

test("when the detected encoder changes from vaapi to libx264 nothing is measured and the vaapi records stay", { todo: "AC-3" }, async (t) => {
  const dir = stateDirectory(t);
  const first = await runStart({ dir, detected: VAAPI });
  const deviceRecords = readFile(dir).sections[VAAPI_SECTION];
  const log = recording();
  const second = await runStart({ dir, detected: SOFTWARE, log });
  assert.deepEqual(measuredSections(second.calls), []);
  assert.equal(log.all().some((line) => line.includes("h264_vaapi")), false, "the device calibration was asked for");
  assert.deepEqual(readFile(dir).sections[VAAPI_SECTION], deviceRecords);
  assert.deepEqual(second.host.calibration.modesFor("software"), first.host.calibration.modesFor("software"));
});

test("a part that could not be read is unknown and unknown equals unknown", { todo: "AC-3" }, async (t) => {
  const dir = stateDirectory(t);
  const unreadable = fingerprintWith({ cpu: "unknown", machine: "unknown" });
  await runStart({ dir, fingerprint: unreadable });
  const second = await runStart({ dir, fingerprint: unreadable });
  assert.deepEqual(measuredSections(second.calls), []);
});

test("a record that lacks a part the host has is not used", { todo: "AC-3" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  editFile(dir, (file) => {
    for (const records of Object.values(file.sections)) {
      delete records[0].parts.machine;
    }
  });
  const log = recording();
  const second = await runStart({ dir, log });
  assert.deepEqual(measuredSections(second.calls), [DECODE, SOFTWARE_SECTION]);
  assert.ok(startsWithLine(log.all(), "host calibration: decode cost will be measured because the host changed: machine"));
});

test("PINNING: configurationKeyOf returns the keys local observations are filed under", () => {
  const fingerprint = { ffmpeg: "8.1.3", x264: "core 164 r3108 31e19f9", cpu: "Cortex-A72", threads: 4, devices: FINGERPRINT.devices };
  const software = { name: "libx264", kind: "software" };
  const vaapi = { name: "h264_vaapi", kind: "vaapi" };
  const softwareKey = "ffmpeg=8.1.3;encoder=libx264;x264=core 164 r3108 31e19f9;cpu=Cortex-A72;threads=4";
  assert.equal(configurationKeyOf(fingerprint, software), softwareKey);
  assert.equal(configurationKeyOf({ ...fingerprint, boundCores: 1.5 }, software), `${softwareKey};bound=1.5`);
  assert.equal(configurationKeyOf({ ...fingerprint, boundCores: null }, software), softwareKey);
  assert.equal(configurationKeyOf(fingerprint, vaapi), "ffmpeg=8.1.3;encoder=h264_vaapi;device=0x8086:0x9a49;driver=i915 (kernel 6.6.31)");
  assert.equal(configurationKeyOf({}, software), "ffmpeg=unknown;encoder=libx264;x264=unknown;cpu=unknown;threads=unknown");
  assert.equal(configurationKeyOf(null, vaapi), "ffmpeg=unknown;encoder=h264_vaapi;device=unknown;driver=unknown");
});

test("PINNING: the machine and the platform of a fingerprint do not enter the key of local observations", () => {
  const software = { name: "libx264", kind: "software" };
  const vaapi = { name: "h264_vaapi", kind: "vaapi" };
  const without = { ffmpeg: "8.1.3", x264: "core 164", cpu: "Cortex-A72", threads: 4, devices: FINGERPRINT.devices };
  const withBoth = { ...without, machine: "Raspberry Pi 4 Model B", platform: "linux arm64" };
  assert.equal(configurationKeyOf(withBoth, software), configurationKeyOf(without, software));
  assert.equal(configurationKeyOf(withBoth, vaapi), configurationKeyOf(without, vaapi));
});

/** A program that answers every question with a version line and exits 0. */
function answeringProcesses() {
  return {
    signal: new AbortController().signal,
    spawn: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        child.stdout.emit("data", Buffer.from("ffmpeg version 8.1.3 Copyright (c) 2000-2025\n"));
        child.emit("close", 0);
      });
      return child;
    }
  };
}

test("the fingerprint read from a host names the platform it runs on", { todo: "AC-3" }, async () => {
  const fingerprint = await readHostFingerprint({ ffmpegBin: "ffmpeg", encoder: { kind: "software", device: null }, processorCores: null, startupProcesses: answeringProcesses() });
  assert.equal(typeof fingerprint.platform, "string");
  assert.ok(fingerprint.platform.includes(os.platform()), `${fingerprint.platform} does not name ${os.platform()}`);
  assert.ok(fingerprint.platform.includes(os.arch()), `${fingerprint.platform} does not name ${os.arch()}`);
});

test("the fingerprint read from a host has a machine, `unknown` where the host does not say", { todo: "AC-3" }, async () => {
  const fingerprint = await readHostFingerprint({ ffmpegBin: "ffmpeg", encoder: { kind: "software", device: null }, processorCores: null, startupProcesses: answeringProcesses() });
  assert.equal(typeof fingerprint.machine, "string");
  assert.ok(fingerprint.machine.length > 0);
});

// --- A file that cannot be trusted is never used (AC-4) --------------------

const CORRUPT_FILES = [
  ["an empty file", () => ""],
  ["an object that is cut short", () => "{"],
  ["a valid file cut at half its length", (valid) => valid.slice(0, Math.floor(valid.length / 2))],
  ["an array", () => "[]"],
  ["sections that are an array", () => '{"sections":[]}'],
  ["a list that is an object", () => '{"sections":{"decodeCost":{}}}']
];

for (const [name, corrupt] of CORRUPT_FILES) {
  test(`${name} is not used, both kept sections are measured and the warn line says the file is invalid`, { todo: "AC-4" }, async (t) => {
    const dir = stateDirectory(t);
    await runStart({ dir });
    writeText(dir, corrupt(readText(dir)));
    const log = recording();
    const second = await runStart({ dir, log });
    assert.deepEqual(measuredSections(second.calls), [DECODE, SOFTWARE_SECTION]);
    const warning = lineStarting(log.warnings(), "host calibration: decode cost will be measured because the file is invalid:");
    assert.ok(warning, `no warn line; the warnings are ${JSON.stringify(log.warnings())}`);
    assert.match(warning, /invalid: \S/);
  });

  test(`after ${name} the file parses with one record per section and the next start uses it`, { todo: "AC-4" }, async (t) => {
    const dir = stateDirectory(t);
    await runStart({ dir });
    writeText(dir, corrupt(readText(dir)));
    await runStart({ dir });
    const { sections } = readFile(dir);
    assert.equal(sections[DECODE].length, 1);
    assert.equal(sections[SOFTWARE_SECTION].length, 1);
    const third = await runStart({ dir });
    assert.deepEqual(measuredSections(third.calls), []);
  });
}

const BOTH_FIELDS = {
  "has no results": (record) => { delete record.results; },
  "has no parts": (record) => { delete record.parts; },
  "has no duration": (record) => { delete record.measuredSeconds; },
  "has a proxy version that is a number": (record) => { record.proxyVersion = 2; },
  "has a time of 0": (record) => { record.measuredAt = 0; },
  "has a time that is not a number (NaN written as null)": (record) => { record.measuredAt = null; },
  "has a time that is a string": (record) => { record.measuredAt = "2026-12-19T12:00:00Z"; },
  "has a time below zero": (record) => { record.measuredAt = -5; }
};

const BAD_DECODE = {
  ...BOTH_FIELDS,
  "has a decode model without h264": (record) => { delete record.results.h264; },
  "has a decode model missing a family the benchmark fits": (record) => { delete record.results.hevc; },
  "has a term below zero": (record) => { record.results.h264.pixelTerm = -0.1; },
  "has a term that is not a number": (record) => { record.results.h264.bitrateTerm = null; }
};

const BAD_CALIBRATION = {
  ...BOTH_FIELDS,
  "has results that are not a list": (record) => { record.results = {}; },
  "has a mode with no sizes": (record) => { record.results[1].bySize = []; },
  "has a mode whose speed is not a number (Infinity written as null)": (record) => { record.results[1].pixelsPerSec = null; },
  "has a mode whose speed is below zero": (record) => { record.results[1].pixelsPerSec = -1; },
  "has a size reading whose speed is not a number": (record) => { record.results[0].bySize[0].pixelsPerSec = null; },
  "has a size reading whose speed is below zero": (record) => { record.results[0].bySize[1].pixelsPerSec = -1; }
};

for (const [section, bad] of [[DECODE, BAD_DECODE], [SOFTWARE_SECTION, BAD_CALIBRATION]]) {
  for (const [name, damage] of Object.entries(bad)) {
    test(`a ${section} record that ${name} is not used`, { todo: "AC-4" }, async (t) => {
      const dir = stateDirectory(t);
      await runStart({ dir });
      editFile(dir, (file) => damage(file.sections[section][0]));
      const second = await runStart({ dir });
      assert.deepEqual(measuredSections(second.calls), [section]);
    });
  }
}

test("a record that fails its checks is named in a warn line when no other record fits", { todo: "AC-4" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  editFile(dir, (file) => {
    file.sections[DECODE][0].proxyVersion = 2;
    file.sections[SOFTWARE_SECTION][0].results[1].pixelsPerSec = -1;
  });
  const log = recording();
  await runStart({ dir, log });
  assert.match(lineStarting(log.warnings(), "host calibration: decode cost will be measured because the file is invalid:") ?? "", /invalid: \S/);
  assert.match(lineStarting(log.warnings(), "host calibration: libx264 calibration will be measured because the file is invalid:") ?? "", /invalid: \S/);
});

test("a bad newest record does not hide a good older one", { todo: "AC-4" }, async (t) => {
  const dir = stateDirectory(t);
  const first = await runStart({ dir });
  editFile(dir, (file) => {
    const [decode] = file.sections[DECODE];
    file.sections[DECODE].push({ ...structuredClone(decode), measuredAt: decode.measuredAt + 1000 });
    file.sections[DECODE][1].results.h264.pixelTerm = -1;
    const [calibration] = file.sections[SOFTWARE_SECTION];
    file.sections[SOFTWARE_SECTION].push({ ...structuredClone(calibration), measuredAt: calibration.measuredAt + 1000 });
    file.sections[SOFTWARE_SECTION][1].results[1].pixelsPerSec = -1;
  });
  const second = await runStart({ dir });
  assert.deepEqual(measuredSections(second.calls), []);
  assert.deepEqual(second.host.decodeCostModel, first.host.decodeCostModel);
  assert.deepEqual(second.host.calibration.modesFor("software"), first.host.calibration.modesFor("software"));
});

test("a record whose terms are zero is valid: a term measured to be nothing is kept and used", { todo: "AC-4" }, async (t) => {
  const dir = stateDirectory(t);
  const model = decodeModelOf();
  for (const family of Object.values(model.families)) {
    family.bitrateTerm = 0;
    family.constantTerm = 0;
  }
  Object.assign(model, model.families.h264);
  await runStart({ dir, decodeModel: model });
  const second = await runStart({ dir });
  assert.deepEqual(measuredSections(second.calls), []);
  assert.deepEqual(second.host.decodeCostModel, model);
});

// --- A failed or incomplete result is never kept (AC-5) --------------------

function modelWithout(family) {
  const model = decodeModelOf();
  delete model.families[family];
  return model;
}

const INCOMPLETE = [
  {
    name: "a decode model that is null",
    options: { decodeModel: null },
    section: DECODE,
    label: "decode cost",
    returned: (host) => assert.equal(host.decodeCostModel, null)
  },
  {
    name: "a decode model without hevc",
    options: { decodeModel: () => modelWithout("hevc") },
    section: DECODE,
    label: "decode cost",
    returned: (host) => assert.deepEqual(host.decodeCostModel, modelWithout("hevc"))
  },
  {
    name: "a calibration that is not complete",
    options: { calibrations: { software: { assessmentComplete: false, refused: [], modes: [] } } },
    section: SOFTWARE_SECTION,
    label: "libx264 calibration",
    returned: (host) => assert.equal(host.calibration.modesFor("software"), null)
  },
  {
    name: "a calibration that is not complete although it lists modes",
    options: { calibrations: { software: { assessmentComplete: false, refused: [], modes: softwareModes() } } },
    section: SOFTWARE_SECTION,
    label: "libx264 calibration",
    returned: (host) => assert.equal(host.calibration.modesFor("software"), null)
  },
  {
    name: "a calibration with a refused mode",
    options: { calibrations: { software: { assessmentComplete: true, refused: [{ preset: "veryslow", reason: "no segments" }], modes: softwareModes() } } },
    section: SOFTWARE_SECTION,
    label: "libx264 calibration",
    returned: (host) => assert.deepEqual(host.calibration.modesFor("software"), softwareModes())
  },
  {
    name: "a calibration with no mode",
    options: { calibrations: { software: { assessmentComplete: true, refused: [], modes: [] } } },
    section: SOFTWARE_SECTION,
    label: "libx264 calibration",
    returned: (host) => assert.deepEqual(host.calibration.modesFor("software"), [])
  }
];

for (const { name, options, section, label, returned } of INCOMPLETE) {
  test(`${name} is used by the run, as it is today, and no record of its section is kept`, { todo: "AC-5" }, async (t) => {
    const dir = stateDirectory(t);
    const { host } = await runStart({ dir, ...options });
    returned(host);
    const { sections } = readFile(dir);
    assert.equal(sections[section], undefined);
    const other = section === DECODE ? SOFTWARE_SECTION : DECODE;
    assert.equal(sections[other].length, 1, "the complete section was not kept");
  });

  test(`${name} is reported as not kept because the result is incomplete`, { todo: "AC-5" }, async (t) => {
    const dir = stateDirectory(t);
    const { log } = await runStart({ dir, ...options });
    const line = lineStarting(log.all(), `host calibration: ${label} not kept because the result is incomplete: `);
    assert.ok(line, `no such line in ${JSON.stringify(log.all())}`);
    assert.match(line, /incomplete: \S/);
  });
}

test("results that are all incomplete leave the previous file byte for byte", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V15 });
  const before = readText(dir);
  const second = await runStart({ dir, version: V16, decodeModel: null,
    calibrations: { software: { assessmentComplete: false, refused: [], modes: [] } } });
  assert.equal(readText(dir), before);
  assert.equal(second.host.decodeCostModel, null);
});

test("a device none of whose modes passed falls back to software and keeps only the software calibration", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  const { host, log } = await runStart({ dir, detected: VAAPI,
    calibrations: { vaapi: { assessmentComplete: true, refused: [], modes: [] } } });
  assert.equal(host.videoEncoder, SOFTWARE);
  assert.deepEqual(Object.keys(readFile(dir).sections).sort(), [SOFTWARE_SECTION, DECODE]);
  assert.ok(startsWithLine(log.all(), "host calibration: h264_vaapi calibration not kept because the result is incomplete: "));
});

test("an abort during the decode benchmark leaves no file", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  const cancellation = new AbortController();
  const startupProcesses = { signal: cancellation.signal, spawn: () => assert.fail("fake measurements do not spawn a program") };
  const run = await prepare({ dir, startupProcesses, onDecode: () => cancellation.abort() });
  await assert.rejects(run.start(), (error) => error === cancellation.signal.reason);
  assert.equal(fileExists(dir), false);
});

test("an abort during a calibration leaves the file as it was, byte for byte", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  editFile(dir, (file) => { delete file.sections[SOFTWARE_SECTION]; });
  const before = readText(dir);
  const cancellation = new AbortController();
  const startupProcesses = { signal: cancellation.signal, spawn: () => assert.fail("fake measurements do not spawn a program") };
  const run = await prepare({ dir, startupProcesses, onCalibrate: () => cancellation.abort() });
  await assert.rejects(run.start(), (error) => error === cancellation.signal.reason);
  assert.equal(readText(dir), before);
});

test("a measurement that throws is not kept and the start fails as it does today", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  const run = await prepare({ dir, decodeModel: () => { throw new Error("ffmpeg died"); } });
  await assert.rejects(run.start(), /ffmpeg died/);
  assert.equal(fileExists(dir), false);
});

test("a write that throws keeps nothing, leaves the previous file, warns and the start returns its results", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V15 });
  const before = readText(dir);
  const { host, log } = await runStart({ dir, version: V16, writeJson: () => { throw new Error("disk full"); } });
  assert.equal(readText(dir), before);
  assert.deepEqual(host.decodeCostModel, decodeModelOf());
  assert.deepEqual(host.calibration.modesFor("software"), softwareModes());
  for (const label of ["decode cost", "libx264 calibration"]) {
    const line = lineStarting(log.warnings(), `host calibration: ${label} not kept because the file could not be written`);
    assert.ok(line, `no warn line for ${label} in ${JSON.stringify(log.warnings())}`);
    assert.ok(line.includes("disk full"), line);
  }
});

test("a rename that fails leaves the previous file and no temporary file and warns", { todo: "AC-5" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V15 });
  const before = readText(dir);
  const { host, log } = await runStart({ dir, version: V16,
    writeJson: (file, value) => writeJsonAtomic(file, value, { fs: killedBeforeRename }) });
  assert.equal(readText(dir), before);
  assert.deepEqual(readdirSync(dir), [FILE_NAME]);
  assert.deepEqual(host.decodeCostModel, decodeModelOf());
  const line = lineStarting(log.warnings(), "host calibration: decode cost not kept because the file could not be written");
  assert.ok(line?.includes("killed before the rename"), String(line));
});

// --- The records are bounded (AC-6) ----------------------------------------

const DECODE_PARTS = Object.freeze({ ffmpeg: "8.1.3", cpu: "Cortex-A72", machine: "Raspberry Pi 4 Model B", platform: "linux arm64", threads: 4 });
const SOFTWARE_PARTS = Object.freeze({ ...DECODE_PARTS, encoder: "libx264", x264: "core 164 r3108 31e19f9" });

/** A decode record of a build, made at `at`. */
const decodeRecord = (version, at) => ({
  proxyVersion: version,
  measuredAt: at,
  measuredSeconds: 1.5,
  parts: { ...DECODE_PARTS },
  results: decodeModelOf().families
});

const versionNumber = (index) => `1.0.${index}`;

function writeDecodeRecords(dir, count) {
  const records = Array.from({ length: count }, (_, index) => decodeRecord(versionNumber(index + 1), Date.UTC(2026, 0, 1) + index * 1000));
  writeText(dir, JSON.stringify({ sections: { [DECODE]: records } }));
}

async function saveDecode(dir, version, { clock = clockAt(), log = recording(), writeJson = writeJsonAtomic } = {}) {
  const { HostCalibrationStore } = await loadStoreModule();
  const store = new HostCalibrationStore({ filePath: fileIn(dir), version, writeJson, now: clock.now, logger: log.logger });
  store.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf().families, measuredSeconds: 2 });
  return store;
}

test("RECORDS_KEPT is a whole number of at least two, the least that serves reuse and one comparison", { todo: "AC-6" }, async () => {
  const { RECORDS_KEPT } = await loadStoreModule();
  assert.ok(Number.isInteger(RECORDS_KEPT) && RECORDS_KEPT >= 2, `RECORDS_KEPT is ${RECORDS_KEPT}`);
});

test("a section that holds RECORDS_KEPT records drops the oldest when a new one is saved and the new one is last", { todo: "AC-6" }, async (t) => {
  const { RECORDS_KEPT } = await loadStoreModule();
  const dir = stateDirectory(t);
  writeDecodeRecords(dir, RECORDS_KEPT);
  await saveDecode(dir, "9.9.9");
  const versions = readFile(dir).sections[DECODE].map((record) => record.proxyVersion);
  assert.equal(versions.length, RECORDS_KEPT);
  assert.equal(versions.includes(versionNumber(1)), false, "the oldest record stayed");
  assert.equal(versions[0], versionNumber(2));
  assert.equal(versions.at(-1), "9.9.9");
});

test("a section one record short of RECORDS_KEPT keeps every record when a new one is saved", { todo: "AC-6" }, async (t) => {
  const { RECORDS_KEPT } = await loadStoreModule();
  const dir = stateDirectory(t);
  writeDecodeRecords(dir, RECORDS_KEPT - 1);
  await saveDecode(dir, "9.9.9");
  const versions = readFile(dir).sections[DECODE].map((record) => record.proxyVersion);
  assert.equal(versions.length, RECORDS_KEPT);
  assert.equal(versions[0], versionNumber(1));
});

test("a section that holds more than RECORDS_KEPT is cut to RECORDS_KEPT, the newest kept", { todo: "AC-6" }, async (t) => {
  const { RECORDS_KEPT } = await loadStoreModule();
  const dir = stateDirectory(t);
  writeDecodeRecords(dir, RECORDS_KEPT + 3);
  await saveDecode(dir, "9.9.9");
  const versions = readFile(dir).sections[DECODE].map((record) => record.proxyVersion);
  assert.equal(versions.length, RECORDS_KEPT);
  assert.equal(versions[0], versionNumber(5));
  assert.equal(versions.at(-1), "9.9.9");
});

test("dropping the oldest record of a section leaves the other sections as they were", { todo: "AC-6" }, async (t) => {
  const { RECORDS_KEPT } = await loadStoreModule();
  const dir = stateDirectory(t);
  await runStart({ dir, version: "1.0.0" });
  const other = readFile(dir).sections[SOFTWARE_SECTION];
  editFile(dir, (file) => {
    file.sections[DECODE] = Array.from({ length: RECORDS_KEPT }, (_, index) => decodeRecord(versionNumber(index + 1), Date.UTC(2026, 0, 1) + index * 1000));
  });
  await saveDecode(dir, "9.9.9");
  assert.deepEqual(readFile(dir).sections[SOFTWARE_SECTION], other);
});

// --- Concurrent starts (AC-7) ----------------------------------------------

async function storesOn(dir, versions, clock = clockAt()) {
  const { HostCalibrationStore } = await loadStoreModule();
  return versions.map((version) => new HostCalibrationStore({
    filePath: fileIn(dir), version, writeJson: writeJsonAtomic, now: clock.now, logger: recording().logger
  }));
}

test("two stores started on an empty directory leave a file with the record of each section", { todo: "AC-7" }, async (t) => {
  const dir = stateDirectory(t);
  const [first, second] = await storesOn(dir, [V16, V16]);
  first.restore(DECODE, { ...DECODE_PARTS });
  second.restore(SOFTWARE_SECTION, { ...SOFTWARE_PARTS });
  first.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf().families, measuredSeconds: 2 });
  second.save(SOFTWARE_SECTION, { parts: { ...SOFTWARE_PARTS }, results: softwareModes(), measuredSeconds: 3 });
  const { sections } = readFile(dir);
  assert.equal(sections[DECODE].length, 1);
  assert.equal(sections[SOFTWARE_SECTION].length, 1);
  assert.deepEqual(readdirSync(dir), [FILE_NAME]);
});

test("two stores that both read the file and both save one section leave a file whose records all pass their checks", { todo: "AC-7" }, async (t) => {
  const dir = stateDirectory(t);
  const [first, second] = await storesOn(dir, [V16, V17]);
  first.restore(DECODE, { ...DECODE_PARTS });
  second.restore(DECODE, { ...DECODE_PARTS });
  first.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf().families, measuredSeconds: 2 });
  second.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf({ pixel: 0.004 }).families, measuredSeconds: 2 });
  const records = readFile(dir).sections[DECODE];
  assert.ok(records.length >= 1);
  for (const record of records) {
    assert.ok([V16, V17].includes(record.proxyVersion));
    assert.ok(Number.isFinite(record.measuredAt) && record.measuredAt > 0);
    assert.deepEqual(Object.keys(record.results).sort(), ["av1", "h264", "hevc", "hevc10", "mpeg2", "mpeg4"]);
  }
  const [reader] = await storesOn(dir, [V16]);
  assert.ok(reader.restore(DECODE, { ...DECODE_PARTS }).results, "the file does not restore");
});

test("a store restores what another store saved, with the record it came from", { todo: "AC-1" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  const [writer, reader] = await storesOn(dir, [V16, V16], clock);
  writer.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf().families, measuredSeconds: 2 });
  const answer = reader.restore(DECODE, { ...DECODE_PARTS });
  assert.deepEqual(answer.results, decodeModelOf().families);
  assert.equal(answer.record.proxyVersion, V16);
  assert.equal(answer.record.measuredAt, clock.now());
  assert.equal(answer.record.measuredSeconds, 2);
});

test("a store asked for parts that no record has answers with a reason and no results", { todo: "AC-3" }, async (t) => {
  const dir = stateDirectory(t);
  const [writer, reader] = await storesOn(dir, [V16, V16]);
  writer.save(DECODE, { parts: { ...DECODE_PARTS }, results: decodeModelOf().families, measuredSeconds: 2 });
  const answer = reader.restore(DECODE, { ...DECODE_PARTS, cpu: "Cortex-A76" });
  assert.equal(answer.results, undefined);
  assert.equal(typeof answer.reason, "string");
});

test("a save writes through the writer the store is handed, to its own file", { todo: "AC-7" }, async (t) => {
  const dir = stateDirectory(t);
  const saved = [];
  await saveDecode(dir, V16, { writeJson: (file, value) => saved.push([file, value]) });
  assert.equal(saved.length, 1, "the save did not go through the injected writer");
  assert.equal(saved[0][0], fileIn(dir));
  assert.equal(saved[0][1].sections[DECODE].length, 1);
});

// --- No state directory (AC-8) ---------------------------------------------

test("with no state directory both kept sections are measured and nothing is written", { todo: "AC-8" }, async () => {
  let writes = 0;
  const { host, calls } = await runStart({ dir: "", writeJson: () => { writes += 1; } });
  assert.deepEqual(measuredSections(calls), [DECODE, SOFTWARE_SECTION]);
  assert.deepEqual(host.decodeCostModel, decodeModelOf());
  assert.deepEqual(host.calibration.modesFor("software"), softwareModes());
  assert.equal(writes, 0);
});

test("with no state directory the log says why each section is measured and not kept", { todo: "AC-8" }, async () => {
  const { log } = await runStart({ dir: "" });
  for (const label of ["decode cost", "libx264 calibration"]) {
    assert.ok(log.all().includes(`host calibration: ${label} will be measured because no state directory is set, so nothing is kept`), label);
    assert.ok(log.all().includes(`host calibration: ${label} not kept because no state directory is set`), label);
  }
});

// --- The log (AC-L) --------------------------------------------------------

test("a restored section is announced with its time, build, age and duration and is not run", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  await runStart({ dir, clock });
  clock.advance(3 * 24 * 3600 * 1000);
  const { log } = await runStart({ dir, clock });
  const iso = isoPattern(Date.UTC(2026, 11, 19, 12, 0, 0));
  for (const label of ["decode cost", "libx264 calibration"]) {
    const pattern = new RegExp(`^host calibration: ${label} restored from ${escape(fileIn(dir))}: measured ${iso} by proxy v2\\.108\\.16, .+ ago, took \\d+(\\.\\d+)? ?s then and is not run now; `);
    assert.equal(log.all().filter((line) => pattern.test(line)).length, 1, `${label}: ${JSON.stringify(log.all())}`);
  }
});

test("a restored start logs none of the lines a measurement logs", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { log } = await runStart({ dir });
  assert.equal(startsWithLine(log.all(), "hwaccel: decode cost measured for"), false);
  assert.equal(startsWithLine(log.all(), 'calibration: libx264 "'), false);
});

test("a restored line names the parts of its section", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { log } = await runStart({ dir });
  const decode = lineStarting(log.all(), "host calibration: decode cost restored from") ?? "";
  for (const part of ["ffmpeg=8.1.3", "cpu=Cortex-A72", "threads=4"]) {
    assert.ok(decode.includes(part), `${part} is not in ${decode}`);
  }
  const software = lineStarting(log.all(), "host calibration: libx264 calibration restored from") ?? "";
  for (const part of ["encoder=libx264", "x264=core 164 r3108 31e19f9"]) {
    assert.ok(software.includes(part), `${part} is not in ${software}`);
  }
});

test("a restored device calibration is labelled with the device encoder's name", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, detected: VAAPI });
  const { log } = await runStart({ dir, detected: VAAPI });
  assert.ok(startsWithLine(log.all(), "host calibration: h264_vaapi calibration restored from"));
  assert.ok(startsWithLine(log.all(), "host calibration: libx264 calibration restored from"));
});

const HOUR = 3600 * 1000;
const AGES = [
  ["2 days and 5 hours", 2 * 24 * HOUR + 5 * HOUR, /, 2 ?(?:d|days?) ago,/],
  ["exactly 24 hours", 24 * HOUR, /, 1 ?(?:d|days?) ago,/],
  ["23 hours and 59 minutes", 23 * HOUR + 59 * 60 * 1000, /, 23 ?(?:h|hours?) ago,/],
  ["2 hours and 5 minutes", 2 * HOUR + 5 * 60 * 1000, /, 2 ?(?:h|hours?) ago,/],
  ["exactly 60 minutes", HOUR, /, 1 ?(?:h|hours?) ago,/],
  ["59 minutes and 59 seconds", 59 * 60 * 1000 + 59 * 1000, /, 59 ?(?:m|min|minutes?) ago,/],
  ["2 minutes and 5 seconds", 2 * 60 * 1000 + 5 * 1000, /, 2 ?(?:m|min|minutes?) ago,/],
  ["exactly 60 seconds", 60 * 1000, /, 1 ?(?:m|min|minutes?) ago,/],
  ["59 seconds", 59 * 1000, /, 59 ?(?:s|sec|seconds?) ago,/],
  ["5 seconds", 5 * 1000, /, 5 ?(?:s|sec|seconds?) ago,/]
];

for (const [unit, age, pattern] of AGES) {
  test(`an age of ${unit} is written in the largest whole unit`, { todo: "AC-L" }, async (t) => {
    const dir = stateDirectory(t);
    const clock = clockAt();
    await runStart({ dir, clock });
    clock.advance(age);
    const { log } = await runStart({ dir, clock });
    assert.match(lineStarting(log.all(), "host calibration: decode cost restored from") ?? "", pattern);
  });
}

/** The line each kept section logs before its measurement, for a case of the reasons list. */
const REASON_CASES = [
  {
    name: "no file",
    arrange: async () => ({}),
    expected: (file) => ({
      "decode cost": `host calibration: decode cost will be measured because there is no file ${file}`,
      "libx264 calibration": `host calibration: libx264 calibration will be measured because there is no file ${file}`
    })
  },
  {
    name: "a file with no record for the section",
    arrange: async ({ dir }) => {
      await runStart({ dir });
      editFile(dir, (file) => { delete file.sections[SOFTWARE_SECTION]; });
      return {};
    },
    expected: () => ({ "libx264 calibration": "host calibration: libx264 calibration will be measured because the file has no record for it" })
  },
  {
    name: "a record of another proxy version",
    arrange: async ({ dir }) => {
      await runStart({ dir, version: V16 });
      return { version: V17 };
    },
    expected: () => ({
      "decode cost": "host calibration: decode cost will be measured because the proxy version changed from 2.108.16 to 2.108.17",
      "libx264 calibration": "host calibration: libx264 calibration will be measured because the proxy version changed from 2.108.16 to 2.108.17"
    })
  },
  {
    name: "a record whose cpu differs",
    arrange: async ({ dir }) => {
      await runStart({ dir, fingerprint: fingerprintWith({ cpu: "A" }) });
      return { fingerprint: fingerprintWith({ cpu: "B" }) };
    },
    expected: () => ({
      "decode cost": "host calibration: decode cost will be measured because the host changed: cpu (was A, now B)",
      "libx264 calibration": "host calibration: libx264 calibration will be measured because the host changed: cpu (was A, now B)"
    })
  },
  {
    name: "a record of another version and another cpu",
    arrange: async ({ dir }) => {
      await runStart({ dir, version: V16, fingerprint: fingerprintWith({ cpu: "A" }) });
      return { version: V17, fingerprint: fingerprintWith({ cpu: "B" }) };
    },
    expected: () => ({
      "decode cost": "host calibration: decode cost will be measured because the proxy version changed from 2.108.16 to 2.108.17; the host changed: cpu (was A, now B)",
      "libx264 calibration": "host calibration: libx264 calibration will be measured because the proxy version changed from 2.108.16 to 2.108.17; the host changed: cpu (was A, now B)"
    })
  }
];

for (const { name, arrange, expected } of REASON_CASES) {
  test(`${name} is the reason given before the measurement`, { todo: "AC-L" }, async (t) => {
    const dir = stateDirectory(t);
    const options = await arrange({ dir });
    const { log } = await runStart({ dir, ...options });
    for (const [label, line] of Object.entries(expected(fileIn(dir)))) {
      assert.ok(log.all().includes(line), `${label}: ${line}\nnot in ${JSON.stringify(log.all())}`);
    }
  });
}

test("a corrupt file is the reason given before the measurement, at warn level, naming what is invalid", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  writeText(dir, "{");
  const { log } = await runStart({ dir });
  for (const label of ["decode cost", "libx264 calibration"]) {
    const line = [...log.all()].find((one) => one.startsWith(`host calibration: ${label} will be measured because the file is invalid: `));
    assert.ok(line, label);
    assert.match(line, /invalid: \S/);
  }
});

test("every part that changed is named, with what it was and what it is", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, fingerprint: fingerprintWith({ cpu: "A", threads: 4 }) });
  const { log } = await runStart({ dir, fingerprint: fingerprintWith({ cpu: "B", threads: 8 }) });
  const line = lineStarting(log.all(), "host calibration: decode cost will be measured because the host changed: ") ?? "";
  assert.ok(line.includes("cpu (was A, now B)"), line);
  assert.ok(line.includes("threads (was 4, now 8)"), line);
});

test("the version a change is reported from is that of the section's newest record", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V15 });
  await runStart({ dir, version: V16 });
  const { log } = await runStart({ dir, version: V17 });
  assert.ok(log.all().includes("host calibration: decode cost will be measured because the proxy version changed from 2.108.16 to 2.108.17"));
});

test("a kept record is reported with its place in the list, the build and the time", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  const { log } = await runStart({ dir, version: V16, clock });
  const iso = isoPattern(clock.now());
  for (const label of ["decode cost", "libx264 calibration"]) {
    const pattern = new RegExp(`^host calibration: ${label} kept in ${escape(fileIn(dir))} as record 1 of 1 \\(proxy v2\\.108\\.16, ${iso}\\)$`);
    assert.ok(log.all().some((line) => pattern.test(line)), `${label}: ${JSON.stringify(log.all())}`);
  }
});

test("the record of a later build is reported as record 2 of 2", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  const { log } = await runStart({ dir, version: V17 });
  assert.ok(log.all().some((line) => /^host calibration: decode cost kept in .+ as record 2 of 2 \(proxy v2\.108\.17, /.test(line)));
});

test("the calibration of a new build is compared with the earlier record's figures", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  await runStart({ dir, version: V16, clock, calibrations: { software: calibrationOf("software", { fast: 8.0e6, error: 0.02 }) } });
  const earlier = clock.now();
  clock.advance(3600 * 1000);
  const { log } = await runStart({ dir, version: V17, clock, calibrations: { software: calibrationOf("software", { fast: 10.1e6, error: 0.035 }) } });
  const line = lineStarting(log.all(), "host calibration: libx264 calibration compared with proxy v2.108.16 of ") ?? "";
  assert.match(line, new RegExp(`^host calibration: libx264 calibration compared with proxy v2\\.108\\.16 of ${isoPattern(earlier)}: `));
  assert.match(line, /fast (?:\d+x\d+=\S+Mpx\/s )*640x360=8\.0->10\.1Mpx\/s/);
  assert.match(line, /interpolation error 2\.0%->3\.5%/);
});

test("a preset only the earlier record has is written with none on the new side", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16 });
  const { log } = await runStart({ dir, version: V17,
    calibrations: { software: { assessmentComplete: true, refused: [], modes: softwareModes().filter((mode) => mode.preset === "fast") } } });
  assert.match(lineStarting(log.all(), "host calibration: libx264 calibration compared with") ?? "", /superfast .*->none/);
});

test("the decode cost of a new build is compared with the earlier record's terms", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16, decodeModel: decodeModelOf({ pixel: 0.003536 }) });
  const { log } = await runStart({ dir, version: V17, decodeModel: decodeModelOf({ pixel: 0.004117 }) });
  const line = lineStarting(log.all(), "host calibration: decode cost compared with proxy v2.108.16 of ") ?? "";
  assert.ok(line.includes("h264 pixel 0.003536->0.004117 bitrate 0.001000->0.001000 constant 0.0100->0.0100"), line);
});

test("the figures are compared with the newest earlier record that has the same parts", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  await runStart({ dir, version: V15, clock, fingerprint: fingerprintWith({ cpu: "A" }), calibrations: { software: calibrationOf("software", { fast: 6.0e6 }) } });
  const sameParts = clock.now();
  clock.advance(3600 * 1000);
  await runStart({ dir, version: V16, clock, fingerprint: fingerprintWith({ cpu: "B" }), calibrations: { software: calibrationOf("software", { fast: 7.0e6 }) } });
  clock.advance(3600 * 1000);
  const { log } = await runStart({ dir, version: V17, clock, fingerprint: fingerprintWith({ cpu: "A" }), calibrations: { software: calibrationOf("software", { fast: 10.1e6 }) } });
  const line = lineStarting(log.all(), "host calibration: libx264 calibration compared with") ?? "";
  assert.match(line, new RegExp(`compared with proxy v2\\.108\\.15 of ${isoPattern(sameParts)}: `));
  assert.match(line, /640x360=6\.0->10\.1Mpx\/s/);
});

test("the figures are compared with the newest of several earlier records that have the same parts", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const clock = clockAt();
  await runStart({ dir, version: V15, clock, calibrations: { software: calibrationOf("software", { fast: 6.0e6 }) } });
  clock.advance(HOUR);
  const newest = clock.now();
  await runStart({ dir, version: V16, clock, calibrations: { software: calibrationOf("software", { fast: 7.0e6 }) } });
  clock.advance(HOUR);
  const { log } = await runStart({ dir, version: V17, clock, calibrations: { software: calibrationOf("software", { fast: 10.1e6 }) } });
  const line = lineStarting(log.all(), "host calibration: libx264 calibration compared with") ?? "";
  assert.match(line, new RegExp(`compared with proxy v2\\.108\\.16 of ${isoPattern(newest)}: `));
  assert.match(line, /640x360=7\.0->10\.1Mpx\/s/);
});

test("a first record has no earlier record to compare with", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  const { log } = await runStart({ dir });
  assert.ok(log.all().includes("host calibration: decode cost has no earlier record on this host to compare with"));
  assert.ok(log.all().includes("host calibration: libx264 calibration has no earlier record on this host to compare with"));
});

test("a record whose earlier records have other parts has no earlier record to compare with", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir, version: V16, fingerprint: fingerprintWith({ cpu: "A" }) });
  const { log } = await runStart({ dir, version: V17, fingerprint: fingerprintWith({ cpu: "B" }) });
  assert.ok(log.all().includes("host calibration: decode cost has no earlier record on this host to compare with"));
  assert.equal(startsWithLine(log.all(), "host calibration: decode cost compared with"), false);
});

test("a section that was restored is not compared", { todo: "AC-L" }, async (t) => {
  const dir = stateDirectory(t);
  await runStart({ dir });
  const { log } = await runStart({ dir });
  assert.equal(log.all().some((line) => line.includes("compared with") || line.includes("no earlier record")), false);
});
