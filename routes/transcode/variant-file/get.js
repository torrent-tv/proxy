/**
 * @file GET /transcode/:sessionId/v/:height/:fileName — one file of a quality
 * variant.
 *
 * A variant is another encode of the same file at another height, and it is an
 * ordinary session underneath. It lives under the base session's path, one
 * directory level down, so every relative name inside its playlist — its
 * segments and its `#EXT-X-MAP` init — resolves to that variant with nothing in
 * the playlist itself having to change.
 *
 * The variant is created on the first request for it, which is what keeps a
 * weak host running one encoder: the player's own bitrate adaptation is off, so
 * no variant is ever asked for unless the viewer picked it.
 */

import { deliveryForRequest } from "../../../utils/delivery-observation.js";
import { replyAssignmentLost, replyOutputUnavailable } from "../../../services/server/http-responses.js";
import {
  consumerOf,
  requestIdOf,
  serveSessionFile
} from "../../../services/server/transcode-session-files.js";

/**
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ renditions: object, serving: object, viewerRequests: object }} deps
 * @returns {Promise<void>}
 */
export async function handleTranscodeVariantFileGet(req, reply, { renditions, serving, viewerRequests }) {
  const baseSessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  const height = Number(req.params.height);
  const fileName = typeof req.params.fileName === "string" ? req.params.fileName : "";

  // Which viewer is asking. Two viewers of one picture can be on two rungs, and
  // a segment request is what says which rung a viewer is watching — read as
  // the session's own, one of them would take the other off their step.
  const consumerId = consumerOf(req);
  // The seek they have now: another may be adopted while the output is being resolved.
  const seekId = serving.seekIdOf?.(consumerId) ?? null;
  // A held segment can be given to another output while it waits (a move
  // between two outputs of this height); the request then resolves again.
  for (;;) {
    const answered = await serveResolved(req, reply, { renditions, serving, viewerRequests, baseSessionId, height, fileName, consumerId, seekId });
    if (answered !== "reassigned") {
      return answered;
    }
  }
}

/**
 * Resolve the address once and answer it from what it resolves to.
 *
 * @returns {Promise<unknown>} "reassigned" when the held segment was given to another output meanwhile.
 */
async function serveResolved(req, reply, { renditions, serving, viewerRequests, baseSessionId, height, fileName, consumerId, seekId }) {
  const resolved = await renditions.resolveVariantFile(
    baseSessionId,
    height,
    fileName,
    consumerId,
    // What answers this address stands with this request, until the page
    // cancels it or seeks.
    requestIdOf(req)
  );
  if (resolved.unavailable) {
    return replyOutputUnavailable(reply, resolved.unavailable);
  }
  if (resolved.lost) {
    return replyAssignmentLost(reply, resolved.lost);
  }
  if (resolved.recover) {
    // The very piece that was given, from what its gone output left in the
    // store — held for as long as it is being sent, like any other answer.
    const stored = await serving.storedPieceOf(resolved.recover.key, resolved.recover.likeId, fileName, deliveryForRequest(req));
    if (!stored) {
      return replyAssignmentLost(reply, { reason: "the stored piece went while it was being fetched" });
    }
    const release = viewerRequests.holdResponseForKey(resolved.recover.key, consumerId);
    reply.raw?.once?.("finish", release);
    reply.raw?.once?.("close", release);
    reply.raw?.once?.("error", release);
    if (!reply.raw || reply.raw.destroyed || reply.raw.writableEnded) {
      release();
    }
    reply.header("Cache-Control", "public, max-age=60");
    reply.header("Content-Type", stored.contentType);
    return reply.send(stored.stream);
  }
  if (resolved.error) {
    // Preparing the variant failed — a probe, a keyframe index, an input that
    // is not there yet. Retryable, unlike a file that is only not ready, whose
    // request is held: a 500 for a level playlist is fatal to hls.js,
    // which would end the stream over something the next attempt may well get past.
    reply.header("Retry-After", "1");
    return reply.code(503).send({ error: `Could not prepare the quality variant: ${resolved.error}` });
  }
  if (!resolved.sessionId) {
    return reply.code(404).send({ error: "No such quality variant for this transcode session." });
  }

  return serveSessionFile(req, reply, {
    serving,
    viewerRequests,
    sessionId: resolved.sessionId,
    fileName,
    seekId,
    stillGiven: () => renditions.stillGivenTo(baseSessionId, height, fileName, consumerId, resolved.sessionId)
  });
}
