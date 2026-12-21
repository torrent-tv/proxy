/**
 * @file What this host's audio readings are: the startup benchmark of the
 * packaged samples, and the readings measured on opened files for a codec no
 * sample has (torrent-tv/meta#239, design 11).
 *
 * Field 2026-12-21, `c0930.com_chijyo0073.wmv`: the sound is WMA Pro, no
 * packaged sample is WMA, and the open of every audio run was unknown for the
 * whole wait: 1 006 of 1 007 `playback readiness` lines said
 * `run-open-unavailable`. The startup of such a codec is measured once, on the
 * first input a packet-fed run of it is fed, with the definition of a packaged
 * reading.
 *
 * The one owner of the fact: every reader asks `readingsOf()` and keeps no copy.
 */

import { audioReadingFor, measureAudioStartup, readingCodecOf } from "./audio-calibration.js";
import { writeAdmittedInput } from "./AdmittedInput.js";

export class AudioReadings {
  #packaged;
  #measured = [];
  /** @type {Map<string, Promise<void>>} Each codec and operation measured or being measured, by `<codec>-><operation>`. */
  #asked = new Map();
  #logger;
  #ffmpegBin;
  #spawn;
  #now;
  #audioDescriptionOf;

  /**
   * @param {{ packaged?: object[], logger: { info: Function, warn: Function }, ffmpegBin: () => string,
   *   spawn?: Function, now?: () => number, audioDescriptionOf: (output: object) => object | null }} host - `spawn` and
   *   `now` are given to `measureAudioStartup`; left out, it uses `child_process.spawn` and `performance.now`.
   */
  constructor({ packaged = [], logger, ffmpegBin, spawn, now, audioDescriptionOf }) {
    this.#packaged = Array.isArray(packaged) ? packaged : [];
    this.#logger = logger;
    this.#ffmpegBin = ffmpegBin;
    this.#spawn = spawn;
    this.#now = now;
    this.#audioDescriptionOf = audioDescriptionOf;
  }

  /** @returns {object[]} The packaged readings, then those measured on opened files. */
  readingsOf() {
    return [...this.#packaged, ...this.#measured];
  }

  /**
   * Measure the startup of `output`'s codec and operation on `input`, piece
   * `piece` of the output, when no reading has them and none was asked for in
   * this proxy process; otherwise do nothing. A success and a failure are both
   * final for the codec and operation: a failure leaves the reading unknown and
   * is said once. `input` is released on every path, once it is written or not
   * needed.
   *
   * @param {object} output
   * @param {object} input - An admitted input this measurement holds.
   * @param {number} piece
   * @returns {Promise<void>} The measurement every ask of the same codec and operation shares.
   */
  measureFrom(output, input, piece) {
    const description = this.#audioDescriptionOf(output);
    const codec = readingCodecOf(description?.codec ?? output.file.media?.audioCodec);
    const transcode = output.spec.audio?.transcode === true;
    const key = `${codec}->${transcode ? "aac" : "copy"}`;
    if (!codec || this.#asked.has(key) || audioReadingFor(this.readingsOf(), { codec, transcode })) {
      input.release();
      return this.#asked.get(key) ?? Promise.resolve();
    }
    let written = 0;
    // What the process was written, in bytes: the `bytes` of the reading.
    const counted = stdin => ({
      write: (chunk, done) => { written += chunk.length; return stdin.write(chunk, done); },
      end: () => stdin.end(),
      once: (event, listener) => stdin.once(event, listener),
      off: (event, listener) => stdin.off(event, listener)
    });
    const where = `on the opened file "${output.file.name}" piece #${piece}`;
    const measured = Promise.resolve()
      .then(() => measureAudioStartup({ ffmpegBin: this.#ffmpegBin(), operation: transcode ? "aac" : "copy",
        write: stdin => writeAdmittedInput(input, counted(stdin)), spawn: this.#spawn, now: this.#now }))
      .catch(error => ({ failure: error.message }))
      .then(result => {
        input.release();
        if (result.failure) {
          this.#logger.warn(`audio calibration: ${key} could not be measured ${where}: ${result.failure}`);
          return;
        }
        const { speed, work, elapsed, processingSeconds, startupSeconds } = result;
        this.#measured.push({ codec, operation: transcode ? "aac" : "copy", bytes: written, durationSeconds: work,
          ...(description?.channels > 0 ? { channels: description.channels } : {}),
          ...(description?.samplingFrequency > 0 ? { samplingFrequency: description.samplingFrequency } : {}),
          speed, work, elapsed, processingSeconds, startupSeconds });
        this.#logger.info(`audio calibration: ${key} measured ${where}: startup ${startupSeconds.toFixed(3)}s, speed ${speed.toFixed(1)}x`);
      });
    this.#asked.set(key, measured);
    return measured;
  }
}
