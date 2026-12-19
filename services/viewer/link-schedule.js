/**
 * @file The viewer's link as one machine: which transfer is delivered when.
 *
 * The page's requests of one viewer share one path to the proxy, so every
 * transfer (a media fragment, an init segment, a playlist, a probe) is a job on
 * one link. Pure: jobs and the link's service integral in, the schedule out.
 */

/**
 * Serve each stream's fragments in order on one shared link, starting the
 * earliest released fragment whenever the link becomes free.
 *
 * hls.js 1.7.5 asks for a stream's next fragment only after the previous one
 * is buffered (a stream controller leaves `PARSED` for `IDLE` in
 * `onFragBuffered`, through `fragBufferedComplete`), so a stream is free again
 * when the page has processed its fragment. The link is free once the bytes are delivered: the other
 * stream uses it meanwhile.
 *
 * The page's processing is one service for both streams: it processes one
 * fragment at a time, in the order the fragments are delivered, so a fragment
 * waits for the page while the page processes another stream's. A fragment of
 * a track with no measured rate is charged nothing and does not wait for the
 * page.
 *
 * @param {Array<{ trackIndex: number, segment: object, sizeBits: number, readyAt: number,
 *   order: number, measured: boolean, browserSeconds: number }>} jobs
 * @param {{ finish: (bits: number, startAt: number) => number }} link
 * @returns {{ transfers: object[], pageFreeAt: number }} The schedule, and when the page has processed
 *   the last measured fragment (0 when there is none).
 */
export function scheduleLink(jobs, link) {
  const queues = new Map();
  for (const job of jobs) {
    const queue = queues.get(job.trackIndex) ?? [];
    queue.push(job);
    queues.set(job.trackIndex, queue);
  }
  const served = new Map();
  const trackFreeAt = new Map();
  const transfers = [];
  let linkFreeAt = 0;
  let pageFreeAt = 0;
  while (transfers.length < jobs.length) {
    let selected = null;
    let selectedReadyAt = Number.POSITIVE_INFINITY;
    for (const [trackIndex, queue] of queues) {
      const nextIndex = served.get(trackIndex) ?? 0;
      const job = queue[nextIndex];
      if (!job) continue;
      const readyAt = Math.max(job.readyAt, trackFreeAt.get(trackIndex) ?? 0);
      if (readyAt < selectedReadyAt || readyAt === selectedReadyAt && (selected === null || job.order < selected.order)) {
        selected = job;
        selectedReadyAt = readyAt;
      }
    }
    if (!selected) break;
    const deliveryAt = link.finish(selected.sizeBits, Math.max(linkFreeAt, selectedReadyAt));
    let completionAt = deliveryAt;
    if (selected.measured) {
      completionAt = Math.max(deliveryAt, pageFreeAt) + selected.browserSeconds;
      pageFreeAt = completionAt;
    }
    transfers.push({ ...selected, deliveryAt, completionAt });
    served.set(selected.trackIndex, (served.get(selected.trackIndex) ?? 0) + 1);
    trackFreeAt.set(selected.trackIndex, completionAt);
    linkFreeAt = deliveryAt;
  }
  return { transfers, pageFreeAt };
}
