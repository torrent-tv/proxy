/**
 * @file A request body, and the list of files a torrent has, are taken when the memory free at that moment holds what
 * they need, less what the requests in progress were promised (torrent-tv/meta#588, OpenSpec change
 * `body-by-free-memory`, spec `request-body-room`).
 *
 * Only sizes are stated: no body is made. The free memory is a function of the check. No socket and no torrent.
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
/** The same for a number of files, less the need of the body. */
const FILES = [
  [5_686, 217_140_958],
  [10_786, 380_736_485],
  [30_000, 746_016_857],
  [100_000, 1_195_959_361],
  [300_000, 1_972_654_759]
];
/** The need of the shortest judged body. */
const SHORTEST_NEED = 39_550_403;

/** A room over a free memory the check sets, the readings it made and what it logged. */
async function roomWith(free) {
  const { BodyRoom } = await bodyRoomModule();
  const seen = { free, readings: 0, lines: [] };
  const write = (level) => (line) => { seen.lines.push([level, line]); };
  const room = new BodyRoom({
    freeBytes: () => {
      seen.readings += 1;
      return seen.free;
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

for (const [what, need, points] of [["a body", "bodyNeed", BODIES], ["a list of files", "filesNeed", FILES]]) {
  test(`${what} of a measured size needs what was measured`, async () => {
    const module = await bodyRoomModule();
    assert.deepEqual(points.map(([size]) => [size, module[need](size)]), points);
  });
}

test("the need between two points is on their line, and outside them has the ratio of the nearest",
  async () => {
    const { needOf } = await bodyRoomModule();
    const points = [[10, 1_000], [20, 1_600], [40, 2_000]];
    const sizes = [0, 5, 10, 15, 20, 30, 40, 80];
    assert.deepEqual(sizes.map((size) => needOf(points, size)), [0, 500, 1_000, 1_300, 1_600, 1_800, 2_000, 4_000]);
  });

test("a need that is no whole number of bytes is rounded up", async () => {
  const { bodyNeed, filesNeed } = await bodyRoomModule();
  // 262145 × 139587596 / 925204 = 39550402.3 and 1 × 217140958 / 5686 = 38188.7.
  assert.deepEqual([bodyNeed(JUDGED_BYTES), filesNeed(1)], [SHORTEST_NEED, 38_189]);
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

// The files of a torrent.

test("a torrent that needs no more than a body of one message is taken with nothing free, without a reading or a line", async () => {
    const { room, seen } = await roomWith(0);
    room.takeFiles(300, 30_000)();
    room.takeFiles(0, MESSAGE_BYTES)();
    assert.deepEqual([seen.readings, seen.lines], [0, []]);
    // 996 files in 10037 bytes need exactly what a body of one message needs, 39550252 bytes.
    room.takeFiles(996, 10_037)();
    assert.deepEqual([seen.readings, seen.lines], [0, []]);
    // The need of the body and that of the files count together: 300 files need 11 MiB, 262144 bytes need 38.
    assert.equal(room.takeFiles(300, MESSAGE_BYTES), null);
  });

test("a torrent that lists no files is taken without a reading or a line, with nothing free or all of it promised", async () => {
    const { room, seen } = await roomWith(0);
    room.takeFiles(0, JUDGED_BYTES)();
    assert.deepEqual([seen.readings, seen.lines], [0, []]);
    assert.equal(room.takeFiles(1, JUDGED_BYTES), null, "one file is judged");
    seen.free = SHORTEST_NEED;
    assert.notEqual(room.take(JUDGED_BYTES, "all of it"), null);
    seen.free = 0;
    const before = [seen.readings, seen.lines.length];
    room.takeFiles(0, JUDGED_BYTES)();
    assert.deepEqual([seen.readings, seen.lines.length], before);
  });

test("10786 files are taken with 364 MiB free and refused with 363", async () => {
  const { room, seen } = await roomWith(364 * MiB);
  room.takeFiles(10_786, 713_820)();
  seen.free = 363 * MiB;
  assert.equal(room.takeFiles(10_786, 713_820), null);
});

test("the files count beside the promise of their body, and a body beside that of files", async () => {
  const [files, need] = FILES[1];
  const { room, seen } = await roomWith(SHORTEST_NEED + need);
  room.take(JUDGED_BYTES, "the body");
  const giveBack = room.takeFiles(files, JUDGED_BYTES);
  assert.notEqual(giveBack, null);
  assert.equal(room.take(JUDGED_BYTES, "another body"), null);
  giveBack();
  seen.free -= 1;
  assert.equal(room.takeFiles(files, JUDGED_BYTES), null);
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

test("the files of a torrent have the same lines, with the length of its text and how many are listed", async () => {
  const { room, seen } = await roomWith(300 * MiB);
  assert.equal(room.takeFiles(10_786, 713_820), null);
  seen.free = 400 * MiB;
  room.takeFiles(10_786, 713_820)();
  const listed = "[body] files of a torrent of 697 KiB: 10786 listed, needs 364 MiB;";
  assert.deepEqual(seen.lines, [
    ["warn", `${listed} 300 MiB free, 0 MiB promised to 0 other(s): refused`],
    ["info", `${listed} 400 MiB free, 0 MiB promised to 0 other(s): taken`],
    ["info", "[body] files of a torrent of 697 KiB: ended, 400 MiB free when taken, 400 MiB now"]
  ]);
});
