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
import { CAPTURE, demandReport, initPath, outputFacts, playlistPath, request, segmentPath, stream, withResourceFacts }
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
  return withResourceFacts({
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
  });
}

/**
 * The forecast's `requestDemand`: the page's report and the proxy's facts per track, in track order, and the size of the
 * proxy's latest progress answer when the scenario states one.
 */
function demandOf(report, outputs, controlAnswerBytes) {
  return { capture: CAPTURE, report, receivedAtAgeMs: 0, outputs,
    ...(controlAnswerBytes === undefined ? {} : { controlAnswerBytes }) };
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

test("a track with no reported ranges and nothing buffered, whose stream loads the second fragment: the loader is ahead of a page that holds none of the first", () => {
    const forecast = heldServedFirstFragment({ served: [[0, 10000], [10000, 20000], [20000, 30000]], held: null });
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand.detail, "loader-ahead-of-page");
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

test("a stream that loads the fragment that ended within the seek tolerance is the page's fragment: the held test's reading is only shown",
  () => {
    const forecast = seekToleranceForecast(0);
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.deepEqual(forecast.demand.required.map(({ track, index, source, heldTestIndex, heldShortBySeconds }) =>
      ({ track, index, source, heldTestIndex, heldShortBySeconds })),
    [{ track: "video", index: 0, source: "page", heldTestIndex: 1, heldShortBySeconds: null }]);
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

test("a tail piece is the held test's reading when the near window is held, read on the page's clock; a stream loading the next one decides for itself",
  () => {
    // The page holds 0.5 to 124.5 s: the player placed the film 0.5 s late, so piece 30 (120 to 124.5 s by its
    // nominal bounds) lies at 120.5 to 125 s and is not held; read without the clock it would be.
    const forecast = tailForecast({ requested: 30, held: [{ start: 0.5, end: 124.5 }], clockOffsetSeconds: 0.5 });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    const early = tailForecast({ requested: 31, held: [{ start: 0.5, end: 124.5 }], clockOffsetSeconds: 0.5 });
    assert.notEqual(early.reason, "request-release-unavailable", "the stream loads 31: the page's loader decides");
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
  return withResourceFacts({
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
      forwardLimitSeconds, streams: { video: stream("FRAG_LOADING", Math.floor(positionSeconds / 4), 1000) },
      // The fragment that contains the position is the one asked for.
      open: [request(segmentPath("sv", Math.floor(positionSeconds / 4)))]
    }), [outputFacts("sv")])
  });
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

/** The `demand.required` row of a track, its numbers and who named the fragment. */
const requiredOf = (forecast, track = "video") => forecast.demand.required.find(row => row.track === track);

/**
 * One video track of three 10 s fragments of 10 bytes, all produced, whose served ranges overlap by 0.1 s:
 * fragment 0 is served to 10.1 s while the page holds 0 to 10 s, so the forecast counts it as not held, and the
 * stream is loading fragment 1 with its request released 0.5 s ago.
 */
function loaderAheadOfHeldTest(overrides = {}) {
  const served = [[0, 10100], [10000, 20100], [20000, 30100]];
  const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
    mediaRanges: servedMs(...served[index]), sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments, clientRanges: [{ start: 0, end: 10 }],
    segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", 1, 500) },
    open: [request(segmentPath("sv", 1), { releasedAgeMs: 500 })], ...overrides }), [outputFacts("sv")]),
  { durationSeconds: 30, lookaheadSeconds: 30 }));
}

test("a stream loading the fragment after the one the held test lacks: its fragment and the one after it are the demand, the lower one is none",
  () => {
    const forecast = loaderAheadOfHeldTest();
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand, undefined);
    assert.equal(Number.isFinite(forecast.delaySeconds), true);
    assert.equal(forecast.demand.jobs.released, 1, "fragment 1, the page's request");
    assert.equal(forecast.demand.jobs.chained, 1, "fragment 2, after it; fragment 0 is no job");
  });

test("the readiness result names the fragment the page's loader named, the held test's reading and how short the page's range fell",
  () => {
    const row = requiredOf(loaderAheadOfHeldTest());
    assert.deepEqual({ ...row, heldShortBySeconds: undefined }, { track: "video", index: 1, source: "page",
      state: "FRAG_LOADING", sn: 1, heldTestIndex: 0, heldShortBySeconds: undefined });
    assert.ok(Math.abs(row.heldShortBySeconds - 0.1) < 1e-9, `${row.heldShortBySeconds}`);
  });

test("a page range that falls short of the fragment the stream loads, where the held test agrees with the page, reports no shortfall",
  () => {
    const served = [[0, 10000], [10000, 20100], [20000, 30100]];
    const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
      mediaRanges: servedMs(...served[index]), sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
    const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments, clientRanges: [{ start: 0, end: 20 }],
      segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
    const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 1, 500) },
      open: [request(segmentPath("sv", 1), { releasedAgeMs: 500 })] }), [outputFacts("sv")]),
    { durationSeconds: 30, lookaheadSeconds: 30 }));
    assert.equal(requiredOf(forecast).index, 1);
    assert.equal(requiredOf(forecast).heldTestIndex, 1, "the page's range ends 0.1 s short of fragment 1, as the held test reads it too");
    assert.equal(requiredOf(forecast).heldShortBySeconds, null);
  });

test("no page range contains the start of the held test's fragment: the shortfall is not stated",
  () => {
    const served = [[0, 10100], [10000, 20100], [20000, 30100]];
    const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
      mediaRanges: servedMs(...served[index]), sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
    const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments, clientRanges: [{ start: 5, end: 10 }],
      segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
    const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 1, 500) },
      open: [request(segmentPath("sv", 1), { releasedAgeMs: 500 })] }), [outputFacts("sv")]),
    { durationSeconds: 30, lookaheadSeconds: 30, positionSeconds: 5 }));
    assert.equal(requiredOf(forecast).index, 1);
    assert.equal(requiredOf(forecast).heldTestIndex, 0);
    assert.equal(requiredOf(forecast).heldShortBySeconds, null);
  });

/** Fragments of 10 s of 10 bytes, produced, served on their nominal bounds; the page holds `ranges`. */
function passedFragments({ count, ranges, requested, position = 0, produced = true }) {
  const segments = Array.from({ length: count }, (_, index) => ({ index, startSeconds: index * 10,
    endSeconds: index * 10 + 10, mediaRanges: servedMs(index * 10000, index * 10000 + 10000),
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: produced ? 10 : 1, ready: produced ? segments.map(segment => segment.index) : [] }),
    segments, clientRanges: ranges, segmentSizesBytes: new Map(segments.map(segment => [segment.index, 10])) };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", requested, 500) },
    open: [request(segmentPath("sv", requested), { releasedAgeMs: 500 })] }), [outputFacts("sv")]),
  // An unproduced fragment is the case where the start waits for production: on a fast link (8 000 bit/s, 10 ms
  // for a fragment) the delivery follows it so closely that the production's own distance from the page's end counts.
  { durationSeconds: count * 10, lookaheadSeconds: count * 10, positionSeconds: position,
    ...(produced ? {} : { linkReadings: [{ at: NOW, value: 8000 }] }) }));
}

test("a page range 0.104 s short of the fragment the loader passed is no hole: the loader's fragment is the one job and the start is priced", () => {
    const forecast = passedFragments({ count: 2, ranges: [{ start: 0, end: 9.896 }], requested: 1 });
    assert.notEqual(forecast.reason, "media-continuity-unavailable");
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand, undefined);
    assert.equal(Number.isFinite(forecast.delaySeconds), true, "the start is priced");
    assert.equal(forecast.demand.jobs.released, 1, "fragment 1");
    assert.equal(forecast.demand.jobs.chained, 0, "fragment 0 is no job");
  });

test("a page range 0.104 s short of the fragment the loader passed prices the start as a page that holds that fragment whole does", () => {
    const short = passedFragments({ count: 2, ranges: [{ start: 0, end: 9.896 }], requested: 1, produced: false });
    const whole = passedFragments({ count: 2, ranges: [{ start: 0, end: 10 }], requested: 1, produced: false });
    assert.equal(whole.delaySeconds > 0, true, "the unproduced fragment 1 holds the start");
    // The page's ranges are read with the report's 3 µs error, so the two agree to far less than the 0.104 s gap.
    assert.ok(Math.abs(short.delaySeconds - whole.delaySeconds) < 1e-4, `${short.delaySeconds} against ${whole.delaySeconds}`);
  });

test("the served ranges of every fragment the loader passed join what the page holds: the page holds half of fragment 1, and the passed fragment 1 leaves no hole before the third", () => {
    const forecast = passedFragments({ count: 3, ranges: [{ start: 0, end: 15 }], requested: 2 });
    assert.notEqual(forecast.reason, "media-continuity-unavailable");
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1, "fragment 2");
    assert.equal(forecast.demand.jobs.chained, 0, "fragments 0 and 1 are no jobs");
  });

test("a fragment ending within the seek tolerance of the position is no job when the page holds the position and loads a later one: the passed fragment after it is held", () => {
    const forecast = passedFragments({ count: 3, ranges: [{ start: 10, end: 12 }], requested: 2, position: 10.033 });
    assert.notEqual(forecast.reason, "media-continuity-unavailable");
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released + forecast.demand.jobs.chained, 1,
      "the loader's fragment 2; the boundary fragment 0 is not asked for, and fragment 1, passed, is no job");
  });

test("the page's range reaching the served end of the held test's fragment leaves no shortfall to report",
  () => {
    const forecast = heldServedFirstFragment({ served: [[0, 10000], [10000, 20000], [20000, 30000]],
      held: [{ start: 0, end: 10 }] });
    assert.equal(requiredOf(forecast).source, "page");
    assert.equal(requiredOf(forecast).heldTestIndex, 1, "the held test agrees with the page");
    assert.equal(requiredOf(forecast).heldShortBySeconds, null);
  });

test("a fragment the page names is pending though the page's ranges hold it: released, with the fragment after it chained",
  () => {
    const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
      sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
    const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments,
      clientRanges: [{ start: 0, end: 20 }], segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
    const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 1, 500) },
      open: [request(segmentPath("sv", 1), { releasedAgeMs: 500, receivedBytes: 5 })] }), [outputFacts("sv")]),
    { durationSeconds: 30, lookaheadSeconds: 30 }));
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.demand.jobs.released, 1);
    assert.equal(forecast.demand.jobs.chained, 1);
    assert.equal(requiredOf(forecast).index, 1);
    assert.equal(requiredOf(forecast).heldTestIndex, 2, "the held test counts fragments 0 and 1 held");
  });

test("a stream that has parsed fragment 1 has it as no link work, and fragment 2 follows", () => {
  const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments,
    clientRanges: [{ start: 0, end: 10 }], segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
  const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream("PARSED", 1) } }), [outputFacts("sv")]),
  { durationSeconds: 30, lookaheadSeconds: 30 }));
  assert.notEqual(forecast.reason, "request-release-unavailable");
  assert.equal(forecast.demand.jobs.completed, 1, "fragment 1 has no link work");
  assert.equal(forecast.demand.jobs.chained, 1, "fragment 2 follows it");
  assert.equal(requiredOf(forecast).index, 1);
  assert.equal(requiredOf(forecast).source, "page");
});

test("a stream that is idle below the forward limit has the held test's fragment as its demand, and the line says so",
  () => {
    const segments = [0, 1, 2].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10,
      sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
    const track = { ...trackOf("video", { speed: 10, ready: [0, 1, 2] }), segments,
      clientRanges: [{ start: 0, end: 10 }], segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10]]) };
    const forecast = predictPlaybackReadiness(input([track], demandOf(demandReport({
      streams: { video: stream("IDLE") } }), [outputFacts("sv")]),
    { durationSeconds: 30, lookaheadSeconds: 30 }));
    assert.equal(forecast.demand.jobs.now, 1, "fragment 1 at once");
    assert.deepEqual(requiredOf(forecast), { track: "video", index: 1, source: "held-test", state: "IDLE", sn: null,
      heldTestIndex: 1, heldShortBySeconds: null });
  });

test("a page that contradicts itself about its loader gives no delay, and the line names both fragments and the held test's",
  () => {
    const forecast = loaderAheadOfHeldTest({ streams: { video: stream("FRAG_LOADING", 2, 500) } });
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.delaySeconds, null);
    const { detail, pageSn, openIndex, state, sn, heldTestIndex } = forecast.unavailableDemand;
    assert.deepEqual({ detail, pageSn, openIndex, state, sn, heldTestIndex },
      { detail: "loader-disagrees", pageSn: 2, openIndex: 1, state: "FRAG_LOADING", sn: 2, heldTestIndex: 0 });
  });

test("a stopped loader says the held test's fragment beside its state", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({ streams: { video: stream("STOPPED") } }), [outputFacts("sv")])));
  assert.equal(forecast.unavailableDemand.heldTestIndex, 0);
});

/** The all-released audio and video fragments of the first scenario, over a page report that cut some of its lists. */
function cutForecast(cut, extra = {}) {
  return predictPlaybackReadiness(input(
    [trackOf("video", { speed: 1 }), trackOf("audio", { speed: 10 })],
    demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 0, 2000), audio: stream("FRAG_LOADING", 0, 2000) },
      open: [request(segmentPath("sv", 0), { releasedAgeMs: 2000 }), request(segmentPath("sa", 0), { releasedAgeMs: 2000 }),
        ...(extra.open ?? [])],
      cut, closed: extra.closed ?? [] }), [outputFacts("sv"), outputFacts("sa")])));
}

test("a cut of the page's closed list leaves the audio delivered at 2 s and the video at 11 s, and the line counts the cut",
  () => {
    const forecast = cutForecast({ open: 0, closed: 26 });
    assert.deepEqual(deliveries(forecast), [["video", 11], ["audio", 2]]);
    assert.deepEqual(forecast.demand.report, { open: 2, closed: 0, cut: { open: 0, closed: 26 } });
  });

test("with nothing cut the line says so with the sizes of the lists", () => {
  const forecast = cutForecast({ open: 0, closed: 0 });
  assert.deepEqual(forecast.demand.report, { open: 2, closed: 0, cut: { open: 0, closed: 0 } });
  assert.deepEqual(forecast.demand.overlap, []);
});

test("a cut of the page's open list is unavailable as request-demand-invalid and names the list's length and the cut",
  () => {
    const forecast = cutForecast({ open: 1, closed: 0 });
    assert.equal(forecast.reason, "request-demand-invalid");
    assert.equal(forecast.delaySeconds, null);
    const { detail, entries, cut } = forecast.unavailableDemand;
    assert.deepEqual({ detail, entries, cut }, { detail: "open-cut", entries: 2, cut: 1 });
  });

test("an old page's identity field does not make the forecast unavailable: the forecast is as without it, and the line counts the cut", () => {
  const without = cutForecast({ open: 0, closed: 0 });
  for (const identity of [true, false]) {
    const forecast = cutForecast({ open: 0, closed: 0, identity });
    assert.notEqual(forecast.reason, "request-demand-invalid", String(identity));
    assert.equal(forecast.unavailableDemand, undefined, String(identity));
    assert.deepEqual(deliveries(forecast), deliveries(without), String(identity));
    assert.deepEqual(forecast.demand.report, { open: 2, closed: 0, cut: { open: 0, closed: 0 } }, String(identity));
  }
});

test("an open control request whose size the cut closed list lost is unavailable and the line names the cut", () => {
  const control = request("/api/transcode-sessions/sv/release", { method: "POST", link: "control" });
  const forecast = cutForecast({ open: 0, closed: 26 }, { open: [control] });
  assert.equal(forecast.reason, "competing-demand-size-unavailable");
  assert.equal(forecast.unavailableDemand.closedCut, 26);
});

test("two progress polls in flight are two competing jobs started by release time: poll 1 s, video fragment 2 s, poll 3 s, then the audio fragment released after them at 4 s",
  () => {
    const path = "/api/transcode-sessions/sv/progress?generation=1";
    const forecast = predictPlaybackReadiness(input(
      [trackOf("video", { speed: 1, ready: [0] }), trackOf("audio", { speed: 10, ready: [0] })],
      demandOf(demandReport({
        streams: { video: stream("FRAG_LOADING", 0, 1000), audio: stream("FRAG_LOADING", 0, 300) },
        open: [request(path, { attempt: 2, link: "control", releasedAgeMs: 1200 }),
          request(path, { attempt: 3, link: "control", releasedAgeMs: 700 }),
          request(segmentPath("sv", 0), { releasedAgeMs: 1000 }), request(segmentPath("sa", 0), { releasedAgeMs: 300 })]
      }), [outputFacts("sv"), outputFacts("sa")], { progress: 10 })));
    assert.notEqual(forecast.reason, "request-demand-invalid");
    assert.notEqual(forecast.reason, "competing-demand-size-unavailable");
    assert.deepEqual(deliveries(forecast), [["video", 2], ["audio", 4]],
      "poll 1 s, video 2 s, poll 3 s: the audio fragment, released last, waits for both polls");
    assert.equal(forecast.demand.jobs.released, 4);
    assert.deepEqual(forecast.demand.overlap, [{ kind: "control", route: `GET ${path}`, open: 2 }]);
  });

/** The picture's fragment 0 loading and one open control request, over a report whose lists the page cut or not. */
function controlForecast(control, { controlAnswerBytes, cut } = {}) {
  return predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [control, request(segmentPath("sv", 0), { releasedAgeMs: 1000 })], ...(cut ? { cut } : {}) }),
    [outputFacts("sv")], controlAnswerBytes)));
}

test("a first seek of a session, open with no closed seek in the page's report, is no unavailable demand: it is a request of no bytes",
  () => {
    const seek = request("/api/transcode-sessions/sv/seek", { method: "POST", link: "control" });
    for (const cut of [undefined, { open: 0, closed: 26 }]) {
      const forecast = controlForecast(seek, { cut });
      assert.notEqual(forecast.reason, "competing-demand-size-unavailable", JSON.stringify(cut));
      assert.equal(forecast.demand.jobs.open, 2, JSON.stringify(cut));
      assert.deepEqual(deliveries(forecast), [["video", 1]], "the seek's 0 bits delay nothing");
    }
  });

test("an open progress read is unavailable until the proxy's progress answer is sized, then it is sized by it",
  () => {
    const poll = request("/api/transcode-sessions/sv/progress?generation=1", { link: "control", releasedAgeMs: 1000 });
    for (const controlAnswerBytes of [undefined, { progress: null }]) {
      const forecast = controlForecast(poll, { controlAnswerBytes });
      assert.equal(forecast.reason, "competing-demand-size-unavailable", JSON.stringify(controlAnswerBytes));
      assert.equal(forecast.unavailableDemand.id, poll.id);
    }
    const sized = controlForecast(poll, { controlAnswerBytes: { progress: 10 } });
    assert.notEqual(sized.reason, "competing-demand-size-unavailable");
    assert.equal(sized.demand.jobs.released, 2);
  });

test("an uncut open request of kind other makes the forecast request-demand-invalid and gives no delay: it is not a job and has no size to miss", () => {
    const log = request("/api/client-logs", { method: "POST", link: "control" });
    for (const cut of [{ open: 0, closed: 0 }, { open: 0, closed: 26 }]) {
      const forecast = cutForecast(cut, { open: [log] });
      assert.equal(forecast.reason, "request-demand-invalid", JSON.stringify(cut));
      assert.equal(forecast.delaySeconds, null);
      assert.equal(forecast.unavailableDemand.detail, "other-in-report");
      assert.equal(forecast.unavailableDemand.id, log.id);
    }
  });

test("two open requests of one segment path stay an invalid capture", () => {
  const forecast = predictPlaybackReadiness(input([trackOf("video", { speed: 1, ready: [0] })],
    demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath("sv", 0), { attempt: 1 }), request(segmentPath("sv", 0), { attempt: 2 })]
    }), [outputFacts("sv")])));
  assert.equal(forecast.reason, "request-demand-invalid");
  assert.equal(forecast.unavailableDemand.detail, "open-route-twice");
});

/**
 * Pieces of 10 s of 10 bytes, produced, served on their nominal bounds; the page holds `ranges`, and its stream
 * is in `state` with `sn`, with a request open for `open` (an index) or none.
 */
function namedFragments({ count, ranges, state = "FRAG_LOADING", sn, open = null, position = 0 }) {
  const segments = Array.from({ length: count }, (_, index) => ({ index, startSeconds: index * 10,
    endSeconds: index * 10 + 10, mediaRanges: servedMs(index * 10000, index * 10000 + 10000),
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }));
  const track = { ...trackOf("video", { speed: 10, ready: segments.map(segment => segment.index) }), segments,
    clientRanges: ranges, segmentSizesBytes: new Map(segments.map(segment => [segment.index, 10])) };
  return predictPlaybackReadiness(input([track], demandOf(demandReport({
    streams: { video: stream(state, sn, 500) },
    open: open === null ? [] : [request(segmentPath("sv", open), { releasedAgeMs: 500 })] }), [outputFacts("sv")]),
  { durationSeconds: count * 10, lookaheadSeconds: count * 10, positionSeconds: position }));
}

test("a stream loading or having parsed fragment 3 while the page holds 0 to 10 s is a contradiction: unavailable, naming the first passed fragment the page holds none of",
  () => {
    for (const state of ["FRAG_LOADING", "PARSED"]) {
      const forecast = namedFragments({ count: 4, ranges: [{ start: 0, end: 10 }], state, sn: 3 });
      assert.equal(forecast.reason, "request-release-unavailable", state);
      assert.equal(forecast.unavailableDemand.detail, "loader-ahead-of-page", state);
      assert.equal(forecast.unavailableDemand.segment, 1, state);
      assert.equal(forecast.ready, false, state);
      assert.equal(forecast.delaySeconds, null, state);
    }
  });

test("a stream loading fragment 3 while the page holds nothing names fragment 0, the first passed one", () => {
  const forecast = namedFragments({ count: 4, ranges: [], sn: 3 });
  assert.equal(forecast.reason, "request-release-unavailable");
  assert.equal(forecast.unavailableDemand.detail, "loader-ahead-of-page");
  assert.equal(forecast.unavailableDemand.segment, 0);
  assert.equal(forecast.ready, false);
});

test("a contradiction of the page's loader and ranges names both the stream's sn and the held test's fragment", () => {
  const { detail, pageSn, heldTestIndex } = namedFragments({ count: 4, ranges: [{ start: 0, end: 10 }], sn: 3 })
    .unavailableDemand;
  assert.deepEqual({ detail, pageSn, heldTestIndex }, { detail: "loader-ahead-of-page", pageSn: 3, heldTestIndex: 1 });
});

test("a stream whose open request is for fragment 3 while the page holds 0 to 10 s is the same contradiction", () => {
  const forecast = namedFragments({ count: 4, ranges: [{ start: 0, end: 10 }], sn: 3, open: 3 });
  assert.equal(forecast.unavailableDemand.detail, "loader-ahead-of-page");
  assert.equal(forecast.unavailableDemand.segment, 1);
});

test("a page range 0.104 s short of the passed fragment overlaps it: a stream loading or having parsed fragment 1 still joins it",
  () => {
    for (const state of ["FRAG_LOADING", "PARSED"]) {
      const forecast = namedFragments({ count: 2, ranges: [{ start: 0, end: 9.896 }], state, sn: 1 });
      assert.notEqual(forecast.reason, "request-release-unavailable", state);
      assert.notEqual(forecast.reason, "media-continuity-unavailable", state);
      assert.equal(Number.isFinite(forecast.delaySeconds), true, state);
    }
  });

test("a passed fragment the page holds part of joins, however short of the loader's the page's range ends: fragment 2 after a range that overlaps fragment 1 only",
  () => {
    const forecast = namedFragments({ count: 4, ranges: [{ start: 0, end: 12 }], sn: 2, open: 2 });
    assert.notEqual(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand, undefined);
  });

test("a fragment ending within the seek tolerance of the position is no contradiction though the page holds none of it: the one after it is named",
  () => {
    const forecast = namedFragments({ count: 3, ranges: [], sn: 2, open: 2, position: 10.033 });
    assert.equal(forecast.unavailableDemand.detail, "loader-ahead-of-page");
    assert.equal(forecast.unavailableDemand.segment, 1);
  });

test("an open request for a segment the playlist does not list is unavailable and names the segment: nothing throws",
  () => {
    const forecast = namedFragments({ count: 2, ranges: [], state: "FRAG_LOADING", sn: 7, open: 7 });
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand.detail, "loader-fragment-unknown");
    assert.equal(forecast.unavailableDemand.segment, 7);
  });

test("an sn the playlist does not list is unavailable and names it, the largest safe integer included: nothing throws",
  () => {
    for (const sn of [2, 9007199254740991]) {
      const forecast = namedFragments({ count: 2, ranges: [], state: "FRAG_LOADING", sn });
      assert.equal(forecast.reason, "request-release-unavailable", `sn ${sn}`);
      assert.equal(forecast.unavailableDemand.detail, "loader-fragment-unknown", `sn ${sn}`);
      assert.equal(forecast.unavailableDemand.segment, sn, `sn ${sn}`);
    }
  });

test("an sn that names a piece behind the near window is unavailable as an unlisted fragment: nothing throws",
  () => {
    const forecast = namedFragments({ count: 4, ranges: [], state: "FRAG_LOADING", sn: 0, position: 25 });
    assert.equal(forecast.reason, "request-release-unavailable");
    assert.equal(forecast.unavailableDemand.detail, "loader-fragment-unknown");
    assert.equal(forecast.unavailableDemand.segment, 0);
  });
