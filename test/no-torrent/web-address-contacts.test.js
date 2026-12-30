/**
 * @file Of the web addresses of a link or a torrent file only public ones are contacted (torrent-tv/meta#588, OpenSpec
 * change `web-addresses`). Servers listen on 127.0.0.1, names are answered from a table and the decision is a stand-in
 * that calls 127.0.0.1 public (`helpers/web-torrent.js`). No torrent client is made and no other host is contacted.
 */

import assert from "node:assert/strict";
import dns from "node:dns";
import { once } from "node:events";
import { createServer, getDefaultAutoSelectFamily, setDefaultAutoSelectFamily } from "node:net";
import test from "node:test";

import * as pool from "../../services/torrent/torrent-pool.js";
import { createPublicFetch } from "../../services/torrent/worker/public-fetch.js";
import { startLoopbackServer } from "./helpers/loopback-server.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";
import { INNER, PUBLIC, webTorrent } from "./helpers/web-torrent.js";

const AC30 = { timeout: 20_000 };
const PIECE = 16_384;
const FILM = torrentFile({ length: 3 * PIECE, pieceLength: PIECE, pieces: hashes(3) });
/** The fields of a torrent of one file, for its web seeds. */
const ONE_FILE = { infoHash: FILM.infoHash, pieces: Array(3), pieceLength: PIECE, files: [{ offset: 0, length: 3 * PIECE, path: "Film" }] };

async function server(t, respond = (_request, res) => res.end(FILM.bytes)) {
  const started = await startLoopbackServer(respond);
  t.after(() => started.close());
  return started;
}

/** The bytes a range asks for, of a file whose every byte is 7. */
const answerRange = ({ headers }, res) => {
  const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(headers.range);
  res.writeHead(206).end(Buffer.alloc(end - start + 1, 7));
};

const link = (xs) => ({ xs, infoHash: FILM.infoHash });

// The decision of the proxy itself.

for (const [form, host] of [
  ["a loopback address", "127.0.0.1"],
  ["a loopback address as one number", "2130706433"],
  ["a loopback address in hex with a part left out", "0x7f.1"],
  ["a loopback address with a point after it", "127.0.0.1."],
  ["the unspecified address", "0.0.0.0"],
  ["a loopback address mapped into IPv6", "[::ffff:127.0.0.1]"],
  ["the name localhost", "localhost"],
  ["a name of a loopback address", "seed.test"]
]) {
  const names = { localhost: [[PUBLIC]], "seed.test": [[PUBLIC]] };

  test(`the address of a description is not contacted: ${form}`, AC30, async (t) => {
    const { port, connections } = await server(t);
    const web = webTorrent(t, { names, isPublic: null, facts: link(`http://${host}:${port}/film.torrent`) });
    assert.equal(await web.describe(), "refused");
    assert.deepEqual([connections(), web.attempts, web.torrent.destroyed], [0, [], false]);
  });

  test(`a web seed is not contacted: ${form}`, AC30, async (t) => {
    const { port, connections } = await server(t, answerRange);
    const web = webTorrent(t, { names, isPublic: null, facts: ONE_FILE });
    const { error } = await web.seed(`http://${host}:${port}/film`)(0, 0, PIECE);
    assert.ok(error instanceof Error);
    assert.deepEqual([connections(), web.attempts, web.left.length], [0, [], 1]);
  });
}

test("without ports of its own the fetch asks the resolver of the runtime and the proxy's decision", AC30, async (t) => {
  const { port, connections } = await server(t);
  t.mock.method(dns, "lookup", (_name, _options, callback) => callback(null, [{ address: PUBLIC, family: 4 }]));
  await assert.rejects(createPublicFetch()(`http://seed.test:${port}/`), (error) => error.cause?.message === `${PUBLIC} is not public`);
  assert.equal(connections(), 0);
});

// What is judged is what is connected to.

test("the address that was judged is the one connected to, and the name is asked once", AC30, async (t) => {
  const { port } = await server(t);
  const web = webTorrent(t, { names: { "seed.test": [[PUBLIC], [INNER]] }, facts: link(`http://seed.test:${port}/`) });
  assert.equal(await web.describe(), "taken");
  assert.deepEqual([web.asked(), web.attempts], [[PUBLIC], [PUBLIC]]);
});

test("a name that leads elsewhere at the next connection is judged again", AC30, async (t) => {
  const { port, requests } = await server(t, (request, res) => {
    res.setHeader("connection", "close");
    answerRange(request, res);
  });
  const web = webTorrent(t, { names: { "seed.test": [[PUBLIC], [INNER]] }, facts: ONE_FILE });
  const ask = web.seed(`http://seed.test:${port}/film`);
  const first = await ask(0, 0, PIECE);
  const second = await ask(1, 0, PIECE);
  assert.deepEqual([first.error ?? null, first.data.length, second.error instanceof Error], [null, PIECE, true]);
  assert.deepEqual([requests.length, web.attempts], [1, [PUBLIC]]);
});

test("of the addresses of a name only the public ones are tried", AC30, async (t) => {
  const { port } = await server(t);
  const web = webTorrent(t, { names: { "seed.test": [[INNER, PUBLIC]] }, facts: link(`http://seed.test:${port}/`) });
  assert.equal(await web.describe(), "taken");
  assert.deepEqual([web.attempts, web.left], [[PUBLIC], []]);
});

test("only a public address is tried when the runtime asks a name for one address", AC30, async (t) => {
  const set = getDefaultAutoSelectFamily();
  setDefaultAutoSelectFamily(false);
  t.after(() => setDefaultAutoSelectFamily(set));
  const { port } = await server(t);
  const web = webTorrent(t, { names: { "seed.test": [[INNER, PUBLIC]] }, facts: link(`http://seed.test:${port}/`) });
  assert.equal(await web.describe(), "taken");
  assert.deepEqual(web.attempts, [PUBLIC]);
});

test("a name without an address is told with the code of the error", AC30, async (t) => {
  const web = webTorrent(t, { facts: link("http://seed.test/film.torrent?key=secret") });
  assert.equal(await web.describe(), "dropped");
  assert.deepEqual(web.left, [{ kind: "dropped", stated: FILM.infoHash, origin: "http://seed.test", reason: "ENOTFOUND" }]);
});

for (const [way, host] of [["by address", `[${INNER}]`], ["by name", "inner.test"]]) {
  const names = { "seed.test": [[PUBLIC]], "inner.test": [[INNER]] };

  test(`a description's redirect to an address that is not public is not followed: ${way}`, AC30, async (t) => {
    const inner = await server(t);
    const outer = await server(t, (_request, res) => res.writeHead(302, { location: `http://${host}:${inner.port}/a?key=k` }).end());
    const web = webTorrent(t, { names, facts: link(`http://seed.test:${outer.port}/film.torrent?key=k`) });
    assert.equal(await web.describe(), "refused");
    assert.deepEqual([outer.requests.length, inner.connections(), web.attempts], [1, 0, [PUBLIC]]);
    const [{ origin, reason }] = web.left;
    assert.equal(origin, `http://seed.test:${outer.port}`);
    // The URL of a mapped address is written in hex.
    assert.ok(reason.includes(way === "by name" ? `http://inner.test:${inner.port}` : `http://[::ffff:7f00:1]:${inner.port}`), reason);
    assert.ok(!reason.includes("key"), reason);
  });

  test(`a web seed's redirect to an address that is not public is not followed: ${way}`, AC30, async (t) => {
    const inner = await server(t, answerRange);
    const outer = await server(t, (_request, res) => res.writeHead(307, { location: `http://${host}:${inner.port}/film` }).end());
    const web = webTorrent(t, { names, facts: ONE_FILE });
    const { error } = await web.seed(`http://seed.test:${outer.port}/film`)(0, 0, PIECE);
    assert.ok(error instanceof Error);
    assert.deepEqual([outer.requests.length, inner.connections(), web.attempts], [1, 0, [PUBLIC]]);
  });
}

test("a second redirect is judged as the first", AC30, async (t) => {
  const inner = await server(t);
  const middle = await server(t, (_request, res) => res.writeHead(301, { location: `http://inner.test:${inner.port}/` }).end());
  const outer = await server(t, (_request, res) => res.writeHead(301, { location: `http://seed.test:${middle.port}/` }).end());
  const web = webTorrent(t, { names: { "seed.test": [[PUBLIC]], "inner.test": [[INNER]] }, facts: link(`http://seed.test:${outer.port}/`) });
  assert.equal(await web.describe(), "refused");
  assert.deepEqual([middle.requests.length, inner.connections()], [1, 0]);
});

// What is told of it.

test("a refused address is told once, with its origin and the address, without its path and its query", AC30, async (t) => {
  const { port } = await server(t);
  const web = webTorrent(t, {
    names: { "inner.test": [[INNER]] }, facts: link(`http://inner.test:${port}/secret-path/film.torrent?key=secret`)
  });
  assert.equal(await web.describe(), "refused");
  assert.equal(web.left.length, 1);
  assert.deepEqual(web.left[0], {
    kind: "refused", stated: FILM.infoHash, origin: `http://inner.test:${port}`, reason: `${INNER} is not public`
  });
});

test("a web seed that is refused at each request, and added again, is told once", AC30, async (t) => {
  const { port, connections } = await server(t, answerRange);
  const web = webTorrent(t, { names: { "inner.test": [[INNER]] }, facts: ONE_FILE });
  const url = `http://inner.test:${port}/film?key=secret`;
  const ask = web.seed(url);
  await ask(0, 0, PIECE);
  await ask(1, 0, PIECE);
  web.torrent._peers.get(url).conn.destroy();
  web.torrent._peers.delete(url);
  await web.seed(url)(2, 0, PIECE);
  assert.equal(connections(), 0);
  assert.deepEqual(web.left.map(({ kind, origin }) => [kind, origin]), [["refused", `http://inner.test:${port}`]]);
});

test("nothing of a user name in an address is told", AC30, async (t) => {
  const web = webTorrent(t, { names: { "seed.test": [[PUBLIC]] }, facts: link("http://secret:word@seed.test/film.torrent") });
  assert.equal(await web.describe(), "dropped");
  assert.equal(web.left[0].origin, "http://seed.test");
  assert.ok(!/secret|word/.test(JSON.stringify(web.left)), JSON.stringify(web.left));
});

test("each refused address of a link is told", AC30, async (t) => {
  const first = await server(t);
  const second = await server(t);
  const web = webTorrent(t, {
    names: { "inner.test": [[INNER]] }, facts: link([first, second].map(({ port }) => `http://inner.test:${port}/`))
  });
  // The first thing that comes is a refusal, not a description.
  assert.equal(await web.describe(), "refused");
  await web.leaves(2);
  assert.deepEqual(web.left.map(({ origin }) => origin).toSorted(),
    [first, second].map(({ port }) => `http://inner.test:${port}`).toSorted());
});

for (const [name, report, said] of [
  ["a refused address", { kind: "refused", origin: "https://inner.test:81", reason: "10.0.0.1 is not public\nforged\u202e" },
    "not contacted: https://inner.test:81: 10.0.0.1 is not public\\nforged\\u202e"],
  ["an address without http or https", { kind: "refused", origin: null, reason: "not an http or https address" },
    "not contacted: not an http or https address"],
  ["a description that is not used", { kind: "dropped", origin: "https://seed.test", reason: "status 404\nforged\u202e" },
    "no description from https://seed.test: status 404\\nforged\\u202e"]
]) {
  test(`one line names the torrent, the origin and the reason of ${name}`, AC30, () => {
    assert.equal(pool.describeLeftAddress?.({ stated: FILM.infoHash, ...report }) ?? "",
      `torrent-pool: [${FILM.infoHash.slice(0, 8)}] ${said}`);
  });
}

for (const [kind, address] of [["another scheme", "ftp://seed.test/film.torrent?key=secret"], ["no address at all", "http://?key=secret"]]) {
  test(`an address of ${kind} is told without its text, and the torrent goes on`, AC30, async (t) => {
    const web = webTorrent(t, { facts: link(address) });
    assert.equal(await web.describe(), "refused");
    assert.deepEqual([web.left.length, JSON.stringify(web.left).includes("secret"), web.torrent.destroyed], [1, false, false]);
  });
}

test("a web seed of another scheme is told without its text, and none is made of it", AC30, (t) => {
  const web = webTorrent(t, { facts: ONE_FILE });
  web.torrent.addWebSeed("ftp://seed.test/film?key=secret");
  assert.equal(web.torrent._peers.size, 0);
  assert.deepEqual(web.left.map(({ kind, origin }) => [kind, origin]), [["refused", null]]);
  assert.ok(!JSON.stringify(web.left).includes("secret"));
});

// `new URL` reads these as an address of http; the library takes only what begins with `http://` or `https://`.
for (const [form, address] of [
  ["a scheme in capitals", "HTTP://seed.test:PORT/film?key=secret"],
  ["one slash", "http:/seed.test:PORT/film?key=secret"],
  ["no slash", "http:seed.test:PORT/film?key=secret"],
  ["a space before it", " http://seed.test:PORT/film?key=secret"],
  ["a line feed after the slashes", "http://\nseed.test:PORT/film?key=secret"]
]) {
  const left = [{ kind: "refused", stated: FILM.infoHash, origin: null, reason: "not an http or https address" }];

  test(`a web seed with ${form} is left with one report, and nothing is told of it by the library`, (t) => {
    const web = webTorrent(t, { facts: ONE_FILE });
    web.torrent.addWebSeed(address.replace("PORT", "80"));
    web.torrent.addWebSeed(address.replace("PORT", "80"));
    assert.deepEqual([web.left, web.warnings, web.torrent._peers.size], [left, [], 0]);
  });

  test(`the address of a description with ${form} is left with one report, and is not contacted`, { timeout: 5_000 }, async (t) => {
    const { port, connections } = await server(t);
    const web = webTorrent(t, { names: { "seed.test": [[PUBLIC]] }, facts: link(address.replace("PORT", port)) });
    assert.equal(await web.describe(), "refused");
    assert.deepEqual([web.left, web.warnings, connections()], [left, [], 0]);
  });
}

/** `LOGGED_VALUE_MAX` of a value from outside in a log line, without the two quotes of its JSON text. */
const LONGEST_FIELD = 126;
const HOST = `http://${"a".repeat(1_000_000)}`;
for (const [name, text, said] of [
  ["one character too long", HOST.slice(0, LONGEST_FIELD + 1), `${HOST.slice(0, LONGEST_FIELD - 3)}...`],
  ["of a million characters", HOST, `${HOST.slice(0, LONGEST_FIELD - 3)}...`],
  // Each is written with two characters.
  ["whose line feeds are written longer", "\n".repeat(LONGEST_FIELD), `${"\\n".repeat(61)}...`]
]) {
  test(`an origin and a reason ${name} are cut in the line`, () => {
    const id = FILM.infoHash.slice(0, 8);
    const line = (report) => pool.describeLeftAddress({ stated: FILM.infoHash, ...report });
    assert.equal(line({ kind: "refused", origin: text, reason: text }), `torrent-pool: [${id}] not contacted: ${said}: ${said}`);
    assert.equal(line({ kind: "dropped", origin: text, reason: text }), `torrent-pool: [${id}] no description from ${said}: ${said}`);
  });
}

test("the longest origin and reason that fit are whole in the line", () => {
  const text = HOST.slice(0, LONGEST_FIELD);
  assert.equal(pool.describeLeftAddress({ kind: "refused", stated: FILM.infoHash, origin: text, reason: text }),
    `torrent-pool: [${FILM.infoHash.slice(0, 8)}] not contacted: ${text}: ${text}`);
});

// What stays in use.

test("a description comes through redirects between public hosts", AC30, async (t) => {
  const last = await server(t);
  const outer = await server(t, (_request, res) => res.writeHead(302, { location: `http://mirror.test:${last.port}/film.torrent` }).end());
  const web = webTorrent(t, {
    names: { "seed.test": [[PUBLIC]], "mirror.test": [[PUBLIC]] }, facts: link(`http://seed.test:${outer.port}/film.torrent`)
  });
  assert.equal(await web.describe(), "taken");
  assert.equal(web.torrent.metadata.infoHash, FILM.infoHash);
  assert.deepEqual([web.asked(), web.attempts, web.left], [[PUBLIC], [PUBLIC, PUBLIC], []]);
});

test("an https address is asked by its name, on the address that was judged", AC30, async (t) => {
  const hello = Promise.withResolvers();
  const secure = createServer((socket) => socket.once("data", (bytes) => { hello.resolve(bytes); socket.destroy(); })
    .on("error", () => {}));
  secure.listen(0, "127.0.0.1");
  await once(secure, "listening");
  t.after(() => secure.close());
  const web = webTorrent(t, { names: { "seed.test": [[PUBLIC], [INNER]] }, facts: link(`https://seed.test:${secure.address().port}/film.torrent`) });
  const came = web.describe();
  // The name in the first message of TLS (RFC 6066, server_name) is what the certificate is compared with.
  assert.ok((await hello.promise).includes("seed.test"));
  assert.equal(await came, "dropped");
  assert.deepEqual(web.asked(), [PUBLIC]);
});

test("an https address that is not public is not contacted", AC30, async (t) => {
  let connections = 0;
  const secure = createServer((socket) => { connections += 1; socket.destroy(); });
  secure.listen(0, "127.0.0.1");
  await once(secure, "listening");
  t.after(() => secure.close());
  const web = webTorrent(t, { names: { "inner.test": [[INNER]] }, facts: link(`https://inner.test:${secure.address().port}/`) });
  assert.equal(await web.describe(), "refused");
  assert.equal(connections, 0);
});

test("the pool puts it on a torrent as it is added, with one line for each address that is left", AC30, () => {
  const source = codeOf(sourceOf(["services", "torrent", "torrent-pool.js"].join("/")));
  const start = source.indexOf("#startAdd(key, add, torrentId, waitTrace) {");
  const added = source.indexOf("boundWebAddresses(added, {", start);
  assert.ok(start !== -1 && added > start, "the pool calls it in #startAdd");
  assert.match(source, /#publicFetch = createPublicFetch\(\);/);
  assert.match(source.slice(added, added + 400), /\bfetch: this\.#publicFetch,/);
  assert.match(source.slice(added, added + 400), /onLeft: \((\w+)\) => logger\.warn\(describeLeftAddress\(\1\)\)/);
});
