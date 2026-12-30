import { replyProblem } from "../../services/server/http-responses.js";

/**
 * Docker / Kubernetes readiness probe endpoint.
 *
 * GET /healthz
 *
 * @param {import("fastify").FastifyRequest} _req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ version: string, getHealthReason?: () => string | null }} deps
 * @returns {Promise<void>}
 */
export async function handleHealthzGet(_req, reply, { version, getHealthReason } = {}) {
  const reason = getHealthReason?.();
  if (reason) {
    return replyProblem(reply, 503, { ok: false, reason, version });
  }
  return reply.send({ ok: true, version });
}
