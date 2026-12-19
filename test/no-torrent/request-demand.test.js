/**
 * @file What the browser's reported requests make of the link's work
 * (torrent-tv/meta#259): one demand per fragment whatever the repeats and
 * cancels, release classes, init and playlist dependencies, competing probe
 * and control traffic, and the reasons a demand is unavailable.
 *
 * Fragments are 10 s of media and 10 bytes (80 bits); the page's reports are
 * plain values. Times are seconds from the snapshot, an age of N ms is a
 * release at -N/1000 s.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { CAPTURE, demandReport, initPath, playlistPath, request, segmentPath, stream }
  from "./support/request-demand.js";

/** Loaded when a test runs, so that each test, not the file, reports a module that is not there. */
const loadDemand = () => import("../../services/viewer/request-demand.js");

const VIDEO = "sv";
const AUDIO = "sa";

function trackOf(id, sessionId, over = {}) {
  return {
    id, outputIndex: id === "video" ? 0 : 1, sessionId,
    initFacts: { alternative: "retained", bytes: 100, readyAtSeconds: 0 },
    playlistBytes: 0,
    segmentSizesBytes: new Map([[0, 10], [1, 10], [2, 10], [3, 10]]),
    segments: [0, 1, 2, 3].map(index => ({ index, startSeconds: index * 10, endSeconds: index * 10 + 10 })),
    clientRanges: [],
    ...over
  };
}

async function demandOf(report, { tracks = [trackOf("video", VIDEO)], generation = 0, positionSeconds = 0 } = {}) {
  const { demandJobsOf } = await loadDemand();
  return demandJobsOf({ report, capture: { ...CAPTURE, generation }, tracks, positionSeconds, generation,
    now: 0, receivedAtAgeMs: 0 });
}

const mediaJobs = (demand, stream = "video") => demand.jobs.filter(item => item.kind === "media" && item.stream === stream);

test("a repeat after a cancel is one job of the open attempt's size, not the sum of attempts", async () => {
  const demand = await demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0), { attempt: 2, releasedAgeMs: 1000 })],
    closed: [request(segmentPath(VIDEO, 0), { attempt: 1, outcome: "cancelled", receivedBytes: 5, closedAgeMs: 1200 })]
  }));
  assert.equal(demand.unavailable, null);
  const jobs = mediaJobs(demand);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].sizeBits, 80, "the closed attempt's 5 bytes do not shorten the next attempt");
  assert.deepEqual(jobs[0].release, { kind: "released", at: -1 });
});

test("an open request with 5 bytes received leaves a job of 40 bits", async () => {
  const demand = await demandOf(demandReport({
    streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0), { receivedBytes: 5 })]
  }));
  assert.equal(mediaJobs(demand)[0].sizeBits, 40);
});

test("an open request that has received the whole fragment leaves a job of 0 bits and is consistent",
  async () => {
    const demand = await demandOf(demandReport({
      streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath(VIDEO, 0), { receivedBytes: 10 })]
    }));
    assert.equal(demand.unavailable, null);
    assert.equal(mediaJobs(demand)[0].sizeBits, 0);
  });

test("a cancelled request with no replacement below the forward limit is released now with its full size",
  async () => {
    const demand = await demandOf(demandReport({
      streams: { video: stream("IDLE") },
      closed: [request(segmentPath(VIDEO, 0), { outcome: "cancelled", receivedBytes: 5 })]
    }));
    assert.equal(demand.unavailable, null);
    const [item] = mediaJobs(demand);
    assert.equal(item.sizeBits, 80);
    assert.equal(item.release.kind, "now");
  });

test("an idle stream at the forward limit places no job and names playback-gated future demand from its media second",
  async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("IDLE") } }),
      { tracks: [trackOf("video", VIDEO, { clientRanges: [{ start: 0, end: 30 }] })] });
    assert.equal(demand.unavailable, null);
    assert.deepEqual(mediaJobs(demand), []);
    assert.deepEqual(demand.summary.futureDemand, [{ kind: "playback-gated-release", track: "video", fromSeconds: 30 }]);
  });

test("two open entries with one id make the capture invalid", async () => {
  const entry = request(segmentPath(VIDEO, 0));
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [entry, { ...entry, method: "POST", path: segmentPath(VIDEO, 1) }] }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
});

test("an id that is both open and closed makes the capture invalid", async () => {
  const entry = request(segmentPath(VIDEO, 0));
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) }, open: [entry],
    closed: [{ ...entry, outcome: "cancelled", closedAgeMs: 10 }] }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
});

test("two open requests of one method and path make the capture invalid", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0), { attempt: 1 }), request(segmentPath(VIDEO, 0), { attempt: 2 })] }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
});

test("a capture the page cut at its entry cap is invalid for scheduling", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0))], truncated: true }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
});

test("an open request that has received more bytes than the fragment is inconsistent", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0), { receivedBytes: 11 })] }));
  assert.equal(demand.unavailable.reason, "request-demand-inconsistent");
});

test("an open request of an earlier viewing is competing demand and never the required fragment", async () => {
  const old = request(segmentPath(VIDEO, 0, "?generation=1"), { releasedAgeMs: 1000 });
  const demand = await demandOf(demandReport({ streams: { video: stream("IDLE") }, open: [old] }), { generation: 2 });
  assert.equal(demand.unavailable, null);
  const competing = demand.jobs.find(item => item.id === old.id);
  assert.equal(competing.competing, true);
  assert.equal(competing.sizeBits, 80, "its bytes still travel");
  assert.deepEqual(competing.release, { kind: "released", at: -1 });
  const required = mediaJobs(demand).filter(item => item.competing !== true);
  assert.equal(required.length, 1);
  assert.equal(required[0].release.kind, "now", "the current viewing asks for its own fragment");
});

test("a retained init schedules no transfer and is named with its alternative", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0))] }));
  assert.equal(demand.jobs.some(item => item.kind === "init"), false);
  assert.deepEqual(demand.summary.init, [{ track: "video", alternative: "retained", bytes: 100, readyAtSeconds: 0 }]);
});

test("an init written at the run's opening is a job of 80 bits readable at 5 s, before and under its fragment",
  async () => {
    const init = request(initPath(VIDEO), { releasedAgeMs: 2000 });
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [init, request(segmentPath(VIDEO, 0))] }),
    { tracks: [trackOf("video", VIDEO, { initFacts: { alternative: "run-open", bytes: 10, readyAtSeconds: 5 } })] });
    assert.equal(demand.unavailable, null);
    const initJob = demand.jobs.find(item => item.kind === "init");
    const [fragment] = mediaJobs(demand);
    assert.equal(initJob.sizeBits, 80);
    assert.equal(initJob.readyAt, 5);
    assert.deepEqual(initJob.release, { kind: "released", at: -2 }, "its own request's release, not its fragment's");
    assert.equal(initJob.stream, null, "the init is outside its stream's media chain");
    assert.ok(initJob.order < fragment.order, "the init ties before its fragment on the link");
    assert.deepEqual(fragment.completeAfter, [initJob.id], "the fragment is complete when the init is");
    assert.equal(fragment.after === undefined || !fragment.after.includes(initJob.id), true,
      "the init is not a link predecessor of the fragment");
  });

test("an init without an open request takes the release class of its fragment", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("IDLE") } }),
    { tracks: [trackOf("video", VIDEO, { initFacts: { alternative: "first-piece", bytes: 10, readyAtSeconds: 8 } })] });
  assert.equal(demand.jobs.find(item => item.kind === "init").release.kind, "now");
});

test("an init of unknown size is unavailable and names the run-open alternative and when it is readable",
  async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("IDLE") } }),
      { tracks: [trackOf("video", VIDEO, { initFacts: { alternative: "run-open", bytes: null, readyAtSeconds: 5 } })] });
    assert.equal(demand.unavailable.reason, "init-size-unavailable");
    assert.equal(demand.unavailable.alternative, "run-open");
    assert.equal(demand.unavailable.readyAtSeconds, 5);
  });

test("an init of unknown size names the first-piece alternative when the output cuts at given times",
  async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("IDLE") } }),
      { tracks: [trackOf("video", VIDEO, { initFacts: { alternative: "first-piece", bytes: null, readyAtSeconds: 8 } })] });
    assert.equal(demand.unavailable.reason, "init-size-unavailable");
    assert.equal(demand.unavailable.alternative, "first-piece");
    assert.equal(demand.unavailable.readyAtSeconds, 8);
  });

test("a stream waiting for its level depends on the open playlist request: 80 bits, released 0.5 s ago",
  async () => {
    const playlist = request(playlistPath(VIDEO), { releasedAgeMs: 500 });
    const demand = await demandOf(demandReport({ streams: { video: stream("WAITING_LEVEL") }, open: [playlist] }),
      { tracks: [trackOf("video", VIDEO, { playlistBytes: 10 })] });
    assert.equal(demand.unavailable, null);
    const playlistJob = demand.jobs.find(item => item.kind === "playlist");
    const [fragment] = mediaJobs(demand);
    assert.equal(playlistJob.sizeBits, 80);
    assert.deepEqual(playlistJob.release, { kind: "released", at: -0.5 });
    assert.deepEqual(fragment.release, { kind: "dependency", after: playlistJob.id });
    assert.deepEqual(fragment.after, [playlistJob.id]);
  });

test("a stream waiting for a playlist nobody asked for is unavailable", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("WAITING_LEVEL") } }));
  assert.equal(demand.unavailable.reason, "playlist-release-unavailable");
});

test("a link probe in flight is a competing job of the size its path states", { todo: "AC-3" }, async () => {
  const probe = request("/api/link-probe?bytes=5", { releasedAgeMs: 1500, link: "media" });
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [probe, request(segmentPath(VIDEO, 0))] }));
  const job = demand.jobs.find(item => item.id === probe.id);
  assert.equal(job.kind, "probe");
  assert.equal(job.competing, true);
  assert.equal(job.sizeBits, 40, "5 bytes, as the path states");
  assert.deepEqual(job.release, { kind: "released", at: -1.5 });
  assert.equal(job.stream, null);
  assert.deepEqual(demand.summary.unmodeled, [{ kind: "control-future", reason: "release-by-timer-not-reported" }],
    "the future control is named whether or not a competing request is open");
});

test("a completed control answer without a body is a size of 0 bytes, not an unknown size", { todo: "AC-3" }, async () => {
  const path = `/api/transcode-sessions/${VIDEO}/net-report`;
  const control = request(path, { method: "POST", attempt: 2, link: "control", releasedAgeMs: 1200 });
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [control, request(segmentPath(VIDEO, 0))],
    closed: [request(path, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 0,
      closedAgeMs: 2000 })] }));
  assert.equal(demand.unavailable, null);
  const job = demand.jobs.find(item => item.id === control.id);
  assert.equal(job.competing, true);
  assert.equal(job.sizeBits, 0);
});

test("a control request on the second channel takes the size of the newest completed request of its route, on the same link",
  async () => {
    const path = `/api/transcode-sessions/${VIDEO}/net-report`;
    const control = request(path, { method: "POST", attempt: 5, link: "control", releasedAgeMs: 1200 });
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [control, request(segmentPath(VIDEO, 0))],
      closed: [
        request(path, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 5, closedAgeMs: 9000 }),
        request(path, { method: "POST", attempt: 2, link: "control", outcome: "completed", receivedBytes: 10, closedAgeMs: 2000 }),
        request(path, { method: "POST", attempt: 4, link: "control", outcome: "cancelled", receivedBytes: 3, closedAgeMs: 100 })
      ] }));
    const job = demand.jobs.find(item => item.id === control.id);
    assert.equal(job.kind, "control");
    assert.equal(job.sizeBits, 80, "the newest completed request's 10 bytes, not the older 5 nor a newer cancelled one");
    assert.deepEqual(job.release, { kind: "released", at: -1.2 });
    assert.equal(job.linkId, "viewer-path", "two channels are not two links");
    assert.equal(mediaJobs(demand)[0].linkId, "viewer-path");
  });

test("an open control request with no completed request of its route is unavailable", async () => {
  const control = request(`/api/transcode-sessions/${VIDEO}/net-report`, { method: "POST", link: "control" });
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [control, request(segmentPath(VIDEO, 0))] }));
  assert.equal(demand.unavailable.reason, "competing-demand-size-unavailable");
});

test("with no competing request open the future control traffic is named unmodeled", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0))] }));
  assert.deepEqual(demand.summary.unmodeled, [{ kind: "control-future", reason: "release-by-timer-not-reported" }]);
  assert.equal(demand.jobs.some(item => item.kind === "control"), false, "future control is not scheduled");
});

test("the proxy's route grammar classifies a reported path: media, init, playlist, probe, control",
  async () => {
    const { demandOfPath } = await loadDemand();
    const outputs = [{ sessionId: VIDEO }, { sessionId: AUDIO }];
    assert.deepEqual(demandOfPath(segmentPath(VIDEO, 3), outputs),
      { kind: "media", trackIndex: 0, index: 3, generation: null });
    assert.deepEqual(demandOfPath(segmentPath(AUDIO, 12, "?generation=2&x=1"), outputs),
      { kind: "media", trackIndex: 1, index: 12, generation: 2 });
    const init = demandOfPath(initPath(AUDIO), outputs);
    assert.equal(init.kind, "init");
    assert.equal(init.trackIndex, 1);
    assert.equal(demandOfPath(playlistPath(VIDEO), outputs).kind, "playlist");
    assert.equal(demandOfPath("/api/link-probe?bytes=10", outputs).kind, "probe");
    for (const route of ["progress", "seek", "net-report", "release", "fragment-far"]) {
      assert.equal(demandOfPath(`/api/transcode-sessions/${VIDEO}/${route}`, outputs).kind, "control", route);
    }
  });

test("a stopped loader with no open request makes the demand unavailable and names the track and state",
  async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("STOPPED") } }));
    assert.equal(demand.unavailable.reason, "request-release-unavailable");
  });

test("every state with no release fact is unavailable: error, ended, other, no limit, a mismatching open request",
  async () => {
    const reasonOf = async (report) => (await demandOf(report)).unavailable.reason;
    for (const state of ["ERROR", "ENDED", "OTHER"]) {
      assert.equal(await reasonOf(demandReport({ streams: { video: stream(state) } })),
        "request-release-unavailable", state);
    }
    assert.equal(await reasonOf(demandReport({ streams: { video: stream("IDLE") }, forwardLimitSeconds: null })),
      "request-release-unavailable", "no forward limit: no release for an idle stream");
    assert.equal(await reasonOf(demandReport({ streams: { video: stream("FRAG_LOADING", 2, 1000) },
      open: [request(segmentPath(VIDEO, 2))] })), "request-release-unavailable",
    "an open request for fragment 2 is not the required fragment 0");
  });

test("no report and a page that says it has none are unavailable as request-demand-unavailable", async () => {
  assert.equal((await demandOf(undefined)).unavailable.reason, "request-demand-unavailable");
  assert.equal((await demandOf({ available: false, reason: "http-transport" })).unavailable.reason,
    "request-demand-unavailable");
});

test("a report the page sent is kept: types, ranges and the entry caps decide, an unknown state is OTHER",
  async () => {
    const { requestDemandSnapshot } = await loadDemand();
    const report = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000), audio: stream("HOVERING") },
      open: [request(segmentPath(VIDEO, 0))] });
    const snapshot = requestDemandSnapshot(report);
    assert.equal(snapshot.available, true);
    assert.equal(snapshot.open.length, 1);
    assert.equal(snapshot.streams.audio.state, "OTHER");
    assert.deepEqual(requestDemandSnapshot({ available: false, reason: "http-transport" }),
      { available: false, reason: "http-transport" });
    assert.equal(requestDemandSnapshot({ available: false, reason: "made-up" }), null);
  });

test("a malformed report is null: not an object, a bad type, a negative size, a missing outcome", async () => {
    const { requestDemandSnapshot } = await loadDemand();
  const entry = request(segmentPath(VIDEO, 0));
  for (const bad of [null, "report", [], { ...demandReport(), open: "none" }, { ...demandReport(), epoch: 7 },
    { ...demandReport(), snapshotAt: Number.NaN },
    demandReport({ open: [{ ...entry, receivedBytes: -1 }] }),
    demandReport({ open: [{ ...entry, attempt: 0 }] }),
    demandReport({ open: [{ ...entry, link: "third" }] }),
    demandReport({ closed: [{ ...entry, closedAgeMs: 1 }] }),
    demandReport({ closed: [{ ...entry, outcome: "vanished", closedAgeMs: 1 }] })]) {
    assert.equal(requestDemandSnapshot(bad), null, JSON.stringify(bad).slice(0, 80));
  }
});

test("the entry cap and the path cap are exact: 64 entries and 200 characters pass, one more does not",
  async () => {
    const { requestDemandSnapshot } = await loadDemand();
    const many = count => demandReport({ open: Array.from({ length: count }, (_, index) =>
      request(segmentPath(VIDEO, index))) });
    assert.notEqual(requestDemandSnapshot(many(64)), null);
    assert.equal(requestDemandSnapshot(many(65)), null);
    const pathOf = length => `/p${"x".repeat(length - 2)}`;
    assert.notEqual(requestDemandSnapshot(demandReport({ open: [request(pathOf(200))] })), null);
    assert.equal(requestDemandSnapshot(demandReport({ open: [request(pathOf(201))] })), null);
  });
