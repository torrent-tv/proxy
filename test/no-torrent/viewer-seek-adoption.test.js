/**
 * @file Where a seek and a report of the page put the viewer, in every state a viewing can be in (torrent-tv/meta#574,
 * AC 3.2, OpenSpec change `viewer-intents`, "Seek and report place the viewer together" and "The last seek is adopted once
 * and answered"). From the page's store to the viewer's record, with every part between them real.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Viewer } from "../../services/viewer/Viewer.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { adoptSeek, SEEK_A, SEEK_B, SEEK_C } from "./helpers/viewer-seeks.js";
import { FILE, intentsScene, PICTURE_ID } from "./support/viewer-intents-scene.js";

const STEP_ID = "3333333344445555", SOUND_ID = "4444444455556666";
const seekTo = (id, positionSeconds) => ({ id, positionSeconds });

/** A page connected and answered, with what it says at once. */
async function opened(scene, facts, { viewerId, before = () => {} } = {}) {
  const page = scene.page(viewerId);
  before(page);
  page.say(facts);
  const channel = scene.join(page);
  await scene.quiet();
  return { page, channel, viewer: scene.manager.viewers.get(page.viewerId) };
}

/** The one line of an adoption: what it must name, with any number of milliseconds. */
function assertAdopted(line, { id, position, from, viewer, outputs }) {
  const [, seconds] = /^\[viewing\] seek adopted id=\S+ position=(\S+) from=/.exec(line) ?? assert.fail(`no line of an adoption: ${line}`);
  assert.equal(Number(seconds), position, line);
  assert.match(line.replace(`position=${seconds} `, ""),
    new RegExp(`^\\[viewing\\] seek adopted id=${id} from=${from} viewer=${viewer} outputs=${outputs} ms=\\d+(\\.\\d+)?$`));
}
const adoptedLines = (scene) => scene.said("[viewing] seek adopted");

// The states of a viewing.

test("a file just opened: the viewer has the file and the place before there is an output (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: { ...FILE, fileIndex: 2 }, seek: seekTo(SEEK_A, 300) });
  assert.equal(viewer.source.sourceKey, FILE.sourceKey);
  assert.equal(viewer.source.selectedFileIndex, 2);
  assert.equal(viewer.positionSeconds(), 300);
  assert.equal(viewer.seek.id, SEEK_A);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true } });
  assert.equal(adoptedLines(scene).length, 1);
  assertAdopted(adoptedLines(scene)[0], { id: SEEK_A, position: 300, from: "seek", viewer: page.viewerId, outputs: 0 });
});

test("playing: the picture, the step and the soundtrack are kept, the viewer is moved once and the plan runs (AC 3.2)", async (t) => {
  let plans = 0;
  const scene = await intentsScene(t, { planned: () => { plans += 1; } });
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, { before: (one) => {
    scene.output({ viewers: [one.viewerId] });
    scene.output({ id: STEP_ID, height: 540, viewers: [one.viewerId] });
    scene.output({ id: SOUND_ID, audioOnly: true, viewers: [one.viewerId] });
  } });
  assert.equal(viewer.positionSeconds(), 100);
  const moved = t.mock.method(viewer, "moveTo").mock;
  const touched = t.mock.method(scene.manager.outputs, "touch").mock;
  const woken = t.mock.method(scene.manager.serving, "invalidateWaits").mock;
  plans = 0;
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.equal(moved.callCount(), 1);
  assert.equal(viewer.positionSeconds(), 900);
  assert.deepEqual([...viewer.outputs].sort(), [PICTURE_ID, STEP_ID, SOUND_ID].sort());
  assert.deepEqual(touched.calls.map(({ arguments: [output] }) => output.id).sort(), [PICTURE_ID, STEP_ID, SOUND_ID].sort());
  assert.equal(woken.callCount(), 0, "a seek wakes no held request");
  assert.ok(plans >= 1, "the plan runs");
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
  assertAdopted(adoptedLines(scene)[1], { id: SEEK_B, position: 900, from: "seek", viewer: page.viewerId, outputs: 3 });
});

test("the output was lost: the seek is adopted as without one (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, { before: (one) => {
    scene.output({ viewers: [one.viewerId] });
  } });
  await scene.manager.lifecycle.disposeSession(PICTURE_ID);
  assert.equal(viewer.outputs.size, 0, "the fixture has ended the session");
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 900);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
  assertAdopted(adoptedLines(scene)[1], { id: SEEK_B, position: 900, from: "seek", viewer: page.viewerId, outputs: 0 });
});

test("a session is being allocated: a seek is answered at once, and the output is taken for the viewer where they are then (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 300) });
  const output = scene.output();
  scene.manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  let allocated;
  const allocation = new Promise((resolve) => { allocated = resolve; });
  t.mock.method(scene.manager.opening, "open", async ({ claim }) => {
    await allocation;
    assert.equal(claim(output).admitted, true);
    return { output, existed: false, audio: { trackIndex: 0, transcode: false }, verdict: null };
  });
  const starting = scene.manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: page.viewerId });
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true }, "the answer does not wait for the allocation");
  assert.equal(viewer.outputs.size, 0);
  allocated();
  assert.equal(await starting, output);
  assert.equal(viewer.outputs.has(PICTURE_ID), true);
  assert.equal(viewer.positionSeconds(), 900);
  assert.equal(viewer.seek.id, SEEK_B, "a start is no seek");
  const placed = scene.said(`viewer ${page.viewerId} placed on ${PICTURE_ID}`);
  assert.equal(placed.length, 1);
  assert.match(placed[0], / at 900(\.0+)?s$/);
});

test("a new process: the viewer is placed by the report that names the seek (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 600), report: reportOf(SEEK_A, 2700) });
  assert.equal(viewer.positionSeconds(), 2700);
  assert.equal(viewer.seek.id, SEEK_A);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  assert.equal(adoptedLines(scene).length, 1);
  assertAdopted(adoptedLines(scene)[0], { id: SEEK_A, position: 2700, from: "report", viewer: page.viewerId, outputs: 0 });
});

test("made while the page was disconnected: one adoption follows, of the last seek (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  // A second connection of the page keeps the viewer; its channel carries no store.
  const { page, channel, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, { before: (one) => {
    scene.output({ viewers: [one.viewerId] });
  } });
  const beside = scene.open("proxy-control");
  scene.asks(page, beside, "/nothing");
  channel.close();
  await scene.quiet();
  assert.deepEqual(scene.gone, []);
  for (const [id, seconds] of [[SEEK_B, 300], [SEEK_C, 600], [SEEK_B, 1500]]) page.say({ seek: seekTo(id, seconds) });
  scene.join(page);
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 1500);
  assert.equal(adoptedLines(scene).length, 2);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
});

test("the adoption throws: the viewer stands where they stood, a report of that seek moves nobody, and the next seek is adopted (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  const broken = t.mock.method(Viewer.prototype, "moveTo", () => { throw new Error("no place"); });
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  broken.mock.restore();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: false, reason: "failed" });
  assert.equal(viewer.seek.id, SEEK_A, "a seek that failed is not the viewer's");
  assert.equal(scene.said("[viewing] seek failed").length, 1);
  assert.equal(adoptedLines(scene).length, 1);
  page.say({ report: reportOf(SEEK_B, 905) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 100);
  page.say({ seek: seekTo(SEEK_C, 1200) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 1200);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_C, adopted: true });
});

// Seek and report together.

test("a seek beside a report of the seek before: the viewer stands at the seek's position (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 50), report: reportOf(SEEK_A, 100) });
  assert.equal(viewer.positionSeconds(), 100);
  page.say({ report: reportOf(SEEK_A, 100, { bufferedAheadSec: 30 }) });
  await scene.quiet();
  assert.equal(viewer.bufferedSeconds, 30);
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 900);
  assert.equal(viewer.bufferedSeconds, 0, "nothing of the buffer at the place left");
  assertAdopted(adoptedLines(scene)[1], { id: SEEK_B, position: 900, from: "seek", viewer: page.viewerId, outputs: 0 });
});

test("a report of the adopted seek moves the viewer without a line; one of another seek does not move them (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 900) });
  page.say({ report: reportOf(SEEK_A, 905) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 905);
  page.say({ report: reportOf(SEEK_C, 20) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 905);
  assert.equal(adoptedLines(scene).length, 1);
});

test("a place of zero is a place: the start of the film, from a seek and from a report (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 600), report: reportOf(SEEK_A, 0) });
  assert.equal(viewer.positionSeconds(), 0);
  for (const positionSeconds of [50, 0, 50]) {
    page.say({ report: reportOf(SEEK_A, positionSeconds) });
    await scene.quiet();
    assert.equal(viewer.positionSeconds(), positionSeconds);
  }
  page.say({ seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 0);
});

for (const { name, facts, playing, waiting } of [
  { name: "paused", facts: { paused: true }, playing: false, waiting: false },
  { name: "not paused", facts: { paused: false }, playing: false, waiting: true },
  { name: "without a word about a pause", facts: {}, playing: false, waiting: true }
]) {
  test(`a file opened ${name}, before the first report, has a viewer who ${waiting ? "waits" : "neither plays nor waits"} (AC 3.2)`, async (t) => {
    const scene = await intentsScene(t);
    const { viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 0), ...facts });
    assert.deepEqual([viewer.playing, viewer.waiting], [playing, waiting]);
    assert.equal(viewer.pausedAt !== null, !waiting);
    assert.equal(viewer.forecastNeeded(SEEK_A), true, "nothing is known of their phase in this viewing yet");
  });
}

test("the adoption itself reads no pause when a report of its seek stands beside it (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  adoptSeek(scene.manager, "one", { id: SEEK_A, ...FILE, paused: true, report: reportOf(SEEK_A, 700) });
  const viewer = scene.manager.viewers.get("one");
  assert.deepEqual([viewer.positionSeconds(), viewer.waiting, viewer.pausedAt], [700, true, null]);
});

test("a pause beside a report of the same seek is not read: a new viewer waits (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 600), paused: true, report: reportOf(SEEK_A, 700) });
  assert.deepEqual([viewer.positionSeconds(), viewer.waiting, viewer.pausedAt], [700, true, null]);
});

for (const [phase, stated] of [
  ["plays", { playing: true, waiting: false }],
  ["has paused", { playing: false, waiting: false }],
  ["waits", { playing: false, waiting: true }]
]) {
  test(`a seek without a word about a pause leaves the phase of a viewer who ${phase}, and the forecast is needed until they report it (AC 3.2)`, async (t) => {
    const scene = await intentsScene(t);
    const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
    viewer.report({ seekId: SEEK_A, positionSeconds: 110, bufferedAheadSec: 5, ...stated });
    assert.equal(viewer.forecastNeeded(SEEK_A), stated.waiting);
    page.say({ seek: seekTo(SEEK_B, 900) });
    await scene.quiet();
    assert.equal(viewer.seek.id, SEEK_B);
    assert.deepEqual({ playing: viewer.playing, waiting: viewer.waiting }, stated);
    assert.equal(viewer.forecastNeeded(SEEK_B), true);
  });
}

test("a seek forgets the addresses given and keeps the output chosen and the one being sent (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  const { assignments } = viewer;
  assignments.choose(720, "chosen");
  assignments.give("picture", 720, 1, "given", "r1");
  const token = assignments.accept("sent");
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.equal(assignments.givenFor("picture", 720, 1), "");
  assert.equal(assignments.chosenFor(720), "chosen");
  assert.deepEqual([...assignments.heldKeys()].sort(), ["chosen", "sent"]);
  assignments.release(token);
  assert.deepEqual([...assignments.heldKeys()], ["chosen"]);
});

// The proxy's keeping of the time it answered, and of the identity.

/** Which seek the record names and when the proxy answered it. */
const answerOf = ({ id, answeredAt }) => ({ id, answeredAt });

test("the record of a seek is replaced by the next one, with the time of its own answer, and a start changes neither (AC-29, AC-32, AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const clock = { now: 1_000_000 };
  t.mock.method(Date, "now", () => clock.now);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  assert.deepEqual(answerOf(viewer.seek), { id: SEEK_A, answeredAt: 1_000_000 });
  clock.now += 4_000;
  page.say({ seek: seekTo(SEEK_B, 100) });
  await scene.quiet();
  assert.deepEqual(answerOf(viewer.seek), { id: SEEK_B, answeredAt: 1_004_000 });
  assert.match(adoptedLines(scene)[1], / ms=0$/, "counted from the message that brought this seek");
  clock.now += 4_000;
  const output = scene.output();
  t.mock.method(scene.manager.opening, "open", async ({ claim }) => {
    claim(output);
    return { output, existed: false, audio: { trackIndex: 0, transcode: false }, verdict: null };
  });
  await scene.manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: page.viewerId });
  assert.deepEqual(answerOf(viewer.seek), { id: SEEK_B, answeredAt: 1_004_000 });
});

test("another source registered during playback, and the first again: the seek is theirs as before and no forecast is needed (AC 3.2)",
  { timeout: 5000 }, async (t) => {
    const scene = await intentsScene(t);
    const playing = (positionSeconds) => reportOf(SEEK_A, positionSeconds, { playing: true, waiting: false });
    const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100), report: playing(100) });
    assert.equal(viewer.forecastNeeded(viewer.seek.id), false, "they play, and no forecast is needed");
    scene.manager.viewers.sourceRegistered(page.viewerId, "torrent:other");
    scene.manager.viewers.sourceRegistered(page.viewerId, FILE.sourceKey);
    page.say({ report: playing(101) });
    await scene.quiet();
    assert.equal(viewer.seek?.id, SEEK_A, "the seek is theirs as before");
    assert.equal(viewer.forecastNeeded(viewer.seek.id), false, "no forecast is needed");
  });

test("another source registered: the seek of the first one is not theirs there (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  scene.manager.viewers.sourceRegistered(page.viewerId, "torrent:other");
  assert.equal(viewer.seek, null);
});

test("another file: the viewer is on it with the seek of its store, and has nothing of the first one's subtitle (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 600), report: reportOf(SEEK_A, 700) });
  page.say({ subtitles: { fileIndex: FILE.fileIndex, trackIndex: 2 } });
  await scene.quiet();
  assert.equal(viewer.subtitle.trackIndex, 2);
  page.begins();
  page.say({ file: { ...FILE, fileIndex: 1 }, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.equal(viewer.source.selectedFileIndex, 1);
  assert.equal(viewer.positionSeconds(), 0);
  assert.equal(viewer.subtitle, null);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_B, adopted: true } });
});

test("a seek in the same file keeps the chosen subtitle (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 600) });
  scene.manager.viewers.selectsSubtitle(page.viewerId, FILE.sourceKey, FILE.fileIndex, 2);
  const chosen = structuredClone(viewer.subtitle);
  page.say({ seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(viewer.subtitle, chosen);
});

// Presence.

test("one of two connections closes: the viewer stays with their outputs, and their seeks are still heard on the other (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, channel: media, viewer } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, { before: (one) => {
    scene.output({ viewers: [one.viewerId] });
  } });
  scene.join(page, scene.open("proxy-control"));
  await scene.quiet();
  media.close();
  await scene.quiet();
  assert.deepEqual(scene.gone, []);
  assert.equal(scene.manager.viewers.get(page.viewerId), viewer);
  assert.deepEqual([...viewer.outputs], [PICTURE_ID]);
  assert.equal(adoptedLines(scene).length, 1, "the second connection brings no second adoption");
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.equal(viewer.positionSeconds(), 900);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_B, adopted: true } });
});

test("the last connection closes and the page returns: the same seek is adopted once more, at the last report's place (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  const { page, channel } = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  page.say({ report: reportOf(SEEK_A, 130) });
  await scene.quiet();
  channel.close();
  await scene.quiet();
  assert.deepEqual(scene.gone, [page.viewerId]);
  assert.equal(scene.manager.viewers.get(page.viewerId), null);
  scene.join(page);
  await scene.quiet();
  const viewer = scene.manager.viewers.get(page.viewerId);
  assert.equal(viewer.positionSeconds(), 130);
  assert.equal(viewer.seek.id, SEEK_A);
  assert.equal(adoptedLines(scene).length, 2);
  assertAdopted(adoptedLines(scene)[1], { id: SEEK_A, position: 130, from: "report", viewer: page.viewerId, outputs: 0 });
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true } });
});

test("a viewer's name in the lines of the log cannot begin a line of its own (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, { viewerId: "x\n[viewing] seek adopted id=forged" });
  assert.equal(adoptedLines(scene).length, 1);
  assert.equal(scene.lines.some((line) => line.includes("\n")), false);
});

test("one viewer seeks, reports and leaves: place, phase, choice, entries and store of another on the same output are as they were (AC 3.2)", async (t) => {
  const scene = await intentsScene(t);
  let output;
  const both = { before: (one) => {
    output ??= scene.output();
    scene.manager.viewers.of(output, one.viewerId);
  } };
  const other = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, both);
  const one = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) }, both);
  scene.manager.viewers.selectsSubtitle(other.page.viewerId, FILE.sourceKey, FILE.fileIndex, 2);
  other.viewer.assignments.give("picture", 720, 1, output.outputKey, "r1");
  other.viewer.playing = true;
  other.viewer.waiting = false;
  const state = () => structuredClone({ position: other.viewer.position, playing: other.viewer.playing, waiting: other.viewer.waiting,
    seek: other.viewer.seek, subtitle: other.viewer.subtitle, outputs: [...other.viewer.outputs],
    given: other.viewer.assignments.givenFor("picture", 720, 1), read: other.page.read });
  const before = state();
  one.page.say({ seek: seekTo(SEEK_B, 900), paused: true, report: reportOf(SEEK_B, 905) });
  await scene.quiet();
  assert.equal(one.viewer.positionSeconds(), 905);
  one.channel.close();
  await scene.quiet();
  assert.deepEqual(state(), before);
  assert.deepEqual(scene.gone, [one.page.viewerId]);
  other.page.say({ seek: seekTo(SEEK_B, 300) });
  await scene.quiet();
  assert.equal(other.viewer.positionSeconds(), 300);
});

test("a page that writes a fact it may not write loses its whole connection, and another viewer goes on (AC 3.2)", async (t) => {
  const { rawWriter } = await import("./helpers/contract-stores.js");
  const scene = await intentsScene(t);
  const other = await opened(scene, { file: FILE, seek: seekTo(SEEK_A, 100) });
  const hostile = await rawWriter({ type: "viewer.sync" });
  hostile.store.setValues({ file: FILE, seek: { ...seekTo(SEEK_A, 100), generation: 7 } });
  const page = scene.page("hostile", { intents: Object.assign(hostile, { together: (write) => write() }) });
  const media = scene.open("proxy", "hostile-peer"), control = scene.open("proxy-control", "hostile-peer");
  scene.join(page, media);
  await scene.quiet();
  assert.deepEqual([media.isOpen(), control.isOpen()], [false, false]);
  assert.equal(scene.said("[sync] refused type=viewer.sync").length, 1);
  assert.equal(adoptedLines(scene).length, 1);
  assert.equal(scene.manager.viewers.get("hostile"), null, "who has no connection is not here");
  other.page.say({ seek: seekTo(SEEK_B, 300) });
  await scene.quiet();
  assert.equal(other.viewer.positionSeconds(), 300);
});
