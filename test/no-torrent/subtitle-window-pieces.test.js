/**
 * @file The windows a chosen embedded subtitle is read in leave no film
 * between them, whatever the length of the pieces its viewer plays
 * (torrent-tv/meta#588, OpenSpec change `subtitle-window-pieces`).
 *
 * The viewers, the preparation, its reads, the table of the pieces and the
 * rule for when a report plans again are the real ones. The containers are
 * fakes that keep the window each read was given; the clock is set by hand. No
 * torrent, no encoder and no file.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { OutputTimes } from "../../services/encode/OutputTimes.js";
import { MAX_SEGMENTS } from "../../services/encode/segment-formats/segment-names.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { PreparationReads } from "../../services/server/PreparationReads.js";
import { movedForThePlan } from "../../services/server/viewer-intents.js";
import * as positions from "../../services/viewer/positions.js";
import { recordViewerReport } from "../../services/viewer/report-intake.js";
import { SourcePreparation, preparationInterval } from "../../services/viewer/SourcePreparation.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { recordingLogger } from "./helpers/logger.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";

const SEGMENT_SECONDS = 4;
/** How often a page reports (`REPORT_INTERVAL_MS` of the server's `public/domain/net-report.js`). */
const REPORT_SECONDS = 1.5;
const PLAYED_SECONDS = 3600;
/** The first report comes at any moment of the interval between two. */
const PHASES = Array.from({ length: 15 }, (_, index) => index / 10);
const TRACK = { type: "subtitle", trackNumber: 5, declaredIndex: 1, isTextBased: () => true };

/** The cuts of a re-encoded film. */
const even = (durationSeconds) =>
  computeCutGrid({ useKeyframeGrid: false, durationSeconds, segDur: SEGMENT_SECONDS, maxSegments: MAX_SEGMENTS }).boundaries;

/** The cuts of a copied film of two hours with a keyframe every `apart` seconds. */
const keyframes = (apart) => computeCutGrid({ useKeyframeGrid: true, durationSeconds: 7200, segDur: SEGMENT_SECONDS,
  maxSegments: MAX_SEGMENTS, keyframeTimes: Array.from({ length: Math.ceil(7200 / apart) }, (_, index) => index * apart) }).boundaries;

/**
 * One film whose subtitle track is chosen by every viewer.
 *
 * @param {object} [film]
 * @param {number} [film.startSeconds] - The film's start on the file's own clock.
 * @param {PacketIndex | null} [film.index] - What the packet read finds.
 */
function openFilm({ startSeconds = 0, index = null } = {}) {
  const viewers = new Viewers();
  const outputs = new Map();
  const outputTimes = new OutputTimes({ segmentDurationSec: SEGMENT_SECONDS });
  const packetReads = [], cueReads = [], lines = [];
  const note = (reads, { work, packetInterval }) => {
    if (work.role === "subtitle-embedded") reads.push({ work, viewer: work.ownerId, from: packetInterval.from, to: packetInterval.to });
  };
  const container = { readTracks: async () => [TRACK] };
  const reads = new PreparationReads({
    paramsFor: async work => ({ work }),
    containers: {
      containerFor: async () => container,
      inspect: async (params, statement) => {
        if (statement === "source-navigation") return { kind: "result", value: false };
        if (statement === "media-info") return { kind: "result", value: { startTimeSeconds: startSeconds, durationSeconds: 7200 } };
        if (statement === "packets") {
          note(packetReads, params);
          if (index) await params.onReadResult("packets", { kind: "result", value: index }, {});
        }
        return { kind: "result" };
      }
    },
    subtitles: { inspectFile: async () => ({ kind: "result" }), inspectPackets: async params => { note(cueReads, params); return { kind: "result" }; } },
    fileLengthOf: () => 0,
    viewersOf: sourceKey => viewers.forSource(sourceKey),
    segmentSeconds: SEGMENT_SECONDS,
    preparationInterval,
    segmentInputs: () => ({ forInterval: () => ({ kind: "result", ranges: [] }) }),
    nativeMaps: { packets: async () => [], original: async () => [] },
    maps: { metadata: async () => {}, native: async () => {} },
    record: () => true,
    planEncodersSoon: () => {},
    logger: recordingLogger(line => lines.push(line))
  });
  let failure = null;
  const preparation = new SourcePreparation({
    viewers,
    candidatesFor: async () => [0],
    segmentSeconds: SEGMENT_SECONDS,
    pieceEndFor: (viewer, fileIndex, seconds) => positions.pieceEndFor({ viewer, outputs, sourceKey: "source", fileIndex, seconds,
      pieceEndAt: (output, at) => outputTimes.pieceEndAt(output, at) }),
    inspect: work => reads.inspect(work, preparation),
    withdraw: () => {},
    failed: error => { failure = error; }
  });
  return {
    packetReads, cueReads, lines, preparation, viewers,
    /** A viewer who opened the film and chose its subtitle, with no output yet. */
    opens(name, seconds = 0) {
      const viewer = viewers.selectsFile(name, "source", 0, Date.now(), { positionSeconds: seconds });
      viewers.selectsSubtitle(name, "source", 0, TRACK.declaredIndex);
      return viewer;
    },
    /** The viewer's output appears, cut at `boundaries`. */
    outputAppears(name, boundaries, fileIndex = 0) {
      const output = { id: `output-${outputs.size}`, file: { sourceKey: "source", fileIndex }, timeline: new Timeline({ boundaries, cutGrid: "uniform" }) };
      outputs.set(output.id, output);
      viewers.of(output, name);
      return output;
    },
    /** What the page's report does: it is recorded, and the film is prepared again when it moved the viewer for the plan. */
    async reports(viewer, output, seconds, bufferedAheadSec = 0) {
      const was = { seconds: viewer.position?.seconds ?? null, playing: viewer.playing, waiting: viewer.waiting };
      recordViewerReport({ outputs, viewers, sessionId: output.id, consumerId: viewer.id,
        report: { seekId: SEEK_A, positionSeconds: seconds, playing: true, waiting: false, bufferedAheadSec } });
      if (movedForThePlan(was, viewer, output, (one, at) => outputTimes.segmentIndexForTime(one, at))) await this.prepares();
    },
    async prepares() {
      await preparation.refresh();
      if (failure) throw failure;
    }
  };
}

const boundsOf = reads => reads.map(({ from, to }) => ({ from, to }));

/** Plays `PLAYED_SECONDS` of a film cut at `boundaries`; answers its windows and the last second reported. */
async function plays(t, boundaries, phase) {
  const film = openFilm();
  const viewer = film.opens("viewer");
  const output = film.outputAppears("viewer", boundaries);
  await film.prepares();
  let last = 0;
  for (let count = 0; phase + count * REPORT_SECONDS <= PLAYED_SECONDS; count++) {
    last = phase + count * REPORT_SECONDS;
    t.mock.timers.tick(REPORT_SECONDS * 1000);
    await film.reports(viewer, output, last);
  }
  assert.deepEqual(boundsOf(film.cueReads), boundsOf(film.packetReads), "the lines are read in the windows their packets are");
  return { windows: boundsOf(film.packetReads), last };
}

/** Seconds of film between the start and `last` that no window holds. */
function missedSeconds(windows, last) {
  let covered = 0, missed = 0;
  for (const { from, to } of windows) {
    missed += Math.max(0, from - covered);
    covered = Math.max(covered, to);
  }
  return missed + Math.max(0, last - covered);
}

for (const durationSeconds of [10_800, 400_000]) {
  test(`windows of a film of ${durationSeconds} s, cut at 4 s, are two segments from the viewer`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    for (const phase of PHASES) {
      const { windows } = await plays(t, even(durationSeconds), phase);
      assert.ok(windows.at(-1).from > PLAYED_SECONDS - 2 * SEGMENT_SECONDS, "the film was read to where it was played");
      assert.deepEqual(windows, windows.map(({ from }) => ({ from, to: from + 8 })), `the first report at ${phase} s`);
    }
  });
}

for (const [pieces, boundaries] of [
  ["pieces of 8 s, a film of 7 days", even(604_800)],
  ["pieces of 44 s, a film of 4 294 967.295 s", even(4_294_967.295)],
  ["keyframes 3.76 s apart", keyframes(3.76)],
  ["keyframes 3.9 s apart", keyframes(3.9)],
  ["keyframes 6 s apart", keyframes(6)],
  ["keyframes 7.6 s apart", keyframes(7.6)],
  ["keyframes 10 s apart", keyframes(10)],
  ["keyframes 12 s apart", keyframes(12)]
]) {
  test(`no second played is missed: ${pieces}`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    for (const phase of PHASES) {
      const { windows, last } = await plays(t, boundaries, phase);
      assert.equal(missedSeconds(windows, last), 0, `seconds missed with the first report at ${phase} s`);
    }
  });
}

/** Cuts every ten seconds of a film of two hours. */
const TENS = keyframes(10);

test("an output that appears lengthens the window of a viewer who has not moved", async () => {
  const film = openFilm();
  const viewer = film.opens("viewer");
  await film.prepares();
  assert.deepEqual(boundsOf(film.cueReads), [{ from: 0, to: 8 }]);
  assert.equal(film.preparation.subtitleReadyFor(viewer), true, "read before the output");
  film.outputAppears("viewer", TENS);
  assert.equal(film.preparation.subtitleReadyFor(viewer), false, "the piece reaches past what was read");
  await film.prepares();
  assert.deepEqual(boundsOf(film.packetReads), [{ from: 0, to: 8 }, { from: 0, to: 14 }]);
  assert.deepEqual(boundsOf(film.cueReads), [{ from: 0, to: 8 }, { from: 0, to: 14 }]);
  assert.equal(film.preparation.subtitleReadyFor(viewer), true, "read to a segment past the piece");
});

test("a read whose window the viewer's piece has outgrown is not accepted", async () => {
  const film = openFilm();
  film.opens("viewer");
  await film.prepares();
  const works = [film.packetReads[0].work, film.cueReads[0].work];
  assert.deepEqual(works.map(work => film.preparation.accepts(work)), [true, true], "before the output");
  film.outputAppears("viewer", TENS);
  assert.deepEqual(works.map(work => film.preparation.accepts(work)), [false, false], "with the output");
});

for (const [output, seconds, boundaries, fileIndex] of [
  ["with pieces of 4 s", 0, even(10_800), 0],
  ["whose piece has exactly a segment left", 6, TENS, 0],
  ["of a film of no known length", 0, [], 0],
  ["of another file", 0, TENS, 1]
]) {
  test(`an output ${output} asks for nothing again`, async () => {
    const film = openFilm();
    const viewer = film.opens("viewer", seconds);
    await film.prepares();
    film.outputAppears("viewer", boundaries, fileIndex);
    assert.equal(film.preparation.subtitleReadyFor(viewer), true);
    await film.prepares();
    assert.deepEqual(boundsOf(film.packetReads), [{ from: seconds, to: seconds + 8 }]);
    assert.deepEqual(boundsOf(film.cueReads), [{ from: seconds, to: seconds + 8 }]);
  });
}

test("a pass between two reports asks for nothing again while the picture plays on", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const film = openFilm();
  const viewer = film.opens("viewer", 5);
  const output = film.outputAppears("viewer", TENS);
  await film.reports(viewer, output, 5, 30);
  t.mock.timers.tick(3000);
  assert.equal(viewer.positionSeconds(), 8, "the picture has less than a segment of the piece left");
  await film.prepares();
  assert.deepEqual([film.packetReads.length, film.cueReads.length], [1, 1]);
});

test("a seek reads to a segment past the piece it lands in", async () => {
  const film = openFilm();
  const viewer = film.opens("viewer");
  film.outputAppears("viewer", TENS);
  await film.prepares();
  viewer.moveTo(3003);
  await film.prepares();
  assert.deepEqual(boundsOf(film.cueReads).at(-1), { from: 3003, to: 3014 });
});

test("a seek back inside a long piece reads from where it lands", async () => {
  const film = openFilm();
  const viewer = film.opens("viewer", 5);
  film.outputAppears("viewer", TENS);
  await film.prepares();
  viewer.moveTo(1);
  await film.prepares();
  assert.deepEqual(boundsOf(film.cueReads), [{ from: 5, to: 14 }, { from: 1, to: 14 }]);
});

test("the reads of a viewer who opened another file are accepted no more", async () => {
  const film = openFilm();
  film.opens("viewer");
  film.outputAppears("viewer", TENS);
  await film.prepares();
  const works = [film.packetReads[0].work, film.cueReads[0].work];
  film.viewers.selectsFile("viewer", "source", 1);
  assert.deepEqual(works.map(work => film.preparation.accepts(work)), [false, false]);
});

test("each viewer's window follows their own output", async () => {
  const film = openFilm();
  film.opens("short", 1000);
  film.opens("long");
  film.outputAppears("long", TENS);
  film.outputAppears("short", even(10_800));
  await film.prepares();
  const windows = Object.fromEntries(film.cueReads.map(({ viewer, from, to }) => [viewer, { from, to }]));
  assert.deepEqual(windows, { long: { from: 0, to: 14 }, short: { from: 1000, to: 1008 } });
  assert.equal(film.cueReads.length, 2);
});

test("the file's start is added once", async () => {
  const film = openFilm({ startSeconds: 5 });
  film.opens("viewer");
  film.outputAppears("viewer", TENS);
  await film.prepares();
  assert.deepEqual(boundsOf(film.packetReads), [{ from: 5, to: 19 }]);
  assert.deepEqual(boundsOf(film.cueReads), [{ from: 5, to: 19 }]);
});

test("in the last piece the window passes the end of the film and holds its lines to the end", async () => {
  const index = new PacketIndex();
  index.declareTrack(TRACK.trackNumber, { type: "subtitle" });
  for (const pts of [7180, 7192, 7199.5]) index.append(TRACK.trackNumber, { pts, duration: 0.5, ranges: [[pts * 2, pts * 2]] });
  index.complete(TRACK.trackNumber);
  const film = openFilm({ index });
  film.opens("viewer", 7191);
  film.outputAppears("viewer", TENS);
  await film.prepares();
  assert.deepEqual(boundsOf(film.packetReads), [{ from: 7191, to: 7204 }]);
  const { count, runs } = film.packetReads[0].work.cuePackets;
  assert.equal(count, 2);
  assert.deepEqual(Array.from(runs(), run => run.at(0).pts), [7192, 7199.5]);
});

/** The numbers of a window line, on the film's clock. */
function windowLine(line) {
  const seconds = "(\\d+(?:\\.\\d+)?)";
  const found = new RegExp(`^subtitle window 0:1 viewer=viewer: ${seconds}-${seconds} s, the viewer's piece ends at ${seconds} s$`).exec(line);
  return found ? found.slice(1).map(Number) : line;
}

test("a window the piece made longer is logged once, on the film's clock", async () => {
  const film = openFilm({ startSeconds: 5 });
  const viewer = film.opens("viewer");
  film.outputAppears("viewer", TENS);
  await film.prepares();
  viewer.moveTo(12);
  await film.prepares();
  assert.deepEqual(film.lines.map(windowLine), [[0, 14, 10], [12, 24, 20]]);
});

test("a window of two segments is not logged", async () => {
  const film = openFilm();
  const viewer = film.opens("viewer");
  await film.prepares();
  film.outputAppears("viewer", even(10_800));
  await film.prepares();
  viewer.moveTo(12);
  await film.prepares();
  assert.equal(film.cueReads.length, 2);
  assert.deepEqual(film.lines, []);
});

for (const [played, window] of [[1000, { from: 6, to: 14 }], [2000, { from: 7, to: 15 }]]) {
  test(`a window is not logged when the picture has played ${played} ms on, to where two segments reach as far`, async t => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const film = openFilm();
    const viewer = film.opens("viewer", 5);
    await film.reports(viewer, film.outputAppears("viewer", []), 5, 30);
    t.mock.timers.tick(played);
    film.outputAppears("viewer", TENS);
    await film.prepares();
    assert.deepEqual(boundsOf(film.packetReads).at(-1), window);
    assert.deepEqual(film.lines, []);
  });
}

// The proxy cannot be started here without a torrent client, so its wiring is read from the source text.
test("the proxy hands the preparation the end of the viewer's piece, and its reads the log", () => {
  const server = codeOf(sourceOf("server.js")).replace(/\s+/g, " ");
  const portsOf = name => server.split(`new ${name}({`)[1].split(" });")[0];
  const preparation = portsOf("SourcePreparation");
  assert.ok(preparation.includes(" segmentSeconds: segmentDurationSec,"), "the length of a segment is not handed over");
  assert.ok(preparation.includes(" pieceEndFor: (viewer, fileIndex, seconds) => pieceEndFor({ viewer, outputs, " +
    "sourceKey: viewer.source.sourceKey, fileIndex, seconds, pieceEndAt: (output, at) => outputTimes.pieceEndAt(output, at) }),"),
  "the end of the piece is not asked of the viewer's outputs");
  assert.match(portsOf("PreparationReads"), / logger$/, "the window line has no log");
});
