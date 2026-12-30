/**
 * @file When the quality advice is written into the viewer's `viewing.sync` store and what it says (torrent-tv/meta#539,
 * AC-15; torrent-tv/meta#574, AC 4.1, OpenSpec change `advice-and-sessions-facts`).
 *
 * The advice is the fact `advice`: what the proxy asks of the viewer's quality for the session their page addressed. It is
 * written after a judgement of the viewer's report, when it differs from what the store has.
 *
 * Every part between the judgement and the page is real (`support/viewer-intents-scene.js`): a report is judged by
 * `QualityController.noteViewerReported`, the store is that of `ViewerStores`, and what is asserted is what the page's
 * replica read, change by change. Fakes: the data channels and the encoder's process. No torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Output } from "../../services/encode/output/Output.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { fakeProcess as fakeEncoder, startRunOn } from "./helpers/encode-run.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";
import { intentsScene } from "./support/viewer-intents-scene.js";

const BASE_ID = "aaaaaaaabbbbcccc";
const SEGMENT_SECONDS = 4;
const FILM = { sourceKey: "source-1", fileIndex: 0 };

/**
 * A 1080p copy of a film, live on a manager: the output on a viewer's screen
 * whose lower rung the proxy asks for when their link cannot carry it (1080p to
 * 720p, urgent, once the viewer's buffer runs dry on a link of 1 Mbit/s).
 *
 * @param {object} manager
 * @returns {object}
 */
function liveCopy(manager) {
  const key = "viewing-advice:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
  const session = outputOn(manager, {
    id: BASE_ID,
    key,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
    timeline: new Timeline({
      boundaries: Array.from({ length: 101 }, (_, index) => index * SEGMENT_SECONDS),
      cutGrid: "keyframe"
    }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "video.mkv" })
      .learn({ width: 1920, height: 1080, durationSeconds: 400 }),
    runState: "running",
    runSerial: 1,
    segmentFormat: fmp4Format,
    transcodeVideo: false,
    transcodeAudio: true,
    audioTrackIndex: 0,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    encodeRunGeneration: 0,
    usesExplicitCuts: false,
    progress: { state: "running", processedSeconds: 40, startPositionSeconds: 0 }
  });
  manager.getSourceStats = async () => ({ downloadSpeed: 10e6, fileProgress: 1, fileLength: 4e9 });
  const run = startRunOn(session, { process: fakeEncoder(), speedX: 1, to: session.timeline.segmentCount - 1, producing: false });
  manager.encodeOrchestrator.adopt(key, run);
  return session;
}

/** Four segments of a known size, so the stream's bitrate (4 Mbit/s here) is a reading of files. */
function produceSegments(manager, session, bytesEach) {
  for (let index = 0; index < 4; index += 1) {
    manager.segmentStore.publish(session.outputKey, `making-0-${String(index).padStart(5, "0")}.mp4`, fmp4Format,
      { bytes: Buffer.alloc(bytesEach) });
  }
}

/** The viewer's buffer falls a second per second on a link too thin for the stream. */
function drainingReports(viewer, linkMbps) {
  const now = Date.now();
  viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 9], [4_000, 5], [0, 1.5]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

/** The viewer's buffer grows, on a link that carries the stream. */
function fillingReports(viewer, linkMbps) {
  const now = Date.now();
  viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 40], [4_000, 50], [0, 60]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

/**
 * A live 1080p copy, its segments made, and pages in automatic quality on it, each on a connection.
 *
 * @param {import("node:test").TestContext} t
 * @param {string[]} [names]
 */
async function roomWithCopy(t, names = ["viewer"]) {
  const scene = await intentsScene(t);
  const { manager } = scene;
  const session = liveCopy(manager);
  produceSegments(manager, session, 2_000_000);
  const pages = [];
  for (const name of names) {
    pages.push(await scene.opens(name, { file: FILM }));
    manager.viewers.of(session, name).qualityMode = "auto";
  }
  await scene.quiet();
  return { scene, manager, session, pages, page: pages[0] };
}

/** One judgement of a viewer's report, as a report that arrives asks for it, and its way to the page. */
async function judged({ scene, manager, session }, viewerId = "viewer") {
  await manager.quality.noteViewerReported(session.id, viewerId);
  await scene.quiet();
}

/** The viewer's buffer runs dry on a thin link; the proxy asks for 720p, urgent. */
async function askedFor720(room, viewerId = "viewer") {
  const viewer = room.manager.viewers.get(viewerId);
  drainingReports(viewer, 1.0);
  await judged(room, viewerId);
  assert.equal(viewer.qualityAsk?.height, 720, "the fixture's judgement asks for 720p");
}

/** The buffer grows on a link that carries the stream; the next judgement lets the ask go. */
async function askDropped(room, viewerId = "viewer") {
  const viewer = room.manager.viewers.get(viewerId);
  fillingReports(viewer, 80);
  await judged(room, viewerId);
  assert.equal(viewer.qualityAsk, null, "the fixture's judgement lets the ask go");
}

/** Every value of the advice the page has read, in their order. */
const toldTo = (page) => page.arrivals.filter((change) => "advice" in change).map(({ advice }) => advice);
const heightsTold = (page) => toldTo(page).map(({ requestedHeight }) => requestedHeight);
/** The lines about the advice of one viewer. */
const linesOf = (scene, viewerId = "viewer") => scene.said(`viewing advice ${BASE_ID} consumer=${viewerId}: `);

/** The progress answer's four values as the fact says them: of the verdict its word, and nothing for what there is none of. */
function asFact({ sessionId, requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict }) {
  return { sessionId, requestedHeight, requestedUrgent,
    ...(minimumBufferSeconds === null ? {} : { minimumBufferSeconds }),
    ...(servingVerdict === null ? {} : { servingVerdict: { verdict: servingVerdict.verdict } }) };
}

test("a standing ask of 720 set by the judgement is written once, with the session the page addressed, and said in one line (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  assert.equal("advice" in room.page.told, false, "nothing before the first judgement");
  await askedFor720(room);
  assert.deepEqual(toldTo(room.page).map(({ sessionId, requestedHeight, requestedUrgent }) => ({ sessionId, requestedHeight, requestedUrgent })),
    [{ sessionId: BASE_ID, requestedHeight: 720, requestedUrgent: true }]);
  assert.equal(linesOf(room.scene).length, 1);
  assert.match(linesOf(room.scene)[0], /requested 720p urgent=true/);
});

test("the next report judged with the same ask writes nothing and says nothing (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  await askedFor720(room);
  const asked = room.manager.viewers.get("viewer").qualityAsk;
  await askedFor720(room);
  assert.equal(room.manager.viewers.get("viewer").qualityAsk, asked, "the same ask, judged again");
  assert.deepEqual(heightsTold(room.page), [720]);
  assert.equal(linesOf(room.scene).length, 1);
});

test("the ask dropped is written as requestedHeight 0, not urgent (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  await askedFor720(room);
  await askDropped(room);
  assert.deepEqual(heightsTold(room.page), [720, 0]);
  assert.equal(room.page.told.advice.requestedUrgent, false);
});

test("of judgements that ask for nothing the first is written and those after it are not (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  for (let report = 0; report < 3; report += 1) await askDropped(room);
  assert.deepEqual(heightsTold(room.page), [0]);
  assert.equal(linesOf(room.scene).length, 1);
});

test("an ask, its repeats, its end and the same ask again are written as three changes (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  for (const step of [askedFor720, askedFor720, askedFor720, askDropped, askDropped, askedFor720]) await step(room);
  assert.deepEqual(heightsTold(room.page), [720, 0, 720]);
  assert.equal(linesOf(room.scene).length, 3);
});

test("a change of the verdict, the cushion or the urgency alone is written, with the other values as they were (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  const { manager, page } = room;
  const viewer = manager.viewers.get("viewer");
  await askedFor720(room);
  const judgedAgain = async (over) => {
    const before = page.told.advice;
    const count = toldTo(page).length;
    drainingReports(viewer, 1.0);
    await judged(room);
    assert.deepEqual(toldTo(page).slice(count), [{ ...before, ...over }]);
  };
  viewer.servingVerdict = { verdict: "estimated to fit", linkMbps: 1, streamMbps: 4 };
  await judgedAgain({ servingVerdict: { verdict: "estimated to fit" } });
  // The worst wait this file's supply has shown went up.
  manager.hostLoad.supplyFor = () => ({ worstWaitSec: 10 });
  await judgedAgain({ minimumBufferSeconds: SEGMENT_SECONDS + 10 });
  viewer.qualityAsk = { ...viewer.qualityAsk, urgent: false };
  await judgedAgain({ requestedUrgent: false });
  assert.equal(viewer.qualityAsk.height, 720);
});

test("other figures behind the same word of the verdict are no change of the advice (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  const viewer = room.manager.viewers.get("viewer");
  viewer.servingVerdict = { verdict: "estimated to fit", linkMbps: 1, streamMbps: 4 };
  await askedFor720(room);
  viewer.servingVerdict = { verdict: "estimated to fit", linkMbps: 2, streamMbps: 4 };
  await askedFor720(room);
  assert.deepEqual(toldTo(room.page).map(({ servingVerdict }) => servingVerdict), [{ verdict: "estimated to fit" }]);
  assert.equal(linesOf(room.scene).length, 1);
});

for (const [what, verdict, step, height] of [
  ["with an ask", { verdict: "estimated to fit", linkMbps: 1, streamMbps: 4 }, askedFor720, 720],
  ["with no ask", { verdict: "fits", linkMbps: 80, streamMbps: 4 }, askDropped, 0],
  ["without a verdict", null, askedFor720, 720]
]) {
  test(`the advice has the values of the progress answer for the same viewer and session, ${what} (AC 4.1)`, async (t) => {
    const room = await roomWithCopy(t);
    room.manager.viewers.get("viewer").servingVerdict = verdict;
    await step(room);
    const progress = await room.manager.viewerRequests.getSessionProgress(BASE_ID, "viewer");
    assert.equal(progress.requestedHeight, height);
    assert.equal(progress.minimumBufferSeconds, SEGMENT_SECONDS);
    assert.deepEqual(progress.servingVerdict, verdict, "the progress answer keeps its form");
    assert.deepEqual(room.page.told.advice, asFact(progress));
  });
}

test("the advice of a proxy that has no cushion to state is written without one (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  await askedFor720(room);
  assert.equal(room.page.told.advice?.minimumBufferSeconds, SEGMENT_SECONDS);
  // Without the length of a segment, of the output's own cut or of the one asked for, there is no cushion.
  room.session.timeline = new Timeline({ boundaries: [], cutGrid: "keyframe" });
  room.manager.segmentDurationSec = 0;
  await judged(room);
  const progress = await room.manager.viewerRequests.getSessionProgress(BASE_ID, "viewer");
  assert.equal(progress.minimumBufferSeconds, null, "the progress answer keeps its form");
  assert.equal("minimumBufferSeconds" in room.page.told.advice, false);
  assert.deepEqual(room.page.told.advice, asFact(progress));
});

test("a viewer who picked their quality by hand is told requestedHeight 0, the figure the progress answer gives them (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  await askedFor720(room);
  // The ask that stood is not asked of them any more.
  room.manager.viewers.get("viewer").qualityMode = "manual";
  drainingReports(room.manager.viewers.get("viewer"), 1.0);
  await judged(room);
  assert.deepEqual(heightsTold(room.page), [720, 0]);
  assert.deepEqual(room.page.told.advice, asFact(await room.manager.viewerRequests.getSessionProgress(BASE_ID, "viewer")));
});

test("the advice of a viewer who is on a step of their picture names the session their page addressed (AC 4.1)", async (t) => {
  const { scene, manager, page } = await roomWithCopy(t);
  const step = scene.output({ id: "ddddddddeeeeffff" });
  manager.viewers.of(step, "viewer");
  manager.viewers.get("viewer").activeVariantId = step.id;
  manager.viewerRequests.tellViewingAdvice(BASE_ID, "viewer");
  await scene.quiet();
  assert.equal(page.told.advice?.sessionId, BASE_ID);
});

test("a second viewer on the same session has an advice of their own (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t, ["viewer", "other"]);
  const [page, other] = room.pages;
  await askedFor720(room, "viewer");
  assert.deepEqual([heightsTold(page), heightsTold(other)], [[720], []]);
  assert.equal(room.manager.viewers.get("other").qualityAsk, null, "the other viewer has no ask");
  await askedFor720(room, "other");
  assert.deepEqual([heightsTold(page), heightsTold(other)], [[720], [720]]);
});

test("a report of the page's store is judged and its ask is written into the proxy's store (AC 4.1)", async (t) => {
  const { scene, manager, page } = await roomWithCopy(t);
  page.say({ seek: { id: SEEK_A, positionSeconds: 40 }, picture: { mode: "auto" } });
  await scene.quiet();
  const viewer = manager.viewers.get("viewer");
  drainingReports(viewer, 1.0);
  page.say({ report: reportOf(SEEK_A, 40, { sessionId: BASE_ID, bufferedAheadSec: 1.5, playing: true, waiting: false }) });
  await scene.quiet();
  assert.equal(viewer.qualityAsk?.height, 720, "the report was judged to an ask of 720p");
  assert.deepEqual(heightsTold(page), [720]);
});

test("the advice changes while the page is away: it reads the present one on its next connection, and the first is gone (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  const { scene, page } = room;
  await askedFor720(room);
  scene.keeps(page);
  page.channel.close();
  await askDropped(room);
  assert.deepEqual(scene.gone, [], "a connection of theirs is open");
  assert.equal(page.told.advice?.requestedHeight, 720, "the page has heard nothing of the drop");
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(heightsTold(page), [720, 0]);
});

test("a connection made again brings an advice that did not change to a page that has it as no change (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  const { scene, page } = room;
  await askedFor720(room);
  scene.keeps(page);
  page.channel.close();
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(heightsTold(page), [720]);
  assert.equal(linesOf(scene).length, 1);
});

test("the store of another opening begins without the advice, and the next judgement writes it there though it is the same (AC 4.1)", async (t) => {
  const room = await roomWithCopy(t);
  const { scene, page } = room;
  await askedFor720(room);
  const { advice } = page.told;
  assert.equal(advice?.requestedHeight, 720);
  page.begins();
  page.say({ file: { ...FILM, fileIndex: 1 } });
  await scene.quiet();
  assert.equal(page.told.viewing, page.store);
  assert.equal("advice" in page.told, false);
  await askedFor720(room);
  assert.deepEqual(page.told.advice, advice);
  assert.equal(linesOf(scene).length, 2);
});

test("the judgement of a viewer whose page has no store writes and says nothing, and is told once there is one (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const { manager } = scene;
  const session = liveCopy(manager);
  produceSegments(manager, session, 2_000_000);
  manager.viewers.of(session, "viewer").qualityMode = "auto";
  const room = { scene, manager, session };
  await askedFor720(room);
  assert.deepEqual(linesOf(scene), []);
  const page = await scene.opens("viewer", { file: FILM });
  assert.equal("advice" in page.told, false);
  await askedFor720(room);
  assert.deepEqual(heightsTold(page), [720]);
  assert.equal(linesOf(scene).length, 1);
});

test("the server hands the two facts to the viewers' stores (AC 4.1)", () => {
  // `server.js` cannot run in a check, so its text is read.
  const server = codeOf(sourceOf("server.js"));
  assert.match(server, /\bviewerStores\.advise\(/);
  assert.match(server, /createViewerStores\(\{[^;]*\bsessionsOf\b/);
  assert.match(server, /viewerChanges\.on\(\s*"change"[^;]*\bsessionsChanged\b/);
});

test("the messages the two facts replaced, and what sent them, are named nowhere (AC 4.1)", () => {
  const old = /viewing-advice|session-gone|onViewingAdvice|onSessionGone|noteSessionGone|noteAdvice|viewerNamed|publishViewingAdvice|publishSessionGone|sendToViewer/;
  const files = ["server.js", "README.md", "docs/browser-proxy-contract.md", "docs/logs.md", "docs/first-frame-wait-model.md", "docs/layout.md",
    ...["bin", "routes", "services"].flatMap(jsFilesUnder)];
  assert.deepEqual(files.filter((file) => old.test(sourceOf(file))), []);
});
