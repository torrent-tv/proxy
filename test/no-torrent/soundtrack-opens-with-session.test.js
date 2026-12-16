/**
 * @file The soundtrack output is opened by the session's open, not by the
 * player's first audio request (torrent-tv/meta#500).
 *
 * A viewer whose browser cannot play the file's soundtrack as it is gets the
 * picture and the soundtrack as two outputs. The open already knows which
 * soundtrack that viewer is given, so the open also makes that output and
 * places the viewer on it: whatever the proxy can prepare is prepared before
 * the player asks, and readiness finds the soundtrack from the first answer.
 *
 * The real `Renditions`, `ViewerRequests` and viewer records are wired as
 * production wires them (`managerWithOwnStore`). Fakes stand at the edges: the
 * port that chooses which output answers an open, and the port that makes a
 * soundtrack output (no encoder, no source, no torrent).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { logger } from "../../utils/logger.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

const BASE_ID = "aaaaaaaabbbbcccc";
const FIRST = "viewer-one";
const SECOND = "viewer-two";
// Only a backstop: a regression that waits for the soundtrack fails instead of hanging.
const BOUND_MS = 10_000;
const RE_ENCODED_TRACK_0 = { trackIndex: 0, transcode: true };

/** Lets every promise a fake has already settled run its continuations. */
const drain = () => new Promise((resolve) => setImmediate(resolve));

/**
 * One picture of a film with two soundtracks, on a manager with real
 * wiring, and the two ports a check replaces.
 *
 * @param {object} t - The test context.
 * @param {object} [options]
 * @param {boolean} [options.audioSeparate] - The picture's output leaves the
 *   sound to a separate output (a browser that understands rendition groups).
 * @param {{ trackIndex: number, transcode: boolean }} [options.audio] - The
 *   soundtrack the open gives the viewer.
 * @param {(request: object) => (Promise<object> | undefined)} [options.makeSoundtrack] -
 *   Called with each request to make a soundtrack output; a promise it returns
 *   decides the outcome (pending, rejected, or an output).
 */
function filmWithTwoSoundtracks(t, { audioSeparate = true, audio = RE_ENCODED_TRACK_0, makeSoundtrack } = {}) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true });
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  manager.getCachedAudioTracks = () => [
    { index: 0, language: "rus", title: "Dub", isDefault: true, fileIndex: 0, sourceTrackIndex: 0 },
    { index: 1, language: "eng", title: "", isDefault: false, fileIndex: 0, sourceTrackIndex: 1 }
  ];
  manager.getCachedMediaInfo = () => ({ height: 1080, width: 1920, durationSeconds: 62.5 });

  const spec = outputSpec({ audioSeparate, transcodeVideo: false });
  const base = outputOn(manager, { id: BASE_ID, key: spec.toKey(), spec });

  // The port that decides which output answers an open: it always answers with
  // this picture, and puts the viewer on it the way the real one does.
  let opened = 0;
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  manager.opening.open = async ({ claim }) => {
    claim?.(base);
    opened += 1;
    return { output: base, existed: opened > 1, audio, verdict: null };
  };

  // The port that makes an output for a soundtrack: no encoder behind it.
  /** @type {object[]} */
  const soundtrackRequests = [];
  const soundtracks = [];
  const openSession = manager.viewerRequests.createOrGetSession.bind(manager.viewerRequests);
  manager.viewerRequests.createOrGetSession = async (params) => {
    if (params.audioOnly !== true) return openSession(params);
    soundtrackRequests.push(params);
    const decided = await makeSoundtrack?.(params);
    if (decided) return decided;
    const made = outputOf(manager, params);
    soundtracks.push(made);
    return made;
  };

  // Asking for a soundtrack's file is what used to open it.
  const audioFileAsks = [];
  const resolveFile = manager.renditions.resolveAudioRenditionFile.bind(manager.renditions);
  manager.renditions.resolveAudioRenditionFile = (...args) => {
    audioFileAsks.push(args);
    return resolveFile(...args);
  };

  // Where each viewer was put, on which output.
  const placements = [];
  const placeViewerOn = manager.viewerRequests.placeViewerOn.bind(manager.viewerRequests);
  manager.viewerRequests.placeViewerOn = (output, consumerId, seconds, ...rest) => {
    placements.push({ output, consumerId, seconds });
    return placeViewerOn(output, consumerId, seconds, ...rest);
  };

  const open = (consumerId, startPositionSeconds = 0) =>
    manager.viewerRequests.createOrGetSession({ sourceKey: "source-1", fileIndex: 0, consumerId, startPositionSeconds });

  // What the page does before it opens a session: it posts the plan with its
  // consumer id and position, through the route the proxy serves, which states
  // the viewer's position on the manager's own viewers. The planner is the
  // port that reads the file, so it is the one fake here.
  const planPost = async (consumerId, positionSeconds = 0) => {
    const reply = { send: (value) => value };
    await handleApiPlaybackPlanPost(
      { body: { sourceKey: "source-1", fileIndex: 0, consumerId, positionSeconds, wantsToPlay: true } },
      reply,
      { viewers: manager.viewers, playbackPlanner: { getPlan: async () => ({ mode: "hls" }) } }
    );
  };
  return { manager, base, lines, soundtrackRequests, soundtracks, audioFileAsks, placements, open, planPost };
}

/** A soundtrack output the way the port makes one: audio only, one track, in this film's family. */
function outputOf(manager, params) {
  const spec = outputSpec({
    audioOnly: true,
    transcodeAudio: params.transcodeAudio,
    audioSourceTrackIndex: params.audioTrackIndex
  });
  return outputOn(manager, { id: spec.toName(), key: spec.toKey(), spec, audioOnly: true });
}

const placedOn = (placements, output, consumerId) =>
  placements.filter((one) => one.output === output && one.consumerId === consumerId);

test("opening a session at 0 s makes the re-encoded soundtrack output of the viewer's track and places the viewer on it", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, soundtracks, audioFileAsks, placements, open } = filmWithTwoSoundtracks(t);

  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 1, "one soundtrack output is made");
  assert.equal(soundtrackRequests[0].audioTrackIndex, 0);
  assert.equal(soundtrackRequests[0].transcodeAudio, true, "re-encoded, as the viewer's browser needs");
  assert.deepEqual(manager.outputs.renditionsOf(base), soundtracks);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(FIRST), true, "the viewer is on the soundtrack output");
  assert.deepEqual(placedOn(placements, soundtracks[0], FIRST).map((one) => one.seconds), [0]);
  assert.equal(audioFileAsks.length, 0, "no audio file was asked for");
});

test("opening a session gives the viewer the soundtrack output of the track they are given, copied when it is copied", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, soundtracks, open } = filmWithTwoSoundtracks(t, {
    audio: { trackIndex: 1, transcode: false }
  });

  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 1);
  assert.equal(soundtrackRequests[0].audioTrackIndex, 1);
  assert.equal(soundtrackRequests[0].transcodeAudio, false);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(FIRST), true);
  assert.equal(manager.renditions.playbackAudioOutputFor(base, FIRST), soundtracks[0]);
});

test("opening a session at 600 s places the viewer on the soundtrack output at 600 s", { timeout: BOUND_MS }, async (t) => {
  const { soundtracks, placements, open } = filmWithTwoSoundtracks(t);

  await open(FIRST, 600);
  await drain();

  assert.equal(soundtracks.length, 1);
  assert.deepEqual(placedOn(placements, soundtracks[0], FIRST).map((one) => one.seconds), [600]);
});

test("the session's answer does not wait for the soundtrack output to be made", { timeout: BOUND_MS }, async (t) => {
  let finish;
  const made = new Promise((resolve) => { finish = resolve; });
  const { manager, base, soundtrackRequests, open } = filmWithTwoSoundtracks(t, {
    makeSoundtrack: (params) => made.then(() => outputOf(manager, params))
  });

  const answer = await open(FIRST, 0);
  await drain();

  assert.equal(answer, base, "the session answered with its picture while the soundtrack is still being made");
  assert.equal(soundtrackRequests.length, 1, "the soundtrack was already being made");
  assert.deepEqual(manager.outputs.renditionsOf(base), [], "and does not exist yet");

  finish();
  await drain();
  const [soundtrack] = manager.outputs.renditionsOf(base);
  assert.ok(soundtrack, "the output is made");
  assert.equal(manager.viewers.forOutput(soundtrack).has(FIRST), true, "the viewer is placed on it once it exists");
});

test("the opening of the soundtrack is logged once with its track, mode, viewer, position and output", { timeout: BOUND_MS }, async (t) => {
  const { soundtracks, lines, open } = filmWithTwoSoundtracks(t);

  await open(FIRST, 600);
  await drain();

  assert.equal(soundtracks.length, 1);
  const said = lines.filter((line) => /\) opened with the session for /.test(line));
  assert.equal(said.length, 1);
  assert.equal(
    said[0],
    `transcode ${BASE_ID} soundtrack 0 (aac) opened with the session for ${FIRST} at 600s: ${soundtracks[0].outputKey}`
  );
});

test("the log line names a copied soundtrack as copy", { timeout: BOUND_MS }, async (t) => {
  const { soundtracks, lines, open } = filmWithTwoSoundtracks(t, { audio: { trackIndex: 1, transcode: false } });

  await open(FIRST, 0);
  await drain();

  assert.equal(soundtracks.length, 1);
  const said = lines.filter((line) => /\) opened with the session for /.test(line));
  assert.deepEqual(said, [
    `transcode ${BASE_ID} soundtrack 1 (copy) opened with the session for ${FIRST} at 0s: ${soundtracks[0].outputKey}`
  ]);
});

// Holds before and after the change: a guard against the open making a
// soundtrack output for a picture that already carries the audio.
test("a session whose picture carries its own audio opens no soundtrack output", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, lines, open } = filmWithTwoSoundtracks(t, { audioSeparate: false });

  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 0);
  assert.deepEqual(manager.outputs.renditionsOf(base), []);
  assert.equal(lines.some((line) => /\) opened with the session for /.test(line)), false, "it does not say a soundtrack opened");
});

test("opening a soundtrack on a picture that carries its own audio answers nothing and makes nothing", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests } = filmWithTwoSoundtracks(t, { audioSeparate: false });
  manager.viewers.of(base, FIRST);

  const answer = await manager.renditions.openSoundtrack(base, FIRST, 0);

  assert.equal(answer, null);
  assert.equal(soundtrackRequests.length, 0);
});

test("a second viewer given the same soundtrack joins the first viewer's output", { timeout: BOUND_MS }, async (t) => {
  const { manager, soundtrackRequests, soundtracks, placements, open } = filmWithTwoSoundtracks(t);

  await open(FIRST, 0);
  await drain();
  await open(SECOND, 300);
  await drain();

  assert.equal(soundtrackRequests.length, 1, "no second soundtrack output is made");
  assert.equal(soundtracks.length, 1);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(FIRST), true);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(SECOND), true, "the second viewer is on the first one's output");
  assert.deepEqual(placedOn(placements, soundtracks[0], SECOND).map((one) => one.seconds), [300]);
});

test("the player's later request for the soundtrack's init and first segment is answered by the output opened with the session", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, soundtracks, open } = filmWithTwoSoundtracks(t);
  await open(FIRST, 0);
  await drain();
  assert.equal(soundtracks.length, 1, "the output exists before the player has asked for anything");

  const init = await manager.renditions.resolveAudioRenditionFile(base.id, 0, "init.mp4", FIRST);
  const segment = await manager.renditions.resolveAudioRenditionFile(base.id, 0, "segment-00000.mp4", FIRST);

  assert.equal(init.sessionId, soundtracks[0].id);
  assert.equal(segment.sessionId, soundtracks[0].id);
  assert.equal(soundtrackRequests.length, 1, "the request joins what exists and makes nothing");
});

test("a soundtrack output that cannot be made leaves the session's answer unchanged and says which error", { timeout: BOUND_MS }, async (t) => {
  let failing = true;
  const { manager, base, lines, soundtrackRequests, open } = filmWithTwoSoundtracks(t, {
    makeSoundtrack: () => (failing ? Promise.reject(new Error("no room for another encoder")) : undefined)
  });

  const answer = await open(FIRST, 0);
  await drain();

  assert.equal(answer, base, "the session opened with its picture");
  assert.equal(soundtrackRequests.length, 1);
  assert.deepEqual(manager.outputs.renditionsOf(base), []);
  const said = lines.filter((line) => line.includes("not opened"));
  assert.equal(said.length, 1);
  assert.ok(
    said[0].startsWith(`transcode ${BASE_ID} soundtrack 0 not opened with the session for ${FIRST}: `),
    said[0]
  );
  assert.ok(said[0].includes("no room for another encoder"), "the line names the error");
  assert.equal(lines.some((line) => /\) opened with the session for /.test(line)), false, "and it does not also say it opened");

  failing = false;
  const later = await manager.renditions.resolveAudioRenditionFile(base.id, 0, "init.mp4", FIRST);
  assert.equal(later.error, undefined);
  assert.equal(manager.outputs.renditionsOf(base).length, 1, "the audio-file path opens the output as before");
  assert.equal(later.sessionId, manager.outputs.renditionsOf(base)[0].id);
});

test("readiness right after the open finds the soundtrack output and does not wait for a separate audio it never saw", { timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtracks, open } = filmWithTwoSoundtracks(t);
  manager.getSourceStats = async () => null;
  manager.quality.observedStreamMbps = () => 5;
  await open(FIRST, 0);
  await drain();

  const progress = await manager.viewerRequests.getSessionProgress(base.id, FIRST);

  assert.ok(progress, "the viewer's progress is answered");
  assert.notEqual(progress.playbackReadiness.reason, "separate-audio-not-observed");
  assert.equal(manager.renditions.playbackAudioOutputFor(base, FIRST), soundtracks[0], "readiness finds the soundtrack output of this viewer");
});

test("a consumer id with a line break is written escaped in the not-opened line", { timeout: BOUND_MS }, async (t) => {
  const { lines, open } = filmWithTwoSoundtracks(t, {
    makeSoundtrack: () => Promise.reject(new Error("no room for another encoder"))
  });
  const consumerId = "viewer-a\nforged line\u0007";

  await open(consumerId, 0);
  await drain();

  const said = lines.filter((line) => line.includes("not opened"));
  assert.equal(said.length, 1, "the log keeps one line for the event");
  assert.equal(said[0].includes("\n"), false, "no raw line break");
  assert.equal(said[0].includes("\u0007"), false, "no raw control character");
  assert.ok(said[0].includes(`for ${JSON.stringify(consumerId).slice(1, -1)}: `), said[0]);
});

test("a consumer id with a line break is written escaped in the opened-with-the-session line", { timeout: BOUND_MS }, async (t) => {
  const { lines, soundtracks, open } = filmWithTwoSoundtracks(t);
  const consumerId = "viewer-a\nforged line\u0007";

  await open(consumerId, 0);
  await drain();

  assert.equal(soundtracks.length, 1);
  const said = lines.filter((line) => line.includes("opened with the session"));
  assert.equal(said.length, 1, "the log keeps one line for the event");
  assert.equal(said[0].includes("\n"), false, "no raw line break");
  assert.equal(said[0].includes("\u0007"), false, "no raw control character");
  assert.ok(said[0].includes(`opened with the session for ${JSON.stringify(consumerId).slice(1, -1)} at `), said[0]);
});

test("a viewer whose page stated its position before the open gets the soundtrack output opened with the session and is placed on it", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, soundtracks, audioFileAsks, placements, lines, planPost, open } = filmWithTwoSoundtracks(t);

  await planPost(FIRST, 0);
  assert.notEqual(manager.viewers.get(FIRST).position, null, "the page's plan request stated the viewer's position");
  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 1, "one soundtrack output is made");
  assert.deepEqual(manager.outputs.renditionsOf(base), soundtracks);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(FIRST), true, "the viewer is on the soundtrack output");
  assert.deepEqual(placedOn(placements, soundtracks[0], FIRST).map((one) => one.seconds), [0]);
  assert.equal(audioFileAsks.length, 0, "no audio file was asked for");
  assert.deepEqual(
    lines.filter((line) => /soundtrack .*opened with the session/.test(line)),
    [`transcode ${BASE_ID} soundtrack 0 (aac) opened with the session for ${FIRST} at 0s: ${soundtracks[0].outputKey}`],
    "one soundtrack line for the open, and it says opened"
  );
});

test("a viewer whose page stated its position at 600 s is placed on the soundtrack output at 600 s", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { soundtracks, placements, planPost, open } = filmWithTwoSoundtracks(t);

  await planPost(FIRST, 600);
  await open(FIRST, 600);
  await drain();

  assert.equal(soundtracks.length, 1);
  assert.deepEqual(placedOn(placements, soundtracks[0], FIRST).map((one) => one.seconds), [600]);
});

test("a second viewer whose page stated its position joins the first viewer's soundtrack output", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { manager, soundtrackRequests, soundtracks, placements, planPost, open } = filmWithTwoSoundtracks(t);

  await planPost(FIRST, 0);
  await open(FIRST, 0);
  await drain();
  await planPost(SECOND, 300);
  await open(SECOND, 300);
  await drain();

  assert.equal(soundtrackRequests.length, 1, "no second soundtrack output is made");
  assert.equal(soundtracks.length, 1);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(FIRST), true);
  assert.equal(manager.viewers.forOutput(soundtracks[0]).has(SECOND), true, "the second viewer is on the first one's output");
  assert.deepEqual(placedOn(placements, soundtracks[0], SECOND).map((one) => one.seconds), [300]);
});

test("a viewer whose page stated its position gets the soundtrack the player asks for afterwards from the output opened with the session", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, soundtracks, planPost, open } = filmWithTwoSoundtracks(t);

  await planPost(FIRST, 0);
  await open(FIRST, 0);
  await drain();
  assert.equal(soundtracks.length, 1, "the output exists before the player has asked for anything");
  const init = await manager.renditions.resolveAudioRenditionFile(base.id, 0, "init.mp4", FIRST);

  assert.equal(init.sessionId, soundtracks[0].id);
  assert.equal(soundtrackRequests.length, 1, "the request joins what exists and makes nothing");
});

test("a viewer whose page stated its position and whose picture carries its own audio gets one not-opened line saying so", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { manager, base, soundtrackRequests, lines, planPost, open } = filmWithTwoSoundtracks(t, { audioSeparate: false });

  await planPost(FIRST, 0);
  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 0, "no soundtrack output is opened");
  assert.deepEqual(manager.outputs.renditionsOf(base), []);
  assert.deepEqual(
    lines.filter((line) => /soundtrack .*opened with the session/.test(line)),
    [`transcode ${BASE_ID} soundtrack not opened with the session for ${FIRST}: the picture carries its own audio`]
  );
});

test("a viewer with no stated position whose picture carries its own audio gets one not-opened line saying so", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { soundtrackRequests, lines, open } = filmWithTwoSoundtracks(t, { audioSeparate: false });

  await open(FIRST, 0);
  await drain();

  assert.equal(soundtrackRequests.length, 0);
  assert.deepEqual(
    lines.filter((line) => /soundtrack .*opened with the session/.test(line)),
    [`transcode ${BASE_ID} soundtrack not opened with the session for ${FIRST}: the picture carries its own audio`]
  );
});

test("the not-opened line for a picture that carries its own audio writes a consumer id with a line break escaped", { todo: "AC-9", timeout: BOUND_MS }, async (t) => {
  const { lines, open } = filmWithTwoSoundtracks(t, { audioSeparate: false });
  const consumerId = "viewer-a\nforged line\u0007";

  await open(consumerId, 0);
  await drain();

  const said = lines.filter((line) => line.includes("not opened"));
  assert.equal(said.length, 1, "the log keeps one line for the event");
  assert.equal(said[0].includes("\n"), false, "no raw line break");
  assert.equal(said[0].includes("\u0007"), false, "no raw control character");
  assert.equal(said[0], `transcode ${BASE_ID} soundtrack not opened with the session for ${JSON.stringify(consumerId).slice(1, -1)}: the picture carries its own audio`);
});
