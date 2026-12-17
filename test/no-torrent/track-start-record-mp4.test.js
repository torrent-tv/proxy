/**
 * @file Where an MP4 track's first frame is presented, and the timeline start
 * that follows from the video track's (torrent-tv/meta#502, OpenSpec change
 * `track-start-record`).
 *
 * Fixtures are built byte by byte (`helpers/mp4-movie.js`): the Wild party shape
 * (measured 2026-12-16) and the Firefly S01E03 shape (measured 2026-08-19), both
 * with no edit list and a positive composition offset on the first sample. No
 * ffmpeg and no torrent: the files are parsed as data.
 *
 * A test marked `todo` fails on `origin/main` for the reason its AC names; one
 * with no marker passes there and says what it keeps unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { admitInput } from "../../services/encode/AdmittedInput.js";
import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { firefly, movieFile, readerOf, wildParty } from "./helpers/mp4-movie.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const WILD_VIDEO_START = 4 / 60;
const FIREFLY_VIDEO_START = 2002 / 24000;
const FIREFLY_AUDIO_START = 1024 / 48000;
const AUDIO_FRAME = 1024 / 48000;
/** The movie length `wildParty()` states: 9040 ticks of 1/600 s. */
const WILD_MOVIE_SECONDS = 9040 / 600;
const EMPTY_EDIT_SECONDS = 0.13;

/** What the container states about a file; nothing else is read, so a damaged table cannot throw here. */
async function infoOf(bytes) {
  return new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readMediaInfo();
}

/** The container over a file and everything segment #0 reads from it. */
async function open(bytes) {
  const container = new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length });
  const info = await container.readMediaInfo();
  const keyframes = await container.readKeyframeIndex();
  const tracks = await container.readTracks();
  const index = await container.readPacketIndex();
  return { container, info, keyframes, tracks, index,
    video: tracks.find((track) => track.type === "video"), audio: tracks.find((track) => track.type === "audio") };
}

/** Segment #0 as the encode input resolves it: the grid from the media info, then the interval of segment 0. */
function segmentZero(opened, startTime = opened.info.startTimeSeconds) {
  const grid = computeCutGrid({ useKeyframeGrid: true, durationSeconds: opened.info.durationSeconds, segDur: 4,
    keyframeTimes: opened.keyframes.times, startTime });
  const timeline = new Timeline({ boundaries: grid.boundaries, sourceTimes: grid.sourceTimes, cutGrid: "keyframe" });
  return { ...grid, interval: timeline.sourceInterval(0, 0, startTime) };
}

// ---------------------------------------------------------------------------
// AC-2: the table and the start
// ---------------------------------------------------------------------------

test("the Wild party video track starts at its first presented sample and the audio track at 0", { todo: "AC-2" }, async () => {
  const { info } = await open(wildParty());
  assert.deepEqual(info.trackStarts, [
    { trackNumber: 1, type: "video", startSeconds: WILD_VIDEO_START, source: "first-sample" },
    { trackNumber: 2, type: "audio", startSeconds: 0, source: "first-sample" }
  ]);
});

test("the Wild party timeline starts where the video track starts, and says how that was read", { todo: "AC-2" }, async () => {
  const { info } = await open(wildParty());
  assert.equal(info.startTimeSeconds, WILD_VIDEO_START);
  assert.equal(info.startTimeSource, "first-sample");
});

test("the Wild party duration is the mvhd duration less the video start", { todo: "AC-2" }, async () => {
  const { info } = await open(wildParty());
  assert.ok(Math.abs(info.durationSeconds - (WILD_MOVIE_SECONDS - WILD_VIDEO_START)) < 1e-9, `duration was ${info.durationSeconds}`);
});

test("the media info, the keyframe index and the packet index agree on the Wild party's first presented frame", { todo: "AC-2" }, async () => {
  const { info, keyframes, index, video } = await open(wildParty());
  assert.equal(keyframes.times[0], WILD_VIDEO_START);
  assert.equal(index.boundsOf(video.trackNumber).start, WILD_VIDEO_START);
  assert.equal(info.startTimeSeconds, keyframes.times[0]);
  assert.equal(info.startTimeSeconds, index.boundsOf(video.trackNumber).start);
});

test("the Firefly S01E03 shape records the video at 2002/24000 and the audio at 1024/48000", { todo: "AC-2" }, async () => {
  const { info } = await open(firefly());
  assert.deepEqual(info.trackStarts, [
    { trackNumber: 1, type: "video", startSeconds: FIREFLY_VIDEO_START, source: "first-sample" },
    { trackNumber: 2, type: "audio", startSeconds: FIREFLY_AUDIO_START, source: "first-sample" }
  ]);
});

test("the Firefly S01E03 timeline starts at the video's entry, not the audio's", { todo: "AC-2" }, async () => {
  const { info, keyframes, index, video } = await open(firefly());
  assert.equal(info.startTimeSeconds, FIREFLY_VIDEO_START);
  assert.equal(info.startTimeSource, "first-sample");
  assert.equal(info.startTimeSeconds, keyframes.times[0]);
  assert.equal(info.startTimeSeconds, index.boundsOf(video.trackNumber).start);
});

test("a track's start is its earliest presented sample, which need not be the first one decoded", { todo: "AC-2" }, async () => {
  // Decode order I P B: the B (third decoded, dts 2) is presented at tick 2,
  // before the first sample's tick 4.
  const bytes = movieFile({ movieDuration: 10000, tracks: [{ id: 1, kind: "video", timescale: 60, durations: [[900, 1]],
    offsets: { version: 1, runs: [[1, 4], [1, 4], [898, 0]] }, sync: [1] }] });
  const info = await infoOf(bytes);
  assert.deepEqual(info.trackStarts, [{ trackNumber: 1, type: "video", startSeconds: 2 / 60, source: "first-sample" }]);
  assert.equal(info.startTimeSeconds, 2 / 60);
});

test("a track whose earliest sample is presented before 0 is recorded as 0", { todo: "AC-2" }, async () => {
  const bytes = movieFile({ movieDuration: 10000, tracks: [{ id: 1, kind: "video", timescale: 60, durations: [[900, 1]],
    offsets: { version: 1, runs: [[1, -3], [899, 0]] }, sync: [1] }] });
  const info = await infoOf(bytes);
  assert.deepEqual(info.trackStarts, [{ trackNumber: 1, type: "video", startSeconds: 0, source: "first-sample" }]);
  assert.equal(info.startTimeSeconds, 0);
});

// ---------------------------------------------------------------------------
// AC-3: segment #0 is accepted
// ---------------------------------------------------------------------------

test("the Wild party grid begins at the video start: boundary 0 on the player clock, the first keyframe on the file clock", { todo: "AC-3" }, async () => {
  const grid = segmentZero(await open(wildParty()));
  assert.equal(grid.boundaries[0], 0);
  assert.equal(grid.sourceTimes[0], WILD_VIDEO_START);
  assert.equal(grid.sourceTimes[1], 5);
});

test("the Wild party's later cuts are the keyframe less the start on the player clock, and the keyframe itself on the file clock", { todo: "AC-3" }, async () => {
  const grid = segmentZero(await open(wildParty()));
  assert.equal(grid.boundaries[1], Number((5 - WILD_VIDEO_START).toFixed(6)), "the player clock is rounded to six places");
  assert.equal(grid.sourceTimes[1], 5);
  assert.equal(grid.sourceTimes[2], 10);
});

test("segment #0 of the Wild party asks for the first keyframe's own time", { todo: "AC-3" }, async () => {
  const grid = segmentZero(await open(wildParty()));
  assert.deepEqual(grid.interval, { from: WILD_VIDEO_START, to: 5 });
});

test("segment #0 of the Wild party is accepted as a copy and begins at a keyframe at its start", { todo: "AC-3" }, async () => {
  const opened = await open(wildParty());
  const { interval } = segmentZero(opened);
  const input = opened.index.inputFor({ trackId: opened.video.trackNumber, ...interval, mode: "copy" });
  assert.equal(input.kind, "result", `refused: ${input.reason ?? ""} ${input.message ?? ""}`);
  assert.equal(input.packets[0].pts, interval.from);
  assert.equal(input.packets[0].keyframe, true);
});

test("segment #0 of the Wild party is accepted for transcoding and decodes from its start", { todo: "AC-3" }, async () => {
  const opened = await open(wildParty());
  const { interval } = segmentZero(opened);
  const input = opened.index.inputFor({ trackId: opened.video.trackNumber, ...interval, mode: "transcode" });
  assert.equal(input.kind, "result", `refused: ${input.reason ?? ""}`);
  assert.equal(input.decodeFrom, interval.from);
});

test("a grid that begins at 0 asks the Wild party for a time with no keyframe at or before it, and is refused", async () => {
  // The refusal of 2026-12-16 (torrent-tv/meta#502); passes on origin/main.
  const opened = await open(wildParty());
  const { interval } = segmentZero(opened, 0);
  assert.equal(interval.from, 0);
  for (const mode of ["copy", "transcode"]) {
    const input = opened.index.inputFor({ trackId: opened.video.trackNumber, ...interval, mode });
    assert.equal(input.kind, "terminal", mode);
    assert.equal(input.reason, "video-interval-has-no-decode-start", mode);
  }
});

test("segment #0 of the Firefly S01E03 shape is accepted as a copy from its first keyframe", { todo: "AC-3" }, async () => {
  const opened = await open(firefly());
  const { interval } = segmentZero(opened);
  const input = opened.index.inputFor({ trackId: opened.video.trackNumber, ...interval, mode: "copy" });
  assert.equal(input.kind, "result", `refused: ${input.reason ?? ""} ${input.message ?? ""}`);
  assert.equal(input.packets[0].pts, FIREFLY_VIDEO_START);
});

// ---------------------------------------------------------------------------
// AC-4: audio before the first picture
// ---------------------------------------------------------------------------

for (const [name, make, start] of [["Wild party", wildParty, WILD_VIDEO_START], ["Firefly S01E03", firefly, FIREFLY_VIDEO_START]]) {
  test(`${name}: a copied soundtrack begins at the packet presented at 0.064 s and drops every packet that ends before the picture`, { todo: "AC-4" }, async () => {
    const opened = await open(make());
    const { interval } = segmentZero(opened);
    assert.equal(interval.from, start);
    const input = opened.index.inputFor({ trackId: opened.audio.trackNumber, ...interval, mode: "copy" });
    assert.equal(input.kind, "result");
    assert.equal(input.packets[0].pts, 3072 / 48000);
    assert.ok(input.packets.every((packet) => packet.pts + packet.duration > interval.from), "no selected packet ends at or before the start");
  });

  test(`${name}: a transcoded soundtrack takes only the decoder's one preceding frame before the packet that holds the start`, { todo: "AC-4" }, async () => {
    const opened = await open(make());
    const { interval } = segmentZero(opened);
    const input = opened.index.inputFor({ trackId: opened.audio.trackNumber, ...interval, mode: "transcode" });
    assert.equal(input.kind, "result");
    // AAC declares one preroll frame: the packet at 0.042667 s precedes the one that holds the start.
    assert.equal(input.packets[0].pts, 2048 / 48000);
    assert.ok(input.packets.some((packet) => packet.pts === 3072 / 48000));
    assert.ok(input.packets.every((packet) => packet.pts + packet.duration > interval.from - AUDIO_FRAME), "nothing earlier than the preroll frame");
  });

  test(`${name}: admitted with the start as its shift, the first picture is at 0 and the sound is at most one frame before it`, { todo: "AC-4" }, async () => {
    const opened = await open(make());
    const { interval } = segmentZero(opened);
    const video = opened.index.inputFor({ trackId: opened.video.trackNumber, ...interval, mode: "copy" });
    const audio = opened.index.inputFor({ trackId: opened.audio.trackNumber, ...interval, mode: "copy" });
    assert.equal(video.kind, "result", `refused: ${video.reason ?? ""}`);
    assert.equal(audio.kind, "result");
    const source = { sourceKey: "source", fileIndex: 0, timeShiftSeconds: opened.info.startTimeSeconds,
      input: { ranges: [...video.ranges, ...audio.ranges],
        tracks: [{ track: opened.video, packets: video.packets }, { track: opened.audio, packets: audio.packets }] } };
    const admitted = await admitInput({ matroskaIdOf, sources: [source], reserve: () => () => {},
      readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.alloc(end - start + 1)) });
    assert.equal(admitted.kind, "result");
    try {
      assert.equal(admitted.tracks[0].packets[0].pts, 0);
      assert.ok(admitted.originSeconds >= -AUDIO_FRAME, `origin was ${admitted.originSeconds}`);
    } finally {
      admitted.release();
    }
  });
}

// ---------------------------------------------------------------------------
// AC-5: regressions. Each case has one test of the start the earlier rule
// gave (it passes on origin/main) and one of the table.
// ---------------------------------------------------------------------------

const EMPTY_EDIT = [[78, -1], [9040, 0]];
const VIDEO_AT_0 = { trackNumber: 1, type: "video", startSeconds: 0, source: "first-sample" };
const AUDIO_AT_0 = { trackNumber: 2, type: "audio", startSeconds: 0, source: "first-sample" };

/** Wild party's tracks as `movieFile` takes them, so a case can change one. */
const wildVideo = (changes = {}) => ({ id: 1, kind: "video", timescale: 60, durations: [[1, 5], [899, 1]],
  offsets: { version: 1, runs: [[1, 4], [899, 0]] }, sync: [1, 297, 597], ...changes });
const wildAudio = (changes = {}) => ({ id: 2, kind: "audio", timescale: 48000, durations: [[707, 1024]], ...changes });
const wildMovie = (...tracks) => movieFile({ movieTimescale: 600, movieDuration: 9040, tracks });

/**
 * `start` is what the earlier rule gave; `entries` is the table; `source` the
 * source of the start, where the case has a video entry. `decided` marks the
 * case whose start differs from origin/main's.
 */
const cases = [
  { name: "a video edit list whose media time cancels the composition offset",
    bytes: wildMovie(wildVideo({ edits: [[9040, 4]] }), wildAudio()),
    start: 0, source: "edit-list", entries: [{ ...VIDEO_AT_0, source: "edit-list" }, AUDIO_AT_0] },
  { name: "an empty edit of 0.130 s on the video",
    bytes: wildMovie(wildVideo({ edits: EMPTY_EDIT }), wildAudio()),
    start: EMPTY_EDIT_SECONDS, source: "edit-list", entries: [{ ...VIDEO_AT_0, startSeconds: EMPTY_EDIT_SECONDS, source: "edit-list" }, AUDIO_AT_0] },
  { name: "the same empty edit on both tracks",
    bytes: wildMovie(wildVideo({ edits: EMPTY_EDIT }), wildAudio({ edits: EMPTY_EDIT })),
    start: EMPTY_EDIT_SECONDS, source: "edit-list", entries: [{ ...VIDEO_AT_0, startSeconds: EMPTY_EDIT_SECONDS, source: "edit-list" },
      { ...AUDIO_AT_0, startSeconds: EMPTY_EDIT_SECONDS, source: "edit-list" }] },
  { name: "a video with no composition table",
    bytes: wildMovie(wildVideo({ offsets: null }), wildAudio()),
    start: 0, source: "first-sample", entries: [VIDEO_AT_0, AUDIO_AT_0] },
  { name: "a video whose first composition offset is 0",
    bytes: wildMovie(wildVideo({ offsets: { version: 1, runs: [[1, 0], [899, 2]] } }), wildAudio()),
    start: 0, source: "first-sample", entries: [VIDEO_AT_0, AUDIO_AT_0] },
  { name: "no video track, an empty edit on the audio",
    bytes: wildMovie(wildAudio({ edits: EMPTY_EDIT })),
    start: EMPTY_EDIT_SECONDS, entries: [{ ...AUDIO_AT_0, startSeconds: EMPTY_EDIT_SECONDS, source: "edit-list" }] },
  { name: "a composition table that covers fewer samples than the timing table",
    bytes: wildMovie(wildVideo({ offsets: { version: 1, runs: [[1, 4], [10, 0]] } }), wildAudio()),
    start: 0, entries: [AUDIO_AT_0] },
  { name: "a timing table that covers fewer samples than the size table",
    bytes: wildMovie(wildVideo({ durations: [[1, 5], [500, 1]], sampleCountDeclared: 900 }), wildAudio()),
    start: 0, entries: [AUDIO_AT_0] },
  { name: "a timing table whose box holds fewer runs than its entry count says",
    bytes: wildMovie(wildVideo({ truncateTimeTable: true }), wildAudio()),
    start: 0, entries: [AUDIO_AT_0] },
  { name: "a timing table that covers more samples than the size table",
    bytes: wildMovie(wildVideo({ durations: [[1, 5], [950, 1]], sampleCountDeclared: 900 }), wildAudio()),
    start: 0, entries: [AUDIO_AT_0] },
  { name: "a composition table that covers more samples than the timing table",
    bytes: wildMovie(wildVideo({ offsets: { version: 1, runs: [[1, 4], [950, 0]] } }), wildAudio()),
    start: 0, entries: [AUDIO_AT_0] },
  { name: "an audio track declared before the video track",
    bytes: wildMovie(wildAudio(), wildVideo()),
    start: WILD_VIDEO_START, source: "first-sample", decided: true,
    entries: [AUDIO_AT_0, { ...VIDEO_AT_0, startSeconds: WILD_VIDEO_START }] },
  { name: "a disabled first video track followed by an enabled one",
    bytes: wildMovie(wildVideo({ id: 3, enabled: false, offsets: { version: 1, runs: [[1, 8], [899, 0]] } }), wildVideo({ id: 1 }), wildAudio()),
    start: WILD_VIDEO_START, source: "first-sample", decided: true,
    entries: [{ ...VIDEO_AT_0, startSeconds: WILD_VIDEO_START }, AUDIO_AT_0] }
];

for (const { name, bytes, start, source, entries, decided } of cases) {
  // `decided`: the start differs from origin/main's, so the test of the start is a todo too.
  test(`${name}: the timeline starts where the earlier rule puts it and the duration follows`, decided ? { todo: "AC-5" } : {}, async () => {
    const info = await infoOf(bytes);
    assert.equal(info.startTimeSeconds, start);
    assert.ok(Math.abs(info.durationSeconds - (WILD_MOVIE_SECONDS - start)) < 1e-9, `duration was ${info.durationSeconds}`);
  });

  test(`${name}: the table holds the entries the spec gives and no entry for an unreadable track`, { todo: "AC-5" }, async () => {
    const info = await infoOf(bytes);
    assert.deepEqual(info.trackStarts, entries);
    if (source) assert.equal(info.startTimeSource, source);
  });
}

test("an empty edit on the audio track only no longer decides the start: it is the video track's own entry", { todo: "AC-5" }, async () => {
  // Decided change (torrent-tv/meta#502): the start was the largest first empty
  // edit over all tracks, here the audio's 1 s.
  const info = await infoOf(wildMovie(wildVideo(), wildAudio({ edits: [[600, -1], [9040, 0]] })));
  assert.deepEqual(info.trackStarts, [
    { trackNumber: 1, type: "video", startSeconds: WILD_VIDEO_START, source: "first-sample" },
    { trackNumber: 2, type: "audio", startSeconds: 1, source: "edit-list" }
  ]);
  assert.equal(info.startTimeSeconds, WILD_VIDEO_START);
});

// ---------------------------------------------------------------------------
// AC-5: a fragmented file
// ---------------------------------------------------------------------------

/**
 * A fragmented MP4: `ftyp`, a `moov` that declares two tracks with an edit list
 * each and no samples, `mvex`, then one `moof` with a `traf` per track and the
 * `mdat` its samples lie in. One byte per sample.
 *
 * Video (id 1, timescale 60): three samples of one tick, composition offsets
 * 4, 6, 0, so presented at ticks 4, 7 and 2: the earliest is not the first decoded.
 * Its edit list is `[10000, 0]`, which the `moov` alone reads as a start of 0.
 * Audio (id 2, timescale 48000): three samples of 1024 ticks; its edit list opens
 * with an empty edit of 500 ms, which the `moov` alone reads as a start of 0.5 s
 * and the fragment index applies as a shift of 0.5 s.
 */
function fragmentedMovie() {
  const movie = movieFile({ movieDuration: 10000, tracks: [
    { id: 1, kind: "video", timescale: 60, durations: [], edits: [[10000, 0]] },
    { id: 2, kind: "audio", timescale: 48000, durations: [], edits: [[500, -1], [10000, 0]] }
  ] });
  const ftypLength = movie.readUInt32BE(0);
  const moovLength = movie.readUInt32BE(ftypLength);
  const mvex = box("mvex", fullBox("trex", u32(1, 1, 0, 0, 0)), fullBox("trex", u32(2, 1, 0, 0, 0)));
  const moov = box("moov", movie.subarray(ftypLength + 8, ftypLength + moovLength), mvex);
  const runs = [{ id: 1, samples: [[1, 1, 4], [1, 1, 6], [1, 1, 0]] }, { id: 2, samples: [[1024, 1, 0], [1024, 1, 0], [1024, 1, 0]] }];
  const moofWith = (dataOffsets) => box("moof", ...runs.map(({ id, samples }, at) => box("traf",
    box("tfhd", u32(0x00020000, id)),
    // data offset, then duration, size and composition offset of each sample
    box("trun", u32(0x00000b01, samples.length, dataOffsets[at], ...samples.flat())))));
  const moofLength = moofWith([0, 0]).length;
  const moof = moofWith([moofLength + 8, moofLength + 8 + runs[0].samples.length]);
  const payload = runs.reduce((sum, { samples }) => sum + samples.length, 0);
  return Buffer.concat([movie.subarray(0, ftypLength), moov, moof, box("mdat", Buffer.alloc(payload, 1))]);
}

test("a fragmented MP4 records each track's earliest presented sample from the fragments, and keeps no entry read from the moov alone", { todo: "AC-5" }, async () => {
  const bytes = fragmentedMovie();
  const container = new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length });
  await container.readMediaInfo();
  const index = await container.readPacketIndex();
  assert.equal(index.boundsOf(1).start, 2 / 60);
  assert.equal(index.boundsOf(2).start, 0.5);
  const info = await container.readMediaInfo();
  assert.deepEqual(info.trackStarts, [
    { trackNumber: 1, type: "video", startSeconds: index.boundsOf(1).start, source: "first-sample" },
    { trackNumber: 2, type: "audio", startSeconds: index.boundsOf(2).start, source: "first-sample" }
  ]);
  assert.equal(info.startTimeSeconds, index.boundsOf(1).start);
  assert.equal(info.startTimeSource, "first-sample");
});
