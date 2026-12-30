/**
 * @file The offers in a server's store and the answers in the proxy's store for
 * that server: who is told of an offer, what is written where, and what an
 * offer that leaves closes (torrent-tv/meta#574, AC 5.1 and 5.4, OpenSpec
 * change `offers-in-stores`, spec `server-stores`).
 *
 * The proxy's stores against server processes in memory
 * (`helpers/server-process.js`), and, where a check is about peers, the real
 * WebRTC manager with peers that exist only in memory. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createWriter } from "../../contract/replica.js";
import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { rawWriter } from "./helpers/contract-stores.js";
import { fakeRtc } from "./helpers/fake-rtc.js";
import { answerOf, byId, offerOf, pageCandidate } from "./helpers/offers.js";
import { proxyStores, quiet, serverProcess, wire } from "./helpers/server-process.js";

/** `MAX_OPEN` of the design. */
const MAX_OPEN = 32;

/**
 * The stores with ports that record what they are told. `known` gives the
 * answer `takeOffer` returns for an offer, or null. `writes` are the facts the
 * stores set on their writers.
 */
async function recorded({ known = () => null } = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {object[]} */
  const taken = [];
  /** @type {string[]} */
  const writes = [];
  const { stores } = await proxyStores({
    createWriter: (options) => {
      const writer = createWriter(options);
      return { ...writer, set: (fact, value) => { writes.push(fact); return writer.set(fact, value); } };
    },
    takeOffer: (offer) => { calls.push(`take:${offer.id}`); taken.push(offer); return known(offer); },
    offerGone: (id) => { calls.push(`gone:${id}`); }
  });
  const gone = () => calls.filter((call) => call.startsWith("gone:"));
  return { stores, calls, taken, writes, gone };
}

/** A server process with these offers, connected to the stores. */
async function listing(t, stores, offers, options) {
  const server = serverProcess(t, options);
  server.writer.set("offers", byId(offers));
  const line = wire(server, stores);
  await quiet(line);
  return { server, line };
}

const answersOf = (server) => server.fact("answers") ?? {};

test("each offer of a server's store is taken, and the answer it gives is written for that server", async (t) => {
  const { stores, taken } = await recorded({ known: (offer) => answerOf(offer.id) });
  const offers = [offerOf("media"), offerOf("control")];
  const { server } = await listing(t, stores, offers);
  assert.deepEqual(byId(taken), byId(offers));
  assert.deepEqual(answersOf(server), Object.fromEntries(offers.map((offer) => [offer.id, answerOf(offer.id)])));
});

test("an answer that comes later is written where its offer is listed, and one for no listed offer nowhere", async (t) => {
  const { stores } = await recorded();
  const offer = offerOf();
  const { server, line } = await listing(t, stores, [offer]);
  assert.deepEqual(answersOf(server), {});
  stores.setAnswer(offer.id, answerOf(offer.id, "later"));
  const unknown = offerOf().id;
  stores.setAnswer(unknown, answerOf(unknown));
  await quiet(line);
  assert.deepEqual(answersOf(server), { [offer.id]: answerOf(offer.id, "later") });
});

test("an offer that leaves offers is told gone before the new ones are taken, and its answer leaves answers", async (t) => {
  const { stores, calls, gone } = await recorded({ known: (offer) => answerOf(offer.id) });
  const [first, second, third] = [offerOf(), offerOf(), offerOf()];
  const { server, line } = await listing(t, stores, [first, second]);
  server.writer.set("offers", byId([second]));
  await quiet(line);
  assert.deepEqual(gone(), [`gone:${first.id}`]);
  assert.deepEqual(Object.keys(answersOf(server)), [second.id]);
  calls.length = 0;
  server.writer.set("offers", byId([third]));
  await quiet(line);
  assert.deepEqual(calls, [`gone:${second.id}`, `take:${third.id}`]);
  assert.deepEqual(Object.keys(answersOf(server)), [third.id]);
});

test("each server process gets the answers of its own offers, and the same offer the same answer", async (t) => {
  const { stores } = await recorded();
  const [both, one] = [offerOf(), offerOf()];
  const first = await listing(t, stores, [both, one]);
  const second = await listing(t, stores, [both]);
  stores.setAnswer(both.id, answerOf(both.id));
  stores.setAnswer(one.id, answerOf(one.id));
  await quiet(first.line, second.line);
  assert.deepEqual(answersOf(first.server), { [both.id]: answerOf(both.id), [one.id]: answerOf(one.id) });
  assert.deepEqual(answersOf(second.server), { [both.id]: answerOf(both.id) });
});

test("a store that is dropped tells gone only the offers that no other process lists", async (t) => {
  const { stores, gone } = await recorded();
  const [both, one] = [offerOf(), offerOf()];
  const first = await listing(t, stores, [both, one]);
  const second = await listing(t, stores, [both]);
  first.line.end();
  await quiet(second.line);
  assert.deepEqual(gone(), [`gone:${one.id}`]);
  second.server.writer.set("offers", {});
  await quiet(second.line);
  assert.deepEqual(gone(), [`gone:${one.id}`, `gone:${both.id}`]);
});

for (const [what, now] of [["that lists none", []], ["that lists another", [offerOf()]]]) {
  test(`a server's store that is replaced by one ${what} tells the offers of the old one gone first`, async (t) => {
    const { stores, calls } = await recorded();
    const old = offerOf();
    const first = await listing(t, stores, [old]);
    first.line.end();
    calls.length = 0;
    const replaced = serverProcess(t, { source: first.server.source });
    if (now.length > 0) replaced.writer.set("offers", byId(now));
    const line = wire(replaced, stores);
    await quiet(line);
    assert.deepEqual(calls, [`gone:${old.id}`, ...now.map((offer) => `take:${offer.id}`)]);
  });
}

test("the answers that one turn of the event loop brings make one write of the store", async (t) => {
  const { stores, writes } = await recorded();
  const offers = [offerOf(), offerOf(), offerOf()];
  const { server, line } = await listing(t, stores, offers);
  const before = writes.filter((fact) => fact === "answers").length;
  for (const offer of offers) stores.setAnswer(offer.id, answerOf(offer.id));
  await quiet(line);
  assert.equal(writes.filter((fact) => fact === "answers").length - before, 1);
  assert.equal(Object.keys(answersOf(server)).length, 3);
});

test("the last answer of a turn is written, and one of a later turn stands beside those before it", async (t) => {
  const { stores } = await recorded();
  const [first, second] = [offerOf(), offerOf()];
  const { server, line } = await listing(t, stores, [first, second]);
  stores.setAnswer(first.id, answerOf(first.id));
  stores.setAnswer(first.id, answerOf(first.id, "answer-sdp", [pageCandidate(1)]));
  await quiet(line);
  const grown = answerOf(first.id, "answer-sdp", [pageCandidate(1)]);
  assert.deepEqual(answersOf(server), { [first.id]: grown });
  stores.setAnswer(second.id, answerOf(second.id));
  await quiet(line);
  assert.deepEqual(answersOf(server), { [first.id]: grown, [second.id]: answerOf(second.id) });
});

test("an offer stays listed while its only server is away, and the answer that came meanwhile is there when it is back", async (t) => {
  const { stores, gone } = await recorded({ known: (offer) => (offer.role === "media" ? answerOf(offer.id) : null) });
  const [media, control] = [offerOf("media"), offerOf("control")];
  const { server, line } = await listing(t, stores, [media, control]);
  line.end();
  await quiet(line);
  assert.deepEqual(gone(), []);
  stores.setAnswer(control.id, answerOf(control.id));
  await quiet(line);
  const back = wire(server, stores);
  await quiet(back);
  assert.deepEqual(gone(), []);
  assert.deepEqual(answersOf(server), { [media.id]: answerOf(media.id), [control.id]: answerOf(control.id) });
});

test("the offers of a server's store that is refused are told gone", async (t) => {
  const { stores, gone } = await recorded();
  const writer = await rawWriter({ type: "server.sync" });
  const server = serverProcess(t, { writer });
  const offer = offerOf();
  writer.store.setValue("offers", byId([offer]));
  const line = wire(server, stores);
  await quiet(line);
  assert.deepEqual(gone(), []);
  writer.store.setValue("leaving", "yes");
  await quiet(line);
  assert.equal(line.closedByProxy, 1);
  assert.deepEqual(gone(), [`gone:${offer.id}`]);
});

test("an answer that was written and is refused later leaves answers of every server process, the others stay", async (t) => {
  const { stores, lines, manager, peers } = await withPeers();
  t.after(() => manager.dispose());
  const [bad, honest] = [offerOf(), offerOf()];
  const first = await listing(t, stores, [bad, honest]);
  const second = await listing(t, stores, [bad, honest]);
  peers[0].answer("answer-sdp");
  peers[1].answer("honest-sdp");
  await quiet(first.line, second.line);
  const written = { [bad.id]: answerOf(bad.id, "answer-sdp"), [honest.id]: answerOf(honest.id, "honest-sdp") };
  assert.deepEqual(answersOf(first.server), written);
  assert.deepEqual(answersOf(second.server), written);
  const candidate = { ...pageCandidate(1), sdpMid: "m".repeat(300) };
  peers[0].candidate(candidate.candidate, candidate.sdpMid);
  await quiet(first.line, second.line);
  const expected = { [honest.id]: written[honest.id] };
  assert.deepEqual(answersOf(first.server), expected);
  assert.deepEqual(answersOf(second.server), expected);
  const bytes = Buffer.byteLength(JSON.stringify(answerOf(bad.id, "answer-sdp", [candidate])));
  assert.deepEqual(lines.filter((line) => line.includes("left out")),
    [`[webrtc] Session ${bad.id.slice(0, 8)}: answer left out reason=size bytes=${bytes}`]);
});

// The bound of an answer at its edge, and the line of an offer that is listed anew.

/** `MAX_SIGNAL_BYTES` of the design. */
const MAX_SIGNAL_BYTES = 4_000;
/** An answer whose text is this many bytes. */
const answerOfSize = (offerId, bytes) =>
  answerOf(offerId, "s".repeat(bytes - Buffer.byteLength(JSON.stringify(answerOf(offerId, "")))));

test("an answer of 4000 bytes is written and one of 4001 is left out", async (t) => {
  const { stores } = await recorded();
  const [fits, over] = [offerOf(), offerOf()];
  const { server, line } = await listing(t, stores, [fits, over]);
  stores.setAnswer(fits.id, answerOfSize(fits.id, MAX_SIGNAL_BYTES));
  stores.setAnswer(over.id, answerOfSize(over.id, MAX_SIGNAL_BYTES + 1));
  await quiet(line);
  assert.deepEqual(answersOf(server), { [fits.id]: answerOfSize(fits.id, MAX_SIGNAL_BYTES) });
});

test("an offer that left every list and is listed again has its left-out answer named again", async (t) => {
  const offer = offerOf();
  const { stores, lines } = await proxyStores({ takeOffer: () => answerOfSize(offer.id, MAX_SIGNAL_BYTES + 1) });
  const { server, line } = await listing(t, stores, [offer]);
  for (const offers of [[], [offer]]) {
    server.writer.set("offers", byId(offers));
    await quiet(line);
  }
  assert.equal(lines.filter((text) => text.includes("answer left out")).length, 2);
});

// With the manager, as `bin/cli.js` wires the two.

async function withPeers() {
  const { rtc, peers, open } = fakeRtc();
  let stores = null;
  let lines = null;
  const say = (line) => { lines.push(line); };
  const manager = createWebRtcManager({
    rtc,
    onDataChannel: () => {},
    onAnswer: (id, answer) => { stores.setAnswer(id, answer); },
    logger: { info: say, warn: say, error: say }
  });
  ({ stores, lines } = await proxyStores({
    takeOffer: (offer) => manager.takeOffer(offer),
    offerGone: (id) => { manager.offerGone(id); }
  }));
  return { stores, lines, manager, peers, open };
}

test("an offer whose candidates change 1000 times has one peer and one entry in answers", async (t) => {
  const { stores, manager, peers } = await withPeers();
  t.after(() => manager.dispose());
  const offer = offerOf("media", { candidates: [] });
  const { server, line } = await listing(t, stores, [offer]);
  peers[0]?.answer("answer-sdp");
  for (let index = 1; index <= 1_000; index += 1) {
    server.writer.set("offers", byId([{ ...offer, candidates: [pageCandidate(index)] }]));
    await quiet(line);
  }
  assert.equal(peers.length, 1);
  assert.equal(peers[0].added.length, 1_000);
  assert.deepEqual(answersOf(server), { [offer.id]: answerOf(offer.id) });
});

test("in a hand-over an offer has one peer and the same answer in both stores, and the peer stays when the older one is dropped", async (t) => {
  const { stores, manager, peers } = await withPeers();
  t.after(() => manager.dispose());
  const offer = offerOf();
  const first = await listing(t, stores, [offer]);
  peers[0]?.answer("answer-sdp");
  await quiet(first.line);
  const second = await listing(t, stores, [offer]);
  assert.equal(peers.length, 1);
  assert.deepEqual(answersOf(second.server), { [offer.id]: answerOf(offer.id) });
  assert.deepEqual(answersOf(first.server), answersOf(second.server));
  first.line.end();
  await quiet(second.line);
  assert.equal(peers[0].closed, 0);
});

test("1000 offers one after another in a server's store leave at most 32 peers open", async (t) => {
  const { stores, manager, open } = await withPeers();
  t.after(() => manager.dispose());
  const { server, line } = await listing(t, stores, [offerOf()]);
  let most = 0;
  for (let index = 1; index < 1_000; index += 1) {
    server.writer.set("offers", byId([offerOf()]));
    await quiet(line);
    most = Math.max(most, open().length);
  }
  assert.equal(most, MAX_OPEN);
});

test("a server's store with an offer under another id is refused each time, its connection closed, and no peer is left open", async (t) => {
  const { stores, lines, manager, open } = await withPeers();
  t.after(() => manager.dispose());
  const writer = await rawWriter({ type: "server.sync" });
  const server = serverProcess(t, { writer });
  const closed = [];
  for (let index = 0; index < 2 * MAX_OPEN; index += 1) {
    writer.store.setValue("offers", { [randomUUID()]: offerOf() });
    const line = wire(server, stores);
    await quiet(line);
    closed.push(line.closedByProxy);
    line.end();
  }
  assert.equal(open().length, 0);
  assert.deepEqual(closed, closed.map(() => 1));
  const refused = lines.filter((line) => line.startsWith("[sync] refused"));
  assert.deepEqual(refused, closed.map(() => `[sync] refused type=server.sync source=${server.source} fact=offers reason=schema`));
});

// An answer the library made of a page's offer that the contract or the bound refuses. The page chooses the `a=mid`,
// which the library writes into each `sdpMid`, and the media lines, each of which it answers.

const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));
/** What the library says, the candidate first: the answer is refused from the first time it is whole. */
const REFUSED = [
  { what: "a candidate with an sdpMid of 300 characters", reason: "size", sdp: "answer-sdp", mid: "m".repeat(300) },
  { what: "a candidate with an empty sdpMid", reason: "schema", sdp: "answer-sdp", mid: "" },
  { what: "a description of 14712 characters", reason: "size", sdp: "s".repeat(14_712) },
  { what: "a description that the contract takes and 4000 bytes do not", reason: "size", sdp: "s".repeat(3_990) }
];

for (const { what, reason, sdp, mid } of REFUSED) {
  const candidates = mid === undefined ? [] : [{ ...pageCandidate(1), sdpMid: mid }];
  /** The peer of the bad offer says its answer. */
  const answerBadly = (peer) => {
    for (const { candidate } of candidates) peer.candidate(candidate, mid);
    peer.answer(sdp);
  };
  const lineOf = (offer) =>
    `[webrtc] Session ${offer.id.slice(0, 8)}: answer left out reason=${reason} bytes=${bytesOf(answerOf(offer.id, sdp, candidates))}`;
  /** The bad answer has its one line, and the fact was never refused whole. */
  const assertLines = (lines, bad) => {
    assert.deepEqual(lines.filter((line) => line.includes("left out")), [lineOf(bad)]);
  };

  test(`beside an answer with ${what} 33 pages one after another get theirs, and no answer of an offer that left stays`, async (t) => {
    const { stores, lines, manager, peers } = await withPeers();
    t.after(() => manager.dispose());
    const bad = offerOf();
    const { server, line } = await listing(t, stores, [bad]);
    answerBadly(peers[0]);
    await quiet(line);
    assert.deepEqual(answersOf(server), {});
    for (let page = 1; page <= MAX_OPEN + 1; page += 1) {
      const honest = offerOf();
      server.writer.set("offers", byId([bad, honest]));
      await quiet(line);
      peers.at(-1).answer(`answer-${page}`);
      await quiet(line);
      assert.deepEqual(answersOf(server), { [honest.id]: answerOf(honest.id, `answer-${page}`) }, `page ${page}`);
    }
    assertLines(lines, bad);
  });

  test(`a new server process that lists an offer whose answer has ${what} gets the answer of the other offer`, async (t) => {
    const { stores, lines, manager, peers } = await withPeers();
    t.after(() => manager.dispose());
    const [bad, honest] = [offerOf(), offerOf()];
    const first = await listing(t, stores, [bad, honest]);
    answerBadly(peers[0]);
    await quiet(first.line);
    peers[1].answer("honest-sdp");
    await quiet(first.line);
    const second = await listing(t, stores, [bad, honest]);
    await quiet(first.line, second.line);
    const expected = { [honest.id]: answerOf(honest.id, "honest-sdp") };
    assert.deepEqual(answersOf(second.server), expected);
    assert.deepEqual(answersOf(first.server), expected);
    assertLines(lines, bad);
  });

  test(`an answer with ${what} and an honest one in one turn: the honest one is written`, async (t) => {
    const { stores, lines, manager, peers } = await withPeers();
    t.after(() => manager.dispose());
    const [bad, honest] = [offerOf(), offerOf()];
    const { server, line } = await listing(t, stores, [bad, honest]);
    answerBadly(peers[0]);
    peers[1].answer("honest-sdp");
    await quiet(line);
    assert.deepEqual(answersOf(server), { [honest.id]: answerOf(honest.id, "honest-sdp") });
    assertLines(lines, bad);
  });
}
