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

### Requirement: No piece is shorter than a step because the film ends

An even cut grid SHALL have a cut at 0 and at each multiple of its step that is at least a step before the film's end, to
within 0.001 s, and no other cut before the end. The last piece SHALL hold the rest of the film. A film shorter than a step
SHALL be one piece.

#### Scenario: The sound ends just after the picture (AC-F3.1)
- **GIVEN** a re-encoded film of 120.029 s whose picture ends at 120 s
- **WHEN** it is cut at 4 s
- **THEN** it has 30 pieces, and the last one is from 116 s to 120.029 s

#### Scenario: A whole number of pieces (AC-F3.2)
- **WHEN** a film of 120 s, of 120.001 s or of 119.9995 s is cut at 4 s
- **THEN** it has 30 pieces, and the last one starts at 116 s

#### Scenario: A film shorter than two pieces (AC-F3.2)
- **WHEN** a film of 0.5 s, of 4 s or of 7.9 s is cut at 4 s
- **THEN** it is one piece from 0 to its end

#### Scenario: Any length (AC-F3.3)
- **WHEN** a film longer than a step is cut on an even grid
- **THEN** the last piece is at least a step long, less 0.001 s, and shorter than two steps, and every other piece is one step
  long

#### Scenario: The playlists of the picture and of the sound (AC-F3.4)
- **GIVEN** a re-encoded film of 120.029 s with a soundtrack
- **WHEN** the playlists of both are asked for
- **THEN** each lists 30 pieces, and the lengths of each add up to 120.029 s

### Requirement: Pieces cut by an earlier rule are not reused

An output cut on the even grid SHALL be named by a key that no output cut by the earlier rule has. A kept output whose key has
the earlier name SHALL be removed when the proxy starts.

#### Scenario: A start after the update (AC-F3.7)
- **GIVEN** kept outputs with `grid=even`, `grid=steps` and `grid=kf` in their keys
- **WHEN** the proxy starts
- **THEN** the first is removed and the log names it, and the other two are adopted
