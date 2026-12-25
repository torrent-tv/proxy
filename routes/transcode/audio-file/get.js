/**
 * @file GET /transcode/:sessionId/a/:trackIndex/:fileName — one file of an audio
 * rendition.
 *
 * A rendition is one audio track of the file, encoded once and shared by every
 * quality rung, published in the master playlist as `#EXT-X-MEDIA`. It is an
 * ordinary session underneath, living one directory level below the base
 * session so every relative name inside its playlist resolves to it unchanged —
 * the same arrangement quality variants use.
 *
 * Unlike a variant, a rendition is fetched ALONGSIDE the picture rather than
 * instead of it: both encoders run, one for the rung and one for the audio.
 */

import { consumerOf, refusedAsStale, serveSessionFile } from "../../../services/server/transcode-session-files.js";

/**
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ renditions: object, serving: object, viewerRequests: object }} deps
 * @returns {Promise<void>}
 */
export async function handleTranscodeAudioFileGet(req, reply, { renditions, serving, viewerRequests }) {
  const baseSessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  const trackIndex = Number(req.params.trackIndex);
  const fileName = typeof req.params.fileName === "string" ? req.params.fileName : "";

  // Which viewer is asking. One picture serves everyone watching it, and the
  // soundtrack each of them chose is their own: without this, a segment request
  // from one viewer would be read as everybody moving to that track, and the
  // other viewer's encoder would be stopped once per segment.
  const consumerId = consumerOf(req);
  // Before resolving, for the same reason as a step's: resolving can make the
  // soundtrack and registers this viewer on it. A soundtrack keeps no record of
  // what answered a repeat — it is not a height — but a request for a viewing
  // that has been left is refused here like any other, and the response that
  // does go out holds its output while it is being sent (`serveSessionFile`).
  if (refusedAsStale(req, reply, viewerRequests, fileName)) {
    return reply;
  }
  const resolved = await renditions.resolveAudioRenditionFile(
    baseSessionId,
    trackIndex,
    fileName,
    consumerId
  );
  if (resolved.error) {
    // Preparing the rendition failed. Retryable, unlike a file that is only not
    // ready, whose request is held: a 500 for a rendition playlist would end
    // the stream over something the next attempt may well get past.
    reply.header("Retry-After", "1");
    return reply.code(503).send({ error: `Could not prepare the audio rendition: ${resolved.error}` });
  }
  if (!resolved.sessionId) {
    return reply.code(404).send({ error: "No such audio rendition for this transcode session." });
  }

  return serveSessionFile(req, reply, {
    serving,
    viewerRequests,
    sessionId: resolved.sessionId,
    fileName
  });
}
