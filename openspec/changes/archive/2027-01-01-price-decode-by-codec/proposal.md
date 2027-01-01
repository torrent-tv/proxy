# Proposal: a source's decode is priced by its own codec family and its picture's own rate

Issue: torrent-tv/meta#540. Code anchors are proxy `bd098058`.

## Why

At start the proxy measures what decoding costs on its machine, separately for six codec families
(`services/encode/hwaccel.js`, `CALIBRATION_SETS`). Every source is nevertheless priced with the
H.264 terms. Three defects, each read in code:

1. `decodeSpeedFor` (`hwaccel.js:1239-1254`), the only function production prices a decode with,
   computes the cost from the model's top-level terms, which are the H.264 fit
   (`decodeCostModelFrom`, `hwaccel.js:527-529`). `decodeCostOf`
   (`services/encode/decode-cost-fit.js:367`), which picks the family, is called only by tests.
2. A session's file does not know its codec. The planner writes the picture's facts twice, by hand:
   `mediaInfoForOffer` has `codec` (`services/media/playback-planner.js:775`), the cached media info
   a session learns from has only `videoCodec` (`:793-818`; `server.js:467-470`;
   `services/encode/OutputOpening.js:260`). `sourceDecodeCharacteristics` reads `codec`
   (`services/media/SourceFile.js:82`), so `SourceFile.decode.codec` is `""` in every session, and
   `decodeFamilyOf` answers `h264`. Correcting defect 1 alone would change the first offer and
   leave the session, its preset and its admission at the H.264 price.
   The same empty codec makes `LocalObservations` refuse every speed it is given
   (`services/encode/LocalObservations.js:242`, `:402`): `/data/local-observations.json` on the Home
   Assistant host held 0 speed readings beside 118 rate readings on 2027-01-01.
3. The decode is priced on the whole file's rate (`SourceFile.js:77`, `:81`), while the fit was made
   on clips read by their video stream's rate (`hwaccel.js:578`, `services/media/ffmpeg-banner.js`).

Price per second of film from the calibration of 2027-01-01 17:41:49 UTC (proxy 2.123.10):

| source | H.264 terms (today) | own family | ratio |
| --- | --- | --- | --- |
| HEVC 10-bit 1920x1080, 23.976 fps, 5 Mbit/s | 0.2471 s | 0.5705 s | 2.31 times dearer |
| MPEG-4 (XviD) 720x400, 25 fps, 1.14 Mbit/s | 0.0398 s | 0.0179 s | 2.23 times cheaper |

Too low a price offers a quality the machine cannot hold; too high a price refuses one it can.

## What changes

- `decodeSpeedFor` prices through `decodeCostOf`.
- The planner states the picture's decode facts once and uses that object for both the offer and the
  cached media info.
- The decode is priced on `sourcePictureRate`, the rate the link is already asked about.
- The AVI reader no longer states `biBitCount` (bits per pixel of the decoded bitmap, 24) as the
  bits of one sample; an AVI HEVC track would be priced as 10-bit by it.
- The encode-choice line names the family that priced the source.

## Out of scope

- Calibration clips for DivX 3, WMV, VC-1, MPEG-1 and 10-bit AV1. They stay priced as H.264.
- The bit depth of AV1, which the MP4 and Matroska readers do not state.
- Decoding beside other work, and the calibration itself.
