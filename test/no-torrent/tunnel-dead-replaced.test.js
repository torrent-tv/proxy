/**
 * @file A tunnel connection that stops answering is replaced, and what decides
 * it is derived from what the connection measured (torrent-tv/meta#541, AC-1 to
 * AC-5 and AC-9 of the proxy change `reconnect-dead-tunnel`; AC-17 to AC-21 of
 * `bound-first-tunnel-reply`: a connection with no measured reply is judged dead
 * only when one keepalive interval has passed with no link.probe, from its first
 * measured reply on by the larger of its handshake and its slowest reply).
 *
 * Two levels. The reply watch (`services/transport/tunnel-liveness.js`) is the
 * unit the deadline lives in, so every boundary of the derivation is checked on
 * it with a clock the check moves. The tunnel client is then checked through its
 * public factory against a real `ws` registry on 127.0.0.1: the handshake it
 * measures, the verdict, the replacement that opens before the old connection is
 * terminated, and the log line of each edge.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { typeOf } from "./helpers/contract-events.js";
import { fakeTiming, KEEPALIVE_MS, startBench } from "./helpers/tunnel-bench.js";

/** A backstop only: a check that never gets its event fails here and names what it waited for. */
const BOUND = 10_000;

/** The interval a check hands to the watch: the watch never assumes the keepalive's own value. */
const WATCH_INTERVAL_MS = 30_000;

/** The reply watch, imported where it is used: it is a new module, and only the checks of it depend on it. */
async function startWatch({ handshakeMs = 40, intervalMs = WATCH_INTERVAL_MS } = {}) {
  const { createReplyWatch } = await import("../../services/transport/tunnel-liveness.js");
  const clock = fakeTiming();
  /** @type {unknown[][]} */
  const dead = [];
  /** @type {unknown[][]} */
  const late = [];
  const watch = createReplyWatch({
    handshakeMs,
    intervalMs,
    timing: clock,
    onDead: (...details) => { dead.push(details); },
    onLate: (...details) => { late.push(details); }
  });
  return { watch, clock, dead, late, intervalMs };
}

/** A watch whose first ping was answered `replyMs` after it, inside the handshake time: one reply measured. */
async function watchAfterFirstReply({ handshakeMs = 40, replyMs = 10 } = {}) {
  const started = await startWatch({ handshakeMs });
  started.watch.pingSent();
  started.clock.advance(replyMs);
  started.watch.replyArrived();
  return started;
}

/**
 * A ping whose reply is read after its timer fired and before the verdict: the
 * only way a reply can be slower than the deadline and still be alive. The
 * deadline becomes that reply time.
 */
async function watchRaisedTo(replyMs, handshakeMs = 40) {
  const started = await watchAfterFirstReply({ handshakeMs });
  started.clock.hold();
  started.watch.pingSent();
  started.clock.advance(handshakeMs);
  started.clock.skip(replyMs - handshakeMs);
  started.watch.replyArrived();
  started.clock.flushDeferred();
  started.clock.hold(false);
  return started;
}

/** The index of each pattern's first line after the previous one's, or -1. */
function inOrder(lines, patterns) {
  const found = [];
  let from = 0;
  for (const pattern of patterns) {
    const at = lines.findIndex((line, index) => index >= from && pattern.test(line));
    found.push(at);
    from = at < 0 ? from : at + 1;
  }
  return found;
}

/**
 * The first connection (silent, listed by the registry) has a first ping that goes
 * unanswered for one keepalive interval, the deadline of a connection with no
 * measured reply; the replacement is open. A viewer's hint
 * starts the ping now: on a proxy that pings at once after its proof it joins
 * that ping, on one that waits for its keepalive it starts the ping, so every
 * check reaches the same state whichever way the first ping is sent.
 *
 * @param {Awaited<ReturnType<typeof startBench>>} bench
 */
async function judgeFirstDead(bench) {
  const [first] = bench.accepted;
  bench.client.verify("ping-now");
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  return bench.accepted[1];
}

const VERDICT = /^Tunnel: no link\.probe for /;
const CONNECTING = /^Connecting tunnel to /;
const CONNECTED = /^Tunnel connected\.$/;
const TERMINATED = /^Tunnel: the unanswered connection is terminated; the replacement is /;
/** The client's note that a newer connection ended while an older one is still open. */
const KEPT = /while the previous one is still open/;
/** Any line that says a dead connection was terminated, whatever the replacement did. */
const TERMINATED_ANY = /^Tunnel: the unanswered connection is terminated/;
/** The line that says the replacement answered a ping: the registration acknowledged. */
const REGISTERED = /the replacement answered a ping \(registered\)/;
/** The client's note of a reply that came after the verdict of its connection. */
const LATE = /after its verdict/;
const FIRST_REPLY = /^Tunnel: the first reply of this connection came /;
const RAISED = /^Tunnel: a reply of /;

/** The line of the first reply of a connection, its times as the client writes them. */
const firstReplyLine = (replyMs, handshakeMs) =>
  `Tunnel: the first reply of this connection came ${replyMs}ms after its ping (handshake ${handshakeMs}ms)`;

/** The line of a reply that is the slowest of its connection and longer than its handshake. */
const raisedLine = (replyMs, handshakeMs) =>
  `Tunnel: a reply of ${replyMs}ms is the slowest of this connection and longer than its handshake (${handshakeMs}ms); its deadline is now ${replyMs}ms`;

/** The verdict line of a connection with no measured reply: the keepalive interval is its bound. */
const firstPingVerdict = (waitedMs, handshakeMs, live = true) =>
  `Tunnel: no link.probe for ${waitedMs}ms (deadline ${KEEPALIVE_MS}ms = the keepalive interval, no reply measured on this connection yet; handshake ${handshakeMs}ms); judging this connection dead${live ? ", it is the live one: connecting a replacement first" : ""}`;

/**
 * A server move left connection 0 open and answering by hand only; connection 1,
 * the move's successor, is the live one and has been judged dead; its replacement
 * is refused (the upgrade of a proxy without a key, the proof of a proxy with one),
 * so connection 1 carries the tunnel again, dead and awaiting a replacement that
 * has not answered. The bench has no `supersede`: the server of the move does not
 * close connection 0.
 *
 * @param {import("node:test").TestContext} t
 * @param {boolean} keyed
 */
async function moveWithDeadLive(t, keyed) {
  // The client's reconnect delay is a global timer, moved here; the keepalive and the watch are on the injected clock.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bench = await startBench(t, {
    // Connection 0 has a deadline far from the manual probe, so its own watch judges nothing.
    handshakeMs: (attempt) => [1_000, 40][attempt] ?? 40,
    keyed,
    silent: (index) => index <= 1,
    refuse: (attempt) => !keyed && attempt === 2,
    refuseProof: (index) => keyed && index === 2
  });
  bench.client.connect();
  await bench.connected(1);
  const [old] = bench.accepted;
  if (keyed) {
    await bench.listed(old);
    // Its first ping (sent at its proof) is answered by hand: with a reply measured its deadline is its
    // long handshake time, so the interval that judges the live connection below does not judge this one.
    await bench.pinged(old, 1);
    bench.probe(old);
    await bench.echoed(old, 1);
  }
  bench.moving(old);
  await bench.connected(2);
  const live = bench.accepted[1];
  if (keyed) {
    await bench.listed(live);
  }
  bench.client.verify("ping-now");
  await bench.pinged(live, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.events.includes(keyed ? "close:2:1008" : "refuse:2"), "the replacement to be refused");
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 1, "the client to note that the refused connection ended");
  assert.equal(bench.linesMatching(VERDICT).length, 1, "the live connection was not judged dead");
  assert.equal(live.closed, false);
  assert.equal(bench.linesMatching(TERMINATED_ANY).length, 0, "the dead connection was terminated before any probe");
  return { bench, old, live };
}

// The reply watch: the deadline of a connection with no measured reply.

test("a connection that has measured no reply has the interval it was given as deadline, not its handshake time", { timeout: BOUND }, async () => {
  const { watch, intervalMs } = await startWatch({ handshakeMs: 116 });

  assert.equal(watch.deadlineMs(), intervalMs);
  assert.equal(watch.slowestReplyMs(), null);
});

test("the deadline of a first ping is the interval the watch was given, whatever the keepalive's own period is", { timeout: BOUND }, async () => {
  const { watch } = await startWatch({ handshakeMs: 116, intervalMs: 20_000 });

  assert.equal(watch.deadlineMs(), 20_000);
});

test("a first reply 235 ms after its ping, with a handshake time of 116 ms, is alive: no verdict, no late report, and it is measured", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late, intervalMs } = await startWatch({ handshakeMs: 116 });
  watch.pingSent();
  clock.advance(116);
  assert.equal(dead.length, 0, "judged at the handshake time");
  clock.skip(119);
  const reply = watch.replyArrived();
  clock.advance(10 * intervalMs);

  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
  assert.equal(reply.replyMs, 235);
  assert.equal(reply.deadlineMs, intervalMs, "the ping was sent under the interval");
  assert.equal(watch.slowestReplyMs(), 235);
});

test("the first reply sets the deadline of the next ping: a reply of 235 ms, handshake 116 ms, judges the next ping at 235 ms", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 116 });
  watch.pingSent();
  clock.advance(116);
  clock.skip(119);
  watch.replyArrived();
  assert.equal(watch.deadlineMs(), 235);

  watch.pingSent();
  clock.advance(234);
  assert.equal(dead.length, 0, "judged before the reply time of the first ping");
  clock.advance(1);
  assert.equal(dead.length, 1);
});

test("a first reply of 35 ms, below the handshake time of 116 ms, leaves the deadline of the next ping at 116 ms", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 116 });
  watch.pingSent();
  clock.advance(35);
  watch.replyArrived();
  assert.equal(watch.deadlineMs(), 116);

  watch.pingSent();
  clock.advance(115);
  assert.equal(dead.length, 0, "judged before the handshake time");
  clock.advance(1);
  assert.equal(dead.length, 1);
});

test("a first ping with no reply is judged dead exactly when the interval has passed, once, naming the interval, the handshake and no reply", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 116, intervalMs: 20_000 });
  watch.pingSent();

  clock.advance(19_999);
  assert.equal(dead.length, 0, "judged before the interval");
  clock.advance(1);
  assert.equal(dead.length, 1);
  const [details] = dead[0];
  assert.equal(details.waitedMs, 20_000);
  assert.equal(details.deadlineMs, 20_000);
  assert.equal(details.handshakeMs, 116);
  assert.equal(details.slowestReplyMs, null);
  clock.advance(10 * 20_000);
  assert.equal(dead.length, 1, "judged again");
});

test("a first reply exactly at the interval is alive", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await startWatch({ handshakeMs: 116, intervalMs: 20_000 });
  watch.pingSent();
  clock.advance(19_999);
  clock.skip(1);
  watch.replyArrived();
  clock.advance(10 * 20_000);

  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
  assert.equal(watch.slowestReplyMs(), 20_000);
});

test("a first reply read after the interval's timer fired and before the deferred check is alive", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late, intervalMs } = await startWatch({ handshakeMs: 116 });
  clock.hold();
  watch.pingSent();
  clock.advance(intervalMs);
  watch.replyArrived();
  clock.flushDeferred();

  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
});

test("a first ping's reply after its verdict is reported late once and is not learned from", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late, intervalMs } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(intervalMs);
  assert.equal(dead.length, 1);

  clock.skip(30);
  watch.replyArrived();
  clock.skip(30);
  watch.replyArrived();

  assert.equal(late.length, 1);
  assert.equal(watch.slowestReplyMs(), null);
});

// The reply watch: from the first measured reply on.

test("a reply that arrives exactly at the deadline of a connection that has measured a reply is alive", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await watchAfterFirstReply({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(39);
  clock.skip(1);
  watch.replyArrived();

  clock.advance(1_000);
  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
  assert.equal(watch.deadlineMs(), 40);
});

test("a reply slower than the deadline but read before the verdict is alive and raises the deadline to its time", { timeout: BOUND }, async () => {
  const { watch, dead } = await watchRaisedTo(55);

  assert.equal(dead.length, 0);
  assert.equal(watch.deadlineMs(), 55);
  assert.equal(watch.slowestReplyMs(), 55);
});

test("the raised deadline decides the next verdict: a missing reply is judged at 55 and not at 40", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await watchRaisedTo(55);
  assert.notEqual(watch.pingSent(), false);

  clock.advance(54);
  assert.equal(dead.length, 0, "judged at the handshake time again");
  clock.advance(1);
  assert.equal(dead.length, 1);
});

test("a reply faster than the handshake leaves the deadline at the handshake time", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(10);
  watch.replyArrived();

  assert.equal(watch.deadlineMs(), 40);
  assert.equal(watch.slowestReplyMs(), 10);
  clock.advance(1_000);
  assert.equal(dead.length, 0);
});

test("the deadline never falls on a connection: a fast reply after a slow one leaves it at the slow one", { timeout: BOUND }, async () => {
  const { watch, clock } = await watchRaisedTo(55);
  watch.pingSent();
  clock.advance(12);
  watch.replyArrived();

  assert.equal(watch.deadlineMs(), 55);
  assert.equal(watch.slowestReplyMs(), 55);
});

test("a reply that arrives after the verdict of a connection that has measured a reply is reported late and is not learned from", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await watchAfterFirstReply({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(40);
  assert.equal(dead.length, 1);
  const slowestBefore = watch.slowestReplyMs();

  clock.skip(30);
  watch.replyArrived();

  assert.equal(late.length, 1);
  assert.equal(watch.deadlineMs(), 40, "a dead tunnel raised its own deadline");
  assert.equal(watch.slowestReplyMs(), slowestBefore);
});

test("a connection is judged dead once, however long it stays silent", { timeout: BOUND }, async () => {
  const { watch, clock, dead, intervalMs } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(intervalMs);
  clock.advance(10 * KEEPALIVE_MS);

  assert.equal(dead.length, 1);
});

test("a handshake time of zero is a real deadline once a reply is measured: no verdict before the ping is sent, one as soon as it is judged after", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 0 });
  clock.advance(1_000);
  assert.equal(dead.length, 0, "judged with no ping outstanding");
  watch.pingSent();
  watch.replyArrived();
  assert.equal(watch.deadlineMs(), 0);

  watch.pingSent();
  clock.advance(0);
  assert.equal(dead.length, 1);
});

test("a replacement's watch starts with no reply measured: its first ping has the interval as deadline, and after its first reply its own handshake time is the floor", { timeout: BOUND }, async () => {
  const slow = await watchRaisedTo(55);
  const replacement = await startWatch({ handshakeMs: 25 });

  assert.equal(slow.watch.deadlineMs(), 55);
  assert.equal(replacement.watch.deadlineMs(), replacement.intervalMs);
  assert.equal(replacement.watch.slowestReplyMs(), null);
  replacement.watch.pingSent();
  replacement.clock.advance(10);
  replacement.watch.replyArrived();
  assert.equal(replacement.watch.deadlineMs(), 25, "the predecessor's reply time was inherited");
});

test("one ping at a time: a second ping while one waits is refused and a reply makes the next possible", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  assert.notEqual(watch.pingSent(), false);
  assert.equal(watch.pingSent(), false);

  clock.advance(5);
  watch.replyArrived();
  assert.notEqual(watch.pingSent(), false);
  clock.advance(39);
  assert.equal(dead.length, 0, "judged before the deadline of the ping sent after the reply");
});

test("a stopped watch leaves no timer and judges nothing", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  watch.stop();
  assert.equal(clock.armed(), 0, "the timer of the outstanding ping was left armed");
  clock.advance(10 * KEEPALIVE_MS);

  assert.equal(dead.length, 0);
});

test("a watch stopped before a ping judges no ping tried after it", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  watch.stop();
  watch.pingSent();
  clock.advance(10 * KEEPALIVE_MS);

  assert.equal(dead.length, 0);
});

test("a reply that no ping waits for is not learned from and not reported late", { timeout: BOUND }, async () => {
  const { watch, clock, late } = await startWatch({ handshakeMs: 40 });
  const slowestBefore = watch.slowestReplyMs();
  const deadlineBefore = watch.deadlineMs();
  clock.skip(500);
  watch.replyArrived();

  assert.equal(watch.deadlineMs(), deadlineBefore);
  assert.equal(watch.slowestReplyMs(), slowestBefore);
  assert.equal(late.length, 0);
});

// The reply watch: the verdict is taken after what was already received was read.

test("the verdict is not taken inside the timer: it waits for the deferred check", { timeout: BOUND }, async () => {
  const { watch, clock, dead, intervalMs } = await startWatch({ handshakeMs: 40 });
  clock.hold();
  watch.pingSent();
  clock.advance(intervalMs);
  assert.equal(dead.length, 0, "judged inside the timer callback");

  clock.flushDeferred();
  assert.equal(dead.length, 1);
});

test("a reply read after the timer fired and before the deferred check is alive, on a connection that has measured a reply", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await watchAfterFirstReply({ handshakeMs: 40 });
  clock.hold();
  watch.pingSent();
  clock.advance(40);
  watch.replyArrived();
  clock.flushDeferred();

  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
});

// The reply watch: what an answered ping says about itself (the client writes its lines from it).

test("an answered ping says whether it was the connection's first reply and whether it raised the deadline", { timeout: BOUND }, async () => {
  const { watch, clock } = await startWatch({ handshakeMs: 116 });
  /** One ping answered `replyMs` after it, read when the clock is exactly there and the timer has not fired. */
  const answered = (replyMs) => {
    watch.pingSent();
    clock.advance(replyMs - 1);
    clock.skip(1);
    return watch.replyArrived();
  };

  const firstFast = answered(35);
  assert.equal(firstFast.first, true, "the first reply was not marked first");
  assert.equal(firstFast.raisedDeadline, false, "35 ms against a handshake of 116 raised the deadline");
  const secondFast = answered(35);
  assert.equal(secondFast.first, false, "a later reply was marked first");
  assert.equal(secondFast.raisedDeadline, false);
  const slow = answered(116);
  assert.equal(slow.raisedDeadline, false, "a reply equal to the deadline raised it");
  clock.hold();
  watch.pingSent();
  clock.advance(116);
  clock.skip(119);
  const raising = watch.replyArrived();
  clock.flushDeferred();
  clock.hold(false);
  assert.equal(raising.first, false);
  assert.equal(raising.raisedDeadline, true, "235 ms against 116 did not raise the deadline");
  const equalToRaised = answered(235);
  assert.equal(equalToRaised.raisedDeadline, false, "a reply equal to the raised deadline raised it again");
});

// The tunnel client: the verdict and the replacement.

test("a live connection whose ping gets no reply is replaced: the new connection opens first, the unanswered one is terminated after it", { timeout: BOUND }, async (t) => {
  // Unkeyed proxy: the replacement is established when it is open.
  let connects = 0;
  const bench = await startBench(t, { handshakeMs: 40, client: { onConnect: () => { connects += 1; } } });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 1);
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 2);
  bench.clock.advance(40);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.deepEqual(bench.events, ["accept:0", "accept:1", "close:0:1006"], "the old connection must close only after the new one registered, and by terminate (1006), not close");
  assert.equal(connects, 2, "the connect actions run for the replacement too");
  assert.deepEqual(
    inOrder(bench.lines.slice(bench.lines.findIndex((line) => VERDICT.test(line))), [
      VERDICT, CONNECTING, CONNECTED, TERMINATED
    ]).map((at) => at >= 0),
    [true, true, true, true],
    bench.lines.join("\n")
  );
});

test("the terminated dead connection is announced by the line that names the established replacement", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.deepEqual(
    bench.linesMatching(/^Tunnel: the unanswered connection is terminated/),
    ["Tunnel: the unanswered connection is terminated; the replacement is established"]
  );
});

test("the terminated dead connection of a keyed proxy is announced by the line that names the replacement's answered ping", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  await judgeFirstDead(bench);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.deepEqual(
    bench.linesMatching(/^Tunnel: the unanswered connection is terminated/),
    ["Tunnel: the unanswered connection is terminated; the replacement answered a ping (registered)"]
  );
});

test("the dead connection of a keyed proxy stays open when the replacement's proof is sent and is terminated when the replacement's first link.probe is read", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, autoChallenge: false, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  bench.challenge(first);
  await bench.listed(first);
  // The replacement's proof and the ping behind it are still on their way to the server.
  bench.registry.holdProofs = true;
  const second = await judgeFirstDead(bench);

  // The replacement is open and has sent no proof: the server does not list it yet.
  await bench.barrier(second);
  assert.equal(second.received.some((message) => typeOf(message) === "identity.proof"), false);
  assert.equal(first.closed, false, "the dead connection was terminated before the replacement's proof was sent");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1"]);

  // The proof is sent and the server has not processed it: a ping on the replacement would not be answered yet.
  bench.challenge(second);
  await bench.proved(second);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the dead connection was terminated when the proof was sent, before the server answered on the replacement");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1"]);

  // The server lists the replacement and answers the ping: the first link.probe ends the dead connection.
  bench.release(second);
  await bench.echoed(second, 1);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the first link.probe of the replacement");

  assert.equal(first.closeCode, 1006);
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1", "register:1", "close:0:1006"]);
});

test("a keyed replacement whose proof the server processes late leaves the registry without a registered connection at no moment", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  bench.registry.holdProofs = true;
  const second = await judgeFirstDead(bench);
  await bench.proved(second);
  await bench.barrier(second);

  bench.release(second);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated");

  assert.equal(bench.registry.everEmpty, false, "the registry was left without a registered connection of this proxy");
  assert.equal(bench.registered(), 1);
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1", "register:1", "close:0:1006"]);
});

test("when the replacement's proof is refused the dead connection is kept and carries the tunnel again, and ends only when a retry has answered a ping", { timeout: BOUND }, async (t) => {
  // The client's reconnect delay is a global timer, moved here; the keepalive and the watch are on the injected clock.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bench = await startBench(t, {
    handshakeMs: 40, keyed: true, silent: (index) => index === 0, refuseProof: (index) => index === 1
  });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  await judgeFirstDead(bench);

  await bench.waitFor(() => bench.events.includes("close:1:1008"), "the replacement to be closed for its refused proof");
  assert.equal(first.closed, false, "the dead connection was terminated although the replacement's proof was refused");
  assert.equal(bench.registry.everEmpty, false);
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 1, "the client to note that the refused connection ended");
  bench.client.sendEndpoint({ externalIp: "203.0.113.5", externalPort: 4000, protocol: "udp" });
  await bench.waitFor(() => first.received.some((message) => message.type === "proxy-endpoint"), "the dead connection to carry the tunnel again");

  t.mock.timers.tick(4_999);
  await bench.barrier(first);
  assert.equal(bench.registry.attempts, 2, "a retry came before the reconnect delay");
  t.mock.timers.tick(1);
  await bench.connected(3);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the retry's first link.probe");

  assert.equal(first.closeCode, 1006);
  assert.equal(bench.registry.everEmpty, false);
  assert.deepEqual(bench.events, [
    "accept:0", "register:0", "accept:1", "refuse-proof:1", "close:1:1008", "accept:2", "register:2", "close:0:1006"
  ]);
});

test("a replacement that stays open and silent is judged dead by its own first-ping bound, the interval, and replaced again; the earlier dead connections end with the first probe on a later one", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, {
    handshakeMs: (attempt) => [40, 25, 40][attempt] ?? 40, keyed: true, silent: (index) => index <= 1
  });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  const second = await judgeFirstDead(bench);
  await bench.listed(second);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the dead connection was terminated although the replacement answered nothing");

  // The replacement was proved and registered and says nothing: its first ping is judged one interval after it, not at its handshake time.
  await bench.pinged(second, 1);
  bench.registry.holdProofs = true;
  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(second);
  assert.equal(bench.linesMatching(VERDICT).length, 1, "the silent replacement was judged before the interval");
  assert.equal(bench.accepted.length, 2);
  bench.clock.advance(1);
  await bench.connected(3);
  const third = bench.accepted[2];
  await bench.proved(third);
  await bench.barrier(third);
  assert.equal(bench.linesMatching(VERDICT).length, 2);
  assert.equal(bench.linesMatching(VERDICT)[1], firstPingVerdict(KEEPALIVE_MS, 25));
  assert.equal(first.closed, false, "the first dead connection ended before any later connection answered");
  assert.equal(second.closed, false, "the silent replacement ended before any later connection answered");

  bench.release(third);
  await bench.waitFor(() => first.closed && second.closed, "both dead connections to be terminated by the probe on the third connection");

  assert.deepEqual(bench.events.slice(0, 6), ["accept:0", "register:0", "accept:1", "register:1", "accept:2", "register:2"]);
  assert.deepEqual(bench.events.slice(6).sort(), ["close:0:1006", "close:1:1006"]);
});

test("a link.probe read on a connection judged dead terminates nothing while the replacement has not answered", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  bench.registry.holdProofs = true;
  const second = await judgeFirstDead(bench);
  await bench.proved(second);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the dead connection was terminated when the replacement's proof was sent");

  bench.clock.skip(60);
  bench.probe(first);
  await bench.echoed(first, 1);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the probe of a dead connection terminated it");
  assert.equal(bench.linesMatching(TERMINATED).length, 0);

  bench.release(second);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the first link.probe of the replacement");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1", "register:1", "close:0:1006"]);
});

// The tunnel client: which probe ends a dead connection.

for (const keyed of [false, true]) {
  const who = keyed ? "a proxy with a key" : "a proxy without a key";

  test(`a link.probe read on an older connection that is not the live one terminates no dead connection; ${who} ends it when a later replacement answers`, { timeout: BOUND }, async (t) => {
    const { bench, old, live } = await moveWithDeadLive(t, keyed);
    assert.deepEqual(
      bench.events,
      keyed
        ? ["accept:0", "register:0", "accept:1", "register:1", "accept:2", "refuse-proof:2", "close:2:1008"]
        : ["accept:0", "accept:1", "refuse:2"]
    );

    // The old connection is not dead and is not the live one: its probe does not say that the replacement is registered.
    const echoesBefore = old.echoes;
    bench.probe(old);
    await bench.echoed(old, echoesBefore + 1);
    assert.equal(bench.linesMatching(TERMINATED_ANY).length, 0, `the probe of the older connection terminated the dead live connection:\n${bench.lines.join("\n")}`);
    await bench.barrier(live);
    assert.equal(live.closed, false);
    assert.equal(old.closed, false);

    // The retry is the replacement: it ends the dead connection when it is open (no key) or has answered a ping (key).
    t.mock.timers.tick(4_999);
    await bench.barrier(live);
    assert.equal(bench.registry.attempts, 3, "a retry came before the reconnect delay");
    t.mock.timers.tick(1);
    await bench.connected(keyed ? 4 : 3);
    await bench.waitFor(() => live.closed, "the dead connection to be terminated by the retry");

    assert.equal(live.closeCode, 1006);
    assert.equal(old.closed, false, "the older connection that answered was ended");
    assert.deepEqual(
      bench.events,
      keyed
        ? ["accept:0", "register:0", "accept:1", "register:1", "accept:2", "refuse-proof:2", "close:2:1008", "accept:3", "register:3", "close:1:1006"]
        : ["accept:0", "accept:1", "refuse:2", "accept:2", "close:1:1006"]
    );
  });

  test(`a link.probe read on an older connection that is not the live one does not write the line that the replacement answered a ping, ${who}`, { timeout: BOUND }, async (t) => {
    const { bench, old } = await moveWithDeadLive(t, keyed);

    const echoesBefore = old.echoes;
    bench.probe(old);
    await bench.echoed(old, echoesBefore + 1);

    assert.deepEqual(bench.linesMatching(REGISTERED), [], "the log says the replacement answered a ping that no replacement answered");
  });

  test(`a link.probe read on the dead connection that carries the tunnel again after a refused replacement terminates nothing, ${who}`, { timeout: BOUND }, async (t) => {
    const { bench, live } = await moveWithDeadLive(t, keyed);

    // The connection judged dead is the live one again (the survivor rule) and answers late.
    bench.clock.skip(60);
    bench.probe(live);
    await bench.waitFor(() => bench.linesMatching(LATE).length === 1, "the client to read the late reply");

    assert.equal(bench.linesMatching(TERMINATED_ANY).length, 0, `the late probe ended the connection that carries the tunnel:\n${bench.lines.join("\n")}`);
    await bench.barrier(live);
    assert.equal(live.closed, false);
  });
}

test("a server that closes the old connection when the replacement registers leaves the registry never empty, and the client reports the handover of the dead connection", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, supersede: true, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  bench.registry.holdProofs = true;
  const second = await judgeFirstDead(bench);
  await bench.proved(second);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the dead connection ended before the server listed the replacement");

  // The server lists the replacement and closes the old connection; its answer to the ping is still on its way.
  bench.registry.autoAnswer = false;
  bench.release(second);
  await bench.waitFor(() => first.closed, "the server to close the old connection");
  await bench.waitFor(() => bench.linesMatching(/^Tunnel handed over \(code=1000\); the replacement is already carrying it\.$/).length === 1, "the client to report the handover");
  bench.probe(second);
  await bench.echoed(second, 1);

  assert.equal(first.closeCode, 1000, "the client ended the connection before the server did");
  assert.equal(bench.registry.everEmpty, false);
  assert.equal(bench.registered(), 1);
  assert.equal(bench.linesMatching(TERMINATED_ANY).length, 0, "the probe on the live connection found a connection to terminate that the server had closed");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1", "register:1", "close:0:1000"]);
});

test("the verdict line names the time waited, the deadline, the handshake, the slowest reply and that the connection is the live one", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, replyMs: 25 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 1);
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 2);
  bench.clock.advance(40);
  await bench.connected(2);

  assert.deepEqual(
    bench.linesMatching(VERDICT),
    ["Tunnel: no link.probe for 40ms (deadline 40ms = max(handshake 40ms, slowest reply 25ms)); judging this connection dead, it is the live one: connecting a replacement first"]
  );
});

test("a tunnel that answers every ping is never replaced", { timeout: BOUND }, async (t) => {
  let connects = 0;
  const bench = await startBench(t, { handshakeMs: 40, client: { onConnect: () => { connects += 1; } } });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  for (let ping = 1; ping <= 100; ping += 1) {
    bench.clock.advance(KEEPALIVE_MS);
    await bench.echoed(first, ping);
  }

  assert.equal(bench.accepted.length, 1);
  assert.equal(first.closed, false);
  assert.equal(connects, 1);
});

test("a hundred answered pings write no verdict, replacement, hint, late or raise line, and one line about the replies: the first", { timeout: BOUND }, async (t) => {
  // Every reply takes 35 ms, below the handshake time of 116 ms: none raises the deadline.
  const bench = await startBench(t, { handshakeMs: 116, replyMs: 35 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  for (let ping = 1; ping <= 100; ping += 1) {
    // The reply took 35 ms of the clock: the next keepalive falls that much sooner.
    bench.clock.advance(ping === 1 ? KEEPALIVE_MS : KEEPALIVE_MS - 35);
    await bench.echoed(first, ping);
  }

  assert.deepEqual(
    bench.lines.map((line) => line.replace(/ to .*/, "")),
    ["Connecting tunnel", "Tunnel connected.", firstReplyLine(35, 116)],
    bench.lines.join("\n")
  );
});

// The tunnel client: the derived deadline.

test("an unanswered ping of a connection that has measured a reply is judged at its handshake time, measured from the open call to the open event", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 1);
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 2);
  bench.clock.advance(39);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the handshake time");
  assert.equal(bench.linesMatching(CONNECTING).length, 1);

  bench.clock.advance(1);
  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
});

test("the first ping of a proxy without a key, unanswered, is judged one keepalive interval after it and not at the handshake time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged at the handshake time");
  bench.clock.advance(KEEPALIVE_MS - 41);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the interval");
  assert.equal(bench.linesMatching(CONNECTING).length, 1);

  bench.clock.advance(1);
  assert.deepEqual(bench.linesMatching(VERDICT), [firstPingVerdict(KEEPALIVE_MS, 40)]);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
});

test("the first ping of a proxy with a key, unanswered, is judged one keepalive interval after its proof and the dead connection ends after the replacement registered", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  await bench.listed(first);
  await bench.pinged(first, 1);

  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the interval");
  bench.clock.advance(1);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be terminated by the replacement's first link.probe");

  assert.deepEqual(bench.linesMatching(VERDICT), [firstPingVerdict(KEEPALIVE_MS, 40)]);
  assert.deepEqual(
    inOrder(bench.lines.slice(bench.lines.findIndex((line) => VERDICT.test(line))), [VERDICT, CONNECTING, CONNECTED, REGISTERED]).map((at) => at >= 0),
    [true, true, true, true],
    bench.lines.join("\n")
  );
  assert.equal(first.closeCode, 1006);
});

test("an interval tick that falls while the first ping waits sends no second ping and does not move the verdict", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, autoChallenge: false, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  // The proof, and the first ping behind it, come 10 s after the open: the tick at 30 s falls inside the wait.
  bench.clock.advance(10_000);
  bench.challenge(first);
  await bench.pinged(first, 1);

  bench.clock.advance(KEEPALIVE_MS - 10_000);
  await bench.barrier(first);
  assert.equal(first.pings, 1, "the tick sent a second ping");
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the interval after the ping");
  bench.clock.advance(10_000 - 1);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "the verdict came before the interval after the ping");
  bench.clock.advance(1);

  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.equal(first.pings, 1);
});

test("a reply that arrives exactly at the deadline of a connection that has measured a reply leaves it alive", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 2);
  bench.clock.advance(39);
  bench.clock.skip(1);
  bench.probe(first);
  await bench.echoed(first, 2);
  bench.clock.advance(1_000);

  assert.equal(bench.linesMatching(VERDICT).length, 0);
  assert.equal(bench.linesMatching(CONNECTING).length, 1);
});

test("a first reply exactly at the keepalive interval after its ping leaves the connection alive and is measured", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS - 1);
  bench.clock.skip(1);
  bench.probe(first);
  await bench.echoed(first, 1);

  assert.equal(bench.linesMatching(VERDICT).length, 0);
  assert.equal(bench.linesMatching(CONNECTING).length, 1);
  assert.deepEqual(bench.linesMatching(FIRST_REPLY), [firstReplyLine(KEEPALIVE_MS, 40)]);
});

test("the deadline is the larger of the handshake and the slowest reply the connection showed", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, replyMs: 25 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 1);
  first.deaf = true;
  // The reply took 25 ms of the clock: the next keepalive falls that much sooner.
  bench.clock.advance(KEEPALIVE_MS - 25);
  await bench.pinged(first, 2);
  bench.clock.advance(39);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "a reply of 25 ms, below the handshake time, shortened the deadline");
  bench.clock.advance(1);

  assert.match(bench.linesMatching(VERDICT)[0], /\(deadline 40ms = max\(handshake 40ms, slowest reply 25ms\)\)/);
});

test("a replacement does not inherit what its predecessor measured: its first ping is judged at the interval, naming its own handshake time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: (attempt) => [40, 25][attempt] ?? 25, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  // The predecessor measures a reply of 100 ms, above its handshake time of 40 ms, then stops answering.
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.skip(100);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS - 100);
  await bench.pinged(first, 2);
  bench.clock.advance(100);
  await bench.connected(2);
  assert.match(bench.linesMatching(VERDICT)[0], /\(deadline 100ms = max\(handshake 40ms, slowest reply 100ms\)\)/);
  const second = bench.accepted[1];

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(second, 1);
  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(second);
  assert.equal(bench.linesMatching(VERDICT).length, 1, "the replacement was judged before the interval");
  bench.clock.advance(1);

  assert.equal(bench.linesMatching(VERDICT)[1], firstPingVerdict(KEEPALIVE_MS, 25));
});

// The tunnel client: a first reply slower than the handshake (the field case of torrent-tv/meta#541 at 18:01:25).

for (const keyed of [false, true]) {
  const who = keyed ? "a proxy with a key" : "a proxy without a key";

  test(`a first reply 235 ms after its ping, on a connection with a handshake time of 116 ms, is alive: no verdict, no replacement, the reply measured, ${who}`, { timeout: BOUND }, async (t) => {
    const bench = await startBench(t, { handshakeMs: 116, autoAnswer: false, keyed });
    bench.client.connect();
    await bench.connected(1);
    const [first] = bench.accepted;
    if (!keyed) {
      // A proxy without a key sends its first ping at its first keepalive tick.
      bench.clock.advance(KEEPALIVE_MS);
    }
    await bench.pinged(first, 1);

    // The old verdict time: the handshake time after the ping. The reply comes 118 ms after it, 235 ms after the ping.
    bench.clock.advance(116);
    await bench.barrier(first);
    assert.equal(bench.linesMatching(VERDICT).length, 0, bench.lines.join("\n"));
    bench.clock.skip(119);
    bench.probe(first);
    await bench.echoed(first, 1);
    await bench.barrier(first);

    assert.equal(bench.linesMatching(VERDICT).length, 0, bench.lines.join("\n"));
    assert.equal(bench.linesMatching(LATE).length, 0);
    assert.equal(bench.linesMatching(CONNECTING).length, 1, "a connection was opened for a connection that was alive");
    assert.equal(bench.accepted.length, 1);
    assert.deepEqual(bench.linesMatching(FIRST_REPLY), [firstReplyLine(235, 116)]);
    assert.equal(first.closed, false);
  });
}

test("after a first reply of 235 ms the next ping is judged at that time, not at the interval and not at the handshake time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 116, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.skip(235);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS - 235);
  await bench.pinged(first, 2);
  bench.clock.advance(234);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the slowest reply");
  bench.clock.advance(1);

  assert.deepEqual(
    bench.linesMatching(VERDICT),
    ["Tunnel: no link.probe for 235ms (deadline 235ms = max(handshake 116ms, slowest reply 235ms)); judging this connection dead, it is the live one: connecting a replacement first"]
  );
});

// The tunnel client: the lines of a connection's replies.

test("a reply that raises the deadline writes one line naming its time and the new deadline, and a reply that does not raise it writes none", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 116, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  let carried = 0;
  /** One keepalive ping answered `replyMs` after it; the reply took that much of the clock, so the next keepalive falls that much sooner. */
  const answered = async (ping, replyMs) => {
    bench.clock.advance(KEEPALIVE_MS - carried);
    await bench.pinged(first, ping);
    bench.clock.skip(replyMs);
    carried = replyMs;
    bench.probe(first);
    await bench.echoed(first, ping);
  };

  await answered(1, 35);
  assert.deepEqual(bench.linesMatching(RAISED), [], "a first reply below the handshake time raised the deadline");
  await answered(2, 35);
  await answered(3, 235);
  assert.deepEqual(bench.linesMatching(RAISED), [raisedLine(235, 116)]);
  await answered(4, 235);
  await answered(5, 100);
  assert.deepEqual(bench.linesMatching(RAISED), [raisedLine(235, 116)], "a reply that did not raise the deadline wrote a line");
  await answered(6, 300);

  assert.deepEqual(bench.linesMatching(RAISED), [raisedLine(235, 116), raisedLine(300, 116)]);
  assert.deepEqual(bench.linesMatching(FIRST_REPLY), [firstReplyLine(35, 116)]);
});

test("each connection writes its own first-reply line: the replacement's, with its own handshake time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: (attempt) => [40, 25][attempt] ?? 25, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.moving(first);
  await bench.connected(2);
  const second = bench.accepted[1];
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(second, 1);
  bench.clock.skip(12);
  bench.probe(second);
  await bench.echoed(second, 1);

  assert.deepEqual(bench.linesMatching(FIRST_REPLY), [firstReplyLine(0, 40), firstReplyLine(12, 25)]);
});

// The tunnel client: the verdict is taken after what was already received was read.

test("a reply received when the deadline timer fires is read before the verdict: the connection is alive", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  bench.clock.hold();

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged inside the timer, before the queued read");
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.flushDeferred();

  assert.equal(bench.linesMatching(VERDICT).length, 0);
  assert.equal(bench.linesMatching(CONNECTING).length, 1);
});

test("with nothing received when the deadline timer fires the deferred verdict finds the connection dead", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  bench.clock.hold();

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.barrier(first);
  bench.clock.flushDeferred();

  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
});

test("a reply read after the timer fired and before the deferred verdict is learned from: the next deadline is its time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  // The first reply is measured at once, so the ping below is judged by the handshake time.
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 2);
  bench.clock.hold();
  bench.clock.advance(40);
  bench.clock.skip(15);
  bench.probe(first);
  await bench.echoed(first, 2);
  bench.clock.flushDeferred();
  bench.clock.hold(false);
  assert.equal(bench.linesMatching(VERDICT).length, 0);

  bench.clock.advance(KEEPALIVE_MS - 55);
  await bench.pinged(first, 3);
  bench.clock.advance(54);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "the deadline stayed at the handshake time");
  bench.clock.advance(1);

  assert.match(bench.linesMatching(VERDICT)[0], /^Tunnel: no link\.probe for 55ms \(deadline 55ms = max\(handshake 40ms, slowest reply 55ms\)\)/);
});

// The tunnel client: a connection that is not established.

test("a keyed proxy sends no ping and takes no verdict until its proof has been sent, then pings at once and takes verdicts as usual", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, keyed: true, autoChallenge: false, silent: (index) => index === 0 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(3 * KEEPALIVE_MS);
  await bench.barrier(first);
  assert.equal(first.pings, 0, "a ping was sent before the proof");
  assert.equal(bench.linesMatching(VERDICT).length, 0);

  bench.challenge(first);
  await bench.proved(first);
  // No clock moves between the proof and the ping: it is not the keepalive's.
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);

  assert.equal(bench.linesMatching(VERDICT).length, 1);
});

// The tunnel client: the replacement is seamless and recoverable.

test("a replacement of an unanswered connection leaves the registry without a registered connection at no moment", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, supersede: true });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(bench.registry.everEmpty, false, "the registry lost its connection between the old one closing and the new one registering");
  assert.equal(bench.registered(), 1);
});

test("an unanswered connection that is not the live one is terminated at the interval of its first ping and no connection is opened for it", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: (attempt) => [40, 25][attempt] ?? 25 });
  bench.client.connect();
  await bench.connected(1);
  const [old] = bench.accepted;
  bench.moving(old);
  await bench.connected(2);
  const live = bench.accepted[1];
  old.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(old, 1);
  await bench.echoed(live, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => old.closed, "the superseded connection to be terminated");
  await bench.barrier(live);

  assert.equal(old.closeCode, 1006);
  assert.equal(bench.accepted.length, 2);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
  assert.equal(bench.linesMatching(VERDICT)[0], firstPingVerdict(KEEPALIVE_MS, 40, false));
});

test("when the replacement cannot open the dead connection is kept, retried every 5 s, judged once, and terminated when a retry opens", { timeout: BOUND }, async (t) => {
  // The client's reconnect delay is a global timer, moved here; the keepalive and the watch are on the injected clock.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt === 1 || attempt === 2 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.events.includes("refuse:1"), "the replacement to be refused");
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 1, "the client to note that the refused connection ended");
  assert.equal(first.closed, false, "the dead connection was terminated before a replacement was open");

  bench.clock.advance(2 * KEEPALIVE_MS);
  await bench.barrier(first);
  assert.equal(first.pings, 1, "the dead connection was pinged again");
  assert.equal(bench.linesMatching(VERDICT).length, 1, "more than one verdict for one connection");

  t.mock.timers.tick(4_999);
  await bench.barrier(first);
  assert.equal(bench.registry.attempts, 2, "a retry came before the reconnect delay");
  t.mock.timers.tick(1);
  await bench.waitFor(() => bench.events.includes("refuse:2"), "the first retry to be refused");
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 2, "the client to note that the refused retry ended");
  assert.equal(first.closed, false);

  t.mock.timers.tick(5_000);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the retry that opened");
  assert.deepEqual(bench.events, ["accept:0", "refuse:1", "refuse:2", "accept:1", "close:0:1006"]);
});

test("disconnecting while a dead connection awaits its replacement terminates it, and the shutdown does not wait for a close handshake", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt >= 1 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 1, "the client to note that the replacement was refused");
  assert.equal(first.closed, false);
  // A peer that does not read: a close handshake with it would wait for the 30 s bound of ws.
  first.socket.pause();

  await bench.client.disconnect();

  first.socket.resume();
  await bench.waitFor(() => first.closed, "the registry to see the dead connection end");
  assert.equal(first.closeCode, 1006, "terminated (no closing handshake), not closed");
});

// The tunnel client: a late reply.

test("the first ping's reply that comes after its verdict is logged as late, names the interval as the deadline, and is not measured", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt >= 1 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.events.includes("refuse:1"), "the replacement to be refused");
  bench.clock.skip(60);
  bench.probe(first);
  await bench.echoed(first, 1);

  const late = bench.linesMatching(LATE);
  assert.equal(late.length, 1, bench.lines.join("\n"));
  assert.match(late[0], new RegExp(`^Tunnel: the reply came \\d+(\\.\\d+)?ms after its verdict \\(deadline was ${KEEPALIVE_MS}ms\\); the verdict was late$`));
  assert.equal(bench.linesMatching(FIRST_REPLY).length, 0, "a reply after the verdict was measured as the first reply");
});

test("a dead connection that answers late is not pinged again and not judged a second time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt >= 1 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.events.includes("refuse:1"), "the replacement to be refused");
  bench.clock.skip(60);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(3 * KEEPALIVE_MS);
  await bench.barrier(first);

  assert.equal(first.pings, 1, "the dead connection was pinged again");
  assert.equal(bench.linesMatching(VERDICT).length, 1, "more than one verdict for one connection");
});

test("a connection that closes while its ping waits is never judged", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  first.socket.close(1001, "going away");
  await bench.waitFor(() => bench.linesMatching(/^Tunnel disconnected \(code=1001\)/).length === 1, "the client to see the close");
  bench.clock.advance(10 * KEEPALIVE_MS);

  assert.equal(bench.linesMatching(VERDICT).length, 0, bench.lines.join("\n"));
});
