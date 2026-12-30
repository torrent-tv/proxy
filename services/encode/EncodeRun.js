/**
 * @file One running encoder: its process, the stretch it was given, where it
 * has got to, and how it ended.
 *
 * Until now a run was ten fields on a session — the process, the run state, the
 * directory, the start and end numbers, a generation counter, the superseded
 * processes, the run number, its label, its argument list — and there could be
 * exactly one of them, because there was nowhere to put a second. It is an
 * object here so that an output can have as many as the machine affords, and so
 * that a run belongs to a STRETCH of an output rather than to a viewer.
 *
 * **The identity check disappears with the fields.** Every handler used to open
 * with "is this still the session's process", because a replaced run's exit
 * would otherwise write the session's error, its state and its failure tally —
 * one set of fields for however many processes had lived. A run writes its own
 * state and nothing else's, so a predecessor dying after its replacement has
 * spawned can no longer be mistaken for the current run failing. That mistake
 * cost a hardware encoder: on any host with one, every seek downgraded the
 * proxy to libx264 for good.
 *
 * **A run has an end.** Neither `-to` nor `-t` appeared anywhere in the
 * arguments this proxy built, so every run went until something killed it from
 * outside. Given an end it finishes by itself, and two runs on one output
 * cannot write over each other because their stretches do not overlap.
 *
 * **Every start and every end is recorded, with its cause** (required by the
 * user 2026-09-04, because abnormal endings are frequent here). Exactly one
 * ending is normal: the run reached the end of the stretch it was given and
 * exited by itself. Every other ending, our own kill included, is abnormal and
 * says so — with the code, the signal, how far it got, how long it lived, and
 * what was cleared up after it.
 *
 * **Nothing here decides anything.** Where a run belongs, whether it should be
 * moved and whether it should exist at all are `EncodePlan`'s, from numbers.
 * What to do about an ending — fall back to software, wait for the input to
 * come back, stop retrying a position that keeps failing — belongs to whoever
 * owns the output. This carries a decision out and reports what happened.
 */

import { performance } from "node:perf_hooks";

import { isStated } from "../../utils/own-words.js";

import { ENCODE_RUN_EVENT, ENCODE_RUN_STATE, INITIAL_RUN_STATE, nextState } from "./encode-run-state.js";
import { classifyEncodeExit, ENCODE_EXIT } from "./encode-exit.js";
import { workDeltaBetween } from "./encoder-readings.js";
import { RunClock } from "./RunClock.js";
import { RunProgress } from "./RunProgress.js";

/** Microseconds in a second, as ffmpeg's `out_time_ms` counts them. */
const MICROSECONDS_PER_SECOND = 1_000_000;

/** What an answer says of an encoder that did not start or ended with an error. What it printed is for the log. */
export const ENCODER_FAILED = "ffmpeg failed for this transcode session.";


/**
 * @typedef {object} RunEnded
 * @property {EncodeRun} run - The run itself. It has no name: what identifies
 *   it is that it IS itself, and what identifies it in a line is its output and
 *   the stretch it was given, which no other live run of that output holds.
 * @property {string} address
 * @property {string} ending - One of {@link ENCODE_EXIT}.
 * @property {string | null} publicationCode - The closed-piece refusal category, separate from the process exit.
 * @property {string} because - Why, in words, including who asked when we did. It may quote the process.
 * @property {string | null} statement - What the proxy itself says of this ending, which an answer may repeat; null where
 *   the words of the ending come from elsewhere.
 * @property {number | null} code
 * @property {string | null} signal
 * @property {number} from
 * @property {number} to
 * @property {number} reached - The last number it finished, or `from - 1` when
 *   it finished none.
 * @property {number} livedMs
 * @property {number | null} [firstNamedMs] - Spawn to the moment the encoder
 *   named its first closed piece, less the time it was paused before then: the
 *   open of its input plus that one piece's encoding, without the wait for the
 *   following piece that publication adds.
 * @property {number | null} [firstNamedWallMs] - The same on the wall clock,
 *   pauses included: what the viewer waited.
 * @property {number | null} [firstOutputWallMs] - Spawn to the first output on
 *   the wall clock; `firstOutputMs` leaves the pauses out.
 * @property {number} [stoppedMs] - How long the run was paused in all.
 * @property {boolean} normal - Whether this ending is the expected one.
 * @property {string} lastError - The last thing ffmpeg said on stderr.
 * @property {string | null} provenName - The last piece this run named while it
 *   was still running normally, and therefore the last one it is known to have
 *   finished. Anything on disk beyond it was open when the run ended, whatever
 *   ended it. Null where the run named nothing.
 */

/**
 * The last number this run was given, or Infinity when it was given no end.
 *
 * ONE reading of one convention. "No end" is written as a `to` below `from` —
 * the session layer returns -1 for it and the log prints `#-1` — and every place
 * that has to compare against it read that for itself. One place did not: the
 * coverage map was handed the raw -1, `Math.max(from, -1)` made the claim one
 * segment long, and the plan then saw the rest of the film as free. Field,
 * 2026-09-05: an encoder was started and killed every five seconds, each one
 * producing 0-2 segments, for as long as anybody watched.
 *
 * @param {{ from: number, to: number }} run
 * @returns {number}
 */
export function endOfRun(run) {
  const from = Number(run?.from);
  const to = Number(run?.to);
  return Number.isInteger(to) && to >= from ? to : Number.POSITIVE_INFINITY;
}

export class EncodeRun {
  /** @type {import("node:child_process").ChildProcess | null} */
  #process = null;

  /** @type {string} */
  #state = INITIAL_RUN_STATE;

  /** Numbers this run has finished. @type {Set<number>} */
  #produced = new Set();

  /** @type {number} */
  #startedAt = 0;

  /** Half a name left over from the last chunk of the encoder's own channel. */
  #closedTail = "";
  #pendingClosed = null;
  /**
   * The last closed piece when this run was stopped, published once the file
   * the muxer flushes after it is named — the file that says where the next
   * keyframe's leading pictures end it — or at the exit when none is.
   */
  #pendingAtStop = null;
  #closedTimings = new Map();
  /** When the encoder named each closed piece on its channel, until it is published. */
  #namedAt = new Map();
  /**
   * What the run's own clock said when the encoder named each closed piece, until
   * it is published: the moment, the run's own working time and the monotonic
   * time. A piece's speed reading is taken from this, not from when it is
   * published (torrent-tv/meta#414).
   * @type {Map<string, { at: number, workingMs: number, monotonicAt: number }>}
   */
  #closedAt = new Map();
  #publicationError = null;
  #publicationCode = null;
  #publicationStatement = null;
  #inputTruncated = false;
  #stderrReadTail = "";
  #processExited = false;
  /** When the process ended, which its last files may be answered after. */
  #goneAt = 0;
  /**
   * What the encoder's channel, our stop and the process's end have said and is not answered yet, in the order it came: a
   * file is read and proved in turns with the rest of the thread, and what comes meanwhile waits for it (`#arrive`).
   * @type {Array<Generator<Promise<unknown>, void>>}
   */
  #arrived = [];
  /** Whether an arrival is being answered. */
  #answering = false;
  /** Whether the names being answered came after our stop: the encoder's flush. `#stopping` is true from the stop itself. */
  #flushing = false;

  /**
   * The last piece named on the ready channel while the run was still running
   * normally — the last one it is KNOWN to have finished.
   *
   * "The encoder named it" was taken to mean "it is whole". That is true of the
   * file and false of the span. On SIGTERM ffmpeg writes out the piece it had
   * open and names it like any other; killed harder, or dying on its own, it
   * leaves that piece unnamed and half-written. Both are readable, and neither
   * covers the span its number promises. Field 2026-09-06: a run stopped
   * mid-piece left `segment-00010.mp4` holding 3.92 s of the 5.589 s the
   * playlist gives #10, and the viewer's picture jumped 1.5 s at 1:02; the
   * soundtrack did the same at 17.5 s, 2.8 s wide, in the same session.
   *
   * Recorded by WHEN the name arrives, so nothing is read and no span is
   * measured: a name that arrives after the stop was ordered is the flush and
   * does not count as proof. A piece genuinely closed in the moment between the
   * last normal name and the stop is then made a second time — the cheaper of
   * the two errors, since the other is a hole the viewer sees.
   *
   * @type {string | null}
   */
  #provenName = null;

  /**
   * When this run was told to stop, so the death itself can be priced.
   *
   * The plan weighs moving an encoder against letting it drive on, and dying is
   * one of the terms. It was measured in the field at 430-729 ms — larger than
   * the start it is added to — by a log line that lived in the one place that
   * killed a run. That place is gone, so the run times its own death.
   */
  #stopOrderedAt = 0;

  /**
   * When the first thing this run ever produced appeared.
   *
   * The other term the plan needs: a run started where nothing is downloaded
   * waits for the swarm before it can encode a frame, and that wait is the
   * largest part of what a restart costs. Nothing measured it before.
   */
  #firstOutputAt = 0;

  /**
   * When the encoder first NAMED a closed piece of its own stretch. A piece is
   * published only once the next one is named, so the first output above holds
   * two pieces' encoding; this holds one, and is what an open is read from.
   */
  #firstNamedAt = 0;

  /** How long the run had been paused when each of the two above was taken. */
  #stoppedBeforeFirstOutput = 0;
  #stoppedBeforeFirstNamed = 0;

  /**
   * Where the run's last measured piece ended: the film end of its piece on the
   * output's timeline (the run's own start before any), the run's working time
   * when that piece was named closed, and the monotonic time of that moment.
   * The next reading is measured from here. `atRunStart` is true while that is
   * the run's start: the piece measured from it is the run's first, and its
   * working time holds the run's open.
   */
  #lastReadingEnd = null;

  /** When the run was built, which the idle time of the first piece's line is counted from. */
  #builtAt = 0;

  /**
   * `fromClosedPiece` is true when the reading's baseline is the close of an
   * earlier piece of this run. It is false only for an audio-only run's first
   * piece, whose baseline is the run's start and from whose working time the
   * run's open is taken off (`openTakenOffSeconds`). A picture's first piece
   * gives no reading.
   * @type {{ speed: number, at: number, fromClosedPiece: boolean, openTakenOffSeconds?: number } | null}
   */
  #speedReading = null;

  /** @type {boolean} */
  #stopping = false;

  /** @type {string} */
  #stopReason = "";

  /** @type {boolean} */
  #ended = false;

  /**
   * Whether this platform refuses to suspend a process.
   *
   * Asked once and remembered: `SIGSTOP` does not exist on Windows, and asking
   * again every look-ahead pass would log the same refusal for the life of the
   * run.
   * @type {boolean}
   */
  #pauseUnsupported = false;

  /**
   * @param {object} params
   * @param {string} params.address - The output this run makes segments of.
   * @param {import("./Encoder.js").Encoder} params.encoder
   * @param {number} params.from - First segment number it is to make.
   * @param {number} params.to - Last segment number it is to make, inclusive;
   *   below `from` means it was given no end.
   * @param {() => string[]} params.buildArgs - The full argument list for this
   *   run. Supplied rather than built here: what to map, where to read from and
   *   how to cut belong to whoever knows the source, and this owns the process.
   * @param {(args: string[]) => import("node:child_process").ChildProcess} params.spawn
   * @param {import("../../utils/logger.js").ProxyLogger} params.logger
   * @param {() => number} [params.now]
   * @param {() => number} [params.monotonicNow]
   * @param {(ended: RunEnded) => void} [params.onEnded]
   * @param {(reading: { speed: number, at: number, workSeconds: number, workingSeconds: number, fromClosedPiece: boolean, openTakenOffSeconds?: number }) => void} [params.onSpeedMeasured] -
   *   Told each time this run has measured its processing speed, once per
   *   reading. `fromClosedPiece` is true when the reading's baseline is the
   *   close of an earlier piece of this run, false for an audio-only run's first
   *   piece, whose baseline is the run's start and whose reading has the run's
   *   open taken off (`openTakenOffSeconds`).
   * @param {() => void} [params.onFirstPieceClosed] - Called when the run's first
   *   piece is measured and gives no reading (`onSpeedMeasured` is not called), so
   *   that the host marks what was running at that close.
   * @param {() => number | null} [params.audioOpenSeconds] - The open of this run's
   *   output measured apart from the run, which only an audio-only output has: the
   *   host's audio reading of its codec and operation. Null where none is known.
   * @param {(name: string, following: string | null) => string | null} [params.onClosed] - Called with the
   *   WORKING name of every piece the encoder has finished writing, as the
   *   encoder itself names it on its own channel, and answers with the name that
   *   piece is served under — because making it servable is a rename, and only
   *   whoever owns the disk can perform one.
   * @param {boolean} [params.publishesAlone] - Its pieces take nothing from the
   *   file closed after them (a re-encoded picture, or sound served on its own),
   *   so each is published on its own line once the completeness check proves it
   *   whole, instead of when the next file closes (torrent-tv/meta#178).
   * @param {(name: string) => void} [params.onTail] - Called with the working
   *   name of a file this run closed but will not publish: past its last cut, or
   *   flushed when it was stopped. It begins with the next keyframe.
   * @param {(index: number) => void} [params.onProduced] - Called with every
   *   segment number this run has closed, as it closes it.
   * @param {(progress: object) => void} [params.onProgress] - Called with this
   *   run's progress on the source timeline after every `-progress` report.
   * @param {() => number | null} [params.lastSegmentIndex] - The film's last
   *   segment number, for telling "reached the end" from "the input dried up".
   *   ffmpeg exits zero for both, and over a torrent it cannot tell them apart.
   * @param {(message: string) => boolean} [params.inputUnavailable] - Whether
   *   ffmpeg's own message names a missing input rather than a bad encode.
   * @param {string} [params.argsDescribed] - The command as one readable line,
   *   kept so a failure can quote what produced it.
   * @param {boolean} [params.usesExplicitCuts] - Whether this run cuts at times
   *   it was given, which decides how a segment is judged finished.
   * @param {string} params.because - Why this encoder is being put on the
   *   machine, in words. Recorded with the argument list: a start whose cause is
   *   not written down cannot be told from any other when several runs exist.
   * @param {(name: string) => number | null} [params.indexOfName] - The number
   *   a closed piece's name carries. How a piece is named belongs to the format
   *   that writes it, so it arrives as a plain function rather than this class
   *   knowing any naming.
   * @param {number} [params.startSeconds] - Where this run begins on the source timeline.
   * @param {(index: number) => number | null} [params.pieceEndSeconds] - Where
   *   piece `index` ends on the same timeline `startSeconds` is taken from; its
   *   owner knows the timeline. A speed reading is the film between two such
   *   ends. Not finite: the piece gives no reading.
   * @param {number | null} [params.totalSeconds] - Source duration when known.
   */
  constructor({
    address,
    encoder,
    from,
    to,
    makingTag = String(from),
    buildArgs,
    spawn,
    logger,
    now,
    onEnded,
    onSpeedMeasured,
    onWorkReading,
    onFirstPieceClosed,
    audioOpenSeconds,
    onClosed,
    publishesAlone = false,
    onTail,
    onProgress,
    onProduced,
    lastSegmentIndex,
    inputUnavailable,
    argsDescribed = "",
    usesExplicitCuts = false,
    indexOfName,
    startSeconds = 0,
    pieceEndSeconds,
    totalSeconds = null,
    monotonicNow,
    because = "no reason was given"
  }) {
    this.address = address;
    this.encoder = encoder;
    this.from = from;
    this.to = to;
    this.makingTag = makingTag;
    this.buildArgs = buildArgs;
    this.spawnProcess = spawn;
    this.logger = logger;
    this.now = typeof now === "function" ? now : Date.now;
    this.monotonicNow = typeof monotonicNow === "function" ? monotonicNow : () => performance.now();
    this.progress = new RunProgress({ startSeconds, totalSeconds, now: this.now, monotonicNow: this.monotonicNow });
    /** Where this run's time went: its own work, or waiting, or stopped. */
    this.clock = new RunClock({ now: this.now });
    this.#builtAt = this.now();
    this.#lastReadingEnd = { filmEndSeconds: startSeconds, workingMs: 0, monotonicAt: this.monotonicNow(), atRunStart: true };
    this.pieceEndSeconds = typeof pieceEndSeconds === "function" ? pieceEndSeconds : () => null;
    this.onEnded = typeof onEnded === "function" ? onEnded : () => {};
    this.onProgress = typeof onProgress === "function" ? onProgress : () => {};
    this.onProduced = typeof onProduced === "function" ? onProduced : () => {};
    this.onSpeedMeasured = typeof onSpeedMeasured === "function" ? onSpeedMeasured : () => {};
    this.onWorkReading = onWorkReading;
    this.onFirstPieceClosed = typeof onFirstPieceClosed === "function" ? onFirstPieceClosed : () => {};
    this.audioOpenSeconds = typeof audioOpenSeconds === "function" ? audioOpenSeconds : () => null;
    // Told the NAME of every piece the encoder has closed. The name is the
    // proof it is whole; nothing else here can prove that.
    this.onClosed = typeof onClosed === "function" ? onClosed : (name) => name;
    this.onTail = typeof onTail === "function" ? onTail : () => {};
    this.publishesAlone = publishesAlone === true;
    this.lastSegmentIndex = typeof lastSegmentIndex === "function" ? lastSegmentIndex : () => null;
    this.inputUnavailable = typeof inputUnavailable === "function" ? inputUnavailable : () => false;
    this.argsDescribed = argsDescribed;
    this.usesExplicitCuts = usesExplicitCuts === true;
    this.indexOfName = typeof indexOfName === "function" ? indexOfName : () => null;
    /** The last thing ffmpeg said on stderr, which is what a failure is explained by. */
    this.lastError = "";
    /**
     * How far after the start it was asked for this run's segment muxer counts
     * its cuts from, in seconds. The muxer measures every cut from its first
     * reference packet, and a copied stream's first packet lies up to one frame
     * after the requested start, so every piece of the run ends that much later
     * than its cut. `null` until the run's first piece has closed
     * (`piece-completeness.js`, `cutShiftOf`).
     */
    this.cutShiftSeconds = null;
    // EXISTING IS RUNNING. There is no moment at which a built run is not yet a
    // process, so there is no second act for two owners to perform.
    this.#begin(because);
  }

  /** @returns {string} */
  get state() {
    return this.#state;
  }

  /**
   * This run's processing speed: film made over its own working time since the
   * last baseline, with the time its input waited and the time it was stopped
   * taken out (`RunClock`). Zero until a closed piece has enough progress data.
   *
   * @returns {number}
   */
  get speedX() {
    return this.#speedReading?.speed ?? 0;
  }

  /**
   * The processing speed, its produced media and active working time, with
   * the measurement time; null before a piece supplies a measured interval.
   * `fromClosedPiece` is true when the reading's baseline is the close of an
   * earlier piece of this run, false only for an audio-only run's first piece,
   * whose baseline is the run's start and from whose working time the run's
   * open is taken off (`openTakenOffSeconds`). A picture's first piece gives no
   * reading.
   *
   * @returns {{ speed: number, at: number, workSeconds: number, workingSeconds: number, fromClosedPiece: boolean, openTakenOffSeconds?: number } | null}
   */
  get speedReading() {
    return this.#speedReading === null ? null : { ...this.#speedReading };
  }

  /**
   * Spawn to the moment the encoder named its first closed piece, with the
   * time it was paused left out and on the wall clock; both null before one
   * is named. The open of its input is derived from it.
   *
   * @returns {{ firstNamedMs: number | null, firstNamedWallMs: number | null }}
   */
  get firstNamed() {
    if (!(this.#firstNamedAt > 0 && this.#startedAt > 0)) return { firstNamedMs: null, firstNamedWallMs: null };
    const wall = this.#firstNamedAt - this.#startedAt;
    return { firstNamedMs: wall - this.#stoppedBeforeFirstNamed, firstNamedWallMs: wall };
  }

  /** @returns {number} When it was spawned, or 0 before that. */
  get startedAt() {
    return this.#startedAt;
  }

  /**
   * The process itself, for the two things only a handle can answer: whether it
   * has exited, and its pid. Nothing outside may kill it — that is `stop`, which
   * records the cause.
   *
   * @returns {import("node:child_process").ChildProcess | null}
   */
  get process() {
    return this.#process;
  }

  /**
   * The next number this run will produce.
   *
   * Its position, and the figure the plan compares against what is already
   * covered. Before it has finished anything that is where it started.
   *
   * @returns {number}
   */
  get head() {
    let head = this.from;
    while (this.#produced.has(head)) {
      head += 1;
    }
    return head;
  }

  /**
   * The last number it finished, or one before its start when it finished none.
   *
   * @returns {number}
   */
  get reached() {
    return this.head - 1;
  }

  /**
   * The last piece this run named while it was running normally.
   *
   * Its own statement that a piece is whole, and the only thing that can say so:
   * a piece cut short still decodes, so its contents cannot be asked. Whatever
   * lies beyond this name was open when the run ended, and that is what the
   * clearing-up after a run reads.
   *
   * @returns {string | null}
   */
  get provenName() {
    return this.#provenName;
  }

  /** @returns {number[]} */
  get produced() {
    return [...this.#produced].sort((left, right) => left - right);
  }

  /**
   * Whether this run can still produce.
   *
   * A run told to stop cannot, whatever its process is still doing about the
   * signal: the exit arrives a turn or two later, and until then everything
   * asking "is anything encoding" would be answered yes by a run that is on its
   * way out — and a caller deciding whether to start one would decide not to.
   *
   * @returns {boolean}
   */
  get isAlive() {
    return this.#process !== null && !this.#ended && !this.#stopping;
  }

  /**
   * Whether it has been told to stop and its exit has not arrived yet.
   *
   * Asked by whoever sweeps for runs that ended without saying so: this one is
   * going to say so.
   *
   * @returns {boolean}
   */
  get isStopping() {
    return this.#stopping && !this.#ended;
  }

  /** Install the trace observer at spawn, before the first child event. */
  observeWork(work, running) {
    this.work = work;
    this.#lastReadingEnd.scope = work.capture(running);
  }

  /** An input read of this run starts waiting for bytes; see {@link RunClock}. */
  inputWaitBegins() {
    this.clock.inputWaitBegins();
    this.work?.block("starved");
  }

  /** An input read of this run has its bytes. */
  inputWaitEnds() {
    this.clock.inputWaitEnds();
    if (!this.clock.waitingForInput) this.work?.unblock("starved");
  }

  /** @returns {boolean} Whether an input read of this run is waiting for bytes now. */
  get isWaitingForInput() {
    return this.clock.waitingForInput;
  }

  /** @returns {boolean} Whether it is stopped where it stands, producing nothing. */
  get isSuspended() {
    return this.#state === ENCODE_RUN_STATE.SUSPENDED;
  }

  /**
   * Put the process on the machine, and say why.
   *
   * PRIVATE, AND CALLED ONCE, from the constructor. It was public until
   * 2026-09-10, and two places called it: the session manager built a run and
   * started it, then handed it back to the orchestrator, which started it
   * again. Every run of every session therefore had TWO ffmpeg processes on one
   * output writing one set of names — 207 runs against 414 spawns in the field
   * logs of 08-10 September, without a single exception. Only the second was
   * reachable afterwards, because this line overwrote the reference to the
   * first, so `stop` killed one and the other ran on: measured 105 seconds past
   * its own run's death, eleven processes writing at once on a four-core host
   * whose budget said three.
   *
   * The guard against that is not a check but the absence of a second act: a
   * run exists means its process is running, so there is nothing anybody can
   * call twice.
   *
   * The reason is not decoration: a start whose cause is not recorded cannot be
   * told from any other start when several runs exist at once, and the argument
   * list alone does not say whether this was a first open, a viewer's seek, a
   * quality step or a move off covered material.
   *
   * @param {string} because
   */
  #begin(because) {
    const args = this.buildArgs();
    this.#startedAt = this.now();
    this.logger.info(
      `encode-run #${this.from}..#${this.to} of ${this.address} ` +
      `by ${this.encoder?.name ?? "?"}: ${because} ` +
      `:: ffmpeg ${this.argsDescribed || args.join(" ")}`
    );
    this.#process = this.spawnProcess(args);
    this.#transition(ENCODE_RUN_EVENT.SPAWNED);
    this.#wire(this.#process);
  }

  /**
   * Everything the process says about itself: how far it has got, how fast, and
   * what went wrong.
   *
   * No handler asks whether this process is still the current one. It writes
   * this run's own fields and nothing shared, so a predecessor still dying
   * after its replacement has spawned cannot be mistaken for the current run.
   *
   * @param {import("node:child_process").ChildProcess} process
   */
  #wire(process) {
    // The process owns this listener even between admitted input writes.
    process.stdin?.on("error", (error) => {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError ||= message;
      this.logger.warn(`ffmpeg input #${this.from}..#${this.to} of ${this.address}: ${message}`);
    });
    process.stdout?.on("data", (chunk) => this.#readProgress(String(chunk)));
    // THE CHANNEL THE ENCODER NAMES ITS FINISHED PIECES ON.
    //
    // A name arrives here when ffmpeg CLOSES the file, so the name is proof the
    // piece is whole — measured on the addon host 2026-09-05. Nothing else can
    // prove it: a file on disk may still be being written, and the only other
    // evidence available was the existence of the NEXT file, which never comes
    // for the last piece of a run.
    //
    // Lines can arrive split, so what is left over is kept for the next chunk.
    process.stdio?.[3]?.on("data", (chunk) => this.#readClosedPieces(String(chunk)));
    process.stderr?.on("data", (chunk) => {
      const line = String(chunk).trim();
      if (line.length > 0) {
        this.lastError = line;
        const errorText = this.#stderrReadTail + String(chunk);
        // A failed seek leaves the demuxer wherever it stood, so what follows is
        // not the stretch asked for and is never published (torrent-tv/meta#151).
        this.#inputTruncated ||= /Stream ends prematurely|Input\/output error|Error during demuxing|Seek failed/i.test(errorText);
        this.#stderrReadTail = errorText.slice(-512);
        this.logger.warn(`ffmpeg #${this.from}..#${this.to} of ${this.address}: ${line}`);
      }
    });
    process.on("error", (error) => {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = message;
      this.#arrive(this.#unstarted(message));
    });
    // `close` follows drained stdio; `exit` can precede the final filename.
    process.on("exit", () => { this.#processExited = true; this.work?.exited(); });
    process.on("close", (code, signal) => {
      this.#goneAt = this.now();
      this.#arrive(this.#exited(code, signal));
    });
  }

  /**
   * ffmpeg's `-progress` stream: `key=value` lines, one block per report.
   *
   * @param {string} text
   */
  #readProgress(text) {
    for (const line of text.split(/\r?\n/)) {
      const normalized = line.trim();
      if (!normalized) {
        continue;
      }
      const separator = normalized.indexOf("=");
      if (separator <= 0) {
        continue;
      }
      const key = normalized.slice(0, separator);
      const value = normalized.slice(separator + 1);
      if (key === "out_time_ms") {
        const numeric = Number(value);
        if (Number.isFinite(numeric) && numeric >= 0) {
          this.#reportProgress({ processedSeconds: numeric / MICROSECONDS_PER_SECOND });
        }
      } else if (key === "out_time") {
        this.#reportProgress({ processedSeconds: null, outTime: value });
      }
    }
  }

  #reportProgress(report) {
    // Progress reports tell how far the encoder is; they do not enter the speed
    // reading, which is taken from the pieces it closed (torrent-tv/meta#414).
    this.progress.note(report);
    this.onProgress(this.progress.snapshot());
  }

  /**
   * A segment this run has finished.
   *
   * @param {number} index
   */
  noteProduced(index) {
    if (Number.isInteger(index) && index >= this.from) {
      this.#produced.add(index);
      if (this.#firstOutputAt === 0) {
        this.#firstOutputAt = this.now();
        this.#stoppedBeforeFirstOutput = this.clock.stoppedMs(this.#firstOutputAt);
      }
      if (this.#state === ENCODE_RUN_STATE.STARTING) {
        this.#transition(ENCODE_RUN_EVENT.FIRST_SEGMENT);
      }
      this.onProduced(index);
    }
  }

  /**
   * Names of finished pieces, as the encoder writes them.
   *
   * @param {string} text
   */
  #readClosedPieces(text) {
    this.#closedTail += text;
    const lines = this.#closedTail.split(/\r?\n/);
    // The last piece of the chunk may be half a name; it waits for the rest.
    this.#closedTail = lines.pop() ?? "";
    for (const line of lines) {
      const entry = line.trim();
      const csv = /^"?([^",]+)"?,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(entry);
      const name = csv ? csv[1] : entry;
      if (name.length === 0) {
        continue;
      }
      // Dated as it comes, whenever it is answered.
      const namedAt = this.now();
      this.#namedAt.set(name, namedAt);
      this.#closedAt.set(name, { at: namedAt, workingMs: this.clock.workingMs(namedAt), monotonicAt: this.monotonicNow(),
        scope: this.work?.capture() });
      this.#arrive(this.#closedPiece(name, csv, namedAt, this.clock.stoppedMs(namedAt)));
    }
  }

  /**
   * Answer what has come in the order it came, one at a time. An answer that needs no wait is given in this very turn; one
   * that waits holds back everything after it, so that no name, stop or end comes between the closing of a piece, its proof and
   * its publication.
   *
   * @param {Generator<Promise<unknown>, void>} answer
   */
  #arrive(answer) {
    this.#arrived.push(answer);
    if (!this.#answering) this.#answer();
  }

  #answer(resume = null) {
    this.#answering = true;
    while (this.#arrived.length > 0) {
      const answer = this.#arrived[0];
      let step;
      try {
        step = resume ? resume(answer) : answer.next();
      } catch (error) {
        // The process stays up after an error nobody expected (`bin/cli.js`), and so does what came after it.
        this.#arrived.shift();
        this.#answering = false;
        if (this.#arrived.length > 0) queueMicrotask(() => { if (!this.#answering) this.#answer(); });
        throw error;
      }
      resume = null;
      if (!step.done) {
        step.value.then(value => this.#answer(held => held.next(value)), error => this.#answer(held => held.throw(error)));
        return;
      }
      this.#arrived.shift();
    }
    this.#answering = false;
  }

  /**
   * One name on the encoder's channel.
   *
   * @param {string} name
   * @param {RegExpExecArray | null} csv
   * @param {number} namedAt - When it came.
   * @param {number} stoppedByThenMs - How long the process had been stopped by then: a pause that comes while the files before
   *   it are read is not part of what it took to name it.
   */
  *#closedPiece(name, csv, namedAt, stoppedByThenMs) {
    if (this.#publicationError) return;
    if (this.#flushing) {
      // Flushed by our stop. Never published; it tells where the piece closed
      // before the stop ends, and it begins with the next keyframe.
      if (this.#pendingAtStop !== null) {
        const pending = this.#pendingAtStop;
        this.#pendingAtStop = null;
        yield* this.#publishClosed(pending, name, { quiet: true });
      }
      yield* waited(this.onTail(name));
      return;
    }
    if (csv) {
      this.#closedTimings.set(name, {
        endMicros: BigInt(Math.round(Number(csv[3]) * 1_000_000))
      });
    }
    // A subsequent closed file proves the previous one reached a cut.
    // The last file can instead have been flushed by an input failure.
    if (this.#pendingClosed !== null) {
      yield* this.#publishClosed(this.#pendingClosed, name);
    }
    if (this.#publicationError) return;
    const index = this.indexOfName(name);
    if (this.#firstNamedAt === 0 && Number.isInteger(index) && index >= this.from) {
      this.#firstNamedAt = namedAt;
      this.#stoppedBeforeFirstNamed = stoppedByThenMs;
    }
    const endOfWork = Number.isFinite(endOfRun(this)) ? this.to : this.lastSegmentIndex();
    // A packet crossing the final cut can flush a following file. It may
    // complete its predecessor, but no unadmitted interval can be published.
    if (Number.isInteger(index) && Number.isInteger(endOfWork) && index > endOfWork) {
      yield* waited(this.onTail(name));
      this.#closedTimings.delete(name);
      this.#pendingClosed = null;
      return;
    }
    // A PIECE THAT NEEDS NOTHING AFTER IT does not wait for the next file:
    // the completeness check reads its own bytes and decides whether it
    // reached its cut. Waiting for the next file cost the viewer that file's
    // whole encode — 5.6 s after a seek on the field's AVI, where the picture
    // stood 13.2 s (torrent-tv/meta#178). One it cannot prove yet waits as
    // before; the file after it publishes it or the stop judges it.
    if (this.publishesAlone && (yield* this.#publishClosed(name, null, { tentative: true }))) {
      this.#pendingClosed = null;
      return;
    }
    this.#pendingClosed = name;
  }

  *#publishClosed(name, following = null, { quiet = false, tentative = false } = {}) {
      // Read before the `finally` below deletes it: a reading is dated by the
      // close of its piece, not by its publication.
      const closedAt = this.#closedAt.get(name) ?? null;
      // ITS SERVED NAME, which is what whoever owns the disk gives it in answer.
      // ffmpeg writes a piece under a working name and reports that; the piece
      // becomes servable by being renamed, and everything below works in the
      // name a request can actually ask for.
      let served;
      try {
        served = yield* waited(this.onClosed(name, following, this.#closedTimings.get(name) ?? null,
          { tentative, namedAt: this.#namedAt.get(name) ?? null }));
      } catch (error) {
        if (quiet || this.#stopping) {
          // A piece closed before our stop that cannot be proved whole is not
          // published, and it is not a failure of the run, also where that is
          // found only after the stop: it is made again where it is wanted.
          this.logger?.warn?.(`encode-run #${this.from}..#${this.to} on ${this.address}: ${name} closed before the stop is not published: ` +
            `${error instanceof Error ? error.message : String(error)}`);
          return false;
        }
        this.#publicationError = error instanceof Error ? error.message : String(error);
        this.#publicationCode = error?.code ?? null;
        this.#publicationStatement = isStated(error) ? this.#publicationError : null;
        this.lastError = this.#publicationError;
        // A refused closed piece must release this run's claim now, rather
        // than keep its viewer waiting until the rest of the film is encoded.
        this.#continue();
        this.#signal("SIGTERM");
        return false;
      } finally {
        // A piece not proved whole on its own keeps its timing for the file
        // after it.
        if (!tentative || served) {
          this.#closedTimings.delete(name);
          this.#namedAt.delete(name);
          this.#closedAt.delete(name);
        }
      }

      if (!served) return false;
      this.#measureSpeed(this.indexOfName(served), closedAt);
      if (!this.#flushing) {
        this.#provenName = served;
      }
      // WHAT THIS RUN HAS MADE IS THIS RUN'S OWN FACT, and this channel is where
      // it learns it. It used to be told from outside, by whoever listed the
      // output directory — which every run of an output shares — so a run
      // inherited every number any other run had ever left there. Field
      // 2026-09-06: a run beginning at the piece for 3:39 reported "reached #20
      // (483 segment(s))", having produced none of them, and its head therefore
      // described somebody else's work. Both the claim it holds and the cleanup
      // after it read that head.
      const index = this.indexOfName(served);
      if (Number.isInteger(index)) {
        this.noteProduced(index);
      }
      return true;
  }

  /**
   * A published piece gives a reading: the film between its end on the
   * output's timeline and where the last measured piece ended, over the run's
   * own working time between the moments the two pieces were named closed.
   * Input waits and stops are not working time (`RunClock`); progress reports do
   * not enter it. No reading when the end of the piece is unknown or no film or
   * no working time lies between the two, and the baseline stays where it was.
   *
   * The run's first piece is the one whose baseline is the run's start, and its
   * working time holds the run's open, which the forecast adds as its own term and
   * the learned costs must not count again. A picture's first piece therefore gives
   * no reading: its open is derived from that piece (`EncodeRuns.#noteOpen`). An
   * audio-only run's first piece gives a reading with the open of its output,
   * measured apart from the run (`audioOpenSeconds`), taken off; with no such open
   * or no working time left after it, it gives none.
   *
   * @param {number | null} index - The published piece's number.
   * @param {{ at: number, workingMs: number, monotonicAt: number } | null} closedAt - When it was named closed.
   */
  #measureSpeed(index, closedAt) {
    if (closedAt === null) {
      return;
    }
    const filmEndSeconds = Number(this.pieceEndSeconds(index));
    if (!Number.isFinite(filmEndSeconds)) {
      return;
    }
    const last = this.#lastReadingEnd;
    const work = workDeltaBetween(
      { producedSeconds: last.filmEndSeconds, workingMs: last.workingMs },
      { producedSeconds: filmEndSeconds, workingMs: closedAt.workingMs });
    if (work === null) {
      return;
    }
    this.#lastReadingEnd = { filmEndSeconds, workingMs: closedAt.workingMs, monotonicAt: closedAt.monotonicAt,
      scope: closedAt.scope, atRunStart: false };
    const capture = { captureOwner: "proxy-encoder", captureClock: "performance", captureClockEpoch: performance.timeOrigin,
      captureStartedAtMonotonic: last.monotonicAt, captureCompletedAtMonotonic: closedAt.monotonicAt };
    if (!last.atRunStart) {
      this.#speedReading = { speed: work.workSeconds / work.workingSeconds, at: closedAt.at, ...work,
        fromClosedPiece: true, ...capture };
      this.onWorkReading?.(this.speedReading, last.scope, closedAt.scope);
      this.onSpeedMeasured(this.speedReading);
      return;
    }
    const idleSeconds = Math.max(0, (closedAt.at - this.#builtAt) / 1000 - work.workingSeconds);
    const open = this.audioOpenSeconds();
    const lead = `encode-run #${this.from}..#${this.to} on ${this.address}: first piece`;
    const left = `${idleSeconds.toFixed(3)}s waiting for input or stopped left out`;
    if (Number.isFinite(open) && open >= 0 && work.workingSeconds > open) {
      const workingSeconds = work.workingSeconds - open;
      this.#speedReading = { speed: work.workSeconds / workingSeconds, at: closedAt.at, workSeconds: work.workSeconds,
        workingSeconds, fromClosedPiece: false, openTakenOffSeconds: open, ...capture };
      this.logger.info(
        `${lead} ${this.#speedReading.speed.toFixed(2)}x — ${work.workSeconds.toFixed(3)}s of film over ` +
        `${work.workingSeconds.toFixed(3)}s of its own work less the run's open of ${open.toFixed(3)}s; ${left}`);
      this.onWorkReading?.(this.speedReading, last.scope, closedAt.scope);
      this.onSpeedMeasured(this.speedReading);
      return;
    }
    this.logger.info(
      `${lead} after ${work.workingSeconds.toFixed(3)}s of its own work, the run's open included; ` +
      `${work.workSeconds.toFixed(3)}s of film; ${left}`);
    this.onFirstPieceClosed();
  }

  /**
   * Stop it on purpose. Abnormal by the rule above, and recorded as such: our
   * own kill is a thing that happened to a run before it finished, and hiding
   * it among the normal endings would make the count of abnormal endings
   * useless.
   *
   * @param {string} because
   */
  stop(because) {
    if (this.#process === null || this.#ended) {
      return;
    }
    // AN EXITED PROCESS IS NOT STOPPED. Its exit is being answered, and the
    // answer can publish its last piece and ask the plan again, which then
    // finds nothing left ahead of it. Taken as a stop, its ending took an edge
    // the table does not have and the stop's age was kept as what a kill costs
    // (Home Assistant 2026-10-23, torrent-tv/meta#117).
    if (this.#processExited) {
      return;
    }
    // A cut closed before our stop stays complete; the file flushed by the
    // subsequent signal must never be published as that same proof. It is
    // waited for all the same: it says where the next keyframe's leading
    // pictures end the piece before it (torrent-tv/meta#178).
    // The names that came before the stop are answered before it. Whether the
    // input was cut short is as known now, not as the dying process says later.
    this.#arrive(this.#stopOrdered(this.#inputTruncated));
    this.#stopping = true;
    this.#stopReason = because;
    this.#stopOrderedAt = this.now();
    this.work?.block("stopped");
    // A suspended process does not act on SIGTERM until it is continued, so the
    // wait for its exit would never end. Let it run before asking it to stop —
    // and before the state leaves SUSPENDED, because the state is what
    // `#continue` reads. Field 2026-10-11: the order was the other way round,
    // no SIGCONT was sent, and a stopped soundtrack encoder stayed in state `T`
    // with its 75 MB input admitted for as long as the process lived.
    this.#continue();
    this.#transition(ENCODE_RUN_EVENT.STOP_ORDERED);
    this.#signal("SIGTERM");
  }

  /**
   * The place of our stop among the names of closed pieces.
   *
   * @param {boolean} inputTruncated - Whether the input was known cut short when the stop was ordered.
   */
  *#stopOrdered(inputTruncated) {
    if (this.#pendingClosed !== null && !inputTruncated) {
      this.#pendingAtStop = this.#pendingClosed;
      this.#pendingClosed = null;
    }
    this.#flushing = true;
  }

  /**
   * Send a signal to this run's process, and only to it.
   *
   * ONLY A PROCESS THAT STARTED IS SIGNALLED. When the executable cannot be
   * started, Node reports the failure on a later turn, and until then the child
   * holds a handle whose process id is 0. Signalling it then is `kill(0, …)`,
   * which reaches every process in our own process group: the proxy itself, and
   * under `node --test` the test runner. Measured 2026-10-03: a run stopped in
   * the same turn its `ffmpeg` failed to start ended the whole test run
   * ("Interrupted while running") in 5 of 40 runs of one file.
   *
   * Sent through the child object rather than `process.kill(pid)`, so the
   * signal goes to the process this run spawned and to nothing that happens to
   * hold the same number.
   *
   * @param {NodeJS.Signals} signal
   * @returns {boolean} Whether the signal was delivered.
   */
  #signal(signal) {
    const child = this.#process;
    if (!child || !(Number(child.pid) > 0)) {
      return false;
    }
    try {
      return child.kill(signal) !== false;
    } catch {
      // Best effort: it may already be gone, and its exit will say so.
      return false;
    }
  }

  /**
   * Stop it where it stands, producing nothing, without ending it.
   *
   * What the look-ahead does when a run is far enough in front of every viewer:
   * the process keeps its decoder, its position and its open piece, and costs
   * no processor at all until it is let go again.
   *
   * @param {string} reason
   * @returns {boolean} Whether it was suspended by this call.
   */
  pause(reason) {
    if (this.#state === ENCODE_RUN_STATE.SUSPENDED || this.#pauseUnsupported || this.#processExited || !this.#process?.pid) {
      return false;
    }
    try {
      // A platform without the signal throws here (ENOSYS), which is what
      // marks suspension unsupported below.
      this.#process.kill("SIGSTOP");
    } catch (error) {
      this.#pauseUnsupported = true;
      this.logger.info(
        `encode-run #${this.from}..#${this.to} cannot suspend the encoder on this platform ` +
          `(${error instanceof Error ? error.message : String(error)}); look-ahead stays unbounded`
      );
      return false;
    }
    this.#transition(ENCODE_RUN_EVENT.SUSPEND_ORDERED);
    this.clock.stopped();
    this.work?.block("paused");
    this.logger.info(`encode-run #${this.from}..#${this.to} suspended — ${reason}`);
    return true;
  }

  /**
   * Let it go again.
   *
   * @param {string} reason
   * @returns {boolean} Whether anything was actually resumed. Two records of
   *   one moment must not contradict each other: a line saying the encoder
   *   resumed, beside a return value saying nothing was, is the sort of pair
   *   that costs an hour of reading a field log.
   */
  resume(reason) {
    if (this.#state !== ENCODE_RUN_STATE.SUSPENDED || !this.#process?.pid) {
      return false;
    }
    const continued = this.#continue();
    this.logger.info(
      continued
        ? `encode-run #${this.from}..#${this.to} resumed — ${reason}`
        : `encode-run #${this.from}..#${this.to} could not be resumed (the process is gone) — ${reason}`
    );
    return continued;
  }

  /**
   * Send `SIGCONT` without deciding anything about it.
   *
   * @returns {boolean}
   */
  #continue() {
    if (this.#state !== ENCODE_RUN_STATE.SUSPENDED || !this.#process?.pid) {
      return false;
    }
    // The process may be gone; its exit handler will deal with it. The state
    // is moved either way — but nothing was resumed, and saying so is what
    // stops a dead run being reported as producing again.
    const continued = this.#signal("SIGCONT");
    this.#transition(ENCODE_RUN_EVENT.RESUME_ORDERED);
    this.clock.continued();
    if (continued) this.work?.unblock("paused");
    return continued;
  }

  *#unstarted(message) {
    this.#finish(ENCODE_EXIT.FAILED, `the process could not be started: ${message}`, null, null, null);
  }

  /**
   * @param {number | null} code
   * @param {string | null} signal
   */
  *#exited(code, signal) {
    if (this.#publicationError) {
      this.#finish(ENCODE_EXIT.PUBLICATION_FAILED, this.#publicationError, code, signal, this.#publicationStatement);
      return;
    }
    if (this.#stopping) {
      if (this.#pendingAtStop !== null) {
        const pending = this.#pendingAtStop;
        this.#pendingAtStop = null;
        yield* this.#publishClosed(pending, null, { quiet: true });
      }
      this.#finish(ENCODE_EXIT.STOPPED, this.#stopReason, code, signal);
      return;
    }
    // What "it finished" means is the end of its own STRETCH where it was given
    // one, and the end of the film where it was not. A run told to make #10..#14
    // that exits cleanly at #11 has not finished, whatever the film's length;
    // and a run with no end has nothing but the film to be measured against.
    const endOfWork = Number.isFinite(endOfRun(this)) ? this.to : this.lastSegmentIndex();
    const pendingIndex = this.#pendingClosed === null ? null :
      this.indexOfName(this.#pendingClosed);
    const outcome = classifyEncodeExit({
      code,
      producedThrough: this.#inputTruncated ? this.reached :
        (pendingIndex === this.head ? pendingIndex : this.reached),
      producedCount: this.#produced.size + Number(pendingIndex === this.head && !this.#inputTruncated),
      lastSegmentIndex: endOfWork,
      inputUnavailable: this.inputUnavailable(this.lastError)
    });
    if (outcome === ENCODE_EXIT.COMPLETE) {
      if (this.#pendingClosed !== null && !this.#inputTruncated) {
        if (!(yield* this.#publishClosed(this.#pendingClosed))) {
          const unpublished = "its final file could not be published";
          this.#finish(this.#publicationError ? ENCODE_EXIT.PUBLICATION_FAILED : ENCODE_EXIT.SHORT,
            this.#publicationError ?? unpublished, code, signal,
            this.#publicationError ? this.#publicationStatement : unpublished);
          return;
        }
        this.#pendingClosed = null;
      }
      this.#finish(ENCODE_EXIT.COMPLETE, "it reached the end of what it was given", code, signal);
      return;
    }
    if (outcome === ENCODE_EXIT.SHORT) {
      // ffmpeg exits zero both at the end of a file and when its input simply
      // stops producing bytes; over a torrent the two look identical to it. A
      // run that stopped short of the film has not finished it.
      this.#finish(
        ENCODE_EXIT.SHORT,
        `it exited cleanly at #${this.reached} of #${endOfWork ?? "?"} — its input stopped`,
        code,
        signal
      );
      return;
    }
    if (outcome === ENCODE_EXIT.INPUT_LOST) {
      this.#finish(ENCODE_EXIT.INPUT_LOST, `its input went away: ${this.lastError}`, code, signal, "its input went away");
      return;
    }
    this.#finish(ENCODE_EXIT.FAILED, `it exited with code ${code ?? "?"}: ${this.lastError}`, code, signal, null);
  }

  /**
   * @param {string} ending - One of {@link ENCODE_EXIT}.
   * @param {string} because
   * @param {number | null} code
   * @param {string | null} signal
   * @param {string | null} [statement] - `RunEnded.statement`; `because` where those are the proxy's own words.
   */
  #finish(ending, because, code, signal, statement = because) {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#process = null;
    // A run we stopped is already in STOPPED, ordered before the signal was
    // sent; its exit is the answer to that order and not a second event.
    if (ending !== ENCODE_EXIT.STOPPED) {
      this.#transition(
        ending === ENCODE_EXIT.COMPLETE
          ? ENCODE_RUN_EVENT.EXITED_COMPLETE
          : ending === ENCODE_EXIT.SHORT
            ? ENCODE_RUN_EVENT.EXITED_SHORT
            : ending === ENCODE_EXIT.INPUT_LOST
              ? ENCODE_RUN_EVENT.EXITED_INPUT_LOST
              : ENCODE_RUN_EVENT.EXITED_FAILED
      );
    }
    const goneAt = this.#goneAt || this.now();
    const livedMs = this.#startedAt > 0 ? goneAt - this.#startedAt : 0;
    /** @type {RunEnded} */
    const ended = {
      run: this,
      address: this.address,
      ending,
      publicationCode: this.#publicationCode,
      because,
      statement,
      code: code ?? null,
      signal: signal ?? null,
      from: this.from,
      to: this.to,
      reached: this.reached,
      provenName: this.#provenName,
      livedMs,
      // How long dying took, and how long the first output took to appear.
      // Null where the run was never told to stop, or never produced anything:
      // an absent measurement says so rather than reading as zero.
      dyingMs: this.#stopOrderedAt > 0 ? goneAt - this.#stopOrderedAt : null,
      // Without the time this run was paused before then: a pause is our own
      // decision, not what starting cost (torrent-tv/meta#184). The wall-clock
      // figures beside them are what the viewer waited.
      firstOutputMs:
        this.#firstOutputAt > 0 && this.#startedAt > 0
          ? this.#firstOutputAt - this.#startedAt - this.#stoppedBeforeFirstOutput
          : null,
      firstOutputWallMs: this.#firstOutputAt > 0 && this.#startedAt > 0 ? this.#firstOutputAt - this.#startedAt : null,
      ...this.firstNamed,
      stoppedMs: this.clock.stoppedMs(goneAt),
      normal: ending === ENCODE_EXIT.COMPLETE,
      lastError: this.lastError
    };
    const line =
      `encode-run ${ending} #${this.from}..#${this.to} of ${this.address}, ` +
      `reached #${ended.reached} (${this.#produced.size} segment(s)) after ${livedMs}ms` +
      `${code === null ? "" : `, code ${code}`}${signal ? `, signal ${signal}` : ""}: ${because}`;
    if (ended.normal) {
      this.logger.info(line);
    } else {
      this.logger.warn(line);
    }
    this.onEnded(ended);
  }

  /**
   * The wait after a lost input is over, and something is about to start
   * again.
   *
   * The run itself is finished; this moves it out of the waiting state so that
   * a second timer firing on the same run cannot start a second attempt.
   */
  retryDue() {
    this.#transition(ENCODE_RUN_EVENT.RETRY_DUE);
  }

  /**
   * Report an ending nobody watched: the run was found to be over without
   * having said so. Only for a run handed over from elsewhere.
   *
   * @param {string} because
   */
  reportGone(because) {
    this.#finish(ENCODE_EXIT.GONE, because, null, null);
  }

  /**
   * @param {string} event
   */
  #transition(event) {
    const from = this.#state;
    const to = nextState(from, event);
    if (to === null) {
      this.logger.warn(`run-state #${this.from}..#${this.to} ${from} + ${event} — no such edge; ignored`);
      return from;
    }
    this.#state = to;
    this.logger.info(`run-state #${this.from}..#${this.to} of ${this.address} ${from} --${event}--> ${to}`);
    return to;
  }
}

/** The value of an answer that may be a promise: a plain one is taken in the same turn. */
function* waited(answer) {
  return typeof answer?.then === "function" ? yield answer : answer;
}
