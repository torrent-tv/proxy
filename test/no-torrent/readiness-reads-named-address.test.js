/**
 * @file The start forecast reads the page's evidence by the address the page named (torrent-tv/meta#247, item 8).
 *
 * A waiting viewer the quality controller moves onto another output (a preset step, a limit move, a height step)
 * keeps the picture's address: the page goes on asking `/transcode/<picture id>/…` and reports its buffer, its
 * appends and its requests under that id. The producer facts are the output's on screen; what the page states is
 * matched against the address it named. A capture of another address, an earlier picture's, is still refused.
 *
 * The real manager asks the real forecast; the source, the runs and the readings are plain values
 * (`support/viewer-forecast.js`). Nothing here reaches a torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { Output } from "../../services/encode/output/Output.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { noteStepOnScreen } from "../../services/viewer/choices.js";
import { outputSpec } from "./helpers/output-spec.js";
import { outputOn } from "./helpers/output.js";
import { OUTPUT_KEY, SESSION_ID, pollForecast } from "./support/viewer-forecast.js";

/** The picture: the output the page addresses, `SESSION_ID` of the scene. */
const PICTURE_ID = SESSION_ID;
/** The output the viewer was moved onto. */
const MOVED_ID = "1111111122223333";
/** A picture the viewer watched before this one. */
const EARLIER_ID = "4444444455556666";
const SEGMENTS = 4;
/** What the page reports it holds ahead: less than the first piece, so the page still asks for it. */
const BUFFERED_SECONDS = 0.5;

/** The moves of the quality controller, each as the output it ends on; the picture is a copy at 1920x1080. */
const MOVES = {
  "a preset step up": { key: "forecast:fmt=fmp4:grid=kf@0:video-only:v=0/x264-1920x1080-medium",
    encode: { width: 1920, height: 1080, preset: "medium", rateControl: null } },
  "a limit move": { key: "forecast:fmt=fmp4:grid=kf@0:video-only:v=0/x264-1920x1080-8000k",
    encode: { width: 1920, height: 1080, preset: "faster", rateControl: { maxrateKbps: 8000, bufsizeKbps: 16_000, level: null } } },
  "a height step": { key: "forecast:fmt=fmp4:grid=kf@0:video-only:v=0/x264-1280x720",
    encode: { width: 1280, height: 720, preset: "faster", rateControl: null },
    // A height the page chose is asked by its own path under the picture: `v/<height>/`.
    under: "v/720/" }
};

/** The output a move ends on, beside the picture on the scene's manager, with its init retained. */
function movedOutput(manager, picture, move) {
  const { width, height, preset, rateControl } = move.encode;
  const moved = outputOn(manager, {
    id: MOVED_ID,
    key: move.key,
    spec: outputSpec({ cutGrid: "keyframe", transcodeVideo: true, width, height, preset, rateControl }),
    dirPath: path.join(os.tmpdir(), "readiness-reads-named-address-unused"),
    file: picture.file,
    timeline: new Timeline({ boundaries: picture.timeline.boundaries, cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: width, encodeHeight: height, outputFps: 24, softwarePreset: preset, applyTonemap: false }),
    transcodeVideo: true,
    transcodeAudio: true,
    audioTrackIndex: 0,
    audioSourceTrackIndex: 0,
    segmentCount: SEGMENTS,
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 }
  });
  moved.variantHeight = height;
  manager.outputs.markStep(moved);
  manager.segmentStore.keepInit(moved.outputKey, Buffer.alloc(100, 1));
  return moved;
}

/**
 * A newer report of the page, its capture and its requests under `address`: the buffer ahead, the append
 * session and the open request for fragment 0 all name that address; `under` is the path below it (`v/<height>/`).
 */
function pageReport(address, under = "") {
  const at = performance.timeOrigin + performance.now();
  const epoch = String(performance.timeOrigin + 1);
  const fragment = `/transcode/${address}/${under}segment-00000.mp4`;
  return { linkMbps: 1_000_000, linkSampleMbps: 1_000_000, linkSampleAt: at,
    linkSampleAgeMs: 0, linkSampleStartedAtBrowser: at, linkSampleCompletedAtBrowser: at,
    linkSampleActionId: address, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
    linkSampleRevision: 2, captureClockEpoch: performance.timeOrigin, captureEpoch: epoch,
    captureEpochStartedAtBrowser: performance.timeOrigin + 1, captureRevision: 1,
    captureStartedAtBrowser: at, captureCompletedAtBrowser: at, generation: 0,
    appendSessionId: address, positionSeconds: 0, bufferedAheadSec: BUFFERED_SECONDS, bufferLimitSeconds: 30,
    waiting: true, playing: false, appendEpoch: epoch,
    requestDemand: { available: true, epoch, snapshotAt: at, forwardLimitSeconds: 30,
      streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: null },
      open: [{ id: `GET ${fragment} #1`, path: fragment, method: "GET", link: "media", attempt: 1,
        releasedAgeMs: 1000, receivedBytes: 0 }], closed: [], cut: { open: 0, closed: 0 } } };
}

function reportUnder(viewer, address, under = "") {
  viewer.report(pageReport(address, under));
}

/** One append of a track's media, as the page measures it; the init and the other track made none. */
function serviceOf(sample) {
  const none = { bytes: 0, elapsedMs: 0, operations: 0, samples: [] };
  return { video: { init: none, media: { bytes: 1000, elapsedMs: 4, operations: 1, samples: [sample] } },
    audio: { init: none, media: none } };
}

/**
 * The page's append and fragment samples, measured under `appendSessionId`, sent with the capture the page
 * already reported (the same epoch and revision): the proxy keeps that capture and takes the samples.
 */
function reportAppends(viewer, address, appendSessionId) {
  const sample = { bytes: 1000, elapsedMs: 4, ageMs: 100, fragmentId: "main:0:1:0:0", fragmentSequence: 0,
    partIndex: null, fragmentStartSeconds: 0 };
  viewer.report({ ...pageReport(address), appendSessionId, appendEpoch: "appends-1",
    appendEpochStartedAt: performance.timeOrigin + 1, appendSnapshotAt: performance.timeOrigin + 2,
    appendService: serviceOf(sample),
    fragmentService: serviceOf({ ...sample, parseElapsedMs: 2, bufferingElapsedMs: 1, bufferingAgeMs: 100 }) });
}

/**
 * One poll of a waiting viewer whose page reports under `address`; moved by `move` first when one is named.
 *
 * @returns {Promise<{ forecast: object, lines: string[] }>}
 */
async function forecastAfter(t, { move = null, address = PICTURE_ID, appendsUnder = null, marks = [] } = {}) {
  const lines = [];
  const forecast = await pollForecast(t, { segments: SEGMENTS, lines, scope: [move ? move.key : OUTPUT_KEY],
    beforePolls: async ({ manager, session }) => {
      if (move) {
        const moved = movedOutput(manager, session, move);
        noteStepOnScreen(manager.viewers, session, "viewer", moved.id);
      }
      reportUnder(manager.viewers.get("viewer"), address, move?.under);
      if (appendsUnder !== null) reportAppends(manager.viewers.get("viewer"), address, appendsUnder);
      // The marks of each run: the forecast's input as the run kept it, the page's whole append report included.
      const finish = manager.viewerPlaybackState.finishForecast.bind(manager.viewerPlaybackState);
      manager.viewerPlaybackState.finishForecast = (viewer, output, run, result) => {
        marks.push(result.marks);
        return finish(viewer, output, run, result);
      };
    } });
  return { forecast, lines };
}

const linesOf = (lines, prefix) => lines.filter(line => typeof line === "string" && line.startsWith(prefix));

/** The tracks the last `playback readiness` line of `outputId` states. */
function readinessTracksOf(lines, outputId) {
  const line = linesOf(lines, `playback readiness ${outputId} `).at(-1);
  assert.ok(line, "a playback readiness line is written");
  return JSON.parse(line.slice(line.indexOf("{"))).tracks;
}

test("a viewer moved by a preset step up has the page's report read under the picture's address", async (t) => {
    const { forecast } = await forecastAfter(t, { move: MOVES["a preset step up"] });

    assert.notEqual(forecast.reason, "request-demand-unavailable", "the page's request report is read");
    assert.equal(forecast.inputCaptures.buffer.validity, "valid", "the page's capture names the address it asked by");
    assert.equal(forecast.inputCaptures.buffer.unknownReason, null);
    assert.equal(forecast.bufferedSeconds, BUFFERED_SECONDS, "what the page holds ahead is what it reported");
  });

for (const name of ["a limit move", "a height step"]) {
  test(`a viewer moved by ${name} has the page's report read under the picture's address`, async (t) => {
      const { forecast } = await forecastAfter(t, { move: MOVES[name] });

      assert.notEqual(forecast.reason, "request-demand-unavailable", "the page's request report is read");
      assert.equal(forecast.inputCaptures.buffer.validity, "valid");
      assert.equal(forecast.bufferedSeconds, BUFFERED_SECONDS);
    });

  test(`after ${name} the page's request that names the picture is placed on the output's track`, async (t) => {
      const { forecast } = await forecastAfter(t, { move: MOVES[name] });

      assert.ok(forecast.demand, `the page's demand is read, not refused (${forecast.reason})`);
      assert.notEqual(forecast.reason, "competing-demand-size-unavailable", "no media request is left on no track");
      assert.equal(forecast.unavailableDemand, undefined, "nothing of the page's demand is unplaced");
      const [picture] = forecast.demand.required;
      assert.equal(picture.track, MOVES[name].key, "the picture's stream is the output's track");
      assert.equal(picture.source, "page", "the fragment the stream loads is the one the page's request names");
      assert.equal(picture.index, 0);
    });
}

test("a capture under an earlier picture's address is refused as a replaced session and its report is not read", async (t) => {
    const { forecast } = await forecastAfter(t, { move: MOVES["a preset step up"], address: EARLIER_ID });

    assert.equal(forecast.inputCaptures.buffer.validity, "invalid");
    assert.equal(forecast.inputCaptures.buffer.unknownReason, "viewer-session-replaced");
    assert.equal(forecast.reason, "request-demand-unavailable", "the earlier picture's requests are not read");
    assert.notEqual(forecast.bufferedSeconds, BUFFERED_SECONDS, "the earlier picture's buffer is not read");
  });

test("the readiness lines of a moved viewer name the address the page asked by", async (t) => {
    const { lines } = await forecastAfter(t, { move: MOVES["a preset step up"] });

    const readiness = linesOf(lines, `playback readiness ${MOVED_ID} `);
    const parts = linesOf(lines, `readiness parts ${MOVED_ID} `);
    assert.ok(readiness.length > 0, "a playback readiness line is written for the output");
    assert.ok(parts.length > 0, "a readiness parts line is written for the output");
    for (const line of [...readiness, ...parts]) {
      assert.match(line, new RegExp(`\\baddress=${PICTURE_ID}\\b`));
    }
  });

test("the readiness lines of a viewer on the picture itself name no address", async (t) => {
    const { lines } = await forecastAfter(t);

    const readiness = linesOf(lines, `playback readiness ${PICTURE_ID} `);
    const parts = linesOf(lines, `readiness parts ${PICTURE_ID} `);
    assert.ok(readiness.length > 0, "a playback readiness line is written for the picture");
    assert.ok(parts.length > 0, "a readiness parts line is written for the picture");
    for (const line of [...readiness, ...parts]) {
      assert.doesNotMatch(line, /\baddress=/);
    }
  });

test("AC-18: a moved viewer's append and fragment samples measured under the picture's address are read", async (t) => {
  const marks = [];
  const { lines } = await forecastAfter(t, { move: MOVES["a preset step up"], appendsUnder: PICTURE_ID, marks });

  const [picture] = readinessTracksOf(lines, MOVED_ID);
  assert.notEqual(picture.appendService, null, "the page's append samples are the track's");
  assert.notEqual(picture.fragmentService, null, "the page's fragment samples are the track's");
  assert.ok(marks.at(-1)?.tracks?.[0]?.browserAppends, "the page's whole append report is in the forecast's input");
});

test("AC-18: a moved viewer's append and fragment samples measured under the output's own id are not read", async (t) => {
  const marks = [];
  const { lines } = await forecastAfter(t, { move: MOVES["a preset step up"], appendsUnder: MOVED_ID, marks });

  const [picture] = readinessTracksOf(lines, MOVED_ID);
  assert.equal(picture.appendService, null, "samples under an address the page did not ask by are not the track's");
  assert.equal(picture.fragmentService, null);
  assert.ok(marks.at(-1)?.tracks?.[0], "the run kept its input");
  assert.equal(marks.at(-1).tracks[0].browserAppends ?? null, null, "nor is the append report in the forecast's input");
});

test("AC-20: a capture under the moved output's own id is refused as a replaced session", async (t) => {
  const { forecast } = await forecastAfter(t, { move: MOVES["a preset step up"], address: MOVED_ID });

  assert.equal(forecast.inputCaptures.buffer.validity, "invalid");
  assert.equal(forecast.inputCaptures.buffer.unknownReason, "viewer-session-replaced",
    "the page asks by the picture's address; a capture under the output's id is another session's");
  assert.equal(forecast.reason, "request-demand-unavailable", "its requests are not read");
  assert.notEqual(forecast.bufferedSeconds, BUFFERED_SECONDS, "its buffer is not read");
});
