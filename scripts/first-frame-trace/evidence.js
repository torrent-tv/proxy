import { actualTraceRecordKey, OPENING_ROW_IDS } from "../../contract/actual-trace.js";
import { reconstructDeliveryCut } from "../../contract/delivery-trace-replay.js";
import { reconstructOpeningCut } from "../../contract/opening-trace-replay.js";
import { actionLifecycle, publication, scoped, slot } from "./action.js";
import { canonicalRecords, windowWitness } from "./intake.js";

const tuple = (...values) => JSON.stringify(values);
const match = (left, right, fields) => fields.every(field => (left?.[field] ?? null) === (right?.[field] ?? null));
const coordinates = ["page", "action", "revision", "consumer", "generation", "seekId"];
const requestKey = ({ scope, request, link }) => tuple(...coordinates.map(field => scope?.[field]), request, link);
const sameReference = (point, candidate) => match(point, {
  owner: candidate.incarnation, sequence: candidate.sequence, op: candidate.op, phase: candidate.phase
}, ["owner", "sequence", "op", "phase"]);
const positive = record => record.reason === undefined && !["failed", "cancelled", "superseded", "refused", "timeout"].includes(record.outcome);
const currentScope = (record, scope) => record.scope?.page === scope.page && record.scope?.action === scope.action &&
  coordinates.filter(field => scope[field] !== undefined).every(field => (record.scope[field] ?? null) === (scope[field] ?? null)) &&
  (scope.attempt === undefined || record.attempt === undefined || record.attempt === scope.attempt);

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
export function evidenceIndex(entries) {
  const slots = group(entries, ({ record }) => slot(record.incarnation, record.sequence));
  const owners = group(entries, ({ record }) => record.incarnation);
  return { slots, owners };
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

function visibleOwner(index, owner, through = Infinity, at = Infinity) {
  const values = (index.owners.get(owner) ?? []).filter(({ record }) => record.sequence <= through && publication(record) <= at);
  return canonical(values);
}

// An independently verified start, not a reconstruction from the scenario's
// observed first/last rows, is required when the real stream begin is absent.
function provedPrefix(index, boundary, starts) {
  const owner = boundary.incarnation;
  const available = visibleOwner(index, owner, boundary.sequence, publication(boundary));
  const first = available[0]?.record;
  const from = first?.event === "stream" && first.phase === "begin" ? 1 : starts.get(owner)?.fromSequence;
  if (from === undefined || from > boundary.sequence || boundary.sequence - from >= available.length) return [];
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
  return last && actualTraceRecordKey(last) === actualTraceRecordKey(boundary) ? prefix : [];
}

function exactResponse(record, index, starts) {
  const pointer = record.predecessor;
  if (!pointer || pointer.owner === record.incarnation || record.event !== "delivery-edge" ||
    record.phase !== "receive" || !positive(record) || !["done-marker", "response-receive", "transfer-receipt"].includes(record.kind)) return null;
  const candidates = canonical(index.slots.get(slot(pointer.owner, pointer.sequence)) ?? []);
  const remote = candidates[0]?.record;
  if (remote?.producer !== "proxy" || remote.event !== "delivery-edge" || !sameReference(pointer, remote) || !positive(remote) ||
    !match(record, remote, ["request", "wire", "traffic"]) || !match(record.scope, remote.scope, coordinates)) return null;
  if (record.wire === undefined) {
    return remote.row === "HTTP" && remote.kind === "local-eof" && remote.outcome === "success" &&
      remote.status === record.status && remote.sizeBytes === record.sizeBytes ? remote : null;
  }
  if (record.kind !== "done-marker" || remote.kind !== "done-marker" || remote.phase !== "dispatch" ||
    remote.direction !== "down" || record.direction !== "down") return null;
  const nativeIntake = visibleOwner(index, remote.incarnation, remote.sequence, publication(remote)).some(({ record: intake }) =>
    intake.sequence < remote.sequence && intake.event === "delivery-edge" && intake.kind === "request-intake" && positive(intake) &&
    intake.phase === "receive" && match(intake, remote, ["request", "wire", "traffic", "association", "lane"]) &&
    match(intake.scope, remote.scope, coordinates));
  const witnessedWindow = starts.get(remote.incarnation);
  return nativeIntake || witnessedWindow && remote.sequence >= witnessedWindow.fromSequence ? remote : null;
}

function clockBoundaries(browser, index, scope) {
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
    const candidates = visibleOwner(index, clock.owner, Infinity, clock.preparedAt);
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
    const accepted = candidates.filter(({ record }) => record.sequence < prepare.sequence && record.event === "opening-witness" &&
      record.phase === "accept" && positive(record) && record.at >= clock.receivedAt && requestKey(record) === key &&
      match(record, prepare, ["epoch", "row"]));
    if (accepted.length === 1) boundaries.push({ prepared: prepare, browserSend: send[0] });
  }
  return boundaries;
}

function witnessPair(first, last) {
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

function workerReceipts(proxy, index, scope, parentSend) {
  const records = proxy.map(({ record }) => record);
  const result = [];
  for (const send of records) {
    if (send.event !== "opening-witness" || send.phase !== "ipc-send" || !positive(send) ||
      !currentScope(send, scope) || !match(send.scope, parentSend.scope, coordinates) || send.request !== parentSend.request) continue;
    const replies = records.filter(record => record.event === "opening-witness" && record.phase === "ipc-receipt" &&
      requestKey(send) === requestKey(record) && witnessPair(send, record));
    if (replies.length !== 1) continue;
    const same = record => requestKey(send) === requestKey(record) && currentScope(record, scope);
    const accepted = witnesses(index, "worker", "ipc-accept", same);
    const returned = witnesses(index, "worker", "ipc-reply", same);
    if (accepted.length === 1 && returned.length === 1 && witnessPair(accepted[0], returned[0])) result.push(returned[0]);
  }
  return result;
}

function signalReceipts(browser, index, scope) {
  const records = browser.map(({ record }) => record);
  const result = [];
  for (const accepted of records) {
    if (accepted.event !== "opening-witness" || accepted.row !== "Signal" || accepted.phase !== "signal-accept" ||
      !positive(accepted) || !currentScope(accepted, scope)) continue;
    const samePhysical = record => match(accepted, record, ["row", "op", "resource", "peer"]);
    const prior = records.filter(record => record.sequence < accepted.sequence && samePhysical(record));
    const links = prior.filter(record => record.event === "opening-link" && record.phase === "attach" &&
      requestKey(record) === requestKey({ ...accepted, link: record.link }) && record.attempt === accepted.attempt);
    if (links.length !== 1 || !prior.some(record => record.event === "opening-op" && record.phase === "start") ||
      prior.some(record => record.phase === "discard" || record.phase === "detach" || !positive(record))) continue;
    const sameSignal = record => record.link === accepted.link && samePhysical(record) && !record.scope;
    const forward = witnesses(index, "relay", "signal-forward", sameSignal);
    const answer = witnesses(index, "relay", "signal-answer", sameSignal);
    const remote = witnesses(index, "proxy", "signal-accept", sameSignal);
    const sent = witnesses(index, "proxy", "signal-answer", sameSignal);
    if ([forward, answer, remote, sent].every(items => items.length === 1) &&
      witnessPair(forward[0], answer[0]) && witnessPair(remote[0], sent[0])) result.push(answer[0], sent[0]);
  }
  return result;
}


function visibleWindowStarts(captures, index, browser) {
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
  return starts;
}

export function admittedEvidence(index, selected, marker, captures) {
  const diagnostics = [];
  const visible = (index.owners.get(selected.page) ?? []).filter(({ record }) =>
    record.producer === "browser" && record.sequence <= marker.sequence && publication(record) <= marker.at);
  const browser = canonical(visible, diagnostics);
  const observed = actionLifecycle(browser, selected, { prospective: true });
  const scope = { ...observed.scope, ...marker.entry?.record.scope,
    ...(marker.entry?.record.attempt === undefined ? {} : { attempt: marker.entry.record.attempt }) };

  const admitted = new Map();
  const starts = visibleWindowStarts(captures, index, browser);
  const addPrefix = boundary => {
    if (!boundary || boundary.incarnation === selected.page) return [];

    const prefix = provedPrefix(index, boundary, starts);
    const old = admitted.get(boundary.incarnation) ?? [];
    if (prefix.length > old.length) admitted.set(boundary.incarnation, prefix);
    return prefix;
  };
  for (const { prepared, browserSend } of clockBoundaries(browser, index, scope)) {
    const proxy = addPrefix(prepared);
    for (const reply of workerReceipts(proxy, index, scope, browserSend)) addPrefix(reply);
  }
  for (const { record } of browser) if (currentScope(record, scope)) addPrefix(exactResponse(record, index, starts));
  for (const response of signalReceipts(browser, index, scope)) addPrefix(response);
  // No global capture or suffix conflict diagnostic is admitted into this view.
  return { entries: browser.concat([...admitted.values()].flat()), diagnostics: diagnostics.filter(finding => finding.code !== "duplicate-record") };
}

const proofKinds = new Set(["opening-cut", "delivery-cut"]);

// Focused replays validate their own marker. Their aggregate coverage is not
// the logging verdict, and their retrospective support is not a watermark.
export function focusedEvidence(entries, selected, cutoff = null) {
  const markers = entries.filter(({ record }) => proofKinds.has(record.event) && scoped(record, selected));
  const records = entries.map(({ record }) => record);
  const result = [];
  for (const { record: marker } of markers) {
    const { scope } = marker;
    if (cutoff !== null && marker.sequence !== cutoff) continue;
    if (marker.event === "delivery-cut") {
      const proof = reconstructDeliveryCut(records, { ...scope, cut: marker.cut });
      if (proof.cut) result.push({ event: marker.event, marker, proof });
    } else {
      const proof = reconstructOpeningCut(records, { ...scope, attempt: marker.attempt,
        kind: marker.kind, sequence: marker.sequence, expectedAtomIds: OPENING_ROW_IDS });
      if (proof.cut) result.push({ event: marker.event, marker, proof });
    }
  }
  return result;
}
