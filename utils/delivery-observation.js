/** Request-local diagnostic handles, never used for placement, scheduling or authorization. */
import { isOpeningId } from "../contract/actual-trace.js";
import { sameDeliveryScope } from "../contract/delivery-trace.js";

const outputs = new WeakMap();
const requests = new WeakMap();
const MAX_REQUEST_RECORDS = 128;

function alias(aliases, owner) {
  let value = aliases.get(owner);
  if (value === undefined) {
    value = crypto.randomUUID();
    aliases.set(owner, value);
  }
  return value;
}

export const deliveryOutput = output => alias(outputs, output);
export const deliveryForRequest = request => requests.get(request);

export function deliveryRef(record) {
  if (record) return { owner: record.incarnation, op: record.op, phase: record.phase, sequence: record.sequence };
}

export const deliverySize = sizeBytes => Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 ? { sizeBytes } : {};
const success = { outcome: "success" };
export const deliveryOutcome = (outcome, reason) => reason ? { outcome, reason } : { outcome };
export const deliveryStatus = status => status >= 200 && status < 400 && status !== 202 ? success :
  deliveryOutcome("failed", status === 503 || status === 202 ? "retryable-response" : "terminal-response");

export function observeDelivery({ stream, now }, scope, fields = {}) {
  let records = 0;
  function write(event, details) {
    try {
      if (records >= MAX_REQUEST_RECORDS) {
        if (records === MAX_REQUEST_RECORDS) {
          records++;
          stream.write("loss", { reason: "overflow", count: 1 });
        }
        return undefined;
      }
      records++;
      return stream.write(event, { scope, ...fields, ...details });
    } catch {
      // A diagnostics sink is never on the product's success path.
      return undefined;
    }
  }
  return {
    now, scope, fields, write,
    output: deliveryOutput, reference: deliveryRef,
    mark(row, op, kind, phase, details) {
      return write("delivery-edge", { row, op, kind, phase, ...details });
    },
    operation(row, kind, coordinates) {
      const op = crypto.randomUUID();
      return (phase, details) => write("delivery-edge", { row, op, kind, phase, ...coordinates, ...details });
    }
  };
}

export function bindDeliveryRequest(request, port, actual, generation, native) {
  const { request: locator, ...captured } = actual;
  const scope = Object.freeze({ ...captured, generation });
  if (native && !sameDeliveryScope(native.observation.scope, scope)) return null;
  const delivery = native?.observation ?? observeDelivery(port, scope, { request: locator });
  requests.set(request, delivery);
  return delivery;
}

/** The replica owner supplies its current store lifetime for an opted-in seek. */
export function deliveryReplica() {
  const arriving = new WeakMap();
  let ownerOf;
  return {
    bindOwner(owner) { ownerOf = owner; },
    owner(viewer, seek) { return ownerOf?.(viewer, seek); },
    set(event, observe) { arriving.set(event, observe); },
    get(event) { return arriving.get(event); }
  };
}

/** Bridge the existing exact forwarded request, never a browser-supplied diagnostic locator alone. */
export function deliveryForwarding() {
  const active = new Map();
  return {
    with(requestId, metadata, forward) {
      const list = active.get(requestId) ?? new Set();
      active.set(requestId, list);
      list.add(metadata);
      return forward().finally(() => {
        list.delete(metadata);
        if (!list.size) active.delete(requestId);
      });
    },
    of(req, requestId) {
      if (!isOpeningId(requestId) || !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(req.ip)) return null;
      const list = active.get(requestId);
      if (list?.size !== 1) return null;
      const [holder] = list;
      return holder.method === req.method && holder.address === req.url ? holder : null;
    }
  };
}

/** A kind measures the existing call, without invoking it again on error. */
export function deliveryCall(observation, row, kind, fields, call, describe = () => ({})) {
  if (!observation) return call();
  const mark = observation.operation(row, kind, fields);
  const startedAt = observation.now();
  mark("begin", { startedAt });
  const finish = (outcome, details) => mark("end", { startedAt, endedAt: observation.now(), ...outcome, ...details });
  try {
    const answer = call();
    if (answer instanceof Promise) return answer.then(value => {
      finish(success, describe(value));
      return value;
    }, error => {
      finish(deliveryOutcome("failed", "failed"));
      throw error;
    });
    finish(success, describe(answer));
    return answer;
  } catch (error) {
    finish(deliveryOutcome("failed", "failed"));
    throw error;
  }
}
