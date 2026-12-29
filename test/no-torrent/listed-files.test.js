/**
 * @file How many files a `.torrent` lists is counted before it is parsed, and room is asked for them; without room it
 * is refused and nothing is registered (torrent-tv/meta#588, OpenSpec change `body-by-free-memory`, spec
 * `request-body-room`, "The files a torrent lists are asked for before it is parsed").
 *
 * Every torrent is built bytes, read as data. The room is a stand-in, except where a check says that it is the real
 * rule; the page's channel is a fake. No torrent is made.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import parseTorrent from "parse-torrent";

import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { createSourceRegistry } from "../../store/source-registry.js";
import { logger } from "../../utils/logger.js";
import { deriveSourceKey } from "../../utils/torrent-source-key.js";
import { JUDGED_BYTES, MESSAGE_BYTES, roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";
import { until as untilWithin } from "./helpers/wait.js";

/** Loaded per check: the module under test. */
const countModule = () => import("../../utils/listed-files.js");

/** A backstop only. */
const BOUND = 20_000;
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });
const MiB = 1024 * 1024;

/** A torrent of `count` files of one byte. */
const torrentOf = (count, info = {}) => torrentFile({
  files: Array.from({ length: count }, (_, index) => fileEntry(`${index}.jpg`, 1)),
  pieceLength: 16_384, pieces: hashes(Math.ceil(count / 16_384)), info
});

// Bencoded text written piece by piece, for what an encoder never writes.

/** A bencoded string. */
const text = (value) => Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)]);
/** Parts joined; a text among them is written as it is. */
const join = (...parts) => Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
const dictionary = (...parts) => join("d", ...parts, "e");
const list = (...parts) => join("l", ...parts, "e");
const ENTRY = dictionary(text("length"), "i1e", text("path"), list(text("a.jpg")));
/** `count` entries of a list `files`. */
const entries = (count) => list(...Array.from({ length: count }, () => ENTRY));
/** What `info` has besides its files. */
const REST = join(text("name"), text("Film"), text("piece length"), "i64e", text("pieces"), text("h".repeat(20)));

// The count.

/** What a torrent is, its bytes, and how many files it lists; each of them can be parsed. */
const COUNTED = [
  ["two files", torrentOf(2).bytes, 2],
  ["one file in a list", torrentOf(1).bytes, 1],
  ["a film without a list", torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) }).bytes, 0],
  ["a name that holds the bytes of a list of files", torrentFile({
    files: [fileEntry(join(text("files"), entries(3)).toString("latin1"), 1)], pieceLength: 64, pieces: hashes(1)
  }).bytes, 1],
  ["piece hashes that hold the bytes of entries", dictionary(text("info"), dictionary(text("files"), entries(2),
    text("name"), text("Film"), text("piece length"), "i64e", text("pieces"), text(ENTRY.toString().repeat(20)))), 2],
  ["a list of files outside info", dictionary(text("files"), entries(3), text("info"),
    dictionary(text("files"), entries(2), REST)), 2],
  ["a list of files in an info inside info", dictionary(text("info"), dictionary(text("files"), entries(2),
    text("info"), dictionary(text("files"), entries(3)), REST)), 2],
  ["a list of files in an info of another dictionary", dictionary(text("azureus"), dictionary(text("info"),
    dictionary(text("files"), entries(3))), text("info"), dictionary(text("files"), entries(2), REST)), 2],
  ["a list of files in another dictionary beside info", dictionary(text("extra"), dictionary(text("files"), entries(3)),
    text("info"), dictionary(text("files"), entries(2), REST)), 2],
  ["a value that reads files", dictionary(text("info"), dictionary(text("comment"), text("files"), text("extra"),
    entries(3), text("files"), entries(2), REST)), 2],
  ["a file tree beside the files", dictionary(text("info"), dictionary(text("file tree"), dictionary(text("a.jpg"),
    dictionary(text(""), dictionary(text("length"), "i1e")), text("files"), entries(3)), text("files"), entries(2), REST)), 2],
  ["entries that hold lists and dictionaries of their own", dictionary(text("info"), dictionary(text("files"),
    list(dictionary(text("extra"), list(ENTRY, ENTRY), text("length"), "i1e", text("path"), list(text("a"), text("b"))), ENTRY),
    REST)), 2],
  ["bytes after its end", join(torrentOf(2).bytes, text("files"), entries(3)), 2],
  ["a length written with a zero before it", dictionary(text("info"), dictionary("05:files", entries(2), REST)), 2]
];

for (const [what, bytes, count] of COUNTED) {
  test(`a torrent with ${what} is counted as it is parsed: ${count}`, async () => {
    const { countListedFiles } = await countModule();
    assert.equal(countListedFiles(bytes), count);
    assert.equal((await parseTorrent(bytes)).info.files?.length ?? 0, count);
  });
}

test("a list in the place of an entry is counted, and a text or a number is not", async () => {
  const { countListedFiles } = await countModule();
  const mixed = dictionary(text("info"), dictionary(text("files"), list(ENTRY, list(ENTRY, ENTRY), text("a.jpg"), "i1e"), REST));
  assert.equal(countListedFiles(mixed), 2);
});

test("a list of files stated twice is counted twice, since both are built", async () => {
  const { countListedFiles } = await countModule();
  const twice = dictionary(text("info"), dictionary(text("files"), entries(3), text("files"), entries(2), REST));
  assert.equal(countListedFiles(twice), 5);
});

test("a torrent whose info is stated twice is counted with no fewer files than the parser finds",
  async () => {
    const { countListedFiles } = await countModule();
    const bytes = dictionary(text("info"), dictionary(text("length"), "i1e", REST),
      text("info"), dictionary(text("files"), entries(3), REST));
    assert.equal((await parseTorrent(bytes)).info.files.length, 3);
    assert.ok(countListedFiles(bytes) >= 3);
  });

for (const [what, bytes] of [
  ["its files", dictionary(text("info"), dictionary(text("__proto__"), dictionary(text("files"), entries(3)), REST))],
  ["its info", dictionary(text("__proto__"), dictionary(text("info"), dictionary(text("files"), entries(3), REST)))]
]) {
  test(`a torrent with ${what} under the key __proto__, where the parser finds them, is not counted but refused`, async () => {
      const { countListedFiles } = await countModule();
      assert.equal((await parseTorrent(bytes)).info.files.length, 3);
      assert.throws(() => countListedFiles(bytes), Error);
      const bodyRoom = roomFor();
      await assert.rejects(registryOver(bodyRoom).upsert("torrent", bytes.toString("base64")),
        /^Error: Could not read an infohash from this torrent: /);
      assert.deepEqual(bodyRoom.lists, []);
    });
}

const WHOLE = torrentOf(2).bytes;
for (const [what, bytes] of [
  ["no bytes", Buffer.alloc(0)],
  ["a torrent without its last byte", WHOLE.subarray(0, -1)],
  ["a torrent cut in the middle", WHOLE.subarray(0, WHOLE.length >> 1)],
  ["a length with a minus", dictionary(text("info"), dictionary("-5:files", entries(2), REST))],
  ["a length with a plus", dictionary(text("info"), dictionary("+5:files", entries(2), REST))],
  ["a length with a point", dictionary(text("info"), dictionary("5.0:files", entries(2), REST))],
  ["a length without digits", dictionary(text("info"), dictionary(":", "i1e", text("files"), entries(2), REST))],
  ["a length without its colon", dictionary(text("info"), dictionary("5;files", entries(2), REST))],
  ["a length past the end", dictionary(text("info"), "99999:files")],
  ["a text alone that is cut", Buffer.from("9:files")],
  ["a key without its value", dictionary(text("info"))],
  ["a number in the place of a key, in a dictionary inside info", dictionary(text("info"), dictionary(text("extra"),
    dictionary("i1e", "i2e"), text("files"), entries(2), REST))],
  ["an end that ends nothing", Buffer.from("e")],
  ["a number alone without its end", Buffer.from("i1")],
  ["a number without its end", Buffer.from("d4:infoi1")],
  ["text that is no bencode", Buffer.from("not a torrent")]
]) {
  test(`the count of ${what} throws`, async () => {
    const { countListedFiles } = await countModule();
    assert.throws(() => countListedFiles(bytes), Error);
  });
}

test("a million lists one in another end in an error of the text, not of the stack", { timeout: BOUND },
  async () => {
    const { countListedFiles } = await countModule();
    assert.throws(() => countListedFiles(Buffer.alloc(1_000_000, "l")), (error) => !(error instanceof RangeError));
  });

// The registry.

/** A registry over a room, and what it was asked for lists of files. */
function registryOver(bodyRoom) {
  return createSourceRegistry(200, { bodyRoom });
}

for (const count of [2, 5_686]) {
  test(`registering a torrent of ${count} files asks room for them once, and gives it back at the end`,
    { timeout: BOUND }, async () => {
      const { source, infoHash } = torrentOf(count);
      const bodyRoom = roomFor({ lists: 1 });
      const registry = registryOver(bodyRoom);
      const registered = registry.upsert("torrent", source);
      for (let turn = 0; turn < 1_000 && bodyRoom.lists.length === 0; turn += 1) await null;
      assert.deepEqual(bodyRoom.lists, [{ files: count, sourceBytes: source.length }]);
      assert.equal(bodyRoom.held(), 1, "while the torrent is parsed");
      assert.equal(await registered, `torrent:${infoHash}`);
      assert.deepEqual([bodyRoom.held(), bodyRoom.givenBack(), bodyRoom.lists.length], [0, 1, 1]);
    });
}

test("a film without a list of files is registered by the real rule with nothing free, or all of it promised", async () => {
    const { BodyRoom } = await import("../../services/transport/body-room.js");
    const film = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info: { comment: "x".repeat(200_000) } });
    assert.ok(film.source.length > MESSAGE_BYTES);
    // The need of the shortest judged body.
    for (const free of [0, 39_550_403]) {
      let readings = 0;
      const lines = [];
      const bodyRoom = new BodyRoom({
        freeBytes: () => { readings += 1; return free; },
        logger: recordingLogger((line) => { lines.push(line); })
      });
      assert.equal(bodyRoom.take(JUDGED_BYTES, "a body") !== null, free > 0);
      const before = [readings, lines.length];
      assert.equal(await registryOver(bodyRoom).upsert("torrent", film.source), `torrent:${film.infoHash}`);
      assert.deepEqual([readings, lines.length], before);
    }
  });

test("a torrent without room for its files is refused before it is parsed, and is not registered",
  async () => {
    const { source, infoHash } = torrentOf(2);
    const bodyRoom = roomFor({ lists: 0 });
    const registry = registryOver(bodyRoom);
    await assert.rejects(registry.upsert("torrent", source), { code: "NO_MEMORY" });
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    const unparsable = dictionary(text("info"), dictionary(text("files"), entries(2))).toString("base64");
    await assert.rejects(registry.upsert("torrent", unparsable), { code: "NO_MEMORY" });
    assert.equal(bodyRoom.givenBack(), 0);
  });

test("a torrent that is counted and cannot be parsed gives its room back", async () => {
  const bodyRoom = roomFor({ lists: 1 });
  const registry = registryOver(bodyRoom);
  const unparsable = dictionary(text("info"), dictionary(text("files"), entries(2))).toString("base64");
  const disagrees = torrentFile({ files: [fileEntry("a", 1), fileEntry("b", 1)], pieceLength: 64, pieces: hashes(3) });
  await assert.rejects(registry.upsert("torrent", unparsable), /^Error: Could not read an infohash from this torrent: /);
  await assert.rejects(registry.upsert("torrent", disagrees.source), /^Error: The torrent states /);
  assert.deepEqual([bodyRoom.lists.length, bodyRoom.held(), bodyRoom.givenBack()], [2, 0, 2]);
});

test("a torrent that cannot be counted is answered as one that cannot be parsed, and asks no room",
  async () => {
    const { countListedFiles } = await countModule();
    const bodyRoom = roomFor({ lists: 0 });
    const bytes = WHOLE.subarray(0, -1);
    let reason;
    try { countListedFiles(bytes); } catch ({ message }) { reason = message; }
    await assert.rejects(registryOver(bodyRoom).upsert("torrent", bytes.toString("base64")),
      { message: `Could not read an infohash from this torrent: ${reason}` });
    assert.deepEqual(bodyRoom.lists, []);
  });

test("a magnet, and a source that is registered already, ask no room", async () => {
  const { source, infoHash } = torrentOf(2);
  const bodyRoom = roomFor({ lists: 0 });
  assert.equal(await registryOver(bodyRoom).upsert("magnet", `magnet:?xt=urn:btih:${infoHash}`), `torrent:${infoHash}`);
  assert.equal(await deriveSourceKey("torrent", source), `torrent:${infoHash}`);
  assert.deepEqual(bodyRoom.lists, []);
});

// The route.

/** The route over a registry of its own; `lines` is what is logged. */
function startRoute(t, bodyRoom) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(line); });
  const registry = registryOver(bodyRoom);
  const app = Fastify({ forceCloseConnections: true });
  t.after(() => app.close());
  app.post("/api/sources", (req, reply) => handleApiSourcesPost(req, reply, { sourceRegistry: registry }));
  return { app, registry, lines };
}

const REFUSED = ["no-capacity", "memory", null];

test("a torrent without room for its files is answered 409 with the outcome and the reason, and no line of the route", async (t) => {
    const { source, infoHash } = torrentOf(2);
    const { app, registry, lines } = startRoute(t, roomFor({ lists: 0 }));
    const answer = await app.inject({ method: "POST", url: "/api/sources", payload: { sourceType: "torrent", source } });
    const { outcome, reason, figures } = answer.json();
    assert.deepEqual([answer.statusCode, outcome, reason, figures], [409, ...REFUSED]);
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    assert.deepEqual(lines, []);
  });

test("the same answer reaches the page over a data channel", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ lists: 0 });
  const { app } = startRoute(t, bodyRoom);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const texts = [], frames = [];
  const channel = {
    getLabel: () => "proxy", onMessage(callback) { this.message = callback; }, onClosed(callback) { this.closed = callback; },
    onError() {}, bufferedAmount: () => 0,
    sendMessage: (message) => { texts.push(JSON.parse(message)); },
    sendMessageBinary: (frame) => { frames.push(Buffer.from(frame)); }
  };
  createDataChannelHandler({
    proxyPort: app.server.address().port, proxyId: "p1", logger: recordingLogger(), bodyRoom,
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 })
  }).handleChannel("abcdefgh-session", channel);
  t.after(() => channel.closed());
  const body = Buffer.from(JSON.stringify({ sourceType: "torrent", source: torrentOf(2).source }));
  const request = eventOf("http.request", `/viewers/${randomUUID()}`, {
    method: "POST", path: "/api/sources", query: "", headers: { "content-type": "application/json" }, bodyBytes: body.length
  });
  channel.message(JSON.stringify(request));
  channel.message(frameOf(request.id, body, 1));
  await until(() => frames.some((frame) => (frame[0] & 1) === 1), "the last frame of the answer");
  const answer = JSON.parse(Buffer.concat(frames.map((frame) => frame.subarray(2 + frame[1]))).toString("utf8"));
  assert.deepEqual(texts.filter(({ causationid }) => causationid === request.id).map(({ data }) => data.status), [409]);
  assert.deepEqual([answer.outcome, answer.reason, answer.figures], REFUSED);
});

test("by the real rule 10786 files in a body of 713856 bytes are refused with 465 MiB free and taken with 466",
  { timeout: BOUND }, async (t) => {
    const BODY_BYTES = 713_856;
    const { BodyRoom } = await import("../../services/transport/body-room.js");
    const { installDirectBodyRoom } = await import("../../services/server/direct-body-room.js");
    // A field of `info` fills the torrent up to the size, and spaces after the JSON the last bytes.
    const bodyOf = (comment) => {
      const made = torrentOf(10_786, { comment });
      return { infoHash: made.infoHash, json: JSON.stringify({ sourceType: "torrent", source: made.source }) };
    };
    const filled = Math.floor((BODY_BYTES - bodyOf("").json.length - 16) / 4) * 3;
    const { infoHash, json } = bodyOf("x".repeat(filled));
    let free = 465 * MiB;
    const bodyRoom = new BodyRoom({ freeBytes: () => free, logger: recordingLogger() });
    const { app, registry } = startRoute(t, bodyRoom);
    installDirectBodyRoom(app, { bodyRoom });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const post = () => fetch(`http://127.0.0.1:${app.server.address().port}/api/sources`, {
      method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: json.padEnd(BODY_BYTES)
    });
    const refused = await post();
    const { outcome, reason, figures } = await refused.json();
    assert.deepEqual([refused.status, outcome, reason, figures], [409, ...REFUSED]);
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    free = 466 * MiB;
    const taken = await post();
    assert.deepEqual([taken.status, (await taken.json()).sourceKey], [200, `torrent:${infoHash}`]);
  });
