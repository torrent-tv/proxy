import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

import * as contract from "../../contract/envelope.js";
import { createReader, createWriter } from "../../contract/replica.js";
import { handleApiClientLogsPost } from "../../routes/api/client-logs/post.js";
import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { handleApiTranscodeSessionsPost } from "../../routes/api/transcode-sessions/post.js";
import { handleTranscodeSessionFileGet } from "../../routes/transcode/session-file/get.js";
import { EncodeRuns } from "../../services/encode/EncodeRuns.js";
import { OutputTimes } from "../../services/encode/OutputTimes.js";
import { Renditions } from "../../services/encode/Renditions.js";
import { AudioOutput, CutGrid, OUTPUT_NO_CAPACITY, OutputSpec, VideoOutput } from "../../services/encode/output/index.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SegmentServing } from "../../services/server/SegmentServing.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { createViewerIntents } from "../../services/server/viewer-intents.js";
import { SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { createViewerStores } from "../../services/viewer/ViewerStores.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { forwardLogsTo, logger as productionLogger } from "../../utils/logger.js";
import { SourceWaitTrace, openingForRequest } from "../../utils/wait-trace.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { fakeProcess } from "./helpers/encode-run.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { NO_MATERIAL } from "./helpers/no-material.js";
import { fullReport, reportOf } from "./helpers/viewer-reports.js";
import { settle } from "./helpers/wait.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { createWire, openPage } from "./support/viewer-page.js";
import { assertProblem } from "./helpers/problem-answers.js";

const BOUND = 5000;
const SOURCE = "private-source-fixture";
const PAGE = "page-observer";
const VIEWER = "e2451887-6d86-4ef0-8eea-b06a6dd39cca";
const PICTURE = "1111111122223333";
const SOUND = "2222222233334444";
const INIT = Buffer.from("owner init");
const SEGMENT = Buffer.from("owner fragment");
// No app composition root, torrent, real encoder, peer connection, socket or
// fixed port is started. Fastify injects locally; native channels are fakes.
const inert = () => {};
const logger = { info: inert, warn: inert, error: inert };

function headerOf(request, seekId = SEEK_A, generation = 0, action = "viewing", revision = 1) {
  return {
    "x-ttv-wait-trace": PAGE, "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "0",
    "x-ttv-actual-context": JSON.stringify({ page: PAGE, action, revision,
      consumer: VIEWER, seekId, request }),
    "x-ttv-opening-generation": JSON.stringify(generation)
  };
}

function delivery(rows, row, kind) {
  const matches = rows.filter(value => value.event === "delivery-edge" &&
    (row === undefined || value.row === row) && (kind === undefined || value.kind === kind));
  for (const value of matches) assert.equal(contract.validateActualTrace(value), null, JSON.stringify(value));
  return matches;
}

function predecessorOf(rows, edge) {
  const ref = edge?.predecessor;
  return ref && rows.find(value => value.incarnation === ref.owner && value.op === ref.op &&
    value.sequence === ref.sequence && value.phase === ref.phase && value.sequence < edge.sequence);
}

async function servingUnder(t, { traced = true, mode = "file", audio = "separate", refuse = false, realInventory = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ttv-delivery-"));
  const app = Fastify();
  const rows = [];
  const viewers = new Viewers();
  const outputs = new OutputCatalog();
  const seekChanges = [];
  const placements = [];
  const planned = [];
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let deferred = false;
  let openings = 0;
  let now = 10;
  const trace = new SourceWaitTrace({ incarnation: "proxy-owner", now: () => now, emit: row => rows.push(row),
    ownsContext: (req, context, source, registration) => requests.traceOwnershipOf(context, req, source, registration) });
  trace.install(app);
  let derived = 0;
  const stamps = [];
  const format = { ...fmp4Format, needsSegmentRewrite: mode === "rewrite", explicitTimesMuxerArgs: () => mode === "file" ? null : ["-test-grid"],
    extractInit(bytes) { derived++; return bytes.subarray(0, INIT.length); },
    prepareSharedInit: bytes => bytes, countInitTracks: () => 1, countSegmentTracks: () => 1,
    stripInit: bytes => bytes.subarray(INIT.length), judgeTracks: () => ({ whole: true }),
    readSegmentStartSeconds: () => null,
    prepareSegmentBytes(bytes, { startSeconds }) {
      stamps.push(startSeconds);
      return Buffer.concat([Buffer.from("stamped:"), bytes]);
    }
  };
  const store = new SegmentStore({ root });
  const outputTimes = new OutputTimes({ segmentDurationSec: 4 });
  const picture = {
    id: PICTURE, outputKey: "private-picture-output", file: { sourceKey: SOURCE, fileIndex: 0, width: 1280, height: 720 },
    output: { encodeHeight: 720 }, spec: { carries: audio === "muxed" ? "muxed" : "video-only", carriesAudioSeparately: audio === "separate", transcodesVideo: true }, timeline: new Timeline({ boundaries: [0, 4, 8], cutGrid: "uniform" }), segmentFormat: format,
    useSyntheticPlaylist: true, playlistText: "#EXTM3U\n#EXT-X-ENDLIST\n"
  };
  const sound = { ...picture, id: SOUND, outputKey: "private-sound-output", spec: { carries: "audio-only" } };
  const selectedAudio = ["separate", "muxed"].includes(audio);
  const inventory = selectedAudio ? [{ index: 0, fileIndex: 0, sourceTrackIndex: 0, language: "en", codec: "aac" }] :
    audio === "absent" ? [] : null;
  if (realInventory) {
    const grid = new CutGrid({ kind: "uniform", fileIndex: 0 });
    const video = new VideoOutput({ fileIndex: 0, encode: { width: 1280, height: 720, fps: 25 } });
    const soundtrack = new AudioOutput({ fileIndex: 0, trackIndex: 0, transcode: false });
    const common = { sourceKey: SOURCE, segmentFormatId: fmp4Format.id, grid };
    picture.spec = new OutputSpec({ ...common, video, audio: ["muxed", "unknown-muxed"].includes(audio) ? soundtrack : null });
    sound.spec = new OutputSpec({ ...common, audio: soundtrack });
  }
  for (const output of realInventory && audio !== "separate" ? [picture] : [picture, sound]) {
    outputs.set(output.id, output);
    store.useFormat(output.outputKey, format);
    store.directoryFor(output.outputKey);
  }
  function seek(id = SEEK_A, positionSeconds = 2, fileIndex = 0, paused) {
    const answer = adoptSeek({ viewerRequests: requests }, VIEWER, { id, positionSeconds, sourceKey: SOURCE, fileIndex, paused });
    assert.deepEqual(answer, { adopted: true });
    seekChanges.push([id, positionSeconds, fileIndex]);
  }
  const isPictureSource = ({ sourceKey, fileIndex }) => sourceKey === SOURCE && fileIndex === 0;
  const getCachedAudioTracks = file => realInventory ? (isPictureSource(file) ? inventory : null) :
    audio === "separate" ? [{ index: 0, language: "en" }] : [];
  const getCachedMediaInfo = file => isPictureSource(file) && inventory ?
    { videoCodec: "h264", ...(selectedAudio ? { audioCodec: "aac" } : {}) } : null;
  const playlistBuilder = new Renditions({ outputs, logger, getCachedAudioTracks, getCachedMediaInfo,
    audioBeingWarmedOf: () => null,
    audioStartSecondsFor: () => 2, encodeRuns: { progressOf: () => null }, createOrGetSession: async () => null,
    placeViewerOn(output, viewerId, seconds) { viewers.of(output, viewerId); placements.push(seconds); },
    audioChoiceOf: () => !realInventory || selectedAudio ? { trackIndex: 0, transcode: false } : { trackIndex: -1, transcode: false },
    audioRenditionName: () => "Fixture sound",
    openingTraceFor: source => trace.hasOpening(source) ? trace.openingTrace : null });
  const renditions = realInventory ? playlistBuilder : {
    buildMasterPlaylist: (...args) => playlistBuilder.buildMasterPlaylist(...args),
    declaredTracks: output => ({ video: output.id === PICTURE, audio: output.id === SOUND || audio === "muxed" }),
    soundtrackOf: () => ({ trackIndex: 0 }),
    servesAudioSeparately: () => audio === "separate",
    playbackAudioOutputFor: () => sound,
    async openSoundtrack(_output, _viewer, seconds) { placements.push(seconds); return sound; }
  };
  const requests = new ViewerRequests({ viewers, outputs, renditions, getCachedAudioTracks, getCachedMediaInfo, viewerPlaybackState: new ViewerPlaybackState(),
    observeWait: (...args) => trace.source(...args), onSeekAdopted: () => trace.pruneViewers(viewers),
    opening: { async open({ startPositionSeconds, claim }) {
      const existed = openings > 0;
      openings++;
      entered.resolve(startPositionSeconds);
      if (deferred) await resume.promise;
      const output = outputs.get(PICTURE);
      const admission = claim(output);
      if (!admission.admitted) {
        throw Object.assign(new Error(admission.reason), {
          code: OUTPUT_NO_CAPACITY, details: { reason: admission.reason, figures: null }
        });
      }
      return { output, existed, audio: null, verdict: null };
    } },
    admitsWatching: () => refuse ? { admitted: false, reason: "fixture-no-room" } : { admitted: true },
    activeOutputFor: ({ base }) => base,
    quality: { offeredHeights: () => [], standingAskFor: () => 0, standingAskIsUrgent: () => false },
    qualityOffer: { offeredHeights: () => [] },
    minimumBufferSecondsFor: () => null, servingVerdictOf: () => null,
    playbackReadiness: { subtitleTerm: () => null },
    startupWaitMs: 5000, segmentDurationSec: 4,
    encodeRuns: { progressOf: () => ({ processedSeconds: 5, totalSeconds: 8, percent: 62.5, updatedAt: 123 }),
      wireStateOf: () => "active", inputBytesOf: () => 321, failureOf: () => null },
    chooseAudioTrack: inert, noteServingVerdict: inert, planEncodersSoon: () => planned.push("plan"),
    holdForResponse: () => inert });
  const serving = new SegmentServing({
    outputs, viewers, segmentStore: store, buildMasterPlaylist: (...args) => renditions.buildMasterPlaylist(...args),
    declaredTracks: (...args) => renditions.declaredTracks(...args),
    coldStarts: { noteSegmentServed: () => null }, cushion: { reportCushionFor: inert },
    encodeRuns: { hasFailed: () => false, isWaitingForInput: () => false, isLive: () => false, liveRunsOf: () => [],
      noteWanted: inert, noteRunProducedSegment: inert, progressOf: () => null, earliestStartOf: () => null, planEncodersSoon: inert },
    runStartTimeFor: () => 0, viewerSecondsOn: () => 2, outputTimes,
    encodeOrchestrator: { rankAt: () => ({ rank: 0, topRank: 0 }) },
    observeWait: (...args) => trace.source(...args), openingTraceFor: source => trace.hasOpening(source) ? trace.openingTrace : null
  });
  // The actual owner hooks accept the same headers and scope as production;
  // neither this setup nor any fake dependency writes delivery evidence.
  app.post("/api/transcode-sessions", (req, reply) => handleApiTranscodeSessionsPost(req, reply,
    { viewerRequests: requests, renditions, outputs, quality: { offeredHeights: () => [] }, lookaheadSeconds: 12, openingForRequest }));
  app.get("/transcode/:sessionId/:fileName", (req, reply) => handleTranscodeSessionFileGet(req, reply,
    { serving, viewerRequests: requests, openingForRequest }));
  app.get("/api/transcode-sessions/:sessionId/progress", (req, reply) =>
    handleApiTranscodeSessionsProgressGet(req, reply, { viewerRequests: requests, openingForRequest }));
  t.after(async () => {
    resume.resolve();
    await app.close();
    store.dropAll("test complete");
    await rm(root, { recursive: true, force: true });
  });
  seek();
  return { app, rows, trace, store, requests, viewers, outputs, picture, sound, serving, outputTimes, placements, planned, seekChanges, seek, entered, resume,
    replacePicture() {
      outputs.delete(picture.id);
      const replacement = { ...picture };
      outputs.set(picture.id, replacement);
      openings = 0;
      return replacement;
    },
    stamps, setDeferred: () => { deferred = true; }, at: seconds => { now = seconds; }, countDerives: () => derived,
    post: (request, id = SEEK_A, generation = 0) => app.inject({
      method: "POST", url: "/api/transcode-sessions", headers: traced ? headerOf(request, id, generation) : {},
      payload: { sourceKey: SOURCE, fileIndex: 0, transcodeVideo: true, consumerId: VIEWER, audioRenditions: true } }),
    get: (output, file, request, headers = headerOf(request)) => app.inject({
      method: "GET", url: `/transcode/${output.id}/${file}?consumer=${VIEWER}`,
      headers: traced ? headers : {} })
  };
}

test("real allocation names the new output and same-lifetime reuse before any physical media list", { timeout: BOUND }, async (t) => {
  const on = await servingUnder(t);
  const off = await servingUnder(t, { traced: false });
  const calls = [["allocation-new", 0], ["allocation-reused", 1]];
  for (const [request, gen] of calls) {
    const a = await on.post(request, SEEK_A, gen);
    const b = await off.post(request, SEEK_A, gen);
    assert.equal(a.statusCode, 200, a.body);
    assert.deepEqual(a.json(), b.json());
    assert.equal(a.json().sessionId, PICTURE);
  }
  assert.deepEqual(on.planned, off.planned);
  assert.deepEqual(on.placements, off.placements);
  assert.deepEqual(delivery(off.rows), []);
  const allocations = delivery(on.rows, "B1");
  const fresh = allocations.find(row => row.kind === "output-new" && row.request === calls[0][0] && row.outcome === "success");
  const reused = allocations.find(row => row.kind === "output-reused" && row.request === calls[1][0] && row.outcome === "success");
  assert.ok(fresh?.output, "owner POST records new output allocation with an exact request and lifetime");
  assert.equal(reused?.output, fresh.output, "same live output reuse does not assign a new output alias");
  assert.notEqual(reused?.op, fresh.op, "each allocation is a separate operation");
  assert.deepEqual([fresh.scope.generation, reused.scope.generation], [0, 1]);
  assert.ok(!delivery(on.rows, "MediaList").some(row => row.kind === "list-physical" && row.outcome === "success"),
    "allocation proves no physical list arrival");
  assert.doesNotMatch(JSON.stringify(delivery(on.rows)), /private-source-fixture|\/transcode\/|private-picture-output/);
});

test("allocation uses the newly adopted position without changing the accepted request into the new seek", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.setDeferred();
  const answer = run.post("allocation-a");
  assert.equal(await Promise.race([run.entered.promise, answer.then(reply => assert.fail(reply.body))]), 2);
  run.at(20);
  run.seek(SEEK_B, 7.25);
  run.at(25);
  run.resume.resolve();
  assert.equal((await answer).statusCode, 200);
  assert.deepEqual(run.placements, [7.25], "the actual soundtrack opener follows the newly adopted seek");
  const marks = delivery(run.rows, "B4.alloc", "position");
  const initial = marks.find(row => row.value === 2 && row.request === "allocation-a" && row.scope.seekId === SEEK_A);
  assert.ok(initial, "capture the position consumed at initial allocation under its original accepted scope");
  const later = marks.find(row => row.value === 7.25 && row.scope.seekId === SEEK_B);
  assert.ok(later, "latest soundtrack placement names the actually adopted seek, never the original seek");
  assert.ok(!marks.some(row => row.value === 7.25 && row.scope.seekId === SEEK_A));
  if (later.request !== undefined) assert.equal(later.request, "allocation-a");
  const adoption = predecessorOf(run.rows, later);
  assert.equal(adoption?.kind, "allocation-seek", "latest position links to its exact B4 adoption edge");
  assert.equal(adoption.scope.seekId, SEEK_B);
  assert.equal(adoption.scope.consumer, VIEWER);
  assert.equal(predecessorOf(run.rows, adoption), initial, "seek adoption names the exact earlier position A");
  assert.equal(adoption.reason, "seek-changed", "the owner explains why it consumed a different position");
  const accepted = delivery(run.rows, "B1", "allocation").find(row => row.request === "allocation-a" &&
    row.scope.seekId === SEEK_A);
  assert.ok(accepted, "the accepted request itself keeps its old attempt scope");
  const terminal = delivery(run.rows, "B1", "output-new").find(row => row.request === "allocation-a" &&
    row.phase === "end" && row.outcome === "success");
  assert.ok(terminal?.output, "the successful allocation names the output it actually returned");
  assert.deepEqual(terminal.scope, accepted.scope, "the output terminal preserves the whole accepted A scope");
  assert.ok(!delivery(run.rows, "B4.alloc").some(row => row.phase === "dispatch"),
    "the retired post-allocation seek dispatch is not recreated");
});

test("init returned from the retained sound header is not a newly produced picture header or browser delivery", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.store.keepInit(run.sound.outputKey, INIT);
  await writeFile(path.join(run.store.pathFor(run.picture.outputKey), fmp4Format.initFileName), Buffer.from("picture header"));
  const first = await run.get(run.picture, fmp4Format.initFileName, "init-picture");
  const second = await run.get(run.sound, fmp4Format.initFileName, "init-sound");
  assert.deepEqual([first.statusCode, first.body, second.statusCode, second.body], [200, "picture header", 200, INIT.toString()]);
  const file = delivery(run.rows, "P13.v", "init-file").find(row => row.request === "init-picture" && row.outcome === "success");
  const kept = delivery(run.rows, "P13.a", "init-retained").find(row => row.request === "init-sound" && row.outcome === "success");
  assert.equal(file?.initMode, "opening-file", "the actual read from the opening picture file must be observed");
  assert.equal(kept?.initMode, "proxy-retained", "the actual retained audio init is proven by its owner");
  assert.equal(file.sizeBytes, first.rawPayload.length);
  assert.equal(kept.sizeBytes, second.rawPayload.length);
  assert.ok(file.output && kept.output && file.output !== kept.output);
  assert.ok(!run.rows.some(row => row.event === "delivery-counter" && row.layer === "body-accepted"));
});

test("two concurrent init requests share the actual derived header, but both own a response", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "derive" });
  const output = run.picture;
  const name = "making-r1-00001.mp4";
  await writeFile(path.join(run.store.pathFor(output.outputKey), name), Buffer.concat([INIT, SEGMENT]));
  run.store.publish(output.outputKey, name, output.segmentFormat);
  // Hold the actual first-piece read, not either HTTP response, until both
  // callers have entered SegmentServing.
  const read = run.store.readSegmentBytes.bind(run.store);
  const reading = Promise.withResolvers();
  const released = Promise.withResolvers();
  const both = Promise.withResolvers();
  let reads = 0;
  let calls = 0;
  const getFileStream = run.serving.getFileStream.bind(run.serving);
  t.mock.method(run.serving, "getFileStream", (...args) => {
    if (++calls === 3) both.resolve();
    return getFileStream(...args);
  });
  t.mock.method(run.store, "readSegmentBytes", async (...args) => {
    reads++;
    reading.resolve();
    await released.promise;
    return read(...args);
  });
  const pending = Promise.all([
    run.get(output, fmp4Format.initFileName, "derive-one"),
    run.get(output, fmp4Format.initFileName, "derive-two"),
    run.get(output, fmp4Format.initFileName, "derive-other-generation", headerOf("derive-other-generation", SEEK_A, 1))
  ]);
  try {
    await Promise.race([Promise.all([both.promise, reading.promise]), pending.then(() => assert.fail("no shared derivation was entered"))]);
  } finally {
    released.resolve();
  }
  const answers = await pending;
  assert.deepEqual(answers.map(reply => [reply.statusCode, reply.body]),
    Array.from({ length: 3 }, () => [200, INIT.toString()]));
  assert.equal(reads, 1);
  assert.equal(run.countDerives(), 1);
  const derivation = delivery(run.rows, "P13.v", "init-derived");
  assert.equal(new Set(derivation.map(row => row.op)).size, 1, "the actual first-piece derivation has one service operation");
  assert.ok(derivation.some(row => row.initMode === "first-piece" && row.sizeBytes === INIT.length));
  for (const request of ["derive-one", "derive-two", "derive-other-generation"]) {
    assert.ok(delivery(run.rows, "HTTP", "local-eof").some(row => row.request === request),
      `one shared derivation does not collapse the HTTP response for ${request}`);
  }
  const ready = delivery(run.rows, "P13.v");
  const sameGeneration = ready.find(row => {
    const proof = predecessorOf(run.rows, row);
    return row.request === "derive-two" && proof?.scope.generation === 0 && derivation.includes(proof);
  });
  assert.ok(sameGeneration, "a same-generation waiter names the exact shared derivation");
  const otherGeneration = ready.find(row => row.request === "derive-other-generation" &&
    row.kind === sameGeneration.kind && row.phase === sameGeneration.phase);
  assert.equal(otherGeneration?.scope.generation, 1);
  assert.equal(otherGeneration.reason, "missing-predecessor", "cross-generation reuse explicitly reports missing provenance");
  assert.equal(otherGeneration.predecessor, undefined, "a successful HTTP response cannot borrow old generation provenance");
});

test("opening playlist capability checks do not transmit a master and a retained list is not rebuilt", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const answer = await run.post("check-master");
  assert.equal(answer.statusCode, 200, answer.body);
  assert.equal(answer.json().masterPath, `/transcode/${PICTURE}/master.m3u8`);
  assert.ok(!answer.body.includes("#EXTM3U"));
  const actual = await run.get(run.picture, "master.m3u8", "served-master");
  const retained = await run.get(run.picture, "index.m3u8", "served-media");
  assert.equal(actual.statusCode, 200, actual.body);
  assert.match(actual.body, /#EXT-X-STREAM-INF:[^\n]+\nv\/720\/index\.m3u8/);
  assert.equal(retained.body, run.picture.playlistText);
  assert.ok(delivery(run.rows, "MasterList", "master-check").some(row => row.request === "check-master"),
    "the master's allocation capability check has its own non-delivery observation");
  assert.ok(delivery(run.rows, "MasterList", "build-master").some(row => row.request === "served-master"));
  assert.ok(delivery(run.rows, "MediaList", "list-retained").some(row => row.request === "served-media"));
  assert.ok(!delivery(run.rows, "MediaList", "build-media").some(row => row.request === "served-media"));
});

class FakeChannel {
  message = inert;
  closed = inert;
  sent = [];
  consumers = new Set();
  queue = 0;
  low = null;
  constructor(label, reply = true) { this.label = label; this.reply = reply; }
  getLabel() { return this.label; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  close() { this.closed(); }
  bufferedAmount() { return this.queue; }
  setBufferedAmountLowThreshold() {}
  onBufferedAmountLow(callback) { this.low = callback; }
  sendMessage(text) { this.note({ event: JSON.parse(text), nativeBytes: Buffer.byteLength(text) }); return true; }
  sendMessageBinary(raw) {
    const bytes = Buffer.from(raw);
    const wire = bytes.toString("ascii", 2, 2 + bytes[1]);
    const payload = bytes.subarray(2 + bytes[1]);
    this.note({ wire, done: (bytes[0] & 1) === 1, payload, nativeBytes: bytes.length });
    return this.reply;
  }
  note(frame) {
    this.sent.push(frame);
    for (const notify of this.consumers) notify(frame);
  }
  waitFor(predicate) {
    const previous = this.sent.find(predicate);
    if (previous) return Promise.resolve(previous);
    return new Promise(resolve => {
      const notify = frame => {
        if (!predicate(frame)) return;
        this.consumers.delete(notify);
        resolve(frame);
      };
      this.consumers.add(notify);
    });
  }
}

const requestOf = (path, request, headers = headerOf(request)) =>
  eventOf("http.request", `/viewers/${VIEWER}`, { method: "GET", path, query: `consumer=${VIEWER}`, headers, bodyBytes: 0 });
const cancelOf = wire => eventOf("http.cancel", `/viewers/${VIEWER}`, {}, { causationid: wire });

test("native handler separates producer wait, staged payload, retryable control and ambiguous native handoff", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  let mediaBody;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\//);
    if (url.includes("/healthz")) return new Response("temporarily unavailable", { status: 503, headers: { "x-fixture-header": "café" } });
    started.resolve();
    await release.promise;
    return new Response(new ReadableStream({
      start(controller) { mediaBody = controller; controller.enqueue(Buffer.from("0123456789")); },
      cancel() { cancelled.resolve(); }
    }));
  });
  const handler = createDataChannelHandler({ proxyId: "proxy-test", proxyPort: 9090, logger,
    bodyRoom: roomFor(), openingTrace: run.trace.openingTrace, sendChunkBytes: 6 });
  const media = new FakeChannel("proxy", false);
  const rawSend = media.sendMessageBinary.bind(media);
  media.sendMessageBinary = frame => { media.queue += frame.length; return rawSend(frame); };
  const control = new FakeChannel("proxy-control");
  const callbackRows = new Map();
  const sendControl = control.sendMessage.bind(control);
  const controlSends = t.mock.method(control, "sendMessage", text => {
    callbackRows.set(JSON.parse(text).id, run.rows.slice());
    return sendControl(text);
  });
  handler.handleChannel("association-one", media);
  handler.handleChannel("association-one", control);
  t.after(() => { media.close(); control.close(); release.resolve(); });
  const old = requestOf("/stream", "media-old");
  media.message(JSON.stringify(old));
  await started.promise;
  const held = run.rows.slice();
  const progress = requestOf("/healthz", "progress");
  const incoming = JSON.stringify(progress);
  control.message(incoming);
  const status = await control.waitFor(frame => frame.event?.causationid === progress.id);
  assert.equal(typeOf(status.event), "http.response");
  assert.equal(status.event.data.status, 503);
  const controlSend = controlSends.mock.calls.find(call => JSON.parse(call.arguments[0]).id === status.event.id);
  assert.equal(controlSend?.result, true, "the real control response reached a true native callback");
  const acceptedControlBytes = Buffer.byteLength(controlSend.arguments[0]);
  // Only the status CloudEvent has returned from its native send at this cut.
  const atStatus = run.rows.slice();
  await control.waitFor(frame => frame.wire === progress.id && frame.done);
  run.at(30);
  release.resolve();
  const first = await media.waitFor(frame => frame.wire === old.id && frame.payload.length > 0);
  assert.equal(first.payload.toString(), "012345", "the 4-byte tail remains staged");
  run.at(40);
  media.message(JSON.stringify(cancelOf(old.id)));
  await cancelled.promise;
  await settle();
  assert.throws(() => mediaBody.enqueue(Buffer.from("lost")), { code: "ERR_INVALID_STATE" });
  assert.ok(!media.sent.some(frame => frame.wire === old.id && frame.done), "no successful done on the cancelled request");
  const producer = delivery(held, "Drain", "producer-wait").find(row => row.wire === old.id);
  assert.ok(producer, "deferred producer is observed before any native body handoff");
  assert.ok(!delivery(held, "Drain").some(row => row.wire === old.id && row.kind === "native-send"));
  const ambiguous = delivery(run.rows, "Drain", "native-ambiguous").find(row => row.wire === old.id);
  assert.ok(ambiguous, "false native return is explicitly ambiguous, never positive admission");
  assert.ok(!delivery(run.rows, "Drain", "native-send").some(row =>
    row.wire === old.id && row.phase === "observe" && row.frameKind === "body"),
  "the ordinary native dispatch whose callback returned false cannot be a successful observation");
  const end = delivery(run.rows, "Drain", "transfer-cancelled").find(row => row.wire === old.id);
  assert.ok(end, "record the actual native request cancelled");
  assert.ok(!delivery(run.rows, "Drain", "low-water").some(row => row.wire === old.id && row.reason === "aborted"));
  const counters = run.rows.filter(row => row.event === "delivery-counter" && row.wire === old.id);
  assert.ok(counters.some(row => row.layer === "body-read" && row.bytes === 10));
  assert.ok(!counters.some(row => ["body-accepted", "body-received"].includes(row.layer)), "native handoff proves neither browser receipt nor validation");
  const staged = counters.find(row => row.layer === "body-read" && row.mark === "terminal");
  assert.equal(staged?.bytes, 10, "abort preserves bytes already physically read, including the unsent tail");
  const attempted = counters.find(row => row.layer === "application-attempted" && row.mark === "terminal");
  assert.equal(attempted?.bytes, first.nativeBytes, "attempted quantity includes the encoded frame, not only its payload");
  assert.ok(!counters.some(row => row.layer === "application-admitted" && row.bytes > 0),
    "native false proves no positive application admission");
  assert.ok(counters.some(row => row.backlogBytes === first.nativeBytes), "capture the native sampled backlog, not zero");
  const intakes = delivery(run.rows, "Drain", "request-intake");
  const mediaIntake = intakes.find(row => row.wire === old.id);
  const controlIntake = intakes.find(row => row.wire === progress.id);
  assert.ok(mediaIntake?.association && mediaIntake.lane && controlIntake?.lane);
  assert.equal(mediaIntake.association, controlIntake.association, "the two native channels were opened on the same association");
  assert.notEqual(mediaIntake.lane, controlIntake.lane, "control and media are actual distinct native lanes");
  const duringHeader = delivery(callbackRows.get(status.event.id), "Drain", "native-send")
    .filter(row => row.wire === progress.id && row.frameKind === "header");
  assert.equal(duringHeader.length, 1, "the real header dispatch is already recorded at native callback entry; return is not");
  const [headerDispatch] = duringHeader;
  assert.equal(status.event.data.headers["x-fixture-header"], "café");
  assert.ok(acceptedControlBytes > controlSend.arguments[0].length, "encoded header exercises UTF-8, not JS character count");
  assert.deepEqual(
    [headerDispatch.phase, headerDispatch.op, headerDispatch.association, headerDispatch.lane,
      headerDispatch.request, headerDispatch.direction, headerDispatch.traffic, headerDispatch.sizeBytes],
    ["dispatch", controlIntake.op, controlIntake.association, controlIntake.lane,
      controlIntake.request, "down", "control", acceptedControlBytes],
    "dispatch identifies the actual encoded header occurrence and counts encoded bytes");
  const headerReturn = delivery(atStatus, "Drain", "native-send").find(row =>
    row.wire === progress.id && row.frameKind === "header" && row.phase === "observe");
  assert.ok(headerReturn?.sequence > headerDispatch.sequence, "successful native return is distinct from dispatch");
  const controlReady = delivery(atStatus, "Drain", "response-ready").find(row => row.wire === progress.id);
  assert.equal(controlReady?.reason, "retryable-response", "native response readiness preserves the real 503 retry disposition");
  const controlCounters = atStatus.filter(row => row.event === "delivery-counter" &&
    row.association === controlIntake.association && row.lane === controlIntake.lane);
  const intake = controlCounters.find(row => row.layer === "application-received" && row.mark === "first" && row.wire === progress.id);
  assert.deepEqual([intake?.direction, intake?.bytes], ["up", Buffer.byteLength(incoming)],
    "the encoded inbound request has its own upward application count");
  const sentControl = controlCounters.filter(row => row.traffic === "control" && row.direction === "down");
  assert.ok(sentControl.some(row => row.layer === "application-attempted" && row.bytes === acceptedControlBytes),
    "the down control attempt counts the actual encoded CloudEvent");
  assert.ok(sentControl.some(row => row.layer === "application-admitted" && row.mark === "last" && row.bytes === acceptedControlBytes),
    "true native control admission counts the same encoded CloudEvent on this lane");
});

test("unavailable init has no size and a generic recheck cannot certify publication", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const atFirstHold = Promise.withResolvers();
  const atSecondHold = Promise.withResolvers();
  const held = run.serving.noteHeld.bind(run.serving);
  let attempts = 0;
  t.mock.method(run.serving, "noteHeld", request => {
    held(request);
    if (++attempts === 1) atFirstHold.resolve();
    if (attempts === 2) atSecondHold.resolve();
  });
  const answering = run.get(run.picture, fmp4Format.initFileName, "missing-init");
  const notHeld = answering.then(answer => assert.fail(`request returned ${answer.statusCode} before its init was available`));
  // The concrete store wake may reflect an unrelated change; neither wake
  // nor a scan with no usable bytes establishes actual init availability.
  let pending;
  try {
    await Promise.race([atFirstHold.promise, notHeld]);
    run.at(15);
    run.serving.invalidateWaits(run.picture);
    await Promise.race([atSecondHold.promise, notHeld]);
    pending = run.rows.slice();
  } finally {
    run.store.keepInit(run.picture.outputKey, INIT);
    run.serving.invalidateWaits(run.picture);
  }
  const answer = await answering;
  assert.deepEqual([answer.statusCode, answer.body], [200, INIT.toString()]);
  const facts = delivery(pending, "P13.v");
  assert.ok(facts.some(row => row.request === "missing-init" && row.initMode === "pending-unknown" &&
    row.sizeBytes === undefined && row.reason), "warming init is an observed unknown, not zero bytes");
  assert.ok(facts.every(row => row.sizeBytes === undefined && row.outcome !== "success"));
  const releases = delivery(run.rows, "P13.v").filter(row => row.request === "missing-init" && row.phase === "release");
  assert.equal(releases.length, 1, "the actual wake that obtains retained bytes releases this previously held init");
  const [release] = releases;
  const original = facts.find(row => row.phase === "block");
  assert.deepEqual([release.op, release.output, release.item, release.sn, release.reason, release.predecessor],
    [original.op, original.output, original.item, "init", "missing-publication", undefined]);
  assert.ok(!facts.some(row => row.phase === "release"), "a generic recheck without matching material does not release the hold");
  assert.ok(!delivery(run.rows, "P13.v").some(row => row.request === "missing-init" && row.reason === "init-published"),
    "a generic notification may recheck retained material, but is not its publication");
});

test("an init held before its first piece derives bytes only after the real matching publication", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "derive" });
  const entered = Promise.withResolvers();
  const note = run.serving.noteHeld.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { note(request); entered.resolve(); });
  const pending = run.get(run.picture, fmp4Format.initFileName, "init-publication");
  await Promise.race([entered.promise, pending.then(reply => assert.fail(`answered before publication: ${reply.statusCode}`))]);
  const before = delivery(run.rows, "P13.v").filter(row => row.request === "init-publication");
  run.at(16);
  await publishPart(run, run.sound, 0, Buffer.concat([Buffer.from("other init"), SEGMENT]));
  assert.ok(!delivery(run.rows, "P13.v").some(row => row.request === "init-publication" && row.phase === "release"));
  run.at(21);
  await publishPart(run, run.picture, 0, Buffer.concat([INIT, SEGMENT]));
  const reply = await pending;
  assert.deepEqual([reply.statusCode, reply.rawPayload], [200, INIT]);
  assert.equal(run.countDerives(), 1, "this request actually derives rather than looking up retained init");
  const facts = delivery(run.rows, "P13.v").filter(row => row.request === "init-publication");
  const releases = facts.filter(row => row.phase === "release");
  assert.equal(releases.length, 1, "only actual matching init acquisition releases this hold");
  const [release] = releases;
  const held = before.find(row => row.phase === "block");
  assert.deepEqual([release.op, release.output, release.item, release.sn, release.startedAt, release.endedAt],
    [held.op, held.output, held.item, "init", 10, 21]);
  const proof = predecessorOf(run.rows, release);
  assert.ok(proof && proof.output === held.output && ["file-published", "init-published"].includes(proof.reason),
    "the release cites the existing actual publication on the same output, not a generic wake");
  assert.ok(facts.some(row => row.kind === "init-derived" && row.outcome === "success" && row.sizeBytes === INIT.length));
});

test("a held fragment has a concrete producer release and read, not merely an address or generic notification", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "derive" });
  run.picture.timeline = new Timeline({ boundaries: [0, 2.5, 5, 8], published: [0, 1.5, 5, 8], cutGrid: "uniform" });
  const lines = [];
  forwardLogsTo((_level, line) => lines.push(line));
  t.after(() => forwardLogsTo(null));
  const atFirstHold = Promise.withResolvers();
  const atSecondHold = Promise.withResolvers();
  const atThirdHold = Promise.withResolvers();
  const held = run.serving.noteHeld.bind(run.serving);
  let holds = 0;
  t.mock.method(run.serving, "noteHeld", request => {
    held(request);
    if (++holds === 1) atFirstHold.resolve();
    if (holds === 2) atSecondHold.resolve();
    if (holds === 3) atThirdHold.resolve();
  });
  const file = fmp4Format.segmentFileName(1);
  const answering = run.get(run.picture, file, "picture-held");
  const notHeld = answering.then(answer => assert.fail(`request returned ${answer.statusCode} before publication`));
  await Promise.race([atFirstHold.promise, notHeld]);
  const first = lines.filter(line => line.startsWith(`transcode ${run.picture.id} holding ${file}: `));
  try {
    assert.equal(first.length, 1, "the actual picture route logs its first hold before publication");
    assert.match(first[0], /viewer at #1,/u, "the first hold reports the published viewer index");
  } catch (error) {
    await publishPart(run, run.picture, 1, SEGMENT);
    await answering;
    throw error;
  }
  run.at(18);
  run.serving.invalidateWaits(run.picture);
  await Promise.race([atSecondHold.promise, notHeld]);
  run.at(22);
  await publishPart(run, run.picture, 2, Buffer.from("not the requested piece"));
  await Promise.race([atThirdHold.promise, notHeld]);
  const beforePublish = run.rows.slice();
  run.at(25);
  await publishPart(run, run.picture, 1, SEGMENT);
  const answer = await answering;
  assert.deepEqual([answer.statusCode, answer.body], [200, SEGMENT.toString()]);
  assert.ok(delivery(beforePublish, "P12.v", "fragment-held").some(row => row.request === "picture-held"),
    "record producer wait for the actual selected request");
  assert.ok(!delivery(beforePublish, "P12.v", "fragment-ready").some(row => row.outcome === "success"));
  assert.ok(!delivery(beforePublish, "P12.v").some(row => row.request === "picture-held" && row.reason === "file-published"),
    "publishing a different piece wakes the same store's listeners but cannot certify the held piece");
  const release = delivery(run.rows, "P12.v").find(row => row.request === "picture-held" &&
    row.reason === "file-published" && row.predecessor);
  assert.ok(release && predecessorOf(run.rows, release), "release names an exact earlier owner observation");
  assert.equal(release.sn, 1);
  assert.ok(delivery(run.rows, "FileRead", "read-stream").some(row => row.request === "picture-held" &&
    row.output === release.output && row.sizeBytes === SEGMENT.length), "the read counts the actual stream, not just stream construction");
  assert.ok(!delivery(run.rows, "Rewrite").some(row => row.request === "picture-held" && row.kind === "rewrite"));
});

test("direct local and RTC in-process serving agree but HTTP completion does not claim remote receipt", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const facts = [];
  const expectNoLoopback = t.mock.method(globalThis, "fetch", async () => assert.fail("in-process must not open a loopback TCP request"));
  const handler = createDataChannelHandler({ proxyId: "proxy-test", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, async callInProcess(request) {
      facts.push(request);
      return run.app.inject(request);
    } });
  const lane = new FakeChannel("proxy");
  handler.handleChannel("association-in-process", lane);
  t.after(() => lane.close());
  run.store.keepInit(run.sound.outputKey, INIT);
  const direct = await run.get(run.sound, fmp4Format.initFileName, "direct-init");
  assert.equal(direct.statusCode, 200, direct.body);
  const rtc = requestOf(`/transcode/${run.sound.id}/${fmp4Format.initFileName}`, "rtc-init");
  lane.message(JSON.stringify(rtc));
  await lane.waitFor(frame => frame.wire === rtc.id && frame.done);
  const frames = lane.sent.filter(frame => frame.wire === rtc.id);
  assert.equal(Buffer.concat(frames.map(frame => frame.payload)).toString(), direct.body);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].headers["x-ttv-forwarded-request-id"], rtc.id);
  assert.equal(expectNoLoopback.mock.callCount(), 0);
  const paths = delivery(run.rows, "HTTP");
  assert.ok(paths.some(row => row.kind === "direct-http" && row.request === "direct-init" && row.wire === undefined),
    "a direct request has its own HTTP witness but no native wire");
  assert.ok(paths.some(row => row.kind === "in-process" && row.request === "rtc-init" && row.wire === rtc.id),
    "the actual injected route is distinct from loopback and browser receipt");
  assert.ok(!paths.some(row => row.kind === "loopback" && ["direct-init", "rtc-init"].includes(row.request)));
  assert.ok(!run.rows.some(row => row.event === "delivery-counter" && ["body-received", "body-accepted"].includes(row.layer)));
});

async function reportsUnder(t, options) {
  const run = await servingUnder(t, options);
  const events = [];
  const used = [];
  const intents = createViewerIntents({ outputs: run.outputs, viewers: run.viewers, viewerRequests: run.requests,
    renditions: { viewerPlays: inert, noteViewerReported: (session, viewer) => { used.push([session, viewer]); } },
    quality: { noteViewerReported: inert },
    invalidateWaits: output => run.serving.invalidateWaits(output) });
  const stores = createViewerStores({ createReader, createWriter, now: Date.now, log: inert, sessionsOf: () => [],
    material: NO_MATERIAL, openingTrace: run.trace.openingTrace, intents });
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response("wire-lane");
  });
  const channel = new FakeChannel("proxy-control");
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace,
    onStoreEvent: (connection, event) => { events.push(event); stores.receive(connection, event); },
    onStoreClosed: connection => stores.disconnected(connection) });
  async function attach(viewer, lane, { seekId = SEEK_A, association = "association-actual" } = {}) {
    handler.handleChannel(association, lane);
    const network = createWire();
    const writer = createWriter({ type: "viewer.sync", log: inert });
    const page = openPage(viewer, { intents: writer });
    page.say({ file: { sourceKey: SOURCE, fileIndex: 0 }, seek: { id: seekId, positionSeconds: 2 } });
    const wireBytes = new Map();
    const end = page.connect(text => network.carry(() => {
      wireBytes.set(JSON.parse(text).id, Buffer.byteLength(text));
      lane.message(text);
    }));
    let disconnected = false;
    function disconnect() {
      if (disconnected) return;
      disconnected = true;
      end.end();
      lane.close();
    }
    t.after(disconnect);
    lane.consumers.add(({ event }) => {
      if (event && ["viewer.sync", "viewing.sync"].includes(typeOf(event))) network.carry(() => end.take(JSON.stringify(event)));
    });
    await network.quiet();
    assert.deepEqual(page.read.seekAnswer, { id: seekId, adopted: true });
    async function request(locator, headers = headerOf(locator)) {
      const item = eventOf("http.request", page.source, {
        method: "GET", path: "/stream", query: `consumer=${viewer}`, headers, bodyBytes: 0
      });
      lane.message(JSON.stringify(item));
      await lane.waitFor(frame => frame.wire === item.id && frame.done);
      assert.equal(lane.sent.find(frame => frame.event?.causationid === item.id)?.event.data.status, 200);
      return item;
    }
    async function publish(write, reports = 1) {
      const boundary = events.length;
      write();
      await network.quiet();
      const packets = events.slice(boundary).filter(event => event.type === "viewer.sync" && event.source === page.source &&
        JSON.stringify(event.data).includes("positionSeconds") && JSON.stringify(event.data).includes("report"));
      assert.equal(packets.length, reports, "the actual replica published the expected report-bearing packet count");
      return reports === 1 ? packets[0] : packets;
    }
    return { events, channel: lane, network, writer, page, wireBytes, request, publish, disconnect, used,
      report: value => publish(() => assert.equal(writer.set("report", value), true)) };
  }
  return { ...run, ...await attach(VIEWER, channel), attach };
}

function reportEdges(run, packet, checkDisposition = inert) {
  const rows = delivery(run.rows, "C2").filter(row => row.wire === packet.id);
  const receipts = rows.filter(row => row.kind === "replica-wire" && row.phase === "receive");
  assert.equal(receipts.length, 1, "observe the exact authenticated packed report envelope once");
  const [receipt] = receipts;
  const terminals = rows.filter(row => row.kind === "report-adopted");
  assert.equal(terminals.length, 1, "one actual report has one disposition");
  const [terminal] = terminals;
  checkDisposition(terminal);
  assert.deepEqual([receipt.consumer, receipt.direction, receipt.traffic, receipt.sizeBytes],
    [run.page.viewerId, "up", "report", run.wireBytes.get(packet.id)]);
  assert.equal(receipt.scope, undefined, "proxy does not own the browser action and revision");
  assert.equal(receipt.reportMode, undefined, "receipt cannot infer a full/reduced choice from a report lacking optional fields");
  assert.deepEqual([terminal.consumer, terminal.direction, terminal.traffic, terminal.association, terminal.lane, terminal.op],
    [run.page.viewerId, "up", "report", receipt.association, receipt.lane, receipt.op]);
  assert.equal(terminal.scope, undefined);
  assert.equal(predecessorOf(run.rows, terminal), receipt, "the disposition names this receipt rather than another request");
  return { receipt, terminal };
}

test("the actual coalesced report belongs to its own one packed wire and not to the later unrelated native request", { timeout: BOUND }, async (t) => {
  const run = await reportsUnder(t);
  assert.equal((await run.post("allocate-report-output")).statusCode, 200);
  const reportA = reportOf(SEEK_A, 3, { sessionId: PICTURE, captureClockEpoch: 100, captureStartedAtBrowser: 101, captureCompletedAtBrowser: 102 });
  const reportB = reportOf(SEEK_A, 4, { sessionId: PICTURE, captureClockEpoch: 200, captureStartedAtBrowser: 210, captureCompletedAtBrowser: 220 });
  const initial = await run.request("report-lane-a");
  // B is a completely different request identity but keeps the same seek ID,
  // so borrowing last scope cannot be detected merely by comparing seeks.
  const next = await run.request("unrelated-lane-b", headerOf("unrelated-lane-b", SEEK_A, 2, "later-action", 9));
  const statusCount = run.channel.sent.filter(({ event }) => typeOf(event) === "http.response").length;
  const packet = await run.publish(() => run.writer.together(() => {
    assert.equal(run.writer.set("report", reportA), true);
    assert.equal(run.writer.set("report", reportB), true);
  }));
  assert.deepEqual(run.used, [[PICTURE, VIEWER]], "the real output report admission is invoked once for the packed value");
  const { netReport } = run.viewers.get(VIEWER);
  assert.deepEqual([netReport.positionSeconds, netReport.bufferCapture.clockEpoch], [4, 200], "the owner used the transmitted value");
  const foreign = eventOf("viewer.sync", "/viewers/other-viewer", packet.data, { subject: packet.subject });
  const foreignText = JSON.stringify(foreign);
  assert.equal(contract.read(foreignText, { source: "/viewers/", types: ["viewer.sync"] }).reason, undefined);
  const eventCut = run.events.length;
  run.channel.message(foreignText);
  await run.network.quiet();
  assert.equal(run.events.length, eventCut, "the authenticated native lane rejects the foreign envelope");
  assert.equal(run.channel.sent.filter(({ event }) => typeOf(event) === "http.response").length, statusCount,
    "a packed report never creates an HTTP acknowledgement");
  const { receipt, terminal } = reportEdges(run, packet);
  assert.deepEqual([terminal.phase, terminal.outcome], ["end", "success"]);
  const intakes = delivery(run.rows, "Drain", "request-intake").filter(row => [initial.id, next.id].includes(row.wire));
  assert.equal(intakes.length, 2);
  for (const intake of intakes) assert.deepEqual([receipt.association, receipt.lane], [intake.association, intake.lane]);
  assert.ok(!delivery(run.rows, "C2").some(row => row.wire === foreign.id || row.status !== undefined));

  await run.request("plain-before-report", {});
  const afterPlain = await run.report({ ...reportB, positionSeconds: 5 });
  assert.equal(run.viewers.get(VIEWER).netReport.positionSeconds, 5);
  assert.equal(reportEdges(run, afterPlain).terminal.outcome, "success", "actual report ownership does not need a preceding scope");
});

test("trace-off authenticated replica reports retain product admission without delivery diagnostics", { timeout: BOUND }, async (t) => {
  const run = await reportsUnder(t, { traced: false });
  assert.equal((await run.post("plain-report-output")).statusCode, 200);
  await run.request("plain-report-request", {});
  const boundary = run.rows.length;
  const { requestDemand } = fullReport(SEEK_A);
  await run.report(reportOf(SEEK_A, 7, { sessionId: PICTURE, captureClockEpoch: 100,
    captureStartedAtBrowser: 101, captureCompletedAtBrowser: 102, requestDemand }));
  assert.deepEqual(run.used, [[PICTURE, VIEWER]], "the real authenticated product callback still runs once");
  const { netReport } = run.viewers.get(VIEWER);
  assert.equal(netReport.positionSeconds, 7);
  assert.deepEqual(netReport.requestDemand, requestDemand);
  assert.deepEqual(run.rows.slice(boundary).filter(row => row.event.startsWith("delivery-")), [],
    "no trace opt-in means no C2, Demand or other delivery record from viewer.sync");
});

test("another authenticated viewer's active opt-in cannot trace a plain report on the same source", { timeout: BOUND }, async (t) => {
  const run = await reportsUnder(t);
  assert.equal((await run.post("traced-viewer-output")).statusCode, 200);
  await run.request("traced-viewer-request");
  const active = await run.report(reportOf(SEEK_A, 3, { sessionId: PICTURE }));
  assert.equal(reportEdges(run, active).terminal.outcome, "success", "the first viewer has real active report evidence");

  const viewer = "e2451887-6d86-4ef0-8eea-b06a6dd39ccb";
  const plain = await run.attach(viewer, new FakeChannel("proxy-control"), { association: "association-plain" });
  await plain.request("plain-other-viewer-request", {});
  const boundary = run.rows.length;
  await plain.report(reportOf(SEEK_A, 7));
  assert.equal(run.viewers.get(viewer).netReport.positionSeconds, 7, "the other viewer's real report was used");
  assert.deepEqual(run.rows.slice(boundary).filter(row => row.event.startsWith("delivery-")), [],
    "active tracing for the first viewer cannot authorize report diagnostics for the second");
});

test("a replacement viewer lane without opt-in cannot reuse the retired lane's report tracing", { timeout: BOUND }, async (t) => {
  const run = await reportsUnder(t);
  assert.equal((await run.post("retiring-viewer-output")).statusCode, 200);
  await run.request("last-traced-before-replacement");
  const active = await run.report(reportOf(SEEK_A, 3, { sessionId: PICTURE }));
  assert.equal(reportEdges(run, active).terminal.outcome, "success", "the old lane really observed its report");
  run.disconnect();

  const replacement = await run.attach(VIEWER, new FakeChannel("proxy-control"),
    { seekId: SEEK_B, association: "association-replacement" });
  await replacement.request("plain-replacement-request", {});
  const boundary = run.rows.length;
  await replacement.report(reportOf(SEEK_B, 7, { sessionId: PICTURE }));
  assert.equal(run.viewers.get(VIEWER).netReport.positionSeconds, 7, "the replacement's actual report was used");
  assert.deepEqual(run.rows.slice(boundary).filter(row => row.event.startsWith("delivery-")), [],
    "the retired lane and seek cannot opt the replacement viewer report into tracing");
});

for (const scenario of ["direct source", "gone viewer", "missing output", "wrong-source", "wrong-file", "stale seek"]) {
  test(`replica report disposition follows the real owner for ${scenario}`, { timeout: BOUND }, async (t) => {
    const run = await reportsUnder(t);
    await run.request("same-lane-op");
    const output = ["missing output", "wrong-source", "wrong-file"].includes(scenario);
    if (output) assert.equal((await run.post("allocate-intake-output")).statusCode, 200);
    if (scenario === "gone viewer") {
      run.viewers.hasGone(VIEWER);
      assert.equal(run.viewers.get(VIEWER), null);
    }
    let sessionId;
    if (scenario === "missing output") sessionId = "3333333344445555";
    if (scenario === "wrong-source" || scenario === "wrong-file") {
      // Vary only one owner coordinate, keeping the actual current output and adopted file.
      sessionId = "4444444455556666";
      const mismatch = scenario === "wrong-source" ? { sourceKey: "other-source" } : { fileIndex: 1 };
      run.outputs.set(sessionId, { ...run.picture, id: sessionId, file: { ...run.picture.file, ...mismatch } });
    }
    const report = reportOf(scenario === "stale seek" ? SEEK_B : SEEK_A, 17, sessionId ? { sessionId } : {});
    const packet = await run.report(report);
    if (scenario === "direct source") {
      assert.equal(run.viewers.get(VIEWER).netReport.positionSeconds, 17);
      assert.deepEqual([...run.viewers.get(VIEWER).outputs], []);
    } else {
      if (scenario !== "wrong-source" && scenario !== "wrong-file") {
        assert.notEqual(run.viewers.get(VIEWER)?.netReport?.positionSeconds, 17);
      }
    }
    reportEdges(run, packet, terminal => {
      if (scenario === "direct source") assert.deepEqual([terminal.phase, terminal.outcome], ["end", "success"]);
      else {
        assert.notEqual(terminal.outcome, "success", "normal return or a stale replica value is not current report admission");
        assert.ok(terminal.reason);
        if (scenario === "stale seek") assert.equal(terminal.reason, "stale");
        if (scenario === "wrong-source" || scenario === "wrong-file") {
          assert.deepEqual([terminal.outcome, terminal.reason], ["refused", scenario], "report owner names the exact refusal");
        }
      }
    });
  });
}

for (const state of ["valid", "invalid-demand", "invalid-capture", "unavailable", "omitted"]) {
  test(`an actually admitted report does not turn ${state} demand into a different ledger snapshot`, { timeout: BOUND }, async (t) => {
    const run = await reportsUnder(t);
    assert.equal((await run.post("allocate-demand-output")).statusCode, 200);
    await run.request("demand-report-lane");
    const { requestDemand } = fullReport(SEEK_A);
    if (state === "invalid-demand") requestDemand.open[0].id = "valid-wire-shape-but-not-the-ledger-id";
    const sent = reportOf(SEEK_A, 3, { sessionId: PICTURE, captureClockEpoch: 100, captureStartedAtBrowser: 101,
      captureCompletedAtBrowser: state === "invalid-capture" ? 99 : 102,
      ...(state === "omitted" ? {} : { requestDemand: state === "unavailable" ? { available: false, reason: "no-player" } : requestDemand }) });
    const packet = await run.report(sent);
    const seen = run.viewers.get(VIEWER).netReport;
    assert.equal(seen.positionSeconds, 3, "the actual report owner used the report");
    const accepted = state === "valid" ? requestDemand : state === "unavailable" ? sent.requestDemand : null;
    assert.deepEqual(seen.requestDemand, accepted, "the demand validation owner distinguishes usable, unavailable and invalid lists");
    const { receipt, terminal } = reportEdges(run, packet);
    assert.deepEqual([terminal.phase, terminal.outcome], ["end", "success"]);
    const snapshots = delivery(run.rows, "Demand", "demand-snapshot").filter(row => row.wire === packet.id);
    const proofs = snapshots.filter(row => row.outcome === "success");
    if (state === "valid") {
      assert.equal(proofs.length, 1, "only the actually adopted usable list proves a demand snapshot");
      assert.equal(proofs[0].consumer, VIEWER);
      assert.equal(proofs[0].scope, undefined);
      assert.ok([receipt, terminal].includes(predecessorOf(run.rows, proofs[0])));
    } else {
      assert.equal(proofs.length, 0);
      assert.ok(snapshots.some(row => row.reason), "the report still records why usable demand was not adopted");
    }
    assert.ok(!delivery(run.rows, "Demand", "demand-release").some(row => row.wire === packet.id),
      "a received replica list is not the browser's actual release event");
  });
}

test("a media read and a byte rewrite record their own quantities without a second read", { timeout: BOUND }, async (t) => {
  const on = await servingUnder(t, { mode: "rewrite" });
  const off = await servingUnder(t, { mode: "rewrite", traced: false });
  for (const run of [on, off]) {
    run.sound.timeline = new Timeline({ boundaries: [0, 4.5, 8.5, 11], published: [0, 4, 7.25, 11], cutGrid: "uniform" });
    run.store.keepInit(run.sound.outputKey, INIT);
    const making = "making-rewrite-00001.mp4";
    await writeFile(path.join(run.store.pathFor(run.sound.outputKey), making), Buffer.concat([INIT, SEGMENT]));
    run.store.publish(run.sound.outputKey, making, run.sound.segmentFormat);
  }
  const onRead = t.mock.method(on.store, "readSegmentBytes");
  const offRead = t.mock.method(off.store, "readSegmentBytes");
  const answers = await Promise.all([on, off].map(run => run.get(run.sound, fmp4Format.segmentFileName(1), "rewrite-audio")));
  assert.deepEqual(answers.map(value => [value.statusCode, value.body]), [200, 200].map(status => [status, "stamped:" + SEGMENT]));
  assert.deepEqual([onRead.mock.callCount(), offRead.mock.callCount()], [1, 1]);
  assert.deepEqual(on.stamps, [4]);
  assert.deepEqual(on.stamps, off.stamps);
  assert.deepEqual(delivery(off.rows), []);
  assert.ok(delivery(on.rows, "P12.a").some(row => row.request === "rewrite-audio"),
    "the actual independent soundtrack output is the one serving this route");
  const read = delivery(on.rows, "FileRead").find(row => row.request === "rewrite-audio" &&
    ["read-file", "read-held"].includes(row.kind) && row.sizeBytes === INIT.length + SEGMENT.length);
  assert.ok(read, "measure the one actual raw read");
  const rewrite = delivery(on.rows, "Rewrite");
  assert.ok(rewrite.some(row => row.request === read.request && row.kind === "strip-init" && row.sizeBytes === SEGMENT.length));
  assert.ok(rewrite.some(row => row.request === read.request && row.output === read.output &&
    row.kind === "rewrite" && row.sizeBytes === answers[0].rawPayload.length), "transformed bytes differ from bytes read");

  const next = Buffer.from("a distinct second audio fragment");
  const expectedBody = Buffer.concat([Buffer.from("stamped:"), next]);
  for (const run of [on, off]) await publishPart(run, run.sound, 2, Buffer.concat([INIT, next]));
  const second = await Promise.all([on, off].map(run => run.get(run.sound, fmp4Format.segmentFileName(2), "rewrite-audio-next")));
  assert.deepEqual(second.map(value => [value.statusCode, value.rawPayload]), [[200, expectedBody], [200, expectedBody]]);
  assert.deepEqual([onRead.mock.callCount(), offRead.mock.callCount()], [2, 2], "one actual read per piece in both trace modes");
  assert.deepEqual(delivery(off.rows), []);
  const secondPiece = row => row.request === "rewrite-audio-next" && row.output === read.output && row.sn === 2;
  assert.ok(delivery(on.rows, "P12.a").some(secondPiece), "the second request serves #2 from the same independent soundtrack");
  assert.ok(delivery(on.rows, "FileRead").some(row => secondPiece(row) &&
    ["read-file", "read-held"].includes(row.kind) && row.sizeBytes === INIT.length + next.length), "second raw read size");
  const secondRewrite = delivery(on.rows, "Rewrite").filter(secondPiece);
  assert.ok(secondRewrite.some(row => row.kind === "strip-init" && row.sizeBytes === next.length), "second stripped size");
  assert.ok(secondRewrite.some(row => row.kind === "rewrite" && row.sizeBytes === expectedBody.length), "second rewritten size");
  assert.deepEqual([on.stamps, off.stamps], [[4, 7.25], [4, 7.25]], "both requests in both modes use their published starts");
});

test("a null actual segment read holds without success or a fabricated byte count, then true retained bytes answer", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "rewrite" });
  run.store.keepInit(run.picture.outputKey, INIT);
  const input = Buffer.concat([INIT, SEGMENT]);
  await publishPart(run, run.picture, 1, input);
  const held = Promise.withResolvers();
  const note = run.serving.noteHeld.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { note(request); held.resolve(); });
  const read = run.store.readSegmentBytes.bind(run.store);
  const readMock = t.mock.method(run.store, "readSegmentBytes", async () => null);
  const request = "null-actual-read";
  const pending = run.get(run.picture, fmp4Format.segmentFileName(1), request);
  await Promise.race([held.promise, pending.then(reply => assert.fail(`answered without bytes: ${reply.statusCode}`))]);
  const prefix = run.rows.slice();
  assert.equal(readMock.mock.callCount(), 1, "the actual serving path consulted the segment store");
  t.mock.method(run.store, "readSegmentBytes", read);
  run.at(19);
  run.serving.invalidateWaits(run.picture);
  const reply = await pending;
  assert.deepEqual([reply.statusCode, reply.body], [200, `stamped:${SEGMENT}`]);
  const readEdges = rows => delivery(rows, "FileRead", "read-file").filter(row => row.request === request && ["end", "discard"].includes(row.phase));
  const absent = readEdges(prefix);
  assert.equal(absent.length, 1);
  assert.equal(absent[0].sizeBytes, undefined, "a null result does not measure zero bytes");
  assert.notEqual(absent[0].outcome, "success", "returning normally without bytes is not a successful read");
  assert.ok(absent[0].reason);
  assert.ok(!delivery(prefix, "P12.v", "fragment-ready").some(row => row.outcome === "success"));
  assert.ok(readEdges(run.rows).some(row => row.outcome === "success" && row.sizeBytes === input.length));
});

test("a thrown actual segment read ends unsuccessfully without measured bytes", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "rewrite" });
  run.store.keepInit(run.picture.outputKey, INIT);
  await publishPart(run, run.picture, 1, Buffer.concat([INIT, SEGMENT]));
  t.mock.method(run.store, "readSegmentBytes", async () => { throw new Error("fixture read failed"); });
  const request = "thrown-actual-read";
  const reply = await run.get(run.picture, fmp4Format.segmentFileName(1), request);
  assert.equal(reply.statusCode, 500);
  assertProblem(JSON.parse(reply.body), 500, { detail: "Could not serve segment-00001.mp4." });
  assert.doesNotMatch(reply.body, /fixture read failed/);
  const read = delivery(run.rows, "FileRead", "read-file").find(row => row.request === request && row.phase !== "begin");
  assert.deepEqual([read?.outcome, read?.sizeBytes], ["failed", undefined]);
  assert.ok(!delivery(run.rows, "P12.v", "fragment-ready").some(row => row.request === request && row.outcome === "success"));
});

for (const [whole, serve] of [[true, true], [false, true], [false, false]]) {
  test(`the invoked track judge's whole=${whole} result is independent of serve=${serve}`, { timeout: BOUND }, async (t) => {
    const run = await servingUnder(t, { mode: "rewrite" });
    run.store.keepInit(run.picture.outputKey, INIT);
    const read = Buffer.concat([INIT, SEGMENT]);
    await publishPart(run, run.picture, 1, read);
    // The serving owner invokes the format boundary. This controlled result
    // exercises both independent fields even where fMP4 returns them together.
    const judged = t.mock.method(run.picture.segmentFormat, "judgeTracks", () => ({
      whole, serve, fragmentTracks: whole ? 2 : 1, sessionTracks: 2, ownTracks: 2, because: "fixture track verdict"
    }));
    const entered = Promise.withResolvers();
    const held = run.serving.noteHeld.bind(run.serving);
    t.mock.method(run.serving, "noteHeld", request => { held(request); entered.resolve(); });
    const request = `judged-${whole}-${serve}`;
    const pending = run.get(run.picture, fmp4Format.segmentFileName(1), request);
    let prefix;
    if (serve) {
      const reply = await pending;
      assert.deepEqual([reply.statusCode, reply.body], [200, `stamped:${SEGMENT}`]);
      prefix = run.rows.slice();
    } else {
      await Promise.race([entered.promise, pending.then(reply => assert.fail(`served short material: ${reply.statusCode}`))]);
      prefix = run.rows.slice();
      assert.ok(!delivery(prefix, "P12.v", "fragment-ready").some(row => row.request === request && row.outcome === "success"));
      judged.mock.mockImplementation(() => ({ whole: true, serve: true }));
      await publishPart(run, run.picture, 1, read);
      assert.equal((await pending).statusCode, 200);
    }
    assert.deepEqual(judged.mock.calls[0]?.arguments, [read, SEGMENT, INIT], "the judge read the actual bytes used by this request");
    const verdict = delivery(prefix, "Rewrite", "judge").find(row => row.request === request && row.phase === "end");
    if (whole) assert.equal(verdict?.outcome, "success");
    else assert.deepEqual([verdict?.outcome, verdict?.reason], ["failed", serve ? "non-whole" : "non-servable"],
      "the format owner distinguishes servable short bytes from unservable bytes");
  });
}

test("the paired reducer follows actual guarded proxy replies to the matching buffers for open and a distinct seek", { timeout: BOUND }, async (t) => {
  let gate;
  t.after(() => gate?.finish.resolve());
  const run = await servingUnder(t);
  const diagnosticsAt = new Map();
  run.app.addHook("preHandler", async request => {
    diagnosticsAt.set(request.headers["x-ttv-forwarded-request-id"], run.rows.slice());
    gate.entered.resolve();
    await gate.finish.promise;
    run.at(gate.finishAt);
  });
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/healthz\?/);
    return new Response("health");
  });
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess: request => run.app.inject(request) });
  const lane = new FakeChannel("proxy");
  handler.handleChannel("association-paired-test", lane);
  t.after(() => lane.close());
  const browser = [];
  function b(at, event, fields) {
    const row = { version: 2, producer: "browser", incarnation: PAGE, sequence: browser.length + 1, at, event, ...fields };
    browser.push(row);
    return row;
  }
  b(0, "stream", { phase: "begin" });
  const runs = [
    { kind: "open", seekId: SEEK_A, generation: 0, originAt: 1, base: 0, sn: 0 },
    { kind: "seek", seekId: SEEK_B, generation: 1, originAt: 30, base: 4, sn: 1 }
  ];
  for (const action of runs) {
    const { kind, seekId, generation, originAt, base, sn } = action;
    if (kind === "seek") run.seek(seekId, 4.5);
    run.at(9000 + originAt);
    gate = { entered: Promise.withResolvers(), finish: Promise.withResolvers(), finishAt: 9010 + originAt };
    const { entered, finish } = gate;
    const scope = { page: PAGE, action: kind, revision: 1, consumer: VIEWER, seekId, generation };
    b(originAt, "input", { page: PAGE, input: `${kind}-gesture`, phase: "begin", kind, originAt });
    b(originAt, "action", { page: PAGE, action: kind, phase: "begin", revision: 1, originAt });
    b(originAt, "identity", { page: PAGE, action: kind, revision: 1, input: `${kind}-gesture` });
    const file = fmp4Format.segmentFileName(sn);
    await writeFile(path.join(run.store.pathFor(run.picture.outputKey), file), SEGMENT);
    const request = requestOf(`/transcode/${run.picture.id}/${file}`, `${kind}-request`,
      headerOf(`${kind}-request`, seekId, generation, kind));
    const wire = { request: `${kind}-request`, wire: request.id, association: "browser-association-native", lane: "browser-lane-native",
      traffic: "media" };
    const coordinates = { player: "browser-player", selection: "same-picture", stream: "main", track: "video-track", sn,
      level: 0, part: 0, cc: 0, item: `${kind}-item` };
    const edge = (at, row, op, edgeKind, phase, fields) =>
      b(at, "delivery-edge", { scope, row, op, kind: edgeKind, phase, ...fields });
    const browserOp = `${kind}-receive`;
    edge(originAt + 1, "Drain", browserOp, "request-dispatch", "dispatch", { ...wire, ...coordinates, direction: "up" });
    const ask = edge(originAt + 1, "B7.v", browserOp, "fragment", "begin", { ...wire, ...coordinates, direction: "down" });
    lane.message(JSON.stringify(request));
    try {
      await entered.promise;
      // Another real reply authenticates this proxy prefix while the media request is still blocked.
      const fence = requestOf("/healthz", `${kind}-health`, headerOf(`${kind}-health`, seekId, generation, kind));
      const fenceWire = { ...wire, request: `${kind}-health`, wire: fence.id, traffic: "control" };
      edge(originAt + 1, "Drain", `${kind}-health`, "request-dispatch", "dispatch", { ...fenceWire, direction: "up" });
      lane.message(JSON.stringify(fence));
      const fenceDone = await lane.waitFor(frame => frame.wire === fence.id && frame.done);
      const fenceHeader = lane.sent.find(frame => frame.event?.causationid === fence.id);
      assert.equal(fenceHeader.event.data.status, 200);
      edge(originAt + 1, "Drain", `${kind}-health`, "response-receive", "receive", { ...fenceWire, direction: "down",
        frameKind: "header", sizeBytes: fenceHeader.nativeBytes, status: fenceHeader.event.data.status });
      const fenceBody = Buffer.concat(lane.sent.filter(frame => frame.wire === fenceDone.wire).map(frame => frame.payload));
      assert.equal(fenceBody.toString(), "health");
      edge(originAt + 1, "Drain", `${kind}-health`, "done-marker", "receive",
        { ...fenceWire, direction: "down", sizeBytes: fenceBody.length });
      edge(originAt + 1, "B7.v", `${kind}-waiting`, "loader-gate", "block", { ...wire, ...coordinates, direction: "down",
        reason: "producer-pending", predecessor: { owner: ask.incarnation, op: ask.op, phase: ask.phase, sequence: ask.sequence } });
      b(originAt + 1, "delivery-cut", { scope, op: `${kind}-waiting`, cut: `${kind}-while-open`, kind: "page-blocked", originAt,
        item: coordinates.item });
    } finally {
      finish.resolve();
    }
    await lane.waitFor(frame => frame.wire === request.id && frame.done);
    const header = lane.sent.find(frame => typeOf(frame.event) === "http.response" && frame.event.causationid === request.id);
    const binary = lane.sent.filter(frame => frame.wire === request.id);
    const body = Buffer.concat(binary.map(frame => frame.payload));
    assert.deepEqual(body, SEGMENT, "receive actual guarded proxy bytes at the fake browser");
    assert.equal(header?.event.data.status, 200, "the real encoded header must agree with the body");
    assert.deepEqual(binary.map(frame => frame.done), [false, true], "the native final marker is independent of the body bytes");
    const received = { ...wire, ...coordinates, direction: "down" };
    edge(originAt + 2, "Drain", browserOp, "response-receive", "receive", { ...received,
      frameKind: "header", sizeBytes: header.nativeBytes, status: header.event.data.status });
    const application = `${kind}-application`;
    let applicationBytes = header.nativeBytes;
    for (const [mark, bytes] of [["first", 0], ["sample", applicationBytes]]) {
      b(originAt + 2, "delivery-counter", { scope, ...wire, direction: "down", op: browserOp, layer: "application-received",
        counter: application, mark, bytes });
    }
    const bodyCounter = `${kind}-received`;
    b(originAt + 2, "delivery-counter", { scope, ...wire, direction: "down", op: browserOp, layer: "body-received",
      counter: bodyCounter, mark: "first", bytes: 0 });
    let bodyBytes = 0;
    for (const frame of binary) {
      applicationBytes += frame.nativeBytes;
      bodyBytes += frame.payload.length;
      b(originAt + 2, "delivery-counter", { scope, ...wire, direction: "down", op: browserOp, layer: "body-received",
        counter: bodyCounter, mark: frame.done ? "terminal" : "sample", bytes: bodyBytes,
        ...(frame.done ? { totalBytes: bodyBytes } : {}) });
      b(originAt + 2, "delivery-counter", { scope, ...wire, direction: "down", op: browserOp, layer: "application-received",
        counter: application, mark: frame.done ? "terminal" : "sample", bytes: applicationBytes,
        ...(frame.done ? { totalBytes: applicationBytes } : {}) });
      edge(originAt + 2, "Drain", browserOp, frame.done ? "done-marker" : "response-receive", "receive", { ...received,
        ...(frame.done ? { sizeBytes: body.length } : { frameKind: "body", sizeBytes: frame.nativeBytes }) });
    }
    edge(originAt + 2, "B7.v", browserOp, "body-validated", "end", { ...received,
      sizeBytes: body.length, outcome: "success" });
    b(originAt + 2, "delivery-counter", { scope, ...wire, direction: "down", op: browserOp, layer: "body-accepted",
      counter: `${kind}-accepted`, mark: "terminal", bytes: body.length, totalBytes: body.length });
    edge(originAt + 2, "Drain", browserOp, "transfer-accepted", "end", { ...received, sizeBytes: body.length, outcome: "success" });
    const sample = { ...coordinates, chunk: `${kind}-chunk` };
    const parse = `${kind}-parse`;
    edge(originAt + 3, "B8.v", parse, "parse-dispatch", "dispatch", { ...sample, ...wire, direction: "down" });
    edge(originAt + 3, "B8.v", parse, "parse-result", "end", { ...sample, outcome: "success" });
    edge(originAt + 4, "B9", `${kind}-create-buffer`, "buffer-created", "end", {
      player: sample.player, selection: sample.selection, trackType: "video", buffer: "physical-video", outcome: "success" });
    const append = `${kind}-append`;
    const exact = { ...sample, buffer: "physical-video", trackType: "video", attempt: 0 };
    edge(originAt + 5, "B12.v", append, "append-media", "queue", { ...sample, ...wire, direction: "down" });
    edge(originAt + 6, "B12.v", append, "append-media", "dispatch", exact);
    edge(originAt + 7, "B12.v", append, "append-media", "ack", { ...exact, outcome: "success" });
    const { player, selection, buffer, item, chunk, track, trackType, attempt } = exact;
    b(originAt + 7, "delivery-range", { scope, op: append, player, selection, buffer, item, chunk, track, trackType,
      attempt, phase: "ack", snapshot: `${kind}-video-range`, ranges: [[base, base + 4]] });
    edge(originAt + 7, "B12.v", append, "append-media", "end", { ...exact, outcome: "success" });
    b(originAt + 8, "delivery-cut", { scope, op: append, cut: `${kind}-cut`, kind: "buffer-observed", originAt, item, player, selection });
  }
  b(40, "stream", { phase: "end", highWater: browser.length + 1 });
  run.trace.close();
  assert.ok(delivery(run.rows, "Drain", "request-intake").some(row => row.scope.action === "open"),
    "paired replay takes the actual proxy wire owner from the guarded request, not a fabricated proxy record");
  assert.equal(typeof contract.reconstructDeliveryCut, "function");
  const tape = [...run.rows.filter(row => row.version === 2), ...browser];
  for (const action of runs) {
    const select = { page: PAGE, action: action.kind, revision: 1, generation: action.generation, cut: `${action.kind}-cut` };
    const result = contract.reconstructDeliveryCut(tape, select);
    assert.equal(result.cut?.originAt, action.originAt);
    const current = result.items.find(value => value.item === `${action.kind}-item`);
    assert.equal(current?.transfer.acceptedBytes, SEGMENT.length);
    assert.equal(current.transfer.remainingBytes, 0);
    assert.ok(current.buffers.some(buffer => buffer.state === "completed" && buffer.trackType === "video" &&
      JSON.stringify(buffer.ranges) === JSON.stringify([[action.base, action.base + 4]])));
    assert.ok(result.rows["P12.v"].operations.some(operation => operation.scope.seekId === action.seekId &&
      operation.relation === "current" && operation.output), "product route retains the actual selected output and adopted seek");
    // Falsify only admission. Compact the independent local tape so a
    // synthetic capture loss cannot hide the already observed physical bytes.
    let sequence = 0;
    const withoutAdmission = tape.filter(row => !(row.producer === "browser" && row.scope?.action === action.kind &&
      (row.kind === "transfer-accepted" || row.layer === "body-accepted"))).map(row => row.producer === "browser" ?
      { ...row, sequence: ++sequence, ...(row.event === "stream" && row.phase === "end" ? { highWater: sequence } : {}) } : row);
    const unadmitted = contract.reconstructDeliveryCut(withoutAdmission, select).items
      .find(value => value.item === `${action.kind}-item`);
    assert.equal(unadmitted?.transfer.acceptedBytes, null, "valid captured bytes and paired EOF cannot substitute for actual admission");
    assert.equal(unadmitted.transfer.receivedBytes, SEGMENT.length, "physical receipt remains true with no admission witness");
    assert.notEqual(unadmitted.transfer.remainingBytes, 0);
    assert.notEqual(unadmitted.transfer.state, "completed");

    const request = `${action.kind}-request`;
    const http = delivery(run.rows, "HTTP").filter(row => row.request === request);
    const eof = http.find(row => row.kind === "local-eof" && row.phase === "end");
    assert.ok(eof?.wire, "replay takes the actual HTTP owner's completion on the served native occurrence");
    const begin = delivery(diagnosticsAt.get(eof.wire), "HTTP").find(row =>
      row.request === request && row.phase === "begin" && row.startedAt === eof.startedAt);
    assert.ok(begin, "the measured request start was observed while the real route was still open");
    const end = http.find(row => row.op === begin.op && row.kind === begin.kind && row.phase === "end");
    assert.ok(end && end.endedAt === undefined, "the actual enclosing terminal does not record duration again");
    assert.deepEqual([eof.startedAt, eof.endedAt], [9000 + action.originAt, 9010 + action.originAt]);
    const earlier = contract.reconstructDeliveryCut(tape, { ...select, cut: `${action.kind}-while-open` });
    const pending = earlier.intervals.spans.find(span => span.owner === begin.incarnation && span.op === begin.op);
    assert.deepEqual([pending?.startAt, pending?.endAt, pending?.durationMs], [eof.startedAt, null, null],
      "the actual admitted open cut cannot borrow the later local EOF");
    const earlierTotal = earlier.intervals.totals.find(entry =>
      entry.owner === begin.incarnation && entry.group === "request-envelope");
    assert.equal(earlierTotal?.complete, false);
    const intervals = result.intervals.spans.filter(span =>
      span.owner === eof.incarnation && span.row === "HTTP" && span.group === "request-envelope" &&
      [begin.op, eof.op].includes(span.op));
    assert.deepEqual(intervals.map(span => [span.startAt, span.endAt, span.durationMs]),
      [[eof.startedAt, eof.endedAt, 10]], "the current admitted HTTP envelope has one interval, not a second open start");
    const total = result.intervals.totals.find(entry => entry.owner === eof.incarnation && entry.group === "request-envelope");
    assert.deepEqual([total?.sumMs, total?.unionMs, total?.complete], [10, 10, true],
      "complete local HTTP work is charged once");
  }
});

test("the actual output owner builds a synthetic list once before serving a retained list over HTTP", { timeout: BOUND }, async (t) => {
  const rows = [];
  const trace = new SourceWaitTrace({ incarnation: "opening-owner", emit: row => rows.push(row), now: () => 7,
    ownsContext: (req, context, source, registration) => manager.viewerRequests.traceOwnershipOf(context, req, source, registration) });
  const media = { durationSeconds: 8, width: 1280, height: 720, fps: 25 };
  const { manager, cleanup } = managerWithOwnStore({ planless: true, availability: WHOLE_MACHINE,
    readSourceMedia: async () => media, getCachedMediaInfo: () => media, getCachedAudioTracks: () => [],
    observeWait: (...args) => trace.source(...args), openingTraceFor: source => trace.hasOpening(source) ? trace.openingTrace : null });
  manager.admission.admitsWatching = () => ({ admitted: true, speedX: 2 });
  manager.admission.previewCandidate = () => ({ admitted: true, speedX: 2 });
  const app = Fastify();
  t.after(async () => { await app.close(); await manager.lifecycle.disposeAll(); cleanup(); });
  trace.install(app);
  app.post("/api/transcode-sessions", (req, reply) => handleApiTranscodeSessionsPost(req, reply,
    { viewerRequests: manager.viewerRequests, renditions: manager.renditions, outputs: manager.outputs,
      quality: { offeredHeights: () => [] }, lookaheadSeconds: 12, openingForRequest }));
  app.get("/transcode/:sessionId/:fileName", (req, reply) => handleTranscodeSessionFileGet(req, reply,
    { viewerRequests: manager.viewerRequests, serving: manager.serving, openingForRequest }));
  const source = "torrent:abc";
  assert.deepEqual(adoptSeek(manager, VIEWER, { id: SEEK_A, sourceKey: source, positionSeconds: 1 }), { adopted: true });
  const allocation = await app.inject({ method: "POST", url: "/api/transcode-sessions", headers: headerOf("created-by-owner"),
    payload: { consumerId: VIEWER, sourceKey: source, fileIndex: 0, fileName: "fixture.mkv", transcodeVideo: true, exactSize: true,
      targetWidth: 1280, targetHeight: 720 } });
  assert.equal(allocation.statusCode, 200, allocation.body);
  const answer = allocation.json();
  const owner = manager.outputs.get(answer.sessionId);
  assert.ok(owner?.useSyntheticPlaylist, "the real output-building path built the VOD text");
  assert.match(owner.playlistText, /^#EXTM3U[\s\S]*#EXT-X-ENDLIST/);
  const retained = await app.inject({ method: "GET", url: `${answer.playlistPath}?consumer=${VIEWER}`,
    headers: headerOf("playlist-from-owner") });
  assert.equal(retained.statusCode, 200, retained.body);
  assert.equal(retained.body, owner.playlistText);
  const built = delivery(rows, "MediaList", "build-media").filter(row => row.outcome === "success");
  assert.equal(built.length, 1, "the real output-building branch observes exactly one construction");
  assert.equal(built[0].sizeBytes, Buffer.byteLength(owner.playlistText));
  assert.ok(delivery(rows, "MediaList", "list-retained").some(row =>
    row.request === "playlist-from-owner" && row.output === built[0].output),
  "the later GET observes the same output lifetime without constructing another list");
});

test("a diagnostic scope from a different connection consumer neither becomes an owner nor changes the wire answer", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess: request => run.app.inject(request) });
  const lane = new FakeChannel("proxy");
  handler.handleChannel("actual-connection", lane);
  t.after(() => lane.close());
  run.store.keepInit(run.sound.outputKey, INIT);
  const address = `/transcode/${run.sound.id}/${fmp4Format.initFileName}`;
  const headers = headerOf("wrong-consumer");
  const context = JSON.parse(headers["x-ttv-actual-context"]);
  context.consumer = "other-viewer";
  headers["x-ttv-actual-context"] = JSON.stringify(context);
  const forged = requestOf(address, "wrong-consumer", headers);
  const correct = requestOf(address, "correct-consumer");
  for (const request of [forged, correct]) {
    lane.message(JSON.stringify(request));
    await lane.waitFor(frame => frame.wire === request.id && frame.done);
    const frames = lane.sent.filter(frame => frame.wire === request.id);
    assert.deepEqual(Buffer.concat(frames.map(frame => frame.payload)), INIT);
  }
  const admissions = delivery(run.rows, "Drain", "request-intake");
  assert.ok(admissions.some(row => row.wire === correct.id && row.scope.consumer === VIEWER),
    "the actual accepted native viewer can own delivery evidence");
  assert.ok(!admissions.some(row => row.wire === forged.id), "a diagnostic claim alone is not authenticated evidence");
});

test("no-capacity refusal precedes allocation claim and does not change the route reply", { timeout: BOUND }, async (t) => {
  const on = await servingUnder(t, { refuse: true });
  const off = await servingUnder(t, { refuse: true, traced: false });
  const plannedBefore = on.planned.slice();
  const replies = await Promise.all([on, off].map(run => run.post("unclaimed")));
  for (const [run, reply] of [[on, replies[0]], [off, replies[1]]]) {
    assert.equal(reply.statusCode, 409);
    assertProblem(reply.json(), 409, { name: "no-capacity", detail: "This proxy cannot take this video now: fixture-no-room.",
      reason: "fixture-no-room", figures: null });
    assert.deepEqual(run.placements, []);
    assert.deepEqual(run.planned, plannedBefore, "refused allocation did not add a plan beyond the adopted seek");
  }
  const facts = delivery(on.rows, "B1").filter(row => row.request === "unclaimed");
  const terminal = facts.find(row => ["end", "discard"].includes(row.phase) && row.outcome);
  assert.equal(terminal?.outcome, "refused", "pre-claim no-capacity is a typed refusal, not generic failure");
  assert.equal(terminal.reason, "refused");
  assert.ok(facts.every(row => row.output === undefined));
});

for (const [audio, expected, separateRoute] of [
  ["absent", "absent", true], ["separate", "separate", true], ["muxed", "muxed", false],
  ["unknown-video", "unknown", true], ["unknown-muxed", "unknown", false]
]) {
  test(`allocation reports ${audio} from admitted inventory rather than its real output configuration`, { timeout: BOUND }, async (t) => {
    const on = await servingUnder(t, { audio, realInventory: true });
    const off = await servingUnder(t, { audio, realInventory: true, traced: false });
    const [reply, plain] = await Promise.all([on, off].map(run => run.post(`allocation-${audio}`)));
    assert.equal(reply.statusCode, 200, reply.body);
    assert.deepEqual(reply.json(), plain.json());
    assert.equal(on.picture.spec.carriesAudioSeparately, separateRoute, "the real OutputSpec getter describes routing, not inventory");
    assert.deepEqual(on.placements, audio === "separate" ? [2] : []);
    const allocation = delivery(on.rows, "B1").find(row => row.outcome === "success" && row.request === `allocation-${audio}`);
    assert.equal(allocation?.audioState, expected, "allocation reports only the actual current inventory and output relation");
    if (expected === "unknown") assert.equal(allocation.reason, "audio-unknown");
  });
}

test("retiring the catalog entry changes the output lifetime even at the same route address", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const first = await run.post("before-retirement");
  const reused = await run.post("still-present");
  const replacement = run.replacePicture();
  assert.notEqual(replacement, run.picture);
  assert.equal(replacement.outputKey, run.picture.outputKey);
  const replaced = await run.post("after-retirement");
  assert.deepEqual([first.statusCode, reused.statusCode, replaced.statusCode], [200, 200, 200]);
  assert.deepEqual(first.json(), reused.json());
  assert.deepEqual(reused.json(), replaced.json());
  const outputOf = request => delivery(run.rows, "B1").find(row => row.request === request && row.outcome === "success")?.output;
  assert.ok(outputOf("before-retirement"), "the initial answered route has an output lifetime");
  assert.equal(outputOf("before-retirement"), outputOf("still-present"));
  assert.ok(outputOf("after-retirement"));
  assert.notEqual(outputOf("before-retirement"), outputOf("after-retirement"));
});

async function publishPart(run, output, index, body) {
  const making = `making-take-${String(index).padStart(5, "0")}.mp4`;
  await writeFile(path.join(run.store.pathFor(output.outputKey), making), body);
  run.store.publish(output.outputKey, making, output.segmentFormat);
}

test("publication at a reused address cannot release the retired output lifetime", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "derive" });
  const kept = Promise.withResolvers();
  const noteHeld = run.serving.noteHeld.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { noteHeld(request); kept.resolve(); });
  const file = fmp4Format.segmentFileName(1);
  const answer = run.get(run.picture, file, "wait-old-output");
  await Promise.race([kept.promise, answer.then(reply => assert.fail(`unexpected eager answer ${reply.statusCode}`))]);
  const old = delivery(run.rows, "P12.v", "fragment-held").find(row => row.request === "wait-old-output");
  const replacement = run.replacePicture();
  await publishPart(run, replacement, 1, SEGMENT);
  const [held, current] = await Promise.all([answer, run.get(replacement, file, "new-output-read")]);
  assert.deepEqual([[held.statusCode, held.body], [current.statusCode, current.body]],
    [[200, SEGMENT.toString()], [200, SEGMENT.toString()]], "ordinary serving still follows the route");
  assert.ok(old?.output, "the actual old waiter has a held output lifetime");
  const ready = delivery(run.rows, "P12.v").find(row => row.request === "new-output-read" && row.outcome === "success");
  assert.ok(ready?.output);
  assert.notEqual(ready.output, old.output);
  assert.ok(!delivery(run.rows, "P12.v").some(row => row.request === "wait-old-output" &&
    row.output === old.output && row.reason === "file-published"), "the retired subscription cannot prove its old output produced the piece");
});

test("wrong seek and a forwarded ID without an authenticated bridge cannot name a local owner", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.store.keepInit(run.sound.outputKey, INIT);
  for (const headers of [
    headerOf("owned-direct"),
    headerOf("wrong-seek", SEEK_B),
    { ...headerOf("claimed-forward"), "x-ttv-forwarded-request-id": "not-a-native-occurrence" }
  ]) {
    const answer = await run.get(run.sound, fmp4Format.initFileName, "unused", headers);
    assert.deepEqual([answer.statusCode, answer.rawPayload], [200, INIT]);
  }
  const facts = delivery(run.rows);
  assert.ok(facts.some(row => row.request === "owned-direct" && row.row === "HTTP" && row.kind === "direct-http"),
    "an actual direct request remains observable without a native association");
  assert.ok(!facts.some(row => ["wrong-seek", "claimed-forward"].includes(row.request)));
});

test("the active bridge requires the exact admitted scope, method and forwarded route", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.store.keepInit(run.sound.outputKey, INIT);
  run.store.keepInit(run.picture.outputKey, INIT);
  const address = `/transcode/${SOUND}/${fmp4Format.initFileName}`;
  run.app.post("/transcode/:sessionId/:fileName", (req, reply) =>
    handleTranscodeSessionFileGet(req, reply, { serving: run.serving, viewerRequests: run.requests, openingForRequest }));
  let variation = "exact";
  const channel = new FakeChannel("proxy");
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess(request) {
      if (variation === "scope") request.headers["x-ttv-opening-generation"] = JSON.stringify(9);
      if (variation === "address") request.url = request.url.replace(SOUND, PICTURE);
      if (variation === "method") request.method = "POST";
      return run.app.inject(request);
    } });
  handler.handleChannel("auth-bridge", channel);
  t.after(() => channel.close());
  const requestByVariation = {};
  for (const name of ["exact", "scope", "address", "method"]) {
    variation = name;
    const wire = requestOf(address, `bridge-${name}`);
    requestByVariation[name] = wire.id;
    channel.message(JSON.stringify(wire));
    await channel.waitFor(frame => frame.wire === wire.id && frame.done);
    const parts = channel.sent.filter(frame => frame.wire === wire.id && !frame.done);
    assert.deepEqual(Buffer.concat(parts.map(frame => frame.payload)), INIT);
    assert.equal(channel.sent.find(frame => frame.event?.causationid === wire.id)?.event.data.status, 200);
  }
  const intake = delivery(run.rows, "Drain", "request-intake");
  for (const wire of Object.values(requestByVariation)) {
    assert.ok(intake.some(row => row.wire === wire && row.scope.generation === 0), "the native attempt itself was accepted");
  }
  const locals = delivery(run.rows, "HTTP");
  assert.ok(locals.some(row => row.request === "bridge-exact" && row.wire === requestByVariation.exact &&
    row.kind === "in-process"), "exact native bridge remains visible at the local HTTP owner");
  assert.ok(!locals.some(row => ["bridge-scope", "bridge-address", "bridge-method"].includes(row.request)));
});

function actualOnlyHeaders(request, seekId = SEEK_B, generation = 2) {
  const headers = headerOf(request, seekId, generation, "frame-2", 1);
  return { "x-ttv-actual-context": headers["x-ttv-actual-context"],
    "x-ttv-opening-generation": headers["x-ttv-opening-generation"] };
}

async function backendAnswer(channel, event) {
  const end = await channel.waitFor(frame => frame.wire === event.id && frame.done);
  const status = channel.sent.find(frame => frame.event?.causationid === event.id)?.event.data.status;
  const body = Buffer.concat(channel.sent.filter(frame => frame.wire === event.id && !frame.done).map(frame => frame.payload));
  assert.equal(end.done, true);
  return [status, body];
}

test("an actual-only native fragment records its matching hold, publication, read, rewrite and local completion", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "rewrite" });
  run.seek(SEEK_B, 6);
  run.store.keepInit(run.picture.outputKey, INIT);
  const blocked = Promise.withResolvers();
  const noteHeld = run.serving.noteHeld.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { noteHeld(request); blocked.resolve(); });
  const channel = new FakeChannel("proxy");
  const forwarded = [];
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess(request) {
      forwarded.push(request);
      return run.app.inject(request);
    } });
  handler.handleChannel("actual-only-lane", channel);
  t.after(() => channel.close());
  const address = `/transcode/${PICTURE}/${fmp4Format.segmentFileName(1)}`;
  const locator = "actual-only-fragment";
  const event = requestOf(address, locator, actualOnlyHeaders(locator));
  channel.message(JSON.stringify(event));
  const answer = backendAnswer(channel, event);
  await Promise.race([blocked.promise, answer.then(() => assert.fail("the fragment answered before the matching publication"))]);
  const before = run.rows.slice();
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].headers["x-ttv-forwarded-request-id"], event.id);
  assert.ok(!Object.keys(forwarded[0].headers).some(key => key.startsWith("x-ttv-wait-")), "the forwarded request does not carry a legacy wait");
  run.at(18);
  const raw = Buffer.concat([INIT, SEGMENT]);
  const representation = Buffer.concat([Buffer.from("stamped:"), SEGMENT]);
  await publishPart(run, run.picture, 1, raw);
  assert.deepEqual(await answer, [200, representation]);
  assert.deepEqual(run.stamps, [4]);
  assert.deepEqual(run.rows.filter(row => row.version === 1), [], "actual-only intake must not make up a legacy wait record");
  const intake = delivery(before, "Drain", "request-intake").find(row => row.wire === event.id);
  assert.ok(intake, "the real native bridge already accepted the current seek's actual-only context");
  assert.deepEqual(intake.scope, { page: PAGE, action: "frame-2", revision: 1, consumer: VIEWER, seekId: SEEK_B, generation: 2 });
  const local = delivery(before, "HTTP", "in-process").find(row => row.request === locator && row.phase === "begin");
  assert.ok(local, "actual-only native intake must bind the owned local HTTP route without legacy wait headers");
  for (const mark of [local, ...delivery(run.rows).filter(row => row.request === locator &&
    ["HTTP", "P12.v", "FileRead", "Rewrite"].includes(row.row))]) {
    assert.deepEqual([mark.scope, mark.wire, mark.association, mark.lane, mark.incarnation],
      [intake.scope, intake.wire, intake.association, intake.lane, intake.incarnation]);
  }
  const held = delivery(before, "P12.v", "fragment-held").find(row => row.request === locator);
  assert.ok(held && held.phase === "block" && held.reason === "producer-pending" && held.sn === 1 && held.output,
    "the selected fragment's actual producer hold is visible before publication");
  assert.ok(!delivery(before, "P12.v").some(row => row.request === locator && ["release", "end"].includes(row.phase)));
  const release = delivery(run.rows, "P12.v", "file-released").find(row => row.request === locator);
  assert.ok(release && release.phase === "release" && release.reason === "file-published" && release.sequence > held.sequence);
  assert.deepEqual([release.op, release.output, release.item, release.sn], [held.op, held.output, held.item, 1]);
  const from = predecessorOf(run.rows, release);
  assert.ok(from?.row === "P12.v" && from.output === held.output && from.sn === 1 && from.request === locator &&
    from.phase === "observe" && from.reason === "file-published", "release cites the exact matching store publication");
  const read = delivery(run.rows, "FileRead").find(row => row.request === locator && row.output === held.output &&
    ["read-file", "read-held"].includes(row.kind) && row.sizeBytes === raw.length);
  assert.ok(read, "the local owner measures the actual raw file read");
  assert.ok(delivery(run.rows, "Rewrite", "rewrite").some(row => row.request === locator && row.output === held.output &&
    row.phase === "end" && row.outcome === "success" && row.sizeBytes === representation.length));
  assert.ok(delivery(run.rows, "HTTP", "local-eof").some(row => row.request === locator && row.phase === "end" &&
    row.outcome === "success" && row.status === 200));
});

test("an actual-only native route retains exact diagnostic ownership while plain and legacy-only callers keep their behavior", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.seek(SEEK_B, 6);
  run.store.keepInit(run.picture.outputKey, INIT);
  const channel = new FakeChannel("proxy");
  let variation = null;
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess(request) {
      if (variation === "different-generation") request.headers["x-ttv-opening-generation"] = JSON.stringify(3);
      if (variation === "different-file") request.url += "&fileIndex=1";
      if (variation === "different-source") request.url += "&sourceKey=other-source";
      if (variation === "different-wire") request.headers["x-ttv-forwarded-request-id"] = "unrelated-native-request";
      return run.app.inject(request);
    } });
  handler.handleChannel("actual-only-controls", channel);
  t.after(() => channel.close());
  const address = `/transcode/${PICTURE}/${fmp4Format.initFileName}`;
  let owned;
  for (const [name, headers] of [
    ["plain", {}],
    ["legacy", { "x-ttv-wait-trace": "legacy-fixture", "x-ttv-wait-operation": "b2", "x-ttv-wait-attempt": "0" }],
    ["stale-seek", actualOnlyHeaders("stale-seek", SEEK_A)],
    ["different-consumer", { ...actualOnlyHeaders("different-consumer"), "x-ttv-actual-context":
      JSON.stringify({ page: PAGE, action: "frame-2", revision: 1, consumer: "other-viewer", seekId: SEEK_B, request: "different-consumer" }) }],
    ...["different-generation", "different-file", "different-source", "different-wire", "owned"].map(name => [name, actualOnlyHeaders(name)])
  ]) {
    variation = name;
    const event = requestOf(address, name, headers);
    const at = run.rows.length;
    channel.message(JSON.stringify(event));
    assert.deepEqual(await backendAnswer(channel, event), [200, INIT]);
    const recent = run.rows.slice(at);
    const legacy = recent.filter(row => row.version === 1);
    if (name === "legacy") {
      assert.ok(legacy.some(row => row.event === "http-start" && row.wait === "legacy-fixture" && row.operation === "b2" && row.attempt === 0));
      assert.ok(legacy.some(row => row.event === "http-end" && row.status === 200));
    } else {
      assert.deepEqual(legacy, [], "only the legacy caller generates version-1 HTTP evidence");
    }
    const local = delivery(recent).filter(row => ["HTTP", "P13.v", "FileRead", "Rewrite"].includes(row.row));
    if (name === "owned") owned = local.find(row => row.kind === "in-process" && row.request === name && row.wire === event.id);
    else assert.deepEqual(local, [], `${name} does not establish current local ownership`);
  }
  assert.ok(owned, "only the exact actual-only native request is credited as the current local owner");
});

test("completed actual-only native fragments remain locally owned beyond the opening ledger limit without eviction", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "rewrite" });
  run.seek(SEEK_B, 6);
  run.store.keepInit(run.picture.outputKey, INIT);
  const raw = Buffer.concat([INIT, SEGMENT]);
  const representation = Buffer.concat([Buffer.from("stamped:"), SEGMENT]);
  await publishPart(run, run.picture, 1, raw);
  const channel = new FakeChannel("proxy");
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, callInProcess(request) { return run.app.inject(request); } });
  handler.handleChannel("long-lived-actual-only", channel);
  t.after(() => channel.close());
  const address = `/transcode/${PICTURE}/${fmp4Format.segmentFileName(1)}`;
  const requestCount = 70;
  const localOperations = new Set();
  let output;
  for (let ordinal = 0; ordinal < requestCount; ordinal++) {
    const locator = `ordinary-completed-${ordinal}`;
    const event = requestOf(address, locator, actualOnlyHeaders(locator));
    const cut = run.rows.length;
    channel.message(JSON.stringify(event));
    assert.deepEqual(await backendAnswer(channel, event), [200, representation]);
    const rows = run.rows.slice(cut);
    const intake = delivery(rows, "Drain", "request-intake").find(row => row.wire === event.id);
    assert.ok(intake, `native intake ${ordinal}`);
    assert.deepEqual(intake.scope, { page: PAGE, action: "frame-2", revision: 1, consumer: VIEWER, seekId: SEEK_B, generation: 2 });
    const proof = delivery(rows).filter(row => row.request === locator && ["HTTP", "P12.v", "FileRead", "Rewrite"].includes(row.row));
    assert.ok(proof.length, `request ${ordinal} retains its local proof`);
    for (const row of proof) {
      assert.deepEqual([row.scope, row.wire, row.association, row.lane, row.incarnation],
        [intake.scope, intake.wire, intake.association, intake.lane, intake.incarnation]);
    }
    const local = proof.find(row => row.row === "HTTP" && row.kind === "in-process" && row.phase === "begin");
    assert.ok(local && !localOperations.has(local.op), `request ${ordinal} has its own local operation`);
    localOperations.add(local.op);
    const ready = proof.find(row => row.row === "P12.v" && row.kind === "fragment-ready" && row.phase === "end" &&
      row.outcome === "success" && row.sn === 1);
    assert.ok(ready?.output, `request ${ordinal} completes on the actual output`);
    output ??= ready.output;
    assert.equal(ready.output, output, "ordinary traffic does not create a new output lifetime");
    assert.ok(proof.some(row => row.row === "FileRead" && ["read-file", "read-held"].includes(row.kind) &&
      row.output === output && row.sizeBytes === raw.length), `request ${ordinal} records its actual read`);
    assert.ok(proof.some(row => row.row === "Rewrite" && row.kind === "rewrite" && row.phase === "end" &&
      row.outcome === "success" && row.sizeBytes === representation.length), `request ${ordinal} records its representation`);
    assert.ok(proof.some(row => row.row === "HTTP" && row.kind === "local-eof" && row.phase === "end" &&
      row.outcome === "success" && row.status === 200), `request ${ordinal} records its exact terminal local response`);
  }
  assert.equal(localOperations.size, requestCount);
  assert.deepEqual(run.rows.filter(row => row.version === 1), [], "ordinary actual-only traffic never fabricates legacy diagnostics");
  const losses = run.rows.filter(row => row.event === "loss" && ["evicted", "capacity"].includes(row.reason) && row.scope === undefined);
  assert.deepEqual(losses.map(row => ({ sequence: row.sequence, reason: row.reason })), [],
    "completed ordinary HTTP requests cannot displace opening ledger entries and manufacture a global loss");
});

test("concurrent accepted native requests with a colliding ID do not let the route choose one bridge", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  run.store.keepInit(run.sound.outputKey, INIT);
  const together = Promise.withResolvers();
  const channels = [new FakeChannel("proxy"), new FakeChannel("proxy-control")];
  let attempts = 0;
  let overlap = false;
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, async callInProcess(request) {
      if (overlap) {
        if (++attempts === 2) together.resolve();
        await together.promise;
      }
      return run.app.inject(request);
    } });
  channels.forEach(channel => handler.handleChannel("same-peer-two-lanes", channel));
  t.after(() => { together.resolve(); channels.forEach(channel => channel.close()); });
  const address = `/transcode/${SOUND}/${fmp4Format.initFileName}`;
  const unique = requestOf(address, "unique-native");
  channels[0].message(JSON.stringify(unique));
  await channels[0].waitFor(frame => frame.wire === unique.id && frame.done);
  overlap = true;
  const collision = requestOf(address, "colliding-native");
  for (const channel of channels) channel.message(JSON.stringify(collision));
  for (const channel of channels) {
    await channel.waitFor(frame => frame.wire === collision.id && frame.done);
    const parts = channel.sent.filter(frame => frame.wire === collision.id && !frame.done);
    assert.deepEqual(Buffer.concat(parts.map(frame => frame.payload)), INIT);
  }
  assert.equal(attempts, 2);
  const locals = delivery(run.rows, "HTTP");
  assert.ok(locals.some(row => row.wire === unique.id && row.kind === "in-process"), "unique bridge still proves local ownership");
  assert.ok(!locals.some(row => row.wire === collision.id || row.request === "colliding-native"),
    "ambiguous live forwarding holders are not interchangeable");
});

test("real HTTP response close cancels a held fragment without a successful local EOF", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const held = Promise.withResolvers();
  const released = Promise.withResolvers();
  const noteHeld = run.serving.noteHeld.bind(run.serving);
  const noteReleased = run.serving.noteReleased.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { noteHeld(request); held.resolve(); });
  t.mock.method(run.serving, "noteReleased", request => { noteReleased(request); released.resolve(); });
  const base = await run.app.listen({ port: 0, host: "127.0.0.1" });
  const file = fmp4Format.segmentFileName(1);
  const request = httpGet(`${base}/transcode/${PICTURE}/${file}?consumer=${VIEWER}`, {
    headers: headerOf("local-close")
  });
  t.after(() => request.destroy());
  const failed = Promise.withResolvers();
  request.on("response", () => failed.resolve("unexpected HTTP response"));
  request.on("error", error => failed.resolve(error.code));
  assert.equal(await Promise.race([held.promise, failed.promise]), undefined);
  run.at(19);
  request.destroy();
  await released.promise;
  assert.equal(await failed.promise, "ECONNRESET");
  const terminal = delivery(run.rows, "HTTP", "local-eof").find(row => row.request === "local-close" && row.phase === "end");
  assert.equal(terminal?.outcome, "cancelled", "a connection that closed while waiting did not fail or complete serving");
  assert.equal(terminal.reason, "aborted");
  assert.equal(terminal.status, undefined, "no HTTP status was observed before the real socket closed");
});

test("an actual HTTP retryable refusal measures the held local interval and not remote receipt", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  t.after(() => finish.resolve());
  // A fake service edge determines availability; the real local HTTP hooks
  // see an ordinary 503 and the exact clock at request start and completion.
  run.app.get("/retry-fixture", async (_request, reply) => {
    entered.resolve();
    await finish.promise;
    return reply.code(503).header("retry-after", "2").type("application/problem+json").send("try again");
  });
  const pending = run.app.inject({ url: `/retry-fixture?consumer=${VIEWER}`, headers: headerOf("local-503") });
  await Promise.race([entered.promise, pending.then(reply => assert.fail(reply.body))]);
  run.at(43);
  finish.resolve();
  const reply = await pending;
  assert.deepEqual([reply.statusCode, reply.headers["retry-after"], reply.body], [503, "2", "try again"]);
  const terminal = delivery(run.rows, "HTTP", "local-eof").find(row => row.request === "local-503");
  assert.equal(terminal?.reason, "retryable-response", "the actual 503 is distinct from a terminal HTTP refusal");
  assert.deepEqual([terminal.status, terminal.startedAt, terminal.endedAt], [503, 10, 43]);
  assert.notEqual(terminal.outcome, "success");
  assert.ok(!delivery(run.rows, "Drain").some(row => row.request === "local-503"));
  const http = delivery(run.rows, "HTTP").filter(row => row.request === "local-503");
  assert.ok(http.some(row => row.kind === "direct-http" && row.status === 503 && row.phase === "end"),
    "the enclosing terminal still records what actually happened");
  assert.equal(http.filter(row => row.startedAt === 10 && row.endedAt === 43).length, 1,
    "the coincident enclosing finish and local EOF do not emit the same service duration twice");
});

test("the real client-log upload does not recursively trace its own local request", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const logged = [];
  run.app.post("/api/client-logs", (req, reply) =>
    handleApiClientLogsPost(req, reply, { clientLogs: { write: (_session, lines) => logged.push(...lines) } }));
  const body = { consumerId: VIEWER, sourceKey: SOURCE, fileIndex: 0,
    lines: [{ msg: "message from browser", level: "info" }] };
  const answer = await run.app.inject({ method: "POST", url: "/api/client-logs", payload: body, headers: headerOf("own-log-upload") });
  assert.equal(answer.statusCode, 204);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /message from browser$/);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, "http://127.0.0.1:9090");
    const result = await run.app.inject({ method: options.method, url: new URL(url).pathname,
      headers: Object.fromEntries(options.headers), payload: options.body });
    assert.equal(result.statusCode, 204, result.body);
    return new Response(null, { status: result.statusCode });
  });
  const channel = new FakeChannel("proxy-control");
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace });
  handler.handleChannel("real-log-upload-bridge", channel);
  t.after(() => channel.close());
  const payload = Buffer.from(JSON.stringify(body));
  const event = eventOf("http.request", `/viewers/${VIEWER}`, { method: "POST", path: "/api/client-logs", query: "",
    headers: { ...headerOf("native-log-upload"), "content-type": "application/json" }, bodyBytes: payload.length });
  const wire = Buffer.from(event.id, "ascii");
  channel.message(JSON.stringify(event));
  channel.message(Buffer.concat([Buffer.from([1, wire.length]), wire, payload]));
  await channel.waitFor(frame => frame.wire === event.id && frame.done);
  assert.equal(channel.sent.find(frame => frame.event?.causationid === event.id)?.event.data.status, 204);
  assert.equal(logged.length, 2, "both upload paths keep ordinary log collection working");

  const control = await run.post("ordinary-traced-route");
  assert.equal(control.statusCode, 200);
  const facts = delivery(run.rows);
  assert.ok(facts.some(row => row.row === "HTTP" && row.request === "ordinary-traced-route"),
    "ordinary local HTTP is observable on the same trace");
  assert.ok(!facts.some(row => ["own-log-upload", "native-log-upload"].includes(row.request) || row.wire === event.id),
    "log upload cannot recursively allocate a scoped observation on either owner");
});

test("only an observed empty native queue wakes a held transfer and final dispatch precedes the native callback", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const waitingForDrain = Promise.withResolvers();
  const timeline = [];
  const channel = new FakeChannel("proxy");
  channel.onBufferedAmountLow = callback => { channel.low = callback; waitingForDrain.resolve(); };
  const binary = channel.sendMessageBinary.bind(channel);
  channel.sendMessageBinary = raw => {
    if (!(raw[0] & 1)) channel.queue = raw.length + 67;
    timeline.push({ done: (raw[0] & 1) === 1, rows: run.rows.slice() });
    return binary(raw);
  };
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("012345"));
        controller.enqueue(Buffer.from("6789"));
        controller.close();
      }
    }));
  });
  const handler = createDataChannelHandler({ proxyId: "proxy-test", proxyPort: 9090, logger,
    bodyRoom: roomFor(), openingTrace: run.trace.openingTrace, sendChunkBytes: 6 });
  handler.handleChannel("native-buffer", channel);
  t.after(() => channel.close());
  const event = requestOf("/stream", "observed-drain");
  channel.message(JSON.stringify(event));
  await Promise.race([waitingForDrain.promise,
    channel.waitFor(frame => frame.wire === event.id && frame.done).then(() => assert.fail("finished before drain"))]);
  const before = run.rows.slice();
  const backlog = channel.queue;
  assert.ok(backlog > 67);
  channel.low();
  await settle();
  assert.equal(channel.sent.filter(frame => frame.wire === event.id).length, 1, "a nonempty callback alone cannot resume sending");
  const afterNonEmpty = run.rows.slice();
  run.at(60);
  channel.queue = 0;
  channel.low();
  await channel.waitFor(frame => frame.wire === event.id && frame.done);
  const frames = channel.sent.filter(frame => frame.wire === event.id);
  assert.deepEqual(frames.map(frame => [frame.payload.toString(), frame.done]), [["012345", false], ["6789", false], ["", true]]);
  const edges = (rows, kind) => delivery(rows, "Drain", kind).filter(row => row.wire === event.id);
  const queued = edges(before, "backpressure").at(-1);
  assert.ok(queued, "measured nonempty queue is observed while waiting");
  assert.equal(edges(afterNonEmpty, "low-water").length, 0);
  const [low] = edges(run.rows, "low-water");
  assert.ok(low?.sequence > queued.sequence && low.reason === "low-water", "actual zero low-water precedes resumed send");
  assert.deepEqual([low.startedAt, low.endedAt], [10, 60], "low-water accounts for the measured blocked interval");
  const finalAtCallback = edges(timeline.find(value => value.done).rows, "done-marker");
  assert.ok(finalAtCallback.some(row => row.phase === "dispatch" && row.sequence > low.sequence),
    "a final marker dispatch already exists when the native send begins");
  assert.ok(!finalAtCallback.some(row => row.phase === "end" || row.phase === "ack"),
    "native return is not available before the actual callback returns");
  const counters = run.rows.filter(row => row.event === "delivery-counter" && row.wire === event.id);
  const fullFrames = frames.reduce((bytes, frame) => bytes + frame.nativeBytes, 0);
  assert.ok(counters.some(row => row.layer === "application-admitted" && row.bytes === fullFrames),
    "true native sends count actual framed bytes, without implying receipt");
  assert.ok(counters.some(row => row.layer === "body-read" && row.bytes === 10));
  assert.ok(counters.some(row => row.backlogBytes === backlog));
  assert.ok(!edges(run.rows, "response-receive").length);
  const intake = edges(run.rows, "request-intake")[0];
  const ordinary = edges(run.rows, "native-send").filter(row => row.frameKind === "body");
  const bodyFrames = frames.filter(frame => !frame.done);
  assert.deepEqual(ordinary.filter(row => row.phase === "dispatch").map(row => row.sizeBytes), bodyFrames.map(frame => frame.nativeBytes),
    "the actual sampled ordinary binary dispatch measures encoded native frame bytes, not payload length");
  assert.deepEqual(ordinary.filter(row => row.phase === "observe").map(row => row.sizeBytes), bodyFrames.map(frame => frame.nativeBytes),
    "only successful actual ordinary callbacks observe handoff");
  assert.equal(new Set(ordinary.map(row => row.op)).size, 1, "dispatch and samples use one native transfer owner operation");
  for (const row of ordinary) {
    assert.deepEqual([row.scope, row.request, row.wire, row.association, row.lane, row.direction, row.traffic],
      [intake.scope, intake.request, event.id, intake.association, intake.lane, "down", "media"]);
    assert.equal(row.ordinal, undefined, "the wire has no observed frame ordinal");
  }
  const admitted = counters.filter(row => row.layer === "application-admitted" && row.op === ordinary[0].op);
  let prefix = 0;
  for (const frame of bodyFrames) {
    prefix += frame.nativeBytes;
    assert.ok(admitted.some(row => row.bytes === prefix && row.mark === "sample"),
      "each observed sampled handoff has its actual cumulative binary application prefix");
  }
});

test("a false final native callback does not complete an admitted body transfer", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const channel = new FakeChannel("proxy");
  const event = requestOf("/stream", "final-native-false");
  const binary = channel.sendMessageBinary.bind(channel);
  const native = [];
  channel.sendMessageBinary = raw => {
    const atCallback = run.rows.slice();
    const done = (raw[0] & 1) === 1;
    const admitted = binary(raw) && !done;
    native.push({ done, admitted, atCallback });
    return admitted;
  };
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response("prefix");
  });
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, sendChunkBytes: 6 });
  handler.handleChannel("native-final-false", channel);
  t.after(() => channel.close());
  channel.message(JSON.stringify(event));
  await channel.waitFor(frame => frame.wire === event.id && frame.done);
  assert.deepEqual(channel.sent.filter(frame => frame.wire === event.id).map(frame => frame.payload.toString()), ["prefix", ""]);
  assert.deepEqual(native.map(({ done, admitted }) => [done, admitted]), [[false, true], [true, false]]);
  const markers = rows => delivery(rows, "Drain", "done-marker").filter(row => row.wire === event.id);
  assert.deepEqual(markers(native.at(-1).atCallback).map(row => row.phase), ["dispatch"],
    "dispatch exists before the false final native return is known");
  const final = markers(run.rows);
  assert.ok(final.some(row => row.phase === "discard"), "a false final handoff is discarded");
  assert.ok(!final.some(row => row.phase === "end" || row.outcome === "success"),
    "a false final handoff cannot successfully complete");
  assert.ok(!delivery(run.rows, "Drain", "response-receive").some(row => row.wire === event.id));
});

test("abort during native queue-wait registration cannot turn a drained callback into release", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const cancelled = Promise.withResolvers();
  const event = requestOf("/stream", "abort-before-registration");
  const channel = new FakeChannel("proxy");
  const binary = channel.sendMessageBinary.bind(channel);
  channel.sendMessageBinary = raw => { channel.queue = raw.length; return binary(raw); };
  // The request aborts in the native registration turn before there is an
  // abort listener on the queue waiter; the final queue probe now sees zero.
  channel.onBufferedAmountLow = callback => {
    channel.low = callback;
    channel.message(JSON.stringify(cancelOf(event.id)));
    channel.queue = 0;
  };
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(Buffer.from("0123456789")); },
      cancel() { cancelled.resolve(); }
    }));
  });
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, sendChunkBytes: 6 });
  handler.handleChannel("native-abort-race", channel);
  t.after(() => channel.close());
  channel.message(JSON.stringify(event));
  await cancelled.promise;
  await settle();
  assert.deepEqual(channel.sent.filter(frame => frame.wire === event.id).map(frame => [frame.payload.toString(), frame.done]),
    [["012345", false]]);
  const rows = delivery(run.rows, "Drain").filter(row => row.wire === event.id);
  assert.ok(rows.some(row => row.kind === "transfer-cancelled" && row.outcome === "cancelled"),
    "actual cancellation is terminal even if the next queue reading is already zero");
  assert.ok(!rows.some(row => row.kind === "low-water" || row.kind === "done-marker"));
  const [physical] = rows.filter(row => row.kind === "native-send" && row.phase === "observe" && row.frameKind === "body");
  const [spent] = channel.sent.filter(frame => frame.wire === event.id);
  assert.equal(physical?.sizeBytes, spent.nativeBytes, "physical spend survives cancellation without native final");
  const counters = run.rows.filter(row => row.event === "delivery-counter" && row.wire === event.id);
  assert.ok(counters.some(row => row.layer === "application-admitted" && row.mark === "terminal" && row.bytes === spent.nativeBytes));
  assert.ok(!counters.some(row => row.layer === "body-accepted") && !rows.some(row => row.kind === "transfer-accepted"),
    "the original partial spend never becomes accepted useful body bytes");
});

test("reader failure after a partial native send has a typed missing-EOF terminal and no successful done", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const channel = new FakeChannel("proxy");
  let stream;
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response(new ReadableStream({
      start(controller) { stream = controller; controller.enqueue(Buffer.from("prefix")); }
    }));
  });
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, sendChunkBytes: 6 });
  handler.handleChannel("native-reader-error", channel);
  t.after(() => channel.close());
  const event = requestOf("/stream", "partial-then-error");
  channel.message(JSON.stringify(event));
  const frame = await channel.waitFor(value => value.wire === event.id);
  assert.deepEqual([frame.payload.toString(), frame.done], ["prefix", false]);
  stream.error(new Error("fixture read stopped"));
  const cancel = await channel.waitFor(value => value.event?.causationid === event.id && typeOf(value.event) === "http.cancel");
  assert.match(cancel.event.data.reason, /fixture read stopped/);
  await settle();
  assert.equal(handler.isRequestOpen(event.id), false, "the real request owner finished unwinding");
  const rows = delivery(run.rows, "Drain").filter(row => row.wire === event.id);
  const missingFinal = rows.find(row => row.kind === "done-marker" && row.phase === "discard");
  assert.deepEqual([missingFinal?.outcome, missingFinal?.reason], ["failed", "missing-bound"],
    "reader failure records the missing final boundary, not a generic failure");
  assert.ok(!rows.some(row => row.kind === "done-marker" && row.outcome === "success"));
  assert.ok(!channel.sent.some(value => value.wire === event.id && value.done));
});

test("large native frame bursts keep a bounded sample prefix plus exact terminal quantity", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  const channel = new FakeChannel("proxy");
  const length = 70;
  t.mock.method(globalThis, "fetch", async url => {
    assert.match(url, /^http:\/\/127\.0\.0\.1:9090\/stream\?/);
    return new Response(Buffer.alloc(length, 97));
  });
  const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
    openingTrace: run.trace.openingTrace, sendChunkBytes: 1 });
  handler.handleChannel("native-sampling", channel);
  t.after(() => channel.close());
  const event = requestOf("/stream", "many-packets");
  channel.message(JSON.stringify(event));
  await channel.waitFor(frame => frame.wire === event.id && frame.done);
  const frames = channel.sent.filter(frame => frame.wire === event.id);
  assert.equal(frames.length, length + 1);
  assert.deepEqual(Buffer.concat(frames.map(frame => frame.payload)), Buffer.alloc(length, 97));
  const attempted = run.rows.filter(row => row.event === "delivery-counter" && row.wire === event.id &&
    row.layer === "application-attempted");
  const bytes = frames.reduce((sum, frame) => sum + frame.nativeBytes, 0);
  assert.ok(attempted.some(row => row.mark === "terminal" && row.bytes === bytes), "all frame bytes remain in the exact terminal counter");
  assert.ok(attempted.length > 1 && attempted.length < length / 2, "counter samples are bounded, not one log per native frame");
});

test("one noisy held request caps its owner records and exposes overflow without changing the response", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t, { mode: "derive" });
  let next = Promise.withResolvers();
  const noteHeld = run.serving.noteHeld.bind(run.serving);
  t.mock.method(run.serving, "noteHeld", request => { noteHeld(request); next.resolve(); });
  const file = fmp4Format.segmentFileName(1);
  const pending = run.get(run.picture, file, "capped-wait");
  const early = pending.then(reply => assert.fail(`premature ${reply.statusCode}`));
  await Promise.race([next.promise, early]);
  for (let wake = 0; wake < 145; wake++) {
    next = Promise.withResolvers();
    run.at(11 + wake);
    run.serving.invalidateWaits(run.picture);
    await Promise.race([next.promise, early]);
  }
  await publishPart(run, run.picture, 1, SEGMENT);
  const reply = await pending;
  assert.deepEqual([reply.statusCode, reply.rawPayload], [200, SEGMENT]);
  const scoped = delivery(run.rows).filter(row => row.request === "capped-wait");
  assert.ok(scoped.length >= 100 && scoped.length <= 128, "actual high-volume request retains a bounded observation prefix (maximum 128 records)");
  const overflow = run.rows.filter(row => row.event === "loss" && row.reason === "overflow");
  assert.equal(overflow.length, 1, "a capped prefix reports its loss exactly once rather than silently completing proof");
});

test("real progress HTTP serialization counts its own body once and is not a replica report", { timeout: BOUND }, async (t) => {
  const run = await servingUnder(t);
  assert.equal((await run.post("setup-progress")).statusCode, 200);
  // Real Viewer ownership takes its current phase from a report, not from
  // the fixture's intended pause or the trace optics.
  const viewer = run.requests.viewerTokenOf(VIEWER);
  viewer.report(reportOf(SEEK_A, 2, { waiting: false, bufferedAheadSec: 4 }), Date.now());
  assert.equal(viewer.forecastNeeded(SEEK_A), false);
  const address = `/api/transcode-sessions/${PICTURE}/progress?consumer=${VIEWER}`;
  const plain = await run.app.inject({ url: address });
  const traced = await run.app.inject({ url: address, headers: headerOf("real-progress") });
  assert.deepEqual([plain.statusCode, traced.statusCode], [200, 200], traced.body);
  const { snapshotTransport, ...body } = traced.json();
  const { snapshotTransport: ordinaryClock, ...ordinary } = plain.json();
  assert.ok(snapshotTransport.responsePreparedAtProxyMs >= snapshotTransport.requestReceivedAtProxyMs);
  assert.ok(ordinaryClock.responsePreparedAtProxyMs >= ordinaryClock.requestReceivedAtProxyMs);
  assert.deepEqual(body, ordinary);
  assert.deepEqual([body.sessionId, body.seekId, body.processedSeconds, body.inputBytes], [PICTURE, SEEK_A, 5, 321]);
  const polls = delivery(run.rows, "B2", "progress-poll").filter(row => row.request === "real-progress");
  const terminal = polls.filter(row => row.phase === "end");
  assert.equal(terminal.length, 1, "one HTTP response has one progress terminal");
  assert.equal(terminal[0].sizeBytes, traced.rawPayload.length, "bytes are the actual serialized on-wire JSON body");
  assert.ok(!delivery(run.rows, "C2").some(row => row.request === "real-progress"));
});

function fakeEncoderProcess(t) {
  const spawned = [];
  t.mock.method(childProcess, "spawn", (executable, args, { cwd }) => {
    assert.equal(executable, "/nonexistent/no-encoder-for-delivery-test");
    const child = fakeProcess({ exitsWhenKilled: false });
    spawned.push({ args, cwd, child });
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    for (const { child } of spawned) if (child.exitCode === null && child.signalCode === null) child.exit(null, "SIGTERM");
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return () => spawned.at(-1);
}

function encoderOwner(world, spawned, { inputFileOf, observe, runLogger = logger } = {}) {
  const { outputs, store, trace } = world;
  const active = new Set();
  const runs = new EncodeRuns({ outputs, logger: runLogger, localBaseUrl: "http://127.0.0.1",
    ffmpegBin: "/nonexistent/no-encoder-for-delivery-test", segmentFiles: store, segmentDurationSec: 4,
    videoEncoder: { kind: "software", name: "libx264", buildVideoArgs: () => ["-c:v", "libx264"] },
    servesAudioSeparately: () => true,
    observeWait(source, event, fields) {
      if (observe?.(source, event, fields) !== false) return trace.source(source, event, fields);
    },
    runningOutputs: () => [...active].filter(run => run.isAlive).map(run => run.address),
    encodeInputs: { retain: inert, forget: inert, failureOf: () => null, take(output, _from, to) {
      const audio = output.spec.carries === "audio-only";
      const fileIndex = inputFileOf?.(output) ?? (audio ? 3 : output.file.fileIndex);
      return { original: true, fingerprint: `test-input-${fileIndex}`, to, release: inert,
        sources: [{ ...output.file, fileIndex, timeShiftSeconds: 0,
          input: { demuxer: "matroska", selections: [{ index: 0, track: audio ?
            { type: "audio", codecId: "ac3" } : { type: "video", codecId: "h264" } }] } }] };
    } },
    encodeOrchestrator: { wantedSegmentsOn: () => [], runsOn: address => [...active].filter(run => run.address === address),
      noteEnded: ({ run }) => active.delete(run), noteStartFailure: () => ({ count: 0 }),
      forgetOutput: inert, stateOf: () => "idle", errorOf: () => "" },
    outputTimes: world.outputTimes,
    invalidateWaits: inert, productionFailed: inert });
  return (output, index) => {
    const run = runs.makeRunOrRefusal(output.outputKey, index, index, "actual adopted-seek fixture");
    assert.equal(run.refused, undefined, run.refused);
    const { args, cwd, child } = spawned();
    assert.equal(run.process, child);
    active.add(run);
    const url = new URL(args.find(value => typeof value === "string" && value.includes("/encode-input/")));
    const [, , token, inputFile] = url.pathname.split("/");
    return { token: Number(token), inputFile: Number(inputFile), child,
      read(bytes) { runs.noteFirstInputBytes(Number(token), Number(inputFile), bytes); },
      async publish(bytes) {
        const filename = fmp4Format.makingFileNameTemplate(run.makingTag).replace("%05d", `${index}`.padStart(5, "0"));
        assert.equal(fmp4Format.servedNameOf(filename), fmp4Format.segmentFileName(index));
        const published = Promise.withResolvers();
        const stop = store.onPublished((key, number) => {
          if (key === output.outputKey && number === index) published.resolve();
        });
        try {
          await writeFile(path.join(cwd, filename), bytes);
          child.stdio[3].write(`${filename}\n`);
          await published.promise;
          const named = path.join(cwd, fmp4Format.segmentFileName(index));
          assert.deepEqual(await readFile(named), bytes, "only the encoder's close callback publishes these bytes");
        } finally { stop(); }
      }
    };
  };
}

function prepareEncoderOutput(output, boundaries, published) {
  output.timeline = new Timeline({ boundaries, published, cutGrid: "uniform" });
  output.file = { ...output.file, durationSeconds: boundaries.at(-1) };
  output.segmentFormat = { ...output.segmentFormat, explicitTimesMuxerArgs: fmp4Format.explicitTimesMuxerArgs,
    mediaRangeSteps: undefined };
  if (output.spec.carries === "audio-only") {
    output.spec = { ...output.spec, audioSourceTrackIndex: 0, audio: { trackIndex: 0, fileIndex: 3 }, transcodesAudio: true };
  }
}

const postedAction = (world, action, seekId, generation) => world.app.inject({
  method: "POST", url: "/api/transcode-sessions", headers: headerOf(`${action}-allocation`, seekId, generation, action),
  payload: { sourceKey: SOURCE, fileIndex: 0, transcodeVideo: true, consumerId: VIEWER, audioRenditions: true }
});

for (const mode of ["replacement before attach", "replacement after attach", "another output", "another physical file", "another source"]) {
  test(`a genuine same-token terminal for ${mode} cannot resolve the original owner's run`,
    { timeout: BOUND }, async t => {
      const world = await servingUnder(t);
      const { trace, rows, outputs, picture, sound, viewers } = world;
      trace.outputOf = id => outputs.get(id);
      trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
      const spawned = fakeEncoderProcess(t);
      let clock = 10;
      t.mock.method(performance, "now", () => clock);
      const at = value => { clock = value; world.at(value); };
      prepareEncoderOutput(picture, [0, 4, 8]);
      assert.equal((await postedAction(world, "old", SEEK_A, 0)).statusCode, 200);
      const original = encoderOwner(world, spawned)(picture, 1);
      const initial = rows.find(row => row.event === "job" && row.process === "F1.v" && row.phase === "start");
      assert.ok(initial, "there is already an observed original owner job before introducing its competitor");
      const edges = () => rows.filter(row => row.event === "dependency" && row.job === initial.job);
      const ended = () => rows.filter(row => row.event === "job" && row.job === initial.job && row.phase === "end");
      assert.deepEqual(edges().map(row => [row.action, row.phase]), [["old", "attach"]]);
      at(11);
      world.seek(SEEK_B, 4.5);
      assert.deepEqual(trace.contexts(SOURCE), []);

      const replaces = mode.startsWith("replacement");
      const contender = replaces ? { ...picture } : mode === "another output" ?
        { ...picture, id: sound.id, outputKey: sound.outputKey } : picture;
      function show(output) {
        outputs.delete(output.id);
        outputs.set(output.id, output);
        trace.pruneViewers(viewers);
      }
      if (mode === "replacement before attach") show(contender);
      at(12);
      assert.equal((await postedAction(world, "current", SEEK_B, 1)).statusCode, 200);
      if (mode === "replacement after attach") {
        assert.ok(edges().some(row => row.action === "current" && row.phase === "attach"));
        show(contender);
      } else if (contender.id !== picture.id) {
        show(contender);
      }
      // Its own physical begin was not captured by this trace. The actual
      // competing encoder emits a terminal with the numerical token reused.
      const competitorCallbacks = [];
      const other = encoderOwner(world, spawned, { inputFileOf: () => mode === "another physical file" ? 7 : 0,
        observe(source, event, fields) {
          if (event !== "process" || fields.process !== "F1.v") return false;
          if (mode === "another source" && fields.phase === "end") {
            // Exercise the trace's source boundary with the same genuine
            // terminal, changing only its source routing key.
            trace.source("other-physical-source", event, fields);
            return false;
          }
          competitorCallbacks.push({ source, phase: fields.phase, token: fields.runToken,
            output: fields.outputId, physicalFile: fields.fileIndex });
          return fields.phase !== "begin";
        } })(contender, 1);
      assert.equal(other.token, original.token);
      at(13);
      other.read(17);
      if (mode !== "another source") assert.deepEqual(competitorCallbacks.at(-1), {
        source: contender.file.sourceKey, phase: "end", token: original.token, output: contender.id,
        physicalFile: mode === "another physical file" ? 7 : 0 });
      assert.deepEqual(ended(), [], `${mode}: a stale, foreign or unobserved terminal cannot close the original job`);
      assert.ok(!edges().some(row => row.phase === "satisfy"), mode);
      if (replaces) {
        assert.deepEqual(edges().filter(row => row.action === "current").map(row => row.phase),
          mode === "replacement after attach" ? ["attach", "detach"] : [], `${mode}: same name is not the original output object`);
        show(picture);
      }
      at(14);
      original.read(19);
      assert.deepEqual(ended().map(row => [row.at, row.outcome]), [[14, "success"]],
        `${mode}: the original witnessed terminal is still accepted`);
      assert.deepEqual(edges().filter(row => row.phase === "satisfy").map(row => [row.action, row.revision, row.at]),
        [["current", 1, 14]], `${mode}: only the rightful current action is satisfied`);
      if (mode !== "another source") {
        assert.ok(rows.some(row => row.event === "loss"), `${mode}: the unmatched actual terminal must stay explicit`);
      }
      other.child.exit(null, "SIGTERM");
      original.child.exit(null, "SIGTERM");
      trace.close();
      for (const row of rows.filter(row => row.version === 2)) assert.equal(contract.validateActualTrace(row), null, row.event);
    });
}

test("two witnessed objects reusing an output name and run number retain independent source jobs",
  { timeout: BOUND }, async t => {
    const world = await servingUnder(t);
    const { trace, rows, outputs, picture, viewers } = world;
    trace.outputOf = id => outputs.get(id);
    trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
    const spawned = fakeEncoderProcess(t);
    prepareEncoderOutput(picture, [0, 4, 8]);
    let clock = 20;
    t.mock.method(performance, "now", () => clock);
    const at = value => { clock = value; world.at(value); };
    at(20);
    assert.equal((await postedAction(world, "old", SEEK_A, 0)).statusCode, 200);
    const first = encoderOwner(world, spawned)(picture, 1);
    at(21);
    world.seek(SEEK_B, 4.5);
    const replacement = { ...picture };
    outputs.delete(picture.id);
    outputs.set(replacement.id, replacement);
    assert.equal((await postedAction(world, "current", SEEK_B, 1)).statusCode, 200);
    at(22);
    const second = encoderOwner(world, spawned)(replacement, 1);
    assert.equal(first.token, second.token);
    at(23);
    second.read(17);
    at(24);
    first.read(19);
    const actual = rows.filter(row => row.version === 2);
    const starts = actual.filter(row => row.event === "job" && row.process === "F1.v" && row.phase === "start");
    assert.deepEqual(starts.map(row => row.at), [20, 22], "the reused string and token do not deduplicate distinct object lifetimes");
    assert.notEqual(starts[0].job, starts[1].job);
    assert.notEqual(starts[0].resource, starts[1].resource);
    for (const [start, endedAt, sought] of [[starts[0], 24, null], [starts[1], 23, "current"]]) {
      assert.deepEqual(actual.filter(row => row.event === "job" && row.phase === "end" && row.job === start.job)
        .map(row => [row.at, row.outcome]), [[endedAt, "success"]]);
      assert.deepEqual(actual.filter(row => row.event === "dependency" && row.phase === "satisfy" && row.job === start.job)
        .map(row => row.action), sought ? [sought] : []);
    }
    first.child.exit(null, "SIGTERM");
    second.child.exit(null, "SIGTERM");
    trace.close();
  });

test("a genuine input run satisfies its selected file and viewer, never the two unrelated demands",
  { timeout: BOUND }, async t => {
    const world = await servingUnder(t);
    const { trace, rows, outputs, picture, sound, viewers } = world;
    trace.outputOf = id => outputs.get(id);
    trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
    const spawned = fakeEncoderProcess(t);
    prepareEncoderOutput(picture, [0, 4, 8]);
    let clock = 30;
    t.mock.method(performance, "now", () => clock);
    const at = value => { clock = value; world.at(value); };
    at(30);
    assert.equal((await postedAction(world, "old", SEEK_A, 0)).statusCode, 200);
    at(31);
    world.seek(SEEK_B, 4.5);
    assert.deepEqual(trace.contexts(SOURCE), []);
    const input = encoderOwner(world, spawned)(picture, 1);
    for (const [consumer, fileIndex, output] of [["other-viewer", 0, sound], ["other-file", 1, picture]]) {
      viewers.selectsFile(consumer, SOURCE, fileIndex);
      const viewer = viewers.of(output, consumer);
      trace.remember(SOURCE, { actual: { page: PAGE, action: consumer, revision: 1, consumer, seekId: null, request: consumer },
        scope: { viewer, fileIndex, outputId: output.id } });
    }
    at(32);
    assert.equal((await postedAction(world, "current", SEEK_B, 1)).statusCode, 200);
    assert.deepEqual(trace.contexts(SOURCE).map(row => row.action).sort(), ["current", "other-file", "other-viewer"]);
    at(33);
    input.read(19);
    const start = rows.find(row => row.event === "job" && row.process === "F1.v" && row.phase === "start");
    assert.ok(start, "the genuinely observed run start survives without demand");
    assert.deepEqual(rows.filter(row => row.event === "dependency" && row.job === start.job)
      .map(row => [row.action, row.revision, row.phase]), [["current", 1, "attach"], ["current", 1, "satisfy"]]);
    input.child.exit(null, "SIGTERM");
    trace.close();
  });

test("a terminal from the exact run and physical input still needs its logical selected viewer file",
  { timeout: BOUND }, async t => {
    const world = await servingUnder(t);
    const { trace, rows, outputs, picture, viewers } = world;
    trace.outputOf = id => outputs.get(id);
    trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
    const spawned = fakeEncoderProcess(t);
    let clock = 40;
    t.mock.method(performance, "now", () => clock);
    const at = value => { clock = value; world.at(value); };
    at(40);
    prepareEncoderOutput(picture, [0, 4, 8]);
    assert.equal((await postedAction(world, "old", SEEK_A, 0)).statusCode, 200);
    let terminal;
    const run = encoderOwner(world, spawned, { observe(source, event, fields) {
      if (event !== "process" || fields.process !== "F1.v" || fields.phase !== "end") return;
      terminal = { source, event, fields };
      assert.equal(outputs.get(fields.outputId), picture, "the genuine callback names the original live output");
      assert.deepEqual([source, fields.runToken, fields.fileIndex, fields.viewerFileIndex],
        [SOURCE, run.token, run.inputFile, 0]);
      trace.source(source, event, { ...fields, viewerFileIndex: 1 });
      return false;
    } })(picture, 1);
    const start = rows.find(row => row.event === "job" && row.process === "F1.v" && row.phase === "start");
    assert.ok(start, "the actual original run was already observed");
    const resolution = () => rows.filter(row => row.job === start.job &&
      (row.event === "job" && row.phase === "end" || row.event === "dependency" && row.phase === "satisfy"));
    at(41);
    world.seek(SEEK_B, 4.5);
    assert.equal((await postedAction(world, "current", SEEK_B, 1)).statusCode, 200);
    assert.ok(rows.some(row => row.event === "dependency" && row.job === start.job && row.action === "current" && row.phase === "attach"));
    assert.equal(viewers.get(VIEWER).source.selectedFileIndex, 0);
    at(42);
    const before = rows.length;
    run.read(19);
    assert.ok(terminal, "the wrong logical file was tested at the genuine encoder terminal boundary");
    assert.deepEqual(resolution(), [], "physical equality alone cannot end or satisfy the logical viewer job");
    assert.ok(rows.slice(before).some(row => row.event === "loss"), "the wrong logical file leaves explicit loss");

    at(43);
    const { source, event, fields } = terminal;
    trace.source(source, event, fields);
    assert.deepEqual(resolution().map(row => [row.event, row.phase, row.action ?? null, row.outcome ?? null]),
      [["job", "end", null, "success"], ["dependency", "satisfy", "current", null]],
      "only the original unaltered terminal resolves the current dependency");
    run.child.exit(null, "SIGTERM");
    trace.close();
    assertProxyTape(rows);
  });

function assertProxyTape(rows) {
  let sequence = 0;
  let time = -Infinity;
  for (const row of rows.filter(row => row.version === 2)) {
    assert.equal(contract.validateActualTrace(row), null, row.event);
    assert.equal(row.sequence, ++sequence, row.event);
    const observed = row.observedAt ?? row.at;
    assert.ok(observed >= time, `proxy observation regressed at ${row.sequence}`);
    time = observed;
  }
}

test("a claimed future owner capture cannot advance the proxy observation clock",
  { timeout: BOUND }, async t => {
    const world = await servingUnder(t);
    const { rows, trace, outputs, picture, viewers } = world;
    trace.outputOf = id => outputs.get(id);
    trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
    const spawned = fakeEncoderProcess(t);
    let clock = 50;
    t.mock.method(performance, "now", () => clock);
    const at = value => { clock = value; world.at(value); };
    prepareEncoderOutput(picture, [0, 4, 8]);
    at(50);
    assert.equal((await postedAction(world, "open", SEEK_A, 0)).statusCode, 200);
    at(51);
    const before = rows.length;
    let terminal;
    const run = encoderOwner(world, spawned, { observe(source, event, fields) {
      if (event !== "process" || fields.process !== "F1.v") return;
      assert.equal(source, SOURCE);
      assert.equal(outputs.get(fields.outputId), picture);
      assert.equal(fields.startedAt, 51);
      if (fields.phase === "end") {
        terminal = fields;
        return;
      }
      if (fields.phase !== "begin") return;
      trace.source(source, event, { ...fields, startedAt: 55 });
      return false;
    } })(picture, 1);
    // The encoder can legitimately open other work before observing its F1.v
    // input. Only a witnessed non-F1.v job can own an unrelated dependency.
    const inputEvidenceSince = index => {
      const unrelated = new Set(rows.filter(row => row.version === 2 && row.event === "job" &&
        row.phase === "start" && row.process !== "F1.v").map(row => row.job));
      return rows.slice(index).filter(row => row.version === 2 &&
        (row.event === "job" && row.process === "F1.v" || row.event === "dependency" && !unrelated.has(row.job)));
    };
    const after = rows.slice(before).filter(row => row.version === 2);
    assert.ok(after.some(row => row.event === "loss"), "impossible capture time is explicit missing evidence");
    assert.ok(after.every(row => (row.observedAt ?? row.at) === 51 && row.at <= 51),
      "a claim cannot turn the future into an observation");
    assert.deepEqual(inputEvidenceSince(before), [],
      "a malformed F1.v begin creates neither an input job nor its dependencies");
    at(52);
    assert.equal((await postedAction(world, "unrelated", SEEK_A, 0)).statusCode, 200);
    const observation = delivery(rows, "B1", "output-reused")
      .find(row => row.request === "unrelated-allocation" && row.outcome === "success");
    assert.deepEqual([observation?.at, observation?.observedAt], [52, undefined],
      "the later route observes the real proxy clock, not a floor set by the rejected capture");
    assert.deepEqual(inputEvidenceSince(before), [],
      "the later matching demand still cannot attach to a ghost input job");
    const beforeTerminal = rows.length;
    run.read(19);
    assert.deepEqual([terminal?.runToken, terminal?.fileIndex, terminal?.endedAt, terminal?.outcome], [run.token, run.inputFile, 52, "success"],
      "the same actual input owner really observes the successful terminal at 52");
    assert.deepEqual(inputEvidenceSince(beforeTerminal), [],
      "the terminal of an unwitnessed F1.v start cannot end a job or satisfy demand");
    run.child.exit(null, "SIGTERM");
    trace.close();
    assertProxyTape(rows);
  });

// Walk strong stored data, not weak referents, getters or temporary owner calls.
function strongOutputPath(roots, output) {
  const pending = [...roots];
  const seen = new Set();
  while (pending.length > 0) {
    const [name, value] = pending.pop();
    if (value === output) return name;
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if ("value" in descriptor) pending.push([`${name}.${String(key)}`, descriptor.value]);
    }
    if (value instanceof Map || value instanceof Set) {
      let index = 0;
      for (const [key, child] of value.entries()) {
        pending.push([`${name}.key[${index}]`, key], [`${name}.value[${index++}]`, child]);
      }
    }
  }
  return null;
}

test("live source diagnostics do not retain the retired output object as stored data",
  { timeout: BOUND }, async t => {
    const world = await servingUnder(t);
    const { trace, rows, outputs, picture, viewers } = world;
    trace.outputOf = id => outputs.get(id);
    trace.viewerOfOutput = (output, consumer) => viewers.getForOutput(output, consumer);
    const spawned = fakeEncoderProcess(t);
    world.at(60);
    t.mock.method(performance, "now", () => 60);
    prepareEncoderOutput(picture, [0, 4, 8]);
    assert.equal((await postedAction(world, "open", SEEK_A, 0)).statusCode, 200);
    const run = encoderOwner(world, spawned)(picture, 1);
    const start = rows.find(row => row.event === "job" && row.process === "F1.v" && row.phase === "start");
    assert.ok(start && rows.some(row => row.event === "dependency" && row.job === start.job && row.phase === "attach"));
    outputs.delete(picture.id);
    assert.equal(outputs.get(picture.id), undefined, "the product owner no longer holds this catalog entry");
    const diagnostics = () => [["trace", trace], ["source", trace.current(SOURCE)]];
    assert.ok(trace.current(SOURCE), "the diagnostic source survives output retirement");
    assert.equal(strongOutputPath(diagnostics(), picture), null,
      "a diagnostic collection or per-job/viewer context must not hold the discarded output");
    trace.pruneViewers(viewers);
    assert.equal(strongOutputPath(diagnostics(), picture), null, "pruning cannot leave a new strong output alias");
    run.child.exit(null, "SIGTERM");
    trace.close();
    assertProxyTape(rows);
  });

test("the adopted seek witnesses the same observed run, sparse native receipts and separate audio completion",
  { timeout: BOUND }, async t => {
    const run = await servingUnder(t);
    const spawned = fakeEncoderProcess(t);
    let encoderClock = 9000;
    t.mock.method(performance, "now", () => encoderClock);
    const ownerEvents = [];
    const positions = [];
    forwardLogsTo((_level, line) => positions.push(line));
    t.after(() => forwardLogsTo(null));
    const start = encoderOwner(run, spawned, { runLogger: productionLogger, observe(source, event, fields) {
      if (event === "process" && /^(F1|F2)\./.test(fields.process)) ownerEvents.push({ source, ...fields });
    } });
    prepareEncoderOutput(run.picture, [0, 4.75, 8], [0, 4, 8]);
    prepareEncoderOutput(run.sound, [0, 2, 5.25, 8], [0, 2, 4, 8]);
    run.trace.outputOf = id => run.outputs.get(id);
    run.trace.viewerOfOutput = (output, consumer) => run.viewers.getForOutput(output, consumer);
    run.at(9000);
    assert.equal((await postedAction(run, "open", SEEK_A, 0)).statusCode, 200);
    assert.deepEqual(run.trace.contexts(SOURCE).map(value => value.action), ["open"]);
    run.at(9001);
    run.seek(SEEK_B, 4.5);
    assert.deepEqual(run.trace.contexts(SOURCE), []);
    // A single genuine EncodeRuns producer emits both starts before the new
    // viewer action joins. Each capture precedes its synchronous trace write.
    run.at(9002.5);
    encoderClock = 9002;
    const pictureRun = start(run.picture, 1);
    run.at(9002.75);
    encoderClock = 9002.625;
    const soundRun = start(run.sound, 2);
    assert.deepEqual([pictureRun.inputFile, soundRun.inputFile], [0, 3]);
    const cutsFor = (id, index) => positions
      .filter(line => line.startsWith(`transcode ${id} run #${index}..`))
      .map(line => / for boundary #(\d+) \(published ([\d.]+)s, live ([\d.]+)s,/u.exec(line)?.slice(1));
    assert.deepEqual([cutsFor(run.picture.id, 1), cutsFor(run.sound.id, 2)],
      [[["1", "4.000", "4.750"]], [["2", "4.000", "5.250"]]], "positioned runs report their distinct live starts beside published 4");
    assert.deepEqual(run.trace.contexts(SOURCE), []);
    run.at(9003);
    encoderClock = 9003;
    assert.equal((await postedAction(run, "seek", SEEK_B, 1)).statusCode, 200);
    const allocation = delivery(run.rows, "B1", "output-reused")
      .find(row => row.request === "seek-allocation" && row.outcome === "success");
    assert.deepEqual([allocation?.at, allocation?.observedAt], [9003, undefined],
      "the unrelated later allocation keeps its own observer time");
    run.viewers.of(run.sound, VIEWER);
    run.trace.pruneViewers(run.viewers);
    assert.deepEqual(run.trace.contexts(SOURCE).map(value => value.action), ["seek"]);

    const handler = createDataChannelHandler({ proxyId: "p1", proxyPort: 9090, logger, bodyRoom: roomFor(),
      openingTrace: run.trace.openingTrace, sendChunkBytes: 4, callInProcess: request => run.app.inject(request) });
    const lane = new FakeChannel("proxy");
    handler.handleChannel("handoff-proxy-association", lane);
    t.after(() => lane.close());

    const browser = [];
    let at = 0;
    const b = (event, details) => {
      const record = { version: 2, producer: "browser", incarnation: PAGE, sequence: browser.length + 1, at, event, ...details };
      browser.push(record);
      return record;
    };
    b("stream", { phase: "begin" });
    function action(kind, phase, outcome) {
      const originAt = kind === "open" ? 1 : 3;
      b("input", { page: PAGE, input: `${kind}-gesture`, phase, kind, originAt, ...(outcome ? { outcome } : {}) });
      b("action", { page: PAGE, action: kind, revision: 1, phase, originAt, ...(outcome ? { outcome } : {}) });
      if (phase === "begin") b("identity", { page: PAGE, action: kind, revision: 1, input: `${kind}-gesture` });
    }
    at = 1;
    action("open", "begin");
    at = 2;
    action("open", "end", "superseded");
    at = 3;
    action("seek", "begin");
    const scope = { page: PAGE, action: "seek", revision: 1, consumer: VIEWER, seekId: SEEK_B, generation: 1 };
    const edge = (row, op, kind, phase, details) => b("delivery-edge", { scope, row, op, kind, phase, ...details });
    const witness = row => ({ owner: row.incarnation, sequence: row.sequence, op: row.op, phase: row.phase });
    const cut = (name, kind, milestone, { item, player, selection } = {}) => b("delivery-cut", {
      scope, op: milestone.op, cut: name, kind, originAt: 3, ...(item ? { item, player, selection } : {})
    });
    const coordinates = (video, sn) => ({ player: "handoff-player", selection: video ? "picture-selection" : "sound-selection",
      stream: video ? "main" : "alt-audio", track: video ? "picture-track" : "sound-track", sn,
      level: 0, part: video ? 0 : 1, cc: 0, item: video ? "picture-item" : "sound-item" });

    const sampledBodyIndices = [0, 1, 3];

    async function deliver(output, media, video, expectedBytes, { prefixOnly = false } = {}) {
      const filename = fmp4Format.segmentFileName(media.sn);
      const request = `${media.item}-request`;
      const event = requestOf(`/transcode/${output.id}/${filename}`, request, headerOf(request, SEEK_B, 1, "seek"));
      const wire = { request, wire: event.id, association: "handoff-browser-association", lane: "handoff-browser-lane",
        traffic: "media", direction: "down" };
      const native = `${media.item}-receive`;
      const loader = video ? "B7.v" : "B7.a";
      edge("Drain", native, "request-dispatch", "dispatch", { ...wire, ...media, attempt: 0, direction: "up" });
      if (!prefixOnly) edge(loader, native, "fragment", "begin", { ...wire, ...media, attempt: 0 });
      lane.message(JSON.stringify(event));
      await lane.waitFor(frame => frame.wire === event.id && frame.done);
      const header = lane.sent.find(frame => typeOf(frame.event) === "http.response" && frame.event.causationid === event.id);
      assert.equal(header?.event.data.status, 200, request);
      const frames = lane.sent.filter(frame => frame.wire === event.id);
      assert.deepEqual(Buffer.concat(frames.map(frame => frame.payload)), expectedBytes, request);
      assert.deepEqual(frames.map(frame => frame.done), [false, false, false, false, true], "repeated data wire frames before final");
      const counter = (layer, bytes, extra = {}) => b("delivery-counter", { scope, ...wire, op: native,
        layer, counter: `${media.item}-${layer}`, mark: "sample", bytes, ...extra });
      let application = header.nativeBytes;
      counter("application-received", application);
      edge("Drain", native, "response-receive", "receive", { ...wire, ...media, attempt: 0, frameKind: "header",
        sizeBytes: header.nativeBytes, status: 200 });
      let payload = 0;
      const cuts = [];
      for (const [index, frame] of frames.entries()) {
        application += frame.nativeBytes;
        payload += frame.payload.length;
        // An unsampled frame still contributes to both cumulative byte counts.
        if (!frame.done && !sampledBodyIndices.includes(index)) continue;
        const extra = frame.done ? { mark: "terminal", totalBytes: application } : undefined;
        counter("application-received", application, extra);
        counter("body-received", payload, frame.done ? { mark: "terminal", totalBytes: payload } : undefined);
        const receipt = edge("Drain", native, frame.done ? "done-marker" : "response-receive", "receive",
          { ...wire, ...media, attempt: 0, ...(frame.done ? { sizeBytes: payload } : { frameKind: "body", sizeBytes: frame.nativeBytes }) });
        if (video && !frame.done) {
          const name = `${media.item}-receipt-${index}`;
          const position = edge("B4.alloc", `${name}-position`, "position", "end", { value: 4.5, outcome: "success" });
          cuts.push({ index, receipt, cut: cut(name, "allocation-ready", position) });
        }
      }
      edge("Drain", native, "transfer-accepted", "end", { ...wire, ...media, attempt: 0, sizeBytes: payload, outcome: "success" });
      counter("body-accepted", payload, { mark: "terminal", totalBytes: payload });
      if (prefixOnly) return { wire, cuts };
      const accepted = edge(loader, native, "body-validated", "end", { ...wire, ...media, attempt: 0, sizeBytes: payload, outcome: "success" });
      edge("Demand", `${media.item}-release-demand`, "demand-release", "release", { ...wire, ...media, attempt: 0 });
      return { wire, accepted, cuts };
    }

    function queue(media, output, video, transfer) {
      const role = video ? "video" : "audio";
      const append = video ? "B12.v" : "B12.a";
      const parser = video ? "B8.v" : "B8.a";
      const chunk = { ...media, chunk: `${media.item}-parsed` };
      const parse = edge(parser, `${role}-parse`, "parse-dispatch", "dispatch",
        { ...transfer.wire, ...chunk, predecessor: witness(transfer.accepted) });
      const parsed = edge(parser, parse.op, "parse-result", "end", { ...chunk, predecessor: witness(parse), outcome: "success" });
      const fields = { ...chunk, trackType: role, buffer: `${role}-physical`, attempt: 0 };
      const setup = { player: chunk.player, selection: chunk.selection, buffer: fields.buffer, trackType: role };
      const created = edge("B9", `${role}-create`, "buffer-created", "end", { ...setup, outcome: "success" });
      edge("B9", `${role}-attach`, "buffer-attached", "end",
        { ...setup, stream: chunk.stream, track: chunk.track, item: chunk.item, predecessor: witness(created), outcome: "success" });
      const op = `${role}-append`;
      const pending = edge(append, op, "append-media", "queue", { ...chunk, trackType: role, predecessor: witness(parsed) });
      const released = edge(append, op, "append-media", "release", { ...fields, predecessor: witness(pending) });
      const running = edge(append, op, "append-media", "dispatch", { ...fields, predecessor: witness(released) });
      return () => {
        const ack = edge(append, op, "append-media", "ack", { ...fields, predecessor: witness(running), outcome: "success" });
        const { chunk: id, item, track, attempt } = fields;
        b("delivery-range", { scope, ...setup, op, chunk: id, item, track, attempt, phase: "ack",
          snapshot: `${role}-range`, ranges: [[output.timeline.publishedStartOf(media.sn), output.timeline.publishedStartOf(media.sn + 1)]] });
        edge(append, op, "append-media", "end", { ...fields, outcome: "success" });
        return ack;
      };
    }

    const picture = coordinates(true, 1);
    const sound = coordinates(false, 2);
    assert.notEqual(picture.sn, sound.sn);
    assert.notEqual(picture.part, sound.part);
    assert.equal(picture.cc, sound.cc);
    assert.deepEqual([run.picture.timeline.publishedStartOf(picture.sn), run.sound.timeline.publishedStartOf(sound.sn)], [4, 4]);

    // An existing piece of this same output supplies an earlier real native
    // observation before either run reads its first input or closes a new piece.
    at = 3.5;
    run.at(9003.5);
    encoderClock = 9003.5;
    const cached = Buffer.from("cached fragment");
    await writeFile(path.join(run.store.pathFor(run.picture.outputKey), fmp4Format.segmentFileName(0)), cached);
    const early = await deliver(run.picture, { ...coordinates(true, 0), item: "cached-picture" }, true, cached, { prefixOnly: true });
    run.at(9004);
    encoderClock = 9004;
    pictureRun.read(64);
    soundRun.read(64);
    const pictureBytes = Buffer.from(SEGMENT);
    const soundBytes = Buffer.from("sound fragment");
    run.at(9004.5);
    encoderClock = 9004.5;
    await pictureRun.publish(pictureBytes);
    await soundRun.publish(soundBytes);
    pictureRun.child.exit(0);
    soundRun.child.exit(0);

    at = 4;
    run.at(9005);
    encoderClock = 9005;
    const video = await deliver(run.picture, picture, true, pictureBytes);
    const ackVideo = queue(picture, run.picture, true, video);
    at = 5;
    run.at(9006);
    encoderClock = 9006;
    const audio = await deliver(run.sound, sound, false, soundBytes);
    const ackAudio = queue(sound, run.sound, false, audio);
    edge("AudioList", "current-audio-inventory", "inventory", "end", { player: sound.player, selection: sound.selection,
      audioState: "separate", trackCount: 1, outcome: "success" });
    const pending = cut("picture-ack", "buffer-observed", ackVideo(), picture);
    at = 6;
    const completed = cut("sound-ack", "buffer-observed", ackAudio(), sound);
    action("seek", "end", "success");
    b("stream", { phase: "end", highWater: browser.length + 1 });
    run.trace.close();

    const typed = [...run.rows.filter(row => row.version === 2), ...browser];
    assertProxyTape(run.rows);
    for (const record of browser) assert.equal(contract.validateActualTrace(record), null,
      `${record.event}/${record.kind ?? record.phase ?? ""}`);
    const nativeSends = delivery(run.rows, "Drain", "native-send").filter(row =>
      row.wire === video.wire.wire && row.frameKind === "body" && row.phase === "dispatch");
    assert.equal(nativeSends.length, 3, "the sender samples body ordinals 1, 2 and 4");
    assert.deepEqual(video.cuts.map(observed => observed.index), sampledBodyIndices);

    const life = contract.reconstructActualTrace(typed);
    const source = typed.find(value => value.event === "identity" && value.action === "open" && value.source)?.source;
    assert.ok(source, "the old selected action made this source observable");
    const jobOf = process => life.jobs.find(job => job.process === process);
    const linksOf = job => typed.filter(row => row.event === "work-link" && row.job === job.job);
    for (const [type, producer, capture, written] of [["v", pictureRun, 9002, 9002.5], ["a", soundRun, 9002.625, 9002.75]]) {
      for (const [boundary, begin, observed, terminal] of [["F1", capture, written, 9004], ["F2", 9004, undefined, 9004.5]]) {
        const process = `${boundary}.${type}`;
        const callbacks = ownerEvents.filter(row => row.process === process && row.runToken === producer.token);
        assert.deepEqual(callbacks.map(row => [row.source, row.phase, row.startedAt, row.endedAt]),
          [[SOURCE, "begin", begin, undefined], [SOURCE, "end", begin, terminal]], process);
        const job = jobOf(process);
        assert.deepEqual(job?.events.map(row => [row.phase, row.at, row.outcome]),
          [["start", begin, undefined], ["end", terminal, "success"]], `${process}: preserve the actual callback clock and terminal`);
        assert.equal(job.events[0].observedAt, observed, `${process}: record the distinct actual observation time only when needed`);
        assert.deepEqual(job.dependants, [{ page: PAGE, action: "seek" }], process);
        const links = linksOf(job);
        for (const [relation, value] of [["source", source], ["file", producer.inputFile],
          ["output", job.resource], ["run", `run-${producer.token}`]]) {
          assert.ok(links.some(link => link.relation === relation && link.value === value), `${process}: ${relation}`);
        }
        const edges = typed.filter(row => row.event === "dependency" && row.job === job.job);
        assert.deepEqual(edges.map(edge => [edge.jobOwner, edge.action, edge.revision, edge.phase]),
          [[job.owner, "seek", 1, "attach"], [job.owner, "seek", 1, "satisfy"]]);
        const [attached, satisfied] = edges;
        assert.ok(job.events[0].sequence < attached.sequence && attached.sequence < job.events[1].sequence &&
          job.events[1].sequence < satisfied.sequence, process);
        const binding = typed.find(row => row.event === "identity" && row.output === job.resource && row.action === "seek" &&
          row.revision === 1 && row.file === 0 && row.sequence < attached.sequence);
        assert.ok(binding, `${process}: logical viewer file 0 remains separate from independently read file ${producer.inputFile}`);
      }
    }
    const job = jobOf("F1.v");
    assert.notEqual(job.resource, jobOf("F1.a").resource);
    assert.ok(!life.reasons.includes("late-attach"));

    const replay = point => contract.reconstructDeliveryCut(typed, { ...scope, cut: point.cut });
    const admitted = (result, owner) => result.physical.prefixes.find(prefix => prefix.owner === owner)?.through;
    const actualAt = (result, id) => {
      const prefix = typed.filter(row => row.sequence <= admitted(result, row.incarnation));
      return contract.reconstructActualTrace(prefix).jobs.find(job => job.job === id);
    };
    const earlyResult = replay(early.cuts[0].cut);
    for (const process of ["F1.v", "F1.a"]) {
      const first = jobOf(process);
      assert.deepEqual(actualAt(earlyResult, first.job)?.events.map(row => row.phase), ["start"],
        `${process}: actual early native evidence cannot reveal an unobserved terminal`);
      assert.ok(linksOf(first).filter(link => ["source", "file", "output", "run"].includes(link.relation))
        .every(link => link.sequence <= admitted(earlyResult, first.owner)), `${process}: observed identity links belong to the early prefix`);
    }
    assert.equal(actualAt(earlyResult, jobOf("F2.v").job), undefined);
    for (const [sampleIndex, observed] of video.cuts.entries()) {
      const result = replay(observed.cut);
      assert.equal(admitted(result, job.owner),
        nativeSends[sampleIndex].sequence, "the separate browser/proxy aliases pair using actual received bytes, not future sends");
      assert.ok(!result.gaps.some(gap => gap.kind === "gap" && gap.row === "Drain"));
    }
    const buffers = (result, media, type) => result.items.find(item => item.item === media.item)?.buffers
      .find(buffer => buffer.required && buffer.trackType === type);
    const intermediate = replay(pending);
    for (const process of ["F2.v", "F2.a"]) {
      const encoded = jobOf(process);
      assert.deepEqual(actualAt(intermediate, encoded.job)?.events.map(row => row.phase), ["start", "end"],
        `${process}: the matching native receipt now admits the actual encoder close`);
    }
    assert.deepEqual(buffers(intermediate, picture, "video")?.ranges, [[4, 8]]);
    const inFlight = buffers(intermediate, sound, "audio");
    assert.deepEqual([inFlight?.state, inFlight?.ranges], ["active", null]);
    assert.equal(intermediate.coverage, true, JSON.stringify(intermediate.gaps.filter(gap => gap.kind === "gap")));
    const finished = replay(completed);
    assert.deepEqual(buffers(finished, sound, "audio")?.ranges, [[4, 8]]);
    assert.equal(finished.coverage, true, JSON.stringify(finished.gaps.filter(gap => gap.kind === "gap")));
  });
