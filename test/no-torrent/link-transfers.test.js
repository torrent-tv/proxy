/**
 * @file The media transfers on a viewer's link and the price of its next bytes (torrent-tv/meta#263): which transfers a
 * report's fragment samples and open requests leave kept, and the time the last bytes of that size took. Times are the
 * page's, in milliseconds. Plain values; nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { request } from "./support/request-demand.js";

/** The module under test, loaded when a test runs so that one missing file fails each test on its own. */
const linkTransfers = () => import("../../services/viewer/link-transfers.js");

/** A finished transfer. */
const K = (startedAt, endedAt, bytes) => ({ startedAt, endedAt, bytes, open: false });
/** A transfer of a request still open. */
const O = (startedAt, endedAt, bytes) => ({ startedAt, endedAt, bytes, open: true });

const near = (actual, expected, within = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} against ${expected}`);

/** The seconds `bytes` take on the link of `transfers`, from the start of the clock. */
async function priceOf(transfers, bytes) {
  const { replayCurve } = await linkTransfers();
  return replayCurve(transfers).finish(bytes * 8, 0);
}

// ---------------------------------------------------------------------------------------------------------------
// The next bytes take as long as the last ones
// ---------------------------------------------------------------------------------------------------------------

test("a large slow transfer prices the bytes that a small fast one after it does not hold",
  async () => {
    const transfers = [K(0, 13_624, 14_720_457), K(13_700, 13_729, 168_817)];

    near(await priceOf(transfers, 93_183_784 / 8), 10.653, 0.001);
  });

test("the open transfer prices the bytes that are still to come", async () => {
  const { replayCurve } = await linkTransfers();
  const curve = replayCurve([K(0, 3341, 3_065_240), K(5413, 5583, 169_005), O(7860, 42_360, 12_998_758)]);

  const first = curve.finish(189_684 * 8, 0);
  const second = curve.finish(11_647_973 * 8, first, 189_684 * 8);

  near(first, 0.503, 0.001);
  near(second, 31.418, 0.001);
});

test("without the open transfer the same bytes are priced at the rate of the finished ones",
  async () => {
    const transfers = [K(0, 3341, 3_065_240), K(5413, 5583, 169_005)];

    near(await priceOf(transfers, 189_684 + 11_647_973), 12.851, 0.001);
  });

test("time that two transfers share counts once, and bytes past the kept ones take the overall rate",
  async () => {
    // The second is inside the first.
    const transfers = [K(0, 4000, 4_000_000), K(1000, 2000, 1_000_000)];

    near(await priceOf(transfers, 3_000_000), 2.5);
    near(await priceOf(transfers, 5_000_000), 4);
    near(await priceOf(transfers, 10_000_000), 8);
  });

test("transfers that overlap in part share that part of the time, whatever order they are given in",
  async () => {
    const transfers = [K(1000, 3000, 1000), K(0, 2000, 1000)];

    for (const [bytes, seconds] of [[500, 1], [1500, 2], [2000, 3], [4000, 6]]) {
      near(await priceOf(transfers, bytes), seconds);
    }
    near(await priceOf([...transfers].reverse(), 1500), 2);
  });

test("two transfers over the same time bring their bytes together", async () => {
  near(await priceOf([K(0, 2000, 1000), K(0, 2000, 1000)], 1000), 1);
});

test("time with nothing on the link between two transfers is not counted", async () => {
  const transfers = [K(0, 1000, 100), K(50_000, 51_000, 100)];

  near(await priceOf(transfers, 150), 1.5);
  near(await priceOf(transfers, 200), 2);
});

test("a stretch that brought no bytes counts as time the link was busy", async () => {
  const transfers = [K(0, 1000, 10), O(1000, 2000, 0)];

  near(await priceOf(transfers, 1), 1.1);
  near(await priceOf(transfers, 10), 2);
});

test("no transfers, no bytes in any or none longer than 0 ms give no curve", async () => {
  const { replayCurve } = await linkTransfers();

  assert.equal(replayCurve([]), null);
  assert.equal(replayCurve([K(0, 1000, 0), O(1000, 2000, 0)]), null);
  assert.equal(replayCurve([K(5000, 5000, 100)]), null);
});

test("a transfer of 0 ms among others leaves the price a finite time", async () => {
  const seconds = await priceOf([K(0, 1000, 10), K(2000, 2000, 5)], 10);

  assert.ok(Number.isFinite(seconds) && seconds >= 0, `${seconds}`);
});

test("a transfer of 0 ms inside another leaves its price, and is still one of the transfers read", async () => {
  const { replayCurve } = await linkTransfers();
  const curve = replayCurve([K(0, 1000, 10), K(500, 500, 5)]);

  near(curve.finish(10 * 8, 0), 1);
  assert.deepEqual(curve.replayOf(80), { transfers: 2, open: 0, heldBytes: 15, busySeconds: 1, scheduledBytes: 10,
    scheduledSeconds: 1 });
});

test("bytes that have been covered are not priced with the time before them that brought nothing", async () => {
  // Exactly the bytes kept, with an older stretch that brought none.
  near(await priceOf([O(0, 1000, 0), K(1000, 2000, 10)], 10), 1);
  // Exactly the bytes of the newest transfer, with a stretch of none and another transfer before it.
  near(await priceOf([K(0, 1000, 10), O(1000, 2000, 0), K(2000, 3000, 10)], 10), 1);
});

test("rates that do not add up to 0 in floating point leave no rate to a stretch that brought nothing", async () => {
  // 10/1000 + 20/1000 - 10/1000 - 20/1000 is below 0: over 100 s it would take back from the bytes covered.
  const transfers = [K(-1000, 0, 5), O(0, 101_000, 0), K(100_000, 101_000, 10), K(100_000, 101_000, 20)];

  near(await priceOf(transfers, 30), 1);
});

test("a price starts no earlier than the snapshot and no bytes take no time", async () => {
  const { replayCurve } = await linkTransfers();
  const curve = replayCurve([K(0, 4000, 4_000_000), K(1000, 2000, 1_000_000)]);

  near(curve.finish(3_000_000 * 8, -2), 2.5);
  near(curve.finish(3_000_000 * 8, 7), 9.5);
  near(curve.finish(0, 7), 7);
});

test("bytes after some already served take the time of all of them less the time of those before",
  async () => {
    const { replayCurve } = await linkTransfers();
    const curve = replayCurve([K(0, 4000, 4_000_000), K(1000, 2000, 1_000_000)]);

    near(curve.finish(1_000_000 * 8, 3, 2_000_000 * 8), 3.5);
    // Both before and after the kept bytes: 5,000,000 take 4 s and 2,000,000 more take 1.6 s at the overall rate.
    near(curve.finish(2_000_000 * 8, 0, 5_000_000 * 8), 1.6);
  });

// ---------------------------------------------------------------------------------------------------------------
// The transfers kept: the page's fragment samples
// ---------------------------------------------------------------------------------------------------------------

/** One fragment sample as `Viewer` keeps it: the ages of its events are counted back from the report's moment. */
function sampleOf(snapshotAt, { from, to, bytes, id = "fragment" }) {
  const age = at => at === null ? null : snapshotAt - at;
  const ended = age(to) ?? 0;
  return { bytes, elapsedMs: 20, ageMs: ended, fragmentId: id, fragmentSequence: 0, partIndex: null,
    fragmentStartSeconds: 0, parseElapsedMs: 5, bufferingElapsedMs: null, bufferingAgeMs: null,
    eventAgesMs: { loadStart: age(from), loadFirstByte: age(from), loadEnd: age(to), parseStart: age(to),
      parseEnd: age(to), bufferingStart: null, bufferingEnd: null } };
}

/**
 * The kept media transfers after one report's `fragmentService`: per track the totals count `operations` since the
 * page's epoch began, the samples are those of the last 30 s, oldest first.
 */
function fragments(kept, snapshotAt, { video = [], audio = [], init = [], operations, audioOperations,
  clockEpoch = 1, epoch = "epoch-one" } = {}) {
  const total = (specs, count = specs.length) => ({ bytes: specs.reduce((sum, { bytes }) => sum + bytes, 0),
    elapsedMs: 20 * count, operations: count, samples: specs.map(spec => sampleOf(snapshotAt, spec)) });
  kept.noteFragments({ clockEpoch, epoch, snapshotAt, service: {
    video: { init: total(init), media: total(video, operations) },
    audio: { init: total([]), media: total(audio, audioOperations) } } });
}

/** The page's requests of one report, of the page's reporter `epoch`. */
function requests(kept, snapshotAt, { open = [], closed = [], clockEpoch = 1, epoch = "reporter-one" } = {}) {
  kept.noteRequests({ clockEpoch, epoch, snapshotAt, open, closed });
}

/** The kept transfers, earliest end first. */
const read = kept => kept.readings().map(({ startedAt, endedAt, bytes, open }) => ({ startedAt, endedAt, bytes, open }))
  .sort((left, right) => left.endedAt - right.endedAt || left.startedAt - right.startedAt);

async function linkOfNothing() {
  const { LinkTransfers } = await linkTransfers();
  return new LinkTransfers();
}

const FIRST = { from: 2000, to: 4000, bytes: 100, id: "first" };
const SECOND = { from: 5000, to: 6000, bytes: 200, id: "second" };
const THIRD = { from: 7000, to: 9000, bytes: 300, id: "third" };

test("repeated samples are kept once, and a lost report is made good by the next", async () => {
  const kept = await linkOfNothing();

  fragments(kept, 10_000, { video: [FIRST] });
  fragments(kept, 10_000, { video: [FIRST] });
  fragments(kept, 11_500, { video: [FIRST] });
  fragments(kept, 13_000, { video: [FIRST, SECOND, THIRD] });
  fragments(kept, 14_500, { video: [FIRST, SECOND, THIRD] });

  assert.deepEqual(read(kept), [K(2000, 4000, 100), K(5000, 6000, 200), K(7000, 9000, 300)]);
});

test("the first report of a page epoch keeps every sample it has, though the page counts more",
  async () => {
    const kept = await linkOfNothing();

    fragments(kept, 10_000, { video: [FIRST, SECOND], operations: 40 });

    assert.deepEqual(read(kept), [K(2000, 4000, 100), K(5000, 6000, 200)]);
  });

test("the fragments of both tracks are kept, and init segments are not", async () => {
  const kept = await linkOfNothing();

  fragments(kept, 10_000, { video: [FIRST], audio: [SECOND], init: [THIRD] });

  assert.deepEqual(read(kept), [K(2000, 4000, 100), K(5000, 6000, 200)]);
});

test("a sample without both times, or with no time between them, is not kept and is not taken again",
  async () => {
    const kept = await linkOfNothing();
    const noFirstByte = { from: null, to: 6000, bytes: 201, id: "no-first-byte" };
    const noEnd = { from: 6000, to: null, bytes: 202, id: "no-end" };
    const atOnce = { from: 6500, to: 6500, bytes: 203, id: "at-once" };
    const backwards = { from: 6900, to: 6800, bytes: 204, id: "backwards" };

    fragments(kept, 10_000, { video: [FIRST] });
    fragments(kept, 11_500, { video: [FIRST, noFirstByte, noEnd, atOnce, backwards, THIRD] });

    assert.deepEqual(read(kept), [K(2000, 4000, 100), K(7000, 9000, 300)]);
  });

test("a new page epoch on the same clock adds its samples and keeps the earlier ones", async () => {
  const kept = await linkOfNothing();
  fragments(kept, 10_000, { video: [FIRST, SECOND] });

  fragments(kept, 13_000, { video: [THIRD], epoch: "epoch-two" });

  assert.deepEqual(read(kept), [K(2000, 4000, 100), K(5000, 6000, 200), K(7000, 9000, 300)]);
});

test("a report of another page clock keeps only the transfers of that clock", async () => {
  const kept = await linkOfNothing();
  fragments(kept, 10_000, { video: [FIRST, SECOND] });
  requests(kept, 10_000, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 10 })] });
  requests(kept, 11_500, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 60 })] });

  fragments(kept, 3000, { video: [{ from: 1000, to: 2000, bytes: 400, id: "reloaded" }], clockEpoch: 2 });
  requests(kept, 3000, { clockEpoch: 2 });

  assert.deepEqual(read(kept), [K(1000, 2000, 400)]);
});

test("a report that states no page clock adds nothing and lets nothing go", async () => {
  const kept = await linkOfNothing();
  fragments(kept, 10_000, { video: [FIRST] });
  requests(kept, 10_000, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 10 })] });
  requests(kept, 11_500, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 60 })] });

  fragments(kept, 13_000, { video: [FIRST, SECOND], clockEpoch: null });
  requests(kept, 13_000, { clockEpoch: null });

  assert.deepEqual(read(kept), [K(2000, 4000, 100), O(10_000, 11_500, 50)]);
});

test("a report that states no page clock lets nothing go though another reporter made it", async () => {
  const kept = await linkOfNothing();
  requests(kept, 10_000, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 10 })] });
  requests(kept, 11_500, { open: [request("/transcode/s/segment-00002.mp4", { receivedBytes: 60 })] });

  requests(kept, 13_000, { clockEpoch: null, epoch: "reporter-two" });

  assert.deepEqual(read(kept), [O(10_000, 11_500, 50)]);
});

test("fragments of another page clock let the open requests of the earlier one go", async () => {
  const kept = await openFragment();

  fragments(kept, 3000, { video: [{ from: 1000, to: 2000, bytes: 400, id: "reloaded" }], clockEpoch: 2 });

  assert.deepEqual(read(kept), [K(1000, 2000, 400)]);
});

test("what a reader does with the transfers it was given leaves the kept ones as they were", async () => {
  const kept = await linkOfNothing();
  fragments(kept, 10_000, { video: [FIRST] });

  for (const transfer of kept.readings()) transfer.bytes = 0;

  assert.deepEqual(read(kept), [K(2000, 4000, 100)]);
});

test("the 256 transfers that ended last are kept", async () => {
  const { MAX_TRANSFERS } = await linkTransfers();
  const kept = await linkOfNothing();
  const numbered = index => ({ from: 1000 + index * 10, to: 1005 + index * 10, bytes: 100 + index, id: `n-${index}` });
  const all = Array.from({ length: 256 }, (_, index) => numbered(index));
  assert.equal(MAX_TRANSFERS, 256);
  fragments(kept, 10_000, { video: all });
  assert.equal(read(kept).length, 256);

  fragments(kept, 11_500, { video: [...all, numbered(256)] });

  const after = read(kept);
  assert.equal(after.length, 256);
  assert.deepEqual([after[0], after.at(-1)], [K(1010, 1015, 101), K(3560, 3565, 356)]);

  // One that ended before all of the kept ones is the one that goes, though it came last.
  fragments(kept, 13_000, { video: [...all, numbered(256)], audio: [{ from: 100, to: 200, bytes: 7, id: "old" }] });
  assert.deepEqual(read(kept), after);
});

// ---------------------------------------------------------------------------------------------------------------
// The transfers kept: the page's open requests
// ---------------------------------------------------------------------------------------------------------------

const PATH = "/transcode/s/segment-00001.mp4";
const at = (receivedBytes, path = PATH, extra = {}) => request(path, { receivedBytes, ...extra });
const ended = (outcome, receivedBytes = 700, path = PATH) => request(path,
  { receivedBytes, outcome, closedAgeMs: 100 });

/** The open request of the specification: nothing at 20,000, 100 bytes at 21,500 and 700 at 24,500. */
async function openFragment() {
  const kept = await linkOfNothing();
  requests(kept, 20_000, { open: [at(0)] });
  requests(kept, 21_500, { open: [at(100)] });
  requests(kept, 24_500, { open: [at(700)] });
  return kept;
}

test("an open media request is kept from the first report with bytes of it, with the bytes that came after",
  async () => {
    const kept = await openFragment();

    assert.deepEqual(read(kept), [O(21_500, 24_500, 600)]);
  });

test("the stretch of an open request still begins at its first bytes after several reports", async () => {
  const kept = await openFragment();

  requests(kept, 26_000, { open: [at(900)] });
  requests(kept, 27_500, { open: [at(1000)] });

  assert.deepEqual(read(kept), [O(21_500, 27_500, 900)]);
});

test("a request with no byte is not on the link yet, and the first report with bytes keeps nothing of it",
  async () => {
    const kept = await linkOfNothing();

    requests(kept, 20_000, { open: [at(0)] });
    assert.deepEqual(read(kept), []);
    requests(kept, 21_500, { open: [at(100)] });

    assert.deepEqual(read(kept), []);
  });

test("a stretch in which an open request brought nothing new is kept as busy time", async () => {
  const kept = await linkOfNothing();

  requests(kept, 21_500, { open: [at(100)] });
  requests(kept, 24_500, { open: [at(100)] });

  assert.deepEqual(read(kept), [O(21_500, 24_500, 0)]);
});

test("when the open request completes, its fragment's sample stands in its place", async () => {
  const kept = await openFragment();

  fragments(kept, 26_000, { video: [{ from: 20_500, to: 25_000, bytes: 800, id: "done" }] });
  requests(kept, 26_000, { closed: [ended("completed", 800)] });

  assert.deepEqual(read(kept), [K(20_500, 25_000, 800)]);
});

test("a report between the completion and the sample has neither, and the sample comes with the next",
  async () => {
    const kept = await openFragment();

    requests(kept, 26_000, { closed: [ended("completed", 800)] });
    assert.deepEqual(read(kept), []);
    fragments(kept, 27_500, { video: [{ from: 20_500, to: 25_000, bytes: 800, id: "done" }] });
    requests(kept, 27_500, { closed: [ended("completed", 800)] });

    assert.deepEqual(read(kept), [K(20_500, 25_000, 800)]);
  });

for (const outcome of ["cancelled", "failed", "replaced"]) {
  test(`an open request that is ${outcome} stays as what was seen of it, once`, async () => {
    const kept = await openFragment();

    requests(kept, 26_000, { closed: [ended(outcome)] });
    requests(kept, 27_500, { closed: [ended(outcome)] });

    assert.deepEqual(read(kept), [K(21_500, 24_500, 600)]);
  });
}

test("every request that one report lists as ended otherwise is kept as seen", async () => {
  const kept = await linkOfNothing();
  const second = "/transcode/s/segment-00002.mp4";
  requests(kept, 20_000, { open: [at(100), at(100, second)] });
  requests(kept, 21_500, { open: [at(300), at(400, second)] });

  requests(kept, 23_000, { closed: [ended("cancelled", 300), ended("failed", 400, second)] });

  assert.deepEqual(read(kept).sort((left, right) => left.bytes - right.bytes),
    [K(20_000, 21_500, 200), K(20_000, 21_500, 300)]);
});

test("a closed request that was never seen open adds nothing of its own", async () => {
  const kept = await linkOfNothing();

  requests(kept, 26_000, { closed: [ended("completed"), ended("cancelled", 500, "/transcode/s/segment-00002.mp4")] });

  assert.deepEqual(read(kept), []);
});

test("a request whose received bytes went down starts again", async () => {
  const kept = await openFragment();

  requests(kept, 26_000, { open: [at(200)] });
  requests(kept, 27_500, { open: [at(500)] });

  assert.deepEqual(read(kept).filter(({ open }) => open), [O(26_000, 27_500, 300)]);
});

test("init segments, playlists, probes and control requests are never kept", async () => {
  const kept = await linkOfNothing();
  const paths = ["/transcode/s/init.mp4", "/transcode/s/index.m3u8", "/api/link-probe?bytes=65536",
    "/api/transcode-sessions/s/progress", "/api/transcode-sessions/s/seek", "/transcode/s/warm", "/api/client-logs"];
  const open = bytes => paths.map(path => at(bytes, path));

  requests(kept, 20_000, { open: open(100) });
  requests(kept, 21_500, { open: open(700) });
  assert.deepEqual(read(kept), []);
  requests(kept, 23_000, { closed: paths.map(path => ended("cancelled", 700, path)) });

  assert.deepEqual(read(kept), []);
});

test("media of the soundtrack, of a quality variant and of a path with a query are kept, each beside the others",
  async () => {
    const kept = await linkOfNothing();
    const paths = ["/transcode/s/a/0/segment-00002.mp4", "/transcode/s/v/720/segment-00002.mp4",
      "/transcode/s/segment-00002.mp4?generation=1"];

    requests(kept, 20_000, { open: paths.map(path => at(100, path)) });
    requests(kept, 21_500, { open: paths.map((path, index) => at(100 + 10 * (index + 1), path)) });

    assert.deepEqual(read(kept).map(({ bytes }) => bytes).sort(), [10, 20, 30]);
  });

test("a request open beside the 256 finished transfers is not counted among them", async () => {
  const kept = await linkOfNothing();
  const all = Array.from({ length: 256 }, (_, index) =>
    ({ from: 1000 + index * 10, to: 1005 + index * 10, bytes: 100, id: `n-${index}` }));
  fragments(kept, 10_000, { video: all });

  requests(kept, 10_000, { open: [at(100)] });
  requests(kept, 11_500, { open: [at(700)] });

  assert.equal(read(kept).length, 257);
});

test("an open request of an earlier page clock does not go on in the new one", async () => {
  const kept = await openFragment();

  requests(kept, 1000, { open: [at(50)], clockEpoch: 2 });
  requests(kept, 2500, { open: [at(80)], clockEpoch: 2 });

  assert.deepEqual(read(kept), [O(1000, 2500, 30)]);
});

// ---------------------------------------------------------------------------------------------------------------
// The page's reporter starts again: it counts its attempts from 1, so one id names two requests
// ---------------------------------------------------------------------------------------------------------------

/** The next reporter of the same page, on the same clock. */
const AGAIN = { epoch: "reporter-two" };

test("an open request of a new reporter does not go on with the stretch seen under the one before",
  async () => {
    const kept = await linkOfNothing();
    requests(kept, 1000, { open: [at(100)] });
    requests(kept, 2500, { open: [at(400)] });

    requests(kept, 62_500, { open: [at(900)], ...AGAIN });
    requests(kept, 64_000, { open: [at(1500)], ...AGAIN });

    assert.deepEqual(read(kept), [O(62_500, 64_000, 600)]);
  });

test("a request that the new reporter's first report lists as cancelled keeps nothing the one before saw",
  async () => {
    const kept = await openFragment();

    requests(kept, 62_500, { closed: [ended("cancelled")], ...AGAIN });

    assert.deepEqual(read(kept), []);
  });

test("of a request cancelled under the new reporter only the new reporter's stretch is kept",
  async () => {
    const kept = await openFragment();
    requests(kept, 62_500, { open: [at(900)], ...AGAIN });
    requests(kept, 64_000, { open: [at(1500)], ...AGAIN });

    requests(kept, 65_500, { closed: [ended("cancelled", 1500)], ...AGAIN });

    assert.deepEqual(read(kept), [K(62_500, 64_000, 600)]);
  });

test("the finished transfers and the stretches already kept stay when the reporter starts again", async () => {
  const kept = await openFragment();
  fragments(kept, 26_000, { video: [FIRST] });
  requests(kept, 26_000, { closed: [ended("cancelled")] });
  const before = read(kept);
  assert.equal(before.length, 2);

  requests(kept, 62_500, AGAIN);

  assert.deepEqual(read(kept), before);
});

test("the epoch of the samples and the epoch of the reporter are counted apart", async () => {
  const kept = await linkOfNothing();
  const report = (snapshotAt, bytes) => {
    fragments(kept, snapshotAt, { video: [FIRST], epoch: "samples" });
    requests(kept, snapshotAt, { open: [at(bytes)] });
  };

  report(20_000, 100);
  report(21_500, 700);

  assert.deepEqual(read(kept), [K(2000, 4000, 100), O(20_000, 21_500, 600)]);
});
