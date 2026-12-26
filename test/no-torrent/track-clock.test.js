/**
 * @file The two clocks of a track as the readiness line states them: where the proxy and where the page place the end
 * of the same piece (torrent-tv/meta#263, spec `media-clock`).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { clockScene, PAGE_HOLDS } from "./support/page-clock-scene.js";

/** The clock of the scene's picture, or of the track given. */
async function clockOf({ track = clockScene().tracks[0], clientRanges = track.clientRanges, playerOffsetSeconds = 0 } = {}) {
  const { trackClockOf } = await import("../../services/viewer/track-clock.js");
  return trackClockOf({ segments: track.segments, clientRanges, playerOffsetSeconds });
}

/** Pieces read as whole-second ranges, `[index, start, end]`. */
const piecesOf = (...pieces) => ({ clientRanges: [], segments: pieces.map(([index, start, end]) => ({ index,
  startSeconds: start, endSeconds: end,
  mediaRanges: { timescale: 1n, ranges: [{ start: BigInt(start), end: BigInt(end), frame: 0n }] } })) });

const NO_PLACE = { segment: null, placedEndSeconds: null, pageEndSeconds: null };

test("the clock names the piece and the range whose ends lie nearest, not the first of either", async () => {
  assert.deepEqual(await clockOf(),
    { playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 });
});

test("the clock places the piece by the page's offset", async () => {
  assert.deepEqual(await clockOf({ playerOffsetSeconds: -0.5, clientRanges: [{ start: 4989.083, end: 4999.5 }] }),
    { playerOffsetSeconds: -0.5, segment: 479, placedEndSeconds: 4999.5, pageEndSeconds: 4999.5 });
});

test("ends that differ are both stated, whichever is later", async () => {
  const track = piecesOf([3, 0, 10], [4, 10, 20]);

  assert.deepEqual(await clockOf({ track, clientRanges: [{ start: 0, end: 12 }] }),
    { playerOffsetSeconds: 0, segment: 3, placedEndSeconds: 10, pageEndSeconds: 12 });
  assert.deepEqual(await clockOf({ track, clientRanges: [{ start: 0, end: 17 }] }),
    { playerOffsetSeconds: 0, segment: 4, placedEndSeconds: 20, pageEndSeconds: 17 });
});

test("the ends are stated to the microsecond", async () => {
  const [, sound] = clockScene({ withSound: true }).tracks;

  assert.deepEqual(await clockOf({ track: sound }),
    { playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 4999.978667, pageEndSeconds: 4999.978666 });
  assert.deepEqual(await clockOf({ track: sound, clientRanges: [{ start: 4989.562, end: 4999.9786664 }] }),
    { playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 4999.978667, pageEndSeconds: 4999.978666 });
});

test("the nearest range is named though the page holds another further on", async () => {
  assert.deepEqual(await clockOf({ track: piecesOf([3, 0, 10]),
    clientRanges: [{ start: 0, end: 10 }, { start: 20, end: 30 }] }),
    { playerOffsetSeconds: 0, segment: 3, placedEndSeconds: 10, pageEndSeconds: 10 });
});

test("a piece that is not read hides none read after it", async () => {
  const track = piecesOf([0, 0, 10], [3, 20, 30]);
  track.segments[0].mediaRanges = undefined;

  assert.deepEqual(await clockOf({ track, clientRanges: [{ start: 0, end: 30 }] }),
    { playerOffsetSeconds: 0, segment: 3, placedEndSeconds: 30, pageEndSeconds: 30 });
});

test("an offset the page has not stated stays unknown while the ends are stated", async () => {
  assert.deepEqual(await clockOf({ playerOffsetSeconds: null }),
    { playerOffsetSeconds: null, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 });
});

for (const [name, clientRanges] of [["no ranges", []], ["nothing of its ranges", null]]) {
  test(`a page that reports ${name} gives no ends`, async () => {
    assert.deepEqual(await clockOf({ clientRanges }), { playerOffsetSeconds: 0, ...NO_PLACE });
  });
}

for (const [name, mediaRanges] of [["are not read", undefined], ["hold no media", { timescale: null, ranges: [] }]]) {
  test(`pieces that ${name} give no ends`, async () => {
    const track = { segments: clockScene().tracks[0].segments.map(segment => ({ ...segment, mediaRanges })) };

    assert.deepEqual(await clockOf({ track, clientRanges: PAGE_HOLDS }), { playerOffsetSeconds: 0, ...NO_PLACE });
  });
}

test("a piece with a hole in it ends where its last media ends", async () => {
  const track = piecesOf([3, 0, 10]);
  track.segments[0].mediaRanges.ranges = [{ start: 0n, end: 4n, frame: 0n }, { start: 6n, end: 10n, frame: 0n }];

  assert.deepEqual(await clockOf({ track, clientRanges: [{ start: 6, end: 9 }] }),
    { playerOffsetSeconds: 0, segment: 3, placedEndSeconds: 10, pageEndSeconds: 9 });
});
