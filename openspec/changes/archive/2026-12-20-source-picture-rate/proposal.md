# Proposal: Every video track states its picture rate where its file does; an unpriced decode is refused with its reason

Issue: torrent-tv/meta#520. Code anchors are proxy `fa8e6a4d`.

## Why

On 2026-12-19 at 12:36:09.038 and 12:37:04.950 UTC the Home Assistant proxy 2.108.15 refused
"Laputa_the_Castle_in_the_Sky.mkv" (plan line `mpeg2video/ac3`, source 720x480, picture
7603 kbps) on an idle machine: `no output suits this viewer — the output has no measured encoding
cost`, offer `480p=n/a 360p=n/a 240p=n/a`, encode choice `360x240 ultrafast=unpriced`
(`logs/meta-259-field-20261219T123700Z/proxy-window.log` lines 322-340 on the owner's Mac). The
same host had measured an MPEG-2 decode model at start (`mpeg2 decode cost = 0.001439 × Mpx/s +
0.005817 × Mbit/s`, `logs/meta-259-diag-addon-start-20261219/proxy-tail.log` line 7473).

The chain, each step read in code:

1. `EncodeAdmission.#assessCandidate` (`services/encode/EncodeAdmission.js:247-248`) refuses a
   candidate whose `costSec` is null.
2. `EncodeCost.#loadOfSession` (`services/encode/quality/EncodeCost.js:605-606`) gives null when
   `#pictureCostOf` is 0: `observedAloneSpeed` needs `file.decode`
   (`services/encode/LocalObservations.js:461-464`) and `#benchmarkSpeedOf` (`EncodeCost.js:411`)
   gets `speed: null` from `canSustainOutput` (`services/encode/hwaccel.js:1331-1335`) because the
   decode is not priced (`isDecodePriced`, `hwaccel.js:1710`).
3. `SourceFile.decode` (`services/media/SourceFile.js:242`) is null because
   `sourceDecodeCharacteristics` (`SourceFile.js:46-52`) needs a frame rate and `media.fps` is null.
4. `media.fps` is the first usable video track's `fps` (`services/media/playback-declarations.js:46`,
   `services/media/playback-planner.js:668-669`).
5. `MatroskaContainer.readTracks` (`services/media/container/MatroskaContainer.js:658-665`) sets
   `fps` only for `V_MPEG4/ISO/AVC` and `V_MPEGH/ISO/HEVC`, from their codec configuration. The
   track's `DefaultDuration` is read (`:1490`) and kept only as `defaultDurationSeconds` (`:667`).
   Measured on `fa8e6a4d` with byte-built Matroska files (720x480 video, `DefaultDuration`
   41708333 ns): `V_MPEG2` with and without a sequence header in `CodecPrivate`, `V_VP9` and
   `V_MPEG4/ISO/ASP` all read `fps` null and `sourceDecodeCharacteristics` null.

Root cause: the Matroska reader has no codec-independent reading of a video track's picture rate.
It reads the rate only from an H.264 or HEVC configuration, and ignores both the container's own
per-frame duration (`DefaultDuration`) and the MPEG-1/2 sequence header the MPEG-PS and MPEG-TS
readers already parse (`mpeg-video-configuration.js`). The MP4 reader has the codec-independent
reading (`stts`, `Mp4Container.js:867`, `:1003`) except for a fragmented file, whose `stts` is
empty: there the moov's own per-sample default (`trex` `default_sample_duration`, read at
`Mp4Container.js:1027-1032`) is not used for the rate.

A second inconsistency turned the missing rate into a misleading refusal. `canSustainOutput`
answers `sustainable: true` for a calibrated host when the decode is not priced
(`hwaccel.js:1331-1335`), so `decideOutputFormat` (`services/encode/quality/output-format.js:168-179`)
picks an output; the admission then refuses that output on every path, because every price of a
re-encode needs the decode term (steps 1-2). The viewer gets the same refusal either way, but its
reason names an encoding cost instead of the missing source fact, and the encode-choice line says
`decoding from the startup model` (`EncodeCost.js:1303`) while nothing was priced.

## What changes

- `MatroskaContainer.readTracks` gives every video track a picture rate where the file states one:
  the codec configuration's rate (H.264/HEVC as today; MPEG-1/2 from the sequence header in
  `CodecPrivate`, read by `mpegVideoConfiguration`), otherwise `1 / DefaultDuration`, otherwise null.
- `Mp4Container.readTracks` gives a fragmented file's video track `mdhd timescale /
  trex default_sample_duration` when the configuration states no rate, `stts` has no samples and
  the default is greater than 0.
- `SourceFile.js` names which decode input a source lacks (`missingDecodeInputs`), the one rule
  `sourceDecodeCharacteristics` also uses.
- `canSustainOutput` answers not sustainable, with the reason, when a calibrated host cannot price
  the decode and has no observation of it. `decideOutputFormat` refuses with that reason. A host
  with no calibration at all stays unjudged, as today.
- The plan line states the picture's size and rate, and the encode-choice line states how decoding
  was priced or why it was not.

## Out of scope

- A source that states no rate anywhere (no codec rate, no `DefaultDuration`, a fragmented MP4 with
  no `trex` default): it is refused with the new reason. Reading the rate from the first blocks'
  time stamps, or measuring the decode of the file's own first packets, is a separate decision for
  the owner.
- MPEG-TS and the H.264/HEVC branch of MPEG-PS: no container rate exists there; an SPS without a
  fixed rate leaves the rate null, as today.
- A `DefaultDuration` written per field (design, "Limits").
