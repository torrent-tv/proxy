/**
 * @file A list that grows with the film, the stream or a period is not passed
 * as the arguments of a call (torrent-tv/meta#239, growing-lists-not-spread).
 *
 * `Math.max(0, ...list)` and `list.push(...other)` put every value on the call
 * stack, and a call takes only so many: 124 874 values threw `RangeError` on
 * Node v24.23.0. The forecast of a film whose unfinished tail touches more
 * torrent pieces than that (the field film of 812 021 394 bytes with pieces of
 * 1 000 bytes touches up to 812 022) threw instead of answering.
 *
 * The limit is found in the check by doubling a list until the call throws
 * (`helpers/argument-limit.js`), never written down. Every list here is built
 * in memory, so the whole file runs in about a second. Nothing here reaches a
 * torrent: the film, the store's directory, the packet index and the clock are
 * plain values.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { RateTrend } from "../../services/viewer/playback-readiness.js";
import { SegmentInputs } from "../../services/media/SegmentInputs.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { describeShares } from "../../services/storage/processor-report.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { encoderCaptureOf } from "../../services/server/ViewerRequests.js";
import { pastTheArgumentLimit } from "./helpers/argument-limit.js";
import { recordingLogger } from "./helpers/logger.js";
import { RANGE_COST } from "./helpers/joined-ranges.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { predictWithReleasedDemand as predictPlaybackReadiness } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";

const NOW = 1_000_000;

function summaryOf(value) {
  const trend = new RateTrend();
  trend.add(NOW - 2000, value);
  trend.add(NOW, value);
  return trend.snapshot();
}

/** The film of the field check of 2026-12-21: its bytes and its 792 segments (`unmapped-tail-delay`). */
const FIELD_FILE_BYTES = 812_021_394;
const FIELD_SEGMENTS = 792;
const SEGMENT_SECONDS = 6;
/** The forecast's near window: the pieces before it are scheduled one by one, the tail's are checked at their deadlines. */
const NEAR_WINDOW_SECONDS = 120;
const FIELD_SECONDS = FIELD_SEGMENTS * SEGMENT_SECONDS;

const fieldByteAt = seconds => Math.round(seconds * FIELD_FILE_BYTES / FIELD_SECONDS);

/**
 * The field film with every segment's source map stated (a fully mapped tail),
 * read from one source whose torrent pieces are `pieceBytes` long, arriving at
 * `rateFactor` times the speed the film plays at.
 */
function fieldFilm({ pieceBytes, rateFactor }) {
  const segments = Array.from({ length: FIELD_SEGMENTS }, (_, place) => ({
    index: place, startSeconds: place * SEGMENT_SECONDS, endSeconds: (place + 1) * SEGMENT_SECONDS,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: fieldByteAt(place * SEGMENT_SECONDS),
      end: fieldByteAt((place + 1) * SEGMENT_SECONDS) }] }]
  }));
  const bytesPerSecond = FIELD_FILE_BYTES / FIELD_SECONDS;
  return {
    now: NOW, positionSeconds: 0, durationSeconds: FIELD_SECONDS, bufferedAheadSeconds: 0, reserveSeconds: 0,
    lookaheadSeconds: NEAR_WINDOW_SECONDS,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: FIELD_FILE_BYTES, pieceLength: pieceBytes,
      residence: [], downloadForecast: { ranges: [] }, downloadRateReadings: summaryOf(bytesPerSecond * rateFactor) }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 0, ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000, readings: summaryOf(50), segments,
      tailSegments: segments.filter(segment => segment.startSeconds >= NEAR_WINDOW_SECONDS),
      readySegmentIndices: [], segmentSizesBytes: new Map()
    }],
    linkReadings: summaryOf(1_000_000_000)
  };
}

/** The piece length at which the field film's tail touches `pieces` pieces at least. */
const pieceBytesForTail = pieces => Math.floor((FIELD_FILE_BYTES - fieldByteAt(NEAR_WINDOW_SECONDS)) / pieces);

/** One piece for each segment: the pieces are as many as the segments, far below any limit. */
const ONE_PIECE_PER_SEGMENT = Math.round(FIELD_FILE_BYTES / FIELD_SEGMENTS);

/** The largest constraint the forecast says it is held by: the time its piece comes, less the media before it. */
const heldDelay = answer => answer.holdingBy.atSeconds - answer.holdingBy.aheadSeconds;

test("a tail of twice the argument limit's pieces, arriving faster than the film plays, gives the reason and a finite delay of the same film with one piece per segment",
  { timeout: 30_000 }, () => {
    const pieces = pastTheArgumentLimit();
    const narrow = predictPlaybackReadiness(fieldFilm({ pieceBytes: ONE_PIECE_PER_SEGMENT, rateFactor: 4 }));
    const wide = predictPlaybackReadiness(fieldFilm({ pieceBytes: pieceBytesForTail(pieces), rateFactor: 4 }));
    assert.ok(wide.tail.every(part => part.uniquePieces >= 1) && wide.tail.reduce((sum, part) => sum + part.uniquePieces, 0) >= pieces,
      "the tail touches the pieces the check built");
    assert.equal(wide.reason, narrow.reason);
    assert.ok(Number.isFinite(wide.delaySeconds), `${wide.delaySeconds} seconds`);
  });

test("the delay of a tail of twice the argument limit's pieces is the largest constraint, whichever piece it comes from",
  { timeout: 30_000 }, () => {
    const answer = predictPlaybackReadiness(fieldFilm({ pieceBytes: pieceBytesForTail(pastTheArgumentLimit()), rateFactor: 4 }));
    assert.ok(Number.isFinite(answer.delaySeconds), `${answer.delaySeconds} seconds`);
    assert.ok(answer.delaySeconds > 0, "the film is not held back by nothing");
    assert.ok(Math.abs(answer.delaySeconds - heldDelay(answer)) < 1e-9,
      `${answer.delaySeconds} seconds against the held constraint ${heldDelay(answer)}`);
  });

test("a source that comes slower than the film plays is held by the last piece of a tail of twice the argument limit's pieces",
  { timeout: 30_000 }, () => {
    // Bytes come at half the speed the film plays: the last byte is there at twice the film's length, and the start
    // waits for the film's length. Each piece comes later than the one before, so no piece but the last holds it.
    const answer = predictPlaybackReadiness(fieldFilm({ pieceBytes: pieceBytesForTail(pastTheArgumentLimit()), rateFactor: 0.5 }));
    assert.equal(answer.reason, "minimum-safe-delay");
    assert.equal(answer.holdingBy.kind, "source");
    assert.equal(answer.holdingBy.stage, "tail");
    assert.equal(answer.holdingBy.segment, FIELD_SEGMENTS - 1);
    assert.ok(Math.abs(answer.delaySeconds - FIELD_SECONDS) < 0.01, `${answer.delaySeconds} seconds against ${FIELD_SECONDS}`);
  });

test("a tail of twice the argument limit's pieces that all come long before they are needed gives no delay and no holding constraint",
  { timeout: 30_000 }, () => {
    // 100 seconds are already buffered and the source comes 1000 times faster than the film plays: every constraint is
    // below zero, and the delay is the largest of 0 and them.
    const answer = predictPlaybackReadiness({ ...fieldFilm({ pieceBytes: pieceBytesForTail(pastTheArgumentLimit()), rateFactor: 1000 }),
      bufferedAheadSeconds: 100 });
    assert.equal(answer.reason, "trajectory-safe-now");
    assert.equal(answer.delaySeconds, 0);
  });

/** A track of `count` segments with the near window as long as the film and its first piece without served ranges. */
function trackOfSegments(count, segmentCount) {
  const segments = Array.from({ length: count }, (_, place) => ({
    index: place, startSeconds: place * 4, endSeconds: place * 4 + 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: place * 4, end: place * 4 + 4 }] }],
    // The first piece has no served interval, so the forecast stops at "first-required-media-ranges-unavailable"
    // once it has the track's geometry: the work that follows is not what this check measures.
    ...(place === 0 ? { mediaRanges: { timescale: 1000n, ranges: [] } } : {})
  }));
  return {
    now: NOW, positionSeconds: 0, durationSeconds: count * 4, bufferedAheadSeconds: 0, bufferLimitSeconds: 8,
    reserveSeconds: 4, lookaheadSeconds: count * 4 + 1,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: 1, readings: [] }],
    tracks: [{
      id: "video", sourceIds: ["source"], processedSeconds: 4, ...packetRunFacts(), bitsPerMediaSecond: 80,
      readings: [{ at: NOW - 1000, value: 2 }, { at: NOW, value: 2 }], segmentCount,
      segments, readySegmentIndices: [0], segmentSizesBytes: new Map([[0, 40]])
    }],
    linkReadings: [{ at: NOW - 1000, value: 320 }, { at: NOW, value: 320 }]
  };
}

test("a track of more segments than the argument limit, whose count the page did not state as a number, is forecast like a short one",
  { timeout: 30_000 }, () => {
    // `segmentCount` that is not a safe integer is the case in which the forecast counts the segments itself.
    const short = predictPlaybackReadiness(trackOfSegments(4, Number.NaN));
    const long = predictPlaybackReadiness(trackOfSegments(pastTheArgumentLimit(), Number.NaN));
    assert.equal(short.reason, "first-required-media-ranges-unavailable");
    assert.equal(long.reason, short.reason);
    assert.equal(long.delaySeconds, short.delaySeconds);
  });

const SEGMENT_STORE_KEY = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * A store whose one output has the given numbers in what it has read of its directory, in the order given. A directory
 * of so many pieces would take as many files, each named by five digits at most, which the format cannot name past
 * 99 999; what the store has read is the record `refresh` returns, one it keeps and updates in place (`HeldContents`).
 * The paths in it are not on the disk: removing a piece asks the disk for its size and removes nothing, as for a
 * file that is gone.
 */
function storeHoldingNumbers(t, numbers, unproven) {
  const root = mkdtempSync(path.join(os.tmpdir(), "growing-lists-"));
  const store = new SegmentStore({ root, logger: recordingLogger() });
  t.after(() => { store.dropAll("the check is over"); rmSync(root, { recursive: true, force: true }); });
  store.useFormat(SEGMENT_STORE_KEY, fmp4Format);
  store.directoryFor(SEGMENT_STORE_KEY);
  const held = store.refresh(SEGMENT_STORE_KEY);
  for (const index of numbers) {
    const file = path.join(root, `not-on-the-disk-${index}`);
    held.byNumber.set(index, file);
    held.physical.set(index, { file, size: 16, media: null, proof: null, required: false });
    held.sizes.set(index, 16);
    held.bytes += 16;
  }
  held.unproven = unproven;
  return { store, held };
}

/** A store whose one output has every number from 0 to `highest`. */
function storeHolding(t, highest) {
  return storeHoldingNumbers(t, Array.from({ length: highest + 1 }, (_, index) => index), highest);
}

test("the highest piece of an output holding more pieces than the argument limit is removed: the store names the one below it as the highest",
  { timeout: 30_000 }, t => {
    const highest = pastTheArgumentLimit();
    const { store, held } = storeHolding(t, highest);
    store.remove(SEGMENT_STORE_KEY, highest, "the check asked for it");
    assert.equal(held.byNumber.has(highest), false, "the piece is gone from what the store holds");
    assert.equal(held.unproven, highest - 1);
  });

test("a piece that is not the highest is removed from an output holding more pieces than the argument limit: the highest stays", t => {
  const highest = pastTheArgumentLimit();
  const { store, held } = storeHolding(t, highest);
  store.remove(SEGMENT_STORE_KEY, highest - 1, "the check asked for it");
  assert.equal(held.byNumber.has(highest - 1), false, "the piece is gone from what the store holds");
  assert.equal(held.unproven, highest);
});

test("the only piece of an output is removed: the store names -1 as the highest, as it does for an output with no piece", t => {
  const { store, held } = storeHoldingNumbers(t, [0], 0);
  store.remove(SEGMENT_STORE_KEY, 0, "the check asked for it");
  assert.equal(held.byNumber.size, 0);
  assert.equal(held.unproven, -1);
});

test("the highest piece of an output whose pieces are held in no order and with gaps is removed: the store names the highest of the rest",
  t => {
    // Neither the last piece held (4) nor the number below the removed one (8) is the highest of what is left (7).
    const { store, held } = storeHoldingNumbers(t, [7, 2, 9, 4], 9);
    store.remove(SEGMENT_STORE_KEY, 9, "the check asked for it");
    assert.equal(held.unproven, 7);
  });

test("the highest piece of an output holding two pieces is removed: the store names the other as the highest", t => {
  const { store, held } = storeHolding(t, 1);
  store.remove(SEGMENT_STORE_KEY, 1, "the check asked for it");
  assert.equal(held.unproven, 0);
});

/** A packet index that gives each track the ranges it was told to, as `PacketIndex.inputFor` does for a window. */
function indexGiving(rangesOf) {
  return { inputFor: ({ trackId }) => ({ kind: "result", ranges: rangesOf[trackId] }) };
}

/** From the start of a two-byte range to the start of the next, so that the gap is more than a range costs. */
const APART = RANGE_COST + 3;

test("the byte ranges of an input of more ranges than the argument limit are all returned, in order",
  { timeout: 30_000 }, () => {
    const count = pastTheArgumentLimit();
    // Two tracks interleaved, further apart than a range costs, so that none merges with its neighbour.
    const video = Array.from({ length: count }, (_, place) => [2 * APART * place, 2 * APART * place + 1]);
    const audio = Array.from({ length: count }, (_, place) => [2 * APART * place + APART, 2 * APART * place + APART + 1]);
    const inputs = new SegmentInputs({ index: indexGiving({ 1: video, 2: audio }),
      tracks: [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }] });
    const input = inputs.forInterval({ from: 0, to: 1 });
    assert.equal(input.kind, "result");
    assert.equal(input.ranges.length, 2 * count);
    assert.deepEqual(input.ranges.slice(0, 4), [0, 1, 2, 3].map(place => [APART * place, APART * place + 1]));
    assert.deepEqual(input.ranges.at(-1), [APART * (2 * count - 1), APART * (2 * count - 1) + 1]);
    assert.deepEqual(input.ranges, video.flatMap((range, place) => [range, audio[place]]));
  });

test("the byte ranges of an input of few ranges are returned in order",  () => {
  const [first, second, third] = [[0, 1], [APART, APART + 1], [2 * APART, 2 * APART + 1]];
  const inputs = new SegmentInputs({ index: indexGiving({ 1: [first, third], 2: [second] }),
    tracks: [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }] });
  assert.deepEqual(inputs.forInterval({ from: 0, to: 1 }).ranges, [first, second, third]);
});

test("a period of more publications than the argument limit reports the largest map in its line",
  { timeout: 30_000 }, async () => {
    const lines = [];
    const clock = { at: 0 };
    const maps = new DownloadMaps({ logger: recordingLogger(line => lines.push(line)), now: () => clock.at, publish: () => ({ appliedMs: 12 }) });
    const publications = pastTheArgumentLimit();
    const biggest = 9;
    // Every map is another map (its bytes move), three zones each, but one of nine: the largest of a period is that one.
    const zones = (place, count) => Array.from({ length: count }, (_, zone) => ({ byteStart: place * 100 + zone * 10,
      byteEnd: place * 100 + zone * 10 + 9, priority: 100, deadlineAt: 1_000 }));
    for (let place = 0; place < publications; place++) {
      await maps.native({ sourceKey: "source", fileIndex: 0, zones: zones(place, place === 1_000 ? biggest : 3) });
    }
    assert.equal(lines.length, 0, "nothing is said before the period ends");
    clock.at = 60_000;
    await maps.native({ sourceKey: "source", fileIndex: 0, zones: zones(publications, 3) });
    assert.equal(lines.length, 1);
    assert.match(lines[0], new RegExp(`source:0: ${publications + 1} sent and 0 unchanged not sent in 60\\.0s; zones median 3 max ${biggest};`));
    assert.match(lines[0], /delivered median 0ms max 0ms/);
    assert.match(lines[0], /applied in the torrent thread median 12ms max 12ms/);
  });

test("a period of few publications reports the largest map in its line", async () => {
  const lines = [];
  const clock = { at: 0 };
  const maps = new DownloadMaps({ logger: recordingLogger(line => lines.push(line)), now: () => clock.at, publish: () => ({ appliedMs: 12 }) });
  const zones = (place, count) => Array.from({ length: count }, (_, zone) => ({ byteStart: place * 100 + zone * 10,
    byteEnd: place * 100 + zone * 10 + 9, priority: 100, deadlineAt: 1_000 }));
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: zones(0, 3) });
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: zones(1, 9) });
  clock.at = 60_000;
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: zones(2, 3) });
  assert.match(lines[0], /source:0: 3 sent and 0 unchanged not sent in 60\.0s; zones median 3 max 9;/);
});

test("a period whose applied times are all below zero, the clock having stepped back, reports the largest of them", async () => {
  const lines = [];
  const clock = { at: 0 };
  const maps = new DownloadMaps({ logger: recordingLogger(line => lines.push(line)), now: () => clock.at, publish: () => ({ appliedMs: -4 }) });
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: [{ byteStart: 0, byteEnd: 9, priority: 100, deadlineAt: 1_000 }] });
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: [{ byteStart: 10, byteEnd: 19, priority: 100, deadlineAt: 1_000 }] });
  clock.at = 60_000;
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: [{ byteStart: 20, byteEnd: 29, priority: 100, deadlineAt: 1_000 }] });
  assert.match(lines[0], /applied in the torrent thread median -4ms max -4ms/);
});

test("a period in which no map was applied says n/a for the applied figures", async () => {
  const lines = [];
  const clock = { at: 0 };
  const maps = new DownloadMaps({ logger: recordingLogger(line => lines.push(line)), now: () => clock.at, publish: () => ({}) });
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: [{ byteStart: 0, byteEnd: 9, priority: 100, deadlineAt: 1_000 }] });
  clock.at = 60_000;
  await maps.native({ sourceKey: "source", fileIndex: 0, zones: [{ byteStart: 10, byteEnd: 19, priority: 100, deadlineAt: 1_000 }] });
  assert.match(lines[0], /applied in the torrent thread median n\/ams max n\/ams \(0ms in all\)/);
});

test("a reporting period of more seconds than the argument limit says the highest second of each share",
  { timeout: 30_000 }, () => {
    const count = pastTheArgumentLimit();
    // Every second is the same but one, which is the highest of its share and sits in the middle of the period.
    const usual = { process: 0.5, main: 0.2, worker: 0.1, other: 0.05, ffmpeg: 1.5 };
    const highest = { process: 0.9, main: 0.3, worker: 0.4, other: 0.07, ffmpeg: 2.5 };
    const seconds = Array.from({ length: count }, (_, place) => place === count / 2 ? highest : usual);
    assert.equal(describeShares(seconds),
      `process 50% (highest second 90%), main 20% (highest second 30%), worker 10% (highest second 40%), ` +
      `other 5% (highest second 7%), ffmpeg 150% (highest second 250%) of a core over ${count}s`);
  });

test("a reporting period of few seconds says the highest second of each share", () => {
  const seconds = [{ process: 0.5, main: 0.2, worker: 0.1, other: 0.05, ffmpeg: 1.5 },
    { process: 0.9, main: 0.3, worker: 0.4, other: 0.07, ffmpeg: 2.5 }];
  assert.equal(describeShares(seconds),
    "process 70% (highest second 90%), main 25% (highest second 30%), worker 25% (highest second 40%), " +
    "other 6% (highest second 7%), ffmpeg 200% (highest second 250%) of a core over 2s");
});

test("the logger does not spread a list into push: a closed entry gives one line or none, not an array",
  () => {
    const code = codeOf(sourceOf("utils/logger.js"));
    assert.doesNotMatch(code, /\bpush\(\s*\.\.\./, "utils/logger.js holds a push(...list) spread");
  });

test("the encoder captures of a window of more readings than the argument limit give the least start and the greatest end",
  { timeout: 30_000 }, () => {
    const count = pastTheArgumentLimit();
    const captures = Array.from({ length: count }, (_, revision) => ({ owner: "proxy-encoder", clock: "performance",
      clockEpoch: performance.timeOrigin, startedAt: 1000 + revision, completedAt: 2000 + revision, revision,
      validity: "valid", unknownReason: null }));
    const capture = encoderCaptureOf(captures, [], "wait-one", 4);
    assert.equal(capture.validity, "valid");
    assert.equal(capture.startedAt, 1000);
    assert.equal(capture.completedAt, 2000 + count - 1);
  });

// The two lists below grow with the tracks of a file. A list of that many tracks cannot be read to its use in a check:
// every track is read against every other, so the source is looked at, as for the logger (torrent-tv/meta#582).

test("the ends of a Matroska file's tracks and the starts of its subtitle clusters are not spread into Math.max and Math.min",
  () => {
    const code = codeOf(sourceOf("services/media/container/MatroskaContainer.js"));
    assert.doesNotMatch(code, /Math\.max\(\s*\.\.\.ends\b/, "MatroskaContainer.js spreads the tracks' ends into Math.max");
    assert.doesNotMatch(code, /Math\.min\(\s*\.\.\.starts\b/, "MatroskaContainer.js spreads the clusters' starts into Math.min");
  });
