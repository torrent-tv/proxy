## Why

The viewer's progress answer reads whole stored pieces and parses them in one go: 5.2 to 11.3 % of a core
with two viewers and single tasks of 500 to 760 ms, proxy 2.121.2 on Home Assistant (torrent-tv/meta#574,
AC 5.16). The ranges are read at a piece's closing and kept, and then lost: `clearUpAfter`, called at
every run's end, discards what is held of the output when it removed an unfinished file, and the next
reading of the directory drops the kept ranges of every piece. The log of that check has 284 such lines.

## What Changes

- What was read of a piece at its closing is there when the forecast asks.
- A piece with nothing kept is read outside the progress answer, in turns with other work, once; until
  then the forecast treats it as unknown.

## Capabilities

### New Capabilities

- `segment-media-ranges`: what is kept of a stored piece's samples and when a piece is read.

## Impact

`services/storage/segment-store/SegmentStore.js`, the forecast's reading of pieces.
