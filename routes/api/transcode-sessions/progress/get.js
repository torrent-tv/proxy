import { replyNoCapacity } from "../../../../services/server/http-responses.js";

/**
 * Return the current encoding progress for an active HLS transcode session.
 *
 * GET /api/transcode-sessions/:sessionId/progress
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ viewerRequests: object }} deps
 * @returns {Promise<void>}
 */
export async function handleApiTranscodeSessionsProgressGet(req, reply, { viewerRequests }) {
  const requestReceivedAtProxyMs = performance.now();
  const sessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  if (!sessionId) {
    return reply.code(400).send({ error: "sessionId is required." });
  }

  // Whose progress. One picture serves everyone watching it, and after a
  // quality change the stream on screen is another session — a different one
  // for each viewer who changed.
  const consumerId = typeof req.query?.consumer === "string" ? req.query.consumer : "";
  const stated = Number(req.query?.generation);
  const generation = Number.isSafeInteger(stated) && stated >= 0 ? stated : Number.NaN;
  const progress = await viewerRequests.getSessionProgress(sessionId, consumerId, generation, req.query);
  if (progress?.superseded === true) {
    return reply.code(409).send({ error: "Viewer action was superseded." });
  }
  if (progress?.noCapacity) {
    return replyNoCapacity(reply, { reason: progress.noCapacity.reason, figures: null });
  }
  if (!progress) {
    return reply.code(404).send({ error: "Transcode session was not found." });
  }

  const responsePreparedAtProxyMs = performance.now();
  progress.snapshotTransport = {
    clockEpoch: performance.timeOrigin,
    snapshotClockEpoch: progress.playbackReadiness?.snapshotClockEpoch ?? null,
    generation: Number.isSafeInteger(generation) ? generation : null,
    requestReceivedAtProxyMs,
    snapshotAtProxyMs: progress.playbackReadiness?.snapshotAtProxyMs ?? null,
    // The moment `delaySeconds` and `subtitles.finishSeconds` count from; null for an answer without a forecast.
    delayStatedAtProxyMs: progress.playbackReadiness?.delayStatedAtProxyMs ?? null,
    responsePreparedAtProxyMs
  };
  // Serialized here so that the size noted is the size of the body written (torrent-tv/meta#239).
  const body = JSON.stringify(progress);
  reply.type("application/json; charset=utf-8");
  viewerRequests.noteProgressAnswer(consumerId, Buffer.byteLength(body));
  return reply.send(body);
}
