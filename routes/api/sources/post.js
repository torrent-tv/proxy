import { replyNoCapacity, replyProblem, statusOf } from "../../../services/server/http-responses.js";
import { escapeLogLine, logger } from "../../../utils/logger.js";
import { beginOpeningRegistration } from "../../../utils/wait-trace.js";

/**
 * Register a torrent source with the proxy and receive a stable source key.
 *
 * POST /api/sources
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ sourceRegistry: ReturnType<import("../../../store/source-registry.js").createSourceRegistry> }} deps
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

export async function handleApiSourcesPost(req, reply, { sourceRegistry, viewers, associateWaitTrace }) {
  const payload = getPayload(req.body);
  const sourceType = typeof payload.sourceType === "string" ? payload.sourceType : "";
  const source = typeof payload.source === "string" ? payload.source : "";
  if (!sourceType || !source) {
    return replyProblem(reply, 400, { detail: "sourceType and source are required." });
  }

  const consumerId = typeof payload.consumerId === "string" ? payload.consumerId.trim() : "";
  const viewer = consumerId ? viewers?.present(consumerId) : null;
  const finishOpening = beginOpeningRegistration(req, source);
  let sourceKey;
  try {
    sourceKey = await sourceRegistry.upsert(sourceType, source);
  } catch (error) {
    finishOpening?.("failed");
    // The `[body]` line has said why.
    if (error?.code === "NO_MEMORY") return replyNoCapacity(reply, { reason: "memory" });
    logger.warn(`source refused: ${escapeLogLine(error instanceof Error ? error.message : String(error))}`);
    // Answered here: the line above is the one line of a refused source.
    return replyProblem(reply, statusOf(error), { detail: "The source was refused." });
  }
  if (viewer && viewers.get(consumerId) === viewer) viewers.sourceRegistered(consumerId, sourceKey);
  // Deliver the original viewer even after replacement: the observation
  // owner explicitly refuses the stale association and records evidence loss.
  associateWaitTrace?.(req, sourceKey, viewer);
  finishOpening?.("success");
  return reply.send({ sourceKey, playbackMapVersion: 1 });
}
