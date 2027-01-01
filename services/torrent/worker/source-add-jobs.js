import { startWork } from "../../../utils/work-trace.js";
import { createActualTrace, isOpeningId, OPENING_MAX_OPERATIONS, readActualContext, readCaptureCheckpointRequest, readOpeningContext } from "../../../contract/envelope.js";
import { openingScope, openingScopeKey } from "../../../utils/wait-trace.js";
import { addOrJoin } from "./handle-state.js";
import { detachSwarmDemand, releaseSwarmDemands } from "./trace-swarm-lifecycle.js";

const MAX_DEMANDS = 64;
const MAX_RESOURCES = 200;

/** Owns the lifetime of one metadata acquisition per source, not one per viewer. */
export function createSourceAddJobs({ incarnation, now = () => performance.now(), emit, acquire, pending = new Map(), usable = () => true }) {
  const trace = createActualTrace({ producer: "worker", incarnation, now, emit });
  const jobs = new Map();
  const resources = new Map();
  const openingTrace = Object.freeze({ stream: trace, now });
  const heldResources = new WeakMap();
  const issuedWitnesses = new WeakSet();
  const acquisitionWitnesses = new WeakSet();
  const replyLeases = new Map();
  let activeOpenings = 0;

  function newOpening(job, sourceKey, link) {
    if (activeOpenings >= OPENING_MAX_OPERATIONS) {
      trace.write("loss", { reason: "capacity" });
      return null;
    }
    const fields = { row: "W1", op: job.job, resource: crypto.randomUUID() };
    const opening = { fields, link, demands: new Map(), current: () => jobs.get(sourceKey) === job };
    opening.snapshot = () => [...opening.demands.values()].map(({ scope, request }) => ({ ...scope, request }));
    activeOpenings++;
    job.opening = opening;
    return opening;
  }

  function openingEdge(opening, supplied, phase) {
    if (!opening || !supplied) return;
    const key = openingScopeKey(supplied);
    let fields = opening.demands.get(key);
    if (phase === "attach") {
      if (fields) return;
      if (opening.demands.size >= MAX_DEMANDS) {
        trace.write("loss", { reason: "capacity" });
        return;
      }
      fields = { ...opening.fields, ...openingScope(supplied), edge: crypto.randomUUID() };
      opening.demands.set(key, fields);
    } else {
      if (!fields) return;
      opening.demands.delete(key);
    }
    trace.write("opening-link", { ...fields, phase });
  }

  function detachOpeningDemand(opening, supplied) {
    if (!opening) return;
    openingEdge(opening, supplied, "detach");
    detachSwarmDemand(opening.snapshot, supplied);
  }

  function leaseReply(witness, sourceKey, promise, opening, eligible) {
    if (!issuedWitnesses.has(witness)) return;
    acquisitionWitnesses.add(witness);
    if (!eligible) return;
    if (replyLeases.size >= OPENING_MAX_OPERATIONS) {
      trace.write("loss", { reason: "capacity" });
      return;
    }
    // The operation may finish before the same command checks its fallback.
    // That is not the same as retiring the demand or forgetting the source.
    replyLeases.set(witness, { sourceKey, promise, link: opening?.link });
  }

  function revokeReplies(sourceKey, context, link) {
    const key = context && openingScopeKey(context);
    for (const [witness, lease] of replyLeases) {
      if (lease.sourceKey === sourceKey && (link === undefined || link === lease.link) &&
          (!key || key === openingScopeKey(witness.context))) replyLeases.delete(witness);
    }
  }

  function ownedResult(result) {
    let resource = heldResources.get(result);
    if (!resource) {
      resource = crypto.randomUUID();
      heldResources.set(result, resource);
    }
    return resource;
  }

  function held(result, witness, kind, proof) {
    if (!issuedWitnesses.has(witness) || !result || typeof result !== "object") return;
    if (acquisitionWitnesses.has(witness)) {
      const lease = replyLeases.get(witness);
      if (!lease || pending.get(lease.sourceKey) !== lease.promise) return;
    }
    // A verified result after acquisition has its own retain edge, not a
    // second IPC acceptance or a new acquisition on that source lifetime.
    const fields = { row: "W1", op: crypto.randomUUID(), resource: witness.fields?.resource ?? ownedResult(result) };
    accept(witness, fields);
    trace.write("opening-cache", { ...fields, kind, cache: "hit", proof });
    trace.write("opening-link", { ...fields, ...openingScope(witness.context), edge: crypto.randomUUID(), phase: "retain" });
  }

  function accept(witness, fields) {
    if (!issuedWitnesses.has(witness) || witness.fields) return;
    witness.fields = fields;
    trace.write("opening-witness", { ...fields, ...openingScope(witness.context), link: witness.link, phase: "ipc-accept" });
  }
  const subscriptions = new Map();

  function subscribe(sourceKey, contexts, alias) {
    if (!contexts.length || !resourceOf(sourceKey, alias)) return;
    const held = subscriptions.get(sourceKey) ?? { actions: new Set() };
    // W1 retains its acquisition identity. A later trace observes the
    // resident handle under the new proxy source identity.
    if (alias) held.source = alias;
    subscriptions.set(sourceKey, held);
    for (const { page, action } of contexts) {
      const key = JSON.stringify([page, action]);
      if (held.actions.size >= MAX_DEMANDS && !held.actions.has(key)) trace.write("loss", { reason: "capacity" });
      else held.actions.add(key);
    }
  }
  function resourceOf(sourceKey, alias) {
    if (!resources.has(sourceKey)) {
      if (resources.size >= MAX_RESOURCES) {
        trace.write("loss", { reason: "capacity" });
        return null;
      }
      resources.set(sourceKey, alias ?? crypto.randomUUID());
    }
    return resources.get(sourceKey);
  }

  function attach(job, context) {
    if (job.demands.size >= MAX_DEMANDS) {
      trace.write("loss", { reason: "capacity" });
      return;
    }
    const key = JSON.stringify([context.page, context.action]);
    if (job.demands.has(key)) return;
    job.demands.set(key, context);
    edge(job, context, "attach");
  }

  function edge(job, { page, action, revision }, phase) {
    trace.write("dependency", { jobOwner: trace.incarnation, job: job.job, page, action, revision, phase });
  }

  function describe(job, phase, outcome) {
    trace.write("job", { job: job.job, resource: job.resource, process: "W1", phase, ...(outcome ? { outcome } : {}) },
      phase === "start" ? job.startedAt : undefined);
  }

  function retire(sourceKey, job, outcome, value) {
    if (jobs.get(sourceKey) !== job) return;
    if (job.opening) {
      const opening = job.opening;
      const success = outcome === "success" && usable(value);
      if (success && value && typeof value === "object") heldResources.set(value, opening.fields.resource);
      trace.write("opening-op", { ...opening.fields, phase: "end", outcome: success ? "success" : outcome === "success" ? "failed" : outcome });
      for (const field of opening.demands.values()) {
        const { scope, request } = field;
        const context = { ...scope, request };
        if (outcome === "cancelled") detachOpeningDemand(opening, context);
        else openingEdge(opening, context, success ? "satisfy" : "detach");
      }
      releaseSwarmDemands(opening.snapshot);
      activeOpenings--;
    }
    jobs.delete(sourceKey);
    if (job.started) {
      describe(job, "end", outcome);
      if (outcome === "success") for (const context of job.demands.values()) edge(job, context, "satisfy");
      else for (const context of job.demands.values()) edge(job, context, "detach");
    }
  }

  function observeLegacyDemand(sourceKey, supplied, detach, alias) {
    const context = readActualContext(supplied) ?? readOpeningContext(supplied);
    if (!context) return;
    if (detach) subscriptions.get(sourceKey)?.actions.delete(JSON.stringify([context.page, context.action]));
    else subscribe(sourceKey, [context], alias);
    const job = jobs.get(sourceKey);
    if (!job) return;
    if (detach) {
      const key = JSON.stringify([context.page, context.action]);
      const existing = job.demands.get(key);
      if (existing) {
        edge(job, existing, "detach");
        job.demands.delete(key);
      }
      return;
    }
    if (!job.started) {
      trace.write("loss", { reason: "late-attach" });
      job.resource ??= resourceOf(sourceKey);
      if (!job.resource) return;
      job.started = true;
      describe(job, "start");
    }
    attach(job, context);
  }

  function observedSource(sourceKey) {
    const held = subscriptions.get(sourceKey);
    if (held?.actions.size) return held.source ?? resources.get(sourceKey);
  }

  return {
    checkpoint(input) {
      const request = readCaptureCheckpointRequest(input);
      if (request) return trace.checkpoint({ ...request, epoch: String(performance.timeOrigin) });
    },
    observedSource,
    work(sourceKey, process, resource) {
      const source = observedSource(sourceKey);
      if (!source) return;
      const work = startWork(trace, now, source, process, resource);
      work.gap = (reason = "capture-gap") => trace.write("loss", { reason, owner: source });
      return work;
    },
    add(sourceKey, supplied, params, witness) {
      const contexts = (Array.isArray(supplied) ? supplied.slice(0, MAX_DEMANDS) : [supplied]).map(value => readActualContext(value) ?? readOpeningContext(value)).filter(Boolean);
      subscribe(sourceKey, contexts, params?.traceSource);
      let job = jobs.get(sourceKey);
      let promise = pending.get(sourceKey);
      const alreadyPending = Boolean(promise && job);
      // A production scope is accepted only from the actual command carrier.
      // Fake acquisitions can directly supply their scope at this owner seam.
      const openingContext = witness?.context ?? (params === undefined ? readOpeningContext(contexts[0]) : null);
      const source = { sourceKey, sourceType: params?.sourceType };
      const acquiring = options => () => {
        try {
          return Promise.resolve(acquire(sourceKey, params, options));
        } catch (error) {
          return Promise.reject(error);
        }
      };
      // A file is acquired even while its source is pending, and its torrent is
      // observed as the one of the pending acquisition.
      if (promise) addOrJoin(pending, source, acquiring(job?.acquisition));
      if (!promise) {
        job = { job: crypto.randomUUID(), resource: contexts.length ? resourceOf(sourceKey, params?.traceSource) : null, demands: new Map(), started: false, startedAt: now() };
        jobs.set(sourceKey, job);
        const opening = openingContext ? newOpening(job, sourceKey, witness?.link) : null;
        if (opening) {
          accept(witness, opening.fields);
          trace.write("opening-op", { ...opening.fields, phase: "start", lane: "worker", statement: "source-add" });
          openingEdge(opening, openingContext, "attach");
        }
        const acquisition = opening ? {
          openingTrace, openingContext, openingResource: opening.fields.resource, openingCurrent: opening.current,
          openingDemands: opening.snapshot
        } : undefined;
        job.acquisition = acquisition;
        // Register synchronously even when acquire fails, then allow a later retry.
        promise = addOrJoin(pending, source, acquiring(acquisition));
        promise.then(value => retire(sourceKey, job, "success", value), () => {
          retire(sourceKey, job, "failed");
          // The failed promise has already left `pending` (`addOrJoin`).
          if (!pending.has(sourceKey)) { resources.delete(sourceKey); subscriptions.delete(sourceKey); }
        });
      } else if (openingContext && job?.opening) {
        const { fields } = job.opening;
        trace.write("opening-cache", { ...fields, kind: "source-handle", cache: "joined", proof: "pending-promise" });
        openingEdge(job.opening, openingContext, "attach");
        if (job.opening.demands.has(openingScopeKey(openingContext))) accept(witness, fields);
      } else if (witness && alreadyPending) {
        trace.write("loss", { reason: "late-attach" });
      }
      if (witness) leaseReply(witness, sourceKey, promise, job?.opening, !job ||
        Boolean(job.opening?.demands.has(openingScopeKey(openingContext))));
      if (contexts.length && !job) {
        const resource = resourceOf(sourceKey);
        if (resource) for (const { page, action } of contexts) trace.write("cache", { page, action, resource, cache: "hit" });
      }
      if (contexts.length && job) {
        if (!job.started) {
          if (alreadyPending) trace.write("loss", { reason: "late-attach" });
          job.resource ??= resourceOf(sourceKey);
          if (job.resource) {
            job.started = true;
            describe(job, "start");
          }
        }
        if (job.started) for (const context of contexts) attach(job, context);
      }
      return promise;
    },
    cache(sourceKey, supplied, alias) {
      const contexts = (Array.isArray(supplied) ? supplied.slice(0, MAX_DEMANDS) : [supplied]).map(value => readActualContext(value) ?? readOpeningContext(value)).filter(Boolean);
      if (!contexts.length) return;
      subscribe(sourceKey, contexts, alias);
      const resource = resources.get(sourceKey);
      if (resource) for (const { page, action } of contexts) trace.write("cache", { page, action, resource, cache: "hit" });
    },
    held(result, witness, kind) {
      held(result, witness, kind, kind === "whole-source" ? "all-files-held" : "ready-handle");
    },
    reply(witness) {
      if (!issuedWitnesses.delete(witness)) return null;
      replyLeases.delete(witness);
      if (!witness.fields) return null;
      trace.write("opening-witness", { ...witness.fields, ...openingScope(witness.context), link: witness.link, phase: "ipc-reply" });
      return witness.link;
    },
    ipc(params) {
      const context = readOpeningContext(params?.openingContext);
      if (!context || !isOpeningId(params?.openingLink)) return null;
      const witness = { context: Object.freeze(context), link: params.openingLink, fields: null };
      issuedWitnesses.add(witness);
      return witness;
    },
    observeDemand(sourceKey, supplied, detach, legacy = [], alias) {
      const context = readOpeningContext(supplied?.context);
      const opening = jobs.get(sourceKey)?.opening;
      if (context && isOpeningId(supplied.link)) {
        if (opening?.link === supplied.link) {
          if (detach) detachOpeningDemand(opening, context);
          else openingEdge(opening, context, "attach");
        }
        if (detach) revokeReplies(sourceKey, context, supplied.link);
      }
      for (const value of legacy) observeLegacyDemand(sourceKey, value, detach, alias);
    },
    attach(sourceKey, supplied) {
      const context = readOpeningContext(supplied);
      if (context) openingEdge(jobs.get(sourceKey)?.opening, context, "attach");
      observeLegacyDemand(sourceKey, supplied, false);
    },
    detach(sourceKey, supplied) {
      const context = readOpeningContext(supplied);
      if (context) {
        detachOpeningDemand(jobs.get(sourceKey)?.opening, context);
        revokeReplies(sourceKey, context);
      }
      observeLegacyDemand(sourceKey, supplied, true);
    },
    forget(sourceKey) {
      revokeReplies(sourceKey);
      const job = jobs.get(sourceKey);
      if (job) retire(sourceKey, job, "cancelled");
      pending.delete(sourceKey);
      resources.delete(sourceKey);
      subscriptions.delete(sourceKey);
    },
    close() {
      if ([...jobs.values()].some(job => job.started)) trace.write("loss", { reason: "worker-restart" });
      for (const [sourceKey, job] of jobs) retire(sourceKey, job, "cancelled");
      resources.clear();
      replyLeases.clear();
      subscriptions.clear();
      trace.close();
    }
  };
}
