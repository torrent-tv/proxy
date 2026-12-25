import assert from "node:assert/strict";
import test from "node:test";
import { completionPointUnderRelativeLoss, RateTrend, forecastRate }
  from "../../services/viewer/playback-readiness.js";
import { predictWithReleasedDemand as predictPlaybackReadiness, releasedDemandOf,
  initPath, request, withResourceFacts } from "./support/request-demand.js";
import { packetRunFacts } from "./support/run-facts.js";
import { MB, NOW, copied, run, scene } from "./support/run-admission-scene.js";
import { NEWER, OLDER, pictureBeingParsed, workedExample } from "./support/completion-scene.js";
import { generatedInput, isNamed, kindOf, seeded, servicesOf, withService } from "./support/changed-services.js";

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

test("a download that starts after the completion is not named", () => {
  const input = measuredScene({ pieces: 2, runs: [run({ state: "producing", end: 2 })] });
  input.sources = [{ ...input.sources[0], residence: [{ start: 0, end: MB, location: "memory" }],
    downloadForecast: { measuredAt: NOW, ranges: [{ start: MB, end: 2 * MB, availableAt: NOW + 100_000 }] } },
  { id: "other", serviceKey: "other", complete: false, fileOffset: 0, fileLength: MB, pieceLength: MB, residence: [],
    downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: MB }] }];
  input.tracks[0].segments[1].sourceInputs.push({ sourceId: "other", ranges: [{ start: 0, end: MB }] });

  assertServices(input, [DELIVERY, PROCESSING, ENCODING]);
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

/**
 * The soundtrack in two pieces, the page holding the first. The second is made at 4 s over `audioSpeed`, and from then
 * the picture's encoder runs alone and is served by its price. The picture's first piece is in the page at 4 s.
 */
const soundtrackEnds = audioSpeed => alike({ ...SLOW_PAGE, audioSpeed }, { audioPieces: 2, soundtrackHeld: HELD_SOUND });
const INTRINSIC = { ...ENCODING, term: "intrinsic-cost" };
const BOTH_ENCODED = [DELIVERY, PROCESSING, ENCODING, SOUND_ENCODING];

test("a price that begins while the page processes the last required fragment is not named", () => {
  assertCompletion(soundtrackEnds(0.9), 4 + 1.01 / 1.1, BOTH_ENCODED);
});

test("a price that begins at the moment the last required fragment enters the page is not named",
  () => {
    assertCompletion(soundtrackEnds(1), 4 + 1.01 / 1.1, BOTH_ENCODED);
  });

test("a price that begins while the last required fragment is on the link is not named", () => {
  // The soundtrack ends at 3.2 s; the link chose the picture's fragment at 2 s.
  assertCompletion(soundtrackEnds(1.25), 4 + 1.01 / 1.1, BOTH_ENCODED);
});

test("a price that begins at the moment the link chooses the last required fragment is not named",
  () => {
    assertCompletion(soundtrackEnds(2), 4 + 1.01 / 1.1, BOTH_ENCODED);
  });

test("a price that begins before the link chooses the last required fragment is named", () => {
  // The soundtrack ends at 1.905 s.
  const named = predictPlaybackReadiness(soundtrackEnds(2.1)).firstRequiredServices;

  assert.deepEqual(named.filter(entry => entry.term !== undefined), [INTRINSIC]);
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

/** The soundtrack's third piece needs no planned bytes, but queues behind the picture's second, planned at `at`. */
function queuedBehindPlan(at) {
  const input = alike(OLDER, { ...PRICED, soundtrackHeld: [{ start: 0, end: 8 }] });
  lateSource(input, { megabytes: 4, planned: [[0, 1, at]], readings: [{ at: input.now, value: 10 * MB }] });
  readsLate(input.tracks[0], 1, [0, 1], [2, 3]);
  readsLate(input.tracks[1], 2, [3, 4]);
  return input;
}

test("a plan is named when a piece's download queues behind the planned bytes of an earlier piece",
  () => {
    assertCompletion(queuedBehindPlan(10), 4.1, [DELIVERY, PROCESSING, INTRINSIC, ...LATE_ARRIVAL]);
  });

test("the same plan coming early lets the download behind it make the last required fragment later", () => {
  // The soundtrack's bytes are here at 0.5 + 2 x 0.1 s; the picture has 2.6 s of film left then, made at 3.3 s.
  assertCompletion(queuedBehindPlan(0.5), 5.4, [DELIVERY, PROCESSING, INTRINSIC, { ...INTRINSIC, track: "audio" },
    { service: "download", resource: "torrent", source: "late" }, ...LATE_ARRIVAL]);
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

test("a download that begins while the last required fragment is on the link is not named", () => {
  // The picture's second piece needs planned bytes at 3 s and then others at the measured rate; its first is made and
  // chosen by the link at 2 s and in the page at 4 s.
  const input = alike(OLDER, { scope: ["video"], soundtrackHeld: [{ start: 0, end: 40 }] });
  lateSource(input, { megabytes: 3, planned: [[0, 1, 3]], readings: [{ at: input.now, value: 10 * MB }] });
  readsLate(input.tracks[0], 1, [0, 1], [2, 3]);

  assertCompletion(input, 4.1, [DELIVERY, PROCESSING, ENCODING]);
});

test("the copy and the opening of a run that begins when the link chooses the last required fragment are not named",
  () => {
    // The live run ends with the first piece, made at 1 s; the second begins a run of its own then.
    assertServices(measuredScene({ pieces: 2, input: copied(), runs: [run({ state: "producing" })] }),
      [DELIVERY, PROCESSING, ENCODING]);
  });

test("a plan is named from the moment a run comes to its piece, whether or not the bytes are here by then",
  () => {
    // The soundtrack's second piece is made at 1.6 s and its run comes to the third. While that one is made too the
    // picture's first is made at 4 s; without it the picture's run is alone from 1.6 s, at its price, and makes it at 2.8 s.
    for (const [at, seconds] of [[0.5, 5.2], [10, 4]]) {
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

test("a download that begins while the page processes the last required fragment is not named",
  () => {
    const input = measuredScene({ pieces: 2, runs: [run({ state: "producing", end: 2 })],
      extra: { segmentSizesBytes: new Map([[0, 100_000]]) } });
    input.sources = [{ ...input.sources[0], residence: [{ start: 0, end: MB, location: "memory" }],
      downloadForecast: { measuredAt: NOW, ranges: [{ start: MB, end: 2 * MB, availableAt: NOW + 5000 }] } },
    { id: "other", serviceKey: "other", complete: false, fileOffset: 0, fileLength: MB, pieceLength: MB, residence: [],
      downloadForecast: { measuredAt: NOW, ranges: [] }, downloadRateReadings: [{ at: NOW, value: MB }] }];
    input.tracks[0].segments[1].sourceInputs.push({ sourceId: "other", ranges: [{ start: 0, end: MB }] });

    assertServices(input, [DELIVERY, PROCESSING, ENCODING]);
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
  const completionOf = input => predictPlaybackReadiness(input).firstRequiredSegmentsSeconds;
  const changed = new Map(EVERY_KIND.map(kind => [kind, 0]));
  const plans = { earlier: 0, later: 0 };
  const namedThatMatter = new Set();
  const moved = [];
  for (let round = 0; round < 600; round += 1) {
    const input = generatedInput(random);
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
      if (Number.isFinite(completion) && !same(completion)) namedThatMatter.add(kindOf(service));
    }
  }

  assert.deepEqual([...changed].filter(([, count]) => count === 0), [], "every kind of service was changed");
  assert.ok(plans.earlier > 0 && plans.later > 0, JSON.stringify(plans));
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
