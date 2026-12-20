# Proposal: Refuse a commit that holds only OpenSpec or changeset files

Issue: torrent-tv/meta#546 (proxy part; server, ha-addon and infra carry the same block of
`scripts/check.sh`). Extends the archived change `2026-12-20-atomic-commits-one-changeset`.

## Why

`commit-changesets` requires a changeset in each commit, so a commit that holds only an OpenSpec
archive plus a changeset, or only a spec plus a changeset, passes. Such a commit is a role split:
the spec and the archive belong to the commit of the change. The owner, 2026-12-20: «ты гандон
случаем не забыл что у нас атомарные комиты? и что блядь никаких отдельных архивов у нас нет».

## What changes

1. `scripts/check.sh`, function `commit_changesets` (changeset block, the same in the four
   repositories): a commit whose changed paths are all under `openspec/` or under a `.changeset/`
   folder (`.changeset/` or `*/.changeset/`) fails, named, with the remedy "fold it into the commit
   of the change it belongs to". A commit with at least one other path passes this part.
2. `changesets_selftest` and `test/no-torrent/check-commit-changesets.test.js`: the cases of
   design, "Cases".
3. `AGENTS.md`, "Checks scripts, changesets and release path": the refusal in one clause.
4. A changeset.

## Out of scope

Rewriting existing history (meta#545); the rule text in `meta/AGENTS.md`; other paths that
are never code (docs, `.changeset/` outside `openspec/`): a docs-only commit with a changeset still
passes, as it is a whole change of its own.
