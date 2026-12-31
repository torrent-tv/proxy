/**
 * @file A film that is whole on the proxy's disk, opened on a host that could
 * not measure its speed (torrent-tv/meta#574, AC 5.10). Its first encoder is
 * given the whole film, so what is noted when a run ends comes after the film.
 *
 * 1. The viewer who waits is answered once that encoder has closed two pieces,
 *    also where the start of an encoder could not be measured, and where a
 *    second encoder is at work beside it.
 * 2. The film is read where it lies: FFmpeg keeps no second copy of it, and
 *    the disk budget does not promise the room of one.
 *
 * The scene is `support/reopened-film.js`: 300 pieces of 10 s. Nothing here
 * reaches a torrent and no program starts.
 */

import os from "node:os";
import test from "node:test";
import assert from "node:assert/strict";
import { wireMachineBudget } from "../../services/storage/wire.js";
import { FILE_LENGTH, filmOf } from "./support/reopened-film.js";

const LIMIT = { timeout: 20_000 };
const PIECES = 300;
const PIECE_SECONDS = 10;
const COPIED = { picture: "a copied picture", spec: {} };
const ENCODED = { picture: "a re-encoded picture", spec: { transcodeVideo: true, width: 1280, height: 720 } };
const MEASURED = { start: "whose start of an encoder was measured", options: {} };
const NOT_MEASURED = { start: "that could not measure the start of an encoder", options: { startStopCost: null } };

/** Two encoders at once each take half as long again as one alone. */
const BESIDE = 1.5;
const OPEN_MS = 1500;
/** The pieces the encoder has closed when the viewer asks: a run measures its speed between two. */
const CLOSED = 2;
/** Per piece of 10 s, alone: far faster than playback; faster alone and slower beside another encoder; slower even alone. */
const FAST_MS = 1000;
const SLOWED_MS = 9000;
const SLOW_MS = 14_000;

const NOBODY = { company: "alone", join: async () => {}, others: 0 };
const ITS_SOUND = { company: "beside its own soundtrack's encoder", join: film => film.withSound(), others: 1 };
const ANOTHER_FILM = { company: "beside the encoder of another viewer's film", join: film => film.withAnotherFilm(), others: 1 };

/** What the viewer who waits is told once the film's encoder has closed two pieces. */
async function toldAfterTwoPieces(t, { spec, options, join, others, pieceMs }) {
  const film = await filmOf(t, { spec, copySpeedX: null, contentionPenalties: new Map([[1, BESIDE]]), ...options });
  await film.open({ buffered: 0 });
  await join(film);
  await film.plan();
  await film.work(CLOSED, { openMs: OPEN_MS, pieceMs });
  assert.deepEqual(film.running().map(run => [run.from, run.to]), [[0, PIECES - 1]], "the first encoder still has the film before it");
  assert.equal(film.beside().length, others, "the encoders at work beside it");
  film.holds(CLOSED * PIECE_SECONDS);
  return film.poll();
}

/** The wait after which a film made at `pieceMs` a piece is played without a stop: its last piece is there when it is due. */
const waitFor = pieceMs => (PIECES - CLOSED) * pieceMs / 1000 - (PIECES - 1) * PIECE_SECONDS;

for (const { picture, spec } of [COPIED, ENCODED]) {
  for (const { start, options, company, join, others } of [
    { ...NOT_MEASURED, ...NOBODY },
    ...[MEASURED, NOT_MEASURED].flatMap(host => [ITS_SOUND, ANOTHER_FILM].map(who => ({ ...host, ...who })))
  ]) {
    const slowMs = others > 0 ? SLOWED_MS : SLOW_MS;
    const film = `a film on disk with ${picture}, made ${company} on a host ${start},`;

    test(`${film} starts once two pieces are closed`, LIMIT, async t => {
      const told = await toldAfterTwoPieces(t, { spec, options, join, others, pieceMs: FAST_MS });
      assert.deepEqual([told.ready, told.reason, told.delaySeconds], [true, "trajectory-safe-now", 0]);
    });

    test(`${film} is not promised sooner than it can be made`, LIMIT, async t => {
      const told = await toldAfterTwoPieces(t, { spec, options, join, others, pieceMs: slowMs });
      assert.deepEqual([told.ready, told.reason], [false, "minimum-safe-delay"]);
      const needed = waitFor(slowMs * (others > 0 ? BESIDE : 1));
      // The last piece may be on its way while it is played, so a piece less is no broken promise.
      assert.ok(told.delaySeconds >= needed - PIECE_SECONDS, `told to wait ${told.delaySeconds} s of the ${needed} s needed`);
    });
  }
}

/** The film with its first encoder at work, on a host where FFmpeg's cache works. */
async function read(t, options) {
  const film = await filmOf(t, { readsThroughCache: true, ...options });
  await film.open({ buffered: 0 });
  await film.plan();
  assert.equal(film.running().length, 1, "an encoder reads the film");
  return film;
}
const isCached = address => address.startsWith("cache:");

for (const { picture, spec } of [COPIED, ENCODED]) {
  for (const { host, copySpeedX } of [{ host: "that measured no speed", copySpeedX: null }, { host: "that measured its speed", copySpeedX: 154.22 }]) {
    test(`a film on disk with ${picture} is read without a second copy, on a host ${host}`, LIMIT, async t => {
      const film = await read(t, { spec, copySpeedX });
      assert.deepEqual(film.inputs().map(isCached), [false], "FFmpeg reads the film directly");
      assert.equal(film.cachedBytes(), 0, "and no room is counted for a copy");
    });
  }
}

test("a film read from a copy still goes through FFmpeg's cache, counted by what its encoder was given", LIMIT, async t => {
  const film = await read(t, { wholeFile: false });
  assert.deepEqual(film.inputs().map(isCached), [true]);
  assert.equal(film.cachedBytes(), film.running()[0].originalInput.bytes);
});

test("a film on disk whose sound is copied from another file has only the sound cached and counted", LIMIT, async t => {
  const film = await read(t, { soundFile: true, spec: { transcodeAudio: true, audioFileIndex: 1 } });
  assert.deepEqual(film.inputs().map(isCached), [false, true], "the picture is read directly, the sound through the cache");
  const sound = film.running()[0].originalInput.sources.find(({ fileIndex }) => fileIndex === 1);
  assert.equal(film.cachedBytes(), sound.input.ranges.reduce((bytes, [first, last]) => bytes + last - first + 1, 0));
});

test("the disk budget of a film on disk promises no more than the disk has while an encoder reads it", LIMIT, async t => {
  const film = await read(t, {});
  // The proportions of a film of 20 GB with 30 GB free and 10 GB of segments.
  const free = FILE_LENGTH * 1.5;
  const segments = FILE_LENGTH * 0.5;
  const budget = wireMachineBudget({ segmentStore: { root: os.tmpdir(), stats: () => ({ bytes: segments }) },
    wholeFiles: { held: () => FILE_LENGTH, required: () => FILE_LENGTH, allow: () => {} },
    inputCaches: { held: () => film.cachedBytes(), root: null },
    readFree: async () => free, logger: { info: () => {}, warn: () => {} } });
  await budget.revise();
  const promised = ["segments", "whole files", "encoder input caches"].reduce((sum, name) => sum + budget.allowedFor(name), 0);
  const disk = free + segments + FILE_LENGTH;
  assert.ok(promised <= disk, `${promised} bytes promised of ${disk}`);
  assert.ok(budget.allowedFor("whole files") >= FILE_LENGTH, "the film that is read keeps its room");
});

test("where no read through FFmpeg's cache has worked, a film read from a copy is read directly and no cache is counted", LIMIT, async t => {
  const film = await read(t, { wholeFile: false, readsThroughCache: false });
  assert.deepEqual(film.inputs().map(isCached), [false]);
  assert.equal(film.cachedBytes(), 0);
});
