# Test plan: linear Matroska reading

Issue torrent-tv/meta#582. Sections are those of `design.md`; `todo` names the acceptance criterion a test stays red
for until the change.

## Scope and risk

1. In scope, under `services/media/`: `container/matroska-work-tags.js`, `container/matroska-clusters.js`,
   `container/matroska-packets.js`, `container/MatroskaContainer.js`, `container/Container.js`,
   `container/chapters.js`, `container/ebml-reader.js`, `container/ebml-stream.js`, `SubtitleCues.js`; and
   `utils/byte-ranges.js`.
2. High risk: the cluster walk (a line lost, read twice or not taken back, another reading order) and the warm pass
   (another push than today). Low risk: tags, chapters and the track lookup.
3. Out of scope: `matroska-chapters.js` and the nesting of `chapters.js` (depth 64, not changed), `SubtitleOrchestrator.js`
   (change `linear-subtitle-delivery`).
4. `OrderedMap.js` has no test of its own: the design names its operations and not what `floor` and `higher` answer.
   It is reached through the walk; the generated file of 300 searched clusters arriving in any order inserts and merges
   in every order.
5. Nothing here starts a torrent: files are bytes built in the test, sources are functions over them.

## Levels and runner

Unit and integration, `node:test`, one command:

```sh
T=test/no-torrent
timeout 120 node --require ./$T/support/refuse-torrent.cjs --test $T/matroska-cluster-discovery.test.js \
  $T/container-work-tags.test.js $T/matroska-cues-track.test.js $T/growing-lists-not-spread.test.js \
  $T/subtitle-cue-walk.test.js $T/subtitle-plan-waits.test.js $T/matroska-packet-index.test.js $T/chapters.test.js \
  $T/matroska-blocks.test.js $T/matroska-statistics-picture-rate.test.js $T/container-media-info.test.js
```

Exit: `npm test`, in CI. No check of this change needs a torrent.

## The time test

`test/no-torrent/helpers/matroska-growth.js`: one measurement at `16n`, the least of 3 at `n`, then more at `16n` until
the ratio of the least times is below 64, at most 10 in all. The time is the processor time of the test's own thread
(`process.threadCpuUsage()`), not the wall clock: on a loaded machine the wall clock counts other processes. A
measurement repeats the operation until its time is several steps of the clock (`helpers/thread-time.js`).

10 because the first measurements at `16n` are of code still being compiled. Of 12 in a row in each of the 17 time
tests outside `chapters`, twice in a Linux container (Node 24.22.3) and once on this Mac (Node 24.23.0), the first was
up to 817 times the least time at `n`, and the second at most 58 times it in all 51 series. In the slowest series to
fall (`subtitle-plan-waits`) the least was 67 after the first, 50 after the fourth and 32 after the ninth.

## Cases

Times and ratios are those on `6277a4dc` (the code of `2a9c2e02`), Node 24.23.0, this Mac, 2026-12-25.

### 1. Tags, chapters and long lists

| Test (file) | AC | Today |
|---|---|---|
| Genres of random trees of `SimpleTag` in tree order (`container-work-tags`) | AC2 | passes |
| The first `BPS` is the nested one before the next (same) | AC2 | passes |
| Titles of random trees of editions, atoms, hidden atoms and other elements (same) | AC2 | passes |
| `SimpleTag`s 20 000 deep: genres at the bottom, then those after their parents (same) | AC3 | `RangeError` |
| A `BPS` 20 000 `SimpleTag`s deep (same) | AC3 | `RangeError` |
| `ChapterAtom`s 20 000 deep, a title before and after at every level (same) | AC3 | `RangeError` |
| One `Tag` of twice the argument limit's `SimpleTag`s, read to the last (same) | AC3 | `RangeError` |
| One `CuePoint` without `CueTime` naming that many tracks (`matroska-cues-track`) | AC3 | `RangeError` |
| `Math.max(...ends)`, `Math.min(...starts)` gone from the source (`growing-lists-not-spread`) | AC3 | both there |
| Time: tags 1 000 and 16 000 deep (`container-work-tags`) | AC1 | `RangeError` |
| Time: a sixteenth of that limit and the limit of tags in one `Tag` (same) | AC1 | `RangeError` |
| Time: chapters 1 000 and 16 000 deep (same) | AC1 | `RangeError` |

The two spreads of `MatroskaContainer` are checked in the source: reaching them takes more tracks than the argument
limit, each read against all the others.

### 2. The cluster walk (`matroska-cluster-discovery`)

Equal results, all passing today: four passes over clusters of unknown size; a Cluster ID in a picture's bytes with a
stated and an unknown size; Cues entries naming a place in a picture, a `Void`, past the file; a contradicted start whose
descendants entered the walk before their parent, with the order of `withdrawn` (directly contradicted first, not the
order of entry); one file under eight orders of arrival; 100 generated files (seeds 58300 to 58399) and one of 300
searched clusters (seed 58401) find the lines and counts they were built with; 100 more (seeds 58800 to 58899), with and
without Cues and with portions of 64 to 255 bytes, find each line with its cluster and its times.

| Test | AC | Today |
|---|---|---|
| A start whose header read threw "not available" is read on the next pass, not the same one | AC1 | read in the same pass |
| Time: one chain, 350 and 5 600 clusters | AC1 | 207 |
| Time: searched, separated clusters, 250 and 4 000 | AC1 | 180 |
| Time: half chained, half searched, 350 and 5 600 | AC1 | 197 |
| Time: clusters with as many subtitle tracks, 300 and 4 800 | AC1 | 223 |
| Time: one searched cluster of as many blocks as tracks, 6 000 and 96 000 | AC1 | 106 |
| Time: a pass with nothing new over searched clusters, 500 and 8 000 | AC1 | passes on `c429aad2` |
| Time: starts named by the Cues, nothing downloaded, 8 000 and 128 000 | AC1 | passes on `c429aad2` |
| Time: searched and chained clusters checked against each other, 1 000 and 16 000 | AC1 | passes on `c429aad2` |
| Time: a contradicted chain met last link first, 250 and 4 000 | AC1 | passes on `c429aad2` |

Where only a search leads to a cluster, today's walk does not find every one once pieces cut through elements
(measured: 285 of 300 clusters in pieces of 256 bytes). Two causes, both reproduced on this code and both kept by
"same results": a run whose start is already searched is not gone back over, so an id cut there is missed; an
unsearched stretch shorter than the id ends the search of its whole run (`matroska-clusters.js:462`). Files with gaps
therefore arrive in whole elements.

### 3. One walk for one arrived piece

| Test (file) | AC | Today |
|---|---|---|
| Matroska: one walk and one request for ranges a call (`subtitle-cue-walk`) | AC1 | 2 and 2 for 2 tracks |
| Clusters left for the next run reach every track in that run (same) | AC1 | the last track has all |
| Each track's entry states the same clusters read and known (same) | AC2 | passes |
| A container that does not say it walks every track is walked per track (same) | AC2 | passes |
| `seq` of a viewer's clusters after the two runs (same) | AC2 | passes |
| A taken-back cluster is withdrawn from every track (same) | AC2 | passes |
| Withdrawn numbers: position by position, then cue order (`subtitle-plan-waits`) | AC2 | passes |
| Time: warm call with nothing new, 30 and 480 tracks and clusters (`subtitle-cue-walk`) | AC1 | 3 351 |
| Time: take-back, 1 500 and 24 000 positions and cues (`subtitle-plan-waits`) | AC1 | 346 |

### 4. A declared track looked up for every block (`matroska-packet-index`)

| Test | AC | Today |
|---|---|---|
| Blocks of a declared track that is not recorded are stepped over | AC2 | passes |
| A block of an undeclared track stops the walk | AC2 | passes |
| Time: 2 000 and 32 000 blocks and tracks | AC4 | 189 |

### 5. What is held asked of many held runs

Times on the code of 786431f0, Node 24.23.0, this Mac, 2026-12-25.

| Test (file) | AC | Today |
|---|---|---|
| Time: clusters with a line each in as many held runs, 1 250 and 20 000, through `cuesHeldFor` (`subtitle-cue-walk`) | AC7 | 197 (24 ms, 4 644 ms) |
| Time: MP4 subtitle samples in as many held runs, 1 000 and 16 000, through `cuesHeldFor`; every sample asked, the last one read (same) | AC7 | 295 (1.3 ms, 389 ms) |
| Time: chapters behind Clusters in as many held runs, 1 000 and 16 000, `readChapters` (`chapters`) | AC7 | 169 (2.7 ms, 460 ms) |
| MP4 samples read exactly where one run has all of them; 300 seeds, runs cut at and beside first and last bytes, some touching, some seeds none (`subtitle-cue-walk`) | AC7 | passes |
| Matroska clusters likewise, and no read passes the end of its run; 300 seeds (same) | AC7 | passes |
| `ChapterBytes`: every stretch of 1 to 10 bytes of a 48-byte file, 200 seeds, half with an overlapping run appended out of order as for an MP4 `moov` (`chapters`) | AC7 | passes |

With a halving lookup in the three readers (temporary, reverted) the three time tests pass. Mutants killed: run end or
start exclusive, a stretch taken as held across touching runs, run end one byte too far, the three chapter edges.

The `manyTags` fixture builds its data with one `Buffer.concat`; both of its tests now fail in the reader,
`RangeError` at `tagsByLevel` (`matroska-work-tags.js:102`).

### 6. A field lies inside its parent

Results of sections 6 to 10 are those on `c429aad2`, Node 24.23.0, this Mac, 2026-12-28. `invalidIntegers`
(`helpers/matroska-file.js`) gives an integer in three forms: one byte past its parent, past the bytes there are, and
nine bytes inside both. A test covers all three unless it says otherwise.

| Test (file) | AC | Today |
|---|---|---|
| A tag's name and value, and a chapter's title, end with their parent; two tests (`container-work-tags`) | AC2 | bytes behind the parent are read |
| `TargetTypeValue` of no known level; UIDs name a target; `TagDefault` stays default; a hidden flag hides; `TagTrackUID` names no track; five tests (same) | AC2 | read as a number or a key |
| Integers of eight bytes that end with their parent are read (same) | AC2 | passes |
| Time: a tag's flag and a hidden flag stating 1 and 2^28; two tests (same) | AC1 | 326 and 332 ms at 2^28 |
| Time: `TagString`s past their parent, 250 and 4 000 (same) | AC1 | 243 |
| 8 000 `TagString`s past their parent in a process given 128 MiB (same) | AC1 | out of memory |
| An attachment's name and type past the attachment are not read (same) | AC2 | read |
| Bytes read for names of 1 000 and 16 000 attachments, portion 1 MiB: at most three times the file (same) | AC1 | 1 000 MiB at 1 000 |
| `TimestampScale`, a first cluster's Timestamp, `SeekPosition`, `SeekID`, `TrackNumber`, seven track flags, three track durations; seven tests (`container-media-info`) | AC2 | read as numbers |
| `SamplingFrequency` of eight bytes past its `Audio`, inside and at the end of the entry (same) | AC2 | `RangeError` |
| `TrackUID` takes no statistics (`matroska-statistics-picture-rate`) | AC2 | takes them |
| `CueTime`, `CueTrack`, `CueClusterPosition`, `CueDuration`; four tests (`matroska-cues-track`) | AC2 | read as numbers |
| Timestamp and `BlockDuration` of a cluster held whole; two tests (`matroska-blocks`) | AC2 | read as numbers |
| Timestamp and `BlockDuration` of nine bytes stop the packet walk (`matroska-packet-index`) | AC2 | read |
| Timestamp and `BlockDuration` of eight bytes are read (same) | AC2 | passes |
| Timestamp: the cluster is unreadable, a candidate refused, a neighbour not refused for it; three tests (`matroska-cluster-discovery`) | AC2 | read as a time |
| Timestamp: the cluster is not taken for the one a viewer stands in (same) | AC2 | added with the code |
| `BlockDuration` in all three forms: the line is kept and has no end (same) | AC2 | read, or the line is dropped |
| `TrackType`: the track is kept as one of an unknown type (`container-media-info`) | AC2 | passes |
| `PrevSize` of nine bytes with no known cluster right before (same) | AC2 | passes |
| Time: a cluster's Timestamp stating 1 and 2^28 (same) | AC1 | 343 ms at 2^28 |
| A `SimpleTag` nested past its holder; an attachment's name that ends with it is read; two tests (`container-work-tags`) | AC2 | added with the code |
| Blocks and a `BlockGroup` past what holds them, a `BlockDuration` cut by the end of the bytes; three tests (`matroska-blocks`) | AC2 | added with the code |
| A Timestamp of nine bytes before a sound one: no first block time (`container-media-info`), no rate (`matroska-statistics-picture-rate`) | AC2 | added with the code |

`TagString`s are timed at 250 and 4 000 and not at the 500 and 8 000 of the design: the strings of 8 000 are the gigabyte
that the memory test is about.

Not covered: a `PrevSize` taken for a mismatch. It is compared only where a known cluster ends at the candidate, and that
end is already a start (`addStart` in `extendChains`), so the search does not check it.

### 7. Children shared by overlapping candidates (`matroska-cluster-discovery`)

| Test | AC | Today |
|---|---|---|
| Time: 125 and 2 000 candidates with no Timestamp; with a wrong child at the end; each ending beside a child; of unknown size up to a byte not held; with a `BlockGroup` without a `Block`; five tests | AC1 | 244, 244, 244, 235, 227 |
| Bytes read with the children three portions of 64 KiB away, 250 and 4 000: under twice the file | AC1 | 82 times the file at 250 |
| 65 candidates and a sound cluster inside them: 64 refused and two waiting, then the line | AC2 | all in one pass |
| 63 candidates and a sound cluster: the line in the same pass | AC2 | passes |
| Two piles of 64 that end before a sound cluster do not make it wait | AC2 | passes |
| 64 candidates that wait for bytes do not make a cluster before them wait | AC2 | passes |
| Time: 125 and 2 000 sound candidates of unknown size that share their children | AC1 | added with the code |
| 65 of them: 64 accepted and one waiting, the line given once; a cluster where 64 of them end is read in the same pass; two tests | AC2 | added with the code |
| Bytes read for 125 and 2 000 candidates over one another whose CRC-32 is wrong | AC1 | added with the code |

### 8. Blocks shared by overlapping clusters (`matroska-cluster-discovery`)

| Test | AC | Today |
|---|---|---|
| Time: 60 and 960 starts and shared blocks: one end; every end earlier; unknown sizes; three tests | AC1 | 213, 243, 272 |
| Each line once, of the latest cluster around it: the same shapes, and every end later; four tests | AC2 | once per cluster |
| Unknown sizes: no end and no next start from an inner cluster | AC2 | the segment's end |
| A line given by the inner cluster in one pass is not given by the outer one in the next | AC2 | given twice |
| A cluster named inside a picture, and one that is a child of another, leave the outer one's lines; two tests | AC2 | passes |
| A cluster named inside a subtitle block: that line is not given, those around it are | AC2 | added with the code |
| Bytes read for 60 and 960 subtitle blocks that each hold the clusters behind them | AC1 | added with the code |
| `bytesWalked` and `fromSearch` where named clusters overlap | AC2 | added with the code |
| Time: 60 and 960 searched clusters, each among the children of an unknown-sized one before it, in the pass that passes them over and the one that settles them | AC1 | added with the code |
| The same, five of them: each line once, the rest counted as unreadable only in the next pass | AC2 | counted in the first |
| A searched cluster passed over inside another, and cut by it in the next pass, is read once the chain of the file leads to it | AC2 | counted as unreadable in the first pass |
| One inside the last child of another is passed over; one already read is not counted as unreadable; one is read while the cluster around it is not all here; three tests | AC2 | added with the code |
| A cluster found inside a first cluster of unknown size takes none of its lines | AC2 | added with the code |
| 2, 10 and 40 searched clusters around one line, arriving from the end backwards, one Timestamp for all or one each: the line once; of unknown and of stated sizes, two tests | AC2 | 2, 10 and 40 times |
| The outer of two that arrive so keeps the line before the inner one's children, and gets no end where its size is unknown; two tests | AC2 | the shared line again |
| A line whose cluster is withdrawn is given by the one around it, found after that | AC2 | passes |
| A sound cluster cut by one read before it, after a line of its own and before its Timestamp: held once after every arrival, and its own again once the other is withdrawn; two tests | AC2 | held twice until then |
| A cut at B, B cut at C, C withdrawn: every line held once after every arrival, and in the end those of A; with A cut in the header of C, where only B reaches, and with both cut at one place; three tests | AC2 | added with the code |
| One cut by another that stays is left as it is: where the withdrawn one ends, in its header, beside one cut inside it; three tests | AC2 | added with the code |
| Clusters unreadable for another reason beside one read again | AC2 | added with the code |
| Lines behind the end of a cluster inside that was read before are given | AC2 | added with the code |
| Bytes that arrive while a pass reads: a line shared with a cluster read in that pass is given once, one behind its end is given; two tests | AC2 | added with the code |
| A damaged cluster of unknown size that a searched one leads to hides no sound cluster in the same pass: its block reaches into the picture of a later one; it has no Timestamp; two tests | AC2 | one or two of four lines missing |
| The first of these when the damaged one arrives first, and in parts; two tests | AC2 | two of four lines missing |
| The same when it arrives last | AC2 | passes |
| The same in all 541 orders of its five parts, one or more at a time, from the pass of the last arrival on | AC2 | one or two lines missing |
| A searched cluster under 63 damaged ones is read in the same pass; under 64 it is passed over and read in the next; two tests | AC2 | one line of all |
| Under 64 that wait for bytes one is passed over: behind their last child, inside it, dropped when read; what lies in that child is read; three tests | AC2 | added with the code |
| One that begins where 64 damaged ones end is read in the same pass; one inside 64 of a stated size that are not all here is read; two tests | AC2 | added with the code |
| One that is the last child of 64 it runs past, or of one cut behind it, is read in the next pass; two tests | AC2 | added with the code |
| One known before the one around it, and not all here then, is passed over as well | AC2 | added with the code |
| Time: 125 and 2 000 damaged clusters over one another, 64 sound ones read | AC1 | in time, but 1 is read |
| 60 generated files without damage (seeds 58900 to 58959) arriving from the end backwards lose no line | AC2 | passes |

The tests of clusters that arrive from the end backwards give the results on 7fe39a01. The cluster found after the
withdrawal stands behind bytes that are no element, where no chain of the file leads: anywhere else it lies inside an
element of that chain and is none. The outer cluster is hidden from the search while the one that is withdrawn spans it.

The cluster that leads to a withdrawn one spans every place before that one, so a cut there is read again at once. Only a
cut inside the withdrawn cluster's own header is reached through the cluster between them: there its size field reads as
the header of a Void.

The damage ends among the zeros of a picture, where no element begins, so the walk of the damaged cluster
finishes only where one that was read before cuts it.
One of a stated size is not among the shapes: the search takes what lies inside a known end for a part of it, before
section 8 applies.

A cluster read again that lies inside another one already read gives nothing the second time: it is a part of that one.
Only inside the last child before a cut it gives its lines again, as that child may be damaged.

Where an inner cluster ends before the one around it, the shared lines behind its end are not given: the walk of the
outer one has ended.

### 9. Bytes the search reads again (`matroska-cluster-discovery`)

| Test | AC | Today |
|---|---|---|
| Bytes read for 250 and 4 000 separated clusters, portion 4 MiB | AC1 | 256 |
| The same for clusters of unknown size side by side | AC1 | 256 |

### 10. A file forgotten while its plan is read (`subtitle-plan-waits`)

| Test | AC | Today |
|---|---|---|
| `warmSubtitleCues`: the cues, one plan read, nothing for a later pass | AC2 | `TypeError` |
| `cuesHeldFor`: the same | AC2 | `TypeError` |

Tests "added with the code" were written after the implementation, for the rules it added to the design and
for the mutants the earlier tests let through; each fails when its rule is removed from the code.

The first 54 tests marked `todo` pass with a temporary implementation of sections 6 to 10 outside the repository. On today's code
`matroska-cluster-discovery` takes 82 s, nearly all of it in the time tests.
