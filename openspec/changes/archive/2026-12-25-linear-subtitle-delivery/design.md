# Design: linear subtitle delivery

Issue torrent-tv/meta#582. Code references are to commit `2a9c2e02`; paths are from the repository root.

## Measurements

Node 24.23.0, this Mac, 2026-12-25, pure modules of `2a9c2e02` or copies of the
loop, milliseconds. "Issue" marks the numbers of the issue's table. "Prototype"
is the replacement written outside the repository and run on the same input.

## The time test

One test per place. It builds the input at size `n` and `16n`, runs each several
times, takes the least time of each, and requires the ratio to be below 64 (the
geometric mean of 16, linear, and 256, quadratic). A measurement
repeats the step until its time is several steps of the clock, which the test
measures (`test/no-torrent/helpers/thread-time.js`); `n` is small enough that
`2a9c2e02` finishes `16n` within the run's limit. Where a cost is a product of
two counts, both counts scale with `n`; each section names them. Time is the
processor time of the test's own thread (`process.threadCpuUsage()`), not the
wall clock. Tests import pure modules only, never a module that starts a
torrent.

How long a measurement lasts follows from the largest ratio of linear code and
the smallest of replaced code. Measured on 2026-12-25 on this Mac and in a Linux
container on it (Node 24.22.3, kernel 7.0.14, 15 processors), sizes `n` and
`16n`; a ratio is the least time at `16n` over the least at `n`:

| Code | Test, least of | System and load | Ratio |
| --- | --- | --- | --- |
| linear, largest | `pieces-spans`, 5 | Mac, Node 24.23.0, no added load, 40 runs, in the review | 30.6 to 40.6 |
| linear | `pieces-spans`, 5 | Mac, beside 40 busy processes, 28 runs | 24.9 to 38.4 |
| linear | `pieces-spans`, 5 | Linux, beside 40 busy processes, 9 runs | 22.1 to 36.2 |
| replaced, smallest | `mpeg4-packed-stream`, 3 | Mac, no added load, 8 runs | 127.0 to 250.7 |
| replaced | `subtitle-packet-demand`, 5 | Mac, no added load, 8 runs | 153.6 to 205.7 |
| replaced | `subtitle-packet-demand`, 5 | Mac, beside 40 busy processes, 3 runs | 162.0 to 183.7 |
| replaced | `wait-trace`, 3 | Linux, beside 40 busy processes, 2 runs | 201.6 to 210.5 |

The rows without added load were measured when a measurement lasted at least 3.7
steps of the clock. The helper takes 41 and 127, which gives 4.6 steps.

## 1. A held packet looked up for every withdrawn cue (acceptance criterion 4)

`services/media/SubtitleOrchestrator.js:110` copies and scans all held packets
for every cue whose end changed. Copy of lines 99-113, 1000, 2000, 4000, 8000,
16,000 withdrawn: 11, 19, 99, 284, 942; with a map: 0.2, 0.4, 0.8, 1.4, 2.8.
Superlinear, so it is fixed: a map from `seq` to packet built before the loop.
`seq` values are unique, and the new ones assigned in the loop are above every
old one.

Test: `n` cues whose ends change.

## 2. The files of an arrived piece

`bytesOfPiece` (`services/torrent/worker/worker.js:1033`) reads every file of
the torrent for every verified piece, in the torrent thread. Copy, pieces equal
to files, 5000, 10,000, 20,000: 55, 174, 699 in total.

Replacement: files lie in the torrent in index order, so their last bytes do not
decrease. Binary search for the first file ending at or after the piece's start,
then read on while a file begins at or before its end. Same entries, same order.
The order of last bytes rests on how `parse-torrent` 11.0.24 states a file
(`index.js:180-189`): its offset is the sum of the lengths before it, so its
last byte is that sum plus its own length, less one, which is not smaller than
the previous one for any length of zero or more; an empty file repeats it.
`parse-torrent` checks only that a length is a number (`index.js:130`), and
BitTorrent has no negative file length: for a torrent that states one, the
entries named for a piece can differ from a look at every file.
The function moves to `services/torrent/demand/pieces.js`, a pure module the
worker already imports (`worker.js:30`), so that its test does not load the
worker.

Test: `n` files, `n` pieces, fake torrent object.

## Not changed

- `SubtitleOrchestrator` sorts and finalizes all held cues up to three times per
  read and detects the language over them (lines 99-119): linear in the cues
  held for one read (finalize, join and detect of 8000 cues: 4.3). Reads follow
  the viewer, so the total over a film is reads times cues held.

## Files

`services/media/SubtitleOrchestrator.js`, `services/torrent/worker/worker.js`,
`services/torrent/demand/pieces.js`. No other change of this issue touches them.
`services/media/SubtitleCues.js` belongs to `linear-matroska-reading`, which
holds the walk per arrived piece and the cue take-back.
