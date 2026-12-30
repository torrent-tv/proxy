# Test plan: the encoder's input is read packet by packet

Issue torrent-tv/meta#588. AC1: tests that fail before
the change and pass after it. AC2: valid files give the same bytes, names and errors; tests that pass before and after.

## Scope and risk

1. In scope: the files of `design.md`, "Files".
2. Out of scope: PCM packets joined into one block (`design.md`, section 4). `NativeSourceMap.js`, `direct-segment-input.js`, `SegmentSourceRanges.js` and `FfprobeContainer.js` read
   the kind and the ranges only; their tests stay.
3. Risk. High: which packets the writer passes over, the bytes and the fingerprint, a view read after its table was let go of
   or went on. Low: the ready line, the claim. Nothing starts a torrent: tables, lists and files are built by the test.

## Levels and command

`node:test` in `test/no-torrent/`, unit tests but for the films made by FFmpeg, which are files changed by form:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

The heap is read in a process of its own (`support/held-input-heap.js`, `--expose-gc`, 60 s at most), as growth between
12 000 and 192 000 packets divided by the packets added; below 16 bytes, the two times of a packet. On `6a467223` (Node 24.23.0,
Apple M5 Pro, 2026-12-30) it is 364 to 626 bytes admitted and 514 to 669 released. One test measures time, by `assertProportional`:
ratio 204 on `6a467223`, required below 64. The rest count packets made, lists made, ranges or turns of the event loop.

`helpers/packet-tables.js` gives one soundtrack as each kind of table, and a stand-in of the view that counts what it is
asked for. A place outside the stand-in gives `undefined`, -1 too.

## Cases

| Requirement of `encoder-input` | File | Fails today (AC1) | Pins (AC2) |
|---|---|---|---|
| memory: planning | `packet-excerpt` (new) | 192 001 packets planned over each table with none made and no index memory asked for; a packet made for each one asked for, and at most one more by a reader that stops; no text in the interval, a view of none | |
| memory: the runs | `packet-excerpt`, `mp4-generated-samples`, `support/subtitle-prerequisite.js` | an interval that begins and ends inside a run, and one inside a run; single records, a run each | the runs of a whole table, which fragments read |
| memory: the table is let go of | `packet-excerpt`, `sample-runs` | dependencies set after an excerpt was taken are seen in it | the packets after `dispose`, after the table went on, after what follows them was cut off and stated again, after it was emptied and filled with others; the last reading of a chain goes on |
| memory: admission and writer | `admitted-input` | one pass in the admission, one in the writer, no list; at most one packet of each track ahead of those written | |
| memory: heap | `admitted-input-memory` (new) | planned, admitted, released, for each table and for converted PCM | the source buffer is collected once the next input is awaited |
| memory: ranges | `packet-index-search` | packets that adjoin leave one range in each table, across the parts of a chain, and with packets of several ranges; those apart keep theirs | |
| readers of the view | `encode-inputs`, `admitted-command-local`, `subtitle-packet-demand`, `segment-inputs` | the ready line asks for two packets; the command of a copy and of a WMA Pro sound reads the first; the evidence of a copied piece makes no list (`copy-piece-boundary-proof`); a cue read stops at the first packet not held | planning an interval asks for no packet |
| reservation | `admitted-input`, `encode-inputs-admission-of` | 3 bytes of PCM reserve 3; the claim after converted PCM; a sample cut in two; a sample in two ranges | |
| reservation: packets that share bytes | `admitted-input`, `packet-excerpt` | four packets at one place ask for four times their bytes, and are refused with one byte less of room before a read; `bytesOf` of a view over each table; other work between the parts of the sum over 192 000 records | packets that share nothing ask for their ranges |
| PCM of many samples in a packet | `admitted-input`, `pcm-admitted-local` | no part longer than 64 KiB for widths of 1, 3 and 4 bytes; other work between two parts | the bytes of a conversion sample by sample; a sample in two ranges |
| written once | `admitted-input` | | two inputs that overlap are one input of both intervals: one track, one packet in common, one inside the other, times that go back, two tracks, and each table through the index; no overlap; the same bytes at another time and the same time at other bytes; a later input that begins before; the input before the last is not looked at; copies that meet at a sync record; 400 generated films |
| the thread | `admitted-input`, `byte-ranges` | other work during 192 000 packets; time over `n` and `16n` ranges; `rangeAt` against a look at each range | a packet outside, across an end of or across two of the ranges held is refused |
| the thread while writing | `admitted-input` | to a stdin that answers in the same turn, by a synchronous callback and by `process.nextTick`, with a counted clock in place of `performance.now`: other work runs between any two writes of many small packets, of one PCM packet converted in many parts and of copied pictures with their evidence | |
| bytes and name | `admitted-input` | | fingerprint and written bytes of 3 and 2000 pictures with a sound, written down from `6a467223`; origin and ends with a time shift; a wrong hash in the last packet; no packets |

The generated films vary the count of each track, one track or two, whether decode times are stated, times that recur and go
back, bytes stated twice, and where each input begins against the one before. They are judged by a look at every packet of
the input before. The test counts inputs that begin inside, before and after it, and fails when one kind was met 50 times or fewer.
Two packets of one table with the same time and the same ranges are not generated: `design.md`, section 3, says why none is met.

Not covered: the longest time the thread is held, which is a clock; the 63 films compared (`tasks.md`, 6).

## Existing tests that change

As `design.md` lists them, by form or marked. Beside its list:

1. `mp4-fragments` and one comparison of `asf-packet-index`, `packet-index`, `mp4-stated-samples` and `new-container-local-files` each
   compare `packets` with `packets`. Two views are equal whatever they hold, so these compare lists now.
2. `mp3-admitted-local` looked for a packet by identity, which a view does not keep; it uses the place.
3. 27 tests of `subtitle-readiness` and 27 of `progress-subtitle-prerequisite` read the runs through the support file, and 3 of
   `subtitle-packet-demand` through its stand-ins; all are marked `AC1`.
4. `copy-piece-boundary-proof`, on main from 009b8258, indexed and altered the packets of a planned input; it reads them by
   `.at(i)` and alters a list of them.

## How the specification is read

1. `rangeAt(ranges, position)` answers with the place of the range in the list. Where none holds the position, the test takes
   any answer that does not name one that does.
2. `at(-1)` of a view is not specified beyond "outside the interval"; the test refuses only a packet from before the interval.
