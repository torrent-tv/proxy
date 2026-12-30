/**
 * @file The start, the length and the end a file states are countable in whole
 * microseconds, or the file is answered as one that cannot be read
 * (torrent-tv/meta#588, OpenSpec change `stated-duration`, section 1).
 *
 * Every file is a few hundred bytes built here and read through the real
 * containers; the packet probe is a fake that answers the records `ffprobe`
 * prints. No process and no torrent: a refusal comes before any work that
 * follows the length.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { logger } from "../../utils/logger.js";
import { blocksAt, cluster } from "./helpers/matroska-blocks.js";
import { buildMatroska } from "./helpers/matroska-file.js";
import { videoEntry } from "./helpers/matroska-tracks.js";
import { movieFragment } from "./helpers/mp4-fragments.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { assertProblem } from "./helpers/problem-answers.js";

/** The largest number of microseconds up to which every whole one is exact in a double. */
const LARGEST_MICROSECONDS = 2 ** 53;
const LARGEST_SECONDS = LARGEST_MICROSECONDS / 1e6;
/** The next double: whole numbers above 2^53 are two apart. */
const NEXT_MICROSECONDS = LARGEST_MICROSECONDS + 2;

const PICTURE = { id: 1, kind: "video", timescale: 25, durations: [[4, 1]] };

/** An MP4 of one picture track whose `mvhd` counts microseconds in 64 bits. */
const mp4 = (microseconds) => ({ bytes: movieFile({ movieTimescale: 1_000_000, movieVersion: 1, movieDuration: microseconds, tracks: [PICTURE] }) });

/** A Matroska film of one Cluster at 0 on a clock of one microsecond. */
const matroska = (microseconds) => ({ bytes: buildMatroska({ tracks: [videoEntry({ codecId: "V_VP8", defaultDuration: 40_000_000 })],
  clusters: [cluster({ ticks: 0, blocks: blocksAt([0]) })], cues: null, durationTicks: microseconds, timestampScaleNs: 1000 }).file });

/** A RIFF chunk: id, little-endian size, body. Every body here has an even length. */
function riff(id, ...parts) {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
const list = (type, ...parts) => riff("LIST", Buffer.from(type, "latin1"), ...parts);

/** An AVI whose picture stream states `length` frames of 4.194304 s, 2^22 microseconds. */
function avi(length) {
  const strh = Buffer.alloc(56);
  strh.write("vids", 0, "latin1");
  strh.writeUInt32LE(2 ** 22, 20);
  strh.writeUInt32LE(1_000_000, 24);
  strh.writeUInt32LE(length, 32);
  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0);
  strf.writeInt32LE(64, 4);
  strf.writeInt32LE(48, 8);
  strf.write("MJPG", 16, "latin1");
  return { bytes: riff("RIFF", Buffer.from("AVI ", "latin1"),
    list("hdrl", riff("avih", Buffer.alloc(56)), list("strl", riff("strh", strh), riff("strf", strf)))) };
}

/** An ASF header object: GUID, 64-bit size, payload. */
function asfObject(guid, payload) {
  const head = Buffer.alloc(24);
  head.write(guid, 0, "hex");
  head.writeBigUInt64LE(BigInt(24 + payload.length), 16);
  return Buffer.concat([head, payload]);
}

/** An ASF header of one soundtrack, its play duration in units of 100 ns and no preroll. */
function asf(microseconds) {
  const properties = Buffer.alloc(80);
  properties.writeBigUInt64LE(BigInt(microseconds) * 10n, 40);
  const stream = Buffer.alloc(54 + 18);
  stream.write("409e69f84d5bcf11a8fd00805f5c442b", 0, "hex");
  stream.writeUInt32LE(18, 40);
  stream.writeUInt16LE(1, 48);
  stream.writeUInt16LE(0x55, 54);
  stream.writeUInt16LE(2, 56);
  stream.writeUInt32LE(48_000, 58);
  const objects = [asfObject("a1dcab8c47a9cf118ee400c00c205365", properties), asfObject("9107dcb7b7a9cf118ee600c00c205365", stream)];
  const head = Buffer.alloc(30);
  head.write("3026b2758e66cf11a6d900aa0062ce6c", 0, "hex");
  head.writeBigUInt64LE(BigInt(30 + objects.reduce((sum, object) => sum + object.length, 0)), 16);
  head.writeUInt32LE(objects.length, 24);
  head[28] = 1;
  head[29] = 2;
  return { bytes: Buffer.concat([head, ...objects]) };
}

const PROBED_BYTES = 987_654;

/** A file no container of this proxy reads, and what the probe states of it, in the probe's own decimals. */
function probed({ duration, start = "0.000000" }) {
  const records = [
    { kind: "stream", index: "0", codec_type: "video", codec_name: "vp8", width: "64", height: "64", r_frame_rate: "10/1", has_b_frames: "0", start_time: start },
    { kind: "format", format_name: "other", start_time: start, duration }
  ];
  return { bytes: Buffer.alloc(PROBED_BYTES), probe: async () => ({ kind: "result", value: records }) };
}

const paramsOf = ({ bytes, probe }) => ({ sourceKey: "source", fileIndex: 0, label: "film", requestId: "request-one",
  fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1), ...(probe ? { probe } : {}) });

const mediaInfoOf = (file) => new ContainerOrchestrator().inspect(paramsOf(file), "media-info");

const refused = { kind: "terminal", reason: "media-read-failed" };
const outcomeOf = ({ kind, reason }) => ({ kind, reason });

/** Each format's file of the longest countable length and of the next length it can state. */
const FORMATS = [
  { name: "an MP4", last: () => mp4(LARGEST_MICROSECONDS), next: () => mp4(NEXT_MICROSECONDS) },
  { name: "a Matroska file", last: () => matroska(LARGEST_MICROSECONDS), next: () => matroska(NEXT_MICROSECONDS) },
  { name: "an AVI", last: () => avi(2 ** 31), next: () => avi(2 ** 31 + 1) },
  { name: "an ASF", last: () => asf(LARGEST_MICROSECONDS), next: () => asf(NEXT_MICROSECONDS) },
  { name: "a file read by ffprobe", last: () => probed({ duration: "9007199254.740992" }), next: () => probed({ duration: "9007199254.740994" }) }
];

for (const { name, last, next } of FORMATS) {
  test(`${name} of 2^53 microseconds has the length it states`, async () => {
    const result = await mediaInfoOf(last());
    assert.equal(result.kind, "result");
    assert.equal(result.value.durationSeconds, LARGEST_SECONDS);
  });

  test(`${name} one step longer than 2^53 microseconds cannot be read`, async () => {
    assert.deepEqual(outcomeOf(await mediaInfoOf(next())), refused);
  });
}

test("an MP4 length of 2^64 - 2 ticks is a stated one and cannot be read", async () => {
  assert.deepEqual(outcomeOf(await mediaInfoOf(mp4(2n ** 64n - 2n))), refused);
});

test("a file that cannot be read for its length is answered the same when asked again", async () => {
  const orchestrator = new ContainerOrchestrator();
  const params = paramsOf(mp4(NEXT_MICROSECONDS));
  const answers = [await orchestrator.inspect(params, "media-info"), await orchestrator.inspect(params, "media-info")];
  assert.deepEqual(answers.map(outcomeOf), [refused, refused]);
});

test("a start before zero that is past 2^53 microseconds cannot be read", async () => {
  assert.deepEqual(outcomeOf(await mediaInfoOf(probed({ start: "-9007199254.740994", duration: "10.000000" }))), refused);
});

test("a length past 2^53 microseconds cannot be read though its start before zero brings the end within it", async () => {
  assert.deepEqual(outcomeOf(await mediaInfoOf(probed({ start: "-10.000000", duration: "9007199260.000000" }))), refused);
});

test("an end past 2^53 microseconds cannot be read though the start and the length are within it", async () => {
  assert.deepEqual(outcomeOf(await mediaInfoOf(probed({ start: "9007199250.000000", duration: "10.000000" }))), refused);
});

test("a start before zero within 2^53 microseconds is read as stated", async () => {
  const result = await mediaInfoOf(probed({ start: "-9007199254.740992", duration: "10.000000" }));
  assert.equal(result.kind, "result");
  assert.equal(result.value.startTimeSeconds, -LARGEST_SECONDS);
});

/** Three samples of the longest 32-bit duration on a clock of one tick a second: 12 884 901 885 s. */
const LONG_SAMPLES = 0xffffffff;

test("a length taken from the sample tables is held to 2^53 microseconds too", async () => {
  const bytes = movieFile({ movieDuration: 0, tracks: [{ ...PICTURE, timescale: 1, durations: [[3, LONG_SAMPLES]] }] });
  const answer = await readPlaybackDeclarations(new ContainerOrchestrator(), paramsOf({ bytes }));
  assert.deepEqual(outcomeOf(answer), refused);
});

test("a length taken from the fragments is held to 2^53 microseconds too", async () => {
  const bytes = movieFile({ movieDuration: 0, tracks: [{ ...PICTURE, timescale: 1, durations: [] }], trackDefaults: [[1, LONG_SAMPLES]],
    fragments: [movieFragment({ runs: [{ id: 1, samples: 3, defaultDuration: LONG_SAMPLES }] })] });
  const answer = await readPlaybackDeclarations(new ContainerOrchestrator(), paramsOf({ bytes }));
  assert.deepEqual(outcomeOf(answer), refused);
});

test("the log line of a refused length names the stated length and start, the largest countable time and the file's bytes",
  async (t) => {
    const lines = [];
    t.mock.method(logger, "warn", (line) => { lines.push(String(line)); });
    await mediaInfoOf(probed({ start: "7.000000", duration: "20000000000.000000" }));
    const refusals = lines.filter((line) => line.startsWith("media request=request-one terminal=media-read-failed: "));
    assert.equal(refusals.length, 1, lines.join("\n"));
    const numbers = refusals[0].slice(refusals[0].indexOf(": ")).match(/\d+(?:\.\d+)?/g).map(Number);
    assert.ok(numbers.includes(20_000_000_000), `stated length: ${refusals[0]}`);
    assert.ok(numbers.includes(7), `stated start: ${refusals[0]}`);
    assert.ok(numbers.some((value) => Math.floor(value) === Math.floor(LARGEST_SECONDS)), `largest countable time: ${refusals[0]}`);
    assert.ok(numbers.includes(PROBED_BYTES), `bytes of the file: ${refusals[0]}`);
  });

/** The answer of `POST /api/playback-plan` for a file, its planner reading the file through the real containers. */
async function planAnswerOf(file) {
  const orchestrator = new ContainerOrchestrator();
  const playbackPlanner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9090",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film", length: file.bytes.length }] }) },
    readDeclarations: () => readPlaybackDeclarations(orchestrator, paramsOf(file)) });
  const reply = fastifyReply();
  await handleApiPlaybackPlanPost({ body: { sourceKey: "source", fileIndex: 0 } }, reply, { playbackPlanner });
  return reply;
}

test("the playback plan of a file whose length cannot be counted says so, and is not to be retried", async () => {
  const reply = await planAnswerOf(mp4(NEXT_MICROSECONDS));
  assert.equal(reply.status, 500);
  assertProblem(reply.body, 500, { canRetry: false });
  assert.match(reply.body.detail, /^Failed to prepare playback plan: the file states a length /);
});

test("the playback plan of a film of 2^53 microseconds states that length", async () => {
  const reply = await planAnswerOf(mp4(LARGEST_MICROSECONDS));
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.durationSeconds, LARGEST_SECONDS);
});
