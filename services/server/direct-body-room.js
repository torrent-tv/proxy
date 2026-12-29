/**
 * @file A request sent straight to the HTTP server is judged by the same `BodyRoom` as one of a data channel, before
 * its body is read (torrent-tv/meta#588).
 */

import { escapeLogLine } from "../../utils/logger.js";
import { isLoopbackAddress } from "../../utils/loopback-address.js";
import { replyNoCapacity } from "./http-responses.js";

/**
 * Registers, on `app`, the hook that takes or refuses the body of a direct request.
 *
 * @param {import("fastify").FastifyInstance} app
 * @param {{ bodyRoom: Pick<import("../transport/body-room.js").BodyRoom, "take" | "arrivalMs"> }} ports
 */
export function installDirectBodyRoom(app, { bodyRoom }) {
  app.addHook("onRequest", async (req, reply) => {
    // The data channel has asked for the body of a request it forwards.
    if (isLoopbackAddress(req.raw.socket.remoteAddress) && req.headers["x-ttv-forwarded-request-id"] !== undefined) {
      return;
    }
    if (req.headers["transfer-encoding"] !== undefined) {
      return reply.code(411).header("connection", "close").send({ error: "The length of the body must be stated." });
    }
    const length = Number(req.headers["content-length"] ?? 0);
    if (length === 0) return;
    const [path] = req.url.split("?", 1);
    const giveBack = bodyRoom.take(length, `direct ${escapeLogLine(req.method)} ${escapeLogLine(path)}`);
    if (!giveBack) {
      reply.header("connection", "close");
      return replyNoCapacity(reply, { reason: "memory" });
    }
    // The connection went before the room was asked: its `close` has passed.
    if (reply.raw.destroyed) {
      giveBack();
      return;
    }
    // Fastify's `requestTimeout` is 0: a body that never ends would keep its promise.
    const timer = setTimeout(() => {
      if (!req.raw.complete) req.raw.destroy();
    }, bodyRoom.arrivalMs);
    timer.unref?.();
    // `close` comes once, after an answer and after a broken connection.
    reply.raw.once("close", () => {
      clearTimeout(timer);
      giveBack();
    });
  });
}
