/**
 * @file How a viewer keeps the page's request demand (torrent-tv/meta#259,
 * torrent-tv/meta#574): each report replaces the one before it whole, a demand
 * without a valid capture is not kept, a malformed one is dropped, and each
 * request's first appearance and outcome is logged once for a page.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { Viewer } from "../../services/viewer/Viewer.js";
import { demandReport, request, segmentPath, stream } from "./support/request-demand.js";
import { captureOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "./helpers/viewer-seeks.js";

const AT = 1_000_000;
const SEGMENT = segmentPath("sv", 0);

/** A page's report; `epochOffset` is how much later than the first page's clock this page's clock started, in ms. */
function report({ demand, epochOffset = 0 } = {}) {
  const clockEpoch = performance.timeOrigin + epochOffset;
  return { ...reportOf(SEEK_A, 0), ...captureOf({ clockEpoch, startedAt: clockEpoch + 20, completedAt: clockEpoch + 30 }),
    sessionId: "session-one", bufferedRanges: { video: [{ start: 0, end: 12 }] }, bufferedAheadSec: 12,
    ...(demand === undefined ? {} : { requestDemand: demand }) };
}

const opened = (overrides = {}) => demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
  open: [request(SEGMENT, overrides)] });

/** Runs `body` with the lines recorded by the viewer’s logger. */
function withLogLines(body) {
  const lines = [];
  body(lines, { info: message => lines.push(String(message)), warn() {}, error() {} });
}

test("a valid capture stores the page's request demand and when it arrived", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ demand: opened() }), AT + 5);
  assert.equal(viewer.netReport.requestDemand.available, true);
  assert.equal(viewer.netReport.requestDemand.open[0].id, `GET ${SEGMENT} #1`);
  assert.equal(viewer.netReport.requestDemandReceivedAt, AT + 5);
});

test("a later report without request demand clears the earlier one", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report(), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
  assert.equal(viewer.netReport.requestDemandReceivedAt ?? null, null);
});

test("a malformed request demand is dropped and does not keep the earlier one", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report({ demand: { ...opened(), open: "none" } }), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
});

test("a later report without a capture clears the request demand and logs nothing", () =>
  withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: opened() }), AT);
    assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
    const before = lines.length;
    const { captureStartedAtBrowser: _started, captureCompletedAtBrowser: _completed, ...invalid } = report({ demand: opened({ attempt: 2 }) });
    viewer.report(invalid, AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    assert.equal(viewer.netReport.requestDemandReceivedAt ?? null, null);
    assert.equal(lines.length, before, "a demand outside a valid capture is not logged");
  }));

const malformed = () => ({ ...opened(), open: "none" });
const droppedLines = lines => lines.filter(line => line.includes(": dropped reason="));

test("a malformed report after a valid one is logged once as dropped, and the next malformed one adds nothing",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: opened() }), AT);
    viewer.report(report({ demand: malformed() }), AT + 100);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=invalid"]);
    viewer.report(report({ demand: malformed() }), AT + 200);
    assert.equal(droppedLines(lines).length, 1);
  }));

test("the name of a viewer is on one line of the log with the requests the page opened", () => withLogLines((lines, logger) => {
  withSeek(new Viewer("o\nne", AT, { logger })).report(report({ demand: opened() }), AT);
  const said = lines.filter(line => line.includes(": opened "));
  assert.equal(said.length, 1, lines.join("\n"));
  assert.ok(said[0].startsWith("request demand session-one consumer=o\\u000ane: opened "), said[0]);
}));

test("the name of a viewer is on one line of the log with a report that was dropped", () => withLogLines((lines, logger) => {
  withSeek(new Viewer("o\nne", AT, { logger })).report(report({ demand: malformed() }), AT);
  assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=o\\u000ane: dropped reason=invalid"]);
}));

test("a report whose lists the page cut is kept with what it cut, whichever list it cut", () => {
  const viewer = withSeek(new Viewer("one", AT));
  for (const [index, cut] of [{ open: 0, closed: 26 }, { open: 1, closed: 0 }, { open: 0, closed: 0 }].entries()) {
    viewer.report(report({ demand: { ...opened(), cut } }), AT + index * 100);
    assert.deepEqual(viewer.netReport.requestDemand?.cut, cut, JSON.stringify(cut));
  }
});

test("a report that carries the earlier flag and no cut is dropped and logged as dropped once", () =>
  withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: opened() }), AT);
    const { cut: _cut, ...earlier } = opened();
    viewer.report(report({ demand: { ...earlier, truncated: false } }), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=invalid"]);
    viewer.report(report({ demand: { ...earlier, truncated: false } }), AT + 200);
    assert.equal(droppedLines(lines).length, 1);
  }));

test("a report whose cut is not a count and a flag is dropped and does not keep the earlier one", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report({ demand: { ...opened(), cut: { open: -1, closed: 0 } } }), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
});

/** A report of closed requests only: `count` of them, the path's index and the attempt telling them apart. */
const closedRecords = (ids, over = {}) => demandReport({ streams: { video: stream("IDLE") }, ...over,
  closed: ids.map(attempt => request(SEGMENT, { attempt, outcome: attempt % 2 ? "cancelled" : "completed",
    receivedBytes: attempt, closedAgeMs: attempt * 10 })) });
const demandLinesOf = lines => lines.filter(line => line.startsWith("request demand ") && line.includes(": closed "));
const closedLine = attempt =>
  `request demand session-one consumer=one: closed GET ${SEGMENT} #${attempt} outcome=${attempt % 2 ? "cancelled" : "completed"} bytes=${attempt} closedAgeMs=${attempt * 10}`;

test("the first used report of a page logs each of its closed records once, with its outcome, bytes and age; a report that repeats them logs none",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: closedRecords([1, 2, 3]) }), AT);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3)]);
    viewer.report(report({ demand: closedRecords([1, 2, 3]) }), AT + 100);
    assert.equal(demandLinesOf(lines).length, 3, "the same records are not logged again");
  }));

test("a first report with a full closed list logs every one of its 64 records", () => withLogLines((lines, logger) => {
  const viewer = withSeek(new Viewer("one", AT, { logger }));
  viewer.report(report({ demand: closedRecords(Array.from({ length: 64 }, (_, index) => index + 1)) }), AT);
  assert.equal(demandLinesOf(lines).length, 64);
}));

test("a later report logs only the closed records new to what was logged, each with its age", () =>
  withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: closedRecords([1, 2]) }), AT);
    viewer.report(report({ demand: closedRecords([2, 3]) }), AT + 100);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3)]);
  }));

test("a report dropped between two used reports of one page makes the second log only the records the first did not",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: closedRecords([1, 2, 3]) }), AT);
    viewer.report(report({ demand: malformed() }), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null, "the stored report is cleared");
    viewer.report(report({ demand: closedRecords([1, 2, 3, 4]) }), AT + 200);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3), closedLine(4)]);
  }));

test("a later report with no request demand does not make the next one log its closed records again",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: closedRecords([1, 2]) }), AT);
    viewer.report(report(), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    viewer.report(report({ demand: closedRecords([1, 2]) }), AT + 200);
    assert.equal(demandLinesOf(lines).length, 2);
  }));

test("the report of a reloaded page, whose clock started anew, logs its closed records though the same ids were logged before (AC 3.2)",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: closedRecords([1, 2]) }), AT);
    viewer.report(report({ epochOffset: 1000, demand: closedRecords([1, 2]) }), AT + 1100);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(1), closedLine(2)]);
  }));

test("a closed record that was open in the report before is logged once, when it closes", () =>
  withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    viewer.report(report({ demand: opened() }), AT);
    viewer.report(report({ demand: demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "completed", receivedBytes: 10, closedAgeMs: 30 })] }) }), AT + 100);
    assert.deepEqual(demandLinesOf(lines),
      [`request demand session-one consumer=one: closed GET ${SEGMENT} #1 outcome=completed bytes=10 closedAgeMs=30`]);
  }));

test("a page that says it has no demand is kept as that statement", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ demand: { available: false, reason: "no-player" } }), AT);
  assert.deepEqual(viewer.netReport.requestDemand, { available: false, reason: "no-player" });
});

test("a later report replaces the demand of the one before, whatever time its capture names (AC 3.2)", () => {
  const viewer = withSeek(new Viewer("one", AT));
  viewer.report(report({ epochOffset: 1000, demand: opened({ attempt: 1 }) }), AT);
  viewer.report(report({ demand: opened({ attempt: 2 }) }), AT + 100);
  assert.equal(viewer.netReport.requestDemand?.open[0].attempt, 2);
  assert.equal(viewer.netReport.requestDemandReceivedAt, AT + 100);
  viewer.report(report({ demand: opened({ attempt: 2 }) }), AT + 200);
  assert.equal(viewer.netReport.requestDemandReceivedAt, AT + 200, "the same facts said again are a report of their own");
});

test("a request is logged once when it first appears and once when it closes, however many reports repeat it",
  () => withLogLines((lines, logger) => {
    const viewer = withSeek(new Viewer("one", AT, { logger }));
    const demandLines = () => lines.filter(line => line.startsWith("request demand "));
    viewer.report(report({ demand: opened({ releasedAgeMs: 1000 }) }), AT);
    viewer.report(report({ demand: opened({ releasedAgeMs: 1500 }) }), AT + 500);
    assert.deepEqual(demandLines(), [
      `request demand session-one consumer=one: opened GET ${SEGMENT} #1 releasedAgeMs=1000`
    ]);
    const closed = demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "cancelled", receivedBytes: 5, closedAgeMs: 10 })] });
    viewer.report(report({ demand: closed }), AT + 1000);
    viewer.report(report({ demand: closed }), AT + 1500);
    assert.deepEqual(demandLines().slice(1), [
      `request demand session-one consumer=one: closed GET ${SEGMENT} #1 outcome=cancelled bytes=5 closedAgeMs=10`
    ]);
    assert.equal(demandLines().length, 2);
  }));

test("a reported path with a line break never reaches the log as a line break", () => withLogLines((lines, logger) => {
  const viewer = withSeek(new Viewer("one", AT, { logger }));
  const hostile = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request("/transcode/sv/segment-00000.mp4\nrequest demand forged: opened x")] });
  viewer.report(report({ demand: hostile }), AT);
  assert.equal(lines.some(line => /[\r\n]/.test(line)), false);
  assert.ok(viewer.netReport.requestDemand === null || lines.some(line => line.startsWith("request demand ")),
    "the report is dropped, or its request is logged escaped");
}));

test("a viewer given no logger writes nothing and does not throw on opened and closed requests",
  () => {
    const viewer = withSeek(new Viewer("one", AT));
    const closed = demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "cancelled", receivedBytes: 5, closedAgeMs: 10 })] });
    assert.doesNotThrow(() => {
      viewer.report(report({ demand: opened() }), AT);
      viewer.report(report({ demand: closed }), AT + 100);
    });
    assert.equal(viewer.netReport.requestDemand.closed.length, 1, "the demand is kept all the same");
  });
