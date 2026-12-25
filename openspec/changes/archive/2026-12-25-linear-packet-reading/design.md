# Design: linear packet reading

Issue torrent-tv/meta#582. Code references are to commit `2a9c2e02`; paths without a directory are under `services/media/container/`.

## Measurements

Node 24.23.0, this Mac, 2026-12-25, pure modules of `2a9c2e02` or copies of the
loop, milliseconds. "Issue" marks the numbers of the issue's table. "Prototype"
is the replacement written outside the repository and run on the same input.

"Memory" is what the old and the new code hold at their fullest on one long
input, heap and buffers after a collection, MiB (Node 24.23.0, this Mac,
2026-12-25). `PacketRecords` accounts for its blocks only; nothing here adds to a
record, so no accounting changes.

## The time test

One test per place. It builds the input at size `n` and `16n`, runs each several
times, takes the least time of each, and requires the ratio to be below 64 (the
geometric mean of 16, linear, and 256, quadratic). The time is the processor time
of the test's own thread, which other work on the machine does not lengthen as it
does the wall clock. A measurement
repeats the work until its time is several steps of the clock, which the test
measures (`test/no-torrent/helpers/thread-time.js`); `n` is small enough that
`2a9c2e02` finishes `16n` within the run's limit. Where a cost is a product of
two counts, both counts scale with `n`; each section names them. Tests import
pure modules only, never a module that starts a torrent.

## 1. MP4: a sample inside the media data boxes

`mp4-fragments.js:117` scans `state.media` for every sample range. Issue: 2000,
4000, 8000 `mdat`: 43, 186, 673.

`state.media` is ascending and disjoint: line 31 appends
`[at + width, at + size]` for the box at `state.at`, and `state.at` then grows by
`size`, which is at least `width`, which is at least 8. So the next payload
starts at least 8 bytes after the previous one ends; `to` is exclusive, the
sample's `end` inclusive.

Replacement: binary search for the last box whose `from <= start`; the sample is
inside when such a box exists and `end < to`. Sample ranges need not ascend, so
each is searched. Same error. Nothing new is kept.

Test: `n` `mdat` boxes and `n` samples.

## 2. MP4: work per fragment that grows with the tracks

`mp4-fragments.js`, per `moof`: copies the length of every track's records and
every clock (lines 27-28) for a rollback; `tracks.find` per `traf` (line 39);
per box, `firstTrackIds.every` (line 111). 1000, 2000, 4000 `moof` with as many
declared tracks: 47, 177, 723 (one track: 9, 15, 44). Copy of line 111, boxes
equal to tracks, 4000, 8000, 16000: 91, 267, 1077.

Replacement:

- a map from id to the first track of that id, built once per call;
- the rollback state holds only the tracks this `moof` touched: the records'
  length and the clock, or its absence, taken at the first `traf` of the id;
  on a throw those are restored, and the error is rethrown as now;
- an index into `firstTrackIds` advances past every id that has a record; return
  `null` when it reaches the end. Records only grow outside a rollback, which
  throws.

Memory, 4000 `moof` and tracks: 37.1 before, 36.9 after.

Test: `n` `moof` and `n` tracks.

## 3. MP4: a track looked up among all tracks for every `trak`

`Mp4Container.js:1189` (`fragmentTracks`) and `:1284` (`packetIndexFromMoov`).
Copy of the loop at 20,000, 40,000, 80,000 tracks: 100, 383, 1548.

Replacement: a map from track number to the first declared track of that number,
built once per function and dropped with it: one entry per declared track. Same
errors, same order.

Test: a `moov` of `n` tracks.

## 4. ffprobe output lines

`services/media/probe-packets.js:35-40` appends each chunk to the open line,
searches the whole from its start and cuts it line by line. Issue: a line of 8,
16, 32 MiB: 63, 250, 1035.

Replacement: search only the new chunk. Keep the pieces of the open line in an
array; at each newline found, join them with the part before it, accept the
line, clear the array; push what is left of the chunk. On close, accept the
joined pieces under the same condition as now. The join is inside the existing
`try`. Same lines, same order, empty lines ignored as now, nothing accepted
after a failure.

Memory, one line of 8 MiB in chunks of 64 KiB: 264.1 before and after, nearly all
of it the field `ffprobeRecord` appends to a character at a time, which this
change leaves as it is. Half a MiB in chunks of 16 characters, one array entry
each: 16.5 before, 17.3 after.

Test: one line of `n` MiB in chunks of a fixed size, through a fake child
process.

## 5. ASF: a copy of the objects being assembled for every packet

`asf-packets.js:34` copies every assembling object and its `ranges` before each
packet, to restore them if the packet throws. Issue: 16,000, 32,000, 64,000
fragments: 17, 283, 1186.

A packet only appends to an object's `ranges` and adds to `received`
(`readPacket`; the object's other fields are set when it is created).
Replacement: keep for each assembling object the object itself,
`ranges.length` and `received`; on a throw, clear the map, truncate and restore
each object and set it back in the same order. A completed object's `ranges`
array was handed to `frames`, whose records are truncated by the same rollback.
The per-track lengths (line 35) are bounded by the 7-bit stream number.

Memory, 20,000 fragments, between packets: 1.7 before, 1.6 after.

Test: one object of `n` fragments; a throwing packet after it restores the
state.

## 6. MPEG-TS program tables

`MpegTsContainer.js:178` builds an array of all PMT PIDs for every packet; line
74 spreads and scans all programs after every packet once the PAT is complete.
Issue (line 178), 1000 packets at 1000, 4000, 16,000 programs: 1.3, 4.7, 18.
Copy of line 74 with one table per packet, 4000, 8000, 16,000 programs: 62, 190,
676.

Replacement: beside `#programs`, a count of programs per PMT PID, updated in
`#readPat` (a later PAT may move a program to another PID: take one from the
old, add one to the new, delete at zero), and a count of programs without a
table, raised when a new program appears without one and lowered at the first
table of a program. Line 178 asks the first, line 74 the second. Same packets
accepted, same moment of completion.

Memory, 8000 programs on as many PIDs: 0.28 before, 0.50 after; a PID has 13 bits,
so the counts have at most 8192 entries.

Test: `n` programs and `n` packets.

## 7. PacketIndex: pending records counted for every append

`PacketIndex.js:46,57` count the records of one track among all pending ones.
Issue: 10,000, 20,000, 40,000: 138, 636, 3827.

Replacement: a count of pending records on each track: raised on each push to
`#pending`, lowered for each record `flushPending` drains (a throw there leaves
both at the undrained records), gone with the tracks at `dispose`.

Memory, 40,000 records held back: 14.3 to 14.8 in two runs before, 14.8 in both
after.

Test: `n` appends while memory is refused (`deferMemory`), with
`decodeFromIndex`.

## 8. Readiness asked after every input packet

`readMpegTsPackets` asks `ready` after every transport packet
(`mpeg-ts-packets.js:45`), `MpegPsContainer.js:133,190` after every PES packet,
`AviContainer.js:554,631` per frame or chunk. `ready` calls
`PacketIndex.inputFor`, which selects the interval's records, walks back to a
keyframe and, for a ready track, builds the whole answer.

Measured: a video whose time stamps do not advance, 2000, 4000, 8000 packets:
30, 116, 462. A video with no keyframe, interval in the middle, 5000, 10,000,
20,000 packets: 59, 200, 765.

Replacement: `PacketIndex.kindFor(request)` answers the `kind` `inputFor` would,
building nothing. Both use one private decision, so the rule is written once. It
drains the pending records first and throws `IndexMemoryUnavailable` as
`inputFor` does.

- Track not complete, `coveredThrough < to`, and not a video copy: `needs-index`
  without selecting. On every such path `inputFor` answers `needs-index` now.
  A video copy can answer `terminal` before the coverage is reached, so it is
  decided in full.
- While the track is not complete, the track remembers for the last
  `(from, to, mode)` that no decode start exists, or that the answer was
  `result` for a mode other than copy, and answers from it. Both are permanent:
  appends only add higher indices, so the first selected record and the records
  before it do not change, and coverage only grows.
- When the records were read and none falls inside the interval, the answer
  `needs-index` can still change, so it is not kept. What is kept is how many
  records were examined for that `(from, to, mode)`: the next question examines
  the records after them, and the last one again, because
  `extendLastPresentation` can lengthen it. Records before the last one do not
  change: an index asked through `kindFor` only appends to its tables. This matters when the times are not ascending, where the table is
  read in full; records in time order are searched. Found in review: such a
  track and one question per packet, 1004, 4004, 16,004 packets: 16, 179, 2483.
- Refusal and completion are checked before the remembered answer.

Memory: one remembered answer per track.

`ready` and the two AVI call sites use `kindFor`. The kinds, and so the moment
reading stops, are unchanged.

`AviContainer.js:631` also filters every declared stream at every chunk to find
the tracks it asks about. The number of streams is that of the file's `strl`
lists (`#readHeaders`, line 70), with no limit; only a chunk's stream number is
two digits. Copy, streams equal to chunks, 4000, 8000, 16,000: 85, 306, 1617.
The list does not change during a call (`clocks` gets every key before the scan,
line 483), so `#readUnindexed` builds it once.

`ready` also filters every declared track after every packet. The program tables
may declare one PID any number of times (`MpegTsContainer.js`, a track for each
entry), so the list has no limit; files of 0.23, 0.90 and 3.6 MB took 146, 2390
and 41,099. The asked tracks, each number once, are chosen once per call of
`readMpegTsPackets` and of the two callers in `MpegPsContainer.js`; the list and
the interval do not change during a call. An interval that asks for no video or
audio track is ready at once, as now.

Test: `n` packets of times that go back, all outside a covered interval, with a
question after each; `n` transport packets of a program that declares one PID
`n` times.

Test: `n` packets appended with a readiness question after each, for the three
shapes: time stamps that do not advance; no keyframe; one track ready and
another with no packets; and `n` AVI streams with `n` chunks.

## 9. Pictures in declared cadence

`CadencedPictureOrder.js` filters all pending pictures on every push (line 22),
and on every assignment filters, reduces and spreads them (lines 26, 37). A first
picture with a very high order keeps every later one pending: 4000, 16,000,
64,000 pictures: 120, 1646, 66,094; the spread throws at 130,000 entries.

Replacement:

- unassigned pictures in their own array, in push order; it holds at most
  `reorderDepth + 2`, at most 18; the chosen one is the first of the lowest
  order, as `reduce` chooses now;
- the pending pictures in a queue (`Queue.js`) that is drained from a head index
  and cut when the head passes half of it;
- the smallest time among assigned pending pictures is that of the earliest
  assigned one not yet drained, because times rise with each assignment: keep
  them in assignment order in a second queue;
- `through` is that time, or `#next` when there is none.

Measured: the prototype gave the same appends, coverage calls and errors on
100,000 generated sequences; 4000 and 64,000: 0.4 and 4.

Memory, 16,000 pictures pending: 1.8 before, 2.1 after.

Test: a first picture of the highest order, then `n` pictures. No test reaches the
length at which the spread throws: the old code is too slow to get there, and the
time test covers the place.

## 10. Elementary stream stamps

`ElementaryAddresses.stampAt` (`ElementaryAddresses.js:29`) removes consumed
stamps with `shift()` one at a time. One ask after 20,000, 40,000, 80,000,
160,000 stamps: 21, 97, 390, 1573.

Replacement: the stamps in the queue of section 9, taken off one at a time as
now. One `splice` of the prefix, first planned here, would fail
`bitstream-one-rule.test.js`, which finds the one class that holds the stamps by
its `stamps.shift()`.

Memory, 80,000 stamps: 4.55 before and after.

Test: `n` stamps, then one ask.

## 11. A track looked up among all ffprobe streams

`FfprobeContainer.js:69,147,184` scan the tracks per stream and per packet: cost
streams times packets, both stated by the file. The same shape as the copy of a
lookup by number at 1000, 2000, 4000, 8000 tracks and as many lookups: 0.3,
1.5, 5.6, 19 (that loop was not timed in this file itself). Replacement: a map
from track number to its track, kept beside the tracks; a second stream of one
number is refused. Same errors.

Test: `n` streams and `n` packets.

## 12. Spreads over lists the file states

`hevc-configuration.js:26` calls `Math.max(...sequences.map(...))`: the record
holds up to 255 arrays of up to 65,535 units each. `AviContainer.js:402` calls
`Math.max(...stated)` over every declared video and audio stream. A spread of
130,000 values throws `RangeError`. Each becomes a `reduce` with the same value.

Test: a configuration with more sequence parameter sets, and a header with more
streams, than a call accepts.

## Not changed

- Bounded by the format or a stated limit: `AviContainer.js:512` (32 KiB, issue:
  21); ASF stream numbers (7 bits, duplicates refused, `AsfContainer.js:105`),
  and MPEG-PS stream ids (a byte), so the loops over tracks in those readers
  stay; `h264-configuration.js:21`, a spread of at most
  31 values (`avcc[5] & 31`).

## Files

`services/media/container/mp4-fragments.js`, `Mp4Container.js`,
`asf-packets.js`, `MpegTsContainer.js`, `PacketIndex.js`, `mpeg-ts-packets.js`
(whose `ready` `MpegPsContainer.js` asks), `AviContainer.js`, `CadencedPictureOrder.js`,
`ElementaryAddresses.js`, `FfprobeContainer.js`, `hevc-configuration.js`, the new
`Queue.js`, `services/media/probe-packets.js`. No other change of
this issue touches them.
