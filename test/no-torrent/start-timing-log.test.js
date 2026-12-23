/**
 * @file The timing line of a session start escapes the consumer id for a log line (torrent-tv/meta#247, AC-37;
 * AGENTS.md "Security" rule 5).
 *
 * The consumer id is the page's input. Written into the `transcode-session timing` line as it came, a line break in
 * it starts a second line that reads as the proxy's own. Escaped as the placement line of item 10 escapes it
 * (`JSON.stringify(...).slice(1, -1)`), the start writes one line.
 *
 * The route runs with a fake `createOrGetSession`; nothing here opens an output or reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { logger } from "../../utils/logger.js";
import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { fastifyReply } from "./support/fastify-reply.js";

test("a start whose consumer id holds a line break writes one timing line, with the break escaped", async (t) => {
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  const forged = 'viewer-one\ntranscode-session timing outcome=cancelled consumer=other "';
  const reply = fastifyReply();
  reply.raw = new EventEmitter();
  await handleApiTranscodeSessionsPost(
    { body: { sourceKey: "source-1", fileIndex: 0, consumerId: forged, generation: 0 }, headers: {} }, reply, {
      viewerRequests: { createOrGetSession: async () => ({ id: "aaaaaaaabbbbcccc" }) },
      renditions: { buildMasterPlaylist: () => null, declaredTracks: () => [], soundtrackOf: () => null },
      quality: { offeredHeights: () => [] }, lookaheadSeconds: 4
    });
  assert.equal(reply.status, 200);
  const timing = lines.filter((line) => line.includes("transcode-session timing"));
  assert.equal(timing.length, 1, `the start wrote ${timing.length} timing line(s)`);
  assert.equal(timing[0].includes("\n"), false, `the timing line holds a line break: ${JSON.stringify(timing[0])}`);
  assert.match(timing[0],
    / consumer=viewer-one\\ntranscode-session timing outcome=cancelled consumer=other \\" file=0 /);
});

test("a start whose request id holds a line break writes one timing line, with the break escaped", async (t) => {
  // The request id comes from the header `x-ttv-forwarded-request-id`, which the forwarding side takes from the page.
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  const forged = 'abc-123\ntranscode-session timing outcome=cancelled requestId=other "';
  const reply = fastifyReply();
  reply.raw = new EventEmitter();
  await handleApiTranscodeSessionsPost(
    { body: { sourceKey: "source-1", fileIndex: 0, consumerId: "viewer-one", generation: 0 },
      headers: { "x-ttv-forwarded-request-id": forged } }, reply, {
      viewerRequests: { createOrGetSession: async () => ({ id: "aaaaaaaabbbbcccc" }) },
      renditions: { buildMasterPlaylist: () => null, declaredTracks: () => [], soundtrackOf: () => null },
      quality: { offeredHeights: () => [] }, lookaheadSeconds: 4
    });
  assert.equal(reply.status, 200);
  const timing = lines.filter((line) => line.includes("transcode-session timing"));
  assert.equal(timing.length, 1, `the start wrote ${timing.length} timing line(s)`);
  assert.equal(timing[0].includes("\n"), false, `the timing line holds a line break: ${JSON.stringify(timing[0])}`);
  assert.match(timing[0],
    / requestId=abc-123\\ntranscode-session timing outcome=cancelled requestId=other \\" consumer=viewer-one /);
});
