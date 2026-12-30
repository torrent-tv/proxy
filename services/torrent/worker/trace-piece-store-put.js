import { finishWrite } from "../../../utils/work-trace.js";
import { isReadableLocation } from "./download-work.js";

/** Record the torrent worker's verified-piece storage write without changing its callback API. */
const tracedStores = new WeakSet();

const writes = new WeakMap();

export function pendingPieceWrites(store) {
  const pending = writes.get(store);
  if (pending?.size) return piece => pending.get(piece)?.firstWrite === true;
}

export function tracePieceStorePut(store, trace, now = () => performance.now()) {
  const put = store?.put;
  if (!store || tracedStores.has(store) || typeof put !== "function") return false;

  store.put = function (index, bytes, callback) {
    const startedAt = now();
    const fields = { piece: index, bytes: bytes?.byteLength ?? bytes?.length ?? null, startedAt };
    const work = trace("W9", "begin", fields);
    // Keep the pending first write visible even if a typed observer joins
    // after an already-wrapped store started this call.
    let pending = writes.get(store);
    if (!pending) writes.set(store, pending = new Map());
    const putState = pending.get(index) ?? { count: 0, firstWrite: !isReadableLocation(store.locationOf?.(index)) };
    putState.count++;
    pending.set(index, putState);
    let finished = false;
    const finish = error => {
      if (finished) return;
      finished = true;
      const endedAt = now();
      if (!error) putState.firstWrite = false;
      if (--putState.count === 0) pending.delete(index);
      // The original error belongs to the caller, never either trace sink.
      trace("W9", "end", { ...fields, endedAt, durationMs: endedAt - startedAt,
        outcome: error ? "error" : "stored" });
      if (work?.job) finishWrite(work, { ...fields, outcome: error ? "error" : "stored" });
      callback?.(error);
    };

    try {
      return put.call(this, index, bytes, finish);
    } catch (error) {
      finish(error);
      throw error;
    }
  };
  tracedStores.add(store);
  return true;
}
