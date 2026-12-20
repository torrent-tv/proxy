/**
 * @file The phase of a viewing, as the viewer states it (torrent-tv/meta#539): `waiting`, `playing` or paused. The
 * start forecast is needed while the viewer waits, and while it has not yet stated its phase in the current viewing:
 * before its first report, and after its generation has risen until a report made in the new generation arrives.
 * Over `Viewer` alone; nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Viewer } from "../../services/viewer/Viewer.js";

/** A viewer that has reported nothing. */
function viewerOf() {
  const viewer = new Viewer("viewer", 1_000);
  assert.equal(typeof viewer.forecastNeeded, "function",
    "Viewer does not say whether the start forecast is needed: forecastNeeded is missing");
  return viewer;
}

const PHASES = Object.freeze({
  waiting: { playing: false, waiting: true },
  playing: { playing: true, waiting: false },
  paused: { playing: false, waiting: false }
});

/** The page's report of a phase, in a viewing. */
function say(viewer, phase, generation, at = 2_000) {
  viewer.report({ bufferedAheadSec: 5, positionSeconds: 10, generation, ...PHASES[phase] }, at);
}

test("a viewer that has stated nothing needs the forecast, in any viewing", () => {
  const viewer = viewerOf();
  assert.equal(viewer.forecastNeeded(0), true);
  assert.equal(viewer.forecastNeeded(3), true);
});

test("a viewer that states waiting needs the forecast; one that states playing or a pause does not", () => {
  for (const [phase, needed] of [["waiting", true], ["playing", false], ["paused", false]]) {
    const viewer = viewerOf();
    say(viewer, phase, 0);
    assert.equal(viewer.forecastNeeded(0), needed, phase);
    assert.equal(viewer.phaseGeneration, 0, `the report of ${phase} set the phase in generation 0`);
  }
});

test("a stall during playback puts the viewer back in the waiting phase, and the report that ends it takes it out", () => {
  const viewer = viewerOf();
  say(viewer, "playing", 0);
  assert.equal(viewer.forecastNeeded(0), false);
  say(viewer, "waiting", 0, 3_000);
  assert.equal(viewer.forecastNeeded(0), true);
  say(viewer, "playing", 0, 4_000);
  assert.equal(viewer.forecastNeeded(0), false);
  say(viewer, "paused", 0, 5_000);
  assert.equal(viewer.forecastNeeded(0), false);
  say(viewer, "waiting", 0, 6_000);
  assert.equal(viewer.forecastNeeded(0), true);
});

test("a seek, which raises the generation, puts the viewer in the waiting phase until a report of the new generation says otherwise", () => {
    const viewer = viewerOf();
    say(viewer, "playing", 0);
    assert.equal(viewer.forecastNeeded(0), false);
    viewer.assignments.statedGeneration(1, 3_000);
    assert.equal(viewer.forecastNeeded(1), true, "no report of generation 1 yet");
    say(viewer, "playing", 0, 3_100);
    assert.equal(viewer.forecastNeeded(1), true, "a report made in the earlier viewing cannot end the waiting");
    assert.equal(viewer.phaseGeneration, 0, "and does not set the phase");
    say(viewer, "waiting", 1, 3_200);
    assert.equal(viewer.forecastNeeded(1), true);
    assert.equal(viewer.phaseGeneration, 1);
    say(viewer, "playing", 1, 3_300);
    assert.equal(viewer.forecastNeeded(1), false, "a report of generation 1 that says playing");
    assert.equal(viewer.phaseGeneration, 1);
  });

test("a pause in the new viewing takes the viewer out of the waiting phase as playing does", () => {
  const viewer = viewerOf();
  say(viewer, "playing", 0);
  viewer.assignments.statedGeneration(1, 3_000);
  say(viewer, "paused", 1, 3_100);
  assert.equal(viewer.forecastNeeded(1), false);
});

test("a report of an earlier viewing that says waiting does not start a waiting phase of the current one", () => {
  const viewer = viewerOf();
  say(viewer, "playing", 1);
  viewer.assignments.statedGeneration(2, 3_000);
  say(viewer, "playing", 2, 3_100);
  assert.equal(viewer.forecastNeeded(2), false);
  say(viewer, "waiting", 1, 3_200);
  assert.equal(viewer.forecastNeeded(2), false, "a late report of generation 1 says nothing of the viewing of generation 2");
  assert.equal(viewer.phaseGeneration, 2);
});
