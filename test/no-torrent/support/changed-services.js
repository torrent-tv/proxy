/**
 * @file Generated forecast inputs and the change of one service in them (torrent-tv/meta#263): two tracks of 2 to 6
 * pieces in the three input paths, with live, prepared and new runs, partly received requests, inits to fetch, bytes
 * held, planned and priced from the measured rate, planned bytes still missing, a range of two torrent pieces, two sources of one download service,
 * pieces that read two sources, and tight memory. Plain values from a seeded generator; nothing here reaches a torrent.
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

function trackOf(draws, { id, bytes }, trackIndex, { pieces, blocks, sourceIds, page, copyBytesPerSecond, tight }) {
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
  return { id, sourceIds, processedSeconds: 0, bitsPerMediaSecond: bytes * 8 / PIECE_SECONDS,
    readings: [{ at: NOW, value: draws.between(0.5, 4) }],
    readingScope: { outputs: draws.pick([["video", "audio"], ["video", "audio"], [id], ["other"]]) },
    processor: { costSecondsPerSecond: draws.between(0.2, 1.5) },
    openSeconds: draws.chance(0.2) ? 0 : draws.between(0.1, 2), runs,
    input: { path, copySplitAt, copyBytesPerSecond: path === "original-copy" ? copyBytesPerSecond : null,
      stretchBytes: 4 * MB, prepared, pendingMemory: [], copyResource: COPY_RESOURCE,
      claimOf: tight && path === "original-copy" ? sharedClaimOf([[0, 99_999]]) : fixtureClaimOf({ path, copySplitAt }) },
    segments: Array.from({ length: pieces }, (_, index) => ({ index, startSeconds: index * PIECE_SECONDS,
      endSeconds: (index + 1) * PIECE_SECONDS, sourceInputs: sourceIds.map(sourceId => ({ sourceId,
        ranges: blocks(trackIndex, index).map(([from, to]) => ({ start: from * MB, end: to * MB })) })) })),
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
  // 8 s lies inside the longer films: what begins at or beyond it is not asked for until playback advances.
  demand.report.forwardLimitSeconds = draws.pick([null, 8, 40]);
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
  // Each piece reads two torrent pieces: in one range, or in two that are not beside each other, so either can come first.
  const joined = draws.chance(0.5);
  const beside = first => [[first, first + 2]];
  const distant = (first, second) => [[first, first + 1], [second, second + 1]];
  const own = count => (_, index) => joined ? beside(2 * index) : distant(index, count + index);
  const shared = (trackIndex, index) => joined ? beside(4 * index + 2 * trackIndex)
    : distant(2 * index + trackIndex, 2 * pieces + 2 * index + trackIndex);
  // Of two sources: whether they are of one download service, and whether every piece reads the same blocks of both.
  const oneService = apart && draws.chance(0.5);
  const both = apart && draws.chance(0.5);
  const sourceIdsOf = trackIndex => {
    const first = apart && trackIndex === 1 ? "sound" : "film";
    return both ? [first, first === "film" ? "sound" : "film"] : [first];
  };
  const tracks = TRACKS.map((track, trackIndex) => trackOf(draws, track, trackIndex, { pieces, page, copyBytesPerSecond, tight,
    blocks: apart ? own(pieces) : shared, sourceIds: sourceIdsOf(trackIndex) }));
  const input = { now: NOW, positionSeconds: 0, durationSeconds: pieces * PIECE_SECONDS, bufferedAheadSeconds: 0,
    bufferLimitSeconds: 600, reserveSeconds: 0, lookaheadSeconds: draws.pick([120, 120, 8]), requiredAudio: draws.chance(0.7),
    stopAfter: "first-required-fragments",
    sources: apart ? [sourceOf(draws, "film", "film", 2 * pieces, filmRate),
      sourceOf(draws, "sound", oneService ? "film" : "sound", 2 * pieces, oneService ? filmRate : soundRate)]
      : [sourceOf(draws, "film", "film", 4 * pieces, filmRate)],
    tracks, linkReadings: [{ at: NOW, value: draws.between(1, 40) * MB }],
    resources: { processor: { capacityShare: 1, capacityKnown: true, background: { outputs: [], costSecondsPerSecond: 0 },
      penalties: [1, 1.2, 1.3, 1.4, 1.5].map((penalty, others) => ({ others, penalty, measured: true })) },
    // Room for the largest piece's input and little more; a piece that reads both sources has twice the input.
    memory: tight ? { ledger: ledgerOf({ allowedBytes: draws.between(2.1, 7) * (both ? 2 : 1) * MB }), admit: admitClaim,
      release: releaseHold }
      : unboundedMemory() } };
  return { ...input, requestDemand: demandOf(draws, input) };
}

/**
 * The input with up to 8 MB of planned pieces still missing, counted up to 0.5 s before the forecast's moment: one
 * count for each download service, as one torrent states it for all its files.
 */
export function withPlannedBytes(input, random) {
  const counts = new Map();
  return { ...input, sources: input.sources.map(source => {
    let count = counts.get(source.serviceKey);
    if (!count) {
      count = { plannedBytes: Math.floor(random() * 9) * MB, measuredAt: NOW - random() * 500 };
      counts.set(source.serviceKey, count);
    }
    return { ...source, downloadForecast: { ...source.downloadForecast, ...count } };
  }) };
}

/**
 * The input with, in two of three, 1 to 5 media transfers of the viewer's link: finished ones of 0.1 to 4 MB over 10 ms
 * to 3 s that may overlap or leave time between them, and in half of those a transfer still open after them, which in
 * half of these brought nothing.
 */
export function withLinkTransfers(input, random) {
  const draws = drawsOf(random);
  if (draws.chance(1 / 3)) return input;
  let at = 0;
  const linkTransfers = Array.from({ length: draws.whole(1, 5) }, () => {
    const startedAt = at + draws.between(-500, 500);
    at = startedAt + draws.between(10, 3000);
    return { startedAt, endedAt: at, bytes: draws.whole(MB / 10, 4 * MB), open: false };
  });
  if (draws.chance(0.5)) linkTransfers.push({ startedAt: at + 100, endedAt: at + 100 + draws.between(100, 3000),
    bytes: draws.chance(0.5) ? 0 : draws.whole(MB / 10, MB), open: true });
  return { ...input, linkTransfers };
}

/** Whether a piece of the near window that is still to make is one that `reads` answers true for. */
function someToMake({ tracks, lookaheadSeconds }, reads) {
  return tracks.some(({ segments, readySegmentIndices, clientRanges }) => segments.some(segment =>
    segment.startSeconds < lookaheadSeconds && !readySegmentIndices.includes(segment.index) &&
    !clientRanges.some(({ end }) => segment.endSeconds <= end) && reads(segment)));
}

/**
 * Whether a piece of the near window that is still to make reads one range with a planned torrent piece and one neither
 * held nor planned.
 */
export function readsBothParts(input) {
  return someToMake(input, segment => segment.sourceInputs.some(({ sourceId, ranges }) => {
    const { residence, downloadForecast } = input.sources.find(source => source.id === sourceId);
    return ranges.some(({ start, end }) => {
      const blocks = Array.from({ length: (end - start) / MB }, (_, index) => start + index * MB);
      const planned = block => downloadForecast.ranges.some(range => range.start === block);
      return blocks.some(planned) && blocks.some(block => !planned(block) && !residence.some(range => range.start === block));
    });
  }));
}

/** Whether a piece of the near window that is still to make reads two ranges of one source. */
export const readsTwoRanges = input =>
  someToMake(input, segment => segment.sourceInputs.some(({ ranges }) => ranges.length > 1));

/** Whether two sources of the input are of one download service. */
export const sharesService = ({ sources }) => new Set(sources.map(source => source.serviceKey)).size < sources.length;

/** Whether a piece of the near window that is still to make reads two sources. */
export const readsBothSources = input => someToMake(input, segment => segment.sourceInputs.length > 1);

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
    ...[...new Set(sources.map(source => source.serviceKey))].flatMap(serviceKey => {
      const own = sources.filter(source => source.serviceKey === serviceKey);
      const missing = own.some(({ residence, downloadForecast, fileLength }) =>
        residence.length + downloadForecast.ranges.length < fileLength / MB);
      return [...(missing ? [{ service: "download", source: serviceKey }] : []),
        ...(own.some(source => source.downloadForecast.ranges.length > 0)
          ? [{ service: "planned-arrival", source: serviceKey }] : [])];
    })];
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
    case "delivery": return { ...input, linkReadings: faster(input.linkReadings, factor),
      // The same bytes in less time.
      ...(input.linkTransfers ? { linkTransfers: input.linkTransfers.map(transfer => ({ ...transfer,
        startedAt: transfer.startedAt / factor, endedAt: transfer.endedAt / factor })) } : {}) };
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
