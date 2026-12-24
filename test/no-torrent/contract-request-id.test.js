/**
 * @file The request id of a `*.sync` message is no longer than the library
 * makes it (torrent-tv/meta#574, AC 2.2 and 2.3, OpenSpec specification
 * `message-contract`, "A message is checked before anything uses it").
 *
 * The other side chooses the id, and the beginning of the ids that a reader
 * keeps with it. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createDropLog, read } from "../../contract/envelope.js";
import { AGAIN, readerOf } from "./helpers/contract-bad-bodies.js";
import { GOOD } from "./helpers/contract-bad-facts.js";
import { link, quiet, rawWriter } from "./helpers/contract-stores.js";
import { settle } from "./helpers/wait.js";

const BOUND_MS = 20_000;
const SYNC_TYPES = ["viewer.sync", "viewing.sync", "material.sync"];
const SOURCE = "/viewers/v";
/** The longest id by message: a transaction's in the hashes (2) and the change (3), a question's in the questions and the answer (0). */
const LONGEST = { 0: 17, 1: 17, 2: 12, 3: 12, 4: 17, 5: 17, 6: 17, 7: 17, 8: 17 };
/** An id that leaves room for the envelope in a message of 262 144 bytes. */
const HUGE = 261_000;

const textOf = (type, data, subject = randomUUID()) => JSON.stringify({
  specversion: "1.0", id: randomUUID(), source: SOURCE, type: `courses.webauth.${type}`, subject, data
});
const readSync = (type, data, subject) => read(textOf(type, data, subject), { source: SOURCE, types: SYNC_TYPES });
const idOf = (bytes) => "~".padEnd(bytes, "a");

for (const type of SYNC_TYPES) {
  test(`${type}: a request id of the longest length and none are taken in each message`, () => {
    for (const [message, longest] of Object.entries(LONGEST)) {
      for (const id of [idOf(longest), null]) {
        assert.deepEqual(readSync(type, [id, Number(message), ""]).event?.data, [id, Number(message), ""], `message ${message}`);
      }
    }
  });

  test(`${type}: a request id one byte longer, or of 261 000 bytes, is dropped in each message with a reason of its own`, () => {
    for (const [message, longest] of Object.entries(LONGEST)) {
      for (const bytes of [longest + 1, HUGE]) {
        const { event, ...dropped } = readSync(type, [idOf(bytes), Number(message), ""]);
        assert.deepEqual([dropped, event === undefined], [{ reason: "id", type, path: "/data/0" }, true], `message ${message}, ${bytes} bytes`);
      }
    }
  });
}

test("the length of a request id is that of its bytes, not of its characters", () => {
  assert.ok(readSync("viewer.sync", ["é".repeat(6), 2, [0, 0]]).event);
  assert.ok(readSync("viewer.sync", ["é".repeat(8), 1, ""]).event);
  assert.equal(readSync("viewer.sync", ["é".repeat(7), 2, [0, 0]]).reason, "id");
  assert.equal(readSync("viewer.sync", ["é".repeat(9), 1, ""]).reason, "id");
});

test("another reason for a message with a long request id comes first", () => {
  const long = idOf(HUGE);
  const reasonOf = (text, types = SYNC_TYPES) => read(text, { source: SOURCE, types }).reason;
  assert.equal(reasonOf(textOf("viewer.sync", [idOf(262_144), 2, [0, 0]])), "size");
  assert.equal(reasonOf(textOf("viewer.sync", [long, 2, [0, 0]]), ["material.sync"]), "type");
  assert.equal(reasonOf(textOf("viewer.sync", [long, 2, [0, 0]]).replace(SOURCE, "/viewers/w")), "source");
  assert.equal(reasonOf(textOf("viewer.sync", [long, "2", [0, 0]])), "schema");
});

test("the line of a message dropped for its request id holds nothing of the id", () => {
  const lines = [];
  const { event, ...dropped } = readSync("viewer.sync", [idOf(HUGE), 2, [0, 0]]);
  assert.ok(event === undefined, "the message is no event");
  createDropLog({ from: "viewer=v", warn: (line) => { lines.push(line); } }).dropped(dropped);
  assert.deepEqual(lines, ["[contract] dropped type=viewer.sync reason=id path=/data/0 from=viewer=v"]);
});

for (const type of ["viewer.sync", "material.sync"]) {
  test(`${type}: the library's own ids are read in both directions, and the longest are those of the bound`, { timeout: BOUND_MS }, async (t) => {
    const writer = await rawWriter({ type });
    GOOD[type](writer.store);
    const { reader } = await readerOf(type, writer);
    const line = link(writer, reader);
    t.after(() => { line.end(); reader.close(); });
    await quiet(line);
    AGAIN[type](writer.store);
    await quiet(line);
    // The reader is led to its questions once more, by the id that the library gave the writer's own hashes.
    const [own] = line.toReader.find(({ data }) => data[1] === 2).data;
    line.writerEnd.send({ type, subject: writer.id, data: [own, 2, [5, 5]] });
    await quiet(line);
    const sent = [...line.toReader, ...line.toWriter].map(({ data }) => data);
    for (const data of sent) assert.ok(readSync(type, data).event, JSON.stringify(data));
    const longest = {};
    for (const [id, message] of sent) longest[message] = Math.max(longest[message] ?? 0, Buffer.byteLength(id));
    for (const message of [0, 1, 2, 3, 4, 7]) assert.equal(longest[message], LONGEST[message], `message ${message}`);
  });
}

/** `MAX_OPEN_QUESTIONS`: of so many questions without an answer the reader keeps the ids for one connection. */
const KNOWN_QUESTIONS = 1_000;

/**
 * A hostile writer on one connection of a reader: each of `stores` stores sends `hashes` messages 2 with ids of `bytes`
 * bytes, all through `read`, and answers only the question that each replica begins with: before it, no message 2 is heard.
 */
async function hostile(t, { stores, hashes, bytes }) {
  const { reader, refused } = await readerOf("viewer.sync", { id: randomUUID() });
  const asked = [];
  let first = null;
  const end = {
    send({ data: [id, message] }) {
      if (message === 1) first = id;
      else if (message > 3) asked.push(id);
    },
    close() {}
  };
  t.after(() => reader.close());
  reader.connected(end);
  const reasons = [];
  for (let store = 0; store < stores; store += 1) {
    const subject = randomUUID();
    const send = (data) => {
      const { event, reason } = readSync("viewer.sync", data, subject);
      if (event) reader.receive(end, event);
      else reasons.push(reason);
    };
    first = null;
    send(["~".padEnd(bytes, "a"), 2, [0, 0]]);
    await settle();
    if (first) send([first, 0, [0, 0]]);
    await settle();
    for (let hash = 1; hash <= hashes; hash += 1) send([`~${store}.${hash}.`.padEnd(bytes, "a"), 2, [hash, 0]]);
    await settle();
  }
  const kept = asked.slice(-KNOWN_QUESTIONS);
  return { reader, refused, asked, reasons, keptBytes: kept.reduce((sum, id) => sum + Buffer.byteLength(id), 0) };
}

test("the ids of the questions that a reader keeps for one connection have at most 17 000 bytes", { timeout: BOUND_MS }, async (t) => {
  const { asked, refused, keptBytes } = await hostile(t, { stores: 21, hashes: 50, bytes: LONGEST[2] });
  assert.ok(asked.length > KNOWN_QUESTIONS, `asked ${asked.length} questions`);
  assert.deepEqual(refused, []);
  assert.equal(keptBytes, KNOWN_QUESTIONS * LONGEST[4]);
});

test("of messages with ids of 261 000 bytes a reader keeps nothing, asks nothing and starts no replica", { timeout: BOUND_MS }, async (t) => {
  const { reader, asked, reasons, keptBytes } = await hostile(t, { stores: 2, hashes: 10, bytes: HUGE });
  assert.equal(keptBytes, 0, "bytes of the ids kept");
  assert.equal(asked.length, 0);
  assert.deepEqual([reader.replica, reader.subject], [null, null]);
  assert.deepEqual(reasons, Array(2 * 11).fill("id"));
});
