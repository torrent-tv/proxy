/** One physical operation. Times always belong to the emitting owner's clock. */
export function startWork(trace, now, source, process, resource, reason) {
  const job = crypto.randomUUID();
  const started = now();
  const describe = (phase, fields) => trace.write("job", { job, process, resource, phase, ...fields });
  const write = (event, fields) => trace.write(event, { job, ...fields });
  const link = (relation, value) => write("work-link", { relation, value });
  const dependants = new Map();
  const dependency = ({ page, action, revision }, phase) =>
    write("dependency", { page, action, revision, jobOwner: trace.incarnation, phase });
  let ended = false;
  let suspended = false;
  describe("start", reason ? { reason } : undefined);
  if (source) link("source", source);
  return {
    job, source, owner: trace.incarnation, started, now, link, write,
    attach(context) {
      const key = JSON.stringify([context.page, context.action]);
      if (ended || dependants.has(key)) return;
      dependants.set(key, context);
      dependency(context, "attach");
    },
    relate(relation, other) {
      if (other?.job) write("work-link", { relation, relatedJobOwner: other.owner ?? trace.incarnation, relatedJob: other.job });
    },
    range(phase, coordinate, index, from, to, fields) {
      write("work-range", { source, phase, coordinate, [coordinate]: index, from, to, ...fields });
    },
    child(process, reason, childResource = resource) {
      const work = startWork(trace, now, source, process, childResource, reason);
      work.relate("envelope", this);
      return work;
    },
    member(phase, kind = "active") {
      write("work-member", { resource, scope: resource, phase, kind });
    },
    service(kind, fields = {}) {
      const sample = fields.sample ?? crypto.randomUUID();
      const sampleStart = fields.sampleStart ?? started;
      const sampleEnd = fields.sampleEnd ?? now();
      const { reason, ...details } = fields;
      write("work-service", { resource, kind, sample, sampleStart, sampleEnd,
        ...(reason ? { provenance: "unavailable", reason } : {
          provenance: "measured", calibration: "observed-counter", model: "effective", scope: resource,
          unit: "operations", total: 1, done: 1, remaining: 0, activeMs: sampleEnd - sampleStart, blockedMs: 0, ...details
        }) });
      return sample;
    },
    /** Record only the counters and timing the boundary actually exposes. */
    observation(kind, fields = {}) {
      const { reason, sampleStart = started, sampleEnd = now(), ...details } = fields;
      write("work-service", { resource, kind, sample: crypto.randomUUID(), sampleStart, sampleEnd,
        ...(reason ? { provenance: "unavailable", reason } : {
          provenance: "measured", scope: resource, model: "effective", calibration: "observed-counter", ...details
        }) });
    },
    /** A single resource measurement, linked by its participants, not charged to one of them. */
    resourceObservation(resource, kind, { reason, sampleStart, sampleEnd, ...details }) {
      const sample = crypto.randomUUID();
      trace.write("work-service", { resource, kind, sample, sampleStart, sampleEnd,
        ...(reason ? { provenance: "unavailable", reason } : {
          provenance: "measured", scope: resource, model: "effective", ...details
        }) });
      return sample;
    },
    suspend(reason) {
      if (ended || suspended) return;
      suspended = true;
      describe("suspend", { reason });
    },
    resume() {
      if (ended || !suspended) return;
      suspended = false;
      describe("resume");
    },
    end(outcome = "success", reason) {
      if (ended) return;
      ended = true;
      describe("end", { outcome, ...(reason ? { reason } : {}) });
      for (const context of dependants.values()) dependency(context, outcome === "success" ? "satisfy" : "detach");
      dependants.clear();
      this.onEnd?.(outcome);
      this.onEnd = null;
    }
  };
}

/** A single write, distinct from the later observation of readability. */
export function finishWrite(work, { piece, bytes, outcome }) {
  const stored = outcome === "stored";
  work.range(stored ? "written" : "write-failed", "piece", piece, 0, bytes);
  // The callback bounds completion, not when the store actually worked.
  work.observation("storage-write", { reason: "not-observed" });
  work.end(stored ? "success" : "failed");
}
