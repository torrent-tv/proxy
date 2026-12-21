/**
 * @file The field log line that says a version 0 `ctts` holds negative
 * composition offsets (torrent-tv/meta#504, OpenSpec change
 * `signed-composition-offsets`): once per track of a file, whichever reading
 * (media info or packet index) meets the table first.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { logger } from "../../utils/logger.js";
import { movieFile, readerOf } from "./helpers/mp4-movie.js";

const LINE = 'mp4 "file.mov": ctts version 0 holds negative composition offsets (smallest -512 ticks at 12800); read signed, as ffmpeg reads them';

function movie(version, runs) {
  return movieFile({ movieDuration: 1000, tracks: [{ id: 1, kind: "video", timescale: 12800,
    durations: [[4, 512]], offsets: { version, runs }, sync: [1] }] });
}

/** Every line the logger wrote while the media info, then the packet index, of the file were read twice. */
async function linesOfReading(t, bytes, label = "file.mov") {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  const orchestrator = new ContainerOrchestrator();
  const params = (requestId) => ({ sourceKey: "source", fileIndex: 1, readRange: readerOf(bytes), fileSize: bytes.length,
    label, requestId });
  for (const statement of ["media-info", "packets", "media-info", "packets"]) {
    assert.equal((await orchestrator.inspect(params(`request-${statement}`), statement)).kind, "result");
  }
  return lines.filter((line) => line.includes("ctts"));
}

test("a version 0 ctts with a negative offset is logged once for the file, with its smallest offset and timescale", async (t) => {
  const lines = await linesOfReading(t, movie(0, [[1, 0], [1, 1024], [1, -256], [1, -512]]));
  assert.deepEqual(lines, [LINE]);
});

test("a version 1 ctts with a negative offset is not logged (unchanged: passes before the change)", async (t) => {
  assert.deepEqual(await linesOfReading(t, movie(1, [[1, 0], [1, 1024], [2, -512]])), []);
});

test("a version 0 ctts with no negative offset is not logged (unchanged: passes before the change)", async (t) => {
  assert.deepEqual(await linesOfReading(t, movie(0, [[1, 0], [1, 1024], [2, 512]])), []);
});

test("a file name with a newline, a quote and a backslash is written escaped, in one line", async (t) => {
  // A torrent's file name is untrusted (AGENTS.md "Security" 1 and 5): raw, it would forge a second log line.
  const label = 'a\nb"c\\d.mov';
  const lines = await linesOfReading(t, movie(0, [[1, 0], [1, 1024], [1, -256], [1, -512]]), label);
  assert.deepEqual(lines, [LINE.replace('"file.mov"', `"${JSON.stringify(label).slice(1, -1)}"`)]);
  assert.equal(lines[0].includes("\n"), false, "no raw newline");
  assert.equal(lines[0].includes('"a\\nb\\"c\\\\d.mov"'), true, "the escapes are the JSON ones");
});
