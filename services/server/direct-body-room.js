/**
 * @file A request sent straight to the HTTP server is judged by the same `BodyRoom` as one of a data channel: before
 * its body is read, while it arrives, and when it is whole (torrent-tv/meta#588).
 */

import { Transform } from "node:stream";

import { escapeLogLine } from "../../utils/logger.js";
import { isLoopbackAddress } from "../../utils/loopback-address.js";
import { replyNoCapacity, replyProblem } from "./http-responses.js";

/**
 * Destroys `request` when `ms` have passed, unless its body has been read to the end or its connection has gone by
 * then. Fastify's `requestTimeout` is 0: a body that never ends would keep what arrived of it.
 *
 * A function of the module: whatever its timer and listeners hold, they hold the request and nothing of the hook.
 *
 * @param {import("node:http").IncomingMessage} request
 * @param {number} ms
 */
function endWithin(request, ms) {
  const { socket } = request;
  const timer = setTimeout(() => request.destroy(), ms);
  timer.unref?.();
  const stop = () => {
    clearTimeout(timer);
    request.off("end", stop);
    socket.off("close", stop);
  };
  request.once("end", stop);
  socket.once("close", stop);
}

/**
 * Registers, on `app`, the hook that takes or refuses the body of a direct request. It is a `preParsing` one: only
 * there are the bytes seen before Fastify joins them.
 *
 * @param {import("fastify").FastifyInstance} app
 * @param {{ bodyRoom: Pick<import("../transport/body-room.js").BodyRoom, "expect" | "arrivalMs"> }} ports
 */
export function installDirectBodyRoom(app, { bodyRoom }) {
  app.addHook("preParsing", async (req, reply, payload) => {
    // The data channel has asked for the body of a request it forwards.
    if (isLoopbackAddress(req.raw.socket.remoteAddress) && req.headers["x-ttv-forwarded-request-id"] !== undefined) {
      return payload;
    }
    if (req.headers["transfer-encoding"] !== undefined) {
      reply.header("connection", "close");
      return replyProblem(reply, 411, { detail: "The length of the body must be stated." });
    }
    const length = Number(req.headers["content-length"] ?? 0);
    if (length === 0) return payload;
    const [path] = req.url.split("?", 1);
    const refuse = () => {
      reply.header("connection", "close");
      return replyNoCapacity(reply, { reason: "memory" });
    };
    const arrival = bodyRoom.expect(length, `direct ${escapeLogLine(req.method)} ${escapeLogLine(path)}`);
    if (!arrival) return refuse();
    // The connection went before the room was asked: its `close` has passed. Nothing is promised yet.
    if (reply.raw.destroyed) return payload;
    /** @type {(() => void) | null} */
    let giveBack = null;
    // After a refusal the gate never ends, so Fastify neither joins the body nor runs the route.
    const gate = new Transform({
      transform(chunk, _encoding, done) {
        if (arrival.add(chunk.length)) done(null, chunk);
        else refuse();
      },
      flush(done) {
        giveBack = arrival.whole();
        if (giveBack) done();
        else refuse();
      }
    });
    endWithin(req.raw, bodyRoom.arrivalMs);
    // `close` comes once, after an answer and after a broken connection.
    reply.raw.once("close", () => {
      // What the answer did not wait for runs off, so that the connection takes the next request.
      payload.unpipe(gate);
      payload.resume();
      gate.destroy();
      giveBack?.();
    });
    return payload.pipe(gate);
  });
}
