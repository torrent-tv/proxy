/**
 * @file The name of a torrent's file reaches the log escaped, in the two lines
 * the issue names (torrent-tv/meta#239, log-text-escaped).
 *
 * A name is arbitrary bytes chosen by a stranger (`utils/client-log-file.js`
 * says so of a torrent's name). `EncodeRuns` writes it into
 * `encode-run complete "<name>"` and `AudioReadings` into
 * `audio calibration: ... measured on the opened file "<name>"`, both through the
 * shared logger, which put it into the console and the file as it was.
 *
 * The real logger and a captured console; the encode run is ended by hand and
 * the audio measurement runs on the fake runner of
 * `support/measurement-processes.js`, so no program is started. Nothing here
 * reaches a torrent.
 */

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { consoleOf } from "./helpers/logger-copy.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { measurementProcesses } from "./support/measurement-processes.js";
import { OUTPUT_KEY, pollForecast } from "./support/viewer-forecast.js";

/** A file name that ends the line, starts another record and sends a terminal sequence. */
const HOSTILE = "a\n[proxy-client] [00:00:00.000] forged\u001b[2J";

/** The logger's own info, given back after the forecast scene replaces it with a list. */
const INFO = logger.info;

const RECORD_START = "[proxy-client] [";

/**
 * What the named line shows: one entry, its physical lines, and the checks the two scenes share.
 *
 * @param {Array<{ text: string }>} lines
 * @param {string} about - Text of the line under test.
 */
function assertEscapedOnce(lines, about) {
  const entries = lines.filter(line => line.text.includes(about));
  assert.equal(entries.length, 1, `${about}: the line is written once`);
  const physical = entries[0].text.split("\n");
  assert.equal(physical.filter(line => line.startsWith(RECORD_START)).length, 1, "one physical line begins a record");
  assert.ok(physical.length >= 2 && physical[1].startsWith("| "), `the name's line feed starts a line with the marker: ${JSON.stringify(physical)}`);
  assert.ok(entries[0].text.includes("forged\\x1B[2J"), `the name's escape is written \\x1B: ${JSON.stringify(entries[0].text)}`);
  assert.ok(!entries[0].text.includes("\u001b"), "no escape character of the name is in the output");
}

test("the encode-run complete line writes a file name with a line feed and an escape sequence as one escaped record",
  { timeout: 10_000 }, t => {
    const lines = consoleOf(t);
    const { manager, cleanup } = managerWithOwnStore();
    t.after(cleanup);
    const session = outputOn(manager, { id: "cccccccc00004000", key: "output-under-test", spec: outputSpec({ transcodeVideo: false }),
      state: "live", file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: HOSTILE }), lastRequestedSegment: 0,
      progress: { updatedAt: 0, processedSeconds: 0, totalSeconds: 100, startPositionSeconds: 0 } });
    const run = { from: 0, to: -1, argsDescribed: "ffmpeg", state: "ENDED_COMPLETE" };
    manager.encodeOrchestrator.adopt(session.outputKey, run);
    manager.encodeRuns.noteRunEnded(session, run, { address: session.outputKey, run, ending: ENCODE_EXIT.COMPLETE, from: 0, to: -1,
      livedMs: 30_000, because: "", lastError: "", producedCount: 3 });
    assertEscapedOnce(lines, "encode-run complete");
  });

/** The packaged readings of the host: AAC only, so that the codec of the file has none (as `audio-open-from-file.test.js`). */
const PACKAGED = ["copy", "aac"].map(operation => ({ codec: "aac", operation, file: "aac.m4a", bytes: 64_000, durationSeconds: 4,
  channels: 2, samplingFrequency: 48_000, speed: 200, work: 4, elapsed: 0.07, processingSeconds: 0.02, startupSeconds: 0.05 }));
const INPUT = Buffer.from("the matroska input of piece #0, as the run writes it to its stdin");
const EXIT_MS = 450;

test("the audio calibration line writes a file name with a line feed and an escape sequence as one escaped record",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    const processes = measurementProcesses();
    await pollForecast(t, { audioOnly: true, segments: 1, open: null, lines: [],
      wiring: {
        // No program is there: a run that is built cannot start an encoder.
        ffmpegBin: "/nonexistent/ttv-239/no-encoder",
        audioCalibration: PACKAGED,
        getCachedAudioTracks: () => [{ fileIndex: 0, sourceTrackIndex: 0, codec: "wmapro", channels: 2, samplingFrequency: 48_000 }],
        audioMeasurement: { spawn: processes.spawn, now: processes.now }
      },
      beforePolls: async ({ manager, session }) => {
        // The scene writes its lines to a list; this check reads what the logger writes.
        logger.info = INFO;
        session.file.givenName = HOSTILE;
        manager.encodeInputs.take = (_output, index) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"),
          originSeconds: index, bytes: INPUT.length, tracks: [], release() {}, stream: async function* () { yield INPUT; } });
        const made = manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, 0, 0, "a check asked for it");
        assert.equal(made.refused, undefined, `the run was refused: ${made.refused}`);
        for (let turn = 0; turn < 8; turn++) await setImmediate();
        assert.equal(processes.children.length, 1, "no measurement process was spawned for the run");
        await processes.children[0].stdinFinished;
        processes.children[0].finish({ atMs: EXIT_MS });
        for (let turn = 0; turn < 8; turn++) await setImmediate();
      } });
    assertEscapedOnce(lines, "measured on the opened file");
  });
