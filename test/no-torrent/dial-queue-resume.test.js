/**
 * @file The resume burst of the dial queue measurement: a verified piece after
 * the longest gap between verified pieces so far, the connected count the
 * torrent had before the gap, and the time until the count is back
 * (torrent-tv/meta#498, AC-1; OpenSpec change `dial-queue-age-measure`,
 * requirement "A resume burst is a verified piece after the longest gap so far").
 *
 * The clock is the check's own; `_numConns` is moved by hand or by a fake
 * peer's `connect`, as WebTorrent's `_registerPeer` does.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { HASH8, linesWith, measured, noteVerifiedForDialQueue } from "./helpers/dial-queue-fakes.js";

const CHECK = { todo: "AC-1", timeout: 10_000 };

/** The first-seen heap measurement is not what these checks are about: a fake collector keeps it off the real one. */
const NO_HEAP = { collect: () => {}, heapUsed: () => 0 };

const setup = () => measured({ measureOptions: NO_HEAP });

/** A verified piece at `at` ms with `conns` connected, the first block asked `askedAgoMs` before. */
function piece(context, at, conns, askedAgoMs = 0) {
  context.clock.set(at);
  context.torrent._numConns = conns;
  noteVerifiedForDialQueue(context.torrent, { askedAgoMs });
}

const bursts = (lines) => linesWith(lines, "resume: first piece after");
const reached = (lines) => linesWith(lines, "resume: connected count reached");
const never = (lines) => linesWith(lines, "resume: the previous burst never reached");

test("the first verified piece starts nothing, the second after the first gap starts a burst", CHECK, () => {
  const context = setup();
  piece(context, 1000, 10);
  assert.deepEqual(context.lines, []);
  piece(context, 1200, 10);
  assert.equal(bursts(context.lines).length, 1);
  assert.match(bursts(context.lines)[0], /first piece after 0\.2s without one, the longest gap of this torrent so far \(0\.0s before\);/);
});

test("a later gap not longer than the longest so far starts nothing, and an equal gap is not longer", CHECK, () => {
  const context = setup();
  piece(context, 0, 10);
  piece(context, 500, 10);
  assert.equal(bursts(context.lines).length, 1);
  piece(context, 800, 10); // gap 0.3 s
  assert.equal(bursts(context.lines).length, 1, "a shorter stall writes no resume line");
  piece(context, 1300, 10); // gap 0.5 s, equal
  assert.equal(bursts(context.lines).length, 1, "an equal gap is not longer");
  piece(context, 1801, 10); // gap 0.501 s
  assert.equal(bursts(context.lines).length, 2);
});

test("the burst line says the gap, the longest gap before it, the counts, the ask, the queue and the dials", CHECK, () => {
  const context = setup();
  const { torrent } = context;
  torrent.addPeer("10.0.0.1:1", "tracker"); // dialling
  torrent.addPeer("10.0.0.2:2", "tracker"); // dialling
  torrent.holdDrain = true;
  for (const addr of ["10.0.0.3:3", "10.0.0.4:4", "10.0.0.5:5"]) torrent.addPeer(addr, "tracker"); // queued
  piece(context, 0, 22);
  piece(context, 200, 22);
  piece(context, 700, 22);
  piece(context, 600_700, 5, 1500);
  assert.equal(
    bursts(context.lines).at(-1),
    `dial-queue: [${HASH8}] resume: first piece after 600.0s without one, the longest gap of this torrent so far (0.5s before); ` +
    "connected 5 now, 22 at the last piece before the gap; first block of this piece asked 1.5s before; queue 3, dialling 2"
  );
});

test("the target is the connected count at the piece just before the gap, not at the burst piece or an earlier piece", CHECK, () => {
  const context = setup();
  piece(context, 0, 22);
  piece(context, 500, 22);
  piece(context, 700, 30); // a gap of 0.2 s: no burst, the count is still taken
  piece(context, 1700, 5);
  assert.match(bursts(context.lines).at(-1), /connected 5 now, 30 at the last piece before the gap;/);
  context.clock.set(5700);
  context.torrent._numConns = 30;
  context.torrent._drain();
  assert.match(reached(context.lines).at(-1), /connected count reached 30 after 4\.0s;/);
});

/** A burst opened by a piece at 10 s that asked its first block `askedAgoMs` before, ended by the count back at 17 s. */
function secondsUntilReached(askedAgoMs) {
  const context = setup();
  piece(context, 0, 10);
  piece(context, 10_000, 3, askedAgoMs);
  context.clock.set(17_000);
  context.torrent._numConns = 10;
  context.torrent._drain();
  return reached(context.lines).at(-1);
}

test("a burst starts when the first block of its piece was asked, if that is after the last verified piece", CHECK, () => {
  assert.match(secondsUntilReached(4000), /reached 10 after 11\.0s;/);
});

test("a first block asked longer ago than the gap is clamped to the time of the last verified piece", CHECK, () => {
  assert.match(secondsUntilReached(50_000), /reached 10 after 17\.0s;/);
});

test("a count already at the target writes the reached line at once, after 0.0s", CHECK, () => {
  const context = setup();
  piece(context, 0, 22);
  piece(context, 1000, 22);
  assert.equal(context.lines.length, 2);
  assert.match(context.lines[0], /resume: first piece after 1\.0s/);
  assert.equal(context.lines[1], `dial-queue: [${HASH8}] resume: connected count reached 22 after 0.0s; connected 22, queue 0, dialling 0`);
});

/** One peer dialling and two queued, so the reached line has a queue and dialling count that are not 0. */
function busy(context) {
  const { torrent } = context;
  torrent.addPeer("10.0.0.1:1", "tracker"); // dialling
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.2:2", "tracker");
  torrent.addPeer("10.0.0.3:3", "tracker");
}

test("the reached line comes from the _drain wrapper once the count is back, and only once", CHECK, () => {
  const context = setup();
  busy(context);
  piece(context, 0, 22);
  piece(context, 1000, 3);
  assert.equal(reached(context.lines).length, 0);
  context.torrent._numConns = 22;
  context.clock.set(12_000);
  context.torrent._drain();
  assert.deepEqual(reached(context.lines), [`dial-queue: [${HASH8}] resume: connected count reached 22 after 11.0s; connected 22, queue 2, dialling 1`]);
  context.clock.set(13_000);
  context.torrent._drain();
  assert.equal(reached(context.lines).length, 1);
});

test("the reached line comes from a dialled peer's connect when that connect brings the count to the target", CHECK, () => {
  const context = setup();
  const { torrent } = context;
  torrent.addPeer("10.0.0.1:1", "tracker"); // dialled, not connected
  torrent.addPeer("10.0.0.4:4", "tracker"); // dialled, stays dialling
  torrent.holdDrain = true;
  torrent.addPeer("10.0.0.2:2", "tracker"); // queued
  piece(context, 0, 22);
  piece(context, 1000, 21);
  assert.equal(reached(context.lines).length, 0);
  context.clock.set(12_000);
  torrent._peers.get("10.0.0.1:1").onConnect(); // _numConns becomes 22
  assert.deepEqual(reached(context.lines), [`dial-queue: [${HASH8}] resume: connected count reached 22 after 11.0s; connected 22, queue 1, dialling 1`]);
});

test("a burst that is replaced before it reached its target writes the never-reached line first, with the highest count seen", CHECK, () => {
  const context = setup();
  piece(context, 0, 22);
  piece(context, 1000, 5); // burst, target 22
  context.torrent._numConns = 9;
  context.torrent._drain();
  context.torrent._numConns = 7;
  context.torrent._drain();
  piece(context, 3000, 7); // a gap of 2.0 s: a new burst, target 5
  const [text] = never(context.lines);
  assert.match(text, new RegExp(`^dial-queue: \\[${HASH8}\\] resume: the previous burst never reached 22; highest connected count 9 in \\d+\\.\\ds$`));
  const order = context.lines.map((line) => (line.includes("never reached") ? "never" : line.includes("first piece after") ? "burst" : "other"));
  assert.deepEqual(order.slice(-3, -1), ["never", "burst"]);
});

test("the highest count of a replaced burst includes the count at its start", CHECK, () => {
  const context = setup();
  piece(context, 0, 22);
  piece(context, 1000, 6);
  piece(context, 3000, 6);
  assert.match(never(context.lines)[0], /never reached 22; highest connected count 6 in /);
});

test("a burst that reached its target writes no never-reached line when the next burst starts", CHECK, () => {
  const context = setup();
  piece(context, 0, 22);
  piece(context, 1000, 22); // reached at once
  piece(context, 3000, 22);
  assert.equal(bursts(context.lines).length, 2);
  assert.equal(reached(context.lines).length, 2);
  assert.equal(never(context.lines).length, 0);
});
