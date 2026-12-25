# Test plan: Read untrusted text in linear time

## 1. Scope and risk

Files in scope and the test files under `test/no-torrent/` that cover them:

| File | Tests |
|---|---|
| `services/media/container/work-tags.js` (`isNumberingOnly`) | `container-work-tags.test.js` |
| `services/media/container/container-text.js` | `container-text.test.js` |
| `services/media/container/MatroskaContainer.js` (`readWorkTags`) | `container-work-tags.test.js` |
| `services/media/container/mpeg4-picture-timing.js` | `mpeg4-packed-stream.test.js` |
| `services/media/tracks/TextSubtitleTrack.js`, `plainTextOf` | `subtitle-cue-framing.test.js` |
| the same file, `cueTextOfVtt` | `subtitle-language.test.js` |
| `services/torrent/files.js` | `torrent-files.test.js` |
| `services/torrent/naming.js`, bracketed groups | `sidecar-naming.test.js` |
| `services/torrent/naming.js`, flags and title | `torrent-naming.test.js` |
| `services/torrent/episode-naming.js` | `episode-naming.test.js` |
| `utils/wait-trace.js` | `wait-trace.test.js` |
| `services/torrent/torrent-pool.js`, tracker diagnostics | `tracker-announce-log.test.js` |

`helpers/linear-text.js` holds the ratio rule of the design and the seeded
generator.

Out of scope: `parseStreamCodecs`, `parseFfmpegStreamCounts` and
`services/media/ffmpeg-banner.js`, which the design names as unreachable.

Risk: a replacement that answers differently changes which subtitle text is
shown, which files pair and which requests are traced (high: named cases and a
comparison with the old expression for every place). A replacement that stays
quadratic holds every viewer (high: a time test for every place). A tracker
passkey in the log (high: named and generated cases).

The torrent-pool test loads `torrent-pool.js` with its private names rewritten
in the test process and calls one method on a fake. No `TorrentPool` is
constructed; the run is under `refuse-torrent.cjs`.

## 2. Level and command

All tests are unit tests at the module's export. One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. Cases

A time test measures the processor time of its own thread
(`process.threadCpuUsage`) for the call at `n` and `16n`, each the least of
three runs, and requires a ratio below 64. A comparison test makes 20000 texts from a
seeded alphabet that holds every character and word of the old expression, and
requires the old expression's answer.

### AC5: `isNumberingOnly` and `stripTrailingNuls`

No marker: the behaviour is there.

| Test | Cases |
|---|---|
| each of the eight chapter labels | lower, upper and title case; with and without space, `#`, `№`; label alone, label with a word, two labels, label with a letter after it |
| a label that begins with another one | `chap`, `chapter`, `chapitre`; parts of a label |
| one number mark | `#`, `№`; two marks, mark after the number, mark alone |
| every kind of whitespace | every kind `\s` names; empty title, whitespace alone |
| recognised as the expression before the scan | comparison with the expression of `d0432ad0` |
| many spaces and a letter, linear | time, `n` = 100 |
| NULs at the end removed | inside, at the start, before a space, after a line break |
| empty and NUL-only | `""`, one and four NULs |
| removed as the expression before the scan | comparison with `/\0+$/` |
| long run of NULs inside, linear | time, `n` = 2000 |

### AC6: linear time (`todo: 'AC6'`)

| Test | Input | `n` |
|---|---|---|
| ASS cue of many opening braces | `{` | 2000 |
| WebVTT cue of many `<` | `<` | 2000 |
| name of many `[` | `[`, `bracketTokensOf` | 2000 |
| sidecar name of many `[` | `[`, `releaserFrom` | 2000 |
| long run of separators inside the hints | `_` | 1000 |
| token of many dashes | `-` then a digit | 1000 |
| token of many trailing flags | ` cc` | 500 |
| sidecar name of many leftover words | `.1` | 4000 |
| packet that repeats `DivX` | `DivX` | 500 |
| address of many `/transcode/` | `/transcode/` | 250 |
| address of many `?` and a line break | `?` then a line break | 1000 |

A packet of NUL bytes (`todo: 'AC6'`): a child process writes out a packet of
16 MiB of NULs ending in a packed mark, then prepares it. It must be taken as
packed, and the peak resident memory (`maxRSS`) must rise by less than 4 bytes
for each NUL, half of a list with an 8-byte entry for each. A heap limit is not
used: with `--max-old-space-size=32` the list was still built in some runs under
load.

### AC7: the same result

No marker: the old code is the reference.

| Place | Named cases | Comparison |
|---|---|---|
| override groups | empty, `{}`, nested, unclosed, over a line break | yes |
| inline markup | `<>`, nested, unclosed, over a line break | yes, with and without a timing line |
| bracketed groups | `[]`, `[[a]`, `[a[b]c]`, `[]a]`, unclosed, blank, line break, not a string | yes, in `files.js` and, through `releaserFrom`, in both the sidecar's and the picture's name |
| hint | inner hyphens and dashes, a part, a hint of separators only | yes |
| trailing flags | each flag, `pt-BR`, `--`, ` - `, tab, no-break space, every line break, a bracketed tail | yes |
| title words | their order | against the order written |
| media address | each ending, `?` after it, ending elsewhere, line breaks between and after | yes |
| DivX | packed and unpacked, `p` before `DivX`, `DivXp`, `DivX` twice in one run, NUL between `DivX` and `p`, a mark after 1000 NULs, line break before and after `p`, user data before the picture, and a mark that ends at the end of the packet | yes |
| tracker address | query, two `?`, no query, `?` first, empty, not a string | yes, for a query without a line break |

### AC8: a chapter title does not hold the main thread

No marker. A Matroska file with a chapter title of spaces and `a`; a timer of
0 ms is set before `readWorkTags`. Its delay at 128 and at 2048 spaces, the
least of three, must differ less than 64 times. The timer is real: the AC is
about the event loop. The title read is `a`.

### AC9: the query is not logged (`todo: 'AC9'`)

A line break of each kind in the query; 20000 generated addresses, each logged
cut at its first `?`.

## 4. Failures before the code

Command: the one of part 2 over the changed files. Observed on the code of
`2a9c2e02` (12 `todo` tests, all failing):

| Test | Failure |
|---|---|
| ASS braces | 219 times as long |
| WebVTT `<` | 242 |
| `bracketTokensOf` | 220 |
| `releaserFrom` | 199 |
| hints | 249 |
| dashes | 237 |
| trailing flags | 195 |
| leftover words | 369 |
| `DivX` | 191 |
| `/transcode/` | 212 |
| tracker `?` | 221 |
| line break in the query | the whole address with the passkey is logged |

The packet of NUL bytes, observed on the code of `014275f1`: 330 to 341 MiB
added in 60 runs, idle and with as many busy processes as processors; 4 to 5 MiB
with a temporary search in the bytes themselves.

AC5 and AC8 run on a copy of the tree with the two expressions of `d0432ad0`:

| Test | Failure |
|---|---|
| `isNumberingOnly`, spaces | 2143 times as long |
| `stripTrailingNuls`, NULs | 202 |
| timer of `readWorkTags` | 0.95 ms at 128 spaces, 1375 ms at 2048 |

Exit: `npm test`.
