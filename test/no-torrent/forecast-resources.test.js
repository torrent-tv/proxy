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
 *
 * Memory is stated as `EncodeInputs`' ledger (design 4.2.3) with the real rule
 * (`realMemory`): the allowance is its `allowedBytes`; "N MB held by X" is one
 * whole reservation of hold X; a new `original-copy` run claims its own range
 * alone unless stated; a run stated as "header 0, deferred N MB" claims its
 * file's held common range (`COMMON`, charged 0) and its N MB media range, the
 * larger, read after the answer. A live run names its hold, a live packets run each
 * input it holds by piece and hold.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { predictPlaybackReadiness as predict } from "../../services/viewer/playback-readiness.js";
import { releasedDemandOf } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";
import { fixtureClaimOf, realMemory, sharedClaimOf, unboundedMemory } from "./support/memory-facts.js";
import { copySplitOver, unresolvedAdmission } from "./support/copy-layout.js";

const MB = 1_000_000;
const NOW = 10_000;
const COPY = "torrent-thread-reads";

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-3, `${message ?? ""} ${actual} against ${expected}`);

/**
 * What `admissionOf` says of an output whose runs copy the original: the claim of a stretch is its own range joined
 * with the container's `common` ranges (none unless stated), and its split is a real `EncodeInputs`' for those ranges.
 */
function copied({ rate, stretchBytes = 100 * MB, resource = COPY, prepared = [], pendingMemory = [], common = [] }) {
  return { ...packetRunFacts().input, path: "original-copy", copyBytesPerSecond: rate, stretchBytes, copyResource: resource,
    copySplitAt: SPLITS.get(JSON.stringify(common)), claimOf: sharedClaimOf(common), prepared, pendingMemory };
}

/**
 * The common range of a copied file that a "header 0, deferred N MB" run claims beside its media range: 1000 bytes far from the
 * pieces, already held by a part of the file (charged 0, read before the answer 0, design 4.2.3 item 1.2, `copySplitOf` on two
 * ranges), so the media range is the larger and is read after the answer. {@link memoryWithHeld} adds those bytes to the allowance,
 * so the held and free figures of a scenario are the stated ones.
 */
const COMMON = [[900 * MB, 900 * MB + 999]];

/** The real split for each set of common ranges the scenarios state. */
const SPLITS = new Map();
for (const common of [[], COMMON, [[0, 2 * MB - 1]]]) SPLITS.set(JSON.stringify(common), await copySplitOver(common));

/** The real rule over a ledger that also holds the common part of each of `files`, owned, its 1000 bytes added to the allowance. */
function memoryWithHeld(files, { allowedBytes, wholes = [], parts = [], ownedFiles = [] }) {
  return realMemory({ allowedBytes: allowedBytes + 1000 * files.length, wholes,
    parts: [...files.map(file => ({ file, first: COMMON[0][0], last: COMMON[0][1], common: true, loading: false, pins: [] })), ...parts],
    ownedFiles: [...files, ...ownedFiles] });
}

/** A live run over `start`..`end` seconds of film that has opened and copied; `hold` is its original input's, `heldInputs` a packets run's. */
const producing = (start, end, { hold = null, heldInputs = null } = {}) =>
  ({ start, end, state: "producing", openingRemainingSeconds: 0, copyRemainingSeconds: 0, hold, heldInputs });

/**
 * One track as the viewer states it: `pieces` seconds of film each, every piece
 * `pieceBytes` of its own source, held; the readings, their scope, the cost,
 * the runs and the input.
 */
function trackOf(id, { pieces = [2], pieceBytes = 1000, firstByte = 0, sourceId = `source-${id}`, cost = null, rate = 4, scope = null,
  open = 0, runs = [], input = packetRunFacts().input, ready = [], tailFrom = null } = {}) {
  let start = 0;
  const segments = pieces.map((seconds, index) => {
    const piece = { index, startSeconds: start, endSeconds: start + seconds,
      sourceInputs: [{ sourceId, ranges: [{ start: firstByte + index * pieceBytes, end: firstByte + (index + 1) * pieceBytes }] }] };
    start += seconds;
    return piece;
  });
  return { id, sourceIds: [sourceId], processedSeconds: 0, bitsPerMediaSecond: 8,
    ...(rate === null ? {} : { readings: [{ at: NOW - 1000, value: rate }, { at: NOW, value: rate }] }),
    readingScope: scope === null ? null : { outputs: scope },
    processor: { costSecondsPerSecond: cost },
    ...packetRunFacts({ openSeconds: open, runs, input: { ...input, claimOf: input.claimOf ?? fixtureClaimOf(input) } }),
    processingRanges: [], segments, ...(tailFrom === null ? {} : { tailSegments: segments.slice(tailFrom) }), readySegmentIndices: ready,
    segmentSizesBytes: new Map(ready.map(index => [index, 100])) };
}

/** The processor and memory facts the viewer gives: a penalty for each count of other jobs below `count`, 1 unless stated; no background; memory without bound. */
function resourcesOf(count, { by = {}, background = { outputs: [], costSecondsPerSecond: 0 }, capacityShare = 1,
  memory = unboundedMemory() } = {}) {
  return { processor: { capacityShare, capacityKnown: Number.isFinite(capacityShare), background,
    penalties: Array.from({ length: count }, (_, others) => ({ others, penalty: by[others]?.penalty ?? 1,
      measured: by[others]?.measured ?? false })) },
  memory };
}

/**
 * A forecast of the tracks named, picture first; the soundtrack is required when it is given.
 * `arrivals` is the second after the snapshot at which a track's source bytes arrive, by track id;
 * `pieceArrivals` the same for each piece of a track's source, by track id (0 is held now).
 */
function scene(tracks, { resources = {}, filmSeconds = null, lookaheadSeconds = 120, reserveSeconds = 0, arrivals = {}, pieceArrivals = {} } = {}) {
  const total = Math.max(...tracks.map(track => track.segments.at(-1).endSeconds));
  const input = {
    now: NOW, positionSeconds: 0, durationSeconds: filmSeconds ?? total, bufferedAheadSeconds: 0, bufferLimitSeconds: 600,
    reserveSeconds, lookaheadSeconds, requiredAudio: tracks.length === 2,
    sources: tracks.filter((track, place) => tracks.findIndex(other => other.sourceIds[0] === track.sourceIds[0]) === place).map(track => {
      const length = Math.max(...tracks.filter(other => other.sourceIds[0] === track.sourceIds[0])
        .map(other => other.segments.at(-1).sourceInputs[0].ranges[0].end));
      const arrival = arrivals[track.id] ?? 0;
      const pieces = pieceArrivals[track.id];
      const range = piece => piece.sourceInputs[0].ranges[0];
      if (pieces) {
        return { id: track.sourceIds[0], complete: false, fileOffset: 0, fileLength: length, pieceLength: length,
          residence: track.segments.filter((_, index) => !(pieces[index] > 0)).map(piece => ({ ...range(piece), location: "memory" })),
          downloadForecast: { measuredAt: NOW, ranges: track.segments.flatMap((piece, index) => pieces[index] > 0
            ? [{ ...range(piece), availableAt: NOW + pieces[index] * 1000 }] : []) } };
      }
      return { id: track.sourceIds[0], complete: false, fileOffset: 0, fileLength: length, pieceLength: length,
        residence: arrival > 0 ? [] : [{ start: 0, end: length, location: "memory" }],
        downloadForecast: { measuredAt: NOW, ranges: arrival > 0 ? [{ start: 0, end: length, availableAt: NOW + arrival * 1000 }] : [] } }; }),
    tracks,
    linkReadings: [{ at: NOW - 1000, value: 1e30 }, { at: NOW, value: 1e30 }],
    resources: resourcesOf(resources.count ?? tracks.length + (resources.background?.outputs.length ?? 0), resources) };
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
test("picture and soundtrack encoding at once share the machine: 2 s of work each at costs 0.5 and 0.5 end at 2 s", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })]));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2);
  near(forecast.resourceAllocation.maxMachineShare, 1, "the two never use more than the machine");
});

test("a measured penalty for one other job stretches both: 2.5 s, and the forecast says the penalty was measured", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })],
    { resources: { by: { 1: { penalty: 1.25, measured: true } } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 2.5);
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2.5);
  assert.equal(forecast.penaltyMeasured, true);
  assert.equal(forecast.capacityShare, 1);
  assert.equal(forecast.capacityKnown, true);
});

test("a penalty nobody measured is said so", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: 0.5 })],
    { resources: { by: { 1: { penalty: 1, measured: false } } } }));
  assert.equal(forecast.penaltyMeasured, false);
});

test("a background encoder of another output takes its share: the picture's 2 s of work end at 2 s, not at 1 s", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 })],
    { resources: { background: { outputs: ["other"], costSecondsPerSecond: 0.5 } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 2, "1 / (0.5 + 0.5) = 1x");
});

test("a picture encoding while the soundtrack copies keeps the whole machine: 1 s, and the soundtrack starts at 2 s and ends at 2.5 s", () => {
  const video = picture({ cost: 0.5, runs: [producing(0, 2)] });
  const audio = soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5,
    input: copied({ rate: MB }) });
  const forecast = forecastOf(scene([video, audio], { filmSeconds: 2 }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 1);
  assert.deepEqual(timesOf(forecast, "audio").map(value => Math.round(value * 1000) / 1000), [2, 2.5]);
});

test("two new runs that copy on the one copy service share it: 2 MB each at 2 MB/s end at 2 s and the pieces at 3 s", () => {
  const forecast = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) }),
    soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) })]));
  near(stageOf(forecast, "video").productionStartSeconds, 2, "the copy ends");
  near(stageOf(forecast, "audio").productionStartSeconds, 2);
  near(stageOf(forecast, "video").productionCompleteSeconds, 3, "then 1 s of work at 1x");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 3);
});

test("two new runs that copy on two copy resources do not share: copies end at 1 s and the pieces at 2 s", () => {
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

test("the tails of picture and soundtrack, 10 s of work each at costs 0.5 and 0.5, share the processor and end at 10 s", () => {
  const sources = scene([tailOf("video", 0.5), tailOf("audio", 0.5)], { lookaheadSeconds: 1, reserveSeconds: 100 });
  for (const source of sources.sources) source.complete = true;
  const forecast = forecastOf(sources);
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, 10, "10 s of work each at 1 / (0.5 + 0.5) = 1x");
});

// AC-2
test("the soundtrack ends first and the picture takes the machine from then: 3 s and 1 s of work end at 2 s and 1 s", () => {
  const forecast = forecastOf(scene([picture({ pieces: [3], cost: 0.5 }), soundtrack({ pieces: [1], cost: 0.5 })]));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
});

/**
 * The soundtrack's live run (hold `run:audio`, an original input) holds 6 MB over its pieces 0 and 1 (1 s of work
 * each); the picture's new run needs 5 MB and copies it at 5 MB/s while it opens for 0.5 s; the allowance is 10 MB.
 * Rule: a release frees what the ledger says the hold frees, here its whole reservation of 6 MB (design 4.2.3, item 1.3).
 */
async function memoryScene({ audio = {}, held = 6 * MB, allowed = 10 * MB } = {}) {
  return scene([
    picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, input: copied({ rate: MB }), runs: [producing(0, 2, { hold: "run:audio" })], ...audio })],
  { filmSeconds: 2, resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: allowed, wholes: [{ hold: "run:audio", bytes: held }] }) } });
}

test("a run waits for memory that the soundtrack's run releases when its last piece is made: admitted at 1 s, made at 2.5 s", async () => {
  const forecast = forecastOf(await memoryScene());
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 0.5, "the soundtrack's first piece: 1 s of work at 2x");
  const video = stageOf(forecast, "video");
  near(video.runAdmissionSeconds, 1, "the 6 MB of `run:audio` come back when the soundtrack's second piece is made at 1 s: 4 + 6 = 10 MB of room");
  near(video.productionStartSeconds, 2, "the common range is held (charged 0, read 0 s before the answer); the 5 MB media range is read after it, from 1 s at 5 MB/s, beside the opening of 0.5 s");
  near(video.productionCompleteSeconds, 2.5, "1 s of work at 2x");
});

test("a packets run holds the input of the piece it writes and of the piece after it: 8 MB until 0.5 s, so the soundtrack's 3 MB are admitted at 1 s, not at 0 s", async () => {
  // Pieces of 4 MB and 1 s of work at 2x (0.5 s each): inputs `in0` and `in1` are held from 0 s; piece 1 starts at 0.5 s, `in0` is given
  // back in that instant and `in2` taken (one exchange), so `in1` and `in2` are held (8 MB, 2 MB of 10 free); at 1 s piece 1 is made, `in1`
  // is given back and piece 2's `in2` is held alone (4 MB, 6 free), which holds the soundtrack's 3 MB. The 8 MB held at the snapshot are
  // all the picture run's inputs of pieces 0 and 1: the holds `in0` and `in1`.
  const forecast = forecastOf(scene([
    picture({ pieces: [1, 1, 1], pieceBytes: 4 * MB, cost: 0.5, runs: [producing(0, 3, { heldInputs: [{ piece: 0, hold: "in0" }, { piece: 1, hold: "in1" }] })] }),
    soundtrack({ pieces: [1], pieceBytes: 3 * MB, cost: 0.5, input: copied({ rate: 3 * MB, stretchBytes: 3 * MB, common: COMMON }) })],
  { filmSeconds: 3, resources: { memory: await memoryWithHeld(["source-audio"], { allowedBytes: 10 * MB,
    wholes: [{ hold: "in0", bytes: 4 * MB }, { hold: "in1", bytes: 4 * MB }] }) } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "audio").runAdmissionSeconds, 1, "a hold of one piece (4 MB, 6 free) would admit it at 0 s");
});

test("an input ahead that does not fit when its piece before starts is taken when due, by the same run with no opening: piece 1 is made from 0.5 s to 2.5 s", async () => {
  // Allowance 10 MB, 5 MB held by `other` and the picture run's input of piece 0 (`in0`, 4 MB): 1 MB free, so piece 1's input
  // (4 MB) waits. Piece 0 (1 s of film, 0.5 s of work) is made at 0.5 s, `in0` is released (5 MB free) and piece 1's input is
  // taken then; piece 1 (4 s of film, 2 s of work) ends at 2.5 s, 1.5 s after the 1 s of media before it.
  const forecast = forecastOf(scene([picture({ pieces: [1, 4], pieceBytes: 4 * MB, cost: 0.5, open: 0.5,
    runs: [producing(0, 5, { heldInputs: [{ piece: 0, hold: "in0" }] })] })],
  { resources: { memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "other", bytes: 5 * MB }, { hold: "in0", bytes: 4 * MB }] }) } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 2.5);
  near(forecast.delaySeconds, 1.5, "a new run with its opening of 0.5 s would end piece 1 at 3 s and give 2 s");
});

test("a stretch the soundtrack holds as a prepared input releases its memory after its last piece, as a live run does", async () => {
  const prepared = [{ start: 0, end: 2, copyRemainingSeconds: 0, hold: "run:audio" }];
  const forecast = forecastOf(await memoryScene({ audio: { runs: [], input: { ...copied({ rate: MB }), prepared } } }));
  const video = stageOf(forecast, "video");
  near(video.runAdmissionSeconds, 1);
  near(video.productionCompleteSeconds, 2.5);
});

test("memory only an output outside the forecast holds is never released by the schedule: named, with the track", async () => {
  const forecast = forecastOf(scene([picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) })],
  { resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 10 * MB, wholes: [{ hold: "other", bytes: 6 * MB }] }) } }));
  assert.equal(forecast.reason, "encoder-memory-release-unknown");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.resource, "memory");
  assert.equal(forecast.unavailableResource.term, "release");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

test("a live run that names no hold, and a live packets run that names no inputs, keep what they hold in the ledger for good: named, with the track", async () => {
  // Design 4.2.3, item 5: a hold the schedule cannot name is never released by it, so an admission only its release could give is unknown.
  const held = await memoryWithHeld(["source-video"], { allowedBytes: 10 * MB, wholes: [{ hold: "run:audio", bytes: 6 * MB }] });
  const unnamed = forecastOf(await memoryScene({ audio: { runs: [producing(0, 2, { hold: null })] } }));
  assert.equal(unnamed.reason, "encoder-memory-release-unknown");
  const packets = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, runs: [producing(0, 2, { heldInputs: null })] })],
  { filmSeconds: 2, resources: { memory: held } }));
  assert.equal(packets.reason, "encoder-memory-release-unknown");
  assert.equal(packets.unavailableResource.term, "release");
});

test("a room that holds the first piece exactly admits it at once, and one byte less does not", async () => {
  const only = async held => forecastOf(scene([picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5,
    input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) })],
  { resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 10 * MB, wholes: [{ hold: "other", bytes: held }] }) } }));
  const fits = await only(5 * MB);
  assert.equal(fits.reason, "minimum-safe-delay");
  near(stageOf(fits, "video").runAdmissionSeconds, 0);
  assert.equal((await only(5 * MB + 1)).reason, "encoder-memory-release-unknown");
});

test("a run's stretch is the pieces that fit the room: 4 MB hold one 3 MB piece, the second piece's run is admitted when the first's is released", async () => {
  // The first run's claim of pieces 0 and 1 is 6 MB against 4: it takes piece 0 (3 MB) and its part [0, 3 MB) is pinned by it;
  // at its release (1.5 s) the part is discarded (no common range, no owner needed), 3 MB come back, and piece 1's run is admitted.
  const forecast = forecastOf(scene([picture({ pieces: [1, 1], pieceBytes: 3 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 3 * MB, common: COMMON }) })],
  { resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 4 * MB }) } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 1.5, "piece 0: copy 1 s beside the 0.5 s open, then 1 s of work at 2x");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 3, "piece 1: admitted at 1.5 s, copied by 2.5 s, made at 3 s");
  near(forecast.delaySeconds, 2, "3 s with 1 s of media before it");
});

test("a request refused for memory with a stated minimum is scheduled as a new run once the room holds the minimum", async () => {
  const pending = [{ start: 0, end: 1, minimumBytes: 3 * MB }];
  const picturePending = () => picture({ pieces: [1], pieceBytes: 3 * MB, cost: 0.5, open: 0.5,
    input: copied({ rate: 3 * MB, pendingMemory: pending, common: COMMON }) });
  const fitted = forecastOf(scene([picturePending()],
    { resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 5 * MB, wholes: [{ hold: "other", bytes: 2 * MB }] }) } }));
  assert.equal(fitted.reason, "minimum-safe-delay");
  near(stageOf(fitted, "video").runAdmissionSeconds, 0);
  near(fitted.delaySeconds, 1.5, "copy 1 s beside the 0.5 s open, then 1 s of work at 2x");
  const refused = forecastOf(scene([picturePending()],
    { resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 4 * MB, wholes: [{ hold: "other", bytes: 2 * MB }] }) } }));
  assert.equal(refused.reason, "encoder-memory-release-unknown", "2 MB of room hold less than the 3 MB the request needs at least");
});

// The ledger's rule decides what an admission is charged and what a release frees (design 4.2.3); the forecast adds no byte.
test("a second run on a file whose header is held is charged only its own 7 MB: admitted at 0 s, copy done at 1 s, piece made at 1.5 s", async () => {
  // Allowance 10 MB; file f's common range [0, 2 MB) is held, pinned by no hold, f owned by `video`. The run reads that common range
  // and its own range [3 MB, 10 MB) (7 MB). Rule: a range a part already holds is not charged again (fact 3): charged 7 MB, room 10 - 2 = 8 MB.
  // The common range is held, so nothing is copied before the answer; the 7 MB are copied while the run opens (0 s): 7 MB at 7 MB/s = 1 s;
  // 1 s of work at cost 0.5 alone is 0.5 s: 1.5 s. Charging the 2 MB again would need 9 MB against 8 and wait for a release that never comes.
  const forecast = forecastOf(scene([picture({ pieces: [1], pieceBytes: 7 * MB, firstByte: 3 * MB, sourceId: "f", cost: 0.5,
    input: copied({ rate: 7 * MB, common: [[0, 2 * MB - 1]] }) })],
  { resources: { memory: await realMemory({ allowedBytes: 10 * MB, ownedFiles: ["f"],
    parts: [{ file: "f", first: 0, last: 2 * MB - 1, common: true, loading: false, pins: [] }] }) } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  const video = stageOf(forecast, "video");
  near(video.runAdmissionSeconds, 0);
  near(video.productionStartSeconds, 1, "7 MB at 7 MB/s, none before the answer");
  near(video.productionCompleteSeconds, 1.5);
});

test("a file two outputs own frees only the range no other hold pins: the picture's run is admitted at 2 s, not at 1 s", async () => {
  // Allowance 10 MB; picture and soundtrack read file f, owned by both. The ledger holds f's common range [0, 2 MB) and its range S
  // [2 MB, 6 MB), each pinned by `L1` (the picture's live run) and `L2` (the soundtrack's): 6 MB held, 4 MB of room.
  // Picture piece 0 (1 s of work) and soundtrack piece 0 (3 s), costs 0.5 and 0.5, share the processor at 1x: the picture's piece is made at 1 s.
  // Releasing `L1` frees 0 (both ranges are still pinned by `L2`). The picture's piece 1 begins a new run over the common range and its
  // own [8 MB, 15 MB) (7 MB): it asks at 1 s, charged 7 MB (the common range is held) against 4 MB: it waits. The soundtrack's remaining
  // 2 s run alone at 2x: made at 2 s; releasing `L2` frees S (4 MB) and keeps the common range (f is owned): room 8 MB, so the run is
  // admitted at 2 s. Its copy of 7 MB at 7 MB/s takes 1 s (3 s), its 1 s of work alone at 2x 0.5 s: made at 3.5 s.
  // A release of each run's whole 6 MB input would admit it at 1 s.
  const common = [[0, 2 * MB - 1]];
  const forecast = forecastOf(scene([
    picture({ pieces: [1, 1], pieceBytes: 7 * MB, firstByte: 8 * MB - 7 * MB, sourceId: "f", cost: 0.5,
      input: copied({ rate: 7 * MB, common }), runs: [producing(0, 1, { hold: "L1" })] }),
    soundtrack({ pieces: [3], sourceId: "f", cost: 0.5, input: copied({ rate: 7 * MB, common }), runs: [producing(0, 3, { hold: "L2" })] })],
  { filmSeconds: 3, resources: { memory: await realMemory({ allowedBytes: 10 * MB, ownedFiles: ["f"], parts: [
    { file: "f", first: 0, last: 2 * MB - 1, common: true, loading: false, pins: ["L1", "L2"] },
    { file: "f", first: 2 * MB, last: 6 * MB - 1, common: false, loading: false, pins: ["L1", "L2"] }] }) } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2);
  // The first required stage is piece 0, made by `L1` at 1 s; piece 1 is the new run's and holds the start.
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 3.5, "piece 1: asked at 1 s, admitted at 2 s when `L2` frees S, copied by 3 s, made at 3.5 s; admitted at 1 s it would be made at 2.5 s");
});

test("a prepared packets input is given back with its piece, not at the chain's end: the soundtrack is admitted at 0.5 s and made at 2 s, the picture's piece 1 at 3.5 s", async () => {
  // Allowance 10 MB; the picture's prepared input for piece 0 (`p0`, 4 MB, no copy left) is held. Piece 0 is made at 0.5 s (1 s of work at
  // 2x: the soundtrack waits for memory, so the picture is alone) and `p0` is released then (rule: a packets input comes back with its
  // piece): room 10 MB, so the soundtrack's 7 MB claim is admitted at 0.5 s. Its copy of 7 MB at 7 MB/s ends at 1.5 s (opening 0 s),
  // its 1 s of work alone at 2x at 2 s. Piece 1's source arrives at 3 s: its input is taken then and the piece is made at 3.5 s.
  // Held to the chain's end, `p0` would admit the soundtrack at 3.5 s.
  const forecast = forecastOf(scene([
    picture({ pieces: [1, 1], pieceBytes: 4 * MB, cost: 0.5,
      input: { ...packetRunFacts().input, prepared: [{ start: 0, end: Number.POSITIVE_INFINITY, copyRemainingSeconds: 0, hold: "p0" }] } }),
    soundtrack({ pieces: [1], pieceBytes: 7 * MB, cost: 0.5, input: copied({ rate: 7 * MB, stretchBytes: 7 * MB, common: COMMON }) })],
  { filmSeconds: 2, pieceArrivals: { video: [0, 3] },
    resources: { memory: await memoryWithHeld(["source-audio"], { allowedBytes: 10 * MB, wholes: [{ hold: "p0", bytes: 4 * MB }] }) } }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  // The first required stage is piece 0, made at 0.5 s; piece 1 holds the start.
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 3.5, "piece 1: its source arrives at 3 s, made at 3.5 s");
  const audio = stageOf(forecast, "audio");
  near(audio.runAdmissionSeconds, 0.5);
  near(audio.productionCompleteSeconds, 2);
});

// A claim that cannot be stated is named, never taken for 0 (design 4.2.3, item 5).
test("a claim the input cannot state is named with its term: a packets input not resolved yet", () => {
  const unresolved = { ...packetRunFacts().input, claimOf: unresolvedAdmission().claimOf };
  const forecast = forecastOf(scene([picture({ pieces: [1], cost: 0.5, input: unresolved })]));
  assert.equal(forecast.reason, "encoder-memory-charge-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.resource, "memory");
  assert.equal(forecast.unavailableResource.term, "input-path");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

test("a copied original whose sources state no common ranges names that term for its claim", () => {
  const forecast = forecastOf(scene([picture({ pieces: [1], cost: 0.5,
    input: { ...copied({ rate: MB }), claimOf: () => ({ unavailable: "common-ranges" }) } })]));
  assert.equal(forecast.reason, "encoder-memory-charge-unavailable");
  assert.equal(forecast.unavailableResource.term, "common-ranges");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

test("no memory facts name the capacity even after a live run's hold ends: unknown memory stays unknown", () => {
  // The soundtrack's live run is released at 1 s; the picture's run asks after it. A room nobody states does not become a number.
  const input = scene([
    picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, input: copied({ rate: MB }), runs: [producing(0, 2, { hold: "run:audio" })] })],
  { filmSeconds: 2 });
  const forecast = forecastOf({ ...input, resources: { ...input.resources, memory: null } });
  assert.equal(forecast.reason, "encoder-memory-unavailable");
  assert.equal(forecast.unavailableResource.term, "capacity");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

// AC-3
const TOGETHER = { by: { 1: { penalty: 1.25, measured: true } } };

/** The picture's 2.56 s of work and the soundtrack's 1.28 s, both read at 1.28x in the scope given. */
function measuredScene({ scope, rate = 1.28, ...resources }) {
  return scene([picture({ pieces: [2.56], cost: 0.5, rate, scope }), soundtrack({ pieces: [1.28], cost: 0.125, rate, scope })],
    { resources: { ...TOGETHER, ...resources } });
}

test("a rate measured with both running is used unchanged, and for the picture once it runs alone: 1 s and 2 s", () => {
  const forecast = forecastOf(measuredScene({ scope: ["audio", "video"] }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1, "1.28 s at 1.28x: no second penalty on a measured rate");
  near(stageOf(forecast, "video").productionCompleteSeconds, 2, "2.56 s at 1.28x: the reading beside the soundtrack covers the picture alone");
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 2);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 0);
});

/**
 * The picture measured alone at 2x, 3.28 s of it, and 1.28 s of soundtrack whose source arrives at 1 s, by when the
 * picture has made 2 s: from then on the two run together, which no reading covers.
 */
function lateSoundScene({ scope = ["video"], ...resources } = {}) {
  return scene([picture({ pieces: [3.28], cost: 0.5, rate: 2, scope }), soundtrack({ pieces: [1.28], cost: 0.125, rate: 2, scope })],
    { resources: { ...TOGETHER, ...resources }, arrivals: { audio: 1 } });
}

test("a rate measured with the picture alone serves it until the soundtrack starts, then costs take over: 2 s and 2 s", () => {
  const forecast = forecastOf(lateSoundScene());
  near(stageOf(forecast, "video").productionCompleteSeconds, 2, "2 s of work at 2x, then 1.28 s at 1 / (1.25 x 0.625) = 1.28x");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2);
  near(forecast.resourceAllocation.effectiveSeconds, 1);
  near(forecast.resourceAllocation.intrinsicSeconds, 1);
});

test("the order a scope is stated in does not matter", () => {
  const forecast = forecastOf(measuredScene({ scope: ["video", "audio"] }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 2);
});

test("a rate measured with the picture alone is not used while the soundtrack runs too, and is used once the picture runs alone: 1 s and 1.4267 s", () => {
  const forecast = forecastOf(measuredScene({ scope: ["video"], rate: 3 }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1, "1 / (1.25 x (0.5 + 0.125)) = 1.28x, not 3x");
  near(stageOf(forecast, "video").productionCompleteSeconds, 1 + 1.28 / 3, "1.28 s done at 1 s; alone, the measured set, the other 1.28 s run at 3x");
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 1);
  assert.equal(forecast.resourceAllocation.effectiveIntervals, 1);
});

test("a rate measured beside a background run and the soundtrack serves the picture after the soundtrack ends: 1 s and 2 s", () => {
  const forecast = forecastOf(measuredScene({ scope: ["audio", "other", "video"],
    background: { outputs: ["other"], costSecondsPerSecond: 0.1 },
    by: { 1: { penalty: 1.25, measured: true }, 2: { penalty: 1.5, measured: true } } }));
  near(stageOf(forecast, "audio").productionCompleteSeconds, 1);
  near(stageOf(forecast, "video").productionCompleteSeconds, 2, "2.56 s at 1.28x");
});

test("a rate measured beside a background run is not used once the soundtrack starts too: both end at 2.392 s", () => {
  const forecast = forecastOf(lateSoundScene({ scope: ["other", "video"],
    background: { outputs: ["other"], costSecondsPerSecond: 0.1 },
    by: { 1: { penalty: 1.25, measured: true }, 2: { penalty: 1.5, measured: true } } }));
  near(stageOf(forecast, "video").productionCompleteSeconds, 2.392, "2 s by 1 s, then 1.28 s at 1 / (1.5 x (0.5 + 0.125 + 0.1))");
  near(stageOf(forecast, "audio").productionCompleteSeconds, 2.392);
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

test("the piece that holds the start says how long its run waited for memory: 0.5 s, from its source's arrival at 0.5 s to its admission at 1 s", async () => {
  // The soundtrack's live run (hold `run:audio`, pieces of 1 s at 2x) holds 6 MB of the 10 MB and gives them back at 1 s.
  const forecast = forecastOf(scene([
    holdingPiece("video", { cost: 0.5, open: 0.5, pieceBytes: 5 * MB, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) }),
    soundtrack({ pieces: [1, 1], cost: 0.5, input: copied({ rate: MB }), runs: [producing(0, 2, { hold: "run:audio" })] })],
  { filmSeconds: 2, reserveSeconds: 1, arrivals: arriving("video"),
    resources: { memory: await memoryWithHeld(["source-video"], { allowedBytes: 10 * MB, wholes: [{ hold: "run:audio", bytes: 6 * MB }] }) } }));
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.track, "video");
  near(forecast.holdingBy.atSeconds, 2.5, "admitted at 1 s, copied by 2 s, 1 s of work at 2x");
  near(forecast.holdingRun.memoryWaitSeconds, 0.5);
});

test("the piece that holds the start says it was made at the speed of the costs shared by the two running: 1x, intrinsic, 2 running", () => {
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

test("the piece that holds the start says it was made at the measured rate where the running set is its scope: 1x, effective, 1 running, not the 2x of its cost", () => {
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
test("a soundtrack with no cost and no rate in scope names the processor's intrinsic cost and the track", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 }), soundtrack({ cost: null })]));
  assert.equal(forecast.reason, "processor-cost-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.resource, "processor");
  assert.equal(forecast.unavailableResource.term, "intrinsic-cost");
  assert.equal(forecast.unavailableResource.trackId, "audio");
});

test("a background run with no cost names it and its outputs", () => {
  const forecast = forecastOf(scene([picture({ cost: 0.5 })],
    { resources: { background: { outputs: ["other"], costSecondsPerSecond: null } } }));
  assert.equal(forecast.reason, "processor-cost-unavailable");
  assert.equal(forecast.unavailableResource.resource, "processor");
  assert.equal(forecast.unavailableResource.term, "background-cost");
  assert.deepEqual(forecast.unavailableResource.outputs, ["other"]);
});

test("two copies that overlap, one with no copy resource, name the missing identity", () => {
  const nameless = copied({ rate: 2 * MB });
  delete nameless.copyResource;
  const forecast = forecastOf(scene([
    picture({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: copied({ rate: 2 * MB }) }),
    soundtrack({ pieces: [1], pieceBytes: 2 * MB, cost: 0.5, input: nameless })]));
  assert.equal(forecast.reason, "copy-resource-unavailable");
  assert.equal(forecast.unavailableResource.term, "resource-identity");
});

test("a forecast input with no resource facts is unavailable, not a free machine", () => {
  const input = scene([picture({ cost: 0.5 })]);
  delete input.resources;
  const forecast = forecastOf(input);
  assert.equal(forecast.reason, "resource-facts-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableResource.term, "resources");
});

// Round 3: a live run is its track's work, tail holds are named, an unknown share of the machine is named
// (design 4.4.4, 4.7.8, 4.7.9, 4.11). Every figure is hand-calculated from the rule named with it.

// AC-1, AC-2: design 4.7.8 items 1-2 and 4.6 item 1. Two live runs of the picture are two chains of its output, both started at the snapshot.
const RUNS_ALIVE = { count: 3, by: { 1: { penalty: 1.25, measured: true } } };

test("two runs of one output alive both produce from 0 s: 1 s and 2 s of work at 0.8x then alone at 2x end at 1.25 s and 1.75 s, not 1.25 s and 3.75 s", () => {
  // Rule 4.6 item 1: speed = 1 / (p x (Σc + B)) with the chains active. Run A (piece 0) and run B (piece 1) are active from 0 s, cost 0.5 each, penalty
  // 1.25 for one other job, no background: 1 / (1.25 x 1) = 0.8x. A's 1 s of work ends at 1 / 0.8 = 1.25 s, with 2 running. B has done 1.25 x 0.8 = 1 s of
  // its 2 s; alone its cost is 0.5: 1 s at 1 / 0.5 = 2x is 0.5 s, so B ends at 1.75 s, with 1 running. The start waits for
  // piece 0: 1.25 - 0 = 1.25 s; piece 1 gives 1.75 - 1 = 0.75 s.
  const forecast = forecastOf(scene([picture({ pieces: [1, 2], cost: 0.5, runs: [producing(0, 1), producing(1, 3)] })], { resources: RUNS_ALIVE }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(forecast.delaySeconds, 1.25, "round 2 made piece 1 after piece 0, on one chain with the second run as background: 0.5 s here, 3.75 - 1 s there");
  assert.equal(forecast.holdingBy.segment, 0);
  near(forecast.holdingBy.atSeconds, 1.25);
  assert.equal(forecast.resourceAllocation.intrinsicIntervals, 2);
  near(forecast.resourceAllocation.intrinsicSeconds, 1.75, "the processor served the picture until piece 1 was made");
});

// AC-1: design 4.4.4 and 4.7.8 item 4 (L6). A live run that makes only tail pieces is part of its track's one tail processing stage.
test("a handoff of the picture does not hold the soundtrack's tail: no background, both tails of 10 s at 1x finish at 10 s, before 12 - 1 = 11 s", () => {
  // Rule 4.6 item 1: both tails are active from 0 s, cost 0.1 and 0.5, share 0.75, penalty 1.25 for one other: 0.75 / (1.25 x 0.6) = 1x. The picture's tail
  // is two live runs (A over pieces 2 and 3, B from piece 4): they make tail pieces only, so they are no chains (4.7.8 item 4) and the tail is one stage of
  // 10 s. The soundtrack's tail is one run. Both end at 10 s; the film ends 12 s after the position, the reserve is 1 s: 10 - (12 - 1) < 0, no hold.
  // With the picture's run A counted as background through the schedule (round 2), 0.75 / (1.5 x 0.7) = 0.7143x: 14 s, a hold of 3 s.
  const tail = (id, cost, runs) => trackOf(id, { pieces: Array(12).fill(1), cost, ready: [0, 1], tailFrom: 2, runs });
  const forecast = forecastOf(scene([tail("video", 0.1, [producing(2, 4), producing(4, 12)]), tail("audio", 0.5, [producing(2, 12)])],
    { lookaheadSeconds: 2, reserveSeconds: 1, resources: { capacityShare: 0.75, count: 3,
      by: { 1: { penalty: 1.25, measured: true }, 2: { penalty: 1.5, measured: true } } } }));
  near(forecast.delaySeconds, 0, "no tail holds the start");
  assert.notEqual(forecast.holdingBy?.kind, "production");
});

// AC-L: design 4.7.9. The tail's first piece not made is named, with the tail's processing stage, never a window piece's run.
function tailHoldScene({ mapped = true } = {}) {
  // The window is pieces 0 and 1 (look-ahead 2 s), made. The picture's tail is made. The soundtrack's tail is pieces 2 to 13 of 1 s, none made, one live run
  // from piece 2 (opening 0, copy 0, nothing processed), cost 0.5, share 0.25; the film ends 14 s after the position, the reserve is 1 s, sources held.
  // No tail piece mapped is a track that lists none (`tailSegments: []`): a track that states no list has its pieces beyond the window taken as the tail's.
  const tailFrom = mapped ? 2 : 14;
  return scene([
    trackOf("video", { pieces: Array(14).fill(1), cost: 0.5, ready: Array.from({ length: 14 }, (_, index) => index), tailFrom }),
    trackOf("audio", { pieces: Array(14).fill(1), cost: 0.5, ready: [0, 1], tailFrom, runs: [producing(2, 14)] })],
  { lookaheadSeconds: 2, reserveSeconds: 1, resources: { capacityShare: 0.25 } });
}

test("a tail hold names the tail: the soundtrack's, from its first piece not made (#2), with the tail's stage and no window piece's run", () => {
  // Rule 4.6 item 1: one chain active, 0.25 / (1 x 0.5) = 0.5x on 14 - 2 = 12 s of work: from 0 s to 24 s. Delay: 24 - max(0, 14 - 1) = 11 s.
  const forecast = forecastOf(tailHoldScene());
  near(forecast.delaySeconds, 11);
  const { atSeconds, aheadSeconds, ...named } = forecast.holdingBy;
  assert.deepEqual(named, { kind: "production", stage: "tail", track: "audio", segment: 2, requiresSource: false });
  near(atSeconds, 24);
  near(aheadSeconds, 14);
  const { work, productionStart, finishedAt, processorSpeed, ...tail } = forecast.holdingTail;
  assert.deepEqual(tail, { processorModel: "intrinsic", runningOutputs: 1, background: [], openings: 0, openingSeconds: 0 });
  near(work, 12);
  near(productionStart, 0);
  near(finishedAt, 24);
  near(processorSpeed, 0.5);
  assert.equal(forecast.holdingRun, undefined, "a tail hold is no run of a window piece");
});

test("a tail hold with no tail piece mapped has no segment", () => {
  // The sources are complete (held whole): no address of a tail piece is needed, and the forecast still has the tail's work and its processing.
  const input = tailHoldScene({ mapped: false });
  for (const source of input.sources) source.complete = true;
  const forecast = forecastOf(input);
  assert.equal(forecast.holdingBy.stage, "tail");
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.segment, null);
  assert.equal(forecast.holdingRun, undefined);
});

test("a hold by a piece of the window says it is the window's, with its run and no tail", () => {
  // The same film with the soundtrack's piece 1 not made and its run producing it (look-ahead 2 s: the window's last piece); the tail is made. Its source
  // arrives at 0.5 s, so the viewer's reserve (1 s) is charged against its production, which then holds the start (a tie with the delivery keeps the delivery).
  // The run starts at 0.5 s: 1 s of work at 0.25 / 0.5 = 0.5x, made at 2.5 s; 1 s of media before it, the reserve 1 s: 2.5 - (1 - 1) = 2.5 s.
  const forecast = forecastOf(scene([
    trackOf("video", { pieces: Array(14).fill(1), cost: 0.5, ready: Array.from({ length: 14 }, (_, index) => index), tailFrom: 2 }),
    trackOf("audio", { pieces: Array(14).fill(1), cost: 0.5, ready: [0, ...Array.from({ length: 12 }, (_, index) => index + 2)], tailFrom: 2, runs: [producing(1, 2)] })],
  { lookaheadSeconds: 2, reserveSeconds: 1, arrivals: { audio: 0.5 }, resources: { capacityShare: 0.25 } }));
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.stage, "window");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 2.5);
  assert.equal(forecast.holdingTail, undefined);
  assert.equal(forecast.holdingRun.processorModel, "intrinsic");
});

// AC-L: design 4.6 item 6. Seconds of the schedule by the model that served the processor.
test("the processor's seconds are told by model: 2 s effective, none intrinsic", () => {
  // The figures of "a rate measured with both running is used unchanged": 1.28 s of work each at the measured 1.28x take 1 s; the picture's other
  // 1.28 s alone take 1 s at the same rate, which its reading covers.
  const forecast = forecastOf(measuredScene({ scope: ["audio", "video"] }));
  near(forecast.resourceAllocation.effectiveSeconds, 2);
  near(forecast.resourceAllocation.intrinsicSeconds, 0);
});

// AC-4: design 4.11. A capacity that is not known is not a whole machine.
test("an unknown share of the machine is named for a piece the cost has to price: the picture's, with its track and piece", () => {
  const forecast = forecastOf(scene([picture({ pieces: [2], cost: 0.5 })], { resources: { capacityShare: null } }));
  assert.equal(forecast.reason, "processor-allocation-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.capacityShare ?? null, null);
  assert.equal(forecast.capacityKnown ?? false, false);
  assert.deepEqual(forecast.unavailableResource, { resource: "processor", term: "capacity", trackId: "video", segmentIndex: 0 });
});

test("an unknown share of the machine does not stop a forecast whose every processing interval is covered by a reading: 1 s and 2 s",
  () => {
  // A covered interval needs no capacity: the picture's alone-again interval too. Both of 1.28 s end together at 1 s when both are measured together.
  const together = forecastOf(scene([picture({ pieces: [1.28], cost: 0.5, rate: 1.28, scope: ["audio", "video"] }),
    soundtrack({ pieces: [1.28], cost: 0.125, rate: 1.28, scope: ["audio", "video"] })], { resources: { ...TOGETHER, capacityShare: null } }));
  assert.equal(together.reason, "minimum-safe-delay");
  near(stageOf(together, "audio").productionCompleteSeconds, 1);
  near(stageOf(together, "video").productionCompleteSeconds, 1);
  assert.equal(together.capacityShare, null);
  assert.equal(together.resourceAllocation.intrinsicIntervals, 0);
  const aloneAgain = forecastOf(measuredScene({ scope: ["audio", "video"], capacityShare: null }));
  assert.equal(aloneAgain.reason, "minimum-safe-delay");
  near(stageOf(aloneAgain, "video").productionCompleteSeconds, 2);
});

test("an unknown share of the machine is named for an interval no reading covers, after one that is covered", () => {
  const forecast = forecastOf(lateSoundScene({ capacityShare: null }));
  assert.equal(forecast.reason, "processor-allocation-unavailable");
  assert.equal(forecast.unavailableResource.term, "capacity");
  assert.equal(forecast.unavailableResource.trackId, "video");
});

// AC-1, AC-2: design 4.7.8, boundaries. The soundtrack's memory is the observable: the picture's run waits for the room its runs give back.
async function runsMemory({ runs, filmSeconds, audioPieces, lookaheadSeconds = 120, held }) {
  return scene([
    picture({ pieces: [1], pieceBytes: 5 * MB, cost: 0.5, open: 0.5, input: copied({ rate: 5 * MB, stretchBytes: 5 * MB, common: COMMON }) }),
    soundtrack({ pieces: audioPieces, cost: 0.5, input: copied({ rate: MB }), runs })],
  { filmSeconds, lookaheadSeconds, resources: { count: 4,
    memory: await memoryWithHeld(["source-video"], { allowedBytes: 10 * MB, wholes: held }) } });
}

test("a live run ending inside the window gives its hold back after its own last piece: two runs of the soundtrack's pieces end together at 1 s, the picture is admitted at 1 s, not 0.5 s", async () => {
  // Runs A (piece 0, hold run:a, 3 MB) and B (piece 1, hold run:b, 3 MB) of the soundtrack, 1 s of work each, cost 0.5, penalty 1: both chains of "audio"
  // are active from 0 s, 1 / (1 x (0.5 + 0.5)) = 1x: both pieces end at 1 s, and each run gives back its 3 MB then (rule 4.6 item 4, 4.7.8 item 1).
  // The picture's run needs 5 MB of the 10 MB allowance, 4 MB are free: it is admitted at 1 s. On one chain the first piece would end at 0.5 s (2x)
  // and its 3 MB would admit the picture then.
  const forecast = forecastOf(await runsMemory({ runs: [producing(0, 1, { hold: "run:a" }), producing(1, 2, { hold: "run:b" })],
    filmSeconds: 2, audioPieces: [1, 1], held: [{ hold: "run:a", bytes: 3 * MB }, { hold: "run:b", bytes: 3 * MB }] }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "video").runAdmissionSeconds, 1);
});

test("a new run after a run's chain is admitted when that chain's last piece is made: the soundtrack's run over piece 0 ends at 1 s, the run for piece 1 is admitted then, not at 0.5 s", () => {
  // Rule 4.7.8 item 2: before the first piece after a run's stretch the main chain waits for that run's chain. The source arrives at 0.5 s. Run A (piece 0),
  // cost 0.5 alone: 1 s of work at 2x from 0.5 s ends at 1 s. Piece 1 is no run's: a new run, admitted at max(1, 0.5) = 1 s, opened for 2 s, started at 3 s,
  // made at 3 + 0.5 = 3.5 s. The reserve is 1 s and the source not held, so the piece's production is the hold: 3.5 - (1 - 1) = 3.5 s.
  const forecast = forecastOf(scene([soundtrack({ pieces: [1, 1], cost: 0.5, open: 2, runs: [producing(0, 1)] })],
    { filmSeconds: 2, reserveSeconds: 1, arrivals: arriving("audio") }));
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.segment, 1);
  near(forecast.holdingBy.atSeconds, 3.5);
  near(forecast.holdingRun.admissionSeconds, 1);
});

test("a run reaching past the window gives its hold back at the end of the track's main chain, after the tail: the picture is admitted at 2 s, not at 1 s", async () => {
  // The soundtrack's run over all of its 4 pieces (hold run:audio, 6 MB) makes the window's pieces 0 and 1 (look-ahead 2 s) from 0 s: 1 s of work each at 2x
  // end at 0.5 s and 1 s. Its tail is pieces 2 and 3, 2 s of work, one stage after the run's chain, at 2x from 1 s to 2 s. The hold of a run that reaches
  // past every window piece comes back at the main chain's end (rule 4.7.8 item 3): 2 s, when the picture, short of 1 MB, is admitted.
  const forecast = forecastOf(await runsMemory({ runs: [producing(0, 4, { hold: "run:audio" })], filmSeconds: 4, audioPieces: [1, 1, 1, 1],
    lookaheadSeconds: 2, held: [{ hold: "run:audio", bytes: 6 * MB }] }));
  assert.equal(forecast.reason, "minimum-safe-delay");
  near(stageOf(forecast, "video").runAdmissionSeconds, 2);
});

test("one live run alone gives the times of one chain: three pieces of 1 s of work at cost 0.5 end at 0.5 s, 1 s and 1.5 s", () => {
  const forecast = forecastOf(scene([picture({ pieces: [1, 1, 1], cost: 0.5, runs: [producing(0, 3)] })]));
  near(stageOf(forecast, "video").productionCompleteSeconds, 0.5);
  assert.equal(forecast.holdingBy.segment, 0);
});

// AC-1 (review round 1 of round 3, design 4.7.8 item 5): a suspended run of a track's output is named, not scheduled.
// Rule: a run chain stops at its first piece to make with `encoder-run-stopped` when its run's state is "stopped", before any stage on the processor or the
// copy service, so it never takes an entry of the penalty table. The table is `running + tracks - 1` others: running set `[video]` and one track is 0 and 1
// others, two entries, whatever the chains the forecast builds.
const stopped = (start, end) => ({ ...producing(start, end), state: "stopped" });
const SUSPENDED = { count: 2, by: { 1: { penalty: 1.25, measured: true } } };
const suspendedPicture = (pieces, runs) => forecastOf(scene([picture({ pieces, cost: 0.5, runs })], { resources: SUSPENDED }));

test("a suspended run of the picture is named with its first piece, not scheduled: video #1, not a penalty for 2 others", () => {
  // Run A (piece 0) is producing, run B (piece 1) suspended. A runs alone on the processor: the table of 2 entries covers it. B stops at piece 1.
  const forecast = suspendedPicture([1, 2], [producing(0, 1), stopped(1, 3)]);
  assert.equal(forecast.reason, "encoder-run-stopped");
  assert.equal(forecast.delaySeconds, null);
  assert.deepEqual(forecast.unavailableRun, { trackId: "video", segmentIndex: 1 });
});

test("a third piece after the suspended run's stretch gives the same answer", () => {
  const forecast = suspendedPicture([1, 2, 1], [producing(0, 1), stopped(1, 3)]);
  assert.equal(forecast.reason, "encoder-run-stopped");
  assert.deepEqual(forecast.unavailableRun, { trackId: "video", segmentIndex: 1 });
});

test("run A suspended and run B producing: the answer names piece 0", () => {
  const forecast = suspendedPicture([1, 2], [stopped(0, 1), producing(1, 3)]);
  assert.equal(forecast.reason, "encoder-run-stopped");
  assert.deepEqual(forecast.unavailableRun, { trackId: "video", segmentIndex: 0 });
});

// torrent-tv/meta#503, AC-15: the two tracks' pieces are served each by what its own reading covers. Costs 0.5 and 0.5,
// penalty 1, each piece 1 s of work from its source's arrival at 0.5 s, so the priced speed of the two together is 1x.
const oneEach = (pictureFacts, soundFacts) => forecastOf(scene([
  holdingPiece("video", { cost: 0.5, input: copied({ rate: 1e12, stretchBytes: 1000 }), ...pictureFacts }),
  holdingPiece("audio", { cost: 0.5, input: copied({ rate: 1e12, stretchBytes: 1000 }), ...soundFacts })],
{ reserveSeconds: 1, arrivals: arriving("video", "audio") }));

test("the piece that holds the start states the measured model of its track beside a priced track: 0.5x, effective",
  () => {
    const forecast = oneEach({ rate: 0.5, scope: ["audio", "video"] }, { rate: null });
    assert.equal(forecast.holdingBy.track, "video");
    near(forecast.holdingBy.atSeconds, 2.5, "from 0.5 s, 1 s of work at 0.5x");
    assert.equal(forecast.holdingRun.processorModel, "effective");
    near(forecast.holdingRun.processorSpeed, 0.5);
  });

test("the piece that holds the start states the priced model of its track beside a measured track: intrinsic",
  () => {
    const forecast = oneEach({ rate: 4, scope: ["audio", "video"] }, { rate: null });
    assert.equal(forecast.holdingBy.track, "audio");
    near(forecast.holdingBy.atSeconds, 1.125, "0.25 s at 1x until the picture ends at 0.75 s, then 0.75 s alone at 2x");
    assert.equal(forecast.holdingRun.processorModel, "intrinsic");
    near(forecast.holdingRun.processorSpeed, 1.6);
  });
