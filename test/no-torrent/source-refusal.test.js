/**
 * @file `POST /api/sources` answers a torrent that disagrees with its own hashes, and a magnet whose `xt` gives no
 * infohash, as one that cannot be read, says so in the log and registers nothing (torrent-tv/meta#588). No torrent is
 * made: the route ends at the registry.
 */

import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";

import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { createSourceRegistry } from "../../store/source-registry.js";
import { logger } from "../../utils/logger.js";
import { roomFor } from "./helpers/body-room.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

const AGREES = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
const DISAGREES = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(3) });
const SAID = "states 100 bytes in pieces of 64, which is 2 pieces, and holds 3 piece hashes";
const UNREADABLE = Buffer.from("not a torrent").toString("base64");

/** The route over a registry of its own: `post` sends a source, `lines` is what is logged. */
function door(t) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(line); });
  const registry = createSourceRegistry(200, { bodyRoom: roomFor() });
  const app = Fastify();
  t.after(() => app.close());
  app.post("/api/sources", (req, reply) => handleApiSourcesPost(req, reply, { sourceRegistry: registry }));
  const post = (source, sourceType = "torrent") =>
    app.inject({ method: "POST", url: "/api/sources", payload: { sourceType, source } });
  return { post, registry, lines };
}

test("a torrent that disagrees with its hashes is answered as one that cannot be read, with both numbers",
  async (t) => {
    const { post } = door(t);
    const unreadable = await post(UNREADABLE);
    const refused = await post(DISAGREES.source);
    assert.equal(refused.statusCode, unreadable.statusCode);
    assert.deepEqual({ ...refused.json(), message: "" }, { ...unreadable.json(), message: "" });
    assert.ok(refused.json().message.includes(SAID), refused.json().message);
  });

test("a refused torrent is not registered", async (t) => {
  const { post, registry } = door(t);
  await post(DISAGREES.source);
  assert.equal(registry.get(`torrent:${DISAGREES.infoHash}`), null);
});

test("the log holds one line for a refused torrent, with the message of the answer", async (t) => {
  const { post, lines } = door(t);
  const { message } = (await post(DISAGREES.source)).json();
  assert.deepEqual(lines, [`source refused: ${message}`]);
  assert.ok(lines[0].includes(SAID), lines[0]);
});

for (const [name, sourceType, source] of [
  ["a torrent that cannot be read", "torrent", UNREADABLE],
  ["a magnet without an infohash", "magnet", "magnet:?dn=Film"]
]) {
  test(`the log says why ${name} is refused`, async (t) => {
    const { post, lines } = door(t);
    const answer = await post(source, sourceType);
    assert.equal(answer.statusCode, 500);
    assert.deepEqual(lines, [`source refused: ${answer.json().message}`]);
  });
}

test("a torrent that agrees with its hashes is registered, and no refusal is logged", async (t) => {
  const { post, registry, lines } = door(t);
  const answer = await post(AGREES.source);
  assert.equal(answer.statusCode, 200);
  assert.equal(answer.json().sourceKey, `torrent:${AGREES.infoHash}`);
  assert.equal(registry.get(`torrent:${AGREES.infoHash}`)?.source, AGREES.source);
  assert.deepEqual(lines, []);
});

const HASH = "0123456789abcdef0123456789abcdef01234567";
const UNREAD = "Could not read an infohash from this magnet";

for (const [name, source, key, message, options] of [
  ["an infohash only under another name", `magnet:?infoHash=${HASH}`, HASH, `${UNREAD}: Invalid torrent identifier`,
    {}],
  ["40 characters in xt that are not hexadecimal", `magnet:?xt=urn:btih:${"!".repeat(40)}`, "!".repeat(40),
    `${UNREAD}: Invalid torrent identifier`, {}],
  ["a used parameter that cannot be decoded", `magnet:?xt=urn:btih:${HASH}&dn=%zz`, HASH, `${UNREAD}: URI malformed`, {}],
  ["half of a surrogate pair in a used parameter", `magnet:?xt=urn:btih:${HASH}&dn=\ud800`, HASH,
    `${UNREAD}: URI malformed`, {}]
]) {
  test(`a magnet with ${name} is answered that no infohash could be read, and is not registered`, { ...options },
    async (t) => {
      const { post, registry } = door(t);
      const answer = await post(source, "magnet");
      assert.equal(answer.statusCode, 500);
      assert.equal(answer.json().message, message);
      assert.equal(registry.get(`torrent:${key}`), null);
    });
}

test("a magnet is registered as it was written", async (t) => {
  const { post, registry } = door(t);
  const source = `magnet:?xt=urn:btih:${HASH}&xl=100&dn=Film`;
  const answer = await post(source, "magnet");
  assert.equal(answer.statusCode, 200);
  assert.equal(registry.get(`torrent:${HASH}`)?.source, source);
});
