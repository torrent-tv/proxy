# Design: Read untrusted text in linear time

"Old" is the code of `2a9c2e02`. Every replacement returns what the old
expression returns, except where a difference is named here.

| Place | Old expression | Replacement |
|---|---|---|
| `services/media/container/mpeg4-picture-timing.js`, `prepare` | `/DivX[^\0]*p(?=\0\|$)/` | Some NUL-delimited segment ends with `p` and holds `DivX` that ends before that `p`. Searched in the bytes themselves: find `DivX`, then the NUL after it or the end, look at the byte before that, go on after it. No copy of the packet and no list of its segments: a packet of NULs would make one entry per byte. |
| `services/media/tracks/TextSubtitleTrack.js`, `plainTextOf` | `/\{[^}]*\}/g` | Search the opening character, then the closing one after it; stop when no closing one is left. |
| the same file, `cueTextOfVtt` | `/<[^>]*>/g` | The same scan. |
| `services/torrent/files.js`, `bracketTokensOf`; `services/torrent/naming.js`, `bracketTokens` | `/\[([^\]]+)\]/g` | The same kind of scan, one implementation for both. On `[]` the search goes on after the `[`. A token may hold `[`. |
| `services/torrent/episode-naming.js`, `hint` | `/^[\s._\-–—]+\|[\s._\-–—]+$/g` | Move both ends inwards while the character is of the class. |
| `services/torrent/naming.js`, `splitTrailingFlags` | `/^(.*\S)[ -]+([A-Za-z]+)$/` in a loop | Scan back from the end: the trailing letters, then the run of spaces and dashes before them, at least one. The rest ends at the last character that is not whitespace and has at least one space or dash of the run after it, so a dash stays with the rest (`a--forced` gives `a-`, `forced`; `a - forced` gives `a -`, `forced`). A line terminator in the rest means no match. The end moves; the text is cut once. |
| `services/torrent/naming.js`, `splitTrailingFlags` and `readSidecarName` | `unshift` per word | `push`, then one `reverse`. |
| `utils/wait-trace.js`, `processForRequest` | three `/\/transcode\/.*…(?:\?\|$)/` | Find the first `/transcode/` of a line and look for the ending after it in that line: the old `.` stops at a line terminator. |
| `services/torrent/torrent-pool.js`, tracker diagnostics | `/\?.*$/` | Cut at the first `?`. Difference: a line break after the `?` no longer leaves the query, which may hold a passkey, in the log. |

A shared scan lives where the import rules of `biome.json` allow both users to
reach it.

Unreachable and left as they are: `parseStreamCodecs` and
`parseFfmpegStreamCounts`, which only tests call, and the parsers of
`services/media/ffmpeg-banner.js`, which the proxy gives only the output for
its own calibration clips.

## How time is tested

A test measures the processor time of its own thread
(`process.threadCpuUsage`), not the clock, so that other work on the machine
does not count, for the function at n and at 16n, each as the least of several
runs, and requires a ratio below 64: the geometric mean of 16, which linear
work gives, and 256, which quadratic work gives. A measurement
repeats the call until its time is several steps of the clock, which the test
measures (`test/no-torrent/helpers/thread-time.js`): on Linux the clock can
move in steps of a millisecond. Each input is the worst
one for the old expression.
