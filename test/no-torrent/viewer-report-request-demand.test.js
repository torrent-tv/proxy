/**
 * @file How a viewer keeps the page's request demand (torrent-tv/meta#259):
 * the same capture rule as the buffered ranges (kept from a valid newer
 * capture, preserved on a stale one, cleared otherwise), a malformed report is
 * dropped, and each request's first appearance and outcome is logged once.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { Viewer } from "../../services/viewer/Viewer.js";
import { demandReport, request, segmentPath, stream } from "./support/request-demand.js";

const AT = 1_000_000;
const SEGMENT = segmentPath("sv", 0);

/** A page that reloads starts a later epoch: `epochOffset` is how much later, in ms. */
function report({ revision = 1, generation = 0, demand, epoch = "page-one", epochOffset = 0 } = {}) {
  const startedAt = performance.timeOrigin + 20 + epochOffset;
  return {
    appendSessionId: "session-one",
    captureClockEpoch: performance.timeOrigin,
    captureEpoch: epoch,
    captureEpochStartedAtBrowser: performance.timeOrigin + 10 + epochOffset,
    captureRevision: revision,
    captureStartedAtBrowser: startedAt,
    captureCompletedAtBrowser: startedAt + 10,
    generation,
    appendEpoch: epoch,
    appendEpochStartedAt: AT + epochOffset,
    appendSnapshotAt: AT + 100 + epochOffset,
    bufferedRanges: { video: [{ start: 0, end: 12 }] },
    bufferedAheadSec: 12,
    ...(demand === undefined ? {} : { requestDemand: demand })
  };
}

const opened = (overrides = {}) => demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
  open: [request(SEGMENT, overrides)] });

/** Runs `body` with the lines recorded by the viewer’s logger. */
function withLogLines(body) {
  const lines = [];
  body(lines, { info: message => lines.push(String(message)), warn() {}, error() {} });
}

test("a valid newer capture stores the page's request demand and when it arrived", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ demand: opened() }), AT + 5);
  assert.equal(viewer.netReport.requestDemand.available, true);
  assert.equal(viewer.netReport.requestDemand.open[0].id, `GET ${SEGMENT} #1`);
  assert.equal(viewer.netReport.requestDemandReceivedAt, AT + 5);
});

test("a newer valid capture without request demand clears the earlier one", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report({ revision: 2 }), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
  assert.equal(viewer.netReport.requestDemandReceivedAt ?? null, null);
});

test("a malformed request demand is dropped and does not keep the earlier one", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report({ revision: 2, demand: { ...opened(), open: "none" } }), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
});

test("a newer report with an invalid capture clears the request demand and logs nothing", () =>
  withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ demand: opened() }), AT);
    assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
    const before = lines.length;
    const { captureStartedAtBrowser, captureCompletedAtBrowser, ...invalid } = report({ revision: 2,
      demand: opened({ attempt: 2 }) });
    assert.equal(captureStartedAtBrowser > 0 && captureCompletedAtBrowser > 0, true);
    viewer.report(invalid, AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    assert.equal(viewer.netReport.requestDemandReceivedAt ?? null, null);
    assert.equal(lines.length, before, "a demand outside a valid capture is not logged");
  }));

const malformed = () => ({ ...opened(), open: "none" });
const droppedLines = lines => lines.filter(line => line.includes(": dropped reason="));

test("a malformed report after a valid one is logged once as dropped, and the next malformed one adds nothing",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    viewer.report(report({ revision: 2, demand: malformed() }), AT + 100);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=invalid"]);
    viewer.report(report({ revision: 3, demand: malformed() }), AT + 200);
    assert.equal(droppedLines(lines).length, 1);
  }));

test("a report whose epoch differs from the capture's is logged as dropped with that reason, once, and a change of reason is a new line",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    const foreign = demandReport({ epoch: "another-page", streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(SEGMENT)] });
    viewer.report(report({ revision: 2, demand: foreign }), AT + 100);
    viewer.report(report({ revision: 3, demand: foreign }), AT + 200);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=epoch-mismatch"]);
    viewer.report(report({ revision: 4, demand: malformed() }), AT + 300);
    assert.deepEqual(droppedLines(lines).slice(1), ["request demand session-one consumer=one: dropped reason=invalid"]);
  }));

test("a report whose lists the page cut is kept with what it cut, whichever list it cut", () => {
  const viewer = new Viewer("one", AT);
  for (const [revision, cut] of [[1, { open: 0, closed: 26 }], [2, { open: 1, closed: 0 }], [3, { open: 0, closed: 0 }]]) {
    viewer.report(report({ revision, demand: { ...opened(), cut } }), AT + revision * 100);
    assert.deepEqual(viewer.netReport.requestDemand?.cut, cut, JSON.stringify(cut));
  }
});

test("a report of an old page that states an identity beside its counts is kept with the counts only", () => {
  const viewer = new Viewer("one", AT);
  for (const [revision, identity] of [[1, false], [2, true]]) {
    viewer.report(report({ revision, demand: { ...opened(), cut: { open: 0, closed: 3, identity } } }), AT + revision * 100);
    assert.deepEqual(viewer.netReport.requestDemand?.cut, { open: 0, closed: 3 }, String(identity));
  }
});

test("a report that carries the earlier flag and no cut is dropped and logged as dropped once", () =>
  withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    const { cut: _cut, ...earlier } = opened();
    viewer.report(report({ revision: 2, demand: { ...earlier, truncated: false } }), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=invalid"]);
    viewer.report(report({ revision: 3, demand: { ...earlier, truncated: false } }), AT + 200);
    assert.equal(droppedLines(lines).length, 1);
  }));

test("a report whose cut is not a count and a flag is dropped and does not keep the earlier one", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ revision: 1, demand: opened() }), AT);
  assert.equal(viewer.netReport.requestDemand?.available, true, "stored first");
  viewer.report(report({ revision: 2, demand: { ...opened(), cut: { open: -1, closed: 0 } } }), AT + 100);
  assert.equal(viewer.netReport.requestDemand ?? null, null);
});

/** A report of closed requests only: `count` of them, the path's index and the attempt telling them apart. */
const closedRecords = (ids, over = {}) => demandReport({ streams: { video: stream("IDLE") }, ...over,
  closed: ids.map(attempt => request(SEGMENT, { attempt, outcome: attempt % 2 ? "cancelled" : "completed",
    receivedBytes: attempt, closedAgeMs: attempt * 10 })) });
const demandLinesOf = lines => lines.filter(line => line.startsWith("request demand ") && line.includes(": closed "));
const closedLine = attempt =>
  `request demand session-one consumer=one: closed GET ${SEGMENT} #${attempt} outcome=${attempt % 2 ? "cancelled" : "completed"} bytes=${attempt} closedAgeMs=${attempt * 10}`;

test("the first used report of an epoch logs each of its closed records once, with its outcome, bytes and age; a report that repeats them logs none",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: closedRecords([1, 2, 3]) }), AT);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3)]);
    viewer.report(report({ revision: 2, demand: closedRecords([1, 2, 3]) }), AT + 100);
    assert.equal(demandLinesOf(lines).length, 3, "the same records are not logged again");
  }));

test("a first report with a full closed list logs every one of its 64 records", () => withLogLines((lines, logger) => {
  const viewer = new Viewer("one", AT, { logger });
  viewer.report(report({ demand: closedRecords(Array.from({ length: 64 }, (_, index) => index + 1)) }), AT);
  assert.equal(demandLinesOf(lines).length, 64);
}));

test("a later report logs only the closed records new to what was logged, each with its age", () =>
  withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: closedRecords([1, 2]) }), AT);
    viewer.report(report({ revision: 2, demand: closedRecords([2, 3]) }), AT + 100);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3)]);
  }));

test("a report dropped between two used reports of one epoch makes the second log only the records the first did not",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: closedRecords([1, 2, 3]) }), AT);
    viewer.report(report({ revision: 2, demand: malformed() }), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null, "the stored report is cleared");
    viewer.report(report({ revision: 3, demand: closedRecords([1, 2, 3, 4]) }), AT + 200);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(3), closedLine(4)]);
  }));

test("a newer report with no request demand does not make the next one log its closed records again",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: closedRecords([1, 2]) }), AT);
    viewer.report(report({ revision: 2 }), AT + 100);
    assert.equal(viewer.netReport.requestDemand ?? null, null);
    viewer.report(report({ revision: 3, demand: closedRecords([1, 2]) }), AT + 200);
    assert.equal(demandLinesOf(lines).length, 2);
  }));

test("a report of a new epoch logs its closed records as a first report's, though the same ids were logged before",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: closedRecords([1, 2]) }), AT);
    viewer.report(report({ revision: 1, epoch: "page-two", epochOffset: 1000,
      demand: closedRecords([1, 2], { epoch: "page-two" }) }), AT + 1100);
    assert.deepEqual(demandLinesOf(lines), [closedLine(1), closedLine(2), closedLine(1), closedLine(2)]);
  }));

test("a closed record that was open in the report before is logged once, when it closes", () =>
  withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    viewer.report(report({ revision: 2, demand: demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "completed", receivedBytes: 10, closedAgeMs: 30 })] }) }), AT + 100);
    assert.deepEqual(demandLinesOf(lines),
      [`request demand session-one consumer=one: closed GET ${SEGMENT} #1 outcome=completed bytes=10 closedAgeMs=30`]);
  }));

test("a page that says it has no demand is kept as that statement", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ demand: { available: false, reason: "no-player" } }), AT);
  assert.deepEqual(viewer.netReport.requestDemand, { available: false, reason: "no-player" });
});

test("a reordered or duplicate capture cannot replace the stored request demand", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ revision: 2, demand: opened({ attempt: 1 }) }), AT);
  const kept = viewer.netReport.requestDemand;
  assert.equal(kept?.open[0].attempt, 1, "stored first");
  viewer.report(report({ revision: 1, demand: opened({ attempt: 2 }) }), AT + 100);
  assert.deepEqual(viewer.netReport.requestDemand, kept, "an older revision");
  viewer.report(report({ revision: 2, demand: opened({ attempt: 3 }) }), AT + 200);
  assert.deepEqual(viewer.netReport.requestDemand, kept, "the same revision");
  assert.equal(viewer.netReport.requestDemandReceivedAt, AT, "and so is when it arrived");
});

test("a late report of an earlier viewing cannot replace the current viewing's request demand", () => {
  const viewer = new Viewer("one", AT);
  viewer.report(report({ revision: 1, generation: 0, demand: opened({ attempt: 1 }) }), AT);
  viewer.assignments.statedGeneration(1, AT + 100);
  viewer.report(report({ revision: 2, generation: 1, demand: opened({ attempt: 2 }) }), AT + 100);
  const current = viewer.netReport.requestDemand;
  assert.equal(current?.open[0].attempt, 2, "the current viewing's demand is stored");
  viewer.report(report({ revision: 3, generation: 0, demand: opened({ attempt: 3 }) }), AT + 200);
  assert.deepEqual(viewer.netReport.requestDemand, current);
});

test("a request is logged once when it first appears and once when it closes, however many reports repeat it",
  () => withLogLines((lines, logger) => {
    const viewer = new Viewer("one", AT, { logger });
    const demandLines = () => lines.filter(line => line.startsWith("request demand "));
    viewer.report(report({ revision: 1, demand: opened({ releasedAgeMs: 1000 }) }), AT);
    viewer.report(report({ revision: 2, demand: opened({ releasedAgeMs: 1500 }) }), AT + 500);
    assert.deepEqual(demandLines(), [
      `request demand session-one consumer=one: opened GET ${SEGMENT} #1 releasedAgeMs=1000`
    ]);
    const closed = demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "cancelled", receivedBytes: 5, closedAgeMs: 10 })] });
    viewer.report(report({ revision: 3, demand: closed }), AT + 1000);
    viewer.report(report({ revision: 4, demand: closed }), AT + 1500);
    assert.deepEqual(demandLines().slice(1), [
      `request demand session-one consumer=one: closed GET ${SEGMENT} #1 outcome=cancelled bytes=5 closedAgeMs=10`
    ]);
    assert.equal(demandLines().length, 2);
  }));

test("a reported path with a line break never reaches the log as a line break", () => withLogLines((lines, logger) => {
  const viewer = new Viewer("one", AT, { logger });
  const hostile = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request("/transcode/sv/segment-00000.mp4\nrequest demand forged: opened x")] });
  viewer.report(report({ demand: hostile }), AT);
  assert.equal(lines.some(line => /[\r\n]/.test(line)), false);
  assert.ok(viewer.netReport.requestDemand === null || lines.some(line => line.startsWith("request demand ")),
    "the report is dropped, or its request is logged escaped");
}));

test("a viewer given no logger writes nothing and does not throw on opened and closed requests",
  () => {
    const viewer = new Viewer("one", AT);
    const closed = demandReport({ streams: { video: stream("IDLE") },
      closed: [request(SEGMENT, { outcome: "cancelled", receivedBytes: 5, closedAgeMs: 10 })] });
    assert.doesNotThrow(() => {
      viewer.report(report({ revision: 1, demand: opened() }), AT);
      viewer.report(report({ revision: 2, demand: closed }), AT + 100);
    });
    assert.equal(viewer.netReport.requestDemand.closed.length, 1, "the demand is kept all the same");
  });
