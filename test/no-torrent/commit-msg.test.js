/**
 * @file `sh scripts/commit-msg.sh <message file>` refuses a commit message that breaks the rules
 * of the former `.githooks/commit-msg` (torrent-tv/meta#553, openspec change
 * `ci-product-checks-only`: AC1). `dependencies.yml` runs it on each commit the App prepares.
 *
 * Each case writes one message into a scratch file, runs the script on it and checks the exit
 * status and the line it prints. Only text files are read: no git, no network, no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = "scripts/commit-msg.sh";
const OPTIONS = { timeout: 30_000 };
const LIMIT = 100;
const SCISSORS = `# ${"-".repeat(24)} >8 ${"-".repeat(24)}`;
const TYPES = ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "style", "revert"];

const HEADER_REFUSED = /is not <type>\(<scope>\)!: <subject> #ttv-<issue>/;
const CAPITAL_REFUSED = /the subject starts with a capital letter/;
const DOT_REFUSED = /the subject ends with "\."/;
const LENGTH_REFUSED = /a line is longer than 100 characters/;

/** Runs the script on `message` written to a scratch file; returns its exit status and stderr. */
function check(message) {
  const dir = mkdtempSync(path.join(tmpdir(), "commit-msg-"));
  try {
    const file = path.join(dir, "COMMIT_EDITMSG");
    writeFileSync(file, message);
    const run = spawnSync("sh", [SCRIPT, file], { cwd: ROOT, encoding: "utf8", timeout: 20_000 });
    return { status: run.status, stderr: run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function accepted(message) {
  const run = check(message);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, "", "an accepted message prints nothing");
}

function refused(message, reason) {
  const run = check(message);
  assert.equal(run.status, 1, `exit status 1 expected, got ${run.status}: ${run.stderr}`);
  assert.match(run.stderr, reason);
}

/** A header `fix: <subject> #ttv-1` of exactly `length` characters. */
function headerOfLength(length) {
  const frame = "fix:  #ttv-1";
  return `fix: ${"a".repeat(length - frame.length)} #ttv-1`;
}

for (const type of TYPES) {
  test(`the type "${type}" is accepted`, OPTIONS, () => {
    accepted(`${type}: keep the track #ttv-12\n`);
  });
}

test("a scope in parentheses is accepted", OPTIONS, () => {
  accepted("fix(subtitles): keep the track #ttv-12\n");
});

test("a breaking mark before the colon is accepted, with and without a scope", OPTIONS, () => {
  accepted("feat!: drop the old route #ttv-12\n");
  accepted("feat(api)!: drop the old route #ttv-12\n");
});

test("a body after a blank line is accepted", OPTIONS, () => {
  accepted("fix: keep the track #ttv-12\n\nThe track was dropped when the list was empty.\n\nRefs: #ttv-12\n");
});

test("an issue number of several digits is accepted", OPTIONS, () => {
  accepted("fix: keep the track #ttv-1234\n");
});

const HEADERS_REFUSED = [
  ["a type that is not in the list", "wip: keep the track #ttv-12"],
  ["a type written with a capital", "Fix: keep the track #ttv-12"],
  ["a header without a type", "keep the track #ttv-12"],
  ["a header without the issue suffix", "fix: keep the track"],
  ["the issue #ttv-0", "fix: keep the track #ttv-0"],
  ["an issue number with a leading zero", "fix: keep the track #ttv-01"],
  ["an issue number that is not a number", "fix: keep the track #ttv-abc"],
  ["an issue suffix that is not at the end of the header", "fix: keep the track #ttv-12 now"],
  ["an issue written without the prefix ttv", "fix: keep the track #12"],
  ["an empty scope", "fix(): keep the track #ttv-12"],
  ["a header without the space after the colon", "fix:keep the track #ttv-12"],
  ["a header with an empty subject", "fix: #ttv-12"],
  ["a header with an empty subject between two spaces", "fix:  #ttv-12"],
  ["a merge commit header", "Merge branch 'main' into ci/ttv-553-process-checks"],
  ["a revert header made by git", 'Revert "fix: keep the track #ttv-12"'],
  ["a fixup header", "fixup! fix: keep the track #ttv-12"],
];

for (const [name, header] of HEADERS_REFUSED) {
  test(`${name} is refused`, OPTIONS, () => {
    refused(`${header}\n`, HEADER_REFUSED);
  });
}

test("an empty message is refused", OPTIONS, () => {
  refused("", HEADER_REFUSED);
});

test("a message with only comment lines is refused", OPTIONS, () => {
  refused("# Please enter the commit message\n# Lines starting with '#' are ignored\n", HEADER_REFUSED);
});

test("a header on the second line is refused: the first line is the header", OPTIONS, () => {
  refused("\nfix: keep the track #ttv-12\n", HEADER_REFUSED);
});

test("the error line names the header it refused", OPTIONS, () => {
  refused("wip: keep the track #ttv-12\n", /commit-msg: "wip: keep the track #ttv-12" is not/);
});

test("a subject that starts with a capital letter is refused", OPTIONS, () => {
  refused("fix: Keep the track #ttv-12\n", CAPITAL_REFUSED);
});

test("a capital letter after the first letter of the subject is accepted", OPTIONS, () => {
  accepted("fix: keep the Track and the HLS list #ttv-12\n");
});

test("a subject that starts with a digit is accepted", OPTIONS, () => {
  accepted("fix: 4k tracks keep their name #ttv-12\n");
});

for (const [name, subject] of [
  ["backticks", "`Track` list keeps its order"],
  ["double quotes", '"Track" list keeps its order'],
  ["single quotes", "'Track' list keeps its order"],
]) {
  test(`a capital letter inside ${name} at the start of the subject is accepted`, OPTIONS, () => {
    accepted(`fix: ${subject} #ttv-12\n`);
  });
}

for (const [name, quote] of [
  ["backticks", "`"],
  ["double quotes", '"'],
  ["single quotes", "'"],
]) {
  test(`a capital letter after text in ${name} at the start of the subject is refused`, OPTIONS, () => {
    refused(`fix: ${quote}track${quote} List keeps its order #ttv-12\n`, CAPITAL_REFUSED);
  });
}

test("a subject that ends with a full stop is refused", OPTIONS, () => {
  refused("fix: keep the track. #ttv-12\n", DOT_REFUSED);
});

test("a full stop inside the subject is accepted", OPTIONS, () => {
  accepted("fix: keep the track v1.2 #ttv-12\n");
});

test("a header of exactly 100 characters is accepted", OPTIONS, () => {
  const header = headerOfLength(LIMIT);
  assert.equal(header.length, LIMIT);
  accepted(`${header}\n`);
});

test("a header of 101 characters is refused", OPTIONS, () => {
  const header = headerOfLength(LIMIT + 1);
  assert.equal(header.length, LIMIT + 1);
  refused(`${header}\n`, LENGTH_REFUSED);
});

test("a body line of exactly 100 characters is accepted", OPTIONS, () => {
  accepted(`fix: keep the track #ttv-12\n\n${"b".repeat(LIMIT)}\n`);
});

test("a body line of 101 characters is refused", OPTIONS, () => {
  refused(`fix: keep the track #ttv-12\n\n${"b".repeat(LIMIT + 1)}\n`, LENGTH_REFUSED);
});

test("a footer line of 101 characters is refused", OPTIONS, () => {
  refused(`fix: keep the track #ttv-12\n\nThe body.\n\nRefs: ${"c".repeat(LIMIT - 5)}\n`, LENGTH_REFUSED);
});

test("a comment line is ignored: a long comment line is accepted", OPTIONS, () => {
  accepted(`fix: keep the track #ttv-12\n\n# ${"c".repeat(LIMIT * 2)}\n`);
});

test("a comment line is ignored: a comment line above the header does not become the header", OPTIONS, () => {
  accepted("# a comment from the editor\nfix: keep the track #ttv-12\n");
});

test("a comment line is ignored: a comment line that would break every rule is accepted", OPTIONS, () => {
  accepted("fix: keep the track #ttv-12\n\n# Capital letter and a full stop.\n");
});

test("the scissors line and the text below it are ignored", OPTIONS, () => {
  accepted(`fix: keep the track #ttv-12\n\n${SCISSORS}\ndiff --git a/x b/x\n${"d".repeat(LIMIT * 2)}\n`);
});

test("a line above the scissors line is still checked", OPTIONS, () => {
  refused(`fix: keep the track #ttv-12\n\n${"b".repeat(LIMIT + 1)}\n${SCISSORS}\nBelow.\n`, LENGTH_REFUSED);
});

test("a line that only looks like the scissors line, without the leading #, cuts nothing", OPTIONS, () => {
  const almost = `${"-".repeat(24)} >8 ${"-".repeat(24)}`;
  refused(`fix: keep the track #ttv-12\n\n${almost}\n${"e".repeat(LIMIT + 1)}\n`, LENGTH_REFUSED);
});
