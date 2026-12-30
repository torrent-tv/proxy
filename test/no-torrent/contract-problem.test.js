/**
 * @file The one form of an error answer, RFC 9457, and its reading (torrent-tv/meta#574, AC 6; OpenSpec change
 * `problem-details`): `problem`, `readProblem` and `PROBLEMS` of `contract/problem.js`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { codeOf, sourceOf } from "./helpers/source-text.js";

const MODULE = "contract/problem.js";
const JSON_TYPE = "application/problem+json";

/** The names, as the readers of the page compare them. */
const NAMES = {
  "assignment-lost": "The output of this part has gone",
  "no-capacity": "This proxy has no capacity for this now",
  "output-unavailable": "No output suits this viewer"
};

/** The phrases of RFC 9110 and RFC 6585 for the statuses of an error. */
const PHRASES = {
  400: "Bad Request", 401: "Unauthorized", 402: "Payment Required", 403: "Forbidden", 404: "Not Found",
  405: "Method Not Allowed", 406: "Not Acceptable", 407: "Proxy Authentication Required", 408: "Request Timeout",
  409: "Conflict", 410: "Gone", 411: "Length Required", 412: "Precondition Failed", 413: "Content Too Large",
  414: "URI Too Long", 415: "Unsupported Media Type", 416: "Range Not Satisfiable", 417: "Expectation Failed",
  421: "Misdirected Request", 422: "Unprocessable Content", 426: "Upgrade Required", 428: "Precondition Required",
  429: "Too Many Requests", 431: "Request Header Fields Too Large", 500: "Internal Server Error",
  501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
  505: "HTTP Version Not Supported", 511: "Network Authentication Required"
};

const contract = () => import(`../../${MODULE}`).catch((error) => {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  assert.fail(`${MODULE} is not there: no error answer has one form`);
});

/** As it is on the wire: a member that is undefined is not there. */
const sent = (body) => JSON.parse(JSON.stringify(body));
const typeOf = (name) => `tag:webauth.courses,2026:${name}`;

test("a problem without a name is about:blank with the phrase of its status", async () => {
  const { problem } = await contract();
  for (const [status, title] of Object.entries(PHRASES)) {
    assert.deepEqual(sent(problem(Number(status), { detail: "Why." })),
      { type: "about:blank", title, status: Number(status), detail: "Why." });
  }
});

test("a status without a phrase has the title of the first of its class", async () => {
  const { problem } = await contract();
  assert.deepEqual([499, 520, 599].map((status) => problem(status, {}).title),
    ["Bad Request", "Internal Server Error", "Internal Server Error"]);
});

test("a problem without details has no detail", async () => {
  const { problem } = await contract();
  assert.deepEqual(problem(404), { type: "about:blank", title: "Not Found", status: 404 });
});

test("a named problem has the type and the title of its name, its detail, then the further members", async () => {
  const { problem } = await contract();
  for (const [name, title] of Object.entries(NAMES)) {
    const body = problem(409, { type: name, detail: "Why.", reason: "memory", figures: null, canRetry: false });
    assert.equal(JSON.stringify(body), JSON.stringify({ type: typeOf(name), title, status: 409, detail: "Why.",
      reason: "memory", figures: null, canRetry: false }));
  }
});

test("a further member does not replace the title or the status", async () => {
  const { problem } = await contract();
  const { title, status } = problem(409, { type: "no-capacity", title: "Other", status: 200 });
  assert.deepEqual([title, status], [NAMES["no-capacity"], 409]);
});

test("a name that is not in the list is refused", async () => {
  const { problem } = await contract();
  for (const type of ["", "needs-ranges", "toString", "about:blank", typeOf("no-capacity")]) {
    assert.throws(() => problem(409, { type }), TypeError, type);
  }
});

test("the list holds each name with its type and title, and cannot be changed", async () => {
  const { PROBLEMS } = await contract();
  assert.deepEqual({ ...PROBLEMS },
    Object.fromEntries(Object.entries(NAMES).map(([name, title]) => [name, { type: typeOf(name), title }])));
  assert.ok(Object.isFrozen(PROBLEMS));
  for (const [name, entry] of Object.entries(PROBLEMS)) assert.ok(Object.isFrozen(entry), name);
});

test("a problem that was written is read with the same members", async () => {
  const { problem, readProblem } = await contract();
  for (const details of [
    { detail: "Why." },
    { type: "no-capacity", detail: "Why.", reason: "memory", figures: null },
    { type: "output-unavailable", detail: "Why.", reason: "slow", figures: { verdict: "does not fit" } },
    { type: "assignment-lost", reason: "gone", canRetry: false },
    { detail: "Later.", canRetry: true }
  ]) {
    const body = problem(409, details);
    assert.deepEqual(sent(readProblem(409, JSON_TYPE, JSON.stringify(body))), sent(body));
  }
});

test("the content type is read without regard to case and parameters", async () => {
  const { readProblem } = await contract();
  const text = JSON.stringify({ type: typeOf("no-capacity") });
  for (const contentType of [`${JSON_TYPE}; charset=utf-8`, `${JSON_TYPE} ;charset=utf-8`, "Application/Problem+JSON"]) {
    assert.equal(readProblem(409, contentType, text).type, typeOf("no-capacity"), contentType);
  }
});

test("a body of another type is about:blank of its status, whatever it says", async () => {
  const { readProblem } = await contract();
  const text = JSON.stringify({ type: typeOf("no-capacity"), title: "T", detail: "D", canRetry: true });
  for (const contentType of ["application/json", "text/html", `${JSON_TYPE}x`, `text/html; a=${JSON_TYPE}`, "", null, undefined, 7]) {
    assert.deepEqual(sent(readProblem(503, contentType, text)),
      { type: "about:blank", title: "Service Unavailable", status: 503 }, String(contentType));
  }
});

test("a body that is no JSON object is about:blank of its status", async () => {
  const { readProblem } = await contract();
  for (const text of ["", "<html>502 Bad Gateway</html>", "{", "null", "7", "\"text\"", "[]", "[{}]", "[".repeat(50_000), null, undefined, {}, 7]) {
    assert.deepEqual(sent(readProblem(502, JSON_TYPE, text)),
      { type: "about:blank", title: "Bad Gateway", status: 502 }, String(text).slice(0, 40));
  }
});

test("the status is that of the answer, not the one the body states", async () => {
  const { readProblem } = await contract();
  assert.equal(readProblem(409, JSON_TYPE, JSON.stringify({ status: 200 })).status, 409);
});

test("a member of another type is as if it were not there, and an unknown one is left out", async () => {
  const { readProblem } = await contract();
  const blank = { type: "about:blank", title: "Conflict", status: 409 };
  for (const wrong of [
    { type: 7, title: {}, detail: [], canRetry: "true", reason: 1, figures: "x" },
    { type: null, title: null, detail: null, canRetry: null, reason: null, figures: [1] },
    { type: "", canRetry: 0, figures: 0 },
    { error: "old", outcome: "no-capacity", code: "X", other: true }
  ]) {
    assert.deepEqual(sent(readProblem(409, JSON_TYPE, JSON.stringify(wrong))), blank, JSON.stringify(wrong));
  }
});

test("a problem without a title has that of its name, or the phrase of its status", async () => {
  const { readProblem } = await contract();
  const titleOf = (type) => readProblem(409, JSON_TYPE, JSON.stringify({ type })).title;
  assert.deepEqual([titleOf(typeOf("no-capacity")), titleOf(typeOf("other")), titleOf("toString")],
    [NAMES["no-capacity"], "Conflict", "Conflict"]);
});

test("the content type of a problem and both limits have the figures the specification names", async () => {
  const module = await contract();
  const { MAX_MESSAGE_BYTES } = await import("../../contract/envelope.js");
  assert.deepEqual([module.PROBLEM_CONTENT_TYPE, module.MAX_PROBLEM_CHARACTERS, module.MAX_PROBLEM_TEXT_CHARACTERS],
    [JSON_TYPE, MAX_MESSAGE_BYTES, 2_000]);
});

test("each text of a problem is cut at its limit", async () => {
  const { readProblem, MAX_PROBLEM_TEXT_CHARACTERS: most } = await contract();
  assert.ok(Number.isSafeInteger(most) && most > 0);
  for (const member of ["type", "title", "detail", "reason"]) {
    const read = (length) => readProblem(409, JSON_TYPE, JSON.stringify({ [member]: "a".repeat(length) }))[member].length;
    assert.deepEqual([read(most), read(most + 1)], [most, most], member);
  }
});

test("a body longer than its limit is not read", async () => {
  const { readProblem, MAX_PROBLEM_CHARACTERS: most } = await contract();
  assert.ok(Number.isSafeInteger(most) && most > 0);
  const text = JSON.stringify({ type: typeOf("no-capacity") });
  const read = (length) => readProblem(409, JSON_TYPE, text.padEnd(length)).type;
  assert.deepEqual([read(most), read(most + 1)], [typeOf("no-capacity"), "about:blank"]);
});

test("the module runs in the browser too: it imports nothing of Node", async () => {
  await contract();
  assert.doesNotMatch(codeOf(sourceOf(MODULE)), /\bfrom\s+["'](?!\.\/)|\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/);
});

test("both packages that hold the module ship it", () => {
  const manifest = (file) => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
  const own = manifest("contract/package.json");
  assert.equal(own.exports["./problem.js"], "./problem.js");
  assert.ok(own.files.includes("problem.js"), "contract/package.json, files");
  assert.ok(manifest("package.json").files.includes(MODULE), "package.json, files");
});
