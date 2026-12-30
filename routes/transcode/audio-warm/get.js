/**
 * @file GET /transcode/:sessionId/a/:track/warm?position=<seconds>[&transcode=0|1]
 * — prepare an audio track before the player is told to change to it.
 *
 * `transcode` is the page's statement about THIS track: `1` when its browser
 * cannot play the track's codec as it stands, `0` when it can. The proxy then
 * decides how the track is produced by the same rule as when a file is opened
 * — a track nothing states a rate for is re-encoded even for a browser that
 * would play it. Left out, the page is taken to need what it needs for the
 * track it is on.
 *
 * The picture keeps playing while a quality rung is warmed (`variant-warm`),
 * and a track change deserves the same: the player discards the audio it holds
 * the moment it switches and cannot show a frame until the new track covers the
 * playhead, so switching first and producing second shows the track's cold
 * start as a spinner over a stopped picture (measured 2026-08-15).
 *
 * Answers 204 when the segment at the viewer's place is ready, so the caller can
 * switch into bytes that already exist: the request's position, and where they
 * are since, when a report or a seek has moved them. Otherwise it waits for
 * readiness or refusal.
 */

import { waitForRequestedFile } from "../../../services/server/transcode-session-files.js";
import { replyProblem, statusOf } from "../../../services/server/http-responses.js";
import { escapeLogLine, logger } from "../../../utils/logger.js";

/**
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ renditions: object, serving: object, viewerRequests: object }} deps
 */
export async function handleTranscodeAudioWarmGet(req, reply, { renditions, serving, viewerRequests }) {
  const baseSessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  const trackIndex = Number(req.params.track);
  const positionSeconds = Number(req.query?.position);

  if (
    !Number.isInteger(trackIndex) ||
    trackIndex < 0 ||
    !Number.isFinite(positionSeconds) ||
    positionSeconds < 0
  ) {
    return replyProblem(reply, 400, { detail: "A track index and a non-negative position are required." });
  }

  // Whose track change this is. Another viewer of the same picture may be
  // listening to something else, and preparing a track must not be read as
  // everybody moving to it.
  const consumerId = typeof req.query?.consumer === "string" ? req.query.consumer : "";
  if (!consumerId) {
    return replyProblem(reply, 400, { detail: "A consumer is required." });
  }

  const statedNeed = req.query?.transcode;
  const browserPlays = statedNeed === "0" ? true : statedNeed === "1" ? false : null;

  let prepared;
  try {
    prepared = await renditions.prepareAudioTrack(
      baseSessionId,
      trackIndex,
      positionSeconds,
      consumerId,
      browserPlays
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`audio warm-up: ${escapeLogLine(baseSessionId)} track ${trackIndex} failed: ${escapeLogLine(message)}`);
    return replyProblem(reply, statusOf(error), { detail: "Could not prepare the audio track.", canRetry: false });
  }
  if (!prepared) {
    return replyProblem(reply, 404, { detail: "No such audio track for this transcode session." });
  }

  const result = await waitForRequestedFile(
    req, reply, serving,
    prepared.sessionId,
    prepared.fileName,
    consumerId,
    () => renditions.fileNameAtPlaceOf(prepared.sessionId, consumerId)
  );
  if (result.kind === "cancelled") return;
  if (result.kind === "file") {
    // The bytes are the player's to fetch; the handle opened to reach them is
    // ours to close, or a long-running proxy walks to EMFILE one track change
    // at a time.
    result.stream?.destroy?.();
    return reply.code(204).send();
  }
  if (result.kind === "failed") {
    return replyProblem(reply, 500, { detail: result.message, canRetry: false });
  }
  return replyProblem(reply, 404, { detail: "The requested output is no longer wanted.", canRetry: false });
}
