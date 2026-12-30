/**
 * @file The metadata a magnet receives is compared with its own hashes before anything is built from it, and a request
 * that waits for a torrent is answered when the torrent ends before it is ready (torrent-tv/meta#588).
 *
 * `getTorrent` runs over the stand-in client of helpers/torrent-client.js: no torrent client, tracker or torrent is
 * created.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import parseTorrent from "parse-torrent";

import { createActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { handleApiSourceFilesGet } from "../../routes/api/sources/files/get.js";
import { demandFor } from "../../services/torrent/download/registry.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { logger } from "../../utils/logger.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { ClientStandIn, TorrentStandIn, poolOver } from "./helpers/torrent-client.js";
import { connectPeer, descriptionOf } from "./helpers/metadata-peer.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";
import { settle } from "./helpers/wait.js";
import { assertProblem } from "./helpers/problem-answers.js";

/** A backstop: every check waits for an event, never for this time. */
const BOUND = { timeout: 10_000 };

const AGREES = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
const DISAGREES = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(3) });
const SAID = "states 100 bytes in pieces of 64, which is 2 pieces, and holds 3 piece hashes";
const magnetOf = ({ infoHash }) => `magnet:?xt=urn:btih:${infoHash}`;

/** The next torrent the client adds. */
const nextAdded = (client) => new Promise((resolve) => { client.once("added", resolve); });

/**
 * What a request is answered: the torrent or the error, or "not answered" when the torrent has closed and the work
 * its end started is done.
 */
function answerOf(request, torrent) {
  const closed = new Promise((resolve) => {
    if (torrent.destroyed) resolve();
    else torrent.once("close", resolve);
  }).then(() => new Promise((resolve) => { setImmediate(resolve); }));
  return Promise.race([request.catch((error) => error), closed.then(() => "not answered")]);
}

/** Ask for `file` by magnet and give the added torrent `metadata`; `torrent` is null when nothing was added. */
async function openWith(pool, client, file, metadata) {
  const adding = nextAdded(client);
  const request = pool.getTorrent("magnet", magnetOf(file));
  const known = request.then((answer) => ({ answer }), (answer) => ({ answer }));
  const torrent = await Promise.race([adding, known]);
  if (!(torrent instanceof TorrentStandIn)) return { torrent: null, answer: torrent.answer };
  const answering = answerOf(request, torrent);
  torrent._onMetadata(metadata);
  return { torrent, answer: await answering };
}

const FORMS = {
  "as bytes": async (file) => file.bytes,
  "already parsed": async (file) => parseTorrent(file.bytes)
};

for (const [form, metadataOf] of Object.entries(FORMS)) {
  test(`metadata that disagrees with its hashes, ${form}, builds nothing and ends the torrent`,
    { ...BOUND }, async (t) => {
      const client = new ClientStandIn();
      const { pool } = poolOver(t, client);
      const { torrent } = await openWith(pool, client, DISAGREES, await metadataOf(DISAGREES));
      assert.deepEqual(torrent.builtFrom, []);
      assert.equal(torrent.destroyed, true);
    });

  test(`a request whose metadata disagrees with its hashes, ${form}, is answered with both numbers`,
    { ...BOUND }, async (t) => {
      const client = new ClientStandIn();
      const { pool } = poolOver(t, client);
      const { answer } = await openWith(pool, client, DISAGREES, await metadataOf(DISAGREES));
      assert.ok(answer instanceof Error, `answered with ${answer}`);
      assert.ok(answer.message.includes(SAID), answer.message);
    });

  test(`a request whose metadata agrees with its hashes, ${form}, is answered with the torrent`, BOUND, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const { torrent, answer } = await openWith(pool, client, AGREES, await metadataOf(AGREES));
    assert.equal(answer, torrent);
    assert.deepEqual(torrent.files.map(({ length }) => length), [100]);
    assert.equal(torrent.listenerCount("error"), 1, "the pool listens on; the answered request no more");
  });
}

test("the log names the torrent whose metadata is refused, and both numbers", { ...BOUND }, async (t) => {
  const client = new ClientStandIn();
  const { pool, lines } = poolOver(t, client);
  await openWith(pool, client, DISAGREES, DISAGREES.bytes);
  const died = lines.filter((line) => line.includes("died:"));
  assert.equal(died.length, 1);
  assert.ok(died[0].startsWith(`torrent-pool: [${DISAGREES.infoHash.slice(0, 8)}] died: `), died[0]);
  assert.ok(died[0].includes(SAID), died[0]);
});

test("a file list whose metadata is refused is answered that it could not be loaded, with the reason",
  BOUND, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const reply = fastifyReply();
    const adding = nextAdded(client);
    const listing = handleApiSourceFilesGet({ params: { sourceKey: "film" }, query: {} }, reply, {
      sourceRegistry: { get: () => ({ sourceType: "magnet", source: magnetOf(DISAGREES) }) },
      torrentPool: pool
    });
    const torrent = await adding;
    const answering = answerOf(listing, torrent);
    torrent._onMetadata(DISAGREES.bytes);
    await answering;
    assert.equal(reply.status, 502);
    assertProblem(reply.body, 502);
    assert.ok(reply.body.detail.startsWith("Could not load torrent metadata: "), reply.body.detail);
    assert.ok(reply.body.detail.includes(SAID), reply.body.detail);
  });

test("a magnet asked for again after a refusal is added again and answered the same", { ...BOUND }, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const first = await openWith(pool, client, DISAGREES, DISAGREES.bytes);
  const second = await openWith(pool, client, DISAGREES, DISAGREES.bytes);
  assert.equal(client.added.length, 2);
  assert.ok(second.answer instanceof Error, `answered with ${second.answer}`);
  assert.equal(second.answer.message, first.answer.message);
  assert.equal(client.listenerCount("error"), 0, "an answered request listens to the client no more");
});

test("metadata received as bytes is passed on parsed", { ...BOUND }, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const { torrent } = await openWith(pool, client, AGREES, AGREES.bytes);
  assert.deepEqual(torrent.builtFrom.map(({ infoHash }) => infoHash), [AGREES.infoHash]);
});

test("metadata received parsed is passed on as it is", BOUND, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const parsed = await parseTorrent(AGREES.bytes);
  const { torrent } = await openWith(pool, client, AGREES, parsed);
  assert.equal(torrent.builtFrom.length, 1);
  assert.equal(torrent.builtFrom[0], parsed);
});

test("a torrent added from its file is built from itself", BOUND, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const torrent = await pool.getTorrent("torrent", AGREES.source);
  assert.equal(torrent, client.added[0]);
  assert.equal(torrent.builtFrom[0], torrent);
});

test("a torrent file that disagrees with its hashes is not added", { ...BOUND }, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const request = pool.getTorrent("torrent", DISAGREES.source).catch((error) => error);
  const answer = await Promise.race([request, nextAdded(client)]);
  assert.equal(client.added.length, 0);
  assert.ok(answer.message.includes(SAID), answer.message);
});

test("bytes that do not parse reach the library as they came, and the request is answered with its error",
  { ...BOUND }, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const bytes = Buffer.from("d4:infod4:name4:Filmee");
    const { torrent, answer } = await openWith(pool, client, AGREES, bytes);
    assert.equal(torrent.builtFrom.length, 1);
    assert.equal(torrent.builtFrom[0], bytes);
    assert.ok(answer instanceof Error, `answered with ${answer}`);
    assert.match(answer.message, /info\.pieces|piece length/);
  });

test("a request is answered when its torrent ends with an error while it waits for metadata, and the next adds it again",
  { ...BOUND }, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const adding = nextAdded(client);
    const request = pool.getTorrent("magnet", magnetOf(AGREES));
    const torrent = await adding;
    const ended = new Error("the disk is full");
    const answering = answerOf(request, torrent);
    torrent._destroy(ended);
    assert.equal(await answering, ended);
    const again = await openWith(pool, client, AGREES, AGREES.bytes);
    assert.equal(again.answer, again.torrent);
    assert.equal(client.added.length, 2);
  });

test("a torrent that ends with an error before it is ready leaves no demand and watches no wire", BOUND, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const adding = nextAdded(client);
  const request = pool.getTorrent("magnet", magnetOf(AGREES));
  const torrent = await adding;
  const demand = demandFor(torrent);
  const early = new EventEmitter();
  torrent.emit("wire", early);
  assert.equal(early.listenerCount("unchoke"), 1, "the tail repeat watches a wire while the torrent lives");

  torrent._destroy(new Error("the disk is full"));
  await assert.rejects(request);

  assert.equal(early.listenerCount("unchoke"), 0);
  const late = new EventEmitter();
  torrent.emit("wire", late);
  assert.equal(late.listenerCount("unchoke"), 0);
  assert.notEqual(demandFor(torrent), demand, "what was stated for the torrent is forgotten");
});

test("metadata that is a bare infohash of 20 bytes builds nothing, and the request is answered with an error", BOUND,
  async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const { torrent, answer } = await openWith(pool, client, AGREES, Buffer.from(AGREES.infoHash, "hex"));
    assert.deepEqual(torrent.builtFrom, []);
    assert.equal(torrent.destroyed, true);
    assert.ok(answer instanceof Error, `answered with ${answer}`);
  });

test("a copy of the metadata that disagrees does not end a torrent that took another copy while it was parsed", BOUND,
  async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const good = await parseTorrent(AGREES.bytes);
    const adding = nextAdded(client);
    const request = pool.getTorrent("magnet", magnetOf(AGREES));
    const torrent = await adding;
    const parsing = torrent._onMetadata(DISAGREES.bytes);
    await torrent._onMetadata(good);
    await parsing;
    assert.equal(torrent.destroyed, false);
    assert.equal(await request, torrent);
  });

test("metadata that comes after the torrent is ready changes nothing", BOUND, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const { torrent, answer } = await openWith(pool, client, AGREES, AGREES.bytes);
  await torrent._onMetadata(await parseTorrent(DISAGREES.bytes));
  assert.equal(torrent.destroyed, false);
  assert.equal(torrent.builtFrom.length, 1);
  assert.equal(answer, torrent);
});

test("metadata that comes after the torrent has ended is not looked at", BOUND, async (t) => {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const adding = nextAdded(client);
  pool.getTorrent("magnet", magnetOf(AGREES)).catch(() => {});
  const torrent = await adding;
  torrent.destroy();
  await torrent._onMetadata(await parseTorrent(DISAGREES.bytes));
  assert.deepEqual(torrent.builtFrom, []);
});

test("a second request for a link that waits is answered with the torrent of the first, and nothing is added", BOUND,
  async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const adding = nextAdded(client);
    const first = pool.getTorrent("magnet", magnetOf(AGREES));
    const torrent = await adding;
    const second = pool.getTorrent("magnet", magnetOf(AGREES));
    await settle();
    torrent._onMetadata(AGREES.bytes);
    assert.equal(await first, torrent);
    assert.equal(await second, torrent);
    assert.equal(client.added.length, 1);
  });

/** As long as the description of {@link AGREES}, with another name, so with another infohash. */
const OTHER = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info: { name: "Fake" } });
const AC11 = BOUND;

/** Ask for {@link AGREES} by magnet; `connect` adds a peer that has `file`. */
async function waitForPeers(t) {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const adding = nextAdded(client);
  const request = pool.getTorrent("magnet", magnetOf(AGREES));
  // Awaited by a check that ends the wait; the others leave it open.
  request.catch(() => {});
  const torrent = await adding;
  const connect = (file, address) =>
    connectPeer(torrent, { infoHash: AGREES.infoHash, size: descriptionOf(file).length, address });
  return { request, torrent, connect };
}

const refusals = () => logger.warn.mock.calls.map(({ arguments: [line] }) => line).filter((line) => line.includes("refused"));

test("a peer's wrong description ends nothing, and the right one of another answers the request", BOUND, async (t) => {
  const { request, torrent, connect } = await waitForPeers(t);
  const wrong = connect(DISAGREES);
  wrong.send(descriptionOf(DISAGREES));
  await wrong.settled();
  assert.deepEqual(torrent.builtFrom, []);
  assert.equal(torrent.destroyed, false);
  connect(AGREES).send(descriptionOf(AGREES));
  assert.equal(await request, torrent);
  assert.deepEqual(torrent.builtFrom.map(({ infoHash }) => infoHash), [AGREES.infoHash]);
});

test("a magnet's torrent is built from the description compared, not from what comes meanwhile", AC11, async (t) => {
  const { request, torrent, connect } = await waitForPeers(t);
  const peer = connect(AGREES);
  peer.send(descriptionOf(AGREES));
  peer.send(descriptionOf(OTHER));
  assert.equal(await request, torrent);
  assert.deepEqual(torrent.builtFrom.map(({ infoHash }) => infoHash), [AGREES.infoHash]);
  assert.deepEqual(refusals(), []);
});

test("the log names both infohashes and the peer of each refused description, and whether it is asked again", AC11,
  async (t) => {
    const { connect } = await waitForPeers(t);
    const peer = connect(OTHER, "192.0.2.7");
    for (let time = 0; time < 2; time += 1) {
      peer.send(descriptionOf(OTHER));
      await peer.settled();
    }
    const line = `torrent-pool: [${AGREES.infoHash.slice(0, 8)}] refused a description from peer 192.0.2.7: ` +
      `its infohash is ${OTHER.infoHash}, the link's is ${AGREES.infoHash}; `;
    assert.deepEqual(refusals(), [`${line}asked again`, `${line}not asked again on this connection`]);
  });

test("the log has two lines for a connection whose peer goes on sending wrong descriptions", BOUND,
  async (t) => {
    const { connect } = await waitForPeers(t);
    const peer = connect(OTHER);
    for (let time = 0; time < 4; time += 1) {
      peer.send(descriptionOf(OTHER));
      await peer.settled();
      peer.shake();
    }
    assert.deepEqual(refusals().map((line) => line.split("; ").at(-1)), ["asked again", "not asked again on this connection"]);
  });

test("the log line of a refused description holds the peer's address escaped", AC11, async (t) => {
  const { connect } = await waitForPeers(t);
  const peer = connect(OTHER, "192.0.2.7\n\u001b[2J");
  peer.send(descriptionOf(OTHER));
  await peer.settled();
  const lines = refusals();
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(" from peer 192.0.2.7\\u000a\\u001b[2J: its infohash is "), JSON.stringify(lines[0]));
});

function tracedWorker(file) {
  const events = [];
  let tick = 60;
  const now = () => tick;
  const stream = createActualTrace({ producer: "worker", incarnation: "fake-swarm-worker", now, emit: row => events.push(row) });
  return { events, at: value => { tick = value; }, waitTrace: {
    trace: true, sourceKey: `torrent:${file.infoHash}`, emitWaitTrace() {}, openingTrace: { stream, now },
    openingContext: Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1, request: "contents" })
  } };
}

test("accepted magnet metadata with no event argument counts the actual files without inventing a first peer", { timeout: 5000 }, async t => {
  const file = torrentFile({ files: [fileEntry("private-media.mkv", 72), fileEntry("private-media.srt", 10)],
    pieceLength: 64, pieces: hashes(2) });
  const { events, at, waitTrace } = tracedWorker(file);
  let discovery = 0;
  const client = new ClientStandIn(torrent => {
    torrent._startDiscovery = () => { discovery++; return true; };
  });
  const { pool } = poolOver(t, client);
  const added = nextAdded(client);
  const answer = pool.getTorrent("magnet", magnetOf(file), waitTrace);
  const torrent = await added;
  assert.equal(torrent.files.length, 0, "pre-metadata fixture has no file list");
  at(70);
  torrent._startDiscovery();
  const early = events.slice();
  at(109);
  await torrent._onMetadata(file.bytes);
  assert.equal(await answer, torrent);
  assert.equal(discovery, 1, "observation does not call discovery");
  assert.deepEqual(torrent.files.map(value => value.length), [72, 10]);
  assert.deepEqual(torrent.wires, []);

  assert.ok(early.some(row => row.row === "W3" && row.reason === "first-peer-pending"), "v2 records the pending first-wire wait");
  assert.ok(!early.some(row => row.row === "W4" && row.event === "opening-work" && row.unit === "files" &&
    (row.total !== undefined || row.done !== undefined || row.remaining !== undefined)));
  assert.ok(events.some(row => row.row === "W4" && row.event === "opening-work" && row.unit === "files" &&
    (row.total === 2 || row.done === 2) && row.at === 109), "authoritative torrent files, not a fictional event payload");
  assert.ok(!events.some(row => row.row === "W3" && (row.mark === "wire-first" ||
    row.event === "opening-work" && [row.done, row.total, row.remaining, row.activeMs].some(amount => amount !== undefined))));
  const observed = events.filter(row => row.event.startsWith("opening-"));
  for (const row of observed) assert.equal(validateActualTrace(row), null);
  assert.doesNotMatch(JSON.stringify(observed), /private-media/);
});

test("startup bitfield verification observes the actual first batch and the later dispatched fallback separately", { timeout: 5000 }, async t => {
  const file = torrentFile({ length: 141, pieceLength: 64, pieces: hashes(3) });
  const { events, at, waitTrace } = tracedWorker(file);
  const checks = [];
  const calls = [];
  const client = new ClientStandIn(torrent => {
    // The pinned library's bitfield path calls the sample hash batch; an
    // invalidated sample schedules a second, wider batch only in its callback.
    // These fakes expose when hashing callbacks are dispatched and settled.
    torrent._verifyPieces = done => torrent._verifyPiecesUsingBitfield(done);
    torrent._verifyPiecesUsingBitfield = done => torrent._verifyPiecesUsingHash([1], (error, valid) => {
      if (error || valid) return done(error);
      return torrent._verifyPiecesUsingHash([0, 1, 2], done);
    });
    torrent._verifyPiecesUsingHash = (pieces, done) => {
      calls.push(pieces);
      let waiting = pieces.length;
      let allValid = true;
      for (const index of pieces) torrent._verifyPiece(index, (error, valid) => {
        if (error) return done(error);
        allValid &&= valid;
        if (--waiting === 0) done(null, allValid);
      });
    };
    torrent._verifyPiece = (piece, done) => { checks.push({ piece, done }); };
  });
  const { pool } = poolOver(t, client);
  const added = nextAdded(client);
  const answer = pool.getTorrent("magnet", magnetOf(file), waitTrace);
  const torrent = await added;

  at(90);
  const verified = Promise.withResolvers();
  torrent._verifyPieces(verified.resolve);
  assert.deepEqual(calls, [[1]]);
  const sampleOnly = events.slice();

  at(114);
  checks[0].done(null, false);
  assert.deepEqual(calls, [[1], [0, 1, 2]]);
  const fallbackStarted = events.slice();
  at(120);
  checks[2].done(null, true);
  at(125);
  checks[1].done(null, true);
  const fallbackNotDone = events.slice();
  at(130);
  checks[3].done(null, true);
  assert.equal(await verified.promise, null);
  await torrent._onMetadata(file.bytes);
  assert.equal(await answer, torrent);

  const work = rows => rows.filter(row => row.row === "W5" && row.event === "opening-work" && row.unit === "pieces");
  const sample = work(sampleOnly).find(row => row.total === 1);
  assert.ok(sample, "only the one check actually dispatched from the bitfield is known at the first cut");
  assert.ok(!work(sampleOnly).some(row => row.total > 1 || row.done > 0));
  const fallback = work(fallbackStarted).find(row => row.total === 3);
  assert.ok(fallback, "the fallback becomes a known workload only when it is actually dispatched");
  assert.notEqual(fallback.op, sample.op, "the second physical batch keeps its own identity");
  assert.equal(fallback.at, 114);
  assert.ok(!work(fallbackNotDone).some(row => row.op === fallback.op && row.done === 3));
  assert.ok(work(events).some(row => row.op === fallback.op && row.done === 3 && row.total === 3 &&
    row.remaining === 0 && row.at === 130));
  const workerVerification = events.filter(row => row.row === "W5" && row.event === "opening-work");
  assert.ok(workerVerification.some(row => row.reason === "mixed-service"), "callback elapsed covers mixed disk and CPU work");
  assert.ok(workerVerification.every(row => row.activeMs === undefined),
    "the real 24ms sample and 16ms fallback elapsed windows do not measure active service");
});

test("same-request-text worker demands attach only to eligible physical phases", { timeout: 5000 }, async t => {
  const file = torrentFile({ files: [fileEntry("private-clip.mkv", 70), fileEntry("private-clip.srt", 12)],
    pieceLength: 64, pieces: hashes(2) });
  const events = [];
  let tick = 60;
  const at = value => { tick = value; };
  const sourceKey = `torrent:${file.infoHash}`;
  const first = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1, request: "contents" });
  const second = Object.freeze({ ...first, page: "second-page", consumer: "second-viewer", revision: 2, generation: 2 });
  const checks = [];
  let discoveries = 0;
  const client = new ClientStandIn(torrent => {
    torrent._startDiscovery = () => { discoveries++; return true; };
    torrent._verifyPieces = done => torrent._verifyPiecesUsingHash([0, 1], done);
    torrent._verifyPiecesUsingHash = (pieces, done) => {
      let left = pieces.length;
      for (const piece of pieces) torrent._verifyPiece(piece, error => { if (--left === 0) done(error); });
    };
    torrent._verifyPiece = (piece, done) => { checks.push({ piece, done }); };
  });
  const { pool } = poolOver(t, client);
  const owner = createSourceAddJobs({ incarnation: "fake-swarm-worker", now: () => tick, emit: row => events.push(row),
    acquire: (key, params, observation) => pool.getTorrent(params.type, params.source, {
      trace: true, sourceKey: key, emitWaitTrace() {}, ...observation
    }) });
  const added = nextAdded(client);
  const witness = owner.ipc?.({ openingContext: first, openingLink: "actual-first-command" });
  const answer = owner.add(sourceKey, [first], { type: "magnet", source: magnetOf(file) }, witness);
  const torrent = await added;
  at(65);
  torrent._startDiscovery();
  const onlyFirst = events.slice();
  at(70);
  owner.attach(sourceKey, second);
  at(75);
  const { wire } = connectPeer(torrent, { infoHash: file.infoHash, size: descriptionOf(file).length });
  assert.equal(torrent.wires[0], wire);
  const beforeDetach = events.slice();
  at(80);
  owner.detach(sourceKey, first);
  at(90);
  const verified = Promise.withResolvers();
  torrent._verifyPieces(verified.resolve);
  assert.deepEqual(checks.map(check => check.piece), [0, 1]);
  at(115);
  checks[0].done(null, true);
  at(120);
  checks[1].done(null, true);
  assert.equal(await verified.promise, null);
  at(130);
  await torrent._onMetadata(file.bytes);
  assert.equal(await answer, torrent);
  assert.deepEqual([client.added.length, discoveries, torrent.wires.length, torrent.files.length], [1, 1, 1, 2]);
  owner.reply?.(witness);

  const scopeOf = ({ request: _request, ...scope }) => scope;
  const sameAssociation = (row, context) => row.request === context.request &&
    Object.entries(scopeOf(context)).every(([name, value]) => row.scope?.[name] === value);
  const observed = events.filter(row => row.event.startsWith("opening-") && ["W2", "W3", "W4", "W5"].includes(row.row));
  for (const row of observed) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
  const operationAt = (rows, label, time, selector) => {
    const fact = rows.find(row => row.row === label && row.at === time && selector(row));
    assert.ok(fact, `actual ${label} owner operation emitted at ${time}`);
    return fact;
  };
  const linksTo = (rows, fact, context) => rows.filter(row => row.event === "opening-link" && row.row === fact.row &&
    ["attach", "retain", "satisfy"].includes(row.phase) && row.op === fact.op && row.resource === fact.resource && sameAssociation(row, context));
  const discovery = operationAt(onlyFirst, "W2", 65, row => row.event === "opening-op");
  const peer = operationAt(beforeDetach, "W3", 75, row => row.event === "opening-op" && row.mark === "wire-first");
  const verify = operationAt(events, "W5", 120, row => row.event === "opening-work" && row.unit === "pieces" && row.done === 2);
  const metadata = operationAt(events, "W4", 130, row => row.event === "opening-work" && row.unit === "files" && row.done === 2);
  assert.equal(new Set([discovery, peer, verify, metadata].map(row => row.op)).size, 4,
    "one shared source is not an alias for four physical operation identities");
  assert.equal(new Set(events.map(row => `${row.incarnation}:${row.sequence}`)).size, events.length,
    "the source bracket and physical operations share one sequenced worker stream");
  assert.ok(linksTo(onlyFirst, discovery, first).length > 0);
  assert.deepEqual(linksTo(onlyFirst, discovery, second), [], "discovery must not attach to a future consumer");
  assert.ok(linksTo(beforeDetach, peer, first).length > 0);
  assert.ok(linksTo(beforeDetach, peer, second).length > 0, "the second actual demand shares the same first wire");
  for (const fact of [verify, metadata]) {
    assert.ok(linksTo(events, fact, second).length > 0, `${fact.row} has the exact still-eligible demand`);
    assert.ok(!linksTo(events, fact, first).some(row => row.at > 80), `${fact.row} cannot later furnish proof for the detached demand`);
  }
  assert.ok(observed.some(row => row.event === "opening-state" && row.row === "W3" && row.reason === "first-peer-pending" &&
    row.at < 75 && sameAssociation(row, first)), "the first logical requester has its own pending first-wire evidence");
  assert.ok(observed.some(row => row.event === "opening-state" && row.row === "W4" && row.reason === "metadata-pending" &&
    row.at >= 75 && row.at < 130 && sameAssociation(row, second)), "the later requester has its own still-pending metadata evidence");
  assert.ok(!observed.some(row => row.event === "opening-state" && row.at > 80 && sameAssociation(row, first)),
    "an explicitly detached scope cannot be given current waiter state");
  const ipc = events.filter(row => row.event === "opening-witness" && row.row === "W1" && row.link === "actual-first-command");
  assert.deepEqual(ipc.map(row => row.phase), ["ipc-accept", "ipc-reply"]);
  assert.ok(ipc.every(row => sameAssociation(row, first)), "one existing accepted command retains its own original bracket");
  assert.deepEqual([ipc[0].op, ipc[0].resource], [ipc[1].op, ipc[1].resource]);
  assert.ok([discovery, peer, verify, metadata].every(row => ipc[0].sequence < row.sequence && row.sequence < ipc[1].sequence),
    "the physical phases remain within the original accepted command, not the timestamp of a later requester");
});

// A metadata message that cannot be processed (torrent-tv/meta#588, AC 12).

const droppedLines = () =>
  logger.warn.mock.calls.map(({ arguments: [line] }) => line).filter((line) => line.includes("dropped a metadata message"));

/** The line for the empty message, with the reason `ut_metadata` itself gives for it. */
function droppedLine(address) {
  const bare = connectPeer(Object.assign(new EventEmitter(), { wires: [] }), { infoHash: AGREES.infoHash, size: 1 });
  try {
    bare.sendRaw(Buffer.alloc(0));
  } catch (error) {
    return `torrent-pool: [${AGREES.infoHash.slice(0, 8)}] dropped a metadata message from peer ${address} that ` +
      `cannot be processed: ${error.message}; more of them on this connection are not logged`;
  }
  return assert.fail("an empty message can be processed");
}

test("the log names a dropped metadata message once for a connection, with the peer's address escaped",
  { ...BOUND }, async (t) => {
    const { connect } = await waitForPeers(t);
    const peer = connect(AGREES, "192.0.2.7\n\u001b[2J");
    peer.sendRaw(Buffer.alloc(0));
    peer.sendRaw(Buffer.alloc(0));
    assert.deepEqual(droppedLines(), [droppedLine("192.0.2.7\\u000a\\u001b[2J")]);
  });

test("the right description of a peer whose message was dropped answers the request", { ...BOUND },
  async (t) => {
    const { request, torrent, connect } = await waitForPeers(t);
    const peer = connect(AGREES);
    peer.sendRaw(Buffer.alloc(0));
    peer.send(descriptionOf(AGREES));
    assert.equal(await request, torrent);
  });

test("a torrent added from its file drops and logs such a message, and its wire answers a request",
  { ...BOUND }, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const adding = nextAdded(client);
    const request = pool.getTorrent("torrent", AGREES.source);
    const torrent = await adding;
    await request;
    const size = descriptionOf(AGREES).length;
    const peer = connectPeer(torrent, { infoHash: AGREES.infoHash, size, address: "192.0.2.7" });
    await peer.exchange.setMetadata(AGREES.bytes);
    peer.sendRaw(Buffer.alloc(0));
    assert.deepEqual(droppedLines(), [droppedLine("192.0.2.7")]);
    peer.request(0);
    assert.equal(peer.sent.at(-1).total_size, size);
  });

/**
 * The peer's extended handshake names `ut_metadata` with 0. `bittorrent-protocol` 4.1.21 (`index.js:920-932`, `603-615`)
 * then maps it to 0, gives the extension no handshake and throws on a message for it. Returns what maps it again.
 */
function withdraw({ wire }) {
  const { extended } = wire;
  wire.peerExtendedHandshake = { m: { ut_metadata: 0 } };
  wire.peerExtendedMapping.ut_metadata = 0;
  wire.extended = () => { throw new Error("Unrecognized extension: ut_metadata"); };
  return () => {
    wire.peerExtendedMapping.ut_metadata = 1;
    wire.extended = extended;
  };
}

test("a wrong description of a peer that withdrew ut_metadata is logged once, as not asked again, and is read past",
  { ...BOUND }, async (t) => {
    const unhandled = [];
    const note = (reason) => { unhandled.push(reason.message); };
    process.on("unhandledRejection", note);
    t.after(() => { process.off("unhandledRejection", note); });
    const { connect } = await waitForPeers(t);
    const peer = connect(DISAGREES);
    const restore = withdraw(peer);
    peer.send(descriptionOf(DISAGREES));
    await peer.settled();
    assert.deepEqual(unhandled, []);
    assert.equal(refusals().length, 1);
    assert.ok(refusals()[0].endsWith("; not asked again on this connection"), refusals()[0]);
    restore();
    peer.request(0);
    assert.deepEqual(peer.sent.at(-1), { msg_type: 2, piece: 0 }, "the next message was read");
  });

test("a peer whose later handshake leaves ut_metadata out withdraws nothing and is asked again", { ...BOUND },
  async (t) => {
    const { connect } = await waitForPeers(t);
    const peer = connect(DISAGREES);
    // The name left out keeps its mapping, so the extension is given the handshake.
    peer.wire.peerExtendedHandshake = { m: {} };
    peer.exchange.onExtendedHandshake(peer.wire.peerExtendedHandshake);
    const asked = peer.sent.length;
    peer.send(descriptionOf(DISAGREES));
    await peer.settled();
    assert.equal(refusals().length, 1);
    assert.ok(refusals()[0].endsWith("; asked again"), refusals()[0]);
    assert.deepEqual(peer.sent.slice(asked), [{ msg_type: 0, piece: 0 }]);
  });

test("nothing more is asked of a wire that withdrew ut_metadata, though it maps it again", { ...BOUND },
  async (t) => {
    const { connect } = await waitForPeers(t);
    const peer = connect(DISAGREES);
    const restore = withdraw(peer);
    peer.send(descriptionOf(DISAGREES));
    await peer.settled();
    restore();
    const asked = peer.sent.length;
    peer.reject(0);
    peer.exchange.fetch();
    assert.equal(peer.sent.length, asked);
  });

// A handshake repeated while the description is asked for (torrent-tv/meta#588, AC 13).

/** Piece hashes enough for a description of three pieces of 16,384 bytes. */
const LONG = torrentFile({ length: 2_000 * 16_384, pieceLength: 16_384, pieces: hashes(2_000) });

test("a peer that repeats its handshake between two pieces answers the request, and the log says so once",
  { ...BOUND }, async (t) => {
    const client = new ClientStandIn();
    const { pool } = poolOver(t, client);
    const adding = nextAdded(client);
    const request = pool.getTorrent("magnet", magnetOf(LONG));
    request.catch(() => {});
    const torrent = await adding;
    const description = descriptionOf(LONG);
    const peer = connectPeer(torrent,
      { infoHash: LONG.infoHash, size: description.length, address: "192.0.2.7\n\u001b[2J" });
    peer.sendPiece(description, 0);
    peer.shake();
    peer.shake();
    peer.sendPiece(description, 1);
    peer.sendPiece(description, 2);
    await peer.settled();
    assert.deepEqual(torrent.builtFrom.map(({ infoHash }) => infoHash), [LONG.infoHash]);
    assert.deepEqual(refusals(), []);
    assert.equal(await request, torrent);
    const lines = logger.info.mock.calls.map(({ arguments: [line] }) => line)
      .filter((line) => line.includes("repeated its extended handshake"));
    assert.deepEqual(lines, [
      `torrent-pool: [${LONG.infoHash.slice(0, 8)}] peer 192.0.2.7\\u000a\\u001b[2J repeated its extended handshake ` +
      "while its description is asked for: the 3 piece(s) are not asked for again; more repeats on this connection " +
      "are not logged"
    ]);
  });
