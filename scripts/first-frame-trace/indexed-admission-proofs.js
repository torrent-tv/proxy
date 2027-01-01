import { publication, scoped, slot } from "./action.js";
import { acceptKey, clockKey, clockRequestKey, clockWitnessKey, clockInterruptionKey, namedClockInterruption, resolveClockQuartet, coordinates, currentScope, hasObservationRequest, ipcReplyKey, ipcSendKey, match,
  nativeKey, observationRequestKey, physicalKey, positive, requestKey, sameObservationScope, sameReference,
  signalKey, tuple, witnessPair, workerKey, checkpointContext, checkpointNonce, checkpointRequestCurrent, checkpointStarts } from "./evidence.js";
import { windowWitness, checkpointWindowPair, checkpointReceiptPair } from "./intake.js";

// A scope query walks only the compatible branches. An absent scope coordinate
// is a wildcard for native/opening witnesses, but not for readiness or clocks.
const exact = (field, normalize = value => value) => ({ field, normalize, wildcard: false, optional: false });
const nullable = value => value ?? null;
const currentFields = [exact("page"), exact("action"), ...coordinates.slice(2).map(field => ({
  ...exact(field, nullable), wildcard: true
})), { field: "attempt", normalize: value => value, wildcard: true, optional: true }];
const clockFields = [exact("page"), exact("action"), exact("revision")];
const readinessFields = ["page", "action", "revision", "seekId"].map(field => exact(field, nullable));
const checkpointFields = ["page", "action", "revision", "consumer", "generation", "seekId"].map(field => exact(field));
const fieldsByFamily = [clockFields, currentFields, currentFields, readinessFields, checkpointFields];

function scopeIndex(fields, visit) {
  const root = new Map();
  const path = values => fields.map(({ field, normalize }) => normalize(values[field]));
  function insert(values, key) {
    let branch = root;
    for (const value of path(values)) {
      if (!branch.has(value)) branch.set(value, new Map());
      branch = branch.get(value);
    }
    branch.set(key, true);
  }
  function remove(values, key) {
    const nodes = [root];
    const keys = path(values);
    for (const value of keys) nodes.push(nodes.at(-1).get(value));
    nodes.at(-1).delete(key);
    for (let i = keys.length - 1; i >= 0 && nodes[i + 1].size === 0; i--) nodes[i].delete(keys[i]);
  }
  function* matching(scope, branch = root, depth = 0) {
    visit(1);
    if (depth === fields.length) {
      yield* branch.keys();
      return;
    }
    const { field, normalize, wildcard, optional } = fields[depth];
    const value = scope[field];
    if (wildcard && value === undefined) {
      for (const next of branch.values()) yield* matching(scope, next, depth + 1);
      return;
    }
    const next = branch.get(normalize(value));
    if (next) yield* matching(scope, next, depth + 1);
    if (optional && value !== undefined && branch.has(undefined)) yield* matching(scope, branch.get(undefined), depth + 1);
  }
  return { insert, remove, matching };
}

const scopeValues = (family, record) => family === 4 ? checkpointContext(record) : family === 0 ? record : family === 3 ? record.scope ?? record :
  { ...record.scope, attempt: record.attempt };
const relevantScopeFields = fieldsByFamily.map((fields, family) => [
  ...fields.map(({ field }) => field), ...(family === 3 ? ["consumer"] : [])
]);
// A clock is selected by its revision, while its prepare/send/receipt/IPC
// witnesses can depend on all current coordinates.
relevantScopeFields[0] = currentFields.map(({ field }) => field);
const scopeChanged = (family, before, after) => !before ||
  relevantScopeFields[family].some(field => before[field] !== after[field]);

function bucketAdd(map, key, value, adding) {
  let values = map.get(key);
  if (adding) {
    if (!values) map.set(key, values = new Map());
    values.set(value.record.sequence, value);
  } else if (values) {
    values.delete(value.record.sequence);
    if (!values.size) map.delete(key);
  }
}

const requestDependency = key => tuple("request", key);
const ownerDependency = owner => tuple("window", owner);
const leaseDependency = key => tuple("physical", key);
const nativeAnchor = record => record.event === "delivery-edge" && record.phase === "receive" &&
  positive(record) && record.predecessor && record.predecessor.owner !== record.incarnation &&
  ["done-marker", "response-receive", "transfer-receipt"].includes(record.kind);
const signalAnchor = record => record.event === "opening-witness" && record.row === "Signal" &&
  record.phase === "signal-accept" && positive(record);
const receiptAnchor = record => record.event === "readiness-observation" && record.phase === "received";
const firstValue = map => map?.values().next().value;
const sameContribution = (left, right) => left.observational === right.observational && left.boundary === right.boundary && left.prefix.owner === right.prefix.owner &&
  left.prefix.from === right.prefix.from && left.prefix.through === right.prefix.through && left.prefix.at === right.prefix.at &&
  left.prefix.length === right.prefix.length && left.order.every((value, i) => value === right.order[i]) &&
  left.order.length === right.order.length;

/** Incremental receipt groups. Remote evidence is immutable; only browser
 * visibility, effective scope and independently witnessed window starts move. */
export function createProofIndex(selected, remote, captures, charge, visit, clockWitnesses = false, nativeCheckpoints = false) {
  const groupScopes = fieldsByFamily.slice(0, nativeCheckpoints ? 5 : 4).map(fields => scopeIndex(fields, visit));
  const groups = new Map();
  const dirty = new Set();
  const reverse = new Map();
  const sends = new Map();
  const receipts = new Map();
  const dedicatedWitnesses = new Map();
  const dedicatedInterruptions = new Map();
  const dedicatedOrdinarySends = new Map();
  const clockSequences = [];
  let visibleAt = Infinity;

  // Only live clock anchors whose owner prefix can have changed are dirty.
  function clockLowerBound(sequence) {
    let lo = 0, hi = clockSequences.length;
    while (lo < hi) {
      visit(1);
      const middle = Math.floor((lo + hi) / 2);
      if (clockSequences[middle] < sequence) lo = middle + 1;
      else hi = middle;
    }
    return lo;
  }
  function updateClockSequence(entry, adding) {
    const { sequence, incarnation } = entry.record;
    const at = clockLowerBound(sequence);
    if (adding && clockSequences[at] !== sequence) {
      touch(clockSequences.length - at + 1, "dedicated-clock-anchor-index", entry.source);
      clockSequences.splice(at, 0, sequence);
    } else if (!adding && clockSequences[at] === sequence) {
      touch(clockSequences.length - at, "dedicated-clock-anchor-index", entry.source);
      clockSequences.splice(at, 1);
    }
    for (let i = at; i < clockSequences.length; i++) {
      touch(1, "dedicated-clock-prefix-change", entry.source);
      dirty.add(tuple(0, slot(incarnation, clockSequences[i])));
    }
  }
  const physical = new Map();
  const requested = new Map();
  const received = new Map();
  const identities = new Map();
  const identityPositions = new Map();
  const changedIdentityKeys = new Set();
  const checkpointPair = nativeCheckpoints ? checkpointWindowPair(captures) : null;
  const starts = checkpointPair ? checkpointStarts(checkpointPair) : new Map();
  const checkpointReceiptSequences = [], checkpointSampleSequences = [];
  const checkpointReceipts = new Map(), checkpointNonces = new Map();
  let checkpointStartEntry = null, checkpointStartDirty = Boolean(checkpointPair);
  const windowDeclarations = new Map();
  const visibleWindows = new Map();
  let previousScope;
  let receiptKeyRecomputes = 0;
  let largestDirtyGroup = { size: 0, reason: null, source: null };

  function touch(count, reason, source) {
    if (count > largestDirtyGroup.size) largestDirtyGroup = { size: count, reason, source };
    charge(count, reason, source);
    visit(count);
  }

  function depend(group, key) {
    if (group.deps.has(key)) return;
    group.deps.add(key);
    if (!reverse.has(key)) reverse.set(key, new Set());
    reverse.get(key).add(group.key);
  }

  function unlink(group) {
    for (const key of group.deps) {
      const users = reverse.get(key);
      users.delete(group.key);
      if (!users.size) reverse.delete(key);
    }
    group.deps.clear();
  }

  function invalidate(key, source, before) {
    const users = reverse.get(key);
    if (!users) return;
    touch(users.size, "reverse-proof-dependency", source);
    for (const id of users) {
      const group = groups.get(id);
      if (group?.entry && group.entry.record.sequence > before) dirty.add(id);
    }
  }

  // Ordinary reverse dependencies do not depend on browser sequence. Physical
  // dependencies, in contrast, are the records strictly before Signal accept.
  const invalidateAll = (key, source) => invalidate(key, source, -Infinity);

  function anchor(family, entry, adding, identity = slot(entry.record.incarnation, entry.record.sequence)) {
    const key = tuple(family, identity);
    let group = groups.get(key);
    if (group?.entry) groupScopes[family].remove(group.values, key);
    if (!group) {
      if (!adding) return;
      group = { family, key, deps: new Set(), proofs: [] };
      groups.set(key, group);
    }
    group.entry = adding ? entry : null;
    if (adding) {
      group.values = scopeValues(family, entry.record);
      groupScopes[family].insert(group.values, key);
    }
    dirty.add(key);
  }

  // A capture declaration remains a declaration until its exact external
  // witness is canonical and visible. A later disputed witness retracts it.
  let declarationOrder = 0;
  for (const [role, capture] of Object.entries(captures)) {
    if (capture.mode !== "window") continue;
    for (const declaration of capture.owners) {
      const bound = declaration.start;
      if (!bound) continue;
      const key = tuple(bound.role, bound.line);
      const values = windowDeclarations.get(key) ?? [];
      values.push({ role, declaration, order: declarationOrder++ });
      windowDeclarations.set(key, values);
    }
  }

  function updateWindow(entry, adding) {
    const key = tuple(entry.source.role, entry.source.line);
    const declarations = windowDeclarations.get(key);
    if (!declarations) return;
    touch(declarations.length, "window-witness", entry.source);
    for (const { role, declaration, order } of declarations) {
      const owner = declaration.incarnation;
      const old = starts.get(owner)?.fromSequence;
      const active = visibleWindows.get(owner) ?? new Map();
      const target = adding && remote.whole(owner, declaration.fromSequence);
      if (target && windowWitness(declaration.start, role, owner, declaration.fromSequence, target, new Map([[key, entry]]))) {
        active.set(order, declaration.fromSequence);
      } else active.delete(order);
      if (active.size) {
        visibleWindows.set(owner, active);
        touch(active.size, "window-start-selection", entry.source);
        let last = -1;
        for (const candidate of active.keys()) if (candidate > last) last = candidate;
        starts.set(owner, { fromSequence: active.get(last) });
      } else {
        visibleWindows.delete(owner);
        starts.delete(owner);
      }
      if (starts.get(owner)?.fromSequence !== old) invalidateAll(ownerDependency(owner), entry.source);
    }
  }

  function checkpointLowerBound(sequences, sequence) {
    let lo = 0, hi = sequences.length;
    while (lo < hi) {
      visit(1);
      const middle = Math.floor((lo + hi) / 2);
      if (sequences[middle] < sequence) lo = middle + 1;
      else hi = middle;
    }
    return lo;
  }
  function updateCheckpointSequence(sequences, entry, adding) {
    const sequence = entry.record.sequence;
    const at = checkpointLowerBound(sequences, sequence);
    if (adding && sequences[at] !== sequence) {
      touch(sequences.length - at + 1, "checkpoint-browser-order", entry.source);
      sequences.splice(at, 0, sequence);
    } else if (!adding && sequences[at] === sequence) {
      touch(sequences.length - at, "checkpoint-browser-order", entry.source);
      sequences.splice(at, 1);
    }
  }
  function updateCheckpoint(entry, adding) {
    if (!checkpointPair) return;
    const r = entry.record;
    if (r.sequence <= checkpointPair.proxy.start.sequence) checkpointStartDirty = true;
    // An earlier native slot can change the browser prefix of a later
    // sample, but subsequent ordinary identity markers cannot.
    const at = checkpointLowerBound(checkpointSampleSequences, r.sequence);
    for (let i = at; i < checkpointSampleSequences.length; i++) {
      touch(1, "checkpoint-browser-prefix", entry.source);
      dirty.add(tuple(4, slot(r.incarnation, checkpointSampleSequences[i])));
    }
    if (r.event !== "capture-checkpoint" || r.capture !== checkpointPair.capture) return;
    const key = checkpointNonce(r);
    bucketAdd(checkpointNonces, key, entry, adding);
    invalidateAll(tuple("checkpoint-nonce", key), entry.source);
    if (checkpointStartEntry && checkpointNonce(checkpointStartEntry.record) === key) checkpointStartDirty = true;
    updateCheckpointSequence(checkpointReceiptSequences, entry, adding);
    if (adding) checkpointReceipts.set(r.sequence, entry);
    else checkpointReceipts.delete(r.sequence);
    if (r.phase === "start" && ["role", "line", "owner", "sequence"].every(field => entry.source[field] === checkpointPair.proxy.start[field])) {
      checkpointStartEntry = adding ? entry : null;
      checkpointStartDirty = true;
    }
    if (r.phase === "sample") {
      anchor(4, entry, adding);
      updateCheckpointSequence(checkpointSampleSequences, entry, adding);
    }
  }
  function refreshCheckpointStart() {
    if (!checkpointStartDirty) return;
    checkpointStartDirty = false;
    const entry = checkpointStartEntry;
    const proof = entry && captures.browser.mode === "stream" && checkpointNonces.get(checkpointNonce(entry.record))?.size === 1 &&
      remote.prefix(entry.record, starts, visibleAt, true) ? checkpointReceiptPair(entry, checkpointPair, "start", remote.checkpointMarker) : null;
    for (const [owner, start] of checkpointStarts(checkpointPair, proof)) {
      const old = starts.get(owner);
      starts.set(owner, start);
      if (old?.startMarker !== start.startMarker || old?.startReceipt !== start.startReceipt) invalidateAll(ownerDependency(owner), entry?.source);
    }
  }

  // Keep the oracle's exact declaration arrays without rebuilding them after
  // unrelated markers; consumer agreement and prior declaration are tested
  // when the relevant request group is evaluated.
  function updateIdentity(entry, adding) {
    const { record } = entry;
    if (record.event !== "identity" || record.producer !== "browser" || record.incarnation !== record.page) return;
    const request = record.request ?? (record.relation === "request" ? record.value : undefined);
    if (request === undefined) return;
    const key = observationRequestKey(record, request);
    const declarations = identities.get(key) ?? [];
    const positions = identityPositions.get(key) ?? new Map();
    if (adding) {
      positions.set(record.sequence, declarations.length);
      declarations.push(record);
      identities.set(key, declarations);
      identityPositions.set(key, positions);
    } else {
      const position = positions.get(record.sequence);
      if (position === undefined) return;
      const last = declarations.pop();
      positions.delete(record.sequence);
      if (position < declarations.length) {
        declarations[position] = last;
        positions.set(last.sequence, position);
      }
      if (!declarations.length) {
        identities.delete(key);
        identityPositions.delete(key);
      }
    }
    changedIdentityKeys.add(key);
    if (checkpointPair) invalidateAll(tuple("checkpoint-request", key), entry.source);
    if (groups.has(tuple(3, key))) dirty.add(tuple(3, key));
  }

  function update(entry, adding) {
    const { record } = entry;
    updateWindow(entry, adding);
    updateCheckpoint(entry, adding);
    updateIdentity(entry, adding);
    if (record.event === "clock" && !record.reason) {
      anchor(0, entry, adding);
      if (clockWitnesses) updateClockSequence(entry, adding);
    } else if (clockWitnesses) {
      const first = clockLowerBound(record.sequence);
      for (let i = first; i < clockSequences.length; i++) {
        touch(1, "dedicated-clock-prefix-change", entry.source);
        dirty.add(tuple(0, slot(record.incarnation, clockSequences[i])));
      }
    }
    if (clockWitnesses && record.event === "clock-witness") {
      const key = clockWitnessKey(record);
      bucketAdd(dedicatedWitnesses, key, entry, adding);
      invalidateAll(tuple("dedicated-clock-witness", key), entry.source);
    }
    if ((clockWitnesses || nativeCheckpoints) && namedClockInterruption(record)) {
      const key = clockInterruptionKey(record);
      bucketAdd(dedicatedInterruptions, key, entry, adding);
      invalidateAll(tuple("dedicated-clock-interruption", key), entry.source);
    }
    if (nativeAnchor(record)) anchor(1, entry, adding);
    if (signalAnchor(record)) anchor(2, entry, adding);
    if (record.event === "opening-witness" && positive(record)) {
      if (clockWitnesses && record.phase === "send") {
        const key = clockRequestKey({ ...record.scope, request: record.request });
        bucketAdd(dedicatedOrdinarySends, key, entry, adding);
        invalidateAll(tuple("dedicated-ordinary-send", key), entry.source);
      }
      const map = record.phase === "send" ? sends : record.phase === "receipt" ? receipts : null;
      if (map) {
        const key = requestKey(record);
        bucketAdd(map, key, entry, adding);
        invalidateAll(requestDependency(key), entry.source);
      }
    }
    if (record.row === "Signal") {
      const key = physicalKey(record);
      bucketAdd(physical, key, entry, adding);
      invalidate(leaseDependency(key), entry.source, record.sequence);
    }
    if (record.event === "readiness-observation" && record.phase === "requested") {
      const key = observationRequestKey(record);
      bucketAdd(requested, key, entry, adding);
      if (groups.has(tuple(3, key))) dirty.add(tuple(3, key));
    }
    if (receiptAnchor(record)) {
      const key = observationRequestKey(record);
      bucketAdd(received, key, entry, adding);
      const first = firstValue(received.get(key));
      anchor(3, first ?? entry, !!first, key);
    }
  }

  function browserWitnesses(map, key, scope, source) {
    const values = map.get(key);
    if (!values) return [];
    touch(values.size, "browser-clock-witnesses", source);
    return [...values.values()].map(({ record }) => record).filter(record => currentScope(record, scope));
  }

  function contribute(group, result, boundary, order) {
    if (!boundary || boundary.incarnation === selected.page) return null;
    depend(group, ownerDependency(boundary.incarnation));
    const prefix = remote.prefix(boundary, starts);
    if (prefix) result.push({ boundary, prefix, order });
    return prefix;
  }

  function nativeProof(group, scope, result) {
    const { record } = group.entry;
    if (!currentScope(record, scope)) return;
    const pointer = record.predecessor;
    const answer = remote.whole(pointer.owner, pointer.sequence)?.record;
    if (answer?.producer !== "proxy" || answer.event !== "delivery-edge" || !sameReference(pointer, answer) || !positive(answer) ||
      !match(record, answer, ["request", "wire", "traffic"]) || !match(record.scope, answer.scope, coordinates)) return;
    if (record.wire === undefined) {
      if (answer.row !== "HTTP" || answer.kind !== "local-eof" || answer.outcome !== "success" ||
        answer.status !== record.status || answer.sizeBytes !== record.sizeBytes) return;
    } else {
      if (record.kind !== "done-marker" || answer.kind !== "done-marker" || answer.phase !== "dispatch" ||
        answer.direction !== "down" || record.direction !== "down") return;
      depend(group, ownerDependency(answer.incarnation));
      const intakes = remote.lookup("native", nativeKey(answer), answer.sequence, publication(answer));
      const nativeIntake = intakes.some(({ record: intake }) => intake.sequence < answer.sequence &&
        intake.event === "delivery-edge" && intake.kind === "request-intake" && positive(intake) && intake.phase === "receive" &&
        match(intake, answer, ["request", "wire", "traffic", "association", "lane"]) && match(intake.scope, answer.scope, coordinates));
      if (!nativeIntake && !(starts.has(answer.incarnation) && answer.sequence >= starts.get(answer.incarnation).fromSequence)) return;
    }
    contribute(group, result, answer, [1, record.sequence, 0]);
  }

  function workerProof(group, prefix, scope, parentSend, result, anchorSequence) {
    const { owner, from, through, at } = prefix;
    const sends = remote.lookup("ipcSend", ipcSendKey({ ...parentSend, incarnation: owner }), through, at, from);
    for (const { record: send } of sends) {
      if (send.event !== "opening-witness" || send.phase !== "ipc-send" || !positive(send) || !currentScope(send, scope) ||
        !match(send.scope, parentSend.scope, coordinates) || send.request !== parentSend.request) continue;
      const replies = remote.lookup("ipcReply", ipcReplyKey(send), through, at, from).filter(({ record }) =>
        record.event === "opening-witness" && record.phase === "ipc-receipt" && requestKey(send) === requestKey(record) && witnessPair(send, record));
      if (replies.length !== 1) continue;
      const candidates = phase => remote.lookup("worker", workerKey({ ...send, producer: "worker", phase }))
        .map(({ record }) => record).filter(record => record.producer === "worker" && record.phase === phase &&
          record.event === "opening-witness" && positive(record) && requestKey(record) === requestKey(send) && currentScope(record, scope));
      const accepted = candidates("ipc-accept");
      const returned = candidates("ipc-reply");
      if (accepted.length === 1 && returned.length === 1 && witnessPair(accepted[0], returned[0])) {
        contribute(group, result, returned[0], [0, anchorSequence, send.sequence]);
      }
    }
  }

  function clockProof(group, scope, result) {
    const { record: clock, source } = group.entry;
    if (clockWitnesses) {
      const key = phase => clockWitnessKey(clock, phase);
      const phaseWitnesses = (phase, boundary = null) => {
        const id = key(phase);
        depend(group, tuple("dedicated-clock-witness", id));
        const values = dedicatedWitnesses.get(id);
        touch(values?.size ?? 0, "dedicated-browser-clock-witnesses", source);
        return [...values?.values() ?? [], ...remote.clockWitnesses(id, clock.incarnation, boundary)];
      };
      const prepares = phaseWitnesses("prepare");
      const prepareBoundary = prepares.length === 1 && prepares[0].record.incarnation === clock.owner && prepares[0].record.producer === "proxy" ? prepares[0].record : null;
      const lookup = phase => phase === "prepare" ? prepares : phaseWitnesses(phase, phase === "accept" ? prepareBoundary : null);
      const interruptionKey = clockInterruptionKey(clock);
      depend(group, tuple("dedicated-clock-interruption", interruptionKey));
      const barriers = dedicatedInterruptions.get(interruptionKey);
      touch(barriers?.size ?? 0, "dedicated-clock-interruptions", source);
      // Full native browser prefix is a separate authority; the currently
      // visible publication can dispute an older witness/barrier slot.
      depend(group, ownerDependency(clock.incarnation));
      const browserPrefix = remote.prefix(clock, starts, visibleAt);
      if (!browserPrefix) return;
      const quartet = resolveClockQuartet(group.entry, lookup, {
        scope, interruptions: [...barriers?.values() ?? []],
        sameSegment(first, last) {
          if (last.record.incarnation === clock.incarnation) return first.record.sequence >= browserPrefix.from;
          const prefix = remote.prefix(last.record, starts);
          return !!prefix && first.record.sequence >= prefix.from;
        }
      });
      if (!quartet) return;
      const prefix = contribute(group, result, quartet.prepare.record, [0, clock.sequence, 0]);
      // The flat quartet never proves a worker. Only a separate, uniquely
      // witnessed ordinary opening send can authorize the existing IPC chain.
      const ordinaryKey = clockRequestKey(clock);
      depend(group, tuple("dedicated-ordinary-send", ordinaryKey));
      const values = dedicatedOrdinarySends.get(ordinaryKey);
      touch(values?.size ?? 0, "dedicated-ordinary-send", source);
      const candidates = [...values?.values() ?? []].map(entry => entry.record).filter(record =>
        record.sequence < clock.sequence && publication(record) <= publication(clock) && currentScope(record, scope));
      if (prefix && candidates.length === 1) workerProof(group, prefix, scope, candidates[0], result, clock.sequence);
      return;
    }
    if (!scoped(clock, scope) || clock.revision !== scope.revision) return;
    const prepared = remote.lookup("prepare", clockKey({ ...clock, incarnation: clock.owner }), Infinity, clock.preparedAt)
      .map(({ record }) => record).filter(prepare => prepare.event === "opening-witness" && prepare.phase === "prepare" &&
        positive(prepare) && prepare.at >= clock.captureEnd && prepare.at <= clock.preparedAt && prepare.request === clock.request &&
        prepare.epoch === clock.epoch && currentScope(prepare, scope) && match(prepare.scope, clock, ["page", "action", "revision"]));
    if (prepared.length !== 1) return;
    const [prepare] = prepared;
    const key = requestKey(prepare);
    depend(group, requestDependency(key));
    const send = browserWitnesses(sends, key, scope, source);
    const receipt = browserWitnesses(receipts, key, scope, source);
    if (send.length !== 1 || receipt.length !== 1 || send[0].sequence >= receipt[0].sequence || receipt[0].sequence >= clock.sequence ||
      !match(send[0], receipt[0], ["attempt", "epoch"]) || send[0].epoch !== clock.epoch || clock.sentAt > send[0].at ||
      receipt[0].at > clock.receiptAt || publication(receipt[0]) > publication(clock)) return;
    const accepted = remote.lookup("accept", acceptKey(prepare), prepare.sequence - 1, clock.preparedAt)
      .filter(({ record }) => record.sequence < prepare.sequence && record.event === "opening-witness" && record.phase === "accept" &&
        positive(record) && record.at >= clock.receivedAt && requestKey(record) === key && match(record, prepare, ["epoch", "row"]));
    if (accepted.length !== 1) return;
    const prefix = contribute(group, result, prepare, [0, clock.sequence, 0]);
    if (prefix) workerProof(group, prefix, scope, send[0], result, clock.sequence);
  }

  function signalProof(group, scope, result) {
    const { record: accepted, source } = group.entry;
    if (!currentScope(accepted, scope)) return;
    const key = physicalKey(accepted);
    depend(group, leaseDependency(key));
    const values = physical.get(key);
    if (!values) return;
    touch(values.size, "signal-physical-lease", source);
    const samePhysical = record => match(accepted, record, ["row", "op", "resource", "peer"]);
    const prior = [...values.values()].map(({ record }) => record).filter(record => record.sequence < accepted.sequence && samePhysical(record));
    const links = prior.filter(record => record.event === "opening-link" && record.phase === "attach" &&
      requestKey(record) === requestKey({ ...accepted, link: record.link }) && record.attempt === accepted.attempt);
    if (links.length !== 1 || !prior.some(record => record.event === "opening-op" && record.phase === "start") ||
      prior.some(record => record.phase === "discard" || record.phase === "detach" || !positive(record))) return;
    const signal = (producer, phase) => remote.lookup("signal", signalKey({ ...accepted, producer, phase }))
      .map(({ record }) => record).filter(record => record.producer === producer && record.phase === phase &&
        record.event === "opening-witness" && positive(record) && record.link === accepted.link && samePhysical(record) && !record.scope);
    const forward = signal("relay", "signal-forward");
    const answer = signal("relay", "signal-answer");
    const remoteAccept = signal("proxy", "signal-accept");
    const sent = signal("proxy", "signal-answer");
    if ([forward, answer, remoteAccept, sent].every(items => items.length === 1) &&
      witnessPair(forward[0], answer[0]) && witnessPair(remoteAccept[0], sent[0])) {
      contribute(group, result, answer[0], [2, accepted.sequence, 0]);
      contribute(group, result, sent[0], [2, accepted.sequence, 1]);
    }
  }

  function readinessProof(group, scope, result) {
    const { record: anchor, source } = group.entry;
    const key = observationRequestKey(anchor);
    const sends = requested.get(key);
    const receipts = received.get(key);
    if (receipts?.size !== 1 || sends?.size !== 1) return;
    const receipt = firstValue(receipts).record;
    const send = firstValue(sends).record;
    if (!sameObservationScope(receipt, scope) || !sameObservationScope(receipt, send)) return;
    const answers = remote.lookup("readiness", key).map(({ record }) => record).filter(record => record.incarnation !== scope.page);
    if (answers.length !== 1) return;
    const [answer] = answers;
    const declarations = identities.get(key) ?? [];
    if (!sameObservationScope(receipt, answer)) return;
    // These are the oracle's five declaration passes (scope and consumer
    // agreement for each endpoint, then one earlier declaration check).
    touch(declarations.length * 5, "readiness-request-declarations", source);
    if (!hasObservationRequest(identities, receipt) || !hasObservationRequest(identities, answer) ||
      !declarations.some(identity => identity.sequence < send.sequence) || send.sequence >= receipt.sequence ||
      send.requestedAt === undefined || send.requestedAt !== receipt.requestedAt || receipt.receivedAt === undefined ||
      receipt.receivedAt < send.requestedAt || receipt.receivedAt > publication(receipt) ||
      (answer.phase === "stale" || answer.phase === "failed" && !(answer.ready === false && answer.delayOrigin !== undefined && answer.delaySeconds > 0)) ||
      receipt.outcome !== undefined && receipt.outcome !== "accepted" ||
      receipt.stored !== undefined && receipt.stored !== (answer.phase === "retained")) return;
    contribute(group, result, answer, [3, receipt.sequence, 0]);
  }

  function checkpointProof(group, scope, result, intervals) {
    if (!checkpointPair) return;
    const { record: r, source } = group.entry;
    const context = checkpointContext(r), key = checkpointNonce(r);
    depend(group, tuple("checkpoint-request", observationRequestKey(context)));
    depend(group, tuple("checkpoint-nonce", key));
    const start = starts.get(checkpointPair.proxy.incarnation);
    for (const owner of [checkpointPair.proxy.incarnation, checkpointPair.worker.incarnation]) {
      depend(group, ownerDependency(owner));
      depend(group, tuple("dedicated-clock-interruption", tuple(r.incarnation, owner)));
    }
    if (!start?.startReceipt || r.sequence <= start.startReceipt.record.sequence || checkpointNonces.get(key)?.size !== 1 ||
      !checkpointRequestCurrent(r, scope, identities, intervals, count => touch(count, "checkpoint-request-declarations", source)) ||
      !remote.prefix(r, starts, visibleAt, true)) return;
    const position = checkpointLowerBound(checkpointReceiptSequences, r.sequence);
    const previous = checkpointReceipts.get(checkpointReceiptSequences[position - 1])?.record;
    if (!previous || r.proxy.sequence <= previous.proxy.sequence || r.worker.sequence <= previous.worker.sequence) return;
    for (const owner of [checkpointPair.proxy.incarnation, checkpointPair.worker.incarnation]) {
      const barriers = dedicatedInterruptions.get(tuple(r.incarnation, owner));
      touch(barriers?.size ?? 0, "checkpoint-owner-interruptions", source);
      if ([...barriers?.values() ?? []].some(({ record }) => record.sequence >= start.startReceipt.record.sequence && record.sequence <= r.sequence)) return;
    }
    const proof = checkpointReceiptPair(group.entry, checkpointPair, "sample", remote.checkpointMarker);
    if (!proof) return;
    const proxy = remote.prefix(proof.proxy.record, starts), worker = remote.prefix(proof.worker.record, starts);
    // One group contributes both prefixes or neither; neither is a request
    // watermark, ordinary IPC proof, or clock correspondence.
    if (proxy && worker) result.push({ boundary: proof.proxy.record, prefix: proxy, order: [4, r.sequence, 0], observational: true },
      { boundary: proof.worker.record, prefix: worker, order: [4, r.sequence, 1], observational: true });
  }

  const evaluate = [clockProof, nativeProof, signalProof, readinessProof, checkpointProof];

  function refreshScope(scope) {
    for (let family = 0; family < groupScopes.length; family++) {
      if (!scopeChanged(family, previousScope, scope)) continue;
      const old = new Set();
      if (previousScope) for (const key of groupScopes[family].matching(previousScope)) {
        touch(1, "old-scope-proof-group", groups.get(key).entry.source);
        old.add(key);
      }
      const next = new Set();
      for (const key of groupScopes[family].matching(scope)) {
        touch(1, "new-scope-proof-group", groups.get(key).entry.source);
        next.add(key);
        if (family === 0 || family === 3 || !old.has(key)) dirty.add(key);
      }
      for (const key of old) if (family === 0 || family === 3 || !next.has(key)) dirty.add(key);
    }
    previousScope = { ...scope };
  }

  function advance(scope, marker, intervals) {
    visibleAt = marker?.at ?? Infinity;
    if (checkpointPair) refreshCheckpointStart();
    refreshScope(scope);
    const changes = [];
    for (const key of [...dirty].sort()) {
      const group = groups.get(key);
      if (!group) continue;
      unlink(group);
      const previous = group.proofs;
      const next = [];
      if (group.entry) {
        touch(1, "receipt-proof-group", group.entry.source);
        receiptKeyRecomputes++;
        evaluate[group.family](group, scope, next, intervals);
      }
      if (previous.length !== next.length || !previous.every((value, i) => sameContribution(value, next[i]))) {
        changes.push({ key, previous, next });
      }
      group.proofs = next;
      if (!group.entry) groups.delete(key);
    }
    dirty.clear();
    const changed = [...changedIdentityKeys];
    changedIdentityKeys.clear();
    return { changes, receiptKeyRecomputes, largestDirtyGroup, changedIdentityKeys: changed, identities };
  }

  return { update, advance, identities, windowStarts: () => starts };
}
