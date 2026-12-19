/**
 * @file The speed readings of each output's runs, in the order the runs
 * measured them, over the start forecast's horizon (torrent-tv/meta#178).
 *
 * A run announces a reading at each closed piece; the forecast summarizes the
 * whole window on each poll. Two runs of one output can announce out of order —
 * each reading carries the time of its own run's last progress report — so the
 * window is kept in the order the readings were TAKEN, and two taken in the
 * same millisecond are two readings. The forecast used to take only the newest
 * reading of a run alive when it asked: on a cold start on Home Assistant the
 * runs were three pieces long and ended between its polls, and of the readings
 * 0.78, 1.80, 2.25, 2.84 and 2.69x it got 0.78 and 2.69x, and held the picture
 * on 0.78x for 13 s (r37).
 */

export class SpeedReadings {
  /** @type {WeakMap<object, Array<{ speed: number, at: number, workSeconds?: number, workingSeconds?: number,
   * captureOwner?: string, captureClock?: string, captureClockEpoch?: number,
   * captureStartedAtMonotonic?: number, captureCompletedAtMonotonic?: number, fromClosedPiece?: boolean,
   * scopeOutputs?: string[] | null }>>} */
  #byOutput = new WeakMap();
  #keepMs;

  /** @param {number} keepSeconds - How far back a reading is kept: the forecast's horizon. */
  constructor(keepSeconds) {
    this.#keepMs = Math.max(0, keepSeconds) * 1000;
  }

  /**
   * @param {object} output
   * @param {{ speed: number, at: number, workSeconds?: number, workingSeconds?: number,
   * captureOwner?: string, captureClock?: string, captureClockEpoch?: number,
   * captureStartedAtMonotonic?: number, captureCompletedAtMonotonic?: number, fromClosedPiece?: boolean,
   * scopeOutputs?: string[] | null } | null} reading - `scopeOutputs` is the outputs running while it was taken,
   *   one entry per run, or null when that set changed during it (torrent-tv/meta#257).
   */
  note(output, reading) {
    if (!output || !(reading?.speed > 0) || !Number.isFinite(reading.at)) return;
    let readings = this.#byOutput.get(output);
    if (!readings) this.#byOutput.set(output, readings = []);
    let place = readings.length;
    while (place > 0 && readings[place - 1].at > reading.at) place -= 1;
    const sample = { speed: reading.speed, at: reading.at };
    for (const key of ["captureOwner", "captureClock", "captureClockEpoch", "captureStartedAtMonotonic",
      "captureCompletedAtMonotonic"]) {
      if (reading[key] !== undefined) sample[key] = reading[key];
    }
    if (typeof reading.fromClosedPiece === "boolean") sample.fromClosedPiece = reading.fromClosedPiece;
    // The set as it was: a copy, so the caller's array changing later does not change the reading.
    if (Array.isArray(reading.scopeOutputs)) sample.scopeOutputs = reading.scopeOutputs.map(String);
    else if (reading.scopeOutputs === null) sample.scopeOutputs = null;
    if (Number.isFinite(reading.workSeconds) && reading.workSeconds > 0 &&
        Number.isFinite(reading.workingSeconds) && reading.workingSeconds > 0) {
      Object.assign(sample, { workSeconds: reading.workSeconds, workingSeconds: reading.workingSeconds });
    }
    readings.splice(place, 0, sample);
    const cutoff = readings.at(-1).at - this.#keepMs;
    // As the forecast's own trend keeps them: the newest one before the horizon stays.
    while (readings.length > 1 && readings[1].at <= cutoff) readings.shift();
  }

  /**
   * @param {object} output
   * @returns {Array<{ speed: number, at: number, workSeconds?: number, workingSeconds?: number }>} The readings in measurement order.
   */
  windowOf(output) {
    return [...(this.#byOutput.get(output) ?? [])];
  }
}
