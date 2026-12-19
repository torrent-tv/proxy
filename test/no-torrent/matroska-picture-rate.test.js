/**
 * @file The picture rate a Matroska video track states, whatever its codec
 * (torrent-tv/meta#520, OpenSpec change `source-picture-rate`).
 *
 * Fixtures are built byte by byte (`helpers/matroska-file.js`) and read through
 * `readTracks()`: a TrackEntry with its Video size, its `DefaultDuration` and its
 * `CodecPrivate`, and an MPEG-1/2 sequence header written bit by bit. No ffmpeg,
 * no torrent: the files are parsed as data.
 *
 * The rate is the codec's own statement first (an H.264 SPS with a fixed rate, an
 * MPEG-1/2 sequence header), then the container's `DefaultDuration`, which is
 * nanoseconds per frame (RFC 9559), and otherwise nothing.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { mpegVideoConfiguration } from "../../services/media/container/mpeg-video-configuration.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { audioEntry, tracksOf, videoEntry } from "./helpers/matroska-tracks.js";

/** 41708333 ns per frame: the 24000/1001 rate of a film, as a DVD rip writes it. */
const FILM_NANOSECONDS = 41_708_333;
const FILM_RATE = 1e9 / FILM_NANOSECONDS;

/** The picture rate of the one video track of a file. */
async function rateOf(entry) {
  const tracks = await tracksOf(entry);
  return tracks.find((track) => track.type === "video").fps;
}

/**
 * An MPEG-1/2 sequence header of 720x480 with `frame_rate_code` `rateCode` and,
 * when `extension` is given, a sequence extension with those rate extensions.
 *
 * @param {{ width?: number, height?: number, rateCode: number, extension?: { n: number, d: number } | null }} header
 * @returns {Buffer}
 */
function sequenceHeader({ width = 720, height = 480, rateCode, extension = null }) {
  let bits = "";
  const put = (value, count) => { bits += value.toString(2).padStart(count, "0"); };
  // sequence_header: size, aspect_ratio_information 2, frame_rate_code, bit_rate 18 bits, a marker bit,
  // vbv_buffer_size 10 bits, constrained_parameters_flag and no loaded quantiser matrix.
  put(width, 12); put(height, 12); put(2, 4); put(rateCode, 4); put(0x3ffff, 18); put(1, 1); put(112, 10); put(0, 1); put(0, 1); put(0, 1);
  const header = Buffer.concat([Buffer.from([0, 0, 1, 0xb3]), Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)))]);
  if (extension === null) {
    return header;
  }
  bits = "";
  // sequence_extension: id 1, profile and level, progressive, 4:2:0, no size extensions, no bit rate
  // extension, a marker bit, no vbv extension, low_delay 0, then the two frame rate extensions.
  put(1, 4); put(0x48, 8); put(1, 1); put(1, 2); put(0, 2); put(0, 2); put(0, 12); put(1, 1); put(0, 8); put(0, 1);
  put(extension.n, 2); put(extension.d, 5);
  return Buffer.concat([header, Buffer.from([0, 0, 1, 0xb5]), Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)))]);
}

/**
 * Float arithmetic: a rate computed as `1e9 / ns` and one computed as `1 / (ns / 1e9)` differ in the
 * last bits, so rates are compared to a billionth of a frame per second.
 */
function assertRate(actual, expected, message) {
  assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `${message ?? "rate"}: got ${actual}, wanted ${expected}`);
}

// ---------------------------------------------------------------------------
// AC-2: MPEG-1 and MPEG-2
// ---------------------------------------------------------------------------

test("the sequence headers these checks are built from read as they were built", () => {
  const coded = mpegVideoConfiguration(sequenceHeader({ rateCode: 1, extension: { n: 0, d: 0 } }));
  assert.deepEqual([coded.width, coded.height, coded.fps, coded.codecId], [720, 480, 24000 / 1001, "mpeg2video"]);
  assert.equal(mpegVideoConfiguration(sequenceHeader({ rateCode: 3, extension: { n: 1, d: 0 } })).fps, 50);
  assert.equal(mpegVideoConfiguration(sequenceHeader({ rateCode: 3, extension: { n: 1, d: 1 } })).fps, 25);
  assert.deepEqual(
    [mpegVideoConfiguration(sequenceHeader({ rateCode: 3 })).fps, mpegVideoConfiguration(sequenceHeader({ rateCode: 3 })).codecId],
    [25, "mpeg1video"]
  );
  assert.throws(() => mpegVideoConfiguration(sequenceHeader({ rateCode: 1 }).subarray(0, 8)), /truncated/);
  assert.throws(() => mpegVideoConfiguration(sequenceHeader({ rateCode: 0 })), /invalid/);
  assert.equal(mpegVideoConfiguration(Buffer.from([0, 0, 1, 0xb8, 1, 2, 3, 4, 5, 6, 7, 8])), null);
});

test("an MPEG-2 track's sequence header states the rate, not the container's DefaultDuration", { todo: "AC-2" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: 40_000_000,
    codecPrivate: sequenceHeader({ rateCode: 1, extension: { n: 0, d: 0 } }) }));
  assert.equal(fps, 24000 / 1001, "frame_rate_code 1, not the 25 that DefaultDuration says");
});

test("an MPEG-2 header with frame_rate_code 4 reads 30000/1001 whatever DefaultDuration says", { todo: "AC-2" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS,
    codecPrivate: sequenceHeader({ rateCode: 4, extension: { n: 0, d: 0 } }) }));
  assert.equal(fps, 30000 / 1001);
});

test("an MPEG-2 header with rate extensions n=1, d=0 states twice its coded rate", { todo: "AC-2" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: 40_000_000,
    codecPrivate: sequenceHeader({ rateCode: 3, extension: { n: 1, d: 0 } }) }));
  assert.equal(fps, 50);
});

test("an MPEG-2 header with rate extensions n=1, d=1 states the coded rate", { todo: "AC-2" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS,
    codecPrivate: sequenceHeader({ rateCode: 3, extension: { n: 1, d: 1 } }) }));
  assert.equal(fps, 25);
});

test("an MPEG-1 track's sequence header, which has no extension, states the rate", { todo: "AC-2" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_MPEG1", defaultDuration: FILM_NANOSECONDS,
    codecPrivate: sequenceHeader({ rateCode: 3 }) }));
  assert.equal(fps, 25);
});

test("an MPEG-2 track with no CodecPrivate takes the rate of DefaultDuration", { todo: "AC-2" }, async () => {
  assertRate(await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS })), FILM_RATE);
});

test("an MPEG-2 CodecPrivate with no sequence start code takes the rate of DefaultDuration", { todo: "AC-2" }, async () => {
  assertRate(await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS,
    codecPrivate: Buffer.from([0, 0, 1, 0xb8, 1, 2, 3, 4, 5, 6, 7, 8]) })), FILM_RATE);
});

test("an MPEG-2 CodecPrivate with no start code and no DefaultDuration gives no rate", async () => {
  assert.equal(await rateOf(videoEntry({ codecId: "V_MPEG2", codecPrivate: Buffer.from([9, 9, 9, 9, 9, 9, 9, 9]) })), null);
});

test("an MPEG-2 CodecPrivate that is a truncated sequence header takes the rate of DefaultDuration and the track table resolves", { todo: "AC-2" }, async () => {
  const truncated = sequenceHeader({ rateCode: 1 }).subarray(0, 8);
  const tracks = await tracksOf(
    videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS, codecPrivate: truncated }),
    audioEntry({ defaultDuration: 32_000_000 })
  );
  assert.equal(tracks.length, 2, "the soundtrack is read after the damaged picture track");
  assertRate(tracks.find((track) => track.type === "video").fps, FILM_RATE);
});

test("a truncated sequence header and no DefaultDuration give no rate, and the track table resolves", async () => {
  const tracks = await tracksOf(
    videoEntry({ codecId: "V_MPEG2", codecPrivate: sequenceHeader({ rateCode: 1 }).subarray(0, 8) }),
    audioEntry({})
  );
  assert.equal(tracks.length, 2);
  assert.equal(tracks.find((track) => track.type === "video").fps, null);
});

test("a sequence header whose frame_rate_code is reserved takes the rate of DefaultDuration", { todo: "AC-2" }, async () => {
  assertRate(await rateOf(videoEntry({ codecId: "V_MPEG2", defaultDuration: FILM_NANOSECONDS,
    codecPrivate: sequenceHeader({ rateCode: 0, extension: { n: 0, d: 0 } }) })), FILM_RATE);
});

// ---------------------------------------------------------------------------
// AC-3: the other codecs
// ---------------------------------------------------------------------------

for (const codecId of ["V_VP8", "V_VP9", "V_AV1", "V_MPEG4/ISO/ASP", "V_MPEG1", "V_MS/VFW/FOURCC"]) {
  test(`a ${codecId} track with DefaultDuration 40000000 reads 25`, { todo: "AC-3" }, async () => {
    assertRate(await rateOf(videoEntry({ codecId, defaultDuration: 40_000_000 })), 25);
  });
}

test("a track whose codec is not MPEG-1/2 does not read the rate of a sequence header in its CodecPrivate", { todo: "AC-3" }, async () => {
  const fps = await rateOf(videoEntry({ codecId: "V_VP9", defaultDuration: 40_000_000,
    codecPrivate: sequenceHeader({ rateCode: 1, extension: { n: 0, d: 0 } }) }));
  assertRate(fps, 25);
});

test("an H.264 track whose SPS states no fixed rate reads the rate of DefaultDuration", { todo: "AC-3" }, async () => {
  assertRate(await rateOf(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: 33_366_666,
    codecPrivate: avcConfiguration({ fixedRate: false }) })), 1e9 / 33_366_666);
});

test("an H.264 track whose SPS states a fixed rate keeps it over DefaultDuration", async () => {
  assert.equal(await rateOf(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: 33_366_666,
    codecPrivate: avcConfiguration() })), 25, "the SPS fixes 25 frames a second");
});

test("a video track with neither a codec rate nor DefaultDuration reads no rate", async () => {
  assert.equal(await rateOf(videoEntry({ codecId: "V_VP9" })), null);
});

test("a video track whose DefaultDuration is 0 reads no rate", async () => {
  assert.equal(await rateOf(videoEntry({ codecId: "V_VP9", defaultDuration: 0 })), null);
});

test("an H.264 track whose SPS states no fixed rate and whose DefaultDuration is 0 reads no rate", async () => {
  assert.equal(await rateOf(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: 0,
    codecPrivate: avcConfiguration({ fixedRate: false }) })), null);
});

test("a soundtrack with DefaultDuration has no picture rate", async () => {
  const tracks = await tracksOf(videoEntry({ codecId: "V_VP9", defaultDuration: 40_000_000 }), audioEntry({ defaultDuration: 32_000_000 }));
  assert.equal(tracks.find((track) => track.type === "audio").fps ?? null, null);
});
