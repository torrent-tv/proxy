import { OPENING_MAX_INTERVALS_PER_RECORD } from "../contract/actual-trace.js";

/** Observation-only primitives for file/read owners; the contract stream validates the records. */
const MAX_LIVE_OPERATIONS = 128;
const MAX_LIVE_EDGES = 64;
const MAX_LIVE_PREDICTION_TARGETS = 128;
const MAX_INTERVALS = 128;
const INTERVALS_PER_RECORD = 32;
const streams = new WeakMap();

export function writeOpening(port, event, fields) {
  try {
    return port?.stream.write(event, fields);
  } catch {
    // A diagnostic port cannot fail the read or publication it observes.
  }
}

/** The verified request scope also joins the request's transport clock. */
export function actionObservation(observation, event) {
  const port = observation?.openingTrace;
  const context = observation?.openingContext;
  if (!port || !context) return null;
  const { page, action, revision, consumer, request } = context;
  const seekId = observation.seekId ?? null;
  return fields => writeOpening(port, event, { page, action, revision, consumer, request, seekId, ...fields });
}

/** Subtitle byte ranges use exclusive ends in the trace and inclusive ends in the reader. */
export function observedSubtitleRanges(ranges) {
  const count = ranges.length;
  return { ranges: ranges.slice(0, OPENING_MAX_INTERVALS_PER_RECORD).map(([first, last]) => [first, last + 1]),
    rangeCount: count, ...(count > OPENING_MAX_INTERVALS_PER_RECORD ? { truncated: true } : {}) };
}

export function subtitleObservationWriter(observation, track, fallback) {
  const write = actionObservation(observation, "subtitle-observation");
  if (!write) return null;
  const selection = openingAlias(observation.openingTrace, observation.selection ?? fallback);
  return fields => write({ track, selection, ...fields });
}

export function observedSubtitlePackets(packets) {
  const length = Math.min(packets.length, OPENING_MAX_INTERVALS_PER_RECORD);
  if (!packets.ordinalAt) return {};
  return { packetIds: Array.from({ length }, (_, index) => packets.ordinalAt(index)) };
}

export function openingPort(sourceKey, explicit, bySource) {
  try {
    return explicit ?? bySource?.(sourceKey) ?? null;
  } catch {
    return null;
  }
}

export function openingTime(port) {
  try {
    return port?.now();
  } catch {
    return undefined;
  }
}

function streamState(port) {
  let state = streams.get(port.stream);
  if (!state) streams.set(port.stream, state = { next: 0, live: 0, edges: 0, predictions: 0, ids: new WeakMap() });
  return state;
}

/** An alias belongs to an actual object's lifetime, never its raw key or name. */
export function openingAlias(port, object) {
  const state = streamState(port);
  let id = state.ids.get(object);
  if (!id) state.ids.set(object, id = `read-${++state.next}`);
  return id;
}

function loss(port) {
  writeOpening(port, "loss", { reason: "overflow", count: 1 });
}

/** Used by file owners and by DownloadMaps via its constructor port. */
export function reserveOpening(port, kind) {
  const state = streamState(port);
  const field = kind === "edge" ? "edges" : kind === "prediction" ? "predictions" : "live";
  const limit = kind === "edge" ? MAX_LIVE_EDGES : kind === "prediction" ? MAX_LIVE_PREDICTION_TARGETS : MAX_LIVE_OPERATIONS;
  if (state[field] >= limit) {
    loss(port);
    return null;
  }
  state[field]++;
  return () => { state[field]--; };
}

export function openingRead(port, row, identity, dimensions = {}) {
  if (!port) return null;
  const state = streamState(port);
  const release = reserveOpening(port, "operation");
  if (!release) return null;
  const resource = openingAlias(port, identity);
  const fields = { row, op: `read-${++state.next}`, resource, file: resource, ...dimensions };
  const { file, selection, mapRevision, pass, segment, output, role, statement } = fields;
  const related = { row, op: fields.op, resource, file,
    ...(selection !== undefined ? { selection } : {}), ...(mapRevision !== undefined ? { mapRevision } : {}),
    ...(pass !== undefined ? { pass } : {}), ...(segment !== undefined ? { segment } : {}) };
  const links = new Set();
  let active = true;
  const observedRanges = new Map();
  let truncated = false;
  const write = (event, data) => {
    if (active) writeOpening(port, event, data);
  };

  function range(kind, inclusive) {
    if (!active || truncated || inclusive.length === 0) return;
    if (inclusive.length > MAX_INTERVALS) {
      truncated = true;
      loss(port);
      return;
    }
    const intervals = normalized(inclusive.map(([start, last]) => [start, last + 1]));
    const all = normalized([...(observedRanges.get(kind) ?? []), ...intervals]);
    observedRanges.set(kind, all);
    if ([...observedRanges.values()].reduce((count, ranges) => count + ranges.length, 0) > MAX_INTERVALS) {
      truncated = true;
      observedRanges.clear();
      loss(port);
      return;
    }
    for (let i = 0; i < intervals.length; i += INTERVALS_PER_RECORD) {
      write("opening-range", { ...related, kind, intervals: intervals.slice(i, i + INTERVALS_PER_RECORD) });
    }
  }

  return {
    id: fields.op,
    sameStream: candidate => candidate?.stream === port.stream,
    mark(phase, detail = {}) { write("opening-op", { ...fields, phase, ...detail }); },
    retry(phase, reason) { write("opening-retry", { row, op: fields.op, resource, phase, reason }); },
    work(unit, provenance, detail = {}) { write("opening-work", { row, op: fields.op, resource, unit, provenance, ...detail }); },
    range,
    accepted(start, last) {
      if (!active) return;
      range("completed", [[start, last]]);
      if (!truncated) {
        const done = observedRanges.get("completed").reduce((n, [low, high]) => n + high - low, 0);
        this.work("bytes", "measured", { done, reason: "workload-unknown" });
      }
    },
    cache(kind, cache, proof, detail = {}) {
      write("opening-cache", { ...related, kind, cache, proof, ...(statement ? { statement } : {}), ...detail });
    },
    state(context, state, reason) {
      if (!context) return;
      const { page, action, revision, consumer, generation, request } = context;
      write("opening-state", { ...related, scope: { page, action, revision, consumer, generation }, request, state, reason,
        ...(output !== undefined ? { output } : {}) });
    },
    attach(context, signal, isCurrent, demandRole = role) {
      if (!active || !context || signal?.aborted || isCurrent?.() === false) return;
      const releaseEdge = reserveOpening(port, "edge");
      if (!releaseEdge) return;
      const { page, action, revision, consumer, generation, request } = context;
      const link = { ...related, edge: `read-${++state.next}`, scope: { page, action, revision, consumer, generation }, request,
        ...(output !== undefined ? { output } : {}), ...(demandRole ? { role: demandRole } : {}) };
      const settle = (success, reason) => {
        if (!links.delete(settle)) return;
        releaseEdge();
        signal?.removeEventListener("abort", cancel);
        const phase = success && !signal?.aborted && isCurrent?.() !== false ? "satisfy" : "detach";
        write("opening-link", { ...link, phase, ...(phase === "detach" && reason ? { reason } : {}) });
      };
      const cancel = () => settle(false, "stale-result");
      links.add(settle);
      signal?.addEventListener("abort", cancel, { once: true });
      write("opening-link", { ...link, phase: "attach" });
      return link.edge;
    },
    finish(outcome, reason, phase = "end", satisfies = outcome === "success") {
      if (!active) return;
      write("opening-op", { ...fields, phase, outcome, ...(reason ? { reason } : {}) });
      for (const settle of links) settle(satisfies, reason);
      active = false;
      release();
    }
  };
}

/** Each consumed notification owns a different retry operation. The outer
 * subscription/read remains the same owner of the actual product wait. */
export function openingRetries(makeOperation, isCurrent) {
  let queued = null, active = null;
  const discard = cycle => cycle?.operation.finish("cancelled", "stale-result", "discard");
  return {
    wake(reason) {
      // The product coalesces notifications before the next dispatch.
      if (queued?.reason === reason) return;
      discard(queued);
      queued = null;
      if (!isCurrent()) return;
      const operation = makeOperation();
      if (!operation) return;
      queued = { operation, reason };
      operation.mark("demand");
      operation.retry("wake", reason);
    },
    dispatch(reason) {
      const cycle = queued;
      queued = null;
      if (!cycle) return;
      if (cycle.reason !== reason || !isCurrent()) {
        discard(cycle);
        return;
      }
      active = cycle;
      cycle.operation.retry("dispatch", reason);
      cycle.operation.mark("start");
    },
    settle(outcome, reason) {
      if (!active) return;
      if (isCurrent()) active.operation.finish(outcome, reason);
      else discard(active);
      active = null;
    },
    discardQueued() {
      discard(queued);
      queued = null;
    },
    discardActive() {
      discard(active);
      active = null;
    },
    cancel() {
      discard(active);
      discard(queued);
      active = null;
      queued = null;
    }
  };
}

function normalized(input) {
  const result = [];
  for (const [low, high] of input.sort(([a, b], [c, d]) => a - c || b - d)) {
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || low < 0 || high <= low) continue;
    const previous = result.at(-1);
    if (previous && low <= previous[1]) previous[1] = Math.max(previous[1], high);
    else result.push([low, high]);
  }
  return result;
}
