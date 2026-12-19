/**
 * @file The startup measurements that belong to the host and the installed
 * ffmpeg, kept between starts as records in `host-calibration.json`
 * (torrent-tv/meta#524): the decode cost model, and the calibration of each
 * encoder kind.
 *
 * WHEN A RECORD IS REUSED: the proxy build that measured it is the running one
 * (the package version, byte for byte: one published version is one commit and
 * one tarball) and every fingerprint part of its section equals the host's now
 * (`fingerprint.js`). A different build measures again, whatever the parts say,
 * and appends a record beside the earlier ones, so a person reads what an update
 * changed from two records. The premise holds for a published version only: a
 * working tree with edits to calibration code reports the version of the last
 * release and reuses a record an earlier build of that version made.
 *
 * WHAT IS KEPT: only a measurement that is a figure about the host and not about
 * the load of the moment it was read in, and only when it is complete. Contention,
 * copy speed, audio and start and stop are raw readings, not divided by the free
 * share of the machine (design.md fact 6): between two starts of one add-on host
 * (2026-12-16 and 2026-12-19) contention rose 69 %, copy speed 207 % and the audio
 * total fell 43 %, while the figures that are divided moved 16 % to 26 % (design.md
 * fact 7). They run on each start.
 * Tone-mapping support is a list the installed ffmpeg gives with no waiting: it
 * runs on each start as well.
 *
 * A file that cannot be trusted, or a record that fails its checks, is never
 * used: the start measures, and the log says what was wrong. Text that comes from
 * the file reaches a log line only as its logged form (`LOGGED_VALUE_MAX`).
 * Starting never depends on this file. Nothing here locks or waits: a save reads the file
 * again, appends and renames a whole new file over it, so two starts at once
 * can lose one append and never produce a half file or a wrong figure.
 */

import { readFileSync } from "node:fs";
import { CALIBRATED_FAMILIES } from "./hwaccel.js";

/**
 * How many records a section keeps, the oldest dropped first. A history window,
 * not a figure about the machine; marked as chosen: the owner set no count, and
 * 20 is the window of `READINGS_KEPT` in `LocalObservations`, the stored proxy
 * state nearest in kind. Two is the least that serves reuse and one comparison.
 */
export const RECORDS_KEPT = 20;

/**
 * The most characters one value of the file takes in a log line. Marked as
 * chosen: the owner set no limit. It must hold whole every value a real host
 * writes (the longest of the test fixture host, its x264 version text and its
 * machine model, are 24 characters each in their logged form) and bound each
 * value; a line holds as many values as the file has parts, families or presets,
 * and the log is bounded only by its own rotation.
 */
export const LOGGED_VALUE_MAX = 128;

/**
 * The last millisecond a `Date` holds (ECMA-262, "Time Values and Time Range"):
 * a record's time beyond it makes `new Date(measuredAt).toISOString()` throw.
 */
const LAST_DATE_MS = 8.64e15;

const MILLISECONDS = Object.freeze({ day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1000 });

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isFigure = (value) => Number.isFinite(value) && value >= 0;
// A part that changed: what the record says (file text, so its logged form) and
// what the host says (its own text, as it is); either may be absent.
const recordText = (value) => (value === undefined ? "absent" : logged(value));
const hostText = (value) => (value === undefined ? "absent" : String(value));
const figure = (value, digits) => (Number.isFinite(value) ? value.toFixed(digits) : "none");
const change = (before, after) => `${before}->${after}`;

/**
 * A value that comes from the file, as a log line may carry it: its JSON text
 * when that has at most `LOGGED_VALUE_MAX` characters, else the JSON text of the
 * longest prefix of the value (of its JSON text, for a value that is not a
 * string) with `...` after it that fits. Quotes escape a line feed, a carriage
 * return and a C0 control character; DEL, the C1 range and U+2028/U+2029 are
 * written as they are. A value JSON cannot write (`undefined`) is `missing`.
 *
 * @param {unknown} value
 * @returns {string}
 */
function logged(value) {
  const whole = JSON.stringify(value);
  if (whole === undefined) {
    return "missing";
  }
  if (whole.length <= LOGGED_VALUE_MAX) {
    return whole;
  }
  const text = typeof value === "string" ? value : whole;
  let kept = Math.min(text.length, LOGGED_VALUE_MAX);
  while (kept > 0 && JSON.stringify(`${text.slice(0, kept)}...`).length > LOGGED_VALUE_MAX) {
    kept -= 1;
  }
  return JSON.stringify(`${text.slice(0, kept)}...`);
}

/**
 * What is wrong with a decode model's families, or null.
 *
 * @param {unknown} families
 * @returns {string | null}
 */
function decodeCostProblem(families) {
  if (!isObject(families)) {
    return "there is no decode model";
  }
  for (const family of CALIBRATED_FAMILIES) {
    if (!isObject(families[family])) {
      return `the family ${family} is missing`;
    }
    for (const term of ["pixelTerm", "bitrateTerm", "constantTerm"]) {
      if (!isFigure(families[family][term])) {
        return `the ${term} of ${family} is ${logged(families[family][term])}, not a number of at least 0`;
      }
    }
  }
  return null;
}

/**
 * What is wrong with an encoder's calibrated modes, or null.
 *
 * @param {unknown} modes
 * @returns {string | null}
 */
function calibrationProblem(modes) {
  if (!Array.isArray(modes)) {
    return "the modes are not a list";
  }
  if (modes.length === 0) {
    return "no mode passed";
  }
  for (const mode of modes) {
    if (!isObject(mode) || typeof mode.preset !== "string") {
      return "a mode has no preset";
    }
    const name = `mode ${logged(mode.preset)}`;
    if (!isFigure(mode.pixelsPerSec)) {
      return `the speed of ${name} is ${logged(mode.pixelsPerSec)}, not a number of at least 0`;
    }
    if (!Array.isArray(mode.bySize) || mode.bySize.length === 0) {
      return `${name} has no sizes`;
    }
    for (const reading of mode.bySize) {
      if (!isObject(reading) || !Number.isFinite(reading.width) || !Number.isFinite(reading.height) || !isFigure(reading.pixelsPerSec)) {
        return `${name} has a size reading that is not a width, a height and a speed of at least 0`;
      }
    }
    if (mode.interpolationError !== null && !isFigure(mode.interpolationError)) {
      return `the interpolation error of ${name} is ${logged(mode.interpolationError)}`;
    }
    const kbps = mode.segmentKbps;
    if (kbps !== null && !(isObject(kbps) && isFigure(kbps.averageKbps) && isFigure(kbps.peakKbps))) {
      return `the segment rates of ${name} are not two numbers of at least 0`;
    }
  }
  return null;
}

/**
 * The decode cost terms of two records, as the line `hwaccel: <family> decode
 * cost = ...` prints them.
 *
 * @param {Record<string, object>} before
 * @param {Record<string, object>} after
 * @returns {string}
 */
function decodeCostFigures(before, after) {
  const families = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return families.map((family) => {
    const terms = (name, digits) => change(figure(before[family]?.[name], digits), figure(after[family]?.[name], digits));
    return `${logged(family)} pixel ${terms("pixelTerm", 6)} bitrate ${terms("bitrateTerm", 6)} constant ${terms("constantTerm", 4)}`;
  }).join("; ");
}

/**
 * The readings of two calibrations, as the line `calibration: <encoder>
 * "<preset>" ...` prints them.
 *
 * @param {object[]} before
 * @param {object[]} after
 * @returns {string}
 */
function calibrationFigures(before, after) {
  const earlier = new Map(before.map((mode) => [mode.preset, mode]));
  const later = new Map(after.map((mode) => [mode.preset, mode]));
  const presets = [...new Set([...later.keys(), ...earlier.keys()])];
  return presets.map((preset) => {
    const sizeOf = (mode) => new Map((mode?.bySize ?? []).map((reading) => [`${reading.width}x${reading.height}`, reading.pixelsPerSec / 1e6]));
    const [was, now] = [sizeOf(earlier.get(preset)), sizeOf(later.get(preset))];
    const sizes = [...new Set([...now.keys(), ...was.keys()])];
    const percent = (mode) => (Number.isFinite(mode?.interpolationError) ? `${figure(mode.interpolationError * 100, 1)}%` : "none");
    return `${logged(preset)} ${sizes.map((size) => `${size}=${change(figure(was.get(size), 1), figure(now.get(size), 1))}Mpx/s`).join(" ")} ` +
      `interpolation error ${change(percent(earlier.get(preset)), percent(later.get(preset)))}`;
  }).join("; ");
}

const DECODE_COST = Object.freeze({
  label: () => "decode cost",
  problem: decodeCostProblem,
  figures: decodeCostFigures
});

const CALIBRATION = Object.freeze({
  label: (parts) => `${parts.encoder} calibration`,
  problem: calibrationProblem,
  figures: calibrationFigures
});

/**
 * The kind of measurement a section keeps, or null for a section this version
 * knows nothing of.
 *
 * @param {string} section - `decodeCost` or `calibration:<kind>`.
 */
function kindOrNull(section) {
  if (section === "decodeCost") {
    return DECODE_COST;
  }
  return section.startsWith("calibration:") ? CALIBRATION : null;
}

/** @param {string} section */
function kindOf(section) {
  const kind = kindOrNull(section);
  if (!kind) {
    throw new TypeError(`HostCalibrationStore keeps no section named ${section}`);
  }
  return kind;
}

/**
 * What is wrong with a record, or null. The one check a record passes on the
 * way in and on the way out.
 *
 * @param {typeof DECODE_COST | typeof CALIBRATION} kind
 * @param {unknown} record
 * @returns {string | null}
 */
function recordProblem(kind, record) {
  if (!isObject(record)) {
    return "is not an object";
  }
  if (typeof record.proxyVersion !== "string" || record.proxyVersion === "") {
    return "has no proxy version";
  }
  if (!(Number.isFinite(record.measuredAt) && record.measuredAt > 0 && record.measuredAt <= LAST_DATE_MS)) {
    return `has a time that is not a number from 1 to ${LAST_DATE_MS}, the last millisecond a Date holds`;
  }
  if (!isFigure(record.measuredSeconds)) {
    return "has a duration that is not a number of at least 0";
  }
  if (!isObject(record.parts)) {
    return "has no parts";
  }
  return kind.problem(record.results);
}

const sameParts = (left, right) => {
  const names = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...names].every((name) => left[name] === right[name]);
};

/**
 * The sections as they are in the file, without the records this version
 * cannot use: nothing a start cannot read stays on disk. A section this
 * version keeps nothing of is left as it is.
 *
 * @param {Record<string, object[]>} sections
 * @returns {Record<string, object[]>}
 */
function withoutBadRecords(sections) {
  return Object.fromEntries(Object.entries(sections).map(([name, list]) => {
    const kind = kindOrNull(name);
    return [name, kind ? list.filter((record) => recordProblem(kind, record) === null) : list];
  }));
}

// The parts of a restored record equal the host's (`sameParts`), so this is the host's own text.
const partsText = (parts) => Object.entries(parts).map(([name, value]) => `${name}=${value}`).join(" ");

/**
 * How long ago, in the largest whole unit among days, hours, minutes and seconds.
 *
 * @param {number} milliseconds
 * @returns {string}
 */
function ageText(milliseconds) {
  const elapsed = Math.max(0, milliseconds);
  const [unit, size] = Object.entries(MILLISECONDS).find(([, size]) => elapsed >= size) ?? ["second", MILLISECONDS.second];
  const count = Math.floor(elapsed / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export class HostCalibrationStore {
  /** @type {string} */
  #filePath;

  /** @type {string} */
  #version;

  /** @type {(filePath: string, value: unknown) => void} */
  #writeJson;

  /** @type {() => number} */
  #now;

  /** @type {{ info: (m: string) => void, warn: (m: string) => void }} */
  #logger;

  /** What the file said when this start first asked; a save of this store does not change it. */
  #atStart = null;

  /**
   * @param {object} params
   * @param {string} params.filePath - `host-calibration.json` itself; empty
   *   keeps and reads nothing.
   * @param {string} params.version - The running proxy's package version.
   * @param {(filePath: string, value: unknown) => void} params.writeJson - How
   *   the file is saved; throws on failure. The atomic writer is handed in.
   * @param {() => number} params.now - Milliseconds since the epoch.
   * @param {{ info: (m: string) => void, warn: (m: string) => void }} params.logger
   */
  constructor({ filePath, version, writeJson, now, logger }) {
    this.#filePath = typeof filePath === "string" ? filePath : "";
    this.#version = version;
    this.#writeJson = writeJson;
    this.#now = now;
    this.#logger = logger;
  }

  /**
   * The newest record of the section that this build made on this host, from
   * the file as this start first read it.
   *
   * @param {string} section
   * @param {Record<string, string | number>} parts - The host's parts for the section now.
   * @returns {{ results: unknown, record: object } | { reason: string }}
   */
  restore(section, parts) {
    const kind = kindOf(section);
    const label = kind.label(parts);
    const reasons = this.#reasonsToMeasure(section, kind, parts);
    if (!Array.isArray(reasons)) {
      const { record } = reasons;
      this.#logger.info(
        `host calibration: ${label} restored from ${this.#filePath}: measured ${new Date(record.measuredAt).toISOString()} ` +
        `by proxy v${record.proxyVersion}, ${ageText(this.#now() - record.measuredAt)} ago, ` +
        `took ${record.measuredSeconds.toFixed(1)}s then and is not run now; ${partsText(record.parts)}`
      );
      return { results: record.results, record };
    }
    const reason = reasons.join("; ");
    const level = reasons.some((one) => one.startsWith("the file is invalid")) ? "warn" : "info";
    this.#logger[level](`host calibration: ${label} will be measured because ${reason}`);
    return { reason };
  }

  /**
   * Keep a complete measurement as the newest record of its section.
   *
   * @param {string} section
   * @param {object} entry
   * @param {Record<string, string | number>} entry.parts
   * @param {unknown} entry.results
   * @param {number} entry.measuredSeconds
   * @param {string | null} [entry.incomplete] - What the measurement itself says
   *   is missing from a result that looks whole; none when it says nothing.
   * @returns {void}
   */
  save(section, { parts, results, measuredSeconds, incomplete = null }) {
    const kind = kindOf(section);
    const label = kind.label(parts);
    const record = { proxyVersion: this.#version, measuredAt: this.#now(), measuredSeconds, parts, results };
    const problem = incomplete ?? recordProblem(kind, record);
    if (problem) {
      this.#logger.info(`host calibration: ${label} not kept because the result is incomplete: ${problem}`);
      return;
    }
    if (!this.#filePath) {
      this.#logger.info(`host calibration: ${label} not kept because no state directory is set`);
      return;
    }
    // Read again, not from the start: another start may have kept a record of
    // another section since. A file that cannot be trusted is replaced.
    const file = this.#read();
    const sections = withoutBadRecords(file.sections ?? {});
    const earlier = sections[section] ?? [];
    const compared = earlier.findLast((one) => sameParts(one.parts, parts)) ?? null;
    const records = [...earlier, record].slice(-RECORDS_KEPT);
    const written = { sections: { ...sections, [section]: records } };
    try {
      this.#writeJson(this.#filePath, written);
    } catch (error) {
      this.#logger.warn(`host calibration: ${label} not kept because the file could not be written: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.#logger.info(
      `host calibration: ${label} kept in ${this.#filePath} as record ${records.length} of ${records.length} ` +
      `(proxy v${record.proxyVersion}, ${new Date(record.measuredAt).toISOString()})`
    );
    if (compared) {
      this.#logger.info(
        `host calibration: ${label} compared with proxy ${logged(compared.proxyVersion)} of ${new Date(compared.measuredAt).toISOString()}: ` +
        kind.figures(compared.results, results)
      );
    } else {
      this.#logger.info(`host calibration: ${label} has no earlier record on this host to compare with`);
    }
  }

  /**
   * Why the section must be measured, or the record that serves it.
   *
   * @returns {string[] | { record: object }}
   */
  #reasonsToMeasure(section, kind, parts) {
    if (!this.#filePath) {
      return ["no state directory is set, so nothing is kept"];
    }
    this.#atStart ??= this.#read();
    const file = this.#atStart;
    if (file.absent) {
      return [`there is no file ${this.#filePath}`];
    }
    if (file.invalid) {
      return [`the file is invalid: ${file.invalid}`];
    }
    const list = file.sections[section] ?? [];
    const problems = list.map((record) => recordProblem(kind, record));
    const usable = list.filter((_, index) => problems[index] === null);
    const fitting = usable.findLast((record) => record.proxyVersion === this.#version && sameParts(record.parts, parts));
    if (fitting) {
      return { record: fitting };
    }
    const reasons = [];
    const firstBad = problems.findIndex((problem) => problem !== null);
    if (firstBad >= 0) {
      reasons.push(`the file is invalid: record ${firstBad + 1} of ${section} ${problems[firstBad]}`);
    }
    const newest = usable.at(-1);
    if (!newest) {
      return firstBad >= 0 ? reasons : ["the file has no record for it"];
    }
    if (newest.proxyVersion !== this.#version) {
      reasons.push(`the proxy version changed from ${logged(newest.proxyVersion)} to ${this.#version}`);
    }
    const names = [...new Set([...Object.keys(newest.parts), ...Object.keys(parts)])];
    const differing = names.filter((name) => newest.parts[name] !== parts[name]);
    if (differing.length > 0) {
      reasons.push(`the host changed: ${differing.map((name) => `${logged(name)} (was ${recordText(newest.parts[name])}, now ${hostText(parts[name])})`).join(", ")}`);
    }
    return reasons;
  }

  /**
   * The file as it is now: `{ sections }`, `{ absent: true }`, or `{ invalid }`
   * naming what is wrong. Never throws.
   *
   * @returns {{ sections?: Record<string, object[]>, absent?: true, invalid?: string }}
   */
  #read() {
    let text;
    try {
      text = readFileSync(this.#filePath, "utf8");
    } catch (error) {
      return error?.code === "ENOENT" ? { absent: true } : { invalid: `it cannot be read (${error?.message ?? error})` };
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      return { invalid: `it does not parse (${logged(error.message)})` };
    }
    if (!isObject(parsed)) {
      return { invalid: "it is not an object" };
    }
    if (!isObject(parsed.sections)) {
      return { invalid: "its sections are not an object" };
    }
    for (const [name, list] of Object.entries(parsed.sections)) {
      if (!Array.isArray(list)) {
        return { invalid: `the section ${logged(name)} is not a list` };
      }
    }
    return { sections: parsed.sections };
  }
}
