/**
 * @file A film the proxy writes to its encoder packet by packet (an MP4, a
 * transport stream, a Matroska file without Cues and the like), on a host that
 * could measure neither its speed nor the start of an encoder
 * (torrent-tv/meta#574, AC 5.10). Its viewer is answered from what its first
 * run measured once that run has closed two pieces.
 *
 * The scene is `support/reopened-film.js`: 300 pieces of 10 s. Nothing here
 * reaches a torrent and no program starts.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { filmOf } from "./support/reopened-film.js";

const LIMIT = { timeout: 20_000 };
const PIECES = 300;
const PIECE_SECONDS = 10;
const COPIED = { picture: "a copied picture", spec: {} };
const ENCODED = { picture: "a re-encoded picture", spec: { transcodeVideo: true, width: 1280, height: 720 } };

/** Two encoders at once each take half as long again as one alone. */
const BESIDE = 1.5;
const OPEN_MS = 1500;
/** Per piece of 10 s, alone: far faster than playback; faster alone and slower beside another encoder; slower even alone. */
const FAST_MS = 1000;
const SLOWED_MS = 9000;
const SLOW_MS = 14_000;

const NOBODY = { company: "alone", join: async () => {}, others: 0 };
const ITS_SOUND = { company: "beside its own soundtrack's encoder", join: film => film.withSound(), others: 1 };
const ANOTHER_FILM = { company: "beside the encoder of another viewer's film", join: film => film.withAnotherFilm(), others: 1 };

/** The film with its first run at work until two pieces are closed, and further while the pause rule holds that run. */
async function twoPiecesIn(t, { spec, join, pieceMs }) {
  const film = await filmOf(t, { spec, packets: true, wholeFile: false, copySpeedX: null, startStopCost: null,
    contentionPenalties: new Map([[1, BESIDE]]) });
  await film.open({ buffered: 0 });
  await join(film);
  await film.plan();
  await film.work(2, { openMs: OPEN_MS, pieceMs });
  while (film.running().some(run => run.isSuspended)) await film.work(1, { openMs: OPEN_MS, pieceMs });
  assert.deepEqual(film.running().map(run => run.from), [0], "the first run is still at work");
  return film;
}

/** What the viewer who holds what that run made is told. */
async function told(t, scene) {
  const film = await twoPiecesIn(t, scene);
  assert.equal(film.beside().length, scene.others, "the encoders at work beside it");
  const made = film.made();
  film.holds(made * PIECE_SECONDS);
  return { made, forecast: await film.poll() };
}

/** The wait after which a film made at `pieceMs` a piece is played without a stop: its last piece is there when it is due. */
const waitFor = (made, pieceMs) => (PIECES - made) * pieceMs / 1000 - (PIECES - 1) * PIECE_SECONDS;

for (const { picture, spec } of [COPIED, ENCODED]) {
  for (const { company, join, others } of [NOBODY, ITS_SOUND, ANOTHER_FILM]) {
    const film = `a film fed packet by packet with ${picture}, made ${company},`;

    test(`${film} starts once its first run has closed two pieces`, LIMIT, async t => {
      const { forecast } = await told(t, { spec, join, others, pieceMs: FAST_MS });
      assert.deepEqual([forecast.ready, forecast.reason, forecast.delaySeconds], [true, "trajectory-safe-now", 0]);
    });

    test(`${film} is not promised sooner than it can be made`, LIMIT, async t => {
      const slowMs = others > 0 ? SLOWED_MS : SLOW_MS;
      const { made, forecast } = await told(t, { spec, join, others, pieceMs: slowMs });
      assert.deepEqual([forecast.ready, forecast.reason], [false, "minimum-safe-delay"]);
      const needed = waitFor(made, slowMs * (others > 0 ? BESIDE : 1));
      // The last piece may be on its way while it is played, so a piece less is no broken promise.
      assert.ok(forecast.delaySeconds >= needed - PIECE_SECONDS, `told to wait ${forecast.delaySeconds} s of the ${needed} s needed`);
    });
  }

  test(`a film fed packet by packet with ${picture} and pieces of one cost knows an open of at least the 1.5 s the encoder took`, LIMIT, async t => {
    const film = await twoPiecesIn(t, { spec, join: NOBODY.join, pieceMs: FAST_MS });
    // The encoder reads for 1.5 s before its first piece is under way.
    assert.ok(film.openKnown() >= OPEN_MS / 1000, `known of the open: ${film.openKnown()}`);
  });
}
