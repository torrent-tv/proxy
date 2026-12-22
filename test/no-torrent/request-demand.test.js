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

import { CAPTURE, demandReport, initPath, nextRequiredIndex, playlistPath, request, segmentPath, stream }
  from "./support/request-demand.js";

/** Loaded when a test runs, so that each test, not the file, reports a module that is not there. */
const loadDemand = () => import("../../services/viewer/request-demand.js");

const VIDEO = "sv";
const AUDIO = "sa";
/** The one control route the proxy does not size itself: its answer is `{ ok: true }`, so its size is read from the page's closed list. */
const RELEASE = `/api/transcode-sessions/${VIDEO}/release`;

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

async function demandOf(report, { tracks = [trackOf("video", VIDEO)], generation = 0, positionSeconds = 0,
  controlAnswerBytes } = {}) {
  const { demandJobsOf } = await loadDemand();
  return demandJobsOf({ report, capture: { ...CAPTURE, generation }, tracks, positionSeconds, generation,
    now: 0, receivedAtAgeMs: 0, ...(controlAnswerBytes === undefined ? {} : { controlAnswerBytes }) });
}

/**
 * As `demandOf`, with each stream's next fragment read by the one function the forecast uses for it
 * (design 5, "Who owns k"), from the held test's reading of each track: `heldTestIndex` of the track, else the
 * first fragment its ranges do not hold. `loaders` are what that function returned, one per track.
 */
async function demandWithLoader(report, { tracks = [trackOf("video", VIDEO)], generation = 0, positionSeconds = 0,
  forwardSeconds } = {}) {
  const { demandJobsOf, loaderFragmentOf } = await loadDemand();
  const read = tracks.map(track => ({ ...track, ...(forwardSeconds === undefined ? {} : { forwardSeconds }),
    heldTestIndex: track.heldTestIndex ?? nextRequiredIndex(track, positionSeconds, 0) }));
  const loaders = loaderFragmentOf({ report, tracks: read, generation });
  const demand = demandJobsOf({ report, capture: { ...CAPTURE, generation },
    tracks: read.map((track, index) => ({ ...track, loader: loaders[index] })), positionSeconds, generation,
    now: 0, receivedAtAgeMs: 0 });
  return { loaders, demand };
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

test("two open media requests of one method and path make the capture invalid", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0), { attempt: 1 }), request(segmentPath(VIDEO, 0), { attempt: 2 })] }));
  assert.equal(demand.unavailable.reason, "request-demand-invalid");
  assert.equal(demand.unavailable.detail, "open-route-twice");
});

test("two open init requests, or two open playlist requests, of one method and path make the capture invalid",
  async () => {
    for (const path of [initPath(VIDEO), playlistPath(VIDEO)]) {
      const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [request(segmentPath(VIDEO, 0)), request(path, { attempt: 1 }), request(path, { attempt: 2 })] }));
      assert.equal(demand.unavailable.reason, "request-demand-invalid", path);
      assert.equal(demand.unavailable.detail, "open-route-twice", path);
    }
  });

/** The page's open list at its entry cap: the stream's fragment and probes of distinct sizes. */
const fullOpenList = () => [request(segmentPath(VIDEO, 0)),
  ...Array.from({ length: 63 }, (_, index) => request(`/api/link-probe?bytes=${index + 1}`, { link: "media" }))];

test("an open list the page cut makes the capture invalid and names the list, its length and what was cut",
  async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: fullOpenList(), cut: { open: 1, closed: 0 } }));
    assert.equal(demand.unavailable.reason, "request-demand-invalid");
    assert.equal(demand.unavailable.detail, "open-cut");
    assert.equal(demand.unavailable.entries, 64);
    assert.equal(demand.unavailable.cut, 1);
  });

test("a full open list with nothing cut from it is a valid capture", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: fullOpenList() }));
  assert.equal(demand.unavailable, null);
});

test("a report whose cut states no identity is read: the demand is not unavailable and the cut is counted as stated",
  async () => {
    const { requestDemandSnapshot, demandJobsOf } = await loadDemand();
    const kept = requestDemandSnapshot(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath(VIDEO, 0))], cut: { open: 0, closed: 0 } }));
    assert.deepEqual(kept?.cut, { open: 0, closed: 0 });
    const demand = demandJobsOf({ report: kept, capture: { ...CAPTURE, generation: 0 }, tracks: [trackOf("video", VIDEO)],
      positionSeconds: 0, generation: 0, now: 0, receivedAtAgeMs: 0 });
    assert.equal(demand.unavailable, null);
    assert.deepEqual(demand.summary.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
  });

test("an old page's identity field is read and ignored: no identity-cut refusal, whichever value it states, and the kept cut has none",
  async () => {
    const { requestDemandSnapshot, demandJobsOf } = await loadDemand();
    for (const identity of [true, false]) {
      const kept = requestDemandSnapshot(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [request(segmentPath(VIDEO, 0))], cut: { open: 0, closed: 0, identity } }));
      assert.deepEqual(kept?.cut, { open: 0, closed: 0 }, String(identity));
      const demand = demandJobsOf({ report: kept, capture: { ...CAPTURE, generation: 0 }, tracks: [trackOf("video", VIDEO)],
        positionSeconds: 0, generation: 0, now: 0, receivedAtAgeMs: 0 });
      assert.equal(demand.unavailable, null, String(identity));
      assert.equal(demand.summary.report.cut.identity, undefined, String(identity));
    }
  });

test("a repeated id still makes a report that states no identity invalid, and so does a cut of the open list",
  async () => {
    const { requestDemandSnapshot, demandJobsOf } = await loadDemand();
    const entry = request(segmentPath(VIDEO, 0));
    const read = facts => {
      const kept = requestDemandSnapshot(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
        cut: { open: 0, closed: 0 }, ...facts }));
      assert.notEqual(kept, null, "the report is kept");
      return demandJobsOf({ report: kept, capture: { ...CAPTURE, generation: 0 }, tracks: [trackOf("video", VIDEO)],
        positionSeconds: 0, generation: 0, now: 0, receivedAtAgeMs: 0 }).unavailable;
    };
    const twice = read({ open: [entry], closed: [{ ...entry, outcome: "cancelled", closedAgeMs: 10 }] });
    assert.equal(twice?.reason, "request-demand-invalid");
    assert.equal(twice.detail, "duplicate-id");
    assert.equal(twice.id, entry.id);
    const cutOpen = read({ open: [entry], cut: { open: 1, closed: 0 } });
    assert.equal(cutOpen?.reason, "request-demand-invalid");
    assert.equal(cutOpen.detail, "open-cut");
  });

test("no report is refused with the detail identity-cut, whatever its cut states", async () => {
  for (const identity of [true, false, undefined]) {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath(VIDEO, 0))], cut: { open: 0, closed: 0, ...(identity === undefined ? {} : { identity }) } }));
    assert.notEqual(demand.unavailable?.detail, "identity-cut", String(identity));
  }
});

test("a cut of the closed list is not an invalidity, and is counted with the sizes of the lists", async () => {
  for (const closedCut of [1, 26]) {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath(VIDEO, 0))],
      closed: [request(segmentPath(VIDEO, 1), { outcome: "cancelled", receivedBytes: 5 })],
      cut: { open: 0, closed: closedCut } }));
    assert.equal(demand.unavailable, null, `cut ${closedCut}`);
    assert.deepEqual(demand.summary.report, { open: 1, closed: 1, cut: { open: 0, closed: closedCut } },
      `cut ${closedCut}`);
  }
});

test("a closed list at its entry cap is not an invalidity, cut or not", async () => {
  const closed = Array.from({ length: 64 }, (_, index) => request(segmentPath(VIDEO, 1), { attempt: index + 1,
    outcome: "cancelled", receivedBytes: 1, closedAgeMs: index }));
  for (const closedCut of [0, 26]) {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request(segmentPath(VIDEO, 0))], closed, cut: { open: 0, closed: closedCut } }));
    assert.equal(demand.unavailable, null, `cut ${closedCut}`);
    assert.equal(demand.summary.report.closed, 64, `cut ${closedCut}`);
  }
});

test("a report with nothing cut says so with the sizes of its lists", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(segmentPath(VIDEO, 0))], cut: { open: 0, closed: 0 } }));
  assert.deepEqual(demand.summary.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
});

test("an open control request whose route's size was cut from the closed list is unavailable and names the cut",
  async () => {
    const control = request(RELEASE, { method: "POST", link: "control" });
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [control, request(segmentPath(VIDEO, 0))], cut: { open: 0, closed: 26 } }));
    assert.equal(demand.unavailable.reason, "competing-demand-size-unavailable");
    assert.equal(demand.unavailable.closedCut, 26);
    assert.equal(demand.unavailable.id, control.id);
  });

test("an open control request with no size and nothing cut from the closed list names no cut", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(RELEASE, { method: "POST", link: "control" }),
      request(segmentPath(VIDEO, 0))] }));
  assert.equal(demand.unavailable.reason, "competing-demand-size-unavailable");
  assert.equal(demand.unavailable.closedCut, undefined);
});

test("a cut of the closed list leaves a control request the size its route's remaining record states", async () => {
  const path = RELEASE;
  const control = request(path, { method: "POST", attempt: 5, link: "control", releasedAgeMs: 1200 });
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [control, request(segmentPath(VIDEO, 0))],
    closed: [request(path, { method: "POST", attempt: 4, link: "control", outcome: "completed", receivedBytes: 10,
      closedAgeMs: 2000 })],
    cut: { open: 0, closed: 26 } }));
  assert.equal(demand.unavailable, null);
  assert.equal(demand.jobs.find(item => item.id === control.id).sizeBits, 80);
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

/** The picture loading fragment 0 and the soundtrack's stream in `audio`, for the waits of the soundtrack's own stream. */
const TWO_TRACKS = () => [trackOf("video", VIDEO), trackOf("audio", AUDIO)];
const withAudio = (audio, open = []) => demandReport({
  streams: { video: stream("FRAG_LOADING", 0, 1000), audio }, open: [request(segmentPath(VIDEO, 0)), ...open] });

test("an audio stream holding the required fragment while it waits for the picture's timestamps is a delivered job of 0 bits",
  async () => {
    const demand = await demandOf(withAudio(stream("WAITING_INIT_PTS", 0)), { tracks: TWO_TRACKS() });
    assert.equal(demand.unavailable, null);
    const [job] = mediaJobs(demand, "audio");
    assert.equal(job.sizeBits, 0, "every byte has arrived: no link work");
    assert.equal(job.delivered, true);
    assert.deepEqual(job.release, { kind: "released", at: 0 });
    assert.equal(demand.streams[1].class, "completed");
    assert.equal(demand.streams[1].state, "WAITING_INIT_PTS");
    assert.equal(demand.summary.jobs.completed, 1, "the audio fragment is counted delivered, the picture's is not");
  });

test("the field's reading of that wait, the held test naming fragment 0 and no open request, is delivered too",
  async () => {
    const { loaders, demand } = await demandWithLoader(withAudio(stream("WAITING_INIT_PTS", 0)), { tracks: TWO_TRACKS() });
    assert.equal(loaders[1].index, 0);
    assert.equal(loaders[1].openIndex, null);
    assert.equal(demand.unavailable, null);
    assert.equal(mediaJobs(demand, "audio")[0].delivered, true);
  });

test("an audio stream waiting for the picture's timestamps with another fragment than the required one is unavailable and names its state",
  async () => {
    for (const sn of [1, null]) {
      const demand = await demandOf(withAudio(stream("WAITING_INIT_PTS", sn)), { tracks: TWO_TRACKS() });
      assert.equal(demand.unavailable?.reason, "request-release-unavailable", String(sn));
      assert.equal(demand.unavailable.state, "WAITING_INIT_PTS", String(sn));
      assert.equal(demand.unavailable.track, "audio", String(sn));
      assert.equal(demand.unavailable.segment, 0, String(sn));
      assert.equal(demand.unavailable.sn, sn, String(sn));
    }
  });

test("an open request for the fragment is read before the wait: the audio job is the request's, not a delivered one",
  async () => {
    const asked = request(segmentPath(AUDIO, 0), { releasedAgeMs: 400, receivedBytes: 4 });
    const demand = await demandOf(withAudio(stream("WAITING_INIT_PTS", 0), [asked]), { tracks: TWO_TRACKS() });
    assert.equal(demand.unavailable, null);
    const [job] = mediaJobs(demand, "audio");
    assert.equal(job.delivered, undefined);
    assert.equal(job.sizeBits, 48, "10 bytes less the 4 received");
    assert.deepEqual(job.release, { kind: "released", at: -0.4 });
    assert.equal(demand.streams[1].class, "released");
  });

test("an audio stream waiting for its track depends on the open playlist request of the track: 80 bits, released 0.5 s ago",
  async () => {
    const playlist = request(playlistPath(AUDIO), { releasedAgeMs: 500 });
    const demand = await demandOf(withAudio(stream("WAITING_TRACK"), [playlist]),
      { tracks: [trackOf("video", VIDEO), trackOf("audio", AUDIO, { playlistBytes: 10 })] });
    assert.equal(demand.unavailable, null);
    const playlistJob = demand.jobs.find(item => item.kind === "playlist");
    const [fragment] = mediaJobs(demand, "audio");
    assert.equal(playlistJob.sizeBits, 80);
    assert.deepEqual(playlistJob.release, { kind: "released", at: -0.5 });
    assert.deepEqual(fragment.release, { kind: "dependency", after: playlistJob.id });
    assert.deepEqual(fragment.after, [playlistJob.id]);
    assert.equal(demand.streams[1].class, "dependency");
  });

test("an audio stream waiting for its track whose playlist has no known size is unavailable as playlist-release-unavailable",
  async () => {
    const demand = await demandOf(withAudio(stream("WAITING_TRACK"), [request(playlistPath(AUDIO))]),
      { tracks: [trackOf("video", VIDEO), trackOf("audio", AUDIO, { playlistBytes: null })] });
    assert.equal(demand.unavailable?.reason, "playlist-release-unavailable");
    assert.equal(demand.unavailable.track, "audio");
    assert.equal(demand.unavailable.state, "WAITING_TRACK");
  });

test("an audio stream waiting for its track with no open playlist request is unavailable as playlist-release-unavailable",
  async () => {
    const demand = await demandOf(withAudio(stream("WAITING_TRACK")),
      { tracks: [trackOf("video", VIDEO), trackOf("audio", AUDIO, { playlistBytes: 10 })] });
    assert.equal(demand.unavailable?.reason, "playlist-release-unavailable");
    assert.equal(demand.unavailable.state, "WAITING_TRACK");
  });

test("the intake keeps the stream states WAITING_INIT_PTS and WAITING_TRACK by name and any state it does not list as OTHER",
  async () => {
    const { requestDemandSnapshot } = await loadDemand();
    const snapshot = requestDemandSnapshot(demandReport({
      streams: { video: stream("WAITING_TRACK"), audio: stream("WAITING_INIT_PTS", 0) } }));
    assert.equal(snapshot.streams.video.state, "WAITING_TRACK");
    assert.equal(snapshot.streams.audio.state, "WAITING_INIT_PTS");
    assert.equal(snapshot.streams.audio.sn, 0);
    for (const state of ["KEY_LOADING", "FRAG_LOADING_WAITING_RETRY", "waiting_init_pts"]) {
      assert.equal(requestDemandSnapshot(demandReport({ streams: { audio: stream(state) } })).streams.audio.state, "OTHER", state);
    }
  });

test("a link probe in flight is a competing job of the size its path states", async () => {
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

test("a completed control answer without a body is a size of 0 bytes, not an unknown size", async () => {
  const path = RELEASE;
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
    const path = RELEASE;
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
  const control = request(RELEASE, { method: "POST", link: "control" });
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

test("every state with no release fact is unavailable: error, ended, other, no limit",
  async () => {
    const reasonOf = async (report) => (await demandOf(report)).unavailable.reason;
    for (const state of ["ERROR", "ENDED", "OTHER"]) {
      assert.equal(await reasonOf(demandReport({ streams: { video: stream(state) } })),
        "request-release-unavailable", state);
    }
    assert.equal(await reasonOf(demandReport({ streams: { video: stream("IDLE") }, forwardLimitSeconds: null })),
      "request-release-unavailable", "no forward limit: no release for an idle stream");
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
    assert.deepEqual(snapshot.cut, { open: 0, closed: 0 }, "what the page cut is kept for the forecast, with no identity");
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

test("a report states what it cut or is malformed: absent, the earlier flag alone, a list that is not a count",
  async () => {
    const { requestDemandSnapshot } = await loadDemand();
    const { cut: _cut, ...withoutCut } = demandReport();
    const bad = [
      ["no cut", withoutCut],
      ["the earlier flag alone", { ...withoutCut, truncated: false }],
      ["the earlier flag set", { ...withoutCut, truncated: true }],
      ["cut null", { ...demandReport(), cut: null }],
      ["cut a list", { ...demandReport(), cut: [] }],
      ["no open count", { ...demandReport(), cut: { closed: 0 } }],
      ["no closed count", { ...demandReport(), cut: { open: 0 } }],
      ["a negative open count", demandReport({ cut: { open: -1, closed: 0 } })],
      ["a negative closed count", demandReport({ cut: { open: 0, closed: -1 } })],
      ["a fractional open count", demandReport({ cut: { open: 0.5, closed: 0 } })],
      ["a count as text", demandReport({ cut: { open: 0, closed: "26" } })],
      ["an unsafe count", demandReport({ cut: { open: 0, closed: 2 ** 53 } })]
    ];
    for (const [label, value] of bad) assert.equal(requestDemandSnapshot(value), null, label);
  });

test("a count that is no count is malformed also beside an identity field of an old page", async () => {
  const { requestDemandSnapshot } = await loadDemand();
  for (const identity of [true, false]) {
    for (const cut of [{ closed: 0 }, { open: 0 }, { open: -1, closed: 0 }, { open: 0, closed: 0.5 }, { open: 0, closed: "0" }]) {
      assert.equal(requestDemandSnapshot(demandReport({ cut: { ...cut, identity } })), null, JSON.stringify({ ...cut, identity }));
    }
  }
});

test("a report is kept with its cut whatever the lists' cut: a count of 0 or more, with or without an identity field, which is not kept",
  async () => {
    const { requestDemandSnapshot } = await loadDemand();
    for (const [stated, kept] of [
      [{ open: 0, closed: 0 }, { open: 0, closed: 0 }],
      [{ open: 1, closed: 26 }, { open: 1, closed: 26 }],
      [{ open: 0, closed: Number.MAX_SAFE_INTEGER }, { open: 0, closed: Number.MAX_SAFE_INTEGER }],
      [{ open: 0, closed: 0, identity: false }, { open: 0, closed: 0 }],
      [{ open: 1, closed: 26, identity: true }, { open: 1, closed: 26 }],
      [{ open: 0, closed: 0, identity: 0 }, { open: 0, closed: 0 }],
      [{ open: 0, closed: 0, identity: "yes" }, { open: 0, closed: 0 }]]) {
      assert.deepEqual(requestDemandSnapshot(demandReport({ cut: stated }))?.cut, kept, JSON.stringify(stated));
    }
  });

/** Three open progress polls of one path are the page's loops; the proxy's latest progress answer, 10 bytes, gives their size. */
const PROGRESS = `/api/transcode-sessions/${VIDEO}/progress?generation=1`;
const ANSWER_10_BYTES = { progress: 10 };

test("two open requests of one control route are two competing jobs, each of the route's size less its own bytes, with its own release",
  async () => {
    const first = request(PROGRESS, { attempt: 2, link: "control", releasedAgeMs: 1200 });
    const second = request(PROGRESS, { attempt: 3, link: "control", releasedAgeMs: 700, receivedBytes: 4 });
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [first, second, request(segmentPath(VIDEO, 0))] }), { controlAnswerBytes: ANSWER_10_BYTES });
    assert.equal(demand.unavailable, null);
    const polls = demand.jobs.filter(item => item.kind === "control");
    assert.deepEqual(polls.map(({ id, sizeBits, competing, release }) => ({ id, sizeBits, competing, release })), [
      { id: first.id, sizeBits: 80, competing: true, release: { kind: "released", at: -1.2 } },
      { id: second.id, sizeBits: 48, competing: true, release: { kind: "released", at: -0.7 } }]);
  });

test("identical open requests are named with their kind, their route and how many are open", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(PROGRESS, { attempt: 2, link: "control" }), request(PROGRESS, { attempt: 3, link: "control" }),
      request(PROGRESS, { attempt: 4, link: "control" }), request(segmentPath(VIDEO, 0))] }),
  { controlAnswerBytes: ANSWER_10_BYTES });
  assert.deepEqual(demand.summary.overlap, [{ kind: "control", route: `GET ${PROGRESS}`, open: 3 }]);
});

test("an open GET and an open POST of one control path are two routes, not an overlap", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(PROGRESS, { method: "GET", attempt: 2, link: "control" }),
      request(PROGRESS, { method: "POST", attempt: 3, link: "control" }), request(segmentPath(VIDEO, 0))] }),
  { controlAnswerBytes: ANSWER_10_BYTES });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(demand.summary.overlap, []);
});

test("requests of one route with nothing open twice name no overlap", async () => {
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(PROGRESS, { attempt: 2, link: "control" }), request(segmentPath(VIDEO, 0))] }),
  { controlAnswerBytes: ANSWER_10_BYTES });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(demand.summary.overlap, []);
});

/** The open control request of `route` beside the fragment the video stream loads; the report's `closed` list is `closed`. */
const withControl = (path, { method = "POST", closed = [], attempt = 1, receivedBytes = 0 } = {}) => {
  const control = request(path, { method, attempt, link: "control", releasedAgeMs: 800, receivedBytes });
  return { control, report: demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [control, request(segmentPath(VIDEO, 0))], closed }) };
};
const controlJob = (demand, control) => demand.jobs.find(item => item.id === control.id);
const NO_BODY_ROUTES = ["seek", "net-report", "fragment-far"];

test("an open control request of a route the proxy answers with no body is 0 bits with no closed request to size it from",
  async () => {
    for (const route of NO_BODY_ROUTES) {
      const { control, report } = withControl(`/api/transcode-sessions/${VIDEO}/${route}`);
      const demand = await demandOf(report);
      assert.equal(demand.unavailable, null, route);
      assert.equal(controlJob(demand, control).sizeBits, 0, route);
      assert.equal(controlJob(demand, control).competing, true, route);
    }
  });

test("an open control request of a route the proxy answers with no body is 0 bits whatever completed request of its route the page reports",
  async () => {
    for (const route of NO_BODY_ROUTES) {
      const path = `/api/transcode-sessions/${VIDEO}/${route}`;
      const twin = request(path, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 900,
        closedAgeMs: 2000 });
      const { control, report } = withControl(path, { attempt: 2, closed: [twin] });
      const demand = await demandOf(report);
      assert.equal(demand.unavailable, null, route);
      assert.equal(controlJob(demand, control).sizeBits, 0, `${route}: not the twin's 900 bytes`);
    }
  });

test("a request of a route with no body is 0 bits when it is open with the cut closed list the page reports, and names no closed cut",
  async () => {
    const { control, report } = withControl(`/api/transcode-sessions/${VIDEO}/seek`);
    const demand = await demandOf({ ...report, cut: { open: 0, closed: 26 } });
    assert.equal(demand.unavailable, null);
    assert.equal(controlJob(demand, control).sizeBits, 0);
  });

test("an open progress read is the byte length of the proxy's latest progress answer in bits: 37309 bytes, 298472 bits, less its own bytes",
  async () => {
    const whole = withControl(PROGRESS, { method: "GET" });
    const demand = await demandOf(whole.report, { controlAnswerBytes: { progress: 37_309 } });
    assert.equal(demand.unavailable, null);
    assert.equal(controlJob(demand, whole.control).sizeBits, 298_472);
    const part = withControl(PROGRESS, { method: "GET", receivedBytes: 100 });
    const rest = await demandOf(part.report, { controlAnswerBytes: { progress: 37_309 } });
    assert.equal(controlJob(rest, part.control).sizeBits, (37_309 - 100) * 8);
  });

test("an open progress read is sized by the proxy's answer, not by a completed progress request of another size",
  async () => {
    const twin = request(PROGRESS, { method: "GET", attempt: 1, link: "control", outcome: "completed", receivedBytes: 10,
      closedAgeMs: 3000 });
    const { control, report } = withControl(PROGRESS, { method: "GET", attempt: 2, closed: [twin] });
    const demand = await demandOf(report, { controlAnswerBytes: { progress: 37_309 } });
    assert.equal(demand.unavailable, null);
    assert.equal(controlJob(demand, control).sizeBits, 298_472);
  });

test("an open progress read before the proxy has answered one is unavailable as competing-demand-size-unavailable, whatever is closed",
  async () => {
    const twin = request(PROGRESS, { method: "GET", attempt: 1, link: "control", outcome: "completed", receivedBytes: 10,
      closedAgeMs: 3000 });
    const { control, report } = withControl(PROGRESS, { method: "GET", attempt: 2, closed: [twin] });
    for (const controlAnswerBytes of [undefined, {}, { progress: null }]) {
      const demand = await demandOf(report, { controlAnswerBytes });
      assert.equal(demand.unavailable?.reason, "competing-demand-size-unavailable", JSON.stringify(controlAnswerBytes));
      assert.equal(demand.unavailable.id, control.id, JSON.stringify(controlAnswerBytes));
      assert.equal(demand.unavailable.kind, "control", JSON.stringify(controlAnswerBytes));
    }
  });

test("an open progress read is sized by an answer of 0 bytes as 0 bits, and by a size that is no count of bytes as unavailable",
  async () => {
    const { control, report } = withControl(PROGRESS, { method: "GET" });
    const empty = await demandOf(report, { controlAnswerBytes: { progress: 0 } });
    assert.equal(empty.unavailable, null);
    assert.equal(controlJob(empty, control).sizeBits, 0);
    for (const progress of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, "7"]) {
      const demand = await demandOf(report, { controlAnswerBytes: { progress } });
      assert.equal(demand.unavailable?.reason, "competing-demand-size-unavailable", String(progress));
    }
  });

test("a control request sized by the proxy is no upper bound to check: bytes received beyond that size leave nothing to send, no inconsistency",
  async () => {
    const progress = withControl(PROGRESS, { method: "GET", receivedBytes: 150 });
    const demand = await demandOf(progress.report, { controlAnswerBytes: { progress: 100 } });
    assert.equal(demand.unavailable, null);
    assert.equal(controlJob(demand, progress.control).sizeBits, 0);
    const seek = withControl(`/api/transcode-sessions/${VIDEO}/seek`, { receivedBytes: 5 });
    const answered = await demandOf(seek.report);
    assert.equal(answered.unavailable, null);
    assert.equal(controlJob(answered, seek.control).sizeBits, 0);
  });

test("a control path with no session id has no route",
  async () => {
    const { controlRouteOf } = await loadDemand();
    assert.equal(controlRouteOf("/api/transcode-sessions//seek"), null);
    assert.equal(controlRouteOf("/api/transcode-sessions/x/"), null);
  });

test("an open release is unavailable with no completed request of its route, and the size of the newest one with it: the page's list is still read for it",
  async () => {
    const none = withControl(RELEASE);
    assert.equal((await demandOf(none.report)).unavailable?.reason, "competing-demand-size-unavailable");
    const twin = request(RELEASE, { method: "POST", attempt: 1, link: "control", outcome: "completed", receivedBytes: 11,
      closedAgeMs: 2000 });
    const sized = withControl(RELEASE, { attempt: 2, closed: [twin] });
    const demand = await demandOf(sized.report, { controlAnswerBytes: { progress: 37_309 } });
    assert.equal(demand.unavailable, null);
    assert.equal(controlJob(demand, sized.control).sizeBits, 88, "its own route's 11 bytes, not the progress answer's");
  });

test("a control request of the warm route is sized from the page's closed list as before, and unavailable with none",
  async () => {
    const warm = `/transcode/${VIDEO}/warm`;
    assert.equal((await demandOf(withControl(warm, { method: "GET" }).report)).unavailable?.reason,
      "competing-demand-size-unavailable");
    const twin = request(warm, { method: "GET", attempt: 1, link: "control", outcome: "completed", receivedBytes: 7,
      closedAgeMs: 100 });
    const sized = withControl(warm, { method: "GET", attempt: 2, closed: [twin] });
    const demand = await demandOf(sized.report, { controlAnswerBytes: { progress: 37_309 } });
    assert.equal(controlJob(demand, sized.control).sizeBits, 56);
  });

test("the route of a control request's path is the one after the session id; a query is ignored, any other shape is none",
  async () => {
    const { controlRouteOf } = await loadDemand();
    for (const route of ["progress", "seek", "net-report", "release", "fragment-far"]) {
      assert.equal(controlRouteOf(`/api/transcode-sessions/${VIDEO}/${route}`), route, route);
    }
    assert.equal(controlRouteOf(`/api/transcode-sessions/${VIDEO}/progress?generation=1&consumer=viewer`), "progress");
    for (const other of [`/transcode/${VIDEO}/warm`, "/api/link-probe?bytes=5", "/api/client-logs", `/transcode/${VIDEO}/segment-00000.mp4`,
      `/api/transcode-sessions/${VIDEO}`, `/api/transcode-sessions/${VIDEO}/progress/extra`,
      `/api/other/${VIDEO}/progress`, `/transcode/transcode-sessions/${VIDEO}/progress`, ""]) {
      assert.equal(controlRouteOf(other), null, other);
    }
  });

test("two open probes are two competing jobs of the size their path states, and name an overlap", async () => {
  const probe = "/api/link-probe?bytes=5";
  const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
    open: [request(probe, { attempt: 1 }), request(probe, { attempt: 2 }), request(segmentPath(VIDEO, 0))] }));
  assert.equal(demand.unavailable, null);
  assert.deepEqual(demand.jobs.filter(item => item.kind === "probe").map(item => item.sizeBits), [40, 40]);
  assert.deepEqual(demand.summary.overlap, [{ kind: "probe", route: `GET ${probe}`, open: 2 }]);
});

test("an open request of kind other that reaches the demand uncut is request-demand-invalid, other-in-report, naming its id, whatever its route's closed twin", async () => {
    for (const [path, method] of [["/api/client-logs", "POST"], ["/api/client-log", "POST"], ["/api/x", "GET"],
      [`/api/transcode-sessions/${VIDEO}/unknown-route`, "POST"]]) {
      const other = request(path, { method, attempt: 2, link: "control" });
      const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [other, request(segmentPath(VIDEO, 0))],
        closed: [request(path, { method, attempt: 1, link: "control", outcome: "completed", receivedBytes: 3 })] }));
      assert.equal(demand.unavailable?.reason, "request-demand-invalid", path);
      assert.equal(demand.unavailable.detail, "other-in-report", path);
      assert.equal(demand.unavailable.id, other.id, path);
      assert.deepEqual(demand.jobs, [], `${path}: no job is made of it`);
    }
  });

test("an open request of kind other with no completed twin is other-in-report too, never competing-demand-size-unavailable", async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request("/api/client-logs", { method: "POST", link: "control" }), request(segmentPath(VIDEO, 0))],
      cut: { open: 0, closed: 26 } }));
    assert.equal(demand.unavailable.reason, "request-demand-invalid");
    assert.equal(demand.unavailable.detail, "other-in-report");
    assert.equal(demand.unavailable.closedCut, undefined);
  });

test("two uncut open requests of kind other on one route are an invalid capture: only control and probe requests may be open twice on a route", async () => {
    const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [request("/api/client-logs", { method: "POST", attempt: 1, link: "control" }),
        request("/api/client-logs", { method: "POST", attempt: 2, link: "control" }), request(segmentPath(VIDEO, 0))] }));
    assert.equal(demand.unavailable?.reason, "request-demand-invalid");
    assert.equal(demand.unavailable.detail, "open-route-twice");
  });

test("a request of kind other among the open requests does not count as an overlap and is no job once the report is cut", async () => {
    const { forecastReportOf } = await loadDemand();
    const log = request("/api/client-logs", { method: "POST", link: "control" });
    const raw = demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
      open: [log, { ...log, attempt: 2, id: "POST /api/client-logs #2" }, request(segmentPath(VIDEO, 0))],
      cut: { open: 0, closed: 0 } });
    const demand = await demandOf(forecastReportOf(raw, [{ sessionId: VIDEO, audioTrackIndex: null }]));
    assert.equal(demand.unavailable, null);
    assert.deepEqual(demand.summary.overlap, []);
    assert.deepEqual(demand.summary.report, { open: 1, closed: 0, cut: { open: 0, closed: 0 } });
    assert.equal(demand.summary.jobs.open, 1);
  });

test("an unclaimed open media, init, playlist or probe request whose size cannot be had is still competing-demand-size-unavailable",
  async () => {
    const foreign = "/transcode/ffffeeeedddd0000/segment-00001.mp4";
    for (const [name, open, tracks] of [
      ["a media request of a session that is no output, with no twin", request(foreign), [trackOf("video", VIDEO)]],
      ["an init request of an output whose init size is not known", request(initPath(VIDEO)),
        [trackOf("video", VIDEO, { initFacts: { alternative: "retained", bytes: null, readyAtSeconds: 0 } })]],
      ["a playlist request of an output whose playlist size is not known", request(playlistPath(VIDEO)),
        [trackOf("video", VIDEO, { playlistBytes: null })]],
      ["a probe that states no size", request("/api/link-probe"), [trackOf("video", VIDEO)]]]) {
      const demand = await demandOf(demandReport({ streams: { video: stream("FRAG_LOADING", 0, 1000) },
        open: [open, request(segmentPath(VIDEO, 0))] }), { tracks });
      assert.equal(demand.unavailable?.reason, "competing-demand-size-unavailable", name);
      assert.equal(demand.unavailable.id, open.id, name);
    }
  });

test("the page's loader is one fragment ahead of the held test: the loader's is the fragment", async () => {
  const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 1, 500) },
    open: [request(segmentPath(VIDEO, 1), { releasedAgeMs: 500 })] }));
  assert.deepEqual(loaders.map(({ index, source, state, sn, openIndex }) => ({ index, source, state, sn, openIndex })),
    [{ index: 1, source: "page", state: "FRAG_LOADING", sn: 1, openIndex: 1 }]);
});

test("an open media request names the fragment when the stream reports no sn", async () => {
  const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", null, 500) },
    open: [request(segmentPath(VIDEO, 2), { releasedAgeMs: 500 })] }));
  assert.equal(loaders[0].index, 2);
  assert.equal(loaders[0].source, "page");
  assert.equal(loaders[0].sn, null);
  assert.equal(loaders[0].openIndex, 2);
});

test("a stream that is loading with no open request names its sn, and sn 0 is a fragment", async () => {
  for (const sn of [0, 1]) {
    const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", sn, 500) } }));
    assert.equal(loaders[0].index, sn, `sn ${sn}`);
    assert.equal(loaders[0].source, "page", `sn ${sn}`);
    assert.equal(loaders[0].openIndex ?? null, null, `sn ${sn}`);
  }
});

test("a stream that is parsing or has parsed a fragment names its sn", async () => {
  for (const state of ["PARSING", "PARSED"]) {
    const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream(state, 1) } }));
    assert.equal(loaders[0].index, 1, state);
    assert.equal(loaders[0].source, "page", state);
    assert.equal(loaders[0].state, state);
  }
});

test("a stream the page names no fragment for takes the held test's reading and says so, whatever sn it reports",
  async () => {
    const track = trackOf("video", VIDEO, { heldTestIndex: 1 });
    for (const state of ["IDLE", "WAITING_LEVEL", "STOPPED", "ERROR", "ENDED", "OTHER"]) {
      for (const sn of [null, 3]) {
        const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream(state, sn) } }),
          { tracks: [track] });
        assert.equal(loaders[0].index, 1, `${state} sn ${sn}`);
        assert.equal(loaders[0].source, "held-test", `${state} sn ${sn}`);
        assert.equal(loaders[0].state, state);
      }
    }
  });

test("a track whose stream the page did not report takes the held test's reading", async () => {
  const track = trackOf("video", VIDEO, { heldTestIndex: 1 });
  const { loaders } = await demandWithLoader(demandReport(), { tracks: [track] });
  assert.equal(loaders[0].index, 1);
  assert.equal(loaders[0].source, "held-test");
  assert.equal(loaders[0].state, null);
});

test("each track has its own loader: one named by the page, the other by the held test", async () => {
  const video = trackOf("video", VIDEO, { heldTestIndex: 0 });
  const audio = trackOf("audio", AUDIO, { heldTestIndex: 2 });
  const { loaders } = await demandWithLoader(demandReport({
    streams: { video: stream("FRAG_LOADING", 3, 500), audio: stream("IDLE") },
    open: [request(segmentPath(VIDEO, 3), { releasedAgeMs: 500 })] }), { tracks: [video, audio] });
  assert.deepEqual(loaders.map(({ index, source }) => ({ index, source })),
    [{ index: 3, source: "page" }, { index: 2, source: "held-test" }]);
});

test("an open media request of an earlier viewing names no fragment of the stream", async () => {
  const track = trackOf("video", VIDEO, { heldTestIndex: 1 });
  const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("IDLE") },
    open: [request(segmentPath(VIDEO, 3, "?generation=1"), { releasedAgeMs: 500 })] }),
  { tracks: [track], generation: 2 });
  assert.equal(loaders[0].index, 1);
  assert.equal(loaders[0].source, "held-test");
});

test("an open request for one fragment and an sn naming another is the page contradicting itself: neither is chosen",
  async () => {
    const { loaders, demand } = await demandWithLoader(demandReport({
      streams: { video: stream("FRAG_LOADING", 2, 500) }, open: [request(segmentPath(VIDEO, 1), { releasedAgeMs: 500 })] }));
    assert.equal(loaders[0].unavailable.detail, "loader-disagrees");
    assert.equal(loaders[0].unavailable.pageSn, 2);
    assert.equal(loaders[0].unavailable.openIndex, 1);
    assert.equal(loaders[0].index, undefined);
    assert.equal(demand.unavailable.reason, "request-release-unavailable");
    assert.equal(demand.unavailable.detail, "loader-disagrees");
    assert.equal(demand.unavailable.pageSn, 2);
    assert.equal(demand.unavailable.openIndex, 1);
    assert.deepEqual(demand.jobs, []);
  });

test("an open request for one fragment and an sn naming a lower one is the page contradicting itself too", async () => {
  const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 1, 500) },
    open: [request(segmentPath(VIDEO, 2), { releasedAgeMs: 500 })] }));
  assert.equal(loaders[0].unavailable.detail, "loader-disagrees");
  assert.equal(loaders[0].unavailable.pageSn, 1);
  assert.equal(loaders[0].unavailable.openIndex, 2);
});

test("the next request is open while the stream reports the previous fragment parsed: the open request names it",
  async () => {
    for (const state of ["PARSING", "PARSED"]) {
      const { loaders, demand } = await demandWithLoader(demandReport({ streams: { video: stream(state, 1) },
        open: [request(segmentPath(VIDEO, 2), { releasedAgeMs: 500 })] }));
      assert.equal(loaders[0].index, 2, state);
      assert.equal(loaders[0].source, "page", state);
      assert.equal(demand.unavailable, null, state);
      assert.deepEqual(mediaJobs(demand).map(item => item.segment), [2], state);
    }
  });

test("a stream that is loading with no sn and no open request names no fragment: the held test's reading stands",
  async () => {
    const track = trackOf("video", VIDEO, { heldTestIndex: 1 });
    const { loaders } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", null, 500) } }),
      { tracks: [track] });
    assert.equal(loaders[0].index, 1);
    assert.equal(loaders[0].source, "held-test");
  });

test("a loader one fragment ahead of the held test is the required fragment: released 0.5 s ago, nothing below it scheduled",
  async () => {
    const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 1, 500) },
      open: [request(segmentPath(VIDEO, 1), { releasedAgeMs: 500 })] }));
    assert.equal(demand.unavailable, null);
    const jobs = mediaJobs(demand);
    assert.deepEqual(jobs.map(item => item.segment), [1]);
    assert.equal(jobs[0].sizeBits, 80);
    assert.deepEqual(jobs[0].release, { kind: "released", at: -0.5 });
  });

test("a fragment the page names is pending though the held test counts it held: the 5 bytes received leave 40 bits",
  async () => {
    const track = trackOf("video", VIDEO, { clientRanges: [{ start: 0, end: 20 }] });
    const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 1, 500) },
      open: [request(segmentPath(VIDEO, 1), { releasedAgeMs: 500, receivedBytes: 5 })] }), { tracks: [track] });
    assert.equal(demand.unavailable, null);
    assert.deepEqual(mediaJobs(demand).map(item => [item.segment, item.sizeBits]), [[1, 40]]);
  });

test("a stream that has parsed fragment 1 has no link work for it", async () => {
  const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("PARSED", 1) } }));
  assert.equal(demand.unavailable, null);
  const jobs = mediaJobs(demand);
  assert.deepEqual(jobs.map(item => [item.segment, item.sizeBits, item.delivered]), [[1, 0, true]]);
  assert.equal(demand.summary.jobs.completed, 1);
});

test("a stream loading fragment 1 with no open request has it released at its own age: 0.5 s ago", async () => {
  const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 1, 500) } }));
  assert.equal(demand.unavailable, null);
  const jobs = mediaJobs(demand);
  assert.deepEqual(jobs.map(item => item.segment), [1]);
  assert.equal(jobs[0].sizeBits, 80);
  assert.deepEqual(jobs[0].release, { kind: "released", at: -0.5 });
});

test("an open request for fragment 2 is the required fragment when the stream loads 2, whatever the held test says",
  async () => {
    const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("FRAG_LOADING", 2, 1000) },
      open: [request(segmentPath(VIDEO, 2))] }));
    assert.equal(demand.unavailable, null);
    assert.deepEqual(mediaJobs(demand).map(item => item.segment), [2], "fragments 0 and 1 are not pending");
  });

test("an idle stream below the forward limit asks for the held test's fragment at once", async () => {
  const track = trackOf("video", VIDEO, { heldTestIndex: 1 });
  const { demand } = await demandWithLoader(demandReport({ streams: { video: stream("IDLE") } }),
    { tracks: [track], forwardSeconds: 0 });
  assert.equal(demand.unavailable, null);
  const jobs = mediaJobs(demand);
  assert.deepEqual(jobs.map(item => item.segment), [1]);
  assert.equal(jobs[0].release.kind, "now");
});

/** A job of `demandJobsOf`'s shape for the ordering: 1 s of link work, ready at once. */
const linkJob = (id, release, over = {}) => ({ id, kind: "media", stream: "video", track: "video", order: 0,
  sizeBits: 80, readyAt: 0, release, measured: false, browserSeconds: 0, ...over });

test("a stream's jobs keep their index order when the jobs are put in release order beside a competing job released between them",
  async () => {
    const { inReleaseOrder } = await loadDemand();
    const { scheduleLink } = await import("../../services/viewer/link-schedule.js");
    const jobs = [
      linkJob("media 0", { kind: "released", at: -1 }, { segment: 0 }),
      linkJob("media 1", { kind: "chained", after: "media 0" }, { segment: 1 }),
      linkJob("poll", { kind: "released", at: -0.5 }, { stream: null, kind: "control", competing: true }),
      linkJob("media 2", { kind: "chained", after: "media 1" }, { segment: 2 })];
    const ordered = inReleaseOrder(jobs);
    assert.deepEqual(ordered.map(job => job.id), ["media 0", "poll", "media 1", "media 2"],
      "released jobs by release time, then the rest in the order given");
    assert.deepEqual(ordered.map(job => job.order), [0, 1, 2, 3]);
    const { transfers } = scheduleLink(ordered, { finish: (bits, startAt) => startAt + bits / 80 });
    const at = Object.fromEntries(transfers.map(transfer => [transfer.id, transfer.deliveryAt]));
    assert.ok(at["media 0"] < at["media 1"] && at["media 1"] < at["media 2"], JSON.stringify(at));
    assert.equal(at.poll, 2, "the poll, released after the first fragment, is served when the link is free");
  });

test("jobs released at the same time keep the order they are given, and a job with no reported release comes after every released one",
  async () => {
    const { inReleaseOrder } = await loadDemand();
    const ordered = inReleaseOrder([
      linkJob("now", { kind: "now" }), linkJob("b", { kind: "released", at: -1 }),
      linkJob("a", { kind: "released", at: -1 }), linkJob("early", { kind: "released", at: -2 }),
      linkJob("gated", { kind: "gated" }), linkJob("late", { kind: "released", at: 0.5 })]);
    assert.deepEqual(ordered.map(job => job.id), ["early", "b", "a", "late", "now", "gated"]);
  });

// A stream the page stopped for a seek (torrent-tv/meta#239, field 2026-12-22): its page calls `stopLoad()`, awaits the
// proxy's `/seek` answer and calls `startLoad()`, so its reports carry the new generation and `STOPPED` meanwhile. The
// proxy released nothing for `STOPPED`; now the page states why, and the proxy states when it answered.
const SEEK = "seek-restatement";
const seekStopped = (over = {}) => ({ ...stream("STOPPED"), stoppedFor: SEEK, ...over });

/** As `demandOf`, with the age of the proxy's answer to the viewer's latest `/seek` and of the report. */
async function demandAfterSeek(report, { seekAnsweredAgeMs, receivedAtAgeMs = 0, tracks = [trackOf("video", VIDEO)] } = {}) {
  const { demandJobsOf } = await loadDemand();
  return demandJobsOf({ report, capture: { ...CAPTURE, generation: 0 }, tracks, positionSeconds: 0, generation: 0,
    now: 0, receivedAtAgeMs, ...(seekAnsweredAgeMs === undefined ? {} : { seekAnsweredAgeMs }) });
}

test("a stream stopped for a seek is released when the proxy answered the seek, 0.2 s ago", async () => {
  const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }), { seekAnsweredAgeMs: 200 });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(mediaJobs(demand).map(job => job.release), [{ kind: "released", at: -0.2 }]);
});

test("the stream's fact in the demand carries what the page stopped it for", async () => {
  const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }), { seekAnsweredAgeMs: 200 });
  assert.equal(demand.unavailable, null);
  assert.equal(demand.streams[0].stoppedFor, SEEK);
  assert.equal(demand.streams[0].state, "STOPPED");
  assert.equal(demand.streams[0].sn, null);
});

test("the age of the seek answer is of the forecast, so the age of the page's report is not added to it", async () => {
  const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }),
    { seekAnsweredAgeMs: 200, receivedAtAgeMs: 300 });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(mediaJobs(demand).map(job => job.release), [{ kind: "released", at: -0.2 }]);
});

test("a stream stopped for a seek asks for the fragment the page does not hold, as an idle stream does", async () => {
  const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }),
    { seekAnsweredAgeMs: 200, tracks: [trackOf("video", VIDEO, { clientRanges: [{ start: 0, end: 10 }] })] });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(mediaJobs(demand).map(job => job.segment), [1]);
  assert.equal(demand.streams[0].required, 1);
});

test("a stream stopped for a seek is not held back by the forward limit: the page is about to ask", async () => {
  // 30 s held ahead is the forward limit of the report: an idle stream would be gated, a restating one asks at once.
  const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }),
    { seekAnsweredAgeMs: 200, tracks: [trackOf("video", VIDEO, { clientRanges: [{ start: 0, end: 30 }] })] });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(mediaJobs(demand).map(job => job.release), [{ kind: "released", at: -0.2 }]);
});

test("the soundtrack's stream stopped for a seek is released at the answer, beside a picture that is loading", async () => {
  const demand = await demandAfterSeek(demandReport({
    streams: { video: stream("FRAG_LOADING", 0, 1000), audio: seekStopped() },
    open: [request(segmentPath(VIDEO, 0))] }),
  { seekAnsweredAgeMs: 200, tracks: [trackOf("video", VIDEO), trackOf("audio", AUDIO)] });
  assert.equal(demand.unavailable, null);
  assert.deepEqual(mediaJobs(demand, "audio").map(job => job.release), [{ kind: "released", at: -0.2 }]);
  assert.equal(demand.streams[1].stoppedFor, SEEK);
  assert.equal(demand.streams[0].stoppedFor ?? null, null, "the picture was not stopped");
});

test("a stream stopped without a stated reason stays unavailable, whatever answer the proxy gave a seek", async () => {
  const demand = await demandAfterSeek(demandReport({ streams: { video: stream("STOPPED") } }), { seekAnsweredAgeMs: 200 });
  assert.equal(demand.unavailable.reason, "request-release-unavailable");
  assert.deepEqual(mediaJobs(demand), []);
});

test("a stream stopped for a seek the proxy has no answer of is unavailable, naming the seek answer", async () => {
  for (const seekAnsweredAgeMs of [null, undefined]) {
    const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }), { seekAnsweredAgeMs });
    assert.equal(demand.unavailable?.reason, "request-release-unavailable", String(seekAnsweredAgeMs));
    assert.equal(demand.unavailable?.detail, "seek-answer-unknown", String(seekAnsweredAgeMs));
    assert.deepEqual(mediaJobs(demand), []);
  }
});

test("the page's report keeps a seek restatement on a stopped stream", async () => {
  const { requestDemandSnapshot } = await loadDemand();
  const snapshot = requestDemandSnapshot(demandReport({ streams: { video: seekStopped(), audio: seekStopped() } }));
  assert.equal(snapshot?.streams.video.stoppedFor, SEEK);
  assert.equal(snapshot?.streams.audio.stoppedFor, SEEK);
});

test("a report whose stream states another reason to stop, or a seek restatement on a stream that is not stopped, is refused", async () => {
  const { requestDemandSnapshot } = await loadDemand();
  for (const bad of [
    demandReport({ streams: { video: seekStopped({ stoppedFor: "error" }) } }),
    demandReport({ streams: { video: seekStopped({ stoppedFor: 7 }) } }),
    demandReport({ streams: { audio: seekStopped({ stoppedFor: "error" }) } }),
    demandReport({ streams: { video: { ...stream("IDLE"), stoppedFor: SEEK } } }),
    demandReport({ streams: { audio: { ...stream("FRAG_LOADING", 0, 1000), stoppedFor: SEEK } } })]) {
    assert.equal(requestDemandSnapshot(bad), null, JSON.stringify(bad.streams));
  }
});

test("a stopped stream without a stated reason is kept as before", async () => {
  const { requestDemandSnapshot } = await loadDemand();
  const snapshot = requestDemandSnapshot(demandReport({ streams: { video: stream("STOPPED") } }));
  assert.equal(snapshot?.streams.video.state, "STOPPED");
  assert.equal(snapshot?.streams.video.stoppedFor, undefined);
});

test("a report whose stopped stream states its reason as null is refused: the field is absent or it is the restatement", async () => {
  const { requestDemandSnapshot } = await loadDemand();
  assert.equal(requestDemandSnapshot(demandReport({ streams: { video: seekStopped({ stoppedFor: null }) } })), null);
});

test("an age of the seek answer that is not a finite number is no answer: unavailable, naming the seek answer", async () => {
  for (const seekAnsweredAgeMs of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const demand = await demandAfterSeek(demandReport({ streams: { video: seekStopped() } }), { seekAnsweredAgeMs });
    assert.equal(demand.unavailable?.reason, "request-release-unavailable", String(seekAnsweredAgeMs));
    assert.equal(demand.unavailable?.detail, "seek-answer-unknown", String(seekAnsweredAgeMs));
    assert.deepEqual(mediaJobs(demand), []);
  }
});
