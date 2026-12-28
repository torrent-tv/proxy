# stated-index-entries Specification

## Purpose

What the counts and lengths a media file states may make the proxy list and read: AVI index entries and ASF packets.

## Requirements

### Requirement: An AVI's child indexes share no byte

The packets listed from an OpenDML index SHALL be at most those that the bytes of
its child indexes carry. A super index that names the same bytes twice SHALL be
answered as a damaged index before a child is read, and the log line SHALL state
the bytes named and the bytes they lie in.

#### Scenario: One child named many times
- **WHEN** super index entries name child indexes that share a byte, within a
  stream or between two
- **THEN** the read ends as `media-read-failed`, its line states both numbers, and
  no memory is asked for

#### Scenario: Layouts of real files
- **WHEN** children are named out of file order, touch each other, or stand
  between empty entries, and an entry repeats the packet before it
- **THEN** the packets, times and keyframes are those of the entries in the order
  the super index names them

### Requirement: One read of an ASF interval is at most a portion

A read made for an interval of an ASF SHALL be at most the largest read one step
may make, whatever packet length the file states, and the interval's input SHALL
be the same at every portion.

#### Scenario: A packet longer than a portion
- **WHEN** the file states data packets longer than a portion
- **THEN** no read exceeds the portion, and the interval has the packets it has
  when no portion is stated

#### Scenario: Packets shorter than a portion
- **WHEN** a portion holds several data packets
- **THEN** one read takes whole packets, 64 at most

#### Scenario: Bytes that are not held
- **WHEN** a packet of the window is not held
- **THEN** the packet and the estimated rest of the window are said missing
