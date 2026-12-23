# output-identity Specification

## Purpose
An output's identity (whether its sound travels beside the picture, which file and track its soundtrack is read from, and how the soundtrack is produced) is decided from the file's playback plan, so a session request made before the plan is cached gets the output of the same request made with it cached (torrent-tv/meta#247, item 11, step 5).

## Requirements

### Requirement: An output's identity is decided from the file's playback plan

`OutputOpening.open` SHALL read the file's media through the playback planner (`readSourceMedia`) before it decides
whether the sound travels beside the picture (`Renditions.audioTravelsSeparately`), which file and track the
soundtrack is read from (`Renditions.resolveAudioSource`) and how the soundtrack is produced (`chooseSoundtrackMode`).
None of the three SHALL be asked while the planner holds no plan of the file. A session request made before the plan
is cached SHALL therefore be answered with the output key and session id of the same request made with the plan
cached. An opening whose media read throws has decided nothing.

The `cold-start "<name>": ...` line SHALL name the media read `cached` when the plan was cached before the read and
`planned` otherwise, and SHALL carry `sound=<separate|muxed> (plan: <n> audio track(s), height <h>)`: `separate` when
the output's sound travels beside the picture, `<n>` the audio tracks of the plan and `<h>` the source height of the
plan.
An audio rendition (a soundtrack opened beside the picture) has no arrangement of its own sound to state and SHALL
write `cold-start soundtrack <n> of "<name>": media-info=<n>ms (<cached|planned>) create-total=<n>ms` instead.

#### Scenario: The plan is not cached when the request arrives (AC-50)
- **GIVEN** a proxy whose planner holds no plan of the file, and whose plan is made only when the source's bytes
  arrive after the session request
- **WHEN** the request is made, the bytes arrive and the route opens the session again on the source's event
- **THEN** the session's output key and id are those of the same request made with the plan cached
- **AND** none of `resolveAudioSource`, `chooseSoundtrackMode` and `audioTravelsSeparately` was asked before the plan
  was cached

#### Scenario: A browser that takes its sound beside the picture (AC-50)
- **GIVEN** a request with `audioRenditions: true`, a file with one soundtrack and a source height of 1080
- **WHEN** it is made before the plan is cached
- **THEN** the output is `video-only`, as with the plan cached
- **AND** the cold-start line carries `sound=separate (plan: 1 audio track(s), height 1080)`

#### Scenario: A browser-playable soundtrack whose rate the file states (AC-50)
- **GIVEN** a request for the file's own soundtrack, which the browser plays and whose rate the plan states
- **WHEN** it is made before the plan is cached
- **THEN** the soundtrack is copied, as with the plan cached, and no line says it is sent as AAC for want of a figure

#### Scenario: A soundtrack shipped as its own file (AC-50)
- **GIVEN** a request for soundtrack 1, which the plan lists as track 0 of file 1
- **WHEN** it is made before the plan is cached
- **THEN** the output reads its sound from file 1, track 0, as with the plan cached
