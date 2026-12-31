## ADDED Requirements

### Requirement: A chapter text that is not valid in its encoding is the reader's statement

Where a title or a language of a chapter, in MP4 or Matroska, is not valid in its encoding, the chapter read SHALL end in the reader's own statement, and `media-read-failed` SHALL carry it and no `isUnexpected`. Valid text SHALL be read as before.

#### Scenario: A title that is not valid (AC 6)
- **WHEN** a chapter title is not valid UTF-8, UTF-16BE or UTF-16LE, as its bytes state
- **THEN** the chapter read ends with the reader's statement and the film has no chapters

#### Scenario: A valid title (AC 6)
- **WHEN** a chapter title is valid in its encoding
- **THEN** it is read as before
