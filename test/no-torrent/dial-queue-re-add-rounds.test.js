/**
 * @file The dial queue stops WebTorrent's endless re-add of a failed address:
 * a re-add that would start a second round is refused until a source reports
 * the address again (torrent-tv/meta#498, AC-2 and AC-3; OpenSpec change
 * `end-re-add-rounds`, `specs/torrent-dial-queue`).
 *
 * The torrent, its peers and its clock are fakes that copy WebTorrent 2.8.5,
 * the close handler of a dialled connection included (`lib/torrent.js:2122-2150`,
 * `helpers/dial-queue-fakes.js`): a fake torrent sets no real timer, a check
 * runs the re-add timers by hand with `fireReAdds`. Nothing here makes a
 * client, a socket or a torrent. A check that expects a refusal also checks
 * what is admitted, so it cannot pass before the module exists.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allTokens,
  describeQueueDials,
  describeQueueReAdds,
  dial,
  fakeTorrent,
  fireReAdds,
  limitReAddRounds,
  limited,
  measureDialQueue,
  measured,
  pushedPeer,
  reportDialQueue
} from "./helpers/dial-queue-fakes.js";

const CHECK = { timeout: 10_000 };

const ADDR = "10.0.0.1:6881";
const OTHER = "10.0.0.2:6881";

const counts = (torrent) => /admitted (\d+), refused (\d+)$/.exec(describeQueueReAdds([torrent]))?.slice(1).map(Number);
const records = (torrent) => Number(/address records (\d+)$/.exec(describeQueueDials([torrent]))?.[1]);
const live = (torrent, addr) => torrent._peers.get(addr);
/**
 * A dial ends 1000 ms after the last event: the time of a round end (when its dial was taken) and the time of a
 * report are then never the same millisecond, a case the specification does not decide.
 */
const endDial = (torrent, addr, error) => {
  torrent.clock.advance(1000);
  live(torrent, addr).destroy(error);
};
const timeOut = (torrent, addr) => endDial(torrent, addr, new Error("connect timeout"));
const refuse = (torrent, addr) => endDial(torrent, addr, Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));

/**
 * One whole round of `addr` as WebTorrent runs it with uTP on, every dial timing out: the reported dial
 * (`retries` 0), three re-adds (`retries` 1 to 3) and the TCP fallback (`retries` 0). The fallback has
 * timed out when it returns; the re-add that follows it is not run.
 */
function failWholeRound(ctx, addr) {
  const { torrent, clock } = ctx;
  assert.equal(torrent.addPeer(addr, "tracker"), true, "a source reports the address");
  for (let retry = 1; retry <= 3; retry += 1) {
    clock.advance(1000);
    timeOut(torrent, addr);
    clock.advance(1000);
    assert.equal(fireReAdds(torrent), 1, "the close handler waits to re-add the address");
    assert.equal(live(torrent, addr).retries, retry, "the re-add is dialled");
  }
  clock.advance(1000);
  timeOut(torrent, addr); // the third retry: the close handler re-adds the TCP fallback at once, with retries 0
  assert.equal(live(torrent, addr).retries, 0, "the fallback is dialled");
  clock.advance(1000);
  timeOut(torrent, addr);
}

/** The result of the last re-add the close handler made. */
const lastReAdd = (torrent) => torrent.reAdds.at(-1);

// ---------------------------------------------------------------- the round end and the refusal

test("the re-add after a TCP fallback that timed out is refused: nothing is queued, the address and its record are gone", CHECK, () => {
  const ctx = limited();
  const { torrent } = ctx;
  failWholeRound(ctx, ADDR);
  const peersBefore = torrent.made.length;
  assert.equal(fireReAdds(torrent), 1);
  assert.equal(lastReAdd(torrent).result, null, "the second round is refused");
  assert.equal(torrent.made.length, peersBefore, "no peer was made");
  assert.equal(torrent._queue.length, 0);
  assert.equal(live(torrent, ADDR), undefined, "the address has no entry in _peers");
  assert.equal(records(torrent), 0, "the address has no record");
  assert.deepEqual(counts(torrent), [4, 1]);
});

test("a fallback that ends in an error ends the round as a timeout does", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  torrent.addPeer(ADDR, "tracker");
  for (let retry = 0; retry < 4; retry += 1) {
    clock.advance(1000);
    timeOut(torrent, ADDR);
    fireReAdds(torrent);
  }
  refuse(torrent, ADDR);
  fireReAdds(torrent);
  assert.equal(lastReAdd(torrent).result, null);
  assert.deepEqual(counts(torrent), [4, 1]);
});

test("a report between the fallback's dial and its timeout lets the re-add through to the original", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  torrent.addPeer(ADDR, "tracker");
  for (let retry = 0; retry < 4; retry += 1) {
    clock.advance(1000);
    timeOut(torrent, ADDR);
    fireReAdds(torrent);
  }
  // the fallback was dialled at the clock now; the source repeats the address while the dial runs
  clock.advance(1000);
  assert.equal(torrent.addPeer(ADDR, "tracker"), false, "WebTorrent refuses the repeat of a peer it holds");
  clock.advance(1000);
  timeOut(torrent, ADDR);
  const made = torrent.made.length;
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result, "the re-add reaches the original and makes a peer");
  assert.equal(torrent.made.length, made + 1);
  assert.deepEqual(counts(torrent), [5, 0]);
});

test("a report made before the fallback was dialled does not save the re-add after it", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  torrent.addPeer(ADDR, "tracker");
  clock.advance(1000);
  timeOut(torrent, ADDR);
  fireReAdds(torrent); // retry 1 is dialled
  clock.advance(1000);
  assert.equal(torrent.addPeer(ADDR, "tracker"), false, "the source repeats the address during the first retry");
  for (let retry = 0; retry < 3; retry += 1) {
    clock.advance(1000);
    timeOut(torrent, ADDR);
    fireReAdds(torrent);
  }
  clock.advance(1000);
  timeOut(torrent, ADDR); // the fallback, dialled after that report
  fireReAdds(torrent);
  assert.equal(lastReAdd(torrent).result, null);
  assert.deepEqual(counts(torrent), [4, 1]);
});

test("a report after the fallback timed out, before its re-add, starts a new round and the waiting re-add passes", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  failWholeRound(ctx, ADDR);
  clock.advance(500);
  assert.equal(torrent.addPeer(ADDR, "tracker"), true, "the address left _peers with the destroyed peer, so the report is queued");
  const reported = live(torrent, ADDR);
  assert.equal(fireReAdds(torrent), 1);
  assert.equal(lastReAdd(torrent).result, null, "the waiting re-add finds the reported peer: WebTorrent's own duplicate answer");
  assert.equal(live(torrent, ADDR), reported);
  assert.deepEqual(counts(torrent), [4, 0], "it was not refused");
  assert.equal(records(torrent), 1, "the record of the address is kept");
});

test("after a refusal the next report queues the address as new: origin s, no earlier dials, and a round of its own", CHECK, () => {
  const ctx = limited();
  const { torrent, clock, lines } = ctx;
  failWholeRound(ctx, ADDR);
  fireReAdds(torrent);
  assert.equal(records(torrent), 0);
  clock.advance(60_000);
  assert.equal(torrent.addPeer(ADDR, "tracker"), true, "WebTorrent accepts the address again");
  assert.equal(records(torrent), 1, "a new record");
  live(torrent, ADDR).onConnect();
  reportDialQueue(torrent);
  const last = allTokens(lines).at(-1);
  assert.equal(last.before, 0, "the new record has no earlier dial");
  assert.equal(last.code, "suc", "queued by a report (s), over uTP (u), connected (c)");
});

test("a second whole round after the report runs as the first: four re-adds admitted, then one refusal", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  failWholeRound(ctx, ADDR);
  fireReAdds(torrent);
  assert.deepEqual(counts(torrent), [4, 1]);
  clock.advance(60_000);
  failWholeRound(ctx, ADDR);
  assert.deepEqual(counts(torrent), [8, 1]);
  fireReAdds(torrent);
  assert.deepEqual(counts(torrent), [8, 2]);
  assert.equal(records(torrent), 0);
});

test("the refusal of one address leaves another address in its round", CHECK, () => {
  const ctx = limited();
  const { torrent, clock } = ctx;
  torrent.addPeer(OTHER, "dht");
  clock.advance(1000);
  failWholeRound(ctx, ADDR);
  fireReAdds(torrent); // the refusal of ADDR
  timeOut(torrent, OTHER);
  assert.equal(fireReAdds(torrent), 1);
  assert.ok(lastReAdd(torrent).result, "OTHER's retry is admitted");
  assert.equal(lastReAdd(torrent).addr, OTHER);
  assert.equal(records(torrent), 1, "only OTHER keeps a record");
});

// ---------------------------------------------------------------- a re-add WebTorrent would not accept is not refused

/** A measured, limited torrent whose own `_addPeer` records each call and its answer (the original the wrapper calls). */
function spied() {
  const ctx = measured();
  const { torrent } = ctx;
  const calls = [];
  const original = torrent._addPeer;
  torrent._addPeer = function spy(...args) {
    const result = original.apply(this, args);
    calls.push({ args, result });
    return result;
  };
  limitReAddRounds(torrent);
  return { ...ctx, calls };
}

/** Run one waiting re-add timer of the close handler, taken out of the list. */
function runTimer(torrent, timer) {
  const at = torrent.reAddTimers.indexOf(timer);
  assert.notEqual(at, -1, "the timer is waiting");
  torrent.reAddTimers.splice(at, 1);
  timer.run();
}

/**
 * Two chains of `ADDR` in one torrent. Chain 1 starts from a report. During its first reconnect wait a second source
 * reports the address: it has left `_peers`, so WebTorrent accepts it and chain 2 starts. The two chains then take
 * turns, each timer running while the address is absent from `_peers` (so each re-add is accepted), until chain 1's
 * retry 3 fails and its TCP fallback is dialled and times out: the round end. Both reports are older than that dial.
 * Returns the two timers that wait then: `refire`, chain 1's re-add after the round end (1 s), and `rival`,
 * chain 2's re-add of its retry 3 (15 s).
 */
function twoChainsAtRoundEnd(ctx) {
  const { torrent, clock } = ctx;
  assert.equal(torrent.addPeer(ADDR, "tracker"), true, "chain 1 starts from a report");
  timeOut(torrent, ADDR);
  clock.advance(500);
  assert.equal(torrent.addPeer(ADDR, "dht"), true, "a report during the reconnect wait is accepted: chain 2");
  timeOut(torrent, ADDR);
  assert.equal(torrent.reAddTimers.length, 2, "both chains wait to re-add the address");
  for (let step = 0; step < 4; step += 1) {
    const [next] = torrent.reAddTimers;
    runTimer(torrent, next);
    assert.ok(live(torrent, ADDR), "the re-add of the chain whose turn it is is accepted");
    timeOut(torrent, ADDR);
  }
  runTimer(torrent, torrent.reAddTimers[0]); // chain 1, retry 3
  assert.equal(live(torrent, ADDR).retries, 3);
  timeOut(torrent, ADDR); // the close handler re-adds the TCP fallback at once
  assert.equal(live(torrent, ADDR).retries, 0, "chain 1's fallback is dialled");
  timeOut(torrent, ADDR);
  assert.equal(live(torrent, ADDR), undefined, "the address is absent from _peers");
  const refire = torrent.reAddTimers.find((timer) => timer.ms === 1000);
  const rival = torrent.reAddTimers.find((timer) => timer.ms === 15_000);
  assert.equal(torrent.reAddTimers.length, 2);
  assert.ok(refire && rival, "chain 1 waits 1 s after the fallback, chain 2 waits 15 s after its retry 2");
  assert.deepEqual(counts(torrent), [6, 0]);
  assert.equal(records(torrent), 1);
  return { refire, rival };
}

/** The calls the original got after `since` and what it answered. */
const callsSince = (calls, since) => calls.slice(since).map((call) => ({ addr: call.args[0], answered: call.result }));

/**
 * A second peer of `ADDR` in `_peers` at the round end of the first chain, with no source report since: a peer queued
 * outside `addPeer` and `_addPeer`, origin `r`, as the check "a dial that connects clears the round end" makes it.
 * The state the specification names (another chain's peer queued or dialling, the round end newer than every report)
 * is not one that the close handler and the reports alone reach in this fake: a peer that holds the address while the
 * fallback is dialled would have refused the fallback, and a peer admitted after the round end needs a later report.
 */
function holdAddress(torrent) {
  const hand = pushedPeer(torrent, ADDR, "tcpOutgoing");
  torrent._registerPeer(hand);
  torrent._queue.push(hand);
  torrent._drain();
  return hand;
}

test("the re-add of a round that ended is not refused while a second peer of the address is dialling, and the record stays", { ...CHECK, todo: "AC-2" }, () => {
  const ctx = spied();
  const { torrent, calls } = ctx;
  failWholeRound(ctx, ADDR);
  const hand = holdAddress(torrent);
  assert.ok(hand.conn, "the second peer is dialling");
  assert.equal(live(torrent, ADDR), hand);
  const before = calls.length;
  assert.equal(fireReAdds(torrent), 1);
  assert.deepEqual(callsSince(calls, before), [{ addr: ADDR, answered: null }], "the original was called and refused the duplicate itself");
  assert.deepEqual(counts(torrent), [4, 0], "the wrapper refused nothing");
  assert.equal(records(torrent), 1, "the record of the address is kept");
  assert.equal(live(torrent, ADDR), hand, "the second peer is untouched");
});

test("the same holds while the second peer waits in the queue", { ...CHECK, todo: "AC-2" }, () => {
  const ctx = spied();
  const { torrent, calls } = ctx;
  failWholeRound(ctx, ADDR);
  torrent.holdDrain = true; // the connection limit
  const hand = holdAddress(torrent);
  assert.deepEqual([...torrent._queue], [hand], "the second peer waits in the queue");
  const before = calls.length;
  assert.equal(fireReAdds(torrent), 1);
  assert.deepEqual(callsSince(calls, before), [{ addr: ADDR, answered: null }], "the original was called");
  assert.deepEqual(counts(torrent), [4, 0]);
  assert.equal(records(torrent), 1);
  assert.deepEqual([...torrent._queue], [hand], "the queue is untouched");
});

test("a report accepted during a reconnect wait starts a second chain: after the round end of one chain its re-add is refused, and the other chain's re-add finds no record and is admitted", CHECK, () => {
  const ctx = spied();
  const { torrent, calls } = ctx;
  const { refire, rival } = twoChainsAtRoundEnd(ctx);
  runTimer(torrent, refire); // nothing holds the address: chain 1's re-add is refused and its record deleted
  assert.deepEqual(counts(torrent), [6, 1]);
  assert.equal(records(torrent), 0);
  const before = calls.length;
  runTimer(torrent, rival); // chain 2's timer finds no record
  const peer = live(torrent, ADDR);
  assert.ok(peer, "the original made a peer");
  assert.deepEqual(callsSince(calls, before), [{ addr: ADDR, answered: peer }]);
  assert.deepEqual(counts(torrent), [7, 1], "admitted, not refused");
  assert.equal(records(torrent), 1, "the push made a new record");
});

test("a re-add after a round end with no later report is not refused while the torrent is paused: the original answers and the record stays", { ...CHECK, todo: "AC-2" }, () => {
  const ctx = spied();
  const { torrent, calls } = ctx;
  failWholeRound(ctx, ADDR);
  torrent.paused = true;
  const before = calls.length;
  assert.equal(fireReAdds(torrent), 1);
  assert.deepEqual(callsSince(calls, before), [{ addr: ADDR, answered: null }], "the original was called and refused the paused torrent itself");
  assert.deepEqual(counts(torrent), [4, 0], "the wrapper refused nothing");
  assert.equal(records(torrent), 1, "the record of the address is kept");
  assert.equal(torrent.made.length, 5, "no peer was made");
});

test("a re-add after a round end with no later report is not refused once the torrent is destroyed: the original answers and the record stays", { ...CHECK, todo: "AC-2" }, () => {
  const ctx = spied();
  const { torrent, calls } = ctx;
  failWholeRound(ctx, ADDR);
  torrent.destroyed = true; // the close handler returns at once on a destroyed torrent, so the re-add is made by hand
  const before = calls.length;
  assert.equal(torrent._addPeer(ADDR, "tcp", "tracker"), null);
  assert.deepEqual(callsSince(calls, before), [{ addr: ADDR, answered: null }], "the original was called and refused the destroyed torrent itself");
  assert.deepEqual(counts(torrent), [4, 0]);
  assert.equal(records(torrent), 1, "the record of the address is kept");
});

// ---------------------------------------------------------------- what is not a round end

test("a reported peer that times out is no round end: its retry is admitted", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result);
  assert.deepEqual(counts(torrent), [1, 0]);
});

test("a reported peer that waited in the queue and is dialled later is no round end either", CHECK, () => {
  const { torrent, clock } = limited();
  torrent.holdDrain = true; // the connection limit: the reported address waits in the queue
  torrent.addPeer(ADDR, "tracker");
  torrent.holdDrain = false;
  clock.advance(1000);
  dial(torrent);
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result, "its retry is admitted although the dial was taken after the report");
  assert.deepEqual(counts(torrent), [1, 0]);
});

test("a retry of a round (retries 2) that fails is no round end: the next re-add is admitted", CHECK, () => {
  const { torrent } = limited();
  torrent._addPeer(ADDR, "utp", "tracker");
  live(torrent, ADDR).retries = 2; // WebTorrent sets it right after `_addPeer` returns
  refuse(torrent, ADDR);
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result);
  assert.deepEqual(counts(torrent), [2, 0], "the dial itself and the re-add after it");
});

test("retries is read when the dial settles: a retry dialled inside _addPeer, before retries is set, is no round end", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  timeOut(torrent, ADDR);
  fireReAdds(torrent); // retries 1 is set after the dial was taken
  assert.equal(live(torrent, ADDR).retries, 1);
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result, "the second re-add is admitted");
  assert.deepEqual(counts(torrent), [2, 0]);
});

test("a retry that waits in the queue and is dialled later is no round end either", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  timeOut(torrent, ADDR);
  torrent.holdDrain = true; // the connection limit: the re-add waits in the queue
  fireReAdds(torrent);
  torrent.holdDrain = false;
  assert.equal(torrent._queue.length, 1);
  dial(torrent);
  assert.equal(live(torrent, ADDR).retries, 1);
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.ok(lastReAdd(torrent).result);
  assert.deepEqual(counts(torrent), [2, 0]);
});

test("a fallback that waits in the queue and is dialled later ends the round when it times out", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  for (let retry = 0; retry < 3; retry += 1) {
    timeOut(torrent, ADDR);
    fireReAdds(torrent);
  }
  torrent.holdDrain = true;
  timeOut(torrent, ADDR); // the close handler re-adds the fallback at once
  assert.equal(torrent._queue.length, 1, "the fallback waits in the queue");
  torrent.holdDrain = false;
  dial(torrent);
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.equal(lastReAdd(torrent).result, null);
  assert.deepEqual(counts(torrent), [4, 1]);
});

test("a fallback dropped without an error is no round end: the next re-add is admitted", CHECK, () => {
  const { torrent } = limited();
  // two re-adds outside addPeer, both with retries 0 as a fallback has
  torrent._addPeer(ADDR, "tcp", "tracker");
  torrent._addPeer(OTHER, "tcp", "tracker");
  live(torrent, ADDR).destroy();
  live(torrent, OTHER).destroy(new Error("connect timeout"));
  fireReAdds(torrent);
  const [dropped, timedOut] = torrent.reAdds;
  assert.equal(dropped.addr, ADDR);
  assert.ok(dropped.result, "the dropped one is admitted");
  assert.equal(timedOut.addr, OTHER);
  assert.equal(timedOut.result, null, "the one that timed out is refused");
  assert.deepEqual(counts(torrent), [3, 1]);
});

test("a dial that connects clears the round end of its address", CHECK, () => {
  const { torrent } = limited();
  torrent._addPeer(ADDR, "tcp", "tracker"); // retries 0, outside addPeer: a fallback
  timeOut(torrent, ADDR); // the round end; its re-add waits
  // the address is dialled again with no report, as a peer queued by hand
  const hand = pushedPeer(torrent, ADDR, "tcpOutgoing");
  torrent._registerPeer(hand);
  torrent._queue.push(hand);
  torrent._drain();
  hand.onConnect();
  hand.destroy();
  fireReAdds(torrent);
  assert.ok(torrent.reAdds[0].result, "the re-add that waited since the round end is admitted");
  assert.deepEqual(counts(torrent), [2, 0]);
});

// ---------------------------------------------------------------- a peer that connects

test("a peer that connects keeps being re-added across rounds, retries passing 3 and the fallback", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  const retriesSeen = [];
  for (let connection = 0; connection < 8; connection += 1) {
    const peer = live(torrent, ADDR);
    assert.ok(peer, `connection ${connection} is dialled`);
    retriesSeen.push(peer.retries);
    peer.onConnect();
    peer.destroy();
    fireReAdds(torrent);
  }
  assert.deepEqual(retriesSeen, [0, 1, 2, 3, 0, 1, 2, 3], "two rounds, each ending in the fallback");
  assert.deepEqual(counts(torrent), [8, 0]);
});

test("a peer that connects and completes the handshake is re-added after each close", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  for (let connection = 0; connection < 6; connection += 1) {
    const peer = live(torrent, ADDR);
    assert.ok(peer, `connection ${connection} is dialled`);
    peer.onConnect();
    peer.onHandshake();
    peer.destroy();
    fireReAdds(torrent);
  }
  assert.deepEqual(counts(torrent), [6, 0]);
});

test("a fallback that times out ends the round even after earlier dials of the address connected", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer(ADDR, "tracker");
  for (let connection = 0; connection < 4; connection += 1) {
    live(torrent, ADDR).onConnect(); // retries 0, 1, 2, 3 all connect
    torrent.clock.advance(1000);
    live(torrent, ADDR).destroy();
    fireReAdds(torrent);
  }
  const fallback = live(torrent, ADDR);
  assert.equal(fallback.retries, 0);
  timeOut(torrent, ADDR);
  fireReAdds(torrent);
  assert.equal(lastReAdd(torrent).result, null);
  assert.deepEqual(counts(torrent), [4, 1]);
});

// ---------------------------------------------------------------- the transport of the round

test("an IPv6 address runs the same round over TCP and the fallback ends it", CHECK, () => {
  const ctx = limited();
  const { torrent } = ctx;
  const addr = "[::1]:6881";
  failWholeRound(ctx, addr);
  assert.ok(torrent.reAdds.every((reAdd) => reAdd.type === "tcp"), "WebTorrent re-adds an IPv6 address over tcp");
  assert.equal(torrent.made.length, 5);
  fireReAdds(torrent);
  assert.equal(lastReAdd(torrent).result, null);
  assert.deepEqual(counts(torrent), [4, 1]);
});

// ---------------------------------------------------------------- what the wrapper passes through unchanged

/** A torrent whose own `_addPeer` is a recording stub, measured and limited. */
function stubbed(answer) {
  const torrent = fakeTorrent();
  const calls = [];
  torrent._addPeer = function stub(...args) {
    calls.push({ self: this, args });
    return typeof answer === "function" ? answer(...args) : answer;
  };
  measureDialQueue(torrent, { log: () => {}, now: () => 0 });
  limitReAddRounds(torrent);
  return { torrent, calls };
}

test("a re-add with no round end reaches the original with the same arguments and its result comes back", CHECK, () => {
  const peer = { id: "made by the original" };
  const { torrent, calls } = stubbed(peer);
  assert.equal(torrent._addPeer(ADDR, "utp", "dht"), peer);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].self, torrent);
  assert.deepEqual(calls[0].args, [ADDR, "utp", "dht"]);
  assert.deepEqual(counts(torrent), [1, 0]);
});

test("a re-add the original answers with null is passed back and is not counted admitted", CHECK, () => {
  const { torrent, calls } = stubbed(null);
  assert.equal(torrent._addPeer(ADDR, "utp", "dht"), null);
  assert.equal(calls.length, 1);
  assert.deepEqual(counts(torrent), [0, 0]);
});

test("a call made inside addPeer reaches the original untouched and is no re-add", CHECK, () => {
  const { torrent, calls } = stubbed({ id: "peer" });
  assert.equal(torrent.addPeer(ADDR, "tracker"), true);
  assert.deepEqual(calls.map((call) => call.args), [[ADDR, "utp", "tracker"]]);
  assert.deepEqual(counts(torrent), [0, 0], "a report is not a re-add");
  assert.equal(torrent.addPeer(ADDR, "tracker"), true);
  assert.equal(calls.length, 2);
});

test("a call whose first argument is not a string reaches the original with the same arguments", CHECK, () => {
  const connection = { remoteAddress: "10.0.0.9" };
  const peer = { id: "webrtc peer" };
  const { torrent, calls } = stubbed(peer);
  assert.equal(torrent._addPeer(connection, "webrtc", "ws"), peer);
  assert.deepEqual(calls.map((call) => call.args), [[connection, "webrtc", "ws"]]);
  assert.equal(calls[0].args[0], connection);
  // the same torrent still counts a re-add, so the check cannot pass with the wrapper absent
  torrent._addPeer(ADDR, "utp", "dht");
  assert.deepEqual(counts(torrent), [1, 0]);
});

/** One script of reports, dials, connects, closes and re-adds, with the answers and the state after each step. */
function script(torrent) {
  const trace = [];
  const answer = (value) => (value && typeof value === "object" ? { addr: value.addr, type: value.type, source: value.source, retries: value.retries } : value);
  const note = (label, value) => trace.push({ label, value: answer(value), queue: torrent._queue.map((peer) => peer.addr), peers: [...torrent._peers.keys()], made: torrent.made.length });
  for (const [index, host] of ["1.1.1.1", "1.1.1.2", "1.1.1.3", "1.1.1.4"].entries()) note(`report ${host}`, torrent.addPeer(`${host}:${index + 1}`, "tracker"));
  note("report again", torrent.addPeer("1.1.1.1:1", "tracker"));
  note("report invalid", torrent.addPeer("not an address", "tracker"));
  note("direct", torrent._addPeer("1.1.1.9:9", "tcp", "pex"));
  torrent.holdDrain = true;
  note("report while held", torrent.addPeer("1.1.1.5:5", "dht"));
  torrent.holdDrain = false;
  note("drain", dial(torrent));
  for (const addr of ["1.1.1.1:1", "1.1.1.2:2"]) {
    live(torrent, addr).onConnect();
    live(torrent, addr).destroy();
    note(`closed ${addr}`, null);
  }
  live(torrent, "1.1.1.3:3").destroy(new Error("connect timeout"));
  live(torrent, "1.1.1.4:4").destroy(new Error("connect timeout"));
  for (let pass = 0; pass < 3; pass += 1) {
    const timers = torrent.reAddTimers.length;
    fireReAdds(torrent);
    note(`timers ${pass} (${timers})`, torrent.reAdds.at(-1)?.result ?? null);
    for (const addr of [...torrent._peers.keys()]) {
      const peer = live(torrent, addr);
      if (!peer.connected && peer.conn) {
        peer.onConnect();
        peer.destroy();
      }
    }
  }
  return trace;
}

test("with no fallback failing, a torrent with the wrapper gives the same queue, dials and answers as one without", CHECK, () => {
  const plain = measured().torrent;
  const wrapped = limited().torrent;
  assert.deepEqual(script(wrapped), script(plain));
  assert.ok(wrapped.reAdds.length >= 4, "the script re-adds addresses");
  assert.ok(counts(wrapped)?.[0] >= 4, "the wrapper counted them admitted");
});

test("limitReAddRounds installs once: a second call changes nothing and a refusal is counted once", CHECK, () => {
  const ctx = limited();
  const { torrent } = ctx;
  const installed = torrent._addPeer;
  limitReAddRounds(torrent);
  assert.equal(torrent._addPeer, installed);
  failWholeRound(ctx, ADDR);
  fireReAdds(torrent);
  assert.deepEqual(counts(torrent), [4, 1]);
});

test("on a torrent measureDialQueue has not measured, limitReAddRounds installs nothing", CHECK, () => {
  const bare = fakeTorrent();
  const original = bare._addPeer;
  limitReAddRounds(bare);
  assert.equal(bare._addPeer, original);
  assert.deepEqual(counts(bare), [0, 0]);
  // the control: a measured torrent does get the wrapper
  const { torrent } = measured();
  const measuredOriginal = torrent._addPeer;
  limitReAddRounds(torrent);
  assert.notEqual(torrent._addPeer, measuredOriginal);
});

// ---------------------------------------------------------------- the bound on the queue

/** Report `count` distinct addresses, time every dial out, and run the re-add timers `passes` times. */
function failEverything(torrent, count, passes) {
  const addrs = Array.from({ length: count }, (_, index) => `10.1.${Math.floor(index / 250)}.${(index % 250) + 1}:6881`);
  for (const addr of addrs) torrent.addPeer(addr, "dht");
  for (let pass = 0; pass < passes; pass += 1) {
    for (const addr of addrs) if (live(torrent, addr)?.conn) timeOut(torrent, addr);
    fireReAdds(torrent);
  }
  return addrs;
}

test("200 addresses reported once whose dials all time out leave nothing in the torrent, the queue or the records", CHECK, () => {
  const { torrent } = limited();
  failEverything(torrent, 200, 12);
  assert.equal(torrent._queue.length, 0);
  assert.equal(torrent._peers.size, 0);
  assert.equal(torrent.reAddTimers.length, 0, "no re-add is waiting");
  assert.equal(records(torrent), 0);
  assert.deepEqual(counts(torrent), [4 * 200, 200]);
});

test("the same script without the wrapper keeps the addresses cycling", { ...CHECK }, () => {
  const { torrent } = measured();
  failEverything(torrent, 200, 12);
  assert.equal(torrent._peers.size, 200, "every address is still in the torrent");
  assert.equal(records(torrent), 200);
});

// ---------------------------------------------------------------- the installed WebTorrent

const WEBTORRENT = ["node_modules", "webtorrent", "lib"];
const readLib = (name) => readFileSync(new URL(`../../${[...WEBTORRENT, name].join("/")}`, import.meta.url), "utf8");

/** The body of the method `name` of a class source: from its header to the next method header at the same indent. */
function methodBody(source, name) {
  const header = new RegExp(`^  ${name} \\(.*\\) \\{$`, "m").exec(source);
  if (!header) return null;
  const rest = source.slice(header.index + header[0].length);
  const end = /^  \}$/m.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

/** The three properties the rule rests on, as failures: an empty list when the sources have them. */
function roundProblems(torrentSource, peerSource) {
  const problems = [];
  const drain = methodBody(torrentSource, "_drain") ?? "";
  const close = /conn\.on\('close', \(\) => \{([\s\S]*?)\n    \}\)/.exec(drain)?.[1] ?? "";
  const fallback = /if \(peer\.retries >= RECONNECT_WAIT\.length\) \{([\s\S]*?)\n      \}\n/.exec(close)?.[1] ?? "";
  const timer = /setTimeout\(\(\) => \{([\s\S]*?)\}, ms\)/.exec(close)?.[1] ?? "";
  if (!/\n\s+if \(newPeer\) newPeer\.retries = 0\n/.test(fallback) || !/this\._addPeer\(peer\.addr, 'tcp', peer\.source\)/.test(fallback)) {
    problems.push("the fallback re-add with retries 0 inside the retries >= RECONNECT_WAIT.length branch");
  }
  if (!/newPeer\.retries = peer\.retries \+ 1/.test(timer) || !/this\._addPeer\(peer\.addr, type, peer\.source\)/.test(timer)) {
    problems.push("the timed re-add with retries + 1");
  }
  if (!/^const RECONNECT_WAIT = \[1_000, 5_000, 15_000\]$/m.test(torrentSource)) problems.push("RECONNECT_WAIT of three waits");
  const resets = [...peerSource.matchAll(/this\.retries = 0\b/g)];
  const constructorBody = methodBody(peerSource, "constructor") ?? "";
  const handshakeBody = methodBody(peerSource, "onHandshake") ?? "";
  if (!/this\.retries = 0\b/.test(constructorBody)) problems.push("retries starting at 0 in the constructor");
  if (!/this\.retries = 0\b/.test(handshakeBody)) problems.push("retries reset after the handshake");
  if (resets.length !== 2) problems.push(`this.retries = 0 in exactly two places, found ${resets.length}`);
  return problems;
}

test("the installed WebTorrent has the round the rule ends: the fallback with retries 0, retries + 1 and a reset only on a handshake", CHECK, () => {
  assert.deepEqual(roundProblems(readLib("torrent.js"), readLib("peer.js")), []);
});

test("the check of the installed WebTorrent fails when the fallback, the retry count or a reset changes", CHECK, () => {
  const torrentSource = readLib("torrent.js");
  const peerSource = readLib("peer.js");
  const without = (source, text, replacement = "") => {
    assert.ok(source.includes(text), `the source has ${text}`);
    return source.replace(text, replacement);
  };
  const mutants = [
    ["the fallback no longer resets retries", without(torrentSource, "if (newPeer) newPeer.retries = 0\n"), peerSource],
    ["the timed re-add no longer counts", without(torrentSource, "newPeer.retries = peer.retries + 1", "newPeer.retries = 1"), peerSource],
    ["a fourth wait", without(torrentSource, "[1_000, 5_000, 15_000]", "[1_000, 5_000, 15_000, 30_000]"), peerSource],
    ["a reset in a third place", torrentSource, without(peerSource, "this.sentPe1 = false", "this.sentPe1 = false\n    this.retries = 0")],
    ["no reset on the handshake", torrentSource, without(peerSource, "clearTimeout(this.handshakeTimeout)\n\n    this.retries = 0\n", "clearTimeout(this.handshakeTimeout)\n")],
    ["no start value", torrentSource, without(peerSource, "this.retries = 0 // outgoing TCP connection retry count", "")]
  ];
  for (const [name, torrentMutant, peerMutant] of mutants) {
    assert.notDeepEqual(roundProblems(torrentMutant, peerMutant), [], name);
  }
});
