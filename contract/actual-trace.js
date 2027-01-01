import { isDeliveryEvent, validateDeliveryRecord } from "./delivery-trace.js";
import { FORECAST_PREDICTION_EVENTS, validateForecastPrediction } from "./forecast-prediction-record.js";

export { FORECAST_PREDICTION_EVENTS, MAX_FORECAST_PREDICTION_ATOMS, MAX_FORECAST_PREDICTION_PREDECESSORS } from "./forecast-prediction-record.js";

/** Observation-only first-frame evidence; never an input to playback decisions. */
export const ACTUAL_TRACE_HEADER = "x-ttv-actual-context";
export const OPENING_GENERATION_HEADER = "x-ttv-opening-generation";
export const MAX_ACTUAL_TRACE_BYTES = 1900; // Below the client log's 2000-character limit, including its prefix.
const MAX_ID_LENGTH = 128;
const MAX_CONTEXT_BYTES = 1024;
const PROJECTION = new Set(["measured", "derived", "projected", "unavailable", "inapplicable"]);
const OUTCOMES = new Set(["success", "failed", "cancelled", "superseded", "timeout", "no-frame"]);
const PRODUCERS = new Set(["browser", "proxy", "worker", "relay"]);
const RELATIONS = ["input", "source", "file", "output", "overlay", "overlaySequence", "wait", "attempt", "consumer", "request", "transport", "frameScope", "parent", "child"];
const BASE = ["version", "producer", "incarnation", "sequence", "at", "event", "observedAt"];
const CONTEXT = ["page", "action", "revision", "consumer", "seekId", "request"];
const encoder = new TextEncoder();
const size = value => encoder.encode(JSON.stringify(value)).length;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const opaque = value => typeof value === "string" && value.length <= MAX_ID_LENGTH &&
  /^[A-Za-z0-9_-]+$/.test(value);
export const isOpeningId = opaque;
const ordinal = value => Number.isSafeInteger(value) && value >= 0;
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const seekName = value => value === null || opaque(value);
const epoch = value => opaque(value) || typeof value === "string" && /^\d{1,16}\.\d{1,6}$/.test(value);
const REASONS = new Set(["capture-gap","slot-unavailable","device-unavailable","starved","paused","stopped","overflow","pre-sink-overflow","evicted","expired","restart","worker-restart","invalid-context","invalid-request","missing-identity","unavailable","not-measured","not-observed","stale","stale-revision","reordered","clock-discontinuity","clock-epoch","missing-bracket","worker-bracket-unavailable","request-mismatch","revision-mismatch","invalid-interval","truncated","closed","capacity","late-attach"]);
const boundedReason = value => REASONS.has(value);
const processCode = value => typeof value === "string" && /^(?:W10|Memory|Header|Stretch|Open|Stopped|PacketWalk|request|(?:A(?:[0-9]|1[0-6])|B(?:[1-9]|1[0-2])|C[1-7]|F[12]|P(?:[1-9]|1[0-4])|R[1-6]|S[0-2]|W[1-9])(?:\.(?:[0-9]+[acmv]?|a|v|connect|register|plan|fingerprint|codecs|files|capacity|metadata|gate|observation|prebuffer|play|presentation|seek-debounce|seek-command|seek-readiness-gate))?)$/.test(value);
const unit = value => ["bytes","pieces","segments","frames","items","requests","seconds","ms","packets","operations","count","samples","files"].includes(value);
const reference = value => opaque(value) || ordinal(value);
const identity = value => value !== undefined && reference(value);
const only = (record, fields) => Object.keys(record).every(key => fields.includes(key));
const oneOf = (value, allowed) => allowed.includes(value);

export const OPENING_MAX_OPERATIONS = 128;
export const OPENING_MAX_INTERVALS_PER_OPERATION = 128;
export const OPENING_MAX_INTERVALS_PER_RECORD = 32;
export const OPENING_CUT_KINDS = Object.freeze(["intent", "early", "first-dispatch", "first-progress", "plan", "no-plan"]);

const BROWSER_ROWS = [
  "A0.0", "A0.1", "A0.2", "A1", "A2", "A2.1", "A2.2", "A2.2.1", "A2.2.2", "A2.2.3", "A2.2.4", "A2.2.5",
  "A2.2m", "A2.2c", "A2.J", "A2.3", "A2.4", "A2.4.1", "A2.4.2", "A2.4.3", "A2.4.4", "A2.4.5", "A2.5",
  "A3", "A3r", "A4", "A5", "A6", "A7", "A8", "A9", "A9r", "A10", "A11", "A12", "A13", "A14", "A15",
  "A16", "A17", "Magnet", "FilesRetry", "PlanWait", "Recovery", "Webseed", "Signal"
];
const PROXY_ROWS = ["A4", "P1", "P2", "P3", "P4", "P5", "X1", "P4.1", "P4.2", "PlanWait", "ReadQueue", "Merge", "Signal"];
const WORKER_ROWS = ["W1", "W2", "W3", "W4", "W5", "W6"];
export const OPENING_ROW_IDS = Object.freeze([...new Set([...BROWSER_ROWS, ...PROXY_ROWS, ...WORKER_ROWS])]);

const OPENING_ROWS = new Set(OPENING_ROW_IDS);
const OPENING_BY_OWNER = new Map([
  ["browser", new Set(BROWSER_ROWS)], ["proxy", new Set(PROXY_ROWS)], ["worker", new Set(WORKER_ROWS)], ["relay", new Set(["Signal"])]
]);
export const ownsOpeningRow = (producer, row) => OPENING_BY_OWNER.get(producer)?.has(row) === true;
const OPENING_EVENTS = new Set(["opening-op", "opening-link", "opening-work", "opening-range", "opening-cache",
  "opening-state", "opening-retry", "opening-witness", "opening-cut"]);
const OPENING_ROUTING = ["file", "output", "selection", "mapRevision", "pass", "segment"];
const OPENING_IDENTITIES = ["attempt", "edge", "epoch", "file", "input", "link", "op", "output", "peer", "predecessor", "priorOp", "resource", "selection", "source"];
const OPENING_ORDINALS = ["mapRevision", "pass", "segment", "count"];
const OPENING_SCOPE = ["page", "action", "revision", "consumer", "generation"];
const OPENING_BASE = BASE.filter(field => field !== "observedAt");
const ROLE = new Set(["envelope", "required", "competing", "optional", "external"]);
const OPENING_OUTCOME = new Set(["success", "failed", "cancelled", "superseded", "timeout", "pending", "skipped", "no-change"]);
const LANE = new Set(["file", "chapters", "direct", "probe", "browser", "transport", "relay", "worker"]);
const STATEMENT = new Set(["tracks", "media-info", "packets", "keyframes", "probe-streams", "probe-packets", "fingerprint", "metadata",
  "chapters", "sidecar", "segment-ranges", "plan", "source-add", "verify", "discovery", "store", "signal"]);
const MARK = new Set(["offer-sent", "offer-received", "offer-created", "local-installed", "answer-received", "answer-sent", "remote-installed",
  "candidate-received", "candidate-filtered", "candidate-applied", "gathering-start", "gathering-end", "media-open", "control-open", "both-open",
  "wire-first", "metadata-ready", "store-ready", "publish-partial", "publish-full", "worker-post", "worker-ack", "no-change", "branch-selected",
  "prompt-published", "viewer-click", "actual-permission", "progress-accepted", "reply-accepted", "service-start", "service-end"]);
const BROWSER_MARKS = new Set(["prompt-published", "viewer-click", "actual-permission", "progress-accepted", "reply-accepted", "both-open"]);
const WORKER_MARKS = new Set(["wire-first", "metadata-ready", "store-ready"]);
const PROXY_MARKS = new Set(["publish-partial", "publish-full", "worker-post", "worker-ack"]);
const OPENING_REASON = new Set([...REASONS, "not-reached", "dependency-pending", "file-not-chosen", "route-undecided", "route-not-used",
  "not-required", "already-held", "no-snapshot", "first-peer-pending", "metadata-pending", "contents-pending", "source-pending",
  "source-ranges-missing", "index-missing", "memory-blocked", "lock-occupied", "predecessor-pending", "external-choice", "permission-prompt",
  "permission-denied", "permission-granted", "permission-unsupported", "no-local-address", "proxy-offline", "no-proxy", "connect-failed",
  "liveness-failed", "capacity-refused", "capacity-unknown", "holder-changed", "route-changed", "pending-result", "retry-timer", "resource-changed",
  "memory-changed", "online", "skipped-native", "unsupported", "invalid-result", "device-service-unobserved", "workload-unknown", "mixed-service",
  "no-usable-wire", "no-index", "no-change", "ambiguous-signal", "stale-result", "before-opt-in", "capture-gap"]);
const WORK_UNITS = new Set(["bytes", "pieces", "files", "packets", "requests", "operations", "items", "count", "ms", "seconds"]);
const CACHE_PROOF = new Map([
  ["source-handle", "ready-handle"], ["whole-source", "all-files-held"], ["metadata", "metadata-accepted"], ["container", "returned-container"],
  ["statement", "answer-returned"], ["keyframes", "answer-returned"], ["probe", "answer-returned"], ["base-plan", "answer-returned"],
  ["raw-ranges", "map-returned"], ["merged-ranges", "map-returned"]
]);
const WITNESS_OWNERS = new Map([
  ["send", ["browser"]], ["accept", ["proxy"]], ["prepare", ["proxy"]], ["receipt", ["browser"]], ["adopt", ["browser"]],
  ["reject", ["browser", "proxy", "worker", "relay"]], ["ipc-send", ["proxy"]], ["ipc-accept", ["worker"]], ["ipc-reply", ["worker"]], ["ipc-receipt", ["proxy"]],
  ["signal-forward", ["relay"]], ["signal-answer", ["proxy", "relay"]], ["signal-accept", ["browser", "proxy"]]
]);
export const PLAN_INTAKE_REJECTION = "seek-not-adopted-at-intake";

function validOpeningScope(scope) {
  return object(scope) && only(scope, OPENING_SCOPE) &&
    opaque(scope.page) && opaque(scope.action) && ordinal(scope.revision) && opaque(scope.consumer) && reference(scope.generation);
}

/** Read the one canonical JSON identity in the optional opening header. */
export function readOpeningGeneration(raw) {
  if (typeof raw !== "string" || raw.length > MAX_ID_LENGTH + 2) return null;
  try {
    const generation = JSON.parse(raw);
    return reference(generation) && JSON.stringify(generation) === raw ? generation : null;
  } catch {
    return null;
  }
}

/** Read the typed request scope on the proxy/worker observation port, not the HTTP context. */
export function readOpeningContext(raw) {
  if (!object(raw) || !identity(raw.request)) return null;
  const { request, ...scope } = raw;
  return validOpeningScope(scope) ? { ...scope, request } : null;
}

function openingFields(record, fields) {
  return only(record, [...OPENING_BASE, ...fields]);
}

function validOpeningWork(record) {
  const { unit: units, provenance, total, done, remaining, activeMs, sampleStart, sampleEnd, reason, at } = record;
  if (!WORK_UNITS.has(units) || !PROJECTION.has(provenance)) return false;
  const quantity = [total, done, remaining, activeMs, sampleStart, sampleEnd];
  if (provenance === "unavailable" || provenance === "inapplicable") {
    return quantity.every(value => value === undefined) && (provenance !== "unavailable" || reason !== undefined);
  }
  if (["mixed-service", "device-service-unobserved", "first-peer-pending"].includes(reason) &&
      [activeMs, sampleStart, sampleEnd].some(value => value !== undefined)) return false;
  if (reason === "first-peer-pending" && (units === "ms" || units === "seconds")) return false;
  const amount = units === "ms" || units === "seconds" ? number : ordinal;
  if (![total, done, remaining].every(value => value === undefined || amount(value)) ||
      ![activeMs, sampleStart, sampleEnd].every(value => value === undefined || number(value))) return false;
  if ((sampleStart !== undefined && sampleStart > at) || (sampleEnd !== undefined && sampleEnd > at) ||
      (sampleStart !== undefined && sampleEnd !== undefined &&
        (sampleStart > sampleEnd || activeMs !== undefined && activeMs > sampleEnd - sampleStart))) return false;
  if (total !== undefined && (done !== undefined && done > total || remaining !== undefined && remaining > total ||
      done !== undefined && remaining !== undefined && remaining !== total - done)) return false;
  return provenance === "projected" || [total, done, remaining].every(value => value !== undefined) || reason !== undefined;
}

function validOpeningIntervals(intervals) {
  if (!Array.isArray(intervals) || intervals.length > OPENING_MAX_INTERVALS_PER_RECORD ||
      Object.keys(intervals).length !== intervals.length) return false;
  let previousEnd = -1;
  for (const pair of intervals) {
    if (!Array.isArray(pair) || pair.length !== 2 || Object.keys(pair).length !== 2) return false;
    const [start, end] = pair;
    if (!ordinal(start) || !ordinal(end) || start >= end || previousEnd >= start) return false;
    previousEnd = end;
  }
  return true;
}

function validOpeningCache(record) {
  if (!CACHE_PROOF.has(record.kind)) return false;
  switch (record.cache) {
    case "hit": return record.proof === CACHE_PROOF.get(record.kind);
    case "joined": return record.proof === "pending-promise";
    case "miss": return record.proof === "absent";
    case "unknown": return record.proof === "unobserved" && record.reason !== undefined;
    default: return false;
  }
}

function validOpeningRetry(record) {
  const { phase, reason, scheduledAt, dueAt, delayMs, outcome, at } = record;
  if (reason === undefined || !oneOf(phase, ["arm", "wake", "dispatch", "discard", "end"]) ||
      (outcome !== undefined && !oneOf(phase, ["end", "discard"]))) return false;
  if (phase !== "arm" || reason !== "retry-timer") return [scheduledAt, dueAt, delayMs].every(value => value === undefined);
  return number(scheduledAt) && scheduledAt <= at && number(dueAt) && dueAt >= scheduledAt &&
    (delayMs === undefined || number(delayMs) && dueAt === scheduledAt + delayMs);
}

function validateOpening(record) {
  const { event, producer, incarnation, row, phase, scope, request, outcome } = record;
  const intakeRejection = event === "opening-witness" && record.reason === PLAN_INTAKE_REJECTION;
  if (OPENING_IDENTITIES.some(key => record[key] !== undefined && !opaque(record[key])) ||
      OPENING_ORDINALS.some(key => record[key] !== undefined && !ordinal(record[key])) ||
      request !== undefined && !reference(request) ||
      scope !== undefined && (!validOpeningScope(scope) || producer === "browser" && scope.page !== incarnation) ||
      record.role !== undefined && !ROLE.has(record.role) ||
      record.reason !== undefined && !intakeRejection && !OPENING_REASON.has(record.reason) ||
      record.statement !== undefined && !STATEMENT.has(record.statement) ||
      outcome !== undefined && !OPENING_OUTCOME.has(outcome)) return false;
  if (event === "opening-cut") {
    return producer === "browser" && scope !== undefined && opaque(record.attempt) &&
      OPENING_CUT_KINDS.includes(record.kind) && number(record.originAt) && record.originAt <= record.at &&
      (!oneOf(record.kind, ["first-dispatch", "first-progress", "plan"]) || request !== undefined && opaque(record.link)) &&
      openingFields(record, ["scope", "attempt", "kind", "originAt", "request", "link", "reason"]);
  }
  if (!OPENING_ROWS.has(row)) return false;
  const ownRow = ownsOpeningRow(producer, row);
  const remoteBlocker = event === "opening-state" && producer === "browser" && oneOf(record.state, ["unknown", "not-released", "blocked"]);
  if (!ownRow && !remoteBlocker || (producer === "relay" && row !== "Signal")) return false;
  const operation = opaque(record.op) && opaque(record.resource);
  const opFields = ["row", "op", "resource"];
  switch (event) {
    case "opening-op":
      return operation && openingFields(record, [...opFields, "phase", "role", "reason", "outcome", "predecessor", "lane",
        "statement", "source", "peer", "count", "mark", ...OPENING_ROUTING]) &&
        (record.lane === undefined || LANE.has(record.lane)) &&
        (record.mark === undefined || MARK.has(record.mark) && (producer === "browser" || !BROWSER_MARKS.has(record.mark)) &&
          (producer === "worker" || !WORKER_MARKS.has(record.mark)) && (producer === "proxy" || !PROXY_MARKS.has(record.mark))) &&
        oneOf(phase, ["demand", "queue", "acquire", "dispatch", "start", "suspend", "wake", "resume", "release", "end", "discard", "milestone"]) &&
        (outcome === undefined || oneOf(phase, ["end", "discard"])) && record.predecessor !== record.op;
    case "opening-link":
      return operation && opaque(record.edge) && scope !== undefined && oneOf(phase, ["attach", "detach", "satisfy", "retain"]) &&
        openingFields(record, [...opFields, "edge", "phase", "scope", "role", "request", "attempt", "peer", "reason", ...OPENING_ROUTING]);
    case "opening-work":
      return operation && validOpeningWork(record) && openingFields(record, [...opFields, "unit", "provenance", "total",
        "done", "remaining", "activeMs", "sampleStart", "sampleEnd", "reason"]);
    case "opening-range":
      return (producer === "proxy" || producer === "worker") && operation && opaque(record.file) &&
        oneOf(record.kind, ["requested", "completed", "missing", "raw-map", "merged-map"]) && validOpeningIntervals(record.intervals) &&
        openingFields(record, [...opFields, "kind", "intervals", "file", "mapRevision", "pass", "segment", "selection"]);
    case "opening-cache":
      return (producer === "proxy" || producer === "worker") && operation && validOpeningCache(record) && record.priorOp !== record.op &&
        openingFields(record, [...opFields, "kind", "cache", "proof", "file", "selection", "mapRevision", "pass", "segment", "statement", "reason", "priorOp"]);
    case "opening-state":
      return scope !== undefined && record.reason !== undefined &&
        oneOf(record.state, ["unknown", "not-released", "queued", "active", "blocked", "held", "completed", "failed", "cancelled", "off-path", "inapplicable"]) &&
        (record.op === undefined || operation) &&
        openingFields(record, [...opFields, "scope", "state", "reason", "request", "attempt", "peer", ...OPENING_ROUTING]);
    case "opening-retry":
      return operation && validOpeningRetry(record) && openingFields(record, [...opFields, "phase", "reason", "edge", "request",
        "attempt", "link", "scheduledAt", "dueAt", "delayMs", "peer", "outcome"]);
    case "opening-witness":
      if (intakeRejection) return producer === "proxy" && oneOf(row, ["P1", "P3"]) && scope !== undefined && request !== undefined &&
        record.link === String(request) && opaque(record.link) && oneOf(phase, ["reject", "reject-reply"]) &&
        openingFields(record, ["row", "link", "phase", "scope", "request", "epoch", "reason"]);
      return opaque(record.link) && (scope === undefined) === (request === undefined) &&
        (producer !== "relay" || scope === undefined && (phase !== "reject" || record.reason !== undefined)) &&
        WITNESS_OWNERS.get(phase)?.includes(producer) && (!phase.startsWith("signal-") || row === "Signal") &&
        openingFields(record, [...opFields, "link", "phase", "scope", "request", "attempt", "peer", "epoch", "reason"]);
    default:
      return false;
  }
}

export function readActualContext(raw) {
  if (typeof raw === "string") {
    if (raw.length > MAX_CONTEXT_BYTES) return null;
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!object(raw) || !only(raw, CONTEXT) || !opaque(raw.page) || !opaque(raw.action) ||
      !ordinal(raw.revision) || !opaque(raw.consumer) || !seekName(raw.seekId) ||
      !identity(raw.request)) return null;
  return Object.fromEntries(CONTEXT.map(key => [key, raw[key]]));
}

// Only a native proxy stream and its numeric time origin can identify a
// transport clock. A role alias is not an incarnation.
const nativeClockOwner = value => opaque(value) && value !== "unknown" && value !== "proxy";
const nativeClockEpoch = value => typeof value === "string" && /^\d{1,16}(?:\.\d{1,6})?$/.test(value) &&
  number(Number(value)) && String(Number(value)) === value;
export { nativeClockEpoch as isNativeTraceEpoch };

/** Read the exact response-bound clock identity, not an ambient request scope. */
export function readTraceClock(raw) {
  if (!object(raw) || !only(raw, [...CONTEXT, "owner", "epoch"]) ||
      !nativeClockOwner(raw.owner) || !nativeClockEpoch(raw.epoch)) return null;
  const context = readActualContext(Object.fromEntries(CONTEXT.map(key => [key, raw[key]])));
  return context ? { ...context, owner: raw.owner, epoch: raw.epoch } : null;
}

const CHECKPOINT_REQUEST = ["capture", "checkpoint", "page", "phase"];
const CHECKPOINT_SCOPE = ["action", "revision", "consumer", "generation", "seekId", "request"];
const checkpointUuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const checkpointOwner = value => opaque(value) && !oneOf(value, ["worker", "proxy", "browser", "relay", "unknown"]);
const positiveOrdinal = value => ordinal(value) && value > 0;
const hasFields = (value, fields) => fields.every(field => Object.hasOwn(value, field));
const selectFields = (value, fields) => Object.fromEntries(fields.map(field => [field, value[field]]));

/** Read only the capture request identity, never an authorizing capability or a native marker. */
export function readCaptureCheckpointRequest(raw) {
  if (!object(raw) || !hasFields(raw, CHECKPOINT_REQUEST) || !checkpointUuid(raw.capture) ||
      !checkpointUuid(raw.checkpoint) || !opaque(raw.page) || !oneOf(raw.phase, ["start", "sample", "end"])) return null;
  const request = selectFields(raw, CHECKPOINT_REQUEST);
  if (raw.phase !== "sample") return only(raw, CHECKPOINT_REQUEST) ? request : null;
  const scope = raw.scope;
  if (!only(raw, [...CHECKPOINT_REQUEST, "scope"]) || !Object.hasOwn(raw, "scope") ||
      !object(scope) || !only(scope, CHECKPOINT_SCOPE) || !hasFields(scope, CHECKPOINT_SCOPE)) return null;
  const context = { page: raw.page, ...scope };
  if (!readActualContext(selectFields(context, CONTEXT)) ||
      !readOpeningContext(selectFields(context, [...OPENING_SCOPE, "request"]))) return null;
  return { ...request, scope: selectFields(scope, CHECKPOINT_SCOPE) };
}

/** The actual native slot and its local clock identity, not a correlation by proximity. */
export function readCaptureCheckpointRef(raw) {
  const fields = ["owner", "sequence", "epoch"];
  return object(raw) && only(raw, fields) && hasFields(raw, fields) && checkpointOwner(raw.owner) &&
    positiveOrdinal(raw.sequence) && nativeClockEpoch(raw.epoch) ? selectFields(raw, fields) : null;
}

/** The transport receipt body; continuity and authority require the original native records. */
export function readCaptureCheckpointReceipt(raw) {
  if (!object(raw) || !hasFields(raw, ["worker", "proxy"])) return null;
  const { worker: workerRef, proxy: proxyRef, ...body } = raw;
  const request = readCaptureCheckpointRequest(body);
  const worker = readCaptureCheckpointRef(workerRef), proxy = readCaptureCheckpointRef(proxyRef);
  if (!request || !worker || !proxy || worker.owner === proxy.owner ||
      worker.owner === request.page || proxy.owner === request.page) return null;
  return { ...request, worker, proxy };
}

function readCaptureCheckpointMarker(raw, producer, incarnation) {
  if (!object(raw) || !checkpointOwner(incarnation) || !Object.hasOwn(raw, "epoch") || !nativeClockEpoch(raw.epoch)) return null;
  if (producer === "worker") {
    const { epoch, ...body } = raw;
    const request = readCaptureCheckpointRequest(body);
    return request && request.page !== incarnation ? { ...request, epoch } : null;
  }
  if (producer !== "proxy" || !Object.hasOwn(raw, "worker")) return null;
  const { epoch, worker: workerRef, ...body } = raw;
  const request = readCaptureCheckpointRequest(body), worker = readCaptureCheckpointRef(workerRef);
  return request && worker && request.page !== incarnation && worker.owner !== incarnation && worker.owner !== request.page
    ? { ...request, epoch, worker } : null;
}

function validateCaptureCheckpoint(record) {
  const { version, producer, incarnation, sequence, at, event, ...body } = record;
  if (!checkpointOwner(incarnation)) return false;
  if (producer === "browser") return incarnation === record.page && readCaptureCheckpointReceipt(body) !== null;
  if (!Object.hasOwn(body, "highWater") || !positiveOrdinal(body.highWater) || body.highWater !== sequence) return false;
  const { highWater, ...marker } = body;
  return readCaptureCheckpointMarker(marker, producer, incarnation) !== null;
}

function sameCaptureRequest(left, right) {
  return CHECKPOINT_REQUEST.every(field => left[field] === right[field]) &&
    (left.phase !== "sample" || CHECKPOINT_SCOPE.every(field => left.scope[field] === right.scope[field]));
}

const referencesCheckpoint = (ref, record) => ref.owner === record.incarnation && ref.sequence === record.sequence && ref.epoch === record.epoch;

/** Structural linkage only: no inferred slots, cross-clock comparison or continuity claim. */
export function matchesCaptureCheckpointReceipt(receipt, proxy, worker) {
  return [[receipt, "browser"], [proxy, "proxy"], [worker, "worker"]].every(([record, producer]) =>
    !validateActualTrace(record) && record.event === "capture-checkpoint" && record.producer === producer) &&
    sameCaptureRequest(receipt, proxy) && sameCaptureRequest(receipt, worker) &&
    referencesCheckpoint(receipt.proxy, proxy) && referencesCheckpoint(receipt.worker, worker) && referencesCheckpoint(proxy.worker, worker);
}

function ownAction(record) {
  return opaque(record.page) && opaque(record.action);
}

function validClock(record) {
  const { receivedAt, captureStart, captureEnd, preparedAt, sentAt, receiptAt, ageMinMs, ageMaxMs } = record;
  const bounds = [receivedAt, captureStart, captureEnd, preparedAt, sentAt, receiptAt];
  if (record.reason !== undefined) return boundedReason(record.reason) && ageMinMs === undefined && ageMaxMs === undefined &&
    bounds.every(value => value === undefined || number(value));
  if (!bounds.every(number) || record.epoch === "unknown" || receivedAt > captureStart || captureStart > captureEnd ||
    captureEnd > preparedAt || sentAt > receiptAt) return false;
  // Only subtract intervals on the same host. Comparing these two durations
  // gives the age interval even when transport delay is asymmetric.
  const minimum = preparedAt - captureEnd;
  const maximum = (receiptAt - sentAt) - (captureStart - receivedAt);
  return minimum >= 0 && maximum >= minimum && ageMinMs === minimum && ageMaxMs === maximum;
}

const workId = value => opaque(value) && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
const workEvents = new Set(["work-link", "work-range", "work-claim", "work-member", "work-service"]);
const workKinds = ["download", "storage-write", "header-copy", "stretch-copy", "packet-lock", "packet-walk",
  "packet-read", "open", "processing", "publication", "availability", "reconcile"];
const selections = ["selected", "deselected"];
const physical = ["requested", "arrived", "failed", "cancelled"];
const verified = [...physical, "verified"];
const written = ["written", "write-failed"];
const residency = ["readable", "withdrawn", "retained"];
const progress = ["total", "done", "remaining", "activeMs", "blockedMs"];
const outputFields = ["output", "path", "codec", "configuration"];
const workBase = [...BASE, "jobOwner", "job"];
const MAX_COPY_SAMPLE_PARTICIPANTS = 128;
const isCopyBusyPeriod = r => r.producer === "proxy" && r.job === undefined && r.kind === "stretch-copy" &&
  r.provenance === "measured" && r.calibration === "copy-busy-period";

function validServiceProgress(r) {
  const { total, done, remaining, activeMs, blockedMs, sampleStart, sampleEnd } = r;
  if (!progress.every(field => r[field] === undefined || number(r[field]))) return false;
  if (total !== undefined) {
    if (done > total || remaining > total) return false;
    if (done !== undefined && remaining !== undefined &&
        Math.abs(total - (done + remaining)) > Number.EPSILON * total) return false;
  }
  return (activeMs ?? 0) + (blockedMs ?? 0) <= sampleEnd - sampleStart;
}

function validWorkService(r) {
  const { kind, provenance, unit: units, total, done, remaining } = r;
  if (!workId(r.sample) || !workId(r.resource) || !workKinds.includes(kind) || !PROJECTION.has(provenance) ||
      !number(r.sampleStart) || !number(r.sampleEnd) || r.sampleStart > r.sampleEnd || r.sampleEnd > r.at) return false;
  const fields = [...workBase, "sample", "resource", "kind", "provenance", "sampleStart", "sampleEnd"];
  if (provenance === "unavailable") return only(r, [...fields, "reason"]) && boundedReason(r.reason);
  if (provenance === "inapplicable") return only(r, fields);
  if (kind === "availability" && provenance === "projected") return r.producer === "worker" && r.job !== undefined &&
    only(r, [...fields, "ageMs"]) && (r.ageMs === undefined || number(r.ageMs));
  const { periodMs, participantCount } = r;
  return only(r, [...fields, "unit", ...progress, "scope", "model", "calibration", "capacity", "capacityUnit",
    "periodMs", "participantCount", ...outputFields]) &&
    (isCopyBusyPeriod(r) ? units === "bytes" && number(total) && total > 0 && done === total && remaining === 0 &&
      number(periodMs) && periodMs > 0 &&
      ordinal(participantCount) && participantCount > 0 && participantCount <= MAX_COPY_SAMPLE_PARTICIPANTS :
      periodMs === undefined && participantCount === undefined) &&
    validServiceProgress(r) && (units === undefined ? [total, done, remaining].every(value => value === undefined) : unit(units)) &&
    workId(r.scope) && oneOf(r.model, ["effective", "intrinsic"]) && workId(r.calibration) &&
    (r.capacity === undefined ? r.capacityUnit === undefined : number(r.capacity) && unit(r.capacityUnit)) &&
    (r.output === undefined ? outputFields.every(field => r[field] === undefined) :
      workId(r.output) && (r.path === undefined || oneOf(r.path, ["copy", "encode"])) &&
      (r.codec === undefined || workId(r.codec)) && (r.configuration === undefined || workId(r.configuration)));
}

function validWork(r) {
  if (!oneOf(r.producer, ["proxy", "worker"]) ||
      (r.job === undefined ? r.event !== "work-service" || r.jobOwner !== undefined :
        !workId(r.job) || r.jobOwner !== undefined && r.jobOwner !== r.incarnation)) return false;
  const { phase, relation, value, kind } = r;
  switch (r.event) {
    case "work-link":
      if (oneOf(relation, ["predecessor", "envelope"])) return only(r, [...workBase, "relation", "relatedJobOwner", "relatedJob"]) &&
        workId(r.relatedJob) && workId(r.relatedJobOwner);
      if (relation === "sample") return only(r, [...workBase, "relation", "value", "sampleOwner"]) &&
        workId(value) && (r.sampleOwner === undefined || workId(r.sampleOwner));
      return only(r, [...workBase, "relation", "value"]) &&
        (relation === "label" ? processCode(value) : oneOf(relation, ["file", "track", "segment"]) ? ordinal(value) :
          oneOf(relation, ["source", "output", "run", "claim", "resource"]) && workId(value));
    case "work-range":
      return oneOf(r.coordinate, ["file", "piece"]) && ordinal(r[r.coordinate]) &&
        only(r, [...workBase, "source", "coordinate", r.coordinate, "from", "to", "phase", "attempt", "demand", "availableAt"]) &&
        (phase === "arrival-projected" ? r.producer === "worker" && r.coordinate === "file" && number(r.availableAt) : r.availableAt === undefined) &&
        (!(verified.includes(phase) || written.includes(phase)) || r.producer === "worker" && r.coordinate === "piece") &&
        (!selections.includes(phase) || r.producer === "worker" && r.coordinate === "file") &&
        (!residency.includes(phase) || r.producer === "worker" || r.coordinate === "file") &&
        workId(r.source) && ordinal(r.from) && ordinal(r.to) && r.from < r.to &&
        (physical.includes(phase) ? workId(r.attempt) : r.attempt === undefined &&
          oneOf(phase, ["demand-add", "demand-remove", "selected", "deselected", "verified", "written", "write-failed", "readable", "withdrawn", "retained", "arrival-projected"])) &&
        (r.demand === undefined ? !["demand-add", "demand-remove"].includes(phase) : workId(r.demand));
    case "work-claim":
      return only(r, [...workBase, "claim", "resource", "kind", "phase", "amount", "unit", "reason"]) &&
        workId(r.claim) && workId(r.resource) && oneOf(kind, ["memory", "storage", "slot"]) &&
        oneOf(phase, ["requested", "granted", "held", "refused", "unknown", "reused", "withdrawn", "released"]) &&
        (r.amount === undefined ? r.unit === undefined : ordinal(r.amount) && oneOf(r.unit, ["bytes", "count"])) &&
        (oneOf(phase, ["refused", "unknown", "withdrawn"]) ? boundedReason(r.reason) : r.reason === undefined);
    case "work-member":
      return only(r, [...workBase, "resource", "scope", "kind", "phase"]) && workId(r.resource) && workId(r.scope) &&
        oneOf(kind, ["active", "competing"]) && oneOf(phase, ["join", "leave"]);
    case "work-service":
      return validWorkService(r);
    default:
      return false;
  }
}

function ownsWorkRange(row, process) {
  const { phase, producer, coordinate } = row;
  if (selections.includes(phase)) return process === "W7";
  if (verified.includes(phase)) return process === "W8";
  if (written.includes(phase)) return process === "W9";
  if (residency.includes(phase)) return producer === "worker"
    ? process === "W9" || process === "W10" && coordinate === "file"
    : oneOf(process, ["Memory", "Header", "Stretch"]);
  return phase !== "arrival-projected" || process === "W10";
}

function acceptWorkAttempt(attempts, row) {
  const prior = attempts.get(row.attempt);
  if (row.phase === "requested") {
    if (prior) return false;
    attempts.set(row.attempt, { request: row });
    return true;
  }
  if (!prior || prior.ended) return false;
  const { request } = prior;
  if (request.job !== row.job || request.source !== row.source || request.coordinate !== row.coordinate ||
      request[row.coordinate] !== row[row.coordinate] || row.from < request.from || row.to > request.to) return false;
  prior.ended = true;
  return true;
}

const OBSERVATION_EVENTS = new Set(["readiness-observation", "subtitle-observation", "frame-observation", "display-observation"]);
const OBSERVATION_SCOPE = ["page", "action", "revision", "consumer", "seekId", "request"];
const optional = (record, fields, check) => fields.every(key => record[key] === undefined || check(record[key]));
const materialId = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const cueStamp = value => typeof value === "string" && /^[-0-9A-Z_a-z]{16}$/.test(value);
export const SUBTITLE_MAX_PUBLICATION_RECORDS = 32;
// The full installation envelope can contain seven 128-character identities and two optional labels.
export const SUBTITLE_MAX_INSTALLATION_RECORDS = 3;

function validPublication(record) {
  const { material, track, cueRevision, cueCount, records, truncated } = record;
  return record.producer === "proxy" && only(record, [...BASE, "material", "track", "cueRevision", "cueCount", "records", "truncated"]) &&
    materialId(material) && ordinal(track) && ordinal(cueRevision) && cueRevision > 0 && ordinal(cueCount) && cueCount > 0 &&
    Array.isArray(records) && records.length <= SUBTITLE_MAX_PUBLICATION_RECORDS && records.length <= cueCount &&
    [...records].every(pair => Array.isArray(pair) && pair.length === 2 && ordinal(pair[0]) && cueStamp(pair[1])) &&
    new Set(records.map(([row]) => row)).size === records.length &&
    (records.length < cueCount ? truncated === true : truncated === undefined);
}

function validInstallation(record) {
  const { changedCues, records, unlinkedCues, truncated } = record;
  if ([changedCues, records, unlinkedCues, truncated].every(value => value === undefined)) return true;
  return record.phase === "installed" && ordinal(changedCues) && changedCues > 0 && ordinal(unlinkedCues) &&
    ordinal(record.cueCount) && record.cueCount <= changedCues && ordinal(record.track) &&
    Array.isArray(records) && records.length <= SUBTITLE_MAX_INSTALLATION_RECORDS && records.length + unlinkedCues === changedCues &&
    [...records].every(item => Array.isArray(item) && item.length === 3 && materialId(item[0]) && ordinal(item[1]) && cueStamp(item[2])) &&
    new Set(records.map(item => JSON.stringify(item))).size === records.length &&
    (truncated === undefined || truncated === true && unlinkedCues > 0);
}


function validObservationScope(record) {
  return ownAction(record) && ordinal(record.revision) &&
    optional(record, ["consumer"], opaque) && seekName(record.seekId) &&
    optional(record, ["request"], identity);
}

function validProxyObservation(record) {
  const { event, phase, serviceStart, serviceEnd, at, request } = record;
  if (record.producer !== "proxy" || !identity(request)) return false;
  const noService = serviceStart === undefined && serviceEnd === undefined;
  const service = number(serviceStart) && number(serviceEnd) && serviceStart <= serviceEnd && serviceEnd <= at;
  const fields = [...BASE, ...OBSERVATION_SCOPE, "phase", "serviceStart", "serviceEnd"];
  if (event === "readiness-observation") {
    const { delayOrigin, delaySeconds, result, subtitle } = record;
    if (!oneOf(phase, ["computed", "running", "retained", "stale", "skipped", "failed"]) ||
        !only(record, [...fields, "result", "delayOrigin", "delaySeconds", "ready", "subtitle",
          "position", "continuity", "reason", "predecessor", "bufferedSeconds", "reserveSeconds", "neededSeconds"]) ||
        !optional(record, ["ready"], value => typeof value === "boolean") ||
        !optional(record, ["position", "continuity", "bufferedSeconds", "reserveSeconds", "neededSeconds"], number) ||
        !optional(record, ["reason", "predecessor"], opaque) ||
        (record.predecessor !== undefined && (phase !== "retained" || record.predecessor === result)) ||
        (phase === "skipped" ? result !== undefined : !opaque(result))) return false;
    if (subtitle !== undefined && (!object(subtitle) || !only(subtitle, ["state", "track", "selection"]) ||
      !oneOf(subtitle.state, ["off", "unknown", "pending", "ready"]) ||
      (subtitle.state === "off" ? subtitle.track !== undefined : !ordinal(subtitle.track)) ||
      !optional(subtitle, ["selection"], opaque))) return false;
    if (phase === "computed" ? !service : !noService) return false;
    return oneOf(phase, ["computed", "retained", "failed"])
      ? (delayOrigin === undefined ? delaySeconds === undefined : number(delayOrigin) && delayOrigin <= at &&
        (delaySeconds === undefined || number(delaySeconds)))
      : delayOrigin === undefined && delaySeconds === undefined;
  }
  if (event !== "subtitle-observation" ||
    !oneOf(phase, ["list", "read", "missing", "published", "unchanged", "rejected", "stale", "failed", "index-pending"]) ||
    !only(record, [...fields, "track", "selection", "packets", "ranges", "cues", "rangeCount", "truncated", "packetIds", "cueRevision", "material"]) ||
    !ordinal(record.track) || !opaque(record.selection) || !optional(record, ["packets", "cues", "rangeCount", "cueRevision"], ordinal) ||
    !optional(record, ["truncated"], value => value === true) ||
    !optional(record, ["ranges"], validOpeningIntervals)) return false;
  if (record.material !== undefined && (phase !== "published" || !materialId(record.material))) return false;
  if (phase === "published" && (!(record.cues > 0) || !(record.cueRevision > 0))) return false;
  if (phase === "list" && (!ordinal(record.packets) || !Array.isArray(record.ranges))) return false;
  if (phase === "missing" && !record.ranges?.length) return false;
  if (record.packetIds !== undefined && (!Array.isArray(record.packetIds) ||
      record.packetIds.length > OPENING_MAX_INTERVALS_PER_RECORD || ![...record.packetIds].every(ordinal) ||
      new Set(record.packetIds).size !== record.packetIds.length || record.packetIds.length > record.packets)) return false;
  return phase === "read" ? service && record.packets > 0 : noService;
}

const displayLabel = value => typeof value === "string" &&
  /^(?:\d{1,9}\.\d{1,3} seconds|\d{1,9} seconds?|\d{1,9} minutes?(?: \d{1,9} seconds?)?|\d{1,9} hours?(?: \d{1,9} minutes?)?) until playback$|^\d{1,9} s$/.test(value);

function validBrowserObservation(record) {
  const { event, phase } = record;
  if (record.producer !== "browser" || record.page !== record.incarnation) return false;
  const fields = [...BASE, ...OBSERVATION_SCOPE, "phase"];
  const flags = value => typeof value === "boolean";
  switch (event) {
    case "frame-observation":
      return (phase !== "confirmed" || number(record.frameAt) && number(record.confirmedAt) &&
          record.frameAt <= record.confirmedAt && number(record.mediaTime) && ordinal(record.presentedFrames)) &&
        oneOf(phase, ["intent", "report-skipped", "report-scheduled", "report-woken", "report-dispatched",
        "report-acknowledged", "hold", "permission", "play", "playing", "callback", "candidate", "confirmed", "disposition",
        "loader-stop", "loader-restart", "seek-command", "media-event"]) &&
        only(record, [...fields, "startedAt", "targetSeconds", "prepared", "reportRequired", "ranges", "audioRanges",
          "audioRequirement", "selectedAudioTrack", "frameAt", "confirmedAt", "mediaTime", "presentedFrames",
          "audioDecodedBytes", "audioBaseline", "audioDelta", "paused", "seeking", "state", "reason", "outcome",
          "dueAt", "owner", "holds", "dependency", "rangeCount", "audioRangeCount", "videoCovered", "audioCovered"]) &&
        optional(record, ["startedAt", "frameAt", "confirmedAt"], value => number(value) && value <= record.at) &&
        optional(record, ["targetSeconds", "mediaTime", "dueAt"], number) &&
        optional(record, ["presentedFrames", "audioDecodedBytes", "audioBaseline", "audioDelta", "rangeCount", "audioRangeCount"], ordinal) &&
        optional(record, ["prepared", "reportRequired", "paused", "seeking", "videoCovered", "audioCovered"], flags) &&
        optional(record, ["audioRequirement", "state", "reason", "outcome", "owner"], opaque) &&
        optional(record, ["selectedAudioTrack", "dependency"], reference) &&
        optional(record, ["ranges", "audioRanges"], validObservationRanges) &&
        optional(record, ["holds"], value => Array.isArray(value) && value.length <= OPENING_MAX_INTERVALS_PER_RECORD &&
          [...value].every(opaque));
    case "readiness-observation":
      return oneOf(phase, ["requested", "received", "evaluated", "scheduled", "woken", "released", "ended"]) &&
        only(record, [...fields, "gate", "ready", "reason", "delaySeconds", "stored", "requestedAt", "receivedAt",
          "evaluatedAt", "proxyMs", "transitMs", "statedAgeMinMs", "statedAgeMaxMs", "dueAt", "outcome",
          ...(phase === "evaluated" ? ["verdict"] : [])]) &&
        optional(record, ["verdict"], opaque) &&
        optional(record, ["gate", "reason", "outcome"], opaque) && optional(record, ["ready", "stored"], flags) &&
        optional(record, ["requestedAt", "receivedAt", "evaluatedAt"], value => number(value) && value <= record.at) &&
        optional(record, ["delaySeconds", "proxyMs", "transitMs", "statedAgeMinMs", "statedAgeMaxMs", "dueAt"], number);
    case "subtitle-observation":
      return oneOf(phase, ["installed", "selection", "veto"]) &&
        only(record, [...fields, "track", "selection", "fileIndex", "cueCount", "reason", "outcome", "changedCues", "records", "unlinkedCues", "truncated"]) &&
        validInstallation(record) &&
        optional(record, ["track", "fileIndex", "cueCount"], ordinal) &&
        optional(record, ["selection", "reason", "outcome"], opaque);
    case "display-observation":
      return (phase !== "rendered" || record.visible === true && displayLabel(record.label) && record.rawSeconds > 0 &&
          ordinal(record.forecastRevision) && reference(record.overlaySequence) && number(record.deadline) &&
          typeof record.paintObserved === "boolean") &&
        oneOf(phase, ["rendered", "cleared", "unshown", "miss"]) &&
        only(record, [...fields, "forecastRevision", "deadline", "rawSeconds", "label", "visible", "paintObserved",
          "frameAt", "reason", "overlaySequence"]) &&
        optional(record, ["forecastRevision"], ordinal) && optional(record, ["overlaySequence"], reference) &&
        optional(record, ["deadline", "rawSeconds", "frameAt"], number) &&
        optional(record, ["label"], displayLabel) &&
        optional(record, ["visible", "paintObserved"], flags) && optional(record, ["reason"], opaque);
    default:
      return false;
  }
}

function validObservationRanges(value) {
  return Array.isArray(value) && value.length <= OPENING_MAX_INTERVALS_PER_RECORD &&
    [...value].every(pair => Array.isArray(pair) && pair.length === 2 && number(pair[0]) &&
      number(pair[1]) && pair[0] < pair[1]);
}

function validateVariant(record) {
  if (record.event === "capture-checkpoint") return validateCaptureCheckpoint(record);
  if (record.event === "subtitle-publication") return validPublication(record);
  if (FORECAST_PREDICTION_EVENTS.includes(record.event)) return validateForecastPrediction(record);
  if (OBSERVATION_EVENTS.has(record.event)) return validObservationScope(record) &&
    (record.producer === "browser" ? validBrowserObservation(record) : validProxyObservation(record));
  if (isDeliveryEvent(record.event)) return validateDeliveryRecord(record);
  if (OPENING_EVENTS.has(record.event)) return validateOpening(record);
  if (record.producer === "relay" && !oneOf(record.event, ["stream", "loss", "discontinuity"])) return false;
  const { event, phase, outcome } = record;
  if (workEvents.has(event)) return validWork(record);
  switch (event) {
    case "stream":
      return only(record, [...BASE, "phase", "highWater"]) && oneOf(phase, ["begin", "end"]) &&
        (phase === "begin" ? record.sequence === 1 && record.highWater === undefined : record.highWater === record.sequence);
    case "input":
      return only(record, [...BASE, "page", "input", "kind", "originAt", "phase", "outcome", "endedAt"]) &&
        opaque(record.page) && opaque(record.input) && number(record.originAt) &&
        oneOf(record.kind, ["open", "playlist", "seek", "switch"]) && oneOf(phase, ["begin", "end"]) &&
        (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        (record.endedAt === undefined || number(record.endedAt) && record.endedAt >= record.originAt);
    case "action":
      return only(record, [...BASE, "page", "action", "revision", "originAt", "phase", "outcome", "kind", "endedAt"]) &&
        ownAction(record) && ordinal(record.revision) && number(record.originAt) &&
        oneOf(phase, ["begin", "revise", "end"]) && (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        (record.endedAt === undefined || number(record.endedAt) && record.endedAt >= record.originAt) &&
        (record.kind === undefined || oneOf(record.kind, ["open", "playlist", "seek", "switch", "retry", "reconnect"]));
    case "identity":
      return only(record, [...BASE, "page", "action", "revision", "seekId", "relation", "value", ...RELATIONS]) &&
        ownAction(record) && (record.revision === undefined || ordinal(record.revision)) &&
        (record.seekId === undefined || seekName(record.seekId)) &&
        (record.relation === undefined || RELATIONS.includes(record.relation) && identity(record.value)) &&
        RELATIONS.every(key => record[key] === undefined || identity(record[key])) &&
        (record.relation !== undefined || RELATIONS.some(key => record[key] !== undefined));
    case "job":
      return only(record, [...BASE, "job", "process", "resource", "phase", "outcome", "blocker", "predecessor", "jobOwner", "cache", "competing", "reason"]) &&
        (record.reason === undefined || boundedReason(record.reason)) &&
        opaque(record.job) && processCode(record.process) && opaque(record.resource) &&
        oneOf(phase, ["demand", "queue", "eligible", "start", "begin", "suspend", "resume", "end", "cache"]) &&
        (phase === "end" ? OUTCOMES.has(outcome) : outcome === undefined) &&
        ["blocker", "predecessor", "jobOwner", "competing"].every(key => record[key] === undefined || opaque(record[key])) &&
        (record.cache === undefined || oneOf(record.cache, ["hit", "miss", "joined", "unknown"]));
    case "dependency":
      return only(record, [...BASE, "jobOwner", "job", "page", "action", "phase", "relation", "child", "revision"]) &&
        ownAction(record) && opaque(record.jobOwner) && opaque(record.job) &&
        oneOf(phase, ["attach", "detach", "satisfy"]) &&
        (record.revision === undefined || ordinal(record.revision)) &&
        (record.relation === undefined || oneOf(record.relation, ["demand", "predecessor", "envelope"])) &&
        (record.child === undefined || opaque(record.child));
    case "cache":
      return only(record, [...BASE, "page", "action", "resource", "cache"]) &&
        ["proxy", "worker"].includes(record.producer) && ownAction(record) && opaque(record.resource) && oneOf(record.cache, ["hit", "miss", "joined", "unknown"]);
    case "quantity": {
      const fields = ["total", "done", "remaining", "activeMs", "sampleStart", "sampleEnd"];
      return only(record, [...BASE, "job", "unit", ...fields, "provenance", "reason"]) &&
        opaque(record.job) && PROJECTION.has(record.provenance) && (record.unit === undefined || unit(record.unit)) &&
        (record.provenance === "unavailable" ? boundedReason(record.reason) && fields.every(key => record[key] === undefined) :
          record.provenance === "inapplicable" ? fields.every(key => record[key] === undefined) && record.reason === undefined :
            unit(record.unit) && fields.every(key => number(record[key])) && record.sampleStart <= record.sampleEnd &&
            record.sampleEnd <= record.at && validServiceProgress(record) && record.reason === undefined);
    }
    case "clock-witness":
      return only(record, [...BASE, ...CONTEXT, "owner", "epoch", "phase", "boundaryAt"]) &&
        readTraceClock(Object.fromEntries([...CONTEXT, "owner", "epoch"].map(key => [key, record[key]]))) !== null &&
        number(record.boundaryAt) && record.boundaryAt <= record.at &&
        (record.producer === "browser" ? record.incarnation === record.page && oneOf(phase, ["send", "receipt"]) :
          record.producer === "proxy" && record.incarnation === record.owner && oneOf(phase, ["accept", "prepare"]));
    case "clock":
      return only(record, [...BASE, ...CONTEXT, "epoch", "owner", "receivedAt", "captureStart", "captureEnd", "preparedAt",
        "sentAt", "receiptAt", "ageMinMs", "ageMaxMs", "reason"]) &&
        ownAction(record) && identity(record.request) && ordinal(record.revision) && seekName(record.seekId) &&
        (record.consumer === undefined || opaque(record.consumer)) && epoch(record.epoch) && opaque(record.owner) && validClock(record);
    case "loss":
    case "discontinuity":
      return only(record, [...BASE, "reason", "count", "owner"]) && OPENING_REASON.has(record.reason) &&
        (record.count === undefined || ordinal(record.count)) && (record.owner === undefined || opaque(record.owner));
    default:
      return false;
  }
}

/** Never admits unknown fields or copies arbitrary log messages. */
export function validateActualTrace(record) {
  if (!object(record) || record.version !== 2 || !PRODUCERS.has(record.producer) ||
      !opaque(record.incarnation) || !ordinal(record.sequence) || record.sequence === 0 || !number(record.at)) {
    return { reason: "invalid-envelope" };
  }
  if (record.observedAt !== undefined && (!number(record.observedAt) || record.observedAt < record.at ||
      !(record.producer === "browser" && OBSERVATION_EVENTS.has(record.event) ||
        ["action", "input"].includes(record.event) && record.phase === "end" && record.endedAt === record.at ||
        record.event === "job" && ["start", "begin"].includes(record.phase)))) {
    return { reason: "invalid-capture-time" };
  }
  if (["action", "input"].includes(record.event) && (record.producer !== "browser" || record.page !== record.incarnation)) {
    return { reason: "invalid-action-owner" };
  }
  if (record.event === "dependency" && (!opaque(record.jobOwner) || !opaque(record.job) || !ownAction(record))) {
    return { reason: "missing-identity" };
  }
  if (!validateVariant(record)) return { reason: "invalid-fields" };
  try {
    if (size(record) > MAX_ACTUAL_TRACE_BYTES) return { reason: "size" };
  } catch {
    return { reason: "invalid-fields" };
  }
  if (OPENING_EVENTS.has(record.event) && record.producer !== "browser" && record.attempt !== undefined) {
    return { reason: "invalid-fields" };
  }
  return null;
}

/** A sink receives whole, bounded records; a failed observation is evidence of loss. */
export function createActualTrace({ producer, incarnation = crypto.randomUUID(), now = () => performance.now(), emit }) {
  let sequence = 0;
  let closed = false;
  const make = (event, fields, at) => ({ ...fields, version: 2, producer, incarnation, sequence: ++sequence, at, event });
  const deliver = record => {
    try {
      emit(record);
      return true;
    } catch {
      // The allocated sequence remains a gap if the sink fails.
      return false;
    }
  };
  const invalid = (at, slot) => deliver({ version: 2, producer, incarnation, sequence: slot, at, event: "loss", reason: "invalid-context", count: 1 });
  return {
    incarnation,
    write(event, fields = {}, captureAt) {
      if (closed) return;
      const observedAt = now();
      if (sequence === 0) deliver(make("stream", { phase: "begin" }, observedAt));
      if (event === "capture-checkpoint") {
        invalid(observedAt, ++sequence);
        return;
      }
      // Confirmation can arrive after the first advancing frame. Preserve the
      // earlier, actually captured frame timestamp without pretending the
      // producer had published the evidence at that instant.
      const at = captureAt === undefined ? observedAt : captureAt;
      const earlier = captureAt !== undefined && captureAt !== observedAt;
      const { observedAt: _claimedObservation, ...details } = fields;
      const record = make(event, earlier ? { ...details, observedAt } : details, at);
      if (!validateActualTrace(record)) {
        if (deliver(record) && (isDeliveryEvent(event) || event === "subtitle-publication" || FORECAST_PREDICTION_EVENTS.includes(event))) return record;
      } else {
        invalid(observedAt, sequence);
      }
    },
    checkpoint(fields) {
      if (closed) return;
      const at = now();
      if (sequence === 0 && !deliver(make("stream", { phase: "begin" }, at))) return;
      const details = producer === "browser" ? readCaptureCheckpointReceipt(fields) : readCaptureCheckpointMarker(fields, producer, incarnation);
      if (!details) {
        invalid(at, ++sequence);
        return;
      }
      const record = make("capture-checkpoint", producer === "browser" ? details : { ...details, highWater: sequence + 1 }, at);
      if (validateActualTrace(record)) invalid(at, sequence);
      else if (deliver(record)) return record;
    },
    close() {
      if (closed) return;
      closed = true;
      if (sequence > 0) deliver(make("stream", { phase: "end", highWater: sequence + 1 }, now()));
    }
  };
}

/** Compare duplicate records structurally, not by serialization key order. */
export function actualTraceRecordKey(record) {
  return JSON.stringify(record, (_key, value) => object(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value);
}

const key = (owner, id) => JSON.stringify([owner, id]);

function indexRecord(index, id, row) {
  if (!index.has(id)) index.set(id, []);
  index.get(id).push(row);
}

function unavailableService(row, reason) {
  const { version, producer, incarnation, sequence, at, event, job, jobOwner, sample, resource, kind, sampleStart, sampleEnd } = row;
  return { version, producer, incarnation, sequence, at, event, sample, resource, kind, sampleStart, sampleEnd,
    ...(job === undefined ? {} : { job, ...(jobOwner === undefined ? {} : { jobOwner }) }), provenance: "unavailable", reason };
}

function earlierReading(row, prior) {
  return !prior || row.sequence < prior.sequence || row.sequence === prior.sequence && row.at < prior.at;
}

function sampleReadings(records, producer, contested, jobs, disputedSlots, reasons) {
  const samples = new Map();
  for (const row of records) {
    if (row.producer !== producer) continue;
    if (row.job !== undefined) {
      const id = key(row.incarnation, row.job);
      if (contested.has(id)) continue;
      const job = jobs.get(id);
      if (job?.events[0].producer !== producer) {
        reasons.add("missing-identity");
        continue;
      }
      if (row.kind === "availability" && row.provenance === "projected" && job.process !== "W10") {
        reasons.add("invalid-fields");
        continue;
      }
    }
    const { at, sequence, ...reading } = row;
    const signature = actualTraceRecordKey(reading);
    const bracket = JSON.stringify([row.resource, row.kind, row.job, row.sampleStart, row.sampleEnd]);
    let sample = samples.get(row.sample);
    if (!sample) {
      sample = { signature, bracket, first: row };
      samples.set(row.sample, sample);
    }
    if (signature !== sample.signature) sample.conflict = true;
    if (bracket !== sample.bracket) sample.disputedBracket = true;
    if (earlierReading(row, sample.first)) sample.first = row;
    if (!disputedSlots.has(key(row.incarnation, sequence)) && earlierReading(row, sample.confirmed)) sample.confirmed = row;
  }
  return samples;
}

function copySampleScope(row, links, copyJobs, disputedSlots) {
  const participants = new Set();
  for (const link of links) {
    const job = copyJobs.get(key(link.incarnation, link.job));
    // The link can arrive late. Compare the physical lifecycle to the sample
    // bracket, not the link time or when the lifecycle was reported.
    if (link.producer !== row.producer || !job || job.resource !== row.resource || job.start.sequence >= link.sequence ||
        job.start.at > row.sampleEnd || job.end && job.end.at < row.sampleStart ||
        disputedSlots.has(key(link.incarnation, link.sequence))) return "invalid-copy-scope";
    participants.add(link.job);
  }
  if (participants.size > row.participantCount) return "invalid-copy-scope";
  if (participants.size < row.participantCount) return "missing-copy-scope";
  return null;
}

export function reconstructActualTrace(records) {
  const reasons = new Set();
  const streams = new Map();
  const jobs = new Map();
  const authority = new Map();
  const contested = new Set();
  const disputedSlots = new Set();
  const disputedJobs = new Set();
  const sampleEvidence = new Map();
  const copyLinks = new Map();
  const edges = [];
  const actions = new Map();
  const identities = [];
  const clocks = [];
  const references = [];
  for (const record of records) {
    const invalid = validateActualTrace(record);
    if (invalid) {
      reasons.add(invalid.reason);
      continue;
    }
    if (record.event === "job") {
      // Inspect every authority assertion, even on a conflicting delivery of
      // the same owner sequence. No first-delivered identity can win.
      const id = key(record.incarnation, record.job);
      const identity = JSON.stringify([record.producer, record.process, record.resource]);
      if (!authority.has(id)) authority.set(id, identity);
      else if (authority.get(id) !== identity) {
        contested.add(id);
        reasons.add("conflicting-job");
      }
    }
    // These assertions must see both sides of a conflicting owner slot.
    if (record.event === "work-service") indexRecord(sampleEvidence, record.incarnation, record);
    if (record.event === "work-link" && record.relation === "sample" &&
        (record.sampleOwner ?? record.incarnation) === record.incarnation) {
      indexRecord(copyLinks, key(record.incarnation, record.value), record);
    }
    let stream = streams.get(record.incarnation);
    if (!stream) {
      stream = new Map();
      streams.set(record.incarnation, stream);
    }
    const previous = stream.get(record.sequence);
    if (previous) {
      if (actualTraceRecordKey(previous) !== actualTraceRecordKey(record)) {
        reasons.add("conflicting-duplicate");
        disputedSlots.add(key(record.incarnation, record.sequence));
        for (const row of [previous, record]) {
          if (row.event === "job") disputedJobs.add(key(row.incarnation, row.job));
        }
      }
      continue;
    }
    stream.set(record.sequence, record);
    if (record.event === "loss" || record.event === "discontinuity") reasons.add(record.reason);
    if (record.event === "job") {
      const id = key(record.incarnation, record.job);
      let job = jobs.get(id);
      if (!job) {
        job = { owner: record.incarnation, job: record.job, process: record.process, resource: record.resource, dependants: [], events: [] };
        jobs.set(id, job);
      }
      job.events.push(record);
    }
    if (record.event === "dependency") edges.push(record);
    if (record.event === "identity") identities.push(record);
    if (record.event === "clock") clocks.push(record);
    if (["cache","job","dependency"].includes(record.event)) references.push(record);
    if (record.event === "action" || record.event === "input") {
      const id = key(record.page, record.action ?? record.input);
      const action = actions.get(id) ?? { page: record.page, action: record.action ?? record.input, events: [] };
      action.events.push(record);
      actions.set(id, action);
    }
  }
  const observations = [];
  const publications = [];
  const workByOwner = new Map();
  const quantities = [];
  for (const [owner, stream] of streams) {
    const ordered = [...stream.values()].sort((a, b) => a.sequence - b.sequence);
    const work = [];
    workByOwner.set(owner, { work, producer: ordered[0].producer });
    const attempts = new Map();
    const terminals = new Set();
    for (const row of ordered) {
      if (row.producer !== ordered[0].producer) continue;
      if (OBSERVATION_EVENTS.has(row.event) && !disputedSlots.has(key(owner, row.sequence))) observations.push(row);
      if (row.event === "subtitle-publication" && !disputedSlots.has(key(owner, row.sequence))) publications.push(row);
      if (row.event === "job" && row.phase === "end") terminals.add(row.job);
      if ((!workEvents.has(row.event) && row.event !== "quantity") || row.event === "work-service") continue;
      const id = row.job && key(row.incarnation, row.job);
      if (contested.has(id)) continue;
      const job = jobs.get(id);
      if (row.job && (!job || job.events[0].producer !== row.producer)) {
        reasons.add("missing-identity");
        continue;
      }
      if (row.event === "quantity") {
        quantities.push(row);
        continue;
      }
      if (row.event === "work-range" && !ownsWorkRange(row, job?.process)) {
        reasons.add("invalid-fields");
        continue;
      }
      if (row.event === "work-range" && physical.includes(row.phase) &&
          (terminals.has(row.job) || !acceptWorkAttempt(attempts, row))) {
        reasons.add("invalid-work-attempt");
        continue;
      }
      if (row.relatedJob && !jobs.has(key(row.relatedJobOwner, row.relatedJob))) reasons.add("missing-identity");
      work.push(row);
    }
    // An outstanding block is a real observation in a live prefix. An
    // owner's terminal edge, however, must not precede the block's outcome.
    for (const { request, ended } of attempts.values()) {
      if (!ended && terminals.has(request.job)) reasons.add("invalid-work-attempt");
    }
    const first = ordered[0];
    const last = ordered.at(-1);
    if (first.event !== "stream" || first.phase !== "begin") reasons.add("missing-begin");
    if (last.event !== "stream" || last.phase !== "end") reasons.add("missing-end");
    if (ordered.filter(record => record.event === "stream").length !== 2) reasons.add("invalid-stream");
    if (ordered.some((record, i) => record.sequence !== i + 1)) reasons.add("sequence-gap");
    if (ordered.some((record, i) => record.producer !== first.producer ||
      i > 0 && (record.observedAt ?? record.at) < (ordered[i - 1].observedAt ?? ordered[i - 1].at))) reasons.add("clock-discontinuity");
  }
  // Only a job's owner can order its lifecycle and demand transitions.
  // An observation from another incarnation cannot supply that ordering.
  const copyJobs = new Map();
  for (const [id, job] of jobs) {
    job.events.sort((a, b) => a.sequence - b.sequence);
    let start = null;
    let end = null;
    let invalid = false;
    let suspended = false;
    for (const event of job.events) {
      if (end) {
        reasons.add("conflicting-terminal");
        invalid = true;
      }
      const phase = event.phase;
      if ((phase === "start" || phase === "begin") && start || phase === "suspend" && (!start || suspended) ||
          phase === "resume" && !suspended || phase === "end" && !start) {
        reasons.add("invalid-job-lifecycle");
        invalid = true;
      }
      if (phase === "start" || phase === "begin") start = event;
      else if (phase === "suspend") suspended = true;
      else if (phase === "resume") suspended = false;
      else if (phase === "end") {
        end = event;
        job.outcome = event.outcome;
      }
    }
    if (!end || !start) reasons.add("incomplete-job");
    // A known start proves the contender existed even if it failed or has
    // not ended. An ambiguous slot or contradictory lifecycle cannot do so.
    if (start && !invalid && !contested.has(id) && !disputedJobs.has(id) &&
        job.events[0].producer === "proxy" && oneOf(job.process, ["Header", "Stretch"]) &&
        job.events.every(event => (event.jobOwner ?? event.incarnation) === event.incarnation)) {
      copyJobs.set(id, { start, end, resource: job.resource });
    }
  }
  const work = [];
  const samples = new Set();
  for (const [owner, stream] of workByOwner) {
    const readings = sampleReadings(sampleEvidence.get(owner) ?? [], stream.producer, contested, jobs, disputedSlots, reasons);
    for (const sample of readings.values()) {
      const row = sample.confirmed ?? sample.first;
      const id = key(owner, row.sample);
      if (sample.conflict) reasons.add("conflicting-sample");
      if (sample.disputedBracket) continue;
      samples.add(id);
      if (sample.conflict || !sample.confirmed) {
        stream.work.push(unavailableService(row, "unavailable"));
      } else {
        const scope = isCopyBusyPeriod(row) ? copySampleScope(row, copyLinks.get(id) ?? [], copyJobs, disputedSlots) : null;
        if (scope) reasons.add(scope);
        stream.work.push(scope ? unavailableService(row, scope === "missing-copy-scope" ? "not-observed" : "unavailable") : row);
      }
    }
    if (readings.size) stream.work.sort((a, b) => a.sequence - b.sequence);
    for (const row of stream.work) work.push(row);
  }
  for (const row of work) {
    if (row.relation === "sample" && !samples.has(key(row.sampleOwner ?? row.incarnation, row.value))) reasons.add("missing-identity");
  }
  for (const action of actions.values()) {
    action.events.sort((a, b) => a.sequence - b.sequence);
    const first = action.events[0];
    const last = action.events.at(-1);
    if (first.phase !== "begin" || last.phase !== "end") reasons.add("incomplete-action");
    if (action.events.some(record => record.incarnation !== first.incarnation || record.originAt !== first.originAt)) reasons.add("conflicting-action-origin");
    let revision = first.revision ?? 0;
    let terminal = null;
    for (const [index, event] of action.events.entries()) {
      if (index === 0) continue;
      if (event.phase === "begin") {
        reasons.add("conflicting-terminal");
        continue;
      }
      if (event.phase === "revise") {
        if (event.revision <= revision) {
          reasons.add("invalid-action-revision");
          continue;
        }
        if (terminal !== null && (event.kind !== "retry" || !["failed", "timeout", "no-frame"].includes(terminal))) {
          reasons.add("conflicting-terminal");
          continue;
        }
        revision = event.revision;
        terminal = null;
      } else {
        if (event.revision !== undefined && event.revision !== revision) {
          reasons.add("invalid-action-revision");
          continue;
        }
        if (terminal !== null) {
          reasons.add("conflicting-terminal");
          continue;
        }
        if (event.phase === "end") terminal = event.outcome;
      }
    }
    if (terminal === null) reasons.add("incomplete-action");
  }
  const requestKeys = new Set();
  for (const record of identities) {
    if (!actions.has(key(record.page, record.action))) reasons.add("missing-identity");
    const input = record.input ?? (record.relation === "input" ? record.value : undefined);
    if (input !== undefined && !actions.has(key(record.page, input))) reasons.add("missing-identity");
    const request = record.request ?? (record.relation === "request" ? record.value : undefined);
    if (request !== undefined && !disputedSlots.has(key(record.incarnation, record.sequence))) requestKeys.add(JSON.stringify([record.page, record.action, record.revision, record.seekId ?? null, request]));
    for (const relation of ["parent","child"]) {
      const related = record[relation] ?? (record.relation === relation ? record.value : undefined);
      if (related !== undefined && !jobs.has(key(record.incarnation, related))) reasons.add("missing-identity");
    }
  }
  // Sort only inside an emitter stream; a dependent's attach/detach belongs
  // to that job owner. No lexical or temporal preference between producers.
  edges.sort((a, b) => a.incarnation.localeCompare(b.incarnation) || a.sequence - b.sequence);
  const linked = new Map();
  for (const edge of edges) {
    const job = jobs.get(key(edge.jobOwner, edge.job));
    if (!job || !actions.has(key(edge.page, edge.action))) {
      reasons.add("missing-identity");
      if (!job) continue;
    }
    if (edge.incarnation !== edge.jobOwner) {
      reasons.add("ambiguous-dependency-owner");
      continue;
    }
    const relation = JSON.stringify([edge.jobOwner, edge.job, edge.page, edge.action]);
    const attached = linked.get(relation) === true;
    const terminal = job.events.find(event => event.phase === "end");
    if (edge.phase === "attach") {
      if (attached || terminal && edge.sequence > terminal.sequence) reasons.add("invalid-dependency");
      linked.set(relation, true);
      if (!job.dependants.some(d => d.page === edge.page && d.action === edge.action)) job.dependants.push({ page: edge.page, action: edge.action });
    } else if (edge.phase === "detach") {
      if (!attached) reasons.add("invalid-dependency");
      linked.set(relation, false);
      job.dependants = job.dependants.filter(d => d.page !== edge.page || d.action !== edge.action);
    } else {
      if (!attached || !terminal || terminal.outcome !== "success" || edge.sequence <= terminal.sequence) reasons.add("invalid-dependency");
      linked.set(relation, false);
    }
  }
  if ([...linked.values()].some(Boolean)) reasons.add("unresolved-dependency");
  for (const record of references) {
    if (record.event === "cache" && !actions.has(key(record.page, record.action))) reasons.add("missing-identity");
    for (const field of ["predecessor","child","blocker","competing"]) {
      if (record[field] !== undefined && !jobs.has(key(record.jobOwner ?? record.incarnation, record[field]))) reasons.add("missing-identity");
    }
  }
  const latestClock = new Map();
  clocks.sort((a, b) => a.incarnation.localeCompare(b.incarnation) || a.sequence - b.sequence);
  for (const record of clocks) {
    if (!requestKeys.has(JSON.stringify([record.page, record.action, record.revision, record.seekId, record.request]))) reasons.add("missing-identity");
    if (record.reason) {
      reasons.add(record.reason);
      continue;
    }
    const owner = JSON.stringify([record.incarnation, record.page, record.action, record.owner, record.epoch]);
    const previous = latestClock.get(owner);
    if (previous && (record.receiptAt < previous.receiptAt || record.captureEnd < previous.captureEnd)) reasons.add("stale");
    latestClock.set(owner, record);
  }
  const resultOrigins = new Set();
  const resolvedRuns = new Set();
  for (const row of observations) {
    if (row.event !== "readiness-observation" || row.producer !== "proxy") continue;
    if (row.phase === "computed" || row.phase === "failed" && row.ready === false &&
        row.delayOrigin !== undefined && row.delaySeconds > 0) resultOrigins.add(key(row.incarnation, row.result));
    const completed = row.phase === "retained" ? row.predecessor :
      ["computed", "failed", "stale"].includes(row.phase) ? row.result : undefined;
    if (completed) resolvedRuns.add(key(row.incarnation, completed));
  }
  const publicationRecords = new Map();
  const publicationIds = new Map();
  const subtitleLinks = [];
  const indexPublication = (index, id, row) => {
    const values = index.get(id) ?? [];
    values.push(row);
    index.set(id, values);
  };
  for (const row of publications) {
    indexPublication(publicationIds, JSON.stringify([row.incarnation, row.material, row.track, row.cueRevision]), row);
    for (const [record, stamp] of row.records) indexPublication(publicationRecords, JSON.stringify([row.material, record, stamp]), row);
  }
  for (const row of observations) {
    const { page, action, revision, seekId, request } = row;
    if (!actions.get(key(page, action))?.events.some(event => (event.revision ?? 0) === revision &&
          !disputedSlots.has(key(event.incarnation, event.sequence))) ||
        request !== undefined && !requestKeys.has(JSON.stringify([page, action, revision, seekId, request]))) {
      reasons.add("missing-identity");
    }
    if (row.event === "readiness-observation" && row.producer === "proxy") {
      const result = key(row.incarnation, row.result);
      if (row.phase === "retained" && !resultOrigins.has(result) ||
          row.phase === "running" && !resolvedRuns.has(result)) reasons.add("missing-readiness-result");
    }
    if (row.event === "subtitle-observation" && row.producer === "browser" && row.phase === "installed") {
      if (!row.changedCues || row.unlinkedCues || row.truncated) reasons.add("unresolved-subtitle-publication");
      for (const locator of row.records ?? []) {
        const candidates = publicationRecords.get(JSON.stringify(locator)) ?? [];
        if (candidates.length !== 1 || candidates[0].track !== row.track) {
          reasons.add("unresolved-subtitle-publication");
          continue;
        }
        const publication = candidates[0];
        if (publicationIds.get(JSON.stringify([publication.incarnation, publication.material, publication.track, publication.cueRevision])).length !== 1) {
          reasons.add("unresolved-subtitle-publication");
          continue;
        }
        subtitleLinks.push({ page, action, revision, seekId, sequence: row.sequence, locator,
          owner: publication.incarnation, cueRevision: publication.cueRevision, publicationSequence: publication.sequence });
      }
    }
    if (row.event === "subtitle-observation" && row.producer === "proxy" && row.phase === "published" && row.material !== undefined) {
      const candidates = publicationIds.get(JSON.stringify([row.incarnation, row.material, row.track, row.cueRevision])) ?? [];
      if (candidates.length !== 1 || candidates[0].sequence >= row.sequence || candidates[0].cueCount !== row.cues) {
        reasons.add("unresolved-subtitle-publication");
      }
    }
  }
  if (!streams.size) reasons.add("missing-stream");
  return { complete: reasons.size === 0, reasons: [...reasons], jobs: [...jobs.values()], actions: [...actions.values()], identities, work, quantities, observations, publications, subtitleLinks };

}
