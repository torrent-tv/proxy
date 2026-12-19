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

function report({ revision = 1, generation = 0, demand, epoch = "page-one" } = {}) {
  const startedAt = performance.timeOrigin + 20;
  return {
    appendSessionId: "session-one",
    captureClockEpoch: performance.timeOrigin,
    captureEpoch: epoch,
    captureEpochStartedAtBrowser: performance.timeOrigin + 10,
    captureRevision: revision,
    captureStartedAtBrowser: startedAt,
    captureCompletedAtBrowser: startedAt + 10,
    generation,
    appendEpoch: epoch,
    appendEpochStartedAt: AT,
    appendSnapshotAt: AT + 100,
    bufferedRanges: { video: [{ start: 0, end: 12 }] },
    bufferedAheadSec: 12,
    ...(demand === undefined ? {} : { requestDemand: demand })
  };
}

const opened = (overrides = {}) => demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
  open: [request(SEGMENT, overrides)] });

/** Runs `body` with the lines the viewer writes through its `log` function collected. */
function withLogLines(body) {
  const lines = [];
  body(lines, message => lines.push(String(message)));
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
  withLogLines((lines, log) => {
    const viewer = new Viewer("one", AT, { log });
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
  { todo: "AC-2" }, () => withLogLines((lines, log) => {
    const viewer = new Viewer("one", AT, { log });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    viewer.report(report({ revision: 2, demand: malformed() }), AT + 100);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=invalid"]);
    viewer.report(report({ revision: 3, demand: malformed() }), AT + 200);
    assert.equal(droppedLines(lines).length, 1);
  }));

test("a report whose epoch differs from the capture's is logged as dropped with that reason, once, and a change of reason is a new line",
  { todo: "AC-2" }, () => withLogLines((lines, log) => {
    const viewer = new Viewer("one", AT, { log });
    viewer.report(report({ revision: 1, demand: opened() }), AT);
    const foreign = demandReport({ epoch: "another-page", streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(SEGMENT)] });
    viewer.report(report({ revision: 2, demand: foreign }), AT + 100);
    viewer.report(report({ revision: 3, demand: foreign }), AT + 200);
    assert.deepEqual(droppedLines(lines), ["request demand session-one consumer=one: dropped reason=epoch-mismatch"]);
    viewer.report(report({ revision: 4, demand: malformed() }), AT + 300);
    assert.deepEqual(droppedLines(lines).slice(1), ["request demand session-one consumer=one: dropped reason=invalid"]);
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
  () => withLogLines((lines, log) => {
    const viewer = new Viewer("one", AT, { log });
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
      `request demand session-one consumer=one: closed GET ${SEGMENT} #1 outcome=cancelled bytes=5`
    ]);
    assert.equal(demandLines().length, 2);
  }));

test("a reported path with a line break never reaches the log as a line break", () => withLogLines((lines, log) => {
  const viewer = new Viewer("one", AT, { log });
  const hostile = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request("/transcode/sv/segment-00000.mp4\nrequest demand forged: opened x")] });
  viewer.report(report({ demand: hostile }), AT);
  assert.equal(lines.some(line => /[\r\n]/.test(line)), false);
  assert.ok(viewer.netReport.requestDemand === null || lines.some(line => line.startsWith("request demand ")),
    "the report is dropped, or its request is logged escaped");
}));

test("a viewer given no log function writes nothing and does not throw on opened and closed requests",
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
