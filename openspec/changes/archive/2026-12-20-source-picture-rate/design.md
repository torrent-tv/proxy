# Design: source picture rate and the unpriced decode

## Principle

One owner per fact (`../AGENTS.md`, "Engineering judgement"). A video track's picture rate is a
fact the container states about itself; its owner is the container reader, which writes it once on
the `VideoTrack` (`services/media/tracks/VideoTrack.js:31`). Everything else reads it through
`playbackDeclarations` and the media info; nothing keeps a copy. Each reader takes the rate from the
most exact statement the file makes, the codec's own first, then the container's, as the MP4 reader
already does (`Mp4Container.js:867`: configuration, then `stts`).

Whether a re-encode can be priced is one answer, `canSustainOutput` (`hwaccel.js:1298`); the format
choice, the offer and the admission all read it. Unknown capacity is not capacity: the rule the
function already applies to a calibrated host with no qualified mode (`hwaccel.js:1317-1322`).

## Picture rate, per reader

| Reader | Rate, most exact first | Change |
| --- | --- | --- |
| Matroska | H.264/HEVC configuration (`h264Configuration`, `hevcConfiguration`); MPEG-1/2 sequence header in `CodecPrivate` (`mpegVideoConfiguration`); `1 / DefaultDuration` | the last two are new |
| MP4, progressive | H.264/HEVC configuration; `stts` sample count over duration (`videoSampleRate`) | none |
| MP4, fragmented | H.264/HEVC configuration; `mdhd timescale / trex default_sample_duration` | the last is new |
| AVI | stream header `dwRate / dwScale` (`AviContainer.js:318`) | none |
| ASF | extended stream properties' average frame duration (`AsfContainer.js:155`) | none |
| MPEG-PS, MPEG-TS, MPEG-1/2 | sequence header (`MpegPsContainer.js:107`, `MpegTsContainer.js:142-147`) | none |
| MPEG-PS, MPEG-TS, H.264/HEVC | SPS with a fixed rate (`h264-elementary-index.js:90`, `hevc-elementary-index.js:70`) | none (no container rate exists) |
| ffprobe reader | `r_frame_rate` (`FfprobeContainer.js:84`) | none |

### Matroska

In `readTracks`, after `trackFrom` (`MatroskaContainer.js:655`), for a track of type `video`:

1. H.264/HEVC: as today (`:658-666`); the configuration's `fps` when it states one.
2. `V_MPEG1` or `V_MPEG2` with `codecPrivateB64`: `mpegVideoConfiguration(bytes)?.fps`. A
   `CodecPrivate` with no sequence start code answers null; one that throws (invalid or truncated,
   `mpeg-video-configuration.js:7-12`) gives no rate from it and does not fail the track table.
3. Otherwise `fields.defaultDurationSeconds > 0`: `1 / fields.defaultDurationSeconds`.
4. Otherwise null.

A codec rate that disagrees with `DefaultDuration` wins: it is the decoder's own statement of the
frames it produces, which is what decoding is priced on and what the output rate is chosen from
(`chooseOutputFps`, `services/encode/args.js:54`). The one function that answers steps 1-4 lives in
`MatroskaContainer.js` next to `trackFrom`; the H.264/HEVC branch keeps setting width, height, bit
depth and reorder depth as today. Audio and subtitle tracks get no rate.

### Fragmented MP4

`readTracks` builds the `VideoTrack` with `fps: configuration?.fps ?? videoSampleRate(...)`
(`Mp4Container.js:867`). When that is null and the movie has an `mvex` whose `trex` for this track
id has `default_sample_duration > 0`, the rate is `mdhd timescale / default_sample_duration`. The
`trex` reading is the one `fragmentTracks` already does (`:1027-1032`); it moves into one function
both call. A `trex` duration of 0 gives null (the durations are then only in the fragments).

## The unpriced decode

`SourceFile.js` gains `missingDecodeInputs(mediaInfo)`: the names, in this order, of `size` (width
or height not greater than 0) and `bitrate`, each not stated (`frame rate` was named here until
`picture-rate-from-timing`: every video track now has a rate). `sourceDecodeCharacteristics`
returns null when that list is not empty, and for a declaration with no rate.

`canSustainOutput`: where it answers `{ speed: null, sustainable: true }` for a calibrated host
whose decode is not priced and has no observation (`hwaccel.js:1331-1335`), it answers
`{ speed: null, sustainable: false, unpriced: <reason> }`:

- no decode model: `this machine has no measurement of decoding`;
- no source characteristics: `the source's decoding cost is unknown: it states no <names>`, the
  names joined with `, ` (the caller passes them; see below).

`benchmark` null (not calibrated) keeps `{ speed: null, sustainable: true }`; an empty benchmark
keeps `{ speed: null, sustainable: false }`; an observation (`observedDecodeCostSec`) prices the
decode as today.

`canSustainOutput` receives the missing names as a new optional parameter `missingDecode` (array of
strings), passed by `decideOutputFormat` from `source.missingDecode`, which `OutputOpening` fills
with `file.missingDecode` (a `SourceFile` getter over `missingDecodeInputs(this.media)`: the
encoding component may not import `SourceFile.js`, `biome.json` `noRestrictedImports`).
`EncodeCost.#speedOnThisMachine` and `#benchmarkSpeedOf` pass none: they read only `speed`, which is
null in the unpriced case either way. `chooseEncodeBudget` takes `missingDecode` for the reason of
the encode-choice line. With no names given, the reason ends at
`the source's decoding cost is unknown`.

`decideOutputFormat`: `machineCan` (`output-format.js:168-179`) keeps the `unpriced` reason of the
first refusal; when no size is admitted the refusal (`:312-319`) takes it as `reason`, before the
generic `this machine has not shown it can re-encode ...`, with `bound: "machine"` as today. A
machine admission refusal (`machineRefusal`) still wins when the admission was asked.

What the viewer gets: unchanged for every source the admission can price, and for every unpriced
source (refused before and after, `OUTPUT_NO_CAPACITY`, `OutputOpening.js:614-620`); the refusal now
names the missing fact. No path that played before is refused now, because the admission refuses a
re-encode whose decode is not priced on every path (`EncodeCost.js:605-606`; `#pictureCostOf` and
`LocalObservations.js:461-464` both need `file.decode`).

## Log lines

- Plan line (`playback-planner.js:661-664`): after the codecs, ` picture <w>x<h> at <fps> fps`
  (`fps` with three decimals) and, after `picture-rate-from-timing`, ` (<fpsSource>)`; ` picture <w>x<h>`
  for a declaration with no rate; nothing when no video track is declared. The line moves after `videoFacts` (`:668`) is computed; its text before the
  codecs is unchanged.
- Encode-choice line (`EncodeCost.js:1302-1305`): `decoding from the startup model` becomes
  `decoding priced from the startup model at <Mpx/s> Mpx/s and <Mbit/s> Mbit/s` (two decimals, from
  `source`) when the source is priced by the model, and `decoding unpriced: <reason>` when it is not
  (the `unpriced` reason of the answer). The measured case is unchanged.
- Refusal line (`OutputOpening.js:613-616`): unchanged in form; its reason is the new one.

## Limits

- `DefaultDuration` is "nanoseconds per frame" (RFC 9559, `DefaultDuration`). A file that writes it
  per field (interlaced content stored one field per block) states twice the frame rate: decoding is
  then priced at twice the frames (a heavier price), and the output rate is capped at 30
  (`MAX_OUTPUT_FPS`, `args.js:34`). Where the codec states its own rate (H.264/HEVC with a fixed
  rate, MPEG-1/2 with a sequence header in `CodecPrivate`) that rate wins and the limit does not
  apply.
- A Matroska file with no codec rate and no `DefaultDuration`, and a fragmented MP4 with no `trex`
  default, keep a null rate and are refused with the reason above.

## Assumption

Laputa's video track states `DefaultDuration` or carries a sequence header in `CodecPrivate`. Not
measured: the file is not on the Home Assistant host now (`find / -iname '*laputa*'` in the add-on
container, 2026-12-19 20:44 UTC, found nothing), and nothing on this Mac may download it. The field
check (task 3.2) read `picture 720x480 at 29.970 fps` (2026-12-19 21:56 UTC), which settled it. A file
that states no rate is covered by the change `picture-rate-from-timing`, which takes the rate from frame
timing; no frame rate is missing from a priced decode after it.
