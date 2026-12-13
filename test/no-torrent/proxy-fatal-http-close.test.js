import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { PassThrough } from "node:stream";
import test from "node:test";
import Fastify from "fastify";

import * as proxyShutdown from "../../services/server/proxy-shutdown.js";

// Use the worker's exit grace as the backstop. Tests advance on HTTP events.
const SHUTDOWN_TIMEOUT_MS = 5_000;

async function activeResponse(t, getHealthReason) {
  const { installFatalHttpClose } = proxyShutdown;
  assert.equal(typeof installFatalHttpClose, "function", "the shutdown lifecycle needs an active HTTP close policy");
  const app = Fastify();
  const body = new PassThrough();
  installFatalHttpClose(app, getHealthReason);

  const closing = Promise.withResolvers();
  app.addHook("preClose", async () => closing.resolve());
  app.get("/stream", (_request, reply) => {
    body.write("streaming");
    return reply.send(body);
  });
  let request;
  t.after(async () => {
    body.destroy();
    request?.destroy();
    app.server.closeAllConnections();
    await app.close();
  });

  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  request = get(`${address}/stream`);
  const [response] = await once(request, "response");
  // An intentional fatal close aborts the HTTP message.
  response.on("error", () => undefined);
  await once(response, "data");
  return { app, body, response, closing: closing.promise };
}

test("fatal shutdown closes an active HTTP response before the stream ends", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async (t) => {
  let healthReason = null;
  const { app, body, response } = await activeResponse(t, () => healthReason);
  const closed = new Promise((resolve) => response.once("close", resolve));
  assert.equal(body.writableEnded, false);

  healthReason = "torrent-worker-ended";
  await Promise.all([app.close(), closed]);

  assert.equal(response.complete, false, "the peer's active response was aborted");
});

test("requested shutdown allows an active HTTP response to finish", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async (t) => {
  const { app, body, response, closing } = await activeResponse(t, () => null);
  const closed = new Promise((resolve) => response.once("close", resolve));
  const shutdown = app.close();
  await closing;
  body.end("complete");
  await Promise.all([shutdown, closed]);

  assert.equal(response.complete, true, "the peer received the full response");
});
