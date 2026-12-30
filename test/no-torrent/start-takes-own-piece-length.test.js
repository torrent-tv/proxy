/**
 * @file What a start keeps in reserve, and how long a first piece takes, are
 * counted over the output's own pieces (torrent-tv/meta#574, AC 5.13). Both
 * took 4 s, the length a cut is asked for; the pieces of a picture that is
 * copied end at the film's keyframes and are longer.
 *
 * The reserve is read where the page reads it, in the progress answer and its
 * start forecast. The time to a first piece is read off what it decides: a
 * draining buffer is asked for a smaller picture once it would run dry before
 * another output has its first piece. Nothing here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Output } from "../../services/encode/output/Output.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { chosenOutputOf, noteSameHeightSwitch } from "../../services/viewer/choices.js";
import { fakeProcess, measureSpeed, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { linkSampleOf } from "./helpers/viewer-reports.js";
import { filmOf } from "./support/reopened-film.js";

const SESSION = "aaaaaaaabbbbcccc";
const KEY = "piece-length:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const evenly = (length, count = 100) => Array.from({ length: count + 1 }, (_, index) => index * length);

/**
 * A 1080p picture that is copied at 2x, its pieces between `boundaries`, and a
 * viewer in automatic quality on it at `at` seconds. A start is measured to
 * cost nothing, so a first piece takes what the piece itself does.
 */
function roomOf(t, { boundaries, at = 0, worstWaitSec }) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true, availability: WHOLE_MACHINE, copySpeedX: 2, startStopCost: { firstByteWaitSec: 0, killCostSec: 0 } });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const session = outputOn(manager, { id: SESSION, key: KEY, spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
    timeline: new Timeline({ boundaries, cutGrid: "keyframe" }), segmentCount: boundaries.length - 1, segmentFormat: fmp4Format,
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "film.mkv" })
      .learn({ width: 1920, height: 1080, durationSeconds: boundaries.at(-1) }),
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 } });
  manager.encodeOrchestrator.adopt(KEY, startRunOn(session, { process: fakeProcess(), speedX: 2, to: boundaries.length - 2, producing: false }));
  manager.getSourceStats = async () => ({ downloadSpeed: 10e6, fileProgress: 1, fileLength: 4e9 });
  if (worstWaitSec !== undefined) manager.hostLoad.supplyFor = () => ({ worstWaitSec });
  const viewer = manager.viewers.selectsFile("viewer", "source-1", 0);
  manager.viewers.of(session, "viewer").qualityMode = "auto";
  viewer.moveTo(at, Date.now());
  return { manager, session, viewer };
}

/** The reserve the page is told. */
const reserveOf = async ({ manager }) => (await manager.viewerRequests.getSessionProgress(SESSION, "viewer")).minimumBufferSeconds;

test("the reserve holds one of the output's own pieces, and the longest wait of its supply", async t => {
  assert.equal(await reserveOf(roomOf(t, { boundaries: evenly(10) })), 10);
  assert.equal(await reserveOf(roomOf(t, { boundaries: evenly(10), worstWaitSec: 3 })), 13);
  assert.equal(await reserveOf(roomOf(t, { boundaries: evenly(2) })), 2);
});

test("with pieces of 4 s the reserve is what it was", async t => {
  assert.equal(await reserveOf(roomOf(t, { boundaries: evenly(4) })), 4);
  assert.equal(await reserveOf(roomOf(t, { boundaries: evenly(4), worstWaitSec: 3 })), 7);
});

test("where the pieces are not of one length the reserve holds the whole piece the viewer is in", async t => {
  const boundaries = [0, 4, 8, 28, 32, 36, 40, 44, 48];
  assert.ok(await reserveOf(roomOf(t, { boundaries, at: 10 })) >= 20, "#2, of 20 s");
});

test("an output that is not cut yet keeps the length a cut is asked for in reserve", async t => {
  const room = roomOf(t, { boundaries: evenly(10) });
  room.session.timeline = new Timeline({ boundaries: [], cutGrid: "keyframe" });
  assert.equal(await reserveOf(room), 4);
});

/** Another viewer of the same output, at `at` seconds. */
function joinedAt({ manager, session }, at) {
  const other = manager.viewers.selectsFile("other", "source-1", 0);
  manager.viewers.of(session, "other");
  other.moveTo(at, Date.now());
}

test("of two viewers in pieces of different lengths each is told the reserve of their own", async t => {
  const room = roomOf(t, { boundaries: [0, 4, 8, 28, 32, 36, 40, 44, 48], at: 1 });
  joinedAt(room, 10);
  assert.equal(await reserveOf(room), 4, "#0, of 4 s; the other viewer is further, in #2 of 20 s");
});

test("the start's forecast keeps that reserve", async t => {
  const film = await filmOf(t);
  await film.open({ buffered: 0 });
  assert.equal((await film.poll()).reserveSeconds, 10, "a copied picture whose pieces are 10 s long");
});

test("the start's forecast keeps the reserve of the piece its own viewer is in", async t => {
  // #0..#99 hold 10 s each, the 200 after them 2 s; another viewer is among those.
  const film = await filmOf(t, { boundaries: Array.from({ length: 301 }, (_, index) => index <= 100 ? index * 10 : 1000 + (index - 100) * 2) });
  await film.open({ buffered: 0 });
  film.joinedAt(1200);
  assert.equal((await film.poll()).reserveSeconds, 10);
});

const REPORTS = 24;

/** Whether a viewer whose buffer runs dry in `seconds` is asked to take a smaller picture. */
async function isAskedDown(room, seconds) {
  const { manager, session, viewer } = room;
  for (let index = 0; index < 4; index += 1) {
    manager.segmentStore.publish(KEY, `making-0-${String(index).padStart(5, "0")}.mp4`, fmp4Format, { bytes: Buffer.alloc(20_000_000) });
  }
  // A report a second, for longer than two pieces; the link carries less than the stream.
  const now = Date.now();
  viewer.linkSample(linkSampleOf(1), now - REPORTS * 1000);
  for (let ago = REPORTS; ago >= 0; ago -= 1) viewer.report({ bufferedAheadSec: seconds + ago, positionSeconds: 40, playing: true }, now - ago * 1000);
  await manager.quality.noteViewerReported(session.id, "viewer");
  return viewer.qualityAsk !== null && viewer.qualityAsk !== undefined;
}

test("another output's first piece takes as long as a piece of 10 s does", async t => {
  // At 2x: 5 s, and the next report comes 1 s later.
  assert.equal(await isAskedDown(roomOf(t, { boundaries: evenly(10) }), 5), true, "dry in 5 s: no time is left");
  assert.equal(await isAskedDown(roomOf(t, { boundaries: evenly(10) }), 7), false, "dry in 7 s: there is time");
});

test("with pieces of 4 s it takes what it took", async t => {
  // At 2x: 2 s, and the next report comes 1 s later.
  assert.equal(await isAskedDown(roomOf(t, { boundaries: evenly(4) }), 2), true, "dry in 2 s: no time is left");
  assert.equal(await isAskedDown(roomOf(t, { boundaries: evenly(4) }), 4), false, "dry in 4 s: there is time");
});

/** Pieces of 4 s and one of 10 s, from 36 s, which the viewer at 40 s is in. */
const ONE_LONG = [...evenly(4, 9), ...evenly(4, 90).map(second => second + 46)];

test("where the pieces are not of one length it takes as long as the piece this viewer is in", async t => {
  // At 2x: 5 s for the long piece, 2 s for any other.
  const room = roomOf(t, { boundaries: ONE_LONG });
  joinedAt(room, 100);
  assert.equal(await isAskedDown(room, 5), true, "dry in 5 s: no time is left; the other viewer's piece is one of 4 s");
});

test("a taller picture is asked for once the buffer holds the time the piece this viewer is in takes", async t => {
  // The picture is encoded at 480 lines and 2x and seen larger. The other viewer is in a piece of 4 s, which takes 2 s.
  for (const [held, asked] of [[4, null], [6, 540]]) {
    const { manager, session, viewer } = roomOf(t, { boundaries: ONE_LONG });
    joinedAt({ manager, session }, 100);
    Object.assign(session, { spec: outputSpec({ transcodeVideo: true, cutGrid: "keyframe" }), variantHeight: 480, encodeWidth: 854, encodeHeight: 480 });
    measureSpeed([...session.runs][0], 2);
    qualityStateOf(session).lastAloneSpeed = 2;
    viewer.noteVisiblePicture({ width: 1920, height: 1080 });
    const now = Date.now();
    for (const [ago, less] of [[8000, 2], [4000, 1], [0, 0]]) viewer.report({ bufferedAheadSec: held - less, positionSeconds: 40, playing: true }, now - ago);
    await manager.quality.noteViewerReported(session.id, "viewer");
    assert.equal(viewer.qualityAsk?.height ?? null, asked, `${held} s are held, the piece of 10 s takes 5 s`);
  }
});

test("a move to a better picture waits until this viewer holds the reserve of the piece they are in", async t => {
  // The viewer is in the piece of 10 s. Both outputs begin with a piece of 4 s, and the other viewer is in one.
  for (const [held, moved] of [[6, false], [12, true]]) {
    const { manager, session, viewer } = roomOf(t, { boundaries: ONE_LONG, at: 40 });
    joinedAt({ manager, session }, 100);
    const plain = { ...fmp4Format, initFileName: null };
    session.segmentFormat = plain;
    const prepared = outputOn(manager, { id: "ddddddddeeeeffff", key: `${KEY}/prepared`, spec: session.spec, timeline: session.timeline,
      segmentCount: session.segmentCount, segmentFormat: plain, file: session.file, output: session.output });
    manager.outputs.markStep(prepared);
    manager.segmentStore.publish(prepared.outputKey, "making-0-00009.mp4", plain, { bytes: Buffer.alloc(1000) });
    noteSameHeightSwitch(manager.viewers, "viewer", { askedHeights: [1080], outputId: prepared.id, outputKey: prepared.outputKey, direction: "up",
      changes: "limit", reason: "the check's", since: Date.now() });
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, Date.now());
    manager.renditions.noteViewerReported(session.id, "viewer");
    assert.equal(chosenOutputOf(manager.viewers, "viewer", 1080) === prepared.outputKey, moved, `${held} s are held`);
  }
});
