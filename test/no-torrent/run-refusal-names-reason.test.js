/**
 * @file A start that could not be made says why (torrent-tv/meta#500).
 *
 * On the Home Assistant host (2026-12-14) 510 lines read "no encoder could be
 * made for #a..#b" while the copied picture was being prepared: the same words
 * covered an input that was still being read and a start that was refused for
 * good, and the comment above them called every case a refusal. A reader of the
 * log could not tell a wait from a fault.
 *
 * The orchestrator, the runs and the input owner are wired as production wires
 * them; the input owner is the fake at the edge.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { logger } from "../../utils/logger.js";
import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

// The input owner of a start still being prepared: preparation is never
// synchronous, so a first `take` answers nothing (`EncodeInputs.take`).
const preparing = {
  ...fakeEncodeInputs(),
  take: () => null,
  roadFrom: () => Number.POSITIVE_INFINITY,
  withdrawUnplaced() {}
};
const KEY = "torrent:abc:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const ADDRESS_WITHOUT_OUTPUT = "torrent:gone:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * A manager with one copied picture and one viewer waiting at its start.
 *
 * @param {object} t - The test context.
 * @param {object} options - Passed to the manager (`encodeInputs`).
 * @returns {{ manager: object, session: object, linesWith: (text: string) => string[], refusals: () => string[] }}
 */
function waitingViewer(t, options) {
  const { manager, cleanup } = managerWithOwnStore(options);
  const lines = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  }
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const session = outputOn(manager, {
    id: "aaaaaaaa00000001",
    key: KEY,
    spec: outputSpec({ transcodeVideo: false }),
    segmentCount: 5
  });
  // What this host encodes at, so the plan places a start at all: with no speed
  // measured it places none.
  manager.encodeOrchestrator.startingSpeedFor = () => 2;
  manager.viewers.of(session, "viewer-one").position = { segment: 0, seconds: 0, at: Date.now() };
  const linesWith = (text) => lines.filter((line) => line.includes(text));
  return { manager, session, linesWith, refusals: () => linesWith("no encoder could be made") };
}

test("a start whose input is still being prepared says so", { timeout: 10_000 }, (t) => {
  const { manager, refusals } = waitingViewer(t, {
    encodeInputs: preparing
  });

  manager.encodeRuns.planEncodersNow();

  const said = refusals();
  assert.ok(said.length > 0, "the refused start is said");
  for (const line of said) {
    assert.ok(line.startsWith("encode: no encoder could be made for #0..#"), line);
    assert.ok(line.endsWith(` of ${KEY}: its input is being prepared`), line);
  }
});

test("a start at a position that has failed to start repeatedly says how many times", { timeout: 10_000 }, (t) => {
  const { manager, session, refusals } = waitingViewer(t, { encodeInputs: null });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const run = { from: 0, to: -1, argsDescribed: "ffmpeg ..." };
    manager.encodeOrchestrator.adopt(KEY, run);
    manager.encodeRuns.noteRunEnded(session, run, {
      address: KEY,
      run,
      ending: ENCODE_EXIT.FAILED,
      from: 0,
      to: -1,
      livedMs: 20,
      because: "the process could not be started: spawn ffmpeg ENOENT",
      lastError: "the process could not be started: spawn ffmpeg ENOENT",
      producedCount: 0
    });
  }
  assert.equal(manager.encodeOrchestrator.mayStartAt(KEY, 0), false, "the position is refused");

  manager.encodeRuns.planEncodersNow();

  const said = refusals();
  assert.ok(said.length > 0, "the refused start is said");
  for (const line of said) {
    assert.ok(line.endsWith(` of ${KEY}: its input failed here 3 time(s)`), line);
  }
});

test("a start that fails says why in one line of the log", { timeout: 10_000 }, (t) => {
  const { manager, refusals, linesWith } = waitingViewer(t, {
    encodeInputs: { ...preparing, take() { throw new Error("spawn /path\nforged"); } }
  });

  manager.encodeRuns.planEncodersNow();

  assert.ok(refusals().length > 0, "the refused start is said");
  for (const line of refusals()) assert.ok(line.endsWith(` of ${KEY}: it could not be started: spawn /path\\u000aforged`), line);
  const failed = linesWith("could not start a run");
  assert.ok(failed.length > 0, "the failure is said");
  for (const line of failed) assert.ok(line.endsWith(` of ${KEY}: spawn /path\\u000aforged`), line);
});

test("a start for an output no session serves says no session serves it", { timeout: 10_000 }, (t) => {
  const { manager, refusals } = waitingViewer(t, { encodeInputs: preparing });
  manager.encodeOrchestrator.setSegmentCount(ADDRESS_WITHOUT_OUTPUT, 5);
  manager.encodeOrchestrator.notePriorityMap(ADDRESS_WITHOUT_OUTPUT, [
    { from: 0, to: 4, priority: 100, withinSeconds: 0, urgent: true }
  ]);

  manager.encodeOrchestrator.reconcile();

  const said = refusals().filter((line) => line.includes(ADDRESS_WITHOUT_OUTPUT));
  assert.ok(said.length > 0, "the refused start is said");
  for (const line of said) {
    assert.ok(line.endsWith(` of ${ADDRESS_WITHOUT_OUTPUT}: no session serves it`), line);
  }
});

test("a start whose input is terminal names the failure and not a preparation", { timeout: 10_000 }, (t) => {
  const reason = "source-input-exceeds-memory-capacity";
  const { manager, refusals } = waitingViewer(t, {
    encodeInputs: { ...preparing, failureOf: () => ({ kind: "terminal", reason, bytes: 9, capacity: 1 }) }
  });

  manager.encodeRuns.planEncodersNow();

  const said = refusals();
  assert.ok(said.length > 0, "the refused start is said");
  for (const line of said) {
    assert.ok(line.endsWith(` of ${KEY}: its input failed: ${reason}`), line);
    assert.equal(line.includes("being prepared"), false, line);
  }
});
