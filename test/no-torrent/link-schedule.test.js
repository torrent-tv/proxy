/**
 * @file The viewer's link as one machine with release dates and precedence
 * (torrent-tv/meta#259): which transfer is delivered when, from readiness,
 * the browser's request release, dependencies and the per-stream chain.
 *
 * The link serves 80 bit/s and every transfer is 10 bytes (80 bits), so one
 * transfer alone takes 1 s. Times are seconds from the forecast snapshot.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { LINK_80_BPS } from "./support/request-demand.js";

const TEN_BYTES = 80;

/** Loaded when a test runs, so that each test, not the file, reports a module that is not there. */
const loadScheduleLink = async () => (await import("../../services/viewer/link-schedule.js")).scheduleLink;

/** A media job; every field a scenario does not name is a one-second, ready, released job. */
function job(id, over = {}) {
  return { id, kind: "media", stream: "video", order: 0, sizeBits: TEN_BYTES, readyAt: 0,
    release: { kind: "released", at: -2 }, measured: false, browserSeconds: 0, ...over };
}

async function schedule(jobs) {
  const { transfers, pageFreeAt } = (await loadScheduleLink())(jobs, LINK_80_BPS);
  return { byId: Object.fromEntries(transfers.map(transfer => [transfer.id, transfer])), transfers, pageFreeAt };
}

const delivered = (byId, id) => byId[id].deliveryAt;

test("a ready audio fragment is delivered before a video fragment that is not produced yet, and both complete at 11 s",
  async () => {
    const { byId } = await schedule([
      job("audio", { stream: "audio", order: 0, readyAt: 1 }),
      job("video", { stream: "video", order: 1, readyAt: 10 })
    ]);
    assert.equal(delivered(byId, "audio"), 2);
    assert.equal(delivered(byId, "video"), 11);
    assert.equal(Math.max(byId.audio.completionAt, byId.video.completionAt), 11);
  });

test("a request released after production delays only its own transfer", async () => {
  const { byId } = await schedule([
    job("audio", { stream: "audio", order: 0, readyAt: 1 }),
    job("video", { stream: "video", order: 1, readyAt: 10, release: { kind: "released", at: 10.5 } })
  ]);
  assert.equal(delivered(byId, "audio"), 2);
  assert.equal(delivered(byId, "video"), 11.5);
});

test("the page's processing queue still serialises measured fragments of both streams", async () => {
  const { byId, pageFreeAt } = await schedule([
    job("a", { stream: "audio", order: 0, measured: true, browserSeconds: 2 }),
    job("v", { stream: "video", order: 1, measured: true, browserSeconds: 2 })
  ]);
  assert.equal(byId.a.completionAt, 3);
  assert.equal(byId.v.completionAt, 5, "delivered at 2, processed after the audio's processing ends at 3");
  assert.equal(pageFreeAt, 5);
});

/** A seeded generator, so a failing case can be replayed. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generatedJobs(random) {
  const count = 2 + Math.floor(random() * 6);
  const streams = ["video", "audio", null];
  const jobs = [];
  for (let index = 0; index < count; index += 1) {
    const stream = streams[Math.floor(random() * streams.length)];
    jobs.push(job(`j${index}`, {
      stream, order: index, sizeBits: 8 * (1 + Math.floor(random() * 20)),
      readyAt: Math.floor(random() * 21) / 2,
      release: { kind: "released", at: Math.floor(random() * 23) / 2 - 3 },
      ...(index > 0 && random() < 0.3 ? { after: [`j${Math.floor(random() * index)}`] } : {})
    }));
  }
  return jobs;
}

test("over generated job sets the link serves by eligibility, never overlaps, never starts early and never idles",
  async () => {
    const random = seeded(259);
    for (let round = 0; round < 200; round += 1) {
      const jobs = generatedJobs(random);
      const { byId, transfers } = await schedule(jobs);
      const where = `round ${round}: ${JSON.stringify(jobs)}`;
      assert.equal(transfers.length, jobs.length, where);
      const eligibility = new Map();
      for (const item of jobs) {
        const previous = jobs.filter(other => other.stream !== null && other.stream === item.stream &&
          other.order < item.order).at(-1);
        const eligibleAt = Math.max(item.readyAt, Math.max(0, item.release.at),
          ...(item.after ?? []).map(id => byId[id].completionAt), previous ? byId[previous.id].completionAt : 0);
        eligibility.set(item.id, [eligibleAt, Math.max(0, item.release.at), item.order]);
      }
      let linkFreeAt = 0;
      let previousKey = null;
      for (const transfer of transfers) {
        const key = eligibility.get(transfer.id);
        assert.equal(transfer.startAt, Math.max(linkFreeAt, key[0]),
          `starts when the link is free and the job eligible, no sooner, no later: ${where}`);
        assert.ok(transfer.startAt >= linkFreeAt, `no overlap on the link: ${where}`);
        if (previousKey) {
          const order = key.findIndex((value, index) => value !== previousKey[index]);
          assert.ok(order === -1 || previousKey[order] < key[order],
            `the smallest eligibility goes first, ties by release then order: ${where}`);
        }
        linkFreeAt = transfer.deliveryAt;
        previousKey = key;
      }
    }
  });

test("a video fragment produced at 0 s but released at 5 s leaves the link to the audio and is delivered at 6 s",
  async () => {
    const { byId } = await schedule([
      job("video", { stream: "video", order: 0, readyAt: 0, release: { kind: "released", at: 5 } }),
      job("audio", { stream: "audio", order: 1, readyAt: 0.5, release: { kind: "released", at: -1 } })
    ]);
    assert.equal(delivered(byId, "audio"), 1.5);
    assert.equal(delivered(byId, "video"), 6);
  });

test("one request is open per stream: the second video fragment starts after the first, behind the audio",
  async () => {
    const { byId } = await schedule([
      job("video-1", { stream: "video", order: 0, release: { kind: "released", at: -1 } }),
      job("video-2", { stream: "video", order: 1, release: { kind: "chained", after: "video-1" } }),
      job("audio", { stream: "audio", order: 2, release: { kind: "released", at: -1 } })
    ]);
    assert.equal(delivered(byId, "video-1"), 1);
    assert.equal(delivered(byId, "audio"), 2);
    assert.equal(delivered(byId, "video-2"), 3);
    assert.ok(byId["video-2"].startAt >= 1, "the second never starts before the first is complete");
  });

test("a job released after the link frees does not hold the link: a later-ready, released job goes first",
  async () => {
    const { byId } = await schedule([
      job("late-release", { stream: "video", order: 0, release: { kind: "released", at: 20 } }),
      job("other", { stream: "audio", order: 1, readyAt: 3, release: { kind: "released", at: 0 } })
    ]);
    assert.equal(delivered(byId, "other"), 4);
    assert.equal(delivered(byId, "late-release"), 21);
  });

test("an init written at the run's opening is delivered at 6 s, its fragment at 9 s, complete at 9 s",
  async () => {
    const { byId } = await schedule([
      job("init", { kind: "init", stream: null, order: 0, readyAt: 5 }),
      job("fragment", { order: 1, readyAt: 8, completeAfter: ["init"] })
    ]);
    assert.equal(delivered(byId, "init"), 6);
    assert.equal(delivered(byId, "fragment"), 9);
    assert.equal(byId.fragment.completionAt, 9);
  });

test("an init readable at 8 s does not serialise the fragment ready at 5 s: fragment 6 s, init 9 s, complete 9 s",
  async () => {
    const { byId } = await schedule([
      job("init", { kind: "init", stream: null, order: 0, readyAt: 8 }),
      job("fragment", { order: 1, readyAt: 5, completeAfter: ["init"] })
    ]);
    assert.equal(delivered(byId, "fragment"), 6);
    assert.equal(delivered(byId, "init"), 9);
    assert.equal(byId.fragment.completionAt, 9, "complete when both are delivered, not 10 s");
  });

test("an init lifted from the first piece shares the link with its fragment, the init first: 9 s and 10 s",
  async () => {
    const { byId } = await schedule([
      job("init", { kind: "init", stream: null, order: 0, readyAt: 8 }),
      job("fragment", { order: 1, readyAt: 8, completeAfter: ["init"] })
    ]);
    assert.equal(delivered(byId, "init"), 9);
    assert.equal(delivered(byId, "fragment"), 10);
    assert.equal(byId.fragment.completionAt, 10);
  });

test("a fragment waits for the playlist it depends on: playlist 1 s, fragment 2 s", async () => {
  const { byId } = await schedule([
    job("playlist", { kind: "playlist", stream: null, order: 0, release: { kind: "released", at: -0.5 } }),
    job("fragment", { order: 1, after: ["playlist"], release: { kind: "dependency", after: "playlist" } })
  ]);
  assert.equal(delivered(byId, "playlist"), 1);
  assert.equal(delivered(byId, "fragment"), 2);
});

test("a fragment that depends on a playlist is not served before the playlist completes, even when the link is idle",
  async () => {
    const { byId } = await schedule([
      job("playlist", { kind: "playlist", stream: null, order: 0, readyAt: 4, release: { kind: "released", at: -1 } }),
      job("fragment", { order: 1, readyAt: 0, after: ["playlist"], release: { kind: "dependency", after: "playlist" } })
    ]);
    assert.equal(byId.fragment.startAt, 5);
    assert.equal(delivered(byId, "fragment"), 6);
  });

test("a job released as a dependency of another job waits for that job's completion",
  async () => {
    const { byId } = await schedule([
      job("playlist", { kind: "playlist", stream: null, order: 0, readyAt: 4, release: { kind: "released", at: -1 } }),
      job("fragment", { stream: "audio", order: 1, readyAt: 0, release: { kind: "dependency", after: "playlist" } })
    ]);
    assert.equal(byId.fragment.startAt, 5);
    assert.equal(delivered(byId, "fragment"), 6);
  });

test("a probe in flight takes the link before the fragment: probe 1 s, fragment 2 s", async () => {
  const { byId } = await schedule([
    job("probe", { kind: "probe", stream: null, order: 0, release: { kind: "released", at: -1.5 } }),
    job("fragment", { order: 1, release: { kind: "released", at: -1 } })
  ]);
  assert.equal(delivered(byId, "probe"), 1);
  assert.equal(delivered(byId, "fragment"), 2);
});

test("a control request on the second channel shares the capacity: probe 1 s, control 2 s, fragment 3 s",
  async () => {
    const { byId } = await schedule([
      job("probe", { kind: "probe", stream: null, order: 0, link: "media", release: { kind: "released", at: -1.5 } }),
      job("control", { kind: "control", stream: null, order: 1, link: "control", release: { kind: "released", at: -1.2 } }),
      job("fragment", { order: 2, release: { kind: "released", at: -1 } })
    ]);
    assert.equal(delivered(byId, "probe"), 1);
    assert.equal(delivered(byId, "control"), 2);
    assert.equal(delivered(byId, "fragment"), 3);
  });

test("a job that depends on itself, on an unknown job or in a cycle is a programming error and throws",
  async () => {
    const scheduleLink = await loadScheduleLink();
    assert.throws(() => scheduleLink([job("a", { after: ["a"] })], LINK_80_BPS));
    assert.throws(() => scheduleLink([job("a", { after: ["missing"] })], LINK_80_BPS));
    assert.throws(() => scheduleLink([
      job("a", { stream: null, after: ["b"] }), job("b", { stream: null, order: 1, after: ["a"] })
    ], LINK_80_BPS));
  });

test("an audio tail is chained after its own near fragment, not after the video's: 1, 3, 11, 13 s",
  async () => {
    const { byId } = await schedule([
      job("audio-near", { stream: "audio", order: 0, readyAt: 0 }),
      job("video-near", { stream: "video", order: 1, readyAt: 10 }),
      job("audio-tail", { stream: "audio", order: 2, sizeBits: 160, readyAt: 0,
        release: { kind: "chained", after: "audio-near" } }),
      job("video-tail", { stream: "video", order: 3, sizeBits: 160, readyAt: 0,
        release: { kind: "chained", after: "video-near" } })
    ]);
    assert.equal(delivered(byId, "audio-near"), 1);
    assert.equal(delivered(byId, "audio-tail"), 3);
    assert.equal(delivered(byId, "video-near"), 11);
    assert.equal(delivered(byId, "video-tail"), 13);
  });

test("across the near and tail boundary a stream's jobs start in order, each after the previous is complete",
  async () => {
    const { byId } = await schedule([
      job("near-1", { order: 0, readyAt: 2 }),
      job("near-2", { order: 1, release: { kind: "chained", after: "near-1" } }),
      job("tail", { order: 2, readyAt: 0, release: { kind: "chained", after: "near-2" } }),
      job("other", { stream: "audio", order: 3, readyAt: 0 })
    ]);
    assert.ok(byId["near-2"].startAt >= byId["near-1"].completionAt);
    assert.ok(byId.tail.startAt >= byId["near-2"].completionAt);
    assert.equal(delivered(byId, "tail"), 5, "the audio fills the link at 0 s to 1 s, the video chain runs 2 s to 5 s");
  });

// ---------------------------------------------------------------------------------------------------------------
// When each transfer entered the page, and its place in the page's queue (torrent-tv/meta#263, design section 3)
// ---------------------------------------------------------------------------------------------------------------

/** The ids in the order the page takes them. */
const placesOf = transfers => [...transfers].sort((left, right) => left.pageOrder - right.pageOrder).map(({ id }) => id);

test("a measured transfer enters the page when it is delivered, not when the page has processed it",
  async () => {
    const { byId, transfers } = await schedule([
      job("a", { stream: "audio", order: 0, measured: true, browserSeconds: 2 }),
      job("v", { stream: "video", order: 1, measured: true, browserSeconds: 2 })
    ]);
    assert.deepEqual([byId.a.enteredPageAt, byId.v.enteredPageAt], [1, 2]);
    assert.deepEqual(placesOf(transfers), ["a", "v"]);
  });

test("a transfer that waits for an init takes its place in the page's queue when the init is there",
  async () => {
    // The link serves the fragment from 5 to 6 s, the other stream's from 6 to 7 s and the init from 8 to 9 s.
    const { byId } = await schedule([
      job("init", { kind: "init", stream: null, order: 0, readyAt: 8 }),
      job("fragment", { order: 1, readyAt: 5, completeAfter: ["init"], measured: true, browserSeconds: 1 }),
      job("other", { stream: "audio", order: 2, readyAt: 6, measured: true, browserSeconds: 1 })
    ]);
    assert.deepEqual([byId.other.enteredPageAt, byId.fragment.enteredPageAt], [7, 9]);
    assert.ok(byId.other.pageOrder < byId.fragment.pageOrder, "the one that waited is behind");
  });

test("two transfers that enter the page at the same moment are placed by the order the link takes them in",
  async () => {
    for (const [first, second] of [["audio", "video"], ["video", "audio"]]) {
      const { byId, transfers } = await schedule([
        job(first, { stream: first, order: 0, sizeBits: 0, release: { kind: "released", at: -2 } }),
        job(second, { stream: second, order: 1, sizeBits: 0, release: { kind: "released", at: -1 } })
      ]);
      assert.deepEqual([byId[first].enteredPageAt, byId[second].enteredPageAt], [0, 0]);
      assert.deepEqual(placesOf(transfers), [first, second]);
    }
  });

test("every transfer, measured or not, has the moment it entered the page and a whole place of its own in the queue",
  async () => {
    const random = seeded(263);
    for (let round = 0; round < 50; round += 1) {
      const jobs = generatedJobs(random);
      const { transfers } = await schedule(jobs);
      const where = `round ${round}: ${JSON.stringify(jobs)}`;
      assert.ok(transfers.every(({ pageOrder }) => Number.isInteger(pageOrder)), where);
      assert.equal(new Set(transfers.map(({ pageOrder }) => pageOrder)).size, jobs.length, where);
      assert.deepEqual(transfers.map(({ enteredPageAt }) => enteredPageAt),
        transfers.map(({ deliveryAt }) => deliveryAt), where);
      // Nothing here waits for another transfer to complete, so the page takes them as the link serves them.
      assert.deepEqual(placesOf(transfers), transfers.map(({ id }) => id), where);
    }
  });

// ---------------------------------------------------------------------------------------------------------------
// The latest eligibility among the link's choices when a transfer entered the page (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

const decided = byId => Object.fromEntries(Object.entries(byId).map(([id, { decidedAt }]) => [id, decidedAt]));

test("a transfer is decided when the last of the link's choices up to its entry became eligible, not when it is served",
  async () => {
    const { byId } = await schedule([
      job("audio", { stream: "audio", order: 0 }),
      job("video", { stream: "video", order: 1 }),
      job("later", { stream: null, order: 2, readyAt: 7 })
    ]);
    assert.equal(byId.video.startAt, 1);
    assert.deepEqual(decided(byId), { audio: 0, video: 0, later: 7 });
  });

test("a fragment that waits for its init is decided with the init, and one the page took before it is not",
  async () => {
    // The link serves the fragment from 5 to 6 s, the other stream's from 6 to 7 s and the init from 8 to 9 s.
    const { byId } = await schedule([
      job("init", { kind: "init", stream: null, order: 0, readyAt: 8 }),
      job("fragment", { order: 1, readyAt: 5, completeAfter: ["init"], measured: true, browserSeconds: 1 }),
      job("other", { stream: "audio", order: 2, readyAt: 6, measured: true, browserSeconds: 1 })
    ]);
    assert.deepEqual(decided(byId), { init: 8, fragment: 8, other: 6 });
  });

test("a gated transfer that was eligible first is decided with the ones the link chose before it",
  async () => {
    const { byId } = await schedule([
      job("gated", { stream: "audio", order: 0, release: { kind: "gated" } }),
      job("video", { stream: "video", order: 1, readyAt: 5 })
    ]);
    assert.deepEqual(decided(byId), { video: 5, gated: 5 });
  });

test("a transfer is eligible when its release and what its start waits for are done, though it was ready before",
  async () => {
    // The first is delivered at 1 s and processed until 5 s.
    const { byId } = await schedule([
      job("first", { stream: null, order: 0, measured: true, browserSeconds: 4 }),
      job("dependent", { stream: null, order: 1, after: ["first"] }),
      job("released", { stream: null, order: 2, release: { kind: "released", at: 7 } })
    ]);
    assert.deepEqual(decided(byId), { first: 0, dependent: 5, released: 7 });
  });

test("a gated transfer's own eligibility is among the choices it is decided by", async () => {
  const { byId } = await schedule([
    job("video", { stream: "video", order: 0 }),
    job("gated", { stream: "audio", order: 1, readyAt: 7, release: { kind: "gated" } })
  ]);
  assert.deepEqual(decided(byId), { video: 0, gated: 7 });
});

// ---------------------------------------------------------------------------------------------------------------
// The jobs of the link share one replay of its transfers (torrent-tv/meta#263)
// ---------------------------------------------------------------------------------------------------------------

/**
 * The link of 40 bytes in 2 s and then 10 bytes in 0.1 s, as the time `bytes` take from its newest moment back, and a
 * `finish` that records the bits and the bits served before them.
 */
function replayedLink() {
  const calls = [];
  const secondsOf = bytes => bytes <= 10 ? bytes / 100 : 0.1 + (bytes - 10) / 20;
  return { calls, finish: (bits, startAt, before = 0) => {
    calls.push([bits, before]);
    return startAt + secondsOf((before + bits) / 8) - secondsOf(before / 8);
  } };
}

test("cutting the work into pieces does not make it faster: each job takes its bytes after those served before it",
  async () => {
    const link = replayedLink();

    const { transfers, servedBits } = (await loadScheduleLink())([
      job("first", { stream: "video", order: 0 }), job("second", { stream: "audio", order: 1 })], link);

    const byId = Object.fromEntries(transfers.map(transfer => [transfer.id, transfer]));
    assert.ok(Math.abs(delivered(byId, "first") - 0.1) < 1e-9, `${delivered(byId, "first")}`);
    assert.ok(Math.abs(delivered(byId, "second") - 0.6) < 1e-9, `${delivered(byId, "second")}`);
    assert.equal(servedBits, 160);
  });

test("the bits served are counted in the order the link serves the jobs, a transfer already done adding none",
  async () => {
    const link = replayedLink();

    const { servedBits } = (await loadScheduleLink())([
      job("later", { stream: null, order: 0, sizeBits: 240, release: { kind: "gated" } }),
      job("held", { stream: null, order: 1, sizeBits: 0 }),
      job("second", { stream: null, order: 3, sizeBits: 160, readyAt: 5 }),
      job("first", { stream: null, order: 2 })
    ], link);

    assert.deepEqual(link.calls, [[80, 0], [160, 80], [240, 240]]);
    assert.equal(servedBits, 480);
  });

test("a schedule with no job has served no bits", async () => {
  assert.equal((await loadScheduleLink())([], replayedLink()).servedBits, 0);
});

test("two jobs on the replay of the link's transfers are delivered at 0.1 and 0.6 s", async () => {
  const { replayCurve } = await import("../../services/viewer/link-transfers.js");
  const link = replayCurve([{ startedAt: 0, endedAt: 2000, bytes: 40, open: false },
    { startedAt: 2000, endedAt: 2100, bytes: 10, open: false }]);

  const { transfers } = (await loadScheduleLink())([
    job("first", { stream: "video", order: 0 }), job("second", { stream: "audio", order: 1 })], link);

  assert.deepEqual(transfers.map(({ deliveryAt }) => Math.round(deliveryAt * 1e6) / 1e6), [0.1, 0.6]);
});
