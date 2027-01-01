/**
 * @file What encoding this file costs THIS machine, and which heights follow.
 *
 * One subject: seconds of work per second of video. Everything here is that
 * question asked about something — a picture being re-encoded, a soundtrack, a
 * copy, everything running beside the rung being judged — and the last method
 * turns the answers into the list of heights the machine can hold.
 *
 * It decides what a viewer is offered, so being wrong in either direction costs
 * them: too generous and they are given a rung that runs below realtime, which
 * is a slideshow; too mean and they are refused quality the host could hold.
 *
 * Nothing here is chosen. Every figure is a measurement — the startup
 * benchmarks, what an encoder has since been seen doing on this very file, what
 * a second job costs on this host, what share of the machine is free — and where
 * a term has not been measured it contributes nothing rather than a guess.
 *
 * What it is given, and why each is passed rather than reached for: which
 * sessions belong to one file (`outputs`), the host's own readings, how many
 * encoders are running, what the file costs merely by being fetched, and whether
 * a slow run is short of the machine or short of the swarm. The learned costs it
 * holds itself: they are what an encoder taught it, and it is their only writer
 * and their only reader.
 *
 * **Learning them lives here too, and it did not until 2026-09-15.** The three
 * methods that turn a reading off a running encoder into a price were methods of
 * the session manager, writing into these maps from outside — so a fact had one
 * keeper and a different author, and the maps had to be public for it. They are
 * private now, and what leaves this class is an answer rather than a store.
 */

/**
 * Which cost a speed reading from this session is a measurement OF.
 *
 * Three encodes share one reading path and price three different things: a
 * soundtrack published on its own, a picture being re-encoded (whose reading
 * prices this source's DECODING, the encode half being known from the startup
 * benchmark), and a picture being copied (which prices copying).
 *
 * Exported because the routing is where the fault was: a rendition was refused
 * a reading by one guard while the call that would have priced it sat behind
 * another, so the soundtrack was charged at nothing no matter how long it ran.
 * A pure function makes that a test rather than a field session.
 *
 * @param {{ audioOnly?: boolean, transcodeVideo?: boolean }} session
 * @returns {"audio" | "decode" | "copy"}
 */
export function costKindForSession(session) {
  if (session?.spec?.carries === "audio-only") {
    return "audio";
  }
  return session?.spec?.transcodesVideo === true ? "decode" : "copy";
}

import { correctForAvailability, leftForEncoders } from "../available-share.js";
import { medianOf, movedBeyondScatter, READINGS_KEPT } from "../learned-median.js";
import { contentionPenalty } from "../contention.js";
import { ENCODE_RUN_STATE, liveRunsOf, processCanBeSignalled } from "../encode-run-state.js";
import { canSustainOutput, chooseSoftwareEncodeSettings, speedBar, unpricedDecodeReason } from "../hwaccel.js";
import { throughputAt } from "../throughput.js";
import { pricedFamilyOf } from "../decode-cost-fit.js";
import { computeOutputDimensions, TRANSCODE_FPS } from "../args.js";
import { logger } from "../../../utils/logger.js";
import { escapeLogLine } from "../../../utils/log-line.js";
import { qualityStateOf } from "./OutputQualityState.js";
import { audioReadingFor } from "../audio-work-rate.js";
import { effectiveSpeed } from "./effective-speed.js";

export class EncodeCost {
  /**
   * What a soundtrack encoder has been seen to cost, by the key naming that
   * track. Written and read here and nowhere else.
   *
   * @type {Map<string, { costSec: number, readings: number[], version: number }>}
   */
  #audioCost = new Map();

  /** What copying a file's picture has been seen to cost. @type {Map<string, { costSec: number, readings: number[], version: number }>} */
  #copyCost = new Map();

  /** What decoding a file has been seen to cost. @type {Map<string, { costSec: number, readings: number[], version: number }>} */
  #decodeCost = new Map();

  /**
   * What this output is predicted to do on this machine, in the mode it is
   * actually encoded in, kept on the output so that once it runs the field says
   * what the prediction was worth (torrent-tv/meta#3).
   *
   * Computed here, for this output, and not taken from the last offer. Two
   * faults came from taking it from there, both read from the field log of
   * 2026-10-07. The offer prices a height at the CHEAPEST mode, because a
   * height may be offered when any mode can hold it, while the budget then
   * encodes at the best mode that clears the bar: an XviD 360p step was
   * predicted 7.27x at `ultrafast` and measured 1.2-3.4x at `fast`, a ratio of
   * 0.16-0.47 that said nothing about the arithmetic. And the last offer is one
   * answer for the whole process, so an output could be given the figure of
   * another film's offer.
   *
   * The offer's own figure for the height is kept beside it, so the line says
   * both what the offer decided on and what this run was expected to do.
   *
   * @param {object} session
   * @returns {void}
   */
  notePredictionFor(session) {
    const state = qualityStateOf(session);
    state.predictedSpeedWhenOffered = null;
    state.predictedMode = null;
    state.offeredSpeedAtCheapestMode = null;
    const encode = session?.spec?.video?.encode ?? null;
    const benchmark = this.#host().benchmark;
    if (!session?.spec?.transcodesVideo || !encode || !Array.isArray(benchmark) || benchmark.length === 0) {
      return;
    }
    const entry = modeEntryFor(benchmark, encode.preset);
    const priced = {
      source: session.file?.decode ?? null,
      width: encode.width,
      height: encode.height,
      fps: Number(encode.fps) || TRANSCODE_FPS,
      observedDecodeCostSec: null,
      // Everything else this output's family has running. The output itself has
      // no process yet, so it is not in the total.
      concurrentCostSec: this.committedCostOf(session)
    };
    state.offeredSpeedAtCheapestMode = this.#speedOnThisMachine({ ...priced, benchmark });
    if (entry !== null) {
      state.predictedMode = entry.preset;
      state.predictedSpeedWhenOffered = this.#speedOnThisMachine({ ...priced, benchmark: [entry] });
    }
  }

  /**
   * The speed a move onto another setting of this output's encoder was decided
   * at (`presetSpeedOf`, its processing): what this output stands on until a
   * piece of it is measured, instead of the figure taken when it was opened.
   * That figure counts the output the move replaces as running beside it.
   * Field r82 (torrent-tv/meta#185): an output at `faster` opened during a cold
   * start was predicted 0.22x, its move was priced 1.81x, it measured
   * 1.46-1.65x, and the start forecast on 0.22x stated 30 596 s where the
   * picture came in 10.5 s. The price assumes the output on screen stops; where
   * another viewer keeps it running, the figure is high until a piece is
   * measured. A move is not an offer, so no cheapest-mode figure stands beside
   * it.
   *
   * @param {object} session - The output the move is prepared onto.
   * @param {number} speed - Seconds of film per second.
   * @returns {void}
   */
  notePriceFor(session, speed) {
    const preset = session?.spec?.video?.encode?.preset ?? null;
    if (!session?.spec?.transcodesVideo || !preset || !Number.isFinite(speed) || speed <= 0) return;
    const state = qualityStateOf(session);
    state.predictedSpeedWhenOffered = speed;
    state.predictedMode = preset;
    state.offeredSpeedAtCheapestMode = null;
    state.lastPredictionRatio = null;
  }

  /**
   * What this output's picture would do at another speed setting of its
   * encoder, at the same size, on this machine as it is: the startup
   * measurement of THAT mode at this frame, this file's decoding as measured
   * on it, and everything else this family runs — the output itself left out,
   * since the candidate takes its place. Then the same over a run, its open
   * included (`effective-speed.js`), at this output's own measured open and the
   * stretch its inputs give. No ratio between two modes is applied to the
   * whole of FFmpeg's work: the decoding, the copy of the input and the
   * contention do not get faster with the preset (review of r41,
   * torrent-tv/meta#178).
   *
   * @param {object} session - A re-encoded picture.
   * @param {string} preset
   * @param {{ segmentSeconds: number }} run
   * @returns {{ processing: number, effective: number, openSeconds: number | null, filmSeconds: number | null } | null}
   *   Null where the mode is not measured at this size, or something running is unpriced.
   */
  presetSpeedOf(session, preset, { segmentSeconds }) {
    const encode = session?.spec?.video?.encode ?? null;
    const benchmark = this.#host().benchmark;
    const entry = Array.isArray(benchmark) ? modeEntryFor(benchmark, preset) : null;
    if (!encode || !entry || throughputAt(entry, { width: encode.width, height: encode.height }) === null) return null;
    const own = processCanBeSignalled(this.#stateFor(session)) ? this.#pictureCostOf(session) : 0;
    const processing = this.#speedOnThisMachine({
      benchmark: [entry],
      source: session.file?.decode ?? null,
      width: encode.width,
      height: encode.height,
      fps: Number(encode.fps) || TRANSCODE_FPS,
      observedDecodeCostSec: this.decodeCostFor(session.file?.key ?? "")?.costSec ?? null,
      concurrentCostSec: Math.max(0, this.committedCostOf(session) - own)
    });
    if (!(processing > 0)) return null;
    // WHAT THIS MODE WAS SEEN DOING HERE, alone, on material no easier than
    // this: no better here than that. A setting a viewer was moved off for
    // running below realtime is then not priced back above it by the model.
    const encodeOf = { ...encode, preset };
    const seen = correctForAvailability(this.#host().observedAloneSpeed?.({ spec: { video: { encode: encodeOf } },
      file: session.file }), this.#host().availability);
    const held = Number.isFinite(seen) && seen > 0 ? Math.min(processing, seen) : processing;
    const megabits = Number(session.file?.megabitsPerSecond);
    const shape = this.#runShapeFor({ outputKey: session.outputKey ?? null,
      sourceBytesPerSecond: megabits > 0 ? megabits * 125000 : null, segmentSeconds });
    return { processing: held, effective: shape ? effectiveSpeed({ processingSpeed: held, ...shape }) : held,
      openSeconds: shape?.openSeconds ?? null, filmSeconds: shape?.filmSeconds ?? null };
  }

  /**
   * The speed an encode is predicted to run at on this machine: the startup
   * measurement of the cheapest mode in `benchmark` at this size, the decode of
   * this source, the work already running beside it, how badly running together
   * goes here, and the share of the machine nobody has been charged for.
   *
   * The one calculation both the offer and the per-output prediction use, so
   * that a ratio between a run and its prediction measures the arithmetic and
   * not a difference between two copies of it.
   *
   * @param {{ benchmark: object[], source: object | null, width: number, height: number, fps: number, observedDecodeCostSec: number | null, concurrentCostSec: number }} params
   * @returns {number | null}
   */
  #speedOnThisMachine({ benchmark, source, width, height, fps, observedDecodeCostSec, concurrentCostSec }) {
    const { speed } = canSustainOutput({
      benchmark,
      decodeModel: this.#host().decodeModel,
      source,
      outputPixelsPerSec: width * height * fps,
      observedDecodeCostSec,
      concurrentCostSec,
      frame: { width, height }
    });
    // The benchmark behind that figure was taken on a QUIET host — one
    // ffmpeg and nothing else. The machine a step will actually run on is
    // also running the kernel, the container and whatever else its owner
    // does, and on the addon host that was measured at 99 % busy with a
    // quarter of it unattributed. Only the unattributed part is charged
    // here: our own encoders are already in `concurrentCostSec` and the
    // proxy's own work is already priced per megabyte moved.
    // Two corrections, and they are different facts about the machine. The
    // availability share removes work nobody has been charged for; the
    // contention penalty says what OUR OWN second job costs, because the
    // budget adds independent prices and this host does not behave that way
    // — the same work measured 2.6× dearer beside one encoder and 3.7×
    // beside two (2026-08-18). `concurrentCostSec` already counts what is
    // committed; this multiplies by how badly running at all together goes.
    const othersRunning = concurrentCostSec > 0 ? this.#encodersRunningNow() : 0;
    const { penalty } = contentionPenalty(othersRunning, this.#host().contentionPenalties);
    return correctForAvailability(
      speed === null ? null : speed / penalty,
      this.#host().availability
    );
  }

  #committedMachineCostSec() {
    let cost = 0;
    for (const session of this.#outputs.values()) {
      if (!processCanBeSignalled(this.#stateFor(session))) {
        continue;
      }
      const measured = this.#loadOfSession(session)?.costSec;
      if (!Number.isFinite(measured) || measured <= 0) {
        return null;
      }
      cost += measured;
    }
    return cost;
  }

  // The last refusal printed. The offer is recomputed on the path that serves
  // every playlist, init and segment, and the figures behind it move every few
  // seconds — so the line is written when the ANSWER changes, not when it is
  // asked again.
  #lastOfferLine = "";

  #outputs;
  #host;
  #runningEncoders;
  #encodersRunningNow;
  #torrentCostSecFor;
  #runsFor;
  #stateFor;
  #runShapeFor;

  /**
   * @param {{
   *   outputs: import("../output/OutputCatalog.js").OutputCatalog,
   *   host: () => { benchmark: object[] | null, decodeModel: object | null, contentionPenalties: object | null, copySpeedX: number | null, availability: { known: boolean, share: number } | null, encoderKind: string | null },
   *   runningEncoders: () => number,
   *   encodersRunningNow: () => number,
   *   torrentCostSecFor: (session: object) => number,
   *   runsFor: (output: object) => object[],
   *   stateFor: (output: object) => string,
   *   runShapeFor?: (run: { outputKey: string | null, sourceBytesPerSecond: number | null, segmentSeconds: number }) =>
   *     { openSeconds: number, filmSeconds: number } | null
   * }} deps
   */
  constructor({ outputs, host, runningEncoders, encodersRunningNow, torrentCostSecFor, runsFor, stateFor, runShapeFor = () => null }) {
    this.#outputs = outputs;
    // Asked at the moment of the question, not copied: the share of the machine
    // that is free is re-read every few seconds, and a copy taken when this was
    // built would price every later rung against a machine that has gone.
    this.#host = host;
    this.#runningEncoders = runningEncoders;
    this.#encodersRunningNow = encodersRunningNow;
    this.#torrentCostSecFor = torrentCostSecFor;
    if (typeof runsFor !== "function") {
      throw new TypeError("EncodeCost requires runsFor");
    }
    if (typeof stateFor !== "function") {
      throw new TypeError("EncodeCost requires stateFor");
    }
    this.#runsFor = runsFor;
    this.#stateFor = stateFor;
    this.#runShapeFor = runShapeFor;
  }

  /**
   * The key naming one soundtrack of one file.
   *
   * Static because it is the NAME of a thing this class stores, not a reading
   * about the machine — and because the offer's cache key needs it too, so a
   * caller that has a session can ask without holding an instance.
   *
   * Named by everything that changes what producing it costs: the file the
   * sound is read from, the track inside that file, and whether it is copied
   * or re-encoded. One track may be copied for one viewer and re-encoded for
   * another, and a copy's speed priced an encode it says nothing about; and a
   * soundtrack shipped as its own file is track 0 of THAT file, which without
   * the file in the name shared a price with the picture's own track 0.
   *
   * @param {{ file: { key: string }, spec?: { audioFileIndex?: number, audioSourceTrackIndex?: number, transcodesAudio?: boolean } }} session
   * @returns {string}
   */
  static audioKeyOf(session) {
    const spec = session.spec ?? {};
    return `${session.file.key}:a${spec.audioFileIndex ?? ""}:${spec.audioSourceTrackIndex ?? 0}:` +
      `${spec.transcodesAudio === true ? "aac" : "copy"}`;
  }

  /**
   * What decoding this file has been measured to cost, and how many times that
   * answer has changed.
   *
   * @param {string} fileKey
   * @returns {{ costSec: number, version: number } | null}
   */
  decodeCostFor(fileKey) {
    const entry = this.#decodeCost.get(fileKey);
    return entry ? { costSec: entry.costSec, version: entry.version } : null;
  }

  /**
   * How many times the price of COPYING this file has changed.
   *
   * Asked by the offer's cache key: everything the answer is derived from has
   * to be in what identifies it, or the menu keeps an answer computed before
   * anything was measured.
   *
   * @param {string} fileKey
   * @returns {number}
   */
  copyVersionFor(fileKey) {
    return this.#copyCost.get(fileKey)?.version ?? 0;
  }

  /**
   * How many times the price of this session's soundtrack has changed.
   *
   * @param {object} session
   * @returns {number}
   */
  audioVersionFor(session) {
    return this.#audioCost.get(EncodeCost.audioKeyOf(session))?.version ?? 0;
  }

  /**
   * What a running re-encode of the picture costs, in seconds of work per
   * second of video.
   *
   * Measured first: `lastAloneSpeed` is what this very rung did with the
   * machine to itself. Failing that, the encode model that decides every rung —
   * the same benchmark, the same decode term — applied to this rung's own pixel
   * rate. There is no third answer: a rung whose cost cannot be derived at all
   * contributes nothing rather than a number somebody invented.
   *
   * @param {HlsSession} session
   * @returns {number}
   */
  #pictureCostOf(session) {
    const state = qualityStateOf(session);
    if (Number.isFinite(state.lastAloneSpeed) && state.lastAloneSpeed > 0) {
      return 1 / state.lastAloneSpeed;
    }
    // WHAT AN ENCODE OF THIS MODE WAS SEEN DOING HERE BEFORE, alone, on
    // material no easier than this (roadmap item 97, step 14): the slowest
    // such reading, on this configuration only. It refines the startup
    // prediction; with nothing seen, the prediction stands.
    const seen = Number(this.#host().observedAloneSpeed?.(session));
    if (Number.isFinite(seen) && seen > 0) {
      return 1 / seen;
    }
    const speed = this.#benchmarkSpeedOf(session);
    return speed > 0 ? 1 / speed : 0;
  }

  /**
   * The startup benchmark's prediction of this output's speed, in seconds of
   * film per second: the preset readings and the decode model applied to the
   * output's own pixel rate.
   *
   * @param {HlsSession} session
   * @returns {number} Zero where it cannot be derived.
   */
  #benchmarkSpeedOf(session) {
    const benchmark = this.#host().benchmark;
    const width = Number(session.output.encodeWidth) || 0;
    const height = Number(session.output.encodeHeight) || 0;
    const fps = Number(session.output.outputFps) || TRANSCODE_FPS;
    if (!Array.isArray(benchmark) || benchmark.length === 0 || width <= 0 || height <= 0) {
      return 0;
    }
    const { speed } = canSustainOutput({
      benchmark,
      decodeModel: this.#host().decodeModel,
      source: session.file.decode ?? null,
      outputPixelsPerSec: width * height * fps,
      observedDecodeCostSec: null,
      concurrentCostSec: 0,
      frame: { width, height }
    });
    return Number.isFinite(speed) && speed > 0 ? speed : 0;
  }

  /**
   * How fast this machine produces ONE output, in seconds of film per second.
   *
   * The decisions of the encoding layer are made from arrivals — when would this
   * encoder reach that piece — and an arrival cannot be computed without a
   * speed. ZERO MEANS THAT NOBODY MEASURED IT, never that it is slow, and it
   * lasts until a run on this output has measured a speed with no other encoder
   * at work: the startup readings below are taken once and can fail, and a
   * reading taken beside another encoder is not a speed alone (`learnFrom`).
   * Meanwhile the plan goes by the run's own reading where it has one, and
   * otherwise puts one encoder where a viewer waits (`planWithoutSpeed`), whose
   * input holds the two pieces a reading needs (`EncodeInputs`); the start
   * forecast reads the run's readings themselves and `costAtMostOf`
   * (torrent-tv/meta#574).
   *
   * Three sources, most specific first, and every one of them measured:
   *
   * 1. what a run on THIS output has been seen doing alone. It is this machine,
   *    this material and these settings, so nothing beats it;
   * 2. the startup benchmark, for an output whose picture is re-encoded: the
   *    preset readings and the decode model, applied to this output's own pixel
   *    rate. It exists before any viewer, unless its measurement failed;
   * 3. the startup copy measurement, for an output whose picture is copied and
   *    for a soundtrack. Copying a picture neither decodes nor encodes, so
   *    neither of the above describes it. `benchmarkCopySpeed` answers null
   *    where it failed, and is not run again before the proxy is started again.
   *
   * @param {string} address - The output, as the encoding layer names it.
   * @returns {number} Seconds of film per second; zero where none of the three
   *   is known.
   */
  speedForOutput(address) {
    const outputs = this.#outputs.outputsOn(address);
    let measured = 0;
    for (const session of outputs) {
      const speed = correctForAvailability(Number(qualityStateOf(session).lastAloneSpeed), this.#host().availability);
      if (Number.isFinite(speed) && speed > measured) {
        measured = speed;
      }
    }
    if (measured > 0) {
      return measured;
    }
    for (const session of outputs) {
      if (session.spec.transcodesVideo) {
        const cost = this.#pictureCostOf(session);
        if (cost > 0) {
          return 1 / cost;
        }
        continue;
      }
      const copying = Number(this.#host().copySpeedX);
      if (Number.isFinite(copying) && copying > 0) {
        return copying;
      }
    }
    return 0;
  }

  /**
   * This host's speed for one output as measured at startup, before any run:
   * the benchmark's prediction for an output whose picture is re-encoded,
   * `copySpeedX` for one whose picture is copied. No run reading enters it, so
   * it never contains an open (open-measurement design, section 3.2); unlike
   * `speedForOutput`, whose answer is learned from runs' readings.
   *
   * An audio-only output has none: `copySpeedX` is measured on a picture and no
   * startup measurement describes audio, so zero is answered, the open of its
   * runs is not noted and the earlier estimate stands.
   *
   * @param {string} address - The output, as the encoding layer names it.
   * @returns {number} Seconds of film per second; zero where nothing was measured.
   */
  startupSpeedForOutput(address) {
    const outputs = this.#outputs.outputsOn(address);
    for (const session of outputs) {
      if (session.spec.transcodesVideo) {
        const speed = this.#benchmarkSpeedOf(session);
        if (speed > 0) {
          return speed;
        }
        continue;
      }
      if (session.spec.carries === "audio-only") {
        continue;
      }
      const copying = Number(this.#host().copySpeedX);
      if (Number.isFinite(copying) && copying > 0) {
        return copying;
      }
    }
    return 0;
  }

  /**
   * What one encoder on this output costs the machine, in seconds of work per
   * second of film, and what its file costs simply by being fetched.
   *
   * The unit the quality offer already judges every step in, so that "may one
   * more encoder run" and "may this height be offered" are the same arithmetic
   * and cannot disagree. Three kinds, priced from what each was seen doing:
   *
   * 1. a soundtrack, from its own measured speed;
   * 2. a copied picture, from its own measured speed, and otherwise from the
   *    startup copy measurement;
   * 3. a re-encoded picture, from what it did alone, and otherwise from the
   *    encode model applied to its own pixel rate.
   *
   * NULL WHEN NOTHING HAS PRICED IT, and never a guess: a soundtrack nobody has
   * measured yet contributes nothing, as it does to the offer. The caller says
   * so rather than inventing a figure.
   *
   * @param {string} address - The output, as the encoding layer names it.
   * @returns {{ costSec: number | null, fileKey: string, fileCostSec: number } | null}
   *   Null when no output of that address is here.
   */
  loadOfOutput(address) {
    const session = this.#outputs.outputsOn(address)[0] ?? null;
    if (!session) {
      return null;
    }
    return this.#loadOfSession(session);
  }

  /**
   * The price of one output for the start forecast: its price
   * (`loadOfOutput`), and where nothing has priced it the most it can be, from
   * a picture's reading beside other encoders. That reading holds the others'
   * work as well, and is used with none of it taken off: alone the encode is
   * no slower, so the forecast promises no more than was seen
   * (torrent-tv/meta#574). Only the forecast asks this. In an offer or an
   * admission the others are charged beside it, and it would refuse heights
   * the host can hold.
   *
   * @param {string} address - The output, as the encoding layer names it.
   * @returns {number | null} Seconds of work per second of film; null where no run has measured it either.
   */
  costAtMostOf(address) {
    const priced = this.loadOfOutput(address)?.costSec ?? null;
    if (priced !== null) return priced;
    const shared = this.#outputs.outputsOn(address).map(session => Number(qualityStateOf(session).lastSharedSpeed))
      .filter(speed => Number.isFinite(speed) && speed > 0);
    return shared.length > 0 ? 1 / Math.min(...shared) : null;
  }

  /**
   * What a not-yet-opened output would cost, priced by the same readings and
   * rules as an output already in the catalogue. This lets the machine-wide
   * admission answer before the format is committed, so AUTO can select a
   * lower rung that the whole host can sustain.
   *
   * @param {object} spec
   * @param {object} file
   * @returns {{ costSec: number | null, fileKey: string, fileCostSec: number } | null}
   */
  loadForCandidate(spec, file) {
    if (!spec || !file) {
      return null;
    }
    const encode = spec.video?.encode ?? null;
    const candidate = {
      spec,
      file,
      output: {
        encodeWidth: Number(encode?.width) || 0,
        encodeHeight: Number(encode?.height) || 0,
        outputFps: Number(encode?.fps) || TRANSCODE_FPS
      }
    };
    return this.#loadOfSession(candidate);
  }

  #loadOfSession(session) {
    const fileKey = session.file?.key ?? "";
    const fileCost = Number(this.#torrentCostSecFor(session));
    const fileCostSec = Number.isFinite(fileCost) && fileCost > 0 ? fileCost : 0;
    const measured = Number(qualityStateOf(session).lastAloneSpeed);
    if (Number.isFinite(measured) && measured > 0) {
      return { costSec: 1 / measured, fileKey, fileCostSec };
    }
    if (session.spec.carries === "audio-only") {
      const audio = this.#audioCost.get(EncodeCost.audioKeyOf(session));
      const initial = audioReadingFor(this.#host().audioCalibration, {
        ...this.#host().audioDescriptionOf?.(session),
        codec: this.#host().audioDescriptionOf?.(session)?.codec ?? session.file.media?.audioCodec,
        transcode: session.spec.audio?.transcode === true
      });
      const initialSpeed = initial?.speed;
      return { costSec: audio && audio.costSec > 0 ? audio.costSec :
        initialSpeed > 0 ? 1 / initialSpeed : null, fileKey, fileCostSec };
    }
    if (!session.spec.transcodesVideo) {
      const copy = this.#copyCost.get(session.file.key);
      if (copy && copy.costSec > 0) {
        return { costSec: copy.costSec, fileKey, fileCostSec };
      }
      const copying = Number(this.#host().copySpeedX);
      return { costSec: Number.isFinite(copying) && copying > 0 ? 1 / copying : null, fileKey, fileCostSec };
    }
    const picture = this.#pictureCostOf(session);
    return { costSec: picture > 0 ? picture : null, fileKey, fileCostSec };
  }

  /** A prediction for this operation, using its measured cost and actual contention. */
  projectedSpeedOf(session) {
    const load = this.#loadOfSession(session);
    const others = Math.max(0, this.#runningEncoders() - this.#runsFor(session).length);
    const { penalty } = contentionPenalty(others, this.#host().contentionPenalties);
    return load.costSec > 0 ? correctForAvailability(1 / (load.costSec * penalty),
      this.#host().availability) : null;
  }

  /**
   * What everything OTHER than this session is costing right now, or null when
   * any of it is unpriced.
   *
   * Used to recover a soundtrack's own share from a reading taken beside the
   * picture — the only kind of reading a rendition ever gives, since it runs
   * exactly as long as the picture does. Refusing to answer when something
   * running has no price is the point: unpriced work would otherwise be
   * attributed to the soundtrack, and an overpriced soundtrack refuses quality
   * steps the host could actually hold.
   *
   * @param {HlsSession} session
   * @returns {number | null}
   */
  pricedConcurrentCost(session) {
    let cost = 0;
    for (const member of this.#outputs.familyOf(session)) {
      if (member === session || !processCanBeSignalled(this.#stateFor(member))) {
        continue;
      }
      if (member.spec.carries === "audio-only") {
        const audio = this.#audioCost.get(EncodeCost.audioKeyOf(member));
        if (!audio || !(audio.costSec > 0)) {
          return null;
        }
        cost += audio.costSec;
        continue;
      }
      if (!member.spec.transcodesVideo) {
        const copy = this.#copyCost.get(member.file.key);
        if (!copy || !(copy.costSec > 0)) {
          return null;
        }
        cost += copy.costSec;
        continue;
      }
      const picture = this.#pictureCostOf(member);
      if (!(picture > 0)) {
        return null;
      }
      cost += picture;
    }
    // Encoders outside this family are counted by number only — there is no
    // price to look up for another film's session — so a reading taken while
    // one is running cannot be attributed either.
    return this.#runningEncoders() > this.#outputs.familyOf(session).filter(
      (member) => processCanBeSignalled(this.#stateFor(member))
    ).length
      ? null
      : cost;
  }

  /**
   * What each height of this family is costing RIGHT NOW, for the heights an
   * encoder is actually running at.
   *
   * Exists so a height can be judged against what the machine spends on
   * everything else — a step being warmed is running while it is judged, and
   * charged its own cost it refuses itself.
   *
   * @param {HlsSession} session
   * @returns {Map<number, number>}
   */
  runningCostByHeight(session) {
    /** @type {Map<number, number>} */
    const byHeight = new Map();
    for (const member of this.#outputs.familyOf(session)) {
      if (member.spec.carries === "audio-only" || !member.spec.transcodesVideo) {
        continue;
      }
      if (!processCanBeSignalled(this.#stateFor(member))) {
        continue;
      }
      const height = this.#outputs.variantHeightOf(member);
      if (height > 0) {
        byHeight.set(height, (byHeight.get(height) ?? 0) + this.#pictureCostOf(member));
      }
    }
    return byHeight;
  }

  /**
   * Seconds of work per second of video this family is ALREADY committed to,
   * beside any rung being considered.
   *
   * Every encoder of the family that is actually running: the picture, whether
   * it is copied or re-encoded, and each audio rendition. The rung the viewer
   * is watching and the source's own copied height are never withdrawn by the
   * caller, so charging for the encoder that serves them cannot strand anyone —
   * what it does is stop the NEXT rung being offered as though the machine were
   * idle, which is what the field disproved on 2026-08-15.
   *
   * Anything whose cost is neither measured nor derivable contributes nothing.
   * A guess here would refuse rungs on arithmetic nobody performed.
   *
   * @param {HlsSession} session
   * @returns {number}
   */
  committedCostOf(session) {
    let cost = 0;
    for (const member of this.#outputs.familyOf(session)) {
      // Only what still HAS an encoder. A quality step the viewer left keeps
      // its session and its segments but not a process, and it produces nothing
      // for anybody — charging the machine for it would refuse steps on work
      // nobody is doing.
      //
      // A SUSPENDED encoder is charged, deliberately, and this is not the same
      // question. The unit here is seconds of work per second of VIDEO, not per
      // second of wall clock: a copy running at 8x costs 0.125 s/s whether it
      // is producing right now or parked by the look-ahead cap, because over an
      // hour of watching it still produces an hour of video. Suspension is how
      // that cost is spread, not a discount on it — and pricing a parked
      // encoder at zero would offer a step on the strength of a pause that ends
      // the moment the viewer catches up.
      if (!processCanBeSignalled(this.#stateFor(member))) {
        continue;
      }
      if (member.spec.carries === "audio-only") {
        // A soundtrack encoder, priced from its own measured speed. Nothing is
        // charged for a track nobody has measured: a guess here refuses rungs
        // on arithmetic no one performed.
        const audio = this.#audioCost.get(EncodeCost.audioKeyOf(member));
        cost += audio && audio.costSec > 0 ? audio.costSec : 0;
        continue;
      }
      if (!member.spec.transcodesVideo) {
        const observed = this.#copyCost.get(member.file.key);
        cost += observed && observed.costSec > 0 ? observed.costSec : 0;
        continue;
      }
      // A picture being RE-ENCODED beside the rung being judged — the warm-up
      // that makes a quality switch seamless is two encoders by design, and
      // that overlap is exactly where the field measured 0.504x on a rung
      // predicted at 1.58x (2026-08-15). Priced by what it has been SEEN doing
      // when it had the machine to itself, and otherwise by the same model that
      // judges every rung — which is a prediction, not a guess.
      cost += this.#pictureCostOf(member);
    }
    // And what the FILE costs simply by being fetched and delivered while it is
    // watched: a viewer consumes it at its own byte rate, and every one of
    // those bytes is downloaded, verified and pushed by this process. Priced
    // per megabyte from readings taken while nothing was encoding, so the two
    // measurements do not contain each other.
    cost += this.#torrentCostSecFor(session);
    return cost;
  }

  /**
   * The speed each rung of this family was last seen running at, when it was
   * running alone.
   *
   * A rung that has been watched failing is refused on that evidence; a rung
   * nobody has run says nothing about itself and is judged by the startup
   * measurement like any other.
   *
   * @param {HlsSession} base
   * @returns {Map<number, number>}
   */
  measuredRungSpeeds(base) {
    /** @type {Map<number, number>} */
    const speeds = new Map();
    for (const session of this.#outputs.familyOf(base)) {
      const speed = correctForAvailability(qualityStateOf(session).lastAloneSpeed, this.#host().availability);
      if (!session.spec.transcodesVideo || !Number.isFinite(speed)) {
        continue;
      }
      const height = this.#outputs.variantHeightOf(session);
      if (height > 0) {
        speeds.set(height, speed);
      }
    }
    return speeds;
  }

  /**
   * Drop the rungs this host cannot hold at realtime.
   *
   * Every rung below the source height is a full re-encode — decode the whole
   * source, encode a smaller picture — and on a weak host that is dearer than
   * the copy it replaces. Measured 2026-08-14: 1080p was copied at 7.8-8.9x
   * while the offered 240p rung ran at 0.388-0.947x, its first segment took
   * 30 s and later ones were held 22 s, so choosing a LOWER quality is what
   * broke playback. A rung that cannot be produced faster than it is watched
   * must not be offered at all.
   *
   * The session's OWN height always stays: an encoder is already producing it,
   * and removing it would point the player at a rung nobody is encoding.
   *
   * @param {{ heights: number[], ownHeight: number, sourceWidth: number, sourceHeight: number, fps: number, source: { megapixelsPerSecond: number, megabitsPerSecond: number } | null, transcodeVideo: boolean }} params
   * @returns {number[]}
   */
  sustainableHeights({
    heights,
    ownHeight,
    // Every height a viewer has on screen, not one: two viewers of one picture
    // can be on two rungs, and a rung is never withdrawn while somebody is
    // watching it — their next segment would 404 on a stream that is playing.
    playingHeights = new Set(),
    sourceWidth,
    sourceHeight,
    fps,
    source,
    transcodeVideo,
    observedDecodeCostSec = null,
    concurrentCostSec = 0,
    runningCostByHeight = null,
    measuredHeights = null,
    requiredSpeed = null
  }) {
    // What this file's own supply demands, measured by its reader — and
    // realtime while it has not been measured. Read once here so the line that
    // reports a refusal names the figure it refused against.
    const bar = speedBar(requiredSpeed);
    const benchmark = this.#host().benchmark;
    // CALIBRATED WITH NOTHING QUALIFIED is not the same as not calibrated at
    // all (roadmap item 97, step 14): with no mode of this encoder shown to
    // work, nothing re-encoded is offered.
    const nothingQualified = Array.isArray(benchmark) && benchmark.length === 0;
    if (!Array.isArray(benchmark) || benchmark.length === 0 || sourceHeight <= 0 || sourceWidth <= 0) {
      // Nothing to predict WITH, so nothing is predicted. What has been SEEN
      // still counts: a rung measured running below realtime is withdrawn here
      // too, because the evidence for it does not come from the benchmark. This
      // return used to hand back every height including one measured at 0.4x —
      // found by a check written when this moved out of the session manager,
      // 2026-09-05.
      // The rung on screen is not exempt, for the same reason it is not exempt
      // below: keeping one measured at 0.007x stalls the viewer with no path to
      // a faster rung, which is what the field showed on 2026-08-31.
      //
      // What nothing has priced is not offered either (roadmap item 97, step
      // 14): with no mode of this encoder qualified at startup, only a height
      // that needs no encoder — the copied source — or one an encoder is
      // already seen holding stays.
      return heights.filter((height) => {
        const measured = measuredHeights?.get(height) ?? null;
        if (measured !== null) {
          return measured >= 1;
        }
        return !nothingQualified || (!transcodeVideo && (height === sourceHeight || height === ownHeight));
      });
    }
    /** @type {number[]} */
    const kept = [];
    /** @type {string[]} */
    const dropped = [];
    for (const height of heights) {
      // A rung this session has actually been seen running below realtime is
      // withdrawn on that evidence, whatever the prediction says. This is the
      // one thing a live reading is authority on: itself. It is asked before
      // any exemption so a rung measured failing while on screen does not stay
      // offered because it was on screen when measured — otherwise a step
      // would ask for the one rung this machine has been measured failing at,
      // then fail again, then step down, for ever. A copied source height
      // cannot reach this: `#measuredRungSpeeds` records only sessions that
      // re-encode, so a copy has no reading to be withdrawn on, which is right
      // — it costs no encoder.
      const measured = measuredHeights?.get(height) ?? null;
      if (measured !== null && measured < 1) {
        // Even the rung on screen is withdrawn on measured failure: keeping it
        // would 404 the next segment, but keeping a rung measured at 0.007x
        // (field 2026-08-31, 4K HEVC on CM4) stalls the viewer for minutes with
        // 0.04s buffered and no way to downgrade because every other rung is
        // also dropped. Withdrawing it lets the offer become empty, which the
        // caller turns into an error the viewer can act on (try another proxy
        // or a lower source) instead of an endless spinner.
        dropped.push(`${height}p=${measured.toFixed(2)}x measured`);
        continue;
      }
      // The rung ON SCREEN is kept only when it has not been measured failing
      // above. Keeping a rung measured at 0.007x would stall the viewer with
      // no path to a faster rung, which is what the field showed.
      if (playingHeights.has(height)) {
        kept.push(height);
        continue;
      }
      // The height an encoder is ALREADY producing, and the source's own height
      // when the FAMILY serves it by copy — neither has to be predicted,
      // because it is happening. A copied rung costs no encoder at all, so no
      // measurement of this host can ever be a reason to withdraw it, and the
      // whole point of it is that it is where a viewer on a rung the machine
      // cannot hold goes back to. `transcodeVideo` here is the base's, not the
      // asking session's: a 240p rung re-encodes, and reading its own flag is
      // what withdrew a copied 1080p in the field on 2026-08-15.
      //
      // A source height that would have to be RE-ENCODED is a prediction like
      // any other: on a session whose budget stepped down to 480p, the source's
      // 1080p is neither copied nor being produced, and keeping it unpriced
      // would offer exactly the kind of rung this refuses. Likewise, a rung
      // this session is already producing at 0.007x (field 2026-08-31, 4K HEVC
      // on CM4, 0.1x at 23:45 and 0.007x at 06:57) is not sustainable just
      // because it is running — keeping it offered no path to a faster rung
      // and left the viewer at 0.04s buffered with no downgrade.
      if (
        (height === ownHeight && !transcodeVideo) ||
        (height === sourceHeight && !transcodeVideo)
      ) {
        kept.push(height);
        continue;
      }
      const width = Math.round(((sourceWidth / sourceHeight) * height) / 2) * 2;
      // What the machine is spending on everything EXCEPT this height. A step
      // being warmed for a switch is already running while it is judged, so its
      // own cost is inside the committed total — and charged against itself it
      // is counted twice. Measured against the field figures of 2026-08-15
      // that is 1.83x against 1.03x: below the margin, so the step the viewer
      // had just asked for was dropped from the offer by the act of warming it,
      // and its next segment answered 404 on a stream that was playing.
      const concurrentBesideThis = Math.max(
        0,
        concurrentCostSec - (runningCostByHeight?.get(height) ?? 0)
      );
      const onThisMachine = this.#speedOnThisMachine({
        benchmark,
        source,
        width,
        height,
        fps,
        observedDecodeCostSec,
        concurrentCostSec: concurrentBesideThis
      });
      if (onThisMachine !== null && onThisMachine >= bar) {
        kept.push(height);
        continue;
      }
      dropped.push(`${height}p=${onThisMachine === null ? "n/a" : `${onThisMachine.toFixed(2)}x`}`);
    }
    // Written when the ANSWER changes, not when the answer is recomputed. This
    // is asked on the path that serves every playlist, init and segment, and
    // the figures behind it move every five seconds — so an unconditional line
    // here is roughly seven hundred identical lines an hour into a forwarder
    // that holds five hundred, which buries whatever is worth reading.
    if (dropped.length > 0) {
      const line =
        `transcode: not offering ${dropped.join(" ")} — below ${bar.toFixed(2)}x ` +
        (Number.isFinite(requiredSpeed) && requiredSpeed > 1
          ? "(the speed this file's own interruptions demand) "
          : "(realtime, this file's supply not measured yet) ") +
        // Said with the figures, because a step refused on a busy machine and
        // one refused on an idle machine are different facts about the host.
        (this.#host().availability?.known
          ? `on a machine with ${Math.round(this.#host().availability.share * 100)}% to spare `
          : "") +
        `(offering ${kept.map((height) => `${height}p`).join(" ")})`;
      if (line !== this.#lastOfferLine) {
        this.#lastOfferLine = line;
        logger.info(line);
      }
    } else {
      this.#lastOfferLine = "";
    }
    return kept;
  }

  /**
   * Take one reading off an encoder that is running, and file it as the price of
   * whatever that encoder is doing.
   *
   * Separate from the realtime budget, which asks a different question — should
   * the quality step down — and answers it only where it CAN step down. Most of
   * what is worth measuring is excluded by that: a rung at the foot of its
   * ladder, a step whose ladder is one rung long, a picture that is copied.
   * Measuring has no such preconditions.
   *
   * The reading is the run's own (`EncodeRun.speedReading`), told once, when
   * the run has measured it: film made from the previous closed piece (an audio-only run's first piece:
   * from the run's start, with the run's open taken off) over the
   * run's own working time (`RunClock`), so neither the time it was stopped
   * nor the time its input waited for the swarm enters it.
   *
   * @param {HlsSession} session
   * @param {import("../EncodeRun.js").EncodeRun} run - The run that measured it.
   * @returns {Promise<void>}
   */
  async learnFrom(session, run) {
    if (!session) {
      return;
    }
    if (
      this.#stateFor(session) === ENCODE_RUN_STATE.ENDED_FAILED ||
      liveRunsOf(this.#runsFor(session)).length === 0 ||
      this.#stateFor(session) === ENCODE_RUN_STATE.SUSPENDED
    ) {
      return;
    }
    const speed = run?.speedReading?.speed ?? null;
    if (speed === null) {
      return;
    }
    // What this would have done alone on a quiet machine: the reading divided
    // by what the machine left encoders while it was taken, the unit every
    // price here is in. A prediction multiplies it by what is left NOW, so the
    // proxy's own draw at the reading is not taken off a second time
    // (torrent-tv/meta#178). A machine that left encoders nothing says nothing
    // about that.
    const left = leftForEncoders(this.#host().availability);
    if (!(left > 0)) {
      return;
    }
    const quietSpeed = speed / left;
    const state = qualityStateOf(session);
    const kind = costKindForSession(session);
    // A reading taken beside another encoder contains that other encoder's
    // work, and the budget ADDS the same work again when it predicts — so filed
    // as it stands the price is counted twice and grows with every reading.
    // Measured 2026-08-15 in the field: copying, whose truth is 7.9x, was
    // learned as 2.03x, and decoding, whose clips say 2.6x, as 0.87x. Every
    // step was then refused, the offer collapsed to the one copied height, and
    // the viewer lost the quality menu altogether.
    //
    // For a picture the answer is to wait for a moment alone, which comes often
    // enough. For a SOUNDTRACK it never comes: a rendition runs for exactly as
    // long as the picture it accompanies, so "alone" is a state it is never in,
    // and the price stayed unmeasured for ever — the hole this was meant to
    // close. Its share is instead recovered by subtracting what the machine is
    // already known to be spending, which is the same arithmetic that recovers
    // this source's decoding from a running encoder, and it is only done when
    // every other running encode HAS a price. Otherwise the unpriced work would
    // land in the soundtrack's account and refuse steps on it.
    let othersCostSec = 0;
    // The contention the reading was taken under: penalty 1 alone, by the rule
    // of `contention.js`.
    let penalty = 1;
    const running = this.#runningEncoders();
    if (running > 1) {
      if (kind !== "audio") {
        // No price of its own, so no offer is judged by it. The start forecast
        // still reads it as the least this encode does (`costAtMostOf`).
        state.lastSharedSpeed = quietSpeed;
        return;
      }
      const others = this.pricedConcurrentCost(session);
      if (others === null) {
        return; // something running has no price; nothing can be attributed
      }
      othersCostSec = others;
      ({ penalty } = contentionPenalty(running - 1, this.#host().contentionPenalties));
    }
    // What this encode did with the machine to itself — the one figure a live
    // reading is authority on, and what withdraws a quality step that has been
    // seen failing without letting it speak for steps nobody has run, judged
    // at what the machine leaves encoders now. The time the input waited for
    // the swarm is not in it, so a starved run no longer reads as a slow
    // machine. Only a reading taken alone is a speed alone: filed from a
    // soundtrack read beside the picture, `#loadOfSession` returned the shared
    // reading before the soundtrack's own price, and a forecast that shares
    // the machine charged the contention twice (torrent-tv/meta#257).
    if (running <= 1) state.lastAloneSpeed = quietSpeed;
    // What the offer predicted for this very step, against what it then did
    // with the machine to itself. The prediction is corrected for the share of
    // the machine that was free at the time, so this ratio is the error that
    // remains AFTER that correction — which is the only way to tell whether a
    // stage of roadmap item 3 moved anything. Written when it changes by more
    // than a tenth, so a steady step says it once rather than every five
    // seconds.
    if (Number.isFinite(state.predictedSpeedWhenOffered) && state.predictedSpeedWhenOffered > 0) {
      const ratio = speed / state.predictedSpeedWhenOffered;
      const lastSaid = state.lastPredictionRatio;
      if (!Number.isFinite(lastSaid) || Math.abs(ratio - lastSaid) > 0.1) {
        state.lastPredictionRatio = ratio;
        logger.info(
          `prediction ${session.id.slice(0, 8)} ${session.output.encodeHeight || "source"}p ` +
          `"${state.predictedMode}": predicted ${state.predictedSpeedWhenOffered.toFixed(2)}x, measured ${speed.toFixed(2)}x ` +
          `(ratio ${ratio.toFixed(2)}; 1.00 would mean the arithmetic describes this machine)` +
          (Number.isFinite(state.offeredSpeedAtCheapestMode)
            ? `; offered on ${state.offeredSpeedAtCheapestMode.toFixed(2)}x at the cheapest mode`
            : "")
        );
      }
    }
    if (kind === "audio") {
      // What is left after the work that was already accounted for. `null` when
      // the subtraction leaves nothing positive, which means the reading says
      // less than the noise in it. The penalty the reading was taken under is
      // taken off first: the budget multiplies the sum of the costs by it, so
      // left in, a later prediction beside the same encoders would pay it twice
      // (`#speedOnThisMachine`, torrent-tv/meta#257).
      const ownCostSec = 1 / (quietSpeed * penalty) - othersCostSec;
      if (!(ownCostSec > 0) || !Number.isFinite(ownCostSec)) {
        return;
      }
      await this.#learnAudioCost(session, 1 / ownCostSec);
      return;
    }
    if (kind === "decode") {
      this.#learnDecodeCost(session, quietSpeed);
      return;
    }
    await this.#learnCopyCost(session, quietSpeed);
  }

  async #learnCopyCost(session, speed) {
    const costSec = 1 / speed;
    if (!(costSec > 0) || !Number.isFinite(costSec)) {
      return;
    }
    const key = session.file.key;
    const known = this.#copyCost.get(key);
    const readings = [...(known?.readings ?? []), costSec].slice(-READINGS_KEPT);
    const median = medianOf(readings);
    if (!movedBeyondScatter(known?.costSec ?? null, median, readings)) {
      this.#copyCost.set(key, { ...known, readings });
      return;
    }
    this.#copyCost.set(key, { costSec: median, readings, version: (known?.version ?? 0) + 1 });
    logger.info(
      `transcode: ${session.file.name} copies at ${(1 / median).toFixed(2)}x on this host ` +
        `(median of ${readings.length}, latest ${speed.toFixed(2)}x)`
    );
  }

  async #learnAudioCost(session, speed) {
    const costSec = 1 / speed;
    if (!(costSec > 0) || !Number.isFinite(costSec)) {
      return;
    }
    const key = EncodeCost.audioKeyOf(session);
    const known = this.#audioCost.get(key);
    const readings = [...(known?.readings ?? []), costSec].slice(-READINGS_KEPT);
    const median = medianOf(readings);
    if (!movedBeyondScatter(known?.costSec ?? null, median, readings)) {
      this.#audioCost.set(key, { ...known, readings });
      return;
    }
    this.#audioCost.set(key, { costSec: median, readings, version: (known?.version ?? 0) + 1 });
    logger.info(
      `transcode: ${session.file.name} encodes audio track ${session.spec.audioSourceTrackIndex} at ` +
        `${(1 / median).toFixed(2)}x on this host (median of ${readings.length}, latest ${speed.toFixed(2)}x)`
    );
  }

  #learnDecodeCost(session, speed) {
    if (!(speed > 0)) {
      return;
    }
    if (!session.spec.transcodesVideo) {
      // Nothing to learn about decoding here, and nothing else either: the
      // caller routes a copy to #learnCopyCost and a rendition to
      // #learnAudioCost before this is ever reached. Routing them from here as
      // well put both calls behind a guard the caller had already made
      // (`transcodeVideo === true`), so neither could run.
      return;
    }
    if (this.#host().encoderKind !== "software") {
      return; // the benchmark that prices the encode half is libx264 only
    }
    const benchmark = this.#host().benchmark;
    if (!Array.isArray(benchmark) || benchmark.length === 0) {
      return;
    }
    const entry = benchmark.find((item) => item.preset === session.output.softwarePreset);
    const height = Number(session.output.encodeHeight) || 0;
    const width = Number(session.output.encodeWidth) || 0;
    const fps = Number(session.output.outputFps) || TRANSCODE_FPS;
    if (!entry || height <= 0 || width <= 0) {
      return;
    }
    // The preset's throughput AT THIS SIZE, as the startup calibration read it.
    const pixelsPerSec = throughputAt(entry, { width, height });
    if (!(pixelsPerSec > 0)) {
      return;
    }
    const encodeCostSec = (width * height * fps) / pixelsPerSec;
    const decodeCostSec = 1 / speed - encodeCostSec;
    if (!(decodeCostSec > 0)) {
      // The encode half already accounts for everything measured. Nothing is
      // left to attribute to decoding, and a zero or negative cost would say
      // decoding is free, which is a claim this reading cannot support.
      return;
    }
    const key = session.file.key;
    const known = this.#decodeCost.get(key);
    const readings = [...(known?.readings ?? []), decodeCostSec].slice(-READINGS_KEPT);
    const costSec = medianOf(readings);
    if (!movedBeyondScatter(known?.costSec ?? null, costSec, readings)) {
      // The same answer as before, by the readings' own scatter. Storing it
      // would bump the version and make every session recompute its offer,
      // which is asked for on the path that serves every playlist, init and
      // segment.
      this.#decodeCost.set(key, { ...known, readings });
      return;
    }
    this.#decodeCost.set(key, { costSec, readings, version: (known?.version ?? 0) + 1 });
    logger.info(
      `transcode: ${session.file.name} decodes at ${(1 / costSec).toFixed(2)}x on this host ` +
        `(median of ${readings.length}, latest ${(1 / decodeCostSec).toFixed(2)}x from ${height}p ` +
        `at ${speed.toFixed(2)}x, preset ${session.output.softwarePreset})`
    );
  }

  /**
   * The newest processing speed measured by a run of this output, with the
   * time it was measured. Read from the runs, which own it; the measurement
   * time lets the playback model project the observed trend without imposing
   * a separate freshness window.
   *
   * @param {HlsSession} session
   * @returns {{ speed: number, at: number } | null}
   */
  latestSpeedReadingOf(session) {
    let newest = null;
    for (const run of this.#runsFor(session)) {
      const reading = run?.speedReading ?? null;
      if (reading !== null && (newest === null || reading.at > newest.at)) {
        newest = reading;
      }
    }
    return newest;
  }

  /**
   * Realtime budget (software encoder only): choose the output resolution AND
   * libx264 preset this host can encode faster than realtime, from the startup
   * benchmark. The ceiling is the client-requested box capped to the source
   * (never upscaled); the budget picks the highest resolution rung at or below
   * that ceiling that clears realtime × margin, then the best preset at that
   * resolution. On a weak host this downscales below the client target instead
   * of dropping into sub-realtime playback. Returns null when not applicable
   * (no video transcode, hardware encoder, or missing benchmark/source size) —
   * the encode then keeps the ceiling resolution and the default preset.
   *
   * EACH MODE IS PRICED WITH ITS RUN'S OPEN (`effective-speed.js`): a run
   * opens its input before it encodes the stretch it is given, so a mode that
   * encodes just above realtime falls below it over a short stretch. Priced on
   * encoding alone, `fast` was chosen on Home Assistant at 1.03x and its runs
   * of one piece took 5.9-7.5 s for 4 s of film (r41, torrent-tv/meta#178).
   * `run` names the output's file rate and piece length; without it each mode
   * is priced on encoding alone.
   *
   * @param {{ transcodeVideo: boolean, targetWidth: number, targetHeight: number, sourceWidth: number | null, sourceHeight: number | null, outputFps: number, source?: { megapixelsPerSecond: number, megabitsPerSecond: number } | null, missingDecode?: string[], run?: { sourceBytesPerSecond: number | null, segmentSeconds: number } | null }} params
   * @returns {{ width: number, height: number, preset: string } | null}
   */
  chooseEncodeBudget({
    transcodeVideo,
    targetWidth,
    targetHeight,
    sourceWidth,
    sourceHeight,
    outputFps,
    source = null,
    missingDecode = [],
    requiredSpeed = null,
    observedDecodeCostSec = null,
    run = null
  }) {
    if (!transcodeVideo || this.#host().encoderKind !== "software" || !this.#host().benchmark) {
      return null;
    }
    const ceiling = computeOutputDimensions(targetWidth, targetHeight, sourceWidth, sourceHeight);
    if (!ceiling) {
      return null;
    }
    const concurrentCostSec = this.#committedMachineCostSec();
    // THE FILE'S OWN DECODE COST, where its encoder has already been read: the
    // opening had it and the choice priced decoding from the startup model
    // instead (review of r28, torrent-tv/meta#178).
    const decodeCostSec = Number.isFinite(observedDecodeCostSec) && observedDecodeCostSec > 0 ? observedDecodeCostSec : null;
    // The output does not exist yet: its open is the host's (`RunCosts.openOf`).
    const shape = run ? this.#runShapeFor({ outputKey: null, ...run }) : null;
    /** Every size and preset the choice priced, with the speed it was priced at. */
    const considered = [];
    const speedForPreset = (benchmark, frame, outputPixelsPerSec) => {
      const processing = concurrentCostSec === null ? null : this.#speedOnThisMachine({
        benchmark,
        source,
        width: frame.width,
        height: frame.height,
        fps: outputPixelsPerSec / (frame.width * frame.height),
        observedDecodeCostSec: decodeCostSec,
        concurrentCostSec
      });
      const speed = shape ? effectiveSpeed({ processingSpeed: processing, ...shape }) : processing;
      considered.push({ preset: benchmark[0]?.preset, width: frame.width, height: frame.height, speed, processing });
      return speed;
    };
    const choice = chooseSoftwareEncodeSettings(
      this.#host().benchmark,
      { width: ceiling.w, height: ceiling.h },
      outputFps,
      { decodeModel: this.#host().decodeModel, source, requiredSpeed, speedForPreset, observedDecodeCostSec: decodeCostSec }
    );
    // WHAT THE CHOICE WAS MADE FROM, said once per choice: three runs of one
    // file on one host opened at three presets and nothing said why (r25, r26,
    // r28, torrent-tv/meta#178).
    if (choice) {
      const availability = this.#host().availability;
      const priced = considered.map(({ preset, width, height, speed, processing }) =>
        `${width}x${height} ${preset}=${Number.isFinite(speed) ? `${speed.toFixed(2)}x` : "unpriced"}` +
        (shape && Number.isFinite(processing) ? ` (${processing.toFixed(2)}x encoding)` : "")).join(", ");
      const opened = shape ? `each run opening in ${shape.openSeconds.toFixed(2)}s for ${shape.filmSeconds.toFixed(1)}s of film; ` : "";
      // How decoding was priced, or why it was not: the line says so instead of
      // naming a model that priced nothing (torrent-tv/meta#520).
      const unpriced = decodeCostSec === null ? unpricedDecodeReason({ decodeModel: this.#host().decodeModel, source, missingDecode }) : null;
      const decoding = decodeCostSec !== null ? `${decodeCostSec.toFixed(4)} s per second, measured on this file`
        : unpriced !== null ? `unpriced: ${unpriced}`
          : `priced from the startup model at ${source.megapixelsPerSecond.toFixed(2)} Mpx/s and ${source.megabitsPerSecond.toFixed(2)} Mbit/s` +
            // The codec's name can be an AVI's own four bytes.
            `; decode family ${pricedFamilyOf(this.#host().decodeModel, source)} for ` +
            `${source.codec ? escapeLogLine(source.codec) : "unnamed codec"}${source.bitDepth ? ` ${source.bitDepth}-bit` : ""}`;
      logger.info(`encode choice: ${choice.width}x${choice.height}@${Number(outputFps).toFixed(3)} ${choice.preset} against ${choice.bar.toFixed(2)}x; ` +
        `priced ${priced}; ${opened}decoding ${decoding}; ` +
        `machine ${availability?.known ? `${Math.round(availability.share * 100)}% to spare` : "share unknown"}; ` +
        `committed work ${concurrentCostSec === null ? "unmeasured" : `${concurrentCostSec.toFixed(3)} s per second`}`);
    }
    return choice;
  }
}

/**
 * The startup measurement of the mode an output is encoded in.
 *
 * A mode is filed under its setting, or under the encoder's own name where the
 * encoder has one setting (`calibration.js`), so an output that names no setting
 * is matched to the one mode there is. Null when the output's setting was not
 * measured: its prediction is then unknown rather than borrowed from another
 * mode.
 *
 * @param {Array<{ preset: string }>} benchmark
 * @param {string | null | undefined} preset
 * @returns {{ preset: string } | null}
 */
export function modeEntryFor(benchmark, preset) {
  if (typeof preset === "string" && preset.length > 0) {
    return benchmark.find((entry) => entry.preset === preset) ?? null;
  }
  return benchmark.length === 1 ? benchmark[0] : null;
}
