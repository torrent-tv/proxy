/**
 * @file The media transfers on a viewer's link and the price of its next bytes
 * (torrent-tv/meta#263): S bytes will take as long as the last S bytes took.
 *
 * The newest link sample alone can be a small fast piece of sound that hides the
 * large slow piece of the picture before it. So every media transfer of the
 * page's reports is kept: the finished ones from its fragment samples, the open
 * ones by the bytes that came between two reports. Times are the page's, in
 * milliseconds, for order and durations only: they are never compared with the
 * proxy's clock.
 *
 * Pure: plain values in, the transfers and their service curve out.
 */

import { demandOfPath } from "./request-demand.js";

/**
 * Chosen, a bound on memory: in the 120 s the completion's support reaches back
 * a viewer of the saved sessions had at most 187 media transfers.
 */
export const MAX_TRANSFERS = 256;

const TRACKS = ["video", "audio"];

/** @typedef {{ startedAt: number, endedAt: number, bytes: number, open: boolean }} Transfer */

/**
 * What is seen of an open request after a report: its stretch begins at the
 * first report with bytes of it and has the bytes that came after that one. A
 * request whose received bytes went down began again.
 *
 * @param {{ receivedBytes: number, first: { at: number, bytes: number } | null } | undefined} before
 * @param {number} receivedBytes
 * @param {number} at - When the report was made.
 * @returns {{ receivedBytes: number, first: { at: number, bytes: number } | null, stretch: Transfer | null }}
 */
function seenOf(before, receivedBytes, at) {
  const kept = before && receivedBytes >= before.receivedBytes ? before.first : null;
  const first = kept ?? (receivedBytes > 0 ? { at, bytes: receivedBytes } : null);
  return { receivedBytes, first, stretch: first && at > first.at
    ? { startedAt: first.at, endedAt: at, bytes: receivedBytes - first.bytes, open: true } : null };
}

/** The media transfers on one viewer's link: one link carries every output. */
export class LinkTransfers {
  #clockEpoch = null;

  /** The finished transfers, earliest end first. @type {Transfer[]} */
  #finished = [];

  /** The open media requests of the last report, by id. @type {Map<string, ReturnType<typeof seenOf>>} */
  #open = new Map();

  /** The page's epoch its samples are counted in. @type {string | null} */
  #epoch = null;

  /** The page's `appendEpoch` whose open requests are kept: each numbers its attempts from 1. @type {string | null} */
  #reporter = null;

  /** The most samples of each track a report has counted in that epoch. */
  #operations = { video: 0, audio: 0 };

  /**
   * Keep the fragment samples a report has and the reports before it did not: the newest of as many as the count of
   * samples rose above the most counted before. A sample without both times, or with no time between them, is not used.
   *
   * @param {object} report
   * @param {number | null} report.clockEpoch - The page clock's.
   * @param {string} report.epoch - The page's epoch the samples are counted in.
   * @param {number} report.snapshotAt - When the report was made: the samples' ages are counted back from it.
   * @param {object} report.service - The validated `fragmentService` of the report.
   * @returns {void}
   */
  noteFragments({ clockEpoch, epoch, snapshotAt, service }) {
    if (!this.#onClock(clockEpoch)) return;
    if (epoch !== this.#epoch) {
      this.#epoch = epoch;
      this.#operations = { video: 0, audio: 0 };
    }
    const added = TRACKS.flatMap(track => {
      const { operations, samples } = service[track].media;
      const count = operations - this.#operations[track];
      this.#operations[track] = Math.max(this.#operations[track], operations);
      return count > 0 ? samples.slice(-count) : [];
    });
    this.#keep(added.flatMap(({ bytes, eventAgesMs: { loadFirstByte, loadEnd } }) =>
      loadFirstByte !== null && loadEnd !== null && loadFirstByte > loadEnd
        ? [{ startedAt: snapshotAt - loadFirstByte, endedAt: snapshotAt - loadEnd, bytes, open: false }] : []));
  }

  /**
   * Keep what a report shows of the open media requests. The stretch of a completed one goes, as its fragment's sample
   * stands in its place; of one that ended any other way it is kept; of one the report no longer lists it goes, as the
   * page may have completed it. Another reporter counts its attempts from 1 again, so its requests are none of those
   * seen before: what was seen of those goes.
   *
   * @param {object} report
   * @param {number | null} report.clockEpoch - The page clock's.
   * @param {string | null} report.epoch - The reporter's: the page's `appendEpoch`, null when the report states none.
   * @param {number} report.snapshotAt - When the page made its lists.
   * @param {object[]} report.open - The validated open requests of `requestDemand`.
   * @param {object[]} report.closed - The validated closed ones.
   * @returns {void}
   */
  noteRequests({ clockEpoch, epoch, snapshotAt, open, closed }) {
    if (!this.#onClock(clockEpoch)) return;
    if (epoch !== this.#reporter) {
      this.#reporter = epoch;
      this.#open = new Map();
    }
    this.#keep(closed.flatMap(({ id, outcome }) => {
      const stretch = outcome === "completed" ? null : this.#open.get(id)?.stretch;
      return stretch ? [{ ...stretch, open: false }] : [];
    }));
    this.#open = new Map(open.filter(({ path }) => demandOfPath(path)?.kind === "media")
      .map(({ id, receivedBytes }) => [id, seenOf(this.#open.get(id), receivedBytes, snapshotAt)]));
  }

  /** The transfers kept, the finished ones and those still open. @returns {Transfer[]} */
  readings() {
    const open = [...this.#open.values()].flatMap(({ stretch }) => stretch ? [stretch] : []);
    return [...this.#finished, ...open].map(transfer => ({ ...transfer }));
  }

  /** Whether a report of this page clock is taken: another clock lets all go, and a report with none states no times. */
  #onClock(clockEpoch) {
    if (!Number.isFinite(clockEpoch)) return false;
    if (clockEpoch !== this.#clockEpoch) {
      this.#clockEpoch = clockEpoch;
      this.#finished = [];
      this.#open = new Map();
      this.#epoch = null;
    }
    return true;
  }

  #keep(transfers) {
    if (transfers.length === 0) return;
    this.#finished = [...this.#finished, ...transfers]
      .sort((left, right) => left.endedAt - right.endedAt).slice(-MAX_TRANSFERS);
  }
}

/**
 * The link's service curve as a replay of its transfers. Each is laid from its
 * first byte to its last with its bytes spread evenly; going back from the
 * newest moment, only over the time at least one was on the link, D(S) is the
 * time passed when S bytes are covered. Past the kept bytes it goes on at their
 * overall rate. The jobs of the link are one run of bytes in it: a job of `b`
 * bytes after `s` served takes D(s + b) - D(s).
 *
 * @param {Transfer[]} [transfers]
 * @returns {{ finish: (bits: number, startAt: number, before?: number) => number,
 *   replayOf: (servedBits: number) => object } | null} Null when no transfer that took time brought bytes. `replayOf`
 *   states what the link was priced from, for `servedBits` scheduled on it.
 */
export function replayCurve(transfers = []) {
  const timed = transfers.filter(({ startedAt, endedAt }) => endedAt > startedAt);
  // Both ends of each transfer, newest first, with what each does to the link going back in time.
  const edges = timed.flatMap(({ startedAt, endedAt, bytes }) => {
    const rate = bytes / (endedAt - startedAt);
    return [{ at: endedAt, rate, count: 1 }, { at: startedAt, rate: -rate, count: -1 }];
  }).sort((left, right) => right.at - left.at);
  // The stretches with a transfer on the link, newest first, each with what was covered before it.
  const steps = [];
  let onLink = 0;
  let rate = 0;
  let covered = 0;
  let busyMs = 0;
  for (let index = 0; index + 1 < edges.length; index += 1) {
    onLink += edges[index].count;
    // With nothing on the link the rate is 0 again, whatever the rounding of the sums left of it.
    rate = onLink > 0 ? Math.max(0, rate + edges[index].rate) : 0;
    const ms = edges[index].at - edges[index + 1].at;
    if (onLink === 0 || ms === 0) continue;
    steps.push({ rate, bytesBefore: covered, msBefore: busyMs });
    covered += rate * ms;
    busyMs += ms;
  }
  if (!(covered > 0)) return null;
  const secondsOf = bytes => {
    if (!(bytes > 0)) return 0;
    if (bytes > covered) return bytes / covered * busyMs / 1000;
    const step = steps.findLast(({ bytesBefore }) => bytesBefore < bytes);
    return (step.msBefore + (bytes - step.bytesBefore) / step.rate) / 1000;
  };
  return {
    finish: (bits, startAt, before = 0) =>
      Math.max(0, startAt) + secondsOf((before + bits) / 8) - secondsOf(before / 8),
    replayOf: servedBits => ({
      transfers: transfers.length,
      open: transfers.filter(transfer => transfer.open).length,
      heldBytes: transfers.reduce((sum, transfer) => sum + transfer.bytes, 0),
      busySeconds: busyMs / 1000,
      scheduledBytes: servedBits / 8,
      scheduledSeconds: secondsOf(servedBits / 8)
    })
  };
}
