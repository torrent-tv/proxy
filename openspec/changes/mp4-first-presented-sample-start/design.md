# Design: The start of an MP4's timeline

Issue: torrent-tv/meta#502.

## Principle

One owner per fact (`AGENTS.md`, "Engineering judgement"). The start of a file's presentation
timeline is a fact of the file, stated once by its container's `readMediaInfo`
(`ContainerMediaInfo.startTimeSeconds`, `services/media/container/Container.js:27`); every other
module reads it from there and keeps no copy. The decided rule extends a definition the proxy already
holds for fragmented MP4: its start is the earliest packet presentation time of the first usable
video track (`Mp4Container.js:576`, `PacketIndex.boundsOf(...).start`). Option 1 gives the same
definition to the one non-fragmented case the owner named.

ISO/IEC 14496-12 §8.6.1.3: the composition time of a sample is `CT = DT + CTTS`; §8.6.6: an edit list
maps media time to presentation time. A track with no edit list presents its first sample at its
composition time, so a positive composition offset on the first presented sample is a presentation
time after 0, not an error.

## Where the new reading lives

`Mp4Container` beside `#emptyEditSeconds`: `static #firstVideoSampleSeconds(moov, header)` returns the
earliest presentation time in seconds, or `null` when the rule does not apply. `readMediaInfo` calls
`#emptyEditSeconds` first; only when it returns 0 and no track has an `elst` does it call the new
function, and only when that returns a number greater than 0 does it use it. No other module
computes a presentation start.

The walk takes each sample's `(decode ticks + composition offset) / mdhd timescale` with the readers
the packet index uses (`sampleRunReader`, `Mp4Container.js:1163`) and the same expression as
`packetIndexFromMoov` (`Mp4Container.js:1140`, with a media shift and an empty shift of 0), and keeps
the minimum. It is the same order of work as `resolveSampleTimes` (`Mp4Container.js:1581`), which
already visits every sample. Equal arithmetic gives bit-equal doubles: the first keyframe's `pts` in
the packet index is the very number the start holds, which `PacketIndex.inputFor` requires
(`ptsAt(first) !== from` refuses a copy, `PacketIndex.js:239`).

The track is the first `trak` in file order whose `hdlr` is `vide` and whose `tkhd` enabled flag is
set, the two conditions `keyframeTimesFromMoov` applies (`Mp4Container.js:1718,1725`), which agree with
`ContainerTrack.firstUsable` (`services/media/tracks/ContainerTrack.js:92`). A reading that finds any table short,
unequal in sample count, or truncated returns `null`; `readMediaInfo` never throws on it.

## What each consumer does with the new value

Anchors are proxy `3c39b27b`.

| Consumer | Effect |
| --- | --- |
| `Mp4Container.readMediaInfo` duration, `Mp4Container.js:633-636` | `durationSeconds = mvhd duration - start`, the rule already applied to an empty edit. Wild party: 1743.283 - 0.066667 = 1743.216667 s. The film's last frame still ends at the `mvhd` duration on the file clock. |
| `playback-declarations.js:44`, `playback-planner.js:762` | Carry `startTimeSeconds` into the plan's media info as `startTime`; no change. |
| `SourceFile.learn`, `SourceFile.startTime` (`SourceFile.js:208`) | Hold the value; no change. |
| `OutputOpening.js:346,528` → `computeCutGrid` (`cut-grid.js:92-93`) | `boundaries[0] = 0`, `sourceTimes[0] = start`; every later cut is `keyframe time - start` on the player clock and the keyframe itself on the file clock. The first keyframe's published time is 0 and is not added again (the rule at `cut-grid.js:95` skips a cut closer than a step to the one before it). `sourceTimes` ends at `duration + start`, the `mvhd` duration. |
| `OutputOpening.js:750` | The existing `start=` field of the session line now prints `0.067` for Wild party. |
| `Timeline.sourceInterval` (`Timeline.js:122`) | `shift = media start - sourceTimes[0]` is 0, so segment #0 asks for `from = sourceTimes[0]`, which is the first keyframe's own `pts`. |
| `SegmentSourceRanges.shiftOf` (`SegmentSourceRanges.js:42-49`) → `EncodeInputResolution.js:90-93` | Reads the same value as the grid; the interval it asks the packet index for starts at the first keyframe, which is the refused call that now succeeds. |
| `PacketIndex.inputFor`, video, copy and transcode (`PacketIndex.js:232-245`) | `from` equals a keyframe's `pts`: a decode start exists, and the copy cut check `ptsAt(first) === from` holds. No change in this file. |
| `PacketIndex.inputFor`, audio, copy (`PacketIndex.js:210-213`) | A packet is selected when `pts < to` and (`pts >= from` or `pts + duration > from`). Packets that end at or before the start are not selected; the one that straddles it is, as at every other cut. Wild party: audio packets 0, 1, 2 (0 to 0.064 s) are dropped, packet 3 (0.064 to 0.085333 s) is kept and ends up 0.002667 s before the start. Firefly S01E03: packets at 0.021333 and 0.042667 s are dropped, the one at 0.064 s is kept, 0.019417 s before the start. |
| `PacketIndex.inputFor`, audio, transcode (`PacketIndex.js:200,223-228,251-254`) | Starts `prerollSeconds` before `from` and decodes from the packet that holds the cut; `buildAdmittedCommand` trims the decoded sound at `relativeStart` (`admitted-command.js:14,48`), so nothing before the start is played. No change in code. |
| `AdmittedInput.js:38-52` | Every packet's `pts`, `dts` and `sourceEndSeconds` are shifted by `-start`; the first video packet of segment #0 is at 0. `originSeconds` is the smallest shifted `pts`: 0 when no audio packet precedes the start, otherwise the straddling packet's negative time (at most one audio frame). |
| `admitted-command.js:13-14,16-22` | `relativeStart = max(0, startSeconds - origin)` and `-output_ts_offset origin`; the first copied audio packet of segment #0 is stamped at most one audio frame before 0, as the straddling packet of any other cut is stamped before its cut. |
| `PlaybackResolution.js:135,219` | Download demand per segment uses the same `sourceInterval(…, shift)`; the ranges fetched are the ranges the encode input reads. |
| `PreparationReads.js:105,126,142`, `NativeSourceMap.js:15,43-44` | Add the start to a viewer position on the player clock to get the file clock: position 0 maps to 0.066667 s, the first keyframe. |
| `Renditions.warmFileStartTime` (`Renditions.js:2498-2502`) | A soundtrack shipped as its own file learns that file's own start through the same `readMediaInfo`; a file with no video track keeps 0. |
| `source-command.js:46,295` | `inputFile.startTime` for an original-source run; MP4 is not read this way (`Mp4Container` has no `supportsOriginalSourceRanges`); no change. |
| `Mp4Container.js:576` | Fragmented MP4 replaces the start with the packet index bounds; unchanged. |
| Text subtitle cues | No reader of `startTimeSeconds` shifts cue times; they stay on the file clock, as for every file whose start is not 0. Not changed here. |

## Risks and what measures them

1. A copied audio packet stamped a few milliseconds before 0 in segment #0 of an MP4 (before the
   change segment #0 of an MP4 never began before 0). Transcoded AAC already starts at a negative
   decode time (`services/encode/segment-formats/mp4-boxes.js:195`). Measured by the Home Assistant
   check: the page reaches `playback is live` and the proxy log shows the segments of #0 published.
2. The earliest presented sample is not a sync sample. The copy refusal stays for that file, as today;
   the file is outside the decision.
3. The cached media info of a proxy that held the old answer is memory only (`Timelines` and the
   planner cache are in-memory maps), so a restart after the release rebuilds both.
