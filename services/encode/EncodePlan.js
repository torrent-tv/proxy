/**
 * @file How many encoders there should be on one output, and where each of them
 * belongs — decided from numbers alone.
 *
 * The decision is separated from carrying it out on purpose. Every rule below
 * was previously a condition somewhere inside an eleven-thousand-line file,
 * reachable only by starting a real ffmpeg, and each of them was written for
 * one viewer:
 *
 * - a run was placed at the position of whoever asked, and never at the first
 *   thing missing, so a viewer moving into a stretch already on disk restarted
 *   an encoder to make it a second time;
 * - a run had no end at all — neither `-to` nor `-t` appeared anywhere — so it
 *   ran until something killed it, and two runs on one output could not exist
 *   without writing over each other;
 * - nothing stopped a run that had caught up with material somebody else had
 *   already made.
 *
 * The rule this file exists to express, stated by the user 2026-09-04:
 *
 * > Viewers are always independent and always reuse what can be reused. The
 * > number of encoders is however many are needed; how many are needed follows
 * > from which sets of output parameters are wanted and where the viewers stand
 * > inside each. Segments produced by ANY encoder are available to ANY viewer,
 * > and which viewer asked never enters the question.
 *
 * So no name of a viewer reaches this file. It is given what is wanted, what
 * exists, what is being made, and what the machine can afford.
 *
 * **A viewer decides the ORDER the map is walked in and, through the budget, how
 * many processes walk it. Nothing else.** Stated by the user 2026-09-05, and it
 * is the rule the rest of this file now follows: while a file is being encoded
 * it is encoded WHOLE, in the order the map dictates. Who wants which segment
 * decides which gap is closed first, never whether a run may go on living.
 *
 * **A run is therefore never stopped for standing outside a viewer's window.**
 * It used to be, and the two decisions that produced that were in direct
 * contradiction — measured in the field 2026-09-05 on a viewer watching an
 * episode:
 *
 * 1. this file commanded a start inside the window, at #46;
 * 2. `planRunInterval` in the session manager moved the start to #78, because
 *    it counted a suspended run's claim as reaching `head + look-ahead`;
 * 3. this file then saw a run at #78 against a window of [27, 57], found no
 *    overlap, and killed it as "nothing it was given is wanted";
 * 4. neither coverage nor demand had changed, so the same start was commanded
 *    again — 350-700ms per cycle, dozens of times, no segment ever produced,
 *    the viewer's picture stopped for 125 seconds.
 *
 * Both of those other authorities are gone (roadmap item 76, step 5). What is
 * left is this file, and the only reasons it stops a run are: nobody is
 * watching the output at all; the machine affords fewer processes; or there is
 * nothing left unmade anywhere in the track.
 *
 * **A run's end comes from the coverage**, never from a window: it runs until
 * it meets material somebody else has made or is making, or until the end of
 * the film.
 */

/**
 * One encoder that is running now.
 *
 * @typedef {object} LiveRun
 * @property {string} id
 * @property {number} from - The first number it was given.
 * @property {number} to - The last number it was given, inclusive.
 * @property {number} head - The next number it will produce. Its position.
 * @property {number} speedX - The run's processing speed against realtime:
 *   film made between closed pieces over its own working time
 *   (`EncodeRun.speedX`), with input waits and stops taken out. Zero or less
 *   means nothing has measured it yet, and then no comparison involving its
 *   speed can be made.
 * @property {boolean} [fixedEnd] - Whether its input ends at `to`. An original
 *   input is one copied stretch and its run makes nothing past it; a packet
 *   input's run grows past `to` one piece at a time, up to the end it was ordered
 *   (`EncodeRuns`). Absent where nobody says, and then no end is known.
 * @property {number} [orderedTo] - The last number a run without a fixed end can
 *   make: the end it was ordered, or the one before the next live run.
 *   Absent for one whose `to` is that number already.
 */

/**
 * The last number a live run can make where it stands: where its input ends, or
 * the end it was ordered; no bound where neither is known.
 *
 * Counted as reaching every number after it instead, a run whose stretch ended
 * at #204 was the plan's answer for #205: the run starting on #205 was stopped
 * as "the film is no worse off without it", none was placed there again, and
 * the viewer on the last piece of Drifters 04 waited for minutes (field
 * 2026-10-05, torrent-tv/meta#117). A run ordered to work to #12 was counted so
 * too: the one started at #13 was stopped as covered by it, and started again when
 * it had ended (torrent-tv/meta#574).
 *
 * @param {LiveRun} run
 * @returns {number}
 */
function roadEndOf(run) {
  if (typeof run.fixedEnd !== "boolean") return Number.POSITIVE_INFINITY;
  const to = Number(run.fixedEnd ? run.to : run.orderedTo ?? run.to);
  return to >= Number(run.from) ? to : Number.POSITIVE_INFINITY;
}

/**
 * What a viewer is waiting for. Which viewer is deliberately absent.
 *
 * @typedef {object} WantedSpan
 * @property {number} from
 * @property {number} to
 */

/**
 * @typedef {{ type: "start", from: number, to: number, road: number, because: string }
 *   | { type: "move", run: object, from: number, to: number, road: number, because: string }
 *   | { type: "stop", run: object, because: string }
 *   | { type: "keep", run: object, from: number, to: number }
 *   | { type: "hold", from: number, to: number, road?: number, because: string }} PlanAction
 */

/**
 * Decide what to do with the encoders on one output.
 *
 * @param {object} params
 * @param {import("./CoverageMap.js").CoverageMap} params.coverage - What has
 *   been made and what is being made.
 * @param {WantedSpan[]} params.windows - What viewers are waiting for, one
 *   window each. Empty means nobody is watching this output.
 * @param {LiveRun[]} params.runs - The encoders running on it now.
 * @param {number} params.maxRuns - How many encoders this machine can afford on
 *   this output. Comes from the same arithmetic that decides the quality offer;
 *   it is measured per host and never chosen here.
 * @param {(index: number) => number} [params.startOf] - The second of the film at
 *   which piece `index` begins, as the output's timeline publishes it; for the
 *   number of pieces, the second at which the last one ends. Every time the plan
 *   computes is a difference of two of these: the pieces of a film cut at its
 *   keyframes are not of one length, and counted as 4 s each a piece nobody
 *   makes came before its own deadline (torrent-tv/meta#574).
 * @param {number} [params.segmentSeconds] - For a caller whose pieces are all of
 *   one length and that has no timeline: `startOf` is then their even grid. Read
 *   for nothing else, and the proxy does not state it.
 * @param {number} [params.killCostSec] - How long stopping an encoder takes,
 *   measured on this host from its own runs. Zero until something has measured
 *   it, which makes moving one look cheaper than it is and is said here so the
 *   bias is known.
 * @param {number} [params.now] - The clock, injected. This layer is arithmetic
 *   and reads no clock of its own; how old a run is is one of its inputs.
 * @param {number} [params.firstByteWaitSec] - How long a fresh encoder takes to
 *   produce anything: process start, opening the input, and the first piece.
 *   Measured the same way. It replaced a constant of 0.12 s taken from one
 *   host and charged to every other.
 * @param {(others: number) => number} [params.contentionPenaltyFor] - How much
 *   slower ONE encoder runs with that many others beside it, measured on this
 *   host. Without it every extra process looks free, and the score then wants an
 *   encoder per piece: at exactly realtime each next piece is marginally late
 *   however many are running, so another one always seemed to help a little.
 *   Unmeasured is 1, and then the budget is the only thing bounding the count.
 * @param {(from: number) => string | null} [params.holdStart] - Why a start at
 *   `from` would be paused the moment it exists (`PauseRule`), or null. Such a
 *   start comes back as `hold` with that reason: the encoder would hold a
 *   process and its input for nothing, and one place decides a start
 *   (torrent-tv/meta#180).
 * @param {(at: number) => number} [params.roadFrom] - How far a run started at
 *   `at` will reach: the end of the stretch its input is admitted for. The input
 *   admission (`EncodeInputs`, through `EncodeRuns`) is the one owner of that
 *   fact; the plan asks and keeps no copy. A finite answer is cut at the end of
 *   the unmade, unclaimed stretch from `at` and never falls below `at`; an
 *   answer that is not a number is `at`, the least any input is admitted with.
 *   Absent it answers `+Infinity`, which prices a start as reaching the film's
 *   end, as every start was priced before this parameter existed.
 * @returns {PlanAction[]} Stops first, then moves, then starts, so that a plan
 *   carried out in order never holds two encoders where it means to hold one.
 */
export function planEncoders({
  coverage,
  windows,
  runs,
  maxRuns,
  segmentSeconds = 0,
  startOf = (index) => index * segmentSeconds,
  killCostSec = 0,
  firstByteWaitSec = 0,
  now = Date.now(),
  refetchSecPerFilmSecond = 0,
  contentionPenaltyFor = () => 1,
  speedX = 0,
  holdStart = () => null,
  roadFrom = () => Number.POSITIVE_INFINITY
}) {
  /** @type {PlanAction[]} */
  const stops = [];
  /** @type {PlanAction[]} */
  const moves = [];
  /** @type {PlanAction[]} */
  const starts = [];
  /** @type {PlanAction[]} */
  const keeps = [];

  const wanted = Array.isArray(windows) ? windows : [];
  const live = Array.isArray(runs) ? runs : [];

  // Nobody is watching this output: every encoder on it is making segments for
  // no one. This is the case a look-ahead cannot answer, because look-ahead
  // asks how far AHEAD of a viewer a run is and there is no viewer.
  if (wanted.length === 0) {
    for (const run of live) {
      stops.push({ type: "stop", run, because: "nobody is watching this output" });
    }
    return stops;
  }

  const first = firstOf(wanted);
  const last = lastOf(wanted);
  const film = filmTableOf(coverage, startOf,
    live.reduce((most, run) => Math.max(most, Number(run.head) || 0), Math.max(last, coverage.segmentCount - 1)));
  const untilNeeded = deadlineReaderFor(wanted, startOf);
  const playedAt = playedAtReaderFor(wanted, startOf, untilNeeded);
  // Seconds of film made per second, from the fastest measured encoder here.
  //
  // A RUN WORKING ON THIS OUTPUT OUTRANKS THE BENCHMARK. The startup figure is
  // what this host does on reference clips; a run here is what it does on THIS
  // material, and that is the more specific statement. Taken as a floor instead
  // — the larger of the two — an encoder reporting half realtime was scored as
  // though it ran at twice, and nothing was ever late.
  const working = live.reduce((best, run) => Math.max(best, run.speedX || 0), 0);
  const rate = working > 0 ? working : speedX;
  // How long the piece at `at` takes AT THE RATE ACTUALLY IN FORCE. Concurrent
  // encoders slow each other — measured on this host — so an arrangement's own
  // encoder count decides it, and the delays below are computed per arrangement for that
  // reason. Taken from the unpenalised rate instead, a piece looked cheaper the
  // more encoders there were, which made extra encoders look free: the plan bought a
  // second encoder where one served, and the arrivals it was compared on were
  // computed at the slower rate all along.
  //
  // `Infinity` where nothing has been measured. Nothing is compared then: the
  // plan is made without arrivals (`planWithoutSpeed`).
  const rateAmong = (howManyEncoders) => rate / contentionPenaltyFor(Math.max(0, howManyEncoders - 1));
  const pieceAt = (at, inForce) => inForce > 0 ? film.between(at, at + 1) / inForce : Number.POSITIVE_INFINITY;
  // What a encoder costs to take away from where it stands and put somewhere else:
  // its death, the start of another, and the wait for the first bytes there.
  // Taking an encoder somewhere else is stopping this one and waiting for the
  // next to produce. Both halves are measured on this host.
  // WHAT A START AND A MOVE OWE BEFORE THE PIECE THEY STAND ON EXISTS, and
  // neither is infinite.
  //
  // The measured `firstByteWaitSec` is spawn to first piece, so it already
  // contains one piece's encoding. Separated, because the two scale differently:
  // the piece costs more when encoders share the machine, the spawn does not.
  // The piece taken out is the one the encoder is to start on: which piece the
  // reading was taken over is not kept with it.
  //
  //   spawn overhead = measured first output - what one piece costs alone
  //   a fresh encoder owes    spawn overhead + the piece at the rate in force
  //   a moved one owes        the kill, and then the same
  //
  // With nothing measured the overhead is zero and a fresh encoder owes exactly
  // one piece — which is the honest floor rather than a guess: a piece cannot
  // appear before it is encoded, and how fast this host encodes is measured
  // before any viewer exists. There was an `Infinity` here for the cost of a
  // move, on the reasoning that an unmeasured price must not license an
  // irreversible act; it was an exception in a model that needs none, and this
  // is the same statement made by arithmetic.
  const spawnOverheadAt = (at) => Math.max(0, firstByteWaitSec - (rate > 0 ? film.between(at, at + 1) / rate : 0));
  const moveTo = (at) => killCostSec + spawnOverheadAt(at);

  // WHAT A RUN STILL HAS TO GO BEFORE IT PRODUCES ANYTHING — the measured time
  // to a first piece, less the time it has already been alive.
  //
  // This is the memory the score was missing. It is computed afresh whenever
  // anything changes, and every arrangement used to be priced as though it were
  // the last decision anybody would take: a run that started 10 ms ago was
  // assumed to produce instantly, so killing it and starting another looked like
  // a straight gain. A move is justified by a benefit that arrives when the
  // moved run produces something; taken again before it has, the benefit is
  // never collected and the cost is paid twice, three times, forty times.
  //
  // A run 0.8 s old has 0.14 s left to go against 0.94 s to move it, so it is
  // left alone; one working for half a minute has nothing left, and a move
  // happens exactly when the film it would reach sooner is worth the restart. No
  // state to keep and nothing to choose: one measured figure minus elapsed time.
  const finishesItsPieceIn = (run, perPiece) => {
    // WHEN THIS RUN FINISHES THE PIECE IT IS STANDING ON.
    //
    // Counted from its start: the time to open its input (the measured time to a
    // first piece less that piece's making), and since then film at the rate of the
    // encoders there are now. What that comes to past the pieces it has closed is
    // made of this one. Waits for input are not known here, so a piece may be held to
    // be nearer than it is, by one piece at the most. Taken as the measured first
    // piece less the age, a piece of 10 s at 1.6x was due 1 s after a start, whoever
    // worked beside it (torrent-tv/meta#574).
    //
    // This is the memory the score was missing. It is computed afresh whenever
    // anything changes, and each arrangement used to be priced as though it were
    // the last decision anybody would take: a run 0.8 s into a 0.9 s piece was
    // charged a whole piece for it, the same as one about to start, so killing
    // it and beginning again elsewhere looked cheaper by ten milliseconds. A
    // move is justified by a benefit that arrives when the moved run produces
    // something; taken again before it has, the benefit is never collected and
    // the cost is paid twice, three times, forty times.
    //
    // Measured figures and elapsed time. Nothing to keep and nothing to choose.
    const head = Number(run.head);
    const startedAt = Number(run.startedAt);
    const age = Number.isFinite(startedAt) && startedAt > 0 ? Math.max(0, (now - startedAt) / 1000) : 0;
    const from = Math.max(0, Number(run.from));
    const opening = spawnOverheadAt(from);
    const piece = film.between(head, head + 1);
    const begun = Math.max(0, age - opening) * rateAmong(live.length) - film.between(from, head);
    const left = piece > 0 ? Math.min(1, Math.max(0, 1 - begun / piece)) : 0;
    return (head === Number(run.from) ? Math.max(0, opening - age) : 0) + perPiece * left;
  };

  // WHAT EACH BODY OWES BEFORE THE PIECE IT STANDS ON EXISTS, priced at the rate
  // the arrangement itself puts in force.
  //
  // Each encoder states its own debt where it is created, as a function of what one
  // piece costs — because only there is it known what the encoder IS, and here only
  // how many of them there are. So there is nothing to dispatch on: no kind, no
  // tag, no case analysis. The count is known before any debt is needed, which
  // is why this is one pass over the encoders rather than a figure computed once
  // outside.
  const priced = (encoders, inForce) => encoders.map((encoder) => ({ at: encoder.at, delaySec: encoder.owes(pieceAt(encoder.at, inForce)),
    through: encoder.through ?? Number.POSITIVE_INFINITY }));


  // WHERE A SECOND ENCODER MEETS THE ONE ALREADY ON A STRETCH, and whether it is
  // worth having.
  //
  // A stretch of unmade film runs from `from` to `to`. Whoever is already on it
  // stands at `from` and owes `w` before the piece under it exists; a fresh one
  // placed at `x` owes `d` — its start, and then a whole piece — and both then
  // work at the rate two encoders leave each other, which is measured on this
  // host and is not half by assumption. `S(i)` is the second at which piece `i`
  // begins, `r` the film made per second, `d = f + (S(x+1) - S(x)) / r` with `f`
  // the measured wait of a start:
  //
  //   the one already there closes [from, x-1]:  w + (S(x) - S(from+1)) / r
  //   the fresh one closes         [x, to]:      f + (S(to+1) - S(x)) / r
  //
  // The first rises with `x` and the second falls, so the stretch is closed
  // soonest where they cross:
  //
  //   S(x*) = (S(from+1) + S(to+1)) / 2  +  (f - w) * r / 2
  //
  // and the second encoder begins at the piece that starts nearest to it. Where
  // nobody is on the stretch both are fresh, `w = f + (S(from+1) - S(from)) / r`,
  // and that is the middle of the film between `from` and `to`. Halving is that
  // case alone, and it was applied to every case, including the common one where
  // `w` is the tail of a piece already being made.
  //
  // AND WHETHER TO SPLIT AT ALL, which halving never asked. Two encoders under
  // contention against one at full speed:
  //
  //   one:  w + (S(to+1) - S(from+1)) / rate
  //   two:  w + (S(x*) - S(from+1)) / r
  //
  // Nothing back where the second does not win. On the addon host at 1920x1080
  // the measured penalty for a second encoder is 1.98 — it takes very nearly
  // all of the first's speed — so there a second almost never pays, and it was
  // being placed regardless.
  const splitAt = (from, to) => {
    const pieces = to - from + 1;
    if (!(pieces > 1) || !(rate > 0)) {
      return null;
    }
    const together = rate / contentionPenaltyFor(live.length);
    if (!(together > 0)) {
      return null;
    }
    const perPieceTogether = pieceAt(from, together);
    // What the one already on this stretch owes, or a fresh one's debt where
    // nobody is on it — and then both sides owe the same and the meeting point
    // is the middle, as it should be.
    const onIt = live.find((run) => Number(run.head) === from) ?? null;
    const owedThere = onIt
      ? finishesItsPieceIn(onIt, perPieceTogether)
      : firstByteWaitSec + perPieceTogether;
    const meeting = onIt
      ? film.between(from, from + 1) + (film.between(from + 1, to + 1) + (firstByteWaitSec - owedThere) * together) / 2
      : film.between(from, to + 1) / 2;
    const x = Math.min(to, Math.max(from + 1, film.nearestStart(from, to, meeting)));
    const withTwo = owedThere + film.between(from + 1, x) / together;
    const withOne = owedThere + film.between(from + 1, to + 1) / rate;
    return withTwo < withOne ? x : null;
  };

  const stretchAt = (from) => endOfStretch(from, Math.min(
    coverage.unmadeRunFrom(from),
    coverage.freeRunFrom(from, new Set(live))
  ));

  /** @type {Map<number, number>} */
  const inputEnds = new Map();
  /** The last piece of the input a start at `at` is given, asked once. @param {number} at @returns {number} */
  const inputEndFrom = (at) => {
    if (!inputEnds.has(at)) {
      const asked = roadFrom(at);
      inputEnds.set(at, typeof asked === "number" && !Number.isNaN(asked) ? Math.max(at, asked) : at);
    }
    return inputEnds.get(at);
  };
  /** @type {Map<number, number>} */
  const roads = new Map();
  /**
   * How far a start at `at` reaches, as the executor will make it.
   *
   * @param {number} at
   * @returns {number}
   */
  const roadOfStart = (at) => {
    if (!roads.has(at)) {
      const inputEnd = inputEndFrom(at);
      const stretchEnd = Number.isFinite(inputEnd) ? stretchAt(at) : -1;
      roads.set(at, stretchEnd === -1 ? inputEnd : Math.min(inputEnd, stretchEnd));
    }
    return roads.get(at);
  };

  /** @type {Map<number, number>} */
  const reaches = new Map();
  /**
   * How far a start at `at` works: its road, and no further than the end it is
   * ordered where that comes before the wanted film's. Counted to its road's end, an
   * encoder ordered to make #4 alone was held to go on to #8, was moved there from #8
   * and was moved back before it had made #4 (torrent-tv/meta#574).
   *
   * @param {number} at
   * @returns {number}
   */
  const reachOfStart = (at) => {
    if (!reaches.has(at)) {
      const ordered = stretchAt(at);
      reaches.set(at, ordered >= at && ordered < last ? Math.min(roadOfStart(at), ordered) : roadOfStart(at));
    }
    return reaches.get(at);
  };

  // Who waits for what, in the order they are served: asked with a speed and without one.
  const waiting = waitingOn(wanted, film, untilNeeded, live);
  const fronts = waiting.filter(({ front }) => front !== null).map(({ front }) => front);
  if (!(rate > 0)) {
    return planWithoutSpeed({ live, fronts, maxRuns, stretchAt, roadOfStart, holdStart });
  }

  // ------------------------------------------------------------------ WHERE
  //
  // A question about the FILM, and about nothing else: which numbers are
  // missing, when each is needed, how fast this machine encodes, how many
  // processes it can hold. No encoder that happens to be running enters it,
  // which is why it can be answered by arithmetic.
  /** What a start owes before the piece it begins with exists, at that rate. */
  const startAt = (at, inForce) => spawnOverheadAt(at) + pieceAt(at, inForce);
  // The place that helps the first piece a viewer waits longer for than for the one
  // before it: that piece, or, where it is made after some road has ended, the first
  // piece on nobody's road.
  const begins = new Set(waiting.map(({ begin }) => begin));
  const firstLate = (placed) => {
    const { at, makers } = scheduleOf([
      ...live.map((run) => ({ at: Number(run.head), delaySec: finishesItsPieceIn(run, pieceAt(Number(run.head), rate)),
        through: roadEndOf(run) })),
      ...placed.map((from) => ({ at: from, delaySec: startAt(from, rate), through: roadOfStart(from) }))
    ], { film, first, last, untilNeeded: playedAt, rate, refetchSecPerFilmSecond, startAt: (at) => startAt(at, rate), inputEndFrom });
    let stalled = 0;
    let offRoad = null;
    for (let index = first; index <= last; index += 1) {
      if (begins.has(index)) {
        stalled = 0;
        offRoad = null;
      }
      const due = inMicroseconds(playedAt(index));
      if (film.isMade(index) || !Number.isFinite(due)) continue;
      if (!makers[index - first]?.own) offRoad ??= index;
      const late = at[index - first] - due;
      if (late <= stalled) continue;
      const place = offRoad ?? index;
      if (!placed.includes(place) && !live.some((run) => Number(run.head) === place)) return place;
      stalled = late;
    }
    return null;
  };
  const positions = placeEncoders({
    coverage,
    windows: wanted,
    howMany: maxRuns,
    fronts,
    // EVERY LIVE ENCODER IS PRE-PLACED, because that is what "somebody already
    // gets here in time" means. A number one of them reaches before it is
    // needed is not a position at all; a number none of them reaches is, and
    // needs a encoder brought to it. There is no third case, and in particular no
    // separate question of whether an encoder should drive on or be moved:
    // driving is simply its arrival, and its arrival is priced in one place.
    firstGap: gapFinderFor(film, new Set(live), rate, refetchSecPerFilmSecond, roadOfStart),
    firstLate,
    deadlineAt: playedAt,
    splitAt,
    filmOf: (from, pieces) => Number.isFinite(pieces) ? film.between(from, from + pieces) : Number.POSITIVE_INFINITY
  });

  // -------------------------------------------------------------------- WHO
  //
  // ARGMIN OF THE OBJECTIVE, EVALUATED. Not a rule that approximates it.
  //
  // Every way of filling the positions is scored by `latenessOf` and the best is
  // taken. There are at most a handful of positions and a handful of encoders, so
  // the enumeration is exact: no local rule stands in for the objective, and
  // none can therefore disagree with another.
  //
  // Four such rules were written before this and all four had to go — "place
  // where a number is late", "take a encoder that serves nothing", "take one whose
  // work is needed later than this", "drive on or move, by cost". Each looked
  // like a consequence of the model and each approximated it from a different
  // side, so together they contradicted one another and the answer depended on
  // which ran first.
  /** One decision per live encoder, so none can be decided twice. @type {Map<object, PlanAction>} */
  const decided = new Map();
  const room = Math.max(0, maxRuns - live.length);
  /** What the film gets from these encoders, as `cheaperThan` compares it. */
  const scoreFor = (encoders) => {
    const inForce = rateAmong(encoders.length);
    return latenessOf(priced(encoders, inForce), { film, wanted, waiting, untilNeeded: playedAt, rate: inForce, refetchSecPerFilmSecond,
      slowed: rate / inForce, killCostSec, startAt: (at) => startAt(at, inForce), inputEndFrom });
  };

  const rankAt = ranksOf(wanted, first, last);
  // AN ENCODER OWES THE PIECE IT WAS STARTED FOR while it has made nothing and
  // nobody else goes to that piece. The windows move with the viewers every
  // second and what is left of a piece is known only as a whole one, so the same
  // question asked again answers differently with nothing changed: encoders were
  // started and taken away before their first piece, by turns, and nobody got one
  // (torrent-tv/meta#574). It leaves only for a piece somebody waits for more
  // urgently and nobody goes to.
  const somebodyElseGoesTo = (run, at, among = live) => among.some((other) =>
    other !== run && Number(other.head) <= at && at <= roadEndOf(other));
  const owesItsPiece = (run, among = live) => {
    const head = Number(run.head);
    return head === Number(run.from) && head <= last && !film.isMade(head) && !somebodyElseGoesTo(run, head, among);
  };
  const mayGoTo = (run, at) => {
    const head = Number(run.head);
    if (at === head || !owesItsPiece(run)) {
      return true;
    }
    return !somebodyElseGoesTo(run, at) && fronts.includes(at)
      && (rankAt(at) > rankAt(head) || (rankAt(at) === rankAt(head) && untilNeeded(at) < untilNeeded(head)));
  };
  // The same of a start inside the road it was given: that cuts it, and a cut is a
  // restart. One whose input goes on is cut all the same, or nobody could be placed
  // beyond it; but not while a viewer waits for its piece, unless another waits where
  // it would be cut: the viewer waited for a whole piece again only for the encoder to
  // have an end (torrent-tv/meta#574). Cut later it loses what is begun of the next
  // piece.
  const mayBeCutAt = (run, at) => !owesItsPiece(run)
    || (run.fixedEnd !== true && (!fronts.includes(Number(run.head)) || fronts.includes(at)));
  const cutsWhatIsOwed = ({ fill, used }) => live.some((run) => !used.has(run) && fill.some((filler, index) => filler !== null
    && positions[index] > Number(run.head) && positions[index] <= roadEndOf(run) && !mayBeCutAt(run, positions[index])));

  let arrangements = [{ fill: [], used: new Set(), fresh: 0 }];
  for (let index = 0; index < positions.length; index += 1) {
    const next = [];
    for (const arrangement of arrangements) {
      next.push({ fill: [...arrangement.fill, null], used: arrangement.used, fresh: arrangement.fresh });
      // A FRESH PROCESS IS OFFERED BEFORE ANY WORKING BODY, so that when the two
      // score the same the working one is left alone. Taking it is free in the
      // arithmetic — its output stays on disk — but it is not free in fact: the
      // run it belongs to has a position, a warm input and a measured speed, and
      // all three are thrown away for nothing.
      if (arrangement.fresh < room) {
        next.push({
          fill: [...arrangement.fill, "new"],
          used: arrangement.used,
          fresh: arrangement.fresh + 1
        });
      }
      for (const run of live) {
        if (arrangement.used.has(run) || !mayGoTo(run, positions[index])) {
          continue;
        }
        next.push({
          fill: [...arrangement.fill, run],
          used: new Set([...arrangement.used, run]),
          fresh: arrangement.fresh
        });
      }
    }
    arrangements = next;
  }

  let best = null;
  let bestScore = null;
  for (const arrangement of arrangements) {
    if (cutsWhatIsOwed(arrangement)) {
      continue;
    }
    const encoders = [];
    for (let index = 0; index < positions.length; index += 1) {
      const filler = arrangement.fill[index];
      if (filler === null) {
        continue;
      }
      if (filler === "new") {
        // A encoder that does not exist yet owes its own start and then the piece.
        encoders.push({
          at: positions[index],
          owes: (piece) => spawnOverheadAt(positions[index]) + piece,
          through: reachOfStart(positions[index])
        });
        continue;
      }
      const head = Number(filler.head);
      // Left where it stands it owes what is left of the piece under it; taken
      // somewhere else it owes the killing, the start and a whole piece.
      encoders.push({
        at: positions[index],
        owes: head === positions[index]
          ? (piece) => finishesItsPieceIn(filler, piece)
          : (piece) => moveTo(positions[index]) + piece,
        through: head === positions[index] ? roadEndOf(filler) : reachOfStart(positions[index])
      });
    }
    // Bodies nobody was given a position for go on working where they stand,
    // and their coverage counts: the file is encoded whole.
    //
    // A encoder given no end pays a restart the moment anybody is placed inside the
    // road it would drive: where a run stops is fixed when its process starts,
    // so it has to be cut and begun again at its own head. That price was
    // invisible here, and an arrangement was scored as free when it was not.
    for (const run of live) {
      if (arrangement.used.has(run)) {
        continue;
      }
      const head = Number(run.head);
      const endless = Number(run.to) < Number(run.from);
      const cutInFront = arrangement.fill.some((filler, index) =>
        filler !== null && positions[index] > head
        && (endless || positions[index] <= Number(run.to)));
      encoders.push({
        at: head,
        owes: cutInFront
          ? (piece) => moveTo(head) + piece
          : (piece) => finishesItsPieceIn(run, piece),
        through: roadEndOf(run)
      });
    }
    const scored = scoreFor(encoders);
    if (bestScore === null || cheaperThan(scored, bestScore)) {
      bestScore = scored;
      best = arrangement;
    }
  }

  // A BODY STANDING ON FILM THAT EXISTS is the one arrangement the enumeration
  // above cannot reach: the gap in front of it is nobody's deadline, so it is
  // never a position, and the encoder is left to make three hundred pieces a second
  // time. Each such encoder is offered its own first gap and the SAME score decides
  // — moving costs a restart on everything downstream, staying costs the repeat.
  //
  // Offered one at a time rather than folded into the enumeration because the
  // enumeration is exponential in the number of positions, and this is called
  // again on every piece produced. One extra evaluation per encoder against
  // several thousand arrangements is the difference between arithmetic and a
  // stalled proxy.
  const placement = new Map();
  for (let index = 0; index < positions.length; index += 1) {
    const filler = best ? best.fill[index] : null;
    if (filler && filler !== "new") {
      placement.set(filler, positions[index]);
    }
  }
  const encodersOf = (override) => {
    const encoders = [];
    for (const run of live) {
      if (override.has(run) && override.get(run) === null) {
        // Asked what the film looks like WITHOUT this one.
        continue;
      }
      const at = override.has(run) ? override.get(run) : (placement.get(run) ?? Number(run.head));
      const head = Number(run.head);
      encoders.push({
        run,
        at,
        owes: at === head
          ? (piece) => finishesItsPieceIn(run, piece)
          : (piece) => moveTo(at) + piece,
        through: at === head ? roadEndOf(run) : reachOfStart(at)
      });
    }
    for (let index = 0; index < positions.length; index += 1) {
      if ((best ? best.fill[index] : null) === "new") {
        encoders.push({
          at: positions[index],
          owes: (piece) => spawnOverheadAt(positions[index]) + piece,
          through: reachOfStart(positions[index])
        });
      }
    }
    return encoders;
  };
  const scoreOf = (override) => scoreFor(encodersOf(override));
  for (const run of live) {
    if (placement.has(run)) {
      continue;
    }
    const gap = coverage.firstGapFrom(run.head, undefined, run);
    if (gap === null || gap === Number(run.head) || [...placement.values()].includes(gap)
      || !mayGoTo(run, gap)) {
      continue;
    }
    const asIs = scoreOf(new Map());
    const moved = scoreOf(new Map([[run, gap]]));
    if (cheaperThan(moved, asIs)) {
      placement.set(run, gap);
    }
  }

  for (let index = 0; index < positions.length; index += 1) {
    if ((best ? best.fill[index] : null) !== "new") {
      continue;
    }
    const at = positions[index];
    starts.push({
      type: "start",
      from: at,
      to: stretchAt(at),
      road: roadOfStart(at),
      because: `#${at} is wanted and nobody reaches it in time`
    });
  }

  for (const run of live) {
    const head = Number(run.head);
    const at = placement.has(run) ? placement.get(run) : head;
    if (at !== head) {
      decided.set(run, {
        type: "move",
        run,
        from: at,
        to: stretchAt(at),
        road: roadOfStart(at),
        because: `standing at #${head} scores worse than standing at #${at}, counting ` +
          "both how late the film would be and the work that would be done twice"
      });
      continue;
    }
    decided.set(run, { type: "keep", run, from: head, to: run.to });
  }

  // AN ENCODER STAYS WHERE IT IS — unless holding it changes nothing.
  //
  // One left over from where a viewer used to be goes on costing the machine a
  // process while another encoder already reaches everything it would. The score
  // says so directly: take it away and see. Removing it is refused the moment it
  // makes anything later or leaves film abandoned, so this cannot quietly drop
  // the encoder somebody is waiting on.
  //
  // ONE AT A TIME, the one the film misses least first, and each asked of the
  // film without those already taken away. Asked of all of them at once, each
  // with the others in place, two encoders that cover each other were both
  // superfluous, both were stopped, and nobody made the piece
  // (torrent-tv/meta#574).
  //
  // THE MACHINE'S LIMIT BINDS, whatever the map wants. It is measured — the
  // processor, the swarm and the piece store each give a figure and the smallest
  // wins — and an encoder over it is one the host cannot feed. Which of them
  // goes is the same question, asked of every encoder that stays.
  //
  // And then a moved one may go as well as a kept one: spared, the one just put
  // where nobody waits stayed, and the one the viewer waited for was stopped
  // (torrent-tv/meta#574).
  //
  // Under the limit three are not asked: one moved for a reason just found, one that
  // owes its piece, and one whose road ends before any other has opened its input.
  // That one works beside nobody and slows no one; stopped, it leaves its pieces to
  // a later start.
  const gone = new Map();
  const worksAlone = (run) => {
    const encoders = encodersOf(gone);
    const inForce = rateAmong(encoders.length);
    const own = encoders.find((encoder) => encoder.run === run);
    const opened = encoders.filter((encoder) => encoder !== own).map((encoder) => encoder.owes(0));
    return opened.length > 0 && !film.isMade(own.at)
      && own.owes(pieceAt(own.at, inForce)) + film.between(own.at + 1, own.through + 1) / inForce <= Math.min(...opened);
  };
  for (;;) {
    const over = decided.size + starts.length > maxRuns;
    let cheapest = null;
    let cheapestScore = null;
    for (const [run, action] of decided) {
      if (!over && (action.type !== "keep" || placement.has(run) || worksAlone(run) || owesItsPiece(run, [...decided.keys()]))) {
        continue;
      }
      const without = scoreOf(new Map([...gone, [run, null]]));
      if (cheapestScore === null || cheaperThan(without, cheapestScore)) {
        cheapestScore = without;
        cheapest = run;
      }
    }
    if (cheapest === null || (!over && cheaperThan(scoreOf(gone), cheapestScore))) {
      break;
    }
    decided.delete(cheapest);
    placement.delete(cheapest);
    gone.set(cheapest, null);
    stops.push({
      type: "stop",
      run: cheapest,
      because: over
        ? `the machine holds ${maxRuns} encoder(s) on this output and this is the one the film misses least`
        : "the film is no worse off without it"
    });
  }

  for (const action of decided.values()) {
    if (action.type === "keep") {
      keeps.push(action);
    } else {
      moves.push(action);
    }
  }

  // ONE ENCODER'S WORK ENDS WHERE THE NEXT ONE'S BEGINS.
  //
  // A free stretch may run to the end of the track, and an encoder given all of
  // it stands in the road of every encoder placed behind it: they write the
  // same names, and each one's output is the other's "material somebody else
  // made", so they stop one another. Field 2026-09-05: three encoders started
  // on one track within 200 ms, each into the road another was already writing.
  // Fifteen readers on a piece store that holds sixteen pieces followed, half
  // of all evictions took a piece a reader had declared, and `/stream` began
  // handing out bytes that were not the file's.
  //
  // The bound is taken from the NEXT ENCODER'S START, not from a band edge: a
  // band edge travels with the viewer, so every step forward would leave a
  // sliver just past the previous encoder and buy an encoder for it.
  // A RUN THAT IS STAYING IS IN THE SORT TOO, because its road can be taken.
  //
  // It used to be left out, on the reading that a run staying put keeps what it
  // was given. That is true of the stretch it was GIVEN and false of the road it
  // will actually drive: a run with no end carries no `-to` and walks to the end
  // of the film, so an encoder placed in front of it writes the same names.
  const placed = [...moves, ...starts, ...keeps].sort(
    (left, right) => /** @type {any} */ (left).from - /** @type {any} */ (right).from
  );
  for (let index = 0; index < placed.length - 1; index += 1) {
    const here = /** @type {{ type: string, run?: object, from: number, to: number }} */ (placed[index]);
    const next = /** @type {{ from: number }} */ (placed[index + 1]);
    if (here.to >= 0 && here.to < next.from) {
      continue;
    }
    here.to = next.from - 1;
    // A road that goes on past the next start is cut again by the next plan.
    if (Number.isFinite(here.road)) here.road = Math.min(here.road, here.to);
    if (here.type !== "keep") {
      continue;
    }
    // SHORTENING A LIVE RUN'S ROAD MEANS STOPPING IT, not merely writing a
    // smaller number down. Where a run's end goes is fixed when its process
    // starts, so one that was given none keeps producing past any bound decided
    // later and would write one piece into the new encoder's road — two
    // processes on one name, which is the collision this whole pass exists to
    // prevent. So it ends here and begins again at its own head with a real end;
    // the viewer in front pays a restart, which is a cost this file already
    // prices rather than a interruption nobody counted.
    keeps.splice(keeps.indexOf(here), 1);
    const road = roadOfStart(here.from);
    moves.push({
      type: "move",
      run: here.run,
      from: here.from,
      to: here.to,
      road: Number.isFinite(road) ? Math.min(road, here.to) : road,
      because:
        `an encoder is needed at #${next.from}, which this run would reach only by ` +
        "encoding through; it takes the road up to there and ends by itself"
    });
  }

  const startsOrHeld = starts.map((start) => {
    const because = holdStart(start.from);
    return because ? { type: "hold", from: start.from, to: start.to, road: start.road, because } : start;
  });
  return [...stops, ...moves, ...startsOrHeld, ...keeps];
}

/**
 * The plan of an output whose speed nothing has measured: one encoder, at the
 * first of the pieces waited for, in the order they are served. That order keeps
 * an encoder where it stands until its turn is over, as with a speed; by the
 * stated time alone it went to and fro between two viewers before its first piece
 * (torrent-tv/meta#574).
 *
 * NO ARRIVAL IS KNOWN HERE, so no two arrangements can be compared: scored, they
 * are all alike, and the plan placed no encoder and stopped a running one. Only
 * a run measures the speed, so nothing was made until the proxy was started
 * again (torrent-tv/meta#574). What is known without a speed is who waits for
 * what and which piece lies on whose road, and this reads nothing else. A second
 * encoder is bought by an arrival, so there is none; and no number stands for
 * the speed. The first reading of the run ends this and the plan compares.
 *
 * @param {object} params
 * @param {LiveRun[]} params.live
 * @param {number[]} params.fronts - The pieces waited for, in the order they are served (`waitingOn`).
 * @param {number} params.maxRuns
 * @param {(at: number) => number} params.stretchAt - Where the unmade, unclaimed stretch from a piece ends.
 * @param {(at: number) => number} params.roadOfStart
 * @param {(at: number) => string | null} params.holdStart
 * @returns {PlanAction[]}
 */
function planWithoutSpeed({ live, fronts, maxRuns, stretchAt, roadOfStart, holdStart }) {
  const awaited = fronts[0] ?? null;
  const stopAll = (runs, because) => runs.map((run) => ({ type: "stop", run, because }));
  if (awaited === null) {
    return stopAll(live, "no viewer waits for a piece that is not made, and no speed is known to plan the rest by");
  }
  if (!(maxRuns > 0)) {
    return stopAll(live, `the machine holds ${maxRuns} encoder(s) on this output`);
  }
  // Of several on whose road it lies, the one with the least film before it.
  const maker = live.filter((run) => Number(run.head) <= awaited && awaited <= roadEndOf(run))
    .reduce((nearest, run) => nearest === null || Number(run.head) > Number(nearest.head) ? run : nearest, null);
  if (maker !== null) {
    return [...stopAll(live.filter((run) => run !== maker), `no speed is known, and one encoder already goes to #${awaited}`),
      { type: "keep", run: maker, from: Number(maker.head), to: maker.to }];
  }
  const place = { from: awaited, to: stretchAt(awaited), road: roadOfStart(awaited) };
  const because = `#${awaited} is waited for and nobody makes it; no speed is known, so one encoder is placed`;
  if (live.length > 0) {
    const [moved, ...others] = live;
    return [...stopAll(others, `no speed is known, and one encoder is put at #${awaited}`),
      { type: "move", run: moved, ...place, because }];
  }
  const held = holdStart(awaited);
  return [held ? { type: "hold", ...place, because: held } : { type: "start", ...place, because }];
}

/** Each number's rank in the map, worked out once per map rather than per arrangement scored. */
const ranksByMap = new WeakMap();

/**
 * The highest priority any span gives each number from `first` to `last`.
 *
 * Asked once per number of the film by every arrangement a plan scores, it
 * walked every span each time: 19 s of the main thread in ten minutes of a cold
 * AVI on Home Assistant (torrent-tv/meta#178). The map does not change between
 * the arrangements of one plan, so the answer is kept with it.
 *
 * @param {WantedSpan[]} wanted
 * @param {number} first
 * @param {number} last
 * @returns {(index: number) => number}
 */
function ranksOf(wanted, first, last) {
  const kept = ranksByMap.get(wanted);
  if (kept && kept.first === first && kept.last === last) return kept.rankAt;
  const ranks = new Float64Array(Math.max(0, last - first + 1));
  for (const span of wanted) {
    const priority = Number(span.priority) || 0;
    for (let index = Math.max(first, span.from); index <= Math.min(last, span.to); index += 1) {
      if (priority > ranks[index - first]) ranks[index - first] = priority;
    }
  }
  const rankAt = (index) => (index >= first && index <= last ? ranks[index - first] : 0);
  ranksByMap.set(wanted, { first, last, rankAt });
  return rankAt;
}

/**
 * @typedef {object} Waiting
 * @property {number} begin - The first piece of the stretch that states this want.
 * @property {number | null} front - Its first piece with a stated time that is not made; null where all are.
 * @property {number} rank - The map's rank of `front`.
 * @property {number} due - When `front` is needed, seconds from now.
 * @property {boolean} inTurn - An encoder stands on `front` and its turn is not over.
 */

/**
 * The places the map is waited for at, in the order they are served.
 *
 * THE MAP NAMES NO VIEWER and none is asked for: its rank falls with the
 * distance from whoever waits, so where it rises, going forward, somebody else
 * begins. Read as one line of film instead, the wait for a piece the first
 * viewer never got excused every piece of the second, and an encoder that
 * served only one of them changed nothing (torrent-tv/meta#574).
 *
 * THE ORDER: the map's rank; then whoever an encoder is already serving; then
 * the stated time; then the place in the film. A turn is as much film as the map
 * calls urgent there. An encoder whose input ends ends its turn by itself; one
 * whose input goes on may be ordered to the film's end and would serve the first for
 * ever, so its turn is over when it has made that much since its start.
 *
 * @param {WantedSpan[]} wanted
 * @param {ReturnType<typeof filmTableOf>} film
 * @param {(index: number) => number} untilNeeded
 * @param {LiveRun[]} live
 * @returns {Waiting[]}
 */
function waitingOn(wanted, film, untilNeeded, live) {
  const first = firstOf(wanted);
  const last = lastOf(wanted);
  const rankAt = ranksOf(wanted, first, last);
  const places = [];
  let place = null;
  for (let index = first; index <= last; index += 1) {
    if (place === null || rankAt(index) > rankAt(index - 1)) {
      place = { begin: index, urgentTo: index, front: null, rank: 0, due: Number.POSITIVE_INFINITY, inTurn: false };
      places.push(place);
    }
    if (rankAt(index) === rankAt(place.begin)) place.urgentTo = index;
    if (place.front === null && !film.isMade(index) && Number.isFinite(untilNeeded(index))) {
      Object.assign(place, { front: index, rank: rankAt(index), due: untilNeeded(index) });
    }
  }
  for (const each of places) {
    const run = each.front === null ? null : live.find((one) => Number(one.head) === each.front);
    if (!run) continue;
    each.inTurn = Number(run.head) === Number(run.from) || run.fixedEnd === true
      || film.between(Number(run.from), each.front) < film.between(each.begin, each.urgentTo + 1);
  }
  return places.sort((left, right) => right.rank - left.rank || Number(right.inTurn) - Number(left.inTurn)
    || (left.due === right.due ? 0 : left.due - right.due) || left.begin - right.begin);
}

/** @param {{ at: number, through: number }} encoder @param {number} index */
const goesTo = (encoder, index) => encoder.at <= index && index <= encoder.through;

/**
 * Who makes each piece, and when, from these encoders alone.
 *
 * WHERE A ROAD ENDS THE FILM DOES NOT: the next encoder is started there. A piece
 * somebody will want and nobody goes to is given to the encoder that ends first,
 * and that one owes a start. Counted as made by nobody instead, a second encoder
 * was started beside the first for the piece after its input, both worked slower,
 * and one viewer waited longer than with one encoder (torrent-tv/meta#574).
 *
 * @param {{ at: number, delaySec: number, through: number }[]} encoders
 * @param {object} terms
 * @param {ReturnType<typeof filmTableOf>} terms.film
 * @param {number} terms.first
 * @param {number} terms.last
 * @param {(index: number) => number} terms.untilNeeded
 * @param {number} terms.rate
 * @param {number} terms.refetchSecPerFilmSecond
 * @param {(at: number) => number} terms.startAt - What a start owes before the piece it begins with exists.
 * @param {(at: number) => number} terms.inputEndFrom - The last piece of the input a start at `at` is given.
 * @returns {{ at: Float64Array, makers: ({ at: number, delaySec: number, own: boolean } | null)[] }}
 *   Microseconds from now, `Infinity` where nobody makes it, and the encoder; `own` where it is one of those given
 *   and not started later. By piece, from `first`.
 */
function scheduleOf(encoders, { film, first, last, untilNeeded, rate, refetchSecPerFilmSecond, startAt, inputEndFrom }) {
  // The film it fetches a second time on its way is time too: every piece in
  // between that is already made, it makes again. In whole microseconds, as the
  // film's own times are: two ways to one moment add up to the same number, and
  // the last bit of a sum decides nothing.
  const arrivalOf = (road, index) => inMicroseconds(road.delaySec
    + film.between(road.at + 1, index + 1) / rate
    + film.madeBetween(road.at, index) * refetchSecPerFilmSecond);
  const size = Math.max(0, last - first + 1);
  const at = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
  const makers = new Array(size).fill(null);
  const roads = encoders.map(({ at: from, delaySec, through }) => ({ at: from, delaySec, through, own: true, goesOn: false }));
  for (let index = first; index <= last; index += 1) {
    if (film.isMade(index)) continue;
    let maker = null;
    let when = Number.POSITIVE_INFINITY;
    for (const road of roads) {
      const arrival = goesTo(road, index) ? arrivalOf(road, index) : Number.POSITIVE_INFINITY;
      if (arrival < when) {
        when = arrival;
        maker = road;
      }
    }
    if (maker === null && Number.isFinite(untilNeeded(index))) {
      let ended = -1;
      let free = Number.POSITIVE_INFINITY;
      for (let which = 0; which < roads.length; which += 1) {
        const road = roads[which];
        const ends = road.goesOn || !Number.isFinite(road.through) ? Number.POSITIVE_INFINITY : arrivalOf(road, road.through);
        if (ends < free) {
          free = ends;
          ended = which;
        }
      }
      if (ended !== -1) {
        maker = { at: index, through: inputEndFrom(index), delaySec: free / MICROSECONDS + startAt(index), own: false, goesOn: false };
        // A road that lies behind is done with; one ahead still makes its own pieces.
        if (roads[ended].through < index) {
          roads[ended] = maker;
        } else {
          roads[ended].goesOn = true;
          roads.push(maker);
        }
        when = arrivalOf(maker, index);
      }
    }
    at[index - first] = when;
    makers[index - first] = maker;
  }
  return { at, makers };
}

/**
 * THE OBJECTIVE, as a value that can be compared.
 *
 * The order is the user's, stated 2026-09-06: nobody looks at a spinner; then the
 * film in front of the viewers is finished soonest; then the fewest encoders,
 * and the least fetched twice. A later count decides only where the earlier ones
 * tie. They are compared and not added: no measured quantity says how many
 * seconds of one are worth a second of another.
 *
 * In this order:
 *
 * 1. whether somebody goes to the piece each viewer waits for, viewer by viewer in
 *    the order they are served;
 * 2. how long the viewers are stopped in all. A viewer who is stopped is not
 *    watching, so a wait moves every deadline behind it by its own length, and the
 *    longest lateness is that viewer's whole wait. A second of waiting is a second
 *    whatever the rank of the piece: compared rank by rank, a shorter wait now was
 *    taken for a longer one later (torrent-tv/meta#574);
 * 3. whether somebody goes to what is wanted where no viewer is yet;
 * 4. where the roads end before the film does, how much the encoders slow each
 *    other, and only then how far the roads reach. A road that ends is taken up
 *    again (`scheduleOf`), and film nobody will wait for is not worth slowing the
 *    piece in the making, of which it is not known for certain how much is made;
 * 5. when the last piece of each rank is made.
 *
 * NO NUMBER STANDS FOR A PIECE NOBODY MAKES. One did, above every deadline, and it
 * was added to the waits: a start that served one of two viewers changed nothing,
 * and a deadline moved by enough waiting passed it (torrent-tv/meta#574).
 *
 * @param {{ at: number, delaySec: number, through: number }[]} encoders - Where
 *   each encoder would stand, how long before it produces anything there, and the
 *   last piece it makes.
 * @param {object} terms
 * @param {ReturnType<typeof filmTableOf>} terms.film
 * @param {WantedSpan[]} terms.wanted
 * @param {Waiting[]} terms.waiting - {@link waitingOn}.
 * @param {(index: number) => number} terms.untilNeeded
 * @param {number} terms.rate - Seconds of film per second, measured. Known here:
 *   without one nothing is scored (`planWithoutSpeed`).
 * @param {number} terms.refetchSecPerFilmSecond
 * @param {number} terms.slowed - How many times slower each of them works than alone.
 * @param {number} terms.killCostSec
 * @param {(at: number) => number} terms.startAt - What a start owes before its first piece exists, at that rate.
 * @param {(at: number) => number} terms.inputEndFrom
 * @returns {{ inOrder: number[], encoders: number, wasted: number }} Compared by
 *   {@link cheaperThan}.
 */
function latenessOf(encoders, { film, wanted, waiting, untilNeeded, rate, refetchSecPerFilmSecond, slowed, killCostSec, startAt,
  inputEndFrom }) {
  const first = firstOf(wanted);
  const last = lastOf(wanted);
  const rankAt = ranksOf(wanted, first, last);
  const ranks = [...new Set(wanted.map((span) => Number(span.priority) || 0))]
    .sort((left, right) => right - left);
  const { at, makers } = scheduleOf(encoders, { film, first, last, untilNeeded, rate, refetchSecPerFilmSecond, startAt, inputEndFrom });
  const awaited = waiting.filter(({ front }) => front !== null);
  const doneAt = new Map(ranks.map((rank) => [rank, 0]));
  let remade = 0;
  for (let index = first; index <= last; index += 1) {
    if (film.isMade(index)) {
      // MADE AGAIN is not a waiting measure: nothing waits on it. It is counted
      // where it belongs, in what the swarm is asked for twice.
      if (encoders.some((encoder) => goesTo(encoder, index))) remade += film.between(index, index + 1);
      continue;
    }
    // A later start is not one of the encoders asked about: the film is finished by
    // these, and none is bought by a start that has not been made.
    const rank = rankAt(index);
    doneAt.set(rank, Math.max(doneAt.get(rank) ?? 0, makers[index - first]?.own ? at[index - first] : Number.POSITIVE_INFINITY));
  }

  // An encoder far behind goes to every piece in the end. It serves a place where
  // it stands there, comes in time, or comes no later than it would if it were
  // put there once it has made the piece under it.
  const isServed = ({ begin, front, due }) => {
    const maker = makers[front - first];
    return maker !== null && maker.own && (maker.at >= begin
      || at[front - first] <= inMicroseconds(Math.max(due, maker.delaySec + killCostSec + startAt(front))));
  };
  const unserved = new Set(awaited.filter((place) => !isServed(place)));

  let late = 0;
  /** When the first piece on no road is needed, for each place. @type {Map<Waiting, number>} */
  const breaks = new Map();
  const inFilm = [...waiting].sort((left, right) => left.begin - right.begin);
  for (let which = 0; which < inFilm.length; which += 1) {
    const place = inFilm[which];
    if (place.front === null) continue;
    const end = which + 1 < inFilm.length ? inFilm[which + 1].begin - 1 : last;
    // Only this place's own waits move its deadlines.
    let stalled = 0;
    for (let index = place.front; index <= end; index += 1) {
      const due = inMicroseconds(untilNeeded(index));
      if (film.isMade(index) || !Number.isFinite(due)) continue;
      if (!makers[index - first]?.own && !breaks.has(place)) breaks.set(place, due);
      stalled = Math.max(stalled, at[index - first] - due);
    }
    if (!unserved.has(place)) late += stalled;
  }

  // A viewer is where the map is most urgent.
  const leftOut = (viewerIsThere) => awaited.filter(({ begin }) => (rankAt(begin) === ranks[0]) === viewerIsThere)
    .map((place) => unserved.has(place) ? 1 : 0);
  return {
    // AS A VECTOR, compared position by position. No weights, and none possible: a
    // weight would be a number nobody measured.
    inOrder: [
      ...leftOut(true),
      late,
      ...leftOut(false),
      breaks.size > 0 ? slowed : 0,
      ...awaited.map((place) => -(breaks.get(place) ?? Number.POSITIVE_INFINITY)),
      ...ranks.map((rank) => doneAt.get(rank) ?? 0)
    ],
    // HOW MANY ENCODERS IT TAKES. Below every rank of the map and above the
    // swarm's bill, so it cannot buy one where the map is indifferent.
    encoders: encoders.length,
    // WHAT THE SWARM PAYS for anything fetched twice, which delays everything.
    wasted: inMicroseconds(remade * refetchSecPerFilmSecond)
  };
}

/**
 * Is the first arrangement cheaper than the second?
 *
 * @param {ReturnType<typeof latenessOf>} left
 * @param {ReturnType<typeof latenessOf>} right
 * @returns {boolean}
 */
function cheaperThan(left, right) {
  // POSITION BY POSITION. A difference at a higher one settles it, and nothing at
  // a lower one can reopen it.
  //
  // There is no margin here and there must not be one. A threshold — "a move
  // must beat staying by at least what moving costs" — was written while the
  // arrival arithmetic charged a run for a piece it had already half made, and
  // it was a prop under a comparison that was wrong rather than indifferent.
  for (let index = 0; index < left.inOrder.length; index += 1) {
    if (left.inOrder[index] !== right.inOrder[index]) {
      return left.inOrder[index] < right.inOrder[index];
    }
  }
  // Where every rank is served identically, fewer encoders: a process, a reader
  // of the piece store and the swarm's bandwidth are all paid by the viewers the
  // ranks above are about.
  if (left.encoders !== right.encoders) {
    return left.encoders < right.encoders;
  }
  return left.wasted < right.wasted;
}

/** @param {WantedSpan[]} windows */
function firstOf(windows) {
  return Math.min(...windows.map((span) => span.from));
}

/** @param {WantedSpan[]} windows */
function lastOf(windows) {
  return Math.max(...windows.map((span) => span.to));
}

/** The microseconds of a second: what the film's times are counted in. */
const MICROSECONDS = 1e6;

/** @param {number} seconds */
const inMicroseconds = (seconds) => Math.round(seconds * MICROSECONDS);

/**
 * The film's times and what is made of it, read once for one plan and asked by
 * every arrangement that plan scores.
 *
 * COUNTED IN WHOLE MICROSECONDS, so that two stretches of equal film are equal
 * exactly, whichever pieces they are read from: the plan compares without a
 * margin, and a difference of two decimal seconds is off in its last bit.
 *
 * @param {import("./CoverageMap.js").CoverageMap} coverage
 * @param {(index: number) => number} startOf
 * @param {number} last - The last piece asked about.
 */
function filmTableOf(coverage, startOf, last) {
  const size = Math.max(0, last) + 2;
  const starts = new Float64Array(size);
  // How much film before each piece is made.
  const made = new Float64Array(size);
  const ready = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) {
    starts[index] = Math.round(startOf(index) * MICROSECONDS);
    ready[index] = coverage.isReady(index) ? 1 : 0;
    if (index > 0) made[index] = made[index - 1] + (ready[index - 1] === 1 ? starts[index] - starts[index - 1] : 0);
  }
  // A piece past the table (an output whose number of pieces is not known) is
  // read from its source. A road with no end goes to `Infinity`, which is no
  // piece: asked for it, the output's times answer where the film begins, the film
  // left was less than none, and an encoder that goes to the film's end was held to
  // be done at once (torrent-tv/meta#574).
  const startAt = (index) => {
    if (index < size) return starts[index];
    return Number.isFinite(index) ? Math.round(startOf(index) * MICROSECONDS) : Number.POSITIVE_INFINITY;
  };
  return {
    /** @param {number} index */
    isMade: (index) => ready[index] === 1,
    /** Seconds of film from where `from` begins to where `to` begins. @param {number} from @param {number} to */
    between: (from, to) => (startAt(to) - startAt(from)) / MICROSECONDS,
    /** Seconds of made film among `from`..`to`, `from` not after `to`. @param {number} from @param {number} to */
    madeBetween: (from, to) => (made[to + 1] - made[from]) / MICROSECONDS,
    /**
     * The piece among `from`..`to + 1` that begins nearest to `seconds` after
     * `from` begins, the later of two as near.
     *
     * @param {number} from
     * @param {number} to
     * @param {number} seconds
     */
    nearestStart(from, to, seconds) {
      const target = startAt(from) + Math.round(seconds * MICROSECONDS);
      let nearest = from;
      while (nearest <= to && startAt(nearest) + startAt(nearest + 1) <= 2 * target) nearest += 1;
      return nearest;
    }
  };
}

/**
 * How long until a number is needed, read off the map.
 *
 * The map states it per stretch, for the stretch's NEAR EDGE, because a stretch
 * is met at its beginning. Every number inside is needed no sooner than that, so
 * taking the stretch's figure for all of them is the safe reading: it can only
 * make the filling earlier than it has to be, never later.
 *
 * Where the map says nothing, nobody is coming and nothing can be late.
 *
 * Inside a stretch the time GROWS with the distance, because a viewer covers a
 * second of film in a second: the number `n` places past the near edge is
 * reached when the film of the `n` pieces before it has been watched. Taking the
 * near edge's figure for every number inside instead makes a whole stretch due
 * at once — measured while building this: the first stretch is as wide as the
 * measured allowance, so its far end was demanded instantly and an encoder was
 * placed on a number another one was already writing.
 *
 * @param {WantedSpan[]} windows
 * @param {(index: number) => number} startOf - The second of the film at which a
 *   piece begins.
 * @returns {(index: number) => number}
 */
export function deadlineReaderFor(windows, startOf) {
  // A TABLE BY SEGMENT, filled once per plan. Read for every segment of every
  // arrangement the plan weighs, a search of every window for each index was
  // the plan's own walk times the windows (r26, torrent-tv/meta#178). Filled
  // span by span with the same rule, the soonest of overlapping spans kept.
  let last = -1;
  for (const span of windows) {
    if (Number.isFinite(span.to) && span.to > last) last = Math.floor(span.to);
  }
  const table = new Float64Array(last + 1).fill(Number.POSITIVE_INFINITY);
  for (const span of windows) {
    const within = withinOf(span);
    if (!Number.isFinite(within)) {
      // Stated as no time at all: nobody is coming here.
      continue;
    }
    const from = Math.max(0, Math.ceil(span.from));
    const near = startOf(from);
    for (let index = from; index <= span.to; index += 1) {
      const here = within + startOf(index) - near;
      if (here < table[index]) {
        table[index] = here;
      }
    }
  }
  return (index) => (index >= 0 && index < table.length ? table[index] : Number.POSITIVE_INFINITY);
}

/**
 * When each number is played, seconds from now: {@link deadlineReaderFor}, and
 * inside the stretch a viewer is in the time the next one states.
 *
 * THE STRETCH A VIEWER IS IN states no time, for he is in it, and where in it is
 * not said: counted from its near edge its last piece was due up to a piece too
 * late, and an encoder started at an input's end was held to be in time
 * (torrent-tv/meta#574). The stretch after it says when he gets there. Whose turn
 * it is goes by the stated times, as the map gives them.
 *
 * @param {WantedSpan[]} windows
 * @param {(index: number) => number} startOf
 * @param {(index: number) => number} untilNeeded
 * @returns {(index: number) => number}
 */
function playedAtReaderFor(windows, startOf, untilNeeded) {
  const sooner = new Map();
  for (const span of windows) {
    if (withinOf(span) !== 0) continue;
    const next = windows.find((other) => other.from === span.to + 1 && (other.priority ?? 0) < (span.priority ?? 0));
    const there = next === undefined ? Number.NaN : withinOf(next);
    if (!Number.isFinite(there)) continue;
    for (let index = Math.max(0, Math.ceil(span.from)); index <= span.to; index += 1) {
      sooner.set(index, Math.min(untilNeeded(index), Math.max(0, there - (startOf(next.from) - startOf(index)))));
    }
  }
  return (index) => sooner.get(index) ?? untilNeeded(index);
}

/**
 * When a window is first needed, in seconds from now: NaN where it says nobody
 * is coming.
 *
 * A stretch stated with no time is somebody waiting at its near edge: that
 * is what stating one means. The rest of it grows with the distance, the
 * same as a stated one — read as due all at once instead, a window as wide
 * as a viewer's cushion demanded its far end instantly and bought an
 * encoder to stand beside one already working.
 * `null` IS A STATEMENT AND IT SAYS NOBODY IS COMING. `undefined` is the
 * absence of one, and a caller that knows only a position is somebody
 * waiting at it.
 *
 * Read through `Number()`, `null` becomes 0 — due NOW — so the film BEHIND
 * the viewers, which the map marks with exactly that, was the most urgent
 * material in the file. Everything followed from it: it bought encoders,
 * it took the run standing in front of the viewer because that run was the
 * nearest encoder to it, and it did so again on every pass. Field 2026-09-08:
 * 39 moves in one session, 24 between three adjacent numbers, one viewer
 * on three encoders, and the picture stood still for 116.7 s in three
 * interruptions, the worst of them 91.8 s.
 *
 * The map has always said it plainly — `{"from":0,"to":57,"priority":1,
 * "withinSeconds":null,"behind":true}` is in the log of every session — and
 * that reading turned it into its opposite. Fourth time in this repository
 * that the input to a calculation was not what the calculation assumed.
 *
 * @param {WantedSpan} span
 * @returns {number}
 */
function withinOf(span) {
  const stated = /** @type {{ withinSeconds?: number }} */ (span).withinSeconds;
  return stated === undefined ? 0 : (stated === null ? Number.NaN : Number(stated));
}

/**
 * WHERE ENCODERS BELONG, from the model rather than from a list of cases.
 *
 * The problem this solves, stated exactly:
 *
 * - the track is a line of segment numbers; `M` are the ones not made;
 * - each `x` carries a DEADLINE `D(x)`, the seconds until somebody needs it.
 *   That is what the priority map is a reading of — a viewer moving forward
 *   covers a second of film in a second, so the time until they are at `x` is
 *   the distance to it. `Infinity` where nobody is coming;
 * - an encoder is a SEQUENTIAL producer: placed at `a`, it delivers `a + j` at
 *   the time the film of `a`..`a + j` takes at `r`, seconds of film per second,
 *   measured. It cannot skip, so its whole schedule follows from where it starts;
 * - the machine affords `k` of them, measured.
 *
 * Two consequences fall out and need no rule of their own. Placements
 * `a_1 < ... < a_k` PARTITION the line: encoder `i` is useful only on
 * `[a_i, a_{i+1})`, because past that its neighbour got there first. And a
 * segment served by encoder `i` arrives after the film of `a_i`..`x` at `r`,
 * which is therefore also the answer to "when would the encoder already placed before it
 * get here" — the second half of the comparison, and the half that was missing.
 *
 * `x` is LATE when it arrives after `D(x)`. The objective is no late segments;
 * where `k` does not stretch to that, lateness beginning as far to the right as
 * possible.
 *
 * THE ALGORITHM is first-fit, left to right:
 *
 *     for each missing x with a finite deadline, ascending:
 *         if some encoder already placed at a makes the film of a..x by D(x):
 *             it covers x
 *         else:
 *             place an encoder at x
 *
 * A LIVE run enters as an encoder already placed at its own head. There is no
 * special case for it.
 *
 * WHY IT IS OPTIMAL. The leftmost missing number with a finite deadline must be
 * covered by somebody. An encoder placed exactly on it delivers it at the
 * earliest time any placement can, and covers the longest suffix any
 * placement can — starting further left only re-makes material and arrives
 * later, starting further right does not cover it at all. So the greedy choice
 * is never worse than any other, and the usual exchange argument carries it to
 * the whole line. This is the known result for FIXED-ORDER scheduling with
 * deadlines: the order is forced, so the argument holds for pieces of any length.
 * General machine minimisation with release times and deadlines is
 * NP-hard; this case is polynomial because the order is forced and each machine
 * covers a contiguous stretch.
 *
 * WHAT WAS TRIED FIRST AND WAS WRONG, kept because each looked reasonable:
 *
 * - `(h - p) * s / (1 - s)`, how long a run stays in front of a viewer moving
 *   forward. It answers a different question: a viewer stopped with an empty
 *   buffer needs the segment now, and at exactly realtime that formula says
 *   "for ever" while the viewer waits thirteen minutes;
 * - whether a run's head lies inside a wanted band — which ties an encoder to
 *   whoever is standing there, and this layer must never know that;
 * - the run's head as a barrier, everything above it placeable. It has no time
 *   in it at all, so it cannot tell two segments ahead from two hundred.
 *
 * Each was a case, not a model. The deadline is the model.
 *
 * @param {ReturnType<typeof filmTableOf>} film
 * @param {Set<object>} surviving - Runs that will still be alive, as encoders
 *   already placed at their own heads.
 * @param {number} rate - Seconds of film made per second by one encoder, measured.
 * @param {number} [refetchSecPerFilmSecond]
 * @param {(at: number) => number} [roadOfStart] - How far a start placed at
 *   `at` earlier in the pass reaches (the plan's `roadOfStart`).
 * @returns {(at: number, bound: number, deadlineAt: (index: number) => number, alsoPlaced?: number[]) => number | null}
 */
function gapFinderFor(film, surviving, rate, refetchSecPerFilmSecond = 0, roadOfStart = () => Number.POSITIVE_INFINITY) {
  /** Encoders already placed: where each stands, and how far its road runs. */
  const placed = [];
  for (const run of surviving) {
    const head = Number(/** @type {{ head?: number }} */ (run).head);
    placed.push({
      at: Number.isFinite(head) ? head : Number(/** @type {{ from: number }} */ (run).from),
      // A live run's road: nothing past its end is reached by it.
      to: roadEndOf(/** @type {LiveRun} */ (run))
    });
  }
  return (at, bound, deadlineAt, alsoPlaced) => {
    const start = Number.isInteger(at) && at > 0 ? at : 0;
    const last = Number.isInteger(bound) ? bound : -1;
    // THE LATE NUMBER THAT IS DUE SOONEST, not the leftmost one.
    //
    // With room for every placement the two are the same answer. With a budget
    // that binds they are not, and the objective decides: lateness pushed as far
    // to the right as possible means the soonest deadline is served first. A
    // walk by number gave the one machine to a viewer due in ten minutes while
    // another stood waiting with an empty buffer.
    //
    // Ties go to the smaller number, so the answer does not depend on the order
    // the map happens to be in.
    let best = null;
    let bestDue = Number.POSITIVE_INFINITY;
    // Where every encoder already placed stands. The made film between it and
    // the number the walk is on is read from the plan's table: counted again for
    // every number, a two-hour film made this one walk millions of steps, and the
    // plan held the proxy's thread for most of every second (Home Assistant
    // 2026-10-08, torrent-tv/meta#151).
    const standing = [...placed.map((live) => live.at), ...(alsoPlaced ?? [])];
    const roadEnds = [...placed.map((live) => live.to), ...(alsoPlaced ?? []).map(roadOfStart)];
    for (let index = start; index <= last; index += 1) {
      if (film.isMade(index)) {
        continue;
      }
      const deadline = deadlineAt(index);
      if (!Number.isFinite(deadline)) {
        // NOBODY IS COMING HERE, so nothing can be late — but the film is still
        // wanted, and this is where spare capacity goes. The number is proposed;
        // whether an encoder is actually spent on it is the score's answer, and
        // the score puts anything anybody is waiting for first.
        return index;
      }
      // When would the SOONEST of those already placed get here? Encoders placed
      // EARLIER IN THIS PASS count: the first one placed for a viewer covers the
      // stretch in front of them, and without counting it the walk placed a
      // second and a third on the very next numbers — three processes a segment
      // apart for one person, which is the waste this model exists to refuse.
      let soonest = Number.POSITIVE_INFINITY;
      for (let which = 0; which < standing.length; which += 1) {
        const a = standing[which];
        if (a > index || index > roadEnds[which]) {
          // Standing past it, or on a road that ends before it. Encoders only
          // move forward, so it never will.
          continue;
        }
        if (a === index) {
          // Standing ON it. No placement is faster than the one already made.
          soonest = 0;
          break;
        }
        // WHEN THIS BODY GETS HERE, and both terms of it.
        //
        // Its own encoding of everything between, and the swarm's price for the
        // film it would fetch a SECOND time — every number between that is
        // already made, it makes again. That second term is why "should this
        // encoder drive on or be moved" is not a question of its own: an
        // encoder with three hundred made pieces in front of it is simply slow
        // to arrive, and the model compares arrivals. Asked separately it was a
        // second authority over the same encoder, and the two disagreed.
        const arrival = film.between(a, index + 1) / rate
          + film.madeBetween(a, index) * refetchSecPerFilmSecond;
        if (arrival < soonest) {
          soonest = arrival;
        }
      }
      if (soonest <= deadline) {
        // Somebody gets here in time. Nothing to decide.
        continue;
      }
      // IT IS LATE, AND THAT IS ALL THIS DECIDES. Whether filling it is worth
      // the price is not asked here: this only proposes candidates, and the
      // score decides how many of them are taken and by whom. Asked here as
      // well, it was a second cost model beside the objective — with its own
      // idea of what a process costs — and the two disagreed at exactly
      // realtime, where every next piece is marginally late and each looked
      // worth its own encoder.
      if (deadline < bestDue) {
        best = index;
        bestDue = deadline;
      }
    }
    return best;
  };
}

/**
 * The last number of a stretch that begins at `from` and is `length` long.
 *
 * `-1` when the length is not finite, which is this layer's word for a run with
 * no end: the film's length is not known, so there is nothing to stop it at, and
 * a number invented here would be an end nobody measured.
 *
 * @param {number} from
 * @param {number} length
 * @returns {number}
 */
function endOfStretch(from, length) {
  return Number.isFinite(length) ? from + Math.max(1, length) - 1 : -1;
}

/**
 * The lowest number a viewer is waiting for that is not ready — what the plan
 * is judged by.
 *
 * Not used to decide anything: it is the figure a log line carries, so that a
 * plan that keeps producing while a viewer waits is visible rather than
 * inferred.
 *
 * @param {import("./CoverageMap.js").CoverageMap} coverage
 * @param {WantedSpan[]} windows
 * @returns {number | null}
 */
export function firstUnmetWant(coverage, windows) {
  let lowest = null;
  for (const span of windows ?? []) {
    for (let at = span.from; at <= span.to; at += 1) {
      if (!coverage.isReady(at)) {
        if (lowest === null || at < lowest) {
          lowest = at;
        }
        break;
      }
    }
  }
  return lowest;
}

/**
 * Where to put the encoders this machine can afford.
 *
 * Two things are wanted of a division of the film, and they are wanted in this
 * order:
 *
 * 1. **the viewer must not stop.** An encoder starting at `q` stays ahead of a
 *    viewer at `p` while `y / s <= q + y - p`, so it holds `(q - p) * s / (1-s)`
 *    of film and no more. Beyond that the viewer catches it, and the next
 *    encoder has to be standing there. That is where the first ones go, and it
 *    is why the stretches grow: the further off one starts, the later the
 *    viewer arrives and the longer it may work;
 * 2. **the film should be finished as soon as possible.** Once the viewer is
 *    safe, whatever is left is divided EQUALLY between the encoders that
 *    remain: equal shares finish together, and any other division finishes when
 *    its longest share does. That is what makes seeking cheap — the film exists.
 *
 * At or above realtime the first requirement is met by one encoder for the
 * whole film, and every other encoder goes to the second — which is the common
 * case on a copied picture, and is why "one viewer, one encoder" was never the
 * rule.
 *
 * @param {object} params
 * @param {import("./CoverageMap.js").CoverageMap} params.coverage
 * @param {WantedSpan[]} params.windows - The merged map, in this output's own
 *   numbering. Its highest-numbered band starts where the viewer is.
 * @param {number} params.howMany - What the machine affords.
 * @param {number[]} [params.fronts] - The pieces waited for, in the order they
 *   are served.
 * @param {(placed: number[]) => number | null} [params.firstLate] - The place that helps the first piece that is late
 *   with encoders at `placed`, null where none is.
 * @param {number} params.speedX - Measured. Zero when nothing has measured it,
 *   and then only the first requirement can be served.
 * @param {(at: number, bound: number, deadlineAt: (index: number) => number, placed: number[]) => number | null} [params.firstGap] -
 *   Where a gap may be opened. Defaults to the map's own answer; the plan hands
 *   in one that also counts a number a live run has claimed but will not reach
 *   before it is needed, which is the only way anybody beyond a working encoder
 *   is served.
 * @param {(index: number) => number} [params.deadlineAt] - Seconds until that
 *   number is needed. `Infinity` where nobody is coming. Absent means every
 *   stated want is due now.
 * @returns {number[]} Where to start each encoder, ascending.
 */
function placeEncoders({
  coverage,
  windows,
  howMany,
  fronts = [],
  firstLate = () => null,
  firstGap = null,
  deadlineAt = null,
  // WHERE TWO ENCODERS SHARE A STRETCH, and whether a second is worth having at
  // all. Derived by whoever holds the measurements — the rates, the contention
  // penalty, what a start costs — because this function is positional and holds
  // none of them. The default is the midpoint, which IS the answer when both are
  // fresh and owe the same, and is what a caller with nothing measured falls
  // back on.
  splitAt = (from, to) => from + Math.floor((to - from + 1) / 2),
  // How much film `pieces` pieces from `from` hold: the widest run is the one
  // with the most film in it. Absent, every piece counts the same.
  filmOf = (_from, pieces) => pieces
}) {
  if (!(howMany > 0) || windows.length === 0) {
    return [];
  }
  // NOW when the caller says nothing. A stated want with no time is somebody
  // waiting on it — that is what stating one means — so the honest reading is
  // that it is due. `Infinity` is a statement in its own right and has to be
  // made: it says nobody is coming.
  const untilNeeded = deadlineAt ?? (() => 0);
  /** Where this pass has placed so far — each one covers what it can reach. */
  const placedHere = [];
  const gapAt = firstGap
    ? (at, bound) => firstGap(at, bound, untilNeeded, placedHere)
    : (at, bound) => coverage.firstGapFrom(at, bound);

  // CANDIDATES COME FROM THE PRIORITY MAP, IN THE ORDER THE MAP STATES.
  //
  // The map already answers every question that was being re-derived here. Its
  // ranks say what matters most — the number a viewer is stopped on, then what
  // is in front of them band by band, then the rest of the track, and last of
  // all what lies behind them. A pause flattens those ranks; a seek moves them;
  // a second viewer merges into them. So walking the map in its own order is
  // what "ahead before behind" means, and nothing here has to work out where the
  // viewers are.
  //
  // It was not read that way. This walked the film by number and proposed
  // whatever was late, then a second pass divided the leftovers — an order of
  // its own invention, which put the beginning of the file before the film in
  // front of a viewer and, at one point, proposed #0, #1 and #2 as three
  // separate places.
  //
  // One candidate per zone: the first number in it nobody has and nobody
  // reaches in time. Zones with no deadline can have nothing late in them, so
  // there it is simply the first number nobody has — which is how spare capacity
  // comes to finish the file.
  /** @type {number[]} */
  const places = [];
  //
  // Of zones of one rank, the one whose turn it is first (`waitingOn`).
  const turnOf = (zone) => {
    const turn = fronts.findIndex((front) => zone.from <= front && front <= zone.to);
    return turn === -1 ? fronts.length : turn;
  };
  const byRank = [...windows].sort(
    (left, right) => (right.priority ?? 0) - (left.priority ?? 0)
      || turnOf(left) - turnOf(right) || left.from - right.from
  );
  const offer = (at) => {
    if (at === null || places.includes(at) || places.length >= howMany) {
      return false;
    }
    places.push(at);
    placedHere.push(at);
    return true;
  };
  // First the pieces waited for; then what is late even where an encoder is started
  // again at the end of each road; then one for each zone that has none.
  for (const front of fronts) offer(gapAt(front, front));
  while (offer(firstLate(placedHere)));
  for (const zone of byRank) {
    if (!places.some((at) => zone.from <= at && at <= zone.to)) offer(gapAt(zone.from, zone.to));
  }

  // AND WHERE TO SPLIT WHAT IS LEFT, for the capacity the map has not spent.
  //
  // The search above proposes only what is LATE, so once one encoder covers a
  // zone in time that zone proposes nothing more — and a machine that holds four
  // ran one. Finishing a contiguous stretch soonest with several machines of the
  // same speed means dividing it between them, which is where these come from:
  // the widest run of film between two encoders, split.
  //
  // Proposing is not spending. The score decides whether another process is
  // worth it, and its first term — how late the film is — always outranks its
  // second, so this can never take capacity from somebody waiting.
  while (places.length < howMany) {
    const edges = [...places].sort((left, right) => left - right);
    let widestFrom = null;
    let widest = 0;
    for (let index = 0; index <= edges.length; index += 1) {
      const from = index === 0 ? firstOf(windows) : edges[index - 1] + 1;
      const to = index === edges.length ? lastOf(windows) : edges[index] - 1;
      const room_ = coverage.unmadeRunFrom(from);
      const wide = filmOf(from, room_);
      if (to >= from && wide > widest) {
        // WHERE THE TWO OF THEM MEET, calculated rather than halved. Halving is
        // the answer only when both encoders are fresh and owe the same, and it
        // was applied to every case — one already working is partway through a
        // piece while a new one owes its whole start, so the point where they
        // finish together lies further on. Nothing back means a second encoder
        // does not pay for itself here at all: two under this host's measured
        // contention against one at full speed, a comparison halving never made.
        const meet = splitAt(from, Math.min(from + room_ - 1, to));
        if (meet !== null) {
          widest = wide;
          widestFrom = meet;
        }
      }
    }
    if (widestFrom === null) {
      break;
    }
    const at = coverage.firstGapFrom(widestFrom, lastOf(windows));
    if (at === null || places.includes(at)) {
      break;
    }
    places.push(at);
    placedHere.push(at);
  }

  // These are CANDIDATES, not decisions. What is late proposes first, because
  // that is what a viewer feels; what is merely unmade proposes after it. The
  // score decides which of them are worth a process, and a paused viewer, who
  // states no deadline at all, therefore still leaves the file being finished
  // rather than the machine falling idle.
  return places.sort((left, right) => left - right);
}

