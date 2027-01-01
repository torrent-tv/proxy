/** A bounded reading of the first required schedule, only while the
 * forecast is being traced. The graph's facts are captured at their
 * owners; this does not schedule another piece or close any actual span. */
export function continuitySchedule({ limit, predecessors: predecessorLimit }) {
  const sources = new Map();
  const link = new Map();
  const runs = new WeakMap();
  const rows = [];
  let overflow = false;
  let sourceCount = 0;
  let pieces = [];
  let madePieces = [];
  let projected = false;
  const keep = (operation, key, fields) => {
    if (rows.length >= limit) { overflow = true; return; }
    rows.push({ operation, key, ...fields });
  };
  return {
    select(first) { pieces = first; },
    required({ trackIndex, segment }) { return segment !== undefined && pieces[trackIndex]?.index === segment.index; },
    sourcesFor(job) {
      if (!this.required(job)) return null;
      const state = { downloads: new Map(), planAt: 0, carried: false };
      sources.set(job.trackIndex, state);
      return {
        carried() { state.carried = true; },
        plan(at) { state.planAt = at; },
        download(lane, amount, from, to) {
          let saved = state.downloads.get(lane);
          if (!saved) {
            if (++sourceCount > limit) { overflow = true; return; }
            state.downloads.set(lane, saved = { amount: 0, from, to });
          }
          saved.amount += amount;
          saved.to = to;
        }
      };
    },
    linkRow(transfer, facts) {
      if (transfer.kind === "media" && this.required(transfer)) link.set(transfer.trackIndex, { transfer, ...facts });
    },
    run(terms, facts) { runs.set(terms, facts); },
    made(productions) { madePieces = productions.filter(piece => this.required(piece)); },
    project(stages, productions) {
      projected = true;
      const transferIds = new Map([...link].map(([index, { transfer }]) => [transfer.id, index]));
      const completionOf = id => transferIds.has(id) ? `completion-${transferIds.get(id)}` : "omitted-completion";
      const linkOf = id => transferIds.has(id) ? `delivery-${transferIds.get(id)}` : "omitted-delivery";
      const pageOf = id => transferIds.has(id) ? `processing-${transferIds.get(id)}` : "omitted-processing";
      for (const [index, stage] of stages.entries()) {
        const key = name => `${name}-${index}`;
        if (stage.alreadyBuffered) {
          keep("first-required-completion", key("completion"), { role: "dependency", held: true, finish: 0 });
          continue;
        }
        const { downloads, planAt, carried } = sources.get(index) ?? {};
        const sourceNeeds = [];
        for (const [lane, demand] of downloads ?? []) {
          const id = key(`download-${sourceNeeds.length}`);
          keep("download", id, { role: "work", work: { amount: demand.amount, unit: "bytes" },
            start: demand.from, finish: demand.to, serviceUnavailable: true,
            resource: { key: lane, policy: "serial", previous: demand.from > 0 ? "omitted-download" : null } });
          sourceNeeds.push(id);
        }
        if (planAt > 0) {
          const id = key("planned");
          keep("planned-arrival", id, { role: "milestone", finish: planAt });
          sourceNeeds.push(id);
        }
        const made = productions.find(item => item.trackIndex === index && item.segment.index === stage.segment);
        keep("source-arrival", key("source"), { role: "dependency", finish: stage.sourceArrivalSeconds,
          predecessors: carried || !made ? null : sourceNeeds, reason: stage.mediaRangesReason ?? "source-arrival-unknown" });
        const run = made && runs.get(made.terms);
        const runKeys = [];
        if (made?.runState !== null && made?.runState !== undefined) {
          const admission = key("admission");
          keep("run-admission", admission, { role: "milestone", finish: stage.runAdmissionSeconds,
            ...(made.runState === "new" ? { reason: "encoder-memory-admission-pending" } : { skipped: true }) });
          const header = key("header");
          const open = key("open");
          const stretch = key("stretch");
          const hasHeader = stage.runHeaderCopySeconds > 0;
          keep("header-copy", header, hasHeader ? { role: "work", predecessors: [admission],
            work: run?.header?.work, release: run?.header?.release, finish: run?.header?.finish,
            resource: run?.copy, serviceUnavailable: true } : { role: "dependency", skipped: true });
          keep("run-open", open, stage.runOpenSeconds > 0 && !run?.open?.done ? { role: "work", release: run?.open?.release,
            start: run?.open?.start, finish: run?.open?.finish, durationMs: run?.open?.durationMs,
            resource: { key: open, policy: "parallel" }, reason: "run-open-unavailable",
            predecessors: made.runState === "new" ? [hasHeader ? header : admission] : null } : { role: "dependency", skipped: true });
          keep("stretch-copy", stretch, stage.runStretchCopySeconds > 0 && !run?.stretch?.done ? { role: "work",
            work: run?.stretch?.work, release: run?.stretch?.release, finish: run?.stretch?.finish,
            resource: run?.copy, serviceUnavailable: true,
            predecessors: made.runState === "new" ? [hasHeader ? header : admission] : null } : { role: "dependency", skipped: true });
          if (stage.runOpenSeconds > 0 && !run?.open?.done) runKeys.push(open);
          if (stage.runStretchCopySeconds > 0 && !run?.stretch?.done) runKeys.push(stretch);
          if (hasHeader && runKeys.length === 0) runKeys.push(header);
        }
        keep("production", key("production"), made?.produced ? { role: "dependency", held: true, finish: made.at }
          : { role: "work", work: made ? { amount: made.encodeWork, unit: "seconds" } : undefined,
            predecessors: made?.directRun ? [key("source"), ...runKeys] : null,
            resource: made ? { key: "processor", policy: "shared" } : undefined, serviceUnavailable: Boolean(made),
            release: made?.productionStartAt, start: stage.productionStartSeconds, finish: stage.productionCompleteSeconds,
            reason: stage.mediaRangesReason });
        const sent = link.get(index);
        const { transfer, eligibleAt, linkPrevious, startsAfter, completeAfter, pageStartAt, pagePrevious } = sent ?? {};
        const needs = transfer && startsAfter.length < predecessorLimit
          ? [key("production"), ...startsAfter.map(completionOf)] : null;
        if (transfer && startsAfter.length >= predecessorLimit) overflow = true;
        keep("delivery", key("delivery"), transfer?.sizeBits === 0
          ? { role: "dependency", held: true, finish: stage.deliveryCompleteSeconds }
          : { role: "work", work: transfer ? { amount: transfer.sizeBits, unit: "bits" } : undefined,
            release: transfer?.release.kind === "gated" ? undefined : eligibleAt,
            floor: transfer?.release.kind !== "gated" && Number.isFinite(transfer?.release.at) ? Math.max(0, transfer.release.at) : undefined,
            start: transfer?.startAt, finish: stage.deliveryCompleteSeconds, serviceUnavailable: Boolean(transfer),
            predecessors: needs, resource: transfer ? { key: "link", policy: "serial",
              previous: linkPrevious === null ? null : linkOf(linkPrevious) } : undefined, reason: stage.mediaRangesReason });
        keep("fragment-load-to-parse", key("parse"), { role: "work", reason: stage.browserLoadToParseReason });
        keep("append-to-ack", key("append"), { role: "work", reason: stage.appendRequestToAckReason });
        const measured = transfer?.measured;
        if (transfer && completeAfter.length >= predecessorLimit) overflow = true;
        keep("page-processing", key("processing"), { role: "work",
          predecessors: measured && completeAfter.length < predecessorLimit ? [key("delivery"), ...completeAfter.map(completionOf)] : null,
          resource: measured ? { key: "page", policy: "serial", previous: pagePrevious === null ? null : pageOf(pagePrevious) } : undefined,
          work: measured && made ? { amount: made.sizeBits / 8, unit: "bytes" } : undefined,
          release: measured ? transfer.enteredPageAt : undefined, start: measured ? pageStartAt : undefined,
          finish: stage.completionSeconds, durationMs: measured ? transfer.browserSeconds * 1000 : undefined,
          reason: stage.browserProcessingReason });
        keep("first-required-completion", key("completion"), { role: "envelope", finish: stage.completionSeconds,
          predecessors: [key("processing")], reason: stage.browserProcessingReason });
      }
    },
    outcome(readiness) {
      if (!projected && pieces.length) {
        this.project(pieces.map((piece, index) => {
          const made = madePieces.find(item => item.trackIndex === index);
          return { segment: piece?.index, mediaRangesReason: readiness.reason,
            sourceArrivalSeconds: made?.sourceArrivalAt, runAdmissionSeconds: made?.runAdmissionAt,
            runHeaderCopySeconds: made?.runHeaderCopySeconds, runOpenSeconds: made?.runOpenSeconds,
            runStretchCopySeconds: made?.runStretchCopySeconds, productionStartSeconds: made?.productionStartAt,
            productionCompleteSeconds: made?.at, browserProcessingReason: readiness.reason,
            browserLoadToParseReason: "fragment-load-to-parse-distribution-unavailable",
            appendRequestToAckReason: "append-request-to-ack-distribution-unavailable" };
        }), madePieces);
      }
      return { rows, overflow };
    }
  };
}
