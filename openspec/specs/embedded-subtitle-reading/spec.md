# embedded-subtitle-reading Specification

## Purpose
The packets of an embedded subtitle for a stretch of the film are read from the clusters that hold its lines, where the file's own index
states them, so that a seek does not wait for the file to be read from where the last read stopped. A file whose index does not state the
lines is read as before.

## Requirements

### Requirement: An embedded subtitle is read from the place it is asked for

Where the Cues of a Matroska file state every entry of a subtitle track with its duration, the packets of that track for a stretch of the
film SHALL be read from the clusters of the lines shown in that stretch, and no cluster before the first or after the last of them SHALL
be asked for.

#### Scenario: A seek far ahead of what was read (AC8)
- **GIVEN** such a file, of whose subtitle the first stretch has been read
- **WHEN** a stretch far ahead is asked for
- **THEN** the packets are those of its lines, and no byte of a cluster between the two is asked for

#### Scenario: A line that began earlier is still shown (AC8)
- **GIVEN** a line that begins several clusters before the stretch and ends inside it
- **THEN** it is among the packets, and the read starts at its cluster

#### Scenario: A line that ended at the start of the stretch (AC8)
- **GIVEN** a line that ends exactly where the stretch begins, and a later line that is shown in the stretch
- **WHEN** the stretch is asked for
- **THEN** the read starts at the cluster of the later line, and the earlier one is not among the packets

#### Scenario: A silence follows the stretch (AC8)
- **GIVEN** no line begins for a long time after the stretch
- **THEN** the answer comes without a cluster after its last line being asked for

#### Scenario: No line in the stretch (AC8)
- **GIVEN** such a file, and a stretch in which none of the subtitle's lines is shown
- **WHEN** the stretch is asked for
- **THEN** the answer is a result with no packets, and no cluster is asked for

#### Scenario: Back to a place before (AC8)
- **GIVEN** the stretch far ahead has been read
- **WHEN** a stretch between it and the first is asked for, and then the far one again
- **THEN** the packets of each are those of its lines, each once, and the far one asks for no byte again

### Requirement: A subtitle the index does not state is read as before

The packets SHALL be read from the first cluster on where the file has no Cues, where the Cues could not be read to their end or hold an
entry that cannot be understood, where they have no entry of the subtitle track, where an entry of it carries no time, no duration, a
duration of 0 or no place, or names a place outside the clusters, where no cluster starts at the place the read would start at, and
where a block of the track carries no duration of its own. The log SHALL say once per track that its index is not used, and why.

#### Scenario: An entry without a duration (AC8)
- **GIVEN** a line that begins before the stretch and is still shown in it, and an index one of whose entries of the track has no duration
- **THEN** the line is among the packets

#### Scenario: An entry that names a place outside the clusters (AC8)
- **GIVEN** an index one of whose entries of the track names a place before the first cluster or past the end of the Segment
- **THEN** the packets of the stretch are those of its lines, read from the first cluster on

#### Scenario: An entry that names a place inside a cluster (AC8)
- **GIVEN** an index whose first entry of a line shown in the stretch names a place where no cluster starts
- **THEN** the packets of the stretch are those of its lines, read from the first cluster on, and a later request for another stretch is
  answered rightly too

#### Scenario: A wrong entry that names a place already read (AC8)
- **GIVEN** a stretch that has been read, and a line of another stretch whose entry names a place inside a cluster of the first one
- **WHEN** the stretch of that line is asked for
- **THEN** the line is among the packets, as it is when nothing was read before

#### Scenario: Cues that are damaged part of the way (AC8)
- **GIVEN** Cues one of whose entries cannot be read, so the ones after it are not known
- **WHEN** a stretch with a line stated after the damage is asked for
- **THEN** the line is among the packets, read from the first cluster on

#### Scenario: An entry grown over the next one (AC8)
- **GIVEN** Cues in which the size of one entry covers the whole of the entry after it
- **WHEN** the stretch of the line stated by the covered entry is asked for
- **THEN** the line is among the packets, read from the first cluster on, and the log names the reason

#### Scenario: An entry without a time or a place (AC8)
- **GIVEN** an entry of the track that carries no `CueTime`, or no `CueClusterPosition`
- **WHEN** the stretch of its line is asked for
- **THEN** the line is among the packets, read from the first cluster on

#### Scenario: A line without an end of its own (AC8)
- **GIVEN** a line whose entry carries a duration of 0, or whose block carries no duration, and which is shown until the next line begins
- **WHEN** a stretch between the two is asked for, and consecutive stretches from one to the other
- **THEN** the line is among the packets of each stretch it is shown in, with the end it has when the file is read from its first
  cluster on, and is published once; where the entry of such a block states an end before the stretch, this holds once the block has
  been read

#### Scenario: The log names the refused index (AC8)
- **GIVEN** a file whose index of the track is not used, for any of these reasons but the absence of Cues
- **WHEN** several stretches of the track are asked for
- **THEN** one line of the log names the file, the track and the reason

#### Scenario: Two tracks with the same misplaced entry (AC8)
- **GIVEN** two subtitle tracks, each with an entry that names the same place where no cluster starts
- **WHEN** a stretch of one is asked for, and then the same stretch of the other
- **THEN** the log has one line for each track

### Requirement: The windows of a chosen subtitle leave no film between them

The window read of a chosen embedded subtitle SHALL start where its viewer stands
and SHALL reach two segments of the asked length, or one such segment past the end
of the piece the viewer is in, whichever is later. The end of the piece SHALL be
that of the published timeline of the output the viewer takes. A window lengthened
by a piece SHALL be logged with its bounds and the end of that piece.

#### Scenario: Pieces of the asked length
- **GIVEN** a film cut into pieces of 4 s, the asked length
- **WHEN** a viewer plays it
- **THEN** each window is 8 s from where they stand

#### Scenario: Pieces longer than a window
- **GIVEN** pieces of 10 s, from the keyframes of a copied picture or from the
  length of the film
- **WHEN** a viewer plays from 0 s and reports every 1.5 s
- **THEN** the first window ends at 14 s, and every line of the film played is read

#### Scenario: The output comes after the first window
- **GIVEN** a viewer at 0 s whose window of 8 s was read before an output existed
- **WHEN** their output appears with pieces of 10 s
- **THEN** the window to 14 s is read though they have not moved, and the subtitle
  counts as read once it is

#### Scenario: Viewers on different grids
- **GIVEN** one viewer on pieces of 10 s and another of the same file on pieces of 4 s
- **THEN** the window of each follows the output that viewer takes

#### Scenario: A seek into a long piece
- **WHEN** a viewer seeks to 3003 s of a film with pieces of 10 s
- **THEN** the window is 3003 s to 3014 s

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
