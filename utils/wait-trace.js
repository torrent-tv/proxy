/** Bounded, opt-in startup observations. No torrent or application imports. */
import { ACTUAL_TRACE_HEADER, createActualTrace, readActualContext, validateActualTrace } from "../contract/envelope.js";

const MAX_SOURCES = 64;
const MAX_DEMANDS = 64;
const MAX_JOBS = 128;
const SOURCE_CONTEXT_TTL_MS = 30 * 60_000;

export class SourceWaitTrace {
  constructor({ emit, now = () => performance.now(), incarnation, ownsContext = () => true }) {
    Object.assign(this, { emit, now, sources: new Map(), requests: new WeakMap(), ownsContext });
    this.actual = createActualTrace({ producer: "proxy", incarnation, now, emit });
  }

  close() {
    for (const key of this.sources.keys()) this.expire(key, "closed");
    this.actual.close();
  }

  worker(record) {
    if (validateActualTrace(record) || record.producer !== "worker") return;
    if (record.event === "stream" && record.phase === "begin") this.workerIncarnation = record.incarnation;
    if (record.event === "stream" && record.phase === "end" && this.workerIncarnation === record.incarnation) this.workerIncarnation = null;
    try {
      this.emit(record);
    } catch {
      this.actual.write("loss", { reason: "unavailable", owner: record.incarnation });
    }
  }

  workerEnded() {
    if (!this.workerIncarnation) return;
    this.actual.write("discontinuity", { reason: "worker-restart", owner: this.workerIncarnation });
    this.workerIncarnation = null;
  }

  cache(sourceKey, contexts) {
    const resource = this.current(sourceKey)?.resource;
    if (!resource) return;
    for (const { page, action } of contexts) this.actual.write("cache", { page, action, resource, cache: "hit" });
  }

  contexts(sourceKey) {
    return [...(this.current(sourceKey)?.demands.values() ?? [])].map(entry => entry.actual).filter(Boolean);
  }

  current(sourceKey) {
    const entry = this.sources.get(sourceKey);
    if (entry && this.now() - entry.seen > SOURCE_CONTEXT_TTL_MS) {
      this.expire(sourceKey, "expired");
      return null;
    }
    return entry;
  }

  expire(sourceKey, reason) {
    const entry = this.sources.get(sourceKey);
    if (entry && (entry.jobs.size || [...entry.demands.values()].some(context => context.actual))) {
      for (const context of entry.demands.values()) {
        for (const job of entry.jobs.values()) this.#edge(job, context, "detach");
        if (context.actual) this.onDetach?.(sourceKey, context.actual);
      }
      if (reason !== "closed" || entry.jobs.size) this.actual.write("loss", { reason });
    }
    this.sources.delete(sourceKey);
  }

  #actionKey(context) {
    return context.actual ? JSON.stringify([context.actual.page, context.actual.action]) : JSON.stringify([context.wait, context.attempt]);
  }

  #edge(job, context, phase) {
    if (!context.actual) return;
    const key = this.#actionKey(context);
    if (phase === "attach") {
      if (job.attached.has(key) || !this.#matchesJob(job, context)) return;
      job.attached.set(key, context);
      const { page, action, revision } = context.actual;
      this.actual.write("identity", { page, action, revision, output: job.record.resource, file: job.fileIndex });
    } else {
      if (!job.attached.has(key)) return;
      job.attached.delete(key);
    }
    const { page, action, revision } = context.actual;
    this.actual.write("dependency", { jobOwner: this.actual.incarnation, job: job.record.job, page, action, revision, phase });
  }

  #matchesJob(job, context) {
    if (context.scope?.fileIndex !== job.fileIndex) return false;
    // The encode owner already has the output, not a source-wide candidate list.
    if (this.viewerOfOutput && this.outputOf) {
      const output = this.outputOf(job.outputId);
      return !!output && this.viewerOfOutput(output, context.actual.consumer) === context.scope.viewer;
    }
    return context.scope?.viewer?.outputs?.has(job.outputId) === true || context.scope?.outputId === job.outputId;
  }

  finishJob(job, outcome) {
    this.actual.write("job", { ...job.record, phase: "end", outcome });
    for (const context of job.attached.values()) this.#edge(job, context, outcome === "success" ? "satisfy" : "detach");
  }

  pruneViewers(viewers) {
    for (const [sourceKey, entry] of this.sources) {
      for (const context of entry.demands.values()) {
        if (!context.actual) continue;
        const viewer = viewers.get(context.actual.consumer);
        if (!viewer?.isPresent() || viewer.source?.sourceKey !== sourceKey || context.scope?.viewer && context.scope.viewer !== viewer) {
          this.detach(sourceKey, context);
          this.onDetach?.(sourceKey, context.actual);
          continue;
        }
        // The owner changed selection or attached an output after request
        // capture. It can establish a file relation only for this live viewer.
        const selected = viewer.source?.selectedFileIndex ?? context.scope?.fileIndex;
        if (context.scope?.fileIndex !== null && context.scope?.fileIndex !== undefined && context.scope.fileIndex !== selected) {
          this.detach(sourceKey, context);
          this.onDetach?.(sourceKey, context.actual);
          continue;
        }
        context.scope = { ...context.scope, viewer, fileIndex: selected };
        for (const job of entry.jobs.values()) {
          this.#edge(job, context, this.#matchesJob(job, context) ? "attach" : "detach");
        }
      }
    }
  }

  detachViewer(consumer) {
    for (const [sourceKey, entry] of this.sources) {
      for (const context of entry.demands.values()) {
        if (context.actual?.consumer === consumer) {
          this.detach(sourceKey, context);
          this.onDetach?.(sourceKey, context.actual);
        }
      }
    }
  }

  detach(sourceKey, context) {
    const entry = this.current(sourceKey);
    if (!entry) return;
    const key = this.#actionKey({ actual: context.actual ?? context, wait: context.wait, attempt: context.attempt });
    const saved = entry.demands.get(key);
    if (!saved) return;
    for (const job of entry.jobs.values()) this.#edge(job, saved, "detach");
    entry.demands.delete(key);
  }

  write(context, event, fields = {}) {
    try {
      this.emit({ version: 1, clock: "proxy-main", wait: context.wait, attempt: context.attempt,
        operation: context.operation, event, at: this.now(), ...fields });
    } catch {
      if (context.actual) this.actual.write("loss", { reason: "unavailable" });
    }
  }

  process(sourceKey, process, phase, fields = {}) {
    this.source(sourceKey, "process", { ...fields, process, phase });
  }

  has(sourceKey) {
    return Boolean(this.current(sourceKey)?.demands.size);
  }

  associate(request, sourceKey, registrationViewer) {
    const context = this.requests.get(request);
    if (!context || typeof sourceKey !== "string" || !sourceKey) return false;
    if (context.actual && !this.acceptScope(request, context, sourceKey, registrationViewer)) return false;
    this.identify(context);
    this.remember(sourceKey, context);
    return true;
  }

  acceptScope(request, context, sourceKey, registrationViewer) {
    let scope;
    try { scope = this.ownsContext(request, context.actual, sourceKey, registrationViewer); } catch { scope = null; }
    if (!scope) {
      this.actual.write("loss", { reason: "invalid-context" });
      context.actual = null;
      return false;
    }
    context.scope = typeof scope === "object" ? scope : {};
    return true;
  }

  identify(context) {
    if (!context.actual || context.identified) return;
    context.identified = true;
    const { page, action, revision, consumer, generation, request } = context.actual;
    const transport = context.transport;
    this.actual.write("identity", { page, action, revision, wait: context.wait, attempt: context.attempt, consumer, generation, request,
      ...(transport ? { transport } : {}) });
  }

  remember(sourceKey, context) {
    if (typeof sourceKey !== "string" || !sourceKey) return;
    for (const key of this.sources.keys()) this.current(key);
    let entry = this.sources.get(sourceKey);
    if (!entry) {
      if (this.sources.size >= MAX_SOURCES) this.expire(this.sources.keys().next().value, "evicted");
      entry = { demands: new Map(), jobs: new Map(), finishedJobs: new Set(), outputResources: new Map(), resource: crypto.randomUUID(), seen: this.now() };
      this.sources.set(sourceKey, entry);
    }
    entry.seen = this.now();
    const key = this.#actionKey(context);
    if (context.actual) {
      for (const previous of entry.demands.values()) {
        if (previous.actual?.page === context.actual.page && previous.actual.consumer === context.actual.consumer &&
            Number(context.actual.generation) < Number(previous.actual.generation)) {
          // A crossed request from a retired generation retains its request
          // edge but never becomes demand for the replacement action.
          return;
        }
      }
      for (const [previousKey, previous] of entry.demands) {
        // A newer generation is observational only, never changes playback.
        // It may retire the old action for this same page/consumer, but does
        // not touch another viewer's demand.
        if (previousKey !== key && previous.actual?.page === context.actual.page &&
            previous.actual.consumer === context.actual.consumer &&
            Number(context.actual.generation) > Number(previous.actual.generation)) {
          this.detach(sourceKey, previous);
          this.onDetach?.(sourceKey, previous.actual);
        }
      }
    }
    if (!entry.demands.has(key)) {
      if (entry.demands.size >= MAX_DEMANDS) {
        const first = entry.demands.keys().next().value;
        const removed = entry.demands.get(first);
        for (const job of entry.jobs.values()) this.#edge(job, removed, "detach");
        entry.demands.delete(first);
        if (removed.actual) {
          this.onDetach?.(sourceKey, removed.actual);
          this.actual.write("loss", { reason: "evicted" });
        }
      }
      if (context.actual) {
        const { page, action, revision } = context.actual;
        this.actual.write("identity", { page, action, revision, source: entry.resource,
          ...(Number.isSafeInteger(context.scope?.fileIndex) ? { file: context.scope.fileIndex } : {}) });
        for (const job of entry.jobs.values()) this.#edge(job, context, "attach");
      }
    }
    const previous = entry.demands.get(key);
    const saved = { ...context, seen: this.now() };
    if (previous?.scope?.fileIndex !== saved.scope?.fileIndex && saved.actual && Number.isSafeInteger(saved.scope?.fileIndex)) {
      const { page, action, revision } = saved.actual;
      this.actual.write("identity", { page, action, revision, file: saved.scope.fileIndex });
    }
    for (const job of entry.jobs.values()) {
      if (saved.actual && this.#matchesJob(job, saved)) this.#edge(job, saved, "attach");
      else this.#edge(job, saved, "detach");
    }
    entry.demands.set(key, saved);
  }

  source(sourceKey, event, fields = {}) {
    const entry = this.current(sourceKey);
    if (!entry) return;
    for (const context of entry.demands.values()) {
      this.write({ ...context, operation: null }, event, { sourceKey, ...fields });
    }
    // A run token belongs to the encode owner. Observe it, never allocate a run
    // in response to another viewer or to a repeated observation.
    if (event !== "process" || fields.runToken === undefined || !["begin", "end"].includes(fields.phase)) return;
    const id = JSON.stringify([fields.process, fields.runToken]);
    const active = [...entry.demands.values()].some(context => context.actual);
    let job = entry.jobs.get(id);
    if (entry.finishedJobs.has(id)) return;
    if (fields.phase === "begin" && !job && active) {
      if (entry.jobs.size >= MAX_JOBS) {
        this.actual.write("loss", { reason: "capacity" });
        return;
      }
      const outputId = fields.outputId ?? fields.output;
      const fileIndex = fields.fileIndex;
      if (typeof outputId !== "string" || !Number.isSafeInteger(fileIndex) || fileIndex < 0) {
        this.actual.write("loss", { reason: "missing-identity" });
        return;
      }
      if (!entry.outputResources.has(outputId)) {
        if (entry.outputResources.size >= MAX_JOBS) {
          this.actual.write("loss", { reason: "capacity" });
          return;
        }
        entry.outputResources.set(outputId, crypto.randomUUID());
      }
      job = {
        record: { job: crypto.randomUUID(), process: fields.process, resource: entry.outputResources.get(outputId) },
        outputId, fileIndex, attached: new Map()
      };
      entry.jobs.set(id, job);
      this.actual.write("job", { ...job.record, phase: "start" });
      for (const context of entry.demands.values()) this.#edge(job, context, "attach");
    } else if (fields.phase === "end" && job) {
      const outcome = ["success", "ready", "piece-closed"].includes(fields.outcome) ? "success" :
        ["stopped", "gone", "cancelled", "ignored"].includes(fields.outcome) ? "cancelled" :
          fields.outcome === "timeout" ? "timeout" : "failed";
      this.finishJob(job, outcome);
      entry.jobs.delete(id);
      if (entry.finishedJobs.size >= MAX_JOBS) {
        // Dropping old terminal identity can make a later duplicate ambiguous.
        this.actual.write("loss", { reason: "evicted" });
        entry.finishedJobs.delete(entry.finishedJobs.values().next().value);
      }
      entry.finishedJobs.add(id);
    } else if (fields.phase === "end" && active) {
      this.actual.write("loss", { reason: "late-attach" });
    }
  }

  install(app) {
    app.addHook("onRequest", async (req, reply) => {
      const wait = req.headers["x-ttv-wait-trace"];
      const operation = req.headers["x-ttv-wait-operation"];
      const statedProcess = req.headers["x-ttv-wait-process"];
      const attempt = Number(req.headers["x-ttv-wait-attempt"]);
      if (typeof wait !== "string" || !/^[a-zA-Z0-9.-]{1,80}$/.test(wait) ||
        typeof operation !== "string" || !/^b[0-9]{1,12}$/.test(operation) ||
        !Number.isSafeInteger(attempt) || attempt < 0) return;
      const supplied = req.headers[ACTUAL_TRACE_HEADER];
      const actual = readActualContext(supplied);
      if (supplied !== undefined && !actual) this.actual.write("loss", { reason: "invalid-context" });
      const transport = req.headers["x-ttv-forwarded-request-id"];
      const context = { wait, attempt, operation, startedAt: this.now(), actual,
        transport: typeof transport === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(transport) ? transport : undefined };
      this.requests.set(req, context);
      const endpointProcess = processForRequest(req.url);
      const process = endpointProcess ?? (typeof statedProcess === "string" &&
        /^[A-Z][0-9]+(?:\.(?:[0-9]+[a-z]?|[va]))?$/.test(statedProcess) ? statedProcess : null);
      this.write(context, "http-start", { process, phase: "begin", method: req.method,
        path: supplied === undefined ? req.url.split("?")[0] : undefined,
        requestId: supplied === undefined ? req.headers["x-ttv-forwarded-request-id"] ?? req.id : context.transport });
      let finished = false;
      const end = outcome => {
        if (finished) return;
        finished = true;
        if (outcome === "closed" && context.actual) {
          for (const [sourceKey, entry] of this.sources) {
            if (entry.demands.get(this.#actionKey(context))?.actual?.request === context.actual.request) {
              this.detach(sourceKey, context);
              this.onDetach?.(sourceKey, context.actual);
            }
          }
        }
        this.write(context, "http-end", { process, phase: "end", outcome, status: reply.statusCode,
          startedAt: context.startedAt, endedAt: this.now(), duration: this.now() - context.startedAt });
      };
      reply.raw.once("finish", () => end("finished"));
      reply.raw.once("close", () => end(reply.raw.writableFinished ? "finished" : "closed"));
    });
    app.addHook("preHandler", async req => {
      const context = this.requests.get(req);
      if (!context) return;
      const match = /^\/api\/sources\/([^/?]+)/.exec(req.url);
      let pathSource = null;
      if (match) {
        try { pathSource = decodeURIComponent(match[1]); } catch { /* The route handles malformed paths. */ }
      }
      const sourceKey = req.body?.sourceKey ?? req.query?.sourceKey ?? pathSource;
      const registration = req.method === "POST" && req.url.split("?")[0] === "/api/sources";
      if (context.actual && (registration || req.method === "POST" && req.url.split("?")[0] === "/api/playback-plan")) return; // route establishes the viewer before deferred upsert
      if (context.actual && !this.acceptScope(req, context, sourceKey)) return;
      this.identify(context);
      if (context.actual && req.query?.frameAction === context.actual.action &&
          String(req.query.frameRevision) === String(context.actual.revision)) {
        const { page, action, revision } = context.actual;
        this.actual.write("identity", { page, action, revision, frameScope: context.actual.request });
      }
      this.remember(context.scope?.sourceKey ?? sourceKey, context);
      this.write(context, "http-handler", { sourceKey });
    });
    app.addHook("preSerialization", async (req, _reply, payload) => {
      const context = this.requests.get(req);
      if (context) {
        // Payload sourceKeys do not establish actual ownership; registration
        // associates after checking the captured viewer. Never rebind in serialization.
        if (!context.actual) this.remember(payload?.sourceKey, context);
        this.write(context, "http-serialize");
      }
      return payload;
    });
    app.addHook("onClose", () => this.close());
    app.addHook("onSend", async (req, _reply, payload) => {
      const context = this.requests.get(req);
      if (context) this.write(context, "http-send");
      return payload;
    });
  }
}

/** What an output's address ends with: its playlist, its initialisation segment or a segment. */
const OUTPUT_ENDING = /(?:\.m3u8|init|\.mp4|\.m4s|\.ts)(?=\?|$)/;

function processForRequest(path) {
  if (/^\/api\/transcode-sessions\/[^/?]+\/progress(?:\?|$)/.test(path)) return "P14";
  if (path.startsWith("/api/transcode-sessions")) return "P6.v";
  if (path.startsWith("/api/playback-plan")) return "P3";
  // Each line, its break kept, is searched once from its first `/transcode/`; one expression over the whole address
  // starts again at every `/transcode/`.
  const output = path.split(/(?<=[\n\r\u2028\u2029])/).some((line) => {
    const at = line.indexOf("/transcode/");
    return at >= 0 && OUTPUT_ENDING.test(line.slice(at + "/transcode/".length));
  });
  if (output) return "P12";
  return null;
}
