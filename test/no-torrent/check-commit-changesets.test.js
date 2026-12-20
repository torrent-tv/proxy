/**
 * @file `scripts/check.sh commit-changesets` and `.githooks/pre-push` refuse a commit that
 * adds no changeset or holds only openspec/ or changeset files (torrent-tv/meta#546, OpenSpec change
 * atomic-commits-one-changeset, AC-2, AC-4, AC-5).
 *
 * Every case runs git and bash in a scratch repository under the system temp directory, with a
 * bare repository beside it as `origin`. No network, no torrent: nothing here reaches torrent
 * startup.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHECK_SH = path.join(ROOT, "scripts/check.sh");
const PRE_PUSH = path.join(ROOT, ".githooks/pre-push");
const WORKFLOW = path.join(ROOT, ".github/workflows/main.yml");
const BOUND_MS = 60_000;
const OK_LINE = "every commit of the pull request adds a changeset";

// git must not read the developer's configuration, hooks path or the repository these tests run in.
function cleanEnv(home) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
}

/** A scratch work clone on `main`, its bare `origin`, and helpers that run git and the check there. */
function fixture(t, { hook = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "commit-changesets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = cleanEnv(dir);
  const work = path.join(dir, "work");
  const origin = path.join(dir, "origin.git");
  const f = { dir, work, origin, env };

  f.git = (...args) => spawnSync("git", args, { cwd: work, env, encoding: "utf8", timeout: BOUND_MS });
  f.must = (...args) => {
    const r = f.git(...args);
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  f.sha = (rev = "HEAD") => f.must("rev-parse", rev);
  f.write = (name, text) => {
    const file = path.join(work, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    f.must("add", name);
  };
  f.note = (name, text = `Describe ${name}.`) =>
    f.write(`.changeset/${name}.md`, `---\n"@torrent-tv/proxy": patch\n---\n\n${text}\n`);
  f.commit = (subject) => {
    f.must("commit", "-q", "-m", subject);
    return f.sha();
  };
  /** One atomic commit: a source file and its own changeset. */
  f.atomic = (name) => {
    f.write(`src/${name}.js`, `export const ${name} = 1;\n`);
    f.note(name);
    return f.commit(`feat(x): add ${name} #ttv-1`);
  };
  /** A commit with no changeset. */
  f.plain = (name) => {
    f.write(`docs/${name}.md`, `${name}\n`);
    return f.commit(`docs(x): describe ${name} #ttv-1`);
  };
  f.check = (...range) => {
    const r = spawnSync("bash", ["scripts/check.sh", "commit-changesets", ...range], {
      cwd: work,
      env,
      encoding: "utf8",
      timeout: BOUND_MS,
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  f.errors = (out) => out.split("\n").filter((line) => line.startsWith("::error"));
  f.remoteHas = (ref, repo = origin) =>
    spawnSync("git", ["ls-remote", repo, ref], { env, encoding: "utf8", timeout: BOUND_MS }).stdout.trim() !== "";

  const init = spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  mkdirSync(work);
  f.must("init", "-q", "-b", "main");
  f.must("remote", "add", "origin", origin);
  mkdirSync(path.join(work, "scripts"));
  copyFileSync(CHECK_SH, path.join(work, "scripts/check.sh"));
  f.must("add", "scripts/check.sh");
  if (hook) {
    mkdirSync(path.join(work, ".githooks"));
    const target = path.join(work, ".githooks/pre-push");
    copyFileSync(PRE_PUSH, target);
    chmodSync(target, 0o755);
    f.must("add", ".githooks/pre-push");
  }
  f.write(".changeset/config.json", "{}\n");
  f.write(".changeset/README.md", "# Changesets\n");
  f.commit("chore(x): start the scratch repository #ttv-1");
  f.must("push", "-q", "origin", "main");
  f.must("fetch", "-q", "origin");
  if (hook) f.must("config", "core.hooksPath", ".githooks");
  return f;
}

const naming = (f, out, sha) => assert.ok(f.errors(out).some((line) => line.includes(sha.slice(0, 7))), out);

// AC-2: the check.

test("a commit that adds no changeset fails and is named", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  const bad = f.plain("alpha");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
});

test("a commit that adds two changesets passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("src/a.js", "export const a = 1;\n");
  f.note("one");
  f.note("two");
  f.commit("feat(x): add a #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(OK_LINE), r.out);
});

test("a merge commit fails and is named", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.must("switch", "-q", "-c", "side", "main");
  f.atomic("beta");
  f.must("switch", "-q", "feature");
  f.must("merge", "-q", "--no-ff", "-m", "chore(x): join side #ttv-1", "side");
  const merge = f.sha();
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, merge);
});

test("a spec-only commit before a commit with code and changeset fails, naming only the spec commit", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  const spec = f.plain("spec");
  const code = f.atomic("code");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, spec);
  assert.ok(!f.errors(r.out).some((line) => line.includes(code.slice(0, 7))), r.out);
});

// A commit whose every path is under openspec/ or a .changeset/ folder is a role split, not an
// atomic change (torrent-tv/meta#546): the spec and the archive belong to the commit of the change.

const SPEC_ONLY = "holds only openspec/ and changeset files; fold it into the commit of the change it belongs to";

test("an archive-only commit with a changeset fails and is named with the remedy", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("openspec/changes/archive/2026-12-20-x/proposal.md", "# x\n");
  f.note("archive");
  const bad = f.commit("docs(openspec): archive x #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
  assert.ok(f.errors(r.out).some((line) => line.includes(SPEC_ONLY)), r.out);
});

test("a spec-only commit with a changeset fails and is named with the remedy", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("openspec/specs/x/spec.md", "# x\n");
  f.note("spec");
  const bad = f.commit("docs(openspec): spec x #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
  assert.ok(f.errors(r.out).some((line) => line.includes(SPEC_ONLY)), r.out);
});

test("an atomic commit with code, spec, archive and changeset passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("src/a.js", "export const a = 1;\n");
  f.write("openspec/specs/x/spec.md", "# x\n");
  f.write("openspec/changes/archive/2026-12-20-x/proposal.md", "# x\n");
  f.note("whole");
  f.commit("feat(x): add a #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(OK_LINE), r.out);
});

test("a docs-only commit with a changeset passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("README.md", "docs\n");
  f.note("docs");
  f.commit("docs(x): describe the proxy #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(OK_LINE), r.out);
});

test("a commit that holds only a changeset fails, also in a nested .changeset folder", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  // The ha-addon copy of the block differs only in CHANGESET_DIR (addon/.changeset).
  const nested = readFileSync(CHECK_SH, "utf8").replace(/^CHANGESET_DIR=.*$/m, "CHANGESET_DIR=addon/.changeset");
  assert.notEqual(nested, readFileSync(CHECK_SH, "utf8"));
  writeFileSync(path.join(f.work, "scripts/check.sh"), nested);
  f.must("switch", "-q", "-c", "feature");
  f.write("addon/.changeset/x.md", '---\n"@torrent-tv/proxy": patch\n---\n\nDescribe x.\n');
  const bad = f.commit("chore(x): a changeset alone #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
  assert.ok(f.errors(r.out).some((line) => line.includes(SPEC_ONLY)), r.out);
});

test("a non-ASCII path under openspec/ with a changeset fails; one outside openspec/ passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.write("openspec/specs/спека.md", "# x\n");
  f.note("spec");
  const bad = f.commit("docs(openspec): spec x #ttv-1");
  f.write("docs/спека.md", "# x\n");
  f.note("docs");
  const good = f.commit("docs(x): describe x #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
  assert.ok(f.errors(r.out).some((line) => line.includes(SPEC_ONLY)), r.out);
  assert.ok(!f.errors(r.out).some((line) => line.includes(good.slice(0, 7))), r.out);
});

test("every commit that adds no changeset is named in one run, a commit with two is not", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  const first = f.plain("first");
  f.atomic("good");
  f.write("src/c.js", "export const c = 1;\n");
  f.note("x");
  f.note("y");
  const two = f.commit("feat(x): add c #ttv-1");
  const third = f.plain("third");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, first);
  naming(f, r.out, third);
  assert.ok(!f.errors(r.out).some((line) => line.includes(two.slice(0, 7))), r.out);
});

test("a commit that adds only README.md and config.json of the changeset directory counts as none", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.must("rm", "-q", ".changeset/README.md", ".changeset/config.json");
  f.commit("chore(x): drop the changeset files #ttv-1");
  f.write(".changeset/config.json", "{}\n");
  f.write(".changeset/README.md", "# Changesets\n");
  const bad = f.commit("chore(x): restore the changeset files #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
});

test("a commit that only edits a changeset already on the branch adds none", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.note("alpha", "Describe alpha again.");
  const bad = f.commit("fix(x): reword the alpha note #ttv-1");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 1, r.out);
  naming(f, r.out, bad);
});

test("a range of commits that each add one changeset passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.atomic("beta");
  const r = f.check("main", "HEAD");
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(OK_LINE), r.out);
});

test("an empty range passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  const r = f.check("main", "main");
  assert.equal(r.status, 0, r.out);
});

test("without arguments the range is origin/main..HEAD", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  const bad = f.plain("alpha");
  f.must("branch", "-f", "main", "HEAD"); // a local main that would hide the commit
  const refused = f.check();
  assert.equal(refused.status, 1, refused.out);
  naming(f, refused.out, bad);
  f.must("reset", "-q", "--hard", "origin/main");
  f.atomic("beta");
  const passed = f.check();
  assert.equal(passed.status, 0, passed.out);
});

test("a range of atomic commits still passes after a rebase onto a main the version job rewrote", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  // main released: its commit carried a changeset, which the rewrite removes from history.
  f.write("src/released.js", "export const released = 1;\n");
  f.note("released");
  f.commit("feat(x): add released #ttv-1");
  const old = f.sha();
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.atomic("beta");
  const parent = f.sha(`${old}~1`);
  f.must("switch", "-q", "--detach", parent);
  f.write("src/released.js", "export const released = 1;\n");
  f.commit("feat(x): add released #ttv-1");
  const rewritten = f.sha();
  f.must("switch", "-q", "feature");
  f.must("rebase", "-q", "--onto", rewritten, old, "feature");
  const r = f.check(rewritten, "feature");
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(OK_LINE), r.out);
});

// A guard that cannot read the range fails closed (AGENTS.md, "Engineering judgement").

test("a base that does not resolve fails and prints no success line", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  const r = f.check("origin/nonexistent", "HEAD");
  assert.notEqual(r.status, 0, r.out);
  assert.ok(!r.out.includes(OK_LINE), r.out);
});

test("a head that does not resolve fails and prints no success line", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  const r = f.check("main", "deadbeef");
  assert.notEqual(r.status, 0, r.out);
  assert.ok(!r.out.includes(OK_LINE), r.out);
});

// AC-4: the workflow step.

test("job checks runs the check on pull requests after the changeset format step", { timeout: BOUND_MS }, () => {
  const lines = readFileSync(WORKFLOW, "utf8").split("\n");
  const stepStarts = lines.flatMap((line, i) => (line.startsWith("      - name: ") ? [i] : []));
  const at = (name) => stepStarts.find((i) => lines[i] === `      - name: ${name}`);
  const step = at("Every commit of the pull request adds a changeset and holds more than openspec/ or changeset files");
  assert.notEqual(step, undefined, "step 'Every commit of the pull request adds a changeset and holds more than openspec/ or changeset files' is missing");
  const next = stepStarts.find((i) => i > step) ?? lines.length;
  const body = lines.slice(step + 1, next).filter((line) => !line.trim().startsWith("#"));
  assert.ok(body.includes("        if: github.event_name == 'pull_request' && matrix.head"), body.join("\n"));
  assert.ok(body.includes('        run: bash scripts/check.sh commit-changesets origin/main "$HEAD_SHA"'), body.join("\n"));
  const format = at("Changesets of the pull request are plain text without markers");
  assert.ok(format !== undefined && format < step, "the step comes after the changeset format step");
});

// AC-5: the hook.

test("the pre-push hook is executable, so git records it as 100755", { timeout: BOUND_MS }, () => {
  assert.equal(statSync(PRE_PUSH).mode & 0o111, 0o111);
});

test("a push of a branch with a commit that adds no changeset is refused and the remote branch stays absent", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  f.must("switch", "-q", "-c", "feature");
  const bad = f.plain("spec");
  f.atomic("code");
  const r = f.git("push", "origin", "feature");
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(bad.slice(0, 7)), r.stderr);
  assert.equal(f.remoteHas("refs/heads/feature"), false);
});

test("a push of a branch with a commit that adds two changesets passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  f.must("switch", "-q", "-c", "feature");
  f.write("src/a.js", "export const a = 1;\n");
  f.note("one");
  f.note("two");
  f.commit("feat(x): add a #ttv-1");
  const r = f.git("push", "origin", "feature");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(f.remoteHas("refs/heads/feature"), true);
});

test("a push of a branch whose commits each add one changeset passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.atomic("beta");
  const r = f.git("push", "origin", "feature");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(OK_LINE), `the hook did not run the check: ${r.stderr}`);
  assert.equal(f.remoteHas("refs/heads/feature"), true);
});

test("a branch deletion passes", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  f.must("push", "-q", "origin", "feature");
  const r = f.git("push", "origin", ":feature");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(!r.stderr.includes(OK_LINE) && !r.stderr.includes("fatal"), `the hook ran the check on a deletion: ${r.stderr}`);
  assert.equal(f.remoteHas("refs/heads/feature"), false);
});

test("a tag push passes even where the commit it names adds no changeset", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  f.must("switch", "-q", "-c", "feature");
  f.plain("spec");
  f.must("tag", "v1");
  const r = f.git("push", "origin", "v1");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(f.remoteHas("refs/tags/v1"), true);
});

test("a push is refused when the remote's main cannot be fetched", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  const empty = path.join(f.dir, "empty.git");
  const init = spawnSync("git", ["init", "-q", "--bare", "-b", "main", empty], { env: f.env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  f.must("remote", "add", "empty", empty);
  f.must("switch", "-q", "-c", "feature");
  f.atomic("alpha");
  const r = f.git("push", "empty", "feature");
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes("could not fetch main"), r.stderr);
  assert.equal(f.remoteHas("refs/heads/feature", empty), false);
});

test("the push is checked against the remote's current main, not a stale origin/main", { timeout: BOUND_MS }, (t) => {
  const f = fixture(t, { hook: true });
  // Another clone puts a commit without a changeset on the remote's main; this clone fetches it
  // into a scratch ref only, so origin/main stays behind.
  const other = path.join(f.dir, "other");
  const clone = spawnSync("git", ["clone", "-q", f.origin, other], { env: f.env, encoding: "utf8" });
  assert.equal(clone.status, 0, clone.stderr);
  writeFileSync(path.join(other, "moved.md"), "moved\n");
  for (const args of [["add", "moved.md"], ["commit", "-q", "-m", "docs(x): move main #ttv-1"], ["push", "-q", "origin", "main"]]) {
    const r = spawnSync("git", args, { cwd: other, env: f.env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  const stale = f.sha("origin/main");
  f.must("fetch", "-q", f.origin, "refs/heads/main:refs/scratch/main");
  assert.equal(f.sha("origin/main"), stale);
  f.must("switch", "-q", "-c", "feature", "refs/scratch/main");
  f.atomic("alpha");
  const r = f.git("push", "origin", "feature");
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(f.remoteHas("refs/heads/feature"), true);
});
