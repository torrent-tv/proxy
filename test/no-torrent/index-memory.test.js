import assert from "node:assert/strict";
import test from "node:test";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { divideAllowance } from "../../services/storage/allowance.js";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { RetainedBytes } from "../../services/media/container/RetainedBytes.js";
import { RetainedReads } from "../../services/media/container/RetainedReads.js";
import { setImmediate } from "node:timers/promises";
import { directSegmentInput } from "../../services/media/direct-segment-input.js";
import { ID, buildMatroska, clusterData, element, trackEntry, uintElement } from "./helpers/matroska-file.js";
import { movieFragment } from "./helpers/mp4-fragments.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { minuteOfFilm, partsOf, readerOf } from "./helpers/open-dml-avi.js";
import { settle } from "./helpers/wait.js";

test("retained declaration ranges share reads and reserve memory before each range", async () => {
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  const ranges = new RetainedReads(memory.forFile("source", 0));
  let reads = 0;
  const read = (start, end) => { reads++; return Buffer.alloc(end - start + 1); };
  await assert.rejects(ranges.read(10, 19, read), IndexMemoryUnavailable);
  assert.equal(reads, 0);
  memory.allow(10);
  const [first, second] = await Promise.all([ranges.read(10, 19, read), ranges.read(10, 19, read)]);
  assert.equal(first, second);
  assert.equal(first.buffer.byteLength, first.length);
  assert.equal(reads, 1);
  await assert.rejects(ranges.read(20, 29, read), IndexMemoryUnavailable);
  assert.equal(memory.held(), 10);
  memory.allow(20);
  await assert.rejects(ranges.read(20, 29, () => null), /incomplete/);
  assert.equal(memory.held(), 10);
  await ranges.read(20, 29, read);
  assert.equal(memory.held(), 20);
  assert.equal(memory.packetBytes(), 0);
  memory.forget("source");
  assert.equal(memory.held(), 0);
  await assert.rejects(ranges.read(10, 19, read), /forgotten/);
});

test("source retirement releases in-flight declaration ranges exactly once", async () => {
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  memory.allow(10);
  const ranges = new RetainedReads(memory.forFile("source", 0));
  let finish;
  const pending = ranges.read(0, 9, () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  memory.forget("source");
  finish(Buffer.alloc(10));
  await assert.rejects(pending, /forgotten/);
  assert.equal(memory.held(), 0);
});

test("retained metadata bytes reserve before reading and release on absence or source retirement", async () => {
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  const allocation = new RetainedBytes(memory.forFile("source", 0));
  let reads = 0;
  const read = () => { reads++; return Buffer.alloc(32); };
  await assert.rejects(allocation.read(32, read), IndexMemoryUnavailable);
  assert.equal(reads, 0);
  memory.allow(32);
  await assert.rejects(allocation.read(32, () => { throw new Error("Missing bytes"); }), /Missing bytes/);
  assert.equal(memory.held(), 0);
  await allocation.read(32, read);
  assert.equal(memory.held(), 32);
  assert.equal(memory.packetBytes(), 0);
  memory.forget("source");
  assert.equal(memory.held(), 0);
  await assert.rejects(allocation.read(32, read), /no longer available/);
});

test("retiring a source during its metadata read cannot retain its result or release memory twice", async () => {
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  memory.allow(32);
  const allocation = new RetainedBytes(memory.forFile("source", 0));
  let complete;
  const pending = allocation.read(32, () => new Promise(resolve => { complete = resolve; }));
  memory.forget("source");
  complete(Buffer.alloc(32));
  await assert.rejects(pending, /forgotten/);
  assert.equal(memory.held(), 0);
});

test("a pending media read resumes through the shared budget after held encode input is released", async () => {
  const reader = new ContainerOrchestrator();
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: 131072 } });
  budget.defineResource({ name: "memory", readFree: async () => 1024 * 1024 });
  const requests = new MediaReadRequests({ read: params => reader.inspect(params, "packets") });
  const memory = new IndexMemory({ reviseBudget: () => { void budget.revise(); }, changed: () => requests.memoryChanged() });
  budget.register({ name: "indexes", resource: "memory", held: () => memory.held(), wanted: () => memory.wanted(),
    required: () => memory.required(), allow: bytes => memory.allow(bytes) });
  let inputHeld = 131072;
  budget.register({ name: "encode input", resource: "memory", held: () => inputHeld, wanted: () => inputHeld,
    required: () => inputHeld, allow() {} });
  const records = new PacketRecords(memory.forFile("source", 0));
  reader.cache.set("source:0", { readPacketIndex: async () => {
    if (!records.length) records.push({ pts: 0, duration: 1, ranges: [[0, 0]] });
    return records;
  } });
  let complete;
  const completed = new Promise(resolve => { complete = resolve; });
  const params = { sourceKey: "source", fileIndex: 0,
    onReadStart: () => requests.memoryRevision(),
    onReadResult: (statement, result, revision) => {
      requests.record(params, statement, result, 0, revision);
      if (result.kind === "result") complete(result);
    } };
  assert.equal((await reader.inspect(params, "packets")).kind, "needs-memory");
  await budget.revise();
  assert.equal(memory.held(), 0, "an index cannot take bytes still held by an encoder");
  inputHeld = 0;
  await budget.revise();
  assert.equal((await completed).value.length, 1);
  assert.equal(memory.held(), 8192);
  requests.forget("source");
  memory.forget("source");
  assert.equal(memory.held(), 0);
});

test("index ownership reserves actual blocks and failed reconstruction retains its measured need", async () => {
  let revisions = 0, changes = 0;
  const memory = new IndexMemory({ reviseBudget: () => { revisions++; }, changed: () => { changes++; } });
  const records = new PacketRecords(memory.forFile("source", 0));
  const packet = { pts: 0, duration: 1, ranges: [[0, 0]] };
  assert.throws(() => records.push(packet), IndexMemoryUnavailable);
  assert.equal(memory.held(), 0);
  assert.equal(memory.wanted(), 8192);
  await Promise.resolve();
  assert.equal(revisions, 1);
  memory.allow(8192);
  for (let index = 0; index < Math.floor(4096 / 72); index++) records.push(packet);
  assert.equal(memory.held(), records.allocatedBytes);
  assert.throws(() => records.push(packet), IndexMemoryUnavailable);
  assert.equal(memory.wanted(), 16384);
  records.dispose();
  assert.equal(memory.held(), 0);
  assert.equal(memory.wanted(), 16384);
  memory.forget("source");
  assert.equal(memory.wanted(), 0);
  assert.ok(changes > 0);
  assert.throws(() => records.push(packet), /released/);
});

test("an indivisible index allocation cannot be starved by a large piece-cache request", () => {
  const shares = divideAllowance([131072, 2 ** 40], 2 ** 30, [131072, 0]);
  assert.equal(shares[0], 131072);
  assert.equal(shares.reduce((sum, value) => sum + value, 0), 2 ** 30);
  assert.deepEqual(divideAllowance([100, 100], 100, [100, 100]), [50, 50]);
  assert.deepEqual(divideAllowance([100, 100], 300, [100, 0]), [100, 100]);
});

test("a held table is allowed its next growth before it asks for it", async () => {
  // r58 (torrent-tv/meta#178): allowed exactly what it held, each doubling of
  // a table's blocks was refused first, and its read tried again.
  const memory = new IndexMemory({ reviseBudget() {}, changed() {}, growthBytes: 131072 });
  assert.equal(memory.wanted(), 0, "nothing held, nothing kept free");
  memory.allow(8192);
  const records = new PacketRecords(memory.forFile("source", 0));
  records.push({ pts: 0, duration: 1, ranges: [[0, 0]] });
  assert.equal(memory.wanted(), 8192 + 131072);
  memory.allow(memory.wanted());
  for (let index = 1; index < 600; index++) records.push({ pts: index, duration: 1, ranges: [[0, 0]] });
  assert.ok(records.length === 600, "growth within the free margin is not refused");
  records.dispose();
  memory.forget("source");
});

// torrent-tv/meta#503: a refusal that is kept states its need again, and is woken when it fits.

/** BACKSTOP: only a regression that never answers reaches it. */
const LIMIT = { timeout: 30_000 };

/** A memory that counts what it asks of the budget and how often it wakes the waiting reads. */
function countedMemory() {
  const counts = { changes: 0, revisions: 0 };
  const memory = new IndexMemory({ reviseBudget: () => { counts.revisions++; }, changed: () => { counts.changes++; } });
  return { memory, counts };
}

/** A reservation of the real memory for one record of a file. */
const holderOf = (memory, sourceKey, fileIndex = 0) => memory.forFile(sourceKey, fileIndex).forRecord({ dispose() {} }, "index");

/** The claimant the server registers for this memory, under a budget with a fixed allowance. */
function budgetOver(memory, bytes) {
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes } });
  budget.defineResource({ name: "memory", readFree: async () => bytes });
  budget.register({ name: "media metadata", resource: "memory", held: () => memory.held(), wanted: () => memory.wanted(),
    required: () => memory.required(), allow: allowed => memory.allow(allowed) });
  return budget;
}

test("a refusal that is asked of again states the total its file must hold, once for each rise", { ...LIMIT }, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "source").reserve(80), true);
  const owner = memory.forFile("source", 0);
  for (let ask = 0; ask < 100; ask++) {
    assert.equal(owner.fits(40), false);
    await settle();
  }
  assert.deepEqual([memory.wanted(), counts.revisions], [120, 1]);
  assert.equal(owner.fits(60), false);
  await settle();
  assert.deepEqual([memory.wanted(), counts.revisions], [140, 2]);
  assert.equal(owner.fits(20), true, "what fits is answered and adds no need");
  await settle();
  assert.deepEqual([memory.wanted(), counts.revisions], [140, 2]);
});

test("two refused needs of one file are both given by a budget with room, each asked again when woken", { ...LIMIT }, async () => {
  const waiting = new Map([["first", 100], ["second", 60]]);
  const records = new Map();
  let memory;
  const wake = () => {
    for (const [name, bytes] of waiting) {
      if (memory.forFile("source", 0).fits(bytes) && records.get(name).reserve(bytes)) waiting.delete(name);
    }
  };
  memory = new IndexMemory({ reviseBudget() {}, changed: () => wake() });
  const budget = budgetOver(memory, 1000);
  for (const [name, bytes] of waiting) {
    records.set(name, holderOf(memory, "source"));
    assert.equal(records.get(name).reserve(bytes), false);
  }
  // One revision gives the larger need, the next the total the other then states.
  for (let revision = 0; revision < 2; revision++) {
    await budget.revise();
    await settle();
  }
  assert.deepEqual([...waiting.keys()], []);
  assert.equal(memory.held(), 160);
});

test("refused needs of two files are asked of the budget together, and both are given", LIMIT, async () => {
  const { memory } = countedMemory();
  const budget = budgetOver(memory, 1000);
  const first = holderOf(memory, "first"), second = holderOf(memory, "second");
  assert.equal(first.reserve(100), false);
  assert.equal(second.reserve(60), false);
  assert.equal(memory.wanted(), 160);
  await budget.revise();
  assert.equal(first.reserve(100), true);
  assert.equal(second.reserve(60), true);
});

test("a release under an unchanged allowance wakes the waiting reads once, and the reservation is then given", { ...LIMIT }, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "source").reserve(60), true);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(40), true);
  const refused = holderOf(memory, "source");
  assert.equal(refused.reserve(30), false);
  const before = counts.changes;
  other.release(40);
  await settle(3);
  assert.equal(counts.changes - before, 1);
  assert.equal(refused.reserve(30), true);
});

test("several releases made together wake the waiting reads once", { ...LIMIT }, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const first = holderOf(memory, "first"), second = holderOf(memory, "second");
  assert.equal(first.reserve(50), true);
  assert.equal(second.reserve(50), true);
  assert.equal(holderOf(memory, "third").reserve(40), false);
  const before = counts.changes;
  first.release(50);
  second.release(50);
  await settle(3);
  assert.equal(counts.changes - before, 1);
});

test("a release that does not make a refused total fit wakes nothing", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  assert.equal(holderOf(memory, "source").reserve(40), false);
  const before = counts.changes;
  other.release(20);
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("the release of what a refused read had itself reserved wakes nothing", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(150);
  const record = holderOf(memory, "source");
  assert.equal(record.reserve(100), true);
  assert.equal(record.reserve(100), false);
  const before = counts.changes;
  record.release(100);
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("a release that gives room after one that did not wakes the waiting reads", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  assert.equal(holderOf(memory, "source").reserve(40), false);
  const before = counts.changes;
  other.release(20);
  await settle(3);
  other.release(20);
  await settle(3);
  assert.equal(counts.changes - before, 1);
});

test("the same allowance given again wakes nothing", LIMIT, () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "source").reserve(200), false);
  const before = counts.changes;
  memory.allow(100);
  assert.equal(counts.changes - before, 0);
});

for (const order of [[50, 20], [20, 50]]) test(`the least total refused of a file decides whether a release wakes, refused ${order.join(" then ")}`, { ...LIMIT }, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  const record = holderOf(memory, "source");
  for (const bytes of order) assert.equal(record.reserve(bytes), false);
  const before = counts.changes;
  other.release(20);
  await settle(3);
  assert.equal(counts.changes - before, 1, "20 bytes now fit beside 70, 50 do not");
});

test("a total refused under an earlier allowance wakes nothing after the allowance has changed", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  assert.equal(holderOf(memory, "source").reserve(30), false);
  memory.allow(110);
  const before = counts.changes;
  other.release(50);
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("a forgotten file's need is not asked of the budget, and a later ask is refused and states nothing", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "other").reserve(40), true);
  const owner = memory.forFile("source", 0);
  const record = owner.forRecord({ dispose() {} }, "index");
  assert.equal(record.reserve(200), false);
  assert.equal(memory.wanted(), 240);
  memory.forget("source");
  await settle(3);
  const revisions = counts.revisions;
  assert.equal(memory.wanted(), 40);
  assert.equal(owner.fits(10), false);
  assert.equal(record.reserve(10), false);
  await settle(3);
  assert.deepEqual([memory.wanted(), counts.revisions], [40, revisions]);
});

test("the answer to a refused read names the media metadata's held and allowed bytes and what its file must hold", { ...LIMIT }, async () => {
  const film = minuteOfFilm();
  const reader = readerOf(film);
  const containers = new ContainerOrchestrator();
  const { memory } = countedMemory();
  const ask = (statement, packetInterval = null) => containers.inspect({ sourceKey: "film", fileIndex: 0, fileSize: film.bytes.length,
    portionBytes: 64 * 1024, readRange: reader.readRange, packetMemory: memory.forFile("film", 0), packetInterval }, statement);
  memory.allow(Number.MAX_SAFE_INTEGER);
  assert.equal((await ask("tracks")).kind, "result");
  const own = memory.held();
  assert.ok(own > 0);
  assert.equal(holderOf(memory, "other").reserve(5000), true);
  memory.allow(memory.held() + 1);
  const answer = await ask("source-ranges", { from: 0, to: 4, trackIds: [0] });
  assert.equal(answer.kind, "needs-memory");
  assert.deepEqual(answer.memory, { owner: "media metadata", held: own + 5000, allowed: own + 5001, file: own + answer.bytes });
});

// torrent-tv/meta#503: reads of files short of memory take turns, and a need whose room others took is stated again.

for (const [how, ask] of [["reserved", one => one.record.reserve(100)], ["asked whether it fits", one => one.owner.fits(100)]]) {
  test(`a need whose room another file took is stated to the budget again at the same total, ${how}`, { ...LIMIT },
    async () => {
      let budget = null;
      const memory = new IndexMemory({ reviseBudget: () => { void budget.revise(); }, changed() {} });
      budget = budgetOver(memory, 1000);
      const owner = memory.forFile("source", 0);
      const one = { owner, record: owner.forRecord({ dispose() {} }, "index") };
      assert.equal(ask(one), false);
      await settle();
      // The budget made room for the first file, and another took it.
      assert.equal(holderOf(memory, "other").reserve(100), true);
      assert.equal(ask(one), false);
      await settle();
      assert.equal(one.record.reserve(100), true);
    });
}

test("a need raised inside the margin kept for growth is stated to the budget", LIMIT, async () => {
  let revisions = 0;
  const memory = new IndexMemory({ reviseBudget: () => { revisions++; }, changed() {}, growthBytes: 1000 });
  memory.allow(100);
  const record = holderOf(memory, "source");
  assert.equal(record.reserve(80), true);
  assert.equal(record.reserve(100), false);
  await settle();
  assert.equal(record.reserve(150), false);
  await settle();
  assert.equal(revisions, 2);
});

test("what is wanted is compared with the last revision, not with a larger one before it", LIMIT, async () => {
  let revisions = 0;
  const memory = new IndexMemory({ reviseBudget: () => { revisions++; }, changed() {} });
  assert.equal(holderOf(memory, "gone").reserve(500), false);
  await settle();
  memory.forget("gone");
  await settle();
  const record = holderOf(memory, "source");
  assert.equal(record.reserve(100), false);
  await settle();
  memory.allow(100);
  assert.equal(holderOf(memory, "other").reserve(100), true);
  const before = revisions;
  assert.equal(record.reserve(100), false);
  await settle();
  assert.equal(revisions - before, 1);
});

/** More than any of these files holds: a file refused this much stays short of memory. */
const SHORT_BY = 2 ** 30;

/**
 * Files of one generated AVI read by one set of containers over one memory of indexes. `log` has the file of each range read,
 * in the order the reads began.
 */
function filesReading() {
  const containers = new ContainerOrchestrator();
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  const film = minuteOfFilm();
  const log = [];
  /** A file: `hasMemory` to be read with, `isShort` of it, its reads kept until `release` with `isKept`, its bytes not there with `isMissing`. */
  const open = (sourceKey, { isShort = true, isKept = false, isMissing = false, hasMemory = true, onTimed } = {}) => {
    const owner = memory.forFile(sourceKey, 0);
    if (isShort) {
      memory.allow(0);
      assert.equal(owner.fits(SHORT_BY), false);
    }
    memory.allow(Number.MAX_SAFE_INTEGER);
    let release = () => {};
    const kept = isKept ? new Promise(resolve => { release = resolve; }) : null;
    const withdrawal = new AbortController();
    const reader = readerOf(film, { missing: isMissing ? [{ start: 0, end: film.bytes.length - 1 }] : [] });
    /* test-double: {"collaborator":"the moment the torrent store answers a read, and its failure","reason":"uncontrolled-nondeterminism","evidence":"no real interface keeps one read unanswered while others are asked, and the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"every range is answered by the reader over the file's bytes, or fails as a read of the store fails"} */
    const readRange = async (start, end) => {
      log.push(sourceKey);
      await setImmediate();
      await kept;
      return reader.readRange(start, end);
    };
    const params = { sourceKey, fileIndex: 0, requestId: sourceKey, fileSize: film.bytes.length, portionBytes: 64 * 1024, readRange,
      ...(hasMemory ? { packetMemory: owner } : {}), signal: withdrawal.signal, ...(onTimed ? { onTimed } : {}) };
    return { release: how => release(how), withdraw: () => withdrawal.abort(), ask: (statement = "tracks") => containers.inspect(params, statement) };
  };
  return { open, log };
}

test("reads of files short of metadata memory run one at a time", { ...LIMIT }, async () => {
  const files = filesReading();
  const first = files.open("first", { isKept: true }), second = files.open("second"), plain = files.open("plain", { isShort: false });
  const answers = [first.ask(), second.ask()];
  // A file that is not short is read whole meanwhile: by then a read that does not wait has begun.
  assert.equal((await plain.ask()).kind, "result");
  assert.ok(!files.log.includes("second"), "the second short file is not read while the first is");
  first.release();
  assert.deepEqual((await Promise.all(answers)).map(answer => answer.kind), ["result", "result"]);
  assert.ok(files.log.lastIndexOf("first") < files.log.indexOf("second"));
});

test("a file that is not short does not wait for the reads of the files that are", LIMIT, async () => {
  const files = filesReading();
  const first = files.open("first", { isKept: true }), second = files.open("second"), plain = files.open("plain", { isShort: false });
  const answers = [first.ask(), second.ask()];
  assert.equal((await plain.ask()).kind, "result");
  assert.equal((await plain.ask("media-info")).kind, "result");
  assert.equal((await files.open("bare", { isShort: false, hasMemory: false }).ask()).kind, "result");
  first.release();
  await Promise.all(answers);
});

test("a statement of a short file that is answered without reading waits for no other file", LIMIT, async () => {
  const files = filesReading();
  const second = files.open("second");
  assert.equal((await second.ask()).kind, "result");
  const first = files.open("first", { isKept: true });
  const reading = first.ask();
  assert.equal((await second.ask()).kind, "result");
  first.release();
  await reading;
});

for (const [what, options, end, expected] of [
  ["whose bytes fail to be read", {}, first => first.release(Promise.reject(new Error("the read failed"))), ["terminal", "media-read-failed"]],
  ["whose bytes are not there", { isMissing: true }, first => first.release(), ["needs-ranges", undefined]],
  ["withdrawn while it reads", {}, first => { first.withdraw(); first.release(); }, ["terminal", "request-obsolete"]],
  ["that ends in an error of its own", { onTimed() { throw new Error("timing failed"); } }, first => first.release(), null]
]) {
  test(`a read of a short file ${what} gives its turn to the next`, { ...LIMIT }, async () => {
    const files = filesReading();
    const first = files.open("first", { isKept: true, ...options }), second = files.open("second"),
      plain = files.open("plain", { isShort: false });
    const ended = first.ask().then(answer => [answer.kind, answer.reason], () => null);
    const next = second.ask();
    assert.equal((await plain.ask()).kind, "result");
    assert.ok(!files.log.includes("second"), "the second short file is not read while the first is");
    end(first);
    assert.deepEqual(await ended, expected);
    assert.equal((await next).kind, "result");
  });
}

test("a read withdrawn while it waits for its turn passes it on", { ...LIMIT }, async () => {
  const files = filesReading();
  const first = files.open("first", { isKept: true }), second = files.open("second"), third = files.open("third"),
    plain = files.open("plain", { isShort: false });
  const answers = [first.ask(), second.ask(), third.ask()];
  assert.equal((await plain.ask()).kind, "result");
  assert.ok(!files.log.includes("third"), "the third short file waits");
  second.withdraw();
  // Answered while the first is still read, and its place in the line gives nobody the turn.
  const withdrawn = await answers[1];
  assert.equal((await plain.ask("media-info")).kind, "result");
  assert.ok(!files.log.includes("third"), "the third short file still waits");
  first.release();
  const [, , last] = await Promise.all(answers);
  assert.deepEqual([withdrawn.kind, withdrawn.reason, last.kind], ["terminal", "request-obsolete", "result"]);
});

test("a read withdrawn before it asks for its turn is answered while another file has it", LIMIT, async () => {
  const files = filesReading();
  const first = files.open("first", { isKept: true }), second = files.open("second"), plain = files.open("plain", { isShort: false });
  const reading = first.ask();
  assert.equal((await plain.ask()).kind, "result");
  const late = second.ask();
  second.withdraw();
  assert.equal((await late).reason, "request-obsolete");
  first.release();
  await reading;
});

test("reads of short files take the turn in the order they asked for it", LIMIT, async () => {
  const files = filesReading();
  const first = files.open("first", { isKept: true }), second = files.open("second"), third = files.open("third");
  const answers = [first.ask(), second.ask(), third.ask()];
  await settle();
  first.release();
  await Promise.all(answers);
  assert.ok(files.log.indexOf("second") < files.log.indexOf("third"));
});

/** Chosen: ten times the most reads the design measured with turns (20). Nothing is tried again after this many. */
const MOST_READS = 200;

/**
 * Reads that wait as the server keeps them: the real containers and waiting reads over the memory of indexes, each read of a
 * file leaving the event loop. The allowance is what the test gives, or a budget's.
 */
function waitingReads() {
  const containers = new ContainerOrchestrator();
  const state = { reads: 0, wakes: 0, isStopped: false, budget: null, answers: new Map() };
  let requests = null;
  const memory = new IndexMemory({
    reviseBudget: () => { void state.budget?.revise(); },
    changed: () => { state.wakes++; if (!state.isStopped) requests.memoryChanged(); }
  });
  const read = (params, statement) => {
    if (++state.reads > MOST_READS) state.isStopped = true;
    return containers.inspect(params, statement);
  };
  requests = new MediaReadRequests({ read, failed: (_params, _statement, error) => { throw error; } });
  /** A file with these statements of it read while there is room for everything. */
  const open = async (sourceKey, { bytes, readRange }, first, packetInterval) => {
    const params = { sourceKey, fileIndex: 0, requestId: sourceKey, fileSize: bytes.length, portionBytes: 64 * 1024, packetInterval,
      packetMemory: memory.forFile(sourceKey, 0),
      readRange: async (start, end) => { await setImmediate(); return readRange(start, end); },
      onReadStart: () => ({ storage: requests.revision(sourceKey, 0), memory: requests.memoryRevision() }),
      onReadResult: (statement, result, revision) => {
        state.answers.set(sourceKey, result.kind);
        if (!state.isStopped) requests.record(params, statement, result, revision.storage, revision.memory);
      } };
    memory.allow(Number.MAX_SAFE_INTEGER);
    for (const statement of first) assert.equal((await containers.inspect(params, statement)).kind, "result");
    return params;
  };
  /**
   * `statement` asked of every file at once, with `headroom` bytes over what is held, until no read is being made: every read
   * that is tried again begins before the event loop turns.
   */
  const askAll = async (files, statement, headroom, beside = () => {}) => {
    memory.allow(memory.held() + headroom);
    Object.assign(state, { reads: 0, wakes: 0 });
    state.answers.clear();
    for (const params of files) void read(params, statement);
    beside();
    do await setImmediate();
    while (containers.activity().active && !state.isStopped);
  };
  /** A chapter walk of a file, its ranges leaving the event loop as its reads do. */
  const walk = params => containers.inspect({ ...params, readHeld: params.readRange, onReadStart: undefined, onReadResult: undefined },
    "chapters");
  return { memory, state, open, askAll, walk };
}

/** A minute of OpenDML AVI whose part headers are held and whose tables are not: the first 32 bytes of each `ix##` chunk. */
function aviWithoutTables() {
  const film = minuteOfFilm();
  return { bytes: film.bytes, readRange: readerOf(film, { missing: partsOf(film).map(part => ({ start: part.start + 32, end: part.end })) }).readRange };
}

/** The same film with everything held. */
function wholeAvi() {
  const film = minuteOfFilm();
  return { bytes: film.bytes, readRange: readerOf(film).readRange };
}

/** A fragmented MP4 of eight fragments, each of 500 pictures and 500 sound frames that state their durations. */
function fragmentedMp4() {
  const samples = 500;
  const bytes = movieFile({ movieDuration: 60_000, trackDefaults: [[1, 1001], [2, 1024]],
    tracks: [{ id: 1, kind: "video", timescale: 24_000, durations: [] }, { id: 2, kind: "audio", timescale: 48_000, durations: [] }],
    fragments: Array.from({ length: 8 }, (_, at) => movieFragment({ sequence: at + 1, runs: [[1, 1001], [2, 1024]].map(([id, ticks]) =>
      ({ id, samples, durations: Array(samples).fill(ticks), decodeTime: at * samples * ticks })) })) });
  return { bytes, readRange: (start, end) => bytes.subarray(start, end + 1) };
}

/** A Matroska file of eight clusters, each of 1000 pictures and 1000 sound frames, cued by its picture. */
function cuedMatroska() {
  const blocks = 1000;
  const withDuration = entry => element(ID.TRACK_ENTRY, Buffer.concat([entry.subarray(5), uintElement(0x23e383, 1_000_000)]));
  const blockOf = (track, at) => {
    const header = Buffer.from([0x80 | track, 0, 0, 0x80]);
    header.writeInt16BE(at, 1);
    return element(ID.SIMPLE_BLOCK, Buffer.concat([header, Buffer.alloc(4, 7)]));
  };
  const bytes = buildMatroska({ cues: [1],
    tracks: [withDuration(trackEntry({ number: 1, type: 1, codecId: "V_VP8" })), withDuration(trackEntry({ number: 2, type: 2, codecId: "A_AC3" }))],
    clusters: Array.from({ length: 8 }, (_, at) => ({ ticks: at * blocks, data: clusterData({ ticks: at * blocks,
      blocks: Array.from({ length: blocks }, (_, block) => [blockOf(1, block), blockOf(2, block)]).flat() }) })) }).file;
  return { bytes, readRange: (start, end) => bytes.subarray(start, end + 1) };
}

const AVI_RANGES = { statement: "source-ranges", packetInterval: { from: 0, to: 60 } };
const MP4_PACKETS = { statement: "packets", packetInterval: { from: 0, to: 4 } };

// The headrooms are ones at which reads of these files, tried again at every wake, refuse each other.
for (const { what, count, file, statement, packetInterval, headrooms } of [
  { what: "two AVI files with part headers held and tables missing", count: 2, file: aviWithoutTables, ...AVI_RANGES, headrooms: [4_000, 18_000] },
  { what: "three AVI files with part headers held and tables missing", count: 3, file: aviWithoutTables, ...AVI_RANGES, headrooms: [4_000, 18_000] },
  { what: "two fragmented MP4 files", count: 2, file: fragmentedMp4, ...MP4_PACKETS, headrooms: [513_365] },
  { what: "three fragmented MP4 files", count: 3, file: fragmentedMp4, ...MP4_PACKETS, headrooms: [48_128, 770_048] }
]) {
  for (const headroom of headrooms) {
    test(`the wakes and reads of ${what} end, ${headroom} bytes over their tracks`, { ...LIMIT }, async () => {
      const one = waitingReads();
      const files = [];
      for (let at = 0; at < count; at++) files.push(await one.open(`file-${at}`, file(), ["tracks"], packetInterval));
      await one.askAll(files, statement, headroom);
      assert.equal(one.state.isStopped, false, `${one.state.reads} reads, ${one.state.wakes} wakes`);
      assert.equal(one.state.answers.size, count, "every file's read was answered");
    });
  }
}

for (const { what, file, first, statement, packetInterval, headrooms } of [
  { what: "AVI", file: wholeAvi, first: ["tracks"], ...AVI_RANGES, headrooms: [0] },
  { what: "fragmented MP4", file: fragmentedMp4, first: ["tracks"], ...MP4_PACKETS, headrooms: [0] },
  { what: "Matroska", file: cuedMatroska, first: ["tracks", "media-info", "keyframes"], statement: "packets", headrooms: [0, 100_000, 200_000] }
]) {
  for (const headroom of headrooms) {
    test(`three ${what} files under a budget with room are all read, ${headroom} bytes allowed at first`, LIMIT, async () => {
      const one = waitingReads();
      const files = [];
      for (let at = 0; at < 3; at++) files.push(await one.open(`file-${at}`, file(), first, packetInterval));
      one.state.budget = budgetOver(one.memory, SHORT_BY);
      await one.askAll(files, statement, headroom);
      assert.deepEqual([one.state.isStopped, [...one.state.answers.values()]], [false, ["result", "result", "result"]]);
    });
  }
}

// torrent-tv/meta#503: what a refused read still needs decides its wake, and only reads that give memory back take turns.

/** `read` as one read of the file, in which what it reserves and releases is its own (`reading`). */
const inRead = async (owner, read) => owner.reading ? owner.reading(read) : read();

/** A promise and what settles it. */
function gate() {
  let open = () => {};
  const passed = new Promise(resolve => { open = resolve; });
  return { open, passed };
}

test("a release by another holder of the same file wakes its refused read once it covers what the read needs",
  { ...LIMIT }, async () => {
    const { memory, counts } = countedMemory();
    memory.allow(120);
    const owner = memory.forFile("source", 0);
    const other = holderOf(memory, "source");
    const record = owner.forRecord({ dispose() {} }, "index");
    assert.equal(other.reserve(100), true);
    await inRead(owner, () => assert.equal(record.reserve(50), false));
    const before = counts.changes;
    other.release(20);
    await settle(3);
    assert.equal(counts.changes - before, 0, "50 bytes do not fit beside 80");
    other.release(80);
    await settle(3);
    assert.equal(counts.changes - before, 1);
    assert.equal(record.reserve(50), true);
  });

test("a read that gives back one of its two reservations is not woken by that", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "other").reserve(50), true);
  const owner = memory.forFile("source", 0);
  const first = owner.forRecord({ dispose() {} }, "index"), second = owner.forRecord({ dispose() {} }, "index");
  const before = counts.changes;
  await inRead(owner, async () => {
    assert.equal(first.reserve(40), true);
    await setImmediate();
    assert.equal(second.reserve(20), false);
    first.release(40);
  });
  await settle(3);
  assert.equal(counts.changes - before, 0, "it needs 60 bytes beside 50 of 100");
});

test("a release by another file while the refused read still runs wakes it", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(50), true);
  const owner = memory.forFile("source", 0);
  const first = owner.forRecord({ dispose() {} }, "index"), second = owner.forRecord({ dispose() {} }, "index");
  const refused = gate(), end = gate();
  const before = counts.changes;
  const read = inRead(owner, async () => {
    assert.equal(first.reserve(40), true);
    assert.equal(second.reserve(20), false);
    refused.open();
    await end.passed;
    first.release(40);
  });
  await refused.passed;
  other.release(30);
  await settle(3);
  assert.equal(counts.changes - before, 1);
  end.open();
  await read;
});

test("a read that ends and keeps memory wakes the refused read of the same file", { ...LIMIT }, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "other").reserve(90), true);
  const owner = memory.forFile("source", 0);
  await inRead(owner, () => assert.equal(owner.forRecord({ dispose() {} }, "index").reserve(20), false));
  await settle(3);
  const before = counts.changes;
  const record = owner.forRecord({ dispose() {} }, "index");
  await inRead(owner, async () => {
    await setImmediate();
    assert.equal(record.reserve(5), true);
  });
  await settle(3);
  assert.equal(counts.changes - before, 1);
});

test("two reads of two files at once count their own bytes apart", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const files = ["first", "second"].map(sourceKey => {
    const owner = memory.forFile(sourceKey, 0);
    return { owner, held: owner.forRecord({ dispose() {} }, "index"), more: owner.forRecord({ dispose() {} }, "index") };
  });
  const [first, second] = files;
  const reserved = [gate(), gate()], refusal = gate(), release = gate(), end = gate();
  const reads = [
    inRead(first.owner, async () => {
      first.held.reserve(40);
      reserved[0].open();
      await refusal.passed;
      assert.equal(first.more.reserve(30), false);
      await release.passed;
      first.held.release(40);
      await end.passed;
    }),
    inRead(second.owner, async () => {
      second.held.reserve(40);
      reserved[1].open();
      await refusal.passed;
      assert.equal(second.more.reserve(25), false);
      await end.passed;
    })
  ];
  await Promise.all(reserved.map(one => one.passed));
  refusal.open();
  await settle(3);
  const before = counts.changes;
  release.open();
  await settle(3);
  // The first still needs 70 bytes beside 40, the second 25.
  assert.equal(counts.changes - before, 1);
  end.open();
  await Promise.all(reads);
});

/** A film with chapters to walk for, as Matroska, fragmented MP4 and AVI. */
const KINDS = { avi: wholeAvi, mp4: fragmentedMp4, matroska: cuedMatroska };

/**
 * Files of several containers over one memory of indexes and one set of containers. `log` has the file of each range read, the
 * ranges of a chapter walk with `:chapters` after it, in the order the reads began.
 */
function filesOfKinds() {
  const containers = new ContainerOrchestrator();
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  const log = [];
  /**
   * A file of one kind, its container made while nothing is short. `keep(what)` holds the reads of `what`, ranges of the file or
   * of its chapter walk, until `release`.
   */
  const open = async (sourceKey, kind, { probe = null } = {}) => {
    const { bytes, readRange } = probe ? { bytes: Buffer.alloc(64), readRange: (start, end) => Buffer.alloc(end - start + 1) } : KINDS[kind]();
    const kept = new Map();
    /* test-double: {"collaborator":"the moment the torrent store answers a read","reason":"uncontrolled-nondeterminism","evidence":"no real interface keeps one read unanswered while others are asked, and the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"every range is answered by the reader over the file's bytes"} */
    const readAs = name => async (start, end) => {
      log.push(name);
      await setImmediate();
      await kept.get(name)?.passed;
      return readRange(start, end);
    };
    const params = { sourceKey, fileIndex: 0, requestId: sourceKey, fileSize: bytes.length, portionBytes: 64 * 1024,
      readRange: readAs(sourceKey), readHeld: readAs(`${sourceKey}:chapters`), packetMemory: memory.forFile(sourceKey, 0),
      ...(probe ? { probe } : {}), ...(kind === "mp4" || kind === "matroska" ? { packetInterval: { from: 0, to: 4 } }
        : { packetInterval: { from: 0, to: 4, trackIds: [0] } }) };
    memory.allow(Number.MAX_SAFE_INTEGER);
    for (const statement of kind === "matroska" ? ["tracks", "media-info", "keyframes"] : ["tracks"]) {
      assert.equal((await containers.inspect(params, statement)).kind, "result");
    }
    const picture = kind === "avi" ? "source-ranges" : "packets";
    return {
      ask: (statement = picture) => containers.inspect(params, statement),
      makeShort() {
        memory.allow(0);
        assert.equal(params.packetMemory.fits(SHORT_BY), false);
        memory.allow(Number.MAX_SAFE_INTEGER);
      },
      keep(what = sourceKey) { kept.set(what, gate()); return () => kept.get(what).open(); }
    };
  };
  return { open, log };
}

test("while a chapter walk of a short file lasts, its own picture and that of another short file are answered",
  { ...LIMIT }, async () => {
    const files = filesOfKinds();
    const walked = await files.open("walked", "mp4"), other = await files.open("other", "avi"), plain = await files.open("plain", "avi");
    walked.makeShort();
    other.makeShort();
    const release = walked.keep("walked:chapters");
    const chapters = walked.ask("chapters");
    assert.equal((await plain.ask()).kind, "result");
    assert.ok(files.log.includes("walked:chapters"), "the walk is reading");
    const answered = [];
    // The two take turns, in either order.
    const pictures = [walked, other].map(async (file, at) => { answered[at] = (await file.ask()).kind; });
    try {
      // Each read leaves the event loop once: so many turns of it end so many reads.
      for (let turns = 0; turns < MOST_READS && Object.keys(answered).length < 2; turns++) await setImmediate();
      assert.deepEqual(answered, ["result", "result"], "neither waits for the walk");
    } finally {
      release();
      await Promise.all([chapters, ...pictures]);
    }
  });

test("a chapter walk of a short file does not wait for the read of another", { ...LIMIT }, async () => {
  const files = filesOfKinds();
  const first = await files.open("first", "avi"), walked = await files.open("walked", "matroska"), plain = await files.open("plain", "avi");
  first.makeShort();
  walked.makeShort();
  const release = first.keep();
  const reading = first.ask();
  const chapters = walked.ask("chapters");
  await plain.ask();
  await plain.ask();
  assert.ok(files.log.includes("walked:chapters"), "the walk reads while the first file's read lasts");
  release();
  await Promise.all([reading, chapters]);
});

/** An FFprobe of a file of no native format: one picture stream, whose packet scan lasts until `scan` is opened. */
function probeOf(scan) {
  /* test-double: {"collaborator":"FFprobe over the torrent's file","reason":"uncontrolled-nondeterminism","evidence":"the real probe reads a torrent's file over HTTP, which never runs on this machine, and no interface holds its scan while another file is read","preserves":"the declared stream and one packet of it are stated as FFprobe states them"} */
  return async (statement, accept) => {
    if (statement === "streams") {
      return { kind: "result", value: [{ kind: "stream", index: "0", codec_type: "video", codec_name: "vp8", width: "64", height: "64",
        r_frame_rate: "10/1", has_b_frames: "0" }, { kind: "format", format_name: "other", start_time: "0", duration: "1" }] };
    }
    await scan.passed;
    accept({ kind: "scan-start" });
    accept({ kind: "packet", stream_index: "0", pos: "20", size: "2", pts_time: "0", dts_time: "0", duration_time: "1", flags: "K_",
      data_hash: "SHA256:fb8e20fc2e4c3f248c60c39bd652f3c1347298bb977b8b4d5903b85055620603" });
    accept({ kind: "scan-end" });
    return { kind: "result", value: [] };
  };
}

for (const [what, kind, ownProbe] of [["a Matroska walk", "matroska", false], ["an FFprobe scan", "avi", true]]) {
  test(`reads of another short file do not wait for ${what} of a short one`, { ...LIMIT }, async () => {
    const files = filesOfKinds();
    const scan = gate();
    const scanned = await files.open("scanned", kind, ownProbe ? { probe: probeOf(scan) } : {});
    const other = await files.open("other", "avi"), plain = await files.open("plain", "avi");
    scanned.makeShort();
    other.makeShort();
    const release = ownProbe ? scan.open : scanned.keep();
    const scanning = scanned.ask("packets");
    await plain.ask();
    files.log.length = 0;
    const picture = other.ask();
    await plain.ask();
    assert.ok(files.log.includes("other"), "the other file's picture is read meanwhile");
    assert.equal((await picture).kind, "result");
    release();
    await scanning;
  });
}

for (const [first, second] of [["mp4", "avi"], ["avi", "mp4"]]) {
  test(`a read of a short ${second} file waits for the read of a short ${first} file, both with their containers`, LIMIT, async () => {
    const files = filesOfKinds();
    const one = await files.open("first", first), two = await files.open("second", second), plain = await files.open("plain", "avi");
    one.makeShort();
    two.makeShort();
    const release = one.keep();
    const reading = one.ask();
    const waiting = two.ask();
    files.log.length = 0;
    await plain.ask();
    await plain.ask();
    assert.ok(!files.log.includes("second"), "the second waits");
    release();
    assert.deepEqual((await Promise.all([reading, waiting])).map(answer => answer.kind), ["result", "result"]);
  });
}

for (const { what, count, file, statement, packetInterval, headroom } of [
  { what: "two AVI files with part headers held and tables missing", count: 2, file: aviWithoutTables, ...AVI_RANGES, headroom: 18_000 },
  { what: "three fragmented MP4 files", count: 3, file: fragmentedMp4, ...MP4_PACKETS, headroom: 770_048 }
]) {
  test(`the reads of ${what} end with chapter walks of one of them and of a Matroska file beside them`, LIMIT, async () => {
    const one = waitingReads();
    const files = [];
    for (let at = 0; at < count; at++) files.push(await one.open(`file-${at}`, file(), ["tracks"], packetInterval));
    const matroska = await one.open("walked", cuedMatroska(), ["tracks", "media-info", "keyframes"]);
    one.memory.allow(0);
    assert.equal(matroska.packetMemory.fits(SHORT_BY), false);
    const walks = [];
    await one.askAll(files, statement, headroom, () => {
      for (const params of [files[0], matroska]) walks.push(one.walk(params));
    });
    assert.equal(one.state.isStopped, false, `${one.state.reads} reads, ${one.state.wakes} wakes`);
    assert.deepEqual([one.state.answers.size, (await Promise.all(walks)).map(answer => answer.kind)], [count, ["result", "result"]]);
  });
}

for (const end of ["answers", "fails"]) {
  test(`a read that ${end} and keeps memory wakes a refused read of its file that is still running`, LIMIT, async () => {
    const { memory, counts } = countedMemory();
    memory.allow(100);
    assert.equal(holderOf(memory, "other").reserve(90), true);
    const owner = memory.forFile("source", 0);
    const record = owner.forRecord({ dispose() {} }, "index"), more = owner.forRecord({ dispose() {} }, "index");
    const refused = gate(), over = gate();
    const running = inRead(owner, async () => {
      assert.equal(record.reserve(20), false);
      refused.open();
      await over.passed;
    });
    await refused.passed;
    const before = counts.changes;
    const keeping = inRead(owner, async () => {
      assert.equal(more.reserve(5), true);
      if (end === "fails") throw new Error("the read failed");
    });
    await keeping.catch(() => {});
    await settle(3);
    assert.equal(counts.changes - before, 1);
    over.open();
    await running;
  });
}

test("a read that keeps memory wakes nothing when only another file has been refused", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  assert.equal(holderOf(memory, "refused").reserve(200), false);
  const owner = memory.forFile("source", 0);
  const before = counts.changes;
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(5));
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("a read that keeps memory wakes nothing for a refusal that an earlier wake has answered", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const owner = memory.forFile("source", 0);
  assert.equal(owner.forRecord({ dispose() {} }, "index").reserve(200), false);
  memory.allow(110);
  const before = counts.changes;
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(5));
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("a read that was refused and keeps no memory wakes no other refused read of its file as it ends", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const owner = memory.forFile("source", 0);
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(200));
  const before = counts.changes;
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(300));
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("after the wake of a read that kept memory, a release that leaves no room wakes nothing", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(80), true);
  const owner = memory.forFile("source", 0);
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(50));
  await inRead(owner, () => owner.forRecord({ dispose() {} }, "index").reserve(5));
  await settle(3);
  assert.equal(holderOf(memory, "source").reserve(50), false);
  const before = counts.changes;
  other.release(10);
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

test("a refusal of before the allowance changed does not lower what the same holder is refused afterwards", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  const record = holderOf(memory, "source");
  assert.equal(record.reserve(30), false);
  memory.allow(110);
  assert.equal(record.reserve(100), false);
  const before = counts.changes;
  other.release(30);
  await settle(3);
  assert.equal(counts.changes - before, 0);
});

for (const order of [[50, 20], [20, 50]]) test(`the least asked whether it fits decides whether a release wakes, asked ${order.join(" then ")}`, LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(90), true);
  const owner = memory.forFile("source", 0);
  for (const bytes of order) assert.equal(owner.fits(bytes), false);
  const before = counts.changes;
  other.release(20);
  await settle(3);
  assert.equal(counts.changes - before, 1);
});

test("a read that ended holding some of what it needs is woken once the rest has room", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(100);
  const other = holderOf(memory, "other");
  assert.equal(other.reserve(50), true);
  const owner = memory.forFile("source", 0);
  const first = owner.forRecord({ dispose() {} }, "index"), second = owner.forRecord({ dispose() {} }, "index");
  await inRead(owner, () => { assert.equal(first.reserve(40), true); assert.equal(second.reserve(20), false); });
  const before = counts.changes;
  other.release(10);
  await settle(3);
  assert.equal(counts.changes - before, 1, "20 bytes fit beside 80");
});

test("a read that asked whether more fits and gives back what it had is not woken by that", LIMIT, async () => {
  const { memory, counts } = countedMemory();
  memory.allow(150);
  const owner = memory.forFile("source", 0);
  const record = owner.forRecord({ dispose() {} }, "index");
  const before = counts.changes;
  await inRead(owner, async () => {
    assert.equal(record.reserve(100), true);
    assert.equal(owner.fits(100), false);
    record.release(100);
    await settle(3);
  });
  assert.equal(counts.changes - before, 0);
});

for (const [what, file, read, opening] of [
  ["a Matroska read, which takes no turn", cuedMatroska,
    (containers, params) => containers.inspect({ ...params, requestId: "packets", packetInterval: { from: 0, to: 4 } }, "packets"),
    (containers, params) => containers.inspect({ ...params, requestId: "tracks" }, "tracks")],
  ["a segment's input read directly, beside the file's queue", wholeAvi, async (containers, params) => {
    await containers.inspect({ ...params, requestId: "tracks", packetMemory: undefined }, "tracks");
    const container = await containers.containerFor(params);
    container.packetMemory = params.packetMemory;
    return directSegmentInput(container, { interval: { from: 0, to: 4, trackIds: [0] }, tracks: await container.readTracks(), mode: "transcode" });
  }]
]) {
  test(`${what} and keeps memory wakes the refused read of its file`, LIMIT, async () => {
    const { memory, counts } = countedMemory();
    const owner = memory.forFile("film", 0);
    const { bytes, readRange } = file();
    const params = { sourceKey: "film", fileIndex: 0, fileSize: bytes.length, portionBytes: 64 * 1024, readRange, packetMemory: owner };
    memory.allow(2 ** 30);
    const containers = new ContainerOrchestrator();
    if (opening) assert.equal((await opening(containers, params)).kind, "result");
    assert.equal(owner.forRecord({ dispose() {} }, "index").reserve(2 ** 31), false);
    const before = counts.changes, held = memory.held();
    await read(containers, params);
    await settle(3);
    assert.ok(memory.held() > held, "the read keeps memory");
    assert.equal(counts.changes - before, 1);
  });
}
