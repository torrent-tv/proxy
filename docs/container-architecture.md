# Container and track architecture

The media layer owns statements about one source file: container declarations,
tracks, packet byte addresses, presentation and decode times, random-access
positions and subtitle text. Torrent identity, download demand and viewer state
are supplied by callers; container and track classes do not import torrent code.

## Source declarations and indexing

`ContainerFactory` reads exact signature bytes and selects Matroska, MP4, AVI,
MPEG-PS or ASF. A file none of them takes is searched for the first packet of a
transport stream (`mpeg-ts-start.js`): ten packets in a row of 188, 192 or 204
bytes, with a sync position among the first 65,536 bytes. The search reads on from
the signature bytes, at most 67,377 bytes and at most a portion a read;
`MpegTsContainer` reads from the byte found. Other formats use `FfprobeContainer`
when a strict probe reader is supplied. A sidecar audio file uses the same container classes as an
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
does not is read again from further back. One read of a window is at most a
portion (`portionBytes`, the torrent's piece length): whole packets where they
fit, and otherwise a portion from the field that is needed, the payloads passed
over. A file whose packets differ in length,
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

For classic MP4, `classicTrackClock` in `Mp4Container.js` reads a track's edit list
into the one clock of its sync samples and packets, and `secondsOf` in `SampleRuns.js`
maps the ticks of both to movie time with it. It subtracts the media start from composition ticks,
divides by the track timescale and adds the leading empty duration in movie seconds.
This keeps each interior copy cut exactly on its packet's presentation time.
Without a movie timescale the sync reader can apply only the media start. The
packet index rejects an empty edit in that case.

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
when no stream states a length.

A length stated as unknown is read as absent: an MP4 `mvhd` duration of all ones
(ISO/IEC 14496-12, 8.2.2) and a Matroska `Duration` that is not a finite number.
An absent length comes from the complete packet index; an MP4 with whole sample
tables takes the latest end of its enabled video and audio tracks, less its
start. The start, the length and the end that a container gives are each held to
2^53 microseconds, up to which whole microseconds are exact in a double
(`media/countable-times.js`). `ContainerOrchestrator` checks them at the
statement `media-info`, which every container answers, and a file past the bound
is one that cannot be read (torrent-tv/meta#588).

An MPEG video picture without its own timestamp
is placed by `temporal_reference`, which restarts with every group of pictures;
a new group begins where the last picture shown ended. Additional demuxers supply packet
addresses, PTS/DTS, lengths and SHA-256 hashes; admission verifies that addressed
source bytes match demuxed payloads.

A record whose format states no duration lasts until the next distinct
presentation time; the latest one, until the container's declared duration. The
ASF and Matroska readers then mark the track's end as not stated
(`PacketIndex.endNotStated`), and the last piece's input carries no
`sourceEndSeconds` for it: the completeness judge holds a last piece only to an
end the track's own records state, a record's duration or the track's default
one. Field 2026-12-21: the last WMA Pro packets of a WMV state no duration, the
container declares 3164.243 s, the sound ends 0.064 s earlier, and the last piece
was refused (torrent-tv/meta#239).

A video track's picture rate is a fact its container reader writes once, on the
`VideoTrack`, with where it came from (`fpsSource`); everything else reads it through
`playbackDeclarations` and keeps no copy (torrent-tv/meta#520). Decoding is priced on it
(`sourceDecodeCharacteristics`), on the picture's size, its own rate (`sourcePictureRate`: the track's rate, else the
file's minus the soundtracks', else the file's) and the codec family and depth (`decodeCostOf`); the planner states
these facts once for the offer and for the session (torrent-tv/meta#540). Every video
track the proxy can play has a frame rate, so no re-encode is refused for one:
`missingDecodeInputs` names only `size` and `bitrate`. The order of sources is a statement first, the most exact first, then a
measurement, the cheapest first; a file that states its rate costs no byte more than
before:

1. `codec header`: the decoder's own statement of the pictures it produces. It also
   avoids the per-field `DefaultDuration` below.
2. `container header`: the container's per-frame duration or frame table.
3. `frame count`: frames over a duration the file states for the whole track.
4. `frame timestamps`: the frames' own times, from the bytes the reader already reads to
   open the file (the first Clusters, the first fragment).
5. `frame count` from the complete packet index: exact, but it needs every byte of the
   file, so it is last. `readPlaybackDeclarations` reads that index when the picture
   still has no rate or the file states no duration (one read serves both) and logs
   which (`docs/logs.md`, "Picture rate and decode pricing lines").

`ffprobe` is the source name of the `ffprobe` reader, which does not say which of
FFmpeg's sources it used.

| Reader, codec | Sources in order |
| --- | --- |
| Matroska H.264/HEVC | SPS/VPS VUI with a fixed rate; `DefaultDuration`; `Tags` statistics; first Cluster timestamps; complete index |
| Matroska `V_MPEG1`, `V_MPEG2` | sequence header in `CodecPrivate`; then as above |
| Matroska `V_AV1` | sequence header `timing_info` in `CodecPrivate` (`av1C`); then as above |
| Matroska `V_MPEG4/ISO/SP`, `/ASP`, `/AP` | VOL `fixed_vop_rate` in `CodecPrivate`; then as above |
| Matroska `V_MS/VFW/FOURCC` of `WVC1` | VC-1 advanced sequence header after the `BITMAPINFOHEADER`; then as above |
| Matroska, any other video codec | `DefaultDuration`; `Tags` statistics; first Cluster timestamps; complete index |
| MP4, progressive | `avcC`/`hvcC`; `av1C` `timing_info`; `esds` VOL of `mp4v`; `stts` sample count over duration (`container header`) |
| MP4, fragmented | the same codec headers; `mdhd` timescale over the `trex` `default_sample_duration`; the first fragment's samples over the sum of their durations |
| AVI | stream header `dwRate / dwScale`; no other source: AVI times every frame by it |
| ASF | extended stream properties' average frame duration; complete index |
| MPEG-PS, MPEG-TS, MPEG-1/2 | sequence header (every one has it) |
| MPEG-PS, MPEG-TS, H.264/HEVC | SPS with a fixed rate; complete index |
| read through `ffprobe` | `r_frame_rate`, then `avg_frame_rate`; complete index |

A codec rate that disagrees with `DefaultDuration` wins: it is the decoder's own
statement of the frames it produces. A codec header that is absent, invalid or truncated
states no rate and does not fail the track table. `DefaultDuration` is nanoseconds per
frame (RFC 9559); a file that writes it per field states twice the frame rate, and
decoding is then priced at twice the frames.

**Codec headers** (`av1-configuration.js`, `vc1-configuration.js`,
`mpeg4-picture-timing.js`). AV1 `timing_info` (AV1 specification §5.5.1, §5.5.3) states a
rate only with `equal_picture_interval` 1: `time_scale / (num_units_in_display_tick ×
(num_ticks_per_picture_minus_1 + 1))`. MPEG-4 Part 2 states `vop_time_increment_resolution /
fixed_vop_time_increment` with `fixed_vop_rate` 1 (ISO/IEC 14496-2 §6.2.3). VC-1 states
`FRAMERATEEXP` `(EXP + 1) / 32` or `FRAMERATENR × 1000 / FRAMERATEDR` for NR 1 to 7 and DR 1 to 2
(field order and tables as FFmpeg `libavcodec/vc1.c`, `vc1data.c`).

**Matroska statistics.** mkvmerge's per-track `Tags` give `NUMBER_OF_FRAMES` and
`DURATION` (`HH:MM:SS.fffffffff`) beside `BPS`; the rate is frames over seconds when both are
positive. The `Tags` element is read today for `BPS`, so no byte more is read.

**Matroska timestamps** (`picture-rate.js`, `rateFromPresentationTimes`). Block timestamps are
presentation times stored in decode order (RFC 9559, Block timestamp), so B-pictures make them
non-monotonic and a window read in decode order lacks the pictures of its last anchor that are shown
before it. `readMediaInfo` reads every block header of the picture in the first Cluster, and in the
following Clusters while fewer than `2G + 2` distinct times are held (`G` 0 for `V_VP8`, `V_VP9`, `V_AV1`,
the configuration's `reorderDepth` for H.264/HEVC, 1 otherwise). The estimator sorts the distinct
times; `base` is the lower median of the steps; each step counts the larger of `round(step / base)`
and the frames of the block at its start; the rate is those intervals over the span. The smallest step is
not used: rounding to ticks makes it short. Precision is below one tick over the span; a variable rate
reads as its mean; a hold counts as the frames it spans. A damaged Cluster (a header that overruns, an
unknown-size element other than the Cluster, a block before the `Timestamp`, a block with no complete
header) gives no times and the read ends with no rate: the complete index then states it. A block byte
that has not arrived throws `BytesUnavailable` and keeps nothing.

**Fragmented MP4.** A sample's duration is the step to the next sample's decode time, so the samples of the
first fragment over the sum of their durations is exact. A first fragment that cannot be read leaves the
rate null and does not fail the track table; the packet index reads it again and refuses with its own reason.

**Complete index.** The rate is the picture's frames over the span from its first frame's start to its last
frame's end (`PacketIndex.frameCountOf`, `boundsOf`). The H.264/HEVC elementary index closes its last access
unit with the decode step before it when neither a rate nor a clock tick is declared.

**Where no timing exists.** The plan can end without a rate only for a file whose picture has no timed frame,
each refused before a rate is asked: AVI with `dwScale` or `dwRate` 0 (`AVI stream time base is invalid`);
MPEG-TS and MPEG-PS `mpeg4` video (`elementary-index-unavailable:mpeg4`); an MPEG-TS or MPEG-PS H.264/HEVC
access unit with neither a PES time stamp nor declared timing; a fragmented MP4 with no `trex` for the track;
a video track with no frame in the whole file (`media-picture-timing-unavailable`); MPEG-TS and MPEG-PS HEVC
coded as a field sequence, whose final access unit's timing is not declared, with or without a rate.

## Memory ownership

`IndexMemory` admits binary packet payload and address blocks before allocation.
Retained MP4 moov bytes and ASF, AVI and Matroska declaration ranges use the same
machine budget. Concurrent retained declaration reads share one owned buffer.
Temporary presentation-time sorting reserves its allocation and releases it
when the calculation ends. Retiring a source disposes all registered owners.

The readers of an MP4's `moov` take its numbers through one view of its bytes
(`mp4-movie-bytes.js`), which refuses a number past the last byte held with the
reader's own statement: a `moov` cut short is a damaged file, not an unexpected error.

An MP4 states its samples in runs, and they are kept and read as runs: a stated
count costs neither work nor memory. `mp4-sample-table.js` is the one reader of the
sample table. It checks each count against the entries held, the other tables and the
file, and an error about a count states both numbers. The samples of a picture or sound
track together state at most the bytes of the file, in its tables or over all its
fragments; samples that share bytes within that bound are read. A refused file keeps no
record table. `SampleRuns` is the
record table of an MP4 track, for sample tables and fragments alike: 48 bytes a run,
where a run is consecutive samples of one duration, size and composition offset
that adjoin in the file. A sample's times and place are computed when asked for.
Where the file states every size, each sample is a run and has four bytes of its own in
the `moov`. Subtitle samples are views of the same tables. The keyframe times of a
fragmented picture are the one list with an element per stated sample: its memory
is admitted before it is built, and the thread is given back between its parts.

Progressive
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
(`PacketRecordsChain`). A video-copy walk uses the minimum presentation time
of its last `reorderDepth + 1` records as its half-open coverage frontier.
It stops once that frontier covers the requested end and the exact closing
sync is known, or once the frontier passes the end and proves that a missing
sync cannot still arrive. A marked final piece without that sync walks to the
track's end instead. The returned copy index states that actual frontier, not
just the requested end; joining readings preserves the same proof across
parts. Each packet table retains only its active exact closing-sync search.
For the same active cut, the closing-sync search resumes at appended records.
Changing the searched cut or truncating the table invalidates the search, and
disposing or replacing the table cannot carry the proof to another table. A
packet table's blocks start at 4 KiB and double to 64 KiB. AVI walks RIFF lists and indexed or sequential
media chunks, including AVIX continuations. An AVI with an `idx1` or OpenDML
index is not reassembled: `avi-index.js` holds its packet addresses in typed
arrays and FFmpeg reads the original file (`docs/download-architecture.md`).
As FFmpeg does, the first RIFF's `idx1` is looked for only when the file states
no OpenDML index: finding it reads the chunk after `movi`, where the first RIFF
ends, which a cold start fetches as a piece of its own.
The child indexes of an OpenDML index are chunks of the file, so those of all
streams share no byte; a super index that names the same bytes twice is a
damaged index, refused before a child is read, and the packets listed are at
most what the children's bytes carry.

An OpenDML index is used from its first parts (a part is one child index;
torrent-tv/meta#503). `AviIndex` holds, for each picture and sound stream, the
parts read from the first one on, with no gap, and answers an interval once they
cover it. Until then it names together, in one `BytesUnavailable` of several
ranges, the parts missing up to that interval; ranges with less than a torrent
piece between them are joined. A part is checked and its memory reserved before
its table is kept, at most 1 MiB of parts and 256 reads are in flight at a time,
with the event loop left between two such groups, and a damaged part
refuses only the intervals that need it or a later one. The sound's packet table
grows with the parts. All parts still missing are named only by the download
map's reading of a segment that is not urgent
(`docs/download-architecture.md`). Parts of a stream that is neither picture nor
sound are not read. The keyframe table of such a file is answered without times
and as not copyable, from the headers, so its picture is re-encoded. An AVI with
such an index and more than 100 streams is refused: the number in a chunk's name
has two digits.
Packet indexes retain physical
ranges separately from presentation order and decode order.

Reading packets takes work in proportion to what is read
(`openspec/specs/packet-reading/spec.md`): where a file may state any number of
tracks, one is found by a map from its number, a packet or fragment that throws
restores only what it changed, and pictures and stamps that wait are held in a
`Queue`. A reader that stops once an interval can be read asks
`PacketIndex.kindFor` after each packet: the `kind` `inputFor` would answer, with
no packets built. `inputFor` itself answers with the ranges and the count of the
interval, taken from the table. A gap of at most `RANGE_COST_BYTES`
(`utils/byte-ranges.js`), what a separate range costs in memory, is inside a range there,
whatever the pieces of the torrent; `RangeUnion` joins them as they are read, holding no
list of one for each packet. Each packet keeps its own ranges. Its `packets`
is a view of the table (`PacketExcerpt`): the first and the last place in it, and each
packet made when it is asked for, by its place, in turn or by runs; no list of them is
built. The view reads the table as it stood when the interval was planned (`snapshot`,
which copies no byte), so a table let go of meanwhile is still read; the one later change
it sees is a duration or a decoder dependency settled since. An interval of picture or sound with more
packets than bytes reads the same bytes again and is refused as
`packets-exceed-their-bytes`.

## Download demand and encoder input

1. `SourcePreparation` registers a selecting viewer before output preparation
   and requests metadata and selected-track intervals.
2. `DownloadMaps` publishes resolved source ranges and their priorities. Only
   the shared demand schedules torrent bytes; reading does not create a private
   read window or speculative download.
3. `PacketIndex.inputFor` selects the required packets, video decode start,
   reordering and audio decoder preparation. AAC includes a preceding frame;
   MP3 includes a preceding synthesis frame and its byte-reservoir dependencies.
   Copy mode does not add transcoder preparation. A copied video interval is
   the half-open decode-order slice between the first exact sync records at
   its source presentation cuts, not the packets selected by presentation time.
   Both its packets and its byte ranges come from that slice. A reordered
   packet before the closing sync belongs to this interval even if it presents
   past the cut; distinct packets with the same presentation time keep their
   own positions. Adjacent copies meet at the same sync record. The index must
   cover the interval; a missing sync that can still arrive means a wait, and
   a proved non-sync cut is refused. Coverage also settles an absent opening
   sync: a copy interval without presentation packets or a decode start is
   terminal rather than asking the same covered reader for more packets.
   A completed index can serve the remaining packets when the interval reaches
   the source end, including a marked final
   piece whose declared end differs from the indexed end by floating point.
   An exact closing sync at or before the opening sync in decode order is
   refused even for a marked final piece (torrent-tv/meta#239, #604).
4. `EncodeInputs` resolves the same indexed ranges used by download demand.
   `AdmittedInput` reserves their bytes, the gaps inside them included, or the bytes of
   the packets together where those are more because packets share bytes (each is given to
   the encoder in full), `RANGE_COST_BYTES` for each range of each source, and 17 bytes for each picture of a copied track, for the records its
   piece may be proved by (`docs/encode-architecture.md`), and reads them before ffmpeg starts. It goes through the packets once, giving
   the thread back between parts: each packet's address is checked, and packet
   hashes, track declarations and exact timing participate in input identity.
5. `MatroskaInput` writes the admitted packets with their declarations and
   timestamps through stdin, reading each track one packet ahead. PCM that
   Matroska states in another byte form is converted as each packet is written, in
   parts of whole samples and at most 64 KiB, each written before the next is made;
   the source bytes are not modified. A packet that the input just before already
   held is passed over: both are stretches of one table in one order, so it is
   known by its place in the earlier one. A subsequent complete interval can append; an
   unavailable interval closes input. ffmpeg does not read a torrent URL or
   wait for source bytes inside an encode run.

ffmpeg produces media and performs machine capability and cost measurements.
ffprobe additionally supplies strict declarations and packet facts for formats
without a native reader. Neither operation establishes independent download
priority. Metadata activity is excluded from learned torrent CPU cost.

Neither program chooses among all its formats for the bytes of a torrent file.
Where the container is known it names its reader (`demuxer` of its source
ranges, `avi` or `matroska`), and `buildOriginalCommand` puts `-f <demuxer>`
before each `-i`; an input that names none is not run. Where it is not known,
`ffprobe` finds the format by content and reads it only when it is in
`services/media/ffprobe-formats.js` (`-format_whitelist`); the file's name and
extension are not consulted. A file of another format is one that cannot be
read (`docs/logs.md`, "Where a file of another format is refused").

## Subtitles

`SubtitleOrchestrator` uses the shared container track and packet declarations.
Selected text subtitle packets request the source ranges that hold them, gaps of at
most `RANGE_COST_BYTES` included, through viewer
preparation. Held payloads are decoded by their container and handed to
`TrackCues`, which merges them with what the walk finds: a line has one number,
and one whose end a later read states is written over under it. SubRip, ASS,
WebVTT and MP4 text framing retain their declared times and text.

A chosen embedded subtitle is read in windows that start where its viewer
stands. A window reaches two segments of the asked length, or one such segment
past the end of the piece the viewer is in when that is later
(`preparationInterval`). The window is calculated once, for the place last
reported when the packet read is made, and the packets and the lines are both read
in exactly that window (`PreparationReads.inspect`). A read counts while its window holds its viewer
(`SourcePreparation.#windowHoldsViewer`): they stand no more than
`PLAYER_SEEK_TOLERANCE_SECONDS` before its start, and it reaches one segment past
the end of the piece they are in, or past them where no piece is known. The
position is not compared exactly, because the page reports the place of a seek
again in microseconds. While the window holds, nothing is read again; the next
one is read when it no longer does, and a report that puts the viewer in another
piece starts the preparation, also where the priority map is the same. Where the
piece ends is asked of the published table of the outputs the viewer takes
(`OutputTimes.pieceEndAt`, `pieceEndFor`): an output with long pieces that appears
after the first window has a longer one read though the viewer has not moved.

The packets of an embedded Matroska subtitle are read from the clusters of the
lines shown in the asked stretch, where the Cues state the track's lines
(`MatroskaContainer.#clustersOfLines`): they were read to their end with every
entry understood, the track has an entry, and every entry of it carries its
time, a `CueDuration` above 0 and a place from the first cluster to the end of
the Segment. The walk starts at the earliest of these clusters, of all the
subtitle tracks asked for together, and ends once it has passed the track's last
one. With no line in the stretch no cluster is read and the answer has no
packets.

A track the Cues do not state is read from the first cluster until a line at or
past the end of the stretch, and the tracks asked for with it start there too.
So is a track once a block of it without a duration of its own was read, since
such a line ends with the next one, and a stretch whose walk would start at a
place where no Cluster starts: the walk finds that out there, and inside a
stretch already read the Clusters its walk entered tell it (`#clusterStarts`).
`ContainerOrchestrator` logs once per track that its Cues are not used, and why
(`docs/logs.md`).

A line that whole Cues leave out, or place in another cluster than its own, is
not among the packets this read gets. `SubtitleWalk` meets it once its cluster
is held for the picture, and `TrackCues` adds it to the lines of the track then,
without a line that both reads found standing twice. FFmpeg
(`mkv_assemble_cues`, n7.1) and mkvmerge write an entry for every subtitle
line.

The cues of an MP4 text track are read by the runs of its table and the ranges held,
and each sample gives a cue at its own time, also where several point at one stored
text. A track whose samples are more than twice the bytes they cover, or end past the file,
is refused alone (`refuseRepeatedText`), before a byte of it is read: it stays in the
list and gives no cues, and the film and its other subtitles are answered.
`ContainerOrchestrator` logs it once per track (`docs/logs.md`). Twice is chosen: a
muxer may store an empty or a repeated line once. A pending cue read is what the interval's
runs state less the packets already read (`SubtitleOrchestrator.cueWorkOf`).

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

Numbering-only chapter recognition consumes the label, mark and number in
sequence, without overlapping whitespace searches. Container text readers
share `container-text.js` for removing terminal NUL padding while preserving
interior text. Both operations have linear worst-case cost in the decoded
text length; the existing presentation limits remain unchanged.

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
uses the first addressed frame header. Regular MP4 reserves the memory of all its
runs before the first is kept. Video cadence is read from sample timing when
codec settings omit it. Source intervals use exact retained cut times rather
than rounded playlist boundaries.

Parser and lifecycle tests use fake byte readers and fake torrent boundaries.
Synthetic media tests use local lavfi sources and pipes, compare declared packet
addresses and timestamps, and decode admitted stdin input. A real torrent must
never start on the development machine; real playback acceptance runs only on
the Home Assistant host.
