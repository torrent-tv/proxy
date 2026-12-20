/**
 * @file The rule "a kept result is served while it is true" (torrent-tv/meta#539) replayed over logged answers: for
 * each consecutive pair of one logged sequence whose first answer is not ready with a stated wait, the first answer is
 * finished as a run's result, and the second answer's marks and time ask whether it is still true. A kept result never
 * authorises playback: no pair it serves has a ready answer next.
 *
 * The fixture (`fixtures/forecast-kept-replay.json`, its `.md` says where it came from) holds the fields of the
 * answers the marks and the rule read, no log line. The checks go through `ViewerPlaybackState` and
 * `services/viewer/stored-forecast.js` alone: plain viewer and output objects, the clock the check's, no torrent.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";

const AC = {};

const SEQUENCES = JSON.parse(readFileSync(new URL("./fixtures/forecast-kept-replay.json", import.meta.url), "utf8"));

// The fixture's own size, from its extraction (fixtures/forecast-kept-replay.json.md): sequences of two answers or
// more, their answers and their consecutive pairs.
const FIXTURE_SEQUENCES = 296;
const FIXTURE_ANSWERS = 3_144;
const FIXTURE_PAIRS = 2_848;

// Counts of the replay, from the design's "Measurements" (Replay) as the extraction of the fixture reproduces them:
//  - the pairs whose first answer is not ready with a stated wait: 1,125 here (the design states 1,127 for a set of
//    copied files that was not found; see the fixture's .md);
//  - served with the marks of this test (buffer, position, prepared segments, subtitle, and each source's planned
//    pieces, unknown pieces and `complete`): 251, none followed by a ready answer, as the design states.
// With the cheap marks alone (the same without the sources) the same replay serves 386 pairs, 3 of them followed by a
// ready answer 0.5 to 3.5 s before the stated wait ended: that is why the source pieces are marks. Kept as a comment,
// not asserted (design, "What a result is true of").
const KEEPABLE_PAIRS = 1_125;
const SERVED_PAIRS = 251;

/** The marks of a logged answer: what the request's own input would state, compared by value. */
function marksOf(answer) {
  return {
    bufferedSeconds: answer.bufferedSeconds,
    positionSeconds: answer.positionSeconds,
    preparedSegments: answer.tracks,
    subtitles: answer.subtitles,
    sources: answer.sources
  };
}

/** What the forecast stated, the part the rule reads. */
function predictedOf(answer) {
  return { version: 1, ready: answer.ready, delaySeconds: answer.delaySeconds, reason: answer.reason };
}

/** Every consecutive pair of every sequence. */
function pairs() {
  const result = [];
  for (const sequence of SEQUENCES) {
    for (let index = 1; index < sequence.length; index += 1) result.push([sequence[index - 1], sequence[index]]);
  }
  return result;
}

/**
 * The behaviour the implementer writes, loaded here so that its absence is the failure message and not an import
 * error of the whole file.
 */
async function behaviour() {
  let stored;
  try {
    stored = await import("../../services/viewer/stored-forecast.js");
  } catch (error) {
    assert.fail("services/viewer/stored-forecast.js does not exist: a kept result is not served from a not-ready "
      + `answer with a stated wait (${error?.code ?? error?.message})`);
  }
  assert.equal(typeof stored.keepable, "function",
    "services/viewer/stored-forecast.js has no keepable(predicted): it does not say which results are kept");
  const state = new ViewerPlaybackState();
  for (const name of ["beginForecast", "finishForecast", "keptStillTrue"]) {
    assert.equal(typeof state[name], "function",
      `ViewerPlaybackState.${name} does not exist: a kept result is not served from a not-ready answer with a stated wait`);
  }
  return stored;
}

/**
 * One pair on a state of its own: the first answer is a run's finished result at its time, the second answer asks at
 * its time. Returns what `keptStillTrue` gave.
 */
function replayPair(t, clock, [first, second]) {
  const state = new ViewerPlaybackState();
  const viewer = {};
  const output = {};
  clock.ms = first.at;
  const began = state.beginForecast(viewer, output, 0);
  assert.ok(began.run, "a request that finds no run begins one");
  state.finishForecast(viewer, output, began.run, { marks: marksOf(first), predicted: predictedOf(first) });
  clock.ms = second.at;
  const next = state.beginForecast(viewer, output, 0);
  assert.ok(next.run, "a request after the end of the run begins its own");
  return state.keptStillTrue(viewer, output, next.run, marksOf(second), second.at);
}

function clockOf(t) {
  const clock = { ms: 0 };
  t.mock.method(performance, "now", () => clock.ms);
  return clock;
}

test("a kept result never authorises playback: the replay serves no pair whose next answer is ready",
  AC, async t => {
    const { keepable } = await behaviour();
    assert.equal(SEQUENCES.length, FIXTURE_SEQUENCES, "the fixture's sequences");
    assert.equal(SEQUENCES.reduce((sum, sequence) => sum + sequence.length, 0), FIXTURE_ANSWERS, "the fixture's answers");
    assert.equal(pairs().length, FIXTURE_PAIRS, "the fixture's consecutive pairs");
    const clock = clockOf(t);
    let keepablePairs = 0;
    let served = 0;
    let servedThenReady = 0;
    for (const pair of pairs()) {
      if (!keepable(predictedOf(pair[0]))) continue;
      keepablePairs += 1;
      const answered = replayPair(t, clock, pair);
      if (!answered?.answer) continue;
      served += 1;
      if (pair[1].ready === true) servedThenReady += 1;
    }
    assert.equal(keepablePairs, KEEPABLE_PAIRS, "the pairs whose first answer is not ready with a stated wait");
    assert.equal(served, SERVED_PAIRS, "the pairs served while the marks are equal and the stated wait has not passed");
    assert.equal(servedThenReady, 0,
      "a kept result never authorises playback: a served pair was followed by a ready answer");
  });

test("a ready answer or an answer with no stated wait is never kept, so no pair that starts with one is served",
  AC, async t => {
    const { keepable } = await behaviour();
    const clock = clockOf(t);
    let checked = 0;
    let served = 0;
    for (const pair of pairs()) {
      const first = pair[0];
      if (first.ready !== true && first.delaySeconds !== null) continue;
      assert.equal(keepable(predictedOf(first)), false, "an answer that is ready or has a null wait is not keepable");
      checked += 1;
      if (replayPair(t, clock, pair)?.answer) served += 1;
    }
    assert.ok(checked > 0, "the fixture has pairs that start with a ready answer or a null wait");
    assert.equal(served, 0, "a kept result is never made from a ready answer or one with no stated wait");
  });

test("a served pair is answered with the wait that remains: the stated wait minus the age, positive",
  AC, async t => {
    const { keepable } = await behaviour();
    const clock = clockOf(t);
    let served = 0;
    for (const pair of pairs()) {
      const [first, second] = pair;
      if (!keepable(predictedOf(first))) continue;
      const answered = replayPair(t, clock, pair);
      if (!answered?.answer) continue;
      served += 1;
      const gapMs = second.at - first.at;
      assert.equal(answered.ageMs, gapMs, "the age is the time since the run that made the kept result began");
      assert.ok(answered.remainingSeconds > 0, "a served pair has a wait that remains");
      assert.ok(Math.abs(answered.remainingSeconds - (first.delaySeconds - gapMs / 1000)) < 1e-6,
        `the remaining wait is ${first.delaySeconds} less ${gapMs / 1000} s, not ${answered.remainingSeconds}`);
    }
    assert.equal(served, SERVED_PAIRS);
  });
