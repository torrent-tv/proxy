/**
 * @file One peer connection and one answer for each offer, the bound of the
 * peers without a connection and the bound of an answer (torrent-tv/meta#574,
 * AC 5.1, 5.4, 5.5, OpenSpec change `offers-in-stores`, spec `server-stores`).
 *
 * The real WebRTC manager with peers that exist only in memory
 * (`helpers/fake-rtc.js`). No native peer, no network, no torrent.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { fakeRtc } from "./helpers/fake-rtc.js";
import { offerOf, pageCandidate } from "./helpers/offers.js";
import { codeOf, filesUnder, sourceOf } from "./helpers/source-text.js";

/** `MAX_OPEN` and `MAX_SIGNAL_BYTES` of the design. */
const MAX_OPEN = 32;
const MAX_SIGNAL_BYTES = 4_000;

function setup(t, { refuses, getNatInfo } = {}) {
  const { rtc, peers, open } = fakeRtc({ refuses });
  /** @type {Array<{ level: string, line: string }>} */
  const log = [];
  /** @type {Array<{ offerId: string, answer: any }>} */
  const answers = [];
  const manager = createWebRtcManager({
    rtc,
    getNatInfo,
    onAnswer: (offerId, answer) => { answers.push({ offerId, answer: structuredClone(answer) }); },
    onDataChannel: () => {},
    logger: Object.fromEntries(["info", "warn", "error"].map((level) => [level, (line) => { log.push({ level, line }); }]))
  });
  t.after(() => manager.dispose());
  assert.equal(typeof manager.takeOffer, "function", "the manager takes no offer");
  const lines = (pattern) => log.map(({ line }) => line).filter((line) => pattern.test(line));
  return { manager, peers, open, log, lines, answers, last: () => answers.at(-1)?.answer };
}

const tagOf = (offer) => `[webrtc] Session ${offer.id.slice(0, 8)}`;
const candidateText = (n) => `candidate:${n} 1 UDP 2122260223 192.168.1.${n % 250} ${50_000 + n} typ host`;

test("an offer makes one peer with its description and candidates, and its answer goes on as it grows", (t) => {
  const { manager, peers, answers, last } = setup(t);
  const offer = offerOf("media", { candidates: [pageCandidate(1), pageCandidate(2)] });
  assert.equal(manager.takeOffer(offer), null);
  assert.equal(peers.length, 1);
  assert.deepEqual(peers[0].descriptions, ["offer-sdp"]);
  assert.deepEqual(peers[0].added, offer.candidates.map(({ candidate, sdpMid }) => [candidate, sdpMid]));
  assert.deepEqual(answers, []);

  peers[0].answer("answer-sdp");
  assert.deepEqual(answers.at(-1), { offerId: offer.id, answer: { offerId: offer.id, description: { type: "answer", sdp: "answer-sdp" }, candidates: [] } });
  peers[0].candidate(candidateText(9), "0");
  assert.deepEqual(last().candidates, [{ candidate: candidateText(9), sdpMid: "0" }]);
  assert.deepEqual(manager.takeOffer(offer), last());
});

test("a candidate that is gathered before the description goes with it", (t) => {
  const { manager, peers, answers, last } = setup(t);
  manager.takeOffer(offerOf());
  peers[0].candidate(candidateText(1), "0");
  assert.deepEqual(answers, [], "an answer without a description was given");
  peers[0].answer("answer-sdp");
  assert.deepEqual(last().candidates, [{ candidate: candidateText(1), sdpMid: "0" }]);
});

test("an offer that comes again is answered by its peer: no second peer or description, and only the new candidates", (t) => {
  const { manager, peers } = setup(t);
  const offer = offerOf();
  const [first] = offer.candidates;
  manager.takeOffer(offer);
  peers[0].answer("answer-sdp");
  manager.takeOffer(structuredClone(offer));
  manager.takeOffer({ ...offer, candidates: [first, pageCandidate(2)] });
  const answer = manager.takeOffer({ ...offer, candidates: [first, pageCandidate(2), pageCandidate(2)] });
  assert.equal(peers.length, 1);
  assert.deepEqual(peers[0].descriptions, ["offer-sdp"]);
  assert.deepEqual(peers[0].added.map(([candidate]) => candidate), [first.candidate, pageCandidate(2).candidate]);
  assert.equal(answer.description.sdp, "answer-sdp");
});

test("the lines of a peer name the first 8 characters of its offer's id, and closeSession closes that peer alone", (t) => {
  const { manager, peers, lines } = setup(t);
  const offers = [offerOf("media"), offerOf("control")];
  for (const offer of offers) manager.takeOffer(offer);
  manager.closeSession(offers[0].id);
  assert.deepEqual(peers.map((peer) => peer.closed), [1, 0]);
  peers[1].state("failed");
  assert.equal(lines(/state → failed/)[0], `${tagOf(offers[1])}: state → failed`);
});

test("an offer that no server lists any more leaves its open peer alone, and its record goes when the peer ends", (t) => {
  const { manager, peers, open } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  manager.offerGone(offer.id);
  assert.equal(open().length, 1);
  peers[0].state("failed");
  assert.equal(open().length, 0);
  manager.takeOffer(offer);
  assert.equal(peers.length, 2, "the record of the gone offer was kept");
});

test("offerGone for an offer whose peer has ended removes its record at once", (t) => {
  const { manager, peers } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  peers[0].state("failed");
  manager.offerGone(offer.id);
  manager.takeOffer(offer);
  assert.equal(peers.length, 2);
});

test("a peer that ends while its offer is listed leaves its answer, and no second peer is made", (t) => {
  const { manager, peers } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  peers[0].answer("answer-sdp");
  peers[0].state("failed");
  assert.equal(peers[0].closed, 1);
  assert.equal(manager.takeOffer(offer)?.description.sdp, "answer-sdp");
  assert.equal(peers.length, 1);
});

test("what the library says of a peer that has ended changes no answer, also when its offer has a peer again", (t) => {
  const { manager, peers, answers } = setup(t);
  const offer = offerOf();
  const late = (peer) => {
    const before = answers.length;
    peer.candidate(candidateText(1), "0");
    peer.answer("late-sdp");
    assert.equal(answers.length, before, "an answer of an ended peer was given");
  };
  manager.takeOffer(offer);
  peers[0].answer("answer-sdp");
  peers[0].state("failed");
  late(peers[0]);
  assert.deepEqual(manager.takeOffer(offer)?.candidates, []);

  manager.offerGone(offer.id);
  manager.takeOffer(offer);
  assert.equal(peers.length, 2);
  late(peers[0]);
  peers[0].state("failed");
  assert.equal(peers[1].closed, 0, "the end of the first peer closed the second");
  assert.equal(manager.takeOffer(offer), null);
});

test("a candidate that the library refuses is one line, and the candidates after it are added", (t) => {
  const { manager, peers, lines } = setup(t);
  const offer = offerOf("media", { candidates: [] });
  manager.takeOffer(offer);
  const add = peers[0].addRemoteCandidate;
  peers[0].addRemoteCandidate = function addRemoteCandidate(candidate, mid) {
    if (candidate === "bad") throw new Error("no such candidate");
    add.call(this, candidate, mid);
  };
  manager.takeOffer({ ...offer, candidates: [{ candidate: "bad", sdpMid: "0" }, pageCandidate(2)] });
  assert.deepEqual(peers[0].added.map(([candidate]) => candidate), [pageCandidate(2).candidate]);
  assert.deepEqual(lines(/failed to add candidate/), [`${tagOf(offer)}: failed to add candidate: no such candidate`]);
});

test("candidates the library refuses write one line, and their count when the peer ends", (t) => {
  const { manager, peers, lines } = setup(t);
  const offer = offerOf("media", { candidates: [] });
  manager.takeOffer(offer);
  peers[0].addRemoteCandidate = () => { throw new Error("no such candidate"); };
  const candidates = [];
  for (let index = 1; index <= 20; index += 1) {
    candidates.push(pageCandidate(index));
    manager.takeOffer({ ...offer, candidates: [...candidates] });
  }
  const first = `${tagOf(offer)}: failed to add candidate: no such candidate`;
  assert.deepEqual(lines(/candidate/), [first]);
  peers[0].state("failed");
  assert.deepEqual(lines(/candidate/), [first, `${tagOf(offer)}: candidates refused more=19`]);
});

test("an offer that the library refuses is logged once and not taken again", (t) => {
  const { manager, peers, open, log } = setup(t, { refuses: (sdp) => sdp === "bad" });
  const offer = offerOf("media", { description: { type: "offer", sdp: "bad" } });
  assert.equal(manager.takeOffer(offer), null);
  assert.equal(manager.takeOffer(offer), null);
  assert.equal(peers.length, 1);
  assert.equal(open().length, 0);
  assert.equal(log.filter(({ level, line }) => level === "warn" && line.startsWith(tagOf(offer))).length, 1);
});

/** `count` offers, each in place of the one before, as `ServerStores` tells them; `after` runs after each. */
function oneAfterAnother(manager, count, after = () => {}) {
  const offers = [];
  for (let index = 0; index < count; index += 1) {
    if (index > 0) manager.offerGone(offers[index - 1].id);
    offers.push(offerOf());
    manager.takeOffer(offers[index]);
    after();
  }
  return offers;
}

test("of 1000 offers one in place of another at most 32 wait for a connection, the oldest closed first, and a connected one stays", (t) => {
  const { manager, peers, open, lines } = setup(t);
  const connected = offerOf();
  manager.takeOffer(connected);
  peers[0].state("connected");
  peers[0].state("disconnected");
  manager.offerGone(connected.id);
  let most = 0;
  const offers = oneAfterAnother(manager, 1_000, () => { most = Math.max(most, open().filter((peer) => peer !== peers[0]).length); });
  assert.equal(most, MAX_OPEN);
  assert.equal(peers[0].closed, 0, "the connected peer was closed");
  const closed = lines(/closed without a connection, its offer is gone/);
  assert.equal(closed.length, 1_000 - MAX_OPEN);
  assert.ok(closed.every((line) => / \(open=\d+\)$/.test(line)), closed[0]);
  assert.ok(closed[0].startsWith(`${tagOf(offers[0])}: closed without a connection, its offer is gone (open=`), closed[0]);
});

test("an offer that a server lists is not closed for the bound, however old it is", (t) => {
  const { manager, peers, open } = setup(t);
  manager.takeOffer(offerOf());
  oneAfterAnother(manager, 40);
  assert.equal(peers[0].closed, 0);
  assert.equal(open().length, MAX_OPEN);
});

test("an offer that is listed again is not closed for the bound, and its answer stays when its peer ends", (t) => {
  const { manager, peers } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  manager.offerGone(offer.id);
  manager.takeOffer(offer);
  oneAfterAnother(manager, 40);
  assert.equal(peers[0].closed, 0, "the peer of a listed offer was closed");
  peers[0].answer("answer-sdp");
  peers[0].state("failed");
  const made = peers.length;
  assert.equal(manager.takeOffer(offer)?.description.sdp, "answer-sdp");
  assert.equal(peers.length, made);
});

test("a peer that has ended does not count as one that waits for a connection", (t) => {
  const { manager, peers } = setup(t);
  const waiting = offerOf();
  manager.takeOffer(waiting);
  manager.offerGone(waiting.id);
  for (let index = 0; index < MAX_OPEN; index += 1) {
    manager.takeOffer(offerOf());
    peers.at(-1).state("failed");
  }
  manager.takeOffer(offerOf());
  assert.equal(peers[0].closed, 0, "a waiting peer was closed though there was room");
});

test("64 offers that two server processes list are all kept", (t) => {
  const { manager, open } = setup(t);
  for (let index = 0; index < 2 * MAX_OPEN; index += 1) manager.takeOffer(offerOf());
  assert.equal(open().length, 2 * MAX_OPEN);
});

// The bound of an answer.

const SYMMETRIC = () => ({ klass: "symmetric", portDelta: 1 });
/** A description of the length libdatachannel writes. CHOSEN to give the sizes of the design. */
const ANSWER_SDP = "a=answer-line\r\n".repeat(30);
const srflx = (n, port) => `a=candidate:${n} 1 UDP 1678769919 203.0.113.5 ${port} typ srflx raddr 0.0.0.0 rport 0`;
const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));
/** "address port" of a candidate, which no form of its text changes. */
const placeOf = (text) => text.split(" ").slice(4, 6).join(" ");

test("an answer with 6 real and 32 predicted candidates has all real ones, the oldest predicted that fit, and one line", (t) => {
  const { manager, peers, answers, lines, last } = setup(t, { getNatInfo: SYMMETRIC });
  const offer = offerOf();
  manager.takeOffer(offer);
  peers[0].answer(ANSWER_SDP);
  peers[0].gathering("in-progress");
  const hosts = [1, 2, 3, 4].map(candidateText);
  for (const text of hosts) peers[0].candidate(text, "0");
  const ports = [40_000, 50_000];
  for (const [index, port] of ports.entries()) {
    const calls = answers.length;
    peers[0].candidate(srflx(5 + index, port), "0");
    assert.equal(answers.length, calls + 1, "the predicted candidates of one candidate make one call");
  }
  peers[0].gathering("complete");
  peers[0].gathering("complete");

  const answer = last();
  assert.ok(bytesOf(answer) <= MAX_SIGNAL_BYTES, `${bytesOf(answer)} bytes`);
  const places = answer.candidates.map(({ candidate }) => placeOf(candidate));
  const real = [...hosts, srflx(5, ports[0]), srflx(6, ports[1])].map(placeOf);
  for (const place of real) assert.ok(places.includes(place), `${place} is missing`);
  const predicted = ports.flatMap((port) => Array.from({ length: 16 }, (_, k) => `203.0.113.5 ${port + k + 1}`));
  const kept = places.filter((place) => !real.includes(place));
  assert.ok(kept.length > 0 && kept.length < predicted.length, `${kept.length} predicted kept`);
  assert.deepEqual(kept, predicted.slice(0, kept.length), "the newest predicted are left out first");
  const longest = Math.max(...answer.candidates.map(bytesOf));
  assert.ok(bytesOf(answer) + longest + 1 > MAX_SIGNAL_BYTES, "one more candidate would have fitted");
  assert.deepEqual(lines(/candidates left out/), [`${tagOf(offer)}: candidates left out predicted=${32 - kept.length} host=0 other=0`]);
});

test("an answer above its bound without predicted ports leaves out the newest host candidates and no other", (t) => {
  const { manager, peers, lines, last } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  peers[0].answer(ANSWER_SDP);
  const others = [srflx(1, 40_000), srflx(2, 50_000)];
  for (const text of others) peers[0].candidate(text, "0");
  const hosts = Array.from({ length: 50 }, (_, index) => candidateText(index + 1));
  for (const text of hosts) peers[0].candidate(text, "0");
  peers[0].gathering("complete");

  const places = last().candidates.map(({ candidate }) => placeOf(candidate));
  assert.ok(bytesOf(last()) <= MAX_SIGNAL_BYTES, `${bytesOf(last())} bytes`);
  const keptHosts = places.length - others.length;
  assert.ok(keptHosts > 0 && keptHosts < hosts.length, `${keptHosts} host kept`);
  assert.deepEqual(places, [...others, ...hosts.slice(0, keptHosts)].map(placeOf));
  assert.deepEqual(lines(/candidates left out/), [`${tagOf(offer)}: candidates left out predicted=0 host=${hosts.length - keptHosts} other=0`]);
});

test("an answer above its bound with neither predicted ports nor host candidates leaves out the newest", (t) => {
  const { manager, peers, lines, last } = setup(t);
  const offer = offerOf();
  manager.takeOffer(offer);
  peers[0].answer(ANSWER_SDP);
  const all = Array.from({ length: 50 }, (_, index) => srflx(index + 1, 40_000 + index));
  for (const text of all) peers[0].candidate(text, "0");
  peers[0].gathering("complete");

  const kept = last().candidates.map(({ candidate }) => candidate);
  assert.ok(bytesOf(last()) <= MAX_SIGNAL_BYTES, `${bytesOf(last())} bytes`);
  assert.ok(kept.length > 0 && kept.length < all.length, `${kept.length} kept`);
  assert.deepEqual(kept, all.slice(0, kept.length));
  assert.deepEqual(lines(/candidates left out/), [`${tagOf(offer)}: candidates left out predicted=0 host=0 other=${all.length - kept.length}`]);
});

test("an answer that fits writes no line of candidates left out", (t) => {
  const { manager, peers, lines } = setup(t);
  manager.takeOffer(offerOf());
  peers[0].answer(ANSWER_SDP);
  peers[0].candidate(candidateText(1), "0");
  peers[0].gathering("complete");
  assert.deepEqual(lines(/candidates left out/), []);
});

// How `bin/cli.js` wires the peers to the stores. It cannot be started in a check.

const CLI = path.join("bin", "cli.js");

for (const [what, pattern] of [
  ["gives the offers of the stores to the manager", /takeOffer\b[\s\S]{0,120}?webRtcManager\??\.takeOffer\b/],
  ["tells the manager an offer that is gone", /offerGone\b[\s\S]{0,120}?webRtcManager\??\.offerGone\b/],
  ["gives the manager's answers to the stores", /onAnswer\b[\s\S]{0,120}?serverStores\??\.setAnswer\b/]
]) {
  test(`${CLI} ${what}`, () => {
    assert.ok(pattern.test(codeOf(sourceOf(CLI))), `nothing in ${CLI} matches ${pattern}`);
  });
}

test("no code or document names a connectionId, a separate control connection, the old signal path or its trace identifier", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = ["bin", "services", "contract", "docs"].flatMap((directory) => filesUnder(directory));
  const gone = /separateControl|connectionId|controlPeers|handleSignal|signalRoutes|openingTraceId|nonceOwners/;
  const found = [...files, path.join(root, "README.md")].flatMap((file) => sourceOf(file).split("\n")
    .flatMap((line, index) => (gone.test(line) ? [`${path.relative(root, file)}:${index + 1}`] : [])));
  assert.deepEqual(found, []);
});
