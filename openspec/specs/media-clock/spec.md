# media-clock Specification

## Purpose
One rule says where the media of a piece lies on the clock on which the page reports what it holds. The page owns its offset, a piece owns its presentation time, and the shared init is read by the browser alone.

## Requirements

### Requirement: A piece lies on the page's clock at its own presentation time plus the page's offset

The forecast SHALL place a read piece at the presentation time its own bytes state (`tfdt`, composition offset and its own edit list) plus the
`timestampOffset` the page states for that track, or 0 while it states none. `servedMediaRanges` SHALL NOT read the shared init. Media before 0 on the page's clock is not held.

#### Scenario: A seek to a cut with only the piece before it held
- **GIVEN** the scene: a film of 5031.25 s, pieces #0 (0 to 10.417 s) and #478 to #482 with edges at 4979.167, 4989.583, 5000, 5010.417, 5020.833 and 5031.25 s, all made
- **AND** one picture frame of 42 ms, a picture init whose edit has a media time of 42 ms, 7,700,000 bytes a picture piece, a link of 20 Mbit/s, a reserve of 4 s, a near window of 120 s
- **AND** the page holding 41.667 to 177.083 s and 4989.583 to 5000 s, its offset 0, and position 5000
- **WHEN** the forecast runs, with the page naming #480 as the fragment it loads and with it naming none
- **THEN** `reason` is `minimum-safe-delay` and `delaySeconds` is 3.079997

#### Scenario: Seeks beside the cut
- **GIVEN** the scene and no fragment named by the page
- **WHEN** the position is 4999.9, 5000.02 and 4995
- **THEN** `delaySeconds` is 2.979997, 3.08 and 0, the last with `ready` true

#### Scenario: Sound
- **GIVEN** the scene at 5000 with a soundtrack at 48,000 ticks a second whose init has a media time of 1024, its pieces at the same cuts less 1024 ticks, of
  169,000 bytes, the page holding its sound from 32.481 to 187.492 s and from 4989.562 to 4999.978666 s
- **WHEN** the forecast runs
- **THEN** `reason` is `minimum-safe-delay` and `delaySeconds` is 3.2152
- **AND** the soundtrack's piece #479 lies at 4989.561667 to 4999.978667 s

#### Scenario: Picture and sound in one piece
- **GIVEN** two pieces cut at 10.417 s that hold picture and sound from 0 to 20.833 s, and an init with a media time of 42 ms for the picture and 1024 ticks of 48,000 for the sound
- **WHEN** their media is placed
- **THEN** the first ends and the second starts at 10.417 s

#### Scenario: The start of a film
- **GIVEN** a film of 31.25 s with cuts at 10.417 and 20.833 s, the same init, position 0 and the page holding 0 to 10.417 s
- **WHEN** the forecast runs
- **THEN** `bufferedSeconds` is 10.417

#### Scenario: The first picture is later than the film's zero
- **GIVEN** a first piece whose own bytes state its first picture at 1992 ticks of 24,000 (an empty edit of 83 ms, a media time of 2000)
- **WHEN** its media is placed
- **THEN** it starts at 1992 ticks

#### Scenario: The page moves its clock
- **GIVEN** the scene with an offset of -0.5 s, the page holding 4989.083 to 4999.5 s and position 4999.5
- **WHEN** the forecast runs
- **THEN** `reason` is `minimum-safe-delay` and `delaySeconds` is 3.079997

#### Scenario: A real hole
- **GIVEN** the scene at 5000 with the media of #480 starting at 5000.1 s
- **WHEN** the forecast runs
- **THEN** `reason` is `media-continuity-unavailable` and `discontinuity` names #480, 5000.000003 and 5000.1
- **AND** with #480 whole and the media of #481 starting at 5010.617 s it names #481, 5010.417 and 5010.617

### Requirement: The readiness line shows both clocks of a track

Each track of the `playback readiness` line SHALL carry `clock: { playerOffsetSeconds, segment, placedEndSeconds, pageEndSeconds }`: the offset the page stated or null, and the
read piece and the reported range of that track whose ends lie nearest to each other, in seconds on the page's clock, to the microsecond. The last three are null without a read piece or a range.
The answer to the page SHALL NOT carry `clock`.

#### Scenario: The two ends agree
- **GIVEN** the scene at 5000
- **WHEN** the line is written
- **THEN** the picture's `clock` is `{ playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 }`

#### Scenario: The page has stated nothing yet
- **GIVEN** a viewer whose page has reported no ranges and no offset
- **WHEN** the line is written
- **THEN** all four fields are null

### Requirement: The ranges all tracks of a piece hold are found in one pass

`servedMediaRanges` SHALL answer the parts of the piece's timeline that every track holds, in the least common multiple of
their timescales, in the order of time, each with the smallest `frame` of the ranges it lies in. It SHALL find them by one walk
along the ranges of the tracks: its work SHALL follow the number of ranges, not the number of pairs of them.

The ranges of each track given to it ascend, and each begins after the one before it ends.

#### Scenario: Ranges of different clocks
- **GIVEN** tracks with different timescales
- **WHEN** their common ranges are found
- **THEN** the ranges, their order and their frames are those of the intersection of every range of one track with every range of the next

#### Scenario: Ranges that only touch
- **WHEN** a range of one track ends where a range of another begins
- **THEN** no range stands for the two

#### Scenario: A track without media
- **WHEN** one track holds no range
- **THEN** no range is common

#### Scenario: Many ranges
- **WHEN** two tracks hold 2000 ranges each
- **THEN** no step of the reading runs once for each pair of them
