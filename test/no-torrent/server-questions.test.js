/**
 * @file A server's questions in its store and the proxy's verdicts in the
 * proxy's store for that server (torrent-tv/meta#574, AC 5.1 and 5.5, OpenSpec
 * change `questions-in-stores`, spec `server-stores`).
 *
 * The proxy's stores against server processes in memory
 * (`helpers/server-process.js`). No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";

import { rawWriter } from "./helpers/contract-stores.js";
import { questionOf } from "./helpers/offers.js";
import { proxyStores, quiet, serverProcess, wire } from "./helpers/server-process.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";

/** A backstop only. */
const BOUND = 60_000;
const VERDICT = { copy: [1080], transcode: [720] };

/** The stores with a `verdictOn` that records what it was asked and answers by `answer`. */
async function asking(answer = () => VERDICT) {
  /** @type {object[]} */
  const asked = [];
  const { stores, lines } = await proxyStores({ verdictOn: (mediaInfo) => { asked.push(mediaInfo); return answer(mediaInfo); } });
  return { stores, lines, asked };
}

/** A server process connected to the stores. */
async function connected(t, stores) {
  const server = serverProcess(t);
  const line = wire(server, stores);
  await quiet(line);
  return { server, line };
}

const verdictsOf = (server) => server.fact("verdicts") ?? {};

test("each question is put to verdictOn once and its answer is written for that server, a question that stands not again", { timeout: BOUND }, async (t) => {
  const { stores, asked } = await asking();
  const { server, line } = await connected(t, stores);
  const [first, second] = [randomUUID(), randomUUID()];
  server.writer.set("questions", { [first]: questionOf() });
  await quiet(line);
  assert.deepEqual(verdictsOf(server), { [first]: VERDICT });
  server.writer.set("questions", { [first]: questionOf(), [second]: questionOf({ height: 720 }) });
  await quiet(line);
  assert.deepEqual(verdictsOf(server), { [first]: VERDICT, [second]: VERDICT });
  assert.deepEqual(asked, [questionOf(), questionOf({ height: 720 })]);
  server.writer.set("questions", { [second]: questionOf({ height: 720 }) });
  await quiet(line);
  assert.deepEqual(verdictsOf(server), { [second]: VERDICT });
});

test("a question the proxy cannot say anything about is answered null, one that fails too with one line, and the others are answered", { timeout: BOUND }, async (t) => {
  const { stores, lines, asked } = await asking(({ height }) => {
    if (height === 1) throw new Error("unmeasured\nyet");
    return height === 2 ? null : VERDICT;
  });
  const { server, line } = await connected(t, stores);
  const [fails, unknown, good] = [randomUUID(), randomUUID(), randomUUID()];
  server.writer.set("questions", { [fails]: questionOf({ height: 1 }), [unknown]: questionOf({ height: 2 }), [good]: questionOf() });
  await quiet(line);
  assert.deepEqual(verdictsOf(server), { [fails]: null, [unknown]: null, [good]: VERDICT });
  assert.deepEqual(lines.filter((entry) => entry.startsWith("[sync] question failed")),
    [`[sync] question failed id=${fails.slice(0, 8)} error=unmeasured\\u000ayet`]);

  // They stand while another comes: none is asked again.
  const count = asked.length;
  const later = randomUUID();
  server.writer.set("questions", { [fails]: questionOf({ height: 1 }), [unknown]: questionOf({ height: 2 }), [good]: questionOf(), [later]: questionOf() });
  await quiet(line);
  assert.deepEqual(verdictsOf(server), { [fails]: null, [unknown]: null, [good]: VERDICT, [later]: VERDICT });
  assert.equal(asked.length, count + 1);
});

test("each server process gets the verdicts of its own questions", { timeout: BOUND }, async (t) => {
  const { stores } = await asking();
  const first = await connected(t, stores);
  const second = await connected(t, stores);
  const [one, other] = [randomUUID(), randomUUID()];
  first.server.writer.set("questions", { [one]: questionOf() });
  second.server.writer.set("questions", { [other]: questionOf() });
  await quiet(first.line, second.line);
  assert.deepEqual(Object.keys(verdictsOf(first.server)), [one]);
  assert.deepEqual(Object.keys(verdictsOf(second.server)), [other]);
});

test("a verdict reaches the server over the connection that is left, when the one its question came on closed", { timeout: BOUND }, async (t) => {
  const { stores } = await asking();
  const { server, line } = await connected(t, stores);
  const renewed = wire(server, stores);
  await quiet(line, renewed);
  line.end();
  const id = randomUUID();
  server.writer.set("questions", { [id]: questionOf() });
  await quiet(renewed);
  assert.deepEqual(verdictsOf(server), { [id]: VERDICT });
});

test("a server that comes back finds the verdict of its question, computed once", { timeout: BOUND }, async (t) => {
  const { stores, asked } = await asking();
  const { server, line } = await connected(t, stores);
  const id = randomUUID();
  server.writer.set("questions", { [id]: questionOf() });
  await quiet(line);
  line.end();
  await quiet(line);
  const back = wire(server, stores);
  await quiet(back);
  assert.deepEqual(verdictsOf(server), { [id]: VERDICT });
  assert.equal(asked.length, 1);
});

test("a server's store that is replaced by one without questions leaves no verdict", { timeout: BOUND }, async (t) => {
  const { stores } = await asking();
  const { server, line } = await connected(t, stores);
  server.writer.set("questions", { [randomUUID()]: questionOf() });
  await quiet(line);
  line.end();
  const replaced = serverProcess(t, { source: server.source });
  const next = wire(replaced, stores);
  await quiet(next);
  assert.deepEqual(replaced.fact("verdicts"), {});
});

test("a server's store that is refused leaves no verdict, and its next one is answered", { timeout: BOUND }, async (t) => {
  const { stores } = await asking();
  const writer = await rawWriter({ type: "server.sync" });
  const server = serverProcess(t, { writer });
  writer.store.setValue("questions", { [randomUUID()]: questionOf() });
  const line = wire(server, stores);
  await quiet(line);
  assert.equal(Object.keys(verdictsOf(server)).length, 1);
  writer.store.setValue("leaving", "yes");
  await quiet(line);
  assert.equal(line.closedByProxy, 1);
  const next = serverProcess(t, { source: server.source });
  const again = wire(next, stores);
  await quiet(again);
  assert.deepEqual(next.fact("verdicts"), {});
  const id = randomUUID();
  next.writer.set("questions", { [id]: questionOf() });
  await quiet(again);
  assert.deepEqual(verdictsOf(next), { [id]: VERDICT });
});

/**
 * The merge content of the proxy's store as the server has it, with every number at one width: its hashes are
 * numbers of 1 to 10 digits that differ from write to write.
 */
const sizeOf = (server) => JSON.stringify(server.reader.replica.getMergeableContent(), (_, value) => (typeof value === "number" ? 0 : value)).length;

test("after 10000 questions, one after another, the merge content of the proxy's store is at most 1 byte longer than after one", { timeout: BOUND }, async (t) => {
  const { stores } = await asking();
  const { server, line } = await connected(t, stores);
  const askAndLeave = async () => {
    const id = randomUUID();
    server.writer.set("questions", { [id]: questionOf() });
    await quiet(line);
    assert.deepEqual(verdictsOf(server), { [id]: VERDICT });
    server.writer.set("questions", {});
    await quiet(line);
  };
  await askAndLeave();
  const afterOne = sizeOf(server);
  for (let index = 1; index < 10_000; index += 1) await askAndLeave();
  assert.deepEqual(verdictsOf(server), {});
  assert.ok(sizeOf(server) <= afterOne + 1, `${sizeOf(server)} bytes after 10000, ${afterOne} after one`);
});

// How `bin/cli.js` wires the answer, and what goes.

const CLI = path.join("bin", "cli.js");

test(`${CLI} answers a question of a server from what the proxy would offer`, () => {
  const wired = /verdictOn\b[\s\S]{0,200}?predictOfferedHeights\b/;
  assert.ok(wired.test(codeOf(sourceOf(CLI))), `nothing in ${CLI} matches ${wired}`);
});

test("no code asks or answers can-serve, or takes a message in an old form", () => {
  const files = ["bin", "services"].flatMap((directory) => jsFilesUnder(directory));
  const gone = /can-serve|onCanServeRequest|INBOUND_LEGACY/;
  const found = [...files, "server.js"].flatMap((file) => sourceOf(file).split("\n")
    .flatMap((text, index) => (gone.test(text) ? [`${file}:${index + 1}`] : [])));
  assert.deepEqual(found, []);
});
