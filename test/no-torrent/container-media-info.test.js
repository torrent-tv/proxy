/**
 * @file What a file declares about ITSELF — format, duration, and where its own
 * timeline begins — read from its header by the container layer.
 *
 * These fixtures are built byte by byte rather than produced by ffmpeg, on
 * purpose: a test that runs a real encoder measures the machine it runs on, and
 * two such tests in this suite have failed four times in one day for exactly
 * that reason (roadmap item 54). The numbers here are checked against ffmpeg
 * ONCE, by hand, and the result is recorded rather than re-measured on every
 * run — 2026-09-03, a Matroska file offset by 0.130435 s: ffmpeg reported
 * `Duration: 00:00:02.13, start: 0.130000` and this reader answered
 * `durationSeconds 2.131, startTimeSeconds 0.13`, which is the same number at
 * the precision each prints. The same file as MP4: `start: 0.000000` from
 * ffmpeg, 0 from this reader.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { box } from "./helpers/mp4-file.js";
import { ID, element, elementStating, idBytes, invalidIntegers, trackEntry } from "./helpers/matroska-file.js";
import { tracksOf } from "./helpers/matroska-tracks.js";

/** @param {number} value @param {number} bytes @returns {Buffer} */
function uint(value, bytes) {
  const out = Buffer.alloc(bytes);
  out.writeUIntBE(value, 0, bytes);
  return out;
}

/** @param {number} value @returns {Buffer} */
function float64(value) {
  const out = Buffer.alloc(8);
  out.writeDoubleBE(value);
  return out;
}

const ID_EBML_HEADER = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_ID = 0x53ab;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_CLUSTER = 0x1f43b675;
const ID_TIMESTAMP = 0xe7;
const ID_VOID = 0xec;

/**
 * A reader over a buffer, in the shape the container layer takes.
 *
 * @param {Buffer} bytes
 * @returns {(start: number, end: number) => Promise<Buffer>}
 */
function readerOver(bytes) {
  return async (start, end) => bytes.subarray(start, Math.min(end + 1, bytes.length));
}

test("a Matroska file is shown from its first cluster, for as long as Duration says less what lies before it", async () => {
  const info = element(ID_INFO, Buffer.concat([
    element(ID_TIMESTAMP_SCALE, uint(1_000_000, 3)),
    // 2131 ticks of a millisecond each.
    element(ID_DURATION, float64(2131))
  ]));
  const cluster = element(ID_CLUSTER, element(ID_TIMESTAMP, uint(130, 1)));
  const file = Buffer.concat([
    element(ID_EBML_HEADER, Buffer.alloc(4)),
    element(ID_SEGMENT, Buffer.concat([info, cluster]))
  ]);

  const container = new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.equal(read.format, "matroska");
  // The plan's timeline begins at the first Cluster (torrent-tv/meta#178).
  assert.ok(Math.abs(read.durationSeconds - 2.001) < 1e-9, `duration was ${read.durationSeconds}`);
  assert.ok(Math.abs(read.startTimeSeconds - 0.13) < 1e-9, `start was ${read.startTimeSeconds}`);
});

test("a cluster past the head window is found through the SeekHead", async () => {
  // Everything before the cluster is padded past the 64 KB the head read covers,
  // which is the case this second path exists for: a file whose Tracks element
  // is large enough to push the first cluster out of reach.
  const info = element(ID_INFO, element(ID_TIMESTAMP_SCALE, uint(1_000_000, 3)));
  const padding = element(ID_VOID, Buffer.alloc(70 * 1024));
  const cluster = element(ID_CLUSTER, element(ID_TIMESTAMP, uint(2500, 2)));
  // The SeekHead is written first, so its own length is known before the
  // position it names can be computed — build it with a placeholder, measure,
  // then write the real position.
  const seekHeadFor = (position) => element(ID_SEEK_HEAD, element(ID_SEEK, Buffer.concat([
    element(ID_SEEK_ID, idBytes(ID_CLUSTER)),
    element(ID_SEEK_POSITION, uint(position, 4))
  ])));
  const seekHeadLength = seekHeadFor(0).length;
  const clusterPosition = seekHeadLength + info.length + padding.length;
  const segmentPayload = Buffer.concat([seekHeadFor(clusterPosition), info, padding, cluster]);
  const file = Buffer.concat([
    element(ID_EBML_HEADER, Buffer.alloc(4)),
    element(ID_SEGMENT, segmentPayload)
  ]);

  const container = new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.ok(Math.abs(read.startTimeSeconds - 2.5) < 1e-9, `start was ${read.startTimeSeconds}`);
});

test("a Matroska file that declares no duration says so, rather than saying zero", async () => {
  const cluster = element(ID_CLUSTER, element(ID_TIMESTAMP, uint(0, 1)));
  const file = Buffer.concat([
    element(ID_EBML_HEADER, Buffer.alloc(4)),
    element(ID_SEGMENT, cluster)
  ]);

  const container = new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.equal(read.durationSeconds, null);
  assert.equal(read.startTimeSeconds, 0);
});

test("an MP4 is shown from the end of its empty edit, for as long as mvhd says less that edit", async () => {
  const mvhd = box("mvhd", Buffer.concat([
    Buffer.alloc(4), // version 0 + flags
    Buffer.alloc(8), // creation, modification
    uint(1000, 4), // timescale: ticks per second
    uint(2000, 4), // duration: two seconds
    Buffer.alloc(80)
  ]));
  const elst = box("elst", Buffer.concat([
    Buffer.alloc(4), // version 0 + flags
    uint(1, 4), // one entry
    uint(130, 4), // segment_duration: 0.130 s at the movie timescale
    Buffer.from([0xff, 0xff, 0xff, 0xff]), // media_time -1: an EMPTY edit
    uint(0x00010000, 4) // media_rate 1.0
  ]));
  const trak = box("trak", box("edts", elst));
  const file = Buffer.concat([
    box("ftyp", Buffer.from("isom", "latin1")),
    box("moov", Buffer.concat([mvhd, trak]))
  ]);

  const container = new Mp4Container({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.equal(read.format, "mp4");
  // The plan's timeline begins where the empty edit ends (torrent-tv/meta#178).
  assert.ok(Math.abs(read.durationSeconds - 1.87) < 1e-9, `duration was ${read.durationSeconds}`);
  assert.ok(Math.abs(read.startTimeSeconds - 0.13) < 1e-9, `start was ${read.startTimeSeconds}`);
});

test("an MP4 with no edit list begins at zero, and that is an answer", async () => {
  const mvhd = box("mvhd", Buffer.concat([
    Buffer.alloc(4),
    Buffer.alloc(8),
    uint(600, 4),
    uint(1200, 4),
    Buffer.alloc(80)
  ]));
  const file = Buffer.concat([
    box("ftyp", Buffer.from("isom", "latin1")),
    box("moov", mvhd)
  ]);

  const container = new Mp4Container({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.ok(Math.abs(read.durationSeconds - 2) < 1e-9, `duration was ${read.durationSeconds}`);
  assert.equal(read.startTimeSeconds, 0);
});

/** A RIFF chunk: id, little-endian size, body, and the pad byte an odd body takes. */
function riff(id, body) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from(id, "latin1"), size, body, Buffer.alloc(body.length & 1)]);
}

/** An AVI stream's `strh`, with the fields its length is read from. */
function streamHeader({ type, scale, rate, length, sampleSize }) {
  const strh = Buffer.alloc(56);
  strh.write(type, 0, "latin1");
  strh.writeUInt32LE(scale, 20);
  strh.writeUInt32LE(rate, 24);
  strh.writeUInt32LE(length, 32);
  strh.writeUInt32LE(sampleSize, 44);
  return strh;
}

test("an AVI lasts as long as its longest stream of variable-size samples, as FFmpeg reads it", async () => {
  // The main header says two seconds, as OpenDML has it count the first RIFF
  // only; the streams say the film (torrent-tv/meta#178).
  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(40_000, 0);
  avih.writeUInt32LE(50, 16);
  const bitmap = Buffer.alloc(40);
  bitmap.writeUInt32LE(40, 0);
  bitmap.writeInt32LE(320, 4);
  bitmap.writeInt32LE(240, 8);
  bitmap.write("XVID", 16, "latin1");
  const wave = (tag, blockAlign) => {
    const format = Buffer.alloc(16);
    format.writeUInt16LE(tag, 0);
    format.writeUInt16LE(2, 2);
    format.writeUInt32LE(48_000, 4);
    format.writeUInt32LE(192_000, 8);
    format.writeUInt16LE(blockAlign, 12);
    return format;
  };
  const stream = (strh, strf) => riff("LIST", Buffer.concat([Buffer.from("strl", "latin1"), riff("strh", strh), riff("strf", strf)]));
  const hdrl = riff("LIST", Buffer.concat([Buffer.from("hdrl", "latin1"), riff("avih", avih),
    // Picture: 75 frames at 25 fps.
    stream(streamHeader({ type: "vids", scale: 1, rate: 25, length: 75, sampleSize: 0 }), bitmap),
    // MP3 of variable-size frames: 130 frames of 1152 samples at 48 kHz, 3.12 s.
    stream(streamHeader({ type: "auds", scale: 1152, rate: 48_000, length: 130, sampleSize: 0 }), wave(0x55, 1152)),
    // PCM of fixed-size samples: FFmpeg gives it no length from its header.
    stream(streamHeader({ type: "auds", scale: 4, rate: 192_000, length: 1_920_000, sampleSize: 4 }), wave(1, 4))]));
  const file = riff("RIFF", Buffer.concat([Buffer.from("AVI ", "latin1"), hdrl]));
  const container = new AviContainer({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.ok(Math.abs(read.durationSeconds - 3.12) < 1e-9, `duration was ${read.durationSeconds}`);
  assert.equal(read.startTimeSeconds, 0);
});

test("an AVI whose streams state no length falls back to its main header", async () => {
  const avih = Buffer.concat([
    Buffer.from("avih", "latin1"),
    uint(56, 4),
    Buffer.from(new Uint8Array(new Uint32Array([
      40_000, // dwMicroSecPerFrame: 25 fps
      0, 0, 0,
      50 // dwTotalFrames: two seconds of them
    ]).buffer)),
    Buffer.alloc(36)
  ]);
  const file = Buffer.concat([
    Buffer.from("RIFF", "latin1"),
    uint(0, 4),
    Buffer.from("AVI ", "latin1"),
    Buffer.from("LIST", "latin1"),
    uint(avih.length + 4, 4),
    Buffer.from("hdrl", "latin1"),
    avih
  ]);

  file.writeUInt32LE(file.length - 8, 4);
  file.writeUInt32LE(avih.length + 4, 16);
  file.writeUInt32LE(56, 28);
  const container = new AviContainer({ readRange: readerOver(file), fileSize: file.length });
  const read = await container.readMediaInfo();

  assert.equal(read.format, "avi");
  assert.ok(Math.abs(read.durationSeconds - 2) < 1e-9, `duration was ${read.durationSeconds}`);
  assert.equal(read.startTimeSeconds, 0);
});

// Fields that are no integer: past the element that holds them, or longer than eight bytes (torrent-tv/meta#582).

const AUDIO = { number: 1, type: 2, codecId: "A_AC3" };

/** What a Matroska file of these top-level elements states about itself. */
async function matroskaInfo(...elements) {
  const file = Buffer.concat([element(ID_EBML_HEADER, Buffer.alloc(4)), element(ID_SEGMENT, Buffer.concat(elements))]);
  return new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length }).readMediaInfo();
}

test("a TimestampScale that is no integer is taken for absent, a millisecond a tick", async () => {
  for (const [form, scale] of Object.entries(invalidIntegers(ID_TIMESTAMP_SCALE, uint(2_000_000, 3)))) {
    const info = await matroskaInfo(element(ID_INFO, scale), element(ID_CLUSTER, element(ID_TIMESTAMP, uint(1000, 2))));
    assert.equal(info.startTimeSeconds, 1, form);
  }
});

test("a first cluster whose Timestamp is no integer states no start", async () => {
  for (const [form, timestamp] of Object.entries(invalidIntegers(ID_TIMESTAMP, uint(1, 1)))) {
    const info = await matroskaInfo(element(ID_CLUSTER, timestamp), element(ID_VOID, Buffer.alloc(8)));
    assert.equal(info.startTimeSeconds, null, form);
  }
});

test("a track whose first block stands behind a Timestamp that is no integer states no start", async () => {
  const longer = invalidIntegers(ID_TIMESTAMP, uint(1, 1))["nine bytes"];
  const timed = [element(ID_TIMESTAMP, uint(1000, 2)), element(ID.SIMPLE_BLOCK, Buffer.from([0x81, 0, 0, 0x80, 1]))];
  const startsOf = async (...children) =>
    (await matroskaInfo(element(ID.TRACKS, trackEntry(AUDIO)), element(ID_CLUSTER, Buffer.concat(children)))).trackStarts.map(({ startSeconds }) => startSeconds);
  assert.deepEqual([await startsOf(...timed), await startsOf(longer, ...timed)], [[1], []]);
});

/** The duration read where the SeekHead's `entries` lead to an Info element behind the first cluster. */
async function durationThrough(entries) {
  const cluster = element(ID_CLUSTER, element(ID_TIMESTAMP, uint(0, 1)));
  const headOf = (position) => element(ID_SEEK_HEAD, Buffer.concat(entries(uint(position, 4))));
  const { durationSeconds } = await matroskaInfo(headOf(headOf(0).length + cluster.length), cluster,
    element(ID_INFO, element(ID_DURATION, float64(5000))));
  return durationSeconds;
}
const seekTo = (id, position) => element(ID_SEEK, Buffer.concat([element(ID_SEEK_ID, idBytes(id)), position]));

test("a SeekHead entry whose SeekPosition is no integer is left out, and the next one for the same element is used", async () => {
  for (const [form, invalid] of Object.entries(invalidIntegers(ID_SEEK_POSITION, uint(1, 1)))) {
    assert.equal(await durationThrough((position) => [seekTo(ID_INFO, invalid), seekTo(ID_INFO, element(ID_SEEK_POSITION, position))]), 5, form);
  }
});

test("a SeekHead entry whose SeekID is no integer is left out", async () => {
  for (const [form, invalid] of Object.entries(invalidIntegers(ID_SEEK_ID, idBytes(ID_INFO)))) {
    assert.equal(await durationThrough((position) => [element(ID_SEEK, Buffer.concat([element(ID_SEEK_POSITION, position), invalid]))]), null, form);
  }
});

const SUBTITLES = { number: 1, type: 17, codecId: "S_TEXT/UTF8" };
/** A TrackEntry with `fields` behind its own. */
const entryWith = (track, ...fields) => element(ID.TRACK_ENTRY, Buffer.concat([trackEntry(track).subarray(5), ...fields]));

test("a track whose TrackNumber is no integer is counted, so the ones behind it keep their places", async () => {
  for (const [form, number] of Object.entries(invalidIntegers(ID.TRACK_NUMBER, uint(1, 1)))) {
    const tracks = await tracksOf(entryWith(SUBTITLES, number), trackEntry({ ...SUBTITLES, number: 2 }));
    assert.deepEqual(tracks.map(({ trackNumber, declaredIndex }) => [trackNumber, declaredIndex]), [[Number.NaN, 0], [2, 1]], form);
  }
});

test("a track whose TrackType is no integer is kept as one of an unknown type", async () => {
  for (const [form, type] of Object.entries(invalidIntegers(ID.TRACK_TYPE, uint(17, 1)))) {
    const tracks = await tracksOf(entryWith(SUBTITLES, type), trackEntry({ ...SUBTITLES, number: 2 }));
    assert.deepEqual(tracks.map(({ trackNumber, type: kind, declaredIndex }) => [trackNumber, kind, declaredIndex]),
      [[1, "other", -1], [2, "subtitle", 0]], form);
  }
});

test("a track's flag that is no integer counts as set, and FlagDefault as not 1", async () => {
  const flags = [
    ["isEnabled", 0xb9, 0, AUDIO, true], ["isDefault", 0x88, 1, AUDIO, false], ["isForced", 0x55aa, 0, SUBTITLES, true],
    ["isHearingImpaired", 0x55ab, 0, SUBTITLES, true], ["isVisualImpaired", 0x55ac, 0, AUDIO, true],
    ["isOriginal", 0x55ae, 0, AUDIO, true], ["isCommentary", 0x55af, 0, AUDIO, true]
  ];
  for (const [property, id, value, track, expected] of flags) {
    for (const [form, flag] of Object.entries(invalidIntegers(id, uint(value, 1)))) {
      const [read] = await tracksOf(entryWith(track, flag));
      assert.equal(read[property], expected, `${property}, ${form}`);
    }
  }
});

test("a track's DefaultDuration, SeekPreRoll or CodecDelay that is no integer is taken for absent", async () => {
  const [without] = await tracksOf(trackEntry(AUDIO));
  for (const [property, id] of [["defaultDurationSeconds", 0x23e383], ["seekPrerollSeconds", 0x56bb], ["codecDelaySeconds", 0x56aa]]) {
    for (const [form, field] of Object.entries(invalidIntegers(id, uint(40_000_000, 4)))) {
      const [read] = await tracksOf(entryWith(AUDIO, field));
      assert.equal(read[property], without[property], `${property}, ${form}`);
    }
  }
});

test("a SamplingFrequency that runs past its Audio element is absent, and the file keeps its tracks", async () => {
  // Seven bytes of 44 100 as a double, stated as eight.
  const audio = element(0xe1, elementStating(0xb5, 8, float64(44_100).subarray(0, 7)));
  for (const [place, entry] of [["the end of the entry", entryWith(AUDIO, audio)], ["another field", entryWith(AUDIO, audio, element(ID_VOID, Buffer.alloc(8)))]]) {
    const tracks = await tracksOf(entry).catch((error) => error.name);
    assert.deepEqual(Array.isArray(tracks) ? tracks.map((track) => track.samplingFrequency) : tracks, [null], `before ${place}`);
  }
});
