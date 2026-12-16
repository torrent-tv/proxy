/**
 * @file The proxy registers only through the tunnel (torrent-tv/meta#475, AC-7
 * proxy half): nothing in `bin` or `services` calls the HTTP registration route.
 *
 * Reads the raw source text, comments included, as the acceptance grep
 * `grep -rn "proxy-clients/register" bin services` does.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { jsFilesUnder, sourceOf } from "./helpers/source-text.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

test("no file under bin or services names proxy-clients/register", { todo: "AC-7" }, () => {
  const naming = [...jsFilesUnder("bin"), ...jsFilesUnder("services")]
    .filter((file) => sourceOf(file).includes("proxy-clients/register"))
    .map((file) => path.relative(ROOT, file));

  assert.deepEqual(naming, []);
});

test("the registry API client and its callers in the command line are gone", { todo: "AC-7" }, () => {
  assert.equal(existsSync(path.join(ROOT, "services/transport/registry-api.js")), false);
  // Read as text only: the command line is never imported or started here.
  const cli = sourceOf(path.join("bin", "cli.js"));
  for (const name of ["registerWithRetry", "registerClientSafe", "registrationInProgress", "registry-api"]) {
    assert.equal(cli.includes(name), false, `the command line source still names ${name}`);
  }
});
