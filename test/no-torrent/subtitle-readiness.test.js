/**
 * @file The chosen subtitle as a term of playback readiness (torrent-tv/meta#8), and what a pending one waits for: its
 * finish or the fact that is not known (torrent-tv/meta#261). The work of a pending read comes from the real
 * `SubtitleOrchestrator`, which has measured the reads the check made (`support/subtitle-prerequisite.js`).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { subtitleTerm, withSubtitleReadiness } from "../../services/viewer/subtitle-readiness.js";
import { filmWithSubtitles, measuredSource } from "./support/subtitle-prerequisite.js";

const NOW = 1_800_000_000_000;
const ACTION = "torrent:abc:0:1";
const CHOSEN = { fileIndex: 0, trackIndex: 1 };
const PENDING = { ...CHOSEN, ready: false };

const ready = { version: 1, ready: true, delaySeconds: 0, reason: "ready", predictedStartAt: NOW };
const waiting = delaySeconds => ({ version: 1, ready: false, delaySeconds, reason: "minimum-safe-delay",
  predictedStartAt: delaySeconds === null ? null : NOW + delaySeconds * 1_000 });
const known = finishSeconds => ({ ...PENDING, finishSeconds, unknown: null });
const unknown = name => ({ ...PENDING, finishSeconds: null, unknown: name });
/** What an answer made at NOW states beside its start, which has its own checks. */
function besideStart(forecast, term) {
  const { predictedStartAt: _start, ...answer } = withSubtitleReadiness(forecast, term, NOW);
  return answer;
}

/** Two stretches of a track, each of four packets; every packet of the second is in a piece of 1,000 bytes of its own but the last two. */
const EARLIER = { from: 0, to: 8 };
const WANTED = { from: 100, to: 108 };
const PACKETS = [[1, 0, 9], [3, 10, 19], [5, 20, 29], [7, 30, 39],
  [101, 1_000, 1_099], [103, 2_000, 2_099], [105, 3_000, 3_099], [107, 3_100, 3_199]];

const arrival = (start, seconds) => ({ start, end: start + 1_000, availableAt: NOW + seconds * 1_000 });
/** The pieces of the wanted packets, the last of them here in 3 s. */
const COMING = [arrival(1_000, 1), arrival(2_000, 2), arrival(3_000, 3)];

/** A film whose clock moves only when the check says so. */
function film(t, tracks = { 1: PACKETS }) {
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  return filmWithSubtitles({ tracks, advance: ms => { now += ms; } });
}

/** A film in which the earlier stretch was read at 8 packets per second. */
async function measuredFilm(t, tracks) {
  const one = film(t, tracks);
  assert.equal((await one.readCues(1, { ...EARLIER, msPerPacket: 125 })).kind, "result");
  return one;
}

/** The term of the pending read of `stretch`, with the source's statistics. */
function termOf(one, source, { stretch = WANTED, trackIndex = 1, fileIndex = 0 } = {}) {
  const read = one.pendingRead(trackIndex, { ...stretch, fileIndex });
  return subtitleTerm({ fileIndex, trackIndex }, { ready: false, read, work: one.cueWorkOf(read, ACTION), source, now: NOW });
}

// ---------------------------------------------------------------------------------------------------------------
// The finish of a pending read, or what is not known of it
// ---------------------------------------------------------------------------------------------------------------

test("a pending subtitle finishes when its last piece has come and its packets are read at the measured rate", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), known(3.5));
});

test("bytes that are held have no arrival to wait for, up to the last byte of a packet", async t => {
  const one = await measuredFilm(t, { 1: [...PACKETS.slice(0, 4), [101, 1_000, 1_999]] });
  assert.deepEqual(termOf(one, measuredSource({ held: [[1_000, 2_000]], arrivals: COMING })), known(0.125), "every byte is held");
  assert.deepEqual(termOf(one, measuredSource({ held: [[1_000, 1_999]], arrivals: COMING })), known(1.125), "the last byte is missing");
});

test("a byte of the next piece makes the packet wait for that piece", async t => {
  const one = await measuredFilm(t, { 1: [...PACKETS.slice(0, 4), [101, 1_500, 2_000]] });
  assert.deepEqual(termOf(one, measuredSource({ held: [[1_000, 2_000]], arrivals: COMING })), known(2.125));
});

test("the first missing byte of a packet waits for its piece too", async t => {
  const one = await measuredFilm(t, { 1: [...PACKETS.slice(0, 4), [101, 1_000, 1_999]] });
  assert.deepEqual(termOf(one, measuredSource({ held: [[1_001, 2_000]], arrivals: COMING })), known(1.125));
});

test("the bytes are here when the latest of their pieces is, wherever the packets and the forecast name it", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: [arrival(1_000, 3), arrival(2_000, 1), arrival(3_000, 2)] })), known(3.5),
    "the piece of the first packet comes last");
  const crossing = await measuredFilm(t, { 1: [...PACKETS.slice(0, 4), [101, 1_500, 2_499]] });
  assert.deepEqual(termOf(crossing, measuredSource({ arrivals: [arrival(2_000, 1), arrival(1_000, 2)] })), known(2.125),
    "a packet in two pieces that are forecast in the order they are fetched");
});

test("packets already decoded are not read again: only the others count", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING }), { stretch: { from: 4, to: 102 } }), known(1.125),
    "two of the three packets of the stretch were decoded by the earlier read");
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING }), { stretch: EARLIER }), known(0), "all of them were");
});

test("a pending read of a stretch with no cue finishes at 0 and is not ready", async t => {
  assert.deepEqual(termOf(film(t), measuredSource(), { stretch: { from: 50, to: 58 } }), known(0));
});

test("a read with no packet left finishes at 0 whatever is known of the source", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, undefined, { stretch: EARLIER }), known(0), "no statistics of the file");
  assert.deepEqual(termOf(one, null, { stretch: EARLIER }), known(0), "an answer without a forecast");
});

test("packets of a track no read has measured have an unknown service", async t => {
  assert.deepEqual(termOf(film(t), measuredSource({ arrivals: COMING })), unknown("subtitle-cue-service-unmeasured"));
});

test("a read stopped by missing bytes measures nothing", async t => {
  const one = film(t);
  assert.equal((await one.readCues(1, { ...EARLIER, msPerPacket: 125, missingFrom: 30 })).kind, "needs-ranges");
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), unknown("subtitle-cue-service-unmeasured"));
});

test("a read during which the clock did not advance measures nothing", async t => {
  const one = film(t);
  assert.equal((await one.readCues(1, { ...EARLIER, msPerPacket: 0 })).kind, "result");
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), unknown("subtitle-cue-service-unmeasured"));
});

test("a read during which the clock did not advance leaves the measurement before it", async t => {
  const one = await measuredFilm(t, { 1: [...PACKETS, [201, 50, 59]] });
  assert.equal((await one.readCues(1, { from: 200, to: 208, msPerPacket: 0 })).kind, "result");
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), known(3.5));
});

test("the latest read that read a packet prices the next one", async t => {
  const one = await measuredFilm(t, { 1: [...PACKETS, [201, 50, 59], [203, 60, 69]] });
  await one.readCues(1, { from: 200, to: 208, msPerPacket: 250 });
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), known(4), "4 packets at 4 per second");
  await one.readCues(1, { from: 200, to: 208, msPerPacket: 1_000 });
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING })), known(4), "a read that found its packets decoded is no measurement");
});

test("without a forecast the arrival is what is not known, whether or not a read of the track was measured", async t => {
  assert.deepEqual(termOf(film(t), null), unknown("subtitle-arrival-not-read"), "no read was measured");
  assert.deepEqual(termOf(await measuredFilm(t), null), unknown("subtitle-arrival-not-read"), "a read was measured");
});

for (const [step, name] of [[null, "subtitle-read-not-started"], ["not-started", "subtitle-read-not-started"],
  ["tracks", "subtitle-tracks-pending"], ["media-info", "subtitle-media-info-pending"], ["packets", "subtitle-packets-pending"]]) {
  test(`a preparation ${step === null ? "without a read of the choice" : `at the step ${step}`} is stated as ${name}`, () => {
    const read = step && { operationId: "read", step, sourceKey: "torrent:abc", ...CHOSEN, packets: null };
    assert.deepEqual(subtitleTerm(CHOSEN, { ready: false, read, work: null, source: measuredSource({ arrivals: COMING }), now: NOW }),
      unknown(name));
  });
}

test("a cue read whose packets are not known is stated as pending packets", async t => {
  const one = await measuredFilm(t);
  const read = { ...one.pendingRead(1, WANTED), packets: null };
  assert.deepEqual(subtitleTerm(CHOSEN, { ready: false, read, work: one.cueWorkOf(read, ACTION), source: measuredSource({ arrivals: COMING }),
    now: NOW }), unknown("subtitle-packets-pending"));
});

for (const [what, last] of [["null", { availableAt: null }], ["past", { availableAt: NOW - 1 }], ["this moment", { availableAt: NOW }]]) {
  test(`a missing piece whose forecast arrival is ${what} has an unknown arrival, never 0`, async t => {
    const one = await measuredFilm(t);
    const arrivals = [COMING[0], COMING[1], { ...COMING[2], ...last }];
    assert.deepEqual(termOf(one, measuredSource({ arrivals })), unknown("subtitle-source-arrival-unknown"));
  });
}

test("a missing piece the download forecast does not name has an unknown arrival", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING.slice(0, 2) })), unknown("subtitle-source-arrival-unknown"));
});

test("missing bytes that no peer delivers are stated so; held bytes need no peer", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING, delivering: false })), unknown("subtitle-source-not-delivering"));
  assert.deepEqual(termOf(one, measuredSource({ held: [[0, 4_000]], delivering: false })), known(0.5));
});

test("peers whose delivery is not known do not make the source one that delivers nothing", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, measuredSource({ arrivals: COMING, delivering: null })), known(3.5));
});

test("a file without valid statistics is stated as an unavailable measurement", async t => {
  const one = await measuredFilm(t);
  assert.deepEqual(termOf(one, undefined), unknown("subtitle-source-measurement-unavailable"));
  assert.deepEqual(termOf(one, measuredSource({ valid: false })), unknown("subtitle-source-measurement-unavailable"));
});

test("of several missing facts the first in the order of the read is named", async t => {
  const one = film(t);
  assert.deepEqual(termOf(one, measuredSource({ valid: false })), unknown("subtitle-source-measurement-unavailable"));
  assert.deepEqual(termOf(one, measuredSource({ delivering: false })), unknown("subtitle-source-not-delivering"));
  assert.deepEqual(termOf(one, measuredSource()), unknown("subtitle-source-arrival-unknown"));
});

test("a subtitle that was read or refused is ready and states neither a finish nor an unknown fact", () => {
  assert.deepEqual(subtitleTerm(CHOSEN, { ready: true, read: null, work: null, source: null, now: NOW }), { ...CHOSEN, ready: true });
});

test("no chosen subtitle is the term null", () => {
  assert.equal(subtitleTerm(null, { ready: true, read: null, work: null, source: null, now: NOW }), null);
});

// ---------------------------------------------------------------------------------------------------------------
// What a measurement prices
// ---------------------------------------------------------------------------------------------------------------

test("the work of a pending read is its packets on the proxy's main thread, under the identity of its track", async t => {
  const one = await measuredFilm(t);
  const { record, ranges } = one.cueWorkOf(one.pendingRead(1, WANTED), ACTION);
  assert.equal(record.id, 'C3/["torrent:abc",0,1]');
  assert.deepEqual(record.remainingWork, { amount: 4, unit: "subtitle-packets" });
  assert.deepEqual([record.service.key, record.service.unit, record.service.rate], ["proxy-main-thread", "subtitle-packets", 8]);
  assert.deepEqual(ranges[0], { start: 1_000, end: 1_100 }, "the end is exclusive");
});

test("every range of a packet in several parts is needed", async t => {
  const one = await measuredFilm(t);
  const ranges = [[1_000, 1_099], [3_000, 3_099]];
  const read = { ...one.pendingRead(1, WANTED), packets: { count: 1, ranges,
    runs: () => [{ count: 1, address: 1_000, size: 100, at: () => ({ pts: 101, duration: 1, ranges }) }] } };
  assert.deepEqual(one.cueWorkOf(read, ACTION).ranges, [{ start: 1_000, end: 1_100 }, { start: 3_000, end: 3_100 }]);
});

test("a measured read does not price another track, nor the same track number of another file", async t => {
  const one = await measuredFilm(t, { 1: PACKETS, 2: PACKETS });
  const source = measuredSource({ arrivals: COMING });
  assert.deepEqual(termOf(one, source), known(3.5), "the track that was measured");
  assert.deepEqual(termOf(one, source, { trackIndex: 2 }), { ...unknown("subtitle-cue-service-unmeasured"), trackIndex: 2 });
  assert.deepEqual(termOf(one, source, { fileIndex: 1 }), { ...unknown("subtitle-cue-service-unmeasured"), fileIndex: 1 });
});

test("a forgotten source takes its measurement with it", async t => {
  const one = await measuredFilm(t);
  const source = measuredSource({ arrivals: COMING });
  assert.deepEqual(termOf(one, source), known(3.5));
  one.subtitles.forget("torrent:abc");
  assert.deepEqual(termOf(one, source), unknown("subtitle-cue-service-unmeasured"));
});

// ---------------------------------------------------------------------------------------------------------------
// The start waits for the later of the media and the subtitle
// ---------------------------------------------------------------------------------------------------------------

test("a chosen subtitle not yet read holds a forecast that is otherwise ready until it is read", () => {
  assert.deepEqual(besideStart(ready, known(5)),
    { version: 1, ready: false, delaySeconds: 5, reason: "subtitles-pending", subtitles: known(5) });
});

test("a read about to run holds a ready forecast at 0, never as ready", () => {
  assert.deepEqual(withSubtitleReadiness(ready, known(0), NOW),
    { ...ready, ready: false, delaySeconds: 0, reason: "subtitles-pending", subtitles: known(0) });
});

test("a ready forecast held by a subtitle of unknown finish states no delay", () => {
  const term = unknown("subtitle-cue-service-unmeasured");
  assert.deepEqual(besideStart(ready, term),
    { version: 1, ready: false, delaySeconds: null, reason: "subtitles-pending", subtitles: term });
});

test("cues later than the media are the delay and its reason", () => {
  assert.deepEqual(besideStart(waiting(2), known(5)),
    { version: 1, ready: false, delaySeconds: 5, reason: "subtitles-pending", subtitles: known(5) });
});

test("media later than the cues, or as late, keeps its delay and its reason", () => {
  assert.deepEqual(withSubtitleReadiness(waiting(5), known(2), NOW), { ...waiting(5), subtitles: known(2) });
  assert.deepEqual(withSubtitleReadiness(waiting(5), known(5), NOW), { ...waiting(5), subtitles: known(5) });
});

test("the picture's own delay and reason are kept beside cues of unknown finish", () => {
  const term = unknown("subtitle-cue-service-unmeasured");
  assert.deepEqual(besideStart(waiting(2), term),
    { version: 1, ready: false, delaySeconds: 2, reason: "minimum-safe-delay", subtitles: term });
});

test("a media delay that is not known stays unknown whatever the cues' finish", () => {
  const media = { ...waiting(null), reason: "link-rate-unavailable" };
  assert.deepEqual(withSubtitleReadiness(media, known(5), NOW), { ...media, subtitles: known(5) });
});

test("a chosen subtitle that has been read leaves the forecast as it was", () => {
  const term = { ...CHOSEN, ready: true };
  assert.deepEqual(withSubtitleReadiness(ready, term, NOW), { ...ready, subtitles: term });
  assert.deepEqual(withSubtitleReadiness(waiting(2), term, NOW), { ...waiting(2), subtitles: term });
});

test("no chosen subtitle is stated as null, so the page knows the proxy weighed it", () => {
  assert.deepEqual(withSubtitleReadiness(ready, null, NOW), { ...ready, subtitles: null });
});

// The answer is made a second after the media's delay was predicted, as one served from a kept result is.
const LATER = NOW + 1_000;

test("the stated start follows cues later than the media, from the moment the answer counts from", () => {
  assert.equal(withSubtitleReadiness(waiting(2), known(5), LATER).predictedStartAt, LATER + 5_000, "the media are not ready");
  assert.equal(withSubtitleReadiness(ready, known(5), LATER).predictedStartAt, LATER + 5_000, "the media are ready");
});

test("the stated start is not known while the finish of a pending subtitle is not", () => {
  const term = unknown("subtitle-cue-service-unmeasured");
  assert.equal(withSubtitleReadiness(waiting(2), term, NOW).predictedStartAt, null, "the media have a finite delay");
  assert.equal(withSubtitleReadiness(ready, term, NOW).predictedStartAt, null, "the media are ready");
});

test("the stated start is the media's own when no later cues are waited for", () => {
  for (const term of [known(0), known(2), known(5), { ...CHOSEN, ready: true }, null]) {
    assert.equal(withSubtitleReadiness(waiting(5), term, LATER).predictedStartAt, NOW + 5_000, JSON.stringify(term));
  }
});
