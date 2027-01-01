/**
 * @file `scripts/install-native.sh` ships in the npm package with LF line
 * endings and the executable bit (torrent-tv/meta#302, design Decision 2: AC-3).
 * The other shipped scripts are the opening, delivery and forecast trace
 * replayers and the offline first-frame trace checker, with their private modules.
 *
 * The add-on installs the proxy from npm and runs the script from the
 * installed package, so the package must carry it. `package.json` and the
 * script are read as text; git is asked for the mode it records.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { sourceOf } from "./helpers/source-text.js";

const PROXY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = "scripts/install-native.sh";
const PUBLISHED_SCRIPTS = [
  SCRIPT,
  "scripts/replay-opening-trace.mjs",
  "scripts/replay-delivery-trace.mjs",
  "scripts/replay-forecast-predictions.mjs",
  "scripts/forecast-prediction-input.mjs",
  "scripts/check-first-frame-trace.mjs",
  "scripts/first-frame-trace/action.js",
  "scripts/first-frame-trace/activation.js",
  "scripts/first-frame-trace/chunk-dependencies.js",
  "scripts/first-frame-trace/chunked-audit.js",
  "scripts/first-frame-trace/coverage.js",
  "scripts/first-frame-trace/evidence.js",
  "scripts/first-frame-trace/indexed-admission.js",
  "scripts/first-frame-trace/indexed-admission-proofs.js",
  "scripts/first-frame-trace/indexed-admission-remote.js",
  "scripts/first-frame-trace/intake.js",
  "scripts/first-frame-trace/inventory.js",
  "scripts/first-frame-trace/operations.js",
  "scripts/first-frame-trace/physical-graph.js",
  "scripts/first-frame-trace/physical-utils.js",
  "scripts/first-frame-trace/physical-work.js",
  "scripts/first-frame-trace/physical.js",
  "scripts/first-frame-trace/report.js",
];
/** The files of the message contract, each by its name and never their folder (torrent-tv/meta#574). */
const CONTRACT = ["contract/LICENSE", "contract/actual-trace.js", "contract/asyncapi.json", "contract/bounds.js", "contract/delivery-trace-replay.js", "contract/delivery-trace.js", "contract/envelope.js", "contract/forecast-prediction-attribution.js", "contract/forecast-prediction-binding.js", "contract/forecast-prediction-frame.js", "contract/forecast-prediction-index.js", "contract/forecast-prediction-record.js", "contract/forecast-prediction-replay.js", "contract/inside.js", "contract/opening-trace-replay.js", "contract/problem.js", "contract/replica.js", "contract/validators-inside.js", "contract/validators.js"];
const RUNTIME = ["assets/", "bin/", "routes/", "services/", "store/", "utils/", "server.js"];

/** @returns {string[]} */
function files() {
  return JSON.parse(sourceOf("package.json")).files;
}

/** @returns {string} */
function scriptText() {
  const file = path.join(PROXY, SCRIPT);
  assert.ok(existsSync(file), `${SCRIPT} does not exist`);
  return readFileSync(file, "latin1");
}

test("package.json files lists scripts/install-native.sh", () => {
  assert.ok(files().includes(SCRIPT), `files: ${JSON.stringify(files())}`);
});

test("files lists only the runtime entries and the named contract and script files", () => {
  const entries = files();
  assert.deepEqual([...entries].sort(), [...RUNTIME, ...CONTRACT, ...PUBLISHED_SCRIPTS].sort(), `files: ${JSON.stringify(entries)}`);
});

test("files names the installer, three replayers and their helper and checker files without script directories or globs", () => {
  const scripts = files().filter((entry) => entry === "scripts" || entry.startsWith("scripts/"));
  assert.deepEqual(scripts.sort(), [...PUBLISHED_SCRIPTS].sort(), `files: ${JSON.stringify(files())}`);
  const manifest = JSON.parse(sourceOf("package.json"));
  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.ok(!Object.hasOwn(manifest.scripts, hook), `unexpected installation lifecycle script: ${hook}`);
  }
});

test("the script has LF line endings", () => {
  assert.equal(scriptText().includes("\r"), false, `${SCRIPT} holds a CR byte`);
});

test("git records the script as executable", () => {
  const result = spawnSync("git", ["ls-files", "-s", "--", SCRIPT], { cwd: PROXY, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^100755 /, `git ls-files -s: ${JSON.stringify(result.stdout)}`);
});

test("the script calls npm and node by name only, never by an absolute path", () => {
  const code = scriptText()
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
  assert.doesNotMatch(code, /\/(npm|node)(?=[\s"';)|&]|$)/m, `${SCRIPT} names npm or node by a path`);
});
