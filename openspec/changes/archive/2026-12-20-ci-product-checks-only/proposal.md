# Proposal: CI checks the product; the process is checked where the work is done

Issue: torrent-tv/meta#553 (this repository's part; server, ha-addon and infra have their own
copy of this change; the agent hook, the rulesets and `meta/AGENTS.md` are meta's part).

## Why

`Checks` and `scripts/check.sh` carry two kinds of check. Product checks (lint, tests, builds,
the pull request's changeset) say whether the code works. Process checks say how the work was
done: the branch name, the commit header, the dependency pins, the shape of each commit, and
the rule "Tests start no real torrent", which is an instruction for the agent that writes the
tests. The commit checks were also written for a special case: `commit-changesets` refuses
"a commit whose every path is under `openspec/` or a `.changeset/` folder" instead of checking
`meta/AGENTS.md`, "Process" rules 2 and 3 (rebase flow, atomic commits, one task one commit, a
changeset in each commit, the OpenSpec change archived in its commit).

The owner, 2026-12-20: «мы должны проверять рабочие подходы определенные на уровне проекта а
не эту херь!!!»; «одна задача - один комит»; «убери ка нахуй прекомит и препуш хук. все
проверки должны быть в хуках клода и кодекса»; «убери хук комит месседж в сраку»; «тогда
именование веток и комитов иди и задай в рулсетах»; «при установке зависимости проверяй а не
каждый раз в пайплайне»; on "Tests start no real torrent": «это инструкция ДЛЯ ТЕБЯ, хук должен
быть кодекс и клод. убрать»; «какой нахер смотрит на майн?!».

This change replaces `atomic-commits-by-process`, which kept a process check in CI under
another name.

## What changes

1. `.github/workflows/main.yml`, job `checks`: the steps `Commit messages follow Conventional
   Commits`, `Branch name names a task`, `Dependencies are pinned exactly`, `yq is the pinned
   version`, `Workflow tools are pinned exactly`, the three `The dependency job ...` steps,
   `Workflow checks fail on bad input`, `Changeset checks fail on bad input`, `Pull request
   carries no copy of a commit on main`, `Changesets of the pull request are plain text without
   markers`, `Every commit of the pull request adds a changeset and holds more than openspec/ or
   changeset files`, `Commits do not change an existing changeset` and `Tests start no real
   torrent` are deleted (design, "Steps of job `checks`"). Kept: `Pull request adds a
   changeset`, the install, `Lint and tests`, the builds, `Required checks`.
2. `scripts/check.sh`: the subcommands `pins`, `guard`, `copies`, `changeset-format`,
   `commit-changesets`, `changesets-selftest`, `yq-install`, `workflow-pins`, `workflow-tokens`,
   `workflow-refs`, `commit-msg-bot`, `workflow-selftest` and their functions, helpers and
   constants that no other user needs are deleted; `all` runs `tools && install && tests &&
   image` (design, "Functions of `check.sh`").
3. `scripts/check-tests-start-no-torrent.mjs` is deleted with `guard`; its patterns move into
   `meta/bots/claude-hook.mjs` (meta's part). `test/no-torrent/support/refuse-torrent.cjs`, the
   runtime half, and its test stay.
4. `.githooks/` (`commit-msg`, `pre-push`) is deleted. The rules of `.githooks/commit-msg` move
   unchanged to `scripts/commit-msg.sh`; the step "Test every commit, oldest first" of
   `dependencies.yml` runs it there, and no longer runs `yq-install` or the `all` steps that
   needed yq.
5. Tests: `test/no-torrent/check-commit-changesets.test.js` and
   `test/no-torrent/check-yq-install.test.js` are deleted; `shared-test-helpers-guard.test.js`
   loses the case that runs the deleted guard; a test of `scripts/commit-msg.sh` is added.
6. `.npmrc` holds `save-exact=true` (it does, in the one package directory of this repository);
   nothing changes.
7. `AGENTS.md`, "Checks" and "Checks scripts, changesets and release path", and `docs/layout.md`
   state the above. Every live use of a removed name or path is changed; archived OpenSpec
   changes and CHANGELOG entries are history and stay.

Where each dropped check goes (design, "Steps of job `checks`", last column): branch name, commit
header and message line length to the rulesets of this repository (meta applies them after its
pull request merges); atomic commits, changeset text and "Tests start no real torrent" to the
agent hook of `meta/bots/claude-hook.mjs`; dependency pins at install time to the same hook and
`.npmrc`; the rest nowhere.

## Out of scope

The agent hook, the rulesets and `meta/AGENTS.md` (meta#553, meta's part); the squash ban and
the gh-as merge gate (unchanged); rewriting `main`; release App behaviour; `Required checks`
(kept for now); `changeset status` in `Pull request adds a changeset` (kept).
