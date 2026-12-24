# Test plan

## Scope and risk

1. In scope: `services/media/container/MatroskaContainer.js` (`parseCuePoint`, `#packetStart`, `#readTrackPackets`), checked by
   `test/no-torrent/matroska-subtitle-place.test.js` (new). High risk: a line shown in the stretch left out of its packets; a far
   cluster asked for before the viewer's; picture and sound read from another place than today.
2. Neighbours that must keep passing unchanged: `matroska-track-readings.test.js`, `matroska-addressed-packets.test.js`,
   `matroska-cues-track.test.js`, `subtitle-packet-demand.test.js`, `preparation-reads.test.js`.
3. Out of scope: `ContainerOrchestrator`, `SubtitleOrchestrator` and `PreparationReads`, which do not change (the first two are used as
   they are); the walk over held clusters (`SubtitleCues`), which does not change.
4. Nothing here starts a torrent: the film is bytes built in the test, and the reader is a function over them.

The film: 40 clusters of ten seconds, each with a picture and a sound frame every five; its Cues have an entry for every cluster's picture
and one for every line, with `CueDuration`. Every range asked of the reader is recorded; "clusters" below are the first and the last one a
read asked a byte of. The reader's portion is unlimited except where 512 bytes are named, so a read ahead past the last line's cluster
is seen too.

## Levels and runners

Unit (the container) and integration (the last two cases of the first table, through the real orchestrators), one command:

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/matroska-subtitle-place.test.js
```

End to end, on Home Assistant only: a seek with an embedded subtitle chosen; the line `media request=... needs bytes=` of the packet read
names bytes of the asked place. Exit: `npm test`, in CI.

## Cases that fail before the change (`todo: 'AC8'`)

Each asserts the packets (time, duration, ranges) and the clusters. Today the read starts at the first cluster, or where the read before
it stopped, and goes on to a line past the stretch or to the end of the film.

| Scenario | Case | Clusters expected | Today |
|---|---|---|---|
| A seek far ahead | 0 to 10 s read, then 230 to 240 s; portion 512 | 23 | 2 to 26 |
| A line that began earlier | a line of 205 to 233 s, and one inside | 20 to 23 | 0 to 39 |
| A line that ended at the start | a line that ends at 230 s, one still shown from 221 s | 22 to 23 | 0 to 39 |
| The same, one past the limit | a line that ends one tick after 230 s | 20 | 0 to 39 |
| The end of the stretch | a line at 249.999 s and one at 250 s, stretch to 250 s | 23 to 24 | 0 to 39 |
| A silence follows | the next line at 385 s | 0 | 0 to 39 |
| The film's last cluster | a line of 395 to 400 s | 39 | 0 to 39 |
| No line in the stretch | before the first line (from 0), between two, after the last | none, a result with no packets | 0 to 39 |
| Back to a place before | 0 s, 230 s, 120 s, 230 s again | 12; the last asks for no byte | none: 12 was read on the way to 23 |
| Each once | two lines of one cluster, asked for one after the other, then together | 23 | 0 to 39 |
| Entries out of time order | the entries reversed | 20 to 23 | 0 to 39 |
| A line in a later cluster than a later line | 232 s in cluster 25, 236 s in cluster 23 | 23 to 25 | 0 to 39 |
| The unit of `CueDuration` | a file of two milliseconds a tick | 20 | 0 to 39 |
| Several subtitle tracks (`design.md`, 5) | a line of the other track from 205 s | 20 to 23 | 0 to 39 |
| Bytes not here after a seek | clusters 0 to 2 held; `inspect`, `packets` | `needs-ranges` in 23, then the packets | the same in 2 to 3 |
| The cue comes out | clusters 0 to 2 and 23 held; `inspectPackets` | 23, and the cue is published | nothing published |

An entry that names a place inside a cluster, marked when the rest of the change was in place; "today" is that code. The line still shown,
of 205 to 233 s in cluster 20, has the misplaced entry; another line lies inside the stretch of 230 to 240 s.

| Place its entry names | Expected | Today |
|---|---|---|
| a block inside cluster 20 | both lines, from cluster 0 | the line still shown is missing |
| the bytes of a frame inside cluster 20 | both lines, from cluster 0 | the read throws |
| a Void element before cluster 20 | both lines, from cluster 0 | both lines, from cluster 20 |
| the block; the stretches at 0 s and 250 s read before; then 230, 120 and 250 s, twice, and 0 to 260 s | each line once | as above |
| the frame; the same requests | each line once | as above |

A wrong entry that names a place already read, marked when the check of the place a walk starts at was there; "today" is that code. The
line asked for lies in a cluster not read yet, and its entry names a block inside a cluster an earlier request read.

| What was read before | Entry names a place in | Expected | Today |
|---|---|---|---|
| 0 to 20 s | cluster 1 | the line of cluster 23 | no packets |
| 120 to 130 s | cluster 12 | the line of cluster 23 | no packets |
| 200 to 230 s, stopped by missing bytes in cluster 22 | cluster 21 | the line of cluster 30, then both of 200 to 230 s | no packets |
| the same | cluster 22 | the same | no packets |

## Cases that pass before the change (not marked)

1. No Cues; no entry of the track; the line still shown has no duration in its entry; another line has none: the line that began before the
   stretch is among the packets and the read starts at cluster 0.
2. An entry that names a place outside the clusters: the line still shown a byte before the first cluster, at the end of the Segment and
   past it; another line past it. The line is among the packets and the read starts at cluster 0.
3. Two subtitle tracks, one of them with an entry without a duration: both lines, from cluster 0.
4. Picture and sound, their own entries with durations too: clusters 21 to 24 and 22 to 24, portion 512.
5. A stretch over two read apart: the lines of both and of what lies between, each once.
6. The entry at the Void element, with the requests of the last rows above: each line once.
7. The stretch's last line has the misplaced entry, a block inside its own cluster 23: both lines, clusters 20 to 23.
8. A right entry inside a stretch already read: its line, and no byte is asked for.
9. A right entry of the cluster a read stopped in by missing bytes: its line, read on from where that read stopped.

## Cases added from the mutation pass (written after the code, not marked)

| Case | Expected |
|---|---|
| one track asked for, a line of another track shown from 122 s on | cluster 23, the asked track's own |
| two tracks asked for, one with no line in the stretch | cluster 23; the other track has no packets |
| 220 to 230 s, then 230 to 240 s | the second reads cluster 23 alone |
| lines of 232 s in cluster 25 and 236 s in cluster 23, read apart, then together | both lines, and no byte asked for |
| a Void element between the clusters of the lines | passed: both lines, clusters 20 to 23 |
| a line shown from cluster 12 on and one in cluster 23 | five reads at most, not one per cluster |
| an entry of another line cut short inside its duration, or a byte before the first cluster | the line, from cluster 0 |
| a stretch with no beginning or no end | the line, from cluster 0 |
| picture and sound asked for twice | the same frames, and no byte asked for the second time |
| the picture's entry names a Void element before cluster 22 | the sound from cluster 22 to 24, as before the change |
| a misplaced line, the request withdrawn at once or on the way from the first cluster | null; later requests have each line once |
| a misplaced line | the table of the read begun there is given back |
| bytes missing at a misplaced line, stretches on both sides read before | those ask for no byte; later each line once |
| an entry that names the very block a stopped read stands at | the line of cluster 30, then both of 200 to 230 s |

## An index that is not whole

Marked when the rest of the change was in place; "today" is that code. The damage lies at the entry of the line of 205 to 233 s. The line
without an end begins at 205 s and is shown until the next one at 252 s.

| Case | Expected | Today |
|---|---|---|
| a CuePoint with no header, unreadable after its time, or cut by the Cues' end; 230 to 240 s | the line, from cluster 0 | no packets |
| the same damage; 120 to 130 s, before it, then 230 and 250 s | each line, the first from cluster 0 | the first from cluster 12 |
| an entry without a time, without a place | the line, from cluster 0 | no packets |
| duration 0 in the entry and the block; 230 to 240 s asked for first, or after 120 and 250 s | the line, 47 s long | no packets |
| no duration in the block, its true one in the entry; 230 to 240 s asked for first | the line, 47 s long | no packets |
| both, and a shorter one in the entry; 200 to 260 s in steps of 10 s | the line in each, 47 s long | 0 s long in the first |
| the same steps through `inspectPackets` | published once, 205 to 252 s, none withdrawn | published twice or three times |
| each of nine reasons, three stretches asked for twice | one line: file, track, reason; the reasons differ | no line |
| two tracks refused | one line for each | no line |
| a file name with a newline, a quote and a backslash | escaped as JSON, in one line | no line |

Passing already, not marked:

1. Cues with a CRC-32 and a Void element among their entries are whole: the far line from cluster 23 alone.
2. No duration in the block, its true one in the entry, the stretches on both sides read before: the line, 47 s long.
3. The line without an end in a file without Cues: in each stretch, 47 s long, published once. The other cases expect what this one gives.
4. No line of the log for a file without Cues, nor for an index that states every line.

### The reasons

Marked when the code gave the reasons of `docs/logs.md`; "today" is that code.

| Case | Expected | Today |
|---|---|---|
| Cues without a stated size; two tracks | one line for each, with a reason | no line |
| a SeekHead that names another element, or the end of the file, as the Cues; two tracks | the same | no line |
| two tracks whose entries name one block inside cluster 20, asked for one after the other | one line for each | none for the second |

Passing already, not marked:

1. The packets of the first two rows: the line of 205 to 233 s, from cluster 0.
2. An entry of the picture without a time or a place: the subtitle's far line from cluster 23 alone, and no line of the log.
3. Each reason `docs/logs.md` gives of the whole table (two cases for an entry that names no track): the line of 205 to 233 s, from
   cluster 0, and one line of the log with that reason.
4. The line of the log is there while the read still waits for bytes: an entry without a duration, a misplaced entry, a block without a
   duration.

### The limits of a refusal

Written after the code, in its mutation pass, not marked.

| Case | Expected |
|---|---|
| The sound of 230 to 240 s, where the Cues cannot be read after their middle | its frames, from the last cue known of the picture (20) |
| The same, where one entry cannot be read whole, or another element is among the entries | from cluster 22 |
| The same, where a position names no track or no place, alone or beside the picture's | from cluster 22 |
| A misplaced entry, then a later stretch of the same track | the later line, from its own cluster alone |
| A block without a duration, then a later stretch of the same track | the line, and the read does not start at the line's own cluster |
| The same file, another subtitle track | its line from its own cluster alone, and no line of the log |
| Two tracks in one request, the entry of one misplaced | one line of the log, for that track |
| An empty CuePoint; a position without a track beside the picture's | from cluster 0; the log: `an entry names no track` |
| A CuePoint whose duration is cut short | from cluster 0; the log: `an entry could not be read whole` |
| A CuePoint without a stated size | from cluster 0; the log: `they could not be read to their end` |
| An entry without a time, then one of the same track without a place | the log gives the first reason |
| Read again after a misplaced entry, or a block without a duration | the request's account holds every read of a cluster, of both reads |
| The same, withdrawn during the second read | no answer |
| A file of another format | its packets, and no line about Cues |

The log's reasons for Cues without a stated size, and for a SeekHead that names no Cues, are now compared with `docs/logs.md`.

### An entry grown over the next one

Marked. Each case has two tests: the packets of 230 to 240 s, and the log. "Today" is the code before the change.

| Case | Expected | Today |
|---|---|---|
| The picture's CuePoint of 200 s over the subtitle's of 205 s | the line, from cluster 0; one line of the log | no packets; no line |
| The subtitle's CuePoint of 203 s over its next, of 205 s | the same | the same |
| A CueTrackPositions of the picture over the subtitle's of the same CuePoint | the same | the same |
| The picture's CuePoint and its CueTrackPositions over the subtitle's CuePoint | the same | the same |

Added in the mutation pass, not marked:

1. The log's reason in each case is compared with `docs/logs.md`: `an entry holds another entry`.
2. The sound of 210 to 220 s in each case: its frames, from the picture's cue in cluster 20.
3. A CuePoint, or a CueTrackPositions, over the next one but its last two bytes: the line, and the log's reason
   `an entry could not be read whole`.

Passing already, not marked: the index stays in use, with no line of the log, where

1. one CuePoint has the positions of the picture and of the subtitle, none grown;
2. every entry holds a `CueRelativePosition`, a `CueBlockNumber`, a `CueCodecState` or a `CueReference` (one test for each).

## Not covered

1. A line whose entry names another cluster than its own, or a place inside one at which the read does not start: `design.md` decides
   that it is lost when the read ends before it, and no requirement asks for it.
2. A cluster of unknown size: its end is known only from the header of the element after it.
3. A subtitle and the picture or sound in one request: the design changes requests for subtitle tracks alone.
4. A line whose block has no duration and whose entry states a shorter one than it is shown for, asked for before any read of its
   cluster: the entry says that no line is shown there, so no cluster is read and nothing can tell.
5. Cues without a stated size, and a stretch after the last line of the track: the read goes on to the Cues element and ends with an
   error, as before the change.
