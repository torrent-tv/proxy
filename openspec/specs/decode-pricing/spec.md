# decode-pricing Specification

## Purpose
What decoding a source is priced at: the codec family's measured terms, the picture's own facts and rate,
and what the log says priced it.

## Requirements

### Requirement: A decode is priced with the terms of the source's own codec family

`decodeSpeedFor` SHALL price a source through `decodeCostOf`, with the terms of the family
`decodeFamilyOf` names when the decode model has that family, and with the H.264 terms otherwise.
The offer, the per-output prediction, the admission, and the size and the preset chosen when an
output is opened SHALL all take the decode
price from it, unless the decode was measured on the file itself. Where a speed was
seen alone on this host on comparable material, the price of a preset is held to it, and the
admission takes it in place of the predicted speed.

#### Scenario: 10-bit HEVC

- **WHEN** the model has `h264` `0.004004 × Mpx/s + 0.009605 × Mbit/s` and `hevc10`
  `0.007772 × Mpx/s + 0.036821 × Mbit/s`, and the source is 10-bit HEVC of 1920x1080 at 24000/1001
  fps and 5 Mbit/s
- **THEN** its decode costs 0.5705 s per second of film, not 0.2471

#### Scenario: A codec or a family that was not measured

- **WHEN** the source's codec is `div3`, or it is `hevc` and the model has no `hevc` family
- **THEN** it is priced with the H.264 terms

#### Scenario: An output is opened

- **WHEN** an output of a 10-bit HEVC file is opened, and its size or preset at the `hevc10` price
  differs from the one at the H.264 price
- **THEN** it gets the one of the `hevc10` price

### Requirement: A session's file states the same decode facts as the first offer

The planner SHALL give the media info a session learns from the same `width`, `height`, `fps`,
`bitrateKbps`, `videoBitrateKbps`, `audioTracks`, `codec` and `bitDepth` as the media info of the
offer.

#### Scenario: A session of a 10-bit HEVC file

- **WHEN** a plan of a 10-bit HEVC file is built and a `SourceFile` learns the cached media info
- **THEN** `SourceFile.decode` has `codec` `hevc` and `bitDepth` 10, and `contentOf` of the file
  names the same codec and depth

### Requirement: An observed speed applies only to a source of the same size and picture rate

`contentOf` SHALL state the `megapixelsPerSecond` of `SourceFile.decode`, and a content without it
SHALL be neither filed nor compared. `LocalObservations.slowestAloneSpeed` SHALL take only readings
whose `megapixelsPerSecond` equals the content's, beside the codec, the depth, the size and the
bitrate it already compares. A speed SHALL NOT be filed when the picture's rate is only bounded by
the whole file's (`PICTURE_RATE_SOURCE.FILE_BOUND`), since the reading would then count as made on
heavier material than it was.

#### Scenario: A 30 fps reading and a 60 fps film

- **WHEN** a 10-bit HEVC 1080p film of 30 fps was encoded to 426x240 at 30 fps, and a film of the same
  codec, size and bitrate and 60 fps is priced for the same output
- **THEN** its admission cost is the one it has with no reading, and the same holds with the two films
  exchanged

#### Scenario: A file whose soundtrack states no rate

- **WHEN** an encode of a file whose picture rate is the file's bound ends with a measured speed
- **THEN** no speed is filed, and its output rates are filed as before

### Requirement: A decode is priced on the picture's own rate

`sourceDecodeCharacteristics` SHALL take `megabitsPerSecond` from `sourcePictureRate`, and
`missingDecodeInputs` SHALL name `bitrate` exactly when that is null.

#### Scenario: The track states its rate

- **WHEN** a file of 8570 kbit/s has a picture track of 7603 kbit/s
- **THEN** its decode is priced at 7.603 Mbit/s

#### Scenario: Only the file's rate is known

- **WHEN** neither the picture track nor a soundtrack states a rate
- **THEN** its decode is priced at the whole file's rate

### Requirement: An AVI picture states no sample depth from its bitmap header

`AviContainer.readTracks` SHALL give a video track `bitDepth` null: `biBitCount` counts the bits of
a pixel, not of a sample.

#### Scenario: An XviD AVI

- **WHEN** an AVI's `XVID` track has `biBitCount` 24
- **THEN** the track's `bitDepth` is null

### Requirement: The encode-choice line names the family that priced the decode

When the startup model priced the decode, the encode-choice line SHALL say, after
`priced from the startup model at <x> Mpx/s and <y> Mbit/s`, `; decode family <family> for <codec>`
followed by ` <depth>-bit` when the depth is known. `<family>` is the one whose terms were used. A
source with no codec name is written `unnamed codec`. The codec name is escaped for a log line, since
the file states it.

#### Scenario: An XviD source

- **WHEN** the model has an `mpeg4` family and prices an `mpeg4` source of unknown depth
- **THEN** the line has `; decode family mpeg4 for mpeg4;`
