/**
 * @file The start of a session states the viewer's generation (torrent-tv/meta#247, item 10; OpenSpec change
 * `state-generation-at-session-start`).
 *
 * The page owns the generation of its viewing and raises it with every seek, sessions or not. A proxy that places a
 * viewer it has not heard a seek from (before the first session, after a restart, on another proxy of the pool) has to
 * be told the number at the start, the same way it is told the position: `POST /api/transcode-sessions` carries
 * `generation`, the proxy refuses a start without a valid one, and the viewer it places is in that generation.
 *
 * The real `ViewerRequests`, viewer records and progress route are wired as production wires them
 * (`managerWithOwnStore`). Fakes stand at the edges: the port that chooses which output answers an open, and the
 * admission. No torrent client, worker, encoder or swarm.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { logger } from "../../utils/logger.js";
import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { fastifyReply } from "./support/fastify-reply.js";

const BASE_ID = "aaaaaaaabbbbcccc";
const VIEWER = "viewer-one";

/**
 * A picture on a manager with real wiring whose open always answers with that picture and puts the viewer on it the
 * way the real opening does, and the lines the logger is given.
 *
 * @param {object} t - The test context.
 */
function pictureScene(t) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true });
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  manager.getCachedMediaInfo = () => ({ height: 1080, width: 1920, durationSeconds: 62.5 });
  const spec = outputSpec({ audioSeparate: false, transcodeVideo: false });
  const base = outputOn(manager, { id: BASE_ID, key: spec.toKey(), spec });
  manager.admission.admitsWatching = () => ({ admitted: true, reason: "", speedX: 1 });
  let opened = 0;
  manager.opening.open = async ({ claim }) => {
    claim?.(base);
    opened += 1;
    return { output: base, existed: opened > 1, audio: { trackIndex: 0, transcode: false }, verdict: null };
  };
  /** One start through the route, its body as the page sends it. */
  const start = async (body) => {
    const reply = fastifyReply();
    reply.raw = new EventEmitter();
    await handleApiTranscodeSessionsPost({ body, headers: {} }, reply, manager);
    return { status: reply.status, body: reply.body };
  };
  /** One progress request through the route. */
  const progress = async (query) => {
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: base.id }, query }, reply, manager);
    return { status: reply.status, body: reply.body };
  };
  return { manager, base, lines, start, progress };
}

const startBody = (fields = {}) => ({ sourceKey: "source-1", fileIndex: 0, consumerId: VIEWER, ...fields });

test("a start with generation 3 for a viewer the proxy does not hold places it in generation 3, and its progress in generation 3 is not refused as superseded",
  async (t) => {
    const { manager, start, progress } = pictureScene(t);
    assert.equal(manager.viewers.get(VIEWER) ?? null, null, "the proxy does not hold the viewer before the start");
    const started = await start(startBody({ generation: 3 }));
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(manager.viewers.get(VIEWER)?.assignments.generation, 3, "the viewer is held in the generation the start stated");
    const answer = await progress({ consumer: VIEWER, generation: "3" });
    assert.notEqual(answer.status, 409, `progress in the stated generation was refused: ${JSON.stringify(answer.body)}`);
  });

test("the start route hands the stated generation to the opening of the session", async () => {
  const asked = [];
  const reply = fastifyReply();
  reply.raw = new EventEmitter();
  await handleApiTranscodeSessionsPost({ body: startBody({ generation: 3 }), headers: {} }, reply, {
    viewerRequests: { createOrGetSession: async (request) => { asked.push(request); return { id: BASE_ID }; } },
    renditions: { buildMasterPlaylist: () => null, declaredTracks: () => [], soundtrackOf: () => null },
    quality: { offeredHeights: () => [] }, lookaheadSeconds: 4
  });
  assert.equal(reply.status, 200);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].generation, 3);
});

for (const [name, fields] of [
  ["missing", {}],
  ["negative", { generation: -1 }],
  ["fractional", { generation: 1.5 }],
  ["a string", { generation: "3" }]
]) {
  test(`a start whose generation is ${name} is answered 400 and places no viewer`, async (t) => {
    const { manager, base, start } = pictureScene(t);
    const opens = [];
    const open = manager.opening.open;
    manager.opening.open = async (request) => { opens.push(request); return open(request); };
    const answer = await start(startBody(fields));
    assert.equal(answer.status, 400, `answered ${answer.status}: ${JSON.stringify(answer.body)}`);
    assert.equal(opens.length, 0, "no output was opened for the start");
    assert.equal(manager.viewers.get(VIEWER) ?? null, null, "no viewer is held");
    assert.equal(manager.viewers.forOutput(base).has(VIEWER), false, "no viewer is on the picture");
  });
}

test("a start logs the viewer, the output, the generation it is placed in and the one held before", async (t) => {
  const { manager, base, lines, start } = pictureScene(t);
  // The proxy already holds the viewer, told generation 1 by a seek, and not yet on the picture.
  manager.viewers.selectsFile(VIEWER, "source-1", 0).assignments.statedGeneration(1);
  const started = await start(startBody({ generation: 4 }));
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const placed = lines.filter((line) => line.includes(" placed on "));
  assert.deepEqual(placed, [`viewer ${VIEWER} placed on ${base.id} in generation 4 (held 1)`]);
});

test("a start records no seek answer for the generation it places the viewer in", async (t) => {
  // AC-29 through the start: only a `/seek` answers a seek, and the forecast reads that answer's age.
  const { manager, start } = pictureScene(t);
  const started = await start(startBody({ generation: 3 }));
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { assignments } = manager.viewers.get(VIEWER);
  assert.equal(assignments.generation, 3);
  assert.equal(assignments.seekAnsweredAt(3), null);
});

test("an open with a viewer that states no generation leaves the held generation and logs no placement line", async (t) => {
  // AC-31: the line states the generation the viewer is placed in; an open that states none has none to state.
  const { manager, lines } = pictureScene(t);
  await manager.viewerRequests.createOrGetSession({ sourceKey: "source-1", fileIndex: 0, consumerId: VIEWER });
  assert.equal(manager.viewers.get(VIEWER)?.assignments.generation, 0);
  assert.deepEqual(lines.filter((line) => line.includes(" placed on ")), []);
});

test("the placement line escapes the consumer id: a line break in it cannot start a forged line", async (t) => {
  // AC-31 under "Security" rule 5: a consumer id is the page's input, written into a log line.
  const { base, lines, start } = pictureScene(t);
  const forged = 'viewer-one\nviewer x placed on y in generation 9 (held 9) "';
  const started = await start(startBody({ consumerId: forged, generation: 2 }));
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const placed = lines.filter((line) => line.startsWith("viewer ") && line.includes(" placed on "));
  assert.deepEqual(placed,
    [`viewer viewer-one\\nviewer x placed on y in generation 9 (held 9) \\" placed on ${base.id} in generation 2 (held 0)`]);
});

test("a start for a viewer already on the output raises its generation to a higher stated one, and a lower one does not lower it",
  async (t) => {
    // AC-27 as amended after review round 1 of proxy#147: a page whose `/seek` did not reach the proxy states the
    // number again at its next start, and that start lands on the output the viewer is already on.
    const { manager, base, start } = pictureScene(t);
    assert.equal((await start(startBody({ generation: 1 }))).status, 200);
    assert.equal(manager.viewers.forOutput(base).has(VIEWER), true, "the viewer is on the picture");
    assert.equal(manager.viewers.get(VIEWER).assignments.generation, 1);
    const raised = await start(startBody({ generation: 4 }));
    assert.equal(raised.status, 200, JSON.stringify(raised.body));
    assert.equal(manager.viewers.get(VIEWER).assignments.generation, 4, "the higher stated generation is held");
    const lower = await start(startBody({ generation: 2 }));
    assert.equal(lower.status, 200, JSON.stringify(lower.body));
    assert.equal(manager.viewers.get(VIEWER).assignments.generation, 4, "a lower stated generation does not lower it");
  });

test("a start that raises the generation of a viewer already on the output logs the placement line with the stated generation",
  async (t) => {
    // AC-31 as amended: the line is said on a placement or a raise; a start that neither places nor raises says none.
    const { base, lines, start } = pictureScene(t);
    assert.equal((await start(startBody({ generation: 1 }))).status, 200);
    assert.equal((await start(startBody({ generation: 4 }))).status, 200);
    assert.equal((await start(startBody({ generation: 2 }))).status, 200);
    assert.deepEqual(lines.filter((line) => line.includes(" placed on ")), [
      `viewer ${VIEWER} placed on ${base.id} in generation 1 (held 0)`,
      `viewer ${VIEWER} placed on ${base.id} in generation 4 (held 1)`
    ]);
  });

test("docs/logs.md says the placement line names the generation the page stated", () => {
  const text = readFileSync(new URL("../../docs/logs.md", import.meta.url), "utf8");
  const entries = text.split(/\n(?=- )/).filter((entry) => entry.includes("placed on <session> in generation <n>"));
  assert.equal(entries.length, 1, "docs/logs.md describes the placement line once");
  assert.match(entries[0].replace(/\s+/g, " "), /`<n>` is the generation the page stated/,
    `the entry does not say <n> is the generation the page stated:\n${entries[0]}`);
});

for (const [name, fields] of [
  ["missing", {}],
  ["negative", { generation: -1 }],
  ["fractional", { generation: 1.5 }],
  ["a string", { generation: "3" }]
]) {
  test(`a start whose generation is ${name} is told the generation must be a whole number of 0 or more`,
    async (t) => {
      const { start } = pictureScene(t);
      const answer = await start(startBody(fields));
      assert.equal(answer.status, 400, `answered ${answer.status}: ${JSON.stringify(answer.body)}`);
      assert.deepEqual(answer.body, { error: "generation must be a whole number of 0 or more." });
    });
}
