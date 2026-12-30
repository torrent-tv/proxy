/**
 * @file The union of inclusive byte ranges, owned by `utils/byte-ranges.js`.
 *
 * Inclusive ends: 0-9 and 10-19 touch and are one run of 20 bytes; 0-9 and
 * 11-19 leave byte 10 out and stay two.
 */

import test from "node:test";
import assert from "node:assert/strict";

/** @returns {Promise<typeof import("../../utils/byte-ranges.js")>} */
const loaded = () => import("../../utils/byte-ranges.js");

test("touching and overlapping tuples merge and a one byte gap does not", async () => {
  const { unionInclusive } = await loaded();
  assert.deepEqual(unionInclusive([[0, 9], [10, 19]]), [[0, 19]]);
  assert.deepEqual(unionInclusive([[0, 9], [5, 19]]), [[0, 19]]);
  assert.deepEqual(unionInclusive([[0, 9], [11, 19]]), [[0, 9], [11, 19]]);
});

test("tuples given in any order come back ascending, a contained range absorbed", async () => {
  const { unionInclusive } = await loaded();
  assert.deepEqual(unionInclusive([[30, 39], [0, 99], [100, 120], [5, 6]]), [[0, 120]]);
  assert.deepEqual(unionInclusive([[50, 59], [0, 9]]), [[0, 9], [50, 59]]);
});

test("no tuples give none and one tuple gives itself", async () => {
  const { unionInclusive } = await loaded();
  assert.deepEqual(unionInclusive([]), []);
  assert.deepEqual(unionInclusive([[3, 3]]), [[3, 3]]);
});

test("the input and its tuples are left unchanged and the result holds new tuples", async () => {
  const { unionInclusive } = await loaded();
  const first = Object.freeze([20, 29]);
  const second = Object.freeze([0, 25]);
  const input = Object.freeze([first, second]);
  const result = unionInclusive(input);
  assert.deepEqual(result, [[0, 29]]);
  assert.deepEqual(input, [[20, 29], [0, 25]]);
  assert.ok(!input.includes(result[0]));
  const alone = unionInclusive([first]);
  assert.notEqual(alone[0], first);
});

test("objects merge by the named keys and come back as new objects with those keys only", async () => {
  const { unionInclusiveBy } = await loaded();
  const input = Object.freeze([
    Object.freeze({ byteStart: 100, byteEnd: 199, urgency: 1 }),
    Object.freeze({ byteStart: 0, byteEnd: 99, urgency: 2 }),
    Object.freeze({ byteStart: 300, byteEnd: 310, urgency: 3 })
  ]);
  const result = unionInclusiveBy(input, "byteStart", "byteEnd");
  assert.deepEqual(result, [{ byteStart: 0, byteEnd: 199 }, { byteStart: 300, byteEnd: 310 }]);
  assert.ok(!input.includes(result[0]));
});

test("objects with other key names merge the same way", async () => {
  const { unionInclusiveBy } = await loaded();
  assert.deepEqual(unionInclusiveBy([{ from: 5, to: 9 }, { from: 0, to: 4 }, { from: 11, to: 12 }], "from", "to"), [
    { from: 0, to: 9 },
    { from: 11, to: 12 }
  ]);
  assert.deepEqual(unionInclusiveBy([], "from", "to"), []);
});

test("what is left of ranges without others is every byte of the first in none of the second", async () => {
  const { subtractInclusive } = await loaded();
  const { numbersFrom, upTo } = await import("./helpers/mp4-samples.js");
  const holds = (ranges, byte) => ranges.some(([start, end]) => start <= byte && byte <= end);
  for (let seed = 1; seed <= 2000; seed++) {
    const within = numbersFrom(seed);
    const some = () => upTo(within(0, 4)).map(() => { const start = within(0, 30); return [start, start + within(0, 8)]; });
    const ranges = some(), taken = some(), before = structuredClone([ranges, taken]);
    // The bytes left, joined where they touch.
    const expected = [];
    for (const byte of upTo(40)) {
      if (!holds(ranges, byte) || holds(taken, byte)) continue;
      if (expected.at(-1)?.[1] === byte - 1) expected.at(-1)[1] = byte;
      else expected.push([byte, byte]);
    }
    assert.deepEqual(subtractInclusive(ranges, taken), expected, JSON.stringify(before));
    assert.deepEqual([ranges, taken], before);
  }
});

test("the range that holds a position is found as by a look at each range", async () => {
  const { rangeAt } = await loaded();
  assert.equal(typeof rangeAt, "function", "utils/byte-ranges.js gives no rangeAt");
  const { numbersFrom, upTo } = await import("./helpers/mp4-samples.js");
  const holds = (range, position) => range !== undefined && range[0] <= position && position <= range[1];
  for (let seed = 1; seed <= 300; seed++) {
    const within = numbersFrom(seed), ranges = [];
    let end = within(0, 3);
    for (let count = within(0, 9); count > 0; count--) {
      const start = end + within(1, 4);
      ranges.push([start, end = start + within(0, 5)]);
    }
    for (const position of upTo(end + 5)) {
      const place = ranges.findIndex(range => holds(range, position)), found = rangeAt(ranges, position);
      if (place >= 0) assert.equal(found, place, `${position} in ${JSON.stringify(ranges)}`);
      else assert.equal(holds(ranges[found], position), false, `${position} is in none of ${JSON.stringify(ranges)}`);
    }
  }
});

test("a run that begins in the first range ends where that range ends", async () => {
  const { runEndFrom } = await loaded();
  assert.equal(runEndFrom([[0, 9], [20, 29]], 5), 10);
});
