/**
 * @file What a page says of itself in its store, from the page to the viewer's record: its report, its picture, its
 * subtitle choice and its link samples (torrent-tv/meta#574, AC 3.2, OpenSpec change `viewer-intents`). Every part between
 * them is real (`support/viewer-intents-scene.js`); no torrent, no encoder.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { fullReport, linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { FILE, intentsScene, PICTURE_ID, SEGMENT_SECONDS } from "./support/viewer-intents-scene.js";

const STEP_ID = "3333333344445555";
const seekTo = (id, positionSeconds) => ({ id, positionSeconds });

/** A page connected, with what it says at once; `outputs` makes what its viewer watches before that. */
async function opened(scene, facts, outputs = () => {}) {
  const page = scene.page();
  outputs(page.viewerId);
  page.say(facts);
  const channel = scene.join(page);
  await scene.quiet();
  return { page, channel, viewer: scene.manager.viewers.get(page.viewerId) };
}

test("a report that names a session gives the viewer its place, phase, buffer and demand, and plans when the piece is another (AC 3.2)", async (t) => {
  let plans = 0;
  const scene = await intentsScene(t, { planned: () => { plans += 1; } });
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, (id) => { scene.output({ viewers: [id] }); });
  const says = async (over) => {
    plans = 0;
    page.say({ report: { ...fullReport(SEEK_A), sessionId: PICTURE_ID, playing: true, waiting: false, ...over } });
    await scene.quiet();
  };
  await says({ positionSeconds: 110 });
  assert.equal(viewer.positionSeconds(viewer.position.at), 110);
  assert.deepEqual([viewer.playing, viewer.waiting, viewer.bufferedSeconds], [true, false, 12.5]);
  assert.equal(viewer.linkReading().requestDemand.open.length, 1);
  assert.equal(viewer.forecastNeeded(SEEK_A), false, "the report states the phase of this seek");
  await says({ positionSeconds: 2 * SEGMENT_SECONDS - 1 });
  assert.equal(plans, 0, "the same piece and phase");
  await says({ positionSeconds: 2 * SEGMENT_SECONDS + 1 });
  assert.ok(plans >= 1, "another piece");
});

test("a report without a session, of a file played without an output, gives the viewer its place and phase (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: { ...FILE, fileIndex: 2 }, seek: seekTo(SEEK_A, 0), paused: true });
  assert.deepEqual([viewer.playing, viewer.waiting], [false, false], "paused before the first report");
  page.say({ report: reportOf(SEEK_A, 30, { playing: true, waiting: false, bufferedAheadSec: 5 }) });
  await scene.quiet();
  assert.equal(viewer.position.seconds, 30);
  assert.deepEqual([viewer.playing, viewer.waiting, viewer.bufferedSeconds], [true, false, 5]);
  assert.equal(viewer.pausedAt, null);
});

test("a report of the seek before, which comes with a new one, gives nothing of its phase, buffer and demand (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, (id) => { scene.output({ viewers: [id] }); });
  page.say({ report: { ...fullReport(SEEK_A), sessionId: PICTURE_ID, playing: true, waiting: false } });
  await scene.quiet();
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
  page.say({ seek: seekTo(SEEK_B, 900), report: { ...fullReport(SEEK_A), sessionId: PICTURE_ID, positionSeconds: 140, bufferedAheadSec: 25, playing: true, waiting: false } });
  await scene.quiet();
  assert.equal(viewer.position.seconds, 900);
  assert.equal(viewer.bufferedSeconds, 0);
  assert.notEqual(viewer.linkReading()?.bufferedAheadSec, 25);
  assert.equal(viewer.forecastNeeded(SEEK_B), true, "the viewer waits for the place of the new seek");
});

test("a new process gets the phase, buffer and picture of the page with its seek, and the capture's time of arrival from the next report on (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100), picture: { mode: "manual", visible: { width: 1280, height: 720 } },
    report: { ...fullReport(SEEK_A), sessionId: "of-the-process-before", positionSeconds: 2700, playing: true, waiting: false } });
  assert.equal(viewer.position.seconds, 2700);
  assert.deepEqual([viewer.playing, viewer.waiting, viewer.bufferedSeconds], [true, false, 12.5]);
  assert.deepEqual([viewer.qualityMode, viewer.visiblePicture], ["manual", { width: 1280, height: 720 }]);
  assert.equal(viewer.linkReading().bufferCaptureReceivedAt, null);
  const before = Date.now();
  page.say({ report: { ...fullReport(SEEK_A), positionSeconds: 2701 } });
  await scene.quiet();
  assert.ok(viewer.linkReading().bufferCaptureReceivedAt >= before);
});

/** A page's report of the picture's fragments it has loaded since it began, by their sizes, each 100 ms on the link. */
function loadedReport(loaded, over = {}) {
  const report = fullReport(SEEK_A);
  const [sample] = report.fragmentService.video.media.samples;
  report.fragmentService.video.media = { bytes: loaded.reduce((sum, bytes) => sum + bytes, 0), elapsedMs: 100 * loaded.length,
    operations: loaded.length, samples: loaded.map((bytes, index) => {
      const loadEnd = 200 * (loaded.length - index);
      return { ...sample, bytes, eventAgesMs: { ...sample.eventAgesMs, loadFirstByte: loadEnd + 100, loadEnd } };
    }) };
  return { ...report, sessionId: PICTURE_ID, ...over };
}

/** What the page sends when its whole report is above a bound: the report without its lists. */
function withoutLists() {
  const { appendService: _append, fragmentService: _fragments, requestDemand: _demand, ...report } = loadedReport([]);
  return report;
}

/** Totals the contract takes and no page can have measured: fragments that carried nothing. */
function thatCannotBe() {
  const report = loadedReport([1000]);
  report.fragmentService.video.media.bytes = 0;
  return report;
}

/** The bytes of each transfer on the link of a viewer whose page says these reports one after another. */
async function transfersAfter(t, reports) {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, (id) => { scene.output({ viewers: [id] }); });
  for (const report of reports) {
    page.say({ report });
    await scene.quiet();
  }
  return viewer.linkTransfers().map(({ bytes }) => bytes);
}

for (const [what, between] of [["without its lists", withoutLists], ["whose totals cannot be", thatCannotBe]]) {
  test(`each fragment the page has loaded is one transfer of the viewer's link, over a report ${what} (AC 3.2)`, async (t) => {
    assert.deepEqual(await transfersAfter(t, [loadedReport([1000, 2000]), between(), loadedReport([1000, 2000, 3000])]), [1000, 2000, 3000]);
  });

  test(`totals that shrink after a report ${what} bring no transfer a second time (AC 3.2)`, async (t) => {
    assert.deepEqual(await transfersAfter(t, [loadedReport([1000, 2000]), between(), loadedReport([1000]), loadedReport([1000, 2000])]), [1000, 2000]);
  });
}

test("the fragments of a page that counts them anew are transfers beside those before (AC 3.2)", async (t) => {
  assert.deepEqual(await transfersAfter(t, [loadedReport([1000, 2000]), loadedReport([3000], { appendEpoch: "page-two" })]), [1000, 2000, 3000]);
});

test("totals that shrink bring no transfer of the report before to another clock of the page (AC 3.2)", async (t) => {
  const first = loadedReport([1000, 2000]);
  assert.deepEqual(await transfersAfter(t, [first, loadedReport([1000], { captureClockEpoch: first.captureClockEpoch - 1 })]), []);
});

test("the step on screen is taken before the report of the same change, which belongs to it (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, (id) => { scene.output({ viewers: [id] }); });
  const step = scene.output({ id: STEP_ID });
  t.mock.method(scene.manager.renditions, "servingOutputFor", (_base, height) => (height === 540 ? step : null));
  const judged = t.mock.method(scene.manager.quality, "noteViewerReported", async () => { judgedOn.push(viewer.activeVariantId); });
  const judgedOn = [];
  page.say({ picture: { mode: "auto", height: 540 }, report: reportOf(SEEK_A, 105, { sessionId: PICTURE_ID }) });
  await scene.quiet();
  assert.equal(viewer.activeVariantId, STEP_ID);
  assert.equal(judged.mock.callCount(), 1);
  assert.deepEqual(judgedOn, [STEP_ID]);
  assert.ok(viewer.outputs.has(STEP_ID));
});

for (const [what, isOutputThere] of [["before its output exists", false], ["before that step of its output is opened", true]]) {
  test(`a step stated ${what} is the step on screen from the first report after both are there (AC 3.2)`, async (t) => {
    const scene = await intentsScene(t);
    let step = null;
    t.mock.method(scene.manager.renditions, "servingOutputFor", (_base, height) => (height === 540 ? step : null));
    const judgedOn = [];
    let viewer;
    t.mock.method(scene.manager.quality, "noteViewerReported", async () => { judgedOn.push(viewer.activeVariantId); });
    let base;
    const picture = { mode: "auto", height: 540 };
    let page;
    ({ page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100), picture, report: reportOf(SEEK_A, 101) },
      (id) => { if (isOutputThere) base = scene.output({ viewers: [id] }); }));
    base ??= scene.output({ viewers: [page.viewerId] });
    if (isOutputThere) {
      page.say({ report: reportOf(SEEK_A, 103, { sessionId: PICTURE_ID }), picture });
      await scene.quiet();
    }
    step = scene.output({ id: STEP_ID });
    judgedOn.length = 0;
    page.say({ report: reportOf(SEEK_A, 105, { sessionId: PICTURE_ID }), picture });
    await scene.quiet();
    assert.equal(viewer.activeVariantId, STEP_ID);
    assert.equal(scene.manager.outputs.supersededBy(base, viewer.activeVariantId), true, "the base picture is watched no more");
    assert.deepEqual(judgedOn, [STEP_ID], "the report is judged on the step");
  });
}

test("a subtitle is chosen, changed and switched off by the page's store (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100), subtitles: { fileIndex: 0, trackIndex: 3 } });
  assert.deepEqual(viewer.subtitle, { sourceKey: FILE.sourceKey, fileIndex: 0, trackIndex: 3 }, "with the seek that opens the file");
  for (const [subtitles, chosen] of [[{ fileIndex: 5, trackIndex: null }, { sourceKey: FILE.sourceKey, fileIndex: 5, trackIndex: null }], [{ off: true }, null]]) {
    page.say({ subtitles });
    await scene.quiet();
    assert.deepEqual(viewer.subtitle, chosen);
  }
});

test("a link sample of a viewer without an output is what the session they start next is judged by, and each later one is a reading of its own (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, channel, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  assert.equal(viewer.outputs.size, 0);
  scene.samples(page, channel, linkSampleOf(40, { medianMbps: 24 }));
  const starts = t.mock.method(scene.manager.opening, "open", async ({ claim }) => {
    const output = scene.output();
    claim(output);
    return { output, existed: false, audio: { trackIndex: 0, transcode: false }, verdict: null };
  });
  scene.manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  await scene.manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: page.viewerId });
  assert.equal(starts.mock.calls[0].arguments[0].viewerLinkMbps, 24);

  // Two transfers that carried the same are two readings: only when they arrived tells them apart.
  const clock = { now: 1_800_000_000_000 };
  t.mock.method(Date, "now", () => clock.now);
  for (let sample = 0; sample < 2; sample += 1) {
    clock.now += 1_000;
    scene.samples(page, channel, linkSampleOf(40, { startedAt: 5, completedAt: 6, clockEpoch: 0 }));
    assert.equal(viewer.linkReading().linkSampleMeasuredAt, clock.now);
  }
});

test("report, picture, subtitle and link sample of one viewer leave another on the same output as they were (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  let output;
  const both = (id) => {
    output ??= scene.output();
    scene.manager.viewers.of(output, id);
  };
  const facts = { file: FILE, seek: seekTo(SEEK_A, 100), report: { ...fullReport(SEEK_A), sessionId: PICTURE_ID, positionSeconds: 101 },
    picture: { mode: "auto" }, subtitles: { fileIndex: 0, trackIndex: 1 } };
  const other = await opened(scene, facts, both);
  scene.samples(other.page, other.channel, linkSampleOf(8));
  const one = await opened(scene, facts, both);
  const state = () => {
    const { position, playing, waiting, bufferedSeconds, subtitle, qualityMode, visiblePicture = null, netReport, outputs, seek } = other.viewer;
    return structuredClone({ position, playing, waiting, bufferedSeconds, subtitle, qualityMode, visiblePicture, netReport, outputs: [...outputs], seek, read: other.page.read });
  };
  const before = state();
  one.page.say({ report: { ...fullReport(SEEK_A), sessionId: PICTURE_ID, positionSeconds: 700, playing: true, waiting: false, bufferedAheadSec: 3 },
    picture: { mode: "manual", visible: { width: 100, height: 100 } }, subtitles: { off: true } });
  scene.samples(one.page, one.channel, linkSampleOf(90));
  await scene.quiet();
  assert.deepEqual([one.viewer.position.seconds, one.viewer.qualityMode, one.viewer.subtitle, one.viewer.linkReading().linkMbps], [700, "manual", null, 90]);
  assert.deepEqual(state(), before);
});

test("the requests that a fact of the store replaced have no route (AC 3.1, AC 3.2)", () => {
  const inRepository = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
  const server = readFileSync(inRepository("server.js"), "utf8");
  const routes = [...server.matchAll(/\bapp\.(get|post|put|patch|delete|route|all)\(\s*["'`]([^"'`]+)["'`]/g)].map(([, method, path]) => `${method} ${path}`);
  assert.ok(routes.includes("post /api/transcode-sessions"), "the search reads the routes of the server");
  assert.deepEqual(routes.filter((route) => /\/(?:net-report|seek|viewer)$/.test(route) || /^(?!get ).*\/subtitles$/.test(route)), []);
  assert.equal(routes.filter((route) => /^get .*\/subtitles$/.test(route)).length, 1, "the cues are still read by a request");
  for (const gone of ["transcode-sessions/net-report", "transcode-sessions/seek", "sources/viewer", "subtitles"]) {
    assert.equal(existsSync(inRepository(`routes/api/${gone}/post.js`)), false, gone);
  }
});
