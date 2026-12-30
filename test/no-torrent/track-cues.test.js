/**
 * @file The one owner of a text track's lines (torrent-tv/meta#574, AC 4.1, OpenSpec change `cues-stores`,
 * `services/media/TrackCues.js`): a line that both reads find is one, it keeps its number while the source is here, and what is
 * handed over for a source forgotten meanwhile is dropped.
 *
 * Lines are plain values. No container, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { TextSubtitleTrack } from "../../services/media/tracks/TextSubtitleTrack.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { trackCuesOf } from "./support/cue-readers.js";

const SOURCE = "torrent:abcdef";
const FILE = { sourceKey: SOURCE, fileIndex: 1, name: "film.mkv" };
const TRACK = { trackNumber: 7, declaredIndex: 2, codecId: "S_TEXT/UTF8", language: "eng", languageSource: "language" };
const raw = (startSeconds, endSeconds, text) => ({ startSeconds, endSeconds, text });

/** The owner with a shorter way to say what each read holds, in the present reading of the source. */
async function readers() {
  const scene = await trackCuesOf();
  const { trackCues, handed } = scene;
  return {
    ...scene,
    walked: (lines, clusters = 1, { file = FILE, track = TRACK, reading = trackCues.readingOf(file.sourceKey) } = {}) =>
      trackCues.walked(reading, file, track, lines, clusters),
    packets: (lines, { file = FILE, track = TRACK, reading = trackCues.readingOf(file.sourceKey) } = {}) =>
      trackCues.packets(reading, file, track, lines),
    last: () => handed.at(-1)
  };
}

test("the lines of a read are handed on with their file, the track's number for the browser and the clusters read (AC 4.1)", async () => {
  const { handed, walked, packets } = await readers();
  walked([raw(1, 2, "one"), raw(3, 4, "two")], 5);
  const file = { sourceKey: SOURCE, fileIndex: 1 };
  assert.deepEqual(handed, [{ file, trackIndex: 2, clusters: 5, detectedLanguage: null, from: "walk", lines: [[1, 1, 2, "one"], [2, 3, 4, "two"]] }]);
  packets([raw(9, 10, "far")]);
  assert.deepEqual(handed[1], { file, trackIndex: 2, clusters: 5, detectedLanguage: null, from: "packets",
    lines: [[1, 1, 2, "one"], [2, 3, 4, "two"], [3, 9, 10, "far"]] });
});

for (const order of [["walked", "packets"], ["packets", "walked"]]) {
  for (const [what, ends] of [["both with its end", [2, 2]], ["the first without an end", [null, 2]], ["the second without an end", [2, null]]]) {
    test(`a line found by both reads, ${order.join(" before ")}, ${what}, is one line with one number and the stated end (AC 4.1)`, async () => {
      const scene = await readers();
      order.forEach((read, at) => { scene[read]([raw(1, ends[at], "one"), raw(50, 51, `of ${read}`)]); });
      assert.deepEqual(scene.last().lines, [[1, 1, 2, "one"], [2, 50, 51, `of ${order[0]}`], [3, 50, 51, `of ${order[1]}`]]);
    });
  }
}

test("a line that one read holds twice is one line with the stated end, whichever comes first (AC 4.1)", async () => {
  for (const ends of [[null, 2], [2, null]]) {
    const { walked, last } = await readers();
    walked([raw(1, ends[0], "one"), raw(1, ends[1], "one"), raw(50, 51, "far")]);
    assert.deepEqual(last().lines, [[1, 1, 2, "one"], [2, 50, 51, "far"]], `ends ${ends}`);
  }
});

test("a start is the same up to a whole millisecond, and one of another millisecond is another line (AC 4.1)", async () => {
  const { walked, packets, last } = await readers();
  walked([raw(1.0004, 2, "one")]);
  packets([raw(1, 2, "one")]);
  assert.equal(last().lines.length, 1);
  packets([raw(1.001, 2, "one")]);
  assert.equal(last().lines.length, 2);
});

test("two texts of one time are two lines, and one text of two times too (AC 4.1)", async () => {
  const { walked, last } = await readers();
  walked([raw(1, 2, "one"), raw(1, 2, "two"), raw(5, 6, "one")]);
  assert.deepEqual(last().lines.map(([n, start, , text]) => [n, start, text]), [[1, 1, "one"], [2, 1, "two"], [3, 5, "one"]]);
});

test("lines that differ in their markup only are two, as the file has two (AC 4.1)", async () => {
  const { walked, last } = await readers();
  walked([raw(1, 2, "{\\i1}one"), raw(1, 2, "one")], 1, { track: { ...TRACK, codecId: "S_TEXT/ASS" } });
  assert.deepEqual(last().lines.map(([n, , , text]) => [n, text]), [[1, "one"], [2, "one"]]);
});

test("a line without an end is shown until the next one of either read, and a line that ends later keeps its number (AC 4.1)", async () => {
  const { walked, packets, last } = await readers();
  walked([raw(1, null, "open")]);
  const [[, , alone]] = last().lines;
  assert.ok(alone > 1);
  packets([raw(3, 4, "next")]);
  assert.deepEqual(last().lines, [[1, 1, 3, "open"], [2, 3, 4, "next"]]);
  walked([raw(1, null, "open"), raw(2, 2.5, "between")]);
  assert.deepEqual(last().lines, [[1, 1, 2, "open"], [2, 3, 4, "next"], [3, 2, 2.5, "between"]]);
});

test("a line taken back is not handed on, and has its number again when it is found again (AC 4.1)", async () => {
  const { walked, last } = await readers();
  const [one, two, three] = [raw(1, 2, "one"), raw(3, 4, "two"), raw(5, 6, "three")];
  walked([one, two]);
  walked([one]);
  assert.deepEqual(last().lines, [[1, 1, 2, "one"]]);
  walked([one, three]);
  assert.deepEqual(last().lines, [[1, 1, 2, "one"], [3, 5, 6, "three"]], "the number of a line taken back is not given to another");
  walked([one, two, three]);
  assert.deepEqual(last().lines, [[1, 1, 2, "one"], [2, 3, 4, "two"], [3, 5, 6, "three"]]);
});

test("a line the walk takes back stays while the packet read holds it (AC 4.1)", async () => {
  const { walked, packets, handed, last } = await readers();
  walked([raw(1, 2, "one"), raw(3, 4, "two")]);
  packets([raw(1, 2, "one")]);
  walked([]);
  assert.deepEqual(last().lines, [[1, 1, 2, "one"]]);
  assert.equal(handed.length, 2, "the packet read brought nothing new");
});

test("a read that changed nothing hands nothing on, and one that read a cluster more does (AC 4.1)", async () => {
  const { walked, handed } = await readers();
  walked([raw(1, 2, "one")], 1);
  walked([raw(1, 2, "one")], 1);
  assert.equal(handed.length, 1);
  walked([raw(1, 2, "one")], 2);
  assert.deepEqual(handed.slice(1).map(({ clusters, lines }) => [clusters, lines.length]), [[2, 1]]);
});

test("a line of markup alone is no line, and the markup of the others goes (AC 4.1)", async () => {
  const { walked, last } = await readers();
  walked([raw(1, 2, "{\\an8}"), raw(3, 4, "{\\i1}Шёпот{\\i0}")], 1, { track: { ...TRACK, codecId: "S_TEXT/ASS" } });
  assert.deepEqual(last().lines.map(([, start, , text]) => [start, text]), [[3, "Шёпот"]]);
});

test("tracks of a file, files of a source and sources have lines and numbers of their own (AC 4.1)", async () => {
  const { walked, handed } = await readers();
  const others = [{ track: { ...TRACK, trackNumber: 8, declaredIndex: 3 } }, { file: { ...FILE, fileIndex: 2 } }, { file: { ...FILE, sourceKey: `${SOURCE}0` } }];
  walked([raw(1, 2, "one"), raw(3, 4, "two")]);
  for (const other of others) walked([raw(3, 4, "two")], 1, other);
  assert.deepEqual(handed.slice(1).map(({ file, trackIndex, lines }) => [file.sourceKey, file.fileIndex, trackIndex, lines]),
    [[SOURCE, 1, 3, [[1, 3, 4, "two"]]], [SOURCE, 2, 2, [[1, 3, 4, "two"]]], [`${SOURCE}0`, 1, 2, [[1, 3, 4, "two"]]]]);
});

// The language.

const ENGLISH = "She walked along the river and thought about everything that had happened since the morning they left the old house. " +
  "Nobody would believe her, and there was no one else who could tell the story of that night.";
const FRENCH = "Elle marchait le long de la rivière et pensait à tout ce qui était arrivé depuis le matin où ils avaient quitté la vieille maison. " +
  "Personne ne la croirait, et il n'y avait personne d'autre pour raconter cette nuit.";

test("the language is that of the text of all lines of both reads, and none while there is too little (AC 4.1)", async () => {
  const { walked, packets, last } = await readers();
  const half = ENGLISH.indexOf(" ", 90);
  walked([raw(1, 2, ENGLISH.slice(0, half))]);
  assert.equal(last().detectedLanguage, null);
  packets([raw(3, 4, ENGLISH.slice(half + 1))]);
  assert.deepEqual(last().detectedLanguage, { code: "en", name: "English" });
});

test("the language is read again from the lines that are held now (AC 4.1)", async () => {
  const { walked, last } = await readers();
  walked([raw(1, 2, ENGLISH)]);
  assert.deepEqual(last().detectedLanguage, { code: "en", name: "English" });
  walked([raw(3, 4, FRENCH)]);
  assert.deepEqual(last().detectedLanguage, { code: "fr", name: "French" });
  walked([raw(5, 6, "Oui.")]);
  assert.equal(last().detectedLanguage, null);
});

test("a text that contradicts the language a file states by default is said once, and one stated by the file is not (AC 4.1)", async () => {
  const { walked, lines } = await readers();
  walked([raw(1, 2, FRENCH)]);
  walked([raw(1, 2, ENGLISH)], 1, { track: { ...TRACK, declaredIndex: 3, trackNumber: 8, languageSource: "default" } });
  assert.deepEqual(lines, []);
  const byDefault = { track: { ...TRACK, declaredIndex: 4, trackNumber: 9, languageSource: "default" } };
  walked([raw(1, 2, FRENCH)], 1, byDefault);
  walked([raw(1, 2, FRENCH), raw(3, 4, FRENCH)], 2, byDefault);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /track 9\b.*\beng\b.*\bfr$/);
});

// A source forgotten during a pass.

for (const [read, from] of [["walked", "walk"], ["packets", "packets"]]) {
  for (const isBack of [false, true]) {
    test(`${read}: what is handed over for a source forgotten since the pass began${isBack ? " and added again" : ""} is dropped, with one line (AC 4.1)`, async () => {
      const { trackCues, handed, lines } = await readers();
      const passBegan = trackCues.readingOf(SOURCE);
      trackCues.forget(SOURCE);
      const present = isBack ? trackCues.readingOf(SOURCE) : null;
      trackCues[read](passBegan, FILE, TRACK, [raw(1, 2, "late")], 1);
      assert.deepEqual(handed, []);
      assert.deepEqual(lines, [`[material] dropped file=${SOURCE.slice(0, 8)}:1 track=2 from=${from} reason=source-forgotten`]);
      trackCues[read](present ?? trackCues.readingOf(SOURCE), FILE, TRACK, [raw(5, 6, "anew")], 1);
      assert.deepEqual(handed.map((one) => one.lines), [[[1, 5, 6, "anew"]]], "nothing of the late lines is kept");
    });
  }
}

test("a source read again after it was forgotten begins with the first number, and another source goes on (AC 4.1)", async () => {
  const { trackCues, walked, last } = await readers();
  const near = { file: { ...FILE, sourceKey: `${SOURCE}:1` } };
  const reading = trackCues.readingOf(SOURCE);
  assert.equal(trackCues.readingOf(SOURCE), reading, "one reading while the source is here");
  walked([raw(1, 2, "one"), raw(3, 4, "two")]);
  walked([raw(1, 2, "one")], 1, near);
  trackCues.forget(SOURCE);
  assert.notEqual(trackCues.readingOf(SOURCE), reading);
  walked([raw(3, 4, "two")]);
  assert.deepEqual(last().lines, [[1, 3, 4, "two"]]);
  walked([raw(1, 2, "one"), raw(9, 10, "more")], 1, near);
  assert.deepEqual(last().lines, [[1, 1, 2, "one"], [2, 9, 10, "more"]]);
});

// The work.

test("lines of both reads in any order are those of a plain merge (AC 4.1)", async () => {
  let value = 1;
  const below = (limit) => { value = (value * 48271) % 2147483647; return value % limit; };
  for (let run = 0; run < 200; run += 1) {
    const scene = await readers();
    // Few distinct times, so that lines share a start; some have no stated end, some no text.
    const film = Array.from({ length: 1 + below(20) }, (_, at) => ({ start: below(15), end: below(3) === 0 ? 20 : null, text: below(8) === 0 ? "  " : `line ${at}` }));
    const held = { walked: [], packets: [] };
    for (let step = 0; step < 6; step += 1) {
      const read = below(2) ? "walked" : "packets";
      held[read] = film.filter(() => below(2) === 0).map(({ start, end, text }) => raw(start, below(2) ? end : null, text));
      scene[read]([...held[read]].sort((one, other) => one.startSeconds - other.startSeconds));
      const merged = new Map();
      for (const line of [...held.walked, ...held.packets]) {
        const old = merged.get(line.text === "  " ? `${line.startSeconds}` : line.text);
        merged.set(line.text === "  " ? `${line.startSeconds}` : line.text, { ...line, endSeconds: old?.endSeconds ?? line.endSeconds });
      }
      const starts = [...merged.values()].map(({ startSeconds }) => startSeconds).sort((one, other) => one - other);
      const shown = new Map((scene.last()?.lines ?? []).map(([, start, end, text]) => [text, [start, end]]));
      const expected = [...merged.values()].filter(({ text }) => text.trim());
      assert.deepEqual([...shown.keys()].sort(), expected.map(({ text }) => text).sort(), `run ${run}`);
      for (const { startSeconds, endSeconds, text } of expected) {
        const [start, end] = shown.get(text);
        assert.equal(start, startSeconds);
        // Without a stated end a line is shown until the next one in the list, which may begin with it.
        if (endSeconds !== null) assert.equal(end, endSeconds, `run ${run}: ${text}`);
        else assert.ok(starts.includes(end) || end > starts.at(-1), `run ${run}: ${text} ends at ${end}`);
      }
      const numbers = (scene.last()?.lines ?? []).map(([n]) => n);
      assert.deepEqual(numbers, [...new Set(numbers)].sort((one, other) => one - other), "in the order of their numbers");
    }
  }
});

test("a pass over sixteen times as many lines takes less than 64 times as long, though each line gets its end (AC 4.1)", async () => {
  await assertGrowsInProportion(1000, async (size) => {
    const open = Array.from({ length: size }, (_, at) => raw(at * 2, null, `line ${at}`));
    const between = Array.from({ length: size }, (_, at) => raw(at * 2 + 1, null, `between ${at}`));
    return async () => {
      const { walked, packets, last } = await readers();
      walked(open);
      return () => {
        packets(between);
        assert.equal(last().lines.length, 2 * size);
      };
    };
  });
});

test("the ends are found once for a pass, over the lines in order of time (AC 4.1)", async (t) => {
  const { walked, packets } = await readers();
  walked([raw(5, null, "b")]);
  const finalize = t.mock.method(TextSubtitleTrack, "finalizeCues");
  packets([raw(1, null, "a"), raw(9, null, "c")]);
  assert.deepEqual(finalize.mock.calls.map(({ arguments: [cues] }) => cues.map(({ text }) => text)), [["a", "b", "c"]]);
});
