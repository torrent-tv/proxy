/**
 * @file What this host does, measured at startup before any viewer exists: the
 * encoder, what decoding and a second job cost, the calibrated modes, the copy
 * speed, audio, a start and a stop, and tone-mapping.
 *
 * Moved out of `server.js` (torrent-tv/meta#280) with the same measurements and
 * arguments, in the same order until torrent-tv/meta#524 moved the fingerprint
 * read before the decode benchmark (below). `measures` defaults to the real
 * functions; a test passes fakes so that no ffmpeg runs.
 *
 * KEPT BETWEEN STARTS (torrent-tv/meta#524): the decode cost model and the
 * calibration of each encoder kind belong to the host and the installed ffmpeg,
 * so `HostCalibrationStore` keeps them per proxy build and the start asks it
 * before it measures: a record of the running version whose fingerprint parts
 * equal the host's now is used and the measurement does not run; otherwise it
 * runs and a complete result is kept. The fingerprint is read before the decode
 * benchmark for that reason, and for nothing else. Every other step runs on each
 * start: encoder detection and the fingerprint choose what the store is asked
 * for, contention, copy speed, audio and start and stop are raw readings of the
 * moment (design.md facts 6 and 7 of the change), and tone-mapping support is a
 * list ffmpeg gives with no waiting. Without a store every measurement runs, as
 * before.
 */

import {
  detectVideoEncoder,
  benchmarkDecodeCost,
  benchmarkContention,
  benchmarkCopySpeed,
  decodeCostModelFrom,
  detectTonemapSupport,
  softwareDescriptor
} from "./hwaccel.js";
import { calibrateEncoder, HostCalibration } from "./calibration.js";
import { decodeCostPartsOf, hostPartsOf, readHostFingerprint } from "./fingerprint.js";
import { measureStartAndStop } from "./start-stop-cost.js";
import { benchmarkAudio } from "./audio-calibration.js";

const DEFAULT_MEASURES = {
  detectVideoEncoder,
  benchmarkDecodeCost,
  benchmarkContention,
  readHostFingerprint,
  calibrateEncoder,
  softwareDescriptor,
  benchmarkCopySpeed,
  benchmarkAudio,
  measureStartAndStop,
  detectTonemapSupport
};

/**
 * What is missing from a calibration that is not whole, or null for a whole one:
 * a refusal cannot be told from a transient failure, so a calibration with one
 * is measured again at the next start.
 *
 * @param {{ modes: object[], refused: Array<{ preset: string, reason: string }>, assessmentComplete: boolean }} calibration
 * @returns {string | null}
 */
function whatCalibrationLacks({ modes, refused, assessmentComplete }) {
  if (!assessmentComplete) {
    return "no performance was measured";
  }
  if (refused.length > 0) {
    return `${refused.length} mode(s) refused: ${refused.map((one) => `${one.preset} (${one.reason})`).join(", ")}`;
  }
  return modes.length === 0 ? "no mode passed" : null;
}

/**
 * Run one call to the store. The store reports a file it cannot use and does not
 * throw for it, but the start does not rest on that: whatever the call throws is
 * logged as a warning and the start goes on as it would without the store.
 *
 * @param {import("../../utils/logger.js").ProxyLogger} logger
 * @param {string} failure - What failed, for the warning: `<section> could not be restored`.
 * @param {() => any} call
 * @returns {any} What the call returns, or `undefined` when it threw.
 */
function guarded(logger, failure, call) {
  try {
    return call();
  } catch (error) {
    logger.warn(`host calibration: ${failure}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/**
 * A kept measurement: what the store holds for it, else what `measure` returns,
 * which is then handed to the store. A measurement that was aborted is not
 * handed over. A store call that throws costs the keeping, not the start; the
 * `measure` call is outside the guard, so a measurement that throws still fails
 * the start.
 *
 * @param {object} params
 * @param {import("./HostCalibrationStore.js").HostCalibrationStore | null} params.store
 * @param {import("../../utils/logger.js").ProxyLogger} params.logger
 * @param {string} params.section
 * @param {Record<string, string | number> | null} params.parts - The host's parts for the section; null without a store.
 * @param {AbortSignal | undefined} params.signal
 * @param {() => Promise<any>} params.measure
 * @param {(measured: any) => { results: unknown, incomplete?: string | null }} params.keepOf - What of the measurement is kept.
 * @returns {Promise<{ restored: unknown } | { measured: any }>} `restored` is the kept results.
 */
async function keptOrMeasured({ store, logger, section, parts, signal, measure, keepOf }) {
  const answer = store && guarded(logger, `${section} could not be restored`, () => store.restore(section, parts));
  if (answer && "results" in answer) {
    return { restored: answer.results };
  }
  const startedAt = performance.now();
  const measured = await measure();
  signal?.throwIfAborted();
  if (store) {
    const entry = { parts, ...keepOf(measured), measuredSeconds: (performance.now() - startedAt) / 1000 };
    guarded(logger, `${section} could not be kept`, () => store.save(section, entry));
  }
  return { measured };
}

/**
 * @param {object} params
 * @param {string} params.ffmpegBin
 * @param {import("../../utils/logger.js").ProxyLogger} params.logger
 * @param {boolean} params.transcode - Whether transcoding can occur; false measures nothing.
 * @param {number} params.processorCores - The cores this process may use (a container's quota or CPU set).
 * @param {typeof DEFAULT_MEASURES} [params.measures]
 * @param {import("./HostCalibrationStore.js").HostCalibrationStore} [params.hostCalibrationStore] - Keeps the
 *   decode cost model and the calibrations between starts; none measures both on each start.
 */
export async function measureHost({
  ffmpegBin, logger, transcode, processorCores, startupProcesses, measures = DEFAULT_MEASURES, hostCalibrationStore = null
}) {
  const {
    detectVideoEncoder, benchmarkDecodeCost, benchmarkContention, readHostFingerprint, calibrateEncoder,
    softwareDescriptor, benchmarkCopySpeed, benchmarkAudio, measureStartAndStop, detectTonemapSupport
  } = measures;
  const signal = startupProcesses?.signal;
  signal?.throwIfAborted();
    // Auto-detect the best available H.264 encoder (hardware-accelerated or
    // software) once at startup, with a real test-encode and graceful fallback.
    // Only needed when transcoding can occur.
    let videoEncoder = transcode
      ? await detectVideoEncoder({ ffmpegBin, logger, startupProcesses })
      : null;
    signal?.throwIfAborted();
    // WHICH CONFIGURATION everything below describes — the ffmpeg and x264
    // builds, the processor and the threads, the device and its driver — which
    // is what decides whether anything kept from an earlier run still applies.
    // Read before the first measurement the store may answer instead of.
    const fingerprint = videoEncoder
      ? await readHostFingerprint({ ffmpegBin, encoder: videoEncoder, processorCores, startupProcesses })
      : null;
    signal?.throwIfAborted();
    // Without a fingerprint there are no parts to ask the store about.
    const store = fingerprint ? hostCalibrationStore : null;
    // WHAT THIS HOST DOES, measured before any viewer exists. Every one of these
    // was gated on the chosen encoder being SOFTWARE, and two of the three are
    // not about the encoder at all: a host with a GPU decodes in software just
    // the same — no hardware decoder is asked for anywhere — and what a second
    // job costs is a property of the machine. So a GPU host had no decode cost,
    // no contention penalty and no encoder throughput, and the quality offer,
    // which is arithmetic over those three, had nothing to compute from.
    //
    // The decode model first and the throughput second — they are independent
    // (the rungs are timed on raw frames), but the order keeps the two figures
    // side by side in the log.
    //
    // Kept between starts: it is about this host and this ffmpeg.
    let decodeCostModel = null;
    if (transcode) {
      const decoded = await keptOrMeasured({
        store,
        logger,
        section: "decodeCost",
        parts: store && decodeCostPartsOf(fingerprint),
        signal,
        measure: () => benchmarkDecodeCost({ ffmpegBin, logger, processorCores, startupProcesses }),
        keepOf: (model) => ({ results: model?.families ?? null })
      });
      decodeCostModel = "restored" in decoded ? decodeCostModelFrom(decoded.restored) : decoded.measured;
    }
    signal?.throwIfAborted();
    // What a second job costs on this host. Measured because the budget adds
    // independent prices and this host says two jobs that each fit alone do not
    // fit together — 2.6× on the addon box (2026-08-18).
    const contentionPenalties = transcode
      ? await benchmarkContention({ ffmpegBin, logger, startupProcesses })
      : null;
    signal?.throwIfAborted();
    // WHICH MODES THIS HOST MAY ENCODE WITH, AND WHAT EACH COSTS AT EVERY SIZE
    // (roadmap item 97, step 14). Every setting an output can actually be
    // encoded at is put through the product's own arguments and its segments
    // decoded, then timed at the sizes of the ladder; a mode that fails either is
    // not used, and a size nothing was timed at is not offered. Software is
    // calibrated too when detection chose a device: it is what a failing device
    // falls back to for the rest of the process, and it must not be priced by
    // the device's figures.
    /**
     * One encoder's calibration: kept between starts, like the decode cost.
     *
     * @param {{ kind: string }} encoder
     * @param {() => Promise<{ modes: object[], refused: object[], assessmentComplete: boolean }>} measure
     */
    const calibrated = async (encoder, measure) => {
      const kept = await keptOrMeasured({
        store,
        logger,
        section: `calibration:${encoder.kind}`,
        parts: store && hostPartsOf(fingerprint, encoder),
        signal,
        measure,
        keepOf: (result) => ({ results: result.modes, incomplete: whatCalibrationLacks(result) })
      });
      return "restored" in kept ? { modes: kept.restored, assessmentComplete: true } : kept.measured;
    };
    /** @type {Record<string, object[]>} */
    const calibratedModes = {};
    if (videoEncoder) {
      const selectedCalibration = await calibrated(
        videoEncoder,
        () => calibrateEncoder({ ffmpegBin, encoder: videoEncoder, logger, processorCores, startupProcesses })
      );
      signal?.throwIfAborted();
      if (selectedCalibration.assessmentComplete) {
        calibratedModes[videoEncoder.kind] = selectedCalibration.modes;
      }
      if (videoEncoder.kind !== "software") {
        const softwareCalibration = await calibrated(
          softwareDescriptor(),
          () => calibrateEncoder({ ffmpegBin, encoder: softwareDescriptor(), logger, processorCores, startupProcesses })
        );
        signal?.throwIfAborted();
        if (softwareCalibration.assessmentComplete) {
          calibratedModes.software = softwareCalibration.modes;
        }
        // A device that passed detection's own test and then none of whose modes
        // passed the product's is not used: detection encodes a synthetic pattern
        // with arguments of its own, and it is the product's arguments a viewer
        // is served with.
        if (Array.isArray(calibratedModes[videoEncoder.kind]) && calibratedModes[videoEncoder.kind].length === 0) {
          logger.warn(
            `calibration: ${videoEncoder.name} passed detection but none of its modes produced correct segments ` +
            "through the product's own arguments; encoding in software instead"
          );
          videoEncoder = softwareDescriptor();
        }
      }
    }
    const calibration = videoEncoder ? new HostCalibration({ byKind: calibratedModes, fingerprint }) : null;
    // What this host does with a picture it does NOT re-encode. Every other
    // startup measurement prices encoding or decoding, and a copied picture does
    // neither — it reads packets and writes them out again — so that whole branch
    // had no speed until its own run had been running long enough to report one.
    // The encoding layer decides where encoders go from arrivals, and an arrival
    // cannot be computed without a speed, so the moment it mattered most was the
    // moment nothing was known. Measured whatever the encoder is: copying does not
    // touch it.
    const copySpeedX = transcode
      ? await benchmarkCopySpeed({ ffmpegBin, logger, startupProcesses })
      : null;
    signal?.throwIfAborted();
    const audioCalibration = transcode
      ? await benchmarkAudio({ ffmpegBin, logger, startupProcesses })
      : [];
    signal?.throwIfAborted();
    // WHAT A START AND A STOP COST HERE, before any viewer exists. Both decide one
    // thing — leave an encoder where it stands, or kill it and start another —
    // and both used to be learned only from runs that had ENDED, so at a cold
    // open they were zero. Zero does not read as "not measured": it reads as
    // "free", and a free move is always taken. Field 2026-09-08: an encoder moved
    // between two adjacent numbers every half second and produced nothing.
    const startStopCost = transcode
      ? await measureStartAndStop({ ffmpegBin, encoder: videoEncoder, logger, startupProcesses })
      : null;
    signal?.throwIfAborted();
    // Whether this ffmpeg build can tone-map HDR→SDR (zscale + tonemap filters).
    // Detected once; the session manager applies the tonemap chain only for HDR
    // sources on the software path when available.
    const tonemapSupported = transcode
      ? await detectTonemapSupport({ ffmpegBin, logger, startupProcesses })
      : false;
    signal?.throwIfAborted();
  return { videoEncoder, decodeCostModel, contentionPenalties, calibration, copySpeedX, audioCalibration, startStopCost, tonemapSupported };
}
