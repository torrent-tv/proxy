# Test plan: linear Matroska reading

Issue torrent-tv/meta#582. Sections are those of `design.md`; `todo` names the acceptance criterion a test stays red
for until the change.

## Scope and risk

1. In scope, under `services/media/`: `container/matroska-work-tags.js`, `container/matroska-clusters.js`,
   `container/matroska-packets.js`, `container/MatroskaContainer.js`, `container/Container.js`,
   `container/chapters.js`, `SubtitleCues.js`; and `utils/byte-ranges.js`.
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
  $T/subtitle-cue-walk.test.js $T/subtitle-plan-waits.test.js $T/matroska-packet-index.test.js $T/chapters.test.js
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
searched clusters (seed 58401) find the lines and counts they were built with.

| Test | AC | Today |
|---|---|---|
| A start whose header read threw "not available" is read on the next pass, not the same one | AC1 | read in the same pass |
| Time: one chain, 350 and 5 600 clusters | AC1 | 207 |
| Time: searched, separated clusters, 250 and 4 000 | AC1 | 180 |
| Time: half chained, half searched, 350 and 5 600 | AC1 | 197 |
| Time: clusters with as many subtitle tracks, 300 and 4 800 | AC1 | 223 |
| Time: one searched cluster of as many blocks as tracks, 6 000 and 96 000 | AC1 | 106 |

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
