# Design: no line of a chosen subtitle is missed where pieces are long

Issue torrent-tv/meta#588. Code references are to commit `0c9494af`; paths
without a directory are under `services/`. "Read" marks what was read in the
code and not measured.

## Measurements

Node on this Mac, 2026-12-28. The real functions of `0c9494af`: `computeCutGrid`,
`segmentIndexForTime`, `movedForThePlan`, `preparationInterval`. The viewer plays
at 1x and reports every 1.5 s (`REPORT_INTERVAL_MS`, `public/domain/net-report.js:31`
of the server); the worst of 15 phases of the first report. "Prototype" is
section 1 made in a copy outside the repository.

Seconds of the first 3600 s of film that no window covers:

| pieces | today | prototype | windows | film asked for, today / prototype |
|---|---|---|---|---|
| 4 s (10 800 s and 400 000 s) | 0 | 0 | 901 | 7208 / 7208 s |
| 8 s (film of 7 days) | 150 | 0 | 451 | 3608 / 5187 s |
| 44 s (4 294 967.295 s) | 2916 | 0 | 82 | 656 / 3896 s |
| keyframes 3.9 s apart, pieces of 7.8 s | 93 | 0 | 462 | 3696 / 5174 s |
| keyframes 6 s apart | 0 | 0 | 601 | 4808 / 6010 s |
| keyframes 10 s apart | 720 | 0 | 361 | 2888 / 4874 s |

Keyframe distances from 0.10 to 12.00 s in steps of 0.01 s, film of 7200 s:
today lines are missed at 3.76 to 3.95 s and from 7.51 s on. Below 3.95 s a cut
takes every second keyframe, because it may stand at most 0.05 s closer than 4 s
(`encode/output/cut-grid.js`), so 3.76 s gives pieces of 7.52 s. The bound is 7.5 s
and not 8 s because the next window starts at a report: a piece above 7.5 s can
take six reports, 9 s, and the window is 8 s. The prototype misses none of the
1191 distances. A report that comes late lowers today's bound further.

Bytes and reads, `MatroskaContainer` and `PacketIndex.inputFor` on a film built
in memory: 400 s, 22.6 MB, clusters of 10 s, a line every 4 s, read from start to
384 s. "First" is the window at 0 s, which the start of playback waits for.

| pieces | rule | reads | bytes | lines read of 98 | first: reads, bytes |
|---|---|---|---|---|---|
| 4 s | both | 156 | 22 002 958 | 97 | 4, 564 200 |
| 8 s | today | 156 | 22 002 958 | 96 | 4, 564 200 |
| 8 s | prototype | 156 | 22 002 958 | 97 | 4, 564 200 |
| 10 s | today | 156 | 22 002 958 | 97 | 4, 564 200 |
| 10 s | prototype | 153 | 22 002 952 | 98 | 5, 1 128 347 |
| 40 s | today | 40 | 5 642 017 | 20 | 4, 564 200 |
| 40 s | prototype | 50 | 22 002 784 | 98 | 5, 2 820 884 |

Without Cues: at 8 s 183 reads today and 185 with the prototype, at 10 s 175 and
179, and the first window at 8 s 4 and 8 reads (564 200 and 1 128 353 bytes).
The last line of the film lies past the last window at 4 s and 8 s.

## Why lines are missed

The window has one length, 8 s (`viewer/SourcePreparation.js:24`), and is taken
again at a moment that depends on another: `movedForThePlan`
(`routes/api/transcode-sessions/net-report/post.js:195`) plans when the report
is in another piece. The comment at `SUBTITLE_SEGMENTS_AHEAD` rests on "planned at
least once a segment", which holds only for pieces of 4 s.

With pieces of 4 s a window reaches at least 4 s past the end of the viewer's
piece, from anywhere in it. That is the property to keep for every length.

## 1. The window reaches a segment past the viewer's piece

    to = max(from + 2 * segment, end of the viewer's piece + segment)

The second term is the larger one only when more than one segment of the piece is
left. In a piece of 4 s that is never so.

**The owner** of where a piece ends is the published table of the output's
`Timeline`, the table `segmentAt` of `movedForThePlan` reads through
`OutputTimes.segmentIndexForTime`. `OutputTimes` gets `pieceEndAt(output,
seconds)`: the published end of the piece that holds the second, `null` for an
output without a table. One table therefore says when the next window is taken and
how far this one reaches.

**Asking.** `viewer/positions.js` gets `pieceEndFor({ viewer, outputs, sourceKey,
fileIndex, seconds, pieceEndAt })`: the latest end over the outputs in
`viewer.outputs` that are of this file, `null` without one. The picture, its
quality steps and its soundtracks share one timeline (read: `Timelines.keyFor`,
`inheritedGrid`), so the latest differs from the others only while a viewer holds
outputs of two grids, and then it covers both. `server.js` hands it to
`SourcePreparation` as the port `pieceEndFor(viewer, fileIndex, seconds)`, with
`segmentSeconds`.

**No copy.** `SourcePreparation` asks at every pass, for the reported position. A
new private `#subtitlePlaceOf` replaces the calls of `#positionsFor` for an
embedded subtitle (in `demandFor`, `subtitleReadyFor` and `#request`). It answers
the identity of the place: the viewer, their second and, only when more than one
segment of the piece is left, the end of the piece. The work carries that end to
the read as `pieceEnd`; a work whose end is no longer the owner's answer is not
accepted, as a work of an old position is not.
`PreparationReads.inspect` adds the start of the file to it and passes it to
`preparationInterval` as a fourth parameter, `null` by default.

The end has to be part of the identity. A window is first read before an output
exists; when the output appears the viewer has not moved, so the work would stand
as already answered and its window would stay 8 s long.

Prototype with the real `Viewers`, `SourcePreparation`, `PreparationReads` and
`recordViewerReport`, containers faked, 600 s played:

| case | today | prototype |
|---|---|---|
| pieces of 4 s | 150 reads | the same 150 intervals |
| pieces of 8 s | 75 reads, 25 s missed | 76 reads, none |
| pieces of 10 s | 60 reads, 119 s missed | 61 reads, none |
| pieces of 60 s | 10 reads, 518 s missed | 11 reads, none |

- **No output yet**: no piece, so 8 s from the viewer, as today. When an output
  with long pieces appears, one more read: 0-8 s, then 0-14 s at 10 s pieces.
  With pieces of 4 s the identity is the same and nothing is read again.
- **Several viewers**: each has a work of their own (`ownerId`), asked with their
  own outputs. Pieces of 10 s at 0 s beside pieces of 4 s at 1000 s: none missed
  for either.
- **A seek** gives a new position and so a new window from inside the new piece:
  to 3003 s with pieces of 10 s, 3003-3014 s where today reads 3003-3011 s; 57.5 s
  of the next 297 s are missed today, none with the prototype.
- **Near the end** the end of the last piece is the end of the film. The window may
  pass it by up to 8 s, as today's does; the packet index is then
  complete and answers what there is (read: `PacketIndex.#decide`).
- **No length known**: no table, so 8 s, and `segmentIndexForTime` counts pieces of
  4 s there too.

**What it costs.** No line is decoded twice (`#packetCues`). The bytes of the whole
viewing are those of a film with pieces of 4 s; today's smaller number at long
pieces is the lines it misses. The start of playback waits for the first window,
which now ends 4 s past the first piece. The picture's first piece needs the
source up to its own end in any case, so what is added is at most 4 s of film past
it, the same as with pieces of 4 s. At the longest pieces the grid can have,
90 072 s, the window is as long as the piece; so is the picture's own input.

**Not taken.**
- Two whole pieces, `end of the next piece`: also misses nothing, and asks for
  6991 s instead of 5187 s at 8 s pieces, 7176 s instead of 3896 s at 44 s.
- A window of a larger fixed length: the next longer piece passes it.
- Taking the next window every 4 s of film, apart from the pieces: a second rule for
  when a viewer has moved, beside `movedForThePlan`. It would keep the first window at
  8 s; the picture's own first piece is waited for in any case.

## Not changed

**The deadlines of the encode plan** (`encode/EncodePlan.js:1098`) count 4 s a piece:
with pieces of 8 s the tenth is due in 80 s and is read as due in 40 s. Given the
mean piece length instead, in a simulation over the real `planEncoders` with an
assumed start of 1 s and stop of 0.1 s, one viewer's plan never changes (54 cases
at 8 s). With two viewers 36 of 81 plans change: the wait is shorter in 15 cases
(most 136.0 s) and longer in 11 (most 73.5 s), 1.5 % less in all, and 1.5 to 2.1 %
less over the three grids tried. A gain that small and mixed, from assumed costs,
does not carry a change of every plan with long pieces, so it stays.

**`allowanceSeconds` in `server.js:617`** stays 4 s. It is the time scale of
`pauseCoefficient` for a viewer who paused before they have an output, so before
there are pieces, and 4 s is the stretch read for that viewer
(`PreparationReads.js:67`, `:106`). At 8 s the priority after a pause of 4 s would
keep 0.667 instead of 0.500 of its excess, with nothing in the film to justify it.

## Log line

- `subtitle window <file>:<track> viewer=<id>: <from>-<to> s, the viewer's piece
  ends at <s> s`, from `PreparationReads` (a new port `logger`) at the packet read
  of a window that the piece made longer, on the film's clock without the file's
  start. Consecutive windows that overlap show in the field that nothing is missed.

## Files

`viewer/SourcePreparation.js`, `viewer/positions.js`,
`server/PreparationReads.js`, `encode/OutputTimes.js`, `server.js`. The comments at `SUBTITLE_SEGMENTS_AHEAD` and in
`viewer/subtitle-readiness.js` ("two segments of that track").

Documents: `docs/browser-proxy-contract.md:372` (two segments, or to one segment
past the viewer's piece), `docs/container-architecture.md` ("Subtitles"),
`docs/logs.md` (the line).

## Tests

No wall clock and nothing that reaches a torrent. New files under
`test/no-torrent/`, except where an existing one is named.

`subtitle-window-pieces.test.js`:

1. "windows of a film cut at 4 s are today's": grids of 10 800 s and 400 000 s,
   reports every 1.5 s over 3600 s, phases 0 to 1.4 s; every interval equals
   `{ from, to: from + 8 }`.
2. "no second is missed whatever the length of the pieces": the same walk with
   pieces of 8 s (604 800 s), 44 s (4 294 967.295 s) and keyframes 3.76, 3.9, 6,
   7.6, 10 and 12 s apart; the windows leave no gap between the first position and
   the last.
3. "an output that appears lengthens the window of a viewer who has not moved":
   real `Viewers`, `SourcePreparation`, `PreparationReads`; at 0 s, then an output
   with pieces of 10 s; intervals 0-8, then 0-14; `subtitleReadyFor` is false
   between the two and true after.
4. "an output with pieces of 4 s asks for nothing again": the same; one interval.
5. "a seek reads to a segment past the piece it lands in": pieces of 10 s, to
   3003 s; 3003-3014.
6. "each viewer's window follows their own output": pieces of 10 s at 0 s and 4 s at
   1000 s; 0-14 and 1000-1008.
7. "the file's start is added once": start 5 s, pieces of 10 s, at 0 s; 5-19.
8. "the last piece": 7200 s, pieces of 10 s, at 7191 s; the window ends at 7204 s and
   the read is a result with the lines up to the end.
9. "the window line": the text for a lengthened window, one line for each; none for
   pieces of 4 s and none before an output.

`source-preparation.test.js`: `preparationInterval` with a fourth parameter:
(`subtitle-embedded`, 0, 4, 10) ends at 14, (…, 7, 4, 10) at 15, without it as today.

`output-times-piece-end.test.js`: `pieceEndAt` at a boundary (the next piece), inside
a piece, past the end (the last piece), without a table (`null`); from `published`
where the live table differs. `pieceEndFor`: no output, an output of another file,
two outputs (the later end).
