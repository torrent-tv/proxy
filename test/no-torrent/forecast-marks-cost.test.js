/**
 * @file The marks of one forecast input cost a bounded amount of work per node (torrent-tv/meta#247). `forecastMarks`
 * (`services/viewer/stored-forecast.js`) is called for every progress request of a waiting viewer; at 3092 segments one
 * call took about 270 ms on the 2.108.58 code, 96% of the answer. The marks stay what they were (AC-1), the cost no
 * longer grows with the number of noise rules (AC-2), and the `readiness parts` line says what it cost (AC-3).
 *
 * The reference is the proxy 2.108.58's `marksOf`, frozen in `support/forecast-marks-v2-108-58.js`. The scenes are the real
 * manager's, with the source, the encoder and the page's report as plain values (`support/forecast-state-scene.js`); no
 * torrent is started.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// `captured-input.js` registers the seam of `predict` before the forecast's module is loaded, so the forecast and the scene are
// imported after it, dynamically (see its header).
import { capturedScene } from "./support/captured-input.js";
import { oracleMarks } from "./support/forecast-marks-v2-108-58.js";

const { forecastMarks } = await import("../../services/viewer/stored-forecast.js");
const { waitingViewerScene } = await import("./support/forecast-state-scene.js");

/** The 3092-segment film of the field check, with its soundtrack as an output of its own and the room of a large disk. */
const LONG_FILM = { pieces: 3092, soundtrack: true, storageBytes: 1e12 };

/** The marks of the input of one answer of the long film. */
async function longFilmInput(t) {
  const { scene, calls } = capturedScene(t, LONG_FILM);
  await scene.ask();
  assert.equal(calls.length, 1, "the progress request reached the forecast once");
  return calls[0];
}

const nanoseconds = () => process.hrtime.bigint();

/** The milliseconds `run` takes. */
function millisecondsOf(run) {
  const startedAt = nanoseconds();
  run();
  return Number(nanoseconds() - startedAt) / 1e6;
}

const median = values => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)];

// ---------------------------------------------------------------------------------------------------------------
// AC-1: the marks are unchanged
// ---------------------------------------------------------------------------------------------------------------

/** `input` without `plannedBytes` and `linkTransfers`, which the 2.108.58 input did not have. */
function withoutPlannedBytes(input) {
  const { linkTransfers: _linkTransfers, ...before } = input;
  return { ...before, sources: input.sources.map(source => {
    if (!source.downloadForecast) return source;
    const { plannedBytes, ...downloadForecast } = source.downloadForecast;
    return { ...source, downloadForecast };
  }) };
}

/** A report of the page with a new capture of its buffer, as the page sends it on every request. */
let captureRevision = 700;
const bufferReport = (scene, fields = {}) => scene.report({ capture: { revision: captureRevision++, at: scene.capturedAt }, ...fields });

/** A waiting viewer asked three times while the encoder makes pieces, the source delivers one and the page reports. */
async function askWhileEncoding(scene) {
  scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: Date.now() + 3_000 },
    { start: 10_000_000, end: 20_000_000, availableAt: null }];
  scene.made(2);
  await scene.ask();
  scene.advance(1_000);
  bufferReport(scene, { positionSeconds: 8 });
  scene.made(3);
  await scene.ask();
  scene.advance(1_000);
  bufferReport(scene, { bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
  scene.made(4);
  await scene.ask();
}

const SCENES = [
  ["the film of ten pieces", {}, askWhileEncoding],
  ["the film of ten pieces with its soundtrack as an output of its own", { soundtrack: true }, askWhileEncoding],
  ["a film of forty pieces whose source is mapped but one piece", { pieces: 40, soundtrack: true, missingMapAt: 7 }, askWhileEncoding],
  ["the film of 3092 pieces with a thousand pieces made", LONG_FILM, async scene => {
    await scene.ask();
    scene.advance(1_000);
    scene.made(1_000);
    bufferReport(scene, { positionSeconds: 8 });
    await scene.ask();
  }]
];

for (const [name, facts, drive] of SCENES) {
  test(`the marks of every input of ${name} are the marks of the 2.108.58 code`, async t => {
    const { scene, calls } = capturedScene(t, facts);
    await drive(scene);
    assert.ok(calls.length >= 2, `the scene's requests reached the forecast ${calls.length} times`);
    for (const [index, input] of calls.entries()) {
      assert.ok(input.sources.some(source => Number.isSafeInteger(source.downloadForecast?.plannedBytes)),
        `input ${index} states the planned bytes`);
      // The reference reads the input without the new fields and `forecastMarks` reads it whole: they make no mark.
      const expected = oracleMarks(withoutPlannedBytes(input));
      assert.ok(Object.keys(expected.tracks?.[0] ?? {}).length > 0, `the marks of input ${index} hold the tracks' facts`);
      assert.deepEqual(forecastMarks(input), expected, `the marks of input ${index} differ from the 2.108.58 code's`);
    }
  });
}

/** Shapes an input may have that the scenes do not carry: each one a branch of the walk. */
const SHAPES = {
  "an empty input": {},
  "an input with made pieces as a plain object, out of order": { tracks: [{ id: "video", readySegmentIndices: [3, 1, 2],
    segmentSizesBytes: { 3: 30, 1: 10, 2: 20 } }] },
  "an input with made pieces as a map, and a track with none": { tracks: [{ id: "video", readySegmentIndices: [2, 0],
    segmentSizesBytes: new Map([[2, 20], [0, 5]]) }, { id: "audio" }] },
  "an input with arrival times of source pieces: a number, null, infinite, not a number, absent": { sources: [{ id: "torrent:abc:0",
    downloadForecast: { ranges: [{ start: 0, end: 1, availableAt: 5 }, { start: 1, end: 2, availableAt: null },
      { start: 2, end: 3, availableAt: Number.POSITIVE_INFINITY }, { start: 3, end: 4, availableAt: Number.NaN }, { start: 4, end: 5 }] } }] },
  "an input with a rule's wildcard and its array entries": { requestDemand: { report: { streams: { video: { state: "FRAG_LOADED", releasedAgeMs: 4 }, audio: null },
    open: [{ id: "a", releasedAgeMs: 1, receivedBytes: 2, path: "/x" }, { id: "b", releasedAgeMs: 3, receivedBytes: 4, path: "/y" }] } },
  tracks: [{ readings: [1, 2], processingRanges: [{ start: 1, end: 2 }, { start: 2, end: 3 }],
    appendService: { video: { media: { samples: [{ ageMs: 1, bytes: 2 }] } } } }] },
  "an input with undefined, a function and null among the entries of a list": { positionSeconds: undefined, hook: () => 1,
    tracks: [undefined, null, { id: "a", extra: () => 0, runs: [undefined, () => 1, 7] }] },
  "an input with a map inside a list": { sources: [{ id: "s", pieces: new Map([[1, { size: 2, ageMs: 3 }], [2, { size: 4 }]]) }] },
  "an input with values that are not plain objects": { when: new Date(0), unique: new Set([1, 2]), pattern: /a/u },
  "an input with a field it gains later, with lists in it": { somethingNew: { deep: [1, { x: 2 }, [3, [4]]], flag: false, zero: 0, text: "" } }
};

for (const [name, input] of Object.entries(SHAPES)) {
  test(`the marks of ${name} are the marks of the 2.108.58 code`, () => {
    assert.deepEqual(forecastMarks(input), oracleMarks(input));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// AC-2: the cost is bounded
// ---------------------------------------------------------------------------------------------------------------

test("the marks of one progress answer's input of 3092 segments take at most a tenth of the 2.108.58 code's time", async t => {
  const input = await longFilmInput(t);
  const RUNS = 5;
  const oracle = [];
  const current = [];
  // The two alternate, so that a slow moment of the process is shared by both.
  for (let run = 0; run < RUNS; run += 1) {
    oracle.push(millisecondsOf(() => oracleMarks(input)));
    current.push(millisecondsOf(() => forecastMarks(input)));
  }
  const [oracleMs, currentMs] = [median(oracle), median(current)];
  assert.ok(currentMs <= oracleMs / 10,
    `forecastMarks took ${currentMs.toFixed(1)} ms (median of ${RUNS}), the 2.108.58 code ${oracleMs.toFixed(1)} ms: ` +
    `${(oracleMs / currentMs).toFixed(1)} times faster, ten are asked for`);
});

// ---------------------------------------------------------------------------------------------------------------
// AC-3: the field can see it
// ---------------------------------------------------------------------------------------------------------------

test("the readiness parts line of a progress answer states the cost of the marks between the start forecast and the total", async t => {
  const scene = waitingViewerScene(t, LONG_FILM);
  await scene.ask();
  const lines = scene.linesMatching(/^readiness parts /);
  assert.equal(lines.length, 1, "one readiness parts line for the forecast");
  assert.match(lines[0], /start forecast \d+ms, marks \d+ms, in all \d+ms$/);
});

test("the readiness parts line of a request answered from a kept result also states the cost of the marks", async t => {
  const scene = waitingViewerScene(t);
  await scene.ask();
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "the second request is answered from the kept result");
  const lines = scene.linesMatching(/^readiness parts /);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /start forecast 0ms \(kept\), marks \d+ms, in all \d+ms$/);
});

test("docs/logs.md describes the marks field of the readiness parts line", () => {
  const text = readFileSync(new URL("../../docs/logs.md", import.meta.url), "utf8");
  const paragraphs = text.split(/\n\s*\n/).filter(paragraph => paragraph.includes("readiness parts"));
  assert.ok(paragraphs.length > 0, "docs/logs.md describes the readiness parts line");
  assert.ok(paragraphs.some(paragraph => /\bmarks\b/.test(paragraph)),
    `no paragraph that names the readiness parts line names its marks field:\n${paragraphs.join("\n---\n")}`);
});
