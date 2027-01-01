import assert from "node:assert/strict";
import { test } from "node:test";
import * as actual from "../../contract/actual-trace.js";

const MAX_ID = 128;
const MAX_ROW = Number.MAX_SAFE_INTEGER;
const material = "25106343-40b6-4c54-9a7a-fbef5b313535";
const stamp = "A0123456789_BCDE";

// A real sink with maximum-length valid identities and native locator rows.
// Capture and publication differ, so the byte cost includes observedAt.
test("a bounded subtitle installation fits the trace byte budget and reports omitted locators", () => {
  const limit = actual.SUBTITLE_MAX_INSTALLATION_RECORDS;
  assert.ok(Number.isSafeInteger(limit) && limit > 0);
  const records = Array.from({ length: limit }, (_, index) => [material, MAX_ROW - index, stamp]);
  const page = "p".repeat(MAX_ID);
  const fields = {
    phase: "installed", page, action: "a".repeat(MAX_ID), consumer: "c".repeat(MAX_ID),
    seekId: "s".repeat(MAX_ID), request: "r".repeat(MAX_ID), revision: MAX_ROW,
    track: MAX_ROW, fileIndex: MAX_ROW, selection: "s".repeat(MAX_ID),
    cueCount: MAX_ROW, changedCues: MAX_ROW, records, unlinkedCues: MAX_ROW - records.length, truncated: true
  };
  const emitted = [];
  const trace = actual.createActualTrace({ producer: "browser", incarnation: page, now: () => 123456789.123, emit: row => emitted.push(row) });
  trace.write("subtitle-observation", fields, 123456788.123);
  const installed = emitted.find(row => row.event === "subtitle-observation");
  assert.ok(installed, "AC-2: a valid maximum bounded installation must be emitted, not replaced by a loss record");
  assert.ok(Buffer.byteLength(JSON.stringify(installed), "utf8") <= actual.MAX_ACTUAL_TRACE_BYTES);
  assert.equal(actual.validateActualTrace(installed), null);
  assert.deepEqual(installed.records, records);
  assert.equal(installed.records.length + installed.unlinkedCues, installed.changedCues);
  assert.equal(installed.truncated, true);
  assert.equal(emitted.some(row => row.event === "loss"), false);
});
