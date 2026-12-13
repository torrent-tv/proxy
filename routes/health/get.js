/**
 * Basic liveness check for load balancers and container orchestrators.
 *
 * GET /health
 *
 * @param {import("fastify").FastifyRequest} _req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ version: string, getHealthReason?: () => string | null }} deps
 * @returns {Promise<void>}
 */
export async function handleHealthGet(_req, reply, { version, getHealthReason } = {}) {
  const reason = getHealthReason?.();
  if (reason) {
    return reply.code(503).send({ ok: false, reason, version });
  }
  return reply.send({ ok: true, version });
}
