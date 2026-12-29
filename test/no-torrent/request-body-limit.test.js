/**
 * @file The largest body the proxy's HTTP server takes: the same number of
 * bytes as a request over a data channel may carry
 * (`MAX_REQUEST_BODY_BYTES`, 32 MiB), whichever way the request came.
 *
 * The options under test are the ones `startProxyServer` gives Fastify. It is
 * called with a shutdown already under way, so it returns once the server is
 * made and configured: before a port is chosen, the host is measured or the
 * torrent worker is started. The stand-in for the worker throws if asked for
 * one. The requests go to a second real Fastify made with those options.
 *
 * No torrent anywhere.
 */

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerHooks } from "node:module";
import Fastify from "fastify";
import { MAX_REQUEST_BODY_BYTES } from "../../services/transport/loopback-forward.js";

const RECORDED = Symbol.for("torrent-tv.test.server-options");

// `server.js` alone gets a `fastify` that records what it was made with.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (specifier !== "fastify" || !context.parentURL?.endsWith("/server.js")) return resolved;
    const source = `import Fastify from ${JSON.stringify(resolved.url)};
      export default function recording(options) {
        globalThis[Symbol.for("torrent-tv.test.server-options")] = options;
        return Fastify(options);
      }`;
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, format: "module", shortCircuit: true };
  }
});

const { startProxyServer } = await import("../../server.js");
const started = await startProxyServer({
  isShuttingDown: () => true,
  createWorker() {
    throw new Error("this check starts no torrent worker");
  }
});
assert.equal(started, null, "the server went past its early return");
const serverOptions = globalThis[RECORDED];
assert.ok(serverOptions, "server.js made no Fastify");

/** A server made with the proxy's options and one route that says whether it ran. */
async function probeServer(t) {
  const app = Fastify(serverOptions);
  const received = [];
  app.post("/probe", async (req) => {
    received.push(Buffer.byteLength(req.body));
    return {};
  });
  t.after(() => app.close());
  await app.ready();
  return { app, received };
}

/** POSTs `body` over a real connection with no stated length; resolves to the answer's status. */
function postChunked(port, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/probe",
      agent: false,
      headers: { "content-type": "text/plain", "transfer-encoding": "chunked" }
    });
    // An error after the answer has arrived changes nothing: the promise is settled.
    request.on("error", reject);
    request.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.end(body);
  });
}

test("a body stated to be one byte over the limit is answered 413 and no route runs", { timeout: 30_000 }, async (t) => {
  const { app, received } = await probeServer(t);

  const answer = await app.inject({
    method: "POST",
    url: "/probe",
    headers: { "content-type": "text/plain" },
    payload: Buffer.alloc(MAX_REQUEST_BODY_BYTES + 1, 97)
  });

  assert.equal(answer.statusCode, 413);
  assert.deepEqual(received, []);
});

test("a body one byte over the limit with no stated length is answered 413 and no route runs", { timeout: 30_000 }, async (t) => {
  const { app, received } = await probeServer(t);
  await app.listen({ host: "127.0.0.1", port: 0 });

  const status = await postChunked(app.server.address().port, Buffer.alloc(MAX_REQUEST_BODY_BYTES + 1, 97));

  assert.equal(status, 413);
  assert.deepEqual(received, []);
});

test("a body of exactly the limit reaches the route", { timeout: 30_000 }, async (t) => {
  const { app, received } = await probeServer(t);

  const answer = await app.inject({
    method: "POST",
    url: "/probe",
    headers: { "content-type": "text/plain" },
    payload: Buffer.alloc(MAX_REQUEST_BODY_BYTES, 97)
  });

  assert.equal(answer.statusCode, 200);
  assert.deepEqual(received, [MAX_REQUEST_BODY_BYTES]);
});
