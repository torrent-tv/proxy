/**
 * @file A `reply` that answers as Fastify's does for what a route sends, so that a check reads the body the page
 * receives and its length in bytes, whether the route sends an object or the JSON text of one.
 *
 * Fastify (Reply, `send`): a string is the body as it is, with the content type the route set and `text/plain` without
 * one; any other payload is serialized as JSON with `application/json`.
 *
 * An error answer that is no problem is refused, as in `helpers/problem-answers.js`.
 *
 * Plain values only; nothing here reaches a torrent.
 */

import { checkedReply } from "../helpers/problem-answers.js";

/**
 * @returns {{ status: number, headers: Record<string, string>, text: string | undefined, body: unknown, bytes: number,
 *   code: Function, type: Function, send: Function }}
 */
export function fastifyReply() {
  const reply = {
    status: 200,
    headers: {},
    /** The body as sent: the text on the wire. */
    text: undefined,
    code(status) { reply.status = status; return reply; },
    header(name, value) { reply.headers[name.toLowerCase()] = value; return reply; },
    type(value) { reply.headers["content-type"] = value; return reply; },
    send(payload) {
      if (typeof payload === "string") {
        reply.headers["content-type"] ??= "text/plain; charset=utf-8";
        reply.text = payload;
      } else {
        reply.headers["content-type"] ??= "application/json; charset=utf-8";
        reply.text = JSON.stringify(payload);
      }
      return reply;
    },
    /** What the page reads: the JSON the wire holds, or the text when the route did not say JSON. */
    get body() {
      return /^application\/(problem\+)?json/.test(reply.headers["content-type"] ?? "") ? JSON.parse(reply.text) : reply.text;
    },
    /** The length of the body on the wire, in bytes. */
    get bytes() { return Buffer.byteLength(reply.text ?? ""); }
  };
  return checkedReply(reply);
}
