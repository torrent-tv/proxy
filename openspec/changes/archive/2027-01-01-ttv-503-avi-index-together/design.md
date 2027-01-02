# Design: an OpenDML AVI starts from the first parts of its index

Issue torrent-tv/meta#503. Code is named as of `bd098058`. Logs: `session-logs-2027-01-01-ttv503` and the issue's comment of that day.

## Facts

1. **The wait.** 74 pieces hold part headers and 4 more the ends of tables. The index was complete at 183 s, the encoder started at 184 s.
2. **After the index the gate waited for something else.** From 18:04:29 on `playback readiness` gave a number each time (`minimum-safe-delay`,
   527 to 4795 s) until playback at 298 s. At 18:04:29 the tail had 2339 mapped and 1857 unmapped pieces (`addressed: false`) and the delay
   was still a number: unmapped film is priced by the file's density (`docs/forecast-source-continuity.md`). Before the first input the
   reason was `encoder-input-path-unknown` (62 lines). So the gate needs the first input, not the whole index.
3. **The sound waited longer.** After the index its table for the whole film asked for 29 884 416 bytes of memory, and its input was ready at 18:04:25.996,
   12 s after the picture's (18:04:13.741).
4. **FFmpeg with a part of the index**, compared by `framemd5` with the whole file:

| FFmpeg | input | `cache:` | result |
|---|---|---|---|
| 8.1.4, add-on, picture and mp3, 8 parts a stream | first parts, 503 for the rest | yes | same, `-ss` too |
| the same | the same | no | **1 picture, no sound, exit 0** |
| the same | count in `indx` cut to the parts held | yes and no | same, `-ss` too, nothing refused |
| 6.0, Mac, 32 parts and a text stream with an index | count cut to 4, the text stream's to 0 | yes and no | same, `-ss 2.52` too, nothing refused |

5. **Times.** The clock counts packets (picture) or bytes or blocks (sound) from the start of the stream (`clockOf`), and FFmpeg counts the same way
   over the parts it loads. A part read without those before it has no time.

## Which parts an interval needs

Each picture and sound stream has a prefix of parts: part 1 to part k. Packets of a prefix have exact times. Nothing is read out of order
into the index, and `dwDuration` of a super index entry is not used: no measurement shows what writers put there, and FFmpeg would
still misplace the packets after a gap.

An interval is covered when `mediaRanges` finds inside the prefix everything it names today: the keyframe after the one that follows `to`, every other
stream up to that time, and `READ_AHEAD_PACKETS` more; the same for the stream search from 0. A stream whose last part is in the prefix is covered to its end. Today a
missing later keyframe means "to the end of the film"; that holds only when the picture's last part is in the prefix.

What is asked for when it is not covered, per stream that falls short:

- no part held: the first one;
- otherwise the parts up to `to`, by the seconds a part has held so far in this stream (the prefix's end over its number of parts), at least one more.
  If the estimate falls short the next reading estimates again from more parts. For one interval the least number of further parts doubles each time (1, 2, 4, ...), so a film whose estimate is nearly right
  asks for little too much, and a crafted file whose parts always end just short is done in a logarithmic number of rounds (security review of proxy#249: 100 000 empty parts in 10 000 streams took 16.9 s, `main` 0.07 s).

The parts given to a run are the smallest prefix that covers its interval, not what happens to be held. The answer for an interval is thus
always the same and may be cached (`SegmentSourceRanges`).

**A seek while the index is partial** waits for all parts before its target, asked for together and urgent: at the field's speed at most 118 s. Its times and pictures are those of the
whole index. Before 183 s this is no later than today. After it the parts must have been read ahead, see below. A start from a saved position takes one answer more than a start from 0.

## Who asks for the rest

The download map, and nobody else. Its pass goes over the film's segments by priority. The first segment that the prefix does not cover and that is not
urgent names **all** parts still missing, at that segment's own priority (`packetInterval.readAhead`, set by `PlaybackResolution` from the urgency `map-zones.js` gives the zone). An urgent segment and an encoder's input name only
the parts they need.

In the field's film the pieces with part headers came as one series of 32 and one of 42 (`index-pieces.tsv`), so over 8 510 s a part covers about 266 s in one stream and 203 s in the other. The rest therefore stands behind the film of the next 203 s, and ahead of the film after it. Film nearer than
that always goes first, also as the viewer moves. 1.43 GB over 8 510 s is 0.17 MB a second of film, so those 203 s are about 34 MB, 25 s at 1.38 MB/s.
Assumption, settled by AC-3: the whole index is then there at about the time it is today (183 s). Lowest priority, as chapters have, was rejected:
the index would follow the whole film, and a seek would wait where today it does not.

`PlaybackResolution` puts an output into `waiting` when `step` is `packets` and the answer is `needs-ranges` with `isIndex`, as it does for `navigation`. A `needs-ranges` without it, as of an ASF file, holds nothing: each segment lacks other bytes, and all are asked for in one pass. Otherwise
each of about 2000 later segments would read the index again in one pass.

## What uses the index

| consumer | with a prefix |
|---|---|
| film length, even grid | unchanged: stream headers |
| `source-navigation` | sound alone: no index. Picture: parts up to the first keyframe |
| `source-ranges` | the interval's prefix; `commonRanges` name its parts only |
| sound packets | one table that grows with the prefix (`coverThrough` at the stream's clock after the last packet), `complete` at the last part. Earlier packets are all there, which the MP3 bit reservoir needs |
| AC-3 | its table per interval, as today. Running out of packets before the last part asks for more parts; it is not the end of the film |
| native source map | maps the covered zones, skips the others, asks for nothing |
| keyframe table | not read, see below |

**Copy of the picture.** `parseKeyframeIndex` lets only pictures without reordering be copied (`INTRA_PICTURE_CODECS`: MJPEG and raw). The page names no such codec among those it can play
(`server`, `origin/main`: no JavaScript file names MJPEG), so such a copy is never planned and no share of files is affected. H.264 and HEVC in AVI can be planned as a copy, and today
wait for the whole index only to be told to re-encode. For an OpenDML AVI the statement `keyframes` therefore answers `{ times: null, copyable: false }` from the headers. `OutputOpening` checks
`copyable` before `readable`, and `MediaReadParams` passes `copyable` on, so the log names the right reason. Without times a run seeks with the exact time and `-accurate_seek`, as
run `#2..#5` did in the field before the table was there. Files with `idx1` keep their table.

## What FFmpeg is given

The `source-ranges` answer carries `edits`: for each stream with an `indx`, 4 bytes at its `nEntriesInUse` with the number of parts of the prefix; 0 for a stream that is neither picture nor sound. No edit where the number
is unchanged. The container names them; `OriginalInput` applies them to the bytes it answers over HTTP, both from memory and from a file whole on disk. The bytes in the
shared store stay those of the torrent, since runs with different prefixes share them. The fingerprint includes the edits.

This covers every run, with `cache:` or without (no proven cache, `encode/input-cache.js`; file whole on disk). 503 for a missing part was rejected: without `cache:` it ends in 1 picture and exit 0.
A run that ends with exit 0 before its last piece is already a failure and not a finished film (`ENCODE_EXIT.SHORT`, `EncodeRuns.js`); a test keeps that.

**Direct reads of a file that is not whole on disk state `-short_seek_size 1`** (`source-command.js`). FFmpeg reads on to a place ahead, instead of asking for it, when it is nearer than a threshold. Over HTTP without `cache:` that threshold is at
least the size the connection's receive buffer has at that moment (`http_get_short_seek` in `libavformat/http.c`), unless the option states one. It then read past the end of the range it was answered with, to a part
in the next range, and the run ended short with exit 0. With the option only the 32 KiB threshold of FFmpeg's own buffer is left, and every range is already widened by that much (`FFMPEG_INPUT_BUFFER_BYTES`). It is
given to every container read directly, not to AVI alone. A read of a file whole on disk is answered to the end of the file, not of its range, so FFmpeg meets no end to read past, and it does not get the option: on a PCM AVI of 114 MB it made 605 requests instead of 6 and took about 290 ms instead of 70 ms (review of proxy#249).
Answered only to the end of the run's own range, as it was before, such a file without the option gave short runs: 13 of 100 of segment #0 and 4 of 100 of segment #6, all exit 0, on
the AVI of the table below (2027-01-02). Answered to the end of the file, none of 100 of either was short, with no more requests.

Measured on 2027-01-01 with FFmpeg 6.0 (`ffmpeg-static`, developer's Mac, four runs at a time, 50 runs a row), on generated files of 64 s and about 4 MB, the inputs resolved by the product's own containers:

| file, segment | short runs without the option | with it | requests of a complete run, without and with |
|---|---|---|---|
| AVI, 8 parts a stream, #0 | 4 of 50, all exit 0 | 0 of 50 | 5 and 5 |
| the same, #6 | 1 of 50, exit 0 | 0 of 50 | 18 and 18 |
| Matroska, #0 | 0 of 50 | 0 of 50 | 1 and 1 |
| the same, #6 | 0 of 50 | 0 of 50 | 4 and 4 |

No extra request was made on these files. A file in which FFmpeg skips more than 32 KiB and less than the receive buffer inside one range makes one request more for each such skip; its cost was not measured.
The requests go to the proxy's own loopback address.

## Growing index

`AviIndex` in `avi-index.js` owns the prefix; `AviContainer` holds one and asks it. One reading runs at a time; a caller that waited checks its interval again.

1. Once: the super indexes and all today's checks on them, `requireSeparateChildren` included, before any part is read.
2. The headers of the wanted parts are read together, in groups of at most `READ_BYTES` (1 MiB) and `READS_TOGETHER` reads, every read of a group started before any is awaited. Headers of parts that touch are one read. What a later group misses joins the same answer.
3. Parts that follow the prefix without a gap are checked, their memory is reserved (`ENTRY_BYTES` a packet), their tables are read in groups of at most `READ_BYTES` and they join the prefix whole.
   A part joins although later ones are missing, so nothing is read again. An error releases the reservation of the part it broke off.
4. What is missing is named in one `BytesUnavailable`: for a part whose header is not read its first 1 MiB at most; once the header is read and checked, the missing
   blocks of its table, at most the bytes the header states, inside the part.

The index ranges of an answer go on from those of the last answer, and parts that meet once padded are one range, so an interval does not go over all parts again.
The work of a reading grows with the number of parts and of their bytes, never with the square of it: a super index may state hundreds of thousands of empty parts.
All reads of a group settle before anything is thrown. Another error than missing bytes goes first.

- **Memory**: refused for a part, the answer is `needs-memory` for intervals that need it; the prefix stays usable. The sound table reserves per part too.
- **Bounds**: streams of a file with a super index by the two digits of a chunk's number, 100 (a file without one is scanned as before and keeps its own bounds, `avi-unindexed-scan.test.js`); FFmpeg itself opens 1000 at most (`max_streams`). `READS_TOGETHER` = 256 is chosen, not measured: it keeps the objects of one group small, where 1 MiB of 32-byte headers
  is 32 768 reads. The arrays of a stream grow by doubling, not once a part. `edits` are ordered by position, made once for each number of parts held, and found by halving for a block of an answer. Parts by the super index's own bytes and by sharing no byte of the file; packets by the part's bytes; ranges of an answer by the file's length over the piece length, plus one, because ranges
  with less than a piece between them are joined (`unionInclusive(ranges, portionBytes)`).
- **A damaged part** is refused with today's message when it is read, and the refusal is kept. Intervals before it play. Intervals that need it or a later part are refused: the
  viewer sees the film up to there and then the error, where today there is no picture at all.

`answersWithoutReading` and `packetTableWouldWait` answer for the interval they are asked about.

## Several ranges in one answer

- `new BytesUnavailable(start, end, received, ranges)`: `ranges` optional, inclusive, ascending, apart; `start` and `end` are those of the first. Message of several:
  `<n> ranges of the file are not available yet, the first is bytes <start>-<end>`.
- `missingRangesOf(error)`: `error.ranges`, or the one range. Used by `ContainerOrchestrator` (`needs-ranges`, `getKeyframeIndex`) and `KeyframeTables`. `DownloadMaps` already makes a zone of each.

## Log lines

- Several ranges: `media request=<id> needs <n> ranges of <sum> bytes, <first start>-<last end>`.
- When the prefix first covers an interval, and when it is whole:
  `AVI "<label>": index holds <n> of <m> parts, <bytes> bytes, covers <s> s of <d> s, <ms>ms after it was first asked for`.
  The first of the two is said once per file, for the first interval covered; when that interval needs every part, only one line is said.
- `encode input ... ready` ends with `, index parts <n> of <m>` for such a file, a run of the sound alone included. This is the line of AC-3.
- `<m>` counts the parts of the picture and sound streams of the file, `<n>` those of them held (in the `ready` line: those the input states).
  `<s>` is the time up to which every picture and sound stream is held: the least of their clocks after the last packet held, a stream held
  whole left out; `<d>` is the film's length. When the index is whole `<s>` equals `<d>`. Both have three decimals at most.

### The held segment's line

`EncodeInputs.waitOf(output, index)` states what the input of a piece waits for, from the requests already there. It asks for nothing.
It takes the request of that output with `from <= index <= to`, the one with the largest `from` if several, and returns null without one:

| state of the request | answer |
|---|---|
| no attempt has ended yet | `{ kind: "preparing" }` |
| an attempt ended | its `kind`, with `ranges`, `bytes`, `reason` where the result has them, and `isIndex: true` where the index was missing |

`EncodeInputResolution.resolve` marks an unanswered `source-navigation`: `{ ...navigation, isIndex: true }`. That statement reads the
index and nothing else. On a seek the parts up to the target are missing at `source-ranges`: the `BytesUnavailable` of `AviIndex`
carries `isIndex: true`, `ContainerOrchestrator` copies it to its `needs-ranges` answer, and the line names the index there too. `SegmentServing` gets the optional port `inputWaitOf(output, index)`, wired in `wire-outputs.js`.

With no live run of the output, the end of the `holding` line (after `at <speed>`) is ` — no encoder runs` alone for a held file that is no numbered segment (the init file), and for a segment ` — no encoder runs: ` and:

| `waitOf` | words |
|---|---|
| `needs-ranges`, `isIndex` | `its input waits for the file's index, <n> range(s) of <bytes> bytes, first <start>-<end>` |
| `needs-ranges`, `needs-bytes` | `its input waits for bytes of the film, <n> range(s) of <bytes> bytes, first <start>-<end>` |
| `needs-memory` | `its input waits for memory, <bytes> bytes` |
| `needs-source` | `its input waits for the source file` |
| `preparing` | `its input is being prepared` |
| `result` | `its input is ready` |
| any other kind | `its input has no answer: <reason, or the kind>` |
| null, or no port | `no input is asked for` |

`the encoder has not moved, so it is waiting on its input` is said only where a live run exists. `<reason>` is escaped.

## Clarified during implementation

- Navigation of the picture with no part held names the first parts of the sounds too, without waiting for them, so that all first parts are asked for together.
- The sound table is covered up to the last packet written, not to the clock after it: a packet's duration, and the packet after an interval, are then those of the whole index.
- `waitOf` also looks at inputs already taken and not released yet, and says `result` for them: taking an input removes its request.
- A held file that is no numbered segment (the init file) has ` — no encoder runs` alone: no input can be named for it.
- `waiting` on `needs-ranges` of `packets` applies to every container, not to AVI alone.
- In the native source map only a missing index leaves a zone out; damage or a memory refusal still fails the whole map.
- An answer for a direct input without the shared store is always one buffer, copied where edits apply; only answers from the shared store are given in parts.

## Products of stated numbers, as built

Found while the bounds were written, beside those the specification names; each was measured on a generated file.

- Asks times parts behind a gap: a part found behind a missing one is not looked for again while that one is missing (600 000 parts read ahead with the first missing: 548 ms the first time, 2 to 6 ms after it).
- Asks times missing parts: once a part is found missing, the next ones of its stream less than half a torrent piece after it are named without a read of their own, from the next group of reads on. Such an answer may name
  held bytes where more than `READS_TOGETHER` parts lie in one piece (600 000 missing parts: 35 to 94 ms an ask, 670 ms with a read for each).
  It happens where one reading asks for more than `READS_TOGETHER` parts of one stream, a part of an earlier group was found missing by its own read, and a held part begins less than half a piece after it. Bytes that arrive in whole
  pieces leave this only at the edge of a piece. Every such answer also names the part whose read was refused in that same reading, so it never consists of held bytes only, and the same ask gives another answer only after an arrival:
  once that part is there, its read succeeds, it joins or is known as found, and the next part that is missing takes its place.
  Run on 2027-01-02 on generated bytes, 2000 parts of one packet read ahead, a piece of 1 MiB, one part arriving after each answer (the first named, the last or any), none or half of them held at first: 774 to 2000 answers,
  each followed by the arrival of a missing part it named, none of held bytes only, and each reading ended.
- Intervals times packets: the first and last byte of each 1024 packets (CHOSEN) are kept, and the ranges of the stream search are worked out once (1 500 000 pictures after one keyframe: 0.1 ms an interval, `main` 1.3 ms).
- Answers times edits: the edits of an answer are found by halving and written into a copy of 64 KB at most at a time, so 400 000 edits make no object each. The digest of a list of edits is worked out once.

## Alternatives

- All parts together before the first encoder: 118 s in the field against 4.6 s.
- A separate reader for the rest of the index: a second owner of priority beside the map.
- A table of sound packets per interval: a transcoded MP3 needs earlier packets, and how many is known only after reading them.
