/**
 * @file What an error answer of the proxy is judged by (RFC 9457, torrent-tv/meta#574, AC 6). There are two ways a
 * check gets an answer of a route, and each has its own part here:
 *
 * 1. an app of Fastify: `support/refuse-plain-errors.cjs` watches every one of them; `answersProblems` gives an app the
 *    answers the proxy's own has for an unknown route and for an error nobody caught;
 * 2. a reply that a check writes itself and hands to the route: `checkedReply`.
 */

import assert from "node:assert/strict";

import { logger } from "../../../utils/logger.js";

export const PROBLEM_JSON = /^application\/problem\+json(;|$)/;

/** The members an error answer had before it was a problem. */
const FORMER = ["error", "outcome", "code", "kind", "terminal", "retryable", "message", "statusCode"];

/** The `type` of the problem `name`. */
export const typeOf = (name) => `tag:webauth.courses,2026:${name}`;

/**
 * The body of an error answer is a problem of `status` with these members, and has none of the former ones.
 *
 * @param {object} body
 * @param {number} status
 * @param {{ name?: string } & Record<string, unknown>} [members] - `name`: that of the problem, none for `about:blank`.
 */
export function assertProblem(body, status, { name, ...members } = {}) {
  const said = JSON.stringify(body);
  assert.equal(body?.status, status, said);
  assert.equal(body.type, name ? typeOf(name) : "about:blank", said);
  assert.ok(typeof body.title === "string" && body.title !== "", said);
  assert.ok(["string", "undefined"].includes(typeof body.detail), said);
  assert.deepEqual(FORMER.filter((member) => Object.hasOwn(body, member)), [], said);
  assert.deepEqual(Object.fromEntries(Object.keys(members).map((member) => [member, body[member]])), members, said);
}

/** The answer of `inject` to an error the proxy did not expect: 500, a problem without a name. */
export function assertUnexpected(answer, members) {
  assert.equal(answer.statusCode, 500, answer.payload);
  assert.match(answer.headers["content-type"], PROBLEM_JSON);
  assertProblem(answer.json(), 500, members);
}

/**
 * `app` answers an unknown route and an error nobody caught as the proxy's own server does.
 *
 * @param {import("fastify").FastifyInstance} app
 */
export async function answersProblems(app) {
  const { installProblemAnswers } = await import("../../../services/server/http-responses.js");
  installProblemAnswers(app, { logger });
}

/**
 * The reply `reply` of a check, refusing to send an error that is no problem. It is changed in place. `send` gets the
 * body as an object, whether the route gave an object or its JSON text.
 *
 * @template {object} Reply
 * @param {Reply} reply - With `code` and `send`, and with `header` and `type` when the check reads what they set.
 * @returns {Reply}
 */
export function checkedReply(reply) {
  let status = 200;
  let contentType = "";
  const { code, header, type, send } = reply;
  reply.code = function checkedCode(value) {
    status = value;
    code.call(reply, value);
    return reply;
  };
  reply.header = function checkedHeader(name, value) {
    if (name.toLowerCase() === "content-type") contentType = String(value);
    header?.call(reply, name, value);
    return reply;
  };
  reply.type = function checkedType(value) {
    if (!type) return reply.header("Content-Type", value);
    contentType = String(value);
    type.call(reply, value);
    return reply;
  };
  reply.send = function checkedSend(payload) {
    if (status < 400) return send.call(reply, payload);
    assert.match(contentType, PROBLEM_JSON, `the answer ${status} has the content type "${contentType}"`);
    const body = typeof payload === "string" ? JSON.parse(payload) : payload;
    assert.equal(body?.status, status, "the problem states the status of its answer");
    return send.call(reply, body);
  };
  return reply;
}
