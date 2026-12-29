/**
 * @file The phase of a viewing, as the viewer states it (torrent-tv/meta#539): `waiting`, `playing` or paused. The
 * start forecast is needed while the viewer waits, and while it has not yet stated its phase in the current viewing:
 * before its first report, and after a seek until a report that names the new seek arrives.
 * Over `Viewer` alone; nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Viewer } from "../../services/viewer/Viewer.js";
import { SEEK_A, SEEK_B, SEEK_C, withSeek } from "./helpers/viewer-seeks.js";

/** A viewer that has reported nothing. */
function viewerOf() {
  const viewer = new Viewer("viewer", 1_000);
  assert.equal(typeof viewer.forecastNeeded, "function",
    "Viewer does not say whether the start forecast is needed: forecastNeeded is missing");
  return withSeek(viewer, SEEK_A);
}

const PHASES = Object.freeze({
  waiting: { playing: false, waiting: true },
  playing: { playing: true, waiting: false },
  paused: { playing: false, waiting: false }
});

/** The page's report of a phase, in a viewing. */
function say(viewer, phase, seekId, at = 2_000) {
  viewer.report({ bufferedAheadSec: 5, positionSeconds: 10, seekId, ...PHASES[phase] }, at);
}

test("a viewer that has stated nothing needs the forecast, in any viewing", () => {
  const viewer = viewerOf();
  assert.equal(viewer.forecastNeeded(SEEK_A), true);
  assert.equal(viewer.forecastNeeded(SEEK_C), true);
});

test("a viewer that states waiting needs the forecast; one that states playing or a pause does not", () => {
  for (const [phase, needed] of [["waiting", true], ["playing", false], ["paused", false]]) {
    const viewer = viewerOf();
    say(viewer, phase, SEEK_A);
    assert.equal(viewer.forecastNeeded(SEEK_A), needed, phase);
    assert.equal(viewer.phaseSeekId, SEEK_A, `the report of ${phase} set the phase of the first seek`);
  }
});

test("a stall during playback puts the viewer back in the waiting phase, and the report that ends it takes it out", () => {
  const viewer = viewerOf();
  say(viewer, "playing", SEEK_A);
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
  say(viewer, "waiting", SEEK_A, 3_000);
  assert.equal(viewer.forecastNeeded(SEEK_A), true);
  say(viewer, "playing", SEEK_A, 4_000);
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
  say(viewer, "paused", SEEK_A, 5_000);
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
  say(viewer, "waiting", SEEK_A, 6_000);
  assert.equal(viewer.forecastNeeded(SEEK_A), true);
});

test("a seek puts the viewer in the waiting phase until a report that names it says otherwise", () => {
    const viewer = viewerOf();
    say(viewer, "playing", SEEK_A);
    assert.equal(viewer.forecastNeeded(SEEK_A), false);
    withSeek(viewer, SEEK_B, 3_000);
    assert.equal(viewer.forecastNeeded(SEEK_B), true, "no report names the new seek yet");
    say(viewer, "playing", SEEK_A, 3_100);
    assert.equal(viewer.forecastNeeded(SEEK_B), true, "a report that names the earlier seek cannot end the waiting");
    assert.equal(viewer.phaseSeekId, SEEK_A, "and does not set the phase of the new seek");
    say(viewer, "waiting", SEEK_B, 3_200);
    assert.equal(viewer.forecastNeeded(SEEK_B), true);
    assert.equal(viewer.phaseSeekId, SEEK_B);
    say(viewer, "playing", SEEK_B, 3_300);
    assert.equal(viewer.forecastNeeded(SEEK_B), false, "a report that names the new seek and says playing");
    assert.equal(viewer.phaseSeekId, SEEK_B);
  });

test("a pause after a seek takes the viewer out of the waiting phase as playing does", () => {
  const viewer = viewerOf();
  say(viewer, "playing", SEEK_A);
  withSeek(viewer, SEEK_B, 3_000);
  say(viewer, "paused", SEEK_B, 3_100);
  assert.equal(viewer.forecastNeeded(SEEK_B), false);
});
