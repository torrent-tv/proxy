# Container and track architecture

The media layer owns statements about one source file: container declarations,
tracks, packet byte addresses, presentation and decode times, random-access
positions and subtitle text. Torrent identity, download demand and viewer state
are supplied by callers; container and track classes do not import torrent code.

## Source declarations and indexing

`ContainerFactory` reads exact signature bytes and selects Matroska, MP4, AVI,
MPEG-TS, MPEG-PS or ASF. Other formats use `FfprobeContainer` when a strict probe
reader is supplied. A sidecar audio file uses the same container classes as an
embedded soundtrack. A plain subtitle document uses `SubtitleFileContainer`.

`ContainerOrchestrator` retains one container per file and serializes parser
requests. Requests carry their identity, selected tracks and presentation
interval. Completed callbacks run outside the parser queue so a callback can
request another statement without waiting on itself. Source retirement removes
retained statements and rejects late results.

Every container byte read returns the complete requested range or throws
`BytesUnavailable`. A result, proven absence or explicit terminal refusal may be
retained. Missing bytes and refused memory admission remain pending and retry
only when their respective resource changes. They never become an empty track
list, absent index or unsupported format.

An ASF segment's packets are read from a window of the Data Object around its
interval rather than from a walk of the whole object (torrent-tv/meta#243). Its
packets have one declared length, so a packet is found by its number; the window
begins at a packet found by its send time, a preroll and a lead before the
interval, and ends once every payload presented before the interval's end has
been read, since packets are stored in send order and nothing is presented
before it is sent. Whether the window reaches back to a picture keyframe and to
the sound before the interval is checked on what it read, and a window that
does not is read again from further back. A file whose packets differ in length,
and a request without an interval, still walk the whole object.

Playback declarations come from this shared reader. If the header omits usable
duration, preparation requests indexed packet timing. Opening playback does not
start an independent ffmpeg URL probe.

Some containers state when each of their video and audio tracks presents its
first frame, in `readMediaInfo().trackStarts` (one entry `{ trackNumber, type,
startSeconds, source }` per track; a track whose reading is short or inconsistent
has no entry, never 0), and the timeline of the film starts where its video track
does: `startTimeSeconds` is the first enabled video track's entry and
`startTimeSource` says how it was read. The containers that state the table: MP4, Matroska, AVI, MPEG-PS with MPEG-1/2 video and a format read through `ffprobe`. A file with no video track, or with no
entry for it, keeps its container's earlier rule. An MP4 track with an edit list
records its first empty edit (`source` `edit-list`); one without records its
earliest `decode time + composition offset` (`first-sample`, ISO/IEC 14496-12
§8.6.1.3), which is after 0 whenever its first sample has a positive composition
offset. An edit list whose first entry's `media_time` is not -1 gives 0, also when that
`media_time` is smaller than the track's first composition offset: the first frame is then
shown after 0 and segment #0 is refused as before, a recorded limit. A fragmented MP4 replaces both
with the earliest `pts` of each track in its packet index (`first-sample`). A Matroska file records the
first block of the first usable video and audio track in its first Cluster
(`first-block`), reading no later Cluster; a block byte that has not arrived makes
`readMediaInfo` throw `BytesUnavailable` and keeps nothing; a block whose time is not
a finite number (a `TrackTimestampScale` that is NaN or infinite) gives no entry, and the start
stays the first Cluster's timestamp. An AVI records the time its packet index's clock gives each stream's first packet
(`stream-header`): `dwStart` times the time base, 0 beyond an hour, and multiplied by
`dwSampleSize` as FFmpeg does, so a video stream with a `dwSampleSize` above 1 states the
first picture time its index states. One function gives it to the media info and to the index. An MPEG-PS file with MPEG-1/2 video records the first PES `pts` of each video and audio stream
(`first-packet`); once the video's sequence header has been read, its scan stops at the picture's first `pts`, or, in a file with a program map
(a file without one is read whole by `readTracks`), at the first `pts` of a video or audio stream more than 0.7 s from the first video or audio `pts`
read after that header, on the 33-bit `pts` clock (ISO/IEC 13818-1 §2.7.4); a picture with no `pts` at all
by then has no entry, and a file whose video PES carry no sequence header is scanned to its end. A format read through `ffprobe` records each stream's `start_time` (`probe-stream`; `N/A`
gives no entry). MPEG-TS, ASF and MPEG-PS with H.264 or HEVC state no table: their start is already the
video's own first packet. The cut grid begins at that start,
so segment #0 asks for the first keyframe's own time (torrent-tv/meta#502).

Every container states its length from the start of its own timeline, because
the plan publishes each cut as its file time less that start. MPEG-TS, MPEG-PS
and ASF measure it so from their packets or header. MP4 subtracts the start of
its video track from `mvhd`, and Matroska subtracts the start from
`Duration`; a Matroska file with no `Duration` takes the end of its last frame
from the complete packet index. A format read through `ffprobe` takes the probe's end
of the file, `format.start_time + format.duration` (`format.start_time` 0 when absent),
less its start. AVI takes FFmpeg's rule (`avidec.c`, the `strh`
case): a stream of variable-size samples lasts `dwLength` units of its own
`dwScale/dwRate`, and the film lasts as long as the longest such stream.
`avih.dwTotalFrames` counts the first RIFF only under OpenDML, so it is read only
when no stream states a length. An MPEG video picture without its own timestamp
is placed by `temporal_reference`, which restarts with every group of pictures;
a new group begins where the last picture shown ended. Additional demuxers supply packet
addresses, PTS/DTS, lengths and SHA-256 hashes; admission verifies that addressed
source bytes match demuxed payloads.

A video track's picture rate is a fact its container reader writes once, on the
`VideoTrack`; everything else reads it through `playbackDeclarations` and keeps no
copy (torrent-tv/meta#520). Decoding is priced on it (`sourceDecodeCharacteristics`),
so a track with no rate cannot be re-encoded: `missingDecodeInputs` names what a
source does not state (`size`, `frame rate`, `bitrate`). Each reader takes the rate
from the most exact statement its file makes, the codec's own first:

| Reader | Rate, most exact first |
| --- | --- |
| Matroska | H.264/HEVC configuration with a fixed rate; for `V_MPEG1` and `V_MPEG2` the sequence header in `CodecPrivate`; `1 / DefaultDuration` |
| MP4, progressive | H.264/HEVC configuration; `stts` sample count over duration |
| MP4, fragmented | H.264/HEVC configuration; `mdhd` timescale over the `trex` `default_sample_duration` (the `stts` is empty) |
| AVI | stream header `dwRate / dwScale` |
| ASF | extended stream properties' average frame duration |
| MPEG-PS, MPEG-TS, MPEG-1/2 | sequence header |
| MPEG-PS, MPEG-TS, H.264/HEVC | SPS with a fixed rate; no container rate exists |
| read through `ffprobe` | `r_frame_rate` |

A codec rate that disagrees with `DefaultDuration` wins: it is the decoder's own
statement of the frames it produces. A sequence header that is invalid or truncated
states no rate and does not fail the track table. A `DefaultDuration` of 0, none, or a
fragmented MP4 whose `trex` default is 0 states no rate, and the picture is then
refused with the reason `the source's decoding cost is unknown: it states no frame rate`.
`DefaultDuration` is nanoseconds per frame (RFC 9559); a file that writes it per field
states twice the frame rate, and decoding is then priced at twice the frames.

## Memory ownership

`IndexMemory` admits binary packet payload and address blocks before allocation.
Retained MP4 moov bytes and ASF, AVI and Matroska declaration ranges use the same
machine budget. Concurrent retained declaration reads share one owned buffer.
Temporary presentation-time sorting reserves its allocation and releases it
when the calculation ends. Retiring a source disposes all registered owners.

MP4 timing and sample addresses walk compressed tables instead of constructing
whole-track sample arrays. Subtitle samples are views of those tables. Progressive
Matroska, MPEG and AVI parsers retain completed structure and cursor position
across unavailable bytes and allocation refusal. Failed partial records roll
back before another attempt.

Matroska finds its Segment and following elements by their exact EBML headers;
unneeded payloads are skipped. A Matroska file with Cues is read by its picture from the
original file; a soundtrack read on its own (an audio-only output) is read from
its own packets. Each track's packets are kept in readings that begin where a
request first needs them, record that track alone and adjoin the next reading
once they reach it, so a stretch is read once whatever order the download map
asks for it in; a request reads the readings it spans as one list
(`PacketRecordsChain`). A packet table's blocks start at 4 KiB and double to
64 KiB. AVI walks RIFF lists and indexed or sequential
media chunks, including AVIX continuations. An AVI with an `idx1` or OpenDML
index is not reassembled: `avi-index.js` holds its packet addresses in typed
arrays and FFmpeg reads the original file (`docs/download-architecture.md`).
As FFmpeg does, the first RIFF's `idx1` is looked for only when the file states
no OpenDML index: finding it reads the chunk after `movi`, where the first RIFF
ends, which a cold start fetches as a piece of its own.
Packet indexes retain physical
ranges separately from presentation order and decode order.

## Download demand and encoder input

1. `SourcePreparation` registers a selecting viewer before output preparation
   and requests metadata and selected-track intervals.
2. `DownloadMaps` publishes resolved source ranges and their priorities. Only
   the shared demand schedules torrent bytes; reading does not create a private
   read window or speculative download.
3. `PacketIndex.inputFor` selects the required packets, video decode start,
   reordering and audio decoder preparation. AAC includes a preceding frame;
   MP3 includes a preceding synthesis frame and its byte-reservoir dependencies.
   Copy mode does not add transcoder preparation.
4. `EncodeInputs` resolves the same indexed ranges used by download demand.
   `AdmittedInput` reserves and reads their complete bytes before ffmpeg starts.
   Packet hashes, track declarations and exact timing participate in input
   identity. PCM normalization does not modify source bytes.
5. `MatroskaInput` writes the admitted packets with their declarations and
   timestamps through stdin. A subsequent complete interval can append; an
   unavailable interval closes input. ffmpeg does not read a torrent URL or
   wait for source bytes inside an encode run.

ffmpeg produces media and performs machine capability and cost measurements.
ffprobe additionally supplies strict declarations and packet facts for formats
without a native reader. Neither operation establishes independent download
priority. Metadata activity is excluded from learned torrent CPU cost.

## Subtitles

`SubtitleOrchestrator` uses the shared container track and packet declarations.
Selected text subtitle packets request their exact source ranges through viewer
preparation. Held payloads are decoded by their container, published once with
retained delivery cursors, and updated when later timestamps resolve cue ends.
SubRip, ASS, WebVTT and MP4 text framing retain their declared times and text.

External subtitle documents declare their missing ranges through the same
viewer preparation. Cancelled selection withdraws obsolete demand. An incomplete
read never becomes an empty document. Embedded subtitle delivery does not launch
an independent ffmpeg extraction. Image subtitle tracks retain their unsupported
classification rather than silently disappearing from the inventory.

## What a file states about the work

`Container.readWorkTags(mayFetch)` answers what a file states about the work it
carries, in the one shape of `container/work-tags.js`: title, series, season,
episode, episode title, year, genres, description, external ids, track and
chapter titles, and whether it carries a cover. Each container reads its own
format: Matroska `Info/Title`, the `Tags` that name no particular track, edition,
chapter or attachment (`matroska-work-tags.js`, by `TargetTypeValue` level),
`Chapters` and the attachment named `cover.*`; MP4 the iTunes item list,
QuickTime metadata keys and user data text inside the `moov` it already holds
(`mp4-work-tags.js`); AVI `LIST INFO` before `movi`. An episode is recognised by
the numbers the file states, never by a name. The container does not decide
whether a title is a release name; the server's identification does.

`mayFetch` is `edgesOf` in `ContainerOrchestrator`: the pieces that hold the
file's first and last bytes, which opening a file fetches anyway for its hash
and its head. A read elsewhere uses only bytes already held; when they are not,
that element is left out and `outsideEdges` says so, and the reading is not kept
so a later ask can read it. A read inside the edges that has not arrived throws
`BytesUnavailable` like any other read. `readCover` returns the image's bytes,
typed by their signature and bounded by `MAX_COVER_BYTES`.

## Verification

Fragmented MP4 reads native fragment sample tables and preserves each payload
address, decode clock and composition clock. MPEG audio codec identification
uses the first addressed frame header. Regular MP4 reserves the full declared
packet table before expansion. Video cadence is read from sample timing when
codec settings omit it. Source intervals use exact retained cut times rather
than rounded playlist boundaries.

Parser and lifecycle tests use fake byte readers and fake torrent boundaries.
Synthetic media tests use local lavfi sources and pipes, compare declared packet
addresses and timestamps, and decode admitted stdin input. A real torrent must
never start on the development machine; real playback acceptance runs only on
the Home Assistant host.
