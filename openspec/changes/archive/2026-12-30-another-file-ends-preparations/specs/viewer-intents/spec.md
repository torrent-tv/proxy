## ADDED Requirements

### Requirement: Another file ends what was prepared in the file before

When a seek of a viewer is adopted in another file, everything the proxy prepares for them in the file before SHALL end: a soundtrack, a quality step, and a move to another bitrate limit or speed setting. It SHALL decide nothing in the new file and hold no place on the machine.
A move SHALL be cancelled with one line that says why, and the viewer SHALL no longer be on its output.

A preparation whose output is opened only after the file changed SHALL NOT be recorded for the viewer, and they SHALL NOT be put on that output. Its request SHALL be answered `404`, and one line SHALL say why.

#### Scenario: A soundtrack prepared in the file before (AC 3.8)
- **GIVEN** a viewer for whom track 1 of one file was prepared as a copy
- **WHEN** they open another file, a session is started there with track 1 re-encoded, and they ask for a segment of it
- **THEN** it comes in AAC

#### Scenario: A step prepared in the file before (AC 3.8)
- **GIVEN** a held request that prepares a step, which holds a place on the machine
- **WHEN** a seek of that viewer in another file is adopted
- **THEN** the step is no longer being prepared for them, and its place is free

#### Scenario: A move to another bitrate limit begun in the file before (AC 3.8)
- **GIVEN** a viewer for whom the proxy prepares a move to another bitrate limit
- **WHEN** a seek of theirs in another file is adopted
- **THEN** the move is cancelled with one line, they are not on its output, its place is free, and a move in the new file can begin

#### Scenario: The output was still being opened when the file changed (AC 3.8)
- **GIVEN** a soundtrack, in a second run a step, and in a third a move to another bitrate limit, whose output is still being opened
- **WHEN** a seek of that viewer in another file is adopted, and then the output is open
- **THEN** nothing is recorded as prepared for them and they are not on that output; the request of the first two runs is answered `404`, and in the third no other move and no lower height is asked for in the file before
