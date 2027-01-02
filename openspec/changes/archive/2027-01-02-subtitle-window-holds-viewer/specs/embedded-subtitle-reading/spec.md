## ADDED Requirements

### Requirement: A read of a chosen subtitle counts while its window holds the viewer

A read of a chosen embedded subtitle SHALL be accepted, and the subtitle SHALL count as read by it, while its viewer stands
no more than `PLAYER_SEEK_TOLERANCE_SECONDS` before the window's start and the window reaches one segment of the asked length
past the end of the piece the viewer is in, or past the viewer where no piece is known. A pass of the preparation SHALL NOT
read again what such a window holds. A report that puts the viewer in another piece SHALL start the preparation again.

#### Scenario: The page reports the place in microseconds (AC-F2.1)
- **GIVEN** a seek to 54.03999999999999 s, for which the subtitle has been read
- **WHEN** the page reports 54.039999 s
- **THEN** the subtitle counts as read, and the next pass reads nothing

#### Scenario: The report comes while the read runs (AC-F2.2)
- **GIVEN** the same seek, and a read that has not ended
- **WHEN** the page reports 54.039999 s and the read ends after that
- **THEN** its result is taken and the subtitle counts as read

#### Scenario: Further on in the same piece (AC-F2.3)
- **GIVEN** pieces of 4 s and a window read from 56.5 s
- **WHEN** the viewer is reported at 59.2 s
- **THEN** the subtitle counts as read

#### Scenario: The next piece (AC-F2.4)
- **GIVEN** the same window
- **WHEN** the viewer is reported at 60.1 s
- **THEN** the subtitle does not count as read, and a window from 60.1 s is read

#### Scenario: Back before the window (AC-F2.5)
- **GIVEN** a window read from 58 s
- **WHEN** the viewer seeks to 57 s
- **THEN** the subtitle does not count as read until a window from 57 s is read

#### Scenario: Over a cut inside one second (AC-F2.6)
- **GIVEN** a cut at 10.385 s and a waiting viewer at 10.2 s
- **WHEN** a report puts them at 10.4 s
- **THEN** the preparation is started again, though the priority map is the same

### Requirement: The packets and the lines of a chosen subtitle are read in one window

The window of a read of a chosen embedded subtitle SHALL be calculated once, for the place last reported when the packet read
is made. The packets and the lines SHALL both be read in exactly that window.

#### Scenario: The picture has played since the last report (AC-F2.9)
- **GIVEN** pieces of 4 s and a viewer reported at 56.1 s whose picture has played 1.4 s since
- **WHEN** the subtitle is read
- **THEN** the packets and the lines are read from 56.1 s to 64.1 s
- **AND** after a seek back to 56.2 s the subtitle counts as read, and the lines from there are present

#### Scenario: A report between the two reads (AC-F2.10)
- **GIVEN** a packet read of 56.1 s to 64.1 s that has not ended
- **WHEN** the viewer is reported at 57.6 s, and the packet read ends
- **THEN** the lines are read from 56.1 s to 64.1 s
