# Design: an MP4's samples are read by runs

Issue torrent-tv/meta#588, rows 5 to 9. Code references are to commit
`a9053e05`; paths without a directory are under `services/media/container/`.

## Measurements

Node 24.23.0, Apple M5 Pro, 2026-12-25 and 2026-12-28, one run each, pure modules
over buffers. "Today" is `1be6d95e`; `services/media` is the same in `a9053e05`.
"Prototype" is this design written in a copy of `1be6d95e` outside the
repository.

| input | bytes held | today | prototype |
|---|---|---|---|
| `stts`, one run of 1e9, keyframe times | 368 | 7016 ms | below 1 ms |
| `ctts`, one run of 1e9, keyframe times | 392 | 6508 ms | below 1 ms |
| 1e8 text samples of one size, one walk, nothing held | 462 | 1972 ms | 0.3 ms |
| one `trun` of 1e7 samples without fields | 640 | 3458 ms, 800 MB | 2 ms, 4 KB |
| 100 `trun` of 1e5 samples at one address | 2620 | 3431 ms, 800 MB | 2 ms, 12 KB |
| `stsz` of one size, 1e7 samples | 548 | 1551 ms, 800 MB | 1 ms, 4 KB |
| 60 000 text samples of 31 356 bytes, each a byte after the last | 331 842 | 1.88 GB of text, 2.2 GB | refused |

| legal table | today | prototype |
|---|---|---|
| film of 3 h: 648 000 pictures at 60/s with `ctts`, 506 250 AAC frames; index | 273 ms, 92 MB | 76 ms, 55 MB |
| its keyframe times from `stss` | 19.9 ms | 5 ms |
| largest `moov` read (32 MiB, 8.4 million stated sizes), index | 1548 ms, 671 MB | 359 ms, 403 MB |
| the same, 2000 intervals of 4 s, ranges | 85 ms | 70 ms |
| 2 h of 48 kHz PCM, 345.6 million samples of 4 bytes, index | refused: 27.7 GB asked | 20 ms, 16 MB |

Text on the bound of section 5, prototype. "Twice" states each text two times, so
the same number of cues lies in half the bytes. Walk with every byte held, then
`finalizeCues`, the joined text and the JSON of the cues:

| cues, bytes of a sample | bytes covered | read | walk | heap | joined text | JSON |
|---|---|---|---|---|---|---|
| 20 000 of 3, once | 60 000 | 60 000 | 11 ms | 1.6 MB | 40 KB | 1.3 MB |
| 20 000 of 3, twice | 30 000 | 60 000 | 13 ms | 1.6 MB | 40 KB | 1.3 MB |
| 320 000 of 3, twice | 480 000 | 960 000 | 133 ms | 21.3 MB | 640 KB | 21.4 MB |
| 100 of 30 000, twice | 1 500 000 | 3 000 000 | 0.8 ms | 3.2 MB | 3.0 MB | 3.0 MB |
| 1600 of 30 000, twice | 24 000 000 | 48 000 000 | 14 ms | 48.4 MB | 48.0 MB | 48.1 MB |

Sixteen times the bytes covered give 10 to 18 times the time and 13 to 17 times
the memory, text and JSON; a track on the bound costs what a track of twice its
bytes costs without a repeat. One sample more is refused, with no byte read.

Equality with `1be6d95e`: 2000 generated files (tables and fragments, interleaved
chunks, shared audio and video chunks, 5520 text chunks stated a second time whole
or shifted by part of a chunk, `co64`, `ctts` of both versions, `stss`, edit lists,
empty samples, MP3), 149 910 interval inputs in both modes, bounds, keyframe times
and media info. 52 081 cues, read in four passes over random held ranges, equal
those of a sample-by-sample oracle, and those of today in the files that repeat no
text (see section 5). The work of a pending cue read (`cueWorkOf`): 14 400 answers
over films of single records and 10 800 over MP4 runs of one size, equal amounts.
The related existing tests pass but for those named in "Existing tests that
change". Designed only: the log line of a refused text track.

## Where the numbers go

| stated | read by today |
|---|---|
| `stsz` count and size | `packetIndexFromMoov` (`Mp4Container.js:1304`, loop `:1389`), `subtitleSampleView` (`:1555`), `firstPresentedSeconds` (`:1431`, by runs) |
| `stts`, `ctts` runs | the same, and `resolveSampleTimes` (`:1910`), `readCompositionOffsets` (`:1947`) |
| `stsc`, `stco`, `co64` | `packetIndexFromMoov`, `subtitleSampleView` |
| `stss` | `packetIndexFromMoov`, `keyframeTimesFromMoov` (`:2035`); each entry is four held bytes |
| `trun` count, `tfhd` and `trex` defaults | `readMp4Fragments` (`mp4-fragments.js:69-104`), then the check of the media boxes, one per packet |
| `elst` | twelve or twenty held bytes per entry, one pass; nothing to change |
| everything above as packets | `PacketIndex.inputFor`, `#decide`, `boundsOf`, `keyframesOf`: one step per packet |

Chapters have their own limits (`mp4-chapters.js`). `videoSampleRate` and
`trackBitrateKbps` already multiply. `sidx` and `stz2` are not read.

## The rule

The number of steps is at most the entries held in the tables plus the samples
whose bytes are held. No bound is chosen: each check compares a statement with
another statement, with the bytes that carry it or with the file. What each table
states is as `Mp4Container.js:1237-1243` and `:1921` quote it from ISO/IEC
14496-12 (§8.6.1.2, §8.6.1.3, §8.7.3 to §8.7.5); `stss` and `trun` are read from
the code that parses them. The one factor, twice for text, is explained in
section 5.

## 1. One reader of the sample table

New `mp4-sample-table.js`, `readSampleTable(bytes, boxes, fileSize)`. It is the
owner of these checks; `packetIndexFromMoov` and `subtitleSampleView` lose
theirs:

- each table holds the entries it states;
- the samples of `stts`, of `ctts` and of the chunks are as many as in `stsz`;
- the same tables read for the keyframe times alone (`entryReader`) hold no more entries than their bytes, and none where
  the box is shorter than its own count;
- the times add up to a safe integer (the sum of count by duration);
- `stsc` runs start at chunk 1, ascend and stay within the chunks; `stss`
  ascends within the count;
- the bytes of a track's samples together are at most the file, whether one size is
  stated for all or each has its own (`stated > fileSize`); for a text track section 5
  decides instead, and refuses that track alone.

An error about a count or a size states both numbers; one about the order of `stsc` or
`stss` or the sum of the times names the table. For example `MP4 sample timing count differs from
its size count: 900 against 1000.`

`runs()` gives runs in decode order: `{ count, ticks, duration, composition,
address, size, keyframe, restKeyframe }`. A run ends where `stts`,
`ctts` or the chunk ends or the next `stss` sample starts; where every size is
stated, it is one sample. So there are at most `stts` + `ctts` + chunk + `stss`
entries + 1 runs for one stated size, and four held bytes per run otherwise.

## 2. Packets as runs

New `SampleRuns.js`: the record table of an MP4 track, beside `PacketRecords`,
for tables and fragments alike. A run is 48 bytes in typed arrays, in blocks of 4
KiB doubling to 64 KiB as in `PacketRecords`, admitted by the same index memory.
`reserveCapacity(runs)` asks for the whole table's memory at once, as
`reservePackets` does today; `length =` cuts back to the end of an earlier run
(fragment rollback).

- `ptsAt`, `durationAt`, `at` compute a sample with the expressions of today, in
  the same order of operations, so the doubles are bit-equal:
  `(ticks + composition - mediaShift) / scale + shift`; `dts` without the
  composition; the audio padding `-min(duration, max(0, shift - pts))`. Samples of
  size 0 are left out as today.
- The run last asked for is kept, and the next one is found without a search.
- `decodeFromIndex` of MP3 is held in pages of 1024 numbers, admitted when the
  first is written.

`PacketIndex` asks both record classes by runs. `PacketRecords` and
`PacketRecordsChain` answer `runStart(i) = i`, `runEnd(i) = i + 1`,
`rangesOf`, `excerpt`, `firstAtTime`, `forEachRunInTimeRange` over single
records; `SampleRuns` over its runs. Within a run times never go back, so:

- `#decide` finds the first, the last and the first played sample of a run by
  binary search in place of collecting every index;
- the decode start before a picture is searched run by run;
- a copied picture's two sync records are found by `firstAtTime`, run by run,
  in decode order (torrent-tv/meta#604);
- `boundsOf` reads two samples of a run;
- `inputFor` joins `rangesOf` and gives `ranges`, `packetCount`, `packetBytes`,
  and `packets`, built when first asked. It is built from a copy of the
  interval's runs: the table may be let go of while an admission waits for
  memory;
- `eachPacket()` gives the packets one at a time, the function `packetRuns()` the runs of that
  copy, `{ count, address, size, at(offset) }`; a single record is a run of one.

Who may ask for what:

- planning (`SegmentSourceRanges`, `direct-segment-input.js`,
  `NativeSourceMap.js`) reads `ranges` only. `SegmentInputs.forInterval` adds the
  track to the answer (`Object.assign(input, { track })`): a spread would build
  the packets;
- `AdmittedInput.js:14` takes `packetBytes` for PCM and asks for `packets` once
  the ranges are held;
- `SubtitleOrchestrator.js:72` reads through `eachPacket()` and stops at the
  first packet that is not held;
- `PreparationReads.js:160` keeps `{ count, ranges, runs }` in place of the
  packets.

**What is left of a cue read.** `cueWorkOf` (`SubtitleOrchestrator.js:165`)
states `count` less the samples of `runs` that were read, and `ranges` less the
bytes of those (`subtractInclusive`, new in `utils/byte-ranges.js`). Which were
read is asked of the runs, not of the interval's times: an interval's packets
adjoin in the table, so a short line between two that reach into the interval
belongs to it though its own time does not; a comparison by times counted it
wrongly in the prototype's first form. The orchestrator keeps the identity and
the address of each packet read, sorted by address. A run looks up the packets
read at its addresses, or its own samples when they are fewer, and compares
identities. The work is the runs of the interval and the samples read: 4e8 samples
stated and 4000 read, 1.6 ms. A text read at one time and due again at another is
one packet left, with no bytes left to arrive.

**An interval's packets are at most its bytes**, for picture and sound. A sample
takes at least one byte, so more packets than bytes in the interval's ranges means
that the same bytes are read again. Text is left out: several empty lines may
point at one text of three bytes within an interval, and the rule of section 5
bounds the whole track. Larger samples that share bytes are bounded over the track by
the file (section 1, section 3). `inputFor` compares the two counts by runs and answers
`terminal`, `packets-exceed-their-bytes`, with a message that states both; the
encode input's line (`wire-outputs.js:1211`) prints it. Measured: 1e9 samples in
one megabyte, 2.6 ms.

**Keyframe times.** `keyframesOf` is the one answer with an element per sample,
asked for a fragmented picture (`Mp4Container.js:1039`). `parseKeyframeIndex`
counts them by runs, admits eight bytes for each from the index memory
(`RetainedBytes`), held with the container, and fills the list giving the thread
back after each 64 KiB of it (8192 times), the largest block of the record tables.
The list is sorted only when a time went back. It is built once per container and
kept; a failed build is not kept. Prototype, a run of 1e7 samples that are all
keyframes: 150 ms in all, the longest hold 11 ms, 80 MB admitted. With less memory
the read ends as `IndexMemoryUnavailable` before a time is built. A source
forgotten between two slices ends the read with `Metadata source was forgotten
during its read.`, and nothing stays admitted.

## 3. Fragments

`mp4-fragments.js`: before the loop, the count of a `trun` times the bytes of its
per-sample fields equals the bytes left in the box. That check is made after the
loop today, and says nothing of a count without fields. A `trun` without
per-sample fields is one run, whose first sample has its own keyframe flag; with
fields, one run per sample. `count * size` and `count * duration` are checked for
the file and the safe integers before the run is kept.

The check that samples lie in the media boxes is made once per run: a run is
contiguous and two boxes have a header between them, so a run lies in one box
exactly when each of its samples does.

The same pass adds up the bytes of the runs, over all fragments of a track. Picture or
sound that states more bytes than the file is refused as a table is (section 1), with
both numbers: `MP4 fragment sample sizes exceed the file: 500 samples of 2000 bytes in
1040.` Each `trun` alone is held against the file before its samples are kept.

## Samples that share bytes

The file's length is the bound on them: a track
whose samples share nothing cannot state more, so no chosen number enters, and the check
is the one already made for samples of one stated size.

| films | what was asked | tracks refused | intervals whose samples share bytes |
|---|---|---|---|
| 73 MP4 and MOV files at hand (H.264, HEVC, AV1, VP9, MPEG-2, MPEG-4 pictures; AAC, MP3, AC-3 and PCM sound; tables and fragments) | 93 tracks, 196 intervals of 4 s | 0 | 0 |
| 2000 generated films with tables | 23 249 intervals | 0 | 0 |
| 2000 generated films whose chunks are named again, whole or in part | 23 190 intervals | 0 | 10 151, up to twice their bytes |
| 2000 generated fragmented films | 21 992 intervals | 0 | 0 |

The most a track of the first row states is 0.9999 of its file, a file of sound alone.
ISO/IEC 14496-12 lets chunks name the same bytes, so a film may do it; the third row is
that case. A bound by the bytes an interval covers would refuse those 10 151 intervals and
is not used. What an interval that shares bytes may take is the reservation's
(`encoder-input`, "The reservation covers the bytes given to the encoder").

`firstFragmentRate` multiplies a run's duration by its count. The sum of the same
doubles added one by one differs in the last bits; the tests compare with a
tolerance.

## 4. Keyframe times of a table

`resolveSampleTimes` walks the ascending `stss` numbers and the `stts` and `ctts`
runs together, each table once; `readCompositionOffsets` goes. The expression
is that of the packets, `secondsOf` in `SampleRuns.js`: `(ticks + offset - mediaShift) / scale + shift`, in this order,
because the cuts of a copy compare exactly. `classicTrackClock` reads the three numbers from the edit list and refuses the
lists it refused before (`fix-mp4-empty-edit-keyframes`); there is no other expression for a time.

## 5. Text subtitles

`subtitleSampleView` keeps `length`, `at`, `map` and the iterator, now by runs,
and gains `within(ranges)`: the samples that lie whole in the held ranges.
`readHeldSamples` (`Mp4Container.js:405`) asks for those and passes over the ones
already read. A walk is then the runs plus the held samples.

The walk keeps what it has read by sample number. Today it keeps it by address
(`harvested`), so of two samples that point at one text only the first gives a cue
in a walk; from here on each gives its own at its own time. The packet read already
does so (`packetIdentity` holds the time).

`refuseRepeatedText(extents, name, fileSize)` in `mp4-sample-table.js` decides once
per track whether its text can be read, and the answer is kept. An extent is a run:
a chunk of samples of one size, or one sample. A track is refused, with both
numbers, when

- an extent ends past the file;
- its samples together are more than twice the bytes they cover (the union of the
  extents): what is read again is then more than the text itself.

Twice is chosen (`TEXT_READ_AT_MOST`, marked as chosen): a muxer may point several
samples at one stored text, an empty or a repeated line, and such a film keeps its
subtitles. Within it everything is read, whole and partial repeats alike. The cues,
their text and what is sent to the page are then at most those of a track of twice
the bytes covered (the table under "Measurements").

Extents that ascend without a shared byte need one pass and no memory. Others are
compared after sorting the starts and the ends, each by itself, as typed arrays:
how many extents hold a byte depends on how many starts and ends lie before it, not
on which start belongs to which end. That gives the union in one pass over both.

A sample of at most 2 bytes whose size or chunk states it alone is not an extent: it
is a length with no text, and each has at least four bytes of its own in a table. A
run of several such samples is one, since their count is a stated one.

The layouts, and the answer to each:

| layout | answer |
|---|---|
| interleaved tracks, gaps, chunks out of file order | accepted: only extents of one track are compared |
| samples shared by two tracks | accepted |
| several samples that point at one text, whole or in part, up to twice the bytes covered | accepted, a cue for each |
| empty samples (size 0; a `tx3g` of 2 bytes stated alone) | not counted: no text to read |
| other samples without text (a `wvtt` of 8 bytes) | counted as text: the reader reads them |
| edit lists | times only; the bytes are named once |
| audio and video chunks that overlap or repeat | accepted while the track states no more bytes than the file; the interval check of section 2 bounds the count. FFmpeg n8.1 reads on where a chunk's stated bytes are more than the distance to the next, with a warning (`mov.c:4803-4807`) |
| text samples that are more than twice the bytes they cover | the track is refused |

Text differs from picture and sound because it stays on the main thread's heap,
decoded, for as long as the file is open; picture and sound pass to FFmpeg
through a pipe as slices of the bytes held.

A refused track refuses itself: `PacketIndex.refuse(id, reason, message)` with
the reason `subtitle-samples-overlap`, and the walk throws the same message. The
same check runs over the runs of a fragmented text track. The film and its other
subtitles are answered: `warmSubtitleCues` (`SubtitleCues.js:442`) goes on to the next
track when the read of one throws, where today the first error ends them all. A Matroska file is read
in one pass for all its tracks: an error of that pass is noted for each of them and the pass is not repeated. The error
of a track is logged once per message, since the walk runs again for each piece. The track stays in the list and gives no cues, as one whose
cue read fails today (decided). `ContainerOrchestrator` logs it once per track, as
`#logRefusedIndexes` does: `MP4 "<label>": subtitle track 3 is not read: it
states 1881360000 bytes of samples in 91355 bytes of the file, more than 2 times
them`.

A table whose counts disagree keeps today's answer: the error reaches
`ContainerOrchestrator.#inspectRead`, the request ends as `media-read-failed`
and the line `media request=… terminal=media-read-failed: <message>` carries both
numbers.

## The thread

Fragments give the thread back at each box, as today.

The text check is made once per track in the walk's view and once in the index build. Its
work follows the table entries, of which the tracks of a `moov` share at most what
`MAX_MOOV_BYTES` holds. The runs of fragments are admitted by the index memory at 48
bytes each, and each has its own bytes in a held `moof`.

## Tests

Each fails on `a9053e05`, but for the layouts accepted, which guard what stays. No
test starts a torrent.

| row | input | asserted |
|---|---|---|
| 5 | 60 000 text samples of 31 356 bytes, each one byte after the last; the same shape in a file larger than their sum; the same in a fragment | refusal with both numbers; no byte read; the track is listed and gives no cues; the film's other tracks answer |
| 5, just past | `n` samples of 3 bytes, each text stated twice, and one of them a third time | refusal with both numbers; no byte read |
| 5, just within | the same without the third; samples shifted by part of a text up to the bound | a cue for each sample at its own time, from the packet read and from the walk |
| 5, growth | the case just within at `n` and `16n`, samples of 3 bytes and of 30 000 | bytes read: exactly twice the bytes covered; cues: the samples stated |
| 5, no text | a chunk of 100 000 samples of 2 bytes stated 1000 times; 1000 chunks of one such sample at one address | the first refused, the second accepted |
| 6 | `n` `stts` (then `ctts`) entries of `n` samples each | `assertProportional`: `n^2` samples from `8n` bytes grow 256 times today |
| 7 | samples of one size, `n` and `16n` stated, 10 held | reads and `isHeld` questions: the same number |
| 8 | one `trun` of 1e7 samples without fields; 100 at one address; a count that differs from the fields | index memory asked for: the blocks of one run (48 bytes) per `trun`, beside the `moof` itself; refusal before a sample is kept |
| 9 | `stsz` of one size, 1e7 samples | index memory asked for: one block |
| keyframes | a fragment run of 1e6 samples, all keyframes: enough memory, too little, forgotten between two slices | the times; `IndexMemoryUnavailable` and no time built; the read ends and nothing stays admitted; other work runs between two slices |
| cue work | an interval of many stated samples of which few were read; a short line between two long ones; one text at two times | the amount left equals a sample-by-sample count; the number of samples asked for follows those read |
| interval | 1e6 samples of 1 byte, the chunk stated 1000 times | `packets-exceed-their-bytes` with both numbers |
| shared bytes, tables | a picture, then a sound, of 100 samples with their own sizes at one address, together one byte more than the file; as many as the file | the first refused with both numbers and no index memory kept: before the repair the index was built; the second read |
| shared bytes, fragments | runs of two `moof` boxes at one address, each run within the file and together one byte past it; as many as the file | the first refused with both numbers and nothing admitted afterwards: before the repair each run was held against the file alone; the second read |
| shared bytes, text | the same sizes in a text track beside a picture | the text track refused by section 5, the picture read |

Beside them: a refusal test for each check of sections 1, 3 and 5; the layouts
accepted in the table of section 5; the comparison of generated files with a
sample-by-sample oracle; `packets` read after the index was disposed of; planning
builds no packets (a getter that throws).

## Existing tests that change

- `mp4-packet-index.test.js`, "a declared MP4 table requests its complete memory
  …": 10 000 samples of one size are now one block of 4 KiB. The property stays
  and is asserted on 10 000 stated sizes.
- `mp4-stated-samples.test.js`, "a hundred fragment runs of a hundred thousand samples each
  …" and "fragment runs at one address that state more packets than bytes …": the file is as
  long as the bytes its samples state (40 000 000 and 2000), so that the count is what is tested.
- `mp4-fragmented-local.test.js:38`: the 8192 bytes allowed were the first blocks
  of one `PacketRecords`; the first block of `SampleRuns` is 4096.
- `subtitle-packet-demand.test.js:193`: the stand-in of `packetFilm` for an input
  gives `eachPacket` beside `packets`.
- `preparation-reads.test.js:172` and `:181`: `cuePackets` is asserted as its
  `count` and `ranges`; `:187` stays.
- `subtitle-readiness.test.js:220`: the `packets` of the read are `{ count, ranges,
  runs }`.
- `support/subtitle-prerequisite.js`, `packetsOf`: the same form. Its other user,
  `progress-subtitle-prerequisite.test.js`, and `source-preparation.test.js` pass
  unchanged.
- `subtitle-cue-walk.test.js`: its stand-in for an MP4 answers `within(ranges)`, as the walk asks by runs.
- `subtitle-window-pieces.test.js`: `cuePackets` is `{ count, ranges, runs }`.

## Files

`Mp4Container.js`, `mp4-fragments.js`, `mp4-sample-table.js` (new),
`SampleRuns.js` (new), `PacketIndex.js`, `PacketRecords.js`,
`PacketRecordsChain.js`; `services/media/`: `SegmentInputs.js`,
`SubtitleOrchestrator.js`, `ContainerOrchestrator.js`, `SubtitleCues.js`;
`services/encode/AdmittedInput.js`; `services/server/PreparationReads.js`;
`services/viewer/subtitle-readiness.js` (its comment); `utils/byte-ranges.js`;
`docs/container-architecture.md` (record
tables and `inputFor`).
