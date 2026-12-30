# Tasks: The lines about a store hold a bounded source (proxy)

Issue torrent-tv/meta#574, stage 5. One commit (changeset: proxy `patch`).

- [x] 1.1 `contract/replica.js`, the lines `[sync] refused` and `[sync] replaced`: the bounded `source`. AC 5.1.
- [x] 1.2 Archive this change in the same commit.

## Acceptance

| AC 5.1 | Check |
|---|---|
| A `source` of 250 000 characters | both lines hold 209 of them, escaped |
| A `source` of 209 and of 210 characters | whole, and cut to 209 |
