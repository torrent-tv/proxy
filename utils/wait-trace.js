/** Bounded, opt-in startup observations. No torrent or application imports. */
import { ACTUAL_TRACE_HEADER, createActualTrace, OPENING_GENERATION_HEADER, readActualContext, readCaptureCheckpointRequest, readCaptureCheckpointRef, readCaptureCheckpointReceipt, readOpeningContext, readOpeningGeneration, readTraceClock, validateActualTrace } from "../contract/envelope.js";
import { actualTraceRecordKey, PLAN_INTAKE_REJECTION } from "../contract/actual-trace.js";

import { startWork } from "./work-trace.js";
import { bindDeliveryRequest, deliveryForwarding, deliveryOutcome, deliveryReplica, deliveryStatus } from "./delivery-observation.js";

const MAX_SOURCES = 64;
const MAX_DEMANDS = 64;
const MAX_JOBS = 128;
const CHECKPOINT_BACKSTOP_MS = 5000;
const SOURCE_CONTEXT_TTL_MS = 30 * 60_000;
const requestOpenings = new WeakMap();
const registrations = new WeakMap();
const rejectedIntakes = new WeakMap();
const clockRequests = new WeakMap();

// Fastify normally folds duplicate fields, but a joined or retained value is
// not an independently supplied opening generation.
function singleHeader(req, name) {
  const value = req.headers[name];
  if (typeof value !== "string") return null;
  const raw = req.raw?.rawHeaders;
  let count = 0;
  for (let i = 0; i < (raw?.length ?? 0); i += 2) {
    if (raw[i].toLowerCase() === name && ++count > 1) return null;
  }
  return value;
}

function legacyRequest(headers) {
  const wait = headers["x-ttv-wait-trace"];
  const operation = headers["x-ttv-wait-operation"];
  const attempt = Number(headers["x-ttv-wait-attempt"]);
  return typeof wait === "string" && /^[a-zA-Z0-9.-]{1,80}$/.test(wait) &&
    typeof operation === "string" && /^b[0-9]{1,12}$/.test(operation) &&
    Number.isSafeInteger(attempt) && attempt >= 0 ? { wait, attempt, operation } : null;
}

/** Attach the accepted request's native clock and publish its captured route boundaries once. */
export function traceSnapshotTransport(req, timing) {
  const binding = clockRequests.get(req);
  if (!binding) return timing;
  clockRequests.delete(req);
  const { identity, stream } = binding;
  const { clockEpoch, requestReceivedAtProxyMs, responsePreparedAtProxyMs } = timing;
  if (String(clockEpoch) !== identity.epoch || !Number.isFinite(requestReceivedAtProxyMs) || requestReceivedAtProxyMs < 0 ||
      !Number.isFinite(responsePreparedAtProxyMs) || responsePreparedAtProxyMs < requestReceivedAtProxyMs) return timing;
  stream.write("clock-witness", { ...identity, phase: "accept", boundaryAt: requestReceivedAtProxyMs });
  stream.write("clock-witness", { ...identity, phase: "prepare", boundaryAt: responsePreparedAtProxyMs });
  return { ...timing, traceClock: identity };
}

export function openingForRequest(req) {
  const opening = requestOpenings.get(req);
  return opening?.isCurrent() ? opening : null;
}

export function openingScope({ request, ...scope }) {
  return { scope, request };
}

export function openingScopeKey({ page, action, revision, consumer, generation, request }) {
  return JSON.stringify([page, action, revision, consumer, generation, request]);
}

/** Begin at the actual upsert call; attach no action before registration validates it. */
export function beginOpeningRegistration(req, source) {
  const registration = registrations.get(req);
  if (!registration || registration.started) return null;
  registration.started = true;
  const { stream, op, resource } = registration;
  const fields = { row: "A4", op, resource };
  stream.write("opening-op", { ...fields, phase: "start" });
  const bytes = Buffer.byteLength(source);
  stream.write("opening-work", { ...fields, provenance: "measured", unit: "bytes", total: bytes, done: bytes, remaining: 0 });
  return outcome => stream.write("opening-op", { ...fields, phase: "end", outcome });
}

function checkpointRequestOf(record) {
  const { capture, checkpoint, page, phase, scope } = record;
  return readCaptureCheckpointRequest({ capture, checkpoint, page, phase, ...(scope ? { scope } : {}) });
}

export class SourceWaitTrace {
  #pendingCheckpoint;
  #checkpointClosed = false;
  #observedWorker;
  #checkpointGeneration = 0;
  #checkpointState = "unobserved";
  #checkpointDemands = new WeakMap();

  constructor({ emit, now = () => performance.now(), incarnation, ownsContext = () => true, captureWorkerCheckpoint }) {
    Object.assign(this, { emit, now, sources: new Map(), requests: new WeakMap(), ownsContext });
    this.captureWorkerCheckpoint = captureWorkerCheckpoint;
    this.actual = createActualTrace({ producer: "proxy", incarnation, now, emit });
    this.openingTrace = Object.freeze({ stream: this.actual, now, deliveryForwarding: deliveryForwarding(), deliveryReplica: deliveryReplica() });
  }

  close() {
    this.#checkpointClosed = true;
    this.#checkpointGeneration++;
    this.#checkpointState = "closed";
    this.#pendingCheckpoint?.finish();
    for (const key of this.sources.keys()) this.expire(key, "closed");
    this.actual.close();
  }

  checkpointLifecycle() {
    return Object.freeze({ proxyOwner: this.actual.incarnation, generation: this.#checkpointGeneration,
      state: this.#checkpointState, workerOwner: this.#observedWorker ?? null });
  }

  checkpointDemandOf(page, scope) {
    if (!scope || Object.keys(scope).length !== 6) return;
    const { action, revision, consumer, generation, seekId, request } = scope;
    if (!readActualContext({ page, action, revision, consumer, seekId, request }) ||
        !readOpeningContext({ page, action, revision, consumer, generation, request })) return;
    const find = () => {
      let found;
      for (const [sourceKey, entry] of this.sources) {
        if (this.now() - entry.seen > SOURCE_CONTEXT_TTL_MS) continue;
        for (const [key, demand] of entry.demands) {
          const witness = this.#checkpointDemands.get(demand);
          if (!witness || !witness() || demand.actual?.page !== page || entry.demands.get(key) !== demand ||
              actualTraceRecordKey({ ...demand.opening, seekId: demand.actual.seekId }) !==
              actualTraceRecordKey({ page, ...scope })) continue;
          if (found) return;
          found = { sourceKey, entry, key, demand };
        }
      }
      return found;
    };
    const exact = find();
    if (exact) return () => {
      const current = find();
      return !!current && current.entry === exact.entry && current.demand === exact.demand && current.key === exact.key;
    };
  }

  // The actual worker observation and the actual correlated command answer
  // are independent facts. Neither alone authorizes a proxy checkpoint.
  captureCheckpoint(input, { isCurrent, signal } = {}) {
    const request = readCaptureCheckpointRequest(input);
    const current = () => {
      try { return !this.#checkpointClosed && !signal?.aborted && isCurrent?.() === true; } catch { return false; }
    };
    if (!request || this.#pendingCheckpoint || !current() || !this.captureWorkerCheckpoint) return Promise.resolve();
    return new Promise(resolve => {
      const abort = new AbortController();
      const token = { request, current, owner: this.#observedWorker, event: null, reply: null, finish: receipt => {
        if (this.#pendingCheckpoint !== token) return;
        this.#pendingCheckpoint = undefined;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        abort.abort();
        resolve(receipt);
      } };
      const cancel = () => token.finish();
      const timer = setTimeout(cancel, CHECKPOINT_BACKSTOP_MS);
      this.#pendingCheckpoint = token;
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        Promise.resolve(this.captureWorkerCheckpoint(request, { signal: abort.signal })).then(record => {
          if (this.#pendingCheckpoint !== token) return;
          if (validateActualTrace(record) || record.producer !== "worker" || record.event !== "capture-checkpoint" ||
              actualTraceRecordKey(checkpointRequestOf(record)) !== actualTraceRecordKey(request)) return token.finish();
          if (token.owner && token.owner !== record.incarnation) return token.finish();
          token.reply = structuredClone(record);
          this.#completeCheckpoint(token);
        }, cancel);
      } catch { cancel(); }
    });
  }

  #completeCheckpoint(token) {
    if (!token.current()) return token.finish();
    if (!token.event || !token.reply) return;
    const worker = readCaptureCheckpointRef({ owner: token.event.incarnation, sequence: token.event.sequence, epoch: token.event.epoch });
    if (!token.owner || token.owner !== this.workerIncarnation || token.owner !== worker?.owner ||
        actualTraceRecordKey(token.event) !== actualTraceRecordKey(token.reply)) return token.finish();
    const marker = this.actual.checkpoint({ ...token.request, epoch: String(performance.timeOrigin), worker });
    if (!marker || !token.current() || this.#pendingCheckpoint !== token) return token.finish();
    const proxy = readCaptureCheckpointRef({ owner: marker.incarnation, sequence: marker.sequence, epoch: marker.epoch });
    token.finish(readCaptureCheckpointReceipt({ ...token.request, worker, proxy }) ?? undefined);
  }

  worker(record) {
    if (this.#checkpointClosed || validateActualTrace(record) || record.producer !== "worker") return;
    const pending = this.#pendingCheckpoint;
    if (record.event === "stream" && record.phase === "begin") {
      if (pending?.owner) pending.finish();
      this.#checkpointGeneration++;
      this.#checkpointState = "invalid";
      this.#observedWorker = undefined;
      this.workerIncarnation = record.incarnation;
    }
    if (record.event === "stream" && record.phase === "end" && this.workerIncarnation === record.incarnation) {
      pending?.finish();
      this.#checkpointGeneration++;
      this.#checkpointState = "invalid";
      this.#observedWorker = undefined;
      this.workerIncarnation = null;
    }
    if (record.event === "discontinuity" && (record.owner === this.workerIncarnation || record.incarnation === this.workerIncarnation && record.owner === undefined)) {
      pending?.finish();
      this.#checkpointGeneration++;
      this.#checkpointState = "invalid";
      this.#observedWorker = undefined;
    }
    const candidate = pending && record.event === "capture-checkpoint" && record.capture === pending.request.capture && record.checkpoint === pending.request.checkpoint;
    try {
      this.emit(record);
    } catch {
      if (candidate || record.event === "stream" && record.phase === "begin") pending?.finish();
      this.actual.write("loss", { reason: "unavailable", owner: record.incarnation });
      return;
    }
    if (record.event === "stream" && record.phase === "begin" && !this.#checkpointClosed) {
      this.#observedWorker = record.incarnation;
      this.#checkpointState = "active";
    }
    if (this.#pendingCheckpoint !== pending || !pending) return;
    if (record.event === "stream" && record.phase === "begin" && !pending.owner) pending.owner = record.incarnation;
    if (!candidate) return;
    if (pending.event || !pending.owner || pending.owner !== record.incarnation ||
        actualTraceRecordKey(checkpointRequestOf(record)) !== actualTraceRecordKey(pending.request)) return pending.finish();
    pending.event = structuredClone(record);
    this.#completeCheckpoint(pending);
  }

  workerEnded() {
    this.#checkpointGeneration++;
    if (!this.#checkpointClosed) this.#checkpointState = "invalid";
    this.#pendingCheckpoint?.finish();
    this.#observedWorker = undefined;
    if (!this.workerIncarnation) return;
    this.actual.write("discontinuity", { reason: "worker-restart", owner: this.workerIncarnation });
    this.workerIncarnation = null;
  }

  cache(sourceKey, contexts) {
    const resource = this.current(sourceKey)?.resource;
    if (!resource) return;
    const actions = new Map(contexts.map(context => [this.#actionKey({ actual: context }), context]));
    for (const { page, action } of actions.values()) this.actual.write("cache", { page, action, resource, cache: "hit" });
  }

  contexts(sourceKey) {
    const actions = new Map();
    for (const context of this.current(sourceKey)?.demands.values() ?? []) {
      if (context.actual) actions.set(this.#actionKey(context), context.actual);
    }
    return [...actions.values()];
  }

  subtitleObservation({ sourceKey, fileIndex, ownerId, trackIndex }) {
    const entry = this.current(sourceKey);
    let match;
    for (const [key, demand] of entry?.demands ?? []) {
      const viewer = demand.scope?.viewer;
      const selection = viewer?.subtitle;
      if (!demand.opening || viewer?.id !== ownerId || !viewer.isPresent() || selection?.sourceKey !== sourceKey ||
          selection.fileIndex !== fileIndex || selection.trackIndex !== trackIndex ||
          (viewer.seek?.id ?? null) !== demand.actual.seekId) continue;
      match = { key, demand, viewer, selection };
    }
    if (!match) return null;
    const { key, demand, viewer, selection } = match;
    return { openingTrace: this.openingTrace, openingContext: demand.opening, seekId: demand.actual.seekId, selection,
      isDemandCurrent: () => this.current(sourceKey) === entry && entry.demands.has(key) &&
        viewer.isPresent() && viewer.subtitle === selection && (viewer.seek?.id ?? null) === demand.actual.seekId };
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
        if (context.actual) this.onDetach?.(sourceKey, context.actual, context.opening);
      }
      if (reason !== "closed" || entry.jobs.size) this.actual.write("loss", { reason });
    }
    this.sources.delete(sourceKey);
  }

  #actionKey(context) {
    return context.actual ? JSON.stringify([context.actual.page, context.actual.action]) : JSON.stringify([context.wait, context.attempt]);
  }

  #demandKey(context) {
    return context.opening ? openingScopeKey(context.opening) : this.#actionKey(context);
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
      return !!output && (!job.outputLifetime || job.outputLifetime.deref() === output) &&
        this.viewerOfOutput(output, context.actual.consumer) === context.scope.viewer;
    }
    return context.scope?.viewer?.outputs?.has(job.outputId) === true || context.scope?.outputId === job.outputId;
  }

  finishJob(job, outcome) {
    this.actual.write("job", { ...job.record, phase: "end", outcome });
    for (const context of job.attached.values()) this.#edge(job, context,
      outcome === "success" && this.#matchesJob(job, context) ? "satisfy" : "detach");
  }

  pruneViewers(viewers) {
    for (const [sourceKey, entry] of this.sources) {
      for (const context of entry.demands.values()) {
        if (!context.actual) continue;
        // An adopted seek is told from here: a failure of the trace must not fail the adoption.
        try {
          this.#prune(sourceKey, entry, context, viewers);
        } catch {
          this.actual.write("loss", { reason: "unavailable" });
        }
      }
    }
  }

  #prune(sourceKey, entry, context, viewers) {
    const captured = this.#checkpointDemands.get(context);
    if (captured && !captured()) this.#checkpointDemands.delete(context);
    const viewer = viewers.get(context.actual.consumer);
    const isLeftSeek = context.actual.seekId !== null && viewer?.seek && context.actual.seekId !== viewer.seek.id;
    if (!viewer?.isPresent() || viewer.source?.sourceKey !== sourceKey || context.scope?.viewer && context.scope.viewer !== viewer ||
        isLeftSeek) {
      this.detach(sourceKey, context);
      return;
    }
    // The owner changed selection or attached an output after request
    // capture. It can establish a file relation only for this live viewer.
    const selected = viewer.source?.selectedFileIndex ?? context.scope?.fileIndex;
    if (context.scope?.fileIndex !== null && context.scope?.fileIndex !== undefined && context.scope.fileIndex !== selected) {
      this.detach(sourceKey, context);
      return;
    }
    context.scope = { ...context.scope, viewer, fileIndex: selected };
    for (const job of entry.jobs.values()) {
      this.#edge(job, context, this.#matchesJob(job, context) ? "attach" : "detach");
    }
  }

  detachViewer(consumer) {
    for (const [sourceKey, entry] of this.sources) {
      for (const context of entry.demands.values()) {
        if (context.actual?.consumer === consumer) {
          this.detach(sourceKey, context);
        }
      }
    }
  }

  detach(sourceKey, context) {
    const entry = this.current(sourceKey);
    if (!entry) return;
    const key = this.#demandKey(context.actual || !context.page ? context :
      { actual: context, opening: readOpeningContext(context) });
    const saved = entry.demands.get(key);
    if (!saved) return;
    entry.demands.delete(key);
    this.#detachEdges(sourceKey, entry, saved);
  }

  #detachEdges(sourceKey, entry, saved) {
    const action = this.#actionKey(saved);
    const others = [...entry.demands.values()].filter(candidate => this.#actionKey(candidate) === action);
    // The earlier worker and encode traces are action-scoped.
    for (const job of entry.jobs.values()) {
      if (!others.some(candidate => this.#matchesJob(job, candidate))) this.#edge(job, saved, "detach");
    }
    const legacy = others.length ? null : saved.actual;
    if (legacy || saved.opening) this.onDetach?.(sourceKey, legacy, saved.opening);
  }

  write(context, event, fields = {}) {
    if (context.wait === undefined) return;
    try {
      this.emit({ version: 1, clock: "proxy-main", wait: context.wait, attempt: context.attempt,
        operation: context.operation, event, at: this.now(), ...fields });
    } catch {
      if (context.actual) this.actual.write("loss", { reason: "unavailable" });
    }
  }

  process(sourceKey, process, phase, fields = {}) {
    return this.source(sourceKey, "process", { ...fields, process, phase });
  }

  has(sourceKey) {
    return Boolean(this.current(sourceKey)?.demands.size);
  }

  hasLegacy(sourceKey) {
    return [...(this.current(sourceKey)?.demands.values() ?? [])].some(context => context.legacyOnly ?? !context.actual);
  }

  hasOpening(sourceKey) {
    const entry = this.sources.get(sourceKey);
    if (!entry) return false;
    for (const context of entry.demands.values()) {
      if (context.opening && (context.scope?.viewer?.seek?.id ?? null) === context.actual.seekId) {
        return this.current(sourceKey) === entry;
      }
    }
    return false;
  }

  associate(request, sourceKey, registrationViewer) {
    const context = this.requests.get(request);
    if (!context || typeof sourceKey !== "string" || !sourceKey) return false;
    if (context.actual && !this.acceptScope(request, context, sourceKey, registrationViewer)) return false;
    this.identify(context);
    this.remember(sourceKey, context);
    this.acceptOpening(request, context, sourceKey);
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
    const native = this.openingTrace.deliveryForwarding.of(request, context.transport);
    if (context.openingGeneration !== undefined && context.scope.viewer && !context.closed &&
        request.routeOptions?.url !== "/api/client-logs" &&
        (context.scope.viewer.seek?.id ?? null) === context.actual.seekId && (!context.transport || native)) {
      if (!context.delivery) {
        context.delivery = bindDeliveryRequest(request, this.openingTrace, context.actual, context.openingGeneration, native);
        if (context.delivery) {
          context.markHttp = context.delivery.operation("HTTP", native?.kind ?? "direct-http");
          context.markHttp("begin", { startedAt: context.startedAt });
        }
      }
    }
    if (context.wait === undefined && context.delivery && request.method === "GET" &&
        processForRequest(request.url, request.method) === "P12") {
      // This ordinary response has its own typed delivery scope; it is not
      // opening demand that must survive the response for later source work.
      context.deliveryOnly = true;
      return true;
    }
    if (context.openingGeneration === undefined || !context.scope.viewer || context.closed || rejectedIntakes.has(request)) return true;
    // The generation belongs only to the same accepted request, and the seek
    // remains the separately verified viewer-intent owner.
    const viewer = context.scope.viewer;
    const seek = viewer.seek?.id ?? null;
    const { page, action, revision, consumer, seekId, request: locator } = context.actual;
    if (!context.opening && seek === seekId) {
      context.opening = Object.freeze({ page, action, revision, consumer, generation: context.openingGeneration, request: locator });
    } else if (!context.opening && seek === null && seekId !== null && sourceKey && sourceKey === viewer.source?.sourceKey && context.transport &&
        (request.ip === "127.0.0.1" || request.ip === "::ffff:127.0.0.1") &&
        singleHeader(request, "x-ttv-forwarded-request-id") === context.transport) {
      const row = preAdoptionRow(request, consumer);
      if (!row) return true;
      // The attempted locator is not a source demand. A seek adopted while
      // the ordinary reply is held cannot change this intake observation.
      const rejection = Object.freeze({ row, request: locator, link: String(locator),
        scope: Object.freeze({ page, action, revision, consumer, generation: context.openingGeneration }),
        reason: PLAN_INTAKE_REJECTION });
      rejectedIntakes.set(request, rejection);
      this.actual.write("opening-witness", { ...rejection, phase: "reject" });
    }
    return true;
  }

  acceptOpening(req, context, sourceKey) {
    const openingContext = context.opening;
    if (!openingContext || context.closed || typeof sourceKey !== "string" || requestOpenings.has(req)) return;
    const { seekId } = context.actual;
    const { viewer, fileIndex } = context.scope;
    const key = this.#demandKey(context);
    const entry = this.current(sourceKey);
    if (!entry || entry.demands.get(key)?.opening !== openingContext) return;
    const registration = registrations.get(req);
    const resource = registration?.resource ?? entry.resource;
    // A normally answered lookup can still witness a live opening's later
    // map work. The exact demand, unlike the request, survives that response.
    const isDemandCurrent = () => this.sources.get(sourceKey) === entry &&
      entry.demands.get(key)?.opening === openingContext && viewer.isPresent() &&
      viewer.source?.sourceKey === sourceKey && (viewer.seek?.id ?? null) === seekId &&
      (fileIndex == null || viewer.source.selectedFileIndex === fileIndex);
    const admitted = entry.demands.get(key);
    const selected = viewer.source;
    const seek = viewer.seek;
    const outputId = admitted.scope.outputId;
    const output = outputId == null ? undefined : this.outputOf?.(outputId);
    if (Number.isSafeInteger(fileIndex) && fileIndex >= 0 && selected?.selectedFileIndex === fileIndex &&
        context.scope.sourceKey === sourceKey && context.openingGeneration === openingContext.generation &&
        context.actual.page === openingContext.page && context.actual.action === openingContext.action &&
        context.actual.revision === openingContext.revision && context.actual.consumer === openingContext.consumer &&
        context.actual.request === openingContext.request) {
      this.#checkpointDemands.set(admitted, () => isDemandCurrent() && viewer.source === selected && viewer.seek === seek &&
        (outputId == null || output !== undefined && this.outputOf?.(outputId) === output &&
          this.viewerOfOutput?.(output, context.actual.consumer) === viewer));
    }
    const opening = Object.freeze({ openingTrace: this.openingTrace, openingContext, resource, seekId,
      isCurrent: () => !context.closed && isDemandCurrent(), isDemandCurrent });
    requestOpenings.set(req, opening);
    this.openingWitness(req, "accept");
  }

  openingWitness(req, phase) {
    const opening = openingForRequest(req);
    if (!opening) return;
    const registration = registrations.get(req);
    const row = registration ? "A4" : openingRequestRow(req.method, req.url);
    if (row) this.actual.write("opening-witness", { row, link: String(opening.openingContext.request), phase,
      ...openingScope(opening.openingContext), resource: opening.resource, ...(registration ? { op: registration.op } : {}) });
  }

  identify(context) {
    if (!context.actual || context.identified) return;
    context.identified = true;
    const { page, action, revision, consumer, seekId, request } = context.actual;
    const transport = context.transport;
    this.actual.write("identity", { page, action, revision,
      ...(context.wait === undefined ? {} : { wait: context.wait, attempt: context.attempt }),
      consumer, seekId, request, ...(transport ? { transport } : {}) });
  }

  remember(sourceKey, context) {
    if (context.deliveryOnly || typeof sourceKey !== "string" || !sourceKey || (!context.actual && context.wait === undefined)) return;
    // A request of another seek than the adopted one keeps its identity record and is no demand.
    const adopted = context.scope?.viewer?.seek?.id;
    if (context.actual && adopted && context.actual.seekId !== adopted) return;
    for (const key of this.sources.keys()) this.current(key);
    let entry = this.sources.get(sourceKey);
    if (!entry) {
      if (this.sources.size >= MAX_SOURCES) this.expire(this.sources.keys().next().value, "evicted");
      entry = { demands: new Map(), jobs: new Map(), finishedJobs: new Set(),
        outputResources: new Map(), outputSessions: new WeakMap(), outputCount: 0, resource: crypto.randomUUID(), seen: this.now() };
      this.sources.set(sourceKey, entry);
    }
    entry.seen = this.now();
    const key = this.#demandKey(context);
    if (context.actual) {
      const sameViewer = previous => previous.actual?.page === context.actual.page &&
        previous.actual.consumer === context.actual.consumer;
      if (context.opening && [...entry.demands.values()].some(previous => sameViewer(previous) &&
          previous.actual.seekId === context.actual.seekId && olderOpening(context.opening, previous.opening))) return;
      for (const [previousKey, previous] of entry.demands) {
        // The adopted seek owns the existing trace. Opening generation only orders typed diagnostics.
        if (previousKey !== key && sameViewer(previous) && (adopted && previous.actual.seekId !== adopted ||
            previous.actual.seekId === context.actual.seekId && olderOpening(previous.opening, context.opening))) {
          this.detach(sourceKey, previous);
        }
      }
    }
    if (!entry.demands.has(key)) {
      if (entry.demands.size >= MAX_DEMANDS) {
        const first = entry.demands.keys().next().value;
        const removed = entry.demands.get(first);
        entry.demands.delete(first);
        this.#detachEdges(sourceKey, entry, removed);
        if (removed.actual) this.actual.write("loss", { reason: "evicted" });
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
    if (saved.actual) entry.observed = true;
  }

  #output(entry, id, session = this.outputOf?.(id), create = true) {
    const owners = session ? entry.outputSessions : entry.outputResources;
    const owner = session ?? id;
    if (!owners.has(owner)) {
      if (!create) return;
      // The alias budget belongs to the source lifetime. The object keys
      // themselves are weak; retiring an output cannot retain its media.
      if (entry.outputCount >= MAX_JOBS) {
        this.actual.write("loss", { reason: "capacity" });
        return;
      }
      entry.outputCount++;
      owners.set(owner, crypto.randomUUID());
    }
    return owners.get(owner);
  }

  /** A consumer/output purpose is not an extra priority-map application. Its
   * opaque identity stays the same while the exact browser action stands. */
  #mapPurpose(entry, fields) {
    const { fileIndex, viewerFileIndex = fileIndex, outputId, consumerId, seekId } = fields;
    const matching = [...entry.demands.values()].filter(context => context.actual?.consumer === consumerId &&
      (seekId === undefined || context.actual.seekId === seekId) &&
      this.#matchesJob({ outputId, fileIndex: viewerFileIndex }, context));
    const actions = new Map(matching.map(context => [this.#actionKey(context), context.actual]));
    const key = JSON.stringify([fileIndex, outputId, consumerId, seekId,
      [...actions.values()].map(({ page, action, revision }) => JSON.stringify([page, action, revision])).sort()]);
    entry.mapPurposes ??= new Map();
    if (entry.mapPurposes.has(key)) return entry.mapPurposes.get(key);
    if (entry.mapPurposes.size >= MAX_JOBS) {
      this.actual.write("loss", { reason: "capacity" });
      entry.mapPurposes.delete(entry.mapPurposes.keys().next().value);
    }
    const work = startWork(this.actual, this.now, entry.resource, "W7", "priority-map-purpose");
    const output = this.#output(entry, outputId);
    if (output) work.link("output", output);
    work.link("file", fileIndex);
    for (const context of actions.values()) work.attach(context);
    work.end();
    const purpose = { job: work.job, owner: work.owner };
    entry.mapPurposes.set(key, purpose);
    return purpose;
  }

  #work(entry, fields) {
    const { process = fields.boundary, resource, fileIndex, outputId, consumerId, shared } = fields;
    if (![...entry.demands.values()].some(context => context.actual)) return;
    const follow = outputId && !consumerId && !shared && !["P7.v", "P7.a", "W7"].includes(process);
    if (follow && entry.jobs.size >= MAX_JOBS) {
      this.actual.write("loss", { reason: "capacity" });
      return;
    }
    const work = shared ?? startWork(this.actual, this.now, entry.resource, process, resource);
    if (shared) work.link("source", entry.resource);
    work.bindOutput = id => {
      if (!id) return;
      const alias = this.#output(entry, id);
      if (alias) {
        work.output = alias;
        work.link("output", alias);
      }
    };
    work.bindOutput(outputId);
    if (Number.isSafeInteger(fileIndex)) work.link("file", fileIndex);
    if (Number.isSafeInteger(fields.segment)) work.link("segment", fields.segment);
    if (Number.isSafeInteger(fields.track)) work.link("track", fields.track);
    if (follow && work.output) {
      const job = { outputId, fileIndex: fields.viewerFileIndex ?? fileIndex,
        record: { job: work.job, resource: work.output }, attached: new Map() };
      entry.jobs.set(work.job, job);
      work.onEnd = outcome => {
        entry.jobs.delete(work.job);
        for (const context of job.attached.values()) this.#edge(job, context, outcome === "success" ? "satisfy" : "detach");
      };
      for (const context of entry.demands.values()) this.#edge(job, context, "attach");
      return work;
    }
    for (const context of entry.demands.values()) {
      if (!context.actual || context.scope?.fileIndex !== (fields.viewerFileIndex ?? fileIndex)) continue;
      if (consumerId ? context.actual.consumer === consumerId &&
          (process !== "W7" || (!outputId || this.#matchesJob({ outputId, fileIndex: fields.viewerFileIndex ?? fileIndex }, context)) &&
            (fields.seekId === undefined || fields.seekId === context.actual.seekId))
        : outputId && this.#matchesJob({ outputId, fileIndex }, context)) {
        work.attach(context.actual);
      }
    }
    return work;
  }

  source(sourceKey, event, fields = {}) {
    if (event === "allowance") {
      for (const key of this.sources.keys()) {
        if (this.contexts(key).length) return startWork(this.actual, this.now, null, "Memory", fields.resource);
      }
      return;
    }
    const entry = this.current(sourceKey);
    if (!entry) return;
    if (event === "work") return this.#work(entry, fields);
    if (event === "map-purpose-active") return [...entry.demands.values()].some(context => context.actual) ? entry.resource : undefined;
    if (event === "map-purpose-gap") {
      this.actual.write("loss", { reason: fields.reason, owner: entry.resource });
      return;
    }
    if (event === "map-purpose") {
      if ([...entry.demands.values()].some(context => context.actual)) return this.#mapPurpose(entry, fields);
      return undefined;
    }
    // Keep the earlier wait stream action-scoped; the new links below
    // individual lookups carry the full, independent request identities.
    const actions = new Map();
    for (const context of entry.demands.values()) {
      if (context.wait !== undefined) actions.set(this.#actionKey(context), context);
    }
    const { outputSession, ...legacyFields } = fields;
    for (const context of actions.values()) {
      this.write({ ...context, operation: null }, event, { sourceKey, ...legacyFields });
    }
    if (event === "process" && fields.clock !== "torrent-worker" && fields.process === "W9" && fields.phase === "begin") {
      return this.#work(entry, { process: "W9", resource: "piece-store" });
    }
    // A run token belongs to the encode owner. Observe it, never allocate a run
    // in response to another viewer or to a repeated observation.
    if (event !== "process" || fields.runToken === undefined || !["begin", "end"].includes(fields.phase)) return;
    const outputId = fields.outputId ?? fields.output;
    const fileIndex = fields.fileIndex;
    const viewerFileIndex = fields.viewerFileIndex ?? fileIndex;
    const session = outputSession ?? this.outputOf?.(outputId);
    const active = [...entry.demands.values()].some(context => context.actual);
    if (typeof outputId !== "string" || !Number.isSafeInteger(fileIndex) || fileIndex < 0 ||
        !Number.isSafeInteger(viewerFileIndex) || viewerFileIndex < 0) {
      if (entry.observed) this.actual.write("loss", { reason: "missing-identity" });
      return;
    }
    if (!entry.observed) return;
    let resource = this.#output(entry, outputId, session, false);
    const jobKey = () => JSON.stringify([resource, fields.process, fields.runToken, fileIndex, viewerFileIndex]);
    let id = jobKey();
    let job = entry.jobs.get(id);
    if (entry.finishedJobs.has(id)) return;
    // An admitted source stays observable across a demand handoff, but
    // only matching live demands can attach to the observed work.
    if (fields.phase === "begin" && !job && entry.observed) {
      if (entry.jobs.size >= MAX_JOBS) {
        this.actual.write("loss", { reason: "capacity" });
        return;
      }
      const startedAt = fields.startedAt;
      // Preserve a valid earlier owner capture without moving the observer's
      // clock. An impossible start cannot establish a job or any dependency.
      if (startedAt !== undefined && (!Number.isFinite(startedAt) || startedAt < 0 || startedAt > this.now())) {
        this.actual.write("loss", { reason: "invalid-context" });
        return;
      }
      resource ??= this.#output(entry, outputId, session);
      if (!resource) return;
      id = jobKey();
      job = {
        record: { job: crypto.randomUUID(), process: fields.process, resource },
        outputId, outputLifetime: session ? new WeakRef(session) : undefined,
        physicalFileIndex: fileIndex, fileIndex: viewerFileIndex, attached: new Map()
      };
      entry.jobs.set(id, job);
      this.actual.write("job", { ...job.record, phase: "start" }, startedAt);
      for (const [relation, value] of [["file", fileIndex], ["source", entry.resource], ["output", job.record.resource],
        ["run", `run-${fields.runToken}`]]) this.actual.write("work-link", { job: job.record.job, relation, value });
      for (const context of entry.demands.values()) this.#edge(job, context, "attach");
    } else if (fields.phase === "end" && job) {
      const outcome = ["success", "ready", "piece-closed"].includes(fields.outcome) ? "success" :
        ["stopped", "gone", "cancelled", "ignored"].includes(fields.outcome) ? "cancelled" :
          fields.outcome === "timeout" ? "timeout" : "failed";
      if (Number.isSafeInteger(fields.segment)) this.actual.write("work-link", { job: job.record.job, relation: "segment", value: fields.segment });
      if (Number.isSafeInteger(fields.bytes)) {
        const at = this.now();
        this.actual.write("quantity", { job: job.record.job, unit: "bytes", total: fields.bytes, done: fields.bytes,
          remaining: 0, provenance: "measured", activeMs: 0, sampleStart: at, sampleEnd: at });
      }
      this.finishJob(job, outcome);
      entry.jobs.delete(id);
      if (entry.finishedJobs.size >= MAX_JOBS) {
        // Dropping old terminal identity can make a later duplicate ambiguous.
        this.actual.write("loss", { reason: "evicted" });
        entry.finishedJobs.delete(entry.finishedJobs.values().next().value);
      }
      entry.finishedJobs.add(id);
    } else if (fields.phase === "end" && (active || resource)) {
      this.actual.write("loss", { reason: "late-attach" });
    }
  }

  install(app) {
    app.addHook("onRequest", async (req, reply) => {
      if (req.url?.split("?")[0] === "/api/trace-checkpoint") {
        reply.header("cache-control", "no-store");
        return;
      }
      const legacy = legacyRequest(req.headers);
      const supplied = req.headers[ACTUAL_TRACE_HEADER];
      if (!legacy && supplied === undefined) return;
      // Delivery can outlive the wait overlay. A current actual request is
      // admitted independently; the legacy fields only authorize v1 records.
      const parsed = readActualContext(legacy ? supplied : singleHeader(req, ACTUAL_TRACE_HEADER));
      if (!legacy && !parsed) return;
      const actual = parsed ? Object.freeze(parsed) : null;
      if (supplied !== undefined && !actual) this.actual.write("loss", { reason: "invalid-context" });
      const transport = req.headers["x-ttv-forwarded-request-id"];
      const context = { ...legacy, startedAt: this.now(), actual, legacyOnly: supplied === undefined,
        transport: typeof transport === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(transport) ? transport : undefined };
      if (actual && req.headers[OPENING_GENERATION_HEADER] !== undefined && singleHeader(req, ACTUAL_TRACE_HEADER) !== null) {
        const generation = readOpeningGeneration(singleHeader(req, OPENING_GENERATION_HEADER));
        if (generation !== null) context.openingGeneration = generation;
      }
      this.requests.set(req, context);
      if (context.openingGeneration !== undefined && req.method === "POST" && req.url.split("?")[0] === "/api/sources") {
        registrations.set(req, { stream: this.actual, op: crypto.randomUUID(), resource: crypto.randomUUID(), started: false });
      }
      let process = null;
      if (legacy) {
        const statedProcess = req.headers["x-ttv-wait-process"];
        process = processForRequest(req.url, req.method) ?? (typeof statedProcess === "string" &&
          /^[A-Z][0-9]+(?:\.(?:[0-9]+[a-z]?|[va]))?$/.test(statedProcess) ? statedProcess : null);
        this.write(context, "http-start", { process, phase: "begin", method: req.method,
          path: supplied === undefined ? req.url.split("?")[0] : undefined,
          requestId: supplied === undefined ? req.headers["x-ttv-forwarded-request-id"] ?? req.id : context.transport });
      }
      let finished = false;
      const end = outcome => {
        if (finished) return;
        finished = true;
        context.closed = true;
        if (context.delivery) {
          const finished = outcome === "finished";
          const status = reply.statusCode;
          const state = finished ? deliveryStatus(status) : deliveryOutcome("cancelled", "aborted");
          const terminal = { ...state,
            ...(finished || reply.raw.headersSent ? { status } : {}) };
          context.delivery.operation("HTTP", "local-eof")("end", {
            startedAt: context.startedAt, endedAt: this.now(), ...terminal
          });
          context.markHttp(finished ? "end" : "discard", terminal);
        }
        if (outcome === "closed" && context.actual) {
          for (const [sourceKey, entry] of this.sources) {
            const saved = entry.demands.get(this.#demandKey(context));
            // Legacy demands share an action key, so an older reply must not retire its successor.
            if (context.opening ? saved?.opening === context.opening :
                !saved?.opening && saved?.actual?.request === context.actual.request) {
              this.detach(sourceKey, context);
            }
          }
        }
        this.write(context, "http-end", { process, phase: "end", outcome, status: reply.statusCode,
          startedAt: context.startedAt, endedAt: this.now(), duration: this.now() - context.startedAt });
        const rejection = context.openingGeneration === undefined ? undefined : rejectedIntakes.get(req);
        if (rejection) {
          rejectedIntakes.delete(req);
          if (outcome === "finished" && !req.raw.aborted && reply.statusCode >= 200 && reply.statusCode < 300) {
            this.actual.write("opening-witness", { ...rejection, phase: "reject-reply" });
          }
        }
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
      const stats = statsTraceContext(req);
      const sourceKey = stats ? stats.sourceKey : req.body?.sourceKey ?? req.query?.sourceKey ?? pathSource;
      const registration = req.method === "POST" && req.url.split("?")[0] === "/api/sources";
      if (context.actual && registration) return; // route establishes the viewer before deferred upsert
      if (context.actual && !this.acceptScope(req, context, sourceKey)) return;
      this.identify(context);
      if (context.identified && singleHeader(req, ACTUAL_TRACE_HEADER) !== null) {
        const identity = readTraceClock({ ...context.actual, owner: this.actual.incarnation, epoch: String(performance.timeOrigin) });
        if (identity) clockRequests.set(req, { identity: Object.freeze(identity), stream: this.actual });
      }
      if (context.actual && req.query?.frameAction === context.actual.action &&
          String(req.query.frameRevision) === String(context.actual.revision)) {
        const { page, action, revision } = context.actual;
        this.actual.write("identity", { page, action, revision, frameScope: context.actual.request });
      }
      const acceptedSource = context.scope?.sourceKey ?? sourceKey;
      this.remember(acceptedSource, context);
      this.acceptOpening(req, context, acceptedSource);
      this.write(context, "http-handler", { sourceKey });
      if (context.delivery) context.delivery.operation("HTTP", "handler")("dispatch");
    });
    app.addHook("preSerialization", async (req, _reply, payload) => {
      const context = this.requests.get(req);
      if (context) {
        // Payload sourceKeys do not establish actual ownership; registration
        // associates after checking the captured viewer. Never rebind in serialization.
        if (!context.actual) this.remember(payload?.sourceKey, context);
        this.write(context, "http-serialize");
        if (context.delivery) {
          const mark = context.delivery.operation("HTTP", "serialize");
          const startedAt = this.now();
          context.serialization = { mark, startedAt };
          mark("begin", { startedAt });
        }
      }
      return payload;
    });
    app.addHook("onClose", () => this.close());
    app.addHook("onSend", async (req, _reply, payload) => {
      const context = this.requests.get(req);
      if (context) {
        this.write(context, "http-send");
        if (context.delivery) {
          const serialized = context.serialization;
          if (serialized) {
            context.serialization = null;
            serialized.mark("end", { startedAt: serialized.startedAt, endedAt: this.now(), outcome: "success", reason: "native-internals" });
          }
          context.delivery.operation("HTTP", "headers")("ready", { status: _reply.statusCode });
        }
        if (Number(_reply.statusCode) < 300) this.openingWitness(req, "prepare");
      }
      return payload;
    });
  }
}

function olderOpening(previous, current) {
  if (!previous || !current) return false;
  return typeof previous.generation === "number" && typeof current.generation === "number" && previous.generation < current.generation ||
    previous.generation === current.generation && previous.action === current.action && previous.revision < current.revision;
}

/** What an output's address ends with: its playlist, its initialisation segment or a segment. */
const OUTPUT_ENDING = /(?:\.m3u8|init|\.mp4|\.m4s|\.ts)(?=\?|$)/;

/** The source and viewer actually read by the matched stats handler, not generic aliases. */
export function statsTraceContext(request) {
  if (request.method !== "GET" || request.routeOptions?.url !== "/api/sources/:sourceKey/stats") return;
  return {
    sourceKey: typeof request.params?.sourceKey === "string" ? request.params.sourceKey.trim() : "",
    consumer: typeof request.query?.consumer === "string" ? request.query.consumer : ""
  };
}

function preAdoptionRow(request, consumer) {
  const route = request.routeOptions?.url;
  if (request.method === "POST" && route === "/api/playback-plan") return "P3";
  const stats = statsTraceContext(request);
  return stats && stats.consumer === consumer ? "P1" : null;
}

function openingRequestRow(method, url) {
  const path = url.split("?")[0];
  if (method === "POST") return path === "/api/playback-plan" ? "P3" : null;
  return method === "GET" && /^\/api\/sources\/[^/]+\/(?:files|stats)$/.test(path) ? "P1" : null;
}

function processForRequest(path, method) {
  if (/^\/api\/transcode-sessions\/[^/?]+\/progress(?:\?|$)/.test(path)) return "P14";
  if (method === "POST" && /^\/api\/transcode-sessions(?:\?|$)/.test(path)) return "P6.v";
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
