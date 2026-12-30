## ADDED Requirements

### Requirement: A `.mp3` sound entry is MP3
An MP4 or QuickTime sound entry of type `.mp3` SHALL have the codec `mp3`, whatever
the entry's version.

#### Scenario: A MOV with MP3 sound
- **WHEN** a file's sound entry is `.mp3`, of version 0, 1 or 2
- **THEN** its track is MP3 and its sound is prepared as MP3 of an MP4 file is
