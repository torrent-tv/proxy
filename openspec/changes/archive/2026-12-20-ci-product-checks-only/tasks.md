# Tasks: CI checks the product; the process is checked where the work is done

Parent: torrent-tv/meta#553, proxy part. Branch `ci/ttv-553-process-checks`. Server, ha-addon and
infra have their own copy of this change. The pull request is one atomic commit with one
changeset, this OpenSpec change archived in it.

## Acceptance criteria

The ids are those of the issue. AC2 to AC5 are meta's.

- AC1: none of the dropped steps, subcommands or their tests remain (design, "Steps of job
  `checks`" and "Functions of `check.sh`"); `dependencies.yml` checks each App commit message
  with `scripts/commit-msg.sh`; no `.githooks/`; `.npmrc` holds `save-exact=true`. Check:
  `node --test test/no-torrent/commit-msg.test.js`; `git grep` for each removed name
  (`commit-changesets`, `changeset-format`, `changesets-selftest`, `commit-msg-bot`,
  `workflow-pins`, `workflow-tokens`, `workflow-refs`, `workflow-selftest`, `yq-install`,
  `check-tests-start-no-torrent`, `.githooks`, `pre-push`, `hooksPath`) returns only archived
  OpenSpec changes and CHANGELOG entries.

## 1. Code

- [x] 1.1 `.github/workflows/main.yml`: delete the steps marked D in design, "Steps of job
      `checks`"; keep K.
- [x] 1.2 `scripts/check.sh`: delete the functions, constants, dispatcher lines and usage lines of
      design, "Functions of `check.sh`"; `all)` is `tools && install && tests && image`.
- [x] 1.3 `git mv .githooks/commit-msg scripts/commit-msg.sh` (mode 100755, rules unchanged; header
      comment per design, "The App's commit message"); delete `.githooks/pre-push`.
- [x] 1.4 `.github/workflows/dependencies.yml`: run `scripts/commit-msg.sh`; delete the step
      `yq is the pinned version`.
- [x] 1.5 Delete `scripts/check-tests-start-no-torrent.mjs` and `commitlint.config.mjs`; change the
      comments that name the script (design, "Files to delete" and "Files to edit").
- [x] 1.6 Tests (test writer): delete `check-commit-changesets.test.js` and
      `check-yq-install.test.js`; edit `shared-test-helpers-guard.test.js`; add
      `test/no-torrent/commit-msg.test.js` for the rules of `scripts/commit-msg.sh`.
- [x] 1.7 `.npmrc`: confirm `save-exact=true` (present); no change.
- [x] 1.8 `AGENTS.md`, `docs/layout.md`, `test/with-torrent/README.md`: say what the code does now.
- [x] 1.9 A changeset for `"@torrent-tv/proxy"` (`.changeset/`), plain text.
- [x] 1.10 Archive this change in the same commit (it completes it), run the tests of the change
      (`node --test test/no-torrent/commit-msg.test.js`, `shared-test-helpers-guard.test.js`,
      `refuse-torrent.test.js`), and fold into one commit before the first push.

## 2. Test plan

### 2.1 Scope and risk

1. Files in scope and their tests.
   - `scripts/commit-msg.sh` (the moved `.githooks/commit-msg`, rules unchanged): new `test/no-torrent/commit-msg.test.js`, AC1.
   - Deleted with their subjects (AC1): `test/no-torrent/check-commit-changesets.test.js`, `test/no-torrent/check-yq-install.test.js`.
   - Edited: `test/no-torrent/shared-test-helpers-guard.test.js`: the entry `check-yq-install.test.js` of `ABOUT_A_RUNTIME_DIRECTORY` and the case `every helper module starts no torrent (the check that runs before the tests)` (it ran the deleted script) are removed, with the import that only that case used. No `todo`: the file passes before and after.
2. Out of scope: `test/no-torrent/refuse-torrent.test.js` and `support/refuse-torrent.cjs` stay (the runtime half; design, "Tests start no real torrent") and are not changed. The comments of `helpers-source-text.test.js`, `support/refuse-torrent.cjs` and `test/with-torrent/README.md` that name the deleted script are the implementer's (task 1.5, 1.8); no test reads them. `.github/workflows/*.yml`, `scripts/check.sh` and the docs are checked by the `git grep` of AC1 and by the CI run, not by a unit test (a test that reads a workflow for the absence of a step mirrors the deletion). `dependencies.yml` calling `scripts/commit-msg.sh` is checked in review and by the CI run of the App's loop.
3. Depth: low risk (a process script, no torrent startup, no runtime path). Every rule of the former hook is a case: all of part 3.

### 2.2 Types, levels, commands

Unit. The script is a shell script on a text file, so the test runs the real script (`sh scripts/commit-msg.sh <file>`) on a scratch file; no fake, no git, no network, no torrent. Runner: `node --test test/no-torrent/commit-msg.test.js` (the script starts no torrent, so `refuse-torrent.cjs` is not needed; `npm test` loads it for the file as for the others). The run of the change: `node --test test/no-torrent/commit-msg.test.js`. The AC is checked at this one level.

### 2.3 Cases (`test/no-torrent/commit-msg.test.js`)

Header (`^(feat|fix|perf|refactor|docs|test|build|ci|chore|style|revert)(\([^()]+\))?!?: .+ #ttv-[1-9][0-9]*$`):

1. Accepted: each of the 11 types; a scope; `!` with and without a scope; a body and footer after a blank line; an issue of several digits.
2. Refused (exit 1, stderr `is not <type>(<scope>)!: <subject> #ttv-<issue>`, naming the header): a type not in the list; a capitalised type; no type; no issue suffix; `#ttv-0`; a leading zero; a non-numeric issue; the suffix not at the end; `#12` without `ttv`; an empty scope; no space after the colon; an empty subject (`fix: #ttv-12` and `fix:  #ttv-12`); a merge header, a git revert header and a `fixup!` header (no commit is exempt); an empty message; only comment lines; the header on the second line.
3. Subject: a capital first letter refused; a capital later, and a digit first, accepted; text in backticks, double quotes or single quotes at the start is set aside (a capital inside it is accepted; a capital word after it is refused, one case per quote kind); a subject ending with `.` refused; a `.` inside accepted.
4. Length 100 (boundary: 100 accepted, 101 refused): the header, a body line, a footer line; a refusal prints `a line is longer than 100 characters`.
5. Comments: a `#` line is ignored (a 200-character comment line, a comment line above the header, a comment line that breaks the subject rules); the scissors line (`# ` and 24 dashes, `>8`, 24 dashes) and everything below it is ignored; a line above it is still checked; the same text without the leading `# ` cuts nothing.

Not covered, with the reason: a message without a trailing newline and a final line without a newline (the shell `$(...)` drops trailing newlines before any rule reads the text, so no change of the script makes a test differ); the exact wording of the second stderr line (the list of types), which no rule depends on.

### 2.4 Rules and exit

1. Every new test fails before the code exists, for the reason of AC1: `scripts/commit-msg.sh` is missing, so `sh` exits 127 ("can't open") instead of 0 or 1. All 57 tests carry `{ todo: "AC1" }`; `node --test test/no-torrent/commit-msg.test.js` prints them as `todo`. The unmark patch removes the one `todo` in `const TODO` and the 57 tests run as plain tests.
2. Deterministic: each case writes its own file in a scratch directory under `os.tmpdir()` and removes it; no timer, no network, no git; each run of the script has a timeout.
3. One test one behaviour; each name states it.
4. Mutation: the test writer ran the script copied from `.githooks/commit-msg` with 37 mutants of its rules (type list, each part of the header pattern, the dot rule, the capital rule and each quote kind, the limit 99, 100, 101 and its scope, comment lines, the scissors line and its pattern, the header line, each exit status and message); all are killed.
5. Exit: `npm test` (lint, then every `no-torrent` test); the run of the change is `node --test test/no-torrent/commit-msg.test.js` and `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/shared-test-helpers-guard.test.js`.
