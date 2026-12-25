# packet-reading Specification

## Purpose
How much work the container readers may take to read the packets a file states:
work in proportion to what they read, with the results unchanged.

## Requirements

### Requirement: The work of reading packets grows with the file

The MP4, MPEG-TS, MPEG-PS, ASF, AVI and ffprobe readers SHALL take work that
grows no faster than what they read, with the same packets and errors and no new
limit on what a file may state.

#### Scenario: Sixteen times the input
- **WHEN** a reader is given an input of its worst shape at size `n` and at size
  `16n`
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: A very long list
- **WHEN** a configuration or an AVI header states more entries than a function
  call accepts as arguments
- **THEN** it is read

#### Scenario: Time stamps that do not advance
- **WHEN** every packet of a video falls inside the asked interval
- **THEN** reading stops at the same packet as before, and asking whether to stop
  builds no list of packets

#### Scenario: A covered interval with no packet in it
- **WHEN** the packets of a track go back in time around an asked interval and
  none has fallen inside it yet
- **THEN** reading stops at the same packet as before, also when a later packet
  falls inside the interval or lengthens the last picture into it

#### Scenario: No sound and no picture asked
- **WHEN** an asked interval names no sound and no picture track of the file
- **THEN** reading stops before any media packet
