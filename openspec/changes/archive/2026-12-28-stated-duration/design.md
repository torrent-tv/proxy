# Design: a film's length is countable, and its pieces have names

Issue torrent-tv/meta#588, rows 1 and 2. Code references are to commit
`43f04f07`; paths without a directory are under `services/`.

## Measurements

Node 24.23.0, this Mac, 2026-12-25, least time of seven runs. "Prototype" is
the change made in a copy of `43f04f07` outside the repository.

| film | pieces today | pieces, prototype | step |
|---|---|---|---|
| 86 400 s | 21 600 | 21 600 | 4 s |
| 400 000 s | 100 000 | 100 000 | 4 s |
| 604 800 s (7 days) | 151 200 | 75 600 | 8 s |
| 4 294 967.295 s (largest 32-bit number of milliseconds) | 1 073 742 | 97 613 | 44 s |
| 9 007 199 254 s (the bound of section 1) | 2 251 799 814 | 100 000 | 90 072 s |

| work, milliseconds | 10 800 s | 86 400 s | 400 000 s | the bound |
|---|---|---|---|---|
| grid | | 2.5 | 7.9 | 9.7 |
| playlist | | 4.4 | 17.4 | 20.8 |
| `Timeline.inSegments` | 0.2 | 0.7 | 1.3 | 1.2 |
| `planEncoders` | 0.5 | 3.5 | 9.4 | 13.1 |
| `OutputForecastGeometry.segmentsOf` | 0.1 | 0.4 | 1.2 | 0.8 |

At 100 000 pieces the grid and the playlist take 50 MB of resident memory, at
the bound as at 400 000 s. The grid and playlist rows are one run each.

## Where the length goes

Every container states it in `readMediaInfo()`: MP4 from `mvhd` or its
fragments (`media/container/Mp4Container.js:689`, `:635`), Matroska from `Info`
or the last frame (`MatroskaContainer.js:443`), AVI from its stream headers
(`AviContainer.js:381`), ASF from its file properties (`AsfContainer.js:187`),
MPEG-TS and MPEG-PS from their packets, ffprobe from `format.duration`
(`FfprobeContainer.js:117`). All of them pass the statement `media-info` of
`ContainerOrchestrator.#inspectRead` (`media/ContainerOrchestrator.js:356`),
and no reader outside the containers takes it from another place.

Work that follows the number of pieces: `computeCutGrid`
(`encode/output/cut-grid.js:57`), the playlist (`encode/output/playlists.js:146`),
`Timeline` (its copies and `inSegments`, `encode/output/Timeline.js:174`),
`CoverageMap`, `planEncoders` (`encode/EncodePlan.js:158`),
`viewer/OutputForecastGeometry.js:60`, `viewer/playback-readiness.js:1444-1519`,
`torrent/PlaybackResolution.js` (`#gridOf`) and the run's list of cut times.
All read the one grid.

Work that follows the seconds: the priority map (`viewer/PriorityMap.js:193`).
Its zones double, so a map has about `log2` of the length zones: 32 at the
bound. Its corrections add or take one second at a time, and that changes a
number only below 2^53.

So two owners are enough: one for the time value, one for the number of pieces.
No use gets a check of its own.

## 1. The time: countable in microseconds

No limit on a length follows from the bytes of a file: one sample may last any
time (one 8-byte entry of `stts`), and a still picture without sound for hours
is a valid film. What follows is the unit. The proxy states every cut to six
decimals (`cut-grid.js:64`) and FFmpeg takes a time in microseconds
(`AV_TIME_BASE`), and whole microseconds are exact in a double only up to 2^53:
9 007 199 254.74 s, about 285 years.

Rule, in a new pure module beside the orchestrator, called for the statement
`media-info` only: the size of the start, of the length, and of the start plus
the length are each at most 2^53 microseconds; an absent start or length counts
as 0. Otherwise it throws, and `#inspectRead` gives what it gives for any file
that cannot be read: `terminal`, reason `media-read-failed`, and the log line
`media request=… terminal=media-read-failed: <message>`. The playback plan
answers 500 with that code and `canRetry: false` (`media/playback-planner.js:641`).

The message holds the stated numbers and the real ones: the length and start
the file states, the largest countable time, the size of the file in bytes.
Times are written in seconds as plain decimals, with no exponent and no separators.

Not taken: a limit from the file size or the memory budget. Either would refuse
a valid film of a still picture, and the second would answer differently on
each machine.

Test: at the bound accepted and one step past it refused, for MP4 (64-bit),
Matroska, AVI (32-bit length times scale), ASF and an ffprobe answer; the log
line; the plan's answer.

## 2. A length stated as unknown

- MP4: `mvhd` with a duration of all ones (32 or 64 bits by its version) means
  that the duration cannot be determined (ISO/IEC 14496-12, 8.2.2). FFmpeg n8.1
  writes the same mark for a track without samples yet (`movenc.c:3895`, `:3998`)
  and reads it so (`mov.c:1940`). Today `mvhd` is read as a number, 4 294 967.295 s
  at 1000 ticks a second; `mp4-chapters.js:307` already reads it as unknown.
  `Mp4Container.readMediaInfo` leaves the length `null`, compared before
  conversion to a double.
- Matroska: a length that is not a finite number is left `null`, as a length
  that is absent is now (`MatroskaContainer.js:466`).

`readPlaybackDeclarations` (`media/read-playback-declarations.js`) already reads
the complete packet index for a file without a length, and asks again. For an
MP4 with fragments and for Matroska the index then gives the length. For an MP4
with whole sample tables nothing fills it: one with length 0 ends as
`media-duration-unavailable` today, and one of all ones would too once it is read
as unknown. `Mp4Container.readPacketIndex`
fills it there: with no stated length, the latest end of the enabled video and
audio tracks less the start, which is what `mvhd` states (the longest track,
8.2.2). A stated length is never replaced.

Prototype: a film of 25 s with tables and `mvhd` 0 or all ones is read as
24.98 s, beside 24.94 s when stated: its audio track ends 0.04 s after the
length its header states. A Matroska file of three clusters a second apart, its
length infinite, is read as 2 s, the time of its last block, the same as with none.

Test: each of these, and a fragmented MP4 whose `mvhd` is 0.

## 3. The grid: no more pieces than names

A segment name holds five digits: `segment-formats/fmp4.js:94`,
`segment-formats/mpegts.js:20`, `viewer/request-demand.js:44`. That is 100 000
names, so `computeCutGrid` makes at most that many pieces.

1. Each format states `maxSegments`, `10 ** SEGMENT_DIGITS`; the names, the
   patterns and FFmpeg's `%05d` in both formats are made from the same
   `SEGMENT_DIGITS`, in `segment-formats/`. `viewer/request-demand.js` may import
   nothing above itself (`biome.json`) and keeps its pattern; the test of the last
   name covers it.
2. `OutputOpening` (`:536`), the one caller, passes `segmentFormat.maxSegments`.
   `output/` imports nothing above itself (`biome.json`), so it is a parameter.
   Without `maxSegments` the grid has no limit.
3. The step is `segDur * k`, with `k = max(1, ceil(total / (segDur * maxSegments)))`.
   For a film of up to `segDur * maxSegments`, `k` is 1.
4. A keyframe cut may stand 0.05 s closer than a step (`cut-grid.js:96`). If the
   keyframe grid of that step still has more cuts, it is made once more with
   `k + 1`, which is always enough: the pieces then number less than
   `total / (segDur * (k + 1) - 0.05)`, below `maxSegments` for any `segDur`
   above 0.05 s.

The step is a whole number of the length asked for, so an encoder that is given
its group of pictures as `segDur` of frames has a keyframe at every cut. The
cuts themselves are given to it by time.

Pieces for one viewer stay one grid: `Timeline` is made once per file and kind
of grid, and every output reads it.

Compared on 4000 generated films of up to 390 000 s, keyframe and uniform
grids, with and without a start time: every boundary and source time is equal
to today's.

Log line, once when a film's grid is made with `k` above 1: the length the file
states, the pieces it would need at `segDur`, the pieces made and their length.
It goes to the logger `OutputOpening` has, numbers as plain decimals, seconds for
the lengths.

Not taken: refusing a film longer than 400 000 s. A long recording is a real
file, and longer pieces let it play to its end.

Test: the number of pieces and the step at 400 000 s, just past it, 7 days, the
largest 32-bit number of milliseconds and the bound of section 1; keyframes
3.96 s apart on both sides of 100 000 pieces; the last segment name accepted by
the pattern; equal grids below the limit.

## What still grows

- Everything in "Where the length goes" grows with the pieces up to 100 000, the
  cost a film of 400 000 s has today.
- The asked length, 4 s (`segmentDurationSec`), is still used where a piece of such
  a film is longer. Read in the code at `0c9494af`; the first is corrected by
  the change `subtitle-window-pieces`, which measured the first two.
  - `viewer/SourcePreparation.js:24`: the window of a chosen embedded subtitle.
    Lines between two windows are missed with pieces above 7.5 s.
  - `encode/EncodeOrchestrator.js:944`, `:962`, `:1091`, and through it
    `EncodePlan.js:205` and `:1098`: the rate, the deadlines and the film left.
    Left as it is: why is in "Not changed" of that change.
  - `encode/quality/effective-speed.js:37`, given 4 s by `OutputOpening.js:597` and
    `server/wire-outputs.js:455`: the least film a run is priced over, so a run of
    one long piece is priced slower than it is.
  - `encode/quality/ColdStarts.js:72` (`wire-outputs.js:1316`): the time to the first
    piece of another output, too short for a long piece.
  - `torrent/supply-margin.js:211` (`wire-outputs.js:429`, `:1106`): the smallest
    buffer and the first band of the priority map hold 4 s for the piece being
    played. `torrent/worker/piece-reader.js:299` and `worker/worker.js:553` state the
    same figure in a log line and in the statistics.
  - `encode/quality/QualityController.js:360`, `:499`: the span a buffer's trend is
    read over.
  - `encode/Renditions.js:2311`: a soundtrack starts 4 s before its earliest viewer;
    the piece that holds that second begins no later.
  - `server/ViewerRequests.js:1089`: the segment length stated to the page.
  - `server/PreparationReads.js:67`, `:106` and `server.js:617`: what is read, and the
    scale of a pause, before an output exists and so before there are pieces.
  - The group of pictures and the keyframe rule of the encoders
    (`encode/args.js:288`, `SoftwareEncoder.js:116`, `V4l2m2mEncoder.js:49`): right,
    since a step is a whole number of 4 s.
  - Where an output has no table of cuts (`OutputTimes.js`, `run-command.js:101`,
    `output/playlists.js:266`, `source-command.js:235`, `QualityController.js:678`,
    `ViewerRequests.js:1582`), and the measurements on clips of the proxy's own
    (`calibration.js`, `start-stop-cost.js`, `hwaccel.js`, `wire-outputs.js:1285`): no
    long piece reaches them.
- An AVI has no way to state an unknown length. A finished-by-force recording
  that left a large number is read as that number, as today.

## Not changed

`PriorityMap.js`, `Timeline.js`, the playlist, the container readers of AVI,
ASF, MPEG-TS, MPEG-PS and ffprobe, and the length of a piece for any film up to
400 000 s.

## Files

New `media/countable-times.js`; `media/ContainerOrchestrator.js`,
`media/container/Mp4Container.js`, `media/container/MatroskaContainer.js`,
`encode/output/cut-grid.js`, `encode/OutputOpening.js`,
`encode/segment-formats/fmp4.js`, `mpegts.js` and their `index.js` type.
