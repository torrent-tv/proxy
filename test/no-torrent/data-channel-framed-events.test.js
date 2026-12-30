/**
 * @file How the events of a file's stores (`material.sync`) leave on a data channel: whole or in frames, one after another,
 * each when the channel's queue is empty, and what does not wait for them (torrent-tv/meta#574, AC 4.1, OpenSpec change
 * `framed-store-events`).
 *
 * The handler is the real one, and so are the stores where a check has them (`contract/replica.js`). The channels are fakes
 * whose queue the check empties. No peer connection, no torrent.
 *
 * The handler's periodic timer is held in every check: it sends `link.probe` on the channel every 500 ms, which is no
 * message of a store, so how much was sent would depend on how long the check had run.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { read } from "../../contract/envelope.js";
import { createReader, createWriter } from "../../contract/replica.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { eventOf, typeOf } from "./helpers/contract-events.js";
import { QueueingChannel } from "./helpers/queueing-channel.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";
import { settle, turnsUntil } from "./helpers/wait.js";

/** A backstop only: a check that never gets its event fails here instead of holding the run. */
const BOUND = 20_000;
const MAX_MESSAGE_BYTES = 262_144;
const FRAME_BYTES = 65_536;
/** One message of 3 000 cues of 60 characters, as measured. */
const LONG = 531_313;
const LONG_FRAMES = Math.ceil(LONG / FRAME_BYTES);

/**
 * A handler with its log, and channels whose stores' connection is there, as after the first event of a page's store.
 * `clock`: what of the clock the check holds.
 */
function framedScene(t, { clock = ["setInterval"], ...options } = {}) {
  t.mock.timers.enable({ apis: clock });
  const lines = [], connections = [], closed = [];
  const say = (line) => { lines.push(String(line)); };
  const handler = createDataChannelHandler({
    proxyPort: 9, proxyId: "p1", logger: { info: say, warn: say, error: say },
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onStoreEvent: (connection) => { connections.push(connection); },
    onStoreClosed: (connection) => { closed.push(connection); },
    ...options
  });
  function open({ viewer = `/viewers/${randomUUID()}`, peer = randomUUID(), label = "proxy-control", holdsTexts = true } = {}) {
    const channel = new QueueingChannel(label, { holdsTexts });
    handler.handleChannel(peer, channel);
    t.after(() => channel.close());
    channel.message(JSON.stringify(eventOf("viewer.sync", viewer, ["question", 1, ""], { subject: randomUUID() })));
    channel.sent.length = 0;
    channel.queued = 0;
    return { channel, viewer, connection: connections.at(-1) };
  }
  return { open, closed, framed: () => lines.filter((line) => line.startsWith("[sync] framed")),
    leftOut: () => lines.filter((line) => line.startsWith("[sync] left out")) };
}

/** What a store gives its connection, so that the text of the event has this many bytes. The change is no real one. */
function materialOf(bytes, letter = "é") {
  const subject = randomUUID();
  const textOf = (body) => JSON.stringify(eventOf("material.sync", "/proxies/p1", [null, 3, body], { subject }));
  const room = bytes - Buffer.byteLength(textOf(""));
  const width = Buffer.byteLength(letter);
  return { type: "material.sync", subject, data: [null, 3, letter.repeat(Math.floor(room / width)) + "a".repeat(room % width)] };
}

const isEventFrame = (message) => typeof message !== "string" && (message[0] & 2) === 2;
const idOf = (frame) => frame.toString("ascii", 2, 2 + frame[1]);
const bytesIn = (frame) => frame.subarray(2 + frame[1]);
/** The messages of the files' stores in the order they were sent: the store of each, a frame's once its event is whole. */
function storesSent(channel) {
  const parts = new Map();
  const found = [];
  for (const message of channel.sent) {
    if (typeof message === "string") {
      const event = JSON.parse(message);
      if (typeOf(event) === "material.sync") found.push(event.subject);
    } else if (isEventFrame(message)) {
      const id = idOf(message);
      parts.set(id, [...(parts.get(id) ?? []), bytesIn(message)]);
      if ((message[0] & 1) === 1) found.push(JSON.parse(Buffer.concat(parts.get(id)).toString("utf8")).subject);
    }
  }
  return found;
}
/** The channel's queue is emptied until that brings nothing more. */
async function drained(channel) {
  let before;
  do {
    before = channel.sent.length;
    channel.drain();
    await settle(3);
  } while (channel.sent.length > before);
}

test("an event of 262144 bytes is one text, and one of a byte more is frames whose bytes, joined, are its text (AC 4.1)", { timeout: BOUND }, async (t) => {
  const scene = framedScene(t);
  const { channel, connection } = scene.open();
  const fits = materialOf(MAX_MESSAGE_BYTES);
  connection.send(fits);
  await drained(channel);
  assert.deepEqual(channel.frames, []);
  assert.equal(channel.sent.length, 1);
  assert.equal(Buffer.byteLength(channel.sent[0]), MAX_MESSAGE_BYTES);
  assert.deepEqual([typeOf(channel.messages.at(-1)), channel.messages.at(-1).source, channel.messages.at(-1).subject, channel.messages.at(-1).data],
    ["material.sync", "/proxies/p1", fits.subject, fits.data]);
  assert.deepEqual(scene.framed(), [], "a text has no line");

  channel.sent.length = 0;
  const over = materialOf(MAX_MESSAGE_BYTES + 1);
  connection.send(over);
  await drained(channel);
  assert.equal(channel.sent.every(isEventFrame), true);
  const text = Buffer.concat(channel.sent.map(bytesIn)).toString("utf8");
  assert.equal(Buffer.byteLength(text), MAX_MESSAGE_BYTES + 1);
  assert.ok(text.length < MAX_MESSAGE_BYTES, "it is long in bytes, not in characters");
  const { event } = read(text, { source: "/proxies/p1", types: ["material.sync"], framed: true });
  assert.deepEqual([event.subject, event.data], [over.subject, over.data]);
  assert.ok(channel.sent.every((frame) => idOf(frame) === event.id), "each frame has the event's own id");
});

test("a long event goes in as few frames of at most 65536 bytes as hold it, each marked an event's and the last one last (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  for (const bytes of [LONG, 5 * FRAME_BYTES, 5 * FRAME_BYTES + 1]) {
    channel.sent.length = 0;
    connection.send(materialOf(bytes));
    await drained(channel);
    const frames = Math.ceil(bytes / FRAME_BYTES);
    assert.deepEqual(channel.sent.map((frame) => frame[0]), [...Array(frames - 1).fill(2), 3], `${bytes} bytes`);
    assert.ok(channel.sent.every((frame) => bytesIn(frame).length <= FRAME_BYTES));
  }
});

test("3000 cues of 60 characters arrive whole at a reader (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  const log = () => {};
  const writer = createWriter({ type: "material.sync", log });
  writer.together(() => {
    for (let key = 1; key <= 3_000; key += 1) writer.setRecord("cues", key, { cue: { start: key, end: key + 1, text: String(key).padEnd(60, "x") } });
  });
  const reader = createReader({ type: "material.sync", subject: writer.id, log });
  // The page: what it asks goes straight to the writer, as no page's event of this type is read yet.
  const page = { close() {}, send: ({ subject, data }) => { setImmediate(() => writer.receive(connection, JSON.parse(JSON.stringify({ subject, data })))); } };
  t.after(() => { reader.disconnected(page); reader.close(); writer.detach(connection); });
  let largest = 0;
  const parts = [], refusals = [];
  const take = (text, framed) => {
    largest = Math.max(largest, Buffer.byteLength(text));
    const { event, reason } = read(text, { source: "/proxies/p1", types: ["material.sync"], framed });
    if (reason) refusals.push(`${reason} of ${Buffer.byteLength(text)} bytes`);
    else reader.receive(page, event);
  };
  const [sendMessage, sendFrame] = [channel.sendMessage.bind(channel), channel.sendMessageBinary.bind(channel)];
  channel.sendMessage = (text) => { sendMessage(text); setImmediate(() => { take(text, false); channel.drain(); }); };
  channel.sendMessageBinary = (frame) => {
    sendFrame(frame);
    setImmediate(() => {
      parts.push(bytesIn(frame));
      if ((frame[0] & 1) === 1) take(Buffer.concat(parts.splice(0)).toString("utf8"), true);
      channel.drain();
    });
  };
  writer.attach(connection);
  reader.connected(page);
  await turnsUntil(() => reader.synchronized || refusals.length > 0, "the reader to have the store");
  assert.deepEqual(refusals, []);
  assert.ok(largest > MAX_MESSAGE_BYTES, `${largest} bytes: the store crossed in one event`);
  assert.equal(reader.replica.getRowCount("cues"), 3_000);
  assert.deepEqual(reader.replica.getTables(), writer.store.getTables());
});

test("a message of a file's store, whole or a frame, is sent when the channel's queue is empty, one for each emptying (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  channel.queued = 1;
  const events = [materialOf(1_000), materialOf(LONG), materialOf(1_000), materialOf(1_000)];
  for (const event of events) connection.send(event);
  for (let sent = 0; sent <= LONG_FRAMES + 3; sent += 1) {
    await settle(3);
    assert.equal(channel.sent.length, sent, `after ${sent} emptyings`);
    channel.drain();
  }
  await settle(3);
  assert.equal(channel.sent.length, LONG_FRAMES + 3);
  assert.deepEqual(storesSent(channel), events.map(({ subject }) => subject), "in the order they were made");
});

test("of two long events every frame of the first is sent before the first of the second (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open, framed } = framedScene(t);
  const { channel, connection } = open();
  connection.send(materialOf(LONG));
  connection.send(materialOf(LONG));
  await drained(channel);
  const ids = channel.sent.map(idOf);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(ids, [...Array(LONG_FRAMES).fill(ids[0]), ...Array(LONG_FRAMES).fill(ids.at(-1))]);
  assert.deepEqual(framed().map((line) => line.replace(/ ms=\d+/, " ms=N")),
    [1, 0].map((queued) => `[sync] framed type=material.sync bytes=${LONG} frames=${LONG_FRAMES} ms=N queued=${queued}`));
});

for (const [what, isTheAnswer, speaks] of [
  ["an answer to a seek", (event) => typeOf(event) === "viewing.sync",
    ({ connection }) => connection.send({ type: "viewing.sync", subject: randomUUID(), data: [null, 3, { seekAnswer: { id: SEEK_A, adopted: true } }] })],
  ["a question to the page's store", (event) => typeOf(event) === "viewer.sync",
    ({ connection }) => connection.send({ type: "viewer.sync", subject: randomUUID(), data: ["q", 1, ""] })],
  ["the echo of a ping", (event) => typeOf(event) === "link.echo", ({ channel, viewer }) => channel.message(JSON.stringify(eventOf("link.ping", viewer)))]
]) {
  test(`${what} is sent at once while the frames of an event wait for the queue (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { open } = framedScene(t);
    const one = open();
    const { channel, connection } = one;
    connection.send(materialOf(LONG));
    await settle(3);
    assert.equal(channel.sent.filter(isEventFrame).length, 1, "the first frame is in the queue");
    speaks(one);
    assert.equal(channel.sent.length, 2);
    assert.ok(isTheAnswer(JSON.parse(channel.sent[1])));
    await drained(channel);
    assert.equal(channel.sent.filter(isEventFrame).length, LONG_FRAMES);
  });
}

test("thirty stores just under the bound of a message: an answer to a seek written among them is sent before the rest (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  const stores = Array.from({ length: 30 }, () => materialOf(MAX_MESSAGE_BYTES - 1, "a"));
  for (const store of stores.slice(0, 15)) connection.send(store);
  await settle(3);
  connection.send({ type: "viewing.sync", subject: randomUUID(), data: [null, 3, { seekAnswer: { id: SEEK_A, adopted: true } }] });
  for (const store of stores.slice(15)) connection.send(store);
  await drained(channel);
  assert.deepEqual(channel.messages.slice(-31).map(typeOf).indexOf("viewing.sync"), 1, "one store was in the queue before it");
  assert.deepEqual(storesSent(channel), stores.map(({ subject }) => subject));
});

test("the channel closes between two frames: nothing more is sent, what waited is given up, and one line says so (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open, closed, framed } = framedScene(t);
  const { channel, connection } = open();
  for (const bytes of [LONG, LONG, 1_000]) connection.send(materialOf(bytes));
  await settle(3);
  assert.equal(channel.sent.length, 1);
  channel.close();
  await settle(3);
  assert.equal(framed().length, 1);
  assert.match(framed()[0], /^\[sync\] framed type=material\.sync bytes=\d+ frames=\d+ ms=\d+ queued=\d+ ended=closed$/);
  connection.send(materialOf(1_000));
  await drained(channel);
  assert.equal(channel.sent.length, 1);
  assert.equal(framed().length, 1);
  assert.deepEqual(closed, [connection]);
});

test("a connection the transport no longer knows ends its frames, though its channel never said it closed (AC 4.1)", { timeout: BOUND }, async (t) => {
  let isAlive = true;
  const { open, framed } = framedScene(t, {
    clock: ["setInterval", "setTimeout", "Date"],
    getTransportSnapshot: () => (isAlive ? { bytesSent: 0, bytesReceived: 0 } : null)
  });
  const { channel, connection } = open();
  connection.send(materialOf(LONG));
  await settle(3);
  assert.equal(channel.sent.filter(isEventFrame).length, 1);
  isAlive = false;
  for (let second = 0; second < 30; second += 1) t.mock.timers.tick(1_000);
  await drained(channel);
  assert.equal(channel.sent.filter(isEventFrame).length, 1);
  assert.equal(framed().length, 1);
  assert.match(framed()[0], / ended=closed$/);
});

test("a frame the channel cannot send ends the event and what waits behind it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  connection.send(materialOf(LONG));
  connection.send(materialOf(1_000));
  await settle(3);
  assert.equal(channel.sent.length, 1);
  let tries = 0;
  channel.sendMessageBinary = () => { tries += 1; throw new Error("the channel is closing"); };
  await drained(channel);
  await drained(channel);
  assert.equal(tries, 1);
  assert.equal(channel.sent.length, 1);
});

test("a frame the channel refuses is not among the frames the line says were sent, also when it is the last (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open, framed } = framedScene(t);
  const { channel, connection } = open();
  const sendFrame = channel.sendMessageBinary.bind(channel);
  channel.sendMessageBinary = (frame) => {
    if (channel.sent.length === LONG_FRAMES - 1) throw new Error("the channel is closing");
    sendFrame(frame);
  };
  connection.send(materialOf(LONG));
  await drained(channel);
  assert.equal(channel.sent.length, LONG_FRAMES - 1);
  assert.equal(framed().length, 1);
  assert.match(framed()[0], new RegExp(` frames=${LONG_FRAMES - 1} ms=\\d+ queued=\\d+ ended=closed$`));
});

for (const [what, second] of [["another channel of the same viewer", (first) => ({ viewer: first.viewer })], ["another viewer", () => ({})]]) {
  test(`a channel whose queue does not empty does not hold ${what} (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { open } = framedScene(t);
    const slow = open();
    const other = open(second(slow));
    const event = materialOf(LONG);
    for (const { connection } of [slow, other]) connection.send(event);
    await drained(other.channel);
    assert.deepEqual(storesSent(other.channel), [event.subject]);
    assert.equal(slow.channel.sent.length, 1);
    slow.channel.close();
    other.connection.send(event);
    await drained(other.channel);
    assert.equal(storesSent(other.channel).length, 2, "the end of one is not the end of the other");
  });
}

test("a store that is left with an event begun: that one is sent to its last frame, those that wait are not, and another store's follow (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  const [left, stays] = [randomUUID(), randomUUID()];
  const of = (subject, bytes) => ({ ...materialOf(bytes), subject });
  for (const event of [of(left, LONG), of(left, 1_000), of(stays, 1_000), of(left, LONG)]) connection.send(event);
  await settle(3);
  assert.equal(channel.sent.length, 1, "one frame is sent");
  connection.forget(left);
  connection.send(of(stays, LONG));
  await drained(channel);
  assert.deepEqual(storesSent(channel), [left, stays, stays]);
  assert.equal(channel.sent.length, 2 * LONG_FRAMES + 1);
});

for (const [what, bytes] of [["whole", 1_000], ["long", LONG]]) {
  test(`a store that is left before anything of its ${what} event is sent has nothing of it sent, and is heard again when it is taken again (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { open } = framedScene(t);
    const { channel, connection } = open();
    channel.queued = 1;
    const [left, stays] = [materialOf(bytes), materialOf(1_000)];
    for (const event of [left, stays]) connection.send(event);
    await settle(3);
    assert.deepEqual(channel.sent, [], "both wait for the queue");
    connection.forget(left.subject);
    connection.forget(randomUUID());
    await drained(channel);
    assert.deepEqual(storesSent(channel), [stays.subject]);
    connection.send(left);
    await drained(channel);
    assert.deepEqual(storesSent(channel), [stays.subject, left.subject]);
  });
}

test("a store that is left while its events are all that waits: each of them is dropped, and what is made after is sent (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { open } = framedScene(t);
  const { channel, connection } = open();
  channel.queued = 1;
  const [left, later] = [materialOf(1_000), materialOf(1_000)];
  for (const event of [left, { ...materialOf(1_000), subject: left.subject }]) connection.send(event);
  await settle(3);
  connection.forget(left.subject);
  await drained(channel);
  assert.deepEqual(storesSent(channel), []);
  connection.send(later);
  await drained(channel);
  assert.deepEqual(storesSent(channel), [later.subject]);
});

// A page that repeats its questions (review of 2026-12-30): of one store two questions wait for one connection, as many as an
// honest page has open at once; none takes the place of another, and each answer is made when its turn comes.

const TOO_MANY = "[sync] left out type=material.sync fact=question reason=bound";

const cueAt = (n) => ({ cue: { start: n, end: n + 1, text: String(n).padEnd(1_000, "x") } });
/** A store of lines of 1 000 characters: 3 000 of them are 3 MB. */
function storeOf(t, connection, count = 3) {
  const writer = createWriter({ type: "material.sync", log: () => {} });
  writer.together(() => { for (let n = 1; n <= count; n += 1) writer.setRecord("cues", n, cueAt(n)); });
  writer.attach(connection);
  t.after(() => writer.detach(connection));
  return writer;
}
/** The library's questions: for hashes, for the values, and for the tables and the records, of which this page has none. */
const HASHES = [1, ""], VALUES = [7, {}], TABLES = [4, {}], RECORDS = [5, { cues: {} }];
const asks = (writer, connection, id, [question, body] = TABLES) => writer.receive(connection, { subject: writer.id, data: [id, question, body] });

/** What was sent of the files' stores, whole events only, each with the store, the question it answers and its text's size. */
function eventsSent(channel) {
  const parts = new Map();
  const found = [];
  const take = (text) => {
    const event = JSON.parse(text);
    const [id, kind, body] = event.data;
    found.push({ event, subject: event.subject, answers: kind === 0 ? id : null, body, bytes: Buffer.byteLength(text) });
  };
  for (const message of channel.sent) {
    if (typeof message === "string") {
      if (typeOf(JSON.parse(message)) === "material.sync") take(message);
      continue;
    }
    if (!isEventFrame(message)) continue;
    const id = idOf(message);
    parts.set(id, [...(parts.get(id) ?? []), bytesIn(message)]);
    if ((message[0] & 1) === 1) take(Buffer.concat(parts.get(id)).toString("utf8"));
  }
  return found;
}
const answersSent = (channel) => eventsSent(channel).filter(({ answers }) => answers !== null);
/** The numbers of the lines in an answer to a question for the tables. */
const linesIn = ({ body: [[tables]] }) => Object.keys(tables.cues[0]).map(Number);

/** A channel with a store whose first message, its hashes, is sent. */
async function askedScene(t, count) {
  const { open, leftOut } = framedScene(t);
  const one = open();
  const writer = storeOf(t, one.connection, count);
  await settle(3);
  await drained(one.channel);
  one.channel.sent.length = 0;
  return { ...one, open, leftOut, writer };
}

test("of fifty questions for a store of 3 MB while the channel's queue is not empty the first two are answered, each from the store as it is when its turn comes, and each other one is dropped with a line (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t, 3_000);
  channel.queued = 1;
  for (let n = 1; n <= 50; n += 1) asks(writer, connection, `q${n}`);
  writer.setRecord("cues", 3_001, cueAt(3_001));
  await settle(3);
  assert.deepEqual(channel.sent, []);
  assert.deepEqual(leftOut(), Array(48).fill(TOO_MANY));
  channel.drain();
  await settle(3);
  assert.equal(channel.sent.length, 1, "the first answer has begun");
  writer.setRecord("cues", 3_002, cueAt(3_002));
  await drained(channel);
  const answers = answersSent(channel);
  assert.deepEqual(answers.map(({ answers: id }) => id), ["q1", "q2"]);
  assert.ok(answers.every(({ bytes }) => bytes > 3_000_000));
  assert.deepEqual(answers.map((answer) => [3_001, 3_002].filter((n) => linesIn(answer).includes(n))), [[3_001], [3_001, 3_002]],
    "the lines found while each waited");
  assert.equal(eventsSent(channel).length, 4, "and the two changes themselves, as before");
});

test("of fifty questions of every kind while the channel's queue is not empty the first two are answered: the bound is of all kinds together (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t);
  // The question for the hashes is the first of a replica, and comes once.
  for (const [round, kinds] of [[HASHES, TABLES, RECORDS, VALUES], [RECORDS, TABLES, VALUES], [TABLES, VALUES, RECORDS], [VALUES, RECORDS, TABLES]].entries()) {
    channel.sent.length = 0;
    channel.queued = 1;
    const others = kinds.filter((kind) => kind !== HASHES);
    for (let n = 0; n < 50; n += 1) asks(writer, connection, `q${n}`, kinds[n] ?? others[n % 3]);
    await settle(3);
    await drained(channel);
    assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["q0", "q1"]);
    assert.equal(leftOut().length, 48 * (round + 1));
  }
});

test("of fifty questions that come while an answer is being sent the first two are answered after it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t, 3_000);
  asks(writer, connection, "begun");
  await settle(3);
  assert.equal(channel.sent.length, 1, "its first frame");
  for (let n = 1; n <= 50; n += 1) asks(writer, connection, `q${n}`);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["begun", "q1", "q2"]);
});

test("the questions of two stores are answered in the order they came, two of each store, and one that is answered makes room for the next (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t);
  const other = storeOf(t, connection);
  await settle(3);
  await drained(channel);
  channel.sent.length = 0;
  channel.queued = 1;
  for (const [store, id] of [[writer, "first"], [other, "second"], [writer, "third"], [other, "fourth"]]) asks(store, connection, id);
  assert.deepEqual(leftOut(), []);
  asks(writer, connection, "one more");
  assert.deepEqual(leftOut(), [TOO_MANY]);
  await settle(3);
  channel.drain();
  await settle(3);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["first"]);
  asks(writer, connection, "fifth");
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ subject, answers }) => [subject, answers]),
    [[writer.id, "first"], [other.id, "second"], [writer.id, "third"], [other.id, "fourth"], [writer.id, "fifth"]]);
  assert.deepEqual(leftOut(), [TOO_MANY]);
});

test("one store answers each of two connections, though one of them takes nothing (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, open } = await askedScene(t);
  const other = open();
  writer.attach(other.connection);
  t.after(() => writer.detach(other.connection));
  await settle(3);
  await drained(other.channel);
  channel.queued = 1;
  asks(writer, connection, "one");
  asks(writer, other.connection, "other");
  await settle(3);
  await drained(other.channel);
  assert.deepEqual([channel, other.channel].map((each) => answersSent(each).map(({ answers }) => answers)), [[], ["other"]]);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["one"]);
});

test("questions that come one after another's answer are each answered (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t);
  for (const [id, question] of [["hashes", HASHES], ["tables", TABLES], ["values", VALUES], ["again", TABLES]]) {
    asks(writer, connection, id, question);
    await settle(3);
    await drained(channel);
  }
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["hashes", "tables", "values", "again"]);
});

test("a question whose store is left before its turn is not answered, and one after the store is taken again is (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t);
  channel.queued = 1;
  asks(writer, connection, "left");
  await settle(3);
  writer.detach(connection);
  connection.forget(writer.id);
  await drained(channel);
  assert.deepEqual(eventsSent(channel), []);
  writer.attach(connection);
  asks(writer, connection, "back");
  await settle(3);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["back"]);
});

test("a store that is left keeps no place for the questions that waited: after it is taken again two are answered (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t);
  channel.queued = 1;
  for (const id of ["left", "left too"]) asks(writer, connection, id);
  await settle(3);
  writer.detach(connection);
  connection.forget(writer.id);
  writer.attach(connection);
  for (const id of ["back", "back too"]) asks(writer, connection, id);
  await settle(3);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["back", "back too"]);
  assert.deepEqual(leftOut(), []);
});

test("what a page sends that asks nothing, an answer, its hashes or a change, takes no place among its questions (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t);
  channel.queued = 1;
  for (const said of [[0, [0, 0]], [2, [0, 0]], [3, [[{}], [{}], 1]]]) asks(writer, connection, "said", said);
  for (const id of ["one", "two"]) asks(writer, connection, id);
  await settle(3);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["one", "two"]);
  assert.deepEqual(leftOut(), []);
});

test("a question of the page to the proxy's own store is answered at once while questions to a file's store wait (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t);
  const own = createWriter({ type: "viewing.sync", log: () => {} });
  own.attach(connection);
  t.after(() => own.detach(connection));
  await settle(3);
  channel.sent.length = 0;
  channel.queued = 1;
  asks(writer, connection, "waits");
  asks(own, connection, "own", VALUES);
  assert.deepEqual(channel.sent.map((text) => JSON.parse(text)).map((event) => [typeOf(event), event.data[0]]), [["viewing.sync", "own"]]);
});

test("a question that cannot be answered ends with a line that says why, and the next one is answered (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, leftOut } = await askedScene(t);
  connection.inTurn(writer.id, () => { throw new Error("no such table"); }, 2);
  asks(writer, connection, "next");
  await settle(3);
  await drained(channel);
  assert.deepEqual(answersSent(channel).map(({ answers }) => answers), ["next"]);
  assert.deepEqual(leftOut(), ["[sync] left out type=material.sync fact=question reason=no such table"]);
});

test("a question that comes after the channel could not send is not answered (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t);
  channel.sendMessage = () => { throw new Error("the channel is closing"); };
  asks(writer, connection, "cannot be sent");
  await settle(3);
  let turns = 0;
  connection.inTurn(writer.id, () => { turns += 1; }, 2);
  await settle(3);
  assert.equal(turns, 0);
});

test("a question that waits when the channel closes is not answered on it (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer } = await askedScene(t);
  channel.queued = 1;
  asks(writer, connection, "late");
  await settle(3);
  channel.close();
  await drained(channel);
  assert.deepEqual(channel.sent, []);
});

for (const [what, isWaiting] of [["is sent", false], ["still waits", true]]) {
  test(`a page that asks once, when the store's first message ${what}, has the store as it is, whatever changes between each of its questions and the answer (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { open } = framedScene(t);
    const { channel, connection } = open();
    if (isWaiting) channel.queued = 1;
    const writer = storeOf(t, connection, 1_000);
    await settle(3);
    if (!isWaiting) await drained(channel);
    channel.sent.length = 0;
    const reader = createReader({ type: "material.sync", subject: writer.id, log: () => {} });
    const asked = [];
    // Each question waits for the queue, and the store changes before its turn: a line more, one taken back, another end.
    const page = { close() {}, send: ({ subject, data }) => {
      asked.push(data[1]);
      const n = asked.length;
      writer.receive(connection, JSON.parse(JSON.stringify({ subject, data })));
      writer.together(() => {
        writer.setRecord("cues", 1_000 + n, cueAt(1_000 + n));
        writer.setRecord("cues", n, { cue: { withdrawn: true } });
        writer.setRecord("cues", 500, { cue: { ...cueAt(500).cue, end: 1_000 + n } });
        writer.set("track", { clusters: n, cut: false });
      });
    } };
    t.after(() => { reader.disconnected(page); reader.close(); });
    reader.connected(page);
    let taken = 0, isMore = true;
    while (isMore) {
      channel.drain();
      await settle(5);
      const events = eventsSent(channel).slice(taken);
      for (const { event } of events) reader.receive(page, event);
      taken += events.length;
      await settle(5);
      isMore = channel.queued > 0;
    }
    assert.ok(asked.includes(4), "it asked for the lines");
    assert.equal(reader.synchronized, true);
    assert.deepEqual([reader.replica.getTables(), reader.replica.getValues()], [writer.store.getTables(), writer.store.getValues()]);
  });
}

// The bound, by the contract's own reader: a page that asks as the library does is refused no question, whatever changes when.

/**
 * A page at the other end of a channel that takes one message at a time. `change` is called with the moment, `"asked"` when a
 * question waits for its turn and `"answered"` when an answer has reached the page, and with the store.
 */
function pageAt({ channel, connection }, writers, change = () => {}) {
  /** The questions without an answer of the readers that the page has now, by store. */
  const open = new Map();
  const placeOf = (subject) => writers.findIndex(({ id }) => id === subject);
  let readers = [], most = 0, taken = 0;
  const end = { close() {}, send: ({ subject, data }) => {
    const writer = writers[placeOf(subject)], [id, kind] = data;
    writer.receive(connection, JSON.parse(JSON.stringify({ subject, data })));
    if (kind !== 1 && kind < 4) return;
    open.get(subject).add(id);
    most = Math.max(most, open.get(subject).size);
    change("asked", writer);
  } };
  const page = {
    /** Reads the stores with these readers. */
    reads(given) {
      readers = given;
      for (const { id } of writers) open.set(id, new Set());
      for (const reader of readers) reader.connected(end);
    },
    leaves() { for (const reader of readers) reader.disconnected(end); },
    /** The channel has taken what was sent, and the page has it. */
    async step() {
      await settle(5);
      channel.drain();
      await settle(5);
      const events = eventsSent(channel).slice(taken);
      taken += events.length;
      for (const { event, subject, answers } of events) {
        if (answers !== null) open.get(subject).delete(answers);
        readers[placeOf(subject)].receive(end, event);
        if (answers !== null) change("answered", writers[placeOf(subject)]);
      }
      await settle(5);
    },
    /** Until nothing is on its way, or the page has got this many messages. */
    async toTheEnd(messages = Infinity) {
      do await page.step(); while (channel.queued > 0 && taken < messages);
    },
    /** Until `isReached`, which must come before nothing is on its way. */
    async stepsUntil(isReached) {
      do {
        await page.step();
        assert.ok(isReached() || channel.queued > 0, "nothing more is on its way");
      } while (!isReached());
    },
    /** How many questions of each store have no answer. */
    get open() { return writers.map(({ id }) => open.get(id).size); },
    /** The most questions of one store that had no answer at once. */
    get most() { return most; }
  };
  return page;
}

/** Stores of lines whose first message still waits in the channel's queue. */
async function readScene(t, tracks) {
  const { open, leftOut } = framedScene(t);
  const link = open();
  link.channel.queued = 1;
  const writers = Array.from({ length: tracks }, () => storeOf(t, link.connection, 300));
  await settle(3);
  /** A reader of each store. */
  const newReaders = () => {
    const readers = writers.map(({ id }) => createReader({ type: "material.sync", subject: id, log: () => {} }));
    t.after(() => { for (const reader of readers) reader.close(); });
    return readers;
  };
  let changes = 0;
  /** A line more, one taken back, another end of a line, and what the track says. */
  const alter = (writer) => {
    changes += 1;
    writer.together(() => {
      writer.setRecord("cues", 1_000 + changes, cueAt(1_000 + changes));
      writer.setRecord("cues", changes, { cue: { withdrawn: true } });
      writer.setRecord("cues", 299, { cue: { ...cueAt(299).cue, end: 1_000 + changes } });
      writer.set("track", { clusters: changes, cut: false });
    });
  };
  return { open, link, writers, newReaders, alter, assertRead(readers) {
    assert.deepEqual(leftOut().filter((line) => line === TOO_MANY), [], "no question is refused");
    assert.deepEqual(readers.map(({ synchronized }) => synchronized), readers.map(() => true));
    for (const [at, { store }] of writers.entries()) {
      assert.deepEqual([readers[at].replica.getTables(), readers[at].replica.getValues()], [store.getTables(), store.getValues()]);
    }
  } };
}

for (const tracks of [1, 4]) {
  const which = tracks === 1 ? "one track" : `${tracks} tracks`;
  // `isAt`: whether a store changes at a moment, `times` being how often that moment has come for it.
  for (const [when, isBefore, isAt] of [
    ["before the page's first question", true, () => false],
    ["between the first question and its answer", false, (moment, times) => moment === "asked" && times === 1],
    ["between two answers", false, (moment, times) => moment === "answered" && times === 1],
    ["before, between each question and its answer, and after each answer", true, () => true]
  ]) {
    test(`a page that reads ${which} has every line and no question of it is refused, when the store changes ${when} (AC 4.1)`, { timeout: BOUND }, async (t) => {
      const { link, writers, newReaders, alter, assertRead } = await readScene(t, tracks);
      const readers = newReaders();
      if (isBefore) writers.forEach(alter);
      const times = new Map();
      const page = pageAt(link, writers, (moment, writer) => {
        const key = `${moment} ${writer.id}`;
        times.set(key, (times.get(key) ?? 0) + 1);
        if (isAt(moment, times.get(key))) alter(writer);
      });
      t.after(page.leaves);
      page.reads(readers);
      await page.toTheEnd();
      assertRead(readers);
      assert.equal(page.most, 2, "its loading and the store's first message each ask: the bound is no larger than it must be");
    });
  }

  for (const [what, messages, count] of [["differs in a line", Infinity, 1], ["differs in every line", Infinity, 300], ["it had not read to the end", tracks + 1, 1]]) {
    test(`a page that is back to ${which}, of a store that ${what}, has every line and no question of it is refused (AC 4.1)`, { timeout: BOUND }, async (t) => {
      const { open, link, writers, newReaders, alter, assertRead } = await readScene(t, tracks);
      const readers = newReaders();
      const before = pageAt(link, writers);
      before.reads(readers);
      await before.toTheEnd(messages);
      if (messages === Infinity) assertRead(readers);
      else assert.ok(readers.some(({ synchronized }) => !synchronized));
      before.leaves();
      link.channel.close();
      for (const writer of writers) {
        writer.detach(link.connection);
        writer.together(() => { for (let n = 1; n <= count; n += 1) writer.setRecord("cues", n, { cue: { ...cueAt(n).cue, end: n + 2 } }); });
      }
      const next = open();
      next.channel.queued = 1;
      for (const writer of writers) {
        writer.attach(next.connection);
        t.after(() => writer.detach(next.connection));
      }
      await settle(3);
      writers.forEach(alter);
      const page = pageAt(next, writers, (_moment, writer) => { alter(writer); });
      t.after(page.leaves);
      page.reads(readers);
      await page.toTheEnd();
      assertRead(readers);
    });
  }

  // A page that closes its reader of a store and opens another on the same connection, of which the proxy hears nothing. The
  // question for the hashes is the first of a reader and comes once, so it says that those of the store that wait are of a
  // reader that is gone.
  // `waiting`: the questions of the first store that wait then; null for one whose answer has begun.
  for (const [what, until, waiting] of [
    ["with no question open", (page) => page.toTheEnd(), 0],
    ["with one question waiting", (page) => page.stepsUntil(() => page.open[0] === 1), 1],
    ["with one question waiting and the store's first message too", () => settle(5), 1],
    ["with two questions waiting", (page) => page.step(), 2],
    ["while an answer is being sent", (page, { channel }) => page.stepsUntil(() => channel.frames.length > 0), null]
  ]) {
    for (const times of [1, 2]) {
      const title = `a page that opens its readers of ${which} again ${times === 1 ? "once" : "twice in a row"} on the same connection, ${what}, has every line (AC 4.1)`;
      test(title, { timeout: BOUND }, async (t) => {
        const { link, writers, newReaders, alter, assertRead } = await readScene(t, tracks);
        const page = pageAt(link, writers);
        t.after(page.leaves);
        page.reads(newReaders());
        await until(page, link);
        if (waiting === null) assert.equal(link.channel.frames.at(-1)[0] & 1, 0, "its last frame is not sent");
        else assert.equal(page.open[0], waiting);
        let readers;
        for (let time = 0; time < times; time += 1) {
          page.leaves();
          readers = newReaders();
          page.reads(readers);
          await settle(5);
          writers.forEach(alter);
        }
        await page.toTheEnd();
        assertRead(readers);
      });
    }
  }
}

test("a question for the hashes ends the questions of its store that wait on its connection, and nothing else that waits (AC 4.1)", { timeout: BOUND }, async (t) => {
  const { channel, connection, writer, open, leftOut } = await askedScene(t);
  const other = storeOf(t, connection);
  const elsewhere = open();
  writer.attach(elsewhere.connection);
  t.after(() => writer.detach(elsewhere.connection));
  await settle(3);
  for (const each of [channel, elsewhere.channel]) {
    await drained(each);
    each.sent.length = 0;
    each.queued = 1;
  }
  asks(writer, elsewhere.connection, "elsewhere");
  asks(writer, connection, "gone");
  asks(other, connection, "of another store");
  writer.setRecord("cues", 4, cueAt(4));
  asks(writer, connection, "gone too");
  await settle(3);
  asks(writer, connection, "anew", HASHES);
  asks(writer, connection, "next");
  await settle(3);
  for (const each of [channel, elsewhere.channel]) await drained(each);
  assert.deepEqual(eventsSent(channel).map(({ subject, answers }) => [subject, answers]),
    [[other.id, "of another store"], [writer.id, null], [writer.id, "anew"], [writer.id, "next"]], "the change is sent too");
  assert.deepEqual(answersSent(elsewhere.channel).map(({ answers }) => answers), ["elsewhere"]);
  assert.deepEqual(leftOut().filter((line) => line === TOO_MANY), []);
});

for (const [what, kinds] of [["the hashes", [HASHES]], ["the hashes and the tables in turn", [HASHES, TABLES]], ["the hashes, then the tables twice", [HASHES, TABLES, TABLES]]]) {
  test(`fifty questions for ${what} keep no more waiting than the bound, those of the last question for the hashes (AC 4.1)`, { timeout: BOUND }, async (t) => {
    const { channel, connection, writer } = await askedScene(t);
    channel.queued = 1;
    const last = Math.floor(49 / kinds.length) * kinds.length;
    for (let n = 0; n < 50; n += 1) asks(writer, connection, `q${n}`, kinds[n % kinds.length]);
    await settle(3);
    await drained(channel);
    assert.deepEqual(answersSent(channel).map(({ answers }) => answers), [`q${last}`, `q${last + 1}`].slice(0, 50 - last));
  });
}
