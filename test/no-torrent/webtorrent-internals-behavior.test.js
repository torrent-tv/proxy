import assert from "node:assert/strict";
import test from "node:test";

import * as internals from "../../services/torrent/worker/WebTorrentTailRepeatAdapter.js";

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
