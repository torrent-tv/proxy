import { openingRead } from "../../../utils/opening-owner.js";
import { replyProblem, statusOf } from "../../../services/server/http-responses.js";
import { escapeLogLine, logger } from "../../../utils/logger.js";

/**
 * Determine the best playback mode (direct stream or HLS transcode) for a
 * torrent file and return the corresponding plan.
 *
 * POST /api/playback-plan
 *
 * A question about a file: it changes nothing of who asks. Which file a viewer
 * is on, and where, their own store says.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ playbackPlanner: ReturnType<import("../../../services/media/playback-planner.js").createPlaybackPlanner> }} deps
 * @returns {Promise<void>}
 */

/**
 * Extract a plain object from the request body, guarding against
 * non-object payloads (arrays, primitives, null).
 *
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
function getPayload(body) {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body;
  }
  return {};
}

export async function handleApiPlaybackPlanPost(req, reply, { playbackPlanner, sourceRegistry, torrentPool, ffmpegBin, localBaseUrl, observeWait, openingForRequest, openingPlaybackFacts }) {
  const payload = getPayload(req.body);
  const sourceKey = typeof payload.sourceKey === "string" ? payload.sourceKey.trim() : "";
  const fileIndex = Number(payload.fileIndex);
  const userAgent = typeof payload.userAgent === "string" ? payload.userAgent : "";

  if (!sourceKey || !Number.isSafeInteger(fileIndex) || fileIndex < 0) {
    return replyProblem(reply, 400, { detail: "sourceKey and valid fileIndex are required." });
  }
  const opening = openingForRequest?.(req);
  const startedAt = performance.now();

  // Interface delegates to PlaybackController (orchestrator + domain). Keeps route thin.
  const { PlaybackController } = await import("../../../services/server/controllers/PlaybackController.js");
  const controller = new PlaybackController({ torrentPool, sourceRegistry, ffmpegBin, localBaseUrl, playbackPlanner });
  const waitFields = { process: "P3", sourceKey, fileIndex };
  observeWait?.(sourceKey, "process", { ...waitFields, phase: "begin", at: startedAt });
  const cancellation = new AbortController();
  const aborted = () => cancellation.abort();
  const closed = () => { if (!reply.raw?.writableEnded) aborted(); };
  req.raw?.once?.("aborted", aborted);
  reply.raw?.once?.("close", closed);
  // The page may have gone during the import above. A request whose body was read is not `aborted` then, only its response is.
  if (req.raw?.aborted || reply.raw?.destroyed) aborted();
  const openingIsCurrent = opening && (() =>
    !cancellation.signal.aborted && opening.isCurrent());
  try {
    const params = { sourceKey, fileIndex, userAgent,
      ...(opening ? { openingTrace: opening.openingTrace, openingContext: opening.openingContext,
        openingIsCurrent, openingSignal: cancellation.signal } : {}) };
    const plan = payload.waitForReady === true
      ? await controller.getReadyPlan(params, { signal: cancellation.signal }) : await controller.getPlan(params);
    const endedAt = performance.now();
    observeWait?.(sourceKey, "process", { ...waitFields, phase: "end", at: endedAt, startedAt,
      endedAt, durationMs: endedAt - startedAt, outcome: "plan-ready" });
    if (openingPlaybackFacts && plan && !plan.pending && !plan.cannotServe && openingIsCurrent?.()) {
      observeUnreleasedPlaybackMap(opening, openingPlaybackFacts, sourceKey, fileIndex);
    }
    return reply.send(plan);
  } catch (error) {
    const endedAt = performance.now();
    observeWait?.(sourceKey, "process", { ...waitFields, phase: "end", at: endedAt, startedAt,
      endedAt, durationMs: endedAt - startedAt, outcome: cancellation.signal.aborted ? "cancelled" : "error" });
    if (cancellation.signal.aborted) return;
    if (error instanceof Error && error.code === "SOURCE_NOT_FOUND") {
      return replyProblem(reply, 404, { detail: error.message });
    }
    if (error instanceof Error && error.code === "FILE_NOT_FOUND") {
      return replyProblem(reply, 404, { detail: error.message });
    }
    const message = error instanceof Error ? error.message : String(error);
    // An error that is not to be repeated is a result the proxy states itself, and its words are the answer's; any
    // other was not expected, and its message is for the log alone.
    const canRetry = error?.canRetry !== false;
    // A reading that failed has written its own line, with the words (`media request=… terminal=media-read-failed`).
    if (error?.code !== "media-read-failed") {
      logger.warn(`playback-plan: ${escapeLogLine(sourceKey)}:${fileIndex} failed: ${escapeLogLine(message)}`);
    }
    return replyProblem(reply, statusOf(error), {
      detail: canRetry ? "Failed to prepare playback plan." : `Failed to prepare playback plan: ${message}`,
      canRetry
    });
  } finally {
    req.raw?.removeListener?.("aborted", aborted);
    reply.raw?.removeListener?.("close", closed);
  }
}

/** Absence is an answer from both owners, not an inference from the plan or missing logs. */
function observeUnreleasedPlaybackMap(observation, factsFor, sourceKey, fileIndex) {
  try {
    const { openingTrace, openingContext, isCurrent } = observation;
    const facts = factsFor({ sourceKey, fileIndex, openingContext, isCurrent });
    if (facts?.outputCount !== 0 || facts.hasPlaybackDemand !== false) return;
    for (const row of ["P4", "P4.1"]) {
      const branch = openingRead(openingTrace, row, openingContext, { file: undefined });
      branch?.mark("milestone", { mark: "branch-selected", reason: "not-reached", count: facts.outputCount });
      branch?.state(openingContext, "not-released", "not-reached");
      branch?.finish("skipped", "not-reached");
    }
  } catch { /* Observations cannot change the playback plan reply. */ }
}
