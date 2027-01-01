/**
 * @file A progress answer of a viewer whose chosen subtitle has not been read (torrent-tv/meta#261): what the answer says the
 * subtitle waits for, the delay that follows from it, the moment that delay counts from, and what is logged of the wait.
 *
 * The real manager and the real forecast (`support/forecast-state-scene.js`), the real source preparation and the real subtitle
 * orchestrator; the source statistics, the clock and the reads are the check's, and no torrent is started.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { createActualTrace } from "../../contract/actual-trace.js";
import { PreparationReads } from "../../services/server/PreparationReads.js";
import { SourcePreparation } from "../../services/viewer/SourcePreparation.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { waitingViewerScene } from "./support/forecast-state-scene.js";
import { filmWithSubtitles } from "./support/subtitle-prerequisite.js";
import { trackCuesOf } from "./support/cue-readers.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

const SOURCE = "torrent:abc";
const PIECE = 1_000_000;
/** Per track the packets of the first 8 s and those of the stretch at 20 s; the third stretch is what an earlier read measures. */
const TRACKS = {
  1: [[1, 90_000_000, 90_000_099], [3, 90_000_100, 90_000_199], [5, 91_000_000, 91_000_099], [7, 91_000_100, 91_000_199],
    [21, 92_000_000, 92_000_099], [23, 92_000_100, 92_000_199],
    [31, 93_000_000, 93_000_099], [33, 93_000_100, 93_000_199]],
  2: [[1, 94_000_000, 94_000_099]]
};
const MEASURED = { from: 30, to: 38, msPerPacket: 125 };

/**
 * A waiting viewer who chose track 1, whose read stands at the statement `standing.at`: the reads before it have ended.
 *
 * @param {object} t
 * @param {object} [facts] - The scene's facts, and `measured`: whether an earlier stretch was read, at 8 packets per second;
 *   `mediaReady`: the media can start now.
 */
async function subtitleScene(t, { measured = true, mediaReady = false, at = "subtitle-cues", ...facts } = {}) {
  const scene = waitingViewerScene(t, { fixedClock: true, ...(mediaReady ? { speed: 100 } : {}), ...facts });
  const { manager, viewer } = scene;
  scene.gate.deliveringPeers = 1;
  const film = filmWithSubtitles({ tracks: TRACKS, advance: ms => scene.advance(ms) });
  const standing = { at };
  const works = [];
  const preparation = new SourcePreparation({ viewers: manager.viewers, candidatesFor: async () => [0], withdraw: () => {},
    segmentSeconds: 4, pieceEndFor: () => null,
    inspect: async work => {
      works.push(work);
      if (work.role !== "subtitle-embedded") return { kind: "result" };
      const position = viewer.position?.seconds ?? 0;
      if (work.statement === "packets") work.cuePackets = film.packetsOf(work.trackIndex, position, position + 8);
      return { kind: work.statement === standing.at ? "needs-ranges" : "result" };
    } });
  manager.subtitleReadyFor = person => preparation.subtitleReadyFor(person);
  manager.subtitleReadOf = person => preparation.subtitleReadOf(person);
  manager.subtitleCueWorkOf = (read, actionId) => film.cueWorkOf(read, actionId);
  if (measured) await film.readCues(1, MEASURED);
  scene.report(mediaReady ? { bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } } : {});
  assert.ok(manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 1));
  await preparation.refresh();
  return Object.assign(scene, { film, preparation,
    /** The pieces of the packets come in so many seconds from now; the last piece of the first stretch comes last. */
    comesIn(seconds) {
      scene.gate.ranges = [90, 91, 92, 94].map(piece => ({ start: piece * PIECE, end: (piece + 1) * PIECE,
        availableAt: Date.now() + (piece === 90 ? seconds / 2 : seconds) * 1_000 }));
    },
    /** The read the preparation stands at ends, and the next statement is where it stands. */
    async readEnds(next = null) {
      const ended = works.findLast(work => work.role === "subtitle-embedded" && work.statement === standing.at);
      standing.at = next;
      preparation.result(ended, { kind: "result" });
      await preparation.refresh();
    } });
}

const pending = (finishSeconds, unknown = null, trackIndex = 1) => ({ fileIndex: 0, trackIndex, ready: false, finishSeconds, unknown });

// ---------------------------------------------------------------------------------------------------------------
// The term and the delay of an answer
// ---------------------------------------------------------------------------------------------------------------

test("ready media wait for the chosen subtitle: the answer states the finish of its read as the delay", async t => {
  const scene = await subtitleScene(t, { mediaReady: true });
  scene.comesIn(3);
  const { ready, delaySeconds, reason, subtitles } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ ready, delaySeconds, reason, subtitles },
    { ready: false, delaySeconds: 3.5, reason: "subtitles-pending", subtitles: pending(3.5) });
});

test("media later than the chosen subtitle keep their delay and reason, and the answer states the finish beside them", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  const { ready, delaySeconds, reason, subtitles } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ ready, reason, subtitles }, { ready: false, reason: "minimum-safe-delay", subtitles: pending(3.5) });
  assert.ok(delaySeconds > 3.5, `the media's own delay stays: ${delaySeconds}`);
});

test("a chosen subtitle whose packets are not read yet is stated so, and ready media have no stated delay", async t => {
  const scene = await subtitleScene(t, { mediaReady: true, at: "packets" });
  scene.comesIn(3);
  const { ready, delaySeconds, subtitles } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ ready, delaySeconds, subtitles },
    { ready: false, delaySeconds: null, subtitles: pending(null, "subtitle-packets-pending") });
});

test("statistics that could not be read leave the subtitle's source unmeasured", async t => {
  const scene = await subtitleScene(t);
  scene.manager.getSourceStats = async () => { throw new Error("the torrent worker channel closed"); };
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(null, "subtitle-source-measurement-unavailable"));
});

for (const [what, trackIndex, isRefused] of [["turns out to be of pictures", 3, true], ["is not in the table", 4, true], ["is a text", 1, false]]) {
  test(`a track chosen before the track table is read is named as not ready, and once the table says it ${what} it ${isRefused ? "is named as ready and holds nothing" : "is still waited for"} (AC 3.2)`, async t => {
    const scene = waitingViewerScene(t, { fixedClock: true, speed: 100 });
    const { manager, viewer } = scene;
    let table = null;
    const works = [];
    const preparation = new SourcePreparation({ viewers: manager.viewers, candidatesFor: async () => [0], withdraw: () => {},
      subtitleTracksFor: () => table,
      inspect: async work => {
        works.push(work);
        return { kind: work.role === "subtitle-embedded" || (work.statement === "tracks" && !table) ? "needs-ranges" : "result" };
      } });
    manager.subtitleReadyFor = person => preparation.subtitleReadyFor(person);
    manager.subtitleReadOf = person => preparation.subtitleReadOf(person);
    scene.report({ bufferedAheadSec: 30, bufferedRanges: { media: [{ start: 0, end: 30 }] } });
    manager.viewers.selectsSubtitle("viewer", SOURCE, 0, trackIndex);
    await preparation.refresh();
    const answer = async () => {
      const { ready, subtitles } = (await scene.ask()).playbackReadiness;
      return { ready, subtitles: subtitles && { fileIndex: subtitles.fileIndex, trackIndex: subtitles.trackIndex, ready: subtitles.ready } };
    };
    assert.deepEqual(await answer(), { ready: false, subtitles: { fileIndex: 0, trackIndex, ready: false } });

    table = [{ declaredIndex: 1, isTextBased: () => true }, { declaredIndex: 3, isTextBased: () => false }];
    for (const work of works.filter(({ statement }) => statement === "tracks")) preparation.result(work, { kind: "result" });
    await preparation.refresh();
    assert.deepEqual(await answer(), { ready: isRefused, subtitles: { fileIndex: 0, trackIndex, ready: isRefused } });
    assert.equal(viewer.subtitle.trackIndex, trackIndex);
  });
}

test("a subtitle file beside the video does not hold the start", async t => {
  const scene = await subtitleScene(t, { mediaReady: true });
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 5));
  const { ready, reason, subtitles } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ ready, reason, subtitles }, { ready: true, reason: "trajectory-safe-now", subtitles: null });
});

test("a kept result with less left than the subtitle needs is served with the subtitle's finish as its delay", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  const wait = (await scene.ask()).playbackReadiness.delaySeconds;
  scene.advance(Math.round((wait - 4) * 1_000));
  scene.comesIn(5.5);
  const { ready, delaySeconds, reason, stored, subtitles } = (await scene.ask()).playbackReadiness;
  assert.equal(scene.forecasts.length, 1, "the forecast is not called");
  assert.ok(stored, "the answer is served from the kept result");
  assert.deepEqual({ ready, delaySeconds, reason, subtitles },
    { ready: false, delaySeconds: 6, reason: "subtitles-pending", subtitles: pending(6) });
});

test("a read that goes on to its next step does not end the kept result: the answer states the new step", async t => {
  const scene = await subtitleScene(t, { at: "packets" });
  scene.comesIn(3);
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(null, "subtitle-packets-pending"));
  await scene.readEnds("subtitle-cues");
  const { stored, subtitles } = (await scene.ask()).playbackReadiness;
  assert.ok(stored, "the chosen track is the same: the result is still true");
  assert.equal(scene.forecasts.length, 1);
  assert.deepEqual(subtitles, pending(3.5));
});

test("an answer without a forecast says the arrival of the subtitle's bytes was not read", async t => {
  const scene = await subtitleScene(t, { held: true });
  scene.comesIn(3);
  const first = scene.ask();
  await scene.settle();
  const told = (await scene.outcome(scene.ask())).value.playbackReadiness;
  assert.deepEqual([told.reason, told.delaySeconds, told.subtitles],
    ["forecast-running", null, pending(null, "subtitle-arrival-not-read")]);
  scene.gate.release();
  await first;
  await scene.pageReports({ playing: false, waiting: false });
  const paused = (await scene.ask()).playbackReadiness;
  assert.deepEqual([paused.reason, paused.delaySeconds, paused.subtitles],
    ["viewer-not-waiting", null, pending(null, "subtitle-arrival-not-read")]);
});

// ---------------------------------------------------------------------------------------------------------------
// One choice at one position
// ---------------------------------------------------------------------------------------------------------------

test("another chosen track is stated by its own read, with nothing of the track before it", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(3.5));
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 2));
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(null, "subtitle-read-not-started", 2));
  await scene.preparation.refresh();
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(null, "subtitle-cue-service-unmeasured", 2),
    "the measured read of track 1 does not price track 2");
});

test("subtitles turned off no longer hold ready media", async t => {
  const scene = await subtitleScene(t, { mediaReady: true });
  scene.comesIn(3);
  const held = (await scene.ask()).playbackReadiness;
  assert.deepEqual([held.ready, held.subtitles], [false, pending(3.5)]);
  assert.ok(scene.manager.viewers.clearsSubtitle("viewer", SOURCE));
  const { ready, reason, subtitles } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ ready, reason, subtitles }, { ready: true, reason: "trajectory-safe-now", subtitles: null });
});

test("after a seek the packets are those of the new position, priced by the earlier measurement", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(3.5));
  scene.viewer.moveTo(20);
  await scene.preparation.refresh();
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(3.25), "two packets at 8 per second after 3 s");
});

test("a source forgotten and opened again has no measured read", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(3.5));
  scene.preparation.forget(SOURCE);
  scene.film.subtitles.forget(SOURCE);
  await scene.preparation.refresh();
  assert.deepEqual((await scene.ask()).playbackReadiness.subtitles, pending(null, "subtitle-cue-service-unmeasured"));
});

// ---------------------------------------------------------------------------------------------------------------
// The moment the delay counts from
// ---------------------------------------------------------------------------------------------------------------

/** One request through the route whose source statistics take 300 ms. */
async function slowStatistics(scene) {
  scene.gate.held = true;
  const routed = scene.route();
  await scene.settle();
  scene.advance(300);
  scene.gate.release();
  const { body } = await routed;
  return { transport: body.snapshotTransport, readiness: body.playbackReadiness };
}

test("a fresh answer states the start of its calculation, before the statistics were read, as the moment of its delay", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  const { transport, readiness } = await slowStatistics(scene);
  assert.equal(typeof transport.delayStatedAtProxyMs, "number");
  assert.ok(transport.snapshotAtProxyMs - transport.delayStatedAtProxyMs >= 300,
    `stated at ${transport.delayStatedAtProxyMs}, snapshot at ${transport.snapshotAtProxyMs}`);
  assert.ok(transport.delayStatedAtProxyMs >= transport.requestReceivedAtProxyMs);
  assert.deepEqual(readiness.subtitles, pending(3.5), "the arrival counts from that moment too");
});

test("a kept answer states the moment it was served as the moment of its delay", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  await scene.ask();
  const { transport, readiness } = await slowStatistics(scene);
  assert.ok(readiness.stored, "the answer is served from the kept result");
  assert.equal(transport.snapshotAtProxyMs, null);
  assert.equal(typeof transport.delayStatedAtProxyMs, "number");
  assert.ok(transport.delayStatedAtProxyMs >= transport.requestReceivedAtProxyMs + 300, "after the statistics");
  assert.ok(transport.delayStatedAtProxyMs <= transport.responsePreparedAtProxyMs);
  assert.deepEqual(readiness.subtitles, pending(3.2), "the arrival counts from that moment too: 0.3 s of it have passed");
});

test("a fresh answer states the start its later cues give, from the start of its calculation", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(60);
  const asked = Date.now();
  const { readiness } = await slowStatistics(scene);
  assert.equal(readiness.stored, undefined, "the answer is fresh");
  assert.equal(readiness.delaySeconds, 60.5);
  assert.equal(readiness.predictedStartAt, asked + 60_500);
});

test("a kept answer states the start its later cues give, from the moment it was served", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  await scene.ask();
  scene.comesIn(60);
  const { readiness } = await slowStatistics(scene);
  assert.ok(readiness.stored, "the answer is served from the kept result");
  assert.equal(readiness.delaySeconds, 60.2);
  assert.equal(readiness.predictedStartAt, Date.now() + 60_200);
});

test("a kept answer whose cues are not later states the media's own start", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  const { predictedStartAt } = (await scene.ask()).playbackReadiness;
  assert.ok(predictedStartAt > Date.now());
  scene.advance(1_000);
  const kept = (await scene.ask()).playbackReadiness;
  assert.ok(kept.stored, "the answer is served from the kept result");
  assert.equal(kept.predictedStartAt, predictedStartAt);
});

test("an answer without a forecast states no moment of a delay", async t => {
  const scene = waitingViewerScene(t, { held: true });
  const first = scene.ask();
  await scene.settle();
  const running = (await scene.outcome(scene.route())).value.body;
  assert.equal(running.playbackReadiness.reason, "forecast-running");
  assert.equal(running.snapshotTransport.delayStatedAtProxyMs, null);
  scene.gate.release();
  await first;
  await scene.pageReports({ playing: true, waiting: false });
  const { body } = await scene.route();
  assert.equal(body.playbackReadiness.reason, "viewer-not-waiting");
  assert.equal(body.snapshotTransport.delayStatedAtProxyMs, null);
});

// ---------------------------------------------------------------------------------------------------------------
// What is logged of the wait
// ---------------------------------------------------------------------------------------------------------------

test("an unchanged wait for a subtitle is said once, a new step again, and its end with the time it took", async t => {
  const scene = await subtitleScene(t, { at: "packets" });
  scene.comesIn(3);
  const said = () => scene.linesMatching(/^subtitle prerequisite /);
  const prefix = `subtitle prerequisite ${scene.session.id} consumer=viewer track=0:1: `;
  for (let request = 0; request < 3; request++) { await scene.ask(); scene.advance(500); }
  assert.equal(said().length, 1, "three requests found the same step, fact and measurement");
  assert.equal(said()[0], `${prefix}step=packets packets=? finish=unknown unknown=subtitle-packets-pending`);
  await scene.readEnds("subtitle-cues");
  scene.comesIn(3);
  for (let request = 0; request < 3; request++) { await scene.ask(); scene.advance(500); }
  assert.equal(said().length, 2, "the arrival coming nearer is no change of the wait");
  assert.ok(said()[1].startsWith(`${prefix}step=subtitle-cues packets=4 finish=3.5`), said()[1]);
  assert.match(said()[1], / unknown=none$/);
  await scene.readEnds();
  for (let request = 0; request < 2; request++) await scene.ask();
  assert.equal(said().length, 3, "the end is said once");
  assert.ok(said()[2].startsWith(`subtitle prerequisite ${scene.session.id} consumer=viewer track=0:1`), said()[2]);
  assert.match(said()[2], /met after 3000ms, first stated finish 3\.5/, "the first finish known, not the latest one");
});

test("the end of a wait names the finish that was stated first", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  await scene.ask();
  scene.advance(4_000);
  await scene.readEnds();
  await scene.ask();
  assert.match(scene.linesMatching(/^subtitle prerequisite /).at(-1) ?? "no line of the wait", /met after 4000ms, first stated finish 3\.5/);
});

/** The lines said of the scene's waits for a subtitle, without what they all begin with. */
const waitsSaid = scene => scene.linesMatching(/^subtitle prerequisite /)
  .map(line => line.replace(`subtitle prerequisite ${scene.session.id} consumer=viewer track=`, ""));

test("the held line says the media's own delay beside its piece, not that of later cues", async t => {
  // The piece that holds the start is ready after its 10 pieces of 1 MiB at 50 MB/s and 8 s of film at the encoder's speed: 2 s.
  const scene = await subtitleScene(t, { speed: 8 / (2 - 10 * (1 << 20) / 50_000_000) });
  scene.comesIn(4.5);
  const { delaySeconds, reason } = (await scene.ask()).playbackReadiness;
  assert.deepEqual({ delaySeconds, reason }, { delaySeconds: 5, reason: "subtitles-pending" });
  const held = scene.linesMatching(/^playback held /);
  assert.equal(held.length, 1);
  assert.match(held[0], /: delay 2\.00s by the production of \S+ #1 in 2\.00s /);
});

test("a wait whose finish was never known ends with an unknown first finish", async t => {
  const scene = await subtitleScene(t, { at: "packets" });
  await scene.ask();
  await scene.readEnds();
  await scene.ask();
  assert.match(waitsSaid(scene).at(-1), /^0:1: met after 0ms, first stated finish unknown$/);
});

test("another unknown fact and another measurement are said at the same step", async t => {
  const scene = await subtitleScene(t);
  await scene.ask();
  scene.comesIn(3);
  await scene.ask();
  await scene.film.readCues(1, { from: 20, to: 28, msPerPacket: 250 });
  scene.comesIn(3);
  await scene.ask();
  const said = waitsSaid(scene);
  assert.equal(said.length, 3);
  assert.equal(said[0], "0:1: step=subtitle-cues packets=4 finish=unknown unknown=subtitle-source-arrival-unknown");
  assert.match(said[1], /^0:1: step=subtitle-cues packets=4 finish=3\.50* unknown=none$/);
  assert.match(said[2], /^0:1: step=subtitle-cues packets=4 finish=4\.?0* unknown=none$/, "4 packets at 4 per second");
});

test("another step is said although the unknown fact is the same", async t => {
  const scene = await subtitleScene(t, { at: "packets" });
  await scene.ask();
  scene.manager.subtitleReadOf = person => ({ ...scene.preparation.subtitleReadOf(person), packets: null });
  await scene.readEnds("subtitle-cues");
  await scene.ask();
  assert.deepEqual(waitsSaid(scene), ["packets", "subtitle-cues"]
    .map(step => `0:1: step=${step} packets=? finish=unknown unknown=subtitle-packets-pending`));
});

test("the packets said are those not decoded yet", async t => {
  const scene = await subtitleScene(t);
  await scene.film.readCues(1, { from: 0, to: 4, msPerPacket: 125 });
  await scene.ask();
  assert.match(waitsSaid(scene)[0], /^0:1: step=subtitle-cues packets=2 /);
});

test("another chosen track is another wait: it is said by itself, and the wait before it ends unsaid", async t => {
  const scene = await subtitleScene(t, { measured: false });
  scene.comesIn(3);
  await scene.ask();
  scene.advance(1_000);
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 2));
  await scene.preparation.refresh();
  scene.comesIn(3);
  await scene.ask();
  scene.advance(2_000);
  await scene.readEnds();
  await scene.ask();
  assert.deepEqual(waitsSaid(scene), ["0:1: step=subtitle-cues packets=4 finish=unknown unknown=subtitle-cue-service-unmeasured",
    "0:2: step=subtitle-cues packets=1 finish=unknown unknown=subtitle-cue-service-unmeasured",
    "0:2: met after 2000ms, first stated finish unknown"]);
});

test("a choice the preparation has not come to is said as not started, and one found read has no wait to end", async t => {
  const scene = await subtitleScene(t);
  await scene.ask();
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 2));
  await scene.ask();
  assert.equal(waitsSaid(scene)[1], "0:2: step=not-started packets=? finish=unknown unknown=subtitle-read-not-started");
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 1));
  await scene.readEnds();
  await scene.ask();
  assert.equal(waitsSaid(scene).length, 2, "no request found track 1 waiting since it was chosen again");
});

test("a pending choice of which no read is stated is said as not started", async t => {
  const scene = await subtitleScene(t);
  scene.manager.subtitleReadOf = () => null;
  await scene.ask();
  assert.deepEqual(waitsSaid(scene), ["0:1: step=not-started packets=? finish=unknown unknown=subtitle-read-not-started"]);
});

test("a seek starts another wait for the same track", async t => {
  const scene = await subtitleScene(t, { measured: false });
  scene.comesIn(3);
  await scene.ask();
  scene.advance(1_000);
  withSeek(scene.viewer, SEEK_B);
  scene.report({ seekId: SEEK_B });
  await scene.preparation.refresh();
  scene.comesIn(3);
  await scene.ask();
  scene.advance(2_000);
  await scene.readEnds();
  await scene.ask();
  const said = waitsSaid(scene);
  assert.equal(said.length, 3, said.join("\n"));
  assert.match(said[1], /^0:1: step=subtitle-cues /);
  assert.match(said[2], /^0:1: met after 2000ms, /);
});

test("a subtitle turned off and chosen again is another wait", async t => {
  const scene = await subtitleScene(t);
  scene.comesIn(3);
  await scene.ask();
  assert.ok(scene.manager.viewers.clearsSubtitle("viewer", SOURCE));
  await scene.ask();
  scene.advance(1_000);
  assert.ok(scene.manager.viewers.selectsSubtitle("viewer", SOURCE, 0, 1));
  await scene.preparation.refresh();
  scene.comesIn(3);
  await scene.ask();
  const said = waitsSaid(scene);
  assert.equal(said.length, 2, said.join("\n"));
  assert.match(said[1], /^0:1: step=subtitle-cues /);
});

test("a viewer who left the waiting phase has no wait that ends", async t => {
  const scene = await subtitleScene(t);
  await scene.ask();
  await scene.pageReports({ playing: true, waiting: false });
  await scene.pageReports({ playing: false, waiting: true });
  await scene.readEnds();
  await scene.ask();
  assert.equal(waitsSaid(scene).length, 1, "only the wait itself was said");
});

test("an answer without a forecast says nothing of the wait", async t => {
  const scene = await subtitleScene(t, { held: true });
  scene.comesIn(3);
  const first = scene.ask();
  await scene.settle();
  assert.equal((await scene.outcome(scene.ask())).value.playbackReadiness.reason, "forecast-running");
  assert.deepEqual(waitsSaid(scene), []);
  scene.gate.release();
  await first;
  assert.equal(waitsSaid(scene).length, 1);
  await scene.pageReports({ playing: true, waiting: false });
  assert.equal((await scene.ask()).playbackReadiness.reason, "viewer-not-waiting");
  assert.equal(waitsSaid(scene).length, 1);
});

for (const [what, comes, finish, name] of [["its finish", true, 3.5, null],
  ["its unknown fact", false, null, "subtitle-source-arrival-unknown"]]) {
  test(`the wait event of a chosen subtitle carries ${what}`, async t => {
    const events = [];
    const scene = await subtitleScene(t, { observeWait: (_sourceKey, _kind, event) => { if (event?.process === "C3") events.push(event); } });
    if (comes) scene.comesIn(3);
    await scene.ask();
    const { trackIndex, ready, finishSeconds, unknown } = events.at(-1) ?? {};
    assert.deepEqual({ trackIndex, ready, finishSeconds, unknown }, { trackIndex: 1, ready: false, finishSeconds: finish, unknown: name });
  });
}

function subtitleTrace() {
  const records = [];
  const stream = createActualTrace({ producer: "proxy", incarnation: "test-subtitle-proxy", emit: row => records.push(row) });
  return {
    observation: {
      openingTrace: { stream, now: () => performance.now() },
      openingContext: { page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1, request: "captions" },
      seekId: null
    },
    get rows() { return records.filter(({ event }) => event === "subtitle-observation"); },
    get readiness() { return records.filter(({ event }) => event === "readiness-observation"); },
    get predictions() { return records.filter(({ event }) => event.startsWith("prediction-")); }
  };
}

async function observedSubtitleRead(t) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { trackCues, handed } = await trackCuesOf();
  const film = filmWithSubtitles({ tracks: TRACKS, trackCues, advance: ms => { now += ms; } });
  return { film, handed, trackCues, trace: subtitleTrace() };
}

test("a required subtitle read records its packet list, measured service and published cue count", { timeout: 5000 }, async t => {
  const { film, handed, trace } = await observedSubtitleRead(t);
  const read = await film.readCues(1, { ...MEASURED, observation: trace.observation });
  assert.equal(read.value?.cues.length, 2);
  assert.equal(handed.length, 1);
  assert.deepEqual(trace.rows.map(({ phase, track }) => [phase, track]), [["list", 1], ["read", 1], ["published", 1]]);
  const [list, service, publication] = trace.rows;
  assert.ok(list.selection);
  assert.equal(service.selection, list.selection);
  assert.equal(publication.selection, list.selection);
  assert.equal(list.packets, 2);
  assert.deepEqual(list.ranges, film.packetsOf(1, MEASURED.from, MEASURED.to).ranges
    .map(([first, last]) => [first, last + 1]));
  assert.equal(service.packets, 2);
  assert.equal(service.serviceEnd - service.serviceStart, 2 * MEASURED.msPerPacket);
  assert.equal(publication.cues, handed[0].lines.length);
  assert.doesNotMatch(JSON.stringify(trace.rows), /torrent:abc|cueText/);
});

test("unavailable subtitle bytes keep their requested range without a completed read or publication", { timeout: 5000 }, async t => {
  const { film, handed, trace } = await observedSubtitleRead(t);
  const missingFrom = 93_000_000;
  const reply = await film.readCues(1, { ...MEASURED, missingFrom, observation: trace.observation });
  assert.equal(reply.kind, "needs-ranges");
  assert.deepEqual(handed, []);
  assert.deepEqual(trace.rows.map(({ phase }) => phase), ["list", "missing"]);
  assert.deepEqual(trace.rows[1].ranges, [[missingFrom, missingFrom + 100]]);
});

test("a subtitle read that becomes obsolete while bytes are unavailable records both facts", { timeout: 5000 }, async t => {
  const { film, handed, trace } = await observedSubtitleRead(t);
  const missingFrom = 93_000_000;
  let current = true;
  const reply = await film.readCues(1, { ...MEASURED, missingFrom,
    observation: { ...trace.observation, isCurrent: () => current },
    beforePacket: () => { current = false; } });

  assert.deepEqual(handed, []);
  assert.equal(reply.kind, "needs-ranges");
  const [list, ...outcomes] = trace.rows;
  assert.equal(list?.phase, "list");
  assert.ok(list.selection);
  assert.deepEqual(outcomes.map(({ phase }) => phase).sort(), ["missing", "stale"]);
  const missing = outcomes.find(({ phase }) => phase === "missing");
  assert.deepEqual(missing.ranges, [[missingFrom, missingFrom + 100]]);
  for (const { selection, request, track } of outcomes) {
    assert.deepEqual({ selection, request, track }, { selection: list.selection, request: "captions", track: 1 });
  }
});

test("adjacent subtitle packets retain distinct identities across overlapping reads", { timeout: 5000 }, async t => {
  const { film, trace } = await observedSubtitleRead(t);
  await film.readCues(1, { ...MEASURED, observation: trace.observation });
  await film.readCues(1, { ...MEASURED, from: 32, observation: trace.observation });
  const [both, second] = trace.rows.filter(({ phase }) => phase === "list");
  assert.equal(both?.ranges.length, 1, "adjacent byte ranges coalesce");
  assert.equal(both.packets, 2);
  assert.equal(both.packetIds?.length, 2);
  assert.ok(both.packetIds.every(Number.isSafeInteger));
  assert.notEqual(both.packetIds[0], both.packetIds[1]);
  assert.equal(second?.packets, 1);
  assert.deepEqual(second.packetIds, [both.packetIds[1]]);
});

test("a repeated read does not publish cues already accepted at a cue revision", { timeout: 5000 }, async t => {
  const { film, handed, trace } = await observedSubtitleRead(t);
  await film.readCues(1, { ...MEASURED, observation: trace.observation });
  await film.readCues(1, { ...MEASURED, observation: trace.observation });
  assert.equal(handed.length, 1, "the owner delivered only the first change");
  const publications = trace.rows.filter(({ phase }) => phase === "published" || phase === "unchanged");
  assert.deepEqual(publications.map(({ phase }) => phase), ["published", "unchanged"]);
  assert.equal(publications[0].cues, handed[0].lines.length);
  assert.ok(publications[0].cueRevision);
  assert.ok(!publications[1].cues, "the duplicate read did not publish more cues");
});

test("cue publication declined by the owner is recorded as rejected", { timeout: 5000 }, async t => {
  const { film, handed, trackCues, trace } = await observedSubtitleRead(t);
  await film.readCues(1, { ...MEASURED, observation: trace.observation,
    beforePacket: () => { trackCues.forget(SOURCE); } });

  assert.deepEqual(handed, [], "the owner forgot the file lifetime before publication");
  const publication = trace.rows.filter(({ phase }) => phase === "published" || phase === "rejected");
  assert.deepEqual(publication.map(({ phase }) => phase), ["rejected"]);
  assert.ok(!publication[0].cues, "rejected cues were not published");
});

test("the proxy readiness record distinguishes subtitles off, unknown, pending and ready", { timeout: 5000 }, async t => {
  const scene = await subtitleScene(t, { mediaReady: true, at: "packets" });
  scene.comesIn(3);
  const trace = subtitleTrace();
  const ask = id => scene.ask("viewer", { ...trace.observation, seekId: SEEK_A,
    openingContext: { ...trace.observation.openingContext, request: id } });
  const unknown = await ask("index-pending");
  await scene.readEnds("subtitle-cues");
  const pending = await ask("cue-pending");
  await scene.readEnds();
  const ready = await ask("cues-ready");
  assert.ok(scene.manager.viewers.clearsSubtitle("viewer", SOURCE));
  const off = await ask("captions-off");

  assert.deepEqual([unknown, pending, ready, off].map(({ playbackReadiness: verdict }) =>
    [verdict.ready, verdict.subtitles?.ready, verdict.subtitles?.unknown]), [
    [false, false, "subtitle-packets-pending"], [false, false, null], [true, true, undefined], [true, undefined, undefined]
  ]);
  assert.deepEqual(trace.readiness.map(({ request, ready, subtitle }) =>
    [request, ready, subtitle?.state, subtitle?.track]), [
    ["index-pending", false, "unknown", 1], ["cue-pending", false, "pending", 1],
    ["cues-ready", true, "ready", 1], ["captions-off", true, "off", undefined]
  ]);
});

test("readiness and subtitles survive an observation that cannot prove it is current", { timeout: 5000 }, async t => {
  const scene = await subtitleScene(t, { mediaReady: true, at: "packets" });
  scene.comesIn(3);
  const trace = subtitleTrace();
  const ask = (request, fields) => scene.ask("viewer", { ...trace.observation, ...fields, seekId: SEEK_A,
    openingContext: { ...trace.observation.openingContext, request } });

  const unknown = await ask("missing-currency", {});
  await scene.readEnds("subtitle-cues");
  const waiting = await ask("malformed-currency", { isCurrent: true });

  assert.deepEqual([unknown, waiting].map(({ playbackReadiness: verdict }) =>
    [verdict.ready, verdict.reason, verdict.delaySeconds, verdict.subtitles?.ready, verdict.subtitles?.unknown]), [
    [false, "subtitles-pending", null, false, "subtitle-packets-pending"],
    [false, "subtitles-pending", 3.5, false, null]
  ]);
  assert.deepEqual(trace.readiness.map(({ request, ready, subtitle }) => [request, ready, subtitle?.state, subtitle?.track]),
    [["missing-currency", false, "unknown", 1], ["malformed-currency", false, "pending", 1]]);
  assert.deepEqual(trace.predictions, [], "no current request custody means no prediction capture");
});

test("an obsolete subtitle selection remains distinct from cues supplied by the shared read", { timeout: 5000 }, async t => {
  const { film, handed, trace } = await observedSubtitleRead(t);
  let current = true;
  const reply = await film.readCues(1, { ...MEASURED,
    observation: { ...trace.observation, isCurrent: () => current },
    beforePacket: () => { current = false; } });

  assert.equal(reply.reason, "request-obsolete");
  assert.deepEqual(handed.map(({ trackIndex, lines }) => [trackIndex, lines.length]), [[1, 2]]);
  const published = trace.rows.find(({ phase }) => phase === "published");
  const stale = trace.rows.find(({ phase }) => phase === "stale");
  assert.ok(stale, "the obsolete selection has its own observation");
  assert.ok(published, "the shared read still publishes cues");
  assert.ok(stale.selection);
  assert.equal(stale.selection, published.selection);
  assert.equal(stale.track, 1);
  assert.equal(stale.request, "captions");
  assert.equal(published.cues, handed[0].lines.length);
});

async function tracedPreparation(t, { missingRanges, onIndex } = {}) {
  const { film, handed, trace } = await observedSubtitleRead(t);
  const viewers = new Viewers();
  const viewer = withSeek(viewers.selectsFile("viewer", SOURCE, 0), SEEK_A);
  const reads = new PreparationReads({
    paramsFor: async ({ fileIndex }) => ({ sourceKey: SOURCE, fileIndex, fileSize: 100_000_000, onReadStart: () => ({}),
      readRange: async (first, last) => Buffer.alloc(last - first + 1, "a") }),
    containers: {
      containerFor: async () => film.container,
      inspect: async (params, statement) => {
        if (statement === "source-navigation") return { kind: "result", value: false };
        if (statement === "media-info") return { kind: "result", value: { startTimeSeconds: 0 } };
        if (statement === "packets" && params.packetInterval?.trackIds) {
          if (onIndex) return onIndex(viewer);
          if (missingRanges) return { kind: "needs-ranges", ranges: missingRanges };
          const value = await film.container.readPacketIndex();
          await params.onReadResult("packets", { kind: "result", value }, {});
        }
        return { kind: "result" };
      }
    },
    subtitles: film.subtitles,
    fileLengthOf: () => 100_000_000,
    viewersOf: sourceKey => viewers.forSource(sourceKey),
    segmentSeconds: 4,
    preparationInterval: (_role, from, seconds) => ({ from, to: from + seconds }),
    segmentInputs: () => ({ forInterval: () => ({ kind: "result", ranges: [] }) }),
    nativeMaps: { original: async () => [], packets: async () => [] },
    maps: { metadata: async () => {}, native: async () => {} },
    record: () => true,
    planEncodersSoon: () => {},
    subtitleObservation: ({ ownerId, trackIndex }) => ownerId === viewer.id && trackIndex === 1
      ? { ...trace.observation, seekId: viewer.seek.id,
        openingContext: { ...trace.observation.openingContext, request: viewer.seek.id === SEEK_A ? "captions" : "replacement" },
        isDemandCurrent: (() => { const seekId = viewer.seek.id; return () => viewer.seek.id === seekId; })() } : null
  });
  const failures = [];
  const preparation = new SourcePreparation({
    viewers,
    candidatesFor: async () => [0],
    segmentSeconds: 4,
    pieceEndFor: () => null,
    inspect: work => reads.inspect(work, preparation),
    withdraw: () => {},
    failed: error => failures.push(error)
  });
  assert.ok(viewers.selectsSubtitle("viewer", SOURCE, 0, 1));
  await preparation.refresh();
  assert.deepEqual(failures, []);
  return { handed, preparation, trace, viewer };
}

test("preparation passes the accepted subtitle selection to the scheduled cue read", { timeout: 5000 }, async t => {
  const { handed, preparation, trace, viewer } = await tracedPreparation(t);
  assert.ok(preparation.subtitleReadyFor(viewer));
  assert.ok(handed.some(({ trackIndex, lines }) => trackIndex === 1 && lines.length === 2));
  assert.deepEqual(trace.rows.map(({ phase, request, seekId, track }) => [phase, request, seekId, track]),
    [["list", "captions", SEEK_A, 1], ["read", "captions", SEEK_A, 1], ["published", "captions", SEEK_A, 1]]);
});

test("scheduled subtitle preparation records unavailable index bytes before any cue read", { timeout: 5000 }, async t => {
  const indexRange = [0, 99];
  const { handed, preparation, trace, viewer } = await tracedPreparation(t, { missingRanges: [indexRange] });
  assert.equal(preparation.subtitleReadyFor(viewer), false);
  assert.deepEqual(handed, []);
  assert.deepEqual(trace.rows.map(({ phase, request, seekId, track }) => [phase, request, seekId, track]),
    [["index-pending", "captions", SEEK_A, 1]]);
  assert.deepEqual(trace.rows[0].ranges, [[indexRange[0], indexRange[1] + 1]]);
  assert.equal(trace.rows[0].serviceStart, undefined);
});


test("late subtitle index ranges and retirement stay with the original seek", { timeout: 5000 }, async t => {
  let entered;
  const readStarted = new Promise(resolve => { entered = resolve; });
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  let first = true;
  const refresh = tracedPreparation(t, { onIndex: viewer => {
    if (!first) return { kind: "needs-ranges", ranges: [[100, 199]] };
    first = false;
    entered(viewer);
    return pending;
  } });
  const viewer = await readStarted;
  withSeek(viewer, SEEK_B);
  finish({ kind: "needs-ranges", ranges: [[0, 99]] });
  const { trace } = await refresh;
  const missing = trace.rows.find(row => row.phase === "index-pending" && row.ranges?.[0]?.[0] === 0);
  assert.deepEqual([missing?.request, missing?.seekId, missing?.track], ["captions", SEEK_A, 1]);
  assert.ok(trace.rows.some(row => row.phase === "stale" && row.request === "captions" && row.seekId === SEEK_A));
});
