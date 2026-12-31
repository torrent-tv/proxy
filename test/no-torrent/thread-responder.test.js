/**
 * @file What the torrent thread does with a message of the main thread: a
 * question that is an event of the contract is run and answered under its id,
 * anything else is dropped with one line, and whoever asked is told instead of
 * waiting for ever (torrent-tv/meta#574, AC 2.1 and 2.2; OpenSpec `thread-messages`).
 *
 * `worker.js` is not loaded: it starts the torrent client. What it hands its
 * messages to is, over a port that is a list or a `MessageChannel`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MessageChannel, receiveMessageOnPort } from "node:worker_threads";

import { stated } from "../../utils/own-words.js";
import { PREFIX, UUID, droppedLines, typeOf } from "./helpers/contract-events.js";
import { ANSWERS, FROM_MAIN, TORRENT_THREAD, spoiledData, spoiledEnvelopes, threadEvent, threadSample } from "./helpers/inside-events.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";

const QUESTIONS = Object.keys(FROM_MAIN).filter((kind) => kind !== "fragment-done");

/** The torrent thread's side over a port that only keeps what is posted. */
async function responderOf({ run = () => true, links, port } = {}) {
  const { createResponder } = await import("../../services/torrent/worker/responder.js");
  const posted = [];
  const transferred = [];
  const ran = [];
  const settled = [];
  const lines = [];
  const responder = createResponder({
    port: port ?? { postMessage: (message, transfer = []) => { posted.push(message); transferred.push(transfer); } },
    run: (event, opening) => { ran.push({ event, opening }); return run(event, opening); },
    links,
    facts: { receive() {}, flush() {} },
    fragmentDone: (id) => { settled.push(id); },
    warn: (line) => { lines.push(line); }
  });
  return { ...responder, posted, transferred, ran, settled, lines };
}

/** An answer of the torrent thread, checked to be an event of its own, without its id. */
function contentOf(message) {
  const { id, ...rest } = message;
  assert.match(id, UUID);
  assert.equal(rest.source, TORRENT_THREAD);
  assert.equal(rest.specversion, "1.0");
  return { type: typeOf(message), causationid: rest.causationid, data: rest.data };
}

test("a question of each kind is run and answered under its own id", async () => {
  for (const kind of QUESTIONS) {
    const side = await responderOf({ run: () => ANSWERS[kind].data });
    const question = threadSample(kind);
    await side.receive(question);
    assert.deepEqual(side.ran.map(({ event }) => ({ ...event })), [{ ...question, type: `thread.${kind}` }], kind);
    assert.deepEqual(side.posted.map(contentOf), [{ type: "thread.result", causationid: question.id, data: { result: ANSWERS[kind].data } }], kind);
    assert.deepEqual(side.lines, [], kind);
  }
});

test("a question that is no event of the contract changes nothing, is one line and is answered with an error", async () => {
  const bad = QUESTIONS.flatMap((kind) => [
    ...spoiledData(FROM_MAIN[kind]).map(({ what, path, data }) => ({ what: `${kind}: ${what}`, reason: "schema", path, type: `thread.${kind}`, event: { ...threadSample(kind), data } })),
    ...spoiledEnvelopes(kind).filter(({ path }) => path !== "/id").map((spoiled) => ({ ...spoiled, reason: "schema", type: `thread.${kind}` }))
  ]);
  const event = threadSample("read-held");
  bad.push(
    { what: "an unknown kind", reason: "type", path: "/type", type: `${PREFIX}thread.list-files`, event: { ...event, type: `${PREFIX}thread.list-files` } },
    { what: "a kind of the other direction", reason: "type", path: "/type", type: `${PREFIX}thread.result`, event: { ...threadSample("result"), source: event.source } },
    { what: "a foreign sender", reason: "source", path: "/source", type: "thread.read-held", event: { ...event, source: TORRENT_THREAD } },
    { what: "a page as the sender", reason: "source", path: "/source", type: "thread.read-held", event: { ...event, source: `/viewers/${randomUUID()}` } }
  );
  for (const { what, reason, path, type, event: message } of bad) {
    const side = await responderOf();
    await side.receive(message);
    assert.deepEqual(side.ran, [], what);
    assert.deepEqual(side.settled, [], what);
    assert.deepEqual(side.lines, [`[contract] dropped type=${type} reason=${reason} path=${path} from=main-thread`], what);
    assert.equal(side.posted.length, 1, what);
    const answer = contentOf(side.posted[0]);
    assert.deepEqual([answer.type, answer.causationid], ["thread.error", message.id], what);
    assert.ok(answer.data.error.includes(reason) && answer.data.error.includes(path), `${what}: ${answer.data.error}`);
  }
});

test("a message without an id that can be read is dropped with its line and has no answer", async () => {
  const side = await responderOf();
  const { data } = FROM_MAIN["read-held"];
  for (const message of [null, "read-held", { command: "read-held", id: 7, params: data }, threadEvent("read-held", data, { id: undefined }), threadEvent("read-held", data, { id: "7" }), threadEvent("read-held", data, { id: randomUUID().toUpperCase() })]) {
    await side.receive(message);
  }
  assert.equal(droppedLines(side.lines).length, 6, side.lines.join("\n"));
  assert.deepEqual([side.posted, side.ran], [[], []]);
});

test("the end of the use of a fragment is told to its read and has no answer, in a wrong form as well", async () => {
  const side = await responderOf();
  const done = threadSample("fragment-done");
  await side.receive(done);
  assert.deepEqual([side.settled, side.posted, side.ran, side.lines], [[done.causationid], [], [], []]);
  for (const over of [{ data: { id: 7 } }, { causationid: undefined }, { source: TORRENT_THREAD }]) await side.receive(threadEvent("fragment-done", {}, { causationid: randomUUID(), ...over }));
  assert.equal(droppedLines(side.lines).length, 3);
  assert.deepEqual([side.settled.length, side.posted], [1, []]);
});

test("a flood of wrong messages is twenty lines", async () => {
  const side = await responderOf();
  for (let sent = 0; sent < 100; sent += 1) await side.receive(threadEvent("held-ranges", {}));
  assert.equal(side.lines.length, 20);
  assert.equal(side.posted.length, 100, "and each of them is answered");
});

test("a question that fails is answered with the error, its code and the mark of the proxy's own words", async () => {
  for (const [error, data] of [
    [Object.assign(new Error("Source retired."), { code: "SOURCE_FORGOTTEN" }), { error: "Source retired.", code: "SOURCE_FORGOTTEN" }],
    [stated(new Error("The file is damaged.")), { error: "The file is damaged.", isStated: true }],
    [Object.assign(new Error("odd"), { code: 7 }), { error: "odd" }],
    ["a thrown text", { error: "a thrown text" }]
  ]) {
    for (const run of [() => { throw error; }, () => Promise.reject(error)]) {
      const side = await responderOf({ run });
      const question = threadSample("held-ranges");
      await side.receive(question);
      assert.deepEqual(side.posted.map(contentOf), [{ type: "thread.error", causationid: question.id, data }]);
    }
  }
});

test("an answer that cannot cross to the other thread is answered with an error", async (t) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  const side = await responderOf({ port: port1, run: () => ({ ranges: () => {} }) });
  const question = threadSample("held-ranges");
  await side.receive(question);
  const { message } = receiveMessageOnPort(port2);
  assert.deepEqual([typeOf(message), message.causationid], ["thread.error", question.id]);
});

test("questions are begun in the order they came and answered as each ends", async () => {
  const waits = new Map();
  const side = await responderOf({ run: ({ data }) => new Promise((resolve) => { waits.set(data.start, () => resolve({ bytes: null })); }) });
  const [first, second] = [0, 100].map((start) => threadEvent("read-held", { ...FROM_MAIN["read-held"].data, start, end: start + 99 }));
  const answered = [side.receive(first), side.receive(second)];
  assert.deepEqual(side.ran.map(({ event }) => event.id), [first.id, second.id]);
  waits.get(100)();
  await answered[1];
  waits.get(0)();
  await answered[0];
  assert.deepEqual(side.posted.map(({ causationid }) => causationid), [second.id, first.id]);
});

test("bytes that own their memory are handed over and not copied, and bytes in memory that others use are not", async (t) => {
  const forms = [["read-held", (bytes) => ({ bytes }), ({ bytes }) => bytes], ["read-held-ranges", (bytes) => ({ buffers: [bytes] }), ({ buffers }) => buffers[0]]];
  for (const [kind, form, bytesIn] of forms) {
    const { port1, port2 } = new MessageChannel();
    t.after(() => port1.close());
    const own = new Uint8Array(4096).fill(7);
    const pool = new Uint8Array(8192).fill(9);
    const shared = pool.subarray(16, 48);
    const answers = [own, shared];
    const side = await responderOf({ port: port1, run: () => form(answers.shift()) });
    await side.receive(threadSample(kind));
    await side.receive(threadSample(kind));
    const [first, second] = [receiveMessageOnPort(port2), receiveMessageOnPort(port2)].map(({ message }) => bytesIn(message.data.result));
    assert.deepEqual([first.length, first[4095]], [4096, 7], kind);
    assert.equal(own.byteLength, 0, `${kind}: the memory has gone with the message`);
    assert.deepEqual([second.length, second[0]], [32, 9], kind);
    assert.deepEqual([pool.byteLength, shared[31]], [8192, 9], `${kind}: the owner still has its memory`);
  }
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  const pool = new Uint8Array(8192).fill(9);
  const side = await responderOf({ port: port1, run: () => ({ buffers: [new Uint8Array(4096).fill(7), pool.subarray(16, 48)] }) });
  await side.receive(threadSample("read-held-ranges"));
  const { message: { data: { result: { buffers } } } } = receiveMessageOnPort(port2);
  assert.deepEqual([buffers.map((bytes) => bytes[0]), pool.byteLength], [[7, 9], 8192], "one range in memory of others keeps all of them here");
});

test("a fragment is a position in memory that both threads have", async (t) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  const side = await responderOf({ port: port1 });
  const buffer = new SharedArrayBuffer(64);
  const read = randomUUID();
  side.say("thread.fragment", { pieceIndex: 3, buffer, offset: 16, length: 32 }, { causationid: read });
  const { message } = receiveMessageOnPort(port2);
  assert.deepEqual([typeOf(message), message.causationid, message.data.offset, message.data.length], ["thread.fragment", read, 16, 32]);
  new Uint8Array(buffer)[16] = 5;
  assert.equal(new Uint8Array(message.data.buffer, message.data.offset, message.data.length)[0], 5, "written here after it was sent, read there");
});

test("what the torrent thread says of itself is an event without a cause, in the order it is said", async () => {
  const side = await responderOf();
  side.say("thread.source-forgotten", { sourceKey: "torrent:e6" });
  side.say("thread.holdings-changed");
  assert.deepEqual(side.posted.map(contentOf), [
    { type: "thread.source-forgotten", causationid: undefined, data: { sourceKey: "torrent:e6" } },
    { type: "thread.holdings-changed", causationid: undefined, data: {} }
  ]);
  assert.ok(side.posted.every((message) => !Object.hasOwn(message, "causationid")));
});

test("the nonce of an opening is taken from the question that adds a source and goes back with its answer or its error", async () => {
  const taken = [];
  const links = { ipc: (data) => { taken.push(data.openingLink); return { link: data.openingLink }; }, reply: (witness) => witness?.link ?? null };
  const question = threadSample("add-source");
  const { openingLink } = question.data;
  for (const [run, type] of [[() => ANSWERS["add-source"].data, "thread.result"], [() => { throw new Error("no metadata"); }, "thread.error"]]) {
    const side = await responderOf({ run, links });
    await side.receive(question);
    assert.deepEqual(side.ran.map(({ opening }) => opening), [{ link: openingLink }]);
    assert.deepEqual([contentOf(side.posted[0]).type, side.posted[0].data.openingLink], [type, openingLink]);
    await side.receive(threadSample("held-torrents"));
    assert.ok(!Object.hasOwn(side.posted.at(-1).data, "openingLink"), "another question has none");
  }
  assert.deepEqual(taken, [openingLink, openingLink]);
  // What is returned cannot cross to the other thread.
  const posted = [];
  const port = { postMessage: (message) => { structuredClone(message); posted.push(message); } };
  const side = await responderOf({ run: () => () => {}, links, port });
  await side.receive(question);
  await side.receive(threadSample("held-torrents"));
  assert.deepEqual(posted.map((message) => [typeOf(message), message.data.openingLink, Object.hasOwn(message.data, "openingLink")]), [["thread.error", openingLink, true], ["thread.error", undefined, false]]);
});

test("the torrent thread has one way to send and one to receive", () => {
  const code = codeOf(sourceOf(["services/torrent/worker", "worker.js"].join("/")));
  assert.doesNotMatch(code, /postMessage\s*\(/, "every message is said through the responder");
  assert.equal([...code.matchAll(/parentPort\s*\.\s*on\s*\(/g)].length, 1);
  assert.match(code, /createResponder\s*\(/);
});
