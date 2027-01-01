/**
 * @file The viewer's link as one machine with release dates and precedence:
 * which transfer is delivered when.
 *
 * The page's requests of one viewer share one path to the proxy, so every
 * transfer (a media fragment, an init segment, a playlist, a probe, the tail's
 * fluid transfer) is a job on one link. This is single-machine scheduling with
 * release dates and precedence constraints, dispatched non-delay: whenever the
 * link is free it serves the eligible job with the earliest eligibility, and it
 * never idles while a job is eligible. For the makespan any non-delay schedule
 * is optimal on one machine, so a delivery here is a consequence of the facts
 * and not a tuned figure.
 *
 * A release is a fact the page reported: nothing here infers one from a job
 * being ready, and a job not released does not hold the link. Pure: jobs and
 * the link's service curve in, the schedule out.
 */

/**
 * @typedef {object} LinkJob
 * @property {string} id - Unique among the jobs.
 * @property {string} kind - `media`, `init`, `playlist`, `probe`, `control`, `tail`, ...
 * @property {string | null} stream - The stream whose one-request-at-a-time chain the job is in; null for none.
 * @property {number} order - The job's place in release order (`inReleaseOrder` of `request-demand.js`): the jobs the page
 *   released first, by release time, then the others in the order given. The order of a stream's chain, and the last tie-break.
 * @property {number} sizeBits - The bits still to transfer; 0 is a transfer that has already happened.
 * @property {number} readyAt - When the bytes exist.
 * @property {{ kind: "released" | "chained" | "now" | "dependency" | "gated", at?: number, after?: string }} release
 *   The page's release: `released` at `at` (before the snapshot when negative); `chained` and `dependency` after
 *   the completion of job `after`; `now` as soon as the report is read; `gated` (not asked for until playback
 *   advances) is priced after every job that is not.
 * @property {string[]} [after] - Jobs whose completion this job's start waits for.
 * @property {string[]} [completeAfter] - Jobs whose completion this job's completion waits for.
 * @property {boolean} [measured] - Whether the page's processing is charged and queued.
 * @property {number} [browserSeconds] - The page's processing of the job's bytes.
 */

/** Whether key `left` sorts before key `right`, field by field. */
function sortsBefore(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index];
  }
  return false;
}

/**
 * Throw on a job that depends on itself, on a missing job or in a cycle: a
 * programming error, not a state of the viewer.
 *
 * @param {LinkJob[]} jobs
 * @param {Map<string, string[]>} requires - Each job's id to the ids whose completion it needs.
 */
function assertAcyclic(jobs, requires) {
  const state = new Map();
  const visit = id => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "visiting") throw new Error(`link schedule: job ${id} depends on itself`);
    state.set(id, "visiting");
    for (const required of requires.get(id)) {
      if (!requires.has(required)) throw new Error(`link schedule: job ${id} depends on ${required}, which is not a job`);
      visit(required);
    }
    state.set(id, "done");
  };
  for (const job of jobs) visit(job.id);
}

/**
 * Serve the jobs on one link.
 *
 * A job is eligible at the latest of its readiness, its release, the
 * completion of every job it must follow and the completion of the previous job
 * of its stream (hls.js 1.7.5 asks for a stream's next fragment only after the
 * previous one is buffered: `onFragBuffered` leaves `PARSED` for `IDLE`). The
 * link serves, whenever it is free, the eligible job with the smallest
 * eligibility; ties go to the earlier release, then to `order`. A job that is
 * `gated` is served only after every job that is not.
 *
 * A job's completion is its delivery, or the later completion of every job in
 * its `completeAfter`, plus the page's processing of it when measured. The page
 * processes one fragment at a time for every stream, in the order completions
 * are known; a job with no measured processing does not wait for the page.
 * A transfer enters the page when its completion becomes known to it: at its
 * delivery, or at the later completion of what it waits for. That is its
 * `enteredPageAt`, and `pageOrder` its place in the page's queue, which decides
 * between transfers that enter at the same moment. Its `decidedAt` is the latest
 * eligibility among the jobs the link had chosen, its own included, when it
 * entered the page: what becomes ready after that moment changes none of those
 * choices.
 *
 * @param {LinkJob[]} jobs
 * @param {{ finish: (bits: number, startAt: number, before?: number) => number }} link - When `bits` started at
 *   `startAt` are delivered, `before` being the bits the link served before them.
 * @returns {{ transfers: Array<LinkJob & { startAt: number, deliveryAt: number, completionAt: number,
 *   enteredPageAt: number, pageOrder: number, decidedAt: number }>, pageFreeAt: number, servedBits: number }} The
 *   schedule in service order, when the page has processed the last measured fragment (0 when there is none), and
 *   the bits the link served.
 */
export function scheduleLink(jobs, link, capture) {
  const byId = new Map();
  for (const job of jobs) {
    if (byId.has(job.id)) throw new Error(`link schedule: two jobs have the id ${job.id}`);
    byId.set(job.id, job);
  }
  const previous = new Map();
  const lastOf = new Map();
  for (const job of [...jobs].sort((left, right) => left.order - right.order)) {
    if (job.stream === null || job.stream === undefined) continue;
    previous.set(job.id, lastOf.get(job.stream) ?? null);
    lastOf.set(job.stream, job.id);
  }
  // What a job's start waits for, and what its completion waits for.
  const startsAfter = new Map(jobs.map(job => [job.id, [
    ...(job.after ?? []), ...(job.release.after === undefined ? [] : [job.release.after]),
    ...(previous.get(job.id) ? [previous.get(job.id)] : [])]]));
  const completesAfter = new Map(jobs.map(job => [job.id, job.completeAfter ?? []]));
  assertAcyclic(jobs, new Map(jobs.map(job => [job.id, [...startsAfter.get(job.id), ...completesAfter.get(job.id)]])));

  const scheduled = new Map();
  const completion = new Map();
  const unfinished = [];
  const transfers = [];
  let linkFreeAt = 0;
  let pageFreeAt = 0;
  let pageOrder = 0;
  let decidedAt = 0;
  let servedBits = 0;
  const selectedFacts = capture && new Map();
  let linkPrevious = null;
  let pagePrevious = null;
  // A scheduled job completes once everything its completion waits for has: in the order they become known.
  const complete = () => {
    for (let progressed = true; progressed;) {
      progressed = false;
      for (const transfer of [...unfinished]) {
        const waits = completesAfter.get(transfer.id);
        if (!waits.every(id => completion.has(id))) continue;
        const readyAt = Math.max(transfer.deliveryAt, ...waits.map(id => completion.get(id)));
        transfer.enteredPageAt = readyAt;
        transfer.pageOrder = pageOrder++;
        transfer.decidedAt = decidedAt;
        const observed = selectedFacts?.get(transfer.id);
        if (observed) {
          capture.linkRow(transfer, { ...observed, completeAfter: waits, pagePrevious,
            pageStartAt: transfer.measured ? Math.max(readyAt, pageFreeAt) : undefined });
          selectedFacts.delete(transfer.id);
        }
        transfer.completionAt = transfer.measured ? Math.max(readyAt, pageFreeAt) + transfer.browserSeconds : readyAt;
        if (transfer.measured) pageFreeAt = transfer.completionAt;
        if (capture && transfer.measured) pagePrevious = transfer.id;
        completion.set(transfer.id, transfer.completionAt);
        unfinished.splice(unfinished.indexOf(transfer), 1);
        progressed = true;
      }
    }
  };

  while (scheduled.size < jobs.length) {
    let selected = null;
    let selectedKey = null;
    for (const job of jobs) {
      if (scheduled.has(job.id)) continue;
      const needs = startsAfter.get(job.id);
      if (!needs.every(id => completion.has(id))) continue;
      const releaseAt = Math.max(0, job.release.at ?? 0,
        ...(job.release.after === undefined ? [] : [completion.get(job.release.after)]));
      const eligibleAt = Math.max(job.readyAt, releaseAt, ...needs.map(id => completion.get(id)));
      const key = [job.release.kind === "gated" ? 1 : 0, eligibleAt, releaseAt, job.order];
      if (selectedKey === null || sortsBefore(key, selectedKey)) {
        selected = job;
        selectedKey = key;
      }
    }
    if (!selected) throw new Error("link schedule: no job can start");
    const eligibleAt = selectedKey[1];
    decidedAt = Math.max(decidedAt, eligibleAt);
    // Bytes that have all arrived are no link work: such a job is delivered when it is eligible.
    const startAt = selected.sizeBits > 0 ? Math.max(linkFreeAt, eligibleAt) : eligibleAt;
    const deliveryAt = selected.sizeBits > 0 ? link.finish(selected.sizeBits, startAt, servedBits) : eligibleAt;
    if (capture && selected.kind === "media" && capture.required(selected)) {
      selectedFacts.set(selected.id, { eligibleAt, linkPrevious, startsAfter: startsAfter.get(selected.id) });
    }
    if (selected.sizeBits > 0) {
      linkFreeAt = deliveryAt;
      servedBits += selected.sizeBits;
      if (capture) linkPrevious = selected.id;
    }
    const transfer = { ...selected, startAt, deliveryAt, completionAt: deliveryAt };
    scheduled.set(selected.id, transfer);
    transfers.push(transfer);
    unfinished.push(transfer);
    complete();
  }
  return { transfers, pageFreeAt, servedBits };
}
