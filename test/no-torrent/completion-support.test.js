/**
 * @file The completion support of the first required fragments (torrent-tv/meta#263): the joint windows the page's
 * reports cut in the histories of the proxy and the page, one forecast run per window, the point and the uncertainty
 * from the support alone, and a service without a joint observation named with no number. The forecast is the real
 * one unless a check states a stand-in; the values are design section 9's. Plain values; nothing here reaches a
 * torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
// A turn of the event loop, the one the proxy takes before each scenario (`wire-outputs.js`).
import { setImmediate as yieldTurn } from "node:timers/promises";
import { forecastRate, predictPlaybackReadiness, rateSummaryOf, RateTrend,
  SessionRate } from "../../services/viewer/playback-readiness.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { CUTS, EPOCH, NEWER, OLDER, encoderReading, linkReading, pageSample, pictureBeingParsed,
  workedExample } from "./support/completion-scene.js";
import { copiedAdmissionOver } from "./support/copy-layout.js";
import { ledgerOf, realMemory } from "./support/memory-facts.js";

/** The module under test, loaded when a test runs so that one missing file fails each test on its own. */
const completion = () => import("../../services/viewer/completion-support.js");

const EVENT = "first-required-fragments-processed";
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ""} ${actual} against ${expected}`);
const byStart = windows => [...windows].sort((left, right) => left.sentFrom - right.sentFrom);
const spans = windows => byStart(windows).map(({ sentFrom, sentTo }) => [sentFrom, sentTo]);
const byCompletion = support => [...support].sort((left, right) => left.completionSeconds - right.completionSeconds);
const windowOf = (from, to) => ({ clockEpoch: EPOCH, sentFrom: from, sentTo: to });

/** The support of an example, asked as the proxy asks it: the fresh forecast first, then the support. */
async function ask({ input, observations }, { predict = predictPlaybackReadiness, turn = yieldTurn } = {}) {
  const { completionSupportOf } = await completion();
  const predicted = predictPlaybackReadiness(input);
  return completionSupportOf({ input, predicted, observations, predict, turn });
}

/** No point, no support, the services named. */
function assertUnsupported(answer, unsupported) {
  assert.equal(answer.event, EVENT);
  assert.equal(answer.pointSeconds, null);
  assert.equal(answer.immediateProbability, null);
  assert.equal(answer.uncertainty, null);
  assert.equal(answer.supportCount, 0);
  assert.deepEqual(answer.support, []);
  assert.deepEqual(answer.unsupported, unsupported);
}

/** The real forecast, keeping each input it was asked. */
function spy() {
  const inputs = [];
  const predict = input => {
    inputs.push(input);
    return predictPlaybackReadiness(input);
  };
  return { inputs, predict };
}

// ---------------------------------------------------------------------------------------------------------------
// Requirement 1: observations are joined by the page reports that cut both clocks
// ---------------------------------------------------------------------------------------------------------------

test("three reports with one observation of each service in both intervals make two windows", async () => {
    const { jointWindowsOf } = await completion();
    const windows = jointWindowsOf(CUTS, [{ clock: "proxy", finishedAt: [515_000, 525_000] },
      { clock: "page", finishedAt: [12_000, 22_000] }]);

    assert.deepEqual(byStart(windows), [
      { clockEpoch: EPOCH, sentFrom: 10_000, sentTo: 20_000, receivedFrom: 510_000, receivedTo: 520_050 },
      { clockEpoch: EPOCH, sentFrom: 20_000, sentTo: 30_000, receivedFrom: 520_050, receivedTo: 530_020 }]);
  });

test("an interval that lacks one service is joined with the next older one", async () => {
  const { jointWindowsOf } = await completion();
  const cuts = [10, 20, 30, 40].map((seconds, index) =>
    ({ clockEpoch: EPOCH, sentAt: seconds * 1000, receivedAt: 510_000 + index * 10_000 }));

  const windows = jointWindowsOf(cuts, [{ clock: "proxy", finishedAt: [525_000, 535_000] },
    { clock: "proxy", finishedAt: [515_000, 535_000] }, { clock: "page", finishedAt: [15_000, 25_000, 35_000] }]);

  assert.deepEqual(spans(windows), [[10_000, 30_000], [30_000, 40_000]]);
});

test("an observation that finished at the moment a report was received or sent belongs to the interval ending there",
  async () => {
    const { jointWindowsOf } = await completion();

    const windows = jointWindowsOf(CUTS, [{ clock: "proxy", finishedAt: [520_050, 525_000] },
      { clock: "page", finishedAt: [20_000, 30_000] }]);

    assert.deepEqual(spans(windows), [[10_000, 20_000], [20_000, 30_000]]);
  });

test("an observation at a report's moment is not counted in the interval after it", async () => {
  const { jointWindowsOf } = await completion();

  const windows = jointWindowsOf(CUTS, [{ clock: "proxy", finishedAt: [520_050] },
    { clock: "page", finishedAt: [15_000, 25_000] }]);

  assert.deepEqual(spans(windows), [[10_000, 30_000]]);
});

test("an observation on the page at a report's send moment is not counted in the interval after it", async () => {
  const { jointWindowsOf } = await completion();

  const windows = jointWindowsOf(CUTS, [{ clock: "page", finishedAt: [20_000] },
    { clock: "proxy", finishedAt: [525_000] }]);

  assert.deepEqual(spans(windows), [[10_000, 30_000]]);
});

test("a window is cut between reports of one page clock, not across two", async () => {
  const { jointWindowsOf } = await completion();
  const cuts = [...CUTS.slice(0, 2),
    { clockEpoch: EPOCH + 1, sentAt: 2_000, receivedAt: 530_000 },
    { clockEpoch: EPOCH + 1, sentAt: 5_000, receivedAt: 540_000 }];

  const windows = jointWindowsOf(cuts, [{ clock: "page", finishedAt: [3_000, 15_000] }]);

  assert.deepEqual(spans(windows), [[2_000, 5_000], [10_000, 20_000]]);
});

test("an observation before the first report or after the last one is in no window", async () => {
  const { jointWindowsOf } = await completion();

  assert.deepEqual(jointWindowsOf(CUTS, [{ clock: "proxy", finishedAt: [505_000, 510_000, 530_021] }]), []);
});

test("the older intervals that cannot complete a window make none", async () => {
  const { jointWindowsOf } = await completion();

  const windows = jointWindowsOf(CUTS, [{ clock: "proxy", finishedAt: [525_000] },
    { clock: "page", finishedAt: [15_000, 25_000] }]);

  assert.deepEqual(spans(windows), [[20_000, 30_000]]);
});

test("one report, or none, cuts no window", async () => {
  const { jointWindowsOf } = await completion();
  const services = [{ clock: "page", finishedAt: [5_000, 15_000] }];

  assert.deepEqual(jointWindowsOf([], services), []);
  assert.deepEqual(jointWindowsOf(CUTS.slice(0, 1), services), []);
});

/** A viewer's measurement state with a look-ahead of 20 s. */
function measurementState() {
  const state = new ViewerPlaybackState();
  return { state, measurement: state.rateState({}, { id: "output" }, { RateTrend }, 20) };
}
const cut = (sentAt, clockEpoch = EPOCH) => ({ clockEpoch, sentAt, receivedAt: 500_000 + sentAt });

test("a report is noted as a cut only when it was sent after the last one", () => {
  const { state, measurement } = measurementState();

  state.noteReport(measurement, cut(10_000));
  state.noteReport(measurement, cut(10_000));
  state.noteReport(measurement, cut(9_000));
  state.noteReport(measurement, cut(12_000));

  assert.deepEqual(measurement.cuts, [cut(10_000), cut(12_000)]);
});

test("cuts older than the look-ahead are let go as the rate readings are", () => {
  const { state, measurement } = measurementState();

  for (const sentAt of [0, 10_000, 15_000, 35_000]) state.noteReport(measurement, cut(sentAt));

  assert.deepEqual(measurement.cuts, [cut(15_000), cut(35_000)]);
});

/** A report sent at `sentAt` on the page's clock and received at `receivedAt` on the proxy's. */
const received = (sentAt, receivedAt) => ({ clockEpoch: EPOCH, sentAt, receivedAt });

// The look-ahead is 20 s in both.
test("a report received longer ago than the look-ahead is let go although the page's clock hardly moved",
  () => {
    const { state, measurement } = measurementState();
    const reports = [received(10_000, 100_000), received(10_001, 110_000), received(10_002, 130_000)];

    for (const report of reports) state.noteReport(measurement, report);

    assert.deepEqual(measurement.cuts, reports.slice(1));
  });

test("a report received within the look-ahead is kept although the page's clock moved past it",
  () => {
    const { state, measurement } = measurementState();
    const reports = [received(0, 100_000), received(10_000, 100_100), received(100_000, 100_200)];

    for (const report of reports) state.noteReport(measurement, report);

    assert.deepEqual(measurement.cuts, reports);
  });

test("every cut received longer ago than the look-ahead is let go, the last one too", () => {
  const { state, measurement } = measurementState();

  state.noteReport(measurement, received(10_000, 100_000));
  state.noteReport(measurement, received(20_000, 200_000));

  assert.deepEqual(measurement.cuts, [received(20_000, 200_000)]);
});

test("a report that is not noted as a cut still lets the old cuts go", () => {
  const { state, measurement } = measurementState();
  state.noteReport(measurement, received(10_000, 100_000));
  state.noteReport(measurement, received(20_000, 115_000));

  state.noteReport(measurement, received(20_000, 121_000));

  assert.deepEqual(measurement.cuts, [received(20_000, 115_000)]);
});

test("a report of a page loaded again lets the earlier cuts go, so no window spans both", async () => {
    const { state, measurement } = measurementState();
    state.noteReport(measurement, cut(10_000));
    state.noteReport(measurement, cut(20_000));

    state.noteReport(measurement, cut(2_000, EPOCH + 1));

    assert.deepEqual(measurement.cuts, [cut(2_000, EPOCH + 1)]);
    const { jointWindowsOf } = await completion();
    assert.deepEqual(jointWindowsOf(measurement.cuts, [{ clock: "page", finishedAt: [1_000, 15_000] }]), []);
  });

test("a report with a time that is not a number is not noted", () => {
  const { state, measurement } = measurementState();
  state.noteReport(measurement, cut(10_000));

  for (const missing of ["clockEpoch", "sentAt", "receivedAt"]) {
    state.noteReport(measurement, { ...cut(20_000), [missing]: undefined });
  }

  assert.deepEqual(measurement.cuts, [cut(10_000)]);
});

test("a source's readings are handed on as delivered and unheld apart", () => {
  const { state, measurement } = measurementState();
  const readiness = { RateTrend, SessionRate, forecastRate };
  const stats = (downloadSpeed, freeMs, freeBytes) => ({ downloadSpeed, selectionLimit: { freeMs, freeBytes } });
  state.sourceRateReadings(measurement, "source", stats(100, 0, 0), 1_000, readiness, 20);
  state.sourceRateReadings(measurement, "source", stats(200, 1_000, 500), 2_000, readiness, 20);

  const { delivered, free } = state.sourceReadings(measurement, "source");

  assert.deepEqual(delivered.map(reading => reading.value), [100, 200]);
  assert.deepEqual(free.map(reading => reading.value), [500]);
});

test("a fragment the page loaded twice is left out before the windows are cut", async () => {
  const example = workedExample();
  // The soundtrack's first fragment is loaded again in the newer interval.
  example.input.tracks[1].fragmentService.media.samples.push(pageSample("audio-0", 100_000, 27_000, 10).sample);

  const answer = await ask(example);

  assert.equal(answer.support.length, 1, JSON.stringify(answer));
  assert.deepEqual(answer.support[0].window, windowOf(20_000, 30_000));
  near(answer.support[0].completionSeconds, 5.2);
});

test("a link reading is placed by the page time its transfer ended, not by when the proxy read it", async () => {
    const example = workedExample();
    // Both transfers are read by the proxy in the newer interval.
    example.observations.link = [linkReading(521_000, 4e6, 12_000), linkReading(529_000, 8e6, 22_000)];

    const answer = await ask(example);

    assert.deepEqual(byCompletion(answer.support).map(entry => entry.window), [windowOf(10_000, 20_000), windowOf(20_000, 30_000)]);
  });

// ---------------------------------------------------------------------------------------------------------------
// Requirement 2: the completion is enumerated over the joint windows
// ---------------------------------------------------------------------------------------------------------------

test("two encoders that trade speed give 4.21 s and 5.2 s with probability one half each and nothing else",
  async () => {
    const answer = await ask(workedExample());

    assert.equal(answer.event, EVENT);
    const support = byCompletion(answer.support);
    assert.equal(support.length, 2, JSON.stringify(answer));
    near(support[0].completionSeconds, 4.21);
    near(support[1].completionSeconds, 5.2);
    assert.deepEqual(support.map(entry => entry.probability), [0.5, 0.5]);
    assert.deepEqual(support.map(entry => entry.window), [windowOf(10_000, 20_000), windowOf(20_000, 30_000)]);
    near(answer.pointSeconds, 4.21);
    assert.equal(answer.immediateProbability, 0);
    assert.equal(answer.supportCount, 2);
    near(answer.uncertainty.leastSeconds, 4.21);
    near(answer.uncertainty.mostSeconds, 5.2);
    near(answer.uncertainty.expectedRelativeError, 0.5 * 0.99 / 5.2);
    assert.deepEqual(answer.unsupported, []);
  });

test("fragments the page already holds are a point of 0 with probability 1 and no scenario runs", async () => {
    const { inputs, predict } = spy();
    let turns = 0;

    const answer = await ask(workedExample({ held: [{ start: 0, end: 4 }] }), { predict, turn: () => { turns += 1; return yieldTurn(); } });

    assert.equal(answer.pointSeconds, 0);
    assert.equal(answer.immediateProbability, 1);
    assert.equal(answer.supportCount, 1);
    assert.deepEqual(answer.support, [{ window: null, completionSeconds: 0, probability: 1 }]);
    assert.deepEqual(answer.uncertainty, { leastSeconds: 0, mostSeconds: 0, expectedRelativeError: null });
    assert.deepEqual(answer.unsupported, []);
    assert.deepEqual([inputs.length, turns], [0, 0]);
  });

test("a page that holds the whole film holds the first required fragments too", async () => {
  const { inputs, predict } = spy();
  const example = workedExample({ held: [{ start: 0, end: 40 }] });
  assert.equal(predictPlaybackReadiness(example.input).reason, "client-buffer-covers-end");

  const answer = await ask(example, { predict });

  assert.deepEqual(answer.support, [{ window: null, completionSeconds: 0, probability: 1 }]);
  assert.equal(answer.pointSeconds, 0);
  assert.equal(inputs.length, 0);
});

/** An input without the fields a scenario replaces or adds, to compare the rest. */
function withoutReplaced(input) {
  return { ...input, stopAfter: undefined, linkReadings: undefined,
    sources: input.sources.map(source => ({ ...source, downloadRateReadings: undefined, tailRateReadings: undefined })),
    tracks: input.tracks.map(track => ({ ...track, readings: undefined, fragmentService: { ...track.fragmentService,
      media: { ...track.fragmentService.media, samples: undefined } } })) };
}

test("a scenario is the forecast's own input with the rates of one window's observations and nothing else replaced",
  async () => {
    const example = workedExample();
    const { inputs, predict } = spy();

    await ask(example, { predict });

    assert.equal(inputs.length, 2);
    const ordered = [...inputs].sort((left, right) => left.linkReadings.lastValue - right.linkReadings.lastValue);
    [OLDER, NEWER].forEach((window, index) => {
      const scenario = ordered[index];
      const [video, audio] = ["video", "audio"].map(id => example.observations.tracks.get(id)[index]);
      assert.deepEqual(scenario.tracks.map(track => track.readings), [rateSummaryOf([video]), rateSummaryOf([audio])]);
      assert.deepEqual(scenario.linkReadings, rateSummaryOf([example.observations.link[index]]));
      assert.deepEqual(scenario.tracks.map(track => track.fragmentService.media.samples.map(sample => sample.fragmentId)),
        [[`video-${index}`], [`audio-${index}`]]);
      assert.deepEqual(withoutReplaced(scenario), withoutReplaced(example.input));
    });
  });

/**
 * Each piece of each track is read from the example's one source, whose bytes are held, so that the real forecast of a
 * scenario completes. What the scenario's download rates are is read from the input it was asked.
 */
function readFromHeld({ input }, source) {
  const held = { start: 0, end: 1_000_000 };
  input.sources = [{ complete: false, fileOffset: 0, fileLength: held.end, pieceLength: held.end, residence: [held],
    downloadForecast: { measuredAt: input.now, ranges: [] }, ...source }];
  for (const track of input.tracks) {
    track.sourceIds = [source.id];
    track.segments = track.segments.map(segment => ({ ...segment, sourceInputs: [{ sourceId: source.id, ranges: [held] }] }));
  }
}

test("a download's scenario rates are those of the torrent's readings in the window, delivered or unheld",
  async () => {
    const example = workedExample();
    readFromHeld(example, { id: "source:0", serviceKey: "torrent-key",
      downloadRateReadings: rateSummaryOf([{ at: 1, value: 1 }]), tailRateReadings: rateSummaryOf([{ at: 1, value: 2 }]) });
    const delivered = [{ at: 515_000, value: 3e6 }, { at: 525_000, value: 1e6 }];
    const free = [{ at: 515_000, value: 1e6 }, { at: 525_000, value: 5e6 }];
    example.observations.sources = new Map([["torrent-key", { delivered, free }]]);
    const services = [{ service: "download", resource: "torrent", source: "torrent-key" }];
    const stated = { reason: "minimum-safe-delay", firstRequiredServices: services, firstRequiredSegmentsSeconds: 5 };
    const { inputs, predict } = spy();
    const { completionSupportOf } = await completion();

    const answer = await completionSupportOf({ input: example.input, predicted: stated,
      observations: example.observations, predict, turn: yieldTurn });

    assert.equal(answer.supportCount, 2, JSON.stringify(answer));
    const summaries = [rateSummaryOf([delivered[0]]), rateSummaryOf([free[1]])];
    const rates = inputs.map(input => [input.sources[0].downloadRateReadings, input.sources[0].tailRateReadings])
      .sort((left, right) => left[0].lastValue - right[0].lastValue);
    assert.deepEqual(rates, [[summaries[0], summaries[0]], [summaries[1], summaries[1]]]);
  });

test("unheld readings alone are a download's observations", async () => {
  const example = workedExample();
  readFromHeld(example, { id: "source", serviceKey: "torrent-key" });
  example.observations.sources = new Map([["torrent-key",
    { delivered: [], free: [{ at: 515_000, value: 1e6 }, { at: 525_000, value: 5e6 }] }]]);
  const stated = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5,
    firstRequiredServices: [{ service: "download", resource: "torrent", source: "torrent-key" }] };
  const { completionSupportOf } = await completion();

  const answer = await completionSupportOf({ input: example.input, predicted: stated,
    observations: example.observations, predict: predictPlaybackReadiness, turn: yieldTurn });

  assert.equal(answer.supportCount, 2, JSON.stringify(answer));
});

test("a window keeps the input's encoder, link and download rates where it has none, and no page sample", async () => {
  const example = workedExample();
  // Both stretches between these reports are after every page sample and link transfer.
  example.observations.cuts = [{ clockEpoch: EPOCH, sentAt: 27_000, receivedAt: 527_000 },
    { clockEpoch: EPOCH, sentAt: 29_000, receivedAt: 529_000 }];
  example.observations.tracks = new Map([["video", [encoderReading(528_000, 8)]]]);
  const stated = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5,
    firstRequiredServices: [{ service: "encoding", resource: "processor", track: "video" }] };
  const { inputs, predict } = spy();
  const { completionSupportOf } = await completion();

  await completionSupportOf({ input: example.input, predicted: stated, observations: example.observations, predict,
    turn: yieldTurn });

  assert.equal(inputs.length, 1);
  const [scenario] = inputs;
  const [video, audio] = example.input.tracks;
  assert.deepEqual(scenario.linkReadings, example.input.linkReadings);
  assert.deepEqual(scenario.sources, example.input.sources);
  const unsampled = track => ({ ...track,
    fragmentService: { ...track.fragmentService, media: { ...track.fragmentService.media, samples: [] } } });
  assert.deepEqual(scenario.tracks,
    [{ ...unsampled(video), readings: rateSummaryOf([encoderReading(528_000, 8)]) }, unsampled(audio)]);
});

test("a support no longer wanted after its turn gives null and runs no scenario", async () => {
  const example = workedExample();
  let wanted = true;
  const { inputs, predict } = spy();
  const { completionSupportOf } = await completion();

  const answer = await completionSupportOf({ input: example.input, predicted: predictPlaybackReadiness(example.input),
    observations: example.observations, predict, current: () => wanted,
    turn: () => { setImmediate(() => { wanted = false; }); return yieldTurn(); } });

  assert.equal(answer, null);
  assert.equal(inputs.length, 0);
});

/** The soundtrack held to the end and the picture made with no other encoder running. */
const pictureAlone = soundtrackFragments => workedExample({ soundtrackHeld: [{ start: 0, end: 40 }], scope: ["video"],
  soundtrackFragments });

// The picture's first piece, 8 Mbit, in each window: made at 4 s / 2 = 2 s and sent at 4 Mbit/s by 4 s in the older,
// made at 4 s and sent at 8 Mbit/s by 5 s in the newer. The page's rate is one over every track's fragments in the
// window: 100 ms over 1,000,000 bytes in the older one, which has none of the soundtrack.
test("a track with no page sample in a window has none in that window's scenario",
  async () => {
    // One soundtrack fragment, 100,000 bytes over 500 ms, buffered in the newer window only.
    const answer = await ask(pictureAlone([{ bufferedAt: 26_000, ms: 500 }]));

    const [older, newer] = byCompletion(answer.support);
    assert.deepEqual([older?.window, newer?.window], [windowOf(10_000, 20_000), windowOf(20_000, 30_000)],
      JSON.stringify(answer));
    // 4 s + 1,000,000 bytes at 100 ms / 1,000,000 bytes.
    near(older.completionSeconds, 4.1);
    // 5 s + 1,000,000 bytes at (200 ms + 500 ms) / 1,100,000 bytes = 7/11 s.
    near(newer.completionSeconds, 5 + 7 / 11);
  });

test("a page sample older than every window is in no window's scenario", async () => {
  // The one soundtrack fragment was buffered before the oldest report.
  const answer = await ask(pictureAlone([{ bufferedAt: 9_000, ms: 500 }]));

  const [older, newer] = byCompletion(answer.support);
  assert.deepEqual([older?.window, newer?.window], [windowOf(10_000, 20_000), windowOf(20_000, 30_000)],
    JSON.stringify(answer));
  near(older.completionSeconds, 4.1);
  // 5 s + 1,000,000 bytes at 200 ms / 1,000,000 bytes.
  near(newer.completionSeconds, 5.2);
});

test("a track with no page processing of its own is given none in a window's scenario", async () => {
  // The soundtrack is held to the end and the page reports nothing of its processing.
  const example = pictureAlone([]);
  delete example.input.tracks[1].fragmentService;
  const { inputs, predict } = spy();

  await ask(example, { predict });

  assert.equal(inputs.length, 2);
  assert.deepEqual(inputs.map(input => "fragmentService" in input.tracks[1]), [false, false]);
});

// ---------------------------------------------------------------------------------------------------------------
// Requirement 3: the point and the uncertainty come from the support alone
// ---------------------------------------------------------------------------------------------------------------

const entry = (completionSeconds, probability) => ({ window: windowOf(10_000, 20_000), completionSeconds, probability });

async function answerOf(support) {
  const { completionOf } = await completion();
  return completionOf(support);
}

test("a positive support has the point of the weighted median and the expected relative error of that point",
  async () => {
    const support = [entry(4.21, 0.5), entry(5.2, 0.5)];

    const answer = await answerOf(support);

    assert.equal(answer.event, EVENT);
    assert.equal(answer.pointSeconds, 4.21);
    assert.equal(answer.immediateProbability, 0);
    assert.equal(answer.supportCount, 2);
    assert.equal(answer.uncertainty.leastSeconds, 4.21);
    assert.equal(answer.uncertainty.mostSeconds, 5.2);
    near(answer.uncertainty.expectedRelativeError, 0.5 * 0.99 / 5.2);
    assert.deepEqual(answer.support, support);
    assert.deepEqual(answer.unsupported, []);
  });

test("the point weighs a completion by probability over completion, not by probability", async () => {
  const answer = await answerOf([entry(4, 0.75), entry(1, 0.25)]);

  assert.equal(answer.pointSeconds, 1);
  assert.equal(answer.uncertainty.leastSeconds, 1);
  assert.equal(answer.uncertainty.mostSeconds, 4);
  near(answer.uncertainty.expectedRelativeError, 0.75 * 3 / 4);
});

test("only immediate completions give a point of 0 and no relative error", async () => {
  const answer = await answerOf([entry(0, 0.5), entry(0, 0.5)]);

  assert.equal(answer.pointSeconds, 0);
  assert.equal(answer.immediateProbability, 1);
  assert.equal(answer.supportCount, 2);
  assert.deepEqual(answer.uncertainty, { leastSeconds: 0, mostSeconds: 0, expectedRelativeError: null });
});

test("immediate and positive completions give their probability and no point", async () => {
  const answer = await answerOf([entry(0, 0.25), entry(2, 0.75)]);

  assert.equal(answer.pointSeconds, null);
  assert.equal(answer.immediateProbability, 0.25);
  assert.equal(answer.supportCount, 2);
  assert.deepEqual(answer.uncertainty, { leastSeconds: 0, mostSeconds: 2, expectedRelativeError: null });
});

test("one window gives its completion as the point and no relative error", async () => {
  const example = workedExample();
  example.observations.cuts = CUTS.slice(1);

  const answer = await ask(example);

  near(answer.pointSeconds, 5.2);
  assert.equal(answer.supportCount, 1);
  near(answer.uncertainty.leastSeconds, 5.2);
  near(answer.uncertainty.mostSeconds, 5.2);
  assert.equal(answer.uncertainty.expectedRelativeError, null);
});

// ---------------------------------------------------------------------------------------------------------------
// Requirement 4: a service without a joint observation is named and gives no number
// ---------------------------------------------------------------------------------------------------------------

const DELIVERY = { service: "delivery", resource: "link" };
/** An entry without the window a scenario found it in. */
const named = ({ window, ...rest }) => rest;

/** Both windows of the example answered: one with the picture at 1x and one at 2x. */
function assertWorkedCompletions(answer) {
  assert.deepEqual(answer.unsupported, [], JSON.stringify(answer));
  assert.equal(answer.supportCount, 2);
  near(answer.pointSeconds, 4.21);
  near(answer.uncertainty.leastSeconds, 4.21);
  near(answer.uncertainty.mostSeconds, 5.2);
}

/**
 * Gives the soundtrack's second piece 1 MB of a source of its own, downloaded at the rate that brings it at `seconds`, and
 * the picture a reading taken with it alone: from `seconds` on the two run together, which that reading does not cover,
 * and the picture is priced.
 */
function soundStarts({ input, observations }, seconds) {
  const bytesPerSecond = 1_000_000 / seconds;
  input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: 1_000_000,
    pieceLength: 1_000_000, residence: [], downloadForecast: { measuredAt: input.now, ranges: [] },
    downloadRateReadings: [{ at: input.now, value: bytesPerSecond }] });
  observations.sources = new Map([["late", { free: [],
    delivered: [515_000, 525_000].map(at => ({ at, value: bytesPerSecond })) }]]);
  const [video, sound] = input.tracks;
  video.readingScope = { outputs: ["video"] };
  sound.segments[1] = { ...sound.segments[1],
    sourceInputs: [{ sourceId: "late", ranges: [{ start: 0, end: 1_000_000 }] }] };
  return { input, observations };
}
/** The page holds the soundtrack's first piece, so its second is the first it makes. */
const FIRST_SOUND_HELD = Object.freeze({ audioPieces: 2, soundtrackHeld: [{ start: 0, end: 4 }] });
const VIDEO_PRICE = { service: "encoding", resource: "processor", track: "video", term: "intrinsic-cost",
  reason: "no-matching-sample" };
/** The price of the picture's interval counts the soundtrack's cost too, so it is named for both. */
const BOTH_PRICES = [VIDEO_PRICE, { ...VIDEO_PRICE, track: "audio" }];

test("a track that ends and leaves the other alone leaves it served by its reading, which was taken beside the first",
  async () => {
    assertWorkedCompletions(await ask(workedExample({ audioPieces: 1 })));
  });

test("a picture priced once a soundtrack its reading did not have starts names the price of both and gives no number",
  async () => {
    const answer = await ask(soundStarts(workedExample(FIRST_SOUND_HELD), 1));

    assertUnsupported(answer, BOTH_PRICES);
  });

test("a link observed only before the kept reports is named with no shared window", async () => {
  const example = workedExample();
  example.observations.link = [linkReading(505_000, 4e6, 5_000)];

  const answer = await ask(example);

  assertUnsupported(answer, [{ ...DELIVERY, reason: "no-shared-window" }]);
});

test("a link never observed is named with no matching sample", async () => {
  const example = workedExample();
  example.observations.link = [];

  assertUnsupported(await ask(example), [{ ...DELIVERY, reason: "no-matching-sample" }]);
});

test("a link reading of another page clock is not a matching sample", async () => {
  const example = workedExample();
  example.observations.link = [linkReading(515_000, 4e6, 12_000, EPOCH + 1), linkReading(525_000, 8e6, 22_000, EPOCH + 1)];

  assertUnsupported(await ask(example), [{ ...DELIVERY, reason: "no-matching-sample" }]);
});

test("an encoder never measured in its running set is named with no matching sample", async () => {
  const example = workedExample();
  example.observations.tracks.set("audio", []);

  assertUnsupported(await ask(example),
    [{ service: "encoding", resource: "processor", track: "audio", reason: "no-matching-sample" }]);
});

test("a download never observed is named with its source and no matching sample", async () => {
  const example = workedExample();
  const predicted = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5,
    firstRequiredServices: [{ service: "download", resource: "torrent", source: "source" }] };
  const { inputs, predict } = spy();
  const { completionSupportOf } = await completion();

  const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
    predict, turn: yieldTurn });

  assertUnsupported(answer, [{ service: "download", resource: "torrent", source: "source", reason: "no-matching-sample" }]);
  assert.equal(inputs.length, 0);
});

test("a tail the page processes before the completion with no fragment of its track measured leaves no number",
  async () => {
    // The page holds 0 to 8 s of the soundtrack, the look-ahead, and has released its requests up to 40 s: the
    // soundtrack's tail reaches the page before the picture's first fragment does.
    const example = workedExample({ lookaheadSeconds: 8, soundtrackHeld: [{ start: 0, end: 8 }],
      forwardLimitSeconds: 40, soundtrackFragments: [] });
    const { inputs, predict } = spy();
    let turns = 0;

    const answer = await ask(example, { predict, turn: () => { turns += 1; return yieldTurn(); } });

    assertUnsupported(answer,
      [{ service: "page-processing", resource: "page", track: "audio", reason: "browser-processing-unmeasured" }]);
    assert.deepEqual([inputs.length, turns], [0, 0]);
  });

test("a track with no processed fragment is named and is not counted as 0", async () => {
  const example = workedExample();
  example.input.tracks[1].fragmentService.media.samples = [];

  assertUnsupported(await ask(example),
    [{ service: "page-processing", resource: "page", track: "audio", reason: "browser-processing-unmeasured" }]);
});

test("a price outside the measured set, a run's opening, an input copy and a planned arrival are always named, and no scenario runs",
  async () => {
    const example = workedExample();
    const services = [
      { service: "encoding", resource: "processor", track: "video", term: "intrinsic-cost" },
      { service: "run-open", resource: "encoder-run", track: "video" },
      { service: "input-copy", resource: "copy" },
      { service: "planned-arrival", resource: "torrent", source: "source" }
    ];
    const predicted = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5,
      firstRequiredServices: [DELIVERY, ...services] };
    const { inputs, predict } = spy();
    const { completionSupportOf } = await completion();
    let turns = 0;

    const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
      predict, turn: () => { turns += 1; return yieldTurn(); } });

    const key = service => `${service.service} ${service.term ?? ""}`;
    assertUnsupported({ ...answer, unsupported: [...answer.unsupported].sort((a, b) => key(a).localeCompare(key(b))) },
      services.map(service => ({ ...service, reason: "no-matching-sample" })).sort((a, b) => key(a).localeCompare(key(b))));
    assert.deepEqual([inputs.length, turns], [0, 0]);
  });

/** The two intervals' services swapped: the older window has the picture at 1x, the newer at 2x. */
const SWAPPED = Object.freeze({
  older: { videoSpeed: 1, audioSpeed: 2.5, linkBitsPerSecond: 8e6, videoMs: 200, audioMs: 20 },
  newer: { videoSpeed: 2, audioSpeed: 1, linkBitsPerSecond: 4e6, videoMs: 100, audioMs: 10 } });

test("a soundtrack that ends before the picture is made in one window alone leaves both windows their completions",
  async () => {
    // The soundtrack has two pieces. In the older window it is made before the picture's first fragment is.
    assertWorkedCompletions(await ask(workedExample({ audioPieces: 2, ...SWAPPED })));
  });

test("a service that only one window's scenario rests on unobserved is named with that window and leaves no support",
  async () => {
    // The soundtrack starts at 3.5 s. The picture's fragment is chosen at 3 s by the forecast's own rates and at 2 s in
    // the newer window; in the older window, at 1x, it is still being made when the price begins.
    const answer = await ask(soundStarts(workedExample({ ...FIRST_SOUND_HELD, ...SWAPPED }), 3.5));

    assertUnsupported(answer, BOTH_PRICES.map(price => ({ ...price, window: windowOf(10_000, 20_000) })));
  });

test("a scenario with no finite completion leaves no support and says the forecast's reason with its window",
  async () => {
    const example = workedExample();
    const predicted = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5, firstRequiredServices: [DELIVERY] };
    // In both windows the link brought nothing.
    example.observations.link = example.observations.link.map(reading => ({ ...reading, value: 0 }));
    const { predict } = spy();
    const { completionSupportOf } = await completion();

    const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
      predict, turn: yieldTurn });

    assert.equal(answer.pointSeconds, null);
    assert.deepEqual(answer.support, []);
    assert.equal(answer.unsupported[0]?.reason, "service-not-advancing");
    assert.ok([20_000, 30_000].includes(answer.unsupported[0]?.window?.sentTo), JSON.stringify(answer.unsupported));
  });

test("a link reading with no capture is not a matching sample", async () => {
  const example = workedExample();
  example.observations.link = [{ at: 515_000, value: 4e6, capture: null }];

  assertUnsupported(await ask(example), [{ ...DELIVERY, reason: "no-matching-sample" }]);
});

test("a single report leaves an observed link with no shared window", async () => {
  const example = workedExample();
  example.observations.cuts = [];
  const predicted = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5, firstRequiredServices: [DELIVERY] };
  const { completionSupportOf } = await completion();

  const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
    predict: predictPlaybackReadiness, turn: yieldTurn });

  assertUnsupported(answer, [{ ...DELIVERY, reason: "no-shared-window" }]);
});

test("the refusal carries whichever term the forecast named", async () => {
  const example = workedExample();
  const { completionSupportOf } = await completion();
  for (const field of ["unavailableRun", "unavailableResource", "unavailableSource", "unavailableDemand"]) {
    const predicted = { reason: "some-reason", [field]: { sourceId: "source" } };

    const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
      predict: predictPlaybackReadiness, turn: yieldTurn });

    assertUnsupported(answer, [{ reason: "some-reason", [field]: { sourceId: "source" } }]);
  }
});

test("a completion that never comes is no point of 0 and runs no scenario, whether or not it rests on a service",
  async () => {
    const example = workedExample();
    const { completionSupportOf } = await completion();
    for (const services of [[], [DELIVERY]]) {
      const { inputs, predict } = spy();
      const predicted = { reason: "service-not-advancing", firstRequiredSegmentsSeconds: null,
        firstRequiredServices: services };

      const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
        predict, turn: yieldTurn });

      assertUnsupported(answer, [{ reason: "service-not-advancing" }]);
      assert.equal(inputs.length, 0);
    }
  });

test("a scenario with an unsupported service names that service alone, not its missing completion too", async () => {
  const example = workedExample();
  const predicted = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5, firstRequiredServices: [DELIVERY] };
  const { completionSupportOf } = await completion();

  const answer = await completionSupportOf({ input: example.input, predicted, observations: example.observations,
    predict: () => ({ reason: "service-not-advancing", firstRequiredSegmentsSeconds: null,
      firstRequiredServices: [{ service: "input-copy", resource: "copy" }] }), turn: yieldTurn });

  assert.deepEqual(answer.unsupported.map(named),
    [{ service: "input-copy", resource: "copy", reason: "no-matching-sample" }]);
});

test("a forecast with no answer gives its own reason and the term it named, and no scenario runs", async () => {
    const example = workedExample();
    for (const track of example.input.tracks) {
      track.readingScope = null;
      track.processor = { costSecondsPerSecond: null };
    }
    const predicted = predictPlaybackReadiness(example.input);
    assert.equal(predicted.reason, "processor-cost-unavailable");
    const { inputs, predict } = spy();
    let turns = 0;

    const answer = await ask(example, { predict, turn: () => { turns += 1; return yieldTurn(); } });

    assertUnsupported(answer, [{ reason: "processor-cost-unavailable", unavailableResource: predicted.unavailableResource }]);
    assert.deepEqual([inputs.length, turns], [0, 0]);
  });

// ---------------------------------------------------------------------------------------------------------------
// What the support does not change
// ---------------------------------------------------------------------------------------------------------------

test("asking for the support leaves the forecast's ready, delay and reason and its input as they were",
  async () => {
    const example = workedExample();
    const before = predictPlaybackReadiness(example.input);
    const tracksBefore = example.input.tracks.map(track => [track.readings, track.fragmentService.media.samples.map(sample => sample.fragmentId)]);
    const linkBefore = example.input.linkReadings;

    await ask(example);

    const after = predictPlaybackReadiness(example.input);
    assert.deepEqual([after.ready, after.delaySeconds, after.reason], [before.ready, before.delaySeconds, before.reason]);
    assert.deepEqual(example.input.tracks.map(track => [track.readings,
      track.fragmentService.media.samples.map(sample => sample.fragmentId)]), tracksBefore);
    assert.equal(example.input.linkReadings, linkBefore);
  });

test("the observations the support reads are not changed by asking for it", async () => {
  const example = workedExample();
  const before = structuredClone(example.observations);

  await ask(example);

  assert.deepEqual(example.observations, before);
});

test("the encoder readings the support reads are the ones their windows finished in", async () => {
  const example = workedExample();
  // A reading taken after the last report is in no window.
  example.observations.tracks.get("video").push(encoderReading(531_000, 8));

  const answer = await ask(example);

  assert.deepEqual(byCompletion(answer.support).map(item => Math.round(item.completionSeconds * 100)), [421, 520]);
});

// ---------------------------------------------------------------------------------------------------------------
// Where a scenario stops, and whether the scenarios are to run (design sections 5.1 and 7)
// ---------------------------------------------------------------------------------------------------------------

test("every scenario says to stop after the first required fragments", async () => {
  const { inputs, predict } = spy();

  await ask(workedExample(), { predict });

  assert.deepEqual(inputs.map(input => input.stopAfter), ["first-required-fragments", "first-required-fragments"]);
});

/** The support with a `due` that answers `answer`; `events` takes every question, turn and forecast in order. */
async function askWhetherDue(example, answer, events = []) {
  const { completionSupportOf } = await completion();
  const predicted = predictPlaybackReadiness(example.input);
  return completionSupportOf({ input: example.input, predicted, observations: example.observations,
    predict: input => { events.push("predict"); return predictPlaybackReadiness(input); },
    turn: () => { events.push("turn"); return yieldTurn(); },
    due: windows => { events.push(`due ${windows}`); return answer; } });
}

test("the number of windows is asked about once, before the first scenario's turn", async () => {
  const events = [];

  const answer = await askWhetherDue(workedExample(), true, events);

  assert.deepEqual(events, ["due 2", "turn", "predict", "turn", "predict"]);
  assert.equal(answer.supportCount, 2);
});

test("a support that is not due gives null, takes no turn and runs no scenario", async () => {
  const events = [];

  const answer = await askWhetherDue(workedExample(), false, events);

  assert.equal(answer, null);
  assert.deepEqual(events, ["due 2"]);
});

test("where no scenario is needed nothing is asked and the answer is given", async () => {
  const unobserved = workedExample();
  unobserved.observations.link = [];
  const refused = workedExample();
  for (const track of refused.input.tracks) {
    track.readingScope = null;
    track.processor = { costSecondsPerSecond: null };
  }
  for (const example of [workedExample({ held: [{ start: 0, end: 4 }] }), unobserved, refused]) {
    const events = [];

    const answer = await askWhetherDue(example, false, events);

    assert.equal(answer?.event, EVENT);
    assert.deepEqual(events, []);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// A service that cannot change the completion does not take the support's number (design section 3)
// ---------------------------------------------------------------------------------------------------------------

/**
 * The worked example with the same services in both stretches: a link of 4 Mbit/s, the picture at 2x and 1 s of
 * processing for its fragment, which is in the page at 4 s; the page holds the soundtrack's first piece.
 */
function slowPage(audioSpeed, facts = {}) {
  const services = { videoSpeed: 2, audioSpeed, linkBitsPerSecond: 4e6, videoMs: 1000, audioMs: 10 };
  return workedExample({ older: services, newer: services, soundtrackHeld: [{ start: 0, end: 4 }], ...facts });
}

function assertBoth(answer, seconds) {
  assert.deepEqual(answer.unsupported, [], JSON.stringify(answer));
  assert.equal(answer.supportCount, 2);
  for (const entry of answer.support) near(entry.completionSeconds, seconds);
}

test("an unmeasured fragment behind the last required one in the page's queue leaves both completions",
  async () => {
    assertBoth(await ask(slowPage(0.95, { soundtrackFragments: [] })), 5);
  });

test("an unmeasured fragment ahead of the last required one in the page's queue leaves no number", async () => {
  const answer = await ask(slowPage(2.5, { soundtrackFragments: [] }));

  assertUnsupported(answer,
    [{ service: "page-processing", resource: "page", track: "audio", reason: "browser-processing-unmeasured" }]);
});

/** {@link slowPage} with the picture priced from `seconds` on, where its soundtrack starts. */
const pricedFrom = seconds => soundStarts(slowPage(0.95, { audioPieces: 2 }), seconds);

test("a price that begins while the page processes the last required fragment leaves both completions",
  async () => {
    assertBoth(await ask(pricedFrom(4 / 0.9)), 4 + 1.01 / 1.1);
  });

test("a price that begins while the last required fragment is on the link, or when the link chooses it, leaves both completions",
  async () => {
    // The picture's fragment is made and chosen at 2 s.
    for (const seconds of [3.2, 2]) assertBoth(await ask(pricedFrom(seconds)), 4 + 1.01 / 1.1);
  });

test("a soundtrack that ends while the picture's first fragment is still ahead of the page leaves no price, and both completions",
  async () => {
    // The soundtrack ends at 4.44 s, 3.2 s and 2 s; the picture's fragment is made and chosen at 2 s.
    for (const audioSpeed of [0.9, 1.25, 2]) assertBoth(await ask(slowPage(audioSpeed, { audioPieces: 2 })), 4 + 1.01 / 1.1);
  });

test("a price that begins before the link chooses the last required fragment leaves no number", async () => {
  const answer = await ask(pricedFrom(1.9));

  assert.equal(answer.pointSeconds, null);
  assert.deepEqual(answer.unsupported.filter(entry => entry.term !== undefined), BOTH_PRICES);
});

test("a soundtrack piece that takes the link before the picture's fragment delays both windows' completion to 5.023 s",
  async () => {
    // Made at 4 / 2.1 s and 0.2 s on the link; then the picture's 2 s, made by then at its 2x, and its processing.
    assertBoth(await ask(slowPage(2.1, { audioPieces: 2 })), 4 / 2.1 + 0.2 + 2 + 1.01 / 1.1);
  });

// ---------------------------------------------------------------------------------------------------------------
// A fragment still on the link is ahead of the last required one (design section 3)
// ---------------------------------------------------------------------------------------------------------------

function parsingExample() {
  const example = workedExample();
  pictureBeingParsed(example.input);
  return example;
}

test("a fragment still on the link ahead of the last required one makes the link part of both completions",
  async () => {
    const example = parsingExample();

    const answer = await ask(example);

    assert.ok(predictPlaybackReadiness(example.input).firstRequiredServices.some(entry => entry.service === "delivery"));
    assert.deepEqual(answer.unsupported, [], JSON.stringify(answer));
    assert.equal(answer.supportCount, 2);
    const [older, newer] = byCompletion(answer.support);
    near(older.completionSeconds, 0.21);
    near(newer.completionSeconds, 0.27);
  });

test("a fragment still on the link ahead of the last required one, with a link never observed, leaves no number",
  async () => {
    const example = parsingExample();
    example.observations.link = [];

    assertUnsupported(await ask(example), [{ ...DELIVERY, reason: "no-matching-sample" }]);
  });

test("a link observed in the newer interval alone leaves that interval as the only window",
  async () => {
    const example = parsingExample();
    example.observations.link = [example.observations.link[1]];

    const answer = await ask(example);

    assert.deepEqual(answer.unsupported, [], JSON.stringify(answer));
    assert.equal(answer.supportCount, 1);
    near(answer.support[0].completionSeconds, 0.27);
  });

// ---------------------------------------------------------------------------------------------------------------
// The first required fragments are made: other work does not take the support's number
// ---------------------------------------------------------------------------------------------------------------

const PAGE = { service: "page-processing", resource: "page" };

/**
 * The worked example with both first pieces made and nothing of them received, both encoders at later pieces and
 * served by their price: their readings are of another running set.
 */
function firstPiecesMade() {
  const example = workedExample({ scope: ["other"] });
  for (const [track, bytes] of [[example.input.tracks[0], 1_000_000], [example.input.tracks[1], 100_000]]) {
    track.readySegmentIndices = [0];
    track.segmentSizesBytes = new Map([[0, bytes]]);
  }
  return example;
}

/** 2 + 0.1 + 0.2 s and 1 + 0.2 + 0.02 s: the link and the page alone. */
async function assertLinkAndPageAlone(example) {
  const byName = list => [...list].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  assert.deepEqual(byName(predictPlaybackReadiness(example.input).firstRequiredServices),
    byName([DELIVERY, { ...PAGE, track: "video" }, { ...PAGE, track: "audio" }]));

  const answer = await ask(example);

  assert.deepEqual(answer.unsupported, [], JSON.stringify(answer));
  const support = byCompletion(answer.support);
  assert.deepEqual(support.map(entry => entry.probability), [0.5, 0.5]);
  near(support[0].completionSeconds, 1.22);
  near(support[1].completionSeconds, 2.21);
  near(answer.pointSeconds, 1.22);
}

test("first pieces already made give 1.22 s and 2.21 s while both encoders make later ones at an unobserved price",
  async () => {
    await assertLinkAndPageAlone(firstPiecesMade());
  });

test("first pieces already made give the same while a run opens, input is copied and later pieces wait for bytes",
  async () => {
    const example = firstPiecesMade();
    const { input } = example;
    const [video, audio] = input.tracks;
    const megabyte = 1_000_000;
    // The picture's second piece begins a new run at once: 0.1 s of copy, an opening of 1 s beside 0.1 s more.
    video.openSeconds = 1;
    video.runs = [{ ...video.runs[0], end: 4 }];
    video.segments = video.segments.map(segment => ({ ...segment, sourceInputs: [{ sourceId: "source",
      ranges: [{ start: segment.index * megabyte, end: (segment.index + 1) * megabyte }] }] }));
    // One megabyte past the media is common to every stretch of the file: an index at its end.
    video.input = { ...video.input, path: "original-copy", copyBytesPerSecond: 10 * megabyte, stretchBytes: 4 * megabyte,
      ...await copiedAdmissionOver([[10 * megabyte, 11 * megabyte - 1]]) };
    input.memory = await realMemory(ledgerOf({ allowedBytes: Number.MAX_SAFE_INTEGER }));
    const { headerBytes, deferredBytes } =
      video.input.copySplitAt([{ sourceId: "source", first: megabyte, last: 2 * megabyte - 1 }]);
    assert.deepEqual([headerBytes, deferredBytes], [megabyte, megabyte]);
    // The soundtrack's second piece waits for bytes at the measured rate, its third for planned ones.
    input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: 2 * megabyte,
      pieceLength: megabyte, residence: [], downloadRateReadings: [{ at: input.now, value: 10 * megabyte }],
      downloadForecast: { measuredAt: input.now,
        ranges: [{ start: megabyte, end: 2 * megabyte, availableAt: input.now + 500 }] } });
    audio.segments[1] = { ...audio.segments[1], sourceInputs: [{ sourceId: "late", ranges: [{ start: 0, end: megabyte }] }] };
    audio.segments[2] = { ...audio.segments[2],
      sourceInputs: [{ sourceId: "late", ranges: [{ start: megabyte, end: 2 * megabyte }] }] };

    await assertLinkAndPageAlone(example);
  });

// ---------------------------------------------------------------------------------------------------------------
// Each window prices the link from its own media transfers (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/** One in each of the worked example's two intervals, each ending at the moment its interval's last report was sent. */
const OLDER_TRANSFER = Object.freeze({ startedAt: 19_000, endedAt: 20_000, bytes: 1_000_000, open: false });
const NEWER_TRANSFER = Object.freeze({ startedAt: 29_900, endedAt: 30_000, bytes: 1_000_000, open: false });
const OPEN_TRANSFER = Object.freeze({ startedAt: 25_000, endedAt: 29_000, bytes: 5000, open: true });

/** The worked example of a viewer whose reports brought these transfers. */
function exampleWithTransfers(linkTransfers) {
  const example = workedExample();
  example.input.linkTransfers = linkTransfers.map(entry => ({ ...entry }));
  return example;
}

test("each window's scenario prices the link from the window's own finished transfers", async () => {
  const example = exampleWithTransfers([{ startedAt: 8000, endedAt: 9000, bytes: 1_000_000, open: false },
    OLDER_TRANSFER, OPEN_TRANSFER, NEWER_TRANSFER]);
  const { inputs, predict } = spy();

  await ask(example, { predict });

  const transfers = inputs.map(scenario => scenario.linkTransfers).sort((left, right) => left[0].endedAt - right[0].endedAt);
  assert.deepEqual(transfers, [[OLDER_TRANSFER], [NEWER_TRANSFER]]);
});

test("a transfer belongs to the window in which its last byte came", async () => {
  // Its first byte came in the older interval, its last in the newer.
  const across = { startedAt: 19_500, endedAt: 21_000, bytes: 1_000_000, open: false };
  const example = exampleWithTransfers([OLDER_TRANSFER, across]);
  const { inputs, predict } = spy();

  await ask(example, { predict });

  const transfers = inputs.map(scenario => scenario.linkTransfers).sort((left, right) => left[0].endedAt - right[0].endedAt);
  assert.deepEqual(transfers, [[OLDER_TRANSFER], [across]]);
});

test("finished transfers are the link's observations without any link sample", async () => {
  const example = exampleWithTransfers([OLDER_TRANSFER, NEWER_TRANSFER]);
  example.observations.link = [];

  const answer = await ask(example);

  assert.equal(answer.supportCount, 2, JSON.stringify(answer.unsupported));
  assert.deepEqual(spans(answer.support.map(entry => entry.window)), [[10_000, 20_000], [20_000, 30_000]]);
});

test("an interval with a link sample and no finished transfer is joined with the next older one",
  async () => {
    // The newer interval has the link sample of the example and a transfer that is still open.
    const example = exampleWithTransfers([OLDER_TRANSFER, OPEN_TRANSFER]);

    const answer = await ask(example);

    assert.deepEqual(spans(answer.support.map(entry => entry.window)), [[10_000, 30_000]],
      JSON.stringify(answer.unsupported));
  });

test("while no transfer is finished the link samples are the observations", async () => {
  const example = exampleWithTransfers([OPEN_TRANSFER]);
  const { inputs, predict } = spy();

  const answer = await ask(example, { predict });

  assert.equal(answer.supportCount, 2, JSON.stringify(answer.unsupported));
  const rates = inputs.map(scenario => scenario.linkReadings).sort((left, right) => left.lastValue - right.lastValue);
  assert.deepEqual(rates, example.observations.link.map(reading => rateSummaryOf([reading])));
});

test("a window without a transfer of its own keeps the input's transfers", async () => {
  const example = exampleWithTransfers([OLDER_TRANSFER, OPEN_TRANSFER]);
  const stated = { reason: "minimum-safe-delay", firstRequiredSegmentsSeconds: 5,
    firstRequiredServices: [{ service: "encoding", resource: "processor", track: "video" }] };
  example.observations.cuts = [{ clockEpoch: EPOCH, sentAt: 27_000, receivedAt: 527_000 },
    { clockEpoch: EPOCH, sentAt: 29_000, receivedAt: 529_000 }];
  example.observations.tracks = new Map([["video", [encoderReading(528_000, 8)]]]);
  const { inputs, predict } = spy();
  const { completionSupportOf } = await completion();

  await completionSupportOf({ input: example.input, predicted: stated, observations: example.observations, predict,
    turn: yieldTurn });

  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].linkTransfers, [OLDER_TRANSFER]);
});
