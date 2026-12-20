# Tasks: Every commit of a pull request adds a changeset

Parent: torrent-tv/meta#546, proxy part. Branch `ci/ttv-546-atomic-commits`. The changeset
block of `scripts/check.sh` and `.githooks/pre-push` are the same in server, ha-addon and infra
(their own pull requests and copies of this change). The pull request is one atomic commit with
one changeset (design, "Where folding happens").

## Acceptance criteria

The ids are those of the issue. AC-1 (the rule in `meta/AGENTS.md`) is meta's.

- AC-2: `bash scripts/check.sh commit-changesets <base> <head>` fails, naming the commit, when a
  commit of the range adds no changeset or is a merge commit, and when a spec-only commit precedes
  a commit with a changeset; it passes a range of commits that each add at least one (a commit
  with two passes), also after that range is rebased onto a `main` the version job rewrote. Check: the test file of
  task 1.6 and `bash scripts/check.sh changesets-selftest`.
- AC-3: `bash scripts/check.sh changesets-selftest` passes and holds every case of design,
  "Self-test". Check: its output lists each case with `ok:`.
- AC-4: job `checks` of `main.yml` has the step `Every commit of the pull request adds a
  changeset`, `if: github.event_name == 'pull_request' && matrix.head`, running
  `bash scripts/check.sh commit-changesets origin/main "$HEAD_SHA"`. Check: the test file of task
  1.6 reads the workflow text; the scratch-repository run of the check on bad input is listed in
  the pull request.
- AC-5: `.githooks/pre-push` (mode 100755) refuses a push of a branch with a commit that adds no
  changeset and the remote branch stays absent; it passes an atomic branch, a branch deletion and
  a tag push; it refuses when the remote's `main` cannot be fetched. Check: the test file of task
  1.6 and `changesets-selftest`, both in a scratch repository with a bare origin.
- AC-6: the changeset block of `scripts/check.sh` equals the other three repositories' apart from
  `CHANGESET_DIR` and `CHANGESET_EMPTY_ALLOWED`, and `.githooks/pre-push` is byte-identical in the
  four. Check: `diff` of the block and `git hash-object .githooks/pre-push` in each repository,
  once all four are merged.
- AC-7: `AGENTS.md` names `commit-changesets` and the pre-push hook in "Checks scripts, changesets
  and release path", and no longer says that `changeset-format` checks a changeset per commit.
  Check: `grep -n 'commit-changesets\|pre-push\|adds a changeset each' AGENTS.md`.

## 1. Code

- [ ] 1.1 `scripts/check.sh`: `commit_changesets` in the changeset block after `changeset_format`
      (design, "The check"); dispatcher line and both usage lines name `commit-changesets`.
- [ ] 1.2 `changesets_selftest`: the cases of design, "Self-test".
- [ ] 1.3 `.github/workflows/main.yml`: the step of design, "The workflow step".
- [ ] 1.4 `.githooks/pre-push`: the file of design, "The hook", mode 100755.
- [ ] 1.5 `AGENTS.md`: AC-7.
- [ ] 1.6 `test/no-torrent/check-commit-changesets.test.js` (test writer): copies
      `scripts/check.sh` and `.githooks/pre-push` into scratch repositories; no network, no
      torrent.
- [ ] 1.7 A changeset for `"@torrent-tv/proxy"` (`.changeset/`), plain text.
- [ ] 1.8 Archive this change in the same commit (it completes it), then run `npm test` and
      `bash scripts/check.sh changesets-selftest`; fold into one commit before the first push.

## 2. Test plan

Written by the test writer (skill `writing-tests`).

### Scope and risk

1. In scope: the `commit_changesets` function and its dispatcher line in `scripts/check.sh`
   (AC-2), the step in `.github/workflows/main.yml` (AC-4), `.githooks/pre-push` (AC-5), all in
   `test/no-torrent/check-commit-changesets.test.js`. Risk area: release scripts, high: a wrong
   pass lets a role-split history reach `main`, a wrong refusal blocks every push.
2. Out of scope: the cases of `changesets_selftest` (task 1.2 is the implementer's code, written
   from design, "Self-test"; AC-3 is checked by running it); the text of `AGENTS.md` (AC-7, a
   `grep`); the byte equality across four repositories (AC-6, a `diff` once all are merged);
   `fixup!`, `squash!` and `amend!` subjects (refused by `.githooks/commit-msg` and the commitlint
   step, design fact 6); `changeset-format` and `copies`, unchanged.

### Types and levels

One level, integration: the real `scripts/check.sh` and `.githooks/pre-push` copied into a scratch
git repository under the temp directory, with a bare repository beside it as `origin`. Only git and
bash run: no network, no torrent. The workflow case reads `main.yml` as text. Command:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/check-commit-changesets.test.js`.
Exit command of the pull request: `npm test`.

### Cases

AC-2, `commit-changesets <base> <head>`:

1. Refused and named by its short hash: a commit with no changeset; a merge commit; a spec-only
   commit before a commit with code and changeset (only the spec commit is named); several
   commits with no changeset in one run are all named, and a commit with two changesets between
   them is not; a commit that adds only `README.md` and
   `config.json` of `.changeset/`; a commit that edits a changeset already on the branch.
2. Passed: a commit that adds two changesets; two commits that each add one (the success line is
   `every commit of the pull request adds a changeset`); the same after a rebase onto a `main` that the version
   job rewrote; an empty range (boundary).
3. Without arguments the range is `origin/main..HEAD` (a local `main` that would hide the commit
   is set).
4. A range git cannot read fails closed, with no success line: a base that does not resolve
   (`origin/nonexistent`) and a head that does not resolve (`deadbeef`).

AC-4: the step exists with its `if:` and `run:` lines and comes after the changeset format step.

AC-5, `.githooks/pre-push`: executable; refuses the role-split branch and the remote branch stays absent;
passes a branch with a commit of two changesets, an atomic branch and the hook runs the
check (its output line is on stderr); passes a branch deletion without running the check; passes a
tag push; refuses when the remote's `main` cannot be fetched (a bare remote without `main`);
checks against the remote's current `main`, not a stale `origin/main`.

Not covered: a push to `main` itself (checked like any branch, design); a remote that does not
exist (same code path as the missing `main`).

### Rules and exit

Every test is marked `todo` with its AC id and fails now: `scripts/check.sh` answers `commit-changesets`
with its usage text and exit 2, `main.yml` has no step, and `.githooks/pre-push` does not exist
(measured 2026-12-20: 20 of 20 fail for these reasons). Tests use no timers; each has a 60 s bound
as a backstop. Mutation check against a throw-away copy of the design's code: 18 mutants of the
check, the dispatcher, the hook and the workflow step, each killed.

Amended 2026-12-20 for the owner's decision that a commit adds at least one changeset: 7 of 20
cases changed or affected by the success line fail until the code follows (measured 2026-12-20); a
mutation run of the 7 against a throw-away copy of the amended code killed 6 mutants (refuse two,
refuse one, old success line, old step name, stop at the first bad commit, a hook that always
fails).
