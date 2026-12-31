# Tasks: The delivery trace has no row `SessionRetry` (proxy)

Issue torrent-tv/meta#574. One commit (changesets: proxy `patch`, `contract/.changeset/` `minor`).

- [x] 1.1 `contract/delivery-trace.js`: remove `SessionRetry` from `DELIVERY_ROW_IDS` and from its `register` line. AC 6.
- [x] 1.2 Archive this change in the same commit.

## Acceptance

| AC 6 | Check |
|---|---|
| A record of the row `SessionRetry` | refused as an unknown row |
| `PlaylistRetry`, `HlsCancel` | accepted |
