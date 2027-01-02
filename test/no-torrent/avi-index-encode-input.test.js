/**
 * @file FFmpeg makes a piece from an input that holds the first parts of an OpenDML index (torrent-tv/meta#503, OpenSpec change
 * `ttv-503-avi-index-together`): the super index it is answered states the parts the input holds, so it asks for no other, and what it makes is
 * what it makes from the whole file.
 *
 * The product's `EncodeInputs`, containers, command and input route are the real ones, over an AVI that FFmpeg made and this test wrote again with an
 * index in parts. Loopback HTTP only; no torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import ffmpegBin from "ffmpeg-static";

import { admitOriginalInput } from "../../services/encode/OriginalInput.js";
import { buildOriginalCommand } from "../../services/encode/source-command.js";
import { openCompletedInputFile } from "../../services/torrent/worker/completed-input-file.js";
import { FILM, inputServer, inputsOf, outputOf } from "./helpers/avi-encode-inputs.js";
import { fmp4Format } from "./helpers/closed-piece.js";
import { within } from "./helpers/wait.js";
import { bitmapFormat, dividedInto, openDmlAvi, partsNeeded, partsOf, rangesOf, readerOf, streamsOfAvi, waveFormat } from "./helpers/open-dml-avi.js";

/** BACKSTOP: only a regression that never ends reaches it. */
const LIMIT = { timeout: 60_000 };
const SECONDS = 64;
/** Eight seconds each: the first covers the piece 0-4 s and FFmpeg's stream search. */
const PARTS = 8;

function ffmpeg(args) {
  const made = spawnSync(ffmpegBin, ["-v", "error", ...args], { windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  assert.equal(made.status, 0, String(made.stderr));
  return made.stdout;
}

const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv503-avi-"));
test.after(() => fs.rm(directory, { recursive: true, force: true }));

/** The AVI as FFmpeg's muxer writes it, with the index of the 1.0 format. */
const plain = await (async () => {
  const file = path.join(directory, "plain.avi");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25", "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*(300*t+20*t*t)):s=48000", "-t", String(SECONDS),
    "-c:v", "mpeg4", "-vtag", "XVID", "-bf", "0", "-g", "25", "-q:v", "5", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "avi", file]);
  return fs.readFile(file);
})();

const filmInParts = (options = {}, more = []) => openDmlAvi([...streamsOfAvi(plain, dividedInto(PARTS)), ...more], options);

/** A text stream of one line a second, with an index of two parts of its own. */
const TEXT = { kind: "txts", scale: 1, rate: 1, format: Buffer.alloc(0), parts: [32, 32],
  packets: Array.from({ length: SECONDS }, (_, at) => ({ data: Buffer.from(`line ${at}\0`) })) };

/** One piece of an output made by FFmpeg from an input, and the reads it was refused. */
async function made(t, { input, output, index, readThroughCache }) {
  input.runTag = "avi";
  const { baseUrl, refused } = await inputServer(t, () => input);
  const where = await fs.mkdtemp(path.join(directory, "run-"));
  const { args } = buildOriginalCommand({ admittedInput: input, inputToken: 1, baseUrl, output: {}, segmentFormat: fmp4Format, segmentDurationSec: 4,
    videoEncoder: { buildVideoArgs: () => ["-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-bf", "0"] },
    transcodeVideo: true, transcodeAudio: true, audioOnly: false, audioSeparate: false, keyframes: null, timeline: output.timeline,
    startIndex: index, readThroughCache });
  const child = spawn(ffmpegBin, args, { cwd: where, stdio: ["ignore", "ignore", "pipe", "ignore"], windowsHide: true });
  t.after(() => { child.kill("SIGKILL"); });
  let said = "";
  child.stderr.on("data", chunk => { said += chunk; });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  assert.equal(code, 0, said);
  const piece = path.join(where, `making-avi-${String(index).padStart(5, "0")}.mp4`);
  const hashes = map => String(ffmpeg(["-i", piece, "-map", map, "-f", "framemd5", "-"])).split("\n").filter(line => line && !line.startsWith("#"));
  return { args, refused, pictures: hashes("0:v:0"), sound: hashes("0:a:0") };
}

/** An input of the whole file, which FFmpeg reads with the whole index. */
const wholeInput = (film, output, index, selections) => admitOriginalInput({ reserve: async () => () => {},
  /* test-double: {"collaborator":"the torrent store's readRanges port","reason":"unsafe-external","evidence":"the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"held ranges are answered with the file's bytes"} */
  readRanges: async (_source, ranges) => ranges.map(([start, end]) => film.bytes.subarray(start, end + 1)),
  sources: [{ sourceKey: FILM, fileIndex: 0, timeShiftSeconds: 0, input: { original: true, demuxer: "avi", streamSearchSeconds: 5,
    from: output.timeline.published[index], to: output.timeline.published[index + 1], fileLength: film.bytes.length, ranges: [[0, film.bytes.length - 1]], selections } }] });

test("the first answer to the input of segment 0 names the first part of every picture and sound stream", LIMIT, async () => {
  const film = filmInParts({ gap: 64 * 1024 }, [TEXT]);
  const { inputs, answers } = inputsOf(film, readerOf(film, { missing: film.streams.flatMap(stream => stream.parts) }));
  assert.equal(await inputs.acquire(outputOf(SECONDS), 0, 0), null);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].kind, "needs-ranges");
  assert.deepEqual(answers[0].ranges, rangesOf(film.streams.filter(stream => stream.kind !== "txts").map(stream => stream.parts[0]), 64 * 1024));
});

/** The bytes of a film whose super indexes state these numbers of parts. */
function stating(film, counts) {
  const bytes = Buffer.from(film.bytes);
  film.inUse.forEach((at, id) => bytes.writeUInt32LE(counts[id], at));
  return bytes;
}

async function answered(baseUrl, start, end) {
  const response = await fetch(`${baseUrl}/encode-input/1/0`, { headers: { Range: `bytes=${start}-${end}` } });
  assert.equal(response.status, 206);
  return Buffer.from(await response.arrayBuffer());
}

/** The film whole on disk, as the torrent's store gives it. */
async function onDisk(film) {
  const file = path.join(directory, `whole-${film.bytes.length}.avi`);
  await fs.writeFile(file, film.bytes);
  return () => openCompletedInputFile({ path: file, length: film.bytes.length }, () => {});
}

for (const [what, { index, readThroughCache, disk }] of [
  ["segment 0, through FFmpeg's cache", { index: 0, readThroughCache: true }],
  ["segment 0, without the cache", { index: 0, readThroughCache: false }],
  ["segment 0, from a file whole on disk", { index: 0, readThroughCache: true, disk: true }],
  ["a segment seeked to while the index is partial, through the cache", { index: 6, readThroughCache: true }],
  ["a segment seeked to while the index is partial, without the cache", { index: 6, readThroughCache: false }]
]) test(`FFmpeg makes from the first parts of the index what it makes from the whole file: ${what}`, LIMIT, async t => {
  const film = filmInParts();
  const before = Buffer.from(film.bytes);
  const output = outputOf(SECONDS);
  const interval = { from: index * 4, to: index * 4 + 4 };
  const reader = readerOf(film, { missing: disk ? [] : partsOf(film) });
  const { ready } = inputsOf(film, reader, disk ? { openWholeFile: await onDisk(film) } : {});
  const input = await ready(output, index);
  t.after(() => input.release());
  const needed = partsNeeded(film, interval);
  if (index === 0) assert.deepEqual([...needed.values()], [1, 1], "the film's first parts cover segment 0");
  for (const stream of film.streams) {
    assert.deepEqual(reader.readsOf(stream.parts.at(-1)), [], `the last part of stream ${stream.id} is not asked for`);
  }
  const run = await made(t, { input, output, index, readThroughCache });
  assert.equal(run.args.some(arg => arg.startsWith("cache:")), readThroughCache && !disk);
  assert.deepEqual(run.refused, [], "no read is refused");
  const whole = await wholeInput(film, output, index, input.sources[0].input.selections);
  t.after(() => whole.release());
  const expected = await made(t, { input: whole, output, index, readThroughCache });
  assert.ok(expected.pictures.length >= 99 && expected.sound.length > 100, "the whole file gives four seconds of both");
  assert.deepEqual(run.pictures, expected.pictures);
  assert.deepEqual(run.sound, expected.sound);
  assert.ok(film.bytes.equals(before), "the bytes the input was made from are unchanged");
});

test("two live inputs of one file are each answered their own number of parts, and share the header's bytes", LIMIT, async t => {
  const film = filmInParts();
  const output = outputOf(SECONDS);
  const { ready } = inputsOf(film, readerOf(film, { missing: partsOf(film) }));
  const held = [];
  for (const index of [0, 4]) held.push(await ready(output, index));
  t.after(() => held.forEach(input => input.release()));
  assert.deepEqual([...partsNeeded(film, { from: 16, to: 20 }).values()], [3, 3]);
  assert.ok(held[1].sharedBytes > film.movi, "the header was not copied a second time");
  const [first, second] = held;
  for (const [input, count] of [[first, 1], [second, 3], [first, 1]]) {
    const { baseUrl } = await inputServer(t, () => input);
    assert.ok((await answered(baseUrl, 0, film.movi - 1)).equals(stating(film, [count, count]).subarray(0, film.movi)), `${count} part(s)`);
  }
});

test("the super index of a text stream is answered with no part", LIMIT, async t => {
  const film = filmInParts({}, [TEXT]);
  const output = outputOf(SECONDS);
  const reader = readerOf(film, { missing: film.streams.flatMap(stream => stream.parts) });
  const input = await inputsOf(film, reader).ready(output, 0);
  t.after(() => input.release());
  const { baseUrl } = await inputServer(t, () => input);
  assert.ok((await answered(baseUrl, 0, film.movi - 1)).equals(stating(film, [1, 1, 0]).subarray(0, film.movi)));
  const run = await made(t, { input, output, index: 0, readThroughCache: false });
  assert.deepEqual(run.refused, []);
  const whole = await wholeInput(film, output, 0, input.sources[0].input.selections);
  t.after(() => whole.release());
  const expected = await made(t, { input: whole, output, index: 0, readThroughCache: false });
  assert.deepEqual([run.pictures, run.sound], [expected.pictures, expected.sound]);
});

/** Where a file's own reader ends one chunk and begins the next (`completed-input-file.js`). */
const DISK_CHUNK = 64 * 1024;

for (const disk of [false, true]) {
  test(`a number of parts that lies in two reads is answered right in both, ${disk ? "from a file on disk" : "from memory"}`, LIMIT, async t => {
    // The header is longer than a chunk of the file's reader, so one answer can end a chunk inside the number.
    const film = filmInParts({ headerJunk: DISK_CHUNK });
    const { ready } = inputsOf(film, readerOf(film, { missing: disk ? [] : partsOf(film) }), disk ? { openWholeFile: await onDisk(film) } : {});
    const input = await ready(outputOf(SECONDS), 0);
    t.after(() => input.release());
    const { baseUrl } = await inputServer(t, () => input);
    const expected = stating(film, [1, 1]);
    for (const at of film.inUse) {
      for (const split of [0, 1, 2, 3, 4]) {
        const halves = [await answered(baseUrl, at - 9, at + split - 1), await answered(baseUrl, at + split, at + 12)];
        assert.ok(Buffer.concat(halves).equals(expected.subarray(at - 9, at + 13)), `split after ${split} bytes`);
        const start = at + split - DISK_CHUNK;
        assert.ok((await answered(baseUrl, start, at + 20)).equals(expected.subarray(start, at + 21)), `a chunk that ends after ${split} bytes`);
      }
      // A read inside the number, and one of a single byte before it and after it.
      for (const [start, end] of [[at + 1, at + 2], [at - 1, at + 4]]) {
        assert.ok((await answered(baseUrl, start, end)).equals(expected.subarray(start, end + 1)), `${start - at} to ${end - at} of the number`);
      }
    }
    assert.ok(film.bytes.equals(filmInParts({ headerJunk: DISK_CHUNK }).bytes), "the stored bytes are unchanged");
  });
}

test("an input is named apart from one of the same bytes that states another number of parts", LIMIT, async t => {
  const film = filmInParts();
  const input = await inputsOf(film, readerOf(film, { missing: partsOf(film) })).ready(outputOf(SECONDS), 0);
  t.after(() => input.release());
  const fingerprintOf = async edits => {
    const again = await admitOriginalInput({ reserve: async () => () => {},
      /* test-double: {"collaborator":"the torrent store's readRanges port","reason":"unsafe-external","evidence":"the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"held ranges are answered with the file's bytes"} */
      readRanges: async (_source, ranges) => ranges.map(([start, end]) => film.bytes.subarray(start, end + 1)),
      sources: input.sources.map(source => ({ ...source, input: { ...source.input, edits } })) });
    again.release();
    return again.fingerprint;
  };
  const { edits } = input.sources[0].input;
  assert.ok(edits, "the input states what is answered otherwise than it is stored");
  assert.equal(await fingerprintOf(edits), input.fingerprint);
  assert.notEqual(await fingerprintOf(undefined), input.fingerprint);
});

/** The film with the picture's super index stated otherwise. */
const filmWithSuperIndexes = superIndexes => openDmlAvi(streamsOfAvi(plain, dividedInto(PARTS))
  .map(stream => stream.kind === "vids" ? { ...stream, superIndexes } : stream));

for (const [what, superIndexes, index, counts] of [
  // Segment 4 reads the first three parts.
  ["is two, of which the second begins inside what the input holds", [[0, 1], [2, 3, 4, 5, 6, 7]], 4, [2, 1]],
  ["is two, of which the input holds parts of the first alone", [[0, 1], [2, 3, 4, 5, 6, 7]], 0, [1, 0]]
]) test(`FFmpeg reads the parts the input holds where the super index ${what}`, LIMIT, async t => {
  const film = filmWithSuperIndexes(superIndexes);
  const output = outputOf(SECONDS);
  const input = await inputsOf(film, readerOf(film, { missing: partsOf(film) })).ready(output, index);
  t.after(() => input.release());
  const { baseUrl } = await inputServer(t, () => input);
  const header = await answered(baseUrl, 0, film.movi - 1);
  assert.deepEqual(film.inUseOf[0].map(at => header.readUInt32LE(at)), counts);
  const run = await made(t, { input, output, index, readThroughCache: false });
  assert.deepEqual(run.refused, []);
  const whole = await wholeInput(film, output, index, input.sources[0].input.selections);
  t.after(() => whole.release());
  const expected = await made(t, { input: whole, output, index, readThroughCache: false });
  assert.ok(expected.pictures.length >= 99);
  assert.deepEqual([run.pictures, run.sound], [expected.pictures, expected.sound]);
});

test("the super index of a text stream is answered with no part also when all its entries are empty", LIMIT, async t => {
  const film = filmInParts({}, [{ ...TEXT, superIndexes: [[null, null]] }]);
  const input = await inputsOf(film, readerOf(film)).ready(outputOf(SECONDS), 0);
  t.after(() => input.release());
  const { baseUrl } = await inputServer(t, () => input);
  assert.equal((await answered(baseUrl, 0, film.movi - 1)).readUInt32LE(film.inUse[2]), 0);
});

test("an input of the whole index states no number otherwise, empty entries after the last part included", LIMIT, async t => {
  const film = filmWithSuperIndexes([[0, 1, 2], [3, 4, 5, 6, 7, null, null]]);
  const input = await inputsOf(film, readerOf(film)).ready(outputOf(SECONDS), 15);
  t.after(() => input.release());
  assert.deepEqual(input.sources[0].input.edits, []);
  const { baseUrl } = await inputServer(t, () => input);
  assert.ok((await answered(baseUrl, 0, film.movi - 1)).equals(film.bytes.subarray(0, film.movi)));
});

test("an answer from a file on disk that the reader leaves lets the file go", LIMIT, async () => {
  const film = filmInParts();
  const openWholeFile = await onDisk(film);
  let letGo;
  const input = await inputsOf(film, readerOf(film), { openWholeFile: async () => {
    const file = await openWholeFile();
    letGo = file.closed;
    return file;
  } }).ready(outputOf(SECONDS), 0);
  const { stream } = input.read(0, 0, film.bytes.length - 1, true);
  // The answer has begun and its number of parts is part of it.
  await new Promise((resolve, reject) => { stream.once("readable", resolve); stream.once("error", reject); });
  stream.on("error", () => {});
  stream.destroy();
  void input.release();
  await within(letGo, 10_000, "the file to be closed");
});

test("an input of the whole index changes no byte", LIMIT, async t => {
  const film = filmInParts();
  const input = await inputsOf(film, readerOf(film)).ready(outputOf(SECONDS), 15);
  t.after(() => input.release());
  const { baseUrl } = await inputServer(t, () => input);
  assert.ok((await answered(baseUrl, 0, film.movi - 1)).equals(film.bytes.subarray(0, film.movi)));
});

// ---- AC-9 ---------------------------------------------------------------------------------------------------------------

const readyLines = lines => lines.filter(line => /^encode input #\d+\.\.#\d+ of .*: ready /.test(line));

test("the line of a ready input ends with how many of the index parts it holds", LIMIT, async t => {
  // 37 parts of 8 s in each of two streams, as the field's film has 74.
  const seconds = 37 * 8;
  const film = openDmlAvi([
    { kind: "vids", handler: "XVID", scale: 1, rate: 25, format: bitmapFormat("XVID"), parts: Array.from({ length: 37 }, () => 200),
      packets: Array.from({ length: seconds * 25 }, (_, at) => ({ data: Buffer.alloc(300, 5), keyframe: at % 25 === 0 })) },
    { kind: "auds", scale: 1, rate: 1000, sampleSize: 4, unitsOf: length => length / 4, parts: Array.from({ length: 37 }, () => 160),
      format: waveFormat({ tag: 1, rate: 1000, bytesPerSecond: 4000, blockAlign: 4, bits: 16 }),
      packets: Array.from({ length: seconds * 20 }, () => ({ data: Buffer.alloc(200, 6) })) }
  ]);
  assert.deepEqual([...partsNeeded(film, { from: 0, to: 4 }).values()], [1, 1]);
  const { ready, lines } = inputsOf(film, readerOf(film, { missing: partsOf(film) }));
  const input = await ready(outputOf(seconds), 0);
  t.after(() => input.release());
  assert.equal(readyLines(lines).length, 1);
  assert.ok(readyLines(lines)[0].endsWith(", index parts 2 of 74"), readyLines(lines)[0]);
  const last = await ready(outputOf(seconds), 73);
  t.after(() => last.release());
  assert.ok(readyLines(lines)[1].endsWith(", index parts 74 of 74"), readyLines(lines)[1]);
});

test("the line of a ready input counts the parts it states, not those held, and none of a text stream", LIMIT, async t => {
  const film = filmInParts({}, [TEXT]);
  const { ready, lines } = inputsOf(film, readerOf(film, { missing: film.streams.flatMap(stream => stream.parts) }));
  const count = partsOf(film).length;
  for (const [index, stated] of [[4, 6], [0, 2]]) {
    const input = await ready(outputOf(SECONDS), index);
    t.after(() => input.release());
    assert.ok(readyLines(lines).at(-1).endsWith(`, index parts ${stated} of ${count}`), readyLines(lines).at(-1));
  }
});

test("the line of a ready input of several pieces counts the parts the whole stretch needs", LIMIT, async t => {
  const film = filmInParts();
  // A file whole on disk is read to the last piece asked for.
  const { inputs, lines } = inputsOf(film, readerOf(film), { openWholeFile: await onDisk(film) });
  const input = await inputs.acquire(outputOf(SECONDS), 1, 11);
  t.after(() => input.release());
  assert.ok(input.to > input.from, "the input holds more than one piece");
  const sumFor = to => [...partsNeeded(film, { from: 4, to }).values()].reduce((sum, count) => sum + count, 0);
  assert.ok(sumFor(4 * (input.to + 1)) > sumFor(8), "the stretch needs more parts than its first piece");
  assert.ok(readyLines(lines)[0].endsWith(`, index parts ${sumFor(4 * (input.to + 1))} of ${partsOf(film).length}`), readyLines(lines)[0]);
});

test("the line of a ready input of the sound alone ends with the index parts too", LIMIT, async t => {
  const film = filmInParts();
  const { ready, lines } = inputsOf(film, readerOf(film, { missing: partsOf(film) }));
  const output = { ...outputOf(SECONDS, { key: "film:sound" }), spec: { audio: { fileIndex: 0, trackIndex: 0, transcode: true } } };
  const input = await ready(output, 0);
  t.after(() => input.release());
  assert.equal(readyLines(lines).length, 1);
  const [, stated, count] = /, index parts (\d+) of (\d+)$/.exec(readyLines(lines)[0]) ?? assert.fail(readyLines(lines)[0]);
  assert.equal(Number(count), partsOf(film).length);
  assert.ok(Number(stated) >= 1 && Number(stated) <= 2, `${stated}: the first part of the sound, with or without the picture's`);
});

test("the line of an input of an AVI without index parts does not speak of them", LIMIT, async t => {
  const film = { bytes: plain };
  const { ready, lines } = inputsOf(film, readerOf(film));
  const input = await ready(outputOf(SECONDS), 0);
  t.after(() => input.release());
  assert.equal(readyLines(lines).length, 1);
  assert.ok(!readyLines(lines)[0].includes("index parts"));
});
