/**
 * @file A request body, and what a torrent states, are taken when the memory free at that moment holds what
 * they need, less what the requests in progress were promised (torrent-tv/meta#588, OpenSpec changes
 * `body-by-free-memory`, `body-promised-when-whole` and `torrent-room-by-values`, spec `request-body-room`).
 * The largest torrent the proxy states it takes is in `report-free-memory`.
 *
 * Only sizes are stated: no body is made. The free memory and the free heap are functions of the check. No socket and no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { JUDGED_BYTES, MESSAGE_BYTES } from "./helpers/body-room.js";

/** Loaded per check: the module under test. */
const bodyRoomModule = () => import("../../services/transport/body-room.js");

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** "Measurements" of the design: a body and the memory it needs, both in bytes. */
const BODIES = [
  [925_204, 139_587_596],
  [2_097_064, 231_493_928],
  [5_592_316, 411_379_420],
  [11_184_716, 690_371_892],
  [16_777_120, 912_101_832],
  [32_156_240, 1_263_336_280]
];
/** The same for a number of values, less the need of the body. */
const VALUES = [
  [2_355, 0],
  [34_141, 217_140_958],
  [64_741, 380_736_485],
  [105_011, 560_755_702],
  [180_011, 746_016_857],
  [600_013, 2_209_600_012],
  [2_000_013, 4_059_352_421]
];
/** The need of the shortest judged body. */
const SHORTEST_NEED = 39_550_403;

/** A room over a free memory and a free heap the check sets, the readings it made and what it logged. */
async function roomWith(free, heap = 2_100 * MiB) {
  const { BodyRoom } = await bodyRoomModule();
  const seen = { free, heap, readings: 0, heapReadings: 0, lines: [] };
  const write = (level) => (line) => { seen.lines.push([level, line]); };
  const room = new BodyRoom({
    freeBytes: () => {
      seen.readings += 1;
      return seen.free;
    },
    heapBytes: () => {
      seen.heapReadings += 1;
      return seen.heap;
    },
    logger: { info: write("info"), warn: write("warn"), error: write("error") }
  });
  return { room, seen };
}

/** Whether a body is taken; a taken one is given back at once. */
function takes(room, bytes) {
  const giveBack = room.take(bytes, "a check");
  giveBack?.();
  return giveBack !== null;
}

// The need.

test("a body of a measured size needs what was measured", async () => {
  const { bodyNeed } = await bodyRoomModule();
  assert.deepEqual(BODIES.map(([size]) => [size, bodyNeed(size)]), BODIES);
});

test("a number of values that was measured needs what was measured", async () => {
  const { valuesNeed } = await bodyRoomModule();
  assert.deepEqual(VALUES.map(([count]) => [count, valuesNeed(count)]), VALUES);
});

test("the need between two points is on their line, and outside them has the ratio of the nearest",
  async () => {
    const { needOf } = await bodyRoomModule();
    const points = [[10, 1_000], [20, 1_600], [40, 2_000]];
    const sizes = [0, 5, 10, 15, 20, 30, 40, 80];
    assert.deepEqual(sizes.map((size) => needOf(points, size)), [0, 500, 1_000, 1_300, 1_600, 1_800, 2_000, 4_000]);
  });

test("a need that is no whole number of bytes is rounded up", async () => {
  const { bodyNeed } = await bodyRoomModule();
  // 262145 × 139587596 / 925204 = 39550402.3.
  assert.equal(bodyNeed(JUDGED_BYTES), SHORTEST_NEED);
});

test("a need of values between two points is rounded up", async () => {
  const { valuesNeed } = await bodyRoomModule();
  // 217140958 / (34141 - 2355) = 6831.3.
  assert.equal(valuesNeed(2_356), 6_832);
});

// Taken or refused.

test("a body of 1 MiB is taken with 143 MiB free and refused with 142 MiB", async () => {
  const { room, seen } = await roomWith(143 * MiB);
  assert.equal(takes(room, MiB), true);
  seen.free = 142 * MiB;
  assert.equal(takes(room, MiB), false, "the free memory is read anew for each body");
});

test("a body that needs exactly the free memory is taken, and with one byte less it is refused",
  async () => {
    for (const [bytes, need] of [[JUDGED_BYTES, SHORTEST_NEED], BODIES[0]]) {
      const { room, seen } = await roomWith(need);
      assert.equal(takes(room, bytes), true, `${bytes} bytes`);
      seen.free = need - 1;
      assert.equal(takes(room, bytes), false, `${bytes} bytes`);
    }
  });

test("bodies of 33 MiB and of 300 MiB are taken with 64 GiB free", async () => {
  const { room } = await roomWith(64 * GiB);
  assert.deepEqual([33 * MiB, 300 * MiB].map((bytes) => takes(room, bytes)), [true, true]);
});

test("of two bodies that fit alone and not together the second is refused until the first is given back", async () => {
    const { room, seen } = await roomWith(2 * SHORTEST_NEED - 1);
    const giveBack = room.take(JUDGED_BYTES, "the first");
    assert.equal(room.take(JUDGED_BYTES, "the second"), null);
    assert.equal(room.take(JUDGED_BYTES, "the second again"), null, "a refusal gives nothing back");
    giveBack();
    assert.equal(takes(room, JUDGED_BYTES), true);
    seen.free = SHORTEST_NEED;
    assert.equal(takes(room, JUDGED_BYTES), true, "a refused body was promised nothing");
  });

test("a promise given back twice frees its memory once", async () => {
  const { room, seen } = await roomWith(2 * SHORTEST_NEED);
  const giveBack = room.take(JUDGED_BYTES, "the first");
  assert.notEqual(room.take(JUDGED_BYTES, "the second"), null);
  giveBack();
  giveBack();
  assert.notEqual(room.take(JUDGED_BYTES, "the third"), null);
  assert.equal(room.take(JUDGED_BYTES, "the fourth"), null);
  assert.equal(seen.lines.filter(([, line]) => line.includes("the first: ended")).length, 1);
});

test("a body no longer than one message is taken without a reading or a line, with nothing free or all of it promised", async () => {
    const { room, seen } = await roomWith(0);
    for (const bytes of [1, MESSAGE_BYTES]) room.take(bytes, "short")();
    assert.deepEqual([seen.readings, seen.lines], [0, []]);
    assert.equal(room.take(JUDGED_BYTES, "one byte longer"), null);

    seen.free = SHORTEST_NEED;
    assert.notEqual(room.take(JUDGED_BYTES, "all of it"), null);
    const before = [seen.readings, seen.lines.length];
    room.take(MESSAGE_BYTES, "short")();
    assert.deepEqual([seen.readings, seen.lines.length], before);
  });

test("one message is the size the proxy advertises, and a body has 60 s to arrive", async () => {
  const { MAX_DC_MESSAGE_BYTES } = await import("../../services/transport/webrtc-manager.js");
  assert.equal(MAX_DC_MESSAGE_BYTES, MESSAGE_BYTES);
  const { PARTIAL_REQUEST_TTL_MS } = await bodyRoomModule();
  const { room } = await roomWith(0);
  assert.deepEqual([PARTIAL_REQUEST_TTL_MS, room.arrivalMs], [60_000, 60_000]);
});

// A body that is on its way.

test("a body that is only stated is promised nothing and has no line, and another one is taken",
  async () => {
    const { room, seen } = await roomWith(SHORTEST_NEED);
    assert.notEqual(room.expect(JUDGED_BYTES, "the first"), null);
    assert.notEqual(room.expect(JUDGED_BYTES, "the second"), null);
    assert.deepEqual(seen.lines, []);
    assert.equal(takes(room, JUDGED_BYTES), true);
  });

test("a body stated with one byte less free than it needs is refused with one warning",
  async () => {
    const { room, seen } = await roomWith(BODIES[0][1] - 1);
    assert.equal(room.expect(BODIES[0][0], "a"), null);
    assert.deepEqual(seen.lines, [["warn", "[body] a: 904 KiB stated, needs 134 MiB; 133 MiB free, " +
      "0 MiB promised to 0 other(s): refused"]]);
  });

test("a body is refused when it is stated for what others were promised", async () => {
  const { room } = await roomWith(2 * SHORTEST_NEED - 1);
  const giveBack = room.take(JUDGED_BYTES, "another");
  assert.equal(room.expect(JUDGED_BYTES, "a"), null);
  giveBack();
  assert.notEqual(room.expect(JUDGED_BYTES, "a"), null);
});

test("the free memory is read again when one more message of a body has arrived, not at each part of it",
  async () => {
    const { room, seen } = await roomWith(BODIES[0][1]);
    const arrival = room.expect(BODIES[0][0], "a");
    const readings = [0, MESSAGE_BYTES - 1, 1, 0, MESSAGE_BYTES - 1, 1].map((bytes) => {
      assert.equal(arrival.add(bytes), true, "exactly the need is free");
      return seen.readings;
    });
    assert.deepEqual(readings, [1, 1, 2, 2, 2, 3]);
    assert.deepEqual(seen.lines, []);
  });

for (const [messages, here] of [[1, 256], [2, 512]]) {
  test(`a body whose memory has fallen is refused once ${here} KiB of it are here, with one warning that says so`,
    async () => {
      const { room, seen } = await roomWith(BODIES[0][1]);
      const arrival = room.expect(BODIES[0][0], "a");
      for (let message = 1; message < messages; message += 1) assert.equal(arrival.add(MESSAGE_BYTES), true);
      seen.free -= 1;
      assert.equal(arrival.add(MESSAGE_BYTES - 1), true);
      assert.deepEqual(seen.lines, []);
      assert.equal(arrival.add(1), false);
      assert.deepEqual(seen.lines, [["warn", `[body] a: 904 KiB stated, ${here} KiB here, needs 134 MiB; ` +
        "133 MiB free, 0 MiB promised to 0 other(s): refused"]]);
    });
}

test("a promise made while a body arrives counts against it, and no longer once it is given back",
  async () => {
    const { room, seen } = await roomWith(BODIES[0][1] + SHORTEST_NEED - 1);
    const arrival = room.expect(BODIES[0][0], "a");
    room.take(JUDGED_BYTES, "another")();
    assert.equal(arrival.add(MESSAGE_BYTES), true);
    room.take(JUDGED_BYTES, "another");
    assert.equal(arrival.add(MESSAGE_BYTES), false);
    assert.match(seen.lines.at(-1)[1], /, 38 MiB promised to 1 other\(s\): refused$/);
  });

test("a body that is whole is promised its need, with the line of a taken one, until it is given back",
  async () => {
    const { room, seen } = await roomWith(BODIES[0][1]);
    const giveBack = room.expect(BODIES[0][0], "a").whole();
    assert.deepEqual(seen.lines, [["info", "[body] a: 904 KiB stated, needs 134 MiB; 133 MiB free, " +
      "0 MiB promised to 0 other(s): taken"]]);
    assert.equal(room.take(JUDGED_BYTES, "another"), null);
    giveBack();
    assert.deepEqual(seen.lines.at(-1), ["info", "[body] a: ended, 133 MiB free when taken, 133 MiB now"]);
    assert.equal(takes(room, JUDGED_BYTES), true);
  });

test("a body that is whole is refused with one warning when the free memory has fallen, and is promised nothing",
  async () => {
    const { room, seen } = await roomWith(BODIES[0][1]);
    const arrival = room.expect(BODIES[0][0], "a");
    seen.free -= 1;
    assert.equal(arrival.whole(), null);
    assert.deepEqual(seen.lines, [["warn", "[body] a: 904 KiB stated, needs 134 MiB; 133 MiB free, " +
      "0 MiB promised to 0 other(s): refused"]]);
    assert.equal(takes(room, JUDGED_BYTES), true);
  });

test("a body no longer than one message arrives and is taken without a reading or a line, with nothing free",
  async () => {
    const { room, seen } = await roomWith(0);
    for (const bytes of [1, MESSAGE_BYTES]) {
      const arrival = room.expect(bytes, "short");
      assert.equal(arrival.add(bytes), true);
      arrival.whole()();
    }
    assert.deepEqual([seen.readings, seen.lines], [0, []]);
    assert.equal(room.expect(JUDGED_BYTES, "one byte longer"), null);
  });

// The values of a torrent.

/** What a torrent states: its values, and nothing that is not in proportion to them. */
const of = (values, { numberKeys = 0, nameBytes = 0 } = {}) => ({ values, numberKeys, nameBytes });

test("a torrent of no more than 2355 values is taken with nothing free, without a reading or a line", async () => {
    const { room, seen } = await roomWith(0, 0);
    for (const bytes of [0, MESSAGE_BYTES, JUDGED_BYTES]) room.takeValues(of(2_355), bytes)();
    assert.deepEqual([seen.readings, seen.heapReadings, seen.lines], [0, 0, []]);
    assert.equal(room.takeValues(of(2_356), MESSAGE_BYTES), null, "its need counts with that of the body");
  });

test("a torrent whose body and values need no more than a body of one message is taken without a reading or a line", async () => {
    const { room, seen } = await roomWith(0, 0);
    // In a body of no bytes 8144 values need 39546 thousand bytes, and a body of one message 39550 thousand.
    room.takeValues(of(8_144), 0)();
    assert.deepEqual([seen.readings, seen.heapReadings, seen.lines], [0, 0, []]);
    assert.equal(room.takeValues(of(8_145), 0), null, "one value more is judged");
  });

test("a torrent whose body and values need exactly a body of one message is taken, and one byte longer is judged",
  async () => {
    const { room, seen } = await roomWith(0, 0);
    // 3753 values need 9552023 bytes and a body of 198844 bytes 29998229: together 39550252, a body of one message.
    room.takeValues(of(3_753), 198_844)();
    assert.deepEqual([seen.readings, seen.heapReadings, seen.lines], [0, 0, []]);
    assert.equal(room.takeValues(of(3_753), 198_845), null);
  });

test("a torrent of few values is taken beside a promise of all the free memory", async () => {
  const { room, seen } = await roomWith(SHORTEST_NEED);
  assert.notEqual(room.take(JUDGED_BYTES, "all of it"), null);
  seen.free = 0;
  const before = [seen.readings, seen.lines.length];
  room.takeValues(of(2_355), JUDGED_BYTES)();
  assert.deepEqual([seen.readings, seen.lines.length], before);
});

test("64741 values are taken with 364 MiB free and refused with 363", async () => {
  const { room, seen } = await roomWith(364 * MiB);
  room.takeValues(of(64_741), 713_820)();
  seen.free = 363 * MiB;
  assert.equal(room.takeValues(of(64_741), 713_820), null);
});

test("the values count beside the promise of their body, and a body beside that of values",
  async () => {
    const [count, need] = VALUES[2];
    const { room, seen } = await roomWith(SHORTEST_NEED + need);
    room.take(JUDGED_BYTES, "the body");
    const giveBack = room.takeValues(of(count), JUDGED_BYTES);
    assert.notEqual(giveBack, null);
    assert.equal(room.take(JUDGED_BYTES, "another body"), null);
    giveBack();
    seen.free -= 1;
    assert.equal(room.takeValues(of(count), JUDGED_BYTES), null);
  });

// The heap.

/** 1 000 000 values need this much of the heap, 594 bytes each. */
const MILLION_HEAP = 594_000_000;

test("with 64 GiB free 1000000 values are taken with 594000000 bytes of heap and refused with one less", async () => {
    const { room, seen } = await roomWith(64 * GiB, MILLION_HEAP);
    room.takeValues(of(1_000_000), 0)();
    seen.heap -= 1;
    assert.equal(room.takeValues(of(1_000_000), 0), null, "the heap is read anew for each torrent");
    assert.match(seen.lines.at(-1)[1], /; 567 of 566 MiB of heap: refused$/);
  });

test("the heap promised to values counts against the next ones, until it is given back once",
  async () => {
    const { room } = await roomWith(64 * GiB, 2 * MILLION_HEAP);
    const first = room.takeValues(of(1_000_000), 0);
    assert.notEqual(room.takeValues(of(1_000_000), 0), null);
    assert.equal(room.takeValues(of(1_000_000), 0), null);
    first();
    first();
    assert.notEqual(room.takeValues(of(1_000_000), 0), null);
    assert.equal(room.takeValues(of(1_000_000), 0), null);
  });

test("the promise of a body takes nothing of the heap", async () => {
  const { room } = await roomWith(64 * GiB, MILLION_HEAP);
  assert.notEqual(room.take(BODIES.at(-1)[0], "a body"), null);
  assert.notEqual(room.takeValues(of(1_000_000), 0), null);
});

test("a body is not compared with the heap", async () => {
  const { room } = await roomWith(64 * GiB, 0);
  assert.equal(takes(room, BODIES.at(-1)[0]), true);
});

// The log.

/** A judged body whose need is a whole number of MiB, so that its line has one right number. */
const WHOLE = { bytes: 2_183_251, need: 225 * MiB };

test("a taken body has a line with its size, its need, the free memory and the promises, and one at its end", async () => {
    const { room, seen } = await roomWith(3_172.9 * MiB);
    const giveBack = room.take(BODIES[0][0], "Session abcdefgh: POST /api/sources");
    assert.deepEqual(seen.lines, [["info", "[body] Session abcdefgh: POST /api/sources: 904 KiB stated, " +
      "needs 134 MiB; 3172 MiB free, 0 MiB promised to 0 other(s): taken"]]);
    seen.free = 3_150.9 * MiB;
    giveBack();
    assert.deepEqual(seen.lines.slice(1), [["info", "[body] Session abcdefgh: POST /api/sources: ended, " +
      "3172 MiB free when taken, 3150 MiB now"]]);
  });

test("a refused body has one warning with the same numbers", async () => {
  const { room, seen } = await roomWith(120.9 * MiB);
  assert.equal(room.take(BODIES[0][0], "direct POST /api/sources"), null);
  assert.deepEqual(seen.lines, [["warn", "[body] direct POST /api/sources: 904 KiB stated, " +
    "needs 134 MiB; 120 MiB free, 0 MiB promised to 0 other(s): refused"]]);
});

test("a line says how much is promised and to how many others", async () => {
  const { bodyNeed } = await bodyRoomModule();
  assert.equal(bodyNeed(WHOLE.bytes), WHOLE.need);
  const { room, seen } = await roomWith(500 * MiB);
  room.take(WHOLE.bytes, "a");
  room.take(WHOLE.bytes, "b");
  room.take(BODIES[0][0], "c");
  const promised = seen.lines.map(([, line]) => /, (\d+ MiB promised to \d+ other\(s\): \w+)$/.exec(line)?.[1]);
  assert.deepEqual(promised, ["0 MiB promised to 0 other(s): taken", "225 MiB promised to 1 other(s): taken",
    "450 MiB promised to 2 other(s): refused"]);
});

test("what is promised is added up and then rounded up", async () => {
  const { room, seen } = await roomWith(300 * MiB);
  // One such body needs 133.12 MiB, and two 266.24.
  for (const what of ["a", "b", "c"]) room.take(BODIES[0][0], what);
  assert.deepEqual(seen.lines.map(([, line]) => /(\d+) MiB promised to (\d+)/.exec(line)?.slice(1)),
    [["0", "0"], ["134", "1"], ["267", "2"]]);
});

test("the values of a torrent have a line with the length of its text, how many are stated and the heap", async () => {
    const { room, seen } = await roomWith(300 * MiB);
    assert.equal(room.takeValues(of(64_741), 713_820), null);
    seen.free = 400 * MiB;
    room.takeValues(of(64_741), 713_820)();
    const stated = "[body] values of a torrent of 697 KiB: 64741 stated, needs 364 MiB;";
    assert.deepEqual(seen.lines, [
      ["warn", `${stated} 300 MiB free, 0 MiB promised to 0 other(s); 37 of 2100 MiB of heap: refused`],
      ["info", `${stated} 400 MiB free, 0 MiB promised to 0 other(s); 37 of 2100 MiB of heap: taken`],
      ["info", "[body] values of a torrent of 697 KiB: ended, 400 MiB free when taken, 400 MiB now"]
    ]);
  });

test("the length of a torrent's text in a line is rounded to the nearest KiB", async () => {
  const { room, seen } = await roomWith(0);
  // 714700 bytes are 697.95 KiB.
  assert.equal(room.takeValues(of(64_741), 714_700), null);
  assert.match(seen.lines.at(-1)[1], /^\[body\] values of a torrent of 698 KiB: /);
});

test("the heap a line names is what is free of it less what is promised", async () => {
  const { room, seen } = await roomWith(800 * MiB);
  room.takeValues(of(64_741), 713_820);
  room.takeValues(of(64_741), 713_820);
  assert.match(seen.lines.at(-1)[1],
    /, 364 MiB promised to 1 other\(s\); 37 of 2063 MiB of heap: taken$/);
});

// Names and keys that are numbers.

/** `nameBytes` that are in the need of a body already, and 10000001 more. */
const NAMES = 3_330 + 10_000_001;
/** The heap of 2355 values, 594 bytes each; their need is 0. */
const FEW_HEAP = 1_398_870;
/*
 * What is judged, its need and its heap: 16.04 and 2.16 bytes for a byte of names past 3330, 103984 and 18314 for a
 * key that is a number, each sum rounded up.
 */
const BESIDE_VALUES = [
  ["names", of(2_355, { nameBytes: NAMES }), 160_400_017, FEW_HEAP + 21_600_003],
  ["keys that are numbers", of(2_355, { numberKeys: 1_000 }), 103_984_000, FEW_HEAP + 18_314_000],
  ["names and keys that are numbers", of(2_355, { numberKeys: 1_000, nameBytes: NAMES }), 264_384_017,
    FEW_HEAP + 39_914_003]
];

for (const [what, stated, need, heap] of BESIDE_VALUES) {
  test(`${what} are taken with exactly their need and heap, and refused with one byte less of either`,
    async () => {
      const { room, seen } = await roomWith(need, heap);
      room.takeValues(stated, 0)();
      seen.free = need - 1;
      assert.equal(room.takeValues(stated, 0), null, "one byte of memory less");
      seen.free = need;
      seen.heap = heap - 1;
      assert.equal(room.takeValues(stated, 0), null, "one byte of heap less");
    });

  test(`the promise of ${what} holds their need and their heap`, async () => {
    for (const [free, left] of [[2 * need - 1, 2 * heap], [2 * need, 2 * heap - 1]]) {
      const { room } = await roomWith(free, left);
      const giveBack = room.takeValues(stated, 0);
      assert.notEqual(giveBack, null);
      assert.equal(room.takeValues(stated, 0), null);
      giveBack();
      assert.notEqual(room.takeValues(stated, 0), null);
    }
  });
}

test("the first 3330 bytes of names add nothing to the need or the heap, and fewer take nothing off",
  async () => {
    const [count, need] = VALUES[2];
    const heap = count * 594;
    const { room, seen } = await roomWith(need, heap);
    for (const nameBytes of [0, 3_330]) room.takeValues(of(count, { nameBytes }), 0)();
    assert.equal(room.takeValues(of(count, { nameBytes: 3_331 }), 0), null);
    seen.free = need - 1;
    assert.equal(room.takeValues(of(count), 0), null);
    seen.free = need;
    seen.heap = heap - 1;
    assert.equal(room.takeValues(of(count), 0), null);
  });

test("names of 3330 bytes beside 2355 values are taken with nothing free, without a reading or a line",
  async () => {
    const { room, seen } = await roomWith(0, 0);
    room.takeValues(of(2_355, { nameBytes: 3_330 }), JUDGED_BYTES)();
    assert.deepEqual([seen.readings, seen.heapReadings, seen.lines], [0, 0, []]);
    assert.equal(room.takeValues(of(2_355, { nameBytes: 3_331 }), JUDGED_BYTES), null);
  });

test("names and keys that are numbers count towards the need of a body of one message",
  async () => {
    // A body of one message needs 39550252 bytes: 380 such keys need 39513920, 381 need 39617904.
    const { room, seen } = await roomWith(0, 0);
    room.takeValues(of(2_355, { numberKeys: 380 }), 0)();
    room.takeValues(of(2_355, { nameBytes: 3_330 + 2_000_000 }), 0)();
    assert.deepEqual([seen.readings, seen.heapReadings, seen.lines], [0, 0, []]);
    assert.equal(room.takeValues(of(2_355, { numberKeys: 381 }), 0), null);
    assert.equal(room.takeValues(of(2_355, { nameBytes: 3_330 + 3_000_000 }), 0), null);
  });

for (const [what, stated, said, need, heap] of [
  ["keys that are numbers and names", { numberKeys: 1_000, nameBytes: 10 * MiB + 1 },
    ", 1000 of them keys that are numbers, names copied to 11 MiB", 623, 76],
  ["keys that are numbers", { numberKeys: 1_000, nameBytes: 3_330 }, ", 1000 of them keys that are numbers", 463, 55],
  ["names", { nameBytes: 10 * MiB + 1 }, ", names copied to 11 MiB", 524, 59],
  ["neither", { nameBytes: 3_330 }, "", 364, 37]
]) {
  test(`the line of values with ${what} names what adds to the need, with the need and the heap of all of it`,
    async () => {
      const { room, seen } = await roomWith(300 * MiB);
      assert.equal(room.takeValues(of(64_741, stated), 713_820), null);
      assert.deepEqual(seen.lines, [["warn", `[body] values of a torrent of 697 KiB: 64741 stated${said}, ` +
        `needs ${need} MiB; 300 MiB free, 0 MiB promised to 0 other(s); ${heap} of 2100 MiB of heap: refused`]]);
    });
}

// What the proxy states it takes.

/** The design's table: [free MiB, longest body, most values], the heap being no limit. */
const STATED = [
  [0, 262_144, 8_144],
  [37, 262_144, 8_144],
  [100, 695_009, 17_704],
  [300, 3_711_321, 52_365],
  [512, 8_107_791, 99_668],
  [1024, 23_854_674, 274_057],
  [3172, 84_660_218, 1_445_032]
];

test("the longest body and the most values are stated from the free memory and the free heap", async () => {
    const { room, seen } = await roomWith(0, 64 * GiB);
    const stated = STATED.map(([free]) => {
      seen.free = free * MiB;
      const { bodyBytes, values } = room.largest();
      return [free, bodyBytes, values];
    });
    assert.deepEqual(stated, STATED);
    seen.heap = 594_000;
    assert.deepEqual(room.largest(), { bodyBytes: 84_660_218, values: 8_144 });
    seen.heap = MILLION_HEAP;
    assert.deepEqual(room.largest(), { bodyBytes: 84_660_218, values: 1_000_000 });
  });

/** Half the first, each point, half-way between neighbours, twice the last. */
const around = (sizes) => [
  Math.floor(sizes[0] / 2),
  ...sizes,
  ...sizes.slice(1).map((size, index) => Math.floor((sizes[index] + size) / 2)),
  2 * sizes.at(-1)
];

test("the stated numbers are the edge of what is taken: each is taken and one more is refused", async () => {
    const { bodyNeed, valuesNeed } = await bodyRoomModule();
    const { room, seen } = await roomWith(0, 64 * GiB);
    const takesValues = (count) => {
      const giveBack = room.takeValues(of(count), 0);
      giveBack?.();
      return giveBack !== null;
    };
    for (const size of around(BODIES.map(([bytes]) => bytes))) {
      seen.free = bodyNeed(size);
      const { bodyBytes } = room.largest();
      assert.deepEqual([takes(room, bodyBytes), takes(room, bodyBytes + 1)], [true, false], `body of ${size}`);
    }
    for (const count of around(VALUES.map(([values]) => values))) {
      seen.free = valuesNeed(count);
      const { values } = room.largest();
      assert.deepEqual([takesValues(values), takesValues(values + 1)], [true, false], `${count} values`);
    }
    seen.free = 64 * GiB;
    for (const heap of [594_000, 100 * MiB, MILLION_HEAP]) {
      seen.heap = heap;
      const { values } = room.largest();
      assert.deepEqual([takesValues(values), takesValues(values + 1)], [true, false], `${heap} bytes of heap`);
    }
  });

test("what is promised is missing from the stated numbers until it is given back", async () => {
  const { bodyNeed } = await bodyRoomModule();
  const { room, seen } = await roomWith(1024 * MiB, 64 * GiB);
  const whole = room.largest();
  seen.free = 1024 * MiB - bodyNeed(MiB);
  const less = room.largest();
  seen.free = 1024 * MiB;
  const giveBack = room.take(MiB, "a body");
  assert.deepEqual(room.largest(), less);
  giveBack();
  assert.deepEqual(room.largest(), whole);
  // The heap of promised values: room for two million values, one million of them promised.
  seen.free = 64 * GiB;
  seen.heap = 2 * MILLION_HEAP;
  const giveBackValues = room.takeValues(of(1_000_000), 0);
  assert.equal(room.largest().values, 1_000_000);
  giveBackValues();
  assert.equal(room.largest().values, 2_000_000);
});

test("stating the numbers writes no line and promises nothing", async () => {
  const [bytes, need] = BODIES[0];
  const { room, seen } = await roomWith(need);
  for (let call = 0; call < 10; call += 1) room.largest();
  assert.deepEqual(seen.lines, []);
  assert.equal(takes(room, bytes), true);
});
