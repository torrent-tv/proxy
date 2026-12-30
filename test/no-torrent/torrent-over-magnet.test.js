/**
 * @file A `.torrent` file given while a link of the same infohash waits for its metadata takes the link's place, and
 * everyone who waits is answered (torrent-tv/meta#588, AC6).
 *
 * `getTorrent` runs over the stand-in client of helpers/torrent-client.js: no torrent client, tracker or torrent is
 * created. A stand-in link waits until a check gives it metadata; a stand-in file becomes ready by itself. What waits
 * without end is seen as "not answered" once a turn of the loop has passed, because nothing here waits for more.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { destroyedTorrents } from "../../services/torrent/destroyed-torrents.js";
import { demandFor } from "../../services/torrent/download/registry.js";
import * as handleState from "../../services/torrent/worker/handle-state.js";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { ClientStandIn, TorrentStandIn, poolOver } from "./helpers/torrent-client.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";
import { settle } from "./helpers/wait.js";

/** A backstop: no check waits for this time. */
const BOUND = { timeout: 10_000 };

const FILE = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
const OTHER = torrentFile({ length: 90, pieceLength: 64, pieces: hashes(2) });
const DISAGREES = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(3) });
const LINK = `magnet:?xt=urn:btih:${FILE.infoHash}`;
const KEY = `torrent:${FILE.infoHash}`;
const CLOSED = "The torrent was closed before it was ready.";
const LINKS = "the link's torrent";
const FILES = "the file's torrent";

const askLink = (pool) => pool.getTorrent("magnet", LINK).catch((error) => error);
const askFile = (pool, file = FILE) => pool.getTorrent("torrent", file.source).catch((error) => error);

/** What each request is answered once everything queued has run: whose torrent, the text of the error, or neither. */
async function answersTo(requests) {
  const ended = settle().then(() => "not answered");
  const answers = await Promise.all(requests.map((request) => Promise.race([request, ended])));
  return answers.map((answer) => {
    if (answer instanceof TorrentStandIn) return typeof answer.from === "string" ? LINKS : FILES;
    return answer instanceof Error ? answer.message : answer;
  });
}

function setUp(t) {
  const client = new ClientStandIn();
  return { client, ...poolOver(t, client) };
}

/** `count` requests that wait for a link the client has added and parsed. */
async function linkWaits(t, count = 1) {
  const made = setUp(t);
  const requests = Array.from({ length: count }, () => askLink(made.pool));
  await settle();
  return { ...made, requests, link: made.client.added[0] };
}

/** A link that waits and then the file, whose torrent is added and is not ready yet. */
async function fileIsAddedOverLink(t) {
  const made = await linkWaits(t);
  made.client.listening = false;
  made.requests.push(askFile(made.pool));
  await settle();
  assert.equal(made.client.added.length, 2, "the file is added beside the link's torrent");
  return { ...made, replacement: made.client.added[1] };
}

const replacements = (lines) => lines.filter((line) => line.includes("a .torrent file came for a link"));

test("all who wait for a link are answered with the torrent of the file that comes, and the client holds that one",
  BOUND, async (t) => {
    const { client, pool, requests } = await linkWaits(t, 2);
    requests.push(askFile(pool));
    assert.deepEqual(await answersTo(requests), [FILES, FILES, FILES]);
    assert.deepEqual(client.torrents, [client.added[1]]);
    assert.deepEqual(client.torrents[0].files.map(({ length }) => length), [100]);
  });

for (const [name, asks] of Object.entries({
  "a link and then its file": [askLink, askFile],
  "a file and then its link": [askFile, askLink]
})) {
  test(`${name}, asked for in one turn, are both answered with the torrent of the file`, BOUND,
    async (t) => {
      const { client, pool } = setUp(t);
      assert.deepEqual(await answersTo(asks.map((ask) => ask(pool))), [FILES, FILES]);
      assert.equal(client.torrents.length, 1);
    });
}

test("a file takes the place of a link the client has not parsed yet, and the log names the infohash",
  BOUND, async (t) => {
    const { client, pool, lines } = setUp(t);
    let parse;
    client.parsing = new Promise((resolve) => { parse = resolve; });
    const requests = [askLink(pool)];
    await settle();
    assert.equal(client.added[0].infoHash, undefined);
    requests.push(askFile(pool));
    await settle();
    parse();
    assert.deepEqual(await answersTo(requests), [FILES, FILES]);
    assert.equal(client.torrents.length, 1);
    assert.equal(replacements(lines).length, 1);
    assert.ok(replacements(lines)[0].startsWith(`torrent-pool: [${FILE.infoHash.slice(0, 8)}] `), replacements(lines)[0]);
  });

test("two files asked for at once are added once and both get that torrent", BOUND, async (t) => {
  const { client, pool } = setUp(t);
  assert.deepEqual(await answersTo([askFile(pool), askFile(pool)]), [FILES, FILES]);
  assert.equal(client.added.length, 1);
});

test("files asked for at once and later while a link waits are added once in its place", BOUND,
  async (t) => {
    const { client, pool, requests } = await linkWaits(t);
    client.listening = false;
    requests.push(askFile(pool), askFile(pool));
    await settle();
    requests.push(askFile(pool), askLink(pool));
    await settle();
    client.listen();
    assert.deepEqual(await answersTo(requests), [FILES, FILES, FILES, FILES, FILES]);
    assert.equal(client.added.length, 2);
  });

test("a link asked for while its file is added is answered with the file's torrent, and nothing is added", BOUND,
  async (t) => {
    const { client, pool } = setUp(t);
    client.listening = false;
    const requests = [askFile(pool)];
    await settle();
    requests.push(askLink(pool));
    await settle();
    client.listen();
    assert.deepEqual(await answersTo(requests), [FILES, FILES]);
    assert.equal(client.added.length, 1);
  });

test("a link and a file asked for after a link's torrent is ready get that torrent, and nothing is added", BOUND,
  async (t) => {
    const { client, pool, link } = await linkWaits(t);
    await link._onMetadata(FILE.bytes);
    assert.deepEqual(await answersTo([askLink(pool), askFile(pool)]), [LINKS, LINKS]);
    assert.equal(client.added.length, 1);
  });

test("a link and a file asked for after a file's torrent is ready get that torrent, and nothing is added", BOUND,
  async (t) => {
    const { client, pool } = setUp(t);
    await askFile(pool);
    assert.deepEqual(await answersTo([askLink(pool), askFile(pool)]), [FILES, FILES]);
    assert.equal(client.added.length, 1);
  });

test("a file adds nothing when the link's torrent has its metadata and is not ready yet", BOUND, async (t) => {
  const { client, pool, link, requests } = await linkWaits(t);
  client.verifying = true;
  await link._onMetadata(FILE.bytes);
  requests.push(askFile(pool));
  await settle();
  assert.equal(link.destroyed, false);
  link.becomeReady();
  assert.deepEqual(await answersTo(requests), [LINKS, LINKS]);
  assert.equal(client.added.length, 1);
});

test("metadata of the link that is being parsed when the file takes its place builds nothing",
  BOUND, async (t) => {
    const { pool, link, requests } = await linkWaits(t);
    const destroy = link.destroy;
    let parsing = null;
    // The one moment that can be named from outside: the metadata comes just before the link's torrent is destroyed.
    link.destroy = function (...given) {
      parsing = this._onMetadata(FILE.bytes);
      return destroy.apply(this, given);
    };
    requests.push(askFile(pool));
    assert.deepEqual(await answersTo(requests), [FILES, FILES]);
    assert.ok(parsing, "metadata was being parsed");
    assert.deepEqual(link.builtFrom, []);
    assert.equal(link.metadata, null);
  });

test("a file of another infohash leaves a link that waits as it is", BOUND, async (t) => {
  const { client, pool, link, requests } = await linkWaits(t);
  assert.deepEqual(await answersTo([askFile(pool, OTHER)]), [FILES]);
  assert.equal(link.destroyed, false);
  assert.equal(client.torrents.length, 2);
  await link._onMetadata(FILE.bytes);
  assert.deepEqual(await answersTo(requests), [LINKS]);
});

test("a file that disagrees with its hashes is refused alone, and the link waits on", BOUND, async (t) => {
  const { client, pool, link, requests } = await linkWaits(t);
  const [refusal] = await answersTo([askFile(pool, DISAGREES)]);
  assert.match(refusal, /holds 3 piece hashes/);
  assert.deepEqual(client.torrents, [link]);
  assert.deepEqual(await answersTo(requests), ["not answered"]);
});

test("the file is added in the link's place as it is added over nothing: whole files are not verified again",
  BOUND, async (t) => {
    const alone = setUp(t);
    alone.pool.private_wholeSources.add(KEY);
    await askFile(alone.pool);
    const { client, pool } = await linkWaits(t);
    pool.private_wholeSources.add(KEY);
    askFile(pool);
    await settle();
    assert.equal(client.added.length, 2);
    assert.equal(client.added[1].options.skipVerify, true);
    assert.equal(client.added[1].options.deselect, true);
    assert.deepEqual(Object.keys(client.added[1].options), Object.keys(alone.client.added[0].options));
  });

test("the replaced torrent is destroyed and counted so, and the pool holds only the file's torrent",
  BOUND, async (t) => {
    const before = destroyedTorrents().total;
    const { client, pool, link, replacement } = await fileIsAddedOverLink(t);
    assert.equal(link.destroyed, true);
    assert.equal(destroyedTorrents().total, before + 1);
    client.listen();
    await settle();
    assert.deepEqual([...pool.torrents], [[KEY, replacement]]);
    assert.equal(pool.private_pending.size, 0);
    const holders = Object.keys(pool).filter((name) => pool[name] instanceof Map
      && [...pool[name]].flat().includes(link));
    assert.deepEqual(holders, []);
  });

test("the file's torrent that nobody wants yet is on the idle clock from the moment it is ready", BOUND, async (t) => {
  const { client, pool, replacement } = await fileIsAddedOverLink(t);
  client.listen();
  await settle();
  assert.equal(pool.private_idleTimers.has(replacement), true);
  assert.equal(pool.private_lastAccess.has(replacement), true);
});

test("a request that was answered listens to the torrent no more: only the pool logs its error and counts its end", BOUND,
  async (t) => {
    const { client, requests, replacement } = await fileIsAddedOverLink(t);
    client.listen();
    assert.deepEqual(await answersTo(requests), [FILES, FILES]);
    assert.equal(replacement.listenerCount("error"), 1);
    assert.equal(replacement.listenerCount("close"), 1);
  });

test("a piece written to the store of a traced torrent is traced, though the store is made after the add", BOUND,
  async (t) => {
    const { client, pool } = setUp(t);
    client.once("added", (torrent) => {
      torrent.store = { protectedRanges: () => [], put: (_index, _bytes, done) => done() };
    });
    const traced = [];
    const torrent = await pool.getTorrent("torrent", FILE.source, { trace: true, sourceKey: KEY,
      emitWaitTrace: (sourceKey, process, phase) => { traced.push([sourceKey, process, phase]); } });
    torrent.store.put(0, FILE.bytes, () => {});
    assert.deepEqual(traced.filter(([, process]) => process === "W9"), [[KEY, "W9", "begin"], [KEY, "W9", "end"]]);
  });

/** What a torrent that waits leaves behind: whether its demand is forgotten and its wires, old and new, unwatched. */
function watched(torrent) {
  const demand = demandFor(torrent);
  const early = new EventEmitter();
  torrent.emit("wire", early);
  assert.equal(early.listenerCount("unchoke"), 1, "the tail repeat watches a wire while the torrent lives");
  return () => {
    const late = new EventEmitter();
    torrent.emit("wire", late);
    assert.equal(early.listenerCount("unchoke"), 0);
    assert.equal(late.listenerCount("unchoke"), 0);
    assert.notEqual(demandFor(torrent), demand, "what was stated for the torrent is forgotten");
  };
}

test("the replaced torrent leaves no demand and watches no wire", BOUND, async (t) => {
  const { client, pool, link } = await linkWaits(t);
  const assertForgotten = watched(link);
  askFile(pool);
  await settle();
  assert.equal(client.added.length, 2);
  assertForgotten();
});

test("a torrent closed without an error before it is ready leaves no demand and watches no wire",
  BOUND, async (t) => {
    const { link } = await linkWaits(t);
    const assertForgotten = watched(link);
    link.destroy();
    assertForgotten();
  });

test("no listener is left on the client after a request is answered", BOUND, async (t) => {
  const { client, link, requests, pool } = await linkWaits(t);
  requests.push(askFile(pool));
  assert.deepEqual(await answersTo(requests), [FILES, FILES]);
  assert.equal(client.listenerCount("error"), 0);
  assert.equal(link.destroyed, true);
});

test("the file's torrent that ends with an error answers all with it, and the next requests add it again",
  BOUND, async (t) => {
    const { client, pool, requests, replacement } = await fileIsAddedOverLink(t);
    replacement._destroy(new Error("the disk is full"));
    assert.deepEqual(await answersTo(requests), ["the disk is full", "the disk is full"]);
    client.listen();
    assert.deepEqual(await answersTo([askFile(pool)]), [FILES]);
    assert.equal(client.added.length, 3);
  });

test("a file's torrent that ends with an error answers the link that joined it", BOUND, async (t) => {
  const { client, pool } = setUp(t);
  client.listening = false;
  const requests = [askFile(pool)];
  await settle();
  requests.push(askLink(pool));
  await settle();
  client.added[0]._destroy(new Error("the disk is full"));
  assert.deepEqual(await answersTo(requests), ["the disk is full", "the disk is full"]);
});

/** From now until the returned call, the client refuses to add. */
function refuseToAdd(client) {
  client.add = () => { throw new Error("client is destroyed"); };
  return () => { delete client.add; };
}

test("a client that throws at the file's add answers all who wait, and the next request adds it again",
  BOUND, async (t) => {
    const { client, pool, requests } = await linkWaits(t);
    const addAgain = refuseToAdd(client);
    requests.push(askFile(pool));
    assert.deepEqual(await answersTo(requests), ["client is destroyed", "client is destroyed"]);
    addAgain();
    assert.deepEqual(await answersTo([askFile(pool)]), [FILES]);
  });

test("a source is added again after the client threw at its first add", BOUND, async (t) => {
  const { client, pool } = setUp(t);
  const addAgain = refuseToAdd(client);
  assert.deepEqual(await answersTo([askFile(pool)]), ["client is destroyed"]);
  addAgain();
  assert.deepEqual(await answersTo([askFile(pool)]), [FILES]);
});

test("a link's torrent that throws when it is destroyed answers all who wait with the error",
  BOUND, async (t) => {
    const { pool, link, requests } = await linkWaits(t);
    link.destroy = () => { throw new Error("it does not close"); };
    requests.push(askFile(pool));
    assert.deepEqual(await answersTo(requests), ["it does not close", "it does not close"]);
    assert.equal(pool.private_pending.size, 0);
  });

test("no refused add leaves a rejection unhandled", BOUND, async (t) => {
  const thrown = await linkWaits(t);
  refuseToAdd(thrown.client);
  askFile(thrown.pool);
  const ended = await linkWaits(t);
  askFile(ended.pool);
  await settle();
  ended.client.added.at(-1)._destroy(new Error("the disk is full"));
  await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
});

test("a link's torrent closed without an error answers who waits, and the next request adds it again",
  BOUND, async (t) => {
    const { client, pool, link, requests } = await linkWaits(t, 2);
    link.destroy();
    assert.deepEqual(await answersTo(requests), [CLOSED, CLOSED]);
    askLink(pool);
    await settle();
    assert.equal(client.added.length, 2);
  });

test("the file's torrent closed without an error answers all who wait, for the link or the file",
  BOUND, async (t) => {
    const { requests, replacement } = await fileIsAddedOverLink(t);
    replacement.destroy();
    assert.deepEqual(await answersTo(requests), [CLOSED, CLOSED]);
  });

test("an error that destroys the client answers who waits with an error", BOUND, async (t) => {
  const { client, requests } = await linkWaits(t);
  client.on("error", () => {}); // the pool's constructor listens and logs
  client._destroy(new Error("the client ended"));
  const [answer] = await Promise.all(requests);
  assert.ok(answer instanceof Error, `answered with ${answer}`);
});

/** A link that waits while the client's uTP server fails: `lib/conn-pool.js:45-49` ends no torrent. */
async function utpServerFails(t) {
  const made = await linkWaits(t);
  made.client.on("error", () => {}); // the pool's constructor listens and logs
  made.client.emit("error", new Error("read of the socket failed"));
  assert.deepEqual(await answersTo(made.requests), ["not answered"]);
  return made;
}

test("a link waits on when the client's uTP server fails, and is answered when its torrent is ready",
  BOUND, async (t) => {
    const { client, link, requests } = await utpServerFails(t);
    await link._onMetadata(FILE.bytes);
    assert.deepEqual(await answersTo(requests), [LINKS]);
    assert.equal(client.added.length, 1);
  });

test("a link and a file asked for after the client's uTP server failed get the torrent of the file, with its files",
  BOUND, async (t) => {
    const { client, pool, requests } = await utpServerFails(t);
    requests.push(askLink(pool), askFile(pool));
    assert.deepEqual(await answersTo(requests), [FILES, FILES, FILES]);
    assert.equal(client.torrents[0].files.length, 1);
  });

for (const [name, ask] of Object.entries({ "a link": askLink, "a file": askFile })) {
  test(`${name} of a torrent the client holds and the pool did not add is refused, and that torrent is not taken`,
    BOUND, async (t) => {
      const { client, pool } = setUp(t);
      const held = client.add(LINK, {}, () => {});
      await settle();
      assert.deepEqual(await answersTo([ask(pool)]), [`Cannot add duplicate torrent ${FILE.infoHash}`]);
      assert.equal(held.destroyed, false);
      assert.equal(pool.torrents.size, 0);
    });
}

test("the log says once that the file took the link's place, and then that its torrent was added with its files",
  BOUND, async (t) => {
    const { pool, lines } = await linkWaits(t, 2);
    askFile(pool);
    askFile(pool);
    await settle();
    assert.equal(replacements(lines).length, 1);
    const [line] = replacements(lines);
    const label = `torrent-pool: [${FILE.infoHash.slice(0, 8)}] `;
    assert.ok(line.startsWith(label), line);
    assert.match(line.slice(label.length), new RegExp("^a \\.torrent file came for a link without metadata after "
      + "\\d+\\.\\ds: the link's torrent is closed and the file is added$"));
    const added = lines.findIndex((other) => other.startsWith(`${label}added: files=1 `));
    assert.ok(added > lines.indexOf(line), lines.join("\n"));
  });

test("the log counts the seconds from the add of the link's torrent, with one decimal", BOUND, async (t) => {
  let now = 5_000;
  t.mock.method(performance, "now", () => now);
  const { pool, lines } = await linkWaits(t);
  now += 12_340;
  askFile(pool);
  await settle();
  assert.match(replacements(lines)[0], / after 12\.3s: /);
});

test("the log says nothing of a replacement when a request joins", BOUND, async (t) => {
  const links = await linkWaits(t, 2);
  links.client.verifying = true;
  await links.link._onMetadata(FILE.bytes);
  askFile(links.pool);
  await settle();
  const files = setUp(t);
  await answersTo([askFile(files.pool), askFile(files.pool)]);
  await answersTo([askLink(files.pool), askFile(files.pool)]);
  assert.deepEqual(replacements([...links.lines, ...files.lines]), []);
});

test("a file reaches the pool from the main thread while a link waits, and both requests get its torrent",
  BOUND, async (t) => {
    const { client, pool } = setUp(t);
    const handles = new Map();
    // The worker's command, which cannot be loaded here: its map of sources over the pool.
    const adapter = new WorkerTorrentPool({}, {
      getTorrent: async ({ sourceKey, sourceType, source }) =>
        handleState.addOrJoin(handles, { sourceKey, sourceType }, () => pool.getTorrent(sourceType, source))
    });
    const requests = [askLink(adapter)];
    await settle();
    requests.push(askFile(adapter));
    assert.deepEqual(await answersTo(requests), [FILES, FILES]);
    assert.equal(client.torrents.length, 1);
  });

const VIEWER = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1,
  request: "contents" });
const SECOND = Object.freeze({ ...VIEWER, page: "second-page", consumer: "second-viewer", revision: 2, generation: 2 });

/** The worker's way in: its source jobs over the pool, what they asked of the pool, and the rows they emitted. */
function jobsOver(t) {
  const made = setUp(t);
  const asked = [];
  const events = [];
  const jobs = createSourceAddJobs({ incarnation: "fake-worker", emit: (row) => events.push(row),
    acquire: (sourceKey, params, options) => {
      asked.push({ sourceType: params.sourceType, options });
      return made.pool.getTorrent(params.sourceType, params.source, { sourceKey, ...options });
    } });
  const add = (sourceType, context, witness) => jobs.add(KEY, context ? [context] : undefined,
    { sourceType, source: sourceType === "torrent" ? FILE.source : LINK }, witness);
  const rows = (event, phase) => events.filter((row) => row.event === event && row.phase === phase);
  return { ...made, jobs, asked, add, rows };
}

test("through the worker's source jobs a file is added over a link that waits, and both get its torrent in one job",
  BOUND, async (t) => {
    const { client, asked, add, rows } = jobsOver(t);
    const link = add("magnet", VIEWER);
    await settle();
    const file = add("torrent", SECOND);
    assert.equal(file, link, "readers compare the promise of the source by identity");
    assert.deepEqual(await answersTo([link, file]), [FILES, FILES]);
    assert.deepEqual(client.torrents, [client.added[1]]);
    assert.deepEqual(asked.map(({ sourceType }) => sourceType), ["magnet", "torrent"]);
    assert.equal(rows("job", "start").length, 1);
    assert.deepEqual(rows("job", "end").map(({ outcome }) => outcome), ["success"]);
    assert.deepEqual(rows("dependency", "satisfy").map(({ page }) => page).sort(), ["page", "second-page"]);
  });

test("through the source jobs a second file and a later link add nothing more", BOUND, async (t) => {
  const { client, asked, add } = jobsOver(t);
  const link = add("magnet");
  await settle();
  client.listening = false;
  const requests = [link, add("torrent")];
  await settle();
  requests.push(add("torrent"), add("magnet"));
  await settle();
  client.listen();
  assert.deepEqual(await answersTo(requests), [FILES, FILES, FILES, FILES]);
  assert.equal(client.added.length, 2);
  assert.deepEqual(asked.map(({ sourceType }) => sourceType), ["magnet", "torrent", "torrent"],
    "a link that joins is not given to the pool");
  assert.deepEqual(await answersTo([add("torrent"), add("magnet")]), [FILES, FILES], "after the torrent is ready");
  assert.equal(client.added.length, 2);
});

test("through the source jobs a file whose add is refused answers both, and the next file is added again",
  BOUND, async (t) => {
    const { client, add, rows } = jobsOver(t);
    const link = add("magnet", VIEWER).catch((error) => error);
    await settle();
    const addAgain = refuseToAdd(client);
    const file = add("torrent", SECOND).catch((error) => error);
    assert.deepEqual(await answersTo([link, file]), ["client is destroyed", "client is destroyed"]);
    assert.deepEqual(rows("job", "end").map(({ outcome }) => outcome), ["failed"]);
    addAgain();
    assert.deepEqual(await answersTo([add("torrent", VIEWER)]), [FILES]);
    assert.equal(rows("job", "start").length, 2);
  });

test("a file acquired over a link that waits is observed as the acquisition of that link", BOUND, async (t) => {
  const { jobs, asked, add } = jobsOver(t);
  const witness = jobs.ipc({ openingContext: VIEWER, openingLink: "first-command" });
  add("magnet", VIEWER, witness).catch(() => {});
  await settle();
  add("torrent", SECOND).catch(() => {});
  await settle();
  assert.ok(asked[0].options.openingResource);
  assert.equal(asked[1].options, asked[0].options);
});

test("an acquisition that throws for a file over a waiting link leaves the link to wait", BOUND, async () => {
  const pending = new Map();
  const link = Promise.withResolvers();
  const jobs = createSourceAddJobs({ incarnation: "fake-worker", emit() {}, pending,
    acquire: (_sourceKey, params) => {
      if (params.sourceType === "torrent") throw new Error("not taken");
      return link.promise;
    } });
  const first = jobs.add(KEY, undefined, { sourceType: "magnet" });
  assert.equal(jobs.add(KEY, undefined, { sourceType: "torrent" }), first);
  await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
  assert.equal(pending.get(KEY), first);
  link.resolve("the torrent");
  assert.equal(await first, "the torrent");
});

test("an acquisition that fails late keeps the resource of the newer one, and a failed source gets a new resource",
  BOUND, async () => {
    const given = [];
    const events = [];
    const jobs = createSourceAddJobs({ incarnation: "fake-worker", emit: (row) => events.push(row),
      acquire: () => new Promise((resolve, reject) => { given.push({ resolve, reject }); }) });
    const resourceNow = () => {
      jobs.cache(KEY, [VIEWER]);
      return events.filter((row) => row.event === "cache").at(-1).resource;
    };
    const old = jobs.add(KEY, [VIEWER], { sourceType: "magnet" }).catch(() => {});
    jobs.forget(KEY);
    const fresh = jobs.add(KEY, [VIEWER], { sourceType: "magnet" }).catch(() => {});
    const resource = resourceNow();
    given[0].reject(new Error("late"));
    await old;
    await settle();
    assert.equal(resourceNow(), resource);
    given[1].reject(new Error("the disk is full"));
    await fresh;
    await settle();
    assert.notEqual(resourceNow(), resource);
  });

test("the file's torrent that takes a link's place is given everything an added torrent is given", BOUND, async (t) => {
  const given = new Map();
  const client = new ClientStandIn((torrent) => {
    const methods = { _drain() { this.drained += 1; }, removePeer() {}, addPeer() {}, _addPeer() {} };
    given.set(torrent, methods);
    Object.assign(torrent, methods, { _queue: [], _numConns: 1, drained: 0 });
  });
  client.maxConns = 1;
  const { pool } = poolOver(t, client);
  askLink(pool);
  await settle();
  client.listening = false;
  askFile(pool);
  await settle();
  const replacement = client.added[1];
  assert.ok(Object.hasOwn(replacement, "_onMetadata"), "its description is compared before it is taken");
  replacement._drain();
  assert.equal(replacement.drained, 0, "no dial is started at the connection limit");
  for (const name of ["removePeer", "addPeer", "_addPeer"]) {
    assert.notEqual(replacement[name], given.get(replacement)[name], `${name} is wrapped`);
  }
  assert.notEqual(replacement._queue.push, Array.prototype.push, "the dial queue is measured");
  replacement.infoBuffer = Buffer.from("d4:name4:filme");
  const setMetadata = () => {};
  const exchange = Object.assign(new EventEmitter(), { setMetadata, _metadataComplete: true,
    metadata: Buffer.from(replacement.infoBuffer) });
  replacement.emit("wire", Object.assign(new EventEmitter(), { ut_metadata: exchange }));
  assert.notEqual(exchange.setMetadata, setMetadata, "a wrong description from a peer is refused");
  assert.equal(exchange.metadata, replacement.infoBuffer, "one description is kept for all peers");
});
