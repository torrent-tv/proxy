/**
 * @file The link a torrent is added from holds only the parameters the proxy uses, as they were written, and the log
 * counts them (torrent-tv/meta#588).
 *
 * As in metadata-refusal.test.js, the pool's source is loaded with its private names made ordinary ones and `getTorrent`
 * runs on a plain object. The client is a stand-in that keeps the text it is given and answers with an empty torrent.
 * No torrent client, tracker or torrent is created; the links are only parsed as text.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import test from "node:test";
import parseTorrent from "parse-torrent";

import { logger } from "../../utils/logger.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/services/torrent/torrent-pool.js")) return loaded;
    return { ...loaded, source: String(loaded.source).replace(/#(?=[A-Za-z_])/g, "private_") };
  }
});
const { TorrentPool } = await import("../../services/torrent/torrent-pool.js");

/** A backstop: every check waits for the answer of `getTorrent`, never for this time. */
const BOUND = { timeout: 10_000 };

const HASH = "0123456789abcdef0123456789abcdef01234567";
const XT = `xt=urn:btih:${HASH}`;
const USED = ["xt", "dn", "tr", "ws", "as", "xs", "x.pe"];

class TorrentStandIn extends EventEmitter {
  destroyed = false;
  ready = true;
  metadata = null;
  files = [];
  wires = [];
  announce = [];
  infoHash = HASH;

  _onMetadata() {}

  destroy(_options, done) {
    this.destroyed = true;
    done();
  }
}

class ClientStandIn extends EventEmitter {
  torrents = [];
  /** Every text a torrent was added from, in order. */
  given = [];

  add(torrentId, _options, ontorrent) {
    this.given.push(torrentId);
    const torrent = new TorrentStandIn();
    queueMicrotask(() => ontorrent(torrent));
    return torrent;
  }
}

/**
 * A client that holds a torrent without metadata which the pool did not add. It reports an add of the same infohash on
 * itself, the event `getTorrent` answers there; WebTorrent 2.8.5 does so for a torrent nothing listens to
 * (`lib/torrent.js:1003-1018`).
 */
class HoldingClient extends ClientStandIn {
  constructor(infoHash) {
    super();
    this.held = Object.assign(new TorrentStandIn(), { infoHash, ready: false });
    this.torrents.push(this.held);
  }

  add(torrentId, options, ontorrent) {
    if (this.held.destroyed) return super.add(torrentId, options, ontorrent);
    this.given.push(torrentId);
    queueMicrotask(() => {
      this.emit("error", new Error(`Cannot add duplicate torrent ${this.held.infoHash}`));
      this.emit("refused");
    });
    return new TorrentStandIn();
  }
}

/** The pool's methods on a plain object: `add` gives the text the client was given, `lines` is what is logged. */
function poolOver(t, client = new ClientStandIn()) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(line); });
  const pool = Object.assign(Object.create(TorrentPool.prototype), {
    client,
    torrents: new Map(),
    private_pending: new Map(),
    private_idleTimers: new Map(),
    private_lastAccess: new Map(),
    private_stallSince: new Map(),
    private_stallReportedAt: new Map(),
    private_lastAnnounceByTorrent: new WeakMap(),
    private_swarmTimingByTorrent: new WeakMap(),
    private_waitTraceByTorrent: new WeakMap(),
    private_waitTraceHooks: new WeakSet(),
    private_wasWanted: new WeakSet(),
    private_wholeSources: new Set(),
    private_storeExtras: {},
    private_pieceStore: class {}
  });
  t.after(() => { for (const timer of pool.private_idleTimers.values()) clearTimeout(timer); });
  const add = async (source) => {
    await pool.getTorrent("magnet", source);
    return client.given.at(-1);
  };
  return { add, client, lines, pool };
}

const VALUES = {
  xt: [`urn:btmh:1220${"ab".repeat(32)}`, `urn:btih:${HASH}`],
  dn: ["A+film%20%26+more", "Other"],
  tr: ["udp%3A%2F%2Fexample.com%3A80", "https://example.com/announce"],
  ws: ["https%3A%2F%2Fexample.com%2Ffilm.mkv", "https://example.com/b"],
  as: ["https%3A%2F%2Fexample.com%2Fas", "https://example.com/c"],
  xs: ["https%3A%2F%2Fexample.com%2Ffilm.torrent", `urn:btpk:${"cd".repeat(32)}`],
  "x.pe": ["peer.invalid:6881", "192.0.2.1:6881"]
};

for (const [name, [first, second]] of Object.entries(VALUES)) {
  test(`a torrent is added with ${name} as it was written, once and repeated`, BOUND, async (t) => {
    const once = `magnet:?${XT}&${name}=${first}`;
    const repeated = `magnet:?${name}=${second}&${XT}&${name}=${first}&${name}=${second}&${name}=`;
    assert.equal(await poolOver(t).add(once), once);
    assert.equal(await poolOver(t).add(repeated), repeated);
  });
}

for (const [name, source] of Object.entries({
  "a stream-magnet link": `stream-magnet:?${XT}&dn=Film`,
  "a link with text behind its infohash": `magnet:?${XT}.film&dn=Film`,
  "a link whose name begins as an infohash does": `magnet:?${XT}&dn=urn:btih:Film`,
  "a link with an infohash of version 2 of any form": `magnet:?${XT}&xt=urn:btmh:1220ab`,
  "a value that holds the sign =": `magnet:?${XT}&tr=https://example.com/announce?key=1`,
  "a bare infohash": HASH
})) {
  test(`a torrent is added from ${name} as it was written`, BOUND, async (t) => {
    assert.equal(await poolOver(t).add(source), source);
  });
}

test("a torrent is added without the empty parameters of a link", BOUND, async (t) => {
  assert.equal(await poolOver(t).add(`magnet:?&${XT}&&dn=Film&`), `magnet:?${XT}&dn=Film`);
});

const LEFT_OUT = {
  "a selection of files": "so=0-2",
  keywords: "kt=film+more",
  "a file index": "ix=1",
  "a length": "xl=100",
  "a numbered tracker": "tr.1=udp%3A%2F%2Fexample.com%3A80",
  "another name with x.": "x.other=1",
  "a used name in upper case": "DN=Film",
  "a used name with an escape": "d%6E=Film",
  "a used name and a space": "dn =Film",
  "a field of the parsed link": "infoHashBuffer=1",
  "a member of the torrent": "destroyed=1",
  "the name constructor": "constructor=1",
  "the name __proto__": "__proto__=1",
  "the name of an object's method": "hasOwnProperty=1"
};

for (const [name, parameter] of Object.entries(LEFT_OUT)) {
  test(`a torrent is added without ${name}, wherever it stands in the link`, { ...BOUND }, async (t) => {
    assert.equal(await poolOver(t).add(`magnet:?${parameter}&${XT}&${parameter}&dn=Film&${parameter}`),
      `magnet:?${XT}&dn=Film`);
  });
}

const WRONG_XT = `xt=urn:btih:${"!".repeat(40)}`;

for (const [name, source] of Object.entries({
  "before the good one": `magnet:?${WRONG_XT}&${XT}`,
  "behind the good one": `magnet:?${XT}&${WRONG_XT}`
})) {
  test(`an xt of a wrong form ${name} is left out and counted so`, { ...BOUND }, async (t) => {
    // The key is that of the good one in either order only once the wrong one is left out.
    const { add, lines } = poolOver(t);
    assert.equal(await add(source), `magnet:?${XT}`);
    assert.deepEqual(counted(lines), [countLine(1, 1)]);
  });
}

test("a stream-magnet link keeps its scheme when a parameter is left out", { ...BOUND }, async (t) => {
  assert.equal(await poolOver(t).add(`stream-magnet:?${XT}&xl=100`), `stream-magnet:?${XT}`);
});

/** What the proxy and WebTorrent take from a parsed link. */
const usedFields = ({ infoHash, infoHashV2, name, announce, urlList, peerAddresses, xs, publicKey }) =>
  ({ infoHash, infoHashV2, name, announce, urlList, peerAddresses, xs, publicKey });

/** Every name the parser gives a link that holds only used parameters. */
const FIELDS = new Set([...USED, "infoHash", "infoHashBuffer", "infoHashV2", "infoHashV2Buffer", "publicKey",
  "publicKeyBuffer", "name", "announce", "urlList", "peerAddresses"]);

test("a second link inside a link is read as before: not at all", BOUND, async (t) => {
  const source = `magnet:?${XT}&dn=Film&tr=magnet:?tr=udp%3A%2F%2Fexample.com%3A80&dn=Other`;
  const given = await poolOver(t).add(source);
  assert.deepEqual(usedFields(await parseTorrent(given)), usedFields(await parseTorrent(source)));
});

/** A seeded generator, so a failing link can be made again. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const LINKS = 1000;

/** A link with an infohash of its own among used and other parameters: repeated, empty, unescaped, without a value. */
function generatedLink(random, index) {
  const pick = (items) => items[Math.floor(random() * items.length)];
  const digits = (alphabet, length) => Array.from({ length }, () => pick(alphabet)).join("");
  const own = random() < 0.5
    ? index.toString(16).padStart(8, "0") + digits("0123456789abcdefABCDEF", 32)
    : digits("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 32);
  const parameters = [`xt=urn:btih:${own}`];
  for (let count = Math.floor(random() * 10); count > 0; count--) {
    const name = pick([...USED.slice(1), ...USED.slice(1), "xt", "so", "kt", "ix", "xl", "tr.1", "x.other", "pieces", "TR"]);
    const value = {
      xt: () => pick([`urn:btmh:1220${digits("0123456789abcdef", 64)}`, `urn:btih:${digits("0123456789abcdef", 40)}`]),
      so: () => pick(["0", "1-3", "0,2-4"])
    }[name] ?? (() => pick([...(VALUES[name] ?? ["1", "a+b"]), "", `value${Math.floor(random() * 5)}`, "a=b"]));
    parameters.splice(Math.floor(random() * (parameters.length + 1)), 0,
      random() < 0.05 ? name : `${name}=${value()}`);
  }
  return `${random() < 0.2 ? "stream-" : ""}magnet:?${parameters.join(pick(["&", "&", "&", "&&"]))}`;
}

/** Generated links and the text each was added from. */
async function addedLinks(t, seed) {
  const random = numbers(seed);
  const { add } = poolOver(t);
  const links = [];
  for (let index = 0; index < LINKS; index++) {
    const source = generatedLink(random, index);
    links.push({ source, given: await add(source) });
  }
  return links;
}

test("generated links give the infohash, name, trackers, peers and web addresses of the links as written", BOUND,
  async (t) => {
    for (const { source, given } of await addedLinks(t, 588)) {
      assert.deepEqual(usedFields(await parseTorrent(given)), usedFields(await parseTorrent(source)), source);
    }
  });

test("generated links give the torrent no field but those of the used parameters", { ...BOUND },
  async (t) => {
    for (const { source, given } of await addedLinks(t, 588)) {
      assert.deepEqual(Object.keys(await parseTorrent(given)).filter((name) => !FIELDS.has(name)), [], source);
    }
  });

test("a link that was added is added again with the same text", BOUND, async (t) => {
  const links = await addedLinks(t, 588);
  const { add } = poolOver(t);
  for (const { source, given } of links) assert.equal(await add(given), given, source);
});

const counted = (lines) => lines.filter((line) => line.includes(" link: "));
const countLine = (kept, leftOut) =>
  `torrent-pool: [${HASH.slice(0, 8)}] link: ${kept} parameter(s) kept, ${leftOut} left out`;

for (const [name, source, line] of [
  ["used and other parameters", `magnet:?so=0-2&${XT}&other=1&dn=Film&kt=a`, countLine(2, 3)],
  ["used parameters only", `magnet:?${XT}&tr=https://example.com/a&tr=https://example.com/b`, countLine(3, 0)],
  ["empty parameters, which are none", `magnet:?&${XT}&&xl=100&`, countLine(1, 1)]
]) {
  test(`the log counts the parameters of a link with ${name}, without their names`, { ...BOUND },
    async (t) => {
      const { add, lines } = poolOver(t);
      await add(source);
      assert.deepEqual(counted(lines), [line]);
    });
}

test("the log counts the parameters of a link once when it is asked for again", { ...BOUND }, async (t) => {
  const { add, client, lines } = poolOver(t);
  await add(`magnet:?${XT}&xl=100`);
  await add(`magnet:?${XT}&xl=100`);
  assert.equal(client.given.length, 1);
  assert.deepEqual(counted(lines), [countLine(1, 1)]);
});

const FILE = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });

for (const [name, sourceType, source] of [
  ["a bare infohash", "magnet", HASH],
  ["a torrent file", "torrent", FILE.source]
]) {
  test(`the log counts no parameters of ${name}, which is not a link`, BOUND, async (t) => {
    const { pool, client, lines } = poolOver(t);
    await pool.getTorrent(sourceType, source);
    assert.equal(client.given.length, 1);
    assert.deepEqual(counted(lines), []);
  });
}

for (const [name, source] of Object.entries({
  "a magnet link": `magnet:?xt=urn:btih:${FILE.infoHash}`,
  "a stream-magnet link": `stream-magnet:?xt=urn:btih:${FILE.infoHash}`,
  "a bare infohash": FILE.infoHash
})) {
  test(`${name} does not replace a torrent held without metadata, and is answered with it when it is ready`, BOUND,
    async (t) => {
      const client = new HoldingClient(FILE.infoHash);
      const { pool } = poolOver(t, client);
      const refused = new Promise((resolve) => { client.once("refused", resolve); });
      const request = pool.getTorrent("magnet", source);
      await refused;
      assert.equal(client.held.destroyed, false);
      client.held.emit("ready");
      assert.equal(await request, client.held);
      assert.deepEqual(client.given, [source]);
    });
}

test("a torrent file replaces a torrent held without metadata", BOUND, async (t) => {
  const client = new HoldingClient(FILE.infoHash);
  const { pool } = poolOver(t, client);
  const answer = await pool.getTorrent("torrent", FILE.source);
  assert.equal(client.held.destroyed, true);
  assert.notEqual(answer, client.held);
  assert.deepEqual(client.given, [FILE.bytes, FILE.bytes]);
});
