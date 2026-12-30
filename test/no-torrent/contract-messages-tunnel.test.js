/**
 * @file What the proxy takes from the server and sends to it on the tunnel: the
 * events of the message contract, checked before anything uses them
 * (torrent-tv/meta#574, AC 2.2, OpenSpec change `message-contract`, spec
 * `link-messages`).
 *
 * The real tunnel client against the registry of `helpers/tunnel-bench.js` on
 * 127.0.0.1, with a clock the check moves. No torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { droppedLines, eventOf, PREFIX, sampleOf, typeOf, UUID, wrongFields } from "./helpers/contract-events.js";
import { KEEPALIVE_MS, startBench } from "./helpers/tunnel-bench.js";

/** A backstop only. */
const BOUND = 20_000;

/** The events of a type the registry got on a connection. */
const eventsOn = (connection, type) => connection.received.filter((message) => typeOf(message) === type);

/** A bench whose client has connected once. */
async function connected(t, options) {
  const bench = await startBench(t, options);
  bench.client.connect();
  await bench.connected(1);
  return { bench, first: bench.accepted[0] };
}

const BAD_MESSAGES = [
  ["broken JSON", "{", "-", "json", "-"],
  ["no object", "7", "-", "json", "-"],
  ["an unknown type", JSON.stringify(eventOf("link.pong", `/servers/${randomUUID()}`)), `${PREFIX}link.pong`, "type", "/type"],
  ["a type of the contract the proxy does not take here", JSON.stringify(sampleOf("http.request")), `${PREFIX}http.request`, "type", "/type"],
  ["a sender of another kind", JSON.stringify(eventOf("link.probe", `/viewers/${randomUUID()}`, { sentAt: 1 })), "link.probe", "source", "/source"],
  ["the old form of rtt-probe", JSON.stringify({ type: "rtt-probe", sentAt: 1 }), "rtt-probe", "type", "/type"],
  ["the old message server-moving", JSON.stringify({ type: "server-moving" }), "server-moving", "type", "/type"],
  ["the old message can-serve-request", JSON.stringify({ type: "can-serve-request", requestId: "r", mediaInfo: {} }), "can-serve-request", "type", "/type"],
  ["the old message signal", JSON.stringify({ type: "signal", sessionId: "s", signal: { type: "offer", sdp: "o" } }), "signal", "type", "/type"],
  ["the old form of identity-challenge", JSON.stringify({ type: "identity-challenge", nonce: "n" }), "identity-challenge", "type", "/type"],
  ...["link.probe", "identity.challenge"].flatMap((type) => wrongFields(type).map(({ what, path, event }) =>
    [`${type}, ${what}`, JSON.stringify({ ...event, source: `/servers/${randomUUID()}` }), type, "schema", path]))
];

for (const [what, text, type, reason, path, todo] of BAD_MESSAGES) {
  test(`a server's message that is ${what} is dropped with one line, and no proof, echo or reply comes of it`, { timeout: BOUND, todo }, async (t) => {
    // A registry with a key that sends no challenge of its own, so that any proof is an answer to the bad message.
    const { bench, first } = await connected(t, { keyed: true, autoChallenge: false, autoAnswer: false });
    first.socket.send(text);
    await bench.barrier(first);
    assert.deepEqual(droppedLines(bench.lines), [`[contract] dropped type=${type} reason=${reason} path=${path} from=server`]);
    assert.deepEqual(eventsOn(first, "identity.proof"), []);
    assert.deepEqual(eventsOn(first, "link.echo"), []);
    assert.equal(first.closed, false);

    // The next valid message is handled.
    const id = bench.say(first, "identity.challenge", { nonce: "n" });
    await bench.proved(first);
    assert.deepEqual(eventsOn(first, "identity.proof").map(({ causationid }) => causationid), [id]);
  });
}

test("a bad probe is no reply: the ping it came after is judged unanswered at its deadline", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t, { autoAnswer: false });
  bench.client.verify("viewer-1");
  await bench.pinged(first, 1);
  for (const { event } of wrongFields("link.probe")) first.socket.send(JSON.stringify({ ...event, source: bench.source }));
  first.socket.send(JSON.stringify({ type: "rtt-probe", sentAt: 1 }));
  await bench.barrier(first);
  assert.equal(first.echoes, 0);
  assert.equal(bench.linesMatching(/first reply/).length, 0);
  bench.clock.advance(KEEPALIVE_MS);
  await bench.connected(2);
  assert.equal(bench.linesMatching(/judging this connection dead/).length, 1);
});

test("a probe is echoed on its connection with its id and its sentAt, by the proxy's own source", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  const ids = [bench.say(first, "link.probe", { sentAt: 1234.5 }), bench.say(first, "link.probe", { sentAt: 7 })];
  await bench.echoed(first, 2);
  const echoes = eventsOn(first, "link.echo");
  assert.deepEqual(echoes.map(({ causationid, data }) => [causationid, data]), [[ids[0], { sentAt: 1234.5 }], [ids[1], { sentAt: 7 }]]);
  assert.ok(echoes.every(({ source, id }) => source === "/proxies/p-541" && UUID.test(id)));
});

test("a keepalive is a link.ping of the proxy, each with an id of its own", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  for (const n of [1, 2]) {
    bench.clock.advance(KEEPALIVE_MS);
    await bench.echoed(first, n);
  }
  const pings = eventsOn(first, "link.ping");
  assert.equal(pings.length, 2);
  assert.ok(pings.every(({ source, data }) => source === "/proxies/p-541" && Object.keys(data).length === 0));
  assert.equal(new Set(pings.map(({ id }) => id)).size, 2);
});

test("the first valid event fixes the server of a connection, and each connection has its own", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t, { stores: true });
  const probeFrom = (source) => JSON.stringify(eventOf("link.probe", source, { sentAt: 1 }));
  // The sender of the process that the next connection reaches.
  const successor = bench.successor().source;
  bench.probe(first);
  await bench.echoed(first, 1);
  first.socket.send(probeFrom(successor));
  await bench.barrier(first);
  assert.equal(first.echoes, 1);
  assert.deepEqual(droppedLines(bench.lines), ["[contract] dropped type=link.probe reason=source path=/source from=server"]);

  first.server.leaving(true);
  await bench.connected(2);
  const [, second] = bench.accepted;
  second.socket.send(probeFrom(successor));
  await bench.echoed(second, 1);
  bench.probe(first);
  await bench.echoed(first, 2);
  assert.equal(droppedLines(bench.lines).length, 1);
});

test("one tunnel connection writes 20 lines for its bad messages and the rest at its close; the next starts again", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t, { stores: true });
  bench.moving(first);
  await bench.connected(2);
  const [, second] = bench.accepted;
  for (let index = 0; index < 50; index += 1) first.socket.send(JSON.stringify({ type: `t${index}` }));
  await bench.barrier(first);
  assert.equal(droppedLines(bench.lines).length, 20);
  second.socket.send("{");
  await bench.barrier(second);
  assert.equal(droppedLines(bench.lines).length, 21, "the other connection has lines of its own");
  first.socket.close(1000, "moved");
  await bench.waitFor(() => bench.lines.some((line) => line.startsWith("[contract] dropped more=")), "the count of the rest");
  assert.deepEqual(droppedLines(bench.lines).slice(21), ["[contract] dropped more=30 from=server"]);
});
