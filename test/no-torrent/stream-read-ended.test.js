/**
 * @file How `/stream` ends an answer whose read breaks off after its headers: the socket ends, the log says it once,
 * and it is a warning only when the reader did not leave (found by torrent-tv/meta#574). The file is a stand-in.
 */

import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import test from "node:test";

import Fastify from "fastify";

import { handleStreamGet } from "../../routes/stream/get.js";
import { logger } from "../../utils/logger.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";

/** A backstop only. */
const BOUND = 5_000;
const LENGTH = 10;

/**
 * An answer of which five of ten bytes are sent, and whose read then waits for `fail`.
 *
 * @param {import("node:test").TestContext} t
 */
async function halfSent(t) {
  const lines = [];
  for (const level of Object.keys(logger)) {
    t.mock.method(logger, level, (line) => { if (line.startsWith("stream: read of")) lines.push({ level, line }); });
  }
  const failure = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  const handled = Promise.withResolvers();
  const file = {
    name: "film.mkv",
    length: LENGTH,
    createFragmentReader: () => ({
      cancel() { cancelled.resolve(); },
      async *[Symbol.asyncIterator]() {
        yield { bytes: Buffer.alloc(5), release() {} };
        throw await failure.promise;
      }
    })
  };
  const app = Fastify();
  app.get("/stream", (request, reply) => {
    const answered = handleStreamGet(request, reply, {
      sourceRegistry: { get: () => null }, torrentPool: { getTorrent: async () => ({ files: [file] }) }
    });
    answered.then(() => handled.resolve(null), handled.resolve);
    return answered.catch(() => {});
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  t.after(() => { app.server.closeAllConnections(); return app.close(); });
  const request = get({ host: "127.0.0.1", port: app.server.address().port, agent: false,
    path: `/stream?sourceType=magnet&source=${encodeURIComponent("magnet:?xt=urn:btih:abc")}&fileIndex=0` });
  request.on("error", () => {});
  const [response] = await once(request, "response");
  response.on("error", () => {});
  const ended = new Promise((resolve) => { response.once("close", resolve); });
  await once(response, "data");
  return {
    lines,
    leave: () => { request.destroy(); return cancelled.promise; },
    fail: (message) => failure.resolve(new Error(message)),
    /** What the route threw, or null. */
    thrown: () => handled.promise,
    ended
  };
}

test("a read whose reader has left throws nothing and says so once, which is no warning", { timeout: BOUND }, async (t) => {
  const { lines, leave, fail, thrown } = await halfSent(t);
  await leave();
  fail("The read was cancelled.");
  assert.equal(await thrown(), null);
  assert.equal(lines.length, 1);
  assert.match(lines[0].line, /^stream: read of "film\.mkv" bytes 0-9 ended after 5 of 10 bytes: The read was cancelled\./);
  assert.ok(!["warn", "error"].includes(lines[0].level), lines[0].level);
});

for (const code of ["ECANCELED", "EPIPE", "ERR_STREAM_DESTROYED"]) {
  test(`a write that ends with ${code} throws nothing, ends the socket and says so once, which is no warning`,
    { timeout: BOUND }, async (t) => {
      const { lines, fail, thrown, ended } = await halfSent(t);
      fail(`write ${code}`);
      assert.equal(await thrown(), null);
      await ended;
      assert.equal(lines.length, 1);
      assert.ok(!["warn", "error"].includes(lines[0].level), lines[0].level);
    });
}

test("a read that fails for another reason throws nothing, ends the socket and is one warning", { timeout: BOUND }, async (t) => {
  const { lines, fail, thrown, ended } = await halfSent(t);
  fail("Piece 3 is gone.");
  assert.equal(await thrown(), null);
  await ended;
  assert.deepEqual(lines, [{ level: "warn", line: 'stream: read of "film.mkv" bytes 0-9 ended after 5 of 10 bytes: Piece 3 is gone.' }]);
});

test("the proxy's code calls no method that the logger does not have", () => {
  const files = ["server.js", ...["bin", "contract", "routes", "services", "store", "utils"].flatMap(jsFilesUnder)];
  let calls = 0;
  const unknown = files.flatMap((file) => [...codeOf(sourceOf(file)).matchAll(/\blogger\??\.(\w+)(?:\?\.)?\(/g)]
    .filter(([, method]) => { calls += 1; return !Object.hasOwn(logger, method); })
    .map(([call]) => `${file}: ${call}`));
  assert.ok(calls > 0);
  assert.deepEqual(unknown, []);
});
