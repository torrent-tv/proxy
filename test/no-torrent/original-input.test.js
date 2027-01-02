import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { admitOriginalInput } from "../../services/encode/OriginalInput.js";
import { handleEncodeInputGet } from "../../routes/encode-input/get.js";
import { buildOriginalCommand } from "../../services/encode/source-command.js";
import { openCompletedInputFile } from "../../services/torrent/worker/completed-input-file.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { checkedReply } from "./helpers/problem-answers.js";

const sources = [{ sourceKey: "source", fileIndex: 3, timeShiftSeconds: 0, input: {
  original: true, demuxer: "matroska", fileLength: 20, ranges: [[0, 3], [10, 13]], selections: [{ track: { type: "audio" }, index: 1 }]
} }];

// The file those ranges are read from: "abcd" at 0, "klmn" at 10.
const FILE = "abcd??????klmn??????";
const readFile = (content = FILE) => async (_source, list) => list.map(([start, end]) => Buffer.from(content.slice(start, end + 1)));

test("original input retains exact file offsets and releases its allowance once", async () => {
  let released = 0;
  const input = await admitOriginalInput({ sources, reserve: async bytes => {
    assert.equal(bytes, 8);
    return () => released++;
  }, readRanges: readFile() });
  assert.equal((await input.read(3, 10, 12)).bytes.toString(), "klm");
  assert.equal((await input.read(3, 1, 2)).bytes.toString(), "bc");
  assert.equal(input.read(3, 3, 10), null, "a missing gap cannot be served or waited on");
  assert.equal(input.read(4, 0, 1), null);
  input.release();
  input.release();
  assert.equal(input.read(3, 0, 1), null);
  assert.equal(released, 1);
});

test("missing input and an incomplete available-only answer return their reservation", async () => {
  let released = 0;
  const reserve = async () => () => released++;
  assert.equal((await admitOriginalInput({ sources, reserve, readRanges: async () => null })).kind, "needs-bytes");
  await assert.rejects(admitOriginalInput({ sources, reserve, readRanges: async () => [Buffer.from("a"), Buffer.from("b")] }), /incomplete/);
  assert.equal(released, 2);
});

/** The sources with "B" in place of the byte at 1, inside the first range, and "Z" at 15, outside both ranges. */
const edited = [{ ...sources[0], input: { ...sources[0].input, edits: [{ start: 1, bytes: Buffer.from("B") }, { start: 15, bytes: Buffer.from("Z") }] } }];

async function textOf(answer) {
  if (!answer.stream) return answer.bytes.toString();
  return Buffer.concat(await answer.stream.toArray()).toString();
}

test("an answer from a file whole on disk runs on past its range to where the read was asked to, up to the file's end", { timeout: 30_000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv503-input-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const name = path.join(directory, "film");
  await fs.writeFile(name, FILE);
  const file = await openCompletedInputFile({ path: name, length: FILE.length }, () => {});
  const input = await admitOriginalInput({ sources: edited, reserve: async () => () => {},
    readRanges: () => assert.fail("a file whole on disk is not copied"), files: new Map([[3, file]]) });
  for (const [asked, end, text] of [[11, 11, "aBcd??????kl"], [19, 19, "aBcd??????klmn?Z????"], [99, 19, "aBcd??????klmn?Z????"]]) {
    const answer = input.read(3, 0, asked, true);
    assert.deepEqual({ end: answer.end, text: await textOf(answer) }, { end, text }, `asked up to ${asked}`);
  }
  await input.release();
});

test("an answer for a file not whole on disk stops at the end of its range", async () => {
  const input = await admitOriginalInput({ sources: edited, reserve: async () => () => {}, readRanges: readFile() });
  await input.whole;
  const answer = input.read(3, 0, 19, true);
  assert.deepEqual({ end: answer.end, text: await textOf(answer) }, { end: 3, text: "aBcd" });
  input.release();
});

function reply() {
  return checkedReply({ status: 200, headers: {}, code(status) { this.status = status; return this; },
    header(name, value) { this.headers[name] = value; return this; }, send(body) { this.body = body; return this; } });
}

test("the local HTTP reader refuses missing bytes and remote callers", async () => {
  const input = await admitOriginalInput({ sources, reserve: async () => () => {},
    readRanges: readFile() });
  const req = { raw: { socket: { remoteAddress: "127.0.0.1" } }, method: "GET",
    params: { token: "1", fileIndex: "3" }, headers: { range: "bytes=10-12" } };
  const deps = { inputOf: () => input };
  const ok = await handleEncodeInputGet(req, reply(), deps);
  assert.equal(ok.status, 206);
  assert.equal(ok.headers["Content-Range"], "bytes 10-12/20");
  assert.equal(ok.body.toString(), "klm");
  req.headers.range = "bytes=10-";
  const partial = await handleEncodeInputGet(req, reply(), deps);
  assert.equal(partial.status, 206);
  assert.equal(partial.headers["Content-Range"], "bytes 10-13/20");
  assert.equal(partial.body.toString(), "klmn");
  req.headers.range = "bytes=4-10";
  assert.equal((await handleEncodeInputGet(req, reply(), deps)).status, 503);
  req.raw.socket.remoteAddress = "192.168.1.2";
  assert.equal((await handleEncodeInputGet(req, reply(), deps)).status, 403);
  input.release();
});

test("original FFmpeg commands retain the audio track and published segment number", () => {
  const command = buildOriginalCommand({ admittedInput: { sources, runTag: "121r1" },
    timeline: { published: Array.from({ length: 123 }, (_, index) => index === 122 ? 860.027 : index * 850.017 / 121),
      cutGrid: "keyframe", sourceStartOf: () => 850.017 },
    startIndex: 121, inputToken: 1, baseUrl: "http://127.0.0.1:9090", audioOnly: true,
    audioSeparate: false, transcodeAudio: true, transcodeVideo: false,
    output: {}, videoEncoder: {}, segmentFormat: fmp4Format, segmentDurationSec: 10 });
  assert.ok(command.args.includes("cache:http://127.0.0.1:9090/encode-input/1/3"));
  // Where no read through FFmpeg's cache has worked, the input is read directly.
  const direct = buildOriginalCommand({ admittedInput: { sources, runTag: "121r1" },
    timeline: { published: Array.from({ length: 123 }, (_, index) => index === 122 ? 860.027 : index * 850.017 / 121),
      cutGrid: "keyframe", sourceStartOf: () => 850.017 },
    startIndex: 121, inputToken: 1, baseUrl: "http://127.0.0.1:9090", audioOnly: true,
    audioSeparate: false, transcodeAudio: true, transcodeVideo: false, readThroughCache: false,
    output: {}, videoEncoder: {}, segmentFormat: fmp4Format, segmentDurationSec: 10 });
  assert.ok(direct.args.includes("http://127.0.0.1:9090/encode-input/1/3"));
  assert.ok(!direct.args.some(arg => arg.startsWith("cache:")));
  assert.ok(command.args.includes("0:a:1?"));
  assert.equal(command.args[command.args.indexOf("-segment_start_number") + 1], "121");
  assert.equal(command.args[command.args.indexOf("-to") + 1], "860.027");
  assert.equal(command.args.includes("pipe:0"), false);
});

test("an original input is named by its source and ranges, not by hashing its bytes (torrent-tv/meta#178)", async () => {
  const admit = async (candidate, buffers) => admitOriginalInput({ sources: candidate, reserve: async () => () => {},
    readRanges: async (_source, list) => list.map(([start]) => buffers.find(buffer => buffer.start === start).bytes) });
  const at = (start, text) => ({ start, bytes: Buffer.from(text) });
  const first = await admit(sources, [at(0, "abcd"), at(10, "klmn")]);
  const same = await admit(structuredClone(sources), [at(0, "wxyz"), at(10, "0123")]);
  const otherRange = structuredClone(sources);
  otherRange[0].input.ranges[1] = [11, 14];
  const ranged = await admit(otherRange, [at(0, "abcd"), at(11, "lmno")]);
  const otherFile = structuredClone(sources);
  otherFile[0].fileIndex = 4;
  const filed = await admit(otherFile, [at(0, "abcd"), at(10, "klmn")]);
  assert.equal(first.fingerprint, same.fingerprint, "the bytes of one identity are not read to name it");
  assert.notEqual(first.fingerprint, ranged.fingerprint);
  assert.notEqual(first.fingerprint, filed.fingerprint);
  for (const input of [first, same, ranged, filed]) input.release();
});

/** The address an original run reads, and whether it states how far ahead it reads on instead of asking. */
function shortSeekOf({ wholeOnDisk, readThroughCache }) {
  const { args } = buildOriginalCommand({ admittedInput: { sources, runTag: "1r1", wholeOnDisk: () => wholeOnDisk },
    timeline: { published: [0, 10, 20], cutGrid: "keyframe", sourceStartOf: () => 0 },
    startIndex: 0, inputToken: 1, baseUrl: "http://127.0.0.1:9090", audioOnly: true, audioSeparate: false, transcodeAudio: true,
    transcodeVideo: false, readThroughCache, output: {}, videoEncoder: {}, segmentFormat: fmp4Format, segmentDurationSec: 10 });
  const at = args.indexOf("-short_seek_size");
  return { input: args[args.indexOf("-i") + 1], shortSeek: at < 0 ? null : args[at + 1] };
}

const ADDRESS = "http://127.0.0.1:9090/encode-input/1/3";

test("a run that reads directly a file not whole on disk states a short seek size of 1", () => {
  assert.deepEqual(shortSeekOf({ wholeOnDisk: false, readThroughCache: false }), { input: ADDRESS, shortSeek: "1" });
});

test("a run that reads a file whole on disk states no short seek size", () => {
  for (const readThroughCache of [true, false]) {
    assert.deepEqual(shortSeekOf({ wholeOnDisk: true, readThroughCache }), { input: ADDRESS, shortSeek: null });
  }
});

test("a run that reads through FFmpeg's cache states no short seek size", () => {
  assert.deepEqual(shortSeekOf({ wholeOnDisk: false, readThroughCache: true }), { input: `cache:${ADDRESS}`, shortSeek: null });
});
