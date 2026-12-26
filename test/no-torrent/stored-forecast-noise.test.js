/**
 * @file The table of the leaves of the start forecast's input that do not end a kept result (torrent-tv/meta#539, AC-7, design "The
 * forecast's inputs: the read rule"). A leaf is a mark only if `predict` reads it and it is a fact of the viewing; every other leaf is noise
 * in one of four classes, and a leaf in no class is a mark. `services/viewer/stored-forecast.js` holds the table as `NOISE_RULES`:
 *
 *   { leaf: "requestDemand.report.open[].attempt", class: "not-read", anchor: "not read by predict: request-demand.js:73" }
 *
 * `leaf` is the leaf's path from the input's root, as the design writes it: `[]` for an array index, `*` for any one name, and a rule
 * covers its leaf and everything below it. `class` is `not-read` (`predict` never reads it), `age` (the clock age of an event the marks
 * identify), `progress` (a rate or progress the forecast extrapolates over its stated wait) or `bound` (the proxy's room, which the forecast
 * reads only to compare it with the stock of its own result). `anchor` is the comment: for `not-read`
 * it holds the words "not read by predict" and the file and line of the validation or of the nearest read.
 *
 * The input is the real one: the scene of `forecast-state-scene.js` is asked once, and the input is captured where the manager calls
 * `predict` (`support/predict-recorder.cjs`, `support/captured-input.js`). A `not-read` leaf changed alone must leave `predict`'s answer
 * deep-equal, and a recording proxy over the input of the scene's runs must show it is never read. No torrent is started.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { capturedScene, changedAt, copyOf, leavesOf, recording } from "./support/captured-input.js";

const AC = {};
const AC9 = {};
const CLASSES = new Set(["not-read", "age", "progress", "bound"]);

/** The answer without the evidence `demand.report.cut`, which echoes the page's own statement of what it cut. */
function withoutCutEcho(answer) {
  if (!answer?.demand?.report) return answer;
  const { cut: _cut, ...report } = answer.demand.report;
  return { ...answer, demand: { ...answer.demand, report } };
}

async function stored() {
  const module = await import("../../services/viewer/stored-forecast.js");
  assert.ok(Array.isArray(module.NOISE_RULES) && module.NOISE_RULES.length > 0,
    "stored-forecast.js exports no NOISE_RULES: nothing says which leaf of the input is noise, in which class, and why");
  return module;
}

/** Whether `rule` covers the leaf: its steps are the leaf's first steps, `*` standing for any one name. */
function covers(rule, notation) {
  const wanted = rule.leaf.split(".");
  const got = notation.split(".");
  // A rule that names an array covers its entries: `tracks[].readySegmentIndices` covers `tracks[].readySegmentIndices[]`.
  return wanted.length <= got.length && wanted.every((step, index) => step === "*" || step === got[index] ||
    (index === wanted.length - 1 && got[index] === `${step}[]`));
}

/** The class of the one rule that covers the leaf, or null; two rules of different classes are a defect. */
function classOf(rules, notation) {
  const classes = new Set(rules.filter(rule => covers(rule, notation)).map(rule => rule.class));
  assert.ok(classes.size <= 1, `${notation} is covered by rules of two classes: ${[...classes].join(", ")}`);
  return classes.size === 1 ? [...classes][0] : null;
}

/**
 * A page report that states what the film's start needs, as the page sends it in the field: the fragment's own request, a release
 * and a log post open, and finished requests of each of them, so that every leaf of the demand exists, the entries of the page's own
 * `other` requests and of the closed requests nothing is sized from included (the forecast's input holds none of those).
 */
function reportWithClosedRequest(scene, revision, { fragmentBytes = 1_000 } = {}) {
  const path = id => `/transcode/${scene.session.id}/segment-0000${id}.mp4`;
  const entry = (id, extra) => ({ id: `GET ${path(id)} #1`, path: path(id), method: "GET", link: "media", attempt: 1,
    releasedAgeMs: 900, receivedBytes: id === 0 ? fragmentBytes : 2_000, ...extra });
  const post = (route, attempt, extra) => ({ id: `POST ${route} #${attempt}`, path: route, method: "POST", link: "control", attempt,
    releasedAgeMs: 400, receivedBytes: 0, ...extra });
  // A release is a control request the proxy does not size itself, so its closed twin is in the forecast's input.
  const release = `/api/transcode-sessions/${scene.session.id}/release`;
  scene.report({ capture: { revision, at: scene.capturedAt }, requestDemand: { available: true, epoch: String(performance.timeOrigin),
    snapshotAt: performance.timeOrigin + performance.now(), forwardLimitSeconds: 30,
    streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 900 }, audio: null },
    open: [entry(0), post(release, 2), post("/api/client-logs", 2)],
    closed: [entry(1, { outcome: "completed", closedAgeMs: 300 }), post(release, 1, { outcome: "completed", closedAgeMs: 200 }),
      post("/api/client-logs", 1, { outcome: "completed", closedAgeMs: 250 })],
    cut: { open: 0, closed: 0 } } });
}

/** The scene's runs: a waiting viewer asked three times while the encoder makes pieces and the page reports; every input is captured. */
async function realRuns(t) {
  const { scene, calls, predict } = capturedScene(t);
  scene.gate.ranges = [{ start: 0, end: 10_000_000, availableAt: Date.now() + 3_000 },
    { start: 10_000_000, end: 20_000_000, availableAt: null }];
  reportWithClosedRequest(scene, 100);
  scene.made(2);
  await scene.ask();
  scene.advance(1_000);
  reportWithClosedRequest(scene, 101);
  scene.made(3);
  await scene.ask();
  scene.advance(1_000);
  scene.made(4);
  await scene.ask();
  assert.ok(calls.length >= 2, "the scene's requests reached `predict`");
  const input = calls[0];
  const leaves = leavesOf(input).filter(leaf => typeof leaf.value !== "function" && !(leaf.value instanceof Map));
  assert.ok(leaves.length > 200, `the real input has ${leaves.length} leaves`);
  // The scene has no live encoder run, so its input has no range of one; a range of the production shape (`{ start, end }`,
  // `ViewerRequests` `processingRanges`) is added to a copy, for the leaves a rule may cover.
  const withRun = copyOf(input);
  withRun.tracks[0].processingRanges = [{ start: 0, end: 4 }];
  const coverage = [...leavesOf(input), ...leavesOf(withRun).filter(leaf => leaf.notation.startsWith("tracks[].processingRanges"))];
  return { scene, calls, predict, input, leaves, coverage };
}

/**
 * What the design says of each leaf of the real input, first match wins: a class, `mark` (a rule must NOT cover it) or `any` (the
 * design names no class and the check says nothing). A leaf no entry names is listed in the diagnostic of the last check.
 */
const DESIGN = [
  ["now", "progress"],
  ["linkReadings", "progress"],
  ["linkTransfers", "progress"],
  ["bufferLimitSeconds", "not-read"],
  ["requestDemand.capture.revision", "not-read"],
  ["requestDemand.capture.startedAt", "not-read"],
  ["requestDemand.capture.completedAt", "not-read"],
  ["requestDemand.capture.epoch", "mark"],
  ["requestDemand.capture.generation", "mark"],
  ["requestDemand.capture", "any"],
  ["requestDemand.controlAnswerBytes", "progress"],
  ["requestDemand.report.snapshotAt", "not-read"],
  ["requestDemand.report.cut.closed", "not-read"],
  ["requestDemand.report.open[].attempt", "not-read"],
  ["requestDemand.report.open[].releasedAgeMs", "age"],
  ["requestDemand.report.open[].receivedBytes", "progress"],
  ["requestDemand.report.open[]", "mark"],
  ["requestDemand.report.closed[].attempt", "not-read"],
  ["requestDemand.report.closed[].link", "not-read"],
  ["requestDemand.report.closed[].releasedAgeMs", "not-read"],
  ["requestDemand.report.closed[].closedAgeMs", "age"],
  ["requestDemand.report.closed[].id", "any"],
  ["requestDemand.report.closed[]", "mark"],
  ["requestDemand.report.streams.*.releasedAgeMs", "age"],
  ["requestDemand.report.streams", "mark"],
  ["requestDemand.report", "mark"],
  ["requestDemand.receivedAtAgeMs", "age"],
  ["requestDemand.outputs", "mark"],
  ["sources[].downloadRateReadings", "progress"],
  ["sources[].tailRateReadings", "progress"],
  // Not read: the recording proxy shows predict never reads them (the rates are read from the readings, the clocks of a reading
  // and of the arrival forecast say nothing predict uses).
  ["sources[].downloadRateSummaries", "not-read"],
  ["sources[].capture", "not-read"],
  ["sources[].downloadForecast.measuredAt", "progress"],
  ["sources[].downloadForecast.plannedBytes", "progress"],
  ["sources[].downloadForecast.capture", "not-read"],
  ["sources[].downloadForecast.ranges[].availableAt", "progress"],
  ["sources[]", "mark"],
  // The browser services of a track, in the shape a report gives them: `{ media: { samples: [...] }, epoch, epochStartedAt, snapshotAt,
  // receivedAt }` (one name for the kind, `media`; `browserAppends` is the page's whole report, `video.media.samples`, one more).
  // The report's own times change with every accepted report and predict never reads them; the ages of a sample grow with the clock.
  ["tracks[].appendService.snapshotAt", "not-read"],
  ["tracks[].appendService.receivedAt", "not-read"],
  ["tracks[].appendService.epochStartedAt", "not-read"],
  ["tracks[].fragmentService.snapshotAt", "not-read"],
  ["tracks[].fragmentService.receivedAt", "not-read"],
  ["tracks[].fragmentService.epochStartedAt", "not-read"],
  ["tracks[].appendService.*.samples[].ageMs", "age"],
  ["tracks[].fragmentService.*.samples[].ageMs", "age"],
  ["tracks[].fragmentService.*.samples[].bufferingAgeMs", "age"],
  ["tracks[].fragmentService.*.samples[].eventAgesMs", "age"],
  ["tracks[].browserAppends.*.*.samples[].ageMs", "age"],
  // What predict reads of a sample, and is a fact of the viewing.
  ["tracks[].appendService.*.samples[].bytes", "mark"],
  ["tracks[].appendService.*.samples[].elapsedMs", "mark"],
  ["tracks[].appendService.*.samples[].fragmentSequence", "mark"],
  ["tracks[].appendService.*.samples[].partIndex", "mark"],
  ["tracks[].fragmentService.*.samples[].bytes", "mark"],
  ["tracks[].fragmentService.*.samples[].elapsedMs", "mark"],
  ["tracks[].fragmentService.*.samples[].fragmentId", "mark"],
  ["tracks[].fragmentService.*.samples[].fragmentSequence", "mark"],
  ["tracks[].fragmentService.*.samples[].partIndex", "mark"],
  ["tracks[].fragmentService.*.samples[].parseElapsedMs", "mark"],
  ["tracks[].fragmentService.*.samples[].bufferingElapsedMs", "mark"],
  ["tracks[].browserAppends.*.*.samples[].fragmentId", "mark"],
  // `tracks[].appendService.epoch`, the totals, `executeMs` and the rest of the browser services are named by no entry: the
  // diagnostic of the last check lists them if no rule does.
  ["tracks[].processedSeconds", "progress"],
  ["tracks[].processingRanges[].end", "progress"],
  ["tracks[].processingRanges[].start", "mark"],
  ["tracks[].readings", "progress"],
  ["tracks[].geometry", "progress"],
  ["tracks[].readySegmentIndices", "progress"],
  ["tracks[].segmentSizesBytes", "progress"],
  ["tracks[].capture", "not-read"],
  ["tracks[].processor", "any"],
  ["tracks[].readingScope", "any"],
  ["tracks[].clientRanges", "mark"],
  ["tracks[].segments", "mark"],
  ["tracks[].id", "mark"],
  ["tracks[].sourceIds", "mark"],
  ["tracks[].runs", "mark"],
  ["tracks[].tailSegments", "mark"],
  ["tracks[].durationSeconds", "mark"],
  ["tracks[].segmentCount", "mark"],
  ["positionSeconds", "mark"],
  ["bufferedAheadSeconds", "mark"],
  ["durationSeconds", "mark"],
  ["reserveSeconds", "mark"],
  ["lookaheadSeconds", "mark"],
  ["requiredAudio", "mark"],
  ["sourceStorageBytes", "bound"],
  ["resources", "mark"]
];

const designOf = notation => DESIGN.find(([leaf]) => covers({ leaf }, notation))?.[1] ?? null;

test("every noise rule has a leaf, a class of the four and an anchor; a not-read rule's anchor says where it was read", AC, async () => {
  const { NOISE_RULES } = await stored();
  for (const rule of NOISE_RULES) {
    assert.equal(typeof rule.leaf, "string", JSON.stringify(rule));
    assert.ok(rule.leaf.length > 0, "a rule names its leaf");
    assert.ok(CLASSES.has(rule.class), `${rule.leaf} has the class ${rule.class}: not-read, age, progress or bound`);
    assert.equal(typeof rule.anchor, "string", `${rule.leaf} has an anchor`);
    assert.ok(rule.anchor.trim().length > 0, `${rule.leaf} has an anchor`);
    if (rule.class === "not-read") {
      assert.match(rule.anchor, /not read by predict/, `${rule.leaf}: the anchor of a not-read rule says so`);
      assert.match(rule.anchor, /[\w-]+\.js:\d+/, `${rule.leaf}: and names the file and line of the validation or of the nearest read`);
    }
  }
  assert.equal(new Set(NOISE_RULES.map(rule => rule.leaf)).size, NOISE_RULES.length, "a leaf is named by one rule");
});

test("the table holds the entries of the design: each leaf of the real input is in the class the design gives it, and a mark has no rule", async t => {
  const { NOISE_RULES } = await stored();
  const { leaves, coverage } = await realRuns(t);
  const wrong = [];
  for (const { notation } of new Map(leaves.map(leaf => [leaf.notation, leaf])).values()) {
    const wanted = designOf(notation);
    if (wanted === null || wanted === "any") continue;
    const got = classOf(NOISE_RULES, notation);
    if (got !== (wanted === "mark" ? null : wanted)) wrong.push(`${notation}: the design says ${wanted}, the table says ${got ?? "mark"}`);
  }
  assert.deepEqual(wrong, [], "leaves in another class than the design gives them");
  // A rule that matches no leaf of the real input is dead: its pattern is of the wrong depth or names a leaf that is not there.
  const dead = NOISE_RULES.filter(rule => !coverage.some(leaf => covers(rule, leaf.notation))).map(rule => rule.leaf);
  assert.deepEqual(dead, [], "rules that match no leaf of the real input (a wrong depth, a wrong name)");
  const required = ["requestDemand.capture.revision", "requestDemand.capture.startedAt", "requestDemand.capture.completedAt",
    "requestDemand.report.snapshotAt", "requestDemand.report.open[].attempt", "requestDemand.report.closed[].attempt",
    "requestDemand.report.closed[].link", "requestDemand.report.closed[].releasedAgeMs", "requestDemand.report.cut.closed", "bufferLimitSeconds",
    "sources[].capture", "sources[].downloadForecast.capture", "sources[].downloadRateSummaries",
    "tracks[].capture", "tracks[].appendService.snapshotAt", "tracks[].appendService.receivedAt", "tracks[].appendService.epochStartedAt",
    "tracks[].fragmentService.snapshotAt", "tracks[].fragmentService.receivedAt", "tracks[].fragmentService.epochStartedAt"];
  for (const leaf of required) {
    assert.equal(classOf(NOISE_RULES, leaf), "not-read", `${leaf} is a not-read entry of the table`);
  }
  for (const leaf of ["tracks[].appendService.media.samples[].ageMs", "tracks[].fragmentService.media.samples[].ageMs",
    "tracks[].fragmentService.media.samples[].bufferingAgeMs", "tracks[].fragmentService.media.samples[].eventAgesMs.loadEnd",
    "tracks[].browserAppends.video.media.samples[].ageMs"]) {
    assert.equal(classOf(NOISE_RULES, leaf), "age", `${leaf} is an age entry of the table (the sample of the real shape)`);
  }
});

test("a not-read leaf changed alone leaves predict's answer deep-equal, and the recording proxy shows it is never read", AC, async t => {
  const { NOISE_RULES } = await stored();
  const { calls, predict, leaves } = await realRuns(t);
  const rules = NOISE_RULES.filter(rule => rule.class === "not-read");
  assert.ok(rules.length > 0, "the table has not-read rules");
  const reads = new Set();
  for (const input of calls) predict(recording(copyOf(input), reads));
  const checked = [];
  for (const { path, notation } of leaves) {
    const rule = rules.find(entry => covers(entry, notation));
    if (!rule) continue;
    checked.push(notation);
    // The one leaf the forecast copies into the evidence `demand.report.cut` (a spread of the page's `cut`): it is read for that echo only,
    // and the echo is not a part of the answer the kept result is true of (the next test says which parts).
    if (notation !== "requestDemand.report.cut.closed") {
      assert.ok(!reads.has(notation), `${notation} is read by predict, yet ${rule.leaf} lists it as not read (${rule.anchor})`);
    }
    for (const input of calls) {
      const before = predict(copyOf(input));
      const after = predict(changedAt(input, path));
      assert.deepEqual(withoutCutEcho(after), withoutCutEcho(before), `${notation}: the answer of predict changes with a leaf listed as not read`);
    }
  }
  assert.ok(checked.length >= 9, `${checked.length} leaves were checked`);
});

test("a leaf in a class does not end a kept result and a leaf in no class does, the made pieces and the arrival times aside", AC, async t => {
  const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
  const { input, leaves } = await realRuns(t);
  const kept = { beganAt: 0, marks: forecastMarks(input), predicted: { delaySeconds: 1_000 } };
  const wrong = [];
  for (const { path, notation, value } of leaves) {
    const klass = classOf(NOISE_RULES, notation);
    // Whether a piece has an arrival time is a mark, and when it comes is not; the made pieces end the result when one is lost.
    const known = notation === "sources[].downloadForecast.ranges[].availableAt" && value === null;
    const made = notation.startsWith("tracks[].readySegmentIndices");
    const ends = !stillTrue(kept, forecastMarks(changedAt(input, path)), 1).ok;
    const expected = klass === null || known || made;
    if (ends !== expected) wrong.push(`${notation}: ${klass ?? "no class"}, the result ${ends ? "ends" : "is kept"}`);
  }
  assert.deepEqual(wrong, [], "a leaf of a class that ends the result, or a leaf of no class that does not");
});

test("a leaf that no rule names is a mark, and the leaves of the real input that nothing names are listed", AC, async t => {
  const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
  const { input, leaves } = await realRuns(t);
  const kept = { beganAt: 0, marks: forecastMarks(input), predicted: { delaySeconds: 1_000 } };
  for (const gained of [{ someFutureFact: 1 }, { tracks: [{ ...input.tracks[0], anotherFutureFact: { nested: "a" } }] },
    { requestDemand: { ...input.requestDemand, report: { ...input.requestDemand.report, aFutureLeaf: 1 } } }]) {
    assert.equal(stillTrue(kept, forecastMarks({ ...input, ...gained }), 1).ok, false, `a leaf the table does not name ends the result: ${Object.keys(gained)}`);
  }
  // A leaf that is neither one the design knows as a mark or a noise nor in a rule is a new leaf: seen here, not failed on.
  const unlisted = [...new Set(leaves.filter(({ notation }) => designOf(notation) === null && classOf(NOISE_RULES, notation) === null)
    .map(leaf => leaf.notation))];
  t.diagnostic(unlisted.length === 0 ? "every leaf of the real input is named by the design or by a rule"
    : `leaves of the real input that neither the design nor a rule names (they are marks): ${unlisted.join(", ")}`);
  assert.ok(Array.isArray(unlisted));
  assert.equal(isDeepStrictEqual(forecastMarks(input), forecastMarks(copyOf(input))), true, "a copy of the input has the same marks");
});

test("requestDemand.report.cut.closed is a not-read entry, changed alone it ends no kept result and leaves ready, delaySeconds and reason equal; cut.open still ends it",
  AC9, async t => {
    const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
    const rule = NOISE_RULES.find(entry => entry.leaf === "requestDemand.report.cut.closed");
    assert.ok(rule, "the table has the entry requestDemand.report.cut.closed");
    assert.equal(rule.class, "not-read");
    assert.match(rule.anchor, /not read by predict/);
    assert.match(rule.anchor, /closedCut/, "the anchor says what the leaf words");
    assert.match(rule.anchor, /[\w-]+\.js:\d+/);
    // A report whose fragment request has received less than the fragment holds, so that the demand is available and has its echo.
    const { scene, calls, predict } = capturedScene(t);
    reportWithClosedRequest(scene, 100, { fragmentBytes: 50 });
    await scene.ask();
    const input = calls[0];
    const kept = { beganAt: 0, marks: forecastMarks(input), predicted: { delaySeconds: 1_000 } };
    const at = name => ["requestDemand", "report", "cut", name];
    assert.equal(stillTrue(kept, forecastMarks(changedAt(input, at("closed"))), 1).ok, true, "cut.closed alone does not end the result");
    assert.equal(stillTrue(kept, forecastMarks(changedAt(input, at("open"))), 1).ok, false, "cut.open alone ends it: it makes the demand unavailable");
    for (const call of calls) {
      const before = predict(copyOf(call));
      const after = predict(changedAt(call, at("closed")));
      for (const field of ["ready", "delaySeconds", "reason"]) assert.equal(after[field], before[field], field);
      assert.deepEqual(withoutCutEcho(after), withoutCutEcho(before), "every field of the answer, the echo of the cut aside");
      assert.equal(after.demand?.report?.cut?.closed, call.requestDemand.report.cut.closed + 1_000,
        `the echo is what the page stated (${after.reason})`);
    }
  });

test("the size of the proxy's latest progress answer is noise of class progress: changed alone it ends no kept result",
  async t => {
    const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
    const rule = NOISE_RULES.find(entry => entry.leaf === "requestDemand.controlAnswerBytes");
    assert.ok(rule, "the table has the entry requestDemand.controlAnswerBytes");
    assert.equal(rule.class, "progress");
    assert.match(rule.anchor, /progress/);
    const { input } = await realRuns(t);
    const withAnswer = bytes => ({ ...input, requestDemand: { ...input.requestDemand, controlAnswerBytes: { progress: bytes } } });
    const kept = { beganAt: 0, marks: forecastMarks(withAnswer(null)), predicted: { delaySeconds: 1_000 } };
    for (const bytes of [null, 37_309, 37_310, 0]) {
      assert.equal(stillTrue(kept, forecastMarks(withAnswer(bytes)), 1).ok, true, `an input that differs only in a progress answer of ${bytes}`);
    }
  });

test("the real input's cut of the page's lists holds the counts of open and closed and no identity, whichever shape the page sent",
  async t => {
    const { input } = await realRuns(t);
    assert.deepEqual(Object.keys(input.requestDemand.report.cut).sort(), ["closed", "open"]);
  });

test("the real input holds the fragment's request, the release and its one twin, and no log post and no unread closed request: the shape the rules are checked on",
  AC9, async t => {
    const { input, scene } = await realRuns(t);
    const { open, closed } = input.requestDemand.report;
    assert.deepEqual(open.map(request => request.path), [`/transcode/${scene.session.id}/segment-00000.mp4`,
      `/api/transcode-sessions/${scene.session.id}/release`]);
    assert.deepEqual(closed.map(request => request.id), [`POST /api/transcode-sessions/${scene.session.id}/release #1`]);
  });

test("a leaf of an entry of the page's report that no rule names is a mark, and so is a leaf of its cut", async t => {
  const { forecastMarks, stillTrue } = await stored();
  const { input } = await realRuns(t);
  const kept = { beganAt: 0, marks: forecastMarks(input), predicted: { delaySeconds: 1_000 } };
  const report = input.requestDemand.report;
  for (const [name, gained] of [
    ["an open entry", { ...report, open: report.open.map((entry, index) => index === 0 ? { ...entry, aFutureLeaf: 1 } : entry) }],
    ["a closed entry", { ...report, closed: report.closed.map(entry => ({ ...entry, aFutureLeaf: 1 })) }],
    ["the cut", { ...report, cut: { ...report.cut, aFutureLeaf: 1 } }]]) {
    const next = { ...input, requestDemand: { ...input.requestDemand, report: gained } };
    assert.equal(stillTrue(kept, forecastMarks(next), 1).ok, false, `a leaf of ${name} that the table does not name ends the result`);
  }
});

/**
 * The real input of a waiting viewer whose start holds a stock (`support/room-scene.js`: twelve pieces of 60 s, the stock C of the ten-piece
 * tail), captured where the manager calls `predict`, with the forecast itself and the stock of its answer. The room of that input is
 * `S - R`, which holds the stock. The scene is imported after `captured-input.js` has registered the seam of `predict`.
 */
async function stockedRun(t) {
  const { FITS, ROOM, waitingViewer } = await import("./support/room-scene.js");
  const calls = [];
  let real = null;
  globalThis.__predictSeen = (forecast, input) => { real = forecast; calls.push(input); return forecast(input); };
  t.after(() => { delete globalThis.__predictSeen; });
  const { ask } = waitingViewer(t, FITS);
  await ask();
  assert.equal(calls.length, 1, "the viewer's request reached `predict` once");
  const [input] = calls;
  assert.equal(input.sourceStorageBytes, ROOM, "the input carries the room of the scene");
  const predict = changed => real(copyOf(changed));
  const stock = predict(input).cushionBytes;
  assert.equal(stock, FITS.stock, "the forecast's answer states the stock of the film");
  return { input, predict, stock, room: ROOM };
}

test("the room is a noise entry of the class bound, anchored at where the forecast reads it and at the kept check", async () => {
  const { NOISE_RULES } = await stored();
  const rule = NOISE_RULES.find(entry => entry.leaf === "sourceStorageBytes");
  assert.ok(rule, "the table has an entry for sourceStorageBytes: the raw room is not a mark");
  assert.equal(rule.class, "bound");
  assert.match(rule.anchor, /playback-readiness\.js:\d+/, "the anchor names where the forecast reads the room");
  assert.match(rule.anchor, /stillTrue/, "and the check of the kept result that compares it");
  assert.deepEqual(NOISE_RULES.filter(entry => entry.class === "bound").map(entry => entry.leaf), ["sourceStorageBytes"],
    "the room is the one bound leaf: the guard below compares it with the stock");
});

test("a bound leaf changed to a value that leaves the stock fitting leaves predict's answer and the kept result as they were; to one that flips it, the answer changes and the kept result is untrue",
  async t => {
    const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
    const { input, predict, stock, room } = await stockedRun(t);
    for (const rule of NOISE_RULES.filter(entry => entry.class === "bound")) {
      assert.equal(rule.leaf, "sourceStorageBytes", "the guard knows how to flip the room only");
    }
    const kept = { beganAt: 0, marks: forecastMarks(input), predicted: { delaySeconds: 1_000 }, stockBytes: stock };
    const withRoom = value => ({ ...copyOf(input), sourceStorageBytes: value });
    const before = predict(input);
    assert.notEqual(before.reason, "cushion-exceeds-storage", "the stock fits the room of the scene");
    for (const value of [stock, stock + 1, room, room + 1_000, 2 * room, 10 ** 12, changedAt(input, ["sourceStorageBytes"]).sourceStorageBytes]) {
      assert.deepEqual(predict(withRoom(value)), before, `a room of ${value} leaves the stock fitting: the answer is as it was`);
      assert.equal(stillTrue(kept, forecastMarks(withRoom(value)), 1, value).ok, true, `and the kept result is true at ${value}`);
    }
    for (const value of [stock - 1, 1, 0, null]) {
      assert.equal(predict(withRoom(value)).reason, "cushion-exceeds-storage", `a room of ${value} flips it: the forecast refuses`);
      assert.deepEqual(stillTrue(kept, forecastMarks(withRoom(value)), 1, value), { ok: false, cause: "marks", mark: "sourceStorageBytes" },
        `and the kept result is untrue at ${value}, named by the room`);
    }
  });

test("the media transfers of the viewer's link are progress: a new one, a longer one or none ends no kept result",
  async t => {
    const { NOISE_RULES, forecastMarks, stillTrue } = await stored();
    const rule = NOISE_RULES.find(entry => entry.leaf === "linkTransfers");
    assert.ok(rule, "the table has an entry for linkTransfers");
    assert.equal(rule.class, "progress");
    const { input } = await realRuns(t);
    const first = { startedAt: 1000, endedAt: 2000, bytes: 100, open: false };
    const open = { startedAt: 2500, endedAt: 3000, bytes: 10, open: true };
    const withTransfers = linkTransfers => ({ ...input, linkTransfers });
    const kept = { beganAt: 0, marks: forecastMarks(withTransfers([first, open])), predicted: { delaySeconds: 1_000 } };
    for (const linkTransfers of [[first, { ...open, endedAt: 4500, bytes: 700 }], [first, { ...open, open: false }],
      [first, open, { startedAt: 5000, endedAt: 6000, bytes: 200, open: false }], [first], []]) {
      assert.equal(stillTrue(kept, forecastMarks(withTransfers(linkTransfers)), 1).ok, true, JSON.stringify(linkTransfers));
    }
  });
