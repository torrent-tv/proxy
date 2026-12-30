/**
 * @file The heap that an encoder's input holds does not follow the count of its packets: planned, admitted, and released with
 * the next one awaited (torrent-tv/meta#588, OpenSpec change `packet-by-packet-input`). Each table is measured in a process
 * of its own (`support/held-input-heap.js`), whose collector can be called. Tables built by the test; no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SOUND_TABLES } from "./helpers/packet-tables.js";

const CHILD = fileURLToPath(new URL("./support/held-input-heap.js", import.meta.url));
const REFUSE_TORRENT = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
/** Packets of a quarter of a second of 48 kHz sound, and of four seconds. */
const COUNTS = [12_000, 192_000];
/** A backstop: the child ends in 0.7 s on an Apple M5 Pro. */
const CHILD_LIMIT_MS = 60_000;
/** A packet held in any form holds its two times at least, 8 bytes each. */
const LEAST_OF_A_PACKET = 16;

function measured(kind, codecId) {
  const child = spawnSync(process.execPath, ["--expose-gc", "--require", REFUSE_TORRENT, CHILD, kind, codecId, ...COUNTS.map(String)],
    { encoding: "utf8", timeout: CHILD_LIMIT_MS, windowsHide: true });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  return JSON.parse(child.stdout);
}

for (const [kind, codecId, what] of [...Object.keys(SOUND_TABLES).map(kind => [kind, "pcm_u8", kind]),
  ["runs of an MP4", "pcm_s8", "runs of an MP4 whose PCM is converted"]]) {
  test(`the heap an input holds does not grow with its packets: ${what}`, { timeout: 2 * CHILD_LIMIT_MS }, () => {
    const [small, large] = measured(kind, codecId);
    const perPacket = stage => (large[stage] - small[stage]) / (large.count - small.count);
    const grown = Object.fromEntries(["planned", "admitted", "released"].map(stage => [stage, Number(perPacket(stage).toFixed(1))]));
    for (const [stage, bytes] of Object.entries(grown)) {
      assert.ok(bytes < LEAST_OF_A_PACKET, `${stage}: ${bytes} bytes more for each packet more; all stages ${JSON.stringify(grown)}`);
    }
  });
}

test("the source bytes of an input are not held once it was released and the next one is awaited", { timeout: 2 * CHILD_LIMIT_MS }, () => {
  assert.deepEqual(measured("runs of an MP4", "pcm_u8").map(({ sourceHeld }) => sourceHeld), [false, false]);
});
