/**
 * @file Words reach an answer or a store only when the proxy marked them as its own statement where it made them
 * (torrent-tv/meta#574, AC 6; OpenSpec `http-errors`). A plain error with a path of the host in its message is thrown at
 * each place where a file, a program or the torrent client is read, and is found in the log alone; the statements the proxy
 * makes of a file keep their words. How a statement is marked is not judged here.
 *
 * ffprobe, the encoder and the torrent client are stand-ins; no torrent is reached.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { ChapterOrchestrator } from "../../services/media/ChapterOrchestrator.js";
import { SubtitleFileContainer } from "../../services/media/container/SubtitleFileContainer.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { assertCountableTimes } from "../../services/media/countable-times.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { probePackets } from "../../services/media/probe-packets.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import * as channel from "../../services/torrent/worker/channel.js";
import { logger } from "../../utils/logger.js";
import * as ownWords from "../../utils/own-words.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";
import { fakeProcess, silentLogger } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { u32 } from "./helpers/mp4-file.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { assertProblem } from "./helpers/problem-answers.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { ClientStandIn, poolOver } from "./helpers/torrent-client.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";
import { SAID, SECRET, assertEscaped, assertLogged, linesOf, unexpected } from "./helpers/unexpected-error.js";
import { settle } from "./helpers/wait.js";
import { appOfAllRoutes } from "./support/all-routes.js";
import { filmJoins } from "./support/film-joins.js";

const { Statement } = ownWords;
const throws = (members) => () => { throw unexpected(members); };

// ---------------------------------------------------------------------------------------------------------------------
// The torrent client
// ---------------------------------------------------------------------------------------------------------------------

/** The answer for the files of a source whose torrent ends in `error`. */
async function filesAnswer(t, error) {
  const app = await appOfAllRoutes(t, { sourceRegistry: { get: () => ({ sourceType: "magnet", source: "fixed" }) },
    torrentPool: { getTorrent: async () => { throw error; } } });
  return app.inject("/api/sources/k%0Aey/files");
}

for (const [what, error] of [
  ["a full disk", () => unexpected({ code: "ENOSPC" })],
  ["an error without a code", () => unexpected()],
  ["a thrown text", () => SECRET]
]) {
  test(`metadata that ${what} kept from loading is answered with a fixed sentence and is once in the log`, async (t) => {
    const lines = linesOf(t);
    const answer = await filesAnswer(t, error());
    assert.equal(answer.statusCode, 502, answer.payload);
    assertProblem(answer.json(), 502, { detail: "Could not load torrent metadata." });
    assertLogged(lines, ["k\\u000aey"]);
  });
}

/**
 * `error` as the main thread has it: sent by the statement with which the thread of the torrents answers a failed command,
 * cloned between the threads and built again. That module is read as text and never loaded; of the modules it imports,
 * only those whose names stand in the statement are.
 */
async function acrossTheThreads(error) {
  const SENDS = "parentPort.postMessage({ type: Event.ERROR";
  const senders = jsFilesUnder("services/torrent/worker").map((file) => ({ file, code: codeOf(sourceOf(file)) }))
    .filter(({ code }) => code.includes(SENDS));
  assert.equal(senders.length, 1, "one module answers a failed command");
  const [{ file, code }] = senders;
  const at = code.indexOf(SENDS);
  const statement = code.slice(at, code.indexOf(");", at) + 2);
  const sent = [];
  const caller = channel.createCaller({ postMessage: (message) => { sent.push(message); } });
  const asked = caller.call("getTorrent");
  const given = { parentPort: { postMessage: (message) => { caller.handleReply(structuredClone(message)); } }, id: sent[0].id, error, openingLink: null };
  for (const [, names, from] of code.matchAll(/^import \{([^}]+)\} from "([^"]+)";/gm)) {
    for (const name of names.split(",").map((one) => one.trim())) {
      if (name in given || !new RegExp(`\\b${name}\\b`).test(statement)) continue;
      given[name] = (await import(new URL(from, pathToFileURL(path.resolve(file)))))[name];
    }
  }
  new Function(...Object.keys(given), statement)(...Object.values(given));
  return asked.then(() => assert.fail("the command failed"), (met) => met);
}

/** What the pool answers a magnet whose metadata disagrees with its hashes. */
async function metadataRefusal(t) {
  const file = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(3) });
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const adding = new Promise((resolve) => { client.once("added", resolve); });
  const asked = pool.getTorrent("magnet", `magnet:?xt=urn:btih:${file.infoHash}`).then(() => assert.fail("the metadata is refused"), (met) => met);
  (await adding)._onMetadata(file.bytes);
  return asked;
}

test("the refusal of metadata keeps its words through the thread of the torrents", async (t) => {
  linesOf(t);
  const answer = await filesAnswer(t, await acrossTheThreads(await metadataRefusal(t)));
  assert.equal(answer.statusCode, 502, answer.payload);
  const { detail } = answer.json();
  assert.match(detail, /^Could not load torrent metadata: .*states 100 bytes in pieces of 64, which is 2 pieces, and holds 3 piece hashes/);
});

test("the refusal of a torrent file keeps its words", async (t) => {
  linesOf(t);
  const { source } = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(3) });
  const refusal = await poolOver(t, new ClientStandIn()).pool.getTorrent("torrent", source).then(() => assert.fail("the file is refused"), (met) => met);
  assert.match((await filesAnswer(t, refusal)).json().detail,
    /^Could not load torrent metadata: .*states 100 bytes in pieces of 64, which is 2 pieces, and holds 3 piece hashes/);
});

test("an error of the torrent client is no statement after it crossed the threads", async (t) => {
  const lines = linesOf(t);
  const answer = await filesAnswer(t, await acrossTheThreads(unexpected({ code: "ENOSPC" })));
  assertProblem(answer.json(), 502, { detail: "Could not load torrent metadata." });
  assertEscaped(lines);
});

// ---------------------------------------------------------------------------------------------------------------------
// The encoder
// ---------------------------------------------------------------------------------------------------------------------

const SESSION = "5740000000000574";
const OUTPUT = "words:fmt=fmp4:grid=uniform:video-only:v=0/copy";
const ENCODER_FAILED = "ffmpeg failed for this transcode session.";
/** What ffmpeg prints of a file it cannot read. */
const STDERR = "/private/path of the host/film.mkv: Invalid data found when processing input";

/**
 * An output and a run of its pieces #3 and #4 over a process that is not real; the run is not yet the output's.
 *
 * @param {import("node:test").TestContext} t
 * @param {object} [options] - Of the run.
 */
function outputWith(t, options = {}) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true, encodeInputs: { ...fakeEncodeInputs(), failureOf: () => null } });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const session = outputOn(manager, { id: SESSION, key: OUTPUT, spec: outputSpec({ transcodeVideo: false, cutGrid: "uniform" }),
    timeline: new Timeline({ boundaries: [0, 12.5, 25, 37.5, 50, 62.5], cutGrid: "uniform" }) });
  manager.viewers.of(session, "viewer-a").moveTo(0);
  const child = Object.assign(fakeProcess(), { stderr: new EventEmitter() });
  const listen = child.on;
  child.on = (event, handler) => {
    if (event === "error") child.fail = handler;
    return listen.call(child, event, handler);
  };
  const run = new EncodeRun({ address: OUTPUT, encoder: { name: "libx264", kind: "software" }, from: 3, to: 4,
    buildArgs: () => [], spawn: () => child, logger: { ...silentLogger, warn: (line) => { logger.warn(line); } }, lastSegmentIndex: () => 4,
    indexOfName: (name) => Number(name.split("-")[1]), because: "a check asked for it",
    onEnded: (ended) => manager.encodeRuns.noteRunEnded(session, run, ended), ...options });
  return { manager, session, child, run };
}

/**
 * What a viewer is answered of an output whose only run has ended: for its file, for the preparation of a quality and of a
 * soundtrack that lead to it, and as `error` of the progress; and the lines of the log.
 *
 * @param {import("node:test").TestContext} t
 * @param {(child: object) => void} ends - Ends the run's process.
 */
async function answersAfter(t, ends) {
  const lines = linesOf(t);
  const { manager, child, run } = outputWith(t);
  // The input holds this piece alone, so its failure is that of the output.
  run.admittedInputKeys = new Map([[3, "input-of-3"]]);
  manager.encodeOrchestrator.adopt(OUTPUT, run);
  ends(child);
  const app = await appOfAllRoutes(t, { serving: manager.serving, viewerRequests: manager.viewerRequests, renditions: {
    fileNameAtPlaceOf: () => null,
    ...Object.fromEntries(["prepareVariant", "prepareAudioTrack"].map((name) => [name, async () => ({ sessionId: SESSION, fileName: "segment-00003.mp4" })]))
  } });
  const said = {};
  for (const [what, rest] of [["file", "segment-00003.mp4?"], ["quality", "v/720/warm?position=0&"], ["soundtrack", "a/1/warm?position=0&"]]) {
    const answer = await app.inject(`/transcode/${SESSION}/${rest}consumer=viewer-a`);
    assert.equal(answer.statusCode, 500, `${what}: ${answer.payload}`);
    assertProblem(answer.json(), 500, { canRetry: false });
    said[what] = answer.json().detail;
  }
  const progress = await app.inject(`/api/transcode-sessions/${SESSION}/progress?consumer=viewer-a`);
  assert.equal(progress.statusCode, 200, progress.payload);
  said.progress = progress.json().error;
  return { said, lines };
}

const everywhere = (words) => ({ file: words, quality: words, soundtrack: words, progress: words });

test("an encoder that exited with an error is answered with a fixed sentence, and its words are in the log", async (t) => {
  const { said, lines } = await answersAfter(t, (child) => { child.stderr.emit("data", STDERR); child.exit(1); });
  assert.deepEqual(said, everywhere(ENCODER_FAILED));
  assert.ok(lines.some((line) => line.includes(STDERR)), lines.join("\n"));
});

test("an encoder whose input stopped is answered with the proxy's words of it", async (t) => {
  const { said } = await answersAfter(t, (child) => { child.exit(0); });
  assert.match(said.file, /^it exited cleanly at #-?\d+ of #4 — its input stopped$/);
  assert.deepEqual(said, everywhere(said.file));
});

test("the end of a failed run whose pieces are made again is one line of the log", (t) => {
  const lines = linesOf(t);
  const { manager, session, child, run } = outputWith(t);
  manager.encodeOrchestrator.adopt(session.outputKey, run);
  child.stderr.emit("data", SECRET);
  child.exit(1);
  const said = lines.filter((line) => line.includes("production goes on"));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.ok(said[0].includes(`(it exited with code 1: ${SAID})`), said[0]);
});

for (const [what, pieces] of [["the piece alone", [3]], ["two pieces", [3, 4]]]) {
  test(`the reason of a failed input that held ${what} is one line of the log`, (t) => {
    const lines = linesOf(t);
    const { manager, session, child, run } = outputWith(t);
    run.admittedInputKeys = new Map(pieces.map((piece) => [piece, "one-input"]));
    manager.encodeOrchestrator.adopt(session.outputKey, run);
    child.stderr.emit("data", SECRET);
    child.exit(1);
    assert.deepEqual(lines.filter((line) => line.includes(" reason=")).map((line) => line.slice(line.indexOf(" reason="))),
      [` reason=it exited with code 1: ${SAID}`]);
  });
}

/** Names pieces #3 and #4 as closed, which publishes #3; #4 is published when the process ends. */
const closesBoth = (child) => { child.stdio[3].write("piece-3,25,37.5\npiece-4,37.5,50\n"); };
const publishes = (name) => name;
/** The publication of piece `refused` fails with what `error` makes. */
const publishesNot = (refused, error) => (name) => { if (name === refused) throw error(); return name; };
const statement = () => new Statement("Said by the proxy.");

// What is kept of a run's end is what a viewer of its output is told of it.
for (const [what, kept, ends, options] of [
  ["that could not be started", ENCODER_FAILED, (child) => { child.fail(unexpected({ code: "ENOENT" })); }],
  ["that exited with an error", ENCODER_FAILED, (child) => { child.stderr.emit("data", SECRET); child.exit(1); }],
  ["whose input went away", "its input went away", (child) => { child.stderr.emit("data", SECRET); child.exit(1); }, { inputUnavailable: () => true }],
  ["whose piece could not be published for an error nobody expected", ENCODER_FAILED, (child) => { closesBoth(child); child.exit(0); },
    { onClosed: publishesNot("piece-3", unexpected) }],
  ["whose piece was refused by a statement of the proxy", "Said by the proxy.", (child) => { closesBoth(child); child.exit(0); },
    { onClosed: publishesNot("piece-3", statement) }],
  ["whose last piece could not be published for an error nobody expected", ENCODER_FAILED, (child) => { closesBoth(child); child.exit(0); },
    { onClosed: publishesNot("piece-4", unexpected) }],
  ["whose last piece was refused by a statement of the proxy", "Said by the proxy.", (child) => { closesBoth(child); child.exit(0); },
    { onClosed: publishesNot("piece-4", statement) }],
  ["whose last piece was not published", "its final file could not be published", (child) => { closesBoth(child); child.exit(0); },
    { onClosed: (name) => (name === "piece-4" ? null : name) }],
  ["that made all its pieces", "", (child) => { closesBoth(child); child.exit(0); }, { onClosed: publishes }]
]) {
  test(`of an encoder ${what} ${kept ? `"${kept}" is kept` : "no failure is kept"}`, (t) => {
    const lines = linesOf(t);
    const { manager, session, child, run } = outputWith(t, options);
    manager.encodeOrchestrator.adopt(session.outputKey, run);
    ends(child);
    assert.equal(run.isAlive, false, "the run has ended");
    assert.equal(manager.encodeOrchestrator.errorOf(session.outputKey), kept, lines.join("\n"));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// ffprobe
// ---------------------------------------------------------------------------------------------------------------------

const ADDRESS = "http://127.0.0.1:9/media";
const NO_CONTAINER = Buffer.alloc(4096, "text ");

/** An ffprobe that prints `stderr` and ends so, or that fails with `error`; `runs` counts how often it was started. */
function ffprobeEnding({ stderr = "", code = 0, signal = null, error = null }) {
  const scene = { runs: 0 };
  scene.spawnProcess = () => {
    scene.runs += 1;
    const child = Object.assign(new EventEmitter(), { kill() {} });
    for (const name of ["stdout", "stderr"]) child[name] = Object.assign(new EventEmitter(), { setEncoding() {} });
    setImmediate(() => {
      if (stderr) child.stderr.emit("data", stderr);
      if (error) child.emit("error", error);
      child.emit("close", code, signal);
    });
    return child;
  };
  return scene;
}

/** The film `params`, read through one owner of containers; `plan` asks for its playback plan. */
async function filmOf(t, params, containers = new ContainerOrchestrator()) {
  const film = { sourceKey: "source", fileIndex: 0, label: "film.mkv", requestId: "request-one", fileSize: NO_CONTAINER.length,
    readRange: async (start, end) => NO_CONTAINER.subarray(start, end + 1), ...params };
  const playbackPlanner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    torrentPool: { getTorrent: async () => ({ files: [{ name: film.label, length: film.fileSize }] }) },
    readDeclarations: () => readPlaybackDeclarations(containers, film) });
  const app = await appOfAllRoutes(t, { playbackPlanner });
  return { film, plan: () => app.inject({ method: "POST", url: "/api/playback-plan", payload: { sourceKey: "source", fileIndex: 0 } }) };
}

/** A film that no container of the proxy names, so that ffprobe reads it. */
function filmProbedBy(t, scene) {
  const requests = new ProbeRequests({ publish() {} });
  return filmOf(t, { probe: (statement, onRecord) => requests.read({ sourceKey: "source", fileIndex: 0, statement,
    probe: ({ signal }) => probePackets({ url: ADDRESS, statement, signal, onRecord, ffprobeBin: "ffprobe", spawnProcess: scene.spawnProcess }) }) });
}

for (const [what, ending] of [
  ["damaged data", { stderr: `[avi @ 0x1] ${SECRET}\n${ADDRESS}: Invalid data found when processing input\n`, code: 1 }],
  ["a film without its declarations", { stderr: `[mov,mp4 @ 0x1] moov atom not found ${SECRET}\n${ADDRESS}: Invalid data found when processing input\n`, code: 1 }],
  ["a file that ends inside one of its parts", { stderr: `[matroska,webm @ 0x1] ${SECRET}: End of file\n${ADDRESS}: Invalid data found when processing input\n`, code: 1 }],
  ["an error in a file it read to its end", { stderr: `[mpegts @ 0x1] ${SECRET}\n`, code: 0 }]
]) {
  test(`${what} is a fixed sentence about the file, not to be repeated, and ffprobe's words are in the log`, async (t) => {
    const lines = linesOf(t);
    const scene = ffprobeEnding(ending);
    const { plan } = await filmProbedBy(t, scene);
    for (const _ of [1, 2]) {
      const answer = await plan();
      assertProblem(answer.json(), 500, { detail: "Failed to prepare playback plan: ffprobe could not read the file.", canRetry: false });
    }
    assert.equal(scene.runs, 1, "a statement of the file is kept");
    assertEscaped(lines);
  });
}

// What the bundled ffprobe prints of each address, measured against a server of this machine (2026-12-31). "End of file" is
// FFmpeg's own text and is printed of a cut Ogg or FLAC too, but the same line alone is all it prints of a closed connection.
for (const [what, ending] of [
  ["ended by a signal", { stderr: `${SECRET}\n`, code: null, signal: "SIGKILL" }],
  ["whose address refused the connection", { stderr: `[tcp @ 0x1] Connection to tcp://127.0.0.1:9 failed: Connection refused\n${ADDRESS}: Connection refused ${SECRET}\n`, code: 1 }],
  ["whose address closed the connection", { stderr: `${ADDRESS}: End of file\n${SECRET}\n`, code: 1 }],
  ["answered 500 for the bytes", { stderr: `${ADDRESS}: Server returned 5XX Server Error reply\n${SECRET}\n`, code: 1 }],
  ["answered 404 for the bytes", { stderr: `${ADDRESS}: Server returned 404 Not Found\n${SECRET}\n`, code: 1 }],
  ["answered 409 for the bytes", { stderr: `${ADDRESS}: Server returned 4XX Client Error, but not one of 40{0,1,3,4}\n${SECRET}\n`, code: 1 }],
  ["whose reading stopped before the first byte", { stderr: `[http @ 0x1] Stream ends prematurely at 0, should be 35892\n${ADDRESS}: Input/output error\n${SECRET}\n`, code: 1 }],
  ["whose reading stopped on the way", { stderr: `[http @ 0x1] Stream ends prematurely at 3000, should be 35892\n${ADDRESS}: Invalid data found when processing input\n${SECRET}\n`, code: 1 }],
  ["that failed with a plain error", { error: unexpected(), code: null }],
  ["that read what came of a file whose reading stopped", { stderr: `[http @ 0x1] Stream ends prematurely at 32823, should be 65647\n${SECRET}\n`, code: 0 }],
  // The other errors of a connection, in the words of the C library (`strerror`), which ffprobe prints after the address.
  ...["Input/output error", "Connection refused", "Connection reset by peer", "Connection timed out", "Broken pipe", "Network is unreachable", "No route to host"]
    .map((words) => [`whose address ended in "${words}"`, { stderr: `[http @ 0x1] ${SECRET}\n${ADDRESS}: ${words}\n`, code: 1 }]),
  // The words of a C library are its own: these are of macOS, of musl and of no list. The last two ffprobe prints of some cut
  // files as well (2026-12-31), but of the system's errors, which do not say whose they are.
  ...["Operation timed out", "I/O error", "Host is unreachable", "Words of another system", "Invalid argument", "Operation not permitted"]
    .map((words) => [`whose address ended in "${words}"`, { stderr: `[http @ 0x1] ${SECRET}\n${ADDRESS}: ${words}\n`, code: 1 }]),
  // What the bundled ffprobe 4.4.1 prints of an option it does not know (2026-12-31).
  ["that refused its options", { stderr: `No match for section 'stream_side_data'\n${SECRET}\n`, code: 1 }],
  ["that ended with an error and without a word of the address", { stderr: `[mov,mp4 @ 0x1] ${SECRET}: Invalid data found when processing input\n`, code: 1 }]
]) {
  test(`an ffprobe ${what} says nothing of the file: the plan may be asked for again and is probed again`, async (t) => {
    const lines = linesOf(t);
    // Joined as `server.js` joins them: a plan has more than one reader of the declarations.
    const { scene, playbackPlanner } = filmJoins();
    scene.declarationsEnding = { ...ending, stderr: (address) => (ending.stderr ?? "").replaceAll(ADDRESS, address) };
    const app = await appOfAllRoutes(t, { playbackPlanner });
    for (const runs of [1, 2]) {
      const answer = await app.inject({ method: "POST", url: "/api/playback-plan", payload: { sourceKey: "source", fileIndex: 0 } });
      assertProblem(answer.json(), 500, { detail: "Failed to prepare playback plan.", canRetry: true });
      await settle(50);
      assert.equal(scene.declarations, runs, "each plan asks ffprobe once");
    }
    assertEscaped(lines);
  });
}

test("the log names the signal that ended an ffprobe", async (t) => {
  const lines = linesOf(t);
  await (await filmProbedBy(t, ffprobeEnding({ stderr: SECRET, code: null, signal: "SIGKILL" }))).plan();
  assertLogged(lines, ["SIGKILL"]);
});

test("a probe that was given up says nothing of the file: the plan may be asked for again", async (t) => {
  linesOf(t);
  const { plan } = await filmOf(t, { probe: async () => ({ kind: "cancelled" }) });
  assertProblem((await plan()).json(), 500, { detail: "Failed to prepare playback plan.", canRetry: true });
});

// ---------------------------------------------------------------------------------------------------------------------
// The readers of a file
// ---------------------------------------------------------------------------------------------------------------------

/** An owner of containers whose container of this film is `container`. */
function containersWith(container) {
  const containers = new ContainerOrchestrator();
  containers.cache.set("source:0", container);
  return containers;
}

for (const [what, statement, container] of [
  ["the tracks", "tracks", { readTracks: throws() }],
  ["the media information", "media-info", { readMediaInfo: throws() }],
  ["the packets", "packets", { readTracks: async () => [], readPacketIndex: throws() }]
]) {
  test(`a plain error in the reading of ${what} is in the log and not in the result`, async (t) => {
    const lines = linesOf(t);
    // The name of a request has the source key in it, which is a text of the page.
    const { film } = await filmOf(t, { requestId: "k\ney:0" });
    const result = await containersWith(container).inspect({ ...film, packetInterval: { from: 0, to: 2, trackIds: [1] } }, statement);
    assert.deepEqual([result.kind, result.reason], ["terminal", "media-read-failed"]);
    assert.equal(JSON.stringify(result).includes("fixture"), false, JSON.stringify(result));
    assertLogged(lines, ["k\\u000aey:0"]);
  });
}

test("a plain error in a reader leaves the plan to be asked for again, without its words", async (t) => {
  const lines = linesOf(t);
  const { plan } = await filmOf(t, {}, containersWith({ readTracks: throws() }));
  assertProblem((await plan()).json(), 500, { detail: "Failed to prepare playback plan.", canRetry: true });
  assertLogged(lines, ["request-one"]);
  assert.deepEqual(lines.filter((line) => line.startsWith("playback-plan: ")), [], "the line of the reading is the only one");
});

/** The state and the reason that a page is given for the chapters of `film`. */
async function chaptersOf(containers, film) {
  const { promise, resolve } = Promise.withResolvers();
  new ChapterOrchestrator({ containers, fileFor: async () => film, onChanged: ({ result }) => resolve(result) }).read("source", 0);
  const { state, reason } = await promise;
  return { state, reason };
}

test("a plain error in the reader of chapters is in the log and not in what the page is given", async (t) => {
  const lines = linesOf(t);
  const { film } = await filmOf(t, {});
  assert.deepEqual(await chaptersOf(containersWith({ readChapters: throws() }), film), { state: "error", reason: "media-read-failed" });
  assertEscaped(lines);
});

/** The answer for a subtitle file whose reader throws what `error` makes. */
async function subtitleAnswer(t, error) {
  t.mock.method(SubtitleFileContainer, "decodeBytes", () => { throw error(); });
  const subtitles = new SubtitleOrchestrator({});
  await subtitles.inspectFile({ sourceKey: "source", fileIndex: 0, label: "film.srt", fileSize: 50, readRange: async () => Buffer.alloc(50) });
  const app = await appOfAllRoutes(t, { subtitles, sourceRegistry: { get: () => ({}) },
    torrentPool: { knownTorrent: () => ({ files: [{ name: "film.srt", length: 50 }] }) } });
  return (await app.inject("/api/subtitles?sourceKey=source&fileIndex=0")).json();
}

test("what the reader of a subtitle file says of it keeps its words", async (t) => {
  linesOf(t);
  assertProblem(await subtitleAnswer(t, statement), 422, { detail: "Said by the proxy." });
});

test("a plain error in the reader of a subtitle file is once in the log and not in the answer", async (t) => {
  const lines = linesOf(t);
  assertProblem(await subtitleAnswer(t, unexpected), 422, { detail: "Could not read the subtitle file." });
  assertLogged(lines, ["source"]);
});

test("a plain error in the reader of a track's lines is once in the log and not in the result", async (t) => {
  const lines = linesOf(t);
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => ({ readTracks: throws() }) }, { trackCues: { readingOf: () => ({}) } });
  const result = await subtitles.inspectPackets({ sourceKey: "source", fileIndex: 0, subtitleTrackIndex: 0, requestId: "one", fileSize: 30,
    packetInterval: { from: 0, to: 2, trackIds: [3] }, readRange: async () => null });
  assert.deepEqual(result, { kind: "terminal", reason: "subtitle-cue-read-failed", requestId: "one" });
  assertLogged(lines, ["source"]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The statements of today
// ---------------------------------------------------------------------------------------------------------------------

const bytesOf = (...parts) => Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part, "latin1"))));
const hex = (text) => Buffer.from(text, "hex");
const FTYP = bytesOf(u32(16), "ftypisom", u32(0));

for (const [what, statement, bytes, words] of [
  ["an AVI", "tracks", bytesOf("RIFF", Buffer.alloc(4), "AVI ", Buffer.alloc(100)), "AVI RIFF size is invalid."],
  ["an ASF", "media-info", bytesOf(hex("3026b2758e66cf11a6d900aa0062ce6c"), Buffer.alloc(80)), "ASF header is invalid."],
  ["an MPEG-PS", "tracks", bytesOf(hex("000001ba44000400040100010103f8"), Buffer.alloc(100)), "MPEG-PS lost packet synchronization."],
  ["an older MPEG-PS", "media-info", bytesOf(hex("000001ba"), Buffer.alloc(100)), "MPEG-PS pack version is invalid."],
  ["an MP4 without tables", "packets", bytesOf(FTYP, u32(8), "mdat"), "MP4 has no sample tables."],
  ["an MP4 with an empty track", "packets", bytesOf(FTYP, u32(16), "moov", u32(8), "trak"), "MP4 track address is absent."],
  ["an MP4 with an empty track", "chapters", bytesOf(FTYP, u32(16), "moov", u32(8), "trak"), "Truncated chapter field"],
  ["a Matroska file without a segment", "packets", bytesOf(hex("1a45dfa380"), Buffer.alloc(40)), "Matroska Segment is absent."],
  ["a Matroska file with nothing in its segment", "chapters", bytesOf(hex("1a45dfa3801853806788"), Buffer.alloc(8)), "Invalid chapter EBML header"]
]) {
  test(`what the reader says of the ${statement} of ${what} keeps its words`, async (t) => {
    linesOf(t);
    const { film } = await filmOf(t, { fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });
    if (statement === "chapters") {
      assert.deepEqual(await chaptersOf(new ContainerOrchestrator(), film), { state: "error", reason: words });
      return;
    }
    const result = await new ContainerOrchestrator().inspect(film, statement);
    assert.deepEqual([result.kind, result.reason, result.message], ["terminal", "media-read-failed", words]);
  });
}

/** Sentences of the readers that state nothing of the file: a use of the code, a reading given up, or words of ffprobe's output. */
const NOT_OF_THE_FILE = [
  "Cannot append to a completed packet index.", "Chapter request was withdrawn", "Decoder dependency storage was not reserved.",
  "Duplicate ffprobe field: ", "Duplicate ffprobe stream.", "Incomplete ffprobe extradata.", "Invalid ffprobe extradata address.",
  "Malformed ffprobe field: ", "Matroska packet walk did not advance.", "Metadata allocation is no longer available.",
  "Metadata source was forgotten during its read.", "Metadata source was forgotten.", "No packet record ",
  "Packet records were released.", "Packet scan did not report its completion.", "Packet scan ended before its retained index.",
  "Packet track ", "Read cancelled.", "Records whose times go back cannot be searched by time.",
  "Repeated packet scan changed a previously indexed packet.", "Retained metadata read is incomplete.",
  "ASF window request ended.", "Truncated ffprobe escape.", "Truncated ffprobe extradata.", "cueTextOf not implemented", "readTracks not implemented"
];

test("every sentence of a reader about a file is marked where it is made", () => {
  const files = [...["services/media/container", "services/media/tracks"].flatMap(jsFilesUnder), "services/media/countable-times.js",
    "services/media/SubtitleOrchestrator.js"];
  const unmarked = files.flatMap((file) => {
    const code = codeOf(sourceOf(file));
    return [...code.matchAll(/\bthrow new (?:Range)?Error\(\s*["'`]?([^"'`$]*)/g)]
      .filter(([, sentence]) => !NOT_OF_THE_FILE.includes(sentence))
      .map(({ index }) => `${path.basename(file)}:${code.slice(0, index).split("\n").length}`);
  });
  assert.deepEqual(unmarked, []);
});

test("the mark has one kind of error, which takes a sentence and nothing else", () => {
  assert.equal(Statement.length, 1, "nothing gives a statement options");
  assert.throws(() => assertCountableTimes({ durationSeconds: Number.MAX_VALUE }, 1), (error) => error.constructor === Statement);
  assert.deepEqual(Object.keys(ownWords).toSorted(), ["Statement", "isStated", "stated"]);
});
