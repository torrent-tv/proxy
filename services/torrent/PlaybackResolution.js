/**
 * @file The download map's pass: what the torrent is told about the file a
 * viewer plays, worked out from the viewers' map (torrent-tv/meta#270, #273).
 *
 * `DownloadMaps` hands it a file's map; it answers the windows of source bytes
 * the swarm is to fetch. It owns what that pass keeps from map to map: the
 * projection of each played file (`PlaybackProjection`), what each segment of
 * each output reads and the bytes it was worked out to read, the cost of the
 * passes. Everything it reads of the world comes in by a port: the file's
 * parameters, the resolver of a segment's source ranges, the rule of what a
 * segment reads, the outputs somebody watches, the piece length, the table of
 * what each segment reads, the wait-trace and the log.
 */

import { performance } from "node:perf_hooks";
import { bindMergePrediction, inheritMergeSample, mergePredictionScope, offerMergePrediction,
  rejectMergePredictionOverflow, rememberMergeSample } from "../../utils/forecast-prediction.js";
import { openingAlias, openingPort, openingRead, openingTime, reserveOpening } from "../../utils/opening-owner.js";
import { takeTurns } from "../../utils/take-turns.js";
import { joinedWithinPieces } from "./demand/pieces.js";
import { PlaybackProjection } from "./PlaybackProjection.js";

/** The identity and unit of a required range merge, even when its geometry
 * or current work is not known. */
function rangeMergeWork({ sourceKey, fileIndex, outputKey, segmentIndex, trackIndex, actionId },
  observation = null, amount = null) {
  const identity = [sourceKey ?? null, fileIndex ?? null, outputKey ?? null, segmentIndex ?? null];
  if (outputKey === null || outputKey === undefined) identity.push(trackIndex ?? null);
  return {
    id: `P4.1/${JSON.stringify(identity)}`, actionId,
    ...(observation ? { operationId: mergeOperationId(observation), observation } : {}),
    kind: "work", state: "pending",
    remainingWork: { amount, unit: "input-ranges" }, service: null
  };
}

export function unknownRangeMergeWork(request) {
  return request.includeUnknown ? [rangeMergeWork(request)] : [];
}

function mergeOperationId({ clockEpoch, sourceKey, fileIndex, sourceLifetime, pass, revision, outputKey, segmentIndex }) {
  return JSON.stringify([clockEpoch, sourceKey, fileIndex, sourceLifetime, pass, revision, outputKey, segmentIndex]);
}

/** A sample is only looked up by the exact input array and piece length
 * within a file lifetime. Check its provenance before binding it to current
 * work; the previous operation and its actions keep their own identities. */
function compatibleMergeService(record, capture, ageMs) {
  if (!capture) return null;
  const current = record.observation;
  const { amount, unit } = record.remainingWork;
  if (capture.owner !== "proxy-playback-resolution" || capture.clock !== "performance" ||
    capture.validity !== "valid" || unit !== "input-ranges" ||
    !Number.isSafeInteger(amount) || amount <= 0 || capture.inputRangeCount !== amount ||
    !Number.isFinite(capture.rate) || capture.rate <= 0 ||
    current.sourceKey !== capture.sourceKey || current.fileIndex !== capture.fileIndex ||
    !Number.isSafeInteger(current.sourceLifetime) || current.sourceLifetime !== capture.sourceLifetime ||
    !Number.isFinite(current.pieceLength) || current.pieceLength <= 0 || current.pieceLength !== capture.pieceLength ||
    !Number.isFinite(capture.clockEpoch) || current.clockEpoch !== capture.clockEpoch ||
    !Number.isSafeInteger(capture.pass) || !Number.isSafeInteger(current.pass) || capture.pass > current.pass ||
    !Number.isSafeInteger(capture.revision) || !Number.isSafeInteger(current.revision) ||
    (capture.pass === current.pass && capture.revision !== current.revision) ||
    typeof capture.outputKey !== "string" || !Number.isSafeInteger(capture.segmentIndex) ||
    capture.operationId !== mergeOperationId(capture) || capture.operationId === record.operationId ||
    !Number.isFinite(capture.startedAt) || !Number.isFinite(capture.completedAt) ||
    capture.completedAt <= capture.startedAt || !Number.isFinite(capture.completedAt - capture.startedAt) ||
    !Number.isFinite(ageMs) || ageMs < 0 ||
    !Array.isArray(capture.actionIds) || !capture.actionIds.every(id => typeof id === "string" && id.length > 0) ||
    capture.actionId !== (capture.actionIds.length === 1 ? capture.actionIds[0] : null)) return null;
  const savedCapture = { ...capture, actionIds: [...capture.actionIds], ageMs };
  inheritMergeSample(capture, savedCapture);
  return { key: "proxy-main-thread", unit, rate: capture.rate, rateKey: capture.id,
    appliesTo: { id: record.id, actionId: record.actionId, operationId: record.operationId, amount, unit },
    capture: savedCapture };
}

/** One offer for the still-pending convert in this pass. Its cached input
 * must be the same pinned range array; a later convert gets another lifetime. */
function offerMerge(pass, outputKey, segmentIndex, ranges) {
  const key = JSON.stringify([outputKey, segmentIndex]);
  const offers = pass.mergeOffers ??= new Map();
  const kept = offers.get(key);
  if (kept?.ranges === ranges) return kept;
  closeMergeOffer(kept);
  offers.delete(key);
  const release = reserveOpening(pass.trace, "prediction");
  if (!release) return null;
  const instance = { ranges, release, demands: new WeakMap() };
  offers.set(key, instance);
  return instance;
}

function closeMergeOffer(instance) {
  if (!instance || instance.closed) return;
  instance.closed = true;
  instance.release();
}

function takeMergeOffer(pass, outputKey, segmentIndex, ranges) {
  if (!pass.mergeOffers) return null;
  const key = JSON.stringify([outputKey, segmentIndex]);
  const instance = pass.mergeOffers.get(key);
  pass.mergeOffers.delete(key);
  if (instance?.ranges === ranges) return instance;
  closeMergeOffer(instance);
  return null;
}

export class PlaybackResolution {
  #paramsFor;
  #sourceRanges;
  #segmentReading;
  #playedOutputsOf;
  #pieceLengthOf;
  #noteSegmentInput;
  #refresh;
  #observeWait;
  #observeOpeningWork;
  #openingTrace;
  #openingTraceFor;
  #logger;
  #now;
  #clock;
  #turns;
  #openingPasses = new Map();
  #nextOpeningPass = 0;
  #nextSourceLifetime = 0;
  /** Merge rates by file lifetime, raw range array and piece length. A weak
   * key lets the sample go with the range array rather than retaining it. */
  #mergeCaptures = new Map();
  /** What the torrent is told of each played file, kept from map to map (`PlaybackProjection`); forgotten with the source. */
  #projections = new Map();
  /**
   * WHAT ONE SEGMENT OF AN OUTPUT IS, kept from pass to pass: where it lies in
   * the source, what it reads — its tracks and the key its bytes are kept under
   * — and, once known, those bytes joined at the precision the torrent fetches,
   * by output and segment. Worked out again only when the output's timeline,
   * the tracks, the file's start time or the output's choices change; forgotten
   * with the source. None of it depends on where a viewer stands, and a pass is
   * made every time one moves: looked up, made and joined again for each of a
   * film's 3500 segments on every pass, they were 6 s of the 40 s the passes
   * cost the main thread in fifteen minutes on Home Assistant (r30,
   * torrent-tv/meta#178).
   */
  #segmentReadings = new Map();
  /** The choices of one output's tracks as a key, worked out once for the list of them a pass shares. */
  #choicesKeys = new WeakMap();
  /** An output's cut grid, checked once for each timeline. */
  #checkedGrids = new WeakMap();
  /**
   * How many bytes a second of an output's film takes, from what it has made,
   * read again only when what it has made changes (`SegmentStore.revisionOf`):
   * summed over every made segment on every pass, it was a walk of the whole
   * film a second (torrent-tv/meta#178).
   */
  #madeRates = new Map();
  // WHAT THE PASSES COST, said once a minute: how many maps were taken, how
  // many segments a map made the projection work out again and how many of
  // those maps it worked out whole, how many segments had their ranges worked
  // out, the windows told, and the time from a pass's start to its result —
  // which includes waits for reads, so it bounds the main thread's share
  // rather than measuring it (torrent-tv/meta#178).
  #passCosts;
  // A container whose packet table a pass did not wait for builds the map
  // again once, when the table is built or refused (`directSegmentInput`).
  #refreshAfterTable = new WeakSet();

  /**
   * @param {object} ports
   * @param {(request: { sourceKey: string, fileIndex: number, requestId?: string, packetInterval?: object, demand?: object }) => Promise<object | null>} ports.paramsFor
   * @param {object} ports.sourceRanges - `SegmentSourceRanges`.
   * @param {(trackList: object[], choices: object[], sourceInterval: object) => object | null} ports.segmentReading
   * @param {(sourceKey: string, fileIndex: number) => object[]} ports.playedOutputsOf
   * @param {(sourceKey: string) => number} ports.pieceLengthOf - NaN when the torrent is not known.
   * @param {(sourceKey: string, fileIndex: number, outputKey: string, index: number, joined: Array<[number, number]>) => void} ports.noteSegmentInput
   * @param {(sourceKey: string, fileIndex: number) => Promise<unknown>} ports.refresh
   * @param {(sourceKey: string, event: string, fields: object) => void} ports.observeWait
   * @param {(records: object[], edge: object) => void} [ports.observeOpeningWork] - Synchronous observation of real pending merge work.
   * @param {import("../../utils/logger.js").ProxyLogger} [ports.logger]
   * @param {() => number} [ports.now] - The clock of the once-a-minute reading.
   * @param {() => number} [ports.clock] - Pass and P4.1 timing.
   * @param {() => (() => Promise<unknown>)} [ports.turns]
   */
  constructor({ paramsFor, sourceRanges, segmentReading, playedOutputsOf, pieceLengthOf, noteSegmentInput, refresh,
    observeWait, observeOpeningWork = null, logger, now = Date.now, clock = () => performance.now(), turns = takeTurns,
    openingTrace, openingTraceFor }) {
    this.#paramsFor = paramsFor;
    this.#sourceRanges = sourceRanges;
    this.#segmentReading = segmentReading;
    this.#playedOutputsOf = playedOutputsOf;
    this.#pieceLengthOf = pieceLengthOf;
    this.#noteSegmentInput = noteSegmentInput;
    this.#refresh = refresh;
    this.#observeWait = observeWait;
    this.#observeOpeningWork = observeOpeningWork;
    this.#openingTrace = openingTrace;
    this.#openingTraceFor = openingTraceFor;
    this.#logger = logger;
    this.#now = now;
    this.#clock = clock;
    this.#turns = turns;
    this.#passCosts = { since: now(), passes: 0, whole: 0, reworked: 0, resolved: 0, windows: 0, ms: 0, maxMs: 0 };
  }

  /** The file has no playback zones: what is told of it is emptied. */
  clear(sourceKey, fileIndex) {
    this.#projections.get(`${sourceKey}:${fileIndex}`)?.clear();
    this.#openingPasses.delete(`${sourceKey}:${fileIndex}`);
  }

  /** Inspect only the source ranges already resolved for the stated windows. */
  demandsOf(sourceKey, fileIndex, purposes, windows) {
    const projection = this.#projections.get(`${sourceKey}:${fileIndex}`);
    return projection?.demandRangesOf(purposes, windows, projection.fileSize);
  }

  /** The source is forgotten: its projections, records and made rates go. */
  forget(sourceKey) {
    for (const key of this.#segmentReadings.keys()) if (key.startsWith(`${sourceKey}:`)) this.#segmentReadings.delete(key);
    for (const key of this.#projections.keys()) if (key.startsWith(`${sourceKey}:`)) this.#projections.delete(key);
    for (const key of this.#madeRates.keys()) if (key.startsWith(`${sourceKey}:`)) this.#madeRates.delete(key);
    for (const key of this.#openingPasses.keys()) if (key.startsWith(`${sourceKey}:`)) this.#openingPasses.delete(key);
    for (const key of this.#mergeCaptures.keys()) if (key.startsWith(`${sourceKey}:`)) this.#mergeCaptures.delete(key);
  }

  /** Opening work already queued by the current projection, up until the
   * pass attempts it. Inspect only the requested segment and its cache,
   * without starting a read or creating a segment record in the cache.
   * For required inputs, includeUnknown also accounts for absent live work. */
  startupWorkOf(request) {
    const live = this.#liveStartupWorkOf(request);
    return live ? [live] : unknownRangeMergeWork(request);
  }

  #liveStartupWorkOf({ consumerId, seekId, waitId, actionId, sourceKey, fileIndex, outputKey, segmentIndex, prediction }) {
    if (typeof sourceKey !== "string" || !Number.isSafeInteger(fileIndex) ||
      typeof outputKey !== "string" || !Number.isSafeInteger(segmentIndex)) return null;
    const fileKey = `${sourceKey}:${fileIndex}`;
    const pass = this.#openingPasses.get(fileKey);
    const queue = pass?.queue;
    if (!queue || pass.map.sourceKey !== sourceKey || pass.map.fileIndex !== fileIndex ||
      !pass.map.isCurrent() || this.#mergeCaptures.get(fileKey) !== pass.lifetime ||
      !queue.canMerge || queue.withdrawn.has(JSON.stringify([outputKey, segmentIndex]))) return null;
    const interval = queue.projection.unresolvedIntervalOf(outputKey, segmentIndex);
    const reader = queue.readers.get(outputKey);
    if (!interval || !reader) return null;
    const matches = one => one.outputKey === outputKey &&
      one.from < interval.to && interval.from < one.to && one.consumerId === consumerId && one.seekId === seekId &&
      one.waitId === waitId && one.isCurrent() &&
      (one.actionId === actionId || (one.actionId === undefined && actionId === JSON.stringify([consumerId, seekId, waitId])));
    const demand = pass.map.openingDemands.find(matches);
    if (!demand) return null;
    const active = queue.active?.outputKey === outputKey && queue.active.index === segmentIndex ? queue.active : null;
    const record = active?.record ??
      this.#segmentRecordOf(reader.records, { index: segmentIndex, tracks: reader.choices }, reader.facts, false);
    if (!record.reading) return null;
    // The turn may already have pinned its range array, or begun a read
    // whose result is not yet known. Do not price it from a newer cache fact.
    const known = active?.reading ? null : (active?.known ?? this.#knownRangesOf(record));
    const { pieceLength } = queue;
    if (known ? known.ranges.length === 0 || (record.ranges === known.ranges && record.pieceLength === pieceLength)
      : queue.waiting.has(outputKey)) return null;
    const openingId = demand.actionId ?? JSON.stringify([consumerId, seekId, waitId]);
    const capture = known && pass.lifetime.samples.get(known.ranges)?.get(pieceLength);
    const ageMs = capture ? this.#clock() - capture.completedAt : null;
    const work = rangeMergeWork({ sourceKey, fileIndex, outputKey, segmentIndex, actionId: openingId },
      { sourceKey, fileIndex, outputKey, segmentIndex, pass: pass.id, revision: pass.map.revision,
        pieceLength, sourceLifetime: pass.lifetime.id, clockEpoch: performance.timeOrigin }, known?.ranges.length ?? null);
    work.service = compatibleMergeService(work, capture, ageMs);
    if (known && prediction &&
        pass.traceCurrent?.() && this.#sourceRanges.hasCurrentRangeProof?.(known.ranges) !== false) {
      let candidate;
      for (const opening of pass.map.openingDemands) {
        if (opening.firstSegmentIndex !== segmentIndex || !matches(opening)) continue;
        const scope = mergePredictionScope(prediction, pass.trace, opening);
        if (!scope) continue;
        if (candidate) return work; // More than one eligible typed edge: neither owns the forecast demand uniquely.
        candidate = { opening, scope };
      }
      if (candidate) {
        const instance = offerMerge(pass, outputKey, segmentIndex, known.ranges);
        if (instance) offerMergePrediction(work, pass.trace, instance, candidate.opening, candidate.scope);
        else rejectMergePredictionOverflow(work);
      }
    }
    return work;
  }

  /** One output's segments, by index. */
  #segmentRecordsOf(map, output) {
    const key = `${map.sourceKey}:${map.fileIndex}:${output.outputKey}`;
    let records = this.#segmentReadings.get(key);
    if (!records) this.#segmentReadings.set(key, records = new Map());
    return records;
  }

  #choicesKeyOf(choices, keep = true) {
    let key = this.#choicesKeys.get(choices);
    if (key === undefined) {
      key = choices.map(choice => `${choice.type}/${choice.index}/${choice.mode}`).join(",");
      if (keep) this.#choicesKeys.set(choices, key);
    }
    return key;
  }

  #segmentRecordOf(records, demand, { timeline, trackList, shift, map }, keepChoicesKey = true) {
    const choicesKey = this.#choicesKeyOf(demand.tracks, keepChoicesKey);
    const kept = records.get(demand.index);
    if (kept && kept.timeline === timeline && kept.trackList === trackList && kept.shift === shift && kept.choicesKey === choicesKey) return kept;
    const sourceInterval = timeline.sourceInterval(demand.index, demand.index, shift);
    const found = this.#segmentReading(trackList, demand.tracks, sourceInterval);
    const reading = found && { ...found, rangesKey: this.#sourceRanges.keyOf(map.sourceKey, map.fileIndex, found.interval) };
    // `joined` is the segment's ranges as the torrent is told them, made from
    // the list `ranges` at `pieceLength`; `registered` is the list the input
    // table was last given.
    return { timeline, trackList, shift, choicesKey, sourceInterval, reading,
      ranges: null, pieceLength: Number.NaN, joined: null, registered: null };
  }

  #knownRangesOf(record) {
    return record.ranges ? { ranges: record.ranges, method: "segment-record-cache" }
      : this.#sourceRanges.cached(record.reading.rangesKey);
  }

  #gridOf(timeline) {
    if (!timeline || typeof timeline !== "object") return null;
    if (this.#checkedGrids.has(timeline)) return this.#checkedGrids.get(timeline);
    const grid = timeline.published ?? timeline.boundaries;
    if (!Array.isArray(grid)) {
      this.#checkedGrids.set(timeline, null);
      return null;
    }
    for (let index = 0; index + 1 < grid.length; index++) {
      if (!Number.isFinite(grid[index]) || !Number.isFinite(grid[index + 1]) || !(grid[index + 1] > grid[index])) {
        throw new Error("An output segment needs a valid interval.");
      }
    }
    this.#checkedGrids.set(timeline, grid);
    return grid;
  }

  #bytesPerSecondOf(entry) {
    const kept = this.#madeRates.get(entry.outputKey);
    if (kept && kept.revision === entry.revision && kept.timeline === entry.timeline) return kept.bytesPerSecond;
    let bytes = 0, seconds = 0;
    for (const [index, size] of entry.sizes()) {
      const span = entry.timeline.publishedStartOf(index + 1) - entry.timeline.publishedStartOf(index);
      if (span > 0) { bytes += size; seconds += span; }
    }
    const bytesPerSecond = seconds > 0 ? bytes / seconds : null;
    this.#madeRates.set(entry.outputKey, { revision: entry.revision, timeline: entry.timeline, bytesPerSecond });
    return bytesPerSecond;
  }

  #notePass({ whole = false, reworked = 0, resolved = 0, windows = 0, ms = 0 }) {
    const passCosts = this.#passCosts;
    passCosts.passes += 1;
    if (whole) passCosts.whole += 1;
    passCosts.reworked += reworked; passCosts.resolved += resolved; passCosts.windows += windows;
    passCosts.ms += ms; passCosts.maxMs = Math.max(passCosts.maxMs, ms);
    const now = this.#now();
    if (now - passCosts.since < 60_000) return;
    this.#logger?.info(`download map passes in ${((now - passCosts.since) / 1000).toFixed(1)}s: ${passCosts.passes} map(s), ` +
      `${passCosts.whole} worked out whole, ${passCosts.reworked} segment(s) worked out again, ` +
      `${passCosts.resolved} segment(s) had their ranges worked out, ${passCosts.windows} window(s) told; ` +
      `${Math.round(passCosts.ms)}ms from start to result in all, longest ${Math.round(passCosts.maxMs)}ms`);
    Object.assign(passCosts, { since: now, passes: 0, whole: 0, reworked: 0, resolved: 0, windows: 0, ms: 0, maxMs: 0 });
  }

  #refreshWhenBuilt(container, built, { sourceKey, fileIndex }) {
    if (this.#refreshAfterTable.has(container)) return;
    this.#refreshAfterTable.add(container);
    void built.then(() => {
      this.#refreshAfterTable.delete(container);
      return this.#refresh(sourceKey, fileIndex);
    }).catch(error => this.#logger?.warn(`download map after a packet table: ${error?.message ?? error}`));
  }

  /**
   * One pass over a file's map.
   *
   * @param {{ sourceKey: string, fileIndex: number, zones: object[], isCurrent: () => boolean,
   *   revision?: number, openingDemands?: object[],
   *   workingOut?: (priority: number, zonesOf: () => object[]) => void }} map
   * @returns {Promise<object[]>} The windows to tell the torrent; empty when the map was replaced meanwhile.
   */
  async resolve(map) {
    if (!map.isCurrent()) return [];
    const fileKey = `${map.sourceKey}:${map.fileIndex}`;
    this.#openingPasses.delete(fileKey);
    let lifetime = this.#mergeCaptures.get(fileKey);
    if (!lifetime) {
      lifetime = { id: ++this.#nextSourceLifetime, samples: new WeakMap() };
      this.#mergeCaptures.set(fileKey, lifetime);
    }
    const trace = openingPort(map.sourceKey, map.openingTrace ?? this.#openingTrace, this.#openingTraceFor);
    const pass = { map, id: ++this.#nextOpeningPass, lifetime, queue: null, trace };
    const traceCurrent = trace ? () => map.isCurrent() && this.#mergeCaptures.get(fileKey) === lifetime : undefined;
    pass.traceCurrent = traceCurrent;
    if (map.openingDemands?.length && Number.isSafeInteger(map.revision)) this.#openingPasses.set(fileKey, pass);
    try {
      return await this.#resolve(map, fileKey, pass);
    } finally {
      for (const offer of pass.mergeOffers?.values() ?? []) closeMergeOffer(offer);
      if (this.#openingPasses.get(fileKey) === pass) this.#openingPasses.delete(fileKey);
    }
  }

  async #resolve(map, fileKey, pass) {
    if (map.zones.length === 0) {
      this.#projections.get(fileKey)?.clear();
      map.openingResolved?.(true);
      return [];
    }
    const { trace, traceCurrent } = pass;
    const traceOf = trace ? demands => ({ openingTrace: trace, openingContext: map.openingContext, openingIsCurrent: traceCurrent,
      openingEdges: Object.freeze((demands ?? []).filter(demand => demand.openingContext).map(demand => Object.freeze({
        context: demand.openingContext, isCurrent: () => traceCurrent() && demand.isCurrent() && demand.openingIsCurrent?.() !== false
      }))) }) : undefined;
    const traceInput = traceOf?.(map.openingDemands);
    const address = { sourceKey: map.sourceKey, fileIndex: map.fileIndex };
    const params = await this.#paramsFor({ ...address, ...traceInput });
    if (!params || !map.isCurrent()) return [];
    const tracks = await this.#sourceRanges.tracksOf(params, () => map.isCurrent());
    if (tracks.kind !== "result") return [];
    const container = tracks.container;
    const media = await this.#sourceRanges.shiftOf(params, () => map.isCurrent());
    if (media.kind !== "result") return [];
    const shift = media.shift;
    // A zone's ranges are stated to the torrent at the precision it fetches:
    // ranges closer than a piece hold the same pieces as one.
    const pieceLength = this.#pieceLengthOf(map.sourceKey);
    const canMerge = Number.isFinite(pieceLength) && pieceLength > 0;
    const passStartedAt = this.#clock();
    // THE PROJECTION IS KEPT while what it was made from stands: the file's
    // tracks, where its clock starts and how the torrent fetches. Any of them
    // changed, every segment's ranges are other ranges.
    let projection = this.#projections.get(fileKey);
    if (!projection || projection.trackList !== tracks.trackList || projection.shift !== shift ||
      !Object.is(projection.pieceLength, pieceLength)) {
      projection?.clear();
      projection = new PlaybackProjection();
      Object.assign(projection, { trackList: tracks.trackList, shift, pieceLength });
      this.#projections.set(fileKey, projection);
    }
    projection.fileSize = params.fileSize;
    // Every output of this file somebody is watching, with what decides how
    // long its segments take to make and deliver, what it has made, and what
    // its next run would copy.
    const played = [];
    /** By output: what its segments read and how they are looked up. */
    const readers = new Map();
    for (const entry of this.#playedOutputsOf(map.sourceKey, map.fileIndex)) {
      const grid = this.#gridOf(entry.timeline);
      if (!grid) continue;
      // Every piece answers for its exact ending boundary, as the encode
      // plan reads it: the player may request the preceding piece there.
      played.push({ outputKey: entry.outputKey, grid, encodeSpeed: entry.encodeSpeed,
        bytesPerSecond: this.#bytesPerSecondOf(entry), linkMbps: entry.linkMbps,
        readyRevision: entry.revision, ready: entry.sizes, target: entry.target });
      readers.set(entry.outputKey, { records: this.#segmentRecordsOf(map, entry), choices: entry.choices,
        facts: { timeline: entry.timeline, trackList: tracks.trackList, shift, map } });
    }
    // WHAT THE MAP CHANGED, and only that, is worked out again here.
    projection.update({ zones: map.zones, outputs: played });
    const reworked = projection.lastUpdate;
    // The projected demand is now authoritative for this pass, including
    // while it waits on navigation and earlier segments. Withdraw unresolved
    // attempts that actually returned without a merge, until the next pass.
    const waiting = new Set();
    pass.queue = { projection, readers, pieceLength, canMerge, waiting, withdrawn: new Set(), active: null };
    let resolved = 0;
    // A container that names the bytes of an interval from an index it holds
    // answers every segment by arithmetic: once that index is read
    // ("source-navigation"), the ranges are computed here directly instead of
    // through the file's queue of reads, three steps per segment. On Home
    // Assistant those steps made a pass over a two-hour AVI take minutes while
    // the arithmetic takes milliseconds (torrent-tv/meta#151).
    const navigated = await this.#sourceRanges.navigable(params, () => map.isCurrent());
    if (navigated.kind === "stale") return [];
    const direct = navigated.kind === "result" && navigated.value === true &&
      typeof container?.readSourceRanges === "function" ? container : null;
    // An output whose file-level reading is not there in this pass — the
    // index or Cues that say where a segment is, not yet downloaded, or the
    // table its segments read, refused memory — answers its other segments
    // the same way. One unanswered request is kept to be retried when the
    // bytes or the memory change, and the map is built again when it
    // answers; asking every segment held the main thread for 3.3 s on a cold
    // two-hour AVI (torrent-tv/meta#178).
    const turn = this.#turns();
    // ONLY THE SEGMENTS WHOSE RANGES ARE NOT KNOWN are worked out, in the
    // order the swarm is to fetch them. Range resolution can use either a
    // direct source index or the fallback reads below; yield between zones
    // in both cases so a large map cannot hold the main thread across its
    // full projection.
    for (const zone of projection.unresolved()) {
      if (!map.isCurrent()) return [];
      const reader = readers.get(zone.outputKey);
      const demand = reader && { index: zone.index, tracks: reader.choices };
      // An opening in this map can be temporarily inactive and resume before
      // the pass ends. Track its actual attempt regardless of that transient
      // state; lookup and capture attribution still require current demand.
      const openings = reader && canMerge && Number.isSafeInteger(map.revision) ? (map.openingDemands ?? []).filter(opening => opening.outputKey === zone.outputKey &&
        opening.from < zone.to && zone.from < opening.to) : [];
      // Only inspect cached facts before this turn. Do not update either
      // segment cache or start a read before the existing currency check.
      const upcoming = openings.length > 0 ? this.#segmentRecordOf(reader.records, demand, reader.facts) : null;
      const knownBeforeTurn = upcoming?.reading ? this.#knownRangesOf(upcoming) : null;
      if (openings.length > 0 && this.#openingPasses.get(fileKey) === pass) {
        pass.queue.active = { outputKey: zone.outputKey, index: zone.index, record: upcoming,
          known: knownBeforeTurn, reading: false };
      }
      await turn();
      if (!map.isCurrent()) return [];
      const resolutionStartedAt = this.#clock();
      const dimensions = trace ? { lane: direct ? "direct" : "file", statement: "segment-ranges",
        ...(Number.isSafeInteger(map.revision) ? { mapRevision: map.revision } : {}), pass: pass.id, segment: zone.index,
        ...(reader ? { output: openingAlias(trace, reader.facts.timeline), selection: openingAlias(trace, reader.choices) } : {}) } : undefined;
      const operation = trace && openingRead(trace, "P4.1", pass.lifetime, dimensions);
      const attach = trace ? (op, predicted) => {
        if (!op) return;
        op.attach(map.openingContext, undefined, traceCurrent);
        for (const demand of openings) {
          const edge = op.attach(demand.openingContext, undefined,
            () => traceCurrent() && demand.isCurrent() && demand.firstSegmentIsCurrent?.() !== false && demand.openingIsCurrent?.() !== false);
          if (predicted) bindMergePrediction(trace, predicted, demand, op.id, edge);
        }
      } : undefined;
      attach?.(operation);
      operation?.mark("demand");
      let traceReason = "index-missing";
      const resolution = { outcome: "unresolved", method: null, trackCount: null, rangeCount: null, rangeBytes: null };
      const resolutionId = `${map.fileIndex}:${zone.outputKey}:${zone.index}:${passStartedAt.toFixed(3)}`;
      this.#observeWait(map.sourceKey, "process", { process: "P4.1", phase: "begin", resolutionId,
        sourceId: `${map.sourceKey}:${map.fileIndex}`, fileIndex: map.fileIndex, outputKey: zone.outputKey,
        segment: zone.index, priority: zone.priority, deadlineAt: zone.deadlineAt });
      try {
        if (!reader) {
          resolution.outcome = "reader-missing";
          continue;
        }
        // WHAT A SEGMENT READS IS WORKED OUT ONCE (`#segmentRecordOf`). Rebuilt
        // for every segment of the film on every map, this pass held the main
        // thread up to 1.5 s at a time on Home Assistant (torrent-tv/meta#178).
        const record = upcoming ?? this.#segmentRecordOf(reader.records, demand, reader.facts);
        if (pass.queue.active) pass.queue.active.record = record;
        if (reader.records.get(zone.index) !== record) reader.records.set(zone.index, record);
        const reading = record.reading;
        if (!reading) {
          resolution.outcome = "segment-reading-unavailable";
          projection.setUnreadable(zone.outputKey, zone.index);
          if (trace) projection.noteRangeProof(zone.outputKey, zone.index, false);
          continue;
        }
        const { wanted, modes, interval, rangesKey } = reading;
        resolution.trackCount = wanted.length;
        resolution.trackIds = wanted.map(track => track.trackNumber);
        resolution.sourceInterval = { from: interval.from, to: interval.to };
        const convert = (ranges, method, retained = false) => {
          const currentProof = trace && traceCurrent() && this.#sourceRanges.hasCurrentRangeProof?.(ranges) !== false;
          if (operation && currentProof) {
            operation.range("raw-map", ranges);
            if (retained) operation.cache("raw-ranges", "hit", "map-returned");
          } else if (operation) traceReason = "stale-result";
          if (record.ranges !== ranges || record.pieceLength !== pieceLength) {
            // A result from a read is now known, but has not been merged.
            // Pin that exact array before observing the live pending record.
            if (pass.queue.active) {
              pass.queue.active.known = { ranges, method };
              pass.queue.active.reading = false;
            }
            if (this.#observeOpeningWork && pass.queue.active && ranges.length > 0) {
              const actions = new Set();
              for (const opening of openings) {
                if (opening.firstSegmentIndex !== zone.index || !opening.isCurrent() ||
                  opening.firstSegmentIsCurrent?.() === false) continue;
                const actionId = opening.actionId ?? JSON.stringify([opening.consumerId, opening.seekId, opening.waitId]);
                if (actions.has(actionId)) continue;
                const records = this.startupWorkOf({ consumerId: opening.consumerId, seekId: opening.seekId,
                  waitId: opening.waitId, actionId, sourceKey: map.sourceKey, fileIndex: map.fileIndex,
                  outputKey: zone.outputKey, segmentIndex: zone.index });
                if (records.length === 0) continue;
                actions.add(actionId);
                this.#observeOpeningWork(records, { resolutionId, observedAt: this.#clock() });
              }
            }
            const merge = operation && currentProof ? openingRead(trace, "Merge", pass.lifetime, dimensions) : null;
            const predicted = takeMergeOffer(pass, zone.outputKey, zone.index, ranges);
            let startedAt, completedAt;
            try {
              attach?.(merge, predicted);
              merge?.mark("start");
              const sampleStart = merge ? openingTime(trace) : undefined;
              startedAt = this.#clock();
              record.joined = joinedWithinPieces(ranges, pieceLength);
              completedAt = this.#clock();
              if (merge) {
                const sampleEnd = openingTime(trace);
                const active = Number.isFinite(sampleStart) && Number.isFinite(sampleEnd) && sampleEnd > sampleStart
                  ? { sampleStart, sampleEnd, activeMs: sampleEnd - sampleStart } : {};
                merge.work("items", "measured", { total: ranges.length, done: ranges.length, remaining: 0, ...active });
                merge.range("merged-map", record.joined);
                merge.finish("success");
              }
            } catch (error) {
              merge?.finish("failed", "invalid-result");
              throw error;
            } finally {
              closeMergeOffer(predicted);
            }
            const rate = ranges.length * 1000 / (completedAt - startedAt);
            if (canMerge && Number.isSafeInteger(map.revision) && ranges.length > 0 &&
              Number.isFinite(startedAt) && Number.isFinite(completedAt) && completedAt > startedAt &&
              Number.isFinite(rate) && rate > 0 && map.isCurrent() &&
              this.#mergeCaptures.get(fileKey) === pass.lifetime) {
              const actionIds = [...new Set(openings.filter(opening => opening.isCurrent()).map(opening =>
                opening.actionId ?? JSON.stringify([opening.consumerId, opening.seekId, opening.waitId])))];
              let byPieceLength = pass.lifetime.samples.get(ranges);
              if (!byPieceLength) pass.lifetime.samples.set(ranges, byPieceLength = new Map());
              const operation = { clockEpoch: performance.timeOrigin, sourceKey: map.sourceKey, fileIndex: map.fileIndex,
                outputKey: zone.outputKey, segmentIndex: zone.index, pass: pass.id, revision: map.revision,
                pieceLength, sourceLifetime: pass.lifetime.id };
              const operationId = mergeOperationId(operation);
              const capture = { ...operation, operationId, id: JSON.stringify([operationId, startedAt, completedAt]),
                owner: "proxy-playback-resolution", clock: "performance", startedAt, completedAt, rate, validity: "valid",
                relation: "prior-compatible-merge", actionId: actionIds.length === 1 ? actionIds[0] : null, actionIds,
                inputRangeCount: ranges.length };
              if (merge) rememberMergeSample(capture, trace);
              byPieceLength.set(pieceLength, capture);
            }
            record.ranges = ranges;
            record.pieceLength = pieceLength;
          } else if (operation && currentProof) operation.cache("merged-ranges", "hit", "map-returned");
          const joined = record.joined;
          if (operation && currentProof) operation.range("merged-map", joined);
          resolution.method = method;
          resolution.rangeCount = joined.length;
          resolution.rangeBytes = joined.reduce((total, [start, end]) => total + end - start + 1, 0);
          // What the segment reads is kept for the forecast in a table of its
          // own, whatever form the torrent is told it in.
          if (record.registered !== joined) {
            this.#noteSegmentInput(map.sourceKey, map.fileIndex, zone.outputKey, zone.index, joined);
            record.registered = joined;
          }
          projection.setRanges(zone.outputKey, zone.index, joined, ranges);
          if (trace) projection.noteRangeProof(zone.outputKey, zone.index, currentProof);
          resolution.outcome = "resolved";
          resolved += 1;
        };
        // The bytes one segment needs are a fact of the file and the output, so
        // they are worked out once. A whole film is thousands of segments and
        // the map changes every few seconds; worked out afresh on every change,
        // a pass over a two-hour AVI never finished and the next segment's bytes
        // were never asked for (Home Assistant 2026-10-08, torrent-tv/meta#151).
        const known = knownBeforeTurn ?? this.#knownRangesOf(record);
        if (pass.queue.active) pass.queue.active.known = known;
        if (known) { convert(known.ranges, known.method, true); continue; }
        if (waiting.has(zone.outputKey)) {
          resolution.outcome = "waiting-for-output-input";
          continue;
        }
        // What is resolved so far is stated before a lower zone is worked out
        // (DownloadMaps, torrent-tv/meta#178).
        map.workingOut?.(zone.priority, () => projection.windows());
        if (pass.queue.active) pass.queue.active.reading = true;
        operation?.mark("start");
        const intervalTrace = traceOf?.(openings);
        const found = await this.#sourceRanges.resolve({ rangesKey, direct, interval, tracks: wanted, modes,
          isCurrent: () => map.isCurrent(),
          ...(operation ? { openingInput: { ...address, ...intervalTrace }, openingOperation: operation, openingIsCurrent: traceCurrent } : {}),
          whenBuilt: built => this.#refreshWhenBuilt(direct, built, map),
          intervalParams: () => {
            resolution.method = "container-index-fallback";
            // The first segment that is not urgent and whose index is not here asks for all that is missing of the index
            // (`AviIndex.cover`): what it needs itself at its own priority, the rest a fixed distance ahead of the viewer
            // (`DownloadMaps`), together with the film of that priority (torrent-tv/meta#503).
            return this.#paramsFor({ ...address, ...intervalTrace,
              packetInterval: zone.urgent === false ? { ...interval, readAhead: true } : interval,
              requestId: `download:${map.sourceKey}:${map.fileIndex}:${zone.outputKey}:${zone.index}`,
              demand: { ...zone.owner, leadSeconds: zone.leadSeconds } });
          } });
        if (found.kind === "result") { convert(found.ranges, found.method); continue; }
        resolution.method = found.method;
        if (operation) {
          const blocked = found.answer ?? found;
          traceReason = blocked.kind === "needs-ranges" ? "source-ranges-missing"
            : blocked.kind === "needs-memory" ? "memory-blocked" : blocked.kind === "needs-source" ? "source-pending" : "index-missing";
        }
        if (found.kind === "stale") {
          resolution.outcome = "map-replaced";
          return [];
        }
        if (found.kind === "pending") {
          // A table still being built holds this output's segments, and only
          // this output's: the map is built again when it is.
          resolution.outcome = "source-index-pending";
          waiting.add(zone.outputKey);
          continue;
        }
        if (found.kind === "needs-source") {
          resolution.outcome = "source-file-unavailable";
          continue;
        }
        if (found.step === "navigation") {
          resolution.outcome = `source-navigation-${found.kind}`;
          if (found.kind === "needs-ranges" || found.kind === "needs-memory") waiting.add(zone.outputKey);
          continue;
        }
        // Memory refused, a reading that lacks the file's index (`isIndex`), or a packet read that ended in an error no reader
        // stated of the file (`isUnexpected`): the output's other segments would be answered the same. A reading that lacks other
        // bytes, as of an ASF file, holds nothing: each segment lacks its own.
        if (found.kind === "needs-memory" || (found.step === "packets" && (found.answer?.isIndex || found.answer?.isUnexpected))) {
          waiting.add(zone.outputKey);
        }
        resolution.outcome = found.step === "packets" ? `source-packets-${found.kind}` : `segment-input-${found.kind}`;
      } catch (error) {
        resolution.outcome = "error";
        resolution.error = error?.message ?? String(error);
        throw error;
      } finally {
        if (operation) {
          if (!traceCurrent() || traceReason === "stale-result") operation.finish("superseded", "stale-result", "discard");
          else if (resolution.outcome === "resolved") operation.finish("success");
          else if (resolution.outcome === "error") operation.finish("failed", "invalid-result");
          else operation.finish("pending", traceReason);
        }
        if (pass.queue.active) {
          pass.queue.active = null;
          if (projection.unresolvedIntervalOf(zone.outputKey, zone.index)) {
            pass.queue.withdrawn.add(JSON.stringify([zone.outputKey, zone.index]));
          }
        }
        const resolutionEndedAt = this.#clock();
        this.#observeWait(map.sourceKey, "process", { process: "P4.1", phase: "end", resolutionId,
          sourceId: `${map.sourceKey}:${map.fileIndex}`, fileIndex: map.fileIndex, outputKey: zone.outputKey,
          segment: zone.index, priority: zone.priority,
          startedAt: resolutionStartedAt, endedAt: resolutionEndedAt, durationMs: resolutionEndedAt - resolutionStartedAt,
          ...resolution });
      }
    }
    const result = projection.windows();
    if (map.openingResolved && traceCurrent?.()) {
      const unproven = projection.hasUnprovenDemand();
      map.openingResolved(projection.unresolvedCount === 0 && readers.size > 0 && !unproven,
        unproven ? "invalid-result" : undefined);
    }
    this.#notePass({ whole: reworked.whole, reworked: reworked.segments, resolved, windows: result.length,
      ms: this.#clock() - passStartedAt });
    return result;
  }
}
