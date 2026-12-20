# Design: CI checks the product; the process is checked where the work is done

Issue: torrent-tv/meta#553. Facts first, each with its anchor (line numbers of this branch's base,
`071d916b`), then the decisions. The words of the owner are quoted from the issue.

## Facts

1. `.github/workflows/main.yml`, job `checks` (194-381): the process steps are at 264-373, the
   product steps (install 321, `Pull request adds a changeset` 344, `Lint and tests` 375) between
   and after them. Job `plan` (165-191) adds a `Checks of <sha>` leg for each commit that adds
   a changeset; `required` (398) needs `plan`, `checks`, `build` and names no step.
2. `scripts/check.sh:1422`: `all) tools && pins && workflow_pins && workflow_tokens &&
   workflow_refs && commit_msg_bot && install && guard && tests && image`.
   `.github/workflows/dependencies.yml:294` runs `all` on every commit the App prepares, after
   `yq-install` (106) and `.githooks/commit-msg` (286).
3. `yq` has one kind of user in this repository: `workflow_tokens` (878), `workflow_refs` (1032),
   `commit_msg_bot` (1073) call `yq_pinned`. `git grep -n -w yq -- .github scripts` finds no
   other use.
4. `scripts/check-tests-start-no-torrent.mjs` is run by `guard` (`check.sh:106`) and by the case
   `every helper module starts no torrent` of `test/no-torrent/shared-test-helpers-guard.test.js:150`.
   `test/no-torrent/support/refuse-torrent.cjs` is loaded by `package.json` `test` and is its
   runtime half.
5. `.githooks/commit-msg` is run by `sh` and read by `dependencies.yml:286`; `commitlint.config.mjs`
   is read only by the `commitlint` step of `main.yml` (264-283).
6. Package directories (every tracked `package.json`): the root only. `.npmrc` there: `save-exact=true`.
   Missing: none.
7. No test of `.githooks/commit-msg` exists (`git ls-files | grep commit-msg` finds the hook only).

## Steps of job `checks`

K = kept, D = dropped. "Words" are the owner's, 2026-12-20.

| Step (`main.yml`) | | Decided by | Check goes to |
|---|---|---|---|
| Commit messages follow Conventional Commits (264) | D | «тогда именование веток и комитов иди и задай в рулсетах» | rulesets: commit header, line length 100 |
| Branch name names a task (284) | D | same | rulesets: branch name |
| Dependencies are pinned exactly (287) | D | «при установке зависимости проверяй а не каждый раз в пайплайне» | agent hook H3 and `.npmrc` `save-exact=true` |
| yq is the pinned version (292) | D | no user left (fact 3); issue item 3, "a step with no remaining user is deleted" | nowhere |
| Workflow tools are pinned exactly (294) | D | «все проверки должны быть в хуках клода и кодекса» | agent hook H4 (on edit of a workflow) |
| The dependency job gives no token to package code ... (296) | D | issue item 3 ("every `The dependency job ...` step") | nowhere |
| The dependency job starts from the tip of main (298) | D | same | nowhere |
| The dependency job refuses a commit message the hook refuses (300) | D | same; the App's own check stays in `dependencies.yml` (item 2) | nowhere (see decision "The App's commit message") |
| Workflow checks fail on bad input (302) | D | self-test of the three above | nowhere |
| Pull request adds a changeset (344) | K | issue item 2 | |
| Changeset checks fail on bad input (347) | D | self-test of the three changeset checks | nowhere |
| Pull request carries no copy of a commit on main (349) | D | «какой нахер смотрит на майн?!» | nowhere |
| Changesets of the pull request are plain text without markers (356) | D | issue item 3 | agent hook H5 (context on edit, no refusal) |
| Every commit of the pull request adds a changeset and holds more than openspec/ or changeset files (359) | D | «мы должны проверять рабочие подходы определенные на уровне проекта а не эту херь!!!»; «одна задача - один комит»; «убери ка нахуй прекомит и препуш хук. все проверки должны быть в хуках клода и кодекса» | agent hook H2 |
| Commits do not change an existing changeset (362) | D | issue item 3 | nowhere (H2 has no such case) |
| Tests start no real torrent (373) | D | «это инструкция ДЛЯ ТЕБЯ, хук должен быть кодекс и клод. убрать» | agent hook H6 |
| Install dependencies, native cache steps, `Node and npm are the pinned versions`, packet timing steps | K | product | |
| Lint and tests (375), job `build`, job `required` | K | product / "Required checks" kept | |

## Functions of `check.sh` and their users

Users are found with `git grep -n -w <name> -- scripts .github test`.

| Name (`check.sh`) | Used by | Decision |
|---|---|---|
| `pins` (74), `pins)` | step, `all` | delete |
| `guard` (104), `guard)` | step, `all`, `shared-test-helpers-guard.test.js:150` | delete with `scripts/check-tests-start-no-torrent.mjs` |
| `copies` (164) | step | delete |
| `changeset_format` (227) | step | delete |
| `changeset_files` (188) | `changeset_format`, `commit_changesets` | delete |
| `changeset_problem` (194) | `changeset_format`, `changesets_selftest` | delete |
| `revisions_readable` (152) | `copies`, `changeset_format`, `commit_changesets` | delete |
| `commit_changesets` (251) | step, `.githooks/pre-push`, `check-commit-changesets.test.js` | delete |
| `changesets_selftest` (290) | step | delete |
| `yq_install` (603), `YQ_*` constants | steps of `main.yml` and `dependencies.yml`, `check-yq-install.test.js` | delete (fact 3) |
| `yq_pinned` (634) | `workflow_tokens`, `workflow_refs`, `commit_msg_bot` | delete |
| `workflow_pins` (646) | step, `all`, `workflow_selftest` | delete; meta's hook H4 holds its definition of a pin |
| `workflow_tokens` (857), `WORKFLOW_PUSHES`, `DEPENDENCY_TOKEN_STEPS`, `DEPENDENCY_WORKDIR` | step, `all`, `workflow_selftest` | delete |
| `workflow_refs` (1023) | step, `all`, `workflow_selftest` | delete |
| `commit_msg_bot` (1064) | step, `all`, `workflow_selftest` | delete |
| `workflow_selftest` (1142) | step | delete |
| `isolate_git` (126), `expect` (133) | only the self-tests above | delete |
| `CHANGESET_DIR`, `CHANGESET_EMPTY_ALLOWED` | only the changeset functions | delete |
| `bound`, `tools`, `install`, `tests`, `image` | `all`, steps, tests | keep |

The usage lines in the header and in `*)`, and the dispatcher lines, lose the deleted names;
`all)` becomes `tools && install && tests && image`.

Files to delete: `scripts/check-tests-start-no-torrent.mjs`, `.githooks/commit-msg`,
`.githooks/pre-push`, `commitlint.config.mjs` (read only by the deleted step; the header pattern
lives in the rulesets), `test/no-torrent/check-commit-changesets.test.js`,
`test/no-torrent/check-yq-install.test.js`. Files to edit:
`test/no-torrent/shared-test-helpers-guard.test.js` (the entry `check-yq-install.test.js` of
`ABOUT_A_RUNTIME_DIRECTORY`, line 63, and the case at 150), `.github/workflows/main.yml`,
`.github/workflows/dependencies.yml`, `scripts/check.sh`, `AGENTS.md` (109, 135-147),
`docs/layout.md` (244), `test/with-torrent/README.md` (14). The comments of
`test/no-torrent/helpers-source-text.test.js` and `test/no-torrent/support/refuse-torrent.cjs`
that name the deleted script are changed to say the hook of meta holds the patterns.
Unarchived OpenSpec changes that name the script are changed only where they are live
instructions; the implementer lists them with `git grep`.

## Decisions

### The App's commit message

`dependencies.yml`, step "Test every commit, oldest first", checks the message of each commit
the App prepares, because the App bypasses the rulesets (issue item 2). The line
`sh .githooks/commit-msg "$RUNNER_TEMP/commit-msg"` becomes
`sh scripts/commit-msg.sh "$RUNNER_TEMP/commit-msg"`; the file is `.githooks/commit-msg` moved
with `git mv`, rules unchanged. Its header comment drops the sentence about
`core.hooksPath` and says it is run by `dependencies.yml`. `yq-install` before the loop is
dropped (nothing after it reads a workflow with yq), and `all` no longer needs it.
`commit_msg_bot`, which checked that the loop calls the hook, is deleted; the new test
`commit-msg.test.js` is the check of the script's rules (the one named in the issue's
AC1).

### Tests start no real torrent

Only the static half is dropped. `test/no-torrent/support/refuse-torrent.cjs` and
`test/no-torrent/refuse-torrent.test.js` stay: `npm test` still makes WebTorrent throw on
construction. The patterns of the deleted script (`FORBIDDEN`, `ALLOWED`) move into
`meta/bots/claude-hook.mjs` in one copy (meta's part, H6), so this repository keeps no copy.

### `.npmrc`

`.npmrc` has `save-exact=true` (fact 6). The hook H3 relies on it; no change here, and a
missing file would be added by the implementer.

## Unknowns

None that the design rests on. Whether the deleted `yq-install` is still wanted by H4 is
meta's: this repository keeps no copy of `workflow_pins`.
