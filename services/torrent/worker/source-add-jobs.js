import { createActualTrace, readActualContext } from "../../../contract/envelope.js";

const MAX_DEMANDS = 64;
const MAX_RESOURCES = 200;

/** Owns the lifetime of one metadata acquisition per source, not one per viewer. */
export function createSourceAddJobs({ incarnation, now = () => performance.now(), emit, acquire, pending = new Map() }) {
  const trace = createActualTrace({ producer: "worker", incarnation, now, emit });
  const jobs = new Map();
  const resources = new Map();
  function resourceOf(sourceKey) {
    if (!resources.has(sourceKey)) {
      if (resources.size >= MAX_RESOURCES) {
        trace.write("loss", { reason: "capacity" });
        return null;
      }
      resources.set(sourceKey, crypto.randomUUID());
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

  function retire(sourceKey, job, outcome) {
    if (jobs.get(sourceKey) !== job) return;
    jobs.delete(sourceKey);
    if (job.started) {
      describe(job, "end", outcome);
      if (outcome === "success") for (const context of job.demands.values()) edge(job, context, "satisfy");
      else for (const context of job.demands.values()) edge(job, context, "detach");
    }
  }

  return {
    add(sourceKey, supplied, params) {
      const contexts = (Array.isArray(supplied) ? supplied.slice(0, MAX_DEMANDS) : [supplied]).map(readActualContext).filter(Boolean);
      let job = jobs.get(sourceKey);
      let promise = pending.get(sourceKey);
      const alreadyPending = Boolean(promise && job);
      if (!promise) {
        job = { job: crypto.randomUUID(), resource: contexts.length ? resourceOf(sourceKey) : null, demands: new Map(), started: false, startedAt: now() };
        jobs.set(sourceKey, job);
        // Register synchronously even when acquire fails, then allow a later retry.
        try {
          promise = Promise.resolve(acquire(sourceKey, params));
        } catch (error) {
          promise = Promise.reject(error);
        }
        pending.set(sourceKey, promise);
        promise.then(() => retire(sourceKey, job, "success"), () => {
          retire(sourceKey, job, "failed");
          if (pending.get(sourceKey) === promise) {
            pending.delete(sourceKey);
            resources.delete(sourceKey);
          }
        });
      }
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
    cache(sourceKey, supplied) {
      const contexts = (Array.isArray(supplied) ? supplied.slice(0, MAX_DEMANDS) : [supplied]).map(readActualContext).filter(Boolean);
      if (!contexts.length) return;
      const resource = resourceOf(sourceKey);
      if (resource) for (const { page, action } of contexts) trace.write("cache", { page, action, resource, cache: "hit" });
    },
    attach(sourceKey, supplied) {
      const context = readActualContext(supplied);
      const job = jobs.get(sourceKey);
      if (!context || !job) return;
      if (!job.started) {
        trace.write("loss", { reason: "late-attach" });
        job.resource ??= resourceOf(sourceKey);
        if (!job.resource) return;
        job.started = true;
        describe(job, "start");
      }
      attach(job, context);
    },
    detach(sourceKey, supplied) {
      const context = readActualContext(supplied);
      const job = jobs.get(sourceKey);
      if (!context || !job) return;
      const key = JSON.stringify([context.page, context.action]);
      const existing = job.demands.get(key);
      if (existing) {
        edge(job, existing, "detach");
        job.demands.delete(key);
      }
    },
    forget(sourceKey) {
      const job = jobs.get(sourceKey);
      if (job) retire(sourceKey, job, "cancelled");
      pending.delete(sourceKey);
      resources.delete(sourceKey);
    },
    close() {
      if ([...jobs.values()].some(job => job.started)) trace.write("loss", { reason: "worker-restart" });
      for (const [sourceKey, job] of jobs) retire(sourceKey, job, "cancelled");
      resources.clear();
      trace.close();
    }
  };
}
