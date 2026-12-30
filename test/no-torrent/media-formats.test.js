/**
 * @file The formats the proxy lets ffprobe read, and what a file of another format is answered (torrent-tv/meta#588,
 * OpenSpec change `only-media-formats`): the list itself, where it stands in the command, the sentence of a refusal,
 * its log line and the playback plan.
 *
 * ffprobe is a fake child process that prints what the check tells it to; no program is run and no torrent is reached.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import test from "node:test";

import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { probePackets } from "../../services/media/probe-packets.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { AUDIO_SIDECAR_EXTENSIONS, VIDEO_FILE_EXTENSIONS } from "../../services/torrent/files.js";
import { logger } from "../../utils/logger.js";
import { buildMatroska, clusterData, pictureBlock, trackEntry } from "./helpers/matroska-file.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { assertProblem } from "./helpers/problem-answers.js";

const URL_OF_FILE = "http://127.0.0.1:9/media?sourceKey=source&fileIndex=0";

/** A stand-in for `spawn` whose process prints `stderr` and ends with `code`; it keeps the arguments it was given. */
function ffprobeThatPrints({ stderr = "", code = 0 } = {}) {
  const runs = [];
  const spawnProcess = (_binary, args) => {
    runs.push(args);
    const child = new EventEmitter();
    child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.kill = () => {};
    setImmediate(() => {
      if (stderr) child.stderr.emit("data", stderr);
      child.emit("close", code);
    });
    return child;
  };
  return { runs, spawnProcess };
}

const probeWith = (spawnProcess, statement = "streams") =>
  probePackets({ url: URL_OF_FILE, statement, ffprobeBin: "ffprobe-chosen", spawnProcess });

/** The formats `probePackets` names to ffprobe for a statement. */
async function listGiven(statement = "streams") {
  const { runs, spawnProcess } = ffprobeThatPrints();
  await probeWith(spawnProcess, statement);
  const [args] = runs;
  const at = args.indexOf("-format_whitelist");
  assert.ok(at >= 0, "ffprobe is given a list of formats");
  return { args, at, formats: args[at + 1].split(",") };
}

// ---------------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------------

for (const statement of ["streams", "packets"]) {
  test(`the statement ${statement} gives ffprobe the list of formats once, before the input it is about`, async () => {
    const { args, at } = await listGiven(statement);
    assert.ok(at < args.indexOf("-i"), args.join(" "));
    assert.equal(args.lastIndexOf("-format_whitelist"), at);
    assert.equal(args[args.indexOf("-i") + 1], URL_OF_FILE);
  });
}

test("the list given to ffprobe is the one ffprobe-formats.js exports, a name of ffprobe's in each place", async () => {
  const exported = Object.values(await import("../../services/media/ffprobe-formats.js"))
    .map((value) => typeof value === "string" ? value : typeof value?.[Symbol.iterator] === "function" ? [...value].join(",") : "");
  const { formats } = await listGiven();
  assert.ok(exported.includes(formats.join(",")), formats.join(","));
  for (const name of formats) assert.match(name, /^[a-z0-9_]+$/);
});

/** ffprobe's names of the formats a file of each offered extension is in (FFmpeg `-demuxers`). */
const FORMATS_OF_EXTENSION = {
  ".mp4": ["mov"], ".mov": ["mov"], ".m4v": ["mov", "m4v"], ".f4v": ["mov", "flv"], ".3gp": ["mov"], ".3g2": ["mov"], ".m4a": ["mov"],
  ".mkv": ["matroska"], ".webm": ["matroska"], ".mka": ["matroska"],
  ".avi": ["avi"], ".divx": ["avi"],
  ".mpg": ["mpeg", "mpegvideo"], ".mpeg": ["mpeg", "mpegvideo"], ".vob": ["mpeg"], ".m2p": ["mpeg"], ".dat": ["mpeg"], ".m2v": ["mpegvideo"],
  ".ts": ["mpegts"], ".m2ts": ["mpegts"], ".mts": ["mpegts"],
  ".wmv": ["asf"], ".asf": ["asf"], ".wma": ["asf"],
  ".flv": ["flv"], ".mxf": ["mxf"], ".rm": ["rm"], ".rmvb": ["rm"],
  ".ogv": ["ogg"], ".ogm": ["ogg"], ".ogg": ["ogg"], ".oga": ["ogg"], ".opus": ["ogg"],
  ".aac": ["aac", "loas"], ".ac3": ["ac3"], ".eac3": ["eac3"], ".dts": ["dts", "dtshd"], ".dtshd": ["dtshd"],
  ".flac": ["flac"], ".mp3": ["mp3"], ".mp2": ["mp3"], ".wav": ["wav", "w64", "spdif"], ".thd": ["truehd"], ".mlp": ["mlp"]
};

test("every extension offered as a film or a soundtrack has its formats in the list", async () => {
  const { formats } = await listGiven();
  for (const extension of [...VIDEO_FILE_EXTENSIONS, ...AUDIO_SIDECAR_EXTENSIONS]) {
    assert.ok(FORMATS_OF_EXTENSION[extension], `this check knows the formats of ${extension}`);
    for (const format of FORMATS_OF_EXTENSION[extension]) assert.ok(formats.includes(format), `${extension}: ${format}`);
  }
});

/**
 * Recording and film formats that carry codecs the proxy passes on and that FFmpeg writes no file of: no extension and
 * no generated file shows that one is missing (`only-media-formats`, design, "The list").
 */
const WITHOUT_A_FILE = ["av1", "nsv", "pva", "ty", "dhav", "lmlm4", "lxf", "kux", "live_flv"];

for (const format of WITHOUT_A_FILE) {
  test(`the recording format ${format}, of which no file is generated, stays in the list`, async () => {
    const { formats } = await listGiven();
    assert.ok(formats.includes(format), formats.join(","));
  });
}

test("no format that names other files, addresses or network streams is in the list", async () => {
  const { formats } = await listGiven();
  const following = ["concat", "dash", "hls", "applehttp", "imf", "webm_dash_manifest", "sdp", "rtsp", "rtp", "sap",
    "image2", "image2pipe", "mlv", "vobsub", "dvdvideo", "lavfi"];
  assert.deepEqual(formats.filter((name) => following.includes(name)), []);
});

// ---------------------------------------------------------------------------------------------------------------------
// The container of an original input
// ---------------------------------------------------------------------------------------------------------------------

const readerOf = (bytes) => ({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });

test("the original ranges of a Matroska file name FFmpeg's reader of it", async () => {
  const { file } = buildMatroska({ tracks: [trackEntry({ number: 1, type: 1, codecId: "V_VP8" })],
    clusters: [0, 2000].map((ticks) => ({ ticks, data: clusterData({ ticks, blocks: [pictureBlock({ track: 1, payload: Buffer.alloc(1024) })] }) })),
    cues: [1] });
  const ranges = await new MatroskaContainer(readerOf(file)).readSourceRanges({ from: 0, to: 2, trackIds: [1] });
  assert.equal(ranges.kind, "result");
  assert.equal(ranges.demuxer, "matroska");
});

test("the original ranges of an AVI name FFmpeg's reader of it", async () => {
  const container = new AviContainer(readerOf(await fs.readFile(new URL("./fixtures/avi-xvid-bframes.avi", import.meta.url))));
  const ranges = await container.readSourceRanges({ from: 0, to: 2 });
  assert.equal(ranges.kind, "result");
  assert.equal(ranges.demuxer, "avi");
});

// ---------------------------------------------------------------------------------------------------------------------
// A refusal
// ---------------------------------------------------------------------------------------------------------------------

/** What ffprobe prints when the format it found is not in the list. */
const notListed = (format) => `[${format} @ 0x55d0c8a4e480] Format not on whitelist 'aac,ac3,mov'\n${URL_OF_FILE}: Invalid argument\n`;
const NAMED = (format) => `the file's bytes are of format "${format}", which is none of the picture and sound formats this proxy reads`;
const UNNAMED = "the file's bytes are of another format, which is none of the picture and sound formats this proxy reads";

const messageOf = async (stderr, statement) => {
  const { spawnProcess } = ffprobeThatPrints({ stderr, code: 1 });
  try {
    await probeWith(spawnProcess, statement);
  } catch (error) {
    return error.message;
  }
  return null;
};

for (const [format, statement] of [["srt", "streams"], ["srt", "packets"], ["jpeg_pipe", "streams"], ["hls,applehttp", "streams"], ["h263", "streams"]]) {
  test(`a file refused as format ${format} by the statement ${statement} is said to be of that format`, async () => {
    assert.equal(await messageOf(notListed(format), statement), NAMED(format));
  });
}

test("a refusal that follows another line of ffprobe is said by its format too", async () => {
  assert.equal(await messageOf(`[http @ 0x55d0c8a4e100] Stream ends prematurely\n${notListed("srt")}`), NAMED("srt"));
});

for (const format of ["NULL", "Srt", "a-b", "srt\u001b[31m", "srt\" x", "формат", "a.b"]) {
  test(`a format named ${JSON.stringify(format)} is left out of the refusal`, async () => {
    assert.equal(await messageOf(notListed(format)), UNNAMED);
  });
}

for (const [what, stderr] of [
  ["damaged data", `${URL_OF_FILE}: Invalid data found when processing input`],
  ["a film without its declarations", `[mov,mp4,m4a,3gp,3g2,mj2 @ 0x55d0c8a4e480] moov atom not found\n${URL_OF_FILE}: Invalid data found when processing input`]
]) {
  test(`an ffprobe error about ${what} is said in the proxy's own words`, async () => {
    assert.equal(await messageOf(`${stderr}\n`), "ffprobe could not read the file.");
  });
}

for (const [what, stderr] of [
  ["a codec that is not in a list", "[h264 @ 0x55d0c8a4e480] Codec (h264) not on whitelist 'aac'"],
  ["an invalid argument", `${URL_OF_FILE}: Invalid argument`]
]) {
  test(`an ffprobe error about ${what} is not said to be of the file, and is for the log`, async () => {
    assert.equal(await messageOf(`${stderr}\n`), `ffprobe did not read the file (1): ${stderr}`);
  });
}

/** The answer of `POST /api/playback-plan` for a file no container of the proxy names, read through the real probe requests. */
async function planOfRefusedFile() {
  const orchestrator = new ContainerOrchestrator();
  const requests = new ProbeRequests({ publish: () => {} });
  const { spawnProcess } = ffprobeThatPrints({ stderr: notListed("srt"), code: 1 });
  const bytes = Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nhello\n");
  const params = { sourceKey: "source", fileIndex: 0, label: "film.mkv", requestId: "request-one", ...readerOf(bytes),
    probe: (statement, onRecord) => requests.read({ sourceKey: "source", fileIndex: 0, statement,
      probe: ({ signal }) => probePackets({ url: URL_OF_FILE, statement, signal, onRecord, ffprobeBin: "ffprobe-chosen", spawnProcess }) }) };
  const playbackPlanner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9090",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film.mkv", length: bytes.length }] }) },
    readDeclarations: () => readPlaybackDeclarations(orchestrator, params) });
  const reply = fastifyReply();
  await handleApiPlaybackPlanPost({ body: { sourceKey: "source", fileIndex: 0 } }, reply, { playbackPlanner });
  return reply;
}

test("the playback plan of a file of another format names the format, and is not to be retried", async (t) => {
  t.mock.method(logger, "warn", () => {});
  const { status, body } = await planOfRefusedFile();
  assert.equal(status, 500);
  assertProblem(body, 500, { detail: `Failed to prepare playback plan: ${NAMED("srt")}`, canRetry: false });
});

test("the log line of a file of another format names the format and neither an address nor the list", async (t) => {
  const lines = [];
  t.mock.method(logger, "warn", (line) => { lines.push(String(line)); });
  await planOfRefusedFile();
  assert.deepEqual(lines.filter((line) => line.startsWith("media request=")),
    [`media request=request-one terminal=media-read-failed: ${NAMED("srt")}`]);
});
