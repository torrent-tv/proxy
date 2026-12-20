/**
 * @file The state of the start forecast, as a viewer's progress requests meet it (torrent-tv/meta#539): while a
 * run computes, a request for the same viewer, output and action is told to wait and starts nothing; a not-ready
 * result with a stated wait is kept and served while its marks hold and the wait has not passed; every request
 * that is not told to wait reads the statistics and adds its readings.
 *
 * The real manager answers with the real forecast (the film of `viewer-forecast-parity.test.js`; see
 * `support/forecast-state-scene.js`); the source statistics are held and released by the check, the clock is the
 * check's, and no torrent is started. The host object of `ViewerRequests` is private in a composed manager, so
 * the forecast's calls are counted by the one thing the host does for each of them, `noteForecast`
 * (`scene.forecasts`), and by the `readiness parts` line; the statistics by `scene.gate.calls`.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { RateTrend, SessionRate } from "../../services/viewer/playback-readiness.js";
import { browserServices, waitingViewerScene } from "./support/forecast-state-scene.js";

const READINESS = { RateTrend, SessionRate };

const RUNNING = Object.freeze({ version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null,
  neededSeconds: null, reason: "forecast-running", preparedSegments: null, bufferedAtStartSeconds: null, subtitles: null });

/** The cheap fields of a progress answer: what the proxy states without the forecast. */
const CHEAP = ["sessionId", "state", "minimumBufferSeconds", "processedSeconds", "inputBytes", "startPositionSeconds",
  "totalSeconds", "percent", "remainingSeconds", "segmentDurationSec", "outputMbps", "currentHeight", "offeredHeights",
  "requestedHeight", "requestedUrgent", "servingVerdict", "error"];
const cheap = answer => Object.fromEntries(CHEAP.map(name => [name, answer[name]]));

/** The viewer's own link readings, as the measurements hold them. */
const linkRevisions = scene => scene.manager.viewerPlaybackState
  .rateState(scene.viewer, scene.session, READINESS, scene.manager.lookaheadSeconds).link
  .captureSnapshot().map(capture => capture?.revision);

/** A new report of the viewer in which only the link sample is new: the buffer's capture is the one it had. */
const linkOnlyReport = (scene, mbps) => scene.report({}, { link: mbps, now: Date.now() });

/** A new report with a newer capture of the page's buffer, carrying `fields`. */
let captureRevision = 100;
const bufferReport = (scene, fields = {}, options = undefined) => scene.report({
  capture: { revision: captureRevision++, at: scene.capturedAt }, ...fields }, options);

/**
 * The page's request demand as a report states it: one open request of the first segment, with the figures that grow
 * as time passes (`ageMs`, `bytes`) and the facts that are events (`state`, `sn`, the request's route and attempt).
 */
const demandOf = (scene, { ageMs = 1_000, bytes = 0, state = "FRAG_LOADING", sn = 0, forwardLimitSeconds = 30,
  segment = 0, attempt = 1, cut = 0 } = {}) => {
  const path = `/transcode/${scene.session.id}/segment-${String(segment).padStart(5, "0")}.mp4`;
  return { available: true, epoch: String(performance.timeOrigin), snapshotAt: performance.timeOrigin + performance.now(),
    forwardLimitSeconds, streams: { video: { state, sn, releasedAgeMs: ageMs }, audio: null },
    open: [{ id: `GET ${path} #${attempt}`, path, method: "GET", link: "media", attempt, releasedAgeMs: ageMs, receivedBytes: bytes }],
    closed: [], cut: { open: cut, closed: 0, identity: false } };
};

/**
 * A report as the page really sends it: a new capture of the buffer (a new revision on every report), a new link sample
 * and the request demand of `demand`, whose position and buffer are the ones the viewer already stated.
 */
const realReport = (scene, mbps, demand = {}, fields = {}) => bufferReport(scene,
  { requestDemand: demandOf(scene, demand), ...fields }, { link: mbps, now: Date.now() });

/** A run that has computed once and is kept: the first answer and the scene. */
async function keptScene(t, facts) {
  const scene = waitingViewerScene(t, facts);
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.ready, false);
  assert.ok(first.playbackReadiness.delaySeconds > 0, "the film states a wait");
  assert.equal(scene.forecasts.length, 1);
  return { scene, first, wait: first.playbackReadiness.delaySeconds };
}

// ---------------------------------------------------------------------------------------------------------------
// AC-1, AC-2: One run at a time for a viewer's output and action
// ---------------------------------------------------------------------------------------------------------------

test("a request that arrives while a run waits for the statistics is answered at once, reads no statistics and calls no forecast", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    assert.equal(scene.gate.calls.length, 1, "the run reads the statistics once");
    const second = scene.ask();
    const told = await scene.outcome(second);
    assert.equal(scene.gate.calls.length, 1,
      `a request that finds a run in progress reads no statistics: getSourceStats was called ${scene.gate.calls.length} times`);
    assert.equal(scene.forecasts.length, 0, "the forecast has not been called");
    assert.equal(told.pending, undefined, "the second request waited for the statistics instead of being told to wait");
    assert.equal(told.error, undefined);
    assert.equal(told.value.playbackReadiness.reason, "forecast-running");
    scene.gate.release();
    const answered = await first;
    assert.equal(scene.gate.calls.length, 1, "getSourceStats was called once for the picture");
    assert.equal(scene.forecasts.length, 1, "and the forecast once");
    assert.equal(answered.playbackReadiness.reason, "minimum-safe-delay", "the first request is answered with the forecast's own result");
    assert.equal(typeof answered.playbackReadiness.snapshotAtProxyMs, "number", "which has a snapshot mark");
    assert.deepEqual(cheap(told.value), cheap(answered), "the told request carries the cheap fields of the progress");
  });

test("the answer while a run runs is `forecast-running`: the stub of the specification, no snapshot mark, no inputCaptures, never ready", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const told = await scene.outcome(scene.ask());
    assert.equal(told.pending, undefined, "the second request was not told to wait");
    assert.deepEqual(told.value.playbackReadiness, RUNNING, "deep equality: no other field, no snapshot mark, no inputCaptures");
    assert.equal(told.value.playbackReadiness.ready, false);
    scene.gate.release();
    await first;
  });

test("a viewer with a chosen subtitle is told the subtitle's term in the stub", async t => {
  const scene = waitingViewerScene(t, { held: true });
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", "torrent:abc", 0, 2));
  scene.subtitle.ready = false;
  const first = scene.ask();
  await scene.settle();
  const told = await scene.outcome(scene.ask());
  assert.equal(told.pending, undefined, "the second request was not told to wait");
  assert.deepEqual(told.value.playbackReadiness, { ...RUNNING, subtitles: { fileIndex: 0, trackIndex: 2, ready: false } });
  scene.gate.release();
  await first;
});

test("through the route the told request is 200, with snapshotTransport marks that are null", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const first = scene.ask();
  await scene.settle();
  const routed = scene.route();
  const told = await scene.outcome(routed);
  assert.equal(told.pending, undefined, "the route's request was not told to wait");
  const { status, body } = told.value;
  assert.equal(status, 200);
  assert.equal(body.playbackReadiness.reason, "forecast-running");
  assert.equal(body.snapshotTransport.snapshotAtProxyMs, null);
  assert.equal(body.snapshotTransport.snapshotClockEpoch, null);
  assert.equal(typeof body.snapshotTransport.requestReceivedAtProxyMs, "number", "the transport marks of the request itself stay");
  scene.gate.release();
  await first;
});

test("a request for another viewer of the output begins that viewer's own run; a second request of the first is told to wait", async t => {
    const scene = waitingViewerScene(t, { held: true });
    scene.manager.viewers.of(scene.session, "other");
    const first = scene.ask("viewer");
    await scene.settle();
    const other = scene.ask("other");
    await scene.settle();
    assert.equal(scene.gate.calls.length, 2, "viewer B's request begins B's own run and reads the statistics");
    const again = await scene.outcome(scene.ask("viewer"));
    assert.equal(scene.gate.calls.length, 2, "a second request of viewer A reads none");
    assert.equal(again.pending, undefined, "it was not told to wait");
    assert.equal(again.value.playbackReadiness.reason, "forecast-running");
    scene.gate.release();
    const [a, b] = await Promise.all([first, other]);
    assert.equal(a.playbackReadiness.reason, "minimum-safe-delay");
    assert.notEqual(b.playbackReadiness.reason, "forecast-running", "B is answered with B's forecast");
    assert.equal(typeof b.playbackReadiness.snapshotAtProxyMs, "number");
    assert.equal(scene.forecasts.length, 2);
  });

test("the soundtrack is part of its viewer's run: a request that finds the run reads no statistics of either track", async t => {
    const scene = waitingViewerScene(t, { held: true, soundtrack: true });
    const first = scene.ask();
    await scene.settle();
    const reads = scene.gate.calls.length;
    assert.ok(reads >= 1, "the run reads the statistics");
    const told = await scene.outcome(scene.ask());
    assert.equal(scene.gate.calls.length, reads, "the soundtrack's statistics are not read again");
    assert.equal(told.pending, undefined, "it was not told to wait");
    assert.equal(told.value.playbackReadiness.reason, "forecast-running");
    scene.gate.release();
    await first;
  });

test("a request that names no viewer, or a viewer the proxy does not hold, computes: two overlapping requests read the statistics twice and keep no state", async t => {
    // Holds today as well: the guard of the rule that only a named, held viewer has a run.
    for (const consumer of ["", "nobody-here"]) {
      const scene = waitingViewerScene(t, { held: true });
      const one = scene.ask(consumer);
      await scene.settle();
      const two = scene.ask(consumer);
      await scene.settle();
      assert.equal(scene.gate.calls.length, 2, `each request for "${consumer}" computes`);
      scene.gate.release();
      const answers = await Promise.all([one, two]);
      for (const answer of answers) {
        assert.equal(typeof answer.playbackReadiness.snapshotAtProxyMs, "number", "each is answered with a forecast");
        assert.notEqual(answer.playbackReadiness.reason, "forecast-running");
      }
      assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 0, "no state is kept for no viewer");
    }
  });

test("a request that is told to wait changes no measurement: the viewer's link readings are the run's own", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const first = scene.ask();
  await scene.settle();
  const before = linkRevisions(scene);
  assert.deepEqual(before, [1], "the run added the report's link sample");
  scene.advance(1_000);
  linkOnlyReport(scene, 80);
  const told = await scene.outcome(scene.ask());
  assert.equal(told.pending, undefined, "the request was not told to wait");
  assert.deepEqual(linkRevisions(scene), before, "the told request added no reading");
  scene.gate.release();
  await first;
});

// ---------------------------------------------------------------------------------------------------------------
// AC-3: A reading that arrives during a run enters the next run
// ---------------------------------------------------------------------------------------------------------------

test("a link sample that arrives during a run is not in that run's readings and is in the next run's", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const first = scene.ask();
  await scene.settle();
  scene.advance(1_000);
  // The second sample comes with a newer capture of the buffer, so the next request has a mark that differs and computes.
  bufferReport(scene, { bufferedAheadSec: 2 }, { link: 80 });
  const during = scene.ask();
  await scene.settle();
  scene.gate.release();
  const [firstAnswer, duringAnswer] = await Promise.all([first, during]);
  assert.equal(duringAnswer.playbackReadiness.reason, "forecast-running", "the request that arrived during the run was told to wait");
  assert.deepEqual(firstAnswer.playbackReadiness.inputCaptures.link.rateReadings.map(capture => capture.revision), [1],
    "the first run's link readings hold S1 and not S2");
  scene.gate.held = false;
  scene.advance(1_000);
  const next = await scene.ask();
  assert.equal(next.playbackReadiness.stored, undefined, "the next request computes: the buffer's capture is newer");
  assert.deepEqual(next.playbackReadiness.inputCaptures.link.rateReadings.map(capture => capture.revision), [1, 2],
    "the next run's readings hold S2, the newest report at its start");
  assert.equal(next.playbackReadiness.inputCaptures.link.revision, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// AC-4: A run ends however it ends
// ---------------------------------------------------------------------------------------------------------------

test("the forecast fails: the error reaches the request that began the run, the request told to wait is not rejected, the next request begins a new run", async t => {
    const scene = waitingViewerScene(t, { held: true });
    // The host's `predict` cannot be replaced in a composed manager: the run fails where it reads the encoder's live runs.
    const failure = { armed: true, inRun: false };
    const statistics = scene.manager.getSourceStats;
    scene.manager.getSourceStats = async (...args) => { const answer = await statistics(...args); failure.inRun = true; return answer; };
    const liveRunsOf = scene.manager.encodeRuns.liveRunsOf.bind(scene.manager.encodeRuns);
    scene.manager.encodeRuns.liveRunsOf = output => {
      if (failure.armed && failure.inRun) { failure.armed = false; throw new Error("the forecast fixture failed"); }
      return liveRunsOf(output);
    };
    const first = scene.ask();
    await scene.settle();
    const told = scene.ask();
    await scene.settle();
    scene.gate.release();
    const [began, other] = await Promise.all([first.then(value => ({ value }), error => ({ error })),
      told.then(value => ({ value }), error => ({ error }))]);
    assert.match(String(began.error?.message), /the forecast fixture failed/, "the error reaches the request that began the run");
    assert.equal(other.error, undefined, "and no other request");
    assert.equal(other.value?.playbackReadiness?.reason, "forecast-running", "the request that arrived during the run was told to wait");
    scene.gate.held = false;
    const next = await scene.ask();
    assert.equal(typeof next.playbackReadiness.snapshotAtProxyMs, "number",
      "the next request begins a new run and is answered with the forecast's result");
    assert.equal(scene.forecasts.length, 1);
  });

test("the progress stops being the viewer's during the run: the request is answered as it is today and the state holds nothing", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const told = scene.ask();
    await scene.settle();
    await scene.manager.lifecycle.disposeSession(scene.session.id);
    scene.gate.release();
    assert.equal(await first, null, "no progress");
    assert.equal((await told)?.playbackReadiness?.reason, "forecast-running", "the request that found the run was told to wait");
    assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 0, "nothing is held for the viewer or the output, and the late end made nothing");
    assert.equal(scene.manager.outputs.get(scene.session.id), undefined);
  });

test("the viewer leaves during the run: the late end of the run creates no state and the next viewing starts clean", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const told = scene.ask();
    await scene.settle();
    assert.equal(await scene.manager.lifecycle.viewerLeaves(scene.session, "viewer"), true);
    scene.gate.release();
    assert.equal(await first, null);
    assert.equal((await told)?.playbackReadiness?.reason, "forecast-running", "the request that found the run was told to wait");
    assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 0);
  });

// A statistics call that does not return: the call to the torrent worker has no timer, so the run waits as long as it does.
test("a hung statistics call: every later request is told `forecast-running` at once, the first of them logs the line, and nothing else reads", async t => {
  const scene = waitingViewerScene(t, { held: true });
  scene.ask();
  await scene.settle();
  assert.equal(scene.gate.calls.length, 1);
  const lines = () => scene.linesMatching(/^forecast run /);
  assert.deepEqual(lines(), [], "no request has been told yet");
  for (const index of [0, 1, 2]) {
    const settled = await scene.outcome(scene.ask());
    assert.equal(settled.pending, undefined, `told request ${index + 1} is answered at once, the call still hangs`);
    assert.equal(settled.value.playbackReadiness.reason, "forecast-running");
    assert.equal(lines().length, 1, `after told request ${index + 1} the line of the first one stands, said once`);
  }
  assert.equal(scene.gate.calls.length, 1, "no later request reads the statistics");
  assert.equal(scene.forecasts.length, 0);
  const said = lines();
  assert.equal(said.length, 1, `only the first told request logs the line:\n${said.join("\n")}`);
  assert.match(said[0], new RegExp(`^forecast run ${scene.session.id} consumer=viewer: running for \\d+ms; a progress request that arrives meanwhile is answered "forecast-running" and starts no run$`));
  // A seek is another action: its request begins a run of its own and is not held by the hung one.
  scene.viewer.assignments.statedGeneration(1, Date.now());
  scene.report({ generation: 1, linkSampleGeneration: 1 });
  const seek = await scene.outcome(scene.ask("viewer", 1));
  assert.equal(scene.gate.calls.length, 2, "the request of the new action reads the statistics");
  assert.equal(seek.pending, true, "and waits for its own call");
  scene.gate.fail();
  await scene.settle();
});

test("a hung statistics call that is rejected ends the run: the run's request is answered, the next request begins a new run", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const first = scene.ask();
  await scene.settle();
  for (const request of [scene.ask(), scene.ask()]) {
    assert.equal((await scene.outcome(request)).value.playbackReadiness.reason, "forecast-running");
  }
  scene.gate.fail();
  const answered = await scene.outcome(first);
  assert.equal(answered.pending, undefined, "the rejection reaches the run, which ends");
  assert.equal(answered.error, undefined, "the request that began the run is answered, not rejected");
  const ended = scene.linesMatching(new RegExp(`^forecast run ${scene.session.id} consumer=viewer: ended after \\d+ms; 2 progress request\\(s\\) were told to wait while it ran$`));
  assert.equal(ended.length, 1, scene.lines.join("\n"));
  scene.gate.held = false;
  const callsBefore = scene.gate.calls.length;
  const next = await scene.outcome(scene.ask());
  assert.equal(next.pending, undefined);
  assert.notEqual(next.value.playbackReadiness.reason, "forecast-running", "the next request is not told to wait for the run that ended");
  assert.equal(scene.gate.calls.length, callsBefore + 1, "it begins a run and reads the statistics");
});

// ---------------------------------------------------------------------------------------------------------------
// AC-5: what is kept
// ---------------------------------------------------------------------------------------------------------------

test("a not-ready result with a stated wait is kept: the next request, marks unchanged, calls no forecast", async t => {
  const { scene, first, wait } = await keptScene(t);
  assert.equal(first.playbackReadiness.stored, undefined, "a fresh answer has no stored");
  scene.advance(1_000);
  const second = await scene.ask();
  assert.equal(scene.forecasts.length, 1, "the second request calls no forecast");
  assert.equal(second.playbackReadiness.ready, false);
  assert.ok(second.playbackReadiness.stored, "it is answered from the kept result");
  assert.ok(second.playbackReadiness.delaySeconds < wait);
});

test("a ready result is not kept: the next request calls the forecast", async t => {
  const scene = waitingViewerScene(t, { speed: 100 });
  bufferReport(scene, { bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.ready, true, first.playbackReadiness.reason);
  scene.advance(500);
  const second = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the second request calls the forecast");
  assert.equal(second.playbackReadiness.stored, undefined);
  assert.equal(second.playbackReadiness.ready, true);
});

test("a not-ready result with no stated wait is not kept: the next request calls the forecast", async t => {
  const scene = waitingViewerScene(t, { lookaheadSeconds: 8, missingMapAt: 4 });
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.reason, "tail-source-addresses-unavailable");
  assert.equal(first.playbackReadiness.delaySeconds, null);
  scene.advance(500);
  const second = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the second request calls the forecast");
  assert.equal(second.playbackReadiness.stored, undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// AC-6: a true kept result is served
// ---------------------------------------------------------------------------------------------------------------

test("a request that finds a true kept result calls no forecast, reads the statistics once, and is answered ready false with stored.ageMs and the wait that remains", async t => {
    const { scene, wait } = await keptScene(t);
    const readsBefore = scene.gate.calls.length;
    scene.advance(5_000);
    const second = await scene.ask();
    const served = second.playbackReadiness;
    assert.equal(scene.forecasts.length, 1, "the forecast is not called again");
    assert.equal(scene.gate.calls.length, readsBefore + 1, "getSourceStats is called once for that request");
    assert.equal(served.ready, false);
    assert.ok(served.stored.ageMs >= 5_000 && served.stored.ageMs < 6_000, `stored.ageMs is ${served.stored.ageMs}`);
    assert.ok(Math.abs(served.delaySeconds - (wait - served.stored.ageMs / 1000)) < 1e-6, "delaySeconds is the stated wait less the age");
    assert.equal(served.reason, "minimum-safe-delay");
    assert.equal(Object.hasOwn(served, "snapshotAtProxyMs"), false, "no snapshot mark");
    assert.equal(Object.hasOwn(served, "snapshotClockEpoch"), false);
    assert.equal(Object.hasOwn(served, "inputCaptures"), false, "no inputCaptures");
    assert.ok(Array.isArray(served.operations) && served.operations.length > 0, "operations stay");
    assert.equal(second.sessionId, scene.session.id);
  });

test("through the route a served answer has no snapshot marks", async t => {
  const { scene } = await keptScene(t);
  scene.advance(2_000);
  const { status, body } = await scene.route();
  assert.equal(status, 200);
  assert.ok(body.playbackReadiness.stored);
  assert.equal(body.snapshotTransport.snapshotAtProxyMs, null);
  assert.equal(body.snapshotTransport.snapshotClockEpoch, null);
});

test("noise does not end the kept result: only the link sample, the source download rate, processedSeconds, the clock and the page's own clocks differ", async t => {
    const { scene } = await keptScene(t);
    scene.advance(5_000);
    realReport(scene, 80, { ageMs: 6_000, bytes: 500 });
    scene.gate.downloadSpeed = 61_000_000;
    scene.session.progress.processedSeconds += 2;
    const second = await scene.ask();
    assert.equal(scene.forecasts.length, 1, "the forecast is not called");
    assert.ok(second.playbackReadiness.stored, "the answer is served from the kept result");
    scene.advance(5_000);
    scene.gate.downloadSpeed = 40_000_000;
    const third = await scene.ask();
    assert.equal(scene.forecasts.length, 1);
    assert.ok(third.playbackReadiness.stored);
    assert.ok(third.playbackReadiness.stored.ageMs > second.playbackReadiness.stored.ageMs, "the age is that of the run that made the result");
  });

test("the served request adds the link sample and the source rate readings exactly as a run does", async t => {
  const { scene } = await keptScene(t);
  const sourceReadings = () => scene.manager.viewerPlaybackState
    .rateState(scene.viewer, scene.session, READINESS, scene.manager.lookaheadSeconds).sources.get("torrent:abc")
    .delivered.snapshot().count;
  assert.deepEqual(linkRevisions(scene), [1]);
  assert.equal(sourceReadings(), 1, "the run added its source rate reading");
  scene.advance(1_000);
  realReport(scene, 80, { ageMs: 2_000 });
  const second = await scene.ask();
  assert.ok(second.playbackReadiness.stored, "served");
  assert.deepEqual(linkRevisions(scene), [1, 2], "the link sample of the served request is in the measurements");
  assert.equal(sourceReadings(), 2, "so is the source download rate reading");
  scene.advance(1_000);
  scene.gate.downloadSpeed = 55_000_000;
  await scene.ask();
  assert.equal(sourceReadings(), 3, "every served request adds its reading");
});

test("a served answer carries the subtitle's term as it is now", async t => {
  const scene = waitingViewerScene(t);
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", "torrent:abc", 0, 1));
  scene.subtitle.ready = false;
  const first = await scene.ask();
  assert.deepEqual(first.playbackReadiness.subtitles, { fileIndex: 0, trackIndex: 1, ready: false });
  scene.subtitle.ready = true;
  scene.advance(1_000);
  const second = await scene.ask();
  assert.ok(second.playbackReadiness.stored, "the chosen track is the same: the result is still true");
  assert.deepEqual(second.playbackReadiness.subtitles, { fileIndex: 0, trackIndex: 1, ready: true });
});

// ---------------------------------------------------------------------------------------------------------------
// AC-7: what ends a kept result
// ---------------------------------------------------------------------------------------------------------------

/**
 * A mark changes, one at a time. A new report of the page carries a newer capture of the buffer, so position, buffered
 * seconds and request demand cannot be told apart here; each of the three is a leaf of the input and is compared
 * leaf by leaf in `viewer-forecast-state.test.js`.
 */
const MARK_CASES = [
  ["the reported position", scene => bufferReport(scene, { positionSeconds: 8 })],
  ["the reported buffered seconds", scene => bufferReport(scene, { bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } })],
  ["a source piece gaining an arrival time", scene => { scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: Date.now() + 3_000 }]; },
    scene => { scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: null }]; }],
  ["a source piece losing its arrival time", scene => { scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: null }]; },
    scene => { scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: Date.now() + 3_000 }]; }],
  ["the source's completeness", scene => { scene.gate.fileAvailable = true; }],
  ["the chosen subtitle track", scene => { scene.manager.viewers.selectsSubtitle("viewer", "torrent:abc", 0, 1); }],
  ["the loader fragment's state", scene => realReport(scene, 100, { state: "FRAG_LOADED" })],
  ["the loader fragment's number", scene => realReport(scene, 100, { sn: 1 })],
  ["an open request's id (its attempt)", scene => realReport(scene, 100, { attempt: 2 })],
  ["an open request's path", scene => realReport(scene, 100, { segment: 1 })],
  ["the page's forward limit", scene => realReport(scene, 100, { forwardLimitSeconds: 25 })],
  ["the page's cut of its lists", scene => realReport(scene, 100, { cut: 1 })]
];

for (const [name, change, before] of MARK_CASES) {
  test(`${name} ends the kept result: the next request calls the forecast and its answer has no stored`, async t => {
    const scene = waitingViewerScene(t);
    before?.(scene);
    const first = await scene.ask();
    assert.equal(first.playbackReadiness.ready, false);
    assert.ok(first.playbackReadiness.delaySeconds > 0, "the film states a wait");
    scene.advance(1_000);
    const untouched = await scene.ask();
    assert.ok(untouched.playbackReadiness.stored, "before the change the result is served");
    assert.equal(scene.forecasts.length, 1);
    change(scene);
    scene.advance(1_000);
    const next = await scene.ask();
    assert.equal(scene.forecasts.length, 2, `${name}: the request calls the forecast`);
    assert.equal(next.playbackReadiness.stored, undefined);
  });
}

test("the action: a seek ends the kept result of the older action (generation moved as viewer-forecast-parity does)", async t => {
  const { scene } = await keptScene(t);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served before the seek");
  scene.viewer.assignments.statedGeneration(1, Date.now());
  scene.advance(1_000);
  const next = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the request for the new action calls the forecast");
  assert.equal(next.playbackReadiness.stored, undefined);
});

test("the stated wait passes: a request within it is served, a request after it calls the forecast", async t => {
  const { scene, wait } = await keptScene(t);
  scene.advance(wait * 1_000 - 2_000);
  const within = await scene.ask();
  assert.ok(within.playbackReadiness.stored, "2 s before the wait ends the result is served");
  assert.ok(within.playbackReadiness.delaySeconds > 0 && within.playbackReadiness.delaySeconds < 3);
  assert.equal(scene.forecasts.length, 1);
  scene.advance(2_500);
  const after = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the forecast says nothing after its wait: the request calls it");
  assert.equal(after.playbackReadiness.stored, undefined);
});

test("a real report does not end it: a new capture revision and snapshot time, an older request and more bytes received change no mark", async t => {
  const { scene } = await keptScene(t);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served before the reports");
  for (const step of [1, 2, 3]) {
    scene.advance(2_000);
    // Every report of the page carries a new capture revision and snapshot time; the request it has open is older and has more bytes.
    realReport(scene, 80 + step, { ageMs: 1_000 + step * 2_000, bytes: step * 1_000 });
    const answer = await scene.ask();
    assert.ok(answer.playbackReadiness.stored, `the request after report ${step} is served from the kept result`);
  }
  assert.equal(scene.forecasts.length, 1, "the forecast was called once");
  assert.deepEqual(scene.linesMatching(/^forecast kept .*: ended /), [], "nothing ended the kept result");
});

/**
 * A report of the page with the browser services of `age` ms: every sample's ages grow with the clock, and the report's own
 * `snapshotAt` and `receivedAt` are new. A fragment that is buffered too is measured by the forecast.
 */
const serviceReport = (scene, age, facts = {}) => realReport(scene, 80, { ageMs: age }, { ...browserServices({ age, buffered: true, ...facts }) });

test("the report-time leaves of the browser services do not end it: snapshot and receipt times and the ages of the samples change no mark", async t => {
  const scene = waitingViewerScene(t);
  serviceReport(scene, 1_000);
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.ready, false);
  assert.ok(first.playbackReadiness.delaySeconds > 0, "the film states a wait");
  assert.equal(scene.forecasts.length, 1);
  for (const step of [1, 2, 3]) {
    scene.advance(2_000);
    // The page's report: a new snapshot time, received now; each sample is 2 s older, in every age it carries.
    serviceReport(scene, 1_000 + step * 2_000);
    const answer = await scene.ask();
    assert.ok(answer.playbackReadiness.stored, `the request after report ${step} is served from the kept result`);
  }
  assert.equal(scene.forecasts.length, 1, "the forecast was called once");
  assert.deepEqual(scene.linesMatching(/^forecast kept .*: ended /), []);
});

for (const [name, facts] of [["the size of a sample", { bytes: 300 }]]) {
  test(`${name} that the forecast reads ends the kept result: the next request calls the forecast and the line names the mark`, async t => {
    const scene = waitingViewerScene(t);
    serviceReport(scene, 1_000);
    assert.equal((await scene.ask()).playbackReadiness.ready, false);
    scene.advance(1_000);
    assert.ok((await scene.ask()).playbackReadiness.stored, "served before the change");
    scene.advance(1_000);
    serviceReport(scene, 2_000, facts);
    const next = await scene.ask();
    assert.equal(scene.forecasts.length, 2, `${name}: the request calls the forecast`);
    assert.equal(next.playbackReadiness.stored, undefined);
    assert.equal(scene.linesMatching(new RegExp(`^forecast kept ${scene.session.id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; a mark changed: tracks`)).length, 1,
      scene.lines.join("\n"));
  });
}

test("a report that carries only a new link sample does not end it either", async t => {
  const { scene } = await keptScene(t);
  scene.advance(1_000);
  linkOnlyReport(scene, 80);
  const answer = await scene.ask();
  assert.ok(answer.playbackReadiness.stored, "the buffer's capture is the one it had");
  assert.equal(scene.forecasts.length, 1);
});

test("a made piece does not end it: the pieces the encoder has made only grow", async t => {
  const scene = waitingViewerScene(t);
  scene.made(4);
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.ready, false);
  assert.ok(first.playbackReadiness.delaySeconds > 0, "the film states a wait");
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served with pieces 1 to 4 made");
  scene.made(5);
  scene.advance(1_000);
  const next = await scene.ask();
  assert.ok(next.playbackReadiness.stored, "a request that finds piece 5 made is served from the result");
  scene.made(6);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "and so is the one that finds piece 6");
  assert.equal(scene.forecasts.length, 1, "the forecast was called once");
  assert.deepEqual(scene.linesMatching(/^forecast kept .*: ended /), []);
});

for (const [name, kept, now] of [
  ["a lost piece", [[0, 100], [1, 100], [2, 100], [3, 100]], [[0, 100], [1, 100], [2, 100]]],
  ["a piece with another size", [[0, 100], [1, 100], [2, 100], [3, 100]], [[0, 100], [1, 100], [2, 100], [3, 200]]],
  ["a piece that appears below the highest kept one", [[1, 100], [2, 100], [3, 100]], [[0, 100], [1, 100], [2, 100], [3, 100]]]
]) {
  test(`${name} ends the kept result, and the line says which mark changed`, async t => {
    const scene = waitingViewerScene(t);
    scene.madeSizes(new Map(kept));
    const first = await scene.ask();
    assert.equal(first.playbackReadiness.ready, false);
    scene.advance(1_000);
    assert.ok((await scene.ask()).playbackReadiness.stored, "served before the change");
    scene.madeSizes(new Map(now));
    scene.advance(1_000);
    const next = await scene.ask();
    assert.equal(scene.forecasts.length, 2, `${name}: the request calls the forecast`);
    assert.equal(next.playbackReadiness.stored, undefined);
    assert.equal(scene.linesMatching(new RegExp(`^forecast kept ${scene.session.id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; a mark changed: tracks`)).length, 1,
      scene.lines.join("\n"));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// AC-8: a kept result never authorises playback
// ---------------------------------------------------------------------------------------------------------------

test("the next fresh run would release: no request before the one that sees the new mark is answered ready", async t => {
  const { scene } = await keptScene(t);
  const answers = [];
  for (let step = 0; step < 3; step++) {
    scene.advance(1_000);
    answers.push((await scene.ask()).playbackReadiness);
  }
  assert.ok(answers.every(answer => answer.ready === false && answer.stored), "three served answers, none ready");
  scene.setSpeed(100);
  bufferReport(scene, { bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
  scene.advance(1_000);
  const next = (await scene.ask()).playbackReadiness;
  assert.equal(next.ready, true, "the request that sees the new buffer calls the forecast and is answered ready");
  assert.equal(next.stored, undefined);
  assert.equal(scene.forecasts.length, 2);
});

// A run that is dropped before it ends is said once, with the number of requests it told to wait and the cause; the run's
// own late end finds no record and says nothing. A run that told no request says nothing.
const DROPS = [
  ["a seek replaces it", "the action changed", async scene => {
    scene.viewer.assignments.statedGeneration(1, Date.now());
    scene.report({ generation: 1, linkSampleGeneration: 1 });
    scene.heldSeek = scene.ask("viewer", 1);
    await scene.settle();
  }],
  ["the viewer leaves the waiting phase", "the viewer left the waiting phase", async scene => {
    assert.equal(await scene.netReport({ playing: true, waiting: false }), 204);
  }],
  ["the viewer departs", "the viewer left", async scene => {
    assert.equal(await scene.manager.lifecycle.viewerHasGone("viewer"), 1);
  }],
  ["the viewer leaves the output", "the viewer left", async scene => {
    assert.equal(await scene.manager.lifecycle.viewerLeaves(scene.session, "viewer"), true);
  }],
  ["its output ends", "the output ended", async scene => {
    await scene.manager.lifecycle.disposeSession(scene.session.id);
  }]
];

for (const [name, cause, drop] of DROPS) {
  test(`a run is dropped when ${name}: one line with the time, k and the cause \`${cause}\`; its late end logs nothing`, async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const told = [scene.ask(), scene.ask()];
    await scene.settle();
    assert.equal(scene.linesMatching(/^forecast run /).length, 1, "only the first told request has said anything");
    await drop(scene);
    const id = scene.session.id;
    const dropped = scene.linesMatching(new RegExp(`^forecast run ${id} consumer=viewer: dropped after \\d+ms; 2 progress request\\(s\\) were told to wait while it ran; ${cause}$`));
    assert.equal(dropped.length, 1, `one dropped line, with the cause named:\n${scene.lines.filter(line => /^forecast /.test(line)).join("\n")}`);
    const before = scene.lines.length;
    scene.gate.release();
    await Promise.all([first, ...told, scene.heldSeek].map(request => request && Promise.resolve(request).catch(() => null)));
    await scene.settle();
    assert.deepEqual(scene.lines.slice(before).filter(line => /^forecast run /.test(line)), [],
      "the dropped run's late end says nothing: no second dropped line and no ended line");
    assert.equal(scene.linesMatching(/^forecast run .*: dropped /).length, 1);
  });

  test(`a run that told no request is not logged when ${name}`, async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    await drop(scene);
    scene.gate.release();
    await Promise.all([first, scene.heldSeek].map(request => request && Promise.resolve(request).catch(() => null)));
    await scene.settle();
    assert.deepEqual(scene.linesMatching(/^forecast run /), [], "nothing was told to wait: nothing is said");
  });
}

// ---------------------------------------------------------------------------------------------------------------
// AC-9: actions
// ---------------------------------------------------------------------------------------------------------------

test("a seek during a run: the request for the new action begins its own run, the old run's end is superseded and does not remove the new run", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const old = scene.ask("viewer", 0);
    await scene.settle();
    scene.viewer.assignments.statedGeneration(1, Date.now());
    const seek = scene.ask("viewer", 1);
    await scene.settle();
    assert.equal(scene.gate.calls.length, 2, "the request for generation 1 begins a run: it is not told to wait");
    scene.gate.release(0);
    assert.deepEqual(await old, { superseded: true }, "the first run's request is answered as superseded");
    const told = await scene.outcome(scene.ask("viewer", 1));
    assert.equal(scene.gate.calls.length, 2, "the state still holds the run for generation 1: a request for it reads nothing");
    assert.equal(told.pending, undefined, "it was not told to wait");
    assert.equal(told.value.playbackReadiness.reason, "forecast-running");
    scene.gate.release(1);
    const answered = await seek;
    assert.equal(typeof answered.playbackReadiness.snapshotAtProxyMs, "number", "the new run's request is answered with its own forecast");
    assert.equal(scene.forecasts.length, 1);
  });

test("a seek after a kept result: the request for the new action calls the forecast and is answered without stored", async t => {
    const { scene } = await keptScene(t);
    scene.advance(1_000);
    assert.ok((await scene.ask("viewer", 0)).playbackReadiness.stored, "served before the seek");
    scene.viewer.assignments.statedGeneration(1, Date.now());
    const after = await scene.ask("viewer", 1);
    assert.equal(scene.forecasts.length, 2);
    assert.equal(after.playbackReadiness.stored, undefined);
  });

test("the state ends with its viewer and its output: nothing is served to a viewer that came back, and viewerCount is 0 after the departure", async t => {
    const { scene } = await keptScene(t);
    scene.advance(1_000);
    assert.ok((await scene.ask()).playbackReadiness.stored);
    assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 1);
    assert.equal(await scene.manager.lifecycle.viewerLeaves(scene.session, "viewer"), true);
    assert.equal(scene.manager.viewerPlaybackState.viewerCount(), 0);
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-10: the edges are logged
// ---------------------------------------------------------------------------------------------------------------

test("three requests during one run: one first line and one end line of the run with k = 3, and its readiness parts line once", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const told = [scene.ask(), scene.ask(), scene.ask()];
    await scene.settle();
    scene.gate.release();
    await Promise.all([first, ...told]);
    const id = scene.session.id;
    assert.equal(scene.linesMatching(/^forecast run /).length, 2, scene.lines.join("\n"));
    const began = scene.linesMatching(new RegExp(`^forecast run ${id} consumer=viewer: running for \\d+ms; a progress request that arrives ` +
      `meanwhile is answered "forecast-running" and starts no run$`));
    assert.equal(began.length, 1, "one first line, when the first was told");
    const ended = scene.linesMatching(new RegExp(`^forecast run ${id} consumer=viewer: ended after \\d+ms; 3 progress request\\(s\\) were told to wait while it ran$`));
    assert.equal(ended.length, 1, "one end line");
    assert.equal(scene.linesMatching(/^readiness parts /).length, 1, "the readiness parts line of that run is logged once");
  });

test("a kept result serves two requests and ends on a mark: one answered-from line and one ended line with k = 2 and the mark's name", async t => {
    const { scene } = await keptScene(t);
    const id = scene.session.id;
    scene.advance(1_000);
    await scene.ask();
    scene.advance(1_000);
    await scene.ask();
    assert.equal(scene.linesMatching(/^readiness parts .*start forecast 0ms \(kept\)/).length, 2,
      "the readiness parts line of a served request reads `start forecast 0ms (kept)`");
    assert.equal(scene.linesMatching(/^readiness parts /).filter(line => !/\(kept\)/.test(line)).length, 1);
    bufferReport(scene, { bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
    scene.advance(1_000);
    await scene.ask();
    const answered = scene.linesMatching(new RegExp(`^forecast kept ${id} consumer=viewer: answered from the run of \\d+ms ago ` +
      `\\(reason minimum-safe-delay, wait \\d+(\\.\\d+)?s\\)$`));
    assert.equal(answered.length, 1, scene.lines.join("\n"));
    const ended = scene.linesMatching(new RegExp(`^forecast kept ${id} consumer=viewer: ended after \\d+ms and 2 request\\(s\\) answered from it; ` +
      `a mark changed: bufferedAheadSeconds$`));
    assert.equal(ended.length, 1, scene.lines.join("\n"));
  });

test("a kept result that ends by its stated wait or by a new action says which", async t => {
  const { scene, wait } = await keptScene(t);
  const id = scene.session.id;
  scene.advance(1_000);
  await scene.ask();
  scene.advance(wait * 1_000);
  await scene.ask();
  assert.equal(scene.linesMatching(new RegExp(`^forecast kept ${id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; its stated wait passed$`)).length, 1,
    scene.lines.join("\n"));
  scene.advance(1_000);
  await scene.ask();
  scene.viewer.assignments.statedGeneration(1, Date.now());
  scene.advance(1_000);
  await scene.ask();
  assert.equal(scene.linesMatching(new RegExp(`^forecast kept ${id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; the action changed$`)).length, 1,
    scene.lines.join("\n"));
});

test("no overlap, no kept result: requests that each compute log no forecast run line and no forecast kept line", async t => {
  const scene = waitingViewerScene(t, { speed: 100 });
  bufferReport(scene, { bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
  for (let step = 0; step < 3; step++) {
    scene.advance(500);
    await scene.ask();
  }
  assert.equal(scene.forecasts.length, 3);
  assert.deepEqual(scene.linesMatching(/^forecast (run|kept) /), [], "nothing was told to wait and nothing was served");
});

test("a kept result that served nothing logs nothing when a mark ends it", async t => {
  const { scene } = await keptScene(t);
  bufferReport(scene, { bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
  scene.advance(1_000);
  await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the mark changed and the request computed");
  assert.deepEqual(scene.linesMatching(/^forecast (run|kept) /), []);
});
