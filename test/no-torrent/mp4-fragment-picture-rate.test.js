/**
 * @file The picture rate of an MP4 video track, and of a fragmented one
 * (torrent-tv/meta#520, OpenSpec change `source-picture-rate`).
 *
 * A progressive file counts its rate from its `stts` samples. A fragmented file
 * declares none in its `moov`: the `stts` is empty and the durations are in the
 * fragments, so the only statement the `moov` makes is the movie's sample default,
 * the `trex` `default_sample_duration`, in ticks of the track's `mdhd` timescale.
 *
 * Fixtures are built byte by byte (`helpers/mp4-movie.js`): no ffmpeg, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { movieFile, readerOf } from "./helpers/mp4-movie.js";

const TIMESCALE = 24000;
const SAMPLE_DURATION = 1001;

/**
 * A fragmented MP4: the `moov` of these tracks with its `mvex` and no fragment. A
 * `trex` is `[track id, default_sample_duration]`.
 *
 * @param {{ tracks: object[], trexes: Array<[number, number]> }} movie
 * @returns {Buffer}
 */
function fragmented({ tracks, trexes }) {
  const movie = movieFile({ movieDuration: 10000, tracks });
  const ftypLength = movie.readUInt32BE(0);
  const moovLength = movie.readUInt32BE(ftypLength);
  const mvex = box("mvex", ...trexes.map(([id, duration]) => fullBox("trex", u32(id, 1, duration, 0, 0))));
  const moov = box("moov", movie.subarray(ftypLength + 8, ftypLength + moovLength), mvex);
  return Buffer.concat([movie.subarray(0, ftypLength), moov]);
}

/** The picture rate `readTracks()` gives the video track of a file. */
async function rateOf(bytes) {
  const tracks = await new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length }).readTracks();
  return tracks.find((track) => track.type === "video").fps;
}

/** A video track with no sample in its `stts`, as a fragmented file declares it. */
const emptyVideo = (extra = {}) => ({ id: 1, kind: "video", timescale: TIMESCALE, durations: [], ...extra });

test("a fragmented VP9 track reads its rate from the movie's default sample duration", { todo: "AC-4" }, async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, SAMPLE_DURATION]] });
  assert.equal(await rateOf(bytes), TIMESCALE / SAMPLE_DURATION);
});

test("a fragmented track whose default sample duration is 0 reads no rate", async () => {
  const bytes = fragmented({ tracks: [emptyVideo({ codec: "vp09" })], trexes: [[1, 0]] });
  assert.equal(await rateOf(bytes), null);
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

test("a fragmented H.264 track whose SPS states no fixed rate reads the default sample duration", { todo: "AC-4" }, async () => {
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
