/**
 * @file A wait whose start stock does not fit the room is refused as `no-capacity` (torrent-tv/meta#539, AC-22; spec "A wait whose start stock
 * does not fit the room is refused as no-capacity", and AC-20 for what the refusal carries): a progress request answered from a forecast that
 * finds the stock larger than the room gets `409` `{ error, outcome: "no-capacity", reason, figures: null }` and no `playbackReadiness`, in every wait
 * of a viewer the proxy holds; the proxy does not let the viewer go; the same finding is refused on every request and no result is kept for
 * it; a viewer that is not waiting gets the stub, never the refusal; a viewer that stalls while it plays is refused and its output stays. A request
 * that names no viewer, or one the proxy does not hold, is not refused: its forecast has no link reading of a viewer and ends at
 * `link-rate-unavailable` (`playback-readiness.js`) before it reaches the stock, so it is answered `200` with that reason.
 *
 * The real manager asks the real forecast (`support/room-scene.js`: twelve pieces of 60 s, the room S - R smaller than the stock C of the big
 * film); the progress route handler answers. What the answer is when `getSessionProgress` is called directly is not stated by the spec, so
 * every check reads the route's status and body. No torrent is started.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { logger } from "../../utils/logger.js";
import { DOES_NOT_FIT, FITS, OTHER_OUTPUT, R, ROOM, waitingViewer } from "./support/room-scene.js";

const AC = {};

const PLAYING = { playing: true, waiting: false };
const PAUSED = { playing: false, waiting: false };
const STALLED = { playing: false, waiting: true };

/** The refusal as the route's `replyNoCapacity` sends it. */
function assertRefusal({ status, body }, what) {
  assert.equal(status, 409, `${what}: a stock that does not fit is refused (status ${status})`);
  assert.deepEqual(Object.keys(body).sort(), ["error", "figures", "outcome", "reason"], `${what}: the body of the refusal`);
  assert.equal(body.outcome, "no-capacity", what);
  assert.equal(body.figures, null, `${what}: no figures`);
  assert.match(body.reason, /downloads slower than it plays/, what);
  assert.match(body.error, /^This proxy cannot take this video now: /, what);
}

/** What each of these would do to the viewer if the proxy let it go at the refusal. */
function watchLeaving(manager) {
  const calls = [];
  for (const name of ["releaseSessionConsumer", "viewerLeaves", "disposeSession"]) {
    const original = manager.lifecycle[name].bind(manager.lifecycle);
    manager.lifecycle[name] = (...args) => { calls.push(name); return original(...args); };
  }
  return calls;
}

/** The forecasts the host has made, counted where it notes each. */
function countForecasts(manager) {
  const made = [];
  const note = manager.forecastDiagnostics.note.bind(manager.forecastDiagnostics);
  manager.forecastDiagnostics.note = (...args) => { made.push(args); return note(...args); };
  return made;
}

test("a waiting viewer whose start stock does not fit the room is answered 409 no-capacity, figures null, no playbackReadiness", AC, async t => {
  const { ask } = waitingViewer(t, DOES_NOT_FIT);
  const answer = await ask();
  assertRefusal(answer, "the waiting viewer");
  assert.equal(Object.hasOwn(answer.body, "playbackReadiness"), false);
  assert.equal(Object.hasOwn(answer.body, "snapshotTransport"), false);
});

test("a stock that fits is not refused: the answer is the forecast's (holds today)", async t => {
  const { ask } = waitingViewer(t, FITS);
  const { status, body } = await ask();
  assert.equal(status, 200);
  assert.equal(body.playbackReadiness.ready, false);
  assert.equal(typeof body.playbackReadiness.snapshotAtProxyMs, "number");
});

test("every wait that asks is refused: the request that states the generation, and the request after a seek", AC, async t => {
  const { viewer, report, ask } = waitingViewer(t, DOES_NOT_FIT);
  const current = viewer.assignments.statedGeneration(0);
  assertRefusal(await ask({ consumer: "viewer", generation: current }), "the stated generation");
  viewer.assignments.statedGeneration(current + 1, Date.now());
  // The page reports in the new viewing (its link sample too) before it waits on it.
  report({ generation: current + 1, linkSampleGeneration: current + 1 });
  assertRefusal(await ask({ consumer: "viewer", generation: current + 1 }), "the seek's generation");
  assertRefusal(await ask({ consumer: "viewer", start: "1" }), "a request with a field the proxy does not read");
});

test("the proxy does not let the viewer go at the refusal: the viewer still watches, its reserve is held, no release is made", AC, async t => {
  const { manager, session, viewer, ask } = waitingViewer(t, DOES_NOT_FIT);
  const calls = watchLeaving(manager);
  assertRefusal(await ask(), "the first request");
  assert.deepEqual(calls, [], "the proxy called a function that lets a viewer go");
  assert.equal(viewer.outputs.has(session.id), true, "the viewer still watches the output");
  assert.equal(manager.viewers.get("viewer"), viewer);
  assert.equal(manager.playbackStorageDemand.bytes(), R + DOES_NOT_FIT.stock, "the stock reserve of the viewer is still held");
  assert.equal(manager.outputs.get(session.id) === session, true, "the output is not disposed");
  assertRefusal(await ask(), "the next request finds the session: the answer is not 404");
});

test("the same finding is refused on every request: the forecast is made each time, no result is kept and none is served", AC, async t => {
  const { manager, ask } = waitingViewer(t, DOES_NOT_FIT);
  const made = countForecasts(manager);
  for (let turn = 1; turn <= 3; turn++) {
    assertRefusal(await ask(), `request ${turn}`);
    assert.equal(made.length, turn, `request ${turn} is answered from a forecast of its own, not from a kept result`);
  }
});

test("the refusal is not remembered: once the stock fits the next request is answered with the forecast", AC, async t => {
  const { manager, ask } = waitingViewer(t, DOES_NOT_FIT);
  assertRefusal(await ask(), "while the stock does not fit");
  manager.machineBudget.storageBytes = () => 10 ** 12;
  const { status, body } = await ask();
  assert.equal(status, 200, "the room grew: no refusal");
  assert.equal(typeof body.playbackReadiness?.snapshotAtProxyMs, "number", "answered by a forecast of its own");
  assert.equal(body.playbackReadiness.stored, undefined);
});

test("a refusal authorises nothing: no answer of the wait is ready", AC, async t => {
  const { ask } = waitingViewer(t, DOES_NOT_FIT);
  for (let turn = 0; turn < 2; turn++) {
    const answer = await ask();
    assertRefusal(answer, `request ${turn + 1}`);
    assert.notEqual(answer.body.playbackReadiness?.ready, true);
  }
});

for (const [name, phase] of [["playing", PLAYING], ["paused", PAUSED]]) {
  test(`a viewer that is ${name} gets the stub of the phase rule, never the refusal`, AC, async t => {
    const { manager, report, ask } = waitingViewer(t, DOES_NOT_FIT);
    const made = countForecasts(manager);
    report(phase);
    const { status, body } = await ask();
    assert.equal(status, 200, `a ${name} viewer is not refused (status ${status})`);
    assert.equal(body.playbackReadiness.reason, "viewer-not-waiting");
    assert.equal(body.playbackReadiness.ready, false);
    assert.equal(made.length, 0, "no forecast was made for it");
  });
}

test("a viewer that was playing and reports waiting is refused, and its output is still served", AC, async t => {
  const { manager, session, viewer, report, ask } = waitingViewer(t, DOES_NOT_FIT);
  const calls = watchLeaving(manager);
  report(PLAYING);
  assert.equal((await ask()).body.playbackReadiness.reason, "viewer-not-waiting", "while it plays");
  report(STALLED);
  assertRefusal(await ask(), "the stalled viewer");
  assert.deepEqual(calls, []);
  assert.equal(viewer.outputs.has(session.id), true, "the output it plays from is still its own");
  assert.equal(manager.outputs.get(session.id) === session, true);
  report(PLAYING);
  assert.equal((await ask()).body.playbackReadiness.reason, "viewer-not-waiting", "it plays again: the stub");
});

test("the refusal carries none of the room's numbers, keys or words, and the reserve is still C for the viewer (AC-20)", AC, async t => {
  const { manager, ask } = waitingViewer(t, DOES_NOT_FIT);
  const { body } = await ask();
  const text = JSON.stringify(body);
  assert.equal(/storage|disk|room|stock|space|hold|cushion/i.test(text), false, `the refusal says a word of the room: ${text}`);
  assert.equal(/\d{4,}/.test(text), false, `the refusal has a number: ${text}`);
  assert.equal(manager.playbackStorageDemand.bytesExcept(OTHER_OUTPUT), DOES_NOT_FIT.stock);
});

for (const [name, query] of [["names no viewer", {}], ["names a viewer the proxy does not hold", { consumer: "nobody" }]]) {
  test(`a request that ${name} is not refused: it is answered 200 at link-rate-unavailable`, async t => {
    const { manager, ask } = waitingViewer(t, DOES_NOT_FIT);
    const calls = watchLeaving(manager);
    const { status, body } = await ask(query);
    assert.equal(status, 200, `the request is not refused (status ${status})`);
    assert.notEqual(body.outcome, "no-capacity");
    assert.equal(body.playbackReadiness.reason, "link-rate-unavailable", "its forecast ends before the stock");
    assert.equal(body.playbackReadiness.ready, false);
    assert.deepEqual(calls, [], "and lets nobody go");
  });
}

// ---------------------------------------------------------------------------------------------------------------
// A not-ready result kept under a room that holds its stock (the room is a bound, not a mark, of a kept result)
// ---------------------------------------------------------------------------------------------------------------

/** The room the forecast finds for the viewer's output: the machine budget's capacity less the reserve R of the other output; null: not measured. */
const setRoom = (manager, room) => { manager.machineBudget.storageBytes = () => room === null ? null : room + R; };

/** The lines the logger is given from now on; the scene puts the logger back when the test ends. */
function watchLog() {
  const lines = [];
  logger.info = message => { lines.push(String(message)); };
  return lines;
}

/** Whether the answer of the route is served from a kept result: it carries the age of the run that made it. */
const servedFromKept = ({ status, body }) => status === 200 && typeof body.playbackReadiness?.stored?.ageMs === "number";

test("a room that rises, or falls but still holds the stock, serves the kept result: the forecast is made once for four requests", async t => {
  const { manager, ask } = waitingViewer(t, FITS);
  const made = countForecasts(manager);
  assert.equal((await ask()).status, 200, "the first request computes and keeps");
  assert.equal(made.length, 1);
  for (const room of [2 * ROOM, FITS.stock + 12_345, 3 * ROOM]) {
    setRoom(manager, room);
    const answer = await ask();
    assert.equal(servedFromKept(answer), true, `a room of ${room} holds the stock: the kept result answers`);
    assert.equal(answer.body.playbackReadiness.ready, false);
  }
  assert.equal(made.length, 1, "the forecast was made once");
});

test("a room that falls request after request and still holds the stock serves every request: one forecast, no ended line", async t => {
  const { manager, ask } = waitingViewer(t, FITS);
  const lines = watchLog();
  const made = countForecasts(manager);
  await ask();
  for (let turn = 1; turn <= 20; turn += 1) {
    setRoom(manager, ROOM - turn * 400_000_000);
    assert.equal(servedFromKept(await ask()), true, `request ${turn + 1}, the room ${turn * 400_000_000} bytes lower`);
  }
  assert.equal(made.length, 1);
  assert.deepEqual(lines.filter(line => /^forecast kept .*: ended /.test(line)), [], "nothing ended the kept result");
});

test("a room exactly equal to the stored stock serves the kept result", async t => {
  const { manager, ask } = waitingViewer(t, FITS);
  const made = countForecasts(manager);
  await ask();
  setRoom(manager, FITS.stock);
  assert.equal(servedFromKept(await ask()), true, "the room is the stock: it holds it");
  assert.equal(made.length, 1);
});

test("a room below the stored stock ends the kept result: the forecast is made again, the start is refused 409 no-capacity as without a kept result, and the viewer is not released (holds today)",
  async t => {
    const { manager, session, viewer, ask } = waitingViewer(t, FITS);
    const calls = watchLeaving(manager);
    const made = countForecasts(manager);
    assert.equal((await ask()).status, 200);
    assert.equal(servedFromKept(await ask()), true, "the second request is served from the kept result");
    assert.equal(made.length, 1);
    setRoom(manager, FITS.stock - 1);
    const refused = await ask();
    assert.equal(made.length, 2, "the room below the stock: the forecast is made again");
    assertRefusal(refused, "the request that finds the room below the stored stock");
    assert.equal(Object.hasOwn(refused.body, "playbackReadiness"), false);
    assert.deepEqual(calls, [], "the proxy called a function that lets a viewer go");
    assert.equal(viewer.outputs.has(session.id), true, "the viewer still watches the output");
    const without = await ask();
    assert.equal(made.length, 3, "nothing is kept of a refusal: the next request computes");
    assert.deepEqual(without, refused, "the refusal is the one a request with no kept result gets");
  });

test("a room that is no longer known reads as 0 for the forecast: the kept result ends and the start is refused (holds today)", async t => {
  const { manager, ask } = waitingViewer(t, FITS);
  const made = countForecasts(manager);
  await ask();
  setRoom(manager, null);
  assertRefusal(await ask(), "the budget has no measurement");
  assert.equal(made.length, 2);
});

test("a kept result ended by the room alone is said once, with the name of the room and no number (holds today)", async t => {
  const { manager, session, ask } = waitingViewer(t, FITS);
  const lines = watchLog();
  await ask();
  await ask();
  setRoom(manager, FITS.stock - 1);
  await ask();
  const ended = lines.filter(line => /^forecast kept .*: ended /.test(line));
  assert.equal(ended.length, 1, ended.join("\n"));
  assert.match(ended[0], new RegExp(`^forecast kept ${session.id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; ` +
    "a mark changed: sourceStorageBytes$"), "the room is named, and the line ends with the name: no figure follows");
});

test("a kept result whose mark and room both differ is ended by the mark's name (holds today)", async t => {
  const { manager, session, report, ask } = waitingViewer(t, FITS);
  const lines = watchLog();
  await ask();
  setRoom(manager, FITS.stock - 1);
  report({ bufferedAheadSec: 3 });
  await ask();
  const ended = lines.filter(line => /^forecast kept .*: ended /.test(line));
  assert.equal(ended.length, 1, ended.join("\n"));
  assert.match(ended[0], new RegExp(`^forecast kept ${session.id} consumer=viewer: ended after \\d+ms and 0 request\\(s\\) answered from it; ` +
    "a mark changed: bufferedAheadSeconds$"));
});
