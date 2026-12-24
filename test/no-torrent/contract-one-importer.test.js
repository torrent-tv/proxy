/**
 * @file Only `contract/replica.js` imports TinyBase (torrent-tv/meta#574,
 * constraint 2; OpenSpec change `message-contract`, "One file imports
 * TinyBase"). `test/` is left out: a check builds hostile peers with it.
 *
 * Reads the files git knows; runs none of them.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { codeOf, sourceOf } from "./helpers/source-text.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TINYBASE = /(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]tinybase(?:\/[^"'`]*)?["'`]/;

const importsTinybase = (source) => TINYBASE.test(codeOf(source));

test("the search finds each way to import tinybase, and no other package or comment", () => {
  for (const source of ['import { createStore } from "tinybase";', "import * as sync from 'tinybase/synchronizers';", 'import "tinybase";',
    'const { createStore } = await import("tinybase/store");', 'const tinybase = require("tinybase");', 'export * from "tinybase/mergeable-store";',
    'import {\n  createStore\n} from\n  "tinybase";']) {
    assert.equal(importsTinybase(source), true, source);
  }
  for (const source of ['import { x } from "tinybase-extra";', 'import { x } from "./tinybase/store.js";', '// import { x } from "tinybase";', 'const name = "tinybase";']) {
    assert.equal(importsTinybase(source), false, source);
  }
});

test("contract/replica.js is the only file outside test/ that imports tinybase", () => {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", "--", "*.js", "*.mjs", "*.cjs"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.split("\0").filter((file) => file !== "" && !file.startsWith("test/"));
  assert.ok(files.includes("server.js"), "the list holds the proxy's files");
  assert.deepEqual(files.filter((file) => importsTinybase(sourceOf(file))), ["contract/replica.js"]);
});
