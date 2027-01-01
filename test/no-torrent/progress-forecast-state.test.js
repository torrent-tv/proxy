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
import { createActualTrace } from "../../contract/actual-trace.js";

// `captured-input.js` registers the seam of `predict` before the forecast's module is loaded, so the forecast and the scene are
// imported after it, dynamically (see its header).
import { capturedScene, copyOf, leavesOf, recording } from "./support/captured-input.js";
import { linkSampleOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

const { RateTrend, SessionRate } = await import("../../services/viewer/playback-readiness.js");
const { browserServices, waitingViewerScene } = await import("./support/forecast-state-scene.js");

const READINESS = { RateTrend, SessionRate };

const RUNNING = Object.freeze({ version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null,
  neededSeconds: null, reason: "forecast-running", preparedSegments: null, bufferedAtStartSeconds: null, subtitles: null });

/** The cheap fields of a progress answer: what the proxy states without the forecast. */
const CHEAP = ["sessionId", "state", "minimumBufferSeconds", "processedSeconds", "inputBytes", "startPositionSeconds",
  "totalSeconds", "percent", "remainingSeconds", "segmentDurationSec", "outputMbps", "currentHeight", "offeredHeights",
  "requestedHeight", "requestedUrgent", "servingVerdict", "error"];
const cheap = answer => Object.fromEntries(CHEAP.map(name => [name, answer[name]]));

/** The viewer's own link readings as the measurements hold them, in Mbit/s. */
const linkRates = scene => scene.manager.viewerPlaybackState
  .rateState(scene.viewer, scene.session, READINESS, scene.manager.lookaheadSeconds).link
  .readings().map(({ value }) => value / 1_000_000);

/**
 * The page's request demand as a report states it: one open request of the first segment, with the figures that grow
 * as time passes (`ageMs`, `bytes`) and the facts that are events (`state`, `sn`, the request's route and attempt).
 */
const demandOf = (scene, { ageMs = 1_000, bytes = 0, state = "FRAG_LOADING", sn = 0, forwardLimitSeconds = 30,
  segment = 0, attempt = 1, cut = 0 } = {}) => {
  const path = `/transcode/${scene.session.id}/segment-${String(segment).padStart(5, "0")}.mp4`;
  return { available: true, snapshotAt: performance.timeOrigin + performance.now(),
    forwardLimitSeconds, streams: { video: { state, sn, releasedAgeMs: ageMs }, audio: null },
    open: [{ id: `GET ${path} #${attempt}`, path, method: "GET", link: "media", attempt, releasedAgeMs: ageMs, receivedBytes: bytes }],
    closed: [], cut: { open: cut, closed: 0 } };
};

/**
 * A report as the page really sends it: a new capture of the buffer, a new link sample
 * and the request demand of `demand`, whose position and buffer are the ones the viewer already stated.
 */
const realReport = (scene, mbps, demand = {}, fields = {}) => scene.report(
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
  assert.deepEqual(told.value.playbackReadiness, { ...RUNNING, subtitles: { fileIndex: 0, trackIndex: 2, ready: false,
    finishSeconds: null, unknown: "subtitle-read-not-started" } });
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
  const before = linkRates(scene);
  assert.deepEqual(before, [100], "the run added the viewer's link sample");
  scene.advance(1_000);
  scene.linkSample(80);
  const told = await scene.outcome(scene.ask());
  assert.equal(told.pending, undefined, "the request was not told to wait");
  assert.deepEqual(linkRates(scene), before, "the told request added no reading");
  scene.gate.release();
  await first;
});

// ---------------------------------------------------------------------------------------------------------------
// AC-3: A reading that arrives during a run enters the next run
// ---------------------------------------------------------------------------------------------------------------

test("a link sample that arrives during a run is not in that run's readings and is in the next run's", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const samples = [scene.viewer.linkReading().linkSampleAt];
  const first = scene.ask();
  await scene.settle();
  scene.advance(1_000);
  // The second sample comes with a newer capture of the buffer, so the next request has a mark that differs and computes.
  scene.report({ bufferedAheadSec: 2 }, { link: 80 });
  samples.push(scene.viewer.linkReading().linkSampleAt);
  const during = scene.ask();
  await scene.settle();
  scene.gate.release();
  const [firstAnswer, duringAnswer] = await Promise.all([first, during]);
  assert.equal(duringAnswer.playbackReadiness.reason, "forecast-running", "the request that arrived during the run was told to wait");
  assert.deepEqual(firstAnswer.playbackReadiness.inputCaptures.link.rateReadings.map(capture => capture.completedAt), samples.slice(0, 1),
    "the first run's link readings hold S1 and not S2");
  scene.gate.held = false;
  scene.advance(1_000);
  const next = await scene.ask();
  assert.equal(next.playbackReadiness.stored, undefined, "the next request computes: the buffer's capture is newer");
  assert.deepEqual(next.playbackReadiness.inputCaptures.link.rateReadings.map(capture => capture.completedAt), samples,
    "the next run's readings hold S2, the newest report at its start");
  assert.equal(next.playbackReadiness.inputCaptures.link.completedAt, samples[1]);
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
  withSeek(scene.viewer, SEEK_B);
  scene.report({ seekId: SEEK_B });
  const seek = await scene.outcome(scene.ask());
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
  scene.report({ bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.ready, true, first.playbackReadiness.reason);
  scene.advance(500);
  const second = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the second request calls the forecast");
  assert.equal(second.playbackReadiness.stored, undefined);
  assert.equal(second.playbackReadiness.ready, true);
});

test("a not-ready result with no stated wait is not kept: the next request calls the forecast", async t => {
  // A source that is not advancing states no wait.
  const scene = waitingViewerScene(t);
  scene.gate.downloadSpeed = 0;
  const first = await scene.ask();
  assert.equal(first.playbackReadiness.reason, "service-not-advancing");
  assert.equal(first.playbackReadiness.delaySeconds, null);
  scene.advance(500);
  const second = await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the second request calls the forecast");
  assert.equal(second.playbackReadiness.stored, undefined);
});

/**
 * The film of 40 pieces of 4 s: its first 120 s are the near window and pieces 30 to 39 the tail, of which piece 34 has
 * no source map. The encoder at 0.5x states a wait; the source outruns the film's density.
 */
// The room is ten times the film's 400 MB, so the stock the density prices fits it.
const UNMAPPED_TAIL = { pieces: 40, missingMapAt: 34, storageBytes: 4_000_000_000 };

/** The `tail` entries of the source of the scene in the n-th `playback readiness` line (the first by default). */
const tailOfLine = (scene, place = 0) => {
  const line = scene.linesMatching(/^playback readiness /)[place];
  return JSON.parse(line.slice(line.indexOf("{"))).tail.filter(part => part.sourceId === "torrent:abc:0" && !part.skipped);
};

test("a film whose tail piece has no source map states its wait, priced by the file's density, and the answer to the page has no tail", async t => {
  const scene = waitingViewerScene(t, UNMAPPED_TAIL);
  const answer = (await scene.ask()).playbackReadiness;
  assert.ok(Number.isFinite(answer.delaySeconds) && answer.delaySeconds > 0, `${answer.reason}: ${answer.delaySeconds}`);
  assert.equal(Object.hasOwn(answer, "tail"), false, "no figure of the proxy's room leaves the proxy");
  const entries = tailOfLine(scene);
  assert.equal(entries.length, 1, JSON.stringify(entries));
  assert.equal(entries[0].addressed, false);
  assert.equal(entries[0].unmappedSegments, 1);
  assert.equal(entries[0].mappedSegments, 9);
});

test("the readiness line counts a range with a planned part and a part with no plan, and the answer to the page does not",
  async t => {
    const scene = waitingViewerScene(t);
    // Half of the first piece's 10 MB is planned 3 s from now; the rest comes at 50 MB/s.
    scene.gate.ranges = [{ start: 0, end: 5_000_000, availableAt: Date.now() + 3_000 }];

    const answer = (await scene.ask()).playbackReadiness;

    assert.ok(Number.isFinite(answer.delaySeconds), answer.reason);
    assert.equal(Object.hasOwn(answer, "partlyPlanned"), false);
    const [line] = scene.linesMatching(/^playback readiness /);
    const { partlyPlanned } = JSON.parse(line.slice(line.indexOf("{")));
    assert.equal(partlyPlanned?.intervals, 1, JSON.stringify(partlyPlanned));
    assert.ok(partlyPlanned.largestMoveSeconds > 0 && partlyPlanned.largestMoveSeconds < 3, JSON.stringify(partlyPlanned));
  });

/**
 * One progress request that waits 13 ms for the source's statistics. They hold the first torrent piece and, when
 * `stated`, state it available at the clock of the answer and state no time for the second; else they state no range.
 * Resolves to the page's answer and the `playback readiness` line's forecast.
 */
async function askWithHeldPiece(t, stated) {
  const scene = waitingViewerScene(t);
  const statisticsOf = scene.manager.getSourceStats;
  scene.manager.getSourceStats = async (...args) => {
    scene.clock.offsetMs += 13;
    const statistics = await statisticsOf(...args);
    const piece = statistics.pieceLength;
    return { ...statistics, residence: [{ start: 0, end: piece, location: "memory" }],
      downloadForecast: { ...statistics.downloadForecast, ranges: stated
        ? [{ start: 0, end: piece, availableAt: Date.now() }, { start: piece, end: 2 * piece, availableAt: null }] : [] } };
  };
  const answer = (await scene.ask()).playbackReadiness;
  const [line] = scene.linesMatching(/^playback readiness /);
  return { answer, line: JSON.parse(line.slice(line.indexOf("{"))) };
}

test("a piece held and stated later than the request began is read as held by a progress request",
  async t => {
    const asked = {};
    // Each request in its own scene, whose clock and logger are restored before the next.
    await t.test("with no stated time", async scoped => { asked.unstated = await askWithHeldPiece(scoped, false); });
    await t.test("with the held piece stated", async scoped => { asked.stated = await askWithHeldPiece(scoped, true); });

    assert.ok(Number.isFinite(asked.unstated.answer.delaySeconds), asked.unstated.answer.reason);
    assert.equal(Object.hasOwn(asked.stated.line, "partlyPlanned"), false, JSON.stringify(asked.stated.line.partlyPlanned));
    assert.equal(asked.stated.answer.delaySeconds, asked.unstated.answer.delaySeconds);
  });

/**
 * One progress request whose torrent delivers 50,000,000 bytes per second and whose only planned range is of another
 * file, after the end of this one. Its statistics state `plannedBytes`; with none given they state no such field.
 * Resolves to the page's answer and the `playback readiness` line's forecast.
 */
async function askWithPlannedBytes(t, plannedBytes) {
  const scene = waitingViewerScene(t);
  const statisticsOf = scene.manager.getSourceStats;
  scene.manager.getSourceStats = async (...args) => {
    const statistics = await statisticsOf(...args);
    const { fileLength, pieceLength } = statistics;
    const { plannedBytes: _none, ...downloadForecast } = statistics.downloadForecast;
    return { ...statistics, downloadForecast: { ...downloadForecast, global: true,
      ranges: [{ start: fileLength, end: fileLength + pieceLength, availableAt: Date.now() + 1000 }],
      ...(plannedBytes === undefined ? {} : { plannedBytes }) } };
  };
  const answer = (await scene.ask()).playbackReadiness;
  const [line] = scene.linesMatching(/^playback readiness /);
  return { answer, line: JSON.parse(line.slice(line.indexOf("{"))) };
}

test("a progress request charges the bytes planned for another file and writes their count in the readiness line", async t => {
    const asked = {};
    // Each request in its own scene, whose clock and logger are restored before the next.
    await t.test("with none", async scoped => { asked.none = await askWithPlannedBytes(scoped, 0); });
    await t.test("with 10,000,000", async scoped => { asked.planned = await askWithPlannedBytes(scoped, 10_000_000); });

    const longer = asked.planned.answer.delaySeconds - asked.none.answer.delaySeconds;
    assert.ok(Math.abs(longer - 0.2) < 1e-6, `${longer} seconds longer`);
    const [entry] = asked.planned.line.sources;
    assert.equal(entry.plannedBytes, 10_000_000);
    assert.equal(entry.plannedPieces, 0, "the range of the other file is cut away");
  });

test("a count of planned bytes larger than the requested file is charged and written whole", async t => {
    const asked = {};
    // The file is of 100,000,000 bytes, the count is of the torrent's other files too.
    await t.test("with 10,000,000", async scoped => { asked.small = await askWithPlannedBytes(scoped, 10_000_000); });
    await t.test("with 200,000,000", async scoped => { asked.large = await askWithPlannedBytes(scoped, 200_000_000); });

    const longer = asked.large.answer.delaySeconds - asked.small.answer.delaySeconds;
    assert.ok(Math.abs(longer - 3.8) < 1e-6, `${longer} seconds longer`);
    assert.equal(asked.large.line.sources[0].plannedBytes, 200_000_000);
  });

test("a readiness line of statistics that state no planned bytes says null and the wait charges none", async t => {
    const asked = {};
    await t.test("with none", async scoped => { asked.none = await askWithPlannedBytes(scoped, 0); });
    await t.test("with no field", async scoped => { asked.unstated = await askWithPlannedBytes(scoped, undefined); });

    assert.equal(asked.unstated.answer.delaySeconds, asked.none.answer.delaySeconds);
    assert.equal(asked.unstated.line.sources[0].plannedBytes, null);
  });

test("a wait priced with a tail piece unmapped is kept: the next request, nothing changed, calls no forecast and writes no readiness line", async t => {
  const { scene } = await keptScene(t, UNMAPPED_TAIL);
  const lines = scene.linesMatching(/^playback readiness /).length;
  scene.advance(1_000);
  const second = await scene.ask();
  assert.ok(second.playbackReadiness.stored, "it is answered from the kept result");
  assert.equal(scene.forecasts.length, 1, "the second request calls no forecast");
  assert.equal(scene.linesMatching(/^playback readiness /).length, lines, "no new readiness line");
});

test("the map of the tail piece resolving ends the kept result: the next request computes afresh and writes one readiness line of the exact schedule", async t => {
  const { scene } = await keptScene(t, UNMAPPED_TAIL);
  const lines = scene.linesMatching(/^playback readiness /).length;
  scene.manager.sourceInputsFor = (_output, index) => [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * 10_000_000, end: (index + 1) * 10_000_000 }] }];
  scene.advance(1_000);
  const second = await scene.ask();
  assert.equal(second.playbackReadiness.stored, undefined, "a fresh answer");
  assert.equal(scene.forecasts.length, 2, "the forecast is computed again");
  assert.equal(scene.linesMatching(/^playback readiness /).length, lines + 1, "exactly one new readiness line");
  const entries = tailOfLine(scene, lines);
  assert.ok(entries.length > 0 && entries.every(part => part.addressed === true), JSON.stringify(entries));
});

test("the source completing, its pieces already mapped, is no change in what the tail is priced by: no new readiness line", async t => {
  const { scene } = await keptScene(t, { pieces: 40, storageBytes: 4_000_000_000 });
  const lines = scene.linesMatching(/^playback readiness /).length;
  scene.gate.fileAvailable = true;
  scene.advance(1_000);
  const second = await scene.ask();
  assert.equal(second.playbackReadiness.stored, undefined, "a fresh answer");
  assert.equal(scene.forecasts.length, 2, "the forecast is computed again");
  assert.equal(scene.linesMatching(/^playback readiness /).length, lines, "no source is priced by density before or after: no new line");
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
  assert.deepEqual(linkRates(scene), [100]);
  assert.equal(sourceReadings(), 1, "the run added its source rate reading");
  scene.advance(1_000);
  realReport(scene, 80, { ageMs: 2_000 });
  const second = await scene.ask();
  assert.ok(second.playbackReadiness.stored, "served");
  assert.deepEqual(linkRates(scene), [100, 80], "the link sample of the served request is in the measurements");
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
  assert.deepEqual(first.playbackReadiness.subtitles, { fileIndex: 0, trackIndex: 1, ready: false,
    finishSeconds: null, unknown: "subtitle-read-not-started" });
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
  ["the reported position", scene => scene.report({ positionSeconds: 8 })],
  ["the reported buffered seconds", scene => scene.report({ bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } })],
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

test("the action: a seek ends the kept result of the older action (the seek adopted as viewer-forecast-parity does)", async t => {
  const { scene } = await keptScene(t);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served before the seek");
  withSeek(scene.viewer, SEEK_B);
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

test("a real report does not end it: a new capture and snapshot time, an older request and more bytes received change no mark", async t => {
  const { scene } = await keptScene(t);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served before the reports");
  for (const step of [1, 2, 3]) {
    scene.advance(2_000);
    // Every report of the page carries a new capture and snapshot time; the request it has open is older and has more bytes.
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
  scene.linkSample(80);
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
  scene.report({ bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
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
    withSeek(scene.viewer, SEEK_B);
    scene.report({ seekId: SEEK_B });
    scene.heldSeek = scene.ask();
    await scene.settle();
  }],
  ["the viewer leaves the waiting phase", "the viewer left the waiting phase", async scene => {
    await scene.pageReports({ playing: true, waiting: false });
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

test("a seek during a run: the request for the new action begins its own run, the old run's request is answered with the old seek and its end does not remove the new run", async t => {
    const scene = waitingViewerScene(t, { held: true });
    const old = scene.ask();
    await scene.settle();
    withSeek(scene.viewer, SEEK_B);
    const seek = scene.ask();
    await scene.settle();
    assert.equal(scene.gate.calls.length, 2, "the request after the seek begins a run: it is not told to wait");
    scene.gate.release(0);
    assert.equal((await old).seekId, SEEK_A, "the first run's request is answered with the seek it came with");
    const told = await scene.outcome(scene.ask());
    assert.equal(scene.gate.calls.length, 2, "the state still holds the run for the new seek: a request for it reads nothing");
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
    assert.ok((await scene.ask()).playbackReadiness.stored, "served before the seek");
    withSeek(scene.viewer, SEEK_B);
    const after = await scene.ask();
    assert.equal(scene.forecasts.length, 2);
    assert.equal(after.playbackReadiness.stored, undefined);
  });

test("every answer names its seek, the one told to wait and the kept one too, and an answer to a viewer without a seek says null and is not refused (AC 3.2)", async t => {
    const { scene } = await keptScene(t);
    scene.advance(1_000);
    const kept = await scene.ask();
    assert.ok(kept.playbackReadiness.stored);
    assert.equal(kept.seekId, SEEK_A);
    scene.viewer.seek = null;
    const without = await scene.ask();
    assert.equal(without.seekId, null);
    assert.ok(without.playbackReadiness, "it has the readiness of any other answer");
    assert.deepEqual(scene.lines.filter((line) => line.includes("progress refused")), []);

    const held = waitingViewerScene(t, { held: true });
    const first = held.ask();
    await held.settle();
    const told = await held.outcome(held.ask());
    assert.equal(told.value.playbackReadiness.reason, "forecast-running");
    assert.equal(told.value.seekId, SEEK_A);
    held.gate.release();
    await first;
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
    scene.report({ bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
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
  withSeek(scene.viewer, SEEK_B);
  scene.advance(1_000);
  await scene.ask();
  assert.equal(scene.linesMatching(new RegExp(`^forecast kept ${id} consumer=viewer: ended after \\d+ms and 1 request\\(s\\) answered from it; the action changed$`)).length, 1,
    scene.lines.join("\n"));
});

test("no overlap, nothing kept: requests that each compute log no forecast run line and no forecast kept line", async t => {
  const scene = waitingViewerScene(t, { speed: 100 });
  scene.report({ bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
  for (let step = 0; step < 3; step++) {
    scene.advance(500);
    await scene.ask();
  }
  assert.equal(scene.forecasts.length, 3);
  assert.deepEqual(scene.linesMatching(/^forecast (run|kept) /), [], "nothing was told to wait and nothing was served");
});

test("a kept result that served nothing says so when a mark ends it: one line with 0 request(s) and the mark's name", async t => {
  const { scene } = await keptScene(t);
  scene.report({ bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
  scene.advance(1_000);
  await scene.ask();
  assert.equal(scene.forecasts.length, 2, "the mark changed and the request computed");
  const lines = scene.linesMatching(/^forecast (run|kept) /);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], new RegExp(`^forecast kept ${scene.session.id} consumer=viewer: ended after \\d+ms and 0 request\\(s\\) answered from it; ` +
    "a mark changed: bufferedAheadSeconds$"));
});

// ---------------------------------------------------------------------------------------------------------------
// kept-result-page-traffic (torrent-tv/meta#539, follow-up): the page's own requests and the kept result
// ---------------------------------------------------------------------------------------------------------------

const LOG_ROUTE = "/api/client-logs";
const segmentOf = (scene, index) => `/transcode/${scene.session.id}/segment-${String(index).padStart(5, "0")}.mp4`;
const farRoute = scene => `/api/transcode-sessions/${scene.session.id}/fragment-far`;
/** The control route the proxy does not size itself: its answer is `{ ok: true }`, so its size is read from a closed twin. */
const releaseRoute = scene => `/api/transcode-sessions/${scene.session.id}/release`;
const progressRoute = scene => `/api/transcode-sessions/${scene.session.id}/progress`;

/** An open request as the page's ledger reports it. */
const openRequest = (method, path, attempt, { link = "control", releasedAgeMs = 400, receivedBytes = 0 } = {}) =>
  ({ id: `${method} ${path} #${attempt}`, path, method, link, attempt, releasedAgeMs, receivedBytes });

/** A finished request as the page's ledger reports it. */
const closedRequest = (method, path, attempt, { link = "control", outcome = "completed", closedAgeMs = 500, receivedBytes = 0 } = {}) =>
  ({ ...openRequest(method, path, attempt, { link, receivedBytes }), outcome, closedAgeMs });

const logPost = (attempt, over) => openRequest("POST", LOG_ROUTE, attempt, over);
const farPost = (scene, attempt, over) => openRequest("POST", farRoute(scene), attempt, over);
const releasePost = (scene, attempt, over) => openRequest("POST", releaseRoute(scene), attempt, over);

/**
 * The finished requests of the field run (`proxy-window.log`, the consumer's 9 requests in 31 s: the closed list grew from 10 to 39):
 * the page's log posts, its word that a fragment is far and its progress polls, each with its own attempt and age. The first fragment-far is the
 * newest completed one of its route.
 */
function fieldClosed(scene, count = 39) {
  return Array.from({ length: count }, (_, index) => {
    const closedAgeMs = 1_000 + index * 50;
    return [closedRequest("POST", LOG_ROUTE, index + 1, { closedAgeMs }),
      closedRequest("POST", farRoute(scene), index + 1, { closedAgeMs }),
      closedRequest("GET", progressRoute(scene), index + 1, { closedAgeMs })][index % 3];
  });
}

/** The page's report of `open` (besides the first fragment's own request) and `closed`, as a real report of the page carries them. */
function pageReport(scene, { open = [], closed = [], cut = {}, link = 100, fields = {}, demand = {} } = {}) {
  const base = demandOf(scene, demand);
  return scene.report({ requestDemand: { ...base, open: [...base.open, ...open], closed,
    cut: { ...base.cut, ...cut } }, ...fields }, { link, now: Date.now() });
}

const forecastLines = scene => scene.lines.filter(line => /^forecast /.test(line)).join("\n");
/** The closed list as a line names it: the list when it changed length, else the first differing leaf of its entry. */
const CLOSED_LIST = "requestDemand\\.report\\.closed\\[\\](\\.[a-zA-Z]+)?";
const endedLines = scene => scene.linesMatching(/^forecast kept .*: ended /);
const endedBy = (scene, mark, served = "\\d+") => scene.linesMatching(new RegExp(
  `^forecast kept ${scene.session.id} consumer=viewer: ended after \\d+ms and ${served} request\\(s\\) answered from it; a mark changed: ${mark}$`));

/** The scene's first answer from a report; it is kept (not ready, with a stated wait). */
async function keptWith(t, first, facts) {
  const scene = waitingViewerScene(t, facts);
  first(scene);
  const answer = await scene.ask();
  assert.equal(answer.playbackReadiness.ready, false, answer.playbackReadiness.reason);
  assert.ok(answer.playbackReadiness.delaySeconds > 0, `the film states a wait: ${answer.playbackReadiness.reason}`);
  assert.equal(scene.forecasts.length, 1);
  return scene;
}

/** The scene's request after `change`, one second later. */
async function askAfter(scene, change) {
  change(scene);
  scene.advance(1_000);
  return scene.ask();
}

// AC-2: the answer does not depend on the page's other requests.

/** The inputs of `predict` as the scene's request hands them: the leaves without the functions, comparable by value. */
const inputLeaves = input => leavesOf(input).filter(leaf => typeof leaf.value !== "function")
  .map(({ path, value }) => [path.join("."), value]);

test("the same waiting viewer asked with the report of a field run and with a report without the page's log posts and unread closed requests: the same input and the same answer in every field", async t => {
    const runs = {};
    for (const [name, traffic] of [["with the page's other requests", true], ["without them", false]]) {
      await t.test(name, async s => {
        const { scene, calls, predict } = capturedScene(s, { fixedClock: true });
        const closed = fieldClosed(scene);
        const twin = closed.find(request => request.path === farRoute(scene));
        pageReport(scene, traffic
          ? { open: [logPost(40), farPost(scene, 41), logPost(42), farPost(scene, 43)], closed }
          : { open: [farPost(scene, 41), farPost(scene, 43)], closed: [twin] });
        const answer = await scene.ask();
        const stored = scene.viewer.linkReading().requestDemand;
        runs[name] = { input: calls.at(-1), answer: answer.playbackReadiness, calls: calls.length, predict,
          stored: { open: stored.open.length, closed: stored.closed.length } };
      });
    }
    const [loud, quiet] = Object.values(runs);
    assert.deepEqual([loud.stored, quiet.stored], [{ open: 5, closed: 39 }, { open: 3, closed: 1 }],
      "the page stored the two reports as they are: the viewer's report is not cut");
    assert.deepEqual([loud.calls, quiet.calls], [1, 1], "each request called the forecast once");
    assert.equal(loud.answer.ready, false);
    assert.ok(loud.answer.delaySeconds > 0, `the film states a wait: ${loud.answer.reason}`);
    assert.deepEqual(inputLeaves(loud.input), inputLeaves(quiet.input), "the input of the forecast is the same");
    assert.deepEqual(loud.answer, quiet.answer, "so is the answer, in every field, `demand` included");
    assert.deepEqual(loud.answer.demand.report.open, 3);
  });

test("the input of the forecast holds no request of the page's own log posts, and the recording shows the forecast reads the report of that shape", async t => {
    const { scene, calls, predict } = capturedScene(t);
    pageReport(scene, { open: [logPost(40), releasePost(scene, 41), logPost(42)],
      closed: [...fieldClosed(scene), closedRequest("POST", releaseRoute(scene), 1)] });
    await scene.ask();
    const { report } = calls[0].requestDemand;
    assert.deepEqual(report.open.map(request => request.path), [segmentOf(scene, 0), releaseRoute(scene)],
      "the first fragment and the release: the log posts are out, in the page's order");
    assert.deepEqual(report.closed.map(request => request.path), [releaseRoute(scene)], "the one completed twin the release is sized from");
    assert.deepEqual(report.cut, { open: 0, closed: 0 });
    const reads = new Set();
    predict(recording(copyOf(calls[0]), reads));
    for (const leaf of ["requestDemand.report.open[].path", "requestDemand.report.open[].id", "requestDemand.report.closed[].outcome"]) {
      assert.ok(reads.has(leaf), `${leaf} is read by the forecast: the shape of the input is the one it reads`);
    }
  });

// AC-3: an `other` request opening or closing does not end the kept result, a `control` request does.

test("log posts opened and closed between two requests do not end the kept result: the forecast is called once and the answers are served", async t => {
    const scene = await keptWith(t, first => pageReport(first, { open: [logPost(101)], closed: fieldClosed(first, 10) }));
    for (const [open, count] of [[[logPost(101), logPost(102), logPost(103), logPost(104)], 25], [[], 39], [[logPost(105)], 39]]) {
      const answer = await askAfter(scene, () => pageReport(scene, { open, closed: fieldClosed(scene, count) }));
      assert.ok(answer.playbackReadiness.stored, `served with ${open.length} log posts open and ${count} closed`);
    }
    assert.equal(scene.forecasts.length, 1, "the forecast was called once");
    assert.deepEqual(endedLines(scene), []);
  });

test("an open fragment-far request appearing ends the kept result, and the line names the open list", async t => {
    const logTwin = closedRequest("POST", LOG_ROUTE, 1);
    const scene = await keptWith(t, first => pageReport(first, { open: [logPost(101)], closed: [logTwin] }));
    const answer = await askAfter(scene, () => pageReport(scene, { open: [logPost(101), farPost(scene, 102)],
      closed: [logTwin, closedRequest("POST", farRoute(scene), 1)] }));
    assert.equal(scene.forecasts.length, 2, "the request calls the forecast");
    assert.equal(answer.playbackReadiness.stored, undefined);
    assert.equal(endedBy(scene, "requestDemand\\.report\\.open\\[\\]", "0").length, 1, forecastLines(scene));
  });

// AC-4: an open `media`, `init`, `playlist`, `probe` or `control` request appearing or leaving ends it.

const KINDS = [
  // A second fragment of the output's own stream is a contradiction of the page; the demand of a session that is no output is not.
  ["media", () => ({ open: [openRequest("GET", "/transcode/ffffeeeedddd0000/segment-00001.mp4", 3, { link: "media" })],
    closed: [closedRequest("GET", "/transcode/ffffeeeedddd0000/segment-00001.mp4", 1, { link: "media", receivedBytes: 10 })] })],
  ["init", scene => ({ open: [openRequest("GET", `/transcode/${scene.session.id}/init.mp4`, 1, { link: "media" })] })],
  ["playlist", scene => ({ open: [openRequest("GET", `/transcode/${scene.session.id}/index.m3u8`, 1, { link: "media" })] })],
  ["probe", () => ({ open: [openRequest("GET", "/api/link-probe?bytes=5", 1, { link: "media" })] })],
  ["control", scene => ({ open: [farPost(scene, 2)], closed: [closedRequest("POST", farRoute(scene), 1)] })]
];

for (const [kind, requests] of KINDS) {
  test(`an open ${kind} request appearing ends the kept result: the forecast is called again and the line names the open list`, async t => {
      const scene = await keptWith(t, first => pageReport(first));
      assert.ok((await askAfter(scene, () => pageReport(scene))).playbackReadiness.stored, "served before the request appears");
      const answer = await askAfter(scene, () => pageReport(scene, requests(scene)));
      assert.equal(scene.forecasts.length, 2, `${kind}: the request calls the forecast`);
      assert.equal(answer.playbackReadiness.stored, undefined);
      assert.equal(endedBy(scene, "requestDemand\\.report\\.open\\[\\]", "1").length, 1, forecastLines(scene));
    });

  test(`an open ${kind} request leaving ends the kept result: the forecast is called again and the line names the open list`, async t => {
      const scene = await keptWith(t, first => pageReport(first, requests(first)));
      assert.ok((await askAfter(scene, () => pageReport(scene, requests(scene)))).playbackReadiness.stored, "served while it is open");
      const answer = await askAfter(scene, () => pageReport(scene));
      assert.equal(scene.forecasts.length, 2, `${kind}: the request calls the forecast`);
      assert.equal(answer.playbackReadiness.stored, undefined);
      assert.equal(endedBy(scene, "requestDemand\\.report\\.open\\[\\]", "1").length, 1, forecastLines(scene));
    });
}

// AC-5: a closed request that sizes no open request is not in the input.

const CLOSED_KINDS = [
  ["media", scene => closedRequest("GET", segmentOf(scene, 0), 7, { link: "media", receivedBytes: 100 })],
  ["init", scene => closedRequest("GET", `/transcode/${scene.session.id}/init.mp4`, 1, { link: "media", receivedBytes: 100 })],
  ["playlist", scene => closedRequest("GET", `/transcode/${scene.session.id}/index.m3u8`, 1, { link: "media", receivedBytes: 40 })],
  ["other", () => closedRequest("POST", LOG_ROUTE, 1)],
  ["control of a route no request is open on", scene => closedRequest("GET", progressRoute(scene), 1)]
];

for (const [kind, finished] of CLOSED_KINDS) {
  test(`a closed ${kind} request added is served from the kept result: it sizes no open request`, async t => {
    const scene = await keptWith(t, first => pageReport(first, { closed: [closedRequest("POST", LOG_ROUTE, 90)] }));
    const answer = await askAfter(scene, () => pageReport(scene, { closed: [closedRequest("POST", LOG_ROUTE, 90), finished(scene)] }));
    assert.ok(answer.playbackReadiness.stored, "served");
    assert.equal(scene.forecasts.length, 1);
    assert.deepEqual(endedLines(scene), []);
  });
}

test("a closed request of another route added while a release is open is served: only the open request's own twin is read", async t => {
    const twin = scene => closedRequest("POST", releaseRoute(scene), 1);
    const scene = await keptWith(t, first => pageReport(first, { open: [releasePost(first, 2)], closed: [twin(first)] }));
    const answer = await askAfter(scene, () => pageReport(scene, { open: [releasePost(scene, 2)],
      closed: [twin(scene), closedRequest("GET", progressRoute(scene), 1, { closedAgeMs: 100 }), closedRequest("POST", LOG_ROUTE, 1, { closedAgeMs: 50 })] }));
    assert.ok(answer.playbackReadiness.stored, "served");
    assert.equal(scene.forecasts.length, 1);
  });

test("the newest completed twin of an open release replaced by a newer one ends the kept result, and the line names the closed list", async t => {
    const scene = await keptWith(t, first => pageReport(first, { open: [releasePost(first, 5)],
      closed: [closedRequest("POST", releaseRoute(first), 1, { closedAgeMs: 2_000 })] }));
    const answer = await askAfter(scene, () => pageReport(scene, { open: [releasePost(scene, 5)],
      closed: [closedRequest("POST", releaseRoute(scene), 1, { closedAgeMs: 2_000 }),
        closedRequest("POST", releaseRoute(scene), 2, { closedAgeMs: 100, receivedBytes: 8 })] }));
    assert.equal(scene.forecasts.length, 2, "the request calls the forecast");
    assert.equal(answer.playbackReadiness.stored, undefined);
    assert.equal(endedBy(scene, CLOSED_LIST, "0").length, 1, forecastLines(scene));
  });

test("an older completed twin of an open release added does not end the kept result: the forecast takes the newest", async t => {
  const scene = await keptWith(t, first => pageReport(first, { open: [releasePost(first, 5)],
    closed: [closedRequest("POST", releaseRoute(first), 2, { closedAgeMs: 100 })] }));
  const answer = await askAfter(scene, () => pageReport(scene, { open: [releasePost(scene, 5)],
    closed: [closedRequest("POST", releaseRoute(scene), 2, { closedAgeMs: 100 }),
      closedRequest("POST", releaseRoute(scene), 1, { closedAgeMs: 9_000 })] }));
  assert.ok(answer.playbackReadiness.stored, "served");
  assert.equal(scene.forecasts.length, 1);
});

test("a completed fragment-far request replaced by a newer one while one is open ends no kept result: the proxy sizes it, no twin is read",
  async t => {
    const open = scene => openRequest("POST", farRoute(scene), 5);
    const scene = await keptWith(t, first => pageReport(first, { open: [open(first)],
      closed: [closedRequest("POST", farRoute(first), 1, { closedAgeMs: 2_000 })] }), { speed: 0.5 });
    const answer = await askAfter(scene, () => pageReport(scene, { open: [open(scene)],
      closed: [closedRequest("POST", farRoute(scene), 1, { closedAgeMs: 2_000 }),
        closedRequest("POST", farRoute(scene), 2, { closedAgeMs: 100, receivedBytes: 8 })] }));
    assert.ok(answer.playbackReadiness.stored, `${farRoute(scene)}: served`);
    assert.equal(scene.forecasts.length, 1, farRoute(scene));
    assert.deepEqual(endedLines(scene), [], farRoute(scene));
  });

test("a completed closed twin of an open media request of a session that is no output, added, ends the kept result and the line names the closed list", async t => {
    const path = "/transcode/ffffeeeedddd0000/segment-00001.mp4";
    const foreign = attempt => openRequest("GET", path, attempt, { link: "media" });
    const twin = (scene, attempt, closedAgeMs, receivedBytes) => closedRequest("GET", path, attempt, { link: "media", closedAgeMs, receivedBytes });
    const scene = await keptWith(t, first => pageReport(first, { open: [foreign(3)], closed: [twin(first, 1, 2_000, 10)] }));
    const answer = await askAfter(scene, () => pageReport(scene, { open: [foreign(3)], closed: [twin(scene, 1, 2_000, 10), twin(scene, 2, 100, 20)] }));
    assert.equal(scene.forecasts.length, 2, "the request calls the forecast");
    assert.equal(answer.playbackReadiness.stored, undefined);
    assert.equal(endedBy(scene, CLOSED_LIST, "0").length, 1, forecastLines(scene));
  });

test("an open release with no completed twin is unavailable as competing-demand-size-unavailable, with the cut and without it",
  async t => {
    const answers = [];
    for (const closedCut of [0, 26]) {
      const scene = waitingViewerScene(t);
      pageReport(scene, { open: [logPost(5), releasePost(scene, 6)], closed: [closedRequest("POST", LOG_ROUTE, 1), closedRequest("GET", progressRoute(scene), 1)],
        cut: { closed: closedCut } });
      answers.push((await scene.ask()).playbackReadiness);
    }
    for (const answer of answers) {
      assert.equal(answer.reason, "competing-demand-size-unavailable");
      assert.equal(answer.delaySeconds, null);
    }
    assert.equal(answers[0].unavailableDemand.closedCut, undefined, "nothing cut: no cut named");
    assert.equal(answers[1].unavailableDemand.closedCut, 26, "the cut is named as before");
    assert.equal(answers[0].unavailableDemand.id.startsWith("POST /api/transcode-sessions/"), true, "the release is the request named, not the log post");
  });

// AC-9: validation, and the one leaf of the list cap.

test("a repeated id of the page's log posts does not make the demand invalid: the answer is the one of the report without the repeat", async t => {
    const answers = [];
    for (const open of [[], [logPost(7), logPost(7)]]) {
      const scene = waitingViewerScene(t, { fixedClock: true });
      pageReport(scene, { open, closed: [closedRequest("POST", LOG_ROUTE, 7), closedRequest("POST", LOG_ROUTE, 7)] });
      answers.push((await scene.ask()).playbackReadiness);
    }
    assert.equal(answers[1].reason, "minimum-safe-delay", "the forecast states its wait");
    assert.deepEqual(answers[1], answers[0]);
  });

test("the page's cut of its closed list changing, 0 to 1 to 2, does not end the kept result", async t => {
  const scene = await keptWith(t, first => pageReport(first));
  for (const closed of [1, 2, 26]) {
    const answer = await askAfter(scene, () => pageReport(scene, { cut: { closed } }));
    assert.ok(answer.playbackReadiness.stored, `served with ${closed} closed requests cut`);
  }
  assert.equal(scene.forecasts.length, 1);
  assert.deepEqual(endedLines(scene), []);
});

test("the page's cut of its open list ends the kept result, and the line names the cut", async t => {
  const scene = await keptWith(t, first => pageReport(first));
  const answer = await askAfter(scene, () => pageReport(scene, { cut: { open: 1 } }));
  assert.equal(scene.forecasts.length, 2);
  assert.equal(answer.playbackReadiness.reason, "request-demand-invalid");
  assert.equal(endedBy(scene, "requestDemand\\.report\\.cut\\.open", "0").length, 1, forecastLines(scene));
});

// AC-7: the readiness line is not rewritten by the page's other requests alone.

test("the playback readiness line is not written again when only the page's log posts and unread finished requests changed", async t => {
    const scene = waitingViewerScene(t, { speed: 100 });
    for (const [open, count] of [[[logPost(101)], 3], [[logPost(101), logPost(102), logPost(103)], 12], [[], 39]]) {
      pageReport(scene, { open, closed: fieldClosed(scene, count), fields: { bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } } });
      scene.advance(500);
      assert.equal((await scene.ask()).playbackReadiness.ready, true);
    }
    assert.equal(scene.forecasts.length, 3, "each request computed");
    assert.equal(scene.linesMatching(/^playback readiness /).length, 1, "the line is written once: the forecast read the same report");
  });

test("the playback readiness line names no overlap of log posts and counts the requests the forecast read", async t => {
  const scene = waitingViewerScene(t);
  pageReport(scene, { open: [logPost(101), logPost(102), logPost(103)], closed: [closedRequest("POST", LOG_ROUTE, 9)] });
  await scene.ask();
  const [line] = scene.linesMatching(/^playback readiness /);
  const { demand } = JSON.parse(line.slice(line.indexOf("{")));
  assert.deepEqual(demand.overlap, []);
  assert.deepEqual(demand.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
});

// AC-8: the ended line of a kept result.

test("a kept result that served a request and is found untrue by two requests, the first of which failed before it computed, is said once", async t => {
  const { scene, predict: _predict } = capturedScene(t);
  const seen = globalThis.__predictSeen;
  const failure = { armed: false };
  /* test-double: {"collaborator":"ViewerRequests continuity predictor","reason":"unreachable-fault","evidence":"keptStillTrue and the end log precede predict; real source-statistics reads finish before the marks check. No supported forecast input can request a one-shot failure at that intervening call while keeping the changed buffer report valid.","preserves":"The real first calculation and kept reply, buffer invalidation, end logging and subsequent fresh calculation; only the armed prediction throws."} */
  globalThis.__predictSeen = (forecast, input, observation) => {
    if (failure.armed) { failure.armed = false; throw new Error("the forecast failed"); }
    return seen(forecast, input, observation);
  };
  assert.equal((await scene.ask()).playbackReadiness.ready, false);
  assert.equal(scene.forecasts.length, 1);
  scene.advance(1_000);
  assert.ok((await scene.ask()).playbackReadiness.stored, "served once");
  scene.report({ bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } });
  scene.advance(1_000);
  failure.armed = true;
  await assert.rejects(scene.ask(), /the forecast failed/);
  assert.equal(endedBy(scene, "bufferedAheadSeconds", "1").length, 1, "the first request that found it untrue said so");
  scene.advance(1_000);
  const next = await scene.ask();
  assert.equal(next.playbackReadiness.stored, undefined, "the next request computed");
  assert.equal(endedLines(scene).length, 1, `the untrue result was found twice and said once:\n${scene.lines.filter(line => /^forecast /.test(line)).join("\n")}`);
});

test("a kept result found untrue by two requests, the first of which failed, is said once also when it served none", async t => {
  const { scene } = capturedScene(t);
  const seen = globalThis.__predictSeen;
  const failure = { armed: false };
  /* test-double: {"collaborator":"ViewerRequests continuity predictor","reason":"unreachable-fault","evidence":"keptStillTrue and the end log precede predict; real source-statistics reads finish before the marks check. No supported forecast input controls a one-shot failure there while keeping the changed position valid.","preserves":"The real initial calculation, unserved kept-result invalidation, end logging and subsequent calculation; only the armed prediction throws."} */
  globalThis.__predictSeen = (forecast, input, observation) => {
    if (failure.armed) { failure.armed = false; throw new Error("the forecast failed"); }
    return seen(forecast, input, observation);
  };
  assert.equal((await scene.ask()).playbackReadiness.ready, false);
  scene.report({ positionSeconds: 8 });
  scene.advance(1_000);
  failure.armed = true;
  await assert.rejects(scene.ask(), /the forecast failed/);
  scene.advance(1_000);
  await scene.ask();
  assert.equal(endedBy(scene, "positionSeconds", "0").length, 1, forecastLines(scene));
  assert.equal(endedLines(scene).length, 1);
});

/**
 * The name of the first differing mark, by case: each case is a kept result, one change and the leaf the line names. A list that
 * changed length is named by the list; the made pieces are `tracks[].made.ready` and `.sizes`.
 */
const NAMES = [
  ["the reported position", "positionSeconds", scene => scene.report({ positionSeconds: 8 })],
  ["the reported buffered seconds", "bufferedAheadSeconds",
    scene => scene.report({ bufferedAheadSec: 4, bufferedRanges: { media: [{ start: 0, end: 4 }] } })],
  ["an open request appearing", "requestDemand\\.report\\.open\\[\\]",
    scene => pageReport(scene, { open: [openRequest("GET", "/api/link-probe?bytes=5", 1, { link: "media" })] })],
  ["the loader fragment's state", "requestDemand\\.report\\.streams\\.video\\.state", scene => realReport(scene, 100, { state: "FRAG_LOADED" })],
  ["the loader fragment's number", "requestDemand\\.report\\.streams\\.video\\.sn", scene => realReport(scene, 100, { sn: 1 })],
  ["a made piece lost", "tracks\\[\\]\\.made\\.ready", scene => scene.madeSizes(new Map([[0, 100], [1, 100], [2, 100]])),
    scene => scene.madeSizes(new Map([[0, 100], [1, 100], [2, 100], [3, 100]]))],
  ["the chosen subtitle track", "subtitles", scene => { scene.manager.viewers.selectsSubtitle("viewer", "torrent:abc", 0, 1); }]
];

for (const [name, mark, change, before] of NAMES) {
  // A top-level field is named as it was; only the path of a leaf below one is new.
  test(`${name} ends the kept result and the line names ${mark.replaceAll("\\", "")}`, async t => {
    const scene = waitingViewerScene(t);
    before?.(scene);
    assert.equal((await scene.ask()).playbackReadiness.ready, false);
    scene.advance(1_000);
    assert.ok((await scene.ask()).playbackReadiness.stored, "served before the change");
    change(scene);
    scene.advance(1_000);
    await scene.ask();
    assert.equal(scene.forecasts.length, 2, `${name}: the request calls the forecast`);
    assert.equal(endedBy(scene, mark, "1").length, 1, forecastLines(scene));
  });
}

test("a kept result that served none and ends with its viewer or its output says nothing", async t => {
  for (const end of [scene => scene.manager.lifecycle.viewerLeaves(scene.session, "viewer"),
    scene => scene.manager.lifecycle.disposeSession(scene.session.id)]) {
    const { scene } = await keptScene(t);
    await end(scene);
    assert.deepEqual(scene.linesMatching(/^forecast kept /), []);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The room is a bound of a kept result, not a mark: it compares with the stock the run found, and a film with no stock has no room condition.
// ---------------------------------------------------------------------------------------------------------------

test("a film whose forecast states no stock has no room condition: a room of 0, 1, null or any size ends nothing", async t => {
  const { scene, calls, predict } = capturedScene(t);
  const first = await scene.ask();
  assert.ok(first.playbackReadiness.delaySeconds > 0, "the film states a wait");
  assert.equal(Object.hasOwn(predict(calls[0]), "cushionBytes"), false, "the forecast of the film has no tail part: it states no stock");
  for (const room of [0, 1, null, 50_000_000_000, 7]) {
    scene.manager.machineBudget.storageBytes = () => room;
    const answer = await scene.ask();
    assert.ok(answer.playbackReadiness.stored, `a room of ${String(room)}: the answer is served from the kept result`);
    assert.equal(answer.playbackReadiness.ready, false);
  }
  assert.equal(scene.forecasts.length, 1, "the forecast was made once");
  assert.deepEqual(scene.linesMatching(/^forecast kept .*: ended /), [], "nothing ended the kept result");
});

test("the room the proxy reads is in the input of the forecast and moves between requests, and it ends no kept result of a film with no stock", async t => {
  const { scene, calls } = capturedScene(t);
  const rooms = [3_000_000_000, 9_000_000_000, 2_000_000_000];
  for (const room of rooms) {
    scene.manager.machineBudget.storageBytes = () => room;
    scene.advance(1_000);
    await scene.ask();
  }
  assert.equal(calls.length, 1, "the forecast was called once for three requests whose rooms differ");
  assert.equal(calls[0].sourceStorageBytes, rooms[0], "the one input carries the room of the request that computed");
});

test("a kept wait is discarded when the last delivering peer leaves and recomputed on return", async t => {
  const scene = waitingViewerScene(t);
  scene.gate.deliveringPeers = 1;
  const first = await scene.ask();
  assert.ok(first.playbackReadiness.delaySeconds > 0);
  scene.advance(500);
  scene.gate.deliveringPeers = 0;
  // The downloaded-rate counter still has its earlier positive reading.
  const second = await scene.ask();
  assert.equal(second.playbackReadiness.stored, undefined);
  assert.equal(second.playbackReadiness.delaySeconds, null);
  assert.equal(second.playbackReadiness.reason, "service-not-advancing");
  scene.advance(500);
  scene.gate.deliveringPeers = 1;
  const third = await scene.ask();
  assert.ok(Number.isFinite(third.playbackReadiness.delaySeconds));
});

// ---------------------------------------------------------------------------------------------------------------
// The media transfers of the viewer's link (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/** The page's moment now. */
const pageNow = () => performance.timeOrigin + performance.now();

/**
 * The fragment services of a report sent at `snapshotAt`: the scene's first report counted one fragment of 250 bytes,
 * and the page has loaded `loaded` since, each `{ bytes }` in 100 ms ending 200 ms before the report that first had it.
 */
function loadedFragments(snapshotAt, loaded) {
  const { appendService, fragmentService } = browserServices();
  const samples = loaded.map(({ bytes, endedAt }, index) => {
    const age = snapshotAt - endedAt;
    return { bytes, elapsedMs: 20, fragmentId: `loaded-${index}`, fragmentSequence: index + 1, partIndex: null,
      fragmentStartSeconds: 0, ageMs: age, parseElapsedMs: 5, bufferingElapsedMs: null, bufferingAgeMs: null,
      eventAgesMs: { loadStart: age + 110, loadFirstByte: age + 100, loadEnd: age, parseStart: age, parseEnd: age,
        bufferingStart: null, bufferingEnd: null } };
  });
  const media = { bytes: 250 + loaded.reduce((sum, { bytes }) => sum + bytes, 0), elapsedMs: 20 * (loaded.length + 1),
    operations: loaded.length + 1, samples };
  return { appendService, fragmentService: { ...fragmentService, video: { ...fragmentService.video, media } },
    appendSnapshotAt: snapshotAt };
}

/** A report in which the page has loaded one more fragment of `bytes`; returns the page's moment it was sent. */
function loadReport(scene, loaded, bytes, fields = {}) {
  scene.advance(1_500);
  const snapshotAt = pageNow();
  loaded.push({ bytes, endedAt: snapshotAt - 200 });
  scene.report({ ...loadedFragments(snapshotAt, loaded), ...fields });
  return snapshotAt;
}

/** The bytes of the transfers that brought any, smallest first. */
const bytesOf = linkTransfers => linkTransfers.map(({ bytes }) => bytes).filter(bytes => bytes > 0)
  .sort((left, right) => left - right);

test("the forecast reads the transfers of every report though no forecast ran between them, and a refused report adds none",
  async t => {
    const { scene, calls } = capturedScene(t);
    const loaded = [];
    let sentAt = 0;
    for (const bytes of [1000, 2000, 3000]) sentAt = loadReport(scene, loaded, bytes);

    await scene.ask();

    assert.ok(Array.isArray(calls[0].linkTransfers), "the forecast's input has linkTransfers");
    assert.deepEqual(bytesOf(calls[0].linkTransfers), [250, 1000, 2000, 3000]);

    // Services whose totals shrank, malformed ones, and open bytes without a valid capture of the buffer.
    const older = sentAt - 100;
    scene.report(loadedFragments(older, [loaded[0], { bytes: 4000, endedAt: older - 200 }]));
    const snapshotAt = pageNow();
    const malformed = loadedFragments(snapshotAt, [...loaded, { bytes: 5000, endedAt: snapshotAt - 200 }]);
    malformed.fragmentService.video.media.operations = -1;
    scene.report(malformed);
    for (const bytes of [10, 6010]) {
      scene.advance(1_000);
      scene.report({ captureStartedAtBrowser: undefined, ...loadedFragments(pageNow(), loaded),
        requestDemand: demandOf(scene, { bytes }) });
    }
    loadReport(scene, loaded, 7000, { bufferedAheadSec: 2, requestDemand: demandOf(scene, { bytes: 6010 }) });
    const before = calls.length;
    await scene.ask();

    assert.deepEqual(bytesOf(calls[before].linkTransfers), [250, 1000, 2000, 3000, 7000]);
  });

/** The kept transfers that brought `bytes`, their times to the millisecond. */
const transfersOf = (scene, bytes) => scene.viewer.linkTransfers().filter(transfer => transfer.bytes === bytes)
  .map(transfer => ({ ...transfer, startedAt: Math.round(transfer.startedAt), endedAt: Math.round(transfer.endedAt) }));

test("the transfers are timed on the page's clock, and an open request that ends otherwise stays as seen", t => {
  const { scene } = capturedScene(t);
  // The page's moments are far from the proxy's: a time taken from the proxy's clock would not be one of them.
  const page = Math.round(pageNow()) + 1_000_000;
  const demand = (snapshotAt, bytes) => ({ ...demandOf(scene, { bytes }), snapshotAt });
  scene.report({ ...loadedFragments(page, [{ bytes: 1000, endedAt: page - 200 }]),
    requestDemand: demand(page, 100) });
  scene.report({ requestDemand: demand(page + 1_500, 700) });

  assert.deepEqual(transfersOf(scene, 1000), [{ startedAt: page - 300, endedAt: page - 200, bytes: 1000, open: false }]);
  assert.deepEqual(transfersOf(scene, 600), [{ startedAt: page, endedAt: page + 1_500, bytes: 600, open: true }]);

  const [open] = demand(page, 700).open;
  scene.report({ requestDemand: { ...demand(page + 3_000, 0), open: [],
    closed: [{ ...open, outcome: "cancelled", closedAgeMs: 100 }] } });

  assert.deepEqual(transfersOf(scene, 600), [{ startedAt: page, endedAt: page + 1_500, bytes: 600, open: false }]);
});

test("the transfers start again with another `appendEpoch`, which names the page's counts of its samples and of its requests",
  t => {
    const { scene } = capturedScene(t);
    const page = Math.round(pageNow()) + 1_000_000;
    const demand = (snapshotAt, bytes) => ({ ...demandOf(scene, { bytes }), snapshotAt });
    const seen = () => scene.viewer.linkTransfers().filter(transfer => transfer.open)
      .map(({ startedAt, endedAt, bytes }) => [Math.round(startedAt - page), Math.round(endedAt - page), bytes]);
    scene.report({ requestDemand: demand(page, 100) });
    scene.report({ requestDemand: demand(page + 1_500, 700) });

    scene.report({ requestDemand: demand(page + 3_000, 900) });
    assert.deepEqual(seen(), [[0, 3_000, 800]]);

    const second = (snapshotAt, bytes) => ({ appendEpoch: "reporter-two", requestDemand: demand(snapshotAt, bytes) });
    scene.report(second(page + 61_500, 900));
    scene.report(second(page + 63_000, 1_500));

    assert.deepEqual(seen(), [[61_500, 63_000, 600]]);
  });

test("the fragments of a report without a valid capture of the buffer are kept", t => {
  const { scene } = capturedScene(t);
  const loaded = [];
  loadReport(scene, loaded, 1000);

  loadReport(scene, loaded, 2000, { captureStartedAtBrowser: undefined });

  assert.deepEqual(bytesOf(scene.viewer.linkTransfers()), [250, 1000, 2000]);
});

test("a transfer that arrives during a run is not in that run's transfers and is in the next run's",
  async t => {
    const { scene, calls } = capturedScene(t, { held: true });
    const first = scene.ask();
    await scene.settle();
    const loaded = [];
    loadReport(scene, loaded, 1000, { bufferedAheadSec: 2 });
    scene.gate.release();
    await first;
    assert.ok(Array.isArray(calls[0].linkTransfers), "the forecast's input has linkTransfers");
    assert.deepEqual(bytesOf(calls[0].linkTransfers), [250]);

    scene.gate.held = false;
    scene.advance(1_000);
    const before = calls.length;
    await scene.ask();

    assert.deepEqual(bytesOf(calls[before].linkTransfers), [250, 1000]);
  });

test("a request whose input differs from the run's only in the transfers is served from the kept result",
  async t => {
    const { scene, calls } = capturedScene(t);
    const open = bytes => scene.report({ requestDemand: demandOf(scene, { bytes }) });
    open(100);
    await scene.ask();
    assert.ok(Array.isArray(calls[0].linkTransfers), "the forecast's input has linkTransfers");
    scene.advance(1_500);
    open(700);
    assert.deepEqual(scene.viewer.linkTransfers().filter(transfer => transfer.open).map(({ bytes }) => bytes), [600]);

    const answer = await scene.ask();

    assert.equal(scene.forecasts.length, 1, "the forecast was not run again");
    assert.ok(answer.playbackReadiness.stored, "the answer is the kept result");
  });

/** The `playback readiness` lines as the objects they state. */
const readinessLines = scene => scene.linesMatching(/^playback readiness /)
  .map(line => JSON.parse(line.slice(line.indexOf("{"))));

test("the readiness line says what the link was priced from and the page's answer has not",
  async t => {
    const scene = waitingViewerScene(t);

    const routed = await scene.route();

    const [line] = readinessLines(scene);
    assert.equal(typeof line.delaySeconds, "number");
    assert.equal(line.linkReplay?.transfers, 1, "the line states the one finished media transfer");
    assert.equal(line.linkReplay.open, 0);
    assert.equal("linkReplay" in routed.body.playbackReadiness, false);
    scene.advance(1_000);
    const kept = await scene.ask();
    assert.equal("linkReplay" in kept.playbackReadiness, false, "nor has a kept answer");
  });

test("without a media transfer the readiness line says that none was read", async t => {
  const scene = waitingViewerScene(t);
  scene.manager.viewers.selectsFile("other", "torrent:abc", 0);
  withSeek(scene.manager.viewers.of(scene.session, "other")).linkSample(linkSampleOf(100));
  const none = { bytes: 0, elapsedMs: 0, operations: 0, samples: [] };
  const empty = { video: { init: none, media: none }, audio: { init: none, media: none } };
  await scene.pageReports({ appendService: empty, fragmentService: empty }, "other");

  const answer = await scene.ask("other");

  const line = readinessLines(scene).at(-1);
  assert.equal(typeof line.delaySeconds, "number", line.reason);
  assert.equal(line.linkReplay, null);
  assert.equal("linkReplay" in answer.playbackReadiness, false);
});

/**
 * A second viewer of the scene's output whose one media transfer brought 1,000,000 bytes in 10 s, under half the film's
 * speed, and whose loader is idle with the page holding `heldSeconds` of a forward limit of 30 s. All 40 pieces of
 * the film are made, 1,000,000 bytes each.
 */
async function slowLinkScene(t, heldSeconds) {
  const scene = waitingViewerScene(t, { pieces: 40 });
  scene.madeSizes(new Map(Array.from({ length: 40 }, (_, index) => [index, 1_000_000])));
  scene.manager.viewers.selectsFile("slow", "torrent:abc", 0);
  withSeek(scene.manager.viewers.of(scene.session, "slow")).linkSample(linkSampleOf(100));
  const { appendService, fragmentService } = browserServices({ bytes: 1_000_000 });
  const events = fragmentService.video.media.samples[0].eventAgesMs;
  events.loadFirstByte = events.loadEnd + 10_000;
  events.loadStart = events.loadFirstByte + 40;
  const at = performance.timeOrigin + performance.now();
  await scene.pageReports({ appendService, fragmentService,
    bufferedAheadSec: heldSeconds, requestDemand: { available: true,
      snapshotAt: at, forwardLimitSeconds: 30, streams: { video: { state: "IDLE", sn: null, releasedAgeMs: null },
        audio: null }, open: [], closed: [], cut: { open: 0, closed: 0 } } }, "slow");
  return scene;
}

test("the readiness line says what a full page bounded and the page's answer has not", async t => {
  const scene = await slowLinkScene(t, 8);

  const answer = await scene.ask("slow");

  const line = readinessLines(scene).at(-1);
  assert.equal(typeof line.delaySeconds, "number", line.reason);
  assert.ok(line.pageFull, `the line states what was bounded, delay ${line.delaySeconds}`);
  // Six pieces of 10 s are asked for before the limit.
  assert.equal(Math.round(line.pageFull.atSeconds), 60);
  // The piece at 32 s is asked for 2 s after the start, so a start 2 s before the page is full has it come no later.
  assert.equal(Math.round(line.delaySeconds), 58);
  assert.ok(line.pageFull.linkDelaySeconds > line.pageFull.atSeconds, `${line.pageFull.linkDelaySeconds}`);
  assert.equal("pageFull" in answer.playbackReadiness, false);
  scene.advance(1_000);
  const kept = await scene.ask("slow");
  assert.equal("pageFull" in kept.playbackReadiness, false, "nor has a kept answer");
});

test("a readiness line of a forecast in which nothing was bounded has no pageFull", async t => {
  const scene = waitingViewerScene(t);

  await scene.ask();

  const line = readinessLines(scene).at(-1);
  assert.equal(typeof line.delaySeconds, "number", line.reason);
  assert.equal("pageFull" in line, false);
});

function readinessTrace() {
  const records = [];
  const stream = createActualTrace({ producer: "proxy", incarnation: "test-proxy", emit: row => records.push(row) });
  return {
    get rows() { return records.filter(({ event }) => event === "readiness-observation"); },
    request(request, seekId = SEEK_A) {
      const action = seekId === SEEK_A ? "seek-first" : "seek-next";
      return {
        openingTrace: { stream, now: () => performance.now() },
        openingContext: { page: "page", action, revision: 1, consumer: "viewer", generation: 1, request },
        isCurrent: () => true,
        seekId
      };
    }
  };
}

test("each pending reply points to the one proxy computation without claiming its own service", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { held: true, fixedClock: true });
  const trace = readinessTrace();
  const first = scene.ask("viewer", trace.request("first"));
  await scene.settle();
  scene.advance(11);
  const second = await scene.outcome(scene.ask("viewer", trace.request("second")));
  scene.advance(13);
  const third = await scene.outcome(scene.ask("viewer", trace.request("third")));
  scene.gate.release();
  const answer = await first;

  assert.equal(second.value?.playbackReadiness.reason, "forecast-running");
  assert.equal(third.value?.playbackReadiness.reason, "forecast-running");
  assert.equal(scene.forecasts.length, 1);
  const running = trace.rows.filter(row => row.phase === "running");
  const completed = trace.rows.filter(row => row.phase === "computed");
  assert.deepEqual(running.map(row => row.request), ["second", "third"], "both pending replies are represented");
  assert.equal(completed.length, 1);
  const [work] = completed;
  assert.ok(work.result);
  assert.deepEqual(running.map(row => row.result), [work.result, work.result]);
  for (const row of running) {
    assert.equal(row.serviceStart, undefined);
    assert.equal(row.serviceEnd, undefined);
    assert.equal(row.delayOrigin, undefined);
  }
  assert.equal(work.request, "first");
  assert.equal(work.delayOrigin, answer.playbackReadiness.delayStatedAtProxyMs);
  assert.equal(work.serviceEnd - work.serviceStart, 24);
});

test("a retained readiness reply preserves result identity and the origin of its re-aged delay", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { fixedClock: true });
  const trace = readinessTrace();
  const first = await scene.ask("viewer", trace.request("initial"));
  scene.advance(1_000);
  const second = await scene.ask("viewer", trace.request("again"));
  scene.advance(1_000);
  const third = await scene.ask("viewer", trace.request("again-later"));

  assert.ok(second.playbackReadiness.stored);
  assert.ok(third.playbackReadiness.stored);
  assert.equal(scene.forecasts.length, 1);
  assert.deepEqual(trace.rows.map(({ phase, request }) => [phase, request]),
    [["computed", "initial"], ["retained", "again"], ["retained", "again-later"]]);
  const [computed, retained, later] = trace.rows;
  assert.ok(computed.result);
  assert.equal(retained.result, computed.result);
  assert.equal(later.result, computed.result);
  for (const [row, answer] of [[computed, first], [retained, second], [later, third]]) {
    assert.equal(row.delayOrigin, answer.playbackReadiness.delayStatedAtProxyMs);
    assert.equal(row.delaySeconds, answer.playbackReadiness.delaySeconds);
  }
  assert.equal(retained.delayOrigin - computed.delayOrigin, 1_000);
});

test("an obsolete reply keeps its old seek scope when the new seek computes", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { held: true, fixedClock: true });
  const trace = readinessTrace();
  const first = scene.ask("viewer", trace.request("old", SEEK_A));
  await scene.settle();
  withSeek(scene.viewer, SEEK_B);
  const second = scene.ask("viewer", trace.request("new", SEEK_B));
  await scene.settle();
  scene.gate.release(0);
  assert.equal((await first).seekId, SEEK_A);
  scene.gate.release(1);
  assert.equal((await second).seekId, SEEK_B);

  assert.deepEqual(trace.rows.map(({ phase, request, seekId, action }) => [phase, request, seekId, action]),
    [["stale", "old", SEEK_A, "seek-first"], ["computed", "new", SEEK_B, "seek-next"]]);
  assert.equal(trace.rows[0].delayOrigin, undefined);
});

test("a nonwaiting viewer's progress records the skipped calculation without adding work", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { fixedClock: true });
  const trace = readinessTrace();
  t.mock.method(scene.viewer, "forecastNeeded", () => false);
  const plain = await scene.ask();
  const observed = await scene.ask("viewer", trace.request("while-playing"));

  assert.deepEqual(observed, plain, "opt-in tracing leaves progress unchanged");
  assert.equal(scene.forecasts.length, 0);
  assert.equal(scene.gate.calls.length, 0);
  assert.deepEqual(trace.rows.map(({ phase, request }) => [phase, request]), [["skipped", "while-playing"]]);
  assert.equal(trace.rows[0].serviceStart, undefined);
});

test("a failed readiness calculation records the reply under the request that waited for it", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { held: true, fixedClock: true });
  const trace = readinessTrace();
  const first = scene.ask("viewer", trace.request("waiting"));
  await scene.settle();
  const pending = await scene.ask("viewer", trace.request("poll"));
  assert.equal(pending.playbackReadiness.reason, "forecast-running");
  scene.gate.fail();
  const failed = await first;
  assert.equal(failed.seekId, SEEK_A);
  assert.notEqual(failed.playbackReadiness?.ready, true);
  assert.ok(Number.isFinite(failed.playbackReadiness?.delayStatedAtProxyMs), "the fallback reply still has a delay mark");

  assert.deepEqual(trace.rows.map(({ phase, request, seekId }) => [phase, request, seekId]),
    [["running", "poll", SEEK_A], ["failed", "waiting", SEEK_A]]);
  assert.ok(trace.rows[0].result);
  assert.equal(trace.rows[1].result, trace.rows[0].result);
  assert.equal(trace.rows[1].delayOrigin, failed.playbackReadiness.delayStatedAtProxyMs);
});

test("a poll that joined a run is linked to the earlier readiness result it reuses", { timeout: 5000 }, async t => {
  const scene = waitingViewerScene(t, { fixedClock: true });
  const trace = readinessTrace();
  const first = await scene.ask("viewer", trace.request("original"));
  assert.ok(first.playbackReadiness.delaySeconds > 0);
  scene.advance(1_000);
  scene.gate.held = true;
  const recheck = scene.ask("viewer", trace.request("recheck"));
  await scene.settle();
  assert.equal(scene.gate.pending.length, 1, "the recheck is waiting for its statistics");
  const poll = await scene.outcome(scene.ask("viewer", trace.request("poll")));
  assert.equal(poll.value?.playbackReadiness.reason, "forecast-running");
  scene.gate.release();
  const answer = await recheck;
  assert.ok(answer.playbackReadiness.stored, "the recheck reused the original result");
  assert.equal(scene.forecasts.length, 1);

  assert.deepEqual(trace.rows.map(({ phase, request }) => [phase, request]),
    [["computed", "original"], ["running", "poll"], ["retained", "recheck"]]);
  const [computed, running, retained] = trace.rows;
  assert.ok(computed.result);
  assert.ok(running.result);
  assert.notEqual(running.result, computed.result);
  assert.equal(retained.result, computed.result);
  assert.equal(retained.predecessor, running.result);
  assert.equal(retained.delayOrigin, answer.playbackReadiness.delayStatedAtProxyMs);
});
