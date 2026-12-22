/**
 * @file The page's report as the start forecast reads it (torrent-tv/meta#539, follow-up `kept-result-page-traffic`):
 * `forecastReportOf(report, outputs)` of `services/viewer/request-demand.js` takes the page's own `other` requests out
 * of the report before the forecast and its kept-result marks see it, and keeps every closed request only when it is
 * the one completed twin an open request is sized from.
 *
 * Pure values: the reports are the plain values of `support/request-demand.js`; nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { CAPTURE, demandReport, request, segmentPath, stream } from "./support/request-demand.js";

const loadDemand = () => import("../../services/viewer/request-demand.js");

const VIDEO = "sv";
/** The forecast's outputs as `ViewerRequests` states them: the picture, and the soundtrack under the picture's session. */
const OUTPUTS = Object.freeze([{ sessionId: VIDEO, audioTrackIndex: null }, { sessionId: VIDEO, audioTrackIndex: 0 }]);
/** A session that is none of the forecast's outputs: its files are `media` with no track of the forecast. */
const FOREIGN = "ffffeeeedddd0000";

const NET_REPORT = `/api/transcode-sessions/${VIDEO}/net-report`;
const PROGRESS = `/api/transcode-sessions/${VIDEO}/progress?generation=1`;
/** The control routes the proxy does not size itself: `release` answers `{ ok: true }`, and the warm route is no session route. */
const RELEASE = `/api/transcode-sessions/${VIDEO}/release`;
const WARM = `/transcode/${VIDEO}/warm`;
const SEEK = `/api/transcode-sessions/${VIDEO}/seek`;
const FRAGMENT_FAR = `/api/transcode-sessions/${VIDEO}/fragment-far`;

/** A closed request, completed unless said otherwise. */
const done = (path, { method = "GET", attempt = 1, receivedBytes = 10, closedAgeMs = 1000, outcome = "completed" } = {}) =>
  request(path, { method, attempt, link: "control", outcome, receivedBytes, closedAgeMs });

/** The argument frozen all the way down, so that any write to it throws. */
function deepFrozen(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFrozen(inner);
  }
  return value;
}

async function cutOf(report, outputs = OUTPUTS) {
  const { forecastReportOf } = await loadDemand();
  return forecastReportOf(deepFrozen(report), outputs);
}

const openPaths = report => report.open.map(item => item.path);
const closedIds = report => report.closed.map(item => item.id);

// ---------------------------------------------------------------------------------------------------------------
// AC-1: which open requests stay
// ---------------------------------------------------------------------------------------------------------------

const KEPT_KINDS = [
  ["media", segmentPath(VIDEO, 0)],
  ["media of the soundtrack", `/transcode/${VIDEO}/a/0/segment-00000.mp4`],
  ["init", `/transcode/${VIDEO}/init.mp4`],
  ["playlist", `/transcode/${VIDEO}/index.m3u8`],
  ["probe", "/api/link-probe?bytes=5"],
  ["control: progress", PROGRESS],
  ["control: seek", `/api/transcode-sessions/${VIDEO}/seek`],
  ["control: net-report", NET_REPORT],
  ["control: release", `/api/transcode-sessions/${VIDEO}/release`],
  ["control: fragment-far", `/api/transcode-sessions/${VIDEO}/fragment-far`],
  ["control: warm", `/transcode/${VIDEO}/warm`]
];

for (const [name, path] of KEPT_KINDS) {
  test(`an open request stays in the forecast's report: ${name}`, async () => {
    const entry = request(path, { method: path.startsWith("/api/transcode-sessions") ? "POST" : "GET" });
    const report = await cutOf(demandReport({ open: [entry] }));
    assert.deepEqual(report.open, [entry]);
  });
}

const CUT_KINDS = [
  ["client-logs", "/api/client-logs", "POST"],
  ["an unknown /api path", "/api/x", "GET"],
  ["an unknown route under a session's control paths", `/api/transcode-sessions/${VIDEO}/unknown-route`, "POST"],
  ["a file of an output that no file grammar names", `/transcode/${VIDEO}/notes.txt`, "GET"],
  ["a link probe path with a further part", "/api/link-probe/extra", "GET"]
];

for (const [name, path, method] of CUT_KINDS) {
  test(`an open request of kind other is not in the forecast's report: ${name}`, async () => {
    const media = request(segmentPath(VIDEO, 0));
    const report = await cutOf(demandReport({ open: [request(path, { method, attempt: 3, link: "control" }), media] }));
    assert.deepEqual(report.open, [media], "the other request is out and the media request stays, in the page's order");
  });
}

test("a report of the field run keeps the film's own requests, the net reports and the probe and loses the log posts, in the page's order", async () => {
    const entries = [
      request("/api/client-logs", { method: "POST", attempt: 1, link: "control" }),
      request(NET_REPORT, { method: "POST", attempt: 1, link: "control" }),
      request(segmentPath(VIDEO, 1)),
      request("/api/client-logs", { method: "POST", attempt: 2, link: "control" }),
      request(NET_REPORT, { method: "POST", attempt: 2, link: "control" }),
      request("/api/link-probe?bytes=5"),
      request("/api/x", { method: "POST", attempt: 1 })];
    const report = await cutOf(demandReport({ open: entries }));
    assert.deepEqual(openPaths(report), [NET_REPORT, segmentPath(VIDEO, 1), NET_REPORT, "/api/link-probe?bytes=5"]);
    assert.deepEqual(report.open, [entries[1], entries[2], entries[4], entries[5]], "each kept entry is the page's own, unchanged");
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-1: which closed requests stay
// ---------------------------------------------------------------------------------------------------------------

test("a closed request that no open request is sized from is not in the forecast's report, of whichever kind and outcome", async () => {
    const closed = [done(segmentPath(VIDEO, 0), { attempt: 1 }), done(`/transcode/${VIDEO}/init.mp4`),
      done(`/transcode/${VIDEO}/index.m3u8`), done("/api/link-probe?bytes=5"), done(NET_REPORT, { method: "POST" }),
      done("/api/client-logs", { method: "POST" }), done(PROGRESS, { outcome: "cancelled" }),
      done(segmentPath(FOREIGN, 4), { outcome: "failed" })];
    const report = await cutOf(demandReport({ open: [request(segmentPath(VIDEO, 2))], closed }));
    assert.deepEqual(report.closed, []);
  });

test("a report with nothing open has no closed request in the forecast's report", async () => {
  const report = await cutOf(demandReport({ closed: [done(NET_REPORT, { method: "POST" }), done(segmentPath(FOREIGN, 1))] }));
  assert.deepEqual(report.closed, []);
  assert.deepEqual(report.open, []);
});

test("an open media request of a session that is no output keeps the completed closed request of its route, and no other", async () => {
    const path = segmentPath(FOREIGN, 7);
    const twin = done(path, { attempt: 1, receivedBytes: 12 });
    const closed = [twin, done(path, { attempt: 2, outcome: "cancelled", closedAgeMs: 10 }),
      done(segmentPath(FOREIGN, 8)), done(segmentPath(VIDEO, 7)), done(path, { method: "POST", attempt: 3 })];
    const report = await cutOf(demandReport({ open: [request(path, { attempt: 4 })], closed }));
    assert.deepEqual(report.closed, [twin], "the completed twin of the route, not a cancelled one, another fragment, an output's or another method's");
    assert.equal(report.open.length, 1);
  });

test("an open media request of a session that is no output, with no completed twin, keeps no closed request", async () => {
    const path = segmentPath(FOREIGN, 7);
    const report = await cutOf(demandReport({ open: [request(path)],
      closed: [done(path, { outcome: "cancelled" }), done(segmentPath(FOREIGN, 6))] }));
    assert.equal(report.open.length, 1);
    assert.deepEqual(report.closed, []);
  });

test("a media request of an output is sized from the proxy's own facts: its closed twin is not in the forecast's report", async () => {
    const path = segmentPath(VIDEO, 3);
    const report = await cutOf(demandReport({ open: [request(path, { attempt: 2 })], closed: [done(path, { attempt: 1 })] }));
    assert.deepEqual(report.closed, []);
  });

test("a control route with three completed twins keeps the newest, and a cancelled request newer than it is not taken", async () => {
    const twins = [done(RELEASE, { method: "POST", attempt: 1, receivedBytes: 5, closedAgeMs: 9000 }),
      done(RELEASE, { method: "POST", attempt: 2, receivedBytes: 10, closedAgeMs: 2000 }),
      done(RELEASE, { method: "POST", attempt: 3, receivedBytes: 7, closedAgeMs: 6000 })];
    const cancelled = done(RELEASE, { method: "POST", attempt: 4, receivedBytes: 3, closedAgeMs: 100, outcome: "cancelled" });
    const report = await cutOf(demandReport({ open: [request(RELEASE, { method: "POST", attempt: 5, link: "control" })],
      closed: [twins[0], twins[1], twins[2], cancelled] }));
    assert.deepEqual(closedIds(report), [twins[1].id]);
  });

test("the twin of a control route is the one of its method and path, a query aside, of kind control", async () => {
    const same = done(`${RELEASE}?x=1`, { method: "POST", attempt: 1, closedAgeMs: 500 });
    const otherMethod = done(RELEASE, { method: "GET", attempt: 2, closedAgeMs: 100 });
    const otherRoute = done(SEEK, { method: "POST", attempt: 3, closedAgeMs: 50 });
    const report = await cutOf(demandReport({ open: [request(RELEASE, { method: "POST", attempt: 9, link: "control" })],
      closed: [same, otherMethod, otherRoute] }));
    assert.deepEqual(closedIds(report), [same.id]);
  });

test("each open control request of a route the proxy does not size and each unsized media request keeps its own route's twin", async () => {
  const release = done(RELEASE, { method: "POST", attempt: 1 });
  const warm = done(WARM, { attempt: 1 });
  const media = done(segmentPath(FOREIGN, 2), { attempt: 1 });
  const report = await cutOf(demandReport({
    open: [request(RELEASE, { method: "POST", attempt: 2, link: "control" }), request(WARM, { attempt: 2, link: "control" }),
      request(segmentPath(FOREIGN, 2), { attempt: 2 })],
    closed: [done("/api/client-logs", { method: "POST" }), release, warm, media] }));
  assert.deepEqual(closedIds(report), [release.id, warm.id, media.id], "in the page's order");
});

test("a closed request of a route the proxy sizes itself is not in the forecast's report, whatever open request of that route stands: seek, net report, fragment-far and progress",
  async () => {
    const routes = [["seek", SEEK, "POST"], ["net-report", NET_REPORT, "POST"], ["fragment-far", FRAGMENT_FAR, "POST"],
      ["progress", PROGRESS, "GET"]];
    for (const [name, path, method] of routes) {
      const open = request(path, { method, attempt: 2, link: "control" });
      const report = await cutOf(demandReport({ open: [open, request(segmentPath(VIDEO, 0))],
        closed: [done(path, { method, attempt: 1, receivedBytes: 900 })] }));
      assert.deepEqual(closedIds(report), [], name);
      assert.deepEqual(report.open, [open, request(segmentPath(VIDEO, 0))], `${name}: the open request stays, as the forecast's job`);
    }
  });

test("all four routes the proxy sizes itself open at once keep no closed request, and a release and a warm request open beside them keep theirs",
  async () => {
    const release = done(RELEASE, { method: "POST", attempt: 1 });
    const warm = done(WARM, { attempt: 1 });
    const report = await cutOf(demandReport({
      open: [request(SEEK, { method: "POST", attempt: 2, link: "control" }),
        request(NET_REPORT, { method: "POST", attempt: 2, link: "control" }),
        request(FRAGMENT_FAR, { method: "POST", attempt: 2, link: "control" }), request(PROGRESS, { attempt: 2, link: "control" }),
        request(RELEASE, { method: "POST", attempt: 2, link: "control" }), request(WARM, { attempt: 2, link: "control" })],
      closed: [done(SEEK, { method: "POST" }), done(NET_REPORT, { method: "POST" }), done(FRAGMENT_FAR, { method: "POST" }),
        done(PROGRESS), release, warm] }));
    assert.deepEqual(closedIds(report), [release.id, warm.id]);
  });

test("the twin the report keeps is the one the forecast's sizing takes: the job's size is the same with and without the cut", async () => {
    const { demandJobsOf } = await loadDemand();
    const control = request(RELEASE, { method: "POST", attempt: 5, link: "control", releasedAgeMs: 1200 });
    const raw = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [control, request(segmentPath(VIDEO, 0))],
      closed: [done(RELEASE, { method: "POST", attempt: 1, receivedBytes: 5, closedAgeMs: 9000 }),
        done(RELEASE, { method: "POST", attempt: 2, receivedBytes: 10, closedAgeMs: 2000 }),
        done(RELEASE, { method: "POST", attempt: 4, receivedBytes: 3, closedAgeMs: 100, outcome: "cancelled" }),
        done("/api/client-logs", { method: "POST", receivedBytes: 99 })] });
    const track = { id: "video", outputIndex: 0, sessionId: VIDEO, initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 },
      playlistBytes: 0, segmentSizesBytes: new Map([[0, 10]]), segments: [{ index: 0, startSeconds: 0, endSeconds: 10 }], clientRanges: [] };
    const jobsOf = report => demandJobsOf({ report, capture: { ...CAPTURE, generation: 0 }, tracks: [track], positionSeconds: 0,
      generation: 0, now: 0, receivedAtAgeMs: 0 });
    const sizeOf = demand => demand.jobs.find(item => item.id === control.id).sizeBits;
    const cut = jobsOf(await cutOf(raw));
    assert.equal(cut.unavailable, null);
    assert.equal(sizeOf(cut), 80, "the newest completed request's 10 bytes");
    assert.equal(sizeOf(cut), sizeOf(jobsOf(raw)));
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-6: a request whose kind cannot be told stays
// ---------------------------------------------------------------------------------------------------------------

test("an open request whose kind cannot be told stays in the forecast's report, with its place in the list", async () => {
  // `demandOfPath` tells no kind of a path that is not absolute; the page's intake refuses one, so this is a hand-built report.
  const blind = { id: "GET no-slash #1", path: "no-slash", method: "GET", link: null, attempt: 1, releasedAgeMs: 10, receivedBytes: 0 };
  const media = request(segmentPath(VIDEO, 0));
  const log = request("/api/client-logs", { method: "POST", link: "control" });
  const report = await cutOf(demandReport({ open: [log, blind, media] }));
  assert.deepEqual(report.open, [blind, media]);
});

test("the forecast answers a request whose kind cannot be told as request-demand-invalid, other-in-report, naming its id", async () => {
    const { demandJobsOf } = await loadDemand();
    const blind = { id: "GET no-slash #1", path: "no-slash", method: "GET", link: null, attempt: 1, releasedAgeMs: 10, receivedBytes: 0 };
    const report = await cutOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [blind, request(segmentPath(VIDEO, 0))] }));
    assert.equal(report.open.length, 2, "it stays in the input");
    const demand = demandJobsOf({ report, capture: CAPTURE, tracks: [], positionSeconds: 0, generation: 0, now: 0, receivedAtAgeMs: 0 });
    assert.equal(demand.unavailable.reason, "request-demand-invalid");
    assert.equal(demand.unavailable.detail, "other-in-report");
    assert.equal(demand.unavailable.id, blind.id);
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-1: what does not change
// ---------------------------------------------------------------------------------------------------------------

test("a report that is not available is returned as it is", async () => {
  for (const unavailable of [{ available: false, reason: "no-player" }, { available: false, reason: "http-transport" },
    { available: false, reason: "no-report" }]) {
    assert.deepEqual(await cutOf(unavailable), unavailable);
  }
});

test("the epoch, the forward limit, the streams, the cut and the snapshot time are the page's own", async () => {
  const raw = demandReport({ epoch: "page-two", snapshotAt: 1_234_567.5, forwardLimitSeconds: 25,
    streams: { video: stream("FRAG_LOADING", 4, 700), audio: stream("IDLE", null, null) },
    open: [request("/api/client-logs", { method: "POST" }), request(segmentPath(VIDEO, 4))],
    closed: [done(NET_REPORT, { method: "POST" })], cut: { open: 0, closed: 26 } });
  const report = await cutOf(raw);
  for (const name of ["available", "epoch", "snapshotAt", "forwardLimitSeconds", "streams", "cut"]) {
    assert.deepEqual(report[name], raw[name], name);
  }
  assert.deepEqual(Object.keys(report).sort(), Object.keys(raw).sort(), "no field is added or lost");
});

test("the report the page stored is not changed: it is deep-equal and frozen before and after, and the answer is a new report", async () => {
    const raw = demandReport({ open: [request("/api/client-logs", { method: "POST", link: "control" }), request(segmentPath(VIDEO, 0)),
      request(NET_REPORT, { method: "POST", attempt: 2, link: "control" })],
    closed: [done("/api/client-logs", { method: "POST" }), done(NET_REPORT, { method: "POST" })] });
    const before = structuredClone(raw);
    deepFrozen(raw);
    const { forecastReportOf } = await loadDemand();
    const report = forecastReportOf(raw, OUTPUTS);
    assert.deepEqual(raw, before);
    assert.equal(Object.isFrozen(raw) && Object.isFrozen(raw.open) && Object.isFrozen(raw.closed), true);
    assert.notEqual(report, raw);
    assert.notEqual(report.open, raw.open);
    assert.equal(raw.open.length, 3);
    assert.equal(raw.closed.length, 2);
    assert.equal(report.open.length, 2);
  });

// ---------------------------------------------------------------------------------------------------------------
// AC-9: validation
// ---------------------------------------------------------------------------------------------------------------

test("the shape of every raw entry is validated at the intake, the page's other requests included, and the stored report keeps them", async () => {
    const { requestDemandSnapshot, forecastReportOf } = await loadDemand();
    const log = request("/api/client-logs", { method: "POST", link: "control" });
    const stored = requestDemandSnapshot(demandReport({ open: [log, request(segmentPath(VIDEO, 0))],
      closed: [done("/api/client-logs", { method: "POST" })] }));
    assert.equal(stored.open.length, 2, "the stored report keeps the other request");
    assert.equal(stored.closed.length, 1);
    assert.equal(forecastReportOf(stored, OUTPUTS).open.length, 1);
    assert.equal(stored.open.length, 2, "and keeps it after the forecast has read it");
    for (const bad of [{ ...log, id: "POST /api/client-logs #9" }, { ...log, receivedBytes: -1 }, { ...log, method: "post" }]) {
      assert.equal(requestDemandSnapshot(demandReport({ open: [bad, request(segmentPath(VIDEO, 0))] })), null,
        `a malformed other request is refused: ${JSON.stringify(bad)}`);
    }
    assert.equal(requestDemandSnapshot(demandReport({ closed: [{ ...done("/api/client-logs", { method: "POST" }), outcome: "lost" }] })), null,
      "so is a malformed closed request nothing is sized from");
  });

/** The demand of a report as the forecast reads it, for the rules that read across entries. */
async function demandAfterCut(report) {
  const { demandJobsOf } = await loadDemand();
  const track = { id: "video", outputIndex: 0, sessionId: VIDEO, initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 },
    playlistBytes: 0, segmentSizesBytes: new Map([[0, 10]]), segments: [{ index: 0, startSeconds: 0, endSeconds: 10 }], clientRanges: [] };
  return demandJobsOf({ report: await cutOf(report), capture: { ...CAPTURE, generation: 0 }, tracks: [track], positionSeconds: 0,
    generation: 0, now: 0, receivedAtAgeMs: 0 });
}

const FRAGMENT = { streams: { video: stream("FRAG_LOADING", 0, 1000) } };

test("a repeated id between an other request and a closed request, or inside the other requests, is not an invalid demand and gives the demand without it", async () => {
    const log = request("/api/client-logs", { method: "POST", attempt: 1, link: "control" });
    const media = request(segmentPath(VIDEO, 0));
    const clean = await demandAfterCut(demandReport({ ...FRAGMENT, open: [media] }));
    assert.equal(clean.unavailable, null);
    for (const [name, report] of [
      ["an open other request and a closed request of one id", demandReport({ ...FRAGMENT, open: [log, media],
        closed: [done("/api/client-logs", { method: "POST", attempt: 1 })] })],
      ["two open other requests of one id", demandReport({ ...FRAGMENT, open: [log, { ...log }, media] })],
      ["two closed requests of one id that nothing is sized from", demandReport({ ...FRAGMENT, open: [media],
        closed: [done(segmentPath(VIDEO, 1)), done(segmentPath(VIDEO, 1))] })]]) {
      const demand = await demandAfterCut(report);
      assert.equal(demand.unavailable, null, name);
      assert.deepEqual(demand.jobs, clean.jobs, name);
      const { open, closed } = demand.summary.report;
      assert.deepEqual({ open, closed }, { open: 1, closed: 0 }, name);
    }
  });

test("a repeated id between entries the forecast reads is still an invalid demand", async () => {
  const media = request(segmentPath(VIDEO, 0));
  const probe = request("/api/link-probe?bytes=5", { attempt: 1 });
  const demand = await demandAfterCut(demandReport({ ...FRAGMENT, open: [media, probe, { ...probe }] }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
  assert.equal(demand.unavailable.detail, "duplicate-id");
  assert.equal(demand.unavailable.id, probe.id);
});

test("the page's cut of its open list, and another epoch, still make the demand invalid", async () => {
  const log = request("/api/client-logs", { method: "POST", link: "control" });
  const open = [log, request(segmentPath(VIDEO, 0))];
  const cases = [["open-cut", { ...FRAGMENT, open, cut: { open: 1, closed: 0 } }],
    ["capture-epoch-mismatch", { ...FRAGMENT, open, epoch: "another-epoch" }]];
  for (const [detail, facts] of cases) {
    const demand = await demandAfterCut(demandReport(facts));
    assert.equal(demand.unavailable?.reason, "request-demand-invalid", detail);
    assert.equal(demand.unavailable.detail, detail);
  }
});

test("a cut of the closed list alone is no invalidity and is stated as the page stated it", async () => {
  const demand = await demandAfterCut(demandReport({ ...FRAGMENT, open: [request(segmentPath(VIDEO, 0))],
    closed: [done(segmentPath(VIDEO, 1))], cut: { open: 0, closed: 26 } }));
  assert.equal(demand.unavailable, null);
  assert.deepEqual(demand.summary.report, { open: 1, closed: 0, cut: { open: 0, closed: 26 } });
});

test("a page's identity field is no invalidity: an old page's cut with identity true or false is read and states only what it cut",
  async () => {
    for (const identity of [true, false]) {
      const demand = await demandAfterCut(demandReport({ ...FRAGMENT, open: [request(segmentPath(VIDEO, 0))],
        cut: { open: 0, closed: 0, identity } }));
      assert.equal(demand.unavailable, null, String(identity));
      assert.deepEqual(demand.summary.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } }, String(identity));
    }
  });

test("a repeated id still makes the demand invalid beside a cut that states no identity", async () => {
  const media = request(segmentPath(VIDEO, 0));
  const probe = request("/api/link-probe?bytes=5", { attempt: 1 });
  const demand = await demandAfterCut(demandReport({ ...FRAGMENT, open: [media, probe, { ...probe }], cut: { open: 0, closed: 0 } }));
  assert.equal(demand.unavailable?.reason, "request-demand-invalid");
  assert.equal(demand.unavailable.detail, "duplicate-id");
});
