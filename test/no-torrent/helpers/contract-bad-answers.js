/**
 * @file A program that answers a reader's question with bodies of the check's
 * choice (torrent-tv/meta#574, AC 2.3, OpenSpec specification
 * `message-contract`, "A body the library cannot take does not end the process").
 *
 * The library throws on some of these answers where nobody can catch it, so a
 * check starts this file as a process of its own, `node contract-bad-answers.js
 * <task as JSON>`. It writes a line before each body and one after it: when the
 * process ends in between, the last line names the body. No socket, no torrent.
 */

import { randomUUID } from "node:crypto";
import { writeSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { readerOf } from "./contract-bad-bodies.js";
import { GOOD } from "./contract-bad-facts.js";
import { link, quiet, rawWriter } from "./contract-stores.js";

const ANSWER = 0;
const HASHES = 2;
/** What leads a reader to its next question: hashes that are not its own, a table and a row that differ. */
const LEADS = { 1: [5, 5], 4: [[{}, ""], { cues: 1 }], 5: [[{}, ""], { cues: { 1: 1 } }] };

/**
 * One reader whose question number `question` is answered with `body`.
 *
 * @param {{ type: string, isFirst: boolean, source: string, question: number }} task
 * @param {{ body?: any, id?: "unknown" | "null" | "again" }} answer - Without `body` it is the writer's own.
 */
async function answerWith({ type, isFirst, source, question }, { body, id }) {
  const writer = await rawWriter({ type });
  GOOD[type](writer.store);
  const { reader, lines, refused } = await readerOf(type, writer);
  let line;
  let isLeading = isFirst;
  let given = 0;
  const tamper = (data) => {
    if (!isLeading || data[1] !== ANSWER) return data;
    const asked = line.toWriter.find((message) => message.data[0] === data[0])?.data[1];
    if (asked !== question) return asked < question && LEADS[asked] ? [data[0], ANSWER, LEADS[asked]] : data;
    given += 1;
    if (given > 1) return data;
    const bad = [id === "unknown" ? randomUUID() : id === "null" ? null : data[0], ANSWER, body === undefined ? data[2] : body];
    // The same answer once more, in a later turn.
    if (id === "again") line.writerEnd.send({ type, subject: writer.id, data: bad });
    return bad;
  };
  const other = isFirst ? null : link(writer, reader, { source });
  line = link(writer, reader, { source, tamper });
  const open = other ? [other, line] : [line];
  await quiet(...open);
  const wasSynchronized = reader.synchronized;
  if (!isFirst) {
    isLeading = true;
    line.writerEnd.send({ type, subject: writer.id, data: [null, HASHES, question === 7 ? [0, 5] : [5, 0]] });
    await quiet(...open);
  }
  const result = {
    writer: writer.id, given, wasSynchronized, refused, hasReplica: reader.replica !== null,
    refusedLines: lines.filter((text) => text.startsWith("[sync] refused")),
    closed: open.map(({ closedByReader }) => closedByReader)
  };
  for (const one of open) one.end();
  reader.close();
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { answers, ...task } = JSON.parse(process.argv[2]);
  for (const [index, answer] of answers.entries()) {
    writeSync(1, `${JSON.stringify({ index })}\n`);
    writeSync(1, `${JSON.stringify({ index, result: await answerWith(task, answer) })}\n`);
  }
}
