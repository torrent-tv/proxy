/**
 * @file A length a file states as unknown is read as absent, and an absent
 * length is taken from the packets (torrent-tv/meta#588, OpenSpec change
 * `stated-duration`, section 2).
 *
 * An `mvhd` duration of all ones means that the duration cannot be determined
 * (ISO/IEC 14496-12, 8.2.2). The files are built byte by byte and parsed as
 * data; no ffmpeg and no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { blocksAt, cluster } from "./helpers/matroska-blocks.js";
import { buildMatroska } from "./helpers/matroska-file.js";
import { videoEntry } from "./helpers/matroska-tracks.js";
import { movieFragment } from "./helpers/mp4-fragments.js";
import { movieFile, readerOf } from "./helpers/mp4-movie.js";

/** Every way an `mvhd` states no length. */
const UNKNOWN = [
  { name: "0", movieVersion: 0, movieDuration: 0 },
  { name: "32 bits of ones", movieVersion: 0, movieDuration: 0xffffffff },
  { name: "0 in 64 bits", movieVersion: 1, movieDuration: 0 },
  { name: "64 bits of ones", movieVersion: 1, movieDuration: 2n ** 64n - 1n }
];
const ALL_ONES = UNKNOWN.filter(({ name }) => name.endsWith("of ones"));

/** What a playback plan reads of a file: its media info, with the packets read where the length is absent. */
async function plannedLengthOf(bytes) {
  const answer = await readPlaybackDeclarations(new ContainerOrchestrator(),
    { sourceKey: "source", fileIndex: 0, fileSize: bytes.length, readRange: readerOf(bytes) });
  assert.equal(answer.kind, "result", `${answer.reason}: ${answer.message}`);
  return answer.value.media.durationSeconds;
}

const near = (actual, expected) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-6, `length ${actual}, wanted ${expected}`);

const mp4 = (bytes) => new Mp4Container({ readRange: readerOf(bytes), fileSize: bytes.length });

/** 100 pictures of 0.04 s from 0.08 s on, the shift of the first empty edit; the film's last picture ends at 4.08 s. */
const PICTURE = { id: 1, kind: "video", timescale: 25, durations: [[100, 1]], edits: [[80, -1], [4000, 0]] };
/** 200 sound frames of 1024 samples at 48000 a second: 4.266667 s. */
const SOUND = { id: 2, kind: "audio", timescale: 48_000, durations: [[200, 1024]] };
const SOUND_END = (200 * 1024) / 48_000;
/** A soundtrack of 10 s the file does not enable. */
const DISABLED_SOUND = { id: 3, kind: "audio", timescale: 48_000, durations: [[10, 48_000]], enabled: false };

for (const { name, ...header } of ALL_ONES) {
  test(`an MP4 header whose duration is ${name} states no length`, async () => {
    assert.equal((await mp4(movieFile({ ...header, tracks: [PICTURE] })).readMediaInfo()).durationSeconds, null);
  });

  test(`a fragmented MP4 whose header states ${name} is as long as its fragments`, async () => {
    near(await plannedLengthOf(fragmentedFilm(header)), 4);
  });
}

for (const { name, ...header } of UNKNOWN) {
  test(`an MP4 with whole sample tables whose header states ${name} lasts from its start to the end of its longest track`,
    async () => {
      near(await plannedLengthOf(movieFile({ ...header, tracks: [PICTURE, SOUND] })), SOUND_END - 0.08);
    });
}

test("an MP4 whose picture is its longest track lasts to the picture's end", async () => {
  near(await plannedLengthOf(movieFile({ movieDuration: 0, tracks: [PICTURE, { ...SOUND, durations: [[10, 1024]] }] })), 4);
});

test("a track an MP4 does not enable gives no length", async () => {
  near(await plannedLengthOf(movieFile({ movieDuration: 0, tracks: [PICTURE, DISABLED_SOUND] })), 4);
});

test("an MP4 of sound alone whose header states no length lasts as long as its sound", async () => {
  near(await plannedLengthOf(movieFile({ movieDuration: 0xffffffff, tracks: [SOUND] })), SOUND_END);
});

test("a subtitle track that ends after the sound and the picture gives no length", async () => {
  const subtitles = { id: 3, kind: "text", timescale: 1000, durations: [[2, 5000]] };
  near(await plannedLengthOf(movieFile({ movieDuration: 0, tracks: [PICTURE, subtitles] })), 4);
});

test("a track with no samples gives no length and hides no other track's", async () => {
  near(await plannedLengthOf(movieFile({ movieDuration: 0, tracks: [PICTURE, { ...SOUND, durations: [] }] })), 4);
});

test("an MP4 whose samples last no time states no length once its packets are read", async () => {
  const container = mp4(movieFile({ movieDuration: 0, tracks: [{ ...PICTURE, edits: null, durations: [[1, 0]] }] }));
  await container.readPacketIndex();
  assert.equal((await container.readMediaInfo()).durationSeconds, null);
});

/** A fragmented film of two fragments of 50 pictures each: 4 s. */
function fragmentedFilm(header) {
  return movieFile({ ...header, tracks: [{ id: 1, kind: "video", timescale: 25, durations: [] }], trackDefaults: [[1, 1]],
    fragments: [0, 1].map((at) => movieFragment({ sequence: at + 1, runs: [{ id: 1, samples: 50, defaultDuration: 1, decodeTime: at * 50 }] })) });
}

test("a fragmented MP4 whose header states 0 is as long as its fragments", async () => {
  near(await plannedLengthOf(fragmentedFilm({ movieDuration: 0 })), 4);
});

test("the largest 32-bit duration that is not all ones is a stated length", async () => {
  assert.equal((await mp4(movieFile({ movieDuration: 0xfffffffe, tracks: [SOUND] })).readMediaInfo()).durationSeconds, 4_294_967.294);
});

test("a length an MP4 states stays as stated once its packets are read", async () => {
  // The header states 3 s, less than either track holds; the picture starts at 0.08 s.
  const container = mp4(movieFile({ movieDuration: 3000, tracks: [PICTURE, SOUND] }));
  const stated = structuredClone(await container.readMediaInfo());
  near(stated.durationSeconds, 2.92);
  await container.readPacketIndex();
  assert.deepEqual(await container.readMediaInfo(), stated);
});

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The length by the previous rule: what is stated in seconds, less where the film starts, or none. */
function previousLength(statedSeconds, startSeconds) {
  const shown = statedSeconds - startSeconds;
  return statedSeconds > 0 && shown > 0 ? shown : null;
}

test("generated MP4 films that state a length are as long as by the previous rule", async () => {
  const random = numbers(588);
  const reached = { wide: 0, narrow: 0, shifted: 0, none: 0 };
  for (let film = 0; film < 500; film += 1) {
    const movieVersion = random() < 0.5 ? 1 : 0;
    const movieTimescale = [1, 600, 1000, 90_000][Math.floor(random() * 4)];
    // Up to 2^20 s, and no 32-bit field above its stated values.
    const movieDuration = Math.floor(2 ** (random() * 20) * Math.min(movieTimescale, 1000));
    const emptyTicks = random() < 0.5 ? 0 : Math.ceil(random() * 2 * movieTimescale);
    const edits = emptyTicks === 0 ? null : [[emptyTicks, -1], [movieTimescale, 0]];
    const bytes = movieFile({ movieVersion, movieTimescale, movieDuration, tracks: [{ ...PICTURE, durations: [[2, 1]], edits }] });
    const { durationSeconds } = await mp4(bytes).readMediaInfo();
    const expected = previousLength(movieDuration / movieTimescale, emptyTicks / movieTimescale);
    assert.equal(durationSeconds, expected, `film ${film}`);
    reached[movieVersion === 1 ? "wide" : "narrow"] += 1;
    if (emptyTicks > 0) reached.shifted += 1;
    if (expected === null) reached.none += 1;
  }
  for (const [shape, count] of Object.entries(reached)) assert.ok(count > 0, `no generated film was ${shape}`);
});

/** A Matroska film of three Clusters a second apart, a picture at the start of each, the first at `at` milliseconds. */
function matroskaFilm(durationTicks, at = 0) {
  return buildMatroska({ tracks: [videoEntry({ codecId: "V_VP8", defaultDuration: 40_000_000 })], cues: null, durationTicks,
    clusters: [0, 1000, 2000].map((ticks) => cluster({ ticks: at + ticks, blocks: blocksAt([at + ticks], { base: at + ticks }) })) }).file;
}
const matroska = (bytes) => new MatroskaContainer({ readRange: readerOf(bytes), fileSize: bytes.length });

test("a Matroska film whose length is infinite states no length", async () => {
  assert.equal((await matroska(matroskaFilm(Number.POSITIVE_INFINITY)).readMediaInfo()).durationSeconds, null);
});

test("a Matroska film whose length is infinite is as long as the same film that states none", async () => {
  const unstated = await plannedLengthOf(matroskaFilm(null, 500));
  assert.ok(unstated >= 2 && unstated < 2.1, `the film that states none is ${unstated} s`);
  assert.equal(await plannedLengthOf(matroskaFilm(Number.POSITIVE_INFINITY, 500)), unstated);
});

for (const [name, ticks] of [["not a number", Number.NaN], ["minus infinity", Number.NEGATIVE_INFINITY], ["0", 0], ["below 0", -5000]]) {
  test(`a Matroska film whose length is ${name} is as long as the same film that states none`, async () => {
    assert.equal(await plannedLengthOf(matroskaFilm(ticks)), await plannedLengthOf(matroskaFilm(null)));
  });
}

test("generated Matroska films that state a length are as long as by the previous rule", async () => {
  const random = numbers(589);
  for (let film = 0; film < 300; film += 1) {
    const ticks = 2 ** (random() * 30);
    const at = random() < 0.5 ? 0 : Math.floor(random() * 30_000);
    const { durationSeconds, startTimeSeconds } = await matroska(matroskaFilm(ticks, at)).readMediaInfo();
    assert.equal(startTimeSeconds, at * 0.001, `film ${film}`);
    assert.equal(durationSeconds, previousLength(ticks * 0.001, at * 0.001), `film ${film}`);
  }
});
