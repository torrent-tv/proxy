/**
 * What a viewer asks of this proxy, one request at a time.
 *
 * Open an output of a file — the one that already exists when its parameters
 * agree — and be placed on it; seek; ask how far the material
 * in front of them has got. Each request states a fact about the viewer and
 * returns; where encoders go follows from those facts and is the plan's.
 */

import { copyRemainingMs } from "../../utils/copy-remaining.js";
import { proxyPredictionOf, publishContinuityPrediction, publishStartupPrediction, referencePrediction,
  startupScheduleOf } from "../../utils/forecast-prediction.js";
import { actionObservation, openingAlias, openingRead } from "../../utils/opening-owner.js";
import { megabytesPerSecond } from "../../utils/units.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { deliveryOutcome, deliveryOutput, deliveryRef } from "../../utils/delivery-observation.js";
import { statsTraceContext } from "../../utils/wait-trace.js";
import { cutsAtGivenTimes, isOutputName, OUTPUT_NO_CAPACITY, OUTPUT_UNAVAILABLE, OutputSpec, pictureKeyOf } from "../encode/output/index.js";
import { forecastRunning, noCapacityRefusal, viewerNotWaiting } from "./forecast-stub.js";
import { activeFrameReason, frameRequestScope, projectFrameForecast } from "./frame-forecast.js";

/**
 * How many times the windows of an action's last support the next one needs to run its scenarios. Chosen, not
 * measured (torrent-tv/meta#263, design section 10).
 */
const WINDOWS_GROWTH_OF_NEXT_SUPPORT = 2;

/** The code of the refusal of a start whose viewer has no adopted seek in its file. */
export const REQUEST_OBSOLETE = "REQUEST_OBSOLETE";

/** @param {{ spec: { sourceFileIndexes: number[] }, file: { fileIndex: number } }} output */
export function sourceFileIndexesForOutput(output) {
  return output.spec.sourceFileIndexes.length > 0
    ? [...output.spec.sourceFileIndexes]
    : [output.file.fileIndex];
}

/**
 * The segment number an assignment is recorded under for this file, −1 for the
 * init, or null for anything that is neither (a playlist).
 *
 * @param {object} output
 * @param {string} fileName
 * @returns {number | null}
 */
/**
 * Whether two lists of a piece's torrent inputs state the same bytes: the
 * download map hands out new lists around the ranges it keeps, so the ranges
 * themselves are compared.
 *
 * @param {Array<{ sourceId: string, ranges: object[] }> | undefined} left
 * @param {Array<{ sourceId: string, ranges: object[] }> | undefined} right
 * @returns {boolean}
 */
function browserServiceSummary(value) {
  if (!value || typeof value !== "object") return null;
  return Object.fromEntries(["init", "media"].filter(kind => value[kind]).map(kind => [kind, value[kind]]).map(([kind, service]) => [kind, {
    bytes: service.bytes,
    elapsedMs: service.elapsedMs,
    operations: service.operations,
    sampleCount: service.samples.length,
    newestSampleAgeMs: service.samples.reduce((age, sample) => age === null ? sample.ageMs : Math.min(age, sample.ageMs), null),
    samples: service.samples.map(({ bytes, elapsedMs, ageMs, fragmentId, fragmentSequence, partIndex, fragmentStartSeconds,
      parseElapsedMs, bufferingElapsedMs, bufferingAgeMs, eventAgesMs }) => ({ bytes, elapsedMs, ageMs, fragmentId,
      fragmentSequence, partIndex, fragmentStartSeconds,
      ...(parseElapsedMs === null || parseElapsedMs === undefined ? {} : { parseElapsedMs }),
      ...(bufferingElapsedMs === null || bufferingElapsedMs === undefined ? {} : { bufferingElapsedMs }),
      ...(bufferingAgeMs === null || bufferingAgeMs === undefined ? {} : { bufferingAgeMs }),
      ...(eventAgesMs ? { eventAgesMs } : {}) }))
  }]));
}

function browserServiceFingerprint(tracks) {
  const serviceFingerprint = service => service ? ["init", "media"].map(kind => {
    const value = service[kind];
    return value ? [kind, value.bytes, value.elapsedMs, value.operations, value.samples.map(sample => [
      sample.bytes, sample.elapsedMs, sample.fragmentId, sample.fragmentSequence, sample.partIndex,
      sample.fragmentStartSeconds, sample.parseElapsedMs, sample.bufferingElapsedMs
    ])] : [kind, null];
  }) : null;
  return JSON.stringify(tracks.map(track => [track.id,
    serviceFingerprint(track.appendService), serviceFingerprint(track.fragmentService)]));
}

/**
 * What of the page's request demand the readiness line must be written again
 * for: which requests are open or ended, what each stream is doing, what the page cut
 * from its lists, the fragment taken for each stream and who named it, and the
 * identical open requests, not the ages, which grow with every report.
 *
 * @param {{ report: object, outputs: object[] }} demand - The forecast's `requestDemand`.
 * @param {{ required?: object[], overlap?: object[] } | undefined} said - The forecast's `demand`: absent
 *   when the forecast is unavailable.
 */
function requestDemandFingerprint({ report, outputs }, said) {
  if (report?.available !== true) return JSON.stringify([report?.available ?? null, report?.reason ?? null]);
  return JSON.stringify([report.forwardLimitSeconds, report.cut,
    [report.streams.video, report.streams.audio].map(stream => stream && [stream.state, stream.sn]),
    report.open.map(({ id }) => id), report.closed.map(({ id, outcome }) => [id, outcome]),
    outputs.map(({ initFacts, playlistBytes }) => [initFacts?.alternative ?? null, initFacts?.bytes ?? null, playlistBytes]),
    (said?.required ?? []).map(({ track, index, source }) => [track, index, source]), said?.overlap ?? []]);
}

export function forecastInputState(tracks, identity) {
  if (!identity) return null;
  const track = tracks.find(candidate => candidate.id === identity.trackId);
  const segment = track?.segments.find(candidate => candidate.index === identity.segmentIndex);
  const sourceInput = segment?.sourceInputs?.find(candidate => candidate.sourceId === identity.sourceId);
  return {
    sourceId: identity.sourceId,
    trackId: identity.trackId,
    segmentIndex: identity.segmentIndex,
    phase: identity.phase,
    trackFound: Boolean(track),
    segmentFound: Boolean(segment),
    sourceInputFound: Boolean(sourceInput),
    rangesKnown: Array.isArray(sourceInput?.ranges),
    rangeCount: Array.isArray(sourceInput?.ranges) ? sourceInput.ranges.length : null
  };
}

function forecastInputIdentity(state) {
  return state && JSON.stringify([state.sourceId, state.trackId, state.segmentIndex, state.phase]);
}

/**
 * The answer to a start for a viewer who has no adopted seek in the file it names: nothing says where to begin, and
 * the page asks again after its seek.
 *
 * @returns {Error & { code: string }}
 */
function obsoleteStart() {
  return Object.assign(new Error("The viewer has no adopted seek in this file."), { code: REQUEST_OBSOLETE });
}

/** Seconds of film as a log line says them. */
const secondsText = seconds => String(Number(seconds.toFixed(3)));

/** The adopted seek of a viewer when it is in this file, else null. @returns {string | null} */
function seekIdIn(viewer, { sourceKey, fileIndex }) {
  const isElsewhere = viewer.source && (viewer.source.sourceKey !== sourceKey || viewer.source.selectedFileIndex !== fileIndex);
  return isElsewhere ? null : viewer.seek?.id ?? null;
}

/**
 * The identity of what a viewer asked of a file: their adopted seek there. Null without one. The wait for its first
 * frame is kept under the same text.
 */
function actionIdOf(file, seekId) {
  return seekId ? `${file.sourceKey}:${file.fileIndex}:${seekId}` : null;
}

function unknownCapture(owner, actionId, seekId, reason) {
  return { owner, clock: "performance", clockEpoch: null, startedAt: null, completedAt: null,
    actionId: actionId ?? null, seekId: seekId ?? null,
    revision: null, validity: "unknown", unknownReason: reason };
}

function sourceCaptureOf(stats, actionId, seekId) {
  const source = stats?.sourceCapture;
  if (!source || source.owner !== "torrent-worker" || source.clock !== "performance" ||
      source.validity !== "valid" || !Number.isFinite(source.clockEpoch) ||
      source.clockEpoch !== performance.timeOrigin ||
      !Number.isFinite(source.startedAt) || !Number.isFinite(source.completedAt) ||
      source.completedAt < source.startedAt || !Number.isSafeInteger(source.revision)) {
    return { ...unknownCapture("torrent-worker", actionId, seekId,
      source?.unknownReason ?? "source-capture-unavailable"),
      ...(Number.isFinite(source?.clockEpoch) ? { clockEpoch: source.clockEpoch } : {}),
      ...(Number.isSafeInteger(source?.revision) ? { revision: source.revision } : {}) };
  }
  return { ...source, actionId: actionId ?? null, seekId: seekId ?? null };
}

export function encoderCaptureOf(sampleCaptures, liveRuns, actionId, seekId) {
  const runCaptures = (liveRuns ?? []).map(run => ({ owner: "proxy-encoder", clock: "performance",
    clockEpoch: run.progress?.clockEpoch, startedAt: run.progress?.updatedAtMonotonic,
    completedAt: run.progress?.updatedAtMonotonic, revision: run.progress?.updatedAtMonotonic,
    validity: Number.isFinite(run.progress?.clockEpoch) && Number.isFinite(run.progress?.updatedAtMonotonic)
      ? "valid" : "unknown", unknownReason: Number.isFinite(run.progress?.clockEpoch) &&
        Number.isFinite(run.progress?.updatedAtMonotonic) ? null : "encoder-progress-capture-unavailable" }));
  const captures = [...(Array.isArray(sampleCaptures) ? sampleCaptures : []), ...runCaptures];
  const epoch = captures[0]?.clockEpoch;
  const samplesOrdered = (Array.isArray(sampleCaptures) ? sampleCaptures : []).every((capture, index, samples) =>
    index === 0 || capture.revision >= samples[index - 1].revision);
  const valid = captures.length > 0 && samplesOrdered && epoch === performance.timeOrigin && captures.every(capture =>
    capture.owner === "proxy-encoder" && capture.clock === "performance" && capture.validity === "valid" &&
    Number.isFinite(capture.clockEpoch) && capture.clockEpoch === epoch && Number.isFinite(capture.startedAt) &&
    Number.isFinite(capture.completedAt) && capture.completedAt >= capture.startedAt &&
    Number.isFinite(capture.revision));
  if (!valid) {
    const projected = captures.find(capture => capture.provenance === "projected");
    return { ...unknownCapture("proxy-encoder", actionId, seekId,
      projected?.unknownReason ?? "encoder-capture-unavailable"),
    samples: captures, ...(projected ? { provenance: projected.provenance, projectionSource: projected.source } : {}) };
  }
  return { owner: "proxy-encoder", clock: "performance", clockEpoch: epoch,
    startedAt: captures.reduce((least, capture) => Math.min(least, capture.startedAt), Infinity),
    completedAt: captures.reduce((most, capture) => Math.max(most, capture.completedAt), -Infinity),
    actionId: actionId ?? null,
    seekId: seekId ?? null, provenance: "measured",
    revision: captures.at(-1).revision ?? null, samples: captures, validity: "valid", unknownReason: null };
}

/**
 * The encoder's rate of one output as the forecast reads it, with the scope
 * the rate was measured in, or the projection that seeds it, and the captures
 * of its measured readings.
 *
 * ONE SCOPE. A reading is a wall rate taken beside the encoders running then
 * (`scopeOutputs`); the forecast uses it unchanged only while that same set
 * runs, so readings of different sets are not one rate. The newest reading
 * that states a set names the scope, and only the readings of that set (as a
 * multiset, in any order) are summarized; a reading whose set changed while it
 * was taken (`null`), or that states none, is a rate of no known set and is
 * never summarized (torrent-tv/meta#257). With no scoped reading the summary
 * is the projected seed, or none.
 *
 * Scope chooses only what is summarized. The captures are those of every
 * measured reading, whatever its scope: they are the encoder's measured
 * progress, so the track keeps its processed seconds and ranges. Given the
 * projection's capture when no reading had a scope, a live run's finished
 * work was charged again (review round 1 of torrent-tv/proxy#115).
 *
 * `readingsByScope` counts the readings taken up to `now`: summarized (the
 * chosen scope), of another scope, and of none; the readiness line says it,
 * so the share of readings no rate can use is read in the field
 * (torrent-tv/meta#257 round 3).
 *
 * @param {object[]} readings - The output's speed readings, in measurement order.
 * @param {{ predicted: number | null | undefined, projected: number | null | undefined }} seed
 * @param {number} now
 * @param {{ rateSummaryOf: Function, RateTrend: Function }} playbackReadiness
 * @returns {{ summary: object | null, readings: object[], captures: object[], scope: { outputs: string[] } | null,
 *   readingsByScope: { summarized: number, otherScope: number, noScope: number } } | null} `readings`: the measured
 *   readings the summary is of, none with a projected seed.
 */
export function trackRateReadings(readings, { predicted, projected }, now, playbackReadiness) {
  const taken = (readings ?? []).filter(reading => reading.at <= now);
  const captures = taken.map(captureOfReading);
  const scoped = taken.reduce((newest, reading) => Array.isArray(reading.scopeOutputs) &&
    (newest === null || reading.at >= newest.at) ? reading : newest, null);
  const scopeKey = scoped ? runningSetKey(scoped.scopeOutputs) : null;
  const measured = scoped ? taken.filter(reading => Array.isArray(reading.scopeOutputs) &&
    runningSetKey(reading.scopeOutputs) === scopeKey) : [];
  const noScope = taken.filter(reading => !Array.isArray(reading.scopeOutputs)).length;
  const readingsByScope = { summarized: measured.length, otherScope: taken.length - measured.length - noScope, noScope };
  const summary = measured.length > 0 ? playbackReadiness.rateSummaryOf(measured) : null;
  if (summary) return { summary, readings: measured, scope: { outputs: [...scoped.scopeOutputs] }, captures, readingsByScope };
  const rate = Number(predicted ?? projected);
  const seeded = Number.isFinite(rate) && rate > 0;
  const seed = seeded ? new playbackReadiness.RateTrend() : null;
  seed?.add(now, rate);
  if (captures.length > 0) return { summary: seed?.snapshot() ?? null, readings: [], captures, scope: null, readingsByScope };
  if (!seeded) return null;
  const source = predicted === null || predicted === undefined
    ? "current-cost-projection" : "stored-encode-prediction";
  return { summary: seed.snapshot(), readings: [], captures: [{ owner: "proxy-encoder", clock: "performance",
    clockEpoch: null, startedAt: null, completedAt: null, revision: null, provenance: "projected", source,
    validity: "unknown", unknownReason: "projected-encoder-speed-has-no-capture" }], scope: null, readingsByScope };
}

/**
 * The capture of one measured speed reading: valid when the encoder took it on
 * the performance clock with its start, end and time stated.
 *
 * @param {object} reading
 * @returns {object}
 */
function captureOfReading(reading) {
  const valid = reading.captureOwner === "proxy-encoder" && reading.captureClock === "performance" &&
    Number.isFinite(reading.captureClockEpoch) && Number.isFinite(reading.captureStartedAtMonotonic) &&
    Number.isFinite(reading.captureCompletedAtMonotonic) && Number.isFinite(reading.at) &&
    reading.captureCompletedAtMonotonic >= reading.captureStartedAtMonotonic;
  return { owner: reading.captureOwner, clock: reading.captureClock, clockEpoch: reading.captureClockEpoch,
    startedAt: reading.captureStartedAtMonotonic, completedAt: reading.captureCompletedAtMonotonic,
    revision: reading.at, validity: valid ? "valid" : "unknown", unknownReason: valid ? null : "encoder-sample-capture-unavailable" };
}

/**
 * One name for a set of running outputs, the same for the same outputs the
 * same number of times in any order: the entries sorted and joined by a line
 * break, which no output key holds. The forecast names a set the same way
 * (`runningSetKey`, `services/viewer/resource-schedule.js`).
 *
 * @param {string[]} outputs
 * @returns {string}
 */
function runningSetKey(outputs) {
  return outputs.map(String).sort().join("\n");
}

function observeForecastInput(observeWait, sourceKey, state, event) {
  if (!state) return;
  observeWait?.(sourceKey, "process", {
    process: "P4.2", phase: event, at: performance.now(),
    sourceId: state.sourceId, outputKey: state.trackId, segment: state.segmentIndex,
    forecastPhase: state.phase, rangesKnown: state.rangesKnown, rangeCount: state.rangeCount
  });
}

function observeOpeningBlocker(observation, session, tracks, state, change) {
  const port = observation?.openingTrace;
  const context = observation?.openingContext;
  if (!port || !context || observation.isCurrent?.() === false) return;
  const track = tracks.find(candidate => candidate.id === state.trackId);
  const segment = track?.segments.find(candidate => candidate.index === state.segmentIndex);
  const input = segment?.sourceInputs?.find(candidate => candidate.sourceId === state.sourceId);
  const operation = openingRead(port, "P4.2", input ?? segment ?? session.file, { output: openingAlias(port, session),
    ...(Number.isSafeInteger(state.segmentIndex) && state.segmentIndex >= 0 ? { segment: state.segmentIndex } : {}) });
  operation?.attach(context, undefined, observation.isCurrent);
  if (change === "blocked") {
    const reason = state.sourceInputFound && !state.rangesKnown ? "source-ranges-missing" : "dependency-pending";
    operation?.state(context, "blocked", reason);
    operation?.finish("pending", reason);
  } else {
    // A changed forecast diagnostic is not proof of an accepted read.
    operation?.mark("milestone", { mark: "no-change", reason: change === "replacement" ? "stale-result" : "no-change" });
    operation?.finish("no-change", "no-change");
  }
}

function readinessReading(verdict, selection) {
  const subtitle = verdict.subtitles;
  return {
    ...(typeof verdict.ready === "boolean" ? { ready: verdict.ready } : {}),
    ...(Number.isFinite(verdict.delayStatedAtProxyMs) ? {
      delayOrigin: verdict.delayStatedAtProxyMs,
      ...(Number.isFinite(verdict.delaySeconds) ? { delaySeconds: verdict.delaySeconds } : {})
    } : {}),
    ...(subtitle ? { subtitle: { state: subtitle.ready ? "ready" : subtitle.unknown ? "unknown" : "pending",
      track: subtitle.trackIndex, ...(selection ? { selection } : {}) } } : { subtitle: { state: "off" } })
  };
}

function segmentAddressOf(output, fileName) {
  const format = output.segmentFormat;
  if (!format) {
    return null;
  }
  if (format.initFileName !== null && fileName === format.initFileName) {
    return -1;
  }
  if (format.isSegmentFileName(fileName)) {
    return format.segmentIndexFromName(fileName);
  }
  return null;
}

export class ViewerRequests {
  /** What this reads and asks of the rest of the proxy, and nothing else. @type {object} */
  #host;
  #observedOpenings;
  /**
   * The wait for a chosen subtitle that was said last, per viewer: which choice and action it is of, when a request
   * first found it, what was said and the first finish stated.
   * @type {WeakMap<object, { of: string, foundAt: number, said: string, firstFinish: number | null }>}
   */
  #subtitleWaits = new WeakMap();
  /** Last frame contribution transition logged for each held viewer. */
  #frameSaid = new WeakMap();
  /**
   * @param {object} host - `opening`, `activeOutputFor`, `viewerSecondsOn`, `minimumBufferSecondsFor`, `getSourceStats`, `planEncodersSoon`, `encodeRuns`, `encodeSpeedReadingsOf`, `outputs`, `lookaheadSeconds`, `quality`, `qualityOffer`, `renditions`, `segmentDurationSec`, `segmentStore`, `sourceFiles`, `startupWaitMs`, `startupWorkOf`, `subtitleReadyFor`, `subtitleReadOf`, `subtitleCueWorkOf`, `viewers`, `placeViewerOn`, `chooseAudioTrack`, `noteGivenOutput`, `holdForResponse`, `noteServingVerdict`, `servingVerdictOf`, `advise`, `onSeekAdopted`
   */
  constructor(host) {
    this.#host = host;
  }

  viewerDeparted(viewer) {
    if (!viewer) return;
    this.#sayEndings({ viewer }, "the viewer left");
    this.#host.viewerPlaybackState.forgetViewer(viewer);
  }

  /**
   * A report took the viewer out of the waiting phase: what the wait said is cleared, once. The wait the
   * encoder was told of ends, and the results kept for the wait are dropped. The storage demand the wait noted
   * stands until the viewer or the output leaves, or a new wait notes another (torrent-tv/meta#539).
   *
   * @param {{ id: string }} viewer
   */
  viewerLeftWaiting(viewer) {
    this.#sayEndings({ viewer }, "the viewer left the waiting phase");
    this.#host.noteViewerWaiting?.(viewer.id, null);
    this.#subtitleWaits.delete(viewer);
    this.#host.viewerPlaybackState.forgetForecasts(viewer);
  }

  viewerTokenOf(consumerId) {
    return consumerId ? this.#host.viewers.get(consumerId) : null;
  }

  /** Observe the viewer/file/output that the existing route is allowed to use. */
  traceOwnershipOf(context, request, sourceKey, registrationViewer = undefined) {
    const stats = statsTraceContext(request);
    const statedConsumer = stats ? stats.consumer : request.body?.consumerId ?? request.query?.consumerId ?? request.query?.consumer;
    if (stats && (!stats.sourceKey || sourceKey !== stats.sourceKey || !statedConsumer)) return null;
    if (statedConsumer !== undefined && statedConsumer !== context.consumer) return null;
    const viewer = this.viewerTokenOf(context.consumer);
    const registration = request.method === "POST" && request.url.split("?")[0] === "/api/sources";
    if (registration && (statedConsumer !== context.consumer || !registrationViewer || viewer !== registrationViewer)) return null;
    if (!viewer?.isPresent()) return null;
    // The stats route's source must agree even before the seek comparison.
    if (stats && viewer.source?.sourceKey !== stats.sourceKey) return null;
    // A request of another seek than the adopted one names nothing to compare with the viewer's selection.
    if (viewer.seek && context.seekId !== viewer.seek.id) return { viewer, sourceKey, fileIndex: null, outputId: null };
    const scalar = value => typeof value === "number" || typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    const outputId = request.params?.sessionId;
    const output = outputId && this.#host.outputs.get(outputId);
    const selected = viewer.source;
    const selectedFile = selected?.selectedFileIndex ?? null;
    if (sourceKey && selected?.sourceKey !== sourceKey) return null;
    if (outputId && (!output || (selected?.sourceKey !== output.file.sourceKey &&
        !this.#host.viewers.getForOutput(output, context.consumer)))) return null;
    const file = output?.file?.fileIndex ?? selectedFile;
    const statedFile = request.body?.fileIndex ?? request.params?.fileIndex ?? request.query?.fileIndex;
    if (statedFile !== undefined && file !== null && scalar(statedFile) !== file) return null;
    if (output && selectedFile !== null && file !== selectedFile) return null;
    return { viewer, sourceKey: output?.file?.sourceKey ?? sourceKey ?? selected?.sourceKey,
      fileIndex: file, outputId: output?.id ?? null };
  }

  ownsTraceContext(context, request, sourceKey, registrationViewer) {
    return Boolean(this.traceOwnershipOf(context, request, sourceKey, registrationViewer));
  }

  /** Current playback ownership only. Missing ownership never means no demand. */
  openingPlaybackFacts({ sourceKey, fileIndex, openingContext, isCurrent }) {
    const viewer = this.viewerTokenOf(openingContext.consumer);
    const outputs = this.#host.outputs;
    if (!isCurrent() || !viewer?.isPresent() || viewer.source?.sourceKey !== sourceKey ||
        viewer.source.selectedFileIndex !== fileIndex || !outputs?.values) return null;
    let outputCount = 0;
    for (const output of outputs.values()) {
      if (!output?.file) return null;
      if (output.file.sourceKey !== sourceKey) continue;
      if (output.file.fileIndex === fileIndex) { outputCount++; continue; }
      const indexes = output.spec?.sourceFileIndexes;
      if (!Array.isArray(indexes)) return null;
      if (indexes.includes(fileIndex)) outputCount++;
    }
    const hasPlaybackDemand = this.#host.hasPlaybackDemand?.(sourceKey, fileIndex);
    return typeof hasPlaybackDemand === "boolean" ? { outputCount, hasPlaybackDemand } : null;
  }

  /** Capture the viewer, their seek and their selection before any deferred read. */
  frameScopeOf(consumerId, query) {
    const request = frameRequestScope(query);
    const viewer = this.viewerTokenOf(consumerId);
    if (!request || !viewer) return null;
    return { ...request, consumerId, viewer, source: viewer.source,
      selectedFileIndex: viewer.source?.selectedFileIndex ?? null, seekId: viewer.seek?.id ?? null };
  }

  /** Whether the viewer still has the seek and the selection the scope was captured with. */
  frameScopeIsCurrent(scope) {
    return Boolean(scope) && this.viewerTokenOf(scope.consumerId) === scope.viewer && scope.viewer.isPresent() &&
      scope.viewer.source === scope.source &&
      (scope.viewer.source?.selectedFileIndex ?? null) === scope.selectedFileIndex &&
      (scope.viewer.seek?.id ?? null) === scope.seekId;
  }

  frameForecastFor(scope, { sourceKey, fileIndex, phase, reason }) {
    if (!this.frameScopeIsCurrent(scope) || !Number.isSafeInteger(fileIndex) || fileIndex < 0 ||
        scope.source?.sourceKey !== sourceKey) return undefined;
    const selected = scope.selectedFileIndex === fileIndex;
    const forecast = projectFrameForecast({ scope, sourceKey, fileIndex, phase,
      reason: selected ? reason : "file-selection-unavailable" });
    // Listing a source does not select any of its files. Log the selected
    // contribution's change, not one transition for every row or request.
    if (selected) {
      const previous = this.#frameSaid.get(scope.viewer);
      const signature = JSON.stringify([forecast.action, sourceKey, fileIndex, forecast.seekId,
        phase, forecast.state, forecast.reason]);
      const sameAttempt = previous?.id === scope.action.id && previous.revision === scope.action.revision &&
        previous.seekId === scope.seekId;
      if (!sameAttempt || scope.requestRevision >= previous.requestRevision) {
        if (previous?.signature !== signature) logger.info(`[frame-forecast] consumer=${JSON.stringify(scope.consumerId)} ${JSON.stringify(forecast)}`);
        this.#frameSaid.set(scope.viewer, { signature, id: scope.action.id, revision: scope.action.revision,
          seekId: scope.seekId, requestRevision: scope.requestRevision });
      }
    }
    return forecast;
  }

  /**
   * The progress route tells the size of the answer it has written: the forecast sizes an open progress request by it
   * (torrent-tv/meta#239). A consumer the proxy does not hold is ignored.
   *
   * @param {string} consumerId
   * @param {number} bytes
   * @returns {void}
   */
  noteProgressAnswer(consumerId, bytes) {
    this.viewerTokenOf(consumerId)?.noteProgressAnswer(bytes);
  }

  outputViewerDeparted(viewer, output) {
    if (!viewer || !output) return;
    if (this.#host.viewers.get(viewer.id) === viewer) {
      this.#sayEndings({ viewer, output }, "the viewer left");
      this.#host.viewerPlaybackState.forgetViewerOutput(viewer, output);
    } else {
      this.#sayEndings({ viewer }, "the viewer left");
      this.#host.viewerPlaybackState.forgetViewer(viewer);
    }
  }

  outputDisposed(output) {
    this.#sayEndings({ output }, "the output ended");
    this.#host.viewerPlaybackState.forgetOutput(output);
    this.#host.outputForecastGeometry.forget(output);
  }

  /**
   * Record the facts known while listing a source, without producing an ETA. The page lists files before and after it
   * chooses one, so the request names no seek: the facts are of the viewer's adopted seek when it is in that file, and
   * otherwise wait for their first seek there.
   */
  noteWaitFileSnapshot({ consumerId, sourceKey, fileIndex, fileName, fileLength, viewerToken, openingObservation }) {
    if (!consumerId || typeof sourceKey !== "string" || !Number.isSafeInteger(fileIndex) || fileIndex < 0) return;
    const viewer = this.#currentViewerToken(consumerId, viewerToken);
    if (!viewer) return;
    const extension = typeof fileName === "string" ? fileName.split(".").at(-1)?.toLowerCase() ?? "" : "";
    const link = linkMeasurementOf(viewer);
    const features = {
      extension,
      fileLength,
      downloadSpeed: null,
      linkMbps: link.mbps,
      linkSampleAgeMs: link.ageMs,
      preparedOutputBytes: this.#preparedOutputBytes(sourceKey, fileIndex),
      fileAvailable: null,
      headerRemaining: null,
      peers: null
    };
    this.#recordWait(viewer, consumerId, { sourceKey, fileIndex }, features, openingObservation);
  }

  /**
   * Record current source and link facts for later forecast evaluation. These
   * partial inputs do not determine the first presented frame, so this method
   * does not produce a wait estimate.
   *
   * @param {{ consumerId: string, sourceKey: string, fileIndex: number | null, fileName?: string, fileLength?: number | null, stats?: object }} params
   * @returns {object | null}
   */
  noteWaitSourceSnapshot({ consumerId, sourceKey, fileIndex, fileName = "", fileLength = null,
    stats = {}, processing = {}, viewerToken, openingObservation }) {
    if (!consumerId || typeof sourceKey !== "string") return;
    const viewer = this.#currentViewerToken(consumerId, viewerToken);
    if (!viewer) return;
    const extension = typeof fileName === "string" ? fileName.split(".").at(-1)?.toLowerCase() ?? "" : "";
    const link = linkMeasurementOf(viewer);
    const features = {
      extension,
      fileLength: Number.isFinite(stats?.fileLength) && stats.fileLength > 0
        ? stats.fileLength : fileLength,
      downloadSpeed: stats?.downloadSpeed,
      linkMbps: link.mbps,
      linkSampleAgeMs: link.ageMs,
      preparedOutputBytes: Number.isSafeInteger(fileIndex) && fileIndex >= 0
        ? this.#preparedOutputBytes(sourceKey, fileIndex) : null,
      fileAvailable: typeof stats?.fileAvailable === "boolean" ? stats.fileAvailable : null,
      headerRemaining: Number.isFinite(stats?.headerBytes) && Number.isFinite(stats?.headerDownloadedBytes)
        ? Math.max(0, stats.headerBytes - stats.headerDownloadedBytes) : null,
      peers: stats?.connectedPeers ?? stats?.numPeers,
      videoOperation: processing.videoOperation ?? null,
      audioOperation: processing.audioOperation ?? null,
      videoSpeedX: processing.videoSpeedX ?? null,
      audioSpeedX: processing.audioSpeedX ?? null
    };
    this.#recordWait(viewer, consumerId, { sourceKey, fileIndex }, features, openingObservation);
  }

  /** What is known of a wait in this file, under the viewer's adopted seek there or, before one, under none. */
  #recordWait(viewer, consumerId, { sourceKey, fileIndex }, features, openingObservation) {
    const seekId = seekIdIn(viewer, { sourceKey, fileIndex });
    const waitId = actionIdOf({ sourceKey, fileIndex }, seekId) ?? `${sourceKey}:${fileIndex ?? "all"}`;
    const opening = this.#host.viewerPlaybackState.recordWaitSnapshot({ viewer, consumerId, seekId, sourceKey, fileIndex, waitId,
      features, opening: true });
    if (openingObservation) this.#captureOpening(opening, openingObservation);
    this.#host.viewerPlaybackState.pruneWaits();
  }

  #captureOpening(opening, observation) {
    if (!observation || !opening || observation.openingContext?.consumer !== opening.consumerId ||
      observation.seekId !== opening.seekId || !observation.isCurrent()) return;
    if (!this.openingObservationFor(opening)) (this.#observedOpenings ??= new WeakMap()).set(opening, observation);
  }

  openingObservationFor(opening) {
    const observation = this.#observedOpenings?.get(opening);
    return observation?.seekId === opening.seekId && observation?.isDemandCurrent() ? observation : undefined;
  }

  /**
   * Learn from the browser's presented-frame measurement for a seek
   * of theirs. The saved source and link readings are the ones available at
   * selection time, before the full track plan existed.
   *
   * @param {{ consumerId: string, seekId: string, waitId: string, wait: number, elapsedMs: number,
   *   stages?: { totalMs: number, transportMs: number, planMs: number, prepareMs: number,
   *     prebufferMs: number, presentationMs: number } | null }} params
   * @returns {void}
   */
  noteFirstFrameObservation({ consumerId, seekId, waitId, wait, elapsedMs, stages = null }) {
    const viewer = this.#host.viewers.get(consumerId);
    if (!viewer) return;
    this.#host.viewerPlaybackState.noteFirstFrame({ viewer, seekId, waitId, wait, elapsedMs, stages,
      record: observation => this.#host.noteFirstFrame?.({ ...observation, stages }) });
  }

  #currentViewerToken(consumerId, viewerToken) {
    return viewerToken && this.#host.viewers.get(consumerId) === viewerToken ? viewerToken : null;
  }

  #preparedOutputBytes(sourceKey, fileIndex) {
    const outputs = this.#host.outputs;
    const segmentStore = this.#host.segmentStore;
    if (!outputs?.values || !segmentStore?.sizesOf) return null;
    let bytes = 0;
    const seen = new Set();
    const liveOutputs = [...outputs.values()];
    const keys = new Set([
      ...liveOutputs.map(output => output.outputKey),
      ...(segmentStore.addresses?.() ?? [])
    ].filter(key => typeof key === "string" && key.length > 0));
    for (const outputKey of keys) {
      const output = liveOutputs.find(candidate => candidate.outputKey === outputKey);
      const spec = output ? null : OutputSpec.fromKey(outputKey);
      const matchesFile = output
        ? output.file?.sourceKey === sourceKey && output.file?.fileIndex === fileIndex
        : spec?.sourceKey === sourceKey &&
          (spec.video?.fileIndex === fileIndex || spec.audio?.fileIndex === fileIndex);
      if (!matchesFile || seen.has(outputKey)) continue;
      seen.add(outputKey);
      for (const size of segmentStore.sizesOf(outputKey).values()) {
        if (Number.isFinite(size) && size > 0) bytes += size;
      }
    }
    return bytes;
  }

  /**
   * Open an output of a file for this viewer and put them on it.
   *
   * Which output answers is the encoding component's decision
   * (`encode/OutputOpening.js`), made without knowing who asked. What is this
   * operation's is the requester: they are registered on the output with the
   * sound they chose, where their own record says they are.
   *
   * A START PLACES NOBODY. The place is the viewer's adopted seek or the report
   * after it, read when this begins, to open the output for it, and again when
   * the output is taken for them: a seek adopted meanwhile is so followed.
   *
   * Throws with `error.code === "TRANSCODE_DISABLED"` when transcoding is
   * disabled on this proxy instance, and with `REQUEST_OBSOLETE` when the viewer
   * has no adopted seek in the file, before any output is opened.
   *
   * @param {object} request - What `OutputOpening.open` takes, plus the viewer.
   * @param {string} [request.consumerId] - Who asks. Empty for an output a
   *   picture opens on its own behalf (a quality step, a soundtrack), which
   *   places nobody on it.
   * @returns {Promise<import("../encode/output/EncodedOutput.js").EncodedOutput>}
   */
  async createOrGetSession({ consumerId = "", delivery, ...request }) {
    const allocation = delivery ? crypto.randomUUID() : undefined;
    const record = allocation ? (kind, phase, fields) => delivery.mark("B1", allocation, kind, phase, fields) : null;
    const position = delivery?.operation("B4.alloc", "position");
    record?.("allocation", "begin");
    let initialPosition;
    const opening = !request.audioOnly && this.#host.observeWait?.(request.sourceKey, "work", {
      boundary: "P6.v", resource: "picture-output", fileIndex: request.fileIndex, consumerId });
    const work = opening?.job ? opening : null;
    try {
      request.signal?.throwIfAborted();
      let known = consumerId ? this.#host.viewers.get(consumerId) : null;
      const requireSeek = () => {
        if (consumerId && !(known && seekIdIn(known, request))) throw obsoleteStart();
      };
      requireSeek();
      const requireViewing = () => {
        request.signal?.throwIfAborted();
        if (known && this.#host.viewers.get(consumerId) !== known) {
          throw new DOMException("The viewer left while the output was opening.", "AbortError");
        }
      };
      // The output is judged by what this viewer's link last measured. One that a picture opens on its own behalf is for
      // no viewer here, and says whose link it is judged by.
      const viewerLinkMbps = (known ? known.linkReading()?.linkMbps : request.viewerLinkMbps) ?? null;
      const startPositionSeconds = consumerId ? known.positionSeconds() ?? 0 : request.startPositionSeconds ?? 0;
      if (position) initialPosition = position("observe", { value: startPositionSeconds });
      // Whether they were already on the output this request lands on, read at
      // the moment they are put on it.
      let alreadyOn = false;
      let admitted = false;
      // The id this start has put among those their page addresses.
      let claimedId = null;
      // THE PLACE ON THIS MACHINE, AND THE VIEWER IN IT, in one synchronous call
      // the opening makes the moment it has the output (roadmap item 97, step 14).
      // Asked and placed together, so the next viewer to open anything is asked
      // with this one counted: two openings cannot both be told there is room
      // for one. On the output now for the second reason it always was: an output
      // nobody is on has every encoder on it stopped.
      const claim = consumerId
        ? (candidate) => {
            requireViewing();
            requireSeek();
            alreadyOn = this.#host.viewers.forOutput(candidate).has(consumerId);
            const answer = alreadyOn
              ? { admitted: true, reason: "already watching it", speedX: null }
              : this.#host.admitsWatching(candidate);
            if (answer.admitted) {
              admitted = true;
              known = this.#host.viewers.of(candidate, consumerId);
              // Before the start is answered, so the page has the id when the answer comes.
              this.#host.viewers.addresses(candidate, consumerId);
              claimedId = candidate.id;
              if (!alreadyOn) this.#sayPlaced(known, candidate);
            }
            return answer;
          }
        : null;
      try {
        const { output, existed, audio, verdict } = await this.#host.opening.open({
          ...request,
          startPositionSeconds,
          viewerLinkMbps,
          ...(delivery ? { delivery } : {}),
          claim
        });
        work?.bindOutput(output.id);
        work?.write("job", { process: "P6.v", resource: "picture-output", phase: "cache", cache: existed ? "hit" : "miss" });
        requireViewing();
        if (consumerId) {
          const joined = existed && !alreadyOn;
          // What THIS viewer wants of the sound, which an output they are joining
          // knows nothing about: they may have chosen another language, and their
          // browser may need a track re-encoded that the first viewer's could
          // decode as it stands.
          const viewer = this.#host.viewers.of(output, consumerId);
          // Another start of theirs that claimed this output may have ended without an answer since this one claimed it.
          this.#host.viewers.addresses(output, consumerId, true);
          this.#host.chooseAudioTrack(output, consumerId, audio);
          if (admitted) {
            const seconds = viewer.positionSeconds() ?? 0;
            if (position) {
              // The request keeps its accepted seek, even if the viewer's
              // current placement changed while the output was opening.
              const adopted = viewer.seek?.id ?? null;
              const changed = delivery.scope.seekId !== adopted;
              const scope = { ...delivery.scope, seekId: adopted };
              const adoption = delivery.operation("B4.alloc", "allocation-seek")("observe", { scope,
                ...(changed ? { reason: "seek-changed" } : {}),
                ...(initialPosition ? { predecessor: deliveryRef(initialPosition) } : {}) });
              delivery.operation("B4.alloc", "position")("observe", { scope, value: seconds,
                ...(adoption ? { predecessor: deliveryRef(adoption) } : { reason: "missing-predecessor" }) });
            }
            this.#openSoundtrackWith(output, consumerId, seconds);
          }
          // The picture as their page sees it bounds the height made for them (roadmap
          // item 98). A size their page has stated in its store is the newer one.
          if (!viewer.visiblePicture) viewer.noteVisiblePicture(request.visiblePicture);
          // On what their output was judged. Recorded where the output is opened
          // for them; a step opened on their behalf is recorded by `Renditions`.
          this.#host.noteServingVerdict(consumerId, verdict ? { ...verdict, outputKey: output.outputKey } : null);
          // Reuse said nothing at all once, so an output serving two viewers looked
          // exactly like one serving a single viewer — and the whole question its
          // key exists to answer is which of the two happened.
          if (joined) {
            logger.info(
              `transcode ${output.id} joined by ${escapeLogLine(consumerId)} ` +
              `(${this.#host.viewers.forOutput(output).size} viewer(s)) key=${output.outputKey}`
            );
          }
        }
        this.#host.outputs.touch(output);
        if (!existed) {
          // Where the first encoder goes is the plan's, from where the viewers stand.
          this.#host.planEncodersSoon();
        }
        // Return the allocated session before a keyframe-based output writes its
        // first playlist. The browser can then poll this session's live playback
        // forecast while the source, proxy and client-link work is still underway;
        // otherwise this request hides all revised estimates until the first
        // segment is already ready. The playlist route and the viewer's existing
        // wait loop handle output that is still being prepared, and the progress
        // route reports a terminal encoder failure.
        work?.end();
        if (record) {
          const kind = !existed ? "output-new" : alreadyOn ? "output-reused" : "output-joined";
          const matchesSource = admitted && known?.source?.sourceKey === output.file.sourceKey &&
            known.source.selectedFileIndex === output.file.fileIndex;
          const audioState = (matchesSource && this.#host.renditions.observedAudioState?.(output, consumerId)) || "unknown";
          record(kind, "end", { output: deliveryOutput(output), outcome: "success", audioState,
            ...(audioState === "unknown" ? { reason: "audio-unknown" } : {}) });
        }
        return output;
      } catch (error) {
        if (claimedId !== null) this.#host.viewers.startUnanswered(claimedId, consumerId);
        throw error;
      }
    } catch (error) {
      if (record) {
        const cancelled = request.signal?.aborted || error?.name === "AbortError";
        const refused = error?.code === REQUEST_OBSOLETE || [OUTPUT_NO_CAPACITY, OUTPUT_UNAVAILABLE].includes(error?.code);
        const disposition = cancelled ? deliveryOutcome("cancelled", "aborted") :
          refused ? deliveryOutcome("refused", "refused") : deliveryOutcome("failed", "failed");
        record("allocation", cancelled ? "discard" : "end", disposition);
        position?.("discard", disposition);
      }
      work?.end(error?.code === REQUEST_OBSOLETE ? "superseded" : error?.name === "AbortError" ? "cancelled" : "failed");
      throw error;
    }
  }

  /** A start has put the viewer on the output, where their own record says they are. */
  #sayPlaced(viewer, output) {
    const consumer = JSON.stringify(viewer.id).slice(1, -1);
    logger.info(`viewer ${consumer} placed on ${output.id} at ${secondsText(viewer.positionSeconds() ?? 0)}s`);
  }

  /**
   * Open the soundtrack output this viewer is given, in step with the session's
   * open and without the answer waiting for it. A failure is logged and leaves
   * the audio-file path to open the output when the player asks, as before.
   *
   * @param {object} output - The picture's output.
   * @param {string} consumerId
   * @param {number} positionSeconds - Where the viewer is placed on the soundtrack.
   */
  #openSoundtrackWith(output, consumerId, positionSeconds) {
    const renditions = this.#host.renditions;
    const consumer = JSON.stringify(String(consumerId)).slice(1, -1);
    if (!renditions?.servesAudioSeparately?.(output)) {
      logger.warn(
        `transcode ${output.id} soundtrack not opened with the session for ${consumer}: the picture carries its own audio`
      );
      return;
    }
    const { trackIndex } = renditions.soundtrackOf(output, consumerId);
    const notOpened = reason => logger.warn(
      `transcode ${output.id} soundtrack ${trackIndex} not opened with the session for ${consumer}: ${reason}`
    );
    renditions.openSoundtrack(output, consumerId, positionSeconds).then(
      opened => { if (!opened) notOpened("the track cannot be served to this viewer"); },
      error => notOpened(error instanceof Error ? error.message : String(error))
    );
  }

  /**
   * Ask the viewer layer to place this viewer at their initial position.
   *
   * Encoding asks for this when a request for any file of an output is the
   * first sign of the person behind it. The operation takes the viewer's name
   * and position; the viewer layer owns the record and its idempotency rule.
   *
   * @param {object} output
   * @param {string} consumerId
   * @param {number} positionSeconds
   * @returns {boolean} Whether the viewer layer placed the viewer.
   */
  placeViewerOn(output, consumerId, positionSeconds) {
    if (!output || !consumerId) {
      return false;
    }
    const placed = this.#host.placeViewerOn(output, consumerId, positionSeconds) === true;
    if (placed) this.#host.planEncodersSoon();
    return placed;
  }

  /**
   * The viewer's page has seeked, as its store says it: the viewer is on that file, at the place of the seek or, when
   * the report beside it names the seek, where that report says the picture has got to since.
   *
   * A SEEK DOES ONE THING: it puts the viewer where they now are. What follows from the move happens by itself: the
   * priority map is built from where the viewers are, and the orchestrators read the map. No held request is ended or
   * woken: the page cancels its own.
   *
   * The source need not be registered yet, and the viewer need not have an output. Synchronous, so nothing of the page
   * is read between the move and the answer. It throws only before the viewer has the new seek.
   *
   * @param {string} viewerId
   * @param {object} change - Facts of the viewer's store, checked against the contract where they came in.
   * @param {{ sourceKey: string, fileIndex: number }} change.file
   * @param {{ id: string, positionSeconds: number }} change.seek
   * @param {boolean} [change.paused] - Undefined when the page has not said it.
   * @param {{ seekId: string, positionSeconds: number }} [change.report]
   * @param {number} [arrivedAt] - When the message that brought the seek arrived, wall clock ms.
   * @returns {{ adopted: true }}
   */
  adoptSeek(viewerId, { file, seek, paused, report }, arrivedAt = Date.now()) {
    const { outputs, viewerPlaybackState, viewers } = this.#host;
    const { sourceKey, fileIndex } = file;
    const isReported = report?.seekId === seek.id;
    const positionSeconds = isReported ? report.positionSeconds : seek.positionSeconds;
    // The pause is of the time before the first report of this seek, which says the phase itself. A page that has not
    // said it leaves the phase as it is: a viewer new here waits.
    const phase = isReported || paused === undefined ? {} : { wantsToPlay: !paused };
    const before = viewers.present(viewerId);
    // A move begun in the file before is ended while the viewer is still in that file: its output is left and its
    // lines are closed.
    if (before.sameHeightSwitch &&
      (before.source?.sourceKey !== sourceKey || before.source.selectedFileIndex !== fileIndex)) {
      this.#host.renditions.cancelSameHeightSwitch(viewerId, "the viewer opened another file");
    }
    const viewer = viewers.selectsFile(viewerId, sourceKey, fileIndex, Date.now(), { positionSeconds, ...phase });
    viewer.seek = { id: seek.id, answeredAt: Date.now() };
    this.#host.onSeekAdopted?.();
    viewer.assignments.forgetGiven();
    const watched = [...viewer.outputs].map(id => outputs.get(id)).filter(Boolean);
    for (const output of watched) outputs.touch(output);
    const waitId = actionIdOf(file, seek.id);
    const isWaitKnown = viewerPlaybackState.takeOverWait(viewer, { sourceKey, fileIndex, seekId: seek.id, waitId });
    const shown = watched.find(output => output.file?.sourceKey === sourceKey && output.file.fileIndex === fileIndex);
    if (shown && !isWaitKnown) this.#beginSeekWait(shown.file, viewer, seek.id, waitId);
    this.#host.planEncodersSoon();
    logger.info(`[viewing] seek adopted id=${seek.id} position=${secondsText(positionSeconds)} ` +
      `from=${isReported ? "report" : "seek"} viewer=${JSON.stringify(viewerId).slice(1, -1)} ` +
      `outputs=${viewer.outputs.size} ms=${Math.max(0, Math.round(Date.now() - arrivedAt))}`);
    return { adopted: true };
  }

  /** The wait for the first frame after a seek of a viewer who has an output of the file, with what is known now. */
  #beginSeekWait(file, viewer, seekId, waitId) {
    const fileName = file.relativePath ?? file.name ?? "";
    const extension = typeof fileName === "string" ? fileName.split(".").at(-1)?.toLowerCase() ?? "" : "";
    const link = linkMeasurementOf(viewer);
    const features = {
      extension,
      fileLength: Number.isFinite(file.length) && file.length > 0 ? file.length : null,
      downloadSpeed: null,
      linkMbps: link.mbps,
      linkSampleAgeMs: link.ageMs,
      preparedOutputBytes: this.#preparedOutputBytes(file.sourceKey, file.fileIndex),
      fileAvailable: null,
      headerRemaining: null,
      peers: null,
      videoOperation: null,
      audioOperation: null,
      videoSpeedX: null,
      audioSpeedX: null
    };
    // A seek is a new observation group even when the page has used its id
    // before; its source facts must not join observations from the prior wait.
    this.#host.viewerPlaybackState.deleteWait(viewer, waitId);
    this.#host.viewerPlaybackState.recordWaitSnapshot({ viewer, consumerId: viewer.id, seekId, sourceKey: file.sourceKey,
      fileIndex: file.fileIndex, waitId, features });
  }

  /**
   * Record that the output a request ADDRESSED answered it.
   *
   * The picture's own route names its output outright, so there is nothing to
   * choose; what is recorded is the answer, under the height that output is
   * named after (`variantHeightOf`). That is the same height under which the
   * step route answers with the picture itself, so the two addresses of one
   * height lead to one output and one record. An init is recorded as segment
   * −1. A soundtrack is not a height and records nothing: its repeat is not
   * kept, while the hold of a response still applies to it.
   *
   * @param {string} sessionId
   * @param {string} consumerId
   * @param {string} fileName
   * @param {string} [requestId] - The request's id on the data channel; empty for one that came without it.
   * @returns {void}
   */
  noteAnsweredDirectly(sessionId, consumerId, fileName, requestId = "") {
    const output = isOutputName(sessionId) ? this.#host.outputs.get(sessionId) : null;
    if (!output || !consumerId || !output.spec?.video) {
      return;
    }
    const segmentIndex = segmentAddressOf(output, fileName);
    if (segmentIndex === null) {
      return;
    }
    const height = this.#host.outputs.variantHeightOf(output);
    this.#host.noteGivenOutput(consumerId, pictureKeyOf(output.spec), height, segmentIndex, output.outputKey ?? "", requestId);
  }

  /**
   * A response from this output to this viewer has begun: the output is held
   * until the function returned is called, whatever seek comes meanwhile.
   * Safe to call more than once.
   *
   * @param {string} sessionId
   * @param {string} consumerId
   * @returns {() => void}
   */
  holdResponse(sessionId, consumerId) {
    const output = isOutputName(sessionId) ? this.#host.outputs.get(sessionId) : null;
    return this.#host.holdForResponse(consumerId, output?.outputKey ?? "");
  }

  /**
   * The same hold, named by an output's KEY: a piece served from what a gone
   * output left in the store has no live output to name it by.
   *
   * @param {string} outputKey
   * @param {string} consumerId
   * @returns {() => void}
   */
  holdResponseForKey(outputKey, consumerId) {
    return this.#host.holdForResponse(consumerId, outputKey ?? "");
  }

  /**
   * Where the viewer of this session is, in seconds.
   *
   * Exists so a refusal can name it. A line without the position cannot be
   * read afterwards: it does not say against what the request was refused,
   * which is exactly what the 2026-08-18 investigation lacked.
   *
   * Named per viewer: a line naming the furthest viewer of a shared session
   * would explain a refusal by somebody else's position.
   *
   * @param {string} sessionId
   * @param {string} [consumerId]
   * @returns {number} Zero when the session is gone or nothing has been reported.
   */
  viewerPositionOf(sessionId, consumerId = "") {
    const session = isOutputName(sessionId) ? this.#host.outputs.get(sessionId) : null;
    if (!session) {
      return 0;
    }
    return this.#host.viewerSecondsOn(session, consumerId);
  }

  /**
   * How far the material in front of this viewer has got.
   *
   * The answer names the seek the viewer had when the request came: it was calculated for that place, and the page
   * drops it when it has seeked since.
   *
   * @param {string} sessionId
   * @param {string} [consumerId]
   * @returns {Promise<object | null>}
   */
  async getSessionProgress(sessionId, consumerId = "", frameQuery = null, openingObservation = null) {
    if (!isOutputName(sessionId)) {
      return null;
    }
    const named = this.#host.outputs.get(sessionId);
    if (!named) {
      return null;
    }
    this.#host.outputs.touch(named);
    // Progress is asked about the stream on screen, which after a quality
    // change is another session. Touching the named one as well is what keeps
    // the family alive: only the ACTIVE variant gets segment requests, so
    // without this the base session would idle out from under its own variants.
    const session = this.#host.activeOutputFor({ base: named, consumerId, outputs: this.#host.outputs });
    this.#host.outputs.touch(session);
    const viewer = consumerId ? this.#host.viewers.get(consumerId) : null;
    const seekId = viewer?.seek?.id ?? null;
    const frameScope = this.frameScopeOf(consumerId, frameQuery);
    const stillOwnsProgress = () => this.#stillOwnsProgress(named, session, consumerId, viewer);
    // THE FORECAST IS READ ONLY WHILE THE VIEWER WAITS. One who plays, or has paused, is answered with the
    // cheap fields of this progress and no stream rate: nothing of theirs reads the forecast then, and what it
    // costs is the main thread's (torrent-tv/meta#539). A viewer the proxy does not hold has no phase.
    const waits = !viewer || viewer.forecastNeeded?.(seekId) !== false;
    // Observed output bitrate (Mbit/s) from recently completed segments. The
    // proxy uses it for the viewer-link budget and the readiness forecast.
    const outputMbps = waits ? await this.#host.quality.observedStreamMbps(session) : null;
    if (!stillOwnsProgress()) return null;
    const progress = this.#host.encodeRuns.progressOf(session);
    const playbackReadiness = waits
      ? await this.#forecastFor(session, named, consumerId, progress, outputMbps, viewer, stillOwnsProgress,
        seekId, openingObservation)
      : viewerNotWaiting(this.#subtitleStateOf(session, viewer).term);
    if (!stillOwnsProgress()) return null;
    if (!waits) {
      actionObservation(openingObservation, "readiness-observation")?.({ phase: "skipped",
        reason: "viewer-not-waiting", ...readinessReading(playbackReadiness) });
    }
    // A wait whose start stock does not fit the room is refused, not answered: the page moves the viewer to
    // another proxy. The proxy does not let the viewer go: the page may find no other proxy and keep waiting
    // here, which needs the viewer's output, its stock reserve and its run state (torrent-tv/meta#539).
    if (playbackReadiness?.reason === "cushion-exceeds-storage") {
      logger.info(`progress refused ${session.id} consumer=${escapeLogLine(consumerId)}: no-capacity, the start's stock does not ` +
        "fit the room; the viewer stays on the output until the page releases it");
      return noCapacityRefusal();
    }
    const advice = this.#viewingAdviceOf(named, session, consumerId);
    // The encoder owner may report a terminal failure while the statistics
    // are in flight. Read the required outputs' current state after the last
    // await and ownership checks, once for the verdict, error and frame scope.
    const pictureState = this.#host.encodeRuns.wireStateOf(session);
    const audio = this.#host.renditions.servesAudioSeparately(session)
      ? this.#host.renditions.playbackAudioOutputFor(session, consumerId) : null;
    const failed = pictureState === "failed" ? session :
      audio && this.#host.encodeRuns.wireStateOf(audio) === "failed" ? audio : null;
    const warmupTotalSeconds = this.#host.startupWaitMs / 1000;
    const warmupElapsedSeconds = Math.max(
      0,
      (Date.now() - (this.#host.outputs.startedAt(session) ?? Date.now())) / 1000
    );
    const isWarmupPhase = !failed && pictureState === "starting";
    const warmupPercent = isWarmupPhase
      ? Math.max(0, Math.min(100, (warmupElapsedSeconds / warmupTotalSeconds) * 100))
      : null;
    const warmupRemainingSeconds = isWarmupPhase
      ? Math.max(0, warmupTotalSeconds - warmupElapsedSeconds)
      : null;
    const frameForecast = this.frameForecastFor(frameScope, { sourceKey: session.file.sourceKey,
      fileIndex: session.file.fileIndex, phase: "active", reason: activeFrameReason(playbackReadiness, failed) });
    return {
      ...(frameForecast ? { frameForecast } : {}),
      // The id the caller asked about, not the variant it was answered from —
      // the browser tracks its sessions by the id it was given.
      sessionId: named.id,
      seekId,
      state: failed ? "failed" : pictureState,
      // The smallest buffer at which no interruption reaches the viewer, from
      // THIS file's own recent interruptions: one whole segment — the one being
      // played — plus the worst wait that can arrive before the buffer refills.
      // On the field torrent that is 7-9 s where the browser waits for a
      // hand-chosen 25, which is sixteen seconds of staring at a spinner that
      // nothing had shown to be necessary. Null until the reader has seen two
      // interruptions; the browser keeps its own figure until then.
      minimumBufferSeconds: advice.minimumBufferSeconds,
      processedSeconds: progress.processedSeconds,
      // Bytes this session's own reads have received from the swarm.
      //
      // The second proof that a session is alive, and the only one available
      // before its first frame exists: `processedSeconds` cannot move until the
      // decoder has a frame, so on a cold start it stands at the start position
      // for as long as the first piece takes to arrive. Field 2026-09-03 — one
      // piece took 46.3 s while the swarm delivered 55.9 MB across the torrent,
      // `processedSeconds` frozen at 171.3 throughout, and the browser declared
      // the proxy dead 0.4 s before the piece landed.
      //
      // Counted per SESSION and not per torrent, deliberately: in that same
      // episode the torrent received 55.9 MB while the picture's own reads
      // received 4.5 MB of it, so a torrent-wide figure would have called a
      // starved session healthy.
      inputBytes: this.#host.encodeRuns.inputBytesOf(session),
      startPositionSeconds: progress.startPositionSeconds ?? 0,
      totalSeconds: progress.totalSeconds,
      percent: progress.percent,
      remainingSeconds: progress.remainingSeconds,
      warmupPercent,
      warmupRemainingSeconds,
      // Segment length, so the browser can show progress toward the FIRST
      // segment (the only thing it waits for before playback starts) instead
      // of a percentage of the whole-file transcode.
      segmentDurationSec: this.#host.segmentDurationSec,
      outputMbps,
      playbackReadiness,
      // The height the viewer is WATCHING right now, which is what the menu
      // has to say next to "Auto". When the video is re-encoded that is the
      // rung the proxy has settled on — it steps down when the host cannot keep
      // up or the link cannot carry the stream. When the video is COPIED it is
      // the source's own height, and reporting zero there was simply wrong:
      // most sessions copy the video, so the menu read a bare "Auto" almost
      // always, which is exactly the question it was supposed to answer.
      currentHeight: session.spec.transcodesVideo
        ? (session.output.encodeHeight ?? session.file.height ?? 0)
        : (session.file.height ?? 0),
      // The rungs still worth offering, as they stand NOW. The list the browser
      // was given when the file opened came from the startup benchmarks; this
      // one is corrected by what the encoder has since been seen to do with
      // this very source, so a rung that turns out to be beyond the host
      // disappears from the menu instead of being discovered by switching to it.
      offeredHeights: this.#host.qualityOffer.offeredHeights(session),
      // The variant this proxy would rather serve, or 0 when it is content.
      //
      // A REQUEST, not an instruction — this side cannot move a player between
      // variants and must not pretend to. The browser honours it only in
      // automatic mode: a height the viewer picked by hand is theirs, and the
      // rule that automatic quality changes belong to automatic mode alone is
      // enforced where the viewer's choice actually lives.
      //
      // This is what replaced rewriting the picture's size underneath a running
      // session. Every height is published in the master with its own init, so
      // asking the player to move is the only form of the act that a decoder
      // can follow.
      requestedHeight: advice.requestedHeight,
      // Whether that request is URGENT: this viewer's buffer would run dry
      // before anything else could arrive, so their page switches as soon as
      // the rung is ready instead of waiting for a cushion (roadmap item 98).
      requestedUrgent: advice.requestedUrgent,
      // On what the output this viewer is given was judged against THEIR link:
      // `fits` (confirmed), `estimated to fit` (admitted by an average, not
      // confirmed), or `no measurement`. The page says which, so an estimate
      // is never presented as a guarantee.
      servingVerdict: advice.servingVerdict,
      updatedAt: progress.updatedAt,
      error: this.#host.encodeRuns.failureOf(failed ?? session)
    };
  }

  #stillOwnsProgress(named, session, consumerId, viewer) {
    if (this.#host.outputs.get(named.id) !== named || this.#host.outputs.get(session.id) !== session) return false;
    if (!viewer) return !consumerId || !this.#host.viewers.get(consumerId);
    return this.#host.viewers.get(consumerId) === viewer &&
      (!(viewer.outputs instanceof Set) || viewer.outputs.has(named.id)) &&
      this.#host.activeOutputFor({ base: named, consumerId, outputs: this.#host.outputs }) === session;
  }

  /**
   * The four values the page is advised of: what a progress answer states of the quality the proxy asks for, the
   * cushion and the verdict on the viewer's link. Read in one place for the answer and for the fact `advice`, so the
   * two cannot differ.
   *
   * @param {object} named - The output the page addressed.
   * @param {object} session - The output on the viewer's screen.
   * @param {string} consumerId
   * @returns {{ requestedHeight: number, requestedUrgent: boolean, minimumBufferSeconds: number | null,
   *   servingVerdict: object | null }}
   */
  #viewingAdviceOf(named, session, consumerId) {
    return {
      requestedHeight: this.#host.quality.standingAskFor(named, consumerId),
      requestedUrgent: this.#host.quality.standingAskIsUrgent(named, consumerId),
      minimumBufferSeconds: this.#host.minimumBufferSecondsFor(session, consumerId),
      servingVerdict: this.#host.servingVerdictOf(consumerId)
    };
  }

  /**
   * State the advice for this session in the viewer's store. Called after each judgement of the viewer's report
   * (an event, not a timer); the store says whether it differs from what it had.
   *
   * @param {string} sessionId - The output the page addressed.
   * @param {string} consumerId
   */
  tellViewingAdvice(sessionId, consumerId) {
    if (!this.#host.advise) return;
    const named = this.#host.outputs.get(sessionId);
    if (!named || !this.#host.viewers.get(consumerId)) return;
    const session = this.#host.activeOutputFor({ base: named, consumerId, outputs: this.#host.outputs });
    const { requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict } =
      this.#viewingAdviceOf(named, session, consumerId);
    // What the proxy does not have is left out, and of the verdict only its word is said.
    const isNew = this.#host.advise(consumerId, {
      sessionId: named.id,
      requestedHeight,
      requestedUrgent,
      ...(minimumBufferSeconds === null ? {} : { minimumBufferSeconds }),
      ...(servingVerdict === null ? {} : { servingVerdict: { verdict: servingVerdict.verdict } })
    });
    if (!isNew) return;
    logger.info(`viewing advice ${named.id} consumer=${escapeLogLine(consumerId)}: requested ${requestedHeight}p ` +
      `urgent=${requestedUrgent}, cushion ${minimumBufferSeconds ?? "none"}s, ` +
      `verdict ${servingVerdict?.verdict ?? "none"}`);
  }

  /**
   * The sessions this viewer's page addresses that are live, in one order, so that equal sets are equal values.
   *
   * @param {string} viewerId
   * @returns {string[]}
   */
  sessionsOf(viewerId) {
    const viewer = this.#host.viewers.get(viewerId);
    return viewer ? [...viewer.addressed.keys()].filter((id) => this.#host.outputs.get(id)).sort() : [];
  }

  /**
   * The subtitle this viewer chose inside THIS file. A subtitle FILE beside it is named by its own index and is
   * fetched whole by the page before it is chosen, so it never matches here.
   */
  #chosenSubtitleOf(session, viewer) {
    return viewer?.subtitle?.sourceKey === session.file.sourceKey &&
      viewer.subtitle.fileIndex === session.file.fileIndex ? viewer.subtitle : null;
  }

  /**
   * The term an answer states for the chosen subtitle, with the read and the work it was made from.
   *
   * @param {object} session
   * @param {object | null} viewer
   * @param {{ source?: object | null, now?: number, actionId?: string | null }} [forecast] - What a forecast's answer
   *   has: the file's statistics (undefined when it has none) and the moment its delay counts from. Left out by an
   *   answer without a forecast.
   * @returns {{ term: object | null, read: object | null, work: object | null }}
   */
  #subtitleStateOf(session, viewer, { source, now, actionId } = { source: null, now: Date.now(), actionId: null }) {
    const subtitle = this.#chosenSubtitleOf(session, viewer);
    const ready = !subtitle || this.#host.subtitleReadyFor?.(viewer) !== false;
    const read = ready ? null : this.#host.subtitleReadOf?.(viewer) ?? null;
    const work = read ? this.#host.subtitleCueWorkOf?.(read, actionId) ?? null : null;
    return { term: this.#host.playbackReadiness.subtitleTerm(subtitle, { ready, read, work, source, now }), read, work };
  }

  /**
   * What a waiting viewer's chosen subtitle waits for, said when its step, its unknown fact or the measurement that
   * prices it changes, and once more when it is read or refused. Another choice or another action is another wait, and
   * the one before it ends unsaid. Only an answer with a forecast is said: the others read no arrival, so each of them
   * between two forecasts would be said as a change.
   */
  #saySubtitleWait(session, viewer, actionId, { term, read, work }) {
    if (!viewer) return;
    if (!term) {
      this.#subtitleWaits.delete(viewer);
      return;
    }
    const of = JSON.stringify([session.file.sourceKey, term.fileIndex, term.trackIndex, actionId]);
    const last = this.#subtitleWaits.get(viewer);
    const wait = last?.of === of ? last : null;
    const secondsOf = seconds => seconds === null ? "unknown" : seconds.toFixed(3);
    const prefix = `subtitle prerequisite ${session.id} consumer=${escapeLogLine(viewer.id)} track=${term.fileIndex}:${term.trackIndex}:`;
    if (term.ready) {
      this.#subtitleWaits.delete(viewer);
      if (wait) logger.info(`${prefix} met after ${Math.round(performance.now() - wait.foundAt)}ms, ` +
        `first stated finish ${secondsOf(wait.firstFinish)}`);
      return;
    }
    const step = read?.step ?? "not-started";
    const said = JSON.stringify([step, term.unknown, work?.record.service?.capture.id ?? null]);
    if (wait?.said !== said) {
      logger.info(`${prefix} step=${step} packets=${work?.record.remainingWork.amount ?? "?"} ` +
        `finish=${secondsOf(term.finishSeconds)} unknown=${term.unknown ?? "none"}`);
    }
    this.#subtitleWaits.set(viewer, { of, said, foundAt: wait?.foundAt ?? performance.now(),
      firstFinish: wait?.firstFinish ?? term.finishSeconds });
  }

  /**
   * The start forecast of this viewer's output and action, one run at a time: a request that finds a run is told to
   * wait, with no statistics read and nothing measured; one that finds none begins a run. A run's result is kept
   * while it is true (`#playbackReadinessFor`). `session` is the output on screen, `named` the output the request
   * named: the address the page asks by, which a quality move leaves on the picture (`Renditions.js`, "THE ADDRESS
   * DOES NOT CHANGE").
   */
  async #forecastFor(session, named, consumerId, progress, outputMbps, viewer, stillOwnsProgress, seekId, openingObservation) {
    const state = this.#host.viewerPlaybackState;
    const begun = state.beginForecast(viewer, session, seekId);
    const observe = actionObservation(openingObservation, "readiness-observation");
    const prediction = proxyPredictionOf(openingObservation, seekId);
    const resultOf = run => openingAlias(openingObservation.openingTrace, run);
    if (begun.replaced) this.#sayRunDropped(session, consumerId, begun.replaced, "the action changed");
    if (begun.running) {
      if (begun.running.told === 1) {
        logger.info(`forecast run ${session.id} consumer=${escapeLogLine(consumerId)}: running for ` +
          `${Math.round(performance.now() - begun.running.beganAt)}ms; a progress request that arrives meanwhile ` +
          'is answered "forecast-running" and starts no run');
      }
      this.#host.observeWait?.(session.file.sourceKey, "process", { process: "P14", phase: "event",
        sessionId: session.id, consumerId, at: performance.now(), outcome: "forecast-running" });
      const reply = forecastRunning(this.#subtitleStateOf(session, viewer).term);
      observe?.({ phase: "running", result: resultOf(begun.running), reason: "forecast-running", ...readinessReading(reply) });
      if (prediction) referencePrediction(prediction, "running", resultOf(begun.running));
      return reply;
    }
    try {
      const reply = await this.#playbackReadinessFor(session, named, consumerId, progress, outputMbps, viewer,
        stillOwnsProgress, begun.run, openingObservation, observe, resultOf, prediction);
      if (!reply) observe?.({ phase: "stale", result: resultOf(begun.run) });
      return reply;
    } catch (error) {
      observe?.({ phase: "failed", result: resultOf(begun.run) });
      throw error;
    } finally {
      this.#sayRunEnded(session, consumerId, state.endForecast(viewer, session, begun.run));
    }
  }

  /** The end of a run that told requests to wait, said once. */
  #sayRunEnded(session, consumerId, ended) {
    if (!ended?.told) return;
    logger.info(`forecast run ${session.id} consumer=${escapeLogLine(consumerId)}: ended after ${Math.round(ended.durationMs)}ms; ` +
      `${ended.told} progress request(s) were told to wait while it ran`);
  }

  /** The end of the service of a kept result that answered requests, said once with its cause. */
  #sayKeptEnded(session, consumerId, ended, cause) {
    logger.info(`forecast kept ${session.id} consumer=${escapeLogLine(consumerId)}: ended after ${Math.round(ended.lifeMs)}ms and ` +
      `${ended.served} request(s) answered from it; ${cause}`);
  }

  /** The end of a run that told requests to wait and ends with no result of its own, said once with its cause. */
  #sayRunDropped(session, consumerId, dropped, cause) {
    logger.info(`forecast run ${session.id} consumer=${escapeLogLine(consumerId)}: dropped after ${Math.round(dropped.durationMs)}ms; ` +
      `${dropped.told} progress request(s) were told to wait while it ran; ${cause}`);
  }

  /** What ends with a viewer's or an output's state, said once each: the runs that told requests to wait and the kept results that served. */
  #sayEndings(scope, cause) {
    const state = this.#host.viewerPlaybackState;
    for (const { viewer, output, served, lifeMs } of state.servicesEnding(scope)) {
      this.#sayKeptEnded(output, viewer.id, { served, lifeMs }, cause);
    }
    for (const { viewer, output, ...dropped } of state.runsEnding(scope)) {
      this.#sayRunDropped(output, viewer.id, dropped, cause);
    }
  }

  async #playbackReadinessFor(session, named, consumerId, progress, outputMbps, viewer, stillOwnsProgress, run, openingObservation, observe, resultOf, prediction) {
    if (!stillOwnsProgress()) return null;
    const waitStartedAt = performance.now();
    const waitFields = { process: "P14", sessionId: session.id, consumerId };
    this.#host.observeWait?.(session.file.sourceKey, "process", { ...waitFields, phase: "begin", at: waitStartedAt });
    let waitOutcome = "error";
    try {
    const now = Date.now();
    // WHERE AN ANSWER'S TIME GOES, said with each answer. On Home Assistant a
    // held viewer's answer took 11.2 s while its forecast took 0.1-0.4 s and
    // the answer crossed the connection in 21 ms (r50, torrent-tv/meta#178).
    const parts = { enteredAt: performance.now(), statsMs: 0, workerForecastMs: 0, qualityMs: 0 };
    // WHAT THE PAGE STATES IS READ BY THE ADDRESS IT ASKS BY. After a quality move the page keeps the picture's
    // address and reports under it, while the output on screen is the move's target: its capture, its appends and
    // its request paths name the address, the producer facts (runs, readings, segments, storage) the output.
    const address = named.id;
    const addressField = address === session.id ? "" : ` address=${address}`;
    const viewerReading = viewer?.linkReading() ?? null;
    // Read here with the rest the reports gave, so a report that arrives during the run is the next run's.
    const linkTransfers = viewer?.linkTransfers() ?? [];
    // The action is the seek the request came with; an id is compared for equality only.
    const { seekId } = run;
    const actionIsCurrent = () => seekId === null || this.#host.viewers.get(consumerId)?.seek?.id === seekId;
    const actionId = actionIdOf(session.file, seekId);
    const measurement = viewer
      ? this.#host.viewerPlaybackState.rateState(viewer, session, this.#host.playbackReadiness, this.#host.lookaheadSeconds)
      : { link: new this.#host.playbackReadiness.RateTrend(this.#host.lookaheadSeconds), sources: new Map(), cuts: [] };
    const existingLinkCaptures = measurement.link.captureSnapshot();
    if (viewer && (viewerReading?.linkCapture?.validity !== "valid" || existingLinkCaptures.some(capture =>
      !capture || capture.clockEpoch !== viewerReading.linkCapture.clockEpoch))) {
      this.#host.viewerPlaybackState.forgetLinkReadings(measurement, this.#host.playbackReadiness,
        this.#host.lookaheadSeconds);
    }
    const linkAt = Number(viewerReading?.linkSampleMeasuredAt);
    if (viewerReading?.linkCapture?.validity === "valid" && Number.isFinite(viewerReading?.linkSampleMbps) &&
        viewerReading.linkSampleMbps > 0 && Number.isFinite(linkAt)) {
      this.#host.viewerPlaybackState.addLinkReading(measurement, linkAt, viewerReading.linkSampleMbps,
        viewerReading.linkCapture);
    }
    const rawBufferCapture = viewerReading?.bufferCapture ?? unknownCapture("browser", actionId, seekId,
      "browser-buffer-capture-unavailable");
    const bufferCaptureValid = rawBufferCapture.validity === "valid" && rawBufferCapture.actionId === address &&
      rawBufferCapture.seekId === seekId;
    // The report this forecast reads is a cut of the page's history and the proxy's (torrent-tv/meta#263).
    if (bufferCaptureValid) {
      this.#host.viewerPlaybackState.noteReport(measurement, { clockEpoch: rawBufferCapture.clockEpoch,
        sentAt: rawBufferCapture.completedAt, receivedAt: viewerReading.bufferCaptureReceivedAt });
    }

    const outputs = [session];
    const requiresSeparateAudio = this.#host.renditions.servesAudioSeparately(session);
    const audioOutput = requiresSeparateAudio
      ? this.#host.renditions.playbackAudioOutputFor(session, consumerId)
      : null;
    if (audioOutput) {
      outputs.push(audioOutput);
    }

    const sourceMeasurements = new Map();
    const sourceForecasts = new Map();
    let primarySourceStats = null;
    let sourceReadFailed = false;
    const tracks = [];
    // How each track's readings divide by scope, said in the readiness line.
    const readingsByScope = new Map();
    // The offset the page stated for each track's clock, said in the readiness line.
    const playerOffsets = new Map();
    // The observations the completion's support is made from, as their owners hold them.
    const encoderReadings = new Map();
    const sourceReadings = new Map();
    for (const output of outputs) {
      if (!stillOwnsProgress() || !actionIsCurrent() || this.#host.outputs.get(output.id) !== output) return null;
      const trackProgress = output === session ? progress : this.#host.encodeRuns.progressOf(output);
      const trackRate = this.#trackRateReadings(output, now);
      readingsByScope.set(output.outputKey, trackRate?.readingsByScope ?? { summarized: 0, otherScope: 0, noScope: 0 });
      const trackRates = trackRate?.summary ?? null;
      const trackName = output === session ? "video" : "audio";
      // A piece lies on the page's clock at its own presentation time plus the
      // offset the page states for this track, or 0 while it states none: the
      // browser applies the shared init's edit itself.
      const statedOffset = bufferCaptureValid ? viewerReading?.timestampOffsets?.[trackName] : null;
      const playerOffset = Number.isFinite(statedOffset) ? statedOffset : null;
      playerOffsets.set(output.outputKey, playerOffset);
      const reportedPosition = bufferCaptureValid && Number.isFinite(viewerReading?.positionSeconds)
        ? viewerReading.positionSeconds : null;
      const inventory = this.#host.segmentStore.sizesOf(output.outputKey);
      const segments = this.#host.outputForecastGeometry.segmentsOf(output, inventory,
        Number.isFinite(reportedPosition) ? reportedPosition : this.#host.viewerSecondsOn(session, consumerId, now));
      const forecastGeometry = this.#host.outputForecastGeometry.get(output);
      const sourceIds = [];
      for (const fileIndex of new Set(sourceFileIndexesForOutput(output))) {
        const sourceId = `${output.file.sourceKey}:${fileIndex}`;
        sourceIds.push(sourceId);
        if (sourceMeasurements.has(sourceId)) {
          continue;
        }
        let stats = null;
        const statsAt = performance.now();
        try {
          stats = await this.#host.getSourceStats?.(output.file.sourceKey, fileIndex,
            { forecast: !sourceForecasts.has(output.file.sourceKey) }) ?? null;
        } catch {
          sourceReadFailed = true;
          stats = null;
        }
        if (!stillOwnsProgress() || !actionIsCurrent() || this.#host.outputs.get(output.id) !== output) return null;
        if (output === session && fileIndex === session.file.fileIndex) primarySourceStats = stats;
        parts.statsMs += performance.now() - statsAt;
        parts.workerForecastMs += Number(stats?.forecastMs) || 0;
        const sourceCapture = sourceCaptureOf(stats, actionId, seekId);
        if (!sourceForecasts.has(output.file.sourceKey)) sourceForecasts.set(output.file.sourceKey, stats?.downloadForecast ?? { ranges: [] });
        const sharedForecast = sourceForecasts.get(output.file.sourceKey);
        const capturedForecast = sourceCaptureOf({ sourceCapture: sharedForecast?.capture }, actionId, seekId);
        const forecastCapture = sharedForecast?.global === true && !Array.isArray(sharedForecast.ranges)
          ? { ...capturedForecast, validity: "unknown", unknownReason: "source-arrival-ranges-unavailable" }
          : capturedForecast;
        const downloadForecast = sourceCapture.validity !== "valid" || forecastCapture.validity !== "valid"
          ? { ranges: [] } : sharedForecast.global ? { measuredAt: sharedForecast.measuredAt,
          plannedBytes: sharedForecast.plannedBytes,
          ranges: !stats ? [] : sharedForecast.ranges.map(range => ({ ...range,
            start: Math.max(0, range.start - stats.fileOffset),
            end: Math.min(stats.fileLength, range.end - stats.fileOffset)
          })).filter(range => range.end > range.start) } : sharedForecast;
        const sourceFactsValid = sourceCapture.validity === "valid";
        const ownsSourceState = viewer && this.#host.viewerPlaybackState.owns(viewer, session, measurement);
        const sourceReadingsValid = sourceFactsValid && Number.isFinite(stats?.downloadSpeed) && stats.downloadSpeed >= 0;
        const existingSourceCaptures = ownsSourceState
          ? this.#host.viewerPlaybackState.sourceCaptureSnapshot(measurement, output.file.sourceKey) : null;
        const sourceEpochChanged = sourceReadingsValid && existingSourceCaptures &&
          [existingSourceCaptures.recent?.delivered, existingSourceCaptures.recent?.free,
            existingSourceCaptures.tail?.delivered, existingSourceCaptures.tail?.free].some(capture =>
            capture?.validity === "valid" && capture.clockEpoch !== sourceCapture.clockEpoch);
        if (ownsSourceState && (!sourceReadingsValid || sourceEpochChanged)) {
          this.#host.viewerPlaybackState.forgetSourceReadings(measurement, output.file.sourceKey);
        }
        const downloadRateReadings = ownsSourceState && sourceReadingsValid
          ? this.#host.viewerPlaybackState.sourceRateReadings(measurement, output.file.sourceKey, stats, now,
            this.#host.playbackReadiness, this.#host.lookaheadSeconds, sourceCapture) : null;
        const tailRateReadings = ownsSourceState && sourceReadingsValid
          ? this.#host.viewerPlaybackState.sourceTailRateReadings(measurement, output.file.sourceKey, now,
            this.#host.playbackReadiness) : null;
        const downloadRateSummaries = ownsSourceState && sourceReadingsValid
          ? this.#host.viewerPlaybackState.sourceRateSummaries(measurement, output.file.sourceKey) : null;
        if (ownsSourceState && sourceReadingsValid) {
          sourceReadings.set(output.file.sourceKey,
            this.#host.viewerPlaybackState.sourceReadings(measurement, output.file.sourceKey));
        }
        const rateCapture = ownsSourceState && sourceReadingsValid
          ? this.#host.viewerPlaybackState.sourceCaptureSnapshot(measurement, output.file.sourceKey) : null;
        sourceMeasurements.set(sourceId, {
          id: sourceId,
          serviceKey: output.file.sourceKey,
          complete: sourceFactsValid ? stats?.fileAvailable === true : null,
          hasDeliveringPeer: sourceFactsValid && Number.isSafeInteger(stats?.deliveringPeers) && stats.deliveringPeers >= 0
            ? stats.deliveringPeers > 0 : null,
          residence: sourceFactsValid ? stats?.residence : null,
          fileOffset: sourceFactsValid ? stats?.fileOffset : null,
          fileLength: sourceFactsValid ? stats?.fileLength : null,
          bytesPerMediaSecond: sourceFactsValid && Number.isFinite(stats?.fileLength) && stats.fileLength > 0 &&
            Number.isFinite(session.file.durationSeconds) && session.file.durationSeconds > 0
            ? stats.fileLength / session.file.durationSeconds : null,
          pieceLength: sourceFactsValid ? stats?.pieceLength : null,
          downloadRateReadings,
          tailRateReadings,
          downloadRateSummaries,
          capture: { ...sourceCapture, rateReadings: rateCapture ?? {
            validity: "unknown", unknownReason: "source-rate-capture-unavailable" },
          downloadForecast: forecastCapture },
          downloadForecast,
        });
      }

      const qualityAt = performance.now();
      const observedMbps = output === session
        ? outputMbps
        : await this.#host.quality.observedStreamMbps(output);
      if (!stillOwnsProgress() || !actionIsCurrent() || this.#host.outputs.get(output.id) !== output) return null;
      parts.qualityMs += performance.now() - qualityAt;
      const liveRuns = this.#host.encodeRuns.liveRunsOf?.(output) ?? [];
      const encoderCapture = encoderCaptureOf(trackRate?.captures, liveRuns, actionId, seekId);
      const encoderCaptureValid = encoderCapture.validity === "valid";
      const projectedRateCanSeedForecast = trackRate?.captures?.length > 0 &&
        trackRate.captures.every(capture => capture.provenance === "projected");
      encoderReadings.set(output.outputKey, encoderCaptureValid ? trackRate?.readings ?? [] : []);
      tracks.push({
        id: output.outputKey,
        clockOffsetSeconds: playerOffset ?? 0,
        clientRanges: bufferCaptureValid ? viewerReading?.bufferedRanges?.[output === session ? "video" : "audio"] ??
          viewerReading?.bufferedRanges?.media : null,
        // Browser-observed append and fragment-parse samples. The forecast
        // measures the page's processing of this track's fragments from its
        // fragment samples and the page's whole append report
        // (`browserAppends`): a muxed fragment appends to both buffers, so
        // this track's buffer alone does not hold all its appends.
        appendService: bufferCaptureValid && viewerReading?.appendSessionId === address && viewerReading?.appendService?.[trackName]
          ? { ...viewerReading.appendService[trackName], epoch: viewerReading.appendEpoch, snapshotAt: viewerReading.appendSnapshotAt,
            receivedAt: viewerReading.appendServiceReceivedAt }
          : null,
        fragmentService: bufferCaptureValid && viewerReading?.appendSessionId === address && viewerReading?.fragmentService?.[trackName]
          ? { ...viewerReading.fragmentService[trackName], epoch: viewerReading.appendEpoch, snapshotAt: viewerReading.appendSnapshotAt,
            receivedAt: viewerReading.appendServiceReceivedAt }
          : null,
        browserAppends: bufferCaptureValid && viewerReading?.appendSessionId === address &&
          viewerReading?.appendService ? viewerReading.appendService : null,
        sourceIds,
        processedSeconds: encoderCaptureValid ? trackProgress?.processedSeconds : null,
        processingRanges: encoderCaptureValid ? liveRuns.map(({ progress }) => ({
          start: progress.startPositionSeconds, end: progress.processedSeconds
        })) : [],
        // What a run's start costs this output, the runs it has and what
        // remains of each, and what its input says of admission and copy: the
        // forecast schedules each run from these (`startOfRun`). The runs are
        // built whatever the rate's capture: a run's opening and copy are facts
        // of the run, and a cold start, with the rate still a projection, is
        // when a run is opening.
        ...this.#runFactsOf(output, liveRuns, now),
        bitsPerMediaSecond: Number.isFinite(observedMbps) && observedMbps > 0 ? observedMbps * 1_000_000 :
          this.#host.initialOutputBitsPerMediaSecondOf?.(output) ?? 0,
        durationSeconds: output.timeline?.publishedStartOf(output.timeline.segmentCount) ?? session.file.durationSeconds,
        segmentCount: output.timeline?.segmentCount ?? segments.length,
        // A projection is explicitly not a measured capture, but remains the
        // numeric seed it was before capture provenance was carried here.
        // Other invalid measured captures stay out of the forecast.
        readings: encoderCaptureValid || projectedRateCanSeedForecast ? trackRates : [],
        // The encoders those readings ran beside: the forecast uses them as
        // measured only while the same set runs (a projected seed has none),
        // and the output's own price on a quiet machine otherwise
        // (`EncodeCost.costAtMostOf`, torrent-tv/meta#257, #574).
        readingScope: trackRate?.scope ?? null,
        processor: { costSecondsPerSecond: this.#host.encodeCost?.costAtMostOf(output.outputKey) ?? null },
        capture: encoderCapture,
        segments,
        tailSegments: forecastGeometry?.tailSegments ?? [],
        geometry: forecastGeometry?.geometry,
        readySegmentIndices: [...inventory.keys()],
        segmentSizesBytes: inventory
      });
    }

    if (!stillOwnsProgress() || !actionIsCurrent()) return null;

    const bufferedAheadSeconds = bufferCaptureValid ? Number(viewerReading?.bufferedAheadSec) : null;
    const positionSeconds = bufferCaptureValid && Number.isFinite(viewerReading?.positionSeconds)
      ? viewerReading.positionSeconds
      : this.#host.viewerSecondsOn(session, consumerId, now);
    // Both separately delivered tracks can run short independently. Use the
    // largest measured supply interruption across the tracks the viewer needs;
    // when a track has no interruption history yet, its actual next segment
    // duration is the observed floor for that track.
    const reserveSeconds = Math.max(...outputs.map((output, index) => {
      const measured = Number(this.#host.minimumBufferSecondsFor(output, consumerId, positionSeconds));
      if (Number.isFinite(measured) && measured > 0) {
        return measured;
      }
      const trackSegments = tracks[index]?.segments ?? [];
      const nextSegment = trackSegments.find((segment) =>
        segment.startSeconds <= positionSeconds && segment.endSeconds > positionSeconds
      ) ?? trackSegments.find((segment) => segment.startSeconds >= positionSeconds);
      const segmentSeconds = nextSegment
        ? nextSegment.endSeconds - nextSegment.startSeconds
        : Number(this.#host.segmentDurationSec);
      return Number.isFinite(segmentSeconds) && segmentSeconds > 0 ? segmentSeconds : 0;
    }));

    // The outputs as the page's paths are read: under the address the page asks by, a soundtrack's files at `a/<track>/`.
    const demandOutputs = outputs.map(output => ({
      sessionId: address,
      audioTrackIndex: output === session ? null : this.#host.renditions.soundtrackOf(session, consumerId).trackIndex,
      segmentFormat: output.segmentFormat
    }));
    const seekAnsweredAt = seekId !== null && viewer?.seek?.id === seekId ? viewer.seek.answeredAt : null;
    const input = {
      now,
      positionSeconds,
      durationSeconds: session.file.durationSeconds,
      bufferedAheadSeconds,
      bufferLimitSeconds: bufferCaptureValid ? viewerReading?.bufferLimitSeconds : null,
      reserveSeconds,
      lookaheadSeconds: this.#host.lookaheadSeconds,
      // Disk room remaining after stock reserved for other active outputs.
      sourceStorageBytes: this.#host.sourceStorageBytes?.(session.outputKey ?? session.id) ?? null,
      requiredAudio: requiresSeparateAudio,
      // The page's requests and the proxy's own facts of each output (torrent-tv/meta#259). The page's
      // report counts only with the capture it came in: one the forecast does not trust is none. The forecast
      // reads the report without the page's own `other` requests and the closed requests that size nothing
      // (`forecastReportOf`): what it does not read is not in its input, so it is not a mark of a kept result.
      requestDemand: {
        capture: rawBufferCapture,
        report: this.#host.playbackReadiness.forecastReportOf(
          bufferCaptureValid && viewerReading?.requestDemand ? viewerReading.requestDemand
            : { available: false, reason: "no-report" }, demandOutputs),
        receivedAtAgeMs: Number.isFinite(viewerReading?.requestDemandReceivedAt)
          ? Math.max(0, now - viewerReading.requestDemandReceivedAt) : 0,
        // How long ago this proxy answered the seek the request came with: the release of a stream the page stopped
        // for it (torrent-tv/meta#239). Null without a seek.
        seekAnsweredAgeMs: seekAnsweredAt === null ? null : Math.max(0, now - seekAnsweredAt),
        // The size of the latest progress answer this proxy wrote to the viewer: an open progress request is that large.
        controlAnswerBytes: { progress: viewer?.progressAnswerBytes() ?? null },
        outputs: demandOutputs.map((output, index) => ({
          ...output,
          initFacts: this.#initFactsOf(outputs[index]),
          // An output serving ffmpeg's own playlist file has a playlist of unknown size, never 0.
          playlistBytes: outputs[index].useSyntheticPlaylist === true ? Buffer.byteLength(outputs[index].playlistText ?? "") : null
        }))
      },
      sources: [...sourceMeasurements.values()],
      tracks,
      resources: this.#resourcesOf(tracks),
      linkReadings: viewerReading?.linkCapture?.validity === "valid" ? measurement.link.snapshot() : null,
      linkTransfers
    };
    const subtitle = this.#chosenSubtitleOf(session, viewer);
    // THE LAST RESULT, WHILE IT IS TRUE. This request has read the statistics and added its readings as every
    // request does; what it skips is the synchronous forecast, when the facts the last result took as given are
    // these and the wait it stated has not passed (`stored-forecast.js`).
    // The chosen subtitle is a fact the forecast is given beside its input: the result holds for the subtitle
    // (`withSubtitleReadiness`), so another choice is another result.
    const marksStartedAt = performance.now();
    const marks = { ...this.#host.playbackReadiness.forecastMarks(input),
      subtitles: subtitle ? { fileIndex: subtitle.fileIndex, trackIndex: subtitle.trackIndex } : null };
    const startedAt = performance.now();
    const marksMs = startedAt - marksStartedAt;
    const kept = this.#host.viewerPlaybackState.keptStillTrue(viewer, session, run, marks, startedAt,
      input.sourceStorageBytes);
    if (kept?.ended && !kept.said) {
      this.#sayKeptEnded(session, consumerId, kept, kept.ended === "marks" ? `a mark changed: ${kept.mark}`
        : kept.ended === "wait" ? "its stated wait passed" : "the action changed");
    }
    const served = kept?.answer ?? null;
    const capture = prediction?.isCurrent() && !served ? { at: performance.now(), schedule: null } : null;
    const predicted = served ?? (capture ? this.#host.playbackReadiness.predict(input,
      { limit: prediction.limit, predecessors: prediction.predecessors, receive: schedule => { capture.schedule = schedule; } })
      : this.#host.playbackReadiness.predict(input));
    const openingWork = this.#openingWorkOf(session, viewer, seekId, predicted, outputs, tracks, prediction);
    const startupSchedule = startupScheduleOf(prediction, openingWork);
    const startupOrigin = prediction ? performance.now() : undefined;
    const startupWork = this.#host.playbackReadiness.forecastOpeningWork(openingWork, startupSchedule);
    let predictMs = 0;
    if (served) {
      if (kept.served === 1) {
        logger.info(`forecast kept ${session.id} consumer=${escapeLogLine(consumerId)}: answered from the run of ` +
          `${Math.round(kept.ageMs)}ms ago (reason ${served.reason}, wait ${kept.remainingSeconds.toFixed(1)}s)`);
      }
    } else {
      if (consumerId && viewer && this.#host.viewers.get(consumerId) === viewer && Number.isFinite(predicted.cushionBytes)) {
        this.#host.notePlaybackStorageDemand?.(session.outputKey ?? session.id, consumerId, predicted.cushionBytes);
      }
      predictMs = performance.now() - startedAt;
      this.#host.noteForecast(predictMs, tracks.map(track => track.geometry?.reason ?? "none"));
      // The kept copy has none of the disk figures, which no answer carries (the three deleted below); the stock is
      // stored beside it, for the room to be compared with again, and is in no answer. The services the completion
      // rests on are this run's, not a later request's.
      const { cushionBytes, storageBytes, tail, firstRequiredServices, ...withoutDiskFigures } = predicted;
      this.#sayRunEnded(session, consumerId, this.#host.viewerPlaybackState.finishForecast(viewer, session, run,
        { marks, predicted: withoutDiskFigures, stockBytes: cushionBytes }));
    }
    logger.info(`readiness parts ${session.id} consumer=${escapeLogLine(consumerId)}${addressField}: source stats ${Math.round(parts.statsMs)}ms ` +
      `(the torrent thread's arrival forecast ${Math.round(parts.workerForecastMs)}ms), stream rate ${Math.round(parts.qualityMs)}ms, ` +
      `start forecast ${served ? "0ms (kept)" : `${Math.round(predictMs)}ms`}, marks ${Math.round(marksMs)}ms, in all ${Math.round(performance.now() - parts.enteredAt)}ms`);
    // The moment the answer's delays count from: a fresh one's is the start of its calculation, where `now` was taken,
    // a kept one's is this service, which its remaining wait was computed at.
    const stated = served ? { at: startedAt, now: Date.now() } : { at: parts.enteredAt, now };
    const subtitleState = this.#subtitleStateOf(session, viewer, { actionId, now: stated.now,
      source: sourceMeasurements.get(`${session.file.sourceKey}:${session.file.fileIndex}`) });
    if (prediction && actionIsCurrent() && stillOwnsProgress()) {
      const observedRun = served ? kept.resultRun : run;
      if (served) referencePrediction(prediction, "retained", resultOf(observedRun));
      else if (capture) publishContinuityPrediction(prediction, { result: resultOf(run), originAt: parts.enteredAt,
        captureAt: capture.at, predicted, hasSubtitle: Boolean(subtitle), schedule: capture.schedule });
      publishStartupPrediction(prediction, { run: observedRun, retained: Boolean(served), originAt: startupOrigin,
        result: startupWork, records: openingWork, schedules: startupSchedule });
    }
    this.#saySubtitleWait(session, viewer, actionId, subtitleState);
    const forecast = this.#host.playbackReadiness.withSubtitleReadiness(predicted, subtitleState.term, stated.now);
    forecast.delayStatedAtProxyMs = stated.at;
    delete forecast.openingRangeInputs;
    // Read by the completion's support alone, from `predicted`: no answer and no readiness line has them.
    delete forecast.firstRequiredServices;
    if (!served) {
      forecast.snapshotAtProxyMs = startedAt;
      forecast.snapshotClockEpoch = performance.timeOrigin;
      forecast.inputCaptures = {
        source: [...sourceMeasurements].map(([id, source]) => ({ id, capture: source.capture })),
        link: { ...(viewerReading?.linkCapture ?? unknownCapture("browser", actionId, seekId,
          "link-capture-unavailable")), rateReadings: measurement.link.captureSnapshot() },
        encoder: tracks.map(track => ({ id: track.id, capture: track.capture })),
        buffer: bufferCaptureValid || rawBufferCapture.validity === "unknown" ? rawBufferCapture : {
          ...rawBufferCapture, validity: "invalid",
          unknownReason: rawBufferCapture.seekId !== seekId ? "seek-replaced" :
            rawBufferCapture.actionId !== address ? "viewer-session-replaced" : "viewer-output-cancelled"
        }
      };
    }
    forecast.operations = outputs.flatMap((output, index) => {
      const common = { speed: this.#host.playbackReadiness.forecastRate(tracks[index].readings, now, 0, "piece"),
        processedSeconds: tracks[index].processedSeconds,
        sourceFileIndexes: sourceFileIndexesForOutput(output) };
      return [
        ...(output.spec.video ? [{ ...common, track: "video",
          operation: output.spec.transcodesVideo ? "encode" : "copy",
          inputCodec: output.file.media?.videoCodec ?? output.file.media?.codec,
          outputCodec: output.spec.transcodesVideo ? "h264" : null,
          height: output.spec.video.encode?.height ?? output.file.media?.height }] : []),
        ...(output.spec.audio ? [{ ...common, track: "audio",
          operation: output.spec.audio.transcode ? "encode" : "copy",
          inputCodec: this.#host.audioDescriptionOf?.(output)?.codec ?? output.file.media?.audioCodec,
          outputCodec: output.spec.audio.transcode ? "aac" : null }] : [])
      ];
    });
    if (actionId && actionIsCurrent() && this.#host.viewerPlaybackState.hasWait(viewer, actionId) && primarySourceStats) {
      const videoOperation = forecast.operations.find(operation => operation.track === "video");
      const audioOperation = forecast.operations.find(operation => operation.track === "audio");
      this.noteWaitSourceSnapshot({ consumerId, sourceKey: session.file.sourceKey, fileIndex: session.file.fileIndex,
        fileName: session.file.relativePath ?? session.file.name ?? "",
        fileLength: primarySourceStats.fileLength, stats: primarySourceStats,
        viewerToken: viewer,
        processing: {
          videoOperation: videoOperation?.operation,
          audioOperation: audioOperation?.operation,
          videoSpeedX: videoOperation?.speed,
          audioSpeedX: audioOperation?.speed,
          firstRequiredSegmentsSeconds: forecast.firstRequiredSegmentsSeconds,
          ...(forecast.ready !== true && Number.isFinite(forecast.delaySeconds)
            ? { startGateSeconds: forecast.delaySeconds } : {}),
          firstRequiredStages: forecast.firstRequiredStages
        } });
    }
    // A source whose bytes cannot be placed, or the run of a piece whose
    // admission, copy or opening is not known: each is said once per change.
    const unavailableNamed = forecast.unavailableRun ?? forecast.unavailableResource ?? null;
    const unavailableInput = forecast.unavailableSource ?? (unavailableNamed
      ? { sourceId: null, trackId: unavailableNamed.trackId ?? null, segmentIndex: unavailableNamed.segmentIndex ?? null,
        phase: forecast.reason } : null);
    const previousInputState = measurement.forecastInputState ?? null;
    const currentInputState = forecastInputState(tracks, unavailableInput);
    if (previousInputState && forecastInputIdentity(previousInputState) !== forecastInputIdentity(currentInputState)) {
      const resolvedInputState = forecastInputState(tracks, previousInputState) ?? previousInputState;
      observeForecastInput(this.#host.observeWait, session.file.sourceKey, resolvedInputState,
        currentInputState ? "forecast-blocker-replaced" : "forecast-blocker-cleared");
      observeOpeningBlocker(openingObservation, session, tracks, resolvedInputState, currentInputState ? "replacement" : "clear");
    }
    if (currentInputState && JSON.stringify(previousInputState) !== JSON.stringify(currentInputState)) {
      observeForecastInput(this.#host.observeWait, session.file.sourceKey, currentInputState, "forecast-blocked");
      observeOpeningBlocker(openingObservation, session, tracks, currentInputState, "blocked");
    }
    measurement.forecastInputState = currentInputState;
    const forecastInputKey = unavailableInput ? JSON.stringify([
      unavailableInput.sourceId, unavailableInput.trackId, unavailableInput.segmentIndex, unavailableInput.phase
    ]) : null;
    const browserEvidenceKey = browserServiceFingerprint(tracks);
    const browserEvidenceChanged = measurement.browserEvidenceKey !== browserEvidenceKey;
    const openingWorkObservations = openingWork.map(({ id, actionId, operationId, observation }) => ({ id, actionId, operationId, ...observation }));
    // Sample age alone passes without a change of the pending work or its service.
    const openingWorkKey = JSON.stringify([openingWorkObservations, openingWork.map(({ remainingWork, service }) =>
      [remainingWork, service?.key, service?.rateKey, service?.rate, service?.capture?.id, service?.capture?.completedAt]), startupWork.reason]);
    // A changed demand is new evidence for the same reason, as a changed browser sample is.
    const requestDemandKey = requestDemandFingerprint(input.requestDemand, forecast.demand);
    // The sources priced by the file's density, from a fresh answer only: a kept answer has no `tail` and would
    // read as "none".
    const densityKey = served ? measurement.forecastDensityKey
      : JSON.stringify((forecast.tail ?? []).filter(part => part.addressed === false && !part.skipped)
        .map(part => part.sourceId).sort());
    if (measurement.forecastReason !== forecast.reason || measurement.forecastInputKey !== forecastInputKey ||
        browserEvidenceChanged || measurement.requestDemandKey !== requestDemandKey ||
        measurement.openingWorkKey !== openingWorkKey ||
        measurement.forecastDensityKey !== densityKey) {
      const pricing = forecast.holdingRun ?? forecast.holdingTail;
      if (pricing?.processorModel || forecast.reason === "encoder-run-stopped") {
        const stopped = forecast.reason === "encoder-run-stopped";
        const work = this.#host.observeWait?.(session.file.sourceKey, "work", { boundary: stopped ? "Stopped" : "P14",
          resource: "processor", fileIndex: session.file.fileIndex, outputId: session.id, consumerId });
        if (work?.job) {
          if (["effective", "intrinsic", "both"].includes(pricing?.processorModel)) work.link("resource", pricing.processorModel);
          if (stopped) work.service("processing", { reason: "stopped" });
          work.end(stopped ? "cancelled" : "success", stopped ? "stopped" : undefined);
        }
      }
      measurement.forecastReason = forecast.reason;
      measurement.forecastInputKey = forecastInputKey;
      measurement.forecastDensityKey = densityKey;
      measurement.browserEvidenceKey = browserEvidenceKey;
      measurement.requestDemandKey = requestDemandKey;
      measurement.openingWorkKey = openingWorkKey;
      if (forecast.subtitles) this.#host.observeWait?.(session.file.sourceKey, "process", {
        process: "C3", phase: "event", fileIndex: session.file.fileIndex,
        trackIndex: forecast.subtitles.trackIndex, ready: forecast.subtitles.ready,
        finishSeconds: forecast.subtitles.finishSeconds ?? null, unknown: forecast.subtitles.unknown ?? null,
        reason: forecast.reason, consumerId
      });
      logger.info(`playback readiness ${session.id} consumer=${escapeLogLine(consumerId)}${addressField} ${JSON.stringify({
        ...forecast,
        startupWork,
        ...(openingWorkObservations.length > 0 ? { openingWorkObservations } : {}),
        positionSeconds,
        durationSeconds: input.durationSeconds,
        bufferLimitSeconds: input.bufferLimitSeconds,
        lookaheadSeconds: input.lookaheadSeconds,
        link: input.linkReadings,
        sources: input.sources.map(({ id, complete, hasDeliveringPeer, residence, downloadForecast, downloadRateReadings,
          downloadRateSummaries }) => ({
          id, complete, hasDeliveringPeer, residenceRanges: residence?.length ?? 0,
          forecastAt: downloadForecast?.measuredAt ?? null, plannedPieces: downloadForecast?.ranges.length ?? 0,
          plannedBytes: downloadForecast?.plannedBytes ?? null,
          unknownPieces: downloadForecast?.ranges.filter(range => range.availableAt === null).length ?? 0,
          // The rate the forecast reads, and both summaries it was chosen from.
          downloadRateBytesPerSecond: hasDeliveringPeer === false ? 0
            : this.#host.playbackReadiness.forecastRate(downloadRateReadings, now, 0, "time"),
          downloadRateSummaries
        })),
        // The runs the schedule charged as other outputs' work: an output of a
        // forecast track here is a defect (torrent-tv/meta#257 round 3).
        background: input.resources?.processor?.background ?? null,
        tracks: tracks.map(({ id, processedSeconds, readings, readingScope, segments, clientRanges, readySegmentIndices,
          appendService, fragmentService }) => ({
          id, processedSeconds, readings,
          // The scope the rate was summarized in, and how the readings divide by scope.
          readingScope: Array.isArray(readingScope?.outputs) ? [...readingScope.outputs].sort() : null,
          readingsByScope: readingsByScope.get(id) ?? { summarized: 0, otherScope: 0, noScope: 0 },
          appendService: browserServiceSummary(appendService),
          fragmentService: browserServiceSummary(fragmentService), segments: segments.length,
          prepared: readySegmentIndices.length,
          clock: this.#host.playbackReadiness.trackClockOf({ segments, clientRanges, playerOffsetSeconds: playerOffsets.get(id) })
        }))
      })}`);
    }
    // What a run says outside its answer is said by a run: a request answered from the kept result leaves it as
    // the last run said it (`noteViewerWaiting` keeps the last value, with no clock).
    if (!served) {
      this.#sayHolding(session, consumerId, measurement, forecast, predicted.delaySeconds, input, now);
      // The encoder this viewer waits for, told to whoever shares the processor
      // (torrent-tv/meta#180): the forecast knows it before the map's deadlines do.
      const holding = forecast.holdingBy;
      this.#host.noteViewerWaiting?.(consumerId || session.id,
        holding?.kind === "production" ? { address: holding.track, index: holding.segment } : null);
    }
    delete forecast.firstRequiredStages;
    delete forecast.holdingRun;
    delete forecast.holdingTail;
    delete forecast.partlyPlanned;
    delete forecast.linkReplay;
    delete forecast.pageFull;
    // No figure of the proxy's room leaves the proxy: the stock the start asks for and the room it must fit are the
    // proxy's own decision, which the log line and the storage demand above have read. A start whose stock exceeds
    // the room keeps its reason here; `getSessionProgress` turns it into the refusal and sends neither.
    delete forecast.cushionBytes;
    delete forecast.storageBytes;
    delete forecast.tail;
    waitOutcome = served ? "forecast-kept" : "forecast-ready";
    if (observe && !served && sourceReadFailed && forecast.ready !== true) {
      observe({ phase: "failed", result: resultOf(run), reason: "source-read-failed", ...readinessReading(forecast) });
    } else observe?.({
      phase: served ? "retained" : "computed",
      result: resultOf(served ? kept.resultRun : run),
      ...(served && run.told > 0 ? { predecessor: resultOf(run) } : {}),
      ...(served ? {} : { serviceStart: waitStartedAt, serviceEnd: performance.now() }),
      ...readinessReading(forecast, subtitle ? openingAlias(openingObservation.openingTrace, subtitle) : undefined),
      ...(Number.isFinite(positionSeconds) && positionSeconds >= 0 ? { position: positionSeconds } : {}),
      ...(Number.isFinite(input.lookaheadSeconds) ? { continuity: input.lookaheadSeconds } : {}),
      ...(Number.isFinite(forecast.bufferedSeconds) ? { bufferedSeconds: forecast.bufferedSeconds } : {}),
      ...(Number.isFinite(forecast.reserveSeconds) ? { reserveSeconds: forecast.reserveSeconds } : {}),
      ...(Number.isFinite(forecast.neededSeconds) ? { neededSeconds: forecast.neededSeconds } : {}),
      ...(forecast.reason ? { reason: forecast.reason } : {})
    });
    // THE SUPPORT OF THE COMPLETION (torrent-tv/meta#263) is made beside the answer and is in none. Started last, so
    // nothing of this request changes `input` or `predicted` after the support has taken them.
    if (!served) {
      void this.#sayCompletionSupport(session, consumerId, { measurement, actionId, input, predicted,
        encoderReadings, sourceReadings, current: () => actionIsCurrent() && stillOwnsProgress() &&
          outputs.every(output => this.#host.outputs.get(output.id) === output) });
    }
    return forecast;
    } finally {
      const waitEndedAt = performance.now();
      this.#host.observeWait?.(session.file.sourceKey, "process", { ...waitFields, phase: "end", at: waitEndedAt,
        startedAt: waitStartedAt, endedAt: waitEndedAt, durationMs: waitEndedAt - waitStartedAt,
        outcome: waitOutcome });
    }
  }

  /**
   * The support of a fresh forecast's completion (`completion-support.js`), said on a line of its own. The request does
   * not wait for it: it takes copies of the observations before its first await. Its scenarios run on the event loop
   * that delivers the media, each in a turn of its own, so the longest hold is one scenario, and their number is
   * bounded: an action's next support runs them only with at least {@link WINDOWS_GROWTH_OF_NEXT_SUPPORT} times the
   * windows of the last one begun. One is made at a time for a viewer and output. A support that ran a scenario is
   * always written; one that ran none, when the action or the unsupported services differ from the last line's or that
   * line had scenarios.
   *
   * @param {object} session
   * @param {string} consumerId
   * @param {object} facts
   * @param {object} facts.measurement - This viewer's forecast state.
   * @param {string | null} facts.actionId
   * @param {object} facts.input - What `predicted` was made from.
   * @param {object} facts.predicted - The fresh forecast.
   * @param {Map<string, object[]>} facts.encoderReadings - Each track's.
   * @param {Map<string, object>} facts.sourceReadings - Each download service's.
   * @param {() => boolean} facts.current - False once the action is replaced, the viewer has left or an output is gone:
   *   the support then ends unsaid.
   * @returns {Promise<void>} Never rejects: an error is said in the log.
   */
  async #sayCompletionSupport(session, consumerId, { measurement, actionId, input, predicted, encoderReadings,
    sourceReadings, current }) {
    if (measurement.completionSupportRunning) return;
    measurement.completionSupportRunning = true;
    try {
      const startedAt = performance.now();
      let scenarios = 0;
      const completion = await this.#host.playbackReadiness.completionSupportOf({ input, predicted,
        observations: { cuts: [...measurement.cuts], tracks: encoderReadings, sources: sourceReadings,
          link: measurement.link.readings() },
        predict: scenario => {
          scenarios += 1;
          return this.#host.playbackReadiness.predict(scenario);
        },
        turn: this.#host.playbackReadiness.eventLoopTurn,
        // Begun from here on, however it ends: its scenarios are to run.
        due: windows => {
          const begun = measurement.completionSupportBegun;
          if (begun?.actionId === actionId && windows < WINDOWS_GROWTH_OF_NEXT_SUPPORT * begun.windows) return false;
          measurement.completionSupportBegun = { actionId, windows };
          return true;
        },
        current });
      // Asked once more: the action can be replaced while the last scenario runs.
      if (!completion || !current()) return;
      const completionKey = JSON.stringify([actionId, completion.unsupported
        .map(({ service, resource, track, source, term, reason }) => [service, resource, track, source, term, reason])]);
      if (scenarios === 0 && measurement.completionKey === completionKey) return;
      // Null after a line with scenarios: the next one without any is written.
      measurement.completionKey = scenarios === 0 ? completionKey : null;
      logger.info(`completion support ${session.id} consumer=${escapeLogLine(consumerId)}: ${scenarios} scenarios in ` +
        `${Math.round(performance.now() - startedAt)}ms ${JSON.stringify(completion)}`);
    } catch (error) {
      logger.warn(`completion support failed ${session.id} consumer=${escapeLogLine(consumerId)}: ` +
        escapeLogLine(error instanceof Error ? error.message : String(error)));
    } finally {
      measurement.completionSupportRunning = false;
    }
  }

  /** Read live work for the first required pieces identified by the continuity calculation. */
  #openingWorkOf(session, viewer, seekId, predicted, outputs, tracks, prediction) {
    if (predicted.ready || !predicted.openingRangeInputs?.length) return [];
    const opening = this.#host.viewerPlaybackState.openingFor(viewer, session.file, seekId);
    if (!opening) return [];
    const { consumerId, waitId, openingId: actionId } = opening;
    const records = [];
    for (const { trackIndex, segmentIndex, sourceId } of predicted.openingRangeInputs) {
      const output = outputs[trackIndex];
      // While a result is kept, its output can have made another piece.
      if (segmentIndex !== null && tracks[trackIndex]?.segmentSizesBytes.has(segmentIndex)) continue;
      const sourceKey = sourceId === null ? null : output?.file.sourceKey ?? null;
      const fileIndex = output ? sourceFileIndexesForOutput(output).find(index => `${sourceKey}:${index}` === sourceId) : undefined;
      const outputKey = output?.outputKey ?? null;
      const work = this.#host.startupWorkOf?.({
        consumerId, seekId, waitId, actionId, sourceKey, fileIndex: fileIndex ?? null,
        outputKey, segmentIndex, trackIndex, includeUnknown: true, ...(prediction?.isCurrent() ? { prediction } : {})
      });
      const observed = work?.find(record => record.actionId === actionId);
      if (observed) records.push(observed);
    }
    return records;
  }

  /**
   * The init segment of an output as the forecast needs it: its size when the
   * proxy keeps it, else which of the two ways it will be made says when it is
   * readable. A size that does not exist yet is not known (null), and null is
   * never turned into zero. Null for an output whose format has no init.
   *
   * @param {object} output
   * @returns {{ alternative: "retained" | "first-piece" | "run-open", bytes: number | null,
   *   readyAtSeconds: number | null } | null}
   */
  #initFactsOf(output) {
    if (!output.segmentFormat || output.segmentFormat.initFileName === null) return null;
    const kept = this.#host.segmentStore.initOf(output.outputKey ?? "");
    if (kept?.length > 0) return { alternative: "retained", bytes: kept.length, readyAtSeconds: 0 };
    // Lifted from the first published piece when the output cuts at given times; else written by the run.
    return { alternative: cutsAtGivenTimes(output) ? "first-piece" : "run-open", bytes: null, readyAtSeconds: null };
  }

  /**
   * What the forecast shares between its tracks, read from the one owner of
   * each fact (torrent-tv/meta#257): the share of the machine encoders get and
   * the contention penalty for each count of other jobs (`ProcessorBudget`),
   * the encoders running now of outputs that are no track's, as a multiset,
   * and their price (`EncodeOrchestrator.runningOutputs`,
   * `EncodeCost.costAtMostOf`): every run of a track's output is that track's
   * work, which the forecast schedules (torrent-tv/meta#257 round 3); a
   * penalty for every count of other jobs up to the running set and one more
   * job per track; and the
   * memory of encoder inputs as its owner states it, the ledger and its rule
   * (`EncodeInputs.memoryOf`). A fact
   * nobody states is null, never 0: the forecast names it.
   *
   * @param {Array<{ id: string }>} tracks
   * @returns {{ processor: object | null, memory: { ledger: object, admit: Function, release: Function } | null }}
   */
  #resourcesOf(tracks) {
    const running = this.#host.runningOutputs?.() ?? null;
    const processor = this.#host.processor ?? null;
    const memory = this.#host.encodeInputs?.memoryOf?.() ?? null;
    let processorFacts = null;
    if (processor && Array.isArray(running)) {
      const ids = new Set(tracks.map(track => track.id));
      const outputs = running.filter(output => !ids.has(output));
      const costs = outputs.map(output => this.#host.encodeCost?.costAtMostOf(output));
      processorFacts = { capacityShare: processor.leftKnown(), capacityKnown: processor.availability()?.known === true,
        penalties: Array.from({ length: running.length + tracks.length }, (_, others) => {
          const { penalty, measured } = processor.penaltyFor(others);
          return { others, penalty, measured };
        }),
        background: { outputs, costSecondsPerSecond: costs.every(cost => Number.isFinite(cost) && cost > 0)
          ? costs.reduce((sum, cost) => sum + cost, 0) : null } };
    }
    // The ledger and its rule, passed on unchanged: the forecast reads memory
    // from its one owner and adds no byte of its own.
    return { processor: processorFacts, memory };
  }

  /**
   * What the forecast reads of an output's runs and its input: the open, each
   * live run with what is left of its opening and its copy and the hold that
   * names its input's memory in the ledger (`EncodeInputs.memoryOf`), and the
   * input's path, copy rate, copy resource, stretch bound, what a run's
   * stretch would claim, prepared stretches with their holds and requests
   * waiting for memory with the least each could run on, in the output's media
   * seconds. A term nobody measured is null.
   *
   * @param {object} output
   * @param {object[]} liveRuns
   * @param {number} now - Milliseconds.
   * @returns {{ openSeconds: number | null, runs: object[], input: object }}
   */
  #runFactsOf(output, liveRuns, now) {
    const openSeconds = this.#host.openSecondsOf?.(output) ?? null;
    const input = this.#host.admissionOf?.(output) ?? { path: null, copySplitAt: null,
      copyBytesPerSecond: null, stretchBytes: null, prepared: [], pendingMemory: [] };
    const startOf = index => output.timeline?.publishedStartOf?.(index);
    const stretchOf = ({ from, to }) => ({ start: startOf(from),
      end: Number.isInteger(to) && to >= from ? startOf(to + 1) : Number.POSITIVE_INFINITY });
    const copyBytesPerMs = Number.isFinite(input.copyBytesPerSecond) ? input.copyBytesPerSecond / 1000 : null;
    const seconds = milliseconds => Number.isFinite(milliseconds) ? milliseconds / 1000 : null;
    return {
      openSeconds,
      runs: liveRuns.map(run => {
        const producing = run.progress.processedSeconds > run.progress.startPositionSeconds;
        const spent = (now - run.startedAt - run.clock.stoppedMs(now) - (run.originalInput?.waitedBefore?.(now) ?? 0)) / 1000;
        return {
          ...stretchOf(run),
          state: this.#host.runIsStopped?.(run) ? "stopped" : producing ? "producing" : "starting",
          openingRemainingSeconds: producing ? 0 : openSeconds === null || !(run.startedAt > 0) || !Number.isFinite(spent)
            ? null : Math.max(0, openSeconds - Math.max(0, spent)),
          copyRemainingSeconds: seconds(copyRemainingMs(run.originalInput ?? {}, copyBytesPerMs, now)),
          // The hold of its original input's memory, given back when the run ends.
          hold: run.originalInput?.hold ?? null,
          // A run fed packet by packet: each input it holds now, the one it writes and the one ahead, by
          // its piece and hold (EncodeRuns, torrent-tv/meta#257).
          heldInputs: typeof run.heldInputs === "function" ? run.heldInputs() : null
        };
      }),
      input: { ...input,
        prepared: input.prepared.map(stretch => ({ ...stretchOf(stretch), copyRemainingSeconds: seconds(stretch.copyRemainingMs),
          hold: stretch.hold ?? null })),
        pendingMemory: input.pendingMemory.map(request => ({ ...stretchOf(request), minimumBytes: request.minimumBytes ?? null })) }
    };
  }

  /**
   * What holds a waiting viewer's start, said when it changes: which piece,
   * its production or its delivery, when it comes against the media before it,
   * and the rates the forecast used. Said again when the delay has moved by a
   * second, at most once a second; a hold that changes nothing says nothing.
   *
   * @param {object} session
   * @param {string} consumerId
   * @param {object} measurement - This viewer's forecast state.
   * @param {object} forecast
   * @param {number | null} delaySeconds - The media's own delay, which the piece causes: `forecast` states the later of
   *   it and the finish of a pending chosen subtitle, whose wait has its own line.
   * @param {object} input
   * @param {number} now
   */
  #sayHolding(session, consumerId, measurement, forecast, delaySeconds, input, now) {
    const holding = forecast.holdingBy;
    if (!holding) {
      measurement.held = null;
      return;
    }
    const key = `${holding.stage}:${holding.kind}:${holding.track}:${holding.segment}`;
    const delay = Number.isFinite(delaySeconds) ? delaySeconds : null;
    const said = measurement.held;
    if (said && said.key === key && (delay === null || said.delay === null || Math.abs(delay - said.delay) < 1 ||
      now - said.at < 1000)) return;
    measurement.held = { key, delay, at: now };
    const seconds = value => Number.isFinite(value) ? value.toFixed(2) : "?";
    const rates = (forecast.operations ?? []).map(operation =>
      `${operation.track} ${operation.operation} ${Number.isFinite(operation.speed) ? operation.speed.toFixed(2) : "?"}x`);
    const downloads = (input.sources ?? []).map(source => {
      const rate = this.#host.playbackReadiness.forecastRate(source.downloadRateReadings, now, 0, "time");
      return megabytesPerSecond(rate);
    });
    logger.info(`playback held ${session.id} consumer=${escapeLogLine(consumerId)}: delay ${seconds(delay)}s by ` +
      (holding.kind === "position-not-held" ? "the position, which nothing buffered covers" :
        // A hold by the tail is said as the tail's, from its first piece not
        // made, never as a piece of the window (torrent-tv/meta#257 round 3).
        (holding.stage === "tail"
          ? `the ${holding.kind} of the tail of ${holding.track}${holding.segment === null ? "" : ` from #${holding.segment}`}`
          : `the ${holding.kind} of ${holding.track} #${holding.segment}`) + ` in ${seconds(holding.atSeconds)}s against ` +
        `${seconds(holding.aheadSeconds)}s of media before it${holding.requiresSource ? ", its input still downloading" : ""}` +
        (Number.isFinite(holding.sourceArrivalSeconds) ? ` until ${seconds(holding.sourceArrivalSeconds)}s by ` +
          (holding.sourcePlanned ? "the torrent's queues" : "the measured download rate") : "")) +
      (holding.kind === "production" && forecast.holdingTail ? `; tail work ${seconds(forecast.holdingTail.work)}s from ` +
        `${seconds(forecast.holdingTail.productionStart)}s to ${seconds(forecast.holdingTail.finishedAt)}s; processor ` +
        `${forecast.holdingTail.processorModel} ${seconds(forecast.holdingTail.processorSpeed)}x with ` +
        `${forecast.holdingTail.runningOutputs ?? "?"} running; background ${forecast.holdingTail.background.join(", ") || "none"}` : "") +
      (holding.kind === "production" && forecast.holdingRun ? `; run ${forecast.holdingRun.state} admitted at ` +
        `${seconds(forecast.holdingRun.admissionSeconds)}s, header copy ${seconds(forecast.holdingRun.headerCopySeconds)}s, ` +
        `open ${seconds(forecast.holdingRun.openSeconds)}s, stretch copy ${seconds(forecast.holdingRun.stretchCopySeconds)}s` +
        // How the processor served the held piece, and how long its run waited
        // for the memory of encoder inputs (torrent-tv/meta#257): checked on
        // the host against the speed the run then measured for the piece.
        (forecast.holdingRun.processorModel ? `; processor ${forecast.holdingRun.processorModel} ` +
          `${seconds(forecast.holdingRun.processorSpeed)}x with ${forecast.holdingRun.runningOutputs ?? "?"} running` : "") +
        (forecast.holdingRun.memoryWaitSeconds > 0
          ? `; memory admission waited ${seconds(forecast.holdingRun.memoryWaitSeconds)}s` : "") : "") +
      `; buffered ${seconds(forecast.bufferedSeconds)}s; rates ${rates.join(", ") || "none"}; download ${downloads.join(", ") || "none"}`);
  }

  /**
   * The pieces of one output as the start forecast reads them, kept between
   * polls: a piece whose playlist edges, read ranges and torrent inputs have
   * not changed is the same object it was, so what the forecast derived from it
   * once — its exact edges, its joined ranges — is not derived again. An unread
   * piece that is not made and ends before the viewer is not listed: the
   * forecast reads nothing from it. Building the whole film anew on every poll
   * was part of what held the main thread for seconds (torrent-tv/meta#178).
   *
   * @param {object} output
   * @param {Map<number, number>} inventory - Made pieces and their sizes.
   * @param {number} positionSeconds
   * @returns {object[]}
   */
  /**
   * The encoder's rate for the forecast: the output's whole window of readings,
   * summarized again on each poll. A run that ended between two polls took its
   * readings with it when the forecast asked for the newest one alone; and two
   * runs of one output can report out of order, so a summary kept and added to
   * would drop the later-told, earlier-taken one (torrent-tv/meta#178).
   */
  #trackRateReadings(output, now) {
    const readings = this.#host.encodeSpeedReadingsOf?.(output) ?? [];
    // ONLY UNTIL A PIECE IS MEASURED does the prediction stand for the
    // encoder, and it is not kept among the readings. Added on every poll
    // between runs, it put the machine's share of that moment — 1 % at a
    // cold start — on the whole film, and the forecast read 0.03x
    // (torrent-tv/meta#178).
    return trackRateReadings(readings, {
      predicted: this.#host.predictedEncodeSpeedOf?.(output),
      projected: this.#host.projectedEncodeSpeedOf?.(output)
    }, now, this.#host.playbackReadiness);
  }

}

/**
 * What this viewer's link last measured, and how long ago.
 *
 * @param {object} viewer
 * @returns {{ mbps: number | null, ageMs: number | null }}
 */
function linkMeasurementOf(viewer) {
  const { linkMbps = null, linkMeasuredAt = null } = viewer.linkReading() ?? {};
  return { mbps: linkMbps, ageMs: linkMeasuredAt === null ? null : Math.max(0, Date.now() - linkMeasuredAt) };
}

/**
 * The download service a source's forecast runs on: what the swarm carried
 * while our selection held none of its connections back, but never less than
 * what it carried in all. A stretch our selection held nothing back can be a
 * moment with nothing to ask, and its rate then measures our asking: after a
 * seek to 1000 s the forecast read 0 B/s from such a stretch while the torrent
 * downloaded 5-18 MB/s, answered "service not advancing", and held the viewer
 * (r54, torrent-tv/meta#178). What the swarm did carry, it can carry.
 *
 * The two are compared by the rate the forecast reads from them, bytes over
 * the span measured. Compared by their last readings, a summary whose last
 * reading was 10.7 MB/s and whose span read 0 B/s won over 3.4-16.7 MB/s
 * carried, and the forecast held the viewer with no delay to state (r74,
 * torrent-tv/meta#185).
 *
 * @param {object | null} free - A rate summary (`RateTrend.snapshot`).
 * @param {object | null} delivered
 * @param {(summary: object) => number | null} rateOf - The rate the forecast reads from a summary.
 * @returns {object | null}
 */
