# Tasks: Refuse a commit that holds only OpenSpec or changeset files

Parent: torrent-tv/meta#546, proxy part. Branch `ci/ttv-546-spec-only-commits`. One atomic commit.

## Acceptance criteria

- AC-1: `bash scripts/check.sh commit-changesets <base> <head>` fails, naming the commit with the
  remedy, for a commit whose paths are all under `openspec/` or a `.changeset/` folder; it passes
  a commit with any other path, a non-ASCII path included (paths are read with `-z`). Check: `test/no-torrent/check-commit-changesets.test.js` and
  `bash scripts/check.sh changesets-selftest`.

## 1. Code

- [x] 1.1 `scripts/check.sh`: the path check in `commit_changesets`.
- [x] 1.2 `changesets_selftest`: the cases of design, "Cases"; cases that held a bare changeset now
      carry a code file.
- [x] 1.3 `test/no-torrent/check-commit-changesets.test.js`: the same cases.
- [x] 1.4 `AGENTS.md`: the refusal in one clause.
- [x] 1.5 A changeset, plain text.
- [x] 1.6 Archive this change in the same commit.
