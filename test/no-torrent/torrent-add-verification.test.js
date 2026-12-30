/**
 * @file What adding a torrent checks, and what its `added:` line says of it (torrent-tv/meta#588).
 *
 * `getTorrent` runs over the stand-in client of helpers/torrent-client.js, and the torrent verifies as WebTorrent does,
 * from helpers/verification-torrent.js: no torrent client, tracker or torrent is created.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createActualTrace } from "../../contract/envelope.js";
import { ClientStandIn, poolOver } from "./helpers/torrent-client.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";
import { giveVerification, verifiedPieces } from "./helpers/verification-torrent.js";

const BOUND = { timeout: 10_000 };

const FILE = torrentFile({ files: [fileEntry("clip.mkv", 200), fileEntry("clip.srt", 56)],
  pieceLength: 64, pieces: hashes(4) });

/** Every `added:` line, without the label. */
const addedLines = (lines) => lines.filter((line) => line.includes("] added: "))
  .map((line) => line.slice(line.indexOf("added: ")));

/**
 * Add the file through the pool, verify the torrent as the library does before it is ready, and make it ready.
 *
 * @param {import("node:test").TestContext} t
 * @param {object} facts - Of {@link giveVerification}, without the count of pieces.
 * @param {object} [options]
 */
async function add(t, facts, { type = "torrent", skipped = false, startupBitfield = false, waitTrace = null,
  listMs = 40, readyAt = 1_375 } = {}) {
  const clock = { now: 1_000 };
  t.mock.method(performance, "now", () => clock.now);
  let store;
  const client = new ClientStandIn((torrent) => {
    store = giveVerification(torrent, {
      pieces: 4,
      onList: () => { clock.now += listMs; },
      onRead: () => { clock.now += 5; },
      ...facts
    });
    if (startupBitfield) {
      torrent._hasStartupBitfield = true;
      torrent._verifyPiecesUsingBitfield = (callback) => callback(null);
    }
  });
  client.verifying = true;
  const { pool, lines } = poolOver(t, client);
  if (skipped) pool.private_wholeSources.add(`torrent:${FILE.infoHash}`);
  const added = new Promise((resolve) => { client.once("added", resolve); });
  const source = type === "magnet" ? `magnet:?xt=urn:btih:${FILE.infoHash}` : FILE.source;
  const answer = pool.getTorrent(type, source, waitTrace);
  const torrent = await added;
  if (type === "magnet") {
    clock.now = 5_000;
    await torrent._onMetadata(FILE.bytes);
  }
  clock.now = Math.max(clock.now, 1_200);
  if (!skipped) {
    await new Promise((resolve, reject) => torrent._verifyPieces((error) => (error ? reject(error) : resolve())));
  }
  clock.now = type === "magnet" ? 5_100 : readyAt;
  torrent.becomeReady();
  assert.equal(await answer, torrent);
  return { torrent, store, lines: addedLines(lines) };
}

test("adding a torrent reads only the held pieces and verifies those with the right bytes", BOUND, async (t) => {
  const { torrent, store } = await add(t, { held: [1], wrong: [2] });
  assert.deepEqual(store.reads, [1, 2]);
  assert.deepEqual(verifiedPieces(torrent), [1]);
});

test("the added line says the pieces, the held, the good and both times", BOUND, async (t) => {
  const { lines } = await add(t, { held: [1], wrong: [2] });
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.equal(line, "added: files=2 private=no trackers=0 pieces=4 held=2 good=1 checkMs=50 addMs=375");
  }
});

test("the added line of a torrent of which nothing is held says held=0 good=0", BOUND, async (t) => {
  const { lines } = await add(t, {});
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.equal(line, "added: files=2 private=no trackers=0 pieces=4 held=0 good=0 checkMs=40 addMs=375");
  }
});

for (const [name, options] of Object.entries({
  "whose check is skipped": { skipped: true },
  "verified by the library's own path": { startupBitfield: true }
})) {
  test(`the added line of a torrent ${name} says n/a for the check`, BOUND, async (t) => {
    const { lines } = await add(t, { held: [1] }, options);
    assert.ok(lines.length > 0);
    for (const line of lines) {
      assert.equal(line, "added: files=2 private=no trackers=0 pieces=4 held=n/a good=n/a checkMs=n/a addMs=375");
    }
  });
}

test("the milliseconds of the add of a link include the wait for the description", BOUND, async (t) => {
  const { lines } = await add(t, {}, { type: "magnet" });
  assert.ok(lines.length > 0);
  for (const line of lines) assert.match(line, / addMs=4100$/);
});

/** A trace of the worker's opening work, and the rows it emits for startup verification. */
function traced() {
  const rows = [];
  const stream = createActualTrace({ producer: "worker", incarnation: "fake-swarm-worker", now: () => 60,
    emit: (row) => rows.push(row) });
  const waitTrace = { trace: true, sourceKey: `torrent:${FILE.infoHash}`, emitWaitTrace() {},
    openingTrace: { stream, now: () => 60 },
    openingContext: Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1,
      request: "contents" }) };
  return { waitTrace, verification: () => rows.filter((row) => row.row === "W5") };
}

test("the trace of startup verification counts the held pieces", BOUND, async (t) => {
  const { waitTrace, verification } = traced();
  await add(t, { held: [0, 3] }, { waitTrace });
  const counted = verification().filter((row) => row.unit === "pieces" && row.total !== undefined);
  assert.deepEqual([...new Set(counted.map((row) => row.total))], [2]);
  assert.ok(counted.some((row) => row.done === 2 && row.remaining === 0));
});

test("the trace of startup verification of a torrent of which nothing is held ends as no-change", BOUND, async (t) => {
  const { waitTrace, verification } = traced();
  await add(t, {}, { waitTrace });
  const rows = verification();
  assert.deepEqual(rows.filter((row) => row.total > 0), []);
  assert.ok(rows.some((row) => row.outcome === "no-change"), JSON.stringify(rows.map((row) => [row.event, row.outcome, row.reason])));
});

test("the added line says both times in whole milliseconds", BOUND, async (t) => {
  const { lines } = await add(t, { held: [1] }, { listMs: 40.25, readyAt: 1_375.25 });
  assert.ok(lines.length > 0);
  for (const line of lines) assert.match(line, / checkMs=45 addMs=375$/);
});
