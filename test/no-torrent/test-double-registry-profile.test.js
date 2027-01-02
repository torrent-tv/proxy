/** The public proxy profile checks committed source text, never test execution. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHECKER = path.join(ROOT, "scripts/check-test-doubles.mjs");
const REGISTRY = "test-double-registry.json";
const BOUND_MS = 10_000;
const JS = "test/no-torrent/nested/reader.test.js";
const MJS = "test/no-torrent/nested/reader.test.mjs";
const CJS = "test/no-torrent/support/manual.cjs";
const COMPONENT = "services/reader.js";
const DIRECT = 'import { mock } from "node:test";\nconst reader = { read: () => 0 };\nmock.method(reader, "read", () => 1);\n';
const NO_CALL = 'export const reader = { read: () => 0 };\n';
const MANUAL = 'module.exports = 1;\nreturn;\n';
const ACTUAL = 'export const read = () => 0;\n';
const sha = (value) => createHash("sha256").update(value).digest("hex");
const locator = (file, text) => ({ path: file, anchor: text, bytes: Buffer.byteLength(text), sha256: sha(text) });
const ledger = (owners = [], pendingFiles = []) => ({ version: 2, owners, pendingFiles });

function scratch(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), "proxy-registry-profile-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(env, {
    HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
  });
  const git = (...args) => {
    const run = spawnSync("git", args, { cwd, env, encoding: "utf8", timeout: BOUND_MS });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stdout}${run.stderr}`);
    return run.stdout.trim();
  };
  const write = (name, content) => {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), content);
    git("add", name);
  };
  const commit = (name, files = {}) => {
    for (const [file, text] of Object.entries(files)) write(file, text);
    git("commit", "-q", "--allow-empty", "-m", name);
    return git("rev-parse", "HEAD");
  };
  const check = (...args) => {
    const run = spawnSync(process.execPath, [CHECKER, ...args], { cwd, env, encoding: "utf8", timeout: BOUND_MS });
    assert.equal(run.error, undefined);
    return { status: run.status, out: run.stdout, error: run.stderr };
  };
  const derive = (commitId) => {
    const result = check("--derive-index", commitId);
    assert.equal(result.status, 0, result.error);
    return JSON.parse(result.out);
  };
  const blob = (commitId, name) => git("rev-parse", `${commitId}:${name}`);
  const registry = (name, value) => commit(name, { [REGISTRY]: JSON.stringify(value) });
  git("init", "-q", "-b", "main");
  return { git, commit, write, check, derive, blob, registry };
}
function expect(result, status, diagnostic) {
  assert.equal(result.status, status, result.error + result.out);
  if (diagnostic) assert.match(result.error, diagnostic);
}
function manualOwner(file = CJS, status = "candidate-remove-or-narrow") {
  return {
    id: "reader", status, owner: [locator(file, MANUAL)], components: [locator(COMPONENT, ACTUAL)],
    sites: [], collaborator: "reader", ...(status === "verified-retain" ? {
      reason: "unreachable-fault", evidence: "The fixture represents a specific unavailable read.", preserves: "Read error behavior."
    } : { note: "Review reader replacement." })
  };
}
function pendingRow(s, commit, file, direct = []) {
  return { path: file, blob: s.blob(commit, file), mode: "100644", direct, leads: [] };
}

test("proxy derivation finds both JS and MJS calls only inside no-torrent", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("inert fixture sources", {
    [JS]: DIRECT, [MJS]: DIRECT, [CJS]: MANUAL,
    "test/with-torrent/outside.mjs": DIRECT, "tools/outside.test.mjs": DIRECT,
    "contract/test/outside.js": DIRECT, "services/outside.js": DIRECT
  });
  const rows = s.derive(base);
  assert.deepEqual(rows.map((row) => row.path), [JS, MJS]);
  for (const row of rows) {
    assert.equal(row.blob, s.blob(base, row.path));
    assert.equal(row.mode, "100644");
    assert.equal(row.direct.length, 1);
    assert.equal(row.direct[0].classification, "unmapped");
    assert.equal(row.direct[0].count, 1);
    assert.match(row.direct[0].fingerprint, /^[0-9a-f]{64}$/);
  }
  assert.equal(rows[0].direct[0].fingerprint, rows[1].direct[0].fingerprint);
});

test("public transition refuses an absent or version one registry", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("empty source", { "README.md": "before" });
  const missing = s.commit("no adoption", { "README.md": "after" });
  expect(s.check(base, missing), 1, /requires version 2/);
  const v1 = s.registry("version one", { version: 1, owners: [] });
  expect(s.check(missing, v1), 1, /requires version 2/);
  const v2 = s.registry("version two", ledger());
  expect(s.check(v1, v2), 0);
  const downgraded = s.registry("downgrade", { version: 1, owners: [] });
  expect(s.check(v2, downgraded), 1, /version 2|downgrade/);
});

test("manual CJS owner is admitted by both proxy commands without lexical parsing", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("manual and component", { [CJS]: MANUAL, [COMPONENT]: ACTUAL });
  const owner = manualOwner();
  const adopted = s.registry("adopt manual", ledger([owner], [pendingRow(s, base, CJS)]));
  expect(s.check(base, adopted), 0);
  assert.deepEqual(s.derive(adopted), [{ path: CJS, blob: s.blob(adopted, CJS), mode: "100644", direct: [] }]);
  const changedComponent = s.commit("component changed", { [COMPONENT]: ACTUAL.replace("0", "2") });
  expect(s.check(adopted, changedComponent), 1, /source locator|source identity|stale|missing|component/i);
  s.git("reset", "--hard", adopted);
  s.write(CJS, MANUAL + "// unrelated\n");
  const blob = s.git("rev-parse", `:${CJS}`);
  const refreshed = s.registry("owner file touched with current index", ledger([owner], [{ ...pendingRow(s, adopted, CJS), blob }]));
  expect(s.check(adopted, refreshed), 1, /touched pending file/);
});

test("registry data cannot widen profile to a meta-only owner", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const outside = "tools/outside.test.js";
  const content = "const manual = () => 1;\n";
  const base = s.commit("outside owner", { [outside]: content, [COMPONENT]: ACTUAL });
  const owner = { ...manualOwner(outside), owner: [locator(outside, content)] };
  const head = s.registry("claimed outside owner", ledger([owner], [pendingRow(s, base, outside)]));
  expect(s.check(base, head), 2, /owner outside test scope/);
  expect(s.check("--derive-index", head), 2, /owner outside test scope/);
});

test("actual JS pending group must be removed or verified when its file changes", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("historical source", { [JS]: DIRECT, [MJS]: DIRECT, [COMPONENT]: ACTUAL });
  const direct = s.derive(base).find((row) => row.path === MJS).direct;
  const rows = [pendingRow(s, base, JS, direct), pendingRow(s, base, MJS, direct)];
  const adopted = s.registry("exact adoption", ledger([], rows));
  expect(s.check(base, adopted), 0);
  const other = s.commit("unrelated change", { "README.md": "changed" });
  expect(s.check(adopted, other), 0);
  s.write(JS, "// harmless line\n" + DIRECT);
  // Commit the source and index in one atomic change, as the actual PR must.
  const changedBlob = s.git("rev-parse", `:${JS}`);
  const changed = s.registry("refreshed index does not dispose call", ledger([], [{ ...rows[0], blob: changedBlob }, rows[1]]));
  expect(s.check(other, changed), 1, /touched pending file/);
  s.git("reset", "--hard", other);
  s.write(JS, NO_CALL);
  const removed = s.registry("removed call", ledger([], [rows[1]]));
  expect(s.check(other, removed), 0);
});

test("exact JS rename keeps its pending group but copying makes a new replacement", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("historical source", { [JS]: DIRECT, [MJS]: DIRECT });
  const direct = s.derive(base).find((row) => row.path === MJS).direct;
  const old = pendingRow(s, base, JS, direct);
  const control = pendingRow(s, base, MJS, direct);
  const adopted = s.registry("exact adoption", ledger([], [old, control]));
  expect(s.check(base, adopted), 0);
  const moved = "test/no-torrent/nested/moved.test.js";
  s.git("mv", JS, moved);
  const renamed = s.registry("exact rename", ledger([], [{ ...old, path: moved }, control]));
  expect(s.check(adopted, renamed), 0);
  s.write(JS, DIRECT);
  const copied = s.registry("copy of pending source", ledger([], [{ ...old, path: moved }, control, old]));
  expect(s.check(renamed, copied), 1, /new or changed unmapped replacement/);
});

test("JS adoption refuses an omitted or stale pending row", { timeout: BOUND_MS }, (t) => {
  const s = scratch(t);
  const base = s.commit("historical JS", { [JS]: DIRECT, [MJS]: DIRECT });
  const direct = s.derive(base).find((row) => row.path === MJS).direct;
  const actual = pendingRow(s, base, JS, direct);
  const control = pendingRow(s, base, MJS, direct);
  const missing = s.registry("missing JS", ledger([], [control]));
  expect(s.check(base, missing), 1, /missing derived pending file index row/);
  s.git("reset", "--hard", base);
  const stale = s.registry("stale JS", ledger([], [{ ...actual, blob: "0".repeat(actual.blob.length) }, control]));
  expect(s.check(base, stale), 1, /blob\/mode|blob|stale/i);
});

test("proxy workflow checks the exact pull-request range between safety guard and normal tests", () => {
  const source = readFileSync(path.join(ROOT, ".github/workflows/main.yml"), "utf8");
  const guard = source.indexOf("- name: Tests start no real torrent");
  const lint = source.indexOf("- name: Lint and tests", guard);
  assert.ok(guard >= 0 && lint > guard);
  const block = source.slice(guard, lint);
  assert.match(block, /run: bash scripts\/check\.sh guard/);
  assert.match(block, /if:\s*github\.event_name == 'pull_request' && matrix\.head/);
  assert.match(block, /PR_BASE_SHA:\s*\$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(block, /PR_HEAD_SHA:\s*\$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(block, /run: node scripts\/check-test-doubles\.mjs "\$PR_BASE_SHA" "\$PR_HEAD_SHA"/);
  assert.match(source.slice(lint), /run: bash scripts\/check\.sh test/);
  assert.match(source, /fetch-depth: 0/);
  assert.match(source, /name: Required checks[\s\S]*?needs: \[plan, checks, build\]/);
  assert.match(source, /name: Image build/);
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.match(manifest.scripts.test, /--require \.\/test\/no-torrent\/support\/refuse-torrent\.cjs --test "test\/no-torrent\/\*\*\/\*\.test\.js"/);
});

test("the parser pins remain development-only and checker files are not published", () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  for (const [pkg, version] of [["acorn", "8.19.2"], ["eslint-scope", "9.1.3"]]) {
    assert.equal(manifest.devDependencies[pkg], version);
    assert.equal(manifest.dependencies[pkg], undefined);
    assert.equal(lock.packages[""].devDependencies[pkg], version);
  }
  for (const [pkg, version] of [["acorn", "8.19.2"], ["eslint-scope", "9.1.3"], ["@types/estree", "1.0.8"], ["estraverse", "5.3.0"]]) {
    const entry = lock.packages[`node_modules/${pkg}`];
    assert.equal(entry.version, version);
    assert.equal(entry.dev, true);
    assert.match(entry.integrity, /^sha512-/);
  }
  for (const file of ["scripts/check-test-doubles.mjs", "scripts/test-double-registry.mjs", "scripts/test-double-sites.mjs", REGISTRY, "test/no-torrent/"]) {
    assert.ok(!manifest.files.some((entry) => file === entry || file.startsWith(entry.endsWith("/") ? entry : entry + "/")), file);
  }
});

test("proxy carries the required version two registry", () => {
  const file = path.join(ROOT, REGISTRY);
  assert.ok(existsSync(file), "the proxy registry is missing");
  const actual = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(actual.version, 2);
  assert.ok(Array.isArray(actual.owners));
  assert.ok(Array.isArray(actual.pendingFiles));
});
