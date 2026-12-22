/**
 * @file What `ViewerRequests` hands the forecast and writes of it when the
 * page reports its request demand (torrent-tv/meta#259): the page's report,
 * the proxy's init and playlist facts per output, and the `demand` of the
 * readiness line, rewritten when the demand changes.
 *
 * A manager of its own store, a session registered by hand and a viewer whose
 * report is built here; nothing reaches a torrent (fakes as
 * `viewer-forecast-parity.test.js`).
 */

import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { cutsAtGivenTimes } from "../../services/encode/output/index.js";
import { Output } from "../../services/encode/output/Output.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { fastifyReply } from "./support/fastify-reply.js";
import { demandReport, playlistPath, request, segmentPath, stream } from "./support/request-demand.js";
import { priceByProjection } from "./support/viewer-forecast.js";

const SESSION_ID = "aaaaaaaabbbbcccc";
const OUTPUT_KEY = "demand:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const RETAINED_INIT = Buffer.alloc(100, 1);

function fakeSession(manager) {
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv", length: 100_000_000 })
    .learn({ width: 1920, height: 1080, durationSeconds: 40, bitrateKbps: 20_000 });
  return outputOn(manager, {
    id: SESSION_ID, key: OUTPUT_KEY,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false }),
    dirPath: path.join(os.tmpdir(), "viewer-requests-request-demand-unused"),
    file,
    timeline: new Timeline({ boundaries: Array.from({ length: 11 }, (_, index) => index * 4), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false, transcodeAudio: true, audioTrackIndex: 0, audioSourceTrackIndex: 0, segmentCount: 10,
    progress: { state: "running", processedSeconds: 4, startPositionSeconds: 0 }
  });
}

/** The viewer's report; `revision` orders captures, `demand` is the page's `requestDemand` when it sends one. */
function viewerReport(revision, demand, linkMbps = 100, bufferedAheadSec = 0) {
  const captureAt = performance.timeOrigin + performance.now();
  return { linkMbps, linkSampleMbps: linkMbps, linkSampleAt: captureAt, linkSampleAgeMs: 0,
    linkSampleStartedAtBrowser: captureAt, linkSampleCompletedAtBrowser: captureAt,
    linkSampleActionId: SESSION_ID, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
    linkSampleRevision: revision, captureClockEpoch: performance.timeOrigin,
    captureEpoch: String(performance.timeOrigin), captureEpochStartedAtBrowser: performance.timeOrigin,
    captureRevision: revision, captureStartedAtBrowser: captureAt, captureCompletedAtBrowser: captureAt,
    generation: 0, appendSessionId: SESSION_ID, appendEpoch: String(performance.timeOrigin),
    appendEpochStartedAt: performance.timeOrigin, appendSnapshotAt: performance.timeOrigin,
    positionSeconds: 0, bufferedAheadSec, bufferLimitSeconds: 30, waiting: true, playing: false,
    ...(demand === undefined ? {} : { requestDemand: { ...demand, epoch: String(performance.timeOrigin) } }) };
}

const released = (attempt = 1) => demandReport({
  streams: { video: stream("FRAG_LOADING", 0, 1000) },
  open: [request(segmentPath(SESSION_ID, 0), { attempt })],
  closed: attempt > 1 ? [request(segmentPath(SESSION_ID, 0), { attempt: attempt - 1, outcome: "cancelled", closedAgeMs: 100 })] : []
});

/** A live-shaped viewer on a manager of its own; `poll` asks the progress route, as the page does. */
function scenario(t, { demand, init = RETAINED_INIT, playlistText, synthetic = true, linkMbps = 100, planless = false } = {}) {
  const previousNow = Date.now;
  const originalInfo = logger.info;
  const lines = [];
  Date.now = () => 1_800_000_000_000;
  logger.info = message => lines.push(String(message));
  // An open of 0 s, stated: an open nobody measured is unknown to the forecast.
  const { manager, store, cleanup } = managerWithOwnStore({ planless, startStopCost: { firstByteWaitSec: 0 }, availability: WHOLE_MACHINE });
  t.after(() => { Date.now = previousNow; logger.info = originalInfo; cleanup(); });
  manager.lookaheadSeconds = 120;
  const session = fakeSession(manager);
  if (init) store.keepInit(OUTPUT_KEY, init);
  if (playlistText !== undefined) { session.playlistText = playlistText; session.useSyntheticPlaylist = synthetic; }
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  viewer.report(viewerReport(1, demand, linkMbps));
  manager.encodeCost.projectedSpeedOf = () => 0.5;
  priceByProjection(manager);
  manager.sourceInputsFor = (_output, index) => [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * 10_000_000, end: (index + 1) * 10_000_000 }] }];
  manager.getSourceStats = async () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: false, downloadSpeed: 50_000_000, fileOffset: 0, fileLength: 100_000_000,
      pieceLength: 1 << 20, sourceCapture: capture, downloadForecast: { ranges: [], capture } };
  };
  const poll = async () => {
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: SESSION_ID }, query: { consumer: "viewer" } },
      reply, manager);
    return reply.body.playbackReadiness;
  };
  const readinessLines = () => lines.filter(line => line.startsWith(`playback readiness ${SESSION_ID} `))
    .map(line => JSON.parse(line.slice(line.indexOf("{"))));
  return { poll, viewer, readinessLines, session, lines, manager };
}

test("the page's report and the proxy's retained init reach the forecast: the demand names both", async t => {
  const { poll } = scenario(t, { demand: released() });
  const readiness = await poll();
  assert.notEqual(readiness.reason, "request-demand-unavailable");
  assert.equal(readiness.demand.jobs.released, 1);
  assert.deepEqual(readiness.demand.init, [{ track: OUTPUT_KEY, alternative: "retained", bytes: 100, readyAtSeconds: 0 }]);
});

test("a viewer whose page sent no request demand gets a forecast unavailable as request-demand-unavailable",
  async t => {
    const { poll } = scenario(t, {});
    const readiness = await poll();
    assert.equal(readiness.reason, "request-demand-unavailable");
    assert.equal(readiness.delaySeconds, null);
  });

test("an output whose init does not exist yet reaches the forecast as an init of unknown size", async t => {
  const { poll, session } = scenario(t, { demand: released(), init: null });
  const readiness = await poll();
  assert.equal(readiness.reason, "init-size-unavailable");
  assert.equal(readiness.delaySeconds, null);
  assert.equal(readiness.unavailableDemand.alternative, cutsAtGivenTimes(session) ? "first-piece" : "run-open",
    "the alternative is the output's own");
});

test("the bytes of the output's synthetic playlist reach the forecast: 1 250 000 bytes are 10 s on a 1 Mbps link, and the first fragment starts after them",
  async t => {
    const waiting = demandReport({ streams: { video: stream("WAITING_LEVEL") },
      open: [request(playlistPath(SESSION_ID), { releasedAgeMs: 500 })] });
    const deliveredAt = async playlistText => {
      const run = scenario(t, { demand: waiting, playlistText, linkMbps: 1 });
      await run.poll();
      return run.readinessLines()[0].firstRequiredStages[0].deliveryCompleteSeconds;
    };
    const small = await deliveredAt("");
    const large = await deliveredAt("x".repeat(1_250_000));
    assert.equal(Number.isFinite(small), true);
    assert.ok(large > small + 1, `${large} against ${small}`);
  });

test("an output that serves ffmpeg's own playlist file has a playlist of unknown size: unavailable, not a 0-byte playlist",
  async t => {
    const waiting = demandReport({ streams: { video: stream("WAITING_LEVEL") },
      open: [request(playlistPath(SESSION_ID), { releasedAgeMs: 500 })] });
    const readiness = await scenario(t, { demand: waiting, playlistText: "", synthetic: false }).poll();
    assert.equal(readiness.reason, "playlist-release-unavailable");
    assert.equal(readiness.delaySeconds, null);
  });

test("the readiness line carries the demand, and is written again when the demand changes though its reason does not",
  async t => {
    const { poll, viewer, readinessLines } = scenario(t, { demand: released(1) });
    await poll();
    assert.equal(readinessLines().length, 1);
    assert.equal(readinessLines()[0].demand.jobs.released, 1);

    await poll();
    assert.equal(readinessLines().length, 1, "the same demand, the same reason: no new line");

    viewer.report(viewerReport(2, released(2)));
    await poll();
    assert.equal(readinessLines().length, 2, "a repeated request is a changed demand");
    assert.equal(readinessLines()[1].reason, readinessLines()[0].reason);
  });

test("the readiness line names the lists' sizes and cut, the fragment taken for the stream with who named it, and the overlap",
  async t => {
    const { poll, readinessLines } = scenario(t, { demand: released() });
    await poll();
    const { demand } = readinessLines()[0];
    assert.deepEqual(demand.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
    assert.deepEqual(demand.required, [{ track: OUTPUT_KEY, index: 0, source: "page", state: "FRAG_LOADING", sn: 0,
      heldTestIndex: 0, heldShortBySeconds: null }]);
    assert.deepEqual(demand.overlap, []);
  });

test("the readiness line is written again when the page's cut changes though nothing else does", async t => {
  const { poll, viewer, readinessLines } = scenario(t, { demand: released() });
  await poll();
  assert.equal(readinessLines().length, 1);
  viewer.report(viewerReport(2, { ...released(), cut: { open: 1, closed: 0 } }));
  await poll();
  assert.equal(readinessLines().length, 2, "a cut of the open list is a changed demand");
  assert.equal(readinessLines()[1].reason, "request-demand-invalid", "the page's cut of its open list makes the demand unavailable");
  await poll();
  assert.equal(readinessLines().length, 2, "the same cut, the same line");
});

test("the readiness line is written again when the held test's fragment of an idle stream changes though the page's report does not",
  async t => {
    const idle = () => demandReport({ streams: { video: stream("IDLE") } });
    const { poll, viewer, readinessLines } = scenario(t, { demand: idle() });
    await poll();
    assert.equal(readinessLines()[0].demand.required[0].source, "held-test");
    const before = readinessLines()[0].demand.required[0].index;
    viewer.report(viewerReport(2, idle(), 100, 4));
    await poll();
    assert.equal(readinessLines().length, 2, "the fragment taken moved");
    assert.equal(readinessLines()[1].reason, readinessLines()[0].reason);
    assert.equal(readinessLines()[1].demand.required[0].index > before, true);
  });

test("the readiness line names identical open requests as an overlap", async t => {
  const path = `/api/transcode-sessions/${SESSION_ID}/release`;
  const { poll, readinessLines } = scenario(t, { demand: demandReport({
    streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(path, { method: "POST", attempt: 2, link: "control" }), request(path, { method: "POST", attempt: 3, link: "control" }),
      request(segmentPath(SESSION_ID, 0))],
    closed: [request(path, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 10, closedAgeMs: 2000 })] }) });
  await poll();
  assert.deepEqual(readinessLines()[0].demand.overlap, [{ kind: "control", route: `POST ${path}`, open: 2 }]);
});

test("the readiness line names no overlap of the page's log posts and counts only the requests the forecast read", async t => {
  const path = "/api/client-logs";
  const { poll, readinessLines } = scenario(t, { demand: demandReport({
    streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(path, { method: "POST", attempt: 2, link: "control" }), request(path, { method: "POST", attempt: 3, link: "control" }),
      request(segmentPath(SESSION_ID, 0))],
    closed: [request(path, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 3, closedAgeMs: 2000 })] }) });
  await poll();
  const [line] = readinessLines();
  assert.deepEqual(line.demand.overlap, []);
  assert.deepEqual(line.demand.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
  assert.equal(line.demand.jobs.open, 1);
});

test("the readiness line is not written again when only the page's log posts and unread finished requests change", async t => {
  const path = "/api/client-logs";
  const withLogs = (logs, finished) => demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [...Array.from({ length: logs }, (_, index) => request(path, { method: "POST", attempt: 100 + index, link: "control" })),
      request(segmentPath(SESSION_ID, 0))],
    closed: Array.from({ length: finished }, (_, index) => request(path, { method: "POST", attempt: index + 1, link: "control",
      outcome: "completed", receivedBytes: 3, closedAgeMs: 100 + index })) });
  const { poll, viewer, readinessLines } = scenario(t, { demand: withLogs(1, 2) });
  await poll();
  assert.equal(readinessLines().length, 1);
  viewer.report(viewerReport(2, withLogs(3, 9)));
  await poll();
  viewer.report(viewerReport(3, withLogs(0, 20)));
  await poll();
  assert.equal(readinessLines().length, 1, "the forecast read the same report");
});

test("the readiness parts line carries the cost of the start forecast in whole milliseconds, the cost the minute line is given",
  async t => {
    const { poll, lines, manager, viewer, session } = scenario(t, { demand: released() });
    const noted = t.mock.method(manager.forecastDiagnostics, "note");
    // Each read of the clock is 1234.6 ms after the one before, so the two reads around the forecast are that far apart.
    const STEP_MS = 1234.6;
    let clock = performance.now();
    t.mock.method(performance, "now", () => (clock += STEP_MS));
    // The chosen subtitle is read while the marks are made; its read of the clock puts one more step inside the marks' cost.
    viewer.subtitle = { sourceKey: session.file.sourceKey, fileIndex: session.file.fileIndex,
      get trackIndex() { performance.now(); return 0; } };
    await poll();
    const parts = lines.filter(line => line.startsWith(`readiness parts ${SESSION_ID} `));
    assert.equal(parts.length, 1, "one readiness parts line for the forecast");
    assert.equal(noted.mock.callCount(), 1);
    const [costMs] = noted.mock.calls[0].arguments;
    assert.ok(Math.abs(costMs - STEP_MS) < 1e-6, `${costMs} ms between the two reads`);
    assert.match(parts[0], /start forecast 1235ms, marks 2469ms, in all \d+ms$/);
  });

// A seek of the page (torrent-tv/meta#239, field 2026-12-22): it raises its viewing generation, sends `/seek`, and until the
// proxy has answered, its reports carry the new generation with its streams `STOPPED` for the seek. The proxy releases such
// a stream at the time it answered the `/seek` of that generation; a report of another generation does not count.
const SEEK_RESTATEMENT = "seek-restatement";
const seekStoppedDemand = () => demandReport({ streams: { video: { ...stream("STOPPED"), stoppedFor: SEEK_RESTATEMENT } } });
const reportOfGeneration = (revision, demand, generation) => ({ ...viewerReport(revision, demand), generation, linkSampleGeneration: generation });
/** Every fact of the readiness line's demand that states what a stream was stopped for, with the track it is of. */
const stoppedFactsOf = demand => {
  const facts = [];
  const walk = value => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (value === null || typeof value !== "object") return;
    if ("stoppedFor" in value) facts.push(value);
    Object.values(value).forEach(walk);
  };
  walk(demand);
  return facts;
};

/** The scenario with a clock the test moves, and the viewer's seek of `generation` answered at its start. */
function seekingViewer(t, options = {}) {
  const seen = scenario(t, { planless: true, ...options });
  const clock = { now: 1_800_000_000_000 };
  Date.now = () => clock.now;
  const seek = generation => seen.manager.viewerRequests.requestSeek(SESSION_ID, 10, "viewer", generation);
  return { ...seen, clock, seek };
}

test("a stream the page stopped for a seek is released at the proxy's answer of that seek: the forecast is not unavailable", async t => {
  const { poll, viewer, clock, seek } = seekingViewer(t);
  assert.equal(seek(3), true);
  clock.now += 100;
  viewer.report(reportOfGeneration(2, seekStoppedDemand(), 3));
  clock.now += 100;
  const readiness = await poll();
  assert.notEqual(readiness.reason, "request-release-unavailable");
  assert.equal(readiness.unavailableDemand, undefined);
});

test("the readiness line's fact of a stream stopped for a seek carries what it was stopped for", async t => {
  const { poll, viewer, clock, seek, readinessLines } = seekingViewer(t);
  seek(3);
  clock.now += 100;
  viewer.report(reportOfGeneration(2, seekStoppedDemand(), 3));
  clock.now += 100;
  await poll();
  const [line] = readinessLines();
  assert.deepEqual(stoppedFactsOf(line.demand).map(fact => [fact.track, fact.stoppedFor]), [[OUTPUT_KEY, SEEK_RESTATEMENT]]);
});

test("a stream stopped for a seek is unavailable, naming the seek answer, when the seek stated no generation", async t => {
  const { poll, viewer, clock, seek } = seekingViewer(t);
  seek(Number.NaN);
  clock.now += 100;
  viewer.report(reportOfGeneration(2, seekStoppedDemand(), 0));
  const readiness = await poll();
  assert.equal(readiness.reason, "request-release-unavailable");
  assert.equal(readiness.unavailableDemand.detail, "seek-answer-unknown");
});

test("a report of a generation the proxy has left is not counted, as before: the page's request demand is unavailable", async t => {
  const { poll, viewer, clock, seek } = seekingViewer(t);
  seek(3);
  clock.now += 50;
  seek(4);
  clock.now += 50;
  viewer.report(reportOfGeneration(2, seekStoppedDemand(), 3));
  const readiness = await poll();
  assert.equal(readiness.reason, "request-demand-unavailable");
});

test("a stream stopped for no stated reason is unavailable after a seek, as before", async t => {
  const { poll, viewer, clock, seek } = seekingViewer(t);
  seek(3);
  clock.now += 100;
  viewer.report(reportOfGeneration(2, demandReport({ streams: { video: stream("STOPPED") } }), 3));
  const readiness = await poll();
  assert.equal(readiness.reason, "request-release-unavailable");
  assert.equal(readiness.unavailableDemand.detail, undefined);
});

/**
 * When the first fragment of the film is delivered, with the page's playlist request open and slow on the link, for a viewer
 * whose seek the proxy answered `seekedMs` ago (the clock stepped back `backMs` before the report). Every piece is made, so
 * only the order on the link and the release of each request decide it.
 */
async function deliveryOfFirstFragment(t, { seekedMs, playlistReleasedAgeMs = null, backMs = 0 }) {
  const { poll, viewer, clock, seek, readinessLines, manager } = seekingViewer(t, { linkMbps: 1, playlistText: "x".repeat(1_250_000) });
  for (let index = 0; index < 10; index++) {
    manager.segmentStore.publish(OUTPUT_KEY, `making-0-${String(index).padStart(5, "0")}.mp4`, fmp4Format, { bytes: Buffer.alloc(125_000, 1) });
  }
  seek(3);
  clock.now += seekedMs - backMs;
  const open = playlistReleasedAgeMs === null ? [] : [request(playlistPath(SESSION_ID), { releasedAgeMs: playlistReleasedAgeMs })];
  viewer.report(reportOfGeneration(2, demandReport({ streams: { video: { ...stream("STOPPED"), stoppedFor: SEEK_RESTATEMENT } }, open }), 3));
  await poll();
  return readinessLines()[0].firstRequiredStages[0].deliveryCompleteSeconds;
}

test("a stream stopped for a seek takes the link at the age of the proxy's answer: before a request the page released later, after one it released earlier", async t => {
  const seekFirst = await deliveryOfFirstFragment(t, { seekedMs: 200, playlistReleasedAgeMs: 100 });
  const playlistFirst = await deliveryOfFirstFragment(t, { seekedMs: 200, playlistReleasedAgeMs: 500 });
  assert.ok(seekFirst < playlistFirst, `${seekFirst} against ${playlistFirst}`);
});

test("a seek answered after the clock stepped back is answered now, not in the future", async t => {
  const now = await deliveryOfFirstFragment(t, { seekedMs: 0 });
  const stepped = await deliveryOfFirstFragment(t, { seekedMs: 0, backMs: 1000 });
  assert.equal(stepped, now);
});

const PROGRESS_PATH = `/api/transcode-sessions/${SESSION_ID}/progress?generation=1`;

/** The fragment's request and an open progress poll the proxy has not yet answered, no closed request in the report. */
const withProgressPoll = attempt => demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
  open: [request(segmentPath(SESSION_ID, 0), { attempt }), request(PROGRESS_PATH, { attempt, link: "control" })] });

test("a viewer keeps the size of the latest progress answer noted for it, and ignores a size that is not a count of bytes",
  async t => {
    const { viewer, manager } = scenario(t, { demand: released(1) });
    assert.equal(viewer.progressAnswerBytes(), null);
    manager.viewerRequests.noteProgressAnswer("viewer", 37_309);
    assert.equal(viewer.progressAnswerBytes(), 37_309);
    manager.viewerRequests.noteProgressAnswer("viewer", 37_410);
    assert.equal(viewer.progressAnswerBytes(), 37_410, "the next answer replaces it");
    for (const bad of [-1, Number.NaN, 1.5, Number.POSITIVE_INFINITY, "7", null, undefined]) {
      manager.viewerRequests.noteProgressAnswer("viewer", bad);
      assert.equal(viewer.progressAnswerBytes(), 37_410, String(bad));
    }
    manager.viewerRequests.noteProgressAnswer("viewer", 0);
    assert.equal(viewer.progressAnswerBytes(), 0, "an answer of no bytes is a size");
  });

test("a size noted for a consumer the proxy does not hold is ignored, and does not reach another viewer",
  async t => {
    const { viewer, manager } = scenario(t, { demand: released(1) });
    for (const consumer of ["nobody", ""]) manager.viewerRequests.noteProgressAnswer(consumer, 500);
    assert.equal(viewer.progressAnswerBytes(), null);
  });

test("an open progress poll the proxy has not answered yet is unavailable, and sized by the answer once the route has written one",
  async t => {
    const { viewer, poll, readinessLines } = scenario(t, { demand: withProgressPoll(1) });
    const before = await poll();
    assert.equal(before.reason, "competing-demand-size-unavailable");
    assert.equal(before.unavailableDemand.kind, "control");
    viewer.report(viewerReport(2, withProgressPoll(2)));
    const after = await poll();
    assert.notEqual(after.reason, "competing-demand-size-unavailable", "the first answer's size is known");
    assert.equal(readinessLines().length, 2);
    assert.equal(readinessLines()[1].demand.jobs.released, 2, "the fragment's request and the poll, both released");
  });
