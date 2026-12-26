/**
 * @file The runs the machine's reading is given by the wiring
 * (torrent-tv/meta#263): every run `EncodeRuns.runsOf` names, a run told to
 * stop included, not the live ones alone.
 *
 * The seam is the real wiring (`wireOutputs`): the real `HostLoad`,
 * `EncodeRuns` and `EncodeOrchestrator`, the run a recorder handed to the
 * orchestrator. No process is started, and `/proc` is answered by the check.
 */

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";

import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";

test("the machine's reading asks for the counter of a run told to stop that the encoders' owner names", async (t) => {
  const asked = [];
  const read = fs.readFile;
  t.mock.method(fs, "readFile", async (path, ...rest) => {
    if (!String(path).startsWith("/proc/")) return read(path, ...rest);
    asked.push(String(path));
    throw Object.assign(new Error("no such process"), { code: "ENOENT" });
  });
  t.mock.method(childProcess, "spawn", () => assert.fail("a process was started"));
  syncBuiltinESMExports();
  const { manager, cleanup } = managerWithOwnStore({ planless: true, ffmpegBin: "" });
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    cleanup();
  });
  const session = outputOn(manager, { id: "2630000000000001", key: "stopping-run-key" });
  manager.encodeOrchestrator.adopt(session.outputKey, {
    from: 0, to: 4, head: 0, speedX: 1, startedAt: Date.now(),
    isAlive: false, isStopping: true, process: { pid: 4242 },
    stop() {}
  });
  assert.deepEqual(manager.encodeRuns.liveRunsOf(session), []);

  await manager.hostLoad.reportHostLoad();

  assert.ok(asked.includes("/proc/4242/stat"), asked.join(", "));
});
