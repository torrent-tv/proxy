/**
 * @file The forecast runs only while the viewer waits (torrent-tv/meta#539): a progress request of a viewer that
 * plays or has paused reads no statistics, adds no reading, calls no forecast and notes nothing; a seek and a
 * stall put the viewer back in the waiting phase; leaving the waiting phase clears what the wait said and nothing
 * more, and the storage demand the wait noted stands until the viewer or the output leaves.
 *
 * The real manager and the real forecast (`support/forecast-state-scene.js`); no torrent. The host's notes are
 * observed where they land: `manager.playbackStorageDemand`, `manager.encodeOrchestrator.noteViewerWaiting`,
 * `noteForecast` (`scene.forecasts`).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { RateTrend, SessionRate } from "../../services/viewer/playback-readiness.js";
import { waitingViewerScene } from "./support/forecast-state-scene.js";
import { adoptSeek, SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

const NOT_WAITING = Object.freeze({ version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null,
  neededSeconds: null, reason: "viewer-not-waiting", preparedSegments: null, bufferedAtStartSeconds: null, subtitles: null });

const PHASES = { playing: { playing: true, waiting: false }, paused: { playing: false, waiting: false } };

const CHEAP = ["sessionId", "state", "minimumBufferSeconds", "processedSeconds", "inputBytes", "startPositionSeconds",
  "totalSeconds", "percent", "remainingSeconds", "segmentDurationSec", "currentHeight", "offeredHeights",
  "requestedHeight", "requestedUrgent", "servingVerdict", "error"];

/** What the host says about the viewer's wait and the storage it needs, counted where it lands. */
function watch(scene) {
  const calls = { waits: [], demands: [], streamRates: 0 };
  // The measured rate of the stream the viewer's output serves: a figure, so that "null" outside waiting is a decision and not a lack.
  scene.manager.quality.observedStreamMbps = async () => { calls.streamRates += 1; return 12; };
  const wait = scene.manager.encodeOrchestrator.noteViewerWaiting.bind(scene.manager.encodeOrchestrator);
  scene.manager.encodeOrchestrator.noteViewerWaiting = (viewer, said) => { calls.waits.push([viewer, said]); return wait(viewer, said); };
  const note = scene.manager.playbackStorageDemand.note.bind(scene.manager.playbackStorageDemand);
  scene.manager.playbackStorageDemand.note = (...args) => { calls.demands.push(args); return note(...args); };
  return calls;
}

/** Everything a request that is not computed must leave alone. */
function snapshot(scene, calls) {
  return { statistics: scene.gate.calls.length, forecasts: scene.forecasts.length, waits: calls.waits.length,
    demands: calls.demands.length, streamRates: calls.streamRates, parts: scene.linesMatching(/^readiness parts /).length,
    readiness: scene.linesMatching(/^playback readiness /).length,
    links: scene.manager.viewerPlaybackState.rateState(scene.viewer, scene.session, { RateTrend, SessionRate },
      scene.manager.lookaheadSeconds).link.captureSnapshot().map(capture => capture?.revision) };
}

/** A waiting viewer that has been asked once, and then states a phase with a link sample that is new. */
async function viewerIn(t, phase) {
  const scene = waitingViewerScene(t);
  const calls = watch(scene);
  const waiting = await scene.ask();
  assert.equal(typeof waiting.playbackReadiness.snapshotAtProxyMs, "number", "the waiting viewer was computed");
  scene.advance(1_000);
  await scene.pageReports(PHASES[phase]);
  return { scene, calls, waiting };
}

// ---------------------------------------------------------------------------------------------------------------
// AC-12: a request outside the waiting phase
// ---------------------------------------------------------------------------------------------------------------

for (const phase of ["playing", "paused"]) {
  test(`a ${phase === "playing" ? "playing" : "paused"} viewer's request reads no statistics, adds no reading, calls no forecast, notes nothing and logs no readiness parts line`, async t => {
      const { scene, calls } = await viewerIn(t, phase);
      const before = snapshot(scene, calls);
      scene.advance(1_000);
      const answer = await scene.ask();
      const after = snapshot(scene, calls);
      assert.deepEqual(after.statistics, before.statistics, `getSourceStats was called ${after.statistics - before.statistics} more times`);
      assert.equal(after.forecasts, before.forecasts, "the forecast was called");
      assert.deepEqual(after, before, "no statistics, no forecast, no note of demand, wait or forecast, no log line, no reading");
      assert.deepEqual(answer.playbackReadiness, NOT_WAITING);
      assert.equal(answer.outputMbps, null);
      assert.equal(typeof answer.state, "string", "the cheap fields stay");
    });
}

test("the answer outside the waiting phase carries the cheap fields of the progress, unchanged", async t => {
  const { scene, waiting } = await viewerIn(t, "playing");
  const answer = await scene.ask();
  for (const name of CHEAP) assert.deepEqual(answer[name], waiting[name], name);
  assert.equal(answer.playbackReadiness.reason, "viewer-not-waiting", "the viewer is outside the waiting phase");
});

test("through the route a request outside the waiting phase is 200 with no snapshot marks", async t => {
  const { scene } = await viewerIn(t, "playing");
  const { status, body } = await scene.route();
  assert.equal(status, 200);
  assert.equal(body.playbackReadiness.reason, "viewer-not-waiting");
  assert.equal(body.snapshotTransport.snapshotAtProxyMs, null);
  assert.equal(body.snapshotTransport.snapshotClockEpoch, null);
  assert.equal(Object.hasOwn(body.playbackReadiness, "inputCaptures"), false);
  assert.equal(body.playbackReadiness.ready, false, "it never authorises playback");
});

test("the answer outside the waiting phase carries the chosen subtitle's term", async t => {
  const { scene } = await viewerIn(t, "paused");
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", "torrent:abc", 0, 2));
  const answer = await scene.ask();
  assert.deepEqual(answer.playbackReadiness, { ...NOT_WAITING, subtitles: { fileIndex: 0, trackIndex: 2, ready: true } });
});

test("a viewer that has not yet stated its phase is computed", async t => {
  // Holds today as well: the guard of the rule that unknown is waiting.
  const scene = waitingViewerScene(t);
  scene.manager.viewers.of(scene.session, "fresh");
  const answer = await scene.ask("fresh");
  assert.equal(scene.forecasts.length, 1, "the forecast is called for a viewer with no report");
  assert.notEqual(answer.playbackReadiness.reason, "viewer-not-waiting");
  assert.equal(scene.gate.calls.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// AC-13: a seek and a stall
// ---------------------------------------------------------------------------------------------------------------

test("a seek puts the viewer back in the waiting phase: computed after the seek is adopted, outside waiting again after a playing report that names it", async t => {
    const { scene, calls } = await viewerIn(t, "playing");
    const before = snapshot(scene, calls);
    assert.equal((await scene.ask()).playbackReadiness.reason, "viewer-not-waiting", "playing at the first seek");
    assert.equal(snapshot(scene, calls).forecasts, before.forecasts);
    withSeek(scene.viewer, SEEK_B);
    scene.advance(500);
    const seeking = await scene.ask();
    assert.equal(scene.forecasts.length, before.forecasts + 1, "the forecast is called: no report names the new seek yet");
    assert.notEqual(seeking.playbackReadiness.reason, "viewer-not-waiting");
    await scene.pageReports({ seekId: SEEK_B, waiting: true, playing: false });
    scene.advance(500);
    await scene.ask();
    assert.equal(scene.forecasts.length, before.forecasts + 2, "a request after the first report that names the new seek (waiting) is computed");
    await scene.pageReports({ seekId: SEEK_B, waiting: false, playing: true });
    scene.advance(500);
    const playing = await scene.ask();
    assert.equal(scene.forecasts.length, before.forecasts + 2, "a request after playing at the new seek is not computed");
    assert.equal(playing.playbackReadiness.reason, "viewer-not-waiting");
  });

test("a film opened paused gets its forecast before its first report, and none after a report that says the pause (AC 3.2)", async t => {
  const scene = waitingViewerScene(t);
  const { manager, session } = scene;
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  manager.opening.open = async ({ claim }) => {
    claim(session);
    return { output: session, existed: true, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  const file = { sourceKey: session.file.sourceKey, fileIndex: session.file.fileIndex };
  adoptSeek(manager, "paused-viewer", { id: SEEK_A, ...file, paused: true });
  await manager.viewerRequests.createOrGetSession({ ...file, consumerId: "paused-viewer" });
  const viewer = manager.viewers.get("paused-viewer");
  assert.deepEqual([viewer.playing, viewer.waiting], [false, false]);
  const read = scene.gate.calls.length;
  const opened = await scene.ask("paused-viewer");
  assert.notEqual(opened.playbackReadiness.reason, "viewer-not-waiting");
  assert.ok(scene.gate.calls.length > read, "the source is read for it");
  viewer.report({ seekId: SEEK_A, positionSeconds: 0, bufferedAheadSec: 5, ...PHASES.paused });
  assert.equal((await scene.ask("paused-viewer")).playbackReadiness.reason, "viewer-not-waiting");
});

test("a stall during playback: the forecast is called again and the answer carries the forecast's own fields", async t => {
  const { scene, calls } = await viewerIn(t, "playing");
  const before = snapshot(scene, calls);
  scene.advance(500);
  await scene.pageReports({ playing: false, waiting: true });
  const stalled = await scene.ask();
  assert.equal(scene.forecasts.length, before.forecasts + 1, "the forecast is called");
  assert.equal(typeof stalled.playbackReadiness.snapshotAtProxyMs, "number");
  assert.notEqual(stalled.playbackReadiness.reason, "viewer-not-waiting");
  assert.ok(Array.isArray(stalled.playbackReadiness.operations), "the page's waiting overlay reads operations");
});

test("the report that precedes the request has not arrived: a stalled viewer's request is answered outside waiting, the next after the report is computed", async t => {
    const { scene, calls } = await viewerIn(t, "playing");
    const before = snapshot(scene, calls);
    scene.advance(500);
    const early = await scene.ask();
    assert.equal(early.playbackReadiness.reason, "viewer-not-waiting", "the last report says playing");
    await scene.pageReports({ playing: false, waiting: true });
    await scene.ask();
    assert.equal(scene.forecasts.length, before.forecasts + 1, "after the report the request is computed");
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-14: leaving the waiting phase
// ---------------------------------------------------------------------------------------------------------------

for (const phase of ["playing", "paused"]) {
  test(`the viewer ${phase === "playing" ? "starts playing" : "pauses"}: noteViewerWaiting(consumer, null) once, the kept result dropped, the storage demand unchanged until the viewer leaves`, async t => {
      const scene = waitingViewerScene(t);
      const calls = watch(scene);
      await scene.ask();
      scene.advance(1_000);
      await scene.ask();
      // The wait noted a storage demand of B bytes for this viewer (this film's forecast states none of its own).
      const demand = 123_456_789;
      scene.manager.playbackStorageDemand.note(scene.session.outputKey, "viewer", demand);
      assert.equal(scene.manager.playbackStorageDemand.bytes(), demand);
      const lastWait = calls.waits.at(-1);
      assert.ok(lastWait && lastWait[1] !== null, "while waiting the viewer's wait names the encoder it waits for");
      const waitsBefore = calls.waits.length;
      scene.advance(1_000);
      await scene.pageReports(PHASES[phase]);
      const cleared = calls.waits.slice(waitsBefore).filter(([viewer, said]) => viewer === "viewer" && said === null);
      assert.equal(cleared.length, 1, `noteViewerWaiting("viewer", null) was said ${cleared.length} times at the transition`);
      assert.equal(scene.manager.playbackStorageDemand.bytes(), demand, "the storage demand is unchanged");
      // The kept result of the wait is gone: when the viewer waits again with every mark as it was, the request computes.
      const forecastsBefore = scene.forecasts.length;
      await scene.pageReports({ playing: false, waiting: true });
      const again = await scene.ask();
      assert.equal(scene.forecasts.length, forecastsBefore + 1, "the kept result was dropped when the viewer left the waiting phase");
      assert.equal(again.playbackReadiness.stored, undefined);
      const clearingsDuring = async fields => {
        const before = calls.waits.length;
        await scene.pageReports(fields);
        return calls.waits.slice(before).filter(([, said]) => said === null).length;
      };
      assert.equal(await clearingsDuring(PHASES[phase]), 1, "the second transition out of waiting clears once");
      scene.advance(1_000);
      assert.equal(await clearingsDuring(PHASES[phase]), 0, "a report in the same phase clears nothing");
      // Requests in this phase note no storage demand and leave it as it stands.
      const demandsBefore = calls.demands.length;
      const waitsAfter = calls.waits.length;
      const statistics = scene.gate.calls.length;
      for (let step = 0; step < 3; step++) {
        scene.advance(1_000);
        assert.equal((await scene.ask()).playbackReadiness.reason, "viewer-not-waiting");
      }
      assert.equal(calls.demands.length, demandsBefore, "notePlaybackStorageDemand is not called");
      assert.equal(calls.waits.length, waitsAfter, "noteViewerWaiting is not called");
      assert.equal(scene.gate.calls.length, statistics);
      assert.equal(scene.manager.playbackStorageDemand.bytes(), demand);
      assert.equal(await scene.manager.lifecycle.viewerLeaves(scene.session, "viewer"), true);
      assert.equal(scene.manager.playbackStorageDemand.bytes(), 0, "the storage demand ends when the viewer leaves");
    });
}

test("a stall after playback notes the wait again and a new waiting phase may note another storage demand", async t => {
  const scene = waitingViewerScene(t);
  const calls = watch(scene);
  await scene.ask();
  scene.advance(1_000);
  await scene.pageReports(PHASES.playing);
  const waitsBefore = calls.waits.length;
  scene.advance(1_000);
  await scene.pageReports({ playing: false, waiting: true });
  assert.equal(calls.waits.length, waitsBefore, "entering the waiting phase clears nothing");
  const stalled = await scene.ask();
  assert.equal(typeof stalled.playbackReadiness.snapshotAtProxyMs, "number", "the stall is computed");
  assert.ok(calls.waits.length > waitsBefore, "and says its wait again");
});
