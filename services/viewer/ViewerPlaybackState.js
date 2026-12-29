/**
 * Cross-request facts owned by one live viewing. A viewer is the key, rather
 * than its reusable wire id, so a later viewing with the same id starts with
 * fresh facts. Per viewer, and for the forecast and the advice per output:
 *
 *   - the rate readings its forecast reads and the waits it observes;
 *   - the page reports its forecast read, each when it was sent on the page's
 *     clock and received on the proxy's: the cuts its observations are joined
 *     by (`completion-support.js`, torrent-tv/meta#263);
 *   - the START FORECAST'S RUN, while one is computing for an action, and its
 *     KEPT RESULT, the last not-ready result with a stated wait and the marks
 *     it is true of (`stored-forecast.js`). A request that finds a run is told
 *     to wait; one that finds a result still true is answered from it
 *     (torrent-tv/meta#539);
 *   - the viewing advice last sent for the output, so only a change is sent.
 */

import { keepable, servedFrom, stillTrue } from "./stored-forecast.js";

export class ViewerPlaybackState {
  #byViewer = new Map();
  #waitOrder = new Map();
  #nextOpening = 0;

  #stateFor(viewer, create = false) {
    if (!viewer || typeof viewer !== "object") return null;
    let state = this.#byViewer.get(viewer);
    if (!state && create) {
      state = { ratesByOutput: new Map(), waits: new Map(), forecasts: new Map(), advice: new Map() };
      this.#byViewer.set(viewer, state);
    }
    return state ?? null;
  }

  rateState(viewer, output, playbackReadiness, lookaheadSeconds) {
    const owner = this.#stateFor(viewer, true);
    let state = owner.ratesByOutput.get(output);
    if (!state) {
      state = { link: new playbackReadiness.RateTrend(lookaheadSeconds), sources: new Map(), cuts: [],
        cutHorizonMs: Math.max(0, lookaheadSeconds) * 1000 };
      owner.ratesByOutput.set(output, state);
    }
    return state;
  }

  owns(viewer, output, state) {
    return this.#stateFor(viewer)?.ratesByOutput.get(output) === state;
  }

  forgetOutput(output) {
    for (const [viewer, owner] of this.#byViewer) {
      owner.ratesByOutput.delete(output);
      owner.forecasts.delete(output);
      owner.advice.delete(output);
      this.#deleteIfEmpty(viewer, owner);
    }
  }

  forgetViewerOutput(viewer, output) {
    const owner = this.#stateFor(viewer);
    if (!owner) return false;
    const removed = owner.ratesByOutput.delete(output);
    owner.forecasts.delete(output);
    owner.advice.delete(output);
    this.#deleteIfEmpty(viewer, owner);
    return removed;
  }

  /**
   * The viewer's forecast stops being needed (it left the waiting phase): the
   * results kept for the wait are dropped, and so is a run record. A late end
   * of a run that was computing finds nothing and creates nothing.
   *
   * @param {object} viewer
   */
  forgetForecasts(viewer) {
    const owner = this.#stateFor(viewer);
    if (!owner) return;
    owner.forecasts.clear();
    this.#deleteIfEmpty(viewer, owner);
  }

  /**
   * Begin the start forecast of `viewer` on `output` for the action
   * `seekId`, or find that one is running for it.
   *
   * A viewer that is not an object (no consumer, or none the proxy holds) keeps
   * no state: it gets a run that is not stored and computes as before. A run
   * kept for another action is replaced, and the kept result of another action
   * stays until the new run finishes.
   *
   * @param {object | null | undefined} viewer
   * @param {object} output
   * @param {string | null} seekId - The viewer's action: the seek they had when the request came, null without one.
   * @returns {{ run: { seekId: string | null, beganAt: number, told: number },
   *   kept: object | undefined, replaced: { told: number, durationMs: number } | null } | { running: object }}
   *   `running` when a run for this action is in progress: its `told` was incremented and the caller computes
   *   nothing. `replaced` is the run of another action this one replaced, when it had told a request to wait: the
   *   caller says its end, which nothing else will.
   */
  beginForecast(viewer, output, seekId) {
    const owner = this.#stateFor(viewer, true);
    const run = { seekId, beganAt: performance.now(), told: 0 };
    if (!owner) return { run };
    let record = owner.forecasts.get(output);
    if (record && record.run?.seekId === seekId) {
      record.run.told += 1;
      return { running: record.run };
    }
    if (!record) {
      record = {};
      owner.forecasts.set(output, record);
    }
    const replaced = record.run?.told > 0
      ? { told: record.run.told, durationMs: run.beganAt - record.run.beganAt } : null;
    record.run = run;
    return { run, kept: record.kept, replaced };
  }

  /**
   * Whether the kept result of this output is still true for the request's own
   * marks, and the answer it gives if it is.
   *
   * A kept result that a request finds untrue is reported once, with how many
   * it served (none included): the first request that finds it untrue gets
   * `said: false` and marks the result as said, so a later request that finds
   * the same result untrue (the first one threw, and the result stays held)
   * gets `said: true`. A result that ends with its viewer or output without
   * having served ends unsaid (`servicesEnding`).
   *
   * @param {object | null | undefined} viewer
   * @param {object} output
   * @param {{ seekId: string | null }} run - The request's run.
   * @param {Record<string, unknown>} marks - `forecastMarks` of the request's input.
   * @param {number} nowMs - `performance.now()`.
   * @param {unknown} [room] - The request's `input.sourceStorageBytes`: compared with the stock the result stored.
   * @returns {{ answer: object, ageMs: number, remainingSeconds: number, served: number }
   *   | { ended: "seek" | "marks" | "wait", mark?: string, served: number, lifeMs: number, said: boolean }
   *   | null} Null when nothing is kept.
   */
  keptStillTrue(viewer, output, run, marks, nowMs, room) {
    const kept = this.#stateFor(viewer)?.forecasts.get(output)?.kept;
    if (!kept) return null;
    const verdict = kept.seekId !== run.seekId ? { ok: false, cause: "seek" }
      : stillTrue(kept, marks, nowMs, room);
    if (!verdict.ok) {
      const { served, said } = kept;
      kept.served = 0;
      kept.said = true;
      return { ended: verdict.cause, mark: verdict.mark, served, lifeMs: nowMs - kept.finishedAt, said: said === true };
    }
    kept.served += 1;
    return { answer: servedFrom(kept, verdict.remainingSeconds, verdict.ageMs), ageMs: verdict.ageMs,
      remainingSeconds: verdict.remainingSeconds, served: kept.served };
  }

  /**
   * The run ends with a result: kept when it is not ready with a stated wait,
   * and it replaces or clears what was kept. Nothing happens, and no state is
   * made, for a run that is no longer the current one (replaced, or dropped
   * with its viewer or output).
   *
   * @param {object | null | undefined} viewer
   * @param {object} output
   * @param {object} run - What `beginForecast` gave.
   * @param {{ marks: Record<string, unknown>, predicted: object, stockBytes?: number | null }} result
   *   `stockBytes` is the stock the run found (`cushionBytes`), kept beside `predicted` and never served.
   * @returns {{ told: number, durationMs: number } | null}
   */
  finishForecast(viewer, output, run, { marks, predicted, stockBytes }) {
    const ended = this.#endRun(viewer, output, run);
    if (!ended) return null;
    const record = this.#stateFor(viewer).forecasts.get(output);
    if (keepable(predicted)) {
      record.kept = { seekId: run.seekId, beganAt: run.beganAt, finishedAt: performance.now(), marks,
        predicted, stockBytes: Number.isFinite(stockBytes) ? stockBytes : null, served: 0 };
    } else {
      delete record.kept;
    }
    this.#dropEmptyRecord(viewer, output);
    return ended;
  }

  /**
   * The run ends with no result (it threw, or the progress is no longer the
   * viewer's): what was kept stays as it was, and is compared again by the next
   * request.
   *
   * @param {object | null | undefined} viewer
   * @param {object} output
   * @param {object} run
   * @returns {{ told: number, durationMs: number } | null}
   */
  endForecast(viewer, output, run) {
    const ended = this.#endRun(viewer, output, run);
    if (ended) this.#dropEmptyRecord(viewer, output);
    return ended;
  }

  /**
   * The kept results that answered a request and end with their viewer or
   * output, and how many each answered: said once, as an ending by a request is.
   *
   * @param {{ viewer?: object, output?: object }} [scope] - Every viewer's and output's when omitted.
   * @returns {Array<{ viewer: object, output: object, served: number, lifeMs: number }>}
   */
  servicesEnding({ viewer, output } = {}) {
    const now = performance.now();
    const ending = [];
    for (const [holder, owner] of viewer ? [[viewer, this.#stateFor(viewer)]] : this.#byViewer) {
      for (const [held, record] of owner?.forecasts ?? []) {
        if ((output && held !== output) || !record.kept?.served) continue;
        ending.push({ viewer: holder, output: held, served: record.kept.served, lifeMs: now - record.kept.finishedAt });
        record.kept.served = 0;
      }
    }
    return ending;
  }

  /**
   * The runs that told a request to wait and end with their viewer or output, with how many each told and how long
   * each ran: said once, as the end of a kept result is, because no request will say it. A run that told none is not
   * here: it was invisible to every request but its own.
   *
   * @param {{ viewer?: object, output?: object }} [scope] - Every viewer's and output's when omitted.
   * @returns {Array<{ viewer: object, output: object, told: number, durationMs: number }>}
   */
  runsEnding({ viewer, output } = {}) {
    const now = performance.now();
    const ending = [];
    for (const [holder, owner] of viewer ? [[viewer, this.#stateFor(viewer)]] : this.#byViewer) {
      for (const [held, record] of owner?.forecasts ?? []) {
        if ((output && held !== output) || !record.run?.told) continue;
        ending.push({ viewer: holder, output: held, told: record.run.told, durationMs: now - record.run.beganAt });
      }
    }
    return ending;
  }

  #endRun(viewer, output, run) {
    const record = this.#stateFor(viewer)?.forecasts.get(output);
    if (!record || record.run !== run) return null;
    delete record.run;
    return { told: run.told, durationMs: performance.now() - run.beganAt };
  }

  #dropEmptyRecord(viewer, output) {
    const owner = this.#stateFor(viewer);
    const record = owner.forecasts.get(output);
    if (!record.run && !record.kept) owner.forecasts.delete(output);
    this.#deleteIfEmpty(viewer, owner);
  }

  /**
   * Note the four values the viewer was last advised of for this output.
   *
   * @param {object} viewer
   * @param {object} output
   * @param {object} advice
   * @param {boolean} [again] - Tell it although nothing changed (the viewer is named on a connection).
   * @returns {boolean} Whether it differs from what was last sent, or `again`: whether to send.
   */
  noteAdvice(viewer, output, advice, again = false) {
    const owner = this.#stateFor(viewer, true);
    if (!owner) return false;
    const text = JSON.stringify(advice);
    if (!again && owner.advice.get(output) === text) return false;
    owner.advice.set(output, text);
    return true;
  }

  /**
   * Note a page report the forecast read as a cut of the page's and the proxy's histories, when it was sent after the
   * last one. A report of another page clock lets the earlier cuts go, and a cut received longer ago than the
   * look-ahead, by `receivedAt`, is let go: the page chooses what its own clock says.
   *
   * @param {{ cuts: object[], cutHorizonMs: number }} state - What `rateState` gave.
   * @param {{ clockEpoch: number, sentAt: number, receivedAt: number }} cut - `sentAt` on the page's clock,
   *   `receivedAt` on the proxy's, in milliseconds.
   */
  noteReport(state, { clockEpoch, sentAt, receivedAt }) {
    if (!Number.isFinite(clockEpoch) || !Number.isFinite(sentAt) || !Number.isFinite(receivedAt)) return;
    const { cuts } = state;
    if (cuts.length > 0 && cuts.at(-1).clockEpoch !== clockEpoch) cuts.length = 0;
    while (cuts.length > 0 && cuts[0].receivedAt < receivedAt - state.cutHorizonMs) cuts.shift();
    if (cuts.length > 0 && sentAt <= cuts.at(-1).sentAt) return;
    cuts.push({ clockEpoch, sentAt, receivedAt });
  }

  addLinkReading(state, at, mbps, capture = null) {
    state.link.add(at, mbps * 1_000_000, capture);
  }

  forgetLinkReadings(state, playbackReadiness, lookaheadSeconds) {
    if (state) state.link = new playbackReadiness.RateTrend(lookaheadSeconds);
  }

  sourceRateReadings(state, id, stats, now, playbackReadiness, lookaheadSeconds, capture = null) {
    let source = state.sources.get(id);
    if (!source) {
      const { RateTrend, SessionRate } = playbackReadiness;
      source = { delivered: new RateTrend(lookaheadSeconds), free: new RateTrend(lookaheadSeconds),
        deliveredAll: new SessionRate(), freeAll: new SessionRate(), limit: null };
      state.sources.set(id, source);
    }
    const readingCapture = capture ?? stats?.sourceCapture ?? null;
    if (Number.isFinite(stats?.downloadSpeed) && stats.downloadSpeed >= 0) {
      source.delivered.add(now, stats.downloadSpeed, readingCapture);
      source.deliveredAll.add(now, stats.downloadSpeed, readingCapture);
    }
    const limit = stats?.selectionLimit;
    if (limit && source.limit && limit.freeMs > source.limit.freeMs) {
      const free = Math.max(0, limit.freeBytes - source.limit.freeBytes) * 1000 / (limit.freeMs - source.limit.freeMs);
      source.free.add(now, free, readingCapture);
      source.freeAll.add(now, free, readingCapture);
    }
    if (limit) source.limit = limit;
    return sourceService(source.free.snapshot(), source.delivered.snapshot(),
      summary => playbackReadiness.forecastRate(summary, now, 0, "time"));
  }

  sourceTailRateReadings(state, id, now, playbackReadiness) {
    const source = state.sources.get(id);
    if (!source) return null;
    return sourceService(source.freeAll.snapshot(), source.deliveredAll.snapshot(),
      summary => playbackReadiness.forecastRate(summary, now, 0, "time"));
  }

  sourceRateSummaries(state, id) {
    const source = state.sources.get(id);
    return source ? { free: source.free.snapshot(), delivered: source.delivered.snapshot() } : null;
  }

  /** The source's recent rate readings as they were taken, oldest first; null before the first. */
  sourceReadings(state, id) {
    const source = state.sources.get(id);
    return source ? { delivered: source.delivered.readings(), free: source.free.readings() } : null;
  }

  sourceCaptureSnapshot(state, id) {
    const source = state.sources.get(id);
    if (!source) return null;
    return {
      recent: { delivered: source.delivered.captureSnapshot(), free: source.free.captureSnapshot() },
      tail: { delivered: source.deliveredAll.captureSnapshot(), free: source.freeAll.captureSnapshot() }
    };
  }

  forgetSourceReadings(state, id) {
    state?.sources.delete(id);
  }

  getWait(viewer, waitId) {
    return this.#stateFor(viewer)?.waits.get(waitId) ?? null;
  }

  hasWait(viewer, waitId) {
    return this.#stateFor(viewer)?.waits.has(waitId) ?? false;
  }

  openingFor(viewer, { sourceKey, fileIndex }, seekId = viewer?.seek?.id) {
    if (!viewer?.isPresent() || !seekId || viewer.seek?.id !== seekId ||
        viewer.source?.sourceKey !== sourceKey || viewer.source.selectedFileIndex !== fileIndex ||
        viewer.forecastNeeded?.(seekId) === false) return null;
    const wait = this.getWait(viewer, `${sourceKey}:${fileIndex}:${seekId}`);
    return wait?.openingId && wait.observedWaits.size === 0 ? wait : null;
  }

  /**
   * Record what is known of a wait. `seekId` is null for what is known of a file before the viewer has a seek in it;
   * their first seek there takes it over ({@link takeOverWait}).
   */
  recordWaitSnapshot({ viewer, consumerId, seekId, sourceKey, fileIndex, waitId, features, opening = false }) {
    const owner = this.#stateFor(viewer, true);
    const current = owner.waits.get(waitId);
    const context = current?.waitId === waitId ? current : {
      consumerId, seekId, sourceKey, fileIndex, waitId,
      openingId: opening ? JSON.stringify([consumerId, waitId, ++this.#nextOpening]) : null,
      snapshots: [], observedWaits: new Set()
    };
    const measuredAt = performance.now();
    const ageElapsedMs = Number.isFinite(context.featuresMeasuredAt)
      ? Math.max(0, measuredAt - context.featuresMeasuredAt) : 0;
    const mergedFeatures = mergeWaitFeatures(context.features, features, ageElapsedMs);
    Object.assign(context, { consumerId, seekId, sourceKey, fileIndex, waitId, features: mergedFeatures,
      featuresMeasuredAt: measuredAt, updatedAt: Date.now() });
    const previous = context.snapshots.at(-1);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(mergedFeatures)) {
      const snapshot = { ...mergedFeatures };
      if (context.snapshots.length < 2) context.snapshots.push(snapshot);
      else context.snapshots[1] = snapshot;
    }
    owner.waits.set(waitId, context);
    if (!this.#waitOrder.has(context)) this.#waitOrder.set(context, { viewer, waitId });
    return context;
  }

  /**
   * The viewer has a seek in this file: what was known of the file before it is of the wait of that seek, under the
   * same opening. What was known of other files goes: the measurements in it are of before the seek.
   *
   * @param {object} viewer
   * @param {{ sourceKey: string, fileIndex: number, seekId: string, waitId: string }} wait - The wait of that seek.
   * @returns {boolean} Whether something was known of the file.
   */
  takeOverWait(viewer, { sourceKey, fileIndex, seekId, waitId }) {
    const owner = this.#stateFor(viewer);
    if (!owner) return false;
    const before = [...owner.waits.values()].filter(context => context.seekId === null);
    const taken = before.find(context => context.sourceKey === sourceKey && context.fileIndex === fileIndex);
    for (const context of before) {
      owner.waits.delete(context.waitId);
      if (context !== taken) this.#waitOrder.delete(context);
    }
    if (taken) {
      const last = owner.waits.get(waitId);
      if (last) this.#waitOrder.delete(last);
      Object.assign(taken, { seekId, waitId, updatedAt: Date.now() });
      owner.waits.set(waitId, taken);
      this.#waitOrder.set(taken, { viewer, waitId });
    } else {
      this.#deleteIfEmpty(viewer, owner);
    }
    return taken !== undefined;
  }

  noteFirstFrame({ viewer, seekId, waitId, wait, elapsedMs, stages, record }) {
    const observation = this.getWait(viewer, waitId);
    if (!observation || observation.seekId !== seekId || !Number.isSafeInteger(wait) || wait < 0 ||
        observation.observedWaits.has(wait) || !Number.isFinite(elapsedMs) || elapsedMs < 0) return false;
    const initialFeatures = observation.snapshots[0];
    if (initialFeatures) record({ seconds: elapsedMs / 1000, features: initialFeatures,
      featureSnapshots: observation.snapshots.slice(1), stages });
    observation.observedWaits.add(wait);
    observation.updatedAt = Date.now();
    return true;
  }

  deleteWait(viewer, waitId) {
    const owner = this.#stateFor(viewer);
    if (!owner) return false;
    const context = owner.waits.get(waitId);
    const removed = owner.waits.delete(waitId);
    if (context) this.#waitOrder.delete(context);
    this.#deleteIfEmpty(viewer, owner);
    return removed;
  }

  pruneWaits(now = Date.now(), maxObservations = 1000) {
    const cutoff = now - 30 * 60_000;
    for (const [viewer, owner] of this.#byViewer) {
      for (const [waitId, value] of owner.waits) {
        if (value.updatedAt < cutoff) {
          owner.waits.delete(waitId);
          this.#waitOrder.delete(value);
        }
      }
      if (owner) this.#deleteIfEmpty(viewer, owner);
    }
    while (this.#waitOrder.size > maxObservations) {
      const [context, { viewer, waitId }] = this.#waitOrder.entries().next().value;
      const owner = this.#stateFor(viewer);
      owner?.waits.delete(waitId);
      this.#waitOrder.delete(context);
      if (owner) this.#deleteIfEmpty(viewer, owner);
    }
  }

  forgetViewer(viewer) {
    const owner = this.#stateFor(viewer);
    if (!owner) return false;
    for (const context of owner.waits.values()) this.#waitOrder.delete(context);
    return this.#byViewer.delete(viewer);
  }

  viewerCount() {
    return this.#byViewer.size;
  }

  waitCount(viewer) {
    return this.#stateFor(viewer)?.waits.size ?? 0;
  }

  #deleteIfEmpty(viewer, owner) {
    if (owner.ratesByOutput.size === 0 && owner.waits.size === 0 && owner.forecasts.size === 0 &&
        owner.advice.size === 0) this.#byViewer.delete(viewer);
  }
}

export function sourceService(free, delivered, rateOf) {
  if (!free) return delivered;
  if (!delivered) return free;
  return (rateOf(delivered) ?? 0) > (rateOf(free) ?? 0) ? delivered : free;
}

function mergeWaitFeatures(previous, incoming, ageElapsedMs) {
  const merged = { ...(previous ?? {}) };
  for (const [key, value] of Object.entries(incoming ?? {})) {
    if (value === null || value === undefined) {
      if (!Object.hasOwn(merged, key)) merged[key] = null;
      continue;
    }
    if (key === "extension") {
      if (typeof value === "string" && value.length > 0) merged[key] = value;
      continue;
    }
    if (key === "fileAvailable") {
      if (typeof value === "boolean") merged[key] = value;
      continue;
    }
    if (key === "videoOperation" || key === "audioOperation") {
      if (value === "copy" || value === "encode") merged[key] = value;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
        ((key === "fileLength" || key === "linkMbps") && value === 0)) continue;
    merged[key] = value;
  }
  const hasIncomingAge = Number.isFinite(incoming?.linkSampleAgeMs) && incoming.linkSampleAgeMs >= 0;
  if (Number.isFinite(merged.linkSampleAgeMs) && !hasIncomingAge) {
    merged.linkSampleAgeMs += Number.isFinite(ageElapsedMs) ? Math.max(0, ageElapsedMs) : 0;
  }
  return merged;
}
