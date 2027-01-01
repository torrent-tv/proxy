# Tasks: price a decode by codec

Parent: torrent-tv/meta#540. Branch `fix/ttv-540-decode-family`. Code anchors are proxy `bd098058`.
One atomic commit: code, tests, documents, this change archived and one changeset for
`@torrent-tv/proxy`. The contract package does not change.

## Acceptance criteria

| AC | criterion | check |
| --- | --- | --- |
| AC-1 | `decodeSpeedFor`, `EncodeCost.loadForCandidate`, `EncodeCost.chooseEncodeBudget`, `QualityOffer.predictOfferedHeights` and the choice of an output's size and preset when it is opened (`services/encode/OutputOpening.js`, `services/encode/quality/output-format.js`) price a source with its own family's terms; the two sources of the proposal's table cost 0.5705 and 0.0179 s per second | `price-decode-by-codec.test.js` |
| AC-2 | the planner's cached media info, learned by a `SourceFile`, gives `decode` the codec and depth of the track for `hevc` 10-bit, `mpeg4`, `mpeg2video` and `av1`; `LocalObservations` keeps a speed of such a file and gives it back | `price-decode-by-codec.test.js` |
| AC-3 | the decode is priced on the track's rate, else the file's minus the sound's, else the file's; a track rate without a file rate prices it; with neither, `bitrate` is named missing | `price-decode-by-codec.test.js`, `unpriced-decode.test.js` |
| AC-4 | `div3`, `msmpeg4v3`, an empty codec and a family missing from the model are priced with the H.264 terms | `price-decode-by-codec.test.js` |
| AC-5 | the encode-choice line names the family used, the codec and the known depth, also for a fallback to `h264`; a control character of a codec name is escaped; its earlier text is unchanged | `price-decode-by-codec.test.js`, `picture-rate-log.test.js` |
| AC-6 | an AVI track with `biBitCount` 24 has `bitDepth` null | `price-decode-by-codec.test.js` |
| AC-7 | on the Home Assistant host an XviD AVI is priced as `mpeg4` and a 10-bit HEVC file as `hevc10`, each at its picture's rate | section 4 |
| AC-8 | a speed observed on a source prices only a source of the same codec, depth, size and picture rate, and none is filed for a picture whose rate is only bounded by the file's | `price-decode-by-codec.test.js`, `local-encoding-data.test.js` |

## 1. Tests (test writer)

- [x] 1.1 New `test/no-torrent/price-decode-by-codec.test.js`, AC-1 to AC-6. Media info comes from
  `createPlaybackPlanner` with a fake `readDeclarations` (as `playback-declarations.test.js`), never
  from an object written by hand: that is what hid the lost codec. AVI bytes are built in the test.
  New tests are marked `todo` with the AC id.
- [x] 1.2 `picture-rate-prices-decode.test.js`: `mediaInfoOf` says it is what a session reads back,
  but adds `codec` by hand, which the planner did not. Take the object from the planner.
- [x] 1.3 No existing assertion states the wrong price. `decode-cost.test.js` starts the bundled
  ffmpeg on a calibration clip, so it runs in `Checks`, not on the owner's Mac.
- [x] 1.4 Mutation checks of the new and changed tests.

## 2. Code (implementer)

- [x] 2.1 `services/encode/decode-cost-fit.js`: `pricedFamilyOf`, used by `decodeCostOf`.
- [x] 2.2 `services/encode/hwaccel.js`: `decodeSpeedFor` through `decodeCostOf`; stale comments.
- [x] 2.3 `services/media/playback-planner.js`: one object of picture facts for both uses.
- [x] 2.4 `services/media/SourceFile.js`: the picture's rate in `missingDecodeInputs` and
  `sourceDecodeCharacteristics`.
- [x] 2.5 `services/media/container/AviContainer.js`: `bitDepth: null`.
- [x] 2.6 `services/encode/quality/EncodeCost.js`: the log line.
- [x] 2.8 `services/encode/LocalObservations.js` and `services/server/wire-outputs.js`: the picture rate of an
  observed speed; `docs/encode-architecture.md` where it says what comparable material is.
- [x] 2.9 Sentences the change makes false: `docs/logs.md` ("every other codec being priced as H.264"),
  `services/media/playback-declarations.js` ("The measured whole-file average prices decoding"), and
  `assets/calibration/NOTICE.md` (AV1 has a set of clips).
- [x] 2.7 `docs/logs.md` ("Picture rate and decode pricing lines") and
  `docs/container-architecture.md` (what decoding is priced on).

## 3. Pass/fail command

From the worktree:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/price-decode-by-codec.test.js test/no-torrent/picture-rate-prices-decode.test.js test/no-torrent/picture-rate-log.test.js test/no-torrent/unpriced-decode.test.js test/no-torrent/source-file.test.js test/no-torrent/playback-declarations.test.js test/no-torrent/decode-cost-fit.test.js test/no-torrent/codec-names-pinned.test.js test/no-torrent/codec-names-mpeg4-family.test.js test/no-torrent/local-encoding-data.test.js`

The full suite, `decode-cost.test.js` included, is the pull request's `Checks`.

## 4. Field check (AC-7)

Skill `ha-field-check`, with the released proxy. The add-on's restart clears the decode costs measured
on files, so the first choice of each file is priced from the model.

- [ ] 4.1 Open `Frankenstein.rus.LostFilm.TV.avi.torrent`, muted. In the proxy log, its first
  `encode choice:` line has `priced from the startup model at` and `; decode family mpeg4 for mpeg4;`,
  and its `Mbit/s` equals the `picture=<n>kbps` of the opening line divided by 1000, to two decimals.
- [ ] 4.2 Open `Moana__Moana_2016_UHDBDRip_1080p_HEVC_10_bit_HD.torrent`, muted, and choose a height
  below the source's, so the picture is re-encoded. Its plan line starts its codecs with `hevc/`, and
  its first `encode choice:` line has `; decode family hevc10 for hevc 10-bit;`.
- [ ] 4.3 Record both lines, the plan lines and the `hwaccel: <family> decode cost =` lines of the
  same start on the issue.
