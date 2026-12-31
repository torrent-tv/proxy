/**
 * @file What starting and stopping an encoder costs on THIS host.
 *
 * Two figures, and both are terms in the one decision anybody makes about a
 * running encoder: let it drive on through material that already exists, or
 * stop it and start another where the material is missing.
 *
 * Before this file neither was measured here. The start was a single reading
 * taken once on one machine and written into the code as a constant; the stop
 * and the wait for the first output were not counted at all, so the comparison
 * priced only one side of itself and always answered the same way.
 *
 * Readings are kept and read as their median: one starved start must not decide
 * the rule, and a host that has since become busy must be able to change the
 * answer.
 */

import { medianOf } from "../../utils/median.js";

/**
 * How many recent readings a figure is taken from. The same reasoning as the
 * other learned figures in this proxy: long enough that one reading does not
 * move the answer, short enough that the answer still follows the host.
 */
const RECENT_READINGS = 20;

export class RunCosts {
  /** How long dying took, in milliseconds. @type {number[]} */
  #dying = [];

  /** How long the first output took to appear, in milliseconds. @type {number[]} */
  #firstOutput = [];

  /**
   * What this host was measured to do at startup, before any viewer existed.
   *
   * WITHOUT IT BOTH FIGURES ARE ZERO AT A COLD OPEN, and zero does not read as
   * "not measured" — it reads as "free". The whole comparison the plan makes is
   * between leaving an encoder where it stands, which costs the remainder of its
   * warm-up, and moving it, which costs the killing plus a warm-up from the
   * beginning. Subtract one from the other and what is left is the killing plus
   * the time the run has already lived — the warm-up a move throws away. Set the
   * warm-up to zero and that difference collapses to zero as well: keeping and
   * moving cost exactly the same, the tie falls to position, and any advantage
   * however small wins. Field 2026-09-08: an encoder moved between two adjacent
   * numbers every half second, produced nothing, and was killed each time.
   *
   * Readings from real runs replace it as they arrive; this is where the plan
   * starts from, not where it stays.
   *
   * @type {{ firstByteWaitSec: number, killCostSec: number } | null}
   */
  #atStartup = null;

  /**
   * Take what the startup measurement found on this host.
   *
   * @param {{ firstByteWaitSec: number, killCostSec: number } | null} measured
   * @returns {void}
   */
  noteStartup(measured) {
    this.#atStartup =
      Number.isFinite(measured?.firstByteWaitSec) && measured.firstByteWaitSec > 0
        ? { firstByteWaitSec: measured.firstByteWaitSec, killCostSec: Math.max(0, measured.killCostSec ?? 0) }
        : null;
  }

  /**
   * Take the two readings a finished run carries. Either may be absent — a run
   * that was never told to stop did not die on command, and one that produced
   * nothing has no first output — and an absent reading is not a zero.
   *
   * @param {{ dyingMs?: number | null, firstOutputMs?: number | null,
   *   livedMs?: number | null }} ended - `livedMs` is how long a run that
   *   produced NOTHING was alive, which is a lower bound on the first output.
   */
  note(ended) {
    // A RUN THAT PRODUCED NOTHING IS A MEASUREMENT TOO — of a lower bound. It
    // says the first output takes at least as long as this run lived, which is
    // a fact and not an estimate, and it is the only reading a thrash can
    // supply: every run in one is killed before it finishes anything.
    //
    // Without it the figure that prices a move could only ever be learned from
    // runs that survived, so the state in which moves are ruinous was exactly
    // the state in which their cost stayed unknown.
    // Its pauses are left out: a pause is our decision, not what a start costs.
    const livedWorking = Number(ended?.livedMs) - Math.max(0, Number(ended?.stoppedMs) || 0);
    if (!Number.isFinite(ended?.firstOutputMs) && Number.isFinite(livedWorking) && livedWorking > 0) {
      RunCosts.#keep(this.#firstOutput, livedWorking);
    }
    if (Number.isFinite(ended?.dyingMs)) {
      RunCosts.#keep(this.#dying, /** @type {number} */ (ended.dyingMs));
    }
    if (Number.isFinite(ended?.firstOutputMs)) {
      RunCosts.#keep(this.#firstOutput, /** @type {number} */ (ended.firstOutputMs));
    }
  }

  /**
   * How long an encoder took to open one output's input, in seconds:
   * from its spawn to the name of its first closed piece, less that piece's
   * encoding and any pause (torrent-tv/meta#184). Kept per output, beside the
   * host's time to first output above and apart from it: the two are related
   * and not the same quantity, and the stretch of an original input is sized
   * from this one.
   *
   * @type {Map<string, number[]>}
   */
  #opens = new Map();

  /**
   * @param {string} address
   * @param {number} seconds
   */
  noteOpen(address, seconds) {
    if (!address || !Number.isFinite(seconds) || seconds < 0) return;
    const readings = this.#opens.get(address) ?? [];
    RunCosts.#keep(readings, seconds);
    this.#opens.set(address, readings);
  }

  /**
   * The open of this output: its own readings' median where it has any; else
   * the host's startup reading of spawn to first piece, said to be an
   * approximation — it opened a generated picture, not this file; else null.
   *
   * @param {string} address
   * @returns {{ seconds: number, measured: boolean } | null}
   */
  openOf(address) {
    const own = medianOf(this.#opens.get(address) ?? []);
    if (own !== null) return { seconds: own, measured: true };
    const startup = this.#atStartup?.firstByteWaitSec;
    return Number.isFinite(startup) && startup > 0 ? { seconds: startup, measured: false } : null;
  }

  /**
   * The most an output's open can have taken: a run's time to its first piece,
   * where that piece's encoding is not known apart from it (`run-open.js`).
   * Kept beside the opens and never among them: a stretch is not sized from it.
   *
   * @type {Map<string, number>}
   */
  #opensAtMost = new Map();

  /**
   * @param {string} address
   * @param {number} seconds
   */
  noteOpenAtMost(address, seconds) {
    if (!address || !Number.isFinite(seconds) || seconds < 0) return;
    this.#opensAtMost.set(address, seconds);
  }

  /**
   * @param {string} address
   * @returns {number | null} The latest run's; null where none was noted.
   */
  openAtMostOf(address) {
    return this.#opensAtMost.get(address) ?? null;
  }

  /** @param {string} address */
  forgetOpens(address) {
    this.#opens.delete(address);
    this.#opensAtMost.delete(address);
  }

  /**
   * @param {number[]} readings
   * @param {number} value
   */
  static #keep(readings, value) {
    readings.push(value);
    while (readings.length > RECENT_READINGS) {
      readings.shift();
    }
  }

  /**
   * The two costs in seconds, from this host's own readings.
   *
   * Zero where nothing has been measured yet. Zero understates both, so a plan
   * that has no readings prices moving an encoder as cheaper than it is — which
   * is why the plan keeps a run it cannot compare rather than moving it.
   *
   * @returns {{ killCostSec: number, firstByteWaitSec: number, samples: number }}
   */
  seconds() {
    // MEASURED OR ABSENT, and absent is said as zero rather than as a guess.
    //
    // There was an `Infinity` here for a while, for the cost of a move, on the
    // reasoning that an unmeasured price must not license an irreversible act.
    // It was an exception in a model that needs none, and it is not required: a
    // first piece cannot appear faster than it takes to ENCODE one, and how fast
    // this host encodes is measured before any viewer exists. The floor is
    // derived from that where the arithmetic is, and every figure here stays a
    // plain reading or a plain zero.
    //
    // `firstByteWaitSec` is spawn to first piece, so it already contains one
    // piece's encoding. Whoever uses it separates the two, because the piece
    // costs more when encoders share the machine and the spawn does not.
    return {
      killCostSec: (medianOf(this.#dying) ?? 0) / 1000 || (this.#atStartup?.killCostSec ?? 0),
      firstByteWaitSec:
        (medianOf(this.#firstOutput) ?? 0) / 1000 || (this.#atStartup?.firstByteWaitSec ?? 0),
      samples: Math.min(this.#dying.length, this.#firstOutput.length)
    };
  }
}
