/**
 * @file A film starts on a host that could not measure how fast it makes the
 * output (torrent-tv/meta#574, AC 5.10): its copy speed for a picture that is
 * copied and for a soundtrack, its encoding for a picture that is re-encoded.
 * Only a run can measure it, so one is started because a viewer waits.
 *
 * The scene is `support/reopened-film.js` with the real plan, store, inputs
 * and start forecast: 300 pieces of 10 s. The host has measured no encoding,
 * and `copySpeedX: null` is what a failed copy measurement answers. Nothing
 * here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { BUFFERED_SECONDS, filmOf, MADE } from "./support/reopened-film.js";

const LIMIT = { timeout: 20_000 };
/** The pieces that hold what the page buffers, and what the viewer waits through at most. */
const STOCK = Math.ceil(BUFFERED_SECONDS / 10);
const COPIED = { picture: "a copied picture", spec: {} };
const ENCODED = { picture: "a re-encoded picture", spec: { transcodeVideo: true, width: 1280, height: 720 } };
const ON_DISK = { source: "whole on disk", wholeFile: true };
const FROM_A_COPY = { source: "read from a copy", wholeFile: false };
const FILMS = [COPIED, ENCODED].flatMap(kind => [ON_DISK, FROM_A_COPY].map(way => ({ ...kind, ...way })));

/** One encoder was started, at #`at`, and it is the only one. */
function oneAt(film, at) {
  assert.deepEqual([...new Set(film.started())], [at], "an encoder is started where the viewer waits and nowhere else");
  assert.deepEqual(film.running().map(run => run.from), [at], "and none runs beside it");
}

/** The page holding what it buffers is told to play. */
async function starts(film) {
  film.holds(BUFFERED_SECONDS);
  const forecast = await film.poll();
  assert.deepEqual([forecast.ready, forecast.reason, forecast.delaySeconds], [true, "trajectory-safe-now", 0]);
}

for (const { picture, spec, source, wholeFile } of FILMS) {
  test(`a film with ${picture}, ${source}, opened first on a host that measured no speed, starts`, LIMIT, async t => {
    const film = await filmOf(t, { wholeFile, spec, copySpeedX: null });
    await film.open({ buffered: 0 });
    await film.plan();
    oneAt(film, 0);
    await film.makeUpTo(STOCK, { waiting: true });
    await starts(film);
  });
}

for (const { source, wholeFile } of [ON_DISK, FROM_A_COPY]) {
  test(`a film with a copied picture, ${source}, opened again after a restart that measured no speed, starts`, LIMIT, async t => {
    const film = await filmOf(t, { wholeFile });
    await film.open({ buffered: 0 });
    await film.makeUpTo(MADE);
    film.started();
    await film.killed({ copySpeedX: null });
    await film.open({ buffered: BUFFERED_SECONDS });
    await film.plan();
    await film.plan();
    oneAt(film, MADE);
    await film.makeUpTo(MADE + STOCK, { waiting: true });
    await starts(film);
  });
}

for (const { sound, spec } of [
  { sound: "a copied soundtrack", spec: { audioOnly: true, transcodeAudio: false } },
  { sound: "a re-encoded soundtrack", spec: { audioOnly: true, transcodeAudio: true } }
]) {
  test(`${sound} is made on a host that measured no speed`, LIMIT, async t => {
    const film = await filmOf(t, { spec, copySpeedX: null });
    await film.open({ buffered: 0 });
    await film.plan();
    oneAt(film, 0);
    await film.makeUpTo(STOCK, { waiting: true });
    assert.deepEqual(film.missing(STOCK), []);
  });
}

/** The first and last piece of every encoder running. */
const stretches = film => film.running().map(run => [run.from, run.to]);

test("on a host that measured no speed the first encoder is given the two pieces a reading needs", LIMIT, async t => {
  const film = await filmOf(t, { wholeFile: false, copySpeedX: null });
  await film.open({ buffered: 0 });
  await film.plan();
  assert.deepEqual(stretches(film), [[0, 1]]);
});

test("with a known speed, a film whole on disk is given one encoder to the end of what is not made", LIMIT, async t => {
  const film = await filmOf(t);
  await film.open({ buffered: 0 });
  await film.plan();
  assert.deepEqual(stretches(film), [[0, 299]]);
});

// --------------------------------------------- the open where it could not be measured (torrent-tv/meta#574)

// The first piece is named 1.5 s after the start and the next 14 s after it: at the speed between them the first
// piece's encoding takes longer than 1.5 s, so the open is not known apart from it. It was at most 1.5 s.
test("a cheap first piece followed by slower ones still gives the forecast the most the open can have been", LIMIT, async t => {
  const film = await filmOf(t, { wholeFile: false, copySpeedX: null, startStopCost: null });
  await film.open({ buffered: 0 });
  await film.plan();
  await film.work(2, { openMs: -13_500, pieceMs: 14_000 });
  film.holds(20);
  const told = await film.poll();
  assert.deepEqual([told.ready, told.reason], [false, "minimum-safe-delay"], "not `run-open-unavailable`");
  assert.equal(film.lines.filter(line => line.includes("open not measured")).length, 1, "said once, when the run ends");
});

test("the most an open can have been stands for it only where no open is measured and none follows from startup", LIMIT, async t => {
  // A start of 16.89 s and a copy at 1x: the startup readings give an open above 0, what a piece takes off the start.
  const film = await filmOf(t, { wholeFile: false, copySpeedX: 1, startStopCost: { firstByteWaitSec: 16.89, killCostSec: 0.32 } });
  await film.open({ buffered: 0 });
  await film.plan();
  film.holds(10);
  /** The wait a viewer holding one piece is told, before any run has read a speed, with these opens noted. */
  const toldWith = async ({ measured = null, most = null }) => {
    film.forgetOpens();
    if (measured !== null) film.noteOpen(measured);
    if (most !== null) film.noteOpenAtMost(most);
    return (await film.poll()).delaySeconds;
  };
  const fromStartup = await toldWith({});
  const measured = await toldWith({ measured: 4 });
  assert.notEqual(measured, fromStartup, "the two opens give different waits");
  assert.equal(await toldWith({ most: 1.5 }), fromStartup, "the startup reading comes before the most");
  assert.equal(await toldWith({ measured: 4, most: 1.5 }), measured, "the measured open comes before both");
});
