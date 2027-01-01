import { performance } from "node:perf_hooks";
import { MAX_FORECAST_PREDICTION_ATOMS, MAX_FORECAST_PREDICTION_PREDECESSORS, readActualContext, readTraceClock } from "../contract/actual-trace.js";
import { openingAlias, writeOpening } from "./opening-owner.js";

const epoch = String(performance.timeOrigin);
const startupTargets = new WeakMap();
const startupOverflows = new WeakSet();
const startupSamples = new WeakMap();
const previousStartup = new WeakMap();
const units = new Set(["input-ranges", "bytes", "bits", "pieces", "segments", "frames", "items", "requests", "packets",
  "operations", "count", "samples", "files", "ms", "seconds"]);
const startupReasons = new Set(["startup-work-records-unavailable", "startup-work-identity-invalid", "startup-work-action-mismatch",
  "startup-work-predecessor-unknown", "startup-work-predecessor-unavailable", "startup-work-remaining-unknown",
  "startup-work-service-unknown", "startup-work-service-mismatch", "startup-work-service-lane-unavailable",
  "startup-work-time-unrepresentable", "startup-work-order-invalid", "startup-work-coverage-incomplete", "startup-external-wait"]);
const modelReasons = new Set(["first-required-media-ranges-unavailable", "source-input-ranges-unavailable",
  "source-measurement-unavailable", "source-arrival-unknown", "download-rate-unavailable", "encoder-input-path-unknown",
  "encoder-memory-admission-pending", "encoder-memory-charge-unavailable", "copy-service-unavailable", "run-open-unavailable",
  "init-size-unavailable", "segment-size-unavailable", "link-rate-unavailable", "fragment-load-to-parse-distribution-unavailable",
  "append-request-to-ack-distribution-unavailable", "service-not-advancing"]);
const reasonOf = (value, fallback = "model-unavailable") => {
  if (modelReasons.has(value) || startupReasons.has(value)) return value;
  const prefix = typeof value === "string" ? value.split(":", 1)[0] : null;
  return startupReasons.has(prefix) ? prefix : fallback;
};
const fact = (state, reason) => ({ state, reason });
const unknown = reason => fact("unknown", reason);
const irrelevant = (reason = "not-required") => fact("inapplicable", reason);
const unavailable = () => unknown("unavailable");
const absentBinding = (reason = "missing-identity") => fact("unmapped", reason);
const number = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const after = (origin, seconds, absent) => number(seconds) && number(origin + seconds * 1000)
  ? { state: "known", at: origin + seconds * 1000 } : absent;
const quantity = ({ amount, unit } = {}, absent = unavailable()) => number(amount) && units.has(unit)
  ? { state: "known", amount, unit } : absent;

function typedScope(context, seekId) {
  if (!context) return null;
  const { page, action, revision, consumer, generation, request } = context;
  const actual = readActualContext({ page, action, revision, consumer, seekId, request });
  return actual ? Object.freeze({ ...actual, ...(generation === undefined ? {} : { generation }) }) : null;
}

function sameDemand(left, right) {
  return left && right && left.page === right.page && left.action === right.action && left.revision === right.revision &&
    left.consumer === right.consumer && left.seekId === right.seekId && left.generation === right.generation;
}

/** Forecast request custody: scope is kept before any wait in the model's owner. */
export function proxyPredictionOf(observation, seekId) {
  if (!observation || observation.seekId !== seekId || typeof observation.isCurrent !== "function" || !observation.isCurrent()) return null;
  const port = observation.openingTrace;
  const scope = typedScope(observation.openingContext, observation.seekId);
  if (!port || !scope) return null;
  const { generation: _generation, ...context } = scope;
  if (!readTraceClock({ ...context, owner: port.stream.incarnation, epoch })) return null;
  return { port, scope, isCurrent: observation.isCurrent, limit: MAX_FORECAST_PREDICTION_ATOMS,
    predecessors: MAX_FORECAST_PREDICTION_PREDECESSORS };
}

export function mergePredictionScope(prediction, port, demand) {
  if (!prediction || prediction.port.stream !== port?.stream || demand.openingIsCurrent?.() === false ||
      demand.firstSegmentIsCurrent?.() === false) return null;
  const scope = typedScope(demand.openingContext, demand.seekId);
  return scope?.generation !== undefined && sameDemand(scope, prediction.scope) ? scope : null;
}

/** Sidecars stay out of readiness outputs, logs and captured model objects. */
export function offerMergePrediction(record, port, instance, demand, scope) {
  startupTargets.set(record, { port, instance, demand, scope });
}

export function rejectMergePredictionOverflow(record) {
  startupOverflows.add(record);
}

export function rememberMergeSample(capture, port) {
  startupSamples.set(capture, { port, identity: capture, scope: {} });
}

export function inheritMergeSample(from, to) {
  const owner = startupSamples.get(from);
  if (owner) startupSamples.set(to, owner);
}

export function bindMergePrediction(port, instance, demand, op, edge) {
  const scope = instance?.demands.get(demand);
  if (!scope || !edge || !instance.target) return;
  if (!writeOpening(port, "prediction-bind", { target: instance.target, epoch, scope,
    actual: { kind: "opening", row: "Merge", op, edge } })) traceLoss(port, "capture-gap");
}

function traceLoss(port, reason) {
  writeOpening(port, "loss", { reason, owner: port.stream.incarnation, count: 1 });
}

export function referencePrediction(prediction, state, result) {
  if (!prediction?.isCurrent()) return;
  const { port, scope } = prediction;
  if (!writeOpening(port, "prediction-reference", { kind: "proxy-continuity", state, scope, result })) traceLoss(port, "capture-gap");
}

export function startupScheduleOf(prediction, records) {
  return prediction && records.length <= MAX_FORECAST_PREDICTION_ATOMS ? new Map() : undefined;
}

function publish({ port, scope }, { kind, state, reason, originAt, captureAt, result, atoms, gap }) {
  const cut = openingAlias(port, {});
  // An unenumerable observation is unknown even if the model gave a number.
  // Keep the original result, request and clock rather than losing its cut.
  const header = { phase: "begin", cut, kind, scope, epoch, originAt, captureAt, atoms: gap ? 0 : atoms.length,
    state: gap ? "unknown" : state,
    ...(gap ? { reason: gap } : state === "known" ? {} : { reason }), ...(result === undefined ? {} : { result }) };
  let submitted = 0;
  let incomplete = gap;
  if (!writeOpening(port, "prediction-cut", header)) incomplete ??= "capture-gap";
  if (!incomplete) {
    for (const [index, atom] of atoms.entries()) {
      if (!writeOpening(port, "prediction-atom", { cut, ordinal: index + 1, ...atom })) {
        incomplete = "capture-gap";
        break;
      }
      submitted++;
    }
  }
  if (incomplete) traceLoss(port, incomplete);
  if (!writeOpening(port, "prediction-cut", { phase: "seal", cut, atoms: submitted,
    state: incomplete ? "incomplete" : "complete", ...(incomplete ? { reason: incomplete } : {}) })) {
    traceLoss(port, "capture-gap");
  }
}

function atomBase(atom, operation, role, reason, nonWork = false) {
  const absent = nonWork ? irrelevant(reason) : unknown(reason);
  return { atom, operation, role,
    predecessors: nonWork ? { state: "known", atoms: [] } : unknown("missing-predecessor"),
    resource: nonWork ? irrelevant(reason) : unknown("missing-resource"),
    work: absent, service: absent, release: absent, start: absent, finish: absent,
    binding: nonWork ? irrelevant(reason) : absentBinding() };
}

function localIds(entries, keyOf) {
  return new Map(entries.map((entry, index) => [keyOf(entry), `atom-${index + 1}`]));
}

function depends(ids, keys) {
  if (!keys) return unknown("missing-predecessor");
  // Check before deduplication: an oversized input is not a smaller valid row.
  if (keys.length > MAX_FORECAST_PREDICTION_PREDECESSORS) return null;
  const mapped = keys.map(key => ids.get(key));
  return mapped.includes(undefined) ? unknown("missing-predecessor") : { state: "known", atoms: [...new Set(mapped)] };
}

function laneOf(lanes, key) {
  if (!lanes.has(key)) lanes.set(key, `lane-${lanes.size + 1}`);
  return lanes.get(key);
}

function resourceOf({ key, policy, previous }, ids, lanes) {
  if (key == null || !policy) return unknown("missing-resource");
  const predecessor = previous == null ? null : ids.get(previous);
  return previous != null && !predecessor ? unknown("missing-resource")
    : { state: "known", lane: laneOf(lanes, key), policy, ...(predecessor ? { predecessor } : {}) };
}

export function publishContinuityPrediction(prediction, { result, originAt, captureAt, predicted, hasSubtitle, schedule }) {
  if (!prediction?.isCurrent()) return;
  const seconds = predicted.delaySeconds;
  const reason = reasonOf(predicted.reason);
  const state = number(seconds) ? "known" : predicted.reason === "encoder-run-stopped" ? "external" : "unknown";
  const mark = state === "external" ? fact("external", "externally-paused") : unknown(reason);
  const rows = schedule?.rows ?? [];
  const count = rows.length + 1 + Number(hasSubtitle);
  const atoms = [];
  let gap = schedule?.overflow || count > MAX_FORECAST_PREDICTION_ATOMS ? "overflow" : undefined;
  if (!gap) {
    const ids = localIds(rows, row => row.key);
    const lanes = new Map();
    for (const row of rows) {
      const predecessors = depends(ids, row.predecessors);
      if (!predecessors) { gap = "overflow"; break; }
      const why = reasonOf(row.reason, row.held ? "already-held" : row.skipped ? "not-required" : "unavailable");
      const base = atomBase(ids.get(row.key), row.operation, row.role, why, row.held || row.skipped);
      if (row.held || row.skipped) {
        atoms.push({ ...base, finish: after(originAt, row.finish, base.finish) });
        continue;
      }
      const absence = unknown(why);
      atoms.push({ ...base, predecessors,
        resource: row.resource ? resourceOf(row.resource, ids, lanes) : base.resource,
        work: quantity(row.work, row.role === "work" ? absence : irrelevant()),
        service: row.role === "work" && number(row.durationMs) ? { state: "known", durationMs: row.durationMs }
          : row.role === "work" ? unknown(row.serviceUnavailable ? "unsupported-schedule" : why) : irrelevant(),
        release: after(originAt, row.release, absence), start: after(originAt, row.start, absence),
        finish: after(originAt, row.finish, absence),
        ...(number(row.floor) && number(originAt + row.floor * 1000) ? { floorAt: originAt + row.floor * 1000 } : {}),
        binding: row.role === "work" ? absentBinding() : irrelevant() });
    }
    const gate = atomBase("continuity", "continuity-gate", "dependency", reason);
    atoms.push({ ...gate, service: irrelevant(), work: irrelevant(), binding: irrelevant(),
      finish: after(originAt, seconds, mark) });
    if (hasSubtitle) {
      // The continuity model knows a track was chosen. The term's readiness
      // is read after this cut, in the separate subtitle calculation.
      const gate = atomBase("subtitle", "subtitle-gate", "dependency", "not-observed");
      atoms.push({ ...gate, service: irrelevant(), work: irrelevant(), binding: irrelevant() });
    }
  }
  publish(prediction, { kind: "proxy-continuity", state, reason: mark.reason, originAt, captureAt, result, atoms, gap });
}

function startupOperation(record) {
  return record?.id.startsWith("P4.1/") ? { operation: "range-merge", row: "Merge" } : { operation: "startup-work" };
}

function startupOutcome(result, startup) {
  if (!result.reason) return { state: "known" };
  if (startup.length && startup.every(atom => atom.state === "external-wait")) return { state: "external", reason: "externally-paused" };
  return { state: "unknown", reason: reasonOf(result.reason) };
}

function capturedStartupService(scheduled, durationMs, port) {
  if (!number(durationMs)) return unavailable();
  const base = { state: "known", durationMs };
  const capture = scheduled?.capture;
  const owner = startupSamples.get(capture);
  if (owner?.port.stream !== port.stream || String(capture.clockEpoch) !== epoch ||
      !number(capture.startedAt) || !number(capture.completedAt) || !number(capture.ageMs) || !number(scheduled.rate)) return base;
  // The model's age was measured at lookup, before the startup input cut.
  // Keep the original sample, but not that earlier optional age.
  return { ...base, rate: scheduled.rate, unit: scheduled.unit,
    sample: { id: openingAlias(port, owner.identity), scope: openingAlias(port, owner.scope), validity: "valid", owner: port.stream.incarnation,
      epoch, startedAt: capture.startedAt, completedAt: capture.completedAt } };
}

function targetOf(port, record) {
  const pending = startupTargets.get(record);
  if (!pending || pending.port.stream !== port.stream || pending.instance.closed) return absentBinding();
  const { instance, demand, scope } = pending;
  instance.target ??= openingAlias(port, instance);
  instance.demands.set(demand, scope);
  return { state: "target", producer: "proxy", owner: port.stream.incarnation, target: instance.target };
}

function startupAtoms(port, records, result, schedules, originAt) {
  const startup = result.atoms;
  if (records.length > MAX_FORECAST_PREDICTION_ATOMS || startup.length > MAX_FORECAST_PREDICTION_ATOMS) return null;
  if (records.some(record => startupOverflows.has(record))) return null;
  const coverageGap = startup.length && result.unknownAtoms?.length &&
    result.unknownAtoms.some(id => !startup.some(atom => atom.id === id));
  if (startup.length + Number(Boolean(coverageGap)) > MAX_FORECAST_PREDICTION_ATOMS) return null;
  const ids = localIds(startup, atom => atom.id);
  const lanes = new Map();
  const atoms = [];
  for (const [index, atom] of startup.entries()) {
    const record = records[index];
    const nonWork = ["complete", "not-applicable", "no-remaining-work", "non-work"].includes(atom.state);
    const role = nonWork && atom.kind === "envelope" ? "envelope" : nonWork || atom.kind !== "work" ? "dependency" : "work";
    const why = reasonOf(result.reason, "unavailable");
    const status = atom.state === "complete" ? "already-held" : "not-required";
    const { operation, row } = startupOperation(record);
    const base = atomBase(ids.get(atom.id), operation, role, nonWork ? status : why, nonWork);
    const scheduled = schedules.get(atom.id);
    // Check both lengths before materializing the producer's dependency list.
    const needs = Array.isArray(record.dependsOn) ? record.dependsOn : [];
    const children = role !== "work" && Array.isArray(record.children) ? record.children : [];
    if (needs.length + children.length > MAX_FORECAST_PREDICTION_PREDECESSORS) return null;
    const predecessors = depends(ids, [...needs, ...children]);
    const absent = atom.state === "external-wait" ? fact("external", "externally-paused") : base.finish;
    atoms.push({ ...base, ...(row ? { row } : {}), predecessors,
      resource: scheduled ? resourceOf({ key: scheduled.key, policy: "serial", previous: scheduled.previous }, ids, lanes)
        : base.resource,
      work: atom.state === "no-remaining-work" || role === "work" ? quantity(record.remainingWork, base.work) : base.work,
      service: role !== "work" ? irrelevant() : scheduled ? capturedStartupService(scheduled, scheduled.duration * 1000, port) : base.service,
      release: after(originAt, scheduled?.readyAt, absent), start: after(originAt, atom.startsAt, absent),
      finish: atom.state === "not-applicable" || atom.state === "complete" ? absent : after(originAt, atom.finishSeconds, absent),
      ...(scheduled && number(scheduled.readyAt) ? { floorAt: originAt } : {}),
      binding: role === "work" && row ? targetOf(port, record) : role === "work" ? base.binding : irrelevant() });
  }
  if (!atoms.length || coverageGap) {
    const reason = coverageGap ? "startup-work-coverage-incomplete" : reasonOf(result.reason);
    atoms.push(atomBase("coverage", "startup-work", "dependency", reason));
  }
  return atoms;
}

export function publishStartupPrediction(prediction, { run, retained, originAt, result, records, schedules }) {
  if (!prediction?.isCurrent()) return;
  const { port, scope } = prediction;
  // Compare the scheduler's relative decisions, not the clock advance, the
  // polling request ID or a service sample's age at this observation.
  const projected = startupAtoms(port, records, result, schedules, 0);
  const gap = projected ? undefined : "overflow";
  const status = startupOutcome(result, result.atoms);
  const signature = JSON.stringify([scope.page, scope.action, scope.revision, scope.consumer, scope.seekId, scope.generation,
    status, gap, projected], (key, value) => key === "ageMs" ? undefined : value);
  if (retained && previousStartup.get(run) === signature) return;
  const shift = mark => mark.state === "known" ? { state: "known", at: mark.at + originAt } : mark;
  const atoms = projected?.map(atom => ({ ...atom, release: shift(atom.release), start: shift(atom.start), finish: shift(atom.finish),
    ...(atom.floorAt === undefined ? {} : { floorAt: originAt }) })) ?? [];
  publish(prediction, { kind: "proxy-startup", ...status, originAt, captureAt: originAt, atoms, gap });
  if (!gap) previousStartup.set(run, signature);
}
