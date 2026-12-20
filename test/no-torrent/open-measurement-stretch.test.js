/**
 * @file A non-zero open sizes a stretch past one segment (torrent-tv/meta#481).
 *
 * An original input is sized as `rate x open`. The open was always measured as
 * 0 (`open-measurement.test.js`), so every stretch was one segment. The sizing
 * rule itself is unchanged by that fix; these checks guard it: with an open
 * above 0 the admission chooses more than one segment where the file is on
 * disk, and with an open of 0 it chooses one.
 *
 * Nothing here reaches a torrent: resolution, held ranges and reads are fakes,
 * and the copy's duration is a clock the reads advance.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { RunCosts } from "../../services/encode/run-costs.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { recordingLogger } from "./helpers/logger.js";

// The census log's copy rate (bytes per millisecond) and the first two segments
// of its film; a third segment too large to fit with them in the target.
const COPY_BYTES_PER_MS = 21480.52333583584;
const SEGMENTS = [12_989_284, 8_913_596, 20_000_000];
const HEADER_BYTES = 10;
const STARTS = SEGMENTS.map((_, index) => SEGMENTS.slice(0, index).reduce((sum, size) => sum + size, 0));
const BODY = SEGMENTS.reduce((sum, size) => sum + size, 0);
const HEADER = [BODY, BODY + HEADER_BYTES - 1];
const resolve = async (_output, from, to) => ({ kind: "result", sources: [{ sourceKey: "film", fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, from, fileLength: BODY + HEADER_BYTES,
    ranges: [[STARTS[from], STARTS[to] + SEGMENTS[to] - 1], HEADER],
    selections: [{ track: { type: "video" }, index: 0 }] } }] });

const output = { outputKey: "picture" };
const turns = async () => { for (let turn = 0; turn < 8; turn++) await setImmediate(); };

/** EncodeInputs over that file, copying at the census rate; `lines` is what it logs. */
function inputsOver() {
  const clock = { at: 0 };
  const costs = new RunCosts();
  const lines = [];
  const inputs = new EncodeInputs({ matroskaIdOf,
    openOf: (asked) => costs.openOf(asked.outputKey),
    resolve,
    heldRanges: async () => [[0, BODY - 1], HEADER],
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => {
      clock.at += (end - start + 1) / COPY_BYTES_PER_MS;
      return Buffer.alloc(end - start + 1);
    }),
    reviseBudget: async () => inputs.allow(200_000_000),
    capacity: () => null, urgent: () => true, now: () => clock.at,
    changed: () => {}, failed: (_output, error) => { throw error; },
    logger: recordingLogger((line) => lines.push(line))
  });
  return { inputs, costs, lines };
}

/** Take the input from #from, waiting for its preparation; the copy rate is learned from the first. */
async function admitted(inputs, from, to) {
  assert.equal(inputs.take(output, from, to), null, "preparation is never synchronous");
  await turns();
  const input = inputs.take(output, from, to);
  await turns();
  return input;
}

/** The fields of the last `encode input selection` line. */
const selectionOf = (lines) => JSON.parse(lines.filter((line) => line.startsWith("encode input selection of")).at(-1)
  .replace(/^[^{]*/, ""));

/** A copy rate measured by a first, one-segment input, and the output's open noted. */
async function measured(openSeconds) {
  const rig = inputsOver();
  const first = await admitted(rig.inputs, 0, 0);
  first.release();
  await turns();
  rig.costs.noteOpen(output.outputKey, openSeconds);
  return rig;
}

test("a measured open of 1.5 s sizes the stretch at rate x open and chooses more than one segment", async () => {
  const { inputs, lines } = await measured(1.5);
  const input = await admitted(inputs, 0, 2);
  assert.equal(selectionOf(lines).targetBytes, 32_220_785);
  assert.deepEqual([input.from, input.to], [0, 1], "the first two segments fit in the target, the third does not");
  input.release();
});

test("an open of 0 sizes the stretch at 0 bytes and chooses one segment", async () => {
  const { inputs, lines } = await measured(0);
  const input = await admitted(inputs, 0, 2);
  assert.equal(selectionOf(lines).targetBytes, 0);
  assert.deepEqual([input.from, input.to], [0, 0]);
  input.release();
});
