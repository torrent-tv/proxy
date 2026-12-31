import { setImmediate as nextTurn } from "node:timers/promises";
import { inTurns } from "../../utils/take-turns.js";

/**
 * What the forecast is told of the media in stored pieces.
 *
 * A piece is read when it closes, and the store keeps what was read with its
 * bytes. A piece with nothing kept was left by an earlier life of the process
 * or named by the `hls` muxer itself; it is read here, once, after the answer
 * that asked for it and in turns with other work. Read inside the answer such
 * pieces held the thread for 500 to 760 ms at a time (Home Assistant, proxy
 * 2.121.2, torrent-tv/meta#574).
 *
 * A piece whose bytes gave no ranges is not read again while they are the same;
 * one that could not be read is asked for again by the next answer.
 *
 * One piece is read at a time for the whole process, in the order they were
 * asked for, and none for an output that is gone.
 */
export class StoredPieceRanges {
  /** Pieces asked for and not read yet, the one being read among them. @type {Map<string, { address: string, index: number, where: object }>} */
  #asked = new Map();
  #reading = false;
  #files;
  #isLive;
  #logger;

  /**
   * @param {object} params
   * @param {() => { keptRangesOf: Function, mediaRangeSteps: Function }} params.files - The store's readings.
   * @param {(address: string) => boolean} params.isLive - Whether an output still stands on this address.
   * @param {{ info: Function, warn: Function }} params.logger
   */
  constructor({ files, isLive, logger }) {
    this.#files = files;
    this.#isLive = isLive;
    this.#logger = logger;
  }

  /**
   * The media intervals kept for a piece, or undefined while they are unknown.
   *
   * @param {string} address
   * @param {number} index
   * @param {{ startSeconds?: number }} where
   * @returns {object | undefined}
   */
  of(address, index, where) {
    const kept = this.#files().keptRangesOf(address, index);
    if (kept) return kept.ranges;
    const id = `${index} ${address}`;
    if (!this.#asked.has(id)) this.#asked.set(id, { address, index, where });
    if (!this.#reading) void this.#readAsked();
    return undefined;
  }

  async #readAsked() {
    this.#reading = true;
    const startedAt = performance.now();
    let read = 0;
    // What is asked for meanwhile joins the end of the same walk.
    for (const [id, piece] of this.#asked) {
      await nextTurn();
      try {
        if (await inTurns(this.#steps(piece))) read += 1;
      } catch (error) {
        this.#logger.warn(`encode: could not read stored piece ${piece.index} of ${piece.address}: ` +
          `${error instanceof Error ? error.message : String(error)}`);
      }
      this.#asked.delete(id);
    }
    this.#reading = false;
    if (read > 0) {
      this.#logger.info(`encode: read ${read} stored piece(s) for the forecast in ` +
        `${Math.round(performance.now() - startedAt)}ms, in turns with other work`);
    }
  }

  /** One piece's reading, left where its output has gone. Answers whether its ranges were read here and are kept. */
  *#steps({ address, index, where }) {
    // Its output has gone, or it was read meanwhile by the closing of the piece beside it or published again.
    if (!this.#isLive(address) || this.#files().keptRangesOf(address, index)) return false;
    const steps = this.#files().mediaRangeSteps(address, index, where);
    while (this.#isLive(address)) {
      const { done, value } = steps.next();
      if (done) return Boolean(value) && this.#files().keptRangesOf(address, index)?.ranges === value;
      yield;
    }
    return false;
  }
}
