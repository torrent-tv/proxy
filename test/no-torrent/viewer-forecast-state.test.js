/**
 * @file The state of the start forecast, over `ViewerPlaybackState` and the pure rules of
 * `services/viewer/stored-forecast.js` alone (torrent-tv/meta#539): a viewer's output has at most one run and one
 * kept result; a not-ready result with a stated wait is kept, nothing else is; a run ends however it ends, and a
 * late end of a run that is not the current one changes nothing and creates no state.
 *
 * Nothing here reaches a torrent: viewers and outputs are plain objects, and the clock is the check's.
 */

import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { performance } from "node:perf_hooks";

import * as readiness from "../../services/viewer/playback-readiness.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";

/** A state of its own and a clock the check moves; `at` is the time of the next call that reads the clock. */
function stateWithClock(t) {
  const clock = { ms: 1_000 };
  t.mock.method(performance, "now", () => clock.ms);
  const state = new ViewerPlaybackState();
  for (const name of ["beginForecast", "keptStillTrue", "finishForecast", "endForecast"]) {
    assert.equal(typeof state[name], "function",
      `ViewerPlaybackState does not keep the state of the start forecast: ${name} is missing`);
  }
  return { state, clock };
}

const MARKS = Object.freeze({ positionSeconds: 0, bufferedAheadSeconds: 0, preparedSegments: [0, 1] });
const NOT_READY = Object.freeze({ version: 1, ready: false, delaySeconds: 40, reason: "minimum-safe-delay" });

/** A viewer's output where a run began, finished with a result; `stockBytes` is the stock the run found (absent: none). */
function kept(state, viewer, output, { seekId = SEEK_A, marks = MARKS, predicted = NOT_READY, stockBytes = undefined } = {}) {
  const { run } = state.beginForecast(viewer, output, seekId);
  assert.ok(run, "a request that finds no run begins one");
  state.finishForecast(viewer, output, run, { marks: { ...marks }, predicted: { ...predicted }, stockBytes });
  return run;
}

// AC-9: one run per viewer, output and action.
test("a request that finds no run begins one for its action; the second request for the same action finds it running", t => {
    const { state, clock } = stateWithClock(t);
    const viewer = {};
    const output = {};
    const first = state.beginForecast(viewer, output, SEEK_A);
    assert.equal(first.running, undefined, "no run was in progress");
    assert.equal(first.run.seekId, SEEK_A);
    assert.equal(first.run.told, 0);
    assert.equal(first.run.beganAt, 1_000);
    clock.ms = 1_500;
    const second = state.beginForecast(viewer, output, SEEK_A);
    assert.ok(second.running, "a run for this action is in progress");
    assert.equal(second.run, undefined, "a request that is told to wait begins no run");
    assert.equal(state.beginForecast(viewer, output, SEEK_A).run, undefined);
    clock.ms = 1_700;
    const ended = state.finishForecast(viewer, output, first.run, { marks: { ...MARKS }, predicted: { ...NOT_READY } });
    assert.equal(ended.told, 2, "two requests were told to wait while it ran");
    assert.equal(ended.durationMs, 700, "the run lasted from its begin to its end");
  });

test("another viewer, another output, a viewer with no consumer: each has its own run", t => {
  const { state } = stateWithClock(t);
  const [viewer, other] = [{}, {}];
  const [output, elsewhere] = [{}, {}];
  assert.ok(state.beginForecast(viewer, output, SEEK_A).run);
  assert.ok(state.beginForecast(other, output, SEEK_A).run, "another viewer of the same output");
  assert.ok(state.beginForecast(viewer, elsewhere, SEEK_A).run, "the same viewer on another output");
  assert.ok(state.beginForecast(viewer, output, SEEK_A).running, "while the first is still running");
});

test("a request that names no viewer, or one the proxy does not hold, begins a run each time and keeps no state", t => {
    const { state } = stateWithClock(t);
    const output = {};
    for (const viewer of [null, undefined, "viewer-id", 7]) {
      const first = state.beginForecast(viewer, output, SEEK_A);
      const second = state.beginForecast(viewer, output, SEEK_A);
      assert.ok(first.run && second.run, `each request computes for ${String(viewer)}`);
      assert.equal(second.running, undefined);
      assert.equal(state.finishForecast(viewer, output, first.run, { marks: { ...MARKS }, predicted: { ...NOT_READY } }), null);
      assert.equal(state.keptStillTrue(viewer, output, second.run, { ...MARKS }, 1_100) ?? null, null,
        "nothing is kept for no viewer");
    }
    assert.equal(state.viewerCount(), 0);
  });

test("a new action replaces the run of an older one, and the older run's end does not remove it", t => {
  const { state } = stateWithClock(t);
  const viewer = {};
  const output = {};
  const old = state.beginForecast(viewer, output, SEEK_A).run;
  const current = state.beginForecast(viewer, output, SEEK_B).run;
  assert.ok(current, "a request for another action begins its own run, it is not told to wait");
  assert.equal(current.seekId, SEEK_B);
  assert.equal(state.finishForecast(viewer, output, old, { marks: { ...MARKS }, predicted: { ...NOT_READY } }), null,
    "the replaced run's end changes nothing");
  assert.equal(state.endForecast(viewer, output, old), null);
  assert.ok(state.beginForecast(viewer, output, SEEK_B).running, "the run of the new action is still held");
  assert.equal(state.keptStillTrue(viewer, output, current, { ...MARKS }, 1_100) ?? null, null,
    "the older run's result was not kept");
});

// AC-4: a run ends however it ends.
test("a run that ends with no result leaves no run, and the next request begins a new one", t => {
  const { state, clock } = stateWithClock(t);
  const viewer = {};
  const output = {};
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  state.beginForecast(viewer, output, SEEK_A);
  clock.ms = 1_250;
  assert.deepEqual(state.endForecast(viewer, output, run), { told: 1, durationMs: 250 });
  assert.equal(state.endForecast(viewer, output, run), null, "a run ends once");
  assert.equal(state.viewerCount(), 0, "a viewer whose state is empty is not held");
  const next = state.beginForecast(viewer, output, SEEK_A);
  assert.equal(next.running, undefined, "nothing is left running");
  assert.ok(next.run);
  assert.notEqual(next.run, run);
});

test("the end of a run with no result leaves the result that was kept as it was", t => {
  const { state, clock } = stateWithClock(t);
  const viewer = {};
  const output = {};
  kept(state, viewer, output);
  clock.ms = 3_000;
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  state.endForecast(viewer, output, run);
  clock.ms = 6_000;
  const next = state.beginForecast(viewer, output, SEEK_A).run;
  const served = state.keptStillTrue(viewer, output, next, { ...MARKS }, 6_000);
  assert.equal(served.answer.ready, false);
  assert.equal(served.ageMs, 5_000, "the age is that of the run that made it");
});

test("the end of a run that is not the current one, after the viewer, the output or the viewer's output is dropped, creates no state", t => {
    const { state } = stateWithClock(t);
    const drops = [
      (viewer, output) => state.forgetViewer(viewer),
      (viewer, output) => state.forgetViewerOutput(viewer, output),
      (viewer, output) => state.forgetOutput(output)
    ];
    for (const drop of drops) {
      const viewer = {};
      const output = {};
      const run = state.beginForecast(viewer, output, SEEK_A).run;
      drop(viewer, output);
      assert.equal(state.viewerCount(), 0);
      assert.equal(state.finishForecast(viewer, output, run, { marks: { ...MARKS }, predicted: { ...NOT_READY } }), null);
      assert.equal(state.endForecast(viewer, output, run), null);
      assert.equal(state.viewerCount(), 0, "a late end creates nothing");
    }
  });

// AC-5: what is kept.
test("a result is kept only when it is not ready and states a positive finite wait", t => {
  const { state } = stateWithClock(t);
  const cases = [
    [{ ready: false, delaySeconds: 40 }, true],
    [{ ready: false, delaySeconds: 0.001 }, true],
    [{ ready: true, delaySeconds: 40 }, false],
    [{ ready: true, delaySeconds: 0 }, false],
    [{ ready: false, delaySeconds: null }, false],
    [{ ready: false, delaySeconds: 0 }, false],
    [{ ready: false, delaySeconds: -3 }, false],
    [{ ready: false, delaySeconds: Number.NaN }, false],
    [{ ready: false, delaySeconds: Number.POSITIVE_INFINITY }, false],
    [{ ready: false }, false],
    [{ delaySeconds: 40 }, false]
  ];
  for (const [predicted, isKept] of cases) {
    const viewer = {};
    const output = {};
    kept(state, viewer, output, { predicted: { version: 1, reason: "r", ...predicted } });
    const run = state.beginForecast(viewer, output, SEEK_A).run;
    const served = state.keptStillTrue(viewer, output, run, { ...MARKS }, 1_000);
    assert.equal(Boolean(served?.answer), isKept, `${JSON.stringify(predicted)} ${isKept ? "is" : "is not"} kept`);
  }
});

test("a result that is not kept clears the one that was", t => {
  const { state, clock } = stateWithClock(t);
  for (const [name, replacement] of [["ready", { ready: true, delaySeconds: 0 }],
    ["with no stated wait", { ready: false, delaySeconds: null }]]) {
    const viewer = {};
    const output = {};
    clock.ms = 1_000;
    kept(state, viewer, output);
    const run = state.beginForecast(viewer, output, SEEK_A).run;
    state.finishForecast(viewer, output, run, { marks: { ...MARKS }, predicted: { version: 1, reason: "r", ...replacement } });
    assert.equal(state.viewerCount(), 0, `a result ${name} leaves the viewer with an empty state, which is not held`);
    const next = state.beginForecast(viewer, output, SEEK_A).run;
    assert.equal(state.keptStillTrue(viewer, output, next, { ...MARKS }, 1_100) ?? null, null,
      `a result ${name} clears the kept one`);
    state.endForecast(viewer, output, next);
  }
});

test("a new kept result replaces the old one: its marks, its wait and its age are the new run's", t => {
  const { state, clock } = stateWithClock(t);
  const viewer = {};
  const output = {};
  kept(state, viewer, output, { marks: { ...MARKS, bufferedAheadSeconds: 0 }, predicted: { ...NOT_READY, delaySeconds: 40 } });
  clock.ms = 11_000;
  kept(state, viewer, output, { marks: { ...MARKS, bufferedAheadSeconds: 2 }, predicted: { ...NOT_READY, delaySeconds: 20 } });
  clock.ms = 14_000;
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  assert.equal(state.keptStillTrue(viewer, output, run, { ...MARKS, bufferedAheadSeconds: 0 }, 14_000).ended, "marks",
    "the old marks no longer match");
  const served = state.keptStillTrue(viewer, output, run, { ...MARKS, bufferedAheadSeconds: 2 }, 14_000);
  assert.equal(served.ageMs, 3_000, "the age counts from the run that made the new result");
  assert.equal(served.remainingSeconds, 17);
  assert.equal(served.answer.delaySeconds, 17);
});

// AC-6, AC-7 at the level of the state: what makes a kept result true.
test("a kept result is served while its marks are equal and the stated wait has not passed: the wait that remains is the stated wait less the age", t => {
    const { state, clock } = stateWithClock(t);
    const viewer = {};
    const output = {};
    kept(state, viewer, output);
    clock.ms = 6_000;
    const run = state.beginForecast(viewer, output, SEEK_A).run;
    const served = state.keptStillTrue(viewer, output, run, { ...MARKS, preparedSegments: [0, 1] }, 6_000);
    assert.equal(served.ageMs, 5_000);
    assert.equal(served.remainingSeconds, 35);
    assert.equal(served.answer.ready, false, "a kept result never says ready");
    assert.equal(served.answer.delaySeconds, 35);
    assert.equal(served.answer.reason, "minimum-safe-delay");
    const again = state.keptStillTrue(viewer, output, run, { ...MARKS }, 11_000);
    assert.equal(again.remainingSeconds, 30, "the next request is served from the same run, older");
    assert.equal(NOT_READY.delaySeconds, 40, "what was kept is not rewritten by serving it");
  });

test("a kept result is not served when any mark differs, whichever one", t => {
  const { state } = stateWithClock(t);
  for (const changed of [{ positionSeconds: 4 }, { bufferedAheadSeconds: 1 }, { preparedSegments: [0, 1, 2] },
    { preparedSegments: [0] }, { added: true }]) {
    const viewer = {};
    const output = {};
    kept(state, viewer, output);
    const run = state.beginForecast(viewer, output, SEEK_A).run;
    const verdict = state.keptStillTrue(viewer, output, run, { ...MARKS, ...changed }, 2_000);
    assert.equal(verdict?.answer, undefined, `${JSON.stringify(changed)} ends the kept result`);
    assert.equal(verdict?.ended, "marks");
  }
});

test("the stated wait passes: the kept result is served up to the last moment before beganAt plus the wait and not at it", t => {
    const { state } = stateWithClock(t);
    const viewer = {};
    const output = {};
    kept(state, viewer, output, { predicted: { ...NOT_READY, delaySeconds: 2 } });
    const run = state.beginForecast(viewer, output, SEEK_A).run;
    assert.ok(state.keptStillTrue(viewer, output, run, { ...MARKS }, 2_999).answer, "1999 ms after the begin of a 2 s wait");
    const at = state.keptStillTrue(viewer, output, run, { ...MARKS }, 3_000);
    assert.equal(at.answer, undefined, "2 s after the begin: the forecast says nothing more");
    assert.equal(at.ended, "wait");
    assert.equal(state.keptStillTrue(viewer, output, run, { ...MARKS }, 9_000).ended, "wait");
  });

test("the wait is measured from the begin of the run that made the result, not from its end", t => {
  const { state, clock } = stateWithClock(t);
  const viewer = {};
  const output = {};
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  clock.ms = 1_900; // the run took 0.9 s
  state.finishForecast(viewer, output, run, { marks: { ...MARKS }, predicted: { ...NOT_READY, delaySeconds: 1 } });
  const next = state.beginForecast(viewer, output, SEEK_A).run;
  assert.equal(state.keptStillTrue(viewer, output, next, { ...MARKS }, 2_000).ended, "wait",
    "1 s after the begin the wait has passed, though the run ended 0.1 s ago");
});

// AC-9: actions, lifecycle.
test("a kept result of one action is not served to another: a request for the new action begins a run and the kept result stays until that run finishes", t => {
    const { state } = stateWithClock(t);
    const viewer = {};
    const output = {};
    kept(state, viewer, output, { seekId: SEEK_A });
    const begun = state.beginForecast(viewer, output, SEEK_B);
    assert.ok(begun.run, "a seek begins its own run");
    const verdict = state.keptStillTrue(viewer, output, begun.run, { ...MARKS }, 1_100);
    assert.equal(verdict?.answer, undefined, "the old action's result is not served");
    assert.equal(verdict?.ended, "seek");
    state.finishForecast(viewer, output, begun.run, { marks: { ...MARKS }, predicted: { ...NOT_READY, delaySeconds: 10 } });
    const next = state.beginForecast(viewer, output, SEEK_B).run;
    assert.ok(state.keptStillTrue(viewer, output, next, { ...MARKS }, 1_100).answer,
      "the finished run of the new action replaced it");
    const back = state.beginForecast(viewer, {}, SEEK_A).run;
    assert.equal(state.keptStillTrue(viewer, {}, back, { ...MARKS }, 1_100) ?? null, null, "another output keeps nothing of it");
  });

test("a viewer with no seek (action null) has a run and a kept result of its own", t => {
  const { state } = stateWithClock(t);
  const viewer = {};
  const output = {};
  kept(state, viewer, output, { seekId: null });
  assert.ok(state.beginForecast(viewer, output, null).run);
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  assert.equal(state.keptStillTrue(viewer, output, run, { ...MARKS }, 1_100)?.answer, undefined,
    "a seek is not no action");
});

test("the state ends with its viewer, its output and the viewer's output: the run and the kept result go, the others stay", t => {
    const { state } = stateWithClock(t);
    for (const mode of ["a run", "a kept result"]) {
      const [alice, bob] = [{}, {}];
      const [picture, soundtrack] = [{}, {}];
      const make = (viewer, output) => mode === "a run" ? state.beginForecast(viewer, output, SEEK_A) : kept(state, viewer, output);
      /** Whether the viewer's output holds it now; the probe's own run ends at once. */
      const holds = (viewer, output) => {
        const begun = state.beginForecast(viewer, output, SEEK_A);
        if (mode === "a run") {
          if (begun.run) state.endForecast(viewer, output, begun.run);
          return Boolean(begun.running);
        }
        const served = Boolean(state.keptStillTrue(viewer, output, begun.run, { ...MARKS }, 1_100)?.answer);
        state.endForecast(viewer, output, begun.run);
        return served;
      };
      const build = () => {
        for (const viewer of [alice, bob]) for (const output of [picture, soundtrack]) make(viewer, output);
      };
      build();
      assert.deepEqual([holds(alice, picture), holds(alice, soundtrack), holds(bob, picture), holds(bob, soundtrack)],
        [true, true, true, true], `${mode} is held for each viewer and output`);
      state.forgetViewerOutput(alice, picture);
      assert.deepEqual([holds(alice, picture), holds(alice, soundtrack), holds(bob, picture), holds(bob, soundtrack)],
        [false, true, true, true], `forgetViewerOutput drops ${mode} of that viewer's output only`);
      build();
      state.forgetOutput(picture);
      assert.deepEqual([holds(alice, picture), holds(alice, soundtrack), holds(bob, picture), holds(bob, soundtrack)],
        [false, true, false, true], `forgetOutput drops ${mode} of that output for every viewer`);
      build();
      state.forgetViewer(alice);
      assert.deepEqual([holds(alice, picture), holds(alice, soundtrack), holds(bob, picture), holds(bob, soundtrack)],
        [false, false, true, true], `forgetViewer drops ${mode} of that viewer on every output`);
    }
  });

test("a viewer's departure while a run waits and a result is kept leaves no viewer; a late end creates nothing", t => {
  const { state } = stateWithClock(t);
  const viewer = {};
  const output = {};
  kept(state, viewer, output);
  const run = state.beginForecast(viewer, output, SEEK_A).run;
  assert.equal(state.viewerCount(), 1);
  state.forgetViewer(viewer);
  assert.equal(state.viewerCount(), 0);
  assert.equal(state.finishForecast(viewer, output, run, { marks: { ...MARKS }, predicted: { ...NOT_READY } }), null);
  assert.equal(state.viewerCount(), 0);
});

test("a viewer that has only a run or a kept result is counted, and counted once", t => {
  const { state } = stateWithClock(t);
  const viewer = {};
  state.beginForecast(viewer, {}, SEEK_A);
  state.beginForecast(viewer, {}, SEEK_A);
  kept(state, viewer, {});
  assert.equal(state.viewerCount(), 1);
  state.forgetViewer(viewer);
  assert.equal(state.viewerCount(), 0);
});

// AC-5: the pure rule.
test("keepable: ready false and a positive finite delaySeconds", async () => {
  const module = await import("../../services/viewer/stored-forecast.js").catch(error => assert.fail(
    `services/viewer/stored-forecast.js does not exist, so no rule says which result is kept: ${error.code ?? error.message}`));
  assert.equal(typeof module.keepable, "function", "stored-forecast.js has no keepable(predicted)");
  assert.equal(module.keepable({ ready: false, delaySeconds: 40 }), true);
  assert.equal(module.keepable({ ready: false, delaySeconds: 1e-9 }), true);
  for (const predicted of [{ ready: true, delaySeconds: 40 }, { ready: false, delaySeconds: null }, { ready: false, delaySeconds: 0 },
    { ready: false, delaySeconds: -1 }, { ready: false, delaySeconds: Number.NaN }, { ready: false, delaySeconds: Number.POSITIVE_INFINITY },
    { ready: false }, {}, null, undefined]) {
    assert.equal(module.keepable(predicted), false, JSON.stringify(predicted));
  }
});

// AC-7: the leaves of the input.
/** The input of `predict` as `ViewerRequests` builds it, with every kind of leaf it carries; built anew on each call. */
function forecastInput() {
  return {
    now: 1_800_000_000_000,
    positionSeconds: 12,
    durationSeconds: 5_400,
    bufferedAheadSeconds: 8,
    bufferLimitSeconds: 30,
    reserveSeconds: 4,
    lookaheadSeconds: 120,
    sourceStorageBytes: 9_000_000_000,
    requiredAudio: true,
    requestDemand: {
      capture: { owner: "browser", validity: "valid", actionId: "aaaa", seekId: SEEK_A,
        startedAt: 1_000.5, completedAt: 1_000.9 },
      report: { available: true, snapshotAt: 1_000.9, forwardLimitSeconds: 30,
        streams: { video: { state: "FRAG_LOADING", sn: 2, releasedAgeMs: 400 }, audio: null },
        open: [{ id: "GET /transcode/aaaa/segment-00002.mp4 #1", path: "/transcode/aaaa/segment-00002.mp4", method: "GET", link: "media",
          attempt: 1, releasedAgeMs: 400, receivedBytes: 1_000 }],
        closed: [{ id: "GET /transcode/aaaa/segment-00001.mp4 #1", path: "/transcode/aaaa/segment-00001.mp4", method: "GET", link: "media",
          attempt: 1, releasedAgeMs: 900, receivedBytes: 2_000, outcome: "completed", closedAgeMs: 300 }],
        cut: { open: 0, closed: 0 } },
      receivedAtAgeMs: 130,
      outputs: [{ sessionId: "aaaa", audioTrackIndex: null, segmentFormat: "fmp4",
        initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 }, playlistBytes: null }]
    },
    sources: [{
      id: "torrent:abc:0", serviceKey: "torrent:abc", complete: false, residence: [{ start: 0, end: 1_000, location: "memory" }],
      fileOffset: 0, fileLength: 50_000_000, bytesPerMediaSecond: 9_259, pieceLength: 1_048_576,
      downloadRateReadings: { count: 3, lastValue: 1_100_000, timeWeightedValue: 1_000_000, spanSeconds: 20 },
      tailRateReadings: { count: 5, lastValue: 900_000, timeWeightedValue: 950_000, spanSeconds: 60 },
      downloadRateSummaries: { free: { count: 2, lastValue: 10 }, delivered: { count: 2, lastValue: 20 } },
      downloadForecast: { ranges: [{ start: 0, end: 1_048_576, availableAt: 1_800_000_004_000 },
        { start: 1_048_576, end: 2_097_152, availableAt: 1_800_000_009_000 }, { start: 2_097_152, end: 3_145_728, availableAt: null }] }
    }],
    tracks: [{
      id: "video", sourceIds: ["torrent:abc:0"], clockOffsetSeconds: 0, clientRanges: [{ start: 12, end: 20 }],
      // The browser services of the track, as `ViewerRequests` builds them: one kind per name, and the report's own times.
      appendService: { media: { bytes: 500, operations: 2, elapsedMs: 40,
        samples: [{ bytes: 250, elapsedMs: 20, ageMs: 900, fragmentId: "f1", fragmentSequence: 3, partIndex: null, executeMs: 4 }] },
      epoch: "page", snapshotAt: 1_900, receivedAt: 1_800_000_000_000 },
      fragmentService: { media: { bytes: 500, operations: 2, elapsedMs: 40,
        samples: [{ bytes: 250, elapsedMs: 20, ageMs: 910, fragmentId: "f1", fragmentSequence: 3, partIndex: null, parseElapsedMs: 5,
          bufferingElapsedMs: 6, bufferingAgeMs: 800, eventAgesMs: { loadStart: 990, loadEnd: 950, parseStart: 940, parseEnd: 920, bufferingEnd: 800 } }] },
      epoch: "page", snapshotAt: 1_900, receivedAt: 1_800_000_000_000 },
      // The page's whole append report: per buffer and kind.
      browserAppends: { video: { media: { bytes: 500, operations: 2, elapsedMs: 40,
        samples: [{ bytes: 250, elapsedMs: 20, ageMs: 900, fragmentId: "f1" }] } } },
      processedSeconds: 30,
      processingRanges: [{ start: 12, end: 30 }],
      runs: [{ id: "run-1", from: 3, to: 9, state: "PRODUCING", openingRemainingSeconds: 0 }],
      claimOf: () => ({ bytes: 1 }),
      bitsPerMediaSecond: 4_000_000,
      durationSeconds: 5_400, segmentCount: 1_350,
      readings: [{ at: 1_799_999_999_000, value: 2.1 }, { at: 1_800_000_000_000, value: 2.2 }],
      readingScope: { outputs: ["a"] },
      processor: { costSecondsPerSecond: 0.5 },
      segments: [{ index: 3, startSeconds: 12, endSeconds: 16, sourceInputs: [{ sourceId: "torrent:abc:0", ranges: [{ start: 0, end: 100 }] }] }],
      tailSegments: [],
      readySegmentIndices: [0, 1, 2],
      segmentSizesBytes: new Map([[0, 100], [1, 110], [2, 120]])
    }],
    resources: { processor: null, memory: { ledger: { held: 0 }, admit: () => true, release: () => {} } },
    linkReadings: { count: 4, lastValue: 90_000_000, timeWeightedValue: 85_000_000, spanSeconds: 30 }
  };
}

/**
 * Whether a change of this leaf is noise by the specification's read rule: `predict` does not read it, or it is a clock age of an
 * event the marks identify, or a progress or rate the forecast extrapolates, or the room, a bound the kept result compares with its
 * stock (`stillTrue`'s own test, below). The pieces the encoder has made are an append-only
 * mark and are compared by `forecastMarks`/`stillTrue` in their own test, so a change of one leaf of them is still a change.
 */
function isNoise(path, before, after) {
  const at = path.join(".");
  return at === "now" || at === "sourceStorageBytes" || at === "requestDemand.receivedAtAgeMs" || at === "requestDemand.report.cut.closed" || path[0] === "linkReadings" || at === "bufferLimitSeconds" ||
    /^requestDemand\.capture\.(startedAt|completedAt)$/.test(at) || at === "requestDemand.report.snapshotAt" ||
    /^requestDemand\.report\.(open|closed)\.\d+\.attempt$/.test(at) || /^requestDemand\.report\.closed\.\d+\.(link|releasedAgeMs|closedAgeMs)$/.test(at) ||
    /^requestDemand\.report\.open\.\d+\.(releasedAgeMs|receivedBytes)$/.test(at) ||
    /^requestDemand\.report\.streams\.(video|audio)\.releasedAgeMs$/.test(at) ||
    /^sources\.\d+\.(downloadRateReadings|tailRateReadings|downloadRateSummaries)(\.|$)/.test(at) ||
    // The arrival time of a piece is noise; whether it has one is a mark.
    (/^sources\.\d+\.downloadForecast\.ranges\.\d+\.availableAt$/.test(at) && typeof before === "number" && typeof after === "number") ||
    /^tracks\.\d+\.readings(\.|$)/.test(at) || /^tracks\.\d+\.processedSeconds$/.test(at) ||
    /^tracks\.\d+\.processingRanges\.\d+\.end$/.test(at) ||
    /^tracks\.\d+\.(appendService|fragmentService)\.(snapshotAt|receivedAt)$/.test(at) ||
    /^tracks\.\d+\.(appendService|fragmentService)\.\w+\.samples\.\d+\.(ageMs|bufferingAgeMs|eventAgesMs\..*)$/.test(at) ||
    /^tracks\.\d+\.browserAppends\.\w+\.\w+\.samples\.\d+\.ageMs$/.test(at);
}

function* leavesOf(value, path = []) {
  if (value instanceof Map) {
    for (const [key, inner] of value) yield* leavesOf(inner, [...path, `map:${key}`]);
  } else if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) yield* leavesOf(value[index], [...path, index]);
  } else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) yield* leavesOf(inner, [...path, key]);
  } else if (typeof value !== "function") {
    yield { path, value };
  }
}

/** Another input, equal to `input` but for the one leaf at `path`. */
function changedAt(build, path, value) {
  const input = build();
  let holder = input;
  for (const step of path.slice(0, -1)) holder = holder[step];
  const last = path.at(-1);
  const next = typeof value === "number" ? value + 1_000 : typeof value === "boolean" ? !value : typeof value === "string" ? `${value}-changed` : 1_000;
  if (holder instanceof Map) holder.set(Number(String(last).slice(4)), next);
  else holder[last] = next;
  return { input, next };
}

async function stored() {
  const module = await import("../../services/viewer/stored-forecast.js").catch(error => assert.fail(
    `services/viewer/stored-forecast.js does not exist, so nothing says which facts a kept result is true of: ${error.code ?? error.message}`));
  assert.equal(typeof module.forecastMarks, "function", "stored-forecast.js has no forecastMarks(input)");
  return module;
}

test("the marks of two inputs built the same way are equal, though their functions and objects are new", async () => {
  const { forecastMarks } = await stored();
  assert.ok(isDeepStrictEqual(forecastMarks(forecastInput()), forecastMarks(forecastInput())),
    "marks are comparable by value: a closure or an object made anew for each request is not a change");
  const marks = forecastMarks(forecastInput());
  assert.ok(Object.keys(marks).length > 0, "the marks of an input are not empty");
});

test("every leaf of the input is a mark, except the noise of the read rule: a change of any other leaf changes the marks", async () => {
    const { forecastMarks } = await stored();
    const base = forecastMarks(forecastInput());
    const missing = [];
    const extra = [];
    let walked = 0;
    for (const { path, value } of leavesOf(forecastInput())) {
      walked += 1;
      const { input, next } = changedAt(forecastInput, path, value);
      const differs = !isDeepStrictEqual(base, forecastMarks(input));
      const noise = isNoise(path, value, next);
      if (noise && differs) extra.push(path.join("."));
      if (!noise && !differs) missing.push(path.join("."));
    }
    assert.ok(walked > 100, `the walk reached ${walked} leaves of the input`);
    assert.deepEqual(missing, [], "leaves that decide the answer and are not compared");
    assert.deepEqual(extra, [], "noise leaves that are compared: a kept result would end on every request");
  });

// The proxy's answer to the viewer's latest seek is an event the seek's id identifies, and its age grows with the clock; what the
// page stopped a stream for is a fact of the viewing (torrent-tv/meta#239).
const seekingInput = (seekAnsweredAgeMs, stoppedFor) => {
  const input = forecastInput();
  input.requestDemand.seekAnsweredAgeMs = seekAnsweredAgeMs;
  input.requestDemand.report.streams.video = { state: "STOPPED", sn: null, releasedAgeMs: null, stoppedFor };
  return input;
};

test("the age of the proxy's seek answer is noise: it grows with the clock and ends no kept result", async () => {
  const { forecastMarks } = await stored();
  assert.ok(isDeepStrictEqual(forecastMarks(seekingInput(200, "seek-restatement")), forecastMarks(seekingInput(5_200, "seek-restatement"))),
    "a seek answered 5 s earlier is the same seek");
});

test("what the page stopped a stream for is a mark: a stream that stops for another reason ends a kept result", async () => {
  const { forecastMarks } = await stored();
  assert.ok(!isDeepStrictEqual(forecastMarks(seekingInput(200, "seek-restatement")), forecastMarks(seekingInput(200, undefined))));
});

test("a piece that gains or loses its arrival time is a mark; a piece whose arrival time moves is not", async () => {
  const { forecastMarks } = await stored();
  const base = forecastMarks(forecastInput());
  const moved = forecastInput();
  moved.sources[0].downloadForecast.ranges[0].availableAt += 700;
  moved.sources[0].downloadForecast.ranges[1].availableAt -= 700;
  assert.ok(isDeepStrictEqual(base, forecastMarks(moved)), "an arrival time that moves is noise");
  const gained = forecastInput();
  gained.sources[0].downloadForecast.ranges[2].availableAt = 1_800_000_020_000;
  assert.ok(!isDeepStrictEqual(base, forecastMarks(gained)), "a piece that had no arrival time has one");
  const lost = forecastInput();
  lost.sources[0].downloadForecast.ranges[0].availableAt = null;
  assert.ok(!isDeepStrictEqual(base, forecastMarks(lost)), "a piece that had an arrival time has none");
});

test("a piece, a segment or a run that appears or goes is a mark", async () => {
  const { forecastMarks } = await stored();
  const base = forecastMarks(forecastInput());
  const changes = [
    input => input.sources[0].downloadForecast.ranges.pop(),
    input => input.tracks[0].readySegmentIndices.pop(),
    input => input.tracks[0].runs.pop(),
    input => input.tracks[0].runs.push({ id: "run-2", from: 10, to: 12, state: "STARTING" }),
    input => input.tracks[0].processingRanges.push({ start: 40, end: 41 }),
    input => input.sources.push({ ...input.sources[0], id: "torrent:abc:1" }),
    input => input.tracks.push({ ...input.tracks[0], id: "audio" }),
    input => input.requestDemand.report.open.pop(),
    input => input.requestDemand.outputs.pop()
  ];
  for (const [index, change] of changes.entries()) {
    const input = forecastInput();
    change(input);
    assert.ok(!isDeepStrictEqual(base, forecastMarks(input)), `change ${index + 1} of the input's structure is a mark`);
  }
});

/** Whether a result kept with the marks of `kept` is still true for the input `now`, one second into a wait of 100 s. */
async function stillTrueFor(kept, now) {
  const { forecastMarks, stillTrue } = await stored();
  return stillTrue({ beganAt: 0, marks: forecastMarks(kept), predicted: { delaySeconds: 100 } }, forecastMarks(now), 1_000);
}

/** An input whose track has made exactly the pieces of `sizes`, piece index to bytes. */
function madeInput(sizes) {
  const input = forecastInput();
  input.tracks[0].readySegmentIndices = [...sizes.keys()];
  input.tracks[0].segmentSizesBytes = new Map(sizes);
  return input;
}

test("the pieces the encoder has made are an append-only mark: a piece added is not a change, a piece lost or resized or added below the highest kept is", async () => {
  const kept = [[0, 100], [1, 110], [2, 120], [3, 130]];
  const verdict = async next => stillTrueFor(madeInput(new Map(kept)), madeInput(new Map(next)));
  assert.equal((await verdict(kept)).ok, true, "the same pieces");
  assert.equal((await verdict([...kept, [4, 140]])).ok, true, "piece 5 is made");
  assert.equal((await verdict([...kept, [4, 140], [5, 150]])).ok, true, "and piece 6");
  const lost = await verdict(kept.slice(0, 3));
  assert.equal(lost.ok, false, "a piece is lost");
  assert.equal(lost.cause, "marks");
  assert.equal(lost.mark, "tracks[].made.ready");
  const resized = await verdict(kept.map(([index, bytes]) => [index, index === 3 ? bytes + 1 : bytes]));
  assert.equal(resized.ok, false, "a piece has another size");
  assert.equal(resized.mark, "tracks[].made.sizes", "the sizes of the made pieces are named, the ready list being the same");
  assert.equal((await verdict(kept.filter(([index]) => index !== 1))).ok, false, "a piece in the middle is lost");
  const gap = await stillTrueFor(madeInput(new Map(kept.slice(1))), madeInput(new Map(kept)));
  assert.equal(gap.ok, false, "piece 1 appears below the highest kept one (piece 4)");
});

test("the pieces made grow in another track or beside another change: the other change still ends the result", async () => {
  const base = madeInput(new Map([[0, 100], [1, 110]]));
  const grown = madeInput(new Map([[0, 100], [1, 110], [2, 120]]));
  grown.positionSeconds = 13;
  assert.equal((await stillTrueFor(base, grown)).ok, false, "the position moved");
  assert.equal((await stillTrueFor(base, grown)).mark, "positionSeconds");
});

test("a leaf that no list names is a mark: a field the input gains later ends the kept result", async () => {
  const { forecastMarks } = await stored();
  const base = forecastMarks(forecastInput());
  const gained = forecastInput();
  gained.someFutureFact = 1;
  gained.tracks[0].anotherFutureFact = { nested: "a" };
  gained.sources[0].yetAnotherFutureFact = false;
  assert.ok(!isDeepStrictEqual(base, forecastMarks(gained)));
  const topLevel = forecastInput();
  topLevel.someFutureFact = 1;
  assert.ok(!isDeepStrictEqual(base, forecastMarks(topLevel)), "a new leaf of the input itself");
  const inTrack = forecastInput();
  inTrack.tracks[0].anotherFutureFact = { nested: "a" };
  assert.ok(!isDeepStrictEqual(base, forecastMarks(inTrack)), "a new leaf of a track");
  const inSource = forecastInput();
  inSource.sources[0].yetAnotherFutureFact = false;
  assert.ok(!isDeepStrictEqual(base, forecastMarks(inSource)), "a new leaf of a source");
});

/** The name of the first mark of `now` that differs from the kept one, one change at a time. */
const MARK_NAMES = [
  ["the position", "positionSeconds", input => { input.positionSeconds += 1; }],
  ["the buffered seconds", "bufferedAheadSeconds", input => { input.bufferedAheadSeconds += 1; }],
  ["the position and the buffer together: the first in the input's order", "positionSeconds",
    input => { input.bufferedAheadSeconds += 1; input.positionSeconds += 1; }],
  ["an open request that comes", "requestDemand.report.open[]", input => { input.requestDemand.report.open.push({
    ...input.requestDemand.report.open[0], id: "GET /transcode/aaaa/segment-00003.mp4 #1", path: "/transcode/aaaa/segment-00003.mp4" }); }],
  ["an open request that goes", "requestDemand.report.open[]", input => { input.requestDemand.report.open.pop(); }],
  ["a closed request that comes", "requestDemand.report.closed[]", input => { input.requestDemand.report.closed.push(
    { ...input.requestDemand.report.closed[0], id: "GET /transcode/aaaa/segment-00005.mp4 #1" }); }],
  ["a closed request replaced by another", "requestDemand.report.closed[].id", input => { input.requestDemand.report.closed[0].id += "x"; }],
  ["an open request's route", "requestDemand.report.open[].path", input => { input.requestDemand.report.open[0].path += "x"; }],
  ["a stream's state", "requestDemand.report.streams.video.state", input => { input.requestDemand.report.streams.video.state = "FRAG_LOADED"; }],
  ["a stream's fragment", "requestDemand.report.streams.video.sn", input => { input.requestDemand.report.streams.video.sn += 1; }],
  ["the page's cut of its open list", "requestDemand.report.cut.open", input => { input.requestDemand.report.cut.open = 1; }],
  ["the epoch of the capture", "requestDemand.capture.epoch", input => { input.requestDemand.capture.epoch = "another"; }],
  ["a made piece lost", "tracks[].made.ready", input => { input.tracks[0].readySegmentIndices.pop(); }],
  ["a made piece resized", "tracks[].made.sizes", input => { input.tracks[0].segmentSizesBytes.set(2, 121); }],
  ["a track that comes", "tracks[]", input => { input.tracks.push({ ...input.tracks[0], id: "audio" }); }],
  ["a run that goes", "tracks[].runs[]", input => { input.tracks[0].runs.pop(); }],
  ["a run's state", "tracks[].runs[].state", input => { input.tracks[0].runs[0].state = "STARTING"; }],
  ["a source piece that goes", "sources[].downloadForecast.ranges[]", input => { input.sources[0].downloadForecast.ranges.pop(); }],
  ["a source piece that loses its arrival time", "sources[].downloadForecast.ranges[].availableAt",
    input => { input.sources[0].downloadForecast.ranges[0].availableAt = null; }],
  ["a source that comes", "sources[]", input => { input.sources.push({ ...input.sources[0], id: "torrent:abc:1" }); }],
  ["a source's completeness", "sources[].complete", input => { input.sources[0].complete = true; }]
];

for (const [name, mark, change] of MARK_NAMES) {
  test(`${name} ends the kept result and is named ${mark}`, async () => {
    const { forecastMarks, stillTrue } = await stored();
    const input = forecastInput();
    change(input);
    const verdict = stillTrue({ beganAt: 0, marks: forecastMarks(forecastInput()), predicted: { delaySeconds: 100 } }, forecastMarks(input), 1_000);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.cause, "marks");
    assert.equal(verdict.mark, mark);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The room is a bound, not a mark: a kept result is true of the stock its run found while the room holds it.
// ---------------------------------------------------------------------------------------------------------------

/** A distinctive stock of a run, in bytes. */
const STOCK = 7_654_321_987;

/** A request's verdict on the kept result of the viewer's output, at `nowMs`, with `room`; the request's own run ends at once. */
function asked(state, viewer, output, { room, marks = MARKS, nowMs = 1_100 }) {
  const { run } = state.beginForecast(viewer, output, SEEK_A);
  assert.ok(run, "the request begins a run");
  const verdict = state.keptStillTrue(viewer, output, run, { ...marks }, nowMs, room);
  state.endForecast(viewer, output, run);
  return verdict;
}

/** The kept result of a run that found `stockBytes`, in a state of its own. */
function keptWithStock(t, stockBytes) {
  const { state } = stateWithClock(t);
  const viewer = {};
  const output = {};
  kept(state, viewer, output, { stockBytes });
  return { state, viewer, output };
}

const ENDED_BY_ROOM = { ended: "marks", mark: "sourceStorageBytes" };
const endedBy = verdict => ({ ended: verdict?.ended, mark: verdict?.mark });

test("stockFitsRoom is false exactly when the stock is a finite number, the room read as the forecast reads it is a finite number not below 0, and the stock is above it", () => {
  assert.equal(typeof readiness.stockFitsRoom, "function", "playback-readiness.js exports no stockFitsRoom: the forecast and the kept check have no one comparison");
  const { stockFitsRoom } = readiness;
  assert.equal(stockFitsRoom(STOCK, STOCK), true, "a stock equal to the room fits");
  assert.equal(stockFitsRoom(STOCK, STOCK - 1), false, "one byte more than the room does not");
  assert.equal(stockFitsRoom(STOCK, STOCK + 1), true, "one byte less than the room fits");
  assert.equal(stockFitsRoom(STOCK, 0), false, "a room of 0 holds no stock");
  assert.equal(stockFitsRoom(STOCK, null), false, "a null room reads as 0, as the forecast reads it");
  assert.equal(stockFitsRoom(0, null), true, "a stock of 0 fits a room that reads as 0");
  assert.equal(stockFitsRoom(0, 0), true);
  assert.equal(stockFitsRoom(STOCK, undefined), true, "a room that is undefined reads as NaN: unknown, it fits");
  assert.equal(stockFitsRoom(STOCK, Number.NaN), true, "a room that is NaN fits");
  assert.equal(stockFitsRoom(STOCK, Number.POSITIVE_INFINITY), true, "a room that is not finite fits");
  assert.equal(stockFitsRoom(STOCK, -1), true, "a room below 0 is no room the forecast refuses on");
  assert.equal(stockFitsRoom(STOCK, "not a number"), true, "a room that reads as NaN fits");
  assert.equal(stockFitsRoom(10, "5"), false, "the room is read as Number(room): a text of digits is its number");
  assert.equal(stockFitsRoom(10, "10"), true);
  for (const stock of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, "10"]) {
    for (const room of [0, 1, null, undefined, 10 ** 12]) {
      assert.equal(stockFitsRoom(stock, room), true, `a stock of ${String(stock)} is no stock: it fits a room of ${String(room)}`);
    }
  }
});

test("a room that holds the stock does not end the kept result, larger or smaller than at the run: it serves; one byte below the stock ends it", t => {
  const { state, viewer, output } = keptWithStock(t, STOCK);
  for (const room of [10 * STOCK, STOCK + 1_000, 2 * STOCK, STOCK + 1, 10 ** 12]) {
    const verdict = asked(state, viewer, output, { room });
    assert.equal(verdict?.answer?.ready, false, `a room of ${room} holds the stock: the kept result serves`);
  }
  assert.deepEqual(endedBy(asked(state, viewer, output, { room: STOCK - 1 })), ENDED_BY_ROOM, "a room one byte below the stock ends it");
});

test("a room exactly equal to the stored stock serves, one byte below it ends the result", t => {
  const { state, viewer, output } = keptWithStock(t, STOCK);
  assert.equal(asked(state, viewer, output, { room: STOCK })?.answer?.ready, false, "the room is the stock: it serves");
  const below = asked(state, viewer, output, { room: STOCK - 1 });
  assert.equal(below?.answer, undefined, "the room is below the stock: nothing is served");
  assert.deepEqual(endedBy(below), ENDED_BY_ROOM);
  assert.equal(below.served, 1, "the ended result says how many requests it answered");
});

test("the room is read as the forecast reads it: 0 and null end a result with a stock, a room that is unknown or negative does not", t => {
  for (const [room, ends] of [[0, true], [null, true], [undefined, false], [Number.NaN, false], [-1, false], [Number.POSITIVE_INFINITY, false]]) {
    const { state, viewer, output } = keptWithStock(t, STOCK);
    const verdict = asked(state, viewer, output, { room });
    assert.equal(Boolean(verdict?.ended), ends, `a room of ${String(room)} ${ends ? "ends" : "does not end"} the result`);
    if (ends) assert.deepEqual(endedBy(verdict), ENDED_BY_ROOM);
  }
  const { state, viewer, output } = keptWithStock(t, 0);
  assert.equal(asked(state, viewer, output, { room: null })?.answer?.ready, false, "a stock of 0 fits a room that reads as 0");
});

test("a result stored with no stock has no room condition, which the same result with a stock has: any room serves it, null included", t => {
  for (const stockBytes of [null, undefined, Number.NaN]) {
    for (const room of [0, 1, null, undefined, STOCK, 10 ** 12]) {
      const none = keptWithStock(t, stockBytes);
      assert.equal(asked(none.state, none.viewer, none.output, { room })?.answer?.ready, false,
        `a stock of ${String(stockBytes)} and a room of ${String(room)}: served`);
    }
  }
  for (const room of [0, 1, null]) {
    const stocked = keptWithStock(t, STOCK);
    assert.equal(asked(stocked.state, stocked.viewer, stocked.output, { room })?.answer, undefined,
      `with a stock of ${STOCK} a room of ${String(room)} ends it`);
  }
});

test("a request that states no room (the replay of logged answers) finds no room condition", t => {
  const { state, viewer, output } = keptWithStock(t, STOCK);
  const { run } = state.beginForecast(viewer, output, SEEK_A);
  assert.equal(state.keptStillTrue(viewer, output, run, { ...MARKS }, 1_100)?.answer?.ready, false);
});

test("the verdict is the marks first, the room second, the stated wait last", t => {
  const withMark = { ...MARKS, bufferedAheadSeconds: 1 };
  const room = STOCK - 1;
  const both = keptWithStock(t, STOCK);
  assert.deepEqual(endedBy(asked(both.state, both.viewer, both.output, { room, marks: withMark })),
    { ended: "marks", mark: "bufferedAheadSeconds" }, "a mark and the room together: the mark is named");
  const alone = keptWithStock(t, STOCK);
  assert.deepEqual(endedBy(asked(alone.state, alone.viewer, alone.output, { room })), ENDED_BY_ROOM, "the room alone: sourceStorageBytes");
  const late = keptWithStock(t, STOCK);
  assert.deepEqual(endedBy(asked(late.state, late.viewer, late.output, { room, nowMs: 41_000 })), ENDED_BY_ROOM,
    "the room and the stated wait together: the room is named, not the wait");
  const waited = keptWithStock(t, STOCK);
  assert.equal(asked(waited.state, waited.viewer, waited.output, { room: STOCK, nowMs: 41_000 })?.ended, "wait",
    "the wait alone, with a room that holds the stock: the wait");
});

test("the ended verdict of the room carries a name and no figure of the room or the stock", t => {
  const { state, viewer, output } = keptWithStock(t, STOCK);
  const verdict = asked(state, viewer, output, { room: 123_456_789 });
  assert.deepEqual(endedBy(verdict), ENDED_BY_ROOM);
  assert.deepEqual(Object.keys(verdict).sort(), ["ended", "lifeMs", "mark", "said", "served"]);
  assert.equal(/7654321987|123456789/.test(JSON.stringify(verdict)), false, "no figure in the verdict");
});

test("stillTrue is the marks, then the room through the stored stock, then the wait; the verdict of the room is a name", async () => {
  const { forecastMarks, stillTrue } = await stored();
  const marks = forecastMarks(forecastInput());
  const record = { beganAt: 0, marks, predicted: { delaySeconds: 100 }, stockBytes: STOCK };
  const changed = forecastMarks({ ...forecastInput(), positionSeconds: 99 });
  assert.deepEqual(stillTrue(record, marks, 1_000, STOCK), { ok: true, remainingSeconds: 99, ageMs: 1_000 }, "a room that holds the stock: true, no figure");
  assert.deepEqual(stillTrue(record, marks, 1_000, STOCK - 1), { ok: false, cause: "marks", mark: "sourceStorageBytes" });
  assert.deepEqual(stillTrue(record, changed, 1_000, STOCK - 1), { ok: false, cause: "marks", mark: "positionSeconds" }, "a mark and the room: the mark");
  assert.deepEqual(stillTrue(record, marks, 100_000, STOCK - 1), { ok: false, cause: "marks", mark: "sourceStorageBytes" }, "the room and the wait: the room");
  assert.deepEqual(stillTrue(record, marks, 100_000, STOCK), { ok: false, cause: "wait" }, "the wait alone");
  assert.equal(stillTrue({ ...record, stockBytes: null }, marks, 1_000, 0).ok, true, "no stock: no room condition");
});

test("the stock the run found is held beside the result and is in no answer the kept result gives", t => {
  const { state, viewer, output } = keptWithStock(t, STOCK);
  assert.deepEqual(endedBy(asked(state, viewer, output, { room: STOCK - 1 })), ENDED_BY_ROOM, "the stock is held: a room below it ends the result");
  const again = keptWithStock(t, STOCK);
  const served = asked(again.state, again.viewer, again.output, { room: STOCK });
  assert.deepEqual(Object.keys(served.answer).sort(), [...Object.keys(NOT_READY), "stored"].sort(), "the answer is the result, its wait and its age");
  assert.equal(JSON.stringify(served).includes(String(STOCK)), false, "no figure of the stock in what the state gives back");
  for (const key of ["stockBytes", "cushionBytes", "storageBytes", "sourceStorageBytes", "tail"]) {
    assert.equal(Object.hasOwn(served.answer, key), false, `the answer has no ${key}`);
  }
});

test("servedFrom is the stored result, its wait and its age, and nothing of the stock (holds today)", async () => {
  const { servedFrom } = await import("../../services/viewer/stored-forecast.js");
  const record = { predicted: { ...NOT_READY }, stockBytes: STOCK };
  const answer = servedFrom(record, 35, 5_000);
  assert.deepEqual(answer, { ...NOT_READY, delaySeconds: 35, stored: { ageMs: 5_000 } });
  assert.equal(Object.hasOwn(answer, "stockBytes"), false);
});

test("the raw room is no mark: inputs that differ only by their room have equal marks, and the marks have no room", async () => {
  const { forecastMarks } = await stored();
  const base = forecastMarks(forecastInput());
  assert.equal(Object.hasOwn(base, "sourceStorageBytes"), false, "the room is not among the marks");
  for (const room of [0, 1, null, undefined, 1_000, 10 ** 12]) {
    assert.ok(isDeepStrictEqual(base, forecastMarks({ ...forecastInput(), sourceStorageBytes: room })), `a room of ${String(room)} changes no mark`);
  }
});
