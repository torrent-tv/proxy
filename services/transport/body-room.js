/**
 * @file Whether the memory free at this moment holds what a request needs: its body, or what the parser builds from what
 * a torrent states (torrent-tv/meta#588). One `BodyRoom` serves the process. It owns what the requests in progress were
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

/*
 * The points of openspec change `torrent-room-by-values`, design.md, "The need": [values stated, memory they need
 * besides the body]. The first is the largest real `.torrent`, whose values are in the need of a body already; then
 * two real ones and built ones.
 */
const VALUE_POINTS = [
  [2_355, 0],
  [34_141, 217_140_958],
  [64_741, 380_736_485],
  [105_011, 560_755_702],
  [180_011, 746_016_857],
  [600_013, 2_209_600_012],
  [2_000_013, 4_059_352_421]
];

/** The heap of a thread that one value needs: the same design, "The heap". */
const HEAP_PER_VALUE = 594;

/*
 * What is not in proportion to the values: the same design, "What is not in proportion to the values". The bytes of
 * names copied into the files, and the keys that are numbers.
 */
const MEMORY_PER_NAME_BYTE = 16.04;
const HEAP_PER_NAME_BYTE = 2.16;
const MEMORY_PER_NUMBER_KEY = 103_984;
const HEAP_PER_NUMBER_KEY = 18_314;
/** The bytes of names of the torrent with 2355 values, which are in the need of a body: the same section. */
const MEASURED_NAME_BYTES = 3_330;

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
/** @param {number} values */
export const valuesNeed = (values) => Math.ceil(needOf(VALUE_POINTS, values));

/** The largest size whose need is at most `room`: `needOf` read the other way. */
const sizeWithin = (points, room) => Math.floor(needOf(points.map(([size, need]) => [need, size]), room));

const KIB = 1024;
const MIB = 1024 * 1024;
// In a line the need and what is promised are rounded up and the free memory down, so a verdict is never contradicted.
const needMib = (bytes) => Math.ceil(bytes / MIB);
const freeMib = (bytes) => Math.floor(bytes / MIB);
const statedKib = (bytes) => `${Math.round(bytes / KIB)} KiB stated`;

export class BodyRoom {
  /** How long a body may take to arrive, for the HTTP server's own check. */
  arrivalMs = PARTIAL_REQUEST_TTL_MS;
  /** @type {Set<{ need: number, heapNeed: number }>} */
  #promises = new Set();
  #freeBytes;
  #heapBytes;
  #logger;

  /**
   * @param {{ freeBytes: () => number, heapBytes: () => number,
   *   logger: import("../../utils/logger.js").ProxyLogger }} ports - `heapBytes` is the room left in the heap.
   */
  constructor({ freeBytes, heapBytes, logger }) {
    this.#freeBytes = freeBytes;
    this.#heapBytes = heapBytes;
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
   * The same for what a received torrent states, which also has to fit in the heap. Taken without a reading: a
   * torrent that needs nothing besides its body, and one that needs, body included, no more than a body that is always
   * taken.
   *
   * @param {{ values: number, numberKeys: number, nameBytes: number }} stated - As `readStated` returns it.
   * @param {number} sourceBytes - The length of the torrent's text as sent.
   * @returns {(() => void) | null}
   */
  takeValues({ values, numberKeys, nameBytes }, sourceBytes) {
    const names = Math.max(0, nameBytes - MEASURED_NAME_BYTES);
    const need = Math.ceil(valuesNeed(values) + names * MEMORY_PER_NAME_BYTE + numberKeys * MEMORY_PER_NUMBER_KEY);
    if (need === 0 || bodyNeed(sourceBytes) + need <= bodyNeed(MAX_DC_MESSAGE_BYTES)) return () => {};
    const heapNeed = Math.ceil(values * HEAP_PER_VALUE + names * HEAP_PER_NAME_BYTE + numberKeys * HEAP_PER_NUMBER_KEY);
    const what = `values of a torrent of ${Math.round(sourceBytes / KIB)} KiB`;
    let stated = `${values} stated`;
    if (numberKeys > 0) stated += `, ${numberKeys} of them keys that are numbers`;
    if (names > 0) stated += `, names copied to ${needMib(nameBytes)} MiB`;
    return this.#promise(need, what, stated, heapNeed);
  }

  /**
   * The longest body and the most values of a torrent that would be taken now, each asked for alone: the values without
   * the need of the text's own length, of its names and of its keys that are numbers. A torrent above either is refused.
   * A body of one data-channel message is always taken, so neither number is below what its need has room for.
   *
   * @returns {{ bodyBytes: number, values: number }}
   */
  largest() {
    const always = bodyNeed(MAX_DC_MESSAGE_BYTES);
    const room = Math.max(this.#freeBytes() - this.#promised(), always);
    const inHeap = Math.floor((this.#heapBytes() - this.#promisedHeap()) / HEAP_PER_VALUE);
    return {
      bodyBytes: sizeWithin(BODY_POINTS, room),
      values: Math.max(sizeWithin(VALUE_POINTS, always), Math.min(sizeWithin(VALUE_POINTS, room), inHeap))
    };
  }

  /** @returns {number} The memory promised to the requests in progress. */
  #promised() {
    return [...this.#promises].reduce((sum, { need }) => sum + need, 0);
  }

  /** @returns {number} The same of the heap. */
  #promisedHeap() {
    return [...this.#promises].reduce((sum, { heapNeed }) => sum + heapNeed, 0);
  }

  /**
   * Whether the free memory holds `need`, and the heap `heapNeed`, beside what is promised. A refusal is logged here.
   *
   * @param {number} need
   * @param {string} what
   * @param {string} stated - What the need was read from, for the log.
   * @param {number} [heapNeed] - 0 for a body, which is not compared with the heap.
   * @returns {{ free: number, line: string } | null} The reading and its line without a verdict; null when refused.
   */
  #judge(need, what, stated, heapNeed = 0) {
    const free = this.#freeBytes();
    const promised = this.#promised();
    let line = `[body] ${what}: ${stated}, needs ${needMib(need)} MiB; ${freeMib(free)} MiB free, ` +
      `${needMib(promised)} MiB promised to ${this.#promises.size} other(s)`;
    let fits = need <= free - promised;
    if (heapNeed > 0) {
      const heap = this.#heapBytes() - this.#promisedHeap();
      line += `; ${needMib(heapNeed)} of ${freeMib(heap)} MiB of heap`;
      fits = fits && heapNeed <= heap;
    }
    if (!fits) {
      this.#logger.warn(`${line}: refused`);
      return null;
    }
    return { free, line };
  }

  /**
   * @param {number} need
   * @param {string} what
   * @param {string} stated - As for `#judge`.
   * @param {number} [heapNeed] - As for `#judge`.
   * @returns {(() => void) | null}
   */
  #promise(need, what, stated, heapNeed = 0) {
    const judged = this.#judge(need, what, stated, heapNeed);
    if (!judged) return null;
    const { free, line } = judged;
    const kept = { need, heapNeed };
    this.#promises.add(kept);
    this.#logger.info(`${line}: taken`);
    return () => {
      if (!this.#promises.delete(kept)) return;
      this.#logger.info(`[body] ${what}: ended, ${freeMib(free)} MiB free when taken, ` +
        `${freeMib(this.#freeBytes())} MiB now`);
    };
  }
}
