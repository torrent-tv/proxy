# Design: Every commit of a pull request adds a changeset

Issue: torrent-tv/meta#546. Facts first, each with its anchor, then the analysis. Line numbers
are of `origin/main` at `8ac6fe5e` (proxy) unless another repository is named.

## Facts

1. `scripts/check.sh:147-150`: the changeset block (`copies`, `changeset_files`,
   `changeset_problem`, `changeset_format`, `changesets_selftest`) is the same in proxy, server,
   ha-addon and infra; only `CHANGESET_DIR` and `CHANGESET_EMPTY_ALLOWED` differ (proxy, server,
   infra: `.changeset`, `no`; ha-addon: `"$ADDON/.changeset"`, `yes`).
2. `scripts/check.sh:175-179`: `changeset_files <commit>` lists the changeset notes a commit adds
   (`git diff-tree --diff-filter=A --no-renames`, without `README.md` and `config.json`).
   `changeset_format` (214-235) checks only the text of each added changeset.
3. `.github/workflows/main.yml`: the pull request steps of job `checks` are
   `Pull request adds a changeset` (344, `changeset status --since=origin/main`), `Changeset
   checks fail on bad input` (347), `Pull request carries no copy of a commit on main`,
   `Changesets of the pull request are plain text without markers` (356) and `Commits do not
   change an existing changeset` (359); each runs on `github.event_name == 'pull_request' &&
   matrix.head`. The job `plan` (165-191) adds a `Checks of <sha>` leg for every commit of the
   pull request that adds a changeset, besides the head.
4. No workflow of the four repositories sets `core.hooksPath` (`git grep -n hooksPath
   origin/main -- .github` finds nothing in any of them); `dependencies.yml` runs
   `.githooks/commit-msg` by path only. So no hook runs on a push from a workflow.
5. Pushes that are not a pull request, by the release App: `version` (force-push of `main`,
   `main.yml:26`), `dependencies.yml` (one commit per update, each made after `changeset`
   wrote one note, `dependencies.yml:122-133`, `222`, `266`), the server's `install` job into
   infra (`server/.github/workflows/main.yml:675-677`, one note per commit), and `rebase-prs`
   (`main.yml:563-643`), which replays the commits of each open pull request with
   `git rebase --onto` and force-pushes the branch, so the pull request runs again.
6. Measured 2026-12-20 on this Mac: `.githooks/commit-msg` and the commitlint step's CLI
   (`@commitlint/cli@21.3.0` with `commitlint.config.mjs`, `defaultIgnores: false`) both refuse
   the headers `fixup! fix(x): keep the track #ttv-1`, `squash! ...` and `amend! ...` (exit 1)
   and pass `fix(x): keep the track #ttv-1` (exit 0). So a `fixup!` commit can neither be made
   with the hook on nor reach `main` through `Checks`, and `git rebase --autosquash` cannot be
   the way to fold.
7. Pull request authors of the last 200 pull requests (`gh pr list --state all --limit 200`,
   2026-12-20): proxy `SilentImp` 43, `app/torrent-tv-implementer` 84, `app/torrent-tv-planner`
   1; server, ha-addon, infra: `SilentImp` and `app/torrent-tv-implementer` only. No other bot
   opens pull requests.
8. Open pull requests of proxy (2026-12-20): #129 (`ci/ttv-545-publish-after-rewrite`, 1 commit,
   1 changeset) and #24 (`chore/ttv-255-opening-work`, 3 commits, 0 changesets). Server,
   ha-addon, infra: none.
9. `test/no-torrent/playback-resolution.test.js` reads files under `openspec/changes/`: moving
   a change into the archive can change what a test reads.
10. `coordinator/scripts/check-tests-unchanged.sh` compares trees (`git diff --name-only
    <expected> <impl>`); it takes commit names, not branch history.
11. A prototype of the check and the hook in a scratch repository with a bare origin
    (2026-12-20): a branch of a commit without a changeset and one with it, and a merge commit
    were refused; a branch of two commits with one changeset each, a tag push
    and the soft-reset fold of the refused branch passed; a push to a remote whose `main` cannot
    be fetched was refused.

## Decisions

### The check

`commit_changesets <base> <head>` in the shared changeset block:

```bash
commit_changesets() {
  # commit_changesets <base> <head>: every commit of <base>..<head> adds at least one changeset
  # (changeset_files): no commit reaches main without one, and each carries its whole change
  # (../AGENTS.md, "Process" rule 3; torrent-tv/meta#546). A merge commit fails as a merge: main is
  # linear, so the branch is rebased instead.
  local base=$1 head=$2 status=0 commit count
  revisions_readable "$base" "$head" || return 1
  while read -r commit; do
    if [ "$(git rev-list --no-walk --count --min-parents=2 "$commit")" -ne 0 ]; then
      echo "::error::$(git log -1 --format='%h %s' "$commit"): is a merge commit; main is linear, rebase instead"
      status=1
      continue
    fi
    count=$(changeset_files "$commit" | grep -c . || true)
    if [ "$count" -eq 0 ]; then
      echo "::error::$(git log -1 --format='%h %s' "$commit"): adds no changeset"
      status=1
    fi
  done < <(git rev-list --reverse "$base..$head")
  if [ "$status" -ne 0 ]; then
    echo "Fold the task's work commits into atomic commits, each with its changeset, before the push (../AGENTS.md, \"Process\" rule 3). A merge commit: git rebase --fork-point origin/main. A commit that main already holds under another hash: git fetch origin && git rebase --fork-point origin/main"
  else
    echo "every commit of the pull request adds a changeset"
  fi
  return "$status"
}
```

Dispatcher: `commit-changesets) commit_changesets "${2:-origin/main}" "${3:-HEAD}" ;;`, and
the name in the usage lines (header comment and `*)`).

At least one, as the owner decided (2026-12-20): «коммитов без чернджсета быть не должно». A
commit with more than one changeset passes. What a commit holds, the owner (2026-12-20):
«в одном ПР потенциально может быть несколько атомарных комитов каждый со своим ченджсетом. что должно быть в атомарном комите - используй класическое определение. по сути - одна задача, один комит».
A pull request may hold several such commits, each with its changeset. A merge commit is reported as a merge, not as a missing
changeset. An unresolvable base or head (`revisions_readable`, also used by `copies` and
`changeset_format`) fails with an error naming the revision. Why merges fail:
`main` is linear (rule 2) and `version` refuses a range holding a merge commit (`main.yml`).
Why `fixup!`/`squash!` subjects are not checked here: fact 6, the commit-msg hook and the
commitlint step own the header; a second check of it would be a duplicate (rule 6).
`changeset status` stays: it also validates that the changeset names a package of the
workspace, which this check does not.

### The workflow step

In job `checks`, after `Changesets of the pull request are plain text without markers`:

```yaml
      - name: Every commit of the pull request adds a changeset
        if: github.event_name == 'pull_request' && matrix.head
        run: bash scripts/check.sh commit-changesets origin/main "$HEAD_SHA"
```

With every commit adding a changeset, the job `plan` gives every commit of the pull request
its own `Checks of <sha>` leg (fact 3), which proves that each commit passes the full checks
on its own (rule 3). No change to `plan`.

### The hook

`.githooks/pre-push`, the same file in the four repositories, mode 100755, written like
meta's `.githooks/pre-push`:

```sh
#!/bin/sh
# Refuses, before anything is sent, a push of a branch with a commit that adds no changeset
# (torrent-tv/meta#546, OpenSpec change atomic-commits-one-changeset;
# ../AGENTS.md, "Process" rule 3). Checks runs the same check on every pull request and is
# the gate; this is earlier feedback. Branch deletions and tags pass.
# Enabled by core.hooksPath .githooks (meta/scripts/setup-agents.sh). git passes the remote
# name and URL as $1 and $2, and one line per ref on stdin:
#   <local ref> <local sha> <remote ref> <remote sha>
# Every copy changes together.
remote=$1
zeros=0000000000000000000000000000000000000000
main=
status=0
while read -r local_ref local_sha remote_ref remote_sha; do
  case $remote_ref in refs/heads/*) ;; *) continue ;; esac
  [ "$local_sha" = "$zeros" ] && continue
  if [ -z "$main" ]; then
    # Once per push. stdin stays with the ref list: a transport such as ssh would read it.
    if ! out=$(git fetch --quiet "$remote" refs/heads/main 2>&1 </dev/null) || ! main=$(git rev-parse --verify --quiet FETCH_HEAD); then
      echo "pre-push: could not fetch main from $remote${out:+: $out}" >&2
      exit 1
    fi
  fi
  bash scripts/check.sh commit-changesets "$main" "$local_sha" </dev/null >&2 || status=1
done
exit $status
```

It fails closed when `main` of the remote cannot be fetched. It checks the commits the push
would add on top of the remote's current `main`, so a stale local `origin/main` does not
matter. A push to `main` itself is checked like any branch (rulesets refuse it anyway).
`git push --no-verify` is refused for agents by `meta/bots/claude-hook.mjs`.

### What the check does not refuse, and why

1. The release App's `rebase-prs`: no hook runs in a workflow (fact 4). The rebase replays each
   commit with its own changes, so a pull request of atomic commits stays atomic, and the
   pull request run after the App's push passes. A rebase that would bring back a released
   commit is refused by `copies`, as today.
2. `version`, `dependencies.yml` and the server's `install` into infra: push events, on which
   every pull request step is skipped (`if: github.event_name == 'pull_request'`); no hook runs
   (fact 4). Each of their commits adds one changeset anyway (fact 5); the version job's
   rewrite removes the changeset from commits of `main`, which is the base of the range and
   never inside it once a pull request is rebased.
3. Pull requests of other bots: none exist (fact 7). One that appears is held to the same
   rule; it would already fail `changeset status` and `Branch name names a task` today.
4. Tag pushes and branch deletions: the hook skips them; they add no commit.

Nothing is exempted by author or by name: the four cases above never reach the check, or pass it.

### Where folding happens

Role commits (the planner's spec, the test writer's tests, the implementer's code, fixes) are
local work commits; no role pushes before folding. The implementer is the first role that
pushes (`meta/AGENTS.md`, "Roles": it runs `gh pr create`), so before its first push it:

1. Archives the OpenSpec change when this pull request completes it, then runs the full
   pass/fail command (fact 9: tests may read `openspec/changes/`).
2. Writes the changeset of each atomic change.
3. Folds: `git reset --soft "$(git merge-base HEAD origin/main)"`, then one commit per atomic
   change (all staged for one; `git restore --staged .` and `git add <paths>` per change for
   several, in an order where each passes the full pass/fail command), with a message that
   passes `.githooks/commit-msg` (for one change, `-C <its code commit>`).
4. Pushes and opens the pull request.

The folded tree equals the tree that passed the pass/fail command, and
`check-tests-unchanged.sh` compares trees (fact 10), so the coordinator runs it with the
folded head as `<impl-commit>`. Every later push (review fixes, a coordinator's fix, a rebase
after the App's conflict comment) is folded the same way first: on the last commit
`git commit --amend`; on an earlier one, amend that commit on a detached `HEAD` and
`git rebase --onto HEAD <old commit> <branch>`. `fixup!` commits are not a way (fact 6). The
reviewer reviews and approves only folded heads, because no other head is ever pushed.

### Self-test

`changesets_selftest`, on branches from `origin/main` of its scratch repository:

1. `commit-changesets` fails: a commit without a changeset; the role split
   (a spec-only commit followed by a commit with code and a changeset); a merge commit.
2. `commit-changesets` passes: two commits, each with one changeset; a commit with two; the same branch after it
   is rebased onto a `main` that the version job rewrote (the `rebase-prs` case).
3. The hook, in a clone of a bare origin with `core.hooksPath .githooks` and copies of
   `scripts/check.sh` and `.githooks/pre-push`: refuses the push of the role-split branch and
   leaves the remote branch absent; lets the atomic branch through; lets a branch deletion and
   a tag through; refuses a push to a remote whose `main` cannot be fetched.

### Order across the repositories

One pull request in each of proxy, server, ha-addon and infra, each with its own copy of this
change, then meta's rules last. Meta last because its rule names `commit-changesets` and the
hook, and a sentence that says what code does is checked against that code when written
(rule 3); the four pull requests of this task are folded by their briefs before the rule is
written. Between the merges the changeset block differs across repositories, as in meta#472.
After each merge, an open pull request of role commits in that repository (fact 8: proxy #24)
fails the new step with the remedy in its message.

## Unknowns

None that the design rests on. The prototype (fact 11) ran on a scratch copy; the self-test of
task 1.2 is the on-demand proof in each repository.
