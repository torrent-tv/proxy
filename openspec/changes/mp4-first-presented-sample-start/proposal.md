# Proposal: An MP4's timeline starts at its first presented video sample when no edit list says otherwise

Issue: torrent-tv/meta#502. Owner decision (2026-12-16): «Делаем вариант 1».

## Why

On 2026-12-16 the viewer opened "Wild party with sex in all holes.mp4" (torrent `1444980b`) and it
never played: copy session `3787097e` refused every segment, #0 through #347, with
`terminal video-interval-has-no-decode-start` (`services/media/container/PacketIndex.js:234`).

The `moov` of that file was read as data on the Home Assistant host
(`research/mp4-first-keyframe-after-zero-2026-12-16-ttv502.md` in meta):

- no `elst` on the video track or the audio track;
- video: `mdhd` timescale 60, `stts` `[[1,5],[104592,1]]`, `ctts` version 1 `[[1,4],[104592,0]]`,
  `stss` first `[1, 297, 597, ...]`; the first sample is a sync sample presented at 4/60 = 0.066667 s;
- audio: timescale 48000, no `ctts`, first sample at 0 s.

`Mp4Container.readMediaInfo` states the file's start time from empty edits only
(`#emptyEditSeconds`, `services/media/container/Mp4Container.js:649`), so it answered 0. The cut
grid puts boundary 0 at that start (`services/encode/output/cut-grid.js:92-93`), so segment #0 asks the
packet index for the interval from 0 s, and the packet index has no keyframe presented at or before
0 s. Both the keyframe index and the packet index place the first keyframe at 0.066667 s; they agree.
The proxy has no single owner of where such a file's timeline starts, and the start it states
disagrees with the first picture.

`Firefly.S01E03.720p.rus.LostFilm.TV.mp4` (torrent `ebf1d833`) has the same shape (video timescale
24000, `ctts` first `[[1,2002],[1,4004],[1,2002],[1,0],...]`, no `elst`, first picture at
0.083417 s, audio at 0.021333 s) and would be refused the same way (measured on the same day).

## What changes

- `Mp4Container.readMediaInfo` states `startTimeSeconds` as the earliest presentation time of the
  file's first enabled video track, `(decode time + composition offset) / mdhd timescale`, when and
  only when all of these hold:
  1. no track of the file has an `elst` (so the start read from empty edits is 0 by construction);
  2. that video track's `stts` and `ctts` are readable and cover the same number of samples;
  3. the earliest presentation time is greater than 0.
  In every other file the answer is what it is today (empty edits, or 0, or `null`).
- `readMediaInfo` states where a non-zero start came from: a new field `startTimeSource`, `"empty-edit"`
  or `"first-video-sample"`. `ContainerOrchestrator` logs it once per file when it first answers
  `media-info`.
- Everything that already reads `startTimeSeconds` (the published duration, the cut grid, the source
  interval of a segment, the packet shift of an admitted input, the download demand of a segment,
  the preparation reads, the native source map, a soundtrack file's own start) takes the new value
  with no change of its own; the design lists each.
- The sentence in `docs/container-architecture.md` that says MP4 states its start only by an empty
  edit, and the comment above `readMediaInfo`, are corrected.

## Out of scope

- MP4 files with an edit list or an empty edit; fragmented MP4 (it already states its start as the
  first usable track's earliest packet, `Mp4Container.js:576`); Matroska, AVI, MPEG-TS, MPEG-PS, ASF.
- Playing the audio that precedes the first picture (option 2 of the issue, not chosen).
- The viewer-facing error text.
