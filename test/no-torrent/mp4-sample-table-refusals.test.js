/**
 * @file An MP4 whose sample tables disagree, state more entries than they hold or name bytes outside the file is answered as
 * a damaged file, and the refusal states both numbers (torrent-tv/meta#588, OpenSpec change `stated-samples`, "One reader of
 * the sample table").
 *
 * The files are built byte by byte (`helpers/mp4-samples.js`); no torrent boundary is imported or constructed.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { logger } from "../../utils/logger.js";
import { isStated } from "../../utils/own-words.js";
import { countedMemory, movieHead, sparseFile, upTo } from "./helpers/mp4-samples.js";

const MEDIA = 2 ** 20;
const FILE_SIZE = MEDIA + 10_000;

/** A picture track of 1000 samples of 10 bytes in ten chunks, every table with ten entries or more, and what a check changes. */
const picture = changes => ({ id: 1, kind: "video", times: upTo(10).map(() => [100, 40]), offsets: { runs: upTo(10).map(() => [100, 80]) },
  sync: upTo(10).map(at => at * 100 + 1), size: 10, perChunk: upTo(10).map(at => [at + 1, 100]),
  chunks: upTo(10).map(at => MEDIA + at * 1000), ...changes });
/** The same samples as a soundtrack, whose track table reads no rate from the time table. */
const sound = changes => ({ ...picture(changes), kind: "audio" });
/** The same samples as a text track, which has neither composition offsets nor sync samples. */
const text = changes => ({ ...picture(changes), kind: "text", offsets: null, sync: null });

/** Room for a table of a few entries, so that a stated count that is believed ends the read for want of memory. */
const containerOf = (track, fileSize = FILE_SIZE, { head = movieHead([track]), memory = countedMemory(MEDIA) } = {}) =>
  new Mp4Container({ ...sparseFile([[0, head]], fileSize), packetMemory: memory.port });

/** @param {Array<number | string>} numbers - Each a number, or an alternative of several as a pattern. */
function assertStates(message, numbers) {
  for (const number of numbers) assert.match(message, new RegExp(`\\b(${number})\\b`));
}

/** The words a file is refused with; what was admitted for its packets is given back. */
async function refusalOf(track, fileSize, head) {
  let refusal = null;
  const memory = countedMemory(MEDIA), container = containerOf(track, fileSize, { head, memory });
  // The time table of a picture is refused by the track table already.
  await container.readTracks().catch(() => {});
  const before = memory.held;
  await assert.rejects(container.readPacketIndex(), error => { refusal = error; return error.message.startsWith("MP4 "); });
  assert.equal(memory.held, before);
  return refusal.message;
}

/** The head of a movie with the bytes of its one `type` box changed. */
function headWith(track, type, change) {
  const head = movieHead([track]), at = head.indexOf(type) - 4;
  change(head.subarray(at));
  return head;
}

test("the tables of the checks below agree as they stand", async () => {
  for (const track of [picture(), picture({ size: 0, sizes: upTo(1000).map(() => 10) }), picture({ wide: true }), sound(), text()]) {
    const container = containerOf(track);
    assert.equal((await container.readPacketIndex()).frameCountOf(1), 1000);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// More entries stated than held
// ---------------------------------------------------------------------------------------------------------------

const TRUNCATED = [["stts", sound, {}], ["stts", picture, {}], ["stts", text, {}], ["ctts", picture, {}], ["stss", picture, {}],
  ["stsc", picture, {}], ["stco", picture, {}], ["co64", picture, { wide: true }]];
for (const [name, track, changes] of TRUNCATED) {
  const made = track({ ...changes, stated: { [name]: 12 } });
  test(`a ${made.kind} track's ${name} table that states 12 entries and holds 10 is refused with both numbers`, async () => {
    assertStates(await refusalOf(made), [12, 10]);
  });

  test(`a ${made.kind} track's ${name} table that states one entry more than it holds is refused with both numbers`, async () => {
    assertStates(await refusalOf(track({ ...changes, stated: { [name]: 11 } })), [11, 10]);
  });
}

test("a picture's time table that states fewer entries than it holds is refused with both numbers", async () => {
  const message = await refusalOf(picture({ stated: { stts: 9 } }));
  assert.match(message, /differs from its table size/);
  assertStates(message, [9, 10]);
});

test("a table whose box is longer than the movie holds the entries that lie in the movie", async () => {
  // The chunk table is the last box of the only track: 24 bytes more would be six chunks.
  const track = sound({ stated: { stco: 12 } });
  assertStates(await refusalOf(track, FILE_SIZE, headWith(track, "stco", box => box.writeUInt32BE(box.readUInt32BE() + 24))), [12, 10]);
});

test("a size table too short for its count is refused", async () => {
  // Its box ends after the one size of 4; the count and the 1000 sizes after it read as a box of 4004 bytes.
  const track = sound({ size: 0, sizes: upTo(1000).map(() => 4), stated: { stsz: 4004 } });
  const head = headWith(track, "stsz", box => { box.writeUInt32BE(16); box.writeUInt32BE(4, 12); });
  assert.match(await refusalOf(track, FILE_SIZE, head), /sizes are truncated/);
});

test("a composition table of an unknown version is refused", async () => {
  const track = picture();
  assert.match(await refusalOf(track, FILE_SIZE, headWith(track, "ctts", box => { box[8] = 2; })), /version is invalid/);
});

test("an edit list that states more edits than it holds is refused", async () => {
  assert.match(await refusalOf(sound({ edits: [[1000, 0]], stated: { elst: 2 } })), /edit list is truncated/);
});

test("a size table that states 1000 sizes and holds 900 is refused with both numbers", async () => {
  assertStates(await refusalOf(picture({ size: 0, sizes: upTo(900).map(() => 10), count: 1000 })), [1000, 900]);
});

// ---------------------------------------------------------------------------------------------------------------
// Counts that disagree
// ---------------------------------------------------------------------------------------------------------------

const DISAGREE = [
  ["time table states 900 samples", { times: [[900, 40]] }, 900],
  ["time table states 1100 samples", { times: [[1100, 40]] }, 1100],
  ["composition table states 900 samples", { offsets: { runs: [[900, 80]] } }, 900],
  ["composition table states 1100 samples", { offsets: { runs: [[1100, 80]] } }, 1100],
  ["chunks hold 900 samples", { perChunk: [[1, 90]] }, 900],
  ["chunks hold 1100 samples", { perChunk: [[1, 110]] }, 1100],
  ["sync table names sample 1001", { sync: [1, 1001] }, 1001]
];
for (const [what, changes, stated] of DISAGREE) {
  test(`an MP4 whose ${what} of 1000 is refused with both numbers`, async () => {
    assertStates(await refusalOf(picture(changes)), [stated, 1000]);
  });
}

for (const [what, changes, stated] of [["time table states 900", { times: [[900, 40]] }, 900], ["chunks hold 900", { perChunk: [[1, 90]] }, 900]]) {
  test(`a text track whose ${what} samples of 1000 is refused with both numbers`, async () => {
    assertStates(await refusalOf(text(changes)), [stated, 1000]);
  });
}

test("a chunk run that begins after the last chunk is refused with both numbers", async () => {
  for (const first of [11, 12]) assertStates(await refusalOf(picture({ perChunk: [[1, 100], [first, 100]] })), [first, 10]);
});

const ELEVEN = { chunks: upTo(11).map(at => MEDIA + at * 900) };
const DISORDERED = [
  ["chunk runs that begin after the first chunk and hold every sample", { ...ELEVEN, perChunk: [[2, 100]] }],
  ["a last chunk run of no samples", { ...ELEVEN, perChunk: [[1, 100], [11, 0]] }],
  ["chunk runs that begin after the first chunk", { perChunk: [[2, 100]] }],
  ["chunk runs that go back", { perChunk: [[1, 100], [5, 100], [3, 100]] }],
  ["two chunk runs that begin at one chunk", { perChunk: [[1, 100], [5, 100], [5, 100]] }],
  ["a chunk run of no samples", { perChunk: [[1, 100], [5, 0]] }],
  ["sync samples that go back", { sync: [1, 500, 400] }],
  ["a sync sample stated twice", { sync: [1, 500, 500] }],
  ["a sync sample 0", { sync: [0, 500] }]
];
for (const [what, changes] of DISORDERED) {
  test(`an MP4 with ${what} is refused`, async () => { await refusalOf(picture(changes)); });
}

// ---------------------------------------------------------------------------------------------------------------
// Statements the file or the clock cannot hold
// ---------------------------------------------------------------------------------------------------------------

test("samples of one size that are together more than the file are refused with its size", async () => {
  // One byte too few for 1000 samples of 10 bytes, wherever they lie.
  const message = await refusalOf(picture({ chunks: upTo(10).map(() => 0), size: 2000 }), 1_999_999);
  assertStates(message, ["2000000|1000", 1_999_999]);
  assert.equal((await containerOf(sound({ chunks: upTo(10).map(() => 0), size: 2000 }), 2_000_000).readPacketIndex()).frameCountOf(1), 1000);
});

/** 100 samples with their own sizes, each in a chunk of its own at one address; `stated` bytes together. */
const atOneAddress = stated => ({ times: [[100, 40]], offsets: null, sync: null, size: 0,
  sizes: upTo(100).map(at => (at < 99 ? 1000 : stated - 99_000)), perChunk: [[1, 1]], chunks: upTo(100).map(() => 0) });

for (const [kind, track] of [["picture", picture], ["sound", sound]]) {
  test(`a ${kind} whose samples of their own sizes share bytes and state one byte more than the file is refused`,
    async () => {
      assertStates(await refusalOf(track(atOneAddress(100_000)), 99_999), [100_000, 99_999]);
    });

  test(`a ${kind} whose samples of their own sizes share bytes and state as many as the file is read`, async () => {
    const index = await containerOf(track(atOneAddress(100_000)), 100_000).readPacketIndex();
    assert.equal(index.frameCountOf(1), 100);
  });
}

test("40,000 samples of a megabyte at one place end the read as media-read-failed and keep nothing admitted",
  async t => {
    const count = 40_000, fileSize = 68_108_864;
    const lines = [];
    for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
    const head = movieHead([sound({ times: [[count, 40]], offsets: null, sync: null, size: 0,
      sizes: upTo(count).map(() => 1_000_000), perChunk: [[1, 1]], chunks: upTo(count).map(() => 0) })]);
    const file = sparseFile([[0, head]], fileSize);
    const memory = countedMemory();
    const answer = await new ContainerOrchestrator().inspect({ ...file, sourceKey: "source", fileIndex: 0, label: "film.mp4",
      requestId: "asked", packetMemory: memory.port }, "packets");
    assert.deepEqual([answer.kind, answer.reason], ["terminal", "media-read-failed"]);
    assertStates(answer.message, [40_000_000_000, fileSize]);
    // The movie box may stay held by the container; the table of 40,000 samples may not.
    assert.ok(memory.held <= head.length, `${memory.held} bytes stay admitted for a movie of ${head.length}`);
    assert.deepEqual(lines.filter(line => line.includes("terminal=")),
      [`media request=asked terminal=media-read-failed: ${answer.message}`]);
  });

test("a text track whose samples state more bytes than the file leaves the film to its other tracks", async () => {
  const film = movieHead([picture(), { ...text(atOneAddress(100_000)), id: 2 }]);
  const index = await containerOf(picture(), FILE_SIZE, { head: film }).readPacketIndex();
  assert.equal(index.frameCountOf(1), 1000);
  assert.equal(index.frameCountOf(2), 0);
});

test("a sample past the end of the file is refused with the file's size", async () => {
  const last = { times: [[1, 40]], offsets: null, sync: null, perChunk: [[1, 1]], chunks: [FILE_SIZE - 9] };
  const message = await refusalOf(picture(last));
  assertStates(message, [`${FILE_SIZE - 9}|${FILE_SIZE}|${FILE_SIZE + 1}`, FILE_SIZE]);
  assert.equal((await containerOf(picture({ ...last, chunks: [FILE_SIZE - 10] })).readPacketIndex()).frameCountOf(1), 1);
});

test("sample times that add up past the safe integers are refused", async () => {
  const count = 2 ** 22;
  const long = { times: [[count, 2 ** 32 - 1]], offsets: null, sync: null, size: 1, perChunk: [[1, count]], chunks: [MEDIA] };
  assert.ok(count * (2 ** 32 - 1) > Number.MAX_SAFE_INTEGER);
  await refusalOf(sound(long), MEDIA + count);
});

// ---------------------------------------------------------------------------------------------------------------
// The answer and the log line
// ---------------------------------------------------------------------------------------------------------------

for (const [kind, track] of [["picture", picture], ["text", text]]) {
  test(`a damaged ${kind} table ends the read as media-read-failed, and its log line states both numbers`, async t => {
    const lines = [];
    for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
    const file = sparseFile([[0, movieHead([track({ times: [[900, 40]] })])]], FILE_SIZE);
    const answer = await new ContainerOrchestrator().inspect({ ...file, sourceKey: "source", fileIndex: 0, label: "film.mp4",
      requestId: "asked", packetMemory: countedMemory(MEDIA).port }, "packets");
    assert.deepEqual([answer.kind, answer.reason], ["terminal", "media-read-failed"]);
    assertStates(answer.message, [900, 1000]);
    assert.deepEqual(lines.filter(line => line.includes("terminal=")),
      [`media request=asked terminal=media-read-failed: ${answer.message}`]);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// A film cut inside a size table: the track table reads the table for the track's rate (torrent-tv/meta#574)
// ---------------------------------------------------------------------------------------------------------------

/**
 * 1000 samples of 10 bytes over 40 seconds, which is 2 kbit/s. The film ends `bytes` into the payload of its size table,
 * whose first 12 bytes are its header and each further 4 one size; what the `moov` holds after that is not in the file.
 */
function cutInSizes(kind, bytes, changes = { size: 0, sizes: upTo(1000).map(() => 10) }) {
  const track = kind(changes), head = movieHead([track]);
  head.writeUInt32BE(40_000, head.indexOf("mdhd") + 20);
  return containerOf(track, head.indexOf("stsz") + 4 + bytes, { head });
}

/** The statement the track table of a cut film is refused with. */
async function cutRefusalOf(container) {
  let refusal = null;
  await assert.rejects(container.readTracks(), error => {
    refusal = error;
    return isStated(error) && error.message.startsWith("MP4 ");
  });
  return refusal.message;
}

for (const [name, kind] of [["picture", picture], ["sound", sound]]) {
  test(`a ${name} whose size table is held to its last byte gives the track its rate`, async () => {
    const [track] = await cutInSizes(kind, 12 + 4000).readTracks();
    assert.equal(track.bitrateKbps, 2);
  });

  test(`a ${name} whose size table of one size is held to the end of its header gives the track its rate`, async () => {
    const [track] = await cutInSizes(kind, 12, { size: 10, count: 1000 }).readTracks();
    assert.equal(track.bitrateKbps, 2);
  });

  test(`a ${name} cut one byte before the end of its size table is refused with both numbers`, async () => {
    assertStates(await cutRefusalOf(cutInSizes(kind, 12 + 3999)), [1000, 999]);
  });

  test(`a ${name} cut after 100 of the 1000 sizes it states is refused with both numbers`, async () => {
    assertStates(await cutRefusalOf(cutInSizes(kind, 12 + 400)), [1000, 100]);
  });

  test(`a ${name} cut inside the header of its size table is refused`, async () => {
    await cutRefusalOf(cutInSizes(kind, 11));
  });
}

test("a film cut inside a size table ends the read of its tracks as media-read-failed with the reader's words",
  async t => {
    for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, () => {});
    const { readRange, fileSize } = cutInSizes(sound, 12 + 400);
    const answer = await new ContainerOrchestrator().inspect({ readRange, fileSize, sourceKey: "source", fileIndex: 0,
      label: "film.mp4", requestId: "asked", packetMemory: countedMemory(MEDIA).port }, "tracks");
    assert.deepEqual([answer.kind, answer.reason, answer.isUnexpected], ["terminal", "media-read-failed", undefined]);
    assertStates(answer.message, [1000, 100]);
  });
