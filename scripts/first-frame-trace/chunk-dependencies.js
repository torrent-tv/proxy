import { slot, scoped } from "./action.js";

// The released physical oracle sorts by owner and sequence. A contiguous
// suffix of native delivery-cut declarations cannot change any earlier
// node segment, clock quartet, physical binding or verified work sample.
// A deletion, replacement, insertion before the high-water, new owner or
// any other event is a conservative miss; the oracle remains authoritative.
const cutOnly = record => record.producer === "browser" && record.event === "delivery-cut";
const lifecycleEvent = record => ["action", "identity", "opening-cut", "delivery-cut"].includes(record.event);
const orderBySequence = (a, b) => a.record.sequence - b.record.sequence;
const dirtyKey = record => JSON.stringify([record.incarnation, record.event,
  record.jobOwner ?? null, record.job ?? null, record.op ?? null, record.resource ?? null,
  record.row ?? null, record.scope ?? null, record.revision ?? null, record.request ?? null]);

// Version tokens are deterministic across resume: replaying only admitted
// deltas reconstructs these indexes and tokens without any batch reducers.
// An unchanged version within this ordered cursor means the corresponding
// dependency projection has not changed; it is not an unordered hash match.
export function createChunkDependencies(selected) {
  const highWater = new Map(), life = new Map(), display = new Map();
  const native = new Map(), remote = new Map(), proofs = new Map();
  let remoteView;
  let physicalToken = 0, operationToken = 0, lifecycleToken = 0, displayToken = 0;
  let lifeView, displayView, classificationVisits = 0;
  function updateIndex(map, key, entry, adding) {
    if (adding) map.set(key, entry); else map.delete(key);
  }
  function advance(delta) {
    const dirty = { physical: new Set(), operations: new Set(), lifecycle: new Set(), display: new Set() };
    function updateRelevant(entry, adding, inert) {
      const { record } = entry;
      classificationVisits++;
      const key = slot(record.incarnation, record.sequence);
      updateIndex(native, key, entry, adding);
      if (record.producer !== "browser") { updateIndex(remote, key, entry, adding); remoteView = undefined; }
      if (scoped(record, selected) && ["opening-cut", "delivery-cut"].includes(record.event)) {
        const group = proofs.get(record.sequence) ?? new Map();
        updateIndex(group, key, entry, adding);
        if (group.size) proofs.set(record.sequence, group); else proofs.delete(record.sequence);
      }
      if (!inert) {
        dirty.physical.add(dirtyKey(record));
        dirty.operations.add(dirtyKey(record));
      }
      if (record.producer !== "browser" || record.incarnation !== selected.page) return;
      const selectedRow = scoped(record, selected);
      if (selectedRow && lifecycleEvent(record) || record.event === "input" && record.page === selected.page) {
        updateIndex(life, key, entry, adding);
        dirty.lifecycle.add(dirtyKey(record));
      }
      if (selectedRow && record.event === "display-observation") {
        updateIndex(display, key, entry, adding);
        dirty.display.add(dirtyKey(record));
      }
    }
    // High-water is monotonic rather than reset by a removal: a later
    // restoration at that slot must invalidate, even when it is a cut.
    // Sort only new rows so multiple adjacent additions may be proved inert.
    const removedOwners = new Set(delta.removed.map(entry => entry.record.incarnation));
    for (const entry of delta.removed) updateRelevant(entry, false, false);
    for (const entry of [...delta.added].sort((a, b) => a.record.incarnation.localeCompare(b.record.incarnation) || orderBySequence(a, b))) {
      const { record } = entry;
      const prior = highWater.get(record.incarnation);
      const at = record.observedAt ?? record.at;
      const suffix = prior !== undefined && prior.sequence + 1 === record.sequence && at >= prior.at;
      const inert = cutOnly(record) && suffix && !removedOwners.has(record.incarnation);
      updateRelevant(entry, true, inert);
      if (!prior || record.sequence >= prior.sequence) highWater.set(record.incarnation, { sequence: record.sequence, at });
    }
    // Physical sorting is owner-local and lexical, but operation witness
    // selection consumes the admitted earliest receipt order. Invalidate
    // operation results on authoritative order changes, including pure swaps.
    if (delta.ownerOrderChanged) dirty.operations.add(JSON.stringify(["admitted-owner-order", delta.ownerOrder]));
    if (delta.playlistApertureChanged) dirty.operations.add("native-playlist-aperture");
    if (dirty.physical.size) physicalToken++;
    if (dirty.operations.size) operationToken++;
    if (dirty.lifecycle.size) { lifecycleToken++; lifeView = undefined; }
    if (dirty.display.size) { displayToken++; displayView = undefined; }
    return { membershipDigest: delta.membershipDigest, orderDigest: delta.orderDigest, ownerOrder: delta.ownerOrder,
      physicalToken, operationToken, lifecycleToken, displayToken,
      dirtyKeys: Object.fromEntries(Object.entries(dirty).map(([name, keys]) => [name, [...keys].sort()])), classificationVisits };
  }
  return { advance,
    markerPresent(marker) { return Boolean(marker.entry && native.has(slot(marker.entry.record.incarnation, marker.entry.record.sequence))); },
    nativeEntry(owner, sequence) { return native.get(slot(owner, sequence)); },
    hasProof(sequence) { return proofs.has(sequence); },
    remoteSources() { return remoteView ??= [...remote.values()].map(entry => entry.source).sort((a,b) => a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : a.sequence - b.sequence); },
    // Only the precise semantic inputs to actionLifecycle; callers cannot
    // use these views as the full trace or its marker census. The selected
    // owner's input records preserve all possible linked input IDs.
    lifecycleEntries() { return lifeView ??= [...life.values()].sort(orderBySequence); },
    displayEntries() { return displayView ??= [...display.values()].sort(orderBySequence); }
  };
}
