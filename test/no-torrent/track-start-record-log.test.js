/**
 * @file The field log line that says where a file's tracks start (torrent-tv/meta#502,
 * OpenSpec change `track-start-record`, AC-10): one line per file, only when
 * a track starts after 0.
 *
 * A test marked `todo` fails on `origin/main` for the reason its AC names; one
 * with no marker passes there and says what it keeps unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { logger } from "../../utils/logger.js";
import { wildParty, readerOf, movieFile } from "./helpers/mp4-movie.js";

const LINE = "media request=request-1 file 3 (mp4): timeline starts at 0.066667s from first-sample; " +
  "track starts video #1 0.066667s (first-sample), audio #2 0.000000s (first-sample)";

/** The lines every level of the logger wrote while `run` ran. */
async function logged(t, run) {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  await run();
  return lines.filter((line) => line.includes("timeline starts at"));
}

/** `media-info` answered twice for one file, as the plan asks it. */
async function answerTwice(bytes) {
  const orchestrator = new ContainerOrchestrator();
  const params = (requestId) => ({ sourceKey: "source", fileIndex: 3, readRange: readerOf(bytes), fileSize: bytes.length,
    label: "file.mp4", requestId });
  assert.equal((await orchestrator.inspect(params("request-1"), "media-info")).kind, "result");
  assert.equal((await orchestrator.inspect(params("request-2"), "media-info")).kind, "result");
}

test("media-info of the Wild party shape logs the track starts once, however many times it is answered", { todo: "AC-10" }, async (t) => {
  const lines = await logged(t, () => answerTwice(wildParty()));
  assert.equal(lines.length, 1, `lines: ${JSON.stringify(lines)}`);
});

test("the track-starts line names the request, the file, the format, the timeline start and each track", { todo: "AC-10" }, async (t) => {
  const lines = await logged(t, () => answerTwice(wildParty()));
  assert.equal(lines[0]?.slice(lines[0].indexOf("media request=")), LINE);
});

test("media-info of a file whose every track starts at 0 logs no track-starts line", async (t) => {
  const bytes = movieFile({ movieDuration: 10000, tracks: [{ id: 1, kind: "video", timescale: 60, durations: [[900, 1]], sync: [1] },
    { id: 2, kind: "audio", timescale: 48000, durations: [[707, 1024]] }] });
  assert.deepEqual(await logged(t, () => answerTwice(bytes)), []);
});

/**
 * A container that builds a new media-info object on each `readMediaInfo` call,
 * as the MPEG-PS container does: the log is once per file, not once per object.
 */
function containerBuildingAnObjectPerCall() {
  return { formatName: "mpeg-ps", readMediaInfo: async () => ({ format: "mpeg-ps", durationSeconds: 9.88, startTimeSeconds: 0.12,
    startTimeSource: "first-packet", trackStarts: [
      { trackNumber: 1, type: "video", startSeconds: 0.12, source: "first-packet" },
      { trackNumber: 2, type: "audio", startSeconds: 0, source: "first-packet" }] }) };
}

test("media-info of a container that builds a new media-info object on each call logs the track starts once for the file", { todo: "AC-10" }, async (t) => {
  const orchestrator = new ContainerOrchestrator();
  const container = containerBuildingAnObjectPerCall();
  orchestrator.cache.set("source:3", container);
  const params = (requestId) => ({ sourceKey: "source", fileIndex: 3, readRange: readerOf(Buffer.alloc(0)), fileSize: 0, label: "file.mpg", requestId });
  const lines = await logged(t, async () => {
    const first = await orchestrator.inspect(params("request-1"), "media-info");
    const second = await orchestrator.inspect(params("request-2"), "media-info");
    assert.equal(first.kind, "result");
    assert.equal(second.kind, "result");
    assert.notEqual(first.value, second.value, "the container was to build a new object for each answer");
  });
  assert.equal(lines.length, 1, `lines: ${JSON.stringify(lines)}`);
  assert.equal(lines[0].slice(lines[0].indexOf("media request=")), "media request=request-1 file 3 (mpeg-ps): timeline starts at 0.120000s from first-packet; " +
    "track starts video #1 0.120000s (first-packet), audio #2 0.000000s (first-packet)");
});
