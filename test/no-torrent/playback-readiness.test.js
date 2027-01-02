import assert from "node:assert/strict";
import test from "node:test";
import { completionPointUnderRelativeLoss, RateTrend, forecastRate }
  from "../../services/viewer/playback-readiness.js";
import { predictWithReleasedDemand as predictPlaybackReadiness, releasedDemandOf,
  CAPTURE, demandReport, initPath, outputFacts, request, stream, withResourceFacts } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";
import { MB, NOW, copied, run, scene } from "./support/run-admission-scene.js";
import { NEWER, OLDER, pictureBeingParsed, workedExample } from "./support/completion-scene.js";
import { generatedInput, isNamed, kindOf, readsBothParts, readsBothSources, readsTwoRanges, seeded, servicesOf, sharesService,
  withLinkTransfers, withPlannedBytes, withService } from "./support/changed-services.js";
import { drawnOpenings, evenFilm, FIELD_MOMENTS, fieldMoment, fieldSeek, liveRun, longLastPieceOfRun,
  piecesBetween } from "./support/opening-film.js";
import { madeByRuns, stopSecondsOf } from "./support/page-playback.js";

/** Served ranges in milliseconds, as the format states them for a piece. */
function servedMs(...pairs) {
  return { timescale: 1000n, ranges: pairs.map(([start, end]) => ({ start: BigInt(start), end: BigInt(end), frame: 0n })) };
}

function input(overrides = {}) {
  const now = 10_000;
  return {
    now,
    positionSeconds: 0,
    durationSeconds: 8,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 8,
    reserveSeconds: 4,
    lookaheadSeconds: 8,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: 1, readings: [] }],
    tracks: [{
      id: "video",
      sourceIds: ["source"],
      processedSeconds: 4,
      ...packetRunFacts(),
      bitsPerMediaSecond: 80,
      readings: [{ at: now - 1_000, value: 2 }, { at: now, value: 2 }],
      segments: [
        { index: 0, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 4 }] }] },
        { index: 1, startSeconds: 4, endSeconds: 8, sourceInputs: [{ sourceId: "source", ranges: [{ start: 4, end: 8 }] }] }
      ],
      readySegmentIndices: [0],
      segmentSizesBytes: new Map([[0, 40]])
    }],
    linkReadings: [{ at: now - 1_000, value: 320 }, { at: now, value: 320 }],
    ...overrides
  };
}

test("uses the p-over-time weighted median for absolute relative loss", () => {
  assert.deepEqual(completionPointUnderRelativeLoss([
    { completionSeconds: 1, probability: 0.5 },
    { completionSeconds: 4, probability: 0.5 }
  ]), { pointSeconds: 1, immediateProbability: 0, supportCount: 2 });
});

test("reports immediate completion exactly and withholds a point for mixed immediate and positive mass", () => {
  assert.deepEqual(completionPointUnderRelativeLoss([
    { completionSeconds: 0, probability: 1 },
    { completionSeconds: 0, probability: 2 }
  ]), { pointSeconds: 0, immediateProbability: 1, supportCount: 2 });
  assert.deepEqual(completionPointUnderRelativeLoss([
    { completionSeconds: 0, probability: 1 },
    { completionSeconds: 2, probability: 3 }
  ]), { pointSeconds: null, immediateProbability: 0.25, supportCount: 2 });
});

test("does not create a completion point from absent or malformed probability support", () => {
  assert.equal(completionPointUnderRelativeLoss([]), null);
  assert.equal(completionPointUnderRelativeLoss([{ completionSeconds: 4, probability: 0 }]), null);
  assert.equal(completionPointUnderRelativeLoss([{ completionSeconds: -1, probability: 1 }]), null);
  assert.equal(completionPointUnderRelativeLoss([{ completionSeconds: 4, probability: Number.NaN }]), null);
});

test("integrates atomic opening work without changing the existing continuity gate", () => {
  const state = input({ startupWork: [
    { id: "P2", actionId: "open-1", kind: "work", state: "complete" },
    { id: "P3", actionId: "open-1", operationId: "operation-p3", kind: "work", state: "pending", remainingWork: { amount: 4, unit: "plan-fields" },
      service: { key: "proxy-main", unit: "plan-fields", rate: 2, rateKey: "proxy-main-rate",
        appliesTo: { id: "P3", actionId: "open-1", operationId: "operation-p3", amount: 4, unit: "plan-fields" },
        capture: { id: "capture-p3", validity: "valid", actionId: "open-1", owner: "proxy-main", clockEpoch: 1,
          startedAt: 100, completedAt: 200, ageMs: 0 } }, dependsOn: ["P2"] }
  ] });
  const withoutOpeningWork = predictPlaybackReadiness(input());
  const withOpeningWork = predictPlaybackReadiness(state);

  assert.equal(withOpeningWork.startupWork.finishSeconds, null);
  assert.equal(withOpeningWork.startupWork.atoms.find(atom => atom.id === "P3")?.finishSeconds, 2);
  assert.equal(withOpeningWork.delaySeconds, withoutOpeningWork.delaySeconds);
  assert.equal(withOpeningWork.waitEstimate, undefined);
});

test("missing opening work stays named unknown and never becomes a first-frame estimate", () => {
  const forecast = predictPlaybackReadiness(input({ startupWork: null }));

  assert.equal(forecast.startupWork.finishSeconds, null);
  assert.equal(forecast.startupWork.reason, "startup-work-records-unavailable");
  assert.ok(forecast.startupWork.unknownAtoms.includes("A2.4.3"));
  assert.equal(forecast.waitEstimate, undefined);
});

test("a later prepared piece places the predicted origin on the same clock", () => {
  const state = input();
  state.tracks[0].segments[1].mediaRanges = servedMs([4042, 8042]);
  state.tracks[0].readySegmentIndices = [1];
  state.tracks[0].clientRanges = [];
  state.tracks[0].segmentSizesBytes = new Map([[1, 40]]);
  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.ok(Number.isFinite(forecast.delaySeconds));
  // Moving a measured piece does not erase a genuine hole between pieces.
  state.tracks[0].segments[0].mediaRanges = servedMs([42, 3000]);
  assert.equal(predictPlaybackReadiness(state).reason, "media-continuity-unavailable");
});

test("finds the first safe start from segments delivered before playback", () => {
  const forecast = predictPlaybackReadiness(input());

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.ok(Math.abs(forecast.delaySeconds - 1) < 1e-8);
});

test("keeps the first required segment incomplete while browser stages lack future distributions", () => {
  const forecast = predictPlaybackReadiness(input());
  // The run's own terms are checked where they are stated (run-admission-forecast.test.js).
  const stages = forecast.firstRequiredStages.map(({ runState, runHeaderCopySeconds, runStretchCopySeconds, ...stage }) => stage);

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.deepEqual(stages, [{
    track: "video",
    segment: 0,
    alreadyBuffered: false,
    sourceArrivalSeconds: 0,
    runAdmissionSeconds: null,
    runOpenSeconds: 0,
    productionStartSeconds: 0,
    productionCompleteSeconds: 0,
    deliveryCompleteSeconds: 1,
    browserLoadToParseSeconds: null,
    browserLoadToParseReason: "fragment-load-to-parse-distribution-unavailable",
    appendRequestToAckSeconds: null,
    appendRequestToAckReason: "append-request-to-ack-distribution-unavailable",
    browserProcessingSeconds: null,
    browserProcessingReason: "browser-processing-unmeasured",
    completionSeconds: null
  }]);
});

test("joins browser observations to the first output segment without turning them into predicted service", () => {
  const state = input();
  state.tracks[0].fragmentService = { media: { samples: [
    { fragmentSequence: 0, partIndex: null, bytes: 1200, elapsedMs: 30, parseElapsedMs: 4,
      ageMs: 10, bufferingAgeMs: 8, eventAgesMs: { loadEnd: 15 } },
    { fragmentSequence: 0, partIndex: 0, bytes: 600, elapsedMs: 12, ageMs: 4 },
    { fragmentSequence: 1, partIndex: null, bytes: 900, elapsedMs: 25, ageMs: 5 }
  ] } };
  state.tracks[0].appendService = { media: { samples: [
    { fragmentSequence: 0, partIndex: null, bytes: 1200, elapsedMs: 6, ageMs: 9 }
  ] } };

  const forecast = predictPlaybackReadiness(state);
  const first = forecast.firstRequiredStages[0];

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.equal(first.completionSeconds, null);
  assert.deepEqual(first.observedBrowserWork, {
    evidenceOnly: true,
    fragmentLoadToParse: [{ bytes: 1200, elapsedMs: 30, parseElapsedMs: 4,
      bufferingElapsedMs: null, ageMs: 10, bufferingAgeMs: 8, eventAgesMs: { loadEnd: 15 } }],
    appendRequestToAck: [{ bytes: 1200, elapsedMs: 6, ageMs: 9 }]
  });
});

test("does not treat missing first-segment media geometry as a buffered segment", () => {
  const state = input();
  state.tracks[0].segments[0].mediaRanges = { timescale: 1000n, ranges: [] };

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.ready, false);
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.reason, "first-required-media-ranges-unavailable");
});

test("a ready audio fragment uses the shared link while video production is unfinished", () => {
  const now = 10_000;
  const segments = ["video", "audio"].map(id => ({
    id,
    sourceIds: ["source"],
    ...packetRunFacts(),
    processedSeconds: 0,
    bitsPerMediaSecond: 8,
    readings: [{ at: now, value: id === "video" ? 1 : 10 }],
    segments: [{ index: 0, startSeconds: 0, endSeconds: 10,
      sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 100 }] }] }],
    readySegmentIndices: [],
    segmentSizesBytes: new Map([[0, 10]])
  }));
  const forecast = predictPlaybackReadiness(input({
    now,
    durationSeconds: 10,
    reserveSeconds: 0,
    lookaheadSeconds: 10,
    requiredAudio: true,
    tracks: segments,
    linkReadings: [{ at: now, value: 80 }]
  }));

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.deepEqual(forecast.firstRequiredStages.map(stage => [stage.track, stage.deliveryCompleteSeconds]), [
    ["video", 11],
    ["audio", 2]
  ]);
});

test("the whole-film suffix overlaps measured processing and delivery services", () => {
  const now = 10_000;
  const durationSeconds = 3_600;
  const segments = Array.from({ length: 900 }, (_, index) => ({
    index, startSeconds: index * 4, endSeconds: (index + 1) * 4
  }));
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: durationSeconds,
    reserveSeconds: 0,
    lookaheadSeconds: 120,
    sources: [{ id: "source", complete: true }],
    tracks: [{
      id: "video",
      sourceIds: ["source"],
      ...packetRunFacts(),
      bitsPerMediaSecond: 8_000_000,
      readings: [{ at: now - 1_000, value: 1.5 }, { at: now, value: 1.5 }],
      segments,
      readySegmentIndices: [],
      segmentSizesBytes: new Map()
    }],
    linkReadings: [{ at: now - 1_000, value: 12_000_000 }, { at: now, value: 12_000_000 }]
  });

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.ok(Math.abs(forecast.firstRequiredStages[0].deliveryCompleteSeconds -
    (4 / 1.5 + 4 * 8_000_000 / 12_000_000)) < 1e-8);
  assert.ok(Math.abs(forecast.delaySeconds - (4 / 1.5 + 4 * 8_000_000 / 12_000_000)) < 1e-8);
});

test("a delivered first segment does not hide a later delivery gap", () => {
  const state = input();
  state.tracks[0].clientRanges = [{ start: 0, end: 4 }];
  state.tracks[0].readySegmentIndices = [1];
  state.tracks[0].segmentSizesBytes = new Map([[1, 400]]);

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.firstRequiredSegmentsSeconds, 0);
  assert.equal(forecast.ready, false);
  // Segment 1 is 400 bytes: at 320 bit/s it takes 10 s to deliver.
  // The browser already holds 4 s, so playback needs a 10 - 4 = 6 s delay.
  assert.ok(Math.abs(forecast.delaySeconds - 6) < 1e-5, `${forecast.delaySeconds} seconds`);
});

test("an encoder's rate is its pieces over their time, and a swarm's its bytes over the span", () => {
  // A first piece of credits read 6.49x and the next 0.57x (Home Assistant
  // 2026-10-12, torrent-tv/meta#178): the film they make together took the
  // time of both.
  const pieces = [{ at: 1_000, value: 6.49 }, { at: 9_000, value: 0.57 }, { at: 13_000, value: 1.4 }];
  const together = 3 / (1 / 6.49 + 1 / 0.57 + 1 / 1.4);
  assert.ok(Math.abs(forecastRate(pieces, 20_000, 0, "piece") - together) < 1e-9);
  assert.equal(forecastRate(pieces, 20_000), 1.4, "the last reading, where nothing else is asked");
  // 1 MB/s for 8 s, then 5 MB/s for 4 s: 28 MB over 12 s.
  const swarm = [{ at: 0, value: 1 }, { at: 8_000, value: 5 }, { at: 12_000, value: 3 }];
  assert.ok(Math.abs(forecastRate(swarm, 20_000, 0, "time") - 28 / 12) < 1e-9);
});

test("a piece no live run was given starts a run of its own, and pays its open", () => {
  const baseline = predictPlaybackReadiness(input()).delaySeconds;
  const opening = input();
  opening.tracks[0].openSeconds = 3;
  const opened = predictPlaybackReadiness(opening);
  assert.ok(opened.delaySeconds > baseline, `${opened.delaySeconds} against ${baseline}`);
  assert.equal(opened.holdingBy.segment, 1, "the piece behind the open holds the start");
  // The same piece inside a live run's stretch is made by that run: no open.
  const live = input();
  live.tracks[0].openSeconds = 3;
  live.tracks[0].runs = [{ start: 0, end: 8, state: "producing", openingRemainingSeconds: 0, copyRemainingSeconds: 0 }];
  assert.equal(predictPlaybackReadiness(live).delaySeconds, baseline);
  // And the opening a live run still has to do is charged once, as a new run's would be.
  const starting = input();
  starting.tracks[0].openSeconds = 3;
  starting.tracks[0].runs = [{ start: 0, end: 8, state: "starting", openingRemainingSeconds: 3, copyRemainingSeconds: 0 }];
  assert.equal(predictPlaybackReadiness(starting).delaySeconds, opened.delaySeconds);
});

test("a held start names the piece that holds it, and the difference is the delay", () => {
  // The log could only say that some term was positive while a cold AVI's
  // picture stood for 17 s (Home Assistant 2026-10-12, torrent-tv/meta#178).
  const forecast = predictPlaybackReadiness(input());
  // Piece 0 is made and not yet at the page: 40 bytes at 320 bit/s arrive in
  // 1 s with nothing before them.
  assert.equal(forecast.holdingBy.track, "video");
  assert.equal(forecast.holdingBy.segment, 0);
  assert.equal(forecast.holdingBy.kind, "delivery");
  assert.ok(Math.abs(forecast.holdingBy.atSeconds - forecast.holdingBy.aheadSeconds - forecast.delaySeconds) < 1e-8);
  const ready = input();
  ready.tracks[0].readySegmentIndices = [0, 1];
  ready.tracks[0].segmentSizesBytes = new Map([[0, 40], [1, 40]]);
  ready.bufferedAheadSeconds = 8;
  const started = predictPlaybackReadiness(ready);
  assert.equal(started.ready, true, started.reason);
  assert.ok(!started.holdingBy, "nothing holds a start that may happen");
});

test("startup delay is independent of browser capacity and proxy lookahead", () => {
  for (const bufferLimitSeconds of [undefined, null, 0, 1, 120]) {
    for (const lookaheadSeconds of [undefined, 0, 4, 120]) {
      assert.equal(predictPlaybackReadiness(input({ bufferLimitSeconds, lookaheadSeconds })).delaySeconds, 1);
    }
  }
});

test("missing duration or required audio cannot be reported as fully buffered", () => {
  assert.equal(predictPlaybackReadiness(input({ durationSeconds: 0 })).reason, "incomplete-state");
  assert.equal(predictPlaybackReadiness(input({ requiredAudio: true, bufferedAheadSeconds: 8 })).ready, false);
});

test("held input does not require a second download or a download rate", () => {
  const state = input();
  state.sources[0] = { id: "source", complete: false, bytesPerMediaSecond: 1, readings: [],
    residence: [{ start: 0, end: 8, location: "disk" }] };
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 1);
});

test("exact input addresses use residence without inventing a constant-rate byte position", () => {
  const state = input();
  state.sources[0] = { id: "source", complete: false, bytesPerMediaSecond: 1000, readings: [],
    residence: [{ start: 100, end: 108, location: "disk" }] };
  state.tracks[0].segments[1].sourceInputs = [{ sourceId: "source", ranges: [{ start: 100, end: 108 }] }];
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 1);
});

test("exact missing input is priced by its byte count before segment processing", () => {
  const state = input({ reserveSeconds: 0 });
  state.sources[0] = { id: "source", complete: false, bytesPerMediaSecond: 1000,
    readings: [{ at: state.now, value: 2 }], residence: [{ start: 100, end: 108, location: "missing" }],
    downloadForecast: { ranges: [{ start: 100, end: 108, availableAt: state.now + 4000 }] } };
  state.tracks[0].segments[1].sourceInputs = [{ sourceId: "source", ranges: [{ start: 100, end: 108 }] }];
  // Eight bytes take 4 s, four media seconds take 2 s to encode, transfer 1 s.
  // The second segment begins at 4 s, so its required startup delay is 3 s.
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 3);
});

test("mapped piece arrivals retain other viewers' wait and require the whole piece", () => {
  const state = input({ reserveSeconds: 0 });
  state.tracks[0].readySegmentIndices = [];
  state.sources[0] = { id: "source", complete: false, readings: [], residence: [],
    downloadForecast: { measuredAt: state.now, ranges: [{ start: 0, end: 16384, availableAt: state.now + 2000 }] } };
  const delayed = predictPlaybackReadiness(state);
  assert.equal(delayed.delaySeconds, 5);
  state.sources[0].downloadForecast.ranges[0].availableAt = state.now + 1000;
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 4);
  state.sources[0].downloadForecast.ranges[0].availableAt = null;
  assert.equal(predictPlaybackReadiness(state).reason, "download-rate-unavailable");
});

/**
 * `input()` with no reserve and #1 reading bytes 4 to 8 of a source of 8 bytes in torrent pieces of 2 bytes: bytes 0 to 4
 * held, bytes 4 to 6 planned `plannedAt` seconds from now (none when null), the rest with no plan, at a measured rate of
 * 4 bytes per second.
 */
function partlyPlannedScene({ plannedAt = null, plannedEnd = 6, ...facts } = {}) {
  const state = input({ reserveSeconds: 0, ...facts });
  state.sources[0] = { id: "source", complete: false, fileOffset: 0, fileLength: 8, pieceLength: 2,
    residence: [{ start: 0, end: 4, location: "memory" }],
    downloadForecast: { measuredAt: state.now, ranges: plannedAt === null ? []
      : [{ start: 4, end: plannedEnd, availableAt: state.now + plannedAt * 1000 }] },
    downloadRateReadings: [{ at: state.now, value: 4 }] };
  return state;
}

test("a piece that reads planned bytes and bytes with no plan waits for the planned ones when they come last",
  () => {
    const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 10 }));

    assert.equal(forecast.delaySeconds, 9);
    assert.equal(forecast.holdingBy.segment, 1);
    assert.equal(forecast.holdingBy.kind, "delivery");
    assert.equal(forecast.holdingBy.sourceArrivalSeconds, 10);
    assert.equal(forecast.holdingBy.sourcePlanned, true);
  });

test("a start is not stated before the planned part of a range has come", () => {
  const state = partlyPlannedScene({ plannedAt: 10, bufferedAheadSeconds: 4 });
  state.tracks[0].clientRanges = [{ start: 0, end: 4 }];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.ready, false, forecast.reason);
  // 9 s, less the 3 microseconds by which a page's buffered range is taken to reach the next fragment.
  assert.ok(Math.abs(forecast.delaySeconds - 9) < 1e-5, `${forecast.delaySeconds} seconds`);
});

test("the bytes with no plan do not queue behind the planned ones of the same range", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 0.25, reserveSeconds: 4 }));

  assert.equal(forecast.delaySeconds, 2.5);
  assert.equal(forecast.holdingBy.segment, 1);
  assert.equal(forecast.holdingBy.kind, "production");
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 0.5);
  assert.equal(forecast.holdingBy.sourcePlanned, false);
});

test("a range with no planned bytes is priced at the measured rate and not counted", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene());

  assert.equal(forecast.delaySeconds, 1);
  assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
});

test("a range planned whole waits for its plan and is not counted", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 10, plannedEnd: 8 }));

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
});

test("a range after one planned whole of the same piece does not queue behind the plan, and is not counted",
  () => {
  const state = partlyPlannedScene({ plannedAt: 10 });
  state.tracks[0].segments[1].sourceInputs = [
    { sourceId: "source", ranges: [{ start: 4, end: 6 }, { start: 6, end: 8 }] }
  ];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(forecast.holdingBy.segment, 1);
  assert.equal(forecast.holdingBy.kind, "delivery");
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 10);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
  assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
});

test("a plan that moves a piece is counted with the seconds it moved it", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 10 }));

  assert.deepEqual(forecast.partlyPlanned, { intervals: 1, largestMoveSeconds: 9.5 });
});

test("a plan that comes before the other bytes is counted with a move of 0", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 0.25 }));

  assert.deepEqual(forecast.partlyPlanned, { intervals: 1, largestMoveSeconds: 0 });
});

test("two ranges with both parts are counted and the larger move is kept, the queue not waiting for a plan",
  () => {
    // Neither piece is made. #0's other bytes come at 0.5 s and #1's at 1 s, whatever the plan of #0's range.
    for (const [first, second, largestMoveSeconds] of [[2, 10, 9], [10, 2, 9.5]]) {
      const state = partlyPlannedScene();
      state.tracks[0].readySegmentIndices = [];
      state.sources[0].residence = [];
      state.sources[0].downloadForecast.ranges = [{ start: 0, end: 2, availableAt: state.now + first * 1000 },
        { start: 4, end: 6, availableAt: state.now + second * 1000 }];

      assert.deepEqual(predictPlaybackReadiness(state).partlyPlanned, { intervals: 2, largestMoveSeconds },
        `planned at ${first} and ${second} s`);
    }
  });

test("a range over two planned torrent pieces waits for the later plan, though it is the first in the file", () => {
  const state = partlyPlannedScene({ plannedAt: 10 });
  state.sources[0].downloadForecast.ranges.push({ start: 6, end: 8, availableAt: state.now + 3_000 });

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 10);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
});

test("a range with bytes with no plan on both sides of its planned ones is counted once", () => {
  const state = partlyPlannedScene();
  state.sources[0].fileLength = 10;
  state.sources[0].downloadForecast.ranges = [{ start: 6, end: 8, availableAt: state.now + 10_000 }];
  secondPieceReads(state, [4, 10]);

  // The 4 bytes with no plan come at 1 s.
  assert.deepEqual(predictPlaybackReadiness(state).partlyPlanned, { intervals: 1, largestMoveSeconds: 9 });
});

test("the move is that of a piece with such a range, not of a later piece that waits for a plan alone", () => {
  const state = partlyPlannedScene({ plannedAt: 10, durationSeconds: 12, lookaheadSeconds: 12 });
  state.sources[0].fileLength = 12;
  state.sources[0].downloadForecast.ranges.push({ start: 10, end: 12, availableAt: state.now + 20_000 });
  addThirdPiece(state, [10, 12]);

  assert.deepEqual(predictPlaybackReadiness(state).partlyPlanned, { intervals: 1, largestMoveSeconds: 9.5 });
});

test("a plan that comes when the bytes with no plan do is said as the torrent's", () => {
  const forecast = predictPlaybackReadiness(partlyPlannedScene({ plannedAt: 0.5, reserveSeconds: 4 }));

  assert.equal(forecast.delaySeconds, 2.5);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 0.5);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
});

/** The scene above with bytes 0 to 6 held, and bytes `from` to `to` stated `statedAt` seconds from now. */
function heldStatedScene(statedAt, { from = 4, to = 6, residence = [{ start: 0, end: 6, location: "memory" }] } = {}) {
  const state = partlyPlannedScene();
  state.sources[0].residence = residence;
  state.sources[0].downloadForecast.ranges = [{ start: from, end: to, availableAt: state.now + statedAt * 1000 }];
  return state;
}

for (const statedAt of [0.003, 10]) {
  test(`held bytes stated ${statedAt} s after the forecast's moment are read as held, not as planned`,
    () => {
      const forecast = predictPlaybackReadiness(heldStatedScene(statedAt));

      assert.equal(forecast.delaySeconds, 1);
      assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
    });
}

test("bytes held in two adjoining ranges of the residence, listed in either order, are read as held whatever time is stated",
  () => {
    const inFileOrder = [{ start: 0, end: 5, location: "memory" }, { start: 5, end: 6, location: "disk" }];
    for (const residence of [inFileOrder, [...inFileOrder].reverse()]) {
      const forecast = predictPlaybackReadiness(heldStatedScene(10, { residence }));

      assert.equal(forecast.delaySeconds, 1, `${residence[0].location} listed first`);
      assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
    }
  });

test("a time stated for a range with held bytes inside it is that of the missing bytes on both sides and of no held one",
  () => {
    const residence = [{ start: 0, end: 4, location: "memory" }, { start: 5, end: 6, location: "memory" }];
    for (const [start, end, delaySeconds] of [[4, 5, 9], [5, 6, 1], [6, 8, 9]]) {
      const state = heldStatedScene(10, { to: 8, residence });
      secondPieceReads(state, [start, end]);

      assert.equal(predictPlaybackReadiness(state).delaySeconds, delaySeconds, `#1 reads bytes ${start} to ${end}`);
    }
  });

test("a piece whose bytes are all held waits for no time stated for them", () => {
  const residence = [{ start: 0, end: 8, location: "memory" }];

  const forecast = predictPlaybackReadiness(heldStatedScene(10, { residence }));

  assert.equal(forecast.delaySeconds, 1);
  assert.notEqual(forecast.holdingBy.sourcePlanned, true);
});

test("a time stated for a range with held and missing bytes is the time of the missing ones", () => {
  const forecast = predictPlaybackReadiness(heldStatedScene(10, { to: 8 }));

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
  assert.equal(Object.hasOwn(forecast, "partlyPlanned"), false);
});

/** A piece of the film of 4 s after the two of `input()`, reading those ranges of the source; with none it has no source map. */
function addThirdPiece(state, ...ranges) {
  state.tracks[0].segments.push({ index: 2, startSeconds: 8, endSeconds: 12, ...(ranges.length === 0 ? {}
    : { sourceInputs: [{ sourceId: "source", ranges: ranges.map(([start, end]) => ({ start, end })) }] }) });
}

/** Has #1 of the scene read those ranges of the source. */
function secondPieceReads(state, ...ranges) {
  state.tracks[0].segments[1].sourceInputs =
    [{ sourceId: "source", ranges: ranges.map(([start, end]) => ({ start, end })) }];
}

test("a range after a partly planned one does not queue behind the plan", () => {
  const state = partlyPlannedScene({ plannedAt: 10 });
  state.sources[0].fileLength = 10;
  secondPieceReads(state, [4, 8], [8, 10]);

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(forecast.holdingBy.segment, 1);
  assert.equal(forecast.holdingBy.kind, "delivery");
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 10);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
  assert.deepEqual(forecast.partlyPlanned, { intervals: 1, largestMoveSeconds: 9 });
});

test("two partly planned ranges of one piece give one move", () => {
  const state = partlyPlannedScene({ plannedAt: 10 });
  state.sources[0].fileLength = 12;
  state.sources[0].downloadForecast.ranges.push({ start: 8, end: 10, availableAt: state.now + 3_000 });
  secondPieceReads(state, [4, 8], [8, 12]);

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 9);
  assert.deepEqual(forecast.partlyPlanned, { intervals: 2, largestMoveSeconds: 9 });
});

test("the plan of one piece leaves the download queue to the next", () => {
  const state = partlyPlannedScene({ plannedAt: 10, durationSeconds: 12, lookaheadSeconds: 12 });
  state.sources[0].fileLength = 14;
  state.sources[0].downloadForecast.ranges.push({ start: 10, end: 12, availableAt: state.now + 20_000 });
  secondPieceReads(state, [4, 8], [8, 10]);
  addThirdPiece(state, [10, 14]);

  // The bytes of #2 with no plan come at 1.5 s, and its plan at 20 s.
  assert.deepEqual(predictPlaybackReadiness(state).partlyPlanned, { intervals: 2, largestMoveSeconds: 18.5 });
});

test("a later piece with no source map does not queue behind the plan of an earlier one", () => {
  const state = partlyPlannedScene({ plannedAt: 10, durationSeconds: 12, lookaheadSeconds: 12 });
  state.sources[0].fileLength = 12;
  state.sources[0].downloadRateReadings = [{ at: state.now, value: 0.5 }];
  secondPieceReads(state, [4, 6], [6, 8]);
  addThirdPiece(state);

  assert.equal(predictPlaybackReadiness(state).delaySeconds, 9);
});

/** #1 reads bytes 4 to 6 of the source and the 2 bytes of a second source, of the download service `serviceKey`. */
function twoSourcesScene(serviceKey, facts) {
  const state = partlyPlannedScene(facts);
  state.sources[0].serviceKey = "source";
  state.sources.push({ ...state.sources[0], id: "second", serviceKey, fileLength: 2, residence: [],
    downloadForecast: { measuredAt: state.now, ranges: [] } });
  state.tracks[0].sourceIds = ["source", "second"];
  secondPieceReads(state, [4, 6]);
  state.tracks[0].segments[1].sourceInputs.push({ sourceId: "second", ranges: [{ start: 0, end: 2 }] });
  return state;
}

test("another source of the same download service does not queue behind a plan", () => {
  const forecast = predictPlaybackReadiness(twoSourcesScene("source", { plannedAt: 10 }));

  assert.equal(forecast.delaySeconds, 9);
  assert.equal(forecast.holdingBy.segment, 1);
  assert.equal(forecast.holdingBy.kind, "delivery");
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 10);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
});

test("the move is from the last byte with no plan, whichever piece downloads it and wherever it lies in the file", () => {
  // #0 reads bytes 2 to 4 of the first source, then 0 to 2: they come at 0.5 s and 1 s. #1 reads all four again, and
  // of a second source 2 bytes planned at 10 s and 2 with no plan.
  const state = twoSourcesScene("second");
  state.tracks[0].readySegmentIndices = [];
  state.tracks[0].sourceIds = ["source"];
  state.sources[0].residence = [];
  Object.assign(state.sources[1], { fileLength: 4,
    downloadForecast: { measuredAt: state.now, ranges: [{ start: 0, end: 2, availableAt: state.now + 10_000 }] } });
  state.tracks[0].segments[0].sourceInputs =
    [{ sourceId: "source", ranges: [{ start: 2, end: 4 }, { start: 0, end: 2 }] }];
  state.tracks[0].segments[1].sourceInputs = [{ sourceId: "source", ranges: [{ start: 0, end: 4 }] },
    { sourceId: "second", ranges: [{ start: 0, end: 4 }] }];

  assert.deepEqual(predictPlaybackReadiness(state).partlyPlanned, { intervals: 1, largestMoveSeconds: 9 });
});

test("a piece with no source map downloads from two download services at once", () => {
  // #1 is priced by each file's density: 2 bytes of the half held first source, 4 of the second, at 4 bytes a second.
  const state = twoSourcesScene("second", { reserveSeconds: 4 });
  state.sources[1].fileLength = 8;
  delete state.tracks[0].segments[1].sourceInputs;

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 3);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 1);
});

test("a download of another download service does not wait for the end of this one's", () => {
  const forecast = predictPlaybackReadiness(twoSourcesScene("second", { reserveSeconds: 4 }));

  assert.equal(forecast.delaySeconds, 2.5);
  assert.equal(forecast.holdingBy.segment, 1);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 0.5);
});

/**
 * The scene above as a film of 12 s with #2 in the tail: bytes 0 to 8 held, #2 reading bytes 8 to 12, bytes 8 to 10
 * stated 20 s from now.
 */
function tailPlannedScene() {
  const state = partlyPlannedScene({ durationSeconds: 12 });
  state.sources[0].fileLength = 12;
  state.sources[0].residence = [{ start: 0, end: 8, location: "memory" }];
  state.sources[0].downloadForecast.ranges = [{ start: 8, end: 10, availableAt: state.now + 20_000 }];
  addThirdPiece(state, [8, 12]);
  state.tracks[0].tailSegments = [state.tracks[0].segments[2]];
  return state;
}

/** The tail piece `segment` holds the start at 8 s with the plan of bytes 8 to 10. */
function assertHeldByTailPlan(forecast, segment) {
  assert.equal(forecast.delaySeconds, 8);
  assert.equal(forecast.holdingBy.stage, "tail");
  assert.equal(forecast.holdingBy.kind, "source");
  assert.equal(forecast.holdingBy.segment, segment);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 20);
  assert.equal(forecast.holdingBy.sourcePlanned, true);
}

test("a torrent piece of the tail does not queue behind the plan", () => {
  assertHeldByTailPlan(predictPlaybackReadiness(tailPlannedScene()), 2);
});

test("the tail pieces after a partly planned torrent piece do not queue behind its plan", () => {
  // Torrent pieces of 4 bytes: bytes 8 to 12 are one, partly planned; #3 reads the 40 bytes after it, with no plan.
  const state = tailPlannedScene();
  state.durationSeconds = 16;
  Object.assign(state.sources[0], { fileLength: 52, pieceLength: 4 });
  state.tracks[0].segments.push({ index: 3, startSeconds: 12, endSeconds: 16,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: 12, end: 52 }] }] });
  state.tracks[0].tailSegments.push(state.tracks[0].segments[3]);

  assertHeldByTailPlan(predictPlaybackReadiness(state), 2);
});

test("a partly planned torrent piece of the tail whose other bytes come last is not said as planned", () => {
  // Bytes 8 to 12 are one torrent piece: 8 to 10 planned at 10 s, 10 to 12 at 0.1 bytes per second, so at 20 s.
  const state = tailPlannedScene();
  state.sources[0].pieceLength = 4;
  state.sources[0].downloadForecast.ranges[0].availableAt = state.now + 10_000;
  state.sources[0].downloadRateReadings = [{ at: state.now, value: 0.1 }];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 8);
  assert.equal(forecast.holdingBy.stage, "tail");
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 20);
  assert.equal(forecast.holdingBy.sourcePlanned, false);
});

test("a held torrent piece of the tail waits for no time stated for it", () => {
  const state = tailPlannedScene();
  state.sources[0].residence = [{ start: 0, end: 12, location: "memory" }];
  const unstated = structuredClone(state.sources[0]);
  unstated.downloadForecast.ranges = [];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds,
    predictPlaybackReadiness({ ...state, sources: [unstated] }).delaySeconds);
  assert.notEqual(forecast.holdingBy?.sourcePlanned, true);
});

/** The scene with `plannedBytes` stated by each of its sources, counted `countedSecondsAgo` before the forecast's moment. */
function countPlanned(state, plannedBytes, countedSecondsAgo = 0) {
  for (const source of state.sources) {
    Object.assign(source.downloadForecast, { plannedBytes, measuredAt: state.now - countedSecondsAgo * 1000 });
  }
  return state;
}

/** The piece that holds the start, with when its source bytes come and whether a plan says so. */
function assertHeldBySource(forecast, delaySeconds, sourceArrivalSeconds, sourcePlanned) {
  assert.equal(forecast.delaySeconds, delaySeconds, forecast.reason);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, sourceArrivalSeconds);
  assert.equal(forecast.holdingBy.sourcePlanned, sourcePlanned);
}

for (const [how, ranges] of [["two ranges", [[4, 6], [6, 8]]], ["one range", [[4, 8]]]]) {
  test(`the bytes with no plan are downloaded after the planned ones, the piece reading them as ${how}`, () => {
      const state = countPlanned(partlyPlannedScene({ plannedAt: 0.5, reserveSeconds: 4 }), 2);
      secondPieceReads(state, ...ranges);

      const forecast = predictPlaybackReadiness(state);

      assertHeldBySource(forecast, 3, 1, false);
      assert.equal(forecast.holdingBy.segment, 1);
      assert.equal(forecast.holdingBy.kind, "production");
    });
}

// Nothing is planned in the source: the 8 planned bytes are for another file or viewer of its torrent, and take 2 s.
for (const [counted, countedSecondsAgo, delaySeconds, arrival] of [["at the forecast's moment", 0, 5, 3],
  ["1 s before the forecast's moment", 1, 4, 2], ["1 s after the forecast's moment", -1, 6, 4]]) {
  test(`bytes planned for others, counted ${counted}, are downloaded first`, () => {
    const state = countPlanned(partlyPlannedScene({ reserveSeconds: 4 }), 8, countedSecondsAgo);

    assertHeldBySource(predictPlaybackReadiness(state), delaySeconds, arrival, false);
  });
}

test("planned bytes whose time at the measured rate has already passed leave the download to begin at the forecast's moment",
  () => {
    const state = countPlanned(partlyPlannedScene({ reserveSeconds: 4 }), 8, 3);

    assertHeldBySource(predictPlaybackReadiness(state), 3, 1, false);
  });

test("the planned bytes of one download service do not delay the download of another", () => {
  const state = twoSourcesScene("second", { plannedAt: 0.5, reserveSeconds: 4 });
  state.sources[0].downloadForecast.plannedBytes = 8;

  assertHeldBySource(predictPlaybackReadiness(state), 2.5, 0.5, true);
});

for (const [who, stating] of [["both files", ["source", "second"]], ["the first file alone", ["source"]],
  ["the second file alone", ["second"]]]) {
  test(`two files of one torrent carry the planned bytes once, stated by ${who}`, () => {
    const state = twoSourcesScene("source", { plannedAt: 0.5, reserveSeconds: 4 });
    for (const source of state.sources.filter(({ id }) => stating.includes(id))) source.downloadForecast.plannedBytes = 8;

    assertHeldBySource(predictPlaybackReadiness(state), 4.5, 2.5, false);
  });
}

for (const [first, second] of [[8, 4], [4, 8]]) {
  test(`of two files of one torrent that state ${first} and ${second} planned bytes, the larger count is charged`, () => {
    const state = twoSourcesScene("source", { plannedAt: 0.5, reserveSeconds: 4 });
    state.sources[0].downloadForecast.plannedBytes = first;
    state.sources[1].downloadForecast.plannedBytes = second;

    assertHeldBySource(predictPlaybackReadiness(state), 4.5, 2.5, false);
  });
}

test("the planned bytes are priced at the rate of the near window, not at the tail's", () => {
  const state = countPlanned(partlyPlannedScene({ reserveSeconds: 4 }), 8);
  state.sources[0].tailRateReadings = [{ at: state.now, value: 1 }];

  assertHeldBySource(predictPlaybackReadiness(state), 5, 3, false);
});

/** The film of 12 s with #2 in the tail reading bytes 8 to 12 with no plan, at 0.25 bytes a second. */
function tailMissingScene(plannedBytes) {
  const state = tailPlannedScene();
  state.sources[0].downloadForecast.ranges = [];
  state.sources[0].downloadRateReadings = [{ at: state.now, value: 0.25 }];
  return countPlanned(state, plannedBytes);
}

test("the tail's download waits for no planned bytes when none is counted", () => {
  const forecast = predictPlaybackReadiness(tailMissingScene(0));

  assert.equal(forecast.holdingBy.stage, "tail");
  assertHeldBySource(forecast, 4, 16, false);
});

test("the tail's download begins after the planned bytes", () => {
  const forecast = predictPlaybackReadiness(tailMissingScene(8));

  assert.equal(forecast.holdingBy.stage, "tail");
  assertHeldBySource(forecast, 36, 48, false);
});

test("the planned bytes are downloaded once before both the near window and the tail", () => {
  // #1 reads bytes 4 to 8 with no plan as well: after the 32 s of the planned bytes come its 16 s and then the tail's.
  const state = tailMissingScene(8);
  state.sources[0].residence = [{ start: 0, end: 4, location: "memory" }];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.holdingBy.stage, "tail");
  assertHeldBySource(forecast, 52, 64, false);
});

// The near window's bytes are held, so nothing there asks for the recent rate, and the tail has the session's one.
test("planned bytes of a source whose recent rate is zero leave the tail to begin at the forecast's moment", () => {
  const state = tailMissingScene(8);
  state.sources[0].downloadRateReadings = [{ at: state.now, value: 0 }];
  state.sources[0].tailRateReadings = [{ at: state.now, value: 0.25 }];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.holdingBy?.stage, "tail", forecast.reason);
  assertHeldBySource(forecast, 4, 16, false);
});

test("planned bytes do not delay the piece they are planned for", () => {
  const state = countPlanned(partlyPlannedScene({ plannedAt: 0.5, plannedEnd: 8, reserveSeconds: 4 }), 40);

  assertHeldBySource(predictPlaybackReadiness(state), 2.5, 0.5, true);
});

test("planned bytes do not delay the torrent piece of the tail they are planned for", () => {
  const state = tailPlannedScene();
  state.sources[0].downloadForecast.ranges[0].end = 12;

  assertHeldByTailPlan(predictPlaybackReadiness(countPlanned(state, 120)), 2);
});

/** Bytes 4 to 8 of #1 take 1 s from the forecast's moment: nothing is charged before them. */
function assertNothingCharged(facts, message) {
  const state = partlyPlannedScene({ reserveSeconds: 4 });
  Object.assign(state.sources[0].downloadForecast, facts(state.now));

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.delaySeconds, 3, message);
  assert.equal(forecast.holdingBy.sourceArrivalSeconds, 1, message);
}

test("a count of planned bytes that is missing, zero or no safe integer of 0 or more charges nothing", () => {
  for (const plannedBytes of [undefined, null, -1, Number.NaN, "8", 1.5, 2 ** 53]) {
    assertNothingCharged(() => ({ plannedBytes }), `plannedBytes ${typeof plannedBytes} ${plannedBytes}`);
  }
  // Nothing is counted, so the moment of the count, here 1 s ahead, is not where a download begins.
  assertNothingCharged(now => ({ plannedBytes: 0, measuredAt: now + 1000 }), "plannedBytes 0");
});

test("planned bytes with no finite moment of their count charge nothing", () => {
  for (const measuredAt of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, "10000"]) {
    assertNothingCharged(() => ({ plannedBytes: 8, measuredAt }), `measuredAt ${typeof measuredAt} ${measuredAt}`);
  }
});

test("a source with no delivering peer refuses missing bytes whatever is planned", () => {
  const state = countPlanned(partlyPlannedScene(), 8);
  state.sources[0].hasDeliveringPeer = false;

  assert.equal(predictPlaybackReadiness(state).reason, "service-not-advancing");
});

test("planned bytes of a source with no measured rate change neither a plan's wait nor the refusal of missing bytes", () => {
  const unrated = facts => {
    const state = countPlanned(partlyPlannedScene(facts), 8);
    state.sources[0].downloadRateReadings = [];
    return predictPlaybackReadiness(state);
  };

  assert.equal(unrated({ plannedAt: 10, plannedEnd: 8 }).delaySeconds, 9);
  assert.equal(unrated().reason, "download-rate-unavailable");
});

test("the move of a plan is measured from the bytes with no plan that come after the planned ones", () => {
  const forecast = predictPlaybackReadiness(countPlanned(partlyPlannedScene({ plannedAt: 10 }), 2));

  assert.deepEqual(forecast.partlyPlanned, { intervals: 1, largestMoveSeconds: 9 });
});

test("a declared map forecast cannot invent an absent future range from download speed", () => {
  const state = input({ reserveSeconds: 0 });
  state.sources[0] = { id: "source", complete: false, residence: [],
    readings: [{ at: state.now, value: 1e9 }], downloadForecast: { ranges: [] } };
  const result = predictPlaybackReadiness(state);
  assert.equal(result.reason, "download-rate-unavailable");
  assert.deepEqual(result.unavailableSource, { sourceId: "source", segmentIndex: 1,
    range: { start: 4, end: 8 }, missing: [{ start: 4, end: 8 }] });
});

test("unmapped source pieces use the measured torrent download rate in media order", () => {
  const state = input({ reserveSeconds: 0 });
  state.tracks[0].readySegmentIndices = [];
  state.sources[0] = {
    id: "source",
    complete: false,
    fileOffset: 0,
    fileLength: 8,
    pieceLength: 4,
    residence: [],
    downloadForecast: { ranges: [] },
    downloadRateReadings: { count: 1, lastAt: state.now, lastValue: 4, meanValue: 4, spanSeconds: 0 }
  };

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.equal(forecast.delaySeconds, 4);
});

test("source files from one torrent share its measured download service", () => {
  const state = input({ reserveSeconds: 0 });
  state.bufferedAheadSeconds = 4;
  state.tracks[0].readySegmentIndices = [0];
  state.requiredAudio = true;
  state.tracks[0].sourceIds = ["video-source"];
  state.tracks[0].segments[1].sourceInputs = [
    { sourceId: "video-source", ranges: [{ start: 4, end: 8 }] }
  ];
  const audioTrack = {
    ...state.tracks[0],
    id: "audio",
    sourceIds: ["audio-source"],
    ...packetRunFacts(),
    segments: state.tracks[0].segments.map((segment, index) => ({
      ...segment,
      sourceInputs: index === 1 ? [{ sourceId: "audio-source", ranges: [{ start: 0, end: 4 }] }] : []
    }))
  };
  state.tracks.push(audioTrack);
  const readings = { count: 1, lastAt: state.now, lastValue: 1, meanValue: 1, spanSeconds: 0 };
  state.sources = [
    { id: "video-source", serviceKey: "torrent", complete: false, fileOffset: 0,
      fileLength: 8, pieceLength: 4, residence: [], downloadForecast: { ranges: [] },
      downloadRateReadings: readings },
    { id: "audio-source", serviceKey: "torrent", complete: false, fileOffset: 8,
      fileLength: 8, pieceLength: 4, residence: [], downloadForecast: { ranges: [] },
      downloadRateReadings: readings }
  ];

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.reason, "minimum-safe-delay");
  const sharedDelay = forecast.delaySeconds;
  state.sources[1].serviceKey = "another-torrent";
  const separateDelay = predictPlaybackReadiness(state).delaySeconds;
  assert.ok(sharedDelay > separateDelay);
});

test("an unmapped source piece stays unknown without positive measured download service", () => {
  const state = input();
  state.sources[0] = {
    id: "source",
    complete: false,
    fileOffset: 0,
    fileLength: 8,
    pieceLength: 4,
    residence: [],
    downloadForecast: { ranges: [] },
    downloadRateReadings: { count: 1, lastAt: state.now, lastValue: 0, meanValue: 0, spanSeconds: 0 }
  };

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "service-not-advancing");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.firstRequiredSegmentsSeconds ?? null, null,
    "an unavailable first required segment has an unknown arrival time, not zero seconds");
});

test("overlapping unordered arrivals preserve the latest required byte and ignore unrelated arrivals", () => {
  const state = input({ reserveSeconds: 0 });
  state.sources[0] = { id: "source", complete: false, residence: [], readings: [],
    downloadForecast: { ranges: [
      { start: 7, end: 8, availableAt: state.now + 3000 },
      { start: 0, end: 6, availableAt: state.now + 1000 },
      { start: 5, end: 7, availableAt: state.now + 2000 },
      { start: 100, end: 200, availableAt: state.now + 90000 }
    ] } };
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 2);
  state.sources[0].downloadForecast.ranges[2].end = 6;
  assert.deepEqual(predictPlaybackReadiness(state).unavailableSource.missing, [{ start: 6, end: 7 }]);
});

test("an unmapped segment uses file density only to estimate source work", () => {
  const state = input({ reserveSeconds: 8 });
  state.sources[0] = { id: "source", complete: false, bytesPerMediaSecond: 1,
    fileLength: 8, readings: [{ at: state.now, value: 2 }],
    residence: [{ start: 0, end: 4, location: "disk" }] };
  delete state.tracks[0].segments[1].sourceInputs;
  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.reason, "download-rate-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableSource.sourceId, "source");
  assert.equal(forecast.unavailableSource.segmentIndex, 1);
  assert.equal(forecast.unavailableSource.estimatedBytes, 2);
});

test("an unmapped segment without file density remains explicitly unavailable", () => {
  const state = input({ reserveSeconds: 0 });
  state.sources[0] = { id: "source", complete: false, readings: [], residence: [],
    downloadRateReadings: [{ at: state.now - 1_000, value: 1 }, { at: state.now, value: 1 }] };
  delete state.tracks[0].segments[1].sourceInputs;

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "source-input-ranges-unavailable");
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.unavailableSource.segmentIndex, 1);
});

test("a missing source residence range does not reduce the density estimate", () => {
  const state = input({ reserveSeconds: 8 });
  state.sources[0] = { id: "source", complete: false, bytesPerMediaSecond: 1, fileLength: 8,
    residence: [{ start: 0, end: 8, location: "missing" }] };
  delete state.tracks[0].segments[1].sourceInputs;

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.reason, "download-rate-unavailable");
  assert.equal(forecast.unavailableSource.estimatedBytes, 4);
});

test("unmapped near source work is charged at the measured download rate", () => {
  const state = input({ reserveSeconds: 0 });
  state.sources[0] = { id: "source", complete: false, fileLength: 8, bytesPerMediaSecond: 1,
    residence: [], downloadRateReadings: [{ at: state.now - 1_000, value: 1 },
      { at: state.now, value: 1 }] };
  delete state.tracks[0].segments[1].sourceInputs;
  const slow = predictPlaybackReadiness(state);
  state.sources[0].downloadRateReadings = [{ at: state.now - 1_000, value: 100 },
    { at: state.now, value: 100 }];
  const fast = predictPlaybackReadiness(state);
  assert.ok(Number.isFinite(slow.delaySeconds));
  assert.ok(Number.isFinite(fast.delaySeconds));
  assert.ok(slow.delaySeconds > fast.delaySeconds);
});

test("unresolved source ranges identify the known cold-open, URL, and seek targets", () => {
  const cases = [
    { name: "cold open", positionSeconds: 0, segmentIndex: 0, readySegmentIndices: [] },
    { name: "URL time", positionSeconds: 4, segmentIndex: 1, readySegmentIndices: [0] },
    { name: "seek target", positionSeconds: 10, segmentIndex: 2, readySegmentIndices: [0, 1] }
  ];

  for (const scenario of cases) {
    const state = input({ positionSeconds: scenario.positionSeconds, durationSeconds: 12 });
    state.sources[0].complete = false;
    state.tracks[0].segments.push({ index: 2, startSeconds: 8, endSeconds: 12,
      sourceInputs: [{ sourceId: "source", ranges: [{ start: 8, end: 12 }] }] });
    state.tracks[0].readySegmentIndices = scenario.readySegmentIndices;
    delete state.tracks[0].segments[scenario.segmentIndex].sourceInputs;

    const forecast = predictPlaybackReadiness(state);
    assert.equal(forecast.reason, "download-rate-unavailable", scenario.name);
    assert.equal(forecast.unavailableSource.segmentIndex, scenario.segmentIndex, scenario.name);
  }
});

test("an unmapped tail segment beyond the exact near window does not prevent startup", () => {
  const state = input({ lookaheadSeconds: 4, reserveSeconds: 0, bufferedAheadSeconds: 4 });
  state.tracks[0].clientRanges = [{ start: 0, end: 4 }];
  state.sources[0] = { id: "source", complete: false, fileLength: 8, bytesPerMediaSecond: 1,
    residence: [{ start: 0, end: 8, location: "disk" }] };
  const segment = state.tracks[0].segments[1];
  delete segment.sourceInputs;

  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.ready, true);
  assert.equal(forecast.reason, "trajectory-safe-now");
});

test("the suffix estimate charges aggregate source work at the measured torrent rate", () => {
  const build = rate => {
    const segments = Array.from({ length: 30 }, (_, index) => ({ index, startSeconds: index * 4,
      endSeconds: (index + 1) * 4, sourceInputs: [{ sourceId: "source",
        ranges: [{ start: index * 4, end: (index + 1) * 4 }] }] }));
    return input({ durationSeconds: 120, bufferedAheadSeconds: 4, reserveSeconds: 4, lookaheadSeconds: 4,
      sources: [{ id: "source", complete: false, fileLength: 120, bytesPerMediaSecond: 1,
        residence: [], downloadRateReadings: [{ at: 9_000, value: rate }, { at: 10_000, value: rate }] }],
      tracks: [{ ...input().tracks[0], durationSeconds: 120, segmentCount: segments.length, segments,
        readySegmentIndices: [0], segmentSizesBytes: new Map([[0, 40]]) }] });
  };
  const fast = predictPlaybackReadiness(build(100));
  const slow = predictPlaybackReadiness(build(0.1));
  assert.equal(fast.ready, true);
  assert.equal(fast.reason, "trajectory-safe-now");
  assert.equal(slow.ready, false);
  assert.ok(slow.delaySeconds > 1_000);
});

test("an unmapped near segment beyond the visible buffer and reserve does not prevent startup", () => {
  const segments = Array.from({ length: 30 }, (_, index) => ({ index, startSeconds: index * 4,
    endSeconds: (index + 1) * 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * 4, end: (index + 1) * 4 }] }] }));
  const state = input({ durationSeconds: 120, bufferedAheadSeconds: 104, reserveSeconds: 4, lookaheadSeconds: 120,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: 120, pieceLength: 4,
      residence: [{ start: 0, end: 120, location: "disk" }],
      downloadRateReadings: [{ at: 9_000, value: 100 }, { at: 10_000, value: 100 }] }],
    tracks: [{ ...input().tracks[0], segments, readySegmentIndices: Array.from({ length: 27 }, (_, index) => index),
      segmentSizesBytes: Object.fromEntries(segments.map(({ index }) => [index, 40])),
      clientRanges: [{ start: 0, end: 104 }] }] });
  delete state.tracks[0].segments[28].sourceInputs;

  const forecast = predictPlaybackReadiness(state);
  assert.equal(forecast.ready, true, forecast.reason);
  assert.equal(forecast.reason, "trajectory-safe-now");
});

test("subtracts progress only inside the actual processing run interval", () => {
  const state = input({ reserveSeconds: 0 });
  state.tracks[0].readySegmentIndices = [];
  state.tracks[0].readings = [{ at: state.now, value: 1 }];
  state.tracks[0].processingRanges = [{ start: 0, end: 3 }];
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 2);
  state.tracks[0].processingRanges = [{ start: 40, end: 50 }];
  assert.equal(predictPlaybackReadiness(state).delaySeconds, 5);
});

test("partial or malformed exact inputs cannot omit a required source", () => {
  for (const sourceInputs of [[], [{ sourceId: "source", ranges: null }],
    [{ sourceId: "source", ranges: [null] }]]) {
    const state = input();
    state.sources[0].complete = false;
    state.tracks[0].segments[1].sourceInputs = sourceInputs;
    assert.equal(predictPlaybackReadiness(state).reason, "source-input-ranges-unavailable");
  }
  const state = input();
  state.sources.push({ id: "audio-source", complete: false, readings: [] });
  state.tracks[0].sourceIds.push("audio-source");
  assert.equal(predictPlaybackReadiness(state).reason, "source-input-ranges-unavailable");
});

test("future cuts follow measured track time without inventing a permanent clock gap", () => {
  const state = input({ bufferedAheadSeconds: 3.9, reserveSeconds: 0 });
  state.tracks[0].clientRanges = [{ start: 0, end: 3.9 }];
  state.tracks[0].segments[0].mediaRanges = servedMs([0, 3900]);
  const forecast = predictPlaybackReadiness(state);
  assert.notEqual(forecast.reason, "no-safe-start-found");
  state.tracks[0].segments[1].mediaRanges = servedMs([4000, 8000]);
  state.tracks[0].readySegmentIndices = [0, 1];
  assert.equal(predictPlaybackReadiness(state).reason, "media-continuity-unavailable");
});

test("a continuity refusal names the track and both edges of the hole", () => {
  // torrent-tv/meta#105: the refusal did not say which track stopped where,
  // so its field occurrences could not be told apart.
  const delivered = input({ bufferedAheadSeconds: 3.9, reserveSeconds: 0 });
  delivered.tracks[0].clientRanges = [{ start: 0, end: 3.9 }];
  delivered.tracks[0].segments[0].mediaRanges = servedMs([0, 3900]);
  delivered.tracks[0].segments[1].mediaRanges = servedMs([4000, 8000]);
  delivered.tracks[0].readySegmentIndices = [0, 1];
  const refused = predictPlaybackReadiness(delivered);
  assert.equal(refused.reason, "media-continuity-unavailable");
  // The page's 3.9 s is read as every time it can denote, 3 µs wider.
  assert.deepEqual(refused.discontinuity,
    { trackId: "video", segmentIndex: 1, contiguousEndSeconds: 3.900003, rangeStartSeconds: 4 });

  const held = input({ bufferedAheadSeconds: 3, reserveSeconds: 0 });
  held.tracks[0].clientRanges = [{ start: 0, end: 3 }, { start: 4, end: 8 }];
  held.tracks[0].segments[0].mediaRanges = servedMs([0, 3000]);
  held.tracks[0].segments[1].mediaRanges = servedMs([4000, 8000]);
  held.tracks[0].readySegmentIndices = [0, 1];
  const stops = predictPlaybackReadiness(held);
  assert.equal(stops.reason, "media-continuity-unavailable");
  assert.deepEqual(stops.discontinuity,
    { trackId: "video", segmentIndex: null, contiguousEndSeconds: 3.000003, rangeStartSeconds: 3.999997,
      trackEndSeconds: 8 });
});

test("a held range is compared with served ticks exactly, not through rounded seconds", () => {
  // 1418768 ticks of 16000 is 88.673 s; as a double the page reports the end
  // of the same media as 88.67299999999999. Measured 2026-10-02: the float
  // comparison called this join a hole.
  const state = input({ durationSeconds: 92.673, reserveSeconds: 0 });
  const piece = (start, end) => ({ timescale: 16000n, ranges: [{ start, end, frame: 672n }] });
  state.tracks[0].clientRanges = [{ start: 0, end: 88.67299999999999 }];
  state.tracks[0].segments = [
    { index: 0, startSeconds: 0, endSeconds: 88.673, mediaRanges: piece(0n, 1418768n) },
    { index: 1, startSeconds: 88.673, endSeconds: 92.673, mediaRanges: piece(1418768n, 1482768n) }
  ];
  state.tracks[0].readySegmentIndices = [0, 1];
  state.tracks[0].segmentSizesBytes = new Map([[0, 40], [1, 40]]);
  const forecast = predictPlaybackReadiness(state);
  assert.notEqual(forecast.reason, "media-continuity-unavailable");
  assert.equal(forecast.preparedSegments, 2);
});

test("a browser range within Chromium's microsecond truncation still holds the piece", () => {
  const state = input({ reserveSeconds: 0 });
  state.tracks[0].segments[0].mediaRanges = servedMs([0, 4000]);
  state.tracks[0].clientRanges = [{ start: 0, end: 4 - 2e-6 }];
  state.tracks[0].readySegmentIndices = [0, 1];
  state.tracks[0].segmentSizesBytes = new Map([[0, 40], [1, 40]]);
  const held = predictPlaybackReadiness(state);
  state.tracks[0].clientRanges = [];
  const absent = predictPlaybackReadiness(state);
  assert.ok(held.delaySeconds < absent.delaySeconds);
});

test("accepts the browser's initial media range when one track starts within its frame slack", () => {
  const state = input({ durationSeconds: 64, bufferedAheadSeconds: 60, requiredAudio: true });
  const segments = Array.from({ length: 16 }, (_, index) => ({
    index,
    startSeconds: index * 4,
    endSeconds: (index + 1) * 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * 4, end: (index + 1) * 4 }] }]
  }));
  const readySegmentIndices = segments.map(({ index }) => index);
  const segmentSizesBytes = new Map(readySegmentIndices.map((index) => [index, 40]));
  state.tracks[0] = {
    ...state.tracks[0],
    processedSeconds: 64,
    clientRanges: [{ start: 1 / 12, end: 60 }],
    segments,
    readySegmentIndices,
    segmentSizesBytes
  };
  state.tracks.push({
    ...state.tracks[0],
    id: "audio",
    clientRanges: [{ start: 0, end: 60 }]
  });

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.bufferedSeconds, 60);
  assert.equal(forecast.ready, true);
  assert.equal(forecast.reason, "trajectory-safe-now");

  state.tracks[0].clientRanges = [{ start: 0.250001, end: 60 }];
  const outsideSlack = predictPlaybackReadiness(state);
  assert.equal(outsideSlack.bufferedSeconds, 0);
  assert.equal(outsideSlack.ready, false);
});

test("accepts a first delivered range within the browser's seek-start tolerance", () => {
  const state = input({ positionSeconds: 900, durationSeconds: 904, bufferedAheadSeconds: 0,
    bufferLimitSeconds: 4, reserveSeconds: 0, lookaheadSeconds: 4 });
  state.tracks[0] = {
    ...state.tracks[0],
    processedSeconds: 900,
    clientRanges: [],
    segments: [{ index: 225, startSeconds: 900, endSeconds: 904, mediaRanges: servedMs([900067, 904000]) }],
    readySegmentIndices: [225],
    segmentSizesBytes: new Map([[225, 40]])
  };

  const forecast = predictPlaybackReadiness(state);

  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.ok(Number.isFinite(forecast.delaySeconds));

  state.tracks[0].segments[0].mediaRanges = servedMs([900251, 904000]);
  assert.equal(predictPlaybackReadiness(state).reason, "media-continuity-unavailable",
    "a real gap beyond the 250 ms seek-start tolerance remains a refusal");
});

test("prices an unread segment just before the seek target within the player's seek tolerance", () => {
  const state = input({ positionSeconds: 8.033, durationSeconds: 16, bufferedAheadSeconds: 0,
    reserveSeconds: 0, lookaheadSeconds: 8 });
  const segments = [0, 1, 2, 3].map(index => ({
    index,
    startSeconds: index * 4,
    endSeconds: (index + 1) * 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * 4, end: (index + 1) * 4 }] }]
  }));
  state.tracks[0] = {
    ...state.tracks[0],
    processedSeconds: 0,
    segments,
    readySegmentIndices: [],
    segmentSizesBytes: new Map([[0, 40], [1, 40], [2, 40], [3, 40]])
  };

  const withBoundary = predictPlaybackReadiness(state);
  const withoutBoundary = predictPlaybackReadiness({
    ...state,
    tracks: [{ ...state.tracks[0], segments: segments.slice(2) }]
  });

  assert.equal(withBoundary.firstRequiredStages[0].segment, 2,
    "the first frame at the target is still in the segment that starts there");
  assert.ok(withBoundary.firstRequiredStages[0].deliveryCompleteSeconds >
    withoutBoundary.firstRequiredStages[0].deliveryCompleteSeconds,
  "the preceding segment requested within the seek tolerance delays the target segment");
  assert.ok(withBoundary.delaySeconds > withoutBoundary.delaySeconds,
    "the timestamp spillover segment is part of the safe-start calculation");
});

test("keeps source-stall reserve in the proxy's prepared timeline, not the capped browser buffer", () => {
  const now = 10_000;
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 12,
    bufferedAheadSeconds: 2,
    bufferLimitSeconds: 4,
    reserveSeconds: 6,
    lookaheadSeconds: 12,
    sources: [{
      id: "source",
      complete: false,
      bytesPerMediaSecond: 1,
      downloadForecast: { ranges: [{ start: 8, end: 10, availableAt: now + 1000 }, { start: 10, end: 12, availableAt: now + 2000 }] }
    }],
    tracks: [{
      id: "video",
      sourceIds: ["source"],
      ...packetRunFacts(),
      processedSeconds: 8,
      bitsPerMediaSecond: 80,
      readings: [{ at: now - 1_000, value: 2 }, { at: now, value: 2 }],
      segments: [
        { index: 0, startSeconds: 0, endSeconds: 2, sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 2 }] }] },
        { index: 1, startSeconds: 2, endSeconds: 4, sourceInputs: [{ sourceId: "source", ranges: [{ start: 2, end: 4 }] }] },
        { index: 2, startSeconds: 4, endSeconds: 6, sourceInputs: [{ sourceId: "source", ranges: [{ start: 4, end: 6 }] }] },
        { index: 3, startSeconds: 6, endSeconds: 8, sourceInputs: [{ sourceId: "source", ranges: [{ start: 6, end: 8 }] }] },
        { index: 4, startSeconds: 8, endSeconds: 10, sourceInputs: [{ sourceId: "source", ranges: [{ start: 8, end: 10 }] }] },
        { index: 5, startSeconds: 10, endSeconds: 12, sourceInputs: [{ sourceId: "source", ranges: [{ start: 10, end: 12 }] }] }
      ],
      readySegmentIndices: [0, 1, 2, 3],
      segmentSizesBytes: new Map([[0, 20], [1, 20], [2, 20], [3, 20], [4, 20], [5, 20]])
    }],
    linkReadings: [{ at: now - 1_000, value: 80_000 }, { at: now, value: 80_000 }]
  });

  assert.equal(forecast.ready, true);
  assert.equal(forecast.reason, "trajectory-safe-now");
  assert.equal(forecast.reserveSeconds, 6);
  assert.equal(forecast.bufferedSeconds, 2);
  assert.equal(forecast.preparedSegments, 4);
});

test("finishes source input before encoding the segment and delivering it", () => {
  const source = {
    id: "source",
    complete: false,
    bytesPerMediaSecond: 1,
    downloadForecast: { ranges: [{ start: 4, end: 8, availableAt: 12_000 }] }
  };
  const track = {
    ...input().tracks[0],
    readings: [{ at: 9_000, value: 10 }, { at: 10_000, value: 10 }]
  };
  const forecast = predictPlaybackReadiness(input({ sources: [source], tracks: [track] }));

  assert.equal(forecast.ready, false);
  // Four source seconds take two seconds to download, then 0.4 to encode.
  assert.ok(Math.abs(forecast.delaySeconds - 2.4) < 1e-8);
});

test("does not produce an ETA without a client-link measurement", () => {
  const forecast = predictPlaybackReadiness(input({ linkReadings: [] }));

  assert.equal(forecast.ready, false);
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.firstRequiredSegmentsSeconds ?? null, null);
  assert.equal(forecast.reason, "link-rate-unavailable");
});

test("rate forecast does not extrapolate acceleration beyond observed service", () => {
  const trend = new RateTrend();
  trend.add(9_000, 2);
  trend.add(10_000, 4);

  const predicted = forecastRate(trend.snapshot(), 10_000, 2);
  assert.equal(predicted, 4);
  assert.equal(forecastRate(trend.snapshot(), 100_000, 2), 4);
});

test("uses each track's own segment boundaries and requires continuous coverage on both tracks", () => {
  const common = input();
  const video = common.tracks[0];
  const audio = {
    id: "audio",
    sourceIds: ["source"],
    ...packetRunFacts(),
    processedSeconds: 2,
    bitsPerMediaSecond: 80,
    readings: [{ at: 9_000, value: 2 }, { at: 10_000, value: 2 }],
    segments: [
      { index: 7, startSeconds: 0, endSeconds: 2 },
      { index: 8, startSeconds: 2, endSeconds: 4 },
      { index: 9, startSeconds: 4, endSeconds: 8 }
    ],
    readySegmentIndices: [7],
    segmentSizesBytes: new Map([[7, 20], [8, 20], [9, 40]])
  };
  video.segmentSizesBytes.set(1, 40);
  const forecast = predictPlaybackReadiness({
    ...common,
    requiredAudio: true,
    tracks: [video, audio]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.ok(forecast.delaySeconds > 0);
  assert.equal(forecast.preparedSegments, 2);
});

test("overlaps independent track processing and serves each released fragment on the shared link", () => {
  const common = input();
  const video = { ...common.tracks[0], readySegmentIndices: [],
    readings: [{ at: 9_000, value: 2 }, { at: 10_000, value: 2 }] };
  const audio = { ...common.tracks[0], id: "audio", readySegmentIndices: [],
    readings: [{ at: 9_000, value: 4 }, { at: 10_000, value: 4 }] };
  const forecast = predictPlaybackReadiness({
    ...common,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: 1, readings: [] }],
    tracks: [video, audio],
    requiredAudio: true,
    linkReadings: [{ at: 9_000, value: 3_200 }, { at: 10_000, value: 3_200 }]
  });

  assert.equal(forecast.firstRequiredSegmentsSeconds, null,
    "the shared schedule reaches delivery, but the page's processing of the fragments is unmeasured");
  assert.equal(forecast.firstRequiredStages[1].deliveryCompleteSeconds, 1.1,
    "the audio fragment is delivered during video processing; the shared link is work-conserving");
});

test("does not start when only one required track has continuous coverage", () => {
  const common = input();
  const audio = {
    id: "audio",
    sourceIds: ["source"],
    ...packetRunFacts(),
    processedSeconds: 0,
    bitsPerMediaSecond: 80,
    readings: [{ at: 9_000, value: 2 }, { at: 10_000, value: 2 }],
    segments: [
      { index: 4, startSeconds: 0, endSeconds: 2 },
      { index: 5, startSeconds: 3, endSeconds: 8 }
    ],
    readySegmentIndices: [4, 5],
    segmentSizesBytes: new Map([[4, 20], [5, 50]])
  };
  const forecast = predictPlaybackReadiness({
    ...common,
    requiredAudio: true,
    tracks: [common.tracks[0], audio]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.delaySeconds, null);
  assert.equal(forecast.reason, "media-continuity-unavailable");
});

test("downloads an overlapping source interval once when two tracks use the same file", () => {
  const now = 10_000;
  const readings = [{ at: now - 1_000, value: 10 }, { at: now, value: 10 }];
  const tracks = [
    {
      id: "video",
      sourceIds: ["shared"],
      ...packetRunFacts(),
      processedSeconds: 2,
      bitsPerMediaSecond: 80,
      readings,
      segments: [
        { index: 0, startSeconds: 0, endSeconds: 2, sourceInputs: [{ sourceId: "shared", ranges: [{ start: 0, end: 2 }] }] },
        { index: 1, startSeconds: 2, endSeconds: 4, sourceInputs: [{ sourceId: "shared", ranges: [{ start: 2, end: 4 }] }] }
      ],
      readySegmentIndices: [0],
      segmentSizesBytes: new Map([[0, 20], [1, 20]])
    },
    {
      id: "audio",
      sourceIds: ["shared"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 11, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "shared", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[11, 40]])
    }
  ];
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 4,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 4,
    reserveSeconds: 4,
    lookaheadSeconds: 4,
    requiredAudio: true,
    sources: [{
      id: "shared",
      complete: false,
      bytesPerMediaSecond: 1,
      downloadForecast: { ranges: [{ start: 0, end: 4, availableAt: now + 2000 }] }
    }],
    tracks,
    linkReadings: [{ at: now - 1_000, value: 10_000 }, { at: now, value: 10_000 }]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  // The full audio input takes 2 s, encoding takes 0.4 s, delivery 0.032 s.
  assert.ok(Math.abs(forecast.delaySeconds - 2.432) < 1e-8);
});

test("downloads sources on separate torrents concurrently", () => {
  const now = 10_000;
  const readings = [{ at: now - 1_000, value: 10 }, { at: now, value: 10 }];
  const tracks = [
    {
      id: "video",
      sourceIds: ["video-source"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 0, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "video-source", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[0, 40]])
    },
    {
      id: "audio",
      sourceIds: ["audio-source"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 7, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "audio-source", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[7, 40]])
    }
  ];
  const downloadForecast = { ranges: [{ start: 0, end: 4, availableAt: now + 2000 }] };
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 4,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 4,
    reserveSeconds: 4,
    lookaheadSeconds: 4,
    requiredAudio: true,
    sources: [
      { id: "video-source", complete: false, downloadForecast },
      { id: "audio-source", complete: false, downloadForecast }
    ],
    tracks,
    linkReadings: [{ at: now - 1_000, value: 10_000 }, { at: now, value: 10_000 }]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  // Both inputs arrive at 2 s, both encode until 2.4 s, two transfers cost 0.064 s.
  assert.ok(Math.abs(forecast.delaySeconds - 2.464) < 1e-8);
});

test("shared torrent scheduling retains distinct video and audio file arrival times", () => {
  const now = 10_000;
  const readings = [{ at: now - 1_000, value: 10 }, { at: now, value: 10 }];
  const tracks = [
    {
      id: "video",
      sourceIds: ["torrent:video-file"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 0, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "torrent:video-file", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[0, 40]])
    },
    {
      id: "audio",
      sourceIds: ["torrent:audio-file"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 7, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "torrent:audio-file", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[7, 40]])
    }
  ];
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 4,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 4,
    reserveSeconds: 4,
    lookaheadSeconds: 4,
    requiredAudio: true,
    sources: [
      {
        id: "torrent:video-file",
        serviceId: "torrent",
        complete: false,
        bytesPerMediaSecond: 1,
        downloadForecast: { ranges: [{ start: 0, end: 4, availableAt: now + 2000 }] }
      },
      {
        id: "torrent:audio-file",
        serviceId: "torrent",
        complete: false,
        bytesPerMediaSecond: 1,
        downloadForecast: { ranges: [{ start: 0, end: 4, availableAt: now + 4000 }] }
      }
    ],
    tracks,
    linkReadings: [{ at: now - 1_000, value: 10_000 }, { at: now, value: 10_000 }]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  // The shared source service takes 4 s, followed by 0.4 s encode and 0.032 s transfer.
  assert.ok(Math.abs(forecast.delaySeconds - 4.432) < 1e-8);
});

test("does not invent future encode acceleration to start an unsustainable output", () => {
  const now = 1_000;
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 8,
    bufferedAheadSeconds: 4,
    bufferLimitSeconds: 8,
    reserveSeconds: 1,
    lookaheadSeconds: 4,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: 1, readings: [] }],
    tracks: [{
      id: "video",
      sourceIds: ["source"],
      ...packetRunFacts(),
      processedSeconds: 4,
      bitsPerMediaSecond: 2,
      readings: [{ at: 0, value: 0.1 }, { at: now, value: 0.15 }],
      segments: [
        { index: 0, startSeconds: 0, endSeconds: 4 },
        { index: 1, startSeconds: 4, endSeconds: 6 },
        { index: 2, startSeconds: 6, endSeconds: 8 }
      ],
      readySegmentIndices: [0],
      segmentSizesBytes: new Map([[0, 1], [1, 1], [2, 1]])
    }],
    linkReadings: [{ at: 0, value: 105.3 }, { at: now, value: 100 }]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "minimum-safe-delay");
  // The first service bottleneck sets the tail completion; fast transfer overlaps processing.
  const rate = 2 / (1 / 0.1 + 1 / 0.15);
  assert.ok(Math.abs(forecast.delaySeconds - (4 / rate - 8 + 1)) < 1e-8,
    `expected measured-service bound, got ${forecast.delaySeconds}`);
});

test("a faster old probe cannot turn positive delivery into a permanent zero rate", () => {
  const trend = new RateTrend(120);
  trend.add(0, 112_400_000);
  trend.add(66_757, 37_640_000);
  assert.equal(forecastRate(trend.snapshot(), 20 * 60_000, 1443.97), 37_640_000);
  assert.equal(trend.add(66_757, 37_640_000), false);
});

test("the measurement window retains one boundary sample and discards older history", () => {
  const trend = new RateTrend(2);
  trend.add(0, 100);
  trend.add(1_000, 40);
  trend.add(4_000, 20);
  assert.equal(trend.snapshot().count, 2);
  assert.equal(trend.snapshot().meanValue, 30);
});

function preparedEpisode(bufferLimitSeconds, linkReadings) {
  const durationSeconds = 1443.97;
  const boundaries = [0, 10.01, 18.977, 29.488];
  for (let index = 4; index <= 197; index += 1) {
    boundaries.push(29.488 + (durationSeconds - 29.488) * (index - 3) / 194);
  }
  const segments = boundaries.slice(0, -1).map((startSeconds, index) => ({
    index, startSeconds, endSeconds: boundaries[index + 1]
  }));
  const tracks = [9_257_176.8, 189_000].map((bitsPerMediaSecond, index) => ({
    id: String(index),
    sourceIds: ["source"],
    ...packetRunFacts(),
    processedSeconds: 1437.269,
    bitsPerMediaSecond,
    readings: [],
    segments,
    readySegmentIndices: segments.map(({ index }) => index),
    segmentSizesBytes: new Map(segments.map((segment) => [segment.index,
      (segment.endSeconds - segment.startSeconds) * bitsPerMediaSecond / 8]))
  }));
  return {
    now: 20 * 60_000,
    positionSeconds: 0,
    durationSeconds,
    bufferedAheadSeconds: 19.187,
    bufferLimitSeconds,
    reserveSeconds: 5.674,
    lookaheadSeconds: 120,
    requiredAudio: true,
    sources: [{ id: "source", complete: false, bytesPerMediaSecond: 1, readings: [{ at: 0, value: 0 }] }],
    tracks,
    linkReadings
  };
}

test("starts a prepared episode despite an old declining link measurement", () => {
  const forecast = predictPlaybackReadiness(preparedEpisode(120, [
    { at: 0, value: 112_400_000 }, { at: 66_757, value: 37_640_000 }
  ]));
  assert.equal(forecast.preparedSegments, 394);
  assert.equal(forecast.ready, true);
  assert.equal(forecast.reason, "trajectory-safe-now");
});

test("the measured buffer proves capacity even when the loader reports a smaller target", () => {
  const forecast = predictPlaybackReadiness(preparedEpisode(9.092, [{ at: 0, value: 37_640_000 }]));
  assert.equal(forecast.ready, true);
});

test("a measured source stop is not replaced by hypothetical future recovery", () => {
  const forecast = predictPlaybackReadiness(input({ sources: [{
    id: "source", complete: false, bytesPerMediaSecond: 1,
    readings: [{ at: 9_000, value: 10 }, { at: 10_000, value: 0 }]
  }] }));
  assert.equal(forecast.ready, false);
  assert.equal(forecast.delaySeconds, null);
});

test("pieces already played and never read change no answer, so they are not planned again", () => {
  // The forecast runs on every poll of a waiting viewer; converting the whole
  // film before dropping what was played held the proxy's main thread for
  // seconds after a seek back (torrent-tv/meta#178). Dropping them must not
  // move the answer.
  const now = 10_000;
  const segments = Array.from({ length: 60 }, (_, index) => ({
    index, startSeconds: index * 4, endSeconds: (index + 1) * 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * 4, end: (index + 1) * 4 }] }]
  }));
  const state = (pieces) => ({
    now, positionSeconds: 150, durationSeconds: 240, bufferedAheadSeconds: 2, bufferLimitSeconds: 120,
    reserveSeconds: 4, lookaheadSeconds: 120,
    sources: [{ id: "source", complete: false, fileOffset: 0, fileLength: 240, pieceLength: 8,
      residence: [{ location: "disk", start: 0, end: 160 }],
      downloadRateReadings: [{ at: now - 1_000, value: 2 }, { at: now, value: 2 }] }],
    tracks: [{ id: "video", sourceIds: ["source"], processedSeconds: 152, ...packetRunFacts(), bitsPerMediaSecond: 80,
      readings: [{ at: now - 1_000, value: 1.5 }, { at: now, value: 1.5 }], segments: pieces,
      readySegmentIndices: [10, 37, 38], segmentSizesBytes: new Map([[10, 50], [37, 40], [38, 40]]) }],
    linkReadings: [{ at: now - 1_000, value: 320 }, { at: now, value: 320 }]
  });
  const everything = predictPlaybackReadiness(state(segments));
  const withoutPlayed = predictPlaybackReadiness(state(segments.filter(({ index, endSeconds }) =>
    index === 0 || index === 10 || endSeconds > 150)));
  assert.equal(everything.reason, "minimum-safe-delay");
  assert.deepEqual(withoutPlayed, everything);
});

test("a track's time geometry kept between polls is the one worked out anew", () => {
  // Gathering every remaining piece's edges for the timescale and placing each
  // on the page's clock on every poll was about 3 s of Home Assistant's main
  // thread in 15 minutes (torrent-tv/meta#178).
  const state = input({ durationSeconds: 12 });
  const [first] = state.tracks[0].segments;
  state.tracks[0].segments = [first,
    { index: 1, startSeconds: 4, endSeconds: 6, sourceInputs: first.sourceInputs },
    { index: 2, startSeconds: 6, endSeconds: 8, sourceInputs: first.sourceInputs },
    { index: 3, startSeconds: 8, endSeconds: 12, sourceInputs: first.sourceInputs, mediaRanges: servedMs([8001, 12001]) }];
  first.mediaRanges = servedMs([42, 4042]);
  state.tracks[0].readySegmentIndices = [0, 3];
  state.tracks[0].segmentSizesBytes = new Map([[0, 40], [3, 40]]);
  state.tracks[0].clientRanges = [{ start: 0, end: 0.5 }];
  const geometry = {};
  const poll = (change) => {
    change?.(state);
    const anew = {};
    const answer = predictPlaybackReadiness({ ...state, tracks: state.tracks.map(track => ({ ...track, geometry })) });
    assert.deepEqual(answer, predictPlaybackReadiness({ ...state, tracks: state.tracks.map(track => ({ ...track, geometry: anew })) }));
    assert.deepEqual(answer, predictPlaybackReadiness(state));
    assert.deepEqual(geometry.placed, anew.placed);
    return geometry.placed;
  };
  const placed = poll();
  assert.equal(poll(), placed, "the same pieces, timescale and clock: the placement is the one kept");
  poll(s => { s.positionSeconds = 0.1; });
  poll(s => { s.tracks[0].clockOffsetSeconds = -0.042; });
  poll(s => { s.tracks[0].clockOffsetSeconds = -0.5; });
  poll(s => { s.tracks[0].clockOffsetSeconds = -0.25; });
  poll(s => { s.tracks[0].segments[3].mediaRanges = servedMs([8003, 12003]); });
  poll(s => { s.tracks[0].segments[2].endSeconds = 7.5; });
  poll(s => { s.tracks[0].segments[3].startSeconds = 7.5; });
  poll(s => { s.tracks[0].segments[1].index = 5; });
  poll(s => { s.bufferedAheadSeconds = 0.30000000000000004; });
});

test("a near piece whose inputs are told again keeps its times, and is read with its new inputs", () => {
  // The download map tells a piece's torrent inputs again, and the piece is a
  // new object with the same times: in r37 most polls placed every piece of the
  // film again (torrent-tv/meta#178).
  const state = input({ durationSeconds: 12, lookaheadSeconds: 12 });
  const [first] = state.tracks[0].segments;
  first.mediaRanges = servedMs([42, 4042]);
  state.tracks[0].segments = [first,
    { index: 1, startSeconds: 4, endSeconds: 8, sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 4 }] }] },
    { index: 2, startSeconds: 8, endSeconds: 12, sourceInputs: [{ sourceId: "source", ranges: [{ start: 0, end: 4 }] }] }];
  state.tracks[0].clientRanges = [{ start: 0, end: 0.5 }];
  Object.assign(state.sources[0], { complete: false, fileOffset: 0, fileLength: 100, pieceLength: 4,
    residence: [{ location: "memory", start: 0, end: 5 }],
    downloadRateReadings: [{ at: state.now - 1_000, value: 1 }, { at: state.now, value: 1 }] });
  const geometry = {};
  const kept = () => predictPlaybackReadiness({ ...state, tracks: state.tracks.map(track => ({ ...track, geometry })) });
  const before = kept();
  const times = geometry.placed;
  state.tracks[0].segments[2] = { ...state.tracks[0].segments[2], sourceInputs: [{ sourceId: "source", ranges: [{ start: 60, end: 64 }] }] };
  const after = kept();
  assert.equal(geometry.placed, times, "the times are the ones kept");
  assert.notDeepEqual(after, before, "bytes not held yet move the answer");
  assert.deepEqual(after, predictPlaybackReadiness(state));
});

test("a forecast time already past does not make missing bytes held", () => {
  // 2.99.11 read a stale arrival as `max(0, at - now)`: a piece forecast to
  // come, whose peer then stopped, counted as held (torrent-tv/meta#178).
  const now = 10_000;
  const readings = [{ at: now - 1_000, value: 10 }, { at: now, value: 10 }];
  const forecast = predictPlaybackReadiness({
    now,
    positionSeconds: 0,
    durationSeconds: 4,
    bufferedAheadSeconds: 0,
    bufferLimitSeconds: 4,
    reserveSeconds: 4,
    lookaheadSeconds: 4,
    requiredAudio: false,
    sources: [{
      id: "shared",
      complete: false,
      bytesPerMediaSecond: 1,
      downloadForecast: { ranges: [{ start: 0, end: 4, availableAt: now - 1000 }] }
    }],
    tracks: [{
      id: "video",
      sourceIds: ["shared"],
      ...packetRunFacts(),
      processedSeconds: 0,
      bitsPerMediaSecond: 80,
      readings,
      segments: [{ index: 0, startSeconds: 0, endSeconds: 4, sourceInputs: [{ sourceId: "shared", ranges: [{ start: 0, end: 4 }] }] }],
      readySegmentIndices: [],
      segmentSizesBytes: new Map([[0, 40]])
    }],
    linkReadings: [{ at: now - 1_000, value: 10_000 }, { at: now, value: 10_000 }]
  });

  assert.equal(forecast.ready, false);
  assert.equal(forecast.reason, "download-rate-unavailable");
});

// THE BROWSER'S PROCESSING OF EACH FRAGMENT (torrent-tv/meta#260). The page
// reports, per track, its fragment samples (`fragmentService[track]`) and, for
// the whole page, its append samples (`appendService`); the forecast charges
// each fragment its bytes times the track's measured seconds per byte after
// its delivery, and the track's next request waits for it.

const UNMEASURED_PROCESSING = "browser-processing-unmeasured";

/**
 * The page's samples of one buffered fragment of `bytes` whose parse and
 * append took `workMs` together: `workMs / bytes` ms per byte. Its sequence
 * is not one the forecasts below schedule.
 */
function browserSamples(bytes, workMs, { usable = true } = {}) {
  const fragmentId = "main:0:0:99:396:";
  const empty = { samples: [] };
  return {
    fragmentService: { init: empty, media: { samples: [{ bytes, elapsedMs: workMs, ageMs: 0, fragmentId,
      fragmentSequence: 99, partIndex: null, fragmentStartSeconds: 396,
      eventAgesMs: { loadEnd: workMs, parseStart: workMs, parseEnd: workMs / 2,
        bufferingEnd: usable ? 0 : null } }] } },
    browserAppends: { video: { init: empty, media: { samples: [{ bytes, elapsedMs: workMs, ageMs: 0, fragmentId,
      fragmentSequence: 99, partIndex: null, fragmentStartSeconds: 396, executeMs: workMs / 2 }] } },
    audio: { init: empty, media: empty } }
  };
}

/** One track of ready one-second pieces of `bytes` each over a link of 8 bit/s: one second per byte. */
function readyTrack(id, count, bytes, samples = {}) {
  const segments = Array.from({ length: count }, (_, index) => ({ index, startSeconds: index,
    endSeconds: index + 1 }));
  return { id, sourceIds: ["source"], processedSeconds: count, bitsPerMediaSecond: bytes * 8,
    readings: [{ at: 10_000, value: 1 }], segments, readySegmentIndices: segments.map(({ index }) => index),
    segmentSizesBytes: new Map(segments.map(({ index }) => [index, bytes])), ...samples };
}

function readyFilm(tracks) {
  const durationSeconds = tracks[0].segments.length;
  return input({ durationSeconds, bufferLimitSeconds: durationSeconds, lookaheadSeconds: durationSeconds,
    reserveSeconds: 0, requiredAudio: tracks.length === 2,
    sources: [{ id: "source", complete: true }], tracks,
    linkReadings: [{ at: 10_000, value: 8 }] });
}

function near(actual, expected, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9, `${label}: ${actual}, expected ${expected}`);
}

test("a fragment is in the page at its delivery plus its processing, each counted once", () => {
  // 2 bytes over 8 bit/s: delivered at 2 s; 0.5 s per byte measured: 1 s of processing.
  const film = readyFilm([readyTrack("video", 1, 2, browserSamples(2, 1000))]);
  film.tracks[0].segments[0].endSeconds = 4;
  film.durationSeconds = 4;

  const first = predictPlaybackReadiness(film).firstRequiredStages[0];

  near(first.deliveryCompleteSeconds, 2, "delivery");
  near(first.browserProcessingSeconds, 1, "processing");
  near(first.completionSeconds, 3, "completion");
});

test("the start waits for the processing of the first fragment", () => {
  const film = readyFilm([readyTrack("video", 1, 2, browserSamples(2, 1000))]);
  film.tracks[0].segments[0].endSeconds = 4;
  film.durationSeconds = 4;

  near(predictPlaybackReadiness(film).delaySeconds, 3, "delay");
});

test("a track's next fragment is requested only after the previous one is processed", () => {
  // Two one-second pieces of 1 byte: 1 s of transfer and 0.5 s of processing
  // each. The second is requested at 1.5 s, delivered at 2.5 s and in the page
  // at 3 s, against the 1 s of film before it.
  const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 2, 1, browserSamples(2, 1000))]));

  assert.equal(forecast.holdingBy.kind, "delivery");
  assert.equal(forecast.holdingBy.segment, 1, "the second fragment holds the start");
  near(forecast.holdingBy.atSeconds, 3, "second completion");
  near(forecast.holdingBy.aheadSeconds, 1, "film before the second");
  near(forecast.firstRequiredStages[0].completionSeconds, 1.5, "first completion");
});

test("the start delay counts each fragment's processing before the next request", () => {
  const measured = predictPlaybackReadiness(readyFilm([readyTrack("video", 2, 1, browserSamples(2, 1000))]));
  const unmeasured = predictPlaybackReadiness(readyFilm([readyTrack("video", 2, 1)]));

  near(unmeasured.delaySeconds, 1, "without the term");
  near(measured.delaySeconds, 2, "with the term: 3 s against 1 s of film");
});

test("the other track uses the link while a fragment is processed", () => {
  const samples = browserSamples(2, 1000);
  const picture = readyTrack("video", 1, 1, samples);
  const sound = readyTrack("audio", 1, 1, { fragmentService: { init: { samples: [] }, media: { samples: [] } },
    browserAppends: samples.browserAppends });

  const [video, audio] = predictPlaybackReadiness(readyFilm([picture, sound])).firstRequiredStages;

  near(video.completionSeconds, 1.5, "the picture is processed for 0.5 s after its delivery at 1 s");
  near(audio.deliveryCompleteSeconds, 2, "the sound is delivered right after the picture, not after its processing");
});

function unmeasuredFilm(samples) {
  const sound = { fragmentService: { init: { samples: [] }, media: { samples: [] } },
    browserAppends: samples.browserAppends };
  return readyFilm([readyTrack("video", 2, 1, samples), readyTrack("audio", 2, 1, samples.browserAppends ? sound : {})]);
}

test("without a usable sample the forecast charges nothing and names each track unmeasured",
  () => {
    const unusable = predictPlaybackReadiness(unmeasuredFilm(browserSamples(2, 1000, { usable: false })));
    const absent = predictPlaybackReadiness(unmeasuredFilm({}));

    assert.equal(unusable.delaySeconds, absent.delaySeconds);
    assert.equal(unusable.reason, absent.reason);
    assert.deepEqual(unusable.browserProcessing, [
      { track: "video", reason: UNMEASURED_PROCESSING }, { track: "audio", reason: UNMEASURED_PROCESSING }]);
  });

test("before the page has buffered a fragment every track is named unmeasured", () => {
  const forecast = predictPlaybackReadiness(unmeasuredFilm({}));

  assert.equal(forecast.reason, "minimum-safe-delay");
  assert.deepEqual(forecast.browserProcessing, [
    { track: "video", reason: UNMEASURED_PROCESSING }, { track: "audio", reason: UNMEASURED_PROCESSING }]);
});

test("an unmeasured first required fragment states no processing and no completion", () => {
  const first = predictPlaybackReadiness(unmeasuredFilm(browserSamples(2, 1000, { usable: false })))
    .firstRequiredStages[0];

  assert.equal(first.browserProcessingSeconds, null);
  assert.equal(first.browserProcessingReason, UNMEASURED_PROCESSING);
  assert.equal(first.completionSeconds, null);
});

test("a measured track names its rate and sample count in the result", () => {
  const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 2, 1, browserSamples(2, 1000))]));

  assert.equal(forecast.browserProcessing.length, 1);
  assert.equal(forecast.browserProcessing[0].track, "video");
  assert.equal(forecast.browserProcessing[0].fragments, 1);
  near(forecast.browserProcessing[0].secondsPerByte, 0.5, "seconds per byte");
});

test("the suffix finishes a measured track no earlier than its own transfer plus its processing",
  () => {
    // Twelve seconds of film, the first four held by the page and the rest
    // made: 8 s of suffix at 16 bit/s is 128 bits, 8 s over a 16 bit/s link,
    // then 16 bytes at 1 s per byte. In the page at 24 s against 12 s of film:
    // a delay of 12 s. Unmeasured, the suffix is delivered at 8 s and the page
    // can start now.
    const now = 10_000;
    const film = samples => ({
      now, positionSeconds: 0, durationSeconds: 12, bufferedAheadSeconds: 4, bufferLimitSeconds: 12,
      reserveSeconds: 0, lookaheadSeconds: 4, sources: [{ id: "source", complete: true }],
      tracks: [{ id: "video", sourceIds: ["source"], processedSeconds: 12, bitsPerMediaSecond: 16,
        readings: [{ at: now, value: 1 }], clientRanges: [{ start: 0, end: 4 }],
        segments: [0, 1, 2].map(index => ({ index, startSeconds: index * 4, endSeconds: (index + 1) * 4 })),
        readySegmentIndices: [0, 1, 2], segmentSizesBytes: new Map([[0, 8], [1, 8], [2, 8]]), ...samples }],
      linkReadings: [{ at: now, value: 16 }]
    });

    assert.equal(predictPlaybackReadiness(film({})).delaySeconds, 0, "unmeasured: as before");
    near(predictPlaybackReadiness(film(browserSamples(2, 2000))).delaySeconds, 12, "measured");
  });

// THE PAGE'S PROCESSING IS ONE SERVICE. Its rate is measured over the samples
// of both tracks together, and the schedule has one queue for it.

/**
 * The page's samples of one buffered fragment of each track, a picture
 * fragment and a sound fragment of `bytes` that the page worked on over the
 * same `workMs`, ending at the snapshot: the page worked `workMs` for the two
 * together, `workMs / 2 / bytes` ms per byte, where each alone is `workMs /
 * bytes`. The sound's fragment sample is on its own track, the append report is
 * the page's whole.
 */
function concurrentSamples(bytes, workMs) {
  const empty = { samples: [] };
  const sample = (fragmentId, appendWork) => ({
    fragment: { bytes, elapsedMs: workMs, ageMs: 0, fragmentId, fragmentSequence: 99, partIndex: null,
      fragmentStartSeconds: 396,
      eventAgesMs: { loadEnd: workMs, parseStart: workMs, parseEnd: workMs / 2, bufferingEnd: 0 } },
    append: { bytes, elapsedMs: workMs, ageMs: 0, fragmentId, fragmentSequence: 99, partIndex: null,
      fragmentStartSeconds: 396, executeMs: appendWork } });
  const picture = sample("main:0:0:99:396:", workMs / 2);
  const sound = sample("audio:0:0:99:396:", workMs / 2);
  const browserAppends = { video: { init: empty, media: { samples: [picture.append] } },
    audio: { init: empty, media: { samples: [sound.append] } } };
  return {
    video: { fragmentService: { init: empty, media: { samples: [picture.fragment] } }, browserAppends },
    audio: { fragmentService: { init: empty, media: { samples: [sound.fragment] } }, browserAppends }
  };
}

test("the page's rate is measured over both tracks together, the overlap counted once", () => {
  // Each track alone worked 4 s on 1 byte; they worked at the same time, so
  // the page worked 4 s on 2 bytes: 2 s per byte, not 4 s per byte.
  const samples = concurrentSamples(1, 4000);

  const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 1, 1, samples.video),
    readyTrack("audio", 1, 1, samples.audio)]));

  assert.equal(forecast.browserProcessing.length, 2);
  for (const entry of forecast.browserProcessing) {
    assert.equal(entry.fragments, 1, `${entry.track}: its own fragment`);
    near(entry.secondsPerByte, 2, `${entry.track}: seconds per byte`);
  }
});

test("a track with no usable sample stays unmeasured beside a measured one", () => {
  // The picture's fragment measures the page; the sound has no fragment
  // sample, so nothing is charged for it and the picture's rate is not used
  // for its bytes.
  const samples = concurrentSamples(1, 4000);
  const sound = { fragmentService: { init: { samples: [] }, media: { samples: [] } },
    browserAppends: samples.video.browserAppends };

  const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 1, 1, samples.video),
    readyTrack("audio", 1, 1, sound)]));

  assert.deepEqual(forecast.browserProcessing.map(entry => entry.track), ["video", "audio"]);
  assert.equal(forecast.browserProcessing[0].fragments, 1);
  assert.deepEqual(forecast.browserProcessing[1], { track: "audio", reason: UNMEASURED_PROCESSING });
  assert.equal(forecast.firstRequiredStages[1].browserProcessingSeconds, null);
});

test("the page processes one fragment at a time for both tracks", () => {
  // The page's rate is 2 s per byte; each track has one ready fragment of 1
  // byte. The picture is delivered at 1 s and processed until 3 s. The sound
  // is delivered at 2 s, when the page is busy, starts when it is free at 3 s
  // and is in the page at 5 s, not at 4 s.
  const samples = concurrentSamples(1, 4000);

  const [video, audio] = predictPlaybackReadiness(readyFilm([readyTrack("video", 1, 1, samples.video),
    readyTrack("audio", 1, 1, samples.audio)])).firstRequiredStages;

  near(video.deliveryCompleteSeconds, 1, "picture delivery");
  near(video.completionSeconds, 3, "picture in the page");
  near(audio.deliveryCompleteSeconds, 2, "the sound's transfer does not wait for the picture's processing");
  near(audio.browserProcessingSeconds, 2, "the sound's own processing");
  near(audio.completionSeconds, 5, "sound in the page");
});

test("the start waits for the page's processing of both tracks", () => {
  const samples = concurrentSamples(1, 4000);

  const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 1, 1, samples.video),
    readyTrack("audio", 1, 1, samples.audio)]));

  near(forecast.delaySeconds, 5, "delay: the sound in the page at 5 s, nothing of the film held");
});

test("the picture waits for the page's processing of the sound as the sound waits for the picture's", () => {
    // Two fragments of 1 byte on each track, 2 s per byte. Picture 1: delivered
    // at 1 s, in the page at 3 s. Sound 1: delivered at 2 s, in the page at 5 s.
    // Picture 2 is requested at 3 s and delivered at 4 s, but the page is busy
    // until 5 s: in the page at 7 s. Sound 2 is requested at 5 s, delivered at
    // 6 s, and waits until 7 s: in the page at 9 s, against the 1 s of film
    // the page holds before it: a delay of 8 s.
    const samples = concurrentSamples(1, 4000);

    const forecast = predictPlaybackReadiness(readyFilm([readyTrack("video", 2, 1, samples.video),
      readyTrack("audio", 2, 1, samples.audio)]));

    near(forecast.delaySeconds, 8, "delay");
    assert.equal(forecast.holdingBy.track, "audio");
    near(forecast.holdingBy.atSeconds, 9, "the sound's second fragment in the page");
  });

/**
 * Twelve seconds of film of `tracks` ready tracks, 16 bit/s each over a link of
 * 16 bit/s, the near window the first 4 s, which the page holds when
 * `held` and which is one piece of 8 bytes when not. The suffix of each
 * track is 8 s: 128 bits, 8 s over the whole link, 16 bytes.
 */
function suffixFilm(tracks, held, samples) {
  const now = 10_000;
  const track = (id, own) => ({ id, sourceIds: ["source"], processedSeconds: 12, bitsPerMediaSecond: 16,
    readings: [{ at: now, value: 1 }], clientRanges: held ? [{ start: 0, end: 4 }] : [],
    segments: [0, 1, 2].map(index => ({ index, startSeconds: index * 4, endSeconds: (index + 1) * 4 })),
    readySegmentIndices: [0, 1, 2], segmentSizesBytes: new Map([[0, 8], [1, 8], [2, 8]]), ...own });
  return {
    now, positionSeconds: 0, durationSeconds: 12, bufferedAheadSeconds: held ? 4 : 0, bufferLimitSeconds: 12,
    reserveSeconds: 0, lookaheadSeconds: 4, requiredAudio: tracks === 2, sources: [{ id: "source", complete: true }],
    tracks: [track("video", samples.video), ...(tracks === 2 ? [track("audio", samples.audio)] : [])],
    linkReadings: [{ at: now, value: 16 }]
  };
}

test("the suffix is not in the page before the page has processed both tracks' suffixes", () => {
  // The page's rate is 1 s per byte. Each track alone is done at 8 s of
  // transfer plus 16 s of processing, 24 s; the page has one queue: 16 bytes
  // of each, 32 s of processing, in the page at 32 s against 12 s of film.
  const samples = concurrentSamples(1, 2000);

  near(predictPlaybackReadiness(suffixFilm(2, true, samples)).delaySeconds, 20, "delay");
});

test("the suffix is not in the page before the page has processed the near window", () => {
  // The page's rate is 2 s per byte. The near window's piece of 8 bytes is
  // delivered at 4 s and in the page at 20 s. The suffix is 16 bytes: its
  // transfer, 8 s from 4 s, ends at 12 s; its processing, 32 s, starts when the
  // page is free at 20 s: in the page at 52 s, not at 4 + 8 + 32 = 44 s.
  const samples = { video: browserSamples(2, 4000) };

  near(predictPlaybackReadiness(suffixFilm(1, false, samples)).delaySeconds, 40, "delay: 52 s against 12 s of film");
});

test("the last delivering peer disappears while the previous rate and arrival are still positive", () => {
  const state = input();
  const source = state.sources[0] = {
    id: "source", complete: false, fileOffset: 0, fileLength: 8, pieceLength: 4,
    residence: [{ start: 0, end: 4, location: "memory" }],
    hasDeliveringPeer: true,
    downloadRateReadings: [{ at: state.now - 1000, value: 4 }, { at: state.now, value: 4 }],
    downloadForecast: { ranges: [{ start: 4, end: 8, availableAt: state.now + 1000 }] }
  };
  assert.ok(Number.isFinite(predictPlaybackReadiness(state).delaySeconds));
  source.hasDeliveringPeer = false;
  const stopped = predictPlaybackReadiness(state);
  assert.equal(stopped.ready, false);
  assert.equal(stopped.delaySeconds, null);
  assert.equal(stopped.reason, "service-not-advancing");
  source.hasDeliveringPeer = true;
  assert.ok(Number.isFinite(predictPlaybackReadiness(state).delaySeconds));
});

test("locally held bytes do not need a delivering peer", () => {
  const state = input();
  state.sources[0] = {
    id: "source", complete: false, fileOffset: 0, fileLength: 8, pieceLength: 4,
    residence: [{ start: 0, end: 8, location: "memory" }],
    hasDeliveringPeer: true
  };
  const expected = predictPlaybackReadiness(state);
  assert.ok(Number.isFinite(expected.delaySeconds));
  state.sources[0].hasDeliveringPeer = false;
  assert.equal(predictPlaybackReadiness(state).delaySeconds, expected.delaySeconds);
});

// ---------------------------------------------------------------------------------------------------------------
// The services the first required fragments' completion rests on (torrent-tv/meta#263, design section 3)
// ---------------------------------------------------------------------------------------------------------------

/** The page's samples of one processed fragment of each named track, as the fields of a forecast track. */
function measuredPage(ids) {
  const append = id => ({ fragmentId: `${id}-0`, ageMs: 0, executeMs: 100 });
  const browserAppends = { video: { media: { samples: ids.map(append) } }, audio: { media: { samples: [] } } };
  return id => ({ browserAppends, fragmentService: { media: { samples: [{ fragmentId: `${id}-0`, fragmentSequence: 0,
    partIndex: null, bytes: 1000, eventAgesMs: { loadEnd: 110, parseStart: 110, parseEnd: 100, bufferingEnd: 0 } }] } } });
}

/** The run-admission scene of one track whose page processing is measured. */
const measuredScene = ({ extra = {}, ...facts } = {}) =>
  scene({ ...facts, extra: { ...measuredPage(["video"])("video"), ...extra } });

const serviceKey = entry => `${entry.service} ${entry.track ?? ""} ${entry.term ?? ""}`;
const sortedServices = list => [...list].sort((left, right) => serviceKey(left).localeCompare(serviceKey(right)));
const assertServices = (input, expected) => assert.deepEqual(
  sortedServices(predictPlaybackReadiness(input).firstRequiredServices ?? []), sortedServices(expected));

const DELIVERY = { service: "delivery", resource: "link" };
const PROCESSING = { service: "page-processing", resource: "page", track: "video" };
const ENCODING = { service: "encoding", resource: "processor", track: "video" };
const RUN_OPEN = { service: "run-open", resource: "encoder-run", track: "video" };
const COPY = { service: "input-copy", resource: "copy" };
const UNMEASURED = "browser-processing-unmeasured";

test("a new run's first piece rests on the run's opening, its encoding, the delivery and the page's processing",
  () => {
    assertServices(measuredScene(), [DELIVERY, PROCESSING, ENCODING, RUN_OPEN]);
  });

test("a producing run has no opening left, so none is named", () => {
  assertServices(measuredScene({ runs: [run({ state: "producing" })] }), [DELIVERY, PROCESSING, ENCODING]);
});

test("what remains of a live run's opening is named", () => {
  assertServices(measuredScene({ runs: [run({ openingRemainingSeconds: 3 })] }),
    [DELIVERY, PROCESSING, ENCODING, RUN_OPEN]);
});

test("bytes priced from the measured download rate name the download of their source's service", () => {
    const input = measuredScene({ runs: [run({ state: "producing" })] });
    input.sources = [{ ...input.sources[0], serviceKey: "torrent-key", residence: [],
      downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: MB }] }];

    assertServices(input, [DELIVERY, PROCESSING, ENCODING,
      { service: "download", resource: "torrent", source: "torrent-key" }]);
  });

test("a piece that waits for a planned arrival names it", () => {
  assertServices(measuredScene({ arrival: 2, runs: [run({ state: "producing" })] }),
    [DELIVERY, PROCESSING, ENCODING, { service: "planned-arrival", resource: "torrent", source: "source" }]);
});

test("an arrival planned after the completion is not named", () => {
  const input = measuredScene({ pieces: 2, runs: [run({ state: "producing", end: 2 })] });
  input.sources = [{ ...input.sources[0], residence: [{ start: 0, end: MB, location: "memory" }],
    downloadForecast: { measuredAt: NOW, ranges: [{ start: MB, end: 2 * MB, availableAt: NOW + 100_000 }] } }];

  assertServices(input, [DELIVERY, PROCESSING, ENCODING]);
});

test("a new run's input copy is named beside its opening", () => {
  assertServices(measuredScene({ input: copied() }), [DELIVERY, PROCESSING, ENCODING, RUN_OPEN, COPY]);
});

test("what remains of a live run's input copy is named", () => {
  assertServices(measuredScene({ input: copied(), runs: [run({ copyRemainingSeconds: 6 })] }),
    [DELIVERY, PROCESSING, ENCODING, COPY]);
});

test("what remains of a prepared stretch's input copy is named", () => {
  assertServices(measuredScene({ input: copied({ prepared: [{ start: 0, end: 1, copyRemainingSeconds: 6 }] }) }),
    [DELIVERY, PROCESSING, ENCODING, RUN_OPEN, COPY]);
});

test("an encoder served by its price outside its measured running set is named with that term", () => {
  assertServices(measuredScene({ runs: [run({ state: "producing" })],
    extra: { readingScope: { outputs: ["other"] }, processor: { costSecondsPerSecond: 1 } } }),
  [DELIVERY, PROCESSING, { ...ENCODING, term: "intrinsic-cost" }]);
});

test("fragments the page holds rest on no service", () => {
  const forecast = predictPlaybackReadiness(measuredScene({ pieces: 2, clientRanges: [{ start: 0, end: 1 }] }));

  assert.equal(forecast.firstRequiredSegmentsSeconds, 0);
  assert.deepEqual(forecast.firstRequiredServices, []);
});

test("an unmeasured required track gives no completion and names only its page processing", () => {
  const forecast = predictPlaybackReadiness(scene({}));

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.deepEqual(forecast.firstRequiredServices, [{ ...PROCESSING, reason: UNMEASURED }]);
});

test("an unmeasured track that is not required but reaches the page before the completion is named",
  () => {
    const input = measuredScene({ runs: [run({ openingRemainingSeconds: 3 })] });
    input.tracks.push({ ...input.tracks[0], id: "audio", fragmentService: undefined, browserAppends: undefined,
      runs: [], readings: [], readySegmentIndices: [0], segmentSizesBytes: new Map([[0, 10]]) });

    assertServices(input, [DELIVERY, PROCESSING, ENCODING, RUN_OPEN,
      { service: "page-processing", resource: "page", track: "audio", reason: UNMEASURED }]);
  });

/**
 * The worked example with a look-ahead of 8 s, which the page holds of the soundtrack, and the page's forward limit at
 * 40 s: the soundtrack's tail is asked for and reaches the page before the picture's first fragment.
 */
const releasedTail = (facts = {}) => workedExample({ lookaheadSeconds: 8, soundtrackHeld: [{ start: 0, end: 8 }],
  forwardLimitSeconds: 40, ...facts }).input;
const SOUND_PROCESSING = { ...PROCESSING, track: "audio" };
const soundProcessingOf = forecast =>
  forecast.firstRequiredServices.filter(entry => entry.service === "page-processing" && entry.track === "audio");

test("a tail the page processes before the completion names its track's page processing", () => {
  assert.deepEqual(soundProcessingOf(predictPlaybackReadiness(releasedTail())), [SOUND_PROCESSING]);
});

test("an unmeasured track whose tail alone reaches the page before the completion is named with that reason",
  () => {
    const forecast = predictPlaybackReadiness(releasedTail({ soundtrackFragments: [] }));

    assert.deepEqual(soundProcessingOf(forecast), [{ ...SOUND_PROCESSING, reason: UNMEASURED }]);
  });

test("a tail that reaches the page after the completion does not name its track's page processing", () => {
  const input = releasedTail();
  // The soundtrack's run opens 100 s from now, so its tail is made after the picture's first fragment is in the page.
  input.tracks[1].runs[0].openingRemainingSeconds = 100;

  const forecast = predictPlaybackReadiness(input);

  assert.equal(forecast.demand.tail.mergedUntilSeconds, 40, "the tail is asked for");
  assert.ok(forecast.firstRequiredSegmentsSeconds < 100);
  assert.deepEqual(soundProcessingOf(forecast), []);
});

test("a tail the page has not asked for does not name its track's page processing", () => {
  const forecast = predictPlaybackReadiness(releasedTail({ forwardLimitSeconds: null }));

  assert.deepEqual(soundProcessingOf(forecast), []);
});

test("two required tracks name the delivery once and each track's encoding and processing", () => {
  assertServices(workedExample().input, [DELIVERY, PROCESSING, ENCODING,
    { ...PROCESSING, track: "audio" }, { ...ENCODING, track: "audio" }]);
});

test("bytes without a source map name the download that prices them", () => {
  const input = measuredScene({ runs: [run({ state: "producing" })] });
  input.sources = [{ ...input.sources[0], serviceKey: "torrent-key", residence: [],
    downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: MB }] }];
  delete input.tracks[0].segments[0].sourceInputs;

  assertServices(input, [DELIVERY, PROCESSING, ENCODING,
    { service: "download", resource: "torrent", source: "torrent-key" }]);
});

test("a download is named from its first transfer, not from a later one after the completion", () => {
  const input = measuredScene({ pieces: 3, runs: [run({ state: "producing", end: 3 })] });
  input.sources = [{ ...input.sources[0], serviceKey: "torrent-key", residence: [],
    downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: MB / 10 }] }];

  assertServices(input, [DELIVERY, PROCESSING, ENCODING,
    { service: "download", resource: "torrent", source: "torrent-key" }]);
});

/** #0 is made or to make, #1 is downloaded at `megabytesPerSecond`; the encoder runs at `rate`. */
function secondPieceToDownload({ ready = [], rate = 1, open = 5, megabytesPerSecond = 1 } = {}) {
  const input = measuredScene({ pieces: 2, rate, open, runs: [run({ state: "producing", end: 2 })] });
  input.sources = [{ ...input.sources[0], serviceKey: "torrent-key", residence: [{ start: 0, end: MB, location: "memory" }],
    downloadForecast: { measuredAt: NOW, ranges: [] },
    downloadRateReadings: [{ at: NOW, value: megabytesPerSecond * MB }] }];
  input.tracks[0].readySegmentIndices = ready;
  return input;
}

const SECOND_DOWNLOAD = { service: "download", resource: "torrent", source: "torrent-key" };

test("a download is named however soon after the snapshot the last required fragment is chosen", () => {
  const input = secondPieceToDownload({ rate: 10, open: 0, megabytesPerSecond: 100 });

  assert.ok(predictPlaybackReadiness(input).firstRequiredSegmentsSeconds < 1);
  assertServices(input, [DELIVERY, PROCESSING, ENCODING, SECOND_DOWNLOAD]);
});

test("a download is not named when the last required fragment is chosen at the snapshot", () => {
  const forecast = predictPlaybackReadiness(secondPieceToDownload({ ready: [0] }));

  assert.ok(forecast.firstRequiredServices.some(entry => entry.service === "delivery"), "#0 is delivered");
  assert.equal(forecast.firstRequiredServices.some(entry => entry.service === "download"), false,
    JSON.stringify(forecast.firstRequiredServices));
});

test("an input copy that starts after the completion is not named", () => {
  assertServices(measuredScene({ pieces: 3, arrivals: [0.001, 50, 60], input: copied(),
    runs: [run({ state: "producing" })] }),
  [DELIVERY, PROCESSING, ENCODING, { service: "planned-arrival", resource: "torrent", source: "source" }]);
});

test("an encoder first served at once is named though a later run of its track starts after the completion",
  () => {
    // The later run opens at 1 s, when the first piece is made and the link chooses it: its opening is not named.
    assertServices(measuredScene({ pieces: 3, runs: [run({ state: "producing" })] }), [DELIVERY, PROCESSING, ENCODING]);
  });

test("the opening that remains of the run that makes the tail is not named when it comes to it at the last choice",
  () => {
    // The run comes to its opening when the near piece is made, at 1 s, which is when the link chooses that piece.
    assertServices(measuredScene({ pieces: 2, lookaheadSeconds: 1,
      runs: [run({ state: "producing" }), run({ start: 1, end: 2, openingRemainingSeconds: 3 })] }),
    [DELIVERY, PROCESSING, ENCODING]);
  });

test("a fragment the page has received in full is no longer delivered", () => {
  const input = withResourceFacts(measuredScene({ runs: [run({ state: "producing" })] }));
  const requestDemand = releasedDemandOf(input);
  requestDemand.report.open[0].receivedBytes = 1000;

  assertServices({ ...input, requestDemand }, [PROCESSING, ENCODING]);
});

test("a completion that never comes rests on everything the schedule put to work", () => {
  const input = measuredScene({ runs: [run({ state: "producing" })] });
  input.linkReadings = [{ at: NOW, value: 0 }];

  const forecast = predictPlaybackReadiness(input);

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assertServices(input, [DELIVERY, ENCODING]);
});

test("a completion that never comes names an opening that begins when the last of the link's choices became ready",
  () => {
    // The first piece is made at 1 s, which is when the link chooses it and the second begins a run of its own.
    const input = measuredScene({ pieces: 3, runs: [run({ state: "producing" })] });
    input.linkReadings = [{ at: NOW, value: 0 }];

    assert.equal(predictPlaybackReadiness(input).firstRequiredSegmentsSeconds, null);
    assertServices(input, [DELIVERY, ENCODING, RUN_OPEN]);
  });

test("a track the page already holds is not named for its processing or its encoder", () => {
  const input = measuredScene({ runs: [run({ state: "producing" })] });
  input.tracks.push({ ...input.tracks[0], ...measuredPage(["audio"])("audio"), id: "audio",
    clientRanges: [{ start: 0, end: 1 }], runs: [run({ state: "producing" })] });

  const named = predictPlaybackReadiness(input).firstRequiredServices.filter(entry => entry.track === "audio");

  assert.deepEqual(named, []);
});

test("a track without an identifier is named by its place", () => {
  const input = measuredScene({ runs: [run({ state: "producing" })] });
  delete input.tracks[0].id;

  const named = predictPlaybackReadiness(input).firstRequiredServices;

  assert.deepEqual(named.filter(entry => entry.service !== "delivery").map(entry => entry.track), [0, 0]);
});

test("the start held by a planned arrival says that its source time was planned", () => {
  const forecast = predictPlaybackReadiness(measuredScene({ arrival: 100, runs: [run({ state: "producing" })] }));

  assert.equal(forecast.holdingBy.sourcePlanned, true);
});

test("changing the readings a rate trend gave leaves the trend's own", () => {
  const trend = new RateTrend(10);
  trend.add(0, 1, { clockEpoch: 1, completedAt: 7 });

  trend.readings()[0].capture.completedAt = 8;

  assert.equal(trend.readings()[0].capture.completedAt, 7);
});

test("a rate trend gives the readings it holds, those the look-ahead let go left out", () => {
  const trend = new RateTrend(10);
  const capture = { clockEpoch: 1, completedAt: 7 };
  trend.add(0, 1);
  trend.add(5_000, 2);
  trend.add(12_000, 3, capture);
  trend.add(20_000, 4);

  const readings = trend.readings();

  assert.deepEqual(readings.map(({ at, value }) => [at, value]), [[5_000, 2], [12_000, 3], [20_000, 4]]);
  assert.deepEqual(readings[1].capture, capture);
});

// ---------------------------------------------------------------------------------------------------------------
// The list of services ends at the link's last choice up to the last required fragment, and the delivery's where the
// last fragment up to it enters the page's queue (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/** The worked example with both stretches between the reports alike, so that the forecast reads those very rates. */
const alike = (services, facts = {}) => workedExample({ older: services, newer: services, ...facts }).input;
const SOUND_ENCODING = { ...ENCODING, track: "audio" };
const HELD_SOUND = [{ start: 0, end: 4 }];
/**
 * A link of 4 Mbit/s, the picture at 2x and 1 s of processing for its fragment: its first piece, 8 Mbit, is made at
 * 2 s, is in the page at 4 s and is processed from then. The page holds the soundtrack's first piece.
 */
const SLOW_PAGE = Object.freeze({ videoSpeed: 2, audioSpeed: 0.95, linkBitsPerSecond: 4e6, videoMs: 1000, audioMs: 10 });
function assertCompletion(input, seconds, services) {
  near(predictPlaybackReadiness(input).firstRequiredSegmentsSeconds, seconds);
  assertServices(input, services);
}

test("an unmeasured track whose fragment is behind the last required one in the page's queue is not named",
  () => {
    // The soundtrack's next piece is in the page at 4 / 0.95 + 0.2 = 4.41 s, while the picture's is processed.
    assertCompletion(alike(SLOW_PAGE, { soundtrackHeld: HELD_SOUND, soundtrackFragments: [] }), 5,
      [DELIVERY, PROCESSING, ENCODING, SOUND_ENCODING]);
  });

test("a measured track whose fragment is behind the last required one in the page's queue is not named",
  () => {
    // 1,010 ms over 1,100,000 bytes on both tracks' fragments.
    assertCompletion(alike(SLOW_PAGE, { soundtrackHeld: HELD_SOUND }), 4 + 1.01 / 1.1,
      [DELIVERY, PROCESSING, ENCODING, SOUND_ENCODING]);
  });

test("an unmeasured track whose fragment is ahead of the last required one in the page's queue is named", () => {
  // At 2.5x the soundtrack's next piece is in the page at 1.8 s.
  const input = alike({ ...SLOW_PAGE, audioSpeed: 2.5 }, { soundtrackHeld: HELD_SOUND, soundtrackFragments: [] });

  assert.deepEqual(soundProcessingOf(predictPlaybackReadiness(input)), [{ ...SOUND_PROCESSING, reason: UNMEASURED }]);
});

test("the required fragment last in the page's queue ends the list whichever track it is of", () => {
  // The soundtrack's first piece is in the page at 4 / 0.95 + 0.2 = 4.41 s, after the picture's: it is processed last,
  // from 4 + 1.01 / 1.1 s, for 100,000 bytes at that rate.
  assertCompletion(alike(SLOW_PAGE), 4 + 1.01, [DELIVERY, PROCESSING, SOUND_PROCESSING, ENCODING, SOUND_ENCODING]);
});

/**
 * The worked example with the picture's first piece and the soundtrack's second both made, their requests open and the
 * picture's received in full. `first` names the stream whose request the page released first, and `soundReceived` the
 * bytes of the soundtrack's 100,000 that have arrived. The page's rate is 1e-7 s per byte.
 */
function bothMade(first, { soundReceived = 100_000 } = {}) {
  const input = alike(OLDER, { soundtrackHeld: HELD_SOUND });
  const [video, audio] = input.tracks;
  video.readySegmentIndices = [0];
  video.segmentSizesBytes = new Map([[0, 1_000_000]]);
  audio.readySegmentIndices = [1];
  audio.segmentSizesBytes = new Map([[1, 100_000]]);
  const [picture, sound] = input.requestDemand.report.open;
  picture.receivedBytes = 1_000_000;
  sound.receivedBytes = soundReceived;
  picture.releasedAgeMs = first === "video" ? 2000 : 1000;
  sound.releasedAgeMs = first === "audio" ? 2000 : 1000;
  return input;
}

test("of two fragments that enter the page at the same moment the one released first is processed first and is named",
  () => {
    assertCompletion(bothMade("audio"), 0.11, [PROCESSING, SOUND_PROCESSING]);
  });

test("a fragment the page holds in full behind one still on the link has that link's delivery named, and no encoder",
  () => {
    // The soundtrack's 800,000 bits take 0.2 s at 4 Mbit/s; the picture's fragment is behind it in the page's queue.
    // The link chose both at 0, so no encoder of a later piece can get in front of them.
    assertCompletion(bothMade("audio", { soundReceived: 0 }), 0.31, [DELIVERY, PROCESSING, SOUND_PROCESSING]);
  });

/**
 * The picture's fragment is in the page at 0 and the soundtrack's, ahead of it in the queue, at 0.1 s; the second piece
 * of the picture waits for bytes of a source that are planned `arrivesMs` from now.
 */
function arrivingWhileOnLink(arrivesMs) {
  const input = pictureBeingParsed(alike(OLDER));
  input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: MB, pieceLength: MB,
    residence: [], downloadForecast: { measuredAt: input.now,
      ranges: [{ start: 0, end: MB, availableAt: input.now + arrivesMs }] } });
  const [video] = input.tracks;
  video.segments[1] = { ...video.segments[1], sourceInputs: [{ sourceId: "late", ranges: [{ start: 0, end: MB }] }] };
  return input;
}

const arrivalsNamed = input => predictPlaybackReadiness(input).firstRequiredServices
  .filter(entry => entry.service === "planned-arrival");

test("an arrival planned after the last required fragment enters the page and before the one ahead of it is not named",
  () => {
    // The link chose both fragments at 0, when the picture's run first comes to the piece that waits.
    assert.deepEqual(arrivalsNamed(arrivingWhileOnLink(50)), []);
  });

test("an arrival planned at the moment the fragment ahead of the last required one enters the page is not named", () => {
  assert.deepEqual(arrivalsNamed(arrivingWhileOnLink(100)), []);
});

/** Adds a second piece of the picture that waits for bytes of a source planned `arrivesMs` from now. */
function arrivingFor(input, arrivesMs) {
  input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: MB, pieceLength: MB,
    residence: [], downloadForecast: { measuredAt: input.now,
      ranges: [{ start: 0, end: MB, availableAt: input.now + arrivesMs }] } });
  const [video] = input.tracks;
  video.segments[1] = { ...video.segments[1], sourceInputs: [{ sourceId: "late", ranges: [{ start: 0, end: MB }] }] };
  return input;
}

const LATE_ARRIVAL = [{ service: "planned-arrival", resource: "torrent", source: "late" }];

test("an arrival planned before a released tail ahead of the last required fragment enters the page is named", () => {
  // The soundtrack's tail, 6.4 Mbit, is in the page at 1.6 s. The picture's first piece is received in full, and so is
  // its init, which is ready at 0.3 s: the piece enters the page behind the tail, at 0.3 s.
  const input = alike(OLDER, { lookaheadSeconds: 8, soundtrackHeld: [{ start: 0, end: 8 }], forwardLimitSeconds: 40 });
  const [video, audio] = input.tracks;
  video.readySegmentIndices = [0];
  video.segmentSizesBytes = new Map([[0, MB]]);
  audio.readySegmentIndices = [2, 3, 4, 5, 6, 7, 8, 9];
  audio.segmentSizesBytes = new Map(audio.readySegmentIndices.map(index => [index, 100_000]));
  input.requestDemand.report.open[0].receivedBytes = MB;
  input.requestDemand.outputs[0].initFacts = { alternative: "init-segment", bytes: 1000, readyAtSeconds: 0.3 };
  input.requestDemand.report.open.push(request(initPath("session-video"), { receivedBytes: 1000 }));

  assert.deepEqual(arrivalsNamed(arrivingFor(input, 500)), LATE_ARRIVAL);
});

test("an arrival planned before the last required fragment's init reaches the page is not named", () => {
  // The picture's first piece is received in full; it enters the page with its init, 100,000 bytes, at 0.2 s. The link
  // chose the init at 0.
  const input = alike(OLDER, { soundtrackHeld: HELD_SOUND });
  const [video] = input.tracks;
  video.readySegmentIndices = [0];
  video.segmentSizesBytes = new Map([[0, MB]]);
  input.requestDemand.report.open[0].receivedBytes = MB;
  input.requestDemand.outputs[0].initFacts = { alternative: "init-segment", bytes: 100_000, readyAtSeconds: 0 };

  assert.deepEqual(arrivalsNamed(arrivingFor(input, 50)), []);
});

test("an unmeasured fragment still on the link ahead of the last required one is named, and no encoder",
  () => {
    const input = pictureBeingParsed(alike({ ...OLDER, videoMs: 200 }, { soundtrackFragments: [] }));
    input.requiredAudio = false;

    assertCompletion(input, 0.2, [DELIVERY, PROCESSING, { ...SOUND_PROCESSING, reason: UNMEASURED }]);
  });

test("of two fragments that enter the page at the same moment the one released after the last required one is not named",
  () => {
    assertCompletion(bothMade("video"), 0.1, [PROCESSING]);
  });

test("a transfer that begins at the moment the last required fragment enters the page names no delivery",
  () => {
    assertCompletion(bothMade("video", { soundReceived: 0 }), 0.1, [PROCESSING]);
  });

test("a completion that never comes names the processing of a fragment the page was given", () => {
  // The link gives nothing, so the picture's bytes never arrive; the soundtrack's are all in the page's hands.
  const input = bothMade("video");
  input.requestDemand.report.open[0].receivedBytes = 0;
  input.linkReadings = [{ at: input.now, value: 0 }];

  const forecast = predictPlaybackReadiness(input);

  assert.equal(forecast.firstRequiredSegmentsSeconds, null);
  assert.deepEqual(soundProcessingOf(forecast), [SOUND_PROCESSING]);
});

/** The soundtrack in two pieces, the page holding the first. The second is made at 4 s over `audioSpeed`. */
const soundtrackEnds = audioSpeed => alike({ ...SLOW_PAGE, audioSpeed }, { audioPieces: 2, soundtrackHeld: HELD_SOUND });

/**
 * The same with the second piece's 1 MB from a source of its own, downloaded at the rate that brings it at `seconds`, and
 * a reading of the picture taken with it alone: from `seconds` on the picture is served by its price. The picture's first
 * piece is made at 2 s and is in the page at 4 s.
 */
function soundtrackStarts(seconds) {
  const input = soundtrackEnds(SLOW_PAGE.audioSpeed);
  lateSource(input, { megabytes: 1, planned: [], readings: [{ at: input.now, value: MB / seconds }] });
  readsLate(input.tracks[1], 1, [0, 1]);
  input.tracks[0].readingScope = { outputs: ["video"] };
  return input;
}
const INTRINSIC = { ...ENCODING, term: "intrinsic-cost" };
const BOTH_ENCODED = [DELIVERY, PROCESSING, ENCODING, SOUND_ENCODING];
// The page holds the soundtrack's first piece, so no encoder of it is waited for; its second is downloaded first.
const WITH_LATE_SOUND = [DELIVERY, PROCESSING, ENCODING, { service: "download", resource: "torrent", source: "late" }];

test("a price that begins while the page processes the last required fragment is not named", () => {
  assertCompletion(soundtrackStarts(4 / 0.9), 4 + 1.01 / 1.1, WITH_LATE_SOUND);
});

test("a price that begins at the moment the last required fragment enters the page is not named",
  () => {
    assertCompletion(soundtrackStarts(4), 4 + 1.01 / 1.1, WITH_LATE_SOUND);
  });

test("a price that begins while the last required fragment is on the link is not named", () => {
  // The link chose the picture's fragment at 2 s.
  assertCompletion(soundtrackStarts(3.2), 4 + 1.01 / 1.1, WITH_LATE_SOUND);
});

test("a price that begins at the moment the link chooses the last required fragment is not named",
  () => {
    assertCompletion(soundtrackStarts(2), 4 + 1.01 / 1.1, WITH_LATE_SOUND);
  });

test("a price that begins before the link chooses the last required fragment is named", () => {
  const named = predictPlaybackReadiness(soundtrackStarts(1.9)).firstRequiredServices;

  // The price counts both costs, so it is named for both tracks.
  assert.deepEqual(named.filter(entry => entry.term !== undefined), [INTRINSIC, { ...INTRINSIC, track: "audio" }]);
});

test("a soundtrack piece that takes the link before the picture's fragment delays it, and the picture's reading covers it alone",
  () => {
    // Made at 4 / 2.1 s and 0.2 s on the link; then the picture's 2 s on the link, and its processing.
    assertCompletion(soundtrackEnds(2.1), 4 / 2.1 + 0.2 + 2 + 1.01 / 1.1,
      [...BOTH_ENCODED, { ...PROCESSING, track: "audio" }]);
  });

/** Readings of another running set, so each track is served by its price: two together at 1x, one alone at 2x. */
const PRICED = Object.freeze({ scope: ["other"] });

/** Adds a source of a file of `megabytes`; `planned` are ranges in MB, each with the second it is planned at. */
function lateSource(input, { megabytes, planned, readings }) {
  input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: megabytes * MB,
    pieceLength: MB, residence: [], downloadForecast: { measuredAt: input.now, ranges: planned.map(([from, to, at]) =>
      ({ start: from * MB, end: to * MB, availableAt: input.now + at * 1000 })) },
    ...(readings ? { downloadRateReadings: readings } : {}) });
}
/** Has a piece read those ranges of that source, each from and to in MB. */
function readsLate(track, index, ...ranges) {
  track.segments[index] = { ...track.segments[index], sourceInputs: [{ sourceId: "late",
    ranges: ranges.map(([from, to]) => ({ start: from * MB, end: to * MB })) }] };
}

test("a made fragment that waits for its init rests on the encoder that can take the link before the init", () => {
  for (const [audioSpeed, seconds] of [[2, 3.3], [4 / 2.9, 3.4]]) {
    // The init, 100,000 bytes, is ready at 3 s and takes 0.2 s. The soundtrack's piece takes the link for 0.2 s from
    // 2 s, or from 2.9 s and then the init waits.
    const input = alike({ ...OLDER, audioSpeed }, { soundtrackHeld: HELD_SOUND });
    const [video] = input.tracks;
    video.readySegmentIndices = [0];
    video.segmentSizesBytes = new Map([[0, MB]]);
    input.requestDemand.report.open[0].receivedBytes = MB;
    input.requestDemand.outputs[0].initFacts = { alternative: "init-segment", bytes: 100_000, readyAtSeconds: 3 };

    assertCompletion(input, seconds, [DELIVERY, PROCESSING, SOUND_PROCESSING, ENCODING, SOUND_ENCODING]);
  }
});

/** The picture's first piece and the soundtrack's second to make at their price, the latter's bytes planned at `at`. */
function soundPlanned(at) {
  const input = alike(OLDER, { ...PRICED, soundtrackHeld: HELD_SOUND });
  lateSource(input, { megabytes: 1, planned: [[0, 1, at]] });
  readsLate(input.tracks[1], 1, [0, 1]);
  return input;
}

test("a plan that could come early enough to slow the last required fragment's encoder is named",
  () => {
    assertCompletion(soundPlanned(10), 4.1, [DELIVERY, PROCESSING, INTRINSIC, ...LATE_ARRIVAL]);
  });

test("the same plan coming early makes the last required fragment later", () => {
  // From 1 s two encoders share the machine: the picture's piece is made at 3 s and not at 2 s.
  assertCompletion(soundPlanned(1), 5.1,
    [DELIVERY, PROCESSING, INTRINSIC, { ...INTRINSIC, track: "audio" }, ...LATE_ARRIVAL]);
});

/**
 * The picture's second piece reads 1 MB planned at `at` and 1 MB with no plan, the soundtrack's third 1 MB with no plan
 * of the same source, at 10 MB/s.
 */
function downloadBesidePlan(at) {
  const input = alike(OLDER, { ...PRICED, soundtrackHeld: [{ start: 0, end: 8 }] });
  lateSource(input, { megabytes: 4, planned: [[0, 1, at]], readings: [{ at: input.now, value: 10 * MB }] });
  readsLate(input.tracks[0], 1, [0, 1], [2, 3]);
  readsLate(input.tracks[1], 2, [3, 4]);
  return input;
}

/**
 * The soundtrack's bytes are here at 0.2 s, from when the two encoders share the machine, so the completion is 5.9 s; no plan
 * is named.
 */
function assertDownloadBesidePlan(input) {
  assertCompletion(input, 5.9, [DELIVERY, PROCESSING, INTRINSIC, { ...INTRINSIC, track: "audio" },
    { service: "download", resource: "torrent", source: "late" }]);
}

test("a download does not queue behind the planned bytes of an earlier piece, and that plan is not named",
  () => {
    assertDownloadBesidePlan(downloadBesidePlan(10));
  });

test("the planned bytes still missing move the download behind them and leave the names as they were", () => {
  // The planned 1,000,000 bytes take 0.1 s, so the soundtrack's bytes come at 0.3 s and not at 0.2 s.
  const input = downloadBesidePlan(10);
  input.sources.at(-1).downloadForecast.plannedBytes = MB;

  assertCompletion(input, 5.8, [DELIVERY, PROCESSING, INTRINSIC, { ...INTRINSIC, track: "audio" },
    { service: "download", resource: "torrent", source: "late" }]);
});

test("the same plan coming early leaves the download behind it, the completion and the names as they were",
  () => {
    assertDownloadBesidePlan(downloadBesidePlan(0.5));
  });

/** `audio` #1 reads one range of two torrent pieces, the first planned at `at`, the second with no plan. */
function soundPartlyPlanned(at) {
  const input = alike(OLDER, { ...PRICED, soundtrackHeld: HELD_SOUND });
  lateSource(input, { megabytes: 2, planned: [[0, 1, at]], readings: [{ at: input.now, value: 10 * MB }] });
  readsLate(input.tracks[1], 1, [0, 2]);
  return input;
}

const LATE_DOWNLOAD_AND_ARRIVAL = [{ service: "download", resource: "torrent", source: "late" }, ...LATE_ARRIVAL];

for (const [at, seconds] of [[10, 4.1], [1, 5.1]]) {
  test(`a piece that waits for bytes planned at ${at} s and bytes with no plan completes at ${seconds} s and names both`,
    () => {
      const forecast = predictPlaybackReadiness(soundPartlyPlanned(at));

      near(forecast.firstRequiredSegmentsSeconds, seconds);
      assert.deepEqual(sortedServices(forecast.firstRequiredServices.filter(entry => entry.source === "late")),
        sortedServices(LATE_DOWNLOAD_AND_ARRIVAL));
    });
}

test("a held piece stated after the forecast's moment is not named as a plan", () => {
  const input = soundPartlyPlanned(0.003);
  input.sources.at(-1).residence = [{ start: 0, end: MB, location: "memory" }];

  const forecast = predictPlaybackReadiness(input);

  near(forecast.firstRequiredSegmentsSeconds, 6);
  assert.deepEqual(forecast.firstRequiredServices.filter(entry => entry.source === "late"),
    [{ service: "download", resource: "torrent", source: "late" }]);
});

test("the plan an earlier piece of another source waits for is not named with a later piece asked for before the choice",
  () => {
    // `video` #1 waits for `late`, first asked for at 2 s, the link's last choice; `audio` #2, after it in media order,
    // for `other`, of another torrent, asked for at 0.
    const input = alike(OLDER, { scope: ["video"], soundtrackHeld: [{ start: 0, end: 8 }] });
    lateSource(input, { megabytes: 1, planned: [[0, 1, 10]] });
    readsLate(input.tracks[0], 1, [0, 1]);
    input.sources.push({ ...input.sources.at(-1), id: "other", serviceKey: "other" });
    input.tracks[1].segments[2] = { ...input.tracks[1].segments[2],
      sourceInputs: [{ sourceId: "other", ranges: [{ start: 0, end: MB }] }] };

    near(predictPlaybackReadiness(input).firstRequiredSegmentsSeconds, 4.1);
    assert.deepEqual(arrivalsNamed(input), [{ service: "planned-arrival", resource: "torrent", source: "other" }]);
  });

test("a plan first asked for when the link chooses the last required fragment is not named", () => {
  for (const at of [10, 0.5]) {
    const input = alike(OLDER, { scope: ["video"], soundtrackHeld: [{ start: 0, end: 40 }] });
    lateSource(input, { megabytes: 1, planned: [[0, 1, at]] });
    readsLate(input.tracks[0], 1, [0, 1]);

    assertCompletion(input, 4.1, [DELIVERY, PROCESSING, ENCODING]);
  }
});

/**
 * The 3.3 scene: the picture's first piece is made and chosen at 2 s, the link choosing nothing later for it. Bytes of
 * one source: the first MB priced from the measured rate, the second planned at 10 s.
 */
function planAfterChoice(soundtrackHeld) {
  const input = alike(OLDER, { scope: ["video"], soundtrackHeld });
  lateSource(input, { megabytes: 2, planned: [[1, 2, 10]], readings: [{ at: input.now, value: 10 * MB }] });
  return input;
}

test("a piece before the one that waits for a plan in media order does not ask for that plan", () => {
  // The soundtrack's second piece is asked for at 0; the picture's third, which waits for the plan, after 2 s.
  const input = planAfterChoice(HELD_SOUND);
  readsLate(input.tracks[1], 1, [0, 1]);
  readsLate(input.tracks[0], 2, [1, 2]);

  assert.deepEqual(arrivalsNamed(input), []);
});

test("a piece whose bytes are here does not ask for the plan an earlier piece waits for", () => {
  // The soundtrack's fourth piece, after the picture's second in media order, is asked for at 0.
  const input = planAfterChoice([{ start: 0, end: 12 }]);
  readsLate(input.tracks[0], 1, [1, 2]);

  assert.deepEqual(arrivalsNamed(input), []);
});

test("a download begins at the snapshot whatever is planned for the same piece, and is named",
  () => {
    // The picture's second piece needs planned bytes at 3 s and others at the measured rate; its first is made and
    // chosen by the link at 2 s and in the page at 4 s.
    const input = alike(OLDER, { scope: ["video"], soundtrackHeld: [{ start: 0, end: 40 }] });
    lateSource(input, { megabytes: 3, planned: [[0, 1, 3]], readings: [{ at: input.now, value: 10 * MB }] });
    readsLate(input.tracks[0], 1, [0, 1], [2, 3]);

    assertCompletion(input, 4.1,
      [DELIVERY, PROCESSING, ENCODING, { service: "download", resource: "torrent", source: "late" }]);
  });

test("the copy and the opening of a run that begins when the link chooses the last required fragment are not named",
  () => {
    // The live run ends with the first piece, made at 1 s; the second begins a run of its own then.
    assertServices(measuredScene({ pieces: 2, input: copied(), runs: [run({ state: "producing" })] }),
      [DELIVERY, PROCESSING, ENCODING]);
  });

test("a plan is named from the moment a run comes to its piece, whether or not the bytes are here by then",
  () => {
    // The soundtrack's second piece is made at 1.6 s and its run comes to the third. The picture's first is made at 4 s
    // whether that one is made too or waits: its reading, taken beside the soundtrack, covers the picture alone.
    for (const [at, seconds] of [[0.5, 5.2], [10, 5.2]]) {
      const input = alike(NEWER, { soundtrackHeld: HELD_SOUND });
      lateSource(input, { megabytes: 1, planned: [[0, 1, at]] });
      readsLate(input.tracks[1], 2, [0, 1]);

      near(predictPlaybackReadiness(input).firstRequiredSegmentsSeconds, seconds);
      assert.deepEqual(arrivalsNamed(input), LATE_ARRIVAL, `planned at ${at} s`);
    }
  });

/** Two pieces of 1 s of a copied original: the first's bytes by the measured rate at 1 s, the second's planned at `at`. */
function stretchAsked(at) {
  const input = measuredScene({ pieces: 2, open: 0.5, input: copied(),
    extra: { segmentSizesBytes: new Map([[0, 1000], [1, 1000]]) } });
  input.sources = [{ ...input.sources[0], residence: [], downloadRateReadings: [{ at: NOW, value: MB }],
    downloadForecast: { measuredAt: NOW, ranges: [{ start: MB, end: 2 * MB, availableAt: NOW + at * 1000 }] } }];
  return input;
}
const SOURCE_ARRIVAL = { service: "planned-arrival", resource: "torrent", source: "source" };
const NEW_COPIED_RUN = [DELIVERY, PROCESSING, ENCODING, RUN_OPEN, COPY];

test("a plan of a piece a new run looks at for its stretch after the snapshot is named", () => {
  // Header to 2 s, the opening beside 1 MB of copy to 3 s, the piece to 4 s, 8e-9 s on the link and 0.11 s in the page.
  assertCompletion(stretchAsked(50), 4.11 + 8e-9,
    [...NEW_COPIED_RUN, { service: "download", resource: "torrent", source: "source" }, SOURCE_ARRIVAL]);
});

test("the same plan coming before the run is admitted makes its stretch longer and the fragment later", () => {
  assertCompletion(stretchAsked(0.9), 5.11 + 8e-9,
    [...NEW_COPIED_RUN, { service: "download", resource: "torrent", source: "source" }, SOURCE_ARRIVAL]);
});

/** Two pieces, the first's bytes held, the second's planned at `at`. */
function secondPlanned(at, facts) {
  const input = measuredScene({ pieces: 2, ...facts });
  input.sources = [{ ...input.sources[0], residence: [{ start: 0, end: MB, location: "memory" }],
    downloadForecast: { measuredAt: NOW, ranges: [{ start: MB, end: 2 * MB, availableAt: NOW + at * 1000 }] } }];
  return input;
}

test("a plan of a piece a new run looks at for its stretch at the snapshot is not named", () => {
  // Header to 1 s, the opening of 5 s, the piece to 7 s, when the run first waits for the second piece.
  for (const at of [50, 0.5]) assertServices(secondPlanned(at, { input: copied() }), NEW_COPIED_RUN);
});

test("a plan of the next piece of a run fed packet by packet is named when the run starts a piece after the snapshot",
  () => {
    // The opening ends at 3 s: the run starts the first piece, makes it at 4 s and looks at the second at 3 s.
    assertServices(secondPlanned(50, { runs: [run({ end: 2, openingRemainingSeconds: 3 })] }),
      [DELIVERY, PROCESSING, ENCODING, RUN_OPEN, SOURCE_ARRIVAL]);
  });

test("a plan of the next piece of a run fed packet by packet is not named when the run starts a piece at the snapshot",
  () => {
    // The first piece is made at 1 s, when the run first waits for the second.
    for (const at of [50, 0.5]) {
      assertServices(secondPlanned(at, { runs: [run({ state: "producing", end: 2 })] }), [DELIVERY, PROCESSING, ENCODING]);
    }
  });

test("a run fed packet by packet does not ask for the plan of a next piece whose input it already holds", () => {
  // As the run that starts a piece after the snapshot, but the second piece's input is in the run.
  assertServices(secondPlanned(50, { runs: [run({ end: 2, openingRemainingSeconds: 3,
    heldInputs: [{ piece: 1, hold: "in1" }] })] }), [DELIVERY, PROCESSING, ENCODING, RUN_OPEN]);
});

test("a piece that waits for planned bytes of two sources names the plans of both", () => {
  const input = measuredScene({ arrival: 2, runs: [run({ state: "producing" })] });
  input.sources.push({ ...input.sources[0], id: "other",
    downloadForecast: { measuredAt: NOW, ranges: [{ start: 0, end: MB, availableAt: NOW + 1000 }] } });
  const [video] = input.tracks;
  video.segments[0].sourceInputs.push({ sourceId: "other", ranges: [{ start: 0, end: MB }] });

  assertServices(input, [DELIVERY, PROCESSING, ENCODING, SOURCE_ARRIVAL, { ...SOURCE_ARRIVAL, source: "other" }]);
});

/** One picture piece of 100,000 bytes, 11 s of the page's processing: in the page at about 1 s, complete at 12 s. */
const slowPageScene = () => measuredScene({ runs: [run({ state: "producing" })],
  extra: { segmentSizesBytes: new Map([[0, 100_000]]) } });

/**
 * The slow-page scene beside a second track, not required, whose one piece needs bytes of a source of its own that
 * arrive `arrivesAt` seconds from now; its run is new and so opens once they are here.
 */
function withLaterTrack(arrivesAt, facts = {}) {
  const input = slowPageScene();
  const [video] = input.tracks;
  input.sources.push({ id: "late", serviceKey: "late", complete: false, fileOffset: 0, fileLength: MB, pieceLength: MB,
    residence: [], downloadForecast: { measuredAt: NOW,
      ranges: [{ start: 0, end: MB, availableAt: NOW + arrivesAt * 1000 }] } });
  input.tracks.push({ ...video, ...measuredPage(["audio"])("audio"), id: "audio", sourceIds: ["late"], runs: [],
    segments: [{ ...video.segments[0], sourceInputs: [{ sourceId: "late", ranges: [{ start: 0, end: MB }] }] }],
    segmentSizesBytes: new Map([[0, 1000]]), ...facts });
  return input;
}

const isSound = entry => entry.track === "audio";
for (const [what, matches, facts] of [
  ["a run's opening", entry => entry.service === "run-open" && isSound(entry), {}],
  ["an encoder's work", entry => entry.service === "encoding" && isSound(entry), {}],
  ["an input copy", entry => entry.service === "input-copy", { input: copied() }],
  ["a fragment's processing", entry => entry.service === "page-processing" && isSound(entry), {}]
]) {
  test(`${what} that begins while the page processes the last required fragment is not named`, () => {
    const forecast = predictPlaybackReadiness(withLaterTrack(5, facts));

    assert.ok(forecast.firstRequiredSegmentsSeconds > 11, `${forecast.firstRequiredSegmentsSeconds}`);
    assert.deepEqual(forecast.firstRequiredServices.filter(matches), []);
  });
}

test("a planned arrival that another track's run asks for at once is named though it comes while the page processes",
  () => {
    const forecast = predictPlaybackReadiness(withLaterTrack(5));

    assert.ok(forecast.firstRequiredSegmentsSeconds > 11, `${forecast.firstRequiredSegmentsSeconds}`);
    assert.deepEqual(forecast.firstRequiredServices.filter(entry => entry.service === "planned-arrival"), LATE_ARRIVAL);
  });

test("what another track begins before the last required fragment enters the page is named", () => {
  const named = predictPlaybackReadiness(withLaterTrack(0.5)).firstRequiredServices
    .filter(entry => isSound(entry) && entry.service === "run-open" || entry.service === "planned-arrival");

  assert.deepEqual(sortedServices(named), sortedServices([{ ...RUN_OPEN, track: "audio" },
    { service: "planned-arrival", resource: "torrent", source: "late" }]));
});

test("a live run's opening that ended while its run waited for the piece's bytes is named", () => {
  assertServices(measuredScene({ arrival: 2, runs: [run({ openingRemainingSeconds: 1 })] }),
    [DELIVERY, PROCESSING, ENCODING, RUN_OPEN, { service: "planned-arrival", resource: "torrent", source: "source" }]);
});

test("the opening of a run that comes to it after the last required fragment is in the page is not named", () => {
  const input = measuredScene({ pieces: 2, arrivals: [0.001, 50],
    runs: [run({ state: "producing" }), run({ start: 1, end: 2, openingRemainingSeconds: 1 })] });

  const named = predictPlaybackReadiness(input).firstRequiredServices;

  assert.deepEqual(named.filter(entry => entry.service === "run-open"), []);
});

const EVERY_KIND = ["delivery", "download", "encoding", "encoding at its price", "input-copy", "page-processing",
  "planned-arrival", "run-open"];

test("no change of the services not named, of one or of all of them, moves the completion", () => {
  const random = seeded(263);
  // A stream of its own, so that the counts of planned bytes change no other leaf of the generated inputs.
  const plannedRandom = seeded(264);
  const transfersRandom = seeded(265);
  const transfers = { none: 0, finishedOnly: 0, open: 0, stalled: 0, deliveryMoved: 0 };
  let withPlanned = 0;
  const completionOf = input => predictPlaybackReadiness(input).firstRequiredSegmentsSeconds;
  const changed = new Map(EVERY_KIND.map(kind => [kind, 0]));
  const plans = { earlier: 0, later: 0 };
  let withBothParts = 0;
  let withSharedService = 0;
  let withBothSources = 0;
  let withTwoRanges = 0;
  let withLimitInside = 0;
  const namedThatMatter = new Set();
  const moved = [];
  for (let round = 0; round < 600; round += 1) {
    const input = withLinkTransfers(withPlannedBytes(generatedInput(random), plannedRandom), transfersRandom);
    const last = input.linkTransfers?.at(-1);
    transfers[last === undefined ? "none" : last.open ? "open" : "finishedOnly"] += 1;
    transfers.stalled += Number(last?.open === true && last.bytes === 0);
    withPlanned += Number(input.sources.some(({ downloadForecast }) => downloadForecast.plannedBytes > 0));
    withBothParts += Number(readsBothParts(input));
    withSharedService += Number(sharesService(input));
    withBothSources += Number(readsBothSources(input));
    withTwoRanges += Number(readsTwoRanges(input));
    const limit = input.requestDemand.report.forwardLimitSeconds;
    withLimitInside += Number(limit !== null && limit < input.durationSeconds);
    const { firstRequiredSegmentsSeconds: seconds, firstRequiredServices: named, reason } = predictPlaybackReadiness(input);
    assert.ok(seconds > 0, `round ${round} completes: ${reason}`);
    const same = completion => Number.isFinite(completion) && Math.abs(completion - seconds) <= 1e-9 * Math.max(1, seconds);
    const services = servicesOf(input);
    const others = services.filter(service => !isNamed(named, service));
    for (const factor of [1e-4, 0.05, 0.4, 0.9, 1.1, 2.5, 20, 1e4]) {
      for (const list of [...others.map(service => [service]), others]) {
        const completion = completionOf(list.reduce((input, service) => withService(input, service, factor), input));
        if (!same(completion)) {
          moved.push(`round ${round}, ${list.map(kindOf).join(" and ")} by ${factor}: ${seconds} to ${completion}`);
        }
      }
      for (const service of others) {
        changed.set(kindOf(service), changed.get(kindOf(service)) + 1);
        if (service.service === "planned-arrival") plans[factor < 1 ? "earlier" : "later"] += 1;
      }
    }
    for (const service of services.filter(service => isNamed(named, service))) {
      const completion = completionOf(withService(input, service, 0.4));
      if (Number.isFinite(completion) && !same(completion)) {
        namedThatMatter.add(kindOf(service));
        transfers.deliveryMoved += Number(service.service === "delivery" && input.linkTransfers !== undefined);
      }
    }
  }

  assert.deepEqual([...changed].filter(([, count]) => count === 0), [], "every kind of service was changed");
  assert.ok(plans.earlier > 0 && plans.later > 0, JSON.stringify(plans));
  assert.ok(withBothParts > 0, "some inputs read planned bytes and bytes with no plan in one range");
  assert.ok(withSharedService > 0, "some inputs have two sources of one download service");
  assert.ok(withBothSources > 0, "some inputs have a piece that reads both sources");
  assert.ok(withTwoRanges > 0, "some inputs have a piece that reads two ranges of one source");
  assert.ok(withPlanned > 0, "some inputs have planned bytes still missing");
  assert.ok(withLimitInside > 0, "some inputs have a forward limit that lies inside the film");
  assert.deepEqual(Object.entries(transfers).filter(([, count]) => count === 0), [],
    "some inputs have no media transfer, only finished ones, an open one and one that brought nothing, and a change of " +
    "the link moved a completion priced by them");
  // The changes reach the forecast: of each kind, one that is named moved a completion.
  assert.deepEqual([...namedThatMatter].sort(), EVERY_KIND);
  assert.deepEqual(moved.slice(0, 5), [], `${moved.length} changes moved the completion`);
});

// ---------------------------------------------------------------------------------------------------------------
// Stopped after the first required fragments (torrent-tv/meta#263, design section 5.1)
// ---------------------------------------------------------------------------------------------------------------

const STOP = "first-required-fragments";
const stopped = input => predictPlaybackReadiness({ ...input, stopAfter: STOP });
/** The fields of an answer beside the opening work, which every answer carries. */
const fieldsOf = ({ startupWork, ...fields }) => fields;

/** The stopped forecast answers with the whole one's completion and services, and with nothing of the passes after. */
function assertStoppedAsWhole(input, message) {
  const whole = predictPlaybackReadiness(input);
  const short = stopped(input);
  assert.ok(Number.isFinite(whole.firstRequiredSegmentsSeconds), `${message ?? ""} the whole forecast completes: ${whole.reason}`);
  assert.deepEqual(fieldsOf(short), { reason: null, firstRequiredSegmentsSeconds: whole.firstRequiredSegmentsSeconds,
    firstRequiredServices: whole.firstRequiredServices }, message);
  return whole;
}

/** The worked example with two pieces of each track in the near window and eight in its tail. */
const withTail = (services, facts = {}) => alike(services, { lookaheadSeconds: 8, forwardLimitSeconds: 30, ...facts });

test("stopped after the first required fragments the worked example completes at 4.21 s and 5.2 s as the whole forecast",
  () => {
    for (const [services, seconds] of [[OLDER, 4.21], [NEWER, 5.2]]) {
      const whole = assertStoppedAsWhole(withTail(services));
      near(whole.firstRequiredSegmentsSeconds, seconds);
      assert.equal(whole.demand.tail.mergedUntilSeconds, 30, "the tail the page asks for is on the link");
    }
  });

test("a tail that starts before the completion stops as the whole forecast", () => {
  assertStoppedAsWhole(alike(NEWER, { lookaheadSeconds: 4, forwardLimitSeconds: 30 }));
});

test("a tail fragment ahead in the page's queue stops as the whole forecast", () => {
  assertStoppedAsWhole(releasedTail());
});

test("a track that ends before the other stops as the whole forecast", () => {
  assertStoppedAsWhole(alike(NEWER, { audioPieces: 2, lookaheadSeconds: 8, forwardLimitSeconds: 30 }));
});

test("a tail made by new runs stops as the whole forecast", () => {
  const input = withTail(OLDER);
  for (const track of input.tracks) {
    track.openSeconds = 3;
    track.runs = track.runs.map(live => ({ ...live, end: 8 }));
  }

  assertStoppedAsWhole(input);
});

test("pieces that wait for planned arrivals, near and in the tail, stop as the whole forecast", () => {
  const input = measuredScene({ pieces: 4, arrivals: [2, 3, 4, 5], lookaheadSeconds: 2,
    runs: [run({ state: "producing", end: 4 })] });
  input.sources[0].downloadRateReadings = [{ at: NOW, value: MB }];

  const whole = assertStoppedAsWhole(input);

  assert.ok(whole.firstRequiredServices.some(entry => entry.service === "planned-arrival"));
});

test("new runs that copy their input stop as the whole forecast", () => {
  assertStoppedAsWhole(measuredScene({ pieces: 4, lookaheadSeconds: 2, input: copied() }));
});

test("over rates, near windows and forward limits the stopped forecast completes as the whole one",
  () => {
    for (const videoSpeed of [0.5, 1, 2]) {
      for (const audioSpeed of [0.9, 1, 2.5]) {
        for (const lookaheadSeconds of [4, 8, 120]) {
          for (const forwardLimitSeconds of [null, 12, 40]) {
            assertStoppedAsWhole(alike({ ...OLDER, videoSpeed, audioSpeed }, { lookaheadSeconds, forwardLimitSeconds }),
              JSON.stringify({ videoSpeed, audioSpeed, lookaheadSeconds, forwardLimitSeconds }));
          }
        }
      }
    }
  });

test("a stopped forecast whose completion never comes says that a service is not advancing", () => {
  const input = measuredScene({ runs: [run({ state: "producing" })] });
  input.linkReadings = [{ at: NOW, value: 0 }];

  assert.deepEqual(fieldsOf(stopped(input)), { reason: "service-not-advancing", firstRequiredSegmentsSeconds: null,
    firstRequiredServices: predictPlaybackReadiness(input).firstRequiredServices });
});

test("a stopped forecast with an unmeasured required track says that its processing is unmeasured", () => {
  const input = alike(OLDER, { soundtrackFragments: [] });

  assert.deepEqual(fieldsOf(stopped(input)), { reason: UNMEASURED, firstRequiredSegmentsSeconds: null,
    firstRequiredServices: [{ ...SOUND_PROCESSING, reason: UNMEASURED }] });
});

/** Twenty pieces of which the near window holds two, from a swarm that brings one in two seconds. */
function slowSwarm({ rate = MB / 2, held = 0 } = {}) {
  const input = measuredScene({ pieces: 20, lookaheadSeconds: 2, runs: [run({ state: "producing", end: 20 })] });
  input.sources = [{ ...input.sources[0], residence: held > 0 ? [{ start: 0, end: held * MB, location: "memory" }] : [],
    downloadForecast: { measuredAt: NOW, ranges: [] }, ...(rate === null ? {} : { downloadRateReadings: [{ at: NOW, value: rate }] }) }];
  return input;
}

test("a rest of the film that does not fit the room does not refuse a stopped forecast", () => {
  const short = { ...slowSwarm(), sourceStorageBytes: 1 };
  assert.equal(predictPlaybackReadiness(short).reason, "cushion-exceeds-storage");
  const roomy = predictPlaybackReadiness(slowSwarm());
  assert.ok(Number.isFinite(roomy.firstRequiredSegmentsSeconds), roomy.reason);

  const answer = stopped(short);

  assert.equal(answer.reason, null);
  assert.equal(answer.firstRequiredSegmentsSeconds, roomy.firstRequiredSegmentsSeconds);
  assert.deepEqual(answer.firstRequiredServices, roomy.firstRequiredServices);
});

test("a tail whose source gives nothing does not refuse a stopped forecast", () => {
  const input = slowSwarm({ rate: null, held: 2 });
  const whole = predictPlaybackReadiness(input);
  assert.equal(whole.reason, "download-rate-unavailable", "the whole forecast refuses for the tail");

  const answer = stopped(input);

  assert.equal(answer.reason, null);
  assert.ok(Number.isFinite(answer.firstRequiredSegmentsSeconds), JSON.stringify(answer));
});

for (const [what, reason, input] of [
  ["no link rate", "link-rate-unavailable", () => ({ ...slowPageScene(), linkReadings: [] })],
  ["a near piece whose source gives nothing", "download-rate-unavailable", () => slowSwarm({ rate: null })],
  ["a live run that is stopped", "encoder-run-stopped", () => measuredScene({ runs: [run({ state: "stopped" })] })],
  ["a page that reports no request demand", "request-demand-unavailable", () => {
    const stated = withResourceFacts(slowPageScene());
    const requestDemand = releasedDemandOf(stated);
    return { ...stated, requestDemand: { ...requestDemand, report: { ...requestDemand.report, available: false } } };
  }],
  ["a film the page holds to its end", "client-buffer-covers-end", () => workedExample({ held: [{ start: 0, end: 40 }] }).input]
]) {
  test(`${what} answers a stopped forecast as the whole one`, () => {
    const facts = input();
    const whole = predictPlaybackReadiness(facts);
    assert.equal(whole.reason, reason);

    assert.deepEqual(fieldsOf(stopped(facts)), fieldsOf(whole));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The fragment the held test names, near the viewer, past the near window or nowhere
// ---------------------------------------------------------------------------------------------------------------

/** Each track's held-test fragment, of a near window of 8 s: pieces 0 and 1 near, 2 to 9 in the tail. */
const heldTestOf = input => predictPlaybackReadiness(input).demand.required.map(({ heldTestIndex }) => heldTestIndex);
const nearTwo = (facts = {}) => workedExample({ lookaheadSeconds: 8, ...facts }).input;

test("the held test names the first piece of the near window the page does not hold", () => {
  assert.deepEqual(heldTestOf(nearTwo({ held: [{ start: 0, end: 4 }] })), [1, 1]);
});

test("the held test names the first piece past the near window the page does not hold", () => {
  assert.deepEqual(heldTestOf(nearTwo({ held: [{ start: 0, end: 8 }] })), [2, 2]);
  assert.deepEqual(heldTestOf(nearTwo({ held: [{ start: 0, end: 22 }] })), [5, 5]);
  assert.deepEqual(heldTestOf(nearTwo({ held: [{ start: 0, end: 8 }, { start: 12, end: 40 }] })), [2, 2]);
});

test("the held test takes the tail in media order whatever order its pieces are stated in", () => {
  const input = nearTwo({ held: [{ start: 0, end: 16 }] });
  for (const track of input.tracks) track.tailSegments = track.segments.slice(2).reverse();

  assert.deepEqual(heldTestOf(input), [4, 4]);
});

test("the held test names no piece for a track the page holds to its end", () => {
  assert.deepEqual(heldTestOf(nearTwo({ soundtrackHeld: [{ start: 0, end: 40 }] })), [0, null]);
});

// ---------------------------------------------------------------------------------------------------------------
// The link is priced by the viewer's last media transfers (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/** A finished media transfer on the page's clock, in milliseconds. */
const transfer = (startedAt, endedAt, bytes) => ({ startedAt, endedAt, bytes, open: false });
/** A large one, then a small fast one after it. */
const SMALL_AFTER_LARGE = [transfer(0, 8000, 40), transfer(8000, 8010, 5)];
/** A fast finished one and then one still open. */
const SLOW_OPEN = [transfer(0, 1000, 40), { startedAt: 1000, endedAt: 9000, bytes: 40, open: true }];
/** 5,000,000 bytes over 4 s, one transfer inside the other. */
const SIDE_BY_SIDE = [transfer(0, 4000, 4_000_000), transfer(1000, 2000, 1_000_000)];

/** 4 s of media in the page, the next piece made and 40 bytes long, and a link sample of 320 bit/s. */
function transferScene(linkTransfers, overrides = {}, trackFacts = {}) {
  const base = input({ bufferedAheadSeconds: 4 });
  const tracks = [{ ...base.tracks[0], processedSeconds: 8, readySegmentIndices: [0, 1],
    segmentSizesBytes: new Map([[0, 40], [1, 40]]), ...trackFacts }];
  return { ...base, tracks, ...(linkTransfers === undefined ? {} : { linkTransfers }), ...overrides };
}

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} against ${expected}`);

test("the start waits for the time of the last bytes, not for the rate of the small fast transfer",
  () => {
    const forecast = predictPlaybackReadiness(transferScene(SMALL_AFTER_LARGE));

    assert.equal(forecast.ready, false);
    closeTo(forecast.delaySeconds, 3.01);
  });

test("the start waits for the time the open transfer takes", () => {
  assert.equal(predictPlaybackReadiness(transferScene(SLOW_OPEN.slice(0, 1))).delaySeconds, 0, "without it");

  const forecast = predictPlaybackReadiness(transferScene(SLOW_OPEN));

  assert.equal(forecast.ready, false);
  closeTo(forecast.delaySeconds, 4);
});

test("a viewer with media transfers needs no link sample", () => {
  for (const linkReadings of [[], null]) {
    const forecast = predictPlaybackReadiness(transferScene(SMALL_AFTER_LARGE, { linkReadings }));

    assert.equal(forecast.reason, "minimum-safe-delay");
    closeTo(forecast.delaySeconds, 3.01);
  }
});

test("without a media transfer with bytes the newest link sample is the price and the line says none was read",
  () => {
    // 40 bit/s: the piece of 40 bytes takes 8 s.
    const linkReadings = [{ at: 10_000, value: 40 }];
    const fieldsBesideReplay = forecast => {
      const { linkReplay, ...fields } = forecast;
      assert.equal(linkReplay, null);
      return fields;
    };
    const without = predictPlaybackReadiness(transferScene(undefined, { linkReadings }));
    assert.equal(without.delaySeconds, 4);

    for (const transfers of [[], [transfer(0, 1000, 0)], [transfer(500, 500, 40)]]) {
      assert.deepEqual(fieldsBesideReplay(predictPlaybackReadiness(transferScene(transfers, { linkReadings }))),
        fieldsBesideReplay(without));
    }
  });

/**
 * The same viewer with ten more pieces of 4 s past the near window, 400 bytes in all, to be encoded at 2x. The
 * transfers: 400 bytes in 400 s and then 40 bytes in 0.1 s. The near piece takes the fast one, so the rest is what the
 * slow one brought, 400 s; priced from the newest bytes again it would be 360.1 s, and at the link sample 10 s.
 */
function tailTransferScene(trackFacts = {}) {
  const tailSegments = Array.from({ length: 10 }, (_, index) => ({ index: index + 2, startSeconds: 8 + index * 4,
    endSeconds: 12 + index * 4, sourceInputs: [] }));
  return transferScene([transfer(0, 400_000, 400), transfer(500_000, 500_100, 40)], { durationSeconds: 48 },
    { durationSeconds: 48, segmentCount: 12, tailSegments, ...trackFacts });
}

test("the rest of the film is priced after the bytes the near pieces take", () => {
  const forecast = predictPlaybackReadiness(tailTransferScene());

  // Delivered at 400.1 s, of which the film's 44 s past the reserve cover 44.
  closeTo(forecast.delaySeconds, 356.1);
});

test("the rest of a track whose page processing is measured is priced after the near pieces' bytes as well",
  () => {
    // One fragment of 100 bytes processed in 1 s: 4 s for the 400 bytes of the rest, after their delivery.
    const measured = { fragmentService: { snapshotAt: 30_000, media: { samples: [{ fragmentId: "video-0",
      fragmentSequence: 0, partIndex: null, bytes: 100,
      eventAgesMs: { loadEnd: 1000, parseStart: 1000, parseEnd: 500, bufferingEnd: 0 } }] } },
    browserAppends: { video: { media: { samples: [{ fragmentId: "video-0", ageMs: 0, executeMs: 500 }] } } } };

    closeTo(predictPlaybackReadiness(tailTransferScene(measured)).delaySeconds, 360.1);
  });

test("the forecast says what it priced the link from", () => {
  const replayOf = transfers => predictPlaybackReadiness(transferScene(transfers)).linkReplay;
  const rounded = replay => {
    assert.ok(replay, "the answer states linkReplay");
    return Object.fromEntries(Object.entries(replay).map(([name, value]) => [name, Math.round(value * 1e6) / 1e6]));
  };

  assert.deepEqual(rounded(replayOf(SIDE_BY_SIDE)), { transfers: 2, open: 0, heldBytes: 5_000_000, busySeconds: 4,
    scheduledBytes: 40, scheduledSeconds: 0.00004 });
  assert.deepEqual(rounded(replayOf(SMALL_AFTER_LARGE)), { transfers: 2, open: 0, heldBytes: 45, busySeconds: 8.01,
    scheduledBytes: 40, scheduledSeconds: 7.01 });
  assert.deepEqual(rounded(replayOf(SLOW_OPEN)), { transfers: 2, open: 1, heldBytes: 80, busySeconds: 9,
    scheduledBytes: 40, scheduledSeconds: 8 });
});

// ---------------------------------------------------------------------------------------------------------------
// A wait is not counted for the link once the page is full (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/** 4,000,000 bytes in 8 s, so a piece of the film below takes 8 s on the link and plays 4 s. */
const HALF_SPEED = [transfer(0, 8000, 4_000_000)];
/** A piece of 4,000,000 bytes brought in so many milliseconds. */
const pieceIn = milliseconds => [transfer(0, milliseconds, 4_000_000)];
const MADE_AT = 10_000;

/**
 * A film of 600 s in pieces of 4 s and 4,000,000 bytes, all made and their source held, a reserve of 4 s, a near
 * window of 120 s, an idle loader of a page that holds `heldSeconds` from the position and states `forwardLimitSeconds`,
 * one kept transfer at half the film's speed and no measured page processing.
 */
function pageScene({ now = MADE_AT, positionSeconds = 0, heldSeconds = 120, forwardLimitSeconds = 120,
  durationSeconds = 600, pieceBytes = 4_000_000, bitsPerMediaSecond = 8_000_000, madePieces = null, encoderSpeed = 20,
  linkTransfers = HALF_SPEED, linkBitsPerSecond = 100e6 } = {}) {
  const segments = Array.from({ length: Math.ceil(durationSeconds / 4) }, (_, index) => ({ index,
    startSeconds: index * 4, endSeconds: (index + 1) * 4,
    sourceInputs: [{ sourceId: "source", ranges: [{ start: index * pieceBytes, end: (index + 1) * pieceBytes }] }] }));
  const made = madePieces ?? segments.length;
  const track = { id: "video", sourceIds: ["source"], processedSeconds: Math.min(durationSeconds, made * 4),
    ...packetRunFacts(), bitsPerMediaSecond, readings: [{ at: now, value: encoderSpeed }], segments,
    readySegmentIndices: segments.slice(0, made).map(({ index }) => index),
    segmentSizesBytes: new Map(segments.map(({ index }) => [index, pieceBytes])),
    clientRanges: heldSeconds > 0 ? [{ start: positionSeconds, end: positionSeconds + heldSeconds }] : [] };
  return { now, positionSeconds, durationSeconds, bufferedAheadSeconds: heldSeconds, bufferLimitSeconds: 600,
    reserveSeconds: 4, lookaheadSeconds: 120,
    sources: [{ id: "source", complete: true, bytesPerMediaSecond: pieceBytes / 4, readings: [] }],
    tracks: [track], linkReadings: [{ at: now, value: linkBitsPerSecond }], linkTransfers,
    requestDemand: { capture: CAPTURE, receivedAtAgeMs: 0, outputs: [outputFacts("session-video")],
      report: demandReport({ streams: { video: stream("IDLE") }, forwardLimitSeconds }) } };
}

/** What the answer says of the wait and of what the full page bounded, seconds to the microsecond. */
function waitOf(forecast) {
  const rounded = value => Math.round(value * 1e6) / 1e6;
  return { ready: forecast.ready, delaySeconds: forecast.delaySeconds === null ? null : rounded(forecast.delaySeconds),
    pageFull: forecast.pageFull === undefined ? undefined
      : { atSeconds: rounded(forecast.pageFull.atSeconds),
        linkDelaySeconds: rounded(forecast.pageFull.linkDelaySeconds) } };
}

const waitFor = facts => waitOf(predictPlaybackReadiness(pageScene(facts)));
const bounded = (delaySeconds, atSeconds, linkDelaySeconds) =>
  ({ ready: delaySeconds === 0, delaySeconds, pageFull: { atSeconds, linkDelaySeconds } });
const unbounded = delaySeconds => ({ ready: delaySeconds === 0, delaySeconds, pageFull: undefined });

test("a full page is ready: what it does not ask for brings no wait", () => {
  assert.deepEqual(waitFor(), bounded(0, 0, 364));
});

test("a full page of a two hour film over a slower link is ready, at the snapshot and an hour later",
  () => {
    const film = { durationSeconds: 7_194.917, pieceBytes: 3_500_000, bitsPerMediaSecond: 7_000_000,
      linkTransfers: [transfer(0, 129_877, 89_939_732)] };

    for (const now of [0, 3_600_000]) {
      const forecast = predictPlaybackReadiness(pageScene({ ...film, now }));

      assert.equal(forecast.delaySeconds, 0, `at ${now}`);
      assert.equal(forecast.ready, true);
      assert.ok(Math.abs(forecast.pageFull.linkDelaySeconds - 1_748.5) < 0.1, `${forecast.pageFull.linkDelaySeconds}`);
    }
  });

test("a page that fills holds the start until it is full", () => {
  assert.deepEqual(waitFor({ heldSeconds: 40 }), bounded(160, 160, 524));
});

test("the page is full when the pieces it asks for past the near window have come too", () => {
  // Pieces 10 to 29 of the near window in 160 s, then those from 120 s to the limit at 200 s in 160 s more.
  assert.deepEqual(waitFor({ heldSeconds: 40, forwardLimitSeconds: 200 }), bounded(320, 320, 524));
});

test("the page is full only when it has processed what it asked for", () => {
  const input = pageScene({ heldSeconds: 40 });
  // One fragment of 4,000,000 bytes processed in 1 s.
  Object.assign(input.tracks[0], { fragmentService: { snapshotAt: 30_000, media: { samples: [{ fragmentId: "video-0",
    fragmentSequence: 0, partIndex: null, bytes: 4_000_000,
    eventAgesMs: { loadEnd: 1000, parseStart: 1000, parseEnd: 500, bufferingEnd: 0 } }] } },
  browserAppends: { video: { media: { samples: [{ fragmentId: "video-0", ageMs: 0, executeMs: 500 }] } } } });

  // Twenty pieces of 8 s on the link and 1 s in the page, one after another, and then the 120 of the rest: in the page
  // at 1,260 s, with 596 s of film before the last.
  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(180, 180, 664));
});

/** The scene with a required soundtrack, a tenth of the picture's bytes if not stated, idle and held for `heldSeconds`. */
function withSoundtrack(input, heldSeconds, pieceBytes = 400_000) {
  const [video] = input.tracks;
  input.requiredAudio = true;
  input.tracks.push({ ...video, id: "audio", bitsPerMediaSecond: pieceBytes * 2,
    segmentSizesBytes: new Map(video.segments.map(({ index }) => [index, pieceBytes])),
    clientRanges: [{ start: 0, end: heldSeconds }] });
  input.requestDemand.outputs.push(outputFacts("session-audio"));
  input.requestDemand.report.streams.audio = stream("IDLE");
  return input;
}

test("with two required tracks the page is full when the one that still loads has done", () => {
  const input = withSoundtrack(pageScene({ heldSeconds: 40 }), 120);

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(160, 160, 620));
});

test("what is said is the largest of the delays the full page bounded, whichever track it is of", () => {
  // The limit at 60 s. The picture's last piece is in the page at 263.2 s with 116 s before it, the soundtrack's at
  // 255.2 s with as much: 147.2 and 139.2 s of delay, and the page is full with the picture's piece at 56 s.
  const input = withSoundtrack(pageScene({ durationSeconds: 120, heldSeconds: 0, forwardLimitSeconds: 60 }), 4);

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(131.2, 131.2, 147.2));
});

test("the page is full when the last to come of what it asked for has come, though another is here already", () => {
  // Each track lacks one piece before the limit: the picture's, asked for first, takes 8 s, the soundtrack's has all
  // its bytes.
  const input = withSoundtrack(pageScene({ heldSeconds: 116 }), 116);
  input.requestDemand.report.streams.video = stream("FRAG_LOADING", 29, 1000);
  input.requestDemand.report.streams.audio = stream("PARSED", 29);

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(8, 8, 468));
});

test("the limit that lies inside the near window bounds the wait for the pieces beyond it", () => {
  const waits = [60, 40, 0].map(heldSeconds => waitFor({ heldSeconds, forwardLimitSeconds: 60 }));

  assert.deepEqual(waits, [bounded(0, 0, 484), bounded(40, 40, 524), bounded(120, 120, 604)]);
});

test("a piece that begins before the limit and ends past it fills the page, and the next is asked for 2 s after the start",
  () => {
  // The limit at 62 s: the piece from 60 to 64 s is the sixth after the 40 s held. The page asks for the one at 64 s
  // 2 s after the start, so a start at 46 s has it come at 48 s, when the link is free.
  assert.deepEqual(waitFor({ heldSeconds: 40, forwardLimitSeconds: 62 }), bounded(46, 48, 524));
});

test("the limit is counted from the viewer's position", () => {
  const input = pageScene({ positionSeconds: 200, heldSeconds: 40, forwardLimitSeconds: 60 });
  // The page holds the piece that ends at the position too, so it asks for none before 240 s.
  input.tracks[0].clientRanges = [{ start: 196, end: 240 }];

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(40, 40, 324));
});

test("a link that keeps up with the film bounds nothing", () => {
  const linkTransfers = [transfer(0, 3800, 4_000_000)];

  for (const heldSeconds of [40, 120]) {
    assert.deepEqual(waitFor({ heldSeconds, linkTransfers }), unbounded(0), `${heldSeconds} s held`);
  }
});

test("a film that ends before the limit bounds nothing", () => {
  assert.deepEqual(waitFor({ durationSeconds: 120, heldSeconds: 40 }), unbounded(44));
});

test("a page that holds past its limit in the middle of a piece asks for nothing and is ready", () => {
  // The limit at 62 s, inside the piece from 60 to 64 s, of which the page holds 3 s: its stream is gated.
  assert.deepEqual(waitFor({ heldSeconds: 63, forwardLimitSeconds: 62 }), bounded(0, 0, 484));
});

test("an open request that is not for media does not keep a full page from being full", () => {
  // The page's probe while it waits: 4,000,000 bytes, 8 s on the link.
  const input = pageScene();
  input.requestDemand.report.open = [request("/api/link-probe?bytes=4000000", { link: "probe" })];

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(0, 0, 372));
});

test("a delay as long as the time until the page is full is not said as bounded", () => {
  // 30 pieces are in the page at 240 s, and the 116 s of film after the limit take 232 s more, 232 s before the
  // film needs its end: 240 s of delay.
  assert.deepEqual(waitFor({ durationSeconds: 236, heldSeconds: 0 }), unbounded(240));
});

test("a delay of the tail's production is not said as bounded when the page asks for the whole film", () => {
  // The limit at 700 s of a 600 s film: the tail's 440 s still to encode at a fifth of the film's speed take 2,200 s,
  // and its bytes are on the link's schedule, so none of them waits for playback to advance.
  const forecast = predictPlaybackReadiness(pageScene({ madePieces: 40, encoderSpeed: 0.2, forwardLimitSeconds: 700 }));

  assert.deepEqual(waitOf(forecast), unbounded(1604));
  assert.equal(forecast.holdingBy.kind, "production");
});

test("without a stated forward limit nothing is bounded", () => {
  const input = pageScene({ heldSeconds: 40 });
  input.requestDemand = releasedDemandOf(withResourceFacts(input));

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), unbounded(524));
});

test("production does not hold a full page over a link that is slower than the encoder", () => {
  // 40 pieces made, the 110 after them 8 s each to encode and 8 s each on the link: the link comes to each when it is
  // made, and a wait makes no stop shorter.
  assert.deepEqual(waitFor({ madePieces: 40, encoderSpeed: 0.5 }), bounded(0, 0, 364));
});

test("production holds a full page over a link that keeps ahead of the encoder", () => {
  // The last piece is made at 880 s and is on the link for 4.4 s, with 596 s of film before it.
  const forecast = predictPlaybackReadiness(pageScene({ madePieces: 40, encoderSpeed: 0.5, linkTransfers: pieceIn(4400) }));

  closeTo(forecast.delaySeconds, 288.4);
  assert.equal(forecast.holdingBy.kind, "production");
});

test("the source does not hold a full page over a link that is slower than the source", () => {
  // The bytes of the near window's 30 pieces are held; the 440,000,000 that the film after it takes come at 500,000
  // bytes a second, 8 s for a piece, as long as the link takes. The 110 last pieces are still to make.
  const input = pageScene({ madePieces: 40 });
  input.sourceStorageBytes = 1e12;
  input.sources = [{ id: "source", complete: false, fileOffset: 0, fileLength: 600_000_000, pieceLength: 4_000_000,
    residence: [{ start: 0, end: 120_000_000, location: "memory" }],
    downloadForecast: { measuredAt: MADE_AT, ranges: [] },
    downloadRateReadings: [{ at: MADE_AT, value: 500_000 }] }];

  assert.deepEqual(waitOf(predictPlaybackReadiness(input)), bounded(0, 0, 364));
});

test("a near piece beyond the limit is waited for until it is made and then brought", () => {
  // Fifteen pieces made, the fifteen beyond the limit of 60 s still to encode at a fifth of the film's speed. The last
  // is made at 300 s and in the page at 308; of a full page with every piece made it would be there 120 s after the start.
  const forecast = predictPlaybackReadiness(pageScene({ durationSeconds: 120, heldSeconds: 40, forwardLimitSeconds: 60,
    madePieces: 15, encoderSpeed: 0.2 }));

  assert.deepEqual(waitOf(forecast), bounded(188, 40, 192));
  assert.equal(forecast.holdingBy.kind, "delivery");
});

test("a full page is not held when the link sample was the price", () => {
  const forecast = predictPlaybackReadiness(pageScene({ linkTransfers: [], linkBitsPerSecond: 4e6 }));

  assert.equal(forecast.linkReplay, null);
  assert.deepEqual(waitOf(forecast), bounded(0, 0, 364));
});

test("the small fast transfer and the open one still hold the start of a page that states its forward limit", () => {
  for (const [linkTransfers, delaySeconds] of [[SMALL_AFTER_LARGE, 3.01], [SLOW_OPEN, 4]]) {
    const input = transferScene(linkTransfers);
    input.requestDemand = releasedDemandOf(withResourceFacts(input));
    input.requestDemand.report.forwardLimitSeconds = 30;

    assert.deepEqual(waitOf(predictPlaybackReadiness(input)), unbounded(delaySeconds));
  }
});

/** The scene with its tracks as the server gives them: the pieces after the near window apart from those in it. */
function asServed(input) {
  const nearEnd = input.positionSeconds + input.lookaheadSeconds;
  const tracks = input.tracks.map(track => ({ ...track, durationSeconds: input.durationSeconds,
    segmentCount: track.segments.length, segments: track.segments.filter(({ startSeconds }) => startSeconds < nearEnd),
    tailSegments: track.segments.filter(({ startSeconds }) => startSeconds >= nearEnd) }));
  return { ...input, tracks };
}

/** The scene with pieces of a track still to make, `processingRanges` ending at the first of them. */
function withMissing(input, trackIndex, missing) {
  const madeSeconds = Math.min(...missing) * 4;
  const tracks = input.tracks.map((track, index) => index !== trackIndex ? track : { ...track,
    processedSeconds: madeSeconds, processingRanges: [{ start: 0, end: madeSeconds }],
    readySegmentIndices: track.segments.map(piece => piece.index).filter(piece => !missing.includes(piece)) });
  return { ...input, tracks };
}

/** The scene with the bytes of some of a track's pieces here only in so many seconds, `[piece, seconds]` each. */
function withLateSource(input, arrivals, trackIndex = 0) {
  const { id, segments, segmentSizesBytes } = input.tracks[trackIndex];
  const pieceLength = segmentSizesBytes.get(0);
  const bytesOf = index => ({ start: index * pieceLength, end: (index + 1) * pieceLength });
  const late = new Map(arrivals);
  const source = { id: `${id}-file`, complete: false, fileOffset: 0, fileLength: segments.length * pieceLength, pieceLength,
    residence: segments.filter(({ index }) => !late.has(index)).map(({ index }) => ({ ...bytesOf(index), location: "memory" })),
    downloadForecast: { measuredAt: input.now, ranges: arrivals.map(([index, seconds]) => ({ ...bytesOf(index),
      availableAt: input.now + seconds * 1000 })) },
    downloadRateReadings: [{ at: input.now, value: 5_000_000 }] };
  const scene = withMissing(input, trackIndex, [...late.keys()]);
  scene.tracks[trackIndex] = { ...scene.tracks[trackIndex], sourceIds: [source.id], segments: segments.map(piece =>
    ({ ...piece, sourceInputs: [{ sourceId: source.id, ranges: [bytesOf(piece.index)] }] })) };
  return { ...scene, sourceStorageBytes: 1e12, sources: [...input.sources, source] };
}

/** The forecast of a scene whose link takes 4.4 s for 4 s of film and one piece of which is late. */
const lateForecast = (piece, seconds, facts) => predictPlaybackReadiness(asServed(withLateSource(
  pageScene({ durationSeconds: 3600, linkTransfers: pieceIn(4400), ...facts }), [[piece, seconds]])));

test("a full page waits for the late piece it asks for at the start", () => {
  // The 870 pieces from 120 s take 3,828 s after the 150, and 3,596 s of film are before the last: 382 without the limit.
  const forecast = lateForecast(30, 150);

  assert.deepEqual(waitOf(forecast), bounded(150, 0, 382));
  assert.equal(forecast.holdingBy.kind, "source");
});

test("a late piece further on is waited for less, by the time the link is busy before it", () => {
  // The six pieces before the one at 144 s are on the link for 26.4 s after the start.
  closeTo(lateForecast(36, 150).delaySeconds, 123.6);
});

test("a late piece that is here before the link is free for it brings no wait", () => {
  assert.equal(lateForecast(36, 20).delaySeconds, 0);
});

test("a page that fills before the late piece is here waits for the piece", () => {
  // The 20 pieces before the limit are in the page at 88 s.
  assert.deepEqual(waitOf(lateForecast(30, 150, { heldSeconds: 40 })), bounded(150, 88, 382));
});

test("a wait that prevents every stop is stated whole", () => {
  // The piece at 60 s is here at 100 s and made in 0.2; the 135 from it on take 594 s, and 596 s of film are before
  // the last.
  const forecast = lateForecast(15, 100, { durationSeconds: 600, heldSeconds: 60, forwardLimitSeconds: 60 });

  assert.deepEqual(waitOf(forecast), unbounded(98.2));
});

test("the last piece is waited for until it is made and then brought", () => {
  // 8 s to make a piece and 3 s to bring it. The last of 120 s is made at 120 and begins at 116, of 180 s at 240 and 176.
  const delays = [120, 180].map(durationSeconds => {
    const missing = Array.from({ length: durationSeconds / 4 - 15 }, (_, index) => 15 + index);
    const input = pageScene({ durationSeconds, heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5,
      linkTransfers: pieceIn(3000) });
    return waitOf(predictPlaybackReadiness(asServed(withMissing(input, 0, missing)))).delaySeconds;
  });

  assert.deepEqual(delays, [7, 67]);
});

/** Pieces of 4 s from 8 s after the position on, each ready at its time and so long on the link. */
const lacking = (linkSeconds, ...readyAt) => readyAt.map((at, index) => ({ distance: 8 + index * 4, readyAt: at, linkSeconds }));
const stopsAfter = (waitSeconds, ...tracks) => stopSecondsOf({ waitSeconds, limitSeconds: 8, tracks });

test("the page model: over a slower link a wait of a full page makes no stop shorter", () => {
  // From the start the pieces come at 6, 12 and 18 s and are needed at 8, 12 and 16; after 5 s all of it is 5 s later.
  for (const waitSeconds of [0, 5]) assert.equal(stopsAfter(waitSeconds, lacking(6, 0, 0, 0)), 2);
});

test("the page model: a wait makes the stop for a late piece shorter by as much", () => {
  // The first piece is ready at 20 s, in the page at 23, and needed 8 s after the start. The next is there in time.
  assert.deepEqual([0, 10, 15, 16].map(waitSeconds => stopsAfter(waitSeconds, lacking(3, 20, 0))), [15, 5, 0, 0]);
});

test("the page model: the soundtrack comes while the picture's late piece is waited for", () => {
  // The picture's second piece is ready at 30 s, in the page at 33 and needed 12 s after the start. The soundtrack's
  // does not come after it: then the stop would be longer by its second on the link.
  assert.deepEqual([0, 21].map(waitSeconds => stopsAfter(waitSeconds, lacking(3, 0, 30), lacking(1, 0, 0))), [21, 0]);
});

test("the page model: a stop moves when the page comes to ask for what is beyond its limit", () => {
  // The picture's piece at 8 s is in the page at 33. The one at 20 s is in reach 4 s later, at 37, takes 10 s and is
  // needed 12 s after the first, at 45.
  const pieces = [{ distance: 8, readyAt: 30, linkSeconds: 3 }, { distance: 20, readyAt: 0, linkSeconds: 10 }];

  assert.equal(stopsAfter(0, pieces), 27);
});

test("the page model: what is out of reach is not brought while a stop lasts", () => {
  // The soundtrack's piece at 16 s is in reach only once playback passes the picture's at 8 s, in the page at 33: it is
  // in the page at 43 and needed at 41.
  assert.equal(stopsAfter(0, lacking(3, 30), [{ distance: 16, readyAt: 0, linkSeconds: 10 }]), 27);
});

/** Two or three stretches of 1 to 25 pieces with 1 to 40 others between them, somewhere from `first` to `last`. */
function brokenStretches(whole, first, last) {
  for (;;) {
    const lengths = Array.from({ length: whole(2, 3) }, () => whole(1, 25));
    const gaps = lengths.map((_, index) => index === 0 ? 0 : whole(1, 40));
    const spare = last - first + 1 - [...lengths, ...gaps].reduce((sum, count) => sum + count, 0);
    if (spare < 0) continue;
    let next = first + whole(0, spare);
    return lengths.flatMap((length, index) => {
      const from = next + gaps[index];
      next = from + length;
      return Array.from({ length }, (_, place) => from + place);
    });
  }
}

test("the page model: two uneven tracks fill up to the same limit", () => {
  // The limit at 12 s, 3 s for a piece, the picture held to 8 s and the soundtrack to 4. The three pieces before the limit
  // come at 3, 6 and 9 s, the two at 12 s after them at 12 and 15.
  const from = distance => lacking(3, 0, 0, 0).map((piece, index) => ({ ...piece, distance: distance + index * 4 }))
    .filter(piece => piece.distance <= 12);
  const stops = [0, 1, 3].map(waitSeconds => stopSecondsOf({ waitSeconds, limitSeconds: 12, tracks: [from(8), from(4)] }));

  assert.deepEqual(stops, [3, 2, 0]);
});

/**
 * A drawn scene of a full page: what the forecast is asked, and the same page for the model. The late track has one to
 * three pieces whose source is late, or an encoder that still has to make a run of pieces, to the film's end in half.
 * With `exact` the page holds nothing before the position; with `broken` the encoder has two or three stretches of
 * pieces to make, made ones between them. Neither changes what the plain scenes draw.
 */
function drawnScene(random, { exact = false, broken = false } = {}) {
  const between = (least, most) => least + random() * (most - least);
  const whole = (least, most) => Math.floor(between(least, most + 1));
  const pick = list => list[Math.floor(random() * list.length)];
  const kinds = { limit: pick([16, 60, 120]), position: pick([0, 200]), tracks: pick([1, 2]), late: pick(["source", "encoder"]) };
  if (broken) kinds.late = "encoder";
  const heldEnd = kinds.position + kinds.limit;
  const durationSeconds = heldEnd + 4 * whole(20, 150);
  const [firstPiece, lastPiece] = [heldEnd / 4, durationSeconds / 4 - 1];
  const linkMs = whole(2500, 6000);
  const encoderSpeed = kinds.late === "encoder" ? between(0.3, 2) : 20;
  const pieceMadeIn = 4 / encoderSpeed;
  let input = pageScene({ positionSeconds: kinds.position, heldSeconds: kinds.limit, forwardLimitSeconds: kinds.limit,
    durationSeconds, encoderSpeed, linkTransfers: pieceIn(linkMs) });
  if (kinds.tracks === 2) input = withSoundtrack(input, heldEnd);
  for (const track of input.tracks) track.clientRanges = [{
    start: exact ? kinds.position : Math.max(0, kinds.position - 4), end: heldEnd }];
  const lateTrack = whole(0, kinds.tracks - 1);
  const readyAt = new Map();
  if (kinds.late === "source") {
    const arrivals = new Map(Array.from({ length: whole(1, 3) }, () => [whole(firstPiece, lastPiece), between(5, 300)]));
    for (const [piece, seconds] of arrivals) readyAt.set(piece, seconds + pieceMadeIn);
    input = withLateSource(input, [...arrivals].sort(([one], [other]) => one - other), lateTrack);
  } else if (broken) {
    const missing = brokenStretches(whole, firstPiece, lastPiece);
    kinds.stretches = missing.filter(piece => !missing.includes(piece - 1)).length;
    missing.forEach((piece, place) => readyAt.set(piece, (place + 1) * pieceMadeIn));
    input = withMissing(input, lateTrack, missing);
  } else {
    const first = whole(firstPiece, lastPiece);
    const last = pick([lastPiece, Math.min(lastPiece, first + whole(0, 30))]);
    for (let piece = first; piece <= last; piece += 1) readyAt.set(piece, (piece - first + 1) * pieceMadeIn);
    input = withMissing(input, lateTrack, [...readyAt.keys()]);
  }
  const linkSeconds = [linkMs / 1000, linkMs / 10_000].slice(0, kinds.tracks);
  const tracks = linkSeconds.map((seconds, trackIndex) => Array.from({ length: lastPiece - firstPiece + 1 }, (_, index) =>
    ({ distance: kinds.limit + index * 4, linkSeconds: seconds,
      readyAt: trackIndex === lateTrack ? readyAt.get(firstPiece + index) ?? 0 : 0 })));
  const stopsAt = waitSeconds => stopSecondsOf({ waitSeconds, limitSeconds: kinds.limit, tracks });
  return { kinds, input: asServed(input), stopsAt, pieceSeconds: linkSeconds.reduce((sum, seconds) => sum + seconds, 0),
    // Everything is ready before such a start: no later one stops less.
    leastStops: stopsAt(Math.max(...readyAt.values())) };
}

const PAGE_SEED = 263;
const PAGE_SCENES = 240;
const drawnScenes = variant => {
  const random = seeded(PAGE_SEED);
  return Array.from({ length: PAGE_SCENES }, () => drawnScene(random, variant));
};

/** Each of these kinds is among the scenes. */
function assertDrawn(scenes, kinds) {
  const drawn = new Set(scenes.flatMap(scene => Object.entries(scene.kinds).map(([name, value]) => `${name} ${value}`)));
  for (const kind of kinds) assert.ok(drawn.has(kind), kind);
}

/** No scene stops longer after the stated wait than after the best one and a piece of each track on the link. */
function assertStopsLeast(scenes) {
  const longer = scenes.flatMap(({ kinds, input, stopsAt, leastStops, pieceSeconds }, index) => {
    const { delaySeconds, reason } = predictPlaybackReadiness(input);
    assert.equal(typeof delaySeconds, "number", `scene ${index}: ${reason}`);
    const stops = stopsAt(delaySeconds);
    return stops <= leastStops + pieceSeconds ? [] : [{ index, ...kinds, delaySeconds, stops, leastStops }];
  });

  assert.deepEqual(longer.slice(0, 3), [], `${longer.length} of ${scenes.length} scenes, seed ${PAGE_SEED}`);
}

test("over drawn scenes of a full page the film stops no longer than it must after the stated wait", () => {
  const scenes = drawnScenes();

  assertDrawn(scenes, ["late source", "late encoder", "tracks 1", "tracks 2", "position 0", "position 200", "limit 16",
    "limit 60", "limit 120"]);
  assertStopsLeast(scenes);
});

test("over drawn scenes whose page holds nothing before the position the film stops no longer than it must",
  () => {
    const scenes = drawnScenes({ exact: true }).filter(({ kinds }) => kinds.position > 0);

    assertDrawn(scenes, ["late source", "late encoder", "tracks 1", "tracks 2", "limit 16", "limit 60", "limit 120"]);
    assertStopsLeast(scenes);
  });

test("over drawn scenes of an encoder with stretches of pieces to make the film stops no longer than it must",
  () => {
    const scenes = drawnScenes({ broken: true });

    assertDrawn(scenes, ["stretches 2", "stretches 3", "tracks 1", "tracks 2", "position 0", "position 200", "limit 16",
      "limit 60", "limit 120"]);
    assertStopsLeast(scenes);
  });

test("over drawn scenes of one track the stated wait is no longer than it helps", () => {
  const longer = drawnScenes().flatMap(({ kinds, input, stopsAt, leastStops, pieceSeconds }, index) => {
    if (kinds.tracks > 1) return [];
    const { delaySeconds } = predictPlaybackReadiness(input);
    const shorter = delaySeconds - pieceSeconds;
    return shorter <= 0 || stopsAt(shorter) > leastStops ? [] : [{ index, ...kinds, delaySeconds, leastStops }];
  });

  assert.deepEqual(longer.slice(0, 3), [], `${longer.length} scenes, seed ${PAGE_SEED}`);
});

/** The delay in seconds to the millisecond, and what holds the start. */
const heldBy = ({ delaySeconds, holdingBy }) => [Math.round(delaySeconds * 1000) / 1000, holdingBy?.kind ?? null];

test("without a stated forward limit the first drawn scenes are held as they were before the limit was read", () => {
  // A page that holds the whole near window states no request, and without one or a limit there is no forecast.
  const scenes = drawnScenes().filter(({ kinds }) => kinds.limit < 120).slice(0, 16);

  const answers = scenes.map(({ input }) => {
    input.requestDemand = releasedDemandOf(withResourceFacts(input));
    const forecast = predictPlaybackReadiness(input);
    assert.equal(typeof forecast.delaySeconds, "number", forecast.reason);
    assert.equal(forecast.pageFull, undefined);
    return heldBy(forecast);
  });

  // What the forecast of 5d50b2d3 answers, which knew no limit here.
  assert.deepEqual(answers, [[91.082, "source"], [0, null], [74.567, "source"], [38.041, "source"], [280.457, "delivery"],
    [293.715, "delivery"], [101.169, "delivery"], [34.294, "production"], [0, null], [58.156, "delivery"],
    [92.122, "delivery"], [0, null], [214.648, "delivery"], [13.761, "delivery"], [90.608, "delivery"], [36.587, "delivery"]]);
});

/**
 * A full page of 120 s over a link of 1 s a piece, the first `made` pieces of the film made, an encoder at half the film's
 * speed, and what a live run has processed, `[from, to]` in seconds of film, or null without a run.
 */
function encodingTail(made, processed) {
  const input = pageScene({ madePieces: made, encoderSpeed: 0.5, linkTransfers: pieceIn(1000) });
  const [start, end] = processed ?? [];
  Object.assign(input.tracks[0], processed === null ? { processingRanges: [], runs: [] }
    : { processingRanges: [{ start, end }], runs: [{ start, end: input.durationSeconds, state: "producing", hold: null,
      openingRemainingSeconds: 0, copyRemainingSeconds: 0 }] });
  return asServed(input);
}

// The work left is the film after the pieces made, less what is done of the piece in hand. The last piece is made after twice
// that, comes in 1 s more, and has 596 s of film before it.
for (const [what, made, processed, work, delaySeconds, options] of [
  ["a run that began before the near window's end takes no made piece off twice", 50, [0, 200], 400, 205],
  ["a run that began at the near window's end takes no made piece off twice", 50, [120, 200], 400, 205],
  ["a run that began in the tail takes no made piece off twice", 50, [160, 200], 400, 205],
  ["a run takes off what it did of the piece in hand", 50, [0, 202], 398, 201],
  ["a run that began in the tail takes off what it did of the piece in hand", 50, [160, 202], 398, 201],
  ["a run that has made nothing of the tail leaves all of it", 30, [0, 120], 480, 365],
  ["a run takes off what it did of the tail's first piece", 30, [0, 122], 478, 361],
  ["without a live run the pieces not made are left", 50, null, 400, 205]
]) {
  test(`the encoder's work left for the rest of the film: ${what}`, options, () => {
    const forecast = predictPlaybackReadiness(encodingTail(made, processed));

    assert.equal(forecast.holdingBy.kind, "production");
    assert.deepEqual({ work: forecast.holdingTail.work, delaySeconds: waitOf(forecast).delaySeconds }, { work, delaySeconds });
  });
}

/** A film of 240 s wholly in the near window, a page that holds its limit of 60 s, and a link that brings a piece in 1 s. */
function wholeNear() {
  const input = pageScene({ durationSeconds: 240, heldSeconds: 60, forwardLimitSeconds: 60, linkTransfers: pieceIn(1000) });
  input.lookaheadSeconds = 240;
  return input;
}

test("media beyond the limit is asked for only after the stops the page has had", () => {
  // The probe the page has open holds the link for 150 s, so the first piece beyond the limit, needed 60 s after the start,
  // is in the page 91 s late. The piece at 220 s is asked for that much later too: with all ready it is in the page
  // 252 s after the start. Its source comes in 400 s, so it is in the page at 401.2.
  const input = withLateSource(wholeNear(), [[55, 400]]);
  input.requestDemand.report.open = [request("/api/link-probe?bytes=600000000", { link: "probe" })];

  const forecast = predictPlaybackReadiness(input);

  closeTo(forecast.delaySeconds, 401.2 - 252);
});

/** The scene with the page's processing measured: `bytes` of each track in 1 s, one track's apart from the other's. */
function withProcessing(input, bytes = 2_000_000) {
  const names = input.tracks.map(({ id }) => id);
  const fragmentOf = (name, age) => ({ fragmentId: `${name}-0`, fragmentSequence: 0, partIndex: null, bytes,
    eventAgesMs: { loadEnd: age + 1000, parseStart: age + 1000, parseEnd: age + 500, bufferingEnd: age } });
  // The page reports the appends of both buffers as one, with every track.
  const browserAppends = Object.fromEntries(names.map((name, index) => [name,
    { media: { samples: [{ fragmentId: `${name}-0`, ageMs: index * 2000, executeMs: 500 }] } }]));
  input.tracks.forEach((track, index) => Object.assign(track, { browserAppends,
    fragmentService: { snapshotAt: 30_000, media: { samples: [fragmentOf(names[index], index * 2000)] } } }));
  return input;
}

/** A film of 120 s with a limit of 60 s held, a link that brings a piece in 3 s, and the picture's piece at 80 s in 100 s. */
const processedLate = () => pageScene({ durationSeconds: 120, heldSeconds: 60, forwardLimitSeconds: 60,
  linkTransfers: pieceIn(3000) });

test("a piece beyond the limit is asked for only when the one before it is processed", () => {
  // 3 s on the link and 2 s in the page. The late piece is made at 100.2 and in the page at 105.2; the nine after it take
  // 5 s each, so the last is in the page at 150.2 with 116 s of film before it.
  const forecast = predictPlaybackReadiness(withProcessing(withLateSource(processedLate(), [[20, 100]])));

  closeTo(forecast.delaySeconds, 150.2 - 116);
  closeTo(forecast.holdingBy.atSeconds, 150.2);
  assert.equal(forecast.holdingBy.aheadSeconds, 116);
  assert.equal(forecast.holdingBy.segment, 29);
});

test("the page processes one piece at a time, of whichever track", () => {
  // A soundtrack as heavy as the picture, 0.5 s on the link and 4 s in the page for a piece of either: a pair takes 8 s.
  // With all ready the last of the picture is in the page at 121. The late piece of the picture is in it at 104.7 and the nine pairs
  // after it take 72 s more.
  const input = withSoundtrack(pageScene({ durationSeconds: 120, heldSeconds: 60, forwardLimitSeconds: 60,
    linkTransfers: pieceIn(500) }), 60);
  input.tracks[1].segmentSizesBytes = input.tracks[0].segmentSizesBytes;

  const forecast = predictPlaybackReadiness(withProcessing(withLateSource(input, [[20, 100]]), 1_000_000));

  closeTo(forecast.delaySeconds, 176.7 - 121);
});

test("the link time of everything after a late piece follows it, the soundtrack's too", () => {
  // A piece of the picture takes 4 s on the link and one of the soundtrack 0.4. The late one is made at 100.2; the ten of
  // the picture from it on and the nine of the soundtrack after it take 43.6 s.
  const input = withSoundtrack(pageScene({ durationSeconds: 120, heldSeconds: 60, forwardLimitSeconds: 60,
    linkTransfers: pieceIn(4000) }), 60);

  const forecast = predictPlaybackReadiness(withLateSource(input, [[20, 100]]));

  closeTo(forecast.delaySeconds, 143.8 - 116);
  closeTo(forecast.holdingBy.atSeconds, 143.8);
});

// The rest of the film after a late piece. A film of 600 s past a near window of 120 s, a piece 4 s of it.

/** What holds the start, as far as a test names it, and the delay in seconds to the millisecond. */
const holds = ({ delaySeconds, holdingBy }, names) => ({ delaySeconds: Math.round(delaySeconds * 1000) / 1000,
  ...Object.fromEntries(names.map(name => [name, holdingBy?.[name]])) });
/** The delay in seconds of a scene of the film with these pieces still to make. */
const missingForecast = (missing, facts, trackFacts = {}) => {
  const input = asServed(withMissing(pageScene(facts), 0, missing));
  Object.assign(input.tracks[0], trackFacts);
  return predictPlaybackReadiness(input);
};
/** The page's probe that keeps the link for so many bytes. */
const probe = bytes => [request(`/api/link-probe?bytes=${bytes}`, { link: "probe" })];

test("the first piece not made holds the start with all that follows it when the run opens long before the last is made", () => {
  // The run opens for 200 s and makes its 8 s of work at half the film's speed: the first piece at 208 and the last at
  // 216. The 110 pieces from the first take 880 s of the link, the 10 from the last 80 s. With all ready the rest is in
  // the page at 960.
  const forecast = missingForecast([40, 140], { encoderSpeed: 0.5 }, { openSeconds: 200 });

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 208 + 880 - 960, kind: "production" });
});

test("the first piece not made takes of the run only what is left of it", () => {
  // As above, half of the first piece processed: 6 s of work, the first piece made after a third of the run.
  const input = asServed(withMissing(pageScene({ encoderSpeed: 0.5 }), 0, [40, 140]));
  Object.assign(input.tracks[0], { openSeconds: 200, processedSeconds: 162, processingRanges: [{ start: 0, end: 162 }] });

  closeTo(predictPlaybackReadiness(input).delaySeconds, 204 + 880 - 960);
});

test("a first piece longer than the work counted is made when the run ends", () => {
  // The piece from 160 s lasts 12 s, the other one missing 4: by their number they are 2 of 118 of the 480 s, 8.136 s of
  // work, made at half the film's speed after an opening of 200 s. What follows the first takes 880 s of the link, and with
  // all ready the rest is in the page at 960.
  const input = pageScene({ encoderSpeed: 0.5 });
  const [video] = input.tracks;
  const long = { ...video.segments[40], endSeconds: 172 };
  video.segments = [...video.segments.slice(0, 40), long, ...video.segments.slice(43)];
  const missing = [40, 140];
  const scene = asServed({ ...input, tracks: [{ ...video, processedSeconds: 160, processingRanges: [{ start: 0, end: 160 }],
    readySegmentIndices: video.segments.map(({ index }) => index).filter(index => !missing.includes(index)) }] });
  scene.tracks[0].openSeconds = 200;

  const work = 480 * 2 / 118;
  closeTo(predictPlaybackReadiness(scene).delaySeconds, 200 + work * 2 + 880 - 960);
});

test("a late piece the page already holds puts behind it only what the page lacks", () => {
  // The page holds 200 s. The piece from 160 s is made after 1000 s, the 100 pieces from 200 s take 100 s of the link and
  // 596 s of film are before the last. The page's probe has the link for 10 s before any of them.
  const input = asServed(withMissing(pageScene({ heldSeconds: 200, forwardLimitSeconds: 200, linkTransfers: pieceIn(1000),
    encoderSpeed: 0.004 }), 0, [40]));
  input.requestDemand.report.open = probe(40_000_000);

  closeTo(predictPlaybackReadiness(input).delaySeconds, 1000 + 100 - 596);
});

test("the media after a late piece are priced where they stand among the link's bytes", () => {
  // The last 60 pieces the link brought took 1 s each and the 100 before them 8 s. Of the 120 pieces after the near window
  // the 50 from the late one are the last, at 8 s each.
  const linkTransfers = [transfer(0, 800_000, 400_000_000), transfer(900_000, 960_000, 240_000_000)];
  const forecast = predictPlaybackReadiness(asServed(withLateSource(pageScene({ linkTransfers }), [[100, 1000]])));

  assert.deepEqual(holds(forecast, ["kind", "requiresSource", "sourceArrivalSeconds"]), { delaySeconds: 1000 + 400 - 596,
    kind: "source", requiresSource: true, sourceArrivalSeconds: 1000 });
});

/** The film with a soundtrack of a tenth of the picture's bytes that ends at `seconds`, and a link of 1 s a piece. */
function shortSoundtrack(seconds, missing) {
  const input = asServed(withMissing(withSoundtrack(pageScene({ linkTransfers: pieceIn(1000), encoderSpeed: 0.004 }), 120),
    0, missing));
  const [, audio] = input.tracks;
  Object.assign(audio, { durationSeconds: seconds, tailSegments: audio.tailSegments.filter(piece => piece.startSeconds < seconds) });
  return input;
}

test("past the end of the shorter track only the longer one is brought", () => {
  // The soundtrack ends at 560 s. The picture's last piece is made after 1000 s and takes 1 s of the link.
  closeTo(predictPlaybackReadiness(shortSoundtrack(560, [149])).delaySeconds, 1000 + 1 - 596);
});

test("the page processes what follows a late piece of both tracks, one piece at a time", () => {
  // A soundtrack as heavy as the picture, 0.5 s on the link and 4 s in the page for a piece of either. The piece from
  // 400 s comes in 1000 s; the 50 of each track from it on take 400 s of the page, the 120 of each after the near window
  // 960 s.
  const input = withSoundtrack(pageScene({ linkTransfers: pieceIn(500) }), 120);
  input.tracks[1].segmentSizesBytes = input.tracks[0].segmentSizesBytes;

  const forecast = predictPlaybackReadiness(asServed(withProcessing(withLateSource(input, [[100, 1000]]), 1_000_000)));

  closeTo(forecast.delaySeconds, 1000 + 400 - 960);
});

test("the media the page asks for only once playback advances are asked for after the stops it has had", () => {
  // The limit at 16 s, the probe keeps the link for 500 s. The piece at 16 s is in the page at 501, 485 s late, so the
  // one at 120 s is asked for at 104 + 485 = 589 and the 120 from it take 120 s. The late piece at 400 s comes at 1000
  // and the 50 from it take 50 s.
  const input = asServed(withLateSource(pageScene({ heldSeconds: 16, forwardLimitSeconds: 16,
    linkTransfers: pieceIn(1000) }), [[100, 1000]]));
  input.requestDemand.report.open = probe(2_000_000_000);

  closeTo(predictPlaybackReadiness(input).delaySeconds, 1000 + 50 - 709);
});

test("a late piece before the limit is waited for until its own end is needed", () => {
  // The page plays from 200 s, holds 120 s and states a limit of 300 s. The piece from 400 s, asked for before playback
  // moves, comes in 1000 s and 204 s of film are before its end, 4 of them the reserve.
  const forecast = predictPlaybackReadiness(asServed(withLateSource(pageScene({ positionSeconds: 200, durationSeconds: 800,
    forwardLimitSeconds: 300, linkTransfers: pieceIn(1000) }), [[100, 1000]])));

  assert.deepEqual(holds(forecast, ["kind", "requiresSource"]), { delaySeconds: 1000 - 200, kind: "source",
    requiresSource: true });
});

test("a late piece that begins at the limit is waited for as media beyond it", () => {
  // The probe keeps the link for 500 s, so the piece from 200 s, the limit, is in the page at 508 of a full page with all
  // ready. Its source comes in 1000 s and it takes 8 s of the link.
  const input = asServed(withLateSource(pageScene({ heldSeconds: 200, forwardLimitSeconds: 200 }), [[50, 1000]]));
  input.requestDemand.report.open = probe(250_000_000);

  closeTo(predictPlaybackReadiness(input).delaySeconds, 1000 + 8 - 508);
});

test("a late piece before the limit and the film's end after it are each waited for by their own time", () => {
  // The piece from 196 s, the last before the limit of 200 s, is made after 1500 s. The 101 from it on take 808 s and the
  // 100 beyond the limit, with all ready, are in the page at 800, or at 1500 after a probe that keeps the link for 700 s.
  const delays = [[], probe(350_000_000)].map(open => {
    const input = asServed(withMissing(pageScene({ forwardLimitSeconds: 200, encoderSpeed: 4 / 1500 }), 0, [49]));
    input.requestDemand.report.open = open;
    return waitOf(predictPlaybackReadiness(input)).delaySeconds;
  });

  assert.deepEqual(delays, [1500 + 808 - 800, 1500 - 196]);
});

test("what is late in the near window beyond the limit is followed by the rest of the film", () => {
  // The page plays from 200 s. The piece from 280 s comes in 100 s, the ten from it take 44 s and the 120 after the near
  // window 528 s, with 596 s of film before the last.
  const input = pageScene({ positionSeconds: 200, heldSeconds: 60, forwardLimitSeconds: 60, durationSeconds: 800,
    linkTransfers: pieceIn(4400) });
  // The page holds the piece that ends at the position too.
  input.tracks[0].clientRanges = [{ start: 196, end: 260 }];

  const forecast = predictPlaybackReadiness(asServed(withLateSource(input, [[70, 100]])));

  assert.deepEqual(holds(forecast, ["kind", "stage", "segment", "aheadSeconds", "sourceArrivalSeconds"]),
    { delaySeconds: 76.2, kind: "production", stage: "window", segment: 70, aheadSeconds: 600,
      sourceArrivalSeconds: 100 });
});

test("a page that fills with everything ready waits for the delivery of the rest of the film", () => {
  // The page holds 40 s of a limit of 60 s: the five pieces before it are in the page at 22 s, the fifteen beyond at 88,
  // and the 120 after the near window take 528 s, with 596 s of film before the last.
  const forecast = predictPlaybackReadiness(asServed(pageScene({ heldSeconds: 40, forwardLimitSeconds: 60,
    linkTransfers: pieceIn(4400) })));

  assert.deepEqual(holds(forecast, ["kind", "stage"]), { delaySeconds: 88 + 528 - 596, kind: "delivery", stage: "tail" });
});

test("the rest of the film follows the last piece the page takes in, of whichever track", () => {
  // A picture of 3.8 s a piece on the link and 0.5 s in the page, a soundtrack of 0.38 s that the page takes in
  // unprocessed, its last near piece cut in two. The half at 118 s is off the link while the page still processes the
  // picture's last piece. The picture before the limit takes 21.5 s, and twice two of the soundtrack's five pieces before
  // it, 0.76 s, keep the link 0.26 s longer than the page processes: 22.02 s. The near pieces beyond the limit take
  // 64.88 s more and the 120 pieces after the near window 516 s.
  const input = withSoundtrack(withProcessing(pageScene({ heldSeconds: 40, forwardLimitSeconds: 60,
    linkTransfers: pieceIn(3800) }), 8_000_000), 40);
  const [video, audio] = input.tracks;
  delete audio.fragmentService;
  const last = video.segments[29];
  audio.segments = [...video.segments.slice(0, 29), { ...last, endSeconds: 118 }, { ...last, index: 30, startSeconds: 118 },
    ...video.segments.slice(30).map(piece => ({ ...piece, index: piece.index + 1 }))];
  audio.segmentSizesBytes = new Map(audio.segments.map(({ index }) => [index, index === 29 || index === 30 ? 200_000 : 400_000]));
  audio.readySegmentIndices = audio.segments.map(({ index }) => index);

  closeTo(predictPlaybackReadiness(asServed(input)).delaySeconds, 22.02 + 64.88 + 516 - 596);
});

test("a source priced as a whole holds the start with the last piece's time on the link", () => {
  // The 440,000,000 bytes of the rest of the film come at 500,000 a second and no piece states which of them it needs, so
  // its last piece waits for all of them and takes 1 s more.
  const input = pageScene({ madePieces: 40, linkTransfers: pieceIn(1000) });
  input.sourceStorageBytes = 1e12;
  input.sources = [{ id: "source", complete: false, fileOffset: 0, fileLength: 600_000_000, pieceLength: 4_000_000,
    residence: [{ start: 0, end: 120_000_000, location: "memory" }],
    downloadForecast: { measuredAt: MADE_AT, ranges: [] },
    downloadRateReadings: [{ at: MADE_AT, value: 500_000 }] }];

  const forecast = predictPlaybackReadiness(input);

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 880 + 1 - 596, kind: "source" });

  // At a fifth of the film's speed the 440 s of film still to make take 2,200 s: the encoder holds the start, and the
  // answer says that the source is waited for as well.
  input.tracks[0].readings = [{ at: MADE_AT, value: 0.2 }];
  assert.deepEqual(holds(predictPlaybackReadiness(input), ["kind", "requiresSource"]),
    { delaySeconds: 2200 + 1 - 596, kind: "production", requiresSource: true });
});

test("a piece that is ready just as the link is free for it is not one the link stood idle for", () => {
  // 5 s of the link for a piece and 0.25 to make one. The piece from 80 s is in the page at 105.25 and the next at 110.25,
  // where the one from 88 s is made: the wait is for the piece from 80 s. Ten pieces from it on take 50 s, the rest of the
  // film 600 s, and with all ready the fifteen beyond the limit are in the page at 75.
  const forecast = predictPlaybackReadiness(asServed(withLateSource(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60,
    encoderSpeed: 16, linkTransfers: pieceIn(5000) }), [[20, 100], [22, 110]])));

  assert.deepEqual(holds(forecast, ["kind", "segment"]), { delaySeconds: 150.25 - 75, kind: "production", segment: 20 });
});

// The encoder's work left counts the pieces the playlist lists up to the track's end, and only those.
test("a track that ends inside a piece leaves only what of it comes before the end", () => {
  // The track ends at 582 s: 462 s after the near window, five sixths of them left, whatever follows its end.
  const input = encodingTail(50, [0, 200]);
  input.tracks[0].durationSeconds = 582;

  assert.equal(predictPlaybackReadiness(input).holdingTail.work, 385);
});

test("a processed range that ends before it starts takes nothing off the work", () => {
  const input = encodingTail(50, [0, 200]);
  input.tracks[0].processingRanges.push({ start: 303, end: 301 });

  assert.equal(predictPlaybackReadiness(input).holdingTail.work, 400);
});

// The piece that ends at the position (AC-29). A film of 800 s seen from 200 s, 4.4 s on the link for a piece, and a page
// that holds nothing before the position. Its limit of 60 s is where the piece at 260 s begins.
const FROM_200 = Object.freeze({ durationSeconds: 800, positionSeconds: 200, heldSeconds: 60, forwardLimitSeconds: 60,
  linkTransfers: pieceIn(4400) });

test("the piece that ends at the position takes nothing off the wait for a late one", () => {
  // The piece at 280 s is here at 100 s and made in 0.2; the 130 from it on take 572 s, and 596 s of film are before
  // the last.
  const input = withLateSource(pageScene(FROM_200), [[70, 100]]);

  assert.deepEqual(waitOf(predictPlaybackReadiness(asServed(input))), unbounded(76.2));
});

test("a page that holds the piece that ends at the position waits as long for the late one", () => {
  const input = withLateSource(pageScene(FROM_200), [[70, 100]]);
  input.tracks[0].clientRanges = [{ start: 196, end: 260 }];

  assert.deepEqual(waitOf(predictPlaybackReadiness(asServed(input))), unbounded(76.2));
});

test("the pieces of both tracks that end at the position take nothing off the wait", () => {
  // 4.84 s for a piece of both. The soundtrack's piece at 280 s comes before the picture's late one: 100.2 s, and 628.76
  // to the picture's last. With all ready that one is in the page at 653.4 s, and 596 s of film are before it.
  const input = withSoundtrack(pageScene(FROM_200), 260);
  input.tracks[1].clientRanges = [{ start: 200, end: 260 }];

  assert.deepEqual(waitOf(predictPlaybackReadiness(asServed(withLateSource(input, [[70, 100]])))), bounded(75.56, 0, 132.96));
});

test("a late piece that ends at the position is not waited for", () => {
  const input = withLateSource(pageScene({ ...FROM_200, linkTransfers: pieceIn(1000) }), [[49, 300]]);

  assert.deepEqual(waitOf(predictPlaybackReadiness(asServed(input))), unbounded(0));
});

/** The page holds 200 to 204 s and its loader is on this piece, no byte of which is here. */
function loadingPiece(piece) {
  const input = pageScene({ ...FROM_200, heldSeconds: 4 });
  input.requestDemand.report.streams.video = stream("FRAG_LOADING", piece, 1000);
  input.requestDemand.report.open = [request(`/transcode/session-video/segment-000${piece}.mp4`)];
  return waitOf(predictPlaybackReadiness(asServed(input))).delaySeconds;
}

test("the piece that ends at the position is waited for when the page loads it", () => {
  // It and the 14 pieces before the limit are in the page at 66 s. The 135 after them take 594 s, 2 s less than the
  // film before the last.
  assert.equal(loadingPiece(49), 64);
});

test("the piece that ends at the position is not waited for when the page loads another", () => {
  // The 14 pieces before the limit are in the page at 61.6 s.
  assert.equal(loadingPiece(51), 59.6);
});

test("a page that holds nothing at the position has the piece that ends there priced", () => {
  // Pieces 49 to 64 are in the page at 70.4 s; the near window has the 31 to piece 79.
  const forecast = predictPlaybackReadiness(asServed(pageScene({ ...FROM_200, heldSeconds: 0 })));

  assert.equal(waitOf(forecast).delaySeconds, 68.4);
  const { now, chained } = forecast.demand.jobs;
  assert.deepEqual({ now, chained }, { now: 1, chained: 30 });
});

// The stretches an encoder at half the film's speed still has to make, 8 s a piece, over a page full to 120 s (AC-30).
const piecesFrom = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
for (const [what, missing, milliseconds, delaySeconds, options] of [
  // Piece 49 is made at 160 s, and the 101 from it on take 444.4 s, with 596 s of film before the last.
  ["a stretch and one piece far after it", [...piecesFrom(30, 49), 141], 4400, 8.4],
  ["a stretch and a shorter one after it", [...piecesFrom(30, 49), ...piecesFrom(100, 109)], 4400, 8.4],
  // Piece 59 is made at 160 s and the 91 from it on take 455; with all ready the last is in the page at 600.
  ["a stretch over a link slower than the film", [...piecesFrom(40, 59), ...piecesFrom(120, 129)], 5000, 15],
  ["one unbroken stretch", piecesFrom(30, 49), 4400, 8.4],
  // The last piece is made at 960 s.
  ["an unbroken stretch to the film's end", piecesFrom(30, 149), 4400, 368.4]
]) {
  test(`the start waits for every stretch still to make: ${what}`, options, () => {
    const forecast = missingForecast(missing, { encoderSpeed: 0.5, linkTransfers: pieceIn(milliseconds) });

    assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds, kind: "production" });
  });
}

test("the first piece of a long stretch is waited for where the link is slower than the encoder", () => {
  // The run opens for 200 s and makes a piece in 8 s; a piece takes 9 s on the link. The first of the stretch is made at
  // 208 s with 110 pieces from it on, the last at 360 s with 91; with all ready the rest is in the page at 1,080.
  const forecast = missingForecast(piecesFrom(40, 59), { encoderSpeed: 0.5, linkTransfers: pieceIn(9000) },
    { openSeconds: 200 });

  assert.deepEqual(holds(forecast, ["kind", "segment"]),
    { delaySeconds: 208 + 990 - 1080, kind: "production", segment: 40 });
});

test("the piece that ends at the position is priced for the track that holds nothing at it", () => {
  // The picture holds 200 to 260 s, the soundtrack nothing: its 16 pieces from 196 s, 0.44 s each, are all asked for.
  const input = withSoundtrack(pageScene(FROM_200), 260);
  input.tracks[1].clientRanges = [];

  const forecast = predictPlaybackReadiness(asServed(input));

  assert.equal(waitOf(forecast).delaySeconds, 7.04);
  const { now, chained } = forecast.demand.jobs;
  assert.deepEqual({ now, chained }, { now: 1, chained: 30 });
});

test("the stretches of one track are not waited for as those of the other", () => {
  // The picture still has 40 pieces from 400 s to make, 8 s each, the soundtrack one piece at 124 s: each is made long
  // before the film comes to it.
  const input = withSoundtrack(pageScene({ encoderSpeed: 0.5 }), 120);
  const scene = withMissing(withMissing(input, 0, piecesFrom(100, 139)), 1, [31]);

  assert.equal(waitOf(predictPlaybackReadiness(asServed(scene))).delaySeconds, 0);
});

// A page that holds two tracks unequally (AC-31, AC-32). It is full once both have what begins before the limit.
const uneven = ({ sound, soundBytes, ...facts }) =>
  predictPlaybackReadiness(asServed(withSoundtrack(pageScene(facts), sound, soundBytes)));

test("the track that is ahead adds nothing to the time until the page is full", () => {
  // Three pieces of the picture and eight of the soundtrack are before the limit, 45.32 s; the eight beyond it take 32.96.
  const forecast = uneven({ durationSeconds: 76, heldSeconds: 48, sound: 28, soundBytes: 4_000_000, forwardLimitSeconds: 60,
    linkTransfers: pieceIn(4120) });

  closeTo(forecast.delaySeconds, 45.32 + 32.96 - 72);
});

test("a soundtrack ahead of the picture adds nothing to the time until the page is full", () => {
  // Thirteen pieces of the picture and one of the soundtrack are before the limit, 49.78 s; the 135 of each beyond it
  // take 564.3.
  const forecast = uneven({ heldSeconds: 8, sound: 56, forwardLimitSeconds: 60, linkTransfers: pieceIn(3800) });

  closeTo(forecast.delaySeconds, 49.78 + 564.3 - 596);
});

test("the page is full with one piece of the picture and seven of the soundtrack", () => {
  // The next piece is asked for 2 s after the start, so a start 2 s before the page is full has it come no later.
  const forecast = uneven({ durationSeconds: 7200, heldSeconds: 28, sound: 4, forwardLimitSeconds: 30,
    linkTransfers: pieceIn(4000) });

  const { delaySeconds, pageFull } = waitOf(forecast);
  assert.deepEqual({ delaySeconds, atSeconds: pageFull?.atSeconds }, { delaySeconds: 4.8, atSeconds: 6.8 });
});

/** A drawn page that holds two tracks unequally, both short of the limit, everything made. */
function drawnUneven(random) {
  const whole = (least, most) => Math.floor(least + random() * (most - least + 1));
  const pick = list => list[Math.floor(random() * list.length)];
  const kinds = { limit: pick([16, 60, 120]), position: pick([0, 200]), sound: pick(["equal", "tenth"]) };
  const most = kinds.limit / 4 - 1;
  const picture = whole(1, most);
  const others = Array.from({ length: most }, (_, index) => index + 1).filter(count => count !== picture);
  const soundtrack = pick(others);
  kinds.ahead = picture > soundtrack ? "picture" : "soundtrack";
  const linkMs = whole(2500, 6000);
  const input = withSoundtrack(pageScene({ positionSeconds: kinds.position, heldSeconds: Math.min(picture, soundtrack) * 4,
    forwardLimitSeconds: kinds.limit, durationSeconds: kinds.position + kinds.limit + 4 * whole(20, 150),
    linkTransfers: pieceIn(linkMs) }), 0, kinds.sound === "equal" ? 4_000_000 : 400_000);
  const held = [picture, soundtrack];
  input.tracks.forEach((track, index) => {
    track.clientRanges = [{ start: kinds.position, end: kinds.position + held[index] * 4 }];
  });
  const pictureSeconds = linkMs / 1000;
  const soundSeconds = kinds.sound === "equal" ? pictureSeconds : pictureSeconds / 10;
  return { kinds, input: asServed(input),
    fillSeconds: (most + 1 - picture) * pictureSeconds + (most + 1 - soundtrack) * soundSeconds };
}

test("over drawn pages of two uneven tracks media beyond the limit hold the start no longer than the page fills", () => {
  const random = seeded(PAGE_SEED);
  const scenes = Array.from({ length: PAGE_SCENES }, () => drawnUneven(random));
  assertDrawn(scenes, ["limit 16", "limit 60", "limit 120", "position 0", "position 200", "sound equal", "sound tenth",
    "ahead picture", "ahead soundtrack"]);
  // The page's ranges are read with the report's error of 3 microseconds.
  const error = 1e-5;

  let stated = 0;
  let heldBeyond = 0;
  const wrong = scenes.flatMap(({ kinds, input, fillSeconds }, index) => {
    const { delaySeconds, pageFull, holdingBy, reason } = predictPlaybackReadiness(input);
    assert.equal(typeof delaySeconds, "number", `scene ${index}: ${reason}`);
    // Once playback goes on the track ahead asks for more while the other still fills, so a piece before the limit can
    // hold the start for longer than the page fills before it.
    const before = holdingBy !== null && holdingBy.segment * 4 < kinds.position + kinds.limit;
    heldBeyond += Number(holdingBy !== null && !before);
    stated += Number(pageFull !== undefined);
    const asFull = pageFull === undefined || Math.abs(pageFull.atSeconds - fillSeconds) < error;
    return asFull && (before || delaySeconds < fillSeconds + error) ? [] : [{ index, ...kinds, delaySeconds, pageFull, fillSeconds }];
  });

  assert.ok(stated > 0, "a page that fills is stated");
  assert.ok(heldBeyond > 0, "media beyond the limit hold a start");
  assert.deepEqual(wrong.slice(0, 3), [], `${wrong.length} of ${PAGE_SCENES} scenes, seed ${PAGE_SEED}`);
});

// The source and the encoder late together in the rest of the film (AC-33), 1 s of link for a piece. The source of piece 40,
// at 160 s, is here in 150 s, or everything is here.
const lateBoth = (missing, facts, { sourceSeconds = 150 } = {}) => {
  const input = pageScene({ heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5, linkTransfers: pieceIn(1000),
    ...facts });
  const late = sourceSeconds === null ? input : withLateSource(input, [[40, sourceSeconds]]);
  return predictPlaybackReadiness(asServed(withMissing(late, 0, missing)));
};

for (const [what, missing, facts, source, delaySeconds, options] of [
  // Piece 99, at 396 s, is made 60 pieces of 8 s after the source is here, at 630 s.
  ["a stretch from the late piece on is made after its source is here", piecesFrom(40, 99), {}, {}, 235],
  // Piece 149, at 596 s, is made 110 pieces of 5 s after it, at 700 s.
  ["an encoder that keeps up is held by the late source", piecesFrom(40, 149), { encoderSpeed: 0.8 }, {}, 105],
  ["the pieces made before the late one do not count again", piecesFrom(30, 99),
    { heldSeconds: 120, forwardLimitSeconds: 120 }, {}, 235],
  ["a page that fills meanwhile waits as long", piecesFrom(30, 99),
    { heldSeconds: 40, forwardLimitSeconds: 120 }, {}, 235],
  // Piece 99 is made at 480 s.
  ["with every source here only the encoder counts", piecesFrom(40, 99), {}, { sourceSeconds: null }, 85]
]) {
  test(`the source and the encoder late together: ${what}`, options, () => {
    assert.deepEqual(holds(lateBoth(missing, facts, source), ["kind"]), { delaySeconds, kind: "production" });
  });
}

test("the source and the encoder late together: the late piece alone to make is there before the film comes to it", () => {
  assert.equal(lateBoth([40]).delaySeconds, 0);
});

test("the source and the encoder late together: one track does not wait for the source of a piece the other makes", () => {
  // The soundtrack's 55 pieces to make take 440 s; the last, at 396 s, and the picture's beside it take 1.1 s of link.
  const input = withLateSource(withSoundtrack(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5,
    linkTransfers: pieceIn(1000) }), 60), [[40, 150]]);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 1, piecesFrom(45, 99))));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 45.1, kind: "production", track: "audio" });
});

test("the page model: the waits stated for a source and an encoder late together are the least that stop nothing", () => {
  const stops = (last, lastMissing, secondsAPiece, waitSeconds) => stopSecondsOf({ waitSeconds, limitSeconds: 60,
    tracks: [piecesFrom(15, last).map(piece => ({ distance: piece * 4, linkSeconds: 1,
      readyAt: piece < 40 || piece > lastMissing ? 0 : 150 + (piece - 39) * secondsAPiece }))] });

  assert.deepEqual([[149, 99, 8, 235], [149, 99, 8, 234], [149, 149, 5, 105], [149, 149, 5, 104]].map(facts => stops(...facts)),
    [0, 1, 0, 1]);
});

// Which track waits for a late source (AC-33): the one whose pieces read it, at 1 s of link for a piece of the picture and
// 0.1 for one of the soundtrack, the encoder at half the film's speed, a limit of 60 s held.
const twoTracksToMake = () => withSoundtrack(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5,
  linkTransfers: pieceIn(1000) }), 60);
/** The soundtrack cut as the picture is, each of its pieces reading the picture's file besides its own. */
const readingThePicturesFile = scene => {
  const [video, audio] = scene.tracks;
  scene.tracks[1] = { ...audio, segments: video.segments.map((piece, index) => ({ ...piece,
    sourceInputs: [...audio.segments[index].sourceInputs, ...piece.sourceInputs] })) };
  return scene;
};

test("a late source holds the pieces of the track that reads it, and of no other", () => {
  // Each track has its file. The picture's piece at 160 s is here in 500 s and in the page 1.1 s later. The soundtrack's
  // piece at 240 s is here in 10 s, long before the encoder comes to it: its 110 pieces from 120 s take 880 s.
  const input = withLateSource(withLateSource(twoTracksToMake(), [[40, 500]]), [[60, 10]], 1);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 1, piecesFrom(30, 139))));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 341.1, kind: "source", track: "video" });
});

test("with one file for both tracks the soundtrack's pieces that read it are made after it is here", () => {
  // The soundtrack's last piece to make, at 556 s, is made 100 pieces of 8 s after the source is here, at 950 s.
  const input = readingThePicturesFile(withLateSource(twoTracksToMake(), [[40, 150]]));

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 1, piecesFrom(30, 139))));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 395.1, kind: "production", track: "audio" });
});

test("a late source that only a piece already made reads holds none of the pieces after it", () => {
  // The soundtrack has made its piece at 160 s: its 95 pieces from 180 s take 760 s, however late the picture's file is.
  const input = readingThePicturesFile(withLateSource(twoTracksToMake(), [[40, 150]]));

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 1, piecesFrom(45, 139))));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 205.1, kind: "production", track: "audio" });
});

test("a picture whose pieces name no source does not wait for the soundtrack's file", () => {
  // The soundtrack's piece at 160 s is here in 500 s; the picture's 110 pieces from 120 s take 880 s of the encoder.
  const input = withLateSource(twoTracksToMake(), [[40, 500]], 1);
  input.tracks[0].segments = input.tracks[0].segments.map(({ sourceInputs, ...piece }) => piece);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 0, piecesFrom(30, 139))));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 341.1, kind: "source", track: "audio" });
});

test("the source and the encoder late together: a later late piece that comes early does not end the wait for the first", () => {
  // Piece 60 is here in 10 s, piece 40 in 150 s: the end of the stretch is made as with piece 40 alone late.
  const input = withLateSource(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5,
    linkTransfers: pieceIn(1000) }), [[40, 150], [60, 10]]);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 0, piecesFrom(40, 99))));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 235, kind: "production" });
});

test("the source and the encoder late together: a piece read from two torrent pieces waits for the later one", () => {
  const input = withMissing(withLateSource(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60, encoderSpeed: 0.5,
    linkTransfers: pieceIn(1000) }), [[40, 10]]), 0, piecesFrom(40, 99));
  const file = input.sources.at(-1);
  file.pieceLength = 2_000_000;
  file.downloadForecast.ranges = [10, 150].map((seconds, half) => ({ start: 160_000_000 + half * 2_000_000,
    end: 162_000_000 + half * 2_000_000, availableAt: input.now + seconds * 1000 }));

  assert.deepEqual(holds(predictPlaybackReadiness(asServed(input)), ["kind"]), { delaySeconds: 235, kind: "production" });
});

test("the source and the encoder late together: a page that states no limit waits for them too", () => {
  // Piece 99, at 396 s, is made at 630 s.
  const input = pageScene({ heldSeconds: 60, forwardLimitSeconds: null, encoderSpeed: 0.5, linkTransfers: pieceIn(1000) });
  input.requestDemand.report.streams.video = stream("FRAG_LOADING", 15, 0);

  const forecast = predictPlaybackReadiness(asServed(withMissing(withLateSource(input, [[40, 150]]), 0, piecesFrom(40, 99))));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 234, kind: "production" });
});

test("the source and the encoder late together: inside a stretch only its ends are made after the late source", () => {
  // A piece takes 5 s of the link and 3.33 s of the encoder. The late piece is waited for as a source, without its own
  // encoding (design, section 9), and no piece between the ends of the stretch is waited for.
  const forecast = lateBoth(piecesFrom(30, 99), { encoderSpeed: 1.2, linkTransfers: pieceIn(5000) });

  assert.equal(waitOf(forecast).delaySeconds, 25);
});

test("a piece before the limit is held by what the track ahead asks for beyond it", () => {
  // A limit of 16 s of a film of 20: the picture holds 12 s, 6 s of link for a piece, the soundtrack 4 s, 0.6 s a piece.
  const input = withSoundtrack(pageScene({ heldSeconds: 4, forwardLimitSeconds: 16, durationSeconds: 20,
    linkTransfers: pieceIn(6000) }), 4);
  input.tracks[0].clientRanges = [{ start: 0, end: 12 }];
  const lackedFrom = (second, linkSeconds) => Array.from({ length: (20 - second) / 4 }, (_, index) =>
    ({ distance: second + index * 4, readyAt: 0, linkSeconds }));
  const stops = waitSeconds => Math.round(stopSecondsOf({ waitSeconds, limitSeconds: 16,
    tracks: [lackedFrom(12, 6), lackedFrom(4, 0.6)] }) * 1000) / 1000;

  assert.equal(waitOf(predictPlaybackReadiness(asServed(input))).delaySeconds, 1.8);
  assert.deepEqual([1.8, 1.7].map(stops), [0, 0.1]);
});

test("what the link carries before the page's probe ends shortens the wait for a late piece", () => {
  // 8 s of link for a piece, the probe included. The page's open request for the piece at the limit was made before the
  // probe, so the link carries it first.
  const delays = [false, true].map(asked => {
    const input = withLateSource(pageScene({ heldSeconds: 60, forwardLimitSeconds: 60 }), [[40, 600]]);
    if (asked) input.requestDemand.report.streams.video = stream("FRAG_LOADING", 15, 5000);
    input.requestDemand.report.open = [...asked
      ? [request("/transcode/session-video/segment-00015.mp4", { releasedAgeMs: 5000 })] : [], ...probe(4_000_000)];
    return waitOf(predictPlaybackReadiness(asServed(input))).delaySeconds;
  });

  assert.deepEqual(delays, [392, 384]);
});

/** A film with 2 pieces to make, at 160 and 560 s, of which the inventory lists all but `unlisted`. */
function unlistedScene(unlisted, encoderSpeed, openSeconds) {
  const scene = asServed(withMissing(pageScene({ encoderSpeed }), 0, [40, 140]));
  scene.tracks[0].openSeconds = openSeconds;
  scene.tracks[0].tailSegments = scene.tracks[0].tailSegments.filter(({ index }) => !unlisted.includes(index));
  return predictPlaybackReadiness(scene);
}

test("the last listed piece not made ends the run's work, the unlisted one included", () => {
  // The run opens for 200 s and makes its 8 s of work at half the film's speed: it ends at 216.
  assert.deepEqual(holds(unlistedScene([140], 0.5, 200), ["kind"]), { delaySeconds: 216 + 880 - 960, kind: "production" });
});

test("work for pieces none of which is listed is waited for until the run ends", () => {
  // 480 s of film to make 2 of 120 pieces: 8 s of work, made in 1,600 s.
  assert.deepEqual(holds(unlistedScene([40, 140], 0.005, 0), ["kind"]), { delaySeconds: 640, kind: "production" });
});

test("a source that holds every byte holds no piece to make, complete or not", () => {
  // The last piece to make is 12 s long, the two counted as 8.136 s of work: the run ends before the pieces' own length.
  const delays = [true, false].map(complete => {
    const input = pageScene({ encoderSpeed: 0.02, linkTransfers: pieceIn(100) });
    const [video] = input.tracks;
    video.segments = [...video.segments.slice(0, 140), { ...video.segments[140], endSeconds: 572 }, ...video.segments.slice(143)];
    input.sources = [{ id: "source", complete, fileOffset: 0, fileLength: 600_000_000, pieceLength: 4_000_000,
      residence: [{ start: 0, end: 600_000_000, location: "memory" }], readings: [] }];
    input.sourceStorageBytes = 1e12;
    return waitOf(predictPlaybackReadiness(asServed(withMissing(input, 0, [40, 140])))).delaySeconds;
  });

  assert.deepEqual(delays, [40.1, 40.1]);
});

test("the rest of the film says what each source lacks of the torrent pieces it needs", () => {
  // The picture is to make its pieces 40 to 43, the soundtrack its piece 41, each from its own file. The picture's file
  // holds nothing of 40, all of 41 in two ranges that overlap, 42 only as missing, a quarter of 43.
  const input = withLateSource(withLateSource(twoTracksToMake(), [[40, 150], [42, 150], [43, 150]]), [[41, 150]], 1);
  const file = input.sources.find(({ id }) => id === "video-file");
  const at = piece => piece * 4_000_000;
  file.residence = [...file.residence.filter(({ start }) => start < at(40) || start >= at(44)),
    { start: at(41.5), end: at(42), location: "disk" }, { start: at(41), end: at(41.75), location: "memory" },
    { start: at(42), end: at(43), location: "missing" }, { start: at(43), end: at(43.25), location: "memory" }];
  const scene = withMissing(input, 0, piecesFrom(40, 43));
  scene.sourceStorageBytes = 1;

  const forecast = predictPlaybackReadiness(asServed(scene));

  assert.equal(forecast.reason, "cushion-exceeds-storage");
  assert.deepEqual(forecast.tail.map(({ sourceId, missingBytes }) => [sourceId, missingBytes]),
    [["video-file", 11_000_000], ["audio-file", 400_000]]);
});

test("what a source holds is read once, however many of its pieces the rest of the film needs", () => {
  const [short, long] = [600, 1200].map(durationSeconds => {
    const input = withMissing(withLateSource(pageScene({ durationSeconds, encoderSpeed: 0.5 }), [[40, 150]]), 0,
      piecesFrom(30, durationSeconds / 4 - 1));
    const file = input.sources.at(-1);
    let reads = 0;
    file.residence = [{ get start() { reads += 1; return 0; }, end: 120_000_000, location: "memory" }];
    file.downloadForecast.ranges = [{ start: 120_000_000, end: durationSeconds * 1_000_000, availableAt: input.now + 10_000 }];
    assert.equal(predictPlaybackReadiness(asServed(input)).reason, "minimum-safe-delay");
    return reads;
  });

  assert.ok(short > 0, "the residence is read");
  assert.equal(long, short);
});

// A piece still to make just past the near window, before the limit (judge-a-stretch-at-its-end). The page holds 60 s and
// states a limit of 120.042 s, so it asks for the piece at 120 s, the first of the rest of the film; 0.4 s of link a piece.
const pastTheWindow = facts => pageScene({ heldSeconds: 60, forwardLimitSeconds: 120.042, linkTransfers: pieceIn(400), ...facts });
const heldPast = (missing, facts) => predictPlaybackReadiness(asServed(withMissing(pastTheWindow(facts), 0, missing)));

for (const [what, encoderSpeed, delaySeconds] of [
  // Sixteen pieces of 8 s, and of 13.333.
  ["half the film's speed", 0.5, 8],
  ["0.3 of the film's speed", 0.3, 93.333]
]) {
  test(`a stretch made at ${what} is waited for until its last piece is due`, () => {
    assert.deepEqual(holds(heldPast(piecesFrom(15, 30), { encoderSpeed }), ["kind", "stage", "segment"]),
      { delaySeconds, kind: "production", stage: "tail", segment: 30 });
  });
}

test("a piece alone to make is due when playback reaches its start", () => {
  const forecast = heldPast([30], { encoderSpeed: 0.02 });

  assert.deepEqual(holds(forecast, ["kind", "stage", "segment", "aheadSeconds"]),
    { delaySeconds: 80, kind: "production", stage: "tail", segment: 30, aheadSeconds: 120 });
  closeTo(forecast.holdingBy.atSeconds, 200);
});

test("a piece still to make is due as long after the first picture as the film between them", () => {
  // The first picture is at 0.042 s, so the limit of 120 s reaches past the piece at 120.
  const input = pastTheWindow({ encoderSpeed: 0.02, forwardLimitSeconds: 120 });
  const [video] = input.tracks;
  video.segments[0].mediaRanges = servedMs([42, 4000]);
  video.clientRanges = [{ start: 0.042, end: 60 }];

  assert.deepEqual(holds(predictPlaybackReadiness(asServed(withMissing(input, 0, [30]))), ["kind"]),
    { delaySeconds: 80.042, kind: "production" });
});

test("a stretch that ends far past the near window is due at its own last piece", () => {
  // Piece 77, at 308 s, is the 66th to make, at 388.235 s. The source of piece 44 is here before the encoder comes to it.
  // Named is piece 30, the first after the near window that is not made: the live run is found by it.
  const input = withLateSource(pageScene({ durationSeconds: 800, heldSeconds: 12, forwardLimitSeconds: 600,
    encoderSpeed: 0.68, linkTransfers: pieceIn(1000) }), [[44, 159]]);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 0, piecesFrom(12, 77))));

  assert.deepEqual(holds(forecast, ["kind", "segment"]), { delaySeconds: 80.235, kind: "production", segment: 30 });
});

test("a later stretch that holds the start is named by the first piece of the first one", () => {
  // 200 s a piece: piece 40, at 160 s, is made at 200 and piece 61, at 244 s, at 600.
  const forecast = heldPast([40, 60, 61], { durationSeconds: 800, forwardLimitSeconds: 600, encoderSpeed: 0.02 });

  assert.deepEqual(holds(forecast, ["kind", "stage", "segment"]),
    { delaySeconds: 356, kind: "production", stage: "tail", segment: 40 });
});

test("a stretch that begins beyond the limit is waited for with its last piece's time on the link", () => {
  // Piece 40, at 160 s, is the tenth of 80 s.
  assert.deepEqual(holds(heldPast(piecesFrom(31, 40), { encoderSpeed: 0.05 }), ["segment"]), { delaySeconds: 640.4, segment: 31 });
});

test("a later stretch beyond the limit that needs more is the one waited for", () => {
  // Piece 61, at 244 s, is the third of 200 s.
  assert.equal(waitOf(heldPast([30, 60, 61], { encoderSpeed: 0.02 })).delaySeconds, 356.4);
});

test("a piece that begins at the limit is waited for as media beyond it", () => {
  assert.equal(waitOf(heldPast([30], { encoderSpeed: 0.02, forwardLimitSeconds: 120 })).delaySeconds, 80.4);
});

test("the film's last piece is due at the film's end less the reserve", () => {
  // A film of 126 s and a last piece of 6: made in 300 s, 0.6 s on the link, and due at 122, the reserve of 4 s before
  // the end.
  const input = pastTheWindow({ durationSeconds: 124, encoderSpeed: 0.02 });
  input.durationSeconds = 126;
  input.tracks[0].segments[30].endSeconds = 126;

  assert.equal(waitOf(predictPlaybackReadiness(asServed(withMissing(input, 0, [30])))).delaySeconds, 178.6);
});

/** The scene with a soundtrack held for so long and the piece at 120 s to make in these tracks, 200 s each. */
const soundPast = (soundHeld, trackIndices) => predictPlaybackReadiness(asServed(trackIndices.reduce((input, trackIndex) =>
  withMissing(input, trackIndex, [30]), withSoundtrack(pastTheWindow({ encoderSpeed: 0.02 }), soundHeld))));

test("the soundtrack's piece still to make is due when playback reaches it", () => {
  assert.deepEqual(holds(soundPast(60, [1]), ["kind", "track"]), { delaySeconds: 80, kind: "production", track: "audio" });
});

test("a piece still to make that the page holds is not waited for", () => {
  assert.equal(waitOf(soundPast(124, [1])).delaySeconds, 0);
});

test("the pieces of both tracks still to make are due together", () => {
  assert.deepEqual(holds(soundPast(60, [0, 1]), ["kind"]), { delaySeconds: 80, kind: "production" });
});

/** The wait when only the soundtrack's piece at 120 s is to make and the page holds these ranges of the soundtrack. */
const soundHeldIn = ranges => {
  const input = withMissing(withSoundtrack(pastTheWindow({ encoderSpeed: 0.02 }), 60), 1, [30]);
  input.tracks[1].clientRanges = ranges;
  return waitOf(predictPlaybackReadiness(asServed(input))).delaySeconds;
};

test("a piece still to make that the page holds only in part is waited for", () => {
  assert.equal(soundHeldIn([{ start: 0, end: 122 }]), 80);
});

test("a piece still to make that the page holds up to the error of its report is not waited for", () => {
  assert.equal(soundHeldIn([{ start: 0, end: 123.999997 }]), 0);
});

test("media the page holds beyond a gap does not hold a piece before the gap's end", () => {
  assert.equal(soundHeldIn([{ start: 0, end: 60 }, { start: 128, end: 140 }]), 80);
});

test("a piece that begins at the limit is waited for by the link's time where a probe holds the link", () => {
  // Made in 1,000 s and 0.4 s on the link; with all ready it is in the page once the probe's 400 s are over.
  const input = pastTheWindow({ encoderSpeed: 0.004, forwardLimitSeconds: 120 });
  input.requestDemand.report.open = probe(4_000_000_000);

  assert.equal(waitOf(predictPlaybackReadiness(asServed(withMissing(input, 0, [30])))).delaySeconds, 600);
});

test("a piece due for a late source says so", () => {
  const input = withLateSource(pageScene({ durationSeconds: 800, heldSeconds: 12, forwardLimitSeconds: 600,
    encoderSpeed: 0.68, linkTransfers: pieceIn(1000) }), [[44, 159]]);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 0, piecesFrom(12, 77))));

  assert.deepEqual(holds(forecast, ["requiresSource", "sourceArrivalSeconds"]),
    { delaySeconds: 80.235, requiresSource: true, sourceArrivalSeconds: 159 });
});

test("a piece due when playback reaches it and before the film's end alike is named at its own start", () => {
  // Two last pieces of 2 s: the one at 120 is due at the film's end less the reserve of 4 s as well.
  const input = pastTheWindow({ durationSeconds: 124, encoderSpeed: 0.002, forwardLimitSeconds: null });
  input.requestDemand.report.streams.video = stream("FRAG_LOADING", 15, 0);
  const { segments } = input.tracks[0];
  segments[30].endSeconds = 122;
  segments.push({ ...segments[30], index: 31, startSeconds: 122, endSeconds: 124 });
  input.tracks[0].readySegmentIndices.push(31);
  input.tracks[0].segmentSizesBytes.set(31, 4_000_000);

  const forecast = predictPlaybackReadiness(asServed(withMissing(input, 0, [30])));

  assert.equal(forecast.holdingBy.aheadSeconds, 120);
});

/**
 * A drawn scene in which one track has a stretch to make that ends with the piece at 120 s, which the page asks for before
 * playback advances, and in half a second stretch beyond the limit. Each track is held for 1 to 29 pieces.
 */
function drawnPastTheWindow(random) {
  const between = (least, most) => least + random() * (most - least);
  const whole = (least, most) => Math.floor(between(least, most + 1));
  const limitSeconds = whole(120_033, 120_084) / 1000;
  const pieces = whole(50, 149);
  const linkMs = whole(400, 2000);
  const held = Array.from({ length: whole(1, 2) }, () => whole(1, 29));
  const lateTrack = whole(0, held.length - 1);
  const encoderSpeed = between(0.05, 0.65);
  const missing = piecesFrom(Math.max(held[lateTrack], 30 - whole(0, 15)), 30);
  const kinds = { late: lateTrack === 0 ? "picture" : "sound", tracks: held.length, stretches: whole(1, 2) };
  if (kinds.stretches === 2) {
    const first = whole(32, 41);
    missing.push(...piecesFrom(first, first + whole(0, 5)));
  }
  let input = pageScene({ durationSeconds: pieces * 4, heldSeconds: Math.min(...held) * 4, forwardLimitSeconds: limitSeconds,
    encoderSpeed, linkTransfers: pieceIn(linkMs) });
  if (held.length === 2) input = withSoundtrack(input, 0);
  input.tracks.forEach((track, index) => { track.clientRanges = [{ start: 0, end: held[index] * 4 }]; });
  const linkSeconds = [linkMs / 1000, linkMs / 10_000].slice(0, held.length);
  const madeAt = piece => (missing.indexOf(piece) + 1) * 4 / encoderSpeed;
  const tracks = held.map((count, index) => piecesFrom(count, pieces - 1).map(piece => ({ distance: piece * 4,
    linkSeconds: linkSeconds[index], readyAt: index === lateTrack ? madeAt(piece) : 0 })));
  const stopsAt = waitSeconds => stopSecondsOf({ waitSeconds, limitSeconds, tracks });
  // A start at the moment the piece is due stops for just its time on the link: a microsecond for the rounding of the sums.
  const pieceSeconds = linkSeconds.reduce((sum, seconds) => sum + seconds, 1e-6);
  const leastStops = stopsAt(madeAt(missing.at(-1)));
  kinds.atOnce = stopsAt(0) > leastStops + pieceSeconds ? "stops" : "plays";
  return { kinds, input: asServed(withMissing(input, lateTrack, missing)), stopsAt, pieceSeconds, leastStops };
}

test("over drawn scenes of a stretch that ends just past the near window the film stops no longer than it must",
  () => {
    const random = seeded(PAGE_SEED);
    const scenes = Array.from({ length: PAGE_SCENES }, () => drawnPastTheWindow(random));

    assertDrawn(scenes, ["late picture", "late sound", "tracks 1", "tracks 2", "stretches 1", "stretches 2", "atOnce stops"]);
    assertStopsLeast(scenes);
  });

// When a piece of the rest of the film is made by a run that costs an opening (date-a-piece-by-its-own-run). The even film: 360
// pieces of 10 s, twelve held, one second to make a piece, one to bring it, and one piece a run unless said.
const HELD_BY = ["kind", "stage"];

for (const { at, ...moment } of FIELD_MOMENTS) {
  // The log has a start at the last moment too.
  const options = {};
  test(`the film of the field starts at ${at}`, options, () => {
    assert.equal(waitOf(predictPlaybackReadiness(fieldMoment(moment))).delaySeconds, 0);
  });
}

test("the film of the field starts soon after a seek, by what the near window needs", () => {
  const forecast = predictPlaybackReadiness(fieldSeek());

  assert.ok(forecast.delaySeconds < 10, `${forecast.delaySeconds}`);
  assert.equal(forecast.holdingBy.stage, "window");
});

test("openings the encoder can afford do not hold a full page", () => {
  // 5 s for a piece of 10.
  assert.equal(waitOf(predictPlaybackReadiness(evenFilm())).delaySeconds, 0);
});

test("after a seek the start waits for the first piece alone when the openings are affordable", () => {
  // It opens for 4 s, is made in 1 and comes in 1.
  const forecast = predictPlaybackReadiness(evenFilm({ positionSeconds: 1800, heldPieces: 0, missing: piecesBetween(180, 360) }));

  assert.deepEqual(holds(forecast, HELD_BY), { delaySeconds: 6, kind: "delivery", stage: "window" });
});

for (const [what, film, delaySeconds] of [
  // 348 pieces of 13 s, and the last a second on the link, for 3,596 s of film.
  ["the whole film", { openSeconds: 12 }, 348 * 13 + 1 - 3596],
  // 168 of them for 1,796 s.
  ["the film after a seek", { openSeconds: 12, positionSeconds: 1800, missing: piecesBetween(192, 360) }, 168 * 13 + 1 - 1796],
  // 60 pieces of 12 s for the 716 s before the end of piece 71.
  ["a stretch that ends before the film does", { openSeconds: 11, missing: piecesBetween(12, 72) }, 60 * 12 + 1 - 716]
]) {
  test(`openings that are too slow hold the start: ${what}`, () => {
    assert.deepEqual(holds(predictPlaybackReadiness(evenFilm(film)), HELD_BY), { delaySeconds, kind: "production", stage: "tail" });
  });
}

for (const path of ["original-copy", "original-file"]) {
  test(`the first piece of the last run holds the start, by ${path}`, () => {
    // Piece 354, at 3,540 s, begins the 58th run of six: 57 runs of 63 s before it, then 57 s, its own second and one of link.
    const forecast = predictPlaybackReadiness(evenFilm({ openSeconds: 57, piecesARun: 6, path }));

    assert.deepEqual(holds(forecast, ["kind", "stage", "aheadSeconds"]), { delaySeconds: 104, kind: "production", stage: "tail",
      aheadSeconds: 3550 });
    closeTo(forecast.holdingBy.atSeconds, 57 * 63 + 57 + 1 + 1);
  });
}

test("the track whose own runs open too slowly holds the start", () => {
  const forecast = predictPlaybackReadiness(evenFilm({ sound: { openSeconds: 12, path: "original-file" } }));

  assert.deepEqual(holds(forecast, ["kind", "track"]), { delaySeconds: 929.1, kind: "production", track: "audio" });
  // The line says the soundtrack's openings, not the picture's.
  const { openings, openingSeconds } = forecast.holdingTail;
  assert.deepEqual([openings, openingSeconds], [348, 4176]);
});

test("openings of two tracks do not add up", () => {
  assert.equal(waitOf(predictPlaybackReadiness(evenFilm({ sound: { path: "original-file" } }))).delaySeconds, 0);
});

test("the last piece of a run holds the start when it lasts longer than the pieces around it", () => {
  // Three pieces are made at 58, 66 and 146 s, the third lasting 100 s and due at 140 s; the next run makes its one at 204 s,
  // due at 240 s.
  const forecast = predictPlaybackReadiness(longLastPieceOfRun());

  assert.deepEqual(holds(forecast, ["kind", "stage", "aheadSeconds"]), { delaySeconds: 6, kind: "production", stage: "tail",
    aheadSeconds: 140 });
});

test("the pieces of a live run are charged no opening but what is left of its own", () => {
  const film = evenFilm({ piecesARun: 3, runs: [liveRun(12, 15, 3)] });

  assert.equal(waitOf(predictPlaybackReadiness(film)).delaySeconds, 0);
});

test("a run fed packet by packet opens once for the rest of the film", () => {
  assert.equal(waitOf(predictPlaybackReadiness(evenFilm({ path: "packets" }))).delaySeconds, 0);
});

/** One run of nine pieces that opens in 40 s, the source of its fifth here in 300 s. */
const lateInRun = path => predictPlaybackReadiness(evenFilm({ openSeconds: 40, piecesARun: 9, missing: piecesBetween(12, 21),
  late: [[16, 300]], path }));

test("a copied run opens again once the late source is here", () => {
  // Pieces 16 to 20 are made in 5 s after the 40 of that opening, and the last comes in 1 s. It ends at 210 s.
  const forecast = lateInRun("original-copy");

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 346 - 206, kind: "production" });
  closeTo(forecast.holdingBy.atSeconds, 346);
});

for (const path of ["packets", "original-file"]) {
  test(`a run that copies nothing before it starts does not open again after a late source, by ${path}`, () => {
    // Piece 16 itself, 1 s on the link after its source, ends at 170 s.
    assert.deepEqual(holds(lateInRun(path), ["kind"]), { delaySeconds: 301 - 166, kind: "source" });
  });
}

test("a run whose first piece is late opens once the source is here", () => {
  // Pieces 12 to 20 are made in 9 s after the 100 of the opening, and the last comes in 1 s. It ends at 210 s.
  const forecast = predictPlaybackReadiness(evenFilm({ openSeconds: 100, piecesARun: 9, path: "packets",
    missing: piecesBetween(12, 21), late: [[12, 300]] }));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 410 - 206, kind: "production" });
});

test("after a late source in a later run the earlier openings are not waited for again", () => {
  // Piece 19 is the second of the third run of three: once it is here that run opens again, 40 s, and makes two pieces.
  const forecast = predictPlaybackReadiness(evenFilm({ openSeconds: 40, piecesARun: 3, missing: piecesBetween(12, 21),
    late: [[19, 500]] }));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 543 - 206, kind: "production" });
  closeTo(forecast.holdingBy.atSeconds, 543);
});

test("a copied run that ends with the late piece opens again before the next run does", () => {
  // Piece 14 ends the first run of three. It is here at 300 s: 40 s of opening and 1 s of work, then the second run's 43 and
  // the third run's opening, piece 18 in 1 s more and 1 s on the link. Piece 18 ends at 190 s.
  const forecast = predictPlaybackReadiness(evenFilm({ openSeconds: 40, piecesARun: 3, missing: piecesBetween(12, 21),
    late: [[14, 300]] }));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 426 - 186, kind: "production" });
});

test("a live run that follows a copied one is charged no opening after its late source", () => {
  // The live run makes pieces 15 to 17 and needs no new opening: piece 15, here at 300 s and 1 s on the link, holds.
  const forecast = predictPlaybackReadiness(evenFilm({ openSeconds: 40, piecesARun: 3, missing: piecesBetween(12, 18),
    runs: [liveRun(15, 18, 0)], late: [[15, 300]] }));

  assert.deepEqual(holds(forecast, ["kind"]), { delaySeconds: 301 - 156, kind: "source" });
});

test("the line says how many openings the rest of the film costs and how long they take", () => {
  const { holdingTail } = predictPlaybackReadiness(evenFilm({ openSeconds: 12 }));
  const { openings, openingSeconds, productionStart, finishedAt, processorSpeed } = holdingTail;
  const rounded = value => Math.round(value * 1e6) / 1e6;

  assert.deepEqual([openings, openingSeconds, productionStart, finishedAt, processorSpeed].map(rounded), [348, 4176, 12, 4524, 10]);
});

test("the line says a live run's remainder, not a later opening, as the start of the work it begins", () => {
  // The live run has 3 s of its opening left and makes the first three pieces; 115 new runs of three open after it.
  const { holdingTail } = predictPlaybackReadiness(evenFilm({ openSeconds: 40, piecesARun: 3, runs: [liveRun(12, 15, 3)] }));
  const { openings, openingSeconds, productionStart } = holdingTail;

  assert.deepEqual([openings, openingSeconds, productionStart], [115, 4600, 3]);
});

test("the line says the opening before the work of a rest of the film with no listed piece", () => {
  const film = evenFilm({ openSeconds: 12, path: "packets", encoderSpeed: 0.9 });
  film.tracks[0].tailSegments = [];
  const { openings, openingSeconds, productionStart } = predictPlaybackReadiness(film).holdingTail;

  assert.deepEqual([openings, openingSeconds, productionStart], [1, 12, 12]);
});

test("the runs of the page model: each opens when its turn comes, a live one as it stands", () => {
  // Five pieces of 1 s, 3 s an opening: two a run, then with a live run of two that has 1 s left, then one run for all.
  const missing = [7, 8, 9, 10, 11];
  const madeAt = facts => madeByRuns({ missing, openSeconds: 3, piecesARun: 2, secondsAPiece: 1, ...facts });

  assert.deepEqual(madeAt(), [[7, 4], [8, 5], [9, 9], [10, 10], [11, 14]]);
  assert.deepEqual(madeAt({ live: [{ pieces: 2, openingSeconds: 1 }] }).map(([, seconds]) => seconds), [2, 3, 7, 8, 12]);
  // The second live run has 2 s of its opening left, over before its turn at 4 s.
  const two = [{ pieces: 1, openingSeconds: 3 }, { pieces: 1, openingSeconds: 2 }];
  assert.deepEqual(madeAt({ live: two }).map(([, seconds]) => seconds), [4, 5, 9, 10, 14]);
  assert.deepEqual(madeAt({ piecesARun: Number.POSITIVE_INFINITY }).map(([, seconds]) => seconds), [4, 5, 6, 7, 8]);
});

test("the page model: openings that take longer than the film stop it by what they are behind", () => {
  // Three pieces of 4 s from 8 s on, a run of 5 + 1 s each: in the page at 7, 13 and 19 s, needed at 8, 12 and 16.
  const made = madeByRuns({ missing: [2, 3, 4], openSeconds: 5, piecesARun: 1, secondsAPiece: 1 });
  const track = lacking(1, ...made.map(([, seconds]) => seconds));

  assert.deepEqual([0, 2, 3].map(waitSeconds => stopsAfter(waitSeconds, track)), [3, 1, 0]);
});

test("over drawn films with openings the start waits no longer than it helps and the film stops no longer than it must",
  () => {
    const random = seeded(PAGE_SEED);
    const scenes = Array.from({ length: PAGE_SCENES }, () => drawnOpenings(random));
    assertDrawn(scenes, ["picture original-copy", "picture original-file", "picture packets", "tracks 1", "tracks 2",
      "position opening", "position seek", "live 1", "live 2", "liveOpening left", "opening usual", "opening long", "runs several",
      "minutes 180", "wait needed", "wait none"]);

    const wrong = scenes.flatMap(({ kinds, input, stopsAt, leastStops, pieceLinkSeconds, pieceSeconds, longestOpening }, index) => {
      const { delaySeconds, reason } = predictPlaybackReadiness(input);
      assert.equal(typeof delaySeconds, "number", `scene ${index}: ${reason}`);
      const stops = stopsAt(delaySeconds);
      const { reserveSeconds } = input;
      const long = stops > leastStops + pieceLinkSeconds + Math.max(0, pieceSeconds - reserveSeconds) + 1e-6;
      // A run over the end of the near window is counted as two, one opening too many.
      const shorter = delaySeconds - pieceLinkSeconds - 2 * reserveSeconds - longestOpening;
      const late = shorter > 0 && !(stopsAt(shorter) > leastStops + 1e-6);
      return long || late ? [{ index, ...kinds, delaySeconds, stops, leastStops, long, late }] : [];
    });

    assert.deepEqual(wrong.slice(0, 3), [], `${wrong.length} of ${PAGE_SCENES} scenes, seed ${PAGE_SEED}`);
  });
