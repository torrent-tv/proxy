# Test plan: no line of a chosen subtitle is missed where pieces are long

Issue torrent-tv/meta#588: AC1 (missed today, not after the change), AC2 (what
stays the same).

## 1. Scope and risk

| File | Tests under `test/no-torrent/` |
|---|---|
| `viewer/SourcePreparation.js` | `subtitle-window-pieces.test.js`, `source-preparation.test.js` |
| `server/PreparationReads.js` | `subtitle-window-pieces.test.js`; existing `preparation-reads.test.js` |
| `encode/OutputTimes.js`, `viewer/positions.js` | `output-times-piece-end.test.js` |

Out of scope: the files of "Not changed" in `design.md`, and the byte and read
counts measured there.

Risk. High: a gap between two windows; a window read again, or longer, where
pieces are 4 s; a window that stands as read though its piece has outgrown it.
Low: the text of the log line. Nothing starts a torrent, an encoder or ffprobe.

## 2. Levels and command

Unit: `preparationInterval`, `pieceEndAt`, `pieceEndFor`. Integration: the real
`Viewers`, `recordViewerReport`, `movedForThePlan`, `SourcePreparation`,
`PreparationReads`, `OutputTimes` and `computeCutGrid`, with faked containers that
keep the window of each read. The clock is set by hand. One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. Cases

Tests marked `todo` fail today; the others pin what already holds (AC2).

### `subtitle-window-pieces`

Each walk plays 3600 s with a report every 1.5 s, the first at 0 to 1.4 s in steps
of 0.1 s. The packets and the lines are read in the same windows.

| Marked | Cases |
|---|---|
| AC1 | no second missed: pieces of 8 s and 44 s; keyframes 3.76, 3.9, 7.6, 10 and 12 s apart |
| AC1 | an output that appears lengthens the window, and the subtitle is not ready until it is read |
| AC1 | the packet and line reads of the shorter window are not accepted once the output is there |
| AC1 | a seek into a long piece; two viewers on two grids; a file that starts at 5 s; the last piece, with its lines to the end |
| AC1 | the log line, once a window, on the film's clock with a file that starts at 5 s |
| no | windows of 8 s for films of 10 800 s and 400 000 s cut at 4 s; keyframes 6 s apart |
| no | nothing read again for an output with pieces of 4 s, one whose piece has exactly a segment left, one with no table, one of another file |
| no | nothing read again in a pass between two reports, when the picture has played into the last segment of the piece |
| no | no log line before an output nor for pieces of 4 s |

Added with the mutation pass, after the code: a seek back inside a long piece;
the reads of a viewer who opened another file; no log line when the picture has
played on to where two segments reach as far; the ports `server.js` hands over.

### `source-preparation`, `preparationInterval`

| Marked | Cases |
|---|---|
| AC1 | from 0 s with the piece's end at 10 s: to 14 s |
| no | from 7 s and from 6 s, exactly a segment before the end: 8 s; an end of `null`: 8 s, from -6 s too |

Added with the mutation pass: the viewer, the file and the second the end of the
piece is asked for.

### `output-times-piece-end`

| Marked | Cases |
|---|---|
| AC1 | `pieceEndAt`: the start, inside, just before a cut, at a cut, the last piece, the film's end and past it; the published table where the live one differs; no table |
| AC1 | `pieceEndFor`: no output; one; two, the later end first and second; another file; another source; no table; one of two without a table; an output that is gone |

Added with the mutation pass: a film of one piece; a table of a start alone.

The ports `server.js` hands over are read from its source text, since the proxy
cannot be started here without a torrent client; the `subtitle window` lines on
Home Assistant show them at work (task 4).

The number of decimals in the log line is not stated in `design.md`, so the test
reads the numbers.

## 4. Failures before the code

Command: the one of part 2, on `7fa5a3bf`, 2026-12-28.

| Tests | Failure |
|---|---|
| no second missed, first report at 0 s | 150 s at 8 s pieces, 2944 at 44 s; 7, 93, 32, 720 and 1200 s at keyframes 3.76, 3.9, 7.6, 10 and 12 s apart |
| an output that appears | the subtitle still counts as read |
| reads of the shorter window | still accepted |
| seek, two viewers, start of 5 s, last piece, `preparationInterval` | a window of 8 s |
| the log line | no line |
| `pieceEndAt`, `pieceEndFor` | not a function |

Exit: `npm test`.
