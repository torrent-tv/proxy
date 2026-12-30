# Media clock

## ADDED Requirements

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
