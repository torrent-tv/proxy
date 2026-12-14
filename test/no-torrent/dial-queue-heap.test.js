/**
 * @file The heap cost of a queued entry, measured by a controlled allocation of
 * clones between full collections, and when the dial queue measurement takes it
 * (torrent-tv/meta#498, AC-1; OpenSpec change `dial-queue-age-measure`,
 * requirement "The heap cost of a queued entry is measured by a controlled
 * allocation").
 *
 * `collect` and `heapUsed` are fakes that record their calls and answer from a
 * script; the queue entries are fake peers of a fake torrent. No real heap is
 * read except by the one check that asks whether the clones are released.
 */

import test from "node:test";
import assert from "node:assert/strict";
import v8 from "node:v8";
import vm from "node:vm";
import { HASH8, fakeTorrent, linesWith, measureQueuedEntryHeap, measured, noteVerifiedForDialQueue, pushedPeer, reportDialQueue } from "./helpers/dial-queue-fakes.js";

const CHECK = { timeout: 10_000 };

/** A collector and a heap reader that record every call in `events` and read the heap from `values`, cycling. */
function readings(values) {
  const events = [];
  let next = 0;
  return {
    events,
    collect: () => events.push("collect"),
    heapUsed: () => {
      events.push("heap");
      return values[next++ % values.length];
    }
  };
}

/** `count` peers pushed to the queue of `torrent` by hand, utp ones and tcp ones alternating. */
function queueEntries(torrent, count) {
  for (let i = 0; i < count; i += 1) {
    const addr = `10.${i >> 8}.${i & 255}.1:${1000 + i}`;
    torrent._queue.push(pushedPeer(torrent, addr, i % 2 === 0 ? "utpOutgoing" : "tcpOutgoing"));
  }
}

/** Order of the values of a result: the check does not depend on the names the result gives them. */
const valuesOf = (result) => Object.values(result);

test("the arithmetic of the measurement: entries, bytes added, bytes per entry and the noise of two collections", CHECK, () => {
  const torrent = fakeTorrent();
  queueEntries(torrent, 1000);
  const { collect, heapUsed } = readings([1_000_000, 1_000_040, 2_180_040]);
  const result = measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 });
  const values = valuesOf(result ?? {});
  for (const expected of [1000, 1_180_000, 1180, 40]) assert.ok(values.includes(expected), `${expected} is in ${JSON.stringify(result)}`);
});

test("two collections and a reading each come first, then the clones, then a collection and the third reading", CHECK, () => {
  const torrent = fakeTorrent();
  queueEntries(torrent, 3);
  const { events, collect, heapUsed } = readings([10, 20, 30]);
  for (const make of ["createUTPOutgoingPeer", "createTCPOutgoingPeer"]) {
    const original = torrent.Peer[make];
    torrent.Peer[make] = (...args) => {
      events.push("clone");
      return original(...args);
    };
  }
  measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 });
  assert.deepEqual(events, ["collect", "heap", "collect", "heap", "clone", "clone", "clone", "collect", "heap"]);
});

test("one clone per queue entry, made by the class factory of the entry's own transport, for a scratch swarm", CHECK, () => {
  const torrent = fakeTorrent();
  for (const [addr, make, source] of [
    ["10.0.0.1:1", "createUTPOutgoingPeer", "tracker"],
    ["10.0.0.2:2", "createTCPOutgoingPeer", "dht"],
    ["10.0.0.3:3", "createUTPOutgoingPeer", "ut_pex"]
  ]) {
    torrent._queue.push(torrent.Peer[make](addr, torrent, torrent.client.throttleGroups, source));
  }
  torrent.made.length = 0;
  const before = { queue: [...torrent._queue], peers: torrent._peers.size, peersLength: torrent._peersLength, conns: torrent._numConns };
  const { collect, heapUsed } = readings([1, 2, 3]);
  measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 });

  assert.deepEqual(torrent.made.map((made) => [made.type, made.addr, made.source]), [
    ["utpOutgoing", "10.0.0.1:1", "tracker"],
    ["tcpOutgoing", "10.0.0.2:2", "dht"],
    ["utpOutgoing", "10.0.0.3:3", "ut_pex"]
  ]);
  const scratch = torrent.made[0].swarm;
  assert.notEqual(scratch, torrent, "the clones belong to a scratch swarm");
  for (const made of torrent.made) {
    assert.equal(made.swarm, scratch);
    assert.equal(made.throttleGroups, torrent.client.throttleGroups);
  }
  assert.equal(torrent.registerCalls.length, 3);
  for (const [index, call] of torrent.registerCalls.entries()) {
    assert.equal(call.self, scratch, "_registerPeer is called with the scratch as this");
    assert.equal(call.peer, torrent.made[index].peer.deref());
  }
  assert.equal(scratch._queue.length, 3);
  assert.equal(scratch._peers.size, 3);

  assert.equal(torrent.drainCalls, 0, "_drain is never called");
  assert.deepEqual(torrent._queue, before.queue);
  assert.equal(torrent._peers.size, before.peers);
  assert.equal(torrent._peersLength, before.peersLength);
  assert.equal(torrent._numConns, before.conns);
  for (const clone of torrent.made.map((made) => made.peer.deref())) assert.equal(clone.conn, null, "no connection is opened");
});

test("the measurement starts no timer", CHECK, () => {
  const torrent = fakeTorrent();
  queueEntries(torrent, 3);
  const started = [];
  const originals = {};
  for (const name of ["setTimeout", "setInterval", "setImmediate"]) {
    originals[name] = globalThis[name];
    globalThis[name] = (...args) => {
      started.push(name);
      return originals[name](...args);
    };
  }
  try {
    const { collect, heapUsed } = readings([1, 2, 3]);
    measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 });
  } finally {
    Object.assign(globalThis, originals);
  }
  assert.deepEqual(started, []);
  assert.equal(torrent.registerCalls.length, 3, "the measurement ran");
});

test("the clones are released when the measurement returns", CHECK, async () => {
  const torrent = fakeTorrent();
  queueEntries(torrent, 5);
  torrent.made.length = 0;
  const { collect, heapUsed } = readings([1, 2, 3]);
  measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 });
  const clones = torrent.made.map((made) => made.peer);
  assert.equal(clones.length, 5, "the measurement made its clones");
  torrent.made.length = 0;
  torrent.registerCalls.length = 0;
  await new Promise((resolve) => setImmediate(resolve)); // a WeakRef target lives to the end of the job that made it
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  gc({ type: "major", execution: "sync" });
  assert.deepEqual(clones.map((ref) => ref.deref() === undefined), [true, true, true, true, true]);
});

test("an empty queue returns null and runs no collection", CHECK, () => {
  const torrent = fakeTorrent();
  const { events, collect, heapUsed } = readings([1, 2, 3]);
  assert.equal(measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 }), null);
  assert.deepEqual(events, []);
  queueEntries(torrent, 1);
  assert.notEqual(measureQueuedEntryHeap(torrent, { collect, heapUsed, now: () => 0 }), null, "one entry is measured");
});

// ---------------------------------------------------------------- when reportDialQueue takes it

const HEAP_LINE = "heap per queued entry:";

/**
 * A measured torrent with `queued` entries held in the queue, a fake collector, a hand-moved clock and a fake `viewerWaits`
 * (default: no viewer waits). `viewerWaits` is called through a counter; `withoutSignal` builds the measurement with no `viewerWaits`.
 */
function pausedTorrent({ queued = 4, values = [1_000_000, 1_000_040, 1_004_760], collect, viewerWaits = () => false, withoutSignal = false } = {}) {
  const fakes = readings(values);
  const signal = { calls: 0 };
  const measureOptions = { collect: collect === undefined ? fakes.collect : collect, heapUsed: fakes.heapUsed };
  if (!withoutSignal) {
    measureOptions.viewerWaits = () => {
      signal.calls += 1;
      return viewerWaits();
    };
  }
  const context = measured({ measureOptions });
  context.torrent.holdDrain = true;
  for (let i = 0; i < queued; i += 1) context.torrent.addPeer(`10.0.0.${i + 1}:${i + 1}`, "tracker");
  return { ...context, ...fakes, signal, collections: () => fakes.events.filter((event) => event === "collect").length };
}

test("with no viewer waiting, the report measures only after a verified piece, and then in every call of the pause", CHECK, () => {
  const context = pausedTorrent({ viewerWaits: () => false });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0, "no piece was ever verified");
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), []);
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5001);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 3);
  context.clock.set(5002);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 6, "each call in the pause takes a reading");
  assert.equal(linesWith(context.lines, HEAP_LINE).length, 2);
});

test("while a viewer waits for the first frame the report takes no reading, and takes one when the viewer no longer waits", { ...CHECK, todo: "AC-1" }, () => {
  let waits = true;
  const seen = [];
  const context = pausedTorrent({
    viewerWaits: () => {
      seen.push(context.events.length); // what ran before the signal was read in this call
      return waits;
    }
  });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  context.clock.set(5001);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0);
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), []);
  assert.equal(context.signal.calls, 2, "the signal was read in each call: every cheaper condition holds");
  waits = false;
  context.clock.set(5002);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 3);
  assert.equal(linesWith(context.lines, HEAP_LINE).length, 1);
  assert.deepEqual(seen, [0, 0, 0], "no collection ran before the signal was read");
});

test("during a stall in playback the report takes no reading, and takes one when the viewer no longer waits", { ...CHECK, todo: "AC-1" }, () => {
  let waits = true;
  const context = pausedTorrent({ viewerWaits: () => waits });
  for (const at of [0, 200, 700]) {
    context.clock.set(at);
    noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 }); // gaps of 0.2 s and 0.5 s
  }
  context.clock.set(5700); // 5 s without a piece: longer than the longest gap, 0.5 s
  reportDialQueue(context.torrent);
  context.clock.set(5701);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0);
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), []);
  assert.equal(context.signal.calls, 2, "the signal was read in each call of the stall");
  waits = false;
  context.clock.set(5702);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 3);
  assert.equal(linesWith(context.lines, HEAP_LINE).length, 1);
});

test("the signal is not read before any piece is verified, and is read once a piece is verified and the other conditions hold", { ...CHECK, todo: "AC-1" }, () => {
  const context = pausedTorrent();
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.equal(context.signal.calls, 0, "no piece was ever verified");
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(10_000);
  reportDialQueue(context.torrent);
  assert.equal(context.signal.calls, 1, "the counting fake works: with every other condition true the signal is read once");
});

test("when measureDialQueue is given no viewerWaits, no reading is taken and no not-measured line is written", { ...CHECK, todo: "AC-1" }, () => {
  const context = pausedTorrent({ withoutSignal: true });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  context.clock.set(6000);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0, "no viewerWaits means a viewer waits");
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), []);
  const noCollector = pausedTorrent({ withoutSignal: true, collect: null });
  noteVerifiedForDialQueue(noCollector.torrent, { askedAgoMs: 0 });
  noCollector.clock.set(5000);
  reportDialQueue(noCollector.torrent);
  assert.deepEqual(linesWith(noCollector.lines, HEAP_LINE), [], "no not-measured line either");
});

test("when the signal throws, no collection runs and the line says the reading failed with its message", { ...CHECK, todo: "AC-1" }, () => {
  const context = pausedTorrent({
    viewerWaits: () => {
      throw new Error("x");
    }
  });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0);
  assert.deepEqual(context.events, [], "the heap was not read");
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), [`dial-queue: [${HASH8}] heap per queued entry: failed, x`]);
});

test("with no collector, the not-measured line waits for the viewer too, and is written once when no viewer waits", { ...CHECK, todo: "AC-1" }, () => {
  let waits = true;
  const context = pausedTorrent({ collect: null, viewerWaits: () => waits });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), [], "a viewer waits: no line");
  waits = false;
  context.clock.set(6000);
  reportDialQueue(context.torrent);
  context.clock.set(7000);
  reportDialQueue(context.torrent);
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), [`dial-queue: [${HASH8}] heap per queued entry: not measured, no way to run a collection here`]);
});

test("the report does not measure while the open gap is not longer than the longest gap so far", CHECK, () => {
  const context = pausedTorrent();
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 }); // at 0
  context.clock.set(100);
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 }); // the longest gap so far: 100 ms
  context.clock.set(150);
  reportDialQueue(context.torrent);
  context.clock.set(200); // the open gap equals the longest
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0, "data is flowing");
  assert.equal(context.signal.calls, 0, "the signal is not read while the open gap is not longer than the longest");
  context.clock.set(201);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 3, "the open gap is longer than any before");
});

test("the report does not measure with an empty queue", CHECK, () => {
  const context = pausedTorrent({ queued: 0 });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 0);
  assert.equal(context.signal.calls, 0, "the signal is not read for an empty queue");
  context.torrent.addPeer("10.0.0.9:9", "tracker");
  reportDialQueue(context.torrent);
  assert.equal(context.collections(), 3, "with one queued entry the same call measures");
});

test("the heap line states the entries, the bytes, the bytes per entry, the noise, the time, the queue and the address records", CHECK, () => {
  const context = pausedTorrent({ queued: 4, values: [1_000_000, 1_000_040, 1_004_760] });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  const [line] = linesWith(context.lines, HEAP_LINE);
  assert.match(
    line,
    new RegExp(
      `^dial-queue: \\[${HASH8}\\] heap per queued entry: 4 queued entries cloned, heap \\+4720 B after a full collection = 1180 B per entry; ` +
      "two collections with nothing between differ by 40 B; took \\d+ ms; queue 4, address records 4$"
    )
  );
});

test("the numbers of the heap line are integers", CHECK, () => {
  const context = pausedTorrent({ queued: 3, values: [1_000_000, 1_000_000, 1_001_001] });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  assert.match(linesWith(context.lines, HEAP_LINE)[0], /heap \+1001 B after a full collection = \d+ B per entry; two collections with nothing between differ by 0 B; took \d+ ms;/);
});

test("without a collector one line says so, once per torrent, and nothing is measured", CHECK, () => {
  const context = pausedTorrent({ collect: null });
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs: 0 });
  context.clock.set(5000);
  reportDialQueue(context.torrent);
  context.clock.set(6000);
  reportDialQueue(context.torrent);
  assert.deepEqual(linesWith(context.lines, HEAP_LINE), [`dial-queue: [${HASH8}] heap per queued entry: not measured, no way to run a collection here`]);
  assert.deepEqual(context.events, [], "the heap was not read");
  const other = pausedTorrent({ collect: null });
  noteVerifiedForDialQueue(other.torrent, { askedAgoMs: 0 });
  other.clock.set(5000);
  reportDialQueue(other.torrent);
  assert.equal(linesWith(other.lines, HEAP_LINE).length, 1, "another torrent says it once too");
});
