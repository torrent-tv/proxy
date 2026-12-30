/**
 * @file The start of a session: the viewer is placed by the seek the proxy has adopted, never by the start itself
 * (torrent-tv/meta#574, AC 3.2, OpenSpec change `viewer-intents`, "A session start places the viewer where their record says").
 *
 * The real `ViewerRequests`, viewer records and start route are wired as production wires them (`managerWithOwnStore`).
 * Fakes stand at the edges: the port that chooses which output answers an open, and the admission. No torrent, worker or encoder.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { createViewerIntents } from "../../services/server/viewer-intents.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { fullReport, linkSampleOf } from "./helpers/viewer-reports.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { assertProblem } from "./helpers/problem-answers.js";

const BASE_ID = "aaaaaaaabbbbcccc";
const VIEWER = "viewer-one";
const FILE = { sourceKey: "source-1", fileIndex: 0 };

/** A picture whose open always answers with it, and the lines of the log. `during`: runs while the output is allocated. */
function startScene(t, { during = async () => {} } = {}) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true });
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  manager.getCachedMediaInfo = () => ({ height: 1080, width: 1920, durationSeconds: 62.5 });
  const spec = outputSpec({ audioSeparate: false, transcodeVideo: false });
  const base = outputOn(manager, { id: BASE_ID, key: spec.toKey(), spec });
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  const opens = [];
  manager.opening.open = async (request) => {
    opens.push(request);
    await during(manager);
    request.claim(base);
    return { output: base, existed: opens.length > 1, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  /** One start through the route. */
  const start = async (fields = {}) => {
    const reply = fastifyReply();
    reply.raw = new EventEmitter();
    await handleApiTranscodeSessionsPost({ body: { ...FILE, consumerId: VIEWER, ...fields }, headers: {} }, reply, manager);
    return { status: reply.status, body: reply.body };
  };
  const seeks = (id, positionSeconds, over = {}) => adoptSeek(manager, over.viewer ?? VIEWER, { id, positionSeconds, ...FILE, ...over });
  const placed = () => lines.filter((line) => line.startsWith("viewer ") && line.includes(" placed on "));
  return { manager, base, opens, start, seeks, placed };
}

test("a start after a seek opens the output for the place of the seek, and the line says it (AC 3.2)", async (t) => {
  const { manager, base, opens, start, seeks, placed } = startScene(t);
  seeks(SEEK_A, 30);
  // An old page's own place and number are no part of the request any more.
  const { status, body } = await start({ startPositionSeconds: 5, generation: 7 });
  assert.equal(status, 200, JSON.stringify(body));
  const viewer = manager.viewers.get(VIEWER);
  assert.equal(viewer.positionSeconds(), 30);
  assert.equal(viewer.seek.id, SEEK_A);
  assert.equal(manager.viewers.forOutput(base).has(VIEWER), true);
  assert.equal(opens.length, 1);
  assert.equal(opens[0].startPositionSeconds, 30, "the output is chosen for the place of the seek");
  assert.deepEqual(placed(), [`viewer ${VIEWER} placed on ${BASE_ID} at 30s`]);
});

test("a start says nothing of the link: the output is chosen by the viewer's last sample, and the start leaves no reading (AC 3.2)", async (t) => {
  const { manager, opens, start, seeks } = startScene(t);
  // What an old page put into its start.
  const old = { viewerLinkMbps: 99, linkSampleMbps: 99, linkSampleAt: Date.now(), linkSampleAgeMs: 0 };
  seeks(SEEK_A, 30);
  assert.equal((await start(old)).status, 200);
  assert.equal(opens[0].viewerLinkMbps ?? null, null);
  assert.equal(manager.viewers.get(VIEWER).linkReading()?.linkMbps ?? null, null);
  manager.viewers.get(VIEWER).linkSample(linkSampleOf(8));
  assert.equal((await start(old)).status, 200);
  assert.equal(opens[1].viewerLinkMbps, 8);
  assert.equal(manager.viewers.get(VIEWER).linkReading().linkMbps, 8);
});

test("a start on a viewer's behalf that names another link is still judged by the viewer's own (AC 3.2)", async (t) => {
  const { manager, opens, seeks } = startScene(t);
  seeks(SEEK_A, 30);
  manager.viewers.get(VIEWER).linkSample(linkSampleOf(8));
  await manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: VIEWER, viewerLinkMbps: 99 });
  assert.equal(opens[0].viewerLinkMbps, 8);
});

test("a start after the report of a new process changes nothing of it: buffer, capture, place and phase are those of the report (AC 3.2)", async (t) => {
  const { manager, start, seeks } = startScene(t);
  seeks(SEEK_A, 30);
  const report = { ...fullReport(SEEK_A), positionSeconds: 31, playing: false, waiting: false };
  manager.viewers.reportSource(VIEWER, FILE.sourceKey, FILE.fileIndex, report, Date.now(), null);
  const viewer = manager.viewers.get(VIEWER);
  const before = structuredClone(viewer.linkReading());
  // What a page put into every start.
  assert.equal((await start({ bufferedAheadSec: 0, bufferLimitSeconds: 60 })).status, 200);
  assert.equal(viewer.bufferedSeconds, 12.5);
  assert.equal(viewer.linkReading().bufferCapture.validity, "valid");
  assert.deepEqual(viewer.linkReading(), before);
  assert.deepEqual([viewer.positionSeconds(), viewer.playing, viewer.waiting], [31, false, false], "a paused viewer who does not wait");
});

test("a second start of a viewer who is on the output already is answered and places nobody anew (AC 3.2)", async (t) => {
  const { manager, start, seeks, placed } = startScene(t);
  seeks(SEEK_A, 30);
  assert.equal((await start()).status, 200);
  seeks(SEEK_B, 45);
  assert.equal((await start()).status, 200);
  assert.equal(manager.viewers.get(VIEWER).positionSeconds(), 45);
  assert.equal(placed().length, 1);
});

test("a seek adopted while the output is allocated places the viewer (AC 3.2)", async (t) => {
  const { manager, start, placed } = startScene(t, { during: async (one) => { adoptSeek(one, VIEWER, { id: SEEK_B, positionSeconds: 50, ...FILE }); } });
  adoptSeek(manager, VIEWER, { id: SEEK_A, positionSeconds: 30, ...FILE });
  assert.equal((await start()).status, 200);
  assert.equal(manager.viewers.get(VIEWER).positionSeconds(), 50);
  assert.deepEqual(placed(), [`viewer ${VIEWER} placed on ${BASE_ID} at 50s`]);
});

test("a viewer who has gone to another file while the output is allocated is refused and is not put on it (AC 3.2)", async (t) => {
  const { manager, base, start, seeks, placed } = startScene(t, { during: async (one) => { adoptSeek(one, VIEWER, { id: SEEK_B, positionSeconds: 50, ...FILE, fileIndex: 1 }); } });
  seeks(SEEK_A, 30);
  const { status, body } = await start();
  assert.equal(status, 409);
  assertProblem(body, 409, { canRetry: false });
  assert.equal(manager.viewers.forOutput(base).has(VIEWER), false);
  assert.equal(manager.viewers.get(VIEWER).positionSeconds(), 50);
  assert.deepEqual(placed(), []);
});

test("a start is no statement of the viewer's phase: a film opened paused stays paused, and its forecast is needed until the first report (AC 3.2)", async (t) => {
  const { manager, start, seeks } = startScene(t);
  seeks(SEEK_A, 30, { paused: true });
  const viewer = manager.viewers.get(VIEWER);
  const { pausedAt } = viewer;
  assert.equal((await start()).status, 200);
  assert.deepEqual([viewer.playing, viewer.waiting, viewer.pausedAt], [false, false, pausedAt]);
  assert.equal(viewer.forecastNeeded(SEEK_A), true);
  viewer.report({ seekId: SEEK_A, positionSeconds: 30, bufferedAheadSec: 5, playing: false, waiting: false });
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
});

for (const [who, before] of [
  ["whom the proxy does not hold", () => {}],
  ["who is here and has no seek", ({ manager }) => { manager.viewers.present(VIEWER); }],
  ["who has a file and no seek", ({ manager }) => { manager.viewers.selectsFile(VIEWER, FILE.sourceKey, FILE.fileIndex); }],
  ["whose seek is in another file", ({ seeks }) => { seeks(SEEK_A, 30, { fileIndex: 1 }); }],
  ["whose seek is in another source", ({ seeks }) => { seeks(SEEK_A, 30, { sourceKey: "source-2" }); }],
  ["who has none while another viewer has one", ({ seeks }) => { seeks(SEEK_A, 30, { viewer: "viewer-two" }); }]
]) {
  test(`a start for a viewer ${who} is refused and opens nothing (AC 3.2)`, async (t) => {
    const scene = startScene(t);
    before(scene);
    const { status, body } = await scene.start();
    assert.equal(status, 409, JSON.stringify(body));
    assertProblem(body, 409, { detail: "The viewer has no adopted seek in this file.", canRetry: false });
    assert.equal(scene.opens.length, 0);
    assert.equal(scene.manager.viewers.forOutput(scene.base).has(VIEWER), false);
    assert.deepEqual(scene.placed(), []);
  });
}

test("a visible size the page states while the output is allocated outlasts the size of the start (AC 3.2)", async (t) => {
  const { opens, start, seeks, manager } = startScene(t, { during: async (one) => {
    createViewerIntents({ outputs: one.outputs, viewers: one.viewers, renditions: one.renditions, quality: one.quality, viewerRequests: one.viewerRequests })
      .picture(VIEWER, { mode: "auto", visible: { width: 1920, height: 1080 } });
  } });
  seeks(SEEK_A, 30);
  assert.equal((await start({ visiblePicture: { width: 960, height: 540 } })).status, 200);
  assert.deepEqual(opens[0].visiblePicture, { width: 960, height: 540 }, "the opening is judged by the size of its request");
  assert.deepEqual(manager.viewers.get(VIEWER).visiblePicture, { width: 1920, height: 1080 });
});

test("a start of a viewer who has no visible size writes the one of its request (AC 3.2)", async (t) => {
  const { start, seeks, manager } = startScene(t);
  seeks(SEEK_A, 30);
  assert.equal((await start({ visiblePicture: { width: 960, height: 540 } })).status, 200);
  assert.deepEqual(manager.viewers.get(VIEWER).visiblePicture, { width: 960, height: 540 });
});

test("the line of a placement writes a viewer's name escaped (AC 3.2)", async (t) => {
  const { start, seeks, placed } = startScene(t);
  const forged = 'viewer-one\nviewer x placed on y at 9s "';
  seeks(SEEK_A, 30, { viewer: forged });
  assert.equal((await start({ consumerId: forged })).status, 200);
  assert.deepEqual(placed(), [`viewer viewer-one\\nviewer x placed on y at 9s \\" placed on ${BASE_ID} at 30s`]);
});
