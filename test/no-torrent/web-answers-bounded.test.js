/**
 * @file Of the answer of a web server that a link or a torrent file names no more is read than there is room for
 * (torrent-tv/meta#588, OpenSpec change `web-addresses`): a description while the free memory holds it, a piece up to the
 * bytes asked for. Servers listen on 127.0.0.1 (`helpers/web-torrent.js`); no torrent client is made.
 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { gzipSync } from "node:zlib";
import parseTorrent from "parse-torrent";

import { readStated } from "../../utils/bencoded-values.js";
import { bodyNeed, statedNeed } from "../../utils/body-need.js";
import { answered } from "./helpers/limited-child.js";
import { startLoopbackServer } from "./helpers/loopback-server.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";
import { exportsOf, GIB, INNER, PUBLIC, webTorrent } from "./helpers/web-torrent.js";

const AC29 = { timeout: 20_000 };
const { DescriptionRoom } = await exportsOf("services/torrent/worker/description-room.js");

const MIB = 1024 ** 2;
const PIECE = 16_384;
/** `MAX_DC_MESSAGE_BYTES`: a body that is taken whatever the free memory is. */
const MESSAGE = 262_144;
const FILM = torrentFile({ length: 3 * PIECE, pieceLength: PIECE, pieces: hashes(3) });
/** Descriptions of about 300 KB and 1.2 MB. */
const LONG = torrentFile({ length: 15_000 * PIECE, pieceLength: PIECE, pieces: hashes(15_000) });
const LONGER = torrentFile({ length: 60_000 * PIECE, pieceLength: PIECE, pieces: hashes(60_000) });
/** The body of a server that does not stop where it should. */
const ENDLESS = 64 * MIB;
/** Chosen: above what the socket and the streams between it and the reader hold, far below `ENDLESS`. */
const IN_BUFFERS = 4 * MIB;

async function server(t, respond) {
  const started = await startLoopbackServer(respond);
  t.after(() => started.close());
  return started;
}

const names = { "seed.test": [[PUBLIC]] };
const say = (bytes) => (_request, res) => res.end(bytes);
/** A long body in chunks, without a stated length. */
const flood = (_request, res) => {
  const chunk = Buffer.alloc(64 * 1024, "d");
  let sent = 0;
  const send = () => {
    while (sent < ENDLESS) {
      if (res.destroyed) return;
      sent += chunk.length;
      if (!res.write(chunk)) { res.once("drain", send); return; }
    }
    res.end();
  };
  send();
};

async function described(t, respond, { film = FILM, ...options } = {}) {
  const { port } = await server(t, respond);
  const web = webTorrent(t, { names, facts: { xs: `http://seed.test:${port}/film.torrent?key=secret`, infoHash: film.infoHash }, ...options });
  return { web, came: await web.describe() };
}

// A description.

for (const [kind, respond] of [
  ["without a stated length", flood],
  ["with a stated length", say(Buffer.alloc(ENDLESS, "d"))]
]) {
  test(`a description ${kind} is read no further than the free memory holds, and the torrent goes on waiting`, AC29, async (t) => {
    const { web, came } = await described(t, respond, { freeBytes: () => bodyNeed(MIB) });
    assert.equal(came, "dropped");
    assert.ok(web.bytesRead() < MIB + IN_BUFFERS, `${web.bytesRead()} bytes read`);
    assert.deepEqual([web.torrent.metadata, web.torrent.destroyed, web.left.length], [null, false, 1]);
    assert.ok(!JSON.stringify(web.left).includes("secret"));
    assert.match(web.left[0].reason, /^needs \d+ MiB of memory, \d+ MiB free$/);
  });
}

test("a compressed description is counted as the bytes it becomes", AC29, async (t) => {
  const packed = gzipSync(Buffer.alloc(ENDLESS, "d"));
  let asked = 0;
  const { web, came } = await described(t, (_request, res) => res.writeHead(200, { "content-encoding": "gzip" }).end(packed),
    { freeBytes: () => { asked += 1; return bodyNeed(MIB); } });
  assert.equal(came, "dropped");
  // One question for each message's length that came: a body of 64 MiB would take 256.
  assert.ok(asked >= 1 && asked <= 2 + MIB / MESSAGE, `${asked} questions`);
  assert.deepEqual([web.torrent.metadata, web.torrent.destroyed], [null, false]);
});

test("memory that ends while a description comes ends its reading", AC29, async (t) => {
  let questions = 0;
  const { web, came } = await described(t, flood, { freeBytes: () => { questions += 1; return questions < 3 ? 64 * GIB : 0; } });
  assert.equal(came, "dropped");
  assert.ok(web.bytesRead() < 4 * MESSAGE + IN_BUFFERS, `${web.bytesRead()} bytes read`);
});

// One buffer that grows: while it is moved to one of twice its length, both are here.
const BUFFERS = 3;
/** Chosen: the memory allowed besides the buffers. */
const BESIDES = MIB;
for (const [kind, count, part, options] of [
  ["one byte at a time", 10_000, 1, {}],
  ["in parts of ordinary length", 200_000, 1_400, {}]
]) {
  test(`the memory of a description that comes ${kind} is in proportion to its bytes`, options, () => {
    const { came, taken, length } = answered("description-parts-child.js", count, part);
    assert.equal(came, "taken");
    assert.ok(taken < BUFFERS * length + BESIDES, `${taken} bytes taken for ${length}`);
  });
}

// The bytes of all buffers made for one description, over its own. Each is at least twice the one before, and none is
// longer than twice what has come.
for (const [kind, part, most] of [
  // The last has at most twice the bytes, all before it as many again.
  ["in many parts", 1_400, 4],
  // The second part, of 80 bytes, moves the first to a buffer of twice its length.
  ["in two parts", 4_000_000, 3]
]) {
  test(`the buffers made for a description that comes ${kind} are in proportion to its bytes`, () => {
    const { came, made, length } = answered("description-parts-child.js", 200_000, part);
    assert.equal(came, "taken");
    assert.ok(made >= length && made < most * length + BESIDES, `${made} bytes of buffers made for ${length}`);
  });
}

test("a description is judged by its own bytes, not by those of the buffer it came in", async (t) => {
  // Its name, once for each file, needs memory besides the body, and with it no more than a body that is always taken. The buffer is of
  // 262 144 bytes, which with the name would need more.
  const files = Array.from({ length: 10 }, (_, index) => fileEntry(`${index}`, 660 * PIECE));
  const film = torrentFile({ files, pieceLength: PIECE, pieces: hashes(6_600), info: { name: "n".repeat(700) } });
  assert.ok(film.bytes.length > MESSAGE / 2 && statedNeed(readStated(film.bytes), MESSAGE));
  assert.equal(statedNeed(readStated(film.bytes), film.bytes.length), null);
  async function* bytes() {
    for (const byte of film.bytes) yield Uint8Array.of(byte);
  }
  const web = webTorrent(t, {
    fetch: async () => ({ status: 200, body: bytes() }), freeBytes: () => 0,
    facts: { infoHash: film.infoHash, xs: "http://seed.test/film.torrent" }
  });
  assert.equal(await web.describe(), "taken");
});

for (const part of [1, 7, FILM.bytes.length - 1, FILM.bytes.length, MIB]) {
  test(`the parser is given the bytes of a description as they came, in parts of ${part}`, AC29, async (t) => {
    async function* parts() {
      yield new Uint8Array(0);
      for (let at = 0; at < FILM.bytes.length; at += part) {
        yield new Uint8Array(FILM.bytes.subarray(at, at + part));
        yield new Uint8Array(0);
      }
    }
    const web = webTorrent(t, {
      fetch: async () => ({ status: 200, body: parts() }), facts: { infoHash: FILM.infoHash, xs: "http://seed.test/film.torrent" }
    });
    assert.equal(await web.describe(), "taken");
    const { infoBuffer, ...parsed } = web.torrent.metadata;
    const { infoBuffer: expected, ...rest } = await parseTorrent(FILM.bytes);
    assert.deepEqual(Buffer.from(infoBuffer), Buffer.from(expected));
    assert.deepEqual(parsed, rest);
  });
}

test("one description is taken with room for it and left without", AC29, async (t) => {
  const taken = await described(t, say(LONGER.bytes), { film: LONGER, freeBytes: () => 2 * bodyNeed(LONGER.bytes.length) });
  const left = await described(t, say(LONGER.bytes), { film: LONGER, freeBytes: () => bodyNeed(LONGER.bytes.length) / 2 });
  assert.deepEqual([taken.came, left.came], ["taken", "dropped"]);
  assert.equal(taken.web.torrent.metadata.infoHash, LONGER.infoHash);
});

test("a description no longer than one message is taken with no memory free", AC29, async (t) => {
  let questions = 0;
  const { web, came } = await described(t, say(FILM.bytes), { freeBytes: () => { questions += 1; return 0; } });
  assert.deepEqual([came, questions, web.left, web.asked()], ["taken", 0, [], [PUBLIC]]);
});

test("the bodies of several addresses are counted together", { ...AC29, timeout: 5_000 }, async (t) => {
  // Each alone is taken without a question; none of them ends.
  const { port } = await server(t, (_request, res) => { res.write(Buffer.alloc(MESSAGE - 1, "d")); });
  let questions = 0;
  const web = webTorrent(t, {
    names, freeBytes: () => { questions += 1; return 0; },
    facts: { infoHash: FILM.infoHash, xs: Array.from({ length: 4 }, (_, index) => `http://seed.test:${port}/${index}`) }
  });
  assert.equal(await web.describe(), "dropped");
  assert.ok(questions > 0);
});

/** 6000 files in a description shorter than one message. */
const MANY = torrentFile({
  files: Array.from({ length: 6_000 }, (_, index) => fileEntry(index.toString(36), 1)), pieceLength: PIECE, pieces: hashes(1)
});

test("what a description states is judged before it is parsed, as of a torrent file", AC29, async (t) => {
  assert.ok(MANY.bytes.length < MESSAGE);
  const cases = { room: {}, "no memory": { freeBytes: () => 100 * MIB }, "no heap": { heapBytes: () => MIB } };
  const came = {};
  for (const [name, options] of Object.entries(cases)) {
    came[name] = (await described(t, say(MANY.bytes), { film: MANY, ...options })).came;
  }
  assert.deepEqual(came, { room: "taken", "no memory": "dropped", "no heap": "dropped" });
});

const UP = torrentFile({
  files: [{ length: 1, path: ["..", "Film"] }], pieceLength: PIECE, pieces: hashes(1)
});
const OTHER = torrentFile({ length: PIECE, pieceLength: PIECE, pieces: hashes(1) });
for (const [kind, film, respond, reason] of [
  ["of another torrent", FILM, say(OTHER.bytes), `the description of another torrent, ${OTHER.infoHash}`],
  ["that is no torrent file", FILM, say(Buffer.from("<html></html>")), /./],
  ["that is a dictionary of something else", FILM, say(Buffer.from("d1:ai1ee")), "not a torrent file"],
  ["that is cut", FILM, say(FILM.bytes.subarray(0, -10)), /./],
  ["that is only the infohash", FILM, say(Buffer.from(FILM.infoHash, "hex")), /./],
  ["with a path that leads up", UP, say(UP.bytes), /./],
  ["with another status than 200", FILM, (_request, res) => res.writeHead(404).end(FILM.bytes), "status 404"],
  ["that is stated to be a part", FILM, (_request, res) => res.writeHead(206).end(FILM.bytes), "status 206"],
  ["that leads to itself", FILM, (_request, res) => res.writeHead(302, { location: "/again?key=secret" }).end(), "redirect count exceeded"]
]) {
  test(`an answer ${kind} is left with one report, and the torrent goes on waiting`, AC29, async (t) => {
    const { web, came } = await described(t, respond, { film });
    assert.equal(came, "dropped");
    assert.deepEqual([web.torrent.metadata, web.torrent.destroyed, web.left.length], [null, false, 1]);
    assert.ok(!JSON.stringify(web.left).includes("secret"));
    if (reason instanceof RegExp) assert.match(web.left[0].reason, reason);
    else assert.equal(web.left[0].reason, reason);
  });
}

/** Tells when a description has given back its room, which is the last thing done with it. */
function roomGivenBack(t) {
  const given = Promise.withResolvers();
  const { open } = DescriptionRoom.prototype;
  t.mock.method(DescriptionRoom.prototype, "open", function () {
    const body = open.call(this);
    const { end } = body;
    body.end = () => { end(); given.resolve(); };
    return body;
  });
  return given.promise;
}

test("a description that was not used gives back its room", { timeout: 5_000 }, async (t) => {
  const given = roomGivenBack(t);
  await described(t, say(OTHER.bytes));
  await given;
});

test("nothing is told of a wrong description when a peer gave the right one while it was read", { timeout: 5_000 }, async (t) => {
  const given = roomGivenBack(t);
  const parsed = await parseTorrent(FILM.bytes);
  let torrent = null;
  const { port } = await server(t, say(MANY.bytes));
  const web = webTorrent(t, {
    names, facts: { infoHash: FILM.infoHash, xs: `http://seed.test:${port}/` },
    // Asked once the whole answer is here, before it is parsed.
    freeBytes: () => { torrent._onMetadata(parsed); return 64 * GIB; }
  });
  ({ torrent } = web);
  assert.equal(await web.describe(), "taken");
  await given;
  assert.deepEqual(web.left, []);
  assert.equal(torrent.metadata, parsed);
});

/** Its values and its bytes each need less than a body of one message, and together more. */
const BOTH = torrentFile({
  files: Array.from({ length: 1_120 }, (_, index) => fileEntry(index.toString(36), 1)), pieceLength: PIECE, pieces: hashes(1),
  info: { extra: Buffer.alloc(100_000) }
});

test("what a description states is judged with the need of its own length", AC29, async (t) => {
  const { need } = statedNeed(readStated(BOTH.bytes), BOTH.bytes.length);
  assert.ok(need < bodyNeed(MESSAGE) && BOTH.bytes.length < MESSAGE);
  assert.equal((await described(t, say(BOTH.bytes), { film: BOTH, freeBytes: () => 0 })).came, "dropped");
});

test("one of several addresses is enough, whatever the others do", AC29, async (t) => {
  const silent = await server(t, () => {});
  const missing = await server(t, (_request, res) => res.writeHead(404).end());
  const right = await server(t, say(FILM.bytes));
  const web = webTorrent(t, {
    names, facts: { infoHash: FILM.infoHash, xs: [silent, missing, right].map(({ port }) => `http://seed.test:${port}/film.torrent`) }
  });
  const taken = new Promise((resolve) => web.torrent.once("metadata", resolve));
  web.describe();
  assert.equal((await taken).infoHash, FILM.infoHash);
  assert.deepEqual(web.asked(), [PUBLIC]);
});

test("a description from a peer ends the request of a web address, and nothing is told of it", AC29, async (t) => {
  const asked = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const { port } = await server(t, (_request, res) => { res.on("close", closed.resolve); res.write("d"); asked.resolve(); });
  const web = webTorrent(t, { names, facts: { infoHash: FILM.infoHash, xs: `http://seed.test:${port}/film.torrent` } });
  web.describe();
  await asked.promise;
  web.torrent._onMetadata(FILM.bytes);
  await closed.promise;
  assert.deepEqual([web.left, web.asked()], [[], [PUBLIC]]);
});

// The connection of an answer that is not read to its end.

/** Answers with `status` and the first bytes of a body that never ends; `closed` resolves with the connection. */
function unended(status, headers = {}, bytes = Buffer.from("d")) {
  const { promise: closed, resolve } = Promise.withResolvers();
  return { closed, respond: (_request, res) => { res.on("close", resolve); res.writeHead(status, headers).write(bytes); } };
}

for (const [kind, second, came] of [
  ["that led to the description", say(FILM.bytes), "taken"],
  ["that led to an address that is not public", null, "refused"]
]) {
  test(`the connection of a redirect ${kind} is closed, though its body does not end`, { timeout: 5_000 }, async (t) => {
    const { port } = await server(t, second ?? say(FILM.bytes));
    const first = unended(302, { location: `http://${second ? "seed" : "inner"}.test:${port}/film.torrent` });
    const outer = await server(t, first.respond);
    const web = webTorrent(t, {
      names: { ...names, "inner.test": [[INNER]] }, facts: { infoHash: FILM.infoHash, xs: `http://seed.test:${outer.port}/` }
    });
    assert.equal(await web.describe(), came);
    await first.closed;
  });
}

for (const [kind, answer, options] of [
  ["of a status that is not used", unended(404), {}],
  ["that ran out of room", unended(200, {}, Buffer.alloc(MESSAGE + 1)), { freeBytes: () => 0 }]
]) {
  test(`the connection of a description ${kind} is closed, though its body does not end`, { timeout: 5_000 }, async (t) => {
    assert.equal((await described(t, answer.respond, options)).came, "dropped");
    await answer.closed;
  });
}

for (const [kind, answer] of [
  ["of a status that is no success", unended(503)],
  ["that is longer than asked for", unended(206, {}, Buffer.alloc(PIECE + 1))]
]) {
  test(`the connection of an answer for a piece ${kind} is closed, though its body does not end`, { timeout: 5_000 }, async (t) => {
    const { ask } = await seeded(t, answer.respond);
    assert.ok((await ask(0, 0, PIECE)).error instanceof Error);
    await answer.closed;
  });
}

test("the connection of a redirect that led to a piece is closed, though its body does not end", { timeout: 5_000 }, async (t) => {
  const { port } = await server(t, (_request, res) => res.writeHead(206).end(Buffer.alloc(PIECE)));
  const first = unended(307, { location: `http://seed.test:${port}/film` });
  const { ask } = await seeded(t, first.respond);
  assert.equal((await ask(0, 0, PIECE)).data.length, PIECE);
  await first.closed;
});

// The room several descriptions share.

test("a description that was left for want of room lets the others bring no more without a question", () => {
  const room = new DescriptionRoom({ freeBytes: () => 0, heapBytes: () => GIB });
  const others = room.open();
  assert.equal(others.add(MESSAGE), true);
  const left = room.open();
  assert.equal(left.add(1), false);
  left.end();
  assert.equal(others.add(MESSAGE - 1), false);
});

test("what a description that has ended took is free for the next", AC29, () => {
  assert.equal(typeof DescriptionRoom, "function", "descriptions share one room");
  const room = new DescriptionRoom({ freeBytes: () => bodyNeed(MIB), heapBytes: () => GIB });
  const first = room.open();
  const second = room.open();
  assert.equal(first.add(700_000), true);
  assert.equal(second.add(700_000), false);
  second.end();
  first.end();
  // An end told twice gives nothing back twice.
  first.end();
  const third = room.open();
  assert.equal(third.add(700_000), true);
  assert.equal(room.open().add(700_000), false);
});

test("the edge of the room is the need of a body of a torrent file", AC29, () => {
  assert.equal(typeof DescriptionRoom, "function", "descriptions share one room");
  const need = bodyNeed(LONG.bytes.length);
  const holds = (free, bytes) => new DescriptionRoom({ freeBytes: () => free, heapBytes: () => GIB }).open().add(bytes);
  assert.deepEqual([holds(need, LONG.bytes.length), holds(need - 1, LONG.bytes.length)], [true, false]);
  assert.deepEqual([holds(0, MESSAGE), holds(0, MESSAGE + 1)], [true, false]);
});

test("the room asks again when as many bytes as one message have come since it asked", AC29, () => {
  let questions = 0;
  const body = new DescriptionRoom({ freeBytes: () => { questions += 1; return 64 * GIB; }, heapBytes: () => GIB }).open();
  const asked = [MESSAGE + 1, MESSAGE - 1, 1, MESSAGE - 1, 1].map((bytes) => { body.add(bytes); return questions; });
  assert.deepEqual(asked, [1, 1, 2, 2, 3]);
});

test("the end of a description brings no question for the next bytes of another", AC29, () => {
  let questions = 0;
  const room = new DescriptionRoom({ freeBytes: () => { questions += 1; return 64 * GIB; }, heapBytes: () => GIB });
  const first = room.open();
  const second = room.open();
  first.add(MESSAGE + 1);
  second.add(MESSAGE);
  second.end();
  first.add(1);
  assert.equal(questions, 2);
});

test("the edge of the room for what a description states is its need, of the memory and of the heap", AC29, () => {
  const stated = { values: 30_000, nameBytes: 0 };
  const { need, heapNeed } = statedNeed(stated, MESSAGE);
  const judged = (free, heap) => {
    const body = new DescriptionRoom({ freeBytes: () => free, heapBytes: () => heap }).open();
    return [body.holds(stated, MESSAGE), body.shortage];
  };
  const mib = (bytes) => Math.ceil(bytes / MIB);
  assert.deepEqual(judged(need, heapNeed), [true, ""]);
  assert.deepEqual(judged(need - 1, heapNeed), [false, `needs ${mib(need)} MiB of memory, ${mib(need) - 1} MiB free`]);
  assert.deepEqual(judged(need, heapNeed - 1), [false, `needs ${mib(heapNeed)} MiB of heap, ${mib(heapNeed) - 1} MiB free`]);
});

// A piece from a web seed.

/** Bytes that tell their place. */
const FILE = Buffer.from(Array.from({ length: 3 * PIECE }, (_, index) => (index * 31 + (index >> 8)) % 256));
const ONE_FILE = { infoHash: FILM.infoHash, pieces: Array(3), pieceLength: PIECE, files: [{ offset: 0, length: FILE.length, path: "Film" }] };
const range = ({ headers }) => /^bytes=(\d+)-(\d+)$/.exec(headers.range).slice(1).map(Number);

async function seeded(t, respond, facts = ONE_FILE) {
  const started = await server(t, respond);
  const web = webTorrent(t, { names, facts });
  return { web, requests: started.requests, ask: web.seed(`http://seed.test:${started.port}/film`) };
}

for (const [kind, respond] of [
  ["without a stated length", flood],
  ["with a stated length", say(Buffer.alloc(ENDLESS))],
  ["compressed", (_request, res) => res.writeHead(206, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(ENDLESS)))]
]) {
  test(`the answer for a piece is read no further than the bytes asked for: ${kind}`, AC29, async (t) => {
    const { web, ask } = await seeded(t, respond);
    const { error, data } = await ask(0, 0, PIECE);
    assert.ok(error instanceof Error);
    assert.equal(data, undefined);
    assert.ok(web.bytesRead() < IN_BUFFERS, `${web.bytesRead()} bytes read`);
  });
}

test("an answer of the length asked for is the piece, and one of any other length an error", AC29, async (t) => {
  let more = 0;
  const { ask } = await seeded(t, (request, res) => {
    const [start, end] = range(request);
    res.writeHead(206).end(Buffer.concat([FILE, FILE]).subarray(start, end + 1 + more));
  });
  const came = {};
  for (more of [-1, 0, 1]) {
    const { error, data } = await ask(1, 100, 1_000);
    came[more] = error ? "error" : data.length;
  }
  assert.deepEqual(came, { "-1": "error", 0: 1_000, 1: "error" });
});

test("a server that ignores the range gives no piece, and all of a torrent of one piece", AC29, async (t) => {
  const { ask } = await seeded(t, say(FILE));
  const { error } = await ask(0, 0, PIECE);
  assert.ok(error instanceof Error);
  const whole = await seeded(t, say(FILE), { ...ONE_FILE, pieces: Array(1), pieceLength: FILE.length });
  const { data } = await whole.ask(0, 0, FILE.length);
  assert.deepEqual(Buffer.from(data), FILE);
});

test("a piece over several files is put together of the parts of each", AC29, async (t) => {
  const lengths = [10_000, 0, 5_000, 34_152];
  const files = lengths.map((length, index) => ({
    path: `Films/${index}.mkv`, length, offset: lengths.slice(0, index).reduce((sum, each) => sum + each, 0)
  }));
  const contents = new Map(files.map((file) => [`/film/${file.path}`, FILE.subarray(file.offset, file.offset + file.length)]));
  const { web, ask, requests } = await seeded(t, (request, res) => {
    const file = contents.get(request.url);
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range);
    // RFC 9110, 14.2: a range that is not valid, as of an empty file, is ignored.
    if (match) res.writeHead(206).end(file.subarray(Number(match[1]), Number(match[2]) + 1));
    else res.end(file);
  }, { ...ONE_FILE, files });
  const { error, data } = await ask(0, 100, PIECE - 100);
  assert.equal(error ?? null, null);
  assert.deepEqual(Buffer.from(data), FILE.subarray(100, PIECE));
  assert.ok(requests.length >= 3);
  assert.deepEqual(web.asked(), [PUBLIC]);
});

// The files a range lies in.

const TWO_FILES = {
  ...ONE_FILE, path: "/store/", files: [{ path: "/store/a", offset: 0, length: 100 }, { path: "/store/b", offset: 100, length: 49_052 }]
};
for (const [kind, offset, length, asked] of [
  ["the last byte of the first file", 99, 1, ["/film/a bytes=99-99"]],
  ["the first byte of the second file", 100, 1, ["/film/b bytes=0-0"]],
  ["one byte of each", 99, 2, ["/film/a bytes=99-99", "/film/b bytes=0-0"]]
]) {
  for (const address of ["/film", "/film/"]) {
    test(`${kind} is asked of the files that hold it alone, of a web seed ${address}`, AC29, async (t) => {
      const { port, requests } = await server(t, (request, res) => {
        const [start, end] = range(request);
        res.writeHead(206).end(Buffer.alloc(end - start + 1, 7));
      });
      const { error, data } = await webTorrent(t, { names, facts: TWO_FILES }).seed(`http://seed.test:${port}${address}`)(0, offset, length);
      assert.deepEqual([error ?? null, data.length], [null, length]);
      assert.deepEqual(requests.map(({ url, headers }) => `${url} ${headers.range}`).toSorted(), asked);
    });
  }
}

test("a range that no file holds is an error, and nothing is asked", AC29, async (t) => {
  const { ask, requests } = await seeded(t, say(FILE), TWO_FILES);
  assert.ok((await ask(3, 0, PIECE)).error instanceof Error);
  assert.equal(requests.length, 0);
});

test("a file of no bytes may be answered without a body", AC29, async (t) => {
  const files = [{ path: "a", offset: 0, length: 100 }, { path: "none", offset: 100, length: 0 }, { path: "b", offset: 100, length: 49_052 }];
  const { ask } = await seeded(t, (request, res) => {
    if (request.url.endsWith("none")) res.writeHead(204).end();
    else res.writeHead(206).end(Buffer.alloc(100, 7));
  }, { ...ONE_FILE, files });
  const { error, data } = await ask(0, 0, 200);
  assert.deepEqual([error ?? null, data.length], [null, 200]);
});

test("a web seed that is a connection already is left as it is", AC29, (t) => {
  const web = webTorrent(t, { facts: ONE_FILE });
  const httpRequest = () => {};
  const connection = { connId: "own", httpRequest, destroy: () => {} };
  web.torrent.addWebSeed(connection);
  assert.deepEqual([web.torrent._peers.get("own").conn === connection, connection.httpRequest === httpRequest, web.left], [true, true, []]);
});

test("a part of one file that is too long is not made good by a short one", AC29, async (t) => {
  const files = [{ path: "a", offset: 0, length: 8_192 }, { path: "b", offset: 8_192, length: 40_960 }];
  const { ask } = await seeded(t, (request, res) => res.writeHead(206).end(Buffer.alloc(8_192 + (request.url.endsWith("a") ? 1 : -1))),
    { ...ONE_FILE, files });
  assert.ok((await ask(0, 0, PIECE)).error instanceof Error);
});

test("a status that is no success is an error", AC29, async (t) => {
  const { web, ask } = await seeded(t, (_request, res) => res.writeHead(503).end(Buffer.alloc(PIECE)));
  assert.ok((await ask(0, 0, PIECE)).error instanceof Error);
  assert.deepEqual(web.asked(), [PUBLIC]);
});

test("both requests carry the headers of the library", AC29, async (t) => {
  const name = `WebTorrent/${createRequire(import.meta.url)("webtorrent/package.json").version} (https://webtorrent.io)`;
  const description = await server(t, say(FILM.bytes));
  await webTorrent(t, { names, facts: { infoHash: FILM.infoHash, xs: `http://seed.test:${description.port}/` } }).describe();
  const { ask, requests } = await seeded(t, say(FILE));
  await ask(1, 100, 1_000);
  assert.equal(description.requests[0].headers["user-agent"], name);
  const { "user-agent": agent, "cache-control": cache, pragma, range: asked } = requests[0].headers;
  assert.deepEqual([agent, cache, pragma, asked], [name, "no-store", "no-cache", `bytes=${PIECE + 100}-${PIECE + 1_099}`]);
  assert.equal(requests[0].url, "/film");
});

test("a request for a piece that is not answered ends with its time of 60 s", AC29, async (t) => {
  const time = new AbortController();
  const set = [];
  t.mock.method(AbortSignal, "timeout", (ms) => { set.push(ms); return time.signal; });
  const arrived = Promise.withResolvers();
  const { ask } = await seeded(t, () => arrived.resolve());
  const answer = ask(0, 0, PIECE);
  await arrived.promise;
  time.abort(new Error("the time has passed"));
  assert.ok((await answer).error instanceof Error);
  assert.deepEqual(set, [60_000]);
});

test("the torrent thread judges by its own free memory and heap", AC29, () => {
  const thread = codeOf(sourceOf(["services", "torrent", "worker", "worker.js"].join("/")));
  const start = thread.indexOf("const pool = new");
  const made = thread.slice(start, thread.indexOf("});", start));
  assert.match(made, /\bfreeBytes: availableMemoryBytes\b/);
  assert.match(made, /\bheapBytes: freeHeapBytes\b/);
  const pool = codeOf(sourceOf(["services", "torrent", "torrent-pool.js"].join("/")));
  assert.equal(pool.split("new DescriptionRoom(").length, 2, "the pool makes one room");
  assert.match(pool, /new DescriptionRoom\(\{ freeBytes, heapBytes \}\)/);
});
