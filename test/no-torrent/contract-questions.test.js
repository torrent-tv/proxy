/**
 * @file A server's questions and a proxy's verdicts in the contract: the closed
 * forms of the two facts and their bounds (torrent-tv/meta#574, AC 5.1,
 * OpenSpec change `questions-in-stores`, spec `server-stores`).
 *
 * `contract/` alone. What a reader refuses of the same facts is in
 * `contract-replica.test.js`. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createWriter } from "../../contract/replica.js";
import { questionOf } from "./helpers/offers.js";

const AC = {};

const under = (values) => Object.fromEntries(values.map((value) => [randomUUID(), value]));
const many = (count, value) => under(Array.from({ length: count }, () => value));
const heights = (count) => Array.from({ length: count }, (_, index) => 144 + index);
const verdict = { copy: [1080], transcode: [720, 480] };

const GOOD = [
  ["server.sync", "questions", "none, one and 32", [{}, under([questionOf()]), many(32, questionOf())]],
  ["server.sync", "questions", "the width and the height alone, and the others null",
    [under([{ width: 1920, height: 1080 }]),
      under([questionOf({ fps: null, bitrateKbps: null, codec: null, bitDepth: null, sourceKey: null, fileIndex: null })])]],
  ["proxy.sync", "verdicts", "none, heights, empty lists, 64 heights, null and 32 entries",
    [{}, under([verdict]), under([{ copy: [], transcode: [] }]), under([{ copy: heights(64), transcode: heights(64) }]), under([null]), many(32, verdict)]]
];

for (const [type, fact, what, values] of GOOD) {
  test(`${type}: the fact ${fact} with ${what} is written`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    for (const value of values) assert.equal(writer.set(fact, value), true, JSON.stringify(value).slice(0, 200));
    assert.deepEqual(lines, []);
  });
}

const BAD = [
  ["server.sync", "questions", "a question with audioTracks", under([questionOf({ audioTracks: [] })])],
  ["server.sync", "questions", "a question with videoBitrateKbps", under([questionOf({ videoBitrateKbps: 1 })])],
  ["server.sync", "questions", "a question without a width", under([{ height: 1080 }])],
  ["server.sync", "questions", "a question without a height", under([{ width: 1920 }])],
  ["server.sync", "questions", "a width that is null", under([questionOf({ width: null })])],
  ["server.sync", "questions", "a frame rate that is a text", under([questionOf({ fps: "24" })])],
  ["server.sync", "questions", "a height that is a text", under([questionOf({ height: "1080" })])],
  ["server.sync", "questions", "a bit rate that is a text", under([questionOf({ bitrateKbps: "8000" })])],
  ["server.sync", "questions", "a bit depth that is a text", under([questionOf({ bitDepth: "8" })])],
  ["server.sync", "questions", "an empty sourceKey", under([questionOf({ sourceKey: "" })])],
  ["server.sync", "questions", "a fileIndex of -1", under([questionOf({ fileIndex: -1 })])],
  ["server.sync", "questions", "an empty codec", under([questionOf({ codec: "" })])],
  ["server.sync", "questions", "a name that is no UUID", { "question-1": questionOf() }],
  ["server.sync", "questions", "33 entries", many(33, questionOf())],
  ["proxy.sync", "verdicts", "a verdict without transcode", under([{ copy: [] }])],
  ["proxy.sync", "verdicts", "a verdict without copy", under([{ transcode: [] }])],
  ["proxy.sync", "verdicts", "a height that is a text", under([{ copy: ["1080"], transcode: [] }])],
  ["proxy.sync", "verdicts", "65 heights", under([{ copy: heights(65), transcode: [] }])],
  ["proxy.sync", "verdicts", "a further field", under([{ ...verdict, direct: true }])],
  ["proxy.sync", "verdicts", "a name that is no UUID", { "question-1": verdict }],
  ["proxy.sync", "verdicts", "33 entries", many(33, verdict)]
];

for (const [type, fact, what, value] of BAD) {
  test(`${type}: the fact ${fact} with ${what} is left out with one line`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    assert.equal(writer.set(fact, value), false);
    assert.equal(lines.length, 1);
    // `foreign` would say that the store has no such fact at all.
    assert.match(lines[0], new RegExp(`^\\[sync\\] left out type=${type.replace(".", "\\.")} fact=${fact} reason=(schema|size)$`));
  });
}
