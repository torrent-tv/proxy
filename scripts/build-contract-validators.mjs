// Makes contract/validators.js and contract/validators-inside.js from contract/asyncapi.json:
// `node scripts/build-contract-validators.mjs`. Ajv writes one function for each event and each fact, esbuild puts them
// and the parts of Ajv they call into files without imports, so that page, server and proxy load the same ones and none
// of them needs Ajv. The messages that stay inside a program have a file of their own, because the page loads
// validators.js on every visit. Run it after every change of the document:
// test/no-torrent/contract-document.test.js compares.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { build } from "esbuild";

/** The channels whose messages never leave a program: validators-inside.js checks their events. */
const INSIDE_CHANNELS = ["torrentThread", "cacheWorker", "page"];

const root = fileURLToPath(new URL("..", import.meta.url));
const { components: { messages, schemas }, ...head } = JSON.parse(readFileSync(`${root}contract/asyncapi.json`, "utf8"));
const inside = new Set(INSIDE_CHANNELS.flatMap((channel) => Object.keys(head.channels[channel].messages)));
const table = (entries) => `{ __proto__: null, ${entries.map(([name, value]) => `${JSON.stringify(name)}: ${value}`).join(", ")} }`;

/** The validating functions of one file. */
function createChecks(options = {}) {
  // The document as Ajv takes it: only the parts that hold schemas, under one id.
  const ajv = new Ajv({ allErrors: false, messages: false, allowUnionTypes: true, code: { source: true, esm: true }, ...options });
  ajv.addVocabulary(["components"]);
  ajv.addSchema({ $id: "contract", components: { messages, schemas } }, undefined, undefined, false);
  /** Exported name of each validating function, by the pointer of its schema. */
  const names = new Map();
  return {
    of(...keys) {
      const pointer = `contract#/${keys.map((key) => encodeURIComponent(key.replaceAll("~", "~0").replaceAll("/", "~1"))).join("/")}`;
      if (!names.has(pointer)) {
        names.set(pointer, `check${names.size}`);
        ajv.addSchema({ $ref: pointer }, names.get(pointer));
      }
      return names.get(pointer);
    },
    // Ajv exports each function, and takes the length of a text in code points from a CommonJS file of its own.
    code: () => standaloneCode(ajv, Object.fromEntries([...names.values()].map((name) => [name, name])))
      .replaceAll("export const ", "const ")
      .replaceAll('require("ajv/dist/runtime/ucs2length").default', "(text) => [...text].length")
  };
}
const eventsOf = (checks, types) => table(types.map((type) => [type, checks.of("components", "messages", type, "payload")]));

const wire = createChecks();
const wireEvents = eventsOf(wire, Object.keys(messages).filter((type) => !inside.has(type)));
const facts = Object.keys(messages).filter((type) => type.endsWith(".sync")).map((type) => [type, table([
  ...Object.keys(schemas[`${type}.values`]?.properties ?? {})
    .map((fact) => [fact, wire.of("components", "schemas", `${type}.values`, "properties", fact)]),
  ...Object.keys(schemas[`${type}.tables`]?.properties ?? {})
    .map((name) => [`${name}/`, wire.of("components", "schemas", `${type}.tables`, "properties", name, "additionalProperties")])
])]);

// An event that is an object, not JSON text, carries Infinity and NaN too: the deadline of what no instant ends, and
// the length of a film that is not known yet.
const own = createChecks({ strictNumbers: false });
const ownEvents = eventsOf(own, [...inside]);
const answers = Object.keys(schemas["thread.result.answers"].properties)
  .map((kind) => [kind, own.of("components", "schemas", "thread.result.answers", "properties", kind)]);

const reading = `
/** The first error, with the pointer of the field itself: Ajv names the object that lacks a field or has one too many. */
function firstError(check, value) {
  if (check(value)) return null;
  const { instancePath, keyword, params } = check.errors[0];
  const field = params.missingProperty ?? params.additionalProperty;
  return {
    path: field === undefined ? instancePath : instancePath + "/" + field.replaceAll("~", "~0").replaceAll("/", "~1"),
    keyword
  };
}

/** @returns {{ path: string, keyword: string } | null} The first error of a whole event, or null. */
export function validateEvent(name, event) {
  const check = EVENTS[name];
  return check ? firstError(check, event) : { path: "/type", keyword: "enum" };
}
`;

/** What each file holds, before esbuild. */
const files = {
  "validators.js": `${wire.code()}
const EVENTS = ${wireEvents};
const FACTS = ${table(facts)};
${reading}
/**
 * A value by its name, or a row by its table's name and a slash ("cues/"). A name that the store's type
 * does not have is an additional property with an empty path.
 * @returns {{ path: string, keyword: string } | null} The first error, or null.
 */
export function validateFact(type, fact, value) {
  const check = FACTS[type]?.[fact];
  return check ? firstError(check, value) : { path: "", keyword: "additionalProperties" };
}
`,
  "validators-inside.js": `${own.code()}
const EVENTS = ${ownEvents};
const ANSWERS = ${table(answers)};
${reading}
/**
 * The data.result of a thread.result, by the kind of the question it answers, without "thread.".
 * @returns {{ path: string, keyword: string } | null} The first error, or null.
 */
export function validateAnswer(kind, answer) {
  const check = ANSWERS[kind];
  return check ? firstError(check, answer) : { path: "", keyword: "enum" };
}
`
};

const { version, license } = JSON.parse(readFileSync(`${root}node_modules/ajv/package.json`, "utf8"));
for (const [file, source] of Object.entries(files)) {
  const { outputFiles: [{ contents }] } = await build({
    stdin: { contents: source, resolveDir: root, sourcefile: "contract/asyncapi.json" },
    absWorkingDir: root,
    bundle: true,
    minifySyntax: true,
    format: "esm",
    // Node and the browsers that have import maps, which the page needs anyway.
    target: "es2022",
    write: false,
    banner: {
      js: `// Generated from asyncapi.json (AsyncAPI ${head.asyncapi}) by scripts/build-contract-validators.mjs. Do not edit.\n` +
        `// Holds code of Ajv ${version}, Copyright (c) 2015-2021 Evgeny Poberezkin, ${license} license.`
    }
  });
  writeFileSync(`${root}contract/${file}`, contents);
}
