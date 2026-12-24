/**
 * @file A body that TinyBase cannot take is refused and does not end the process
 * (torrent-tv/meta#574, AC 2.3, OpenSpec change `message-contract`, spec
 * `message-contract`).
 *
 * Each case runs in a process of its own (`helpers/contract-bad-bodies.js`),
 * because without the check of `contract/replica.js` the library's exception
 * ends the process it is thrown in. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { inLine } from "./helpers/contract-events.js";

const PROGRAM = fileURLToPath(new URL("./helpers/contract-bad-bodies.js", import.meta.url));
const REFUSE_TORRENT = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
/** A backstop only: the program ends by itself. */
const BOUND_MS = 20_000;

/** What the engine says of a text that is no JSON. */
function jsonErrorOf(text) {
  try {
    JSON.parse(text);
  } catch (error) {
    return error.message;
  }
  throw new Error(`${text} is JSON`);
}

const TOO_DEEP = "nested too deep";
/** The fact of 8 arrays: an answer is compared with its question, a change gets the library's own word, measured with tinybase 10.1.0. */
const EIGHT = { answer: "answer of another form", change: "tinybase:14" };
const CASES = [
  ["the mark and {", jsonErrorOf("{")],
  ["the mark and x", jsonErrorOf("x")],
  ["the mark alone", jsonErrorOf("")],
  ["20 000 arrays in place of a marked text", TOO_DEEP],
  ["20 000 arrays in place of the body", TOO_DEEP],
  ["9 arrays in place of the body", TOO_DEEP],
  ["8 arrays in place of the body", EIGHT]
];

for (const type of ["viewer.sync", "material.sync"]) {
  for (const [body, said] of CASES) {
    for (const isFirst of [true, false]) {
      const fact = typeof said === "string" ? said : said[isFirst ? "answer" : "change"];
      test(`${type}: ${body}, ${isFirst ? "in the first synchronization" : "in a change after it"}, is refused as library and the process goes on`, { timeout: 2 * BOUND_MS }, () => {
        const source = `/viewers/${randomUUID()}`;
        const run = spawnSync(process.execPath, ["--require", REFUSE_TORRENT, PROGRAM, JSON.stringify({ type, body, isFirst, source })],
          { encoding: "utf8", timeout: BOUND_MS });
        assert.equal(run.status, 0, `the process ended with ${run.signal ?? run.status}: ${run.stderr.slice(-2_000)}`);

        const { writer, ...result } = JSON.parse(run.stdout);
        assert.ok(result.spoiled > 0, "the bad body did cross");
        assert.equal(result.wasSynchronized, !isFirst);
        assert.equal(result.hasReplica, false);
        assert.deepEqual(result.refused, [{ type, subject: writer, source, fact, reason: "library" }]);
        assert.deepEqual(result.refusedLines, [`[sync] refused type=${type} source=${source} fact=${inLine(fact)} reason=library`]);
        assert.deepEqual(result.closed, type === "material.sync" ? [0, 0] : [1, 1]);
        assert.equal(result.goesOn, true, "a store after it is read in the same process");
      });
    }
  }
}
