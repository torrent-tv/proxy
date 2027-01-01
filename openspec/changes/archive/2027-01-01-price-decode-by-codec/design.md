# Design: price a decode by codec

Code anchors are proxy `bd098058`.

## One owner per fact

| fact | owner | readers |
| --- | --- | --- |
| codec, bit depth, size, rates of the picture | `playback-planner.js`, one object | the offer (`mediaInfoForOffer`), the session (`mediaInfoCache`) |
| the picture's own rate | `sourcePictureRate` (`SourceFile.js`) | the link, the decode price |
| which family's terms price a source | `decode-cost-fit.js` | `decodeCostOf`, the encode-choice line |
| the price | `decodeCostOf` | `decodeSpeedFor`, and through it every path below |

## Paths to a price

All of them end in `predictedRealtimeSpeed` -> `decodeSpeedFor`, so the formula changes in one place.

| path | source description |
| --- | --- |
| first offer, `QualityOffer.predictOfferedHeights` (`QualityOffer.js:317`) | `mediaInfoForOffer`: has `codec` |
| live offer (`QualityOffer.js:243`) | `SourceFile.decode`: codec lost |
| per-output prediction (`EncodeCost.js:115`, `:184`) | `SourceFile.decode`: codec lost |
| committed cost and admission (`EncodeCost.js:422`) | `SourceFile.decode`: codec lost |
| format and preset choice (`OutputOpening.js:583`, `output-format.js:148`, `:157`, `EncodeCost.js:1320`) | `SourceFile.decode`: codec lost |
| observation key, `contentOf` (`LocalObservations.js:460`) | `SourceFile.decode`: codec lost |

`observedDecodeCostSec` (the decode measured on this file) still wins over the model.

## Changes

1. `decode-cost-fit.js`: export `pricedFamilyOf(model, source)`: `decodeFamilyOf(source)` when
   `model.families` has it, otherwise `"h264"`. `decodeCostOf` takes its terms by it, and the
   top-level terms when the model has no `families`.
2. `hwaccel.js`, `decodeSpeedFor`: keep the input checks; the cost is `decodeCostOf(model, source)`.
   Correct the comments that say the clips are H.264 only and that AV1 has no set.
3. `playback-planner.js`: one constant holds `width`, `height`, `fps`, `bitrateKbps`,
   `videoBitrateKbps`, `audioTracks`, `codec`, `bitDepth`, and is spread into `mediaInfoForOffer` and
   into the `mediaInfoCache` entry. `videoCodec` stays in the entry: it answers which tracks the
   output carries.
4. `SourceFile.js`: `missingDecodeInputs` names `bitrate` when `sourcePictureBitrateKbps` is null;
   `sourceDecodeCharacteristics` takes `megabitsPerSecond` from it. `SourceFile.megabitsPerSecond`
   stays the whole file's rate: it prices reading the file.
5. `AviContainer.js:321`: `bitDepth: null`.
6. `EncodeCost.js:1337`: after `... Mbit/s` the line continues
   `; decode family <family> for <codec>[ <depth>-bit]`; an empty codec is written `unnamed codec`.
   The text before it is unchanged.

## Rates

`sourcePictureRate` gives, in order: the track's own rate; the file's rate minus every soundtrack's;
the whole file's rate. The last is an upper bound, so the price errs high by the sound's share. The
opening line already names which one was used (`picture=<n>kbps (<source>)`, `OutputOpening.js:632`).

## Codecs without a measurement

AVI FOURCCs outside `MPEG4_FOURCCS` come back lower-cased (`codec-names.js:25-29`), so DivX 3 is
`div3`, never `msmpeg4v3`. Both have no family and are priced as H.264. No measurement of this host
supports another price, so none is chosen; the log line says `decode family h264 for div3`.

## Effect on stored observations

With a codec, `LocalObservations` starts to keep speeds and the offer and the committed cost start to
use them (`EncodeCost.js:196`, `:395`), as `LocalObservations` was written to do. No stored speed
exists, so none was filed under the whole file's rate and no migration is needed.

## Alternatives rejected

- Read `videoCodec` in `sourceDecodeCharacteristics`: two hand-written lists of the same facts stay,
  which is the cause of defect 2.
- A multiplier per codec: a chosen coefficient beside a measurement that exists.

## Test plan

### Scope and risk

Files the change touches and the tests that cover each:

| file | tests |
| --- | --- |
| `services/encode/hwaccel.js`, `services/encode/decode-cost-fit.js` | `price-decode-by-codec.test.js`, `decode-cost-fit.test.js` |
| `services/media/playback-planner.js` | `price-decode-by-codec.test.js`, `picture-rate-prices-decode.test.js`, `playback-declarations.test.js`, `picture-rate-log.test.js` |
| `services/media/SourceFile.js` | `price-decode-by-codec.test.js`, `unpriced-decode.test.js`, `source-file.test.js` |
| `services/media/container/AviContainer.js` | `price-decode-by-codec.test.js` |
| `services/encode/quality/EncodeCost.js` | `price-decode-by-codec.test.js`, `picture-rate-log.test.js` |
| `services/encode/LocalObservations.js` | `price-decode-by-codec.test.js`, `local-encoding-data.test.js`, `atomic-json.test.js`, `state-dir-resolved-once.test.js` |
| `services/server/wire-outputs.js` | `price-decode-by-codec.test.js` |

Out of scope: `QualityOffer.js`, `OutputOpening.js` and `output-format.js` do not change; the tests
above run through them. `decode-cost.test.js` starts the bundled ffmpeg and runs in `Checks` only. Torrent startup is not touched.

Depth: the price and the session's media facts decide what a viewer is offered and admitted, so each case below is covered
for them; the log line and the AVI depth get the positive cases and the fallbacks.

### Levels and command

Unit and integration, `node:test`, no ffmpeg and no torrent: the command of `tasks.md` section 3. AC-1 to AC-6 are checked
there, AC-8 too; AC-7 is the field check of `tasks.md` section 4.

The decode terms of the tests are the ones the Home Assistant host measured on 2027-01-01 17:41:49 UTC
(`/data/host-calibration.json`, `decodeCost`, `measuredAt` 1798825309516), every family; they give the proposal's 0.2471,
0.5705, 0.0398 and 0.0179 s per second.

### Cases

| AC | positive | negative and boundary |
| --- | --- | --- |
| AC-1 | the two sources through `decodeSpeedFor`; `hevc`, `hevc10`, `mpeg4`, `mpeg2`, `av1` through the admission; first offer, live offer, output prediction, preset price and preset choice; the preset of an output opened through the real `OutputOpening`, with its size left to the machine and with an exact size | an H.264 source costs what it did; a learned or measured decode wins over the model |
| AC-2 | `hevc` 10-bit, `mpeg4`, `mpeg2video`, `av1`; the facts of the session equal those of the offer; a speed is kept and returned | `videoCodec` and `audioCodec` stay in the session's media info |
| AC-3 | track rate; file minus sound; track rate with no file rate | a soundtrack with no rate; only the file's rate; neither rate; reading the file stays on the file's rate |
| AC-4 | `div3` from AVI bytes | `msmpeg4v3`, empty codec, model without the family, 10-bit AV1, model with no families, no model, no pixel rate, bad bitrate, zero cost |
| AC-5 | `mpeg4`, `hevc10`, `h264` with depth | each fallback, `unnamed codec`; no family when decoding was measured or is unpriced; a codec name with a line break stays on one line, escaped |
| AC-6 | XviD with `biBitCount` 24 | an AVI HEVC track is priced as 8-bit `hevc` |
| AC-8 | a reading of the same picture rate counts in the admission; a file whose track states its rate files the speed through the wiring of `wireOutputs` | 30 fps reading and 60 fps film, and the two exchanged; a content or a stored record without `megapixelsPerSecond`; a picture rate bounded by the file's files no speed and still files the output rates |

Not covered: `decodeSpeedFor` inside `decideOutputFormat`, the same function the cases above call.

### Expected failures before the code

Each marked test fails under the command of section 3: the H.264 price instead of the family's (AC-1), an empty codec in the
session (AC-2), the whole file's rate or a missing bitrate (AC-3), no family in the line (AC-5), a depth of 24 (AC-6). AC-4
states what does not change, so its tests pass already. AC-8: a reading applies to a film of another picture rate, a content
without one is filed and compared, a speed is filed for a bounded picture rate, and `contentOf` states no
`megapixelsPerSecond`. Its positive cases pass already where the session's facts carry the codec.
