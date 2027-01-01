import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { browserCut, cut, proxyOwner, scope, tape, typedRequest, unavailable } from "./helpers/forecast-prediction-fixtures.js";

const cli = fileURLToPath(new URL("../../scripts/replay-forecast-predictions.mjs", import.meta.url));
const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
const LIMIT_MS = 2500;
const TEST_MS = 20_000;
const asLines = rows => rows.map(row => JSON.stringify(row)).join("\n") + "\n";

function examples() {
  const f = tape();
  const p = f.stream("proxy", proxyOwner, 0);
  const b = f.stream("browser", scope.page, 0);
  typedRequest(p, 20);
  cut(p, "proxy-example", [unavailable("missing-range", "range-merge")],
    { state: "unknown", reason: "startup-work-records-unavailable" });
  const selected = { ...scope, generation: "7" };
  typedRequest(b, 21, selected, "browser");
  browserCut(b, "page-example", { scope: selected });
  return { proxy: f.records.filter(row => row.producer === "proxy"), browser: f.records.filter(row => row.producer === "browser") };
}
function fixture(t) {
  const work = mkdtempSync(join(tmpdir(), "forecast-replay-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  function file(name, input) {
    const path = join(work, name);
    writeFileSync(path, input);
    return path;
  }
  function run(...args) {
    assert.ok(existsSync(cli), "the release includes a standalone offline forecast replay entry point");
    const result = spawnSync(process.execPath, ["--require", guard, cli, ...args],
      { cwd: work, timeout: LIMIT_MS, encoding: "utf8", maxBuffer: 1024 * 1024 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }
  return { file, run };
}
function parsed(run, code) {
  assert.equal(run.status, code, run.stderr);
  assert.match(run.stdout, /\n$/);
  return JSON.parse(run.stdout);
}
function refuses(run) {
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stdout, "");
  assert.doesNotMatch(run.stderr, /private-input|payroll-private|forecast-replay-/);
}
function manifest(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
}

test("both published packages ship the pure module and only the proxy ships the offline executable", () => {
  const proxy = manifest("../../package.json");
  const shared = manifest("../../contract/package.json");
  assert.ok(proxy.files.includes("contract/forecast-prediction-replay.js"), "proxy allowlist includes the offline dependency");
  assert.ok(proxy.files.includes("scripts/replay-forecast-predictions.mjs"));
  assert.ok(shared.files.includes("forecast-prediction-replay.js"));
  assert.equal(shared.exports["./forecast-prediction-replay.js"], "./forecast-prediction-replay.js");
  assert.ok(shared.files.every(path => !path.includes("scripts/") && !path.includes(".mjs")));
});

test("saved JSON and wrapped NDJSON produce the same byte-stable report on reordered inputs", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const e = examples();
  const browser = file("browser.ndjson", e.browser.map((row, i) => {
    const message = `[wait-trace] ${JSON.stringify(row)}`;
    return i % 2 === 0 ? message : JSON.stringify({ msg: message });
  }).join("\n") + "\n");
  const proxy = file("proxy.json", JSON.stringify(e.proxy, null, 2));
  const first = run("--browser", browser, "--proxy", proxy);
  const result = parsed(first, 0);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.counts.completeCuts, 2);
  assert.deepEqual(result.cuts.map(row => row.key[2]), ["page-example", "proxy-example"]);
  assert.equal(result.counts.matchedAtoms, 0, "complete capture does not mean all outcomes are known");

  const second = run("--proxy", file("proxy-reordered.ndjson", asLines(e.proxy.slice().reverse())),
    "--browser", file("browser-reordered.json", JSON.stringify(e.browser.slice().reverse())));
  parsed(second, 0);
  assert.equal(second.stdout, first.stdout);
});

test("typed selectors preserve generation identity, and incomplete or absent selected cuts return one", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const e = examples();
  const browser = file("browser.json", JSON.stringify(e.browser));
  const proxy = file("proxy.json", JSON.stringify(e.proxy));
  for (const [generation, expected] of [["7", "proxy-example"], ['"7"', "page-example"]]) {
    const result = parsed(run("--browser", browser, "--proxy", proxy, "--generation", generation, "--seek-id", "null"), 0);
    assert.deepEqual(result.cuts.map(row => row.key[2]), [expected]);
  }
  const orphan = e.proxy.find(row => row.event === "prediction-cut" && row.phase === "seal");
  const oneRecord = file("one.json", JSON.stringify(orphan));
  assert.equal(parsed(run("--proxy", oneRecord), 1).counts.incompleteCuts, 1);
  assert.equal(parsed(run("--proxy", proxy, "--consumer", "wrong-viewer"), 1).counts.cuts, 0);
  refuses(run("--proxy", proxy, "--revision", "01"));
  assert.equal(run("--help").status, 0);
});

test("the offline command refuses foreign roles, malformed v2 and invalid UTF-8 without echoing input", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const e = examples();
  const browser = file("private-input-browser.json", JSON.stringify(e.browser));
  const proxy = file("private-input-proxy.json", JSON.stringify(e.proxy));
  refuses(run("--proxy", browser));
  refuses(run("--browser", proxy));
  const malformed = file("private-input-malformed.json",
    JSON.stringify([...e.proxy, { ...e.proxy[0], reason: "payroll-private" }]));
  refuses(run("--proxy", malformed));
  const invalidUtf8 = file("private-input-utf8.ndjson", Buffer.concat([
    Buffer.from(asLines(e.proxy) + '{"msg":"payroll-private'), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n')
  ]));
  refuses(run("--proxy", invalidUtf8));
});

test("the offline command refuses oversized NDJSON lines, aggregate bytes and repeated-record counts", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const { proxy } = examples();
  const line = JSON.stringify(proxy[0]);
  const accepted = file("limit.ndjson", line.padEnd(3800, " ") + "\n" + asLines(proxy.slice(1)));
  parsed(run("--proxy", accepted), 0);
  const oversizedLine = file("private-input-line.ndjson", line.padEnd(3801, " ") + "\n" + asLines(proxy.slice(1)));
  refuses(run("--proxy", oversizedLine));
  const excessiveCount = file("private-input-count.ndjson", asLines(proxy) + (line + "\n").repeat(50001 - proxy.length));
  refuses(run("--proxy", excessiveCount));
  const oversizedTotal = file("private-input-total.ndjson", asLines(proxy));
  truncateSync(oversizedTotal, 24 * 1024 * 1024 + 1);
  refuses(run("--proxy", oversizedTotal));
});

test("combined valid inputs admit exactly 24 MiB without exceeding the per-line or record bounds", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const e = examples();
  const proxyRows = asLines(e.proxy);
  const browserRows = asLines(e.browser);
  const room = 24 * 1024 * 1024 - Buffer.byteLength(proxyRows) - Buffer.byteLength(browserRows);
  const line = " ".repeat(3799) + "\n";
  const padding = line.repeat(Math.floor(room / line.length)) + " ".repeat(room % line.length);
  const proxy = file("exact-proxy.ndjson", proxyRows);
  const browser = file("exact-browser.ndjson", browserRows + padding);
  assert.equal(parsed(run("--proxy", proxy, "--browser", browser), 0).counts.completeCuts, 2);
  const past = file("private-input-combined.ndjson", browserRows + padding + " ");
  refuses(run("--proxy", proxy, "--browser", past));
});

test("inert wrapper metadata cannot hide invalid UTF-8 or conflicting duplicate JSON keys", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const { proxy } = examples();
  const marker = `[wait-trace] ${JSON.stringify(proxy[0])}`;
  const start = Buffer.from(`{"msg":${JSON.stringify(marker)},"level":30,"name":"`);
  const end = Buffer.from(`"}\n${asLines(proxy.slice(1))}`);
  const wrapped = file("valid-wrapper.ndjson", Buffer.concat([start, Buffer.from("safe-é"), end]));
  assert.equal(parsed(run("--proxy", wrapped), 0).counts.completeCuts, 1);
  const invalid = file("private-input-wrapper.ndjson", Buffer.concat([start, Buffer.from([0xc3, 0x28]), end]));
  refuses(run("--proxy", invalid));
  const line = JSON.stringify(proxy[0]);
  const duplicate = file("private-input-key.ndjson", `{"producer":"browser",${line.slice(1)}\n${asLines(proxy.slice(1))}`);
  refuses(run("--proxy", duplicate));
});

test("a recognized same-role v1 diagnostic is skipped but malformed or foreign v2 is refused", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const { proxy, browser } = examples();
  const original = run("--proxy", file("typed.ndjson", asLines(proxy)));
  parsed(original, 0);
  const legacy = { version: 1, clock: "proxy-main", wait: "prior-page", attempt: 1,
    operation: "b2", event: "http-start", at: 1, process: "A2", phase: "begin", method: "GET" };
  const path = file("mixed-versions.ndjson", asLines([proxy[0], legacy, ...proxy.slice(1)]));
  const mixed = run("--proxy", path);
  parsed(mixed, 0);
  assert.equal(mixed.stdout, original.stdout);
  refuses(run("--proxy", file("private-input-foreign.ndjson", asLines([...proxy, browser[0]]))));
  refuses(run("--proxy", file("private-input-malformed.ndjson", asLines([...proxy, { ...legacy, version: 2 }]))));
});

test("one complete cut does not make an incomplete selected cut a successful CLI replay", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  const { proxy } = examples();
  const additional = { ...proxy.at(-1), cut: "also-selected", sequence: proxy.at(-1).sequence + 1 };
  const path = file("mixed-cuts.ndjson", asLines([...proxy, additional]));
  const all = parsed(run("--proxy", path), 1);
  assert.deepEqual([all.counts.completeCuts, all.counts.incompleteCuts], [1, 1]);
  const onlyComplete = parsed(run("--proxy", path, "--cut", "proxy-example"), 0);
  assert.deepEqual([onlyComplete.counts.completeCuts, onlyComplete.counts.incompleteCuts], [1, 0]);
});

test("a scoped CLI keeps a matching conflicted begin without choosing its header", { timeout: TEST_MS }, t => {
  const { file, run } = fixture(t);
  for (const disputed of [false, true]) {
    const f = tape();
    const p = f.stream("proxy", proxyOwner, 0);
    const foreign = { ...scope, action: "other-action", request: "other-request" };
    typedRequest(p, 20);
    typedRequest(p, 21, foreign);
    const atom = unavailable("unknown", "range-merge");
    const healthy = cut(p, "healthy", [atom]);
    const { header: unrelated } = cut(p, "unrelated", [atom], { at: 71, captureAt: 70, originAt: 65, scope: foreign });
    const unrelatedConflict = { ...unrelated, originAt: 66 };
    const matching = cut(p, "conflict", [atom], { at: 81, captureAt: 80, originAt: 75, scope: foreign });
    // Both headers are individually valid. The selected scope is only in the
    // second claim, which either has its own slot or disputes the first one.
    if (disputed) f.records.push({ ...matching.header, scope });
    else {
      const i = f.records.indexOf(matching.header) + 1;
      const sequence = matching.header.sequence + 1;
      f.records.splice(i, 2, { ...matching.header, sequence, scope },
        { ...matching.rows[0], sequence: sequence + 1 }, { ...matching.seal, sequence: sequence + 2 });
    }
    const input = file(`scoped-${disputed}.ndjson`, asLines([...f.records, unrelatedConflict]));
    const selected = parsed(run("--proxy", input, "--page", scope.page, "--action", scope.action), 1);
    assert.deepEqual([selected.counts.completeCuts, selected.counts.conflictedCuts], [1, 1]);
    assert.deepEqual(selected.cuts.map(row => [row.key[2], row.completeness, row.header]),
      [["conflict", "conflicted", null], ["healthy", "complete", healthy.header]]);
    assert.equal(selected.counts.matchedAtoms, 0);
  }
});
