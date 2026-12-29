## ADDED Requirements

### Requirement: Classic MP4 keyframes include the leading empty edit

For a supported classic MP4 edit list with a movie clock, each presented sync time SHALL
equal the corresponding packet presentation time exactly. The leading empty duration uses
movie ticks and the media start uses track ticks. Copy admission SHALL still require an
exact keyframe at each interior cut.

#### Scenario: An empty edit delays the first video segment

- **WHEN** a movie at 1000 ticks per second has a 33-tick empty edit, followed by a media
  edit starting at 2970 ticks on a 90000-tick-per-second video track, and its sync samples
  have composition times 2970 and 363330 track ticks
- **THEN** the keyframe table and packet index both give 0.033 and 4.037 seconds
- **AND** the proxy admits the first copy interval from 0.033 to 4.037 seconds
- **AND** a cut at 4.004 seconds is refused with `video-copy-cut-is-not-a-keyframe`

#### Scenario: Unequal shifts preserve sub-millisecond sync times

- **WHEN** a movie at 1000 ticks per second has two leading empty edits of 10 and 23 ticks,
  followed by a media edit starting at 1111 ticks on a 90000-tick-per-second video track,
  and its sync samples have composition times 48015 and 51018 track ticks
- **THEN** the keyframe table and packet index both give exactly 0.5541555555555556 and
  0.5875222222222223 seconds
- **AND** the movie-clock durations are accumulated and the media-clock subtraction takes
  place before conversion to seconds, without rounding to milliseconds.
