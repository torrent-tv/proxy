/**
 * @file What `scripts/check.sh` asks of the two packages of this repository
 * (torrent-tv/meta#574, OpenSpec change `message-contract`, spec
 * `contract-release`): a change of the contract releases both, both name the
 * repository that publishes them, and both pin the same library.
 *
 * Every case runs git and bash in a scratch repository under the system temp
 * directory. No network, no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BOUND_MS = 60_000;
const URL_OF_PROXY = "git+https://github.com/torrent-tv/proxy.git";
const SHIPPED = ["asyncapi.json", "validators.js", "envelope.js", "replica.js", "LICENSE"];

const rootPackage = () => ({
  name: "@torrent-tv/proxy", version: "2.0.0", repository: { type: "git", url: URL_OF_PROXY },
  files: ["bin/", ...SHIPPED.map((file) => `contract/${file}`)],
  dependencies: { tinybase: "10.1.0" }, devDependencies: { ajv: "8.20.0" }
});
const contractPackage = () => ({
  name: "@torrent-tv/contract", version: "0.0.0", type: "module",
  repository: { type: "git", url: URL_OF_PROXY, directory: "contract" }, files: SHIPPED, dependencies: { tinybase: "10.1.0" }
});

/** A scratch repository on `main` with both packages, and a branch `feature` checked out. */
function fixture(t) {
  const work = mkdtempSync(path.join(tmpdir(), "contract-release-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  Object.assign(env, {
    HOME: work, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
  });
  const git = (...args) => {
    const run = spawnSync("git", args, { cwd: work, env, encoding: "utf8", timeout: BOUND_MS });
    assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stdout}${run.stderr}`);
    return run.stdout.trim();
  };
  const write = (name, text) => {
    mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    writeFileSync(path.join(work, name), text);
    git("add", name);
  };
  const f = {
    git, write,
    manifest: (name, value) => write(name, `${JSON.stringify(value, null, 2)}\n`),
    /** A changeset of the proxy (`.changeset`) or of the contract (`contract/.changeset`). */
    note: (folder, name, text = `Describe ${name}.`) =>
      write(`${folder}/${name}.md`, `---\n"@torrent-tv/${folder.startsWith("contract") ? "contract" : "proxy"}": patch\n---\n\n${text}\n`),
    commit: (subject) => {
      git("commit", "-q", "-m", subject);
      return git("rev-parse", "HEAD");
    },
    check: (...args) => {
      const run = spawnSync("bash", ["scripts/check.sh", ...args], { cwd: work, env, encoding: "utf8", timeout: BOUND_MS });
      return { status: run.status, out: `${run.stdout}${run.stderr}` };
    }
  };
  git("init", "-q", "-b", "main");
  mkdirSync(path.join(work, "scripts"));
  copyFileSync(path.join(ROOT, "scripts/check.sh"), path.join(work, "scripts/check.sh"));
  git("add", "scripts/check.sh");
  f.manifest("package.json", rootPackage());
  f.manifest("contract/package.json", contractPackage());
  for (const file of SHIPPED) write(`contract/${file}`, `${file}\n`);
  for (const folder of [".changeset", "contract/.changeset"]) {
    write(`${folder}/config.json`, "{}\n");
    write(`${folder}/README.md`, "# Changesets\n");
  }
  f.commit("chore(x): start the scratch repository #ttv-1");
  git("switch", "-q", "-c", "feature");
  return f;
}

const errorsOf = (out) => out.split("\n").filter((line) => line.startsWith("::error"));
const names = (out, sha) => errorsOf(out).some((line) => line.includes(sha.slice(0, 7)));

for (const file of SHIPPED) {
  test(`a commit that changes contract/${file} and adds a changeset only for the proxy is refused and named`, { timeout: BOUND_MS }, (t) => {
    const f = fixture(t);
    f.write(`contract/${file}`, "changed\n");
    f.note(".changeset", "a");
    const bad = f.commit("feat(contract): change it #ttv-1");
    const { status, out } = f.check("contract-changesets", "main", "HEAD");
    assert.equal(status, 1, out);
    assert.ok(names(out, bad), out);
  });
}

test("a commit that removes a shipped file of the contract without its changeset is refused", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.git("rm", "-q", "contract/replica.js");
  f.note(".changeset", "a");
  const bad = f.commit("feat(contract): drop the replica #ttv-1");
  const { status, out } = f.check("contract-changesets", "main", "HEAD");
  assert.equal(status, 1, out);
  assert.ok(names(out, bad), out);
});

test("a commit that changes contract/package.json, which npm always packs, without its changeset is refused", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.manifest("contract/package.json", { ...contractPackage(), description: "The messages." });
  f.note(".changeset", "a");
  const bad = f.commit("feat(contract): describe the package #ttv-1");
  const { status, out } = f.check("contract-changesets", "main", "HEAD");
  assert.equal(status, 1, out);
  assert.ok(names(out, bad), out);
});

test("of several commits only those without the contract's changeset are named", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.write("contract/envelope.js", "one\n");
  f.note(".changeset", "a");
  f.note("contract/.changeset", "a");
  const good = f.commit("feat(contract): change the envelope #ttv-1");
  f.write("bin/x.js", "x\n");
  f.note(".changeset", "b");
  const other = f.commit("feat(x): change the proxy #ttv-1");
  f.write("contract/envelope.js", "two\n");
  f.note(".changeset", "c");
  const bad = f.commit("feat(contract): change it again #ttv-1");
  const { status, out } = f.check("contract-changesets", "main", "HEAD");
  assert.equal(status, 1, out);
  assert.ok(names(out, bad), out);
  assert.ok(!names(out, good) && !names(out, other), out);
});

test("a contract change with both changesets passes, and so does a commit that changes no shipped file of it", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.write("contract/envelope.js", "one\n");
  f.note(".changeset", "a");
  f.note("contract/.changeset", "a");
  f.commit("feat(contract): change the envelope #ttv-1");
  f.write("bin/x.js", "x\n");
  f.write("contract/.changeset/README.md", "# How to\n");
  f.note(".changeset", "b");
  f.commit("feat(x): change the proxy #ttv-1");
  const { status, out } = f.check("contract-changesets", "main", "HEAD");
  assert.equal(status, 0, out);
});

test("a changeset that is only edited is none for the contract", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.write("contract/envelope.js", "one\n");
  f.note(".changeset", "a");
  f.note("contract/.changeset", "a");
  f.commit("feat(contract): change the envelope #ttv-1");
  f.write("contract/envelope.js", "two\n");
  f.note(".changeset", "b");
  f.note("contract/.changeset", "a", "Describe it again.");
  const bad = f.commit("feat(contract): change it again #ttv-1");
  const { status, out } = f.check("contract-changesets", "main", "HEAD");
  assert.equal(status, 1, out);
  assert.ok(names(out, bad), out);
});

test("a range the contract check cannot read is refused by that check", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  assert.equal(f.check("contract-changesets", "main", "HEAD").status, 0, "an empty range passes");
  assert.notEqual(f.check("contract-changesets", "origin/nonexistent", "HEAD").status, 0);
  assert.notEqual(f.check("contract-changesets", "main", "deadbeef").status, 0);
});

for (const folder of [".changeset", "contract/.changeset"]) {
  test(`changeset-format refuses a list in ${folder} and names the file`, { timeout: BOUND_MS }, (t) => {
    const f = fixture(t);
    f.note(".changeset", "good");
    f.note("contract/.changeset", "good");
    f.commit("feat(x): two plain changesets #ttv-1");
    const passed = f.check("changeset-format", "main", "HEAD");
    assert.equal(passed.status, 0, passed.out);
    f.note(folder, "listed", "- **Fix**: a list");
    f.commit("feat(x): a changeset with a list #ttv-1");
    const { status, out } = f.check("changeset-format", "main", "HEAD");
    assert.equal(status, 1, out);
    assert.ok(errorsOf(out).some((line) => line.includes(`${folder}/listed.md`)), out);
  });
}

test("pins passes two packages with exact versions, the same tinybase and the repository that publishes them", { timeout: BOUND_MS }, (t) => {
  const { status, out } = fixture(t).check("pins");
  assert.equal(status, 0, out);
});

/** Each way the two manifests can be wrong, and what the check has to name. */
const WRONG_PINS = [
  ["a range in the contract's package", (_root, contract) => { contract.devDependencies = { ranged: "^1.0.0" }; }, /ranged/],
  ["a newer tinybase in the root only", (root) => { root.dependencies.tinybase = "10.2.0"; }, /tinybase/],
  ["a newer tinybase in the contract only", (_root, contract) => { contract.dependencies.tinybase = "10.2.0"; }, /tinybase/],
  ["no tinybase in the root", (root) => { delete root.dependencies.tinybase; }, /tinybase/],
  ["no tinybase in either package", (root, contract) => { delete root.dependencies.tinybase; delete contract.dependencies.tinybase; }, /tinybase/],
  ["no repository in the contract's package", (_root, contract) => { delete contract.repository; }, /contract\/package\.json/],
  ["another repository in the contract's package", (_root, contract) => { contract.repository.url = "git+https://github.com/torrent-tv/contract.git"; }, /contract\/package\.json/],
  ["the repository's url without git+", (_root, contract) => { contract.repository.url = "https://github.com/torrent-tv/proxy.git"; }, /contract\/package\.json/],
  ["no repository in the root package", (root) => { delete root.repository; }, /(?<!contract\/)package\.json/],
  ["another repository in the root package", (root) => { root.repository.url = "git+https://github.com/torrent-tv/server.git"; }, /(?<!contract\/)package\.json/]
];
for (const [what, spoil, named] of WRONG_PINS) {
  test(`pins refuses ${what}`, { timeout: BOUND_MS }, (t) => {
    const f = fixture(t);
    const manifests = [rootPackage(), contractPackage()];
    spoil(...manifests);
    f.manifest("package.json", manifests[0]);
    f.manifest("contract/package.json", manifests[1]);
    const { status, out } = f.check("pins");
    assert.notEqual(status, 0, out);
    assert.match(errorsOf(out).join("\n"), named);
  });
}
