/**
 * @file The offers and the answers in the contract: the messages of the page's
 * socket, the closed forms of their facts and the bounds of an offer and an
 * answer (torrent-tv/meta#574, AC 5.1, OpenSpec change `offers-in-stores`,
 * spec `server-stores`).
 *
 * `contract/` alone. What a reader refuses of the same facts is in
 * `contract-replica.test.js`. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { read } from "../../contract/envelope.js";
import { createWriter } from "../../contract/replica.js";
import { eventOf, PAGE_SYNC_TYPES, PREFIX } from "./helpers/contract-events.js";
import { answerOf, byId, MISPLACED, offerOf, pageCandidate } from "./helpers/offers.js";
import { sourceOf } from "./helpers/source-text.js";

const AC = {};

test("connecting.sync and signalling.sync are messages of the page's socket", AC, () => {
  const { channels } = JSON.parse(sourceOf("contract/asyncapi.json"));
  assert.ok(channels.pageSocket, "there is no channel of the page's socket");
  assert.equal(channels.pageSocket.address, "/ws/browser-signal");
  for (const type of PAGE_SYNC_TYPES) assert.ok(channels.pageSocket.messages[type], `${type} is not on the page's socket`);
});

for (const [type, sender] of [["connecting.sync", "viewers"], ["signalling.sync", "servers"]]) {
  test(`${type}: the library's message and its store are read, and without a subject it is refused`, AC, () => {
    const source = `/${sender}/${randomUUID()}`;
    const reasonOf = (over) => {
      const got = read(JSON.stringify(eventOf(type, source, ["q", 1, ""], over)), { source, types: PAGE_SYNC_TYPES });
      return got.reason ?? `read ${got.event.type.replace(PREFIX, "")}`;
    };
    assert.equal(reasonOf({ subject: randomUUID() }), `read ${type}`);
    assert.equal(reasonOf({}), "schema");
  });
}

const id = randomUUID();
/** As many offers, or answers, as `count` says. */
const offers = (count) => byId(Array.from({ length: count }, () => offerOf()));
const answers = (count) => Object.fromEntries(Array.from({ length: count }, () => randomUUID()).map((of) => [of, answerOf(of)]));
const without = (object, name) => Object.fromEntries(Object.entries(object).filter(([key]) => key !== name));

const GOOD = [
  ["connecting.sync", "offer", "no offer", [{}]],
  ["connecting.sync", "offer", "a media and a control offer, one observed and without candidates",
    [offerOf("media"), offerOf("control", { candidates: [], openingTrace: true })]],
  ["signalling.sync", "answer", "no candidate and one", [answerOf(id), answerOf(id, "a", [pageCandidate(1)])]],
  ["signalling.sync", "proxyConnected", "true and false", [true, false]],
  ["server.sync", "offers", "none, one and 32", [{}, offers(1), offers(32)]],
  ["proxy.sync", "answers", "none, one and 32", [{}, answers(1), answers(32)]]
];

for (const [type, fact, what, values] of GOOD) {
  test(`${type}: the fact ${fact} with ${what} is written`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    for (const value of values) assert.equal(writer.set(fact, value), true, JSON.stringify(value).slice(0, 200));
    assert.deepEqual(lines, []);
  });
}

const BAD = [
  ...["id", "proxyId", "role", "description", "candidates"].map((name) =>
    ["connecting.sync", "offer", `no ${name}`, without(offerOf(), name)]),
  ["connecting.sync", "offer", "the role data", offerOf("data")],
  ["connecting.sync", "offer", "an id that is no UUID", offerOf("media", { id: "offer-1" })],
  ["connecting.sync", "offer", "a description of the type answer", offerOf("media", { description: { type: "answer", sdp: "s" } })],
  ["connecting.sync", "offer", "a further field", offerOf("media", { connectionId: "c" })],
  ["connecting.sync", "offer", "openingTrace false", offerOf("media", { openingTrace: false })],
  ["connecting.sync", "offer", "an sdp of 4001 characters", offerOf("media", { description: { type: "offer", sdp: "s".repeat(4001) } })],
  ["connecting.sync", "offer", "a candidate of 513 characters", offerOf("media", { candidates: [{ candidate: "c".repeat(513), sdpMid: "0" }] })],
  ["connecting.sync", "offer", "65 candidates", offerOf("media", { candidates: Array.from({ length: 65 }, () => ({ candidate: "c", sdpMid: "0" })) })],
  ["connecting.sync", "offer", "a candidate with a further field", offerOf("media", { candidates: [{ ...pageCandidate(1), sdpMLineIndex: 0 }] })],
  ["connecting.sync", "offer", "a candidate without a sdpMid", offerOf("media", { candidates: [{ candidate: "c" }] })],
  ["connecting.sync", "offer", "a description without an sdp", offerOf("media", { description: { type: "offer" } })],
  ["connecting.sync", "offer", "a description with a further field", offerOf("media", { description: { type: "offer", sdp: "s", role: "media" } })],
  ["signalling.sync", "answer", "no offerId", without(answerOf(id), "offerId")],
  ["signalling.sync", "answer", "no description", without(answerOf(id), "description")],
  ["signalling.sync", "answer", "a description without an sdp", { ...answerOf(id), description: { type: "answer" } }],
  ["signalling.sync", "answer", "a description with a further field", { ...answerOf(id), description: { type: "answer", sdp: "s", role: "media" } }],
  ["signalling.sync", "answer", "an offerId that is no UUID", answerOf("offer-1")],
  ["signalling.sync", "answer", "a description of the type offer", { ...answerOf(id), description: { type: "offer", sdp: "s" } }],
  ["signalling.sync", "answer", "no candidates", without(answerOf(id), "candidates")],
  ["signalling.sync", "answer", "a further field", { ...answerOf(id), separateControl: 2 }],
  ["signalling.sync", "proxyConnected", "a text", "yes"],
  ["server.sync", "offers", "33 entries", offers(33)],
  ["server.sync", "offers", "a name that is no UUID", { "offer-1": offerOf() }],
  ["server.sync", "offers", "an offer without a role", byId([without(offerOf(), "role")])],
  ["proxy.sync", "answers", "33 entries", answers(33)],
  ["proxy.sync", "answers", "a name that is no UUID", { "offer-1": answerOf(id) }],
  ["proxy.sync", "answers", "an entry that is an offer", { [id]: offerOf() }]
];

for (const [type, fact, what, value] of BAD) {
  test(`${type}: the fact ${fact} with ${what} is left out with one line`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    assert.equal(writer.set(fact, value), false);
    assert.equal(lines.length, 1);
    // `foreign` would say that the store has no such fact at all.
    assert.match(lines[0], new RegExp(`^\\[sync\\] left out type=${type.replace(".", "\\.")} fact=${fact} reason=(schema|size)$`));
  });
}

for (const { type, fact, what, value } of MISPLACED) {
  test(`${type}: the fact ${fact} with ${what} is left out as schema, and the one before stays`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    const before = fact === "offers" ? offers(2) : answers(2);
    assert.equal(writer.set(fact, before), true);
    assert.equal(writer.set(fact, value), false);
    assert.deepEqual(writer.store.getValue(fact), before);
    assert.deepEqual(lines, [`[sync] left out type=${type} fact=${fact} reason=schema`]);
  });
}

test("the contract states 32 open and 4000 bytes of a signal, with the function that fits one", AC, async () => {
  const file = new URL("../../contract/bounds.js", import.meta.url);
  assert.ok(existsSync(fileURLToPath(file)), "contract/bounds.js is not there");
  const { MAX_OPEN, MAX_SIGNAL_BYTES, fitSignal } = await import(file.href);
  assert.equal(MAX_OPEN, 32);
  assert.equal(MAX_SIGNAL_BYTES, 4_000);
  // Two bytes for each character: 2 000 characters of candidates are above the bound, in bytes.
  const { signal, leftOut } = fitSignal(answerOf(id, "s", [1, 2, 3].map((n) => ({ candidate: "\u00e9".repeat(900), sdpMid: String(n) }))), () => 0);
  assert.deepEqual(signal.candidates.map(({ sdpMid }) => sdpMid), ["1", "2"]);
  assert.deepEqual(leftOut, [1]);
});

test("a signal keeps every candidate that fits, at each distance of its description from the bound", AC, async () => {
  const { MAX_SIGNAL_BYTES, fitSignal } = await import("../../contract/bounds.js");
  const all = Array.from({ length: 60 }, (_, index) => pageCandidate(10 + index));
  const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));
  let exact = 0;
  // One candidate and its comma: past it the same distances come again.
  for (let length = 0; length <= bytesOf(all[0]) + 1; length += 1) {
    const whole = answerOf(id, "s".repeat(length), all);
    const { signal, leftOut } = fitSignal(whole, () => 0);
    const kept = signal.candidates.length;
    assert.deepEqual(signal, { ...whole, candidates: all.slice(0, kept) });
    assert.deepEqual(leftOut, [all.length - kept]);
    assert.ok(bytesOf(signal) <= MAX_SIGNAL_BYTES, `${bytesOf(signal)} bytes`);
    assert.ok(bytesOf({ ...whole, candidates: all.slice(0, kept + 1) }) > MAX_SIGNAL_BYTES, `one more fits beside ${kept}`);
    if (bytesOf(signal) === MAX_SIGNAL_BYTES) exact += 1;
  }
  assert.ok(exact > 0, "no signal had exactly the bytes of the bound");
});
