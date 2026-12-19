/**
 * @file The start forecast shares the processor, the copy service and the
 * memory of encoder inputs between its tracks (torrent-tv/meta#257), asked
 * through `predictPlaybackReadiness` with plain values.
 *
 * Figures in the scenarios: the link adds less than 1 ms; source bytes are
 * held; no live run unless stated; opening 0 s unless stated; processor
 * capacity share 1, no background run and penalty 1 for every count unless
 * stated; memory allowance large enough unless stated. Times are seconds from
 * the forecast's snapshot. "Picture" and "soundtrack" are the tracks `video`
 * and `audio` of one viewer. Every track states readings at 4x with no scope
 * unless stated: a rate measured in no known set of jobs, which the forecast
 * must not use, so that a forecast made from it shows. Nothing here reaches a
 * torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { predictPlaybackReadiness as predict } from "../../services/viewer/playback-readiness.js";
import { releasedDemandOf } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";

const MB = 1_000_000;
const NOW = 10_000;
const COPY = "torrent-thread-reads";

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-3, `${message ?? ""} ${actual} against ${expected}`);

/** What `admissionOf` says of an output whose runs copy the original: the split is the stretch's own bytes, all after the answer. */
function copied({ rate, stretchBytes = 100 * MB, headerBytes = 0, resource = COPY, prepared = [], pendingMemory = [] }) {
  return { ...packetRunFacts().input, path: "original-copy", copyBytesPerSecond: rate, stretchBytes, copyResource: resource,
    copySplitAt: stretch => ({ headerBytes,
      deferredBytes: stretch.reduce((sum, { first, last }) => sum + last - first + 1, 0) - headerBytes, singleRange: false }),
    prepared, pendingMemory };
}

/** A live run over `start`..`end` seconds of film that has opened and copied. */
const producing = (start, end, heldBytes = 0) =>
  ({ start, end, state: "producing", openingRemainingSeconds: 0, copyRemainingSeconds: 0, heldBytes });

/**
 * One track as the viewer states it: `pieces` seconds of film each, every piece
 * `pieceBytes` of its own source, held; the readings, their scope, the cost,
 * the runs and the input.
 */
function trackOf(id, { pieces = [2], pieceBytes = 1000, cost = null, rate = 4, scope = null, open = 0, runs = [],
  input = packetRunFacts().input, ready = [] } = {}) {
  let start = 0;
  const segments = pieces.map((seconds, index) => {
    const piece = { index, startSeconds: start, endSeconds: start + seconds,
      sourceInputs: [{ sourceId: `source-${id}`, ranges: [{ start: index * pieceBytes, end: (index + 1) * pieceBytes }] }] };
    start += seconds;
    return piece;
  });
  return { id, sourceIds: [`source-${id}`], processedSeconds: 0, bitsPerMediaSecond: 8,
    ...(rate === null ? {} : { readings: [{ at: NOW - 1000, value: rate }, { at: NOW, value: rate }] }),
    readingScope: scope === null ? null : { outputs: scope },
    processor: { costSecondsPerSecond: cost },
    ...packetRunFacts({ openSeconds: open, runs, input }),
    processingRanges: [], segments, readySegmentIndices: ready,
    segmentSizesBytes: new Map(ready.map(index => [index, 100])) };
}

/** The processor and memory facts the viewer gives: a penalty for each count of other jobs up to `count`, 1 unless stated; no background; memory without bound. */
function resourcesOf(count, { by = {}, background = { outputs: [], costSecondsPerSecond: 0 }, capacityShare = 1,
  memory = { allowedBytes: 1e12, heldBytes: 0 } } = {}) {
  return { processor: { capacityShare, capacityKnown: true, background,
    penalties: Array.from({ length: count }, (_, others) => ({ others, penalty: by[others]?.penalty ?? 1,
      measured: by[others]?.measured ?? false })) },
  memory };
}

/**
 * A forecast of the tracks named, picture first; the soundtrack is required when it is given.
 * `arrivals` is the second after the snapshot at which a track's source bytes arrive, by track id.
 */
function scene(tracks, { resources = {}, filmSeconds = null, lookaheadSeconds = 120, reserveSeconds = 0, arrivals = {} } = {}) {
  const total = Math.max(...tracks.map(track => track.segments.at(-1).endSeconds));
  const input = {
    now: NOW, positionSeconds: 0, durationSeconds: filmSeconds ?? total, bufferedAheadSeconds: 0, bufferLimitSeconds: 600,
    reserveSeconds, lookaheadSeconds, requiredAudio: tracks.length === 2,
    sources: tracks.map(track => { const length = track.segments.at(-1).sourceInputs[0].ranges[0].end;
      const arrival = arrivals[track.id] ?? 0;
      return { id: track.sourceIds[0], complete: false, fileOffset: 0, fileLength: length, pieceLength: length,
        residence: arrival > 0 ? [] : [{ start: 0, end: length, location: "memory" }],
        downloadForecast: { measuredAt: NOW, ranges: arrival > 0 ? [{ start: 0, end: length, availableAt: NOW + arrival * 1000 }] : [] } }; }),
    tracks,
    linkReadings: [{ at: NOW - 1000, value: 1e30 }, { at: NOW, value: 1e30 }],
    resources: resourcesOf(tracks.length + (resources.background?.outputs.length ?? 0), resources) };
  return { ...input, ...(resources.input ?? {}) };
}

const forecastOf = input => predict({ ...input, requestDemand: releasedDemandOf(input) });
const stageOf = (forecast, id) => forecast.firstRequiredStages.find(stage => stage.track === id);
const timesOf = (forecast, id) => {
  const stage = stageOf(forecast, id);
  return [stage.productionStartSeconds, stage.productionCompleteSeconds];
};
const picture = options => trackOf("video", options);
const soundtrack = options => trackOf("audio", options);

// AC-1
test("picture and soundtrack encoding at once share the machine: 2 s of work each at costs 0.5 and 0.5 end at 2 s", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })]));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2);
  near(forecast.resourceAllocation.maxMachineShare, 1, "the two never use more than the machine");
});

test("a measured penalty for one other job stretches both: 2.5 s, and the forecast says the penalty was measured", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })],
    { resources: { by: { 1: { penalty: 1.25, measured: true } } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 2.5);
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2.5);
  assert.equal(forecast.penaltyMeasured, true);
  assert.equal(forecast.capacityShare, 1);
  assert.equal(forecast.capacityKnown, true);
});

test("a penalty nobody measured is said so", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })],
    { resources: { by: { 1: { penalty: 1, measured: false } } } }));
  assert.equal(forecast.penaltyMeasured, false);
});

test("a background encoder of another output takes its share: the picture's 2 s of work end at 2 s, not at 1 s", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 })],
    { resources: { background: { outputs: ["other"], costSecondsPerSecond: 0.5 } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 2, "1 / (0.5 + 0.5) = 1x");
});

test("a picture encoding while the soundtrack copies keeps the whole machine: 1 s, and the soundtrack starts at 2 s and ends at 2.5 s", { todo: "AC-1" }, () => {
  const video = picture({ cost: 0.5, runs: [producing(0, 2)] });
  const audio = soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5,
    input: copied({ rate: MB, headerBytes: 2 * MB }) });
  const forecast = forecastOf(scene([video, audio], { filmSeconds: 2 }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 1);
  assert.deepEqual(timesOf(forecast, "audio").map(value => Math.round(value * 1000) / 1000), [2, 2.5]);
});

test("two new runs that copy on the one copy service share it: 2 MB each at 2 MB/s end at 2 s and the pieces at 3 s", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) }),
    soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) })]));
  near(stageOf(forecast, "video").productionStartSeconds, 2, "the copy ends");
  near(stageOf(forecast, "audio").productionStartSeconds, 2);
  near(stageOf(forecast, "video").productionCompleteSeconds, 3, "then 1 s of work at 1x");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 3);
});

test("two new runs that copy on two copy resources do not share: copies end at 1 s and the pieces at 2 s", { todo: "AC-1" }, () => {
  const forecast = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) }),
    soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB, resource: "another-disk" }) })]));
  near(stageOf(forecast, "video").productionStartSeconds, 1);
  near(stageOf(forecast, "audio").productionStartSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2);
});

/** Eleven pieces of 1 s, the first made; a look-ahead of 1 s so the other ten are the tail: 10 s of work each. */
function tailOf(id, cost) {
  return trackOf(id, { pieces: Array(11).fill(1), cost, ready: [0] });
}

test("the tails of picture and soundtrack, 10 s of work each at costs 0.5 and 0.5, share the processor and end at 10 s", { todo: "AC-1" }, () => {
  const sources = scene([tailOf("video", 0.5), tailOf("audio", 0.5)], { lookaheadSeconds: 1, reserveSeconds: 100 });
  for (const source of sources.sources) source.complete = true;
  const forecast = forecastOf(sources);
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, 10, "10 s of work each at 1 / (0.5 + 0.5) = 1x");
});

// AC-2
test("the soundtrack ends first and the picture takes the machine from then: 3 s and 1 s of work end at 2 s and 1 s", { todo: "AC-2" }, () => {
  const forecast = forecastOf(scene([picture({ pieces: [3], cost: 0.5 }), soundtrack({ pieces: [1], cost: 0.5 })]));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
});

/**
 * The soundtrack's live run holds 6 MB over its pieces 0 and 1 (1 s of work
 * each); the picture's new run needs 5 MB and copies it at 5 MB/s while it
 * opens for 0.5 s; the allowance is 10 MB.
 */
function memoryScene({ audio = {}, held = 6 * MB, allowed = 10 * MB } = {}) {
  return scene([
    picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, runs: [producing(0, 2, 6 * MB)], ...audio })],
  { filmSeconds: 2, resources: { memory: { allowedBytes: allowed, heldBytes: held } } });
}

test("a run waits for memory that the soundtrack's run releases when its last piece is made: admitted at 1 s, made at 2.5 s", { todo: "AC-2" }, () => {
  const forecast = forecastOf(memoryScene());
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 0.5, "the soundtrack's first piece: 1 s of work at 2x");
  const video = stageOf(forecast, "video");
  near(video.runAdmissionSeconds, 1, "the 6 MB come back when the soundtrack's second piece is made at 1 s");
  near(video.productionStartSeconds, 2, "5 MB at 5 MB/s from 1 s");
  near(video.productionCompleteSeconds, 2.5);
});

test("a packets run holds the input of the piece it writes and of the piece after it: 8 MB until 0.5 s, so the soundtrack's 3 MB are admitted at 1 s, not at 0 s", { todo: "AC-2" }, () => {
  // Pieces of 4 MB and 1 s of work at 2x (0.5 s each): inputs 0 and 1 are held from 0 s; piece 1 starts at 0.5 s and takes
  // input 2, so 1 and 2 are held (8 MB, 2 MB of 10 free); at 1 s piece 1 is written and piece 2 is held alone (4 MB, 6 free).
  // The 8 MB held at the snapshot are all the picture run's inputs of pieces 0 and 1, which is the run's own hold.
  const forecast = forecastOf(scene([
    picture({ pieces: [1, 1, 1], pieceBytes: 4 * MB, cost: 0.5, runs: [{ ...producing(0, 3, null), heldInputs: [{ piece: 0, bytes: 4 * MB }, { piece: 1, bytes: 4 * MB }] }] }),
    soundtrack({ pieces: [1], pieceBytes: 3 * MB, cost: 0.5, input: copied({ rate: 3 * MB, stretchBytes: 3 * MB }) })],
  { filmSeconds: 3, resources: { memory: { allowedBytes: 10 * MB, heldBytes: 8 * MB } } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "audio").runAdmissionSeconds, 1, "a hold of one piece (4 MB, 6 free) would admit it at 0 s");
});

test("an input ahead that does not fit when its piece before starts is taken when due, by the same run with no opening: piece 1 is made from 0.5 s to 2.5 s", { todo: "AC-2" }, () => {
  // Allowance 10 MB, 5 MB held by `other`, the picture's run holds piece 0's input (4 MB): 1 MB free, so piece 1's input
  // (4 MB) waits. Piece 0 (1 s of film, 0.5 s of work) is made at 0.5 s, its input is released (5 MB free) and piece 1's
  // is taken then; piece 1 (4 s of film, 2 s of work) ends at 2.5 s, 1.5 s after the 1 s of media before it.
  const forecast = forecastOf(scene([picture({ pieces: [1, 4], pieceBytes: 4 * MB, cost: 0.5, open: 0.5,
    runs: [{ ...producing(0, 5, null), heldInputs: [{ piece: 0, bytes: 4 * MB }] }] })],
  { resources: { memory: { allowedBytes: 10 * MB, heldBytes: 9 * MB } } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 2.5);
  near(forecast.delaySeconds, 1.5, "a new run with its opening of 0.5 s would end piece 1 at 3 s and give 2 s");
});

test("a stretch the soundtrack holds as a prepared input releases its memory after its last piece, as a live run does", { todo: "AC-2" }, () => {
  const prepared = [{ start: 0, end: 2, copyRemainingSeconds: 0, heldBytes: 6 * MB }];
  const forecast = forecastOf(memoryScene({ audio: { runs: [], input: { ...packetRunFacts().input, copyResource: COPY, prepared } } }));
  const video = stageOf(forecast, "video");
  near(video.runAdmissionSeconds, 1);
  near(video.productionCompleteSeconds, 2.5);
});

test("memory only an output outside the forecast holds is never released by the schedule: named, with the track", { todo: "AC-2" }, () => {
  const forecast = forecastOf(scene([picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 5 * MB, stretchBytes: 5 * MB }) })],
  { resources: { memory: { allowedBytes: 10 * MB, heldBytes: 6 * MB } } }));
  assert.equal(forecast.reason, "encoder-memory-release-unknown");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.resource, "memory");
  assert.equal(forecast.unavailableResource.term, "release");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

test("a room that holds the first piece exactly admits it at once, and one byte less does not", { todo: "AC-2" }, () => {
  const only = held => forecastOf(scene([picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5,
    input: copied({ rate: 5 * MB, stretchBytes: 5 * MB }) })],
  { resources: { memory: { allowedBytes: 10 * MB, heldBytes: held } } }));
  const fits = only(5 * MB);
  assert.equal(fits.reason, "minimum-safe-delay");
  near(stageOf(fits, "video").runAdmissionSeconds, 0);
  assert.equal(only(5 * MB + 1).reason, "encoder-memory-release-unknown");
});

test("a run's stretch is the pieces that fit the room: 4 MB hold one 3 MB piece, the second piece's run is admitted when the first's is released", { todo: "AC-2" }, () => {
  const forecast = forecastOf(scene([picture({ pieces: [1, 1], pieceBytes: 3 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 3 * MB }) })],
  { resources: { memory: { allowedBytes: 4 * MB, heldBytes: 0 } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 1.5, "piece 0: copy 1 s beside the 0.5 s open, then 1 s of work at 2x");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 3, "piece 1: admitted at 1.5 s, copied by 2.5 s, made at 3 s");
  near(forecast.delaySeconds, 2, "3 s with 1 s of media before it");
});

test("a request refused for memory with a stated minimum is scheduled as a new run once the room holds the minimum", { todo: "AC-2" }, () => {
  const pending = [{ start: 0, end: 1, minimumBytes: 3 * MB }];
  const fitted = forecastOf(scene([picture({ pieces: [1], pieceBytes: 3 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 3 * MB, pendingMemory: pending }) })],
  { resources: { memory: { allowedBytes: 5 * MB, heldBytes: 2 * MB } } }));
  assert.equal(fitted.reason, "minimum-safe-delay");
  near(stageOf(fitted, "video").runAdmissionSeconds, 0);
  near(fitted.delaySeconds, 1.5, "copy 1 s beside the 0.5 s open, then 1 s of work at 2x");
  const refused = forecastOf(scene([picture({ pieces: [1], pieceBytes: 3 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 3 * MB, pendingMemory: pending }) })],
  { resources: { memory: { allowedBytes: 4 * MB, heldBytes: 2 * MB } } }));
  assert.equal(refused.reason, "encoder-memory-release-unknown", "2 MB of room hold less than the 3 MB the request needs at least");
});

// AC-3
const TOGETHER = { by: { 1: { penalty: 1.25, measured: true } } };

/** The picture's 2.56 s of work and the soundtrack's 1.28 s, both read at 1.28x in the scope given. */
function measuredScene({ scope, rate = 1.28, ...resources }) {
  return scene([picture({ pieces: [2.56], cost: 0.5, rate, scope }), soundtrack({ pieces: [1.28], cost: 0.125, rate, scope })],
    { resources: { ...TOGETHER, ...resources } });
}

test("a rate measured with both running is used unchanged while both run, then the picture's cost takes over: 1 s and 1.64 s", { todo: "AC-3" }, () => {
  const forecast = forecastOf(measuredScene({ scope: ["audio", "video"] }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1, "1.28 s at 1.28x: no second penalty on a measured rate");
  near(stageOf(forecast, "video").productionCompleteSeconds, 1.64, "1.28 s at 1.28x, then 1.28 s alone at 1 / 0.5 = 2x");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 1);
});

test("the order a scope is stated in does not matter", { todo: "AC-3" }, () => {
  const forecast = forecastOf(measuredScene({ scope: ["video", "audio"] }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 1.64);
});

test("a rate measured with the picture alone is not used while the soundtrack runs too, and is used once the picture runs alone: 1 s and 1.4267 s", { todo: "AC-3" }, () => {
  const forecast = forecastOf(measuredScene({ scope: ["video"], rate: 3 }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1, "1 / (1.25 x (0.5 + 0.125)) = 1.28x, not 3x");
  near(stageOf(forecast, "video").productionCompleteSeconds, 1 + 1.28 / 3, "1.28 s done at 1 s; alone, the measured set, the other 1.28 s run at 3x");
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 1);
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
});

test("a rate measured beside a background run is used while that run is the background, and the cost takes over after", { todo: "AC-3" }, () => {
  const forecast = forecastOf(measuredScene({ scope: ["audio", "other", "video"],
    background: { outputs: ["other"], costSecondsPerSecond: 0.1 },
    by: { 1: { penalty: 1.25, measured: true }, 2: { penalty: 1.5, measured: true } } }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 1.96, "1.28 s at 1.28x, then 1.28 s at 1 / (1.25 x (0.5 + 0.1)) = 1.3333x");
});


/**
 * Two pieces of 1 s, the first made, so the second can hold the start by its
 * production: a piece whose source is held is held by its delivery, one that
 * waits for its source (`arrivals`) is charged against the reserve the viewer keeps.
 */
function holdingPiece(id, options = {}) {
  return trackOf(id, { pieces: [1, 1], ready: [0], pieceBytes: 1000, ...options });
}
const arriving = (...ids) => Object.fromEntries(ids.map(id => [id, 0.5]));

test("the piece that holds the start says how long its run waited for memory: 0.5 s, from its source's arrival at 0.5 s to its admission at 1 s", { todo: "AC-2" }, () => {
  // The soundtrack's live run (pieces of 1 s at 2x) holds 6 MB of the 10 MB and gives them back at 1 s.
  const forecast = forecastOf(scene([
    holdingPiece("video", { cost: 0.5, open: 0.5, pieceBytes: 5 * MB, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, runs: [producing(0, 2, 6 * MB)] })],
  { filmSeconds: 2, reserveSeconds: 1, arrivals: arriving("video"), resources: { memory: { allowedBytes: 10 * MB, heldBytes: 6 * MB } } }));
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.track, "video");
  near(forecast.holdingBy.atSeconds, 2.5, "admitted at 1 s, copied by 2 s, 1 s of work at 2x");
  near(forecast.holdingRun.memoryWaitSeconds, 0.5);
});

test("the piece that holds the start says it was made at the speed of the costs shared by the two running: 1x, intrinsic, 2 running", { todo: "AC-3" }, () => {
  const forecast = forecastOf(scene([
    holdingPiece("video", { cost: 0.5, input: copied({ rate: 1e12, stretchBytes: 1000 }) }),
    holdingPiece("audio", { cost: 0.5, input: copied({ rate: 1e12, stretchBytes: 1000 }) })],
  { reserveSeconds: 1, arrivals: arriving("video", "audio") }));
  assert.equal(forecast.holdingBy.kind, "production");
  near(forecast.holdingBy.atSeconds, 1.5, "both start at 0.5 s and make 1 s of work at 1x");
  assert.equal(forecast.holdingRun.processorModel, "intrinsic");
  near(forecast.holdingRun.processorSpeed, 1);
  assert.equal(forecast.holdingRun.runningOutputs, 2);
});

test("the piece that holds the start says it was made at the measured rate where the running set is its scope: 1x, effective, 1 running, not the 2x of its cost", { todo: "AC-3" }, () => {
  const forecast = forecastOf(scene([
    holdingPiece("video", { cost: 0.5, rate: 1, scope: ["video"], input: copied({ rate: 1e12, stretchBytes: 1000 }) })],
  { reserveSeconds: 1, arrivals: arriving("video") }));
  assert.equal(forecast.holdingBy.kind, "production");
  near(forecast.holdingBy.atSeconds, 1.5, "from 0.5 s, 1 s of work at the measured 1x");
  assert.equal(forecast.holdingRun.processorModel, "effective");
  near(forecast.holdingRun.processorSpeed, 1);
  assert.equal(forecast.holdingRun.runningOutputs, 1);
});

// AC-4
test("a soundtrack with no cost and no rate in scope names the processor's intrinsic cost and the track", { todo: "AC-4" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: null })]));
  assert.equal(forecast.reason, "processor-cost-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.resource, "processor");
  assert.equal(forecast.unavailableResource.term, "intrinsic-cost");
  assert.equal(forecast.unavailableResource.trackId, "audio");
});

test("a background run with no cost names it and its outputs", { todo: "AC-4" }, () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 })],
    { resources: { background: { outputs: ["other"], costSecondsPerSecond: null } } }));
  assert.equal(forecast.reason, "processor-cost-unavailable");
  assert.equal(forecast.unavailableResource.resource, "processor");
  assert.equal(forecast.unavailableResource.term, "background-cost");
  assert.deepEqual(forecast.unavailableResource.outputs, ["other"]);
});

test("two copies that overlap, one with no copy resource, name the missing identity", { todo: "AC-4" }, () => {
  const nameless = copied({ rate: 2 * MB });
  delete nameless.copyResource;
  const forecast = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) }),
    soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: nameless })]));
  assert.equal(forecast.reason, "copy-resource-unavailable");
  assert.equal(forecast.unavailableResource.term, "resource-identity");
});

test("a forecast input with no resource facts is unavailable, not a free machine", { todo: "AC-4" }, () => {
  const input = scene([picture({ cost: 0.5 })]);
  delete input.resources;
  const forecast = forecastOf(input);
  assert.equal(forecast.reason, "resource-facts-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.term, "resources");
});
