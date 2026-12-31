/**
 * @file One case of a helper run in a child process of its own, with a heap of 100 MB and a time limit, so that a check
 * of memory cannot take the memory of the test process. The child loads the guard of `support/refuse-torrent.cjs` too.
 *
 * V8 frees the buffers that `gc()` finds on another thread, after `gc()` has returned, and until then they count in
 * `process.memoryUsage().arrayBuffers` (measured on Node 24.23.0, 2026-12-31: of 200 readings straight after `gc()` of
 * 55 MB let go, 162 were more than 1 MiB above the start, and none with the flag below). The child has the sweeping done
 * within `gc()`, so what a reading shows is what is held.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUARD = path.join(HERE, "..", "support", "refuse-torrent.cjs");
/** Chosen: the time a child process is given. The longest case took 0.8 s on a Mac (2026-12-30). */
const CHILD_TIMEOUT_MS = 20_000;

/**
 * @param {string} file - The helper, a file of this folder.
 * @param {...string} args - The case and its arguments.
 * @returns {object} The JSON objects the child wrote, one to a line, merged.
 */
export function answered(file, ...args) {
  const child = spawnSync(process.execPath,
    ["--max-old-space-size=100", "--expose-gc", "--no-concurrent-array-buffer-sweeping", "--require", GUARD, path.join(HERE, file), ...args],
    { encoding: "utf8", timeout: CHILD_TIMEOUT_MS, killSignal: "SIGKILL" });
  const said = () => /^.*(?:heap out of memory|Error\b).*$/m.exec(child.stderr)?.[0] ?? child.stderr.slice(-500);
  const name = args.join(" ");
  assert.equal(child.error?.code, undefined, `${name} did not end within ${CHILD_TIMEOUT_MS} ms: ${said()}`);
  assert.equal(child.status, 0, `${name} ended with status ${child.status}, signal ${child.signal}: ${said()}`);
  return Object.assign({}, ...child.stdout.trim().split("\n").map((line) => JSON.parse(line)));
}
