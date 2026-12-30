/**
 * @file What a file states about the WORK it carries — read by each container
 * from its own format, and only from bytes a reading may fetch (meta#139).
 *
 * The files are built byte by byte, from the fields the probe of #136 found in
 * real releases: a LostFilm MP4 states its episode through the iTunes item list
 * (`©nam` the episode, `tvsh` the series, `tvsn`/`tves` the numbers), a
 * Matroska file through `Tags`, `Info/Title`, chapters and attachments, an AVI
 * through `LIST INFO`.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { AviContainer } from "../../services/media/container/AviContainer.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { isUnavailable } from "../../services/media/container/unavailable.js";
import { externalIdsOf, isNumberingOnly } from "../../services/media/container/work-tags.js";
import { chapterTitlesOf, trackRatesFromTags, workFromTags } from "../../services/media/container/matroska-work-tags.js";
import { describeWorkTags, edgesOf } from "../../services/media/ContainerOrchestrator.js";
import { handleApiSourceContainerMetadataGet } from "../../routes/api/sources/container-metadata/get.js";
import { handleApiSourceCoverGet } from "../../routes/api/sources/cover/get.js";
import { pastTheArgumentLimit } from "./helpers/argument-limit.js";
import { assertLinear as assertReadLinear, bytesRead, seeded } from "./helpers/matroska-growth.js";
import { box } from "./helpers/mp4-file.js";
import { element, elementStating, idBytes, invalidIntegers, readerOver as recordingReader } from "./helpers/matroska-file.js";
import { assertLinear, forGeneratedTexts, GROWTH } from "./helpers/linear-text.js";
import { checkedReply } from "./helpers/problem-answers.js";

/** The first bytes of a JPEG, which is what the cover's bytes are checked against. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7), Buffer.from([0xff, 0xd9])]);

const everything = () => true;

/** @param {Buffer} bytes @param {(start: number, end: number) => boolean} [held] */
function readerOver(bytes, held = () => true) {
  return async (start, end) => (held(start, end) ? bytes.subarray(start, Math.min(end + 1, bytes.length)) : Buffer.alloc(0));
}

const utf8 = (value) => Buffer.from(value, "utf8");
const uint = (value, bytes = 1) => {
  const out = Buffer.alloc(bytes);
  out.writeUIntBE(value, 0, bytes);
  return out;
};

const simpleTag = (name, value) => element(0x67c8, Buffer.concat([element(0x45a3, utf8(name)), element(0x4487, utf8(value))]));
const tag = (level, simple, targets = []) => element(0x7373, Buffer.concat([element(0x63c0, Buffer.concat([element(0x68ca, uint(level)), ...targets])), ...simple]));
const chapter = (title) => element(0xb6, element(0x80, element(0x85, utf8(title))));
const attached = (name, type, data) => element(0x61a7, Buffer.concat([element(0x466e, utf8(name)), element(0x4660, utf8(type)), element(0x465c, data)]));

/**
 * A Matroska file whose top-level elements are given in order, with a SeekHead
 * naming every one, so they are found wherever they lie.
 *
 * @param {Array<{ id: number, element: Buffer }>} elements
 */
function matroska(elements) {
  const seekHeadFor = (positions) => element(0x114d9b74, Buffer.concat(elements.map(({ id }, index) =>
    element(0x4dbb, Buffer.concat([element(0x53ab, Buffer.from(id.toString(16), "hex")), element(0x53ac, uint(positions[index], 4))])))));
  const length = seekHeadFor(elements.map(() => 0)).length;
  const positions = [];
  let at = length;
  for (const { element } of elements) {
    positions.push(at);
    at += element.length;
  }
  const segment = Buffer.concat([seekHeadFor(positions), ...elements.map(({ element }) => element)]);
  return Buffer.concat([element(0x1a45dfa3, Buffer.alloc(4)), element(0x18538067, segment)]);
}

const info = (title) => ({ id: 0x1549a966, element: element(0x1549a966, Buffer.concat([element(0x2ad7b1, uint(1_000_000, 3)), element(0x7ba9, utf8(title))])) });
const cluster = { id: 0x1f43b675, element: element(0x1f43b675, element(0xe7, uint(0))) };

test("a Matroska episode states its series, season, episode and title by level", async () => {
  const tags = element(0x1254c367, Buffer.concat([
    tag(70, [simpleTag("TITLE", "Светлячок"), simpleTag("DATE_RELEASED", "2002"), simpleTag("TMDB", "tv/1437"), simpleTag("IMDB", "tt0303461")]),
    tag(60, [simpleTag("PART_NUMBER", "1")]),
    tag(50, [simpleTag("TITLE", "Серенити"), simpleTag("PART_NUMBER", "1"), simpleTag("DATE_RELEASED", "2002-09-20"), simpleTag("GENRE", "Drama")]),
    // mkvmerge's statistics: they name one track, so they say nothing about the work.
    tag(50, [simpleTag("TITLE", "track statistics")], [element(0x63c5, uint(42, 2))])
  ]));
  const chapters = element(0x1043a770, element(0x45b9, Buffer.concat([chapter("Chapter 01"), chapter("Пролог"), chapter("02")])));
  const attachments = element(0x1941a469, Buffer.concat([attached("font.ttf", "font/ttf", Buffer.alloc(100)), attached("cover.jpg", "image/jpeg", JPEG)]));
  const file = matroska([info("Firefly.S01E01.1080p.mkv"), { id: 0x1254c367, element: tags },
    { id: 0x1043a770, element: chapters }, { id: 0x1941a469, element: attachments }, cluster]);
  const container = new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length });

  const work = await container.readWorkTags(everything);

  assert.equal(work.segmentTitle, "Firefly.S01E01.1080p.mkv");
  assert.equal(work.title, "Светлячок");
  assert.equal(work.seriesTitle, "Светлячок");
  assert.equal(work.season, 1);
  assert.equal(work.episode, 1);
  assert.equal(work.episodeTitle, "Серенити");
  assert.equal(work.year, 2002, "a series' year is its own, not the episode's");
  assert.equal(work.itemYear, 2002);
  assert.deepEqual(work.genres, ["Drama"]);
  assert.deepEqual(work.externalIds, { imdb: "tt0303461", tmdb: { kind: "tv", id: 1437 } });
  assert.deepEqual(work.chapterTitles, ["Пролог"], "chapters that only number themselves say nothing");
  assert.deepEqual(work.cover, { type: "image/jpeg", size: JPEG.length });
  assert.equal(work.outsideEdges, false);

  const cover = await container.readCover(everything);
  assert.equal(cover.type, "image/jpeg");
  assert.ok(cover.bytes.equals(JPEG));
});

test("a Matroska film's level-50 title is the film's, and its date is its year", async () => {
  const tags = element(0x1254c367, tag(50, [simpleTag("TITLE", "Кошмар на улице Вязов"), simpleTag("DATE_RELEASED", "1984")]));
  const file = matroska([info("A.Nightmare.on.Elm.Street.1984.mkv"), { id: 0x1254c367, element: tags }, cluster]);
  const work = await new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length }).readWorkTags(everything);

  assert.equal(work.title, "Кошмар на улице Вязов");
  assert.equal(work.episodeTitle, null);
  assert.equal(work.seriesTitle, null);
  assert.equal(work.year, 1984);
  assert.equal(work.cover, null);
});

test("Tags outside the edges that are not held are left out, and nothing is asked for them", async () => {
  const tags = element(0x1254c367, tag(50, [simpleTag("TITLE", "Moana")]));
  const file = matroska([info("Moana.2016.mkv"), cluster, { id: 0x1254c367, element: tags }]);
  const tagsAt = file.indexOf(tags);
  const held = (start) => start < tagsAt;
  const container = new MatroskaContainer({ readRange: readerOver(file, held), fileSize: file.length });

  const work = await container.readWorkTags((start) => start < tagsAt);

  assert.equal(work.segmentTitle, "Moana.2016.mkv");
  assert.equal(work.title, null);
  assert.equal(work.outsideEdges, true);
});

test("Tags inside the edges that have not arrived are waited for, not left out", async () => {
  const tags = element(0x1254c367, tag(50, [simpleTag("TITLE", "Moana")]));
  const file = matroska([info("Moana.2016.mkv"), cluster, { id: 0x1254c367, element: tags }]);
  const tagsAt = file.indexOf(tags);
  const container = new MatroskaContainer({ readRange: readerOver(file, (start) => start < tagsAt), fileSize: file.length });

  await assert.rejects(container.readWorkTags(everything), (error) => isUnavailable(error));
});

/** An iTunes item: a box named by its four characters holding one `data` box. */
const item = (name, type, value) => box(name, box("data", Buffer.concat([uint(type, 4), Buffer.alloc(4), value])));

test("a LostFilm MP4 states its episode through the iTunes item list", async () => {
  const ilst = box("ilst", Buffer.concat([
    item("©nam", 1, utf8("Аанг")),
    item("tvsh", 1, utf8("Аватар: Легенда об Аанге")),
    item("tvsn", 21, uint(1, 4)),
    item("tves", 21, uint(1, 4)),
    item("tven", 1, utf8("101")),
    item("©gen", 1, utf8("Drama")),
    item("©day", 1, utf8("2026")),
    item("©cmt", 1, utf8("Аанг просыпается во льду.")),
    item("covr", 13, JPEG)
  ]));
  const hdlr = box("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("mdir", "latin1"), Buffer.alloc(13)]));
  const meta = box("meta", Buffer.concat([Buffer.alloc(4), hdlr, ilst]));
  const file = Buffer.concat([box("ftyp", Buffer.from("isom", "latin1")), box("moov", box("udta", meta))]);
  const container = new Mp4Container({ readRange: readerOver(file), fileSize: file.length });

  const work = await container.readWorkTags(everything);

  assert.equal(work.title, "Аватар: Легенда об Аанге");
  assert.equal(work.seriesTitle, "Аватар: Легенда об Аанге");
  assert.equal(work.episodeTitle, "Аанг");
  assert.equal(work.season, 1);
  assert.equal(work.episode, 1);
  assert.equal(work.episodeId, "101");
  assert.equal(work.year, null, "an episode's date is not the series' year");
  assert.equal(work.itemYear, 2026);
  assert.deepEqual(work.genres, ["Drama"]);
  assert.equal(work.description, "Аанг просыпается во льду.");
  assert.deepEqual(work.cover, { type: "image/jpeg", size: JPEG.length });

  const cover = await container.readCover(everything);
  assert.ok(cover.bytes.equals(JPEG));
});

test("a track table this program refuses costs only the track titles", async () => {
  // Field 2026-10-06: LostCoder writes an SPS with `00 00 03 b3`, which the SPS
  // reading refuses; what the item list states about the work is elsewhere.
  class RefusedTracks extends Mp4Container {
    async readTracks() {
      throw new Error("AVC emulation prevention byte is invalid.");
    }
  }
  const ilst = box("ilst", item("©nam", 1, utf8("Moana")));
  const hdlr = box("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("mdir", "latin1"), Buffer.alloc(13)]));
  const file = Buffer.concat([box("ftyp", Buffer.from("isom", "latin1")), box("moov", box("udta", box("meta", Buffer.concat([Buffer.alloc(4), hdlr, ilst]))))]);

  const work = await new RefusedTracks({ readRange: readerOver(file), fileSize: file.length }).readWorkTags(everything);

  assert.equal(work.title, "Moana");
  assert.deepEqual(work.trackTitles, []);
});

test("QuickTime metadata keys name their items through the keys box", async () => {
  const key = (name) => box("mdta", utf8(name));
  const keys = box("keys", Buffer.concat([Buffer.alloc(4), uint(2, 4), key("com.apple.quicktime.title"), key("com.apple.quicktime.year")]));
  const indexed = (index, value) => {
    const header = Buffer.alloc(8);
    const inner = box("data", Buffer.concat([uint(1, 4), Buffer.alloc(4), value]));
    header.writeUInt32BE(inner.length + 8);
    header.writeUInt32BE(index, 4);
    return Buffer.concat([header, inner]);
  };
  const hdlr = box("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("mdta", "latin1"), Buffer.alloc(13)]));
  // QuickTime writes `meta` without the version and flags of a full box.
  const meta = box("meta", Buffer.concat([hdlr, keys, box("ilst", Buffer.concat([indexed(1, utf8("Mortal Kombat")), indexed(2, utf8("2021"))]))]));
  const file = Buffer.concat([box("ftyp", Buffer.from("qt  ", "latin1")), box("moov", meta)]);

  const work = await new Mp4Container({ readRange: readerOver(file), fileSize: file.length }).readWorkTags(everything);

  assert.equal(work.title, "Mortal Kombat");
  assert.equal(work.year, 2021);
  assert.equal(work.episodeTitle, null);
});

/** A RIFF chunk, padded to an even size. */
function chunk(id, payload) {
  const header = Buffer.alloc(8);
  header.write(id, 0, "latin1");
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

const list = (type, children) => chunk("LIST", Buffer.concat([Buffer.from(type, "latin1"), ...children]));

test("an AVI states its title, genre and year in LIST INFO", async () => {
  const strh = Buffer.alloc(56);
  strh.write("vids", 0, "latin1");
  strh.write("XVID", 4, "latin1");
  strh.writeUInt32LE(1, 20);
  strh.writeUInt32LE(25, 24);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(640, 4);
  strf.writeInt32LE(480, 8);
  strf.write("XVID", 16, "latin1");
  const hdrl = list("hdrl", [chunk("avih", Buffer.alloc(56)), list("strl", [chunk("strh", strh), chunk("strf", strf), chunk("strn", utf8("Russian"))])]);
  const infoList = list("INFO", [chunk("INAM", utf8("Мандрівний замок\0")), chunk("IGNR", utf8("Animation")), chunk("ICRD", utf8("2004-11-20"))]);
  const body = Buffer.concat([Buffer.from("AVI ", "latin1"), hdrl, infoList, list("movi", [])]);
  const file = Buffer.concat([Buffer.from("RIFF", "latin1"), uint(0, 4).fill(0), body]);
  file.writeUInt32LE(body.length, 4);

  const work = await new AviContainer({ readRange: readerOver(file), fileSize: file.length }).readWorkTags(everything);

  assert.equal(work.title, "Мандрівний замок");
  assert.deepEqual(work.genres, ["Animation"]);
  assert.equal(work.year, 2004);
  assert.deepEqual(work.trackTitles, ["Russian"]);
});

test("the edges are the pieces that hold the file's first and last bytes", () => {
  // A file of 100 bytes beginning at byte 30 of a torrent of 64-byte pieces:
  // its first piece holds file bytes 0-33, its last holds 98-99 (torrent 128-129).
  const mayFetch = edgesOf({ fileSize: 100, fileOffset: 30, portionBytes: 64 });
  assert.equal(mayFetch(0, 33), true);
  assert.equal(mayFetch(30, 34), false);
  assert.equal(mayFetch(97, 99), false);
  assert.equal(mayFetch(98, 99), true);
  assert.equal(mayFetch(40, 60), false);
});

test("ids are taken only in the forms the tagging specification states", () => {
  assert.deepEqual(externalIdsOf({ imdb: "tt1234567", tmdb: "movie/27205", tvdb: "81189" }), { imdb: "tt1234567", tmdb: { kind: "movie", id: 27205 }, tvdb: 81189 });
  assert.deepEqual(externalIdsOf({ imdb: "1234567", tmdb: "27205", tvdb: "series/81189" }), {});
});

test("a chapter that only numbers itself is recognised as such", () => {
  for (const title of ["Chapter 01", "Глава 3", "07", "00:12:00.000", "Chapitre 2"]) assert.equal(isNumberingOnly(title), true, title);
  for (const title of ["Пролог", "Opening", "Chapter One"]) assert.equal(isNumberingOnly(title), false, title);
});

const LABELS = ["chapter", "chapitre", "chap", "глава", "часть", "kapitel", "capitulo", "capítulo"];
const titled = (word) => word[0].toUpperCase() + word.slice(1);
/** Every character `\s` names. */
const SPACES = ["\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680", "\u2000", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"];

test("each of the eight chapter labels, in any case, is a number's label and not a title", () => {
  for (const label of LABELS) {
    for (const written of [label, label.toUpperCase(), titled(label)]) {
      for (const title of [`${written} 3`, `${written}3`, `${written} #3`, `${written}№ 12.`, `${written} 00:12:00.000`]) {
        assert.equal(isNumberingOnly(title), true, title);
      }
      for (const title of [written, `${written} one`, `${written} 3 a`, `${written} ${written} 3`, `${written}s 3`]) {
        assert.equal(isNumberingOnly(title), false, title);
      }
    }
  }
});

test("a label that begins with another one is read as itself, and a part of a label is not one", () => {
  for (const title of ["chap 1", "chapter 1", "chapitre 1", "CHAPITRE1"]) assert.equal(isNumberingOnly(title), true, title);
  for (const title of ["chapt 1", "chapte 1", "chapitr 1", "cha 1", "er 1"]) assert.equal(isNumberingOnly(title), false, title);
});

test("one number mark may stand before the number", () => {
  for (const title of ["#1", "№1", "# 1", "№ 1.2", "Chapter #1"]) assert.equal(isNumberingOnly(title), true, title);
  for (const title of ["##1", "#№1", "1#", "#", "№", "Chapter #"]) assert.equal(isNumberingOnly(title), false, title);
});

test("every kind of whitespace around and between the parts is skipped, and a title of none or only it is not numbering", () => {
  for (const space of SPACES) {
    const title = `${space}Chapter${space}#${space}7${space}`;
    assert.equal(isNumberingOnly(title), true, JSON.stringify(title));
    assert.equal(isNumberingOnly(space), false, JSON.stringify(space));
  }
  assert.equal(isNumberingOnly(""), false);
});

test("numbering-only titles are recognised as the expression before the scan recognised them", () => {
  const expression = /^\s*(?:chapter|chap|глава|часть|kapitel|chapitre|capitulo|capítulo)?\s*[#№]?\s*[\d:.]+\s*$/iu;
  const words = LABELS.flatMap((label) => [label, label.toUpperCase(), titled(label)]);
  // A Kelvin sign and a variant of `т`, which case folding takes for `k` and `т`.
  forGeneratedTexts(5815, [...words, "\u212Aapitel", "час\u1c84ь", "#", "№", "0", "7", "42", ":", ".", "a", "x", "é", "١", "-", ...SPACES],
    (title) => assert.equal(isNumberingOnly(title), expression.test(title), JSON.stringify(title)));
});

test("a title of many spaces and a letter is judged in linear time", () => {
  assertLinear(100, (size) => {
    const title = `${" ".repeat(size)}a`;
    return () => isNumberingOnly(title);
  });
});

/** The delay of a timer set just before the work tags of a file with this chapter title are read. */
async function readingDelay(file) {
  const container = new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length });
  const from = performance.now();
  const fired = new Promise((resolve) => setTimeout(() => resolve(performance.now() - from), 0));
  const work = await container.readWorkTags(everything);
  return { work, delay: await fired };
}

test("a chapter title of many spaces and a letter delays a timer no more than in proportion to its length", async () => {
  const fileOf = (size) => matroska([info("Film.mkv"),
    { id: 0x1043a770, element: element(0x1043a770, element(0x45b9, chapter(`${" ".repeat(size)}a`))) }, cluster]);
  const size = 128;
  const small = fileOf(size);
  const large = fileOf(GROWTH * size);
  let atSmall = Number.POSITIVE_INFINITY;
  let atLarge = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run += 1) {
    const one = await readingDelay(small);
    const other = await readingDelay(large);
    assert.deepEqual(one.work.chapterTitles, ["a"]);
    assert.deepEqual(other.work.chapterTitles, ["a"]);
    atSmall = Math.min(atSmall, one.delay);
    atLarge = Math.min(atLarge, other.delay);
  }
  // The same ratio rule as for a scan: 64 is between what linear and quadratic work give for 16 times the text.
  assert.ok(atLarge < 64 * atSmall, `the timer waited ${atSmall.toFixed(2)} ms at ${size} spaces and ${atLarge.toFixed(2)} ms at ${GROWTH * size}`);
});

test("the log line names which fields were stated, not their values", () => {
  const line = describeWorkTags({ kind: "result", value: { title: "x", season: 1, genres: [], externalIds: { imdb: "tt1234567" }, cover: null, outsideEdges: true } });
  assert.equal(line, "title season ids:imdb (some elements lie outside the edges and are not held)");
  assert.equal(describeWorkTags({ kind: "terminal", reason: "format-states-nothing" }), "none (format-states-nothing)");
});

test("the routes answer 200, 202 and 404 and refuse what they cannot address", async () => {
  const reply = () => {
    const r = { code(c) { r.status = c; return r; }, type(t) { r.contentType = t; return r; }, send(b) { r.body = b; return r; } };
    return checkedReply(r);
  };
  const sourceRegistry = { get: (key) => (key === "s" ? {} : null) };
  const tags = async (params, result) => {
    const r = reply();
    await handleApiSourceContainerMetadataGet({ params }, r, { sourceRegistry, inspectWorkTags: async () => result });
    return r;
  };
  const ok = await tags({ sourceKey: "s", fileIndex: "1" }, { kind: "result", value: { title: "Moana" } });
  assert.deepEqual([ok.status ?? 200, ok.body], [200, { title: "Moana" }]);
  assert.equal((await tags({ sourceKey: "s", fileIndex: "1" }, { kind: "needs-ranges" })).status, 202);
  assert.equal((await tags({ sourceKey: "s", fileIndex: "1" }, { kind: "terminal", reason: "format-states-nothing" })).status, 404);
  assert.equal((await tags({ sourceKey: "x", fileIndex: "1" }, { kind: "pending" })).status, 404);
  assert.equal((await tags({ sourceKey: "s", fileIndex: "-1" }, { kind: "pending" })).status, 400);

  const cover = async (params, result) => {
    const r = reply();
    await handleApiSourceCoverGet({ params }, r, { sourceRegistry, inspectCover: async () => result });
    return r;
  };
  const image = await cover({ sourceKey: "s", fileIndex: "1" }, { kind: "result", value: { type: "image/jpeg", bytes: JPEG } });
  assert.equal(image.contentType, "image/jpeg");
  assert.ok(image.body.equals(JPEG));
  assert.equal((await cover({ sourceKey: "s", fileIndex: "1" }, { kind: "needs-ranges" })).status, 202);
  assert.equal((await cover({ sourceKey: "s", fileIndex: "1" }, { kind: "terminal", reason: "no-cover" })).status, 404);
});

// Nested `SimpleTag`s and `ChapterAtom`s, and long lists of them (torrent-tv/meta#582). The `Tags` and `Chapters`
// elements are given as the data the container reads out of them.

const NOTHING = Buffer.alloc(0);

/**
 * A chain of `depth` elements of `id`, each inside the one before it: the level's own `fields`, then the next element,
 * then what `after` puts behind that element. It is put together once, however deep.
 *
 * @param {number} id
 * @param {number} depth
 * @param {(level: number) => Buffer} fields
 * @param {(level: number) => Buffer} [after]
 */
function nestedChain(id, depth, fields, after = () => NOTHING) {
  const heads = [];
  const tails = [];
  let inner = 0;
  for (let level = depth - 1; level >= 0; level -= 1) {
    const own = fields(level);
    const tail = level < depth - 1 ? after(level) : NOTHING;
    const size = Buffer.alloc(4);
    size.writeUInt32BE(0x10000000 + own.length + inner + tail.length, 0);
    const head = Buffer.concat([idBytes(id), size]);
    heads.push(own, head);
    tails.push(tail);
    inner += head.length + own.length + tail.length;
  }
  return Buffer.concat([...heads.reverse(), ...tails]);
}

/** A `Tags` element's data holding one `Tag` of these elements. */
const tagsData = (...elements) => element(0x7373, Buffer.concat(elements));
const nameAndValue = (name, value) => Buffer.concat([element(0x45a3, utf8(name)), element(0x4487, utf8(value))]);
const atomFields = (title, hidden = false) => Buffer.concat([
  ...(hidden ? [element(0x98, uint(1))] : []),
  ...(title === null ? [] : [element(0x80, element(0x85, utf8(title)))])
]);

test("the genres of a tree of nested SimpleTags come in the order of the tree, each before its own and then the next", () => {
  for (let seed = 0; seed < 40; seed += 1) {
    const random = seeded(58100 + seed);
    const expected = [];
    let tags = 0;
    const branch = (depth) => {
      const elements = [];
      while (tags < 30 && (elements.length === 0 || random() < 0.4)) {
        const value = `g${tags}`;
        tags += 1;
        expected.push(value);
        const inside = depth < 6 && random() < 0.6 ? branch(depth + 1) : [];
        // An element that is no SimpleTag is not entered.
        const other = random() < 0.2 ? [element(0x4444, simpleTag("GENRE", "never"))] : [];
        elements.push(element(0x67c8, Buffer.concat([nameAndValue("GENRE", value), ...inside])), ...other);
      }
      return elements;
    };
    assert.deepEqual(workFromTags(tagsData(...branch(0))).genres, expected, `seed ${58100 + seed}`);
  }
});

test("a track's rate is the first BPS of its nested SimpleTags, the nested one before the next", () => {
  const targets = element(0x63c0, element(0x63c5, uint(42, 2)));
  const nested = element(0x67c8, Buffer.concat([nameAndValue("X", "x"), simpleTag("BPS", "8000")]));
  assert.deepEqual([...trackRatesFromTags(tagsData(targets, nested, simpleTag("BPS", "9000")))], [["2a", 8]]);
});

test("the chapter titles of a tree of editions and atoms come in the order of the tree, a hidden atom's children kept", () => {
  for (let seed = 0; seed < 100; seed += 1) {
    const random = seeded(58200 + seed);
    const expected = [];
    let atoms = 0;
    const branch = (depth, entered) => {
      const elements = [];
      while (elements.length === 0 || random() < 0.45) {
        const kind = random();
        const deeper = depth < 6 && atoms < 200;
        if (kind < 0.15 && deeper) {
          elements.push(element(0x45b9, Buffer.concat(branch(depth + 1, entered))));
        } else if (kind < 0.25 && deeper) {
          // Neither an edition nor an atom: nothing in it is read.
          elements.push(element(0x45bc, Buffer.concat(branch(depth + 1, false))));
        } else {
          const title = random() < 0.8 ? `c${atoms}` : null;
          const hidden = random() < 0.25;
          atoms += 1;
          if (entered && title !== null && !hidden) expected.push(title);
          const inside = deeper && random() < 0.6 ? branch(depth + 1, entered) : [];
          elements.push(element(0xb6, Buffer.concat([atomFields(title, hidden), ...inside])));
        }
      }
      return elements;
    };
    assert.deepEqual(chapterTitlesOf(Buffer.concat(branch(0, true))), expected, `seed ${58200 + seed}`);
  }
});

/** Chosen: deeper than the 6 000 levels at which torrent-tv/meta#582 measured a throw. */
const DEPTH = 20_000;

test("SimpleTags nested thousands of levels deep are read, the deepest before what follows their parents", () => {
  // Five levels at the bottom each state a genre, and so does a tag behind the nested one at five levels above them.
  const chain = nestedChain(0x67c8, DEPTH,
    (level) => (level >= DEPTH - 5 ? nameAndValue("GENRE", `deep ${level}`) : nameAndValue("X", "x")),
    (level) => (level < 5 ? simpleTag("GENRE", `after ${level}`) : NOTHING));
  assert.deepEqual(workFromTags(tagsData(chain)).genres, [
    ...[5, 4, 3, 2, 1].map((back) => `deep ${DEPTH - back}`),
    ...[4, 3, 2, 1, 0].map((level) => `after ${level}`)
  ]);
});

test("a BPS at the bottom of thousands of nested SimpleTags is the track's rate", () => {
  const targets = element(0x63c0, element(0x63c5, uint(42, 2)));
  const chain = nestedChain(0x67c8, DEPTH, (level) => (level === DEPTH - 1 ? nameAndValue("BPS", "8000") : nameAndValue("X", "x")));
  assert.deepEqual([...trackRatesFromTags(tagsData(targets, chain))], [["2a", 8]]);
});

test("chapters nested thousands of levels deep give their titles in the order of the file", () => {
  const chain = nestedChain(0xb6, DEPTH, (level) => atomFields(`in ${level}`),
    (level) => element(0xb6, atomFields(`after ${level}`)));
  assert.deepEqual(chapterTitlesOf(element(0x45b9, chain)), [
    ...Array.from({ length: DEPTH }, (_, level) => `in ${level}`),
    ...Array.from({ length: DEPTH - 1 }, (_, place) => `after ${DEPTH - 2 - place}`)
  ]);
});

/** `count` SimpleTags side by side, and `last` behind them. */
const manyTags = (count, last = NOTHING) => {
  const one = simpleTag("X", "x");
  // One `concat` of an array: this many elements are more than a call accepts as arguments.
  return element(0x7373, Buffer.concat(Array.from({ length: count }, () => one).concat([last])));
};

test("a Tag of more SimpleTags than a call accepts as arguments is read to its last one", () => {
  const data = manyTags(pastTheArgumentLimit(), simpleTag("DESCRIPTION", "at the end"));
  assert.equal(workFromTags(data).description, "at the end");
});

test("tags nested sixteen times as deep take less than 64 times as long to read", async () => {
  await assertReadLinear(1000, async (depth) => {
    const data = tagsData(nestedChain(0x67c8, depth, () => nameAndValue("X", "x")));
    return async () => () => workFromTags(data);
  });
});

test("sixteen times as many tags in one Tag take less than 64 times as long to read", async () => {
  await assertReadLinear(Math.ceil(pastTheArgumentLimit() / 16), async (count) => {
    const data = manyTags(count);
    return async () => () => workFromTags(data);
  });
});

test("chapters nested sixteen times as deep take less than 64 times as long to read", async () => {
  await assertReadLinear(1000, async (depth) => {
    const data = nestedChain(0xb6, depth, (level) => atomFields(`c${level}`));
    return async () => () => {
      assert.equal(chapterTitlesOf(data).length, depth);
    };
  });
});

test("a SimpleTag that states a size past the end of the one holding it reads nothing after that end", () => {
  // The inner SimpleTag claims seven bytes more than its holder has: the TagString that follows the holder.
  const stray = element(0x4487, utf8("stray"), { sizeWidth: 1 });
  const inner = element(0x67c8, element(0x45a3, utf8("GENRE"), { sizeWidth: 1 }), { sizeWidth: 1 });
  inner[2] += stray.length;
  const holder = element(0x67c8, inner, { sizeWidth: 1 });
  const data = element(0x7373, Buffer.concat([holder, stray]));
  assert.deepEqual(workFromTags(data).genres ?? [], []);
});

test("a SimpleTag inside one that states a size past its holder is looked for no further than the holder", () => {
  // The middle SimpleTag claims the whole of the SimpleTag that follows the holder.
  const stray = element(0x67c8, nameAndValue("GENRE", "stray"));
  const middle = elementStating(0x67c8, stray.length, NOTHING);
  assert.deepEqual(workFromTags(Buffer.concat([element(0x7373, element(0x67c8, middle)), stray])).genres ?? [], []);
});

// A field counts only as far as the bytes of its parent, and an integer has at most eight of them (torrent-tv/meta#582).

const NAME = 0x45a3;
const STRING = 0x4487;
const TAG_DEFAULT = 0x4484;
const TARGETS = 0x63c0;
const TARGET_LEVEL = 0x68ca;
const TAG_TRACK_UID = 0x63c5;
const HIDDEN = 0x98;
const ZERO = Buffer.from([0]);

/** What `read` answers for the data `around` puts about each invalid form of an integer field, by the form's name. */
const readEach = (id, payload, around, read) =>
  Object.fromEntries(Object.entries(invalidIntegers(id, payload)).map(([name, field]) => [name, read(around(field))]));
const forEach = (answer) => ({ "one byte past its parent": answer, "past the bytes there are": answer, "nine bytes": answer });
const genresOf = (data) => workFromTags(data).genres;
const kept = element(0x7373, simpleTag("GENRE", "kept"));

test("a tag's name and value end where their SimpleTag ends, whatever size they state", () => {
  for (const past of [1, 100_000]) {
    const value = element(0x67c8, Buffer.concat([element(NAME, utf8("GENRE")), elementStating(STRING, 5 + past, utf8("Drama"))]));
    const name = element(0x67c8, Buffer.concat([element(STRING, utf8("Crime")), elementStating(NAME, 5 + past, utf8("GENRE"))]));
    assert.deepEqual(genresOf(tagsData(value, name, simpleTag("GENRE", "last"))), ["Drama", "Crime", "last"], `${past} past the end`);
  }
});

test("a chapter's title ends where its ChapterDisplay ends, whatever size it states", () => {
  for (const past of [1, 100_000]) {
    const titled = element(0xb6, element(0x80, elementStating(0x85, 3 + past, utf8("One"))));
    assert.deepEqual(chapterTitlesOf(Buffer.concat([titled, chapter("Two")])), ["One", "Two"], `${past} past the end`);
  }
});

test("a Tag whose TargetTypeValue is no integer is of no known level, and its tags are not used", () => {
  // A level of 50 is what the bytes give when one byte too many is read: the element behind the Tag begins with 0x32.
  const after = element(0x321234, NOTHING);
  assert.deepEqual({
    ...readEach(TARGET_LEVEL, ZERO, (field) => Buffer.concat([kept, tagsData(simpleTag("GENRE", "x"), element(TARGETS, field)), after]), genresOf),
    "nine bytes": genresOf(Buffer.concat([kept,
      tagsData(simpleTag("GENRE", "x"), element(TARGETS, invalidIntegers(TARGET_LEVEL, uint(50))["nine bytes"]))]))
  }, forEach(["kept"]));
});

test("a Tag that names a target by a UID that is no integer describes that target and not the work", () => {
  for (const id of [TAG_TRACK_UID, 0x63c9, 0x63c4, 0x63c6]) {
    // Bytes of zero stand behind the Tag, so the UID read past its Targets would be 0, which names nothing.
    const around = (field) => Buffer.concat([kept, tagsData(simpleTag("GENRE", "x"), element(TARGETS, field)), Buffer.alloc(4)]);
    assert.deepEqual(readEach(id, ZERO, around, genresOf), forEach(["kept"]), id.toString(16));
  }
});

test("a TagDefault that is no integer leaves its tag the default one", () => {
  const other = element(0x67c8, Buffer.concat([nameAndValue("GENRE", "other"), element(TAG_DEFAULT, ZERO)]));
  const around = (field) => Buffer.concat([
    tagsData(other, element(0x67c8, Buffer.concat([nameAndValue("GENRE", "default"), field]))), Buffer.alloc(4)
  ]);
  assert.deepEqual(readEach(TAG_DEFAULT, ZERO, around, genresOf), forEach(["default", "other"]));
});

test("a ChapterFlagHidden that is no integer hides its chapter", () => {
  const around = (field) => Buffer.concat([chapter("shown"), element(0xb6, Buffer.concat([atomFields("hidden"), field])), Buffer.alloc(4)]);
  assert.deepEqual(readEach(HIDDEN, ZERO, around, chapterTitlesOf), forEach(["shown"]));
});

test("a TagTrackUID that is no integer names no track", () => {
  const around = (field) => Buffer.concat([tagsData(simpleTag("BPS", "8000"), element(TARGETS, field)), kept]);
  assert.deepEqual(readEach(TAG_TRACK_UID, uint(42), around, (data) => [...trackRatesFromTags(data)]), forEach([]));
});

test("an integer of eight bytes that ends with its parent is read", () => {
  const eight = (id, value) => element(id, Buffer.concat([Buffer.alloc(7), uint(value)]));
  assert.deepEqual(genresOf(tagsData(element(TARGETS, eight(TARGET_LEVEL, 50)), simpleTag("GENRE", "x"))), ["x"]);
  assert.deepEqual([...trackRatesFromTags(tagsData(element(TARGETS, eight(TAG_TRACK_UID, 42)), simpleTag("BPS", "8000")))], [["2a", 8]]);
  assert.deepEqual(chapterTitlesOf(element(0xb6, Buffer.concat([atomFields("shown"), eight(HIDDEN, 0)]))), ["shown"]);
  assert.deepEqual(chapterTitlesOf(element(0xb6, Buffer.concat([atomFields("hidden"), eight(HIDDEN, 1)]))), []);
});

/** The size a field states in the checks of what a stated size costs: section 6 of the design. */
const STATED = 2 ** 28;

test("a tag's flag takes the time of the bytes it has, not of the size it states", async () => {
  await assertReadLinear(1, async (stated) => {
    const data = tagsData(element(0x67c8, Buffer.concat([nameAndValue("GENRE", "x"), elementStating(TAG_DEFAULT, stated, uint(1))])));
    return async () => () => assert.deepEqual(genresOf(data), ["x"]);
  }, { large: STATED });
});

test("a chapter's flag takes the time of the bytes it has, not of the size it states", async () => {
  await assertReadLinear(1, async (stated) => {
    const data = element(0xb6, Buffer.concat([atomFields("x"), elementStating(HIDDEN, stated, uint(1))]));
    return async () => () => assert.deepEqual(chapterTitlesOf(data), []);
  }, { large: STATED });
});

/** `count` SimpleTags in one Tag, the value of each stating a size past the end of the data. */
const runningValues = (count) => {
  const one = element(0x67c8, Buffer.concat([element(NAME, utf8("X")), elementStating(STRING, STATED, utf8("x"))]));
  return element(0x7373, Buffer.concat(Array.from({ length: count }, () => one)));
};

test("sixteen times as many values stated past their SimpleTags take less than 64 times as long to read", async () => {
  await assertReadLinear(250, async (count) => {
    const data = runningValues(count);
    return async () => () => workFromTags(data);
  });
});

test("values stated past their SimpleTags hold no more memory than their bytes", () => {
  const url = (path) => JSON.stringify(new URL(path, import.meta.url).href);
  // 8 000 values, each read to the end of the data, would be a gigabyte: they are read in a process given 128 MiB.
  const child = spawnSync(process.execPath, [
    "--require", new URL("./support/refuse-torrent.cjs", import.meta.url).pathname,
    "--max-old-space-size=128", "--input-type=module", "--eval", `
      import { workFromTags } from ${url("../../services/media/container/matroska-work-tags.js")};
      const data = Buffer.from(${JSON.stringify(runningValues(1).toString("hex"))}, "hex");
      const head = data.subarray(0, 6), one = data.subarray(6), body = Buffer.concat(Array(8000).fill(one));
      head.writeUInt32BE(0x10000000 + body.length, 2);
      workFromTags(Buffer.concat([head, body]));
      process.stdout.write("read");
    `
  ], { encoding: "utf8", timeout: 60_000 });
  assert.deepEqual([child.stdout, child.status, child.signal], ["read", 0, null]);
});

/** A Matroska file holding these attachments' bytes, and a `Tags` element behind them. */
const withAttachments = (...files) => matroska([info("x"), { id: 0x1941a469, element: element(0x1941a469, Buffer.concat(files)) }, cluster]);
const coverOf = async (file) => (await new MatroskaContainer({ readRange: readerOver(file), fileSize: file.length }).readWorkTags(everything)).cover;

test("an attachment's name or type that states a size past the attachment is not read", async () => {
  for (const past of [1, 100_000]) {
    const data = element(0x465c, JPEG);
    const type = element(0x61a7, Buffer.concat([element(0x466e, utf8("cover.png")), data, elementStating(0x4660, 9 + past, utf8("image/png"))]));
    // Read on, the name would end with the first byte of the element behind it, `g`.
    const name = element(0x61a7, Buffer.concat([data, elementStating(0x466e, 8 + past, utf8("cover.jp"))]));
    assert.deepEqual({ type: await coverOf(withAttachments(type)), name: await coverOf(withAttachments(name, element(0x67c8, NOTHING))) },
      { type: { type: "image/jpeg", size: JPEG.length }, name: null }, `${past} past the end`);
  }
});

test("an attachment's name that ends with the attachment is read", async () => {
  const file = element(0x61a7, Buffer.concat([element(0x465c, JPEG), element(0x466e, utf8("cover.jpg"))]));
  assert.deepEqual(await coverOf(withAttachments(file)), { type: "image/jpeg", size: JPEG.length });
});

test("looking for a cover reads no more than the headers and names there are", async () => {
  const portionBytes = 1024 * 1024;
  for (const count of [1000, 16_000]) {
    const one = element(0x61a7, elementStating(0x466e, portionBytes, utf8("x")));
    // As much again behind them, so that a name could run on past the last attachment.
    const file = Buffer.concat([withAttachments(...Array.from({ length: count }, () => one)), Buffer.alloc(portionBytes)]);
    const { read, reads } = recordingReader(file);
    const container = new MatroskaContainer({ readRange: read, fileSize: file.length, portionBytes });
    assert.equal((await container.readWorkTags(everything)).cover, null);
    // A header is read in three steps, each from its first byte.
    assert.ok(bytesRead(reads) <= 3 * file.length, `${count} attachments: ${bytesRead(reads)} bytes read of a file of ${file.length}`);
  }
});
