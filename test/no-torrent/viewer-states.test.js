/**
 * @file The three states a viewer can be in, and what each is worth.
 *
 * Written against the failure of 2026-09-14: a page whose tab was hidden for
 * 145 seconds, which had measured nothing and therefore said nothing, was
 * carried 146 seconds into a film it had not begun — and the soundtrack's
 * encoder was placed there while the browser asked for segment #0 and was
 * refused for sixty seconds.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { Viewer } from "../../services/viewer/Viewer.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { captureOf, linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "./helpers/viewer-seeks.js";

const AT = 1_000_000;

/** A report with a valid reading of the page's buffer, taken 20 ms after the page's clock started. */
const capturedReport = (over = {}, clockEpoch = performance.timeOrigin) => ({ ...reportOf(SEEK_A, 0), sessionId: "session-one",
  ...captureOf({ clockEpoch, startedAt: clockEpoch + 20, completedAt: clockEpoch + 30 }),
  bufferedRanges: { video: [{ start: 0, end: 12 }] }, bufferedAheadSec: 12, ...over });

test("a viewer who has stated nothing does not move, however long they are silent", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.moveTo(0, AT);

  // 146 seconds of silence — the field figure exactly.
  assert.equal(viewer.positionSeconds(AT + 146_000), 0);
});

test("a viewer who has stated nothing is waiting, and their work is due now", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.moveTo(0, AT);

  assert.equal(viewer.playing, false);
  assert.equal(viewer.waiting, true);
  assert.equal(viewer.wantsFilmNow(), true);
});

test("a playing viewer moves with the film, and no further than what they hold", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report({ seekId: SEEK_A, bufferedAheadSec: 30, positionSeconds: 100, playing: true, waiting: false }, AT);

  // Ten seconds of silence, ten seconds of film.
  assert.equal(viewer.positionSeconds(AT + 10_000), 110);
  // Two minutes of silence buys only the thirty seconds they said they held.
  assert.equal(viewer.positionSeconds(AT + 120_000), 130);
});

test("a viewer holding nothing cannot move at all, even reported as playing", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report({ seekId: SEEK_A, bufferedAheadSec: 0, positionSeconds: 0, playing: true, waiting: false }, AT);

  assert.equal(viewer.positionSeconds(AT + 146_000), 0);
});

test("a viewer who stopped the picture is not waiting, and nothing of theirs falls due", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report({ seekId: SEEK_A, bufferedAheadSec: 42, positionSeconds: 100, playing: false, waiting: false }, AT);

  assert.equal(viewer.wantsFilmNow(), false);
  assert.equal(viewer.positionSeconds(AT + 60_000), 100);
});

test("a viewer starved of material is waiting, and is as urgent as one playing", () => {
  const playing = withSeek(new Viewer("playing", AT));
  playing.report({ seekId: SEEK_A, bufferedAheadSec: 30, positionSeconds: 100, playing: true, waiting: false }, AT);
  const starved = withSeek(new Viewer("starved", AT));
  starved.report({ seekId: SEEK_A, bufferedAheadSec: 0, positionSeconds: 100, playing: false, waiting: true }, AT);

  // Both want film now, and that is the whole point: the starved one used to
  // count as somebody who had chosen to stop.
  assert.equal(starved.wantsFilmNow(), true);
  assert.equal(playing.wantsFilmNow(), true);
  // And the starved one cannot be carried forward from where they stand,
  // because they hold nothing to play.
  assert.equal(starved.positionSeconds(AT + 60_000), 100);
});

test("a report without a link measurement still states everything about the viewer", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report({ seekId: SEEK_A, bufferedAheadSec: 0, positionSeconds: 12, playing: false, waiting: true }, AT);

  assert.equal(viewer.positionSeconds(AT), 12);
  assert.equal(viewer.waiting, true);
  // The report is kept from the first one the page sends (proxy 2.86.0), and
  // since nothing was measured, nothing is claimed about the link.
  assert.equal(viewer.netReport.linkMbps, null);
  assert.equal(viewer.netReport.linkSampleMbps, null);
  assert.equal(viewer.netReport.linkMeasuredAt, null);

  assert.equal(viewer.netReport.positionSeconds, 12);
});

const NOTHING_APPENDED = { bytes: 0, elapsedMs: 0, operations: 0, samples: [] };

/** The page's append and fragment services when its totals are `bytes`, `elapsedMs` and `operations`; one sample of all of it, `ageMs` old. */
function services(bytes, elapsedMs, operations, { epoch = "page-one", ageMs = 0, snapshotAt = AT } = {}) {
  const sample = { bytes, elapsedMs, ageMs, fragmentId: "main:0:1:2:0", fragmentSequence: 2, partIndex: null, fragmentStartSeconds: 0 };
  const of = one => ({ video: { init: NOTHING_APPENDED, media: { bytes, elapsedMs, operations, samples: operations ? [one] : [] } },
    audio: { init: NOTHING_APPENDED, media: NOTHING_APPENDED } });
  return { appendEpoch: epoch, appendSnapshotAt: snapshotAt, appendService: of(sample),
    fragmentService: of({ ...sample, parseElapsedMs: elapsedMs / 2, bufferingElapsedMs: elapsedMs / 4, bufferingAgeMs: ageMs,
      eventAgesMs: { loadStart: ageMs + 40, loadFirstByte: ageMs + 30, loadEnd: ageMs + 20, parseStart: ageMs + 15, parseEnd: ageMs + 10,
        bufferingStart: ageMs + 5, bufferingEnd: ageMs } }) };
}

test("the append and fragment services of a report are kept as the page measured them, with when they arrived (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport(services(200, 40, 2)), AT);
  const { netReport } = viewer;
  assert.equal(netReport.appendSessionId, "session-one");
  assert.equal(netReport.appendEpoch, "page-one");
  assert.equal(netReport.appendServiceReceivedAt, AT);
  assert.deepEqual(netReport.appendService.video.media.samples,
    [{ bytes: 200, elapsedMs: 40, ageMs: 0, fragmentId: "main:0:1:2:0", fragmentSequence: 2, partIndex: null,
      fragmentStartSeconds: 0, executeMs: null }]);
  assert.deepEqual(netReport.fragmentService.video.media.samples, [{ bytes: 200, elapsedMs: 40, ageMs: 0, fragmentId: "main:0:1:2:0",
    fragmentSequence: 2, partIndex: null, fragmentStartSeconds: 0, parseElapsedMs: 20, bufferingElapsedMs: 10, bufferingAgeMs: 0,
    eventAgesMs: { loadStart: 40, loadFirstByte: 30, loadEnd: 20, parseStart: 15, parseEnd: 10, bufferingStart: 5, bufferingEnd: 0 } }]);
});

test("the services of the next report replace those before: grown totals, and the same totals grown older (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport(services(200, 40, 2)), AT);
  viewer.report(capturedReport(services(200, 40, 2, { ageMs: 300, snapshotAt: AT + 300 })), AT + 1000);
  assert.equal(viewer.netReport.appendService?.video.media.samples[0].ageMs, 300);
  assert.equal(viewer.netReport.appendServiceReceivedAt, AT + 1000);
  viewer.report(capturedReport(services(300, 60, 3, { snapshotAt: AT + 600 })), AT + 2000);
  assert.equal(viewer.netReport.appendService?.video.media.bytes, 300);
  assert.equal(viewer.netReport.fragmentService?.video.media.samples[0].parseElapsedMs, 30);
  assert.equal(viewer.netReport.appendServiceReceivedAt, AT + 2000);
});

test("totals that shrink within one append epoch are no measurement and are never used; a new epoch starts its totals anew (AC 3.2)",
  () => {
    const viewer = withSeek(new Viewer("one", AT));
    const held = () => viewer.netReport.appendService?.video.media.bytes ?? null;
    viewer.report(capturedReport(services(300, 60, 3)), AT);
    assert.equal(held(), 300);
    viewer.report(capturedReport(services(250, 50, 2)), AT + 1000);
    assert.notEqual(held(), 250);
    viewer.report(capturedReport(services(0, 0, 0, { epoch: "page-two" })), AT + 2000);
    assert.equal(viewer.netReport.appendEpoch, "page-two");
    assert.equal(held(), 0);
  });

test("another output starts the totals of the services anew (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport(services(300, 60, 3)), AT);
  viewer.report(capturedReport({ ...services(100, 20, 1), sessionId: "session-two" }), AT + 1000);
  assert.equal(viewer.netReport.appendSessionId, "session-two");
  assert.equal(viewer.netReport.appendService?.video.media.bytes, 100);
});

for (const field of ["appendEpoch", "appendSnapshotAt"]) {
  test(`services without ${field} are no measurement (AC 3.2)`, () => {
    const viewer = withSeek(new Viewer("one", AT));
    const { [field]: _left, ...report } = capturedReport(services(200, 40, 2));
    viewer.report(report, AT);
    assert.deepEqual([viewer.netReport.appendService, viewer.netReport.fragmentService], [null, null]);
  });
}

test("the services have the time at which their report arrived, not at which it was taken (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport(services(200, 40, 2)), AT, AT - 700);
  assert.equal(viewer.netReport.appendServiceReceivedAt, AT - 700);
});

test("a report without a capture clock keeps browser buffer age unknown", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(reportOf(SEEK_A, 0, { bufferedAheadSec: 12 }), AT);
  assert.equal(viewer.linkReading().bufferCapture.validity, "unknown");
  assert.equal(viewer.linkReading().bufferCapture.unknownReason, "missing-or-invalid-browser-capture");
  assert.equal(viewer.linkReading().bufferedAheadSec, 0);
  assert.equal(viewer.linkReading().bufferedRanges, null);
});

for (const [what, seekId] of [["no seek", undefined], ["an empty text for a seek", ""], ["a number for a seek", 7]]) {
  test(`a capture that names ${what} is not valid (AC 3.2)`, () => {
    const viewer = new Viewer("one", AT);
    viewer.report({ ...capturedReport(), seekId }, AT);
    assert.equal(viewer.linkReading().bufferCapture.validity, "unknown");
    assert.equal(viewer.linkReading().bufferedAheadSec, 0);
    assert.equal(viewer.linkReading().bufferedRanges, null);
  });
}

test("a capture that ends before it starts is not valid (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  const { captureStartedAtBrowser } = capturedReport();
  viewer.report(capturedReport({ captureCompletedAtBrowser: captureStartedAtBrowser - 1 }), AT);
  assert.equal(viewer.linkReading().bufferCapture.validity, "unknown");
  assert.equal(viewer.linkReading().bufferedRanges, null);
});

test("a buffer limit counts only with a capture (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport({ bufferLimitSeconds: 30 }), AT);
  assert.equal(viewer.linkReading().bufferLimitSeconds, 30);
  viewer.report(reportOf(SEEK_A, 0, { bufferLimitSeconds: 30 }), AT + 100);
  assert.equal(viewer.linkReading().bufferLimitSeconds, null);
});

test("a range that holds nothing is not kept (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport({ bufferedRanges: { video: [{ start: 0, end: 4 }, { start: 5, end: 5 }, { start: 8, end: 7 }] } }), AT);
  assert.deepEqual(viewer.linkReading().bufferedRanges, { video: [{ start: 0, end: 4 }] });
});

test("a later report without a capture clears the buffer of the one before (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport(), AT);
  assert.equal(viewer.linkReading().bufferCapture.validity, "valid");

  viewer.report(reportOf(SEEK_A, 0, { sessionId: "session-one", bufferedAheadSec: 20 }), AT + 100);
  assert.equal(viewer.linkReading().bufferCapture.validity, "unknown");
  assert.equal(viewer.linkReading().bufferedAheadSec, 0);
  assert.equal(viewer.linkReading().bufferedRanges, null);
});

test("a later report replaces the buffer of the one before whole, whatever time its capture names (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport({ bufferedAheadSec: 22, bufferLimitSeconds: 30 }, performance.timeOrigin + 200), AT);
  assert.equal(viewer.linkReading().bufferedAheadSec, 22);

  viewer.report(capturedReport({ bufferedAheadSec: 10, bufferedRanges: { video: [{ start: 0, end: 10 }] } }), AT + 100);
  const { bufferCapture, bufferedAheadSec, bufferedRanges, bufferLimitSeconds } = viewer.linkReading();
  assert.equal(bufferCapture.clockEpoch, performance.timeOrigin);
  assert.equal(bufferedAheadSec, 10);
  assert.deepEqual(bufferedRanges, { video: [{ start: 0, end: 10 }] });
  assert.equal(bufferLimitSeconds, null, "a field the later report does not have is not kept from the one before");
});

test("a link sample is the viewer's link reading, with the page's clock it was measured on and when it arrived (AC 3.2)",
  () => {
    const viewer = withSeek(new Viewer("one", AT));
    const sample = linkSampleOf(12, { medianMbps: 9 });
    viewer.linkSample(sample, AT);
    const reading = viewer.linkReading();
    assert.equal(reading.linkMbps, 9, "the page's median is what the link carries");
    assert.equal(reading.linkSampleMbps, 12);
    assert.equal(reading.linkSampleMeasuredAt, AT);
    assert.equal(reading.linkMeasuredAt, AT);
    const { validity, clockEpoch, startedAt, completedAt } = reading.linkCapture;
    assert.deepEqual({ validity, clockEpoch, startedAt, completedAt }, { validity: "valid", clockEpoch: sample.clockEpoch,
      startedAt: sample.startedAt, completedAt: sample.completedAt });
  });

test("before the page has a median, the link carries what the sample says (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.linkSample(linkSampleOf(12, { medianMbps: null }), AT);
  assert.equal(viewer.linkReading().linkMbps, 12);
});

test("a sample whose times cannot be, or of a link that carried nothing, leaves the reading before it (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.linkSample(linkSampleOf(12), AT);
  const { linkMbps, linkSampleMbps, linkSampleMeasuredAt, linkCapture } = viewer.linkReading();
  const { clockEpoch, completedAt } = linkSampleOf(1);
  for (const [name, wrong] of Object.entries({ "ends before it starts": { startedAt: completedAt + 1, completedAt },
    "starts before its clock": { startedAt: clockEpoch - 1 }, "carried nothing": { mbps: 0, medianMbps: 0 } })) {
    viewer.linkSample(linkSampleOf(80, wrong), AT + 100);
    const now = viewer.linkReading();
    assert.deepEqual([now.linkMbps, now.linkSampleMbps, now.linkSampleMeasuredAt, now.linkCapture],
      [linkMbps, linkSampleMbps, linkSampleMeasuredAt, linkCapture], name);
  }
});

test("a report changes nothing of the link reading, and a sample nothing of the report (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(capturedReport({ positionSeconds: 5, playing: true, waiting: false }), AT);
  viewer.linkSample(linkSampleOf(12), AT + 100);
  const { bufferedAheadSec, bufferedRanges, bufferCapture } = viewer.linkReading();
  assert.equal(bufferCapture.validity, "valid");
  assert.equal(bufferedAheadSec, 12);
  assert.deepEqual(bufferedRanges, { video: [{ start: 0, end: 12 }] });
  assert.equal(viewer.playing, true);
  assert.equal(viewer.positionSeconds(AT), 5);

  viewer.report(capturedReport({ positionSeconds: 6 }), AT + 200);
  assert.equal(viewer.linkReading().linkSampleMbps, 12);
  assert.equal(viewer.linkReading().linkSampleMeasuredAt, AT + 100);
});

test("a seek does not carry the cushion of the place it left", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report({ seekId: SEEK_A, bufferedAheadSec: 120, positionSeconds: 100, playing: true, waiting: false }, AT);

  viewer.moveTo(2000, AT + 1000);
  // Nothing is held at the new place until they say so, so the position stands.
  assert.equal(viewer.positionSeconds(AT + 61_000), 2000);
});

test("a move lets go of what the player waited for at the place it left, with no other seek adopted yet (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.startsWaiting({}, { outputId: "session-one", segment: 25, seekId: SEEK_A });
  assert.equal(viewer.waitsForSegment("session-one", 25), true);
  viewer.moveTo(2000, AT + 1000);
  assert.equal(viewer.waitsForSegment("session-one", 25), false);
});

test("a page that is not on screen wants nothing now, whatever else it says", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(
    { seekId: SEEK_A, bufferedAheadSec: 0, positionSeconds: 100, playing: false, waiting: true, onScreen: false },
    AT
  );

  assert.equal(viewer.wantsFilmNow(), false);
});

test("the intake hands the statement to the viewer on the output they are watching", async () => {
  const { recordViewerReport } = await import("../../services/viewer/report-intake.js");
  const picture = { id: "picture" };
  const rung = { id: "rung" };
  const sessions = new Map([
    ["picture", picture],
    ["rung", rung]
  ]);
  const viewers = new Viewers();
  withSeek(viewers.of(picture, "one", AT)).activeVariantId = "rung";

  // The page always addresses the PICTURE — it is never told which rung it is
  // on — and the statement belongs to the rung actually on screen.
  const taken = recordViewerReport({
    outputs: sessions,
    viewers,
    sessionId: "picture",
    consumerId: "one",
    report: reportOf(SEEK_A, 5, { sessionId: "picture", bufferedAheadSec: 10, playing: true, waiting: false }),
    now: AT
  });

  assert.equal(taken, true);
  assert.equal(viewers.forOutput(rung).get("one").positionSeconds(AT), 5);
  assert.equal(viewers.forOutput(picture).has("one"), true);
});

test("a link reading does not expire — presence is what decides whose it is", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.linkSample(linkSampleOf(8), AT);

  // A link does not stop being what it was measured to be because nobody
  // measured it for a while. The page says as much by keeping its own last
  // figure rather than reporting nothing.
  assert.equal(viewer.linkReading()?.linkMbps, 8);
  assert.equal(viewer.linkReading()?.linkMbps, 8, "and an hour later it is still the last thing known");

  // What ends it is the person leaving, which is a different fact with a
  // different owner.
  assert.equal(viewer.isPresent(), true);
});

test("each viewer's link is read for that viewer alone, never as a worst over several", async () => {
  // Roadmap item 97, step 11: a thin link decides for the person on it. The
  // worst reading across everybody watching used to decide for all of them.
  const { linkReportOf, presentOn } = await import("../../services/viewer/choices.js");
  const output = { id: "out" };
  const viewers = new Viewers();
  const slow = withSeek(viewers.of(output, "slow", AT));
  const fast = withSeek(viewers.of(output, "fast", AT));
  slow.linkSample(linkSampleOf(2), AT);
  fast.linkSample(linkSampleOf(40), AT);

  assert.equal(linkReportOf(viewers, output, "slow")?.linkMbps, 2);
  assert.equal(linkReportOf(viewers, output, "fast")?.linkMbps, 40, "the slow link says nothing about this one");
  assert.equal(linkReportOf(viewers, output, "nobody"), null);

  // The slow one leaves: they are no longer among the viewers asked about.
  slow.gone = true;
  assert.deepEqual(presentOn(viewers, output), ["fast"]);
});

test("a report into an output absent from the live registry is refused rather than invented", async () => {
  const { recordViewerReport } = await import("../../services/viewer/report-intake.js");
  const sessions = new Map();
  const viewers = { of() { throw new Error("must not be asked"); } };

  assert.equal(
    recordViewerReport({ outputs: sessions, viewers, sessionId: "dead", consumerId: "one", report: reportOf(SEEK_A, 0), now: AT }),
    false
  );
  assert.equal(
    recordViewerReport({ outputs: sessions, viewers, sessionId: "never", consumerId: "one", report: reportOf(SEEK_A, 0), now: AT }),
    false
  );
});

const NO_EXECUTE_SPAN = Symbol("no executeMs field");

/** A report carrying one append sample whose `executeMs` is the value given. */
function appendSampleReport(executeMs) {
  const sample = { bytes: 200, elapsedMs: 40, ageMs: 0, fragmentId: "main:0:1:2:0", fragmentSequence: 2,
    partIndex: null, fragmentStartSeconds: 0 };
  if (executeMs !== NO_EXECUTE_SPAN) sample.executeMs = executeMs;
  return capturedReport({ appendEpoch: "page-one", appendSnapshotAt: AT + 200,
    appendService: { video: { init: NOTHING_APPENDED, media: { bytes: 200, elapsedMs: 40, operations: 1, samples: [sample] } },
      audio: { init: NOTHING_APPENDED, media: NOTHING_APPENDED } },
    fragmentService: { video: { init: NOTHING_APPENDED, media: NOTHING_APPENDED }, audio: { init: NOTHING_APPENDED, media: NOTHING_APPENDED } } });
}

test("an append sample keeps the execute span the page measured", () => {
  for (const executeMs of [12.5, 0]) {
    const viewer = withSeek(new Viewer("one", AT));
    viewer.report(appendSampleReport(executeMs), AT);

    assert.equal(viewer.netReport.appendService?.video.media.samples[0].executeMs, executeMs, String(executeMs));
  }
});

test("an append sample from a page that measures no execute span keeps it as null", () => {
  for (const executeMs of [NO_EXECUTE_SPAN, null, undefined]) {
    const viewer = withSeek(new Viewer("one", AT));
    viewer.report(appendSampleReport(executeMs), AT);

    assert.notEqual(viewer.netReport.appendService, null, String(executeMs));
    assert.equal(viewer.netReport.appendService.video.media.samples[0].executeMs, null, String(executeMs));
  }
});

test("a negative or non-finite execute span makes the append report invalid", () => {
  for (const executeMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, "12"]) {
    const viewer = withSeek(new Viewer("one", AT));
    viewer.report(appendSampleReport(executeMs), AT);

    assert.equal(viewer.netReport.appendService, null, String(executeMs));
  }
});
