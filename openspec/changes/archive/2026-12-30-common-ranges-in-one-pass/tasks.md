# Tasks: the ranges all tracks of a piece hold are found in one pass

Issue torrent-tv/meta#588.

The one walk rests on the order of each track's ranges, which their reader gives: `presentationRangesOf` (`mp4-boxes.js`) sorts
the samples by their start and joins a sample that starts at or before the end of the range before it, so a new range begins
after that end.

- [x] 1. `mp4-boxes.js`, `servedPresentationRanges`: one walk along the ranges held so far and those of the next track.
- [x] 2. A patch changeset, this change archived.

## Tests

Scope: `services/encode/segment-formats/mp4-boxes.js`, `servedPresentationRanges`, whose one product caller is
`fmp4Format.servedMediaRanges`. Unit level, no file, no process:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/common-ranges-in-one-pass.test.js
```

| What it must show | Before this change |
|---|---|
| The answer is that of the comparison of every pair, written in the test, over generated pieces of one to three tracks: different timescales, ranges that touch, ranges of one tick, a track without ranges; and over no track | green there; it holds the answer |
| Two tracks of 2000 ranges each: no block of the proxy's code runs more than 64 000 times (chosen: 16 times the ranges, far below the 4 000 000 pairs), counted by the block coverage of V8 | a block runs 4 000 000 times |

`fmp4-presentation-clock.test.js` and `audio-buffer-continuity.test.js` read the same function and stay as they are.
