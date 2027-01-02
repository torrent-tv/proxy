/**
 * @file The line of a held segment says what its input waits for when no encoder runs (torrent-tv/meta#503, AC-2; OpenSpec change
 * `ttv-503-avi-index-together`, design.md, "The held segment's line").
 *
 * The real `SegmentServing`, wired as production wires it, over the real `EncodeInputs`. Most tests state by hand what an interval of a
 * file resolves to; the last ones read a generated AVI through the real resolution. No torrent and no encoder: a run is a value.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { EncodeInputs } from "../../services/encode/EncodeInputs.js";
import { forwardLogsTo } from "../../utils/logger.js";
import { inputsOf, outputOf } from "./helpers/avi-encode-inputs.js";
import { fakeProcess, startRunOn } from "./helpers/encode-run.js";
import { recordingLogger } from "./helpers/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { mediaStreams, minuteOfFilm, partsOf, readerOf } from "./helpers/open-dml-avi.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { settle } from "./helpers/wait.js";

/** BACKSTOP: only a regression that never answers reaches it. */
const LIMIT = { timeout: 30_000 };
const AC = LIMIT;
const KEY = "held-input:fmt=fmp4:grid=uniform:video-only:v=0/copy";

/** The product's inputs over answers a test states: `answer` is what an interval resolves to, or a promise of it. */
function statedInputs(answer) {
  const state = { answer, asked: [] };
  /* test-double: {"collaborator":"EncodeInputResolution and the torrent store under it","reason":"unreachable-fault","evidence":"no generated file makes the real resolution answer needs-memory, needs-source, an unknown kind and a reason with control characters on demand, and a real store is a torrent","preserves":"EncodeInputs keeps and repeats the answer of an attempt as it does in the product"} */
  const resolve = async (output, from) => {
    state.asked.push([output.outputKey, from]);
    return state.answer;
  };
  const inputs = new EncodeInputs({ resolve, readRanges: async () => null, reviseBudget: async () => {}, changed() {}, failed(_output, error) { throw error; },
    matroskaIdOf: () => null, logger: recordingLogger() });
  return Object.assign(state, { inputs });
}

let outputsMade = 0;

/** An output with nothing on disk, served by the product's serving over these inputs. */
function heldOutput(t, encodeInputs, fields = {}) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true, encodeInputs });
  const lines = [];
  forwardLogsTo((_level, message) => lines.push(String(message)));
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    forwardLogsTo(null);
    cleanup();
  });
  // The log says a repeated line once (`utils/logger.js`), and the line names the output: each test has an output of its own.
  const output = outputOn(manager, { id: `55555555${String(outputsMade += 1).padStart(8, "0")}`, key: KEY, spec: outputSpec({ transcodeVideo: false, cutGrid: "uniform" }), ...fields });
  manager.viewers.of(output, "viewer-a").moveTo(0);
  /** What the line of a request for this piece says after the speed. */
  const ending = async index => {
    const name = `segment-${String(index).padStart(5, "0")}.mp4`;
    assert.equal((await manager.serving.getFileStream(output.id, name)).kind, "warming-up");
    const said = lines.filter(line => line.includes(` holding ${name}: `));
    assert.equal(said.length, 1, lines.join("\n"));
    return /, produced .*? at (?:n\/a|[\d.]+x)(.*)\)$/s.exec(said[0])?.[1];
  };
  return { manager, output, ending };
}

const ROWS = [
  { name: "bytes of the film", answer: { kind: "needs-ranges", ranges: [[1000, 1999], [5000, 5099]] },
    words: "its input waits for bytes of the film, 2 range(s) of 1100 bytes, first 1000-1999" },
  { name: "bytes of the film that its ranges name", answer: { kind: "needs-bytes", sourceKey: "source-1", fileIndex: 0, ranges: [[3000, 3009]] },
    words: "its input waits for bytes of the film, 1 range(s) of 10 bytes, first 3000-3009" },
  { name: "the file's index", answer: { kind: "needs-ranges", ranges: [[700, 731], [9000, 9099], [12_000, 12_000]], isIndex: true },
    words: "its input waits for the file's index, 3 range(s) of 133 bytes, first 700-731" },
  { name: "memory", answer: { kind: "needs-memory", bytes: 4096 }, words: "its input waits for memory, 4096 bytes" },
  { name: "the source file", answer: { kind: "needs-source" }, words: "its input waits for the source file" },
  { name: "another answer, by its reason", answer: { kind: "needs-index", reason: "packet-index-not-yet-available" },
    words: "its input has no answer: packet-index-not-yet-available" },
  { name: "another answer, by its kind", answer: { kind: "stale" }, words: "its input has no answer: stale" },
  { name: "another answer whose reason holds control characters", answer: { kind: "needs-index", reason: "bad\nname\u001b[2J" },
    words: "its input has no answer: bad\\u000aname\\u001b[2J" }
];

for (const { name, answer, words } of ROWS) {
  test(`a held segment with no encoder names what its input waits for: ${name}`, AC, async t => {
    const { inputs } = statedInputs(answer);
    const { output, ending } = heldOutput(t, inputs);
    assert.equal(await inputs.acquire(output, 3, 3), null);
    assert.equal(await ending(3), ` — no encoder runs: ${words}`);
  });
}

test("a held segment with no encoder says its input is being prepared until an attempt has ended", AC, async t => {
  let answered;
  const { inputs } = statedInputs(new Promise(resolve => { answered = resolve; }));
  const { output, ending } = heldOutput(t, inputs);
  const acquired = inputs.acquire(output, 3, 3);
  assert.equal(await ending(3), " — no encoder runs: its input is being prepared");
  answered({ kind: "needs-source" });
  await acquired;
});

test("a held segment nobody asked an input for says so, and asks for none", AC, async t => {
  const stated = statedInputs({ kind: "needs-source" });
  const { ending } = heldOutput(t, stated.inputs);
  assert.equal(await ending(3), " — no encoder runs: no input is asked for");
  await settle(5);
  assert.deepEqual(stated.asked, []);
});

test("a proxy that prepares no inputs says none is asked for", AC, async t => {
  const { ending } = heldOutput(t, null);
  assert.equal(await ending(3), " — no encoder runs: no input is asked for");
});

test("a live encoder that has not moved is said to wait on its input, and no more", LIMIT, async t => {
  const { inputs } = statedInputs({ kind: "needs-ranges", ranges: [[1000, 1999]] });
  const { manager, output, ending } = heldOutput(t, inputs);
  await inputs.acquire(output, 3, 3);
  const encoder = fakeProcess();
  manager.encodeOrchestrator.adopt(KEY, startRunOn(output, { from: 3, to: 4, process: encoder }));
  assert.equal(await ending(3), " — the encoder has not moved, so it is waiting on its input");
  encoder.exit(0);
});

// -- which request answers ----------------------------------------------------

test("the wait of a piece is that of the request that holds it and begins nearest to it", AC, async () => {
  const stated = statedInputs({ kind: "needs-memory", bytes: 10 });
  const { inputs } = stated;
  const output = outputOf(60), other = outputOf(60, { key: "film:another" });
  await inputs.acquire(output, 0, 5);
  stated.answer = { kind: "needs-memory", bytes: 20 };
  await inputs.acquire(output, 3, 5);
  const asked = stated.asked.length;
  assert.deepEqual([0, 2, 3, 5].map(index => inputs.waitOf(output, index)?.bytes), [10, 10, 20, 20]);
  assert.equal(inputs.waitOf(output, 6), null, "past the last piece of both");
  assert.equal(inputs.waitOf(other, 3), null, "another output's request is not this one's");
  await settle(5);
  assert.equal(stated.asked.length, asked, "asking what a piece waits for prepares nothing");
});

test("an attempt that is running again keeps the answer of the one before it", AC, async () => {
  const stated = statedInputs({ kind: "needs-ranges", ranges: [[1000, 1999]] });
  const { inputs } = stated;
  const output = outputOf(60);
  await inputs.acquire(output, 3, 3);
  let answered;
  stated.answer = new Promise(resolve => { answered = resolve; });
  inputs.bytesChanged();
  assert.equal(stated.asked.length, 2, "the second attempt runs");
  const wait = inputs.waitOf(output, 3);
  assert.equal(wait.kind, "needs-ranges");
  assert.deepEqual(wait.ranges, [[1000, 1999]]);
  answered({ kind: "needs-source" });
  await inputs.acquire(output, 3, 3);
  assert.equal(inputs.waitOf(output, 3).kind, "needs-source");
});

test("the wait of a piece whose input was refused keeps the reason", AC, async () => {
  const { inputs } = statedInputs({ kind: "terminal", reason: "selected-track-is-absent" });
  const output = outputOf(60);
  await inputs.acquire(output, 3, 3);
  const { kind, reason } = inputs.waitOf(output, 3);
  assert.deepEqual([kind, reason], ["terminal", "selected-track-is-absent"]);
});

test("a piece whose input was released waits for none", AC, async () => {
  const film = minuteOfFilm();
  const { inputs } = inputsOf(film, readerOf(film));
  const output = outputOf(60);
  const input = await inputs.acquire(output, 0, 0);
  assert.equal(inputs.waitOf(output, 0)?.kind, "result");
  input.release();
  assert.equal(inputs.waitOf(output, 0), null);
});

// -- a generated AVI ------------------------------------------------------------

/** A real output over the generated film, with these parts of the index missing. */
function aviOutput(t, missing, film = minuteOfFilm()) {
  const reader = readerOf(film, { missing: missing(film) });
  const one = inputsOf(film, reader);
  const { outputKey, ...fields } = outputOf(60);
  delete fields.id;
  const held = heldOutput(t, one.inputs, { ...fields, key: outputKey });
  return { ...one, ...held, film };
}

test("a segment of an AVI whose index is missing says that its input waits for the index", AC, async t => {
  const { inputs, answers, output, ending } = aviOutput(t, film => partsOf(film));
  assert.equal(await inputs.acquire(output, 0, 0), null);
  const { kind, ranges } = answers.at(-1);
  assert.equal(kind, "needs-ranges");
  const bytes = ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);
  assert.equal(await ending(0), ` — no encoder runs: its input waits for the file's index, ${ranges.length} range(s) of ${bytes} bytes, ` +
    `first ${ranges[0].join("-")}`);
});

test("a segment of an AVI whose super indexes are missing says that its input waits for the index", AC, async t => {
  const { inputs, answers, output, ending } = aviOutput(t, film => film.inUse.map(at => ({ start: at - 4, end: at + 3 })));
  assert.equal(await inputs.acquire(output, 0, 0), null);
  assert.equal(answers.at(-1).kind, "needs-ranges");
  assert.match(await ending(0), /^ — no encoder runs: its input waits for the file's index, 1 range\(s\) of \d+ bytes, first \d+-\d+$/);
});

test("a segment seeked to past the index parts held says that its input waits for the index", AC, async t => {
  const { inputs, answers, output, ending } = aviOutput(t, film => mediaStreams(film).flatMap(stream => stream.parts.slice(1)), minuteOfFilm({ seconds: 12 }));
  assert.equal(await inputs.acquire(output, 10, 10), null);
  const { kind, ranges } = answers.at(-1);
  assert.equal(kind, "needs-ranges");
  const bytes = ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);
  assert.equal(await ending(10), ` — no encoder runs: its input waits for the file's index, ${ranges.length} range(s) of ${bytes} bytes, ` +
    `first ${ranges[0].join("-")}`);
});

test("a segment of an AVI whose pictures are missing says that its input waits for bytes of the film", AC, async t => {
  const { inputs, answers, output, ending } = aviOutput(t, film => {
    // In the stream search at the film's start: the interval's own bytes, the largest range, are copied after the input is admitted.
    const { start, length } = film.streams[0].packets[50];
    return [{ start, end: start + length - 1 }];
  });
  assert.equal(await inputs.acquire(output, 10, 10), null);
  assert.equal(answers.at(-1).kind, "result", "its ranges are known");
  assert.match(await ending(10), /^ — no encoder runs: its input waits for bytes of the film, \d+ range\(s\) of \d+ bytes, first \d+-\d+$/);
});

test("a segment of an AVI whose input is prepared says that it is ready", AC, async t => {
  const { inputs, film, output, ending } = aviOutput(t, () => []);
  assert.ok(mediaStreams(film).length > 0);
  const input = await inputs.acquire(output, 0, 0);
  assert.equal(input.kind, "result");
  assert.equal(await ending(0), " — no encoder runs: its input is ready");
});
