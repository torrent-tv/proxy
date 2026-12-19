/**
 * @file The start forecast on the browser's actual request demand
 * (torrent-tv/meta#259), through `predictPlaybackReadiness`: which transfers
 * share the link and when each is delivered, what makes the forecast
 * unavailable instead of zero, and where the tail joins the schedule.
 *
 * The link serves 80 bit/s; a fragment is 10 s of media and 10 bytes, so it
 * takes 1 s alone. Times are seconds from the forecast snapshot.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { predictPlaybackReadiness } from "../../services/viewer/playback-readiness.js";
import { CAPTURE, demandReport, initPath, outputFacts, playlistPath, request, segmentPath, stream }
  from "./support/request-demand.js";

const NOW = 10_000;

function trackOf(id, { speed, ready = [] } = {}) {
  return {
    id,
    sourceIds: ["source"],
    processedSeconds: 0,
    bitsPerMediaSecond: 8,
    readings: [{ at: NOW, value: speed }],
    segments: [{ index: 0, startSeconds: 0, endSeconds: 10,
      sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }],
    readySegmentIndices: ready,
    segmentSizesBytes: new Map([[0, 10]])
  };
}

/** The forecast input of the stated scenarios: one or two tracks over the 80 bit/s link. */
function input(tracks, demand, overrides = {}) {
  return {
    now: NOW,
    positionSeconds: 0,
    durationSeconds: 10,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 10,
    reserveSeconds: 0,
    lookaheadSeconds: 10,
    requiredAudio: tracks.length > 1,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: 1, readings: [] }],
    tracks,
    linkReadings: [{ at: NOW, value: 80 }],
    ...(demand === undefined ? {} : { requestDemand: demand }),
    ...overrides
  };
}

/** The forecast's `requestDemand`: the page's report and the proxy's facts per track, in track order. */
function demandOf(report, outputs) {
  return { capture: CAPTURE, report, receivedAtAgeMs: 0, outputs };
}

const deliveries = forecast => forecast.firstRequiredStages.map(stage => [stage.track, stage.deliveryCompleteSeconds]);

test("with every fragment released, a ready audio fragment is delivered at 2 s and the unproduced video at 11 s",
  () => {
    const forecast = predictPlaybackReadiness(input(
      [trackOf("video", { speed: 1 }), trackOf("audio", { speed: 10 })],
      demandOf(demandReport({
        streams: { video: stream("FRAG_LOADING", 0, 2000), audio: stream("FRAG_LOADING", 0, 2000) },
        open: [request(segmentPath("sv", 0), { releasedAgeMs: 2000 }), request(segmentPath("sa", 0), { releasedAgeMs: 2000 })]
      }), [outputFacts("sv"), outputFacts("sa")])));
    assert.equal(forecast.reason !== "request-demand-unavailable", true);
    assert.deepEqual(deliveries(forecast), [["video", 11], ["audio", 2]]);
    assert.equal(forecast.demand.jobs.released, 2);
  });

test("an open attempt after a cancelled one is one demand of the full size: delivered at 1 s", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath("sv", 0), { attempt: 2 })],
      closed: [request(segmentPath("sv", 0), { attempt: 1, outcome: "cancelled", receivedBytes: 5, closedAgeMs: 1200 })]
    }), [outputFacts("sv")])));
  assert.deepEqual(deliveries(forecast), [["video", 1]]);
  assert.equal(forecast.demand.jobs.released, 1);
});

/**
 * Three fragments of 10 s of which the page holds the first, placed by the player at `offset`: the forecast
 * reads the held range on its own clock, and the stream asks for fragment 1.
 */
function heldFirstFragment(offset) {
  const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: [1, 2] }), segments, clockOffsetSeconds: offset,
    clientRanges: [{ start: offset, end: offset + 10 }],
    segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", 1, 1000) },
    open: [request(segmentPath("sv", 1))] }), [outputFacts("sv")]),
  { durationSeconds: 30, lookaheadSeconds: 30 }));
}

test("a fragment the page holds 21 ms later than its nominal bounds is held: the open request for the next one is the demand",
  { todo: "AC-1" }, () => {
    const forecast = heldFirstFragment(0.021);
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
  });

test("a fragment the page holds 16 ms earlier than its nominal bounds is held too", { todo: "AC-1" }, () => {
  const forecast = heldFirstFragment(-0.016);
  assert.notEqual(forecast.reason, "request-release-unavailable");
  assert.equal(forecast.demand.jobs.released, 1);
});

test("an open request with 5 of 10 bytes received leaves half the fragment: delivered at 0.5 s", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath("sv", 0), { receivedBytes: 5 })]
    }), [outputFacts("sv")])));
  assert.deepEqual(deliveries(forecast), [["video", 0.5]]);
});

test("a fragment of an idle stream at the forward limit is counted gated, the other stream's released",
  () => {
    const audio = { ...trackOf("audio", { speed: 10, ready: [0, 1, 2, 3] }),
      segments: [0, 1, 2, 3].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
        sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] })),
      segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10], [3, 10]]), clientRanges: [{ start: 0, end: 30 }] };
    const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] }), audio],
      demandOf(demandReport({
        streams: { video: stream("FRAG_LOADING", 0, 1000), audio: stream("IDLE") },
        open: [request(segmentPath("sv", 0))]
      }), [outputFacts("sv"), outputFacts("sa")]), { durationSeconds: 40, lookaheadSeconds: 40 }));
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.gated, 1);
    assert.deepEqual(forecast.demand.futureDemand.filter(item => item.track === "audio")[0],
      { kind: "playback-gated-release", track: "audio", fromSeconds: 30 });
  });

test("a fragment ready at 5 s is not held back by an init readable at 8 s, but the start waits for both: 9 s",
  () => {
    const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 2 })],
      demandOf(demandReport({
        streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [request(initPath("sv")), request(segmentPath("sv", 0))]
      }), [outputFacts("sv", { initFacts: { alternative: "run-open", bytes: 10, readyAtSeconds: 8 } })])));
    assert.deepEqual(deliveries(forecast), [["video", 6]]);
    assert.equal(forecast.delaySeconds, 9);
  });

test("an open link probe of 10 bytes delays the fragment by its own second: 2 s instead of 1 s", { todo: "AC-3" }, () => {
  const alone = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath("sv", 0))] });
  const withProbe = { ...alone, open: [request("/api/link-probe?bytes=10", { releasedAgeMs: 1500 }), ...alone.open] };
  const tracks = () => [trackOf("video", { speed: 1, ready: [0] })];
  const aloneForecast = predictPlaybackReadiness(input(tracks(), demandOf(alone, [outputFacts("sv")])));
  assert.deepEqual(deliveries(aloneForecast), [["video", 1]]);
  assert.deepEqual(aloneForecast.demand.unmodeled, [{ kind: "control-future", reason: "release-by-timer-not-reported" }]);
  assert.deepEqual(deliveries(predictPlaybackReadiness(input(tracks(), demandOf(withProbe, [outputFacts("sv")])))),
    [["video", 2]]);
  assert.deepEqual(predictPlaybackReadiness(input(tracks(), demandOf(withProbe, [outputFacts("sv")]))).demand.unmodeled,
    [{ kind: "control-future", reason: "release-by-timer-not-reported" }],
    "named whether or not a competing request is open");
});

test("an init written at the run's opening shares the link: the fragment ready at 8 s is delivered at 9 s",
  () => {
    const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1.25 })],
      demandOf(demandReport({
        streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [request(initPath("sv")), request(segmentPath("sv", 0))]
      }), [outputFacts("sv", { initFacts: { alternative: "run-open", bytes: 10, readyAtSeconds: 5 } })])));
    assert.deepEqual(deliveries(forecast), [["video", 9]]);
    assert.deepEqual(forecast.demand.init,
      [{ track: "video", alternative: "run-open", bytes: 10, readyAtSeconds: 5 }]);
  });

test("a required init of unknown size makes the forecast unavailable, not zero", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1.25 })],
    demandOf(demandReport({ streams: { video: stream("IDLE") } }),
      [outputFacts("sv", { initFacts: { alternative: "first-piece", bytes: null, readyAtSeconds: 8 } })])));
  assert.equal(forecast.reason, "init-size-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

test("a stream waiting for its playlist with no playlist request open is unavailable", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({ streams: { video: stream("WAITING_LEVEL") } }), [outputFacts("sv")])));
  assert.equal(forecast.reason, "playlist-release-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

test("a stream waiting for its playlist is delivered after it: playlist 1 s, fragment 2 s", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({
      streams: { video: stream("WAITING_LEVEL") },
      open: [request(playlistPath("sv"), { releasedAgeMs: 500 })]
    }), [outputFacts("sv", { playlistBytes: 10 })])));
  assert.deepEqual(deliveries(forecast), [["video", 2]]);
});

test("a stopped loader names its track and state and gives no delay", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({ streams: { video: stream("STOPPED") } }), [outputFacts("sv")])));
  assert.equal(forecast.reason, "request-release-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableDemand.track, "video");
  assert.equal(forecast.unavailableDemand.state, "STOPPED");
});

test("a forecast with no request demand is unavailable and gives no delay", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })]));
  assert.equal(forecast.reason, "request-demand-unavailable");
  assert.equal(forecast.delaySeconds, null);
});

const FILM_SEGMENTS = Array.from({ length: 900 }, (_, index) => ({ index, startSeconds: index * 4, endSeconds: (index + 1) * 4 }));

/** The 3 600 s film of the whole-film suffix tests, its first fragment released, a stated forward limit. */
function film(forwardLimitSeconds, positionSeconds = 0) {
  return {
    now: NOW,
    positionSeconds,
    durationSeconds: 3600,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 3600,
    reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: true }],
    tracks: [{
      id: "video",
      sourceIds: ["source"],
      bitsPerMediaSecond: 8_000_000,
      readings: [{ at: NOW - 1000, value: 1.5 }, { at: NOW, value: 1.5 }],
      segments: FILM_SEGMENTS,
      readySegmentIndices: [],
      segmentSizesBytes: new Map()
    }],
    linkReadings: [{ at: NOW - 1000, value: 12_000_000 }, { at: NOW, value: 12_000_000 }],
    requestDemand: demandOf(demandReport({
      forwardLimitSeconds, streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath("sv", positionSeconds / 4))]
    }), [outputFacts("sv")])
  };
}

test("a forward limit equal to the near window merges no tail and names the tail gated from the window's end",
  () => {
    const { demand } = predictPlaybackReadiness(film(120));
    assert.equal(demand.tail.mergedUntilSeconds, null);
    assert.equal(demand.tail.gatedFromSeconds, 120);
    assert.deepEqual(demand.futureDemand, [{ kind: "playback-gated-release", track: "video", fromSeconds: 120 }]);
  });

test("a forward limit of 300 s past a 120 s near window merges the tail up to 300 s and gates the rest",
  () => {
    const { demand } = predictPlaybackReadiness(film(300));
    assert.equal(demand.tail.mergedUntilSeconds, 300);
    assert.equal(demand.tail.gatedFromSeconds, 300);
  });

test("the merge edge and the gating edge are counted from the position, not from the start of the film",
  () => {
    const merged = predictPlaybackReadiness(film(300, 40)).demand;
    assert.equal(merged.tail.mergedUntilSeconds, 340);
    assert.equal(merged.tail.gatedFromSeconds, 340);
    const gated = predictPlaybackReadiness(film(120, 40)).demand;
    assert.equal(gated.tail.mergedUntilSeconds, null);
    assert.equal(gated.tail.gatedFromSeconds, 160);
    assert.deepEqual(gated.futureDemand, [{ kind: "playback-gated-release", track: "video", fromSeconds: 160 }]);
  });

test("with no forward limit the whole tail is named and not merged", () => {
  const { demand } = predictPlaybackReadiness(film(null));
  assert.equal(demand.tail.mergedUntilSeconds, null);
  assert.equal(demand.tail.gatedFromSeconds, 120);
});

test("merging the tail onto the schedule never makes the start later than pricing it as one bundle after the near window",
  () => {
    const merged = predictPlaybackReadiness(film(300));
    const bundled = predictPlaybackReadiness(film(120));
    assert.equal(merged.demand.tail.mergedUntilSeconds, 300, "the tail is on the schedule");
    assert.equal(Number.isFinite(merged.delaySeconds), true);
    assert.ok(merged.delaySeconds <= bundled.delaySeconds);
  });

test("the readiness result counts its jobs per release class", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath("sv", 0))] }), [outputFacts("sv")])));
  assert.equal(forecast.demand.jobs.released, 1);
  assert.equal(forecast.demand.jobs.gated, 0);
  assert.equal(forecast.demand.linkId, "viewer-path");
});
