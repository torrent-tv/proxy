/**
 * @file The AsyncAPI document of the message contract, the validators generated
 * from it and the package that carries them (torrent-tv/meta#574, AC 2.1).
 *
 * Reads files, runs the generator in a copy under the system temp directory and
 * asks npm what it would pack. No network, no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import Ajv from "ajv";

import { EVENTS, PREFIX, SYNC_TYPES } from "./helpers/contract-events.js";
import { CACHE, FROM_MAIN, FROM_TORRENT, PAGE, pageKeyOf } from "./helpers/inside-events.js";
import { eventsSentBy } from "./helpers/contract-senders.js";
import { jsFilesUnder, sourceOf } from "./helpers/source-text.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GENERATOR = "scripts/build-contract-validators.mjs";
/** A backstop only: the generator and npm end by themselves. */
const BOUND_MS = 60_000;

/** What a pointer of the document leads to, or undefined. */
const at = (document, pointer) => pointer.slice(2).split("/").map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~"))
  .reduce((inner, key) => (inner !== null && typeof inner === "object" && Object.hasOwn(inner, key) ? inner[key] : undefined), document);

/** Every message of the document, in its components and its channels, with a reference followed: `[key, message]`. */
function messagesOf(document) {
  const resolved = (entry) => (entry.$ref ? resolved(at(document, entry.$ref)) : entry);
  return [document.components ?? {}, ...Object.values(document.channels ?? {})]
    .flatMap(({ messages = {} }) => Object.entries(messages))
    .map(([key, message]) => [key, resolved(message)]);
}

/** The errors of a document against the schema that the AsyncAPI project publishes for 3.1.0. */
function publishedSchemaErrors() {
  const schema = JSON.parse(sourceOf("node_modules/@asyncapi/specs/schemas/3.1.0.json"));
  // The schema brings its own copy of JSON Schema draft 07, under the same id as the one of Ajv.
  const check = new Ajv({ allErrors: true, meta: false, strict: false, validateFormats: false, validateSchema: false }).compile(schema);
  return (document) => (check(document) ? [] : check.errors.map(({ instancePath, message }) => `${instancePath}: ${message}`));
}

/** Every `$ref` of a document that leads to no place in it. */
function openReferences(document) {
  const open = [];
  const walk = (value) => {
    if (value === null || typeof value !== "object") return;
    if (Object.hasOwn(value, "$ref") && !(String(value.$ref).startsWith("#/") && at(document, value.$ref) !== undefined)) open.push(value.$ref);
    Object.values(value).forEach(walk);
  };
  walk(document);
  return open;
}

test("contract/asyncapi.json is valid against the published schema of AsyncAPI 3.1.0", () => {
  const errorsOf = publishedSchemaErrors();
  const document = JSON.parse(sourceOf("contract/asyncapi.json"));
  assert.deepEqual(errorsOf(document), []);
  assert.notDeepEqual(errorsOf({ ...document, asyncapi: "3.0.0" }), [], "the check refuses another version");
  assert.notDeepEqual(errorsOf({ ...document, info: undefined }), [], "and a document without its info");
});

test("every reference of contract/asyncapi.json leads to a place in it", () => {
  const document = JSON.parse(sourceOf("contract/asyncapi.json"));
  assert.deepEqual(openReferences(document), []);
  const open = ["#/components/schemas/none", "#/components/schemas/constructor", "other.json#/components", "#components"];
  assert.deepEqual(openReferences({ ...document, added: open.map(($ref) => ({ $ref })) }), open, "the search finds each open one");
});

test("every type of the design and every type the code sends is a message of the document", () => {
  const messages = messagesOf(JSON.parse(sourceOf("contract/asyncapi.json")));
  // An event of the page is not in an envelope and keeps the name that the page gives it.
  const pageNames = new Map(Object.keys(PAGE).map((name) => [pageKeyOf(name), name]));
  assert.deepEqual(messages.map(([key, { name }]) => [key, name]), messages.map(([key]) => [key, pageNames.get(key) ?? PREFIX + key]),
    "the key is the type without the prefix, the name the whole type");
  const held = new Set(messages.map(([key]) => key));
  const threads = [...Object.keys(FROM_MAIN), ...Object.keys(FROM_TORRENT)].map((kind) => `thread.${kind}`);
  assert.deepEqual([...Object.keys(EVENTS), ...SYNC_TYPES, ...threads, ...Object.keys(CACHE), ...pageNames.keys()].filter((type) => !held.has(type)), []);
  for (const file of [...jsFilesUnder("services"), ...jsFilesUnder("bin")]) {
    const { types, problems } = eventsSentBy(sourceOf(file));
    assert.deepEqual(problems, [], file);
    assert.deepEqual(types.filter((type) => !held.has(type)), [], file);
  }
});

test("the search for sent types reads literal types and refuses what hides one", () => {
  const head = 'import { read, write } from "../../contract/envelope.js";\n';
  assert.deepEqual(eventsSentBy(`${head}channel.send(write("link.probe", source, {}).text); // write(type)\nstream.write(bytes);`),
    { sends: true, types: ["link.probe"], problems: [] });
  assert.deepEqual(eventsSentBy(`${head}write(\n  'link.echo',\n  source, {});`).types, ["link.echo"]);
  for (const hidden of [`${head}write(type, source, {});`, `${head}write(\`link.\${kind}\`, source, {});`, `${head}write("link." + kind, source, {});`,
    'import { write as put } from "../../contract/envelope.js";\nput("link.ping");',
    'import * as contract from "../../contract/envelope.js";\ncontract.write("link.ping");',
    'const { write } = await import("../../contract/envelope.js");']) {
    assert.equal(eventsSentBy(hidden).problems.length, 1, hidden);
  }
  assert.deepEqual(eventsSentBy('import { read } from "../../contract/envelope.js";\nfile.write(bytes);'), { sends: false, types: [], problems: [] });
  assert.deepEqual(eventsSentBy("write(bytes);"), { sends: false, types: [], problems: [] });
});

/** The packages of node_modules that `names` need, themselves included. */
function closureOf(names) {
  const found = new Set();
  const visit = (name) => {
    const manifest = path.join(ROOT, "node_modules", name, "package.json");
    if (found.has(name) || !existsSync(manifest)) return;
    found.add(name);
    const { dependencies = {}, optionalDependencies = {} } = JSON.parse(readFileSync(manifest, "utf8"));
    for (const needed of [...Object.keys(dependencies), ...Object.keys(optionalDependencies)]) visit(needed);
  };
  names.forEach(visit);
  return [...found];
}

/** What the generator makes: the checks of what crosses the wire, which the page loads, and those of what stays inside a program. */
const GENERATED = ["contract/validators.js", "contract/validators-inside.js"];

test("the generator makes the committed validators, byte for byte", { timeout: 2 * BOUND_MS }, (t) => {
  const committed = GENERATED.map((file) => readFileSync(path.join(ROOT, file)));
  // A copy with the packages it needs, so that the file other checks import is never written here.
  const copy = realpathSync(mkdtempSync(path.join(tmpdir(), "contract-validators-")));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  mkdirSync(path.join(copy, "contract"));
  for (const file of [GENERATOR, "package.json", "contract/package.json", "contract/asyncapi.json"]) {
    cpSync(path.join(ROOT, file), path.join(copy, file));
  }
  const packages = [...sourceOf(GENERATOR).matchAll(/["']((?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/[^"'\s]*)?["']/g)]
    .map(([, name]) => name)
    .filter((name) => !builtinModules.includes(name));
  for (const name of closureOf(["ajv", "esbuild", ...packages])) {
    cpSync(path.join(ROOT, "node_modules", name), path.join(copy, "node_modules", name), { recursive: true });
  }

  const run = spawnSync(process.execPath, [GENERATOR], { cwd: copy, encoding: "utf8", timeout: BOUND_MS });

  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  GENERATED.forEach((file, index) => {
    assert.ok(readFileSync(path.join(copy, file)).equals(committed[index]), `${file} is not what the generator makes of contract/asyncapi.json`);
  });
});

test("contract/validators.js imports nothing", async () => {
  const source = sourceOf("contract/validators.js");
  assert.doesNotMatch(source, /(?:^|[;\n}])\s*import\s*["'{*\w]|\bfrom\s*["']|\bimport\s*\(|(?<![.\w$])require\s*\(/);
  // From a data: URL neither a package nor a file beside it can be found.
  const { validateEvent, validateFact } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
  assert.equal(typeof validateEvent, "function");
  assert.equal(typeof validateFact, "function");
});

test("contract/validators-inside.js imports nothing", async () => {
  const source = sourceOf("contract/validators-inside.js");
  const { validateAnswer, validateEvent } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
  assert.equal(typeof validateAnswer, "function");
  assert.equal(typeof validateEvent, "function");
});

/** The files npm would put into the package of `directory`. */
function packed(directory) {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: path.join(ROOT, directory), encoding: "utf8", timeout: BOUND_MS });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  const [entry] = Array.isArray(result) ? result : Object.values(result);
  return entry.files.map((file) => file.path).sort();
}

const SHIPPED = ["LICENSE", "actual-trace.js", "asyncapi.json", "bounds.js", "delivery-trace-replay.js", "delivery-trace.js", "envelope.js", "forecast-prediction-attribution.js", "forecast-prediction-binding.js", "forecast-prediction-frame.js", "forecast-prediction-index.js", "forecast-prediction-record.js", "forecast-prediction-replay.js", "inside.js", "opening-trace-replay.js", "problem.js", "replica.js", "validators-inside.js", "validators.js"];

test("the contract's package holds its files and the license, and the proxy's holds the same and nothing more of contract/", { timeout: 2 * BOUND_MS }, () => {
  assert.deepEqual(packed("contract"), [...SHIPPED, "package.json"].sort());
  assert.deepEqual(packed(".").filter((file) => file.startsWith("contract/")), SHIPPED.map((file) => `contract/${file}`).sort());
});

test("the contract's package names what the design fixes", () => {
  const manifest = JSON.parse(sourceOf("contract/package.json"));
  assert.equal(manifest.name, "@torrent-tv/contract");
  assert.equal(manifest.type, "module");
  assert.equal(manifest.license, "UNLICENSED");
  assert.equal(manifest.publishConfig.access, "public");
  assert.deepEqual(manifest.repository, { type: "git", url: "git+https://github.com/torrent-tv/proxy.git", directory: "contract" });
  assert.deepEqual(manifest.dependencies, { tinybase: "10.1.0" });
  assert.deepEqual(manifest.exports, {
    "./actual-trace.js": "./actual-trace.js",
    "./asyncapi.json": "./asyncapi.json",
    "./bounds.js": "./bounds.js",
    "./delivery-trace-replay.js": "./delivery-trace-replay.js",
    "./delivery-trace.js": "./delivery-trace.js",
    "./envelope.js": "./envelope.js",
    "./forecast-prediction-replay.js": "./forecast-prediction-replay.js",
    "./inside.js": "./inside.js",
    "./opening-trace-replay.js": "./opening-trace-replay.js",
    "./problem.js": "./problem.js",
    "./replica.js": "./replica.js",
    "./validators-inside.js": "./validators-inside.js",
    "./validators.js": "./validators.js"
  });
  assert.equal(JSON.parse(sourceOf("package.json")).dependencies.tinybase, "10.1.0");
});
