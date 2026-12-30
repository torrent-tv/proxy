/**
 * The ranges all tracks of a piece hold: the answer of the comparison of every pair of ranges, at the work of one walk
 * along each list (torrent-tv/meta#588). No file, no process, no network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "node:inspector/promises";

const counter = new Session();
counter.connect();
await counter.post("Profiler.enable");
// Before the reader is compiled, so that each of its blocks is counted.
await counter.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const { servedPresentationRanges } = await import("../../services/encode/segment-formats/mp4-boxes.js");
test.after(() => counter.disconnect());

const PRODUCT = [new URL("../../services/", import.meta.url).href, new URL("../../utils/", import.meta.url).href];

/** The largest number of times one block of the proxy's code ran while `work` did. */
async function busiestBlock(work) {
  await counter.post("Profiler.takePreciseCoverage");
  work();
  const { result } = await counter.post("Profiler.takePreciseCoverage");
  let most = 0;
  for (const script of result.filter(({ url }) => PRODUCT.some(root => url.startsWith(root)))) {
    for (const { ranges } of script.functions) for (const { count } of ranges) if (count > most) most = count;
  }
  return most;
}

/** What the answer is by definition: every range of what is held so far against every range of the next track. */
function everyPair(tracks) {
  if (tracks.length === 0) return { timescale: null, ranges: [] };
  const divisor = (left, right) => right === 0n ? left : divisor(right, left % right);
  let timescale = 1n;
  for (const track of tracks) timescale = timescale / divisor(timescale, track.timescale) * track.timescale;
  let held = null;
  for (const track of tracks) {
    const factor = timescale / track.timescale;
    const own = track.ranges.map(({ start, end, frame }) => ({ start: start * factor, end: end * factor, frame: frame * factor }));
    if (held === null) {
      held = own;
      continue;
    }
    const common = [];
    for (const left of held) {
      for (const right of own) {
        const start = left.start > right.start ? left.start : right.start;
        const end = left.end < right.end ? left.end : right.end;
        if (end > start) common.push({ start, end, frame: left.frame < right.frame ? left.frame : right.frame });
      }
    }
    held = common;
  }
  return { timescale, ranges: held };
}

// Each is a whole number of hundredths of a second, so ranges of different clocks often begin and end together.
const TIMESCALES = [600n, 1000n, 24_000n, 48_000n, 90_000n];
/** Chosen: the number of generated pieces. */
const PIECES = 3000;

test("the ranges all tracks hold are those of the comparison of every pair, in its order and with its frames", () => {
  let seed = 7;
  const random = below => { seed = (seed * 16807) % 2147483647; return seed % below; };
  const seen = { empty: 0, touching: 0, oneTick: 0, several: 0, clocks: 0 };
  for (let piece = 0; piece < PIECES; piece += 1) {
    const tracks = Array.from({ length: 1 + random(3) }, (_, at) => {
      const timescale = TIMESCALES[random(TIMESCALES.length)];
      const hundredth = timescale / 100n;
      let end = 0n;
      const ranges = Array.from({ length: random(8) }, () => {
        // Touching the one before, one tick after it, or some hundredths after it.
        const gap = [0n, 1n, hundredth * BigInt(1 + random(3))][random(3)];
        const length = random(4) === 0 ? 1n : hundredth * BigInt(1 + random(6));
        if (gap === 0n && end > 0n) seen.touching += 1;
        if (length === 1n) seen.oneTick += 1;
        const start = end + gap;
        end = start + length;
        return { start, end, frame: BigInt(1 + random(5)) };
      });
      if (ranges.length === 0) seen.empty += 1;
      return { id: at + 1, timescale, ranges };
    });
    if (new Set(tracks.map(track => track.timescale)).size > 1) seen.clocks += 1;
    const expected = everyPair(tracks);
    if (expected.ranges.length > 1 && tracks.length > 1) seen.several += 1;
    assert.deepEqual(servedPresentationRanges({ tracks }), expected, `piece ${piece}`);
  }
  for (const [kind, times] of Object.entries(seen)) assert.ok(times > 0, `no generated piece had ${kind}`);
  assert.deepEqual(servedPresentationRanges({ tracks: [] }), everyPair([]));
});

/** Ranges on each side of the counted piece. */
const RANGES = 2000;
/** Chosen: far above the few times one walk passes a range, far below the `RANGES * RANGES` pairs. */
const MOST = 16 * 2 * RANGES;

test("the common ranges of two tracks are found by no more work than their ranges, not their pairs", { timeout: 60_000 }, async () => {
  const track = (id, from) => ({ id, timescale: 1000n, ranges: Array.from({ length: RANGES }, (_, at) =>
    ({ start: BigInt(at * 10 + from), end: BigInt(at * 10 + from + 6), frame: 1n })) });
  const tracks = [track(1, 0), track(2, 3)];
  let served;
  const most = await busiestBlock(() => { served = servedPresentationRanges({ tracks }); });
  assert.equal(served.ranges.length, RANGES);
  assert.ok(most >= RANGES, `the count did not see the walk: ${most}`);
  assert.ok(most <= MOST, `one block of the reading ran ${most} times for two tracks of ${RANGES} ranges`);
});
