/**
 * @file A tunnel connection that stops answering is replaced, and what decides
 * it is derived from what the connection measured (torrent-tv/meta#541, AC-1 to
 * AC-5 and AC-9 of the proxy change `reconnect-dead-tunnel`).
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

import { fakeTiming, KEEPALIVE_MS, startBench } from "./helpers/tunnel-bench.js";

/** A backstop only: a check that never gets its event fails here and names what it waited for. */
const BOUND = 10_000;

/** The reply watch, imported where it is used: it is a new module, and only the checks of it depend on it. */
async function startWatch({ handshakeMs = 40 } = {}) {
  const { createReplyWatch } = await import("../../services/transport/tunnel-liveness.js");
  const clock = fakeTiming();
  /** @type {unknown[][]} */
  const dead = [];
  /** @type {unknown[][]} */
  const late = [];
  const watch = createReplyWatch({
    handshakeMs,
    timing: clock,
    onDead: (...details) => { dead.push(details); },
    onLate: (...details) => { late.push(details); }
  });
  return { watch, clock, dead, late };
}

/**
 * A ping whose reply is read after its timer fired and before the verdict: the
 * only way a reply can be slower than the deadline and still be alive. The
 * deadline becomes that reply time.
 */
async function watchRaisedTo(replyMs, handshakeMs = 40) {
  const started = await startWatch({ handshakeMs });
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
 * The first connection (silent, listed by the registry) has a ping that goes
 * unanswered and its deadline passes; the replacement is open. A viewer's hint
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
  bench.clock.advance(40);
  await bench.connected(2);
  return bench.accepted[1];
}

const VERDICT = /^Tunnel: no rtt-probe for /;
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
  }
  bench.moving(old);
  await bench.connected(2);
  const live = bench.accepted[1];
  if (keyed) {
    await bench.listed(live);
  }
  bench.client.verify("ping-now");
  await bench.pinged(live, 1);
  bench.clock.advance(40);
  await bench.waitFor(() => bench.events.includes(keyed ? "close:2:1008" : "refuse:2"), "the replacement to be refused");
  await bench.waitFor(() => bench.linesMatching(KEPT).length === 1, "the client to note that the refused connection ended");
  assert.equal(bench.linesMatching(VERDICT).length, 1, "the live connection was not judged dead");
  assert.equal(live.closed, false);
  assert.equal(bench.linesMatching(TERMINATED_ANY).length, 0, "the dead connection was terminated before any probe");
  return { bench, old, live };
}

// The reply watch: the deadline.

test("a connection that has measured no reply is judged at its handshake time, not a millisecond before", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  assert.equal(watch.deadlineMs(), 40);
  assert.notEqual(watch.pingSent(), false);

  clock.advance(39);
  assert.equal(dead.length, 0, "judged before the handshake time");
  clock.advance(1);
  assert.equal(dead.length, 1);
});

test("a reply that arrives exactly at the deadline is alive", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await startWatch({ handshakeMs: 40 });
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

test("a reply that arrives after the verdict is reported late and is not learned from", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await startWatch({ handshakeMs: 40 });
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
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(40);
  clock.advance(10 * KEEPALIVE_MS);

  assert.equal(dead.length, 1);
});

test("a handshake time of zero is a real deadline: no verdict before the ping is sent, one as soon as it is judged after", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 0 });
  assert.equal(watch.deadlineMs(), 0);
  clock.advance(1_000);
  assert.equal(dead.length, 0, "judged with no ping outstanding");

  watch.pingSent();
  clock.advance(0);
  assert.equal(dead.length, 1);
});

test("a replacement's watch starts from its own handshake time, not its predecessor's", { timeout: BOUND }, async () => {
  const slow = await watchRaisedTo(55);
  const replacement = await startWatch({ handshakeMs: 25 });

  assert.equal(slow.watch.deadlineMs(), 55);
  assert.equal(replacement.watch.deadlineMs(), 25);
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
  clock.skip(500);
  watch.replyArrived();

  assert.equal(watch.deadlineMs(), 40);
  assert.equal(watch.slowestReplyMs(), slowestBefore);
  assert.equal(late.length, 0);
});

test("a second reply after the late one is not reported late again", { timeout: BOUND }, async () => {
  const { watch, clock, late } = await startWatch({ handshakeMs: 40 });
  watch.pingSent();
  clock.advance(40);
  clock.skip(30);
  watch.replyArrived();
  clock.skip(30);
  watch.replyArrived();

  assert.equal(late.length, 1);
});

// The reply watch: the verdict is taken after what was already received was read.

test("the verdict is not taken inside the timer: it waits for the deferred check", { timeout: BOUND }, async () => {
  const { watch, clock, dead } = await startWatch({ handshakeMs: 40 });
  clock.hold();
  watch.pingSent();
  clock.advance(40);
  assert.equal(dead.length, 0, "judged inside the timer callback");

  clock.flushDeferred();
  assert.equal(dead.length, 1);
});

test("a reply read after the timer fired and before the deferred check is alive", { timeout: BOUND }, async () => {
  const { watch, clock, dead, late } = await startWatch({ handshakeMs: 40 });
  clock.hold();
  watch.pingSent();
  clock.advance(40);
  watch.replyArrived();
  clock.flushDeferred();

  assert.equal(dead.length, 0);
  assert.equal(late.length, 0);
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
  bench.clock.advance(40);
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

test("the dead connection of a keyed proxy stays open when the replacement's proof is sent and is terminated when the replacement's first rtt-probe is read", { timeout: BOUND }, async (t) => {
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
  assert.equal(second.received.some((message) => message.type === "identity-proof"), false);
  assert.equal(first.closed, false, "the dead connection was terminated before the replacement's proof was sent");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1"]);

  // The proof is sent and the server has not processed it: a ping on the replacement would not be answered yet.
  bench.challenge(second);
  await bench.proved(second);
  await bench.barrier(second);
  assert.equal(first.closed, false, "the dead connection was terminated when the proof was sent, before the server answered on the replacement");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1"]);

  // The server lists the replacement and answers the ping: the first rtt-probe ends the dead connection.
  bench.release(second);
  await bench.echoed(second, 1);
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the first rtt-probe of the replacement");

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
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the retry's first rtt-probe");

  assert.equal(first.closeCode, 1006);
  assert.equal(bench.registry.everEmpty, false);
  assert.deepEqual(bench.events, [
    "accept:0", "register:0", "accept:1", "refuse-proof:1", "close:1:1008", "accept:2", "register:2", "close:0:1006"
  ]);
});

test("a replacement that stays open and silent is judged dead by its own watch and replaced again; the earlier dead connections end with the first probe on a later one", { timeout: BOUND }, async (t) => {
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

  // The replacement was proved and registered and says nothing: its own deadline is its own handshake time.
  await bench.pinged(second, 1);
  bench.registry.holdProofs = true;
  bench.clock.advance(25);
  await bench.connected(3);
  const third = bench.accepted[2];
  await bench.proved(third);
  await bench.barrier(third);
  assert.equal(bench.linesMatching(VERDICT).length, 2);
  assert.match(bench.linesMatching(VERDICT)[1], /^Tunnel: no rtt-probe for 25ms \(deadline 25ms = max\(handshake 25ms, slowest reply none\)\); judging this connection dead, it is the live one: connecting a replacement first$/);
  assert.equal(first.closed, false, "the first dead connection ended before any later connection answered");
  assert.equal(second.closed, false, "the silent replacement ended before any later connection answered");

  bench.release(third);
  await bench.waitFor(() => first.closed && second.closed, "both dead connections to be terminated by the probe on the third connection");

  assert.deepEqual(bench.events.slice(0, 6), ["accept:0", "register:0", "accept:1", "register:1", "accept:2", "register:2"]);
  assert.deepEqual(bench.events.slice(6).sort(), ["close:0:1006", "close:1:1006"]);
});

test("an rtt-probe read on a connection judged dead terminates nothing while the replacement has not answered", { timeout: BOUND }, async (t) => {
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
  await bench.waitFor(() => first.closed, "the dead connection to be terminated by the first rtt-probe of the replacement");
  assert.deepEqual(bench.events, ["accept:0", "register:0", "accept:1", "register:1", "close:0:1006"]);
});

// The tunnel client: which probe ends a dead connection.

for (const keyed of [false, true]) {
  const who = keyed ? "a proxy with a key" : "a proxy without a key";

  test(`an rtt-probe read on an older connection that is not the live one terminates no dead connection; ${who} ends it when a later replacement answers`, { timeout: BOUND, todo: "AC-5" }, async (t) => {
    const { bench, old, live } = await moveWithDeadLive(t, keyed);
    assert.deepEqual(
      bench.events,
      keyed
        ? ["accept:0", "register:0", "accept:1", "register:1", "accept:2", "refuse-proof:2", "close:2:1008"]
        : ["accept:0", "accept:1", "refuse:2"]
    );

    // The old connection is not dead and is not the live one: its probe does not say that the replacement is registered.
    bench.probe(old);
    await bench.echoed(old, 1);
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

  test(`an rtt-probe read on an older connection that is not the live one does not write the line that the replacement answered a ping, ${who}`, { timeout: BOUND, todo: "AC-9" }, async (t) => {
    const { bench, old } = await moveWithDeadLive(t, keyed);

    bench.probe(old);
    await bench.echoed(old, 1);

    assert.deepEqual(bench.linesMatching(REGISTERED), [], "the log says the replacement answered a ping that no replacement answered");
  });

  test(`an rtt-probe read on the dead connection that carries the tunnel again after a refused replacement terminates nothing, ${who}`, { timeout: BOUND }, async (t) => {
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
    ["Tunnel: no rtt-probe for 40ms (deadline 40ms = max(handshake 40ms, slowest reply 25ms)); judging this connection dead, it is the live one: connecting a replacement first"]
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

test("a hundred answered pings write no verdict, replacement, hint or late line", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  for (let ping = 1; ping <= 100; ping += 1) {
    bench.clock.advance(KEEPALIVE_MS);
    await bench.echoed(first, ping);
  }

  assert.deepEqual(bench.lines.map((line) => line.replace(/ to .*/, "")), ["Connecting tunnel", "Tunnel connected."], bench.lines.join("\n"));
});

// The tunnel client: the derived deadline.

test("an unanswered ping is judged at the connection's handshake time, measured from the open call to the open event", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(39);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the handshake time");
  assert.equal(bench.linesMatching(CONNECTING).length, 1);

  bench.clock.advance(1);
  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
});

test("a reply that arrives exactly at the deadline leaves the connection alive", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, autoAnswer: false });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(39);
  bench.clock.skip(1);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.advance(1_000);

  assert.equal(bench.linesMatching(VERDICT).length, 0);
  assert.equal(bench.linesMatching(CONNECTING).length, 1);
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

test("a replacement's deadline starts from its own handshake time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: (attempt) => [40, 25][attempt] ?? 25 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  await bench.connected(2);
  const second = bench.accepted[1];
  second.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(second, 1);
  bench.clock.advance(24);
  await bench.barrier(second);
  assert.equal(bench.linesMatching(VERDICT).length, 1, "the replacement was judged at its predecessor's deadline or earlier than its own");
  bench.clock.advance(1);

  assert.match(bench.linesMatching(VERDICT)[1], /^Tunnel: no rtt-probe for 25ms \(deadline 25ms = max\(handshake 25ms, slowest reply /);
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
  bench.clock.advance(40);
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
  bench.clock.advance(40);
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
  bench.clock.hold();

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  bench.clock.skip(15);
  bench.probe(first);
  await bench.echoed(first, 1);
  bench.clock.flushDeferred();
  bench.clock.hold(false);
  assert.equal(bench.linesMatching(VERDICT).length, 0);

  bench.clock.advance(KEEPALIVE_MS - 55);
  await bench.pinged(first, 2);
  bench.clock.advance(54);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "the deadline stayed at the handshake time");
  bench.clock.advance(1);

  assert.match(bench.linesMatching(VERDICT)[0], /^Tunnel: no rtt-probe for 55ms \(deadline 55ms = max\(handshake 40ms, slowest reply 55ms\)\)/);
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
  bench.clock.advance(40);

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
  bench.clock.advance(40);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(bench.registry.everEmpty, false, "the registry lost its connection between the old one closing and the new one registering");
  assert.equal(bench.registered(), 1);
});

test("an unanswered connection that is not the live one is terminated and no connection is opened for it", { timeout: BOUND }, async (t) => {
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
  bench.clock.advance(40);
  await bench.waitFor(() => old.closed, "the superseded connection to be terminated");
  await bench.barrier(live);

  assert.equal(old.closeCode, 1006);
  assert.equal(bench.accepted.length, 2);
  assert.equal(bench.linesMatching(CONNECTING).length, 2);
  assert.match(bench.linesMatching(VERDICT)[0], /^Tunnel: no rtt-probe for 40ms \(deadline 40ms = max\(handshake 40ms, slowest reply [^)]*\)\); judging this connection dead$/);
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
  bench.clock.advance(40);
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
  bench.clock.advance(40);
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

test("a reply that comes after the verdict is logged as late and the dead connection keeps its deadline", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt >= 1 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
  await bench.waitFor(() => bench.events.includes("refuse:1"), "the replacement to be refused");
  bench.clock.skip(60);
  bench.probe(first);
  await bench.echoed(first, 1);

  assert.equal(bench.linesMatching(/^Tunnel: the reply came \d+(\.\d+)?ms after its verdict \(deadline was 40ms\); the verdict was late$/).length, 1, bench.lines.join("\n"));
});

test("a dead connection that answers late is not pinged again and not judged a second time", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40, refuse: (attempt) => attempt >= 1 });
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;

  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(40);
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
