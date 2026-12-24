/**
 * @file The bodies that TinyBase 10.1.0 cannot take, and a program that gives
 * one of them to a reader (torrent-tv/meta#574, AC 2.3, OpenSpec change
 * `message-contract`, "A body the library cannot take does not end the process").
 *
 * What the library throws on such a body can end the process, so a check starts
 * this file as a process of its own, `node contract-bad-bodies.js <case as JSON>`,
 * and reads what it says at its end. A process that ended before says nothing.
 * No socket, no torrent.
 */

import { fileURLToPath } from "node:url";

import { GOOD } from "./contract-bad-facts.js";
import { contractReplica, link, quiet, rawWriter } from "./contract-stores.js";

/** What the library puts before the JSON text of an object. */
const MARK = "\uFFFD";
/** The library's messages that carry facts: an answer in the first synchronization, a change after it. */
const ANSWER = 0;
const CHANGE = 3;

const nested = (arrays) => {
  let value = [];
  for (let count = 1; count < arrays; count += 1) value = [value];
  return value;
};

/** `value` with each marked text in it replaced. */
function withMarked(value, replacement) {
  if (typeof value === "string") return value.startsWith(MARK) ? replacement : value;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((inner) => withMarked(inner, replacement));
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withMarked(inner, replacement)]));
}

/** What becomes of a message's body, by the name of the case. */
export const BAD_BODIES = {
  "the mark and {": (body) => withMarked(body, `${MARK}{`),
  "the mark and x": (body) => withMarked(body, `${MARK}x`),
  "the mark alone": (body) => withMarked(body, MARK),
  "20 000 arrays in place of a marked text": (body) => withMarked(body, nested(20_000)),
  "20 000 arrays in place of the body": () => nested(20_000),
  "9 arrays in place of the body": () => nested(9),
  "8 arrays in place of the body": () => nested(8)
};

/** An object fact that each type can have, written a second time after the first synchronization. */
export const AGAIN = {
  "viewer.sync": (store) => store.setValue("file", { sourceKey: "torrent:abc", fileIndex: 1 }),
  "material.sync": (store) => store.setCell("cues", "2", "cue", { start: 2, end: 3, text: "next" })
};

/** A reader with what it reported. */
export async function readerOf(type, writer) {
  const { createReader } = await contractReplica();
  const seen = { lines: [], refused: [] };
  const reader = createReader({
    type,
    ...(type === "material.sync" ? { subject: writer.id } : {}),
    log: (line) => { seen.lines.push(line); },
    onRefused: (refusal) => { seen.refused.push(refusal); }
  });
  return { reader, ...seen };
}

/** One bad body, in the first synchronization or after it, and then a healthy store in the same process. */
async function run({ type, body, isFirst, source }) {
  const writer = await rawWriter({ type });
  GOOD[type](writer.store);
  const { reader, lines, refused } = await readerOf(type, writer);
  const message = isFirst ? ANSWER : CHANGE;
  let isSpoiling = isFirst;
  let spoiled = 0;
  const tamper = (data) => {
    if (!isSpoiling || data[1] !== message) return data;
    const bad = BAD_BODIES[body](data[2]);
    if (bad !== data[2]) spoiled += 1;
    return [data[0], data[1], bad];
  };
  const connections = [0, 1].map(() => link(writer, reader, { source, tamper }));
  await quiet(...connections);
  const wasSynchronized = reader.synchronized;
  if (!isFirst) {
    isSpoiling = true;
    AGAIN[type](writer.store);
    await quiet(...connections);
  }
  const result = {
    writer: writer.id, wasSynchronized, spoiled, refused, hasReplica: reader.replica !== null,
    refusedLines: lines.filter((line) => line.startsWith("[sync] refused")),
    closed: connections.map((line) => line.closedByReader)
  };
  for (const line of connections) line.end();
  reader.close();

  const healthy = await rawWriter({ type });
  GOOD[type](healthy.store);
  const next = await readerOf(type, healthy);
  const line = link(healthy, next.reader);
  await quiet(line);
  result.goesOn = next.reader.synchronized && next.refused.length === 0;
  line.end();
  next.reader.close();
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(JSON.stringify(await run(JSON.parse(process.argv[2]))));
}
