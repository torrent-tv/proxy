/**
 * @file What the main thread sends to the torrent thread and what it does with
 * the answers: every question is an event of the contract, an answer reaches
 * who asked by the id it names, and one that is not what the contract says ends
 * the wait with an error and changes nothing else (torrent-tv/meta#574, AC 2.1
 * and 2.2; OpenSpec `thread-messages`).
 *
 * The worker is an emitter (`helpers/fake-torrent-worker.js`); no thread is
 * started and no torrent is reached.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PREFIX, UUID, droppedLines, typeOf } from "./helpers/contract-events.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";
import { ANSWERS, FROM_MAIN, FROM_TORRENT, MAIN_THREAD, answerTo, spoiledData, threadEvent, threadSample } from "./helpers/inside-events.js";
import { joinedThreads } from "./helpers/joined-threads.js";
import { linesOf } from "./helpers/unexpected-error.js";
import { settle, turnsUntil } from "./helpers/wait.js";

/** A backstop: a question that is never answered fails instead of keeping the run. */
const BOUND = { timeout: 5_000 };
const SOURCE = { sourceKey: "torrent:e62576f738aed82a5b68997264e9f8f3590a5b6b" };

/** The kind of the last message the main thread posted, once it is an event. */
function lastSent(sent, kind) {
  const message = sent.at(-1);
  assert.equal(typeOf(message), `thread.${kind}`, `not an event of the contract: ${JSON.stringify(message)}`);
  return message;
}

/** The pool with one question asked, and what became of it. */
async function asked(ask = (pool) => pool.getTorrentTotals(), kind = "torrent-totals", options) {
  const { pool, worker, sent } = await fakePool(() => {}, options);
  const outcome = {};
  const settled = Promise.resolve(ask(pool)).then((value) => { outcome.value = value; }, (error) => { outcome.error = error; });
  return { pool, worker, sent, outcome, settled, question: lastSent(sent, kind) };
}

/** A torrent of the pool with one file. */
async function openedFile(options) {
  const { pool, worker, sent } = await fakePool(() => {}, options);
  const opening = pool.getTorrent("magnet", "magnet:?xt=urn:btih:e62576f738aed82a5b68997264e9f8f3590a5b6b");
  await turnsUntil(() => sent.length > 0, "the question");
  worker.emit("message", answerTo(lastSent(sent, "add-source"), "result", { result: ANSWERS["add-source"].data }));
  const { files: [file] } = await opening;
  return { pool, worker, sent, file };
}

/** A read of the file by its fragments: its id, the answers it can be given, and what it handed on. */
async function openedRead() {
  const { worker, sent, file } = await openedFile();
  const reader = file.createFragmentReader({ start: 0, end: 99 });
  const { id } = lastSent(sent, "read-range");
  const parts = reader[Symbol.asyncIterator]();
  const since = sent.length;
  const say = (kind, data) => { worker.emit("message", threadEvent(kind, data, { causationid: id })); };
  return { id, worker, reader, parts, say, sentSince: () => sent.slice(since).map((message) => ({ type: typeOf(message), causationid: message.causationid })) };
}

/** The same file read as a plain stream: `body` is all of it. */
async function openedStream() {
  const { worker, sent, file } = await openedFile();
  const stream = file.createReadStream({ start: 0, end: 63 });
  const { id } = lastSent(sent, "read-range");
  const since = sent.length;
  const body = (async () => Buffer.concat(await stream.toArray()))();
  body.catch(() => {});
  const say = (kind, data) => { worker.emit("message", threadEvent(kind, data, { causationid: id })); };
  return { id, stream, body, say, sentSince: () => sent.slice(since).map((message) => ({ type: typeOf(message), causationid: message.causationid })) };
}

const ENDED = (id) => [{ type: "thread.fragment-done", causationid: id }, { type: "thread.cancel-read", causationid: id }];

test("every question of the main thread is an event of the contract with an id of its own", { ...BOUND }, async () => {
  const { readObject } = await import("../../contract/inside.js");
  const { pool, worker, sent } = await fakePool(() => {});
  const ignored = (promise) => { Promise.resolve(promise).catch(() => {}); };
  const range = [0, 99];
  for (const ask of [
    () => pool.getTorrent("magnet", "magnet:?xt=urn:btih:e62576f738aed82a5b68997264e9f8f3590a5b6b"),
    () => pool.detachTrace(SOURCE.sourceKey, { page: "p", action: "a" }),
    () => pool.getFileStats(SOURCE, 2, { forecast: true }), () => pool.getFileStats(SOURCE), () => pool.getTorrentTotals(), () => pool.heldTorrents(),
    () => pool.setPriorityMap({ ...SOURCE, fileIndex: 2, durationSeconds: 60.5, zones: FROM_MAIN["priority-map"].data.zones, postedAt: 1.5 }),
    () => pool.setPriorityMap({ ...SOURCE, fileIndex: 2, zones: [], observeOnly: true, mapDemands: [], priorityWork: { job: "j", owner: "o" } }),
    () => pool.setDownloadRate(1e7, "because"), () => pool.setDownloadRate(Number.POSITIVE_INFINITY), () => pool.setSpeculativeHold(true),
    () => pool.readRangeOf(SOURCE, 2, ...range), () => pool.heldRangesOf(SOURCE, 2), () => pool.readHeldOf(SOURCE, 2, ...range), () => pool.readHeldRangesOf(SOURCE, 2, [range], 100),
    () => pool.allowSpillBytes(1e9), () => pool.allowMemoryBytes(1e9), () => pool.allowWholeFileBytes(1e9), () => pool.cpuProfile(5), () => pool.destroyAll()
  ]) {
    const before = sent.length;
    ignored(ask());
    await turnsUntil(() => sent.length > before, "the question");
  }
  worker.emit("exit", 0);
  const types = Object.keys(FROM_MAIN).map((kind) => `thread.${kind}`);
  for (const message of sent) {
    assert.ok(readObject(structuredClone(message), { source: MAIN_THREAD, types }).event, JSON.stringify([message, readObject(message, { source: MAIN_THREAD, types })]));
    assert.match(message.id, UUID);
  }
  assert.equal(new Set(sent.map(({ id }) => id)).size, sent.length, "a read and a command never share an id");
  assert.equal(sent.find((message) => typeOf(message) === "thread.download-rate" && message.data.because === "").data.bytesPerSecond, null, "no limit");
});

test("answers reach the questions they name, in whatever order they come", { ...BOUND }, async () => {
  const { pool, worker, sent } = await fakePool(() => {});
  const reads = [0, 100].map((start) => pool.readHeldOf(SOURCE, 0, start, start + 3));
  assert.deepEqual(sent.map(typeOf), ["thread.read-held", "thread.read-held"]);
  const bytes = [Uint8Array.of(1, 1, 1, 1), Uint8Array.of(2, 2, 2, 2)];
  for (const which of [1, 0]) worker.emit("message", answerTo(sent[which], "result", { result: { bytes: bytes[which] } }));
  const met = await Promise.all(reads);
  assert.deepEqual(met.map((read) => [...read]), [[1, 1, 1, 1], [2, 2, 2, 2]]);
  assert.ok(met.every((read, which) => read.buffer === bytes[which].buffer), "the bytes that came, not a copy");
});

test("an error of the torrent thread is the error of the question, with its code", { ...BOUND }, async () => {
  const { worker, outcome, settled, question } = await asked();
  worker.emit("message", answerTo(question, "error", { error: "Source retired.", code: "SOURCE_FORGOTTEN" }));
  await settled;
  assert.deepEqual([outcome.error?.message, outcome.error?.code], ["Source retired.", "SOURCE_FORGOTTEN"]);
});

test("an answer in another form than its question has is dropped with one line and ends the question with an error", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const bad = spoiledData(ANSWERS["torrent-totals"]).map(({ what, path, data }) => ({ what, path: path.replace("/data", "/data/result"), data: { result: data } }));
  bad.push({ what: "the answer to another question", path: "/data/result/bytes", data: { result: { ...ANSWERS["torrent-totals"].data, bytes: null } } },
    { what: "no answer", path: "/data/result", data: {} });
  for (const { what, path, data } of bad) {
    lines.length = 0;
    const { worker, outcome, settled, question } = await asked();
    worker.emit("message", answerTo(question, "result", data));
    await settled;
    assert.ok(outcome.error instanceof Error, what);
    assert.ok(outcome.error.message.includes(path), `${what}: ${outcome.error.message}`);
    assert.deepEqual(droppedLines(lines), [`[contract] dropped type=thread.result reason=schema path=${path} from=torrent-thread`], what);
  }
});

test("a message that names a question and is not of the contract ends it with an error, whatever is wrong with it", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const good = { result: ANSWERS["torrent-totals"].data };
  for (const [what, spoil, reason] of [
    ["a foreign sender", { source: MAIN_THREAD }, "source"],
    ["an unknown kind", { type: `${PREFIX}thread.chunk` }, "type"],
    ["a kind of the other direction", { type: `${PREFIX}thread.read-held` }, "type"],
    ["an attribute too many", { added: 1 }, "schema"],
    ["no id", { id: undefined }, "schema"]
  ]) {
    lines.length = 0;
    const { worker, sent, outcome, settled, question } = await asked();
    worker.emit("message", { ...answerTo(question, "result", good), ...spoil });
    await settled;
    assert.ok(outcome.error instanceof Error, what);
    assert.equal(sent.length, 1, `${what}: only a read has a piece to let go`);
    worker.emit("message", answerTo(question, "result", { result: 7 }));
    assert.equal(droppedLines(lines).length, 1, what);
    assert.ok(droppedLines(lines)[0].includes(` reason=${reason} `), `${what}: ${lines[0]}`);
  }
});

test("a wrong message that names no question leaves the questions waiting, and their answers still reach them", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { worker, outcome, settled, question } = await asked();
  const good = { result: ANSWERS["torrent-totals"].data };
  for (const message of [null, "result", { type: "result", id: 1, result: true }, threadEvent("result", good), threadEvent("error", { error: 7 }, { causationid: randomUUID() }), threadEvent("chunk", {}, { source: question.source })]) {
    worker.emit("message", message);
  }
  assert.equal(droppedLines(lines).length, 6, lines.join("\n"));
  worker.emit("message", threadEvent("result", good, { causationid: randomUUID() }));
  assert.equal(droppedLines(lines).length, 6, "a valid answer that nobody waits for is nothing");
  worker.emit("message", answerTo(question, "read-end", {}));
  await settle();
  assert.deepEqual(outcome, {});
  worker.emit("message", answerTo(question, "result", good));
  await settled;
  assert.deepEqual(outcome, { value: good.result });
  worker.emit("message", answerTo(question, "result", { result: 7 }));
  assert.equal(droppedLines(lines).length, 6, "a question that was answered is forgotten");
});

test("a question that cannot be sent ends with an error", { ...BOUND }, async () => {
  const { pool, worker } = await fakePool(() => {});
  worker.postMessage = () => { throw new DOMException("It could not be cloned.", "DataCloneError"); };
  await assert.rejects(pool.getTorrentTotals(), { name: "DataCloneError" });
});

for (const [how, end] of [["fails", (worker) => { worker.emit("error", new Error("out of memory")); }], ["ends", (worker) => { worker.emit("exit", 1); }]]) {
  test(`a torrent thread that ${how} ends every question and every read with an error, and nothing waits for it after`, { ...BOUND }, async (t) => {
    linesOf(t);
    let heard = 0;
    const { pool, worker, sent, file } = await openedFile({ onHoldingsChanged: () => { heard += 1; } });
    const question = pool.getTorrentTotals();
    const waiting = file.createFragmentReader({ start: 0, end: 99 })[Symbol.asyncIterator]().next();
    const reading = file.createFragmentReader({ start: 0, end: 99 })[Symbol.asyncIterator]();
    worker.emit("message", threadEvent("fragment", { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 0, length: 64 }, { causationid: lastSent(sent, "read-range").id }));
    const { value } = await reading.next();
    const body = file.createReadStream({ start: 0, end: 99 }).toArray();
    const ends = [question, waiting, reading.next(), body].map((wait) => assert.rejects(wait, /Torrent worker/));
    const before = sent.length;
    end(worker);
    await Promise.all(ends);
    value.release();
    worker.emit("message", threadEvent("holdings-changed", {}));
    assert.equal(file.createFragmentReader({ start: 0, end: 99 }), null);
    await assert.rejects(pool.getTorrentTotals(), /Torrent worker/);
    await assert.rejects(file.createReadStream({ start: 0, end: 99 }).toArray(), /Torrent worker/);
    assert.deepEqual([sent.length, heard], [before, 0], "nothing is said to it or heard of it");
  });
}

test("a read is handed the positions of its fragments in the shared memory, and confirms each when it has done with it", { ...BOUND }, async () => {
  const { id, parts, say, sentSince } = await openedRead();
  const buffer = new SharedArrayBuffer(64);
  say("fragment", { pieceIndex: 0, buffer, offset: 16, length: 32 });
  const { value } = await parts.next();
  new Uint8Array(buffer)[16] = 5;
  assert.deepEqual([value.bytes.length, value.bytes[0]], [32, 5], "the memory itself");
  assert.deepEqual(sentSince(), [], "it is still being read");
  value.release();
  assert.deepEqual(sentSince(), ENDED(id).slice(0, 1));
  say("read-end", {});
  assert.equal((await parts.next()).done, true);
  assert.equal(sentSince().length, 1, "a read that has ended is not cancelled");
});

test("a read that is given up is cancelled by its id", { ...BOUND }, async () => {
  const { id, reader, sentSince } = await openedRead();
  reader.cancel();
  reader.cancel();
  assert.deepEqual(sentSince(), ENDED(id).slice(1));
});

test("a fragment that comes after its read was given up is let go at once", { ...BOUND }, async () => {
  const { id, reader, say, sentSince } = await openedRead();
  reader.cancel();
  say("fragment", { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 0, length: 64 });
  say("read-end", {});
  assert.deepEqual(sentSince(), ENDED(id).toReversed());
});

test("a reader that leaves before the end cancels its read", { ...BOUND }, async () => {
  const { id, parts, say, sentSince } = await openedRead();
  say("fragment", { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 0, length: 64 });
  await parts.next();
  await parts.return();
  assert.deepEqual(sentSince(), ENDED(id).slice(1));
});

test("a fragment that is not of the same piece or of the next is one line", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { say } = await openedRead();
  for (const pieceIndex of [3, 3, 4, 6, 7]) say("fragment", { pieceIndex, buffer: new SharedArrayBuffer(64), offset: 0, length: 64 });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /jumped from piece 4 to 6 /);
});

test("a plain stream has the bytes of its fragments, lets each piece go at once and ends", { ...BOUND }, async () => {
  const { id, body, say, sentSince } = await openedStream();
  const buffer = new SharedArrayBuffer(64);
  new Uint8Array(buffer).fill(7);
  say("fragment", { pieceIndex: 0, buffer, offset: 0, length: 32 });
  assert.deepEqual(sentSince(), ENDED(id).slice(0, 1));
  new Uint8Array(buffer).fill(9);
  say("fragment", { pieceIndex: 1, buffer, offset: 32, length: 32 });
  say("read-end", {});
  assert.deepEqual(await body, Buffer.concat([Buffer.alloc(32, 7), Buffer.alloc(32, 9)]), "the first piece was used again after it was let go");
  assert.equal(sentSince().length, 2, "a stream that has ended is not cancelled");
});

test("a plain stream with a wrong fragment, a wrong end or an error ends with an error and not as a whole body", { ...BOUND }, async (t) => {
  linesOf(t);
  for (const [kind, data, isRefused] of [["fragment", { pieceIndex: 0 }, true], ["read-end", { bytes: 7 }, true], ["error", { error: "The swarm is gone." }, false]]) {
    const { id, body, say, sentSince } = await openedStream();
    say("fragment", { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 0, length: 32 });
    say(kind, data);
    await assert.rejects(body, Error, kind);
    assert.deepEqual(sentSince().slice(1), isRefused ? ENDED(id) : [], kind);
  }
});

test("a plain stream that is left cancels its read, and a late fragment is let go", { ...BOUND }, async () => {
  const { id, stream, say, sentSince } = await openedStream();
  stream.destroy();
  await turnsUntil(() => sentSince().length > 0, "the cancellation");
  say("fragment", { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 0, length: 32 });
  assert.deepEqual(sentSince(), ENDED(id).toReversed());
});

test("a read whose fragment is wrong, or is a place outside its memory, ends with an error and lets the piece go", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const good = { pieceIndex: 0, buffer: new SharedArrayBuffer(64), offset: 16, length: 32 };
  const wrong = [
    ...spoiledData({ ...FROM_TORRENT.fragment, data: good }).map(({ what, data }) => [what, data, 1]),
    ["a length of nothing", { ...good, length: 0 }, 1], ["a place before the memory", { ...good, offset: -1 }, 1],
    ["a place that ends past the memory", { ...good, offset: 33 }, 0], ["memory that is not shared", { ...good, buffer: new ArrayBuffer(64) }, 0], ["no memory", { ...good, buffer: {} }, 0]
  ];
  for (const [what, data, dropped] of wrong) {
    lines.length = 0;
    const { id, parts, say, sentSince } = await openedRead();
    say("fragment", data);
    await assert.rejects(parts.next(), Error, what);
    assert.deepEqual(sentSince(), ENDED(id), what);
    assert.equal(droppedLines(lines).length, dropped, `${what}: ${lines.join("\n")}`);
  }
  const { id, parts, say, sentSince } = await openedRead();
  say("fragment", { ...good, offset: 32 });
  assert.equal((await parts.next()).value.bytes.length, 32, "the last place in the memory is one");
  assert.deepEqual([id.length > 0, sentSince()], [true, []]);
});

test("a read whose end is wrong ends with an error and not as a whole body", { ...BOUND }, async (t) => {
  const lines = linesOf(t);
  const { parts, say } = await openedRead();
  say("read-end", { bytes: 7 });
  await assert.rejects(parts.next(), Error);
  assert.equal(droppedLines(lines).length, 1);
  const failed = await openedRead();
  failed.say("error", { error: "The swarm is gone.", code: "SOURCE_FORGOTTEN" });
  await assert.rejects(failed.parts.next(), { message: "The swarm is gone.", code: "SOURCE_FORGOTTEN" });
});

/** The pool with a list of what it was told, and the log. */
async function told(t) {
  const lines = linesOf(t);
  const heard = [];
  const hear = (name) => (value) => { heard.push([name, value]); };
  const { worker } = await fakePool(() => {}, { onPiecesArrived: hear("pieces"), onSourceForgotten: hear("forgotten"), onHoldingsChanged: () => { heard.push(["holdings"]); }, onWaitTrace: hear("trace") });
  return { worker, heard, lines };
}

test("what the torrent thread says of itself reaches those who listen", { ...BOUND }, async (t) => {
  const { worker, heard } = await told(t);
  const written = t.mock.method(console, "warn", () => {});
  for (const kind of ["pieces-changed", "source-forgotten", "holdings-changed", "wait-trace", "log"]) worker.emit("message", threadSample(kind));
  worker.emit("message", threadEvent("wait-trace", { record: { event: "stream" } }));
  const { sourceKey } = SOURCE;
  assert.deepEqual(heard.slice(0, 3), [["pieces", { sourceKey, fileIndexes: [2], reason: "verified", arrived: [{ fileIndex: 2, start: 0, end: 4095 }] }], ["forgotten", { sourceKey }], ["holdings"]]);
  const [process, record] = heard.slice(3).map(([name, value]) => { assert.equal(name, "trace"); return value; });
  assert.deepEqual([process.sourceKey, process.process, process.phase, process.at], [sourceKey, "W7", "begin", 12.5]);
  assert.deepEqual(record.record, { event: "stream" });
  assert.equal(written.mock.calls.filter(({ arguments: [line] }) => line.includes("torrent-worker: whole files: kept")).length, 1);
});

test("what the torrent thread says of itself in a wrong form is one line and reaches nobody", { ...BOUND }, async (t) => {
  const { worker, heard, lines } = await told(t);
  const kinds = ["pieces-changed", "source-forgotten", "holdings-changed", "wait-trace", "log"];
  for (const kind of kinds) worker.emit("message", { ...threadSample(kind), data: "7" });
  assert.deepEqual(heard, []);
  assert.deepEqual(lines, kinds.map((kind) => `[contract] dropped type=thread.${kind} reason=schema path=/data from=torrent-thread`));
});

test("a question crosses to the torrent thread and its bytes come back over one port", { ...BOUND }, async (t) => {
  const { pool, sent } = await joinedThreads(t, { run: ({ data }) => ({ bytes: new Uint8Array(data.end - data.start + 1).fill(7) }) });
  const bytes = await pool.readHeldOf(SOURCE, 2, 100, 163);
  assert.deepEqual([bytes.length, bytes[63]], [64, 7]);
  assert.deepEqual(sent.map(({ data }) => data), [{ ...SOURCE, fileIndex: 2, start: 100, end: 163 }]);
});

test("a question that the torrent thread refuses ends with an error and does not wait for ever", { ...BOUND }, async (t) => {
  linesOf(t);
  const { pool, warned } = await joinedThreads(t, { run: () => assert.fail("it is run") });
  await assert.rejects(pool.readHeldOf(SOURCE, 2, 1.5, 163), /\/data\/start/);
  assert.deepEqual(warned, ["[contract] dropped type=thread.read-held reason=schema path=/data/start from=main-thread"]);
});
