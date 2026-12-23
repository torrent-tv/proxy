/**
 * @file A progress request refused as superseded says so on the proxy's log, with the generation it stated and the one
 * the proxy holds (torrent-tv/meta#247, item 10; OpenSpec change `state-generation-at-session-start`).
 *
 * Field run AC-10 #3 had 308 progress requests answered 409 and not one log line on either side naming a generation.
 * The refusal is said once per pair (stated, held) of a consumer, not once per request: a page polls every few hundred
 * milliseconds, and the line has to stay readable.
 *
 * The real manager and progress route answer (`support/room-scene.js`); the logger is captured. No torrent is started.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { logger } from "../../utils/logger.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { outputOn } from "./helpers/output.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { FITS, waitingViewer } from "./support/room-scene.js";

/** The lines the logger is given from now on, at any level; the mocks are put back when the test ends. */
function watchLog(t) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  return lines;
}

const refusals = (lines) => lines.filter((line) => line.startsWith("progress refused ") && line.includes("superseded"));

test("three superseded requests with the same pair log one line, and a changed pair logs again", async (t) => {
  const { session, viewer, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  assert.equal(viewer.assignments.generation, 0);
  for (let turn = 1; turn <= 3; turn++) {
    assert.equal((await ask({ consumer: "viewer", generation: "2" })).status, 409, `request ${turn} is refused`);
  }
  assert.deepEqual(refusals(lines),
    [`progress refused ${session.id} consumer=viewer: superseded, stated generation=2 held=0`]);

  assert.equal((await ask({ consumer: "viewer", generation: "3" })).status, 409);
  assert.equal((await ask({ consumer: "viewer", generation: "3" })).status, 409);
  viewer.assignments.statedGeneration(1, Date.now());
  assert.equal((await ask({ consumer: "viewer", generation: "3" })).status, 409);
  assert.deepEqual(refusals(lines), [
    `progress refused ${session.id} consumer=viewer: superseded, stated generation=2 held=0`,
    `progress refused ${session.id} consumer=viewer: superseded, stated generation=3 held=0`,
    `progress refused ${session.id} consumer=viewer: superseded, stated generation=3 held=1`
  ], "the stated one changed, then the held one");
});

test("a superseded request of a consumer the proxy does not hold logs held=none", async (t) => {
  const { session, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  for (let turn = 1; turn <= 3; turn++) {
    assert.equal((await ask({ consumer: "nobody", generation: "2" })).status, 409, `request ${turn} is refused`);
  }
  assert.deepEqual(refusals(lines),
    [`progress refused ${session.id} consumer=nobody: superseded, stated generation=2 held=none`]);
});

test("a request in the held generation is not refused and logs no refusal", async (t) => {
  const { ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  assert.equal((await ask({ consumer: "viewer", generation: "0" })).status, 200);
  assert.deepEqual(refusals(lines), []);
});

test("a request superseded by a seek while the stream rate is read is refused and logged", async (t) => {
  // AC-30: the refusal of a generation left during the request's own wait says so too.
  const { manager, session, viewer, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  const read = manager.quality.observedStreamMbps.bind(manager.quality);
  manager.quality.observedStreamMbps = async (...args) => {
    viewer.assignments.statedGeneration(1, Date.now());
    return read(...args);
  };
  assert.equal((await ask({ consumer: "viewer", generation: "0" })).status, 409);
  assert.deepEqual(refusals(lines),
    [`progress refused ${session.id} consumer=viewer: superseded, stated generation=0 held=1`]);
});

test("a request superseded by a seek while its forecast runs is refused and logged", async (t) => {
  // AC-30: the same after the forecast, the last wait of the request.
  const { manager, session, viewer, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  const stats = manager.getSourceStats;
  manager.getSourceStats = async (...args) => {
    viewer.assignments.statedGeneration(1, Date.now());
    return stats(...args);
  };
  assert.equal((await ask({ consumer: "viewer", generation: "0" })).status, 409);
  assert.deepEqual(refusals(lines),
    [`progress refused ${session.id} consumer=viewer: superseded, stated generation=0 held=1`]);
});

test("a superseded request that names no consumer logs held=none", async (t) => {
  // AC-30: no consumer is a consumer the proxy does not hold.
  const { session, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  for (let turn = 1; turn <= 2; turn++) {
    assert.equal((await ask({ generation: "2" })).status, 409, `request ${turn} is refused`);
  }
  assert.deepEqual(refusals(lines), [`progress refused ${session.id} consumer=: superseded, stated generation=2 held=none`]);
});

test("the refusal line escapes the consumer id: a line break in it cannot start a forged line", async (t) => {
  // AC-30 under "Security" rule 5: the consumer id is the page's input, written into a log line.
  const { session, ask } = waitingViewer(t, FITS);
  const lines = watchLog(t);
  const forged = 'nobody\nprogress refused x consumer=y: superseded "';
  assert.equal((await ask({ consumer: forged, generation: "2" })).status, 409);
  assert.deepEqual(refusals(lines), [`progress refused ${session.id} consumer=nobody\\nprogress refused x consumer=y: ` +
    'superseded \\": superseded, stated generation=2 held=none']);
});

test("consumers the proxy does not hold are remembered one at a time per output: after another one, the first one's pair is said again",
  async (t) => {
    // AC-30 as amended after review round 1 of proxy#147: `?consumer=` is the page's input, so a stream of distinct
    // unheld ids must not grow what the output remembers. At most one last (consumer, pair) is kept for them; a pair
    // said again after another unheld consumer's is said again, which is the bound seen from outside.
    const { session, ask } = waitingViewer(t, FITS);
    const lines = watchLog(t);
    assert.equal((await ask({ consumer: "stranger-0", generation: "2" })).status, 409);
    for (let index = 1; index <= 1000; index++) {
      assert.equal((await ask({ consumer: `stranger-${index}`, generation: "2" })).status, 409);
    }
    assert.equal((await ask({ consumer: "stranger-0", generation: "2" })).status, 409);
    const said = refusals(lines).filter((line) => line.includes("consumer=stranger-0:"));
    assert.deepEqual(said, [
      `progress refused ${session.id} consumer=stranger-0: superseded, stated generation=2 held=none`,
      `progress refused ${session.id} consumer=stranger-0: superseded, stated generation=2 held=none`
    ], "the first stranger's pair was forgotten once the others were refused");
  });

test("a held viewer's last pair is kept while unheld consumers are refused, and goes with the viewer",
  async (t) => {
    // AC-30 as amended: the held viewer's last pair lives on its record, so a stream of unheld ids does not push it
    // out, and a viewer that has gone and comes back is a new record with nothing said yet.
    const { manager, session, ask } = waitingViewer(t, FITS);
    const lines = watchLog(t);
    const viewerLine = `progress refused ${session.id} consumer=viewer: superseded, stated generation=2 held=0`;
    assert.equal((await ask({ consumer: "viewer", generation: "2" })).status, 409);
    for (let index = 0; index < 100; index++) {
      assert.equal((await ask({ consumer: `stranger-${index}`, generation: "2" })).status, 409);
    }
    assert.equal((await ask({ consumer: "viewer", generation: "2" })).status, 409);
    assert.deepEqual(refusals(lines).filter((line) => line.includes("consumer=viewer:")), [viewerLine],
      "the held viewer's pair is not said again after the strangers");

    manager.viewers.hasGone("viewer");
    manager.viewers.selectsFile("viewer", "torrent:abc", 0);
    manager.viewers.of(session, "viewer");
    assert.equal((await ask({ consumer: "viewer", generation: "2" })).status, 409);
    assert.deepEqual(refusals(lines).filter((line) => line.includes("consumer=viewer:")), [viewerLine, viewerLine],
      "the viewer that came back is a new record, and its pair is said again");
  });

test("a held viewer refused with the same pair on two outputs logs a line for each output", async (t) => {
  // AC-30: the pair is said once per output; the held viewer's record keeps it with the output it was said about.
  const { manager, session, ask } = waitingViewer(t, FITS);
  const second = outputOn(manager, { id: "ddddddddeeeeffff", key: "second:fmt=fmp4:grid=kf@0:video-only:v=0/copy" });
  manager.viewers.of(second, "viewer");
  const lines = watchLog(t);
  const askSecond = async (query) => {
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: second.id }, query }, reply, manager);
    return { status: reply.status, body: reply.body };
  };
  assert.equal((await ask({ consumer: "viewer", generation: "2" })).status, 409);
  assert.equal((await askSecond({ consumer: "viewer", generation: "2" })).status, 409);
  assert.equal((await askSecond({ consumer: "viewer", generation: "2" })).status, 409);
  assert.deepEqual(refusals(lines), [
    `progress refused ${session.id} consumer=viewer: superseded, stated generation=2 held=0`,
    `progress refused ${second.id} consumer=viewer: superseded, stated generation=2 held=0`
  ]);
});
