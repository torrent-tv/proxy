import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RateTrend, SessionRate, endsWithinPlayerSeekTolerance } from "../../services/viewer/playback-readiness.js";
import * as readiness from "../../services/viewer/playback-readiness.js";
import { predictWithReleasedDemand as predictPlaybackReadiness } from "./support/request-demand.js";
import { OutputForecastGeometry } from "../../services/viewer/OutputForecastGeometry.js";
import { SegmentInputTable } from "../../services/viewer/segment-input-table.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { packetRunFacts } from "./support/run-facts.js";
import { tailFilm } from "./support/tail-film.js";
import { sharedClaimOf } from "./support/memory-facts.js";
import { copySplitOver } from "./support/copy-layout.js";

const splitWithoutCommonRanges = await copySplitOver();

/** A deterministic sequence in [0, 1). */
function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    state = Math.imul(state ^ (state >>> 13), 3266489909) >>> 0;
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

/** A torrent piece's length: the near window waits for whole pieces, the tail counts bytes. */
const PIECE_BYTES = 262_144;

function summaryOf(value, now) {
  const trend = new RateTrend();
  trend.add(now - 2000, value);
  trend.add(now, value);
  return trend.snapshot();
}

test("live output geometry projects every remaining segment and preserves missing source maps", () => {
  const table = new SegmentInputTable();
  for (const index of [2, 4]) table.set("film", 0, "output", index, [[index * 10, index * 10 + 9]]);
  const geometry = new OutputForecastGeometry({
    lookaheadSeconds: 8,
    endsWithinPlayerSeekTolerance,
    sourceInputsFor: (_output, index) => table.inputsFor("film", "output", index)
  });
  const output = { timeline: new Timeline({ boundaries: [0, 4, 8, 12, 16, 20], cutGrid: "uniform" }) };
  geometry.segmentsOf(output, new Map(), 0);
  const first = geometry.get(output).tailSegments;
  assert.deepEqual(first.map(segment => segment.index), [2, 3, 4]);
  assert.equal(first[0].sourceInputs[0].ranges[0].start, 20);
  assert.equal(Object.hasOwn(first[1], "sourceInputs"), true);
  assert.equal(first[1].sourceInputs, undefined, "an unknown map remains explicit");
  table.set("film", 0, "output", 3, [[30, 39]]);
  geometry.segmentsOf(output, new Map(), 0);
  assert.equal(geometry.get(output).tailSegments[1].sourceInputs[0].ranges[0].start, 30);
});

/**
 * A film of evenly cut pieces read from one source in byte order, with held
 * stretches, a played-up-to position, made pieces around it and measured rates.
 */
function film(random, { lookaheadSeconds = 120, tracks: trackCount = 1 + Math.floor(random() * 2),
  bytesPerSecond = 200_000 + random() * 1_000_000 } = {}) {
  const now = 1_000_000;
  const piece = 2 + Math.floor(random() * 6);
  const count = 40 + Math.floor(random() * 300);
  const duration = piece * count;
  const fileLength = Math.round(duration * bytesPerSecond);
  const byteAt = (seconds) => Math.min(fileLength, Math.round(seconds * bytesPerSecond));
  const position = Math.floor(random() * count * 0.6) * piece;
  const residence = [];
  for (let at = 0; at < duration; at += piece * (5 + Math.floor(random() * 40))) {
    if (random() < 0.4) residence.push({ start: byteAt(at), end: byteAt(at + piece * (1 + Math.floor(random() * 20))), location: "memory" });
  }
  const tracks = [];
  for (let index = 0; index < trackCount; index++) {
    const made = new Set();
    for (let place = Math.floor(position / piece); place < Math.floor(position / piece) + 3; place++) {
      if (random() < 0.5) made.add(place);
    }
    tracks.push({
      id: `track-${index}`,
      sourceIds: ["source"],
      processedSeconds: position,
      ...packetRunFacts({ openSeconds: random() * 6 }),
      bitsPerMediaSecond: index === 0 ? 2_000_000 + random() * 6_000_000 : 128_000,
      readings: summaryOf(0.6 + random() * 3, now),
      segments: Array.from({ length: count }, (_, place) => ({
        index: place, startSeconds: place * piece, endSeconds: (place + 1) * piece,
        sourceInputs: [{ sourceId: "source", ranges: [{ start: byteAt(place * piece), end: byteAt((place + 1) * piece) }] }]
      })),
      readySegmentIndices: [...made],
      segmentSizesBytes: new Map([...made].map((place) => [place, Math.round(piece * 250_000)]))
    });
  }
  return {
    piece,
    input: {
      now, positionSeconds: position, durationSeconds: duration, bufferedAheadSeconds: 0, reserveSeconds: random() * 5,
      lookaheadSeconds,
      requiredAudio: trackCount === 2,
      sources: [{ id: "source", complete: false, fileOffset: 0, fileLength, pieceLength: PIECE_BYTES, residence,
        downloadForecast: { ranges: [] }, downloadRateReadings: summaryOf(bytesPerSecond * (0.3 + random() * 2), now) }],
      tracks,
      linkReadings: summaryOf(20_000_000 + random() * 80_000_000, now)
    }
  };
}

test("a piece far ahead with no planned arrival is supplied at the measured rate, not left unknown", () => {
  const { input } = film(randomFrom(7), { tracks: 1 });
  input.sources[0].residence = [];
  const answer = predictPlaybackReadiness(input);
  assert.equal(answer.reason, "minimum-safe-delay");
  assert.ok(Number.isFinite(answer.delaySeconds));
  input.sources[0].downloadRateReadings = summaryOf(0, input.now);
  const stopped = predictPlaybackReadiness(input);
  assert.equal(stopped.reason, "service-not-advancing");
  assert.equal(stopped.delaySeconds, null);
  assert.ok(stopped.unavailableSource, "the answer names the source it waits for");
});

test("the aggregate suffix uses measured source service without tracing its segments", () => {
  const now = 1_000_000;
  const piece = 6, count = 800, duration = piece * count, position = 0;
  const bytesPerSecond = 4_700_000;
  const byteAt = (seconds) => Math.round(seconds * bytesPerSecond);
  const answer = predictPlaybackReadiness({
    now, positionSeconds: position, durationSeconds: duration, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: byteAt(duration), pieceLength: PIECE_BYTES,
      residence: [], downloadForecast: { ranges: [] }, downloadRateReadings: summaryOf(bytesPerSecond * 0.99, now) }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000, readings: summaryOf(92, now),
      segments: Array.from({ length: count }, (_, place) => ({
        index: place, startSeconds: place * piece, endSeconds: (place + 1) * piece,
        sourceInputs: [{ sourceId: "source", ranges: [{ start: byteAt(place * piece), end: byteAt((place + 1) * piece) }] }]
      })),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(1_000_000_000, now)
  });
  assert.equal(answer.reason, "minimum-safe-delay");
  assert.ok(answer.delaySeconds > 0, `${answer.delaySeconds} seconds`);
  assert.ok(answer.delaySeconds < duration, `${answer.delaySeconds} against ${duration}`);
});

test("an exact tail queue arrival holds the segment whose mapped source pieces it names", () => {
  const now = 1_000_000;
  const piece = 6, count = 100, duration = piece * count;
  const bytesPerSecond = 1_000_000;
  const byteAt = (seconds) => Math.round(seconds * bytesPerSecond);
  const segments = Array.from({ length: count }, (_, place) => ({
    index: place, startSeconds: place * piece, endSeconds: (place + 1) * piece,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: byteAt(place * piece), end: byteAt((place + 1) * piece) }] }]
  }));
  const input = (ranges, rate) => ({
    now, positionSeconds: 0, durationSeconds: duration, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: byteAt(duration), pieceLength: PIECE_BYTES,
      residence: [], downloadForecast: { ranges }, downloadRateReadings: summaryOf(rate, now) }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000, readings: summaryOf(50, now), segments,
      tailSegments: segments.filter(segment => segment.startSeconds >= 120),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(1_000_000_000, now)
  });
  // The torrent piece containing the source bytes at 300 s begins just before
  // that segment boundary, so it is also required by segment 49 and takes that
  // earlier 300 s deadline.
  const plannedStart = Math.floor(byteAt(300) / PIECE_BYTES) * PIECE_BYTES;
  const plannedEnd = Math.ceil(byteAt(306) / PIECE_BYTES) * PIECE_BYTES;
  const queued = predictPlaybackReadiness(input([{ start: plannedStart, end: plannedEnd, availableAt: now + 5_000_000 }],
    bytesPerSecond * 4));
  assert.ok(queued.delaySeconds > 4_600 && queued.delaySeconds < 5_000, `${queued.delaySeconds} seconds`);
  assert.equal(queued.holdingBy?.segment, 49);
  assert.equal(queued.holdingBy?.sourcePlanned, true);
  // Without the extreme queue arrival, the lower measured rate still has a
  // finite source schedule over the whole remaining film.
  const measured = predictPlaybackReadiness(input([], bytesPerSecond / 2));
  assert.ok(Number.isFinite(measured.delaySeconds));
  assert.ok(measured.delaySeconds < queued.delaySeconds,
    `${measured.delaySeconds} against ${queued.delaySeconds}`);
});

/**
 * Despicable Me 3 BDRemux as Home Assistant saw it on 2026-10-26
 * (torrent-tv/meta#239): 43 929 276 423 bytes over 5 380.4 s, a copied picture,
 * the swarm at 1.4 MB/s. Cut in 4 s pieces, the viewer at the start.
 */
function despicableMe3({ recent = 1_400_000, session = null, storage = null, fileOffset = 0, plannedToEnd = false, readsIndex = false } = {}) {
  const now = 1_000_000, piece = 4, duration = 5380.4, fileLength = 43_929_276_423;
  const count = Math.ceil(duration / piece);
  const byteAt = (seconds) => Math.min(fileLength, Math.round(seconds * fileLength / duration));
  return {
    now, positionSeconds: 0, durationSeconds: duration, bufferedAheadSeconds: 0, reserveSeconds: 4,
    lookaheadSeconds: 120,
    ...(storage === null ? {} : { sourceStorageBytes: storage }),
    sources: [{ id: "source", complete: false, fileOffset, fileLength, pieceLength: 16_777_216,
      // A copied Matroska file reads its index at the end, held from the open.
      residence: readsIndex ? [{ start: fileLength - 2_330_631, end: fileLength, location: "disk" }] : [],
      // The torrent thread's plan, which can reach the end of the file.
      downloadForecast: { ranges: plannedToEnd ? [{ start: fileLength - 16_777_216, end: fileLength, availableAt: now + 3_600_000 }] : [] },
      downloadRateReadings: summaryOf(recent, now),
      ...(session === null ? {} : { tailRateReadings: summaryOf(session, now) }) }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 65_000_000, readings: summaryOf(97, now),
      segments: Array.from({ length: count }, (_, place) => ({
        index: place, startSeconds: place * piece, endSeconds: Math.min(duration, (place + 1) * piece),
        sourceInputs: [{ sourceId: "source", ranges: [{ start: byteAt(place * piece), end: byteAt((place + 1) * piece) },
          ...(readsIndex && place === 0 ? [{ start: fileLength - 2_330_631, end: fileLength }] : [])] }]
      })),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(1_000_000_000, now)
  };
}

test("a film supplied slower than it plays waits until the whole rest of it can arrive in time", () => {
  // Downloading 43.9 GB at 1.4 MB/s takes 31 378 s against 5 380 s of film:
  // the start waits about 25 998 s. Windowed to the viewer, the field started
  // after 12 minutes and stood still 40 times in the next 10.
  const answer = predictPlaybackReadiness(despicableMe3());
  assert.equal(answer.reason, "minimum-safe-delay");
  assert.ok(Math.abs(answer.delaySeconds - 25_998) < 150, `${answer.delaySeconds} s`);
});

test("the rest of the film is priced at the session's mean rate, the near window at the recent one", () => {
  // A recent burst to 2.5 MB/s does not shorten the wait the session's
  // 1.35 MB/s still asks for.
  const recentOnly = predictPlaybackReadiness(despicableMe3({ recent: 2_500_000 }));
  const withSession = predictPlaybackReadiness(despicableMe3({ recent: 2_500_000, session: 1_350_000 }));
  assert.ok(withSession.delaySeconds > recentOnly.delaySeconds * 1.5,
    `${withSession.delaySeconds} s against ${recentOnly.delaySeconds} s`);
  // The first 120 s of film come at the recent rate, the rest at the mean.
  const window = 120 * 43_929_276_423 / 5380.4;
  const expected = window / 2_500_000 + (43_929_276_423 - window) / 1_350_000 - 5380.4;
  assert.ok(Math.abs(withSession.delaySeconds - expected) < 150, `${withSession.delaySeconds} s against ${expected} s`);
});

test("a start whose stock cannot be kept on this proxy says so and keeps waiting", () => {
  // At the start everything that arrived during the wait is held: about 36 GB
  // here, against the 29.5 GB share the field host gave downloaded pieces.
  const short = predictPlaybackReadiness(despicableMe3({ storage: 29_529_000_000 }));
  assert.equal(short.reason, "cushion-exceeds-storage");
  assert.equal(short.ready, false);
  assert.equal(short.delaySeconds, null);
  assert.ok(short.cushionBytes > 29_529_000_000 && short.cushionBytes < 43_929_276_423, `${short.cushionBytes} bytes`);
  const roomy = predictPlaybackReadiness(despicableMe3({ storage: 60_000_000_000 }));
  assert.equal(roomy.reason, "minimum-safe-delay");
  assert.equal(roomy.cushionBytes, short.cushionBytes, "the forecast exposes its stock requirement even when storage can hold it");
});

/** The film of Despicable Me 3 with the room `sourceStorageBytes` as the input states it: absent, null or a number. */
const withRoom = room => ({ ...despicableMe3(), sourceStorageBytes: room });

test("the room decides at its boundary: a room equal to the stock does not refuse, one byte below does; a null room reads as 0, no room stated is none (holds today)", () => {
  const stock = predictPlaybackReadiness(despicableMe3({ storage: 60_000_000_000 })).cushionBytes;
  assert.ok(stock > 0, `a stock of ${stock} bytes`);
  const at = predictPlaybackReadiness(withRoom(stock));
  assert.equal(at.reason, "minimum-safe-delay", "a room equal to the stock holds it");
  assert.equal(at.cushionBytes, stock);
  const below = predictPlaybackReadiness(withRoom(stock - 1));
  assert.equal(below.reason, "cushion-exceeds-storage", "a room one byte below does not");
  assert.equal(below.cushionBytes, stock);
  assert.equal(below.storageBytes, stock - 1);
  assert.equal(predictPlaybackReadiness(withRoom(null)).reason, "cushion-exceeds-storage", "a null room reads as 0");
  assert.equal(predictPlaybackReadiness(withRoom(0)).reason, "cushion-exceeds-storage");
  assert.equal(predictPlaybackReadiness(despicableMe3()).reason, "minimum-safe-delay", "no room stated: no refusal");
  assert.equal(predictPlaybackReadiness(withRoom(undefined)).reason, "minimum-safe-delay", "an undefined room: no refusal");
  assert.equal(predictPlaybackReadiness(withRoom(Number.NaN)).reason, "minimum-safe-delay", "a NaN room: no refusal");
  assert.equal(predictPlaybackReadiness(withRoom(-1)).reason, "minimum-safe-delay", "a negative room: no refusal");
});

test("the forecast refuses a start for a room exactly when stockFitsRoom says the stock of its own answer does not fit it", () => {
  assert.equal(typeof readiness.stockFitsRoom, "function", "playback-readiness.js exports no stockFitsRoom: the kept check has no way to ask what the forecast asks");
  const stock = predictPlaybackReadiness(despicableMe3({ storage: 60_000_000_000 })).cushionBytes;
  for (const room of [stock, stock - 1, stock + 1, 0, null, undefined, Number.NaN, -1, 2 * stock, Number.POSITIVE_INFINITY]) {
    const refused = predictPlaybackReadiness(withRoom(room)).reason === "cushion-exceeds-storage";
    assert.equal(readiness.stockFitsRoom(stock, room), !refused, `a room of ${String(room)}`);
  }
});

test("a film supplied faster than it plays does not wait for the rest of it", () => {
  const answer = predictPlaybackReadiness(despicableMe3({ recent: 12_000_000, session: 12_000_000, storage: 29_529_000_000 }));
  assert.notEqual(answer.reason, "cushion-exceeds-storage");
  assert.ok(!(answer.delaySeconds > 60), `${answer.delaySeconds} s`);
});

test("the session's rate weighs each reading by how long it stood, in constant memory", () => {
  // 3 MB/s for 10 s, then 1 MB/s for 30 s: 1.5 MB/s over the session, while
  // the last reading says 1 MB/s and the plain mean of the three says 1.67.
  const rate = new SessionRate();
  rate.add(0, 3_000_000);
  rate.add(10_000, 1_000_000);
  rate.add(40_000, 1_000_000);
  rate.add(40_000, 9_000_000); // not later: ignored
  const summary = rate.snapshot();
  assert.equal(summary.count, 3);
  assert.equal(summary.timeWeightedValue, 1_500_000);
  assert.equal(summary.spanSeconds, 40);
  assert.equal(summary.lastValue, 1_000_000);
});

test("the rest of the film is not taken as held because the torrent's plan reaches the end of the file", () => {
  // The field case: the third file of a trilogy, its bytes 80 GB into the
  // torrent, with the torrent thread planning a piece at the end of the file.
  // Taken as the near window's end, that plan left the tail no bytes at all.
  const answer = predictPlaybackReadiness(despicableMe3({ fileOffset: 80_000_000_000, plannedToEnd: true }));
  assert.ok(Math.abs(answer.delaySeconds - 25_998) < 150, `${answer.delaySeconds} s`);
});

test("the rest of the film is not taken as held because the first piece reads the index at the end of the file", () => {
  // Despicable Me 3 on 2.107.41: the bytes the near window read ended at the
  // file's last byte, and the 43.6 GB still to come counted as held.
  const answer = predictPlaybackReadiness(despicableMe3({ readsIndex: true }));
  assert.ok(Math.abs(answer.delaySeconds - 25_998) < 150, `${answer.delaySeconds} s`);
  assert.ok(answer.tail.every(part => !part.skipped), JSON.stringify(answer.tail));
});

/**
 * A twelve-second film whose third piece needs ten times the other source bytes. `rate` is the source's measured
 * bytes a second; `mappedTail` names the tail pieces that carry a source map when `mapTail` is false; `listed`, when
 * given, names the only tail pieces the track's profile lists; `storage` is the room for held source bytes.
 */
function variableDensityFilm({ lookaheadSeconds = 3, trackCount = 1, mapTail = true, identifySource = true, rate = 1_000,
  mappedTail = [], listed = null, storage = null } = {}) {
  const now = 1_000_000;
  const lengths = [1_000, 1_000, 10_000, 1_000];
  let offset = 0;
  const sourceInputs = lengths.map(length => {
    const ranges = [{ start: offset, end: offset + length }];
    offset += length;
    return ranges;
  });
  const segments = lengths.map((_, segmentIndex) => ({
    index: segmentIndex, startSeconds: segmentIndex * 3, endSeconds: (segmentIndex + 1) * 3,
    ...(mapTail || segmentIndex === 0 || mappedTail.includes(segmentIndex) ? { sourceInputs: [{ sourceId: "source", ranges: sourceInputs[segmentIndex] }] } : {})
  }));
  return {
    now, positionSeconds: 0, durationSeconds: 12, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds, requiredAudio: trackCount === 2,
    ...(storage === null ? {} : { sourceStorageBytes: storage }),
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: offset, pieceLength: 1_000,
      residence: [], downloadForecast: { ranges: [] }, downloadRateReadings: summaryOf(rate, now) }],
    tracks: Array.from({ length: trackCount }, (_, index) => ({
      id: `track-${index}`, sourceIds: identifySource ? ["source"] : [], processedSeconds: 0,
      ...packetRunFacts(),
      bitsPerMediaSecond: 1_000, readings: summaryOf(1_000_000, now),
      segments,
      tailSegments: segments.filter(segment => segment.startSeconds >= lookaheadSeconds &&
        (listed === null || listed.includes(segment.index))),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    })),
    linkReadings: summaryOf(1_000_000_000, now)
  };
}

test("mapped tail source bytes meet each intermediate piece deadline, including variable density", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm());
  assert.equal(answer.reason, "minimum-safe-delay");
  // The 10 KB third piece takes 10 s after the first 2 KB. It is due at 9 s,
  // so the viewer needs a 3 s start delay even though the whole suffix ends
  // close to the film's 12 s completion deadline.
  assert.ok(Math.abs(answer.delaySeconds - 3) < 1e-6, `${answer.delaySeconds} s`);
  const tailSource = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(tailSource.length, 1);
  assert.equal(tailSource[0].uniquePieces, 12);
  assert.ok(tailSource.every(part => part.addressed === true));
});

test("source bytes shared by two tracks are charged once in the exact tail", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ trackCount: 2 }));
  const tailSource = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(tailSource.reduce((sum, part) => sum + part.totalBytes, 0), 12_000);
  assert.equal(tailSource.reduce((sum, part) => sum + part.uniquePieces, 0), 12);
});

// The pieces after the near window (3 s) are 1, 2 and 3: three unfinished tail pieces.
const UNFINISHED_TAIL_PIECES = 3;

test("an unmapped tail is priced by the file's density at the source's rate and its delay is published", () => {
  // docs/forecast-source-continuity.md, "Addressed and unmapped work": the bytes with no map are the file's density
  // (13 000 bytes over 12 s) over the tail's 9 s, which arrive after the near window's 1 000 bytes, at 500 B/s; the
  // start waits for the last of them less the 12 s of film it plays meanwhile.
  const answer = predictPlaybackReadiness(variableDensityFilm({ mapTail: false, rate: 500 }));
  const unmappedBytes = 13_000 / 12 * (12 - 3);
  const expected = (1_000 + unmappedBytes) / 500 - 12;
  assert.ok(["minimum-safe-delay", "trajectory-safe-now"].includes(answer.reason), answer.reason);
  assert.ok(Number.isFinite(answer.delaySeconds), `${answer.delaySeconds}`);
  assert.ok(Math.abs(answer.delaySeconds - expected) < 1e-6, `${answer.delaySeconds} s against ${expected} s`);
  const entries = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(entries.length, 1);
  const [source] = entries;
  assert.equal(source.addressed, false);
  assert.equal(source.estimatedAddress, "file-density");
  assert.ok(source.missingBytes > 0, "unmapped work remains in the tail");
  assert.equal(source.mappedSegments, 0);
  assert.equal(source.unmappedSegments, UNFINISHED_TAIL_PIECES);
});

test("no answer carries the reason or the fields of the removed rule that withheld the delay of an unmapped tail", () => {
  for (const film of [variableDensityFilm({ mapTail: false }), variableDensityFilm({ mapTail: false, rate: 500 }),
    variableDensityFilm({ identifySource: false, mapTail: false })]) {
    const answer = predictPlaybackReadiness(film);
    assert.notEqual(answer.reason, "tail-source-addresses-unavailable");
    for (const name of ["diagnosticDelaySeconds", "unavailableTailSources", "unavailableTailTracks"]) {
      assert.equal(Object.hasOwn(answer, name), false, name);
    }
  }
});

/**
 * The film of the field answer of 2026-11-12 (torrent-tv/meta#239, `c0930.com_chijyo0073.wmv`): 3 164 s and
 * 812 021 394 bytes in 792 pieces, the first 30 of 4 s up to the near window's 120 s and the rest of equal length,
 * the near window mapped and the tail not. The viewer is at 0 s and the page holds the first 19.92 s, which is
 * four whole pieces. The encoder, the link and the open are measured far faster than the film plays.
 */
function fieldFilm({ rate }) {
  const now = 1_000_000, duration = 3_164, count = 792, nearCount = 30, fileLength = 812_021_394;
  const nearSeconds = 4, tailSeconds = (duration - nearCount * nearSeconds) / (count - nearCount);
  const startOf = place => place < nearCount ? place * nearSeconds : nearCount * nearSeconds + (place - nearCount) * tailSeconds;
  const byteAt = seconds => Math.round(seconds * fileLength / duration);
  const segments = Array.from({ length: count }, (_, place) => ({
    index: place, startSeconds: startOf(place), endSeconds: place === count - 1 ? duration : startOf(place + 1),
    ...(place < nearCount ? { sourceInputs: [{ sourceId: "source",
      ranges: [{ start: byteAt(startOf(place)), end: byteAt(startOf(place + 1)) }] }] } : {})
  }));
  return {
    now, positionSeconds: 0, durationSeconds: duration, bufferedAheadSeconds: 19.92, reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength, pieceLength: 4_096,
      residence: [], downloadForecast: { ranges: [] }, downloadRateReadings: summaryOf(rate, now) }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 2_053_000, readings: summaryOf(1_000, now), segments,
      tailSegments: segments.filter(segment => segment.startSeconds >= 120),
      clientRanges: [{ start: 0, end: 19.92 }], readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(1_000_000_000, now)
  };
}

test("the field film whose source outruns its density starts at once though its tail has no map", () => {
  // 396 856 B/s against a density of 256 640 B/s: every byte is here before it plays.
  const answer = predictPlaybackReadiness(fieldFilm({ rate: 396_856 }));
  assert.equal(answer.delaySeconds, 0);
  assert.equal(answer.ready, true, answer.reason);
});

test("the field film whose source is slower than its density waits for the bytes the page does not hold, at the file's density", () => {
  // From the page's four whole pieces (16 s) to the end of the film: the file's density over 3 148 s, at 200 000 B/s,
  // less the 3 164 s of film that plays meanwhile. The bytes of a piece are rounded up to 4 096-byte torrent pieces.
  const answer = predictPlaybackReadiness(fieldFilm({ rate: 200_000 }));
  const expected = 812_021_394 / 3_164 * (3_164 - 16) / 200_000 - 3_164;
  assert.ok(Number.isFinite(answer.delaySeconds), `${answer.delaySeconds}`);
  assert.ok(answer.delaySeconds > 0);
  assert.ok(Math.abs(answer.delaySeconds - expected) < 0.1, `${answer.delaySeconds} s against ${expected} s`);
});

test("a partly mapped source is one density-priced entry that counts its mapped and unmapped pieces", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ mapTail: false, mappedTail: [1] }));
  const entries = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(entries.length, 1, JSON.stringify(entries));
  assert.equal(entries[0].addressed, false);
  assert.equal(entries[0].mappedSegments, 1);
  assert.equal(entries[0].unmappedSegments, 2);
  assert.equal(entries[0].mappedSegments + entries[0].unmappedSegments, UNFINISHED_TAIL_PIECES);
});

test("tail pieces the profile does not list count as unmapped", () => {
  // The profile lists piece 1 only, with its map; pieces 2 and 3 remain unfinished and are not listed.
  const answer = predictPlaybackReadiness(variableDensityFilm({ listed: [1] }));
  const entries = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(entries.length, 1, JSON.stringify(entries));
  assert.equal(entries[0].addressed, false);
  assert.equal(entries[0].mappedSegments, 1);
  assert.equal(entries[0].unmappedSegments, 2);
});

test("the pieces of two tracks that read one source are counted for each track", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ trackCount: 2, mapTail: false, mappedTail: [1] }));
  const entries = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(entries.length, 1, JSON.stringify(entries));
  assert.equal(entries[0].mappedSegments, 2);
  assert.equal(entries[0].unmappedSegments, 4);
});

test("a tail without source identities is unavailable, naming the track, its first unfinished piece and the tail", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ identifySource: false, mapTail: false }));
  assert.equal(answer.reason, "source-measurement-unavailable");
  assert.equal(answer.ready, false);
  assert.equal(answer.delaySeconds, null);
  assert.deepEqual(answer.unavailableSource, { trackId: "track-0", segmentIndex: 1, phase: "tail" });
});

test("a density-priced tail is held to the room for source bytes: one byte short of its stock refuses, its stock fits", () => {
  const roomy = predictPlaybackReadiness(variableDensityFilm({ mapTail: false, rate: 500, storage: 1_000_000 }));
  assert.equal(roomy.reason, "minimum-safe-delay");
  const stock = roomy.cushionBytes;
  // The tail is 9 750 bytes at the file's density; the start holds what has arrived by then.
  assert.ok(stock > 0 && stock <= 9_750, `a stock of ${stock} bytes`);
  const fits = predictPlaybackReadiness(variableDensityFilm({ mapTail: false, rate: 500, storage: stock }));
  assert.equal(fits.reason, "minimum-safe-delay", "a room equal to the stock holds it");
  const short = predictPlaybackReadiness(variableDensityFilm({ mapTail: false, rate: 500, storage: stock - 1 }));
  assert.equal(short.reason, "cushion-exceeds-storage");
  assert.equal(short.ready, false);
  assert.equal(short.delaySeconds, null);
  assert.equal(short.cushionBytes, stock);
  assert.equal(short.storageBytes, stock - 1);
});

test("a tail without source identities names its track by its id, or by its place when the track has none", () => {
  const named = variableDensityFilm({ identifySource: false, mapTail: false });
  named.tracks[0].id = "picture";
  assert.equal(predictPlaybackReadiness(named).unavailableSource.trackId, "picture");
  const unnamed = variableDensityFilm({ identifySource: false, mapTail: false });
  unnamed.tracks = unnamed.tracks.map(({ id, ...track }) => track);
  const answer = predictPlaybackReadiness(unnamed);
  assert.equal(answer.reason, "source-measurement-unavailable");
  assert.deepEqual(answer.unavailableSource, { trackId: "track-0", segmentIndex: 1, phase: "tail" });
});

test("the stock a density-priced tail asks the room for counts the bytes already held beyond the near window", () => {
  const held = 2_000;
  const film = variableDensityFilm({ mapTail: false, rate: 500, storage: 1_000_000 });
  film.sources[0].residence = [{ start: 4_000, end: 4_000 + held, location: "memory" }];
  const answer = predictPlaybackReadiness(film);
  assert.equal(answer.reason, "minimum-safe-delay");
  const part = answer.tail.find(entry => entry.sourceId === "source");
  assert.ok(Math.abs(part.totalBytes - part.missingBytes - held) < 1e-6, "the held bytes are the stock's already-here part");
  assert.ok(answer.cushionBytes >= held, `${answer.cushionBytes} bytes of cushion against ${held} held`);
});

test("the near-tail boundary neither repeats nor drops the next mapped source pieces", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ lookaheadSeconds: 6 }));
  const tailSource = answer.tail.filter(part => part.sourceId === "source");
  assert.equal(tailSource.reduce((sum, part) => sum + part.totalBytes, 0), 11_000);
  assert.ok(tailSource.every(part => part.start >= 2_000));
});

test("the exact schedule covers the entire remaining film when the horizon reaches its end", () => {
  const answer = predictPlaybackReadiness(variableDensityFilm({ lookaheadSeconds: 12 }));
  assert.equal(answer.tail.length, 0);
  assert.equal(answer.reason, "minimum-safe-delay");
  assert.ok(Number.isFinite(answer.delaySeconds));
});

test("the saved 3,600-second suffix counterexample stays at the first-piece completion", () => {
  const now = 1_000_000, piece = 4, duration = 3_600, count = duration / piece;
  const answer = predictPlaybackReadiness({
    now, positionSeconds: 0, durationSeconds: duration, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: true, fileOffset: 0, fileLength: 1, pieceLength: PIECE_BYTES,
      residence: [], downloadForecast: { ranges: [] } }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000, readings: summaryOf(1.5, now),
      segments: Array.from({ length: count }, (_, index) => ({ index, startSeconds: index * piece,
        endSeconds: (index + 1) * piece })),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(12_000_000, now)
  });
  assert.equal(answer.reason, "minimum-safe-delay");
  assert.ok(Math.abs(answer.delaySeconds - 5.333333333333333) < 1e-9, `${answer.delaySeconds} s`);
});

// What the forecast of `tailFilm` gave before the arrival index (commit fcac96b1,
// fixtures/tail-film-forecast.json.md): two tracks read one source up and down
// the file, so the tail's unique pieces come in deadline order and not in address
// order, with the torrent thread's plan above every one of them.
//
// The answer is compared on the keys of the recording, at the top level: a key the
// forecast gained after the recording (torrent-tv/meta#257 adds `resourceAllocation`,
// `capacityShare`, `capacityKnown` and `penaltyMeasured`) is not compared, and any
// change in a recorded value still fails. `holdingBy.stage` ("window" or "tail", design 4.7.9 of the same change) is such a key one level
// down: it is left out of the comparison and a test of its own asserts its value beside each recording.
const recordedTailFilm = JSON.parse(readFileSync(new URL("./fixtures/tail-film-forecast.json", import.meta.url), "utf8"));
const withoutStage = holdingBy => { if (!holdingBy) return holdingBy; const { stage, ...recordedFields } = holdingBy; return recordedFields; };
const onRecordedKeys = (answer, recorded) => Object.fromEntries(Object.keys(recorded).map(key =>
  [key, key === "holdingBy" ? withoutStage(answer[key]) : answer[key]]));

test("a source with planned arrivals above its tail, read by two tracks in different orders, gives the forecast it gave before the arrival index",
  () => {
    const recorded = recordedTailFilm["planned-above-the-tail"];
    const answer = predictPlaybackReadiness(tailFilm({ tailPieces: 11 }));
    assert.deepStrictEqual(onRecordedKeys(answer, recorded), recorded);
  });

test("the recorded hold of a source with planned arrivals above its tail is a hold of the near window", () => {
  assert.equal(predictPlaybackReadiness(tailFilm({ tailPieces: 11 })).holdingBy.stage, "window", "the delivery of piece 0");
});

test("the same source with planned arrivals inside the tail as well gives the forecast it gave before the arrival index",
  () => {
    const recorded = recordedTailFilm["planned-above-and-inside-the-tail"];
    const answer = predictPlaybackReadiness(tailFilm({ tailPieces: 11, plannedInside: true }));
    assert.deepStrictEqual(onRecordedKeys(answer, recorded), recorded);
  });

test("the recorded hold of the same source with planned arrivals inside its tail is a hold of the tail", () => {
  assert.equal(predictPlaybackReadiness(tailFilm({ tailPieces: 11, plannedInside: true })).holdingBy.stage, "tail", "the source of tail piece 4");
});

test("a missing tail cannot be supplied by a past rate when the last delivering peer has left", () => {
  const { input } = film(randomFrom(7), { tracks: 1, lookaheadSeconds: 8 });
  const source = input.sources[0];
  const near = input.tracks[0].segments.filter(segment =>
    segment.startSeconds < input.positionSeconds + input.lookaheadSeconds);
  const end = near.at(-1).sourceInputs[0].ranges[0].end;
  source.residence = [{ start: 0, end, location: "memory" }];
  source.hasDeliveringPeer = true;
  assert.ok(Number.isFinite(predictPlaybackReadiness(input).delaySeconds));
  source.hasDeliveringPeer = false;
  const stopped = predictPlaybackReadiness(input);
  assert.equal(stopped.delaySeconds, null);
  assert.equal(stopped.reason, "service-not-advancing");
  assert.equal(stopped.unavailableSource.phase, "tail");
});

// torrent-tv/meta#503, AC-15, design "Facts" item 5: 3,600 s in pieces of 10 s and 1 MB, the first 11 made, a near
// window of 120 s, copied at 1 MB/s in runs of at most 4 MB, opened in 1 s and encoded at 4x.
const RUN_BYTES = 4_000_000;
const PAST_WINDOW_BYTE = 12_000_000;

/** The forecast of that film with the first `mapped` of its 348 pieces past the window mapped, and each copy past the window it asked to split. */
function partlyMapped(mapped, runBytes = RUN_BYTES) {
  const now = 1_000_000;
  const copies = [];
  const segments = Array.from({ length: 360 }, (_, index) => ({ index, startSeconds: index * 10, endSeconds: (index + 1) * 10,
    ...(index < 12 + mapped
      ? { sourceInputs: [{ sourceId: "source", ranges: [{ start: index * 1_000_000, end: (index + 1) * 1_000_000 }] }] } : {}) }));
  const made = Array.from({ length: 11 }, (_, index) => index);
  const input = { ...packetRunFacts().input, path: "original-copy", copyBytesPerSecond: 1_000_000, stretchBytes: runBytes,
    claimOf: sharedClaimOf([]),
    copySplitAt: stretch => {
      const bytes = stretch.reduce((sum, { first, last }) => sum + last - first + 1, 0);
      if (stretch.every(({ first }) => first >= PAST_WINDOW_BYTE)) copies.push(bytes);
      return splitWithoutCommonRanges(stretch);
    } };
  const answer = predictPlaybackReadiness({
    now, positionSeconds: 0, durationSeconds: 3_600, bufferedAheadSeconds: 0, reserveSeconds: 0, lookaheadSeconds: 120,
    sources: [{ id: "source", complete: true, fileOffset: 0, fileLength: 360_000_000, pieceLength: PIECE_BYTES,
      residence: [], downloadForecast: { ranges: [] } }],
    tracks: [{ id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts({ openSeconds: 1, input }),
      bitsPerMediaSecond: 800_000, readings: summaryOf(4, now), segments,
      tailSegments: segments.filter(segment => segment.startSeconds >= 120), readySegmentIndices: made,
      segmentSizesBytes: new Map(made.map(index => [index, 1_000_000])) }],
    // A link so fast that the transfer adds no time to the wait.
    linkReadings: summaryOf(1e30, now)
  });
  return { answer, copies };
}

for (const mapped of [348, 4, 0]) {
  test(`a film with ${mapped} of 348 pieces past the window mapped starts at once`,
    () => {
      const { answer } = partlyMapped(mapped);
      // The link's own time for the bytes is not 0, so the delay is compared within a microsecond.
      assert.ok(answer.delaySeconds < 1e-6, `${answer.delaySeconds} s: ${JSON.stringify(answer.holdingBy)}`);
    });
}

test("the rest of a part-mapped film is cut into runs within the stretch bound that copy the same bytes as a fully mapped one",
  () => {
    const total = copies => copies.reduce((sum, bytes) => sum + bytes, 0);
    const whole = partlyMapped(348).copies;
    const part = partlyMapped(4).copies;
    assert.ok(Math.max(...part) <= RUN_BYTES, `a run of ${Math.max(...part)} bytes against ${RUN_BYTES}`);
    assert.equal(total(part), total(whole));
  });

test("a run of pieces without a map counts every byte of each against the stretch bound", () => {
  // One byte under four pieces: a run holds three.
  const { copies } = partlyMapped(4, RUN_BYTES - 1);
  assert.equal(Math.max(...copies), 3_000_000);
});
