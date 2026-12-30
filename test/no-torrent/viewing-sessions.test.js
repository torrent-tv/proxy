/**
 * @file The live sessions of a viewer as the fact `sessions` of their `viewing.sync` store: each output a start was
 * answered with to them or their report names, from before that answer until it ends or the page releases it
 * (torrent-tv/meta#574, AC 4.1, OpenSpec change `advice-and-sessions-facts`).
 *
 * The registry of viewers, the outputs, their end and the stores are real (`support/viewer-intents-scene.js`), and what is
 * asserted is what the page's replica read. Fakes: the data channels and, for a start, the port that chooses which output
 * answers it. No encoder, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { OUTPUT_NO_CAPACITY } from "../../services/encode/output/index.js";
import { outputSpec } from "./helpers/output-spec.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";
import { until } from "./helpers/wait.js";
import { FILE, intentsScene, PICTURE_ID } from "./support/viewer-intents-scene.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
const OTHER_ID = "0000000011112222";
const STEP_ID = "3333333344445555";
const LOWER_STEP_ID = "3333333366667777";
const SOUND_ID = "4444444455556666";
const START = "/api/transcode-sessions";

/** Every value of the fact the page has read, in their order. */
const toldTo = (page) => page.arrivals.filter((change) => "sessions" in change).map(({ sessions }) => sessions);
const linesOf = (scene, viewerId) => scene.said(`[viewing] sessions viewer=${viewerId} ids=`);

/**
 * One start of a viewer, answered with this output. The port that opens an output puts the viewer on it as the real one
 * does, by `claim`.
 */
async function started({ manager, quiet }, viewerId, output) {
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  manager.opening.open = async ({ claim }) => {
    claim?.(output);
    return { output, existed: true, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  assert.equal(await manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: viewerId }), output);
  await quiet();
}

/** A page that has seeked in the film, its viewer's starts answered with these outputs. */
async function watching(scene, viewerId, ...outputs) {
  const page = await scene.opens(viewerId, { seek: { id: SEEK_A, positionSeconds: 100 } });
  for (const output of outputs) await started(scene, viewerId, output);
  return page;
}

/** Two steps of the picture, of 540p and 360p, by height: a page that shows one of them is on it. */
function stepsOf(t, scene) {
  const steps = { 540: scene.output({ id: STEP_ID }), 360: scene.output({ id: LOWER_STEP_ID }) };
  for (const step of Object.values(steps)) scene.manager.outputs.markStep(step);
  t.mock.method(scene.manager.renditions, "servingOutputFor", (_base, height) => steps[height] ?? null);
  return steps;
}
/** The page has the step of this height on its screen, and reports of the session it was answered with. */
async function shows(scene, page, height, { sessionId = PICTURE_ID, at = 101 } = {}) {
  page.say({ picture: { mode: "auto", height }, report: reportOf(SEEK_A, at, { sessionId }) });
  await scene.quiet();
}
/** The page has the step of this height on its screen and has not reported since: a report puts them back on what it names. */
async function switchesTo(scene, page, height) {
  page.say({ picture: { mode: "auto", height } });
  await scene.quiet();
}
const watched = (scene, page) => [...scene.manager.viewers.get(page.viewerId).outputs].sort();

test("a viewer who started nothing is told of no session, and one of two starts of both outputs, in one order whichever came first (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const [later, earlier] = [scene.output(), scene.output({ id: OTHER_ID })];
  const page = await watching(scene, "viewer");
  assert.deepEqual(page.told.sessions, []);
  for (const output of [later, earlier]) await started(scene, "viewer", output);
  assert.deepEqual(toldTo(page), [[], [PICTURE_ID], [OTHER_ID, PICTURE_ID]]);
  assert.deepEqual(linesOf(scene, "viewer"), [PICTURE_ID, `${OTHER_ID},${PICTURE_ID}`].map((ids) => `[viewing] sessions viewer=viewer ids=${ids}`));
  const other = await watching(scene, "other", earlier, later);
  assert.deepEqual(other.told.sessions, page.told.sessions);
});

test("another viewer's start and a second one of the same output write and say nothing to a viewer (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const output = scene.output();
  const page = await watching(scene, "viewer", output);
  await started(scene, "viewer", output);
  await watching(scene, "other", output);
  assert.deepEqual(toldTo(page), [[], [PICTURE_ID]]);
  assert.equal(linesOf(scene, "viewer").length, 1);
});

/**
 * A page that starts a session through the route. The port that opens an output puts the viewer on it as the real one
 * does, by `claim`, and then waits for `answer`.
 */
async function startScene(t, { admitted = true } = {}) {
  const { promise: answer, resolve } = Promise.withResolvers();
  let manager, output;
  const scene = await intentsScene(t, { routes: { [START]: (req, reply) => handleApiTranscodeSessionsPost(req, reply, manager) } });
  ({ manager } = scene);
  t.after(resolve);
  manager.getCachedMediaInfo = () => ({ height: 1080, width: 1920, durationSeconds: 4000 });
  manager.admission.admitsWatching = () => ({ admitted, reason: "no place", speedX: 0.5 });
  let opens = 0;
  manager.opening.open = async ({ claim }) => {
    opens += 1;
    const existed = output !== undefined;
    output ??= scene.output();
    if (!claim(output).admitted) {
      throw Object.assign(new Error("no place"), { code: OUTPUT_NO_CAPACITY, details: { reason: "no place", figures: null } });
    }
    await answer;
    return { output, existed, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  const page = await scene.opens("viewer", { seek: { id: SEEK_A, positionSeconds: 100 } });
  return {
    scene, page, answer: resolve,
    /** The picture is there before the start, with another viewer on it. */
    isThere() { output = scene.output({ viewers: ["other"] }); },
    async starts() {
      const before = opens;
      const request = scene.posts(page, page.channel, START, { ...FILE, consumerId: "viewer" });
      await until(() => opens > before, "the output to be opened");
      await scene.quiet();
      return request;
    }
  };
}

for (const what of ["makes an output", "joins one that is there"]) {
  test(`a start that ${what}: the page has the id before the start is answered (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { scene, page, answer, isThere, starts } = await startScene(t);
    if (what === "joins one that is there") isThere();
    const request = await starts();
    assert.equal(page.channel.answerTo(request), null, "the start is not answered yet");
    assert.deepEqual(page.told.sessions, [PICTURE_ID]);
    answer();
    const { status, json } = await scene.answer(page.channel, request);
    assert.deepEqual([status, json().sessionId], [200, PICTURE_ID]);
    assert.deepEqual(toldTo(page), [[], [PICTURE_ID]]);
  });
}

test("a start that is refused for want of a place leaves no id (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { scene, page, starts } = await startScene(t, { admitted: false });
  const { status } = await scene.answer(page.channel, await starts());
  assert.equal(status, 409);
  assert.deepEqual(page.told.sessions, []);
});

/** A start whose opening has taken the output for the viewer and then ends without one: `ends` says how. */
async function startThatEnds({ manager, quiet }, viewerId, output, ends) {
  const { promise: held, resolve: release, reject: fail } = Promise.withResolvers();
  const aborting = new AbortController();
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  manager.opening.open = async ({ claim }) => {
    assert.equal(claim(output).admitted, true);
    await held;
    return { output, existed: true, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  const start = assert.rejects(manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: viewerId, signal: aborting.signal }));
  await quiet();
  if (ends === "is aborted") {
    aborting.abort();
    release();
  } else {
    fail(new Error("the output did not open"));
  }
  await start;
  await quiet();
}

for (const ends of ["is aborted", "fails"]) {
  test(`a start that ${ends} after it took the output leaves no id of it (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await intentsScene(t);
    const [first, second] = [scene.output(), scene.output({ id: OTHER_ID })];
    const page = await watching(scene, "viewer", first);
    await startThatEnds(scene, "viewer", second, ends);
    assert.deepEqual(toldTo(page), [[], [PICTURE_ID], [OTHER_ID, PICTURE_ID], [PICTURE_ID]]);
  });

  test(`a start that ${ends} after it took an output that was a session of its viewer before leaves it one (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await intentsScene(t);
    const output = scene.output();
    const page = await watching(scene, "viewer", output);
    await startThatEnds(scene, "viewer", output, ends);
    assert.deepEqual(toldTo(page), [[], [PICTURE_ID]]);
  });
}

test("an output the proxy disposes leaves the sessions of both viewers on it, and the store of a third on another does not change (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const [ended, other] = [scene.output(), scene.output({ id: OTHER_ID })];
  const one = await watching(scene, "one", ended);
  const two = await watching(scene, "two", ended, other);
  const third = await watching(scene, "third", other);
  await scene.manager.lifecycle.disposeSession(ended.id);
  await scene.quiet();
  assert.deepEqual([one, two, third].map(({ told }) => told.sessions), [[], [OTHER_ID], [OTHER_ID]]);
  assert.deepEqual(toldTo(third), [[], [OTHER_ID]]);
  assert.equal(linesOf(scene, "one").at(-1), "[viewing] sessions viewer=one ids=-");
});

test("an encoder that fails and is given up leaves the sessions of the viewer on its output, and not those of one on another encoder's (AC 4.1)", async (t) => {
  const scene = await intentsScene(t, { parts: { videoEncoder: { kind: "vaapi", name: "h264_vaapi", inputArgs: [] } } });
  const { manager } = scene;
  const encodedBy = (id, encoder) => {
    const spec = outputSpec({ sourceKey: FILE.sourceKey, transcodeVideo: true, width: 1280, height: 720, encoder });
    return scene.output({ id, spec, key: spec.toKey() });
  };
  const [failing, software] = [encodedBy(PICTURE_ID, "h264_vaapi"), encodedBy(OTHER_ID, "libx264")];
  const page = await watching(scene, "on-failing", failing);
  const other = await watching(scene, "on-software", software);
  assert.deepEqual(page.told.sessions, [PICTURE_ID]);
  const run = { from: 0, to: -1, argsDescribed: "ffmpeg …" };
  manager.encodeOrchestrator.adopt(failing.outputKey, run);
  manager.encodeRuns.noteRunEnded(failing, run, { address: failing.outputKey, run, ending: ENCODE_EXIT.FAILED, from: 0, to: -1,
    livedMs: 30_000, because: "vaapi failed", lastError: "vaapi failed", producedCount: 3 });
  await until(() => !manager.outputs.has(failing.id), "the output of the failed encoder to be disposed");
  await scene.quiet();
  assert.deepEqual([page.told.sessions, other.told.sessions], [[], [OTHER_ID]]);
});

test("a session the page releases is no session of theirs any more, and stays one of the viewer who does not (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const output = scene.output();
  const [leaving, staying] = [await watching(scene, "leaving", output), await watching(scene, "staying", output)];
  await scene.manager.lifecycle.releaseSessionConsumer(output.id, "leaving");
  await scene.quiet();
  assert.deepEqual([leaving.told.sessions, staying.told.sessions], [[], [PICTURE_ID]]);
});

test("a step and a soundtrack of the picture, taken and left, do not change the sessions (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const { manager } = scene;
  const base = scene.output();
  const page = await watching(scene, "viewer", base);
  const steps = stepsOf(t, scene);
  await shows(scene, page, 540);
  assert.equal(manager.outputs.pictureOf(steps[540]), base, "the step is of the picture");
  const sound = scene.output({ id: SOUND_ID, spec: outputSpec({ audioOnly: true }), audioOnly: true });
  manager.viewers.of(sound, "viewer");
  await scene.quiet();
  assert.deepEqual(watched(scene, page), [PICTURE_ID, STEP_ID, SOUND_ID].sort());
  await shows(scene, page, 360, { at: 102 });
  manager.lifecycle.viewerLeaves(sound, "viewer");
  await scene.quiet();
  assert.deepEqual(watched(scene, page), [PICTURE_ID, LOWER_STEP_ID].sort());
  assert.deepEqual(toldTo(page), [[], [PICTURE_ID]]);
  assert.equal(linesOf(scene, "viewer").length, 1);
});

test("a start answered with a step of another viewer's picture: the step is a session of who started, also while they are on another step, until it ends (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const one = await watching(scene, "one", scene.output());
  const steps = stepsOf(t, scene);
  await shows(scene, one, 540);
  const second = await watching(scene, "second", steps[540]);
  assert.deepEqual([one.told.sessions, second.told.sessions], [[PICTURE_ID], [STEP_ID]]);
  await shows(scene, second, 540, { sessionId: STEP_ID });
  await switchesTo(scene, second, 360);
  assert.equal(watched(scene, second).includes(STEP_ID), false, "the change of step has taken them off it");
  assert.deepEqual(second.told.sessions, [STEP_ID]);
  await shows(scene, second, 360, { sessionId: STEP_ID, at: 102 });
  await shows(scene, second, 540, { sessionId: STEP_ID, at: 103 });
  await shows(scene, second, 360, { sessionId: STEP_ID, at: 104 });
  assert.deepEqual(toldTo(second), [[], [STEP_ID]]);
  await scene.manager.lifecycle.disposeSession(STEP_ID);
  await scene.quiet();
  assert.deepEqual([one.told.sessions, second.told.sessions], [[PICTURE_ID], []]);
});

test("a step a start was answered with, released by its page while they are on another step, is no session of theirs (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  scene.output({ viewers: ["one"] });
  const steps = stepsOf(t, scene);
  const second = await watching(scene, "second", steps[540]);
  await shows(scene, second, 540, { sessionId: STEP_ID });
  await switchesTo(scene, second, 360);
  assert.equal(watched(scene, second).includes(STEP_ID), false);
  assert.deepEqual(second.told.sessions, [STEP_ID]);
  await scene.manager.lifecycle.releaseSessionConsumer(STEP_ID, "second");
  await scene.quiet();
  assert.deepEqual(second.told.sessions, []);
});

test("a picture that becomes a step for another viewer stays the session it is (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const [output, other] = [scene.output(), scene.output({ id: OTHER_ID })];
  const page = await watching(scene, "viewer", output);
  scene.manager.outputs.markStep(output);
  await watching(scene, "other", other);
  assert.equal(scene.manager.outputs.pictureOf(output), other);
  assert.deepEqual(toldTo(page), [[], [PICTURE_ID]]);
});

test("a start answered with the step its viewer is on already makes it a session of theirs (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const page = await watching(scene, "viewer", scene.output());
  const steps = stepsOf(t, scene);
  await shows(scene, page, 540);
  assert.deepEqual(page.told.sessions, [PICTURE_ID]);
  await started(scene, "viewer", steps[540]);
  assert.deepEqual(page.told.sessions, [PICTURE_ID, STEP_ID]);
});

test("a session that ends while the page is away is out of the fact on its next connection, in the store the page knows (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const [ended, other] = [scene.output(), scene.output({ id: OTHER_ID })];
  const page = await watching(scene, "viewer", ended, other);
  const { viewing } = page.told;
  scene.keeps(page);
  page.channel.close();
  await scene.manager.lifecycle.disposeSession(ended.id);
  await scene.quiet();
  assert.deepEqual(scene.gone, [], "a connection of theirs is open");
  assert.deepEqual(page.told.sessions, [OTHER_ID, PICTURE_ID], "the page has heard nothing");
  const heard = page.arrivals.length;
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(page.told.sessions, [OTHER_ID]);
  assert.deepEqual(page.arrivals.slice(heard), [{ sessions: [OTHER_ID] }], "one change, and not another store");
  assert.equal(page.told.viewing, viewing);
});

for (const [what, isLive] of [["is live", true], ["has ended", false]]) {
  test(`a viewer let go of comes back into another store, which has the session their report names while it ${what} (AC 4.1)`, async (t) => {
    const scene = await intentsScene(t);
    const output = scene.output({ viewers: ["staying"] });
    const page = await watching(scene, "viewer", output);
    page.say({ report: reportOf(SEEK_A, 101, { sessionId: PICTURE_ID }) });
    await scene.quiet();
    page.channel.close();
    scene.stores.viewerHasGone("viewer");
    await scene.manager.lifecycle.viewerHasGone("viewer");
    if (!isLive) await scene.manager.lifecycle.disposeSession(output.id);
    const heard = page.arrivals.length;
    scene.join(page);
    await scene.quiet();
    assert.ok("viewing" in page.arrivals[heard], "another store of the proxy");
    assert.deepEqual(page.told.sessions, isLive ? [PICTURE_ID] : []);
  });
}

test("another file: the new store has the sessions as they are from its first message on (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const page = await watching(scene, "viewer", scene.output());
  const heard = page.arrivals.length;
  page.begins();
  page.say({ file: { ...FILE, fileIndex: 1 } });
  await scene.quiet();
  assert.deepEqual(page.arrivals[heard], { viewing: page.store, sessions: [PICTURE_ID] });
});

/** A start of this viewer whose opening has taken the output and waits until the check says how it ends. */
async function heldStart({ manager, quiet }, viewerId, output) {
  const { promise, resolve, reject } = Promise.withResolvers();
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  manager.opening.open = async ({ claim }) => {
    assert.equal(claim(output).admitted, true);
    await promise;
    return { output, existed: true, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  const start = manager.viewerRequests.createOrGetSession({ ...FILE, consumerId: viewerId });
  await quiet();
  return {
    async answers() {
      resolve();
      assert.equal(await start, output);
      await quiet();
    },
    async fails() {
      reject(new Error("the output did not open"));
      await assert.rejects(start);
      await quiet();
    }
  };
}

for (const [order, isAnsweredFirst] of [["before", true], ["after", false]]) {
  test(`of two starts of one output at once, one answered ${order} the other ends without an answer: the id stays (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await intentsScene(t);
    const output = scene.output();
    const page = await watching(scene, "viewer");
    const ending = await heldStart(scene, "viewer", output);
    const answered = await heldStart(scene, "viewer", output);
    if (isAnsweredFirst) {
      await answered.answers();
      await ending.fails();
    } else {
      await ending.fails();
      await answered.answers();
    }
    assert.deepEqual(page.told.sessions, [PICTURE_ID]);
  });
}

test("a session a viewer has again by their report stays one when a later start of it ends without an answer (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await intentsScene(t);
  const output = scene.output({ viewers: ["staying"] });
  const page = await watching(scene, "viewer", output);
  page.say({ report: reportOf(SEEK_A, 101, { sessionId: PICTURE_ID }) });
  await scene.quiet();
  page.channel.close();
  scene.stores.viewerHasGone("viewer");
  await scene.manager.lifecycle.viewerHasGone("viewer");
  scene.join(page);
  await scene.quiet();
  assert.deepEqual(page.told.sessions, [PICTURE_ID]);
  await startThatEnds(scene, "viewer", output, "fails");
  assert.deepEqual(page.told.sessions, [PICTURE_ID]);
});

test("an output that ended and is made again under its id is no session of who had the one that ended, also of one on another step then (AC 4.1)", async (t) => {
  const scene = await intentsScene(t);
  const one = await watching(scene, "one", scene.output());
  const steps = stepsOf(t, scene);
  await shows(scene, one, 540);
  const moved = await watching(scene, "moved", steps[540]);
  await shows(scene, moved, 540, { sessionId: STEP_ID });
  await switchesTo(scene, moved, 360);
  const stayed = await watching(scene, "stayed", steps[540]);
  assert.equal(watched(scene, moved).includes(STEP_ID), false);
  assert.deepEqual([moved.told.sessions, stayed.told.sessions], [[STEP_ID], [STEP_ID]]);
  await scene.manager.lifecycle.disposeSession(STEP_ID);
  await scene.quiet();
  assert.deepEqual([moved.told.sessions, stayed.told.sessions], [[], []]);
  // An output's id is made of what it is, so the next start of the same one has the same id.
  const again = await watching(scene, "again", scene.output({ id: STEP_ID }));
  assert.deepEqual(again.told.sessions, [STEP_ID]);
  assert.deepEqual([moved.told.sessions, stayed.told.sessions], [[], []]);
});

test("an output that ends while a start that took it is still opening is no session of theirs when the start ends (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await intentsScene(t);
  const output = scene.output();
  const page = await watching(scene, "viewer");
  const start = await heldStart(scene, "viewer", output);
  assert.deepEqual(page.told.sessions, [PICTURE_ID]);
  await scene.manager.lifecycle.disposeSession(output.id);
  await scene.quiet();
  await start.answers();
  assert.deepEqual(page.told.sessions, []);
});

test("the sessions of somebody who is not here are none (AC 4.1)", async (t) => {
  const { manager } = await intentsScene(t);
  assert.deepEqual(manager.viewerRequests.sessionsOf("nobody"), []);
});
