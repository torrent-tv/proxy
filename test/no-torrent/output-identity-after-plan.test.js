/**
 * @file An output's identity is decided from the file's playback plan (torrent-tv/meta#247, item 11, step 5; OpenSpec
 * change `open-output-after-plan`).
 *
 * A session request that reaches a proxy with no plan of the file (every recreate after a restart) is answered with the
 * same output as the same request made with the plan cached: whether the sound travels beside the picture, how the
 * soundtrack is produced and which file it is read from are facts of the plan, and the opening asks for them only once
 * the plan is there.
 *
 * The real route, `ViewerRequests`, `OutputOpening` and `Renditions` are wired as production wires them
 * (`managerWithOwnStore`). Fakes stand at the edges: the playback planner, whose plan is pending until the source's
 * bytes change, and the source's byte events (`MediaReadRequests`, which the route subscribes to). No torrent client,
 * worker, encoder or swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { logger } from "../../utils/logger.js";
import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { within } from "./helpers/wait.js";
import { adoptSeek, SEEK_A } from "./helpers/viewer-seeks.js";

const TORRENT = "torrent:11f0929918e2b5aa2e5b71ecdbe5c0f1a4bbf7d1";
/** BACKSTOP: only a regression that never answers reaches it. */
const ANSWER_LIMIT_MS = 10_000;

const MEDIA = Object.freeze({ durationSeconds: 8, width: 1920, height: 1080, fps: 24 });

/**
 * A planner whose plan of the file is either cached from the start or made when the source's bytes change, as the
 * real planner makes it (`readSourceMedia` in `server.js`: `getPlan`, then the cache, else `MEDIA_BYTES_UNAVAILABLE`).
 *
 * With `unavailable`, a read made before the plan is there throws `MEDIA_BYTES_UNAVAILABLE` at once, as `server.js`
 * does when the bytes the plan is made from are not stored, instead of staying pending until they are.
 *
 * @param {{ cached: boolean, tracks: object[], unavailable?: boolean }} options
 */
function fakePlanner({ cached, tracks, unavailable = false }) {
  let planned = cached;
  const reads = [];
  let finish;
  const made = new Promise((resolve) => { finish = resolve; });
  if (cached) finish();
  let asked;
  const firstAsk = new Promise((resolve) => { asked = resolve; });
  return {
    get planned() { return planned; },
    /** What each read of the plan came to, in order: `unavailable` (thrown) or `read`. */
    reads,
    /** Resolves when the opening first asks for the plan. */
    firstAsk,
    /** The source's bytes arrived: the plan is made and cached. */
    complete() { planned = true; finish(); },
    getCachedMediaInfo: () => (planned ? MEDIA : null),
    getCachedAudioTracks: () => (planned ? tracks : null),
    readSourceMedia: async () => {
      asked();
      if (!unavailable) await made;
      if (planned) {
        reads.push("read");
        return MEDIA;
      }
      reads.push("unavailable");
      const error = new Error("Source media declarations require more available bytes.");
      error.code = "MEDIA_BYTES_UNAVAILABLE";
      error.canRetry = true;
      throw error;
    }
  };
}

/**
 * A manager with real wiring over the fake planner, the route's dependencies with the source's byte events, the lines
 * the logger is given and, for each decision of the output's identity, whether the plan was cached when it was asked.
 *
 * @param {object} t - The test context.
 * @param {{ cached: boolean, tracks: object[], unavailable?: boolean }} options
 */
function openingScene(t, { cached, tracks, unavailable = false }) {
  const planner = fakePlanner({ cached, tracks, unavailable });
  const { manager, cleanup } = managerWithOwnStore({
    planless: true,
    getCachedMediaInfo: planner.getCachedMediaInfo,
    getCachedAudioTracks: planner.getCachedAudioTracks,
    readSourceMedia: planner.readSourceMedia
  });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 8 });
  manager.admission.previewCandidate = () => ({ admitted: true, reason: "", speedX: 8 });
  manager.keyframeTables.learn({ sourceKey: TORRENT, fileIndex: 0 }, { times: [0, 4], format: "test" });
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  const asked = [];
  for (const name of ["resolveAudioSource", "audioTravelsSeparately"]) {
    const original = manager.renditions[name].bind(manager.renditions);
    manager.renditions[name] = (...args) => {
      asked.push({ name, planned: planner.planned });
      return original(...args);
    };
  }
  const reads = new MediaReadRequests({ read: async () => {} });
  const deps = {
    viewerRequests: manager.viewerRequests,
    renditions: manager.renditions,
    quality: manager.quality,
    outputs: manager.outputs,
    lookaheadSeconds: 4,
    subscribeSource: (...args) => reads.subscribe(...args)
  };
  /** One start through the route; with no plan cached, the source's bytes arrive once the opening asks for it. */
  const start = async (body) => {
    adoptSeek(manager, body.consumerId, { id: SEEK_A, sourceKey: TORRENT });
    const reply = fastifyReply();
    reply.raw = new EventEmitter();
    const answered = handleApiTranscodeSessionsPost({ body, headers: {} }, reply, deps);
    if (!cached) {
      await within(planner.firstAsk, ANSWER_LIMIT_MS, "the opening to ask for the plan");
      planner.complete();
      reads.bytesChanged(TORRENT, 0);
    }
    await within(answered, ANSWER_LIMIT_MS, "the session's answer");
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const output = manager.outputs.get(reply.body.sessionId);
    return { id: reply.body.sessionId, key: output?.outputKey };
  };
  /**
   * A soundtrack opened beside the picture, as the renditions open it (`Renditions`: `createOrGetSession` with
   * `audioOnly`); it does not go through the route. With no plan cached, the planner is asked once and its plan is made.
   */
  const startSoundtrack = async (fields) => {
    const opened = manager.viewerRequests.createOrGetSession({
      sourceKey: TORRENT,
      fileIndex: 0,
      fileName: "film.mkv",
      consumerId: "",
      transcodeVideo: false,
      transcodeAudio: false,
      audioOnly: true,
      ...fields
    });
    if (!cached) {
      await within(planner.firstAsk, ANSWER_LIMIT_MS, "the opening to ask for the plan");
      planner.complete();
    }
    return within(opened, ANSWER_LIMIT_MS, "the soundtrack's opening");
  };
  return { manager, lines, asked, reads: planner.reads, start, startSoundtrack };
}

/**
 * The request a page sends.
 *
 * @param {object} fields
 */
const startBody = (fields) => ({
  sourceKey: TORRENT,
  fileIndex: 0,
  fileName: "film.mkv",
  consumerId: "viewer-one",
  transcodeVideo: false,
  transcodeAudio: false,
  segmentFormat: "fmp4",
  ...fields
});

const OWN_TRACK = Object.freeze({ index: 0, fileIndex: 0, sourceTrackIndex: 0, bitrateKbps: 128 });
const SIDECAR_TRACK = Object.freeze({ index: 1, fileIndex: 1, sourceTrackIndex: 0, fileName: "film.dub.mka", bitrateKbps: 192 });

const CASES = [
  {
    name: "a browser taking its sound beside the picture (audioRenditions)",
    tracks: [OWN_TRACK],
    body: startBody({ audioRenditions: true })
  },
  {
    name: "a browser-playable soundtrack whose rate the file states",
    tracks: [OWN_TRACK],
    body: startBody({})
  },
  {
    name: "a soundtrack shipped as its own file",
    tracks: [OWN_TRACK, SIDECAR_TRACK],
    body: startBody({ audioTrackIndex: 1 })
  }
];

for (const { name, tracks, body } of CASES) {
  test(`${name}: a request made before the plan is cached gets the key and id of the same request made with it cached`,
    async (t) => {
      const withPlan = await openingScene(t, { cached: true, tracks }).start(body);
      const beforePlan = await openingScene(t, { cached: false, tracks }).start(body);
      assert.equal(beforePlan.key, withPlan.key, "the output's key");
      assert.equal(beforePlan.id, withPlan.id, "the session id");
    });

  test(`${name}: no decision of the output's identity is asked before the plan is cached`,
    async (t) => {
      const scene = openingScene(t, { cached: false, tracks });
      await scene.start(body);
      assert.ok(scene.asked.length > 0, "the opening asked where the soundtrack is");
      assert.deepEqual(scene.asked.filter((call) => !call.planned), [], "asked with no plan cached");
    });
}

test("a soundtrack whose rate the file states is not re-encoded for want of a figure when the plan arrives after the request",
  async (t) => {
    const scene = openingScene(t, { cached: false, tracks: [OWN_TRACK] });
    await scene.start(startBody({}));
    assert.deepEqual(scene.lines.filter((line) => line.includes("it is sent as AAC")), []);
  });

test("the cold-start line of an output whose sound travels beside the picture says sound=separate and what the plan held",
  async (t) => {
    const scene = openingScene(t, { cached: false, tracks: [OWN_TRACK] });
    await scene.start(startBody({ audioRenditions: true }));
    const coldStart = scene.lines.filter((line) => line.startsWith('cold-start "'));
    assert.equal(coldStart.length, 1, coldStart.join("\n"));
    assert.match(coldStart[0], / sound=separate \(plan: 1 audio track\(s\), height 1080\)/);
  });

test("the cold-start line of an opening that waited for the plan names its media read planned", async (t) => {
  const scene = openingScene(t, { cached: false, tracks: [OWN_TRACK] });
  await scene.start(startBody({}));
  const coldStart = scene.lines.filter((line) => line.startsWith('cold-start "'));
  assert.equal(coldStart.length, 1, coldStart.join("\n"));
  assert.match(coldStart[0], / media-info=\d+ms \(planned\) /);
});

test("the cold-start line of an output carrying its own sound says sound=muxed", async (t) => {
  const scene = openingScene(t, { cached: true, tracks: [OWN_TRACK] });
  await scene.start(startBody({}));
  const coldStart = scene.lines.filter((line) => line.startsWith('cold-start "'));
  assert.equal(coldStart.length, 1, coldStart.join("\n"));
  assert.match(coldStart[0], / sound=muxed \(plan: 1 audio track\(s\), height 1080\)/);
});

for (const { planState, cached } of [{ planState: "cached", cached: true }, { planState: "planned", cached: false }]) {
  test(`the cold-start line of a soundtrack opened beside the picture names its track and its media read ${planState}`,
    async (t) => {
      const scene = openingScene(t, { cached, tracks: [OWN_TRACK, SIDECAR_TRACK] });
      await scene.startSoundtrack({ audioTrackIndex: 1 });
      const coldStart = scene.lines.filter((line) => line.startsWith("cold-start "));
      assert.equal(coldStart.length, 1, coldStart.join("\n"));
      assert.match(coldStart[0],
        new RegExp(`^cold-start soundtrack 1 of "film\\.mkv": media-info=\\d+ms \\(${planState}\\) create-total=\\d+ms$`));
    });
}

test("a plan whose bytes are not stored yet is read again when they arrive and the second open gets the output of the cached plan",
  async (t) => {
    const tracks = [OWN_TRACK, SIDECAR_TRACK];
    const body = startBody({ audioTrackIndex: 1 });
    const withPlan = await openingScene(t, { cached: true, tracks }).start(body);
    const scene = openingScene(t, { cached: false, tracks, unavailable: true });
    const beforePlan = await scene.start(body);
    assert.deepEqual(scene.reads, ["unavailable", "read"], "the first open threw MEDIA_BYTES_UNAVAILABLE, the second read the plan");
    assert.equal(beforePlan.key, withPlan.key, "the output's key");
    assert.equal(beforePlan.id, withPlan.id, "the session id");
    assert.ok(scene.asked.length > 0, "the second open asked where the soundtrack is");
    assert.deepEqual(scene.asked.filter((call) => !call.planned), [], "asked with no plan cached");
  });
