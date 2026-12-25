# Design: warm a torrent's files once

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
two counts, both counts scale with `n`; each section names them. Tests import
pure modules only, never a module that starts a torrent.

## 1. Source preparation: files times files

Source preparation asks each video's tracks, media info and packets
(`services/viewer/SourcePreparation.js`, `#run`). Every video of the torrent is
a candidate and visible (`routes/api/sources/files/get.js:79`). Its quadratic
parts:

| Line | Work today |
| --- | --- |
| 111 | `visibleFileIndices.includes` for every packets work |
| 260-261 | `files.includes` and `related.some` for every work, every pass |
| `urgentReadyFor`, `subtitleReadyFor`, `subtitleReadOf`, `bytesChanged`, `ownsFile` | read every work; `priorityFor` (`server.js:607`) calls `subtitleReadyFor` for every demand |
| `result` | every final result runs `refresh`: all works repriced, the running pass broken and started again |

The module run with fake ports and no torrent, `F` videos:

| Shape | F | `2a9c2e02` ms | reprices | prototype ms | reprices |
| --- | --- | --- | --- | --- | --- |
| a result per read, inside the pass | 100, 200, 400 | 32, 93, 335 | 45,150; 180,300; 720,600 | 100, 400, 1600: 1, 3, 10 | 300; 1200; 4800 |
| one file selected, subtitle chosen, `F` sidecars | 100, 400 | 49, 1368 | 19,110; 291,466 | 1, 5 | 195; 763 |
| a third of the results later, one by one | 100, 400 | 47, 549 | 53,500; 854,000 | 30, 249 | 23,800; 375,200 |

A reprice does nothing in these runs; in `server.js` each one calls
`DownloadMaps` twice.

Replacement:

1. The works are also indexed by source and file, kept at the one place that
   adds and the three that delete. The per-file questions read that index, in
   insertion order.
2. A set of the visible indices, one per array: the array is replaced, never
   changed (`Viewers.js:85,119-120`).
3. Sets of the listed files and of the related file and owner pairs for the
   withdrawal loop.
4. A final result that arrives while a pass is reading a torrent records itself
   and waits; the pass goes to the end of that torrent. If another torrent
   follows, the preparation starts again from its first torrent before it waits
   for that one's candidates, and prices the works once for all the results that
   waited. This happens however often a result comes. No read is asked twice, so
   the results, and with them these restarts, come to an end and the next
   torrent is reached. If no torrent follows, the pass ends and `refresh` runs
   once. A final result that arrives while the pass waits for a torrent's
   candidates ends that wait, the way `refresh` and `forget` end it:
   nothing limits how long the candidates take, because they come with the
   torrent's metadata. The preparation starts again from its first torrent,
   prices the works once for all the results that came during the wait, and asks
   for the candidates again; the ended wait's answer is not used. Outside a
   pass, and for `needs-ranges` and `needs-memory`, as now. `refresh` called by
   anyone else, and `forget`, make the running pass out of date, as now; when
   that happens while a torrent is read, the pass no longer goes on to wait for
   the next torrent's candidates, but starts again from the first torrent.

The works asked for and their demand are the same. The prototype asked in the
same order as `2a9c2e02` in 600 generated scenarios (1-6 videos, sidecars, a
selected file, a chosen subtitle, late and terminal results). Two differences:

- Order: when a read that needed ranges answers later in the same pass, while
  the pass is reading, the reads that depend on it are asked after the rest of
  the torrent being read. `2a9c2e02` started the pass again and asked them once
  the read being made had ended (found in review with 4 sidecars).
- Time: what a result changes (a price, a withdrawal, a video that a media
  report adds or removes) is applied when the running pass ends or starts again.

Test: fake ports, the first two shapes above at `n` and `16n`; for the third, one
late result while a third of the packet reads are unanswered, at `n` and `16n`
videos and sidecars, because its total is late results times files also after the
change ("Not changed"); and the order of reads asserted for a torrent with a
sidecar and a chosen subtitle. The time measured is the processor time of the
test's own thread.

## Not changed

- A result that arrives after its pass has ended, or while the pass waits for a
  torrent's candidates, starts one pass over all the videos; so do the results
  that wait when the pass comes to another torrent, together. These restarts are
  bounded by the late results: each uses at least one and costs one pass, as a
  result after the pass does. Each such pass reprices every work: linear in the
  files for one result (400 videos, a third late: 249 for the whole run). Over one opening that is late
  results times files; removing it means steps that wake one another instead of
  a pass, a redesign that is not in this change.
- The torrents are prepared one after another. While the candidates of one are
  waited for, those after it are not prepared, as before this change.

## Files

`services/viewer/SourcePreparation.js`. No other change of this issue touches
it.
