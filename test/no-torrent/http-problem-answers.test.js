/**
 * @file Every error the proxy answers is a problem (RFC 9457; torrent-tv/meta#574, AC 6; OpenSpec change
 * `http-problem-answers`): each route, an unknown one, an error nobody expected, HEAD, the meaning of each name.
 */

import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import Fastify from "fastify";

import { logger } from "../../utils/logger.js";
import { PROBLEM_JSON, answersProblems, assertProblem, assertUnexpected, checkedReply } from "./helpers/problem-answers.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";
import { ROUTES, appOfAllRoutes } from "./support/all-routes.js";

const { takePlainErrors } = createRequire(import.meta.url)("./support/refuse-plain-errors.cjs");

const SECRET = "fixture: /private/path of the host\nforged";
/** The same as a line of the log has it. */
const SAID = "fixture: /private/path of the host\\u000aforged";
const ROOT = new URL("../../", import.meta.url);

/** The lines of the log, of every level. */
function linesOf(t) {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  return lines;
}

/** The answer is a problem of `status`, on the wire too. */
function assertAnswer(answer, status, members) {
  assert.equal(answer.statusCode, status, answer.payload);
  assert.match(answer.headers["content-type"] ?? "", PROBLEM_JSON);
  assertProblem(answer.json(), status, members);
}

test("the routes judged here are those the proxy registers", () => {
  const registered = [...sourceOf("server.js").matchAll(/\bapp\.(get|post|put|delete|patch|head|all|route)\(\s*"([^"]+)"/g)]
    .map(([, method, path]) => `${method.toUpperCase()} ${path}`);
  assert.deepEqual(ROUTES.map(({ method, path }) => `${method} ${path}`).sort(), registered.sort());
});

test("a registered synthetic source is visible only in its own route app", { timeout: 5000 }, async (t) => {
  const fixture = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
  const sourceKey = `torrent:${fixture.infoHash}`;
  const stats = `/api/sources/${encodeURIComponent(sourceKey)}/stats`;
  const app = await appOfAllRoutes(t);
  assertAnswer(await app.inject({ method: "POST", url: "/api/sources", payload: {} }), 400,
    { detail: "sourceType and source are required." });
  assertAnswer(await app.inject({ method: "GET", url: stats }), 404, { detail: "Source key was not found." });
  const registered = await app.inject({ method: "POST", url: "/api/sources", payload: { sourceType: "torrent", source: fixture.source } });
  assert.equal(registered.statusCode, 200, registered.payload);
  assert.deepEqual(registered.json(), { sourceKey, playbackMapVersion: 1 });
  const pending = await app.inject({ method: "GET", url: stats });
  assert.equal(pending.statusCode, 202, pending.payload);
  assert.deepEqual(pending.json(), { pending: true });
  const other = await appOfAllRoutes(t);
  assertAnswer(await other.inject({ method: "GET", url: stats }), 404, { detail: "Source key was not found." });
});

for (const { method, path, request, status } of ROUTES) {
  test(`${method} ${path} answers a request it refuses with a problem`, async (t) => {
    linesOf(t);
    const app = await appOfAllRoutes(t);
    assertAnswer(await app.inject(request), status);
  });
}

for (const { path, request, status } of ROUTES.filter(({ method }) => method === "GET")) {
  test(`HEAD ${path} answers the status and the content type of GET, without a body`, async (t) => {
    linesOf(t);
    const app = await appOfAllRoutes(t);
    const answer = await app.inject({ ...request, method: "HEAD" });
    assert.equal(answer.statusCode, status);
    assert.match(answer.headers["content-type"] ?? "", PROBLEM_JSON);
    assert.equal(answer.payload, "");
  });
}

test("a reader of the encoder's input from another machine is refused with a problem", async (t) => {
  const app = await appOfAllRoutes(t);
  assertAnswer(await app.inject({ method: "GET", url: "/encode-input/1/0", remoteAddress: "192.0.2.7" }), 403);
  assertAnswer(await app.inject({ method: "GET", url: "/encode-input/1/0" }), 404);
});

test("an unknown route, or a known one with another method, is answered 404 with a problem", async (t) => {
  const app = await appOfAllRoutes(t);
  for (const [method, url] of [["GET", "/none"], ["POST", "/health"], ["DELETE", "/api/sources"]]) {
    assertAnswer(await app.inject({ method, url }), 404);
  }
  const head = await app.inject({ method: "HEAD", url: "/none" });
  assert.equal(head.statusCode, 404);
  assert.match(head.headers["content-type"] ?? "", PROBLEM_JSON);
  assert.equal(head.payload, "");
});

test("an address the router cannot read is answered with a problem", async (t) => {
  const app = await appOfAllRoutes(t);
  assertAnswer(await app.inject({ method: "GET", url: "/transcode/%zz/index.m3u8" }), 400, { detail: undefined });
  assertAnswer(await app.inject({ method: "GET", url: `/transcode/${"a".repeat(101)}/index.m3u8` }), 414, { detail: undefined });
});

test("a body the server cannot read is answered with a problem of the status it states", async (t) => {
  linesOf(t);
  const app = await appOfAllRoutes(t);
  assertAnswer(await app.inject({ method: "POST", url: "/api/sources", payload: "<a/>", headers: { "content-type": "text/xml" } }), 415);
});

test("the proxy's own server is given both answers: to an error nobody caught and to an address it cannot read", () => {
  const code = codeOf(sourceOf("server.js"));
  assert.ok(/\binstallProblemAnswers\(app\b/.test(code), "server.js does not call installProblemAnswers");
  assert.ok(/\bframeworkErrors:\s*answerFrameworkError\b/.test(code), "server.js does not give Fastify answerFrameworkError");
});

test("an error thrown in a route is 500, its message is in the log and not in the answer", async (t) => {
  const lines = linesOf(t);
  const app = Fastify();
  t.after(() => app.close());
  await answersProblems(app);
  const thrown = [new Error(SECRET), Object.assign(new Error(SECRET), { statusCode: 200 }),
    Object.assign(new Error(SECRET), { statusCode: 700 }), Object.assign(new Error(SECRET), { statusCode: 503 }), SECRET];
  for (const [index, error] of thrown.entries()) app.get(`/${index}`, async () => { throw error; });
  for (const [index, error] of thrown.entries()) {
    lines.length = 0;
    const answer = await app.inject(`/${index}`);
    assertAnswer(answer, error.statusCode === 503 ? 503 : 500);
    assert.equal(answer.payload.includes("fixture"), false, answer.payload);
    assert.equal(lines.filter((line) => line.includes(SAID)).length, 1, lines.join("\n"));
  }
});

test("the status an error states is taken when it is a whole number from 400 to 599", async () => {
  const { statusOf } = await import("../../services/server/http-responses.js");
  const stated = [400, 499, 500, 599];
  assert.deepEqual(stated.map((statusCode) => statusOf({ statusCode })), stated);
  for (const error of [undefined, null, "text", {}, ...[399, 600, 450.5, "404", Number.NaN].map((statusCode) => ({ statusCode }))]) {
    assert.equal(statusOf(error), 500, JSON.stringify(error));
  }
});

test("the line of an error nobody caught is a warning under 500, an error with its stack from there, and shows a control character as an escape", async () => {
  const { installProblemAnswers } = await import("../../services/server/http-responses.js");
  const lines = [];
  let handler;
  installProblemAnswers({ setErrorHandler: (given) => { handler = given; }, setNotFoundHandler() {} },
    { logger: { warn: (line) => lines.push(["warn", line]), error: (line) => lines.push(["error", line]) } });
  const answering = (error) => handler(error, { method: "GET", url: "/a?b=\u0085c" },
    checkedReply({ code() {}, header() {}, send() {} }));
  const [refused, failed] = [499, 500].map((statusCode) => Object.assign(new Error(SECRET), { statusCode, stack: `the stack of ${statusCode}` }));
  for (const error of [refused, failed]) answering(error);
  assert.deepEqual(lines, [["warn", `[http] GET /a?b=\\u0085c → 499: ${SAID}`],
    ["error", `[http] GET /a?b=\\u0085c → 500: ${SAID}\nthe stack of 500`]]);
});

/** A function that throws an error with the secret, `members` among its own. */
const throwing = (members) => () => { throw Object.assign(new Error(SECRET), members); };
const failing = throwing();
const SOURCE = { sourceRegistry: { get: () => ({ sourceType: "torrent", source: "fixture" }) } };
const post = (url, body) => ({ method: "POST", url, payload: body });

for (const [name, request, heldBy, members] of [
  ["a playback plan", post("/api/playback-plan", { sourceKey: "k", fileIndex: 0 }), (fails) => ({ playbackPlanner: new Proxy({}, { get: () => fails }) }), { canRetry: true }],
  ["the audio tracks of a plan", post("/api/playback-plan/audio-tracks", { sourceKey: "k", fileIndex: 0 }), (fails) => ({ playbackPlanner: new Proxy({}, { get: () => fails }) })],
  ["the figures of a source", { method: "GET", url: "/api/sources/k/stats" }, (fails) => ({ ...SOURCE, torrentPool: { knownTorrent: fails } })],
  ["the bytes of a source", { method: "GET", url: "/stream?sourceKey=k&fileIndex=0" }, (fails) => ({ ...SOURCE, torrentPool: { wholeFiles: new Map(), getTorrent: async () => fails() } })],
  ["the start of a session", post("/api/transcode-sessions", { sourceKey: "k", fileIndex: 0, consumerId: "v" }), (fails) => ({ viewerRequests: { createOrGetSession: async () => fails() } })],
  ["the preparation of a quality", { method: "GET", url: "/transcode/s/v/720/warm?position=0&consumer=v" }, (fails) => ({ renditions: { prepareVariant: async () => fails() } }), { canRetry: false }],
  ["the preparation of a soundtrack", { method: "GET", url: "/transcode/s/a/1/warm?position=0&consumer=v" }, (fails) => ({ renditions: { prepareAudioTrack: async () => fails() } }), { canRetry: false }],
  ["the progress of a session", { method: "GET", url: "/api/transcode-sessions/s/progress" }, (fails) => ({ viewerRequests: { getSessionProgress: async () => fails() } })],
  ["a source", post("/api/sources", { sourceType: "torrent", source: "x" }), (fails) => ({ sourceRegistry: { upsert: async () => fails() } })]
]) {
  test(`an unexpected error in ${name} is once in the log and not in the answer`, async (t) => {
    const lines = linesOf(t);
    const app = await appOfAllRoutes(t, heldBy(failing));
    const answer = await app.inject(request);
    assertUnexpected(answer, members);
    assert.equal(answer.payload.includes("fixture"), false, answer.payload);
    assert.equal(lines.filter((line) => line.includes(SAID)).length, 1, lines.join("\n"));
  });

  test(`the status that an unexpected error in ${name} states is that of the answer`, async (t) => {
    linesOf(t);
    const app = await appOfAllRoutes(t, heldBy(throwing({ statusCode: 503 })));
    assertAnswer(await app.inject(request), 503, members);
  });
}

for (const [name, request, held, said] of [
  ["a playback plan", post("/api/playback-plan", { sourceKey: "k\nforged", fileIndex: 0 }), { playbackPlanner: { getPlan: failing } }, "playback-plan: k\\u000aforged:0 failed: "],
  ["the audio tracks of a plan", post("/api/playback-plan/audio-tracks", { sourceKey: "k\nforged", fileIndex: 0 }), { playbackPlanner: new Proxy({}, { get: () => failing }) },
    "playback-plan audio tracks: k\\u000aforged:0 failed: "],
  ["the preparation of a quality", { method: "GET", url: "/transcode/s%0Aforged/v/720/warm?position=0&consumer=v" }, { renditions: { prepareVariant: failing } },
    "quality warm-up: s\\u000aforged 720p failed: "],
  ["the preparation of a soundtrack", { method: "GET", url: "/transcode/s%0Aforged/a/1/warm?position=0&consumer=v" }, { renditions: { prepareAudioTrack: failing } },
    "audio warm-up: s\\u000aforged track 1 failed: "]
]) {
  test(`a name with the end of a line does not begin another line of the log in ${name}`, async (t) => {
    const lines = linesOf(t);
    const app = await appOfAllRoutes(t, held);
    await app.inject(request);
    assert.deepEqual(lines, [`${said}${SAID}`]);
  });
}

for (const [name, url, code] of [
  ["a plan of a source that is not there", "/api/playback-plan", "SOURCE_NOT_FOUND"],
  ["a plan of a file that is not there", "/api/playback-plan", "FILE_NOT_FOUND"],
  ["the audio tracks of a source that is not there", "/api/playback-plan/audio-tracks", "SOURCE_NOT_FOUND"]
]) {
  test(`${name} is answered 404 with what the proxy says`, async (t) => {
    const said = () => { throw Object.assign(new Error("said by the proxy"), { code }); };
    const app = await appOfAllRoutes(t, { playbackPlanner: new Proxy({}, { get: () => said }) });
    assertAnswer(await app.inject(post(url, { sourceKey: "k", fileIndex: 0 })), 404, { detail: "said by the proxy" });
  });
}

test("the health answers keep their members beside those of the problem", async (t) => {
  const app = await appOfAllRoutes(t);
  for (const url of ["/health", "/healthz"]) {
    const answer = await app.inject(url);
    assertAnswer(answer, 503, { ok: false, reason: "the torrent worker has stopped", version: "0.0.0" });
  }
});

/** The start of a session that ends in an error with this code. */
const startEnding = (code, details) => [post("/api/transcode-sessions", { sourceKey: "k", fileIndex: 0, consumerId: "v" }),
  { viewerRequests: { createOrGetSession: async () => { throw Object.assign(new Error("said by the proxy"), { code, details }); } } }];
const FIGURES = { verdict: "does not fit" };
/** The preparation of a quality (`v/720`) or a soundtrack (`a/1`) whose first file is answered so. */
const warmAnswered = (rung, answer) => [{ method: "GET", url: `/transcode/s/${rung}/warm?position=0&consumer=v` }, {
  renditions: { fileNameAtPlaceOf: () => null,
    ...Object.fromEntries(["prepareVariant", "prepareAudioTrack"].map((name) => [name, async () => ({ sessionId: "s", fileName: "seg-1.m4s" })])) },
  serving: { subscribeFileChange: () => ({ changed: new Promise(() => {}), release() {} }), getFileStream: async () => answer, noteHeld() {}, noteReleased() {} }
}];
const streamOver = (files) => [{ method: "GET", url: "/stream?sourceKey=k&fileIndex=0" },
  { ...SOURCE, torrentPool: { wholeFiles: new Map(), getTorrent: async () => ({ files }) } }];
const variantFile = (resolved, serving) => [{ method: "GET", url: "/transcode/s/v/720/seg-1.m4s?consumer=v" },
  { renditions: { resolveVariantFile: async () => resolved }, ...(serving ? { serving } : {}) }];

for (const [meaning, [request, held], status, members] of [
  ["a start that no output suits is output-unavailable", startEnding("OUTPUT_UNAVAILABLE", { reason: "slow", figures: FIGURES }),
    409, { name: "output-unavailable", reason: "slow", figures: FIGURES }],
  ["a start this machine has no place for is no-capacity", startEnding("OUTPUT_NO_CAPACITY", { reason: "encoders", figures: FIGURES }),
    409, { name: "no-capacity", reason: "encoders", figures: FIGURES }],
  ["a start of a forgotten source is not to be repeated", startEnding("SOURCE_FORGOTTEN"),
    410, { detail: "said by the proxy", canRetry: false }],
  ["a start that needs an encoder a proxy does not run", startEnding("TRANSCODE_DISABLED"),
    409, { detail: "said by the proxy" }],
  ["a file no output suits is output-unavailable", variantFile({ unavailable: { reason: "slow", figures: FIGURES } }),
    409, { name: "output-unavailable", detail: "No output suits this viewer: slow.", reason: "slow", figures: FIGURES }],
  ["a file no output suits, without figures, says that there are none", variantFile({ unavailable: { reason: "slow" } }),
    409, { name: "output-unavailable", reason: "slow", figures: null }],
  ["a file whose output has gone is assignment-lost", variantFile({ lost: { reason: "gone" } }),
    409, { name: "assignment-lost", detail: "This part was answered by an output that has gone: gone.", reason: "gone" }],
  ["a stored piece that went meanwhile is assignment-lost", variantFile({ recover: { key: "o", likeId: "s" } }, { storedPieceOf: async () => null }),
    409, { name: "assignment-lost" }],
  ...[["quality", "v/720"], ["soundtrack", "a/1"]].flatMap(([what, rung]) => [
    [`the preparation of a ${what} whose production failed is not to be repeated`, warmAnswered(rung, { kind: "failed", message: "said by the proxy" }),
      500, { detail: "said by the proxy", canRetry: false }],
    [`the preparation of a ${what} nobody wants any more is not to be repeated`, warmAnswered(rung, { kind: "superseded" }), 404, { canRetry: false }]
  ]),
  ["a file without a cover says why",
    [{ method: "GET", url: "/api/sources/k/files/0/cover" }, { ...SOURCE, inspectCover: async () => ({ kind: "terminal", reason: "no-cover" }) }],
    404, { detail: "This file carries no cover (no-cover)." }],
  ["the release of a session that is not there",
    [post("/api/transcode-sessions/s/release", { consumerId: "v" }), { lifecycle: { releaseSessionConsumer: async () => false } }], 404, {}],
  ["a far fragment of a session that is not there",
    [post("/api/transcode-sessions/s/fragment-far", { sn: 1, fragStartSec: 9, bufferEndSec: 3, currentTimeSec: 1 }), { serving: { recordFragmentFar: () => false } }], 404, {}],
  ["the subtitles of a source that is not there", [{ method: "GET", url: "/api/subtitles?sourceKey=k&fileIndex=0" }, {}], 404, { detail: "Source key was not found." }],
  ["the lines of a track are not sent by the request of a subtitle", [{ method: "GET", url: "/api/subtitles?sourceKey=k&fileIndex=0&trackIndex=1" }, {}], 400, { canRetry: false }],
  ["the held bytes of a torrent without a piece length", [{ method: "GET", url: "/media?sourceKey=k&fileIndex=0" }, { torrentPool: { knownTorrent: () => ({ files: [{ length: 10 }] }) } }], 500, {}],
  ["the bytes of a file that is not in the torrent", streamOver([]), 404, {}],
  ["the bytes of a file without a reader are not to be asked for again", streamOver([{ length: 10, name: "a.mkv" }]), 500, { canRetry: false }],
  ["the preparation of a quality nothing suits is output-unavailable",
    [{ method: "GET", url: "/transcode/s/v/720/warm?position=0&consumer=v" }, { renditions: { prepareVariant: async () => {
      throw Object.assign(new Error("x"), { code: "OUTPUT_UNAVAILABLE", details: { reason: "slow", figures: null } }); } } }],
    409, { name: "output-unavailable", reason: "slow", figures: null }],
  ["the progress of a session without room is no-capacity",
    [{ method: "GET", url: "/api/transcode-sessions/s/progress" }, { viewerRequests: { getSessionProgress: async () => ({ noCapacity: { reason: "startup-room" } }) } }],
    409, { name: "no-capacity", reason: "startup-room", figures: null }],
  ["a source without memory for it is no-capacity",
    [post("/api/sources", { sourceType: "torrent", source: "x" }), { sourceRegistry: new Proxy({}, { get: () => () => { throw Object.assign(new Error("x"), { code: "NO_MEMORY" }); } }) }],
    409, { name: "no-capacity", reason: "memory", figures: null }]
]) {
  test(meaning, async (t) => {
    linesOf(t);
    const app = await appOfAllRoutes(t, held);
    const answer = await app.inject(request);
    assertAnswer(answer, status, members);
  });
}

test("a range outside the file is answered 416 with Content-Range and a problem", async (t) => {
  const file = { length: 10, name: "a.mkv", createReadStream: failing };
  const app = await appOfAllRoutes(t, { ...SOURCE, torrentPool: { wholeFiles: new Map(), getTorrent: async () => ({ files: [file] }) } });
  const headers = { range: "bytes=10-" };
  const answer = await app.inject({ method: "GET", url: "/stream?sourceKey=k&fileIndex=0", headers });
  assertAnswer(answer, 416);
  assert.equal(answer.headers["content-range"], "bytes */10");
});

test("a problem reaches a client of the server with its length", async (t) => {
  const app = await appOfAllRoutes(t);
  await app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = app.server.address();
  const answerTo = (method) => new Promise((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port, method, path: "/media", agent: false }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject).end();
  });
  const [got, head] = [await answerTo("GET"), await answerTo("HEAD")];
  assert.equal(got.status, 400);
  assert.match(got.headers["content-type"], PROBLEM_JSON);
  assert.equal(Number(got.headers["content-length"]), got.body.length);
  assertProblem(JSON.parse(got.body), 400);
  assert.deepEqual([head.status, head.headers["content-type"], head.headers["content-length"], head.body.length],
    [400, got.headers["content-type"], got.headers["content-length"], 0]);
});

test("a check whose app answers a plain error is found out", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  app.get("/plain", async (_request, reply) => reply.code(400).send({ error: "x" }));
  app.get("/none", async (_request, reply) => reply.code(503).send());
  app.get("/problem", async (_request, reply) => reply.code(400).type("application/problem+json").send("{}"));
  app.get("/fine", async () => "x");
  takePlainErrors();
  for (const url of ["/plain?a=1", "/none", "/problem", "/fine"]) await app.inject(url);
  assert.deepEqual(takePlainErrors(), ["GET /plain 400 application/json; charset=utf-8", "GET /none 503 without a content type"]);
});

/** The proxy's own source files, by path from the root. */
const sources = ["server.js", ...["routes", "services"].flatMap(jsFilesUnder).map((file) => path.relative(fileURLToPath(ROOT), file))];
const ANSWERS = "services/server/http-responses.js";

test("no route or service sets the status of an error itself", () => {
  assert.ok(sources.length > 100, String(sources.length));
  const found = sources.flatMap((file) => readFileSync(new URL(file, ROOT), "utf8").split("\n")
    .flatMap((line, index) => /\.(code|status)\([45][0-9]{2}\)/.test(line) ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(found, []);
});

test("a status that is computed, or set on the answer itself, is one of no error", () => {
  const found = sources.filter((file) => file !== ANSWERS).flatMap((file) => {
    const code = codeOf(sourceOf(file));
    const stated = [...code.matchAll(/\breply\s*\.(?:code|status)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)]
      .filter(([, status]) => !/^\s*(?:[123]\d\d|[^:]*\?\s*[123]\d\d\s*:\s*[123]\d\d)\s*$/.test(status)).map(([text]) => text);
    const direct = [...code.matchAll(/\breply(?:\.raw)?\.(?:statusCode\s*=(?!=)|writeHead\(\s*[45])[^;\n]*/g)].map(([text]) => text);
    return [...stated, ...direct].map((text) => `${file}: ${text}`);
  });
  assert.deepEqual(found, []);
});
