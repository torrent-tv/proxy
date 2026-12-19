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
import { unionInclusive } from "../../utils/byte-ranges.js";
import { predictWithReleasedDemand as predictPlaybackReadiness } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";
import { admission, liveRun, OUTPUT_KEY, pollForecast } from "./support/viewer-forecast.js";
import { MB, TRACK, copied, first, near, run, scene, splitting } from "./support/run-admission-scene.js";
import { realMemory, sharedClaimOf } from "./support/memory-facts.js";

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
  const answer = () => ({ headerBytes: 1.5 * MB, deferredBytes: 2 * MB, singleRange: false });
  const forecast = predictPlaybackReadiness(scene({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 2 * MB,
    input: copied({ stretchBytes: 2 * MB, copySplitAt: stretch => { calls.push(stretch); return answer(); } }) }));
  assert.ok(calls.length > 0, "the run asked");
  for (const stretch of calls) assert.deepEqual(stretch, [{ sourceId: "source", first: 2_000_000, last: 3_999_999 }]);
  const stage = first(forecast);
  assert.deepEqual([stage.runState, stage.runAdmissionSeconds, stage.runHeaderCopySeconds, stage.runOpenSeconds,
    stage.runStretchCopySeconds, stage.productionStartSeconds, stage.productionCompleteSeconds],
  ["new", 0, 1.5, 5, 2, 6.5, 7.5]);
});

test("a new run whose copy cannot be split is unavailable, naming the header bytes, the track and the piece", () => {
  const forecast = unknown("copy-service-unavailable", scene({ position: 1, clientRanges: [{ start: 0, end: 1 }], pieces: 2, pieceBytes: 2 * MB,
    input: copied({ stretchBytes: 2 * MB, copySplitAt: () => null }) }));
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
    copySplitAt: stretch => { calls.push(stretch); return { headerBytes: 1.5 * MB, deferredBytes: 4 * MB, singleRange: false }; } }));
  assert.ok(calls.length > 0, "the run asked");
  // The run's bytes are asked for as a set: a range for each piece, which touch.
  for (const stretch of calls) assert.deepEqual(unionInclusive(stretch.map(({ first, last }) => [first, last])), [[40_000_000, 43_999_999]]);
  // The answer stays unavailable while the pieces have no address; the work it
  // would take is the diagnostic delay: 1.5 s + max(5 s, 4 s), then 4 s at 10x.
  near(forecast.diagnosticDelaySeconds, 6.9, "one run: 1.5 s + 5 s + 0.4 s of work");
});

test("an unmapped tail run whose copy cannot be split is unavailable, naming the header bytes", () => {
  const forecast = unknown("copy-service-unavailable", unmappedTailScene({ copySplitAt: () => null }));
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
  const forecast = unknown("copy-service-unavailable", scene({ input: copied({ copySplitAt: () => null }) }));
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

test("the memory the encoder inputs may hold reaches the forecast: a room of 4 MB cannot admit a run of 5 MB, one of 5 MB can", { todo: "AC-2" }, async t => {
  const refused = await pollForecast(t, { segmentBytes: 4 * MB, input: copiedPiece(),
    memory: await realMemory({ allowedBytes: 4 * MB }) });
  assert.equal(refused.reason, "encoder-memory-release-unknown");
  assert.deepEqual(refused.unavailableResource, { resource: "memory", term: "release", trackId: OUTPUT_KEY, segmentIndex: 0 });
  const fits = await pollForecast(t, { segmentBytes: 4 * MB, input: copiedPiece(),
    memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(fits.reason, "minimum-safe-delay");
});

test("a live run's hold is the track's own, given back when its last piece is made; a run that names none holds memory that is another output's and never given back", { todo: "AC-2" }, async t => {
  const holding = async hold => pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: copiedPiece(),
    runs: [liveRun({ from: 0, to: 1, state: "PRODUCING", processedSeconds: 0.5, hold })],
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "run:0", bytes: 6 * MB }] }) });
  const own = await holding("run:0");
  assert.equal(own.reason, "minimum-safe-delay", "the third piece's run (5 MB) waits for the first run's 6 MB of the 4 MB of room and has the room then");
  const foreign = await holding(undefined);
  assert.equal(foreign.reason, "encoder-memory-release-unknown");
});

test("a prepared stretch's hold reaches the forecast and is given back after its last piece", { todo: "AC-2" }, async t => {
  // The prepared stretch is pieces 0 and 1 (hold `prepared:0`, 6 MB of 10); the third piece's run claims 5 MB, 4 MB of room.
  const prepared = hold => copiedPiece({ prepared: [{ from: 0, to: 1, copyRemainingMs: 0, hold }] });
  const own = await pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: prepared("prepared:0"),
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "prepared:0", bytes: 6 * MB }] }) });
  assert.equal(own.reason, "minimum-safe-delay");
  const unnamed = await pollForecast(t, { segments: 3, segmentBytes: 4 * MB, input: prepared(null),
    memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "prepared:0", bytes: 6 * MB }] }) });
  assert.equal(unnamed.reason, "encoder-memory-release-unknown", "a prepared stretch that names no hold is never released by the schedule");
});

test("a request refused for memory is scheduled with the least it could run on: 5 MB of room admit the run of 5 MB it asked for", { todo: "AC-2" }, async t => {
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

// AC-1: two runs of one output are alive.
test("two runs of one output alive count as the track and one background run: 1 s of work at cost 0.5 beside a background cost of 0.5 ends at 1 s, not at 0.5 s", { todo: "AC-1" }, async t => {
  // The orchestrator says `[video, video]` run: the track is one of them, the other is background (a multiset). Speed 1 / (0.5 + 0.5) = 1x, the
  // penalty for one other run being 1. With the output's every entry taken for the track, the speed would be 1 / 0.5 = 2x.
  const forecast = await pollForecast(t, { open: 0, measured: false, projected: 2, running: [OUTPUT_KEY, OUTPUT_KEY] });
  near(forecast.delaySeconds, 1);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 1);
});

test("a rate measured in the running set the forecast schedules is used as it was measured: 1x, where the cost says 2x", async t => {
  const forecast = await pollForecast(t, { open: 0, projected: 2 });
  near(forecast.delaySeconds, 1, "1 s of work at the measured 1x");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 0);
});

test("a rate measured beside another output is not used while that output does not run: the cost decides, 2x", async t => {
  const forecast = await pollForecast(t, { open: 0, projected: 2, scope: ["other", OUTPUT_KEY] });
  near(forecast.delaySeconds, 0.5, "1 s of work at 1 / 0.5");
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

test("the holding line says how long the run waited for memory: 1.00s, from its source's arrival at 0.5 s to the soundtrack's release at 1.5 s", { todo: "AC-2" }, async t => {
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

// AC-3: readings of no scope are no rate in any running set, but they are the run's measured progress.
test("readings of no scope keep the run's measured progress: 10 s already made are not made again, so the 2 s left are made long before the player needs them", { todo: "AC-3" }, async t => {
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
