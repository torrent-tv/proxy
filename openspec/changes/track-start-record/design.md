# Design: The per-track start record and the timeline start

Issue: torrent-tv/meta#502. Code anchors are proxy `3c39b27b`.

## Principle

One owner per fact (`AGENTS.md`, "Engineering judgement"). When a track's first frame is presented is
a fact of the file's tracks, stated once by the container's own `readMediaInfo` as the table
`trackStarts` (new field of `ContainerMediaInfo`, `Container.js:27`). The start of the film's
timeline, `startTimeSeconds`, is derived there from that table, in the same function, and every other
module reads `startTimeSeconds` from the media info and keeps no copy. The definition already exists
for fragmented MP4 (`Mp4Container.js:576`) and for MPEG-TS and ASF (below): the timeline starts where
the video track starts. ISO/IEC 14496-12 §8.6.1.3 (`CT = DT + CTTS`) and §8.6.6 (an edit list maps
media time to presentation time) say why a first sample with a positive composition offset and no edit
list is presented after 0.

The table's consumers: (1) the same `readMediaInfo`, for `startTimeSeconds` and `startTimeSource`;
(2) `ContainerOrchestrator`, for the log line; (3) the tests. No audio or subtitle code reads it: audio
packets carry their own `pts` from the packet index, and `PacketIndex.inputFor` already selects them
against the interval's `from`.

## The record

`trackStarts`: array, one entry per video and audio track in declared order,
`{ trackNumber, type, startSeconds, source }`. `source` is one of `edit-list`, `first-sample`,
`first-block`, `stream-header`, `first-packet`, `probe-stream`. An entry whose reading is short,
truncated or inconsistent is absent; absence is not 0 and never becomes 0. Such a reading never
throws out of `readMediaInfo`. A byte the reading needs that has not arrived is not such a reading: it
throws `BytesUnavailable` out of `readMediaInfo`, as every container read does (proxy `AGENTS.md`, "A
read whose bytes have not arrived is not an answer about the file"); `readMediaInfo` caches nothing
then, and the caller asks again once the bytes are held.

`startTimeSeconds` = the entry of the first enabled video track (`ContainerTrack.firstUsable`,
`tracks/ContainerTrack.js:92`) when the table has one; `startTimeSource` = its `source`. A file with no
video track, or with no entry for its video track, keeps the start its reader states today.
`durationSeconds` keeps each container's rule "length less start" (`Mp4Container.js:633-636`,
`MatroskaContainer.js:429-432`).

## MP4 (`Mp4Container.js`): needed, measured

Reader: `static #trackStarts(moov, header, movieTimescale)` beside `#emptyEditSeconds` (`:649`), called
by `readMediaInfo` (`:595`). For each `trak` with `hdlr` `vide` or `soun` and the `tkhd` enabled flag
set (the conditions `keyframeTimesFromMoov` applies, `:1718,1725`):

1. With an `elst` (today's rule, per track, unchanged): `startSeconds` = the first entry's
   `segment_duration / movie timescale` when its `media_time` is -1 (`:649-675`), otherwise 0;
   source `edit-list`.
2. Without an `elst`: the track's first presented sample, the minimum over its samples of
   `(decode ticks + composition offset) / mdhd timescale`, read from the track's `stts` and `ctts` runs,
   walked together, with the expression of `packetIndexFromMoov` (`:1140`) for a media shift and empty
   shift of 0, so the doubles
   are bit-equal to the packet index's (`PacketIndex.inputFor` refuses a copy unless
   `ptsAt(first) === from`, `PacketIndex.js:239`). A minimum that is not greater than 0 is recorded as
   0; source `first-sample`. A missing `stts`, a `ctts` covering another sample count than `stts`, or a
   truncated table gives no entry.
3. Recorded limit: an `elst` whose first entry's `media_time` is not -1 gives 0 (rule 1), also when
   that `media_time` is smaller than the track's first composition offset, so the first frame is
   presented after 0. Such a file keeps today's start, and its segment #0 is refused as before. The
   owner's decision covers tracks with no information about their start; an edit list is such
   information, and this change keeps its reading (issue "How it is solved", "today's rule per
   track").

Today `startTimeSeconds` is the largest first empty edit over ALL tracks (`:649-675`); now it is the
video track's own entry. Where video and audio both carry the same empty edit, or only the video does,
the value is unchanged. Where only the audio track has an empty edit, the start used to be the audio's:
segment #0 then asked for `from` = that start, the first keyframe is presented earlier, and the copy
check `ptsAt(first) !== from` (`PacketIndex.js:239`) answers `video-copy-cut-is-not-a-keyframe`; the
video's own entry replaces it.

A fragmented MP4 (`mvex`) keeps its start from the fragments' packet index (`Mp4Container.js:576`):
the `moov` holds no samples, so the table read from it alone can hold only edit-list entries, which
the packet index's bounds then contradict. When `readPacketIndex` replaces `startTimeSeconds` with the
bounds, it also replaces `trackStarts`: one entry per video and audio track the index has packets of,
`startSeconds` = `PacketIndex.boundsOf(track).start` (the smallest `pts`, `PacketIndex.js:148-158`),
source `first-sample`; `startTimeSource` is the video entry's source.

## What each consumer does with the new value

| Consumer | Effect |
| --- | --- |
| `readMediaInfo` duration, `Mp4Container.js:633-636` | `mvhd` duration less the start. Wild party 1743.283 - 0.066667 = 1743.216667 s; the last frame still ends at the `mvhd` duration on the file clock. |
| `playback-declarations.js:44`, `playback-planner.js:762`, `SourceFile.startTime` (`SourceFile.js:208`) | Carry and hold `startTimeSeconds`; unchanged. |
| `cut-grid.js:92-93` (from `OutputOpening.js:346,528`) | `boundaries[0] = 0`, `sourceTimes[0] = start`; later cuts are keyframe time less start on the player clock and the keyframe itself on the file clock; the first keyframe is not added again (`cut-grid.js:95`). |
| `OutputOpening.js:750` | The existing `start=` field prints `0.067`. |
| `Timeline.sourceInterval` (`Timeline.js:122`), `EncodeInputResolution.js:90-93`, `PlaybackResolution.js:135,219` | Same value on both sides, shift 0: segment #0 asks for `from = sourceTimes[0]`, the first keyframe's own `pts`; download demand fetches the ranges the encode input reads. |
| `PacketIndex.inputFor`, video, copy and transcode (`:232-245`) | A decode start exists at `from`; the copy check holds. No change in the file. |
| `PacketIndex.inputFor`, audio, copy (`:210-213`) | Selects a packet when `pts < to` and (`pts >= from` or `pts + duration > from`): packets that end at or before the start are not selected, the one that straddles it is. Wild party: audio at 0, 0.021333, 0.042667 s dropped, the one at 0.064 s kept (0.002667 s before the start). Firefly S01E03: 0.021333 and 0.042667 s dropped, 0.064 s kept (0.019417 s before). The audio before the first picture is not played; the audio track's own record (0 and 0.021333 s) stays in the table. |
| `PacketIndex.inputFor`, audio, transcode (`:200,223-228,251-254`), `admitted-command.js:14,48` | Decodes from the preroll and from the packet that holds the cut; the decoded sound is trimmed at `relativeStart = max(0, startSeconds - origin)`; nothing before the start is played. |
| `AdmittedInput.js:38-52`, `admitted-command.js:13-14` | Every packet is shifted by `-start`: the first video packet of segment #0 is at 0; `originSeconds` is the smallest shifted `pts`, at most one audio frame below 0 (the straddling copied packet). |
| `PreparationReads.js:105,126,142`, `NativeSourceMap.js:15,43-44` | Add the start to a player-clock position to get the file clock: position 0 maps to the first keyframe. |
| `Renditions.warmFileStartTime` (`Renditions.js:2498-2502`) | A soundtrack in its own file learns that file's start through the same reading; a file with no video track keeps today's start. |
| `source-command.js:46,295` | Original-source runs; unchanged by MP4 (`Mp4Container` has no `supportsOriginalSourceRanges`); Matroska and AVI below. |
| Text subtitle cues | No code shifts them by the start for any file; unchanged. |

## The other containers

A reader needs the table when (a) its `startTimeSeconds` can be later or earlier than the video
track's first presented frame, so that segment #0's `from` has no keyframe at or before it, and (b)
the encode input reaches `PacketIndex.inputFor`'s video check. Route (b): `EncodeInputResolution.js:99`
reads the original file only when the segment format supports it and every file is navigable
(`supportsOriginalSourceRanges`, defined by `MatroskaContainer.js:672` and `AviContainer.js:246`
alone); every other case reads packets. Measured instances: only the MP4 files above. The rows below
are read from code; each needed row has a synthetic-fixture test that fails on `origin/main`, which is
its evidence.

| Reader | Today's start | Needed | Reason |
| --- | --- | --- | --- |
| Matroska | first Cluster's timestamp (`MatroskaContainer.js:421`, `clusterTimestampSeconds` `:1290`), whatever track's block is first | yes | Block time is `(cluster ticks + relative ticks x track scale) x secondsPerTick - codec delay` (`matroska-packets.js:122`). A first block of another track at the cluster's time leaves the video's first block later; a file without Cues is read as packets (`:672-674`). Source of the entry: `first-block`. |
| AVI | constant 0 (`AviContainer.js:387`) | yes | Each stream's `dwStart x timeBase` is read (`:351`) and is the first packet's time (`:481`, `:683`, `:697`; indexed, `avi-index.js:126`, which treats a start over 3600 s as 0); the file start ignores it. A video with `dwStart > 0` is refused in packet reads. Source: `stream-header`. |
| MPEG-PS, MPEG-1/2 video | first PES `pts` of any stream (`MpegPsContainer.js:193-194`; the scan stops once any stream gave one, `:212`) | yes | An audio PES before the first video PES sets the start; the video's first picture is later. Source: `first-packet`. |
| ffprobe reader (formats with no reader of their own) | `format.start_time`, the smallest over streams (`FfprobeContainer.js:102`) | yes | The probe already asks for each stream's `start_time` (`probe-packets.js:16`) and the reader ignores it; no original-file route. Source: `probe-stream`. |
| MPEG-TS | the video's own earliest packet time (`MpegTsContainer.js:100`; MPEG-1/2 video: first video PES `pts`, `:145`) | no | Already the video track's; an audio start cannot move it. |
| ASF | first video picture's `pts` (`AsfContainer.js:195`, `asf-packets.js:45`), then the video's bounds (`:233`) | no | Already the video track's. |
| MPEG-PS, H.264/HEVC video | the video's bounds (`MpegPsContainer.js:56`) | no | Already the video track's. |
| Fragmented MP4 | the first usable video track's packet bounds (`Mp4Container.js:576`) | no | Already the video track's. |
| Subtitle file reader | no video track | no | No segment #0 of a picture. |

### Matroska reading

In `readMediaInfo` (`:391`), after the first Cluster's timestamp: walk the first Cluster's children
from its data (`ElementReader`, as `clusterTimestampSeconds` does), read each `SimpleBlock` and
`BlockGroup`'s `Block` header with `readBlockHeader` (`matroska-clusters.js:119`), compute the time with
the expression of `matroska-packets.js:122`, and keep the first per declared video or audio track,
stopping when the first usable video and first usable audio track each have one or the Cluster ends.
A track with no block in the first Cluster has no entry. Reads are the head bytes `readMediaInfo`
already needs; no later Cluster is read.

### AVI reading

`readMediaInfo` (`:382`): one entry per video and audio track, the time of the stream's first packet
on the packet index's clock (`avi-index.js` `clockOf`: `dwStart` x max(1, `dwSampleSize`) units of
`dwScale/dwRate` for a stream counted in chunks, as FFmpeg reads it) with the guard of `avi-index.js:126`
applied once, in one function both use; `startTimeSeconds` = the video's entry
(0 when it states none, as today).

### MPEG-PS reading (MPEG-1/2 video branch)

Line numbers in this section are those of origin/main 7a92ec44. `#scan` (`:159-214`) keeps the first PES `pts` per track number (`#firstTimes`: the stream id, or a private stream's substream byte); `readMediaInfo` states
`startTimeSeconds` as the first usable video stream's, and the scan's stop condition (`:212`) waits for
that stream's first `pts` instead of any stream's. So that a picture without `pts` cannot make the
scan of a file with a program map read the whole file (a file without one is read whole by
`readTracks`, as on origin/main), it also stops, once the video's sequence header has been read, at the first
video or audio `pts` (private-stream AC-3, DTS and LPCM included) more than 0.7 s on the 33-bit clock
from the first video or audio `pts` read after that header (ISO/IEC 13818-1 §2.7.4; spec, MPEG-PS
requirement). The full-index replacement of `#firstTime` at `#noteDuration`
(`:150-157`) decides `startTimeSeconds` only when the picture has no first `pts`; the duration it
states counts from `startTimeSeconds` and is null when not greater than 0.

### ffprobe reading

`readTracks` (`FfprobeContainer.js:56`) keeps `number(record.start_time)` per stream beside the track;
`readMediaInfo` builds the table from it and states the video's as `startTimeSeconds`; `durationSeconds`
is `format.start_time + format.duration` less that start, as MP4, Matroska and ASF subtract theirs.

## Risks and what measures them

1. A copied audio packet stamped a few milliseconds before 0 in segment #0 of an MP4. Transcoded AAC
   already starts at a negative decode time (`segment-formats/mp4-boxes.js:195`). Measured by the Home
   Assistant check.
2. The video track's earliest presented sample is not a sync sample: the refusal stays for that file.
3. The timelines and media info are memory only (`Timelines`, planner cache), so a restart after the
   release rebuilds them.
4. The four non-MP4 readers are changed from code evidence, not from a measured file: each reader's
   change keeps the answer of today wherever the video track's entry equals today's start, which the
   regression tests assert.
