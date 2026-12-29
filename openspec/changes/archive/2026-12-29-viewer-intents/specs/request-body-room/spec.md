# request-body-room Specification delta

## MODIFIED Requirements

### Requirement: An ordinary request does not depend on free memory

A body no longer than one data-channel message SHALL be taken whatever the free memory and the promises are.
The files of a torrent in it are judged by their own requirement. An event of the viewer's store (`viewer.sync`) SHALL ask
for no room.

#### Scenario: A seek while memory is short (AC 3.2)
- **WHEN** `viewer.sync` brings a seek or a viewer's report while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the store of that viewer, and the seek is adopted

#### Scenario: A small body while memory is short
- **WHEN** a request with a body of one message or less arrives while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the local server
