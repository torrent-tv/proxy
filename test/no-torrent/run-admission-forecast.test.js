/**
 * @file The start forecast schedules each encoder run once: its admission, the
 * copy of its input, one opening, then its first piece (torrent-tv/meta#256).
 *
 * Two levels. `predictPlaybackReadiness` takes plain values for the runs and
 * the input of a track and is asked what each piece costs; the manager
 * (`support/viewer-forecast.js`) is asked what a waiting viewer is told when
 * the runs, the input and the bytes are the ones a check states. Figures in the
 * scenarios: delivery adds less than 1 ms, the encoder works at 1x unless
 * stated, a piece holds 1 s of work, the copy moves 1 MB/s. Times are seconds
 * from the forecast's snapshot. Nothing here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { freemem } from "node:os";
import { unionInclusive } from "../../utils/byte-ranges.js";
import { predictWithReleasedDemand as predictPlaybackReadiness } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";
import { admission, AUDIO_KEY, liveRun, OUTPUT_KEY, pollForecast, SESSION_ID } from "./support/viewer-forecast.js";
import { MB, TRACK, copied, first, near, run, scene, splitting } from "./support/run-admission-scene.js";
import { realMemory, sharedClaimOf } from "./support/memory-facts.js";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { copySplitOver, unresolvedAdmission } from "./support/copy-layout.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

// A copied original whose container states a header of 1.5 MB, and one nothing is known of.
const splitPastHeader = await copySplitOver([[0, 1.5 * MB - 1]]);
const noSplit = unresolvedAdmission().copySplitAt;

// A film of one piece, one second of work, an open of 5 s, the piece's bytes at 2 s.
test("a cold output opens once: input at 2 s, one 5 s opening, 1 s of work end at 8 s, not 11 s", async t => {
  const forecast = await pollForecast(t, { arrival: 2, open: 5 });
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, 8, "the piece is made at 8 s: admitted at 2, opened by 7, worked until 8");
});

test("a run of a track that does not exist yet is admitted at its input and charged one opening (plain values)", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2 })));
  assert.deepEqual([stage.runAdmissionSeconds, stage.runOpenSeconds, stage.productionStartSeconds, stage.productionCompleteSeconds],
    [2, 5, 7, 8]);
});

// AC-2: a run that exists charges only what remains of it.
test("a producing run with half its piece done is charged neither an opening nor an admission", () => {
  const stage = first(predictPlaybackReadiness(scene({ runs: [run({ state: "producing" })],
    processingRanges: [{ start: 0, end: 0.5 }] })));
  assert.deepEqual([stage.runAdmissionSeconds, stage.runOpenSeconds, stage.productionStartSeconds, stage.productionCompleteSeconds],
    [null, 0, 0, 0.5]);
});

test("a starting run is charged the opening that remains: 3 s of 5 s", () => {
  const stage = first(predictPlaybackReadiness(scene({ runs: [run({ openingRemainingSeconds: 3 })] })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [3, 4]);
  assert.equal(stage.runAdmissionSeconds, null, "it was admitted before the forecast");
});

test("a starting run whose piece's input arrives after its opening ends starts when the input is here", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 6, runs: [run({ openingRemainingSeconds: 3 })] })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [6, 7]);
});

test("a live run whose copy outlasts its opening starts when the copy ends", () => {
  const stage = first(predictPlaybackReadiness(scene({ input: copied(),
    runs: [run({ openingRemainingSeconds: 3, copyRemainingSeconds: 6 })] })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [6, 7]);
});

test("a prepared stretch with its copy done is charged the opening once and no admission or copy", () => {
  const stage = first(predictPlaybackReadiness(scene({
    input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: 0 }] }) })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [5, 6]);
  assert.equal(stage.runAdmissionSeconds, null);
  assert.equal(stage.runState, "prepared");
});

test("a prepared stretch partly copied overlaps its remaining copy with the opening: 6 s of copy, 5 s of opening", () => {
  const stage = first(predictPlaybackReadiness(scene({
    input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: 6 }] }) })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [6, 7]);
});

test("a prepared stretch spawns when its piece's input is here, and opens from then", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2,
    input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: 0 }] }) })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [7, 8]);
});

test("a prepared stretch of two pieces is charged its opening and its copy once", () => {
  const forecast = predictPlaybackReadiness(scene({ pieces: 2,
    input: copied({ prepared: [{ start: 0, end: 2, copyRemainingSeconds: 6 }] }) }));
  // Piece 0 starts at 6 s (copy) and is made at 7 s; piece 1 follows at 8 s, with 1 s of media before it.
  near(forecast.delaySeconds, 7);
});

test("a piece whose bytes come after the run was admitted is a new run, one whose bytes were held is not", () => {
  const later = predictPlaybackReadiness(scene({ pieces: 2, arrivals: [0.5, 3] }));
  // Piece 0: admitted at 0.5 s, made at 6.5 s. Piece 1's bytes (3 s) were not held at 0.5 s: admitted at 6.5 s, made at 12.5 s.
  near(later.delaySeconds, 11.5);
  const together = predictPlaybackReadiness(scene({ pieces: 2, arrivals: [0.5, 0.5] }));
  near(together.delaySeconds, 6.5, "both held at admission: one run, one opening");
});

test("the piece after the end of a live run's span is a new run and pays its own opening", () => {
  const forecast = predictPlaybackReadiness(scene({ pieces: 2, runs: [run({ openingRemainingSeconds: 2 })] }));
  // Piece 0 is made at 3 s by the live run; piece 1 starts a run at 3 s, opened by 8 s, made at 9 s,
  // with 1 s of media before it: the start waits 8 s.
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.delaySeconds, 8);
});

// AC-3: where copy and opening overlap.
test("a header copied, then an opening longer than the stretch's copy: answered at 3 s, started at 8 s", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2, pieceBytes: 4 * MB, input: copied() })));
  assert.deepEqual([stage.runAdmissionSeconds, stage.runOpenSeconds, stage.productionStartSeconds, stage.productionCompleteSeconds],
    [2, 5, 8, 9]);
  assert.deepEqual([stage.runState, stage.runHeaderCopySeconds, stage.runStretchCopySeconds], ["new", 1, 4]);
});

test("a stretch copy longer than the opening decides the start: 8 MB, started at 11 s", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2, pieceBytes: 8 * MB, input: copied({ stretchBytes: 8 * MB }) })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [11, 12]);
});

test("one range per source is copied whole before the answer: answered at 6 s, started at 11 s", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2, pieceBytes: 4 * MB,
    input: copied({ copySplitAt: splitting({ whole: true }) }) })));
  assert.deepEqual([stage.runAdmissionSeconds, stage.runHeaderCopySeconds, stage.runStretchCopySeconds,
    stage.productionStartSeconds, stage.productionCompleteSeconds], [2, 4, 0, 11, 12]);
});

test("a whole file opened from disk has no copy: started at 7 s", () => {
  const stage = first(predictPlaybackReadiness(scene({ arrival: 2, pieceBytes: 4 * MB,
    input: copied({ path: "original-file", copyBytesPerSecond: null, copySplitAt: null }) })));
  assert.deepEqual([stage.productionStartSeconds, stage.productionCompleteSeconds], [7, 8]);
});

test("a stretch bound of one piece starts a second run, admitted when the first piece is made", () => {
  const forecast = predictPlaybackReadiness(scene({ pieces: 2, pieceBytes: 4 * MB, input: copied() }));
  assert.deepEqual([first(forecast).productionStartSeconds, first(forecast).productionCompleteSeconds], [6, 7]);
  // Piece 1: admitted at 7 s, header copied by 8 s, opened by 13 s, made at 14 s.
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.delaySeconds, 13, "made at 14 s with 1 s of media before it");
});

test("a stretch bound that holds both pieces keeps them in one run: one opening, one stretch copy", () => {
  const forecast = predictPlaybackReadiness(scene({ pieces: 2, pieceBytes: 4 * MB, input: copied({ stretchBytes: 8 * MB }) }));
  // Header by 1 s, then max(5, 8 MB / 1 MB/s) = 8: piece 0 starts at 9 s, piece 1 follows it.
  assert.deepEqual([first(forecast).productionStartSeconds, first(forecast).productionCompleteSeconds], [9, 10]);
  near(forecast.delaySeconds, 10, "piece 1 is made at 11 s with 1 s of media before it; a second run would make the wait 13 s");
});

test("with no stretch bound a run holds one piece", () => {
  const forecast = predictPlaybackReadiness(scene({ pieces: 2, pieceBytes: 4 * MB, input: copied({ stretchBytes: null }) }));
  near(forecast.delaySeconds, 13, "two runs, as with a bound of one piece");
});

test("a prepared packets input covers every later piece: one run, one opening", () => {
  const stretch = end => scene({ pieces: 2, input: packetRunFacts().input &&
    { ...packetRunFacts().input, prepared: [{ start: 0, end, copyRemainingSeconds: 0 }] } });
  const forecast = predictPlaybackReadiness(stretch(Number.POSITIVE_INFINITY));
  const stage = first(forecast);
  assert.deepEqual([stage.runState, stage.productionStartSeconds, stage.productionCompleteSeconds], ["prepared", 5, 6]);
  near(forecast.delaySeconds, 6, "piece 1 follows piece 0 in the same run: made at 7 s with 1 s of media before it");
  const bounded = predictPlaybackReadiness(stretch(1));
  near(bounded.delaySeconds, 11, "a stretch that ended at piece 0 would start a second run, opened 5 s more");
  assert.equal(forecast.delaySeconds < bounded.delaySeconds, true);
});

test("a prepared packets input the host states with no end is forecast as the same input over every piece", async t => {
  const stated = await pollForecast(t, { segments: 2, open: 5,
    input: admission({ prepared: [{ from: 0, to: null, copyRemainingMs: 0 }] }) });
  const over = await pollForecast(t, { segments: 2, open: 5,
    input: admission({ prepared: [{ from: 0, to: 1, copyRemainingMs: 0 }] }) });
  near(stated.delaySeconds, over.delaySeconds, "the forecast equals the one for a stretch prepared over pieces 0 and 1");
  near(stated.delaySeconds, 6, "one opening: piece 1 is made at 7 s with 1 s of media before it");
});

// AC-3: the split of a new run's copy is asked for at the run's own start. The
// viewer is at 1 s and the page holds piece 0, so piece 1 is the first piece to make.
test("a new run asks for its copy split at its own stretch of the source, and charges the answer", () => {
  const calls = [];
  const forecast = predictPlaybackReadiness(scene({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 2 * MB,
    input: copied({ stretchBytes: 2 * MB, copySplitAt: stretch => { calls.push(stretch); return splitPastHeader(stretch); } }) }));
  assert.ok(calls.length > 0, "the run asked");
  for (const stretch of calls) assert.deepEqual(stretch, [{ sourceId: "source", first: 2_000_000, last: 3_999_999 }]);
  const stage = first(forecast);
  assert.deepEqual([stage.runState, stage.runAdmissionSeconds, stage.runHeaderCopySeconds, stage.runOpenSeconds,
    stage.runStretchCopySeconds, stage.productionStartSeconds, stage.productionCompleteSeconds],
  ["new", 0, 1.5, 5, 2, 6.5, 7.5]);
});

test("a new run whose copy cannot be split is unavailable, naming the header bytes, the track and the piece", () => {
  const forecast = unknown("copy-service-unavailable", scene({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 2 * MB,
    input: copied({ stretchBytes: 2 * MB, copySplitAt: noSplit }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 1, term: "header-bytes" });
});

/**
 * A film of 60 s over a 60 MB file (1 MB a second), 2 s and 2 MB a piece, the
 * near window ending at 40 s and every piece made but the two at 40 s and 42 s,
 * whose source inputs are not mapped.
 */
function unmappedTailScene({ copySplitAt }) {
  const state = scene({ pieces: 30, pieceSeconds: 2, pieceBytes: 2 * MB, open: 5, rate: 10, lookaheadSeconds: 40,
    reserveSeconds: 61, input: copied({ stretchBytes: 4 * MB, copySplitAt }), clientRanges: [{ start: 0, end: 40 }] });
  const [track] = state.tracks;
  const made = Array.from({ length: 30 }, (_, index) => index).filter(index => index !== 20 && index !== 21);
  track.readySegmentIndices = made;
  track.segmentSizesBytes = new Map(made.map(index => [index, 1]));
  track.tailSegments = track.segments.filter(segment => segment.startSeconds >= 40)
    .map(({ sourceInputs, ...piece }) => piece);
  return state;
}

test("an unmapped tail run asks for its split at the range its media times give at the file's density", () => {
  const calls = [];
  const forecast = predictPlaybackReadiness(unmappedTailScene({
    copySplitAt: stretch => { calls.push(stretch); return splitPastHeader(stretch); } }));
  assert.ok(calls.length > 0, "the run asked");
  // The run's bytes are asked for as a set: a range for each piece, which touch.
  for (const stretch of calls) assert.deepEqual(unionInclusive(stretch.map(({ first, last }) => [first, last])), [[40_000_000, 43_999_999]]);
  // The pieces have no address, and the answer states the work they take as its delay:
  // 1.5 s + max(5 s, 4 s), then 4 s at 10x.
  near(forecast.delaySeconds, 6.9, "one run: 1.5 s + 5 s + 0.4 s of work");
});

test("an unmapped tail run whose copy cannot be split is unavailable, naming the header bytes", () => {
  const forecast = unknown("copy-service-unavailable", unmappedTailScene({ copySplitAt: noSplit }));
  assert.equal(forecast.unavailableRun.trackId, TRACK);
  assert.equal(forecast.unavailableRun.term, "header-bytes");
});

// AC-3: the tail. 40 s of media at 10x after the near window, 2 MB a piece.
function tailScene({ stretchBytes = 4 * MB, input, runs = [], pieceSeconds = 5, open = 5 } = {}) {
  const pieces = 9;
  const state = scene({ pieces, pieceSeconds, pieceBytes: 2 * MB, open, rate: 10, lookaheadSeconds: 5, reserveSeconds: 45,
    input: input ?? copied({ copySplitAt: splitting({ headerBytes: 0 }), stretchBytes }), runs, clientRanges: [{ start: 0, end: 5 }] });
  const [track] = state.tracks;
  track.readySegmentIndices = [0];
  track.segmentSizesBytes = new Map([[0, 1]]);
  track.tailSegments = track.segments.filter(segment => segment.startSeconds >= 5);
  return state;
}

test("the tail charges one opening per run: 16 MB at a 4 MB bound is 4 runs, 4 x 5 s + 4 s = 24 s", () => {
  const forecast = predictPlaybackReadiness(tailScene());
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, 24);
});

test("with no stretch bound the tail has one run per piece: 8 x 5 s + 4 s", () => {
  near(predictPlaybackReadiness(tailScene({ stretchBytes: null })).delaySeconds, 44);
});

// An infinite bound is what the input states where nothing is copied (torrent-tv/meta#574).
test("the tail of a file whole on disk is one run: 5 s + 4 s", () => {
  const input = copied({ path: "original-file", copyBytesPerSecond: null, copySplitAt: null, stretchBytes: Number.POSITIVE_INFINITY });
  near(predictPlaybackReadiness(tailScene({ input })).delaySeconds, 9);
});

test("a packet tail that begins inside a live run is charged no opening", () => {
  const state = tailScene({ input: packetRunFacts().input,
    runs: [run({ state: "producing", start: 0, end: Number.POSITIVE_INFINITY })] });
  near(predictPlaybackReadiness(state).delaySeconds, 4, "the 40 s of media at 10x");
});

test("a tail bound that does not divide the tail rounds the runs up: 16 MB at 5 MB is 4 runs", () => {
  near(predictPlaybackReadiness(tailScene({ stretchBytes: 5 * MB })).delaySeconds, 24);
});

test("the tail charges each run its header copy: 4 x (1 s + 5 s) + 4 s", () => {
  const input = copied({ stretchBytes: 4 * MB });
  near(predictPlaybackReadiness(tailScene({ input })).delaySeconds, 28);
});

test("the tail charges each run the longer of its opening and its stretch copy: 2 x 8 s + 4 s", () => {
  near(predictPlaybackReadiness(tailScene({ stretchBytes: 8 * MB })).delaySeconds, 20);
});

test("a packet tail outside every live run is charged one opening", () => {
  near(predictPlaybackReadiness(tailScene({ input: packetRunFacts().input })).delaySeconds, 9);
});

test("a tail with no resolved input path is unavailable, naming the track", () => {
  const forecast = unknown("encoder-input-path-unknown", tailScene({ input: copied({ path: null }) }));
  assert.equal(forecast.unavailableRun.trackId, TRACK);
});

test("a tail with no known open is unavailable", () => {
  unknown("run-open-unavailable", tailScene({ open: null }));
});

test("a tail on a copied input with no copy rate is unavailable", () => {
  unknown("copy-service-unavailable", tailScene({ input: copied({ copySplitAt: splitting({ headerBytes: 0 }), copyBytesPerSecond: null }) }));
});

// AC-3: what is not known is said, and no unknown is replaced by 0.
const unknown = (reason, state, message) => {
  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.ready, false);
  assert.equal(forecast.delaySeconds, null, "an unknown is not a delay of 0");
  assert.equal(forecast.reason, reason, message);
  return forecast;
};

test("a stopped run holding the piece makes the forecast unavailable, naming the track and piece", () => {
  const forecast = unknown("encoder-run-stopped", scene({ runs: [run({ state: "stopped" })] }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 0 });
});

test("a piece whose input waits for memory stays pending", () => {
  const forecast = unknown("encoder-memory-admission-pending", scene({ input: copied({ pendingMemory: [{ start: 0, end: 1 }] }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 0 });
});

test("a copied input with no measured copy rate has an unavailable copy service, naming no term", () => {
  const forecast = unknown("copy-service-unavailable", scene({ input: copied({ copyBytesPerSecond: null }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 0 });
});

test("a copied input whose container layout is not known has an unavailable copy service, naming the header bytes", () => {
  const forecast = unknown("copy-service-unavailable", scene({ input: copied({ copySplitAt: noSplit }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 0, term: "header-bytes" });
});

test("a new run with no known open says so, and is not started without an opening", () => {
  unknown("run-open-unavailable", scene({ open: null }));
});

test("a prepared stretch with no known open says so", () => {
  unknown("run-open-unavailable", scene({ open: null, input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: 0 }] }) }));
});

test("a live run with no known remaining opening says so", () => {
  unknown("run-open-unavailable", scene({ runs: [run({ openingRemainingSeconds: null })] }));
});

test("a live run with no known remaining copy has an unavailable copy service", () => {
  unknown("copy-service-unavailable", scene({ runs: [run({ copyRemainingSeconds: null })] }));
});

test("an output whose input path is not resolved has an unknown input path", () => {
  unknown("encoder-input-path-unknown", scene({ input: copied({ path: null }) }));
});

test("a copied input with no way to split its copy has an unavailable copy service, naming the header bytes", () => {
  const forecast = unknown("copy-service-unavailable", scene({ input: copied({ copySplitAt: null }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 0, term: "header-bytes" });
});

test("a prepared stretch with no known remaining copy has an unavailable copy service", () => {
  unknown("copy-service-unavailable", scene({ input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: null }] }) }));
});

test("the unavailable piece is named by its own index", () => {
  const forecast = unknown("encoder-memory-admission-pending", scene({ pieces: 2, runs: [run()],
    input: copied({ pendingMemory: [{ start: 1, end: 2 }] }) }));
  assert.deepEqual(forecast.unavailableRun, { trackId: TRACK, segmentIndex: 1 });
});

// The manager's side: what the viewer's runs, clocks and input become for the forecast.
test("a starting run stopped for 1 s of its 3 s has 3 s of opening left, not 2 s", async t => {
  const forecast = await pollForecast(t, { open: 5,
    runs: [liveRun({ from: 0, to: 0, startedAgoMs: 3000, stoppedMs: 1000 })] });
  near(forecast.delaySeconds, 4, "started at 3 s, made at 4 s");
});

test("a starting run whose reads waited 2 s for its copy has 3 s of opening left", async t => {
  const forecast = await pollForecast(t, { open: 5, arrival: 2,
    runs: [liveRun({ from: 0, to: 0, startedAgoMs: 4000, waitedMs: 2000 })] });
  near(forecast.delaySeconds, 4, "opening ends at 3 s, input is here at 2 s: made at 4 s");
});

test("a prepared stretch's copy left, in milliseconds, is charged in seconds beside the opening", async t => {
  const forecast = await pollForecast(t, { open: 5, input: admission({ path: "original-copy",
    copyBytesPerSecond: MB, stretchBytes: 4 * MB, prepared: [{ from: 0, to: 0, copyRemainingMs: 6000 }] }) });
  near(forecast.delaySeconds, 7, "started at 6 s, made at 7 s");
});

test("a suspended run is a stopped run to the viewer's forecast", async t => {
  const forecast = await pollForecast(t, { runs: [liveRun({ from: 0, to: 0, startedAgoMs: 3000, state: "SUSPENDED" })] });
  assert.equal(forecast.reason, "encoder-run-stopped");
  assert.equal(forecast.delaySeconds, null);
});

test("a request refused for memory is a pending admission to the viewer's forecast", async t => {
  const forecast = await pollForecast(t, { input: admission({ pendingMemory: [{ from: 0, to: 0 }] }) });
  assert.equal(forecast.reason, "encoder-memory-admission-pending");
  assert.equal(forecast.delaySeconds, null);
});

test("an open nobody measured and no startup reading is unknown, not 0 s", async t => {
  const forecast = await pollForecast(t, { open: null, startup: null });
  assert.equal(forecast.reason, "run-open-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

test("a sound output with no packaged startup reading has an unknown open, not 0 s", async t => {
  const forecast = await pollForecast(t, { audioOnly: true, open: null });
  assert.equal(forecast.reason, "run-open-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

test("an output with no resolved input is an unknown input path to the viewer's forecast", async t => {
  const forecast = await pollForecast(t, { input: admission({ path: null }) });
  assert.equal(forecast.reason, "encoder-input-path-unknown");
});

test("a producing run is charged no opening whatever its clock says", async t => {
  const forecast = await pollForecast(t, { open: 5,
    runs: [liveRun({ from: 0, to: 0, startedAgoMs: 1000, state: "PRODUCING", processedSeconds: 0.5 })] });
  near(forecast.delaySeconds, 0.5, "the rest of its piece");
});

test("a starting run with no known open has an unknown remaining opening, not none", async t => {
  const forecast = await pollForecast(t, { open: null, runs: [liveRun({ from: 0, to: 0, startedAgoMs: 1000 })] });
  assert.equal(forecast.reason, "run-open-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

test("a prepared stretch with no measured copy rate has an unknown copy left, not none", async t => {
  const forecast = await pollForecast(t, { input: admission({ path: "original-copy",
    copyBytesPerSecond: null, prepared: [{ from: 0, to: 0, copyRemainingMs: null }] }) });
  assert.equal(forecast.reason, "copy-service-unavailable");
});

test("a starting run with no rate reading yet is charged what remains of its opening", async t => {
  const forecast = await pollForecast(t, { open: 5, measured: false,
    runs: [liveRun({ from: 0, to: 0, startedAgoMs: 3000, captured: false })] });
  near(forecast.delaySeconds, 3, "the run opens at 2 s (5 s less the 3 s it has had), then 1 s of work; a new run would make it 6 s");
});

test("a starting run with a reading is charged the same remaining opening", async t => {
  const forecast = await pollForecast(t, { open: 5, measured: true,
    runs: [liveRun({ from: 0, to: 0, startedAgoMs: 3000, captured: true })] });
  near(forecast.delaySeconds, 3, "the capture of the rate does not change what remains of the opening");
});

// AC-L: what the log says.
test("the holding line names the run's state, admission, header copy, opening and stretch copy", async t => {
  const lines = [];
  const forecast = await pollForecast(t, { lines, segments: 2, segmentBytes: 4 * MB, arrival: 2, open: 5,
    input: admission({ path: "original-copy", copySplitAt: splitting(), copyBytesPerSecond: MB, stretchBytes: 4 * MB }) });
  assert.equal(forecast.holdingBy.kind, "production");
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held?.includes("run new admitted at 9.00s, header copy 1.00s, open 5.00s, stretch copy 4.00s"), held);
});

test("the holding line is said for a production hold only", async t => {
  const lines = [];
  const forecast = await pollForecast(t, { lines, arrival: 2 });
  assert.equal(forecast.holdingBy.kind, "delivery");
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held && !held.includes("run new"), held);
});

test("an unavailable reason is logged once while it stands, with its track and piece", async t => {
  const events = [];
  await pollForecast(t, { events, polls: 3, input: admission({ pendingMemory: [{ from: 0, to: 0 }] }) });
  const blocked = events.filter(([, , fields]) => fields.phase === "forecast-blocked");
  assert.equal(blocked.length, 1, "three polls, one change");
  assert.equal(blocked[0][2].segment, 0);
  assert.match(blocked[0][2].outputKey, /^forecast:/);
});

// What `ViewerRequests` hands the forecast of the shared resources (torrent-tv/meta#257).
// Memory is `EncodeInputs`' ledger and its rule, passed on unchanged (design 4.4, item 4); each live run names its
// hold. A copied original of 4 MB with a header of 1 MB claims 5 MB: its stretch [0, 4 MB) and the container's common
// range [100 MB, 101 MB), which lies beside the pieces. The ledger's rule charges what a claim names and gives back
// what a hold frees: a run's whole reservation here.
const HEADER = [[100 * MB, 101 * MB - 1]];

const copiedPiece = (fields = {}) => admission({ path: "original-copy", copySplitAt: splitting(), copyBytesPerSecond: MB,
  stretchBytes: 4 * MB, claimOf: sharedClaimOf(HEADER), ...fields });

test("the memory the encoder inputs may hold reaches the forecast: a room of 4 MB cannot admit a run of 5 MB, one of 5 MB can", async t => {
  const refused = await pollForecast(t, { segmentBytes: 4 * MB, input: copiedPiece(),
    memory: await realMemory({ allowedBytes: 4 * MB }) });
  assert.equal(refused.reason, "encoder-memory-release-unknown");
  assert.deepEqual(refused.unavailableResource, { resource: "memory", term: "release", trackId: OUTPUT_KEY, segmentIndex: 0 });
  const fits = await pollForecast(t, { segmentBytes: 4 * MB, input: copiedPiece(),
    memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(fits.reason, "minimum-safe-delay");
});

test("a live run's hold is the track's own, given back when its last piece is made; a run that names none holds memory that is another output's and never given back", async t => {
  const holding = async hold => pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: copiedPiece(),
    runs: [liveRun({ from: 0, to: 1, state: "PRODUCING", processedSeconds: 0.5, hold })],
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "run:0", bytes: 6 * MB }] }) });
  const own = await holding("run:0");
  assert.equal(own.reason, "minimum-safe-delay", "the third piece's run (5 MB) waits for the first run's 6 MB of the 4 MB of room and has the room then");
  const foreign = await holding(undefined);
  assert.equal(foreign.reason, "encoder-memory-release-unknown");
});

test("a prepared stretch's hold reaches the forecast and is given back after its last piece", async t => {
  // The prepared stretch is pieces 0 and 1 (hold `prepared:0`, 6 MB of 10); the third piece's run claims 5 MB, 4 MB of room.
  const prepared = hold => copiedPiece({ prepared: [{ from: 0, to: 1, copyRemainingMs: 0, hold }] });
  const own = await pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: prepared("prepared:0"),
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "prepared:0", bytes: 6 * MB }] }) });
  assert.equal(own.reason, "minimum-safe-delay");
  const unnamed = await pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: prepared(null),
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "prepared:0", bytes: 6 * MB }] }) });
  assert.equal(unnamed.reason, "encoder-memory-release-unknown", "a prepared stretch that names no hold is never released by the schedule");
});

test("a request refused for memory is scheduled with the least it could run on: 5 MB of room admit the run of 5 MB it asked for", async t => {
  const forecast = await pollForecast(t, { segmentBytes: 4 * MB,
    input: copiedPiece({ pendingMemory: [{ from: 0, to: 0, minimumBytes: 5 * MB }] }),
    memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(forecast.reason, "minimum-safe-delay");
});

test("with no memory facts a run's admission is named, not taken for free memory", async t => {
  const forecast = await pollForecast(t, { segmentBytes: 4 * MB, input: copiedPiece(), memory: null });
  assert.equal(forecast.reason, "encoder-memory-unavailable");
  assert.equal(forecast.unavailableResource.term, "capacity");
});

// AC-1, AC-2: a live run of a track's output is that track's work (design 4.4.4, 4.7.8). Round 3 changed this test: with the
// running set `[video, video]`, round 2 took the second entry for background and gave 1 s; the second run is a chain of the
// picture, so the background is empty, the penalties go up to two others, and both runs produce from the snapshot.
const readinessOf = lines => {
  const line = lines.find(text => text.startsWith("playback readiness "));
  assert.ok(line, "no readiness line");
  return JSON.parse(line.slice(line.indexOf("{")));
};

test("two runs of one output alive are the picture's work, not background: both produce from 0 s, so the start waits 1.25 s, not 1.5 s", async t => {
  // Two pieces of 1 s of work at cost 0.5; run A over piece 0, run B over piece 1, both producing, nothing made; the penalty for one other job is 1.25.
  // Both run from 0 s at 1 / (1.25 x (0.5 + 0.5)) = 0.8x (design 4.6 item 1: Σc is the two chains' costs, background 0): piece 0 is made at 1.25 s
  // and so is piece 1 (1 s of work each). The start waits max(1.25 - 0, 1.25 - 1) = 1.25 s. With the second run as background (round 2), piece 0 is
  // made at 1.25 s and piece 1 at 2.5 s alone on one chain: 2.5 - 1 = 1.5 s.
  const lines = [];
  const penaltyCalls = [];
  const forecast = await pollForecast(t, { lines, penaltyCalls, segments: 2, open: 0, measured: false, projected: 2,
    running: [OUTPUT_KEY, OUTPUT_KEY], penalties: new Map([[1, 1.25]]),
    runs: [liveRun({ from: 0, to: 0, state: "PRODUCING" }), liveRun({ from: 1, to: 1, state: "PRODUCING", processedSeconds: 1, startPositionSeconds: 1 })] });
  assert.deepEqual(penaltyCalls, [0, 1, 2], "running set 2 + tracks 1 - 1 others at most");
  assert.deepEqual(readinessOf(lines).background, { outputs: [], costSecondsPerSecond: 0 });
  near(forecast.delaySeconds, 1.25);
  assert.equal(forecast.holdingBy.segment, 0);
});

// AC-1: background is the running set's runs of outputs that are no forecast track's.
test("background is only other outputs' runs: of [video, other, video, audio, other] the two `other` at 0.25 each, 0.5, with penalties up to 6 others", async t => {
  const lines = [];
  const penaltyCalls = [];
  await pollForecast(t, { lines, penaltyCalls, segments: 1, open: 0, measured: false, projected: 2, audio: {},
    running: [OUTPUT_KEY, "other", OUTPUT_KEY, AUDIO_KEY, "other"], prices: { other: 0.25 } });
  assert.deepEqual(penaltyCalls, [0, 1, 2, 3, 4, 5, 6], "running set 5 + tracks 2 - 1 others at most");
  assert.deepEqual(readinessOf(lines).background, { outputs: ["other", "other"], costSecondsPerSecond: 0.5 });
});

// The open where the startup wait is no more than the piece's encoding (torrent-tv/meta#574). The start of an encoder
// took 2.5 s on this host, no open is measured, and a piece of 10 s is held while the next are made by a new run.
const STARTUP_SECONDS = 2.5;
const heldFilm = (t, { speed, readingSpeed = speed, held = [0], ...rest }) => pollForecast(t, { segments: 3, pieceSeconds: 10,
  open: null, startup: STARTUP_SECONDS, projected: speed, readingSpeed, made: { video: held }, ...rest });
/** The wait stated, in whole seconds; the forecast's own arithmetic leaves less than a microsecond over. */
const wholeSeconds = forecast => Math.ceil(forecast.delaySeconds - 1e-6) || 0;

test("a start no longer than the piece takes is not an open of 0 s: at 1.1x the wait is 2 s, at 1.3x 1 s, at 1.5x none",
  async t => {
    // Opened in 2.5 s, the piece after the one held is there after 2.5 + 10 / speed s and due after 10 s.
    for (const [speed, seconds] of [[1.1, 2], [1.3, 1], [1.5, 0]]) {
      const forecast = await heldFilm(t, { speed });
      assert.equal(wholeSeconds(forecast), seconds, `${speed}x: told to wait ${forecast.delaySeconds} s`);
    }
  });

test("with two pieces held the film at 1.1x is played at once", async t => {
  assert.equal(wholeSeconds(await heldFilm(t, { speed: 1.1, held: [0, 1] })), 0);
});

test("where the piece takes longer than the startup wait, a run's time to its first piece stands for the open", async t => {
  // A run of this output named its first piece 4 s after its start: 4 + 10 / 1.1 - 10 = 3.09 s.
  const forecast = await heldFilm(t, { speed: 1.1,
    beforePolls: ({ manager }) => manager.encodeOrchestrator.noteOpenAtMost(OUTPUT_KEY, 4) });
  near(forecast.delaySeconds, 4 + 10 / 1.1 - 10, forecast.reason);
});

test("where no speed of the output is projected, the whole startup wait stands for the open", async t => {
  // The run's readings give the rate, 1.1x; nothing projects one, so nothing can be taken off the startup wait.
  const forecast = await heldFilm(t, { speed: null, readingSpeed: 1.1 });
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, STARTUP_SECONDS + 10 / 1.1 - 10);
});

test("a startup wait of exactly 0 s stays 0 where nothing else is known, and gives way to a run's time to its first piece",
  async t => {
    // At 0.8x the two pieces after the one held take 25 s after the open; the last is due after 20 s.
    // A run's 0 s is known too, and is not replaced by a startup wait.
    for (const [startup, most, open] of [[0, null, 0], [0, 4, 4], [STARTUP_SECONDS, 0, 0]]) {
      const forecast = await heldFilm(t, { speed: 0.8, startup,
        beforePolls: ({ manager }) => { if (most !== null) manager.encodeOrchestrator.noteOpenAtMost(OUTPUT_KEY, most); } });
      assert.equal(forecast.reason, "minimum-safe-delay", `the most an open can have been: ${most}`);
      near(forecast.delaySeconds, open + 2 * 10 / 0.8 - 20, `the most an open can have been: ${most}`);
    }
  });

// An encoder of another output that was only ever read beside others has no price of its own (torrent-tv/meta#574).
test("a background output with no price of its own is counted at what its reading beside others gives: 4x is 0.25", async t => {
  const lines = [];
  await pollForecast(t, { lines, segments: 1, open: 0, measured: false, projected: 2, running: [OUTPUT_KEY, "other"], prices: { other: null },
    beforePolls: ({ manager }) => {
      const other = outputOn(manager, { id: "eeeeeeeeffffffff", key: "other", spec: outputSpec({ cutGrid: "keyframe" }) });
      qualityStateOf(other).lastSharedSpeed = 4;
    } });
  assert.deepEqual(readinessOf(lines).background, { outputs: ["other"], costSecondsPerSecond: 0.25 });
});

test("a rate measured in the running set the forecast schedules is used as it was measured: 1x, where the cost says 2x", async t => {
  const forecast = await pollForecast(t, { open: 0, projected: 2 });
  near(forecast.delaySeconds, 1, "1 s of work at the measured 1x");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 0);
});

test("a rate measured beside another output is used while that output does not run: 1x", async t => {
  const forecast = await pollForecast(t, { open: 0, projected: 2, scope: ["other", OUTPUT_KEY] });
  near(forecast.delaySeconds, 1, "1 s of work at the measured 1x");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 0);
});

test("a rate measured beside another output is not used while a different one runs in its place: the cost decides", async t => {
  const forecast = await pollForecast(t, { open: 0, projected: 2, scope: ["other", OUTPUT_KEY], running: [OUTPUT_KEY, "third"],
    prices: { third: 0.5 },
    beforePolls: ({ manager }) => { outputOn(manager, { id: "eeeeeeeeffffffff", key: "third", spec: outputSpec({ cutGrid: "keyframe" }) }); } });
  near(forecast.delaySeconds, 1, "1 s of work at 1 / (0.5 + 0.5), penalty 1");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 0);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 1);
});

test("an output with no reading in scope and no cost is blocked once with its track and piece, as the processor's intrinsic cost", async t => {
  const events = [];
  const forecast = await pollForecast(t, { events, polls: 3, measured: false, projected: null });
  assert.equal(forecast.reason, "processor-cost-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.term, "intrinsic-cost");
  const blocked = events.filter(([, , fields]) => fields.phase === "forecast-blocked");
  assert.equal(blocked.length, 1, "three polls, one change");
  assert.equal(blocked[0][2].segment, 0);
  assert.equal(blocked[0][2].forecastPhase, "processor-cost-unavailable");
});

// AC-L: what the log says of the processor.
test("the holding line says the processor model, its speed and how many ran: intrinsic 2.00x with 1 running", async t => {
  const lines = [];
  await pollForecast(t, { lines, segments: 2, segmentBytes: 4 * MB, arrival: 2, open: 5, measured: false, projected: 2,
    input: admission({ path: "original-copy", copySplitAt: splitting(), copyBytesPerSecond: MB, stretchBytes: 4 * MB }) });
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held?.includes("; processor intrinsic 2.00x with 1 running"), held);
});

test("the holding line says no memory wait where there was none", async t => {
  const lines = [];
  await pollForecast(t, { lines, segments: 2, segmentBytes: 4 * MB, arrival: 2, open: 5,
    input: admission({ path: "original-copy", copySplitAt: splitting(), copyBytesPerSecond: MB, stretchBytes: 4 * MB }) });
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held && !held.includes("memory admission waited"), held);
});

test("the holding line says how long the run waited for memory: 1.00s, from its source's arrival at 0.5 s to the soundtrack's release at 1.5 s", async t => {
  // Allowance 10 MB, 6 MB held (hold `run:audio`) by the soundtrack's live original-copy run over its two pieces (1 s of work each at 2x, from the
  // arrival of their source at 0.5 s): it gives them back at 1.5 s. The picture's run needs 10 MB for its two pieces of
  // 5 MB, the first of which does not fit the 4 MB of room: it asks at 0.5 s and is admitted at 1.5 s.
  const lines = [];
  const copying = bytes => admission({ path: "original-copy", copySplitAt: splitting({ headerBytes: 0 }), copyBytesPerSecond: MB,
    stretchBytes: bytes, claimOf: sharedClaimOf() });
  const forecast = await pollForecast(t, { lines, segments: 2, segmentBytes: 5 * MB, arrival: 0.5, open: 0, measured: false, projected: 2,
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "run:audio", bytes: 6 * MB }] }),
    input: copying(10 * MB),
    audio: { input: copying(6 * MB),
      runs: [liveRun({ from: 0, to: 1, state: "PRODUCING", processedSeconds: 0.5, hold: "run:audio" })] } });
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.track, OUTPUT_KEY);
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held?.includes("; memory admission waited 1.00s"), held ?? JSON.stringify(forecast));
});

// AC-1: a handoff of the picture's runs does not hold the soundtrack's tail (design 4.4.4, 4.7.8 item 4; the field's 1707 s of design 1.3).
// Pieces of 60 s, as for the tail hold below: the scenario's figures times 60. Pieces 0 and 1 are the window, made on both tracks; the tails (pieces 2 to
// 11) are made by nothing yet. The picture's tail is two live runs of its output (A over pieces 2 and 3, B from piece 4), the soundtrack's one run, none
// producing yet. Costs 0.1 and 0.5, share 0.75, penalty 1.25 beside one other job and 1.5 beside two (measured); running set `[video, video, audio]`.
test("a handoff of the picture does not hold the soundtrack's tail: both tails of 600 s at 1x end at 600 s, before the 720 - 60 s the film leaves, so nothing holds", async t => {
  // Rule 4.4.4: every run of a track's output is that track's work, so the background is empty and both tails are active from 0 s: 0.75 / (1.25 x (0.1 + 0.5))
  // = 1x (4.6 item 1), 600 s of work each. The film ends 720 s after the position, the reserve is one piece, 60 s: 600 - (720 - 60) < 0. With the run `video` twice
  // minus one per track left as background (round 2): 0.75 / (1.5 x 0.7) = 0.7143x, the tails end at 840 s and hold the start by 180 s.
  const lines = [];
  const forecast = await pollForecast(t, { lines, segments: 12, pieceSeconds: 60, open: 0, audioOpen: 0, storageBytes: 1e12, measured: false,
    prices: { [OUTPUT_KEY]: 0.1, [AUDIO_KEY]: 0.5 }, availability: { share: 0.75, forEncoders: 0.75, known: true },
    penalties: new Map([[1, 1.25], [2, 1.5]]), running: [OUTPUT_KEY, OUTPUT_KEY, AUDIO_KEY],
    made: { video: [0, 1], audio: [0, 1] },
    runs: [liveRun({ from: 2, to: 3 }), liveRun({ from: 4, to: 11 })], audio: { runs: [liveRun({ from: 2, to: 11 })] } });
  near(forecast.delaySeconds, 0, forecast.reason);
  assert.notEqual(forecast.holdingBy?.kind, "production", JSON.stringify(forecast.holdingBy));
  assert.ok(!lines.some(line => line.startsWith("playback held ") && line.includes("the tail of")), lines.join("\n"));
});

// AC-L (review round 1 of round 3, design 4.12): the wait the encode orchestrator is told, and the page's answer.
test("a tail hold is the wait the encode orchestrator is told: the soundtrack's tail piece 2, not the window's last piece 1 that is made", async t => {
  // Rule 4.12 and 4.7.9: `holdingBy.segment` of a hold by production is the tail's first piece not made, 2; at fa8e6a4d the window's last piece, 1, which
  // no live run covers.
  const waits = [];
  await pollForecast(t, { ...TAIL_FILM, waits });
  assert.deepEqual(waits, [{ address: AUDIO_KEY, index: 2 }]);
});

test("the page's answer keeps its fields: no `holdingTail` and no `holdingRun`", async t => {
  // Proposal, "Impact": no contract with the browser changes. The forecast gives both for the readiness line; `ViewerRequests` deletes them from the answer.
  const forecast = await pollForecast(t, TAIL_FILM);
  assert.equal(forecast.holdingBy.stage, "tail");
  assert.equal(Object.hasOwn(forecast, "holdingTail"), false);
  assert.equal(Object.hasOwn(forecast, "holdingRun"), false);
});

// AC-L (round 3): what the holding line says of a hold by the tail (design 4.7.9, 4.8 item 1).
// The near window is the output geometry's own 120 s, so the film of the scenario "A tail hold names the tail" is stated with pieces of
// 60 s: every figure of the scenario times 60 (the processing rate and the shares are not times, the reserve is one piece). Pieces 0 and 1 are
// the window; the picture's 14 pieces are made, the soundtrack's 2 to 13 are not and one live run makes them (it started producing at 120 s,
// so nothing of the tail is processed). Cost 0.5 and a share of 0.25 of the machine give 0.25 / 0.5 = 0.5x: the tail's 720 s of work run from
// 0 s to 1440 s; the film ends 840 s after the position, the reserve is 60 s: the start waits 1440 - (840 - 60) = 660 s.
const TAIL_FILM = { segments: 14, pieceSeconds: 60, open: 0, audioOpen: 0, storageBytes: 1e12, measured: false,
  // The rates the line states are the encoder's projected speed, which seeds each track's reading (1 / cost, as the costs say); they are no part of round 3.
  projected: 2, prices: { [AUDIO_KEY]: 0.5, [OUTPUT_KEY]: 0.5 }, running: [AUDIO_KEY], availability: { share: 0.25, forEncoders: 0.25, known: true },
  made: { video: Array.from({ length: 14 }, (_, index) => index), audio: [0, 1] },
  audio: { runs: [liveRun({ from: 2, to: 13, state: "PRODUCING", processedSeconds: 120, startPositionSeconds: 120 })] } };

test("a tail hold is said as the tail's: the tail of the soundtrack from #2, its work, its processor and its background, never a window piece or a run", async t => {
  const lines = [];
  const forecast = await pollForecast(t, { ...TAIL_FILM, lines });
  assert.equal(forecast.holdingBy.stage, "tail", JSON.stringify(forecast.holdingBy));
  const held = lines.filter(line => line.startsWith("playback held "));
  assert.equal(held.length, 1);
  assert.equal(held[0], `playback held ${SESSION_ID} consumer=viewer: delay 660.00s by the production of the tail of ${AUDIO_KEY} from #2 ` +
    "in 1440.00s against 840.00s of media before it; tail work 720.00s from 0.00s to 1440.00s; processor intrinsic 0.50x with 1 running; " +
    "background none; buffered 0.00s; rates video copy 2.00x, audio encode 2.00x, audio encode 2.00x; download 50.00 MB/s");
});

test("a window hold is still said by its piece and its run, not as a tail: the same film with its second piece not made and its source arriving at 0.5 s", async t => {
  // The soundtrack's piece 1 is not made and its run is producing it, the tail is made, so no tail stage holds: the window's last piece does,
  // by its production (the source is not held, so the viewer's reserve is charged against it).
  const lines = [];
  const forecast = await pollForecast(t, { ...TAIL_FILM, lines, arrival: 0.5, made: { video: TAIL_FILM.made.video, audio: [0, ...Array.from({ length: 12 }, (_, index) => index + 2)] },
    audio: { runs: [liveRun({ from: 1, to: 1, state: "PRODUCING", processedSeconds: 60, startPositionSeconds: 60 })] } });
  assert.equal(forecast.holdingBy.stage, "window", JSON.stringify(forecast.holdingBy));
  const held = lines.find(line => line.startsWith("playback held "));
  assert.ok(held?.includes(`by the production of ${AUDIO_KEY} #1 in `), held);
  assert.ok(held.includes("; run ") && held.includes("; processor "), held);
  assert.ok(!held.includes("the tail of") && !held.includes("tail work"), held);
});

// AC-L (round 3): the readiness line states what the processor model rests on (design 4.8 item 2).
test("the readiness line states the background, each track's reading scope and its readings by scope, and the seconds each processor model served", async t => {
  // Picture: 2x in {video}, 1.28x in {audio, video}, then two of 1.3x in no scope: the newest scoped reading names the scope {audio, video},
  // which one reading has, one has another and two have none. Soundtrack: one reading of 1.28x in {video, audio}, the same set in the other
  // order. One piece of 1 s of work each, both made at the measured 1.28x while both run: 1 / 1.28 = 0.78125 s, every interval effective.
  const lines = [];
  await pollForecast(t, { lines, segments: 1, open: 0, audioOpen: 0, running: [OUTPUT_KEY, AUDIO_KEY],
    readings: [{ speed: 2, scope: [OUTPUT_KEY] }, { speed: 1.28, scope: [AUDIO_KEY, OUTPUT_KEY] }, { speed: 1.3, scope: null }, { speed: 1.3, scope: null }],
    audio: { readings: [{ speed: 1.28, scope: [OUTPUT_KEY, AUDIO_KEY] }] } });
  const line = readinessOf(lines);
  const track = id => line.tracks.find(entry => entry.id === id);
  assert.deepEqual(track(OUTPUT_KEY).readingScope, [AUDIO_KEY, OUTPUT_KEY]);
  assert.deepEqual(track(OUTPUT_KEY).readingsByScope, { summarized: 1, otherScope: 1, noScope: 2 });
  assert.deepEqual(track(AUDIO_KEY).readingScope, [AUDIO_KEY, OUTPUT_KEY]);
  assert.deepEqual(track(AUDIO_KEY).readingsByScope, { summarized: 1, otherScope: 0, noScope: 0 });
  assert.deepEqual(line.background, { outputs: [], costSecondsPerSecond: 0 });
  near(line.resourceAllocation.effectiveSeconds, 1 / 1.28);
  assert.equal(line.resourceAllocation.intrinsicSeconds, 0);
});

// AC-4 (round 3): an unknown share of the machine is named, not taken for the whole machine (design 4.11).
const UNKNOWN_SHARE = { share: 1, forEncoders: 1, known: false };

test("an unknown share of the machine is named: the picture's piece waits for a capacity nobody knows, not for 1", async t => {
  const forecast = await pollForecast(t, { segments: 1, open: 0, measured: false, projected: 2, availability: UNKNOWN_SHARE });
  assert.equal(forecast.capacityShare ?? null, null, "an unavailable answer carries no share, or null");
  assert.equal(forecast.capacityKnown ?? false, false);
  assert.equal(forecast.reason, "processor-allocation-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.deepEqual(forecast.unavailableResource, { resource: "processor", term: "capacity", trackId: OUTPUT_KEY, segmentIndex: 0 });
});

test("an unknown share does not stop a forecast whose every interval is a measured rate in its own scope: both pieces at 1 s, the share null", async t => {
  const scope = [{ speed: 1, scope: [AUDIO_KEY, OUTPUT_KEY] }];
  const forecast = await pollForecast(t, { segments: 1, open: 0, audioOpen: 0, running: [OUTPUT_KEY, AUDIO_KEY], availability: UNKNOWN_SHARE,
    readings: scope, audio: { readings: scope } });
  assert.equal(forecast.capacityShare, null);
  near(forecast.delaySeconds, 1, "1 s of work each at the measured 1x");
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 0);
});

test("a known share is the share encoders get: 0.3 of a machine whose other work leaves 0.6", async t => {
  const forecast = await pollForecast(t, { segments: 1, open: 0, measured: false, projected: 2,
    availability: { share: 0.6, forEncoders: 0.3, known: true } });
  assert.equal(forecast.capacityShare, 0.3);
  assert.equal(forecast.capacityKnown, true);
  near(forecast.delaySeconds, 1 / (0.3 / 0.5) , "1 s of work at 0.3 / 0.5 = 0.6x");
});

// AC-3: readings of no scope are no rate in any running set, but they are the run's measured progress.
test("readings of no scope keep the run's measured progress: 10 s already made are not made again, so the 2 s left are made long before the player needs them", async t => {
  // The picture's measured readings of 1.5x have no scope (the running set changed while each was taken); the projected seed is 1.2x. The
  // forecast's rate is the seed's, as an intrinsic cost of 1 / 1.2. The live run has made 10 s of its 12 pieces of 1 s, and its capture is
  // valid, so `processedSeconds` is 10 and `processingRanges` [0, 10): pieces 10 and 11 remain, 1 s of work each alone at 1.2x: made at
  // 0.8333 s and 1.6667 s, long before the player reaches 10 s and 11 s, so the start needs no delay. Were the measured capture lost, the run's
  // finished work would be charged again: piece 0 would end at 0.8333 s and hold the start by that long.
  const forecast = await pollForecast(t, { segments: 12, scope: null, readingSpeed: 1.5, projected: 1.2, open: 0,
    runs: [liveRun({ from: 0, to: 11, state: "PRODUCING", processedSeconds: 10 })] });
  assert.equal(typeof forecast.delaySeconds, "number", forecast.reason);
  near(forecast.delaySeconds, 0);
});

// Between two encoder inputs `EncodeInputs` holds nothing and was last allowed 0, while the budget would grant the next
// ask all that the other claimants leave: the forecast reads the ledger `memoryOf()` states, so it must state that room
// (torrent-tv/meta#239, field 2026-12-22: `encode input #775..#791 ... ready #775..#775, 2623878 bytes` right after
// `admitted encode inputs 0MiB of 0MiB`, 3826 MiB free).
const FIELD_PACKET_RUN_BYTES = 2_623_878;
const GRANTABLE_BYTES = 1024 * MB - 3 * MB;

/**
 * The memory of encoder inputs last allowed 0 bytes and holding none. Its room is the real budget's answer for it as the
 * one claimant: before a division (`divided` false) the budget names none, after it all of its `GRANTABLE_BYTES`. With no
 * budget at all nothing names it either.
 */
async function memoryBetweenInputs({ budget = true, divided = true } = {}) {
  const machine = budget ? new MachineBudget({ policy: { kind: "fixed", bytes: GRANTABLE_BYTES } }) : null;
  const inputs = new EncodeInputs({ resolve: async () => ({ kind: "terminal" }), readRanges: async () => [],
    reviseBudget: async () => {}, changed: () => {}, failed: () => {},
    ...(machine ? { grantable: () => machine.grantableFor("encoder-input") } : {}) });
  if (machine) {
    machine.defineResource({ name: "memory", readFree: freemem });
    machine.register({ name: "encoder-input", resource: "memory", held: () => inputs.held(), wanted: () => inputs.wanted(),
      required: () => inputs.required(), allow: bytes => inputs.allow(bytes) });
    if (divided) await machine.revise("memory");
  }
  return inputs.memoryOf();
}

test("a packet run's claim is admitted over the room the budget would grant, though the last division gave 0", async t => {
  const forecast = await pollForecast(t, { segmentBytes: FIELD_PACKET_RUN_BYTES, memory: await memoryBetweenInputs() });
  assert.notEqual(forecast.reason, "encoder-memory-release-unknown");
  assert.ok(Number.isFinite(forecast.delaySeconds), `${forecast.reason}`);
});

test("a packet run's claim waits on a release nobody states when the budget names no grantable room", async t => {
  for (const facts of [{ budget: false }, { divided: false }]) {
    const forecast = await pollForecast(t, { segmentBytes: FIELD_PACKET_RUN_BYTES, memory: await memoryBetweenInputs(facts) });
    assert.equal(forecast.reason, "encoder-memory-release-unknown");
  }
});

test("a claim larger than the grantable room, with nothing held that a release could free, is still named", async t => {
  const forecast = await pollForecast(t, { segmentBytes: GRANTABLE_BYTES + 1, memory: await memoryBetweenInputs() });
  assert.equal(forecast.reason, "encoder-memory-release-unknown");
});

test("a claim of exactly the grantable room is admitted", async t => {
  const forecast = await pollForecast(t, { segmentBytes: GRANTABLE_BYTES, memory: await memoryBetweenInputs() });
  assert.ok(Number.isFinite(forecast.delaySeconds), `${forecast.reason}`);
});
