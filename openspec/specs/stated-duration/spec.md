# stated-duration Specification

## Purpose

The length a file states is countable or the file is not read, a length stated as unknown is taken from the
packets, and every piece of a film has a segment name.

## Requirements

### Requirement: A file's times are countable in microseconds

The start, the length and the end a container gives a file SHALL each be at most
2^53 microseconds in size. A file that states more SHALL get the answer of a file
that cannot be read, and the log SHALL name the stated length and start, the
largest countable time and the size of the file.

#### Scenario: A length past the countable range
- **WHEN** a container of any format gives a length above 2^53 microseconds
- **THEN** its media information ends as `media-read-failed`, no grid and no
  priority map is made, and the plan answers that it cannot be retried

#### Scenario: A length at the end of the countable range
- **WHEN** a container gives a length of 2^53 microseconds or less
- **THEN** the length is used as stated

### Requirement: An unknown length is read from the packets

A length stated as unknown SHALL be treated as absent, and an absent length SHALL
be taken from the complete packet index where the index holds timed packets.

#### Scenario: An MP4 header of all ones
- **WHEN** the movie header of an MP4 states a duration of all ones, or zero, and
  the file holds its samples in whole tables or in fragments
- **THEN** the length is the end of its longest track less the film's start

#### Scenario: A Matroska length that is not finite
- **WHEN** a Matroska file states a length that is not a finite number
- **THEN** the length is read as for a Matroska file that states none

### Requirement: Every piece of a film has a segment name

A cut grid SHALL have no more pieces than the segment format has names. Where
the film's length holds the asked length more times than there are names, the
pieces SHALL be longer by a whole number of times, and the log SHALL name the stated length, the pieces needed at
the asked length, the pieces made and their length.

#### Scenario: A film the names are enough for
- **WHEN** a film's length holds the asked length no more times than there are
  names, and its keyframes do not make more pieces than that
- **THEN** its boundaries and source times are the same as without the limit

#### Scenario: A recording of seven days
- **WHEN** a film of 604 800 s is cut at 4 s with 100 000 names
- **THEN** it has 75 600 pieces of 8 s, and each can be asked for by its name

#### Scenario: Keyframes closer than a piece
- **WHEN** keyframes are up to the allowed 0.05 s closer than a piece and the
  film needs more pieces than there are names
- **THEN** the grid has no more pieces than names
