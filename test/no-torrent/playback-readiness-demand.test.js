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
import { packetRunFacts } from "./support/run-facts.js";

const NOW = 10_000;

function trackOf(id, { speed, ready = [] } = {}) {
  return {
    id,
    sourceIds: ["source"],
    ...packetRunFacts(),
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
  () => {
    const forecast = heldFirstFragment(0.021);
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment, the rest of the stream chained after it");
  });

/** Served ranges in milliseconds, as the format states them for a piece. */
const servedMs = (start, end) => ({ timescale: 1000n, ranges: [{ start: BigInt(start), end: BigInt(end), frame: 0n }] });

/**
 * Three fragments of 10 s whose served timestamps differ from the nominal bounds, the page holding the first
 * as it reports it (`held`: its ranges, or none), and its request for the second open.
 */
function heldServedFirstFragment({ served, held, bufferedAheadSeconds = 0, lookahead = 30 }) {
  const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
    mediaRanges: servedMs(served[index][0], served[index][1]),
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments,
    segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
  if (held !== null) track.clientRanges = held;
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", 1, 1000) },
    open: [request(segmentPath("sv", 1))] }), [outputFacts("sv")]),
  { durationSeconds: 30, lookaheadSeconds: lookahead, bufferedAheadSeconds }));
}

test("a fragment served 16 ms earlier than its nominal bounds and held so by the page is held too",
  () => {
    const forecast = heldServedFirstFragment({ served: [[-16, 9984], [9984, 19984], [19984, 29984]],
      held: [{ start: 0, end: 9.984 }] });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment, the rest of the stream chained after it");
  });

test("a fragment served 21 ms past its nominal bounds and held so by the page is held: the request for the next is the demand",
  () => {
    const forecast = heldServedFirstFragment({ served: [[21, 10021], [10021, 20021], [20021, 30021]],
      held: [{ start: 0.021, end: 10.021 }] });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment, the rest of the stream chained after it");
  });

test("a fragment served 16 ms short of its nominal end and held so by the page is held", () => {
  const forecast = heldServedFirstFragment({ served: [[0, 9984], [9984, 19984], [19984, 29984]],
    held: [{ start: 0, end: 9.984 }] });
  assert.notEqual(forecast.reason, "request-release-unavailable");
  assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment, the rest of the stream chained after it");
});

test("a page range one float ulp short of the served end is still a held fragment, as for the continuity check",
  () => {
    const piece = (start, end) => ({ timescale: 16000n, ranges: [{ start, end, frame: 672n }] });
    const track = { ...trackOf("video", { speed: 10, ready: [0, 1] }),
      clientRanges: [{ start: 0, end: 88.67299999999999 }],
      segments: [
        { index: 0, startSeconds: 0, endSeconds: 88.673, mediaRanges: piece(0n, 1418768n),
          sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] },
        { index: 1, startSeconds: 88.673, endSeconds: 92.673, mediaRanges: piece(1418768n, 1482768n),
          sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }],
      segmentSizesBytes: new Map([[0, 40], [1, 40]]) };
    const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 1, 1000) },
      open: [request(segmentPath("sv", 1))] }), [outputFacts("sv")]),
    { durationSeconds: 92.673, lookaheadSeconds: 92.673 }));
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 0, "the released job is the required fragment, the rest of the stream chained after it");
  });

test("a track with no reported ranges holds what its buffered seconds cover: 10 s buffered is the first fragment held",
  () => {
    const forecast = heldServedFirstFragment({ served: [[0, 10000], [10000, 20000], [20000, 30000]],
      held: null, bufferedAheadSeconds: 10 });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment, the rest of the stream chained after it");
  });

test("a track with no reported ranges and nothing buffered holds nothing: a request for the second fragment is not the first's",
  () => {
    const forecast = heldServedFirstFragment({ served: [[0, 10000], [10000, 20000], [20000, 30000]], held: null });
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand.segment, 0);
  });

function seekToleranceForecast(requestedSegment) {
  const segments = [0, 1].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
    mediaRanges: servedMs(index * 10000, index * 10000 + 10000),
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: [0, 1] }), segments,
    segmentSizesBytes: new Map([[0, 10], [1, 10]]), clientRanges: [] };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", requestedSegment, 1000) },
    open: [request(segmentPath("sv", requestedSegment))] }), [outputFacts("sv")]),
  { durationSeconds: 20, lookaheadSeconds: 20, positionSeconds: 10.033 }));
}

test("a fragment ending within the seek tolerance of the position is not the one asked for: the fragment containing it is",
  () => {
    const forecast = seekToleranceForecast(1);
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1, "the released job is the required fragment; the boundary piece, still priced, follows it");
  });

test("a request for the fragment that ended within the seek tolerance is not the required one",
  () => {
    const forecast = seekToleranceForecast(0);
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand.segment, 1);
  });

const TAIL_BOUNDS = [120, 124.5, 130.0416666666667, 133.333333333333, 140, 5413.376];

/**
 * A film of 4 s near pieces over 0 to 120 s and tail pieces with the fractional bounds of a real film, whose
 * binary fractions are longer than any other time of the forecast; the stream asks for piece `requested`.
 */
function tailForecast({ requested, held = [], clockOffsetSeconds = 0, durationSeconds = 5413.376 }) {
  const source = [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }];
  const segments = Array.from({ length: 30 }, (_, index) => ({ index, startSeconds: index * 4,
    endSeconds: index * 4 + 4, mediaRanges: servedMs(index * 4000, index * 4000 + 4000), sourceInputs: source }));
  const tailSegments = TAIL_BOUNDS.slice(1).map((end, offset) => ({ index: 30 + offset,
    startSeconds: TAIL_BOUNDS[offset], endSeconds: end, sourceInputs: source }));
  const track = { ...trackOf("video", { speed: 10, ready: [] }), segments, tailSegments, clockOffsetSeconds, clientRanges: held,
    segmentSizesBytes: new Map() };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", requested, 1000) },
    open: [request(segmentPath("sv", requested))] }), [outputFacts("sv")]),
  { durationSeconds, lookaheadSeconds: 120, bufferLimitSeconds: durationSeconds }));
}

test("tail pieces with fractional bounds longer than any other time of the forecast are read without throwing",
  () => {
    for (const durationSeconds of [5413.376, 5413]) {
      const forecast = tailForecast({ requested: 0, durationSeconds });
      assert.equal(typeof forecast.reason, "string", `duration ${durationSeconds}`);
      assert.notEqual(forecast.reason, "request-release-unavailable", `duration ${durationSeconds}`);
      assert.equal(forecast.demand.jobs.released, 1, `duration ${durationSeconds}`);
    }
  });

test("a tail piece is the required fragment when the near window is held, read on the page's clock",
  () => {
    // The page holds 0.5 to 124.5 s: the player placed the film 0.5 s late, so piece 30 (120 to 124.5 s by its
    // nominal bounds) lies at 120.5 to 125 s and is not held; read without the clock it would be.
    const forecast = tailForecast({ requested: 30, held: [{ start: 0.5, end: 124.5 }], clockOffsetSeconds: 0.5 });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    const early = tailForecast({ requested: 31, held: [{ start: 0.5, end: 124.5 }], clockOffsetSeconds: 0.5 });
    assert.equal(early.reason, "request-release-unavailable");
    assert.equal(early.unavailableDemand.segment, 30);
  });

test("a fragment past the near window is the required one when the near window is held: its request is released",
  () => {
    const forecast = heldServedFirstFragment({ served: [[0, 10000], [10000, 20000], [20000, 30000]],
      held: [{ start: 0, end: 10 }], lookahead: 10 });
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

test("an open link probe of 10 bytes delays the fragment by its own second: 2 s instead of 1 s", () => {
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
      ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000,
      readings: [{ at: NOW - 1000, value: 1.5 }, { at: NOW, value: 1.5 }],
      segments: FILM_SEGMENTS,
      readySegmentIndices: [],
      segmentSizesBytes: new Map()
    }],
    linkReadings: [{ at: NOW - 1000, value: 12_000_000 }, { at: NOW, value: 12_000_000 }],
    requestDemand: demandOf(demandReport({
      forwardLimitSeconds, streams: { video: stream("FRAG_LOADING", 0, 1000) },
      // The fragment that contains the position is the one asked for.
      open: [request(segmentPath("sv", Math.floor(positionSeconds / 4)))]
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
