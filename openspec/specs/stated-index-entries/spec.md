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

### Requirement: An interval waits only for the index parts that cover it

For an OpenDML AVI, the ranges and packets of an interval SHALL be stated once the first parts of each picture and sound stream that cover it are read. Missing parts up to it SHALL be named together
in one answer, and no later part. A part SHALL be used only when all parts before it in its stream are read.

#### Scenario: The start of the film
- **GIVEN** no part held, and first parts that cover segment #0
- **WHEN** its input is asked for
- **THEN** the first part of every picture and sound stream is asked for before the first of these reads is answered, and no other part

#### Scenario: Same answer as the whole index
- **WHEN** an interval is covered by the first parts
- **THEN** its media ranges, packet times and sound packets equal those stated with the whole index

#### Scenario: The edge of the parts held
- **WHEN** the keyframes an interval needs lie past the last part held, and the stream has more parts
- **THEN** the answer is `needs-ranges`, not ranges to the end of the film

#### Scenario: A seek while the index is partial
- **GIVEN** the first parts held and a target in a late part
- **WHEN** its input is asked for
- **THEN** the parts up to the target are named together, and the input that results equals the one from the whole index

### Requirement: The rest of the index is read behind the film near the viewer

The first segment not covered and not urgent SHALL name all missing parts: those it needs at its own priority, the rest at that of the film as far ahead of the viewer
as the longest part has covered so far. A segment every viewer has yielded SHALL ask at its own. No other reader SHALL ask for the whole index of an OpenDML AVI, and in one pass an output SHALL ask once.

#### Scenario: Film and the rest of the index
- **GIVEN** the rest asked for at the priority of the film at the distance
- **WHEN** the swarm is told what to fetch
- **THEN** film of a higher priority goes before the rest, film of the same priority is fetched together with it, and film of a lower one after it

#### Scenario: After the first parts
- **GIVEN** the first parts held
- **WHEN** the map is worked out
- **THEN** every other part has a zone, and no covered segment up to the distance has a lower priority than it

#### Scenario: More parts arrive
- **GIVEN** the rest asked for
- **WHEN** a further part of each stream arrives
- **THEN** the parts still missing stand at the same distance ahead of the viewer, and none of them is urgent

#### Scenario: The film opens shortly before a part ends
- **GIVEN** parts of 18 s, an allowance of 4 s and a viewer at 8 s
- **WHEN** the segment at 12 s lacks its part
- **THEN** that part is asked for at the segment's priority, and the parts after it at that of the film 18 s ahead

#### Scenario: The viewer plays on
- **WHEN** the viewer moves on and the map is priced again with no new answer
- **THEN** the parts still missing move with the viewer, and film of a higher priority stays before them

#### Scenario: A seek past the parts held
- **WHEN** the viewer seeks to a segment whose parts are missing
- **THEN** the parts up to it are urgent, and once it is covered the parts after them stand at the distance from the new position

#### Scenario: Two viewers
- **WHEN** two viewers watch the film at different places
- **THEN** film of a higher priority for either stays before the rest, and when one leaves the place follows from the other alone

#### Scenario: Every viewer has yielded
- **WHEN** the segment that asks is deferred
- **THEN** the rest has the segment's own priority

#### Scenario: The keyframe table
- **WHEN** the keyframe table of an OpenDML AVI is asked for
- **THEN** it is answered from the headers, no part is read, and the picture is re-encoded

### Requirement: A growing index stays bounded and keeps its refusals

Memory SHALL be reserved part by part before a part's table is kept, and released when its reading fails. At most 1 MiB SHALL be in flight, and an answer SHALL hold no more
ranges than the file's length over the piece length, plus one. Damage in a super index SHALL be refused before any part is read, and damage in a part when that part is read, with the messages there are today.

#### Scenario: A part whose header is not read
- **WHEN** a part is missing and its header is not read
- **THEN** at most its first 1 MiB is named

#### Scenario: A part whose header is read
- **WHEN** the header of a part is read and checked, and blocks of its table are missing
- **THEN** those blocks are named, at most the bytes the header states, all inside the part

#### Scenario: A damaged later part
- **WHEN** the third part is damaged
- **THEN** intervals covered by the first two are answered, and an interval that needs the third is refused with that part's message

#### Scenario: No memory for a later part
- **WHEN** memory for the next part is refused
- **THEN** intervals covered before are still answered, the other waits for memory, and nothing stays reserved for the refused part

#### Scenario: One read fails among several
- **WHEN** one of the reads started together fails
- **THEN** all have settled before the error is given, and no rejection is unhandled

#### Scenario: Very many empty parts
- **GIVEN** a file whose super index states 400 000 parts without entries, all held
- **WHEN** the ranges of an interval are asked for
- **THEN** the time taken grows with the number of parts, not with its square

#### Scenario: Many small parts
- **WHEN** a super index names thousands of missing parts of 32 bytes inside a few pieces
- **THEN** the answer names no more ranges than those pieces, plus one

### Requirement: Work on a stated index follows its bytes, not products of its numbers

An AVI that states a super index and more than 100 streams SHALL be refused: the number in a chunk's name has two digits. The rounds of reading for one interval SHALL grow with the logarithm of the number of parts at most.
At most `READS_TOGETHER` reads SHALL be started together, and the event loop SHALL be left between two groups. The counts stated to FFmpeg SHALL be worked out once for each number of parts held, and an answer SHALL look only at those inside it.

#### Scenario: Too many streams
- **GIVEN** a file with a super index
- **WHEN** the header list states 101 streams
- **THEN** the file is refused with `AVI states 101 streams; the numbers of its chunks name 100 at most.`, before any index is read

#### Scenario: Parts that end just short of the target
- **GIVEN** 100 000 parts without entries or with very little time, all held
- **WHEN** an interval at their end is asked for
- **THEN** it is answered after at most 20 rounds of estimating

#### Scenario: Very many small parts
- **GIVEN** 600 000 parts of one packet, all held
- **WHEN** all are read ahead
- **THEN** never more than `READS_TOGETHER` reads are open, and other work of the process runs between the groups

#### Scenario: Very many super indexes
- **GIVEN** streams with 400 000 super index chunks together
- **WHEN** the inputs of successive segments are made and a long answer is streamed
- **THEN** the cost of a segment and of a block of the answer does not grow with the number of chunks outside it

### Requirement: The log says from how many parts an encoder starts

The line of an encoder input that is ready SHALL state how many of the file's index parts it holds. One line SHALL state the parts, bytes, covered seconds and elapsed time when an interval is first covered, and one
when the index is whole.

#### Scenario: The first input
- **GIVEN** 74 parts, of which the input of segment #0 holds 2
- **WHEN** it is ready
- **THEN** its line ends with `index parts 2 of 74`
