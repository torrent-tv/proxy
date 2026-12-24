/**
 * @file An answer is taken only by an open question, and only in that question's
 * form (torrent-tv/meta#574, AC 2.3, OpenSpec specification `message-contract`,
 * "A body the library cannot take does not end the process").
 *
 * What a hostile writer answers runs in processes of its own
 * (`helpers/contract-bad-answers.js`), because without the rule the library's
 * exception ends the process. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { contractReplica, link, quiet } from "./helpers/contract-stores.js";
import { readerOf } from "./helpers/contract-bad-bodies.js";
import { settle } from "./helpers/wait.js";

const PROGRAM = fileURLToPath(new URL("./helpers/contract-bad-answers.js", import.meta.url));
const REFUSE_TORRENT = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
/** A backstop only: the program ends by itself. */
const BOUND_MS = 20_000;
const TYPES = ["viewer.sync", "material.sync"];
const OTHER_FORM = "answer of another form";
const NO_QUESTION = "answer to no question";
/** `MAX_OPEN_QUESTIONS`: the questions without an answer that are known for one connection. */
const KNOWN_QUESTIONS = 1_000;

/** What became of each answer; fails when the process ended, and names the answer it ended on. */
function answered(task, answers) {
  const run = spawnSync(process.execPath, ["--require", REFUSE_TORRENT, PROGRAM, JSON.stringify({ ...task, answers })], { encoding: "utf8", timeout: BOUND_MS });
  const said = run.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(run.status, 0, `the process ended with ${run.signal ?? run.status} on ${JSON.stringify(answers[said.at(-1)?.index])}: ${run.stderr.slice(-1_500)}`);
  const results = said.filter(({ result }) => result).map(({ result }) => result);
  assert.equal(results.length, answers.length);
  return results;
}

/** Each answer was given to its question and ended the replica with this fact. */
function assertRefused(task, answers, factOf) {
  for (const [index, { writer, given, ...result }] of answered(task, answers).entries()) {
    const what = JSON.stringify(answers[index]);
    const fact = factOf(answers[index]);
    const { type, source, isFirst } = task;
    assert.ok(given > 0, `the reader asked question ${task.question}`);
    assert.deepEqual(result, {
      wasSynchronized: !isFirst,
      refused: [{ type, subject: writer, source, fact, reason: "library" }],
      hasReplica: false,
      refusedLines: [`[sync] refused type=${type} source=${source} fact=${fact.replaceAll(" ", "\\u0020")} reason=library`],
      closed: (isFirst ? [0] : [0, 0]).map((count) => (type === "material.sync" ? count : 1))
    }, what);
  }
}

const STAMP = "0000000000000001";
const NOTHING = [{}, ""];
const TABLES = [{ cues: [{ 1: [{ cue: ["x", STAMP] }, STAMP] }, STAMP] }, STAMP];
const VALUES = [{ paused: [true, STAMP] }, STAMP];
/** A valid body of each question's answer that has no other question's form, but that tables are values too. */
const FORMS = { 1: [1, 2], 4: [NOTHING, { cues: 1 }], 5: [NOTHING, { cues: { 1: 1 } }], 6: TABLES, 7: VALUES };
/** Tables spoiled in one place each. */
const NO_TABLES = [
  [], {}, [[], ""], [null, ""], [{}, 1], [{}, "", ""],
  [{ cues: {} }, ""], [{ cues: [[], ""] }, ""], [{ cues: [{}, 1] }, ""],
  [{ cues: [{ 1: {} }, ""] }, ""], [{ cues: [{ 1: [[], ""] }, ""] }, ""], [{ cues: [{ 1: [{}, 1] }, ""] }, ""],
  [{ cues: [{ 1: [{ cue: "x" }, ""] }, ""] }, ""], [{ cues: [{ 1: [{ cue: [] }, ""] }, ""] }, ""], [{ cues: [{ 1: [{ cue: ["x", 1] }, ""] }, ""] }, ""],
  [{ cues: [{ 1: [{ cue: ["x", "", ""] }, ""] }, ""] }, ""]
];
/** Bodies that nearly have the form of the question's answer. */
const NEARLY = {
  1: [[1], [1, 2, 3], ["1", 2], [1, "2"], [null, 1]],
  4: [[NOTHING], [NOTHING, {}, 1], [NOTHING, []], [NOTHING, null], [NOTHING, { cues: "1" }], ...NO_TABLES.map((tables) => [tables, {}])],
  5: [[NOTHING], [NOTHING, {}, 1], [NOTHING, []], [NOTHING, { cues: [] }], [NOTHING, { cues: { 1: "1" } }], ...NO_TABLES.map((tables) => [tables, {}])],
  6: NO_TABLES,
  7: [[], {}, [[], ""], [null, ""], [{}, 1], [{}, "", ""], [{ paused: true }, ""], [{ paused: [true, 1] }, ""], [{ paused: [true, "", ""] }, ""]]
};

const wrongAnswers = (question) => [
  ...Object.entries(FORMS).filter(([other]) => Number(other) !== question && !(question === 7 && other === "6")).map(([, body]) => body),
  "", { cues: 1 }, ...NEARLY[question]
].map((body) => ({ body }));

/** The questions a store of the type can be led to, in the first synchronization and after it: rows are asked for only of a table that is there. */
const ASKED = [
  ...TYPES.flatMap((type) => [[type, true, 1], [type, true, 4], [type, true, 7], [type, false, 4], [type, false, 7]]),
  ["material.sync", false, 5], ["material.sync", false, 6]
];
for (const [type, isFirst, question] of ASKED) {
  const when = isFirst ? "in the first synchronization" : "after it";
  test(`${type}: an answer to question ${question} ${when} that has not its form is refused, and the process goes on`, { timeout: 2 * BOUND_MS }, () => {
    assertRefused({ type, isFirst, question, source: `/viewers/${randomUUID()}` }, wrongAnswers(question), () => OTHER_FORM);
  });

  test(`${type}: an answer to question ${question} ${when} is refused with an id nobody sent, with none, and a second time`, { timeout: 2 * BOUND_MS }, () => {
    const answers = ["unknown", "null", "again"].map((id) => ({ id }));
    assertRefused({ type, isFirst, question, source: `/viewers/${randomUUID()}` }, answers, () => NO_QUESTION);
  });

  test(`${type}: of what is wrong with an answer to question ${question} ${when} the first is named: the mark, the nesting, no question, the form`, { timeout: 2 * BOUND_MS }, () => {
    const nested = [[[[[[[[[]]]]]]]]];
    const results = answered({ type, isFirst, question, source: "/viewers/v" }, ["\uFFFDx", nested, ""].map((body) => ({ body, id: "unknown" })));
    const [json, ...facts] = results.map(({ refused }) => refused.map(({ fact }) => fact).join());
    assert.throws(() => JSON.parse("x"), { message: json });
    assert.deepEqual(facts, ["nested too deep", NO_QUESTION]);
  });
}

for (const type of TYPES) {
  for (const body of [[{ v: [null, ""] }, ""], [{ file: ["\uFFFD{}", STAMP] }, ""]]) {
    test(`${type}: ${JSON.stringify(body)} as the tables that differ is refused; without the rule it ends the process`, { timeout: 2 * BOUND_MS }, () => {
      assertRefused({ type, isFirst: false, question: 4, source: `/viewers/${randomUUID()}` }, [{ body }], () => OTHER_FORM);
    });
  }
}

test("a stamp without its text, and an empty object in place of any object, have the form", { timeout: 2 * BOUND_MS }, () => {
  for (const [question, bodies] of [[4, [[[{}], {}], [NOTHING, {}]]], [5, [[[{}], {}], [NOTHING, { cues: {} }]]], [6, [[{}], NOTHING]], [7, [[{}], NOTHING]]]) {
    const results = answered({ type: "material.sync", isFirst: false, question, source: "/viewers/v" }, bodies.map((body) => ({ body })));
    for (const { given, refused, hasReplica } of results) {
      assert.ok(given > 0);
      assert.deepEqual(refused, []);
      assert.equal(hasReplica, true);
    }
  }
});

// Whose question it was.

/** A writer of the contract with a fact, and a way to change it. */
async function honestWriter(type) {
  const { createWriter } = await contractReplica();
  const writer = createWriter({ type, log: () => {} });
  let number = 0;
  const change = () => {
    number += 1;
    return type === "viewer.sync" ? writer.set("seek", { id: randomUUID(), positionSeconds: number })
      : writer.setRecord("cues", number, { cue: { start: number, end: number + 1, text: "line" } });
  };
  change();
  return { type, writer, change, id: writer.id, attach: writer.attach, receive: writer.receive, detach: writer.detach };
}

for (const type of TYPES) {
  test(`${type}: a late answer to the question of a closed reader is neither refused nor in the way of the next reader on that connection`, { timeout: BOUND_MS }, async (t) => {
    const honest = await honestWriter(type);
    const first = await readerOf(type, honest);
    let active = first.reader;
    const line = link(honest, {
      connected: (end) => active.connected(end),
      receive: (end, event) => active.receive(end, event),
      disconnected: (end) => active.disconnected(end)
    }, { holdQuestions: true });
    t.after(() => { line.end(); active.close(); });
    await quiet(line);
    first.reader.close();
    const next = await readerOf(type, honest);
    active = next.reader;
    active.connected(line.readerEnd);
    honest.change();
    await quiet(line);
    assert.equal(active.synchronized, false);
    line.release();
    await quiet(line);
    assert.equal(line.toWriter.filter(({ data }) => data[1] === 1).length, 2, "both readers had asked");
    assert.deepEqual([first.refused, next.refused, line.closedByReader], [[], [], 0]);
    assert.equal(active.synchronized, true);
    assert.deepEqual(active.replica.getContent(), honest.writer.store.getContent());
  });
}

test("a late answer to the question of a replaced replica is not refused when its store is read again on that connection", { timeout: BOUND_MS }, async (t) => {
  const [honest, other] = [await honestWriter("viewer.sync"), await honestWriter("viewer.sync")];
  const { reader, refused } = await readerOf("viewer.sync", honest);
  const line = link(honest, reader, { holdQuestions: true });
  await quiet(line);
  const newer = link(other, reader);
  t.after(() => { newer.end(); line.end(); reader.close(); });
  await quiet(line, newer);
  assert.equal(reader.subject, other.id, "the replica was replaced");
  newer.end();
  honest.change();
  await quiet(line);
  assert.equal(reader.subject, honest.id);
  line.release();
  await quiet(line);
  assert.equal(line.toWriter.filter(({ data }) => data[1] === 1).length, 2, "the store was asked twice");
  assert.deepEqual([refused, line.closedByReader], [[], 0]);
  assert.equal(reader.synchronized, true);
  assert.deepEqual(reader.replica.getContent(), honest.writer.store.getContent());
});

/** A connection by hand: what was asked on it, and an answer to it. */
function handConnection(type, subject) {
  const asked = [];
  const end = { send: ({ data }) => { asked.push(data); }, close() {} };
  const answer = (reader, id) => reader.receive(end, { specversion: "1.0", id: randomUUID(), source: "/proxies/p", type, subject, data: [id, 0, [0, 0]] });
  return { asked, end, answer };
}

test("an answer to a question sent on another connection is an answer to no question", { timeout: BOUND_MS }, async (t) => {
  const subject = randomUUID();
  const { reader, refused } = await readerOf("material.sync", { id: subject });
  const [one, two] = [handConnection("material.sync", subject), handConnection("material.sync", subject)];
  reader.connected(one.end);
  reader.connected(two.end);
  t.after(() => reader.close());
  await settle();
  two.answer(reader, one.asked[0][0]);
  assert.deepEqual(refused.map(({ fact }) => fact), [NO_QUESTION]);
});

test("of 1 001 questions without an answer on one connection the oldest is not known any more, and the next is", { timeout: BOUND_MS }, async (t) => {
  const subject = randomUUID();
  const { asked, end, answer } = handConnection("material.sync", subject);
  let last;
  t.after(() => last.reader.close());
  for (let count = 0; count <= KNOWN_QUESTIONS; count += 1) {
    last?.reader.close();
    last = await readerOf("material.sync", { id: subject });
    last.reader.connected(end);
    await settle();
  }
  assert.equal(asked.length, KNOWN_QUESTIONS + 1);
  answer(last.reader, asked[1][0]);
  assert.deepEqual(last.refused, []);
  answer(last.reader, asked[0][0]);
  assert.deepEqual(last.refused.map(({ fact }) => fact), [NO_QUESTION]);
});

test("what a reader sends that is no question does not push an open question out", { timeout: BOUND_MS }, async (t) => {
  const subject = randomUUID();
  const { asked: sent, end, answer } = handConnection("material.sync", subject);
  const { reader, refused } = await readerOf("material.sync", { id: subject });
  t.after(() => reader.close());
  reader.connected(end);
  await settle();
  for (let count = 0; count < KNOWN_QUESTIONS; count += 1) {
    reader.receive(end, { specversion: "1.0", id: randomUUID(), source: "/proxies/p", type: "material.sync", subject, data: [randomUUID(), 7, {}] });
  }
  assert.equal(sent.filter(([, message]) => message === 0).length, KNOWN_QUESTIONS, "the reader answered each question of the writer");
  answer(reader, sent[0][0]);
  assert.deepEqual(refused, []);
});
