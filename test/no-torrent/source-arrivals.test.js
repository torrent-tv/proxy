/**
 * @file The index of a source's future arrivals (torrent-tv/meta#259, AC-9 and
 * AC-10): a range added to the list is put at its place in the sort order, the
 * list stays what `indexedArrivals` of every range added would give, and a
 * forecast sorts whole lists as often for a long tail as for none.
 *
 * Pure values, a generator with a fixed seed and no clock; nothing reaches a
 * torrent. The three functions are read from the module namespace so that one
 * not exported fails as a test.
 */

import assert from "node:assert/strict";
import test from "node:test";
import * as readiness from "../../services/viewer/playback-readiness.js";
import { predictWithReleasedDemand } from "./support/request-demand.js";
import { tailFilm } from "./support/tail-film.js";

/** The three functions, each asserted to be exported. */
function arrivalFunctions() {
  for (const name of ["withArrival", "indexedArrivals", "latestArrival"]) {
    assert.equal(typeof readiness[name], "function", `${name} is exported by playback-readiness.js`);
  }
  const { withArrival, indexedArrivals, latestArrival } = readiness;
  return { withArrival, indexedArrivals, latestArrival };
}

/** A deterministic sequence in [0, 1). */
function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    state = Math.imul(state ^ (state >>> 13), 3266489909) >>> 0;
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

/**
 * Ranges over a small address space, so that overlaps, nesting, equal starts
 * and equal starts and ends are common; one range in seven reaches far beyond
 * the rest; some have no finish above 0 and some are planned. `begin` is the
 * order of making, so two ranges never equal each other and a place taken
 * among equal ones shows.
 */
function rangeMaker(random) {
  const below = limit => Math.floor(random() * limit);
  let made = 0;
  return earlier => {
    made += 1;
    const kind = random();
    let start, end;
    if (earlier.length > 0 && kind < 0.2) {
      ({ start, end } = earlier[below(earlier.length)]);
    } else if (earlier.length > 0 && kind < 0.35) {
      ({ start } = earlier[below(earlier.length)]);
      end = start + 1 + below(20);
    } else {
      start = below(30);
      end = start + 1 + (random() < 1 / 7 ? below(60) : below(6));
    }
    const odds = random();
    const finish = odds < 0.1 ? 0 : odds < 0.15 ? -1 : 1 + below(100);
    return { start, end, begin: made, finish, ...(random() < 0.5 ? { planned: true } : {}) };
  };
}

const SEQUENCES = 300;
const ADDITIONS = 40;
const INTERVALS_PER_ADDITION = 4;

test("a range added to the list gives the list indexedArrivals gives of every range added, and the same latest arrivals",
  { todo: "AC-9" }, () => {
    const { withArrival, indexedArrivals, latestArrival } = arrivalFunctions();
    for (let seed = 1; seed <= SEQUENCES; seed++) {
      const random = randomFrom(seed);
      const below = limit => Math.floor(random() * limit);
      const next = rangeMaker(random);
      const all = [];
      for (let count = below(8); count > 0; count--) all.push(next(all));
      let list = indexedArrivals(all);
      for (let step = 1 + below(ADDITIONS); step > 0; step--) {
        const range = next(all);
        all.push(range);
        list = withArrival(list, { ...range });
        const whole = indexedArrivals(all);
        assert.deepStrictEqual(list, whole, `seed ${seed}, after ${all.length} ranges`);
        for (let query = 0; query < INTERVALS_PER_ADDITION; query++) {
          const start = below(40);
          const interval = { start, end: start + 1 + below(12) };
          const added = { finish: 0 }, rebuilt = { finish: 0 };
          assert.equal(latestArrival(interval, list, added), latestArrival(interval, whole, rebuilt),
            `seed ${seed}, interval ${start}-${interval.end}`);
          assert.equal(added.finish, rebuilt.finish, `plan finish, seed ${seed}, interval ${start}-${interval.end}`);
        }
      }
    }
  });

test("a range of the same start and end as entries already listed goes after all of them", { todo: "AC-9" }, () => {
  const { withArrival, indexedArrivals } = arrivalFunctions();
  const first = { start: 0, end: 5, begin: 1, finish: 10 };
  const second = { start: 0, end: 5, begin: 2, finish: 20, planned: true };
  const later = { start: 2, end: 3, begin: 3, finish: 5 };
  const added = { start: 0, end: 5, begin: 4, finish: 7 };
  const list = withArrival(indexedArrivals([later, first, second]), { ...added });
  assert.deepEqual(list.map(entry => entry.begin), [1, 2, 4, 3]);
  assert.deepStrictEqual(list, indexedArrivals([later, first, second, added]));
});

test("an added end raises the largest end of the entries after it as far as it reaches and no further",
  { todo: "AC-9" }, () => {
    const { withArrival, indexedArrivals } = arrivalFunctions();
    const ranges = [
      { start: 0, end: 10, begin: 1, finish: 1 }, { start: 1, end: 3, begin: 2, finish: 1 },
      { start: 2, end: 4, begin: 3, finish: 1 }, { start: 3, end: 20, begin: 4, finish: 1 },
      { start: 4, end: 6, begin: 5, finish: 1 }];
    const list = withArrival(indexedArrivals(ranges), { start: 0, end: 12, begin: 6, finish: 1 });
    assert.deepEqual(list.map(entry => entry.begin), [1, 6, 2, 3, 4, 5]);
    assert.deepEqual(list.map(entry => entry.maximumEnd), [10, 12, 12, 12, 20, 20]);
  });

test("a range added to an empty list is its only entry, and one after every entry is appended", { todo: "AC-9" }, () => {
  const { withArrival } = arrivalFunctions();
  const only = withArrival([], { start: 4, end: 9, begin: 1, finish: 2, planned: true });
  assert.deepStrictEqual(only, [{ start: 4, end: 9, begin: 1, finish: 2, planned: true, maximumEnd: 9 }]);
  const two = withArrival(only, { start: 5, end: 6, begin: 2, finish: 3 });
  assert.deepEqual(two.map(entry => [entry.begin, entry.maximumEnd]), [[1, 9], [2, 9]]);
});

test("the list is grown in place and returned, not copied", { todo: "AC-9" }, () => {
  const { withArrival, indexedArrivals } = arrivalFunctions();
  const list = indexedArrivals([{ start: 5, end: 6, begin: 1, finish: 1 }, { start: 9, end: 10, begin: 2, finish: 1 }]);
  const grown = withArrival(list, { start: 1, end: 2, begin: 3, finish: 1 });
  assert.equal(grown, list);
  assert.equal(list.length, 3);
});

test("a range whose finish is 0 or below is left out and the list is unchanged", { todo: "AC-9" }, () => {
  const { withArrival, indexedArrivals } = arrivalFunctions();
  const start = indexedArrivals([{ start: 5, end: 8, begin: 1, finish: 4 }, { start: 9, end: 10, begin: 2, finish: 6 }]);
  const before = structuredClone(start);
  for (const finish of [0, -1]) {
    for (const [from, to] of [[1, 2], [5, 8], [20, 30]]) {
      assert.deepStrictEqual(withArrival(start, { start: from, end: to, begin: 3, finish }), before,
        `finish ${finish}, range ${from}-${to}`);
    }
  }
  assert.deepStrictEqual(withArrival([], { start: 1, end: 2, begin: 3, finish: 0 }), []);
});

/** The arrival-shaped arrays a forecast of `options` sorts, and the unique tail pieces it was given. */
function wholeListSorts(options) {
  const original = Array.prototype.sort;
  let sorts = 0;
  // Arrival-shaped: entries with a `finish`. An empty array (the source's residence, sorted per tail piece) has none.
  // `Array.prototype` is an array, which the test runner's mock cannot wrap.
  Array.prototype.sort = function (...args) {
    if (this.length > 0 && this.every(entry => Number.isFinite(entry?.finish))) sorts += 1;
    return original.apply(this, args);
  };
  try {
    const answer = predictWithReleasedDemand(tailFilm(options));
    return { sorts, tailPieces: answer.tail.find(part => part.sourceId === "source")?.uniquePieces ?? 0 };
  } finally {
    Array.prototype.sort = original;
  }
}

const TAIL_PIECES = 20;

test("the number of whole-list sorts of a forecast does not grow with the unique tail pieces", { todo: "AC-10" }, () => {
  const runs = [0, TAIL_PIECES, 2 * TAIL_PIECES].map(tailPieces => wholeListSorts({ tailPieces }));
  assert.deepEqual(runs.map(run => run.tailPieces), [0, TAIL_PIECES, 2 * TAIL_PIECES], "the film has the tail it names");
  const sorts = runs.map(run => run.sorts);
  assert.deepEqual(sorts, [sorts[0], sorts[0], sorts[0]], `sorts for 0, ${TAIL_PIECES} and ${2 * TAIL_PIECES} tail pieces`);
  assert.ok(sorts[0] > 0, "the lists are indexed with a sort, which the counter sees");
});

test("the number of whole-list sorts of a forecast does not grow with the pieces of the near window", { todo: "AC-10" }, () => {
  const sorts = [1, 5, 9].map(nearPieces => wholeListSorts({ tailPieces: TAIL_PIECES, nearPieces }).sorts);
  assert.deepEqual(sorts, [sorts[0], sorts[0], sorts[0]], "sorts for 1, 5 and 9 near-window pieces");
});
