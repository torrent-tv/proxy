/**
 * @file Run by `admitted-input-memory.test.js` in a process of its own with `--expose-gc`: the heap that an input of a long
 * soundtrack holds once planned, once admitted and once released, for each count of packets given. Prints one line of JSON.
 *
 * node --expose-gc held-input-heap.js <kind of table> <codec> <count> [<count> ...]
 */

import { Writable } from "node:stream";
import { admitInput, writeAdmittedInput } from "../../../services/encode/AdmittedInput.js";
import { SegmentInputs } from "../../../services/media/SegmentInputs.js";
import { indexOf, RATE, SOUND_TABLES, SOUND_TRACK } from "../helpers/packet-tables.js";
import { matroskaIdOf } from "./codec-lookup.js";

const [kind, codecId, ...counts] = process.argv.slice(2);

/** The heap in use once nothing collectable is left; what the turn before held is let go of first. */
async function heap() {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise(resolve => setImmediate(resolve));
    globalThis.gc();
  }
  return process.memoryUsage().heapUsed;
}

async function heldBy(count) {
  const inputs = new SegmentInputs({ index: indexOf(SOUND_TABLES[kind](count).table), tracks: [{ ...SOUND_TRACK, codecId }] });
  let source = null;
  const readRanges = async (_source, ranges) => {
    const buffers = ranges.map(([start, end]) => Buffer.alloc(end - start + 1));
    source = new WeakRef(buffers[0]);
    return buffers;
  };
  const before = await heap();
  const input = inputs.forInterval({ from: 0, to: count / RATE, mode: "copy" });
  const planned = await heap() - before;
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input }], reserve: () => () => {}, readRanges });
  if (admitted.kind !== "result" || input.tracks[0].packetCount !== count) throw new Error(`${count} packets were not admitted.`);
  const held = await heap() - before;
  let released, sourceHeld, written = 0;
  await writeAdmittedInput(admitted, new Writable({ write(chunk, _encoding, done) { written += chunk.length; done(); } }), {
    next: async () => {
      released = await heap() - before;
      sourceHeld = source.deref() !== undefined;
      return null;
    }
  });
  return { count, planned, admitted: held, released, sourceHeld, written };
}

// What the first use of the code leaves on the heap is not of an input.
await heldBy(1000);
const measured = [];
for (const count of counts) measured.push(await heldBy(Number(count)));
console.log(JSON.stringify(measured));
