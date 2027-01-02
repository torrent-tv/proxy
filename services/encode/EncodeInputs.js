import { inputWork } from "./input-work.js";
import { unionInclusive } from "../../utils/byte-ranges.js";
import { copyRemainingMs } from "../../utils/copy-remaining.js";
import { medianOf } from "../../utils/median.js";
import { admitInput } from "./AdmittedInput.js";
import { admitClaim, releaseHold } from "./memory-ledger.js";
import { admitOriginalInput, copySplitOf, originalInputBytes } from "./OriginalInput.js";
import { OriginalInputStore } from "./OriginalInputStore.js";
import { failureDetail } from "./output/index.js";
import { escapeLogLine } from "../../utils/log-line.js";

/**
 * The name the encoder inputs claim memory under, for the log line of their own refusal. The budget registers them by
 * `ENCODE_INPUTS_CLAIMANT` of `storage/wire.js`, which this layer may not import: the two change together.
 */
const CLAIMANT = "admitted encode inputs";

/**
 * How many recent readings a learned figure here is taken from: long enough
 * that one reading does not move the answer, short enough that the answer
 * still follows the host. The same count as `run-costs.js`.
 */
const RECENT_READINGS = 20;
// Bound the distinct trace references to the copy-sample contract limit.
const COPY_SAMPLE_PARTICIPANTS = 128;

/**
 * The one copy service every copy of an original input is made on: each reads
 * through the torrent thread (`readHeldRangesOf`, `torrent-pool-ports.js`), and
 * one capacity is measured for all of them. The start forecast shares it
 * between the copies it schedules at once (torrent-tv/meta#257).
 */
export const COPY_SERVICE = "torrent-thread-reads";

/** @param {number[]} readings @param {number} value */
function keep(readings, value) {
  readings.push(value);
  while (readings.length > RECENT_READINGS) readings.shift();
}

/** Event-driven preparation; a synchronous run request can take only ready input. */
export class EncodeInputs {
  #requests = new Map();
  /** The requests whose inputs were taken and are not released yet: what `waitOf` says of a piece no run is live for. */
  #taken = new Set();
  /** Whether an output's last resolved input was its original file. @type {WeakMap<object, boolean>} */
  #original = new WeakMap();
  /**
   * What an output's last resolved input is made of, for the start forecast:
   * its path; for a copied original file, the ranges its container states of
   * its layout, per source (`copySplitAt`, null where any source states none,
   * and `sourceCommon`, each source's or null), and the sources opened whole
   * from disk.
   *
   * @type {WeakMap<object, { path: string, commonRanges: Map<string, Array<[number, number]>> | null,
   *   sourceCommon: Map<string, Array<[number, number]> | null>, diskSources: Set<string> }>}
   */
  #terms = new WeakMap();
  #revision = 0;
  /** Output → how long its last input took to be ready, ms. @type {WeakMap<object, number>} */
  #preparedIn = new WeakMap();
  #memoryRevision = 0;
  /** Every whole reservation `#hold` made, by its hold id (`hold:<n>`): the memory ledger's `wholes`. */
  #wholes = new Map();
  #holds = 0;
  #shared = new OriginalInputStore({ changed: () => queueMicrotask(() => this.memoryChanged()) });
  #allowed = 0;
  /** What each preparing request asks of memory: all it would use, and the least it can run with. */
  #wanted = new Map();
  /**
   * Bytes per millisecond of the copy service over its recent busy periods:
   * every byte copied whole while any copy ran, over that time. Taken per
   * copy, two copies at once each read half the service, and a forecast that
   * shares the service between them would halve it again (torrent-tv/meta#257).
   */
  #copyRates = [];
  /** The copies in flight, from their start to the settling of their `whole`, each with the most in flight beside it. @type {Set<{ beside: number }>} */
  #copies = new Set();
  /** The busy period the copies in flight make: since when, the bytes copied whole in it, and whether every copy in it settled whole. */
  #busy = null;
  // Physical reads can outlive an admission that failed or was released.
  #pendingCopyReads = 0;
  /**
   * How long an encoder takes to open an output's original input: asked of
   * the one owner of start readings (`RunCosts`, torrent-tv/meta#184).
   *
   * @type {(output: object) => { seconds: number, measured: boolean } | null}
   */
  #openOf;
  /**
   * Whether the speed this output is made at is known: measured at startup or
   * by a run (`EncodeCost.speedForOutput`). While it is not, a stretch holds the
   * two pieces from which a run measures it.
   *
   * @type {(output: object) => boolean}
   */
  #speedKnownOf;
  #resolve;
  #read;
  #openWholeFile;
  #heldRanges;
  #revise;
  #changed;
  #failed;
  #capacity;
  /**
   * What the budget would grant this claimant's next ask, whatever it asks
   * (`MachineBudget.grantableFor`); null where it is not known. Read by the
   * start forecast only, through `memoryOf`: an admission reads what it was
   * given, `#allowed` (torrent-tv/meta#239).
   *
   * @type {() => number | null}
   */
  #grantable;
  #urgent;
  #rankAt;
  #demandChanged;
  #logger;
  #now;
  /**
   * Told when an original input's stretch is copied whole, while its bytes are
   * held, so what else they answer can be read from them (`learnPackets`).
   *
   * @type {(output: object, from: number, to: number, input: object) => void}
   */
  #stretchCopied;
  #observeWait;
  #matroskaIdOf;

  constructor({ resolve, readRanges, openWholeFile = null, heldRanges = null, reviseBudget, changed, failed, capacity = () => null, grantable = () => null, urgent = () => true,
    rankAt = () => null, demandChanged = () => {}, openOf = () => null, speedKnownOf = () => true, logger, now = Date.now, stretchCopied = () => {},
    observeWait = null, matroskaIdOf }) {
    this.#matroskaIdOf = matroskaIdOf;
    this.#stretchCopied = stretchCopied;
    this.#observeWait = observeWait;
    this.#openOf = openOf;
    this.#speedKnownOf = speedKnownOf;
    this.#resolve = resolve;
    this.#read = readRanges;
    this.#openWholeFile = openWholeFile;
    this.#heldRanges = heldRanges;
    this.#revise = reviseBudget;
    this.#changed = changed;
    this.#failed = failed;
    this.#capacity = capacity;
    this.#grantable = grantable;
    this.#urgent = urgent;
    this.#rankAt = rankAt;
    this.#demandChanged = demandChanged;
    this.#logger = logger;
    this.#now = now;
  }

  /**
   * One line when a request's state changes, so a wait that never ends names
   * what it waits for. `detail` is said with it and does not count as a change.
   *
   * It names the piece the input is prepared FOR and that piece's rank in the
   * output's map: an input read from the keyframe before starts one piece
   * early, and its own first piece would understate how urgently it is wanted
   * (torrent-tv/meta#178).
   *
   * `refusal` names who refused memory, with that owner's figures in bytes; without one the figures are this owner's.
   */
  #note(request, state, detail = "", refusal = null) {
    if (request.noted === state) return;
    request.noted = state;
    const serves = request.serves ?? request.from;
    const rank = request.readPriority?.serves === serves
      ? request.readPriority : this.#rankAt(request.output, serves);
    this.#logger?.info(`encode input #${request.from}..#${request.to} of ${request.output.outputKey ?? request.output.id}: ${state}` +
      ` (${refusal ? `${refusal.owner} held ${refusal.held} of ${refusal.allowed}` : `held ${this.held()} of ${this.#allowed}`} allowed; for #${serves}` +
      `${rank ? `, rank ${rank.rank} of ${rank.topRank}` : ""})${detail}`);
  }

  #observe(request, phase, fields = {}) {
    const sourceKey = request.output?.file?.sourceKey;
    if (typeof sourceKey !== "string") return;
    const process = request.output?.spec?.carries === "audio-only" ? "P8.a" : "P8.v";
    this.#observeWait?.(sourceKey, "process", { process, phase, at: performance.now(),
      output: request.output.outputKey ?? request.output.id, from: request.from, to: request.to, ...fields });
  }

  /** The container's statement of an interval, its time added to the request's account. */
  async #resolveTimed(timing, output, from, to, isCurrent = null, signal = null, readPriority = null) {
    const startedAt = this.#now();
    try {
      return await this.#resolve(output, from, to, timing, isCurrent, signal, readPriority);
    } finally {
      timing.resolutions += 1;
      timing.resolveMs += this.#now() - startedAt;
    }
  }

  /** `work`'s time added to one field of the request's account. */
  async #spent(timing, field, work, request) {
    const wait = field === "budgetMs" ? request?.work?.child("Memory", "machine-memory") : undefined;
    const startedAt = this.#now();
    let answered = false;
    try {
      const result = await work();
      answered = true;
      return result;
    } finally {
      timing[field] += this.#now() - startedAt;
      if (wait) {
        const capacity = answered ? this.#capacity() : null;
        // The applied allowance can be zero even when free-space visibility
        // is absent. Only the machine's measurement states capacity.
        wait.observation("availability", Number.isFinite(capacity) && capacity >= 0
          ? { capacity, capacityUnit: "bytes" } : { reason: "device-unavailable" });
        wait.end(answered ? "success" : "failed");
      }
    }
  }

  /** The bytes of every whole reservation. */
  #wholeBytes() { return [...this.#wholes.values()].reduce((sum, bytes) => sum + bytes, 0); }

  held() { return this.#wholeBytes() + this.#shared.bytes; }
  wanted() { return this.held() + [...this.#wanted.values()].reduce((sum, asked) => sum + asked.wanted, 0); }
  required() {
    let bytes = this.#wholeBytes() + this.#shared.required;
    for (const [key, asked] of this.#wanted) {
      // The encode plan already chose this finite input. Its least runnable
      // part must fit before production can advance, even when playback has
      // not reached it yet. Sharing against speculative whole-file demand can
      // otherwise deny it forever, so urgency must not decide that minimum
      // again. What a stretch asks beyond it is shared like any other want.
      if (this.#requests.has(key)) bytes += asked.required;
    }
    return bytes;
  }
  allow(bytes) {
    const changed = this.#allowed !== Math.max(0, bytes);
    this.#allowed = Math.max(0, bytes);
    this.#shared.trim(this.#allowed - this.#wholeBytes());
    if (changed) this.memoryChanged();
  }

  /** Metadata admission and input admission can change independently. */
  memoryChanged() {
    this.#memoryRevision++;
    this.#retryMemory();
  }

  #retryMemory() {
    for (const request of this.#requests.values()) {
      if (!request.pending && request.result?.kind === "needs-memory") this.#prepare(request);
    }
  }

  /**
   * A probe of this file that had ended unexpectedly has another answer: the inputs that met that end are prepared
   * anew, and one being prepared is prepared again if it met it.
   *
   * @param {string} sourceKey
   * @param {number} fileIndex
   */
  probeAnswered(sourceKey, fileIndex) {
    for (const request of this.#requests.values()) {
      const { file, spec } = request.output;
      if (file?.sourceKey !== sourceKey || (spec?.video?.fileIndex !== fileIndex && spec?.audio?.fileIndex !== fileIndex)) continue;
      if (request.pending) request.probeAnswered = true;
      else if (request.result?.isUnexpected) this.#prepareAnew(request);
    }
  }

  /** The request of this start made again, in place of one that had ended. */
  #prepareAnew({ output, from, to, key, serves }) {
    const request = { output, from, to, key, serves, traceStartedAt: performance.now() };
    this.#observe(request, "begin", { request: key });
    this.#requests.set(key, request);
    this.#prepare(request);
  }

  /**
   * Whether this output reads its original file, as its last resolved input
   * did, or undefined before any was resolved.
   *
   * @param {object} output
   * @returns {boolean | undefined}
   */
  readsOriginal(output) {
    return this.#original.get(output);
  }

  /**
   * How far a run started at `at` would be given input, asked by the plan to
   * price the start (torrent-tv/meta#478). Reads what is already prepared and
   * nothing else: it creates no request, prepares nothing, reserves no memory
   * and logs nothing.
   *
   * - A packet input's run grows past its first piece: `+Infinity`.
   * - A prepared stretch keyed at `at`, or at `at - 1` (the keyframe before the
   *   piece), that holds `at` is the stretch the run will be made over: its end.
   * - Otherwise `at`, the least an original input is admitted with.
   *
   * @param {object} output
   * @param {number} at
   * @returns {number}
   */
  roadFrom(output, at) {
    if (this.readsOriginal(output) === false) return Number.POSITIVE_INFINITY;
    for (const key of [keyOf(output, at), keyOf(output, at - 1)]) {
      const result = this.#requests.get(key)?.result;
      if (result?.kind === "result" && result.from <= at && at <= result.to) return result.to;
    }
    return at;
  }

  /**
   * What the start forecast needs to know of this output's input, read from
   * what is already decided: the path its runs take, the bytes copied before an
   * admission answers, the copy rate, the stretch bound, the stretches already
   * prepared with what is left of their copy, and the requests refused for
   * memory. It creates no request, prepares nothing, reserves nothing and logs
   * nothing.
   *
   * @param {object} output
   * @returns {{ path: "packets" | "original-copy" | "original-file" | null,
   *   copySplitAt: (stretch: Array<{ sourceId: string, first: number, last: number }>) => object | null,
   *   copyBytesPerSecond: number | null, copyResource: string, stretchBytes: number | null,
   *   claimOf: (stretch: Array<{ sourceId: string, first: number, last: number }>, sourceBytes: number) =>
   *     import("./memory-ledger.js").MemoryClaim | { unavailable: string },
   *   prepared: Array<{ from: number, to: number | null, copyRemainingMs: number | null, hold: string | null }>,
   *   pendingMemory: Array<{ from: number, to: number, minimumBytes: number | null }> }}
   *   `copyBytesPerSecond` is the copy service's capacity, `copyResource` the
   *   service the copies are made on; `claimOf` what a run over a stretch would
   *   claim of memory; `stretchBytes` is infinite where nothing is copied;
   *   `hold` the name of a prepared stretch's memory in the ledger (`memoryOf`) and `minimumBytes` the least a request refused for
   *   memory could run on.
   */
  admissionOf(output) {
    const terms = this.#terms.get(output);
    const rate = medianOf(this.#copyRates);
    const prepared = [];
    const pendingMemory = [];
    for (const request of this.#requests.values()) {
      if (request.output !== output) continue;
      const result = request.result;
      if (result?.kind === "needs-memory") pendingMemory.push({ from: request.from, to: request.to,
        minimumBytes: this.#wanted.get(request.key)?.required ?? null });
      // A packets input has no end: the run that takes it reads packets on from `from`.
      else if (result?.kind === "result") prepared.push({ from: result.from, to: result.original === true ? result.to : null,
        copyRemainingMs: copyRemainingMs(result, rate, this.#now()), hold: result.hold ?? null });
    }
    return { path: terms?.path ?? null, copySplitAt: stretch => this.copySplitAt(output, stretch),
      claimOf: (stretch, sourceBytes) => claimOf(terms, stretch, sourceBytes),
      copyBytesPerSecond: rate === null ? null : rate * 1000, copyResource: COPY_SERVICE,
      stretchBytes: terms?.path === "original-file" ? Number.POSITIVE_INFINITY : this.targetInputBytes(output),
      prepared, pendingMemory };
  }

  /**
   * The memory of encoder inputs as a plain ledger, and the rule over it that
   * answers what an admission is charged and what a hold frees
   * (`memory-ledger.js`): the allowance the budget would grant the next ask
   * (`grantable`, else what it last gave), the policy's capacity, every whole
   * reservation by its hold, every part of the shared store with the holds that
   * pin it, and the files with an owner. The start forecast schedules its runs
   * on it and adds no byte of its own (torrent-tv/meta#257). Read-only, like
   * `admissionOf`.
   *
   * @returns {{ ledger: import("./memory-ledger.js").MemoryLedger, admit: typeof admitClaim, release: typeof releaseHold }}
   */
  memoryOf() {
    const capacity = this.#capacity();
    // The allowance is what the budget would grant the next ask: between two
    // inputs this claimant holds and wants nothing and was last allowed 0,
    // while the next ask is given what the other claimants leave
    // (torrent-tv/meta#239, field 2026-12-22).
    const grantable = this.#grantable();
    const allowedBytes = Number.isFinite(grantable) ? grantable : this.#allowed;
    return { ledger: { allowedBytes, capacityBytes: Number.isFinite(capacity) ? capacity : null,
      wholes: [...this.#wholes].map(([hold, bytes]) => ({ hold, bytes })),
      parts: this.#shared.ledgerParts(), ownedFiles: this.#shared.ownedFiles() },
    admit: admitClaim, release: releaseHold };
  }

  /**
   * How the copy of a run over `stretch` divides at its answer: the container's
   * common ranges (its header, index and tail, as the last input resolved for
   * the output had them: `originalTermsOf`) united
   * with the run's own ranges in each source, as the input would hold them;
   * all but the largest range are copied before the answer, the largest while
   * the run opens (`copySplitOf`). Read-only, like `admissionOf`.
   *
   * @param {object} output
   * @param {Array<{ sourceId: string, first: number, last: number }>} stretch - The run's own byte ranges, inclusive, one entry for each range; several for one source are united with its common ranges.
   * @returns {{ headerBytes: number, deferredBytes: number, singleRange: boolean } | null} Null where the container's layout is not known: no copied original input resolved for the output, or a source without common ranges.
   */
  copySplitAt(output, stretch) {
    const terms = this.#terms.get(output);
    if (terms?.path !== "original-copy" || terms.commonRanges === null) return null;
    const own = new Map();
    for (const { sourceId, first, last } of stretch) {
      if (!terms.commonRanges.has(sourceId)) return null;
      const ranges = own.get(sourceId);
      if (ranges) ranges.push([first, last]);
      else own.set(sourceId, [[first, last]]);
    }
    let headerBytes = 0;
    let deferredBytes = 0;
    let singleRange = true;
    for (const [sourceId, ranges] of own) {
      const united = unionInclusive([...terms.commonRanges.get(sourceId), ...ranges]);
      const split = copySplitOf(united);
      headerBytes += split.beforeAnswerBytes;
      deferredBytes += split.deferredBytes;
      singleRange &&= united.length === 1;
    }
    return { headerBytes, deferredBytes, singleRange };
  }

  failureOf(output) {
    for (const request of this.#requests.values()) {
      if (request.output === output && request.result?.kind === "terminal") return request.result;
    }
    return null;
  }

  /**
   * What the input of a piece waits for, from the requests already there: of those of this output that hold the piece, the one
   * that begins nearest to it; an input already taken and not released yet is ready. It asks for nothing and prepares nothing.
   *
   * @param {object} output
   * @param {number} index
   * @returns {{ kind: string, ranges?: Array<[number, number]>, bytes?: number, reason?: string, isIndex?: true } | null} The last
   *   attempt's answer, `preparing` while none has ended, null where no request holds the piece. `isIndex`: the bytes it lacks
   *   are those of the file's index.
   */
  waitOf(output, index) {
    let nearest = null;
    for (const request of [...this.#requests.values(), ...this.#taken]) {
      if (request.output !== output || index < request.from || index > request.to) continue;
      if (nearest === null || request.from > nearest.from) nearest = request;
    }
    if (!nearest) return null;
    if (!nearest.result) return { kind: "preparing" };
    const { kind, ranges, bytes, reason, isIndex } = nearest.result;
    return { kind, ...(ranges ? { ranges } : {}), ...(bytes === undefined ? {} : { bytes }), ...(reason === undefined ? {} : { reason }),
      ...(isIndex ? { isIndex: true } : {}) };
  }

  /**
   * Withdraw what this output no longer needs: a request no wanted window
   * covers, and — when `starts` is given — a copy already held whose start is
   * neither where a live run ends nor where one is being started. A next
   * stretch is copied for the run working before it (torrent-tv/meta#158);
   * once that run has gone and the plan starts elsewhere, after a seek, the
   * copy held memory nobody would use (torrent-tv/meta#184).
   *
   * @param {object} output
   * @param {{ from: number, to: number }[]} windows
   * @param {Set<number> | null} [starts]
   */
  retain(output, windows, starts = null) {
    for (const [key, request] of this.#requests) {
      if (request.output !== output) continue;
      const covered = windows.some(window => request.from <= window.to && request.to >= window.from);
      const unused = starts !== null && request.result?.kind === "result" && !starts.has(request.from);
      if (covered && !unused) {
        const current = this.#readPriority(request, request.from, request.from);
        Object.assign(request.readPriority ??= {}, current);
        this.#demandChanged(output, request.readPriority);
        continue;
      }
      this.#note(request, covered ? "withdrawn: no live run ends before it and no start is placed there"
        : "withdrawn: no wanted window covers it");
      this.#requests.delete(key);
      this.#wanted.delete(key);
      request.work?.request.end("cancelled", "stopped");
      request.controller?.abort();
      request.result?.release?.();
    }
    this.#retryMemory();
  }

  /**
   * Withdraw what is being prepared or held for a start the plan no longer
   * places: `starts` holds every start the last plan of this output placed or
   * held back, and the number after each run it left alive. `retain` withdrew
   * such a copy only once it was held, and only when a run was started; while
   * it was being made it shared the torrent thread with the copy the viewer
   * was waiting for. Field 2026-10-12: after a seek back, the next stretch of
   * the run the seek had stopped went on being copied beside the one for the
   * new position, 127.5 and 126.5 MB in 16 s each, and was withdrawn only once
   * it was done (torrent-tv/meta#178).
   *
   * @param {object} output
   * @param {Set<number>} starts
   */
  withdrawUnplaced(output, starts) {
    for (const [key, request] of this.#requests) {
      if (request.output !== output || request.result?.kind === "terminal" || starts.has(request.from)) continue;
      this.#note(request, "withdrawn: the plan places no run there");
      this.#requests.delete(key);
      this.#wanted.delete(key);
      request.work?.request.end("cancelled", "stopped");
      request.controller?.abort();
      // A copy already answered may still be copying its stretch; released,
      // the stretch is dropped when its read returns.
      request.result?.release?.();
    }
    this.#retryMemory();
  }

  /**
   * The input of a run starting at `from`, once it is prepared.
   *
   * `to` is the last number the run may reach. A packet input is prepared for
   * `from` alone; an original input for the longest stretch from `from` that
   * is present, fits memory and copies no longer than an open of that input.
   * The answer carries the stretch it holds as `from` and `to`. `serves` is
   * the piece the run is started for, which is `from` unless the input is read
   * from the keyframe before.
   */
  take(output, from, to, serves = from) {
    const key = keyOf(output, from);
    let existing = this.#requests.get(key);
    if (existing) existing.serves = serves;
    if (existing && existing.to !== to) {
      // The plan's bound for this start moved. A copy already made beyond it
      // holds the shorter stretch whole, so the run is commanded over its
      // prefix and the copy is kept until the run ends: copying it again cost
      // as long as the first copy (torrent-tv/meta#184). One being made is
      // narrowed when it is done, and one waiting for bytes or memory takes the
      // new bound when its own event prepares it again.
      existing.to = to;
      if (existing.result?.kind === "result" && existing.result.to > to) existing.result.to = Math.max(existing.from, to);
    }
    // AN INPUT HOLDS THE PIECE IT IS TAKEN FOR. A stretch prepared for the
    // piece before ends there; handed out for the next piece, the run was built
    // `from 188, to 187`, made nothing and its ending failed the output
    // (field 2026-11-09, 52 of 1562 runs, torrent-tv/meta#341). It is released
    // and prepared again at once: its revision is the current one, so no event
    // would prepare it.
    const held = existing?.result;
    const reaches = Math.min(serves, existing?.to ?? serves);
    if (held?.kind === "result" && Number.isInteger(held.to) && held.to < reaches) {
      this.#logger?.info(`encode input #${existing.from}..#${existing.to} of ${addressOf(output)}: ` +
        `the held stretch #${held.from}..#${held.to} does not reach #${reaches}, the piece it is now taken for; ` +
        "prepared again");
      existing.result = null;
      existing.noted = undefined;
      held.release?.();
      this.#prepare(existing);
      return null;
    }
    if (existing?.result?.kind === "result") {
      this.#requests.delete(key);
      this.#noteTaken(existing);
      return existing.result;
    }
    if (existing?.pending || existing?.revision === this.#revision || existing?.result?.kind === "terminal") return null;
    const request = existing ?? { output, from, to, key, serves, traceStartedAt: performance.now() };
    if (!existing) this.#observe(request, "begin", { request: key });
    this.#requests.set(key, request);
    this.#prepare(request);
    return null;
  }

  /** Keep a taken request until its input is released. */
  #noteTaken(request) {
    const { result } = request;
    if (typeof result.release !== "function") return;
    this.#taken.add(request);
    const { release } = result;
    result.release = (...args) => {
      this.#taken.delete(request);
      return release.apply(result, args);
    };
  }

  async acquire(output, from, to) {
    const key = keyOf(output, from);
    const ready = this.take(output, from, to);
    if (ready) return ready;
    await this.#requests.get(key)?.promise;
    const request = this.#requests.get(key);
    if (request?.result?.kind !== "result") return null;
    return this.take(output, from, to);
  }

  /**
   * Bytes of a source changed: every waiting input is tried again, except one
   * that waits for named bytes none of which have come. Tried at every piece
   * of the file, a seek's input was prepared 28 times in 8.5 s on Home
   * Assistant, each time asking the torrent thread which ranges it holds
   * (171 ms on average), and the try that found its bytes could start only
   * after the one in flight (r34, torrent-tv/meta#178).
   *
   * @param {{ sourceKey: string, ranges: Array<{ fileIndex: number, start: number, end: number }> } | null} [arrived] -
   *   The bytes that arrived, inclusive, when the event names them.
   */
  /**
   * How long this output's last input took from being asked for to being
   * ready, in milliseconds, or null before one was: the time a run gives the
   * input after it to be prepared in (`EncodeRuns`).
   *
   * @param {object} output
   * @returns {number | null}
   */
  preparationMsOf(output) {
    return this.#preparedIn.get(output) ?? null;
  }

  bytesChanged(arrived = null) {
    this.#revision++;
    for (const request of this.#requests.values()) {
      if (request.pending) {
        // The try in flight may have read before these bytes came. What it
        // waits for is known only when it answers, so they are kept for that
        // answer; bytes not named make it try again whatever it answers.
        if (!arrived) request.unnamedArrival = true;
        else (request.arrivedMeanwhile ??= []).push(arrived);
        continue;
      }
      if (request.result?.kind === "result" || request.result?.kind === "terminal") continue;
      if (arrived && request.result?.kind === "needs-bytes" && !awaitedIn(request.result, arrived)) {
        // Nothing it waits for has come: it stands as tried at this revision.
        request.revision = this.#revision;
        continue;
      }
      this.#prepare(request);
    }
  }

  forget(output) {
    for (const [key, request] of this.#requests) {
      if (request.output !== output) continue;
      this.#requests.delete(key);
      this.#wanted.delete(key);
      request.work?.request.end("cancelled", "stopped");
      request.controller?.abort();
      request.result?.release?.();
    }
    this.#shared.forget(output);
  }

  /**
   * How many bytes a stretch may hold so that copying it takes no longer than
   * opening the input it replaces: the recent copy rate times this output's
   * recent open. Beyond it the open's share of each piece falls below the
   * copy's, which is the same for every piece; a longer stretch buys less and
   * delays the run's start more. Null until a copy rate is measured and an
   * open is known, and the run then gets one piece, or two while the output's
   * speed is not known (`#admitStretch`). An output that has not
   * opened yet is sized by the host's startup reading, which is said: at a
   * cold start the second run was one piece too for want of it, and cost
   * another open (6.34 s, torrent-tv/meta#166 run 12).
   *
   * @param {object} output
   * @returns {{ bytes: number, openMeasured: boolean } | null}
   */
  stretchFor(output) {
    const sizing = this.#sizingFor(output);
    return sizing ? { bytes: sizing.bytes, openMeasured: sizing.openMeasured } : null;
  }

  #sizingFor(output) {
    const rate = medianOf(this.#copyRates);
    const open = this.#openOf(output);
    return rate === null || !open ? null : { bytes: Math.floor(rate * open.seconds * 1000),
      openMeasured: open.measured, openSeconds: open.seconds, copyBytesPerMs: rate };
  }

  /**
   * What a stretch is sized from, for an output that may not exist yet: the
   * recent copy rate in bytes per millisecond, and the memory encoder inputs
   * may hold, each null while not known (`effective-speed.js`).
   *
   * @returns {{ copyBytesPerMs: number | null, capacityBytes: number | null }}
   */
  stretchTerms() {
    const capacity = this.#capacity();
    return { copyBytesPerMs: medianOf(this.#copyRates), capacityBytes: Number.isFinite(capacity) ? capacity : null };
  }

  /**
   * @param {object} output
   * @returns {number | null}
   */
  stretchBytesFor(output) {
    return this.stretchFor(output)?.bytes ?? null;
  }

  /**
   * What the next run of this output would be given to copy, whatever has
   * arrived: the stretch `stretchFor` sizes, within the memory encoder inputs
   * may hold. The download map asks the swarm for that much as one group
   * (`torrent/PlaybackProjection.js`); a stretch shortened to what is here
   * would ask only for what is here. Null while it is not known.
   *
   * @param {object} output
   * @returns {number | null}
   */
  targetInputBytes(output) {
    const bytes = this.stretchBytesFor(output);
    if (bytes === null) return null;
    const capacity = this.#capacity();
    return Number.isFinite(capacity) ? Math.min(bytes, capacity) : bytes;
  }

  #prepare(request) {
    if (!request.work || request.result === null) request.work = inputWork(this.#observeWait, request.output, request.from, COPY_SERVICE);
    request.work?.request.resume();
    request.controller ??= new AbortController();
    request.pending = true;
    request.readPriority = this.#readPriority(request, request.from, request.from);
    request.revision = this.#revision;
    request.memoryRevision = this.#memoryRevision;
    request.arrivedMeanwhile = null;
    request.unnamedArrival = false;
    request.probeAnswered = false;
    // Where the time from the request to its input goes, across every attempt:
    // field 2026-10-10, a picture's request took 38 s before its copy began and
    // nothing said on what (torrent-tv/meta#166).
    request.timing ??= { askedAt: this.#now(), attempts: 0, resolutions: 0, resolveMs: 0,
      reads: 0, queuedMs: 0, readMs: 0, readsByStatement: {}, heldMs: 0, budgetMs: 0 };
    request.timing.work = request.work;
    request.timing.attempts += 1;
    this.#observe(request, "attempt", { request: request.key, attempt: request.timing.attempts });
    request.promise = (async () => {
      // A request the plan withdraws stops its reads: a soundtrack piece's
      // packet walk, left to run, held the file's reads and the piece the
      // viewer had seeked to waited 16.9 s behind it (r59, torrent-tv/meta#178).
      const resolved = await this.#resolveTimed(request.timing, request.output, request.from, request.from,
        () => this.#requests.get(request.key) === request && !request.controller.signal.aborted, request.controller.signal,
        request.readPriority);
      if (resolved.kind === "result") {
        const original = resolved.sources?.every(source => source.input.original === true) === true;
        this.#original.set(request.output, original);
        if (!original) this.#terms.set(request.output, { path: "packets", commonRanges: null, sourceCommon: new Map(),
          diskSources: new Set() });
      }
      if (this.#requests.get(request.key) !== request) return;
      let result;
      if (resolved.kind !== "result") {
        result = await this.#endedByCapacity(request, resolved) ?? resolved;
      } else if (resolved.sources?.every(source => source.input.original === true)) {
        const sharing = resolved.sources.every(source => Array.isArray(source.input.commonRanges));
        if (sharing) this.#shared.retain(request.output, resolved.sources);
        const files = new Map();
        let unpin = () => {};
        try {
          for (const source of resolved.sources) {
            const file = await this.#openWholeFile?.(source);
            if (file && file.length === source.input.fileLength) files.set(source.fileIndex, file);
            else if (file) await file.release();
            if (this.#requests.get(request.key) !== request) return;
          }
          this.#terms.set(request.output, originalTermsOf(resolved.sources, files));
          if (sharing) unpin = this.#shared.protect(resolved.sources.filter(source => !files.has(source.fileIndex)));
          result = await this.#admitStretch(request, resolved.sources, files);
        } finally {
          unpin();
          if (result?.kind !== "result") await Promise.all([...files.values()].map(file => file.release()));
        }
        if (!result) return;
      } else {
        result = await admitInput({ sources: resolved.sources, readRanges: this.#read, matroskaIdOf: this.#matroskaIdOf, reserve: this.#reserveFor(request) });
        if (result.kind === "result") Object.assign(result, { from: request.from, to: request.from });
      }
      if (this.#requests.get(request.key) !== request) { result.release?.(); return; }
      // The plan narrowed this start while the copy was being made: the run
      // is commanded over its prefix.
      if (result.kind === "result" && result.to > request.to) result.to = Math.max(request.from, request.to);
      request.result = result;
      if (result.kind === "result") this.#preparedIn.set(request.output, this.#now() - request.timing.askedAt);
      this.#note(request, result.kind === "result" ? `ready #${result.from}..#${result.to}, ${result.bytes ?? "?"} bytes` +
        (Number.isFinite(result.copyMs) ? (result.deferredBytes > 0
          ? `, opening part copied in ${result.copyMs}ms, ${result.deferredBytes} bytes of the stretch copied while the run opens`
          : `, copied in ${result.copyMs}ms`) : "")
        : `${result.kind}${result.reason ? ` ${result.reason}` : ""}${Number.isFinite(result.bytes) ? ` ${result.bytes} bytes` : ""}`,
      describeTiming(request.timing, this.#now()) +
        (result.kind === "result" && !resolved.sources.every(source => source.input.original === true)
          ? describePacketInput(request.output, resolved.sources) : "") +
        (result.kind === "result" ? describeIndexParts(result.original === true ? result.sources : resolved.sources) : ""),
      result.kind === "needs-memory" ? result.memory ?? { owner: CLAIMANT, held: this.held(), allowed: this.#allowed } : null);
      if (result.kind === "result" || result.kind === "terminal") {
        if (request.work && result.kind === "result") result.inputWork = { job: request.work.request.job };
        request.work?.request.end(result.kind === "result" ? "success" : "failed");
        this.#observe(request, "end", { request: request.key, startedAt: request.traceStartedAt,
          endedAt: performance.now(), outcome: result.kind, reason: result.reason ?? null,
          bytes: result.bytes ?? null, attempts: request.timing.attempts });
      } else {
        request.work?.request.suspend(result.kind === "needs-memory" ? "capacity" : "starved");
        this.#observe(request, "waiting", { request: request.key, reason: result.kind,
          bytes: result.bytes ?? null, attempts: request.timing.attempts });
      }
      if (result.kind === "result" || result.kind === "terminal") this.#changed(request.output, result);
    })().catch(error => {
      if (this.#requests.get(request.key) === request) {
        request.work?.request.end("failed");
        request.result = { kind: "terminal", reason: "input-preparation-failed",
          message: failureDetail("Could not prepare the input", error) };
        this.#observe(request, "end", { request: request.key, startedAt: request.traceStartedAt,
          endedAt: performance.now(), outcome: "error", reason: "input-preparation-failed", attempts: request.timing.attempts });
        this.#failed(request.output, error);
      }
    }).finally(() => {
      request.pending = false;
      if (request.result?.kind !== "needs-memory") this.#wanted.delete(request.key);
      if (request.probeAnswered && request.result?.isUnexpected && this.#requests.get(request.key) === request) {
        this.#prepareAnew(request);
        return;
      }
      const changed = request.result?.kind === "needs-memory"
        ? request.memoryRevision !== this.#memoryRevision : this.#arrivedFor(request);
      if (this.#requests.get(request.key) === request && changed &&
        request.result?.kind !== "result" && request.result?.kind !== "terminal") this.#prepare(request);
    });
  }

  /**
   * The media reads that prepare one input keep the output map's urgency and
   * the segment they serve, so a container can run an exact nearby interval
   * before a speculative attempt to extend that input.
   *
   * @param {object} request
   * @param {number} from
   * @param {number} to
   * @returns {{ rank: number, topRank: number, serves: number, from: number, to: number, urgent?: boolean, deadlineAt?: number, requestId: string }}
   */
  #readPriority(request, from, to) {
    const serves = request.serves ?? request.from;
    const rank = this.#rankAt(request.output, serves);
    return { rank: Number.isFinite(rank?.rank) ? rank.rank : 0, topRank: Number.isFinite(rank?.topRank) ? rank.topRank : 0,
      ...(typeof rank?.urgent === "boolean" ? { urgent: rank.urgent } : {}),
      ...(Number.isFinite(rank?.deadlineAt) ? { deadlineAt: rank.deadlineAt } : {}),
      serves, from, to, requestId: `encode:${request.key}` };
  }

  /**
   * Whether bytes came during a try that the try may have missed. A try that
   * waits for named bytes is repeated only when some of them came, or when an
   * event named nothing; the others stand it as tried at this revision. In r36
   * a held-range check took 344 ms, and a piece of the file arriving during it
   * started another (torrent-tv/meta#178).
   */
  #arrivedFor(request) {
    if (request.revision === this.#revision) return false;
    const arrivals = request.arrivedMeanwhile ?? [];
    request.arrivedMeanwhile = null;
    if (request.unnamedArrival || request.result?.kind !== "needs-bytes" ||
      arrivals.some(arrived => awaitedIn(request.result, arrived))) return true;
    request.revision = this.#revision;
    return false;
  }

  /**
   * The end of an urgent input whose file must hold more media metadata than the whole budget, which no wait can give;
   * null for any other answer. The budget is divided anew first, since its capacity is that of the last division.
   */
  async #endedByCapacity(request, { kind, memory }) {
    if (kind !== "needs-memory" || !memory) return null;
    await this.#spent(request.timing, "budgetMs", () => this.#revise(), request);
    const capacity = this.#capacity();
    return capacity !== null && memory.file > capacity && this.#urgent(request.output, request.from)
      ? { kind: "terminal", reason: "media-metadata-exceeds-memory-capacity", bytes: memory.file, capacity } : null;
  }

  /** The reservation a packet input makes: all of it, or nothing. */
  #reserveFor(request) {
    return async bytes => {
      this.#wanted.set(request.key, { wanted: bytes, required: bytes });
      await this.#spent(request.timing, "budgetMs", () => this.#revise(), request);
      const capacity = this.#capacity();
      if (capacity !== null && bytes > capacity && this.#urgent(request.output, request.from)) {
        request.work?.memory(bytes)?.refuse();
        return { kind: "terminal", reason: "source-input-exceeds-memory-capacity", bytes, capacity };
      }
      return this.#hold(request, bytes);
    };
  }

  /**
   * Take `bytes` of the allowance for this request now, or answer null. The
   * release it answers carries the reservation's `hold`, its name in the memory
   * ledger, and `keep(bytes)`, which holds that much of it on in place of giving
   * the whole back and answers what gives the rest back.
   */
  #hold(request, bytes) {
    if (this.#requests.get(request.key) !== request) return null;
    this.#shared.trim(this.#allowed - this.#wholeBytes() - bytes);
    const claim = request.work?.memory(bytes);
    if (this.#allowed - this.held() < bytes) {
      claim?.refuse();
      return null;
    }
    claim?.grant();
    this.#wanted.delete(request.key);
    this.#holds += 1;
    const hold = `hold:${this.#holds}`;
    this.#wholes.set(hold, bytes);
    // The traced claim on the memory held now: the whole input's, then that of what is kept of it.
    let held = claim;
    const letGo = () => {
      this.#wholes.delete(hold);
      held?.release();
      queueMicrotask(() => this.memoryChanged());
    };
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      letGo();
    };
    const keep = kept => {
      if (released) return null;
      released = true;
      this.#wholes.set(hold, kept);
      held?.release();
      held = request.work?.memory(kept, undefined, undefined, true);
      queueMicrotask(() => this.memoryChanged());
      let given = false;
      return () => {
        if (given) return;
        given = true;
        letGo();
      };
    };
    return Object.assign(release, { hold, keep });
  }

  /**
   * Choose and copy one finite stretch of an original input, starting at the
   * request's `from` and ending at the largest `e <= to` such that every byte
   * of `from … e` is present now, the stretch copies no longer than an open,
   * and it fits the memory the budget allows. Files whole on this proxy's disk
   * are read there and not copied: they are bounded by neither, and an input of
   * them alone reaches `to`. One piece is the least it runs with; only that
   * least is required of the budget, and only that least being larger than the
   * policy's whole capacity is terminal.
   *
   * @returns {Promise<object | undefined>} Undefined when the request was withdrawn.
   */
  async #admitStretch(request, firstSources, files = new Map()) {
    const { output, from } = request;
    const sharing = files.size > 0 || firstSources.every(source => Array.isArray(source.input.commonRanges));
    const inMemory = sources => sources.filter(source => !files.has(source.fileIndex));
    // What a stretch copies, which is what the open is compared with.
    const copiedBytes = sources => originalInputBytes(inMemory(sources));
    const copiesNothing = inMemory(firstSources).length === 0;
    const memoryBytes = sources => sharing ? this.#shared.bytesNeeded(inMemory(sources)) : originalInputBytes(sources);
    // Record existing decisions only: diagnostics must not resolve another
    // interval or ask storage for an additional availability reading.
    const probes = [], reservations = [];
    let minimum = originalInputBytes(firstSources);
    const stretches = new Map([[from, { sources: firstSources, bytes: minimum }]]);
    const held = new Map();
    // What the container answered for each end that did not state an original
    // stretch: a resolution's own answer, or the error it threw.
    const unresolved = new Map();
    const at = async end => {
      if (!stretches.has(end)) {
        // A longer stretch that cannot be stated is not one to copy; the
        // shorter one already stated still runs.
        const current = () => this.#requests.get(request.key) === request && !request.controller.signal.aborted;
        const resolved = await this.#resolveTimed(request.timing, output, from, end, current, request.controller.signal,
          this.#readPriority(request, from, end)).catch(error => ({ kind: "error", error }));
        const original = resolved?.kind === "result" && resolved.sources?.every(source => source.input.original === true);
        stretches.set(end, original ? { sources: resolved.sources, bytes: originalInputBytes(resolved.sources) } : null);
        if (!original) unresolved.set(end, resolved);
      }
      return stretches.get(end);
    };
    const fits = async (end, maxBytes, memory = false) => {
      const stretch = await at(end);
      const withinLimit = Boolean(stretch) && (memory ? memoryBytes(stretch.sources) <= maxBytes && copiedBytes(stretch.sources) <= (target ?? minimum)
        : copiedBytes(stretch.sources) <= maxBytes);
      const result = !stretch ? "unresolved" : !withinLimit ? "size"
        : await this.#present(stretch.sources, held, request.timing, files) ? "fits" : "missing-bytes";
      probes.push({ end, limitBytes: maxBytes, bytes: stretch?.bytes ?? null, result,
        ...(sharing ? { bound: memory ? "memory" : "target", memoryBytes: stretch ? memoryBytes(stretch.sources) : null } : {}) });
      return result === "fits";
    };
    // Grows by doubling and then halves back: a handful of resolutions find
    // the end whether it is a piece away or the rest of the film.
    // THE LEAST THAT MAKES THE PIECE IT IS FOR. An input read from the keyframe
    // before starts one piece early; holding that piece alone would not make
    // the one the viewer wants (torrent-tv/meta#178).
    const serves = Math.max(from, Math.min(request.serves ?? from, request.to));
    let floor = from;
    if (serves > from) {
      const covering = await at(serves);
      if (this.#requests.get(request.key) !== request) return undefined;
      if (covering) { floor = serves; minimum = covering.bytes; }
      else {
        // NEVER A STRETCH ENDING BELOW THE PIECE IT IS FOR. While the stretch
        // through `serves` cannot be stated, the request waits as that
        // resolution answered (`needs-bytes` names the bytes that wake it), and
        // a terminal answer is its answer; `#from..#from` would start a run past
        // its input (torrent-tv/meta#341).
        const answer = unresolved.get(serves);
        if (answer?.kind === "error") throw answer.error;
        if (answer?.kind === "result" || !answer?.kind) {
          throw new Error(`the stretch #${from}..#${serves} is not stated as an original input`);
        }
        return answer;
      }
    }
    const longest = async (maxBytes, memory = false) => {
      let good = floor, bad = null, step = 1;
      while (bad === null) {
        const end = good + step;
        if (end > request.to) bad = request.to + 1;
        else if (await fits(end, maxBytes, memory)) { good = end; step *= 2; }
        else bad = end;
      }
      while (bad - good > 1) {
        const middle = Math.floor((good + bad) / 2);
        if (await fits(middle, maxBytes, memory)) good = middle; else bad = middle;
      }
      return good;
    };
    const sizing = this.#sizingFor(output);
    // THE BOUND IS THE COPY'S, so an input that copies nothing has none. Its
    // copy rate is never measured either: taken for "not known yet", a film
    // whole on disk was made one piece a run, each paying an open
    // (torrent-tv/meta#574).
    const target = copiesNothing ? Number.POSITIVE_INFINITY : sizing?.bytes ?? null;
    if (!copiesNothing && sizing && !sizing.openMeasured) request.timing.openApproximate = true;
    let end = floor;
    if (copiesNothing) end = request.to > floor && await fits(request.to, target) ? request.to : await longest(target);
    else if (target !== null && this.#heldRanges !== null) end = await longest(target);
    // TWO PIECES WHILE THE OUTPUT'S SPEED IS NOT KNOWN: a run measures it between
    // two closed pieces (`EncodeRun.#measureSpeed`), and the open, which sizes a
    // stretch, is derived from it. Sized at one piece for want of either, no run
    // would ever measure them. Only where the second piece is here: the first
    // is not kept waiting for it.
    if (end === from && request.to > from && this.#heldRanges !== null && !this.#speedKnownOf(output) &&
      await fits(from + 1, Number.POSITIVE_INFINITY)) end = from + 1;
    const targetEnd = end;
    if (this.#requests.get(request.key) !== request) return undefined;
    const minimumMemory = () => memoryBytes(stretches.get(floor).sources);
    this.#wanted.set(request.key, { wanted: memoryBytes(stretches.get(end).sources), required: minimumMemory() });
    await this.#spent(request.timing, "budgetMs", () => this.#revise(), request);
    if (this.#requests.get(request.key) !== request) return undefined;
    const capacity = this.#capacity();
    const minimumCapacity = originalInputBytes(inMemory(stretches.get(floor).sources));
    if (capacity !== null && minimumCapacity > capacity && this.#urgent(output, from)) {
      request.work?.memory(minimumCapacity)?.refuse();
      return { kind: "terminal", reason: "source-input-exceeds-memory-capacity", bytes: minimumCapacity, capacity };
    }
    const roomNow = () => Math.min(capacity ?? Number.POSITIVE_INFINITY, this.#allowed - this.held());
    let room = roomNow();
    let result;
    let copy = null;
    for (;;) {
      if (minimumMemory() > room) {
        // Wait for memory with the least it can run with, not the larger stretch.
        this.#wanted.set(request.key, { wanted: minimumMemory(), required: minimumMemory() });
        request.work?.memory(minimumMemory())?.refuse();
        return { kind: "needs-memory", bytes: minimumMemory() };
      }
      if (memoryBytes(stretches.get(end).sources) > room) {
        end = await longest(sharing ? room : Math.min(target ?? minimum, room), sharing);
        if (this.#requests.get(request.key) !== request) return undefined;
      }
      const chosen = stretches.get(end);
      // EVERY BYTE IS HERE BEFORE THE RUN IS ANSWERED. The stretch is copied
      // after the answer (`OriginalInput.js`), so a stretch that is not all
      // downloaded would start an encoder whose input then fails; checked here,
      // it waits for the bytes as one read of everything used to. Field
      // 2026-10-12: a cold MKV's first piece was answered, its stretch read
      // found pieces missing, and the run was refused for good (torrent-tv/meta#178).
      if (this.#heldRanges !== null && !await this.#present(chosen.sources, held, request.timing, files)) {
        const [first] = chosen.sources;
        return { kind: "needs-bytes", sourceKey: first.sourceKey, fileIndex: first.fileIndex, ranges: first.input.ranges,
          // Every source of the stretch, so the bytes of any of them wake it.
          awaiting: chosen.sources.map(source => ({ sourceKey: source.sourceKey, fileIndex: source.fileIndex, ranges: source.input.ranges })) };
      }
      if (this.#requests.get(request.key) !== request) return undefined;
      const needed = memoryBytes(chosen.sources);
      this.#wanted.set(request.key, { wanted: needed, required: needed });
      const { work } = request;
      if (sharing) {
        const reservation = { bytes: needed, minimumMemoryBytes: minimumMemory(), allowed: this.#allowed, held: this.held(), capacity, room: roomNow(), end };
        const storage = this.#shared.acquire(inMemory(chosen.sources), roomNow(), {
          readRanges: this.#read, now: this.#now, work, observeCopy: this.#observeCopyRead
        });
        reservations.push({ ...reservation, admitted: storage !== null });
        if (storage) {
          this.#wanted.delete(request.key);
          ({ result, copy } = await this.#onCopyService(work?.request, () =>
            admitOriginalInput({ sources: chosen.sources, storage, files, now: this.#now })));
        } else result = { kind: "needs-memory", bytes: needed };
      } else ({ result, copy } = await this.#onCopyService(work?.request, () => admitOriginalInput({ sources: chosen.sources,
        readRanges: this.#read, now: this.#now, work, observeCopy: this.#observeCopyRead,
        reserve: async bytes => {
          const reservation = { bytes, allowed: this.#allowed, held: this.held(), capacity,
            room: roomNow(), end };
          const release = this.#hold(request, bytes);
          reservations.push({ ...reservation, admitted: typeof release === "function" });
          return release;
        } })));
      // Another output's copy can take the room this one was sized for while
      // it was being chosen. A shorter stretch is tried at once rather than
      // waiting for a memory change that may never come.
      if (result.kind !== "needs-memory" || this.#requests.get(request.key) !== request || roomNow() >= room) break;
      room = roomNow();
    }
    if (result.kind === "needs-memory") this.#wanted.set(request.key, { wanted: minimumMemory(), required: minimumMemory() });
    if (result.kind === "result") {
      this.#logger?.info(`encode input selection of ${addressOf(output)}: ${JSON.stringify({
        from, requestedTo: request.to, serves, floor, targetEnd, chosenEnd: end,
        targetBytes: copiesNothing ? "nothing is copied" : target, minimumBytes: minimum, inputBytes: result.bytes,
        ...(sharing ? { minimumMemoryBytes: reservations.at(-1)?.minimumMemoryBytes ?? null, reservedMemoryBytes: reservations.at(-1)?.bytes ?? null } : {}),
        copyBytesPerMs: sizing?.copyBytesPerMs ?? null, openSeconds: sizing?.openSeconds ?? null,
        openMeasured: sizing?.openMeasured ?? null, reservations, probes
      })}`);
      Object.assign(result, { from, to: end });
      // The stretch is copied after the answer, while the run opens; the copy
      // service's capacity is learned over the busy period it ends in.
      const copied = result.whole ?? Promise.resolve(true);
      void copied.then(whole => {
        if (whole && result.copiedBytes + result.sharedBytes > 0) {
          try { this.#stretchCopied(output, from, end, result); }
          catch (error) { this.#logger?.warn(`encode input #${from}..#${end} of ${addressOf(output)}: what was told of its copy failed: ${escapeLogLine(error?.message ?? error)}`); }
        }
        this.#logger?.info(`encode input #${from}..#${end} of ${addressOf(output)}: ` + (whole
          ? `stretch copied, ${result.bytes} bytes in ${result.copyMs}ms of copying since it was admitted, ` +
            `beside ${copy?.beside ?? 1}; copied ${result.copiedBytes}, shared ${result.sharedBytes}, disk ${result.diskBytes} bytes`
          : result.copyFailed?.() ? "the stretch could not be copied: a piece it needs is no longer held"
            : "released before its stretch was copied"));
      });
    }
    return result;
  }

  #finishCopyRead = () => { this.#pendingCopyReads -= 1; };

  /** Observe physical contention, independently of which admissions earn byte credit. */
  #observeCopyRead = work => {
    this.#pendingCopyReads += 1;
    const trace = this.#busy?.trace;
    if (trace && !trace.overflow) {
      if (!work || work.owner !== trace.observer.owner) trace.incomplete = true;
      else if (!trace.participants.has(work.job)) {
        if (trace.participants.size === COPY_SAMPLE_PARTICIPANTS) {
          trace.overflow = true;
          trace.participants.clear();
        } else trace.participants.set(work.job, work);
      }
    }
    return this.#finishCopyRead;
  };

  /**
   * Make one copy on the copy service: it is in flight from now until its
   * input's `whole` settles, or until `admit` answers anything but an input.
   * Copies in flight make one busy period; when the last of them ends, the
   * bytes copied whole in the period over its length are one sample of the
   * service's capacity, kept only when every copy in it settled whole. Alone, a
   * copy's sample is its own rate (torrent-tv/meta#257).
   *
   * @param {object | undefined} observer - The traced admission, if observed.
   * @param {() => Promise<object>} admit
   * @returns {Promise<{ result: object, copy: { beside: number } }>} `copy.beside` is the most copies in flight
   *   during this one, itself included.
   */
  async #onCopyService(observer, admit) {
    const copy = { beside: 0 };
    const startsPeriod = this.#copies.size === 0;
    if (startsPeriod) this.#busy = { startedAt: this.#now(), bytes: 0, copies: 0, whole: true };
    if (observer && !this.#busy.trace) {
      this.#busy.trace = { observer, sampleStart: observer.now(), participants: new Map(), overflow: false,
        incomplete: !startsPeriod || this.#pendingCopyReads > 0 };
    }
    this.#copies.add(copy);
    for (const each of this.#copies) each.beside = Math.max(each.beside, this.#copies.size);
    let result = null;
    try {
      result = await admit();
    } finally {
      if (result?.kind === "result") {
        void (result.whole ?? Promise.resolve(true)).then(whole =>
          this.#copyEnded(copy, { whole: whole === true, bytes: result.copiedBytes }));
      } else this.#copyEnded(copy, null);
    }
    return { result, copy };
  }

  /**
   * @param {{ beside: number }} copy
   * @param {{ whole: boolean, bytes: number } | null} outcome - Null where nothing was admitted to copy.
   */
  #copyEnded(copy, outcome) {
    if (!this.#copies.delete(copy)) return;
    const busy = this.#busy;
    if (outcome && !outcome.whole) busy.whole = false;
    else if (outcome && outcome.bytes > 0) {
      busy.bytes += outcome.bytes;
      busy.copies += 1;
    }
    if (this.#copies.size > 0) return;
    this.#busy = null;
    const periodMs = this.#now() - busy.startedAt;
    const measured = busy.whole && busy.copies > 0 && periodMs > 0;
    if (!measured) return;
    keep(this.#copyRates, busy.bytes / periodMs);
    if (busy.trace) {
      const { observer, sampleStart, participants, incomplete, overflow } = busy.trace;
      const sampleEnd = observer.now();
      // The estimator alone owns the credited bytes and sizing elapsed time.
      // The monotonic bracket identifies when peers contended, not active time.
      const sample = observer.resourceObservation(COPY_SERVICE, "stretch-copy", { sampleStart, sampleEnd,
        ...(!overflow && !incomplete && participants.size > 0 && Number.isFinite(periodMs) ? {
          unit: "bytes", total: busy.bytes, done: busy.bytes, remaining: 0, periodMs,
          participantCount: participants.size, calibration: "copy-busy-period"
        } : { reason: overflow ? "overflow" : "not-observed" }) });
      for (const participant of participants.values()) participant.link("sample", sample);
    }
  }

  /** Whether every range of these sources is downloaded whole now. */
  async #present(sources, held, timing, files = new Map()) {
    for (const source of sources) {
      if (files.has(source.fileIndex)) continue;
      const name = `${source.sourceKey}:${source.fileIndex}`;
      if (!held.has(name)) held.set(name, await this.#spent(timing, "heldMs", () => Promise.resolve().then(() => this.#heldRanges(source)).catch(() => null)) ?? []);
      const ranges = [...held.get(name), ...this.#shared.available(source)].sort((a, b) => a[0] - b[0]);
      if (!source.input.ranges.every(([start, end]) => {
        let at = start;
        for (const [first, last] of ranges) {
          if (first > at) return false;
          if (last >= at) at = last + 1;
          if (at > end) return true;
        }
        return false;
      })) return false;
    }
    return true;
  }
}

/**
 * What an original input is made of: the path its runs take and, per source,
 * the ranges its container states of its layout and not of the film
 * (`commonRanges`). Every start shares them, but for an AVI whose index is in
 * parts: there they hold the parts the interval needs, more for a later one
 * (torrent-tv/meta#503), and these are those of the last input resolved. Null
 * where any source states none.
 *
 * @param {object[]} sources
 * @param {Map<number, object>} files - Sources opened whole from disk.
 * @returns {{ path: "original-copy" | "original-file", commonRanges: Map<string, Array<[number, number]>> | null }}
 */
function originalTermsOf(sources, files) {
  const known = sources.every(source => Array.isArray(source.input.commonRanges));
  const nameOf = source => `${source.sourceKey}:${source.fileIndex}`;
  return { path: sources.every(source => files.has(source.fileIndex)) ? "original-file" : "original-copy",
    commonRanges: known ? new Map(sources.map(source => [nameOf(source), source.input.commonRanges])) : null,
    sourceCommon: new Map(sources.map(source => [nameOf(source),
      Array.isArray(source.input.commonRanges) ? source.input.commonRanges : null])),
    diskSources: new Set(sources.filter(source => files.has(source.fileIndex)).map(nameOf)) };
}

/**
 * What a run over `stretch` would claim of the memory of encoder inputs, read
 * from the output's last resolved input: a packets input its piece's source
 * bytes as one whole reservation; a copied original, per source not opened
 * from disk, the stretch's range joined with the container's common ranges,
 * charged by the shared store only where no part holds it. A term that cannot
 * be stated is named: a source's common ranges,
 * or an input not resolved yet.
 *
 * @param {ReturnType<typeof originalTermsOf> | { path: "packets" } | undefined} terms
 * @param {Array<{ sourceId: string, first: number, last: number }>} stretch - Inclusive, per source.
 * @param {number} sourceBytes - The bytes the stretch's pieces read.
 * @returns {import("./memory-ledger.js").MemoryClaim | { unavailable: "common-ranges" | "input-path" }}
 */
function claimOf(terms, stretch, sourceBytes) {
  if (!terms) return { unavailable: "input-path" };
  if (terms.path === "packets") return { kind: "whole", bytes: sourceBytes };
  const bySource = new Map();
  for (const { sourceId, first, last } of stretch) {
    if (terms.diskSources.has(sourceId)) continue;
    const common = terms.sourceCommon.get(sourceId);
    if (!Array.isArray(common)) return { unavailable: "common-ranges" };
    bySource.set(sourceId, [...(bySource.get(sourceId) ?? common), [first, last]]);
  }
  return { kind: "shared", files: [...bySource].map(([file, ranges]) => ({ file, ranges: unionInclusive(ranges),
    commonRanges: terms.sourceCommon.get(file) })) };
}

/**
 * Whether some of the bytes an input waits for are among those that arrived.
 *
 * @param {{ sourceKey: string, fileIndex: number, ranges: Array<[number, number]>,
 *   awaiting?: Array<{ sourceKey: string, fileIndex: number, ranges: Array<[number, number]> }> }} waiting
 * @param {{ sourceKey: string, ranges: Array<{ fileIndex: number, start: number, end: number }> }} arrived
 * @returns {boolean}
 */
function awaitedIn(waiting, arrived) {
  const sources = waiting.awaiting ?? [waiting];
  return sources.some(source => source.sourceKey === arrived.sourceKey && Array.isArray(source.ranges) &&
    arrived.ranges.some(range => range.fileIndex === source.fileIndex &&
      source.ranges.some(([start, end]) => range.start <= end && range.end >= start)));
}

/**
 * Where a request has spent its time since it was asked, as one clause of its
 * log line. The resolutions include the reads of the file they made, and those
 * reads are split into the time spent behind earlier reads of the same file and
 * the time of the read itself; what is left of the total is the copy and the
 * waits between attempts for bytes or memory.
 *
 * @param {object | undefined} timing
 * @param {number} now
 * @returns {string}
 */
function describeTiming(timing, now) {
  if (!timing) return "";
  const statements = Object.entries(timing.readsByStatement ?? {}).map(([statement, measured]) =>
    `${statement} queued ${measured.queuedMs}ms/read ${measured.readMs}ms`).join(", ");
  return `; asked ${Math.max(0, now - timing.askedAt)}ms ago over ${timing.attempts} attempt(s): ` +
    `${timing.resolutions} resolution(s) ${timing.resolveMs}ms ` +
    `(${timing.reads} file read(s): queued ${timing.queuedMs}ms, reading ${timing.readMs}ms), ` +
    (statements ? `by statement: ${statements}, ` : "") +
    `held ranges ${timing.heldMs}ms, budget ${timing.budgetMs}ms` +
    // Where a packet input's walk spent its read: waiting for the same
    // track's earlier walks, or reading the file (r62, torrent-tv/meta#178).
    (timing.walk ? `; packet walk waited ${timing.walk.lockMs}ms for its track and read ${timing.walk.reads} time(s), ${timing.walk.bytes} bytes of the file` : "") +
    (timing.openApproximate ? "; sized by the host's startup open, this output has not opened yet" : "");
}

/** The packet facts whose bytes admission just accepted, in the source clock. */
function describePacketInput(output, sources) {
  const copiedVideo = output.spec?.video && !output.spec.video.encode;
  return `; packet input ${JSON.stringify(sources.map(({ fileIndex, input }) => ({
    fileIndex, from: input.from, to: input.to,
    ...(copiedVideo ? { copiedVideo: input.tracks.filter(each => each.track.type === "video").map(each => ({
      trackId: each.track.trackNumber, count: each.packets.length,
      firstPts: each.packets.at(0)?.pts ?? null, lastPts: each.packets.at(each.packets.length - 1)?.pts ?? null
    })) } : {})
  })))}`;
}

/** Of how many parts of the files' indexes an input was stated; nothing where no file has its index in parts. */
function describeIndexParts(sources) {
  const counted = sources.flatMap(source => source.input.indexParts ?? []);
  if (!counted.length) return "";
  const sumOf = name => counted.reduce((sum, parts) => sum + parts[name], 0);
  return `, index parts ${sumOf("stated")} of ${sumOf("total")}`;
}

function addressOf(output) { return output.outputKey ?? output.id; }
function keyOf(output, from) { return `${addressOf(output)}:${from}`; }
