/**
 * @file How many encoders run on this proxy, on which outputs, and over which
 * stretches.
 *
 * The application layer over `encode/`. It holds four things and owns none of
 * their rules:
 *
 * 1. what viewers want (`SegmentDemand`), stated once each and read as a union;
 * 2. what has been made and what is being made, one `CoverageMap` per output;
 * 3. the encoders that are running (`EncodeRun`), each over a stretch;
 * 4. a tally of how every run ended, which is what makes "abnormal endings do
 *    not happen" a number rather than an impression.
 *
 * The decision itself is `EncodePlan.planEncoders`, from numbers alone. This
 * carries it out, and everything it cannot know is injected: how many encoders
 * this machine can afford, how a run is built for a given stretch, and which
 * segments already exist.
 *
 * **No viewer reaches the decision.** A viewer states a window and is forgotten
 * as a name; what the plan sees is a union of windows. That is the rule the
 * layer exists for, stated by the user 2026-09-04: requests come from any
 * viewers in any number, encoders are managed to suit them, and viewers get the
 * result when it is ready.
 */

import { CoverageMap } from "./CoverageMap.js";
import { deadlineReaderFor, firstUnmetWant, planEncoders } from "./EncodePlan.js";
import { PauseRule } from "./PauseRule.js";
import { ENCODER_FAILED, endOfRun } from "./EncodeRun.js";
import { ENCODE_EXIT } from "./encode-exit.js";
import { affordableRuns } from "./run-budget.js";
import { RunCosts } from "./run-costs.js";
import { contentionPenalty } from "./contention.js";
import { SegmentDemand } from "./SegmentDemand.js";
import { hasEnded, runStateOf } from "./encode-run-state.js";

/**
 * Which of two bands of the map is wanted sooner: what is needed before
 * playback can continue first, then the higher priority.
 *
 * Everything needed before playback can continue is ONE band, whatever its
 * priority: two viewers each short of their own minimum share the machine, and
 * neither is stopped for the other. Priority orders only what can wait.
 *
 * @param {{ urgent: boolean, priority: number }} left
 * @param {{ urgent: boolean, priority: number }} right
 * @returns {number} Negative when `left` is more urgent, zero when equal.
 */
export function compareUrgency(left, right) {
  const urgent = Number(right.urgent === true) - Number(left.urgent === true);
  if (urgent !== 0 || left.urgent === true) return urgent;
  return right.priority - left.priority;
}

/**
 * @typedef {Object} SegmentCoverage
 * @property {(address: string) => number[]} provenNumbers
 * @property {(address: string, index: number) => void} announce
 * @property {(address: string) => number} filesHeld
 * @property {(address: string, startedAt: number) => number} clearUpAfter
 */

/**
 * How long nothing is placed on an output whose input has just gone, and the
 * ceiling that doubling reaches.
 *
 * Both are chosen, and are named here as chosen rather than dressed as
 * measurements: what they bound is not how long the data takes to come back —
 * that is the swarm's business and nobody here can know it — but how often it
 * is worth asking. They replace the same two figures, with the same values,
 * that lived in the session manager and governed only the dead run's own retry
 * while the plan placed fresh runs beside it every half second.
 */
const INPUT_QUIET_BASE_MS = 2_000;
const INPUT_QUIET_MAX_MS = 15_000;
const START_FAST_FAIL_MS = 2_000;
const MAX_FAILED_STARTS = 3;

export class EncodeOrchestrator {
  /** Derived priority maps. Discardable and rebuilt from viewer state. */
  #demand = new SegmentDemand();
  /** @type {(address: string) => string} */
  #describeWaits = () => "";

  /** Output address to what has been made of it. @type {Map<string, CoverageMap>} */
  #coverage = new Map();

  /** @type {SegmentCoverage | null} */
  #segmentCoverage = null;

  /** Output address to the runs on it. @type {Map<string, import("../encode/EncodeRun.js").EncodeRun[]>} */
  #runs = new Map();
  /**
   * What each run's plan was made from, by the run, so a stop can say whether
   * the plan's inputs changed since (torrent-tv/meta#478).
   *
   * @type {WeakMap<object, object>}
   */
  #startedFrom = new WeakMap();

  /** Last state after an output has no registered run. @type {Map<string, string>} */
  #lastState = new Map();

  /** Last encoder error per output. @type {Map<string, string>} */
  #lastError = new Map();

  /** Last progress snapshot per output after its run ends. @type {Map<string, object>} */
  #lastProgress = new Map();

  /** Consecutive fast failures at one position, per output. @type {Map<string, { at: number, count: number }>} */
  #failedStarts = new Map();

  /** How runs have ended, by cause. @type {Map<string, number>} */
  #endings = new Map();

  /**
   * How many times in a row an output's run has died because its input was not
   * there. Cleared only by a run that PRODUCED something, which is the only
   * proof that the input can be read — see `#noteInputAvailability`.
   *
   * @type {Map<string, number>}
   */
  #inputLostAttempts = new Map();

  /** Output address to the time before which nothing is placed on it. @type {Map<string, number>} */
  #quietUntil = new Map();

  /** The wake-up per output, so a quiet output is reconsidered. @type {Map<string, NodeJS.Timeout>} */
  #quietTimers = new Map();

  /** The last state said out loud, so an unchanged state is not repeated. */
  #lastDescribed = "";

  /**
   * The most urgent band any encoder with work left stands in, over every
   * output, as the pass that is deciding now found it. Null when there is none.
   *
   * @type {{ urgent: boolean, priority: number, address: string, index: number } | null}
   */
  #leading = null;
  /**
   * Outputs whose start the last plan held back behind a more urgent encoder,
   * and the band of the number it would have started at. Looked at again
   * whenever that encoder moves on (`shareTheMachine`), because a closed piece
   * is what lowers its band: placed only by a full plan, a soundtrack the
   * viewer was stopped for waited 59 s behind a picture that had long left
   * the urgent band (Home Assistant 2026-10-12, torrent-tv/meta#178).
   *
   * @type {Map<string, { urgent: boolean, priority: number, from: number }>}
   */
  #heldBack = new Map();

  /** What a stop and a start have cost on this host. */
  #costs = new RunCosts();

  /**
   * Whether a less urgent encoder runs beside the leading one, from what
   * running it was measured to do (torrent-tv/meta#180, phase 4).
   */
  #pauseRule = new PauseRule();

  /**
   * Whether the run a viewer needs first is short of the processor, from the
   * last time who has the processor was decided (`processorShortfall`).
   *
   * @type {{ address: string, speed: { middle: number, scatter: number }, need: number, seconds: number,
   *   waitedFor?: number } | null}
   */
  #shortfall = null;

  /**
   * The piece each waiting viewer's start is held by the production of, as
   * the start forecast last said it (`noteViewerWaiting`), by viewer.
   *
   * @type {Map<string, { address: string, index: number }>}
   */
  #viewersWaiting = new Map();

  /**
   * What starting and stopping an encoder was measured to cost on this host,
   * before any viewer existed. Told once; real runs replace it as they end.
   *
   * @param {{ firstByteWaitSec: number, killCostSec: number } | null} measured
   * @returns {void}
   */
  noteStartupCosts(measured) {
    this.#costs.noteStartup(measured);
  }

  /**
   * One output's open, and what sizes the stretch of an original input: the one
   * owner of start readings is this class's `RunCosts` (torrent-tv/meta#184).
   *
   * @param {string} address
   * @param {number} seconds
   */
  noteOpen(address, seconds) {
    this.#costs.noteOpen(address, seconds);
  }

  /**
   * @param {string} address
   * @returns {{ seconds: number, measured: boolean } | null}
   */
  openOf(address) {
    return this.#costs.openOf(address);
  }

  /**
   * The most an output's open can have taken, where the open itself is not measured.
   *
   * @param {string} address
   * @param {number} seconds
   */
  noteOpenAtMost(address, seconds) {
    this.#costs.noteOpenAtMost(address, seconds);
  }

  /**
   * @param {string} address
   * @returns {number | null}
   */
  openAtMostOf(address) {
    return this.#costs.openAtMostOf(address);
  }

  /** @param {string} address */
  forgetOpens(address) {
    this.#costs.forgetOpens(address);
  }

  /**
   * What a stop and a start cost on this host, in seconds, as the plan reads
   * them — for anyone else pricing a fresh encoder by the same figures.
   *
   * @returns {{ killCostSec: number, firstByteWaitSec: number, samples: number }}
   */
  runCostSeconds() {
    return this.#costs.seconds();
  }

  /** Derived segment demand for one output, copied from the discardable cache. */
  wantedSegmentsOn(address) {
    return [...this.#demand.mapOn(address)];
  }

  /** The last reason a budget was cut, so the same one is not said twice. */
  #lastBudgetReason = new Map();

  /** The last unmet want said out loud, so a stuck one is said once. */
  #lastUnmet = new Map();

  /** The last time the machine bound an output's encoders, so it is said once. */
  #lastMachineBound = new Map();

  /**
   * @param {object} params
   * @param {(address: string) => number} params.maxRunsFor - How many encoders
   *   this machine can afford on one output. The same arithmetic that decides
   *   the quality offer; measured per host, never chosen here.
   * @param {(params: { address: string, from: number, to: number, because: string }) =>
   *   import("../encode/EncodeRun.js").EncodeRun | { refused: string } | null} params.makeRun - Build a run
   *   for a stretch, or answer `{ refused }` with why none could be made. What
   *   to read, what to map and how to cut belong to whoever knows the source.
   * @param {(address: string) => (index: number) => number} [params.pieceStartsOf] -
   *   Where the pieces of an output begin, in seconds of the film, as its
   *   timeline publishes them; for the number of pieces, where the last ends.
   *   Every length of film this class and the plan compare is read from it.
   * @param {number} [params.segmentSeconds] - Pieces of one length for a caller
   *   that has no timeline: `pieceStartsOf` is then their even grid. The proxy
   *   does not state it.
   * @param {import("../encode/contention.js").ContentionPenalties | null}
   *   [params.contentionPenalties] - How much slower one encoder runs beside
   *   others, MEASURED on this host at startup and keyed by how many others
   *   there are. Null until something has measured it, and then the penalty is
   *   1 — a number invented here would be the same mistake as an invented
   *   encoding speed.
   * @param {import("../../utils/logger.js").ProxyLogger} params.logger
   * @param {() => number} [params.now]
   * @param {(address: string) => string} [params.describeWaits] - What the
   *   viewers actually waited for on this output, by band, for the state line.
   *   HANDED IN: what anybody waited for belongs to the priority layer, and
   *   this one may be asked about encoders with no ledger, no clock and no
   *   viewer anywhere. Absent, the line simply does not carry it.
   * @param {SegmentCoverage | null} [params.segmentCoverage]
   * @param {{ freeCores: () => number | null, otherCores: () => number | null } | null} [params.processor] -
   *   The processor left free and the processor other work takes, in cores
   *   (`ProcessorBudget`); absent, both are unknown.
   * @param {() => void} [params.shortfallNoted] - Told each time who has the
   *   processor was decided, so the download can read `processorShortfall`.
   * @param {(address: string, at: number) => number} [params.roadFrom] - How
   *   far an encoder started at piece `at` of the output `address` can reach,
   *   as a piece number. Answered by the input admission (`EncodeInputs.roadFrom`,
   *   through `EncodeRuns`), which owns that fact; the plan prices every start
   *   with it. Default `() => +Infinity`: an unbounded road.
   */
  constructor({
    observeSlot,
    maxRunsFor,
    makeRun,
    segmentSeconds = 0,
    pieceStartsOf = () => (index) => index * segmentSeconds,
    contentionPenalties = null,
    refetchSecPerFilmSecond = () => 0,
    startingSpeedFor = () => 0,
    segmentCoverage = null,
    planSoon = null,
    inputDemandChanged = null,
    inputsUnplaced = null,
    describeWaits = null,
    admission = null,
    processor = null,
    shortfallNoted = null,
    roadFrom = () => Number.POSITIVE_INFINITY,
    logger,
    now
  }) {
    // HOW MANY ENCODERS THE WHOLE MACHINE HOLDS, across outputs. `maxRunsFor`
    // answers for one output as though it were alone; this is what refuses the
    // encoder that would slow everybody below realtime. Absent in a check that
    // is about one output, and then only the per-output limit binds.
    this.admission = admission && typeof admission.placesFor === "function" ? admission : null;
    this.processor = processor && typeof processor.freeCores === "function" ? processor : null;
    this.shortfallNoted = typeof shortfallNoted === "function" ? shortfallNoted : () => undefined;
    this.#describeWaits = typeof describeWaits === "function" ? describeWaits : () => "";
    // Only the segment facts and operations this planner needs cross the
    // storage boundary; the concrete storage remains in the server assembly.
    this.#segmentCoverage = segmentCoverage;
    this.observeSlot = observeSlot;
    this.maxRunsFor = maxRunsFor;
    // Seconds of swarm time per second of film: what re-encoding material that
    // already exists costs the download, over and above the encoder's own time.
    // Injected, because the film's byte rate and the swarm's are measured
    // elsewhere and this class must not reach for them.
    this.refetchSecPerFilmSecond = refetchSecPerFilmSecond;
    // Measured per host: what a second encoder costs the first. Unmeasured is 1,
    // and then only the budget bounds how many there are.
    this.contentionPenalties = contentionPenalties instanceof Map ? contentionPenalties : null;
    // WHAT THIS HOST ENCODES AT BEFORE ANY RUN HAS REPORTED. The startup
    // benchmark measures it — a real pipeline over real clips, before a viewer
    // exists. That can fail; zero then says so, and the plan places one encoder
    // where a viewer waits. Every run that then works refines it.
    this.startingSpeedFor = startingSpeedFor;
    this.makeRun = makeRun;
    // How far a run started at a number on an output would be given input:
    // `(address, at) => number`, answered by the input admission, which owns that
    // fact (torrent-tv/meta#478). The plan prices a start with it. The default is
    // `+Infinity`, which prices a start as reaching the film's end, as before.
    this.roadFrom = typeof roadFrom === "function" ? roadFrom : () => Number.POSITIVE_INFINITY;
    this.pieceStartsOf = pieceStartsOf;
    this.logger = logger;
    this.now = typeof now === "function" ? now : Date.now;
    // Asked for, not commanded: this class decides, and something else owns the
    // loop that calls it. Absent in a test, where the clock is the test's own.
    this.planSoon = typeof planSoon === "function" ? planSoon : () => undefined;
    this.inputDemandChanged = typeof inputDemandChanged === "function" ? inputDemandChanged : () => undefined;
    // Told, after each plan of an output, where that plan places runs and
    // where the runs it kept end, so inputs prepared for anywhere else go back.
    this.inputsUnplaced = typeof inputsUnplaced === "function" ? inputsUnplaced : () => undefined;
  }

  /**
   * The map of one output, made on first mention.
   *
   * @param {string} address
   * @returns {CoverageMap}
   */
  coverageOf(address) {
    let map = this.#coverage.get(address);
    if (!map) {
      map = new CoverageMap();
      this.#coverage.set(address, map);
    }
    return map;
  }

  /**
   * Put the map's picture of what is ready back in step with the disk.
   *
   * ONE AUTHORITY ON WHAT EXISTS, AND IT IS THE STORE. The map holds no memory
   * of readiness between calls: it is handed the whole answer, replacing
   * whatever it had, immediately before anything is decided from it. So a
   * segment whose file was discarded with the run that had it open, dropped to
   * make room, or reopened by a run restarting on it stops being ready in the
   * same breath — without anything having to notice and say so.
   *
   * The map used to be filled from outside, by the session manager, with a
   * method that only ever added. Nothing anywhere took a number back. Field
   * 2026-09-07: the map claimed all 482 segments of a film while the directory
   * held nothing, so every arrangement scored perfect, the only encoder was
   * stopped as unnecessary and none was placed again — two sessions in a row
   * with no picture at all.
   *
   * A store is optional here only in the sense that an authority which was not
   * supplied cannot be consulted: without one the map keeps what it was told
   * directly, which is how this class is exercised with plain numbers.
   *
   * @param {string} address
   * @returns {CoverageMap}
   */
  #upToDateCoverage(address) {
    const coverage = this.coverageOf(address);
    if (this.#segmentCoverage) {
      coverage.setReady(this.#segmentCoverage.provenNumbers(address));
    }
    return coverage;
  }

  /**
   * @param {string} address
   * @returns {import("../encode/EncodeRun.js").EncodeRun[]}
   */
  runsOn(address) {
    return this.#runs.get(address) ?? [];
  }

  /**
   * The aggregate state of this output's current runs, or its last ending when
   * none remain.
   *
   * @param {string} address
   * @returns {string}
   */
  stateOf(address) {
    const runs = this.runsOn(address);
    return runs.length > 0 ? runStateOf(runs) : (this.#lastState.get(address) ?? runStateOf([]));
  }

  /** @param {string} address @returns {string} */
  errorOf(address) {
    return this.#lastError.get(address) ?? "";
  }

  /**
   * Progress of the live run that covers a position, or the most recently
   * updated run when no position is supplied.
   *
   * @param {string} address
   * @param {number | null} [index]
   * @returns {object | null}
   */
  progressOf(address, index = null) {
    const live = this.runsOn(address).filter((run) => run.isAlive);
    const covering = Number.isInteger(index)
      ? live.filter((run) => run.from <= index && endOfRun(run) >= index)
      : live;
    const candidates = covering.length > 0 ? covering : live;
    const run = [...candidates].sort(
      (left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0)
    )[0];
    return run?.progress?.snapshot?.() ?? this.#lastProgress.get(address) ?? null;
  }

  /**
   * Whether another start at this position is allowed.
   *
   * @param {string} address
   * @param {number} from
   * @returns {boolean}
   */
  mayStartAt(address, from) {
    const failed = this.#failedStarts.get(address);
    return failed?.at !== from || failed.count < MAX_FAILED_STARTS;
  }

  /**
   * Record whether a failed run died before it performed sustained work.
   *
   * @param {string} address
   * @param {number} from
   * @param {number} livedMs
   * @returns {{ at: number, count: number, blocked: boolean, limit: number, fastMs: number }}
   */
  noteStartFailure(address, from, livedMs) {
    if (!(livedMs < START_FAST_FAIL_MS)) {
      this.#failedStarts.delete(address);
      return { at: -1, count: 0, blocked: false, limit: MAX_FAILED_STARTS, fastMs: START_FAST_FAIL_MS };
    }
    const previous = this.#failedStarts.get(address);
    const next = {
      at: from,
      count: previous?.at === from ? previous.count + 1 : 1
    };
    this.#failedStarts.set(address, next);
    return {
      ...next,
      blocked: next.count >= MAX_FAILED_STARTS,
      limit: MAX_FAILED_STARTS,
      fastMs: START_FAST_FAIL_MS
    };
  }

  /**
   * An output that no longer exists and has no run left on it.
   *
   * How its last run ended, what went wrong and which position kept failing are
   * facts about THAT output. The name follows from the key, so the next output
   * with the same parameters has the same address; kept, those facts would
   * greet it as its own — a failed ending makes its first wait throw before any
   * encoder is placed, and nothing would ever clear it.
   *
   * @param {string} address
   */
  forgetOutput(address) {
    // The output no longer exists. Its last map must not remain an input to
    // later plans while stopped child processes finish exiting.
    this.observeSlot?.(address, null, { gate: true });
    this.notePriorityMap(address, []);
    if (this.runsOn(address).length > 0) {
      return;
    }
    this.#lastState.delete(address);
    this.#lastError.delete(address);
    this.#lastProgress.delete(address);
    this.#failedStarts.delete(address);
    this.#forgetWaitsOn(address);
  }

  /** @param {string} address @returns {{ at: number, count: number, blocked: boolean, limit: number }} */
  startFailureOf(address) {
    const failure = this.#failedStarts.get(address) ?? { at: -1, count: 0 };
    return { ...failure, blocked: failure.count >= MAX_FAILED_STARTS, limit: MAX_FAILED_STARTS };
  }

  /**
   * What the map says about one segment of one output, and about the map it
   * sits in.
   *
   * Asked by whoever is holding a request and measuring the wait: a wait means
   * one thing at the top rank and another at the bottom, and telling them apart
   * needs both the segment's own rank and the highest rank stated, since a rank
   * is a position in this map and not an absolute number.
   *
   * AND AN EMPTY MAP IS NOT AN ANSWER. A top rank of zero says the map has not
   * been built yet — a session created a moment ago, before the first pass —
   * and that is a different thing from "nobody is coming". Conflated, every
   * request behind the run reads as absent for as long as a fresh session has
   * no map.
   *
   * It exists because the one caller reached through this object into the store
   * behind it. A reach like that is how a store becomes the surface: the day it
   * changes, a caller two layers away breaks for a reason it cannot see.
   *
   * @param {string} address
   * @param {number} index
   * @returns {{ rank: number, topRank: number }}
   */
  rankAt(address, index) {
    return this.#demand.rankOf(address, index);
  }

  /** The viewer-derived priority, urgency and due time for one output segment. */
  demandAt(address, index) {
    return this.#demand.demandAt(address, index);
  }

  /**
   * How many encoder processes are running on this machine right now, over
   * every output.
   *
   * ONE COUNT, and it is this class's because this class is what makes and
   * unmakes runs: adopted the moment one exists and forgotten the moment one
   * ends, both synchronously. The session manager answered the same question
   * twice by walking its own registry — once per SESSION and once per RUN —
   * which agreed only while a session held at most one run. It has held several
   * since the plan was allowed to place them, and the per-session count is the
   * wrong one of the two wherever they differ: what a second encoder costs was
   * measured between ffmpeg PROCESSES, not between outputs.
   *
   * A SUSPENDED run is not counted. It is stopped where it stands and is using
   * nothing; a cost measured beside it is a cost measured alone.
   *
   * @returns {number}
   */
  /**
   * How many encoders have work left on each output, suspended ones included.
   *
   * What the machine-wide admission counts as holding a place. A suspended
   * encoder is counted here, unlike in {@link runningCount}: that one answers
   * what is competing for the processor this instant, this one what the
   * machine is committed to — and a parked encoder resumes the moment the
   * viewer catches up. One that has made its last piece is not (`hasEnded`).
   *
   * @returns {Map<string, number>}
   */
  liveRunsByAddress() {
    /** @type {Map<string, number>} */
    const byAddress = new Map();
    for (const [address, runs] of this.#runs) {
      const working = runs.filter((run) => run.isAlive && !hasEnded(run)).length;
      if (working > 0) {
        byAddress.set(address, working);
      }
    }
    return byAddress;
  }

  /**
   * The output of every encoder running: alive and not parked, one entry per
   * run, so two runs of one output are two entries. The encoders
   * `runningCount` counts; a speed reading's scope is made of this set
   * (torrent-tv/meta#257).
   *
   * @returns {string[]}
   */
  runningOutputs() {
    const running = [];
    for (const [address, runs] of this.#runs) {
      for (const run of runs) {
        if (run.isAlive && !run.isSuspended) running.push(address);
      }
    }
    return running;
  }

  runningCount() {
    let running = 0;
    for (const runs of this.#runs.values()) {
      for (const run of runs) {
        if (run.isAlive && !run.isSuspended) {
          running += 1;
        }
      }
    }
    return running;
  }

  /**
   * How long an output is, once its playlist is known.
   *
   * @param {string} address
   * @param {number} segmentCount
   */
  setSegmentCount(address, segmentCount) {
    this.coverageOf(address).setSegmentCount(segmentCount);
  }

  /**
   * Segments that already exist — from a previous life of this process, or
   * because somebody else made them. Told to the map, which is what stops an
   * encoder being started to make them again.
   *
   * @param {string} address
   * @param {Iterable<number>} indexes
   */
  noteAlreadyMade(address, indexes) {
    for (const index of indexes) {
      this.noteProduced(address, index);
    }
  }

  /**
   * A viewer states what it is waiting for. Replaces whatever it said before.
   *
   * @param {object} params
   * @param {string} params.claimant
   * @param {string} params.address
   * @param {number} params.from
   * @param {number} params.to
   * @param {number} [params.priority] - Higher is sooner. One viewer states
   *   several stretches at once — what must be ready before they set off, what
   *   is reachable while they watch it, the rest of the track — and the filling
   *   takes them in this order. Absent means one undifferentiated want, which
   *   is what a caller that knows only a position states.
   */
  /**
   * What is wanted of one output, in its own segment numbers.
   *
   * ONE MAP, ALREADY MERGED, AND WITH NOBODY'S NAME ON IT. It is built once per
   * film by the layer that knows where the viewers are; this layer receives it
   * converted into an output's own numbering and never asks who is in it.
   *
   * That replaced a window per viewer per band stated here and merged here,
   * which was the same work done twice in two layers, with the viewer's name as
   * the key of a claim — against the rule that the encoding and the viewer are
   * not connected at all.
   *
   * An empty map says nobody is coming anywhere in this output, and the plan
   * stops its encoders for it. Nothing has to be released when somebody leaves:
   * the map that arrives next simply does not have them in it.
   *
   * @param {string} address
   * @param {{ from: number, to: number, priority: number, withinSeconds: number }[]} zones
   */
  notePriorityMap(address, zones) {
    this.#demand.state(address, zones);
    this.inputDemandChanged(address, this.#demand.mapOn(address));
    // NOBODY IS COMING HERE, so what was remembered about this output's input
    // is about nobody. Kept, those three entries would stay for the life of the
    // process, and the wait they describe would greet whoever opens this output
    // next — a viewer arriving is new information, and one attempt for them is
    // right whatever the last one met.
    if (!Array.isArray(zones) || zones.length === 0) {
      this.#forgetInputState(address);
      this.#forgetWaitsOn(address);
    }
  }

  /**
   * What a viewer's start waits for, as the start forecast says each time it
   * is asked: the production of piece `index` of `address`, or nothing an
   * encoder makes (null). The map's deadlines can be met while the forecast
   * still holds the viewer for the stock it wants after the piece they stand
   * in: on Home Assistant (r87, torrent-tv/meta#180) the download was let go
   * 5.3 s before a seek's viewer started, while the forecast held them for
   * the production of the next piece. Who has the processor is decided again
   * when it changes.
   *
   * @param {string} viewer
   * @param {{ address: string, index: number } | null} wait
   */
  noteViewerWaiting(viewer, wait) {
    const said = this.#viewersWaiting.get(viewer) ?? null;
    const next = typeof wait?.address === "string" && Number.isInteger(wait.index)
      ? { address: wait.address, index: wait.index } : null;
    if (said?.address === next?.address && said?.index === next?.index) return;
    if (next) this.#viewersWaiting.set(viewer, next);
    else this.#viewersWaiting.delete(viewer);
    this.shareTheMachine();
  }

  /** @param {string} address */
  #forgetWaitsOn(address) {
    for (const [viewer, wait] of this.#viewersWaiting) {
      if (wait.address === address) this.#viewersWaiting.delete(viewer);
    }
  }

  /**
   * A segment has been finished, by whichever run made it.
   *
   * @param {string} address
   * @param {number} index
   */
  noteProduced(address, index) {
    // Nothing is told to the store: by the time this is called the piece is
    // ALREADY under its served name, because the rename is what closing it
    // means. A statement kept beside the disk would be a second owner of one
    // fact, which removed the stale second owner from the coverage map.
    this.coverageOf(address).markReady(index);
    this.#segmentCoverage?.announce?.(address, index);
    for (const run of this.runsOn(address)) {
      run.noteProduced(index);
    }
    // A closed piece moves its encoder forward, perhaps out of the band that
    // led: who has the processor is decided again now, not at the next pass.
    this.shareTheMachine();
  }

  /**
   * Decide and act, for every output anybody wants anything of and every output
   * that still has an encoder on it.
   *
   * Safe to call as often as anything changes: the plan is a function of the
   * state, so a pass that finds nothing to change does nothing.
   */
  reconcile() {
    const addresses = new Set([...this.#demand.addresses(), ...this.#runs.keys()]);
    this.#leading = this.#leadingBand();
    for (const address of addresses) {
      this.#reconcileOne(address);
    }
    this.shareTheMachine();
    // WHAT THIS CLASS BELIEVES, said by this class. `describe()` was written
    // and called from nowhere, so on 2026-09-05 the question "why did the plan
    // not see the gap the viewer was stopped at" had to be answered by
    // inference from start and stop lines, and was not answered at all.
    //
    // Printed on CHANGE rather than on a timer: a quiet session says nothing, a
    // session that is deciding something says what it decided, and there is no
    // interval to choose.
    const state = this.describe();
    if (state !== this.#lastDescribed) {
      this.#lastDescribed = state;
      this.logger.info(state);
    }
  }

  /**
   * How urgently the map wants one segment of one output: whether it is needed
   * before playback can continue, and the map's priority for it. A number in
   * nobody's zone is wanted least of all.
   *
   * The priority is a step of distance from a viewer on one scale for every
   * output, so the picture and the soundtrack a viewer plays are compared on it
   * directly.
   *
   * @param {string} address
   * @param {number} index
   * @returns {{ urgent: boolean, priority: number }}
   */
  #bandAt(address, index) {
    let band = { urgent: false, priority: 0 };
    for (const zone of this.#demand.mapOn(address)) {
      if (index < zone.from || index > zone.to) continue;
      const candidate = { urgent: zone.urgent === true, priority: Number(zone.priority) || 0 };
      if (compareUrgency(candidate, band) < 0) band = candidate;
    }
    return band;
  }

  /**
   * The most urgent band an encoder with work left stands in, over every
   * output. One that has made its last piece makes nothing more urgent than
   * anything, so while its process is there no start is held back and no
   * encoder at work is paused for it (torrent-tv/meta#574).
   *
   * @returns {{ urgent: boolean, priority: number, address: string, index: number, run: object } | null}
   */
  #leadingBand() {
    let leading = null;
    for (const [address, runs] of this.#runs) {
      for (const run of runs) {
        if (!run.isAlive || run.isStopping || hasEnded(run)) continue;
        const band = this.#bandAt(address, run.head);
        if (!leading || compareUrgency(band, leading) < 0) leading = { ...band, address, index: run.head, run };
      }
    }
    return leading;
  }

  /**
   * WHO GETS THE PROCESSOR FIRST, over every output at once.
   *
   * Each output is planned on its own, and a file is encoded whole in the order
   * its map gives (the rule of 2026-09-05), so an output that is cheap to make
   * runs far ahead of one that is dear: field 2026-10-10, a copied soundtrack
   * at 38 minutes while its picture, re-encoded at 0.65–1.31x, was at five and
   * the viewer stalled. The machine is one, so the order is one: an encoder
   * making something less urgent than what another encoder is making somewhere
   * stands still where it is — paused, not stopped, so it keeps its place, its
   * input and its claim — and goes on the moment nothing more urgent is being
   * made. The encoder in the most urgent band is never paused, so something is
   * always being made.
   *
   * Paused rather than lowered in priority: a lowered priority cannot be raised
   * again without `CAP_SYS_NICE`, which the add-on's container does not have
   * (Home Assistant 2026-10-10: `renice 0` after `renice 19` left 19).
   *
   * AND PAUSED ONLY WHERE RUNNING IT WAS MEASURED TO COST THE LEADER
   * (torrent-tv/meta#180, phase 4). Behind the leader is the condition, not
   * the verdict: `PauseRule` lets a less urgent encoder run while the leader
   * still makes what its deadlines need, and pauses it once the leader's own
   * readings say it does not. Without readings to judge from, behind is paused
   * as before.
   */
  shareTheMachine() {
    this.#letEndedRunsGo();
    const leading = this.#leadingBand();
    this.#leading = leading;
    if (!leading) {
      this.#noteShortfall(null);
      this.#placeHeldBack(null);
      return;
    }
    const now = this.now();
    const running = this.#runningNow();
    const need = this.#needOf(leading);
    // Only a run in a band a viewer is in can be short for a viewer, and a run
    // making a piece the start forecast holds a viewer for needs all it can
    // make, whatever the map's deadlines say.
    const waited = this.#runAViewerWaitsFor();
    const judged = waited ?? (leading.urgent === true ? leading : null);
    const short = judged
      ? this.#pauseRule.shortfall({ leader: judged.run, need: waited ? Number.POSITIVE_INFINITY : need }) : null;
    this.#noteShortfall(short ? { address: judged.address, ...short, ...(waited ? { waitedFor: waited.index } : {}) } : null);
    const free = this.#processorReading("freeCores");
    const others = this.#processorReading("otherCores");
    for (const [address, runs] of this.#runs) {
      for (const run of runs) {
        if (!run.isAlive || run.isStopping || hasEnded(run) || typeof run.pause !== "function") continue;
        const behind = compareUrgency(this.#bandAt(address, run.head), leading) > 0;
        if (!behind) {
          if (run.isSuspended === true) run.resume(`nothing more urgent than #${run.head} of ${address} is being made`);
          continue;
        }
        const urgency = `#${run.head} of ${address} is wanted less urgently than #${leading.index} of ${leading.address}`;
        const verdict = this.#pauseRule.judge({
          leader: leading.run, band: leading, run, address, need, remainingFilm: this.#remainingFilm(address, run), free, others, running, now
        });
        if (verdict === null) {
          if (run.isSuspended !== true) run.pause(`${urgency}, which is being made`);
        } else if (verdict.runs && run.isSuspended === true) {
          run.resume(`${urgency}, and runs beside it: ${verdict.because}`);
        } else if (!verdict.runs && run.isSuspended !== true) {
          run.pause(`${urgency}, which is being made: ${verdict.because}`);
        }
      }
    }
    this.#placeHeldBack(leading);
  }

  /**
   * A paused process cannot end, so one whose run has nothing left to make is
   * let go: its end can be brought back to behind it while it stands still
   * (torrent-tv/meta#574).
   */
  #letEndedRunsGo() {
    for (const [address, runs] of this.#runs) {
      for (const run of runs) {
        if (run.isAlive && !run.isStopping && run.isSuspended === true && hasEnded(run)) {
          run.resume(`it has nothing left to make on ${address}`);
        }
      }
    }
  }

  /**
   * The live run making a piece the start forecast holds a viewer for, the
   * most urgent if there are several; null where none is.
   *
   * @returns {{ address: string, index: number, run: object, band: { urgent: boolean, priority: number } } | null}
   */
  #runAViewerWaitsFor() {
    let found = null;
    for (const { address, index } of this.#viewersWaiting.values()) {
      for (const run of this.#runs.get(address) ?? []) {
        if (!run.isAlive || run.isStopping || run.isSuspended === true || index < run.head || index > run.to) continue;
        const band = this.#bandAt(address, run.head);
        if (!found || compareUrgency(band, found.band) < 0) found = { address, index, run, band };
      }
    }
    return found;
  }

  /**
   * Whether the run a viewer needs first is short of the processor, and by
   * what: its output, the speed it made over its seconds kept (median and
   * scatter) and the speed its deadlines need, infinite where a viewer waits
   * for it (`PauseRule.shortfall`, torrent-tv/meta#180). The run the start
   * forecast holds a viewer for is judged before the map's leader, and names
   * the piece it is waited for by (`waitedFor`). Null where it is not short,
   * or nothing measured it.
   *
   * @returns {{ address: string, speed: { middle: number, scatter: number }, need: number, seconds: number,
   *   waitedFor?: number } | null}
   */
  processorShortfall() {
    return this.#shortfall;
  }

  /** @param {{ address: string, speed: { middle: number, scatter: number }, need: number, seconds: number, waitedFor?: number } | null} short */
  #noteShortfall(short) {
    this.#shortfall = short;
    this.shortfallNoted();
  }

  /**
   * One second of each encoder's processor and speed, by process
   * (`storage/processor-report.js`): what `PauseRule` judges from. Who has the
   * processor is decided again after it.
   *
   * @param {Map<number, { cores: number, speed: number | null }>} seconds
   * @param {number} [at]
   */
  noteRunSeconds(seconds, at = this.now()) {
    if (!(seconds instanceof Map) || seconds.size === 0) return;
    const running = this.#runningNow();
    let noted = false;
    for (const runs of this.#runs.values()) {
      for (const run of runs) {
        const reading = seconds.get(run.process?.pid);
        // A paused process draws nothing and makes nothing: its second says
        // nothing about what it costs when it runs.
        if (!reading || !run.isAlive || run.isSuspended === true) continue;
        this.#pauseRule.noteSecond(run, { at, cores: reading.cores, speed: reading.speed }, running, run.isWaitingForInput === true);
        noted = true;
      }
    }
    if (noted) this.shareTheMachine();
  }

  /** @returns {Set<object>} Every encoder running now, not paused. */
  #runningNow() {
    const running = new Set();
    for (const runs of this.#runs.values()) {
      for (const run of runs) if (run.isAlive && !run.isStopping && run.isSuspended !== true) running.add(run);
    }
    return running;
  }

  /**
   * The speed the leading run's deadlines ask for: over every number it has
   * left, the film up to it over the time until it is needed. Infinite where a
   * viewer already waits for one of them; 0 where none is due.
   *
   * @param {{ address: string, run: object }} leading
   * @returns {number}
   */
  #needOf({ address, run }) {
    const startOf = this.pieceStartsOf(address);
    const from = startOf(run.head);
    const dueIn = deadlineReaderFor(this.#demand.mapOn(address), startOf);
    let need = 0;
    for (let index = run.head; index <= run.to; index += 1) {
      const due = dueIn(index);
      if (!Number.isFinite(due)) break;
      if (due <= 0) return Number.POSITIVE_INFINITY;
      need = Math.max(need, (startOf(index + 1) - from) / due);
    }
    return need;
  }

  /**
   * @param {string} address
   * @param {object} run
   * @returns {number} Film seconds it has left to make; infinite with no end.
   */
  #remainingFilm(address, run) {
    if (!Number.isFinite(run.to)) return Number.POSITIVE_INFINITY;
    const startOf = this.pieceStartsOf(address);
    return Math.max(0, startOf(run.to + 1) - startOf(run.head));
  }

  /**
   * @param {"freeCores" | "otherCores"} name
   * @returns {number | null}
   */
  #processorReading(name) {
    const value = this.processor?.[name]?.();
    return Number.isFinite(value) ? value : null;
  }

  /**
   * Why a start at `from` on `address` would be paused the moment it exists,
   * or null: behind the leader, and not let go by `PauseRule`.
   *
   * @param {string} address
   * @param {number} from
   * @returns {string | null}
   */
  #holdReason(address, from) {
    const leading = this.#leading;
    if (!leading?.run || compareUrgency(this.#bandAt(address, from), leading) <= 0) return null;
    const verdict = this.#pauseRule.wouldStart({
      leader: leading.run, address, need: this.#needOf(leading), free: this.#processorReading("freeCores")
    });
    return verdict.runs ? null : verdict.because;
  }

  /**
   * Plan again every output whose start was held back behind what is no
   * longer more urgent than it: the start is placed now, by the same plan,
   * rather than at whatever event next re-plans everything.
   *
   * @param {{ urgent: boolean, priority: number } | null} leading
   */
  #placeHeldBack(leading) {
    for (const [address, band] of [...this.#heldBack]) {
      if (leading && compareUrgency(band, leading) > 0 && this.#holdReason(address, band.from) !== null) continue;
      this.#heldBack.delete(address);
      this.#reconcileOne(address);
    }
  }

  /**
   * @param {string} address
   */
  #reconcileOne(address) {
    // WHAT EXISTS IS ASKED OF THE DISK, HERE, EVERY TIME. The plan is arithmetic
    // over what is made, what is being made and what is wanted, and the first of
    // those is not this layer's to remember.
    const coverage = this.#upToDateCoverage(address);
    // A run that has ended and said nothing. One built here reports its own
    // ending and is released by `noteEnded`; one ADOPTED from elsewhere — a
    // session whose encoder stopped — has no such promise, and its claim would
    // otherwise sit in the map for the life of the process, telling the plan
    // that a stretch nobody is making is being made. Nothing would ever be
    // started there again.
    for (const run of this.runsOn(address)) {
      if (!run.isAlive && !run.isStopping) {
        this.noteEnded({
          address,
          run,
          ending: ENCODE_EXIT.GONE,
          because: "it is no longer running, and it did not say so"
        });
      }
    }
    // ITS INPUT WAS NOT THERE A MOMENT AGO, so nothing is placed yet. The sweep
    // above still runs — a claim left by a dead run must be released whatever
    // the reason — and only the placing waits. This is the one thing that makes
    // the delay bind: it used to be timed against the dead run, which the plan
    // does not consult, so a fresh run went to the same place as fast as ffmpeg
    // could fail there.
    //
    // AND ONLY WHILE NOTHING IS PRODUCING THERE. A run still alive on this
    // output is proof the input can be read, whatever a run beside it met, so
    // the wait must not silence an output that is working.
    if (this.#isQuiet(address) && this.runsOn(address).every((run) => !run.isAlive)) {
      this.observeSlot?.(address, null, { gate: true });
      return;
    }
    // ONE MAP, NOT ONE WINDOW PER VIEWER PER ZONE.
    //
    // Two viewers a few seconds apart state stretches that overlap, and the plan
    // puts one encoder on each stretch it is given — so unmerged windows buy an
    // encoder per viewer for film they both want, which is the opposite of what
    // sharing the output is for. Merged, the highest rank and the soonest time
    // per number win and the stretches do not overlap, so one encoder serves
    // everyone standing in front of it.
    //
    // Asked of the register, which is the thing that holds the windows. This
    // used to reach into the layer that STATES them for the same arithmetic,
    // which is the coupling the layer rule forbids; the arithmetic itself now
    // lives where it belongs to nobody.
    const windows = this.#demand.mapOn(address);
    const live = this.runsOn(address).filter((run) => run.isAlive);
    // One that has made its last piece holds no film and no place, though its
    // process is still there (torrent-tv/meta#574).
    const atWork = live.filter((run) => !hasEnded(run));
    for (const run of live) if (!atWork.includes(run)) coverage.release(run);
    // Asked ONCE. It is arithmetic over measurements, but it also says out loud
    // when the reason it cuts the budget changes, so asking it three times in
    // one pass is three chances to say a thing that happened once.
    const maxRuns = this.#withinMachine(address, atWork, this.#affordableOn(address, live));
    if (maxRuns > 0) this.observeSlot?.(address, null, { gate: true });
    // THE TERMS EVERY ARRIVAL IS COMPUTED FROM, named here so the line below can
    // print them. A decision of this plan is `delay + film / rate + madeFilm *
    // refetch` against a deadline (`docs/encode-architecture.md`), so without the rate and the two
    // prices no recorded decision can be reproduced — which is what happened
    // with the one-piece intervals of 2026-09-08: the rate was substituted six
    // times from the speeds the session reported elsewhere and none of them gave
    // the answer the plan had given.
    const costs = this.#costs.seconds();
    const refetchSecPerFilmSecond = this.refetchSecPerFilmSecond(address);
    const speedX = this.#speedOn(address, live);
    // WHAT THIS PLAN WAS MADE FROM, kept with each run it starts so that a run
    // stopped before it wrote anything can say whether the plan's inputs changed
    // since (torrent-tv/meta#478). The ready count stands for the ready set.
    const basis = {
      windows: JSON.stringify(windows),
      ready: coverage.stats().ready,
      maxRuns,
      speedX,
      firstByteWaitSec: costs.firstByteWaitSec,
      killCostSec: costs.killCostSec
    };
    const actions = planEncoders({
      coverage,
      windows,
      // The runs themselves. The plan is arithmetic and reads four numbers off
      // each; what it hands back names the run by BEING it, so nothing has to
      // invent a token to refer to one by.
      runs: live,
      maxRuns,
      startOf: this.pieceStartsOf(address),
      // What a start and a kill cost, measured from this host's own runs rather
      // than written into the code from one machine's reading. Zero until
      // something has been measured, which is the same convention as the
      // refetch price and is stated so the bias is known.
      ...costs,
      // What a second of film costs to fetch again, in seconds of swarm time.
      // Answered by whoever measures the film's own byte rate and the swarm's;
      // zero until they have, which makes driving through look cheaper than it
      // is and is stated here so the bias is known.
      refetchSecPerFilmSecond,
      // How much slower one encoder runs beside others, read off this host's own
      // startup measurement. A pure function over a measured table: beyond what
      // was measured it holds the largest reading rather than continuing a curve
      // nothing observed.
      contentionPenaltyFor: (others) => contentionPenalty(others, this.contentionPenalties).penalty,
      speedX,
      // The clock this class was given, so a run's age is read on one clock.
      now: this.now(),
      // HOW FAR A START REACHES is the input admission's fact, asked here.
      roadFrom: (at) => this.roadFrom(address, at),
      // A START THE PAUSE RULE WOULD PAUSE AT ONCE IS NOT MADE: the encoder
      // would hold a process and its input for nothing. The plan returns it as
      // `hold`, and it is placed when the rule lets it go (`#placeHeldBack`).
      holdStart: (from) => this.#holdReason(address, from)
    });

    // A move is the plan taking a running encoder away from where it already
    // stands, which is exactly the decision that was found wandering back and
    // forth in the field on 2026-09-07 with no way to see why: the "because"
    // line names the comparison in words, never the numbers it was decided
    // from. Said here, once per reconcile, and only when a move actually
    // happens — everything a rerun of the same decision needs: the windows
    // this call saw (priority, the real time, which side of the viewers),
    // the budget, and where every live run stood.
    // WHAT WAS DECIDED AND WITH WHAT INTERVAL, said whenever anything is placed
    // or taken away — not only on a move.
    //
    // Field 2026-09-08 could not be diagnosed from this line: it printed the
    // windows, the budget and where the live runs stood, and NOT the intervals
    // the actions carried. What the session actually did was give every encoder
    // an interval of exactly ONE segment — 63 runs, each making one piece and
    // exiting, twelve of them normally — and the reasons printed beside them
    // read as moves, so the fault was diagnosed three times as something it was
    // not. An interval is what a run is, and it was the one thing missing.
    //
    // AND THE TERMS, for the same reason one step further: an interval says what
    // was decided and the terms say why. `speed` is what every arrival is
    // divided by, so a decision recorded without it can be re-read and not
    // recomputed; `firstByte` and `kill` are what a start and a stop cost here;
    // `refetch` is what a second of film costs to fetch again. A zero in the
    // last three is a measurement nobody has taken, not a free operation, and it
    // is printed so that reading it as free is a choice rather than an accident.
    if (actions.some((action) => action.type !== "keep")) {
      this.logger.info(
        `encode-plan on ${address}: ` +
        `${actions.map((action) => `${action.type} #${action.from ?? "?"}..#${action.to ?? "?"}` +
          (action.type === "start" || action.type === "move"
            ? ` road ${Number.isFinite(action.road) ? `#${action.road}` : "end"}`
            : "")).join(", ")}` +
        ` [speed=${speedX.toFixed(2)}x firstByte=${costs.firstByteWaitSec.toFixed(2)}s ` +
        `kill=${costs.killCostSec.toFixed(2)}s refetch=${refetchSecPerFilmSecond.toFixed(3)}s/s ` +
        `maxRuns=${maxRuns} live=${atWork.length}${live.length > atWork.length ? ` ended=${live.length - atWork.length}` : ""}]`
      );
    }
    if (actions.some((action) => action.type === "move")) {
      this.logger.info(
        `encode-plan move on ${address}: windows=${JSON.stringify(windows)} ` +
        `maxRuns=${maxRuns} ` +
        `live=${JSON.stringify(live.map((run) => ({ from: run.from, to: run.to, head: run.head, speedX: run.speedX })))}`
      );
    }
    // A start held by the plan is placed when the pause rule lets it go.
    let heldBack = null;
    for (const action of actions) {
      if (action.type === "hold") {
        heldBack = action;
        continue;
      }
      if (action.type === "stop") {
        this.#stop(action.run, action.because, basis);
        continue;
      }
      if (action.type === "move") {
        // A running encoder's position cannot be changed — it is fixed when the
        // process starts — so a move is this one ending and another beginning
        // where the material is missing. Both halves are recorded as what they
        // are, which is why the ending of a moved run is not called normal.
        this.#stop(action.run, action.because, basis);
        this.#start(address, action.from, action.to, action.because, basis);
        continue;
      }
      if (action.type === "start") {
        this.#start(address, action.from, action.to, action.because, basis);
        continue;
      }
      // A run that stays keeps its claim current: the free stretch ahead of it
      // may have shrunk since it was given one.
      //
      // THE CLAIM IS THE STRETCH IT WAS GIVEN, and there is one rule for that
      // everywhere. It used to be narrowed here to what the run had already
      // MADE whenever the run had no end, which meant a run claimed the single
      // number it was writing and nothing beyond. The plan then read the road
      // in front of a working encoder as free and started more encoders on it:
      // three processes writing one directory with the same names, field
      // 2026-09-06, and a piece of the film lost for good when the first of
      // them was cleaned up after.
      //
      // The worry that narrowing was written for is real and is answered where
      // it belongs — a viewer opening the same film further in must not find
      // every number taken. That is the plan's business, and the plan can take
      // road away from a run that has no end, because such a run carries no
      // `-to` and simply stops when its head meets somebody else's claim.
      coverage.claim(action.run, action.from, endOfRun({ from: action.from, to: action.to }));
    }

    // AN INPUT IS PREPARED ONLY FOR A START THIS PLAN PLACES: one it starts or
    // holds back (a copied picture's input may begin one number earlier), or
    // the number after a run it left alive, whose next stretch is copied while
    // it works. Any other copy shares the torrent thread with the one a viewer
    // waits for (torrent-tv/meta#178).
    const starts = new Set();
    for (const action of actions) {
      if (action.type !== "start" && action.type !== "move") continue;
      starts.add(action.from);
      starts.add(action.from - 1);
    }
    for (const run of this.runsOn(address)) if (run.isAlive) starts.add(run.to + 1);
    this.inputsUnplaced(address, starts);

    // NOBODY IS MAKING WHAT SOMEBODY IS WAITING FOR. Said here, with the numbers
    // the decision was taken from, because it is the one state in which a viewer
    // waits for ever and every line above it reads as a healthy proxy.
    //
    // Field 2026-09-07, twice in one evening: the last word about an output was
    // "the film is no worse off without it", and after it nothing — no run, no
    // refusal, no answer to the browser's request for the header. The wait ended
    // at the browser's own timeout with a message naming no cause, and the
    // proxy's log named none either.
    //
    // SAID ONCE PER STATE, not once per pass. A stuck output is reconciled on
    // every event that touches it, and a line repeated for as long as the state
    // lasts is what buried the last one: 49 295 copies of `send queue stuck` in
    // a 159 090-line file, 31 % of the log, all of one wedge.
    const wanting = firstUnmetWant(coverage, windows);
    if (maxRuns === 0) this.observeSlot?.(address, wanting, { gate: true });
    const stillRunning = this.runsOn(address).filter((run) => run.isAlive && !hasEnded(run));
    if (heldBack) this.#heldBack.set(address, { ...this.#bandAt(address, heldBack.from), from: heldBack.from });
    else this.#heldBack.delete(address);
    if (wanting === null || stillRunning.length > 0) {
      this.#lastUnmet.delete(address);
    } else if (heldBack) {
      const said = `held:${heldBack.from}:${this.#leading?.address}:${this.#leading?.index}`;
      if (this.#lastUnmet.get(address) !== said) {
        this.#lastUnmet.set(address, said);
        this.logger.info(
          `encode: #${heldBack.from} of ${address} waits — #${this.#leading?.index} of ` +
          `${this.#leading?.address} is wanted more urgently and is being made (${heldBack.because})`
        );
      }
    } else if (this.#lastUnmet.get(address) !== wanting) {
      this.#lastUnmet.set(address, wanting);
      const held = this.#segmentCoverage ? this.#segmentCoverage.filesHeld(address) : -1;
      this.logger.warn(
        `encode: #${wanting} of ${address} is wanted and NO ENCODER IS MAKING IT — ` +
        `ready=${coverage.stats().ready} of ${coverage.segmentCount} ` +
        `files=${held < 0 ? "?" : held} maxRuns=${maxRuns} ` +
        `windows=${JSON.stringify(windows)}`
      );
    }
  }

  /**
   * @param {string} address
   * @param {number} from
   * @param {number} to
   * @param {string} because
   * @param {object} [basis] - What the plan that commanded it was made from.
   */
  #start(address, from, to, because, basis) {
    // The encoder is built here and now: whoever builds one waits for nothing,
    // so it exists by the time this line returns. That is what makes the
    // stretch held from this instant — this class knows what it is making
    // because it has just made it, and no second encoder can be started for the
    // same stretch on the next pass.
    //
    // It was not always so. The builder used to answer with nothing and start
    // the encoder behind the answer, so the stretch stayed FREE for as long as
    // that took, and every pass in between started another one: 684 starts in
    // 482 seconds of field 2026-09-05, of which 973 answers said the encoder
    // was not there yet — every start without exception.
    //
    // The run names itself: identity is a property of the thing, and two
    // places minting names is how one stops being unique.
    const slot = this.observeSlot?.(address, from);
    let made;
    try {
      made = this.makeRun({ address, from, to, because });
    } catch (error) {
      slot?.();
      throw error;
    }
    if (!made || made.refused !== undefined) {
      slot?.();
      // Not made now, and the reason says whether it is a wait or a fault: its
      // input is still being prepared (the next pass asks again), its input
      // failed for good (`its input failed: <reason>`), or no session
      // serves this output, or this position has failed to start too many times
      // running. A builder that gives no reason leaves the line without one.
      this.logger.warn(
        `encode: no encoder could be made for #${from}..#${to} of ${address}` +
        (made?.refused ? `: ${made.refused}` : "")
      );
      return;
    }
    const run = made;
    const onThisOutput = this.#runs.get(address) ?? [];
    onThisOutput.push(run);
    this.#runs.set(address, onThisOutput);
    if (basis) this.#startedFrom.set(run, basis);
    // Nothing has to be un-proved when a run takes a stretch that has already
    // been written. A piece is only ever NAMED as served once it is closed, and
    // a run writing that number again writes under a working name until it
    // closes its own — so the file standing there is a complete piece made by
    // somebody, and serving it is right until the newer one replaces it whole.
    // The claim comes after the run exists, and that is not a race: everything
    // between is synchronous, and a process cannot say a word before the next
    // tick. What it removes is the second act — building a run and starting it
    // were two steps, and two owners each performed the second one.
    //
    // A run whose input is one copied stretch can make nothing past it, so it
    // claims that stretch — its own `to` — and not the plan's longer bound:
    // the rest stays free for the next run (torrent-tv/meta#158). A run whose
    // input grows a segment at a time claims the plan's bound, as it may reach
    // it (torrent-tv/meta#184).
    const through = run.originalInput ? run.to : to;
    this.coverageOf(address).claim(run, from, endOfRun({ from, to: through }));
    slot?.(run);
  }

  /**
   * The speed one encoder on this output is taken to run at: the fastest live
   * run's measurement, else what this output last measured or the startup
   * figures predict. Zero where none exists.
   *
   * @param {string} address
   * @returns {number}
   */
  speedOn(address) {
    return this.#speedOn(address, this.runsOn(address).filter((run) => run.isAlive));
  }

  /**
   * The best figure this host has for one encoder on this output: the
   * processing speed a run here has measured (`EncodeRun.speedX`), or what this
   * output was last measured doing and the startup measurements predict
   * (`startingSpeedFor`), which exists before any run has closed two pieces and
   * after a restart. The run owns its speed; nothing here keeps a copy.
   *
   * It is the MACHINE's speed: input waits for the swarm are not in it. What
   * the swarm delivers is the separate supply term
   * (`refetchSecPerFilmSecond`).
   *
   * @param {string} address
   * @param {{ speedX: number }[]} live
   * @returns {number}
   */
  #speedOn(address, live) {
    return Math.max(
      live.reduce((best, run) => Math.max(best, run.speedX || 0), 0),
      this.startingSpeedFor(address) || 0
    );
  }

  /**
   * How many encoders may run on this output, from every limit at once.
   *
   * The processor is one of them and is answered from outside, where the
   * machine is measured. The other two are known here: what the swarm delivers,
   * through the seconds of swarm time a second of film costs, and — once it is
   * supplied — the memory the piece store may hold against what one encoder's
   * reader keeps.
   *
   * Said out loud when it is not the processor that decided, because "why is
   * there only one encoder" is otherwise a question no log can answer.
   *
   * @param {string} address
   * @param {{ speedX: number }[]} live
   * @returns {number}
   */
  #affordableOn(address, live) {
    const byProcessor = Math.max(0, this.maxRunsFor(address));
    const fastest = this.#speedOn(address, live);
    const budget = affordableRuns({
      byProcessor,
      speedX: fastest,
      refetchSecPerFilmSecond: this.refetchSecPerFilmSecond(address),
      // How much slower one encoder runs beside others, read off this host's own
      // startup measurement. A pure function over a measured table: beyond what
      // was measured it holds the largest reading rather than continuing a curve
      // nothing observed.
      contentionPenaltyFor: (others) => contentionPenalty(others, this.contentionPenalties).penalty
    });
    if (budget.runs !== byProcessor && budget.because !== this.#lastBudgetReason.get(address)) {
      this.#lastBudgetReason.set(address, budget.because);
      this.logger.info(
        `encode: ${budget.runs} encoder(s) on ${address.slice(0, 60)} — ${budget.because} ` +
        `(the processor alone would allow ${byProcessor})`
      );
    }
    return budget.runs;
  }

  /**
   * The per-output limit, bounded by what the whole machine can still hold.
   *
   * The per-output answer is at least one whatever else is running; the
   * machine's may be none, and that is the refusal: the output gets no encoder
   * until one elsewhere ends. It is never below what already runs here, so a
   * refusal stops a start and never takes an encoder away.
   *
   * Said out loud when the machine is what bound it, once per change.
   *
   * @param {string} address
   * @param {object[]} atWork - Its encoders that have work left.
   * @param {number} perOutput
   * @returns {number}
   */
  #withinMachine(address, atWork, perOutput) {
    if (!this.admission) {
      return perOutput;
    }
    const machine = this.admission.placesFor(address, atWork.length);
    const runs = Math.min(perOutput, machine.runs);
    const said = runs < perOutput ? `${runs}:${machine.because}` : "";
    if (said !== (this.#lastMachineBound.get(address) ?? "")) {
      if (said) {
        this.logger.info(
          `encode: ${runs} encoder(s) on ${address} — the whole machine holds no more ` +
          `(${machine.because}; this output alone would be allowed ${perOutput})`
        );
        this.#lastMachineBound.set(address, said);
      } else {
        this.#lastMachineBound.delete(address);
      }
    }
    return runs;
  }

  /**
   * Take charge of a run this class did not start.
   *
   * The browser asks for a stream and a run begins for it, long before this
   * class has an opinion. Left unknown, that run would be invisible to the plan
   * — which would then start a second encoder over the same numbers, believing
   * nothing was being made there. So whoever starts one hands it over, and from
   * then on it is planned like any other.
   *
   * @param {string} address
   * @param {{ id: string, from: number, to: number, head: number, speedX: number, isAlive: boolean, stop: (because: string) => void }} run
   */
  adopt(address, run) {
    if (!run) {
      return;
    }
    const onThisOutput = this.#runs.get(address) ?? [];
    if (onThisOutput.includes(run)) {
      return;
    }
    onThisOutput.push(run);
    this.#runs.set(address, onThisOutput);
    this.coverageOf(address).claim(run, run.from, endOfRun(run));
  }

  /**
   * End the processes that stayed after their last piece, once a run of the same
   * output started after them has made its first.
   *
   * No limit counts such a process and the plan leaves it alone, so one that does
   * not end would hold its input for as long as somebody watches. No timer says
   * when it is late: the next run's first piece does, and it comes with every
   * start, so they do not add up (torrent-tv/meta#574).
   *
   * @param {string} address
   * @param {object} run - The run that has made its first piece.
   */
  stopEndedBefore(address, run) {
    // In the order they were started: a run is added at the end.
    const runs = this.runsOn(address);
    for (const earlier of runs.slice(0, Math.max(0, runs.indexOf(run)))) {
      if (!earlier.isAlive || earlier.isStopping || !hasEnded(earlier)) continue;
      this.#stop(earlier, `it has made its last piece, and #${run.from}, started after it, has made its first`);
    }
  }

  /**
   * @param {object} run
   * @param {string} because
   * @param {object} [basis] - What the plan that stops it is made from.
   */
  #stop(run, because, basis) {
    run.stop(basis && Number(run.head) === Number(run.from) ? `${because}${this.#unwrittenNote(run, basis)}` : because);
  }

  /**
   * Said with the stop of a run that wrote nothing: whether anything the plan
   * is made from changed since the plan started it, so a stop of a young run
   * with unchanged inputs is one `grep` away (torrent-tv/meta#478).
   *
   * @param {object} run
   * @param {object} now - The basis of the plan that stops it.
   * @returns {string}
   */
  #unwrittenNote(run, now) {
    const then = this.#startedFrom.get(run);
    if (!then) {
      return "; it wrote nothing, and the plan did not start it";
    }
    const changed = [];
    if (then.windows !== now.windows) changed.push("windows");
    if (then.ready !== now.ready) changed.push(`ready ${then.ready}→${now.ready}`);
    if (then.maxRuns !== now.maxRuns) changed.push(`maxRuns ${then.maxRuns}→${now.maxRuns}`);
    if (then.speedX !== now.speedX) changed.push(`speed ${then.speedX.toFixed(2)}x→${now.speedX.toFixed(2)}x`);
    if (then.firstByteWaitSec !== now.firstByteWaitSec) {
      changed.push(`firstByte ${then.firstByteWaitSec.toFixed(2)}s→${now.firstByteWaitSec.toFixed(2)}s`);
    }
    if (then.killCostSec !== now.killCostSec) changed.push(`kill ${then.killCostSec.toFixed(2)}s→${now.killCostSec.toFixed(2)}s`);
    const age = Math.round(this.now() - run.startedAt);
    return `; it wrote nothing in ${age}ms, and the plan's inputs since it started are ` +
      (changed.length === 0 ? "unchanged" : `changed: ${changed.join(", ")}`);
  }

  /**
   * A run has ended, however it ended. Its stretch goes back to the map — what
   * it finished stays made — and the ending is counted.
   *
   * Wired by whoever builds the run, so that a run built outside this class is
   * still accounted for.
   *
   * @param {import("../encode/EncodeRun.js").RunEnded} ended
   */
  noteEnded(ended) {
    this.#lastState.set(ended.address, ended.run?.state ?? "IDLE");
    // What is kept here is repeated to viewers, so it is the proxy's own words; the process's are in the log.
    if (ended.ending !== ENCODE_EXIT.COMPLETE && (ended.because || ended.lastError)) {
      this.#lastError.set(ended.address, ended.statement ?? ENCODER_FAILED);
    }
    const progress = ended.run?.progress?.snapshot?.();
    if (progress) {
      this.#lastProgress.set(ended.address, progress);
    }
    this.#costs.note(ended);
    if (ended.run) this.#pauseRule.forget(ended.run, ended.address);
    // Exactly one ending is normal — the run reached the end of the stretch it
    // was given and closed its last file. Every other leaves a piece open, and
    // that piece is under this run's OWN working name, so clearing up after it
    // is a name match: no stretch to search and no bytes to judge. Done for
    // every ending, the normal one included, since a run that finished cleanly
    // has nothing under a working name and the sweep then removes nothing.
    this.#segmentCoverage?.clearUpAfter(ended.address, ended.run?.makingTag ?? ended.from);
    this.coverageOf(ended.address).release(ended.run);
    const remaining = this.runsOn(ended.address).filter((run) => run !== ended.run);
    if (remaining.length === 0) {
      this.#runs.delete(ended.address);
    } else {
      this.#runs.set(ended.address, remaining);
    }
    this.#endings.set(ended.ending, (this.#endings.get(ended.ending) ?? 0) + 1);
    this.#noteInputAvailability(ended);
  }

  /**
   * Remember, per output, that its input was not there — and until when nothing
   * is to be placed on it.
   *
   * **Why the plan has to hold this.** A run whose input has gone is not alive,
   * so the plan sees the stretch it held as free and places another run there at
   * once — and the next one dies the same way, because nothing about the state
   * has changed. There WAS a delay for exactly this, doubling from 2 s to 15 s,
   * and it governed only the dead run's own retry while the plan went on placing
   * fresh ones beside it. The comment beside that timer predicted this in as
   * many words and the code did not prevent it. Field 2026-09-12: 2432 ffmpeg
   * starts in 23 minutes, one every 0.57 s, for 61 minutes, against a delay that
   * had long since reached its 15 s cap.
   *
   * So the delay lives where the decision is taken. It is not a cure for the
   * input being away — that is the store's claim being withdrawn and the piece
   * being fetched again — it is what stops one absent input from costing a
   * thousand processes and a quarter of a million log lines while it is away.
   *
   * @param {{ address: string, ending: string }} ended
   * @returns {void}
   */
  #noteInputAvailability(ended) {
    if (ended.ending !== ENCODE_EXIT.INPUT_LOST) {
      // CLEARED ONLY BY PROOF THAT THE INPUT WAS THERE, which is a segment
      // having come out of it. Any other ending was nearly the rule here and is
      // wrong: at the moment of failure several runs end at once, and one of
      // them ending `gone` or `stopped` without producing a thing says nothing
      // about the input — it would have lifted the wait the one beside it had
      // just set, which is the storm again with an extra step.
      const produced =
        ended.firstOutputMs !== null && ended.firstOutputMs !== undefined
          ? true
          : Number.isFinite(ended.reached) && Number.isFinite(ended.from) && ended.reached >= ended.from;
      if (produced) {
        this.#inputLostAttempts.delete(ended.address);
        this.#quietUntil.delete(ended.address);
      }
      return;
    }
    const attempts = (this.#inputLostAttempts.get(ended.address) ?? 0) + 1;
    this.#inputLostAttempts.set(ended.address, attempts);
    const delayMs = Math.min(
      INPUT_QUIET_MAX_MS,
      INPUT_QUIET_BASE_MS * 2 ** Math.min(attempts - 1, 6)
    );
    this.#quietUntil.set(ended.address, this.now() + delayMs);
    this.logger.info(
      `encode-plan on ${ended.address}: its input was not there (attempt ${attempts}) — ` +
      `placing nothing for ${Math.round(delayMs / 1000)}s`
    );
    // THE WAKE-UP, because a plan that refuses to act needs something to ask it
    // again: nothing about the state changes while the data is away, so no event
    // would arrive to reconsider it.
    const timer = setTimeout(() => {
      this.#quietTimers.delete(ended.address);
      this.planSoon();
    }, delayMs);
    timer.unref?.();
    const previous = this.#quietTimers.get(ended.address);
    if (previous) {
      clearTimeout(previous);
    }
    this.#quietTimers.set(ended.address, timer);
  }

  /**
   * Whether this output is still waiting before anything may be placed on it.
   *
   * A boolean rather than the milliseconds left: the figure had one reader and
   * that reader only asked whether it was above zero, so it was a number
   * computed and thrown away. How long the wait is was said when it began.
   *
   * @param {string} address
   * @returns {boolean}
   */
  #isQuiet(address) {
    const until = this.#quietUntil.get(address);
    if (!Number.isFinite(until)) {
      return false;
    }
    if (until - this.now() <= 0) {
      this.#quietUntil.delete(address);
      return false;
    }
    return true;
  }

  /**
   * Forget everything remembered about an output nobody is producing for.
   *
   * Three maps are keyed by address, and an output that goes away leaves an
   * entry in each for the life of the process. Small, and exactly the shape of
   * accumulation this layer was built to remove from the session.
   *
   * @param {string} address
   * @returns {void}
   */
  #forgetInputState(address) {
    this.#inputLostAttempts.delete(address);
    this.#quietUntil.delete(address);
    const timer = this.#quietTimers.get(address);
    if (timer) {
      clearTimeout(timer);
      this.#quietTimers.delete(address);
    }
  }

  /**
   * How runs have ended over the life of this process, by cause.
   *
   * The abnormal classes are meant to stand at zero. Without the count,
   * "we understand why it ended" is indistinguishable from "we noticed it once".
   *
   * @returns {Record<string, number>}
   */
  endings() {
    /** @type {Record<string, number>} */
    const tally = {};
    for (const ending of Object.values(ENCODE_EXIT)) {
      tally[ending] = this.#endings.get(ending) ?? 0;
    }
    return tally;
  }

  /**
   * One line saying what this proxy is encoding and whether anybody is waiting.
   *
   * `waiting` is the point of it: a proxy with encoders running and a viewer
   * still stopped at a segment nobody is making is the failure this layer was
   * built to remove, and it is visible here rather than inferred from a log.
   *
   * @returns {string}
   */
  describe() {
    const parts = [];
    for (const address of new Set([...this.#demand.addresses(), ...this.#runs.keys()])) {
      const coverage = this.coverageOf(address);
      const stated = this.#demand.mapOn(address);
      const windows = stated.map((zone) => ({ from: zone.from, to: zone.to }));
      const waiting = firstUnmetWant(coverage, windows);
      const runs = this.runsOn(address)
        .map((run) => `#${run.head}..#${run.to}@${run.speedX.toFixed(1)}x`)
        .join(" ");
      // The zones as they were stated, with their order, so a plan that is
      // working at the wrong end of the film is visible rather than inferred.
      const zones = [...stated]
        .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0) || left.from - right.from)
        .map((w) => `p${w.priority ?? 0}:#${w.from}..#${w.to}`)
        .join(" ");
      // THE WHOLE ADDRESS. Cut to sixty characters, every output of one film
      // printed the same string — the picture, its quality steps and each
      // soundtrack are told apart only by the tail — so three lines of this
      // could not be matched to the three things they describe. Read on
      // 2026-09-07 while accounting for a session that produced nothing, and
      // the accounting had to be done by which line carried a run.
      //
      // And WHAT THE DISK HOLDS beside what is proven closed. They are two
      // different statements: files with nothing proving them closed reads as a
      // reporting fault, no files at all reads as an output yet to be made, and
      // the difference decides where to look.
      const held = this.#segmentCoverage ? this.#segmentCoverage.filesHeld(address) : -1;
      // AND WHETHER THE MAP IS BEING SERVED IN ITS OWN ORDER. The zones say
      // what matters most; this says what the viewer actually waited for, by
      // band. Waits at `now` are the ones that cost a spinner, and until this
      // existed there was no figure anywhere saying whether the urgent zone was
      // served first — the map could have been read backwards and every line
      // above would have looked the same.
      const served = this.#describeWaits(address);
      parts.push(
        `${address} ready=${coverage.stats().ready}` +
        `${held < 0 ? "" : ` of ${held} file(s) on disk`} ` +
        `zones=[${zones}] runs=[${runs}] ` +
        `waiting=${waiting === null ? "nobody" : `#${waiting}`}` +
        `${served ? ` served[${served}]` : ""}`
      );
    }
    const tally = this.endings();
    const endings = Object.entries(tally)
      .map(([cause, count]) => `${cause}=${count}`)
      .join(" ");
    return `encode: ${parts.length === 0 ? "nothing wanted" : parts.join(" | ")} :: endings ${endings}`;
  }
}
