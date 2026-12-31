## Why

In a watched directory the segment store calls `stat` for every held piece at each bulk question
(`provenNumbers`, `filesHeld`, `sizesOf`, `revisionOf`, `largestPiece`, `inventory`, `stats`):
4.3 to 7.8 % of a core on the main thread, proxy 2.121.2 on Home Assistant (torrent-tv/meta#574, AC 5.15;
since torrent-tv/meta#604). Clearing up after a run also discards what is held, so the directory is
listed and every piece read again.

## What Changes

- In a watched directory the bulk answers cost no file system call for pieces nothing was reported about.
- The readiness of one asked piece keeps its own check of that piece's media and proof.

## Capabilities

### New Capabilities

- `segment-store-holdings`: how the segment store answers what an output holds.

## Impact

`services/storage/segment-store/SegmentStore.js`.
