# Design: Refuse a commit that holds only OpenSpec or changeset files

Issue: torrent-tv/meta#546. Anchors are of `origin/main` at `09fc2629` and of this change.

## Facts

1. `scripts/check.sh`, `commit_changesets`: before this change it fails a merge commit and a commit
   with no added changeset (`changeset_files`), and looks at no other path.
2. Measured 2026-12-20, `git diff-tree -z --root -r --no-commit-id --no-renames --name-only
   <commit>` lists every path a commit changes, also for a root commit, NUL-separated and as is.
   Without `-z` git quotes a non-ASCII path (`"openspec/specs/\321\201...md"`), and the pattern,
   anchored at `openspec/`, sees the leading quote (the reviewer's measurement: a spec with a
   non-ASCII name plus a changeset exited 0). `awk -v RS='\0'` on this Mac (BSD awk 20200816)
   reads one record out of `a\0b\nc\0` (paragraph mode); `tr '\0' '\001'` then `RS='\001'` reads
   two, with the newline kept inside the second.
3. `grep -c` with `|| true` is the form the function already uses (`count=`), so a count of zero
   under `set -euo pipefail` does not stop the script and no `grep -q` closes a pipe early.
4. Measured 2026-12-20 on a clean `origin/main` worktree: `node --test
   test/no-torrent/check-commit-changesets.test.js` ran 22 tests, 11.6 s; `bash scripts/check.sh
   changesets-selftest` 3.3 s.
5. Measured 2026-12-20 on the new cases before the code change: in the test file the archive-only,
   spec-only and nested-changeset cases fail (the check passes them), the atomic and docs-only cases
   pass; in `changesets_selftest` run on the old function the same three cases print `expected
   fail, exit status 0`.
6. The block is copied byte-identically into server, ha-addon and infra, which differ in
   `CHANGESET_DIR` (ha-addon: `"$ADDON/.changeset"`) and `CHANGESET_EMPTY_ALLOWED`. So the path
   pattern is generic: `^(openspec/|(.*/)?\.changeset/)`.
7. `changeset_files` finds only notes under `CHANGESET_DIR`, so a commit with a nested changeset
   and no other file passes the old check only where `CHANGESET_DIR` is that nested folder
   (ha-addon).

## Decision

After the changeset count, per commit:

```bash
other=$(git diff-tree -z --root -r --no-commit-id --no-renames --name-only "$commit" | tr '\0' '\001' |
  awk -v RS='\001' '$0 !~ /^(openspec\/|(.*\/)?\.changeset\/)/ { n++ } END { print n + 0 }')
if [ "$other" -eq 0 ]; then
  echo "::error::<h> <subject>: holds only openspec/ and changeset files; fold it into the commit of the change it belongs to"
  status=1
fi
```

A commit with no changeset keeps its message and is not reported twice (`continue`). Each path is a
record of `awk` and is counted when it matches nothing; a newline inside a path does not split it.
Nothing is piped into `grep -q`. The closing remedy names the OpenSpec
files beside the changeset.

## Cases

| Commit | Result |
| --- | --- |
| `openspec/changes/archive/2026-12-20-x/...` + changeset | fails |
| `openspec/specs/x/spec.md` + changeset | fails |
| code + spec + archive + changeset | passes |
| `README.md` + changeset | passes |
| `addon/.changeset/x.md` only, `CHANGESET_DIR=addon/.changeset` | fails |
| `openspec/specs/спека.md` + changeset (non-ASCII name) | fails |
| `docs/спека.md` + changeset (non-ASCII name) | passes |

## Unknowns

Paths are decoded as git writes them with `-z`: bytes, no quoting. Whether CI's GNU awk reads
`RS='\001'` like this Mac's is shown by the self-test run in CI (the non-ASCII case fails if it
does not); it is a single-character `RS`, which POSIX awk defines. None else. A change that is only a spec, with no code, has no commit of its
own: it is folded with the change that needs it.
