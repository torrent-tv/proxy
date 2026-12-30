# Design: the evidence of a copied picture is taken as it is written

Issue torrent-tv/meta#588. Paths without a directory are under `services/encode/`.

## Who reads the evidence, and what it proves

`EncodeRuns` keeps the evidence of each admitted piece of a copied picture (`run.copyBoundaries`), from the moment its input is
given to the run until the piece is published or the run ends. `proveCopyBoundary` (`copy-boundary-proof.js`) reads it once, when
the encoder has closed the piece. It proves that the closed samples are the pictures of the input: as many, in the same
order, with the same bytes and sync marks, each at its time on the output's clock, and with a duration that the conversions of
that clock allow. Only then may the piece reach past its cuts. The record stored with the piece (`copyBoundaryProof`) holds the result and
none of the evidence.

So the bytes are compared for equality, and one digest over all of them answers that. Times and durations are compared within
a rounding, so their numbers are needed.

## Measurements

Node 24.23.0, Apple M5 Pro, 2026-12-30, one run each, pure modules over buffers; "today" is `5e01556f`, "prototype" this design in a
copy outside the repository. The writer's stand-in for FFmpeg takes each chunk in a later turn.

| copied picture | | today | prototype |
|---|---|---|---|
| 4 000 000 pictures of 1 byte | evidence before the writing | 3951 ms, one hold | below 1 ms |
| | the evidence itself | 775 MB of heap | 68 MB of buffers, reserved |
| | writing, longest hold | 4945 ms, 18 ms | 7124 ms, 15 ms |
| 1000 pictures of 1 000 000 bytes | evidence before the writing | | below 1 ms |
| | writing, longest hold | | 1526 ms, 9 ms |
| 20 000 pictures of 1 000 000 bytes | evidence before the writing | 8955 ms, one hold | |

Four seconds at 24 pictures a second are 96 records, 1632 bytes.

The answers were compared over 30 000 generated slices of 1 to 12 pictures, times out of order, output clocks of 1000, 90 000 and
1 000 000 ticks, durations off by up to 30 microseconds: right copies, and copies with a changed byte, a changed sync mark, a
moved time, a longer duration, a picture left out, given twice or out of order, and bytes moved from one picture to the next.
18 281 slices need no proof in both versions. Of the others 3491 are proved in both with equal results, and 8228 refused in both with
the same reason. None differ. `copy-piece-boundary-proof`, whose films are cut and written by FFmpeg, passes on the prototype with
its calls changed as under "Tests": 197 of 198, the other being the one that compares the fields of today's object.

## 1. `CopiedPictureEvidence`

New `copied-picture-evidence.js`. `copiedPictureEvidence(admitted, { from, to, origin, index, address, run, hasNextCut })` takes the
place of `expectedCopyBoundary`, with the same arguments, called where that was (`noteCopyBoundary` in `EncodeRuns.js`). It answers
`null` where no picture is shown outside the cuts, and otherwise attaches a `CopiedPictureEvidence` to the input.

**Whether a proof is needed** follows from two numbers of the slice: the earliest `pts` and the latest `pts + duration`. The
admission goes through every packet already and keeps both for each track (`shown: { from, to }`). `micros` never goes back as its argument grows, so the
earliest rounded time is the rounded earliest one, and the answer is that of a look at each picture.

**A record** is 17 bytes, `COPIED_PICTURE_RECORD_BYTES`: the stamp the packet is written with (`packetStamp`, a safe integer in a
double), the duration in seconds as the packet states it (a double; the rounded duration, its floor and its ceiling in microseconds
come from it when asked for), and one byte with the marks `before`, `after` and `sync`. All records are one buffer of `count * 17`
bytes, `allocUnsafeSlow`, so that it is a buffer of its own.

**The digest** is one SHA-256 over the pictures in order, each as the length of its bytes in four bytes and then the bytes. With the
length, bytes moved across the border of two pictures give another digest. The bytes are those the encoder is given, after
`packetPayload` has framed them, as today.

| member | what it does |
|---|---|
| `count`, `originMicros`, `fromMicros`, `toMicros`, `index`, `address`, `run` | as the fields of today's object |
| `parts(packet, slices, origin)` | a generator: writes the record, then gives the slices in parts of at most 64 KiB, each hashed before it is given |
| `whole` | whether every picture of the input was written |
| `holds(samples)` | whether the closed samples give the same digest |
| `at(index)` | one record as `{ stamp, duration, durationFloor, durationCeil, before, after, sync }` |
| `discard()` | gives the reservation of the records back |

## 2. The writer fills it

`AdmittedInput` has `attachEvidence(evidence)`. Its `payloadParts` (`encoder-input`, "PCM is converted as it is written") answers
`evidence.parts(packet, slices, originSeconds)` for the copied picture. Each part is hashed, copied to the write batch and written;
the batch is 64 KiB (`INPUT_WRITE_BATCH_BYTES`), and after each batch written the thread is offered back, by the turns of
`utils/take-turns.js`. The bytes given to FFmpeg are the same. A
piece without evidence is written as today, with no digest.

The evidence is whole before it is asked for: FFmpeg closes a piece when it reads a packet past its end or the end of the input,
and either is written after the last picture. Where the run stops in the middle, or a picture's framing cannot be read,
`whole` is false and the piece is refused as `copy-boundary-source-identity-unavailable`.

**Why the numbers are kept and not read again from the table.** The view of the packets outlives the source bytes, but a duration
that Matroska does not state is worked out from the next picture in time, and is worked out again when a later reading brings a
picture nearer to it (`buildMatroskaIndex`, `setDuration(…, true)`). A leading picture after the closing sync record does
that. The encoder was given the earlier duration, so the proof needs the one written.

## 3. The proof

`proveCopyBoundary` keeps its order and its reasons but for one: the digest is compared once, before the walk over the samples, where each
sample's hash was compared inside it. A copy wrong in its bytes and in an earlier sample's sync mark is now refused for the bytes.
The walk reads `expected.at(i)` in place of `expected.samples[i]`. `expected.whole` takes the place of `expected.samples` being
absent.

## 4. The reservation

`admitInput` adds `packets.length * COPIED_PICTURE_RECORD_BYTES` for each track of `type` video whose input was planned as a copy.
`SegmentInputs.forInterval` states the `mode` it asked the index for with each track. The amount is asked for at once with the source
bytes, so an input has both or waits. A picture that turns out to need no proof gives it back with the source bytes.

The records outlive the source bytes. The release that `EncodeInputs.#hold` answers gains `keep(bytes)`: the hold stays with that
many bytes, `memoryChanged` is told, and it answers the release of the rest. `input.release()` calls it where evidence is attached
and not discarded; `discard()` calls what it answered. Discarded first, the records are given back with the input. Each is safe to
call twice. `EncodeRuns` discards where it drops evidence today: after the piece is published (`copyBoundaries.delete(index)`) and when the run has ended
(`copyBoundaries.clear()`).

## Other ways, compared

| way | why not |
|---|---|
| a digest over times and durations too, nothing kept | they are compared within a rounding of two clocks, which equality cannot say |
| the packets read again from their view when the piece is closed | a duration may have been worked out anew (section 2); a right copy would be refused |
| today's pass with the thread given back, before the writing | reads the bytes twice, holds back the first write for that time, and keeps an object a picture |
| one hash for each picture in the record | 32 bytes more each, and says nothing the running digest does not |
| the encoder's output hashed as it is written | FFmpeg writes the file; the proof reads what was closed |

## Tests

No test starts a torrent. All are in `test/no-torrent/`.

| requirement | how a test reaches it, and why the code of `5e01556f` fails it | file |
|---|---|---|
| nothing is read ahead | `readPacketSlices` counts: attaching evidence reads no packet; today it reads each | `copied-picture-evidence` (new) |
| the size | evidence of 100 and of 10 000 pictures: `bytes` is 17 for each, and no list is made of the view (`countedPackets`); today an array with an object for each | `copied-picture-evidence` |
| the thread | 2000 copied pictures of 64 KiB at one place, written by `writeAdmittedInput`: other work runs before the first write and between two; today all are hashed before the first | `admitted-input` |
| a long picture | one of 1 MiB: no part longer than 64 KiB, the written bytes those of an input without evidence; today one slice of 1 MiB | `admitted-input` |
| the reservation | an input of 3 copied pictures asks for its bytes and 51; the same transcoded, and a copied sound, for their bytes; today 51 less | `admitted-input` |
| its life | through `EncodeInputs`: `memoryOf` holds the records after the input's release and nothing after `discard()`; discarded first, nothing after the release; each called twice changes nothing more; a request that waits for memory is tried again on both; today nothing is held after the release | `encode-inputs` |
| where it is discarded | the runs of "evidence is retired" (`copyBoundaries.size`) with a reservation that counts: nothing is held after a published piece, a refused one, a run stopped before its input was written | `copy-piece-boundary-proof` |
| the mode | each track of a planned input states the mode it was asked in; today none does | `segment-inputs` |
| the answers | generated slices against a comparison picture by picture written in the test: right copies and the eight wrong ones of "Measurements"; when one kind was seen 50 times or fewer the test fails. Passes today through today's functions, and pins them | `copied-picture-evidence` |
| the border of two pictures | the bytes of two pictures divided at another place, their sum the same: `copy-boundary-sample-identity`. Pins | `copied-picture-evidence` |
| a duration settled later | a Matroska picture whose last duration is worked out from the closing sync, then again from a leading picture read later: proved with the duration written. Pins | `copied-picture-evidence` |
| not all written | an input given up after half its pictures: `copy-boundary-source-identity-unavailable`; today evidence is whole before a byte is written, and the count refuses the piece | `copied-picture-evidence` |
| whether a proof is needed | the earliest and the latest picture anywhere in the slice, one microsecond inside and outside each cut, the first piece and the last; `null` and no digest for an ordinary one. Pins | `copied-picture-evidence` |

Existing tests that change: `copy-piece-boundary-proof` calls `expectedCopyBoundary` in nine places. A helper of the test, `evidenceOf(admitted,
options)`, attaches the evidence and takes its parts for each packet, as the writer does; the cases stay as they are. "the evidence
of a copied piece is taken from a view of its packets …" compares `at(i)` of both. `admitted-input`: a reservation asserted for a copied
picture has the records in it.

## Files

- new `services/encode/copied-picture-evidence.js`;
- `services/encode/copy-boundary-proof.js` (`expectedCopyBoundary` goes), `AdmittedInput.js`, `EncodeInputs.js` (`#hold`), `EncodeRuns.js`;
- `services/media/SegmentInputs.js`.

`digest` of `segment-formats/copy-boundary-record.js` stays for the record and the closed bytes.

Documents: `docs/encode-architecture.md` (the paragraph "A copied packet-index video piece …": the evidence is taken by the writer,
as a digest and records), `docs/layout.md` (the new file), `docs/container-architecture.md` (step 4 of "Download demand and encoder
input": what the reservation holds); a patch changeset; this change, archived, with `openspec/specs/piece-completeness/spec.md` and
`openspec/specs/encoder-input/spec.md`.
