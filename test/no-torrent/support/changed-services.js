/**
 * @file Generated forecast inputs and the change of one service in them (torrent-tv/meta#263): two tracks of 2 to 6
 * pieces in the three input paths, with live, prepared and new runs, partly received requests, inits to fetch, bytes
 * held, planned and priced from the measured rate, and tight memory. Plain values from a seeded generator; nothing here
 * reaches a torrent.
 */

import { fixtureClaimOf, ledgerOf, sharedClaimOf, unboundedMemory } from "./memory-facts.js";
import { admitClaim, releaseHold } from "../../../services/encode/memory-ledger.js";
import { releasedDemandOf } from "./request-demand.js";
import { COPY_RESOURCE } from "./run-facts.js";

const NOW = 10_000;
const MB = 1_000_000;
const PIECE_SECONDS = 4;
const TRACKS = Object.freeze([{ id: "video", bytes: MB }, { id: "audio", bytes: MB / 10 }]);

/** Mulberry32: the same seed gives the same inputs in every run. */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The draws an input is made of. */
function drawsOf(random) {
  const between = (least, most) => least + random() * (most - least);
  return { between, chance: probability => random() < probability,
    whole: (least, most) => Math.floor(between(least, most + 1)), pick: list => list[Math.floor(random() * list.length)] };
}

/** A source of `count` torrent pieces of 1 MB, each held, planned at some second or without a time. */
function sourceOf(draws, id, serviceKey, count, readings) {
  const residence = [];
  const ranges = [];
  for (let index = 0; index < count; index += 1) {
    const bytes = { start: index * MB, end: (index + 1) * MB };
    if (draws.chance(0.5)) residence.push({ ...bytes, location: "memory" });
    else if (draws.chance(0.6)) ranges.push({ ...bytes, availableAt: NOW + draws.between(0.05, 8) * 1000 });
  }
  return { id, serviceKey, complete: false, fileOffset: 0, fileLength: count * MB, pieceLength: MB, residence,
    downloadForecast: { measuredAt: NOW, ranges }, downloadRateReadings: readings };
}

/** The live runs and prepared stretches that make a track's pieces from the first one not made. */
function runsOf(draws, path, from, pieces) {
  const span = (start, end, fields) => ({ start: start * PIECE_SECONDS, end: end * PIECE_SECONDS, hold: null,
    copyRemainingSeconds: path === "original-copy" && draws.chance(0.4) ? draws.between(0.1, 2) : 0, ...fields });
  const live = (start, end) => span(start, end, { state: "producing",
    openingRemainingSeconds: draws.chance(0.5) ? draws.between(0.1, 2) : 0 });
  if (from >= pieces || draws.chance(0.2)) return { runs: [], prepared: [] };
  const end = draws.whole(from + 1, pieces);
  if (draws.chance(0.2)) return { runs: [], prepared: [span(from, end, {})] };
  return { runs: [live(from, end), ...(end < pieces && draws.chance(0.5) ? [live(end, pieces)] : [])], prepared: [] };
}

function trackOf(draws, { id, bytes }, trackIndex, { pieces, blocks, sourceId, page, copyBytesPerSecond, tight }) {
  const held = trackIndex === 0 ? 0 : draws.whole(0, pieces);
  const made = draws.chance(0.4) ? draws.whole(0, 2) : 0;
  const ready = Array.from({ length: Math.min(made, pieces - held) }, (_, index) => held + index);
  const path = draws.pick(["original-file", "packets", "original-copy"]);
  const { runs, prepared } = runsOf(draws, path, held + ready.length, pieces);
  const headerBytes = draws.pick([0, MB / 5]);
  const copySplitAt = path !== "original-copy" ? null : stretch => ({ headerBytes, singleRange: false,
    deferredBytes: stretch.reduce((sum, { first, last }) => sum + last - first + 1, 0) });
  const sampleOf = { fragmentId: `${id}-0`, fragmentSequence: 0, partIndex: null, bytes };
  // Every fragment at one rate, the tracks' apart in time: the page's rate is the same with either track's alone.
  const until = trackIndex * 10_000;
  const spent = bytes * page.secondsPerByte * 1000;
  return { id, sourceIds: [sourceId], processedSeconds: 0, bitsPerMediaSecond: bytes * 8 / PIECE_SECONDS,
    readings: [{ at: NOW, value: draws.between(0.5, 4) }],
    readingScope: { outputs: draws.pick([["video", "audio"], ["video", "audio"], [id], ["other"]]) },
    processor: { costSecondsPerSecond: draws.between(0.2, 1.5) },
    openSeconds: draws.chance(0.2) ? 0 : draws.between(0.1, 2), runs,
    input: { path, copySplitAt, copyBytesPerSecond: path === "original-copy" ? copyBytesPerSecond : null,
      stretchBytes: 4 * MB, prepared, pendingMemory: [], copyResource: COPY_RESOURCE,
      claimOf: tight && path === "original-copy" ? sharedClaimOf([[0, 99_999]]) : fixtureClaimOf({ path, copySplitAt }) },
    segments: Array.from({ length: pieces }, (_, index) => ({ index, startSeconds: index * PIECE_SECONDS,
      endSeconds: (index + 1) * PIECE_SECONDS, sourceInputs: [{ sourceId, ranges: blocks(trackIndex, index)
        .map(block => ({ start: block * MB, end: (block + 1) * MB })) }] })),
    readySegmentIndices: ready, clientRanges: held > 0 ? [{ start: 0, end: held * PIECE_SECONDS }] : [],
    segmentSizesBytes: new Map(Array.from({ length: pieces }, (_, index) => [index, Math.round(bytes * draws.between(0.5, 1.5))])),
    fragmentService: { media: { samples: [{ ...sampleOf, eventAgesMs: { loadEnd: until + spent, parseStart: until + spent,
      parseEnd: until + spent / 2, bufferingEnd: until } }] } },
    browserAppends: { video: { media: { samples: TRACKS.map((track, index) => ({ fragmentId: `${track.id}-0`,
      ageMs: index * 10_000, executeMs: track.bytes * page.secondsPerByte * 500 })) } }, audio: { media: { samples: [] } } } };
}

/** The page's demand: each stream's next request open, a made piece's bytes partly or all here, some inits to fetch. */
function demandOf(draws, input) {
  const demand = releasedDemandOf(input);
  demand.report.forwardLimitSeconds = draws.pick([null, 40]);
  for (const open of demand.report.open) {
    open.releasedAgeMs = draws.between(100, 3000);
    const track = input.tracks.find(({ id }) => open.path.includes(`session-${id}`));
    const [ready] = track.readySegmentIndices;
    if (ready !== undefined) open.receivedBytes = Math.round(track.segmentSizesBytes.get(ready) * draws.pick([0, 0.5, 1]));
  }
  for (const output of demand.outputs) {
    if (draws.chance(0.4)) output.initFacts = { alternative: "init-segment", bytes: draws.pick([10_000, 200_000]),
      readyAtSeconds: draws.pick([0, draws.between(0.1, 4)]) };
  }
  return demand;
}

/** One input of the forecast, stopped after the first required fragments. */
export function generatedInput(random) {
  const draws = drawsOf(random);
  const pieces = draws.whole(2, 6);
  const apart = draws.chance(0.5);
  const tight = draws.chance(0.3);
  const page = { secondsPerByte: draws.between(5e-8, 1e-6) };
  const copyBytesPerSecond = draws.between(0.5, 10) * MB;
  const filmRate = [{ at: NOW, value: draws.between(0.3, 10) * MB }];
  const soundRate = [{ at: NOW, value: draws.between(0.3, 10) * MB }];
  // Each piece reads two torrent pieces that are not beside each other, so either can come first.
  const own = count => (_, index) => [index, count + index];
  const shared = (trackIndex, index) => [2 * index + trackIndex, 2 * pieces + 2 * index + trackIndex];
  const tracks = TRACKS.map((track, trackIndex) => trackOf(draws, track, trackIndex, { pieces, page, copyBytesPerSecond, tight,
    blocks: apart ? own(pieces) : shared, sourceId: apart && trackIndex === 1 ? "sound" : "film" }));
  const input = { now: NOW, positionSeconds: 0, durationSeconds: pieces * PIECE_SECONDS, bufferedAheadSeconds: 0,
    bufferLimitSeconds: 600, reserveSeconds: 0, lookaheadSeconds: draws.pick([120, 120, 8]), requiredAudio: draws.chance(0.7),
    stopAfter: "first-required-fragments",
    sources: apart ? [sourceOf(draws, "film", "film", 2 * pieces, filmRate), sourceOf(draws, "sound", "sound", 2 * pieces, soundRate)]
      : [sourceOf(draws, "film", "film", 4 * pieces, filmRate)],
    tracks, linkReadings: [{ at: NOW, value: draws.between(1, 40) * MB }],
    resources: { processor: { capacityShare: 1, capacityKnown: true, background: { outputs: [], costSecondsPerSecond: 0 },
      penalties: [1, 1.2, 1.3, 1.4, 1.5].map((penalty, others) => ({ others, penalty, measured: true })) },
    // Room for the largest piece's input and little more.
    memory: tight ? { ledger: ledgerOf({ allowedBytes: draws.between(2.1, 7) * MB }), admit: admitClaim, release: releaseHold }
      : unboundedMemory() } };
  return { ...input, requestDemand: demandOf(draws, input) };
}

const faster = (readings, factor) => readings.map(reading => ({ ...reading, value: reading.value * factor }));
const eachTrack = (input, change) => ({ ...input, tracks: input.tracks.map(change) });
const oneTrack = (input, id, change) => eachTrack(input, track => track.id === id ? { ...track, ...change(track) } : track);
const oneSource = (input, key, change) => ({ ...input,
  sources: input.sources.map(source => source.serviceKey === key ? { ...source, ...change(source) } : source) });

/** What a service is called in a count: its kind, an encoder's price apart from its measured rate. */
export const kindOf = ({ service, term }) => term ? `${service} at its price` : service;

/** Every service the input has that a change can reach. */
export function servicesOf({ sources, tracks }) {
  return [{ service: "delivery" },
    ...tracks.flatMap(({ id, openSeconds, runs }) => [{ service: "page-processing", track: id }, { service: "encoding", track: id },
      { service: "encoding", track: id, term: "intrinsic-cost" },
      ...(openSeconds > 0 || runs.some(run => run.openingRemainingSeconds > 0) ? [{ service: "run-open", track: id }] : [])]),
    ...(tracks.some(({ input }) => input.path === "original-copy") ? [{ service: "input-copy" }] : []),
    ...sources.flatMap(({ serviceKey, downloadForecast, residence, fileLength }) => [
      ...(residence.length + downloadForecast.ranges.length < fileLength / MB ? [{ service: "download", source: serviceKey }] : []),
      ...(downloadForecast.ranges.length > 0 ? [{ service: "planned-arrival", source: serviceKey }] : [])])];
}

/** Whether the forecast's list names a service. */
export const isNamed = (list, { service, track, source, term }) => list.some(entry => entry.service === service &&
  entry.track === track && entry.source === source && entry.term === term);

/**
 * The input with one service `factor` times as fast; of a plan, its times multiplied by `factor`. The page has one rate
 * for every track, so one track's processing is changed by leaving out its samples: none is charged for it.
 */
export function withService(input, { service, track: id, source, term }, factor) {
  switch (service) {
    case "delivery": return { ...input, linkReadings: faster(input.linkReadings, factor) };
    case "page-processing": return oneTrack(input, id, () => ({ fragmentService: { media: { samples: [] } } }));
    case "encoding": return oneTrack(input, id, track => term
      ? { processor: { costSecondsPerSecond: track.processor.costSecondsPerSecond / factor } }
      : { readings: faster(track.readings, factor) });
    case "run-open": return oneTrack(input, id, track => ({ openSeconds: track.openSeconds / factor,
      runs: track.runs.map(run => ({ ...run, openingRemainingSeconds: run.openingRemainingSeconds / factor })) }));
    case "input-copy": {
      // The same bytes: what remains of a copy is stated in seconds.
      const sooner = span => ({ ...span, copyRemainingSeconds: span.copyRemainingSeconds / factor });
      return eachTrack(input, track => track.input.path !== "original-copy" ? track : { ...track, runs: track.runs.map(sooner),
        input: { ...track.input, copyBytesPerSecond: track.input.copyBytesPerSecond * factor, prepared: track.input.prepared.map(sooner) } });
    }
    case "download": return oneSource(input, source, own => ({ downloadRateReadings: faster(own.downloadRateReadings, factor) }));
    case "planned-arrival": return oneSource(input, source, own => ({ downloadForecast: { ...own.downloadForecast,
      ranges: own.downloadForecast.ranges.map(range => ({ ...range, availableAt: input.now + (range.availableAt - input.now) * factor })) } }));
    default: throw new Error(`no change of ${service}`);
  }
}
