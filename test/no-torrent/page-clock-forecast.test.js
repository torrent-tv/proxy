/**
 * @file The start forecast over pieces read from their own bytes and the page's report of what it holds: both are on
 * the page's clock (torrent-tv/meta#263, spec `media-clock`). The shared init states an edit of one picture frame,
 * 42 ms, and 1024 samples of sound; the browser applies it, so no piece may be moved by it.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { predictPlaybackReadiness } from "../../services/viewer/playback-readiness.js";
import { clockScene, CUTS, edgesOf, pieceBytes, servedMedia, sharedInitOf } from "./support/page-clock-scene.js";

const toMicroseconds = seconds => Number(seconds.toFixed(6));

/** The wait of a scene, and why. */
function waitOf(scene) {
  const { reason, delaySeconds } = predictPlaybackReadiness(clockScene(scene));
  return { reason, delaySeconds: delaySeconds === null ? null : toMicroseconds(delaySeconds) };
}

/** The refusal of a scene with a hole, its edges to the microsecond. */
function holeOf(scene) {
  const { reason, discontinuity } = predictPlaybackReadiness(clockScene(scene));
  return { reason, segmentIndex: discontinuity?.segmentIndex,
    edges: discontinuity && [discontinuity.contiguousEndSeconds, discontinuity.rangeStartSeconds].map(toMicroseconds) };
}

for (const [name, loading] of [["loads the piece after the cut", 480], ["names no fragment", null]]) {
  test(`a seek to a cut with only the piece before it held waits for the next piece when the page ${name}`,
    () => {
      // One piece of 7,700,000 bytes at 20 Mbit/s is 3.08 s, less the 3 us of the report's error the page may hold.
      assert.deepEqual(waitOf({ loading }), { reason: "minimum-safe-delay", delaySeconds: 3.079997 });
    });
}

test("a seek to just before a cut waits for the piece after it, less the media the page still holds", () => {
  assert.deepEqual(waitOf({ positionSeconds: 4999.9 }), { reason: "minimum-safe-delay", delaySeconds: 2.979997 });
});

test("a seek to just after a cut waits for the piece it lands in and no other", () => {
  assert.deepEqual(waitOf({ positionSeconds: 5000.02 }), { reason: "minimum-safe-delay", delaySeconds: 3.08 });
});

test("a seek into a piece the page holds whole starts at once when the page names no fragment", () => {
  assert.deepEqual(waitOf({ positionSeconds: 4995 }), { reason: "trajectory-safe-now", delaySeconds: 0 });
});

test("a seek into a piece the page holds whole starts at once when the page loads the next one", () => {
  assert.deepEqual(waitOf({ positionSeconds: 4995, loading: 480 }), { reason: "trajectory-safe-now", delaySeconds: 0 });
});

test("a seek to a cut with a soundtrack beside the picture waits for the pieces of both", () => {
  // The picture's piece, 3.08 s, after two of the sound's, 0.0676 s each.
  assert.deepEqual(waitOf({ withSound: true }), { reason: "minimum-safe-delay", delaySeconds: 3.2152 });
});

test("a piece of sound lies before its cut by the encoder's delay", () => {
  const [, sound] = clockScene({ withSound: true }).tracks;
  const { mediaRanges } = sound.segments.find(({ index }) => index === 479);

  assert.deepEqual(edgesOf(mediaRanges), [4989.561667, 4999.978667]);
});

test("two pieces that hold picture and sound meet at their cut", () => {
  const pieces = [[0, 10.417], [10.417, 20.833]].map(cut => pieceBytes({ picture: cut, sound: cut }));
  const init = sharedInitOf(pieces[0]);

  assert.deepEqual(pieces.map(bytes => edgesOf(servedMedia(bytes, init))), [[0, 10.417], [10.417, 20.833]]);
});

test("a piece of picture and sound is held only where it holds both, with the shorter frame", () => {
  const bytes = pieceBytes({ picture: [10.5, 20.833], sound: [10.417, 20.833] });
  const media = servedMedia(bytes, sharedInitOf(bytes));

  assert.deepEqual(edgesOf(media), [10.5, 20.833]);
  // 1024 samples of sound at 48,000 a second are shorter than the picture's 42 ms.
  assert.deepEqual(media.ranges.map(({ frame }) => Number(frame) / Number(media.timescale)), [1024 / 48_000]);
});

test("the first piece of a film held by the page is held from the film's zero", () => {
  const { bufferedSeconds } = predictPlaybackReadiness(clockScene({ positionSeconds: 0, durationSeconds: 31.25,
    cuts: { 0: CUTS[0], 1: [10.417, 20.833], 2: [20.833, 31.25] }, holds: [{ start: 0, end: 10.417 }] }));

  assert.equal(toMicroseconds(bufferedSeconds), 10.417);
});

test("pieces follow the offset by which the page moves its clock", () => {
  assert.deepEqual(waitOf({ positionSeconds: 4999.5, offsetSeconds: -0.5, loading: 480,
    holds: [{ start: 4989.083, end: 4999.5 }] }), { reason: "minimum-safe-delay", delaySeconds: 3.079997 });
});

test("a hole after the held piece is refused with the edges of its media", () => {
  assert.deepEqual(holeOf({ media: { 480: [5000.1, 5010.417] } }),
    { reason: "media-continuity-unavailable", segmentIndex: 480, edges: [5000.000003, 5000.1] });
});

test("a hole further on is refused at the piece it stands before", () => {
  assert.deepEqual(holeOf({ media: { 481: [5010.617, 5020.833] } }),
    { reason: "media-continuity-unavailable", segmentIndex: 481, edges: [5010.417, 5010.617] });
});
