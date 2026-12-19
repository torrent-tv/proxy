/**
 * @file The picture rate a codec header states, and the source every reader names for the rate it gives
 * (torrent-tv/meta#520, OpenSpec change `picture-rate-from-timing`, AC-10).
 *
 * The headers are written bit by bit from the documents that define them (`helpers/codec-headers.js`): the AV1
 * sequence header's `timing_info`, the MPEG-4 Part 2 VOL's `fixed_vop_rate`, the VC-1 advanced profile frame rate.
 * They are read from a Matroska `CodecPrivate` and, for AV1 and MPEG-4, from an MP4 sample entry. A header that is
 * absent, truncated or invalid states no rate, and the rate is then `DefaultDuration`'s (Matroska) or the `stts`
 * count's (MP4), and the track table still resolves. No ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { AsfContainer } from "../../services/media/container/AsfContainer.js";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { MpegPsContainer } from "../../services/media/container/MpegPsContainer.js";
import { MpegTsContainer } from "../../services/media/container/MpegTsContainer.js";
import { VideoTrack } from "../../services/media/tracks/VideoTrack.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { av1Configuration, av1Obu, mpeg4Configuration, vc1Configuration } from "./helpers/codec-headers.js";
import { audioEntry, tracksOf, videoEntry } from "./helpers/matroska-tracks.js";
import { sequenceHeader } from "./helpers/mpeg-video-header.js";
import { STREAM_TYPE, crc32Mpeg2, tables, videoPes } from "./helpers/mpeg-ts-file.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { movieFile, readerOf } from "./helpers/mp4-movie.js";

const FILM = 24000 / 1001;
const NTSC = 30000 / 1001;
/** 40 ms a frame: the container says 25. */
const DEFAULT_DURATION = 40_000_000;

const near = (actual, expected, message) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `${message ?? "rate"}: got ${actual}, wanted ${expected}`);

/** The rate readers the design names, imported when a test needs them: they do not exist before the change. */
const readers = {
  av1: async () => (await import("../../services/media/container/av1-configuration.js")).av1SequenceRate,
  vc1: async () => (await import("../../services/media/container/vc1-configuration.js")).vc1SequenceRate,
  mpeg4: async () => (await import("../../services/media/container/mpeg4-picture-timing.js")).mpeg4VolRate
};

/** The video track and the whole table `readTracks()` gives for a Matroska file of this picture track and a soundtrack. */
async function matroska(entry) {
  const tracks = await tracksOf(entry, audioEntry({}));
  return { video: tracks.find((track) => track.type === "video"), tracks };
}

// ---------------------------------------------------------------------------
// AV1: the sequence header's timing_info (AV1 specification §5.5.1, §5.5.3)
// ---------------------------------------------------------------------------

const AV1_FILM = { unitsInTick: 1001, timeScale: 24000, equalPictureInterval: true, ticksPerPicture: 1 };
const av1Track = (options, extra = {}) => videoEntry({ codecId: "V_AV1", defaultDuration: DEFAULT_DURATION, codecPrivate: av1Configuration(options), ...extra });

test("a Matroska V_AV1 track whose timing_info has equal_picture_interval reads its rate from the header, not DefaultDuration", { todo: "AC-10" }, async () => {
  const { video } = await matroska(av1Track({ timing: AV1_FILM }));
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "codec header");
});

test("a V_AV1 track reads its rate from the header when it has no DefaultDuration", { todo: "AC-10" }, async () => {
  const { video } = await matroska(av1Track({ timing: AV1_FILM }, { defaultDuration: null }));
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "codec header");
});

test("an AV1 header with several ticks per picture divides the clock by them: 120000 / (1001 x 5)", { todo: "AC-10" }, async () => {
  const { video } = await matroska(av1Track({ timing: { unitsInTick: 1001, timeScale: 120000, equalPictureInterval: true, ticksPerPicture: 5 } }));
  near(video.fps, FILM);
});

test("an AV1 header without equal_picture_interval states no rate: DefaultDuration's is read as the container's", { todo: "AC-10" }, async () => {
  const { video } = await matroska(av1Track({ timing: { ...AV1_FILM, equalPictureInterval: false } }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

for (const [name, options] of [
  ["no timing_info", { timing: null }],
  ["a reduced still picture header", { reduced: true }],
  ["a zero num_units_in_display_tick", { timing: { ...AV1_FILM, unitsInTick: 0 } }],
  ["a zero time_scale", { timing: { ...AV1_FILM, timeScale: 0 } }],
  ["a timing_info cut inside time_scale", { timing: AV1_FILM, cutAfterBits: 64 }],
  ["a num_ticks_per_picture_minus_1 cut inside its uvlc", { timing: { ...AV1_FILM, timeScale: 120000, ticksPerPicture: 5 }, cutAfterBits: 72 }],
  ["a header cut before timing_info", { timing: AV1_FILM, cutAfterBits: 3 }],
  ["an av1C with no configOBUs", { withObu: false }],
  ["an OBU that is not a sequence header", { timing: AV1_FILM, obuType: 5 }]
]) {
  test(`an AV1 header with ${name} states no rate, the table resolves, and DefaultDuration gives 25`, { todo: "AC-10" }, async () => {
    const { video, tracks } = await matroska(av1Track(options));
    assert.equal(tracks.length, 2, "the soundtrack is read after the damaged picture track");
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

test("an AV1 header that states no rate and a track with no DefaultDuration state no rate", async () => {
  const { video } = await matroska(av1Track({ timing: null }, { defaultDuration: null }));
  assert.equal(video.fps, null);
});

/** A padding OBU (type 15): its payload is bytes that, read as OBU headers, would not lead to the sequence header. */
const padding = (size, options = {}) => av1Obu({ type: 15, payload: Buffer.alloc(size, 0xff), ...options });
const TEMPORAL_DELIMITER = av1Obu({ type: 2 });

/** What the video track reads from an AV1 header whose OBUs are laid out by `options`. */
async function av1Read(options, extra = {}) {
  return (await matroska(av1Track({ timing: AV1_FILM, ...options }, extra))).video;
}

const assertHeaderRate = (video) => {
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "codec header");
};
const assertContainerRate = (video) => {
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
};

test("an av1C whose configOBUs open with a temporal delimiter and a padding OBU reads the sequence header after them", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [TEMPORAL_DELIMITER, padding(10)] }));
});

test("an OBU before the sequence header whose obu_size is 100, a single byte with bit 6 set, is skipped whole", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [padding(100)] }));
});

test("an OBU before the sequence header whose obu_size 200 takes two leb128 bytes is skipped whole", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [padding(200, { sizeBytes: 2 })] }));
});

test("an OBU before the sequence header whose obu_size 5 is written in eight leb128 bytes is skipped whole", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [padding(5, { sizeBytes: 8 })] }));
});

test("an OBU of the reserved type 9 before the sequence header is not taken for one", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [av1Obu({ type: 9, payload: Buffer.alloc(3) })] }));
});

test("a sequence header OBU with an extension byte reads its rate from the payload after the extension", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ extension: true }));
});

test("a padding OBU with an extension byte before the sequence header is skipped by its obu_size", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ before: [padding(6, { extension: true })] }));
});

test("a sequence header OBU with no size field runs to the end of the configOBUs and states its rate", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ sizeField: false }));
});

test("a sequence header OBU whose obu_size takes three leb128 bytes reads its rate", { todo: "AC-10" }, async () => {
  assertHeaderRate(await av1Read({ sizeBytes: 3 }));
});

test("a sequence header cut inside time_scale states no rate even when another OBU follows it", { todo: "AC-10" }, async () => {
  assertContainerRate(await av1Read({ cutAfterBits: 64, after: [padding(16, { sizeBytes: 1 })] }));
  assertContainerRate(await av1Read({ cutAfterBits: 64, after: [av1Obu({ type: 15, payload: Buffer.alloc(16, 0xff) })] }));
});

test("an OBU before the sequence header whose size does not end in eight leb128 bytes makes the header invalid", { todo: "AC-10" }, async () => {
  // Eight bytes with bit 7 set never end a leb128; the bytes after them, read as a sequence header, are not a statement.
  const payload = av1Configuration({ timing: AV1_FILM }).subarray(6);
  const header = Buffer.from([(15 << 3) | 0x02, 0x80, (1 << 3) | 0x82, 0x80 | payload.length, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00]);
  const record = av1Configuration({ withObu: false });
  assert.equal((await readers.av1())(Buffer.concat([record, header, payload])), null);
});

test("a sequence header with timing_info_present_flag 0 states no rate whatever follows the flag", { todo: "AC-10" }, async () => {
  // Fifteen operating points of idc 0xfff fill the bits after the flag with ones: read as timing_info they would give a rate.
  assertContainerRate(await av1Read({ timing: null, operatingPoints: 15, operatingIdc: 0xfff }));
});

test("a reduced still picture header states no rate, even where bits read as timing_info would give one", { todo: "AC-10" }, async () => {
  // seq_level_idx 31 opens with a one, and color_range, the bit where equal_picture_interval would be read, is a one.
  assertContainerRate(await av1Read({ reduced: true, reducedLevel: 31, colorDescription: [2, 2, 2], colorRange: true }));
});

test("a time_scale of 0 states no rate", { todo: "AC-10" }, async () => {
  assert.equal((await readers.av1())(av1Configuration({ timing: { ...AV1_FILM, timeScale: 0 } })), null);
});

test("an av1C with no sequence header OBU states no rate", { todo: "AC-10" }, async () => {
  const rateOf = await readers.av1();
  assert.equal(rateOf(av1Configuration({ obuType: 5, timing: AV1_FILM })), null);
  assert.equal(rateOf(av1Configuration({ withObu: false })), null);
});

test("a num_ticks_per_picture_minus_1 of 31 leading zeros reads its value bits: 2^31 ticks a picture", { todo: "AC-10" }, async () => {
  const video = await av1Read({ timing: { unitsInTick: 1001, timeScale: 4_000_000_000, equalPictureInterval: true, ticksPerPicture: 2 ** 31 } });
  assert.ok(Math.abs(video.fps / (4_000_000_000 / (1001 * 2 ** 31)) - 1) < 1e-12, `rate ${video.fps}`);
  assert.equal(video.fpsSource, "codec header");
});

test("a num_ticks_per_picture_minus_1 of 32 leading zeros is 2^32 - 1 and reads no value bits: 2^32 ticks a picture", { todo: "AC-10" }, async () => {
  const video = await av1Read({ timing: { unitsInTick: 1, timeScale: 2 ** 32 - 1, equalPictureInterval: true, ticksPerPicture: 2 ** 32 } });
  assert.ok(Math.abs(video.fps / ((2 ** 32 - 1) / 2 ** 32) - 1) < 1e-12, `rate ${video.fps}`);
  assert.equal(video.fpsSource, "codec header");
});

// ---------------------------------------------------------------------------
// MPEG-4 Part 2: fixed_vop_rate in the Video Object Layer (ISO/IEC 14496-2 §6.2.3)
// ---------------------------------------------------------------------------

const mpeg4Track = (options, codecId = "V_MPEG4/ISO/ASP", extra = {}) =>
  videoEntry({ codecId, defaultDuration: DEFAULT_DURATION, codecPrivate: mpeg4Configuration(options), ...extra });

for (const codecId of ["V_MPEG4/ISO/SP", "V_MPEG4/ISO/ASP", "V_MPEG4/ISO/AP"]) {
  test(`a ${codecId} track whose VOL states resolution 30000, fixed_vop_rate 1 and increment 1001 reads 30000/1001`, { todo: "AC-10" }, async () => {
    const { video } = await matroska(mpeg4Track({}, codecId));
    near(video.fps, NTSC);
    assert.equal(video.fpsSource, "codec header");
  });
}

test("an MPEG-4 VOL with a resolution that is a power of two reads its increment in exactly that many bits: 16 / 1", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ resolution: 16, increment: 1 }));
  near(video.fps, 16);
});

test("an MPEG-4 VOL with resolution 25 and increment 1 reads 25", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ resolution: 25, increment: 1 }, "V_MPEG4/ISO/ASP", { defaultDuration: 33_366_666 }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "codec header");
});

for (const [name, options] of [
  ["a layer identifier", { identifier: true }],
  ["an extended aspect ratio", { aspect: 15 }],
  ["vol_control_parameters with VBV parameters", { control: true }],
  ["all three", { identifier: true, aspect: 15, control: true }]
]) {
  test(`an MPEG-4 VOL with ${name} still reads 30000/1001`, { todo: "AC-10" }, async () => {
    const { video } = await matroska(mpeg4Track(options));
    near(video.fps, NTSC);
  });
}

for (const [name, options] of [
  ["fixed_vop_rate 0", { fixedRate: false }],
  ["a zero fixed_vop_time_increment", { increment: 0 }],
  ["a non-rectangular shape", { shape: 1 }],
  ["a VOL cut inside vop_time_increment_resolution", { cutAfterBits: 32 }],
  ["a VOL cut inside fixed_vop_time_increment", { cutAfterBits: 40 }],
  ["no VOL start code", { withStartCode: false }]
]) {
  test(`an MPEG-4 header with ${name} states no rate: DefaultDuration gives 25, and the table resolves`, { todo: "AC-10" }, async () => {
    const { video, tracks } = await matroska(mpeg4Track(options));
    assert.equal(tracks.length, 2);
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

test("a VOL opened by the start code 0x2f, the last of the video_object_layer start codes, reads its rate", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ startCode: [0, 0, 1, 0x2f] }));
  near(video.fps, NTSC);
  assert.equal(video.fpsSource, "codec header");
});

test("a start code of a video object, 0x1f, is not a VOL start code", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ startCode: [0, 0, 1, 0x1f] }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

for (const [name, startCode] of [["a first byte", [0x55, 0, 1, 0x20]], ["a second byte", [0, 0x55, 1, 0x20]], ["a third byte", [0, 0, 2, 0x20]]]) {
  test(`bytes that are a VOL start code but for ${name} are not one`, { todo: "AC-10" }, async () => {
    const { video } = await matroska(mpeg4Track({ startCode }));
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

test("a VOL with fixed_vop_rate 0 states no rate whatever bytes follow it", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ fixedRate: false, tail: Buffer.alloc(8, 0xff) }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an MPEG-4 VOL with resolution 20, 5 bits for the increment, and increment 1 reads 20", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ resolution: 20, increment: 1 }));
  near(video.fps, 20);
  assert.equal(video.fpsSource, "codec header");
});

test("an MPEG-4 VOL with resolution 600, 10 bits for the increment, and increment 25 reads 24", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ resolution: 600, increment: 25 }));
  near(video.fps, 24);
});

test("an MPEG-4 VOL with resolution 1 reads its increment in one bit: 1 / 1", { todo: "AC-10" }, async () => {
  const { video } = await matroska(mpeg4Track({ resolution: 1, increment: 1 }));
  near(video.fps, 1);
  assert.equal(video.fpsSource, "codec header");
});

test("an MPEG-4 VOL cut inside its fixed_vop_time_increment states no rate", { todo: "AC-10" }, async () => {
  assert.equal((await readers.mpeg4())(mpeg4Configuration({ cutAfterBits: 40 })), null);
});

test("an H.264 track is not read as MPEG-4 Part 2: its SPS rate and not a VOL decides", async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: 33_366_666, codecPrivate: avcConfiguration() }));
  assert.equal(video.fps, 25, "the SPS fixes 25 frames a second");
});

// ---------------------------------------------------------------------------
// VC-1: the advanced profile sequence header's frame rate (FFmpeg vc1.c decode_sequence_header_adv)
// ---------------------------------------------------------------------------

const vc1Track = (options, extra = {}) => videoEntry({ codecId: "V_MS/VFW/FOURCC", defaultDuration: DEFAULT_DURATION, codecPrivate: vc1Configuration(options), ...extra });

/** `ff_vc1_fps_nr` and `ff_vc1_fps_dr` of FFmpeg `libavcodec/vc1data.c`. */
const FPS_NR = [24, 25, 30, 50, 60, 48, 72];
const FPS_DR = [1000, 1001];

for (let nr = 1; nr <= 7; nr += 1) {
  for (let dr = 1; dr <= 2; dr += 1) {
    test(`a WVC1 sequence header with FRAMERATENR ${nr} and FRAMERATEDR ${dr} reads ${FPS_NR[nr - 1]} x 1000 / ${FPS_DR[dr - 1]}`, { todo: "AC-10" }, async () => {
      const { video } = await matroska(vc1Track({ rate: { indicator: 0, nr, dr } }));
      near(video.fps, (FPS_NR[nr - 1] * 1000) / FPS_DR[dr - 1]);
      assert.equal(video.fpsSource, "codec header");
    });
  }
}

test("a WVC1 sequence header with FRAMERATEIND 1 and FRAMERATEEXP 799 reads (799 + 1) / 32 = 25", { todo: "AC-10" }, async () => {
  const { video } = await matroska(vc1Track({ rate: { indicator: 1, exp: 799 } }, { defaultDuration: FILM_NS }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "codec header");
});

test("a WVC1 sequence header with FRAMERATEEXP 0 reads 1/32", { todo: "AC-10" }, async () => {
  const { video } = await matroska(vc1Track({ rate: { indicator: 1, exp: 0 } }));
  near(video.fps, 1 / 32);
});

for (const [name, options] of [
  ["FRAMERATENR 0", { rate: { indicator: 0, nr: 0, dr: 1 } }],
  ["FRAMERATENR 8", { rate: { indicator: 0, nr: 8, dr: 1 } }],
  ["FRAMERATEDR 0", { rate: { indicator: 0, nr: 1, dr: 0 } }],
  ["FRAMERATEDR 3", { rate: { indicator: 0, nr: 1, dr: 3 } }],
  ["no FRAMERATE_FLAG", { rate: null }],
  ["no DISPLAY_EXT", { displayExtension: false }],
  ["a profile that is not the advanced one", { profile: 1 }],
  ["a header cut inside DISP_VERT_SIZE", { cutAfterBits: 72 }],
  ["a header cut inside FRAMERATENR", { cutAfterBits: 80 }],
  ["no sequence header start code", { withStartCode: false }]
]) {
  test(`a WVC1 header with ${name} states no rate: DefaultDuration gives 25, and the table resolves`, { todo: "AC-10" }, async () => {
    const { video, tracks } = await matroska(vc1Track(options));
    assert.equal(tracks.length, 2);
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

for (const [name, options] of [
  ["an aspect ratio flag with ASPECT_RATIO 3", { aspect: 3 }],
  ["an extended aspect ratio, ASPECT_RATIO 15", { aspect: 15 }]
]) {
  test(`a WVC1 header with ${name} still reads its rate`, { todo: "AC-10" }, async () => {
    const { video } = await matroska(vc1Track({ ...options, rate: { indicator: 0, nr: 1, dr: 2 } }));
    near(video.fps, FILM);
  });
}

test("a WVC1 header with no DISPLAY_EXT states no rate whatever bytes follow it", { todo: "AC-10" }, async () => {
  const video = (await matroska(vc1Track({ displayExtension: false, tail: Buffer.alloc(12, 0xff) }))).video;
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("a WVC1 header with FRAMERATE_FLAG 0 and a COLOR_FORMAT_FLAG 1 states no rate", { todo: "AC-10" }, async () => {
  const video = (await matroska(vc1Track({ rate: null, colorFormat: true }))).video;
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("a WVC1 header with a COLOR_FORMAT_FLAG 1 after its rate still reads the rate", { todo: "AC-10" }, async () => {
  const video = (await matroska(vc1Track({ colorFormat: true, rate: { indicator: 0, nr: 1, dr: 2 } }))).video;
  near(video.fps, FILM);
});

test("a start code inside the BITMAPINFOHEADER is not the sequence header start code", { todo: "AC-10" }, async () => {
  const bytes = vc1Configuration({ rate: { indicator: 0, nr: 1, dr: 2 } });
  Buffer.from([0, 0, 1, 0x0f]).copy(bytes, 24);
  near((await matroska(videoEntry({ codecId: "V_MS/VFW/FOURCC", defaultDuration: DEFAULT_DURATION, codecPrivate: bytes }))).video.fps, FILM);
});

test("a start code that begins in the last byte of the BITMAPINFOHEADER is not after it", { todo: "AC-10" }, async () => {
  const whole = vc1Configuration({ withStartCode: false, rate: { indicator: 0, nr: 1, dr: 2 } });
  const bytes = Buffer.concat([whole.subarray(0, 40), Buffer.from([0, 1, 0x0f]), whole.subarray(40)]);
  const { video } = await matroska(videoEntry({ codecId: "V_MS/VFW/FOURCC", defaultDuration: DEFAULT_DURATION, codecPrivate: bytes }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("a WVC1 header cut inside its rate states no rate", { todo: "AC-10" }, async () => {
  assert.equal((await readers.vc1())(vc1Configuration({ cutAfterBits: 80 })), null);
  assert.equal((await readers.vc1())(vc1Configuration({ cutAfterBits: 72 })), null);
});

for (const fourcc of ["XVID", "WVC2", "WVC "]) {
  test(`a track of the FOURCC ${JSON.stringify(fourcc)} does not read a VC-1 header`, { todo: "AC-10" }, async () => {
    const { video } = await matroska(vc1Track({ fourcc, rate: { indicator: 0, nr: 1, dr: 2 } }));
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

const FILM_NS = 41_708_333;

// ---------------------------------------------------------------------------
// MP4: av01 with av1C and mp4v with esds
// ---------------------------------------------------------------------------

const TIMESCALE = 1000;

/** The video track `readTracks()` gives a progressive MP4 of one video track holding these sample entry boxes. */
async function mp4Video(codec, entryBoxes) {
  const bytes = movieFile({ movieDuration: 1920, tracks: [{ id: 1, kind: "video", timescale: TIMESCALE, durations: [[48, 40]], codec, entryBoxes }] });
  const tracks = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  return tracks.find((track) => track.type === "video");
}

/** An `esds` box whose DecoderSpecificInfo holds `config`, as MPEG-4 Systems writes it (ISO/IEC 14496-1 §7.2.6). */
function esds(config) {
  const descriptor = (tag, payload) => Buffer.concat([Buffer.from([tag, payload.length]), payload]);
  // objectTypeIndication 0x20 (Visual ISO/IEC 14496-2), streamType 4 (visual) + reserved bit, bufferSizeDB, maxBitrate, avgBitrate.
  const decoderConfig = descriptor(0x04, Buffer.concat([Buffer.from([0x20, 0x11, 0, 0, 0]), u32(0, 0), descriptor(0x05, config)]));
  const slConfig = descriptor(0x06, Buffer.from([2]));
  return fullBox("esds", descriptor(0x03, Buffer.concat([Buffer.from([0, 1, 0]), decoderConfig, slConfig])));
}

test("an MP4 av01 track whose av1C states its timing reads the header's rate over the stts count's", { todo: "AC-10" }, async () => {
  const video = await mp4Video("av01", [box("av1C", av1Configuration({ timing: AV1_FILM }))]);
  assert.equal(video.codecId, "av01");
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "codec header");
});

for (const [name, options] of [
  ["equal_picture_interval 0", { timing: { ...AV1_FILM, equalPictureInterval: false } }],
  ["no timing_info", { timing: null }],
  ["a truncated sequence header", { timing: AV1_FILM, cutAfterBits: 64 }]
]) {
  test(`an MP4 av01 track whose av1C has ${name} reads the stts count's rate`, { todo: "AC-10" }, async () => {
    const video = await mp4Video("av01", [box("av1C", av1Configuration(options))]);
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

test("an MP4 av01 track with no av1C box reads the stts count's rate", { todo: "AC-10" }, async () => {
  const video = await mp4Video("av01", []);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an MP4 mp4v track whose esds holds a VOL with fixed_vop_rate 1 reads 30000/1001", { todo: "AC-10" }, async () => {
  const video = await mp4Video("mp4v", [esds(mpeg4Configuration({}))]);
  near(video.fps, NTSC);
  assert.equal(video.fpsSource, "codec header");
});

for (const [name, options] of [
  ["fixed_vop_rate 0", { fixedRate: false }],
  ["a truncated VOL", { cutAfterBits: 40 }],
  ["no VOL start code", { withStartCode: false }]
]) {
  test(`an MP4 mp4v track whose VOL has ${name} reads the stts count's rate`, { todo: "AC-10" }, async () => {
    const video = await mp4Video("mp4v", [esds(mpeg4Configuration(options))]);
    near(video.fps, 25);
    assert.equal(video.fpsSource, "container header");
  });
}

test("an MP4 track of another codec does not take a rate from an esds box it carries", { todo: "AC-10" }, async () => {
  const video = await mp4Video("vp09", [esds(mpeg4Configuration({ resolution: 16, increment: 1 }))]);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an MP4 mp4v track whose esds descriptor runs past its box reads the stts count's rate, and the table resolves", { todo: "AC-10" }, async () => {
  const video = await mp4Video("mp4v", [fullBox("esds", Buffer.from([0x03, 0x7f, 0, 1, 0]))]);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an MP4 video track with no codec rate and no sample duration has no rate and no rate source", { todo: "AC-10" }, async () => {
  const bytes = movieFile({ movieDuration: 0, tracks: [{ id: 1, kind: "video", timescale: TIMESCALE, durations: [], codec: "vp09" }] });
  const [video] = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  assert.equal(video.fps, null);
  assert.equal(video.fpsSource, null);
});

test("an MP4 file with no moov box has no tracks", async () => {
  const bytes = box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isom"));
  assert.deepEqual(await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks(), []);
});

test("an MP4 mp4v track with no esds box reads the stts count's rate", { todo: "AC-10" }, async () => {
  const video = await mp4Video("mp4v", []);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

// ---------------------------------------------------------------------------
// The source every existing reader names
// ---------------------------------------------------------------------------

test("a Matroska H.264 track whose SPS states a fixed rate names a codec header", { todo: "AC-10" }, async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: FILM_NS, codecPrivate: avcConfiguration() }));
  assert.equal(video.fpsSource, "codec header");
});

test("a Matroska H.264 track whose SPS states no fixed rate and a DefaultDuration names a container header", { todo: "AC-10" }, async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_MPEG4/ISO/AVC", defaultDuration: FILM_NS, codecPrivate: avcConfiguration({ fixedRate: false }) }));
  near(video.fps, 1e9 / FILM_NS);
  assert.equal(video.fpsSource, "container header");
});

test("a Matroska MPEG-2 track whose sequence header states the rate names a codec header", { todo: "AC-10" }, async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_MPEG2", defaultDuration: DEFAULT_DURATION, codecPrivate: sequenceHeader({ rateCode: 1, extension: { n: 0, d: 0 } }) }));
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "codec header");
});

test("a Matroska MPEG-2 track with only DefaultDuration names a container header", { todo: "AC-10" }, async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_MPEG2", defaultDuration: DEFAULT_DURATION }));
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("a Matroska video track that states no rate has no rate source", { todo: "AC-10" }, async () => {
  const { video } = await matroska(videoEntry({ codecId: "V_VP9" }));
  assert.equal(video.fps, null);
  assert.equal(video.fpsSource, null);
});

test("a progressive MP4 track counting its stts samples names a container header", { todo: "AC-10" }, async () => {
  const video = await mp4Video("vp09", []);
  near(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an MP4 H.264 track whose SPS states a fixed rate names a codec header", { todo: "AC-10" }, async () => {
  const bytes = movieFile({ movieDuration: 1920, tracks: [{ id: 1, kind: "video", timescale: TIMESCALE, durations: [[48, 41]], configuration: avcConfiguration() }] });
  const [video] = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "codec header");
});

test("a fragmented MP4 track reading the trex default sample duration names a container header", { todo: "AC-10" }, async () => {
  const movie = movieFile({ movieDuration: 10000, tracks: [{ id: 1, kind: "video", timescale: 24000, durations: [], codec: "vp09" }] });
  const ftypLength = movie.readUInt32BE(0);
  const moovLength = movie.readUInt32BE(ftypLength);
  const moov = box("moov", movie.subarray(ftypLength + 8, ftypLength + moovLength), box("mvex", fullBox("trex", u32(1, 1, 1001, 0, 0))));
  const bytes = Buffer.concat([movie.subarray(0, ftypLength), moov]);
  const [video] = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  near(video.fps, FILM);
  assert.equal(video.fpsSource, "container header");
});

/** A RIFF chunk: id, little-endian size, body, and the pad byte an odd body takes. */
function riff(id, body) {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from(id, "latin1"), size, body, Buffer.alloc(body.length & 1)]);
}

/** The video track `readTracks()` gives an AVI whose picture stream states `dwScale` and `dwRate`. */
async function aviVideo({ scale, rate }) {
  const strh = Buffer.alloc(56);
  strh.write("vids", 0, "latin1");
  strh.writeUInt32LE(scale, 20);
  strh.writeUInt32LE(rate, 24);
  strh.writeUInt32LE(2, 32);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(64, 4);
  strf.writeInt32LE(48, 8);
  strf.write("MJPG", 16, "latin1");
  const hdrl = riff("LIST", Buffer.concat([Buffer.from("hdrl"), riff("avih", Buffer.alloc(56)), riff("LIST", Buffer.concat([Buffer.from("strl"), riff("strh", strh), riff("strf", strf)]))]));
  const movi = riff("LIST", Buffer.from("movi"));
  const body = Buffer.concat([Buffer.from("AVI "), hdrl, movi]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  const bytes = Buffer.concat([Buffer.from("RIFF"), size, body]);
  const [video] = await new AviContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) }).readTracks();
  return video;
}

test("an AVI picture stream stating dwRate / dwScale names a container header", { todo: "AC-10" }, async () => {
  const video = await aviVideo({ scale: 1, rate: 25 });
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

for (const [name, stream] of [["dwScale 0", { scale: 0, rate: 25 }], ["dwRate 0", { scale: 1, rate: 0 }], ["both 0", { scale: 0, rate: 0 }]]) {
  test(`an AVI picture stream with ${name} states no rate and names no source`, { todo: "AC-10" }, async () => {
    const video = await aviVideo(stream);
    assert.equal(video.fps, null);
    assert.equal(video.fpsSource, null);
  });
}

/** An ASF object: its GUID, its 64-bit size, its payload. */
function asfObject(guid, payload) {
  const header = Buffer.alloc(24);
  Buffer.from(guid, "hex").copy(header);
  header.writeBigUInt64LE(BigInt(24 + payload.length), 16);
  return Buffer.concat([header, payload]);
}

/**
 * An ASF file of a picture stream (number 1) and a soundtrack (number 2), each with extended stream properties whose
 * average time per frame is 400000 (100 ns units), 40 ms.
 */
async function asfTracks() {
  const properties = Buffer.alloc(80);
  properties.writeBigUInt64LE(1230000000n, 40);
  properties.writeBigUInt64LE(3000n, 56);
  properties.writeUInt32LE(2048, 68);
  properties.writeUInt32LE(2048, 72);
  properties.writeUInt32LE(1500000, 76);
  const format = Buffer.alloc(55);
  format.writeUInt32LE(44, 11);
  format.writeInt32LE(1280, 15);
  format.writeInt32LE(720, 19);
  format.writeUInt16LE(1, 23);
  format.writeUInt16LE(24, 25);
  format.write("WMV3", 27);
  const stream = Buffer.alloc(54);
  Buffer.from("c0ef19bc4d5bcf11a8fd00805f5c442b", "hex").copy(stream);
  stream.writeUInt32LE(format.length, 40);
  stream.writeUInt16LE(1, 48);
  // WAVEFORMATEX: tag 0x161 (WMA), 2 channels, 44100 Hz, then the remaining 10 bytes with no extra data.
  const wave = Buffer.alloc(18);
  wave.writeUInt16LE(0x161, 0);
  wave.writeUInt16LE(2, 2);
  wave.writeUInt32LE(44100, 4);
  const soundStream = Buffer.alloc(54);
  Buffer.from("409e69f84d5bcf11a8fd00805f5c442b", "hex").copy(soundStream);
  soundStream.writeUInt32LE(wave.length, 40);
  soundStream.writeUInt16LE(2, 48);
  // The average time per frame, in 100 ns units: 400000 is 40 ms.
  const extended = (number) => {
    const bytes = Buffer.alloc(64);
    bytes.writeUInt16LE(number, 48);
    bytes.writeBigUInt64LE(400000n, 52);
    return bytes;
  };
  const children = [asfObject("a1dcab8c47a9cf118ee400c00c205365", properties), asfObject("9107dcb7b7a9cf118ee600c00c205365", Buffer.concat([stream, format])),
    asfObject("9107dcb7b7a9cf118ee600c00c205365", Buffer.concat([soundStream, wave])),
    asfObject("cba5e61472c632438399a96952065b5a", extended(1)), asfObject("cba5e61472c632438399a96952065b5a", extended(2))];
  const header = Buffer.alloc(30);
  Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex").copy(header);
  header.writeBigUInt64LE(BigInt(30 + children.reduce((sum, child) => sum + child.length, 0)), 16);
  header.writeUInt32LE(children.length, 24);
  header[28] = 1;
  header[29] = 2;
  const bytes = Buffer.concat([header, ...children]);
  return new AsfContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) }).readTracks();
}

test("an ASF picture stream with an average frame duration names a container header", { todo: "AC-10" }, async () => {
  const video = (await asfTracks()).find((track) => track.type === "video");
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "container header");
});

test("an ASF soundtrack with an average frame duration has no picture rate and no rate source", async () => {
  const audio = (await asfTracks()).find((track) => track.type === "audio");
  assert.equal(audio.fps, undefined);
  assert.equal(audio.fpsSource, undefined);
});

test("a VideoTrack built with no fpsSource has none", { todo: "AC-10" }, () => {
  assert.equal(new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_VP9", width: 64, height: 48, fps: null }).fpsSource, null);
  assert.equal(new VideoTrack({ trackNumber: 1, declaredIndex: 0, codecId: "V_VP9", width: 64, height: 48, fps: 25, fpsSource: "codec header" }).fpsSource, "codec header");
});

/** The MPEG-1/2 sequence declarations a video PES packet starts with: header, extension, a group of pictures. */
const mpegDeclarations = () => Buffer.concat([sequenceHeader({ rateCode: 3, extension: { n: 0, d: 0 } }), Buffer.from([0, 0, 1, 0xb8, 1, 0, 0, 8, 0])]);

test("an MPEG-TS MPEG-2 picture whose sequence header states the rate names a codec header", { todo: "AC-10" }, async () => {
  const bytes = Buffer.concat([...tables(STREAM_TYPE.mpeg2), ...videoPes(mpegDeclarations(), { pts: 135_000, dts: 135_000 }, 0)]);
  const container = new MpegTsContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });
  await container.readTracks();
  await container.readMediaInfo();
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "codec header");
});

/** A program stream packet: start code, id, length, payload. */
function programPacket(id, payload) {
  const bytes = Buffer.alloc(6);
  bytes.set([0, 0, 1, id]);
  bytes.writeUInt16BE(payload.length, 4);
  return Buffer.concat([bytes, payload]);
}

test("an MPEG-PS MPEG-2 picture whose sequence header states the rate names a codec header", { todo: "AC-10" }, async () => {
  const pack = Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0, 3, 0]);
  // The program stream map: one MPEG-2 video stream (type 2, id 0xe0) and one AC-3 stream (0x81, private stream 1).
  const map = programPacket(0xbc, Buffer.from([0xe0, 0xff, 0, 0, 0, 8, 2, 0xe0, 0, 0, 0x81, 0xbd, 0, 0, 0, 0, 0, 0]));
  map.writeUInt32BE(crc32Mpeg2(map.subarray(0, map.length - 4)), map.length - 4);
  const picture = programPacket(0xe0, Buffer.concat([Buffer.from([0x80, 0, 0]), mpegDeclarations()]));
  const bytes = Buffer.concat([pack, map, picture, Buffer.from([0, 0, 1, 0xb9])]);
  const container = new MpegPsContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });
  await container.readTracks();
  await container.readMediaInfo();
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.equal(video.fps, 25);
  assert.equal(video.fpsSource, "codec header");
});
