/**
 * @file A copy run is charged the bytes it copies before its answer and no
 * others (torrent-tv/meta#259): the forecast gives `copySplitAt` the run's
 * bytes as a set, one entry for each range its pieces register and for the
 * pieces its stretch passes over, and the real `EncodeInputs.copySplitAt`
 * unites them with the container's common ranges. The ranges registered for a
 * piece include the common ranges (the file's head, its index and its last
 * 1 MiB), so their hull is the whole file.
 *
 * Two levels, as `run-admission-forecast.test.js`: `predictPlaybackReadiness`
 * on plain values, and the manager's holding line. The split is the real
 * `EncodeInputs.copySplitAt` over a fake resolver that states the layout.
 * Figures: a piece holds 1 s of work, the copy moves 1 MB/s unless stated; a
 * range registered for a piece has its `end` exclusive, an entry asked of
 * `copySplitAt` has its `last` inclusive. Nothing here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { unionInclusive } from "../../utils/byte-ranges.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { predictWithReleasedDemand as predictPlaybackReadiness, withResourceFacts } from "./support/request-demand.js";
import { realMemory, sharedClaimOf } from "./support/memory-facts.js";
import { MB, copied, first, near, run, scene } from "./support/run-admission-scene.js";
import { admission, pollForecast } from "./support/viewer-forecast.js";
import { recordingLogger } from "./helpers/logger.js";

const SOURCE = "film:0";
const picture = { outputKey: "picture" };

/**
 * The input of a copied original whose container states `common` (inclusive)
 * as the layout of the file, resolved once as `EncodeInputs` holds it.
 *
 * @param {object} params
 * @param {string} [params.sourceKey]
 * @param {number} params.fileLength
 * @param {Array<[number, number]>} params.common
 * @returns {Promise<(stretch: object[]) => object | null>} `copySplitAt` of its `admissionOf`.
 */
async function copySplitOf({ sourceKey = "film", fileLength, common }) {
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from) => ({ kind: "result", sources: [{ sourceKey, fileIndex: 0, timeShiftSeconds: 0,
      input: { original: true, from, fileLength, ranges: common, commonRanges: common,
        selections: [{ track: { type: "video" }, index: 0 }] } }] }),
    heldRanges: async () => [[0, fileLength - 1]], openWholeFile: null,
    readRanges: (_source, ranges) => Promise.resolve(ranges.map(([start, end]) => Buffer.alloc(end - start + 1))),
    reviseBudget: async () => inputs.allow(10 * fileLength), capacity: () => null, openOf: () => null,
    now: () => 0, logger: recordingLogger(), changed: () => {}, failed: (_output, error) => { throw error; } });
  assert.equal(inputs.take(picture, 0, 0), null, "preparation is never synchronous");
  for (let turn = 0; turn < 12; turn++) await setImmediate();
  inputs.take(picture, 0, 0)?.release();
  const { path, copySplitAt } = inputs.admissionOf(picture);
  assert.equal(path, "original-copy", "the fixture is a copied original");
  return copySplitAt;
}

/** `copySplitAt` that keeps what the forecast asked and what it was answered. */
function asking(copySplitAt) {
  const asked = { calls: [], answers: [], copySplitAt: stretch => {
    asked.calls.push(stretch);
    const answer = copySplitAt(stretch);
    asked.answers.push(answer);
    return answer;
  } };
  return asked;
}

// A film of 6 000 000 bytes whose head and index are its first 1 000 000 and whose tail is 500 000.
const COMMON = [[0, 1_000_000], [5_500_000, 6_000_000]];
const LAYOUT = COMMON.map(([start, end]) => [start, end - 1]);
const SIX_MB = { fileLength: 6_000_000, common: LAYOUT };

/** The ranges a piece registers: the common ranges and its own bytes, ascending, `end` exclusive. */
const registers = (...own) => [COMMON[0], ...own, COMMON[1]].map(([start, end]) => ({ start, end }));

/** `scene` whose one source is named as the container names it and whose piece `index` registers `rangesOf(index)`. */
function registering(options, rangesOf) {
  const state = scene(options);
  state.sources[0].id = SOURCE;
  const [track] = state.tracks;
  track.sourceIds = [SOURCE];
  for (const segment of track.segments) segment.sourceInputs = [{ sourceId: SOURCE, ranges: rangesOf(segment.index) }];
  return state;
}

const terms = stage => [stage.runState, stage.runAdmissionSeconds, stage.runHeaderCopySeconds, stage.runOpenSeconds,
  stage.runStretchCopySeconds, stage.productionStartSeconds, stage.productionCompleteSeconds];

/**
 * Three pieces of 1 s, 2 MB each, of the film above; piece `k` registers the
 * common ranges and its own 1 000 000 bytes from `2 000 000 + 1 000 000 * k`.
 * The viewer is at 0 s, the stretch bound is 6 MB, the opening 5 s.
 */
function threePieces(copySplitAt, extra = {}) {
  return registering({ pieces: 3, pieceBytes: 2 * MB, open: 5, input: copied({ stretchBytes: 6 * MB, copySplitAt }), ...extra },
    index => registers([2_000_000 + index * MB, 3_000_000 + index * MB]));
}

// The forecast may ask for the split of each shorter stretch while it chooses what memory admits (meta#257,
// design §4.7.4.4); the stretch it runs is the last one it asked for.
const granted = list => list.at(-1);

// AC-5: the forecast asks for the run's own bytes as a set.
// The viewer is at 1 s and the page holds piece 0, so piece 1 is the first piece to make.
const asksFor = async options => {
  const asked = asking(await copySplitOf(SIX_MB));
  const state = registering({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 3 * MB, open: 5,
    input: copied({ stretchBytes: 3 * MB, copySplitAt: asked.copySplitAt }), ...options },
  index => index === 1 ? registers([2_000_000, 4_000_000]) : [COMMON[0]].map(([start, end]) => ({ start, end })));
  return { asked, forecast: predictPlaybackReadiness(state) };
};

test("a piece that registers both file edges and its own bytes is asked for by each of its ranges, not by their hull", async () => {
  const { asked } = await asksFor();
  assert.ok(asked.calls.length > 0, "the run asked");
  for (const stretch of asked.calls) {
    assert.deepEqual(stretch, [{ sourceId: SOURCE, first: 0, last: 999_999 },
      { sourceId: SOURCE, first: 2_000_000, last: 3_999_999 }, { sourceId: SOURCE, first: 5_500_000, last: 5_999_999 }]);
  }
});

test("a piece that registers both file edges is charged its own copy: header copy 1.5 s, stretch copy 2 s, not a header copy of the file", async () => {
  const { asked, forecast } = await asksFor();
  for (const answer of asked.answers) assert.deepEqual(answer, { headerBytes: 1_500_000, deferredBytes: 2_000_000, singleRange: false });
  assert.deepEqual(terms(first(forecast)), ["new", 0, 1.5, 5, 2, 6.5, 7.5]);
});

test("the pieces of one run are asked for together: two adjacent pieces are charged the copy of their one stretch", async () => {
  const asked = asking(await copySplitOf(SIX_MB));
  const state = registering({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 3, pieceBytes: 2 * MB, open: 5,
    input: copied({ stretchBytes: 8 * MB, copySplitAt: asked.copySplitAt }) },
  index => registers([2_000_000 + (index - 1) * MB, 3_000_000 + (index - 1) * MB]));
  const stage = first(predictPlaybackReadiness(state));
  assert.deepEqual(granted(asked.answers), { headerBytes: 1_500_000, deferredBytes: 2_000_000, singleRange: false });
  assert.deepEqual(terms(stage), ["new", 0, 1.5, 5, 2, 6.5, 7.5]);
});

// What the forecast says where it cannot ask: unavailable, never a delay made of nothing.
const unavailable = (state, message) => {
  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.delaySeconds, null, message);
  assert.equal(forecast.reason, "copy-service-unavailable");
  return forecast;
};

test("a tail run of pieces with no bytes to place has no split to ask: unavailable, naming the header bytes", () => {
  const state = registering({ pieces: 5, pieceSeconds: 5, pieceBytes: 2 * MB, open: 5, rate: 10, lookaheadSeconds: 5,
    reserveSeconds: 45, clientRanges: [{ start: 0, end: 5 }], input: copied({ copySplitAt: () => assert.fail("nothing to ask") }) },
  () => registers([2_000_000, 4_000_000]));
  const [track] = state.tracks;
  track.readySegmentIndices = [0];
  track.segmentSizesBytes = new Map([[0, 1]]);
  track.tailSegments = track.segments.filter(segment => segment.startSeconds >= 5).map(({ sourceInputs, ...piece }) => piece);
  state.sources[0].fileLength = 0;
  const forecast = unavailable(state, "no bytes to charge");
  assert.equal(forecast.unavailableRun.term, "header-bytes");
});

test("an answer that is not a number of bytes is unavailable, not a delay of NaN", () => {
  for (const answer of [{ headerBytes: Number.NaN, deferredBytes: 0 }, { headerBytes: 0, deferredBytes: Number.POSITIVE_INFINITY }, {}]) {
    const forecast = unavailable(registering({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 3 * MB, open: 5,
      input: copied({ copySplitAt: () => answer }) }, () => registers([2_000_000, 4_000_000])), JSON.stringify(answer));
    assert.equal(forecast.unavailableRun.term, "header-bytes");
  }
});

// AC-8: a piece between two pieces of one run is part of the run's one stretch.
/** The bytes of `SOURCE` that the entries of one ask name, as inclusive ranges, ascending. */
const namedBy = stretch => unionInclusive(stretch.filter(entry => entry.sourceId === SOURCE).map(({ first, last }) => [first, last]));

const BETWEEN = [
  ["held by the page", { clientRanges: [{ start: 1, end: 2 }] }],
  ["made by the proxy", { extra: { readySegmentIndices: [1], segmentSizesBytes: new Map([[1, 1]]) } }],
  ["with no work left", { processingRanges: [{ start: 1, end: 2 }] }]
];

for (const [kind, between] of BETWEEN) {
  test(`a piece ${kind} between two pieces of a run is asked for with them, no bytes but theirs and the common ranges`, async () => {
    const asked = asking(await copySplitOf(SIX_MB));
    predictPlaybackReadiness(threePieces(asked.copySplitAt, between));
    assert.ok(asked.calls.length > 0, "the run asked");
    assert.deepEqual(namedBy(granted(asked.calls)), [[0, 999_999], [2_000_000, 4_999_999], [5_500_000, 5_999_999]]);
  });

  test(`a piece ${kind} between two pieces of a run lies in its stretch: header 1.5 MB before the answer, 3 MB while it opens`, async () => {
    const asked = asking(await copySplitOf(SIX_MB));
    const stage = first(predictPlaybackReadiness(threePieces(asked.copySplitAt, between)));
    assert.deepEqual(granted(asked.answers), { headerBytes: 1_500_000, deferredBytes: 3_000_000, singleRange: false });
    assert.deepEqual(terms(stage), ["new", 0, 1.5, 5, 3, 6.5, 7.5]);
  });
}

test("a made piece outside a run's first and last piece is not in its stretch", async () => {
  const asked = asking(await copySplitOf({ fileLength: 8_000_000, common: [[0, 999_999], [7_500_000, 7_999_999]] }));
  // Pieces 0 and 4 are held by the page, pieces 1 to 3 are the run: its stretch is 3 000 000 to 5 999 999.
  const state = registering({ position: 1, pieces: 5, pieceBytes: 1_600_000, open: 5, clientRanges: [{ start: 0, end: 1 }, { start: 4, end: 5 }],
    input: copied({ stretchBytes: 8 * MB, copySplitAt: asked.copySplitAt }) },
  index => [{ start: 0, end: 1_000_000 }, { start: 2_000_000 + index * MB, end: 3_000_000 + index * MB },
    { start: 7_500_000, end: 8_000_000 }]);
  const stage = first(predictPlaybackReadiness(state));
  assert.deepEqual(granted(asked.answers), { headerBytes: 1_500_000, deferredBytes: 3_000_000, singleRange: false });
  assert.deepEqual([stage.runHeaderCopySeconds, stage.runStretchCopySeconds], [1.5, 3]);
});

/**
 * A tail of one run: a 10 MB film of five pieces of 5 s, the page holding
 * piece 0, the pieces 1 to 4 the tail, one stretch bound large enough for all.
 * Each piece registers the common ranges and its own 1 000 000 bytes from
 * `2 000 000 + 1 000 000 * (index - 1)`.
 */
async function tailOf(made, runs = []) {
  const asked = asking(await copySplitOf({ fileLength: 10_000_000, common: [[0, 999_999], [9_500_000, 9_999_999]] }));
  const state = registering({ pieces: 5, pieceSeconds: 5, pieceBytes: 2 * MB, open: 5, rate: 10, lookaheadSeconds: 5,
    reserveSeconds: 45, clientRanges: [{ start: 0, end: 5 }], runs,
    input: copied({ stretchBytes: 100 * MB, copySplitAt: asked.copySplitAt }) },
  index => [{ start: 0, end: 1_000_000 }, { start: 1_000_000 + index * MB, end: 2_000_000 + index * MB },
    { start: 9_500_000, end: 10_000_000 }]);
  const [track] = state.tracks;
  track.readySegmentIndices = [0, ...made];
  track.segmentSizesBytes = new Map(track.readySegmentIndices.map(index => [index, 1]));
  track.tailSegments = track.segments.filter(segment => segment.startSeconds >= 5);
  return { asked, forecast: predictPlaybackReadiness(state) };
}

test("a tail run over pieces with a made piece between them is asked for the bytes of the pieces it holds and of the made piece between them", async () => {
  const { asked } = await tailOf([2]);
  assert.ok(asked.calls.length > 0, "the tail's run asked");
  for (const stretch of asked.calls) assert.deepEqual(namedBy(stretch), [[0, 999_999], [2_000_000, 5_999_999], [9_500_000, 9_999_999]]);
});

test("a tail run over pieces with a made piece between them is charged one stretch: 4 MB while it opens, 1.5 MB before the answer", async () => {
  const { asked } = await tailOf([2]);
  assert.ok(asked.answers.length > 0, "the tail's run asked");
  for (const answer of asked.answers) assert.deepEqual(answer, { headerBytes: 1_500_000, deferredBytes: 4_000_000, singleRange: false });
});

test("a tail run over pieces with a piece held by a live run between them is asked for the bytes of that piece too, and charged one stretch", async () => {
  // Piece 2 (10 s to 15 s) is held by a live run, so the tail's run is pieces 1, 3 and 4 and its one stretch passes over piece 2.
  const { asked } = await tailOf([], [run({ state: "producing", start: 10, end: 15 })]);
  assert.ok(asked.calls.length > 0, "the tail's run asked");
  for (const stretch of asked.calls) assert.deepEqual(namedBy(stretch), [[0, 999_999], [2_000_000, 5_999_999], [9_500_000, 9_999_999]]);
  for (const answer of asked.answers) assert.deepEqual(answer, { headerBytes: 1_500_000, deferredBytes: 4_000_000, singleRange: false });
});

for (const [place, made] of [["before", 1], ["after", 4]]) {
  test(`a made piece ${place} a tail run's pieces is not in its stretch`, async () => {
    const { asked } = await tailOf([made]);
    assert.ok(asked.answers.length > 0, "the tail's run asked");
    for (const answer of asked.answers) assert.deepEqual(answer, { headerBytes: 1_500_000, deferredBytes: 3_000_000, singleRange: false });
  });
}

// AC-6: the field's scene, 614 runs each charged the common bytes.
const FILE = 4_082_865_596;
const PIECES = 615;
const DURATION = 4505.2;
const PIECE_SECONDS = DURATION / PIECES;
const FIELD_COMMON = [[0, 1_999_999], [4_072_000_000, 4_072_695_613], [4_081_817_020, 4_082_865_595]];
const COMMON_BYTES = 3_744_190;
const OWN_BYTES = 6_600_000;
/** What a piece registers: the common ranges and its own bytes, `end` exclusive. */
const fieldRanges = index => [[0, 2_000_000], [8_000_000 + index * OWN_BYTES, 8_000_000 + (index + 1) * OWN_BYTES],
  [4_072_000_000, 4_072_695_614], [4_081_817_020, 4_082_865_596]].map(([start, end]) => ({ start, end }));

/** The track of the field: 615 pieces, the page holding piece 0, every other piece in the tail, each its own run. */
function fieldScene(copySplitAt) {
  const state = registering({ pieces: PIECES, pieceSeconds: PIECE_SECONDS, pieceBytes: 1, open: 0.67, rate: 14.57,
    lookaheadSeconds: PIECE_SECONDS, reserveSeconds: DURATION, clientRanges: [{ start: 0, end: PIECE_SECONDS }],
    input: copied({ copyBytesPerSecond: 40 * MB, stretchBytes: 4 * MB, copySplitAt }) }, fieldRanges);
  Object.assign(state.sources[0], { fileLength: FILE, pieceLength: 4 * 1024 * 1024,
    residence: [{ start: 0, end: FILE, location: "memory" }] });
  const [track] = state.tracks;
  track.readySegmentIndices = [0];
  track.segmentSizesBytes = new Map([[0, 1]]);
  track.tailSegments = track.segments.filter(segment => segment.startSeconds >= PIECE_SECONDS);
  return state;
}

const FIELD_ANSWER = { headerBytes: COMMON_BYTES, deferredBytes: OWN_BYTES, singleRange: false };

test("each of the field's 614 runs is answered the common bytes before its answer and its own bytes while it opens", async () => {
  const asked = asking(await copySplitOf({ fileLength: FILE, common: FIELD_COMMON }));
  predictPlaybackReadiness(fieldScene(asked.copySplitAt));
  assert.equal(asked.answers.length, PIECES - 1, "every run but the page's asked once");
  for (const answer of asked.answers) assert.deepEqual(answer, FIELD_ANSWER);
});

test("the field's scene is delayed as when every run is answered the common bytes: no figure depends on the file length", async () => {
  const real = predictPlaybackReadiness(fieldScene(await copySplitOf({ fileLength: FILE, common: FIELD_COMMON })));
  const constant = predictPlaybackReadiness(fieldScene(() => FIELD_ANSWER));
  assert.equal(constant.reason, "minimum-safe-delay");
  near(real.delaySeconds, constant.delaySeconds, "the delay with the real split");
});

// AC-7: the holding line states the run's own header copy.
// The film is 615 pieces of 1 s and the viewer stands at 495 s: the near window (120 s) reaches the film's end, so there is no tail, and every piece is a
// run of its own (stretch bound 4 MB). The source arrives at 1 s, so the viewer's reserve (4 s) is charged against a piece's production, which then holds
// the start, not its delivery (a tie keeps the delivery). The held piece is a piece of the window, whose run the line describes.
async function ownHeaderCopyScene(t, lines) {
  const copySplitAt = await copySplitOf({ sourceKey: "torrent:abc", fileLength: FILE, common: FIELD_COMMON });
  return pollForecast(t, { lines, segments: PIECES, position: 495, arrival: 1, open: 0.67, fileLength: FILE,
    pieceLength: 4 * 1024 * 1024, storageBytes: FILE, sourceInputs: index => [{ sourceId: "torrent:abc:0", ranges: fieldRanges(index) }],
    input: admission({ path: "original-copy", copySplitAt, copyBytesPerSecond: 40 * MB, stretchBytes: 4 * MB }) });
}

test("the holding line states the run's own header copy: 0.09 s, not the file over the copy rate", async t => {
  const lines = [];
  const forecast = await ownHeaderCopyScene(t, lines);
  assert.equal(forecast.holdingBy.kind, "production", "a run holds the start, as the line is said for");
  const held = lines.find(line => line.startsWith("playback held "));
  // 6 600 000 B at 40 MB/s is 0.165 s, printed with two decimals: a time measured as the difference of two absolute
  // times in the schedule (meta#257) may round either way at that half.
  assert.match(held ?? "", /run new admitted at [0-9.]+s, header copy 0\.09s, open 0\.67s, stretch copy 0\.1[67]s/, held);
});

test("the piece whose run states its own header copy is a piece of the window", async t => {
  const forecast = await ownHeaderCopyScene(t, []);
  assert.equal(forecast.holdingBy.stage, "window");
});

test("the field's run copies its own bytes in 0.165 s and its common bytes in 0.0936 s: the figures the holding line rounds", async () => {
  // 6 600 000 B at 40 MB/s is 0.165 s; the stage carries the term the holding line is said from (`holdingRun.stretchCopySeconds`).
  const state = fieldScene(await copySplitOf({ fileLength: FILE, common: FIELD_COMMON }));
  delete state.tracks[0].tailSegments;
  const stage = first(predictPlaybackReadiness({ ...state, lookaheadSeconds: DURATION, reserveSeconds: 0, positionSeconds: 300 }));
  assert.equal(stage.runState, "new");
  near(stage.runStretchCopySeconds, 0.165, "6 600 000 B over 40 MB/s");
  assert.ok(Math.abs(stage.runStretchCopySeconds - 0.165) < 1e-9, String(stage.runStretchCopySeconds));
  near(stage.runHeaderCopySeconds, 3_744_190 / (40 * MB), "the common bytes over the copy rate");
});

// Production takes the split from the ledger's rule over the claim of the stretch (`admitClaim`), not from `copySplitAt`: the
// same scenes with the real rule and a claim stated as `EncodeInputs.admissionOf` states it give the same copy terms.
test("through the real ledger rule the edge-ranges scene has the same copy terms: header copy 1.5 s, stretch copy 2 s", async () => {
  const state = registering({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 3 * MB, open: 5,
    input: copied({ stretchBytes: 3 * MB, copySplitAt: await copySplitOf(SIX_MB) }) },
  index => index === 1 ? registers([2_000_000, 4_000_000]) : [COMMON[0]].map(([start, end]) => ({ start, end })));
  state.tracks[0].input.claimOf = sharedClaimOf(LAYOUT);
  const stated = withResourceFacts(state);
  const memory = await realMemory({ allowedBytes: 100 * MB });
  const stage = first(predictPlaybackReadiness({ ...stated, resources: { ...stated.resources, memory } }));
  assert.deepEqual(terms(stage), ["new", 0, 1.5, 5, 2, 6.5, 7.5]);
});

test("through the real ledger rule the field's run has the same copy terms: common bytes before the answer, 0.165 s of its own", async () => {
  const state = fieldScene(await copySplitOf({ fileLength: FILE, common: FIELD_COMMON }));
  delete state.tracks[0].tailSegments;
  state.tracks[0].input.claimOf = sharedClaimOf(FIELD_COMMON);
  const stated = withResourceFacts({ ...state, lookaheadSeconds: DURATION, reserveSeconds: 0, positionSeconds: 300 });
  const memory = await realMemory({ allowedBytes: 100 * FILE });
  const stage = first(predictPlaybackReadiness({ ...stated, resources: { ...stated.resources, memory } }));
  assert.equal(stage.runState, "new");
  assert.ok(Math.abs(stage.runStretchCopySeconds - 0.165) < 1e-9, String(stage.runStretchCopySeconds));
  near(stage.runHeaderCopySeconds, COMMON_BYTES / (40 * MB));
});
