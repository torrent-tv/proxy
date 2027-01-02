import test from "node:test";
import { asView } from "./helpers/packet-views.js";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { matroskaIdOf } from "./support/codec-lookup.js";
import { recordingLogger } from "./helpers/logger.js";
import { countedPackets } from "./helpers/packet-tables.js";
import { RANGE_COST } from "./helpers/joined-ranges.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { inputsOf, outputOf } from "./helpers/avi-encode-inputs.js";
import { minuteOfFilm, readerOf } from "./helpers/open-dml-avi.js";

const output = { id: "output" };

test("container reads carry the output demand into source metadata", async () => {
  let readPriority;
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, _from, _to, _timing, _isCurrent, _signal, priority) => {
      readPriority = priority;
      return { kind: "needs-bytes", ranges: [[0, 9]] };
    },
    rankAt: () => ({ rank: 95, topRank: 100, urgent: false, deadlineAt: 17_000 }),
    readRanges: async () => null, reviseBudget: async () => {}, changed: () => {}, failed: (_output, error) => { throw error; }
  });
  inputs.take(output, 4, 8, 4);
  await setImmediate();
  assert.deepEqual({ rank: readPriority.rank, topRank: readPriority.topRank, urgent: readPriority.urgent,
    deadlineAt: readPriority.deadlineAt, serves: readPriority.serves },
  { rank: 95, topRank: 100, urgent: false, deadlineAt: 17_000, serves: 4 });
  assert.match(readPriority.requestId, /^encode:/);
  inputs.forget(output);
});

test("input allowance changing before a pending memory refusal is returned is not lost", async () => {
  let finish, calls = 0;
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: () => ++calls === 1 ? new Promise(resolve => { finish = resolve; })
      : Promise.resolve({ kind: "result", sources: [source] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => {},
    changed: () => {}, failed: (_output, error) => { throw error; }
  });
  inputs.take(output, 0, 0);
  await setImmediate();
  inputs.allow(1_000);
  finish({ kind: "needs-memory", bytes: 64 });
  await setImmediate();
  assert.equal(calls, 2);
  const admitted = inputs.take(output, 0, 0);
  assert.equal(admitted?.kind, "result");
  admitted.release();
});

for (const duringRead of [false, true]) test(`metadata memory admission wakes encoder input (duringRead=${duringRead})`, async () => {
  let available = false, finish, calls = 0;
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async () => {
      calls++;
      if (available) return { kind: "result", sources: [source] };
      if (duringRead) return new Promise(resolve => { finish = resolve; });
      return { kind: "needs-memory", bytes: 64 };
    },
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: (_output, error) => { throw error; }
  });
  inputs.take(output, 0, 0);
  await setImmediate();
  available = true;
  inputs.memoryChanged();
  finish?.({ kind: "needs-memory", bytes: 64 });
  await setImmediate();
  assert.equal(calls, 2);
  const admitted = inputs.take(output, 0, 0);
  assert.equal(admitted?.kind, "result");
  admitted.release();
  assert.equal(inputs.held(), 0);
});

for (const urgent of [true, false]) test(`chosen complete input is admitted before speculative whole-file memory (urgent=${urgent})`, async () => {
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: 1_000 } });
  budget.defineResource({ name: "memory", readFree: () => 1_000 });
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    urgent: () => urgent,
    readRanges: async () => [Buffer.from("ab")], reviseBudget: () => budget.revise(),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  budget.register({ name: "input", resource: "memory", held: () => inputs.held(),
    wanted: () => inputs.wanted(), required: () => inputs.required(), allow: bytes => inputs.allow(bytes) });
  budget.register({ name: "speculative pieces", resource: "memory", held: () => 0,
    wanted: () => 10_000, allow: () => {} });
  inputs.take(output, 0, 0);
  await setImmediate();
  const admitted = inputs.take(output, 0, 0);
  assert.equal(admitted?.kind, "result");
  assert.equal(inputs.required(), 2 + RANGE_COST);
  admitted.release();
  assert.equal(inputs.required(), 0);
});
const source = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
  track: { type: "video", codecId: "vp8", width: 64, height: 64 },
  packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
}] } };

test("run admission is synchronous and retries missing bytes only after an availability event", async () => {
  let reads = 0, available = false, changed = 0;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => { reads++; return available ? [Buffer.from("ab")] : null; },
    reviseBudget: async () => inputs.allow(1_000), changed: () => changed++, failed: error => { throw error; } });
  assert.equal(inputs.take(output, 0, 0), null);
  await setImmediate();
  assert.equal(reads, 1);
  for (let index = 0; index < 10; index++) assert.equal(inputs.take(output, 0, 0), null);
  assert.equal(reads, 1);
  available = true;
  inputs.bytesChanged();
  await setImmediate();
  assert.equal(changed, 1);
  assert.equal(inputs.held(), 2 + RANGE_COST);
  const admitted = inputs.take(output, 0, 0);
  assert.equal(admitted.kind, "result");
  admitted.release();
  assert.equal(inputs.held(), 0);
});

test("withdrawing an output during a read releases the late result without announcing readiness", async () => {
  let settle, changed = 0;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: () => new Promise(resolve => { settle = resolve; }), reviseBudget: async () => inputs.allow(1_000),
    changed: () => changed++, failed: error => { throw error; } });
  inputs.take(output, 0, 0);
  await setImmediate();
  assert.equal(inputs.held(), 2 + RANGE_COST);
  inputs.forget(output);
  settle([Buffer.from("ab")]);
  await setImmediate();
  assert.equal(inputs.held(), 0);
  assert.equal(changed, 0);
});

test("withdrawing a pending input aborts its resolver", async () => {
  let signal, finished;
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: (_output, _from, _to, _timing, _isCurrent, requestSignal) => {
      signal = requestSignal;
      return new Promise(resolve => { finished = resolve; });
    },
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => {},
    changed: () => {}, failed: (_output, error) => { throw error; }
  });
  inputs.take(output, 0, 0);
  await setImmediate();
  assert.equal(signal.aborted, false);
  inputs.retain(output, []);
  assert.equal(signal.aborted, true);
  finished({ kind: "terminal", reason: "request-obsolete" });
  await setImmediate();
});

test("an availability event during an unsuccessful read is not lost", async () => {
  let settle, reads = 0;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: () => ++reads === 1 ? new Promise(resolve => { settle = resolve; }) : Promise.resolve([Buffer.from("ab")]),
    reviseBudget: async () => inputs.allow(1_000), changed: () => {}, failed: error => { throw error; } });
  inputs.take(output, 0, 0);
  await setImmediate();
  inputs.bytesChanged();
  settle(null);
  await setImmediate();
  assert.equal(reads, 2);
  inputs.forget(output);
  assert.equal(inputs.held(), 0);
});

test("withdrawing segment demand returns a prepared input immediately", async () => {
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: error => { throw error; } });
  inputs.take(output, 5, 5);
  await setImmediate();
  assert.equal(inputs.held(), 2 + RANGE_COST);
  inputs.retain(output, [{ from: 0, to: 4 }]);
  assert.equal(inputs.held(), 0);
});

test("an urgent complete input exceeding measured machine capacity is terminal before reading", async () => {
  let reads = 0, announced;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => { reads++; return [Buffer.from("ab")]; }, reviseBudget: async () => inputs.allow(1),
    capacity: () => 1, changed: (_output, result) => { announced = result; }, failed: error => { throw error; } });
  inputs.take(output, 0, 0);
  await setImmediate();
  assert.equal(reads, 0);
  assert.equal(announced.reason, "source-input-exceeds-memory-capacity");
  assert.equal(inputs.failureOf(output), announced);
  assert.equal(inputs.wanted(), 0);
});

test("nonurgent memory shortage can become a terminal reason when that segment becomes urgent", async () => {
  let urgent = false;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [source] }),
    readRanges: async () => assert.fail("Insufficient memory must prevent reads"), reviseBudget: async () => inputs.allow(1),
    capacity: () => 1, urgent: () => urgent, changed: () => {}, failed: error => { throw error; } });
  inputs.take(output, 0, 0);
  await setImmediate();
  assert.equal(inputs.failureOf(output), null);
  urgent = true;
  inputs.retain(output, [{ from: 0, to: 1 }]);
  await setImmediate();
  assert.equal(inputs.failureOf(output).reason, "source-input-exceeds-memory-capacity");
});

test("an input's state names the piece it is prepared for and that piece's rank, not its own first piece", async () => {
  const lines = [];
  const asked = [];
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async () => ({ kind: "needs-bytes" }),
    readRanges: async () => null, reviseBudget: async () => {},
    rankAt: (_output, index) => { asked.push(index); return { rank: 2, topRank: 3 }; },
    logger: recordingLogger(line => lines.push(line)),
    changed: () => {}, failed: (_output, error) => { throw error; }
  });
  // Read from the keyframe before: the input starts at #4 for the run at #5.
  inputs.take(output, 4, 9, 5);
  await setImmediate();
  assert.deepEqual(asked, [5]);
  assert.match(lines.at(-1), /encode input #4\.\.#9 of output: needs-bytes \(held 0 of 0 allowed; for #5, rank 2 of 3\)/);
});

test("input preparation logs one P8 span across missing-byte retries", async () => {
  const events = [];
  const tracedOutput = { ...output, file: { sourceKey: "source" }, spec: { carries: "picture" } };
  let calls = 0;
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async () => ++calls === 1 ? { kind: "needs-bytes" } : { kind: "result", sources: [source] },
    readRanges: async () => [Buffer.from("ab")],
    reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: (_output, error) => { throw error; },
    observeWait: (sourceKey, event, fields) => events.push({ sourceKey, event, ...fields })
  });
  inputs.take(tracedOutput, 0, 0);
  await setImmediate();
  assert.ok(events.some(event => event.process === "P8.v" && event.phase === "waiting" && event.reason === "needs-bytes"));
  inputs.bytesChanged();
  await setImmediate();
  const admitted = inputs.take(tracedOutput, 0, 0);
  assert.equal(admitted?.kind, "result");
  const span = events.filter(event => event.process === "P8.v");
  assert.equal(span[0].phase, "begin");
  assert.equal(span.at(-1).phase, "end");
  assert.equal(span.filter(event => event.phase === "begin").length, 1);
  admitted.release();
});

// AN INPUT HOLDS THE PIECE IT IS TAKEN FOR (torrent-tv/meta#341). An original
// file whose segment k is the ten bytes at 10k, and whose header and index are
// ten bytes at 5000 that every stretch needs once. Nothing measured, so a
// stretch is the least that makes the piece it serves.
const STRETCH_HEADER = [5000, 5009];
const stretchOf = (from, to) => ({ kind: "result", sources: [{ sourceKey: "film", fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, from, fileLength: 6000, ranges: [[from * 10, to * 10 + 9], STRETCH_HEADER],
    selections: [{ track: { type: "video" }, index: 0 }] } }] });
const picture = { outputKey: "picture" };

/** EncodeInputs over that file; `resolveStretch` answers each interval it is asked to state. */
function originalInputs({ resolveStretch = stretchOf } = {}) {
  const lines = [], announced = [], resolved = [];
  const inputs = new EncodeInputs({ matroskaIdOf,
    resolve: async (_output, from, to) => { resolved.push([from, to]); return resolveStretch(from, to); },
    heldRanges: async () => [[0, 4999], STRETCH_HEADER],
    readRanges: async (_source, ranges) => ranges.map(([start, end]) => Buffer.alloc(end - start + 1)),
    reviseBudget: async () => inputs.allow(100_000),
    changed: (_output, result) => announced.push(result), failed: (_output, error) => { throw error; },
    logger: recordingLogger(line => lines.push(line))
  });
  return { inputs, lines, announced, resolved };
}

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/** The field case: the input keyed at #187 is ready with #187..#187, prepared for #187. */
async function heldForThePieceBefore(inputs) {
  assert.equal(inputs.take(picture, 187, 263, 187), null, "preparation is never synchronous");
  await turns();
}

test("a stretch held for the piece before is not handed out for the next piece", async () => {
  const { inputs } = originalInputs();
  await heldForThePieceBefore(inputs);
  const taken = inputs.take(picture, 187, 263, 188);
  assert.equal(taken, null, `handed out #${taken?.from}..#${taken?.to} for #188`);
  inputs.forget(picture);
});

test("a held stretch that misses the piece is released", async () => {
  const { inputs, announced } = originalInputs();
  await heldForThePieceBefore(inputs);
  const held = announced.find(result => result.kind === "result");
  assert.deepEqual([held.from, held.to], [187, 187]);
  let released = 0;
  const release = held.release.bind(held);
  held.release = () => { released += 1; release(); };
  inputs.take(picture, 187, 263, 188);
  assert.equal(released, 1);
  inputs.forget(picture);
});

test("a held stretch that misses the piece is prepared again at once and then reaches it", async () => {
  const { inputs } = originalInputs();
  await heldForThePieceBefore(inputs);
  const first = inputs.take(picture, 187, 263, 188);
  first?.release();
  // No bytes arrive and no memory changes: the take itself prepares it again.
  await turns();
  const ready = inputs.take(picture, 187, 263, 188);
  assert.ok(ready?.kind === "result" && ready.from === 187 && ready.to >= 188,
    `the ready stretch is ${ready ? `#${ready.from}..#${ready.to}` : "none"}, not one from #187 reaching #188`);
  ready.release();
});

test("a held stretch that misses the piece says so once", async () => {
  const { inputs, lines } = originalInputs();
  await heldForThePieceBefore(inputs);
  inputs.take(picture, 187, 263, 188)?.release();
  inputs.take(picture, 187, 263, 188)?.release();
  await turns();
  const said = lines.filter(line => line === "encode input #187..#263 of picture: the held stretch #187..#187 " +
    "does not reach #188, the piece it is now taken for; prepared again");
  assert.equal(said.length, 1);
  inputs.forget(picture);
});

test("a held stretch that ends at the piece it is taken for is handed out without another preparation", async () => {
  const { inputs, announced, resolved } = originalInputs();
  assert.equal(inputs.take(picture, 187, 263, 188), null);
  await turns();
  const asked = resolved.length;
  const taken = inputs.take(picture, 187, 263, 188);
  assert.equal(taken, announced.find(result => result.kind === "result"));
  assert.deepEqual([taken.from, taken.to], [187, 188]);
  assert.equal(resolved.length, asked, "nothing was prepared again");
  taken.release();
});

/** A file whose stretch from #187 through #188 cannot be stated until the bytes of #188 arrive. */
function waitingForThePiece() {
  const state = { arrived: false };
  const made = originalInputs({ resolveStretch: (from, to) => to >= 188 && !state.arrived
    ? { kind: "needs-bytes", sourceKey: "film", fileIndex: 0, ranges: [[1880, 1889]] } : stretchOf(from, to) });
  return { ...made, state };
}

test("a stretch is not answered as the piece before while the stretch through its piece cannot be stated", async () => {
  const { inputs, announced } = waitingForThePiece();
  assert.equal(inputs.take(picture, 187, 263, 188), null);
  await turns();
  const short = announced.filter(result => result.kind === "result" && result.to < 188);
  assert.deepEqual(short.map(result => `#${result.from}..#${result.to}`), []);
  inputs.forget(picture);
});

test("a stretch whose piece cannot be stated yet waits as its resolution answered", async () => {
  const { inputs, lines } = waitingForThePiece();
  inputs.take(picture, 187, 263, 188);
  await turns();
  const waits = lines.filter(line => /^encode input #187\.\.#263 of picture: needs-bytes /.test(line));
  assert.equal(waits.length, 1, `its lines were:\n${lines.join("\n")}`);
  inputs.forget(picture);
});

test("bytes the resolution waited for prepare the stretch through its piece", async () => {
  const { inputs, state } = waitingForThePiece();
  inputs.take(picture, 187, 263, 188);
  await turns();
  state.arrived = true;
  inputs.bytesChanged({ sourceKey: "film", ranges: [{ fileIndex: 0, start: 1880, end: 1889 }] });
  await turns();
  const ready = inputs.take(picture, 187, 263, 188);
  assert.ok(ready?.kind === "result" && ready.from === 187 && ready.to >= 188,
    `the ready stretch is ${ready ? `#${ready.from}..#${ready.to}` : "none"}, not one from #187 reaching #188`);
  ready.release();
});

test("a terminal resolution of the stretch through its piece is the request's answer", async () => {
  const { inputs } = originalInputs({ resolveStretch: (from, to) => to >= 188
    ? { kind: "terminal", reason: "damaged-track", message: "the piece cannot be read" } : stretchOf(from, to) });
  inputs.take(picture, 187, 263, 188);
  await turns();
  assert.equal(inputs.failureOf(picture)?.reason, "damaged-track");
  inputs.forget(picture);
});

for (const encode of [false, true]) {
  test(`only successfully admitted packet inputs log source bounds and copied video identities (encode=${encode})`, async () => {
    const lines = [];
    let available = false;
    const packetSource = { sourceKey: "source", fileIndex: 7, timeShiftSeconds: 10,
      input: { from: 12, to: 14, ranges: [[0, 7]], tracks: [{
        track: { type: "video", trackNumber: 5, codecId: "vp8", width: 64, height: 64 },
        packets: asView([12, 13.5, 13].map((pts, position) => ({ pts, duration: 0.5,
          keyframe: position === 0, ranges: [[position * 2, position * 2 + 1]] })))
      }, {
        track: { type: "audio", trackNumber: 6, codecId: "opus", channels: 2, samplingFrequency: 48000 },
        packets: asView([{ pts: 12, duration: 0.5, keyframe: true, ranges: [[6, 7]] }])
      }] } };
    const selected = { ...output, spec: { video: { encode } } };
    const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
      readRanges: async () => available ? [Buffer.alloc(8)] : null, reviseBudget: async () => inputs.allow(1_000),
      changed: () => {}, failed: (_output, error) => { throw error; }, logger: recordingLogger(line => lines.push(line)) });
    assert.equal(inputs.take(selected, 2, 2), null);
    await setImmediate();
    assert.ok(lines.some(line => line.includes("needs-bytes")));
    assert.equal(lines.some(line => line.includes("; packet input ")), false, "no admission facts while its bytes are missing");
    available = true;
    inputs.bytesChanged();
    await setImmediate();
    const admitted = inputs.take(selected, 2, 2);
    assert.equal(admitted?.kind, "result");
    try {
      const ready = lines.filter(line => line.includes("; packet input "));
      assert.equal(ready.length, 1, "the admitted interval is logged exactly once");
      assert.match(ready[0], /: ready #2\.\.#2,/);
      const logged = JSON.parse(ready[0].split("; packet input ")[1]);
      assert.deepEqual(logged, [{ fileIndex: 7, from: 12, to: 14,
        ...(encode ? {} : { copiedVideo: [{ trackId: 5, count: 3, firstPts: 12, lastPts: 13 }] }) }]);
    } finally {
      admitted.release();
    }
  });
}

test("the ready line of a copied picture asks for its first packet and its last, beside the one pass of the admission", async () => {
  const lines = [];
  const { view, asked } = countedPackets([12, 13.5, 13, 14].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: position === 0, ranges: [[position * 2, position * 2 + 1]] })));
  const packetSource = { sourceKey: "source", fileIndex: 7, input: { from: 12, to: 15, ranges: [[0, 7]], tracks: [{
    track: { type: "video", trackNumber: 5, codecId: "vp8", width: 64, height: 64 }, packets: view }] } };
  const copied = { ...output, spec: { video: { encode: false } } };
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => ({ kind: "result", sources: [packetSource] }),
    readRanges: async () => [Buffer.alloc(8)], reviseBudget: async () => inputs.allow(1_000),
    changed: () => {}, failed: (_output, error) => { throw error; }, logger: recordingLogger(line => lines.push(line)) });
  inputs.take(copied, 2, 2);
  await setImmediate();
  const admitted = inputs.take(copied, 2, 2);
  assert.equal(admitted?.kind, "result");
  try {
    const [ready] = lines.filter(line => line.includes("; packet input "));
    assert.deepEqual(JSON.parse(ready.split("; packet input ")[1]), [{ fileIndex: 7, from: 12, to: 15,
      copiedVideo: [{ trackId: 5, count: 4, firstPts: 12, lastPts: 14 }] }]);
    assert.deepEqual(asked, { made: 4 + 2, listed: 0 });
  } finally {
    admitted.release();
  }
});

test("an admitted original file does not log packet input identities", async () => {
  const { inputs, lines } = originalInputs();
  await heldForThePieceBefore(inputs);
  const admitted = inputs.take(picture, 187, 263, 187);
  assert.equal(admitted?.kind, "result");
  try {
    assert.ok(lines.some(line => line.includes(": ready ")));
    assert.equal(lines.some(line => line.includes("; packet input ")), false);
  } finally {
    admitted.release();
  }
});

/** Two copied pictures of one byte, the first shown before a cut at 1 s: 2 bytes of input and 34 of records. */
const copied = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
  track: { type: "video", codecId: "vp8", width: 64, height: 64 }, mode: "copy",
  packets: asView([{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 0]] }, { pts: 1, duration: 0.04, keyframe: false, ranges: [[1, 1]] }])
}] } };

/** Inputs with room for one such input and no more, its input admitted with evidence, and a second one that waits. */
async function copiedWithOneWaiting() {
  const { copiedPictureEvidence } = await import("../../services/encode/copied-picture-evidence.js");
  let resolved = 0;
  const inputs = new EncodeInputs({ matroskaIdOf, resolve: async () => { resolved++; return { kind: "result", sources: [copied] }; },
    readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => inputs.allow(36 + RANGE_COST),
    changed: () => {}, failed: (_output, error) => { throw error; } });
  inputs.take(output, 0, 0);
  await turns();
  const admitted = inputs.take(output, 0, 0);
  const evidence = copiedPictureEvidence(admitted, { from: 1, to: 2, origin: 0.95, index: 1, address: "output", run: "run",
    hasNextCut: true });
  const other = { id: "other" };
  inputs.take(other, 0, 0);
  await turns();
  const held = () => inputs.memoryOf().ledger.wholes.reduce((sum, whole) => sum + whole.bytes, 0);
  return { inputs, admitted, evidence, held, other, resolved: () => resolved };
}

test("the records of a copied picture stay reserved after its input is released and are given back when discarded",
  async () => {
    const { inputs, admitted, evidence, held, other, resolved } = await copiedWithOneWaiting();
    assert.equal(held(), 36 + RANGE_COST);
    const asked = resolved();
    admitted.release();
    admitted.release();
    await turns();
    assert.equal(held(), 34);
    assert.equal(resolved(), asked + 1, "the waiting input is tried again when the bytes are given back");
    evidence.discard();
    await turns();
    evidence.discard();
    assert.equal(resolved(), asked + 2);
    const second = inputs.take(other, 0, 0);
    assert.equal(second?.kind, "result");
    second.release();
    assert.equal(held(), 0);
  });

test("the records discarded before the input is released are given back with it", async () => {
  const { inputs, admitted, evidence, held, other } = await copiedWithOneWaiting();
  evidence.discard();
  evidence.discard();
  assert.equal(held(), 36 + RANGE_COST, "the input still holds them");
  admitted.release();
  await turns();
  const second = inputs.take(other, 0, 0);
  assert.equal(second?.kind, "result");
  second.release();
  await turns();
  assert.equal(held(), 0);
});

// An unexpected end of a probe, whose other answer is told by `probeAnswered` (torrent-tv/meta#574, AC 6).
const UNEXPECTED = { kind: "terminal", reason: "media-read-failed", isUnexpected: true };
const DAMAGED = { kind: "terminal", reason: "media-read-failed", message: "Damaged." };
/** Its picture is of file 0 and its sound of file 1. */
const film = { outputKey: "film", file: { sourceKey: "source" }, spec: { video: { fileIndex: 0 }, audio: { fileIndex: 1 } } };

/** Inputs whose preparations end as the check says; `began` holds the end of each, `lines` the log and `traced` its phases. */
function inputsInHand(t, options = {}) {
  const scene = { began: [], serves: [], lines: [], traced: [] };
  scene.inputs = new EncodeInputs({ matroskaIdOf, readRanges: async () => [Buffer.from("ab")], reviseBudget: async () => {},
    resolve: (_output, _from, _to, _timing, _isCurrent, _signal, priority) => {
      scene.serves.push(priority.serves);
      return new Promise((resolve) => { scene.began.push(resolve); });
    },
    rankAt: () => ({ rank: 1, topRank: 1, urgent: true, deadlineAt: 0 }),
    logger: recordingLogger((line) => { scene.lines.push(line); }), observeWait: (_sourceKey, _event, { phase }) => { scene.traced.push(phase); },
    changed: () => {}, failed: (_output, error) => { throw error; }, ...options });
  scene.inputs.allow(10_000);
  t.after(() => { scene.inputs.forget(film); });
  scene.ends = async (result) => { scene.began.at(-1)(result); await setImmediate(); };
  scene.take = async (...range) => { scene.inputs.take(film, ...range); await setImmediate(); };
  return scene;
}

for (const [what, file, begins] of [["its picture's file", ["source", 0], 2], ["its sound's file", ["source", 1], 2],
  ["another file", ["source", 2], 1], ["another source", ["other", 0], 1]]) {
  test(`an input that met the unexpected end of a probe is ${begins === 2 ? "prepared anew" : "left as it is"} when ${what} is answered`, async (t) => {
    const scene = inputsInHand(t);
    await scene.take(4, 8, 5);
    await scene.ends(UNEXPECTED);
    scene.inputs.probeAnswered(...file);
    await setImmediate();
    assert.equal(scene.began.length, begins);
  });
}

test("an input prepared anew is for the same pieces, is traced from its beginning and is ready", async (t) => {
  const scene = inputsInHand(t);
  await scene.take(4, 8, 5);
  await scene.ends(UNEXPECTED);
  scene.lines.length = 0;
  scene.inputs.probeAnswered("source", 0);
  await setImmediate();
  await scene.ends({ kind: "needs-memory", bytes: 1 });
  assert.deepEqual(scene.serves, [5, 5]);
  assert.match(scene.lines[0], /^encode input #4\.\.#8 of film: needs-memory .*; for #5,/);
  assert.deepEqual(scene.traced.filter((phase) => phase === "begin" || phase === "end"), ["begin", "end", "begin"]);
  assert.equal(scene.inputs.failureOf(film), null);
});

for (const [what, result] of [["was refused by a statement of the file", DAMAGED], ["is ready", { kind: "result", sources: [source] }]]) {
  for (const isEarly of [false, true]) {
    test(`an input that ${what} is not prepared anew by a probe answered ${isEarly ? "before" : "after"} its end`, async (t) => {
      const scene = inputsInHand(t);
      await scene.take(0, 0);
      if (isEarly) scene.inputs.probeAnswered("source", 0);
      await scene.ends(result);
      if (!isEarly) scene.inputs.probeAnswered("source", 0);
      await setImmediate();
      assert.equal(scene.began.length, 1);
    });
  }
}

test("a probe answered while an input is prepared has it prepared once more, if it met the unexpected end", async (t) => {
  const scene = inputsInHand(t);
  await scene.take(0, 0);
  scene.inputs.probeAnswered("source", 0);
  assert.equal(scene.began.length, 1);
  await scene.ends(UNEXPECTED);
  assert.equal(scene.began.length, 2);
  await scene.ends(UNEXPECTED);
  assert.equal(scene.began.length, 2, "nothing was answered since");
});

test("a probe answered before an input lacked bytes says nothing of the preparation after them", async (t) => {
  const scene = inputsInHand(t);
  await scene.take(0, 0);
  scene.inputs.probeAnswered("source", 0);
  await scene.ends({ kind: "needs-ranges", ranges: [[0, 9]] });
  scene.inputs.bytesChanged();
  await setImmediate();
  await scene.ends(UNEXPECTED);
  assert.equal(scene.began.length, 2);
});

test("an input withdrawn when its end is told is not prepared anew", async (t) => {
  const scene = inputsInHand(t, { changed: () => { scene.inputs.forget(film); } });
  await scene.take(0, 0);
  scene.inputs.probeAnswered("source", 0);
  await scene.ends(UNEXPECTED);
  assert.equal(scene.began.length, 1);
});

// torrent-tv/meta#503: media metadata larger than the whole budget ends an urgent input, and a refusal's line names its owner.

/** BACKSTOP: only a regression that never answers reaches it. */
const LIMIT = { timeout: 30_000 };

/**
 * The input of the first piece of a film, refused by the memory of media metadata: the tracks are admitted and kept, and the
 * allowance is then what is held and `spare` bytes, so what the file must hold is more than the next reservation alone.
 */
async function refusedByMetadata({ capacity = () => null, urgent = () => true, spare = 0, reviseBudget } = {}) {
  const film = minuteOfFilm();
  const reader = readerOf(film);
  const memory = new IndexMemory({ reviseBudget() {}, changed() {} });
  const announced = [];
  const one = inputsOf(film, reader, { memory, capacity, urgent, reviseBudget, changed: (_output, result) => announced.push(result) });
  memory.allow(Number.MAX_SAFE_INTEGER);
  const tracks = await one.containers.inspect({ sourceKey: "film", fileIndex: 0, fileSize: film.bytes.length, portionBytes: 64 * 1024,
    readRange: reader.readRange, packetMemory: memory.forFile("film", 0) }, "tracks");
  assert.equal(tracks.kind, "result");
  memory.allow(memory.held() + spare);
  const output = outputOf(60);
  one.inputs.take(output, 0, 0);
  await setImmediate();
  const answer = one.answers.at(-1);
  assert.equal(answer.kind, "needs-memory");
  assert.ok(memory.held() > 1, "the file holds metadata already");
  return { ...one, memory, output, announced, answer, file: memory.held() + answer.bytes };
}

/** What the file must hold in `refusedByMetadata`, learned from the same generated film. */
const neededFile = async () => (await refusedByMetadata()).file;

test("an urgent input whose file must hold more media metadata than the whole budget ends with that reason",
  { ...LIMIT }, async () => {
    const file = await neededFile();
    // One byte short of what the file must hold, and far more than the refused reservation alone.
    const one = await refusedByMetadata({ capacity: () => file - 1 });
    const expected = { kind: "terminal", reason: "media-metadata-exceeds-memory-capacity", bytes: file, capacity: file - 1 };
    assert.deepEqual(one.inputs.failureOf(one.output), expected);
    assert.deepEqual(one.announced, [expected]);
  });

test("an input that is not urgent waits for such metadata, and ends with that reason when its piece becomes urgent",
  { ...LIMIT }, async () => {
    const file = await neededFile();
    let isUrgent = false;
    const one = await refusedByMetadata({ capacity: () => file - 1, urgent: () => isUrgent });
    assert.equal(one.inputs.failureOf(one.output), null);
    isUrgent = true;
    one.inputs.retain(one.output, [{ from: 0, to: 0 }]);
    await setImmediate();
    assert.equal(one.inputs.failureOf(one.output)?.reason, "media-metadata-exceeds-memory-capacity");
  });

for (const [what, capacityOf] of [["the budget holds exactly what the file must", file => file], ["the capacity is not known", () => null]]) {
  test(`an urgent input waits for media metadata when ${what}`, LIMIT, async () => {
    const file = await neededFile();
    const one = await refusedByMetadata({ capacity: () => capacityOf(file) });
    assert.equal(one.inputs.failureOf(one.output), null);
    assert.deepEqual(one.announced, []);
    assert.equal(one.inputs.waitOf(one.output, 0)?.kind, "needs-memory");
    one.inputs.forget(one.output);
  });
}

test("the line of an input that waits for media metadata names that owner and its held and allowed bytes",
  { ...LIMIT }, async () => {
    const one = await refusedByMetadata({ spare: 1 });
    const held = one.memory.held();
    const expected = `needs-memory ${one.answer.bytes} bytes (media metadata held ${held} of ${held + 1} allowed; for #0`;
    assert.ok(one.lines.some(line => line.includes(expected)), `${expected}\n${one.lines.join("\n")}`);
  });

test("the line of an input refused its own reservation names the admitted encode inputs", { ...LIMIT }, async () => {
  const film = minuteOfFilm();
  const one = inputsOf(film, readerOf(film));
  one.inputs.allow(5);
  one.inputs.take(outputOf(60), 0, 0);
  await setImmediate();
  const line = one.lines.find(text => text.includes("needs-memory"));
  assert.ok(line, one.lines.join("\n"));
  assert.match(line, /needs-memory \d+ bytes \(admitted encode inputs held 0 of 5 allowed; for #0/);
});

test("an urgent input whose budget has grown since its last division waits for such metadata", { timeout: 30_000 }, async () => {
  const file = (await refusedByMetadata()).file;
  // The last division gave one byte less than the file must hold; dividing again gives what it must.
  let capacity = file - 1;
  const one = await refusedByMetadata({ capacity: () => capacity, reviseBudget: async () => { await setImmediate(); capacity = file; } });
  for (let turn = 0; turn < 10; turn++) await setImmediate();
  assert.equal(one.inputs.failureOf(one.output), null);
  assert.deepEqual(one.announced, []);
  assert.equal(one.inputs.waitOf(one.output, 0)?.kind, "needs-memory");
  one.inputs.forget(one.output);
});
