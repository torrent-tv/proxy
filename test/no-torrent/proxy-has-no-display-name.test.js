/**
 * @file The proxy has no display name (torrent-tv/meta#538, AC-2): the command
 * line offers no `--name` option and no `clientName` is kept in the command line
 * or the tunnel client.
 *
 * Reads the raw source text as the acceptance grep does; the command line is
 * never imported or started here.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { sourceOf } from "./helpers/source-text.js";

const OPTION = /--name\b/;

test("the command line declares no --name option", { todo: "AC-2" }, () => {
  assert.equal(OPTION.test(sourceOf(path.join("bin", "cli.js"))), false);
});

test("the command line and the tunnel client keep no clientName", { todo: "AC-2" }, () => {
  for (const file of [path.join("bin", "cli.js"), path.join("services", "transport", "tunnel-client.js")]) {
    assert.equal(sourceOf(file).includes("clientName"), false, `${file} still names clientName`);
  }
});

test("the README options table lists no --name", { todo: "AC-2" }, () => {
  assert.equal(OPTION.test(sourceOf("README.md")), false);
});
