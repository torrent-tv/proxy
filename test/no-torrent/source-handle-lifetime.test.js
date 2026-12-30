import test from "node:test";
import assert from "node:assert/strict";
import { WorkerTorrentPool } from "../../services/torrent/worker/pool-adapter.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";
import { settle } from "./helpers/wait.js";

const hash = "0123456789012345678901234567890123456789";
const magnet = `magnet:?xt=urn:btih:${hash}`;
const sourceKey = `torrent:${hash}`;

test("concurrent source metadata requests share the fake worker result", async () => {
  let calls = 0, resolve;
  const result = new Promise(done => { resolve = done; });
  const pool = new WorkerTorrentPool({}, { getTorrent: () => { calls++; return result; } });
  const first = pool.getTorrent("magnet", magnet);
  const second = pool.getTorrent("magnet", magnet);
  await new Promise(done => setImmediate(done));
  assert.equal(calls, 1);
  const handle = { infoHash: hash, files: [] };
  resolve(handle);
  assert.equal(await first, handle);
  assert.equal(await second, handle);
  assert.equal(pool.knownTorrent(sourceKey), handle);
  pool.forget(sourceKey);
  assert.equal(pool.knownTorrent(sourceKey), null);
});

test("forgotten metadata cannot overwrite a newly resolved source handle", async () => {
  let resolveOld, calls = 0;
  const old = new Promise(resolve => { resolveOld = resolve; });
  const fresh = { infoHash: hash, files: [{ name: "new" }] };
  const pool = new WorkerTorrentPool({}, { getTorrent: async () => ++calls === 1 ? old : fresh });
  const first = pool.getTorrent("magnet", magnet);
  const rejected = assert.rejects(first, { code: "SOURCE_FORGOTTEN" });
  await new Promise(done => setImmediate(done));
  pool.forget(sourceKey);
  assert.equal(await pool.getTorrent("magnet", magnet), fresh);
  resolveOld({ infoHash: hash, files: [{ name: "obsolete" }] });
  await rejected;
  assert.equal(pool.knownTorrent(sourceKey), fresh);
});

/** A backstop: every check waits for an answer the check itself gives, never for this time. */
const BOUND = { timeout: 10_000 };

const FILM = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
const FILM_KEY = `torrent:${FILM.infoHash}`;
const HANDLE = { infoHash: FILM.infoHash, files: [{ name: "Film" }] };

/** The adapter over a fake worker whose answers the check gives; `ask` gives the handle or the error. */
function adapterOverFake() {
  const sent = [];
  const outcomes = [];
  const pool = new WorkerTorrentPool({ onObserved: ({ outcome }) => { outcomes.push(outcome); } }, {
    getTorrent: ({ sourceType }) => new Promise((resolve, reject) => { sent.push({ sourceType, resolve, reject }); })
  });
  const ask = async (sourceType) => {
    const source = sourceType === "torrent" ? FILM.source : `magnet:?xt=urn:btih:${FILM.infoHash}`;
    const answer = pool.getTorrent(sourceType, source).catch((error) => error);
    await settle();
    return { answer };
  };
  return { pool, sent, outcomes, ask, sentTypes: () => sent.map(({ sourceType }) => sourceType) };
}

test("the first file asked for while a link waits is sent to the worker; a later file and a link join", BOUND,
  async () => {
    const { pool, sent, outcomes, ask, sentTypes } = adapterOverFake();
    const asked = [await ask("magnet"), await ask("torrent"), await ask("torrent"), await ask("magnet")];
    assert.deepEqual(sentTypes(), ["magnet", "torrent"]);
    sent[1].resolve({ ...HANDLE });
    sent[0].resolve(HANDLE);
    for (const { answer } of asked) assert.equal(await answer, HANDLE, "one source has one handle");
    assert.deepEqual(outcomes.sort(), ["joined", "joined", "joined", "ready"]);
    assert.equal(pool.knownTorrent(FILM_KEY), HANDLE);
  });

test("a link and a second file asked for while a file waits send nothing", BOUND, async () => {
  const { sent, ask, sentTypes } = adapterOverFake();
  const asked = [await ask("torrent"), await ask("magnet"), await ask("torrent")];
  assert.deepEqual(sentTypes(), ["torrent"]);
  sent[0].resolve(HANDLE);
  for (const { answer } of asked) assert.equal(await answer, HANDLE);
});

test("a file that cannot be sent refuses only the request that brought it", BOUND, async () => {
  const { pool, sent, ask, sentTypes } = adapterOverFake();
  const link = await ask("magnet");
  const file = await ask("torrent");
  const later = await ask("magnet");
  assert.deepEqual(sentTypes(), ["magnet", "torrent"]);
  const refusal = new Error("the worker did not take it");
  sent[1].reject(refusal);
  assert.equal(await file.answer, refusal);
  sent[0].resolve(HANDLE);
  assert.equal(await link.answer, HANDLE);
  assert.equal(await later.answer, HANDLE);
  assert.equal(pool.knownTorrent(FILM_KEY), HANDLE);
  await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
});

test("the next file is sent again after a file that could not be sent, while the link still waits", BOUND, async () => {
  const { sent, ask, sentTypes } = adapterOverFake();
  const link = await ask("magnet");
  const failed = await ask("torrent");
  const refusal = new Error("the worker did not take it");
  sent[1].reject(refusal);
  assert.equal(await failed.answer, refusal);
  const again = await ask("torrent");
  const later = await ask("torrent");
  assert.deepEqual(sentTypes(), ["magnet", "torrent", "torrent"]);
  sent[2].resolve(HANDLE);
  sent[0].resolve(HANDLE);
  for (const { answer } of [link, again, later]) assert.equal(await answer, HANDLE);
});

test("a link and a file that are both refused are answered with the error, and the next request is sent", BOUND,
  async () => {
    const { sent, ask, sentTypes } = adapterOverFake();
    const asked = [await ask("magnet"), await ask("torrent")];
    assert.deepEqual(sentTypes(), ["magnet", "torrent"]);
    const refusal = new Error("the disk is full");
    for (const { reject } of sent) reject(refusal);
    for (const { answer } of asked) assert.equal(await answer, refusal);
    await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
    await ask("magnet");
    assert.deepEqual(sentTypes(), ["magnet", "torrent", "magnet"]);
  });

test("a file is sent again for a link that waits after the source was forgotten", BOUND, async () => {
  const { pool, ask, sentTypes } = adapterOverFake();
  await ask("magnet");
  await ask("torrent");
  pool.forget(FILM_KEY);
  await ask("magnet");
  await ask("torrent");
  assert.deepEqual(sentTypes(), ["magnet", "torrent", "magnet", "torrent"]);
});

for (const [name, options, traced] of [["the request asks for a trace", { trace: true }, () => false],
  ["the source's wait is traced", {}, () => true]]) {
  test(`the link and the file that follows it are both sent as traced when ${name}`, BOUND, async () => {
    const sent = [];
    const pool = new WorkerTorrentPool({ isWaitTraced: traced }, {
      getTorrent: ({ trace }) => new Promise((resolve) => { sent.push({ trace, resolve }); })
    });
    const link = pool.getTorrent("magnet", `magnet:?xt=urn:btih:${FILM.infoHash}`, options);
    await settle();
    const file = pool.getTorrent("torrent", FILM.source, options);
    await settle();
    for (const { resolve } of sent) resolve(HANDLE);
    await Promise.all([link, file]);
    assert.deepEqual(sent.map(({ trace }) => trace), [true, true]);
  });
}

const VIEWER = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1,
  request: "contents" });
const SECOND = Object.freeze({ ...VIEWER, page: "second-page", consumer: "second-viewer", revision: 2, generation: 2 });

test("a file that cannot be sent ends its own opening as failed, under the resource of the link that waits", BOUND,
  async () => {
    const rows = [];
    const openingTrace = { stream: { write: (event, fields) => rows.push({ event, ...fields }) } };
    const sent = [];
    const pool = new WorkerTorrentPool({}, {
      getTorrent: (params) => new Promise((resolve, reject) => { sent.push({ params, resolve, reject }); })
    });
    const ask = async (sourceType, openingContext) => {
      const source = sourceType === "torrent" ? FILM.source : `magnet:?xt=urn:btih:${FILM.infoHash}`;
      const answer = pool.getTorrent(sourceType, source, { openingTrace, openingContext }).catch((error) => error);
      await settle();
      return { answer };
    };
    const operations = (phase) => rows.filter((row) => row.event === "opening-op" && row.phase === phase);
    const link = await ask("magnet", VIEWER);
    assert.equal(sent[0].params.opening.context, VIEWER, "the worker is given the context of the opening");
    const file = await ask("torrent", SECOND);
    sent[1].reject(new Error("the worker did not take it"));
    await file.answer;
    await settle();
    const [first, joined] = operations("start");
    assert.equal(joined.resource, first.resource);
    assert.deepEqual(operations("end").map(({ op, outcome }) => [op, outcome]), [[joined.op, "failed"]]);
    sent[0].resolve(HANDLE);
    await link.answer;
    await ask("magnet", VIEWER);
    assert.equal(operations("start").at(-1).resource, first.resource, "the handle keeps the resource");
  });

test("the late end of a forgotten request leaves the newer request to be joined", BOUND, async () => {
  const { pool, sent, ask, sentTypes } = adapterOverFake();
  const old = await ask("magnet");
  pool.forget(FILM_KEY);
  const fresh = await ask("magnet");
  sent[0].resolve(HANDLE);
  await old.answer;
  await settle();
  const later = await ask("magnet");
  assert.deepEqual(sentTypes(), ["magnet", "magnet"]);
  sent[1].resolve(HANDLE);
  for (const { answer } of [fresh, later]) assert.equal(await answer, HANDLE);
});
