/**
 * @file The completion support as a waiting viewer's progress requests meet it (torrent-tv/meta#263): the reports
 * noted as cuts; the support made after the page was answered, in its own `completion support` line and in no answer;
 * a turn of the event loop before each scenario; one support at a time; scenarios only at twice the windows of the
 * action's last support begun; none for a kept result, an unsupported service, a replaced action or a viewer who left;
 * an error in it said in the log and harming nothing.
 *
 * The real manager answers with the real forecast (`support/forecast-state-scene.js`); the source statistics, the
 * encoder's readings and the page's reports are plain values, and no torrent is started. Every forecast run goes
 * through `globalThis.__predictSeen` (`support/predict-recorder.cjs`, registered by `support/captured-input.js` before
 * the forecast is loaded), so a run past the first of one request is a scenario's. The turns of the event loop the
 * proxy hands to the support are `setImmediate` of `node:timers/promises`, which a check holds through `turns`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import timersPromises from "node:timers/promises";
import { syncBuiltinESMExports } from "node:module";
import { copyOf } from "./support/captured-input.js";
import { linkSampleOf } from "./helpers/viewer-reports.js";
import { adoptSeek, SEEK_A, SEEK_B, SEEK_C, withSeek } from "./helpers/viewer-seeks.js";

const { waitingViewerScene } = await import("./support/forecast-state-scene.js");
const { packetRunFacts } = await import("./support/run-facts.js");
const { unboundedMemory } = await import("./support/memory-facts.js");
const { trackRateReadings } = await import("../../services/server/ViewerRequests.js");
const { rateSummaryOf, RateTrend, SessionRate } = await import("../../services/viewer/playback-readiness.js");
const { logger } = await import("../../utils/logger.js");
const READINESS = { RateTrend, SessionRate };

const EVENT = "first-required-fragments-processed";

/** A sample of one page fragment of 1,000,000 bytes, processed for 14 ms, buffered at the page time `bufferedAt`. */
function fragment(at, { id, bufferedAt }) {
  const age = at - bufferedAt;
  const common = { bytes: 1_000_000, elapsedMs: 20, fragmentId: id, fragmentSequence: 0, partIndex: null,
    fragmentStartSeconds: 0 };
  return { append: { ...common, ageMs: age, executeMs: 4 },
    parsed: { ...common, ageMs: age, parseElapsedMs: 5, bufferingElapsedMs: 5, bufferingAgeMs: age,
      eventAgesMs: { loadStart: age + 70, loadFirstByte: age + 50, loadEnd: age + 14, parseStart: age + 14,
        parseEnd: age + 4, bufferingStart: age + 4, bufferingEnd: age } } };
}

/** The page's append and fragment services of a report taken at the page time `at`, the soundtrack's none by default. */
function pageServices(at, fragments, soundtrackFragments = []) {
  const video = fragments.map(item => fragment(at, item));
  const audio = soundtrackFragments.map(item => fragment(at, item));
  const none = { bytes: 0, elapsedMs: 0, operations: 0, samples: [] };
  const media = list => list.length === 0 ? { ...none }
    : { bytes: 1_000_000 * list.length, elapsedMs: 20 * list.length, operations: list.length, samples: list };
  const tracks = part => ({ video: { init: { ...none }, media: media(video.map(item => item[part])) },
    audio: { init: { ...none }, media: media(audio.map(item => item[part])) } });
  return { appendService: tracks("append"), fragmentService: tracks("parsed") };
}

/** What the page's loader says of both streams' first pieces, the soundtrack's under its own address. */
function soundtrackDemand(sessionId, at) {
  const open = [`/transcode/${sessionId}/segment-00000.mp4`, `/transcode/${sessionId}/a/0/segment-00000.mp4`]
    .map(path => ({ id: `GET ${path} #1`, path, method: "GET", link: "media", attempt: 1, releasedAgeMs: 1000,
      receivedBytes: 0 }));
  const loading = { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 };
  return { available: true, snapshotAt: at, forwardLimitSeconds: 30,
    streams: { video: loading, audio: loading }, open, closed: [], cut: { open: 0, closed: 0 } };
}

/**
 * The turns of the event loop the proxy hands to the support, taken over before the manager is wired: real ones until
 * `held`, then each waits until the check releases it. `asked` counts them.
 */
function handedTurns(t) {
  const real = timersPromises.setImmediate;
  const turns = { held: false, asked: 0, waiting: [],
    releaseAll() { turns.held = false; for (const go of turns.waiting.splice(0)) go(); } };
  const mocked = t.mock.method(timersPromises, "setImmediate", (...args) => {
    turns.asked += 1;
    return turns.held ? new Promise(resolve => turns.waiting.push(resolve)) : real(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { turns.releaseAll(); mocked.mock.restore(); syncBuiltinESMExports(); });
  return turns;
}

/**
 * A waiting viewer whose picture's encoder, link, download and page are all measured. `request` moves time on by
 * 1.5 s, has the page report one more processed fragment and the encoder one more reading, and asks for progress;
 * `step` also lets what follows the answer settle. `sent` takes the page time of each report. `calls` takes each
 * forecast run: the first of a request is the forecast's, the rest are scenarios'. `hooks.answer` answers a run in
 * place of the forecast when it gives a value; it takes the run's number and the forecast, to be run. With a soundtrack the page reports its fragments too, and the encoder
 * readings are of both outputs running.
 */
function measuredScene(t, facts = {}) {
  const turns = handedTurns(t);
  const scene = waitingViewerScene(t, { fixedClock: true, ...facts });
  for (const level of ["warn", "error"]) t.mock.method(logger, level, message => { scene.lines.push(String(message)); });
  const { manager, session } = scene;
  manager.encodeInputs.admissionOf = () => ({ ...packetRunFacts().input, claimOf: () => ({ kind: "whole", bytes: 0 }) });
  manager.encodeInputs.memoryOf = () => unboundedMemory();
  manager.encodeOrchestrator.runningOutputs = () => [];
  const readings = [];
  manager.encodeRuns.speedReadingsOf = () => readings;
  const calls = [];
  const hooks = { onCall: null, answer: null };
  /* test-double: {"collaborator":"ViewerRequests foreground and completion-support predictor","reason":"unreachable-fault","evidence":"The composed private sayCompletionSupport passes the same wired predict to each scenario on frozen observations. The standalone completionSupportOf callback does not exercise manager logging or lifecycle; the real turn controls only between calls. No supported port forces a chosen valid-input call to throw or refuse, or interrupts inside that synchronous call.","preserves":"Unsubstituted foreground and scenario calculations, unchanged input capture, existing turn controls, real viewer ownership checks, and manager result, support counts and logs."} */
  globalThis.__predictSeen = (predict, input, observation) => {
    const seen = { input: copyOf(input), turned: calls.at(-1)?.turnedSince ?? false, turnedSince: false };
    calls.push(seen);
    setImmediate(() => { seen.turnedSince = true; });
    hooks.onCall?.(calls.length);
    seen.answer = hooks.answer?.(calls.length, () => predict(input, observation)) ?? predict(input, observation);
    return seen.answer;
  };
  t.after(() => { delete globalThis.__predictSeen; });

  const pageNow = () => performance.timeOrigin + performance.now();
  const sent = [];
  const fragments = [];
  let services = null;
  const scope = [...manager.outputs.values()].map(output => output.outputKey);
  const reading = (at, speed) => ({ speed, at, scopeOutputs: [...scope], workSeconds: 4,
    workingSeconds: 4 / speed, captureOwner: "proxy-encoder", captureClock: "performance",
    captureClockEpoch: performance.timeOrigin, captureStartedAtMonotonic: 1, captureCompletedAtMonotonic: 2 });
  const seeks = [SEEK_B, SEEK_C];
  let seekId = SEEK_A;
  const measured = {
    scene, calls, hooks, turns, sent, readings, reading,
    /** The playback readiness lines as the objects they state. */
    stated: () => scene.linesMatching(/^playback readiness /).map(line => JSON.parse(line.slice(line.indexOf("{")))),
    /** The `completion support` lines: the count of scenarios each says and the answer it carries. */
    supports: () => scene.linesMatching(/^completion support (?!failed )/).map(line => ({ line,
      scenarios: Number(/: (\d+) scenarios in /.exec(line)?.[1]), answer: JSON.parse(line.slice(line.indexOf("{"))) })),
    failures: () => scene.linesMatching(/^completion support failed /),
    partsLine: () => scene.linesMatching(/^readiness parts /).at(-1),
    /** The page reports: one more processed fragment since its last report. */
    report() {
      scene.advance(1500);
      const at = pageNow();
      fragments.push({ id: `fragment-${fragments.length + 1}`, bufferedAt: at - 500 });
      services = pageServices(at, fragments,
        facts.soundtrack ? fragments.map(({ id, bufferedAt }) => ({ id: `audio-${id}`, bufferedAt: bufferedAt - 100 })) : []);
      sent.push(at);
      scene.report({ ...services,
        ...(facts.soundtrack ? { requestDemand: soundtrackDemand(session.id, at) } : {}),
        seekId }, { link: 100, now: Date.now() });
    },
    /** The viewer seeks: a new action, whose reports name it. */
    seek(seconds) {
      seekId = seeks.shift();
      assert.deepEqual(adoptSeek(manager, "viewer", { id: seekId, positionSeconds: seconds }), { adopted: true });
    },
    request({ speed = 1, encoder = true } = {}) {
      measured.report();
      if (encoder) readings.push(reading(Date.now() - 500, speed));
      calls.length = 0;
      return scene.ask();
    },
    async step(facts) {
      const answer = await measured.request(facts);
      await scene.settle();
      return answer;
    },
    /** Another request with no new report; the forecast runs anew because the encoder's price moved. */
    async askAnew(price) {
      scene.setSpeed(price);
      calls.length = 0;
      const answer = await scene.ask();
      await scene.settle();
      return answer;
    },
    /** Lets the turn that has waited longest come, and what follows it. */
    async turn() {
      turns.waiting.shift()?.();
      await scene.settle();
    }
  };
  return measured;
}

/** A scene with two reports noted: one stretch of time between them. */
async function twoReports(t) {
  const measured = measuredScene(t);
  await measured.step({ speed: 1 });
  await measured.step({ speed: 2 });
  return measured;
}

test("the support line names the session, the consumer, the count and time of the scenarios and carries the support",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;

    await measured.step({ speed: 1 });

    const lines = measured.supports();
    assert.equal(lines.length, before + 1, "the support of two windows");
    const { line, answer } = lines.at(-1);
    assert.match(line, /^completion support aaaaaaaabbbbcccc consumer=viewer: 2 scenarios in \d+ms \{/);
    assert.equal(answer.event, EVENT);
    assert.deepEqual(answer.unsupported, []);
    assert.equal(answer.supportCount, 2);
    assert.ok(Number.isFinite(answer.pointSeconds), JSON.stringify(answer));
    assert.deepEqual(answer.support.map(entry => [entry.window.sentFrom, entry.window.sentTo])
      .sort((left, right) => left[0] - right[0]),
    [[measured.sent[0], measured.sent[1]], [measured.sent[1], measured.sent[2]]]);
    assert.equal(measured.calls.length, 3, "the forecast and one scenario per window");
  });

test("the time in the support line counts the scenarios with their turns of the event loop",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    measured.turns.held = true;
    const answered = measured.request({ speed: 1 });
    await measured.scene.settle();

    measured.scene.advance(700);
    await measured.turn();
    measured.scene.advance(700);
    await measured.turn();

    await answered;
    assert.match(measured.supports().at(-1)?.line ?? "", /: 2 scenarios in 1400ms /);
  });

test("the answer to the page has neither the support nor the list of services", { timeout: 10_000 },
  async t => {
    const measured = await twoReports(t);

    const answer = await measured.step({ speed: 1 });

    assert.equal(measured.calls.length, 3, "a support was made");
    assert.equal("completion" in answer.playbackReadiness, false);
    assert.equal("firstRequiredServices" in answer.playbackReadiness, false);
  });

test("the readiness lines carry nothing of the support", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);

  await measured.step({ speed: 1 });

  const stated = measured.stated().at(-1);
  assert.equal("completion" in stated, false);
  assert.equal("firstRequiredServices" in stated, false);
  assert.doesNotMatch(measured.partsLine(), /completion/);
});

test("the page is answered although the support's turn of the event loop does not come",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    measured.turns.held = true;

    const first = await measured.scene.outcome(measured.request({ speed: 1 }));

    assert.equal(first.pending, undefined, "the answer did not wait for the turn");
    assert.ok(first.value.playbackReadiness, JSON.stringify(first.value));
    assert.equal(measured.turns.waiting.length, 1, "a support waits for its turn");
    measured.scene.setSpeed(0.4);
    const second = await measured.scene.outcome(measured.scene.ask());
    assert.equal(second.pending, undefined);
    assert.notEqual(second.value.playbackReadiness.reason, "forecast-running");
  });

test("a fresh forecast made while a support is being made starts no second support",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;
    measured.turns.held = true;
    await measured.scene.outcome(measured.request({ speed: 1 }));
    const asked = measured.turns.asked;

    measured.scene.setSpeed(0.4);
    measured.calls.length = 0;
    const second = await measured.scene.outcome(measured.scene.ask());

    assert.equal(second.pending, undefined);
    assert.notEqual(second.value.playbackReadiness.reason, "forecast-running");
    assert.equal(measured.calls.length, 1, "a fresh forecast");
    assert.equal(measured.turns.asked, asked, "no second support");

    // Two more reports: twice the windows of the support still being made, which would run another.
    await measured.scene.outcome(measured.request({ speed: 1 }));
    await measured.scene.outcome(measured.request({ speed: 1 }));

    assert.equal(measured.turns.asked, asked, "none with twice the windows either");
    await measured.turn();
    await measured.turn();
    assert.equal(measured.supports().length, before + 1, "the first one ended and was said");
  });

/** One more report and request, and the number of scenarios they ran. */
async function scenariosOfNext(measured) {
  await measured.step({ speed: 1 });
  return measured.calls.length - 1;
}

test("supports of 1, 2, 3 and 4 joint windows run 1, 2, no and 4 scenarios and write three lines",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    // One report cuts no window.
    await measured.step({ speed: 1 });
    const before = measured.supports().length;

    const ran = [];
    for (let windows = 1; windows <= 4; windows += 1) ran.push(await scenariosOfNext(measured));

    assert.deepEqual(ran, [1, 2, 0, 4]);
    assert.deepEqual(measured.supports().slice(before).map(line => [line.scenarios, line.answer.supportCount]),
      [[1, 1], [2, 2], [4, 4]]);
  });

test("twenty fresh forecasts with 0 to 19 joint windows run 31 scenarios, for 1, 2, 4, 8 and 16 windows",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);

    const ran = [];
    for (let windows = 0; windows < 20; windows += 1) ran.push(await scenariosOfNext(measured));

    assert.deepEqual(ran, Array.from({ length: 20 }, (_, windows) => [1, 2, 4, 8, 16].includes(windows) ? windows : 0));
  });

/** A scenario's answer that leaves its support without a number. */
const REFUSED = Object.freeze({ reason: "service-not-advancing", firstRequiredSegmentsSeconds: null,
  firstRequiredServices: [] });

for (const [how, arm] of [
  ["with its line", () => {}],
  ["by an error", hooks => { hooks.onCall = count => { if (count === 2) throw new Error("the scenario broke"); }; }],
  ["refused by a scenario", hooks => { hooks.answer = count => count === 2 ? REFUSED : null; }]
]) {
  test(`after a support of two joint windows that ended ${how} neither two windows nor three run a scenario or write a line`,
    { timeout: 10_000 }, async t => {
      const measured = await twoReports(t);
      arm(measured.hooks);
      await measured.step({ speed: 1 });
      measured.hooks.onCall = null;
      measured.hooks.answer = null;
      const lines = measured.supports().length;
      const asked = measured.turns.asked;

      await measured.askAnew(0.4);
      assert.equal(measured.calls.length, 1, "the same two windows: the forecast alone");

      assert.equal(await scenariosOfNext(measured), 0, "three windows");
      assert.equal(measured.turns.asked, asked, "no scenario was given a turn");
      assert.equal(measured.supports().length, lines);
    });
}

test("after a support that ended unsaid the same windows of the same action run no scenario",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t, { soundtrack: true });
    await measured.step({ speed: 1 });
    await measured.step({ speed: 1 });
    measured.turns.held = true;
    await measured.scene.outcome(measured.request({ speed: 1 }));
    const { outputs } = measured.scene.manager;
    const sound = outputs.get("bbbbbbbbccccdddd");
    const lines = measured.supports().length;
    // The soundtrack's output is gone while the support waits for its turn, and is back after it.
    outputs.delete("bbbbbbbbccccdddd");
    await measured.turn();
    measured.turns.releaseAll();
    await measured.scene.settle();
    assert.equal(measured.supports().length, lines, "it ended with no line");
    outputs.set("bbbbbbbbccccdddd", sound);

    await measured.askAnew(0.4);

    assert.equal(measured.calls.length, 1, "the forecast alone");
    assert.equal(measured.supports().length, lines);
  });

test("the first support of a new action runs its scenarios although its windows are fewer than twice the last one's",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    await measured.step({ speed: 1 });
    assert.equal(measured.supports().at(-1)?.scenarios, 2, "a support of two windows");
    const lines = measured.supports().length;
    measured.seek(0);

    const ran = await scenariosOfNext(measured);

    assert.equal(ran, 3);
    assert.equal(measured.supports().length, lines + 1);
    assert.equal(measured.supports().at(-1).scenarios, 3);
  });

test("two seeks to one place are two actions: each has a support of its own, and the windows of the last one count for its own seek alone (AC 3.2)",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    await measured.step({ speed: 1 });
    const lines = measured.supports().length;
    const ran = [];

    for (let seek = 0; seek < 2; seek += 1) {
      measured.seek(0);
      ran.push(await scenariosOfNext(measured));
    }
    ran.push(await scenariosOfNext(measured));

    assert.deepEqual(ran, [3, 4, 0], "each seek's first support runs, and five windows are fewer than twice the second seek's four");
    assert.deepEqual(measured.supports().slice(lines).map(({ scenarios }) => scenarios), [3, 4]);
  });

test("one viewer's support being made does not stop another viewer's", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  const { manager, session } = measured.scene;
  manager.viewers.selectsFile("second", "torrent:abc", 0);
  const second = withSeek(manager.viewers.of(session, "second"));
  measured.turns.held = true;
  await measured.scene.outcome(measured.request({ speed: 1 }));
  assert.equal(measured.turns.waiting.length, 1, "the first viewer's support");

  measured.turns.held = false;
  // The page's report repeats the fragments it has stated, so its count of operations grows with them.
  const fragments = [];
  for (let report = 0; report < 2; report += 1) {
    measured.scene.advance(1500);
    fragments.push({ id: `second-${report}`, bufferedAt: performance.timeOrigin + performance.now() - 500 });
    second.linkSample(linkSampleOf(100));
    await measured.scene.pageReports(pageServices(performance.timeOrigin + performance.now(), fragments), "second");
    measured.readings.push(measured.reading(Date.now() - 500, 1));
    measured.calls.length = 0;
    const answer = await measured.scene.outcome(measured.scene.ask("second"));
    await measured.scene.settle();
    assert.equal(answer.pending, undefined);
  }

  assert.equal(measured.calls.length, 2, "the second viewer's forecast and its scenario");
});

test("ready, delay and reason are the forecast's own, and no scenario changes the forecast's input",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);

    const answer = await measured.step({ speed: 1 });

    const [forecast] = measured.calls;
    assert.equal(measured.calls.length, 3, "the scenarios ran");
    assert.deepEqual([answer.playbackReadiness.ready, answer.playbackReadiness.delaySeconds, answer.playbackReadiness.reason],
      [forecast.answer.ready, forecast.answer.delaySeconds, forecast.answer.reason]);
    for (const scenario of measured.calls.slice(1)) {
      assert.equal(scenario.input.tracks.length, forecast.input.tracks.length);
      assert.equal(scenario.input.positionSeconds, forecast.input.positionSeconds);
      assert.deepEqual(scenario.input.requestDemand, forecast.input.requestDemand);
    }
  });

test("each scenario runs in a turn of the event loop of its own", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);

  await measured.step({ speed: 1 });

  assert.equal(measured.calls.length, 3);
  assert.deepEqual(measured.calls.slice(1).map(call => call.turned), [true, true]);
});

test("a kept result runs no scenario and holds no support", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  await measured.step({ speed: 1 });
  assert.equal(measured.calls.length, 3, "the first answer ran the scenarios");
  measured.calls.length = 0;

  const answer = await measured.scene.ask();

  assert.equal(measured.calls.length, 0, "answered from the kept result");
  assert.equal("completion" in answer.playbackReadiness, false);
  assert.equal("firstRequiredServices" in answer.playbackReadiness, false);
});

test("an unsupported service is named in the support line and no scenario runs",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });

    await measured.step({ encoder: false });

    const { scenarios, answer } = measured.supports().at(-1) ?? {};
    assert.deepEqual(answer?.unsupported, [{ service: "encoding", resource: "processor",
      track: measured.scene.session.outputKey, term: "intrinsic-cost", reason: "no-matching-sample" }]);
    assert.equal(answer.supportCount, 0);
    assert.equal(scenarios, 0);
    assert.equal(measured.calls.length, 1, "the forecast alone");
    assert.equal(measured.turns.asked, 0);
  });

test("fragments the page holds are a support of 0 in the line with no scenario", { timeout: 10_000 },
  async t => {
    const measured = measuredScene(t);
    await measured.step({ speed: 1 });
    measured.scene.advance(1500);
    const at = performance.timeOrigin + performance.now();
    measured.scene.report({ bufferedAheadSec: 4,
      bufferedRanges: { video: [{ start: 0, end: 4 }] }, ...pageServices(at, [{ id: "held", bufferedAt: at - 500 }]) },
    { now: Date.now() });
    const asked = measured.turns.asked;

    await measured.scene.ask();
    await measured.scene.settle();

    const { scenarios, answer } = measured.supports().at(-1) ?? {};
    assert.equal(answer?.pointSeconds, 0, JSON.stringify(measured.supports()));
    assert.equal(answer.immediateProbability, 1);
    assert.equal(scenarios, 0);
    assert.equal(measured.turns.asked, asked, "no scenario was given a turn");
  });

test("the count in the line is of the scenarios that ran when one found an unsupported service",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    measured.hooks.answer = count => count === 2
      ? { reason: "service-not-advancing", firstRequiredSegmentsSeconds: null, firstRequiredServices: [] } : null;

    await measured.step({ speed: 1 });

    const { scenarios, answer } = measured.supports().at(-1) ?? {};
    assert.equal(answer?.unsupported[0]?.reason, "service-not-advancing", JSON.stringify(measured.supports()));
    assert.equal(scenarios, 1);
    assert.equal(measured.calls.length, 2, "no scenario after the one without support");
  });

test("a scenario that throws is said in the log and leaves the page's answer as it was",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;
    const unhandled = [];
    const note = error => { unhandled.push(error); };
    process.on("unhandledRejection", note);
    t.after(() => process.off("unhandledRejection", note));
    measured.hooks.onCall = count => { if (count === 2) throw new Error("the scenario\nbroke"); };

    const answer = await measured.step({ speed: 1 });

    assert.equal(answer.playbackReadiness.delaySeconds, measured.calls[0].answer.delaySeconds);
    assert.equal(answer.playbackReadiness.reason, measured.calls[0].answer.reason);
    assert.deepEqual(measured.failures(),
      ["completion support failed aaaaaaaabbbbcccc consumer=viewer: the scenario\\u000abroke"]);
    assert.equal(measured.supports().length, before, "no support is said for it");
    assert.deepEqual(unhandled, []);
  });

test("a support that failed does not keep the one of twice its windows from being made", { timeout: 10_000 },
  async t => {
    const measured = await twoReports(t);
    measured.hooks.onCall = count => { if (count === 2) throw new Error("the scenario broke"); };
    await measured.step({ speed: 1 });
    measured.hooks.onCall = null;
    await measured.step({ speed: 1 });
    const before = measured.supports().length;

    const ran = await scenariosOfNext(measured);

    assert.equal(ran, 4);
    assert.equal(measured.supports().length, before + 1);
  });

test("a seek before a scenario's turn comes leaves the answer given, runs no scenario and writes no line",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;
    measured.turns.held = true;
    const first = await measured.scene.outcome(measured.request({ speed: 1 }));
    assert.equal(first.pending, undefined, "the answer did not wait");
    measured.seek(12);

    await measured.turn();
    await measured.turn();

    assert.ok(first.value.playbackReadiness, JSON.stringify(first.value));
    assert.equal(measured.calls.length, 1, "the forecast alone");
    assert.equal(measured.supports().length, before);
  });

test("a seek while the scenarios run runs no further scenario and writes no line",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;
    measured.hooks.onCall = count => { if (count === 2) measured.seek(12); };

    const answer = await measured.step({ speed: 1 });

    assert.ok(answer?.playbackReadiness, JSON.stringify(answer));
    assert.equal(measured.calls.length, 2, "the forecast and the scenario the seek came in");
    assert.equal(measured.supports().length, before);
  });

test("a seek while the last scenario runs writes no line", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  const before = measured.supports().length;
  measured.hooks.onCall = count => { if (count === 3) measured.seek(12); };

  await measured.step({ speed: 1 });

  assert.equal(measured.calls.length, 3, "both scenarios ran");
  assert.equal(measured.supports().length, before);
});

test("a fresh forecast after a support that ended unsaid makes another", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  measured.turns.held = true;
  await measured.scene.outcome(measured.request({ speed: 1 }));
  measured.seek(12);
  await measured.turn();
  measured.turns.releaseAll();
  const before = measured.supports().length;

  await measured.step({ speed: 1 });

  assert.equal(measured.supports().length, before + 1);
});

test("a viewer who leaves while the scenarios run has no further scenario run and no line written",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const before = measured.supports().length;
    const { manager, session } = measured.scene;
    measured.hooks.onCall = count => {
      if (count === 2) manager.viewers.leaves(session, "viewer");
    };

    const answer = await measured.step({ speed: 1 });

    assert.ok(answer?.playbackReadiness, JSON.stringify(answer));
    assert.equal(measured.calls.length, 2);
    assert.equal(measured.supports().length, before);
  });

test("the line is written again for a new action whose list and count are the same",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });
    const lines = measured.supports().length;
    const last = measured.supports().at(-1);
    measured.seek(0);

    await measured.step({ encoder: false });

    assert.equal(measured.supports().length, lines + 1);
    const next = measured.supports().at(-1);
    assert.deepEqual([next.scenarios, next.answer.unsupported], [last.scenarios, last.answer.unsupported]);
  });

test("a support that ran a scenario writes its line although its services and count of scenarios are the last line's",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ speed: 1 });
    measured.hooks.answer = count => count === 2 ? REFUSED : null;
    await measured.step({ speed: 1 });
    const lines = measured.supports().length;
    const last = measured.supports().at(-1);

    // Two windows: the first scenario refuses as the one window's did.
    await measured.step({ speed: 1 });

    assert.equal(measured.supports().length, lines + 1);
    const next = measured.supports().at(-1);
    assert.deepEqual([next.scenarios, next.answer.unsupported.map(entry => entry.reason)],
      [last.scenarios, last.answer.unsupported.map(entry => entry.reason)]);
  });

test("a support that ran no scenario writes no line when the action and the services are the last line's",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });
    const lines = measured.supports().length;
    assert.ok(lines > 0, "a support was said");

    await measured.step({ encoder: false });

    assert.equal(measured.calls.length, 1, "a fresh forecast");
    assert.equal(measured.supports().length, lines);
  });

/** A report that says what the page holds of the picture, in seconds from the start of the film. */
async function reportHeld(measured, seconds) {
  measured.scene.advance(1500);
  const at = performance.timeOrigin + performance.now();
  measured.scene.report({ bufferedAheadSec: seconds,
    bufferedRanges: { video: seconds > 0 ? [{ start: 0, end: seconds }] : [] },
    ...pageServices(at, [{ id: `held-${at}`, bufferedAt: at - 500 }]) }, { now: Date.now() });
}

/** A report that says the page holds the first fragments, and the request after it: a support with no scenario. */
async function askWithFragmentsHeld(measured) {
  await reportHeld(measured, 4);

  await measured.scene.ask();
  await measured.scene.settle();
}

test("a support that ran no scenario writes its line after a line that had scenarios", { timeout: 10_000 },
  async t => {
    const measured = await twoReports(t);
    assert.deepEqual([measured.supports().at(-1)?.scenarios, measured.supports().at(-1)?.answer.unsupported], [1, []]);
    const lines = measured.supports().length;

    await askWithFragmentsHeld(measured);

    assert.equal(measured.supports().length, lines + 1);
    assert.deepEqual([measured.supports().at(-1).scenarios, measured.supports().at(-1).answer.unsupported], [0, []]);
  });

test("a support that ran no scenario and one that ran one each write their line after the other",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ speed: 1 });
    await askWithFragmentsHeld(measured);
    const lines = measured.supports().length;
    assert.deepEqual([measured.supports().at(-1)?.scenarios, measured.supports().at(-1)?.answer.unsupported], [0, []]);
    // The page holds nothing again.
    await reportHeld(measured, 0);

    await measured.step({ speed: 1 });

    assert.equal(measured.supports().length, lines + 1, "the scenarios' line after the one without any");
    assert.ok(measured.supports().at(-1).scenarios > 0, measured.supports().at(-1).line);
    assert.deepEqual(measured.supports().at(-1).answer.unsupported, []);

    await askWithFragmentsHeld(measured);

    assert.equal(measured.supports().length, lines + 2, "the line without scenarios after theirs");
    assert.equal(measured.supports().at(-1).scenarios, 0);
  });

test("the line is written when only the list of unsupported services changes",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    // A reading taken before the first report: the encoder is measured, in no window.
    measured.readings.push(measured.reading(Date.now(), 1));
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });
    assert.deepEqual(measured.supports().at(-1)?.answer.unsupported.map(entry => [entry.service, entry.reason]),
      [["encoding", "no-shared-window"]]);
    const lines = measured.supports().length;
    measured.readings.push(measured.reading(Date.now() - 500, 1));

    await measured.askAnew(0.4);

    assert.equal(measured.supports().length, lines + 1);
    assert.deepEqual(measured.supports().at(-1).answer.unsupported, []);
  });

test("a soundtrack output that goes while the support is made runs no scenario and writes no line",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t, { soundtrack: true });
    await measured.step({ speed: 1 });
    await measured.step({ speed: 1 });
    const before = measured.supports().length;
    measured.turns.held = true;
    const first = await measured.scene.outcome(measured.request({ speed: 1 }));
    assert.equal(first.pending, undefined, "the answer did not wait");
    assert.equal(measured.turns.waiting.length, 1, "a support waits for its turn");

    measured.scene.manager.outputs.delete("bbbbbbbbccccdddd");
    await measured.turn();

    assert.ok(first.value.playbackReadiness, JSON.stringify(first.value));
    assert.equal(measured.calls.length, 1, "the forecast alone");
    assert.equal(measured.supports().length, before);
  });

test("a report whose capture is of another action cuts no window", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  const { scene, readings, reading } = measured;
  scene.advance(1500);
  scene.report({ sessionId: "another-session" }, { now: Date.now() });
  readings.push(reading(Date.now() - 500, 1));
  await scene.ask();
  await scene.settle();

  await measured.step({ speed: 1 });

  assert.equal(measured.supports().at(-1)?.answer.supportCount, 2, JSON.stringify(measured.supports().at(-1)));
});

test("a report that names the seek before the adopted one cuts no window, and the next one of the adopted seek does (AC 3.2)",
  { timeout: 10_000 }, async t => {
    const measured = await twoReports(t);
    const { scene, readings, reading } = measured;
    measured.seek(0);
    scene.advance(1500);
    scene.report({ seekId: SEEK_A }, { now: Date.now() });
    readings.push(reading(Date.now() - 500, 1));
    await scene.ask();
    await scene.settle();

    await measured.step({ speed: 1 });

    assert.equal(measured.supports().at(-1)?.answer.supportCount, 2, JSON.stringify(measured.supports().at(-1)));
  });

test("an observation that finished after the report was received is in no window of that report",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ speed: 1 });
    const { scene, readings, reading } = measured;
    measured.report();
    scene.advance(1000);
    readings.push(reading(Date.now() - 100, 1));

    await scene.ask();
    await scene.settle();

    const { answer } = measured.supports().at(-1) ?? {};
    assert.equal(answer?.unsupported.find(entry => entry.service === "encoding")?.reason, "no-shared-window",
      JSON.stringify(answer));
  });

test("the kept result holds no list of services", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  const kept = t.mock.method(measured.scene.manager.viewerPlaybackState, "finishForecast");

  await measured.step({ speed: 1 });

  assert.equal(kept.mock.callCount(), 1);
  assert.equal("firstRequiredServices" in kept.mock.calls[0].arguments[3].predicted, false);
});

test("the line is written when only the reason of an unsupported service changes", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);
  // The forecast itself has no answer, so no scenario runs.
  const refused = reason => (count, forecast) => count === 1
    ? { ...forecast(), reason, firstRequiredServices: undefined } : null;
  measured.hooks.answer = refused("service-not-advancing");
  await measured.step({ speed: 1 });
  const lines = measured.supports().length;
  measured.hooks.answer = refused("source-input-ranges-unavailable");

  await measured.step({ speed: 1 });

  assert.equal(measured.supports().length, lines + 1);
  assert.equal(measured.supports().at(-1).scenarios, 0);
  assert.equal(measured.supports().at(-1).answer.unsupported[0].reason, "source-input-ranges-unavailable");
});

test("the line is written when a service goes from unmeasured to measured in no window",
  { timeout: 10_000 }, async t => {
    const measured = measuredScene(t);
    await measured.step({ encoder: false });
    await measured.step({ encoder: false });
    const lines = measured.supports().length;
    measured.readings.push(measured.reading(Date.now() - 60_000, 1));

    await measured.askAnew(0.4);

    assert.equal(measured.supports().length, lines + 1);
    assert.equal(measured.supports().at(-1).answer.supportCount, 0);
  });

test("a request of a consumer the output has no viewer for is answered", { timeout: 10_000 }, async t => {
  const measured = await twoReports(t);

  const answer = await measured.scene.ask("nobody");

  assert.ok(answer?.playbackReadiness, JSON.stringify(answer));
});

test("the viewer keeps when each capture was received, and that one of a first synchronization came at no known time (AC 3.2)",
  { timeout: 10_000 }, t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const receivedAt = () => scene.viewer.linkReading().bufferCaptureReceivedAt;
    scene.advance(1000);
    scene.report();
    assert.equal(receivedAt(), Date.now());

    scene.advance(1000);
    scene.report({}, { receivedAt: null });
    assert.equal(receivedAt(), null);

    scene.advance(1000);
    scene.report();
    assert.equal(receivedAt(), Date.now());
  });

test("a report of a first synchronization, written long before it came, is no pair of the two clocks; the next report is (AC 3.2)",
  { timeout: 10_000 }, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true });
    const cuts = () => scene.manager.viewerPlaybackState
      .rateState(scene.viewer, scene.session, READINESS, scene.manager.lookaheadSeconds).cuts.map(({ sentAt, receivedAt }) => receivedAt - sentAt);
    await scene.ask();
    const [together] = cuts();
    scene.advance(60_000);
    const written = scene.reportBody();
    scene.advance(40_000);
    scene.viewer.report(written, Date.now(), null);
    await scene.ask();
    assert.deepEqual(cuts().filter(apart => Math.abs(apart - together) > 1), [], "a pair 40 s apart would shift every service of the page");
    scene.advance(1_000);
    scene.report();
    await scene.ask();
    const last = cuts().at(-1);
    assert.ok(Math.abs(last - together) <= 1, String(last - together));
    assert.equal(cuts().length, 2);
  });

test("the encoder's readings the track's rate summarizes are handed on, and none with a projected seed",
  () => {
    const scoped = (at, outputs) => ({ speed: 1, at, scopeOutputs: outputs });
    const readings = [scoped(10, ["a"]), scoped(20, ["a", "b"]), scoped(30, ["b", "a"])];

    const measured = trackRateReadings(readings, { predicted: 2, projected: 2 }, 100, { rateSummaryOf, RateTrend });
    const seeded = trackRateReadings([], { predicted: 2, projected: 2 }, 100, { rateSummaryOf, RateTrend });

    assert.deepEqual(measured.readings, [readings[1], readings[2]]);
    assert.deepEqual(seeded.readings, []);
    const unscoped = trackRateReadings([{ speed: 1, at: 10 }], { predicted: 2, projected: 2 }, 100,
      { rateSummaryOf, RateTrend });
    assert.deepEqual(unscoped.readings, []);
  });
