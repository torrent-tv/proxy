import { AsyncLocalStorage } from "node:async_hooks";

/**
 * A container's strict reader and probe callback outlive the request that
 * constructed it. Capture the dispatched operation at each actual read.
 */
const dispatched = new AsyncLocalStorage();

export function observeDispatchedRead(request, read) {
  return request ? dispatched.run(Object.freeze(request), read) : read();
}

export function openingReadOf(sourceKey, fileIndex, lifetime) {
  const current = dispatched.getStore();
  if (!current || current.sourceKey !== sourceKey || current.fileIndex !== fileIndex ||
    (lifetime !== undefined && current.lifetime !== lifetime)) return null;
  return current;
}

export function openingStrictRead(sourceKey, fileIndex, lifetime) {
  return (start, last) => {
    const current = openingReadOf(sourceKey, fileIndex, lifetime);
    if (!current?.operation) return null;
    const { operation } = current;
    operation.range("requested", [[start, last]]);
    return accepted => {
      if (accepted) operation.accepted(start, last);
      else operation.range("missing", [[start, last]]);
    };
  };
}
