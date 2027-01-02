import { openingMapObservation } from "./opening-map-observation.js";

/**
 * How often what the publications of one file cost is said, at most: the
 * cadence of the proxy's other once-a-minute readings.
 */
const REPORT_EVERY_MS = 60_000;

/** One published download map per file, including download-only metadata reads. */
export class DownloadMaps {
  #files = new Map();
  #publish;
  #resolvePlayback;
  #resolveDemands;
  #nextEpoch = 0;
  #logger;
  #now;
  /**
   * Milliseconds on the clock both threads read the same way, to the
   * microsecond: what a publication's stages are measured with, the torrent
   * thread's receipt included (torrent-tv/meta#177).
   */
  #clock;
  /** What the torrent is told of the playback zones: as many windows as say the same thing. */
  #pack;
  #observeWait;
  #openingTrace;
  #openingTraceFor;
  #openingBudget;
  /**
   * Whether a present viewer holds this file, chosen or listed. A read the
   * file itself made — its track table, media info, keyframes, cover — has no
   * owner of its own, so it is wanted exactly while the file is.
   */
  #fileWanted;

  constructor({ publish, resolvePlayback = async map => map.zones, resolveDemands, logger, now = Date.now,
    clock = () => performance.timeOrigin + performance.now(), pack = zones => zones, observeWait = null,
    fileWanted = () => true, openingTrace, openingTraceFor, openingBudget }) {
    if (typeof publish !== "function") throw new TypeError("Download map publication is required.");
    this.#publish = publish;
    this.#resolvePlayback = resolvePlayback;
    this.#resolveDemands = resolveDemands;
    this.#pack = pack;
    this.#fileWanted = fileWanted;
    this.#logger = logger;
    this.#now = now;
    this.#clock = clock;
    this.#observeWait = typeof observeWait === "function" ? observeWait : null;
    this.#openingTrace = openingTrace;
    this.#openingTraceFor = openingTraceFor;
    this.#openingBudget = openingBudget;
  }

  async playback({ sourceKey, fileIndex, durationSeconds, zones, priorityWork, mapPurposes, openingDemands = [], openingContext, openingTrace }) {
    const file = this.#file(sourceKey, fileIndex);
    // Keep retraction authority on the physical sidecar until its current
    // observation replaces it. A superseding resolver can invalidate the
    // first queued omission without having posted anything itself.
    const retractNativeReader = file.mapPublication?.sidecar?.nativeReader;
    // Playback and its internal refresh both leave the initial metadata-only
    // generation before any asynchronous resolution can publish.
    file.initialNativeReads = false;
    file.durationSeconds = durationSeconds;
    const revision = ++file.revision;
    const fileKey = `${sourceKey}:${fileIndex}`;
    const isCurrent = () => this.#files.get(fileKey) === file && revision === file.revision;
    const port = openingTrace ?? this.#openingTrace ?? this.#openingTraceFor?.(sourceKey);
    const observe = port ? () => {
      const operation = openingMapObservation(port, file, revision, this.#openingBudget);
      operation?.attach(openingContext, undefined, isCurrent);
      for (const demand of openingDemands) operation?.attach(demand.openingContext, undefined,
        () => isCurrent() && demand.isCurrent() && demand.openingIsCurrent?.() !== false);
      return operation;
    } : null;
    file.priorityWork = priorityWork;
    file.mapPurposes = mapPurposes;
    file.projectionWindows = null;
    this.#refreshDemands(file);
    file.openingDemands = openingDemands;
    const now = Date.now();
    file.sourceZones = zones.map(zone => Number.isFinite(zone.deadlineAt) || !Number.isFinite(zone.withinSeconds)
      ? zone : { ...zone, deadlineAt: now + Math.max(0, zone.withinSeconds) * 1000 });
    const sourceZones = zoneIndexOf(file);
    let changed = false;
    // Until the new zones are resolved to bytes, a resolved zone stays while
    // the film it covers is still wanted. A viewer moving on re-cuts every zone
    // without making its film unwanted; dropping the zones that lost their
    // exact interval published an empty map every few seconds of playback,
    // which let the swarm go and emptied the encoder's resolved input (Home
    // Assistant 2026-10-07, torrent-tv/meta#95). A zone no new zone overlaps —
    // a seek away — is withdrawn at once.
    const retained = file.zones.flatMap(zone => {
      // A window its resolver keeps current itself — the projection of the
      // file's segments, brought to this map by the pass below — stands as it
      // is until the pass states it (`PlaybackProjection`, torrent-tv/meta#178).
      if (zone.standing === true) return [zone];
      const interval = zone.downloadInterval ?? zone;
      const current = sourceZones.exactly(interval);
      if (!current) {
        const stillWanted = sourceZones.overlaps(interval);
        if (!stillWanted) changed = true;
        return stillWanted ? [zone] : [];
      }
      const deadlineAt = Number.isFinite(current.deadlineAt)
        ? current.deadlineAt + (Math.max(0, zone.from - current.from) - (zone.leadSeconds ?? 0)) * 1000 : current.deadlineAt;
      // A deadline worked out again on a later clock is no change: the
      // torrent orders by deadlines and is sent their order, which the pass
      // below states with the rest.
      if (Object.keys(current).some(key => key !== "from" && key !== "to" && key !== "deadlineAt" && key !== "withinSeconds" &&
        !Object.is(zone[key], current[key]))) changed = true;
      return [{ ...zone, ...current, from: zone.from, to: zone.to, deadlineAt }];
    });
    // THE ZONES STAND AS THEY ARE UNLESS ONE IS WITHDRAWN OR RE-WORDED. Set
    // anew on every pass, they were a new list each time, so every metadata
    // statement during the pass packed the whole film again: 24 s of the main
    // thread in fifteen minutes of a two-hour AVI on Home Assistant (r24,
    // torrent-tv/meta#178).
    if (changed) this.#setZones(file, retained);
    for (const [statement, metadata] of file.metadata) {
      if (metadata.interval && !this.wantsInterval(sourceKey, fileIndex, metadata.interval)) {
        file.metadata.delete(statement);
        changed = true;
      }
      else if (metadata.interval) {
        const current = sourceZones.exactly(metadata.interval);
        const price = priceOf(file, current, metadata);
        if (metadata.priority !== price.priority || metadata.urgent !== price.urgent || metadata.deadlineAt !== price.deadlineAt ||
          !samePlace(metadata.place, price.place)) changed = true;
        Object.assign(metadata, price);
      }
    }
    if (changed) await this.#emit(file, observe && { operation: observe(), isCurrent, complete: false });
    else if (retractNativeReader && (file.mapEvidence.demands === undefined || mapPurposes?.length === 0)) {
      // Even if no physical zone changes, the latest unknown generation
      // must retract the initial inference before its resolver settles. An
      // explicit owner-confirmed empty set instead replaces its authority
      // without changing the wire value. The queue checks currentness.
      void this.#observeDemands(file);
    }
    if (revision !== file.revision) return;
    // WHAT IS RESOLVED IS STATED WHILE THE REST IS STILL BEING RESOLVED. A pass
    // works the zones out in the order the swarm is to fetch them, and
    // published only at its end it kept the first bytes from the swarm for as
    // long as the far end of the film took: 14.6 s on a cold two-hour AVI, the
    // swarm fetching nothing for 17.5 s while the encoder waited for its next
    // piece (Home Assistant 2026-10-12, torrent-tv/meta#178). The swarm
    // fetches the highest group still missing, so before the pass works out a
    // zone of a lower priority than any before it, what it has resolved is
    // published, with the zones still retained for what it has not reached. A
    // pass that works nothing out — every pass over a film already worked out
    // — states nothing early.
    let stated = Number.POSITIVE_INFINITY;
    // The zones are asked for only when they are stated: worked out before
    // every lower zone of a pass, they were the whole pass over again at each
    // of its 4000 steps, and a cold AVI's start forecast waited 71 s for it
    // (Home Assistant 2026-10-13, torrent-tv/meta#178).
    const workingOut = (priority, zonesOf) => {
      if (!(priority < stated)) return;
      stated = priority;
      const zones = typeof zonesOf === "function" ? zonesOf() : zonesOf;
      if (zones.length === 0 || !isCurrent()) return;
      this.#setZones(file, withRetained(zones, retained));
      file.projectionWindows = zones;
      this.#refreshDemands(file);
      this.#emit(file, observe && { operation: observe(), isCurrent, complete: false }, true).catch(() => undefined);
    };
    const operation = observe?.();
    operation?.mark("start", { count: file.sourceZones.length });
    let complete = false;
    let incompleteReason;
    const resolverStartedAt = performance.now();
    this.#observeWait?.(sourceKey, "process", { process: "P4", phase: "begin", fileIndex,
      revision, zones: file.sourceZones.length, startedAt: resolverStartedAt });
    let resolved;
    let resolverOutcome = "ok";
    try {
      resolved = await this.#resolvePlayback({ sourceKey, fileIndex, durationSeconds, zones: file.sourceZones,
        revision, openingDemands, isCurrent, workingOut,
        ...(port ? { openingTrace: port, openingContext, openingResolved: (result, reason) => {
          complete = result;
          incompleteReason = reason;
        } } : {}) });
    } catch (error) {
      resolverOutcome = "error";
      throw error;
    } finally {
      if (operation) {
        if (!isCurrent()) operation.finish("superseded", "stale-result", "discard");
        else if (resolverOutcome === "error") operation.finish("failed", "invalid-result");
        else if (complete) operation.finish("success");
        else operation.finish("pending", incompleteReason ?? "source-ranges-missing");
      }
      const resolverEndedAt = performance.now();
      this.#observeWait?.(sourceKey, "process", { process: "P4", phase: "end", fileIndex, revision,
        startedAt: resolverStartedAt, endedAt: resolverEndedAt, durationMs: resolverEndedAt - resolverStartedAt,
        outcome: resolverOutcome, resolvedZones: Array.isArray(resolved) ? resolved.length : null });
    }
    if (revision !== file.revision) return;
    this.#setZones(file, resolved);
    file.projectionWindows = resolved;
    this.#refreshDemands(file);
    return this.#emit(file, observe && { operation: observe(), isCurrent, complete, incompleteReason }, true);
  }

  refresh(sourceKey, fileIndex) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    if (!file) return Promise.resolve();
    file.refreshAgain = true;
    if (file.refreshPending) return file.refreshPending;
    file.refreshPending = (async () => {
      try {
        do {
          file.refreshAgain = false;
          if (this.#files.get(`${sourceKey}:${fileIndex}`) !== file) return;
          await this.playback({ sourceKey, fileIndex, durationSeconds: file.durationSeconds, zones: file.sourceZones,
            openingDemands: file.openingDemands, priorityWork: file.priorityWork, mapPurposes: file.mapPurposes });
        } while (file.refreshAgain);
      } finally { file.refreshPending = null; }
    })();
    return file.refreshPending;
  }

  epoch(sourceKey, fileIndex) {
    return this.#files.get(`${sourceKey}:${fileIndex}`)?.epoch ?? 0;
  }

  /** Playback demand may precede resolution or remain as kept playback zones. */
  hasPlaybackDemand(sourceKey, fileIndex) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    return Boolean(file && (file.sourceZones.length || file.zones.length || file.openingDemands?.length));
  }

  hasAppliedPlayback(sourceKey, fileIndex) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    return Boolean(file?.zones.length && file.shape && file.appliedShape === file.shape);
  }

  native({ sourceKey, fileIndex, zones }) {
    const file = this.#file(sourceKey, fileIndex);
    file.initialNativeReads = false;
    file.nativeZones = zones;
    return this.#emit(file);
  }

  wantsInterval(sourceKey, fileIndex, { from, to }) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    return Boolean(file && zoneIndexOf(file).exactly({ from, to }));
  }

  /**
   * @param {object} params
   * @param {"file"} [params.owner] - `"file"` for a read the file made for
   *   itself with no viewer's demand behind it. Such a statement is published
   *   only while {@link DownloadMaps#viewersChanged}'s question says the file
   *   is held by somebody.
   * @param {{ needed: Array<[number, number]>, partSeconds: number }} [params.readAhead] -
   *   Given where `result` names all that is missing of the file's index: the
   *   ranges the interval itself needs, and how much film one part covers.
   */
  metadata({ sourceKey, fileIndex, statement, result, priority = 100, urgent = true, deadlineAt = 0, interval, leadSeconds = 0, scope = "playback", order = 0, owner, readAhead }) {
    if (!Number.isFinite(leadSeconds) || leadSeconds < 0) throw new TypeError("Metadata preparation time must be finite and nonnegative.");
    const file = this.#file(sourceKey, fileIndex);
    if (result.kind === "needs-ranges" && interval && !this.wantsInterval(sourceKey, fileIndex, interval)) return Promise.resolve();
    if (owner !== "file" || interval != null || scope !== "playback") file.initialNativeReads = false;
    if (result.kind === "needs-ranges") {
      const current = interval && zoneIndexOf(file).exactly(interval);
      let place = null;
      if (current) ({ priority, urgent, deadlineAt, place } = priceOf(file, current, { leadSeconds, readAhead }));
      const entry = { ranges: result.ranges, requestId: result.requestId, priority, urgent, deadlineAt, interval, leadSeconds, scope, order,
        ...(owner === "file" ? { owner } : {}), ...(readAhead ? { readAhead } : {}), place };
      const previous = file.metadata.get(statement);
      if (previous && sameMetadata(previous, entry) && this.#standing(file)) return this.#unchanged(file);
      file.metadata.set(statement, entry);
    } else if (result.kind === "needs-memory") {
      // Allocation refusal says nothing about whether previously missing
      // source bytes have arrived. Keep their demand until the read resolves —
      // and since it changes nothing in the map, nothing is built for it: the
      // sound packet table of a two-hour AVI was refused once per soundtrack
      // segment, 1943 times in 8.3 s, each a build and sort of every zone of
      // the file (torrent-tv/meta#178).
      if (this.#standing(file)) return this.#unchanged(file);
    } else if (!file.metadata.delete(statement) && this.#standing(file)) {
      return this.#unchanged(file);
    }
    return this.#emit(file);
  }

  /**
   * Whether the map last built for this file still stands, so a statement that
   * changes nothing needs no new one: nothing `#emit` reads has changed since
   * it ran (`dirty`), and the publication it made was not refused — `#emit`
   * forgets the shape when the torrent thread did not apply the map or the
   * publication failed, and that is what makes the next statement, changed or
   * not, send it again.
   */
  #standing(file) {
    return !file.dirty && Boolean(file.shape);
  }

  #unchanged(file) {
    this.#statsOf(file).skipped += 1;
    this.#report(file);
    // A non-file read can change diagnostic authority without changing any
    // physical bytes (for example a refused allocation). Do not keep an old
    // inferred empty observation on that newer unknown generation.
    if (!file.initialNativeReads && file.mapEvidence?.nativeReader) {
      this.#refreshDemands(file, false);
      return this.#observeDemands(file);
    }
    return Promise.resolve();
  }

  withdrawMetadata(sourceKey, fileIndex, statement) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    return file?.metadata.delete(statement) ? this.#emit(file) : Promise.resolve();
  }

  repriceMetadata(sourceKey, fileIndex, statement, demand) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    const metadata = file?.metadata.get(statement);
    if (!metadata || Object.keys(demand).every(key => Object.is(metadata[key], demand[key]))) return Promise.resolve();
    file.initialNativeReads = false;
    Object.assign(metadata, demand);
    return this.#emit(file);
  }

  /** Reprice source metadata owned by one live encode input request. */
  repriceRequest(requestId, demand) {
    const changed = [];
    for (const file of this.#files.values()) {
      let fileChanged = false;
      for (const metadata of file.metadata.values()) {
        if (metadata.requestId !== requestId) continue;
        if (Object.keys(demand).every(key => Object.is(metadata[key], demand[key]))) continue;
        Object.assign(metadata, demand);
        fileChanged = true;
      }
      if (fileChanged) {
        file.initialNativeReads = false;
        changed.push(this.#emit(file));
      }
    }
    return Promise.all(changed);
  }

  /**
   * The viewers changed: a file's own reads are published again where whether
   * anybody holds the file has changed.
   *
   * A read the file made for itself states its bytes at the urgency of a
   * stopped viewer, and the swarm fetches only the most urgent class across
   * every torrent. Kept after its viewer had gone, the head of a film nobody
   * was opening any more held that class for the whole proxy: its swarm gave
   * nothing, and every other film was told to fetch only the piece its viewer
   * stood on (Home Assistant 2026-10-26, PPPD-452, torrent-tv/meta#239).
   *
   * @returns {Promise<unknown[]>}
   */
  viewersChanged() {
    const sent = [];
    for (const file of this.#files.values()) {
      if (![...file.metadata.values()].some(metadata => metadata.owner === "file")) continue;
      if (file.ownReadsWanted === (this.#fileWanted(file.sourceKey, file.fileIndex) === true)) continue;
      sent.push(this.#emit(file));
    }
    return Promise.all(sent);
  }

  /**
   * Whether a present viewer holds this file, decided where the map is built
   * and said when it changes for a file that has reads of its own.
   *
   * @returns {boolean}
   */
  #ownReadsWanted(file) {
    const wanted = this.#fileWanted(file.sourceKey, file.fileIndex) === true;
    const own = [...file.metadata].filter(([, metadata]) => metadata.owner === "file").map(([statement]) => statement);
    if (own.length && wanted !== file.ownReadsWanted && (file.ownReadsWanted !== undefined || !wanted)) {
      this.#logger?.info(`download map ${file.sourceKey}:${file.fileIndex}: ${own.length} read(s) of the file itself ` +
        `${wanted ? "stated again — a viewer holds the file" : "withheld — no present viewer holds the file"} [${own.join(", ")}]`);
    }
    file.ownReadsWanted = wanted;
    return wanted;
  }

  forget(sourceKey, fileIndex, { keepPreparation = false, priorityWork, mapPurposes } = {}) {
    const file = this.#file(sourceKey, fileIndex);
    file.initialNativeReads = false;
    this.#setZones(file, []);
    file.sourceZones = [];
    file.openingDemands = [];
    file.priorityWork = priorityWork;
    file.mapPurposes = mapPurposes;
    file.projectionWindows = null;
    if (!keepPreparation) file.nativeZones = [];
    file.revision++;
    file.epoch = ++this.#nextEpoch;
    for (const [statement, metadata] of file.metadata) {
      if (!keepPreparation || metadata.scope !== "preparation") file.metadata.delete(statement);
    }
    // Keep the publication sequence when the same file is requested again.
    return this.#emit(file);
  }

  /** Closing a source discards its maps and cancels queued publications. */
  retire(sourceKey) {
    for (const [key, file] of this.#files) {
      if (file.sourceKey !== sourceKey) continue;
      file.revision++;
      this.#files.delete(key);
    }
  }

  #file(sourceKey, fileIndex) {
    if (typeof sourceKey !== "string" || !sourceKey || !Number.isSafeInteger(fileIndex) || fileIndex < 0) {
      throw new TypeError("A download map requires a source file address.");
    }
    const key = `${sourceKey}:${fileIndex}`;
    let file = this.#files.get(key);
    if (!file) {
      file = { sourceKey, fileIndex, durationSeconds: 0, zones: [], nativeZones: [], sourceZones: [], revision: 0, epoch: ++this.#nextEpoch,
        initialNativeReads: true, metadata: new Map(), pending: Promise.resolve(), dirty: true };
      this.#files.set(key, file);
    }
    return file;
  }

  #setZones(file, zones) {
    file.zones = zones;
    // What `#emit` reads has changed, whether or not it is published now.
    file.dirty = true;
  }

  /** A changed viewer purpose without a changed physical map must not run the
   * resolver, reapply selection, or affect the map's comparison/sequence. */
  observePurposes({ sourceKey, fileIndex, mapPurposes, priorityWork }) {
    const file = this.#files.get(`${sourceKey}:${fileIndex}`);
    if (!file) return Promise.resolve();
    file.initialNativeReads = false;
    file.mapPurposes = mapPurposes;
    if (priorityWork) file.priorityWork = priorityWork;
    this.#refreshDemands(file);
    return this.#observeDemands(file);
  }

  #readDemands(file) {
    const { mapPurposes, projectionWindows } = file;
    if (mapPurposes === undefined || mapPurposes.length === 0) return { demands: mapPurposes };
    return (projectionWindows && this.#resolveDemands?.(file.sourceKey, file.fileIndex, mapPurposes, projectionWindows)) || {};
  }

  #refreshDemands(file, reportSameGap = true) {
    const { revision, epoch, mapPurposes, projectionWindows, priorityWork } = file;
    const { demands, reason } = this.#readDemands(file);
    const prior = file.mapEvidence;
    // This identity is a generation, not a byte-shape key. A return to the
    // same purposes must never make an earlier queued observation current.
    file.mapEvidence = { revision, epoch, mapPurposes, projectionWindows, priorityWork, demands, reason };
    if (reason && (reportSameGap || !prior || prior.reason !== reason || prior.revision !== revision || prior.epoch !== epoch ||
      prior.mapPurposes !== mapPurposes || prior.projectionWindows !== projectionWindows)) {
      this.#observeWait?.(file.sourceKey, "map-purpose-gap", { reason });
    }
  }

  /** The same publication queue orders evidence and actual map messages, but
   * this message is observation-only and cannot stand for an application. */
  #observeDemands(file) {
    const observation = file.mapEvidence;
    const physical = file.mapPublication;
    // The inferred native-reader witness belongs to an actual physical
    // publication only. Reusing its identical snapshot never sends a new
    // positive observation-only message, including before application.
    if (observation.nativeReader || !physical || physical.queued === observation ||
      observation.demands === undefined && !observation.mapPurposes?.length && physical.sidecar && physical.sidecar.key === undefined) return Promise.resolve();
    physical.queued = observation;
    const pending = file.pending.then(async () => {
      if (this.#files.get(`${file.sourceKey}:${file.fileIndex}`) !== file || file.mapEvidence !== observation ||
        file.mapPublication !== physical || file.revision !== observation.revision || file.epoch !== observation.epoch ||
        file.projectionWindows !== observation.projectionWindows || file.mapPurposes !== observation.mapPurposes) return;
      let mapDemands = observation.demands;
      if (observation.mapPurposes?.length) {
        // A current raw-range proof needs an actual application of the
        // physical map it describes. A same-shape publication may reuse that
        // receipt, but a reset, failed application or dirty projection may not.
        if (!physical.applied || physical.epoch !== observation.epoch || file.shape !== physical.shape) mapDemands = undefined;
        else {
          const current = this.#readDemands(file);
          mapDemands = current.demands;
          if (current.reason && current.reason !== observation.reason) {
            this.#observeWait?.(file.sourceKey, "map-purpose-gap", { reason: current.reason });
          }
        }
      }
      const key = JSON.stringify(mapDemands);
      if (physical.sidecar && physical.sidecar.key === key) {
        // An identical, independently stated empty observation is no longer
        // the initial native-reader inference. No new wire message is needed.
        if (physical.sidecar.nativeReader) physical.sidecar = { key };
        return;
      }
      const sent = { key };
      physical.sidecar = sent;
      try {
        await this.#publish({ sourceKey: file.sourceKey, fileIndex: file.fileIndex, durationSeconds: file.durationSeconds,
          zones: [], observeOnly: true, priorityWork: observation.priorityWork,
          ...(mapDemands === undefined ? {} : { mapDemands }) });
      } catch {
        if (physical.sidecar === sent) physical.sidecar = null;
      }
    });
    // Sync post order follows the queued physical map. Do not add the
    // evidence-only acknowledgement to the physical publication queue.
    void pending.finally(() => {
      if (physical.queued === observation) physical.queued = null;
    }).catch(() => undefined);
    return Promise.resolve();
  }

  #emit(file, evidence = null, freshDemands = false) {
    const operation = evidence?.operation;
    if (!freshDemands) this.#refreshDemands(file, false);
    file.dirty = false;
    if (file.nativeZones.length) {
      const owner = this.#observeWait?.(file.sourceKey, "map-purpose-active");
      if (owner && owner !== file.nativeTraceGap) {
        file.nativeTraceGap = owner;
        this.#observeWait(file.sourceKey, "map-purpose-gap", { reason: "capture-gap" });
      }
    }
    const builtFrom = this.#clock();
    // Compared and sent as the torrent is to act on it: the playback zones
    // packed into as few windows as say the same (`coalescedZones`).
    const packed = this.#packedPlayback(file);
    const zones = [...packed];
    const ownReadsWanted = this.#ownReadsWanted(file);
    let nativeReader = file.initialNativeReads && ownReadsWanted && file.metadata.size > 0 && !packed.length &&
      !file.sourceZones.length && !file.zones.length && !file.nativeZones.length && !file.openingDemands?.length &&
      !file.refreshPending && file.mapPurposes === undefined && file.projectionWindows == null && !file.priorityWork;
    for (const metadata of file.metadata.values()) {
      const { ranges, owner, interval, scope } = metadata;
      nativeReader &&= owner === "file" && interval == null && scope === "playback" && ranges.length > 0;
      if (owner === "file" && !ownReadsWanted) continue;
      for (const [byteStart, byteEnd] of ranges) {
        nativeReader &&= Number.isSafeInteger(byteStart) && Number.isSafeInteger(byteEnd) && byteStart >= 0 && byteEnd >= byteStart;
      }
      zones.push(...metadataZones(metadata));
    }
    const publication = { sourceKey: file.sourceKey, fileIndex: file.fileIndex, durationSeconds: file.durationSeconds, zones };
    // SENT ONLY WHEN THE TORRENT WOULD ACT ON IT DIFFERENTLY: other bytes,
    // another level or order of claim, or deadlines in another order. A map was
    // sent after every read of the file's statements, changed or not, and the
    // read waited for it: field 2026-10-10, 48-64 such reads per stretch of a
    // two-hour AVI, 28-54 s before its copy began, with 5-12 thousand zones in
    // each map (torrent-tv/meta#166). A deadline worked out again on a later
    // clock moves every zone of a viewer playing on by the same amount and
    // orders nothing differently, so the deadlines' order is compared and not
    // their values.
    const shape = shapeOf(publication);
    const unchanged = file.shape && sameShape(file.shape, shape);
    const readerOwner = nativeReader && zones.length && this.#observeWait?.(file.sourceKey, "map-purpose-active");
    if (typeof readerOwner === "string" && readerOwner.length > 0) {
      const physical = file.mapPublication;
      const prior = physical?.nativeReader;
      // Initial owner:file ranges are a positive description of this map's
      // only actual demands, not a global inference from absence of a viewer.
      // On unchanged geometry use only the very same native-reader physical
      // snapshot; never add a new empty sidecar to an earlier unknown map.
      const snapshot = !unchanged ? { owner: readerOwner, revision: file.revision, epoch: file.epoch, shape } :
        prior?.owner === readerOwner && prior.revision === file.revision && prior.epoch === file.epoch &&
        prior.shape === file.shape && physical.shape === file.shape && physical.sidecar?.nativeReader === prior && physical.sidecar.key === "[]" ? prior : null;
      if (snapshot) file.mapEvidence = { ...file.mapEvidence, nativeReader: snapshot, demands: [] };
    }
    if (file.priorityWork) publication.priorityWork = file.priorityWork;
    const mapDemands = file.mapEvidence.demands;
    if (mapDemands !== undefined) publication.mapDemands = mapDemands;
    // WHAT A PUBLICATION COSTS, stage by stage (torrent-tv/meta#177): building
    // and comparing it here, every time something is stated, sent or not;
    // waiting behind the previous one; the synchronous post, which drops the
    // zones repeated for the torrent and copies the rest for the other thread;
    // from the post to the torrent thread's
    // handler, which holds the transfer and that thread's queue together; and
    // applying it there. A cold minute of #166 run 12 built 10 408 maps and
    // sent 439, and nothing said what that cost.
    const builtMs = this.#clock() - builtFrom;
    if (unchanged) {
      const stats = this.#statsOf(file);
      stats.unchanged += 1;
      operation?.mark("milestone", { mark: "no-change" });
      operation?.finish("no-change", "no-change");
      stats.unsentBuildMs += builtMs;
      this.#report(file);
      return this.#observeDemands(file);
    }
    file.shape = shape;
    // The queued physical message and its own sidecar stay paired, even if a
    // later generation supplies the next observation before this one posts.
    const nativeEvidence = file.mapEvidence.nativeReader;
    const physical = { shape, epoch: file.epoch, applied: false,
      sidecar: { key: JSON.stringify(mapDemands), ...(nativeEvidence ? { nativeReader: nativeEvidence } : {}) }, queued: null,
      nativeReader: nativeEvidence };
    file.mapPublication = physical;
    const askedAt = this.#clock();
    operation?.mark("queue", { count: zones.length });
    const pending = file.pending.then(() => {
      if (this.#files.get(`${file.sourceKey}:${file.fileIndex}`) !== file) {
        operation?.finish("superseded", "stale-result", "discard");
        return undefined;
      }
      if (operation && evidence.isCurrent()) operation.mark("milestone", { mark: evidence.complete ? "publish-full" : "publish-partial",
        ...(evidence.incompleteReason ? { reason: evidence.incompleteReason } : {}) });
      const sentAt = this.#now();
      const postedAt = this.#clock();
      const sent = this.#publish({ ...publication, postedAt });
      if (operation && evidence.isCurrent()) operation.mark("milestone", { mark: "worker-post" });
      const postMs = this.#clock() - postedAt;
      return Promise.resolve(sent).then(reply => {
        const answeredAt = this.#clock();
        physical.applied = Number.isFinite(reply?.appliedMs);
        // A torrent not yet in the thread applies nothing, so this map was not
        // delivered and the next one, however alike, has to be.
        if (reply?.appliedMs === null) {
          if (file.shape === shape) file.shape = null;
          if (file.appliedShape === shape) file.appliedShape = null;
        } else {
          file.appliedShape = shape;
        }
        if (operation) {
          if (!evidence.isCurrent()) operation.finish("superseded", "stale-result", "discard");
          else if (Number.isFinite(reply?.appliedMs)) {
            operation.mark("milestone", { mark: "worker-ack" });
            operation.finish(evidence.complete ? "success" : "pending",
              evidence.complete ? undefined : (evidence.incompleteReason ?? "source-ranges-missing"));
          } else operation.finish("pending", "device-service-unobserved");
        }
        // The window open now, which a report since this map was asked for may have started.
        const stats = this.#statsOf(file);
        stats.sent += 1;
        stats.zones.push(zones.length);
        stats.deliveredMs.push(this.#now() - sentAt);
        stats.sentBuildMs.push(builtMs);
        stats.waitedMs.push(postedAt - askedAt);
        stats.postMs.push(postMs);
        if (Number.isFinite(reply?.receivedAt)) stats.toHandlerMs.push(Math.max(0, reply.receivedAt - postedAt - postMs));
        if (Number.isFinite(reply?.repliedAt)) stats.replyMs.push(Math.max(0, answeredAt - reply.repliedAt));
        if (Number.isFinite(reply?.appliedMs)) stats.appliedMs.push(reply.appliedMs);
        this.#report(file);
        return reply;
      });
    });
    // A failed publication must not prevent the next state change from being
    // sent, and leaves nothing to compare the next one against.
    file.pending = pending.catch(() => {
      operation?.finish("failed", "invalid-result");
      if (file.shape === shape) file.shape = null;
      if (file.appliedShape === shape) file.appliedShape = null;
    });
    return pending;
  }

  /**
   * The playback and native zones packed, worked out again only when they
   * have changed. Both are replaced whole, never edited in place, so the arrays
   * themselves say whether they have. A metadata statement used to pack every
   * zone of the film again before it added its own few ranges: 27 s of the main
   * thread in fifteen minutes of a two-hour AVI on Home Assistant, the thread
   * that also sends the viewer's segments (r22, torrent-tv/meta#178).
   *
   * Not kept when a zone is wanted "within N seconds": packing turns that into
   * an instant on the clock it is packed at.
   */
  #packedPlayback(file) {
    const kept = file.packed;
    if (kept && kept.zones === file.zones && kept.nativeZones === file.nativeZones) return kept.result;
    const input = [...file.zones, ...file.nativeZones];
    // Windows already packed by their resolver are not packed again unless
    // something else is to be packed with them.
    const result = file.nativeZones.length === 0 && file.zones.length > 0 && file.zones.every(zone => zone.standing === true)
      ? file.zones : this.#pack(input);
    const relative = input.some(zone => !Number.isFinite(zone.deadlineAt) && Number.isFinite(zone.withinSeconds));
    file.packed = relative ? null : { zones: file.zones, nativeZones: file.nativeZones, result };
    return result;
  }

  #statsOf(file) {
    file.stats ??= emptyStats(this.#now());
    return file.stats;
  }

  /** What this file's publications cost, said once a minute at most and only when one was asked for. */
  #report(file) {
    const stats = file.stats;
    const now = this.#now();
    if (!this.#logger || !stats || now - stats.since < REPORT_EVERY_MS) return;
    const total = values => Math.round(values.reduce((sum, value) => sum + value, 0));
    this.#logger.info(`download map ${file.sourceKey.slice(0, 48)}:${file.fileIndex}: ${stats.sent} sent and ` +
      `${stats.unchanged} unchanged not sent in ${((now - stats.since) / 1000).toFixed(1)}s; ` +
      `zones median ${middle(stats.zones)} max ${largest(stats.zones)}; ` +
      `delivered median ${middle(stats.deliveredMs)}ms max ${largest(stats.deliveredMs)}ms (${total(stats.deliveredMs)}ms in all), ` +
      `applied in the torrent thread median ${middle(stats.appliedMs)}ms max ${largest(stats.appliedMs)}ms ` +
      `(${total(stats.appliedMs)}ms in all); ` +
      `stages of a sent map — built ${stage(stats.sentBuildMs)}, waited behind the previous ${stage(stats.waitedMs)}, ` +
      `posted ${stage(stats.postMs)}, post to the torrent thread's handler ${stage(stats.toHandlerMs)}, ` +
      `reply back ${stage(stats.replyMs)}; maps built and not sent took ${total([stats.unsentBuildMs])}ms here; ` +
      `${stats.skipped} statement(s) changed nothing and built no map`);
    file.stats = emptyStats(now);
  }
}

/**
 * The map zones of one statement, looked up by interval.
 *
 * Every zone kept from the last pass asks which zone of the new map it belongs
 * to, by its exact interval, and if none, whether any new zone still overlaps
 * it — a search of every new zone for every kept one, thousands by tens on
 * every statement over a film (r26, torrent-tv/meta#178). The exact match is
 * a table, and the overlap a binary search over the zones, which a map states
 * ascending and apart; zones in any other order are searched as before.
 */
class ZoneIndex {
  /** The list indexed: replaced whole, never edited in place, so it says whether the index is current. */
  zones;
  #byInterval = new Map();
  #ordered = true;

  /** @param {Array<{ from: number, to: number }>} zones */
  constructor(zones) {
    this.zones = zones;
    zones.forEach((zone, index) => {
      const key = `${zone.from}:${zone.to}`;
      // The first of equals, as a search from the start would find.
      if (!this.#byInterval.has(key)) this.#byInterval.set(key, zone);
      if (index > 0 && !(zone.from >= zones[index - 1].to)) this.#ordered = false;
    });
  }

  /** The zone with exactly this interval. @param {{ from: number, to: number }} interval */
  exactly({ from, to }) {
    return this.#byInterval.get(`${from}:${to}`);
  }

  /** Whether any zone overlaps this interval. @param {{ from: number, to: number }} interval */
  overlaps({ from, to }) {
    const zones = this.zones;
    if (!this.#ordered) return zones.some(zone => zone.from < to && from < zone.to);
    // The first zone that ends after `from`; it overlaps if it begins before `to`.
    let low = 0;
    let high = zones.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (zones[middle].to <= from) low = middle + 1;
      else high = middle;
    }
    return low < zones.length && zones[low].from < to;
  }
}

/** The index of a file's map zones, made again when they have been replaced. */
function zoneIndexOf(file) {
  if (file.sourceIndex?.zones !== file.sourceZones) file.sourceIndex = new ZoneIndex(file.sourceZones);
  return file.sourceIndex;
}

/**
 * Zones resolved so far, with the retained zones of every segment they do not
 * yet resolve again: a segment's bytes are stated once, by its newest reading.
 */
function withRetained(resolved, retained) {
  const keyOf = zone => typeof zone.outputKey === "string" && Number.isSafeInteger(zone.index) ? `${zone.outputKey}:${zone.index}` : null;
  const resolvedKeys = new Set(resolved.map(keyOf).filter(key => key !== null));
  // Windows a resolver keeps current are all of what it states: the ones it
  // stated before are what it states now.
  const standing = resolved.some(zone => zone.standing === true);
  return [...resolved, ...retained.filter(zone => {
    if (standing && zone.standing === true) return false;
    const key = keyOf(zone);
    return key === null || !resolvedKeys.has(key);
  })];
}

/** @param {number} since */
function emptyStats(since) {
  return { since, sent: 0, unchanged: 0, zones: [], deliveredMs: [], appliedMs: [],
    sentBuildMs: [], waitedMs: [], postMs: [], toHandlerMs: [], replyMs: [], unsentBuildMs: 0, skipped: 0 };
}

/** One stage's median, largest and sum, in milliseconds with tenths. @param {number[]} values */
function stage(values) {
  if (values.length === 0) return "n/a";
  const sorted = [...values].sort((left, right) => left - right);
  const sum = values.reduce((total, value) => total + value, 0);
  return `median ${sorted[Math.floor(sorted.length / 2)].toFixed(1)}ms max ${sorted.at(-1).toFixed(1)}ms sum ${Math.round(sum)}ms`;
}

/**
 * What a metadata read asked for by the segment of `zone` is stated at: the
 * zone's own price, its deadline earlier by the read's preparation time, and
 * for the rest of an index its `place`.
 */
function priceOf(file, zone, { leadSeconds, readAhead }) {
  return { priority: zone.priority, urgent: zone.urgent,
    deadlineAt: Number.isFinite(zone.deadlineAt) ? zone.deadlineAt - leadSeconds * 1000 : zone.deadlineAt,
    place: readAhead ? placeAhead(file.sourceZones, zone, readAhead.partSeconds) : null };
}

/**
 * Where the rest of an index stands in the download: as far ahead of the
 * nearest viewer as one of its parts covers, at the priority of the film there.
 * Asked for at the price of whichever segment lacks a part first, it fell behind
 * more film with each part that came: a large AVI's index was whole 795 s after
 * the start, against 183 s before. Within one part of the stream whose parts are
 * longest, that stream needs no more of the index than an opening reads first;
 * a segment that lacks a part of another stream asks for it at its own price.
 * Film of a higher priority than the place goes before the rest, film of the
 * same priority is fetched together with it, whatever their deadlines
 * (`SwarmSelection`), and film of a lower one after it (torrent-tv/meta#503).
 *
 * Null where there is no such place: the segment is yielded by every viewer in
 * front of it, no part states a distance, or nobody approaches the film.
 */
function placeAhead(zones, asking, partSeconds) {
  if (asking.deferred || !(partSeconds > 0)) return null;
  const ahead = zones.filter(zone => !zone.behind && !zone.deferred);
  const nearest = ahead.reduce((least, zone) => Math.min(least, deadlineOf(zone)), Number.POSITIVE_INFINITY);
  if (!Number.isFinite(nearest)) return null;
  const deadlineAt = nearest + partSeconds * 1000;
  const priority = ahead.reduce((least, zone) => deadlineOf(zone) <= deadlineAt ? Math.min(least, zone.priority) : least, Number.POSITIVE_INFINITY);
  return { priority, deadlineAt };
}

/**
 * The zones of one metadata read. Of an index read ahead, all that is missing
 * stands at its place, and what the asking segment needs of it also at that
 * segment's price where that comes first: of two zones with the same bytes the
 * torrent takes the better.
 */
function metadataZones({ ranges, readAhead, place, priority, urgent, deadlineAt, requestId, order }) {
  const zonesOf = (named, price) => named.map(([byteStart, byteEnd]) =>
    ({ byteStart, byteEnd, ...price, downloadOnly: true, requestId, ...(order ? { order } : {}) }));
  const own = { priority, urgent, deadlineAt };
  if (!place) return zonesOf(ranges, own);
  const isOwnFirst = urgent || priority > place.priority || (priority === place.priority && deadlineOf(own) < place.deadlineAt);
  return [...(isOwnFirst ? zonesOf(readAhead.needed, own) : []), ...zonesOf(ranges, { ...place, urgent: false })];
}

/**
 * Whether two metadata demands are the same demand: every field, the byte
 * ranges and the interval by value. The fields that do not reach the
 * publication — the interval, the preparation time, the scope — decide how the
 * demand is repriced and withdrawn later, so a change of them is a change.
 */
function sameMetadata(left, right) {
  return left.requestId === right.requestId && Object.is(left.priority, right.priority) &&
    left.urgent === right.urgent && Object.is(left.deadlineAt, right.deadlineAt) &&
    Object.is(left.leadSeconds, right.leadSeconds) && left.scope === right.scope && left.order === right.order &&
    left.owner === right.owner && samePlace(left.place, right.place) &&
    sameRanges(left.readAhead?.needed ?? [], right.readAhead?.needed ?? []) &&
    Object.is(left.readAhead?.partSeconds, right.readAhead?.partSeconds) &&
    (left.interval?.from ?? null) === (right.interval?.from ?? null) &&
    (left.interval?.to ?? null) === (right.interval?.to ?? null) &&
    sameRanges(left.ranges, right.ranges);
}

function sameRanges(left, right) {
  return left.length === right.length && left.every(([start, end], index) => start === right[index][0] && end === right[index][1]);
}

function samePlace(left, right) {
  return Object.is(left?.priority, right?.priority) && Object.is(left?.deadlineAt, right?.deadlineAt);
}

/** How many numbers describe one zone's part in what the torrent does. */
const ZONE_FIELDS = 7;

/** @param {boolean | undefined} value */
function flag(value) {
  return value === true ? 2 : value === false ? 1 : 0;
}

/** @param {{ deadlineAt?: number }} zone */
function deadlineOf(zone) {
  return Number.isFinite(zone.deadlineAt) ? zone.deadlineAt : Number.POSITIVE_INFINITY;
}

/**
 * What the torrent acts on in a publication, packed for comparison: each
 * zone's bytes, priority, words of level, order of claim, and the RANK of its
 * deadline among the map's zones rather than the deadline itself. A zone with
 * no deadline carries the time it is wanted within, which the torrent turns
 * into a deadline on its own clock when the map is applied.
 *
 * @param {{ durationSeconds: number, zones: object[] }} publication
 * @returns {{ durationSeconds: number, fields: Float64Array }}
 */
function shapeOf({ durationSeconds, zones }) {
  const byDeadline = zones.map((_zone, index) => index).sort((left, right) => {
    const first = deadlineOf(zones[left]);
    const second = deadlineOf(zones[right]);
    return first === second ? left - right : first < second ? -1 : 1;
  });
  const fields = new Float64Array(zones.length * ZONE_FIELDS);
  byDeadline.forEach((index, rank) => {
    fields[index * ZONE_FIELDS + 5] = rank;
  });
  zones.forEach((zone, index) => {
    const at = index * ZONE_FIELDS;
    fields[at] = Number.isFinite(zone.byteStart) ? zone.byteStart : -1;
    fields[at + 1] = Number.isFinite(zone.byteEnd) ? zone.byteEnd : -1;
    fields[at + 2] = Number.isFinite(zone.priority) ? zone.priority : -1;
    fields[at + 3] = flag(zone.urgent) * 27 + flag(zone.deferred) * 9 + flag(zone.behind) * 3 + flag(zone.downloadOnly);
    fields[at + 4] = Number.isSafeInteger(zone.order) ? zone.order : 0;
    fields[at + 6] = Number.isFinite(zone.deadlineAt) ? -2 : Number.isFinite(zone.withinSeconds) ? zone.withinSeconds : -1;
  });
  return { durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : -1, fields };
}

/** @param {{ durationSeconds: number, fields: Float64Array }} left @param {{ durationSeconds: number, fields: Float64Array }} right */
function sameShape(left, right) {
  if (left.durationSeconds !== right.durationSeconds || left.fields.length !== right.fields.length) return false;
  for (let index = 0; index < left.fields.length; index++) {
    if (left.fields[index] !== right.fields[index]) return false;
  }
  return true;
}

/** @param {number[]} values */
function middle(values) {
  if (values.length === 0) return "n/a";
  const sorted = [...values].sort((left, right) => left - right);
  return Math.round(sorted[Math.floor(sorted.length / 2)]);
}

/** @param {number[]} values */
function largest(values) {
  return values.length === 0 ? "n/a" : Math.round(values.reduce((most, value) => Math.max(most, value)));
}
