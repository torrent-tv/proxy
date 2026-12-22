# playback-start-forecast — delta spec (proxy), the audio stream's waits

## ADDED Requirements

### Requirement: The proxy keeps the audio stream's wait states by name

The proxy SHALL keep the stream states `WAITING_INIT_PTS` and `WAITING_TRACK` of the page's request demand report as
stated, and SHALL keep any state it does not list as `OTHER`.

#### Scenario: The names survive the intake (AC-36)
- **GIVEN** a net report whose audio stream state is `WAITING_INIT_PTS`
- **WHEN** `requestDemandSnapshot` validates it
- **THEN** the kept stream's state is `WAITING_INIT_PTS`; a state name the proxy does not list is kept as `OTHER`

### Requirement: An audio fragment waiting for the picture's first timestamps is delivered

In the forecast, a stream in `WAITING_INIT_PTS` whose `sn` is the fragment the forecast requires of its track, with no
open media request of the current viewing for it, SHALL be a delivered job: released at 0, of 0 bits, class `completed`.
A stream in `WAITING_INIT_PTS` whose `sn` is another fragment, or null, SHALL be `request-release-unavailable`.

#### Scenario: The audio stream holds the required fragment, waiting for the picture (AC-36)
- **GIVEN** a request demand report whose audio stream is `WAITING_INIT_PTS` with `sn` 0, the track's required fragment 0
  and no open request for it
- **WHEN** `demandJobsOf` reads it
- **THEN** the track's job is delivered (`release: { kind: "released", at: 0 }`, 0 bits), the stream's fact has class
  `completed`, and the demand is not unavailable

#### Scenario: The stream holds another fragment (AC-36)
- **GIVEN** the same report with the audio stream's `sn` 1, or null, and the required fragment 0
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `request-release-unavailable`, and the detail names state
  `WAITING_INIT_PTS`

### Requirement: An audio stream waiting for its track is released as one waiting for a level

A stream in `WAITING_TRACK` SHALL be released as a stream in `WAITING_LEVEL` is: through an open playlist request of its
track of known size, else `playlist-release-unavailable`.

#### Scenario: The audio stream waits for its track's playlist (AC-36)
- **GIVEN** a report whose audio stream is `WAITING_TRACK`, an open playlist request of that track and a known playlist
  size
- **WHEN** `demandJobsOf` reads it
- **THEN** the track's job has release `dependency` on the playlist request, and no unavailable reason

#### Scenario: A playlist of unknown size (AC-36)
- **GIVEN** the report of the previous scenario with no known playlist size
- **WHEN** `demandJobsOf` reads it
- **THEN** the demand is unavailable with reason `playlist-release-unavailable`
