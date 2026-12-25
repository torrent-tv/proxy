# Test plan: linear packet reading

Issue torrent-tv/meta#582, this part: AC1 (work in proportion to the input) and
AC2 (same results). AC3 and AC4 belong to other changes of the issue; AC5 is the
release, checked on Home Assistant.

## Scope and risk

1. In scope: the files of `design.md`, "Files". Their tests are listed under
   "Cases".
2. Out of scope: the Matroska readers (another change of the issue); the places
   of "Not changed" in `design.md`, whose loops a format or a stated limit
   bounds.
3. Risk. High: what a reader holds after a packet or `moof` that threw, where a
   reading stops, the pending counts, the picture order, the line splitting.
   Low: the lookups by number and the two `reduce` calls. Nothing starts a
   torrent: every input is bytes or plain values.

## Levels and command

All tests are `node:test` unit tests in `test/no-torrent/`:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## The time test

`test/no-torrent/helpers/packet-growth.js`, `assertProportional(n, steps)`: one
measurement at `16 n`, the least of 3 at `n`, then more at `16 n` until the ratio of
the least times is below 64, at most 10 in all. A measurement repeats the work
until its time is several steps of the clock
(`test/no-torrent/helpers/thread-time.js`).

10 because code still being compiled is slow: in a Linux container (Node 24.22.3),
in 5 new processes, the time of one picture at `16 n` (section 9) fell from 622-695
ns to 53-65 over the first 7 to 9 measurements, and that of one stamp (section 10)
from 88-104 to 25-30 over the first 6. With the least of 3 at `16 n`, linear code
measured 66 and 70 times in 2 of 3 runs.

The time is the processor time of the test's own thread
(`process.threadCpuUsage()`), not the wall clock: in the review of the sister
change, on a machine with 60 busy processes, linear code measured wall-clock
ratios of 64 to 96 and none above 64 by thread time.

On `abd485d6` (Node 24.23.0, this Mac, 2026-12-25, the 12 changed files run
together) every time test fails, with ratios from 115 to 709, measured before the
helper took its time from `thread-time.js`.

On `7d9f991d` (the same machine and day) the five time tests of the two rows "8
covered interval with no record" and "8 asked tracks" fail with ratios from 124
to 238.

## Cases

Files are under `test/no-torrent/`, without `.test.js`. "AC1" tests are marked
`todo: 'AC1'` and fail today; the others pin results and pass today.

| Section of `design.md` | File | AC1: fails today on | AC2: pins |
|---|---|---|---|
| 1 media boxes | `mp4-fragments` | time: `n` boxes, `n` samples | accept or refuse as the old search, 4000 generated layouts |
| 2 tracks per fragment | `mp4-fragments` | time: `n` moof and tracks; `n` boxes while `n` first tracks are awaited | state after a throwing `moof` and the reading that goes on; where `firstTrackIds` stops; one number declared twice |
| 3 `trak` lookup | `mp4-packet-index` | time: fragmented movie of `n` tracks; `n` tracks without and `n` with declaration | one number twice; a track with no declaration, fragmented and not |
| 4 ffprobe lines | `probe-packets` (new) | time: one unfinished line in `n` chunks of 64 characters, ended by a process error, so the record parser does not run | records, order, failure and `kill` as the old splitter, 3000 generated outputs |
| 5 ASF rollback | `asf-packet-index` | time: one object of `n` fragments, then a packet that throws | objects, order and frames after a throwing packet; the reading that goes on |
| 6 program tables | `mpeg-ts-container` | time: `n` packets among `n` programs; `n` tables, one a packet | a program moved, a PID shared or left, also by both of its programs; the packet at which the tracks are complete |
| 7 pending counts | `packet-index` | time: `n` appends while memory is refused, AAC-like with stated dependencies and MP3 | dependency bound across a refused and resumed drain, a refusal not held, `dispose` |
| 8 `kindFor` | `packet-index` | `kindFor` is not a function (kinds and errors of `inputFor` over generated states, refusal and completion after an answer, a copy before coverage, a subtitle copy included, pending records); `ready` builds a list; time: three shapes | `ready` answers as the old rule over generated states |
| 8 readers | `mpeg-ts-container`, `mpeg-ps-container`, `avi-unindexed-scan` (new) | a list is built while reading; time: `n` AVI streams and chunks | the packet at which each reading stops, `trackIds` of a later ask included |
| 8 covered interval with no record | `packet-index`, `mpeg-ts-container`, `avi-unindexed-scan` | time: `n` pictures on both sides of the interval, asked after each, also after each longer last presentation; the same through the bytes of a transport stream (B pictures) and of an AVI (pictures not coded lengthen the last one) | `kindFor` and `ready` as `inputFor` over generated states: times anywhere, a record or a longer presentation entering the interval late, another interval or mode between questions, completion; `packet-index-search`: records in time order are not read before the interval |
| 8 asked tracks | `packet-index`, `mpeg-ts-container`, `mpeg-ps-container` | time: `n` packets of a program that declares one PID `n` times | `ready` with numbers repeated in the tracks and in `trackIds`; an interval that asks for no sound and no picture is ready before any packet, and a later one for the sound is read, in a transport and in a program stream; either one asked for no interval is read to its end |
| 9 picture order | `cadenced-picture-order` | time: the highest order, then `n` pictures | appends, coverage and errors as the old class, 20,000 generated sequences |
| 10 stamps | `elementary-addresses` (new) | time: `n` stamps and one ask | the answer and the stamps consumed as with `shift()`, 2000 generated sequences |
| 11 ffprobe streams | `ffprobe-container` | time: `n` streams; `n` packets among `n` streams; track numbers read once a packet and stream | a stream twice, a packet of no indexed stream |
| 12 spreads | `hevc-configuration`, `avi-unindexed-scan` | `RangeError` at a length past the argument limit | the largest, wherever it stands |

Not covered: a sound or picture PID declared twice in a transport stream. The
index refuses it when it is declared (`PacketIndex.declareTrack`), before any
question, so the PID of the time test carries private data.

Not covered: a picture queue long enough for the spread of section 9 to throw
(130,000 entries). The code of `2a9c2e02` takes 66 s for 64,000 pictures
(`design.md`, section 9), so such a test cannot fail in a bounded run; the time
test covers the place.

## Exit

`npm test` in CI. After the implementation the marks are removed and every test
above passes.
