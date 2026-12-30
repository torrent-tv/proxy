import { openingPort, openingRead } from "../../utils/opening-owner.js";
import { IndexMemoryUnavailable } from "./container/memory-unavailable.js";
import { isStated } from "../../utils/own-words.js";

/**
 * Probes repeat only after the resource they need changes. An unexpected end of a probe says nothing of the file: it
 * answers every reader until a plan of the file is asked for or bytes of it arrive (OpenSpec `read-media-formats`,
 * "An unexpected end of a probe answers until something changes").
 */
export class ProbeRequests {
  #files = new Map();
  #ids = new Map();
  #publish;
  #failed;
  #answered;
  #next = 0;
  #listeners = new Map();
  #memoryRevision = 0;
  #openingTrace;
  #openingTraceFor;
  #observations = new WeakMap();

  /**
   * @param {object} ports
   * @param {(result: object) => unknown} ports.publish
   * @param {(request: object, error: Error) => void} ports.failed
   * @param {(file: { sourceKey: string, fileIndex: number }) => void} [ports.answered] - A probe that had ended
   *   unexpectedly has another answer: whoever was answered with that end asks again.
   */
  constructor({ publish, failed, answered, openingTrace, openingTraceFor }) {
    this.#publish = publish;
    this.#failed = failed;
    this.#answered = answered;
    this.#openingTrace = openingTrace;
    this.#openingTraceFor = openingTraceFor;
  }

  read({ sourceKey, fileIndex, statement, probe, signal, openingContext, openingRole, openingTrace, openingIsCurrent, openingEdges }) {
    const key = `${sourceKey}:${fileIndex}:${statement}`;
    let request = this.#files.get(key);
    if (!request) {
      request = { key, sourceKey, fileIndex, statement, probe, revision: 0, readRevision: -1, result: null, pending: null, ranges: [] };
      this.#files.set(key, request);
    }
    const port = openingPort(sourceKey, openingTrace ?? this.#openingTrace, this.#openingTraceFor);
    const captured = port ? { port, context: openingContext, openingRole, signal, edges: openingEdges,
      current: () => this.#files.get(key) === request && openingIsCurrent?.() !== false } : null;
    const observed = this.#observations.get(request);
    if (request.pending) {
      if (captured) {
        const shared = observed?.operation;
        if (shared?.sameStream(port)) {
          shared.cache("probe", "joined", "pending-promise");
          attachProbe(shared, captured);
        } else {
          const late = makeProbeOperation(request, captured);
          late?.cache("probe", "unknown", "unobserved", { reason: "before-opt-in" });
          late?.finish("pending", "before-opt-in");
        }
      }
      return request.pending;
    }
    if (request.result && !["needs-ranges", "needs-memory"].includes(request.result.kind)) {
      if (captured?.current() && !signal?.aborted && request.result.kind === "result") {
        const held = makeProbeOperation(request, captured);
        held?.cache("probe", "hit", "answer-returned");
        held?.finish("success");
      }
      return Promise.resolve(request.result);
    }
    if (request.result?.kind === "needs-memory" ? request.readMemoryRevision === this.#memoryRevision : request.readRevision === request.revision) {
      const waiting = makeProbeOperation(request, captured, "envelope");
      waiting?.finish("pending", request.result?.kind === "needs-memory" ? "memory-blocked" : "source-ranges-missing");
      return Promise.resolve(request.result);
    }
    return this.#start(request, captured);
  }

  subscribe(sourceKey, fileIndex, listener) {
    const key = `${sourceKey}:${fileIndex}`;
    const listeners = this.#listeners.get(key) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.#listeners.delete(key);
    };
  }

  #notify(request, result) {
    for (const listener of this.#listeners.get(`${request.sourceKey}:${request.fileIndex}`) ?? []) listener(result);
  }

  withdraw(sourceKey, fileIndex) {
    for (const [key, request] of this.#files) {
      if (request.sourceKey !== sourceKey || request.fileIndex !== fileIndex ||
        (!request.pending && ["result", "terminal"].includes(request.result?.kind))) continue;
      this.#files.delete(key);
      this.#observations.get(request)?.waiting?.finish("cancelled", "stale-result", "discard");
      request.controller?.abort();
      this.#notify(request, { kind: "cancelled" });
    }
  }

  needs(requestId, start, end) {
    const request = this.#ids.get(requestId);
    if (!request) return false;
    request.ranges.push([start, end]);
    request.controller.abort();
    return true;
  }

  /** Bind each physical held read to the exact live probe child and file. */
  observeRead({ sourceKey, fileIndex, requestId, probeTraceId, start, end }) {
    const request = this.#ids.get(requestId);
    if (!request || request.sourceKey !== sourceKey || request.fileIndex !== fileIndex ||
      this.#files.get(request.key) !== request) return null;
    const observed = this.#observations.get(request);
    if (!observed?.nonce || observed.nonce !== probeTraceId) return null;
    const { operation } = observed;
    operation.range("requested", [[start, end]]);
    return accepted => {
      if (accepted) operation.accepted(start, end);
      else operation.range("missing", [[start, end]]);
    };
  }

  bytesChanged(sourceKey, fileIndex) {
    for (const request of this.#files.values()) {
      if (request.sourceKey !== sourceKey || request.fileIndex !== fileIndex) continue;
      request.revision++;
      if (!request.pending && waitsForBytes(request.result)) {
        void this.#start(request, null, "resource-changed").catch(error => this.#failed?.(request, error));
      }
    }
  }

  /** A plan of this file is asked for: each probe of it that ended unexpectedly is started once. */
  planAsked(sourceKey, fileIndex) {
    for (const request of this.#files.values()) {
      if (request.sourceKey !== sourceKey || request.fileIndex !== fileIndex) continue;
      if (!request.pending && request.result?.cause) {
        void this.#start(request, null).catch(error => this.#failed?.(request, error));
      }
    }
  }

  memoryChanged() {
    this.#memoryRevision++;
    for (const request of this.#files.values()) {
      if (!request.pending && request.result?.kind === "needs-memory") {
        void this.#start(request, null, "memory-changed").catch(error => this.#failed?.(request, error));
      }
    }
  }

  forget(sourceKey, fileIndex) {
    for (const [key, request] of this.#files) {
      if (request.sourceKey !== sourceKey || (fileIndex !== undefined && request.fileIndex !== fileIndex)) continue;
      this.#files.delete(key);
      this.#observations.get(request)?.waiting?.finish("cancelled", "stale-result", "discard");
      request.controller?.abort();
      this.#notify(request, { kind: "cancelled", reason: "source-forgotten" });
    }
  }

  async #start(request, captured, wake) {
    const prior = this.#observations.get(request);
    if (wake) {
      prior?.waiting?.retry("wake", wake);
      captured ??= prior?.captured;
    } else prior?.waiting?.finish("superseded", "stale-result", "discard");
    const operation = makeProbeOperation(request, captured);
    const observation = operation ? { operation, captured, nonce: crypto.randomUUID(), waiting: null } : null;
    if (observation) this.#observations.set(request, observation);
    else this.#observations.delete(request);
    operation?.cache("probe", "miss", "absent");
    const requestId = `${request.key}:${++this.#next}`;
    request.readRevision = request.revision;
    request.readMemoryRevision = this.#memoryRevision;
    request.ranges = [];
    request.controller = new AbortController();
    this.#ids.set(requestId, request);
    const pending = Promise.resolve().then(async () => {
      let value;
      try {
        if (wake) {
          prior?.waiting?.retry("dispatch", wake);
          prior?.waiting?.finish("no-change", wake);
        }
        operation?.mark("start");
        value = await request.probe({ requestId, signal: request.controller.signal,
          ...(operation ? { openingOperation: operation, probeTraceId: observation.nonce } : {}) });
      } catch (error) {
        if (this.#files.get(request.key) !== request) return { kind: "cancelled", requestId };
        // Aborting a strict missing-byte read may reject the process promise.
        // Its ranges remain demand and must be published before retrying.
        if (error instanceof IndexMemoryUnavailable) {
          value = { kind: "needs-memory", bytes: error.bytes };
        } else if (request.ranges.length === 0) {
          // A statement of the file goes on as words. An unexpected error goes on as itself, for the log of the
          // reader that asked (`FfprobeContainer`), and in no words.
          value = { kind: "terminal", reason: "media-probe-failed",
            ...(isStated(error) ? { message: error.message } : { cause: error }) };
        }
      }
      if (this.#files.get(request.key) !== request) return { kind: "cancelled", requestId };
      request.result = request.ranges.length > 0
        ? { kind: "needs-ranges", ranges: [...request.ranges], requestId }
        : ["terminal", "needs-memory"].includes(value?.kind) ? { ...value, requestId } : { kind: "result", value, requestId };
      const kind = request.result.kind;
      if (kind === "needs-ranges" || kind === "needs-memory") {
        const reason = kind === "needs-ranges" ? "source-ranges-missing" : "memory-blocked";
        operation?.finish("pending", reason);
        if (observation) {
          observation.waiting = makeProbeOperation(request, captured, "envelope");
          observation.waiting?.mark("suspend", { reason });
        }
      } else if (kind === "result") operation?.finish("success");
      else operation?.finish("failed", "invalid-result");
      await this.#publish({ sourceKey: request.sourceKey, fileIndex: request.fileIndex, statement: request.statement, result: request.result });
      if (this.#files.get(request.key) === request) {
        this.#notify(request, request.result);
        if (request.result.cause) request.unexpected = true;
        else if (request.unexpected) {
          request.unexpected = false;
          this.#answered?.({ sourceKey: request.sourceKey, fileIndex: request.fileIndex });
        }
      }
      return request.result;
    }).finally(() => {
      operation?.finish(this.#files.get(request.key) !== request ? "superseded" : "failed",
        this.#files.get(request.key) !== request ? "stale-result" : "invalid-result", "discard");
      this.#ids.delete(requestId);
      request.pending = null;
      const changed = request.result?.kind === "needs-memory"
        ? this.#memoryRevision !== request.readMemoryRevision
        : waitsForBytes(request.result) && request.revision !== request.readRevision;
      if (this.#files.get(request.key) === request && changed) {
        queueMicrotask(() => {
          if (!request.pending) void this.#start(request, null,
            request.result?.kind === "needs-memory" ? "memory-changed" : "resource-changed").catch(error => this.#failed?.(request, error));
        });
      }
    });
    request.pending = pending;
    return pending;
  }
}

/** Whether bytes of the file can change what a probe answered: it lacked some, or it ended for no reason of the file. */
function waitsForBytes(result) {
  return result?.kind === "needs-ranges" || Boolean(result?.cause);
}

function makeProbeOperation(request, captured, role = captured?.openingRole) {
  if (!captured) return null;
  const statement = request.statement === "ffprobe:streams" ? "probe-streams" : "probe-packets";
  const operation = openingRead(captured.port, "X1", request, { statement, lane: "probe", ...(role ? { role } : {}) });
  attachProbe(operation, captured);
  return operation;
}

function attachProbe(operation, captured) {
  operation?.attach(captured.context, captured.signal, captured.current);
  for (const edge of captured.edges ?? []) {
    operation?.attach(edge.context, captured.signal, () => captured.current() && edge.isCurrent());
  }
}
