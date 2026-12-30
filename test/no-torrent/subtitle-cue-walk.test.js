/**
 * @file What comes out of a real cluster walk, end to end: a file is built here with real clusters carrying real blocks,
 * and the lines that come back out are stated exactly.
 *
 * Asserted: the text of each line with its times, the clusters read and known, the rule that only already-downloaded
 * clusters are read, the rule that one walk fills every track of the file, and that a pass returns a track only when
 * something of it changed (torrent-tv/meta#574, AC 4.1). What becomes of the lines: `track-cues.test.js`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";

import { warmSubtitleCues, forgetSubtitles } from "../../services/media/SubtitleCues.js";
import { heldFileOver } from "./helpers/held-file.js";
import { ID, buildMatroska, clusterData, element, idBytes, uintElement, stringElement, uint32Element, trackEntry as textEntry, cueBlock as cueOf } from "./helpers/matroska-file.js";
import { groupedBlock } from "./helpers/matroska-blocks.js";
import { assertLinear, seeded } from "./helpers/matroska-growth.js";
import { movieHead } from "./helpers/mp4-samples.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { logger } from "../../utils/logger.js";

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_ID = 0x53ab;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_TRACK_TYPE = 0x83;
const ID_CODEC_ID = 0x86;
const ID_LANGUAGE = 0x22b59c;
const ID_CUES = 0x1c53bb6b;
const ID_CUE_POINT = 0xbb;
const ID_CUE_TIME = 0xb3;
const ID_CUE_TRACK_POSITIONS = 0xb7;
const ID_CUE_TRACK = 0xf7;
const ID_CUE_CLUSTER_POSITION = 0xf1;
const ID_CLUSTER = 0x1f43b675;
const ID_TIMESTAMP = 0xe7;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_BLOCK_DURATION = 0x9b;

function trackEntry({ number, type, codecId, language }) {
  return element(ID_TRACK_ENTRY, Buffer.concat([
    uintElement(ID_TRACK_NUMBER, number),
    uintElement(ID_TRACK_TYPE, type),
    stringElement(ID_CODEC_ID, codecId),
    stringElement(ID_LANGUAGE, language)
  ]));
}

/**
 * One cue, as a BlockGroup so it can carry its own duration.
 *
 * @param {{ track: number, relativeTicks: number, durationTicks: number, text: string }} params
 * @returns {Buffer}
 */
function cueBlock({ track, relativeTicks, durationTicks, text }) {
  const header = Buffer.alloc(4);
  header[0] = 0x80 | track; // track numbers under 128 are one byte, marker set
  header.writeInt16BE(relativeTicks, 1);
  header[3] = 0;
  const block = element(ID_BLOCK, Buffer.concat([header, Buffer.from(text, "utf8")]));
  return element(ID_BLOCK_GROUP, Buffer.concat([block, uintElement(ID_BLOCK_DURATION, durationTicks)]));
}

/**
 * A file with two text tracks and two clusters, each carrying a line for each
 * track.
 *
 * Track 2 is `S_TEXT/UTF8`, whose block payload IS the text. Track 3 is
 * `S_TEXT/ASS`, whose payload is the dialogue row without its `Dialogue:`
 * header — eight comma-separated fields and then the words, which is what
 * Matroska states and what the framing rule has to strip.
 *
 * @returns {{ file: Buffer, clusterAt: number[] }}
 */
function buildFile() {
  const info = element(ID_INFO, uintElement(ID_TIMESTAMP_SCALE, 1_000_000));
  const tracks = element(ID_TRACKS, Buffer.concat([
    trackEntry({ number: 1, type: 1, codecId: "V_MPEG4/ISO/AVC", language: "und" }),
    trackEntry({ number: 2, type: 17, codecId: "S_TEXT/UTF8", language: "eng" }),
    trackEntry({ number: 3, type: 17, codecId: "S_TEXT/ASS", language: "rus" })
  ]));

  const clusterOne = element(ID_CLUSTER, Buffer.concat([
    uintElement(ID_TIMESTAMP, 1000),
    cueBlock({ track: 2, relativeTicks: 0, durationTicks: 2000, text: "First English line" }),
    cueBlock({
      track: 3,
      relativeTicks: 500,
      durationTicks: 1500,
      // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect,
      // then the text — the Dialogue row without its header and its timestamps.
      text: "1,0,Default,,0000,0000,0000,,Первая русская строка"
    })
  ]));
  const clusterTwo = element(ID_CLUSTER, Buffer.concat([
    uintElement(ID_TIMESTAMP, 10_000),
    cueBlock({ track: 2, relativeTicks: 0, durationTicks: 1000, text: "Second English line" }),
    cueBlock({
      track: 3,
      relativeTicks: 250,
      durationTicks: 1000,
      text: "2,0,Default,,0000,0000,0000,,Вторая, с запятой"
    })
  ]));

  const cuesWith = (firstAt, secondAt) => element(ID_CUES, Buffer.concat([
    element(ID_CUE_POINT, Buffer.concat([
      uintElement(ID_CUE_TIME, 1000),
      element(ID_CUE_TRACK_POSITIONS, Buffer.concat([
        uintElement(ID_CUE_TRACK, 2),
        uint32Element(ID_CUE_CLUSTER_POSITION, firstAt)
      ])),
      element(ID_CUE_TRACK_POSITIONS, Buffer.concat([
        uintElement(ID_CUE_TRACK, 3),
        uint32Element(ID_CUE_CLUSTER_POSITION, firstAt)
      ]))
    ])),
    element(ID_CUE_POINT, Buffer.concat([
      uintElement(ID_CUE_TIME, 10_000),
      element(ID_CUE_TRACK_POSITIONS, Buffer.concat([
        uintElement(ID_CUE_TRACK, 2),
        uint32Element(ID_CUE_CLUSTER_POSITION, secondAt)
      ])),
      element(ID_CUE_TRACK_POSITIONS, Buffer.concat([
        uintElement(ID_CUE_TRACK, 3),
        uint32Element(ID_CUE_CLUSTER_POSITION, secondAt)
      ]))
    ]))
  ]));

  const seekEntry = (targetId, position) => element(ID_SEEK, Buffer.concat([
    element(ID_SEEK_ID, idBytes(targetId)),
    uint32Element(ID_SEEK_POSITION, position)
  ]));
  const seekHeadWith = (infoAt, tracksAt, cuesAt) => element(ID_SEEK_HEAD, Buffer.concat([
    seekEntry(ID_INFO, infoAt),
    seekEntry(ID_TRACKS, tracksAt),
    seekEntry(ID_CUES, cuesAt)
  ]));

  const headLength = seekHeadWith(0, 0, 0).length;
  const infoAt = headLength;
  const tracksAt = infoAt + info.length;
  const cuesAt = tracksAt + tracks.length;
  const firstClusterAt = cuesAt + cuesWith(0, 0).length;
  const secondClusterAt = firstClusterAt + clusterOne.length;

  const segmentPayload = Buffer.concat([
    seekHeadWith(infoAt, tracksAt, cuesAt),
    info,
    tracks,
    cuesWith(firstClusterAt, secondClusterAt),
    clusterOne,
    clusterTwo
  ]);
  const ebml = element(ID_EBML, Buffer.from([0x42, 0x86, 0x81, 0x01]));
  const segment = element(ID_SEGMENT, segmentPayload);
  const segmentDataOffset = ebml.length + segment.length - segmentPayload.length;
  return {
    file: Buffer.concat([ebml, segment]),
    clusterAt: [segmentDataOffset + firstClusterAt, segmentDataOffset + secondClusterAt]
  };
}

/**
 * A torrent over one file, holding whichever pieces the caller says.
 *
 * @param {Buffer} bytes
 * @param {(index: number) => boolean} [holds] - Whether a piece is downloaded.
 * @returns {{ torrent: object, reads: Array<{ start: number, end: number }>, pieceLength: number }}
 */
function torrentOver(bytes, holds = () => true) {
  const pieceLength = 64;
  const reads = [];
  const file = {
    name: "film.mkv",
    length: bytes.length,
    offset: 0,
    createReadStream({ start = 0, end = bytes.length - 1 } = {}) {
      reads.push({ start, end });
      return Readable.from((async function* chunks() {
        await new Promise((resolve) => setImmediate(resolve));
        yield bytes.subarray(start, end + 1);
      })());
    }
  };
  return {
    reads,
    pieceLength,
    torrent: {
      name: "film",
      pieceLength,
      bitfield: { get: (index) => holds(index) },
      files: [file]
    }
  };
}

/** The lines a pass returned for a track by the container's number, in order of time. */
const linesOf = (pass, number) => [...pass.find(({ track }) => track.trackNumber === number)?.rawCues ?? []]
  .sort((one, other) => one.startSeconds - other.startSeconds)
  .map(({ startSeconds, endSeconds, text }) => [startSeconds, endSeconds, text]);
/** The same for every track that the pass returned, by the number the browser knows. */
const textsOf = (pass) => pass.map(({ track }) => [track.declaredIndex, linesOf(pass, track.trackNumber).map(([, , text]) => text)]);
/** What the pass says of the clusters, per track. */
const clustersOf = (pass) => pass.map(({ clusters, indexed }) => [clusters, indexed]);

test("a walk of a downloaded file gives up every cue, unframed, with its times (AC 4.1)", async () => {
  const { file } = buildFile();
  const { torrent } = torrentOver(file);
  const sourceKey = "a".repeat(40);
  forgetSubtitles(sourceKey);
  try {
    const pass = await warmSubtitleCues(heldFileOver(torrent, 0, sourceKey));
    assert.deepEqual(linesOf(pass, 2), [[1, 3, "First English line"], [10, 11, "Second English line"]]);
    assert.deepEqual(linesOf(pass, 3), [[1.5, 3, "Первая русская строка"], [10.25, 11.25, "Вторая, с запятой"]],
      "the eight fields Matroska puts before the text are the container's framing, not the words"
    );
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a cluster whose bytes are not downloaded is left for next time (AC 4.1)", async () => {
  const { file, clusterAt } = buildFile();
  // Everything except the pieces the SECOND cluster sits in.
  const { torrent, pieceLength } = torrentOver(file, (index) => index * pieceLength < clusterAt[1]);
  const sourceKey = "c".repeat(40);
  forgetSubtitles(sourceKey);
  try {
    const pass = await warmSubtitleCues(heldFileOver(torrent, 0, sourceKey));
    assert.deepEqual(textsOf(pass), [[0, ["First English line"]], [1, ["Первая русская строка"]]],
      "the downloaded cluster is read and the other is not: nothing is asked of the swarm");
    assert.deepEqual(clustersOf(pass), [[1, 2], [1, 2]], "the file states two, and one is not here yet");
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("one walk fills every track, and a pass with nothing new reads no cluster again and returns nothing (AC 4.1)", async () => {
  const { file, clusterAt } = buildFile();
  const { torrent, reads } = torrentOver(file);
  const sourceKey = "d".repeat(40);
  forgetSubtitles(sourceKey);
  try {
    const first = await warmSubtitleCues(heldFileOver(torrent, 0, sourceKey));
    assert.deepEqual(first.map(({ track }) => [track.declaredIndex, track.language]), [[0, "eng"], [1, "rus"]]);
    assert.deepEqual(clustersOf(first), [[2, 2], [2, 2]]);
    const clusterReads = () => reads.filter((range) => clusterAt.includes(range.start)).length;
    const count = clusterReads();
    assert.ok(count > 0);
    assert.deepEqual(await warmSubtitleCues(heldFileOver(torrent, 0, sourceKey)), []);
    assert.equal(clusterReads(), count);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a pass that read a cluster without lines returns the tracks for the cluster (AC 4.1)", async () => {
  const sourceKey = "e".repeat(40);
  const empty = { ticks: 10_000, data: clusterData({ ticks: 10_000, blocks: [groupedBlock({ track: 1, relative: 0, payload: 4 })] }) };
  const { file, clusterAt } = buildMatroska({ tracks: TWO_TEXT_TRACKS, cues: null, clusters: [lineForEach(0, "a"), empty] });
  const { source, held } = sourceOver(sourceKey, file);
  forgetSubtitles(sourceKey);
  try {
    held.ranges = [[0, clusterAt[1] - 1]];
    const [[before]] = [clustersOf(await warmSubtitleCues(source))];
    held.ranges = [[0, file.length - 1]];
    const pass = await warmSubtitleCues(source);
    assert.deepEqual(textsOf(pass), [[0, ["2 a"]], [1, ["3 a"]]], "all the lines it holds");
    assert.deepEqual(clustersOf(pass).map(([clusters]) => clusters), [before[0] + 1, before[0] + 1]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a torrent that cannot say which pieces it holds reads nothing, and says so (AC 4.1)", async (t) => {
  const { file } = buildFile();
  const { torrent } = torrentOver(file);
  const sourceKey = "f".repeat(40);
  forgetSubtitles(sourceKey);
  try {
    const warned = t.mock.method(logger, "warn", () => {});
    assert.deepEqual(await warmSubtitleCues({ ...heldFileOver(torrent, 0, sourceKey), heldRanges: null }), []);
    assert.equal(warned.mock.callCount(), 1);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

// One walk for one arrived piece (torrent-tv/meta#582).

/** Two text tracks beside the picture, numbered 2 and 3, as ffmpeg's `s:0` and `s:1`. */
const TWO_TEXT_TRACKS = [
  textEntry({ number: 1, type: 1, codecId: "V_MPEG4/ISO/AVC" }),
  textEntry({ number: 2, type: 17, codecId: "S_TEXT/UTF8", language: "eng" }),
  textEntry({ number: 3, type: 17, codecId: "S_TEXT/UTF8", language: "rus" })
];

/** A cluster's `ticks` and data with a line for each text track. */
const lineForEach = (ticks, label) => ({
  ticks,
  data: clusterData({ ticks, blocks: [2, 3].map((track) => cueOf({ track, relativeTicks: 0, durationTicks: 500, text: `${track} ${label}` })) })
});

/**
 * A file as the walk's source sees it: what is downloaded is what `held.ranges` says at the time.
 *
 * @param {string} sourceKey
 * @param {Buffer} file
 * @param {object} [more] - Further members of the source.
 */
function sourceOver(sourceKey, file, more = {}) {
  const container = new MatroskaContainer({
    fileSize: file.length, readRange: async (start, end) => Buffer.from(file.subarray(start, end + 1))
  });
  const held = { ranges: [[0, file.length - 1]] };
  return {
    container,
    held,
    source: {
      sourceKey,
      fileIndex: 0,
      name: "film.mkv",
      length: file.length,
      container: async () => container,
      heldRanges: async () => held.ranges,
      readHeld: async (start, end) =>
        held.ranges.some(([from, to]) => start >= from && end <= to) ? Buffer.from(file.subarray(start, end + 1)) : null,
      ...more
    }
  };
}

test("the warm pass walks a Matroska file once and asks for what is held once, for all its text tracks (AC 4.1)", async () => {
  const sourceKey = "1".repeat(40);
  const { file } = buildMatroska({ tracks: TWO_TEXT_TRACKS, clusters: [lineForEach(0, "a"), lineForEach(10_000, "b")] });
  const { container, source } = sourceOver(sourceKey, file);
  const counted = { walks: 0, ranges: 0 };
  const walk = container.readHeldCues.bind(container);
  container.readHeldCues = (...args) => {
    counted.walks += 1;
    return walk(...args);
  };
  const heldRanges = source.heldRanges;
  source.heldRanges = () => {
    counted.ranges += 1;
    return heldRanges();
  };
  forgetSubtitles(sourceKey);
  try {
    await warmSubtitleCues(source);
    assert.deepEqual(counted, { walks: 1, ranges: 1 });
    await warmSubtitleCues(source);
    assert.deepEqual(counted, { walks: 2, ranges: 2 });
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a failed pass over a Matroska file is said once for each text track and is not run again for the next one", async (t) => {
  const sourceKey = "failed-pass";
  const { file } = buildMatroska({ tracks: TWO_TEXT_TRACKS, clusters: [lineForEach(0, "a")] });
  const { container, source } = sourceOver(sourceKey, file);
  const lines = [];
  t.mock.method(logger, "warn", (line) => { lines.push(line); });
  const walk = container.readHeldCues.bind(container);
  let passes = 0;
  const failing = async () => {
    passes += 1;
    throw new Error("the cluster is damaged");
  };
  forgetSubtitles(sourceKey);
  try {
    container.readHeldCues = failing;
    assert.deepEqual(await warmSubtitleCues(source), []);
    assert.equal(passes, 1);
    const said = lines.map((line) => /the cues of track (\d+) of .* could not be read: the cluster is damaged$/.exec(line)?.[1]);
    assert.deepEqual(said, ["2", "3"]);
    assert.deepEqual(await warmSubtitleCues(source), []);
    assert.deepEqual([passes, lines.length], [2, 2]);
    // The next pass that succeeds gives the lines of both.
    container.readHeldCues = walk;
    assert.deepEqual(textsOf(await warmSubtitleCues(source)), [[0, ["2 a"]], [1, ["3 a"]]]);
    // With lines held, a pass that fails returns none of them.
    container.readHeldCues = failing;
    assert.deepEqual(await warmSubtitleCues(source), []);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("every text track has the same clusters read and known, and its own lines (AC 4.1)", async () => {
  const sourceKey = "2".repeat(40);
  const { file } = buildMatroska({ tracks: TWO_TEXT_TRACKS, clusters: [lineForEach(0, "a"), lineForEach(10_000, "b")] });
  const { source } = sourceOver(sourceKey, file);
  forgetSubtitles(sourceKey);
  try {
    const entries = await warmSubtitleCues(source);
    assert.deepEqual(textsOf(entries), [[0, ["2 a", "2 b"]], [1, ["3 a", "3 b"]]]);
    assert.deepEqual(clustersOf(entries), [[2, 2], [2, 2]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a container that does not say it walks every track is walked once for each track (AC 4.1)", async () => {
  const sourceKey = "3".repeat(40);
  const asked = [];
  const tracks = [2, 3].map((trackNumber, place) => ({ trackNumber, declaredIndex: place, codecId: "S_TEXT/UTF8" }));
  const container = {
    readSubtitlePlan: async () => ({ tracks, declared: [], secondsPerTick: 0.001 }),
    readHeldCues: async (_plan, track) => {
      asked.push(track.trackNumber);
      return { found: new Map(), covered: 0, indexed: 0, withdrawn: [] };
    }
  };
  const { source } = sourceOver(sourceKey, Buffer.alloc(16), { container: async () => container });
  const { heldRanges } = source;
  let requests = 0;
  source.heldRanges = async () => {
    requests += 1;
    return heldRanges();
  };
  forgetSubtitles(sourceKey);
  try {
    await warmSubtitleCues(source);
    assert.deepEqual(asked, [2, 3]);
    assert.equal(requests, 1, "the walks of one call share one request for the held ranges");
  } finally {
    forgetSubtitles(sourceKey);
  }
});

/** A viewer at 25 s of four clusters ten seconds apart. */
function watchedFile(sourceKey) {
  const asks = { count: 0 };
  const { file } = buildMatroska({
    tracks: TWO_TEXT_TRACKS,
    clusters: [0, 10_000, 20_000, 30_000].map((ticks) => lineForEach(ticks, `at ${ticks / 1000}`))
  });
  const { source } = sourceOver(sourceKey, file, { wantedSeconds: () => [25], askAgain: () => { asks.count += 1; } });
  return { source, asks };
}

test("the clusters of the viewers' place are read first, those left for the next pass are asked for, and it returns all the lines (AC 4.1)", async () => {
  const sourceKey = "4".repeat(40);
  const { source, asks } = watchedFile(sourceKey);
  forgetSubtitles(sourceKey);
  try {
    const first = await warmSubtitleCues(source);
    assert.deepEqual(textsOf(first), [[0, ["2 at 10", "2 at 20"]], [1, ["3 at 10", "3 at 20"]]]);
    assert.deepEqual(clustersOf(first), [[2, 4], [2, 4]]);
    assert.equal(asks.count, 1);
    const second = await warmSubtitleCues(source);
    assert.deepEqual(textsOf(second), [2, 3].map((track, place) => [place, [0, 10, 20, 30].map((at) => `${track} at ${at}`)]));
    assert.deepEqual(clustersOf(second), [[4, 4], [4, 4]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("the lines of a cluster taken back are in no track any more (AC 4.1)", async () => {
  const sourceKey = "6".repeat(40);
  // A whole cluster inside a picture block of the second one.
  const hidden = element(ID.CLUSTER, lineForEach(12_000, "hidden").data);
  const second = {
    ticks: 10_000,
    data: clusterData({
      ticks: 10_000,
      blocks: [groupedBlock({ track: 1, relative: 0, payload: 4 }),
        element(ID.SIMPLE_BLOCK, Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(4), hidden, Buffer.alloc(4)])),
        ...[2, 3].map((track) => cueOf({ track, relativeTicks: 0, durationTicks: 500, text: `${track} b` }))]
    })
  };
  const { file, clusterAt } = buildMatroska({ tracks: TWO_TEXT_TRACKS, cues: null, clusters: [lineForEach(0, "a"), second] });
  const { source, held } = sourceOver(sourceKey, file);
  forgetSubtitles(sourceKey);
  try {
    held.ranges = [[0, clusterAt[1] - 1], [clusterAt[1] + 12, file.length - 1]];
    assert.deepEqual(textsOf(await warmSubtitleCues(source)),
      [[0, ["2 a", "2 hidden"]], [1, ["3 a", "3 hidden"]]]);
    held.ranges = [[0, file.length - 1]];
    const entries = await warmSubtitleCues(source);
    assert.deepEqual(textsOf(entries), [[0, ["2 a", "2 b"]], [1, ["3 a", "3 b"]]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("sixteen times as many text tracks and clusters take less than 64 times as long to warm (AC 4.1)", async () => {
  const keys = [];
  try {
    await assertLinear(30, async (count) => {
      const sourceKey = `warm-${count}`;
      keys.push(sourceKey);
      forgetSubtitles(sourceKey);
      const { file } = buildMatroska({
        tracks: Array.from({ length: count }, (_, place) => textEntry({ number: place + 1, type: 17, codecId: "S_TEXT/UTF8" })),
        clusters: Array.from({ length: count }, (_, place) => ({
          ticks: place * 100,
          data: clusterData({ ticks: place * 100, blocks: [groupedBlock({ track: place + 1, trackBytes: 2, relative: 0 })] })
        }))
      });
      const { source } = sourceOver(sourceKey, file);
      const first = await warmSubtitleCues(source);
      assert.equal(first.length, count, "every track has its line");
      return async () => async () => {
        assert.deepEqual(await warmSubtitleCues(source), []);
      };
    });
  } finally {
    for (const key of keys) forgetSubtitles(key);
  }
});

// Whether bytes are held, and to where a held run reaches, over many held runs (torrent-tv/meta#582).

/**
 * Whether one run holds the whole inclusive range. The runs are sorted and do not overlap, and this halves them, so the
 * source a check reads through costs next to nothing however many they are.
 */
function oneRunHolds(ranges, start, end) {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle][0] <= start) low = middle + 1;
    else high = middle;
  }
  return low > 0 && end <= ranges[low - 1][1];
}

/**
 * A file of which `ranges` are downloaded, read through `container`. A read is served wherever its bytes are downloaded,
 * over two runs that touch too, as the torrent thread serves it.
 */
function heldInRuns(sourceKey, file, ranges, container) {
  const downloaded = [];
  for (const [from, to] of ranges) {
    if (downloaded.length > 0 && from <= downloaded.at(-1)[1] + 1) downloaded.at(-1)[1] = to;
    else downloaded.push([from, to]);
  }
  return {
    sourceKey,
    fileIndex: 0,
    name: "film",
    length: file.length,
    container: async () => container,
    heldRanges: async () => ranges,
    readHeld: async (start, end) => (oneRunHolds(downloaded, start, end) ? Buffer.from(file.subarray(start, end + 1)) : null)
  };
}

/** `count` clusters with a line each for track 2, a `Void` behind every one, and the Cues naming them all. */
function separatedClusters(count) {
  const clusters = Array.from({ length: count }, (_, place) => {
    const data = clusterData({ ticks: place * 100, blocks: [cueOf({ track: 2, relativeTicks: 0, durationTicks: 50, text: `line ${place}` })] });
    return { ticks: place * 100, raw: Buffer.concat([element(ID.CLUSTER, data), element(ID.VOID, Buffer.alloc(1))]), length: element(ID.CLUSTER, data).length };
  });
  const built = buildMatroska({ tracks: TWO_TEXT_TRACKS, clusters, cues: [2] });
  return { file: built.file, spans: built.clusterAt.map((at, place) => [at, at + clusters[place].length - 1]) };
}

const matroskaOver = (file) => new MatroskaContainer({
  fileSize: file.length, readRange: async (start, end) => Buffer.from(file.subarray(start, end + 1))
});

/**
 * An MP4 of a text track for each of `counts`, with as many samples of `size` bytes, one after another in the file with room
 * for eight bytes each, and the container that reads it.
 */
function sampledFile(counts, size = 4) {
  const slots = counts.reduce((sum, count) => sum + count, 0);
  const headAt = (media) => {
    let next = media;
    return movieHead(counts.map((count, place) => ({
      id: place + 1, kind: "text", times: [[count, 1000]], sizes: Array(count).fill(size), perChunk: [[1, 1]],
      chunks: Array.from({ length: count }, () => (next += 8) - 8)
    })));
  };
  const media = headAt(0).length;
  const file = Buffer.concat([headAt(media), Buffer.alloc(slots * 8)]);
  const spans = Array.from({ length: slots }, (_, place) => {
    const start = media + place * 8;
    file.writeUInt16BE(2, start);
    file.write("ab", start + 2);
    return [start, start + size - 1];
  });
  const container = new Mp4Container({ fileSize: file.length, readRange: async (start, end) => file.subarray(start, end + 1) });
  return { file, container, spans };
}

/** A fresh reading of the file each run, noted in `keys`; its plan, which the container keeps, is read unmeasured. */
function readingOfTrack(keys, file, ranges, containerOf, trackNumber, cues) {
  return async () => {
    // Several runs are arranged before the first is measured, so each reads a source of its own.
    const sourceKey = `runs-${keys.length}`;
    keys.push(sourceKey);
    const container = containerOf();
    await container.readSubtitlePlan();
    const source = heldInRuns(sourceKey, file, ranges, container);
    return async () => {
      assert.equal(linesOf(await warmSubtitleCues(source), trackNumber).length, cues);
    };
  };
}

test("sixteen times as many clusters in as many held runs take less than 64 times as long to walk (AC 4.1)", async () => {
  const keys = [];
  try {
    await assertLinear(1250, async (count) => {
      const { file, spans } = separatedClusters(count);
      // The head of the file is in the first run, with the first cluster.
      const ranges = [[0, spans[0][1]], ...spans.slice(1)];
      return readingOfTrack(keys, file, ranges, () => matroskaOver(file), 2, count);
    });
  } finally {
    for (const key of keys) forgetSubtitles(key);
  }
});

test("sixteen times as many MP4 subtitle samples in as many held runs take less than 64 times as long to read (AC 4.1)", async () => {
  const keys = [];
  try {
    await assertLinear(1000, async (count) => {
      const { file, container, spans } = sampledFile([count]);
      // Half of each sample has arrived, and the whole of the last one: every sample is asked about, one is read.
      const ranges = spans.map(([start, end], place) => [start, place === count - 1 ? end : start + 1]);
      return readingOfTrack(keys, file, ranges, () => container, 1, 1);
    });
  } finally {
    for (const key of keys) forgetSubtitles(key);
  }
});

/**
 * Held runs cut at and beside the first and last byte of each span: sorted, not overlapping, some touching. Some seeds
 * leave none.
 */
function runsBeside(random, spans, length, inside = []) {
  const cuts = new Set([0, length]);
  for (const [start, end] of spans) {
    for (const at of [start - 1, start, start + 1, end - 1, end, end + 1, end + 2, ...inside.map((by) => start + by)]) {
      if (at > 0 && at < length && random() < 0.2) cuts.add(at);
    }
  }
  const at = [...cuts].sort((left, right) => left - right);
  const share = random() < 0.05 ? 0 : 0.6 + 0.4 * random();
  return at.slice(1).map((next, place) => [at[place], next - 1]).filter(() => random() < share);
}

/** The places of the spans that lie whole inside one run, found by looking at every run. */
const wholeInARun = (spans, ranges) =>
  spans.flatMap(([start, end], place) => (ranges.some(([from, to]) => start >= from && end <= to) ? [place] : []));

test("an MP4 sample is read exactly when one held run has all of it, at the edges of the runs too (AC 4.1)", async () => {
  const sourceKey = "runs-mp4-equal";
  const { file, container, spans } = sampledFile([12]);
  try {
    for (let seed = 0; seed < 300; seed += 1) {
      const ranges = runsBeside(seeded(58700 + seed), spans, file.length);
      forgetSubtitles(sourceKey);
      const pass = await warmSubtitleCues(heldInRuns(sourceKey, file, ranges, container));
      // Sample `n` begins at second `n`.
      assert.deepEqual(linesOf(pass, 1).map(([start]) => start), wholeInARun(spans, ranges), `seed ${58700 + seed}`);
    }
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a Matroska cluster is read exactly when one held run has all of it, at the edges of the runs too (AC 4.1)", async () => {
  const sourceKey = "runs-walk-equal";
  const { file, spans } = separatedClusters(8);
  const container = matroskaOver(file);
  try {
    for (let seed = 0; seed < 300; seed += 1) {
      // Also runs that end just after a cluster's header, where a read of a whole portion would pass the run's end.
      const ranges = runsBeside(seeded(58800 + seed), spans, file.length, [12, 14, 16]);
      forgetSubtitles(sourceKey);
      const source = heldInRuns(sourceKey, file, ranges, container);
      const { readHeld } = source;
      const past = [];
      source.readHeld = (start, end) => {
        if (!oneRunHolds(ranges, start, end)) past.push([start, end]);
        return readHeld(start, end);
      };
      const pass = await warmSubtitleCues(source);
      assert.deepEqual(past, [], `seed ${58800 + seed}: every read lies inside one held run`);
      assert.deepEqual(linesOf(pass, 2).map(([, , text]) => text), wholeInARun(spans, ranges).map((place) => `line ${place}`),
        `seed ${58800 + seed}`);
    }
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a pass returns the lines of every MP4 text track (AC 4.1)", async () => {
  const sourceKey = "runs-mp4-tracks";
  const { file, container, spans } = sampledFile([2, 2]);
  forgetSubtitles(sourceKey);
  try {
    const source = heldInRuns(sourceKey, file, [[0, spans.at(-1)[1]]], container);
    const entries = await warmSubtitleCues(source);
    assert.deepEqual(entries.map(({ track, rawCues }) => [track.declaredIndex, rawCues.length]), [[0, 2], [1, 2]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("an MP4 sample of no bytes is not counted as read, with nothing downloaded or with all of the file", async () => {
  const sourceKey = "runs-mp4-empty";
  const { file, container } = sampledFile([1], 0);
  for (const ranges of [[], [[0, file.length - 1]]]) {
    forgetSubtitles(sourceKey);
    try {
      const source = heldInRuns(sourceKey, file, ranges, container);
      assert.deepEqual(await warmSubtitleCues(source), []);
    } finally {
      forgetSubtitles(sourceKey);
    }
  }
});
