/**
 * @file What the walk and the packet read find in a file reaches the page whole (torrent-tv/meta#574, AC 4.1, OpenSpec change
 * `cues-stores`): the lines of both, each once, the clusters read and the language that the text reads as.
 *
 * Real files in memory, a Matroska one and an MP4, both real readers, the real owner of the lines, the real stores and replicas
 * (`support/cue-readers.js`, `support/material-scene.js`). No socket, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { forgetSubtitles } from "../../services/media/SubtitleCues.js";
import { logger } from "../../utils/logger.js";
import { buildMatroska, clusterData, cueBlock, element, ID, trackEntry } from "./helpers/matroska-file.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { cueReaders } from "./support/cue-readers.js";
import { materialScene } from "./support/material-scene.js";
import { recordsOf } from "./support/viewer-page.js";

const BOUND = 30_000;
const FILE = { sourceKey: "torrent:abc", fileIndex: 0 };
const TEXTS = [
  "Elle marchait le long de la rivière et pensait à tout ce qui était arrivé.",
  "Personne ne la croirait, et il n'y avait personne d'autre pour raconter cette nuit.",
  "Ils avaient quitté la vieille maison ce matin, sans dire un mot à leurs voisins."
];
/** The number of the text track in both files; track 1 is the picture. */
const TEXT_TRACK = 3;
/**
 * Three clusters ten seconds apart, each with a line of the ASS track.
 *
 * @param {{ language?: string, stated?: Buffer[], relativeTicks?: number, beside?: number[],
 *   besideStated?: Buffer[] }} [options] - `stated`: more
 *   elements of the text track's entry. `relativeTicks`: where each line begins in its cluster. `beside`: the numbers of more
 *   text tracks, which have the same lines. `besideStated`: more elements of the entry of each of them.
 */
function film({ language = "und", stated = [], relativeTicks = 500, beside = [], besideStated = [] } = {}) {
  // An entry begins with one byte of its id and four of its size.
  const textEntry = (number, more) => element(ID.TRACK_ENTRY,
    Buffer.concat([trackEntry({ number, type: 17, codecId: "S_TEXT/ASS", language }).subarray(5), ...more]));
  return buildMatroska({
    tracks: [trackEntry({ number: 1, type: 1, codecId: "V_MPEG4/ISO/AVC" }), textEntry(TEXT_TRACK, stated),
      ...beside.map((number) => textEntry(number, besideStated))],
    cues: [1, TEXT_TRACK],
    clusters: TEXTS.map((text, place) => ({ ticks: place * 10_000, data: clusterData({ ticks: place * 10_000,
      blocks: [TEXT_TRACK, ...beside].map((track) => cueBlock({ track, relativeTicks, durationTicks: 1_000,
        text: `${place},0,Default,,0000,0000,0000,,{\\i1}${text}{\\i0}` })) }) }))
  }).file;
}
const lineAt = (place) => ({ start: place * 10 + 0.5, end: place * 10 + 1.5, text: TEXTS[place] });

/** A page in the file, and both readers of it, whose lines go to the stores as the server hands them on. */
async function sceneOf(t, file = film()) {
  forgetSubtitles(FILE.sourceKey);
  t.after(() => forgetSubtitles(FILE.sourceKey));
  const stores = await materialScene(t);
  const page = stores.page(FILE);
  page.connect();
  const containers = new ContainerOrchestrator();
  const params = { ...FILE, label: "film.mkv", fileSize: file.length, readRange: async (from, to) => file.subarray(from, to + 1) };
  await containers.containerFor(params);
  const during = { held: () => {} };
  const readers = await cueReaders(containers, {
    torrents: { knownTorrent: () => ({ files: [{ name: "film.mkv", length: file.length }] }), heldRangesOf: () => [[0, file.length - 1]],
      readHeldOf: async (_torrent, _index, from, to) => { during.held(); return Buffer.from(file.subarray(from, to + 1)); } },
    onChanged: (...change) => stores.materials.cues(...change)
  });
  return {
    ...stores, ...readers, page, during,
    walks: async () => { await readers.walk.pushFreshCues(FILE.sourceKey, 0); await stores.quiet(); },
    async seeks(from, to) {
      const result = await readers.subtitles.inspectPackets({ ...params, subtitleTrackIndex: 0, packetInterval: { from, to, trackIds: [TEXT_TRACK] } });
      assert.equal(result.kind, "result", JSON.stringify(result));
      await stores.quiet();
    },
    shown: () => [...recordsOf(page.material.track(0), "cues", "cue").values()].sort((one, other) => one.start - other.start)
  };
}

test("the lines of a track without a language are on the page with the clusters read and the language of the text (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  await scene.walks();
  assert.deepEqual(scene.shown(), [lineAt(0), lineAt(1), lineAt(2)]);
  assert.deepEqual({ ...scene.page.material.track(0).getValue("track") }, { clusters: 3, cut: false, detectedLanguage: { code: "fr", name: "French" } });
});

for (const order of [["seeks", "walks"], ["walks", "seeks"]]) {
  test(`${order.join(" before ")}: a line of the file that both reads find is on the page once (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const scene = await sceneOf(t);
    for (const read of order) await (read === "seeks" ? scene.seeks(10, 20) : scene.walks());
    assert.deepEqual(scene.shown(), [lineAt(0), lineAt(1), lineAt(2)]);
    assert.equal(scene.storeOf(FILE, 0).getRowCount("cues"), 3, "nor was one taken back");
  });
}

// The time of a line (review of 2026-12-30): both reads take it from one clock, the packet index's.

/** Both reads of a whole file, in both orders: the lines on the page, each once. */
function showsOnce(what, fileOf, expected, options) {
  for (const order of [["seeks", "walks"], ["walks", "seeks"]]) {
    test(`${what}, ${order.join(" before ")}: each line is on the page once, at the time it is shown (AC 4.1)`, { timeout: BOUND, ...options }, async (t) => {
      const scene = await sceneOf(t, fileOf());
      const millisecond = (seconds) => Math.round(seconds * 1000) / 1000;
      for (const read of order) {
        await (read === "seeks" ? scene.seeks(0, 30) : scene.walks());
        assert.deepEqual(scene.shown().map(({ start, end, text }) => [millisecond(start), millisecond(end), text]), expected, `after it ${read}`);
      }
      assert.equal(scene.storeOf(FILE, 0).getRowCount("cues"), expected.length, "nor was one taken back");
    });
  }
}

const WORDS = ["One", "Two", "Three"];
/** A `tx3g` sample: the length of its text in two bytes, then the text. */
const textSample = (text) => Buffer.concat([Buffer.from([0, text.length]), Buffer.from(text)]);
/**
 * An MP4 whose text track has three lines of two seconds, one after another. The movie has 600 ticks a second and the text
 * track 1000, so that a time in the wrong ones is another time.
 */
const movie = (text = {}) => movieFile({ movieTimescale: 600, movieDuration: 6_000, tracks: [
  { id: 1, kind: "video", timescale: 1000, durations: [[10, 1000]], sync: [1] },
  { id: TEXT_TRACK, kind: "text", timescale: 1000, durations: [[3, 2000]], samples: WORDS.map(textSample), ...text }
] });

for (const [what, text, times, options] of [
  ["an MP4 text track without an edit list", {}, [[0, 2], [2, 4], [4, 6]]],
  ["an MP4 text track with an empty edit of 500 ms", { edits: [[300, -1], [3600, 0]] }, [[0.5, 2.5], [2.5, 4.5], [4.5, 6.5]]],
  ["an MP4 text track that begins at 500 ms of its media", { edits: [[3300, 500]] }, [[0, 1.5], [1.5, 3.5], [3.5, 5.5]]],
  ["an MP4 text track with an empty edit of 500 ms that begins at 1500 ms of its media", { edits: [[300, -1], [2700, 1500]] },
    [[0, 1], [1, 3], [3, 5]]],
  ["the same edit list in 64 bits", { edits: [[300, -1], [2700, 1500]], editsVersion: 1 }, [[0, 1], [1, 3], [3, 5]]],
  ["an MP4 text track whose first line ends where its media begins", { edits: [[2400, 2000]] }, [null, [0, 2], [2, 4]]],
  ["an MP4 text track with composition offsets of 250 ms", { offsets: { version: 0, runs: [[3, 250]] } },
    [[0.25, 2.25], [2.25, 4.25], [4.25, 6.25]]]
]) showsOnce(what, () => movie(text), times.flatMap((time, place) => (time ? [[...time, WORDS[place]]] : [])), options);

const double = (value) => { const bytes = Buffer.alloc(8); bytes.writeDoubleBE(value); return bytes; };
const TRACK_TIMESTAMP_SCALE = 0x23314f, CODEC_DELAY = 0x56aa;
for (const [what, stated, first, options] of [
  ["a Matroska text track", {}, [0.5, 1.5]],
  ["a Matroska text track whose block times count double", { stated: [element(TRACK_TIMESTAMP_SCALE, double(2))] }, [1, 2]],
  // 250 000 000 ns.
  ["a Matroska text track with a codec delay of 250 ms", { stated: [element(CODEC_DELAY, Buffer.from("0ee6b280", "hex"))] }, [0.25, 1.25]]
]) showsOnce(what, () => film(stated), TEXTS.map((text, place) => [...first.map((time) => place * 10 + time), text]), options);

showsOnce("a Matroska line whose block time is 40 ms before its cluster", () => film({ relativeTicks: -40 }),
  TEXTS.map((text, place) => [Math.max(0, place * 10 - 0.04), place * 10 + 0.96, text]));

// `TrackTimestampScale` (`cues-stores`): one that is no finite number above 0 is taken as 1, the format's default, and the
// log says so once for the track. `first`: the start and end of the line of the first cluster; `said`: the lines in the log.
for (const [what, scale, first, said, options] of [
  ["not a number", Number.NaN, [0.5, 1.5], 1],
  ["infinite", Number.POSITIVE_INFINITY, [0.5, 1.5], 1],
  ["0", 0, [0.5, 1.5], 1],
  ["negative", -2, [0.5, 1.5], 1],
  ["a half", 0.5, [0.25, 1.25], 0]
]) {
  const expected = TEXTS.map((text, place) => [...first.map((time) => place * 10 + time), text]);
  for (const order of [["seeks", "walks"], ["walks", "seeks"]]) {
    const title = `a Matroska text track whose TrackTimestampScale is ${what}, ${order.join(" before ")}: `
      + `each line is on the page once, at its time, and the log says ${said ? "so once" : "nothing of it"} (AC 4.1)`;
    test(title, { timeout: BOUND, ...options }, async (t) => {
      const log = [];
      for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { log.push(String(line)); });
      const scene = await sceneOf(t, film({ stated: [element(TRACK_TIMESTAMP_SCALE, double(scale))] }));
      const millisecond = (seconds) => Math.round(seconds * 1000) / 1000;
      for (const read of order) {
        await (read === "seeks" ? scene.seeks(0, 30) : scene.walks());
        assert.deepEqual(scene.shown().map(({ start, end, text }) => [millisecond(start), millisecond(end), text]), expected, `after it ${read}`);
        const about = log.filter((line) => line.includes("TrackTimestampScale"));
        assert.equal(about.length, said, `lines of the log after it ${read}: ${about.join(" | ")}`);
        for (const line of about) assert.match(line, new RegExp(`\\btrack ${TEXT_TRACK}\\b`));
      }
      assert.equal(scene.storeOf(FILE, 0).getRowCount("cues"), expected.length, "nor was one taken back");
    });
  }
}

test("two Matroska text tracks whose TrackTimestampScale is taken as 1: the log says so once for each (AC 4.1)", { timeout: BOUND }, async (t) => {
  const log = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { log.push(String(line)); });
  const stated = [element(TRACK_TIMESTAMP_SCALE, double(0))];
  const scene = await sceneOf(t, film({ stated, beside: [4], besideStated: stated }));
  await scene.walks();
  await scene.seeks(0, 30);
  const about = log.filter((line) => line.includes("TrackTimestampScale"));
  assert.deepEqual(about.map((line) => Number(/\btrack (\d+)\b/.exec(line)?.[1])).sort(), [TEXT_TRACK, 4], about.join(" | "));
});

test("the lines of each Matroska text track have the times of their own track (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t, film({ stated: [element(TRACK_TIMESTAMP_SCALE, double(2))], beside: [4] }));
  await scene.walks();
  const starts = [0, 1].map((track) => [...recordsOf(scene.page.material.track(track), "cues", "cue").values()].map(({ start }) => start));
  assert.deepEqual(starts, [[1, 11, 21], [0.5, 10.5, 20.5]]);
});

for (const [what, text, reason] of [
  ["an edit list of two parts of its media", { edits: [[1200, 0], [1200, 0]] }, /repeated edits/],
  ["composition offsets of a version that there is not", { offsets: { version: 2, runs: [[3, 250]] } }, /composition table version/],
  ["composition offsets for more samples than it has", { offsets: { version: 0, runs: [[4, 250]] } }, /composition count exceeds/],
  ["composition offsets for fewer samples than it has", { offsets: { version: 0, runs: [[2, 250]] } }, /composition count differs/],
  ["composition offsets that its table has no room for", { offsets: { version: 0, runs: [[3, 250]] }, truncateOffsets: true }, /table is truncated/]
]) {
  test(`an MP4 text track with ${what} has no packet index, and its walk has the lines at the times of its media (AC 4.1)`, { timeout: BOUND }, async (t) => {
    // An edit list beside refused offsets counts for nothing either.
    const file = movie({ ...(text.offsets && { edits: [[3300, 500]] }), ...text });
    const container = new Mp4Container({ fileSize: file.length, readRange: async (from, to) => file.subarray(from, to + 1) });
    await assert.rejects(container.readPacketIndex(), reason);
    const scene = await sceneOf(t, file);
    await scene.walks();
    assert.deepEqual(scene.shown().map(({ start, end, text: words }) => [start, end, words]), [[0, 2, "One"], [2, 4, "Two"], [4, 6, "Three"]]);
  });
}

test("an MP4 text track whose edit list the packet index refuses is still declared (AC 4.1)", { timeout: BOUND }, async () => {
  const file = movie({ edits: [[1200, 0], [1200, 0]] });
  const container = new Mp4Container({ fileSize: file.length, readRange: async (from, to) => file.subarray(from, to + 1) });
  assert.deepEqual((await container.readTracks()).map(({ type, trackNumber }) => [type, trackNumber]), [["video", 1], ["subtitle", TEXT_TRACK]]);
});

test("the packet read of a seek shows its line before the walk has read a cluster (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  await scene.seeks(10, 20);
  assert.ok(scene.shown().some(({ text }) => text === TEXTS[1]));
  assert.equal(scene.page.material.track(0).getValue("track").clusters, 0);
});

test("a source forgotten while a walk of its file runs: its lines make no store, and nothing is named (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = await sceneOf(t);
  let forgets = 0;
  scene.during.held = () => {
    if (forgets++) return;
    scene.forget(FILE.sourceKey);
    scene.materials.forget(FILE.sourceKey);
  };
  await scene.walks();
  assert.ok(forgets > 0);
  assert.deepEqual([scene.materials.namesOf(FILE), scene.page.material.names, scene.writers.size], [{ tracks: {} }, { tracks: {} }, 0]);
  assert.deepEqual(scene.handed, []);
});
