import { actualTraceRecordKey } from "../../contract/actual-trace.js";
import { publication, slot } from "./action.js";
import { acceptKey, clockKey, clockWitnessKey, ipcReplyKey, ipcSendKey, nativeKey, observationRequestKey, proxyObservation, signalKey, tuple, workerKey } from "./evidence.js";

export const remoteJoinKeys = {
  native: nativeKey, prepare: clockKey, accept: acceptKey, worker: workerKey,
  signal: signalKey, ipcSend: ipcSendKey, ipcReply: ipcReplyKey, readiness: observationRequestKey, dedicatedClock: clockWitnessKey
};

const proxyReadiness = record => record.producer === "proxy" && record.event === "readiness-observation";
const blankSlot = () => ({ entry: null, key: null, at: Infinity, conflictAt: Infinity, variants: 0 });

// An exact duplicate includes publication in its identity. The first
// assertion therefore remains canonical from its earliest publication until
// the first distinct assertion appears. The original source order picks the
// locator within an identical group, not the winning version of a dispute.
function assertSlot(state, entry, key) {
  const at = publication(entry.record);
  state.variants++;
  if (!state.entry || at < state.at) {
    state.conflictAt = state.at;
    state.entry = entry;
    state.key = key;
    state.at = at;
  } else if (key !== state.key) {
    state.conflictAt = Math.min(state.conflictAt, at);
  }
}

const visible = (value, at) => value && value.entry && value.at <= at &&
  (value.conflictAt === Infinity || at < value.conflictAt);

function bucket(map, key, value) {
  const values = map.get(key) ?? [];
  values.push(value);
  map.set(key, values);
}

function lowerBound(rows, value, select) {
  let first = 0;
  let last = rows.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (select(rows[middle]) < value) first = middle + 1;
    else last = middle;
  }
  return first;
}

function upperBound(rows, value, select) {
  let first = 0;
  let last = rows.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (select(rows[middle]) <= value) first = middle + 1;
    else last = middle;
  }
  return first;
}

function heapPush(heap, value) {
  let i = heap.length;
  heap.push(value);
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    if (heap[parent].sequence <= value.sequence) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = value;
}

function heapPop(heap) {
  const last = heap.pop();
  if (!heap.length) return;
  let i = 0;
  while (i * 2 + 1 < heap.length) {
    let child = i * 2 + 1;
    if (child + 1 < heap.length && heap[child + 1].sequence < heap[child].sequence) child++;
    if (heap[child].sequence >= last.sequence) break;
    heap[i] = heap[child];
    i = child;
  }
  heap[i] = last;
}

// The window oracle first asks whether the earliest *visible* native slot is
// a stream begin, even if a separate window was witnessed. Compile that
// question into owner-local time transitions once, not a scan of all earlier
// rows at every receipt cutoff. A slot enters the heap at most once and is
// removed at most once; expired non-minimal slots are removed lazily.
function firstVisibleTimeline(rows) {
  const starts = rows.filter(value => value.at < value.conflictAt).sort((a, b) => a.at - b.at);
  const times = [...new Set(starts.flatMap(value => value.conflictAt === Infinity ? [value.at] : [value.at, value.conflictAt]))]
    .sort((a, b) => a - b);
  const heap = [];
  const timeline = [];
  let next = 0;
  let previous = null;
  for (const at of times) {
    while (next < starts.length && starts[next].at <= at) heapPush(heap, starts[next++]);
    while (heap.length && heap[0].conflictAt <= at) heapPop(heap);
    const first = heap[0] ?? null;
    if (first !== previous) {
      timeline.push({ at, first });
      previous = first;
    }
  }
  return timeline;
}

// Each segment is consecutive, nondecreasing in native publication, and
// contains no applicable loss/discontinuity. For an exact interval inside a
// segment, the only remaining uncertainty is whether a conflicting variant
// is already visible at the boundary's publication. A range minimum over
// the immutable invalidation times answers that independently of its length.
function ownerPlan(owner, rows, visit) {
  let segment = 0;
  let previous = null;
  let capacity = 1;
  while (capacity < rows.length) capacity *= 2;
  const minima = new Array(capacity * 2).fill(Infinity);
  for (let i = 0; i < rows.length; i++) {
    const value = rows[i];
    visit(1);
    const { record } = value.entry;
    const barrier = value.at < -1 || ["loss", "discontinuity"].includes(record.event) && (!record.owner || record.owner === owner);
    if (barrier || !previous || previous.sequence + 1 !== value.sequence || previous.at > value.at || previous.segment === null) segment++;
    value.segment = barrier ? null : segment;
    value.position = i;
    minima[capacity + i] = value.conflictAt;
    previous = value;
  }
  for (let i = capacity - 1; i > 0; i--) minima[i] = Math.min(minima[i * 2], minima[i * 2 + 1]);
  visit(rows.length);
  const timeline = firstVisibleTimeline(rows);
  return {
    first(at) {
      return timeline[upperBound(timeline, at, item => item.at) - 1]?.first ?? null;
    },
    conflict(from, through) {
      let left = from + capacity;
      let right = through + capacity + 1;
      let earliest = Infinity;
      while (left < right) {
        if (left % 2 === 1) earliest = Math.min(earliest, minima[left++]);
        if (right % 2 === 1) earliest = Math.min(earliest, minima[--right]);
        left = Math.floor(left / 2);
        right = Math.floor(right / 2);
      }
      return earliest;
    }
  };
}

function family(record) {
  const names = [];
  if (record.event === "delivery-edge" && record.kind === "request-intake") names.push("native");
  if (record.event === "clock-witness") names.push("dedicatedClock");
  if (record.event !== "opening-witness") return names;
  if (record.phase === "prepare") names.push("prepare");
  if (record.phase === "accept") names.push("accept");
  if (["ipc-accept", "ipc-reply"].includes(record.phase)) names.push("worker");
  if (["signal-forward", "signal-answer", "signal-accept"].includes(record.phase)) names.push("signal");
  if (record.phase === "ipc-send") names.push("ipcSend");
  if (record.phase === "ipc-receipt") names.push("ipcReply");
  return names;
}

// Compute the valid extent of each native checkpoint aperture once. Later
// bad markers shorten only subsequent prefixes; they do not erase an earlier
// visible sample. Ordinary slot continuity/conflict checks remain separate.
function checkpointPlan(rows, visit) {
  const apertures = new Map(), interruptions = new Map();
  let active = null, browserStop = Infinity;
  for (const value of rows) {
    visit(1);
    const r = value.entry.record;
    if (r.producer === "browser" && r.event === "stream" && (r.sequence !== 1 || r.phase !== "begin")) {
      browserStop = Math.min(browserStop, r.sequence);
    }
    if (["loss", "discontinuity"].includes(r.event) && r.owner !== undefined) bucket(interruptions, r.owner, r.sequence);
    if (r.event === "capture-checkpoint" && r.phase === "start" && ["proxy", "worker"].includes(r.producer)) {
      active = { start: value.entry, through: r.sequence, nonces: new Set([r.checkpoint]) };
      apertures.set(r.sequence, active);
      continue;
    }
    if (!active) continue;
    const first = active.start.record;
    if (r.producer !== first.producer || r.event === "stream" || r.event === "capture-checkpoint" &&
      (r.capture !== first.capture || r.page !== first.page || r.epoch !== first.epoch || active.nonces.has(r.checkpoint))) {
      active = null;
      continue;
    }
    active.through = r.sequence;
    if (r.event === "capture-checkpoint") {
      active.nonces.add(r.checkpoint);
      if (r.phase === "end") active = null;
    }
  }
  return { apertures, interruptions, browserStop };
}

/** Immutable native slot and receipt-key indexes for one proof cursor. */
export function createRemoteIndex(index, charge, visit) {
  const slots = new Map();
  const byOwner = new Map();
  const order = new Map();
  const plans = new Map();
  const checkpointPlans = new Map();
  const maps = new Map(Object.keys(remoteJoinKeys).map(name => [name, new Map()]));
  const observations = new Map();
  for (const owner of index.owners.keys()) order.set(owner, order.size);
  for (const [identity, candidates] of index.slots) {
    const value = blankSlot();
    const readiness = blankSlot();
    for (const entry of candidates) {
      visit(1);
      const key = actualTraceRecordKey(entry.record);
      if (value.entry) charge(1, "immutable-native-slot-variant", entry.source);
      assertSlot(value, entry, key);
      // Standard readiness joins canonicalize this event-only subset before
      // joining the request. Its eventual owner prefix still has to pass
      // the complete-slot validity check, just as every other proof does.
      if (proxyReadiness(entry.record)) {
        if (readiness.entry) charge(1, "immutable-readiness-slot-variant", entry.source);
        assertSlot(readiness, entry, key);
      }
    }
    if (!value.entry) continue;
    value.owner = value.entry.record.incarnation;
    value.sequence = value.entry.record.sequence;
    if (readiness.entry) {
      readiness.owner = value.owner;
      readiness.sequence = value.sequence;
      value.readiness = readiness;
    }
    slots.set(identity, value);
    bucket(byOwner, value.owner, value);
  }
  for (const owner of order.keys()) {
    const rows = byOwner.get(owner) ?? [];
    rows.sort((a, b) => a.sequence - b.sequence);
    plans.set(owner, ownerPlan(owner, rows, visit));
    if (index.nativeCheckpoints) checkpointPlans.set(owner, checkpointPlan(rows, visit));
    for (const value of rows) {
      visit(1);
      const { record } = value.entry;
      for (const name of family(record)) if (name !== "dedicatedClock" || index.clockWitnesses === true) bucket(maps.get(name), remoteJoinKeys[name](record), value);
      if (value.readiness) bucket(maps.get("readiness"), observationRequestKey(value.readiness.entry.record), value.readiness);
      if (proxyObservation(record)) bucket(observations, tuple(owner, observationRequestKey(record)), value.sequence);
    }
  }

  const evidenceCharge = (value, reason) => {
    visit(1);
    charge(1, reason, value.entry.source);

  };
  return {
    whole(owner, sequence) {
      const value = slots.get(slot(owner, sequence));
      if (!value) return null;
      evidenceCharge(value, "remote-whole-slot");
      return visible(value, Infinity) ? value.entry : null;
    },
    checkpointMarker(owner, sequence) {
      const value = slots.get(slot(owner, sequence));
      if (!value) return null;
      evidenceCharge(value, "native-checkpoint-slot");
      return visible(value, value.at) ? value.entry : null;
    },
    lookup(name, key, through = Infinity, at = Infinity, from = 1) {
      const values = maps.get(name)?.get(key) ?? [];
      const records = [];
      for (const value of values) {
        evidenceCharge(value, `remote-${name}`);
        if (value.sequence >= from && value.sequence <= through && visible(value, at)) records.push(value.entry);
      }
      return records;
    },
    // A prepare declaration is tested at its OWN publication. Later
    // remote suffix assertions cannot turn an already observed publication
    // into an earlier one. Explicitly ambiguous phase slots remain distinct.
    clockWitnesses(key, browserOwner, boundary = null) {
      const records = [];
      for (const value of maps.get("dedicatedClock")?.get(key) ?? []) {
        evidenceCharge(value, "remote-dedicated-clock");
        const row = value.entry.record;
        // Selected browser visibility belongs to the mutable browser cursor.
        if (row.incarnation === browserOwner && row.producer === "browser") continue;
        const through = boundary && value.owner === boundary.incarnation ? boundary.sequence : Infinity;
        const at = boundary && value.owner === boundary.incarnation ? publication(boundary) : value.at;
        if (value.sequence <= through && visible(value, at)) records.push(value.entry);
      }
      return records;
    },
    prefix(boundary, starts, visibleAt = publication(boundary), checkpointBrowser = false) {
      const owner = boundary.incarnation;
      const through = boundary.sequence;
      const at = visibleAt;
      const plan = plans.get(owner);
      const last = slots.get(slot(owner, through));
      if (!plan || !last) return null;
      if (checkpointBrowser) {
        charge(1, "checkpoint-browser-end", last.entry.source);
        visit(1);
        // The stopping slot matters only inside this receipt's prefix. The
        // ordinary native slot checks below still prove visible continuity.
        const stop = checkpointPlans.get(owner)?.browserStop;
        if (stop === undefined || through >= stop) return null;
      }
      evidenceCharge(last, "remote-prefix-boundary");
      if (!visible(last, at) || last.key !== actualTraceRecordKey(boundary)) return null;
      const beginning = plan.first(at);
      const opening = beginning?.sequence <= through && beginning.entry.record.event === "stream" && beginning.entry.record.phase === "begin";
      const start = starts.get(owner);
      const from = start?.checkpoint ? start.fromSequence : opening ? 1 : start?.fromSequence;
      if (from === undefined || from > through || start?.checkpoint && through > start.throughSequence) return null;
      if (start?.checkpoint) {
        const checkpoints = checkpointPlans.get(owner);
        const aperture = checkpoints?.apertures.get(from);
        const interruptions = checkpoints?.interruptions.get(start.partner) ?? [];
        visit(1);
        charge(1, "native-checkpoint-aperture", start.startMarker?.source);
        const firstInterruption = interruptions[lowerBound(interruptions, from, sequence => sequence)];
        if (!aperture || aperture.start !== start.startMarker || through > aperture.through || firstInterruption <= through) return null;
      }
      const first = slots.get(slot(owner, from));
      if (!first || first.segment === null || first.segment !== last.segment || plan.conflict(first.position, last.position) <= at) return null;
      return { owner, from, through, at, length: through - from + 1 };
    },
    entry(owner, sequence, at = Infinity, queryVisit = visit) {
      const value = slots.get(slot(owner, sequence));
      queryVisit(1);
      return visible(value, at) ? value.entry : null;
    },
    ownerOrder(owner) {
      return order.get(owner);
    },
    observations(owner, key, from = 1, through = Infinity) {
      const values = observations.get(tuple(owner, key)) ?? [];
      const lo = lowerBound(values, from, value => value);
      const hi = upperBound(values, through, value => value);
      if (lo >= hi) return [];
      visit(hi - lo);
      return values.slice(lo, hi);
    }
  };
}
