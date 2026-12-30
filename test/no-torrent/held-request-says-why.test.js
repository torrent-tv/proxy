/**
 * @file A held request for a session file says what it waits for
 * (torrent-tv/meta#500).
 *
 * On the Home Assistant host (2026-12-14) two requests for a picture's
 * `init.mp4` and `segment-00000.mp4` were held for six minutes and the log said
 * nothing about them. A request that is not answered at once logs, when its
 * wait begins and each time the reason it waits changes, one line naming the
 * state that keeps it; repeated wake-ups with the same state add nothing.
 *
 * The real `SegmentServing` and `waitForSessionFile` run over a manager wired
 * as production wires it; no encoder exists, a run is a value.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { logger } from "../../utils/logger.js";
import { waitForSessionFile } from "../../services/server/transcode-session-files.js";
import { fakeProcess, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

const SESSION_ID = "4444444455556666";
const KEY = "held-why:fmt=fmp4:grid=uniform:video-only:v=0/copy";
const VIEWER = "viewer-a";
const WAITS = new RegExp(`^\\[hold\\] segment-00003\\.mp4 of ${SESSION_ID} for ${VIEWER} waits: (\\S.*)$`);

/**
 * One output with nothing on disk, a viewer on it, and the log kept.
 *
 * @param {object} t - The test context.
 */
function outputWithNothingMade(t) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true });
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const session = outputOn(manager, {
    id: SESSION_ID,
    key: KEY,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "uniform" })
  });
  manager.viewers.of(session, VIEWER).moveTo(0);

  /** The reasons said so far, in the order they were said. */
  const reasons = () => lines.map((line) => WAITS.exec(line)?.[1]).filter(Boolean);

  // Each time the held request asks the serving for its file, and the moment
  // that ask has been answered and the request has gone back to waiting: every
  // continuation of a settled fake runs before the next turn of the loop. The
  // asks are not counted by a check: the store watches the output's directory,
  // and the system may tell it late that the directory was made, which wakes
  // the request once more.
  let begun = 0;
  let answered = 0;
  const watchers = new Set();
  const getFileStream = manager.serving.getFileStream.bind(manager.serving);
  manager.serving.getFileStream = async (...args) => {
    const ask = begun += 1;
    try {
      return await getFileStream(...args);
    } finally {
      setImmediate(() => {
        answered = ask;
        for (const watcher of [...watchers]) watcher();
      });
    }
  };
  /** Resolves once an ask later than this one has been answered and the request is waiting again. */
  const untilWaiting = (after = 0) => new Promise((resolve) => {
    const check = () => {
      if (answered > after) { watchers.delete(check); resolve(); }
    };
    watchers.add(check);
    check();
  });
  /** Wakes the held request, and resolves once it has asked again since and is waiting. */
  const wake = () => {
    const before = begun;
    manager.serving.invalidateWaits(session);
    return untilWaiting(before);
  };
  return { manager, session, lines, reasons, untilWaiting, wake };
}

/** Holds a request for segment #3 until `leave` is called. */
function holdSegment(manager) {
  let leave;
  const until = new Promise((resolve) => { leave = resolve; });
  const held = waitForSessionFile(manager.serving, SESSION_ID, "segment-00003.mp4", { until, consumerId: VIEWER });
  return { held, leave };
}

test("a request for a segment nobody is making logs one line naming that state when its wait begins", { timeout: 10_000 }, async (t) => {
  const { manager, reasons, untilWaiting } = outputWithNothingMade(t);
  const { held, leave } = holdSegment(manager);

  await untilWaiting();

  assert.equal(reasons().length, 1);
  leave();
  assert.equal((await held).kind, "cancelled");
});

test("a held request woken again with the same state logs nothing more", { timeout: 10_000 }, async (t) => {
  const { manager, reasons, untilWaiting, wake } = outputWithNothingMade(t);
  const { held, leave } = holdSegment(manager);
  await untilWaiting();
  assert.equal(reasons().length, 1, "the state is said when the wait begins");

  // Two wake-ups that change nothing; each makes the request ask again.
  await wake();
  await wake();

  assert.equal(reasons().length, 1, "the state is said once");
  leave();
  await held;
});

test("a held request logs a new line when the reason it waits changes, and not again while that reason stands", { timeout: 10_000 }, async (t) => {
  const { manager, session, reasons, untilWaiting, wake } = outputWithNothingMade(t);
  const { held, leave } = holdSegment(manager);
  await untilWaiting();
  assert.equal(reasons().length, 1);

  // An encoder now covers the segment, which is a different state to wait in.
  const encoder = fakeProcess();
  manager.encodeOrchestrator.adopt(KEY, startRunOn(session, { from: 3, to: 4, process: encoder }));
  await wake();

  assert.equal(reasons().length, 2);
  assert.notEqual(reasons()[1], reasons()[0], "the second line names the new state");
  await wake();
  assert.equal(reasons().length, 2, "and nothing more while that state stands");
  leave();
  await held;
  encoder.exit(0);
});

test("a consumer id with a line break is written escaped in the waits line", { timeout: 10_000 }, async (t) => {
  const { manager, lines, untilWaiting } = outputWithNothingMade(t);
  const consumerId = "viewer-a\nforged line\u0007";
  let leave;
  const until = new Promise((resolve) => { leave = resolve; });
  const held = waitForSessionFile(manager.serving, SESSION_ID, "segment-00003.mp4", { until, consumerId });

  await untilWaiting();

  const said = lines.filter((line) => line.includes("waits:"));
  assert.equal(said.length, 1, "the log keeps one line for the event");
  assert.equal(said[0].includes("\n"), false, "no raw line break");
  assert.equal(said[0].includes("\u0007"), false, "no raw control character");
  assert.ok(said[0].includes(`for ${JSON.stringify(consumerId).slice(1, -1)} waits: `), said[0]);
  leave();
  await held;
});

test("a held answer that gives no reason writes no waits line", { timeout: 10_000 }, async (t) => {
  const { manager, lines } = outputWithNothingMade(t);
  let looked;
  const asked = new Promise((resolve) => { looked = resolve; });
  manager.serving.getFileStream = async () => { looked(); return { kind: "warming-up" }; };
  const { held, leave } = holdSegment(manager);

  await asked;
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(lines.filter((line) => line.startsWith("[hold] ")), []);
  leave();
  await held;
});

test("a held request that names no viewer is logged as an unnamed viewer's", { timeout: 10_000 }, async (t) => {
  const { manager, lines, untilWaiting } = outputWithNothingMade(t);
  let leave;
  const until = new Promise((resolve) => { leave = resolve; });
  const held = waitForSessionFile(manager.serving, SESSION_ID, "segment-00003.mp4", { until });

  await untilWaiting();

  const said = lines.filter((line) => line.startsWith("[hold] "));
  assert.equal(said.length, 1);
  assert.ok(said[0].startsWith(`[hold] segment-00003.mp4 of ${SESSION_ID} for an unnamed viewer waits: `), said[0]);
  leave();
  await held;
});
