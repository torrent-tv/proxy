/**
 * @file The CPU this proxy's FFmpeg processes used between two readings,
 * runs that started or ended between them included (torrent-tv/meta#178).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { encoderCpuBetween } from "../../services/encode/quality/encoder-cpu.js";

const reading = (takenAt, live, endedChildren, startedAt = {}) => ({
  takenAt, endedChildren,
  byPid: new Map(Object.entries(live).map(([pid, seconds]) => [Number(pid), seconds])),
  startedAt: new Map(Object.entries(startedAt).map(([pid, at]) => [Number(pid), at]))
});

test("a run that started and ended between two readings is counted, from the time the kernel kept for it", () => {
  // r41, Home Assistant: a run of one piece between readings 5 s apart, 6.65 s of CPU.
  const before = reading(0, {}, 100.0);
  const after = reading(5_000, {}, 106.65);
  const result = encoderCpuBetween(before, after);
  assert.equal(result.complete, true);
  assert.ok(Math.abs(result.seconds - 6.65) < 1e-9, String(result.seconds));
});

test("each process is counted once: still alive, started since, or ended since", () => {
  const before = reading(0, { 10: 4.0, 11: 2.0 }, 50.0);
  // 10 moved 1.5 s; 11 ended with 3.0 s in all, 1.0 s of it since; 12 started and used 0.7 s.
  const after = reading(5_000, { 10: 5.5, 12: 0.7 }, 53.0, { 12: 2_000 });
  const result = encoderCpuBetween(before, after);
  assert.equal(result.complete, true);
  assert.ok(Math.abs(result.seconds - (1.5 + 1.0 + 0.7)) < 1e-9, String(result.seconds));
});

test("what cannot be told is incomplete, never a measured zero", () => {
  assert.equal(encoderCpuBetween(reading(0, {}, null), reading(5_000, {}, null)), null, "nothing read at all");
  assert.equal(encoderCpuBetween(reading(0, { 10: 4 }, null), reading(5_000, {}, null)).complete, false, "ended, and no ended-children time");
  assert.equal(encoderCpuBetween(reading(0, {}, 50), reading(5_000, { 10: 4 }, 50, { 10: -1 })).complete, false,
    "alive before the first reading and not read in it");
  assert.equal(encoderCpuBetween(reading(0, { 10: 4 }, 50), reading(5_000, {}, 50)).complete, false,
    "gone from the reading without its time arriving in the ended children");
});

test("the last counter of a stopped run and its booked time leave nothing more to count", () => {
  // In binary 121.82 - 100 is 7e-15 less than 21.82: the sum's own rounding, not a missing time.
  const result = encoderCpuBetween(reading(0, { 55: 21.82 }, 100), reading(5_000, {}, 121.82));
  assert.deepEqual(result, { seconds: 0, complete: true, awaitsEnded: false });
});

test("the rounding of a sum over two ended runs is not a missing time", () => {
  // 0.1 + 0.2 is 6e-17 more than 0.3.
  const result = encoderCpuBetween(reading(0, { 10: 0.1, 11: 0.2 }, 0), reading(5_000, {}, 0.3));
  assert.deepEqual(result, { seconds: 0, complete: true, awaitsEnded: false });
});

test("the rounding of a sum over eight ended runs stays within one allowance for each term", () => {
  // The eight counters add up to 9e-14 more than their total of 173.17, over twice `EPSILON` times it.
  const counters = { 10: 39.84, 11: 29.96, 12: 24.76, 13: 17.07, 14: 33.2, 15: 5.49, 16: 4.99, 17: 17.86 };
  const result = encoderCpuBetween(reading(0, counters, 0), reading(5_000, {}, 173.17));
  assert.deepEqual(result, { seconds: 0, complete: true, awaitsEnded: false });
});

test("the rounding grows with the booked time, not with what one interval added to it", () => {
  // In binary 100000.1 - 100000 is 6e-12 more than 0.1.
  const result = encoderCpuBetween(reading(0, { 55: 0.1 }, 100_000), reading(5_000, {}, 100_000.1));
  assert.deepEqual(result, { seconds: 0, complete: true, awaitsEnded: false });
});

for (const [name, booked] of [["not booked at all", 100], ["booked one clock tick short of what was counted", 121.81]]) {
  test(`an ended run ${name} is awaited`, () => {
    const result = encoderCpuBetween(reading(0, { 55: 21.82 }, 100), reading(5_000, {}, booked));
    assert.equal(result.complete, false);
    assert.equal(result.awaitsEnded, true);
  });
}

for (const [name, before, after] of [
  ["on a host that gives no ended-children time", reading(0, { 10: 4 }, null), reading(5_000, {}, null)],
  ["whose ended-children time went back", reading(0, { 10: 4 }, 104), reading(5_000, {}, 103)],
  ["that was never read", reading(0, {}, 50), reading(5_000, { 10: 4 }, 50, { 10: -1 })]
]) {
  test(`nothing is awaited for a run ${name}`, () => {
    const result = encoderCpuBetween(before, after);
    assert.equal(result.complete, false);
    assert.equal(result.awaitsEnded, false);
  });
}
