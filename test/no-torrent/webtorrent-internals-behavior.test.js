import assert from "node:assert/strict";
import test from "node:test";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";
import { giveVerification, verifiedPieces } from "./helpers/verification-torrent.js";

// torrent-piece declares BLOCK_LENGTH as 1 << 14 in its pinned implementation.
const BLOCK = 1 << 14;
const LAST = 5;

function subjectFor(buffer, wires = [], actions = []) {
  const piece = {
    length: 2 * BLOCK + LAST,
    missing: 2 * BLOCK + LAST - buffer.reduce((bytes, block) => bytes + (block?.length ?? 0), 0),
    _chunks: buffer.length,
    _buffer: buffer,
    _buffered: buffer.filter(Boolean).length,
    cancel() { actions.push("cancel"); },
    reserve() { actions.push("reserve"); },
  };
  return new internals.WebTorrentTailRepeatAdapter({
    pieces: [piece],
    wires,
    _request() { actions.push("request"); },
  });
}

test("tail observation counts only complete blocks including the short final block", () => {
  const adapter = subjectFor([
    new Uint8Array(BLOCK),
    new Uint8Array(BLOCK - 1),
    new Uint8Array(LAST),
  ]);
  assert.deepEqual(adapter.observe(0, 1), {
    available: true,
    missingCount: 1,
    blocks: [{ index: 1, copies: 0, firstAskedAt: null }],
  });
});

test("a repeat never overwrites an occupied block with an incompatible length", () => {
  const actions = [];
  const adapter = subjectFor([new Uint8Array(BLOCK), new Uint8Array(BLOCK - 1), null], [{
    requests: [],
    peerPieces: { get: () => true },
  }], actions);
  assert.equal(adapter.repeatBlock(0, 1), "unavailable");
  assert.deepEqual(actions, []);
});

test("the first timing installation forwards the request and timestamps each accepted queue entry once", () => {
  const args = [7, BLOCK, LAST, () => {}];
  const result = {};
  const recorded = [];
  let timestamp = 41;
  let calls = 0;
  let samples = 0;
  const wire = {
    requests: [],
    request(...received) {
      assert.equal(this, wire);
      assert.deepEqual(received, args);
      calls += 1;
      const [piece, offset, length] = received;
      this.requests.push({ piece, offset, length });
      return result;
    },
  };
  internals.installWireRequestTiming(wire, (...queued) => recorded.push(queued), () => {
    samples += 1;
    return timestamp;
  });
  internals.installWireRequestTiming(wire, () => assert.fail("a repeated installation must not observe requests"));

  assert.equal(wire.request(...args), result);
  timestamp = 83;
  assert.equal(wire.request(...args), result);
  assert.equal(calls, 2);
  assert.equal(samples, 2);
  assert.deepEqual(wire.requests.map(entry => entry.askedAt), [41, 83]);
  assert.deepEqual(recorded, [[7, BLOCK, LAST, 41], [7, BLOCK, LAST, 83]]);
});

test("a refused request or thrown error leaves older queue entries untouched", () => {
  const earlier = { piece: 1, offset: 0, length: BLOCK, askedAt: 17 };
  const error = new Error("wire is closed");
  const wire = {
    requests: [earlier],
    request(piece) {
      if (piece === 2) throw error;
      return false;
    },
  };
  internals.installWireRequestTiming(
    wire,
    () => assert.fail("a request without a queued entry must not be reported"),
    () => 53,
  );
  assert.equal(wire.request(1, 0, BLOCK, () => {}), false);
  assert.throws(() => wire.request(2, 0, BLOCK, () => {}), thrown => thrown === error);
  assert.deepEqual(wire.requests, [{ piece: 1, offset: 0, length: BLOCK, askedAt: 17 }]);
});

/** A torrent of plain functions with the library's verification, and what `verifyHeldPieces` told of it. */
function verifying(facts) {
  const torrent = { destroyed: false };
  const store = giveVerification(torrent, facts);
  const told = [];
  return { torrent, store, told, wrap: () => internals.verifyHeldPieces(torrent, (counts) => told.push(counts)) };
}

const verify = (torrent) => new Promise((resolve) => torrent._verifyPieces((error) => resolve(error ?? null)));

test("only the held pieces are read and hashed, and each with the right bytes is verified", async () => {
  const { torrent, store, told, wrap } = verifying({ pieces: 8, held: [1, 4, 6] });
  wrap();
  assert.equal(await verify(torrent), null);
  assert.deepEqual(store.reads, [1, 4, 6]);
  assert.deepEqual(verifiedPieces(torrent), [1, 4, 6]);
  assert.deepEqual(store.unverified, []);
  assert.equal(told.length, 1);
  assert.equal(told[0].pieces, 8);
  assert.equal(told[0].held, 3);
  assert.equal(told[0].good, 3);
});

test("a torrent of which nothing is held ends without a read", async () => {
  const { torrent, store, told, wrap } = verifying({ pieces: 8 });
  wrap();
  assert.equal(await verify(torrent), null);
  assert.deepEqual(store.reads, []);
  assert.deepEqual(verifiedPieces(torrent), []);
  assert.equal(told.length, 1);
  assert.equal(told[0].held, 0);
  assert.equal(told[0].good, 0);
});

test("a held piece with wrong bytes is not verified and is not counted as good", async () => {
  const { torrent, store, told, wrap } = verifying({ pieces: 8, held: [0, 7], wrong: [3] });
  wrap();
  assert.equal(await verify(torrent), null);
  assert.deepEqual(store.reads, [0, 3, 7]);
  assert.deepEqual(verifiedPieces(torrent), [0, 7]);
  assert.equal(told[0].held, 3);
  assert.equal(told[0].good, 2);
});

test("a piece that left the store between the listing and its read is not verified", async () => {
  const { torrent, told, wrap } = verifying({ pieces: 4, held: [0], gone: [2] });
  wrap();
  assert.equal(await verify(torrent), null);
  assert.deepEqual(verifiedPieces(torrent), [0]);
  assert.equal(told[0].held, 2);
  assert.equal(told[0].good, 1);
});

test("the milliseconds of the check include the listing", async (t) => {
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => now);
  const { torrent, told, wrap } = verifying({
    pieces: 4, held: [0, 1], onList: () => { now += 40; }, onRead: () => { now += 5; }
  });
  wrap();
  await verify(torrent);
  assert.equal(told[0].checkMs, 50);
});

test("a torrent with a startup bitfield is verified by the library's own path", async () => {
  const { torrent, store, told, wrap } = verifying({ pieces: 4, held: [0] });
  let sampled = 0;
  torrent._hasStartupBitfield = true;
  torrent._verifyPiecesUsingBitfield = (callback) => { sampled += 1; callback(null); };
  wrap();
  assert.equal(await verify(torrent), null);
  assert.equal(sampled, 1);
  assert.equal(store.listings(), 0);
  assert.deepEqual(told, []);
});

test("a store that cannot say what it holds is asked for every piece, as before", async () => {
  const { torrent, store, told, wrap } = verifying({ pieces: 4, held: [2], lists: false });
  wrap();
  assert.equal(await verify(torrent), null);
  assert.deepEqual(store.reads, [0, 1, 2, 3]);
  assert.deepEqual(verifiedPieces(torrent), [2]);
  assert.deepEqual(told, []);
});

test("an error of the check reaches the callback and no counts are told", async () => {
  const { torrent, told, wrap } = verifying({
    pieces: 4, held: [0, 1], onRead: () => { torrent.destroyed = true; }
  });
  wrap();
  const error = await verify(torrent);
  assert.match(String(error?.message), /torrent is destroyed/);
  assert.deepEqual(told, []);
});
