# Design: the encoder's input is read packet by packet

Issue torrent-tv/meta#588. It stands on main with #ttv-604, whose copied pictures are chosen in decode order, and on
the change "an MP4's samples are read by runs" (`stated-samples`) over it.

## Measurements

Node 24.23.0, Apple M5 Pro, 2026-12-29, one run each, pure modules over buffers. "Today" is the change
before this one, measured before #ttv-604 came under it, which changed nothing measured here; "prototype" is this design written
in a copy outside the repository. Memory is live after a collection, divided by the packets of the
interval (first number of the heap; buffers were counted beside it, the input's own bytes taken out). "Hold" is the longest
time other work of the thread waited. The other work of the machine makes times vary; the same run gave 144 and 349 ms.

| 4 s of sound, 192 000 packets of an MP4 run, 1 byte each | today | prototype |
|---|---|---|
| admission | 309 ms, hold 309 ms | 141 ms, hold 2 ms |
| held once admitted | 241 B a packet | 1 B, the same 0.2 MB at any count |
| held once released, for the next input | 399 B a packet | 2 B |
| resident memory at the peak | 371 MB | 89 MB |

| 4 s, 192 000 packets | today | prototype |
|---|---|---|
| 32-bit float PCM, two channels, converted: reserved | 2.9 MiB | 1.5 MiB, the source bytes |
| the same: admission, writing | 418 ms, 627 ms | 156 ms, 358 ms |
| the same: held once admitted | 503 B a packet | 1 B |
| single records (Matroska, TS, ASF, AVI): planning | 186 ms, 379 B a packet | 46 ms, below 1 B |
| the same with a hash for each packet: planning, admission | 279 ms, 262 ms (hold 262 ms) | 136 ms, 445 ms (hold 22 ms) |

| the place of a packet among the ranges | today | prototype |
|---|---|---|
| 4 s of a TS picture at 8 Mbit/s, 134 packets in 33 101 ranges: planning | 18 ms, 9.3 MiB of heap | 5 ms, 2.4 MiB |
| the same: admission, one hold | 1585 ms, 13.0 MiB of heap | 13 ms, 6.1 MiB |
| 50 000 packets, each apart from the next: admission | 1.3 to 6.6 s | 0.07 s |

In the prototype the heap held for an admitted input is the same 0.2 to 0.5 MB at 192 000, 3.5 million and 4.5 million
packets that adjoin, and the longest hold of the admission 2 to 11 ms (49 ms in one run on a loaded machine).

Equal to today, by the written bytes, the fingerprint, the time origin and the ends of the tracks: seven consecutive inputs of
each of eighteen films made by FFmpeg, whole and single tracks, transcoded and copied (MP4 with B pictures and AAC, fragmented
MP4, MOV with converted and plain PCM, Matroska with AAC, Opus and MP3, TS and PS with split packets, ASF, AVI), two sources
with time shifts, records with hashes and with a wrong one: 63 comparisons. And 4500 generated tables and record lists
(composition offsets, chunks out of order and named twice, samples of no duration) cut at random, 15 197 pairs of inputs that
overlap and 178 that do not. On main with #ttv-604 the 63 comparisons and 1500 of the generated tables were run again, equal,
and with them 1500 generated films whose picture is copied between sync records, 12 120 consecutive inputs with 14 421 pictures
at the time of a sync record: equal, and every picture in one input and in one only.

The comparison of task 6 on the code as committed: 63 film inputs, 9000 generated tables and 1500 generated films, all
equal.

## Where the packets are held today

| what | where | per packet |
|---|---|---|
| objects of single records | `PacketRecords.excerpt`, at planning | 379 B |
| the list `packets`, built when read | `PacketIndex.inputFor` | |
| the same shifted in time, with a converted buffer for PCM | `AdmittedInput.js`, `tracks.push` | 241 B, 503 B for PCM, with the list above |
| the text that names them, hashed whole | `AdmittedInput.js`, `hash.update(JSON.stringify(…))` | at the peak only |
| one string per packet written, of the input before and this one | `seen` and `currentSeen`, `MatroskaInput.js` | 160 B more after a release |

None of it is in the reservation.

## The rule

A table of packets has one owner, the index, and its memory is admitted before it is filled. Everything after it names packets
by their places in the table. So there is no
bound to choose.

## 1. The packets of an interval are a view

New `services/media/container/PacketExcerpt.js`: a table, the first place and the last. It gives `length`, `at(i)`, the
iterator, each packet made when asked for, and `runs()`. `inputFor` answers with it as `packets` for every container, and
`excerpt(first, last)` of the three tables makes it. `packetBytes`, `eachPacket` and `packetRuns` of the answer go: the
view gives the same, and the first is read by nothing after section 4.

**The table may be let go of first.** An admission may wait for memory while its source is forgotten. The view therefore keeps
`snapshot()` of the table: a second object over the same blocks with the length of that moment. No byte is copied. A table let
go of replaces its lists of blocks in place of emptying them (`SampleRuns.length = 0` changes to that), a cut back
removes only records whose reading was not finished and states them again, and a record is not written again, with two
exceptions: the duration of a record that a later one settles (Matroska, AVI), and the decoder dependencies of MP3, set for the
packets of an interval before it is answered. A duration settled between planning and writing is then the later, exact one; the same
interval planned a moment later has it today.

**Ranges.** `rangesOf` joins a range to the last one where it goes on from there (`joinRange`), so packets that adjoin leave
one range and no array each. `PacketRecords` reads the addresses for it, and the dependencies for `decodeStart`, straight from
the block, without making a packet; `PacketRecordsChain` asks its parts. An input of one track, or without codec ranges,
uses that list as it is in place of a copy.

Who reads the packets, all changed here: `AdmittedInput` and `MatroskaInput` (sections 2 and 3);
`copy-boundary-proof.js` takes the count from `length` and goes over the packets of the
copied picture by `at(i)` or the iterator, the view having no list methods; `SubtitleOrchestrator.js` goes over `input.packets`; `PreparationReads.js` keeps `runs: () => input.packets.runs()`;
`admitted-command.js` reads the first by `packets.at(0)`, in both places, and so does the `packet input` part of the ready line
(`describePacketInput`, `EncodeInputs.js`), which makes two packets for it and no list; `SegmentInputs.forInterval` may spread the
answer again, since `packets` is no longer built when read. `NativeSourceMap.js`, `direct-segment-input.js`,
`SegmentSourceRanges.js` and `FfprobeContainer.js` read the kind and the ranges only.

## 2. The admission goes through the packets once

For each packet, in one pass: the earliest time, the text for the fingerprint, the check of the hash stated for it or, without
one, that its ranges are held, and for converted PCM that it ends with a whole sample. The text is hashed in parts of 64 KiB
(`INPUT_WRITE_BATCH_BYTES`), which gives the hash of the whole, and between two parts `takeTurns` (`utils/take-turns.js`)
gives the thread back where that is due. `biome.json` lists that import for the encoding component.

The fingerprint is compared within one process only (`InputFailures`, the name of a fallback file), so it could change; it
does not.

`shiftedBy` is the view on the clock of the encoder's input: a packet is shifted when it is asked for.

The ranges of an input ascend and do not overlap (`SegmentInputs.forInterval` joins them), so the one that holds a packet is
found by halving the list: `rangeAt` in `utils/byte-ranges.js`, from the body of `runEndFrom`,
which uses it too. A list walked from its start costs the square of the number of ranges.

## 3. A repeated packet is known by its place

`seen` does one thing for valid files: an input begins with packets the one before
ended with (the decode start of the picture, the sound before a cut, a packet across the cut), and only the input just before
is compared. Within one input it finds nothing: two packets of a table with one time and the same
ranges are samples of no duration that name the same bytes, and no such pair came up in the comparison above.

Both inputs are stretches of one table in one order, whichever rule chose them. A picture that is transcoded and sound are
chosen by presentation time and then taken from the first to the last of those chosen, in the table's order. A copied picture is
the records from one sync record up to the next (#ttv-604), so two copies that follow one another share none and none is passed
over; the pictures of equal times at such a cut differ in their ranges. `RepeatedPackets` keeps the view of the earlier one and a place in it.
The first packet of the later input is looked for from the end of the earlier; from there both go on in step, and a packet is
passed over when its time and ranges are those at the place. Where the first packet lies before the earlier stretch, the place
is found when its first packet comes. The memory is that of the view, a few numbers.

The question is asked when a packet's turn in the merge of the tracks comes, as today: a repeated packet still takes its place
in the order of the others. The writer holds the next packet of each track.

Less state would not do: the last packet written, or the highest address, does not tell a picture shown out of order,
nor chunks out of file order, from a new one.

`writeAdmittedInput` keeps `written`, the views of the input it released, in place of the map; the source bytes are not in
them.

## 4. PCM is converted as it is written

`stream` converts a packet when its turn comes, in parts of whole samples and at most 64 KiB (`INPUT_WRITE_BATCH_BYTES`):
`normalizedPcmParts(slices, format, partBytes)` in `pcm-normalization.js`, a generator in place of `normalizePcmSlices`. A part
is written before the next is made, and after each 64 KiB written the thread is offered back, by the turns of
`utils/take-turns.js`. The packet's size is known without converting
it, since a sample keeps its width, so the header before it is the same. `matroskaInput` takes the parts from `payloadParts`, a
function of the track, the packet and its slices that `AdmittedInput` gives; without one it writes the slices.

A packet may hold any number of samples. FFmpeg writes one sample of all channels as an MP4 sample, but the size is the file's
statement: `Mp4Container` names a track `pcm_f32be` by its `fl32` entry and takes the size from `stsz` as it stands, and the
packets `FfprobeContainer` reads from other sound files hold more: 512 frames in a CAF of 32-bit float made by FFmpeg. So a
packet that is not one sample of all channels is valid and is not refused; only one that ends inside a sample is.

| one `fl32` packet of 100 000 000 bytes, through the MP4 reader | converted whole | in parts |
|---|---|---|
| beside the source bytes, at the peak | 161.6 MB | 0.6 MB |
| longest hold of the thread | 976 ms | 3 ms |
| writing | 1040 ms | 1249 ms |

**What is reserved.** The bytes of the ranges, or the bytes of the packets where those are more
(`Math.max(bytes, given)` in `admitInput`): packets that share bytes are given to the encoder each in full, and an input is
admitted as one of a film that gives as much without sharing. `given` is the sum over the tracks of `packets.bytesOf(first, last)`,
new in `PacketExcerpt`, which asks its table: `SampleRuns` by runs, `PacketRecords` from the addresses in its blocks,
`PacketRecordsChain` from its parts. No packet is made for it. The admission alone asks, once, before it reserves, for as many
packets at a time as a block of the record table holds (`BLOCK_BYTES / HEADER_BYTES`), with `takeTurns` between. A refusal
is that of any input: `needs-memory`, or `source-input-exceeds-memory-capacity` with the bytes and the capacity. So nothing is
chosen, and no film is refused for sharing bytes. In 73 MP4 and MOV files at hand no interval of 196 gives more than its ranges
hold; of generated films that name chunks again, 10 151 of 23 190 do, up to twice (`stated-samples`, "Samples that share bytes").
Measured with 1000 pictures of 1 000 000 bytes at one place: 1 000 000 000 bytes asked for where 1 000 094 were.

`assertWholeSamples` keeps the refusal of a packet that ends inside a sample where it is: before the encoder starts.

The bytes of a converted input were not known before it was resolved, so `claimOf` (`EncodeInputs.js`) answered
`pcm-normalization` and the start forecast of such a film was `encoder-memory-charge-unavailable`. They are the source bytes
now, `{ kind: "whole", bytes: sourceBytes }`, as the admission reserves for packets that share no bytes.
`pcmNormalized` and the term go, here, in
`docs/playback-start-forecast.md` and in the open change `forecast-shared-resources`.

PCM packets that adjoin could be written as one block. It is left out: 4 s of 48 kHz sound take 0.16 s to admit and 0.36 s to
write without it, no list is left that it would shorten, and joined to the end of an input it repeats 2 frames at the seam.

## The thread

Admission and writing give it back.

## Tests

No test starts a torrent. All are in `test/no-torrent/`. Memory is asserted without a clock or a heap reading where a count
does it: a table whose `at` counts the packets alive or asked for, `countedMemory` for what the index memory is asked.

| requirement of `encoder-input` | how a test reaches it | file |
|---|---|---|
| memory, one packet at a time | `inputFor` over the three tables with 192 000 packets: `packets` has the count, `at(i)` and the iterator give the packets of the table, and the index memory is asked for nothing; `at` outside the interval gives `undefined` | `packet-excerpt` (new) |
| the same in the admission and the writer | `admitInput` over a view that counts: `packets` is iterated once in the admission and once in `stream`, and the writer has asked for at most one packet a track beyond the one written | `admitted-input` |
| the same, by heap | `node --expose-gc` in a child process: the heap held after the admission and after the release, at 12 000 and at 192 000 packets that adjoin, by `assertProportional`'s bound the other way: today it grows 16 times, in the prototype not at all | `admitted-input-memory` (new) |
| the table is let go of | plan, then `dispose()` and, for the readings of Matroska, a further append; the packets equal those read before | `packet-excerpt` |
| the runs of the view | `runs()` of a part that begins and ends inside a run; fragments still read `runs()` of the whole table | `packet-excerpt`, `sample-runs` |
| ranges joined | packets that adjoin leave one range in each table, those apart keep theirs; the parts of a chain as one list | `packet-index-search`, `packet-index` |
| the reservation | PCM of 3 bytes reserves 3; `claimOf` after a converted PCM input is `whole` | `admitted-input`, `encode-inputs-admission-of` |
| packets that share bytes | four packets of 1000 bytes at one place: 4000 bytes asked for, where the ranges alone asked for 1000; with room for 3999 the answer is `needs-memory` with 4000 and nothing is read; two that share nothing ask for their ranges; the codec's header is counted once | `admitted-input` |
| the bytes of a view | `packets.bytesOf` against a sum over the packets, with none made, for the three tables and for a part that begins and ends inside a run | `packet-excerpt` |
| a packet of many samples | one packet of 1 MiB and one more sample of 32-bit float, of 24-bit and of 8-bit samples, through `writeAdmittedInput`: no part longer than 64 KiB (it was one of the whole packet), other work runs between two, and the bytes are those of a sample-by-sample conversion, also where a range ends inside a sample; an `fl32` track read by `Mp4Container` whose samples hold two frames is admitted and written | `admitted-input`, `pcm-admitted-local` |
| a sample cut in two | 3 bytes of 16-bit PCM: refused by `admitInput`, the reservation given back | `admitted-input` |
| written once | two overlapping inputs through `writeAdmittedInput` equal one input of both intervals, for one track and for two merged; presentation times that go back; the same bytes at another time and the same time at other bytes are written; no overlap; a later input that begins before the earlier one; two copies that meet at a sync record beside pictures of its time | `admitted-input` |
| the thread | `setImmediate` runs between the parts of an admission of 192 000 packets | `admitted-input` |
| many ranges | `assertProportional` (`helpers/packet-growth.js`) over `n` and `16n` ranges | `admitted-input` |
| the evidence of a copied piece | `expectedCopyBoundary` over a view that counts: the evidence of a list, and no list made of the view | `copy-piece-boundary-proof` |
| bytes and name | a fingerprint written down from the commit before this change for an input whose text is longer than 64 KiB; a wrong hash in the last packet; the origin and the ends with a time shift | `admitted-input` |
| the ready line | the packets of a copied picture given as a view: `count`, `firstPts` and `lastPts` as today, and two packets asked for | `encode-inputs` |
| the place among ranges | `rangeAt` against a look at each range | `byte-ranges` |

Existing tests that change. The prototype was run against 118 related files; 85 pass as they are. The files of #ttv-604 were run on main with it. With `packets` given as a list
in a copy of the prototype, only those of the second table fail, so the first need the form alone: `[...input.packets]` before
a list method, `.at(i)` for `[i]`.

- By form only: `asf-packet-index`, `avi-reordered-local`, `avi-vbr-local`, `bitstream-call-sites`,
  `cadenced-picture-order`, `ffprobe-container`, `h264-elementary-index`, `hevc-elementary-index`, `matroska-packet-index`,
  `matroska-subtitle-place` (117 tests by one helper), `matroska-track-readings`, `mov-negative-ctts-copy-run`, `mp3-admitted-local`,
  `mp4-composition-times`, `mp4-packet-index`, `mp4-stated-samples`, `mp4-text-samples`, `mpeg-elementary-index`,
  `mpeg-index-memory`, `new-container-local-files`, `original-input-avi`, `packet-index-search`, `packet-index` (its `assertCopy`
  compares `actual.packets` with a list and returns it),
  `pcm-admitted-local`, `track-start-record-matroska`, `track-start-record-mp4`.

| file | what changes |
|---|---|
| `admitted-input` | the two tests of PCM: 3 bytes reserved, not 6, and no `packetBytes` in the stand-in; "the packets of PCM are asked for once their ranges are held …" gives a view whose `at` and iterator count, since its `bytesOf` is asked before; two tests read `tracks[0].packets[0]` as `.at(0)`. Stand-ins that are plain lists stay |
| `encode-inputs-admission-of` ("the claim of a packets stretch whose last input converted a PCM track") | the claim of a converted PCM input is `{ kind: "whole", bytes: 2 }` |
| `forecast-resources` | passes; its made-up term `pcm-normalization` becomes one that exists, `input-path` |
| `mp4-generated-samples` (`assertForms`) | no `packetBytes`, `eachPacket`, `packetRuns`, nor one list built once; `packets.runs()` |
| `copy-piece-boundary-proof` (its `admit`) | the packets of a planned input are read by `.at(i)`, and altered as a list given back to the input |
| `segment-inputs` ("planning an interval builds none of its packets") | the stand-in's getter becomes a view whose iterator counts |
| `subtitle-packet-demand` | the stand-ins give `packets` an iterator in place of `eachPacket` |
| `support/subtitle-prerequisite.js` | `runs: () => input.packets.runs()`; 27 tests of `subtitle-readiness` fail until then; `progress-subtitle-prerequisite` uses it too |
| `sample-runs` ("the dependencies of samples are held by pages") | dependencies set after an excerpt was taken are seen in it |
| `track-start-record-mp4` ("admitted with the start as its shift") | the source's ranges go through `unionInclusive`, as `SegmentInputs` gives them |

## Files

Production, all in one commit with its tests:

- new `services/media/container/PacketExcerpt.js`;
- `services/media/container/PacketIndex.js`, `PacketRecords.js`, `PacketRecordsChain.js`, `SampleRuns.js`;
- `services/media/SegmentInputs.js`, `services/media/SubtitleOrchestrator.js`, `services/server/PreparationReads.js`;
- `services/encode/AdmittedInput.js`, `MatroskaInput.js`, `pcm-normalization.js`, `admitted-command.js`, `EncodeInputs.js`,
  `copy-boundary-proof.js`;
- `utils/byte-ranges.js`, `biome.json`.

Documents: `docs/container-architecture.md` ("Memory ownership", the paragraph on `inputFor`, steps 4 and 5 of "Download
demand and encoder input"), `docs/layout.md` (the new file), `docs/playback-start-forecast.md` (the term); in the open change
`openspec/changes/forecast-shared-resources`: `design.md` (the claim's type and the fact on `packets`), `tasks.md` (the row of
AC-4), `specs/playback-start-forecast/spec.md` ("A claim that cannot be stated is named"); a patch changeset; this change,
archived, with `openspec/specs/encoder-input/spec.md`.

`encoder-input` is a new capability. `encode-input-resolution` says which sources and tracks a run has, `packet-reading` and
`stated-samples` how a container is read; none says how the input is held between them and FFmpeg.
