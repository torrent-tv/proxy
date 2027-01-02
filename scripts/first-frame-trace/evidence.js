import * as actualTrace from "../../contract/actual-trace.js";
import { reconstructDeliveryCut, resolvePlaylistRetentionEntries } from "../../contract/delivery-trace-replay.js";
import { DELIVERY_SCOPE_FIELDS, hasDeliveryScope, sameDeliveryScope } from "../../contract/delivery-trace.js";
import { reconstructOpeningCut } from "../../contract/opening-trace-replay.js";
import { actionLifecycle, publication, scoped, slot } from "./action.js";
import { canonicalRecords, InputError, windowWitness, checkpointWindowPair, checkpointReceiptPair } from "./intake.js";
import { MAX_CLOCK_COMPARISONS } from "./physical-graph.js";

const { actualTraceRecordKey, OPENING_ROW_IDS } = actualTrace;

export const tuple = (...values) => JSON.stringify(values);
export const match = (left, right, fields) => fields.every(field => (left?.[field] ?? null) === (right?.[field] ?? null));
export const coordinates = ["page", "action", "revision", "consumer", "generation", "seekId"];
export const requestKey = ({ scope, request, link }) => tuple(...coordinates.map(field => scope?.[field]), request, link);
export const sameReference = (point, candidate) => match(point, {
  owner: candidate.incarnation, sequence: candidate.sequence, op: candidate.op, phase: candidate.phase
}, ["owner", "sequence", "op", "phase"]);
export const positive = record => record.reason === undefined && !["failed", "cancelled", "superseded", "refused", "timeout"].includes(record.outcome);
export const currentScope = (record, scope) => record.scope?.page === scope.page && record.scope?.action === scope.action &&
  coordinates.filter(field => scope[field] !== undefined).every(field => (record.scope[field] ?? null) === (scope[field] ?? null)) &&
  (scope.attempt === undefined || record.attempt === undefined || record.attempt === scope.attempt);

// #601 requests retain this exact captured scope on both wire producers.
// Consumer is optional in the published schema, but two named consumers
// must agree. Neither the action's latest seek nor either clock supplies it.
const observationScope = ["page", "action", "revision", "seekId"];
export const observationRequestKey = (record, request = record.request) =>
  tuple(...observationScope.map(field => (record.scope ?? record)[field] ?? null), request);
const observationConsumer = record => (record.scope ?? record).consumer;
export const sameObservationScope = (left, right) =>
  match(left.scope ?? left, right.scope ?? right, observationScope) &&
  (observationConsumer(left) === undefined || observationConsumer(right) === undefined ||
    observationConsumer(left) === observationConsumer(right));

export function observationRequests(entries) {
  const identities = new Map();
  for (const { record } of entries) {
    if (record.event !== "identity" || record.producer !== "browser" || record.incarnation !== record.page) continue;
    const request = record.request ?? (record.relation === "request" ? record.value : undefined);
    if (request === undefined) continue;
    const key = observationRequestKey(record, request);
    const declarations = identities.get(key) ?? [];
    declarations.push(record);
    identities.set(key, declarations);
  }
  return identities;
}

export function hasObservationRequest(identities, record) {
  const declarations = identities.get(observationRequestKey(record)) ?? [];
  return declarations.length > 0 && declarations.every(identity => sameObservationScope(identity, record)) &&
    new Set(declarations.map(observationConsumer).filter(value => value !== undefined)).size <= 1;
}

const proxyReadiness = record => record.producer === "proxy" && record.event === "readiness-observation";
export const proxyObservation = record => proxyReadiness(record) || record.producer === "proxy" && record.event === "subtitle-observation";

// A #601 receipt can witness the one proxy disposition of its immutable
// request. No inferred request from timing, verdict or matching delay value.
function readinessBoundaries(browser, index, scope, audit = null) {
  const identities = observationRequests(browser);
  const requested = group(browser.filter(({ record }) => record.event === "readiness-observation" && record.phase === "requested"),
    ({ record }) => observationRequestKey(record));
  const received = group(browser.filter(({ record }) => record.event === "readiness-observation" && record.phase === "received"),
    ({ record }) => observationRequestKey(record));
  const remote = new Map();
  for (const [owner, records] of index.owners) {
    if (owner === scope.page) continue;
    const observations = records.filter(({ record }) => proxyReadiness(record));
    for (const { record } of canonical(observations)) {
      const key = observationRequestKey(record);
      if (!received.has(key)) continue;
      const candidates = remote.get(key) ?? [];
      candidates.push(record);
      remote.set(key, candidates);
    }
  }
  const result = [];
  for (const [key, receipts] of received) {
    const sends = requested.get(key) ?? [];
    const answers = remote.get(key) ?? [];
    if (receipts.length !== 1 || sends.length !== 1 || answers.length !== 1) continue;
    const receipt = receipts[0].record;
    const send = sends[0].record;
    const answer = answers[0];
    // Two scope/declaration checks (every and map each), then prior-send check.
    audit?.charge((identities.get(key)?.length ?? 0) * 5);
    if (!sameObservationScope(receipt, scope) || !sameObservationScope(receipt, send) || !sameObservationScope(receipt, answer) ||
      !hasObservationRequest(identities, receipt) || !hasObservationRequest(identities, answer) ||
      !identities.get(key)?.some(identity => identity.sequence < send.sequence) || send.sequence >= receipt.sequence || send.requestedAt === undefined || send.requestedAt !== receipt.requestedAt ||
      receipt.receivedAt === undefined || receipt.receivedAt < send.requestedAt || receipt.receivedAt > publication(receipt) ||
      (answer.phase === "stale" || answer.phase === "failed" &&
        !(answer.ready === false && answer.delayOrigin !== undefined && answer.delaySeconds > 0)) ||
      receipt.outcome !== undefined && receipt.outcome !== "accepted") continue;
    // Where a response includes a stored flag, it must agree with the
    // disposition. Absence of the flag is not an implicit false result.
    if (receipt.stored !== undefined && receipt.stored !== (answer.phase === "retained")) continue;
    result.push(answer);
  }
  return result;
}

function group(entries, identity) {
  const values = new Map();
  for (const entry of entries) {
    const key = identity(entry);
    const list = values.get(key) ?? [];
    list.push(entry);
    values.set(key, list);
  }
  return values;
}

/** Preserve candidate assertions separately from the retrospective consensus. */
export function evidenceIndex(entries, { audit = false, clockWitnesses = false, subtitleProvenance = false, nativeCheckpoints = false, playlistRetention = false } = {}) {
  const slots = group(entries, ({ record }) => slot(record.incarnation, record.sequence));
  const owners = group(entries, ({ record }) => record.incarnation);
  const index = { slots, owners };
  if (nativeCheckpoints) index.nativeCheckpoints = true;
  if (playlistRetention) {
    index.playlistRetention = true;
    index.playlistClaims = group(entries.filter(({ record }) => playlistRecord(record)), ({ record }) => tuple(record.scope.page, record.scope.action));
  }
  if (clockWitnesses === true) {
    index.clockWitnesses = true;
    index.clockWitnessIndex = group(entries.filter(({ record }) => record.event === "clock-witness"),
      ({ record }) => clockWitnessKey(record));
  }
  if (subtitleProvenance) index.subtitleChoiceSlots = group(entries.filter(({ record }) => record.producer === "browser" &&
    record.event === "subtitle-observation" && record.phase === "selection"), ({ record }) => slot(record.incarnation, record.sequence));
  if (audit) index.audit = auditJoins(index);
  return index;
}

// Denied native slots are not admitted records. Only an actual visible
// conflicting-duplicate finding licenses a selection retraction, and only the
// original choice assertions at that slot can identify its affected scope.
// This supporting input never enters physical membership or creates A14 work.
export function subtitleChoiceConflicts(index, selected, diagnostics, marker = null) {
  if (!index.subtitleChoiceSlots) return [];
  const visited = new Set(), conflicts = [];
  for (const finding of diagnostics) {
    if (finding.code !== "conflicting-duplicate" || finding.source?.owner !== selected.page) continue;
    const key = slot(finding.source.owner, finding.source.sequence);
    if (visited.has(key)) continue;
    visited.add(key);
    for (const entry of index.subtitleChoiceSlots.get(key) ?? []) {
      const r = entry.record;
      if (!scoped(r, selected) || marker && (r.sequence > marker.sequence || publication(r) > marker.at)) continue;
      conflicts.push(entry);
    }
  }
  return conflicts.sort((a, b) => a.record.sequence - b.record.sequence || a.source.line - b.source.line);
}

// Only explicit, consistently observed publication order can preserve the
// earlier assertion of a later-disputed slot. Original file order is not a
// substitute for a witness clock or a winning consensus.
export function markerEvidence(index, page) {
  const entries = index.owners.get(page) ?? [];
  const bySlot = group(entries, ({ record }) => record.sequence);
  const usable = [];
  for (const values of bySlot.values()) {
    const variants = new Map(values.map(entry => [actualTraceRecordKey(entry.record), entry]));
    if (variants.size === 1) {
      usable.push(values[0]);
      continue;
    }
    const assertions = [...variants.values()].sort((a, b) => publication(a.record) - publication(b.record));

    // An ordinary original event is available at its own mark. A disputed
    // later assertion must explicitly establish its later publication.
    if (assertions.every(({ record, source }, i) => i === 0 || record.observedAt !== undefined &&
      publication(record) > publication(assertions[i - 1].record) && source.role === assertions[i - 1].source.role &&
      source.line > assertions[i - 1].source.line)) usable.push(assertions[0]);
  }
  return usable.sort((a, b) => a.record.sequence - b.record.sequence);
}

function canonical(entries, diagnostics = []) {
  return canonicalRecords(entries, diagnostics);
}

// Audit joins are exact-key indexed before the comparison budget is charged.
// A candidate cannot win its slot merely because another assertion has a
// different join key; visibility and duplicate denial still use the full slot.
export const clockKey = record => tuple(record.incarnation, record.request, record.epoch,
  record.scope?.page ?? record.page, record.scope?.action ?? record.action, record.scope?.revision ?? record.revision);
export const acceptKey = record => tuple(record.incarnation, requestKey(record), record.epoch, record.row);
export const nativeKey = record => tuple(record.incarnation, ...coordinates.map(field => record.scope?.[field]),
  record.request, record.wire, record.traffic, record.association, record.lane);
export const workerKey = record => tuple(record.producer, record.phase, requestKey(record));
export const signalKey = record => tuple(record.producer, record.phase, record.link, record.row, record.op, record.resource, record.peer);
export const ipcSendKey = record => tuple(record.incarnation, ...coordinates.map(field => record.scope?.[field]), record.request);
export const ipcReplyKey = record => tuple(record.incarnation, requestKey(record));
export const physicalKey = record => tuple(record.row, record.op, record.resource, record.peer);

// Private normalized clock adapter. No public parser/version accepts this
// variant until the exact producer contract has been released and pinned.
// Keys distinguish an absent field from an explicitly null seek coordinate.
const dedicatedRequestFields = ["page", "action", "revision", "consumer", "seekId", "request"];
const dedicatedClockFields = [...dedicatedRequestFields, "owner", "epoch"];
const exactField = (record, field) => [Object.hasOwn(record, field), record[field]];
export const clockRequestKey = record => tuple(...dedicatedRequestFields.map(field => exactField(record, field)));
export const clockWitnessKey = (record, phase = record.phase) => tuple(...dedicatedClockFields.map(field => exactField(record, field)), phase);
export const namedClockInterruption = record => record.producer === "browser" && ["loss", "discontinuity"].includes(record.event) &&
  record.owner !== undefined && record.owner !== record.incarnation;
export const clockInterruptionKey = record => tuple(record.incarnation, record.owner);
const stampFields = { send: "sentAt", receipt: "receiptAt", accept: "receivedAt", prepare: "preparedAt" };
const clockMark = value => Number.isFinite(value) && value >= 0;
// The exact producer decoder is authoritative. While the older bundled
// contract is present, dedicated mode fails closed rather than inventing
// a version-compatible schema or breaking imports for historical manifests.
const exactClockIdentity = record => dedicatedClockFields.every(field => Object.hasOwn(record, field)) &&
  record.owner !== record.page && Boolean(actualTrace.readTraceClock?.(Object.fromEntries(dedicatedClockFields.map(field => [field, record[field]]))));


// A lookup supplies the canonical, visible candidates from its native owner
// phase index. The caller also proves uninterrupted local prefix authority;
// this resolver never compares publication clocks from different owners.
export function resolveClockQuartet(clockEntry, lookup, { scope, sameSegment, interruptions = [] } = {}) {
  const clock = clockEntry?.record;
  if (!clock || clock.version !== 2 || clock.event !== "clock" || clock.producer !== "browser" ||
    clock.incarnation !== clock.page || clock.reason !== undefined || !exactClockIdentity(clock) || !clockMark(clock.at) ||
    !clockMark(publication(clock)) || publication(clock) < clock.at ||
    !["sentAt", "receiptAt", "receivedAt", "preparedAt", "captureStart", "captureEnd"].every(field => clockMark(clock[field])) ||
    clock.sentAt > clock.receiptAt || clock.receiptAt > clock.at || clock.receivedAt > clock.captureStart ||
    clock.captureStart > clock.captureEnd || clock.captureEnd > clock.preparedAt ||
    !["page", "action", "revision", "consumer", "seekId"].every(field => scope?.[field] === undefined || scope[field] === clock[field]) ||
    typeof sameSegment !== "function") return null;
  // Use the released clock interval arithmetic unchanged. A dedicated
  // quartet certifies the native sample, not an inconsistent stated age.
  const ageMin = clock.preparedAt - clock.captureEnd;
  const ageMax = (clock.receiptAt - clock.sentAt) - (clock.captureStart - clock.receivedAt);
  if (!clockMark(ageMin) || !clockMark(ageMax) || ageMax < ageMin || clock.ageMinMs !== ageMin || clock.ageMaxMs !== ageMax) return null;
  const witnesses = {};
  for (const phase of Object.keys(stampFields)) {
    const browser = phase === "send" || phase === "receipt";
    const candidates = new Map();
    for (const entry of lookup(phase)) {
      const { record } = entry;
      if (record.version !== 2 || record.event !== "clock-witness" || record.phase !== phase || clockWitnessKey(record) !== clockWitnessKey(clock, phase)) continue;
      // A repeated identical assertion at one native slot is one witness.
      // Distinct phase slots, even a wrong-role claimant, are ambiguous.
      const id = slot(record.incarnation, record.sequence);
      const previous = candidates.get(id);
      if (previous && actualTraceRecordKey(previous.record) !== actualTraceRecordKey(record)) return null;
      if (!previous) candidates.set(id, entry);
    }
    if (candidates.size !== 1) return null;
    const [entry] = candidates.values(), row = entry.record;
    if (!exactClockIdentity(row) || row.producer !== (browser ? "browser" : "proxy") || row.incarnation !== (browser ? clock.page : clock.owner) ||
      row.boundaryAt !== clock[stampFields[phase]] || !clockMark(row.boundaryAt) || !clockMark(row.at) || row.boundaryAt > row.at ||
      !clockMark(publication(row)) || publication(row) < row.at || row.reason !== undefined) return null;
    witnesses[phase] = entry;
  }
  const { send, receipt, accept, prepare } = witnesses;
  // An explicit interruption of the remote owner observed on the browser
  // clock belongs to this witnessed request interval, even though it does
  // not interrupt the browser's own sequence segment. Compare ONLY the
  // browser-local capture/publication and native order, never proxy times.
  if (interruptions.some(({ record }) => namedClockInterruption(record) && record.incarnation === clock.incarnation &&
    record.owner === clock.owner && record.sequence <= clock.sequence &&
    (record.sequence >= send.record.sequence || record.at >= clock.sentAt && record.at <= clock.at))) return null;
  if (send.record.sequence >= receipt.record.sequence || receipt.record.sequence >= clock.sequence ||
    publication(send.record) > publication(receipt.record) || publication(receipt.record) > publication(clock) ||
    accept.record.sequence >= prepare.record.sequence || publication(accept.record) > publication(prepare.record) ||
    !sameSegment(send, clockEntry) || !sameSegment(accept, prepare)) return null;
  const min = clock.sentAt - clock.receivedAt, max = clock.receiptAt - clock.preparedAt;
  return Number.isFinite(min) && Number.isFinite(max) && min <= max ? { ...witnesses, min, max } : null;
}

// Selected audits can prove several clock/receipt boundaries in one witnessed
// native aperture. Compile only the slots actually reached by those queries,
// keeping the independent batch oracle and regular-stream plan unchanged.
function witnessedPrefixIndex(index, charge) {
  const slots = new Map(), plans = new Map();
  function nativeSlot(owner, sequence) {
    charge(1);
    const identity = slot(owner, sequence);
    if (slots.has(identity)) return slots.get(identity);
    const candidates = index.slots.get(identity) ?? [];
    charge(candidates.length);
    let earliest = null, key, at = Infinity, conflictAt = Infinity;
    for (const entry of candidates) {
      const time = publication(entry.record), candidateKey = actualTraceRecordKey(entry.record);
      if (!earliest || time < at) {
        conflictAt = at;
        earliest = entry;
        key = candidateKey;
        at = time;
      } else if (candidateKey !== key) conflictAt = Math.min(conflictAt, time);
    }
    const value = earliest ? { entry: earliest, key, at, conflictAt } : null;
    slots.set(identity, value);
    return value;
  }

  function extend(plan, owner, length, start, markerKey) {
    const { rows, nonces } = plan;
    while (!plan.blocked && rows.length < length) {
      charge(1);
      const previous = rows.at(-1);
      // A checkpoint end is itself observable, but cannot be interior to
      // another prefix from the same aperture.
      if (start.checkpoint && previous?.entry.record.event === "capture-checkpoint" && previous.entry.record.phase === "end") {
        plan.blocked = true;
        break;
      }
      const value = nativeSlot(owner, plan.from + rows.length), record = value?.entry.record;
      const interrupted = record && ["loss", "discontinuity"].includes(record.event);
      if (!value || value.at < (previous?.at ?? -1) || interrupted && (!record.owner || record.owner === owner) ||
        start.checkpoint && (record.producer !== start.producer || record.event === "stream" ||
          interrupted && record.owner === start.partner || !previous && value.key !== markerKey)) {
        plan.blocked = true;
        break;
      }
      if (start.checkpoint && record.event === "capture-checkpoint") {
        if (record.capture !== start.capture || record.page !== start.page || record.epoch !== start.epoch ||
          nonces.has(record.checkpoint) || record.phase === "start" && previous) {
          plan.blocked = true;
          break;
        }
        nonces.add(record.checkpoint);
      }
      // Native publication is nondecreasing. The endpoint's time is the
      // cumulative maximum; one earlier visible dispute denies this range.
      rows.push({ ...value, conflictAt: Math.min(previous?.conflictAt ?? Infinity, value.conflictAt) });
    }
  }

  return (boundary, start) => {
    charge(1);
    const owner = boundary.incarnation, through = boundary.sequence, at = publication(boundary);
    if (!Number.isSafeInteger(through) || through < 1) return [];
    let from = start.fromSequence;
    let markerKey;
    if (start.checkpoint) {
      if (!Number.isSafeInteger(start.throughSequence) || through > start.throughSequence || !start.startMarker?.record) return [];
      markerKey = actualTraceRecordKey(start.startMarker.record);
    } else {
      // The decoder requires a real stream begin at native sequence one.
      // Its own visible, undisputed assertion may override an old window.
      const first = nativeSlot(owner, 1);
      if (first && first.at <= at && first.conflictAt > at && first.entry.record.event === "stream" && first.entry.record.phase === "begin") from = 1;
    }
    if (!Number.isSafeInteger(from) || from < 1 || from > through) return [];
    const length = through - from + 1;
    if (length > (index.owners.get(owner)?.length ?? 0)) return [];
    const identity = tuple(owner, from, Boolean(start.checkpoint), ...start.checkpoint ?
      [start.throughSequence, start.capture, start.page, start.producer, start.partner, start.epoch, markerKey] : []);
    let plan = plans.get(identity);
    if (!plan) {
      charge(1);
      plans.set(identity, plan = { from, rows: [], nonces: new Set(), blocked: false, views: new Map(), results: new Map() });
    }
    extend(plan, owner, length, start, markerKey);
    const end = plan.rows[length - 1];
    if (!end || end.at > at || end.conflictAt <= at || end.key !== actualTraceRecordKey(boundary)) return [];
    // A validated endpoint is immutable even as the indexed plan extends.
    // Same-segment joins need one slot, not a copy of every preceding row.
    if (!plan.views.has(length)) {
      charge(1);
      plan.views.set(length, Object.freeze({ owner, from, through, length,
        first: plan.rows[0].entry, last: end.entry,
        entryAt(sequence) {
          charge(1);
          return Number.isSafeInteger(sequence) && sequence >= from && sequence <= through ? plan.rows[sequence - from].entry : undefined;
        },
        materialize() {
          if (!plan.results.has(length)) {
            charge(length);
            plan.results.set(length, Object.freeze(Array.from({ length }, (_, i) => plan.rows[i].entry)));
          }
          return plan.results.get(length);
        }
      }));
    }
    return plan.views.get(length);
  };
}

const firstPrefix = prefix => prefix.first ?? prefix[0];
const lastPrefix = prefix => prefix.last ?? prefix.at(-1);
const prefixEntryAt = (prefix, sequence) => prefix.entryAt ? prefix.entryAt(sequence) : prefix[sequence - firstPrefix(prefix).record.sequence];
const materializePrefix = prefix => prefix.materialize ? prefix.materialize() : prefix;

function auditJoins(index) {
  let comparisons = 0;
  const charge = count => {
    if (comparisons + count > MAX_CLOCK_COMPARISONS) throw new InputError("limit-exceeded", {
      field: "evidence-comparison-expansion", limit: MAX_CLOCK_COMPARISONS, attempted: comparisons + count
    });
    comparisons += count;
  };
  const maps = {};
  const add = (name, key, entry) => {
    maps[name] ??= new Map();
    const values = maps[name].get(key) ?? [];
    values.push(entry);
    maps[name].set(key, values);
  };
  for (const entries of index.owners.values()) for (const entry of entries) {
    const { record } = entry;
    if (record.event === "delivery-edge" && record.kind === "request-intake") add("native", nativeKey(record), entry);
    if (record.event !== "opening-witness") continue;
    if (record.phase === "prepare") add("prepare", clockKey(record), entry);
    if (record.phase === "accept") add("accept", acceptKey(record), entry);
    if (["ipc-accept", "ipc-reply"].includes(record.phase)) add("worker", workerKey(record), entry);
    if (["signal-forward", "signal-answer", "signal-accept"].includes(record.phase)) add("signal", signalKey(record), entry);
    if (record.phase === "ipc-send") add("ipcSend", ipcSendKey(record), entry);
    if (record.phase === "ipc-receipt") add("ipcReply", ipcReplyKey(record), entry);
  }
  const lookup = (name, key, through = Infinity, at = Infinity, from = 1) => {
    const values = maps[name]?.get(key) ?? [];
    charge(values.length);
    const slots = new Set(values.filter(({ record }) => record.sequence >= from && record.sequence <= through && publication(record) <= at)
      .map(({ record }) => slot(record.incarnation, record.sequence)));
    const records = [];
    // Canonicalize every matching slot against all visible candidates, not
    // only the variants in this join bucket.
    for (const identity of slots) {
      const candidates = index.slots.get(identity) ?? [];
      charge(candidates.length);
      const admitted = canonical(candidates.filter(({ record }) => publication(record) <= at));
      if (admitted.length) records.push(admitted[0]);
    }
    return records;
  };
  // Prefix validity can be indexed for regular streams. Earliest visible
  // assertions must be contiguous and in publication order; a conflicting
  // later assertion invalidates the slot only from its own publication on.
  const plans = new Map();
  const planFor = owner => {
    if (plans.has(owner)) return plans.get(owner);
    const groups = group(index.owners.get(owner) ?? [], ({ record }) => record.sequence);
    const rows = [];
    let conflictAt = Infinity;
    let previous = -1;
    for (let seq = 1; groups.has(seq); seq++) {
      const values = groups.get(seq);
      const earliest = values.reduce((a, b) => publication(a.record) <= publication(b.record) ? a : b);
      const record = earliest.record;
      const at = publication(record);
      const key = actualTraceRecordKey(record);
      for (const value of values) if (actualTraceRecordKey(value.record) !== key) conflictAt = Math.min(conflictAt, publication(value.record));
      if (seq === 1 && (record.event !== "stream" || record.phase !== "begin") || at < previous ||
          ["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === owner)) break;
      rows.push({ entry: earliest, at, conflictAt });
      previous = at;
    }
    plans.set(owner, rows);
    return rows;
  };
  const witnessed = witnessedPrefixIndex(index, charge);
  const prefixView = (boundary, starts) => {
    const owner = boundary.incarnation;
    if (starts.has(owner)) return witnessed(boundary, starts.get(owner));
    const rows = planFor(owner);
    const end = rows[boundary.sequence - 1];
    if (!end || end.at > publication(boundary) || end.conflictAt <= publication(boundary) ||
        actualTraceRecordKey(end.entry.record) !== actualTraceRecordKey(boundary)) return [];
    charge(boundary.sequence);
    return rows.slice(0, boundary.sequence).map(row => row.entry);
  };
  const prefix = (boundary, starts) => materializePrefix(prefixView(boundary, starts));
  return { get used() { return comparisons; }, charge, lookup, prefix, prefixView };
}

function visibleOwner(index, owner, through = Infinity, at = Infinity) {
  const values = (index.owners.get(owner) ?? []).filter(({ record }) => record.sequence <= through && publication(record) <= at);
  return canonical(values);
}

// Checkpoint authority is an observed native aperture, not a causal reply.
export const checkpointContext = record => ({ ...record.scope, page: record.page });
export const checkpointNonce = record => tuple(record.capture, record.checkpoint);
// Accepted begins/revisions/terminals define the selected action's active
// intervals. Evaluate a receipt at its own sequence, not at a later cut's
// terminal: retiring an action prevents new receipts, not prior observations.
export function checkpointActionIntervals({ begins, ends }, charge = () => {}) {
  const intervals = new Map();
  let previous;
  for (const [revision, begin] of begins) {
    charge(1);
    if (previous) previous.through = Math.min(previous.through, begin.record.sequence);
    previous = { from: begin.record.sequence, through: ends.get(revision)?.record.sequence ?? Infinity };
    intervals.set(revision, previous);
  }
  return intervals;
}

export function checkpointRequestCurrent(record, scope, identities, intervals, charge = () => {}) {
  const context = checkpointContext(record);
  const interval = intervals?.get(context.revision);
  if (!interval || record.sequence <= interval.from || record.sequence >= interval.through ||
    !["page", "action", "revision", "consumer", "generation", "seekId"].every(field => context[field] === scope[field])) return false;
  const declarations = identities.get(observationRequestKey(context)) ?? [];
  charge(declarations.length * 3);
  return hasObservationRequest(identities, context) && declarations.some(identity => identity.sequence < record.sequence &&
    identity.consumer === context.consumer);
}

export function checkpointStarts(pair, proof = null) {
  return new Map(["proxy", "worker"].map(role => {
    const declaration = pair[role], marker = proof?.[role];
    return [declaration.incarnation, { checkpoint: true, fromSequence: marker?.record.sequence,
      throughSequence: declaration.throughSequence, capture: pair.capture, page: pair.page, producer: role,
      partner: pair[role === "proxy" ? "worker" : "proxy"].incarnation, epoch: marker?.record.epoch,
      startMarker: marker, startReceipt: proof?.browser }];
  }));
}

// The range check is deliberately independent of the indexed owner plan.
// A source-alias loss is still observed; a recorder's own or paired-owner
// interruption, reset, stream boundary or reused checkpoint nonce is not.
function validCheckpointPrefix(prefix, start) {
  if (!start?.checkpoint || !prefix.length) return !start?.checkpoint;
  const nonces = new Set();
  for (const [i, { record }] of prefix.entries()) {
    if (record.producer !== start.producer || record.event === "stream" ||
      ["loss", "discontinuity"].includes(record.event) && record.owner === start.partner) return false;
    if (record.event !== "capture-checkpoint") continue;
    if (record.capture !== start.capture || record.page !== start.page || record.epoch !== start.epoch ||
      nonces.has(record.checkpoint) || record.phase === "start" && i !== 0 ||
      record.phase === "end" && i !== prefix.length - 1) return false;
    nonces.add(record.checkpoint);
  }
  return actualTraceRecordKey(prefix[0].record) === actualTraceRecordKey(start.startMarker.record);
}

function checkpointMarker(index, owner, sequence, audit) {
  const values = index.slots.get(slot(owner, sequence)) ?? [];
  audit?.charge(values.length);
  if (!values.length) return null;
  const at = Math.min(...values.map(({ record }) => publication(record)));
  return canonical(values.filter(({ record }) => publication(record) <= at))[0] ?? null;
}

// An independently verified start, not a reconstruction from the scenario's
// observed first/last rows, is required when the real stream begin is absent.
function provedPrefix(index, boundary, starts) {
  const owner = boundary.incarnation;
  const available = visibleOwner(index, owner, boundary.sequence, publication(boundary));
  const first = available[0]?.record;
  const start = starts.get(owner);
  const from = start?.checkpoint ? start.fromSequence : first?.event === "stream" && first.phase === "begin" ? 1 : start?.fromSequence;
  if (from === undefined || from > boundary.sequence || boundary.sequence - from >= available.length ||
      start?.checkpoint && boundary.sequence > start.throughSequence) return [];
  const prefix = [];
  let previous = -1;
  for (const entry of available) {
    const { record } = entry;
    if (record.sequence < from) continue;
    if (record.sequence > boundary.sequence) break;
    if (record.sequence !== from + prefix.length || publication(record) < previous ||
      ["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === owner)) return [];
    previous = publication(record);
    prefix.push(entry);
  }
  const last = prefix.at(-1)?.record;
  return last && actualTraceRecordKey(last) === actualTraceRecordKey(boundary) && validCheckpointPrefix(prefix, start) ? prefix : [];
}

function exactResponse(record, index, starts, audit = null) {
  const pointer = record.predecessor;
  if (!pointer || pointer.owner === record.incarnation || record.event !== "delivery-edge" ||
    record.phase !== "receive" || !positive(record) || !["done-marker", "response-receive", "transfer-receipt"].includes(record.kind)) return null;
  const values = index.slots.get(slot(pointer.owner, pointer.sequence)) ?? [];
  audit?.charge(values.length);
  const candidates = canonical(values);
  const remote = candidates[0]?.record;
  if (remote?.producer !== "proxy" || remote.event !== "delivery-edge" || !sameReference(pointer, remote) || !positive(remote) ||
    !match(record, remote, ["request", "wire", "traffic"]) || !match(record.scope, remote.scope, coordinates)) return null;
  if (record.wire === undefined) {
    return remote.row === "HTTP" && remote.kind === "local-eof" && remote.outcome === "success" &&
      remote.status === record.status && remote.sizeBytes === record.sizeBytes ? remote : null;
  }
  if (record.kind !== "done-marker" || remote.kind !== "done-marker" || remote.phase !== "dispatch" ||
    remote.direction !== "down" || record.direction !== "down") return null;
  const intakes = audit ? audit.lookup("native", nativeKey(remote), remote.sequence, publication(remote)) :
    visibleOwner(index, remote.incarnation, remote.sequence, publication(remote));
  const nativeIntake = intakes.some(({ record: intake }) =>
    intake.sequence < remote.sequence && intake.event === "delivery-edge" && intake.kind === "request-intake" && positive(intake) &&
    intake.phase === "receive" && match(intake, remote, ["request", "wire", "traffic", "association", "lane"]) &&
    match(intake.scope, remote.scope, coordinates));
  const witnessedWindow = starts.get(remote.incarnation);
  return nativeIntake || witnessedWindow && remote.sequence >= witnessedWindow.fromSequence ? remote : null;
}

// Build the visible contiguous owner prefix once per batch cut. A changed
// assertion can retract the current proof even if the original clock is
// still present; a captured earlier boundary never supplies publication.
// Native checkpoint receipts additionally require the original open browser
// stream; legacy clock proof keeps its existing prefix semantics.
export function clockPrefixEntries(entries, owner, start = undefined, stopAtStreamBoundary = false) {
  const first = entries.find(({ record }) => record.incarnation === owner)?.record;
  const from = first?.event === "stream" && first.phase === "begin" && first.sequence === 1 ? 1 : start;
  const trusted = new Map();
  if (from === undefined) return trusted;
  let sequence = from, previous = -1;
  for (const entry of entries) {
    const row = entry.record;
    if (row.incarnation !== owner || row.sequence < from) continue;
    if (row.sequence !== sequence || publication(row) < previous || ["loss", "discontinuity"].includes(row.event) && (!row.owner || row.owner === owner) ||
      stopAtStreamBoundary && row.event === "stream" && (row.sequence !== 1 || row.phase !== "begin")) break;
    trusted.set(sequence++, entry);
    previous = publication(row);
  }
  return trusted;
}

function dedicatedClockBoundaries(browser, index, scope, audit, starts) {
  const browserWitnesses = group(browser.filter(({ record }) => record.event === "clock-witness"), ({ record }) => clockWitnessKey(record));
  const interruptions = group(browser.filter(({ record }) => namedClockInterruption(record)), ({ record }) => clockInterruptionKey(record));
  const ordinarySends = group(browser.filter(({ record }) => record.event === "opening-witness" && record.phase === "send" && positive(record)),
    ({ record }) => clockRequestKey({ ...record.scope, request: record.request }));
  audit?.charge(browser.length);
  const local = clockPrefixEntries(browser, scope.page, starts.get(scope.page)?.fromSequence);
  const boundaries = [];
  for (const clock of browser.filter(({ record }) => record.event === "clock" && !record.reason)) {
    let prefix = null;
    const phaseWitnesses = (phase, boundary = null) => {
      const key = clockWitnessKey(clock.record, phase);
      const local = browserWitnesses.get(key) ?? [];
      const values = index.clockWitnessIndex.get(key) ?? [];
      audit?.charge(local.length + values.length);
      const unique = new Map();
      // Include distinct wrong-role claims in the same exact phase bucket.
      // The selected browser's witnesses are visible only through this cut.
      // A proxy prepare can bound accept on ITS owner clock only; other
      // claimants retain their own native publication and cannot be filtered
      // using an unrelated owner's sequence or time.
      for (const entry of values) {
        const row = entry.record, slotId = slot(row.incarnation, row.sequence);
        if (row.incarnation === clock.record.incarnation && row.producer === "browser" || unique.has(slotId)) continue;
        const at = boundary && row.incarnation === boundary.incarnation ? publication(boundary) : publication(row);
        if (boundary && row.incarnation === boundary.incarnation && row.sequence > boundary.sequence || publication(row) > at) continue;
        const variants = index.slots.get(slotId) ?? [];
        audit?.charge(variants.length);
        const canonicalEntry = canonical(variants.filter(({ record }) => publication(record) <= at))[0];
        if (canonicalEntry && clockWitnessKey(canonicalEntry.record) === key) unique.set(slotId, canonicalEntry);
      }
      return [...local, ...unique.values()];
    };
    const prepares = phaseWitnesses("prepare");
    const prepareBoundary = prepares.length === 1 && prepares[0].record.incarnation === clock.record.owner && prepares[0].record.producer === "proxy" ? prepares[0].record : null;
    const lookup = phase => phase === "prepare" ? prepares : phaseWitnesses(phase, phase === "accept" ? prepareBoundary : null);
    const barriers = interruptions.get(clockInterruptionKey(clock.record)) ?? [];
    audit?.charge(barriers.length);
    const quartet = resolveClockQuartet(clock, lookup, { scope, interruptions: barriers, sameSegment(first, last) {
      if (first.record.producer === "browser") return local.get(first.record.sequence) === first && local.get(last.record.sequence) === last;
      prefix = audit ? audit.prefixView(last.record, starts) : provedPrefix(index, last.record, starts);
      if (!prefix.length) return false;
      const witness = prefixEntryAt(prefix, first.record.sequence);
      return witness && actualTraceRecordKey(witness.record) === actualTraceRecordKey(first.record);
    } });
    if (!quartet || !prefix?.length) continue;
    const candidates = ordinarySends.get(clockRequestKey(clock.record)) ?? [];
    audit?.charge(candidates.length);
    const sends = candidates.filter(({ record }) => record.sequence < clock.record.sequence && publication(record) <= publication(clock.record) && currentScope(record, scope));
    boundaries.push({ prepared: quartet.prepare.record, browserSend: sends.length === 1 ? sends[0].record : null, prefix });
  }
  return boundaries;
}

function clockBoundaries(browser, index, scope, audit = null) {
  const sends = new Map();
  const receipts = new Map();
  const clocks = [];
  for (const { record } of browser) {
    if (record.event === "clock" && !record.reason && scoped(record, scope) && record.revision === scope.revision) {
      clocks.push(record);
      continue;
    }
    if (record.event !== "opening-witness" || !currentScope(record, scope) || !positive(record)) continue;
    const target = record.phase === "send" ? sends : record.phase === "receipt" ? receipts : null;
    if (!target) continue;
    const key = requestKey(record);
    const list = target.get(key) ?? [];
    list.push(record);
    target.set(key, list);
  }
  const boundaries = [];
  for (const clock of clocks) {
    const candidates = audit ? audit.lookup("prepare", clockKey({ ...clock, incarnation: clock.owner }), Infinity, clock.preparedAt) :
      visibleOwner(index, clock.owner, Infinity, clock.preparedAt);
    const prepared = candidates.map(({ record }) => record).filter(prepare =>
      prepare.event === "opening-witness" && prepare.phase === "prepare" && positive(prepare) && prepare.at >= clock.captureEnd &&
      prepare.at <= clock.preparedAt && prepare.request === clock.request && prepare.epoch === clock.epoch &&
      currentScope(prepare, scope) && match(prepare.scope, clock, ["page", "action", "revision"]));
    if (prepared.length !== 1) continue;
    const [prepare] = prepared;
    const key = requestKey(prepare);
    const send = sends.get(key) ?? [];
    const receipt = receipts.get(key) ?? [];
    if (send.length !== 1 || receipt.length !== 1 || send[0].sequence >= receipt[0].sequence || receipt[0].sequence >= clock.sequence ||
      !match(send[0], receipt[0], ["attempt", "epoch"]) || send[0].epoch !== clock.epoch ||
      clock.sentAt > send[0].at || receipt[0].at > clock.receiptAt || publication(receipt[0]) > publication(clock)) continue;
    const possibleAccepts = audit ? audit.lookup("accept", acceptKey(prepare), prepare.sequence - 1, clock.preparedAt) : candidates;
    const accepted = possibleAccepts.filter(({ record }) => record.sequence < prepare.sequence && record.event === "opening-witness" &&
      record.phase === "accept" && positive(record) && record.at >= clock.receivedAt && requestKey(record) === key &&
      match(record, prepare, ["epoch", "row"]));
    if (accepted.length === 1) boundaries.push({ prepared: prepare, browserSend: send[0] });
  }
  return boundaries;
}

export function witnessPair(first, last) {
  return first.incarnation === last.incarnation && first.sequence < last.sequence &&
    match(first, last, ["row", "op", "resource", "peer", "epoch", "request", "link"]) && positive(first) && positive(last);
}

function witnesses(index, role, phase, screen) {
  // A candidate pair establishes its positive identity before its prefix is
  // checked. Whole-stream conflicts cannot silently select one answer.
  const entries = [];
  for (const values of index.owners.values()) for (const entry of canonical(values)) {
    const { record } = entry;
    if (record.producer === role && record.event === "opening-witness" && record.phase === phase && positive(record) && screen(record)) {
      entries.push(record);
    }
  }
  return entries;
}

function workerReceipts(proxy, index, scope, parentSend, audit = null) {
  if (!proxy.length) return [];
  const first = firstPrefix(proxy).record;
  const last = lastPrefix(proxy).record;
  const records = audit ? audit.lookup("ipcSend", ipcSendKey({ ...parentSend, incarnation: first.incarnation }),
    last.sequence, publication(last), first.sequence).map(({ record }) => record) : proxy.map(({ record }) => record);
  const result = [];
  for (const send of records) {
    if (send.event !== "opening-witness" || send.phase !== "ipc-send" || !positive(send) ||
      !currentScope(send, scope) || !match(send.scope, parentSend.scope, coordinates) || send.request !== parentSend.request) continue;
    const possibleReplies = audit ? audit.lookup("ipcReply", ipcReplyKey(send), last.sequence, publication(last), first.sequence).map(({ record }) => record) : records;
    const replies = possibleReplies.filter(record => record.event === "opening-witness" && record.phase === "ipc-receipt" &&
      requestKey(send) === requestKey(record) && witnessPair(send, record));
    if (replies.length !== 1) continue;
    const same = record => requestKey(send) === requestKey(record) && currentScope(record, scope);
    const worker = phase => audit ? audit.lookup("worker", workerKey({ ...send, producer: "worker", phase }))
      .map(({ record }) => record).filter(record => record.producer === "worker" && record.phase === phase && record.event === "opening-witness" && positive(record) && same(record)) :
      witnesses(index, "worker", phase, same);
    const accepted = worker("ipc-accept");
    const returned = worker("ipc-reply");
    if (accepted.length === 1 && returned.length === 1 && witnessPair(accepted[0], returned[0])) result.push(returned[0]);
  }
  return result;
}

function signalReceipts(browser, index, scope, audit = null) {
  const records = browser.map(({ record }) => record);
  const byPhysical = audit ? group(records, physicalKey) : null;
  const result = [];
  for (const accepted of records) {
    if (accepted.event !== "opening-witness" || accepted.row !== "Signal" || accepted.phase !== "signal-accept" ||
      !positive(accepted) || !currentScope(accepted, scope)) continue;
    const samePhysical = record => match(accepted, record, ["row", "op", "resource", "peer"]);
    const candidates = audit ? byPhysical.get(physicalKey(accepted)) ?? [] : records;
    audit?.charge(candidates.length);
    const prior = candidates.filter(record => record.sequence < accepted.sequence && samePhysical(record));
    const links = prior.filter(record => record.event === "opening-link" && record.phase === "attach" &&
      requestKey(record) === requestKey({ ...accepted, link: record.link }) && record.attempt === accepted.attempt);
    if (links.length !== 1 || !prior.some(record => record.event === "opening-op" && record.phase === "start") ||
      prior.some(record => record.phase === "discard" || record.phase === "detach" || !positive(record))) continue;
    const sameSignal = record => record.link === accepted.link && samePhysical(record) && !record.scope;
    const signal = (producer, phase) => audit ? audit.lookup("signal", signalKey({ ...accepted, producer, phase }))
      .map(({ record }) => record).filter(record => record.producer === producer && record.phase === phase && record.event === "opening-witness" && positive(record) && sameSignal(record)) :
      witnesses(index, producer, phase, sameSignal);
    const forward = signal("relay", "signal-forward");
    const answer = signal("relay", "signal-answer");
    const remote = signal("proxy", "signal-accept");
    const sent = signal("proxy", "signal-answer");
    if ([forward, answer, remote, sent].every(items => items.length === 1) &&
      witnessPair(forward[0], answer[0]) && witnessPair(remote[0], sent[0])) result.push(answer[0], sent[0]);
  }
  return result;
}


function visibleWindowStarts(captures, index, browser, audit = null) {
  const starts = new Map();
  const observers = new Map(browser.map(entry => [tuple(entry.source.role, entry.source.line), entry]));
  for (const [role, capture] of Object.entries(captures)) {
    if (capture.mode !== "window") continue;
    for (const declaration of capture.owners) {
      const first = canonical(index.slots.get(slot(declaration.incarnation, declaration.fromSequence)) ?? [])[0];
      if (!first || !windowWitness(declaration.start, role, declaration.incarnation, declaration.fromSequence, first, observers)) continue;
      starts.set(declaration.incarnation, { fromSequence: declaration.fromSequence });
    }
  }
  if (index.nativeCheckpoints) {
    const pair = checkpointWindowPair(captures);
    if (pair) {
      const entry = observers.get(tuple("browser", pair.proxy.start.line));
      const trusted = clockPrefixEntries(browser, pair.page, undefined, true);
      const proof = captures.browser.mode === "stream" && entry && trusted.get(entry.record.sequence) === entry &&
        browser.filter(({ record }) => record.event === "capture-checkpoint" && checkpointNonce(record) === checkpointNonce(entry.record)).length === 1 ?
        checkpointReceiptPair(entry, pair, "start", (owner, seq) => checkpointMarker(index, owner, seq, audit)) : null;
      for (const [owner, start] of checkpointStarts(pair, proof)) starts.set(owner, start);
    }
  }
  return starts;
}

// A prospective graph may use only a window start independently witnessed
// by the currently admitted browser prefix, not the retrospective suffix.
export function clockWindowStarts(index, captures, entries) {
  return visibleWindowStarts(captures, index, entries.filter(({ record }) => record.producer === "browser"));
}

const browserVisible = (entry, marker) => entry.record.producer === "browser" && entry.record.sequence <= marker.sequence && publication(entry.record) <= marker.at;
function browserEvidence(index, selected, marker, diagnostics, charge = () => {}) {
  const visible = (index.owners.get(selected.page) ?? []).filter(entry => {
    charge(1);
    return browserVisible(entry, marker);
  });
  charge(visible.length);
  return canonical(visible, diagnostics);
}

export function admittedEvidence(index, selected, marker, captures, options = {}) {
  const audit = options.audit ? index.audit ?? auditJoins(index) : null;
  const diagnostics = [];
  const browser = browserEvidence(index, selected, marker, diagnostics);
  const observed = actionLifecycle(browser, selected, { prospective: true });
  const scope = { ...observed.scope, ...(marker.entry?.record.event === "capture-checkpoint" ? {} : marker.entry?.record.scope),
    ...(marker.entry?.record.attempt === undefined ? {} : { attempt: marker.entry.record.attempt }) };

  const admitted = new Map();
  const observationWatermarks = new Map();
  const starts = visibleWindowStarts(captures, index, browser, audit);
  const addPrefix = (boundary, preproved = null, observational = false) => {
    if (!boundary || boundary.incarnation === selected.page) return [];

    const prefix = preproved ?? (audit ? audit.prefixView(boundary, starts) : provedPrefix(index, boundary, starts));
    const old = admitted.get(boundary.incarnation) ?? [];
    if (prefix.length > old.length) admitted.set(boundary.incarnation, prefix);
    if (prefix.length && !observational && boundary.request !== undefined) {
      const key = tuple(boundary.incarnation, observationRequestKey(boundary));
      const previous = observationWatermarks.get(key);
      if (!previous || previous.sequence < boundary.sequence) observationWatermarks.set(key, boundary);
    }
    return prefix;
  };
  const clocks = index.clockWitnesses === true ? dedicatedClockBoundaries(browser, index, scope, audit, starts) : clockBoundaries(browser, index, scope, audit);
  for (const { prepared, browserSend, prefix } of clocks) {
    const proxy = addPrefix(prepared, prefix);
    // Flat clock witnesses are not ordinary opening requests and cannot
    // establish a worker's unrelated native IPC chain.
    if (browserSend) for (const reply of workerReceipts(proxy, index, scope, browserSend, audit)) addPrefix(reply);
  }
  for (const { record } of browser) if (currentScope(record, scope)) addPrefix(exactResponse(record, index, starts, audit));
  for (const response of signalReceipts(browser, index, scope, audit)) addPrefix(response);
  for (const response of readinessBoundaries(browser, index, scope, audit)) addPrefix(response);
  const identities = observationRequests(browser);
  if (index.nativeCheckpoints) {
    const pair = checkpointWindowPair(captures);
    const start = pair && starts.get(pair.proxy.incarnation);
    if (start?.startReceipt) {
      const trusted = clockPrefixEntries(browser, pair.page, undefined, true);
      const receipts = browser.filter(({ record }) => record.event === "capture-checkpoint" && record.capture === pair.capture);
      const intervals = checkpointActionIntervals(observed, count => audit?.charge(count));
      const nonces = group(receipts, ({ record }) => checkpointNonce(record));
      const barriers = browser.filter(({ record }) => ["loss", "discontinuity"].includes(record.event) &&
        [pair.proxy.incarnation, pair.worker.incarnation].includes(record.owner));
      let previous = start.startReceipt.record;
      for (const entry of receipts) {
        const r = entry.record;
        if (r.sequence <= start.startReceipt.record.sequence) continue;
        const increasing = r.proxy.sequence > previous.proxy.sequence && r.worker.sequence > previous.worker.sequence;
        previous = r;
        if (r.phase !== "sample" || !increasing || trusted.get(r.sequence) !== entry || nonces.get(checkpointNonce(r)).length !== 1 ||
          !checkpointRequestCurrent(r, scope, identities, intervals, count => audit?.charge(count))) continue;
        audit?.charge(barriers.length);
        if (barriers.some(({ record }) => record.sequence >= start.startReceipt.record.sequence && record.sequence <= r.sequence)) continue;
        const proof = checkpointReceiptPair(entry, pair, "sample", (owner, seq) => checkpointMarker(index, owner, seq, audit));
        if (!proof) continue;
        const proxy = audit ? audit.prefixView(proof.proxy.record, starts) : provedPrefix(index, proof.proxy.record, starts);
        const worker = audit ? audit.prefixView(proof.worker.record, starts) : provedPrefix(index, proof.worker.record, starts);
        if (proxy.length && worker.length) {
          addPrefix(proof.proxy.record, proxy, true);
          addPrefix(proof.worker.record, worker, true);
        }
      }
    }
  }
  const remote = [];
  for (const [owner, winner] of admitted) {
    const prefix = materializePrefix(winner);
    // The winning raw prefix also owns continuity for playlist proof. Do
    // not create a second array for a request-filtered logical view.
    admitted.set(owner, prefix);
    audit?.charge(prefix.length);
    for (const entry of prefix) {
      const { record } = entry;
      if (!proxyObservation(record)) { remote.push(entry); continue; }
      // A prefix admitted by a different concurrent request is not a receipt
      // for the new observation's request. Keep its remote facts out until
      // the exact request's own response/clock watermark is witnessed.
      const boundary = observationWatermarks.get(tuple(record.incarnation, observationRequestKey(record)));
      if (!boundary || record.sequence > boundary.sequence || !sameObservationScope(record, boundary)) continue;
      // hasObservationRequest performs a scope pass and consumer census.
      audit?.charge((identities.get(observationRequestKey(record))?.length ?? 0) * 2);
      if (hasObservationRequest(identities, record)) remote.push(entry);
    }
  }
  // No global capture or suffix conflict diagnostic is admitted into this view.
  return { entries: browser.concat(remote), diagnostics: diagnostics.filter(finding => finding.code !== "duplicate-record"),
    ...(index.playlistRetention ? { playlistApertures: { starts, prefixes: admitted } } : {}) };
}

const playlistRecord = record => record.event === "delivery-edge" && record.row === "B6.a.p" && record.kind === "playlist-retained";
const playlistScope = lifecycle => Object.fromEntries(DELIVERY_SCOPE_FIELDS.filter(field => Object.hasOwn(lifecycle.scope, field)).map(field => [field, lifecycle.scope[field]]));
const playlistCharge = budget => count => budget.charge(count, null, "playlist-retention-proof-expansion");

// The current logical records are the only transfer evidence. Raw native
// owner prefixes are supplied independently by the same admission verifier,
// including the request-filtered slots solely for native continuity.
export function playlistRetentionProofs(index, admitted, lifecycle, apertures, budget, through = Infinity) {
  if (!index.playlistRetention) return null;
  const results = new Map();
  const charge = playlistCharge(budget);
  const scope = playlistScope(lifecycle);
  if (!hasDeliveryScope(scope) || !Number.isFinite(lifecycle.originAt)) return results;
  const possible = index.playlistClaims.get(tuple(scope.page, scope.action)) ?? [];
  charge(possible.length);
  if (!possible.some(({ record }) => record.scope.revision === scope.revision && record.sequence <= through)) return results;
  const rawOwners = new Map(), support = new Map();
  const verifiedPrefixes = last => {
    const { starts = new Map(), prefixes = new Map() } = (typeof apertures === "function" ? apertures(charge) : apertures) ?? {};
    let proxy, worker;
    for (const start of starts.values()) {
      charge(1);
      if (!start.checkpoint || !start.startMarker || !start.startReceipt) continue;
      if (start.producer === "proxy") proxy ??= start;
      if (start.producer === "worker") worker ??= start;
      if (proxy && worker) break;
    }
    const descriptors = [];
    if (proxy && worker) for (const start of [proxy, worker]) {
      const owner = start.startMarker.record.incarnation;
      const raw = prefixes.get(owner);
      if (!raw?.length || raw[0] !== start.startMarker) continue;
      for (const entry of [proxy.startMarker, worker.startMarker, start.startReceipt]) {
        charge(1);
        support.set(slot(entry.record.incarnation, entry.record.sequence), entry);
      }
      const fromSequence = raw[0].record.sequence, throughSequence = raw.at(-1).record.sequence;
      rawOwners.set(owner, { fromSequence, throughSequence, raw });
      descriptors.push({ owner, fromSequence, throughSequence, at: publication(last), records: raw,
        startReceipt: start.startReceipt.record, proxyStart: proxy.startMarker.record, workerStart: worker.startMarker.record });
    }
    return descriptors;
  };
  const { proof, sources: logical } = resolvePlaylistRetentionEntries(admitted, { scope,
    originAt: lifecycle.originAt, verifiedPrefixes, charge });
  const rawCheckpoint = ref => {
    const owner = rawOwners.get(ref.owner);
    if (!owner || ref.sequence < owner.fromSequence || ref.sequence > owner.throughSequence) return null;
    const entry = owner.raw[ref.sequence - owner.fromSequence];
    return entry?.record.event === "capture-checkpoint" && entry.record.incarnation === ref.owner && entry.record.sequence === ref.sequence ? entry : null;
  };
  for (const value of proof) {
    const key = slot(value.owner, value.sequence);
    const original = logical.get(key);
    if (!original || !playlistRecord(original.record)) continue;
    const evidence = [];
    let complete = true;
    for (const ref of value.evidence) {
      charge(1);
      const id = slot(ref.owner, ref.sequence);
      const entry = logical.get(id) ?? support.get(id) ?? rawCheckpoint(ref);
      if (!entry) { complete = false; break; }
      evidence.push(entry.source);
    }
    results.set(key, complete ? { state: value.state, reason: value.reason, evidence } :
      { state: "unknown", reason: "missing-bound", evidence: [original.source] });
  }
  return results;
}

// A native predecessor from another actual action cannot establish the
// shared resolver's same-action lineage, whatever remote evidence arrives.
// This is an exact negative, not a reconstruction of missing parser evidence.
function crossActionParser(claim, parser) {
  return parser?.event === "delivery-edge" && parser.producer === "browser" && parser.row === "B6.a.p" &&
    parser.kind === "parse-playlist" && parser.phase === "end" && parser.outcome === "success" &&
    parser.incarnation === claim.incarnation && parser.sequence < claim.sequence && sameReference(claim.predecessor, parser) &&
    match(parser, claim, ["player", "selection", "item", "stream"]) &&
    match(parser.scope, claim.scope, ["page", "consumer"]) && parser.scope.action !== claim.scope.action;
}

function impossiblePlaylistProofs(index, selected, lifecycle, marker, budget) {
  const charge = playlistCharge(budget);
  const scope = playlistScope(lifecycle);
  if (!hasDeliveryScope(scope)) return null;
  const visibleSlot = (owner, sequence) => {
    const values = index.slots.get(slot(owner, sequence)) ?? [];
    charge(values.length);
    const visible = values.filter(entry => browserVisible(entry, marker));
    charge(visible.length);
    return canonical(visible)[0]?.record;
  };
  const candidates = index.playlistClaims.get(tuple(selected.page, selected.action)) ?? [];
  let seen = false;
  for (const candidate of candidates) {
    charge(1);
    if (!browserVisible(candidate, marker) || !sameDeliveryScope(candidate.record.scope, scope)) continue;
    const row = visibleSlot(candidate.record.incarnation, candidate.record.sequence);
    // Never use a disputed claim or an unverified/missing parser as a
    // definitive negative. A possibly valid local claim needs normal proof.
    if (!row || !playlistRecord(row) || !sameDeliveryScope(row.scope, scope)) return null;
    seen = true;
    if (row.phase !== "observe" && !crossActionParser(row, visibleSlot(row.incarnation, row.predecessor.sequence))) return null;
  }
  if (!seen) return null;
  const browser = browserEvidence(index, selected, marker, [], charge);
  charge(browser.length);
  const actual = actionLifecycle(browser, selected, { prospective: true });
  if (!sameDeliveryScope(playlistScope(actual), scope) || actual.originAt !== lifecycle.originAt) return null;
  const slots = new Map(), current = [];
  for (const entry of browser) {
    charge(1);
    const { record } = entry;
    slots.set(record.sequence, record);
    if (playlistRecord(record) && sameDeliveryScope(record.scope, scope)) current.push(entry);
  }
  const results = new Map();
  for (const entry of current) {
    charge(1);
    const row = entry.record;
    if (row.phase !== "observe" && !crossActionParser(row, slots.get(row.predecessor.sequence))) return null;
    results.set(slot(row.incarnation, row.sequence), { state: "unknown", reason: row.phase === "observe" ? row.reason : "missing-predecessor", evidence: [entry.source] });
  }
  return results;
}

// Retrospective operations can describe all observed native work, but the
// retained disposition still needs an independently admitted action horizon.
export function retrospectivePlaylistProofs(index, selected, lifecycle, captures, budget, audit = false, reuse = null) {
  if (!index.playlistRetention) return null;
  if (!index.playlistClaims.has(tuple(selected.page, selected.action))) return new Map();
  const source = lifecycle.end ?? markerEvidence(index, selected.page).at(-1);
  if (!source) return new Map();
  const marker = { kind: lifecycle.end ? "terminal" : "evidence-change", sequence: source.record.sequence, at: publication(source.record), entry: source };
  const impossible = impossiblePlaylistProofs(index, selected, lifecycle, marker, budget);
  if (impossible) return impossible;
  const view = admittedEvidence(index, selected, marker, captures, { audit });
  const prefix = actionLifecycle(view.entries, selected, { prospective: true });
  const proofs = playlistRetentionProofs(index, view.entries, prefix, view.playlistApertures, budget, marker.sequence);
  if (reuse && audit && marker.kind === "terminal") Object.assign(reuse, { index, selected, captures, marker, view, prefix, proofs });
  return proofs;
}

const proofKinds = new Set(["opening-cut", "delivery-cut"]);

// Focused replays validate their own marker. Their aggregate coverage is not
// the logging verdict, and their retrospective support is not a watermark.
export const focusedMarkers = (entries, selected) => entries.filter(({ record }) => proofKinds.has(record.event) && scoped(record, selected));

// The original contract reducer for one native selector. Both standard and
// checkpointed modes retain proof.cut omission and native record order.
export function focusedProof(records, marker) {
  const { scope } = marker;
  const proof = marker.event === "delivery-cut" ? reconstructDeliveryCut(records, { ...scope, cut: marker.cut }) :
    reconstructOpeningCut(records, { ...scope, attempt: marker.attempt,
      kind: marker.kind, sequence: marker.sequence, expectedAtomIds: OPENING_ROW_IDS });
  return proof.cut ? { event: marker.event, marker, proof } : null;
}

export function focusedEvidence(entries, selected, cutoff = null) {
  const markers = focusedMarkers(entries, selected);
  const records = entries.map(({ record }) => record);
  const result = [];
  for (const { record: marker } of markers) {
    if (cutoff !== null && marker.sequence !== cutoff) continue;
    const value = focusedProof(records, marker);
    if (value) result.push(value);
  }
  return result;
}
