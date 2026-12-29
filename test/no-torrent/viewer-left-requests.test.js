/**
 * @file What becomes of the requests of a viewing the viewer has left (torrent-tv/meta#574, AC 3.2, OpenSpec change
 * `viewer-intents`, "A held request of a left viewing ends by its cancellation" and "An entry of `Assignments` lives with its
 * requests"): in each order of the seek, the answer and the cancellation.
 *
 * The page asks over its data channel, and the proxy's own server answers with the real file routes. The encoder is a check that
 * writes a segment where a run would.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { handleApiSubtitlesGet } from "../../routes/api/subtitles/get.js";
import { pictureKeyOf } from "../../services/encode/output/index.js";
import { outputSpec } from "./helpers/output-spec.js";
import { until } from "./helpers/wait.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { FILE, intentsScene, PICTURE_ID } from "./support/viewer-intents-scene.js";

/** A wait that has not ended by then is a failure of the check, named, and never the measurement. */
const BOUND = 30_000;
const HEIGHT = 720;
const STEP_ID = "3333333344445555", SOUND_ID = "4444444455556666", OTHER_STEP_ID = "5555555566667777";
const seekTo = (id, positionSeconds) => ({ id, positionSeconds });

/** A picture of 720 lines and pages that watch it, each standing at 100 s, in #1. */
async function watching(t, howMany = 1, picture = {}, routes = {}) {
  const scene = await intentsScene(t, { routes });
  const output = scene.output({ height: HEIGHT, ...picture });
  const viewers = [];
  for (let index = 0; index < howMany; index += 1) {
    const page = scene.page();
    scene.manager.viewers.of(output, page.viewerId);
    page.say({ file: FILE, seek: seekTo(SEEK_A, 100) });
    const channel = scene.join(page);
    await scene.quiet();
    const viewer = scene.manager.viewers.get(page.viewerId);
    viewers.push({ page, channel, viewer, given: (segment) => viewer.assignments.givenFor(pictureKeyOf(output.spec), HEIGHT, segment),
      seeks: async () => { page.say({ seek: seekTo(SEEK_B, 900) }); await scene.quiet(); } });
  }
  return { scene, output, viewers };
}

const cancelled = (scene, requestId) => until(() => scene.lines.some((line) => /^\[hold\] .* cancelled after /.test(line)),
  `the proxy to let go of ${requestId}`);

test("a seek leaves a held request held, and its cancellation ends it without an answer (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  const request = scene.asksSegment(one.page, one.channel, output, 1);
  await scene.held(one.channel, output, request);
  await one.seeks();
  assert.equal(one.viewer.positionSeconds(), 900);
  assert.equal(scene.manager.segmentStore.waitingFor(output.outputKey), 1, "it is held");
  assert.equal(one.channel.answerTo(request), null);
  assert.equal(scene.handler.isRequestOpen(request), true);
  scene.cancels(one.page, one.channel, request);
  await cancelled(scene, request);
  await until(() => scene.manager.segmentStore.waitingFor(output.outputKey) === 0, "the wait to end");
  await scene.quiet();
  assert.equal(one.channel.answerTo(request), null);
  assert.equal(scene.handler.isRequestOpen(request), false);
});

test("a held request of the left place gets its file when it is made, if the page has not cancelled it (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  const request = scene.asksSegment(one.page, one.channel, output, 1);
  await scene.held(one.channel, output, request);
  await one.seeks();
  await scene.makes(output, 1);
  const { status, body } = await scene.answer(one.channel, request);
  assert.deepEqual([status, body.length], [200, 256], "no request is refused for the seek it was made under");
});

test("two viewers wait for one segment: one seeks and cancels, the other's request is still held and gets the file (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one, other] } = await watching(t, 2);
  const left = scene.asksSegment(one.page, one.channel, output, 1);
  const kept = scene.asksSegment(other.page, other.channel, output, 1);
  await scene.held(one.channel, output, left, 2);
  await one.seeks();
  scene.cancels(one.page, one.channel, left);
  await until(() => scene.manager.segmentStore.waitingFor(output.outputKey) === 1, "one wait to end");
  assert.equal(other.channel.answerTo(kept), null, "the other's is held");
  assert.equal(other.viewer.positionSeconds(), 100);
  await scene.makes(output, 1);
  assert.equal((await scene.answer(other.channel, kept)).status, 200);
  assert.equal(other.given(1), output.outputKey);
  assert.equal(one.channel.answerTo(left), null);
});

test("a late request of the left viewing, answered whole after the seek and then cancelled, leaves no entry (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  await scene.makes(output, 1);
  await one.seeks();
  const late = scene.asksSegment(one.page, one.channel, output, 1);
  assert.equal((await scene.answer(one.channel, late)).status, 200);
  assert.equal(one.given(1), output.outputKey);
  scene.cancels(one.page, one.channel, late);
  assert.equal(one.given(1), "");
  assert.equal(one.viewer.assignments.highestGiven(pictureKeyOf(output.spec), HEIGHT), -1,
    "what is prepared next is counted from the new position");
});

test("a request answered before the seek leaves no entry after it, cancelled or not (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  await scene.makes(output, 1);
  const request = scene.asksSegment(one.page, one.channel, output, 1);
  await scene.answer(one.channel, request);
  assert.equal(one.given(1), output.outputKey);
  await one.seeks();
  assert.equal(one.given(1), "");
  scene.cancels(one.page, one.channel, request);
  assert.equal(one.given(1), "");
});

test("a request cancelled before its answer leaves no entry (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  const request = scene.asksSegment(one.page, one.channel, output, 1);
  await scene.held(one.channel, output, request);
  assert.equal(one.given(1), output.outputKey);
  scene.cancels(one.page, one.channel, request);
  assert.equal(one.given(1), "");
  await cancelled(scene, request);
  assert.equal(one.given(1), "");
});

test("an address answered twice keeps its entry while one of the two requests stands (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one] } = await watching(t);
  await scene.makes(output, 1);
  const requests = [];
  for (let count = 0; count < 2; count += 1) {
    requests.push(scene.asksSegment(one.page, one.channel, output, 1));
    await scene.answer(one.channel, requests.at(-1));
  }
  scene.cancels(one.page, one.channel, requests[0]);
  assert.equal(one.given(1), output.outputKey);
  scene.cancels(one.page, one.channel, requests[1]);
  assert.equal(one.given(1), "");
});

test("a page cannot take another viewer's entry away with the id of their request (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, output, viewers: [one, other] } = await watching(t, 2);
  await scene.makes(output, 1);
  const request = scene.asksSegment(other.page, other.channel, output, 1);
  await scene.answer(other.channel, request);
  scene.cancels(one.page, one.channel, request);
  assert.equal(other.given(1), output.outputKey);
  const held = scene.asksSegment(other.page, other.channel, output, 2);
  await scene.held(other.channel, output, held);
  scene.cancels(one.page, one.channel, held);
  assert.equal(scene.handler.isRequestOpen(held), true, "nor end a request of theirs");
});

for (const isCancelled of [true, false]) {
  test(`a request ${isCancelled ? "cancelled" : "still open"} while its output is being resolved makes ${isCancelled ? "no" : "an"} entry (AC 3.2)`, { timeout: BOUND }, async (t) => {
    const { scene, output, viewers: [one] } = await watching(t);
    const step = scene.output({ id: STEP_ID, height: 480 });
    await scene.makes(step, 1);
    t.mock.method(scene.manager.outputs, "splicableHeights", () => [HEIGHT, 480]);
    let resolve;
    const resolving = new Promise((done) => { resolve = done; });
    let asked = false;
    t.mock.method(scene.manager.renditions, "resolveVariantSession", async () => {
      asked = true;
      await resolving;
      return step;
    });
    const request = scene.asks(one.page, one.channel, `/transcode/${output.id}/v/480/${step.segmentFormat.segmentFileName(1)}`);
    await until(() => asked, "the output to be asked for");
    if (isCancelled) scene.cancels(one.page, one.channel, request);
    resolve();
    // The viewer is put on the output in the same step that would make the entry.
    await until(() => one.viewer.outputs.has(STEP_ID), "the output to be resolved");
    if (!isCancelled) await scene.answer(one.channel, request);
    assert.equal(one.viewer.assignments.givenFor(pictureKeyOf(output.spec), 480, 1), isCancelled ? "" : step.outputKey);
  });
}

/**
 * A viewer at 100 s on a picture whose sound is an output of its own. Their request for a segment of another output, a step or
 * the soundtrack, waits while that output is being resolved; no segment of it is made.
 */
async function resolving(t, { address, id, replace }) {
  const { scene, output, viewers: [one] } = await watching(t, 1,
    { spec: outputSpec({ transcodeVideo: true, height: HEIGHT, audioSeparate: true }) });
  scene.manager.getCachedAudioTracks = () => [{ index: 0, fileIndex: FILE.fileIndex, sourceTrackIndex: 0 }];
  one.viewer.audio = { trackIndex: 0, transcode: true };
  t.mock.method(scene.manager.outputs, "splicableHeights", () => [HEIGHT, 480]);
  let resolved = null, isAsked = false, resolve;
  const answered = new Promise((done) => { resolve = done; });
  replace(t, scene.manager, async () => {
    isAsked = true;
    await answered;
    return resolved;
  });
  const asks = (segment) => scene.asks(one.page, one.channel, `/transcode/${output.id}/${address}/${output.segmentFormat.segmentFileName(segment)}`);
  return {
    scene, one, asks,
    /** The proxy looks for the output of a request. */
    looksForIt: () => until(() => isAsked, "the output to be asked for"),
    /** The output is there; returned. */
    resolves() {
      resolved = scene.output(id === SOUND_ID ? { id, audioOnly: true, spec: outputSpec({ audioOnly: true }) } : { id, height: 480 });
      resolve();
      return resolved;
    },
    /** How many requests have been found to wait for a segment of that output, over the whole test. */
    waits: () => scene.said("[hold] ").filter((line) => line.includes(` of ${id} `) && line.includes(" waits: ")).length,
    isWaitedFor: (segment) => scene.manager.viewers.get(one.page.viewerId)?.waitsForSegment(id, segment) ?? false
  };
}

const RESOLVED = [
  { what: "a step", address: "v/480", id: STEP_ID,
    replace: (t, manager, resolve) => { t.mock.method(manager.renditions, "resolveVariantSession", resolve); } },
  { what: "a soundtrack", address: "a/0", id: SOUND_ID,
    replace: (t, manager, resolve) => { t.mock.method(manager.viewerRequests, "createOrGetSession", resolve); } }
];

for (const kind of RESOLVED) {
  for (const [how, leave] of [
    ["is cancelled", (scene, one, request) => scene.cancels(one.page, one.channel, request)],
    ["loses its channel", (_scene, one) => one.channel.close()]
  ]) {
    test(`a request for a segment of ${kind.what} that nobody has made ${how} while the output is being resolved: nothing waits for it afterwards (AC 3.2)`, { timeout: BOUND }, async (t) => {
      const { scene, one, asks, looksForIt, resolves, waits, isWaitedFor } = await resolving(t, kind);
      const request = asks(1);
      await looksForIt();
      leave(scene, one, request);
      await scene.hangsUp(request);
      const made = resolves();
      await until(() => scene.isOver(request) || waits() > 0, "the request to end or to be held");
      assert.equal(waits(), 0, "it is not held: who asked is gone");
      assert.equal(scene.manager.segmentStore.waitingFor(made.outputKey), 0);
      assert.equal(isWaitedFor(1), false, "the viewer's player does not wait for it");
      assert.equal(one.channel.answerTo(request), null);
    });
  }

  test(`a request for a segment of ${kind.what}, made before a seek and resolved after it, is held as one of the place left (AC 3.2)`, { timeout: BOUND }, async (t) => {
    const { one, asks, looksForIt, resolves, waits, isWaitedFor } = await resolving(t, kind);
    // The segment just before the new place, #9: the one that a request of the new place would count the viewer from.
    asks(8);
    await looksForIt();
    await one.seeks();
    resolves();
    await until(() => waits() === 1, "the request to be held");
    assert.equal(isWaitedFor(8), false, "the player of the new place does not wait for it");
    asks(7);
    await until(() => waits() === 2, "a request of the new place to be held");
    assert.equal(isWaitedFor(7), true, "it waits for what it asked for there");
  });
}

test("a held request of the place left, whose address is then given to another output, is held there as one of the place left (AC 3.2)", { timeout: BOUND }, async (t) => {
  const { scene, one, asks, resolves, waits } = await resolving(t, RESOLVED[0]);
  const request = asks(8);
  const step = resolves();
  await until(() => waits() === 1, "the request to be held");
  await one.seeks();
  const other = scene.output({ id: OTHER_STEP_ID, height: 480, spec: outputSpec({ transcodeVideo: true, height: 480, audioSeparate: true }) });
  scene.manager.outputs.markStep(other);
  const picture = scene.manager.outputs.get(PICTURE_ID);
  one.viewer.assignments.give(pictureKeyOf(picture.spec), 480, 8, other.outputKey, request);
  scene.manager.serving.invalidateWaits(step);
  await until(() => scene.said("[hold] ").some((line) => line.includes(` of ${OTHER_STEP_ID} `)), "the request to be held on the other output");
  assert.equal(one.viewer.waitsForSegment(OTHER_STEP_ID, 8), false, "the player of the new place does not wait for it");
});

/**
 * What a page waits for until the proxy has it, apart from the segments. `waits` stands where the proxy waits, and is given
 * the signal that ends the wait.
 */
const WAITED_FOR = [
  { what: "the text of a subtitle file", address: "/api/subtitles",
    asks: (scene, { page, channel }) => scene.asks(page, channel, "/api/subtitles", String(new URLSearchParams({ sourceKey: FILE.sourceKey, fileIndex: "1" }))),
    answers: (req, reply, waits) => handleApiSubtitlesGet(req, reply, {
      sourceRegistry: { get: () => ({}) },
      torrentPool: { knownTorrent: () => ({ files: [{}, {}] }) },
      subtitles: { waitForDocument: (_sourceKey, _fileIndex, signal) => waits(signal) }
    }) },
  { what: "the plan of a file", address: "/api/playback-plan",
    asks: (scene, { page, channel }) => scene.posts(page, channel, "/api/playback-plan", { ...FILE, waitForReady: true }),
    answers: (req, reply, waits) => handleApiPlaybackPlanPost(req, reply, {
      playbackPlanner: { getReadyPlan: (_params, { signal }) => waits(signal) }
    }) }
];

for (const { what, address, asks, answers } of WAITED_FOR) {
  for (const [how, leave] of [
    ["is cancelled", (scene, one, request) => scene.cancels(one.page, one.channel, request)],
    ["loses its channel", (_scene, one) => one.channel.close()]
  ]) {
    test(`a request for ${what} ${how} before the proxy waits for it: that wait is over as it begins (AC 3.2)`, { timeout: BOUND }, async (t) => {
      let isAsked = false, goOn;
      const left = new Promise((done) => { goOn = done; });
      /** Whether each wait was told, as it began, that nobody waits. */
      const waits = [];
      const { scene, viewers: [one] } = await watching(t, 1, {}, { [address]: async (req, reply) => {
        isAsked = true;
        await left;
        return answers(req, reply, (signal) => {
          waits.push(signal.aborted);
          return new Promise((_resolve, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        });
      } });
      const request = asks(scene, one);
      await until(() => isAsked, "the request to reach its route");
      leave(scene, one, request);
      await scene.hangsUp(request);
      goOn();
      await until(() => waits.length > 0, "the route to wait");
      assert.deepEqual(waits, [true]);
      await until(() => scene.isOver(request), "the request to end");
      assert.equal(one.channel.answerTo(request), null);
    });
  }
}
