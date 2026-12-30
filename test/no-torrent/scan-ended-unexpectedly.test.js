/**
 * @file A film that ffprobe reads, one of whose packet scans ended for a reason that says nothing of the film
 * (torrent-tv/meta#574, AC 6; OpenSpec `read-media-formats`, "An unexpected end of a probe answers until something
 * changes"). The parts are real and joined by the statements of `server.js`; ffprobe is a stand-in (`support/film-joins.js`).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { linesOf } from "./helpers/unexpected-error.js";
import { settle, until } from "./helpers/wait.js";
import { filmJoins } from "./support/film-joins.js";

const PIECES = 5;
/** CHOSEN: more turns of the loop than a scan of the stand-in and the reads after it take. */
const TURNS = 50;
const LIMIT = { limitMs: 1000 };

const SIGNAL = { packets: 2, code: null, signal: "SIGKILL" };
/** As the bundled ffprobe prints it, measured 2026-12-31. */
const IN_PART = { packets: 2, stderr: () => "[http @ 0x1] Stream ends prematurely at 32823, should be 65647\n" };
const DAMAGED = { packets: 2, code: 1, stderr: (address) => `${address}: Invalid data found when processing input\n` };

const allOf = (outputs) => Array.from({ length: outputs }, (_, output) => Array.from({ length: PIECES }, (_, piece) => `out-${output}#${piece}`)).flat().sort();
const resolvedOf = (film) => [...film.resolved.keys()].sort();

/** The viewer asks for the film again. */
const retried = async (film) => { await film.plan(); };
/** Pieces of the film's file have come. */
const arrived = async (film) => { film.arrived(); };
const EVENTS = [["a new plan", retried], ["the arrival of bytes of the film", arrived]];

for (const [what, ending] of [["a signal", SIGNAL], ["bytes that came in part", IN_PART]]) {
  test(`a scan ended by ${what} answers every piece of the pass, and a new map does not start it again`, async (t) => {
    linesOf(t);
    const film = filmJoins({ pieces: PIECES, outputs: 2 });
    film.scene.ending = ending;
    const scans = [];
    for (const from of [0, 2, 0]) {
      await film.map(from);
      await settle(TURNS);
      scans.push(film.scene.scans);
    }
    assert.deepEqual(scans, [1, 1, 1]);
    assert.deepEqual(resolvedOf(film), []);
  });

  for (const [event, happens] of EVENTS) {
    test(`after a scan ended by ${what}, ${event} starts it once, and the pieces that waited are resolved without a new map`, async (t) => {
      linesOf(t);
      const film = filmJoins({ pieces: PIECES, outputs: 2 });
      film.scene.ending = ending;
      // The film was opened before: its plan is known, and is not made of the scan.
      await film.plan();
      await settle(TURNS);
      await film.map();
      const before = film.scene.scans;
      film.scene.ending = null;
      await happens(film);
      await until(() => film.resolved.size === 2 * PIECES, "the pieces of the film", LIMIT);
      await settle(TURNS);
      assert.deepEqual(resolvedOf(film), allOf(2));
      assert.equal(film.scene.scans, before + 1);
    });
  }
}

for (const [event, happens] of EVENTS) {
  test(`${event} starts one scan while the scan still fails, and a map after it none`, async (t) => {
    linesOf(t);
    const film = filmJoins({ pieces: PIECES });
    film.scene.ending = SIGNAL;
    await film.plan();
    await settle(TURNS);
    await film.map();
    const scans = [];
    for (let round = 0; round < 2; round += 1) {
      const before = film.scene.scans;
      await happens(film);
      await settle(TURNS);
      await film.map(round);
      await settle(TURNS);
      scans.push(film.scene.scans - before);
    }
    assert.deepEqual(scans, [1, 1]);
  });

  test(`the input of an encoder that met the end of the scan is prepared after ${event}`, async (t) => {
    linesOf(t);
    const film = filmJoins({ pieces: PIECES });
    film.scene.ending = SIGNAL;
    await film.plan();
    await settle(TURNS);
    await film.map();
    const before = film.scene.scans;
    assert.equal(film.inputOf(1), null);
    await settle(TURNS);
    assert.equal(film.inputOf(1), null, "nothing can be read yet");
    assert.equal(film.scene.scans, before, "the end of the scan answers the encoder too");
    film.scene.ending = null;
    await happens(film);
    let input = null;
    await until(() => { input ??= film.inputOf(1); return input !== null; }, "the input of piece #1", LIMIT);
    t.after(() => { input.release(); });
    assert.deepEqual([input.kind, input.from], ["result", 1]);
  });
}

test("a plan that needs the scan fails with it, a map does not start it again, and the next plan does", async (t) => {
  linesOf(t);
  const film = filmJoins({ pieces: PIECES, rate: "0/0" });
  film.scene.ending = SIGNAL;
  await assert.rejects(film.plan(), (error) => error.code === "media-read-failed" && error.canRetry !== false);
  await settle(TURNS);
  const before = film.scene.scans;
  await film.map();
  await settle(TURNS);
  assert.equal(film.scene.scans, before, "a map alone");
  film.scene.ending = null;
  assert.equal((await film.plan()).videoCodec, "vp8");
  await until(() => film.resolved.size === PIECES, "the pieces of the film", LIMIT);
  assert.equal(film.scene.scans, before + 1);
});

test("the proxy's own reading of the declarations is no new plan", async (t) => {
  linesOf(t);
  const film = filmJoins({ pieces: PIECES });
  film.scene.declarationsEnding = SIGNAL;
  await assert.rejects(film.plan());
  await settle(TURNS);
  await assert.rejects(film.readSourceMedia());
  await settle(TURNS);
  assert.equal(film.scene.declarations, 1);
});

test("a plan that is waited for is one plan, however often it is read again", async (t) => {
  linesOf(t);
  const asked = [];
  let changed, reads = 0;
  const planner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film.vid", length: 100 }] }) },
    onPlanAsked: (...file) => { asked.push(file); },
    subscribeSource: (_sourceKey, _fileIndex, listener) => { changed = listener; return () => {}; },
    readDeclarations: async () => {
      reads += 1;
      if (reads === 1) return { kind: "needs-ranges", ranges: [[0, 9]] };
      throw new Error("the film ended");
    } });
  const plan = planner.getReadyPlan({ sourceKey: "source", fileIndex: 0 });
  await settle(TURNS);
  assert.equal(reads, 1);
  changed({ kind: "result" });
  await assert.rejects(plan, /the film ended/);
  assert.deepEqual([reads, asked], [2, [["source", 0]]]);
});

test("bytes of another file do not start the scan", async (t) => {
  linesOf(t);
  const film = filmJoins({ pieces: PIECES });
  film.scene.ending = SIGNAL;
  await film.map();
  film.arrived(1);
  await settle(TURNS);
  assert.equal(film.scene.scans, 1);
});

test("a scan that found the film damaged is not started again by a map, a plan or bytes", async (t) => {
  linesOf(t);
  const film = filmJoins({ pieces: PIECES });
  film.scene.ending = DAMAGED;
  await film.map();
  for (const happens of [retried, arrived, () => film.map(2)]) {
    await happens(film);
    await settle(TURNS);
  }
  assert.equal(film.scene.scans, 1);
  assert.deepEqual(resolvedOf(film), []);
});
