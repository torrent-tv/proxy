/**
 * @file What a quality, a soundtrack or a piece that could not be made is answered with (torrent-tv/meta#574, AC 6; OpenSpec
 * `http-errors`): an error the proxy did not expect gives a fixed sentence and one line of the log, its own refusal keeps
 * its words. The same of what was read of a file: its subtitles, its plan and its chapters. The routes are the proxy's,
 * over the real `Renditions` and `SegmentServing`; their hosts are stand-ins and nothing encodes. Beside it: text of a
 * request in a line of the log is escaped.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { OUTPUT_NO_CAPACITY, OUTPUT_UNAVAILABLE, pictureKeyOf } from "../../services/encode/output/index.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { Renditions } from "../../services/encode/Renditions.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { ChapterOrchestrator } from "../../services/media/ChapterOrchestrator.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { KeyframeTables } from "../../services/media/KeyframeTables.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { probePackets } from "../../services/media/probe-packets.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { forgetSubtitles, warmSubtitleCues } from "../../services/media/SubtitleCues.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import { SubtitleWalk } from "../../services/media/SubtitleWalk.js";
import { SegmentServing } from "../../services/server/SegmentServing.js";
import { noteGivenOutput } from "../../services/viewer/choices.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { PROBLEM_JSON, assertProblem } from "./helpers/problem-answers.js";
import { renditionsHost } from "./helpers/renditions.js";
import { settle } from "./helpers/wait.js";
import { SAID, assertEscaped, assertLogged, linesOf, unexpected } from "./helpers/unexpected-error.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { appOfAllRoutes } from "./support/all-routes.js";
import { filmJoins } from "./support/film-joins.js";

const BASE_ID = "6666666677778888";
const VIEWER = "viewer-a";

/** A picture with two soundtracks of its own output, for which no other output can be opened: `error` is thrown. */
function pictureOver(error) {
  const file = new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "video.mkv" })
    .learn({ durationSeconds: 600, height: 1080, width: 1920 });
  const spec = outputSpec({ audioSeparate: true, transcodeVideo: false });
  const base = { id: BASE_ID, file, spec, outputKey: spec.toKey(), timeline: { cutGrid: "uniform" }, segmentFormat: fmp4Format,
    output: { encodeHeight: 0 }, variantHeight: 1080 };
  const outputs = new OutputCatalog();
  outputs.set(BASE_ID, base);
  const viewers = new Viewers();
  viewers.of(base, VIEWER);
  const renditions = new Renditions(renditionsHost(viewers, {
    outputs,
    viewers,
    viewersOf: (output) => viewers.forOutput(output),
    activeOutputFor: () => base,
    placeViewerOn() {},
    outputTimes: { segmentStartTime: () => 0 },
    storedPieceReady: () => false,
    headersCompatible: () => ({ compatible: false, differences: [] }),
    getCachedAudioTracks: () => [0, 1].map((index) => ({ index, language: "eng", title: "", isDefault: index === 0, fileIndex: 0, sourceTrackIndex: index })),
    encodeRuns: { isLive: () => true, progressOf: () => null },
    audioStartSecondsFor: () => 0,
    audioRenditionName: ({ index }) => String(index),
    createOrGetSession: async () => { throw error; },
    logger
  }));
  return { renditions, base, viewers };
}

const QUALITY = `/transcode/${BASE_ID}/v/720/segment-00005.mp4?consumer=${VIEWER}`;
const SOUNDTRACK = `/transcode/${BASE_ID}/a/1/segment-00005.mp4?consumer=${VIEWER}`;

/** The answer of `url` over `picture`: 503, to be asked for again, with this `detail`. */
async function assertNotPrepared(t, picture, url, detail) {
  const app = await appOfAllRoutes(t, { renditions: picture.renditions });
  const answer = await app.inject(url);
  assert.equal(answer.statusCode, 503, answer.payload);
  assert.match(answer.headers["content-type"], PROBLEM_JSON);
  assert.equal(answer.headers["retry-after"], "1");
  assertProblem(answer.json(), 503, { detail });
}

for (const [kind, error] of [["error", () => unexpected()], ["error of the file system", () => unexpected({ code: "ENOENT" })]]) {
  for (const [what, url, detail, about, isGone] of [
    ["a quality", QUALITY, "Could not prepare the quality variant.", [BASE_ID, "720p"], false],
    ["a quality whose first output has gone", QUALITY, "Could not prepare the quality variant.", [BASE_ID, "720p"], true],
    ["a soundtrack", SOUNDTRACK, "Could not prepare the audio rendition.", [BASE_ID, "track 1"], false]
  ]) {
    test(`an unexpected ${kind} in the preparation of ${what} is once in the log and not in the answer`, async (t) => {
      const lines = linesOf(t);
      const picture = pictureOver(error());
      if (isGone) noteGivenOutput(picture.viewers, VIEWER, pictureKeyOf(picture.base.spec), 720, 5, "gone-output-key");
      await assertNotPrepared(t, picture, url, detail);
      assertLogged(lines, about);
    });
  }
}

for (const [reason, members] of [
  ["bytes that have not arrived", { code: "MEDIA_BYTES_UNAVAILABLE" }],
  ["transcoding that is off", { code: "TRANSCODE_DISABLED" }],
  ["a machine without a place", { code: OUTPUT_NO_CAPACITY }],
  ["a result that is not to be repeated", { code: "SOURCE_FORGOTTEN", canRetry: false }]
]) {
  test(`a refusal of the proxy's own for ${reason} keeps its words in the answer`, async (t) => {
    linesOf(t);
    const refusal = () => pictureOver(Object.assign(new Error("Said by the proxy."), members));
    await assertNotPrepared(t, refusal(), QUALITY, "Could not prepare the quality variant: Said by the proxy.");
    await assertNotPrepared(t, refusal(), SOUNDTRACK, "Could not prepare the audio rendition: Said by the proxy.");
  });
}

test("a soundtrack that does not suit the viewer keeps the words of the refusal", async (t) => {
  linesOf(t);
  const picture = pictureOver(Object.assign(new Error("No output suits this viewer: slow."), { code: OUTPUT_UNAVAILABLE }));
  await assertNotPrepared(t, picture, SOUNDTRACK, "Could not prepare the audio rendition: No output suits this viewer: slow.");
});

/** The serving of one output whose store throws `error` when it is asked for a header or a piece. */
function servingThatFails(error) {
  const fails = () => { throw error; };
  const output = { id: BASE_ID, outputKey: "key", segmentFormat: { ...fmp4Format, needsSegmentRewrite: true, explicitTimesMuxerArgs: undefined },
    timeline: { boundaries: [0, 4, 8] }, useSyntheticPlaylist: false };
  return new SegmentServing({
    outputs: { get: () => output, touch() {} },
    segmentStore: { pathOfName: () => import.meta.filename, readSegmentBytes: fails, pathFor: fails, isClosed: () => true, initOf: () => null, forget() {} },
    cushion: { reportCushionFor() {} },
    coldStarts: { noteSegmentServed: () => null },
    encodeRuns: { hasFailed: () => false, isLive: () => false, liveRunsOf: () => [], noteWanted() {} },
    outputTimes: { segmentStartTime: () => 4, publishedStartTime: () => 4, segmentIndexForTime: () => 0 },
    viewerSecondsOn: () => 0,
    runStartTimeFor: () => 0
  });
}

for (const [what, fileName] of [["a header", fmp4Format.initFileName], ["a piece", "segment-00001.mp4"]]) {
  test(`an unexpected error in the serving of ${what} is once in the log and not in the answer`, async (t) => {
    const lines = linesOf(t);
    const real = servingThatFails(unexpected());
    const app = await appOfAllRoutes(t, { serving: { getFileStream: (...asked) => real.getFileStream(...asked),
      subscribeFileChange: () => ({ changed: new Promise(() => {}), release() {} }) } });
    const answer = await app.inject(`/transcode/${BASE_ID}/${fileName}`);
    assert.equal(answer.statusCode, 500, answer.payload);
    assertProblem(answer.json(), 500, { detail: `Could not serve ${fileName}.`, canRetry: false });
    assertLogged(lines, [BASE_ID, fileName]);
  });
}

const SUBTITLE = "/api/subtitles?sourceKey=source&fileIndex=0";

/** The answer to a subtitle file that is read by `readRange`, over the real owner of the reading. */
async function subtitleAnswer(t, { label = "film.srt", fileSize = 50, readRange = () => assert.fail("a refused file is not read") }) {
  const subtitles = new SubtitleOrchestrator({});
  await subtitles.inspectFile({ sourceKey: "source", fileIndex: 0, label, fileSize, readRange });
  const app = await appOfAllRoutes(t, { subtitles, sourceRegistry: { get: () => ({}) },
    torrentPool: { knownTorrent: () => ({ files: [{ name: label, length: fileSize }] }) } });
  return app.inject(SUBTITLE);
}

test("an unexpected error in the reading of a subtitle file is once in the log and not in the answer", async (t) => {
  const lines = linesOf(t);
  const answer = await subtitleAnswer(t, { readRange: async () => { throw unexpected(); } });
  assert.equal(answer.statusCode, 422, answer.payload);
  assertProblem(answer.json(), 422, { detail: "Could not read the subtitle file." });
  assertLogged(lines, ["source"]);
});

for (const [reason, file] of [
  ["subtitle-format-not-supported", { label: "film.sup" }],
  ["subtitle-size-not-supported", { fileSize: 8 * 1024 * 1024 + 1 }]
]) {
  test(`a subtitle file refused as ${reason} keeps the words of the refusal`, async (t) => {
    const answer = await subtitleAnswer(t, file);
    assert.equal(answer.statusCode, 422, answer.payload);
    assertProblem(answer.json(), 422, { detail: reason });
  });
}

/** An ffprobe that cannot be started: Node's error names the program by its path. */
function spawnThatFails() {
  const child = Object.assign(new EventEmitter(), { kill() {} });
  for (const name of ["stdout", "stderr"]) child[name] = Object.assign(new EventEmitter(), { setEncoding() {} });
  setImmediate(() => { child.emit("error", unexpected({ code: "ENOENT" })); child.emit("close", -2); });
  return child;
}

/** What is asked of a film whose bytes cannot be read, or whose ffprobe cannot be started. */
const UNREADABLE = {
  "the reading of its bytes": () => ({ readRange: async () => { throw unexpected(); } }),
  "the start of ffprobe": () => {
    const requests = new ProbeRequests({ publish() {} });
    const bytes = Buffer.alloc(4096, "text ");
    return { readRange: async (start, end) => bytes.subarray(start, end + 1),
      probe: (statement, onRecord) => requests.read({ sourceKey: "source", fileIndex: 0, statement,
        probe: ({ signal }) => probePackets({ url: "http://127.0.0.1:9/media", statement, signal, onRecord, ffprobeBin: "ffprobe", spawnProcess: spawnThatFails }) }) };
  }
};

/** The film of these checks, read by `read`. */
const filmReadBy = (read) => ({ sourceKey: "source", fileIndex: 0, label: "film.mkv", requestId: "request-one", fileSize: 4096, ...read });

for (const [what, reading] of Object.entries(UNREADABLE)) {
  test(`an unexpected error in ${what} is in the log and not in the answer for a playback plan`, async (t) => {
    const lines = linesOf(t);
    const containers = new ContainerOrchestrator();
    const film = filmReadBy(reading());
    const playbackPlanner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9",
      sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
      torrentPool: { getTorrent: async () => ({ files: [{ name: film.label, length: film.fileSize }] }) },
      readDeclarations: () => readPlaybackDeclarations(containers, film) });
    const app = await appOfAllRoutes(t, { playbackPlanner });
    const answer = await app.inject({ method: "POST", url: "/api/playback-plan", payload: { sourceKey: "source", fileIndex: 0 } });
    assert.equal(answer.statusCode, 500, answer.payload);
    assertProblem(answer.json(), 500, { detail: "Failed to prepare playback plan.", canRetry: true });
    assertEscaped(lines);
  });
}

/** What a session whose input is resolved by `resolve` answers for a file of it, and says as `error` in its progress. */
async function answersOverInput(t, resolve, key = "the-output") {
  const { manager, cleanup } = managerWithOwnStore({ planless: true, encodeInputs: null, encodeInputResolution: { resolve } });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  const session = outputOn(manager, { id: BASE_ID, key, spec: outputSpec({ transcodeVideo: false }), segmentCount: 5 });
  manager.viewers.of(session, VIEWER).moveTo(0);
  manager.encodeInputs.take(session, 0, 0, 0);
  await settle(3);
  const app = await appOfAllRoutes(t, { serving: manager.serving, viewerRequests: manager.viewerRequests });
  const file = await app.inject(`/transcode/${BASE_ID}/segment-00000.mp4?consumer=${VIEWER}`);
  const progress = await app.inject(`/api/transcode-sessions/${BASE_ID}/progress?consumer=${VIEWER}`);
  assert.equal(progress.statusCode, 200, progress.payload);
  return { file, error: progress.json().error };
}

for (const [what, resolve, said] of [
  ["an unexpected error", async () => { throw unexpected(); }, "input-preparation-failed: Could not prepare the input."],
  ["a refusal of the proxy's own", async () => { throw Object.assign(new Error("Said by the proxy."), { code: "MEDIA_BYTES_UNAVAILABLE" }); },
    "input-preparation-failed: Could not prepare the input: Said by the proxy."],
  ["a result with a message", async () => ({ kind: "terminal", reason: "media-read-failed", message: "Said by the reader." }), "media-read-failed: Said by the reader."],
  ["a result without a message", async () => ({ kind: "terminal", reason: "selected-track-is-absent" }), "selected-track-is-absent"]
]) {
  test(`a session whose input ended in ${what} says so in the answer for its file and in its progress`, async (t) => {
    const lines = linesOf(t);
    const { file, error } = await answersOverInput(t, resolve);
    assert.equal(file.statusCode, 500, file.payload);
    assertProblem(file.json(), 500, { detail: said, canRetry: false });
    assert.equal(error, said);
    if (what === "an unexpected error") assertLogged(lines, ["the-output"]);
  });
}

test("the name of an output and the words of its input are one line of the log", async (t) => {
  const lines = linesOf(t);
  await answersOverInput(t, async () => ({ kind: "terminal", reason: "media-read-failed", message: "Said by\nthe reader." }), "the\noutput");
  assert.deepEqual(lines.filter((line) => line.startsWith("encode input output=")),
    ["encode input output=the\\u000aoutput terminal=media-read-failed: Said by\\u000athe reader."]);
});

/** What the reading of a subtitle track's lines gives when `readTracks` of the file is this, and its lines of the log. */
async function cuesOver(t, readTracks) {
  const lines = linesOf(t);
  const subtitles = new SubtitleOrchestrator({ containerFor: async () => ({ readTracks }) }, { trackCues: { readingOf: () => ({}) } });
  const given = [];
  const result = await subtitles.inspectPackets({ sourceKey: "a\nb", fileIndex: 3, subtitleTrackIndex: 2, requestId: "one", fileSize: 30,
    packetInterval: { from: 0, to: 2, trackIds: [3] }, readRange: async () => null, onReadResult: (_statement, told) => { given.push(told); } });
  assert.deepEqual(given, [result]);
  return { lines, result };
}

test("an unexpected error in the reading of a track's lines is once in the log and not in the result", async (t) => {
  const { lines, result } = await cuesOver(t, async () => { throw unexpected({ code: "EIO" }); });
  assert.deepEqual(result, { kind: "terminal", reason: "subtitle-cue-read-failed", requestId: "one" });
  assertLogged(lines, ["a\\u000ab:3 track 2"]);
});

test("what the reader says of a track's lines is once in the log and in the result", async (t) => {
  const { lines, result } = await cuesOver(t, async () => []);
  assert.deepEqual(result, { kind: "terminal", reason: "subtitle-cue-read-failed", requestId: "one", message: "The selected subtitle track is not supported." });
  assert.equal(lines.filter((line) => line.endsWith("a\\u000ab:3 track 2 could not be read: The selected subtitle track is not supported.")).length, 1, lines.join("\n"));
});

/** The state and the reason that a page is given for the chapters of a film. */
async function chaptersOver(containers, fileFor) {
  const { promise, resolve } = Promise.withResolvers();
  new ChapterOrchestrator({ containers, fileFor, onChanged: ({ result }) => resolve(result) }).read("source", 0);
  const { state, reason } = await promise;
  return { state, reason };
}

test("an unexpected error in the reading of the chapters is in the log and not in what the page is given", async (t) => {
  const lines = linesOf(t);
  const film = filmReadBy(UNREADABLE["the reading of its bytes"]());
  assert.deepEqual(await chaptersOver(new ContainerOrchestrator(), async () => film), { state: "error", reason: "media-read-failed" });
  assertEscaped(lines);
});

test("an unexpected error in the search for the bytes held of a film is not in the chapters the page is given", async (t) => {
  linesOf(t);
  // A Matroska header is all that the choice of the reader asks for.
  const bytes = Buffer.concat([Buffer.from("1a45dfa380", "hex"), Buffer.alloc(4091)]);
  const film = filmReadBy({ readRange: async (start, end) => bytes.subarray(start, end + 1), heldRanges: async () => { throw unexpected(); } });
  assert.deepEqual(await chaptersOver(new ContainerOrchestrator(), async () => film), { state: "error", reason: "media-read-failed" });
});

test("an unexpected error in the search for the file of the chapters is not in what the page is given", async () => {
  assert.deepEqual(await chaptersOver({}, async () => { throw unexpected(); }), { state: "error", reason: "chapter-request-failed" });
});

test("what the reader says of damaged chapters is given to the page in its own words", async (t) => {
  linesOf(t);
  // A Matroska file: its header, a segment, the chapters, and in them an edition of 15 bytes that has none.
  const bytes = Buffer.from("1a45dfa380" + "1853806788" + "1043a77083" + "45b98f", "hex");
  const film = filmReadBy({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1) });
  assert.deepEqual(await chaptersOver(new ContainerOrchestrator(), async () => film),
    { state: "error", reason: "Chapter element exceeds its parent" });
});

test("a source key with the end of a line does not begin another line of the log at the start of a session", async (t) => {
  const lines = linesOf(t);
  const app = await appOfAllRoutes(t, { viewerRequests: { createOrGetSession: async () => { throw new Error("x"); } } });
  await app.inject({ method: "POST", url: "/api/transcode-sessions", payload: { sourceKey: "k\nforged", fileIndex: 0, consumerId: VIEWER } });
  assert.equal(lines.find((line) => line.startsWith("transcode-sessions: "))?.split("\n")[0], "transcode-sessions: k\\u000aforged:0 failed to prepare: x");
});

test("a source key with the end of a line does not begin another line of the log in the figures of a source", async (t) => {
  const lines = linesOf(t);
  const app = await appOfAllRoutes(t, { sourceRegistry: { get: () => ({ sourceType: "torrent", source: "fixture" }) },
    torrentPool: { knownTorrent() { throw new Error("x"); } } });
  await app.inject("/api/sources/k%0Aforged/stats");
  const said = lines.filter((line) => line.startsWith("stats: "));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.ok(said[0].startsWith("stats: getTorrent failed for k\\u000af"), said[0]);
  assert.equal(said[0].includes("\n"), false, said[0]);
});

// The lines of the readers that no answer is made of. Each has a text of the page or of the torrent beside the message.
for (const [what, about, fails] of [
  ["a table of keyframes", "fi\\u000alm", async () => {
    const tables = new KeyframeTables({ readTable: async () => { throw unexpected(); } });
    await assert.rejects(tables.read({ sourceKey: "source", fileIndex: 0, logName: "fi\nlm" }));
  }],
  ["a walk of a film's subtitles", "k\\u000aey", () => new SubtitleWalk({ torrents: { knownTorrent() { throw unexpected(); } }, isWanted: () => true, logger })
    .pushFreshCues("k\ney", 0)],
  ["a track of a walk", "track 7", async (t) => {
    t.after(() => { forgetSubtitles("escaped"); });
    await warmSubtitleCues({ sourceKey: "escaped", fileIndex: 0, name: "film.mkv", length: 100, heldRanges: async () => [[0, 99]],
      readHeld: async () => null, wantedSeconds: () => [], askAgain() {},
      container: async () => ({ readSubtitlePlan: async () => ({ tracks: [{ trackNumber: 7, declaredIndex: 0 }], declared: [], secondsPerTick: 1 }),
        readHeldCues: async () => { throw unexpected(); } }) });
  }],
  ["a map made again after a probe", "k\\u000aey", async (t) => {
    const film = filmJoins();
    t.mock.method(film.downloadMaps, "refresh", async () => { throw unexpected(); });
    film.probeAnswered({ sourceKey: "k\ney", fileIndex: 0 });
    await settle();
  }],
  ["a repeated probe", "k\\u000aey:0:ffprobe:packets", () => filmJoins().probeFailed({ key: "k\ney:0:ffprobe:packets" }, unexpected())]
]) {
  test(`an unexpected error in ${what} is one line of the log`, async (t) => {
    const lines = linesOf(t);
    await fails(t);
    const said = lines.filter((line) => line.includes("fixture"));
    assert.equal(said.length, 1, lines.join("\n"));
    assert.ok(said[0].includes(SAID), said[0]);
    assert.ok(said[0].includes(about), said[0]);
    assert.equal(said[0].includes("\n"), false, said[0]);
  });
}

for (const [what, readTable] of [
  ["read", async () => ({ times: [0, 1], tolerance: 0 })],
  ["whose bytes have not come", async () => { throw new BytesUnavailable(0, 9, 0); }],
  ["that waits for memory", async () => { throw new IndexMemoryUnavailable(9); }]
]) {
  test(`the name of a film whose table of keyframes is one ${what} is one line of the log`, async (t) => {
    const lines = linesOf(t);
    await new KeyframeTables({ readTable }).read({ sourceKey: "source", fileIndex: 0, logName: "fi\nlm" }).catch(() => {});
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.ok(lines[0].startsWith('keyframe index "fi\\u000alm": '), lines[0]);
  });
}

/** What writes a text of a request as one line. */
const ESCAPES = /\b(?:escapeLogLine|escaped|viewerInLine)\(|\bJSON\.stringify\(/;

/** The places of `code` where a text for a line has the name of a viewer as it came, whatever the variable is called. */
function rawViewerNames(code) {
  const inText = [...code.matchAll(/\b(?:viewer|consumer)[= ]\$\{([^}]*)\}/g)];
  const inCalls = [...code.matchAll(/\blog(?:ger)?(?:\??\.(?:debug|info|success|warn|error))?(?:\?\.)?\(([\s\S]*?)\);/g)].flatMap((call) =>
    [...call[0].matchAll(/\$\{((?:[\w#?]+\.)*#?(?:consumerId|viewerId|consumer)|(?:[\w#?]+\.)*viewer\??\.id)\}/g)]
      .map((found) => Object.assign(found, { index: call.index + found.index })));
  const isWritten = (value) => ESCAPES.test(value) ||
    (/^\w+$/.test(value) && new RegExp(`\\b(?:const|let) ${value} = [^;]*(?:${ESCAPES.source})`).test(code));
  return [...new Set([...inText, ...inCalls].filter(([, value]) => !isWritten(value)).map(({ index }) => code.slice(0, index).split("\n").length))];
}

test("the check of the names of viewers finds each way to write one as it came", () => {
  for (const line of ["logger.info(`a ${consumerId}`);", "this.#logger?.info(`consumer=${this.id}: x`);", "log(`for ${viewer.id}`);", "logger.warn(`for ${this.#viewerId}`);",
    "const prefix = `a viewer=${anything.else}:`;", "const consumer = consumerId; logger.info(`for ${consumer}`);"]) {
    assert.deepEqual(rawViewerNames(line), [1], line);
  }
  for (const line of ["logger.info(`a ${escapeLogLine(consumerId)}`);", "const consumer = JSON.stringify(consumerId).slice(1, -1); logger.info(`for ${consumer}`);",
    "log(`viewer=${escaped(viewer.id)}`);", "const key = `${height}:${consumerId}`;"]) {
    assert.deepEqual(rawViewerNames(line), [], line);
  }
});

test("no line of the log writes the name of a viewer as it came", () => {
  const files = ["server.js", ...["bin", "routes", "services", "store"].flatMap(jsFilesUnder)];
  assert.deepEqual(files.flatMap((file) => rawViewerNames(codeOf(sourceOf(file)))
    .map((line) => `${file.replace(/^.*?\/(?=(?:bin|routes|services|store)\/)/, "")}:${line}`)), []);
});

test("no line of the log writes the reason a page gives as it came", () => {
  const files = ["server.js", ...["bin", "routes", "services", "store"].flatMap(jsFilesUnder)];
  const found = files.flatMap((file) => {
    const code = codeOf(sourceOf(file));
    return [...code.matchAll(/\blogger\??\.(?:debug|info|success|warn|error)(?:\?\.)?\(([\s\S]*?)\);/g)].flatMap((call) =>
      [...call[0].matchAll(/\$\{logReason\}/g)].map(({ index }) =>
        `${file.replace(/^.*?\/(?=(?:bin|routes|services|store)\/)/, "")}:${code.slice(0, call.index + index).split("\n").length}`));
  });
  assert.deepEqual(found, []);
});
