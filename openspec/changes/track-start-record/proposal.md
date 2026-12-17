# Proposal: Every track has a recorded start; the timeline starts at the video track's

Issue: torrent-tv/meta#502. Owner decisions (2026-12-16): «Делаем вариант 1». (2026-12-17):
«если в какой то из дорожек медиа начинается не с 0 и еще нет информации - надо добавить для этой
дорожки в таблицу информацию когда начинается кадр. для любого медиа.», then «Тогда делаем табличку
если надо».

## Why

On 2026-12-16 the viewer opened "Wild party with sex in all holes.mp4" (torrent `1444980b`) and it
never played: copy session `3787097e` refused every segment, #0 through #347, with
`terminal video-interval-has-no-decode-start` (`services/media/container/PacketIndex.js:234`). The
same refusal is in `logs/session-logs-2026-11-16-investigation/window.log` line 51804 for
"Lilith's Full Session.mp4" (`start=0.0s`, same MP4 session line); that file's `moov` was not dumped.

The `moov` of the 2026-12-16 file, read as data on the Home Assistant host
(`research/mp4-first-keyframe-after-zero-2026-12-16-ttv502.md` in meta): no `elst` on either track;
video timescale 60, `stts` `[[1,5],[104592,1]]`, `ctts` version 1 `[[1,4],[104592,0]]`, first sample a
sync sample presented at 4/60 = 0.066667 s; audio timescale 48000, no `ctts`, first sample at 0 s.
`Firefly.S01E03.720p.rus.LostFilm.TV.mp4` (torrent `ebf1d833`) has the same shape (video first picture
at 0.083417 s, audio at 0.021333 s).

`Mp4Container.readMediaInfo` states the file's start from the first empty edit of any track
(`#emptyEditSeconds`, `Mp4Container.js:649`) and says nothing about where a track's first frame is
presented when there is no edit list. The cut grid puts boundary 0 at that start
(`cut-grid.js:92-93`), segment #0 asks for the interval from it, and the packet index has no keyframe
presented at or before it. The proxy keeps no record of when each track's first frame is presented.

## What changes

- The `readMediaInfo` of the MP4, Matroska, AVI, MPEG-PS (MPEG-1/2 video) and ffprobe containers gains
  a table, `trackStarts`: one entry per video and audio track,
  `{ trackNumber, type, startSeconds, source }`: the time of the track's first presented frame on the
  file's clock, as the container states it where it states it (MP4 edit list, AVI stream header,
  ffprobe stream `start_time`) and as the track's first sample, block or packet shows where it does
  not. A track is never moved to 0; an unreadable entry is absent, never 0.
- `startTimeSeconds`, the start of the film's timeline, is the first enabled video track's entry. A
  file with no video track keeps the rule it has today. Whether another track has an edit list no
  longer decides it. `startTimeSource` names where it came from.
- `ContainerOrchestrator` logs the table once per file when a track starts after 0.
- Needed in these readers (reasons and anchors in `design.md`): MP4, Matroska, AVI, MPEG-PS (the
  MPEG-1/2 video branch), the ffprobe reader. Not needed in MPEG-TS, ASF, the H.264/HEVC branch of
  MPEG-PS and fragmented MP4: each already states its start as the video track's own earliest time.
- Everything that already reads `startTimeSeconds` takes the new value with no change of its own.

## Out of scope

- A track's own start where an MP4 edit list states it (kept exactly as today, per track).
- Playing the audio that precedes the first picture (option 2 of the issue, not chosen).
- Subtitle tracks (no consumer shifts cue times by the start, for any file).
- The viewer-facing error text.
