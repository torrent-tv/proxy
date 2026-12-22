import assert from "node:assert/strict";
import test from "node:test";

import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { fastifyReply } from "./support/fastify-reply.js";

test("progress response carries same-request proxy timing around its readiness snapshot", async () => {
  const reply = fastifyReply();
  await handleApiTranscodeSessionsProgressGet({
    params: { sessionId: "session-one" },
    query: { consumer: "viewer-one", generation: "4" }
  }, reply, {
    viewerRequests: {
      async getSessionProgress() {
        return { playbackReadiness: { snapshotAtProxyMs: performance.now(), snapshotClockEpoch: performance.timeOrigin } };
      },
      noteProgressAnswer() {}
    }
  });

  assert.equal(reply.status, 200);
  const timing = reply.body.snapshotTransport;
  assert.equal(timing.clockEpoch, performance.timeOrigin);
  assert.equal(timing.snapshotClockEpoch, performance.timeOrigin);
  assert.equal(timing.generation, 4);
  assert.ok(Number.isFinite(timing.requestReceivedAtProxyMs));
  assert.ok(Number.isFinite(timing.snapshotAtProxyMs));
  assert.ok(Number.isFinite(timing.responsePreparedAtProxyMs));
  assert.ok(timing.requestReceivedAtProxyMs <= timing.snapshotAtProxyMs);
  assert.ok(timing.snapshotAtProxyMs <= timing.responsePreparedAtProxyMs);
});

test("a progress action replaced by a seek is answered as superseded", async () => {
  const reply = fastifyReply();
  let generation;
  await handleApiTranscodeSessionsProgressGet({ params: { sessionId: "session-one" },
    query: { consumer: "viewer-one", generation: "4" } }, reply, {
    viewerRequests: { async getSessionProgress(_sessionId, _consumerId, statedGeneration) {
      generation = statedGeneration;
      return { superseded: true };
    }, noteProgressAnswer() {} }
  });
  assert.equal(generation, 4);
  assert.equal(reply.status, 409);
  assert.deepEqual(reply.body, { error: "Viewer action was superseded." });
});

/** A host that answers a progress request with `answer`, and records the size the route notes of what it wrote. */
function hostAnswering(answer) {
  const noted = [];
  return { noted, viewerRequests: { async getSessionProgress() { return answer; },
    noteProgressAnswer(consumerId, bytes) { noted.push({ consumerId, bytes }); } } };
}

test("a progress answer notes the byte length of the body written, for the consumer it answered",
  async () => {
    // "é" is two bytes: the length in bytes is not the length in characters.
    const progress = { sessionId: "session-one", state: "running", note: "é".repeat(40),
      playbackReadiness: { ready: false, delaySeconds: 12.5 } };
    const { noted, viewerRequests } = hostAnswering(progress);
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: "session-one" },
      query: { consumer: "viewer-one", generation: "4" } }, reply, { viewerRequests });
    assert.equal(reply.status, 200);
    assert.ok(reply.bytes > reply.text.length, "the body holds characters of more than one byte");
    assert.deepEqual(noted, [{ consumerId: "viewer-one", bytes: reply.bytes }]);
  });

test("a progress answer is still JSON for the page, with its snapshot transport, whatever the route writes",
  async () => {
    const progress = { sessionId: "session-one", playbackReadiness: { ready: true } };
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: "session-one" }, query: { consumer: "viewer-one" } },
      reply, hostAnswering(progress));
    assert.match(reply.headers["content-type"], /^application\/json/);
    assert.equal(reply.body.sessionId, "session-one");
    assert.deepEqual(reply.body.playbackReadiness, { ready: true });
    assert.equal(reply.body.snapshotTransport.generation, null);
  });

test("an answer that is an error notes no size: no session id, no session, a superseded action, no capacity", async () => {
  const cases = [
    ["400 no session id", {}, { consumer: "viewer-one" }, { ok: true }, 400],
    ["404 no session", { sessionId: "session-one" }, { consumer: "viewer-one" }, null, 404],
    ["409 superseded", { sessionId: "session-one" }, { consumer: "viewer-one", generation: "4" }, { superseded: true }, 409],
    ["409 no capacity", { sessionId: "session-one" }, { consumer: "viewer-one" }, { noCapacity: { reason: "no room" } }, 409]
  ];
  for (const [label, params, query, answer, status] of cases) {
    const { noted, viewerRequests } = hostAnswering(answer);
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params, query }, reply, { viewerRequests });
    assert.equal(reply.status, status, label);
    assert.deepEqual(noted, [], label);
  }
});
