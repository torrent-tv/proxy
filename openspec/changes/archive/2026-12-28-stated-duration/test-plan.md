# Test plan: a film's length is countable, and its pieces have names

Issue torrent-tv/meta#588, rows 1 and 2: AC1 (each number answered at its
entry), AC2 (valid files give the same results), AC3 (the refusal's answer and
log line). AC4 is the audit; AC5 is the release, checked on Home Assistant.

## 1. Scope and risk

Files in scope and the test files under `test/no-torrent/` that cover them:

| File | Tests |
|---|---|
| `media/countable-times.js`, `media/ContainerOrchestrator.js` | `stated-duration-countable.test.js` |
| `media/container/Mp4Container.js`, `MatroskaContainer.js` | `stated-duration-unknown.test.js`; existing `container-media-info`, `track-start-record-*` |
| `encode/output/cut-grid.js`, `encode/OutputOpening.js`, `encode/segment-formats/` | `cut-grid-segment-names.test.js`; existing `quality-variants`, `cuts-follow-published-grid` |

Out of scope: the files of "Not changed" in `design.md`. The readers of AVI, ASF
and ffprobe are run only to show that their lengths pass the check.

Risk. High: a grid that differs for an ordinary film (a comparison with a copy of
the previous rule), a valid length refused or replaced (the bound itself, and
comparisons for MP4 and Matroska). Low: the texts of the log lines. Nothing
starts a torrent, an encoder or ffprobe: files are bytes built in the test, and
the packet probe is a fake that answers records.

## 2. Levels and command

Unit tests at the modules; integration tests for the playback plan (the route,
the planner and the containers) and for an opened output (`managerWithOwnStore`).
One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. Cases

Tests marked `todo` fail today; the others pin what already holds.

### `stated-duration-countable` (section 1 of `design.md`)

| Marked | Cases |
|---|---|
| AC1 | the next length after 2^53 microseconds the format can state is refused: MP4 (64 bits), Matroska, AVI (32-bit length times scale), ASF, ffprobe |
| AC1 | 2^64 - 2 ticks; the second question to the same container; a start before zero past the bound; an end past it with start and length within it; a length past it with an end within it |
| AC1 | a length taken from the sample tables, and from the fragments, past the bound |
| AC3 | the log line holds the stated length and start, the largest countable time and the file's bytes |
| AC3 | the playback plan answers 500, `media-read-failed`, `canRetry: false` |
| no | exactly 2^53 microseconds in each format, and through the plan; a start of minus 2^53 microseconds |

### `stated-duration-unknown` (section 2)

| Marked | Cases |
|---|---|
| AC1 | `mvhd` of all ones, 32 and 64 bits: no stated length, and with fragments the length of the fragments |
| AC1 | whole sample tables with `mvhd` 0 and all ones in both versions: the end of the longest track less the start; the picture longest; a longer track that is not enabled; sound alone |
| AC1 | an infinite Matroska length: none stated, and the length of the same film that states none |
| no | `mvhd` 0 with fragments; the largest 32-bit number below all ones; a stated length kept after the packets are read; a Matroska length of NaN and minus infinity |
| no | 500 generated MP4 and 300 generated Matroska films that state a length, against the previous rule (AC2) |

### `cut-grid-segment-names` (section 3)

| Marked | Cases |
|---|---|
| AC1 | pieces and step at 400 001 s, 7 days, the largest 32-bit number of milliseconds and 2^53 microseconds |
| AC1 | keyframes 3.96 s apart that would make 100 001 pieces; keyframes that need one step more than the length does |
| AC1 | 3000 generated films with 20 to 319 names, against the previous rule at the longer step |
| AC1 | `maxSegments` of each format; every piece of an opened film of 7 days has a name; its log line, once for two outputs |
| no | 400 000 s; keyframes 3.96 s apart that make exactly 100 000 pieces; the last name read by the format and by `viewer/request-demand.js`, and the next number refused; FFmpeg's templates; no log line for a film of 2 h |
| no | 2000 generated films of up to 390 000 s, against the previous rule (AC2) |

Added after the code: a grid with no number of names has no limit; a segment
length not above 0 is 4 s; the log line of a film cut at its keyframes, and none
for an output cut at the times it was handed. In `stated-duration-unknown`: a
text track, a track with no samples and samples that last no time give no length.

The film of 2^53 microseconds is cut in a child process with a heap of 64 MB: the
grid of today ends that process, and the test, in 0.6 s. No other test
builds a list longer than the 1 073 742 pieces of the 32-bit film.

Not covered: the time and memory of the playlist, `planEncoders` and the
forecast, which follow the number of pieces and are not changed; the price of a
longer piece ("What still grows" in `design.md`).

## 4. Failures before the code

Command: the one of part 2, on `5f226b13`, Node 24, 2026-12-25.

| Tests | Failure |
|---|---|
| lengths past the bound | `result` in place of `terminal` |
| length from the sample tables, `mvhd` 0 | `media-duration-unavailable` |
| the plan | 200 in place of 500 |
| the refusal's log line | no line |
| `mvhd` of all ones | 4 294 967.295 s, or 18 446 744 073 709 550 s with 64 bits |
| infinite Matroska length | `Infinity` |
| number of pieces | 100 001, 151 200 and 1 073 742; for 2^53 microseconds the process ends for want of memory |
| `maxSegments` | `undefined` |
| the log line of longer pieces | no line |

Exit: `npm test`.
