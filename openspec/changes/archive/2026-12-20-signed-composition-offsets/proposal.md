# Proposal: Every MP4 `ctts` offset is read signed, through one reader

Issue: torrent-tv/meta#504. Research: `research/mov-ctts-negative-offsets-2026-12-20.md` in meta.

## Why

On 2026-12-16 the viewer opened "Your A Mother Fuck3r.mov" (torrent `409faa30`) and it never played: the
copy run of the video track ended with `Error submitting a packet to the muxer: Not yet implemented in
FFmpeg, patches welcome`, `encode-run failed #0..#0 ... code 176`, and `init.mp4` answered 500.

The proxy reads a `ctts` entry as unsigned when the box is version 0 (`Mp4Container.js`,
`packetIndexFromMoov` through `sampleRunReader`; `firstPresentedSeconds`; `readCompositionOffsets`;
`mp4-chapters.js`). QuickTime files store signed offsets in version 0, and ffmpeg's mov demuxer reads
every `ctts` offset as signed for either version (`libavformat/mov.c:3767-3768`). A frame stored ahead of
its display order has a negative offset (for example -512 at timescale 12800); read unsigned it is 4294966784
ticks, so the packet written into the Matroska pipe gets a `pts` about 2^32 ticks late while its `dts`
stays near the real time. ffmpeg 8.1.3 `libavformat/movenc.c:6779-6783` refuses a packet whose `dts - pts`
does not fit in int32 with `AVERROR_PATCHWELCOME` (`pts/dts pair unsupported`).

Measured on a synthetic file with the version byte of a version 1 `ctts` set to 0 (research note): through
the proxy's reader and Matroska writer the B-frame `pts` is 335544.36 s instead of 0.04 s; ffmpeg 8.1.3
exits 176; ffmpeg 6.0 (ffmpeg-static) exits 0 but writes segment #0 only.

## What changes

- One function owns the reading of a `ctts` entry: `(sample count, offset)`, the offset read as a signed
  32-bit integer for version 0 and version 1; a version above 1 is refused as today.
- The packet index (`pts`), `firstPresentedSeconds` (the start of the timeline, `trackStarts`), the
  keyframe times (`readCompositionOffsets`) and the chapter times (`mp4-chapters.js`) use it. `stts` keeps
  `sampleRunReader`.
- The proxy logs once per track a version-0 `ctts` that holds a negative offset, with the file, the
  smallest offset and the timescale (the field evidence for the check on the Home Assistant host).
- A changeset: QuickTime films whose frames are stored ahead of their display order play again.

## Out of scope

- The viewer-facing error text when an output cannot be made (server change
  `terminal-output-failure-message`).
- The ffmpeg version installed by the add-on image.
- Other `.mov` failures not caused by a `ctts` offset.
