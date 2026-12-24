/**
 * @file A viewer's hint that the server does not list this proxy starts a check
 * of the tunnel and is never taken as a fact (torrent-tv/meta#541, AC-6, AC-7 and
 * AC-9 of the proxy change `reconnect-dead-tunnel`; AC-20 of `bound-first-tunnel-reply`:
 * a hint never shortens a deadline, so a first ping that no reply was measured for is
 * judged at the keepalive interval, however it was started).
 *
 * `verify(tag)` is what the composition root hands the data-channel handler as
 * its `onTunnelUnseen` callback. It is checked through the public factory of the
 * tunnel client against a real `ws` registry on 127.0.0.1 and a clock the check
 * moves: the ping it starts, the one-ping-per-keepalive-interval bound for the
 * whole proxy, what it does when there is nothing to ping, and what each of
 * these writes to the log.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { typeOf } from "./helpers/contract-events.js";
import { KEEPALIVE_MS, startBench } from "./helpers/tunnel-bench.js";

/** A backstop only: a check that never gets its event fails here and names what it waited for. */
const BOUND = 10_000;

const VERDICT = /^Tunnel: no link\.probe for /;
const HINT = /^Tunnel: a viewer says the server does not list this proxy \(session /;
const NO_TUNNEL = /hint ignored: no live tunnel/;
const JOINED = /hint joined the ping already waiting/;

/** A hint line as the proxy writes it: the session tag, then the count of earlier hints that started nothing when there were any. */
const hintLine = (tag, earlier = 0) =>
  new RegExp(`^Tunnel: a viewer says the server does not list this proxy \\(session ${tag}\\); pinging now${
    earlier === 0 ? "$" : `, ${earlier} earlier hint\\(s\\) started nothing$`
  }`);

/** A tunnel with its first connection open and the fake clock at zero. */
async function connectedBench(t, options = {}) {
  const bench = await startBench(t, { handshakeMs: 40, ...options });
  bench.client.connect();
  await bench.connected(1);
  return { bench, first: bench.accepted[0] };
}

test("a hint starts a ping at once, and an answer leaves the tunnel as it is; the first ping's outcome line names the interval as its deadline", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t, { replyMs: 12 });

  bench.client.verify("abcd1234");
  await bench.pinged(first, 1);
  await bench.echoed(first, 1);

  assert.equal(bench.accepted.length, 1);
  assert.equal(first.closed, false);
  assert.deepEqual(bench.linesMatching(HINT), ["Tunnel: a viewer says the server does not list this proxy (session abcd1234); pinging now"]);
  assert.deepEqual(
    bench.linesMatching(/^Tunnel: the server answers this proxy /),
    [`Tunnel: the server answers this proxy (reply 12ms, deadline ${KEEPALIVE_MS}ms); the viewer's hint did not find a dead tunnel`]
  );
  assert.equal(bench.linesMatching(VERDICT).length, 0);
});

test("a hint on a connection that has measured a reply, with no answer, replaces the tunnel after its deadline, before the next keepalive", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 1);
  first.deaf = true;
  bench.clock.advance(10_000);

  bench.client.verify("abcd1234");
  await bench.pinged(first, 2);
  bench.clock.advance(40);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.ok(bench.clock.now() < 40 + 2 * KEEPALIVE_MS, "the clock passed the next keepalive: the hint did not shorten the wait");
  assert.equal(first.pings, 2, "the hint's ping, the second, was the one judged");
  assert.deepEqual(bench.events, ["accept:0", "accept:1", "close:0:1006"]);
  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.match(bench.linesMatching(VERDICT)[0], /judging this connection dead, it is the live one: connecting a replacement first$/);
});

test("a hint that starts the first ping of a proxy without a key, with no answer, is judged one keepalive interval after the hint: the hint does not shorten the deadline", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  first.deaf = true;
  bench.clock.advance(10_000);

  bench.client.verify("abcd1234");
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "judged before the interval after the hint");
  assert.equal(first.pings, 1, "the keepalive tick sent a second ping");
  bench.clock.advance(1);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the unanswered connection to be closed");

  assert.equal(bench.linesMatching(VERDICT).length, 1);
  assert.match(bench.linesMatching(VERDICT)[0], /^Tunnel: no link\.probe for 30000ms \(deadline 30000ms = the keepalive interval, no reply measured on this connection yet; handshake 40ms\)/);
  assert.deepEqual(bench.events, ["accept:0", "accept:1", "close:0:1006"]);
});

test("a hint before the first reply of a proxy with a key joins the ping its proof started, and the verdict of that ping, at the interval, decides", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t, { keyed: true, silent: (index) => index === 0 });
  await bench.pinged(first, 1);

  bench.client.verify("abcd1234");
  await bench.barrier(first);
  assert.equal(first.pings, 1, "a second ping was sent");
  assert.equal(bench.linesMatching(JOINED).length, 1, bench.lines.join("\n"));
  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "the hint shortened the deadline");
  bench.clock.advance(1);
  await bench.connected(2);

  assert.equal(bench.linesMatching(VERDICT).length, 1);
});

test("hints alone never replace a tunnel that answers: five hint-started pings, one connection", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);

  for (let round = 1; round <= 5; round += 1) {
    bench.clock.advance(KEEPALIVE_MS);
    await bench.echoed(first, 2 * round - 1);
    bench.client.verify(`session-${round}`);
    await bench.echoed(first, 2 * round);
  }

  assert.equal(first.pings, 10, "a hint exactly one keepalive interval after the previous hint-started ping started no ping");
  assert.equal(bench.accepted.length, 1);
  assert.equal(first.closed, false);
  assert.equal(bench.linesMatching(VERDICT).length, 0);
});

test("a thousand hints from a thousand sessions in one keepalive interval start one ping and write one hint line", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  bench.clock.advance(10_000);

  for (let session = 0; session < 1_000; session += 1) {
    bench.client.verify(`session-${session}`);
  }
  await bench.pinged(first, 1);
  await bench.echoed(first, 1);
  await bench.barrier(first);

  assert.equal(first.pings, 1);
  assert.equal(bench.linesMatching(HINT).length, 1, "a hint that started nothing wrote a line of its own");
  assert.equal(bench.linesMatching(HINT)[0].includes("session-0"), true);
});

test("a hint exactly one keepalive interval after the previous hint-started ping starts a ping, one millisecond before it does not", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  bench.clock.advance(10_000);
  bench.client.verify("first-one");
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS - 10_000);
  await bench.echoed(first, 2);

  bench.clock.advance(KEEPALIVE_MS - 1 - (KEEPALIVE_MS - 10_000));
  bench.client.verify("too-early");
  await bench.barrier(first);
  assert.equal(first.pings, 2, "a hint one millisecond short of the interval started a ping");

  bench.clock.advance(1);
  bench.client.verify("on-time");
  await bench.pinged(first, 3);
  assert.equal(bench.linesMatching(HINT).length, 2);
});

test("the next hint-started ping logs how many hints started nothing since the previous one, and the count starts again after it", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  bench.clock.advance(10_000);
  bench.client.verify("s0");
  await bench.echoed(first, 1);
  for (const session of ["s1", "s2", "s3", "s4"]) {
    bench.client.verify(session);
  }
  // Stepped to each keepalive tick: its ping is answered before the clock passes its deadline.
  bench.clock.advance(KEEPALIVE_MS - 10_000);
  await bench.echoed(first, 2);
  bench.clock.advance(10_000);
  bench.client.verify("s5");
  await bench.echoed(first, 3);
  bench.clock.advance(KEEPALIVE_MS - 10_000);
  await bench.echoed(first, 4);
  bench.clock.advance(10_000);
  bench.client.verify("s6");
  await bench.echoed(first, 5);

  const lines = bench.linesMatching(HINT);
  assert.equal(lines.length, 3);
  assert.match(lines[0], hintLine("s0"));
  assert.match(lines[1], hintLine("s5", 4));
  assert.match(lines[2], hintLine("s6"));
});

test("a hint while a first ping waits starts no second ping and joins it: the verdict of the waiting ping, at the interval, decides", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);

  bench.client.verify("abcd1234");
  await bench.barrier(first);
  assert.equal(first.pings, 1);
  assert.equal(bench.linesMatching(JOINED).length, 1, bench.lines.join("\n"));

  bench.clock.advance(KEEPALIVE_MS - 1);
  await bench.barrier(first);
  assert.equal(bench.linesMatching(VERDICT).length, 0, "the hint shortened the deadline");
  bench.clock.advance(1);
  await bench.connected(2);
  assert.equal(bench.linesMatching(VERDICT).length, 1);
});

test("a keepalive ping answered after a hint's ping writes no hint outcome line", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  bench.client.verify("abcd1234");
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 2);

  assert.equal(bench.linesMatching(/^Tunnel: the server answers this proxy /).length, 1, bench.lines.join("\n"));
});

test("a hint while the live connection is judged dead and its replacement is not open sends nothing and logs why", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t, { refuse: (attempt) => attempt >= 1 });
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.waitFor(() => bench.events.includes("refuse:1"), "the replacement to be refused");
  await bench.waitFor(() => bench.linesMatching(/while the previous one is still open/).length === 1, "the client to note that the refused connection ended");

  bench.client.verify("abcd1234");

  assert.equal(first.pings, 1, "a ping was sent on a connection judged dead");
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, bench.lines.join("\n"));
  assert.equal(bench.linesMatching(HINT).length, 0, "a hint was announced that started nothing");
});

test("a hint before the tunnel was ever open sends nothing and logs why", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });

  assert.doesNotThrow(() => bench.client.verify("abcd1234"));

  assert.equal(bench.accepted.length, 0);
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, bench.lines.join("\n"));
});

test("a hint after the tunnel was closed sends nothing and logs why", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  await bench.client.disconnect();

  assert.doesNotThrow(() => bench.client.verify("abcd1234"));

  assert.equal(first.pings, 0);
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, bench.lines.join("\n"));
});

test("a hint on a connection that has not sent its proof sends nothing and logs why, and starts a ping once it has", { timeout: BOUND }, async (t) => {
  const identity = { id: "k1-test", publicKey: "public-key", sign: () => "signature" };
  const { bench, first } = await connectedBench(t, { client: { identity } });

  bench.client.verify("before-proof");
  await bench.barrier(first);
  assert.equal(first.pings, 0);
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, bench.lines.join("\n"));

  bench.challenge(first);
  await bench.waitFor(() => first.received.some((message) => typeOf(message) === "identity.proof"), "the identity proof");
  bench.client.verify("after-proof");
  await bench.pinged(first, 1);
});

// A flood of hints that start nothing: the lines written are bounded by the keepalive interval, the rest is counted.

test("a thousand hints with no live tunnel write one line, not a thousand", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });

  for (let session = 0; session < 1_000; session += 1) {
    bench.client.verify(`session-${session}`);
  }

  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, `${bench.lines.length} lines written`);
});

test("a thousand hints while a ping waits write one line, not a thousand, and start no second ping", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connectedBench(t);
  first.deaf = true;
  bench.clock.advance(KEEPALIVE_MS);
  await bench.pinged(first, 1);

  for (let session = 0; session < 1_000; session += 1) {
    bench.client.verify(`session-${session}`);
  }
  await bench.barrier(first);

  assert.equal(bench.linesMatching(JOINED).length, 1, `${bench.lines.length} lines written`);
  assert.equal(first.pings, 1);
});

test("an ignored hint writes its line again exactly one keepalive interval after the previous such line, not one millisecond before", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.verify("first");
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1);

  bench.clock.advance(KEEPALIVE_MS - 1);
  bench.client.verify("too-early");
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1, "a line within the interval");

  bench.clock.advance(1);
  bench.client.verify("on-time");
  assert.equal(bench.linesMatching(NO_TUNNEL).length, 2);
});

test("the two ignored forms share one line per keepalive interval for the whole proxy", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.verify("no-tunnel");
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;
  first.deaf = true;
  bench.client.verify("starts-the-ping");
  await bench.pinged(first, 1);

  bench.client.verify("joins-it");
  await bench.barrier(first);

  assert.equal(bench.linesMatching(NO_TUNNEL).length, 1);
  assert.equal(bench.linesMatching(JOINED).length, 0, "a second ignored line inside one interval");
});

test("the hints that wrote no line are counted and the count is on the next hint-started ping's line, then starts again", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  for (let session = 0; session < 1_000; session += 1) {
    bench.client.verify(`session-${session}`);
  }
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.client.verify("after-the-flood");
  await bench.echoed(first, 1);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.echoed(first, 2);
  bench.client.verify("after-that");
  await bench.echoed(first, 3);

  const lines = bench.linesMatching(HINT);
  assert.equal(lines.length, 2);
  assert.match(lines[0], hintLine("after-the-flood", 999));
  assert.match(lines[1], hintLine("after-that"));
});

test("a hint ignored for want of a tunnel does not use up the interval: the first hint with a tunnel starts a ping", { timeout: BOUND }, async (t) => {
  const bench = await startBench(t, { handshakeMs: 40 });
  bench.client.verify("too-soon");
  bench.client.connect();
  await bench.connected(1);
  const [first] = bench.accepted;

  bench.client.verify("now");
  await bench.pinged(first, 1);
});
