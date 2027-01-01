import { deliveryForRequest, deliveryOutcome } from "../../../../utils/delivery-observation.js";
import { traceSnapshotTransport } from "../../../../utils/wait-trace.js";
import { replyNoCapacity, replyProblem } from "../../../../services/server/http-responses.js";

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
export async function handleApiTranscodeSessionsProgressGet(req, reply, { viewerRequests, openingForRequest }) {
  const requestReceivedAtProxyMs = performance.now();
  const sessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  if (!sessionId) {
    return replyProblem(reply, 400, { detail: "sessionId is required." });
  }

  // Whose progress. One picture serves everyone watching it, and after a
  // quality change the stream on screen is another session — a different one
  // for each viewer who changed.
  const consumerId = typeof req.query?.consumer === "string" ? req.query.consumer : "";
  const observation = openingForRequest?.(req);
  const delivery = deliveryForRequest(req);
  const poll = delivery?.operation("B2", "progress-poll");
  poll?.("begin");
  const progress = await (observation
    ? viewerRequests.getSessionProgress(sessionId, consumerId, req.query, observation)
    : viewerRequests.getSessionProgress(sessionId, consumerId, req.query));
  if (progress?.noCapacity) {
    poll?.("end", deliveryOutcome("refused", "retryable-response"));
    return replyNoCapacity(reply, { reason: progress.noCapacity.reason, figures: null });
  }
  if (!progress) {
    poll?.("end", deliveryOutcome("refused", "terminal-response"));
    return replyProblem(reply, 404, { detail: "Transcode session was not found." });
  }

  const responsePreparedAtProxyMs = performance.now();
  progress.snapshotTransport = traceSnapshotTransport(req, {
    clockEpoch: performance.timeOrigin,
    snapshotClockEpoch: progress.playbackReadiness?.snapshotClockEpoch ?? null,
    requestReceivedAtProxyMs,
    snapshotAtProxyMs: progress.playbackReadiness?.snapshotAtProxyMs ?? null,
    // The moment `delaySeconds` and `subtitles.finishSeconds` count from; null for an answer without a forecast.
    delayStatedAtProxyMs: progress.playbackReadiness?.delayStatedAtProxyMs ?? null,
    responsePreparedAtProxyMs
  });
  // Serialized here so that the size noted is the size of the body written (torrent-tv/meta#239).
  const body = JSON.stringify(progress);
  reply.type("application/json; charset=utf-8");
  const sizeBytes = Buffer.byteLength(body);
  viewerRequests.noteProgressAnswer(consumerId, sizeBytes);
  if (poll) poll("end", { outcome: "success", sizeBytes });
  return reply.send(body);
}
