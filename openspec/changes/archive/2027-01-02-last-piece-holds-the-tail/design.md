# Design

## The rule

`gridAt`, `uniform()`: a cut is made at 0 and at each multiple of the step that is at least a step before the end. The
tolerance of 0.001 s that is there now stays: a rest up to 0.001 s shorter than a step is a piece.

```js
for (let cutAt = 0; cutAt === 0 || cutAt <= total - step + 0.001; cutAt += step) {
```

The end is then added, as now. Everything that reads the grid takes it from the one table: the playlist and its
`EXT-X-TARGETDURATION` (`mediaPlaylistText`), the plan (`segmentCount`), the input of a run, the judge, the lookup of a piece
by time (`segmentIndexForTime` already answers the last piece for any later time). `computeCutGrid` chooses the step as now.

## The name of a kept output

A kept output is named by its key (`OutputSpec.toKey`, written to `key.txt`), which has no version: source, container, kind
of grid and its file, tracks and formats. The grid's part is `grid=kf@<file>` or `grid=even@<file>` (`CutGrid.toKey`). An
output kept from before the update would be taken for the new one, and where its old last-but-one piece is on disk, that piece
ends at its old cut and up to 4 s of the film's end are missing.

The even grid's part becomes `grid=steps@<file>`, in `toKey` and in `KEY_PATTERN`. `OutputSpec.fromKey` then answers null for
`grid=even`, `segmentFormatOfKey` with it, and `SegmentStore.adoptWhatSurvived` removes the directory with the line
`segment-store discarded ...: this proxy cannot serve that output`. Keyframe outputs keep their name and their pieces. The
part `even` of `Timeline.keyFor` is a name inside the process and stays.

## A piece after the end of its track

### Today

| | sound longer than the picture | picture longer than the sound |
|---|---|---|
| picture copied | plays. Every cut is a keyframe, so every piece has a picture, and the last piece holds all that follows | the soundtrack fails |
| picture re-encoded | the picture fails | the soundtrack fails |

An output that fails does so at the piece in which its track ends, unless that is the last one or the end lies within a frame
of the cut: only the last piece is given the track's end (`EncodeRuns`, `sourceEnds`, `endsWithSource`), any other is refused
with `segment-end-outside-interval`. For the pieces after it there is no input
(`PacketIndex`, `track-has-no-packets-in-interval`, terminal), which ends the output (`EncodeInputs.failureOf`,
`EncodeRuns.runStateOf`). Each request for a piece that was not made is answered 500.

### What the player accepts

hls.js 1.7.5 with the page's buffer settings (30 s, 60 s) in Chrome Canary 162, generated films, pieces of 4 s, one track 20 s
long. D is how much longer the other is.

| pieces after the track's end | D | started before the end | started after the end |
|---|---|---|---|
| answered 500 | 2 s | `fragLoadError`, again and again | |
| empty body | 2 s | `fragParsingError`, then the picture stands at 21.98 s | |
| empty body | 12 s | `fragParsingError`, fatal | fatal |
| a fragment with no sample | 2 and 12 s | `bufferAppendNoProgress`, not fatal, then it stands at the track's end | |
| not in this track's playlist | 12 s | plays on | |
| not in this track's playlist | 100 s | stands 3 s after the track's end: the player ends the stream only when the longer track is loaded to its end, which its buffer does not hold | |
| none: one last piece from before the track's end to the film's end | 2, 12 and 100 s | plays on | D of 12 s: stands |

In F28 the sound piece of 0.029 s gave `bufferAppendNoProgress`, which was not fatal, and the sound then ended as it should
(`buffer-eos type=audio`). A short piece that holds a sample is accepted. The failure was the 500 for the picture.

### Decision

- **"A piece without its ended track is valid" is not enough.** The judge could know: the packet index has the end of a
  track once it is complete. But there is nothing to send that the player plays over; an empty piece stops it.
- **No cut after the shorter track's end, for any D, is not possible at the grid.** The film's length is known when it
  opens, the ends of its tracks are not: for Matroska the last packets have to be read first. An MP4 or AVI file states
  them, and a wrong short statement would make the film one piece. A piece is also published only as a whole, so at the 3.64x
  measured in F28 a last piece of 104 s takes 29 s to make.
- **This change**: the film's end makes no piece of its own. It is right for every difference below 4 s, whatever the cause.
- **From 4 s on** the rule that is right for every difference is to fill: after its track's end an output repeats its last
  picture, or has silence, so that each piece is ordinary media. It is a change of its own. It needs the end of a track in
  `PacketIndex`'s answer, an input for a piece after it, a filter of the encoder (`tpad`, `apad`), the judge told of the end in
  every piece, and silence in the codec and header of a copied soundtrack, which no filter makes. None of it was tried.

Until then such a film gives the error screen when the player asks for the first piece that was not made: at the latest when
the viewer reaches the end of the shorter track, and before that by as much as the player buffers ahead. With D from 4 s to
8 s that happens in a part of the films (table below), from 8 s in all whose picture is re-encoded.

## Calculation

Films made with the `ffmpeg-static` of the repository, a plain colour and a tone, lengths from their own packets, grids from
`computeCutGrid` of `origin/main` and with the rule. "late" is the shift of the sound.

| film | picture ends | sound ends | pieces now, last | pieces then, last |
|---|---|---|---|---|
| MKV, 25/s, AAC 48 kHz, 120 s | 120.000 | 120.000 | 30, whole | 30, 116 to 120.000 |
| the same, late 8 ms | 120.000 | 120.008 | 31, no picture | 30, 116 to 120.008 |
| MP4, 25/s, AAC 48 kHz, late 8 ms | 120.000 | 120.008 | 31, no picture | 30, 116 to 120.008 |
| MKV, 25/s, Opus, not shifted | 120.000 | 120.014 | 31, no picture | 30, 116 to 120.014 |
| MKV, 24000/1001, AAC 48 kHz, not shifted | 120.036 | 120.000 | 31, no sound | 30, 116 to 120.036 |
| MKV, 24000/1001, AC-3, not shifted | 120.036 | 119.995 | 31, no sound | 30, 116 to 120.036 |
| MKV, 25/s, AAC 48 kHz, 123.9 s | 123.920 | 123.904 | 31, whole | 30, 116 to 123.920 |

The table compares the last cut with the end of each track; no piece was encoded for it.

Share of picture lengths (each millisecond from 100 s to 108 s) at which the last piece has no picture, by how much longer the
sound is:

| sound longer by | 0.029 s | 0.1 s | 0.5 s | 1 s | 2 s | 3.9 s | 4.5 s | 6 s |
|---|---|---|---|---|---|---|---|---|
| now | 0.70 % | 2.48 % | 12.47 % | 24.98 % | 49.98 % | 97.47 % | 100 % | 100 % |
| then | 0 | 0 | 0 | 0 | 0 | 0 | 12.55 % | 50.05 % |

How much longer one track is in the films people watch was not measured: the logs do not state the ends of the tracks.

## What is left

1. A difference of 4 s or more: "A piece after the end of its track".
2. A seek from outside the buffer to a place after the shorter track's end, which is now less than 4 s before the film's end:
   the player does not start there (last row of the player's table). It is so today for a copied picture.

## Cost

The last piece takes up to twice as long to make and to bring. The forecast reads its length from the grid.
