/**
 * @file The text samples of an MP4: they may share their text up to twice, each giving its cue at its own time, and a track
 * beyond that is refused by itself, with both numbers, while the film and its other tracks are answered
 * (torrent-tv/meta#588, OpenSpec change `stated-samples`, "Text subtitles").
 *
 * The files are built byte by byte (`helpers/mp4-samples.js`); no torrent boundary is imported or constructed.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { forgetSubtitles, warmSubtitleCues } from "../../services/media/SubtitleCues.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { logger } from "../../utils/logger.js";
import { countedMemory, fragmentedFile, movieHead, sparseFile, upTo } from "./helpers/mp4-samples.js";
import { walkOver } from "./support/cue-readers.js";

const MEDIA = 2 ** 20;
const TEXT = { id: 3, kind: "text" };
/** The film beside the text: four pictures of 100 bytes, the first of them the only keyframe. */
const PICTURE = { id: 1, kind: "video", times: [[4, 1000]], sync: [1], size: 100, perChunk: [[1, 4]], chunks: [MEDIA - 400] };

/** A `tx3g` sample of `size` bytes: a two-byte length, then the text. */
function textOf(size, letter = "a") {
  const bytes = Buffer.alloc(size, letter);
  bytes.writeUInt16BE(size - 2, 0);
  return bytes;
}

/** Text samples of one size, one a second, each in a chunk of its own `starts[n]` bytes into the media. */
const textTrack = (size, starts, extra = {}) => ({ ...TEXT, times: [[starts.length, 1000]], size, perChunk: [[1, 1]],
  chunks: starts.map(start => MEDIA + start), ...extra });

/** A film of `PICTURE` and the text tracks, its media those given. */
function filmOf(tracks, media, fileSize = MEDIA + media.length) {
  const file = sparseFile([[0, movieHead([PICTURE, ...tracks])], [MEDIA, media]], fileSize);
  return { file, container: new Mp4Container({ ...file, packetMemory: countedMemory(16 * MEDIA).port }) };
}

/** What one walk with `ranges` held gives for a track, and the ranges it read. */
async function walkOf(container, { trackNumber = 3, ranges = [[0, container.fileSize - 1]], progress = {} } = {}) {
  const plan = await container.readSubtitlePlan();
  const track = plan.tracks.find(entry => entry.trackNumber === trackNumber);
  const reads = [];
  const held = { ranges, isHeld: (start, end) => ranges.some(([from, to]) => start >= from && end <= to), portionBytes: Infinity,
    read: async (start, end) => { reads.push([start, end]); return container.readRange(start, end); }, wantedSeconds: () => [] };
  const { found, covered, indexed } = await container.readHeldCues(plan, track, progress, held);
  return { cues: found.get(trackNumber) ?? [], covered, indexed, reads };
}

/** The cues of a track's packets from 0 s to `to`, read as the viewer's stretch is. */
async function packetCues(container, to, { trackIndex = 0, trackNumber = 3 } = {}) {
  const { subtitles } = walkOver({ containerFor: async () => container, forget() {} });
  return subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0, subtitleTrackIndex: trackIndex, fileSize: container.fileSize,
    packetInterval: { from: 0, to, trackIds: [trackNumber] }, readRange: container.readRange });
}

const placed = cue => [cue.startSeconds, cue.endSeconds, cue.text];

function assertStates(message, ...numbers) {
  for (const number of numbers) assert.match(message, new RegExp(`\\b${number}\\b`));
}

/**
 * The refusal of text track 3: in the list, no cue from the packets or from the walk, no byte of its text read, both numbers
 * said, and the picture of the film answered.
 */
async function assertRefused({ file, container }, stated, covered) {
  const tracks = await container.readTracks();
  assert.deepEqual(tracks.map(track => track.trackNumber).filter(id => id === 3), [3], "the track stays in the list");
  const index = await container.readPacketIndex();
  const input = index.inputFor({ trackId: 3, from: 0, to: 1e6 });
  assert.deepEqual([input.kind, input.reason], ["terminal", "subtitle-samples-overlap"]);
  assertStates(input.message, stated, covered);
  assert.equal(index.inputFor({ trackId: 1, from: 0, to: 2 }).packets.length, 2);
  const cues = await packetCues(container, 1e6);
  assert.deepEqual([cues.kind, cues.reason, cues.message], ["terminal", "subtitle-samples-overlap", input.message]);
  const before = file.reads.length;
  await assert.rejects(walkOf(container), { message: input.message });
  assert.equal(file.reads.length, before, "the walk read text of a refused track");
}

// ---------------------------------------------------------------------------------------------------------------
// Beyond twice the bytes covered
// ---------------------------------------------------------------------------------------------------------------

// 60,000 samples of 31,356 bytes, each one byte after the last, cover 31,356 + 59,999 bytes.
for (const [where, fileSize] of [["a file smaller than their sum", MEDIA + 91_355], ["a file larger than their sum", 2e9]]) {
  test(`text samples that each begin one byte after the last are refused in ${where}, and the film is answered`,
    async () => {
      await assertRefused(filmOf([textTrack(31_356, upTo(60_000))], Buffer.alloc(0), fileSize), 60_000 * 31_356, 91_355);
    });
}

/** Each of `texts` texts of `size` bytes stated `times` times, one statement after the other. */
const repeated = (texts, size, times = 2) => upTo(texts).flatMap(text => upTo(times).map(() => text * size));

for (const [shape, sized] of [["of one stated size", false], ["whose sizes are each stated", true]]) {
  test(`one text sample ${shape} beyond twice the bytes covered refuses the track`, async () => {
    const starts = [...repeated(100, 3), 0];
    const track = textTrack(3, starts, sized ? { size: 0, sizes: starts.map(() => 3) } : {});
    await assertRefused(filmOf([track], Buffer.concat(upTo(100).map(() => textOf(3)))), 201 * 3, 100 * 3);
  });
}

test("text samples that go back and forth between two texts are held against the bytes of the two", async () => {
  await assertRefused(filmOf([textTrack(3, [6, 0, 6, 0, 6, 0])], Buffer.concat(upTo(3).map(() => textOf(3)))), 18, 6);
});

test("a text sample past the end of the file refuses its track with both numbers", async () => {
  const film = filmOf([textTrack(10, [0, 10, 25])], Buffer.concat([textOf(10), textOf(10), textOf(10)]));
  await assertRefused(film, MEDIA + 35, MEDIA + 30);
});

test("samples of two bytes in one stated chunk are refused when the chunk is stated a thousand times", async () => {
  const track = { ...TEXT, times: [[1e8, 1]], size: 2, perChunk: [[1, 100_000]], chunks: upTo(1000).map(() => MEDIA) };
  const { container } = filmOf([track], Buffer.alloc(0), 1e9);
  const input = (await container.readPacketIndex()).inputFor({ trackId: 3, from: 0, to: 1e5 });
  assert.deepEqual([input.kind, input.reason], ["terminal", "subtitle-samples-overlap"]);
  assertStates(input.message, 200_000_000, 200_000);
});

test("samples that hold a box and no text are counted as text", async () => {
  const track = textTrack(8, [0, 0, 0], { codec: "wvtt" });
  await assertRefused(filmOf([track], Buffer.from([0, 0, 0, 8, 0x76, 0x74, 0x74, 0x65])), 24, 8);
});

test("a fragmented text track beyond twice the bytes covered is refused by itself", async () => {
  const [picture, text] = [{ id: 1, kind: "video" }, TEXT];
  const { pieces, fileSize } = fragmentedFile(movieHead([picture, text], [{ id: 1, duration: 1000, size: 100 }, { id: 3, duration: 1000, size: 31_356 }]),
    [{ bytes: 400 + 33_355, tracks: first => [{ id: 1, runs: [{ address: first, count: 4 }] },
      { id: 3, runs: upTo(2000).map(sample => ({ address: first + 400 + sample, count: 1 })) }] }]);
  const memory = countedMemory(), container = new Mp4Container({ ...sparseFile(pieces, fileSize), packetMemory: memory.port });
  await container.readTracks();
  const before = memory.held, index = await container.readPacketIndex();
  // One run of the picture is one block of 4 KiB; the refused track holds none.
  assert.equal(memory.held - before, 4096);
  const input = index.inputFor({ trackId: 3, from: 0, to: 2000 });
  assert.deepEqual([input.kind, input.reason], ["terminal", "subtitle-samples-overlap"]);
  assertStates(input.message, 2000 * 31_356, 33_355);
  assert.equal(index.inputFor({ trackId: 1, from: 0, to: 4 }).packets.length, 4);
});

// ---------------------------------------------------------------------------------------------------------------
// What is said of a refused track
// ---------------------------------------------------------------------------------------------------------------

/** What the logger is told while the test runs, at any level. */
function linesOf(t) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  return lines;
}

test("a refused text track is said in one log line with both numbers, however often its film is asked", async t => {
  const lines = linesOf(t);
  const { file } = filmOf([textTrack(31_356, upTo(60_000))], Buffer.alloc(0), MEDIA + 91_355);
  const containers = new ContainerOrchestrator();
  const params = { ...file, sourceKey: "source", fileIndex: 0, label: 'Film\n"one".mp4' };
  assert.equal((await containers.inspect(params, "packets")).kind, "result");
  assert.equal((await containers.inspect(params, "packets")).kind, "result");
  const said = lines.filter(line => /subtitle track/.test(line));
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /^mp4 "Film\\n\\"one\\"\.mp4": subtitle track 3 is not read: /i);
  assertStates(said[0], 1_881_360_000, 91_355);
});

test("each refused text track of a film is said in a line of its own", async t => {
  const lines = linesOf(t);
  const { file } = filmOf([textTrack(3, [0, 0, 0]), { ...textTrack(4, [0, 0, 0]), id: 4 }, { ...textTrack(3, [0]), id: 5 }], textOf(4));
  await new ContainerOrchestrator().inspect({ ...file, sourceKey: "source", fileIndex: 0, label: "film.mp4" }, "packets");
  const said = lines.filter(line => line.includes("is not read"));
  assert.deepEqual(said.map(line => /track (\d+)/.exec(line)[1]), ["3", "4"]);
  assertStates(said[0], 9, 3);
  assertStates(said[1], 12, 4);
});

test("a track refused without a word about what was found has no line, and one after it has its own", async t => {
  const lines = linesOf(t);
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  index.refuse(1, "elementary-index-unavailable");
  index.declareTrack(2, { type: "subtitle" });
  index.refuse(2, "text-refused", "its text is refused");
  const containers = new ContainerOrchestrator();
  containers.cache.set("source:0", { formatName: "mpegts", label: "film.ts", readPacketIndex: async () => index });
  assert.equal((await containers.inspect({ sourceKey: "source", fileIndex: 0 }, "packets")).value, index);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /its text is refused/);
});

/** A film as the subtitle walk may know it, held whole. */
const heldFile = (container, sourceKey) => ({ sourceKey, fileIndex: 0, name: "film.mp4", length: container.fileSize,
  container: async () => container, heldRanges: async () => [[0, container.fileSize - 1]], readHeld: container.readRange });

test("the walk of a film with a refused text track gives the cues of its other text track", async t => {
  t.after(() => forgetSubtitles("refused-beside-read"));
  linesOf(t);
  const { container } = filmOf([textTrack(3, [0, 0, 0]), { ...textTrack(3, [3, 6]), id: 4 }],
    Buffer.concat([textOf(3), textOf(3, "b"), textOf(3, "c")]));
  const source = heldFile(container, "refused-beside-read");
  await assert.rejects(walkOf(container), /\b9\b.*\b3\b/);
  const pushed = await warmSubtitleCues(source);
  assert.deepEqual(pushed.map(entry => [entry.track.declaredIndex, entry.rawCues.map(cue => cue.text)]), [[1, ["b", "c"]]]);
});

test("a walk says once why the cues of a track could not be read, for each track and each reason", async t => {
  t.after(() => forgetSubtitles("two-refused"));
  const lines = linesOf(t);
  const said = () => lines.filter(line => line.includes("could not be read"));
  const { container } = filmOf([textTrack(3, [0, 0, 0]), { ...textTrack(3, [0]), id: 4 }, { ...textTrack(4, [0, 0, 0]), id: 5 }], textOf(4));
  const name = `Film\n"one" ${"x".repeat(40)}.mp4`;
  const source = { ...heldFile(container, "two-refused"), name };
  assert.deepEqual((await warmSubtitleCues(source)).map(entry => entry.track.declaredIndex), [1]);
  await warmSubtitleCues(source);
  assert.equal(said().length, 2, said().join("\n"));
  const start = track => `subtitles: the cues of track ${track} of "Film\\n\\"one\\" ${"x".repeat(29)}" could not be read: `;
  assert.ok(said()[0].startsWith(start(3)) && said()[1].startsWith(start(5)), said().join("\n"));
  assertStates(said()[0].slice(start(3).length), 9, 3);
  // The same tracks for another reason: said once more for each.
  source.heldRanges = async () => { throw new Error("the store is closed"); };
  assert.deepEqual(await warmSubtitleCues(source), []);
  await warmSubtitleCues(source);
  assert.deepEqual(said().slice(2), [3, 4, 5].map(track => `${start(track)}the store is closed`));
});

test("a walk whose bytes have not arrived says nothing of a track", async t => {
  t.after(() => forgetSubtitles("not-arrived"));
  const lines = linesOf(t);
  const { container } = filmOf([textTrack(3, [0])], textOf(3));
  const source = heldFile(container, "not-arrived");
  source.heldRanges = async () => { throw new BytesUnavailable(0, 9, 0); };
  assert.deepEqual(await warmSubtitleCues(source), []);
  assert.deepEqual(lines.filter(line => line.includes("could not be read")), []);
});

// ---------------------------------------------------------------------------------------------------------------
// Up to twice the bytes covered
// ---------------------------------------------------------------------------------------------------------------

/**
 * Text whose every third byte begins a sample: `00 01 61` is the text "a", and a sample of six bytes that begins at any of
 * them is "a" too.
 */
const steppedText = texts => Buffer.concat(upTo(texts).map(() => textOf(3)));

const SHARED = [
  ["stated twice each", 3, repeated(20, 3), Buffer.concat(upTo(20).map(at => textOf(3, String.fromCharCode(97 + at)))),
    upTo(40).map(at => String.fromCharCode(97 + Math.floor(at / 2)))],
  // Twenty samples of six bytes three apart cover 63 bytes, and with one of them again they are 126.
  ["shifted by part of a text", 6, [...upTo(20).map(at => at * 3), 0], steppedText(21), upTo(21).map(() => "a")]
];

for (const [how, size, starts, media, texts] of SHARED) {
  const expected = texts.map((text, second) => [second, second + 1, text]);

  test(`text samples ${how}, at twice the bytes covered, each give a cue at their own time from the walk`, async () => {
    const { container } = filmOf([textTrack(size, starts)], media);
    const { cues, covered, indexed } = await walkOf(container);
    assert.deepEqual(cues.map(placed), expected);
    assert.deepEqual([covered, indexed], [starts.length, starts.length]);
  });

  test(`text samples ${how}, at twice the bytes covered, each give a cue at their own time from the packets`, async () => {
    const { container } = filmOf([textTrack(size, starts)], media);
    const { kind, value } = await packetCues(container, starts.length);
    assert.equal(kind, "result");
    assert.deepEqual(value.cues.map(placed), expected);
  });

  test(`text samples ${how} are refused with one sample more`, async () => {
    const stated = size * (starts.length + 1);
    await assertRefused(filmOf([textTrack(size, [...starts, 0])], media), stated, media.length);
  });
}

for (const size of [3, 30_000]) {
  test(`a walk of texts of ${size} bytes stated twice reads twice the bytes covered, whatever their number`, async () => {
    for (const samples of [16, 256]) {
      const { container } = filmOf([textTrack(size, repeated(samples / 2, size))], Buffer.concat(upTo(samples / 2).map(() => textOf(size))));
      const { cues, reads } = await walkOf(container);
      assert.equal(cues.length, samples);
      assert.equal(reads.reduce((sum, [start, end]) => sum + end - start + 1, 0), samples * size);
    }
  });
}

test("a text sample read in one walk is not read again in the next, and one at the same text is", async () => {
  // Two samples of the first text, one of the second; a walk holds the first text, a later one both.
  const { container } = filmOf([textTrack(3, [0, 3, 0])], Buffer.concat([textOf(3), textOf(3, "b")]));
  const progress = {};
  const first = await walkOf(container, { ranges: [[MEDIA, MEDIA + 4]], progress });
  assert.deepEqual(first.cues.map(placed), [[0, 1, "a"], [2, 3, "a"]]);
  const second = await walkOf(container, { ranges: [[MEDIA, MEDIA + 5]], progress });
  assert.deepEqual(second.cues.map(placed), [[1, 2, "b"]]);
  assert.deepEqual([second.reads, second.covered], [[[MEDIA + 3, MEDIA + 5]], 3]);
});

test("the text samples of a track are found by their number among those that hold a text", async () => {
  const media = Buffer.concat(["a", "b", "c", "d", "e"].map(letter => textOf(3, letter)));
  for (const track of [
    { ...TEXT, times: [[5, 1000]], size: 3, perChunk: [[1, 2], [3, 1]], chunks: [MEDIA, MEDIA + 9, MEDIA + 6] },
    { ...TEXT, times: [[7, 1000]], sizes: [3, 2, 3, 0, 3, 2, 3], perChunk: [[1, 1]], chunks: [0, 3, 3, 6, 6, 9, 9].map(at => MEDIA + at) }
  ]) {
    const { container } = filmOf([track], media);
    const { samples } = (await container.readSubtitlePlan()).tracks[0], all = [...samples];
    assert.equal(samples.length, track.size ? 5 : 4);
    assert.deepEqual(upTo(samples.length + 1).map(at => samples.at(at)), [...all, undefined]);
    assert.deepEqual([samples.at(-1), samples.at(-samples.length - 1), samples[1]], [all.at(-1), undefined, all[1]]);
    assert.deepEqual(samples.map(({ offset }) => offset), all.map(({ offset }) => offset));
  }
});

test("whether the text of a track is read is decided once", async () => {
  const { container } = filmOf([textTrack(3, repeated(20, 3, 3))], Buffer.concat(upTo(20).map(() => textOf(3))));
  const { samples } = (await container.readSubtitlePlan()).tracks[0];
  const refusals = upTo(2).map(() => { try { return [...samples]; } catch (error) { return error; } });
  assert.match(refusals[0].message, /\b180\b/);
  assert.equal(refusals[1], refusals[0]);
});

// ---------------------------------------------------------------------------------------------------------------
// The work of a walk
// ---------------------------------------------------------------------------------------------------------------

/** How many samples a walk asks for when ten of `count` are held. */
async function askedOf(count) {
  const track = { ...TEXT, times: [[count, 1]], size: 3, perChunk: [[1, count]], chunks: [MEDIA] };
  const { container } = filmOf([track], steppedText(100), MEDIA + 3 * count);
  const plan = await container.readSubtitlePlan();
  const ranges = [[MEDIA + 30, MEDIA + 59]];
  let questions = 0, reads = 0;
  const { found } = await container.readHeldCues(plan, plan.tracks[0], {}, { ranges, portionBytes: Infinity, wantedSeconds: () => [],
    isHeld: (start, end) => { questions++; return start >= ranges[0][0] && end <= ranges[0][1]; },
    read: (start, end) => { reads++; return container.readRange(start, end); } });
  assert.deepEqual(found.get(3).map(cue => cue.startSeconds), upTo(10).map(at => (10 + at) / 1000));
  return { questions, reads };
}

test("a walk asks for the samples whose bytes are held, whatever number the track states", async () => {
  const few = await askedOf(10_000);
  assert.equal(few.reads, 10);
  assert.deepEqual(await askedOf(160_000), few);
  assert.ok(few.questions <= 10, `${few.questions} questions for ten samples`);
});

// ---------------------------------------------------------------------------------------------------------------
// Layouts that stay accepted
// ---------------------------------------------------------------------------------------------------------------

test("a thousand empty text samples at one address, each in a chunk of its own, refuse nothing", async () => {
  const { container } = filmOf([textTrack(2, upTo(1000).map(() => 0))], Buffer.alloc(2));
  const input = (await container.readPacketIndex()).inputFor({ trackId: 3, from: 0, to: 1000 });
  assert.equal(input.kind, "result");
  assert.deepEqual((await walkOf(container)).cues, []);
});

test("empty text samples whose sizes are stated share a place with a text", async () => {
  const track = { ...TEXT, times: [[9, 1000]], sizes: [3, 2, 0, 2, 2, 0, 2, 2, 3], perChunk: [[1, 1]],
    chunks: [0, 0, 0, 0, 0, 0, 0, 0, 3].map(start => MEDIA + start) };
  const { container } = filmOf([track], Buffer.concat([textOf(3), textOf(3, "b")]));
  assert.deepEqual((await walkOf(container)).cues.map(placed), [[0, 1, "a"], [8, 9, "b"]]);
  assert.equal((await container.readPacketIndex()).inputFor({ trackId: 3, from: 0, to: 9 }).kind, "result");
});

test("an interval of text may hold more samples than bytes while its track is within twice", async () => {
  const track = { ...TEXT, times: [[5, 1000]], sizes: [3, 3, 3, 3, 12], perChunk: [[1, 1]], chunks: [0, 0, 0, 0, 3].map(start => MEDIA + start) };
  const { container } = filmOf([track], Buffer.concat([textOf(3), textOf(12, "b")]));
  const { kind, value } = await packetCues(container, 4);
  assert.equal(kind, "result");
  assert.deepEqual(value.cues.map(placed), upTo(4).map(at => [at, at + 1, "a"]));
});

test("interleaved tracks, gaps, chunks out of file order, samples of two tracks and an edit list refuse nothing", async () => {
  const media = Buffer.concat(["a", "b", "c", "d"].map(letter => Buffer.concat([textOf(5, letter), Buffer.alloc(15)])));
  const { container } = filmOf([
    textTrack(5, [60, 20, 0, 40], { edits: [[500, -1], [4000, 0]] }),
    { ...textTrack(5, [0, 20]), id: 4 },
    { id: 2, kind: "audio", times: [[40, 100]], size: 2, perChunk: [[1, 10]], chunks: [5, 25, 5, 45].map(start => MEDIA + start) }
  ], media);
  const index = await container.readPacketIndex();
  assert.deepEqual([1, 2, 3, 4].map(id => index.inputFor({ trackId: id, from: 0, to: 100, endsWithSource: true }).kind),
    ["result", "result", "result", "result"]);
  assert.deepEqual([...index.inputFor({ trackId: 3, from: 0, to: 100 }).packets].map(packet => packet.pts), [0.5, 1.5, 2.5, 3.5]);
  assert.deepEqual((await walkOf(container)).cues.map(cue => cue.text), ["ddd", "bbb", "aaa", "ccc"]);
  assert.deepEqual((await walkOf(container, { trackNumber: 4 })).cues.map(cue => cue.text), ["aaa", "bbb"]);
});
