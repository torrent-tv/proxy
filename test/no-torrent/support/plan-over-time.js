/**
 * @file One output played over time: viewers who watch it, the encoders the
 * real plan puts on it, and the pieces those encoders make. The map, the
 * timeline, the coverage and the plan are the proxy's own; an encoder is
 * arithmetic, and time is a number. Nothing here starts a process or reaches a
 * torrent.
 */

import { CoverageMap } from "../../../services/encode/CoverageMap.js";
import { planEncoders } from "../../../services/encode/EncodePlan.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { mapForViewer, mergeMaps } from "../../../services/viewer/PriorityMap.js";

/** The clock's step, seconds. The plan is made at least once a second, and at once when a piece is made or an encoder ends. */
const STEP = 0.25;
const PLAN_EVERY = 4;
export const PLAN_SECONDS = STEP * PLAN_EVERY;
/** The clock at the start, ms: the plan reads a start at 0 as one whose time is not known. */
const CLOCK_START = 1_000_000;

/** The host's figures and the map's urgent seconds, of the size seen on Home Assistant; what is asked holds for others too. */
export const FIRST_BYTE_WAIT_SEC = 5;
export const KILL_COST_SEC = 0.3;
export const SHARED_PENALTY = 1.98;
export const ALLOWANCE_SECONDS = 8;

/**
 * @typedef {object} Played
 * @property {number[]} unmade - The pieces in front of a viewer that were never made.
 * @property {{ at: number, piece: number }[]} thrownAway - The encoders stopped or moved before their first piece although no
 *   viewer had moved and no more urgent piece that nobody goes to had come to be waited for since they were started; one started again at its
 *   own piece only to get an end is not among them.
 * @property {{ at: number, piece: number }[]} lostToEnded - The encoders at work stopped or moved while one that had made its last piece had not
 *   gone yet, which the same plan keeps once that one is gone: `piece` is the one each was at.
 * @property {{ at: number, waiting: number[] }[]} idle - When no encoder worked after a plan while a viewer stood on a
 *   piece that was not made.
 * @property {number[]} longestWait - Each viewer's longest wait for one piece, seconds.
 * @property {number[]} totalWait - What each viewer waited in all, seconds.
 * @property {number} starts - The encoders started.
 * @property {number} seconds - How long it took.
 */

/**
 * Play an output until its viewers have seen the film to its end, or for `limit` seconds.
 *
 * @param {object} params
 * @param {number[]} params.boundaries - Where the pieces begin, and where the last one ends, seconds.
 * @param {number[]} params.viewers - The second each viewer starts at.
 * @param {number} params.maxRuns
 * @param {number} params.road - How many pieces an encoder's input holds; `Infinity` for the film's rest.
 * @param {number} params.speedX - One encoder's speed alone.
 * @param {number} [params.penalty] - How much slower each works beside another.
 * @param {number} [params.firstByteWaitSec] - A start to its first piece.
 * @param {number} [params.killCostSec]
 * @param {number} [params.allowanceSeconds] - What the map calls urgent.
 * @param {boolean} [params.speedKnown] - Whether the host measured the speed before the first viewer; otherwise the plan is told none until an encoder has closed two pieces.
 * @param {{ at: number, viewer: number, to: number }[]} [params.seeks]
 * @param {number[]} [params.paused] - The viewers who opened the film and paused at once: they never play, and the end is that of the others.
 * @param {boolean} [params.endsBeforeNext] - Whether a packet run states the piece before the next encoder on its road as its end, and not the
 *   one it was ordered at its start. It is given no input past that piece either way.
 * @param {number} [params.endedStaysSec] - How long an encoder's process is still there after its last piece: the plan is told of the run, which makes
 *   nothing and slows nobody.
 * @param {number[]} [params.ready] - The pieces made before the start.
 * @param {{ from: number, to?: number, ageSec: number }[]} [params.running] - The encoders at work at the start, each on the first piece it was started for.
 * @param {number} [params.limit]
 * @returns {Played}
 */
export function playOver({ boundaries, viewers, maxRuns, road, speedX, penalty = SHARED_PENALTY,
  firstByteWaitSec = FIRST_BYTE_WAIT_SEC, killCostSec = KILL_COST_SEC, allowanceSeconds = ALLOWANCE_SECONDS, speedKnown = true, seeks = [], paused = [], endsBeforeNext = true, endedStaysSec = 0, ready = [], running = [], limit = 1500 }) {
  const timeline = new Timeline({ boundaries, cutGrid: "keyframe" });
  const pieces = boundaries.length - 1;
  const end = boundaries[pieces];
  const lengthOf = index => boundaries[index + 1] - boundaries[index];
  const pieceAt = second => Math.max(0, Math.min(pieces - 1, boundaries.findIndex(boundary => boundary > second) - 1));
  const penaltyFor = others => others > 0 ? penalty : 1;
  const made = new Set(ready);
  const people = viewers.map((position, index) => ({ position, playing: !paused.includes(index), waited: 0, longest: 0, total: 0 }));
  const played = { unmade: [], thrownAway: [], lostToEnded: [], idle: [], starts: 0 };
  let runs = [];
  let changed = true;
  let known = speedKnown;
  let step = 0;

  /** Whether every piece of the viewer's urgent seconds is made: a paused viewer yields to the others then. */
  const urgentReady = position => Array.from({ length: pieceAt(Math.min(end, position + allowanceSeconds) - STEP) - pieceAt(position) + 1 },
    (_, offset) => pieceAt(position) + offset).every(piece => made.has(piece));
  const windowsNow = () => timeline.inSegments(mergeMaps(people.map(({ position, playing }) => mapForViewer({ atSeconds: position, durationSeconds: end,
    allowanceSeconds, viewerCount: people.length, playing, pauseSeconds: playing ? 0 : step * STEP, urgentReady: !playing && urgentReady(position) }))), pieces);
  /** How urgently the piece is wanted: the map's rank, then its time. */
  const urgencyOf = (windows, piece) => {
    const span = windows.find(({ from, to }) => from <= piece && piece <= to);
    return { rank: span.priority, due: span.withinSeconds === null || !Number.isFinite(span.withinSeconds) ? Infinity
      : span.withinSeconds + boundaries[piece] - boundaries[span.from] };
  };
  const moreUrgent = (windows, piece, than) => {
    const [one, other] = [urgencyOf(windows, piece), urgencyOf(windows, than)];
    return one.rank > other.rank || (one.rank === other.rank && one.due < other.due);
  };
  /** The piece each viewer waits for or will wait for next: the first in front of them that is not made; `null` with none. */
  const frontsNow = () => people.map(({ position }) => {
    for (let index = pieceAt(position); position < end && index < pieces; index += 1) if (!made.has(index)) return index;
    return null;
  });
  /** What an encoder that has made nothing may be taken away for: the viewers' next pieces nobody else goes to, more urgent than its own. */
  const aheadOf = (windows, run) => frontsNow().map((piece, viewer) => ({ piece, viewer })).filter(({ piece }) => piece !== null &&
    !runs.some(other => other !== run && other.head <= piece && piece <= endOf(other)) && moreUrgent(windows, piece, run.from));
  const keyOf = ({ piece, viewer }) => `${viewer}:${piece}`;
  /**
   * Whether an encoder is only started again at its own piece to get an end, its road having none, where another begins on that road; while a
   * viewer waits for its piece, only where another viewer waits at the place the other one begins at.
   */
  const onlyGetsAnEnd = ({ type, run, from }, actions) => {
    if (type !== "move" || from !== run.head || endOf(run) < pieces - 1) return false;
    const fronts = frontsNow();
    return actions.some(other => other.run !== run && (other.type === "start" || other.type === "move") && other.from > run.head &&
      (!fronts.includes(run.head) || fronts.includes(other.from)));
  };

  /**
   * A run as `EncodeRuns` states it: an original input is one stretch and ends at `to`; a packet input is given one piece and the next as it
   * goes on, `to` with it, and `orderedTo` is the end stated for it. What a run claims is the end the plan gave it last.
   */
  const runOf = (from, end, fixedEnd, startedAt) => {
    const run = { from, to: fixedEnd ? end : from, claimed: end, head: from, speedX: 0, startedAt, fixedEnd };
    if (!fixedEnd) Object.defineProperty(run, "orderedTo", { get: () => endsBeforeNext ? Math.min(end, beforeTheNext(run)) : end });
    return run;
  };
  /** The piece before the next encoder that has begun on a run's road. */
  const beforeTheNext = run => Math.min(...runs.filter(({ from }) => from > run.head).map(({ from }) => from - 1));
  /** Whether a packet run is given the input of the piece it comes to: `canAppend` of `EncodeRuns`. */
  const canAppend = run => run.head <= run.orderedTo && !made.has(run.head) &&
    !runs.some(other => other !== run && other.from <= run.head && run.head <= other.to);
  /** The last piece a run makes: a packet run stops before the next one that has begun on its road. */
  const endOf = run => run.fixedEnd ? run.to : Math.min(run.orderedTo, beforeTheNext(run));

  /** Whether a run has made its last piece and its process is still there. */
  const hasEnded = run => run.goneAt !== undefined;

  const begin = (from, to, reach, killed) => {
    const fixedEnd = Number.isFinite(reach);
    const run = runOf(from, fixedEnd ? reach : to, fixedEnd, CLOCK_START + step * STEP * 1000);
    run.left = killed + Math.max(0, firstByteWaitSec - lengthOf(from) / speedX);
    run.film = lengthOf(from);
    runs.push(run);
  };

  for (const { from, to = -1, ageSec } of running) {
    const opening = Math.max(0, firstByteWaitSec - lengthOf(from) / speedX);
    const fixedEnd = to >= from;
    runs.push(Object.assign(runOf(from, fixedEnd ? to : pieces - 1, fixedEnd, CLOCK_START - ageSec * 1000), {
      left: Math.max(0, opening - ageSec), film: lengthOf(from) - Math.max(0, ageSec - opening) * speedX / penaltyFor(running.length - 1) }));
  }

  const planOf = (windows, live) => {
    const coverage = new CoverageMap({ segmentCount: pieces });
    coverage.setReady(made);
    for (const run of live) if (!hasEnded(run)) coverage.claim(run, run.head, run.claimed);
    return planEncoders({ coverage, windows, runs: live, maxRuns, startOf: index => timeline.publishedStartOf(index), speedX: known ? speedX : 0,
      firstByteWaitSec, killCostSec, now: CLOCK_START + step * STEP * 1000, contentionPenaltyFor: penaltyFor,
      roadFrom: at => Number.isFinite(road) ? Math.min(pieces - 1, at + road - 1) : Infinity });
  };
  const takenAway = actions => actions.filter(({ type, run }) => (type === "stop" || type === "move") && !hasEnded(run)).map(({ run }) => run);

  const carryOut = () => {
    const windows = windowsNow();
    const actions = planOf(windows, runs);
    const taken = takenAway(actions);
    if (taken.length > 0 && runs.some(hasEnded)) {
      const withoutEnded = takenAway(planOf(windows, runs.filter(run => !hasEnded(run))));
      for (const run of taken) if (!withoutEnded.includes(run)) played.lostToEnded.push({ at: step * STEP, piece: run.head });
    }
    for (const action of actions) {
      const { type, run, from, to, road: reach } = action;
      if (type === "stop" || type === "move") {
        const nothingMade = run.head === run.from && !made.has(run.from);
        const came = aheadOf(windows, run).filter(ahead => !run.known.has(keyOf(ahead)));
        const allowed = run.excused || onlyGetsAnEnd(action, actions) || (type === "move" ? came.some(({ piece }) => piece === from) : came.length > 0);
        if (nothingMade && !allowed) {
          played.thrownAway.push({ at: step * STEP, piece: run.from });
        }
        runs = runs.filter(other => other !== run);
      }
      if (type === "keep") run.claimed = to;
      if (type === "start") played.starts += 1;
      if (type === "start" || type === "move") begin(from, to, reach, type === "move" ? killCostSec : 0);
    }
    for (const run of runs) run.known ??= new Set(aheadOf(windows, run).map(keyOf));
    const waiting = people.map(({ position }) => position < end ? pieceAt(position) : null).filter(piece => piece !== null && !made.has(piece));
    if (waiting.length > 0 && runs.every(hasEnded)) played.idle.push({ at: step * STEP, waiting });
  };

  for (; step * STEP < limit && people.some(({ position, playing }) => playing && position < end); step += 1) {
    for (const { viewer, to } of seeks.filter(({ at }) => at === step * STEP)) {
      Object.assign(people[viewer], { position: to, waited: 0 });
      for (const run of runs) run.excused = true;
      changed = true;
    }
    const gone = runs.filter(run => hasEnded(run) && step * STEP >= run.goneAt);
    if (gone.length > 0) {
      runs = runs.filter(run => !gone.includes(run));
      changed = true;
    }
    if (changed || step % PLAN_EVERY === 0) {
      changed = false;
      carryOut();
    }
    const inForce = speedX / penaltyFor(runs.filter(run => !hasEnded(run)).length - 1);
    for (const run of runs.filter(run => !hasEnded(run))) {
      const opening = Math.min(run.left, STEP);
      run.left -= opening;
      run.film -= (STEP - opening) * inForce;
      if (run.film > 1e-9) continue;
      made.add(run.head);
      run.head += 1;
      changed = true;
      // Two closed pieces state a speed.
      if (run.head - run.from >= 2) {
        run.speedX = speedX;
        known = true;
      }
      if (!run.fixedEnd && canAppend(run)) run.to = run.head;
      if (run.head > run.to) {
        if (endedStaysSec > 0) run.goneAt = step * STEP + endedStaysSec;
        else runs = runs.filter(other => other !== run);
        continue;
      }
      run.film += lengthOf(run.head);
    }
    for (const person of people) {
      if (person.position >= end) continue;
      if (made.has(pieceAt(person.position))) {
        if (person.playing) person.position = Math.min(end, person.position + STEP);
        person.waited = 0;
      } else {
        person.waited += STEP;
        person.total += STEP;
        person.longest = Math.max(person.longest, person.waited);
      }
    }
  }
  const first = Math.min(...viewers.map(pieceAt));
  played.unmade = Array.from({ length: pieces - first }, (_, index) => first + index).filter(index => !made.has(index));
  return { ...played, longestWait: people.map(({ longest }) => longest), totalWait: people.map(({ total }) => total), seconds: step * STEP };
}
