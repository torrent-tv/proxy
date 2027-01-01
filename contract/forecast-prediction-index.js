import { actualTraceRecordKey, validateActualTrace } from "./actual-trace.js";
import { DELIVERY_SCOPE_FIELDS, hasDeliveryScope } from "./delivery-trace.js";
import { FORECAST_CONTEXT, forecastContext } from "./forecast-prediction-record.js";

export const keyOf = tuple => JSON.stringify(tuple);
export const ownerKey = row => [row.producer, row.incarnation];
export const recordKey = row => [...ownerKey(row), row.sequence];
export const actionKey = scope => [scope.page, scope.action, scope.revision];
export const demandKey = scope => [...actionKey(scope), scope.consumer, scope.seekId === undefined ? "" : scope.seekId, scope.generation, scope.attempt];
export const contextKey = scope => FORECAST_CONTEXT.map(field => scope[field]);
export const openingKey = scope => [...actionKey(scope), scope.consumer, scope.generation];
export const typedClockKey = row => [...contextKey(row), row.owner, row.epoch];
// Only request/scope/wire/traffic cross the transport boundary. Native
// association, lane and operation aliases belong to their individual owners.
export const deliveryWireKey = row => hasDeliveryScope(row.scope) &&
  ["request", "wire", "association", "lane", "traffic"].every(field => row[field] !== undefined)
  ? [...DELIVERY_SCOPE_FIELDS.map(field => row.scope[field]), row.request, row.wire, row.traffic] : null;
export const directHttpKey = row => hasDeliveryScope(row.scope) && row.request !== undefined && row.wire === undefined
  ? [...ownerKey(row), ...DELIVERY_SCOPE_FIELDS.map(field => row.scope[field]), row.request] : null;
export const compareKeys = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (typeof a[i] !== typeof b[i]) return typeof a[i] < typeof b[i] ? -1 : 1;
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
};
export const sameFields = (a, b, fields) => fields.every(field => a[field] === b[field]);
export const compatibleFields = (a, b, fields) =>
  fields.every(field => a[field] === undefined || b[field] === undefined || a[field] === b[field]);
export const recordOrder = (a, b) => compareKeys(recordKey(a), recordKey(b));

const empty = Object.freeze({ rows: Object.freeze([]), disputed: false });

function* indexKeys(row) {
  const { event, phase, scope, request, op, job, jobOwner, incarnation } = row;
  const owner = ownerKey(row);
  switch (event) {
    case "prediction-cut":
    case "prediction-atom":
      yield ["cut", ...owner, row.cut];
      if (event === "prediction-cut" && phase === "begin") {
        if (row.result !== undefined) yield ["origin", ...owner, row.result];
        if (row.kind === "browser-frame") yield ["forecast-revision", ...owner, ...actionKey(scope), row.forecastRevision];
      }
      break;
    case "prediction-reference":
      yield ["references"];
      break;
    case "prediction-bind":
      yield ["target", ...owner, row.target];
      yield ["bind", ...owner, row.target, ...demandKey(scope)];
      break;
    case "opening-op":
      yield ["opening-op", ...owner, op];
      break;
    case "opening-link":
      yield ["opening-link", ...owner, op, row.edge];
      break;
    case "opening-witness":
      if (scope) {
        yield ["opening-witness", ...owner, ...openingKey(scope), request, row.attempt];
        yield ["action-opening", ...owner, ...actionKey(scope)];
      }
      break;
    case "identity":
      if (forecastContext(row)) {
        yield ["action-request", ...owner, ...actionKey(row)];
        yield ["request-scope", ...owner, request];
      }
      break;
    case "delivery-edge": {
      yield ["delivery", ...owner, op];
      yield ["delivery-point", incarnation, op, phase, row.sequence];
      const wire = deliveryWireKey(row);
      if (wire && row.row === "Drain") yield ["delivery-wire", row.producer, ...wire];
      if (row.row === "HTTP" && row.producer === "proxy" && row.kind === "direct-http" && phase === "begin") {
        const direct = directHttpKey(row);
        if (direct) yield ["direct-http-begin", ...direct];
      }
      break;
    }
    case "delivery-counter":
      if (op !== undefined) yield ["delivery-counters", ...owner, op];
      break;
    case "job":
      yield ["job", ...owner, job];
      break;
    case "dependency":
      if (jobOwner === incarnation) yield ["dependency", ...owner, job, ...actionKey(row)];
      break;
    case "work-link":
      yield ["work-link", ...owner, job];
      break;
    case "clock-witness":
      yield ["clock-witness", ...typedClockKey(row), phase];
      break;
    case "clock":
      yield ["clock", ...typedClockKey(row)];
      break;
    case "display-observation":
      yield ["display", ...owner, ...actionKey(row), row.forecastRevision];
      break;
    case "action":
      yield [event, ...owner, ...actionKey(row)];
      break;
    case "frame-observation":
      if (["confirmed", "disposition"].includes(phase)) yield [event, ...owner, ...actionKey(row)];
      break;
    default:
      break;
  }
}

function lowerBound(values, mark) {
  let lower = 0;
  let upper = values.length;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (values[middle] < mark) lower = middle + 1;
    else upper = middle;
  }
  return lower;
}

export function indexPredictions(records, diagnose) {
  const slots = new Map();
  const buckets = new Map();
  const owners = new Map();
  const memoized = new Map();
  const cutKeys = new Map();
  const beginClaims = new Map();

  for (const row of records) {
    const invalid = validateActualTrace(row);
    if (invalid) {
      diagnose(invalid.reason);
      continue;
    }
    const key = keyOf(recordKey(row));
    let variants = slots.get(key);
    if (!variants) slots.set(key, variants = new Map());
    const signature = actualTraceRecordKey(row);
    if (!variants.has(signature)) variants.set(signature, JSON.parse(signature));
  }

  for (const variants of slots.values()) {
    const first = variants.values().next().value;
    const disputed = variants.size !== 1;
    const owner = keyOf(ownerKey(first));
    let stream = owners.get(owner);
    if (!stream) owners.set(owner, stream = { sequences: [], losses: [], breaks: [], epochs: [] });
    stream.sequences.push(first.sequence);
    if (!disputed && (first.event === "prediction-bind" || first.event === "prediction-cut" && first.phase === "begin")) {
      stream.epochs.push([first.sequence, first.epoch]);
    }
    if (disputed) diagnose("clock-discontinuity", recordKey(first));
    if (disputed || first.event === "discontinuity") stream.breaks.push(first.sequence);
    if (disputed || ["loss", "discontinuity"].includes(first.event)) stream.losses.push(first.sequence);
    for (const row of variants.values()) {
      for (const tuple of indexKeys(row)) {
        const key = keyOf(tuple);
        let bucket = buckets.get(key);
        if (!bucket) buckets.set(key, bucket = { rows: [], disputed: false });
        if (disputed) bucket.disputed = true;
        else bucket.rows.push(row);
        if (tuple[0] === "cut") {
          cutKeys.set(key, tuple.slice(1));
          // Individually validated but disputed begins may locate a conflict
          // for a selector. They never enter the admitted evidence bucket.
          if (row.event === "prediction-cut" && row.phase === "begin") {
            let claims = beginClaims.get(key);
            if (!claims) beginClaims.set(key, claims = []);
            claims.push(row);
          }
        }
      }
    }
  }

  for (const stream of owners.values()) {
    stream.sequences.sort((a, b) => a - b);
    stream.losses.sort((a, b) => a - b);
    stream.epochs.sort((a, b) => a[0] - b[0]);
    stream.epochChanges = stream.epochs.filter((entry, i) => i > 0 && entry[1] !== stream.epochs[i - 1][1]).map(entry => entry[0]);
    stream.breaks.sort((a, b) => a - b);
  }

  const get = (...tuple) => buckets.get(keyOf(tuple)) ?? empty;
  const memo = (namespace, tuple, compute) => {
    const key = keyOf([namespace, ...tuple]);
    if (!memoized.has(key)) memoized.set(key, compute());
    return memoized.get(key);
  };

  function interrupted(owner, start, end, loss = true) {
    const stream = owners.get(keyOf(owner));
    if (!stream) return true;
    const first = Math.min(start, end);
    const last = Math.max(start, end);
    const markers = loss ? stream.losses : stream.breaks;
    return markers[lowerBound(markers, first)] <= last;
  }

  function gap(owner, start, end) {
    const stream = owners.get(keyOf(owner));
    if (!stream) return true;
    return lowerBound(stream.sequences, end) - lowerBound(stream.sequences, start) !== end - start;
  }

  function changedEpoch(owner, start, end) {
    const changes = owners.get(keyOf(owner))?.epochChanges;
    if (!changes) return false;
    return changes[lowerBound(changes, Math.min(start, end) + 1)] <= Math.max(start, end);
  }

  return { get, memo, interrupted, changedEpoch, gap, cutKeys: [...cutKeys.values()],
    beginClaims: key => beginClaims.get(keyOf(["cut", ...key])) ?? [] };
}

// A request identity record is exact only when its typed tuple agrees with
// every copy of that owner/request. Unrelated untyped identity rows do not count.
export function admittedContext(index, owner, scope, through = Number.MAX_SAFE_INTEGER) {
  if (!forecastContext(scope)) return false;
  const first = index.memo("request-admission", [...owner, ...contextKey(scope)], () => {
    const bucket = index.get("request-scope", ...owner, scope.request);
    if (bucket.disputed || !bucket.rows.length || !bucket.rows.every(row => sameFields(row, scope, FORECAST_CONTEXT))) return Infinity;
    return bucket.rows.reduce((prior, row) => Math.min(prior, row.sequence), Infinity);
  });
  return first <= through;
}

export function onlyAdmittedJobContext(index, owner, scope, through) {
  if (!admittedContext(index, owner, scope, through)) return false;
  const action = actionKey(scope);
  const claims = index.memo("job-action-requests", [...owner, ...action], () => {
    const bucket = index.get("action-request", ...owner, ...action);
    if (bucket.disputed) return null;
    const first = new Map();
    for (const row of bucket.rows) {
      const key = keyOf(contextKey(row));
      first.set(key, Math.min(first.get(key) ?? Infinity, row.sequence));
    }
    return [...first.entries()].sort((a, b) => a[1] - b[1]).slice(0, 2);
  });
  return Boolean(claims && claims[0]?.[0] === keyOf(contextKey(scope)) && !(claims[1]?.[1] <= through));
}

export function admittedOpening(index, owner, scope, through = Number.MAX_SAFE_INTEGER) {
  const phase = owner[0] === "browser" ? "send" : owner[0] === "proxy" ? "accept" : "ipc-accept";
  const key = [...owner, ...openingKey(scope), scope.request, scope.attempt];
  const first = index.memo("opening-admission", key, () => {
    const bucket = index.get("opening-witness", ...key);
    if (bucket.disputed || bucket.rows.some(row => ["reject", "reject-reply"].includes(row.phase))) return Infinity;
    return bucket.rows.reduce((prior, row) => row.phase === phase && row.reason === undefined && row.link === String(row.request) ?
      Math.min(prior, row.sequence) : prior, Infinity);
  });
  return first <= through;
}
