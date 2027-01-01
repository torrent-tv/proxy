/** Closed dictionary for the observation-only prediction variants of actual trace v2. */
import { isNativeTraceEpoch, isOpeningId, OPENING_ROW_IDS, ownsOpeningRow, readActualContext } from "./actual-trace.js";
import { DELIVERY_ROW_IDS } from "./delivery-trace.js";

const words = text => text.split(/\s+/);
const within = text => {
  const values = new Set(words(text));
  return value => values.has(value);
};
const id = value => isOpeningId(value);
const atomId = value => id(value) && value.length <= 32;
const ordinal = value => Number.isSafeInteger(value) && value >= 0;
const locator = value => id(value) || ordinal(value);
export const predictionMark = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const epoch = value => isNativeTraceEpoch(value) && predictionMark(Number(value));
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value, fields) => object(value) && Object.keys(value).every(key => fields.includes(key));
const optional = (value, key, check) => value[key] === undefined || check(value[key]);

export const MAX_FORECAST_PREDICTION_ATOMS = 128;
export const MAX_FORECAST_PREDICTION_PREDECESSORS = 8;
export const FORECAST_PREDICTION_EVENTS = Object.freeze(words("prediction-cut prediction-atom prediction-bind prediction-reference"));
export const FORECAST_CONTEXT = Object.freeze(words("page action revision consumer seekId request"));
export const BROWSER_PREDICTION_OPERATIONS = Object.freeze(words("video audio metadata gate report holds permission presentation"));
export const isPredictionKind = within("proxy-continuity proxy-startup browser-frame");
const base = words("version producer incarnation sequence at event");
const scopeFields = [...FORECAST_CONTEXT, "generation", "attempt"];
const producers = within("browser proxy worker");
const availability = within("known unknown inapplicable external");
const emptyWork = within("unknown inapplicable");
const sealReason = within("overflow capture-gap truncated");
const reason = within(`missing-identity missing-predecessor missing-resource missing-request missing-bracket missing-actual ambiguous-identity
scope-mismatch clock-epoch clock-discontinuity outside-bracket unsupported-schedule unavailable model-unavailable not-observed not-required
already-held externally-paused superseded cancelled failed timeout no-frame post-outcome-cut overflow capture-gap truncated
startup-work-records-unavailable startup-work-identity-invalid startup-work-action-mismatch startup-work-predecessor-unknown
startup-work-predecessor-unavailable startup-work-remaining-unknown startup-work-service-unknown startup-work-service-mismatch
startup-work-service-lane-unavailable startup-work-time-unrepresentable startup-work-order-invalid startup-work-coverage-incomplete startup-external-wait
first-required-media-ranges-unavailable source-input-ranges-unavailable source-measurement-unavailable source-arrival-unknown
download-rate-unavailable encoder-input-path-unknown encoder-memory-admission-pending encoder-memory-charge-unavailable copy-service-unavailable
run-open-unavailable init-size-unavailable segment-size-unavailable link-rate-unavailable fragment-load-to-parse-distribution-unavailable
append-request-to-ack-distribution-unavailable video-range-unavailable audio-range-unavailable audio-inventory-unavailable metadata-unavailable
readiness-observation-unavailable seek-report-unavailable hold-release-unavailable play-permission-unavailable audio-decoder-evidence-unavailable
decode-presentation-service-unavailable decode-presentation-forecast-expired service-not-advancing`);
const operation = within(`startup-work range-merge source-arrival download planned-arrival run-admission run-open header-copy stretch-copy
production delivery fragment-load-to-parse append-to-ack page-processing first-required-completion continuity-gate subtitle-gate ${BROWSER_PREDICTION_OPERATIONS.join(" ")}`);
const unit = within("input-ranges bytes bits pieces segments frames items requests packets operations count samples files ms seconds");
const fields = (record, body) => only(record, [...base, ...body]);
const because = (value, states) => only(value, ["state", "reason"]) && states(value.state) && reason(value.reason);

export const forecastContext = scope => readActualContext(Object.fromEntries(FORECAST_CONTEXT.map(key => [key, scope[key]])));

function validScope(record, requestRequired = false) {
  const { scope } = record;
  return only(scope, scopeFields) && id(scope.page) && id(scope.action) && ordinal(scope.revision) &&
    (record.producer !== "browser" || scope.page === record.incarnation) &&
    optional(scope, "consumer", id) && optional(scope, "seekId", value => value === null || id(value)) &&
    optional(scope, "generation", locator) && optional(scope, "attempt", id) &&
    (scope.request !== undefined || requestRequired ? forecastContext(scope) !== null : true);
}

function paired(value, lower, upper) {
  return value[lower] === undefined && value[upper] === undefined ||
    predictionMark(value[lower]) && predictionMark(value[upper]) && value[lower] <= value[upper];
}

function validEndpoint(endpoint, cut) {
  if (!only(endpoint, words("earliestAt latestAt pointAt releaseEarliestAt releaseLatestAt support")) ||
      !paired(endpoint, "earliestAt", "latestAt") || !paired(endpoint, "releaseEarliestAt", "releaseLatestAt")) return false;
  const { pointAt, earliestAt, latestAt, support } = endpoint;
  return (pointAt === undefined || cut.state === "known" &&
    predictionMark(pointAt) && earliestAt <= pointAt && pointAt <= latestAt) &&
    (support === undefined || only(support, words("startedAt samples immediateProbability minimumMs maximumMs")) &&
      predictionMark(support.startedAt) && support.startedAt <= cut.captureAt &&
      ordinal(support.samples) && support.samples > 0 &&
      predictionMark(support.immediateProbability) && support.immediateProbability <= 1 &&
      predictionMark(support.minimumMs) && predictionMark(support.maximumMs) && support.minimumMs <= support.maximumMs);
}

function validCut(record) {
  const { phase, atoms, state, kind, producer, captureAt, originAt, result, report, endpoint, forecastRevision, actionOriginAt } = record;
  if (!["browser", "proxy"].includes(producer) || !id(record.cut) ||
      !ordinal(atoms) || atoms > MAX_FORECAST_PREDICTION_ATOMS) return false;
  if (phase === "seal") return fields(record, words("phase cut atoms state reason")) &&
    (state === "complete" ? atoms > 0 && record.reason === undefined : state === "incomplete" && sealReason(record.reason));
  if (phase !== "begin" || !fields(record, words("phase cut kind scope epoch captureAt originAt atoms state reason result actionOriginAt forecastRevision report endpoint")) ||
      !isPredictionKind(kind) || !validScope(record, producer === "proxy") ||
      !epoch(record.epoch) || !predictionMark(originAt) || !predictionMark(captureAt) || originAt > captureAt || captureAt > record.at ||
      !availability(state) || (state === "known" ? record.reason !== undefined || atoms === 0 : !reason(record.reason))) return false;
  if (producer === "proxy") return kind !== "browser-frame" && [actionOriginAt, forecastRevision, report, endpoint].every(value => value === undefined) &&
    (kind === "proxy-continuity" ? id(result) : result === undefined);
  return kind === "browser-frame" && result === undefined && predictionMark(actionOriginAt) && actionOriginAt <= originAt &&
    ordinal(forecastRevision) && forecastRevision > 0 && only(report, words("state required remainingMs")) &&
    ["not-scheduled", "pending", "settled", "unknown"].includes(report.state) && typeof report.required === "boolean" &&
    optional(report, "remainingMs", predictionMark) && validEndpoint(endpoint, record);
}

function validPredecessors(predecessors, atom) {
  if (predecessors?.state !== "known") return because(predecessors, state => state === "unknown");
  const atoms = predecessors.atoms;
  return only(predecessors, ["state", "atoms"]) && Array.isArray(atoms) &&
    atoms.length <= MAX_FORECAST_PREDICTION_PREDECESSORS && Object.keys(atoms).length === atoms.length &&
    [...atoms].every(value => atomId(value) && value !== atom) && new Set(atoms).size === atoms.length;
}

function validResource(resource, atom) {
  return resource?.state === "known" ?
    only(resource, words("state lane policy predecessor")) && id(resource.lane) &&
      ["serial", "parallel", "shared"].includes(resource.policy) &&
      optional(resource, "predecessor", value => resource.policy === "serial" && atomId(value) && value !== atom) :
    because(resource, emptyWork);
}

function validWork(work) {
  return work?.state === "known" ?
    only(work, words("state amount unit")) && predictionMark(work.amount) && unit(work.unit) : because(work, emptyWork);
}

function validSample(sample) {
  return only(sample, words("id scope validity owner epoch startedAt completedAt ageMs")) && id(sample.id) && id(sample.scope) &&
    ["valid", "unknown", "invalid"].includes(sample.validity) && optional(sample, "owner", id) &&
    optional(sample, "epoch", epoch) && paired(sample, "startedAt", "completedAt") &&
    optional(sample, "ageMs", predictionMark) &&
    (sample.validity !== "valid" || id(sample.owner) && epoch(sample.epoch) && predictionMark(sample.startedAt));
}

function validService(service, work, role) {
  if (service?.state !== "known") return because(service, emptyWork);
  return role === "work" && only(service, words("state durationMs rate unit sample")) &&
    (service.durationMs !== undefined || service.rate !== undefined) &&
    optional(service, "durationMs", predictionMark) && optional(service, "sample", validSample) &&
    (service.rate === undefined ? service.unit === undefined : predictionMark(service.rate) && service.rate > 0 &&
      work.state === "known" && service.unit === work.unit && service.sample?.validity === "valid");
}

function validMark(mark) {
  if (mark?.state === "known") return only(mark, ["state", "at"]) && predictionMark(mark.at);
  if (mark?.state === "bounded") return only(mark, words("state minAt maxAt")) &&
    predictionMark(mark.minAt) && predictionMark(mark.maxAt) && mark.minAt <= mark.maxAt;
  return because(mark, within("unknown inapplicable external"));
}

const ordered = (left, right) => left.state !== "known" || right.state !== "known" || left.at <= right.at;

function validAtom(record) {
  const { producer, atom, cut, ordinal: order, role, row, predecessors, resource, work, service, binding, release, start, finish, floorAt } = record;
  return ["browser", "proxy"].includes(producer) &&
    fields(record, words("cut ordinal atom operation role row predecessors resource work service release start finish floorAt binding")) &&
    id(cut) && atomId(atom) && ordinal(order) && order > 0 && order <= MAX_FORECAST_PREDICTION_ATOMS && operation(record.operation) &&
    ["work", "milestone", "envelope", "dependency"].includes(role) &&
    (row === undefined || OPENING_ROW_IDS.includes(row) || DELIVERY_ROW_IDS.includes(row)) &&
    validPredecessors(predecessors, atom) && validResource(resource, atom) && validWork(work) && validService(service, work, role) &&
    [release, start, finish].every(validMark) && ordered(release, start) && ordered(start, finish) && ordered(release, finish) &&
    (floorAt === undefined || predictionMark(floorAt) && (release.state !== "known" || floorAt <= release.at)) &&
    (binding?.state === "target" ? only(binding, words("state producer owner target")) &&
      producers(binding.producer) && id(binding.owner) && id(binding.target) : because(binding, within("unmapped inapplicable")));
}

function validBind(record) {
  const { actual, scope, producer } = record;
  if (!producers(producer) || !fields(record, words("target epoch scope actual")) || !id(record.target) ||
      !validScope(record) || !epoch(record.epoch)) return false;
  if (actual?.kind === "job") return only(actual, ["kind", "job"]) && id(actual.job);
  if (!id(scope.consumer) || !locator(scope.generation)) return false;
  if (actual?.kind === "opening") return only(actual, words("kind row op edge")) && ownsOpeningRow(producer, actual.row) &&
    id(actual.op) && id(actual.edge);
  return ["browser", "proxy"].includes(producer) && actual?.kind === "delivery" && only(actual, words("kind row op phase sequence")) &&
    DELIVERY_ROW_IDS.includes(actual.row) && id(actual.op) && ["end", "discard", "ack"].includes(actual.phase) &&
    ordinal(actual.sequence) && actual.sequence > 0;
}

export function validateForecastPrediction(record) {
  if (!predictionMark(record.at)) return false;
  switch (record.event) {
    case "prediction-cut": return validCut(record);
    case "prediction-atom": return validAtom(record);
    case "prediction-bind": return validBind(record);
    case "prediction-reference":
      return record.producer === "proxy" && fields(record, words("kind state scope result")) &&
        record.kind === "proxy-continuity" && ["retained", "running"].includes(record.state) &&
        id(record.result) && validScope(record, true);
    default: return false;
  }
}
