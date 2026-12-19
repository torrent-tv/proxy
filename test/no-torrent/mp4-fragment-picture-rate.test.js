/**
 * @file The picture rate of an MP4 video track, and of a fragmented one
 * (torrent-tv/meta#520, OpenSpec changes `source-picture-rate` and `picture-rate-from-timing`).
 *
 * A progressive file counts its rate from its `stts` samples. A fragmented file
 * declares none in its `moov`: the `stts` is empty and the durations are in the
 * fragments, so the only statement the `moov` makes is the movie's sample default,
 * the `trex` `default_sample_duration`, in ticks of the track's `mdhd` timescale.
 * Where that default is 0 too, the first fragment that holds samples of the track
 * states their durations: the rate is the samples over the sum of their durations
 * (AC-13).
 *
 * Fixtures are built byte by byte (`helpers/mp4-movie.js`, `helpers/mp4-fragments.js`):
 * no ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { movieFragment } from "./helpers/mp4-fragments.js";
import { movieFile, readerOf } from "./helpers/mp4-movie.js";

const TIMESCALE = 24000;
const SAMPLE_DURATION = 1001;

/**
 * A fragmented MP4: the `moov` of these tracks with its `mvex`, then the fragments. A
 * `trex` is `[track id, default_sample_duration]`.
 *
 * @param {{ tracks: object[], trexes: Array<[number, number]>, fragments?: Buffer[] }} movie
 * @returns {Buffer}
 */
function fragmented({ tracks, trexes, fragments = [] }) {
  const movie = movieFile({ movieDuration: 10000, tracks });
  const ftypLength = movie.readUInt32BE(0);
  const moovLength = movie.readUInt32BE(ftypLength);
  const mvex = box("mvex", ...trexes.map(([id, duration]) => fullBox("trex", u32(id, 1, duration, 0, 0))));
  const moov = box("moov", movie.subarray(ftypLength + 8, ftypLength + moovLength), mvex);
  return Buffer.concat([movie.subarray(0, ftypLength), moov, ...fragments]);
}

/** The video track `readTracks()` gives a file. */
async function videoOf(bytes) {
  const tracks = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  return tracks.find((track) => track.type === "video");
}

/** The picture rate `readTracks()` gives the video track of a file. */
async function rateOf(bytes) {
  return (await videoOf(bytes)).fps;
}

const near = (actual, expected) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `rate ${actual}, wanted ${expected}`);

/** A video track with no sample in its `stts`, as a fragmented file declares it. */
const emptyVideo = (extra = {}) => ({ id: 1, kind: "video", timescale: TIMESCALE, durations: [], ...extra });

test("a fragmented VP9 track reads its rate from the movie's default sample duration", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, SAMPLE_DURATION]] });
  assert.equal(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a fragmented track whose default sample duration is 0 and which has no fragment reads no rate", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]] });
  assert.equal(await rateOf(bytes), null);
});

test("a fragmented track whose default sample duration is 0 reads its first fragment's default sample duration", { todo: "AC-13" }, async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] })] });
  const video = await videoOf(bytes);
  near(video.fps, TIMESCALE / SAMPLE_DURATION);
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a fragmented track reads the rate of its first fragment's per-sample durations 1001, 1001, 1002", { todo: "AC-13" }, async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 3, durations: [1001, 1001, 1002] }] })] });
  const video = await videoOf(bytes);
  near(video.fps, (3 * TIMESCALE) / 3004);
  assert.equal(video.fpsSource, "frame timestamps");
});

test("a fragmented track whose first fragment holds only the soundtrack reads the rate of the first fragment that holds the picture", { todo: "AC-13" }, async () => {
  const bytes = fragmented({
    tracks: [emptyVideo({ codec: "vp09" }), { id: 2, kind: "audio", timescale: 48000, durations: [] }],
    trexes: [[1, 0], [2, 1024]],
    fragments: [
      movieFragment({ sequence: 1, runs: [{ id: 2, samples: 4 }] }),
      movieFragment({ sequence: 2, runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] })
    ]
  });
  near(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a fragmented track reads only the first fragment that holds its samples", { todo: "AC-13" }, async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]],
    fragments: [
      movieFragment({ sequence: 1, runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] }),
      movieFragment({ sequence: 2, runs: [{ id: 1, samples: 24, defaultDuration: 2 * SAMPLE_DURATION, decodeTime: 24 * SAMPLE_DURATION }] })
    ] });
  near(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a fragmented track with no sample in any fragment has no rate and no rate source", { todo: "AC-13" }, async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" }), { id: 2, kind: "audio", timescale: 48000, durations: [] }], trexes: [[1, 0], [2, 1024]],
    fragments: [movieFragment({ runs: [{ id: 2, samples: 4 }] })] });
  const video = await videoOf(bytes);
  assert.equal(video.fps, null);
  assert.equal(video.fpsSource, null);
});

test("a fragmented picture that is not track 1 reads the samples of its own track, not of track 1", { todo: "AC-13" }, async () => {
  const bytes = fragmented({
    tracks: [{ id: 1, kind: "audio", timescale: 48000, durations: [] }, emptyVideo({ id: 2, codec: "vp09" })],
    trexes: [[1, 0], [2, 0]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 4, defaultDuration: 1024 }, { id: 2, samples: 24, defaultDuration: SAMPLE_DURATION }] })]
  });
  const video = await videoOf(bytes);
  near(video.fps, TIMESCALE / SAMPLE_DURATION);
  assert.equal(video.fpsSource, "frame timestamps");
});

/** An `esds` box of an MPEG-1/2 audio stream: `objectTypeIndication` 0x6b, which makes the soundtrack's codec depend on its first frame. */
const mpegAudioEsds = () => {
  const descriptor = (tag, payload) => Buffer.concat([Buffer.from([tag, payload.length]), payload]);
  const decoderConfig = descriptor(0x04, Buffer.concat([Buffer.from([0x6b, 0x15, 0, 0, 0]), u32(0, 0), descriptor(0x05, Buffer.alloc(0))]));
  return fullBox("esds", descriptor(0x03, Buffer.concat([Buffer.from([0, 1, 0]), decoderConfig, descriptor(0x06, Buffer.from([2]))])));
};

test("a fragmented file whose picture states no rate and whose MPEG audio codec is in a later fragment reads both", { todo: "AC-13" }, async () => {
  // The first fragment holds the picture only; the soundtrack's first frame header, which names its codec, is in the second.
  const frameHeader = Buffer.from([0xff, 0xfb, 0x90, 0x64]);
  const bytes = fragmented({
    tracks: [emptyVideo({ codec: "vp09" }), { id: 2, kind: "audio", timescale: 44100, durations: [], entryBoxes: [mpegAudioEsds()] }],
    trexes: [[1, 0], [2, 1152]],
    fragments: [
      movieFragment({ sequence: 1, runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] }),
      movieFragment({ sequence: 2, runs: [{ id: 2, samples: 2, sample: frameHeader }] })
    ]
  });
  const tracks = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  const video = tracks.find((track) => track.type === "video");
  near(video.fps, TIMESCALE / SAMPLE_DURATION);
  assert.equal(video.fpsSource, "frame timestamps");
  assert.equal(tracks.find((track) => track.type === "audio").codecId, "mp3");
});

test("a fragmented track that states its rate in the trex does not take it from a fragment", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, SAMPLE_DURATION]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 24, defaultDuration: 2 * SAMPLE_DURATION }] })] });
  const video = await videoOf(bytes);
  near(video.fps, TIMESCALE / SAMPLE_DURATION);
});

test("a fragmented H.264 track whose SPS states a fixed rate keeps it over its first fragment", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ configuration: avcConfiguration() })], trexes: [[1, 0]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] })] });
  assert.equal(await rateOf(bytes), 25, "the SPS fixes 25 frames a second");
});

test("a fragmented track reads the default of its own track id, not of another track", async () => {
  const bytes = fragmented({
    tracks: [emptyVideo({ codec: "vp09" }), { id: 2, kind: "audio", timescale: 48000, durations: [] }],
    trexes: [[2, 1024], [1, 0]]
  });
  assert.equal(await rateOf(bytes), null, "the picture's own default is 0; the soundtrack's 1024 is not its rate");
});

test("a fragmented track with no default for its id reads no rate", async () => {
  const bytes = fragmented({
    tracks: [emptyVideo({ codec: "vp09" }), { id: 2, kind: "audio", timescale: 48000, durations: [] }],
    trexes: [[2, 1024]]
  });
  assert.equal(await rateOf(bytes), null);
});

test("a fragmented H.264 track whose SPS states a fixed rate keeps it over the default sample duration", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ configuration: avcConfiguration() })], trexes: [[1, SAMPLE_DURATION]] });
  assert.equal(await rateOf(bytes), 25, "the SPS fixes 25 frames a second");
});

test("a fragmented H.264 track whose SPS states no fixed rate reads the default sample duration", async () => {
  const bytes = fragmented({
    tracks: [emptyVideo({ configuration: avcConfiguration({ fixedRate: false }) })],
    trexes: [[1, SAMPLE_DURATION]]
  });
  assert.equal(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a progressive MP4 keeps the rate its stts counts", async () => {
  const bytes = movieFile({ movieDuration: 2002, tracks: [
    { id: 1, kind: "video", timescale: TIMESCALE, durations: [[48, SAMPLE_DURATION]], codec: "vp09" }
  ] });
  assert.equal(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a track with samples in its stts keeps the rate they count over the movie's default", async () => {
  const bytes = fragmented({
    tracks: [{ id: 1, kind: "video", timescale: TIMESCALE, durations: [[48, SAMPLE_DURATION]], codec: "vp09" }],
    trexes: [[1, 2 * SAMPLE_DURATION]]
  });
  assert.equal(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION, "the samples' own durations, not the default the fragments may override");
});

test("a progressive MP4 whose stts holds no sample and that has no mvex reads no rate", async () => {
  const bytes = movieFile({ movieDuration: 2002, tracks: [emptyVideo({ codec: "vp09" })] });
  assert.equal(await rateOf(bytes), null);
});

test("the fragments these checks are built from index as built: 24 samples of 1001 ticks, then 3 of 1001, 1001 and 1002", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]],
    fragments: [
      movieFragment({ sequence: 1, runs: [{ id: 1, samples: 24, defaultDuration: SAMPLE_DURATION }] }),
      movieFragment({ sequence: 2, runs: [{ id: 1, samples: 3, durations: [1001, 1001, 1002], decodeTime: 24 * SAMPLE_DURATION }] })
    ] });
  const index = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readPacketIndex();
  const bounds = index.boundsOf(1);
  assert.ok(Math.abs(bounds.end - (24 * 1001 + 3004) / TIMESCALE) < 1e-9, `the picture ends at ${bounds.end}`);
  const input = index.inputFor({ trackId: 1, from: 0, to: bounds.end });
  assert.equal(input.packets.length, 27);
});
