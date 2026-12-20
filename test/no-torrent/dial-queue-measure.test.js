/**
 * @file The dial queue measurement: every address pushed to a torrent's dial
 * queue is stamped, every dial the drain takes is recorded with its queue age,
 * and every dial's outcome is recorded once and written as a window line
 * (torrent-tv/meta#498, AC-1; OpenSpec change `dial-queue-age-measure`,
 * `specs/torrent-dial-queue`).
 *
 * The torrent, its peers and the clock are fakes that copy WebTorrent 2.8.5
 * (`helpers/dial-queue-fakes.js`); the module under test imports no WebTorrent.
 * Each check that expects "nothing written" also has a dial that must be
 * written, so it cannot pass before the module exists.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as pool from "../../services/torrent/torrent-pool.js";
import {
  HASH8,
  allTokens,
  describeQueueDials,
  dial,
  fakeTorrent,
  linesWith,
  measureDialQueue,
  measured,
  noteVerifiedForDialQueue,
  pushedPeer,
  reportDialQueue,
  tokensOf,
  windowLines
} from "./helpers/dial-queue-fakes.js";
import { recordingLogger } from "./helpers/logger.js";

const CHECK = { timeout: 10_000 };

/** The first-seen heap measurement is not what these checks are about: a fake collector keeps it off the real one. */
const NO_HEAP = { collect: () => {}, heapUsed: () => 0 };

const peerOf = (torrent, addr) => torrent._peers.get(addr);

// ---------------------------------------------------------------- stamps and origin

test("a push through addPeer is stamped with origin s and the address gets a report time", CHECK, () => {
  const { torrent, clock, lines } = measured();
  clock.set(1000);
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.1:1", "tracker");
  clock.set(4000);
  torrent.holdDrain = false;
  dial(torrent);
  clock.set(4400);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [{ age: 3000, since: 3000, before: 0, code: "suc", dur: 400 }]);
});

test("a push outside addPeer is stamped r and leaves the report time of the address unchanged", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker"); // reported at 0, dialled at once
  clock.set(5000);
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("connect timeout"));
  clock.set(6000);
  torrent.holdDrain = true;
  torrent._addPeer("10.0.0.1:1", "utp", "tracker"); // WebTorrent's re-add after a close
  clock.set(9000);
  torrent.holdDrain = false;
  dial(torrent);
  clock.set(9100);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [
    { age: 0, since: 0, before: 0, code: "suo", dur: 5000 },
    { age: 3000, since: 9000, before: 1, code: "ruc", dur: 100 }
  ]);
});

test("a peer pushed to the queue by hand is stamped r", CHECK, () => {
  const { torrent, clock, lines } = measured();
  const byHand = pushedPeer(torrent, "10.0.0.7:7");
  torrent.holdDrain = true;
  torrent._queue.push(byHand);
  clock.set(700);
  torrent.holdDrain = false;
  dial(torrent);
  clock.set(750);
  byHand.onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [{ age: 700, since: null, before: 0, code: "ruc", dur: 50 }]);
});

test("the origin of a push is not left at s after addPeer threw", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.destroyed = true;
  assert.throws(() => torrent.addPeer("10.0.0.1:1", "tracker"), /destroyed/);
  torrent.destroyed = false;
  torrent._addPeer("10.0.0.2:2", "utp", "tracker");
  peerOf(torrent, "10.0.0.2:2").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => token.code), ["ruc"]);
});

/** The count the memory line prints for the address records of `torrent`. */
const recordsOf = (torrent) => Number(/address records (\d+)$/.exec(describeQueueDials([torrent]))?.[1]);

test("an address addPeer refuses while the torrent is paused makes no record, and its later dial has no time since a report", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent.paused = true;
  assert.equal(torrent.addPeer("10.0.0.1:1", "tracker"), false);
  assert.equal(recordsOf(torrent), 0, "a refused address has no record");
  clock.set(10_000);
  torrent.paused = false;
  torrent.holdDrain = true;
  torrent._addPeer("10.0.0.1:1", "utp", "tracker"); // WebTorrent queues the same address outside addPeer
  assert.equal(recordsOf(torrent), 1, "the queued address has its record from the push, before any dial");
  torrent.holdDrain = false;
  dial(torrent);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [{ age: 0, since: null, before: 0, code: "ruc", dur: 0 }]);
});

test("an address of an invalid form makes no record", CHECK, () => {
  const { torrent } = measured();
  assert.equal(torrent.addPeer("not an address", "tracker"), false);
  assert.equal(torrent._queue.length, 0);
  assert.equal(recordsOf(torrent), 0);
  assert.equal(torrent.addPeer("10.0.0.2:2", "tracker"), true);
  assert.equal(recordsOf(torrent), 1, "an accepted address has one");
});

test("a blocked address makes no record, and its later dial has no time since a report", CHECK, () => {
  const { torrent, clock, lines } = measured({ torrentOptions: { blocked: ["10.0.0.1"] } });
  assert.equal(torrent.addPeer("10.0.0.1:1", "tracker"), false);
  assert.equal(torrent._queue.length, 0);
  assert.equal(recordsOf(torrent), 0);
  clock.set(10_000);
  torrent._addPeer("10.0.0.1:1", "utp", "tracker"); // the blocklist is checked in addPeer only (lib/torrent.js:1058)
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.equal(recordsOf(torrent), 1);
  assert.deepEqual(allTokens(lines), [{ age: 0, since: null, before: 0, code: "ruc", dur: 0 }]);
});

test("a duplicate addPeer of an address already in _peers updates the report time and queues nothing", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.1:1", "tracker");
  clock.set(500);
  assert.equal(torrent.addPeer("10.0.0.1:1", "dht"), false);
  assert.equal(torrent._queue.length, 1);
  clock.set(900);
  torrent.holdDrain = false;
  dial(torrent);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [{ age: 900, since: 400, before: 0, code: "suc", dur: 0 }]);
});

test("addPeer refused while the torrent is paused moves the report time of an address that has a record", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker"); // reported at 0 and dialled at once
  peerOf(torrent, "10.0.0.1:1").destroy(); // dropped, so the address is no longer in _peers
  clock.set(500);
  torrent.paused = true;
  const inner = torrent._addPeer;
  torrent._addPeer = function slowAddPeer(...args) {
    clock.advance(50); // the report time is the clock at the call of addPeer, not at its return
    return inner.apply(this, args);
  };
  assert.equal(torrent.addPeer("10.0.0.1:1", "dht"), false);
  torrent._addPeer = inner;
  assert.equal(recordsOf(torrent), 1, "no record is added");
  clock.set(900);
  torrent.paused = false;
  torrent._addPeer("10.0.0.1:1", "utp", "tracker");
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines), [
    { age: 0, since: 0, before: 0, code: "sud", dur: 0 },
    { age: 0, since: 400, before: 1, code: "ruc", dur: 0 }
  ]);
});

/** The same calls on a torrent, as they come from WebTorrent; what each returns is kept. */
function script(torrent) {
  const seen = (value) => (value && typeof value === "object" && "addr" in value ? `peer ${value.addr}` : value);
  const trace = [];
  const note = (step, value) => trace.push([step, seen(value), torrent._queue.map((peer) => peer.addr)]);
  torrent.client.maxConns = 1;
  note("add a", torrent.addPeer("10.0.0.1:1", "tracker"));
  peerOf(torrent, "10.0.0.1:1").onConnect(); // the limit is now reached
  note("add b", torrent.addPeer("10.0.0.2:2", "tracker"));
  note("add c", torrent.addPeer("10.0.0.3:3", "dht"));
  note("add b again", torrent.addPeer("10.0.0.2:2", "dht"));
  note("push d", torrent._queue.push(pushedPeer(torrent, "10.0.0.4:4")));
  note("drain held at the limit", torrent._drain());
  note("remove b by object", torrent.removePeer(peerOf(torrent, "10.0.0.2:2")));
  note("remove an unknown id", torrent.removePeer("10.9.9.9:9"));
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("closed")); // a connected peer leaves: its removePeer drains
  note("after a leaves", null);
  note("remove c by id", torrent.removePeer("10.0.0.3:3"));
  torrent.client.maxConns = 5;
  torrent._queue.push(pushedPeer(torrent, "10.0.0.5:5"));
  note("drain with a free slot", torrent._drain("probe"));
  note("drain", torrent._drain());
  note("re-add a", torrent._addPeer("10.0.0.1:1", "tcp", "tracker"));
  return trace;
}

/** What production installs at each torrent site, in this order; `measure` is the measurement. */
function stacked(torrent, measure) {
  pool.limitDialsToConnectionLimit(torrent);
  pool.dropRemovedPeersFromQueue(torrent);
  measure?.(torrent);
  return torrent;
}

test("queue order and the return values of push, addPeer, _drain and removePeer equal those of an uninstrumented twin", CHECK, () => {
  const { torrent, clock, lines, options } = measured({ install: false });
  stacked(torrent, (target) => measureDialQueue(target, options));
  const twin = stacked(fakeTorrent());
  assert.deepEqual(script(torrent), script(twin));
  const dialled = (target) => [...target._peers.values()].map((peer) => `${peer.addr} from ${peer.source} ${peer.conn ? "dialled" : "idle"}`);
  assert.deepEqual(dialled(torrent), dialled(twin));
  assert.deepEqual(torrent.drainArgs, twin.drainArgs, "the same arguments reach the original _drain");
  const made = (target) => target.made.map((peer) => [peer.type, peer.addr, peer.source]);
  assert.deepEqual(made(torrent), made(twin), "the same peers are made, with the same sources");
  clock.advance(1);
  reportDialQueue(torrent);
  assert.ok(linesWith(lines, "dial(s) settled").length > 0, "the measurement ran on the script");
});

test("measureDialQueue twice changes nothing: the wrappers stay and a dial is recorded once", CHECK, () => {
  const { torrent, lines, options } = measured();
  const wrapped = { addPeer: torrent.addPeer, drain: torrent._drain, push: torrent._queue.push, removePeer: torrent.removePeer };
  measureDialQueue(torrent, options);
  assert.equal(torrent.addPeer, wrapped.addPeer);
  assert.equal(torrent._drain, wrapped.drain);
  assert.equal(torrent._queue.push, wrapped.push);
  assert.equal(torrent.removePeer, wrapped.removePeer);
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  const [line, ...rest] = windowLines(lines);
  assert.equal(rest.length, 0);
  assert.match(line, /: 1 dial\(s\) settled \(connected 1,/);
});

// ---------------------------------------------------------------- dials taken

test("a drain with a free slot records one dial: queue age is the clock at the take minus the push stamp", CHECK, () => {
  const { torrent, clock, lines } = measured();
  clock.set(1000);
  torrent.holdDrain = true;
  torrent._addPeer("10.0.0.1:1", "utp", "tracker");
  clock.set(94_412);
  torrent.holdDrain = false;
  dial(torrent);
  clock.advance(10);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  const tokens = allTokens(lines);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].age, 93_412);
  assert.equal(tokens[0].before, 0);
});

test("a drain held back at the connection limit records no dial and the head keeps its stamp", CHECK, () => {
  const { torrent, clock, lines } = measured({ install: false, torrentOptions: { maxConns: 2 } });
  pool.limitDialsToConnectionLimit(torrent);
  measureDialQueue(torrent, { logger: recordingLogger((line) => lines.push(line)), now: clock.now });
  torrent._numConns = 2;
  clock.set(1000);
  torrent.addPeer("10.0.0.1:1", "tracker");
  torrent.addPeer("10.0.0.2:2", "tracker");
  clock.set(2000);
  assert.equal(torrent._drain(), undefined);
  assert.equal(torrent._queue.length, 2);
  assert.equal(peerOf(torrent, "10.0.0.1:1").conn, null);
  clock.set(5000);
  torrent._numConns = 0;
  dial(torrent);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  const tokens = allTokens(lines);
  assert.equal(tokens.length, 1, "only the drain with a free slot dialled");
  assert.equal(tokens[0].age, 4000);
  assert.match(describeQueueDials([torrent]), /taken 1 \(/);
});

test("an empty queue, a missing queue and a destroyed head record no dial and do not throw", CHECK, () => {
  const { torrent, clock, lines } = measured();
  assert.doesNotThrow(() => dial(torrent));
  const gone = pushedPeer(torrent, "10.0.0.8:8");
  gone.destroyed = true;
  torrent._queue.push(gone);
  clock.set(10);
  dial(torrent); // WebTorrent 2.8.5 gives a destroyed head a connection too: no dial happened
  const none = fakeTorrent();
  measureDialQueue(none, { logger: recordingLogger((line) => lines.push(line)), now: clock.now });
  none.destroyed = true;
  none._queue = null;
  assert.doesNotThrow(() => none._drain());
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.equal(allTokens(lines).length, 1, "only the live peer was dialled");
  assert.match(describeQueueDials([torrent]), /taken 1 \(/, "the destroyed head was not counted as a dial");
});

test("the same address dialled again counts one earlier dial, and since is - when no source ever reported it", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent._addPeer("10.0.0.1:1", "utp", "tracker");
  clock.set(5000);
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("connect timeout"));
  torrent._addPeer("10.0.0.1:1", "utp", "tracker");
  clock.set(5100);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => [token.before, token.since]), [[0, null], [1, null]]);
});

test("a peer queued before the measurement was installed has an age of - and is still dialled", CHECK, () => {
  const { torrent, lines, options } = measured({ install: false });
  const early = pushedPeer(torrent, "10.0.0.5:5");
  torrent._queue.push(early);
  measureDialQueue(torrent, options);
  dial(torrent);
  early.onConnect();
  reportDialQueue(torrent);
  const [token] = allTokens(lines);
  assert.equal(token.age, null);
  assert.equal(token.since, null);
  assert.equal(token.before, 0);
});

// ---------------------------------------------------------------- outcomes

test("a connect event is outcome c with the time from the take to it", CHECK, () => {
  const { torrent, clock, lines } = measured();
  clock.set(1000);
  torrent.addPeer("10.0.0.1:1", "tracker");
  clock.set(1412);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => [token.code, token.dur]), [["suc", 412]]);
});

test("a destroy with the connect timeout error before any connect is outcome o", CHECK, () => {
  const { torrent, clock, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  clock.set(5003);
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("connect timeout"));
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => [token.code, token.dur]), [["suo", 5003]]);
  assert.match(windowLines(lines)[0], /\(connected 0, connect timeout 1, error 0, dropped 0\)/);
});

test("a destroy with an error that has a code is outcome e and keeps the code", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").destroy(Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:1"), { code: "ECONNREFUSED" }));
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => token.code), ["sue"]);
  assert.match(windowLines(lines)[0], /\(connected 0, connect timeout 0, error 1, dropped 0\).*; error codes ECONNREFUSED 1;/);
});

test("a destroy with an error without a code is outcome e and keeps the message", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("boom"));
  reportDialQueue(torrent);
  assert.match(windowLines(lines)[0], /error 1, dropped 0\).*; error codes boom 1;/);
});

test("a destroy with no argument before any connect is outcome d", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").destroy();
  torrent.addPeer("10.0.0.2:2", "tracker");
  peerOf(torrent, "10.0.0.2:2").destroy(null);
  reportDialQueue(torrent);
  assert.deepEqual(allTokens(lines).map((token) => token.code), ["sud", "sud"]);
  assert.match(windowLines(lines)[0], /\(connected 0, connect timeout 0, error 0, dropped 2\)/);
});

test("a destroy with an error after a connect leaves the outcome c and records nothing new", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  const peer = peerOf(torrent, "10.0.0.1:1");
  peer.onConnect();
  reportDialQueue(torrent);
  assert.equal(windowLines(lines).length, 1);
  peer.destroy(new Error("socket closed"));
  reportDialQueue(torrent);
  assert.equal(windowLines(lines).length, 1, "the later destroy settled nothing");
  assert.deepEqual(allTokens(lines).map((token) => token.code), ["suc"]);
});

test("a second destroy of a peer that already settled records no second outcome", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  const peer = peerOf(torrent, "10.0.0.1:1");
  peer.destroy(new Error("connect timeout"));
  peer.destroy(new Error("other"));
  reportDialQueue(torrent);
  assert.match(windowLines(lines)[0], /: 1 dial\(s\) settled \(connected 0, connect timeout 1, error 0, dropped 0\)/);
});

test("the outcome is recorded before the original destroy runs, and its arguments reach it unchanged", CHECK, () => {
  const { torrent, lines } = measured();
  const seenByOriginal = [];
  torrent.whenPeerDestroyStarts = () => {
    reportDialQueue(torrent);
    seenByOriginal.push(windowLines(lines).length);
  };
  torrent.addPeer("10.0.0.1:1", "tracker");
  const peer = peerOf(torrent, "10.0.0.1:1");
  const err = new Error("connect timeout");
  peer.destroy(err, "extra");
  assert.equal(seenByOriginal[0], 1, "the window line had the dial when the original started");
  assert.equal(peer.destroyCalls[0].length, 2);
  assert.equal(peer.destroyCalls[0][0], err);
  assert.equal(peer.destroyCalls[0][1], "extra");
  torrent.addPeer("10.0.0.2:2", "tracker");
  const second = peerOf(torrent, "10.0.0.2:2");
  second.destroy();
  assert.deepEqual(second.destroyCalls[0], []);
});

// ---------------------------------------------------------------- window line

test("two dials settled are written as the line of the spec scenario", CHECK, () => {
  const { torrent, clock, lines } = measured();
  // A dial that ended before: its address is dialled again below, which makes the second dial a repeat.
  torrent._addPeer("10.0.0.2:2", "tcp", "tracker");
  clock.set(5003);
  peerOf(torrent, "10.0.0.2:2").destroy(new Error("connect timeout"));
  reportDialQueue(torrent);
  lines.length = 0;

  clock.set(10_000);
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.1:1", "tracker");
  clock.set(101_912);
  torrent._addPeer("10.0.0.2:2", "tcp", "tracker");
  clock.set(103_412);
  torrent.holdDrain = false;
  dial(torrent);
  dial(torrent);
  clock.set(103_824);
  peerOf(torrent, "10.0.0.1:1").onConnect();
  clock.set(108_415);
  peerOf(torrent, "10.0.0.2:2").destroy(new Error("connect timeout"));
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.3:3", "tracker");
  torrent.addPeer("10.0.0.4:4", "tracker");
  reportDialQueue(torrent);

  assert.equal(lines.length, 1);
  assert.match(
    lines[0],
    new RegExp(
      `^dial-queue: \\[${HASH8}\\] window \\d+\\.\\ds: 2 dial\\(s\\) settled ` +
      "\\(connected 1, connect timeout 1, error 0, dropped 0\\), 1 repeat; queue 2; " +
      "dials 93412\\.93412\\.0\\.sUc\\.412 1500\\.-\\.1\\.rTo\\.5003$"
    )
  );
});

test("the error codes are listed only with errors, in the order they were first seen", CHECK, () => {
  const { torrent, lines } = measured();
  const refused = () => Object.assign(new Error("x"), { code: "ECONNREFUSED" });
  const unreachable = () => Object.assign(new Error("y"), { code: "EHOSTUNREACH" });
  for (const [addr, err] of [["10.0.0.1:1", unreachable()], ["10.0.0.2:2", refused()], ["10.0.0.3:3", unreachable()]]) {
    torrent.addPeer(addr, "tracker");
    peerOf(torrent, addr).destroy(err);
  }
  torrent.addPeer("10.0.0.4:4", "tracker");
  peerOf(torrent, "10.0.0.4:4").onConnect();
  reportDialQueue(torrent);
  assert.match(windowLines(lines)[0], /\(connected 1, connect timeout 0, error 3, dropped 0\), 0 repeat; queue 0; error codes EHOSTUNREACH 2, ECONNREFUSED 1; dials /);
});

test("a window line has the resume clause while a burst is open and not after it reached its target or before any burst", CHECK, () => {
  const { torrent, clock, lines } = measured({ measureOptions: NO_HEAP });
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.doesNotMatch(windowLines(lines)[0], /resume \+/, "no burst yet");

  torrent._numConns = 10;
  noteVerifiedForDialQueue(torrent, { askedAgoMs: 0 });
  clock.set(1000);
  torrent._numConns = 3;
  noteVerifiedForDialQueue(torrent, { askedAgoMs: 0 }); // a gap longer than any: the burst, target 10
  clock.set(6000);
  torrent.addPeer("10.0.0.2:2", "tracker");
  peerOf(torrent, "10.0.0.2:2").onConnect(); // connected 4 of 10
  reportDialQueue(torrent);
  assert.match(windowLines(lines)[1], /queue 0; resume \+5\.0s; dials /);

  torrent._numConns = 10;
  torrent._drain(); // the target is reached: the burst is over
  torrent.addPeer("10.0.0.3:3", "tracker");
  peerOf(torrent, "10.0.0.3:3").onConnect();
  reportDialQueue(torrent);
  assert.equal(windowLines(lines).length, 3);
  assert.doesNotMatch(windowLines(lines)[2], /resume \+/);
});

test("a call with nothing new writes nothing, and each line holds only the dials settled since the one before", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").onConnect();
  reportDialQueue(torrent);
  assert.equal(lines.length, 1);
  reportDialQueue(torrent);
  assert.equal(lines.length, 1, "nothing settled since the last line");
  torrent.addPeer("10.0.0.2:2", "tracker");
  peerOf(torrent, "10.0.0.2:2").destroy();
  reportDialQueue(torrent);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /: 1 dial\(s\) settled/);
  assert.equal(tokensOf(lines[1]).length, 1);
  assert.equal(tokensOf(lines[0]).length, 1);
});

test("the counts and error codes of a line are those of its own window", CHECK, () => {
  const { torrent, lines } = measured();
  torrent._addPeer("10.0.0.1:1", "utp", "tracker");
  peerOf(torrent, "10.0.0.1:1").destroy(Object.assign(new Error("x"), { code: "ECONNREFUSED" }));
  torrent._addPeer("10.0.0.1:1", "utp", "tracker"); // a repeat dial
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("connect timeout"));
  reportDialQueue(torrent);
  assert.match(lines[0], /: 2 dial\(s\) settled \(connected 0, connect timeout 1, error 1, dropped 0\), 1 repeat; queue 0; error codes ECONNREFUSED 1; dials /);
  torrent.addPeer("10.0.0.2:2", "tracker");
  peerOf(torrent, "10.0.0.2:2").onConnect();
  reportDialQueue(torrent);
  assert.match(lines[1], /: 1 dial\(s\) settled \(connected 1, connect timeout 0, error 0, dropped 0\), 0 repeat; queue 0; dials /);
  torrent.addPeer("10.0.0.3:3", "tracker");
  peerOf(torrent, "10.0.0.3:3").destroy(Object.assign(new Error("y"), { code: "ETIMEDOUT" }));
  reportDialQueue(torrent);
  assert.match(lines[2], /error 1, dropped 0\), 0 repeat; queue 0; error codes ETIMEDOUT 1; dials /);
});

test("an error whose message only mentions a timeout is outcome e, not o", CHECK, () => {
  const { torrent, lines } = measured();
  torrent.addPeer("10.0.0.1:1", "tracker");
  peerOf(torrent, "10.0.0.1:1").destroy(new Error("handshake timeout"));
  reportDialQueue(torrent);
  assert.match(lines[0], /\(connected 0, connect timeout 0, error 1, dropped 0\).*; error codes handshake timeout 1;/);
});
