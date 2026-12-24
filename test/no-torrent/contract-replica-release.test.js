/**
 * @file A replaced store is released (torrent-tv/meta#574, AC 2.3): after 10 000
 * changes of `subject` the garbage collector takes every replica but the last.
 *
 * In a file, so in a process, of its own: the heap it measures is its own.
 * `npm test` passes no `--expose-gc`, so the collector is reached here. No
 * socket, no torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";
import v8 from "node:v8";
import vm from "node:vm";

import { contractReplica, link, quiet, rawWriter } from "./helpers/contract-stores.js";
import { settle } from "./helpers/wait.js";

const REPLACED = 10_000;
/** What one replaced store kept when it was not destroyed, measured (the design, "Rules of `replica.js`", 6). */
const LEAKED_BYTES = 59_196;
/** Backstops only: the check takes ten seconds, and two collections have been enough. CHOSEN. */
const BOUND = 120_000;
const COLLECTIONS = 100;

v8.setFlagsFromString("--expose-gc");
const collect = vm.runInNewContext("gc");

test("after 10 000 changes of subject every replaced store is released, also one replaced before it was synchronized", { timeout: BOUND }, async (t) => {
  const { createReader } = await contractReplica();
  let replaced = 0;
  let released = 0;
  const registry = new FinalizationRegistry(() => { released += 1; });
  const reader = createReader({ type: "viewer.sync", log: () => {}, onReplaced: () => { replaced += 1; } });
  /** One more store on a new connection; every second one is never answered, so it is replaced while it still asks. */
  const replace = async (index) => {
    const writer = await rawWriter({ type: "viewer.sync" });
    writer.store.setValue("paused", index % 2 === 0);
    const line = link(writer, reader, { holdQuestions: index % 2 === 1 });
    await quiet(line);
    assert.equal(reader.subject, writer.id);
    registry.register(reader.replica, index);
    return line;
  };

  let line = await replace(0);
  await settle(3);
  collect();
  const before = process.memoryUsage().heapUsed;
  for (let index = 1; index <= REPLACED; index += 1) {
    const next = await replace(index);
    line.end();
    line = next;
  }
  t.after(() => { line.end(); reader.close(); });
  assert.equal(replaced, REPLACED);

  // The registry's calls come in turns of their own after a collection.
  for (let round = 0; round < COLLECTIONS && released < REPLACED; round += 1) {
    collect();
    await settle(5);
  }
  assert.equal(released, REPLACED, "the last store is in use");
  assert.ok(reader.replica);
  const kept = (process.memoryUsage().heapUsed - before) / REPLACED;
  assert.ok(kept < LEAKED_BYTES / 2, `${Math.round(kept)} bytes are kept for each replaced store`);
});
