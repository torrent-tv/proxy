import assert from "node:assert/strict";
import test from "node:test";
import { createSourceRegistry } from "../../store/source-registry.js";
import { roomFor } from "./helpers/body-room.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

const infoHash = "0123456789abcdef0123456789abcdef01234567";

test("magnet links for one torrent share a source key", async () => {
  const registry = createSourceRegistry(200, { bodyRoom: roomFor() });
  const first = `magnet:?xt=urn:btih:${infoHash}&dn=First+name&tr=udp%3A%2F%2Ftracker.one%3A80`;
  const second = `magnet:?xt=urn:btih:${infoHash}&dn=Different+name&tr=udp%3A%2F%2Ftracker.two%3A80`;

  const firstKey = await registry.upsert("magnet", first);
  const secondKey = await registry.upsert("magnet", second);

  assert.equal(firstKey, `torrent:${infoHash}`);
  assert.equal(secondKey, firstKey);
  assert.equal(registry.get(firstKey)?.source, second);
});

const FILM = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
const linkOf = (hash) => `magnet:?xt=urn:btih:${hash}`;

test("a file takes the place of a registered link", async () => {
  const registry = createSourceRegistry(200, { bodyRoom: roomFor() });
  const linkKey = await registry.upsert("magnet", linkOf(FILM.infoHash));
  assert.equal(await registry.upsert("torrent", FILM.source), linkKey);
  assert.equal(registry.get(linkKey).sourceType, "torrent");
  assert.equal(registry.get(linkKey).source, FILM.source);
});

test("a newer file takes the place of a registered file of the same infohash", async () => {
  const registry = createSourceRegistry(200, { bodyRoom: roomFor() });
  const fileKey = await registry.upsert("torrent", FILM.source);
  const announced = Buffer.concat([Buffer.from("d8:announce15:udp://t.invalid"), FILM.bytes.subarray(1)]).toString("base64");
  assert.equal(await registry.upsert("torrent", announced), fileKey);
  assert.equal(registry.get(fileKey).source, announced);
});

test("a link after a file gets the same source key, and the source is still the file", async () => {
  const registry = createSourceRegistry(200, { bodyRoom: roomFor() });
  const fileKey = await registry.upsert("torrent", FILM.source);
  assert.equal(await registry.upsert("magnet", linkOf(FILM.infoHash)), fileKey);
  assert.equal(registry.get(fileKey).sourceType, "torrent");
  assert.equal(registry.get(fileKey).source, FILM.source);
});

test("a link after a file renews the time of the file, so an older source leaves first", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
  const fileKey = await registry.upsert("torrent", FILM.source);
  t.mock.timers.tick(1);
  const otherKey = await registry.upsert("magnet", linkOf(infoHash));
  t.mock.timers.tick(1);
  await registry.upsert("magnet", linkOf(FILM.infoHash));
  t.mock.timers.tick(1);
  await registry.upsert("magnet", linkOf("f".repeat(40)));
  assert.equal(registry.get(otherKey), null);
  assert.equal(registry.get(fileKey)?.sourceType, "torrent");
});
