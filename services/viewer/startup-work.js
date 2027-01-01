/**
 * Schedule measured, unfinished opening work without treating enclosing
 * request spans as additional work. This is a diagnostic input to the
 * playback-readiness calculation; it does not infer service from completed
 * playback waits.
 *
 * Each work record states remaining work in a named unit, the measured rate
 * for a service with the same unit, and its actual predecessors. Services are
 * serial queues, while distinct services may run in parallel.
 */

const NON_WORK_KINDS = new Set(["event", "envelope", "dependency"]);

function identity(value) {
  return typeof value === "string" && value.length > 0;
}

function measuredServiceMatches(record, amount, unit) {
  const service = record.service;
  const capture = service?.capture;
  const binding = service?.appliesTo;
  return identity(record.operationId) && identity(service?.key) && identity(service.rateKey) &&
    service.unit === unit && Number.isFinite(service.rate) && service.rate > 0 &&
    binding?.id === record.id && binding.actionId === record.actionId &&
    binding.operationId === record.operationId && binding.amount === amount && binding.unit === unit &&
    capture?.validity === "valid" && identity(capture.id) && identity(capture.owner) &&
    Number.isFinite(capture.clockEpoch) && Number.isFinite(capture.startedAt) &&
    Number.isFinite(capture.completedAt) && capture.completedAt > capture.startedAt &&
    Number.isFinite(capture.completedAt - capture.startedAt) &&
    Number.isFinite(capture.ageMs) && capture.ageMs >= 0;
}

/**
 * @param {Array<object> | null} records
 * @param {{ expectedAtomIds?: readonly string[], schedule?: Map<string, object> }} [coverage]
 * @returns {{ finishSeconds: number | null, reason: string | null, unknownAtoms?: string[], atoms: object[] }}
 */
export function scheduleStartupWork(records, { expectedAtomIds = [], schedule } = {}) {
  if (!Array.isArray(records) || records.length === 0) {
    return { finishSeconds: null, reason: "startup-work-records-unavailable",
      unknownAtoms: [...new Set(expectedAtomIds)], atoms: [] };
  }

  const byId = new Map();
  let actionId = null;
  for (const record of records) {
    if (!record || typeof record.id !== "string" || record.id.length === 0 || byId.has(record.id)) {
      return { finishSeconds: null, reason: "startup-work-identity-invalid", atoms: [] };
    }
    if (typeof record.actionId !== "string" || record.actionId.length === 0 ||
      (actionId !== null && actionId !== record.actionId)) {
      return { finishSeconds: null, reason: `startup-work-action-mismatch:${record.id}`, atoms: [] };
    }
    actionId ??= record.actionId;
    byId.set(record.id, record);
  }

  const finishes = new Map();
  const services = new Map();
  const serviceRates = new Map();
  const occupying = schedule && new Map();
  const captures = new Map();
  const atoms = [];
  let reason = null;

  for (const record of records) {
    const { id, kind } = record;
    if (record.enabled === false) {
      finishes.set(id, 0);
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "not-applicable", finishSeconds: 0 });
      continue;
    }
    if (NON_WORK_KINDS.has(kind)) {
      const predecessors = [...(Array.isArray(record.dependsOn) ? record.dependsOn : []),
        ...(Array.isArray(record.children) ? record.children : [])];
      let finishSeconds = 0;
      let blockedBy = null;
      for (const predecessor of predecessors) {
        if (!byId.has(predecessor)) {
          blockedBy = `startup-work-predecessor-unknown:${id}:${predecessor}`;
          break;
        }
        if (!finishes.has(predecessor)) {
          blockedBy = `startup-work-predecessor-unavailable:${id}:${predecessor}`;
          break;
        }
        finishSeconds = Math.max(finishSeconds, finishes.get(predecessor));
      }
      if (blockedBy) {
        reason ??= blockedBy;
        atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
          state: "blocked", finishSeconds: null });
      } else {
        finishes.set(id, finishSeconds);
        atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
          state: "non-work", finishSeconds });
      }
    }
    if (NON_WORK_KINDS.has(kind)) continue;
    if (kind === "external-wait" && record.state !== "complete") {
      reason ??= `startup-external-wait:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "external-wait", finishSeconds: null });
      continue;
    }
    if (record.state === "complete") {
      // Completion is a known fact: its remaining work is exactly zero.
      finishes.set(id, 0);
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "complete", finishSeconds: 0 });
      continue;
    }
    if (record.state !== "pending") {
      reason ??= `startup-work-state-unknown:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown-state", finishSeconds: null });
      continue;
    }
    if (kind !== "work") {
      reason ??= `startup-work-kind-unknown:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown", finishSeconds: null });
      continue;
    }
    const amount = record.remainingWork?.amount;
    const unit = record.remainingWork?.unit;
    const service = record.service;
    if (!(Number.isFinite(amount) && amount >= 0) || typeof unit !== "string" || unit.length === 0) {
      reason ??= `startup-work-remaining-unknown:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown-work", finishSeconds: null });
      continue;
    }
    if (amount === 0) {
      finishes.set(id, 0);
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "no-remaining-work", finishSeconds: 0 });
      continue;
    }
    const capture = service?.capture;
    if (!measuredServiceMatches(record, amount, unit)) {
      reason ??= `startup-work-service-unknown:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown-service", finishSeconds: null });
      continue;
    }
    // A rate scope describes consistent evidence, not the execution lane.
    // The same immutable measurement may also be used in several scopes.
    const captureEvidence = JSON.stringify([unit, service.rate, capture.owner, capture.clockEpoch,
      capture.startedAt, capture.completedAt]);
    const rateEvidence = JSON.stringify([service.key, capture.id, captureEvidence]);
    if ((serviceRates.has(service.rateKey) && serviceRates.get(service.rateKey) !== rateEvidence) ||
      (captures.has(capture.id) && captures.get(capture.id) !== captureEvidence)) {
      reason ??= `startup-work-service-mismatch:${id}`;
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown-service", finishSeconds: null });
      continue;
    }
    serviceRates.set(service.rateKey, rateEvidence);
    captures.set(capture.id, captureEvidence);

    const dependencies = Array.isArray(record.dependsOn) ? record.dependsOn : [];
    let readyAt = 0;
    for (const dependency of dependencies) {
      if (!byId.has(dependency)) {
        reason ??= `startup-work-predecessor-unknown:${id}:${dependency}`;
        readyAt = null;
        break;
      }
      if (!finishes.has(dependency)) {
        reason ??= `startup-work-predecessor-unavailable:${id}:${dependency}`;
        readyAt = null;
        break;
      }
      readyAt = Math.max(readyAt, finishes.get(dependency));
    }
    const serviceAvailableAt = services.has(service.key) ? services.get(service.key) : 0;
    const previous = occupying?.get(service.key);
    if (readyAt === null || serviceAvailableAt === null) {
      // Work on this lane must wait for the unresolved earlier work.
      reason ??= `startup-work-service-lane-unavailable:${id}`;
      services.set(service.key, null);
      schedule?.set(id, { key: service.key, previous, readyAt });
      occupying?.set(service.key, id);
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "blocked", finishSeconds: null });
      continue;
    }

    const duration = amount / service.rate;
    const startsAt = Math.max(readyAt, serviceAvailableAt);
    const finishSeconds = startsAt + duration;
    schedule?.set(id, { key: service.key, previous, readyAt, duration, rate: service.rate, unit, capture });
    occupying?.set(service.key, id);
    // Finite operands can still yield an infinite or zero duration, or a
    // finish indistinguishable from its start. None is a measured finish.
    if (!(Number.isFinite(duration) && duration > 0) ||
      !(Number.isFinite(finishSeconds) && finishSeconds > startsAt)) {
      reason ??= `startup-work-time-unrepresentable:${id}`;
      services.set(service.key, null);
      atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind,
        state: "unknown-duration", finishSeconds: null });
      continue;
    }
    services.set(service.key, finishSeconds);
    finishes.set(id, finishSeconds);
    atoms.push({ id, ...(record.actionId ? { actionId: record.actionId } : {}), kind, state: "scheduled", startsAt, finishSeconds,
      operationId: record.operationId, remainingWork: { amount, unit }, serviceKey: service.key,
      rateKey: service.rateKey, serviceCapture: { ...capture },
      ...(record.observation ? { observation: { ...record.observation } } : {}) });
  }

  for (const record of records) {
    if (record.state === "complete" || record.enabled === false || NON_WORK_KINDS.has(record.kind)) continue;
    for (const dependency of Array.isArray(record.dependsOn) ? record.dependsOn : []) {
      if (byId.has(dependency) && records.indexOf(byId.get(dependency)) >= records.indexOf(record)) {
        reason ??= `startup-work-order-invalid:${record.id}:${dependency}`;
      }
    }
  }

  const reportedAtomIds = new Set(atoms.map(atom => atom.id.split("/", 1)[0]));
  const missingAtomIds = [...new Set(expectedAtomIds)].filter(id => !reportedAtomIds.has(id) && !byId.has(id));
  if (reason || missingAtomIds.length > 0) {
    const unknownAtoms = new Set(atoms.filter(atom => atom.finishSeconds === null).map(atom => atom.id));
    for (const id of missingAtomIds) unknownAtoms.add(id);
    return { finishSeconds: null, reason: reason ?? "startup-work-coverage-incomplete",
      unknownAtoms: [...unknownAtoms], atoms };
  }
  const finishSeconds = atoms.reduce((maximum, atom) => Math.max(maximum, atom.finishSeconds), 0);
  return { finishSeconds, reason: null, unknownAtoms: [], atoms };
}
