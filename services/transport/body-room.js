/**
 * @file Whether the memory free at this moment holds what a request needs: its body, or the lists made of the files a
 * torrent has (torrent-tv/meta#588). One `BodyRoom` serves the process. It owns what the requests in progress were
 * promised and keeps no copy of the free memory, which is read anew for each question.
 */

import { MAX_DC_MESSAGE_BYTES } from "./webrtc-manager.js";

/** How long the whole body of a request may take to arrive. */
export const PARTIAL_REQUEST_TTL_MS = 60_000;

/*
 * The measured points of openspec change `body-by-free-memory`, design.md, "Measurements": Node 24.23.0, 2026-12-29,
 * the median growth of the highest resident memory of the main thread and of the torrent thread, added.
 */

/** [body bytes, memory it needs]: the largest real `.torrent` of 574, then built one-film torrents. */
const BODY_POINTS = [
  [925_204, 139_587_596],
  [2_097_064, 231_493_928],
  [5_592_316, 411_379_420],
  [11_184_716, 690_371_892],
  [16_777_120, 912_101_832],
  [32_156_240, 1_263_336_280]
];

/** [files listed, memory they need besides the body]: two real torrents, then built ones of their shape. */
const FILE_POINTS = [
  [5_686, 217_140_958],
  [10_786, 380_736_485],
  [30_000, 746_016_857],
  [100_000, 1_195_959_361],
  [300_000, 1_972_654_759]
];

/**
 * The need at `x`: between two points on their line, below the first and above the last by the ratio of that point.
 *
 * @param {number[][]} points - [size, need], by size.
 * @param {number} x
 * @returns {number}
 */
export function needOf(points, x) {
  const above = points.findIndex(([size]) => size >= x);
  if (above <= 0) {
    const [size, need] = points.at(above);
    return (x * need) / size;
  }
  const [lowSize, lowNeed] = points[above - 1];
  const [highSize, highNeed] = points[above];
  return lowNeed + (highNeed - lowNeed) * ((x - lowSize) / (highSize - lowSize));
}

/** @param {number} bytes */
export const bodyNeed = (bytes) => Math.ceil(needOf(BODY_POINTS, bytes));
/** @param {number} files */
export const filesNeed = (files) => Math.ceil(needOf(FILE_POINTS, files));

const KIB = 1024;
const MIB = 1024 * 1024;
// In a line the need and what is promised are rounded up and the free memory down, so a verdict is never contradicted.
const needMib = (bytes) => Math.ceil(bytes / MIB);
const freeMib = (bytes) => Math.floor(bytes / MIB);
const statedKib = (bytes) => `${Math.round(bytes / KIB)} KiB stated`;

export class BodyRoom {
  /** How long a body may take to arrive, for the HTTP server's own check. */
  arrivalMs = PARTIAL_REQUEST_TTL_MS;
  /** @type {Set<{ need: number }>} */
  #promises = new Set();
  #freeBytes;
  #logger;

  /**
   * @param {{ freeBytes: () => number, logger: import("../../utils/logger.js").ProxyLogger }} ports
   */
  constructor({ freeBytes, logger }) {
    this.#freeBytes = freeBytes;
    this.#logger = logger;
  }

  /**
   * A body no longer than one data-channel message is always taken: the channel has handed a message of that length
   * to the process before any code here sees it.
   *
   * @param {number} bodyBytes - The stated length.
   * @param {string} what - Who asks, for the log, already escaped.
   * @returns {(() => void) | null} Gives the promise back; null when there is no room.
   */
  take(bodyBytes, what) {
    if (bodyBytes <= MAX_DC_MESSAGE_BYTES) return () => {};
    return this.#promise(bodyNeed(bodyBytes), what, statedKib(bodyBytes));
  }

  /**
   * A body that is on its way. Nothing is promised for it until it is whole; what has arrived is already missing from
   * the free memory. The question is asked again each time as many bytes have arrived as one message may have: what is
   * never judged needs no question of its own.
   *
   * @param {number} bodyBytes - The stated length.
   * @param {string} what - Who asks, for the log, already escaped.
   * @returns {{ add: (bytes: number) => boolean, whole: () => (() => void) | null } | null} null when there is no
   *   room. `add` is told of arrived bytes and is false when there is no room any more; `whole` is `take`.
   */
  expect(bodyBytes, what) {
    const whole = () => this.take(bodyBytes, what);
    if (bodyBytes <= MAX_DC_MESSAGE_BYTES) return { add: () => true, whole };
    const need = bodyNeed(bodyBytes);
    const stated = statedKib(bodyBytes);
    if (!this.#judge(need, what, stated)) return null;
    let here = 0;
    let hereWhenAsked = 0;
    return {
      add: (bytes) => {
        here += bytes;
        if (here - hereWhenAsked < MAX_DC_MESSAGE_BYTES) return true;
        hereWhenAsked = here;
        return this.#judge(need, what, `${stated}, ${Math.round(here / KIB)} KiB here`) !== null;
      },
      whole
    };
  }

  /**
   * The same for the files a received torrent lists. Taken without a reading: a torrent that lists none, and one that
   * needs, body and files together, no more than a body that is always taken.
   *
   * @param {number} files - How many the torrent lists.
   * @param {number} sourceBytes - The length of the torrent's text as sent.
   * @returns {(() => void) | null}
   */
  takeFiles(files, sourceBytes) {
    if (files === 0) return () => {};
    const need = filesNeed(files);
    if (bodyNeed(sourceBytes) + need <= bodyNeed(MAX_DC_MESSAGE_BYTES)) return () => {};
    return this.#promise(need, `files of a torrent of ${Math.round(sourceBytes / KIB)} KiB`, `${files} listed`);
  }

  /**
   * Whether the free memory holds `need` beside what is promised. A refusal is logged here.
   *
   * @param {number} need
   * @param {string} what
   * @param {string} stated - What the need was read from, for the log.
   * @returns {{ free: number, line: string } | null} The reading and its line without a verdict; null when refused.
   */
  #judge(need, what, stated) {
    const free = this.#freeBytes();
    let promised = 0;
    for (const other of this.#promises) promised += other.need;
    const line = `[body] ${what}: ${stated}, needs ${needMib(need)} MiB; ${freeMib(free)} MiB free, ` +
      `${needMib(promised)} MiB promised to ${this.#promises.size} other(s)`;
    if (need > free - promised) {
      this.#logger.warn(`${line}: refused`);
      return null;
    }
    return { free, line };
  }

  /**
   * @param {number} need
   * @param {string} what
   * @param {string} stated - As for `#judge`.
   * @returns {(() => void) | null}
   */
  #promise(need, what, stated) {
    const judged = this.#judge(need, what, stated);
    if (!judged) return null;
    const { free, line } = judged;
    const kept = { need };
    this.#promises.add(kept);
    this.#logger.info(`${line}: taken`);
    return () => {
      if (!this.#promises.delete(kept)) return;
      this.#logger.info(`[body] ${what}: ended, ${freeMib(free)} MiB free when taken, ` +
        `${freeMib(this.#freeBytes())} MiB now`);
    };
  }
}
