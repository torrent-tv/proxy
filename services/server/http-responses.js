/**
 * @file How the proxy's HTTP server answers an error: the problem details of `contract/problem.js` (RFC 9457).
 * Nothing else in `server.js`, `routes/` and `services/` sets the status of an error on an answer.
 */

import { PROBLEM_CONTENT_TYPE, problem } from "../../contract/problem.js";
import { escapeLogLine } from "../../utils/logger.js";

/**
 * Answer an error.
 *
 * @param {import("fastify").FastifyReply} reply
 * @param {number} status - 400 or more.
 * @param {Parameters<typeof problem>[1]} [details]
 * @returns {import("fastify").FastifyReply}
 */
export function replyProblem(reply, status, details) {
  return reply.code(status).header("content-type", PROBLEM_CONTENT_TYPE).send(problem(status, details));
}

/**
 * The status of the answer to an error: the one the error states when it is one of an error, otherwise 500.
 *
 * @param {unknown} error
 * @returns {number}
 */
export function statusOf(error) {
  const status = /** @type {{ statusCode?: unknown } | null | undefined} */ (error)?.statusCode;
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

/**
 * Give `app` the answers to what no route answers: an error nobody caught, a body Fastify refuses among them, and a
 * route that is not there. The message of the error goes to the log and not into the answer.
 *
 * @param {import("fastify").FastifyInstance} app
 * @param {{ logger: import("../../utils/logger.js").ProxyLogger }} ports
 */
export function installProblemAnswers(app, { logger }) {
  app.setErrorHandler((error, request, reply) => {
    const status = statusOf(error);
    const message = error instanceof Error ? error.message : String(error);
    const line = `[http] ${escapeLogLine(request.method)} ${escapeLogLine(request.url)} → ${status}: ${escapeLogLine(message)}`;
    if (status < 500) logger.warn(line);
    else logger.error(error?.stack ? `${line}\n${error.stack}` : line);
    // Nothing is returned: Fastify would take a returned reply for a promise of the answer.
    replyProblem(reply, status);
  });
  app.setNotFoundHandler((request, reply) => replyProblem(reply, 404));
}

/**
 * `frameworkErrors` of the proxy's server: an address the router cannot read, or a parameter that is too long.
 * Fastify answers these past the error handler and the hooks.
 *
 * @param {Error} error
 * @param {import("fastify").FastifyRequest} request
 * @param {import("fastify").FastifyReply} reply
 */
export function answerFrameworkError(error, request, reply) {
  replyProblem(reply, statusOf(error));
}

/**
 * The answer given when no output can be opened.
 *
 * 409 and not a 5xx: nothing is wrong with the proxy, and repeating the same
 * request against the same link gives the same answer.
 *
 * @param {import("fastify").FastifyReply} reply
 * @param {{ reason: string, figures: object | null, wantedKey?: string }} details
 * @returns {import("fastify").FastifyReply}
 */
export function replyOutputUnavailable(reply, details) {
  return replyProblem(reply, 409, {
    type: "output-unavailable",
    detail: `No output suits this viewer: ${details?.reason ?? "unknown"}.`,
    reason: details?.reason ?? "",
    figures: details?.figures ?? null
  });
}

/**
 * The answer given when this machine cannot take the output asked for (nothing
 * it has shown it can encode fits, or it has no place for one more encoder), or
 * has no memory for a request body or for what a torrent states. The page
 * answers it by asking the rest of the pool in each case.
 *
 * @param {import("fastify").FastifyReply} reply
 * @param {{ reason: string, figures?: object | null }} details
 * @returns {import("fastify").FastifyReply}
 */
export function replyNoCapacity(reply, details) {
  return replyProblem(reply, 409, {
    type: "no-capacity",
    detail: `This proxy cannot take this video now: ${details?.reason ?? "unknown"}.`,
    reason: details?.reason ?? "",
    figures: details?.figures ?? null
  });
}

/**
 * The answer given when an address this viewer was already given cannot be
 * given again without risking a piece under a header it may not match. The
 * page answers it by starting a new viewing where the picture is — which is
 * why it is not a "retry": the same request would be answered the same way.
 *
 * @param {import("fastify").FastifyReply} reply
 * @param {{ reason: string }} details
 * @returns {import("fastify").FastifyReply}
 */
export function replyAssignmentLost(reply, details) {
  return replyProblem(reply, 409, {
    type: "assignment-lost",
    detail: `This part was answered by an output that has gone: ${details?.reason ?? "unknown"}.`,
    reason: details?.reason ?? ""
  });
}
