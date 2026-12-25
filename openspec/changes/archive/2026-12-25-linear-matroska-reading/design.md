# Design: linear Matroska reading

Issue torrent-tv/meta#582. Code references are to commit `2a9c2e02`; paths without a directory are under `services/media/container/`.

## Measurements

Node 24.23.0, this Mac, 2026-12-25, pure modules of `2a9c2e02` or copies of the
loop, milliseconds. "Issue" marks the numbers of the issue's table. "Prototype"
is the replacement written outside the repository and run on the same input.

## The time test

One test per place. It builds the input at size `n` and `16n`, runs each several
times, takes the least time of each, the processor time of the test's own thread
(`process.threadCpuUsage()`), and requires the ratio to be below 64 (the
geometric mean of 16, linear, and 256, quadratic). A measurement
repeats the operation until its time is several steps of the clock, which the test
measures (`test/no-torrent/helpers/thread-time.js`); `n` is small enough that
`2a9c2e02` finishes `16n` within the run's limit. Where a cost is a product of
two counts, both counts scale with `n`; each section names them. Tests import
pure modules only, never a module that starts a torrent.

## 1. Matroska tags, chapters and long lists

`simpleTags` (`matroska-work-tags.js:60`) and `chapterTitlesOf` (`:264`) recurse
once per nesting level; `tagsByLevel` spreads one tag's list into `push`
(`:102`). Issue: throws at 6000 levels and at 150,000 tags.

Order to keep: both readers are pre-order: an element's own entry, then its
children, then its next sibling. An `EditionEntry` contributes only its
children; any other non-`ChapterAtom` element contributes nothing and is not
entered; a hidden chapter is left out but its children are read.

Replacement: a stack of `iterateElements` generators, each with the end it was
given. Take the next element from the top; after adding its entry, push the
generator of its children with the same `limit` as now; pop a finished one.
`tagsByLevel` appends in a loop.

The same spread is at `MatroskaContainer.js:1801` (`lacking.push(...named...)`,
one `CuePoint` naming many tracks; a copy throws at 130,000 and not at 100,000),
`MatroskaContainer.js:575` (`Math.max(...ends)`) and `:1222`
(`Math.min(...starts)`), and the prerolls of the requested tracks at `:875` and
`:1233` (`Math.max(0, ...requested.map(...))`), which grow with the same list of
tracks. Each becomes a loop with the same value.

Other recursive readers of file data are bounded by `CHAPTER_LIMITS`
(`chapters.js:14`, depth 64): `matroska-chapters.js`, `navigationSections`.

Test: tags and chapters nested deeper, and lists longer, than the values that
throw on `2a9c2e02`, with the order asserted; time at `n` and `16n` entries.

## 2. Matroska cluster walk and cue take-back

`matroska-clusters.js`, `walkHeldClusters`. Its quadratic parts:

| Line | Work today |
| --- | --- |
| 227 `rootOf`, called at 747 and 1128 | walks the parent chain for every cluster |
| 302 `queue.shift()` | shifts an array of all Cues entry points |
| 300, via 546 | filters all starts after every accepted candidate |
| 460 `taken` | rebuilds and sorts all known spans for every step of the search |
| 484, 493, 502 | sorts the searched intervals again for every addition |
| 523 `knownSpans(state).some` | builds and scans all spans for every candidate |
| 557 `neighboursOf` | scans all starts for every verified candidate |
| 641 `allTrackNumbers.includes` | scans the tracks for every block |
| 750 | each searched start against each established one |
| 766 `while (grew)` | scans all starts once per level of descent |
| 900 `new Set(subtitleTrackNumbers)` | built for every cluster |

Issue (lines 460, 523), 100 calls at 2000, 4000, 8000 clusters: 7, 8, 15 (each
call linear; the calls are one per candidate). Whole walk on `2a9c2e02`: one
chain of 1000, 4000, 16,000 clusters: 31, 459, 10,243; searched, separated
clusters, 500 and 8000: 22 and 4631; half chained and half searched, 1000, 4000,
16,000: 20, 271, 4677; 1000, 4000, 16,000 clusters with as many subtitle tracks:
38, 659, 16,440; one cluster of 2000, 16,000, 32,000 blocks and as many tracks:
6, 57, 187.

Replacement:

- A new `OrderedMap.js`: a balanced search tree over integer keys (`set`,
  `delete`, `floor`, `higher`), `O(log n)` each. `floor(key)` and `higher(key)`
  answer `[key, value]`, or `null` when there is none. An array with insertion
  would move the later entries on every insertion in the middle.
- Over it, a union of inclusive intervals (merged on insertion).
- Built once per pass from `state`, and only where the file has no Cues, the one
  case in which there is a search: `taken` (searched intervals and known spans
  `[at, end - 1]`), `inside` (`[at + 1, end - 1]` of each span), and the cluster
  starts by position. `state.scanned` is kept as such a union between passes.
  The first uncovered sub-interval of `taken` is what `subtract(...)[0]` gives
  now; `inside` holding `at` is what line 523 asks.
- A span and a cluster start are noted where `kind` and `end` are set: in
  `extendChains`, and for an accepted candidate after its chain has been
  followed (line 546 may overwrite the verified `end` with `null` for an unknown
  size; nothing asks in between).
- `neighboursOf` is `floor(at - 1)` and `higher(at)` of the cluster starts.
- `extendChains` reads its queue by index. After an accepted candidate it is
  given that start alone: every other unstepped start was tried earlier in the
  same pass against the same held ranges. The one difference from now: a start
  whose header read threw "not available" is tried again on the next pass.
- The track numbers of the plan as sets, once per pass.
- `rootOf` with path compression in a map that lives for one pass. A parent is
  always at a lower position, so there is no cycle; only a start without a
  parent ever gets one (`addStart`, lines 355-357), which keeps compressed
  pointers valid; a deletion removes all descendants with it.
- Contradiction: the established starts in an ordered map, and the union of their
  `[at + 1, end - 1]`. A searched start is contradicted when the first
  established position after it is before its end, or that union holds it. With
  no searched start nothing is built.
- Descendants of contradicted starts in the order the fixpoint adds them now:
  a child of a directly contradicted start is in pass 1; any other child is in
  its parent's pass when the parent stands earlier in `starts`, and in the next
  one when it stands later. Sorted by pass, then by place in `starts`. So
  `withdrawn` keeps its order.

Measured: the prototype, and then the code of this change, gave the same results, `starts`, `done`, `unreadable`,
`candidates`, `rejected`, searched union and counters as `2a9c2e02` on 30,000
generated files over 240,000 passes with pieces arriving (8266 passes after a
contradicted start, unknown sizes, junk holding the Cluster ID, wrong Cues entries).
Prototype: one chain 1000, 4000, 16,000: 6, 14, 49; searched 500, 8000: 3, 37;
half and half 16,000: 45; subtitle tracks 16,000: 50; blocks 32,000: 37.

Memory kept between passes, 200,000 separate searched intervals: 96 bytes each as
the union and 72 as today's list, 112 and 72 at positions past 2^31. A cluster
start, unchanged, takes 142 and 157.

`services/media/SubtitleCues.js:349` then takes each withdrawn position back by
reading every cue of every track (`takeBack`, line 380). Copy, withdrawn equal
to cues, 1000, 4000, 16,000: 5, 23, 360. Replacement: one pass per track that
groups the cues of all withdrawn positions; append each track's `seq` list in
the order of `withdrawn`, then of the cues.

Test: the five walk shapes above (one chain; searched, separated; half and half;
as many subtitle tracks; one cluster of as many blocks and tracks, at the sizes of
`test-plan.md`), at `n` and `16n`; take-back with `n` positions
and `n` cues.

## 3. One walk for one arrived piece

`warmSubtitleCues` (`services/media/SubtitleCues.js:450-453`) runs on every
arrived piece and calls `cuesHeldFor` for every text track. Each call runs a
whole walk pass and asks the torrent thread for the held ranges again
(`heldReaderOf`, lines 257 and 340). A Matroska pass reads the blocks of every
subtitle track whatever track it is asked for (`readHeldCues`,
`MatroskaContainer.js:1403`), so the passes after the first repeat it: tracks
times clusters for one arrival. A pass with nothing new, every cluster read,
4000, 8000, 16,000 clusters: 217, 1183, 5937 on `2a9c2e02`; 2, 5, 10 with the
walk of section 2.

Replacement:

- the held ranges are taken once per call of `warmSubtitleCues` and given to
  every pass of that call;
- `Container` gets the getter `walksEveryTrack` (false), `MatroskaContainer`
  answers true, a container without it counts as false;
  then the walk runs once, for the first track, and every other track is
  answered from the held cues with the same covered and indexed counts.

Each track's entry is computed as now. One difference: today a later track's
pass can go on to read the clusters the first one left for the next run; now
they wait for that run, which the walk already asks for (line 346). The same
cues get the same `seq` order and may arrive in two pushes instead of one.
Pieces arriving during the call are read by the next run, as arrivals are
coalesced (`utils/coalesce.js`).

Test: `n` text tracks and `n` clusters through `warmSubtitleCues` with a fake
source; one walk and one request for ranges per call.

## 4. A declared track looked up for every block (acceptance criterion 4)

`matroska-packets.js:124` scans the declared tracks for every block of a track
the walk does not record. Copy with blocks equal to tracks, 1000, 2000, 4000,
8000: 0.3, 1.5, 5.6, 19. The cost is blocks times tracks, both stated by the
file: superlinear, so it is fixed: a set of the declared numbers, built once per
call. Two tracks and a million blocks cost 5 today.

Test: `n` blocks and `n` tracks.

## 5. Held runs asked for every cluster (acceptance criterion 7)

Whether bytes are held, and to where a held run reaches, was found by reading the
list of held runs from its start: `rangeHolds` (`services/media/SubtitleCues.js`),
`runEndFrom` (`matroska-clusters.js`) and `ChapterBytes.bytes` (`chapters.js:36`).
The runs are up to half the file's pieces, and the questions are as many as the
clusters, samples or elements. As many runs as clusters, the walk of section 2,
1000, 4000, 16,000: 12, 60, 1045.

Replacement, in `utils/byte-ranges.js`, the one file of `utils/` the containers
may import: `runEndFrom(ranges, start)` halves the list and answers one past the
last byte, or `start` where it is not held. A stretch is held when that is past
its last byte. `heldRangesOf` (`services/torrent/worker/held-bytes.js`) gives runs
ascending and apart, which the first two use as they come.

The list of `ChapterBytes` can be out of order and overlap: `readMp4Chapters`
appends the range of the `moov`. `byFurthestEnd` puts it in order once per reader:
sorted by start, each range ending at the furthest end up to it. One listed range
holds a stretch exactly when the furthest end of those that begin no later than
the stretch is not before its end, so the answer is today's; ranges that touch are
not joined, because a stretch across two of them does not count as held.

Test: as many held runs as clusters, as MP4 samples and as elements before the
chapters, at `n` and `16n`; equal answers on generated runs, edges included.

## Not changed

- Recursion over chapters elsewhere is bounded by `CHAPTER_LIMITS`
  (`chapters.js:14`, depth 64): `matroska-chapters.js`, `navigationSections`.
- One pass for one arrived piece stays linear in what is held: the walk pass
  reads every known start (10 at 16,000 clusters with section 2), the MP4 pass
  every sample of the track (copy: 0.1 at 16,000), and a track with new cues
  sorts its held cues (`SubtitleCues.js:361`, copy: 0.1 at 8000), finalizes all
  of them and detects the language over their text (finalize, join and detect:
  4.3 at 8000 cues; `franc` itself reads at most 2048 characters). One run at a
  time per file, so the thread is held for one linear pass. The total over a
  download is arrivals times what is held, which grows faster than the file; a
  total proportional to the file needs the walk and the cue lists to keep their
  state between passes, a redesign that is not in this change.

## Files

`services/media/container/matroska-work-tags.js`, `matroska-clusters.js`,
`matroska-packets.js`, `MatroskaContainer.js`, `Container.js`, the new
`OrderedMap.js`, `chapters.js`, `services/media/SubtitleCues.js`,
`utils/byte-ranges.js`, `docs/layout.md`. No other
change of this issue touches them.
