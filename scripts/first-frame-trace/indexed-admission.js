import { createHash } from "node:crypto";
import { actualTraceRecordKey } from "../../contract/actual-trace.js";
import { actionLifecycle, choose, cutMarkers, publication, scoped, slot } from "./action.js";
import { checkpointActionIntervals, hasObservationRequest, markerEvidence, observationRequestKey, proxyObservation, sameObservationScope } from "./evidence.js";
import { createProofIndex } from "./indexed-admission-proofs.js";
import { createRemoteIndex } from "./indexed-admission-remote.js";
import { canonicalRecords, InputError, MAX_AUDIT_RECORDS } from "./intake.js";
import { MAX_CLOCK_COMPARISONS, MAX_TRAVERSAL } from "./physical-graph.js";

const scopeFields = ["page", "action", "revision", "attempt", "generation", "consumer", "seekId"];
const tuple = (...values) => JSON.stringify(values);
const hash = value => createHash("sha256").update(value).digest("hex");
const nativeSlot = entry => slot(entry.record.incarnation, entry.record.sequence);
const markerId = ({ kind, at, sequence }) => ({ kind, at, sequence });
const compareSequence = (a, b) => a.record.sequence - b.record.sequence;
const compareOrder = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

// A fixed slot dictionary is shared by every cut. A changed assertion hashes
// only its leaf and ancestors, never the already admitted prefix.
function membershipTree(index) {
  const keys = [...index.slots.keys()].sort();
  const dictionaryDigest = hash(JSON.stringify(keys));
  const capacity = 2 ** Math.ceil(Math.log2(Math.max(1, keys.length)));
  const positions = new Map(keys.map((key, i) => [key, capacity + i]));
  const nodes = Array.from({ length: capacity * 2 });
  for (let i = 0; i < capacity; i++) nodes[capacity + i] = i < keys.length ? hash(tuple(keys[i], null)) : hash("padding");
  for (let i = capacity - 1; i > 0; i--) nodes[i] = hash(tuple(nodes[i * 2], nodes[i * 2 + 1]));
  return {
    dictionaryDigest,
    update(key, entry) {
      let i = positions.get(key);
      nodes[i] = hash(tuple(key, entry ? [actualTraceRecordKey(entry.record), entry.source] : null));
      while (i > 1) {
        i = Math.floor(i / 2);
        nodes[i] = hash(tuple(nodes[i * 2], nodes[i * 2 + 1]));
      }
    },
    get digest() { return hash(tuple(dictionaryDigest, nodes[1])); }
  };
}

// Highest-sequence live value, with constant-time invalidation and bounded
// lazy removal. Each inserted heap item is removed at most once.
function liveHeap(compare) {
  const values = [];
  const live = new Map();
  const put = (key, value) => {
    const item = { key, value };
    live.set(key, item);
    let i = values.length;
    values.push(item);
    while (i > 0) {
      const p = Math.floor((i - 1) / 2);
      if (compare(values[p].value, value) <= 0) break;
      values[i] = values[p];
      i = p;
    }
    values[i] = item;
  };
  const pop = () => {
    const last = values.pop();
    if (!values.length) return;
    let i = 0;
    while (i * 2 + 1 < values.length) {
      let next = i * 2 + 1;
      if (next + 1 < values.length && compare(values[next + 1].value, values[next].value) < 0) next++;
      if (compare(last.value, values[next].value) <= 0) break;
      values[i] = values[next];
      i = next;
    }
    values[i] = last;
  };
  return {
    put, remove: key => live.delete(key),
    get size() { return live.size; },
    top() {
      while (values.length && live.get(values[0].key) !== values[0]) pop();
      return values[0]?.value;
    }
  };
}

// Only action transitions and the four lifecycle fact families affect the
// effective scope. Cut markers with unchanged coordinates do not replay all
// earlier identities or actions. A transition rechecks the affected action
// lifecycle against the existing reducer, with exact bounded work charged.
function lifecycleCursor(selected, counters, charge, visit, nativeCheckpoints = false) {
  const actions = new Map();
  const revisions = new Map();
  let dirty = false;
  let actionRevision, checkpointIntervals;
  const update = (entry, adding) => {
    const { record } = entry;
    if (!scoped(record, selected) || !["action", "identity", "opening-cut", "delivery-cut"].includes(record.event)) return;
    const sequence = record.sequence;
    if (record.event === "action") {
      if (adding) actions.set(sequence, entry);
      else actions.delete(sequence);
      dirty = true;
    }
    const observed = record.scope ?? record;
    if (observed.revision === undefined) return;
    const fields = choose(observed, scopeFields);
    if (observed.seekId === null) fields.seekId = null;
    if (record.event === "identity" && scopeFields.includes(record.relation) && record.value != null) fields[record.relation] = record.value;
    Object.assign(fields, choose(record, ["attempt"]));
    let revision = revisions.get(observed.revision);
    if (!revision) revisions.set(observed.revision, revision = new Map());
    for (const [field, value] of Object.entries(fields)) {
      let cell = revision.get(field);
      if (!cell) revision.set(field, cell = liveHeap((a, b) => b.sequence - a.sequence));
      if (adding) cell.put(sequence, { sequence, value });
      else cell.remove(sequence);
    }
  };
  return {
    update,
    get checkpointIntervals() { return checkpointIntervals; },
    scope(marker) {
      if (dirty) {
        counters.lifecycleDirtyGroups++;
        visit(actions.size);
        charge(actions.size, "action-lifecycle", marker.entry?.source);
        const observed = actionLifecycle([...actions.values()].sort(compareSequence), selected, { prospective: true });
        actionRevision = observed.latest?.record.revision;
        if (nativeCheckpoints) checkpointIntervals = checkpointActionIntervals(observed, count => {
          charge(count, "checkpoint-action-interval", marker.entry?.source);
          visit(count);
        });
        dirty = false;
      }
      const fields = {};
      for (const [field, cell] of revisions.get(actionRevision) ?? []) {
        const current = cell.top();
        if (current) fields[field] = current.value;
      }
      return { ...choose(selected, ["page", "action"]), ...(actionRevision === undefined ? {} : { revision: actionRevision }),
        ...fields, ...(marker.entry?.record.event === "capture-checkpoint" ? {} : marker.entry?.record.scope),
        ...(marker.entry?.record.attempt === undefined ? {} : { attempt: marker.entry.record.attempt }) };
    }
  };
}

function upperBound(values, point) {
  let low = 0, high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= point) low = middle + 1;
    else high = middle;
  }
  return low;
}

// Visibility is the intersection of publication and sequence, not a single
// advancing sequence threshold. When a later publication names an earlier
// slot, update only that slot, including conflicts and original locators.
function browserCursor(entries, charge, visit, update) {
  const slots = new Map();
  const candidates = [];
  for (const [ordinal, entry] of entries.entries()) {
    if (entry.record.producer !== "browser") continue;
    const sequence = entry.record.sequence;
    if (!slots.has(sequence)) slots.set(sequence, { published: [], entry: null, diagnostics: new Map() });
    candidates.push({ ordinal, entry, sequence, at: publication(entry.record) });
  }
  visit(entries.length);
  const sequences = [...slots.keys()].sort((a, b) => a - b);
  candidates.sort((a, b) => a.at - b.at || a.ordinal - b.ordinal);
  let through = 0, position = 0;
  const findings = new Map();
  let diagnostics = [];
  return {
    advance(marker) {
      const dirty = new Set();
      const low = upperBound(sequences, Math.min(through, marker.sequence));
      const high = upperBound(sequences, Math.max(through, marker.sequence));
      for (let i = low; i < high; i++) {
        visit(1);
        if (slots.get(sequences[i]).published.length) dirty.add(sequences[i]);
      }
      while (position < candidates.length && candidates[position].at <= marker.at) {
        const candidate = candidates[position++];
        visit(1);
        slots.get(candidate.sequence).published.push(candidate);
        if (candidate.sequence <= marker.sequence) dirty.add(candidate.sequence);
      }
      through = marker.sequence;
      const diagnosticChanges = { added: [], removed: [] };
      for (const sequence of dirty) {
        const state = slots.get(sequence);
        const visible = sequence <= through ? state.published : [];
        visit(visible.length);
        charge(Math.max(0, visible.length - 1), "browser-slot-variants", visible[0]?.entry.source);
        const ordered = visible.slice().sort((a, b) => a.ordinal - b.ordinal);
        const checked = [];
        const canonical = canonicalRecords(ordered.map(value => value.entry), checked)[0] ?? null;
        if (state.entry !== canonical) {
          update(state.entry, canonical);
          state.entry = canonical;
        }
        const ordinals = new Map(ordered.map(value => [value.entry.source, value.ordinal]));
        const next = new Map(checked.filter(item => item.code !== "duplicate-record").map(item => [ordinals.get(item.source), item]));
        for (const [ordinal, item] of state.diagnostics) {
          if (JSON.stringify(next.get(ordinal)) === JSON.stringify(item)) continue;
          findings.delete(ordinal);
          diagnosticChanges.removed.push(item);
        }
        for (const [ordinal, item] of next) {
          if (JSON.stringify(state.diagnostics.get(ordinal)) === JSON.stringify(item)) continue;
          findings.set(ordinal, item);
          diagnosticChanges.added.push(item);
        }
        state.diagnostics = next;
      }
      if (diagnosticChanges.added.length || diagnosticChanges.removed.length) {
        charge(findings.size, "visible-diagnostic-expansion", marker.entry?.source);
        diagnostics = [...findings].sort(([a], [b]) => a - b).map(([, item]) => item);
      }
      return { updates: dirty.size, diagnostics, diagnosticChanges };
    }
  };
}

function rangesOutside(left, right) {
  if (!left) return [];
  if (!right || right.through < left.from || right.from > left.through) return [[left.from, left.through]];
  const result = [];
  if (left.from < right.from) result.push([left.from, right.from - 1]);
  if (left.through > right.through) result.push([right.through + 1, left.through]);
  return result;
}

// Each proof contributes a possible owner prefix and a separate request
// watermark. Retraction can shorten either independently. A longest-prefix
// tie obeys batch family order; admitted observation rows are then filtered
// by their own exact request and declaration, not just that longest prefix.
function remoteCursor(remote, counters, charge, visit, setMember) {
  const owners = new Map();
  const requests = new Map();
  const requestRows = new Map();
  const identityRequests = new Map();
  const ownerDirty = new Set();
  const requestDirty = new Set();
  const observationDirty = new Map();
  const ownerState = owner => {
    let state = owners.get(owner);
    if (!state) owners.set(owner, state = {
      best: liveHeap((a, b) => b.prefix.length - a.prefix.length || compareOrder(a.order, b.order)),
      earliest: liveHeap((a, b) => compareOrder(a.order, b.order)), current: null
    });
    return state;
  };
  const requestState = (owner, key) => {
    const id = tuple(owner, key);
    let state = requests.get(id);
    if (!state) {
      requests.set(id, state = { owner, key, best: liveHeap((a, b) => b.boundary.sequence - a.boundary.sequence || compareOrder(a.order, b.order)), current: null });
      if (!identityRequests.has(key)) identityRequests.set(key, new Set());
      identityRequests.get(key).add(id);
    }
    return [id, state];
  };
  const contribution = (key, items, adding) => {
    charge(items.length, adding ? "proof-contribution-add" : "proof-contribution-retract");
    for (const [i, value] of items.entries()) {
      const { boundary, prefix } = value;
      const id = tuple(key, i);
      const owner = ownerState(prefix.owner);
      for (const heap of [owner.best, owner.earliest]) {
        if (adding) heap.put(id, value);
        else heap.remove(id);
      }
      ownerDirty.add(prefix.owner);
      if (value.observational || boundary.request === undefined) continue;
      const [watermarkId, state] = requestState(prefix.owner, observationRequestKey(boundary));
      if (adding) state.best.put(id, value);
      else state.best.remove(id);
      requestDirty.add(watermarkId);
    }
  };
  const updatePrefix = (prefix, other, adding) => {
    for (const [from, through] of rangesOutside(prefix, other)) {
      charge(through - from + 1, adding ? "owner-membership-add" : "owner-membership-retract", remote.entry(prefix.owner, from, prefix.at)?.source);
      for (let sequence = from; sequence <= through; sequence++) {
        const entry = remote.entry(prefix.owner, sequence, prefix.at);
        if (!entry) throw new InputError("invalid-order", { field: "indexed-owner-prefix", identity: { owner: prefix.owner, sequence } });
        const { record } = entry;
        counters[adding ? "ownerMembershipAdds" : "ownerMembershipRemoves"]++;
        if (!proxyObservation(record)) {
          setMember(nativeSlot(entry), adding ? entry : null);
          continue;
        }
        const key = tuple(prefix.owner, observationRequestKey(record));
        const rows = requestRows.get(key) ?? new Map();
        if (adding) {
          requestRows.set(key, rows);
          rows.set(sequence, entry);
        } else {
          rows.delete(sequence);
          if (!rows.size) requestRows.delete(key);
        }
        observationDirty.set(nativeSlot(entry), { entry, key, adding });
      }
    }
  };
  return {
    advance(proofs) {
      for (const { key, previous, next } of proofs.changes) {
        contribution(key, previous, false);
        contribution(key, next, true);
      }
      const ownerChanges = [];
      const requestChanges = [];
      for (const id of ownerDirty) {
        const owner = owners.get(id);
        const previous = owner.current;
        const next = owner.best.top()?.prefix ?? null;
        if (JSON.stringify(previous) !== JSON.stringify(next)) {
          updatePrefix(previous, next, false);
          updatePrefix(next, previous, true);
          owner.current = next;
          ownerChanges.push({ owner: id, previous, next });
        }
      }
      const orderingDirty = ownerDirty.size > 0;
      ownerDirty.clear();
      const dirtyRequests = new Set();
      for (const id of requestDirty) {
        const state = requests.get(id);
        const previous = state.current;
        const next = state.best.top()?.boundary ?? null;
        if (previous !== next) {
          state.current = next;
          requestChanges.push({ owner: state.owner, request: state.key, previous, next });
          dirtyRequests.add(id);
        }
      }
      requestDirty.clear();
      for (const identity of proofs.changedIdentityKeys) {
        const keys = identityRequests.get(identity) ?? new Set();
        charge(keys.size, "observation-watermark-dirty-keys");
        for (const key of keys) dirtyRequests.add(key);
      }
      for (const key of dirtyRequests) {
        const rows = requestRows.get(key);
        if (!rows) continue;
        charge(rows.size, "observation-dirty-group", rows.values().next().value?.source);
        for (const entry of rows.values()) observationDirty.set(nativeSlot(entry), { entry, key, adding: true });
      }
      for (const [key, change] of observationDirty) {
        const { entry, adding } = change;
        const { record } = entry;
        const boundary = requests.get(change.key)?.current;
        let admitted = false;
        visit(1);
        if (adding && boundary && record.sequence <= boundary.sequence && sameObservationScope(record, boundary)) {
          charge((proofs.identities.get(observationRequestKey(record))?.length ?? 0) * 2, "observation-request-identity", entry.source);
          admitted = hasObservationRequest(proofs.identities, record);
        }
        const changed = setMember(key, admitted ? entry : null);
        if (changed) counters[admitted ? "observationMembershipAdds" : "observationMembershipRemoves"]++;
      }
      observationDirty.clear();
      return { ownerChanges, requestChanges, orderingDirty };
    },
    currentPrefix: id => owners.get(id)?.current,
    orderedOwners() {
      visit(owners.size);
      return [...owners].filter(([, state]) => state.current).sort(([, a], [, b]) => {
        charge(1, "receipt-owner-order");
        return compareOrder(a.earliest.top().order, b.earliest.top().order);
      }).map(([owner]) => owner);
    }
  };
}

/** Internal proof-only cursor. The standard and bounded-audit batch oracles
 * remain independent and unchanged. No operational or focused replay is
 * implied by a successful admission update. */
export function createIndexedAdmission(index, selected, captures, limits = {}) {
  const maxComparisons = limits.maxComparisons ?? MAX_CLOCK_COMPARISONS;
  const maxTraversal = limits.maxTraversal ?? MAX_TRAVERSAL;
  if (!Number.isSafeInteger(maxComparisons) || maxComparisons < 1 || maxComparisons > MAX_CLOCK_COMPARISONS ||
      !Number.isSafeInteger(maxTraversal) || maxTraversal < 1 || maxTraversal > MAX_TRAVERSAL || !selected?.page || !selected?.action) {
    throw new InputError("invalid-input", { field: "indexed-admission-selector-or-limit" });
  }
  const candidates = [...index.owners.values()].reduce((sum, entries) => sum + entries.length, 0);
  if (candidates > MAX_AUDIT_RECORDS) throw new InputError("limit-exceeded", { field: "candidate-records", limit: MAX_AUDIT_RECORDS, attempted: candidates });
  const counters = { indexBuilds: 1, candidateIndexVisits: 0, indexCandidateVisits: 0, cursorCandidateVisits: 0, browserSlotUpdates: 0, lifecycleDirtyGroups: 0,
    receiptKeyRecomputes: 0, receiptCandidateComparisons: 0, indexVariantComparisons: 0, ownerMembershipAdds: 0, ownerMembershipRemoves: 0,
    observationMembershipAdds: 0, observationMembershipRemoves: 0, diagnosticDeltaCount: 0, emittedMembershipDeltas: 0, fullPrefixScans: 0 };
  let currentMarker = null;
  let refused = false;
  let indexing = true;
  let largestDirtyGroup = null;
  let firstIndexVariantSource = null;
  let markerVisits = 0, markerComparisons = 0;
  const visit = count => {
    if (!indexing && markerVisits + count > maxTraversal) {
      refused = true;
      throw new InputError("limit-exceeded", { field: "indexed-admission-traversal", limit: maxTraversal,
        attempted: maxTraversal + 1, completed: markerVisits, requested: count, marker: currentMarker, reason: "candidate-index-visits" });
    }
    if (!indexing) markerVisits += count;
    counters.candidateIndexVisits += count;
    counters[indexing ? "indexCandidateVisits" : "cursorCandidateVisits"] += count;
  };
  const charge = (count, reason, source) => {
    // Immutable input variants are compared once while building the index.
    // Immutable comparisons are separately bounded by the two canonical
    // indexes over the candidate cap, not charged to a subsequent marker.
    if (indexing) {
      counters.indexVariantComparisons += count;
      firstIndexVariantSource ??= source;
      return;
    }
    if (count > (largestDirtyGroup?.size ?? 0)) largestDirtyGroup = { size: count, reason, source: source ?? null, marker: currentMarker };
    if (markerComparisons + count > maxComparisons) {
      refused = true;
      throw new InputError("limit-exceeded", { field: "indexed-admission-comparisons", limit: maxComparisons,
        attempted: maxComparisons + 1, marker: currentMarker, reason, source: source ?? null, requested: count, completed: markerComparisons });
    }
    markerComparisons += count;
    counters.receiptCandidateComparisons += count;
  };
  const pageEntries = index.owners.get(selected.page) ?? [];
  visit(pageEntries.length);
  const markers = cutMarkers(actionLifecycle(markerEvidence(index, selected.page), selected, { prospective: true }), { playlistRetention: index.playlistRetention === true });
  if (!markers.length) throw new InputError("invalid-input", { field: "indexed-admission-selector" });
  const markerOrder = new Map(markers.map((marker, order) => [tuple(marker.kind, marker.at, marker.sequence), { marker, order }]));
  let priorMarkerOrder = -1;
  const tree = membershipTree(index);
  const members = new Map();
  const memberCounts = new Map();
  let ownerOrder = [], ownerOrderRevision = 0;
  let ownerMembershipChanged = false;
  const changes = new Map();
  const setMember = (key, entry) => {
    const current = members.get(key) ?? null;
    if (current === entry) return false;
    if (!changes.has(key)) changes.set(key, current);
    const ownerId = (entry ?? current).record.incarnation;
    if (!current || !entry) {
      const previousCount = memberCounts.get(ownerId) ?? 0;
      const count = previousCount + (entry ? 1 : -1);
      if (count) memberCounts.set(ownerId, count);
      else memberCounts.delete(ownerId);
      if (!previousCount || !count) ownerMembershipChanged = true;
    }
    if (entry) members.set(key, entry);
    else members.delete(key);
    return true;
  };
  const remote = createRemoteIndex(index, charge, visit);
  const lifecycle = lifecycleCursor(selected, counters, charge, visit, index.nativeCheckpoints === true);
  const proofs = createProofIndex(selected, remote, captures, charge, visit, index.clockWitnesses === true, index.nativeCheckpoints === true);
  const owner = remoteCursor(remote, counters, charge, visit, setMember);
  const browser = browserCursor(pageEntries, charge, visit, (previous, next) => {
    if (previous) { lifecycle.update(previous, false); proofs.update(previous, false); }
    if (next) { lifecycle.update(next, true); proofs.update(next, true); }
    setMember(nativeSlot(next ?? previous), next);
  });
  let diagnostics = [];
  let playlistApertureKey = null;
  indexing = false;
  return {
    get counters() { return { ...counters }; },
    get largestDirtyGroup() { return largestDirtyGroup; },
    advance(marker) {
      if (refused) throw new InputError("invalid-input", { field: "indexed-admission-refused" });
      const selectedMarker = markerOrder.get(tuple(marker.kind, marker.at, marker.sequence));
      if (!selectedMarker || selectedMarker.order < priorMarkerOrder || (selectedMarker.marker.entry !== marker.entry &&
          (!marker.entry || actualTraceRecordKey(selectedMarker.marker.entry.record) !== actualTraceRecordKey(marker.entry.record) ||
            JSON.stringify(selectedMarker.marker.entry.source) !== JSON.stringify(marker.entry.source)))) {
        throw new InputError("invalid-input", { field: "indexed-admission-marker-order", marker: markerId(marker) });
      }
      currentMarker = markerId(marker);
      markerVisits = markerComparisons = 0;
      if (priorMarkerOrder < 0 && counters.indexVariantComparisons > maxComparisons) {
        refused = true;
        throw new InputError("limit-exceeded", { field: "indexed-admission-index-comparisons", limit: maxComparisons,
          attempted: maxComparisons + 1, marker: currentMarker, reason: "immutable-slot-variants", source: firstIndexVariantSource });
      }
      priorMarkerOrder = selectedMarker.order;
      const browserUpdate = browser.advance(marker);
      counters.browserSlotUpdates += browserUpdate.updates;
      diagnostics = browserUpdate.diagnostics;
      counters.diagnosticDeltaCount += browserUpdate.diagnosticChanges.added.length + browserUpdate.diagnosticChanges.removed.length;
      const scope = lifecycle.scope(marker);
      const proofUpdate = proofs.advance(scope, marker, lifecycle.checkpointIntervals);
      counters.receiptKeyRecomputes = proofUpdate.receiptKeyRecomputes;
      const { ownerChanges, requestChanges, orderingDirty } = owner.advance(proofUpdate);
      let playlistApertureChanged = false;
      if (index.playlistRetention && index.playlistClaims.has(tuple(selected.page, selected.action))) {
        const native = [...proofs.windowStarts()].filter(([, start]) => start.checkpoint);
        charge(native.length, "native-playlist-aperture-dependencies");
        const key = tuple(native.map(([id, start]) => [id, owner.currentPrefix(id) ?? null,
          ...[start.startMarker, start.startReceipt].map(entry => entry ? [actualTraceRecordKey(entry.record), entry.source] : null)]));
        playlistApertureChanged = key !== playlistApertureKey;
        playlistApertureKey = key;
      }
      let ownerOrderChanged = false;
      if (orderingDirty || ownerMembershipChanged) {
        const nextOrder = [selected.page, ...owner.orderedOwners()].filter(id => memberCounts.has(id));
        visit(nextOrder.length);
        ownerOrderChanged = JSON.stringify(nextOrder) !== JSON.stringify(ownerOrder);
        if (ownerOrderChanged) { ownerOrder = nextOrder; ownerOrderRevision++; }
        ownerMembershipChanged = false;
      }
      const added = [], removed = [];
      for (const [key, previous] of changes) {
        const next = members.get(key) ?? null;
        if (previous === next) continue;
        if (previous) removed.push(previous);
        if (next) added.push(next);
        tree.update(key, next);
      }
      changes.clear();
      counters.emittedMembershipDeltas += added.length + removed.length;
      const membershipDigest = tree.digest;
      return { marker: currentMarker, scope, added, removed, ownerChanges, requestChanges,
        ...(index.playlistRetention ? { playlistApertureChanged } : {}), ownerOrder: ownerOrder.slice(), ownerOrderRevision, ownerOrderChanged, orderDigest: hash(tuple(membershipDigest, ownerOrder)),
        perMarker: { cursorCandidateVisits: markerVisits, receiptCandidateComparisons: markerComparisons },
        diagnostics, diagnosticChanges: browserUpdate.diagnosticChanges,
        slotDictionaryDigest: tree.dictionaryDigest, membershipDigest, membershipCount: members.size,
        counters: { ...counters }, largestDirtyGroup };
    },
    playlistApertures(charge) {
      const starts = proofs.windowStarts();
      const prefixes = new Map();
      for (const [id, start] of starts) {
        if (!start.checkpoint || !start.startMarker || !start.startReceipt) continue;
        const prefix = owner.currentPrefix(id);
        if (!prefix || prefix.from !== start.fromSequence) continue;
        const raw = [];
        for (let sequence = prefix.from; sequence <= prefix.through; sequence++) {
          const entry = remote.entry(id, sequence, prefix.at, charge);
          if (!entry) { raw.length = 0; break; }
          raw.push(entry);
        }
        if (raw.length) prefixes.set(id, raw);
      }
      return { starts, prefixes };
    },
    materialize() {
      const entries = [];
      const byOwner = new Map();
      for (const entry of members.values()) {
        const ownerId = entry.record.incarnation;
        const group = byOwner.get(ownerId) ?? [];
        group.push(entry);
        byOwner.set(ownerId, group);
      }
      for (const ownerId of ownerOrder) entries.push(...(byOwner.get(ownerId) ?? []).sort(compareSequence));
      return { entries, diagnostics: diagnostics.slice() };
    }
  };
}
