# Design: linear Matroska reading

Issue torrent-tv/meta#582. Code references are to commit `2a9c2e02`, in sections 6 to 10 to `990d89de`; paths without a directory are under `services/media/container/`.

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

Three more were found in review and are in sections 7 to 9: children shared by
overlapping candidates, blocks shared by overlapping clusters, and bytes the search
reads again.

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
That holds for `d8305ae9`; what the repairs of sections 6 to 9 change for damaged
files is named there.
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
coalesced (`utils/coalesce.js`). A file forgotten while its plan is read is in
section 10.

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

## 6. A field lies inside its parent

`iterateElements` (`ebml-reader.js:68`) yields an element's stated size, also where it
runs past `end`; each caller bounds it, or does not. `readUint` (`:96`) loops as many
times as stated, past the buffer too, where the sum becomes `NaN`. Without a bound:

| Place | Field |
| --- | --- |
| `matroska-work-tags.js:52, 100, 123-124, 143, 296` | strings, integers, UIDs of tags and chapters |
| `matroska-clusters.js:382, 676, 678, 992, 1073` | Timestamp, PrevSize, BlockDuration |
| `MatroskaContainer.js:145, 397, 1540-1542, 1577, 1627, 1732, 1771-1790, 1855-1896, 2058, 2077` | the same in Info, SeekHead, Cues, tracks, blocks (1627 and 1732 bound the length) |
| `MatroskaContainer.js:671` | an attachment's name and type, read up to a portion past the attachment |
| `MatroskaContainer.js:1892` | an 8-byte `SamplingFrequency` past the buffer throws and the file has no tracks |
| `matroska-packets.js:111, 251` | Timestamp and BlockDuration, read whole whatever their size |

`matroska-chapters.js` checks both (`header`, `integer`) and stays.

Repair, two owners by where the bytes are, one rule (`statesInteger`: at most 8 bytes, RFC
8794 §7.2, and all of them inside the parent and the bytes held):

- `iterateElements` also yields `limit`, one past the element's last byte inside
  `end` and the buffer. The callers' own `Math.min(...)` go. `readUint(buffer,
  element)` and `readFloat(buffer, element)` (0, 4 or 8 bytes, §7.3) take the element
  and answer `null` for an invalid one, as `readFloat` does now. Strings end at `limit`.
- `ElementReader.uint(element, parentEnd)` is the same for an element read where it lies; an
  invalid one costs no read. `header()` keeps its fields: a test compares them whole.
- An attachment's name and type are read only when `field.end <= file.end`.

An invalid field is taken for:

| Field | Taken for | `main` |
| --- | --- | --- |
| Cluster Timestamp | none: the cluster is unreadable, a candidate is rejected; in the leading probe the time is unknown | past the parent: bytes of what follows, or `NaN`; longer than 8 bytes: a number such as 10^52 |
| Timestamp, BlockDuration in the packet walk | an error, as `DiscardPadding` | read |
| PrevSize | a mismatch | the same, unless the bytes happen to match |
| BlockDuration of a cue, also one past its `BlockGroup` in the cluster walk | none stated, the line is kept | a number; past the group, the line is dropped |
| `TrackType` | an unknown type: the track is still counted | the same (`NaN`) |
| `TargetTypeValue` | an unknown level: its tags are not used | the same (`NaN`) |
| Tag UIDs, `TagDefault`, `ChapterFlagHidden`, track flags | as a value that is not 0; `FlagDefault` as not 1 | the same (`NaN !== 0`) |
| `TrackUID`, `TagTrackUID` as a key | none | the bytes up to the buffer's end |
| `TrackNumber` | `NaN`: the track is still counted, so `declaredIndex` of the later ones does not move | the same |
| CueTime, CueTrack, CueClusterPosition, CueDuration | absent, with its reason in `unread` or `lacking` | `NaN` as a time or a position |
| SeekID, SeekPosition | the entry is left out | `NaN` as a position |
| TimestampScale, Duration, DefaultDuration, seek preroll, codec delay | absent | the same, or `NaN` |

`null * x` is 0: a time is multiplied only after the check
(`matroska-clusters.js:382`, `MatroskaContainer.js:1578`).

Measured, before and with the prototype: a 16-byte tag stating 2^28, 2^30, 2^32: 349, 1371,
18,603 and 0; a 22-byte cluster: 354, 1370, 18,504 and 0; `TagString`s past
their `SimpleTag`, 500 and 8000: 2.8, 750 and 0.3, 2.2, peak memory of the process at 8000
2843 and 95 MiB; 32,000: out of memory and 9.0 with 261 MiB; attachment names, 1000 and
16,000, portion 1 MiB: 1828 with 1000 MiB read, 26,553 with 15,998 MiB, and 5, 39 with
under 1 MiB. Nothing is kept.

Test: stated sizes 1 and 2^28 of a tag's flag, a hidden flag and a Timestamp, the time
ratio below 64; `TagString`s past their parent at 500 and 8000; bytes read for attachment names
at 1000 and 16,000; each row of the table above, with the size one past the parent,
past the buffer, and 9 bytes inside both.

## 7. Children shared by overlapping candidates

`verifyCandidate` (`matroska-clusters.js:629-687`) reads a candidate's children up to its
end or the first wrong one. Candidates may begin inside one another's children and go on
through the same ones, so `n` of them read `n` children each. `blockTrackOf` (a
`BlockGroup` without a Block) and `crcOf` repeat bytes the same way. The headers go through
the reader of whole portions: a candidate whose children lie further than a portion
away moves its window twice.

What a rejected candidate covers says nothing about a candidate inside it: a cluster whose
block size is damaged may span the next, sound ones. So none may be skipped for lying there,
and remembering every child read costs memory per child, 2 bytes in the file at least.

Repair: at most `MAX_UNSETTLED_OVER_ONE_BYTE` = 64 candidates that were not accepted
have read over one byte in one pass. `SearchIndex` keeps the ends of what they read
(`unsettled`, at most 64 numbers); those at or before the candidate are dropped; with 64 left the
candidate stays in `state.candidates` unread and is tried on the next pass, when the
64 are in `rejected`. Candidates come in ascending order, so a byte read by a later one lies under all
counted. The list is emptied between the waiting candidates and the search, which begins at the
start again. The end noted is one past the start of the last child looked at, the end of
a block whose track is read, or the cluster's end once its CRC-32 is read.

64 is chosen, not measured: it is the depth `CHAPTER_LIMITS` allows. The largest number met was
5, in 260,000 generated files, 80,000 of them with bytes changed. A candidate waits and is not
refused; it is counted in "waiting for bytes" of the walk's log line, which becomes "not
settled yet". On a file already downloaded whole no arrival starts the next pass, so
there it stays unsettled.

A candidate accepted with an unknown size counts toward the 64 as well: its end is
known only once it is read, so the bytes it was read over are still searched. The end its check saw
is kept beside it (`checkedEnd`), while `end` stays unknown.

Children are read through `structure` (20 bytes a read, as `readCluster` does), the portion
reader is left for the CRC-32. Every accepted candidate then costs a read per
block: 40 clusters of 4 MiB and 271 blocks, reads answered by another thread: 11,040 reads, 312 MiB,
105 of processor time before; 21,589 reads, 80 MiB, 167 with the prototype. Only
the first cluster after a gap is verified.

Measured, 125 and 2000 candidates over as many children, before and with the prototype: no
Timestamp 4.6, 1099 and 2.7, 42; a wrong child at the end 4.6, 1118 and 2.7, 39; every end beside
a child 3.5, 850 and 2.4, 40; unknown sizes up to a byte not held 4.6, 1124 and 2.7, 41;
`BlockGroup`s 6.2, 1154 and 2.6, 36. Children 3 MiB away at a portion of 1 MiB, 4000
candidates: 4034 MiB read and 3.5.

Test: those five shapes at 125 and 2000 (more than 64, so the bound is reached at both), and accepted
candidates of unknown size over one another;
bytes read with the children away at 250 and 4000; 65 candidates over one another and a sound cluster
inside them, found on the second pass.

## 8. Blocks shared by overlapping clusters

`readCluster` reads every child up to the cluster's end. Starts named by Cues may lie
inside one another's children, and each reads the blocks they share, with its own time
(`matroska-clusters.js:1175-1208`). The clusters of a sound file never overlap.

Repair: a child belongs to the latest established cluster that begins before it and ends after
it. The walk of an earlier one ends there and keeps the blocks it has read; it is `done`, and
an unknown-sized one gets no end and no next start from this. A cluster that is itself a child of
another is stepped over, as now. An unknown end counts as the segment's end.

- `coversOf`: the established starts sorted by position once per pass, when the first child
  is looked at. If none begins before the furthest end so far, there is nothing to ask. Otherwise the
  starts and ends in order, with the open starts in an `OrderedMap`, give the latest open one
  after each: `O(n log n)`, and one `floor` for a child.
- Starts whose root the search found do not count: one inside an established cluster is
  withdrawn already. Among themselves they may lie over one another where the size is unknown,
  as each chain leads to one more. So before the reading the pending searched ones are looked at in
  ascending order, each by the headers of its children as `readCluster` would follow them: with the
  same ends, the same refusals, the Timestamp, and the cut at children already read.
  - One whose walk would finish now covers its children: a searched one that begins among them is
    passed over. What is a part of a cluster is none.
  - One whose walk would not finish covers nothing: it is damaged or not all here, and a damaged block
    size may span the next, sound clusters. At most `MAX_UNSETTLED_OVER_ONE_BYTE` = 64 such walks
    go over one byte in a pass, counted as in section 7; one that begins under 64 of them is passed over.
  - A walk cut at children already read says nothing about its last child: a damaged block may span sound
    clusters and end inside one that was read earlier. So that child covers nothing, here and in the
    range the start keeps as read. A false cluster inside the last picture of a cut one gives its lines.
  - To be passed over holds for this pass only and is not recorded. Later the outer one is `done`, and
    the inner one is cut at once by the rule below, or it is unreadable, and the inner one is read.
- A pass passes over only clusters still to be read, and an outer one may arrive after the inner one was
  read: 2, 10 and 40 searched clusters around one line, arriving from the end backwards, gave the
  line 2, 10 and 40 times. So the walk of a searched cluster ends at a child that begins among the
  children of a searched one already read, in this pass or an earlier one, with the blocks it has
  read; as above, an unknown-sized one gets no end from this. Each start keeps where its children
  begin and where its walk ended; their `IntervalUnion` is made once per pass, when the first
  searched cluster is read, of those that are `done` then, so one that is withdrawn no longer counts.
  A cluster cut before its Timestamp is unreadable, as now.
- A cluster that is withdrawn may have cut a sound one, whose lines then nobody gives. So a start also
  keeps where it was cut, and a searched cluster cut among the children of one that is withdrawn is
  read again: it stays a start, is no longer `done` or unreadable, and is named in `withdrawn`
  when it was `done`, so the lines it gave are taken back before it gives them again.
  One read again may have cut others in its turn, and they are read again with it.
- Limits, in damaged files only: a damaged block that spans sound clusters and ends where a child or a
  cluster begins, or where the bytes happen to read as a child, hides them, since its own cluster reads on
  (400 damaged files in each of four orders of arrival: fewer lines lost than on `1d40d111` in 162 of the 1600, more in one); an established cluster may give a
  line that a searched one gave, until the next pass withdraws that one; and on a file already
  downloaded whole a cluster passed over under 64 unfinished walks stays unread, as no arrival starts
  the next pass.
- A block that holds the start of a later established cluster is stepped over: its bytes are that
  cluster's as well, and a line in each of many such blocks would be given once for each.

Skipping the inner or the outer cluster whole was tried and dropped: a cluster whose stated size is too
large may hold sound ones, and an entry may name a place inside a sound one.

Measured, `n` starts and `n` shared blocks, 60 and 960, before and with the prototype: one
end 4.7, 1289 and 0.4, 4.1; every end earlier 4.6, 1066 and 0.4, 5.0; unknown sizes 4.8, 1159
and 0.4, 4.6. At 4000: 16,000,000 cues, 4473 MiB at peak, and 4000 cues, 78 MiB (58 for one
cluster). The map takes 194 bytes per cluster and only while clusters overlap. A pass that reads one new
cluster of 16,000: 1.7 and 2.5; with unknown sizes 1.7 and 7.2.

Test: the three shapes at 60 and 960, and every block given once; searched clusters of unknown size,
each among the children of the one before, in one pass and arriving from the end
backwards; the same with stated sizes; a line of a withdrawn cluster given by another, found later or cut by it before; a sound cluster spanned by a
damaged block of an unfinished one, given in the same pass and when the damaged one arrives first, last or in parts; more than 64
unfinished ones over one another, at 125 and 2000; blocks that hold the starts of later clusters.

## 9. Bytes the search reads again

`searchForClusters` (`matroska-clusters.js:526-551`) reads a portion from `start`, stops at the
first accepted cluster, and reads a portion again from where its chain ends. Clusters parted by a few
bytes make every read overlap the one before.

Repair: the last read is kept with its position. The next stretch is looked at in it while it
still holds an id's length from `start`, up to its end; only then is the next portion read,
from `start`. `finish` and the step back by an id's length less one stay. One portion is held, as now.
`bytesWalked` counts what was read.

Measured, separated clusters, portion 4 MiB, 250 and 4000: 1.2 and 305.6 MiB read before, 0.04 and
0.6 with the prototype; 64,000 (2.6 MB): 80,064 MiB in 2557 and 9.6 MiB in 483; unknown sizes, 64,000:
66,394 and 10 MiB.

Test: bytes read at 250 and 4000, the ratio below 64. The processor time alone does not show
it (ratio 21 before).

Acceptance criterion 6 of the issue, clusters the search misses, is in the same loop: its two
causes are the `break` on a stretch shorter than the id (`:527`) and what `finish` leaves at a run's
end (`:562-563`). This repair changes the read between them and neither of the two.

## 10. A file forgotten while its plan is read

`warmSubtitleCues` and `cuesHeldFor` (`services/media/SubtitleCues.js:320-321, 446-447`) await `planFor`
and then ask `stateFor` again. After `forgetSubtitles` that is a new state, without the
container the plan was read with, and `walkFor` throws a `TypeError` (`:347`). On `main`,
`cuesHeldFor` answers no cues for such a state; `warmSubtitleCues` answers the cues, because it asks
`cuesHeldFor`, which reads the plan a second time.

Repair: one state per call. `planFor(source, state)` takes the state its caller holds, and the
caller goes on with it, as a walk already running when its file is forgotten does (`forgetOne`). No
guard is needed: a plan with a track has its container in the same state. The forgotten file gets no new
state. One difference from `main`: `cuesHeldFor` answers the cues instead of none.

Test: the file forgotten during `readSubtitlePlan`, for both functions; neither throws, both answer the
cues, and the plan is read once.

## What sections 6 to 10 change in the results

Prototype against `990d89de`, final cues after every piece has arrived:

- The walk, 80,000 generated files without damage: no cue differs.
- The walk, 40,000 files of the review's generator (damaged sizes, wrong Cues entries, clusters inside
  pictures), 252,083 cues: 13 less, 48 more, in 45 files. 44 of the files differ by section 8:
  9 of the 13 are lines still given, from one cluster or with another time, 4 lines are gone, 43
  are new, of clusters that were unreadable for a child of a later one. The lines lost stand behind a place in a
  sound cluster that Cues name and that reads as a cluster ending beyond that child. One file differs by
  section 6, by one new line.
- The same with 1 to 6 bytes changed, 202,752 cues: 63 less, 151 more, in 144 files. By section 6
  alone 42 less, 41 of them with a time outside the film (such as 10^52 s), and 92 more, of clusters
  rejected before for the misread time of a neighbour.
- The code as it was written, 16,000 generated files without damage, 124,879 lines: no line of a
  true cluster lost or gained, 1462 lines of false clusters gone. 3999 with 1 to 6 bytes changed: 9
  true lines lost, 425 gained. 3999 built so that Cues name an unknown-sized cluster inside a
  picture: 933 of 32,292 lines lost, because the latest cluster around a child owns it.
- State only: `seconds` is `null` where it was a misread number; `scanned` may reach up to 8
  bytes further at the end of a run, over positions whose whole id was looked at.
- `MatroskaContainer` (media info, tracks, Cues, plan, keyframes, work tags, packet index), 1664
  files without damage: no difference. Damaged ones differ as in the table of section 6: a string ends with its
  element, and `NaN` or a number beyond 2^64 becomes an absent value. The packet walk refuses a file whose
  Timestamp is no integer, 4 of 12,000.
- The 567 tests of 29 files on Matroska, tags, chapters and subtitles pass on the prototype.

## Not changed

- Recursion over chapters elsewhere is bounded by `CHAPTER_LIMITS`
  (`chapters.js:14`, depth 64): `matroska-chapters.js`, `navigationSections`.
- One pass for one arrived piece is linear in what is held, times a logarithm where
  positions are kept in order, only with sections 7 to 9; on `990d89de` overlapping
  candidates or clusters made it quadratic. The walk pass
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
`matroska-packets.js`, `MatroskaContainer.js`, `Container.js`, `ebml-reader.js`,
`ebml-stream.js`, the new `OrderedMap.js`, `chapters.js`, `services/media/SubtitleCues.js`,
`utils/byte-ranges.js`, `docs/layout.md`. No other
change of this issue touches them.
