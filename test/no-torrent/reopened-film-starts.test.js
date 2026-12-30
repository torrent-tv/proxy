/**
 * @file A film played, left and opened again starts, although the pieces the
 * page needs were all made before (torrent-tv/meta#574, AC 5.9). In the field
 * the plan placed no encoder on the picture: the start forecast then learned
 * neither how the source is read nor a copy rate, and the page waited for ever.
 *
 * The scene is `support/reopened-film.js`: a copied picture of 300 pieces of
 * 10 s, the first 200 made by the real plan's own runs, the viewer back at the
 * film's start with 125 s buffered. Nothing here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { BUFFERED_SECONDS, filmOf, MADE } from "./support/reopened-film.js";

for (const { source, wholeFile } of [
  { source: "whole on disk", wholeFile: true },
  { source: "read from a copy", wholeFile: false }
]) {
  for (const { where, killed } of [
    { where: "in the same process", killed: false },
    { where: "in a process that adopted the pieces of a killed one", killed: true }
  ]) {
    test(`a film ${source}, played, left and opened again ${where}, is given an encoder and starts`,
      { timeout: 20_000 }, async t => {
        const film = await filmOf(t, { wholeFile });
        await film.open({ buffered: 0 });
        await film.makeUpTo(MADE);
        film.started();
        if (killed) {
          assert.deepEqual(await film.killed(), { adopted: 1, dropped: 0, unprovenRemoved: 1 },
            "the output's pieces are adopted and the piece being made is not");
          assert.equal(film.copiedBytes(), 0, "the new process has copied nothing");
        } else {
          await film.leave();
        }
        await film.open({ buffered: BUFFERED_SECONDS });
        assert.deepEqual(film.missing(MADE), [], "every piece made before is still made");
        await film.plan();
        await film.plan();
        assert.equal(film.started()[0], MADE, "an encoder is started at the first piece that is not made");
        assert.deepEqual(film.running().map(run => run.from), [MADE], "and is running");
        const forecast = await film.poll();
        assert.deepEqual([forecast.ready, forecast.reason, forecast.delaySeconds], [true, "trajectory-safe-now", 0]);
      });
  }
}
