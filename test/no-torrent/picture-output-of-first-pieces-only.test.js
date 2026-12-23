/**
 * @file An encoded picture output whose runs make one piece each keeps a rate
 * (torrent-tv/meta#247, OpenSpec change `speed-readings-without-open`).
 *
 * The first piece of a picture run is no speed reading: its open is derived from
 * that piece (`runOpenOf`), so taking the open off gives only the speed it was
 * derived with. A picture output whose runs each make one piece has no reading
 * at all, and its rate for the start forecast is the stored prediction of its mode,
 * else the speed `EncodeCost.projectedSpeedOf` gives it. Real `EncodeRun` objects
 * over a fake process and a clock the check moves make the runs; the manager, its
 * cost and its forecast are the real ones. Nothing here reaches a torrent or an
 * encoder.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeRun } from "../../services/encode/EncodeRun.js";
import { SoftwareEncoder } from "../../services/encode/SoftwareEncoder.js";
import { SpeedReadings } from "../../services/encode/SpeedReadings.js";
import { trackRateReadings } from "../../services/server/ViewerRequests.js";
import { RateTrend, rateSummaryOf } from "../../services/viewer/playback-readiness.js";
import { fakeProcess } from "./helpers/encode-run.js";
import { outputSpec } from "./helpers/output-spec.js";
import { OUTPUT_KEY, pollForecast } from "./support/viewer-forecast.js";

const readiness = { RateTrend, rateSummaryOf };
/** After the last of the runs' closes, so every reading they made is one the poll has taken. */
const NOW = 100_000;

/**
 * Runs of one piece each, #0, #1 and #2 of 4 s, each closing its piece 1.2 s after it was made;
 * what each run announces goes into a window of the output's readings, as `EncodeRuns` does.
 *
 * @param {object} output - The key of the window.
 * @returns {SpeedReadings}
 */
function windowAfterRunsOfOnePieceEach(output) {
  const window = new SpeedReadings(120);
  for (const piece of [0, 1, 2]) {
    const clock = { at: 1000 + piece * 10_000 };
    const child = fakeProcess();
    new EncodeRun({
      address: OUTPUT_KEY, encoder: new SoftwareEncoder(), from: piece, to: piece, startSeconds: piece * 4,
      buildArgs: () => [], spawn: () => child, logger: { info() {}, warn() {} },
      now: () => clock.at, monotonicNow: () => clock.at, publishesAlone: true,
      indexOfName: (name) => Number(/(\d+)\.mp4$/.exec(name)?.[1]),
      pieceEndSeconds: (index) => (index + 1) * 4,
      onSpeedMeasured: (reading) => window.note(output, reading),
      onClosed: (name) => name
    });
    clock.at += 1200;
    child.stdio[3].write(`making-0-${String(piece).padStart(5, "0")}.mp4\n`);
  }
  return window;
}

test("picture runs of one piece each leave the output no speed reading", () => {
  const output = {};
  assert.deepEqual(windowAfterRunsOfOnePieceEach(output).windowOf(output), []);
});

test("with no reading the output's rate is the summary of its predicted speed", () => {
  const output = {};
  const track = trackRateReadings(windowAfterRunsOfOnePieceEach(output).windowOf(output), { predicted: 2.25, projected: 9 }, NOW, readiness);
  const seed = new RateTrend();
  seed.add(NOW, 2.25);
  assert.deepEqual(track?.summary, seed.snapshot());
  assert.deepEqual(track.captures.map((capture) => capture.provenance), ["projected"], "no measured capture stands for it");
});

test("with no reading and no prediction the output's rate is the summary of its projected speed", () => {
  const output = {};
  const track = trackRateReadings(windowAfterRunsOfOnePieceEach(output).windowOf(output), { predicted: null, projected: 1.75 }, NOW, readiness);
  const seed = new RateTrend();
  seed.add(NOW, 1.75);
  assert.deepEqual(track?.summary, seed.snapshot());
  assert.deepEqual(track.captures.map((capture) => capture.provenance), ["projected"]);
});

test("a waiting viewer of the encoded picture output whose runs made one piece each is told a finite delay from its projected speed", async (t) => {
  const forecast = await pollForecast(t, { segments: 4, projected: 1.75, startup: 1, open: null, beforePolls: async ({ manager, session }) => {
    session.spec = outputSpec({ transcodeVideo: true, cutGrid: "keyframe", audioSeparate: false });
    const window = windowAfterRunsOfOnePieceEach(session);
    manager.encodeRuns.speedReadingsOf = (output) => window.windowOf(output);
  } });
  assert.ok(Number.isFinite(forecast.delaySeconds), JSON.stringify(forecast));
});
