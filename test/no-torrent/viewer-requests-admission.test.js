/**
 * @file Opening an output admits and places its viewer in one synchronous call.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeAdmission } from "../../services/encode/EncodeAdmission.js";
import { encoderCaptureOf, trackRateReadings, ViewerRequests } from "../../services/server/ViewerRequests.js";
import { RateTrend, rateSummaryOf } from "../../services/viewer/playback-readiness.js";
import { chooseAudioTrack, placeInitially } from "../../services/viewer/choices.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

test("the first opening holds capacity before a concurrent opening is admitted", async () => {
  const outputCosts = new Map([
    ["source-a:0", 0.6],
    ["source-b:0", 0.6]
  ]);
  const viewers = new Viewers();
  for (const [consumerId, sourceKey] of [["viewer-a", "source-a"], ["viewer-b", "source-b"]]) {
    withSeek(viewers.selectsFile(consumerId, sourceKey, 0));
  }
  const watchedAddresses = () => new Set(["viewer-a", "viewer-b"].flatMap((consumerId) => [...viewers.get(consumerId).outputs]));
  const admission = new EncodeAdmission({
    liveRunsByAddress: () => new Map(),
    preparedAddresses: () => new Set(),
    watchedAddresses,
    loadOf: (address) => {
      const costSec = outputCosts.get(address);
      return costSec === undefined ? null : { costSec, fileKey: address, fileCostSec: 0 };
    },
    availability: () => ({ share: 1, known: true }),
    finished: () => false
  });
  const opening = {
    async open({ sourceKey, fileIndex, claim }) {
      const output = { id: `${sourceKey}:${fileIndex}`, outputKey: `${sourceKey}:${fileIndex}` };
      const answer = claim(output);
      if (!answer.admitted) {
        const error = new Error(answer.reason);
        error.code = "OUTPUT_NO_CAPACITY";
        throw error;
      }
      return { output, existed: false, audio: null, verdict: null };
    }
  };
  const requests = new ViewerRequests({
    opening,
    viewers,
    admitsWatching: (output) => admission.admitsWatching(output.outputKey),
    placeViewerOn: (...args) => placeInitially(viewers, ...args),
    chooseAudioTrack: () => {},
    planEncodersSoon: () => {},
    outputs: { touch: () => {} },
    noteServingVerdict: () => {},
    waitUntilReady: async () => {}
  });

  const first = requests.createOrGetSession({ sourceKey: "source-a", fileIndex: 0, consumerId: "viewer-a" });
  const second = requests.createOrGetSession({ sourceKey: "source-b", fileIndex: 0, consumerId: "viewer-b" });
  const [firstResult, secondResult] = await Promise.allSettled([first, second]);

  assert.equal(firstResult.status, "fulfilled");
  assert.equal(secondResult.status, "rejected");
  assert.match(secondResult.reason.message, /would make 0\.83x/);
  assert.equal(viewers.forOutput({ id: "source-a:0" }).has("viewer-a"), true);
  assert.equal(viewers.forOutput({ id: "source-b:0" }).has("viewer-b"), false);
});

test("returns an allocated output without waiting for its first playlist", async () => {
  let waitUntilReadyCalls = 0;
  const output = { id: "source:0", outputKey: "source:0" };
  const viewers = new Viewers();
  withSeek(viewers.selectsFile("viewer", "source", 0));
  const requests = new ViewerRequests({
    opening: {
      async open({ claim }) {
        const answer = claim(output);
        assert.equal(answer.admitted, true);
        return { output, existed: false, audio: null, verdict: null };
      }
    },
    viewers,
    admitsWatching: () => ({ admitted: true, reason: "", speedX: 1 }),
    placeViewerOn: () => true,
    chooseAudioTrack: () => {},
    planEncodersSoon: () => {},
    outputs: { touch: () => {} },
    noteServingVerdict: () => {},
    waitUntilReady: async () => { waitUntilReadyCalls += 1; }
  });

  const result = await requests.createOrGetSession({ sourceKey: "source", fileIndex: 0, consumerId: "viewer" });

  assert.equal(result, output);
  assert.equal(waitUntilReadyCalls, 0,
    "the player must receive its session so it can poll the live forecast while segments are being prepared");
});

test("an opening leaves the viewer where their record says, in each file, and copies the accepted audio choice (AC 3.2)", async () => {
  const viewers = new Viewers();
  const audioOf = { first: { trackIndex: 1, transcode: false }, second: { trackIndex: 2, transcode: true } };
  const requests = new ViewerRequests({
    opening: {
      async open({ sourceKey, claim }) {
        const output = { id: sourceKey, outputKey: sourceKey };
        claim(output);
        return { output, existed: true, audio: audioOf[sourceKey], verdict: null };
      }
    },
    viewers,
    admitsWatching: () => ({ admitted: true, reason: "", speedX: 1 }),
    placeViewerOn: (...args) => placeInitially(viewers, ...args),
    chooseAudioTrack: (output, consumerId, choice) => chooseAudioTrack(viewers, output, consumerId, choice),
    planEncodersSoon: () => {},
    outputs: { touch: () => {} },
    noteServingVerdict: () => {}
  });

  for (const [sourceKey, id, seconds] of [["first", SEEK_A, 84], ["second", SEEK_B, 0]]) {
    const viewer = withSeek(viewers.selectsFile("viewer", sourceKey, 0), id);
    viewer.moveTo(seconds);
    const before = { ...viewer.position };
    const opened = await requests.createOrGetSession({ sourceKey, fileIndex: 0, consumerId: "viewer" });
    assert.equal(opened.id, sourceKey);
    assert.deepEqual(viewer.position, before);
    assert.equal(viewer.seek.id, id);
    assert.deepEqual(viewer.audio, audioOf[sourceKey]);
    assert.equal(viewer.outputs.has(sourceKey), true);
  }
});

// The rate the forecast reads of a track is the summary of the readings of ONE scope (torrent-tv/meta#257).
const readiness = { RateTrend, rateSummaryOf };
const reading = (speed, at, scopeOutputs) => ({ speed, at, ...(scopeOutputs === undefined ? {} : { scopeOutputs }),
  captureOwner: "proxy-encoder", captureClock: "performance", captureClockEpoch: performance.timeOrigin,
  captureStartedAtMonotonic: at - 20, captureCompletedAtMonotonic: at - 10 });

test("a track's rate is the summary of the newest scoped reading's scope alone, with that scope", () => {
  const alone = reading(2, 100, ["video"]);
  const together = reading(1.28, 200, ["audio", "video"]);
  const unscoped = reading(1.3, 300, null);
  const rate = trackRateReadings([alone, together, unscoped], { predicted: null, projected: 9 }, 400, readiness);
  assert.deepEqual(rate.summary, rateSummaryOf([together]), "2x was taken with the picture alone, 1.3x in a set that changed");
  assert.deepEqual(rate.scope, { outputs: ["audio", "video"] });
});

test("readings of the same set stated in another order, or twice, are one scope; a different count of one output is not", () => {
  const first = reading(1.2, 100, ["audio", "video"]);
  const reordered = reading(1.4, 200, ["video", "audio"]);
  const doubled = reading(3, 150, ["video", "video", "audio"]);
  const rate = trackRateReadings([first, doubled, reordered], { predicted: null, projected: 9 }, 400, readiness);
  assert.deepEqual(rate.summary, rateSummaryOf([first, reordered]));
  assert.deepEqual([...rate.scope.outputs].sort(), ["audio", "video"]);
});

test("a track whose readings have no scope has no measured rate: the projected seed, and no scope", () => {
  const rate = trackRateReadings([reading(1.3, 100, null), reading(1.4, 200)], { predicted: null, projected: 1.75 }, 400, readiness);
  const seed = new RateTrend();
  seed.add(400, 1.75);
  assert.deepEqual(rate.summary, seed.snapshot());
  assert.equal(rate.scope, null);
});

test("a track with no reading at all has the seed and no scope", () => {
  const rate = trackRateReadings([], { predicted: 2.25, projected: 9 }, 400, readiness);
  assert.equal(rate.scope, null);
});

// Scope chooses only what is summarized: the captures are those of every measured reading, whatever its scope (design 4.4, item 1).
test("readings of no scope are no rate, but they stay the track's measured captures: the seed is the summary, the encoder capture is valid", () => {
  const readings = [reading(1.5, 100, null), reading(1.5, 200, null)];
  const rate = trackRateReadings(readings, { predicted: null, projected: 1.2 }, 400, readiness);
  const seed = new RateTrend();
  seed.add(400, 1.2);
  assert.deepEqual(rate.summary, seed.snapshot(), "the seed's 1.2x, not the unscoped 1.5x");
  assert.equal(rate.scope, null);
  assert.equal(rate.captures.length, 2, "one capture for each measured reading");
  assert.ok(rate.captures.every(capture => capture.validity === "valid" && capture.provenance !== "projected"), "the measured captures, not the projection's");
  const capture = encoderCaptureOf(rate.captures, [], "wait-one", 4);
  assert.equal(capture.validity, "valid", "the track keeps its processed seconds and ranges");
  assert.equal(capture.provenance, "measured");
});

test("readings of no scope and no seed give no summary and still their captures", () => {
  const rate = trackRateReadings([reading(1.5, 100, null)], { predicted: null, projected: null }, 400, readiness);
  assert.notEqual(rate, null);
  assert.equal(rate.summary, null);
  assert.equal(rate.scope, null);
  assert.equal(rate.captures.length, 1);
  assert.equal(rate.captures[0].validity, "valid");
});

test("a scoped reading's summary keeps the captures of the other scopes' readings too", () => {
  const alone = reading(2, 100, ["video"]);
  const together = reading(1.28, 200, ["audio", "video"]);
  const rate = trackRateReadings([alone, together], { predicted: null, projected: 9 }, 400, readiness);
  assert.deepEqual(rate.summary, rateSummaryOf([together]));
  assert.deepEqual(rate.captures.map(capture => capture.revision), [100, 200], "the capture of every measured reading, whatever its scope");
});
