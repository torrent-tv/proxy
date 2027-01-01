import { DELIVERY_COORDINATES, hasDeliveryScope, sameDeliveryScope } from "./delivery-trace.js";
import {
  actionKey, admittedContext, admittedOpening, compatibleFields, deliveryWireKey, demandKey, directHttpKey, keyOf, openingKey,
  onlyAdmittedJobContext, ownerKey, recordKey, sameFields
} from "./forecast-prediction-index.js";
import { FORECAST_CONTEXT, predictionMark } from "./forecast-prediction-record.js";

const openingDimensions = ["file", "output", "selection", "mapRevision", "pass", "segment", "peer"];
const deliveryDimensions = [...DELIVERY_COORDINATES, "association", "lane", "consumer"];
const terminalPhases = ["end", "discard", "ack"];
const unique = (rows, predicate) => {
  let found;
  for (const row of rows) {
    if (!predicate(row)) continue;
    if (found) return null;
    found = row;
  }
  return found;
};
const terminalPoint = row => row.endedAt ?? row.at;
const missing = reason => ({ state: "unmapped", reason });
const disputed = () => ({ state: "ambiguous", reason: "ambiguous-identity" });

function consistent(rows, dimensions, values = {}) {
  for (const row of rows) {
    for (const field of dimensions) {
      if (row[field] === undefined) continue;
      if (values[field] !== undefined && values[field] !== row[field]) return false;
      values[field] = row[field];
    }
  }
  return true;
}

function openingActual(index, bind) {
  const { actual, scope } = bind;
  if (actual.row === "P4.2") return missing("missing-actual");
  const owner = ownerKey(bind);
  const op = index.memo("opening-operation", [...owner, actual.op], () => {
    const bucket = index.get("opening-op", ...owner, actual.op);
    const dimensions = {};
    if (bucket.disputed || !consistent(bucket.rows, ["row", "resource", ...openingDimensions], dimensions)) return null;
    const end = unique(bucket.rows, row => row.phase === "end" || row.phase === "discard");
    const acquire = unique(bucket.rows, row => row.phase === "acquire");
    const start = unique(bucket.rows, row => row.phase === "start");
    return { dimensions, end, acquire, start };
  });
  const links = index.memo("opening-demand", [...owner, actual.op, actual.edge], () => {
    const bucket = index.get("opening-link", ...owner, actual.op, actual.edge);
    if (bucket.disputed) return null;
    return { attach: unique(bucket.rows, row => row.phase === "attach"),
      terminal: unique(bucket.rows, row => row.phase !== "attach") };
  });
  if (!op || !links) return disputed();
  const { attach, terminal } = links;
  const end = op.end;
  if (attach === null || terminal === null || end === null) return disputed();
  if (!attach || !terminal || !end || !end.outcome) return missing("missing-actual");
  if (attach.row !== actual.row || end.row !== actual.row ||
      !consistent([attach, terminal], ["row", "resource", ...openingDimensions], { ...op.dimensions }) ||
      !sameFields(attach, terminal, ["request", "attempt"]) ||
      keyOf(openingKey(attach.scope)) !== keyOf(openingKey(scope)) ||
      keyOf(openingKey(terminal.scope)) !== keyOf(openingKey(scope)) ||
      attach.request !== scope.request || attach.attempt !== undefined && attach.attempt !== scope.attempt ||
      attach.sequence >= bind.sequence || bind.sequence >= end.sequence || bind.sequence >= terminal.sequence ||
      attach.at > bind.at || bind.at > end.at || bind.at > terminal.at ||
      terminal.phase === "satisfy" && (end.sequence >= terminal.sequence || end.at > terminal.at) ||
      op.start && (op.start.sequence >= end.sequence || op.start.at > end.at)) return missing("scope-mismatch");
  if (scope.request !== undefined) {
    if (!admittedContext(index, owner, scope, bind.sequence) ||
        !admittedOpening(index, owner, scope, bind.sequence) &&
        !(attach.attempt === scope.attempt && admittedOpening(index, owner, { ...scope, attempt: undefined }, bind.sequence))) return missing("missing-request");
  } else if (scope.seekId !== undefined || scope.attempt !== undefined && attach.attempt !== scope.attempt) {
    return missing("missing-identity");
  }
  if (end.outcome === "success" ? end.phase !== "end" || !["satisfy", "detach"].includes(terminal.phase) :
    terminal.phase !== "detach") return missing("missing-actual");
  if (index.interrupted(owner, Math.min(bind.sequence, attach.sequence), Math.max(end.sequence, terminal.sequence), false)) {
    return missing("clock-discontinuity");
  }
  const grant = op.acquire && op.acquire.sequence < end.sequence && op.acquire.at <= end.at &&
    (!op.start || op.acquire.sequence < op.start.sequence && op.acquire.at <= op.start.at) &&
    !index.interrupted(owner, op.acquire.sequence, end.sequence) ? op.acquire : null;
  // A shared operation can physically finish after one of its exact demand
  // edges detached. Its positive completion belongs to the satisfied edge,
  // not to the detached demand, though both have one physical execution.
  const cancelledDemand = end.outcome === "success" && terminal.phase === "detach";
  return { outcome: cancelledDemand ? "cancelled" : end.outcome, physicalOutcome: end.outcome,
    mark: cancelledDemand ? null : end.at, terminal: end,
    availability: end.outcome === "success" && terminal.phase === "satisfy" ? terminal : null,
    lane: end.resource, grant, start: op.start, ready: attach.at, records: [attach, end, terminal, ...(grant ? [grant] : [])] };
}

function jobActual(index, bind) {
  const { actual, scope } = bind;
  const owner = ownerKey(bind);
  const lifecycle = index.memo("job-lifecycle", [...owner, actual.job], () => {
    const jobs = index.get("job", ...owner, actual.job);
    const work = index.get("work-link", ...owner, actual.job);
    const coordinates = new Map();
    for (const row of work.rows) {
      if (!["file", "track", "output", "run", "segment", "source", "label", "resource"].includes(row.relation)) continue;
      if (coordinates.has(row.relation) && coordinates.get(row.relation) !== row.value) return null;
      coordinates.set(row.relation, row.value);
    }
    if (jobs.disputed || work.disputed || jobs.rows.some(row => row.jobOwner !== undefined && row.jobOwner !== bind.incarnation) ||
        !consistent(jobs.rows, ["process", "resource", "jobOwner"])) return null;
    const begin = unique(jobs.rows, row => row.phase === "begin");
    const start = unique(jobs.rows, row => row.phase === "start");
    const end = unique(jobs.rows, row => row.phase === "end");
    return { begin, start, end };
  });
  const demand = index.memo("job-demand", [...owner, actual.job, ...actionKey(scope)], () => {
    const bucket = index.get("dependency", ...owner, actual.job, ...actionKey(scope));
    if (bucket.disputed) return null;
    const isDemand = row => row.relation === undefined || row.relation === "demand";
    return { attach: unique(bucket.rows, row => row.phase === "attach" && isDemand(row)),
      terminal: unique(bucket.rows, row => row.phase !== "attach" && isDemand(row)) };
  });
  if (!lifecycle || !demand) return disputed();
  const { start, begin, end } = lifecycle;
  const { attach, terminal } = demand;
  if ([start, begin, end, attach, terminal].includes(null)) return disputed();
  if (!(start || begin) || !end || !attach || !terminal) return missing("missing-actual");
  if ([begin, start].some(row => row && (row.sequence >= end.sequence || row.at > end.at)) ||
      bind.sequence >= end.sequence || bind.at > end.at || attach.sequence >= end.sequence || attach.at > end.at ||
      attach.sequence >= terminal.sequence || attach.at > terminal.at ||
      (end.outcome === "success" ? terminal.phase !== "satisfy" || terminal.sequence <= end.sequence || terminal.at < end.at :
        terminal.phase !== "detach")) return missing("scope-mismatch");
  // An untyped job dependency cannot on its own establish a generation or an
  // opening attempt. Do not equate opening and job IDs to fill those fields.
  if (scope.generation !== undefined || scope.attempt !== undefined || scope.seekId != null) return missing("missing-identity");
  if (scope.request !== undefined ? !onlyAdmittedJobContext(index, owner, scope, bind.sequence) :
      scope.consumer !== undefined || scope.seekId !== undefined) return missing("missing-request");
  if (index.interrupted(owner, Math.min(bind.sequence, attach.sequence), Math.max(end.sequence, terminal.sequence), false)) {
    return missing("clock-discontinuity");
  }
  return { outcome: end.outcome, mark: end.at, terminal: end,
    availability: end.outcome === "success" && terminal.phase === "satisfy" ? terminal : null,
    lane: end.resource, ready: attach.at, grant: null, start: start ?? begin, records: [begin, start, end, attach, terminal].filter(Boolean) };
}

const deliveryBoundary = (row, producer, kind, phase, direction) => row.row === "Drain" &&
  row.producer === producer && row.kind === kind && row.phase === phase && row.direction === direction;
const positiveBoundary = row => row.phase !== "discard" && row.kind !== "native-ambiguous" &&
  (row.outcome === undefined || row.outcome === "success");

/** Use the native boundaries defined by delivery-trace-replay: dispatch, not
 * native return, witnesses a received body; the final marker has its own
 * dispatch/receive pair. Equality of request and wire is not a handoff. */
function nativeHandoff(row, prior) {
  if (["request", "wire", "traffic"].some(key => row[key] === undefined || row[key] !== prior[key]) ||
      !sameDeliveryScope(row.scope, prior.scope) ||
      [row, prior].some(endpoint => endpoint.association === undefined || endpoint.lane === undefined) ||
      !positiveBoundary(prior)) return false;
  if (deliveryBoundary(row, "browser", "response-receive", "receive", "down")) {
    return row.frameKind === "body" && deliveryBoundary(prior, "proxy", "native-send", "dispatch", "down") &&
      prior.frameKind === "body" && row.sizeBytes === prior.sizeBytes;
  }
  if (deliveryBoundary(row, "browser", "done-marker", "receive", "down")) {
    return deliveryBoundary(prior, "proxy", "done-marker", "dispatch", "down");
  }
  if (deliveryBoundary(row, "proxy", "request-intake", "receive", "up")) {
    return deliveryBoundary(prior, "browser", "request-dispatch", "dispatch", "up");
  }
  return row.row === "C2" && prior.row === "C2" && row.producer === "proxy" && prior.producer === "browser" &&
    row.kind === "replica-wire" && prior.kind === "replica-wire" && row.phase === "receive" && prior.phase === "end" &&
    row.direction === "up" && prior.direction === "up" && row.traffic === "report" && row.association === prior.association;
}

function directHttpHandoff(row, prior) {
  return deliveryBoundary(row, "browser", "response-receive", "receive", "down") &&
    prior.producer === "proxy" && prior.row === "HTTP" && prior.kind === "local-eof" &&
    prior.phase === "end" && prior.outcome === "success" && row.wire === undefined && prior.wire === undefined &&
    row.status >= 200 && row.status < 300 && row.status === prior.status &&
    Number.isSafeInteger(row.sizeBytes) && row.sizeBytes >= 0 && row.sizeBytes === prior.sizeBytes;
}

function exactDeliveryPredecessor(index, row) {
  const reference = row.predecessor;
  if (!reference) return null;
  const bucket = index.get("delivery-point", reference.owner, reference.op, reference.phase, reference.sequence);
  if (bucket.disputed || bucket.rows.length !== 1) return null;
  const [prior] = bucket.rows;
  if (!hasDeliveryScope(prior.scope) || !sameDeliveryScope(prior.scope, row.scope)) return null;
  if (prior.producer === row.producer && prior.incarnation === row.incarnation) {
    if (prior.at > row.at || !compatibleFields(prior, row, deliveryDimensions)) return null;
    // A native receipt is a boundary from a different owner. A positive
    // transfer acceptance is on the receipt's own admitted operation/lane.
    if (deliveryBoundary(row, "browser", "response-receive", "receive", "down") ||
        deliveryBoundary(row, "browser", "done-marker", "receive", "down")) return null;
    if (row.row === "Drain" && row.kind === "transfer-accepted" && row.outcome === "success" &&
        (!(row.wire === undefined ? deliveryBoundary(prior, "browser", "response-receive", "receive", "down") :
          deliveryBoundary(prior, "browser", "done-marker", "receive", "down")) ||
          prior.op !== row.op || !sameFields(prior, row, ["request", "wire", "association", "lane", "traffic"]))) return null;
  } else {
    if (prior.incarnation === row.incarnation || row.request === undefined || row.request !== prior.request) return null;
    if (!directHttpHandoff(row, prior) && !nativeHandoff(row, prior)) return null;
  }
  return prior;
}

const sameLocalOperation = (row, target) => sameDeliveryScope(row.scope, target.scope) &&
  sameFields(row, target, ["producer", "incarnation", "op", "request", "wire", "association", "lane"]);
const sameEndpoint = (row, target) => sameLocalOperation(row, target) && row.traffic === target.traffic;
// Semantic loader rows need not repeat the RTC traffic or direction. An
// explicit disagreement still cannot refer to this native acceptance.
const semanticAcceptance = (row, target) => sameLocalOperation(row, target) &&
  compatibleFields(row, target, ["traffic", "direction"]);
const bySequence = (a, b) => a.sequence - b.sequence;
const orderedBefore = (a, b) => a.sequence < b.sequence && a.at <= b.at;
const isAcceptance = row => deliveryBoundary(row, "browser", "transfer-accepted", "end", "down") && row.outcome === "success";
const cites = (row, target) => !row.predecessor || row.predecessor.owner === target.incarnation &&
  row.predecessor.op === target.op && row.predecessor.phase === target.phase && row.predecessor.sequence === target.sequence;

/** Index the one applicable native sender per wire. A matching dispatch
 * alone is not proof if the intake is missing or its final marker contradicted. */
function nativeSender(index, receipt) {
  const wire = deliveryWireKey(receipt);
  if (!wire) return null;
  return index.memo("prediction-native-sender", wire, () => {
    const bucket = index.get("delivery-wire", "proxy", ...wire);
    if (bucket.disputed || !bucket.rows.length) return null;
    const intake = unique(bucket.rows, row => deliveryBoundary(row, "proxy", "request-intake", "receive", "up"));
    if (!intake) return null;
    // Wire selection must not hide a contradiction in the exact sender's
    // operation, even if a failed native boundary declares another traffic.
    const intact = index.memo("prediction-native-sender-op", [...ownerKey(intake), intake.op], () => {
      const operation = index.get("delivery", ...ownerKey(intake), intake.op);
      return !operation.disputed && operation.rows.every(row => row.row !== "Drain" || positiveBoundary(row));
    });
    if (!intact) return null;
    // The transport owner gives reader waits and backpressure intervals
    // independent operation IDs on this wire. They are not senders; keep
    // every other operation claim, including a partial or failed send.
    const telemetry = row => positiveBoundary(row) && (
      deliveryBoundary(row, "proxy", "reader-wait", "end", "down") ||
      deliveryBoundary(row, "proxy", "backpressure", "block", "down") ||
      deliveryBoundary(row, "proxy", "low-water", "release", "down"));
    const rows = bucket.rows.filter(row => row.incarnation === intake.incarnation && row.op === intake.op || !telemetry(row));
    if (rows.some(row => !sameEndpoint(row, intake) || !positiveBoundary(row))) return null;
    const final = unique(rows, row => deliveryBoundary(row, "proxy", "done-marker", "dispatch", "down"));
    if (!final || !orderedBefore(intake, final) ||
        index.interrupted(ownerKey(final), intake.sequence, final.sequence, false)) return null;
    const header = unique(rows, row => deliveryBoundary(row, "proxy", "native-send", "dispatch", "down") && row.frameKind === "header");
    const headerReturn = unique(rows, row => deliveryBoundary(row, "proxy", "native-send", "observe", "down") && row.frameKind === "header");
    if (!header || headerReturn === null || !orderedBefore(intake, header) || !orderedBefore(header, final) ||
        headerReturn && (!orderedBefore(header, headerReturn) || !orderedBefore(headerReturn, final))) return null;
    const body = rows.filter(row => row.kind === "native-send" && row.frameKind === "body").sort(bySequence);
    if (body.length % 2 !== 0) return null;
    const sends = [];
    let before = headerReturn ?? header;
    for (let i = 0; i < body.length; i += 2) {
      const [dispatch, returned] = [body[i], body[i + 1]];
      if (!deliveryBoundary(dispatch, "proxy", "native-send", "dispatch", "down") ||
          !deliveryBoundary(returned, "proxy", "native-send", "observe", "down") ||
          !orderedBefore(before, dispatch) || !orderedBefore(dispatch, returned) || !orderedBefore(returned, final) ||
          dispatch.sizeBytes !== returned.sizeBytes) return null;
      sends.push({ dispatch, returned, before });
      before = returned;
    }
    return { intake, header, headerReturn, final, sends };
  });
}

function nativeDispatch(index, receipt) {
  const wire = deliveryWireKey(receipt);
  if (!wire) return null;
  return index.memo("prediction-native-dispatch", wire, () => {
    const bucket = index.get("delivery-wire", "browser", ...wire);
    if (bucket.disputed) return null;
    const dispatch = unique(bucket.rows, row => deliveryBoundary(row, "browser", "request-dispatch", "dispatch", "up"));
    if (!dispatch || bucket.rows.some(row => !sameEndpoint(row, dispatch))) return null;
    return dispatch;
  });
}

function counterSeries(index, endpoint, layer) {
  const bucket = index.get("delivery-counters", ...ownerKey(endpoint), endpoint.op);
  if (bucket.disputed) return null;
  const rows = bucket.rows.filter(row => row.layer === layer && row.direction === "down" && sameEndpoint(row, endpoint)).sort(bySequence);
  const first = rows[0];
  if (!first || rows.some((row, i) => row.counter !== first.counter || row.reason !== undefined ||
      i > 0 && (rows[i - 1].bytes > row.bytes || rows[i - 1].at > row.at))) return null;
  return rows;
}

function counterBefore(rows, boundary, after) {
  if (!rows) return null;
  let low = 0, high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rows[middle].sequence < boundary.sequence) low = middle + 1;
    else high = middle;
  }
  const mark = rows[low - 1];
  return mark && orderedBefore(mark, boundary) && (!after || after.sequence < mark.sequence) ? mark : null;
}

function completeCounter(index, endpoint, layer, boundary, size) {
  const series = counterSeries(index, endpoint, layer);
  if (!series) return null;
  const terminal = unique(series, row => ["last", "terminal"].includes(row.mark));
  return terminal && orderedBefore(terminal, boundary) && terminal.totalBytes === size && terminal.bytes === size &&
    terminal === series.at(-1) ? terminal : null;
}

function directAcceptance(index, acceptance, receipt) {
  const eof = exactDeliveryPredecessor(index, receipt);
  if (!eof || !directHttpHandoff(receipt, eof) || receipt.sizeBytes !== acceptance.sizeBytes) return null;
  const key = directHttpKey(eof);
  if (!key) return null;
  const begin = index.memo("prediction-direct-begin", key, () => {
    const bucket = index.get("direct-http-begin", ...key);
    return bucket.disputed ? null : unique(bucket.rows, () => true);
  });
  // The HTTP envelope and its EOF are independently allocated operations
  // of the exact request. Keep their respective native integrity checks.
  const intact = anchor => index.memo("prediction-direct-operation", [...ownerKey(anchor), anchor.op], () => {
    const bucket = index.get("delivery", ...ownerKey(anchor), anchor.op);
    const claims = {};
    return !bucket.disputed && bucket.rows.every(row => row.row === "HTTP" &&
      sameDeliveryScope(row.scope, anchor.scope) && row.request === anchor.request && row.wire === undefined && positiveBoundary(row)) &&
      consistent(bucket.rows, ["status"], claims) ? claims : null;
  });
  if (!begin || !orderedBefore(begin, eof)) return null;
  const envelope = intact(begin);
  if (!envelope || !intact(eof) || envelope.status !== undefined && envelope.status !== eof.status) return null;
  return [receipt, eof, begin];
}

/** An accepted native body is a distinct whole-body boundary, not the last
 * sampled frame. The exact final peer and native owner's header and counters
 * establish it, following the released delivery replay's boundary rules. */
function acceptedTransfer(index, acceptance) {
  return index.memo("prediction-accepted-transfer", [...ownerKey(acceptance), acceptance.op], () => {
    const bucket = index.get("delivery", ...ownerKey(acceptance), acceptance.op);
    if (bucket.disputed || unique(bucket.rows, isAcceptance) !== acceptance) return null;
    const local = bucket.rows.filter(row => row.row === "Drain");
    if (local.some(row => !sameEndpoint(row, acceptance) ||
        row.sequence < acceptance.sequence && (!positiveBoundary(row) || row.reason === "post-cancel"))) return null;
    const receipt = unique(local, row => acceptance.wire === undefined
      ? deliveryBoundary(row, "browser", "response-receive", "receive", "down")
      : deliveryBoundary(row, "browser", "done-marker", "receive", "down"));
    if (!receipt || !orderedBefore(receipt, acceptance) || !cites(acceptance, receipt)) return null;
    if (acceptance.wire === undefined) return directAcceptance(index, acceptance, receipt);
    const dispatch = unique(local, row => deliveryBoundary(row, "browser", "request-dispatch", "dispatch", "up"));
    const header = unique(local, row => deliveryBoundary(row, "browser", "response-receive", "receive", "down") && row.frameKind === "header");
    const peer = nativeSender(index, receipt);
    if (!dispatch || !header || !peer || nativeDispatch(index, receipt) !== dispatch ||
        !nativeHandoff(peer.intake, dispatch) || !cites(peer.intake, dispatch) ||
        !orderedBefore(dispatch, header) || !orderedBefore(header, receipt) ||
        header.status < 200 || header.status >= 300 || header.status === undefined ||
        !nativeHandoff(receipt, peer.final) || !cites(receipt, peer.final) || receipt.sizeBytes !== acceptance.sizeBytes ||
        header.sizeBytes !== peer.header.sizeBytes || peer.header.status !== undefined && peer.header.status !== header.status ||
        peer.headerReturn?.status !== undefined && peer.headerReturn.status !== header.status) return null;
    const received = completeCounter(index, acceptance, "body-received", receipt, acceptance.sizeBytes);
    const accepted = completeCounter(index, acceptance, "body-accepted", acceptance, acceptance.sizeBytes);
    if (!received || !accepted || !orderedBefore(receipt, accepted)) return null;
    const body = local.filter(row => deliveryBoundary(row, "browser", "response-receive", "receive", "down") && row.frameKind === "body").sort(bySequence);
    if (body.length !== peer.sends.length || acceptance.sizeBytes > 0 && !body.length) return null;

    const application = counterSeries(index, acceptance, "application-received");
    const attempted = counterSeries(index, peer.intake, "application-attempted");
    const admitted = counterSeries(index, peer.intake, "application-admitted");
    const headerCount = counterBefore(application, header, dispatch);
    if (!headerCount || headerCount.bytes !== header.sizeBytes) return null;
    const records = [dispatch, header, peer.intake, peer.header, receipt, peer.final, received, accepted, headerCount];
    let previous = header;
    let previousCount = headerCount;
    for (const [i, seen] of body.entries()) {
      const sent = peer.sends[i];
      const got = counterBefore(application, seen, previous);
      const sentCount = counterBefore(attempted, sent.dispatch, sent.before);
      const admittedCount = counterBefore(admitted, sent.returned, sent.dispatch);
      if (!orderedBefore(previous, seen) || !orderedBefore(seen, receipt) || !nativeHandoff(seen, sent.dispatch) ||
          !cites(seen, sent.dispatch) || !got || !sentCount || !admittedCount || got.bytes - previousCount.bytes < seen.sizeBytes ||
          sentCount.bytes !== got.bytes - header.sizeBytes || admittedCount.bytes !== sentCount.bytes) return null;
      records.push(seen, sent.dispatch, sent.returned, got, sentCount, admittedCount);
      previous = seen;
      previousCount = got;
    }
    return records;
  });
}

function admittedDeliveryPath(index, row, positive) {
  const proofs = index.memo("delivery-handoff-paths", [positive], () => new WeakMap());
  const visited = new Set();
  let current = row;
  let admitted = false;
  while (current && !visited.has(current)) {
    if (proofs.has(current)) {
      admitted = proofs.get(current);
      break;
    }
    visited.add(current);
    if (positive && !positiveBoundary(current)) break;
    if (positive && isAcceptance(current)) {
      admitted = Boolean(acceptedTransfer(index, current));
      break;
    }
    if (!current.predecessor) {
      // A transport receipt without an independently admitted peer is not
      // the start of a positive native delivery chain.
      admitted = !positive || !(deliveryBoundary(current, "browser", "response-receive", "receive", "down") ||
        deliveryBoundary(current, "browser", "done-marker", "receive", "down"));
      break;
    }
    current = exactDeliveryPredecessor(index, current);
  }
  for (const entry of visited) proofs.set(entry, admitted);
  return admitted;
}

function deliveryActual(index, bind) {
  const { actual, scope } = bind;
  const owner = ownerKey(bind);
  const point = index.get("delivery-point", bind.incarnation, actual.op, actual.phase, actual.sequence);
  if (point.disputed || point.rows.length > 1) return disputed();
  const [terminal] = point.rows;
  if (!terminal || !terminal.outcome) return missing("missing-actual");
  if (terminal.producer !== bind.producer || terminal.row !== actual.row || bind.sequence >= terminal.sequence ||
      !hasDeliveryScope(terminal.scope) || !sameDeliveryScope(terminal.scope, scope) ||
      terminal.request !== scope.request || bind.at > terminal.at) return missing("scope-mismatch");
  if (scope.attempt !== undefined && !admittedOpening(index, owner, scope, bind.sequence)) return missing("missing-identity");
  if (scope.request !== undefined && !admittedContext(index, owner, scope, bind.sequence)) return missing("missing-request");
  const edge = index.memo("delivery-execution", [...owner, actual.op], () => {
    const bucket = index.get("delivery", ...owner, actual.op);
    if (bucket.disputed || !consistent(bucket.rows, deliveryDimensions) ||
        bucket.rows.some(row => !sameDeliveryScope(row.scope, terminal.scope))) return null;
    // The browser's loader operation owns both its semantic row and the
    // native Drain lifecycle. Check their terminals separately, not as a
    // conflicting row label, while keeping the one physical operation key.
    const groups = new Map();
    for (const row of bucket.rows) {
      let group = groups.get(row.row);
      if (!group) groups.set(row.row, group = []);
      group.push(row);
    }
    const rows = new Map();
    for (const [name, group] of groups) {
      const outcomes = new Set(group.filter(row => terminalPhases.includes(row.phase) && row.outcome !== undefined).map(row => row.outcome));
      rows.set(name, { group, conflict: outcomes.size > 1, begin: unique(group, row => row.phase === "begin") });
    }
    return rows;
  });
  const lifecycle = edge?.get(terminal.row);
  if (!lifecycle || lifecycle.conflict || lifecycle.begin === null) return disputed();
  let prior = exactDeliveryPredecessor(index, terminal);
  let evidence = [];
  if (isAcceptance(terminal)) {
    evidence = acceptedTransfer(index, terminal);
    if (!evidence) return missing("missing-predecessor");
  } else {
    // A native semantic body result needs its exact whole-body acceptance.
    // Don't equate an encoded body-frame receipt, or a semantic dispatch,
    // with an accepted body of the loader's independently observed length.
    if (terminal.outcome === "success" && terminal.kind === "body-validated") {
      const transfer = edge.get("Drain");
      if (!terminal.predecessor && transfer) prior = unique(transfer.group, row => isAcceptance(row) &&
        semanticAcceptance(row, terminal) && orderedBefore(row, terminal));
      if (terminal.wire !== undefined || prior && isAcceptance(prior) || transfer) {
        if (!transfer || transfer.conflict || !prior || !isAcceptance(prior) || !semanticAcceptance(prior, terminal) ||
            !orderedBefore(prior, terminal) || prior.sizeBytes !== terminal.sizeBytes) return missing("missing-predecessor");
        evidence = acceptedTransfer(index, prior);
        if (!evidence) return missing("missing-predecessor");
      }
    }
    if (terminal.predecessor && (!prior || !admittedDeliveryPath(index, prior, terminal.outcome === "success"))) return missing("missing-predecessor");
    if (!prior && (!lifecycle.begin || lifecycle.begin.sequence >= terminal.sequence || lifecycle.begin.at > terminal.at ||
        !sameDeliveryScope(lifecycle.begin.scope, terminal.scope))) return missing("missing-predecessor");
    evidence = [prior ?? lifecycle.begin, ...evidence];
  }
  if (index.interrupted(owner, bind.sequence, terminal.sequence, false)) return missing("clock-discontinuity");
  return { outcome: terminal.outcome, mark: terminalPoint(terminal), terminal,
    availability: terminal.outcome === "success" ? terminal : null, availabilityAt: terminalPoint(terminal),
    lane: terminal.lane, ready: null, grant: null, records: [terminal, ...evidence] };
}

const actualReaders = { opening: openingActual, job: jobActual, delivery: deliveryActual };
const physicalKey = bind => [bind.actual.kind, ...ownerKey(bind), bind.actual.op ?? bind.actual.job];

export function bindPrediction(index, header, atom) {
  const target = atom.binding;
  if (target.state === "inapplicable") return { state: "inapplicable", reason: target.reason };
  if (target.state !== "target") return missing(target.reason);
  const owner = [target.producer, target.owner];
  const lifetime = index.memo("target-lifetime", [...owner, target.target], () => {
    const bucket = index.get("target", ...owner, target.target);
    return !bucket.disputed && new Set(bucket.rows.map(bind => keyOf(physicalKey(bind)))).size <= 1;
  });
  if (!lifetime) return disputed();
  const key = [...owner, target.target, ...demandKey(header.scope)];
  // The actual demand may use a different request for later local work. Two
  // incompatible claims for the same exact target/demand cannot choose a row.
  return index.memo("target-demand", key, () => {
    const bucket = index.get("bind", ...key);
    if (bucket.disputed) return disputed();
    if (!bucket.rows.length) return missing("missing-actual");
    let binding;
    for (const row of bucket.rows) {
      if (binding && (row.epoch !== binding.epoch || row.scope.request !== binding.scope.request ||
          keyOf(Object.entries(row.actual).sort()) !== keyOf(Object.entries(binding.actual).sort()))) return disputed();
      if (!binding || row.sequence < binding.sequence) binding = row;
    }
    const match = actualReaders[binding.actual.kind](index, binding);
    if (!match.terminal) return match;
    const physical = physicalKey(binding);
    // Keep the exact delivery terminal identity as part of the view; the
    // denominator still collapses terminal views of one physical operation.
    return { ...match, state: "matched", key: physical,
      publicKey: binding.actual.kind === "delivery" ? [...physical, match.terminal.phase, match.terminal.sequence] : physical,
      mark: predictionMark(match.mark) ? match.mark : null, bind: binding, records: match.records.map(recordKey) };
  });
}

export function sameRequest(a, b) {
  return a.request !== undefined && b.request !== undefined && sameFields(a, b, FORECAST_CONTEXT);
}
