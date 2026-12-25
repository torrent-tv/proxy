/**
 * @file The segment a player waits for just before its viewer's place is
 * ranked as the place is, for as long as the request for it is held, and no
 * other request ranks anything (torrent-tv/meta#261).
 *
 * The real wiring from the held request to the maps, with the real plan; only
 * the last step of the plan, which starts encoders, does nothing. No check
 * asks for a plan itself unless it says so: a hold that begins or ends asks
 * for one.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { handleTranscodeSessionFileGet } from "../../routes/transcode/session-file/get.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { waitForRequestedFile, waitForSessionFile } from "../../services/server/transcode-session-files.js";
import { viewerStartsOn } from "../../services/viewer/PriorityMap.js";
import { PriorityOrchestrator } from "../../services/viewer/PriorityOrchestrator.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { untilWatchIsLive } from "./helpers/store-watch.js";
import { settle, until, within } from "./helpers/wait.js";

const PICTURE_ID = "2222222233334444", SOUND_ID = "4444444455556666";
const VIEWER = "viewer-a", OTHER_VIEWER = "viewer-b";
// The picture's file, and the soundtrack's own beside it.
const PICTURE_FILE = 0, SOUND_FILE = 1;
/** A wait that has not ended by then is a failure of the check, named, and never the measurement. */
const BACKSTOP_MS = 10_000;

// The boundary measured on Home Assistant on 2026-12-25: #104 starts at 779.947 s, and a seek went to 780 s.
const BOUNDARY = 779.947, SEEK = 780;
const PICTURE_SEGMENT = 7.5, SOUND_SEGMENT = 4.8, SEGMENTS = 400;
const PICTURE_GRID = Array.from({ length: SEGMENTS + 1 }, (_, index) =>
  index < 104 ? index * PICTURE_SEGMENT : BOUNDARY + (index - 104) * PICTURE_SEGMENT);
const FILM_SECONDS = PICTURE_GRID.at(-1);
const SOUND_GRID = Array.from({ length: Math.floor(FILM_SECONDS / SOUND_SEGMENT) + 1 }, (_, index) => index * SOUND_SEGMENT);

/** The second of the map a viewer counted from this moment stands at. */
const second = seconds => Math.floor(seconds);
/** The same for the published start of a segment of the picture. */
const startOf = segment => second(PICTURE_GRID[segment]);

/**
 * The picture of a film and its soundtrack, which is a file of its own, with
 * these viewers on both.
 *
 * @param {object} t - The test context.
 * @param {{ viewers?: string[], timeline?: Timeline, soundTimeline?: Timeline, seconds?: number }} [options] -
 *   `timeline` is the picture's; `seconds` is the film's length.
 */
function film(t, { viewers = [VIEWER], timeline = new Timeline({ boundaries: PICTURE_GRID, cutGrid: "uniform" }),
  soundTimeline = new Timeline({ boundaries: SOUND_GRID, cutGrid: "uniform" }), seconds = FILM_SECONDS } = {}) {
  const published = [];
  const { manager, cleanup } = managerWithOwnStore({ setPriorityMap: map => { published.push(map); } });
  manager.encodeOrchestrator.reconcile = () => {};
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, line => { lines.push(String(line)); });
  }
  const file = new SourceFile({ sourceKey: "source-1", fileIndex: PICTURE_FILE, name: "video.mkv" }).learn({ durationSeconds: seconds });
  const outputs = [
    { id: PICTURE_ID, spec: outputSpec({ audioSeparate: true }), timeline },
    { id: SOUND_ID, audioOnly: true, spec: outputSpec({ audioOnly: true, audioFileIndex: SOUND_FILE }),
      timeline: soundTimeline }
  ];
  const [picture, sound] = outputs.map(output =>
    outputOn(manager, { ...output, key: output.spec.toKey(), file, segmentCount: output.timeline.segmentCount }));
  for (const viewer of viewers) join(viewer);
  const cancels = [];
  t.after(async () => {
    for (const cancel of cancels) cancel();
    await settle();
    await manager.lifecycle.disposeAll();
    cleanup();
  });

  function join(viewer) {
    for (const output of [picture, sound]) manager.viewers.of(output, viewer);
  }

  async function seek(seconds, { viewer = VIEWER, generation } = {}) {
    assert.equal(manager.viewerRequests.requestSeek(PICTURE_ID, seconds, viewer, generation), true);
    await settle();
  }

  /** Follows a request until it is held or answered. */
  async function held(fileName, answer, cancel) {
    cancels.push(cancel);
    const request = { answer, cancel, answered: false };
    const over = () => { request.answered = true; };
    answer.then(over, over);
    const waiting = () => lines.filter(line => line.startsWith(`[hold] ${fileName} of `) && line.includes(" waits: ")).length;
    const before = waiting();
    await until(() => waiting() > before || request.answered, `the request for ${fileName} to be held`);
    await settle(2);
    assert.equal(request.answered, false, `the request for ${fileName} is held`);
    return request;
  }

  /** A player's request for a segment of an output, or for the file named, held. */
  function ask(segment, { viewer = VIEWER, output = picture, stillGiven = null, generation } = {}) {
    const fileName = typeof segment === "string" ? segment : fmp4Format.segmentFileName(segment);
    let cancel;
    const gone = new Promise(resolve => { cancel = resolve; });
    return held(fileName, waitForSessionFile(manager.serving, output.id, fileName,
      { until: gone, consumerId: viewer, generation, stillGiven }), cancel);
  }

  /** The same through the route, which knows the viewing the page made the request in. */
  function askInViewing(segment, generation) {
    const fileName = fmp4Format.segmentFileName(segment);
    const raw = new EventEmitter();
    const reply = { raw: new EventEmitter(), code: () => reply, header: () => reply, send: () => reply };
    const answer = handleTranscodeSessionFileGet(
      { params: { sessionId: PICTURE_ID, fileName }, query: { consumer: VIEWER, generation: String(generation) }, raw },
      reply, { serving: manager.serving, viewerRequests: manager.viewerRequests });
    return held(fileName, answer, () => raw.emit("aborted"));
  }

  /** The page's warm-up of an output, which is no request of the player's, held. */
  function warmUp(segment) {
    const fileName = fmp4Format.segmentFileName(segment);
    const raw = new EventEmitter();
    const answer = waitForRequestedFile({ raw }, { raw: new EventEmitter() }, manager.serving, PICTURE_ID, fileName, VIEWER);
    return held(fileName, answer, () => raw.emit("aborted"));
  }

  /** Waits until a held request woken by a seek has been looked at again: kept, or answered. */
  async function lookedAtAgain(segment, request) {
    const kept = `[hold] ${fmp4Format.segmentFileName(segment)} kept across a seek`;
    await until(() => request.answered || lines.some(line => line.startsWith(kept)), "the request to be looked at again");
    await settle(2);
  }

  async function keptAcrossSeek(segment, request) {
    await lookedAtAgain(segment, request);
    assert.equal(request.answered, false, "the request is still held");
  }

  return {
    manager, picture, sound, lines, published, join, seek, ask, askInViewing, warmUp, lookedAtAgain, keptAcrossSeek,
    viewer: () => manager.viewers.get(VIEWER),
    rank: segment => manager.encodeOrchestrator.rankAt(picture.outputKey, segment),
    /** Where the viewers of an output are counted from, in seconds of film. */
    countedOn: output => viewerStartsOn(manager.priority.mapForOutput(output.outputKey)),
    /** The same for the bytes of a file. */
    countedIn: fileIndex => viewerStartsOn(manager.priority.mapFor("source-1", fileIndex))
  };
}

/** Asserts where the viewers are counted from on the picture and in its file. */
function assertPicture(one, seconds, message) {
  assert.deepEqual(one.countedOn(one.picture), seconds, `the picture: ${message}`);
  assert.deepEqual(one.countedIn(PICTURE_FILE), seconds, `the picture's file: ${message}`);
}

/** A viewer at 780 s, in #104, whose player waits for #103. */
async function waitingBeforePlace(t, options) {
  const one = film(t, options);
  await one.seek(SEEK);
  assertPicture(one, [SEEK], "the place, before the player asks");
  return { one, request: await one.ask(103, options) };
}

test("the segment waited for just before the place is ranked first, and the film after it in order", async t => {
  const { one } = await waitingBeforePlace(t);
  const { rank, topRank } = one.rank(103);
  assert.equal(rank, topRank, "#103 has the highest rank");
  const after = Array.from({ length: 20 }, (_, index) => one.rank(103 + index).rank);
  assert.deepEqual(after, after.toSorted((left, right) => right - left), "and no segment after it is ranked above one before that");
  assert.ok(one.rank(104).rank > one.rank(110).rank, "#104 is wanted sooner than the film further on");
  assert.ok(one.rank(101).rank < one.rank(110).rank, "and the film behind it later than that");
  assertPicture(one, [startOf(103)], "the start of #103");
});

test("the viewer's place is not changed by the segment waited for", async t => {
  const { one } = await waitingBeforePlace(t);
  assertPicture(one, [startOf(103)], "the start of #103");
  assert.equal(one.viewer().positionSeconds(), SEEK);
});

for (const { name, place, segment } of [
  { name: "exactly at a segment's start", place: BOUNDARY, segment: 103 },
  { name: "inside a segment", place: 784, segment: 103 },
  { name: "just before a boundary", place: 779.9, segment: 102 },
  { name: "in the second segment of the film", place: 8, segment: 0 },
  { name: "in the last segment of the film", place: FILM_SECONDS - 1, segment: SEGMENTS - 2 }
]) {
  test(`with the place ${name}, the segment before it is ranked as the place`, async t => {
    const one = film(t);
    await one.seek(place);
    await one.ask(segment);
    assertPicture(one, [startOf(segment)], `the start of #${segment}`);
  });
}

test("the segment of the place and the start counted from are those the player was told", async t => {
  // Corrected since: by the live table 780 s lies in #103, which starts at 774 s.
  const boundaries = PICTURE_GRID.with(103, 774).with(104, 781);
  const { one } = await waitingBeforePlace(t, { timeline: new Timeline({ boundaries, published: PICTURE_GRID, cutGrid: "uniform" }) });
  assertPicture(one, [startOf(103)], "the published start of #103");
});

test("a paused viewer is counted from the segment waited for too", async t => {
  const one = film(t);
  one.viewer().report({ playing: false, waiting: false, bufferedAheadSec: 0 });
  await one.seek(SEEK);
  assert.notEqual(one.viewer().pausedAt, null, "the viewer is paused");
  await one.ask(103);
  assertPicture(one, [startOf(103)], "the start of #103");
});

test("a request for the segment before the place that comes before the seek is kept and ranked", async t => {
  const one = film(t);
  await one.seek(100);
  const request = await one.ask(103);
  assertPicture(one, [100], "the place, far before the segment asked for");
  await one.seek(SEEK);
  await one.keptAcrossSeek(103, request);
  assertPicture(one, [startOf(103)], "the start of #103");
});

test("a request made in the viewing its seek has not announced yet is kept and ranked", async t => {
  const one = film(t);
  await one.seek(100, { generation: 1 });
  const request = await one.askInViewing(103, 2);
  await one.seek(SEEK, { generation: 2 });
  await one.keptAcrossSeek(103, request);
  assertPicture(one, [startOf(103)], "the start of #103");
});

test("a request for a segment two before the place is not kept across the seek", async t => {
  const one = film(t);
  await one.seek(100);
  const request = await one.ask(102);
  await one.seek(SEEK);
  assert.equal((await within(request.answer, BACKSTOP_MS, "the request to be freed")).kind, "superseded");
  assertPicture(one, [SEEK], "the place");
});

for (const { name, end, kind } of [
  { name: "cancelled", kind: "cancelled", end: (one, request) => request.cancel() },
  { name: "served", kind: "file",
    end: one => writeFile(path.join(one.picture.dirPath, fmp4Format.segmentFileName(103)), Buffer.alloc(256, 0x5a)) },
  { name: "answered with a failure of production", kind: "failed", end: one => {
    one.manager.encodeRuns.hasFailed = () => true;
    one.manager.serving.invalidateWaits(one.picture);
  } },
  { name: "given to another output", kind: "reassigned", end: (one, request, address) => {
    address.given = false;
    one.manager.serving.invalidateWaits(one.picture);
  } }
]) {
  test(`once the request is ${name}, the film is ranked by the place again`, async t => {
    const one = film(t);
    const address = { given: true };
    await untilWatchIsLive(one.manager.segmentStore, one.picture.outputKey, one.picture.dirPath);
    await one.seek(SEEK);
    const request = await one.ask(103, { stillGiven: () => address.given });
    assertPicture(one, [startOf(103)], "the start of #103, while the request is held");
    await end(one, request, address);
    const answer = await within(request.answer, BACKSTOP_MS, "the request to end");
    assert.equal(answer.kind, kind);
    answer.stream?.destroy();
    await settle(2);
    assertPicture(one, [SEEK], "the place, after the request");
  });
}

test("once the request ends with an error, the film is ranked by the place again", async t => {
  const { one, request } = await waitingBeforePlace(t);
  assertPicture(one, [startOf(103)], "the start of #103, while the request is held");
  one.manager.serving.getFileStream = async () => { throw new Error("the store cannot be read"); };
  one.manager.serving.invalidateWaits(one.picture);
  await assert.rejects(within(request.answer, BACKSTOP_MS, "the request to end"), /the store cannot be read/);
  await settle(2);
  assertPicture(one, [SEEK], "the place, after the request");
});

test("once the page closes the request, the film is ranked by the place again", async t => {
  const one = film(t);
  await one.seek(SEEK, { generation: 2 });
  const request = await one.askInViewing(103, 2);
  assertPicture(one, [startOf(103)], "the start of #103, while the request is held");
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the route to end");
  await settle(2);
  assertPicture(one, [SEEK], "the place, after the request");
});

test("a seek to another place ends the wait, and the film is ranked by that place", async t => {
  const { one, request } = await waitingBeforePlace(t);
  assertPicture(one, [startOf(103)], "the start of #103, while the request is held");
  await one.seek(1200);
  assert.equal((await within(request.answer, BACKSTOP_MS, "the request to be freed")).kind, "superseded");
  await settle(2);
  assertPicture(one, [1200], "the new place");
});

test("a seek inside the same segment leaves the request to an earlier viewing, which ranks nothing", async t => {
  const one = film(t);
  await one.seek(SEEK, { generation: 2 });
  const request = await one.askInViewing(103, 2);
  assertPicture(one, [startOf(103)], "the start of #103, while the request is of this viewing");
  await one.seek(785, { generation: 3 });
  await one.lookedAtAgain(103, request);
  assertPicture(one, [785], "the new place");
});

test("a viewer who has played into the next segment is counted from their place", async t => {
  const { one } = await waitingBeforePlace(t);
  assertPicture(one, [startOf(103)], "the start of #103, while the place is in #104");
  one.viewer().report({ playing: true, waiting: false, bufferedAheadSec: 0, positionSeconds: 788 });
  one.manager.encodeRuns.planEncodersNow();
  assertPicture(one, [788], "the place in #105");
});

test("of two requests for the segment before the place, the one still held keeps it ranked", async t => {
  const { one, request } = await waitingBeforePlace(t);
  const repeated = await one.ask(103);
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the first request to end");
  await settle(2);
  assertPicture(one, [startOf(103)], "the start of #103, while the second request is held");
  repeated.cancel();
  await within(repeated.answer, BACKSTOP_MS, "the second request to end");
  await settle(2);
  assertPicture(one, [SEEK], "the place, after both");
});

test("requests ahead of the place do not take the rank from the one before it, nor keep it", async t => {
  const { one, request } = await waitingBeforePlace(t);
  for (const segment of [104, 105, 106]) await one.ask(segment);
  assertPicture(one, [startOf(103)], "the start of #103, with later requests beside it");
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the request for #103 to end");
  await settle(2);
  assertPicture(one, [SEEK], "the place, with only the later requests held");
});

for (const { name, leave } of [
  { name: "the film", leave: one => one.manager.viewers.hasGone(VIEWER) },
  { name: "the picture and still has the sound", leave: one => one.manager.viewers.leaves(one.picture, VIEWER) }
]) {
  test(`a viewer who has left ${name} leaves no wait behind`, async t => {
    const { one, request } = await waitingBeforePlace(t);
    assertPicture(one, [startOf(103)], "the start of #103, while the request is held");
    leave(one);
    await settle(2);
    assertPicture(one, [], "nobody");
    request.cancel();
    assert.equal((await within(request.answer, BACKSTOP_MS, "the request to end")).kind, "cancelled");
    one.join(VIEWER);
    await one.seek(SEEK);
    assertPicture(one, [SEEK], "the place of the viewer who came back");
  });
}

test("another viewer at the same place, and both on the sound, are counted from their place", async t => {
  const one = film(t, { viewers: [VIEWER, OTHER_VIEWER] });
  for (const viewer of [VIEWER, OTHER_VIEWER]) await one.seek(SEEK, { viewer });
  await one.ask(103);
  assertPicture(one, [startOf(103), SEEK], "one from #103, the other from the place");
  assert.deepEqual(one.countedOn(one.sound), [SEEK], "the sound");
  assert.deepEqual(one.countedIn(SOUND_FILE), [SEEK], "the sound's file");
});

test("a wait for the sound's segment before the place counts the viewer from it on the sound alone", async t => {
  const one = film(t);
  await one.seek(SEEK);
  // 780 s lies in #162 of the sound.
  await one.ask(161, { output: one.sound });
  assert.deepEqual(one.countedOn(one.sound), [second(SOUND_GRID[161])], "the sound");
  assert.deepEqual(one.countedIn(SOUND_FILE), [second(SOUND_GRID[161])], "the sound's file");
  assertPicture(one, [SEEK], "the place");
});

test("the log says once per hold that the viewer is counted from the segment waited for", async t => {
  const { one, request } = await waitingBeforePlace(t);
  const said = () => one.lines.filter(line => line.includes(VIEWER) && /\b0*103\b/.test(line) && /\b0*104\b/.test(line));
  one.manager.encodeRuns.planEncodersNow();
  one.manager.serving.invalidateWaits(one.picture);
  await one.lookedAtAgain(103, request);
  one.manager.encodeRuns.planEncodersNow();
  assert.equal(said().length, 1, "one line, however often the plan is made and the request looked at");
  const [line] = said();
  assert.ok(line.includes(PICTURE_ID) || line.includes(one.picture.outputKey), `the output is named: ${line}`);
  assert.match(line, /\b780(?:\.0+)?(?!\.?\d)/, "and the place");
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the request to end");
  await one.ask(103);
  assert.equal(said().length, 2, "and one more for the next hold");
});

for (const { name, place, segments } of [
  { name: "#0, far behind the place", place: PICTURE_GRID[354] + 1, segments: [0] },
  { name: "#352, two before the place", place: PICTURE_GRID[354] + 1, segments: [352] },
  { name: "the segment of the place", place: SEEK, segments: [104] },
  { name: "several segments after the place", place: SEEK, segments: [105, 106, 107, 108] },
  { name: "the segment of a place just before its end", place: 779.9, segments: [103] },
  { name: "#0, with the place in it", place: 3, segments: [0] },
  { name: "the init segment, with the place in #0", place: 3, segments: [fmp4Format.initFileName] }
]) {
  test(`a request for ${name} ranks nothing`, async t => {
    const one = film(t);
    await one.seek(place);
    for (const segment of segments) await one.ask(segment);
    one.manager.encodeRuns.planEncodersNow();
    assertPicture(one, [second(place)], "the place");
  });
}

test("a request of an earlier viewing for the segment before the place ranks nothing", async t => {
  const one = film(t);
  await one.seek(100, { generation: 1 });
  await one.seek(SEEK, { generation: 2 });
  await one.askInViewing(103, 1);
  assertPicture(one, [SEEK], "the place");
});

test("a request that names no viewer ranks nothing", async t => {
  const one = film(t);
  await one.seek(SEEK);
  await one.ask(103, { viewer: "" });
  assertPicture(one, [SEEK], "the place");
});

test("a request of an earlier viewing for the segment just before the new place is superseded by the seek", async t => {
  const one = film(t);
  await one.seek(100, { generation: 1 });
  const request = await one.ask(103, { generation: 1 });
  await one.seek(SEEK, { generation: 2 });
  assert.equal((await within(request.answer, BACKSTOP_MS, "the request to be freed")).kind, "superseded");
  assertPicture(one, [SEEK], "the place");
});

test("a request that names no viewer is not kept across the seek for the segment just before the place", async t => {
  const one = film(t);
  await one.seek(100);
  const request = await one.ask(103, { viewer: "" });
  await one.seek(SEEK);
  assert.equal((await within(request.answer, BACKSTOP_MS, "the request to be freed")).kind, "superseded");
});

test("a paused viewer whose film at the place is ready keeps the rank of one who waits, for the segment waited for", async t => {
  const one = film(t, { viewers: [VIEWER, OTHER_VIEWER] });
  const elsewhere = 2000;
  // Everything but #103 is made, so what is wanted first at the place itself is ready.
  t.mock.method(one.manager.segmentStore, "isClosed", (key, index) => index !== 103);
  one.viewer().report({ playing: false, waiting: false, bufferedAheadSec: 0 });
  await one.seek(elsewhere, { viewer: OTHER_VIEWER });
  await one.seek(SEEK);
  // Paused an hour ago: far longer than the urgent span, so a lowered rank is far below the other's.
  one.viewer().pausedAt -= 3_600_000;
  one.manager.encodeRuns.planEncodersNow();
  const map = () => one.manager.priority.mapForOutput(one.picture.outputKey);
  assert.equal(map().at(SEEK).deferred, true, "before the wait, the paused viewer's film is deferred");
  await one.ask(103);
  const waited = map().at(startOf(103));
  assert.equal(waited.deferred, false, "while the segment is waited for, it is not");
  assert.equal(waited.priority, map().at(elsewhere).priority, "and it ranks as the place of the viewer who plays");
  const { rank, topRank } = one.rank(103);
  assert.equal(rank, topRank, "#103 has the highest rank");
});

test("the opening demand follows the segment waited for, and is current while the wait lasts", async t => {
  const opening = { generation: 0, waitId: "wait-1", openingId: "opening-1" };
  t.mock.method(ViewerPlaybackState.prototype, "openingFor", () => opening);
  const one = film(t);
  await one.seek(SEEK);
  const demand = () => one.published.findLast(map => map.fileIndex === PICTURE_FILE && map.openingDemands)
    .openingDemands.find(stated => stated.outputKey === one.picture.outputKey);
  const request = await one.ask(103);
  const waited = demand();
  assert.equal(waited.from, startOf(103), "from the start of #103");
  assert.equal(waited.firstSegmentIndex, 103, "and #103 is the opening's first segment");
  assert.equal(waited.firstSegmentIsCurrent(), true, "which is current while #103 is waited for");
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the request to end");
  await settle(2);
  assert.equal(waited.firstSegmentIsCurrent(), false, "and no longer once the wait ends");
  assert.equal(demand().from, SEEK, "then from the place");
  assert.equal(demand().firstSegmentIndex, 104, "in #104");
});

test("a warm-up of the segment just before the place ranks nothing", async t => {
  const one = film(t);
  await one.seek(SEEK);
  await one.warmUp(103);
  assertPicture(one, [SEEK], "the place");
});

test("a request of a viewing its seek has not announced yet ranks nothing until then", async t => {
  const one = film(t);
  await one.seek(SEEK, { generation: 1 });
  await one.askInViewing(103, 2);
  assertPicture(one, [SEEK], "the place");
});

test("a request that names no viewing is kept across a seek and ranked", async t => {
  const one = film(t);
  await one.seek(100, { generation: 1 });
  const request = await one.ask(103);
  await one.seek(SEEK, { generation: 2 });
  await one.keptAcrossSeek(103, request);
  assertPicture(one, [startOf(103)], "the start of #103");
});

test("a seek drops the wait at once, before the held request is looked at again", async t => {
  const { one } = await waitingBeforePlace(t);
  assert.equal(one.viewer().waitsForSegment(one.picture.id, 103), true, "#103 is waited for");
  one.manager.viewerRequests.requestSeek(PICTURE_ID, 1200, VIEWER);
  assert.equal(one.viewer().waitsForSegment(one.picture.id, 103), false, "and no longer once the seek is taken");
});

test("a request ahead of the place that has ended is not counted when the place passes it", async t => {
  const one = film(t);
  await one.seek(SEEK);
  const request = await one.ask(105);
  request.cancel();
  await within(request.answer, BACKSTOP_MS, "the request to end");
  const later = PICTURE_GRID[106] + 1;
  one.viewer().report({ playing: true, waiting: false, bufferedAheadSec: 0, positionSeconds: later });
  one.manager.encodeRuns.planEncodersNow();
  assertPicture(one, [second(later)], "the place in #106");
});

test("a wait for the picture's segment does not count the viewer from the sound's segment of the same number", async t => {
  const one = film(t);
  // 8 s lies in #1 of the picture and in #1 of the sound.
  await one.seek(8);
  await one.ask(0);
  assertPicture(one, [0], "the start of the picture's #0");
  assert.deepEqual(one.countedOn(one.sound), [8], "the sound");
});

test("a request for the segment of the place is not logged as counting the viewer", async t => {
  const one = film(t);
  await one.seek(SEEK);
  await one.ask(104);
  one.manager.encodeRuns.planEncodersNow();
  assert.deepEqual(one.lines.filter(line => line.includes("is counted from")), []);
});

test("the plan is asked for when the wait begins and when it ends, and for no other hold or look", async t => {
  const one = film(t);
  await one.seek(SEEK);
  const asked = t.mock.method(one.manager.encodeRuns, "planEncodersSoon").mock;
  const end = async request => {
    request.cancel();
    await within(request.answer, BACKSTOP_MS, "the request to end");
    await settle(2);
  };
  await end(await one.ask(105));
  assert.equal(asked.callCount(), 0, "a request ahead of the place begins and ends");
  const request = await one.ask(103);
  assert.equal(asked.callCount(), 1, "the wait begins");
  one.manager.serving.invalidateWaits(one.picture);
  await settle(5);
  assert.equal(asked.callCount(), 1, "the held request is looked at again");
  await end(request);
  assert.equal(asked.callCount(), 2, "the wait ends");
});

test("holding the init segment with the place in #0 asks for no plan", async t => {
  const one = film(t);
  await one.seek(3);
  const asked = t.mock.method(one.manager.encodeRuns, "planEncodersSoon").mock;
  await one.ask(fmp4Format.initFileName);
  assert.equal(asked.callCount(), 0);
});

/** A grid of segments `step` long up to `end`, where the last one stops. */
const gridTo = (end, step) => Array.from({ length: Math.ceil(end / step) + 1 }, (_, index) => Math.min(index * step, end));
const uniform = boundaries => new Timeline({ boundaries, cutGrid: "uniform" });

/**
 * A film of 1420 s: by default the picture is #0 to #141 of 10 s, the last from 1410 s, and the sound #0 to #283 of 5 s, the last
 * from 1415 s.
 */
function shortFilm(t, { seconds = 1420, pictureEnd = seconds, soundEnd = seconds, timeline = uniform(gridTo(pictureEnd, 10)) } = {}) {
  return film(t, { seconds, timeline, soundTimeline: uniform(gridTo(soundEnd, 5)) });
}

/** Asserts where the viewers are counted from on the sound and in its file. */
function assertSound(one, seconds, message) {
  assert.deepEqual(one.countedOn(one.sound), seconds, `the sound: ${message}`);
  assert.deepEqual(one.countedIn(SOUND_FILE), seconds, `the sound's file: ${message}`);
}

/** Asserts that this segment of the picture has the highest rank, above the start of the film. */
function assertRankedFirst(one, segment) {
  const { rank, topRank } = one.rank(segment);
  assert.equal(rank, topRank, `#${segment} has the highest rank`);
  assert.ok(rank > one.rank(0).rank, `and ranks above #0`);
}

for (const { name, asked } of [
  { name: "no request held", asked: false },
  { name: "the last segment asked for", asked: true }
]) {
  test(`at the very end of the film, with ${name}, the viewer is counted from the last segment`, async t => {
    const one = shortFilm(t);
    await one.seek(1420);
    if (asked) await one.ask(141);
    assertPicture(one, [1410], "the start of #141");
    assertSound(one, [1415], "the start of its #283");
    assertRankedFirst(one, 141);
  });
}

test("a place beyond the end of the film is counted from the last segment", async t => {
  const one = shortFilm(t);
  await one.seek(1500);
  assertPicture(one, [1410], "the start of #141");
  assertSound(one, [1415], "the start of its #283");
  assertRankedFirst(one, 141);
});

test("at the end of a film whose length is no whole number of seconds, the viewer is counted from the last segment", async t => {
  // The last segment of each runs on past 1420 s: #141 of the picture from 1410 s and #283 of the sound from 1415 s.
  const one = film(t, { seconds: 1420.5, timeline: uniform(gridTo(1420, 10).with(-1, 1420.5)),
    soundTimeline: uniform(gridTo(1420, 5).with(-1, 1420.5)) });
  await one.seek(1420.5);
  assertPicture(one, [1410], "the start of #141");
  assertSound(one, [1415], "the start of its #283");
});

test("at the end of the film the last segment is counted from where the player was told it starts", async t => {
  const published = gridTo(1420, 10);
  const one = shortFilm(t, { timeline: new Timeline({ boundaries: published.with(141, 1409), published, cutGrid: "uniform" }) });
  await one.seek(1420);
  assertPicture(one, [1410], "the published start of #141");
});

test("with the place at the end, the segment before the last is ranked first while it is waited for", async t => {
  const one = shortFilm(t);
  await one.seek(1420);
  await one.ask(140);
  assertPicture(one, [1400], "the start of #140");
  assertSound(one, [1415], "the start of its #283");
  assertRankedFirst(one, 140);
});

test("past the end of a sound that stops before the picture, the viewer is counted from its last segment", async t => {
  const one = shortFilm(t, { soundEnd: 1400 });
  await one.seek(1405);
  assertSound(one, [1395], "the start of its #279");
  assertPicture(one, [1405], "the place");
});

test("past the end of a picture that stops before the sound, the viewer is counted from its last segment", async t => {
  const one = shortFilm(t, { pictureEnd: 1400 });
  await one.seek(1405);
  assertPicture(one, [1390], "the start of #139");
  assertSound(one, [1405], "the place");
});

test("a place just before the end of the film stays the place", async t => {
  const one = shortFilm(t);
  await one.seek(1419.5);
  assertPicture(one, [1419], "the place");
  assertSound(one, [1419], "the place");
});

test("an output whose grid is not known yet is counted from the place", async t => {
  const one = shortFilm(t, { timeline: uniform([]) });
  await one.seek(700);
  assertPicture(one, [700], "the place");
});

/** The picture's map as a count of its own makes it, with the urgent film of every viewer taken as ready. */
function pictureMapAlone(one) {
  const priority = new PriorityOrchestrator({ viewers: one.manager.viewers, urgentReadyFor: () => true });
  priority.publishFor({ sessionGroups: [[one.picture]] });
  return priority.mapForOutput(one.picture.outputKey);
}

for (const { name, timeline } of [
  { name: "no grid at all", timeline: null },
  { name: "a grid that holds no segment", timeline: uniform([0]) }
]) {
  test(`an output with ${name} is counted from the place`, async t => {
    const one = shortFilm(t);
    await one.seek(700);
    one.picture.timeline = timeline;
    assert.deepEqual(viewerStartsOn(pictureMapAlone(one)), [700]);
  });
}

test("a paused viewer on an output whose grid is not known is deferred once their film is ready", async t => {
  const one = film(t, { viewers: [VIEWER, OTHER_VIEWER], seconds: 1420, timeline: uniform([]) });
  one.viewer().report({ playing: false, waiting: false, bufferedAheadSec: 0 });
  await one.seek(1000, { viewer: OTHER_VIEWER });
  await one.seek(700);
  one.viewer().pausedAt -= 3_600_000;
  assert.equal(pictureMapAlone(one).at(700).deferred, true);
});

test("an output of one segment is counted from its start once the place is past its end", async t => {
  const one = shortFilm(t, { timeline: uniform([0, 10]) });
  await one.seek(700);
  assertPicture(one, [0], "the start of #0");
});

test("an opening on an output whose grid is not known names no first segment", async t => {
  const opening = { generation: 0, waitId: "wait-1", openingId: "opening-1" };
  t.mock.method(ViewerPlaybackState.prototype, "openingFor", () => opening);
  const one = shortFilm(t, { timeline: uniform([]) });
  await one.seek(700);
  const stated = one.published.findLast(map => map.fileIndex === PICTURE_FILE && map.openingDemands)
    .openingDemands.find(demand => demand.outputKey === one.picture.outputKey);
  assert.equal(stated.from, 700, "from the place");
  assert.equal(stated.firstSegmentIndex, null);
});
