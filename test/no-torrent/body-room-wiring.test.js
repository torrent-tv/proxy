/**
 * @file One `BodyRoom` judges the bodies of both ways in, and no fixed size does (torrent-tv/meta#588, OpenSpec change
 * `body-by-free-memory`, sections 2 to 5 of its design). The sources are read as text: nothing is started.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";

const server = codeOf(sourceOf("server.js"));
const entry = codeOf(sourceOf(path.join("bin", "cli.js")));

/** The text between the brackets of the only call of `name`. */
function argumentsOf(code, name) {
  const calls = code.split(`${name}(`);
  assert.equal(calls.length, 2, `one call of ${name}`);
  let depth = 1;
  const end = calls[1].split("").findIndex((character) => {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    return depth === 0;
  });
  return calls[1].slice(0, end);
}

test("the entry point makes one room over the free memory and hands it to the server and to the data channels", () => {
    assert.match(argumentsOf(entry, "new BodyRoom"), /\bfreeBytes: availableMemoryBytes\b/);
    assert.match(entry, /\bconst bodyRoom = new BodyRoom\(/);
    for (const call of ["startProxyServer", "createDataChannelHandler"]) {
      assert.match(argumentsOf(entry, call), /[,{]\s*bodyRoom\s*(?:,|\})/, call);
    }
    const others = [...jsFilesUnder("services"), ...jsFilesUnder("routes"), ...jsFilesUnder("store")].map(sourceOf);
    assert.equal([server, ...others].some((source) => codeOf(source).includes("new BodyRoom(")), false);
  });

test("the server hands the room to the registry of sources and to the hook of direct requests, after CORS", () => {
    assert.match(argumentsOf(server, "createSourceRegistry"), /\{\s*bodyRoom\s*\}/);
    assert.match(argumentsOf(server, "installDirectBodyRoom"), /^app, \{\s*bodyRoom\s*\}/);
    const order = ["fastifyCors,", "installForwardedResponseLog(", "installDirectBodyRoom("].map((call) => server.indexOf(call));
    assert.deepEqual(order, order.toSorted((a, b) => a - b));
  });

test("the server's own limit is the longest string of the runtime", () => {
  assert.match(server, /\bbodyLimit: constants\.MAX_STRING_LENGTH\b/);
  assert.match(server, /import \{[^}]*\bconstants\b[^}]*\} from "node:buffer"/);
});

test("no module of the transport or the server holds a fixed size for a body", () => {
  const holding = jsFilesUnder("services").filter((file) => sourceOf(file).includes("MAX_REQUEST_BODY_BYTES"));
  assert.deepEqual(holding, []);
});
