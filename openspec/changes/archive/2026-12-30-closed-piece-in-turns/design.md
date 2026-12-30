# Design: a closed piece is read in turns with the rest of the thread

Issue torrent-tv/meta#588. Measured on 2026-12-30 on a Mac with Node 24.23.0, against the code before this change. Nothing here
starts a torrent.

## The path

FFmpeg names a closed file on its fourth channel. In that one turn `EncodeRun.#publishClosed` called `onClosed` of
`EncodeRuns`, which did, one after another:

1. `presentationSegment`: a piece with sound, or the first of a run without its leading pictures, rewritten;
2. `readCopySamples`: the samples of a copied picture as a list, with their ranges; for a piece without evidence `readMediaRanges`;
3. `proveCopyBoundary`: a second list, in presentation order, and the digest;
4. `judgePiece`, and the ranges of the pieces beside it;
5. `SegmentStore.publish`: the samples read again before the rename, and again after it.

After a stop, `leadingPictures` read the flushed files. Steps 1, 2, 3, 5 and the leading pictures follow the number of samples and
boxes in the file.

## Measurements

The whole path: one proved piece in memory, named to the real `EncodeRuns` and `SegmentStore`, with a chain of `setImmediate`
beside it. One run each. "Waits" is the longest time between two links of that chain. "After" is a prototype of this change.

| Pictures | time before | waits before | time after | waits after |
|---|---|---|---|---|
| 144 | 7.9 and 8.4 ms | 8.5 and 9.9 ms | 7.2 and 8.8 ms | 8.0 and 9.6 ms |
| 100 000 | 221 ms | 230 ms | 161 ms | 7.4 ms |
| 400 000 | 809 ms | 813 ms | 569 ms | 19 ms |
| 1 600 000 | 2482 ms | 2483 ms | 1839 ms | 55 ms |
| 100 000, a fragment each | 1251 ms | 1252 ms | 1003 ms | 21 ms |
| 400 000, a fragment each | 4963 ms | 4965 ms | 4268 ms | 85 ms |

Each step alone, 400 000 pictures in one fragment, 9.2 MB:

| Step | before | after | longest stretch after |
|---|---|---|---|
| samples and ranges read | 154 ms, 82.5 MB of heap kept | 141 ms, 0 MB | 0.7 ms |
| proof | 121 ms, 44.1 MB of heap | 229 ms, 0 MB | 3.3 ms |
| ranges without a proof | 64 ms | 101 ms | 0.7 ms |
| piece rewritten | not possible: each sample's bytes were an argument of one call | 182 ms | 1.2 ms |
| leading pictures | 93 ms | 27 ms | 0.3 ms |
| publication | 275 ms | 9.8 ms | 9.8 ms |

An ordinary piece, 144 pictures of 20 000 bytes, median of 400 after 200, two runs each: read, proved and published in 4.86 and
4.94 ms before, 4.69 and 4.86 ms after; its ranges alone 0.033 ms before, 0.040 and 0.052 ms after; rewritten 0.34 and 0.31 ms
before, 0.16 and 0.19 ms after.

The answers of both versions were compared over 3000 rounds of generated pieces (reordered pictures, sound, edits, several
fragments, damaged bytes, cut files): 42 000 answers, 13 913 of them refusals, none different.

In a piece without a proof, a soundtrack whose later fragment states an earlier decode time is written in the order of the file,
where its samples were sorted by decode time before; FFmpeg's muxer refuses a packet whose decode time is not later than the one
before it in its stream (`libavformat/mux.c`, tag n8.0, "non monotonically increasing dts"; its mp4 muxer does not set
`AVFMT_TS_NONSTRICT`), so a file it writes holds each stream in that order either way.

## Decision

A walk over the bytes in place of the lists, in steps between which the thread may be handed back; one order for everything a run
is told; one reading of a proved piece.

| Alternative | Why not |
|---|---|
| Turns inside the reading, lists kept | The heap still follows the number of pictures: 82.5 MB and 44.1 MB at 400 000. |
| A walk over the bytes in one stretch | The heap is free, the thread is not. |
| The proof as the piece's bytes are written | FFmpeg writes the file itself. Its bytes would have to be polled while they are written, and only the name on the fourth channel says that they are final. |
| A worker thread | The lists would stand in the worker's heap, the evidence would have to be handed over, and the order below is needed all the same. It can be added later under the same functions. |

## 1. Steps and turns

`utils/take-turns.js` gains two functions; `takeTurns` stays.

- `inTurns(steps, turn = takeTurns())`: runs a generator. If it ends before its first `yield` its value is returned in the same
  turn, otherwise a promise, with `await turn()` at every `yield`.
- `atOnce(steps)`: runs it to its end, for callers that need the answer in their own turn.

`STEP = 4096` samples or boxes between two stops is a chosen number: 16 bytes at most for a sample in a `trun` make it 64 KiB of
the sample table, the batch in which the encoder's input is written (`INPUT_WRITE_BATCH_BYTES`). A piece with fewer in each walk never
stops, so whether a piece is answered at once follows from its size alone and not from the clock.

`biome.json` allows `segment-formats/` to import `utils/take-turns.js`, which imports nothing.

## 2. The samples as a walk (`services/encode/segment-formats/`)

- `mp4-boxes.js`: `boxesOf(buffer, …)` is a generator of `[type, body, end, start, parents]` with its own stack; one generator inside another for
  each level of boxes took 2.3 times as long on a piece with a fragment for each picture (6323 and 2758 ms, one run each). `walkBoxes` loops over
  it. `trackTimescaleSteps`, `trackEditSteps`, `presentationRangeSteps` and `rangesOfTracks` are generators; `readTrackTimescales` and
  `readTrackEdits` are `atOnce` of theirs. `readPresentationRanges` and `presentationRangesOf` go.
- `SampleTimes.js`: the times of a track's samples in typed arrays, 16 bytes a sample outside the heap: start as an offset from the first,
  duration, frame. `inPresentationOrder()` is a stable merge sort in steps, because `Array.prototype.sort` cannot be stopped. A start
  or a duration outside the exact range is refused with a `RangeError`.
- `closed-samples.js`: `readDeclared` does every check that `packetsOf` did (descriptions, edits, decode clocks that do not overlap,
  runs, counts, disjoint payloads) and keeps only counts; `samplesOf(track)` walks the samples again whenever asked.
  `pictureSampleSteps(raw, { expectedCount, withRanges })` answers `{ samples, timescale, positionErrorTicks, ranges }`, where `samples`
  has a `length` and an iterator; the iterator gives each sample as `{ start, duration, sync, bytes }`, made for that walk, and
  `null` where the thread may be handed back. `new SampleTimes()` takes `add(start, duration, frame)` with a `bigint` start and
  answers `startOf(number)`; `inPresentationOrder()` answers the numbers of the samples.
- `presentation-segment.js`: `presentationSegmentSteps` and `leadingPictureSteps`, with the arguments of the functions they replace.
  `presentationRangeSteps(raw)` of `mp4-boxes.js` answers what `readPresentationRanges(raw)` did; `mediaRangeSteps` takes the
  arguments of `readMediaRanges`. The output is allocated once at its exact length: the
  samples are walked once for the sizes and once for the bytes.
- `fmp4.js` offers `mediaRangeSteps`, `pictureSampleSteps` and `holdsCopyBoundaryProof` in place of `readMediaRanges` and `readCopySamples`. Every
  place that asks whether a format has the old name asks for the new one: `EncodeRuns` (where the evidence is attached, and in
  `#wholeClosedPiece`) and `SegmentStore`.

## 3. The proof

`copyBoundaryProofSteps(bytes, expected, actual)` walks the samples once. The digest grows with the walk
(`CopiedPictureEvidence.comparison()`, which takes `add(bytes)` and answers `same()`), the extremes with it (`SampleExtrema` of `copy-boundary-record.js`). The first sample that
differs is remembered and named only if the digest agrees, so a refusal gives the reason it gave. `actual` is what
`pictureSampleSteps` answered, its `ranges` those the piece is judged by.

## 4. One reading

`holdsCopyBoundaryProof(proof, bytes, ranges, binding)` checks the binding, the digest of the bytes and the record against the ranges,
and reads no sample. `SegmentStore.publish` uses it, writes, renames, and keeps the ranges under the checksum of what it wrote.
`validateCopyBoundaryProof`, which reads the samples, stays for a piece found on the disk.

## 5. The order (`services/encode/EncodeRun.js`)

A queue `#arrived` holds what the run was told and has not answered, each as a generator; `#arrive(answer)` adds one and answers it
at once if nothing is being answered. A generator yields a promise only where `onClosed` or `onTail` gave one.

| Meanwhile | What it does | What keeps it in order |
|---|---|---|
| the next names | `#closedPiece` waits in the queue | dated when they come, so speed and the log line do not change |
| our stop | the signal goes at once, the state is `stopping` at once | its place among the names is queued (`#stopOrdered`); the piece pending then is chosen when it is reached, and the names after it are the flush |
| the end of the process | `#exited` or `#unstarted` waits in the queue | the evidence and the unpublished files are given up only there; `livedMs` and `dyingMs` use the moment the process ended |
| a pause | refused once the process has ended | the run still counts as alive until its last piece is answered |
| a seek, or a new plan | may stop the run, as above | the run holds its stretch until its end, so no second run is given that number |
| the evidence of another piece | is added under its own number | the piece's own is dropped after its publication or at the run's end |
| release of memory, retention | the output has a run that writes | the same as for any running encoder |
| another run publishing a neighbour | is done | the neighbours are judged after the last stop, in one turn with the publication |
| the viewer's end | stops the run | as a stop; what was closed before it is published |

A piece found not whole after a stop is not a failure of the run. If an answer throws, the error goes on as before and the
rest of the queue is answered in the next microtask.

## 6. `EncodeRuns` and the store

`#wholeClosedPiece` and `#keepLeadingPictures` are generators; `onClosed` and `onTail` run them by `inTurns`. The ranges of the pieces beside
are read by `SegmentStore.mediaRangeSteps` before the last stop and asked for again in the verdict, when they are known.
`server/wire-outputs.js` passes `mediaRangeSteps` on.

Log: the line of a published piece ends with `read in N parts` where the thread was handed back.

## Tests

No test starts a torrent. The checks are unit and integration level with `node:test`, on pieces made in memory; where a run is
needed its encoder is a program that only waits, or a fake process. Each file runs as

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

The new ones are in `test/no-torrent/closed-piece-in-turns.test.js`; they use the product's `fmp4Format` as it is. The second
column is what the run of the tests showed before this change.

| What it must show | Before this change |
|---|---|
| T1. A proved piece of 100 000 pictures through `EncodeRuns.onClosed`, with a run that stays alive: links of a `setImmediate` chain run before the publication; the name, the record and the ranges are those of the piece | no link runs before it |
| T2. The same with a fragment for each of 20 000 pictures | the same |
| T3. The object `fmp4Format` of the product, without any test helper: a run of a copied picture has evidence for each of its pieces | green there; it holds the condition in `EncodeRuns` while the reader's name changes |
| T4. A walk of 400 000 samples keeps no list: `pictureSampleSteps` answers `samples` that is not an array and gives equal samples on two walks, none of them the same object | there is no `pictureSampleSteps` |
| T5. A piece of 400 000 pictures with sound is rewritten, and its ranges are those of its samples | it throws `RangeError` |
| T6. A piece of 96 pictures is published before the call that names it returns | green there; it guards the ordinary piece |
| T7. Three names during a reading: each is answered after the one before, against the name after it, and dated when it came | every name is answered at once |
| T8. A stop during a reading: the signal at once, the names before it published, the flushed file not, the end `stopped`, dated when the process ended | the names, the flush and the exit are answered during the reading |
| T9. The end of the process during a reading: alive until every piece is answered, `pause()` refused, then `complete`, with the age of the process itself | the run ends first |
| T10. A refusal after a stop ends the run as `stopped`, one before it as `publication-failed`, and nothing that waited is published | the answer is not waited for |
| T11. A neighbour published during a reading is the one the piece is judged against | the piece is published before the neighbour is |
| T12. `SegmentStore.publish` of a proved piece reads no sample | it reads them twice |
| T13. `SegmentStore.publish` with other bytes under the same record refuses, and the piece served before stays | green there |
| T14. A store started over a proved piece reads its samples, and refuses it when they do not agree with the record | green there |
| T15. `inTurns`: a value, not a promise, before the first stop; a promise after it; an error in either. `atOnce` | there is no such function |
| T16. The order of `SampleTimes` equals that of a stable sort for 0, 1, 2, 4096, 4097 and 20 000 samples, with a stop at least after each 4096; times outside the exact range refused | there is no such class |
| T17. The reading of the samples, the walk over them, the ranges, the proof, the rewriting and the leading pictures each stop at least after each 4096 samples | there are no steps |
| T18. The end of the process waits for a file that is not published while it is read | the run ends first |
| T19. An error of the process during a reading ends the run after that piece | the run ends first |

Added after review, in `test/no-torrent/closed-piece-in-turns.test.js` and `closed-piece-samples.test.js`. The second column is
what their run showed before the code followed them.

| What it must show | Before |
|---|---|
| T20. Two runs of one output read the files they flush at the same time, in either order of ending: the first piece of the run that starts at either keyframe has the leading pictures of the run before | those of the file read first are not there |
| T21. An output forgotten while such a file is read: an output of the same address made after the reading has no pictures of it | it has them |
| T22. A piece of 4095 pictures shown in another order than decoded (I P B P B, and three B pictures after each P), with and without a proof, is published in the turn of its name | it is read in turns |
| T23. One of 4096 such pictures, with and without a proof, is read in turns | green there |
| T24. A piece of 400 pictures, a fragment each (2820 boxes), is published in the turn of its name, with and without a proof | with a proof it is read in turns |
| T25. No part of the reading and the rewriting of a proved piece grows with the number of its sample descriptions | the walk of the descriptions has no stop |
| T26. The samples are counted on from run to run: 32 runs of 4095 samples, listed for each sample, stated once for a run, or with only durations or only sizes listed, are read with stops | each run counted from nothing |
| T27. A piece of 3000 boxes at the top level is published in the turn of its name | the box count ran on from one walk into the next |
| T28. The order of 4095 samples is given without a stop, that of 4096 with one, also where most of them are in order already | 4095 samples out of order stop |
| T29. What is read of a file for a piece published meanwhile is not kept | it is kept |

Tests that call the readers by their old names get them from `test/no-torrent/helpers/closed-piece.js`, which runs the product's
steps at once, and takes the old names while the product has only them. The expectations stay. In
`copy-piece-boundary-proof.test.js` the formats that count or replace a reading replace `mediaRangeSteps` and
`pictureSampleSteps`, and two fixtures that publish a record hand over the ranges read of the bytes with it. A fixture of a
format that judges nothing names the old reader and the new one.
